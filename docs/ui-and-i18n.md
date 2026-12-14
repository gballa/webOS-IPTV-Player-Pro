# 10-Foot UI Design System & i18n Guide

> **Navigation**: [README](../README.md) · [System Architecture Overview](architecture.md) · [Streaming Engine, DNS & Remote Navigation](streaming-and-navigation.md) · **10-Foot UI Design System & i18n Guide** · [Build Pipeline & webOS Deployment](build-and-deployment.md)

---

## 1. Living-Room 10-Foot Design System (`src/index.css`)

All screens in **The IPTV Player PRO** are calibrated for 3–5 m living-room viewing distances on 42"–77"+ televisions while respecting legacy LG webOS 4.0 (Chromium 53) GPU limits.

### Fluid Typography Clamp & Minimum Readability Floor

[src/index.css](../src/index.css) computes the root `rem` unit proportionally across 720p, 1080p, 4K, and 8K panels using both viewport width and height (`16:9` aspect protection), scaled by `--tv-font-scale`:

```css
html {
  font-size: clamp(16px, calc(min(1.38vw, 2.45vh) * var(--tv-font-scale, 1)), 64px);
}
```

- **Font Scale Presets**: Adjustable in **Settings → Theme & Appearance** across **`[0.85, 1.0, 1.15, 1.3, 1.5]`** (`85%` to `150%`, default `1.0`).
- **Tailwind `@theme` Scale & Small-Text Floor**: Overrides `--text-xs` (`1rem`), `--text-sm` (`1.125rem`), `--text-base` (`1.25rem`), `--text-lg` (`1.42rem`), `--text-xl` (`1.62rem`), and `--text-2xl` (`1.92rem`), and explicitly clamps any legacy `.text-[8px]` through `.text-[13px]` utility classes up to `1rem` (`line-height: 1.35`).
- **High-Contrast Neutral Tokens**: `--color-zinc-300: #f1f5f9`, `--color-zinc-400: #dbe4f0`, and `--color-zinc-500: #b8c4d4`.

### Zero `backdrop-blur` Chromium 53+ GPU Policy

- **Zero occurrences of `backdrop-blur`** exist anywhere in `src/`. Real-time CSS backdrop filters trigger severe frame drops on webOS 4.0/5.0 dual-core GPUs.
- Surfaces instead use solid or high-opacity dark fills (`#0b0d14`, `#131722`, `#1b2030`, `--tv-bg-glass`), rotated geometric background accents (`.smarters-bg-canvas`, `.smarters-geo-tile`), and `75 ms` linear focus transitions on `.tv-focusable` / `.tv-card-focus` (`4px` `--tv-accent` ring + `8px` white halo).

### Unified 22% Multi-Pane Sidebar Parity

All four primary multi-pane views share the exact same sidebar token (`--tv-sidebar-width: clamp(15.5rem, 22vw, 20rem)`) and Tailwind layout class **`w-[22%] min-w-[15.5rem] max-w-[20rem]`**:

| View | File | Pane Layout |
| :--- | :--- | :--- |
| **Live TV / Favorites** | [ChannelBrowser.tsx](../src/components/LiveTv/ChannelBrowser.tsx) | 3-column architecture (`categories` → `channels` → `preview` + `epg`), memoized `CategoryListSection` & `ChannelListRow` (zero category re-renders during channel scrolling), persisted last category & channel cursor (`webos_iptv_last_live_state_v1`), click-only preview (`8s` aggressive buffer), debounced EPG schedule, sort cycle (`default` → `name` → `quality`), `BLUE` Move reordering, `PinEntryModal`. |
| **Movies & Series** | [VodBrowser.tsx](../src/components/Vod/VodBrowser.tsx) | 2-pane (`sidebar` ↔ `grid`), **Inline Cinema Stage** preview banner, `Grid` (default, `overscanRows={0}`) & `List` view toggle, independent Movies/Series IndexedDB loading, `ImdbService` detail modal, Season/Episode selector, `webos_iptv_vod_watchlist_v1` persistence. |
| **TV Guide (EPG)** | [EpgGuide.tsx](../src/components/Epg/EpgGuide.tsx) | 22% channel list + program timeline grid, reminder toggle (`StorageService`), catch-up launch when `program.end <= now`. |
| **Settings** | [SettingsView.tsx](../src/components/Settings/SettingsView.tsx) | 22% section sidebar + content pane covering 8 sections (`sources`, `theme`, `playback`, `dns`, `lan`, `parental`, `database`, `about`). |

---

## 2. Themes, Accents, Density & Home Layouts

### 4 Base Themes (`data-theme`)

| Theme ID | Primary Background (`--tv-bg-primary`) | Surface (`--tv-bg-surface`) | Intended Environment |
| :--- | :--- | :--- | :--- |
| **`dark`** *(Default)* | `#000000` | `#0b0d13` | High-contrast living-room dark mode |
| **`oled`** | `#000000` | `#050508` | Pure OLED pixel shut-off |
| **`soft_dark`** | `#0d1017` | `#151924` | Warm slate dark tones |
| **`light`** | `#eef1f5` | `#ffffff` | Bright / daytime rooms |

### 8 System-Wide Accent Presets (`ACCENT_OPTIONS` in `StorageService.ts`)

| ID (`data-accent`) | Label | Hex | RGB |
| :--- | :--- | :--- | :--- |
| **`teal`** *(Default)* | Teal Pro | `#00d2ff` | `0, 210, 255` |
| **`emerald`** | Emerald Jade | `#10b981` | `16, 185, 129` |
| **`blue`** | Ocean Electric | `#3b82f6` | `59, 130, 246` |
| **`purple`** | Royal Violet | `#a855f7` | `168, 85, 247` |
| **`gold`** | Sunset Amber | `#f59e0b` | `245, 158, 11` |
| **`ruby`** | Crimson Ruby | `#ef4444` | `239, 68, 68` |
| **`pink`** | Neon Rose | `#ec4899` | `236, 72, 153` |
| **`coral`** | Solar Coral | `#f97316` | `249, 115, 22` |

### 2 UI Densities (`data-density`)

- **`comfortable`** *(Default)*: `--tv-density-pad: 1rem`, `--tv-density-gap: 0.875rem`, `--tv-item-height: 5.125rem` (`:root` fallback `5.25rem`).
- **`compact`**: `--tv-density-pad: 0.625rem`, `--tv-density-gap: 0.5rem`, `--tv-item-height: 3.875rem`.

### Easy vs. Classic Home Layout (`homeLayout` in `HomeScreen.tsx`)

- **`easy`** *(Default)*: Smarters Pro-style 5-card launcher grid (**Live TV**, **Movies**, **Series**, **Settings**, **Playlists**) with `.smarters-bg-canvas` geometric accents, compact header utilities, and bottom status pills (playlist refresh, engine/DNS badge, LAN QR modal, quick-dial, sleep timer, layout toggle). [HomeScreen.tsx](../src/components/Home/HomeScreen.tsx) skips computing `favoriteChannels`, `recentChannels`, and `scheduleMap` in Easy mode to save main-thread CPU on large catalogs.
- **`classic`** *(Live-First Spatial Canvas)*: Renders the auto-collapsing left-edge [SpatialRail.tsx](../src/components/Navigation/SpatialRail.tsx) (`64px` → `208px`, `data-tv-pane="rail"`) across all tabs and a muted [AmbientLiveCanvas.tsx](../src/components/Common/AmbientLiveCanvas.tsx) hardware video backdrop behind Home and EPG. Classic Home pairs a Live-First Hero Overlay with Zero-Typing Smart Filter Chips (`Continue`, `Pinned Favs`, `Live Sports`, `4K HDR`, `Radio Stage`), a 60-second minute-bucketed EPG schedule map (`O(1)` `Set` lookups), and one-click **2-Channel Multi-View** ([MultiViewPlayer.tsx](../src/components/Player/MultiViewPlayer.tsx)).

### Additional Living-Room UX Components

- **Pure Digital Stream Corner Clock ([VideoPlayer.tsx](../src/components/Player/VideoPlayer.tsx), [SettingsView.tsx](../src/components/Settings/SettingsView.tsx))**: Displays only crisp floating digital time digits (zero icons, dots, or bulky boxes) once player overlays hide, with 4 selectable corner positions (`top-right`, `top-left`, `bottom-right`, `bottom-left`) and 4 selectable font/layout styles (`streamClockStyle`: **Clean Floating** `minimal_sans`, **Broadcast Mono** `cinema_mono`, **Classic Serif** `editorial_serif`, **OLED Thin** `thin_oled`) previewed live in **Settings → Playback**.
- **Unobstructed Cinema OSD & Up Next Peek ([OSD.tsx](../src/components/Player/OSD.tsx))**: Displays an **Up Next** Live Peek pill for genuine upcoming EPG shows and fully unmounts (`if (!isVisible) return null;`) when hidden so zero overlay DOM nodes sit over LG's hardware `<video>` plane.
- **Radio Stage ([RadioStageView.tsx](../src/components/Player/RadioStageView.tsx))**: Dedicated audio-only stage with 4 selectable visual layouts (`radioInterface` persisted via `StorageService`) for radio streams (`isRadioStreamChannel`).
- **Non-Blocking Toast System ([TvToastContext.tsx](../src/components/Common/TvToastContext.tsx), [TvToast.tsx](../src/components/Common/TvToast.tsx))**: Context-driven 10-foot toast notifications (`info`, `success`, `error`, `warning`) with top/bottom placement and auto-dismissal.
- **Parental Lock ([ParentalService.ts](../src/services/ParentalService.ts), [PinEntryModal.tsx](../src/components/Common/PinEntryModal.tsx))**: Enabled by default (`parentalControlActive: true`, default PIN `0000`) to lock Adult/18+/XXX channels, categories, and VOD items until unlocked for the session.
- **Chunk & Boot Recovery ([ChunkLoadBoundary.tsx](../src/components/Common/ChunkLoadBoundary.tsx))**: Wraps lazy-loaded routes to catch chunk-load failures and offer one-click reload/recovery on webOS TVs.

---

## 3. Dual-Mode `LoadingScreen` & `SettingsPrimitives`

### Dual-Mode `LoadingScreen` ([LoadingScreen.tsx](../src/components/Common/LoadingScreen.tsx))

- **`variant="fullscreen"`**: Used during initial boot hydration (`App.tsx`). Renders a GPU-composited radial glow (zero CSS `backdrop-blur`), counter-rotating `.tv-loader-orbit-cw` / `.tv-loader-orbit-ccw` rings, brand icon (`./assets/icon-512.png` with `./assets/largeIcon.png` fallback), waveform bars, and determinate/beam progress bar, fading out smoothly via `exiting`.
- **`variant="view"`**: Used as the `React.Suspense` fallback for lazy routes and fullscreen playback. Renders an unobtrusive `2px` top hairline sweep (`.tv-loader-beam`) plus a corner status pill deferred by **`120 ms`** (`setTimeout(..., 120)`) so cached or fast-loading chunks never cause a loading flash.

### 7 Reusable 10-Foot Settings Primitives ([SettingsPrimitives.tsx](../src/components/Settings/SettingsPrimitives.tsx))

1. `SettingSectionHeader` — Section title, subtitle, icon tile, status badge, and right-aligned action slot.
2. `SettingCard` — Dark `#131722` rounded surface card with optional header, icon, badge, and header action.
3. `SettingToggle` — Full-width `role="switch"` button with `min-h-[4.25rem]`, `ON`/`OFF` badge, and `.tv-focusable` ring.
4. `SettingSegmented<T>` — Generic 2-to-6-column grid selector supporting badges, descriptions, and `data-tv-primary-focus`.
5. `SettingStatTile` — Monospace KPI/telemetry tile (`accent`, `emerald`, `cyan`, `purple`, `amber`, `default`).
6. `SettingActionButton` — 10-foot button (`primary`, `secondary`, `danger`, `ghost`) with built-in loading spinner state.
7. `SettingInput` — High-contrast `min-h-[3.5rem]` input with label and helper caption.

---

## 4. Internationalization (`src/i18n/`) Architecture

The i18n engine in [src/i18n/](../src/i18n/index.ts) provides compile-time completeness across 10 languages while keeping only English in the initial JS bundle.

```mermaid
flowchart LR
  SYS["webOSSystem.locale / PalmSystem.locale / navigator.languages"] --> RES["resolveSupportedLocale() (maps cz -> cs)"]
  SET["StorageService.getSettings().activeLanguage"] --> MAIN["src/main.tsx (Sync Hydration)"]
  RES --> SET
  MAIN --> PROV["I18nProvider (en bundled eagerly)"]
  PROV --> CACHE{"In dictionaryCache?"}
  CACHE -- "Yes" --> ACT["Activate Locale + set html lang/dir"]
  CACHE -- "No" --> LAZY["Dynamic import(./locales/xx) Legacy Chunk"]
  LAZY --> CACHE
  ACT --> HOOK["useTranslation(): t(key, params), Intl formatDate/Time/Number"]
  HOOK --> FALLBACK["Fallback Chain: Active Locale -> English (en) -> Translation Key"]
```

### Supported Locales (`SUPPORTED_LOCALES` in `src/i18n/types.ts`)

| Code | BCP-47 | English Name | Native Name | Region Badge | Bundle Strategy | Keys |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`en`** | `en-US` | English | English | `EN` | Eager (main bundle) | 815 |
| **`sq`** | `sq-AL` | Albanian | Shqip | `SQ` | Lazy chunk | 815 |
| **`el`** | `el-GR` | Greek | Ελληνικά | `EL` | Lazy chunk | 815 |
| **`pl`** | `pl-PL` | Polish | Polski | `PL` | Lazy chunk | 815 |
| **`es`** | `es-ES` | Spanish | Español | `ES` | Lazy chunk | 815 |
| **`fr`** | `fr-FR` | French | Français | `FR` | Lazy chunk | 815 |
| **`da`** | `da-DK` | Danish | Dansk | `DA` | Lazy chunk | 815 |
| **`fi`** | `fi-FI` | Finnish | Suomi | `FI` | Lazy chunk | 815 |
| **`de`** | `de-DE` | German | Deutsch | `DE` | Lazy chunk | 815 |
| **`cs`** | `cs-CZ` | Czech | Čeština | `CS` | Lazy chunk (`cz` alias supported) | 815 |

### Key Guarantees & API

- **Compile-Time Parity ([types.ts](../src/i18n/types.ts))**: `TranslationKey = keyof typeof en` and `TranslationDictionary = Record<TranslationKey, string>`. Every locale file exports `const <xx>: TranslationDictionary = { ... }`, so any missing or extra key fails `npm run lint` (`tsc --noEmit`).
- **Race-Safe Lazy Loading ([I18nContext.tsx](../src/i18n/I18nContext.tsx))**: Uses `requestIdRef` to prevent slow older locale chunk resolutions from overwriting newer user selections, caches loaded dictionaries in `dictionaryCache`, and sets `document.documentElement.lang` and `dir`.
- **Safe Interpolation & `Intl` Formatting ([utils.ts](../src/i18n/utils.ts))**: `interpolate()` replaces `{key}` placeholders safely without eval; `formatDate`, `formatTime`, and `formatNumber` wrap `Intl` with automatic fallback to `en-US`.
