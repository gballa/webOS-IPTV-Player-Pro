<div align="center">

<img src="./assets/icon-512.png" alt="The IPTV Player PRO" width="136" />

# The IPTV Player PRO

**10-foot IPTV, VOD & EPG streaming application built for LG webOS Smart TVs (webOS 4.0 – 26+).**

![Platform](https://img.shields.io/badge/webOS-4.0%E2%80%9326%2B-a50034?style=flat-square&logo=lg&logoColor=white)
![App ID](https://img.shields.io/badge/App%20ID-com.theiptvplayerpro.app-111827?style=flat-square)
![React](https://img.shields.io/badge/React-19-087ea4?style=flat-square&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-v4-0ea5e9?style=flat-square&logo=tailwindcss&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646cff?style=flat-square&logo=vite&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)

[Features](#features) · [Quick Start](#quick-start) · [Build & Deploy](#build-and-deploy) · [Remote Control](#remote-control) · [Documentation](#documentation)

</div>

---

## Features

- **First-Run Onboarding, Single-Column Forms & In-Place Playlist Editing** — Instant inline `#boot-splash` into `PlaylistOnboardingScreen` and `SettingsView`, featuring D-pad-friendly single-column `<SettingRowInput />` forms (`1 → 2 → 3 → Submit`), full in-place **Edit / Reload / Delete** for Xtream Codes, M3U URLs, Authenticated JSON Portals (`config.php` + custom headers), and local `.m3u/.m3u8` files, plus zero-remote **Mobile QR Companion** setup & phone-side playlist editing.
- **Zero-Remote Mobile QR Setup (`Web` + `LG webOS`)** — Scan the on-screen QR code (`http://<lan-ip>:<port>/companion?pin=XXXX`) with your smartphone camera on the same Wi-Fi to paste URLs, enter Xtream/JSON Portal credentials, upload `.m3u` files, or edit existing TV playlists from your phone keyboard — automatically syncing to the TV with live round-trip status.
- **10-Foot Living-Room UI & Live-First Spatial Canvas** — Ships in `easy` (5-card Smarters-style launcher) and redesigned `classic` home modes with an auto-collapsing left **Spatial Rail** (`SpatialRail`), muted **Ambient Live Canvas** (`AmbientLiveCanvas`), **2-Channel Multi-View** (`MultiViewPlayer`), Live-First Hero Overlay with Zero-Typing Smart Filter Chips, memoized Live TV browser with last-category persistence, **Inline Cinema Stage** in Movies/Series (`Grid` & `List`), 4-layout **Radio Stage**, pure digital **Stream Corner Clock** (4 font styles), unmount-on-hide cinema OSD with **Up Next** Live Peek, fluid TV font scaling (`85%`–`150%`), 4 themes, 8 accents, 2 densities, and zero `backdrop-blur` compositing for smooth 60fps performance on webOS 4+ / Chromium 53 GPUs.
- **10-Language Localization** — Full UI coverage across `en`, `sq`, `el`, `pl`, `es`, `fr`, `da`, `fi`, `de`, and `cs` (`815` compile-time-verified keys per locale), lazy language chunk loading, and automatic webOS/browser locale detection.
- **4-Engine Playback, Zero-Lag Proxy & Memory Safety** — Switches seamlessly between `native` (4K/HDR/Atmos hardware `<video>`), `hls.js` (lean webOS MSE bounds: `liveBackBufferLength: 0`, `30 MB` cap), `mpegts.js` (`128 KB` stash), and `shaka-player`, backed by a pooled Keep-Alive / DNS-cached / `TCP_NODELAY` zero-copy stream proxy, 3-step stall recovery without runaway auto-advance or background playlist reloads, and `ChunkLoadBoundary` boot/chunk recovery.
- **Smart DNS, Parental Lock & Privacy** — Built-in `DnsService` (`smart`, `local_proxy`, `ip_direct`, `custom_relay` Cloudflare Worker, DoH + Luna Bus DNS), 4 MB chunked M3U parsing (`100k+` channels under ~20 MB RAM), O(1)-indexed XMLTV EPG workers, IMDb enrichment, LAN QR companion (`:8080`), default-on `ParentalService` PIN lock (`0000`) across channels/categories/VODs, and sleep timer — with all credentials and IndexedDB caches stored strictly on-device.

---

## Quick Start

**Prerequisites:** Node.js `v20+` and npm `v10+`

```bash
git clone https://github.com/gballa/webOS-IPTV-Player-Pro.git
cd webOS-IPTV-Player-Pro
npm install
npm run dev    # Starts Vite + Express API on http://localhost:3000
npm run lint   # Runs tsc --noEmit (verifies code & all 10 i18n locales)
```

| Script | Purpose |
| :--- | :--- |
| `npm run dev` | Start Express + Vite dev middleware on `:3000` |
| `npm start` | Start Express server in production mode |
| `npm run build` | Compile Chromium 53 / webOS `file://` bundle into `dist/` |
| `npm run package:ipk` | Generate `com.theiptvplayerpro.app_1.0.0_all.ipk` |
| `npm run lint` | Run TypeScript type checks (`tsc --noEmit`) |
| `npm test` | Run unit & integration test suites (`tests/*.test.ts`) |
| `npm run clean` | Remove `dist/` and `server.js` |

---

## Build and Deploy

`build.sh` runs type-checking, Chromium 53 Vite bundling, icon verification (`assets/`), and Debian AR `.ipk` packaging (including `bundled-service/` on port `8080`):

```bash
chmod +x build.sh
./build.sh               # Output: com.theiptvplayerpro.app_1.0.0_all.ipk
./build.sh --install tv  # Build, package, install & launch on paired LG TV
```

### LG TV Installation Methods

| Method | Best For | Root | Notes |
| :--- | :--- | :---: | :--- |
| **[webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop/releases)** | Desktop GUI (Win/macOS/Linux) | No | Drag & drop `.ipk`; supports 50h auto-renew |
| **[LG webOS CLI (`ares`)](https://webostv.developer.lge.com/develop/tools/cli-installation)** | Terminal & CI pipelines | No | Use `./build.sh --install tv` or `ares-install` |
| **Homebrew Channel** | Rooted LG TVs | Yes | Add `repo.json` or upload via TV portal `:1234` |
| **Direct SSH (`luna-send-pub`)** | Dev SSH / Rooted CLI | Dev / Yes | Copy `.ipk` to `/tmp` and install over Luna Bus |
| **USB Preview** | Offline TV testing | No | Copy `dist/` to `developer/apps/usr/palm/applications/com.theiptvplayerpro.app/` |

<details>
<summary><strong>CLI & SSH Install Commands</strong></summary>

```bash
# Official LG webOS CLI
ares-setup-device -a tv -i 192.168.1.50 -p 9922 -u prisoner
ares-novacom --device tv --getkey
ares-install -d tv com.theiptvplayerpro.app_1.0.0_all.ipk
ares-launch -d tv com.theiptvplayerpro.app

# Direct SSH (Developer Mode port 9922, or root port 22)
scp -P 9922 com.theiptvplayerpro.app_1.0.0_all.ipk prisoner@192.168.1.50:/tmp/
ssh -p 9922 prisoner@192.168.1.50
luna-send-pub -i -u palm://com.webos.appInstallService/install \
  '{"id":"com.theiptvplayerpro.app","ipkUrl":"/tmp/com.theiptvplayerpro.app_1.0.0_all.ipk","subscribe":true}'
luna-send-pub -n -u palm://com.webos.applicationManager/launch \
  '{"id":"com.theiptvplayerpro.app"}'
```

**Homebrew Channel Repo URL:** `https://raw.githubusercontent.com/gballa/webOS-IPTV-Player-Pro/main/repo.json`

</details>

---

## Remote Control

| Magic Remote | webOS KeyCode | Desktop Key | Behavior |
| :--- | :--- | :--- | :--- |
| **D-Pad** | `38`, `40`, `37`, `39` | `↑` `↓` `←` `→` | Pane-aware spatial navigation / DVR seek in player |
| **OK / Wheel** | `13` | `Enter` | Select, tune, or toggle Player OSD |
| **Back** | `461` / `10009` | `Esc` / `Backspace` | Close overlay, exit player, or return Home |
| **Red / Green / Yellow / Blue** | `403`–`406` | `F1` – `F4` | View-specific actions (Sort, Categories, Favorites, EPG, Info, Settings) |
| **CH ▲ / ▼** | `427` / `428` | `PageUp` / `PageDown` | Next/Prev channel (Player), `±50` step (Live TV), or cycle tabs |
| **Play / Pause** | `415` / `19` / `179` | `Space` | Toggle playback or play focused VOD item |
| **0 – 9** | `48`–`57` | `0`–`9` / Numpad | Direct channel dial (`1–7` inside Quick Switcher) |
| **App Shortcuts** | — | `Q` · `H` · `[` `]` | Quick Switcher · Home · Prev/Next Tab |

> Switch **Home Layout** to `Classic` in **Settings → Theme** (or the Home footer), and press `Q` on a keyboard or use the **Remote** simulator to test all shortcuts. See [Streaming Engine, DNS & Remote Navigation](docs/streaming-and-navigation.md) for the full 6-view action matrix.

---

## Documentation

| Guide | Covers |
| :--- | :--- |
| [Mobile QR Setup & Phone Playlist Editor](docs/mobile-qr-companion-setup.md) | How phone QR pairing works on Web (`:3000`) & LG webOS (`:8080`), 4-digit PIN auto-auth, zero-remote auto-import, phone-side playlist editing & Wi-Fi troubleshooting |
| [JSON Portal & Unified Stream Proxy](docs/json-portal-and-proxy-architecture.md) | Stage 1 `config.php` header bootstrap, `#EXTVLCOPT`/`#KODIPROP` directives, `proxyCore.js` `#EXTM3U` wrapper sniffing, SSRF guard & Luna `keepAlive` |
| [System Architecture Overview](docs/architecture.md) | Runtime topology, boot & onboarding sequence, Web Workers, IndexedDB & memory limits |
| [Streaming Engine, DNS & Remote Navigation](docs/streaming-and-navigation.md) | Playback engines, stall watchdog, `DnsService`, `:3000`/`:8080` APIs, spatial nav & key matrix |
| [10-Foot UI Design System & i18n Guide](docs/ui-and-i18n.md) | Easy vs. Classic Home, 22% sidebar parity, `--tv-font-scale`, themes, `SettingsPrimitives`, 10-locale `i18n` |
| [Build Pipeline & webOS Deployment](docs/build-and-deployment.md) | Vite Chromium 53 `file://` CSS/ES5 pipeline, `./build.sh`, IPK Debian AR format & TV deployment |

<details>
<summary><strong>Project Layout & Supported Formats</strong></summary>

```text
webOS-IPTV-Player-Pro/
├── assets/                   # Master webOS PNG icons (80x80, 130x130, 512x512)
├── bundled-service/          # Zero-dependency webOS Node companion service (:8080)
├── docs/                     # Architecture, streaming, UI/i18n, and build guides
├── public/                   # Static assets (assets/ icons, logo.svg, app-icon.svg)
├── src/
│   ├── components/           # Common (AmbientLiveCanvas, ChunkLoadBoundary, TvToast, PinEntryModal), Epg, Home, LiveTv, Navigation (SpatialRail, QuickPageSwitcher, SearchModal), Onboarding, Player (VideoPlayer, MultiViewPlayer, RadioStageView, OSD), Settings, Vod
│   ├── i18n/                 # Context, utils, types (815 keys), 10 lazy-loaded locales
│   ├── services/             # PlaybackEngine, RemoteController, DnsService, ParentalService, StorageService, StreamingPlaylistParser, LAN QR
│   ├── types/                # TypeScript domain definitions
│   └── workers/              # epg-worker.ts
├── tests/                    # Automated unit & integration suites (32 tests: companion, proxy, parental, EPG, performance, VOD)
├── appinfo.json              # webOS manifest (com.theiptvplayerpro.app v1.0.0)
├── build.sh                  # Type-check -> Vite build -> icons -> IPK (+ --install)
├── generate-icons.mjs        # Icon validation & public/assets/ sync
├── metadata.json             # App capability metadata
├── package-ipk.mjs           # ares-package / Debian AR fallback IPK packager
├── repo.json                 # Homebrew Channel repository manifest
├── server.ts                 # Express dev/prod server, DNS/M3U & JSON portal proxy
└── vite.config.ts            # Chromium 53 legacy & file:// CSS/ES5 transform
```

- **Streams & Containers:** HLS (`.m3u8`), MPEG-TS (`.ts`), MPEG-DASH (`.mpd`), MP4, MKV
- **Playlists & EPG:** M3U / M3U8 / M3U Plus, Xtream Codes API, XMLTV
- **Video & Audio:** H.264, H.265/HEVC, VP9, AV1 (720p–4K UHD, HDR10/HLG/Dolby Vision); AAC, HE-AAC, MP3, AC-3, E-AC-3, Dolby Atmos

</details>

---

## Privacy & License

- **Zero Telemetry & Local-First:** Playlists, Xtream credentials, favorites, and IndexedDB catalogs stay strictly on your device; streams connect directly to your provider unless `local_proxy` or `custom_relay` is enabled.
- **License:** Distributed under the **MIT License**. Third-party trademarks and channel logos belong to their respective owners.
