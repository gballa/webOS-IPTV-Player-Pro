# The IPTV Player PRO

<div align="center">

<img src="./public/logo.svg" alt="The IPTV Player PRO Banner" width="100%" style="max-width: 980px;" />

![Platform](https://img.shields.io/badge/Platform-LG%20webOS%204.0%20--%2026%2B-a50034.svg?style=for-the-badge&logo=lg)
![React](https://img.shields.io/badge/React-19.0-61dafb.svg?style=for-the-badge&logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178c6.svg?style=for-the-badge&logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38bdf8.svg?style=for-the-badge&logo=tailwindcss)
![Vite](https://img.shields.io/badge/Bundler-Vite%208-646cff.svg?style=for-the-badge&logo=vite)
![License](https://img.shields.io/badge/License-MIT-emerald.svg?style=for-the-badge)

<p align="center">
  <strong>Production-ready, 10-foot IPTV and VOD streaming application engineered for LG webOS Smart TVs (webOS 4.0 through 26+).</strong>
</p>

<p align="center">
  <a href="#key-features">Key Features</a> •
  <a href="#remote-control-mapping">Remote Control</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#how-to-build">Build Pipeline</a> •
  <a href="#how-to-install-on-lg-tv">TV Installation</a> •
  <a href="#project-architecture">Project Tree</a> •
  <a href="#documentation-suite">Docs</a> •
  <a href="#faq">FAQ</a>
</p>

</div>

---

## Executive Summary

**The IPTV Player PRO** (`com.theiptvplayerpro.app`, package v1.0.0) is a 10-foot living-room IPTV, VOD, and EPG platform built with React 19, TypeScript 7, Tailwind CSS v4, and Vite 8. It runs natively on LG Smart TVs from **webOS 4.0 (Chromium 53 baseline)** through **webOS 26+ OLED models**, as well as in modern desktop browsers for development and testing.

Highlights of the live architecture:

- **First-Run Setup & Smooth Boot**: Inline `#boot-splash` handoff into a dual-mode `LoadingScreen` (`fullscreen` and `view` variants), followed by `PlaylistOnboardingScreen` (`!StorageService.isOnboardingCompleted()`) with Xtream Codes, M3U URL + IPTV-Org presets, Local `.m3u/.m3u8` + LAN QR Companion polling, language quick-cycle, and Skip to Demo.
- **Easy & Classic Home Modes**: Defaults to `easy` (Smarters-style 5-card launcher without `TopNavBar` and skipping `scheduleMap` work to keep the main thread fast), with an instant switch to `classic` (`TopNavBar` + dashboard rows + `RemoteSimModal` trigger).
- **10-Language i18n Engine**: Complete UI coverage across 10 locales (`en`, `sq`, `el`, `pl`, `es`, `fr`, `da`, `fi`, `de`, `cs` with `'cz'` alias), `789` compile-time-verified keys per locale, lazy Vite code-splitting, and synchronous boot hydration.
- **4-Engine Playback & Anti-Block DNS**: `native`, `hls`, `mpegts`, `shaka`, and `auto` selection backed by a 1000ms playhead watchdog (`stallCount >= 3` / ~3s trigger, 3 recovery attempts, `3500ms` post-failure auto-next) and `DnsService` (`smart`, `local_proxy`, `ip_direct`, `custom_relay` Cloudflare Worker, DoH fallback, STB UA spoofing, LG Luna Bus DNS).
- **Chromium 53+ & Low-RAM Safeguards**: Custom `webosFileProtocolPlugin` downgrades ES modules and Tailwind v4 CSS for `file://` webOS execution, zero `backdrop-blur` usage anywhere in `src/`, 4MB streaming M3U parsing (<20MB peak RAM), and `[Now - 2h, Now + 24h]` EPG pruning capped at `8,000` programs.
- **Privacy First**: All playlists, Xtream credentials, favorites, reminders, and IndexedDB caches (`webos_iptv_db_v2`) stay locally on your device.

---

## Documentation Suite

Deep technical references live in [`docs/`](docs/architecture.md):

| Guide | Topics Covered |
| :--- | :--- |
| [System Architecture Overview](docs/architecture.md) | Runtime topology, two-stage boot & onboarding flow, Web Workers, IndexedDB/cache memory model, Mermaid diagrams |
| [Streaming Engine, DNS & Remote Navigation](docs/streaming-and-navigation.md) | 4 playback engines, 3-tick/3-attempt stall watchdog, `DnsService` anti-block pipeline, Express (`:3000`) & webOS service (`:8080`) endpoints, spatial nav & full key matrix |
| [10-Foot UI Design System & i18n Guide](docs/ui-and-i18n.md) | `Easy` vs `Classic` Home, `22%` sidebar parity, fluid `--tv-font-scale` (85%–150%), 4 themes, 8 accents, 7 `SettingsPrimitives`, zero-`backdrop-blur` rules, 10-locale `src/i18n/` |
| [Build Pipeline & webOS Deployment](docs/build-and-deployment.md) | Vite `chrome53` + `webosFileProtocolPlugin`, `./build.sh`, `generate-icons.mjs`, Debian AR `package-ipk.mjs`, `bundled-service`, 5 TV install methods |

---

## Key Features

### First-Time Onboarding & Two-Stage Boot
- **Inline Splash to GPU Loader (`src/components/Common/LoadingScreen.tsx`)**: `index.html` renders `#boot-splash` immediately before bundle evaluation and hands off to `LoadingScreen`:
  - `variant="fullscreen"`: Orbital rings, logo, progress bar, and zero-blur radial glow.
  - `variant="view"`: Top hairline sweep plus a 120ms-deferred bottom-right pill for `React.Suspense` lazy view switches.
- **Split-Pane Setup Gate (`src/components/Onboarding/PlaylistOnboardingScreen.tsx`)**: Shown when `!StorageService.isOnboardingCompleted()`. Includes a left branding/language quick-cycle pane with **Skip to Demo**, and a right 3-tab importer supporting **Xtream Codes API** (`server`, `username`, `password`), **M3U URL** (with IPTV-Org quick-fill presets), and **Local `.m3u/.m3u8` Upload + Live Mobile QR Companion Polling** (`LanCompanionService`).

### 10-Foot Living Room Design System
- **Easy vs. Classic Home (`src/components/Home/HomeScreen.tsx`)**:
  - `easy` (default): Smarters-style 5-card hero grid (Live TV, Movies, Series, Settings, Playlists) with compact utility pills and zero `TopNavBar` overhead.
  - `classic`: Reveals `TopNavBar.tsx` (including the `RemoteSimModal` trigger) and multi-row Live/EPG/VOD carousels.
- **Unified 22% Sidebar Parity**: `ChannelBrowser.tsx`, `VodBrowser.tsx`, `EpgGuide.tsx`, and `SettingsView.tsx` share the exact left sidebar sizing class `w-[22%] min-w-[15.5rem] max-w-[20rem]` (`--tv-sidebar-width: clamp(15.5rem, 22vw, 20rem)`).
- **Fluid 10-Foot Typography (`src/index.css`)**:
  - Base root clamp: `html { font-size: clamp(16px, calc(min(1.38vw, 2.45vh) * var(--tv-font-scale, 1)), 64px); }`
  - 5 `--tv-font-scale` presets in `SettingsView.tsx`: `0.85`, `1.0`, `1.15`, `1.3`, `1.5` (85% to 150%).
- **Zero `backdrop-blur` GPU Rule**: Verified `0` occurrences of `backdrop-blur` in `src/`. Cards and modals use opaque dark surfaces and GPU-composited borders/shadows for smooth frame rates on webOS 4+ / Chromium 53 GPUs.
- **Themes, Accents, Density & Settings Primitives**:
  - **4 Base Themes**: `dark` (`#000000`), `oled` (`#000000` / `#050508`), `soft_dark` (`#0d1017`), `light` (`#eef1f5`).
  - **8 Accent Presets** (`ACCENT_OPTIONS` in `src/services/StorageService.ts`): `Teal Pro` (`#00d2ff`, default), `Emerald Jade` (`#10b981`), `Ocean Electric` (`#3b82f6`), `Royal Violet` (`#a855f7`), `Sunset Amber` (`#f59e0b`), `Crimson Ruby` (`#ef4444`), `Neon Rose` (`#ec4899`), and `Solar Coral` (`#f97316`).
  - **2 UI Densities**: `comfortable` (`--tv-item-height: 5.25rem`) and `compact` (`--tv-item-height: 3.875rem`).
  - **7 Reusable Primitives (`src/components/Settings/SettingsPrimitives.tsx`)**: `SettingSectionHeader`, `SettingCard`, `SettingToggle`, `SettingSegmented`, `SettingStatTile`, `SettingActionButton`, `SettingInput`.

### 10-Language Internationalization (`src/i18n/`)
- **10 Locales**: `en` (English), `sq` (Shqip), `el` (Ελληνικά), `pl` (Polski), `es` (Español), `fr` (Français), `da` (Dansk), `fi` (Suomi), `de` (Deutsch), and `cs` (Čeština, plus `'cz'` alias via `resolveSupportedLocale()`).
- **Compile-Time Parity**: Every locale exports `TranslationDictionary = Record<TranslationKey, string>` with **789 verified keys** — missing or extra keys fail `npm run lint` (`tsc --noEmit`).
- **Lazy Chunks & Boot Hydration**: Only `en` is bundled eagerly; the other 9 locales load on demand as separate Vite chunks. `src/main.tsx` hydrates `StorageService.getSettings().activeLanguage` synchronously before initial render, and `detectSystemLocale()` inspects `window.webOSSystem?.locale`, `window.PalmSystem?.locale`, `navigator.languages`, and `navigator.language`.

### Multi-Engine Playback & Stall Watchdog (`src/services/PlaybackEngine.ts`)
- **4 Engines + `auto`**: `native` (default hardware `<video>` for 4K UHD, HDR10, HLG, Dolby Vision, AC-3/E-AC-3/Atmos passthrough), `hls` (`hls.js`), `mpegts` (`mpegts.js` for raw HTTP `.ts`), and `shaka` (`shaka-player` for MPEG-DASH `.mpd`).
- **1000ms Stall Watchdog & 3-Attempt Recovery**:
  - Polls `video.currentTime` every `1000ms` and triggers recovery once `stallCount >= 3` (~3 seconds frozen playhead while unpaused):
    1. **Attempt 1 (Soft Restart)**: Advances playhead `+0.5s`, enforces `playbackRate = 1.0` on Native HTML5, and resumes `.play()`.
    2. **Attempt 2 (DNS Proxy + Engine Hot-Swap)**: Calls `DnsService.getBypassStreamUrl(url, 1)` (routes through `/api/dns/proxy`) and hot-swaps engine (`Native HTML5` ↔ `hls`).
    3. **Attempt 3 (Direct IPv4 DNS Bypass + Hard Reload)**: Calls `DnsService.getBypassStreamUrl(url, 2)` and performs a full source reload.
  - If all 3 attempts (`settings.autoRecoveryRetries`, default `3`) fail, waits `3500ms` and calls `onRequestNextChannel?.()` to advance to the next channel.
- **Fullscreen Player Overlays (`src/components/Player/`)**: `VideoPlayer.tsx`, `OSD.tsx`, `StreamInfoModal.tsx` (codec/FPS/HDR/buffer diagnostics), `AudioSubtitleSelector.tsx`, `ChannelQuickPicker.tsx` (`VirtualList` capped to ~15 DOM nodes), `NumberOverlay.tsx`, and `SleepTimerOverlay.tsx` (with 60-second amber extension prompt).

### Smart DNS, Anti-Block & Companion Endpoints
- **DNS Resolution Chain (`src/services/DnsService.ts`)**: Defaults to Cloudflare (`1.1.1.1` / `8.8.8.8`). Resolves via local TTL cache → `/api/dns/resolve` (UDP DNS) → direct-IP DoH fallback (`1.1.1.1/dns-query` / `dns.google`), with LG Luna Bus support (`luna://com.webos.service.connectionmanager/getstatus` and `setdns`).
- **4 Anti-Block Modes (`AntiBlockMode`)**: `smart` (direct first, proxy/IPv4 escalation on failure), `local_proxy` (`/api/dns/proxy` with HLS `.m3u8` URI rewriting), `ip_direct` (direct resolved IPv4 substitution), and `custom_relay` (Cloudflare Worker relay with built-in script generator).
- **UA Spoofing & Domain Mirrors**: Supports `tivimate`, `vlc`, `smarters`, `mag254`, and `default` User-Agents plus `domainReplaceFrom` → `domainReplaceTo` mirror rewriting.
- **Dual HTTP Backends**:
  - `server.ts` (Express, port `3000`): Serves `/api/dns/config`, `/api/dns/resolve`, `/api/dns/proxy`, `/api/m3u-proxy` (35s timeout), and `POST /api/chat` (Gemini AI).
  - `bundled-service/service.js` (zero-dependency Node service `com.theiptvplayerpro.app.service`, port `8080`): Serves the mobile QR pairing/upload portal (`/`, `/pair`, `/upload`, `/qr`, `/api/pair-qr`, `/api/upload-m3u`, `/api/credentials`, `/api/status`) and `/api/dns/*` endpoints on webOS TVs.

### Streaming Parsers, EPG Workers, VOD & Memory Control
- **4MB Chunked Streaming Parser (`StreamingPlaylistParser.ts` + `src/workers/playlist-worker.ts`)**: Parses 900MB+ / 100k+ entry M3U catalogs under ~20MB peak RAM, grouping series episodes and normalizing channel categories. `ChunkedPlaylistParser.ts` also supports 600-line yielding async M3U parsing.
- **EPG Worker & Cache Pruning (`src/workers/epg-worker.ts` + `CacheManagerService.ts`)**: Parses XMLTV, prunes programs to `[Now - 2h, Now + 24h]` capped at `8,000` programs, and generates synthetic fallback schedules (`[-1h, +4h]`, capped at `60` channels in `App.tsx`) when feeds lack guide data.
- **IndexedDB & IMDb Enrichment**: `IndexedDbService.ts` (`webos_iptv_db_v2`) stores large channel/movie/series catalogs; `ImdbService.ts` caches up to `250` metadata lookups from Cinemeta, TVMaze, and iTunes.
- **Voice Search, Quick Switcher & Parental Lock**: `VoiceSearchService.ts` (Web Speech API inside `SearchModal.tsx`), `QuickPageSwitcher.tsx` (`Q` shortcut across all 7 `AppTab` views), `PinEntryModal.tsx` (4-digit PIN, default `0000`), and `AiChatModal.tsx` / `AiService.ts` (standalone `/api/chat` module; not currently mounted in `App.tsx`).

---

## Remote Control Mapping

### Hardware & Keyboard Translation (`src/services/RemoteController.ts`)

| LG Magic Remote | webOS / TV KeyCodes | Desktop Keyboard | Action |
| :--- | :--- | :--- | :--- |
| **D-Pad Up / Down / Left / Right** | `38`, `40`, `37`, `39` | `↑` / `↓` / `←` / `→` | Spatial navigation (pane-aware `[data-tv-pane]`) |
| **OK / Wheel Click** | `13` | `Enter` | `ENTER` |
| **Back / Return** | `461` (webOS), `10009` (Tizen) | `Escape`, `Backspace` (outside text inputs) | `BACK` |
| **Red Button** | `403` | `F1` (`112`) | `RED` |
| **Green Button** | `404` | `F2` (`113`) | `GREEN` |
| **Yellow Button** | `405` | `F3` (`114`) | `YELLOW` |
| **Blue Button** | `406` | `F4` (`115`) | `BLUE` |
| **Channel ▲ / ▼** | `427` / `428` | `PageUp` / `PageDown` | `CH_UP` / `CH_DOWN` |
| **Play / Pause** | `415` / `19` / `179` | `Space` (`32`, outside text inputs) | `PLAY` / `PAUSE` / `PLAY_PAUSE` |
| **0 – 9 Keypad** | `48`–`57` | `0`–`9` & Numpad `0`–`9` (`96`–`105`) | `NUMBER` |
| **App Shortcuts (`App.tsx`)** | — | `Q` (Switcher), `H` (Home), `[` / `,` (Prev Tab), `]` / `.` (Next Tab) | Global navigation |

### Per-View Action Matrix

| Input | `VideoPlayer.tsx` (Fullscreen) | `ChannelBrowser.tsx` (Live / Favorites) | `VodBrowser.tsx` (Movies / Series) | `EpgGuide.tsx` (TV Guide) | `QuickPageSwitcher.tsx` (`Q`) | `App.tsx` (Global / Home / Settings) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Up / Down** | Prev / Next channel | Move in active column | Move in `sidebar` or `grid` | Channel Up / Down | Switch grid row / actions | Spatial navigation |
| **Left / Right** | DVR Seek `-10s` / `+10s` | Switch 4 panes (`categories` ↔ `channels` ↔ `epg` ↔ `days`) | `sidebar` ↔ `grid` columns | Program slot Left / Right | Prev / Next card | Spatial navigation |
| **OK (`Enter`)** | Toggle OSD (if hidden) → Play/Pause (if visible) | Commit 1.5s dial or tune channel / select filter | Focus Search / open Detail Modal | Tune Catch-Up (if ended) else Live | Switch to focused tab | Activate focused control |
| **Back** | Close Audio/Info/Picker → Hide OSD → Exit | Close inline search → return | Close Detail / PIN modal | Return to `home` (bubbles to `App.tsx`) | Close switcher | Close active modal → return to `home` |
| **Red (`F1`)** | Open EPG | Cycle Sort (`num` → `name` → `quality`) | Open EPG (bubbles to `App.tsx`) | Open EPG (bubbles to `App.tsx`) | Open EPG | Open EPG *(skipped on `live`/`favorites`)* |
| **Green (`F2`)** | Toggle Favorite + show OSD | Jump to Categories Sidebar | Toggle Watchlist (in `grid`) | Jump to Live Now | Open Favorites | Toggle favorite on `currentChannel` |
| **Yellow (`F3`)** | Toggle **Stream Diagnostics (`StreamInfoModal`)** | Toggle Favorite on focused channel | Open Search (bubbles to `App.tsx`) | Open Search (bubbles to `App.tsx`) | Open Search | Toggle `SearchModal` |
| **Blue (`F4`)** | Open Settings | Back to Home | Open Settings (bubbles to `App.tsx`) | Open Settings (bubbles to `App.tsx`) | Open Settings | Open `SettingsView` |
| **CH +/- (`PgUp`/`PgDn`)** | Next / Prev channel | Step **±50 channels** in `channels` pane | Cycle App Tabs (bubbles to `App.tsx`) | Cycle App Tabs (bubbles to `App.tsx`) | — | Cycle App Tabs |
| **Play / Pause (`Space`)** | Toggle Play/Pause + show OSD | — | `PLAY` plays focused VOD immediately | — | — | — |
| **0 – 9 Numbers** | Direct channel dial | 1500ms channel dial buffer | — | — | `1`–`7` instant tab jump | 1400ms global channel jump |

> **Browser Testing (`RemoteSimModal.tsx`)**: Switch Home layout to **Classic** (via **Settings → Theme** or the Home footer toggle) to reveal `TopNavBar`, then click **Remote Sim** to open the floating interactive LG Magic Remote overlay.

---

## Quick Start

### Prerequisites
- **Node.js**: v20.x or later
- **npm**: v10.x or later

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/gballa/webOS-IPTV-Player-Pro.git
cd webOS-IPTV-Player-Pro
npm install
```

### 2. Optional Environment Configuration

Copy `.env.example` to `.env` if you want to test the server-side Gemini endpoint (`POST /api/chat` in `server.ts`):

```bash
cp .env.example .env
# Set GEMINI_API_KEY and APP_URL inside .env
```

### 3. Start Development Server & Run Checks

```bash
# Start Vite + Express companion server on http://localhost:3000
npm run dev

# Type-check without emitting (also verifies all 789 keys across 10 i18n locales)
npm run lint
```

Available `package.json` scripts:
- `npm run dev` — Runs `tsx server.ts` (Express API + Vite dev middleware on `:3000`).
- `npm start` — Runs `node server.ts` in production mode.
- `npm run lint` — Runs `tsc --noEmit`.
- `npm run build` — Runs `vite build` targeting Chromium 53+ legacy bundles.
- `npm run package:ipk` — Runs `node package-ipk.mjs`.
- `npm run preview` — Runs `vite preview`.
- `npm run clean` — Removes `dist` and `server.js`.

---

## How to Build

Run the end-to-end production build and `.ipk` packaging pipeline:

```bash
chmod +x build.sh
./build.sh
```

Or build and deploy directly to a paired `ares` TV device:

```bash
./build.sh --install tv
```

### Inside `./build.sh` (4 Steps)
1. **`npx tsc --noEmit`**: Validates TypeScript types across components, services, workers, and all 10 `TranslationDictionary` locale files.
2. **`npm run build`**: Runs `vite.config.ts` (`base: './'`, `chrome53` target, `@vitejs/plugin-legacy`). Its `webosFileProtocolPlugin` strips `<script type="module">`, `<link rel="modulepreload">`, Safari 10 nomodule shims, `nomodule`, and `crossorigin` attributes for `file://` webOS execution and executes `processCssForWebos()` to downgrade Tailwind v4 CSS (`@layer`, `:where()`, `:is()`, logical properties, `oklab`/`oklch`, `gap` / `aspect-ratio` `@supports` fallbacks) for Chromium 53+.
3. **`node generate-icons.mjs`**: Verifies `assets/icon.png` (`80x80`), `assets/largeIcon.png` (`130x130`), and `assets/icon-512.png` (`512x512`) and syncs them into `public/assets/` and `public/`.
4. **`node package-ipk.mjs`**: Copies `appinfo.json` and PNG icons into `dist/`, bundles `bundled-service/` (`/usr/palm/services/com.theiptvplayerpro.app.service`), and builds `com.theiptvplayerpro.app_1.0.0_all.ipk` via `ares-package` or a fallback Debian AR (`!<arch>\n`) + GNU tar (`--format=gnu --mtime`) packager.

---

## How to Install on LG TV

Choose the installation method for `com.theiptvplayerpro.app_1.0.0_all.ipk` that fits your LG TV setup:

| Method | Best For | Root Required? | Difficulty |
| :--- | :--- | :---: | :---: |
| [Method 1: webOS Dev Manager](#method-1-webos-dev-manager) | Windows / macOS / Linux GUI users | No | Easy |
| [Method 2: Official LG Developer CLI](#method-2-official-lg-developer-cli) | Terminal & CI workflows (`ares-install`) | No | Moderate |
| [Method 3: webOS Homebrew Channel](#method-3-webos-homebrew-channel) | Rooted LG TVs (`repo.json` or local portal) | Yes | Easy |
| [Method 4: Direct SSH Sideloading](#method-4-direct-ssh-sideloading) | Rooted / Developer Mode `luna-send-pub` | Yes / Dev SSH | Advanced |
| [Method 5: USB Drive Preview](#method-5-usb-drive-preview) | Offline quick testing | No | Easy |

### Method 1: webOS Dev Manager

1. On your LG TV, install and open **Developer Mode** from the LG Content Store, sign in with an LG Developer account, and enable **Developer Mode** + **Key Server**.
2. Download [webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop/releases), click **Add Device**, select **Developer Mode**, and enter your TV's IP address and passphrase.
3. Open the **Apps** tab, click **Install...** (or drag and drop `com.theiptvplayerpro.app_1.0.0_all.ipk`), and confirm. Enable **Auto-renew developer session** in Dev Manager to keep the 50-hour Dev Mode timer alive.

### Method 2: Official LG Developer CLI

Ensure Developer Mode and Key Server are enabled on your TV, then pair and install with the [webOS TV CLI](https://webostv.developer.lge.com/develop/tools/cli-installation):

```bash
ares-setup-device -a tv -i 192.168.1.50 -p 9922 -u prisoner
ares-novacom --device tv --getkey
ares-install -d tv com.theiptvplayerpro.app_1.0.0_all.ipk
ares-launch -d tv com.theiptvplayerpro.app
```

Or run `./build.sh --install tv` to build, package, install, and launch in one command.

### Method 3: webOS Homebrew Channel

On a rooted TV running **Homebrew Channel**:
- **Local Web Portal**: Enable **Local HTTP Server** in Homebrew Channel Settings, browse to `http://<TV_IP_ADDRESS>:1234/`, and upload `com.theiptvplayerpro.app_1.0.0_all.ipk`.
- **Custom Repository**: Point Homebrew Channel's **Custom Repositories** to `https://raw.githubusercontent.com/gballa/webOS-IPTV-Player-Pro/main/repo.json` (or host `repo.json` alongside `com.theiptvplayerpro.app_1.0.0_all.ipk` on your NAS).

### Method 4: Direct SSH Sideloading

```bash
# Transfer IPK (port 9922 for Dev Mode prisoner, or port 22 for rooted root)
scp -P 9922 com.theiptvplayerpro.app_1.0.0_all.ipk prisoner@192.168.1.50:/tmp/

# Install & launch via Luna Bus
ssh -p 9922 prisoner@192.168.1.50
luna-send-pub -i -u palm://com.webos.appInstallService/install \
  '{"id":"com.theiptvplayerpro.app","ipkUrl":"/tmp/com.theiptvplayerpro.app_1.0.0_all.ipk","subscribe":true}'
luna-send-pub -n -u palm://com.webos.applicationManager/launch \
  '{"id":"com.theiptvplayerpro.app"}'
```

### Method 5: USB Drive Preview

1. Format a USB drive as **FAT32** or **NTFS** and create `developer/apps/usr/palm/applications/com.theiptvplayerpro.app/`.
2. Copy the contents of `dist/` (after running `npm run build` and `node generate-icons.mjs`) into that directory.
3. Plug the USB drive into the TV with Developer Mode enabled to launch from the USB device entry.

### IPK Verification & Troubleshooting

- **`ipk verified failed`**: webOS `pkgverifier` requires a **Debian AR (`!<arch>\n`)** container and non-epoch-zero GNU tar 1.17 timestamps (`--format=gnu --mtime`). `npm run package:ipk` enforces both automatically.
- **50-Hour Developer Session Expiry**: Reopen **Developer Mode** on the TV and tap **Extend** (or enable auto-renewal in webOS Dev Manager).
- **Network / Pairing Failures**: Confirm PC and TV share the same subnet without router AP/client isolation.

---

## Project Architecture

```text
webOS-IPTV-Player-Pro/
├── assets/                          # Master webOS PNG icons (80x80, 130x130, 512x512)
├── bundled-service/                 # Zero-dependency webOS Node.js background service (:8080)
│   ├── package.json
│   ├── service.js
│   └── services.json                # Service ID: com.theiptvplayerpro.app.service
├── docs/                            # Modular architecture & deployment documentation
│   ├── architecture.md
│   ├── build-and-deployment.md
│   ├── streaming-and-navigation.md
│   └── ui-and-i18n.md
├── public/                          # Static assets & webOS manifest copy
│   ├── appinfo.json
│   ├── assets/
│   └── logo.svg
├── src/
│   ├── components/
│   │   ├── Common/
│   │   │   ├── ChannelLogo.tsx      # Vector & safe logo resolution
│   │   │   ├── LoadingScreen.tsx    # Dual-mode GPU loader (fullscreen / view)
│   │   │   ├── PinEntryModal.tsx    # 4-digit parental PIN modal
│   │   │   ├── VirtualGrid.tsx      # 2D virtualized VOD poster grid
│   │   │   └── VirtualList.tsx      # Windowed 1D virtual list (~15 DOM nodes)
│   │   ├── Epg/
│   │   │   └── EpgGuide.tsx         # 22% sidebar + timeline + catch-up/reminders
│   │   ├── Home/
│   │   │   └── HomeScreen.tsx       # Easy (5-card Smarters) & Classic dashboard
│   │   ├── LiveTv/
│   │   │   └── ChannelBrowser.tsx   # 4-column Live TV & Favorites browser
│   │   ├── Navigation/
│   │   │   ├── AiChatModal.tsx      # Gemini AI chat drawer (standalone module)
│   │   │   ├── BottomPageDock.tsx   # Compatibility stub (returns null)
│   │   │   ├── QuickPageSwitcher.tsx # Modal tab switcher (Q key, 1-7 jump)
│   │   │   ├── RemoteSimModal.tsx   # Floating LG Magic Remote simulator
│   │   │   ├── SearchModal.tsx      # Global search + VoiceSearchService
│   │   │   └── TopNavBar.tsx        # Classic-mode top bar + Remote Sim button
│   │   ├── Onboarding/
│   │   │   └── PlaylistOnboardingScreen.tsx # First-run Xtream / M3U / QR setup
│   │   ├── Player/
│   │   │   ├── AudioSubtitleSelector.tsx
│   │   │   ├── ChannelQuickPicker.tsx
│   │   │   ├── NumberOverlay.tsx
│   │   │   ├── OSD.tsx
│   │   │   ├── SleepTimerOverlay.tsx
│   │   │   ├── StreamInfoModal.tsx
│   │   │   └── VideoPlayer.tsx      # Fullscreen player + engine/OSD orchestration
│   │   ├── Settings/
│   │   │   ├── SettingsPrimitives.tsx # 7 reusable 10-foot settings primitives
│   │   │   └── SettingsView.tsx     # 8-section settings suite
│   │   └── Vod/
│   │       └── VodBrowser.tsx       # Movies & Series browser + detail modal
│   ├── hooks/
│   │   └── useSpatialNav.ts
│   ├── i18n/
│   │   ├── I18nContext.tsx
│   │   ├── index.ts
│   │   ├── locales/                 # 10 locales (en, sq, el, pl, es, fr, da, fi, de, cs)
│   │   ├── types.ts                 # TranslationKey & TranslationDictionary (789 keys)
│   │   └── utils.ts                 # detectSystemLocale & resolveSupportedLocale
│   ├── services/
│   │   ├── AiService.ts
│   │   ├── CacheManagerService.ts
│   │   ├── ChannelLogoService.ts
│   │   ├── ChunkedPlaylistParser.ts
│   │   ├── DefaultChannels.ts
│   │   ├── DnsService.ts
│   │   ├── ImdbService.ts
│   │   ├── IndexedDbService.ts
│   │   ├── LanCompanionService.ts
│   │   ├── PlaybackEngine.ts
│   │   ├── PlaylistParser.ts
│   │   ├── RemoteController.ts
│   │   ├── StorageService.ts
│   │   ├── StreamingPlaylistParser.ts
│   │   ├── VoiceSearchService.ts
│   │   └── XtreamService.ts
│   ├── types/
│   │   └── iptv.ts
│   ├── workers/
│   │   ├── epg-worker.ts            # XMLTV parse, [Now-2h, Now+24h] prune, synthetic EPG
│   │   └── playlist-worker.ts       # Off-main-thread M3U parsing
│   ├── App.tsx
│   ├── index.css                    # Fluid 10-foot clamp, themes, zero backdrop-blur
│   └── main.tsx                     # Synchronous locale hydration & React 19 mount
├── appinfo.json                     # webOS manifest (com.theiptvplayerpro.app v1.0.0)
├── build.sh                         # 4-step build + --install pipeline
├── generate-icons.mjs               # Icon verification & public/ sync
├── index.html                       # Inline #boot-splash & entry HTML
├── metadata.json                    # App metadata & capability manifest
├── package-ipk.mjs                  # ares-package / Debian AR IPK builder
├── package.json
├── repo.json                        # Homebrew Channel repository manifest
├── server.ts                        # Express dev/prod API, DNS/M3U proxy & Gemini chat
├── tsconfig.json
└── vite.config.ts                   # Chromium 53 legacy & file:// CSS/ES5 plugin
```

---

## Supported Formats & Codecs

| Category | Supported Formats |
| :--- | :--- |
| **Streaming Protocols** | HLS (`.m3u8`), MPEG-TS over HTTP (`.ts`), MPEG-DASH (`.mpd`), progressive MP4 / MKV |
| **Playlist & Guide Formats** | M3U, M3U8, M3U Plus (`tvg-name`, `tvg-logo`, `group-title`), Xtream Codes API, XMLTV |
| **Video Codecs** | H.264 / AVC, H.265 / HEVC, VP9, AV1 (on supported 2021+ LG SoCs) |
| **Audio Codecs** | AAC-LC, HE-AAC, MP3, AC-3 (Dolby Digital), E-AC-3 (Dolby Digital Plus), Dolby Atmos |
| **Video Profiles** | 720p, 1080p, 4K UHD, HDR10, HLG, Dolby Vision |

---

## FAQ

<details>
<summary><strong>1. Why won't some HTTP streams play when testing over HTTPS?</strong></summary>

Modern desktop browsers block unencrypted `http://` streams inside an `https://` page due to Mixed Content rules. When installed as a webOS `.ipk` running under `file://`, or when routed through the built-in `/api/dns/proxy` / `local_proxy` mode in **Settings → DNS & Anti-Block**, HTTP streams resolve cleanly.
</details>

<details>
<summary><strong>2. Where is the Remote Simulator button?</strong></summary>

By default, `homeLayout` is set to **`easy`** (which hides `TopNavBar`). Switch to **`classic`** mode in **Settings → Theme** or via the Home footer layout toggle to display `TopNavBar`, then click **Remote Sim** (`RemoteSimModal.tsx`).
</details>

<details>
<summary><strong>3. How do I change UI density, scale, or language?</strong></summary>

Open **Settings → Theme** to switch between `dark`, `oled`, `soft_dark`, and `light` themes, choose any of the 8 accent colors, toggle `comfortable` vs `compact` density, scale text from `85%` to `150%` (`--tv-font-scale`), or pick one of the 10 supported languages.
</details>

<details>
<summary><strong>4. How does parental lock work?</strong></summary>

Go to **Settings → Parental** to enable Parental Lock and configure your 4-digit PIN (default `0000`), locked channel groups, locked VOD genres, or hidden locked items.
</details>

<details>
<summary><strong>5. How does IMDb VOD enrichment work?</strong></summary>

`ImdbService.ts` cleans movie/series titles off-thread and queries Cinemeta, TVMaze, and iTunes with a bounded `250`-entry cache, persisting catalog items in `IndexedDbService` (`webos_iptv_db_v2`).
</details>

---

## Privacy & Security

- **Zero Telemetry**: No external analytics or tracking servers.
- **Local Device Storage**: Playlists, Xtream credentials, settings, favorites, and IndexedDB catalogs remain on your TV or browser.
- **Direct Media Connections**: Streams connect directly to your IPTV provider unless you explicitly enable `local_proxy` or `custom_relay` in **Settings → DNS & Anti-Block**.

---

## License

Distributed under the **MIT License**. All third-party trademarks, channel logos, and brand names belong to their respective owners.
