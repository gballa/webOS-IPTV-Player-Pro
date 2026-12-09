import express from 'express';
import http from 'http';
import dns from 'dns';
import { createRequire } from 'module';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const proxyCore = require('./bundled-service/proxyCore.js');
const companionCore = require('./bundled-service/companionCore.js');

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

// Mount Mobile QR Companion & Playlist Sync BEFORE express.json() so 30 MB .m3u uploads and 256 KB syncs work cleanly
app.use(
  companionCore.createExpressMiddleware({
    getPort: () => PORT,
    mountHtmlAtRoot: false,
    requireLoopbackForTvEndpoints: false,
  })
);

app.use(express.json());

// Set default high-speed public DNS resolvers (Cloudflare 1.1.1.1 & Google 8.8.8.8)
try {
  dns.setServers(['1.1.1.1', '8.8.8.8', '1.0.0.1', '8.8.4.4']);
} catch {}

app.post('/api/dns/config', (req, res) => {
  try {
    const servers: string[] = Array.isArray(req.body?.servers)
      ? req.body.servers
      : [req.body?.primaryDns || '1.1.1.1', req.body?.secondaryDns || '8.8.8.8'];
    const valid = servers.filter((s) => typeof s === 'string' && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(s.trim()));
    if (valid.length > 0) {
      dns.setServers(valid);
    }
    res.json({ success: true, servers: dns.getServers() });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.get('/api/dns/resolve', (req, res) => {
  const hostname = ((req.query.hostname as string) || '').trim();
  const overrideServer = ((req.query.server as string) || '').trim();
  if (!hostname) {
    return res.status(400).json({ success: false, error: 'Missing hostname' });
  }
  const startMs = Date.now();
  let resolver: dns.Resolver | typeof dns = dns;
  let usedServer = dns.getServers()[0] || '1.1.1.1';
  if (overrideServer && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(overrideServer)) {
    try {
      const r = new dns.Resolver();
      r.setServers(overrideServer === '4.4.4.4' ? ['4.4.4.4', '8.8.4.4'] : [overrideServer]);
      resolver = r;
      usedServer = overrideServer;
    } catch {}
  }
  resolver.resolve4(hostname, (err, addresses) => {
    const latencyMs = Math.max(1, Date.now() - startMs);
    if (err || !addresses || addresses.length === 0) {
      return res.json({ success: false, hostname, server: usedServer, latencyMs, error: err?.message });
    }
    res.json({ success: true, hostname, ips: addresses, server: usedServer, latencyMs, ttl: 300 });
  });
});

app.post('/api/dns/proxy-session', (req, res) => {
  proxyCore.handleProxySessionRegister(req, res);
});

app.get('/api/dns/proxy-last-status', (req, res) => {
  proxyCore.handleProxyLastStatus(req, res, req.query);
});

app.post('/api/json-portal/bootstrap', (req, res) => {
  proxyCore.handleJsonBootstrapRequest(req, res);
});

const streamProxyHandler: express.RequestHandler = (req, res) => {
  proxyCore.handleStreamProxyRequest(req, res, {
    query: req.query,
    proxyOriginPrefix: '',
  });
};

app.all('/api/dns/proxy', streamProxyHandler);
app.all('/api/dns/proxy/:virtualFile', streamProxyHandler);

// Proxy endpoint for remote M3U playlist URLs to prevent CORS blocks on TV browsers
app.get('/api/m3u-proxy', async (req, res) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl) {
    return res.status(400).send('Missing "url" query parameter.');
  }

  try {
    const parsedUrl = new URL(targetUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return res.status(400).send('Invalid protocol. Only http and https URLs are supported.');
    }

    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), 35000); // 35s timeout for large playlists

    req.on('close', () => {
      clearTimeout(timeout);
      abortController.abort();
    });

    const response = await fetch(targetUrl, {
      signal: abortController.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (SmartHub; SMART-TV; Linux/SmartTV; webOS.TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36',
        'Accept': '*/*',
      },
    });

    clearTimeout(timeout);

    if (!response.ok) {
      return res.status(response.status).send(`Upstream HTTP error ${response.status}: ${response.statusText}`);
    }

    const contentType = response.headers.get('content-type') || 'text/plain; charset=utf-8';
    res.setHeader('Content-Type', contentType);
    const contentLength = response.headers.get('content-length');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }

    if (response.body) {
      // Pipe streaming chunks directly from upstream to client
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      res.end();
    } else {
      const text = await response.text();
      res.send(text);
    }
  } catch (err: any) {
    console.error('[m3u-proxy] Error fetching playlist:', err.message);
    if (!res.headersSent) {
      res.status(502).send(`Failed to fetch remote M3U: ${err.message || 'Unknown network error'}`);
    }
  }
});

// Setup Vite in development or serve static build in production
async function startServer() {
  const isDev = process.env.NODE_ENV !== 'production';
  const httpServer = http.createServer(app);

  if (isDev) {
    const vite = await createViteServer({
      base: '/',
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[webOS IPTV Pro] Server running on http://0.0.0.0:${PORT} (Node ${process.version})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
