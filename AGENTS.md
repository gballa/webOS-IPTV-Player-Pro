---
description: LG webOS TV hardware/OOM guardrails, calm-buffering rules, 10-language i18n parity, and verification standards for The IPTV Player PRO.
---

# The IPTV Player PRO — LG webOS Engineering Guardrails

## 1. Real LG webOS TV Crash Prevention (Strict Do-Not-Do)
These patterns were verified on a real LG webOS TV to cause immediate renderer crashes or OOM app restarts:
- **Direct `<video>` src only**: In `PlaybackEngine.initNative()`, always assign `video.src = url`. **Never** inject `<source type="application/x-mpegURL;mediaOption=...">` + `video.load()` (crashes webOS renderer on channel open).
- **Hardware punch-through**: **Never** apply `transform: translateZ(0)` or GPU layer promotion hacks to `<video>` (disables hardware punch-through and spikes GPU memory).
- **No `hls.js` Fetch Streams**: **Never** enable `progressive: true` in `hls.js` on webOS (unstable on older webOS Chromium).
- **VirtualList scroll safety**: **Never** mutate `scrollTopRef.current` during render and sync it in `useLayoutEffect` in `VirtualList.tsx` — browser 1px scroll clamping triggers a 60fps infinite loop and OOM restart.
- **No destructive buffering reloads**: **Never** hot-swap engines (`Native HTML5` → `hls.js` + Web Worker) or hard-reload mid-playback when buffering/stalling, **never** auto-reload full playlists on a single stream error, and **never** auto-advance channels on failure. Surface a calm `'buffering'` status after 2s and only use non-destructive nudges (`executeGentleNudge`).

## 2. Memory, Decoding & UI Performance Invariants
- **Single hardware decoder**: On webOS (`isWebOsTvRuntime()`), decode only 1 active `<video>` at a time (e.g., focused pane in `MultiViewPlayer`).
- **Lean MSE bounds**: Keep `computeWebOsHlsBufferConfig` lean (`liveBackBufferLength: 0`, `backBufferLength: 6`, `maxBufferSize: 30 MB`) and `mpegts.js` at `stashInitialSize: 128 KB` with `8s / 4s` cleanup.
- **On-demand VOD loading & grid memory**: Load `vodMovies` and `vodSeries` independently from IndexedDB (`vodMoviesReady` / `vodSeriesReady`), keep `VirtualGrid` at `overscanRows={0}` without `willChange: 'transform'`, and keep `flex-1 min-h-0 flex flex-col overflow-hidden` on `VodBrowser` containers so Grid/List layouts never collapse.
- **0Hz fullscreen playback & clean video plane**: Gate player metrics updates behind OSD/modal visibility, return `null` from `OSD` when `!isVisible`, and keep the Stream Corner Clock pure digital with selectable `streamClockStyle`.
- **Chrome 53+ CSS hygiene**: Zero `backdrop-blur` / `backdrop-filter` and zero `transition-all` in CSS or player/overlay components.

## 3. JSON Portal & Stream Proxy Invariants
- **Header resolution**: Every `PlaybackEngine.loadStream(...)` caller (`VideoPlayer`, `ChannelBrowser`, `AmbientLiveCanvas`, `MultiViewPlayer`, or any new preview/player) MUST pass `JsonPortalService.resolveEffectiveChannelHeaders(channel, playlists)` — never raw `channel.streamHeaders`, which drops source-level `defaultStreamHeaders`.
- **2-level HLS error fallback**: In `PlaybackEngine.ts`, treat fatal `hls.js` child/level/key/audio load errors (`LEVEL_LOAD_ERROR`, `LEVEL_LOAD_TIMEOUT`, `LEVEL_EMPTY_ERROR`, `AUDIO_TRACK_LOAD_*`, `KEY_LOAD_*`) as terminal (`triggerFallback`), and bound `NETWORK_ERROR` / `MEDIA_ERROR` retries so broken master→child portal streams never loop `startLoad()` indefinitely.
- **Proxy session ID alignment**: In `bundled-service/proxyCore.js`, `resolveProxyContextFromQuery()` must preserve the client's `sidParam` on first registration so `PlaybackEngine`'s `currentProxySid` matches `GET /api/dns/proxy-last-status?sid=...` diagnostics.
- **TLS SNI hygiene**: In `bundled-service/proxyCore.js`, only set `reqOptions.servername` when `!net.isIP(hostname)` (RFC 6066 forbids IP literals in TLS SNI).

## 4. 10-Language Localization Parity
- Never add hardcoded user-visible English strings in `.tsx` components. Always wrap UI copy in `t(...)` and update **all 10 locales** (`en`, `sq`, `de`, `fr`, `es`, `el`, `cs`, `da`, `fi`, `pl`) under `src/i18n/locales/` with matching `{placeholder}` tokens.

## 5. Verification Standard
- Run `npm run lint` (`tsc --noEmit`), `npm test` (unit tests including `tests/tv-performance-optimizations.test.ts`), and `npm run build` before finishing changes.
- **Do not run E2E tests** unless explicitly requested by the user.
