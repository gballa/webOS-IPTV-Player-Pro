import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

import { JsonPortalService, DEFAULT_PROXY_TRANSPORT } from '../src/services/JsonPortalService';
import { PlaylistParser } from '../src/services/PlaylistParser';
import { StreamingPlaylistParser } from '../src/services/StreamingPlaylistParser';
import { DnsService } from '../src/services/DnsService';
import { remapChannelIdsAcrossReload } from '../src/services/PlaylistCatalogService';

const require = createRequire(import.meta.url);
const proxyCore = require('../bundled-service/proxyCore.js');

function listenEphemeral(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve(addr.port);
      } else {
        reject(new Error('Failed to bind ephemeral port'));
      }
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('JsonPortalService & M3U Header Directives', () => {
  it('generates and validates 16-char lowercase hexadecimal device IDs', () => {
    const id1 = JsonPortalService.generateDeviceHexId();
    const id2 = JsonPortalService.generateDeviceHexId();
    assert.equal(id1.length, 16);
    assert.match(id1, /^[a-f0-9]{16}$/);
    assert.equal(JsonPortalService.validateDeviceHexId(id1), true);
    assert.equal(JsonPortalService.validateDeviceHexId('GHIJ123456789012'), false);
    assert.equal(JsonPortalService.validateDeviceHexId('short'), false);
    assert.notEqual(id1, id2);
  });

  it('resolves smart cookie modes and encodes Stage 1 bootstrap URLs with %20', () => {
    const cfg = JsonPortalService.createDefaultConfig('vinebre_config');
    cfg.endpointUrl = 'https://portal.example.com/api/config.php';
    cfg.deviceHexId = '0123456789abcdef';
    cfg.osVersion = '14';
    cfg.deviceModel = 'Google Pixel 8';

    const builtUrl = JsonPortalService.buildBootstrapUrl(cfg);
    assert.equal(
      builtUrl,
      'https://portal.example.com/api/config.php?device=0123456789abcdef&android=14&model=Google%20Pixel%208'
    );

    assert.equal(JsonPortalService.resolveCookieHeader(cfg, 1800000000), 'Update=1763997662');

    cfg.cookieMode = 'dynamic_epoch';
    assert.equal(JsonPortalService.resolveCookieHeader(cfg, 1800000123), 'Update=1800000123');

    cfg.cookieMode = 'custom_template';
    cfg.cookieValue = 'Session=xyz; Update={epoch}';
    assert.equal(
      JsonPortalService.resolveCookieHeader(cfg, 1800000999),
      'Session=xyz; Update=1800000999'
    );

    cfg.cookieMode = 'none';
    assert.equal(JsonPortalService.resolveCookieHeader(cfg, 1800000999), undefined);
  });

  it('sanitizes raw spaces in signed URLs without mutating + or base64 HMAC signatures', () => {
    const signedRaw =
      'https://cdn.example.com/live/wrapper.js?cid=42&time=1763997662&m=Google Pixel 8 Pro&signature=aB+cD/987==';
    const sanitized = JsonPortalService.sanitizeSignedStreamUrl(signedRaw, true);
    assert.equal(
      sanitized,
      'https://cdn.example.com/live/wrapper.js?cid=42&time=1763997662&m=Google%20Pixel%208%20Pro&signature=aB+cD/987=='
    );
    assert.equal(proxyCore.sanitizeSignedUrlSpaces(signedRaw, true), sanitized);
  });

  it('deduplicates default source headers and merges per-channel overrides cleanly', () => {
    const cfg = JsonPortalService.createDefaultConfig('vinebre_config');
    cfg.includePlayableWebviews = true;
    cfg.showServerNotifications = true;

    const payload = {
      notifications: 'Maintenance at 03:00 UTC',
      ads: [{ banner: 'https://ads.example.com/ad.png' }],
      splashscreen: 'https://ads.example.com/splash.jpg',
      channels: [
        {
          id: '101',
          name: 'Channel Default UA',
          category: 'News',
          url: 'https://edge.example.com/ch101.js?m=Google Pixel 8&signature=sig+1==',
        },
        {
          id: '102',
          name: 'Channel Custom Cookie 4K',
          category: 'Sports',
          custom_user_agent: 'CustomPlayer/2.0',
          headers: {
            Referer: 'https://ref.example.com/',
            Origin: 'https://ref.example.com',
            Cookie: 'passport=tok_abc123',
            'X-Forwarded-For': '127.0.0.1',
          },
          url: 'https://edge.example.com/ch102.php',
        },
      ],
      webviews: [
        { name: 'Promo HTML Page', url: 'https://portal.example.com/promo.html' },
        { name: 'Bonus Direct HLS', url: 'https://edge.example.com/bonus.m3u8' },
      ],
    };

    const parsed = JsonPortalService.parsePortalJsonPayload(payload, cfg, 'json-src-1');
    assert.equal(parsed.channels.length, 3); // 2 channels + 1 playable .m3u8 webview (HTML webview skipped)
    assert.equal(parsed.serverNotification, 'Maintenance at 03:00 UTC');
    assert.equal(
      parsed.defaultStreamHeaders?.userAgent,
      'APlayer/9.0 (Linux; Android 14) ExoPlayer/1.0'
    );

    // Channel 101 matches defaultStreamHeaders -> per-channel diff is undefined (saves localStorage!)
    assert.equal(parsed.channels[0].streamHeaders, undefined);
    assert.equal(
      parsed.channels[0].streamUrl,
      'https://edge.example.com/ch101.js?m=Google%20Pixel%208&signature=sig+1=='
    );

    // Effective headers still resolve the source default UA for Channel 101
    const mockPlaylists = [
      {
        id: 'json-src-1',
        name: 'Test Portal',
        type: 'json_api' as const,
        enabled: true,
        defaultStreamHeaders: parsed.defaultStreamHeaders,
      },
    ];
    const eff101 = JsonPortalService.resolveEffectiveChannelHeaders(
      parsed.channels[0],
      mockPlaylists
    );
    assert.equal(eff101?.userAgent, 'APlayer/9.0 (Linux; Android 14) ExoPlayer/1.0');

    // Channel 102 has full per-channel overrides
    const eff102 = JsonPortalService.resolveEffectiveChannelHeaders(
      parsed.channels[1],
      mockPlaylists
    );
    assert.equal(eff102?.userAgent, 'CustomPlayer/2.0');
    assert.equal(eff102?.referer, 'https://ref.example.com/');
    assert.equal(eff102?.origin, 'https://ref.example.com');
    assert.equal(eff102?.cookie, 'passport=tok_abc123');
    assert.equal(eff102?.xForwardedFor, '127.0.0.1');
    assert.equal(parsed.channels[1].resolution, '4K');
  });

  it('parses #EXTVLCOPT, #KODIPROP, and Kodi pipe headers in both M3U parsers', async () => {
    const sampleM3u = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="s1" group-title="Sports",Sky Sports FHD',
      '#EXTVLCOPT:http-user-agent=VLC-Custom/3.0',
      '#EXTVLCOPT:http-referrer=https://sports.example.com/',
      'https://cdn.example.com/live/sky.m3u8|Cookie=passport%3D999&Origin=https://sports.example.com',
      '#EXTINF:-1 group-title="Movies",Action Movie',
      '#KODIPROP:inputstream.adaptive.stream_headers=User-Agent=Kodi/21&X-Forwarded-For=10.20.30.40',
      'https://cdn.example.com/movie/action.mp4',
    ].join('\n');

    const syncRes = PlaylistParser.parseM3U(sampleM3u);
    assert.equal(syncRes.channels.length, 2);
    assert.equal(syncRes.channels[0].streamUrl, 'https://cdn.example.com/live/sky.m3u8');
    assert.equal(syncRes.channels[0].streamHeaders?.userAgent, 'VLC-Custom/3.0');
    assert.equal(syncRes.channels[0].streamHeaders?.referer, 'https://sports.example.com/');
    assert.equal(syncRes.channels[0].streamHeaders?.cookie, 'passport=999');
    assert.equal(syncRes.channels[0].streamHeaders?.origin, 'https://sports.example.com');

    const streamRes = await StreamingPlaylistParser.parseTextChunked(sampleM3u);
    assert.equal(streamRes.channels.length, 1);
    assert.equal(streamRes.movies.length, 1);
    assert.equal(streamRes.channels[0].streamHeaders?.cookie, 'passport=999');
    assert.equal(streamRes.movies[0].streamHeaders?.userAgent, 'Kodi/21');
    assert.equal(streamRes.movies[0].streamHeaders?.xForwardedFor, '10.20.30.40');
  });
});

describe('proxyCore.js Unified Stream Proxy, Sniffer & SSRF Guard Integration', () => {
  let upstreamServer: http.Server;
  let upstreamPort = 0;
  let proxyServer: http.Server;
  let proxyPort = 0;

  let disguisedWrapperHits = 0;
  let lastDisguisedReqUrl = '';
  let lastRedirectCookieHeader: string | undefined;

  before(async () => {
    upstreamServer = http.createServer((req, res) => {
      const url = req.url || '/';

      // 1. Stage 1 config.php mock (gzipped JSON requiring UA, Referer, Cookie)
      if (url.startsWith('/config.php')) {
        if (
          req.headers['user-agent'] !== 'Android Vinebre Software' ||
          req.headers['referer'] !== 'https://www.digitalturbine.com/' ||
          !String(req.headers['cookie'] || '').startsWith('Update=')
        ) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Forbidden Stage 1 headers' }));
          return;
        }
        const payload = JSON.stringify({
          channels: [
            {
              id: '1',
              name: 'Wrapper Live HD',
              category: 'Live',
              url: `http://127.0.0.1:${upstreamPort}/disguised.js?m=Google Pixel 8&signature=ab+cd/12==`,
              headers: {
                Cookie: 'passport=valid_ticket',
                Referer: 'https://portal.example.com/',
              },
            },
          ],
        });
        const gz = zlib.gzipSync(Buffer.from(payload, 'utf8'));
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
        });
        res.end(gz);
        return;
      }

      // 2. Disguised .js wrapper requiring Cookie: passport=valid_ticket & intact signature
      if (url.startsWith('/disguised.js')) {
        disguisedWrapperHits++;
        lastDisguisedReqUrl = url;
        if (req.headers['cookie'] !== 'passport=valid_ticket') {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not Found (missing passport cookie)');
          return;
        }
        // Serve #EXTM3U disguised as application/javascript with recursive .php child wrapper
        const masterM3u = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080',
          `/nested-wrapper.php?token=child_ok`,
        ].join('\n');
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end(masterM3u);
        return;
      }

      // 3. Second-stage nested .php media playlist with key & .ts segment
      if (url.startsWith('/nested-wrapper.php')) {
        if (req.headers['cookie'] !== 'passport=valid_ticket') {
          res.writeHead(403);
          res.end('Missing inherited session cookie');
          return;
        }
        const mediaM3u = [
          '#EXTM3U',
          '#EXT-X-TARGETDURATION:4',
          '#EXT-X-KEY:METHOD=AES-128,URI="/aes.key"',
          '#EXTINF:4.0,',
          '/chunk001.ts',
        ].join('\n');
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(mediaM3u);
        return;
      }

      // 4. Raw MPEG-TS packet response (0x47 sync stride at 0, 188, 376)
      if (url.startsWith('/chunk001.ts')) {
        if (req.headers['cookie'] !== 'passport=valid_ticket') {
          res.writeHead(403);
          res.end('Missing cookie on TS segment');
          return;
        }
        const tsBuf = Buffer.alloc(564, 0xff);
        tsBuf[0] = 0x47;
        tsBuf[188] = 0x47;
        tsBuf[376] = 0x47;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(tsBuf);
        return;
      }

      // 5. Offline placeholder manifest (`SINJALIMUNGON.ts`)
      if (url.startsWith('/offline-channel.js')) {
        const offM3u = [
          '#EXTM3U',
          '#EXT-X-TARGETDURATION:5',
          '#EXTINF:5.0,',
          'https://cdn.example.com/static/SINJALIMUNGON.ts',
        ].join('\n');
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end(offM3u);
        return;
      }

      // 6. Cross-domain redirect test (`localhost` -> `127.0.0.1` has different registrable host string)
      if (url.startsWith('/redirect-start')) {
        res.writeHead(302, {
          Location: `http://127.0.0.1:${upstreamPort}/redirect-landing`,
        });
        res.end();
        return;
      }

      if (url.startsWith('/redirect-landing')) {
        lastRedirectCookieHeader = req.headers['cookie'] as string | undefined;
        res.writeHead(200, { 'Content-Type': 'video/mp2t' });
        const tsBuf = Buffer.alloc(377, 0x00);
        tsBuf[0] = 0x47;
        tsBuf[188] = 0x47;
        tsBuf[376] = 0x47;
        res.end(tsBuf);
        return;
      }

      // 7. Malicious open redirect to loopback when allowPrivateLanTargets=false
      if (url.startsWith('/ssrf-redirect')) {
        res.writeHead(302, { Location: 'http://127.0.0.1:22/' });
        res.end();
        return;
      }

      // 8. Oversized (> 5 MB) compressed manifest bomb
      if (url.startsWith('/oversized-manifest.m3u8')) {
        const huge = '#EXTM3U\n' + 'A'.repeat(6 * 1024 * 1024);
        const gz = zlib.gzipSync(Buffer.from(huge, 'utf8'));
        res.writeHead(200, {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Content-Encoding': 'gzip',
        });
        res.end(gz);
        return;
      }

      // 9. Binary payload mislabeled with text/plain (must not corrupt high octets via UTF-8)
      if (url.startsWith('/binary-mislabeled.js')) {
        const rawBin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0xfd, 0x80]);
        const gz = zlib.gzipSync(rawBin);
        res.writeHead(200, {
          'Content-Type': 'application/javascript',
          'Content-Encoding': 'gzip',
        });
        res.end(gz);
        return;
      }

      res.writeHead(404);
      res.end('Unhandled mock route');
    });

    upstreamPort = await listenEphemeral(upstreamServer);

    proxyServer = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', `http://127.0.0.1`);
      const pathname = parsed.pathname;
      const query: Record<string, string> = {};
      parsed.searchParams.forEach((v, k) => {
        query[k] = v;
      });

      if (req.method === 'POST' && pathname === '/api/dns/proxy-session') {
        proxyCore.handleProxySessionRegister(req, res);
        return;
      }
      if (req.method === 'GET' && pathname === '/api/dns/proxy-last-status') {
        proxyCore.handleProxyLastStatus(req, res, query);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/json-portal/bootstrap') {
        proxyCore.handleJsonBootstrapRequest(req, res);
        return;
      }
      if (pathname === '/api/dns/proxy' || pathname.startsWith('/api/dns/proxy/')) {
        proxyCore.handleStreamProxyRequest(req, res, {
          query,
          proxyOriginPrefix: `http://127.0.0.1:${proxyPort}`,
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    proxyPort = await listenEphemeral(proxyServer);
  });

  after(async () => {
    await closeServer(proxyServer);
    await closeServer(upstreamServer);
  });

  it('round-trips Node 6/8+ safe Base64URL encoding and deterministic sid hashes', () => {
    const original = JSON.stringify({
      headers: { cookie: 'passport=a+b/c==', userAgent: 'Test UA' },
    });
    const b64u = proxyCore.encodeBase64Url(original);
    assert.equal(b64u.includes('+'), false);
    assert.equal(b64u.includes('/'), false);
    assert.equal(b64u.includes('='), false);
    assert.equal(proxyCore.decodeBase64Url(b64u), original);

    const browserSidWithOrigin = DnsService.computeProxySid(
      { cookie: 'passport=1' },
      DEFAULT_PROXY_TRANSPORT,
      'https://cdn-a.example.com'
    );
    const nodeSidWithOrigin = proxyCore.registerSession({
      headers: { cookie: 'passport=1' },
      transport: DEFAULT_PROXY_TRANSPORT,
      originUrl: 'https://cdn-a.example.com',
    });
    assert.equal(browserSidWithOrigin, nodeSidWithOrigin);
    assert.notEqual(
      browserSidWithOrigin,
      DnsService.computeProxySid(
        { cookie: 'passport=1' },
        DEFAULT_PROXY_TRANSPORT,
        'https://cdn-b.example.net'
      )
    );
  });

  it('blocks loopback, RFC1918 LAN, link-local metadata, and IPv6 ULA when SSRF guard is active', async () => {
    assert.equal(proxyCore.isPrivateOrLoopbackIp('127.0.0.1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('10.0.0.5'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('172.16.10.2'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('192.168.1.100'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('169.254.169.254'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('::1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('0:0::1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('::ffff:192.168.1.1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('::ffff:0:127.0.0.1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('::127.0.0.1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('64:ff9b::127.0.0.1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('fe80:0::1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('fd00::1'), true);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('1.1.1.1'), false);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('8.8.8.8'), false);
    assert.equal(proxyCore.isPrivateOrLoopbackIp('2606:4700:4700::1111'), false);

    // Default transport has allowPrivateLanTargets = false -> must reject 127.0.0.1 and trailing-dot localhost. with 403
    const blockedRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?url=${encodeURIComponent(
        `http://127.0.0.1:${upstreamPort}/disguised.js`
      )}`
    );
    assert.equal(blockedRes.status, 403);
    const blockedBody = await blockedRes.json();
    assert.match(blockedBody.error, /SSRF/i);

    const trailingDotRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?url=${encodeURIComponent(
        `http://localhost.:${upstreamPort}/disguised.js`
      )}`
    );
    assert.equal(trailingDotRes.status, 403);
  });

  it('executes Stage 1 gzipped JSON bootstrap and Stage 2/3 disguised .js -> .php -> .ts HLS chain in single upstream hit', async () => {
    const lanTestTransport = {
      ...DEFAULT_PROXY_TRANSPORT,
      allowPrivateLanTargets: true,
    };

    // Stage 1: Bootstrap via /api/json-portal/bootstrap
    const bootRes = await fetch(`http://127.0.0.1:${proxyPort}/api/json-portal/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: `http://127.0.0.1:${upstreamPort}/config.php?device=0123456789abcdef&android=14&model=Google%20Pixel%208`,
        headers: {
          userAgent: 'Android Vinebre Software',
          referer: 'https://www.digitalturbine.com/',
          cookie: 'Update=1763997662',
        },
        transport: lanTestTransport,
      }),
    });
    assert.equal(bootRes.status, 200);
    const bootJson = await bootRes.json();
    assert.equal(bootJson.success, true);
    assert.equal(bootJson.data.channels.length, 1);

    // Missing passport cookie -> upstream returns 404
    const noCookieCtx = proxyCore.encodeBase64Url({
      headers: { userAgent: 'APlayer/9.0' },
      transport: lanTestTransport,
    });
    const missingCookieRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?ctx=${noCookieCtx}&url=${encodeURIComponent(
        bootJson.data.channels[0].url
      )}`
    );
    assert.equal(missingCookieRes.status, 404);

    // Valid passport cookie + raw space in query + '+' in HMAC signature
    disguisedWrapperHits = 0;
    const authCtx = proxyCore.encodeBase64Url({
      headers: {
        userAgent: 'APlayer/9.0 (Linux; Android 14) ExoPlayer/1.0',
        referer: 'https://portal.example.com/',
        cookie: 'passport=valid_ticket',
      },
      transport: lanTestTransport,
    });

    const masterRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?ctx=${authCtx}&url=${encodeURIComponent(
        bootJson.data.channels[0].url
      )}`
    );
    assert.equal(masterRes.status, 200);
    assert.equal(masterRes.headers.get('content-type'), 'application/vnd.apple.mpegurl');
    assert.equal(masterRes.headers.get('x-sniffed-format'), 'hls');
    const proxySid = masterRes.headers.get('x-proxy-sid');
    assert.ok(proxySid && proxySid.length >= 8);

    // Zero preflight probe: upstream wrapper hit count must be strictly 1, with %20 space & intact '+' signature
    assert.equal(disguisedWrapperHits, 1);
    assert.equal(
      lastDisguisedReqUrl,
      '/disguised.js?m=Google%20Pixel%208&signature=ab+cd/12=='
    );

    const masterText = await masterRes.text();
    const childLine = masterText
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    assert.ok(childLine);
    // Rewritten child URL uses compact `sid=` without repeating large `ctx=`
    assert.match(childLine!, /\/api\/dns\/proxy\/stream\.m3u8\?sid=/);
    assert.equal(childLine!.includes('ctx='), false);

    // Fetch recursive .php child playlist via rewritten URL
    const mediaRes = await fetch(childLine!);
    assert.equal(mediaRes.status, 200);
    assert.equal(mediaRes.headers.get('content-type'), 'application/vnd.apple.mpegurl');
    const mediaText = await mediaRes.text();
    assert.match(mediaText, /URI="http:\/\/127\.0\.0\.1:\d+\/api\/dns\/proxy\/seg\.ts\?sid=/);

    const segLine = mediaText
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    assert.ok(segLine);

    // Fetch .ts segment via rewritten URL -> inherits Cookie: passport=valid_ticket & sniffs video/mp2t
    const segRes = await fetch(segLine!);
    assert.equal(segRes.status, 200);
    assert.equal(segRes.headers.get('content-type'), 'video/mp2t');
    assert.equal(segRes.headers.get('x-sniffed-format'), 'mpegts');
    const segBytes = new Uint8Array(await segRes.arrayBuffer());
    assert.equal(segBytes.byteLength, 564);
    assert.equal(segBytes[0], 0x47);
  });

  it('detects SINJALIMUNGON.ts offline placeholders and records in-memory diagnostics', async () => {
    const lanTestTransport = {
      ...DEFAULT_PROXY_TRANSPORT,
      allowPrivateLanTargets: true,
    };
    const sid = proxyCore.registerSession({
      headers: { userAgent: 'APlayer/9.0' },
      transport: lanTestTransport,
    });

    const offRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?sid=${sid}&url=${encodeURIComponent(
        `http://127.0.0.1:${upstreamPort}/offline-channel.js`
      )}`
    );
    assert.equal(offRes.status, 503);
    assert.equal(offRes.headers.get('x-stream-offline'), 'true');
    assert.equal(offRes.headers.get('x-offline-pattern'), 'SINJALIMUNGON.ts');

    const diagRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy-last-status?sid=${sid}`
    );
    const diagJson = await diagRes.json();
    assert.equal(diagJson.found, true);
    assert.equal(diagJson.diagnostic.offline, true);
    assert.equal(diagJson.diagnostic.matchedPattern, 'SINJALIMUNGON.ts');
  });

  it('strips sensitive Cookie headers across 302 redirects and cross-domain sid segments under same_origin_sensitive, and enforces bounded manifest size & binary fidelity', async () => {
    const lanSameOrigin = {
      ...DEFAULT_PROXY_TRANSPORT,
      allowPrivateLanTargets: true,
      redirectHeaderPolicy: 'same_origin_sensitive' as const,
    };

    // 1. Real HTTP 302 redirect across different hostnames (`localhost` -> `127.0.0.1`)
    lastRedirectCookieHeader = 'UNSET';
    const redirCtxStrip = proxyCore.encodeBase64Url({
      headers: {
        userAgent: 'APlayer/9.0',
        referer: 'https://portal.provider-a.com/',
        cookie: 'passport=secret',
        xForwardedFor: '127.0.0.1',
      },
      transport: lanSameOrigin,
    });
    const redirRes1 = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/seg.ts?ctx=${redirCtxStrip}&url=${encodeURIComponent(
        `http://localhost:${upstreamPort}/redirect-start`
      )}`
    );
    assert.equal(redirRes1.status, 200);
    assert.equal(lastRedirectCookieHeader, undefined);

    // 2. Real HTTP 302 redirect with `preserve_all` retains Cookie across domains
    const redirCtxKeep = proxyCore.encodeBase64Url({
      headers: {
        userAgent: 'APlayer/9.0',
        cookie: 'passport=secret',
      },
      transport: {
        ...lanSameOrigin,
        redirectHeaderPolicy: 'preserve_all' as const,
      },
    });
    const redirRes2 = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/seg.ts?ctx=${redirCtxKeep}&url=${encodeURIComponent(
        `http://localhost:${upstreamPort}/redirect-start`
      )}`
    );
    assert.equal(redirRes2.status, 200);
    assert.equal(lastRedirectCookieHeader, 'passport=secret');

    // 3. Cross-domain HLS segment requested via `sid` anchored to `https://portal.provider-a.com`
    // must NOT leak `Cookie: passport=secret` to `http://127.0.0.1`!
    lastRedirectCookieHeader = 'UNSET';
    const crossSid = proxyCore.registerSession({
      headers: {
        userAgent: 'APlayer/9.0',
        cookie: 'passport=secret',
      },
      transport: lanSameOrigin,
      originUrl: 'https://portal.provider-a.com',
      originDomain: 'portal.provider-a.com',
    });
    const crossSegRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/seg.ts?sid=${crossSid}&url=${encodeURIComponent(
        `http://127.0.0.1:${upstreamPort}/redirect-landing`
      )}`
    );
    assert.equal(crossSegRes.status, 200);
    assert.equal(lastRedirectCookieHeader, undefined);

    // 4. Oversized (> 5 MB) gzipped manifest bomb is bounded and rejected with 502 without OOM
    const bombRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?sid=${crossSid}&url=${encodeURIComponent(
        `http://127.0.0.1:${upstreamPort}/oversized-manifest.m3u8`
      )}`
    );
    assert.equal(bombRes.status, 502);
    const bombJson = await bombRes.json();
    assert.match(bombJson.error, /exceeded maximum bounded limit/i);

    // 5. Non-#EXTM3U binary payload on .js endpoint passes through byte-for-byte without UTF-8 corruption
    const binRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?sid=${crossSid}&url=${encodeURIComponent(
        `http://127.0.0.1:${upstreamPort}/binary-mislabeled.js`
      )}`
    );
    assert.equal(binRes.status, 200);
    const binBytes = Buffer.from(await binRes.arrayBuffer());
    assert.deepEqual(binBytes, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0xfd, 0x80]));

    // 6. Multi-origin channels sharing identical Cookie + transport via DnsService.getLocalProxyUrl
    // never collide on `sid` or falsely strip their own initial auth Cookie!
    const sharedHeaders = {
      userAgent: 'APlayer/9.0',
      cookie: 'passport=shared_multi_cdn_token',
    };
    const relUrlHostA = DnsService.getLocalProxyUrl(
      `http://localhost:${upstreamPort}/redirect-landing`,
      sharedHeaders,
      lanSameOrigin
    );
    const relUrlHostB = DnsService.getLocalProxyUrl(
      `http://127.0.0.1:${upstreamPort}/redirect-landing`,
      sharedHeaders,
      lanSameOrigin
    );
    const sidHostA = relUrlHostA.match(/sid=([a-f0-9]+)/i)?.[1];
    const sidHostB = relUrlHostB.match(/sid=([a-f0-9]+)/i)?.[1];
    assert.ok(sidHostA && sidHostB);
    assert.notEqual(sidHostA, sidHostB);

    lastRedirectCookieHeader = 'UNSET';
    const resHostA = await fetch(`http://127.0.0.1:${proxyPort}${relUrlHostA}`);
    assert.equal(resHostA.status, 200);
    assert.equal(lastRedirectCookieHeader, 'passport=shared_multi_cdn_token');

    lastRedirectCookieHeader = 'UNSET';
    const resHostB = await fetch(`http://127.0.0.1:${proxyPort}${relUrlHostB}`);
    assert.equal(resHostB.status, 200);
    assert.equal(lastRedirectCookieHeader, 'passport=shared_multi_cdn_token');

    // Cross-origin child segment under Host A's sid (`localhost`) targeting Host B (`127.0.0.1`) still strips Cookie!
    lastRedirectCookieHeader = 'UNSET';
    const crossChildRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/seg.ts?sid=${sidHostA}&url=${encodeURIComponent(
        `http://127.0.0.1:${upstreamPort}/redirect-landing`
      )}`
    );
    assert.equal(crossChildRes.status, 200);
    assert.equal(lastRedirectCookieHeader, undefined);
  });
});

describe('WebView Guide Name Enrichment, Wrapper Unwrapping, Radio & Segment Routing', () => {
  let mockServer: http.Server;
  let mockPort = 0;
  let proxyServer: http.Server;
  let proxyPort = 0;

  before(async () => {
    mockServer = http.createServer((req, res) => {
      const url = req.url || '/';

      // 1. Portal config.php with WebView guide + opaque CH## / KOOL / event / radio channels
      if (url.startsWith('/alb-config.php')) {
        const body = {
          webviews: [
            { id: 'main', url: `http://127.0.0.1:${mockPort}/guideV9/index.php` },
            { id: 'territur', url: `http://127.0.0.1:${mockPort}/guideV9/kategori/territur.php` },
          ],
          channels: [
            {
              id: 'tch',
              name: 'CH01',
              url: `http://127.0.0.1:${mockPort}/hls.php?id=23`,
              custom_user_agent: 'CustomChrome/155',
            },
            {
              id: 'bbvk1',
              name: 'CH64',
              url: `http://127.0.0.1:${mockPort}/bbvk1.m3u8`,
            },
            {
              id: 'bbvk11',
              name: 'CH164',
              url: `http://127.0.0.1:${mockPort}/bbvk1-backup.m3u8`,
            },
            {
              id: 'fthriller',
              name: 'CH21',
              url: `http://127.0.0.1:${mockPort}/wrapper-thriller.js?cid=abc&time=30:11:2026&signature=xyz==`,
            },
            {
              id: 'k-fthriller',
              name: 'KOOL',
              url: `http://127.0.0.1:${mockPort}/kool-thriller.m3u8`,
            },
            {
              id: 'dami3',
              name: 'dami3',
              url: `http://127.0.0.1:${mockPort}/empty-event.m3u8`,
            },
            {
              id: 'blankname',
              name: '   ',
              url: `http://127.0.0.1:${mockPort}/streams/super_cinema.m3u8`,
            },
            {
              id: 'rone',
              name: 'RADIO ONE',
              url: `http://127.0.0.1:${mockPort}/radio-aacp?mp=/stream`,
            },
            {
              id: 'rai1',
              name: 'CH90',
              url: `http://127.0.0.1:${mockPort}/rai1.m3u8`,
            },
            {
              id: 'brazzers',
              name: 'CH45',
              url: `http://127.0.0.1:${mockPort}/single-wrapper-m3u8.js`,
            },
          ],
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
        return;
      }

      // 2. Guide HTML pages (2-hop: index.php -> kombetare.php, filma.php, bbvip.php, worldtv.php -> italy.php)
      if (url === '/guideV9/index.php') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <html><body>
            <a href="kategori/kombetare.php">Kombetare</a>
            <a href="kategori/filma.php">Filma</a>
            <a href="kategori/bbvip.php">BB VIP</a>
            <a href="kategori/worldtv.php">World TV</a>
          </body></html>
        `);
        return;
      }
      if (url === '/guideV9/kategori/kombetare.php') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <a href="go:tch" class="btn btn-dark menu">
            <img src="/guideV9/images/TOPCHANNEL.png" alt="TOP CHANNEL">
            <div class="menu-titull">TOP CHANNEL</div>
          </a>
        `);
        return;
      }
      if (url === '/guideV9/kategori/filma.php') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <a href="go:fthriller" class="btn btn-dark menu">
            <img src="/guideV9/images/FILMTHRILLER.png" alt="FILM THRILLER">
            <div class="menu-titull">FILM THRILLER</div>
          </a>
        `);
        return;
      }
      if (url === '/guideV9/kategori/bbvip.php') {
        // Uses single quotes just like live AlbKanale bbvip.php!
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <a href='go:bbvk1' class='btn btn-dark menu'>
            <img src='/guideV9/images/BBVK1.png' alt='BBVIP KS 1 (A)'>
            <div class='menu-titull'>BBVIP KS 1 (A)</div>
          </a>
        `);
        return;
      }
      if (url === '/guideV9/kategori/worldtv.php') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<a href="../kategori/italy.php" class="btn">Italy</a>`);
        return;
      }
      if (url === '/guideV9/kategori/italy.php') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <a href="go:rai1" class="btn">
            <img src="/guideV9/images/RAI1.png" alt="RAI 1 HD">
            <div class="menu-titull">RAI 1 HD</div>
          </a>
        `);
        return;
      }
      if (url === '/guideV9/kategori/territur.php') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <a href="go:brazzers" class="btn">
            <img src="/guideV9/images/BRAZZERS.png" alt="BRAZZERS HD">
            <div class="menu-titull">BRAZZERS HD</div>
          </a>
        `);
        return;
      }

      // 3. HLS media playlist with `#EXTINF:` + `#EXT-X-PROGRAM-DATE-TIME:` + query-only `.php?file=seg.ts`
      if (url === '/hls.php?id=23') {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end(
          [
            '#EXTM3U',
            '#EXT-X-VERSION:6',
            '#EXT-X-TARGETDURATION:2',
            '#EXTINF:1.120000,',
            '#EXT-X-PROGRAM-DATE-TIME:2026-11-30T17:20:24.975+0000',
            '?id=23&source=1&file=seg_015894.ts',
          ].join('\n')
        );
        return;
      }

      // 4. Single-entry `#EXTINF:0,` + `#EXT-X-ENDLIST` wrapper pointing to nested `.m3u8`
      if (url.startsWith('/single-wrapper-m3u8.js')) {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end(
          [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            '#EXT-X-TARGETDURATION:10',
            '#EXT-X-ENDLIST',
            '#EXTINF:0,',
            `http://127.0.0.1:${mockPort}/real-child.m3u8`,
          ].join('\n')
        );
        return;
      }
      if (url === '/real-child.m3u8') {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end(['#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXTINF:4.0,', '/segA.ts'].join('\n'));
        return;
      }

      // 5. Single-entry `#EXTINF:0,` + `#EXT-X-ENDLIST` wrapper pointing to continuous live `/mpegts`
      if (url.startsWith('/single-wrapper-ts.js')) {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end(
          [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            '#EXT-X-ENDLIST',
            '#EXTINF:0,',
            `http://127.0.0.1:${mockPort}/live/mpegts?token=abc`,
          ].join('\n')
        );
        return;
      }
      if (url.startsWith('/live/mpegts')) {
        const tsBuf = Buffer.alloc(377, 0x11);
        tsBuf[0] = 0x47;
        tsBuf[188] = 0x47;
        tsBuf[376] = 0x47;
        res.writeHead(200, { 'Content-Type': 'video/mpeg' });
        res.end(tsBuf);
        return;
      }

      // 6. Empty `#EXTM3U` event feed (0 media URIs)
      if (url === '/empty-event.m3u8') {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\n');
        return;
      }

      // 7. Icecast `audio/aacp` live radio stream (open streaming socket with bogus huge Content-Length)
      if (url.startsWith('/radio-aacp')) {
        res.writeHead(200, {
          'Content-Type': 'audio/aacp',
          'icy-name': 'Radio One 94',
          'Content-Length': '999999999',
        });
        res.write(Buffer.from('ID3mockaudioframes'));
        req.on('close', () => {
          try {
            res.end();
          } catch {}
        });
        return;
      }

      // 8. Broken PHP wrapper returning HTML webpage instead of media
      if (url === '/broken-embed.php') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!DOCTYPE html><html><body>Stream moved</body></html>');
        return;
      }

      res.writeHead(404);
      res.end();
    });

    mockPort = await listenEphemeral(mockServer);

    proxyServer = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const query: Record<string, string> = {};
      parsed.searchParams.forEach((v, k) => {
        query[k] = v;
      });
      if (req.method === 'POST' && parsed.pathname === '/api/json-portal/bootstrap') {
        proxyCore.handleJsonBootstrapRequest(req, res);
        return;
      }
      if (req.method === 'GET' && parsed.pathname === '/api/dns/proxy-last-status') {
        proxyCore.handleProxyLastStatus(req, res, query);
        return;
      }
      if (parsed.pathname === '/api/dns/proxy' || parsed.pathname.startsWith('/api/dns/proxy/')) {
        proxyCore.handleStreamProxyRequest(req, res, {
          query,
          proxyOriginPrefix: `http://127.0.0.1:${proxyPort}`,
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    proxyPort = await listenEphemeral(proxyServer);
  });

  after(async () => {
    await closeServer(proxyServer);
    await closeServer(mockServer);
  });

  it('crawls multi-hop WebView guide pages and resolves CH##, KOOL mirrors, event feeds, logos, and groups', async () => {
    const cfg = JsonPortalService.createDefaultConfig('vinebre_config');
    cfg.endpointUrl = `http://127.0.0.1:${mockPort}/alb-config.php`;
    const lanTransport = { ...DEFAULT_PROXY_TRANSPORT, allowPrivateLanTargets: true };

    const bootRes = await fetch(`http://127.0.0.1:${proxyPort}/api/json-portal/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: JsonPortalService.buildBootstrapUrl(cfg),
        headers: JsonPortalService.resolveBootstrapHeaders(cfg),
        transport: lanTransport,
      }),
    });
    assert.equal(bootRes.status, 200);
    const bootJson = await bootRes.json();
    assert.equal(bootJson.success, true);

    const parsed = JsonPortalService.parsePortalJsonPayload(
      bootJson.data,
      cfg,
      'alb',
      bootJson.guideMetadata
    );
    assert.equal(parsed.channels.length, 10);
    assert.equal(parsed.hasEphemeralSignedStreams, true);

    const byPid = new Map(parsed.channels.map((c) => [c.portalChannelId, c]));
    assert.equal(byPid.get('tch')?.name, 'TOP CHANNEL');
    assert.equal(byPid.get('tch')?.group, 'Albanian TV');
    assert.equal(byPid.get('tch')?.logo, `http://127.0.0.1:${mockPort}/guideV9/images/TOPCHANNEL.png`);

    // Single-quoted `go:bbvk1` + backup `bbvk11`
    assert.equal(byPid.get('bbvk1')?.name, 'BBVIP KS 1 (A)');
    assert.equal(byPid.get('bbvk11')?.name, 'BBVIP KS 1 (B)');
    assert.equal(byPid.get('bbvk11')?.logo, `http://127.0.0.1:${mockPort}/guideV9/images/BBVK1.png`);

    // `k-fthriller` KOOL mirror inherits FILM THRILLER name, logo, and Movies group
    assert.equal(byPid.get('fthriller')?.name, 'FILM THRILLER');
    assert.equal(byPid.get('k-fthriller')?.name, 'FILM THRILLER (KOOL)');
    assert.equal(byPid.get('k-fthriller')?.group, 'Movies');
    assert.equal(
      byPid.get('k-fthriller')?.logo,
      `http://127.0.0.1:${mockPort}/guideV9/images/FILMTHRILLER.png`
    );

    // 2-hop World TV -> Italy sub-page & extra `territur.php` webview
    assert.equal(byPid.get('rai1')?.name, 'RAI 1 HD');
    assert.equal(byPid.get('rai1')?.group, 'Italy');
    assert.equal(byPid.get('brazzers')?.name, 'BRAZZERS HD');
    assert.equal(byPid.get('brazzers')?.group, 'Adult 18+');

    // Event feed humanizer, whitespace-name URL slug fallback, and audio detection
    assert.equal(byPid.get('dami3')?.name, 'DamiTV Event 3');
    assert.equal(byPid.get('dami3')?.group, 'Live Events');
    assert.equal(byPid.get('blankname')?.name, 'Super Cinema');
    assert.equal(byPid.get('rone')?.isAudioOnly, true);

    // Favorite remapping survives display-name upgrade (`CH01` -> `TOP CHANNEL`) via `portalChannelId`
    const oldCh = [{ ...byPid.get('tch')!, id: 'alb:legacy-id', name: 'CH01' }];
    const newCh = [{ ...byPid.get('tch')!, id: 'alb:new-id', name: 'TOP CHANNEL' }];
    assert.deepEqual(remapChannelIdsAcrossReload(['alb:legacy-id'], oldCh, newCh, 'alb'), [
      'alb:new-id',
    ]);
  });

  it('routes #EXTINF + #EXT-X-PROGRAM-DATE-TIME .php segments to /seg.ts, unwraps single #EXTINF:0 wrappers, and normalizes audio/aacp', async () => {
    const lanTransport = { ...DEFAULT_PROXY_TRANSPORT, allowPrivateLanTargets: true };
    const ctxB64 = proxyCore.encodeBase64Url(JSON.stringify({ headers: {}, transport: lanTransport }));

    // 1. `#EXTINF:` followed by `#EXT-X-PROGRAM-DATE-TIME:` on `/hls.php?id=23` must rewrite segment to `/seg.ts`, NOT `/stream.m3u8`
    const hlsPhpRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?ctx=${ctxB64}&url=${encodeURIComponent(
        `http://127.0.0.1:${mockPort}/hls.php?id=23`
      )}`
    );
    assert.equal(hlsPhpRes.status, 200);
    const rewrittenPhpM3u = await hlsPhpRes.text();
    assert.match(rewrittenPhpM3u, /\/api\/dns\/proxy\/seg\.ts\?/);
    assert.equal(rewrittenPhpM3u.includes('/api/dns/proxy/stream.m3u8?'), false);

    // 2. Single-entry `#EXTINF:0,` wrapper unwraps nested `.m3u8` transparently
    const unwrapM3uRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?ctx=${ctxB64}&url=${encodeURIComponent(
        `http://127.0.0.1:${mockPort}/single-wrapper-m3u8.js`
      )}`
    );
    assert.equal(unwrapM3uRes.status, 200);
    const unwrappedM3uText = await unwrapM3uRes.text();
    assert.match(unwrappedM3uText, /segA\.ts/);
    assert.equal(unwrappedM3uText.includes('#EXT-X-ENDLIST'), false);

    // 3. Single-entry `#EXTINF:0,` wrapper unwraps continuous live `/mpegts` (`0x47` sync) directly to `video/mp2t`
    const unwrapTsRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?ctx=${ctxB64}&url=${encodeURIComponent(
        `http://127.0.0.1:${mockPort}/single-wrapper-ts.js`
      )}`
    );
    assert.equal(unwrapTsRes.status, 200);
    assert.equal(unwrapTsRes.headers.get('x-sniffed-format'), 'mpegts');
    assert.equal(unwrapTsRes.headers.get('content-type'), 'video/mp2t');
    const tsBytes = Buffer.from(await unwrapTsRes.arrayBuffer());
    assert.equal(tsBytes[0], 0x47);
    assert.equal(tsBytes[188], 0x47);
    assert.equal(
      proxyCore.extractSingleWrapperTarget(
        '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:0.5,\n/lowlat-chunk.php',
        'http://cdn.example.com/live/index.m3u8'
      ),
      null
    );

    // 4. Empty `#EXTM3U` (`#EXT-X-STREAM-INF` with 0 URIs) reports 503 Offline (`empty_manifest`)
    const emptyRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?ctx=${ctxB64}&url=${encodeURIComponent(
        `http://127.0.0.1:${mockPort}/empty-event.m3u8`
      )}`
    );
    assert.equal(emptyRes.status, 503);
    assert.equal(emptyRes.headers.get('x-stream-offline'), 'true');
    assert.equal(emptyRes.headers.get('x-offline-pattern'), 'empty_manifest');

    // 5. Audio radio stream uses `/stream.mp3`, normalizes `audio/aacp` -> `audio/aac`, and strips ICY Content-Length
    const radioProxyRel = DnsService.getLocalProxyUrl(
      `http://127.0.0.1:${mockPort}/radio-aacp?mp=/stream`,
      { userAgent: 'CustomRadioUA/1.0' },
      lanTransport,
      'audio'
    );
    assert.match(radioProxyRel, /\/api\/dns\/proxy\/stream\.mp3\?/);
    const radioRes = await fetch(`http://127.0.0.1:${proxyPort}${radioProxyRel}`);
    assert.equal(radioRes.status, 200);
    assert.equal(radioRes.headers.get('x-sniffed-format'), 'audio');
    assert.equal(radioRes.headers.get('content-type'), 'audio/aac');
    assert.equal(radioRes.headers.get('content-length'), null);
    const radioReader = radioRes.body?.getReader();
    if (radioReader) {
      const firstAudioChunk = await radioReader.read();
      assert.equal(Buffer.from(firstAudioChunk.value || []).toString('utf8'), 'ID3mockaudioframes');
      await radioReader.cancel();
    }

    // 6. Broken PHP embed returning `<!DOCTYPE html>` records `sniffedFormat: 'html'` diagnostic
    const htmlUrl = `http://127.0.0.1:${mockPort}/broken-embed.php`;
    const htmlRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy/stream.m3u8?ctx=${ctxB64}&url=${encodeURIComponent(htmlUrl)}`
    );
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('x-sniffed-format'), 'html');
    const diagRes = await fetch(
      `http://127.0.0.1:${proxyPort}/api/dns/proxy-last-status?url=${encodeURIComponent(htmlUrl)}`
    );
    const diagJson = await diagRes.json();
    assert.equal(diagJson.diagnostic?.sniffedFormat, 'html');

    // 7. Single-entry #EXTINF:0 / #EXTINF:-1 wrapper without #EXT-X-TARGETDURATION unwraps live .ts streams,
    //    while real HLS playlists with #EXT-X-TARGETDURATION and discrete .ts segments stay intact
    const unwrappedLiveTs = proxyCore.extractSingleWrapperTarget(
      '#EXTM3U\n#EXTINF:0,\nhttp://cdn.example.com/live/channel.ts',
      'http://portal.example.com/stream.js'
    );
    assert.equal(unwrappedLiveTs?.href, 'http://cdn.example.com/live/channel.ts');
    assert.equal(
      proxyCore.extractSingleWrapperTarget(
        '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\n/seg0.ts',
        'http://cdn.example.com/live/index.m3u8'
      ),
      null
    );

    // 8. Relative channel URLs in JSON Portal payload resolve against config.endpointUrl
    const relCfg = {
      ...JsonPortalService.createDefaultConfig('vinebre_config'),
      endpointUrl: 'https://portal.example.com/api/config.php',
    };
    const relParsed = JsonPortalService.parsePortalJsonPayload(
      {
        channels: [
          {
            id: 'rel1',
            name: 'Relative Channel',
            url: '/streams/rel1.js?m=Google Pixel 8',
          },
        ],
      },
      relCfg
    );
    assert.equal(relParsed.channels.length, 1);
    assert.equal(
      relParsed.channels[0].streamUrl,
      'https://portal.example.com/streams/rel1.js?m=Google%20Pixel%208'
    );

    // 9. Backup channel matching & ignoreOfflinePlaceholders proxy override
    const mainCh = {
      id: 'jp-1-bbvk1',
      num: 1,
      name: 'BB VIP Kosova 1 (A)',
      group: 'Reality & Events',
      streamUrl: 'https://portal.example.com/bbvk1.js',
      sourceId: 'src-1',
    };
    const backupCh = {
      id: 'jp-1-bbvk11',
      num: 2,
      name: 'BB VIP Kosova 1 (B)',
      group: 'Reality & Events',
      streamUrl: 'https://portal.example.com/bbvk11.js',
      sourceId: 'src-1',
    };
    const unrelatedCh = {
      id: 'jp-1-bbvk2',
      num: 3,
      name: 'BB VIP Kosova 2',
      group: 'Reality & Events',
      streamUrl: 'https://portal.example.com/bbvk2.js',
      sourceId: 'src-1',
    };
    assert.equal(
      JsonPortalService.findBackupChannel(mainCh, [mainCh, unrelatedCh, backupCh])?.id,
      'jp-1-bbvk11'
    );

    const bypassOfflineProxyUrl = await DnsService.resolveStreamUrl(
      'https://portal.example.com/live.js',
      undefined,
      { ignoreOfflinePlaceholders: true }
    );
    const bypassQuery = new URL('http://localhost' + bypassOfflineProxyUrl).searchParams;
    const decodedBypassCtx = JSON.parse(
      Buffer.from(
        (bypassQuery.get('ctx') || '').replace(/-/g, '+').replace(/_/g, '/'),
        'base64'
      ).toString('utf8')
    );
    assert.deepEqual(decodedBypassCtx.transport.offlinePlaceholderPatterns, []);
  });
});
