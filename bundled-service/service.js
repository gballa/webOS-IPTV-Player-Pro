/**
 * LG webOS IPTV Player Pro - Bundled Node.js LAN Companion & Stream Proxy Service
 *
 * Compatible with Node.js 6.11+ on LG webOS 4.0–26+.
 * Delegates Mobile QR Companion pairing & playlist sync to `companionCore.js`
 * and authenticated stream / JSON portal proxying to `proxyCore.js`.
 */

'use strict';

const http = require('http');
const dns = require('dns');
const fs = require('fs');
const proxyCore = require('./proxyCore');
const companionCore = require('./companionCore');

function parseServiceReqUrl(rawUrl) {
  var str = String(rawUrl || '/');
  var qIdx = str.indexOf('?');
  var pathname = qIdx === -1 ? str : str.slice(0, qIdx);
  var search = qIdx === -1 ? '' : str.slice(qIdx + 1);
  var query = {};
  if (search) {
    var parts = search.split('&');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p) continue;
      var eq = p.indexOf('=');
      var k = eq === -1 ? p : p.slice(0, eq);
      var v = eq === -1 ? '' : p.slice(eq + 1);
      try {
        query[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch (e) {
        query[k] = v;
      }
    }
  }
  return { pathname: pathname || '/', query: query };
}

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 8080;
const DNS_CONFIG_FILE = '/tmp/webos_iptv_dns.json';

// Active DNS Resolver Configuration (Default: Cloudflare 1.1.1.1 & Google 8.8.8.8)
let activeDnsConfig = {
  enabled: true,
  provider: 'cloudflare',
  primaryDns: '1.1.1.1',
  secondaryDns: '8.8.8.8',
  servers: ['1.1.1.1', '8.8.8.8'],
};

function applyNodeDnsServers(servers) {
  try {
    if (Array.isArray(servers) && servers.length > 0 && typeof dns.setServers === 'function') {
      const valid = servers.filter(function (s) {
        return typeof s === 'string' && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(s.trim());
      });
      if (valid.length > 0) {
        dns.setServers(valid);
        activeDnsConfig.servers = valid;
        return true;
      }
    }
  } catch (e) {
    // Fallback if dns.setServers is restricted
  }
  return false;
}

try {
  if (fs.existsSync(DNS_CONFIG_FILE)) {
    const rawDns = fs.readFileSync(DNS_CONFIG_FILE, 'utf8');
    const parsedDns = JSON.parse(rawDns);
    if (parsedDns && typeof parsedDns === 'object') {
      activeDnsConfig = Object.assign({}, activeDnsConfig, parsedDns);
    }
  }
} catch (e) {}

if (activeDnsConfig.enabled && activeDnsConfig.servers && activeDnsConfig.servers.length > 0) {
  applyNodeDnsServers(activeDnsConfig.servers);
}

// Clean up any legacy plaintext credentials file from older versions
try {
  if (fs.existsSync('/tmp/webos_iptv_credentials.json')) {
    fs.unlinkSync('/tmp/webos_iptv_credentials.json');
  }
} catch (e) {}

// HTTP Server
const server = http.createServer(function (req, res) {
  const parsedLegacy = parseServiceReqUrl(req.url || '/');
  const pathname = parsedLegacy.pathname || '/';
  const queryObj = parsedLegacy.query || {};
  const parsedUrl = {
    pathname: pathname,
    searchParams: {
      get: function (key) {
        const val = queryObj[key];
        return Array.isArray(val) ? val[0] : val !== undefined ? String(val) : null;
      },
    },
  };

  // CORS headers for local webOS app (`file://` origin) & LAN phone browser
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Range, Accept, X-Companion-Token, X-Companion-Tv-Token'
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'X-Sniffed-Format, X-Stream-Offline, X-Offline-Pattern, X-Proxy-Sid, Content-Length, Content-Range, Accept-Ranges'
  );

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // 1. Unified Mobile QR Companion & Playlist Sync Routes (`/`, `/companion`, `/api/companion/*`, legacy `/api/*`)
  if (
    companionCore.handleHttpRequest(req, res, {
      port: PORT,
      mountHtmlAtRoot: true,
      requireLoopbackForTvEndpoints: true,
    })
  ) {
    return;
  }

  // 2. API: DNS Status & Active Servers
  if (req.method === 'GET' && pathname === '/api/dns/status') {
    let currentServers = activeDnsConfig.servers || ['1.1.1.1', '8.8.8.8'];
    try {
      if (typeof dns.getServers === 'function') {
        currentServers = dns.getServers();
      }
    } catch (e) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        success: true,
        config: activeDnsConfig,
        osDnsServers: currentServers,
      })
    );
    return;
  }

  // 3. API: Update DNS Servers (capped at 64 KB)
  if (req.method === 'POST' && pathname === '/api/dns/config') {
    const MAX_DNS_CFG_BYTES = 64 * 1024;
    let body = '';
    let dnsCfgBytes = 0;
    let dnsCfgAborted = false;
    req.on('data', function (chunk) {
      if (dnsCfgAborted) return;
      dnsCfgBytes += chunk.length;
      if (dnsCfgBytes > MAX_DNS_CFG_BYTES) {
        dnsCfgAborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'DNS config payload too large' }));
        try {
          req.destroy();
        } catch (e) {}
        return;
      }
      body += chunk;
    });
    req.on('end', function () {
      if (dnsCfgAborted) return;
      try {
        const parsed = JSON.parse(body);
        activeDnsConfig = {
          enabled: parsed.enabled !== false,
          provider: parsed.provider || 'cloudflare',
          primaryDns: parsed.primaryDns || '1.1.1.1',
          secondaryDns: parsed.secondaryDns || '8.8.8.8',
          servers:
            Array.isArray(parsed.servers) && parsed.servers.length > 0
              ? parsed.servers
              : [parsed.primaryDns || '1.1.1.1', parsed.secondaryDns || '8.8.8.8'],
        };

        if (activeDnsConfig.enabled) {
          applyNodeDnsServers(activeDnsConfig.servers);
        }

        try {
          fs.writeFileSync(DNS_CONFIG_FILE, JSON.stringify(activeDnsConfig), 'utf8');
        } catch (e) {}

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            config: activeDnsConfig,
            servers:
              typeof dns.getServers === 'function' ? dns.getServers() : activeDnsConfig.servers,
          })
        );
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  // 4. API: Native UDP/TCP DNS Hostname Resolution
  if (req.method === 'GET' && pathname === '/api/dns/resolve') {
    const hostname = (parsedUrl.searchParams.get('hostname') || '').trim();
    const overrideServer = (parsedUrl.searchParams.get('server') || '').trim();

    if (!hostname) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Missing hostname parameter' }));
      return;
    }

    const startMs = Date.now();
    let resolver = dns;
    let usedServer = (activeDnsConfig.servers && activeDnsConfig.servers[0]) || '1.1.1.1';

    if (
      overrideServer &&
      /^(?:\d{1,3}\.){3}\d{1,3}$/.test(overrideServer) &&
      typeof dns.Resolver === 'function'
    ) {
      try {
        const customResolver = new dns.Resolver();
        const srvList = overrideServer === '4.4.4.4' ? ['4.4.4.4', '8.8.4.4'] : [overrideServer];
        customResolver.setServers(srvList);
        resolver = customResolver;
        usedServer = overrideServer;
      } catch (e) {}
    }

    resolver.resolve4(hostname, function (err, addresses) {
      const latencyMs = Math.max(1, Date.now() - startMs);
      if (err || !addresses || addresses.length === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            hostname: hostname,
            server: usedServer,
            latencyMs: latencyMs,
            error: err ? err.message : 'No A records found',
          })
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          success: true,
          hostname: hostname,
          ips: addresses,
          server: usedServer,
          latencyMs: latencyMs,
          ttl: 300,
        })
      );
    });
    return;
  }

  // 5. API: Register compact stream proxy session (`sid`)
  if (req.method === 'POST' && pathname === '/api/dns/proxy-session') {
    proxyCore.handleProxySessionRegister(req, res);
    return;
  }

  // 6. API: Inspect last stream proxy sniff/offline diagnostic
  if (req.method === 'GET' && pathname === '/api/dns/proxy-last-status') {
    proxyCore.handleProxyLastStatus(req, res, queryObj);
    return;
  }

  // 7. API: Stage 1 Authenticated JSON Portal Bootstrap
  if (req.method === 'POST' && pathname === '/api/json-portal/bootstrap') {
    proxyCore.handleJsonBootstrapRequest(req, res);
    return;
  }

  // 8. API: Unified Anti-ISP-Block, Header-Injecting & #EXTM3U-Sniffing Stream Proxy
  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    (pathname === '/api/dns/proxy' || pathname.indexOf('/api/dns/proxy/') === 0)
  ) {
    const hostHeader = req.headers.host || '127.0.0.1:' + PORT;
    proxyCore.handleStreamProxyRequest(req, res, {
      query: queryObj,
      proxyOriginPrefix: 'http://' + hostHeader,
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

// LG webOS Luna Service Bus Keep-Alive Registration
const activeLunaSubscriptions = new Set();
try {
  const WebOsService = require('webos-service');
  const lunaService = new WebOsService('com.theiptvplayerpro.app.service');

  lunaService.register(
    'keepAlive',
    function (message) {
      if (message.isSubscription) {
        activeLunaSubscriptions.add(message);
      }
      const lan = companionCore.selectPrimaryLanIpv4();
      message.respond({
        returnValue: true,
        alive: true,
        port: PORT,
        localIp: lan.ip,
        timestamp: Date.now(),
      });
    },
    function (cancelMessage) {
      activeLunaSubscriptions.delete(cancelMessage);
    }
  );

  lunaService.register('status', function (message) {
    const lan = companionCore.selectPrimaryLanIpv4();
    message.respond({
      returnValue: true,
      port: PORT,
      localIp: lan.ip,
      subscriptions: activeLunaSubscriptions.size,
    });
  });
} catch (e) {
  // Running outside LG webOS where `webos-service` is not present
}

server.keepAliveTimeout = 30000;
server.on('connection', function (socket) {
  if (socket && typeof socket.setNoDelay === 'function') {
    socket.setNoDelay(true);
  }
});

server.listen(PORT, '0.0.0.0', function () {
  const lan = companionCore.selectPrimaryLanIpv4();
  const displayIp = lan.ip || '127.0.0.1';
  console.log('=======================================================');
  console.log(' [webOS IPTV Companion Service] Local Server Listening ');
  console.log(' Companion URL: http://' + displayIp + ':' + PORT + '/');
  console.log('=======================================================');
});

module.exports = server;
