# Streaming Engine, DNS & Remote Navigation

> **Navigation**: [README](../README.md) · [System Architecture Overview](architecture.md) · **Streaming Engine, DNS & Remote Navigation** · [10-Foot UI Design System & i18n Guide](ui-and-i18n.md) · [Build Pipeline & webOS Deployment](build-and-deployment.md)

---

## 1. Multi-Engine Playback Pipeline (`PlaybackEngine.ts`)

[PlaybackEngine.ts](../src/services/PlaybackEngine.ts) manages a single `<video>` element across four decoder backends (`native`, `hls`, `mpegts`, `shaka`) plus an `auto` selector (`PlayerEngineType` in [iptv.ts](../src/types/iptv.ts)). All backends share the same player shell ([VideoPlayer.tsx](../src/components/Player/VideoPlayer.tsx)) and overlays.

### Engine Selection & Capabilities

| Mode (`playerEngine`) | Mechanism | Selection Logic (`loadStream`) | Hardware & Buffer Behavior |
| :--- | :--- | :--- | :--- |
| **`native`** *(Default)* | Direct `video.src = url` | Default setting in `StorageService.DEFAULT_SETTINGS`; assigns `video.src` directly for zero-reset fast zapping | Hardware decoding on webOS; HDR10 / Dolby Vision / HLG / Dolby Atmos eARC passthrough. Strictly enforces `video.playbackRate = 1.0`. |
| **`auto`** | Heuristic URL probe | Selects `shaka` if URL contains `.mpd` or `/dash/`; selects `mpegts` if `.ts` or `mpegts` without `.m3u8`; otherwise `native` | Balances hardware native decoding with automatic MSE fallback for DASH and raw HTTP-TS. |
| **`hls`** | `hls.js` (`^1.7.3`) MSE | Lazy-loaded on demand (`import('hls.js')`), falls back to `native` if MSE is unsupported | Web worker enabled, `capLevelToPlayerSize: false`, `lowLatencyMode: false`, lean webOS MSE bounds (`computeWebOsHlsBufferConfig`: `liveBackBufferLength: 0`, `backBufferLength: 6`, `maxBufferLength: 8–30s`, `maxMaxBufferLength: 16–45s`, `maxBufferSize: 30 MB`) to avoid 5s Blink GC stalls. |
| **`mpegts`** | `mpegts.js` (`^1.8.2`) | Lazy-loaded for raw HTTP MPEG-TS streams | `enableWorker: true`, fast-zap `stashInitialSize: 128 KB`, lean backward cleanup (`8s` max / `4s` min), smooth `1.0x` playback without latency chasing. |
| **`shaka`** | `shaka-player` (`^5.2.12`) | Lazy-loaded for MPEG-DASH (`.mpd`) and adaptive/EME streams | Dynamically configured `bufferingGoal`, `rebufferingGoal`, and `bufferBehind`. |

### Player Overlays & Diagnostics (`src/components/Player/`)

- [VideoPlayer.tsx](../src/components/Player/VideoPlayer.tsx): Coordinates `PlaybackEngine`, OSD auto-hide timers, channel dial buffer, D-pad channel stepping, pure digital corner clock (`streamClockStyle`), and modal priority on `BACK`. Gates `setMetrics` behind `isMetricsVisibleRef` (`isOsdVisible || isInfoModalOpen`) for **0Hz React re-renders** during uninterrupted fullscreen playback.
- [OSD.tsx](../src/components/Player/OSD.tsx): 10-foot top/bottom bar displaying channel number, logo, favorite status, current EPG progress, **Up Next** Live Peek pill, and playback/DVR controls. Returns `null` when hidden (`!isVisible`) so zero overlay nodes sit over the hardware video plane.
- [MultiViewPlayer.tsx](../src/components/Player/MultiViewPlayer.tsx): 2-channel Picture-by-Picture split-screen (`LEFT`/`RIGHT` audio focus, `UP`/`DOWN` zap, `ENTER` promote to fullscreen). On consumer LG webOS TVs (`isWebOsTvRuntime()`), guards the single hardware video decoder by decoding the focused pane in hardware with instant swap while preserving dual simultaneous `<video>` on desktop browsers.
- [StreamInfoModal.tsx](../src/components/Player/StreamInfoModal.tsx): Real-time diagnostics (`Engine`, `Resolution @ FPS`, `HDR`, `Video Codec`, `Audio Pipeline`, bitrate, dropped frames, buffer seconds).
- [AudioSubtitleSelector.tsx](../src/components/Player/AudioSubtitleSelector.tsx): Slide-over selector for multi-audio and subtitle tracks.
- [ChannelQuickPicker.tsx](../src/components/Player/ChannelQuickPicker.tsx): Virtualized slide-over channel list (`VirtualList`) for zapping without leaving playback, preserving Xtream/custom category order and hiding locked 18+ channels while locked.
- [RadioStageView.tsx](../src/components/Player/RadioStageView.tsx): 4-layout audio-only stage (`isRadioStreamChannel`) with persisted `radioInterface` selection.
- [NumberOverlay.tsx](../src/components/Player/NumberOverlay.tsx) & [SleepTimerOverlay.tsx](../src/components/Player/SleepTimerOverlay.tsx): Numeric channel-dial HUD and self-contained local-tick countdown sleep timer (`endsAt` timestamp so root `App.tsx` has 0Hz re-renders while active, with final-60-second Stay Awake / Cancel alert).

---

## 2. Stall Watchdog & 3-Attempt Auto-Recovery

Before starting playback, `PlaybackEngine.loadStream()` validates that the URL protocol is `http:`, `https:`, or `blob:`, runs `DnsService.resolveStreamUrl(url)`, clears prior timers, starts `startWatchdog()` (`1000 ms` interval), and starts `startMetricsMonitor()` only when `onMetricsUpdate` is registered (skipping unused 1Hz polling on preview/ambient players).

```mermaid
flowchart TD
  POLL["Watchdog Poll Every 1000 ms (unpaused, not ended, playbackRate=1.0)"] --> CHECK{"Playhead Frozen?"}
  CHECK -- "No" --> RESET["Reset stallCount = 0; clear recoveryAttempts after 10 healthy ticks"]
  CHECK -- "Yes" --> INC["Increment stallCount"]
  INC --> TRIG{"Initial >= 18s OR Playing >= 8s?"}
  TRIG -- "No" --> POLL
  TRIG -- "Yes" --> STEP1["Attempt 1: Soft Nudge (if >= 1.5s buffered ahead, play)"]
  STEP1 --> RECOVER1{"Stream Resumes?"}
  RECOVER1 -- "Yes" --> RESET
  RECOVER1 -- "No (next trigger)" --> STEP2["Attempt 2: DnsService.getBypassStreamUrl(url, 1) + Engine Hot-Swap"]
  STEP2 --> RECOVER2{"Stream Resumes?"}
  RECOVER2 -- "Yes" --> RESET
  RECOVER2 -- "No (next trigger)" --> STEP3["Attempt 3: DnsService.getBypassStreamUrl(url, 2) Direct IPv4 Bypass + Hard Reload"]
  STEP3 --> RECOVER3{"Attempts > maxRecoveryAttempts (default 3)?"}
  RECOVER3 -- "Yes" --> FAIL["handleWatchdogFailure(): teardownActiveMedia() + surface error overlay (manual Retry / Backup)"]
```

> **Memory & Stability Protection:** Stream failures never trigger automatic background full-playlist reloads or runaway 3.5s channel auto-advancing; `handleWatchdogFailure()` immediately tears down failed decoders/MSE buffers to prevent LG webOS OOM restarts and leaves manual **Retry**, **Backup**, and **Refresh Portal** controls on screen.

### Smooth 1.0x Buffer Management (`PlaybackEngine.ts`)

- All engines strictly maintain `video.playbackRate = 1.0` so live buffers never drain or cause A/V stutter on LG webOS hardware decoders.
- `hls.js` purges live back-buffers immediately (`liveBackBufferLength: 0`, `backBufferLength: 6`) and caps `maxBufferSize` at `30 MB` (`computeWebOsHlsBufferConfig`), while `mpegts.js` uses `stashInitialSize: 128 KB` and `8s / 4s` backward cleanup.

---

## 3. Smart DNS, Anti-Block & Domain Bypass (`DnsService.ts`)

[DnsService.ts](../src/services/DnsService.ts) protects both API/playlist fetches (`fetchWithDns`) and media stream URLs (`resolveStreamUrl` / `getBypassStreamUrl`) against ISP DNS poisoning and blocked provider domains.

### Defaults & DNS Presets (`DNS_PRESETS`)

`StorageService.DEFAULT_SETTINGS` enables Smart DNS by default with `dnsProvider: 'cloudflare'`, `primaryDns: '1.1.1.1'`, `secondaryDns: '8.8.8.8'`, `dohEndpoint: 'https://1.1.1.1/dns-query'`, `dnsEnabled: true`, `dnsOverHttps: true`, `dnsStreamProxy: false`, `antiBlockMode: 'smart'`, and `streamUserAgent: 'tivimate'`.

Supported presets: `cloudflare` (`1.1.1.1` / `1.0.0.1`), `google` (`8.8.8.8` / `8.8.4.4`), `hybrid` (`1.1.1.1` / `8.8.8.8`), `quad9` (`9.9.9.9` / `149.112.112.112`), `adguard` (`94.140.14.14` / `94.140.15.15`), `system` (OS DHCP default), and `custom` (arbitrary IPv4 / DoH; entering `4.4.4.4` automatically adds `8.8.4.4` and `4.2.2.4` as companions).

### Hostname Resolution Chain (`resolveHostname`)

1. **In-Memory LRU + `localStorage` Cache**: Keyed by hostname (`MAX_DNS_CACHE_ENTRIES = 250`, respects TTL, persists last 100 entries under `webos_iptv_dns_cache_v1`).
2. **Local Companion UDP/TCP Resolver (`1800 ms` timeout)**: Queries `GET http://127.0.0.1:${lanPort}/api/dns/resolve?hostname=...` on the bundled webOS Node service (`dns.Resolver.resolve4`).
3. **Direct-IP DNS-over-HTTPS Fallback (`2500 ms` timeout per target)**: Queries literal IP DoH endpoints (`https://1.1.1.1/dns-query`, `https://8.8.8.8/resolve`, `https://9.9.9.9:5053/dns-query`, `https://94.140.14.14/dns-query`, or custom `dohEndpoint`) with `Accept: application/dns-json`, bypassing ISP DNS entirely.

### Anti-Block Modes, Domain Mirrors & Luna Bus Integration

| Anti-Block Mode (`antiBlockMode`) | Stream Behavior (`resolveStreamUrl`) |
| :--- | :--- |
| **`smart`** *(Default)* | Zero-blocking direct playback while asynchronously warming the DNS cache; escalates to `/api/dns/proxy` (Attempt 1) and direct IPv4 rewrite (Attempt 2) via `getBypassStreamUrl()` if playback stalls or fails. |
| **`local_proxy`** | Wraps stream URLs through `/api/dns/proxy?ua=...&url=...` (using `http://127.0.0.1:${lanPort}` when running from `file://` on webOS), spoofing User-Agent and rewriting HLS `.m3u8` segment/key URIs. |
| **`ip_direct`** | Resolves HTTP stream hostnames to IPv4 (0 ms cache hit, max `450 ms` uncached lookup) and rewrites `http://domain:port/...` to `http://<resolved-ip>:port/...`. |
| **`custom_relay`** | Routes streams through a user-configured HTTPS relay (such as a Cloudflare Worker generated via `DnsService.getCloudflareWorkerRelayScript()`). |

- **Domain Mirror Replacement**: `applyDomainReplacement()` rewrites `domainReplaceFrom` to `domainReplaceTo` before DNS or proxy routing.
- **User-Agent Spoofing (`streamUserAgent`)**: Supports `tivimate` (`TiviMate/4.7.0`), `vlc` (`VLC/3.0.20`), `smarters` (`IPTVSmartersPro/3.1.5`), `mag254` (`MAG200 stbapp`), or `default`.
- **LG webOS Luna Service Bus**:
  - `getWebOsNetworkStatus()` queries `luna://com.webos.service.connectionmanager/getstatus` (`wired` / `wifi` IP, gateway, netmask, DNS1/DNS2).
  - `applyDnsEverywhere()` pushes servers via `POST /api/dns/config` and attempts OS-level DNS configuration via `luna://com.webos.service.connectionmanager/setdns`.
  - `openWebOsNetworkSettings()` launches `com.palm.app.settings` (`target: 'network'`) via `luna://com.webos.applicationManager/launch`.

---

## 4. HTTP Endpoints (`server.ts` & `bundled-service/service.js`)

The Express server ([server.ts](../server.ts), default `PORT=3000`) powers local dev/preview, while the zero-dependency webOS background service ([service.js](../bundled-service/service.js), default `PORT=8080`, `com.theiptvplayerpro.app.service`, with `keepAliveTimeout = 30000` and `socket.setNoDelay(true)`) runs natively on the TV and persists DNS config in `/tmp/webos_iptv_dns.json`.

| Endpoint | Server(s) | Purpose |
| :--- | :--- | :--- |
| `GET /api/m3u-proxy` | `server.ts` | Streaming CORS proxy for remote M3U/XMLTV URLs (`http`/`https`, `35 s` abort timeout, Smart-TV User-Agent). |
| `POST /api/dns/config` | `server.ts`, `service.js` | Configures Node `dns.setServers([...])` with validated IPv4 addresses (persisted to `/tmp/webos_iptv_dns.json` in `service.js`). |
| `GET /api/dns/resolve` | `server.ts`, `service.js` | Resolves `hostname` A records (optional `server` IPv4 override; `4.4.4.4` pairs with `8.8.4.4`), returning `{ success, hostname, ips, server, latencyMs, ttl }`. |
| `GET /api/dns/proxy`, `/api/dns/proxy/:virtualFile` | `server.ts`, `service.js` | Unified stream & manifest proxy (`proxyCore.js`): pooled HTTP/HTTPS Keep-Alive agents, 512-entry SSRF-validated LRU DNS cache, `TCP_NODELAY`, zero-copy binary fast-path for confirmed video/audio segments, custom headers, `%20` space sanitization, inline `4 KB` `#EXTM3U`/DASH/TS sniffing on `.js`/`.php` wrappers, and compact `?sid=` segment rewriting. See [JSON Portals & Stream Proxy](json-portal-and-proxy-architecture.md). |
| `POST /api/dns/proxy-session`, `GET /api/dns/proxy-last-status` | `server.ts`, `service.js` | Registers 12-hex `sid` header/transport contexts and exposes in-memory sniff/offline diagnostics (`SINJALIMUNGON.ts`) without extra upstream requests. |
| `POST /api/json-portal/bootstrap` | `server.ts`, `service.js` | Executes Stage 1 authenticated JSON portal (`config.php`) bootstrap requests with custom headers, SSRF checks, and bounded streaming decompression. |
| `GET /api/dns/status` | `service.js` | Returns active DNS configuration and OS `dns.getServers()`. |
| `GET /`, `/index.html`, `/pair`, `/upload` | `service.js` | Serves the mobile-first QR pairing & upload web portal (`getLandingPageHtml`). |
| `GET /qr`, `/qr.svg` | `service.js` | Zero-dependency pure JS SVG QR matrix generator pointing to `http://<localIp>:8080/`. |
| `GET /api/pair-qr`, `/api/qr-info`, `/api/status` | `service.js` | Returns `{ localIp, port, pairUrl, qrCodeUrl, hasPendingUpload }`. |
| `POST /api/upload-m3u`, `/api/upload` | `service.js` | Accepts JSON or `multipart/form-data` M3U uploads, writes `/tmp/uploaded_playlist.m3u`, and queues credentials. |
| `GET /api/uploaded-m3u` | `service.js` | Streams the uploaded M3U file back to the TV app. |
| `GET /api/credentials` | `service.js` | Polled by `LanCompanionService` (`PlaylistOnboardingScreen` & `SettingsView`) for pushed mobile uploads/logins. |
| `POST /api/push-credentials`, `/api/push-playlist` | `service.js` | Stores M3U URL or Xtream credentials pushed from a phone. |
| `POST /api/clear` | `service.js` | Clears pending credentials after TV import. |

---

## 5. Spatial Navigation & Complete Remote / Keyboard Matrix

### Spatial Navigation Engine (`RemoteController.ts`)

[RemoteController.ts](../src/services/RemoteController.ts) intercepts global `keydown` and `focusin` events in the capture phase and exposes `globalRemote`:

- **O(1) Visual Focus Tracking & Held-Key Coalescing**: `applyVisualFocus()` toggles `.is-focused` only on the previous and next element (zero `querySelectorAll` sweeps), `focusWinner()` batches DOM geometry reads before mutating classes/focus to prevent Chromium 53 layout thrashing, and held directional key-repeats are coalesced at `50 ms` while single taps and direction switches execute at `0 ms`.
- **EPG & Logo Performance**: [EpgGuide.tsx](../src/components/Epg/EpgGuide.tsx) pre-indexes genuine programs by `channelId` in `O(P)` (`buildProgramsByChannelMap`), strictly rejecting synthetic `prog-gen-*` / `Block #N` entries (`isGenuineGuideProgram`), while [ChannelLogo.tsx](../src/components/Common/ChannelLogo.tsx) maintains a bounded `2,000`-entry LRU failed-URL cache to avoid repeat dead-URL lookups.
- **Pane-Aware Navigation**: Supports `[data-tv-pane="rail"]` (`SpatialRail`), `[data-tv-pane="sidebar"]` (e.g. Settings sidebar), and `[data-tv-pane="content"]`, routing `content` ← `LEFT` → `sidebar` ← `LEFT` → `rail` and `rail` → `RIGHT` → `sidebar` / `content` cleanly while keeping `UP`/`DOWN` contained within each pane and honoring `[data-tv-primary-focus="true"]` and `[data-tv-active="true"]`.
- **Modal Focus Scoping**: Automatically traps D-pad movement inside the topmost `[role="dialog"], [data-tv-modal="true"], .tv-modal-container` overlay.
- **Simulated Remote Events**: `emitSimulated()` dispatches synthetic `RemoteEvent` actions for [RemoteSimModal.tsx](../src/components/Navigation/RemoteSimModal.tsx).

### Hardware KeyCodes & Desktop Keyboard Equivalents (`RemoteController.ts`)

| Action | webOS / Smart TV KeyCodes | Desktop Keyboard Key(s) |
| :--- | :--- | :--- |
| **`UP` / `DOWN` / `LEFT` / `RIGHT`** | `38` / `40` / `37` / `39` | `↑` / `↓` / `←` / `→` |
| **`ENTER`** | `13` | `Enter` |
| **`BACK`** | `461` (webOS Back), `10009` (Tizen/SmartTV Back) | `Escape` (`27`), `Backspace` (`8`, outside text inputs) |
| **`RED`** | `403` | **`F1`** (`112`) |
| **`GREEN`** | `404` | **`F2`** (`113`) |
| **`YELLOW`** | `405` | **`F3`** (`114`) |
| **`BLUE`** | `406` | **`F4`** (`115`) |
| **`CH_UP` / `CH_DOWN`** | `427` / `428` | **`PageUp`** (`33`) / **`PageDown`** (`34`) |
| **`PLAY` / `PAUSE` / `PLAY_PAUSE`** | `415` / `19` / `179` | **`Space`** (`32`) maps to `PLAY_PAUSE` (outside text inputs) |
| **`STOP` / `FAST_FORWARD` / `REWIND`** | `413` / `417` / `412` | Available via hardware remote or `RemoteSimModal` |
| **`GUIDE` / `INFO`** | `458` / `457` | Available via hardware remote or `RemoteSimModal` |
| **`NUMBER` (`0`–`9`)** | `48`–`57` | Top-row `0`–`9` (`48`–`57`) and Numpad `0`–`9` (`96`–`105`) |

### Per-View Action Matrix

| Button / Key | `App.tsx` (Home / Settings / Global) | `VideoPlayer.tsx` (Fullscreen) | `ChannelBrowser.tsx` (Live TV / Favorites) | `VodBrowser.tsx` (Movies / Series) | `EpgGuide.tsx` (TV Guide) | `QuickPageSwitcher.tsx` (`Q`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Up / Down** | Spatial Nav | **Up = Prev Ch**, **Down = Next Ch** | Move in active pane (`categories`, `channels`, `epg`, `days`) | Move in `sidebar` or `grid` row | Channel Up / Down | Move grid row / toggle `cards` and `actions` zone |
| **Left / Right** | Spatial Nav | DVR Seek **-10s / +10s** | Switch between 4 panes (`categories` ↔ `channels` ↔ `epg` ↔ `days`) | Switch `sidebar` ↔ `grid` columns | Program slot Left / Right | Previous / Next card |
| **OK (`Enter`)** | Activate focused element | Show OSD (if hidden), then Toggle Play/Pause (if visible) | Commit 1.5s dial buffer or tune channel / select category or day | `sidebar`: focus Search or enter grid; `grid`: open Detail Modal | Launch Catch-Up (if ended) or Live Fullscreen | Switch to highlighted tab |
| **Back** | Close `PinEntry` / `QuickSwitcher` / `Search` / `RemoteSim` → return to `home` | Close Info / Audio / QuickPicker modal → Hide OSD → Exit Player | Close inline search → return | Close Detail / Pin modal | Bubbles to `App.tsx` (returns to `home` if no modal) | Close Switcher |
| **Red (`F1`)** | Open EPG (`epg`) *(skipped on `live`/`favorites`)* | Open EPG (`onOpenEpg`) | **Cycle Sort** (`num` → `name` → `quality`) | Bubbles to `App.tsx` (Open EPG) | Bubbles to `App.tsx` (Open EPG) | Open EPG |
| **Green (`F2`)** | Toggle favorite on `currentChannel` *(skipped on `live`/`favorites`)* | Toggle Favorite + show OSD | **Jump to Categories Sidebar** | Toggle Watchlist on focused grid item | **Jump to Live Now** | Open Favorites |
| **Yellow (`F3`)** | Toggle `SearchModal` *(skipped on `live`/`favorites`)* | Toggle **Stream Diagnostics (`StreamInfoModal`)** | **Toggle Favorite** on focused channel | Bubbles to `App.tsx` (SearchModal) | Bubbles to `App.tsx` (SearchModal) | Open Search |
| **Blue (`F4`)** | Open `SettingsView` (`settings`) *(skipped on `live`/`favorites`)* | Open Settings (`onOpenSettings`) | **Back to Home** (`onBackToHome`) | Bubbles to `App.tsx` (Settings) | Bubbles to `App.tsx` (Settings) | Open Settings |
| **CH +/- (`PgUp`/`PgDn`)** | Cycle App Tabs (`next`/`prev`) | Next / Prev Channel | Step **±50 channels** in `channels` pane | Bubbles to `App.tsx` (Cycle Tabs) | Bubbles to `App.tsx` (Cycle Tabs) | — |
| **Play/Pause (`Space`)** | — | Toggle Play/Pause + show OSD | `PLAY` tunes focused channel | `PLAY` plays focused VOD immediately | — | — |
| **0–9 Numbers** | `1400 ms` global channel jump buffer | Direct channel dial | `1500 ms` channel dial buffer | — | — | `1`–`7` instant tab jump |
| **Extra PC Shortcuts** | `Q`: QuickPageSwitcher, `H`: Home, `[`/`,` and `]`/`.`: Prev/Next Tab | — | `Home`/`End`: jump first/last channel (when active) | — | — | `Esc` / `Q`: close |
