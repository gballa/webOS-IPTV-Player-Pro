# Build Pipeline & webOS Deployment

> **Navigation**: [README](../README.md) · [System Architecture Overview](architecture.md) · [Streaming Engine, DNS & Remote Navigation](streaming-and-navigation.md) · [10-Foot UI Design System & i18n Guide](ui-and-i18n.md) · **Build Pipeline & webOS Deployment**

---

## 1. End-to-End Build & Packaging Pipeline

LG webOS TVs launch packaged web apps from the **`file://`** protocol and older firmware versions (webOS 4.0) execute inside **Chromium 53**. Modern ES modules (`<script type="module">`) and Tailwind CSS v4 constructs (`@layer`, `:where()`, `:is()`, `oklab`/`oklch`, logical properties, flexbox `gap`) fail or are ignored on Chromium 53 / `file://`.

```mermaid
flowchart LR
  TSC["1. Type Check (npx tsc --noEmit)"] --> VITE["2. Vite Build (base ./, chrome53 + plugin-legacy)"]
  VITE --> CSS["webosFileProtocolPlugin: processCssForWebos()"]
  VITE --> HTML["webosFileProtocolPlugin: Strip module scripts, modulepreload, nomodule, crossorigin"]
  CSS --> DIST["dist/ (SystemJS -legacy JS + Downgraded CSS)"]
  HTML --> DIST
  DIST --> ICONS["3. Sync Icons (node generate-icons.mjs)"]
  ICONS --> IPK["4. Package IPK (node package-ipk.mjs)"]
  SRV["bundled-service/ (com.theiptvplayerpro.app.service)"] --> IPK
  APPINFO["appinfo.json (com.theiptvplayerpro.app v1.0.0)"] --> IPK
  IPK --> OUT["com.theiptvplayerpro.app_1.0.0_all.ipk"]
```

---

## 2. Vite Chromium 53 & `file://` Plugin (`vite.config.ts`)

[vite.config.ts](../vite.config.ts) configures `base: './'`, `build.target: 'chrome53'`, `build.cssTarget: 'chrome53'`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `@vitejs/plugin-legacy({ targets: ['chrome >= 53'] })`, and the custom post-enforce `webosFileProtocolPlugin`:

### Bundle & HTML Transformations (`webosFileProtocolPlugin`)

1. **Deletes Modern ES Chunks (`generateBundle`)**: Removes non-`-legacy` `.js` chunks from the bundle because webOS `file://` rejects ES module MIME execution; only SystemJS `-legacy` chunks are shipped.
2. **Rewrites `index.html` (`transformIndexHtml`)**:
   - Strips `<script type="module">...</script>` blocks.
   - Strips `<link rel="modulepreload" ...>` tags.
   - Strips the Safari 10 `nomodule` inline shim.
   - Strips `nomodule` and `crossorigin` attributes so legacy SystemJS scripts and stylesheets execute directly under `file://`.

### Tailwind v4 CSS Downgrade (`processCssForWebos`)

Every generated `.css` asset passes through `processCssForWebos()` in [vite.config.ts](../vite.config.ts):

- Unwraps `@layer` blocks (`unwrapCssLayers`).
- Unwraps Tailwind v4 `@supports (((-webkit-hyphens:none))...)` blocks so Chromium 53–84 initializes all `--tw-*` custom properties, plus prepends explicit default `--tw-*` root variables.
- Simplifies RTL `:is(:lang(...))` / `:-webkit-any(:lang(...))` selectors to `[dir="rtl"]` and flattens `group-hover` selectors.
- Unwraps `:where(...)` and `:is(...)` (`unwrapPseudo`) for Chromium < 88 compatibility and replaces `:focus-visible` with `:focus`.
- Converts CSS logical properties (`padding-inline`, `padding-block`, `margin-inline`, `margin-block`, `inset-inline`, `inset-block`) to physical `left`/`right`/`top`/`bottom` properties.
- Converts standalone `translate` and `scale` properties (Chrome 104+) into `transform: translate(...)` and `transform: scale(...)`.
- Strips `in oklab` and `in oklch` color-space interpolations from gradients (Chrome 111+).
- Emits `@supports not (padding-inline: 1px)` flexbox `gap` margin fallbacks for Chromium < 84 and `@supports not (aspect-ratio: 1 / 1)` pseudo-element padding fallbacks for `.aspect-video` (`56.25%`) and `.aspect-[2/3]` (`150%`).
- Adds `-webkit-backdrop-filter` prefixes alongside `backdrop-filter`.

---

## 3. Production Scripts, Icons & Debian AR IPK Packaging

### `npm` Scripts ([package.json](../package.json))

| Script | Command | Purpose |
| :--- | :--- | :--- |
| **`npm run dev`** | `tsx server.ts` | Starts Express + Vite middleware dev server on `http://0.0.0.0:3000`. |
| **`npm start`** | `node server.ts` | Runs `server.ts` directly (set `NODE_ENV=production` to serve `dist/`). |
| **`npm run lint`** | `tsc --noEmit` | Type-checks all TypeScript sources and i18n `TranslationDictionary` parity. |
| **`npm test`** | `node --import tsx --test tests/*.test.ts` | Runs all 5 automated test suites (32 tests: companion, proxy, parental lock, performance, VOD/Xtream). |
| **`npm run build`** | `vite build` | Produces `dist/` with Chromium 53 legacy JS and downgraded CSS. |
| **`npm run package:ipk`** | `node package-ipk.mjs` | Packages `dist/`, icons, `appinfo.json`, and `bundled-service/` into an `.ipk`. |
| **`npm run preview`** | `vite preview` | Previews the built `dist/` bundle locally. |
| **`npm run clean`** | `rm -rf dist server.js` | Cleans build artifacts. |

### 4-Step `./build.sh` Pipeline ([build.sh](../build.sh))

1. **`npx tsc --noEmit`**: Verifies zero TypeScript or i18n key errors.
2. **`npm run build`**: Builds `dist/` via Vite + `webosFileProtocolPlugin`.
3. **`node generate-icons.mjs`** ([generate-icons.mjs](../generate-icons.mjs)): Validates `assets/icon.png` (`80x80`), `assets/largeIcon.png` (`130x130`), and `assets/icon-512.png` (`512x512`) and copies them into `public/assets/` (avoiding duplicate copies in `public/` root to keep the `.ipk` lean at `~1.6 MB`).
4. **`node package-ipk.mjs`** ([package-ipk.mjs](../package-ipk.mjs)): Copies `appinfo.json` and the three icon PNGs into `dist/`, then builds `com.theiptvplayerpro.app_1.0.0_all.ipk`:
   - If **`ares-package`** is installed on `PATH`, runs `ares-package dist bundled-service -o .`.
   - Otherwise, falls back to a native **Debian AR (`!<arch>\n`)** packager creating `debian-binary` (`2.0\n`), `control.tar.gz`, and `data.tar.gz` via GNU tar (`--format=gnu --mtime='@<epoch>' --owner=0 --group=0`) mapping:
     - `/usr/palm/applications/com.theiptvplayerpro.app` ← `dist/*`
     - `/usr/palm/services/com.theiptvplayerpro.app.service` ← `bundled-service/*`

### Manifests & Bundled Service

- **`appinfo.json`**: `id: "com.theiptvplayerpro.app"`, `version: "1.0.0"`, `type: "web"`, `main: "index.html"`, `title: "The IPTV Player PRO"`, `resolution: "1920x1080"`, `disableBackHistoryAPI: true`, `supportGpu: true`, `allowAudioPassthrough: true`, `requiredACG: []`.
- **`bundled-service/services.json`**: Registers `com.theiptvplayerpro.app.service` running `service.js` (`engine: "node"`, zero npm dependencies, listening on `0.0.0.0:8080`).

---

## 4. Deploying to LG webOS TVs & Verification

### 1. Official webOS CLI (`ares-install` / `./build.sh --install`)

```bash
# Build, package, install, and cold-launch on configured device alias 'tv'
./build.sh --install tv

# Or manually via webOS CLI
ares-install -d tv com.theiptvplayerpro.app_1.0.0_all.ipk
ares-launch -d tv com.theiptvplayerpro.app
```

### 2. webOS Dev Manager (GUI)

1. Enable **Developer Mode** on the LG TV and connect via **webOS Dev Manager**.
2. Click **Install** and select `com.theiptvplayerpro.app_1.0.0_all.ipk`.

### 3. Homebrew Channel (Rooted / RootMyTV)

Install directly from the Homebrew repository manifest ([repo.json](../repo.json)) or upload `com.theiptvplayerpro.app_1.0.0_all.ipk` through the Homebrew Channel UI.

### 4. Direct SSH Install (`luna-send-pub`)

```bash
scp com.theiptvplayerpro.app_1.0.0_all.ipk prisoner@<TV_IP>:/tmp/
ssh prisoner@<TV_IP> "luna-send-pub -n 1 'luna://com.webos.appInstallService/dev/install' '{\"id\":\"com.theiptvplayerpro.app\",\"ipkUrl\":\"/tmp/com.theiptvplayerpro.app_1.0.0_all.ipk\",\"subscribe\":false}'"
```

### 5. Quick USB Preview (`dist/`)

Copy `dist/` contents to a FAT32/exFAT USB drive for local inspection or dev-mode staging; note that full `.ipk` installation is required for the bundled Node service (`com.theiptvplayerpro.app.service`) and Luna Service permissions.

### IPK Verification & Troubleshooting

- **Inspect AR structure**: Run `ar -t com.theiptvplayerpro.app_1.0.0_all.ipk` — must list `debian-binary`, `control.tar.gz`, and `data.tar.gz` in that order.
- **Verify GNU tar & timestamps**: `package-ipk.mjs` sets `--format=gnu --mtime='@<epoch>' --owner=0 --group=0` because webOS `opkg` rejects BSD `ar` variants or missing `mtime` headers.
- **Check `dist/index.html` after build**: Ensure no `<script type="module">` or `nomodule` attributes remain if an app stalls on the `#boot-splash` screen on webOS 4.0.
