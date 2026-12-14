# Authenticated JSON Portals, Header Directives & Unified webOS Stream Proxy

> **Navigation**: [README](../README.md) · [System Architecture Overview](architecture.md) · [Streaming Engine, DNS & Remote Navigation](streaming-and-navigation.md) · **JSON Portals & Stream Proxy** · [10-Foot UI Design System & i18n Guide](ui-and-i18n.md) · [Build Pipeline & webOS Deployment](build-and-deployment.md)

---

## 1. Architectural Overview & Why Browser Players Need a Local Companion Proxy

Standard Smart TV browser APIs (`<video>`, `fetch`, `XMLHttpRequest`, and MSE libraries like `hls.js` / `mpegts.js` / `Shaka Player`) cannot directly play multi-stage authenticated IPTV portals or header-locked M3U streams on LG webOS (`file://` origin, Chromium 53+ baseline) because:

1. **W3C Forbidden Request Headers**: Browser runtimes strip or block JavaScript overrides of `User-Agent`, `Referer`, `Origin`, `Cookie`, and `Host`, while HTML5 `<video src="...">` exposes zero HTTP header hooks.
2. **Stage 1 Dynamic JSON Bootstrap (`config.php`)**: Portals require a parameterized `GET` with persisted hardware hex telemetry (`device`, `android`, `model` `%20`-encoded) and custom `User-Agent`, `Referer`, and `Cookie` headers before returning JSON channel rosters.
3. **Disguised `.js` / `.php` Wrappers & Signed Query Spaces**: Stage 2/3 streams serve `#EXTM3U` manifests from `.js` or `.php` URLs with `Content-Type: application/javascript`, embed raw unencoded spaces inside HMAC-signed URLs (`m=Google Pixel 8&signature=...`), chain cross-origin redirects, and emit offline placeholder clips (such as `SINJALIMUNGON.ts`) when a station is off-air.

**The IPTV Player PRO** solves all three stages natively on LG webOS 4.0–26+ without sacrificing hardware HEVC/4K/HDR/Dolby Atmos decoding or burning single-use stream tokens.

---

## 2. Master Parameter & Mechanism Reference

| Stage | Parameter / Mechanism | Layer | Format / Default | Failure Mode if Omitted | Customization in UI |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Stage 1** | `endpointUrl` (`config.php`) | [JsonPortalService.ts](../src/services/JsonPortalService.ts) | `https://host/config.php` | Cannot retrieve channel catalog | **Settings → Playlist Sources → JSON Portal** |
| **Stage 1** | `device` (`deviceHexId`) | `JsonPortalService` | 16-char lowercase hex (`a1b2c3d4e5f60708`) | `401`/`403` or empty `channels[]` | Editable + **Regenerate 16-Hex** button |
| **Stage 1** | `android` / `model` | `JsonPortalService` | `14` / `Google%20Pixel%208` (`encodeURIComponent`) | Malformed query or signature mismatch if `+` is used | **Advanced Headers & Params** + quick chips |
| **Stage 1** | Bootstrap `User-Agent` & `Referer` | `proxyCore.js` (`/api/json-portal/bootstrap`) | Preset or custom string | Upstream WAF blocks TV browser UA | Preset selector + manual inputs |
| **Stage 1** | Smart `Cookie` (`cookieMode`) | `JsonPortalService` | `static_value` (`Update=1763997662`), `dynamic_epoch`, `{epoch}`, or `none` | Portal rejects unauthenticated bootstrap | 4-way **Bootstrap Cookie Mode** selector |
| **Stage 2** | Source-Deduplicated `defaultStreamHeaders` | `PlaylistSource` + `Channel.streamHeaders` | `APlayer/9.0 (Linux; Android {os}) ExoPlayer/1.0` | `5 MB` `localStorage` quota bloat if repeated per channel | Stored once per source; per-channel diffs only |
| **Stage 2** | Per-Channel `headers` (`Referer`, `Origin`, `Cookie`, `X-Forwarded-For`) | [proxyCore.js](../bundled-service/proxyCore.js) | e.g. `Cookie: passport=...`, `X-Forwarded-For: 127.0.0.1` | Upstream CDN returns `HTTP 403` or `HTTP 404` | Imported automatically from JSON or M3U |
| **Stage 2** | M3U `#EXTVLCOPT`, `#KODIPROP` & `\|Header=` | [StreamingPlaylistParser.ts](../src/services/StreamingPlaylistParser.ts) | `#EXTVLCOPT:http-user-agent=...`, `url\|Referer=...` | Headers ignored by standard web M3U parsers | Parsed automatically on M3U file/URL import |
| **Stage 2** | Signed URL Space Sanitizer | `sanitizeSignedUrlSpaces()` | Raw `' '` (`0x20`) → `%20` without touching `+`/`=`/`signature` | Node `ERR_UNESCAPED_CHARACTERS` or broken HMAC digest | **Signed URL Space (%20) Sanitizer** toggle |
| **Stage 3** | webOS Luna `keepAlive` Subscription | [service.js](../bundled-service/service.js) + [DnsService.ts](../src/services/DnsService.ts) | `luna://com.theiptvplayerpro.app.service/keepAlive` (`subscribe: true`) | webOS `ActivityManager` kills `:8080` after 5 seconds | Automatic on app boot via `WebOSServiceBridge` |
| **Stage 3** | Session Context ID (`sid`) | `proxyCore.js` (`sessionStore`) | 12-hex FNV hash (max 256 LRU, 6h TTL) | 50 KB manifest bloats to 1 MB+ if base64 `ctx` repeats | Automatic via `/api/dns/proxy-session` |
| **Stage 3** | Inline `4 KB` Body Sniffer (`#EXTM3U` / `<MPD` / `0x47`) | `proxyCore.js` (`/api/dns/proxy/stream.m3u8`) | Normalizes `.js`/`.php` to `application/vnd.apple.mpegurl` | Player rejects `application/javascript` MIME type | **Wrapper & Demux Sniffing Mode** (`dns` section) |
| **Stage 3** | Scoped Redirect Policy | `scopeHeadersForTarget()` | `same_origin_sensitive` (default), `preserve_all`, `origin_only` | Session cookies leaked to third-party ad/CDN domains | **Redirect Header & Cookie Policy** selector |
| **Stage 3** | SSRF Loopback & Private-LAN Guard | `isPrivateOrLoopbackIp()` | Blocks `127.0.0.0/8`, RFC1918, `169.254.0.0/16`, `::1`, `fc00::/7` | Malicious manifest probes home router / TV services | **Allow Private LAN Targets** (default `OFF`) |
| **Stage 3** | Offline Placeholder Detection | `inspectHlsOfflineStatus()` | `SINJALIMUNGON.ts, offline.ts` → `HTTP 503` + `X-Stream-Offline` | Misleading decoder error loops & unwanted channel skipping | **Offline Stream Placeholder Filenames** |
| **Stage 3** | Zero-Latency Transport Pooling & DNS Cache | `proxyCore.js` + `service.js` | Pooled Keep-Alive agents (`maxCachedSessions: 32`), `TCP_NODELAY`, 512-entry LRU DNS cache (3 min TTL), zero-copy binary fast-path | +150–400 ms TCP/TLS + DNS stall on every 2–6s `.ts` segment | Automatic (always enabled) |

---

## 3. LG webOS Runtime & Hardware Integration Details

### 3.1 Luna Service Bus Keep-Alive (`ActivityManager` Protection)
On LG webOS TVs, packaged Node.js services in `/usr/palm/services/com.theiptvplayerpro.app.service` do not run as boot daemons and are terminated after ~5 seconds of Luna inactivity.
- [service.js](../bundled-service/service.js) registers `keepAlive` (`public: true` in [services.json](../bundled-service/services.json)) and retains subscribed `message` handles in `activeLunaSubscriptions`.
- On startup in [App.tsx](../src/App.tsx), `DnsService.ensureBundledServiceAwake()` opens a persistent `subscribe: true` call using `window.webOS?.service?.request || window.WebOSServiceBridge || window.PalmServiceBridge`, ensuring port `:8080` wakes immediately and stays alive for continuous HLS segment proxying.

### 3.2 Node 6/8+ CommonJS Baseline & Bounded Decompression
webOS 4.0 ships Node.js `v6.11` / `v8.12`. [proxyCore.js](../bundled-service/proxyCore.js) uses strict ES6 CommonJS:
- Avoids Node 14.18+ `Buffer.from(..., 'base64url')` via explicit `encodeBase64Url` / `decodeBase64Url`.
- Feature-detects `minVersion: 'TLSv1.2'` (Node 11.4+) and falls back cleanly from `global.URL` to `require('url')`.
- Enforces incremental streaming byte caps (`5 MB` on HLS manifests, `10 MB` on Stage 1 JSON) across `zlib.createGunzip()` / `zlib.createInflate()` streams so compressed upstream responses cannot trigger OOM on 1 GB RAM TVs.

### 3.3 Zero Preflight Token Burn & Hardware-First Native Playback
Many IPTV portals sign URLs with single-use tokens (`&signature=...` or `Cookie: passport=...`). Issuing a separate `HEAD`/`GET` preflight probe from the browser before `<video>` loads the stream would invalidate the token and double channel-zapping latency.
1. `PlaybackEngine` assigns `/api/dns/proxy/stream.m3u8?sid=<12hex>&ctx=<b64url>&url=<encoded>` **directly** to `Native HTML5` (`video.src`, keeping `playbackRate === 1.0`).
2. `proxyCore.js` peeks the first `4 KB` on that single upstream connection, rewrites disguised `.js`/`.php` `#EXTM3U` manifests (including recursive child wrappers and `#EXT-X-KEY` URIs) using compact `?sid=<12hex>` links, and returns `Content-Type: application/vnd.apple.mpegurl` so webOS hardware GStreamer decodes HEVC/HDR/Dolby Atmos directly.
3. Only if `<video>` fires an error does `PlaybackEngine` read `GET /api/dns/proxy-last-status?sid=<12hex>` from local proxy RAM (`0` extra upstream hits) to display the **Channel Signal Offline** banner (`SINJALIMUNGON.ts`) or cascade directly to `mpegts.js` / `Shaka Player`. Upstream connection errors and transient upstream resets in `proxyCore.js` are retried and surfaced cleanly with structured proxy diagnostics.

### 3.4 Zero-Latency Segment Streaming (`Keep-Alive`, `TCP_NODELAY`, DNS Cache & Zero-Copy Fast-Path)
To eliminate per-segment stalls on LG TV Wi-Fi:
- **Pooled Keep-Alive Agents**: `proxyCore.js` reuses shared `httpKeepAliveAgent`, `httpsStrictAgent`, and `httpsPermissiveAgent` pools (`keepAlive: true`, `maxSockets: 16`, `maxFreeSockets: 6`, `maxCachedSessions: 32`) so subsequent `.ts` chunks skip TCP 3-way and TLS handshakes.
- **Zero Nagle Delay**: Both `service.js` (`server.keepAliveTimeout = 30000`, `server.on('connection')`) and `proxyCore.js` call `socket.setNoDelay(true)` on loopback (`127.0.0.1:8080`) and upstream sockets.
- **SSRF-Validated DNS Cache**: `resolveAndValidateTarget()` caches validated IPv4/IPv6 resolutions in a 512-entry LRU map (3-minute TTL, scoped by `allowPrivateLan`) for 0 ms repeat-segment DNS lookups.
- **Zero-Copy Binary Fast-Path**: Confirmed binary media responses (`video/mp2t`, `video/mp4`, `video/iso.segment`, and non-M3U `audio/` without gzip/deflate when `demuxSniffMode !== 'force_hls'`) bypass the `4 KB` peek buffer and pipe directly to `res`.

---

## 4. Why `.m3u` `#EXTVLCOPT` Alone Is Insufficient (and CLI Testing Appendix)

Plain `.m3u` files with `#EXTVLCOPT` cannot handle Stage 1 JSON `config.php` bootstrapping, cross-origin cookie scoping, or browser `<video>` forbidden header injection on their own. Inside **The IPTV Player PRO**, however, `#EXTVLCOPT`, `#KODIPROP`, and `|Header=Value` directives **are** parsed into `Channel.streamHeaders` and automatically tunneled through `proxyCore.js`.

For external desktop verification of raw Stage 2/3 URLs outside the TV:

```bash
# mpv verification with custom headers, permissive TLS, and forced HLS demuxing on .js wrappers
mpv --user-agent="APlayer/9.0 (Linux; Android 14) ExoPlayer/1.0" \
    --referrer="https://portal.example.com/" \
    --http-header-fields="Origin: https://portal.example.com,Cookie: passport=TOKEN,X-Forwarded-For: 127.0.0.1" \
    --tls-verify=no \
    --demuxer-lavf-format=hls \
    "https://cdn.example.com/wrapper.js?cid=1&m=Google%20Pixel%208&signature=BASE64SIG"

# ffplay / ffmpeg verification with CRLF headers and automatic socket reconnect
ffplay -user_agent "APlayer/9.0 (Linux; Android 14) ExoPlayer/1.0" \
       -headers $'Referer: https://portal.example.com/\r\nOrigin: https://portal.example.com\r\nCookie: passport=TOKEN\r\nX-Forwarded-For: 127.0.0.1\r\n' \
       -reconnect 1 -reconnect_streamed 1 -tls_verify 0 -f hls \
       "https://cdn.example.com/wrapper.js?cid=1&m=Google%20Pixel%208&signature=BASE64SIG"
```
