# System Architecture Overview — The IPTV Player PRO

> **Package Identity**: `com.theiptvplayerpro.app` (`v1.0.0`, `"The IPTV Player PRO"`) · **Bundled Service**: `com.theiptvplayerpro.app.service`
>
> **Navigation**: [README](../README.md) · **System Architecture Overview** · [Streaming Engine, DNS & Remote Navigation](streaming-and-navigation.md) · [10-Foot UI Design System & i18n Guide](ui-and-i18n.md) · [Build Pipeline & webOS Deployment](build-and-deployment.md)

---

## 1. Compatibility Targets & Architectural Goals

**The IPTV Player PRO** is a React 19 + TypeScript single-page application engineered for 10-foot living-room television operation across LG webOS hardware generations:

- **Baseline Target**: LG webOS 4.0 (Chromium 53 runtime, 1.0–1.5 GB RAM, dual-core SoC, `file://` origin execution).
- **Modern Target**: LG webOS 5, 6, and 22–26+ (4K OLED panels, Alpha AI Gen SoCs, hardware HEVC/HDR10/Dolby Vision/Dolby Atmos eARC passthrough).
- **Packaging & Runtime**: Self-contained `.ipk` (`com.theiptvplayerpro.app_1.0.0_all.ipk`) bundling the transpiled frontend alongside a zero-dependency Node.js companion service (`bundled-service/service.js`) on port `8080`. During desktop/browser development, `server.ts` provides an Express + Vite dev/prod server on port `3000`.

To sustain 60 fps D-pad responsiveness under webOS browser heap limits (typically 250 MB–500 MB), the architecture separates heavy parsing/EPG indexing into Web Workers, avoids CSS `backdrop-filter` blur passes, defers non-boot route chunks via `React.lazy` + idle prefetching, and persists large catalogs in IndexedDB (`webos_iptv_db_v2`) rather than synchronous `localStorage`.

---

## 2. Runtime System Topology

```mermaid
flowchart TD
  UI["React 19 UI Shell (src/App.tsx)"]
  NAV["Spatial Navigation & Input (RemoteController)"]
  PLAY["4-Engine Playback & Watchdog (PlaybackEngine)"]
  DNS["Smart DNS & Anti-Block (DnsService)"]
  WK_EPG["EPG Worker (src/workers/epg-worker.ts)"]
  IDB["IndexedDB Catalog Store (webos_iptv_db_v2)"]
  LS["localStorage Snapshots & Settings (StorageService)"]
  SRV_DEV["Express Dev/Prod Server (server.ts :3000)"]
  SRV_TV["Bundled webOS Node Service (bundled-service/service.js :8080)"]
  LUNA["LG webOS Luna Bus (connectionmanager & applicationManager)"]

  UI --> NAV
  UI --> PLAY
  UI --> WK_EPG
  UI --> IDB
  UI --> LS
  PLAY --> DNS
  DNS --> SRV_TV
  DNS --> SRV_DEV
  DNS --> LUNA
  UI --> SRV_TV
```

### Core Subsystem Responsibilities

| Layer | Key Modules | Responsibility |
| :--- | :--- | :--- |
| **App Shell & State** | [App.tsx](../src/App.tsx), [ChunkLoadBoundary.tsx](../src/components/Common/ChunkLoadBoundary.tsx), [TvToastContext.tsx](../src/components/Common/TvToastContext.tsx), [iptv.ts](../src/types/iptv.ts) | Orchestrates two-stage boot, chunk-load error recovery, onboarding gate, lazy route loading, global remote shortcuts, timestamp-based sleep timer (0Hz root re-renders), and non-blocking `TvToast` notifications. |
| **Playback & Networking** | [PlaybackEngine.ts](../src/services/PlaybackEngine.ts), [MultiViewPlayer.tsx](../src/components/Player/MultiViewPlayer.tsx), [RadioStageView.tsx](../src/components/Player/RadioStageView.tsx), [DnsService.ts](../src/services/DnsService.ts), [XtreamService.ts](../src/services/XtreamService.ts) | Hardware-first 4-engine video pipeline with lean webOS MSE bounds, 2-channel Multi-View (with single hardware decoder guard on webOS TVs), 4-layout Radio Stage, 3-step stall recovery watchdog, DoH/UDP DNS resolution, and anti-block proxy routing. |
| **Parental & Access Control** | [ParentalService.ts](../src/services/ParentalService.ts), [PinEntryModal.tsx](../src/components/Common/PinEntryModal.tsx) | Default-on adult/18+/XXX filtering and session-based PIN unlock across Live TV, `ChannelQuickPicker`, `EpgGuide`, `VodBrowser`, and `HomeScreen`. |
| **10-Foot UI & i18n** | [index.css](../src/index.css), [SpatialRail.tsx](../src/components/Navigation/SpatialRail.tsx), [AmbientLiveCanvas.tsx](../src/components/Common/AmbientLiveCanvas.tsx), [I18nContext.tsx](../src/i18n/I18nContext.tsx), [HomeScreen.tsx](../src/components/Home/HomeScreen.tsx) | Fluid `clamp()` scaling, Easy vs. Classic Live-First Spatial Canvas layouts, unified sidebar views, and 10-locale lazy-loaded translations. |
| **Catalog & Memory** | [StreamingPlaylistParser.ts](../src/services/StreamingPlaylistParser.ts), [IndexedDbService.ts](../src/services/IndexedDbService.ts), [CacheManagerService.ts](../src/services/CacheManagerService.ts) | 4 MB streaming M3U ingestion, independent on-demand IndexedDB loading for channels / movies / series, scheduled EPG/image pruning, and virtualized lists/grids. |
| **LAN & TV Integration** | [LanCompanionService.ts](../src/services/LanCompanionService.ts), [service.js](../bundled-service/service.js), [proxyCore.js](../bundled-service/proxyCore.js), [server.ts](../server.ts) | Mobile QR pairing, M3U upload & Xtream credential push, and pooled Keep-Alive / DNS-cached / zero-copy stream & JSON portal proxy. |

---

## 3. Two-Stage Boot, Hydration & First-Run Onboarding

Boot starts before React mounts via an inline static `#boot-splash` screen in [index.html](../index.html), ensuring zero blank-frame delay while the legacy SystemJS bundle evaluates on Chromium 53.

```mermaid
sequenceDiagram
  participant HTML as "index.html (#boot-splash)"
  participant Main as "src/main.tsx"
  participant App as "src/App.tsx"
  participant IDB as "IndexedDbService (webos_iptv_db_v2)"
  participant Store as "StorageService (localStorage)"
  participant Gate as "PlaylistOnboardingScreen"
  participant Home as "HomeScreen (Easy or Classic)"

  HTML->>Main: Paint static splash immediately
  Main->>Store: Read settings synchronously (activeLanguage)
  Main->>App: Mount I18nProvider + App
  App->>HTML: Remove #boot-splash, show LoadingScreen (fullscreen)
  App->>IDB: Parallel hydrate channels, vod_movies, vod_series
  App->>App: Schedule idle chunk prefetch (requestIdleCallback)
  App->>Store: Check isOnboardingCompleted()
  alt First Run (false)
    App->>Gate: Render 3-tab setup (Xtream, M3U URL, Local File + QR)
    Gate->>App: onImportComplete() or onSkip()
  end
  App->>Home: Render active HomeScreen (default homeLayout = easy)
```

### Key Boot & Onboarding Details

- **Synchronous Locale Hydration ([main.tsx](../src/main.tsx))**: Reads `StorageService.getSettings().activeLanguage` before `createRoot(...).render()` and passes it to `<I18nProvider initialLocale={...}>` so non-English TVs never flash English on boot.
- **Boot Safety, Chunk Recovery & Demand-Driven Hydration ([App.tsx](../src/App.tsx), [ChunkLoadBoundary.tsx](../src/components/Common/ChunkLoadBoundary.tsx))**: Hands off `#boot-splash` to `LoadingScreen` (`variant="fullscreen"`), loads the bounded `localStorage` channel snapshot after first paint, and hydrates IndexedDB catalogs strictly on demand — loading Live channels when needed, and loading `vod_movies` and `vod_series` independently only when opening **Movies**, **Series**, or **Search** to keep TV RAM well under LG webOS's ~200 MB ceiling. Wraps lazy routes in `ChunkLoadBoundary` for graceful recovery.
- **Idle Prefetching ([App.tsx](../src/App.tsx))**: Uses `requestIdleCallback` (with `1200 ms` timeout fallback) after boot settles to pre-warm `VideoPlayer`, `ChannelBrowser`, and `VodBrowser` chunks so first-time channel playback and browsing launch without chunk-download lag.
- **Onboarding Gate ([PlaylistOnboardingScreen.tsx](../src/components/Onboarding/PlaylistOnboardingScreen.tsx), [StorageService.ts](../src/services/StorageService.ts))**: `StorageService.isOnboardingCompleted()` returns `true` only if `webos_iptv_onboarding_completed_v1 === 'true'` or a non-`default-curated` playlist is stored. Otherwise, the split-pane onboarding screen offers:
  - Left pane: Branding, live language quick-cycle across the 10 locales, and **Skip to Demo**.
  - Right pane: 3 tabs (**Xtream Codes API**, **M3U URL** with IPTV-Org quick-fill presets, and **Local `.m3u/.m3u8` file**) plus continuous polling of `LanCompanionService.fetchPendingCredentials(companionPort)` for mobile QR pushes.

---

## 4. Storage, EPG Workers, Caching & Virtualization

### Persistence Split

| Store | Engine | What Is Stored & Limits | Source |
| :--- | :--- | :--- | :--- |
| **IndexedDB (`webos_iptv_db_v2`, v1)** | Async chunked transactions (`1,500` items/tx, yields via `setTimeout(0)` when `> 2,000`) | Object stores: `channels` (indexes: `group`, `num`), `vod_movies` (`genre`), `vod_series` (`genre`), `playlists`. Holds 100K+ items. | [IndexedDbService.ts](../src/services/IndexedDbService.ts) |
| **`localStorage`** | Synchronous JSON keys | Settings (`webos_iptv_settings_v1`), bounded channel snapshot (up to `2,500` channels in `webos_iptv_channels_v1`), playlists, favorites, recents (max 20), reminders, onboarding flag, DNS cache (max 250 in RAM / 100 persisted), last Live TV category & channel cursor (`webos_iptv_last_live_state_v1`), VOD watchlist (`webos_iptv_vod_watchlist_v1`), and VOD view mode (`webos_iptv_vod_view_mode_v1`). | [StorageService.ts](../src/services/StorageService.ts), [DnsService.ts](../src/services/DnsService.ts) |

### Off-Main-Thread Parsing & EPG Budgeting

- **Streaming M3U Ingestion ([StreamingPlaylistParser.ts](../src/services/StreamingPlaylistParser.ts))**: Reads large playlists in **`4 MB` (`4 * 1024 * 1024` bytes) chunks** (`parseFileStream` / `parseUrlStream`), maintaining peak RAM under ~20 MB for 900 MB+ / 100K+ item catalogs, normalizing group names, inferring channel groups, parsing `#EXTVLCOPT`/`#KODIPROP`/`|Header=` directives, and grouping series episodes by title.
- **EPG Web Worker ([epg-worker.ts](../src/workers/epg-worker.ts))**: Runs inside an inline `Blob` Web Worker (`EpgWorkerClient`) with three actions:
  - `PARSE_XMLTV`: Parses `<programme>` entries within `[windowStartMs, windowEndMs]` up to `maxPrograms` (default `10,000`).
  - `GENERATE_SYNTHETIC`: Generates hourly schedule blocks across `[-1h, +4h]` (`i = -1..3`); [App.tsx](../src/App.tsx) invokes this capped at **`60` channels** (after `30` channels on initial render) to keep baseline TV RAM low.
  - `PRUNE_EPG`: Retains programs overlapping **`[Now - 2h, Now + 24h]`**, capped at **`8,000` programs** (`maxPrograms = 8000`).
- **Cache Maintenance ([CacheManagerService.ts](../src/services/CacheManagerService.ts))**: Runs on a configurable schedule (default `autoCleanEnabled: true`, `intervalMinutes: 60`, `purgePastEpgHours: 2`, `clearTempImagesOnBoot: true` at 5 s post-boot), enforcing `MAX_EPG_PROGRAMS_IN_RAM = 8000` and clearing `window.caches` / DOM image caches.
- **IMDb / Metadata Enrichment ([ImdbService.ts](../src/services/ImdbService.ts))**: Queries Stremio Cinemeta (`v3-cinemeta.strem.io`), TVMaze (`api.tvmaze.com`), and iTunes (`itunes.apple.com`) with an in-memory cache capped at `MAX_CACHE_ENTRIES = 250`.
- **DOM Virtualization ([VirtualList.tsx](../src/components/Common/VirtualList.tsx), [VirtualGrid.tsx](../src/components/Common/VirtualGrid.tsx))**: Renders only visible rows/poster cards plus overscan (for example, keeping ~15 DOM nodes in `ChannelQuickPicker` and virtualizing large VOD grids).

---

## 5. Component & Service Organization Notes

- **Navigation Modules ([src/components/Navigation/](../src/components/Navigation/))**:
  - [SpatialRail.tsx](../src/components/Navigation/SpatialRail.tsx) (`data-tv-pane="rail"`) is the unified auto-collapsing left-edge rail (`64px` → `208px` on focus/hover) rendered across all tabs when `settings.homeLayout === 'classic'`, providing instant access to Home, Live TV, TV Guide, Movies, Series, Favorites, Multi-View, Search, Phone QR, and Settings.
  - [AmbientLiveCanvas.tsx](../src/components/Common/AmbientLiveCanvas.tsx) renders a muted, low-buffer (`8s`) hardware video backdrop behind Classic Home and EPG with a zero-blur gradient scrim.
  - `RemoteSimModal.tsx`, `SearchModal.tsx`, and `QuickPageSwitcher.tsx` (bound to `Q`) remain accessible via global keyboard/remote shortcuts and Home/Settings controls.

---

## 6. Automated Testing (`tests/`)

Run `npm test` (`node --import tsx --test tests/*.test.ts`) to execute all 5 test suites (32 tests) covering:
- `companion-core.test.ts` — Mobile QR pairing, masked playlist sync, and job pipeline.
- `json-portal-and-proxy.test.ts` — Stage 1 JSON bootstrap, `#EXTVLCOPT`/`#KODIPROP` directives, `proxyCore.js` wrapper sniffing, SSRF guard, and redirect header scoping.
- `parental-adult-lock.test.ts` — `ParentalService` default-on adult lock, PIN unlock, and `ChannelQuickPicker` filtering.
- `tv-performance-optimizations.test.ts` — `EpgGuide` O(1) pre-indexing, `ChannelLogo` bounded 2,000-entry LRU cache, `RemoteController` 50 ms key coalescing, `PlaybackEngine` lean MSE bounds & teardown, proxy Keep-Alive agents, `ChannelBrowser` last-category persistence, `RadioStageView` layouts, pure digital clock & OSD unmount invariants, and webOS CSS invariants.
- `vod-xtream-and-hygiene.test.ts` — Xtream VOD/Series group fidelity and `StreamingPlaylistParser` M3U VOD parsing.

---

## 7. Deep-Dive Guides

- **[Streaming Engine, DNS & Remote Navigation](streaming-and-navigation.md)** — 4-engine playback pipeline, 3-step stall watchdog, `DnsService` anti-block modes, HTTP proxy/companion endpoints, and full LG Magic Remote / keyboard matrix.
- **[Authenticated JSON Portals, Header Directives & Unified webOS Stream Proxy](json-portal-and-proxy-architecture.md)** — Stage 1–3 JSON `config.php` bootstrap, `#EXTVLCOPT`/pipe header ingestion, Luna `keepAlive` lifecycle, `sid` session proxy, inline `#EXTM3U` wrapper sniffing, and SSRF protection.
- **[10-Foot UI Design System & i18n Guide](ui-and-i18n.md)** — Easy vs. Classic Home, 22% sidebar parity, fluid typography clamp (`--tv-font-scale`), themes & 8 accents, zero-`backdrop-blur` rules, 7 `SettingsPrimitives`, dual-mode `LoadingScreen`, and 10-locale `i18n` architecture.
- **[Build Pipeline & webOS Deployment](build-and-deployment.md)** — Vite Chromium 53 + `webosFileProtocolPlugin` CSS/ES5 downgrade, `./build.sh`, Debian AR IPK packaging, bundled service, and TV installation workflows.
