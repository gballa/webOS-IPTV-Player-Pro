# Mobile QR Setup & Smartphone Playlist Editor Guide

Typing long IPTV URLs, Xtream usernames/passwords, 16-character hexadecimal device IDs, or custom HTTP headers using a Smart TV remote's D-pad arrow keyboard is slow and error-prone.

**The IPTV Player PRO** solves this with a built-in **Mobile QR Companion & Playlist Editor** powered by [companionCore.js](../bundled-service/companionCore.js) and [LanCompanionService.ts](../src/services/LanCompanionService.ts). Any iPhone or Android phone on the same Wi-Fi network can scan the TV's QR code to **add new playlists** or **edit existing TV playlists** directly from the phone's native keyboard and clipboard — with zero remote-control typing or confirmation clicks required.

---

## 1. Quick User Guide (3 Steps)

You can open the Mobile QR screen from any of four places on your TV:
- **First-Time Setup (Onboarding)** → **File / Mobile QR**
- **Home Screen** → **LAN Setup** pill (bottom status bar)
- **Settings** → **Playlist Sources** → **File / Mobile QR** tab
- **Settings** → **Mobile QR Setup**

### How to Pair & Configure from Your Phone
1. **Same Wi-Fi**: Connect your smartphone to the **same home Wi-Fi / LAN network** as your LG Smart TV (or computer when running the Web build).
2. **Scan QR Code**: Open your phone's camera app and point it at the QR code on screen:
   - The QR code embeds your real local LAN address and a 4-digit pairing PIN (for example, `http://192.168.1.42:8080/?pin=4829` on LG webOS TV or `http://192.168.1.42:3000/companion?pin=4829` on Web), **pairing your phone automatically** with zero PIN typing.
   - If you prefer typing the short URL manually into Safari/Chrome (`http://192.168.1.42:8080`), simply enter the **4-digit PIN** displayed beneath the TV's QR code.
3. **Add or Edit Playlists on Your Phone**:
   - **+ Add Playlist**: Choose **Xtream**, **M3U URL**, **JSON Portal** (with 1-tap *Android / Vinebre*, *Standard JSON*, and *Custom* presets + optional Advanced Headers), or **.M3U File** (upload `.m3u` / `.m3u8` files up to `30 MB` straight from your phone). Use the **Paste** button to paste URLs from your clipboard, then tap **Send & Load on TV**.
   - **TV Playlists (Edit / Reload / Delete)**: Tap the **TV Playlists** tab at the top of the phone page to see every playlist currently saved on your TV. Tap **✎ Edit** to fix a typo, rotate a URL, update headers, or rename a playlist, then tap **Save Changes & Reload on TV**.
   - **Automatic Live Sync**: Your TV immediately authenticates, downloads, and saves the playlist without needing to press anything on the TV remote, while your phone displays real-time status (`⏳ Loading on TV…` → `✅ Live on TV! 290 channels loaded`).

---

## 2. End-to-End Architecture & Sequence Flow

Both the **LG webOS `.ipk` TV runtime** and the **Web / Node.js runtime** mount the exact same zero-dependency CommonJS companion engine ([bundled-service/companionCore.js](../bundled-service/companionCore.js)):

| Runtime | Server Host | Phone Companion URL | How TV Communicates with Companion |
| :--- | :--- | :--- | :--- |
| **LG webOS TV (`.ipk`)** | [bundled-service/service.js](../bundled-service/service.js) (`:8080`) | `http://<tv-lan-ip>:8080/?pin=XXXX` | Loopback `http://127.0.0.1:8080/api/companion/*` + Luna Bus `keepAlive` (`subscribe: true`) |
| **Web (`npm run dev` / `npm start`)** | [server.ts](../server.ts) (`:3000` or `$PORT`) | `http://<host-lan-ip>:<PORT>/companion?pin=XXXX` | Same-origin `/api/companion/*` authenticated with `X-Companion-Tv-Token` |

```mermaid
sequenceDiagram
  participant TV as "TV / Web App (App.tsx)"
  participant Core as "companionCore.js (:8080 or :3000)"
  participant Phone as "Smartphone Browser (Wi-Fi)"

  TV->>Core: POST /api/companion/session
  Core-->>TV: { localIp, port, pin, companionUrl, tvToken }
  TV->>Core: POST /api/companion/sync-playlists (masked summaries)

  Note over TV,Phone: User scans QR (?pin=XXXX) on same Wi-Fi
  Phone->>Core: GET /companion?pin=XXXX
  Phone->>Core: POST /api/companion/auth { pin }
  Core-->>Phone: { sessionToken }
  Phone->>Core: GET /api/companion/playlists (X-Companion-Token)
  Core-->>Phone: Masked TV playlists (passwords/cookies redacted)

  Phone->>Core: POST /api/companion/push (Add / Edit / Reload / Delete)
  Core-->>Phone: 202 { jobId, status: "queued" }

  TV->>Core: GET /api/companion/poll
  Core-->>TV: { pendingJob: { jobId, payload } }
  TV->>Core: POST /api/companion/job-status { status: "processing" }
  Note over TV: PlaylistCatalogService authenticates, parses & updates IndexedDB in place
  TV->>Core: POST /api/companion/job-status { status: "completed", channelCount }
  TV->>Core: POST /api/companion/ack { jobId } (purges sensitive RAM payload)
  Phone->>Core: GET /api/companion/job-status?jobId=...
  Core-->>Phone: "✅ Live on TV! 290 channels loaded"
```

---

## 3. Security, Pairing & Secret Safety on Local Wi-Fi

1. **Real LAN Interface Scoring (Zero Fake IPs)**:
   - `selectPrimaryLanIpv4()` inspects `os.networkInterfaces()`, prioritizing physical Wi-Fi/Ethernet adapters (`en0`, `eth0`, `wlan0`) on RFC1918 private subnets (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`) while rejecting loopback (`127.x.x.x`), link-local APIPA (`169.254.x.x`), and virtual VPN/container tunnels (`utun*`, `docker0`, `veth*`). If the device is offline, the UI honestly reports **Wi-Fi IP Not Detected** rather than displaying a broken QR code.
2. **4-Digit Session PIN & Rate Limiting**:
   - Every companion session generates a cryptographically random 4-digit PIN compared in constant time.
   - Five failed PIN attempts from an IP trigger a 30-second `429` cooldown. Clicking **New PIN** on TV immediately rotates the PIN and revokes all active phone tokens.
3. **RAM-Only Transit & Masked Playlist Sync**:
   - Credentials pushed from your phone are held strictly in process memory (never written to `/tmp` files) and are wiped immediately when the TV calls `POST /api/companion/ack` (or after a 10-minute TTL).
   - When syncing existing TV playlists to the phone's **TV Playlists** tab, `LanCompanionService.toMaskedSummaries()` strips Xtream passwords, JSON Portal cookies, and secret URL query tokens (`password=`, `token=`, `sig=`). When editing on your phone, leaving a masked secret field blank preserves the saved secret already stored on your TV.

---

## 4. Troubleshooting

- **Phone browser cannot reach `http://<ip>:<port>`**:
  - Verify your phone is not on cellular data, a VPN, or an isolated **Guest Wi-Fi** network (Guest Wi-Fi enables *AP Client Isolation*, which blocks phone-to-TV local traffic).
  - If running on macOS/Windows via `npm run dev`, allow Node.js incoming local network connections in your OS firewall prompt.
  - Ensure your LG TV and phone are on the same subnet (for example, both on `192.168.1.x`).
- **Provider error shown on phone (`⚠️ Failed to load playlist`)**:
  - The TV reports exact Xtream / M3U / JSON Portal authentication or URL errors directly back to your phone banner — fix the typo on your phone keyboard and tap **Send & Load on TV** again without touching the remote.
