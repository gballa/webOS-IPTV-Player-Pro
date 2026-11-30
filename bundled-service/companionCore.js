'use strict';

/**
 * Shared Zero-Dependency LAN & Mobile QR Companion Engine (`companionCore.js`)
 * Compatible with Node.js 6.11+ (LG webOS 4.0+) and Node.js 20+ (`server.ts`).
 *
 * Responsibilities:
 * - Accurate RFC1918 LAN IPv4 discovery (`selectPrimaryLanIpv4`) — never returns fake IPs.
 * - 4-digit session PIN pairing (`?pin=XXXX` auto-pairs QR scans; manual URL prompts PIN) with rate limiting.
 * - Strict RAM-only secret handling (never writes credentials to `/tmp`, purges payloads on TV ack).
 * - Masked TV -> Phone playlist state sync so users can Add, Edit, Reload, or Delete playlists from their phone.
 * - Live round-trip job status (`queued` -> `processing` -> `completed` / `failed`) echoed back to the phone UI.
 */

var os = require('os');
var crypto = require('crypto');

function parseReqUrl(rawUrl) {
  var str = String(rawUrl || '/');
  var qIdx = str.indexOf('?');
  var pathname = qIdx === -1 ? str : str.slice(0, qIdx);
  var search = qIdx === -1 ? '' : str.slice(qIdx + 1);
  var query = {};
  if (search) {
    var parts = search.split('&');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p) continue;
      var eq = p.indexOf('=');
      var k = eq === -1 ? p : p.slice(0, eq);
      var v = eq === -1 ? '' : p.slice(eq + 1);
      try {
        query[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent(
          v.replace(/\+/g, ' ')
        );
      } catch (e) {
        query[k] = v;
      }
    }
  }
  return { pathname: pathname || '/', query: query };
}

var MAX_JSON_BYTES = 256 * 1024;
var MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
var SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
var JOB_TTL_MS = 10 * 60 * 1000; // 10 minutes
var LOCKOUT_WINDOW_MS = 30 * 1000;
var MAX_FAILED_PIN_ATTEMPTS = 5;

function randomHex(byteLen) {
  try {
    return crypto.randomBytes(byteLen).toString('hex');
  } catch (e) {
    var out = '';
    for (var i = 0; i < byteLen * 2; i++) {
      out += Math.floor(Math.random() * 16).toString(16);
    }
    return out;
  }
}

function generatePin4() {
  try {
    var buf = crypto.randomBytes(2);
    var num = ((buf[0] << 8) | buf[1]) % 10000;
    return ('0000' + String(num)).slice(-4);
  } catch (e) {
    return ('0000' + String(Math.floor(Math.random() * 10000))).slice(-4);
  }
}

function constantTimeEquals(a, b) {
  var strA = String(a || '');
  var strB = String(b || '');
  if (strA.length !== strB.length) return false;
  var diff = 0;
  for (var i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

// Singleton Companion State per process
var state = {
  bootId: randomHex(6),
  pin: generatePin4(),
  tvToken: randomHex(16),
  tvClaimed: false,
  createdAt: Date.now(),
  phoneSessions: {}, // token -> { expiresAt, createdAt }
  failedPinByIp: {}, // ip -> { count, lockedUntil }
  syncedPlaylists: [], // Masked playlist summaries pushed from TV
  pendingJob: null, // { jobId, payload, createdAt, claimed }
  jobsById: {}, // jobId -> CompanionJobStatus
  lastPollAt: 0,
};

function pruneExpiredState() {
  var now = Date.now();
  var tokens = Object.keys(state.phoneSessions);
  for (var i = 0; i < tokens.length; i++) {
    var tk = tokens[i];
    if (!state.phoneSessions[tk] || state.phoneSessions[tk].expiresAt <= now) {
      delete state.phoneSessions[tk];
    }
  }
  if (state.pendingJob && now - state.pendingJob.createdAt > JOB_TTL_MS) {
    state.pendingJob = null;
  }
  var jobIds = Object.keys(state.jobsById);
  for (var j = 0; j < jobIds.length; j++) {
    var jid = jobIds[j];
    if (state.jobsById[jid] && now - state.jobsById[jid].updatedAt > JOB_TTL_MS) {
      delete state.jobsById[jid];
    }
  }
}

/**
 * Scores OS network interfaces to find the real Wi-Fi / Ethernet LAN IPv4 address.
 * Never returns a fake fallback IP — returns `ip: null` if offline.
 */
function selectPrimaryLanIpv4() {
  var interfaces;
  try {
    interfaces = os.networkInterfaces() || {};
  } catch (e) {
    return { ip: null, interfaceName: null, candidates: [] };
  }

  var candidates = [];
  var names = Object.keys(interfaces).sort();

  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    var list = interfaces[name] || [];
    for (var j = 0; j < list.length; j++) {
      var iface = list[j];
      if (!iface || iface.internal) continue;
      var isV4 = iface.family === 'IPv4' || iface.family === 4;
      if (!isV4 || !iface.address) continue;

      var addr = String(iface.address).trim();
      var octets = addr.split('.');
      if (octets.length !== 4) continue;
      var o0 = parseInt(octets[0], 10);
      var o1 = parseInt(octets[1], 10);
      if (isNaN(o0) || isNaN(o1)) continue;

      // Reject loopback, APIPA link-local, unspecified, and multicast/reserved
      if (o0 === 127 || o0 === 0 || o0 >= 224) continue;
      if (o0 === 169 && o1 === 254) continue;

      var score = 0;
      if (
        /^(lo|utun|tun|tap|ppp|wg|tailscale|zt|docker|br-|veth|virbr|vmnet|vboxnet|awdl|llw|bridge|ham|nordlynx|cscotun)/i.test(
          name
        )
      ) {
        score -= 1000;
      } else if (/^(en0|eth0|wlan0)$/i.test(name)) {
        score += 100;
      } else if (/^(en\d+|eth\d+|wlan\d+|enp|eno|ens|wlp|wi-fi|wifi|ethernet)/i.test(name)) {
        score += 80;
      }

      if (o0 === 192 && o1 === 168) {
        score += 50;
      } else if (o0 === 10) {
        score += 40;
      } else if (o0 === 172 && o1 >= 16 && o1 <= 31) {
        score += 30;
      } else if (o0 === 100 && o1 >= 64 && o1 <= 127) {
        score += 5;
      }

      candidates.push({
        name: name,
        address: addr,
        score: score,
      });
    }
  }

  candidates.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    return a.name.localeCompare(b.name);
  });

  var best = candidates.length > 0 && candidates[0].score > -500 ? candidates[0] : null;
  return {
    ip: best ? best.address : null,
    interfaceName: best ? best.name : null,
    candidates: candidates.map(function (c) {
      return { name: c.name, address: c.address };
    }),
  };
}

function getRemoteIp(req) {
  var sockAddr = (req.socket && req.socket.remoteAddress) || (req.connection && req.connection.remoteAddress) || '';
  return String(sockAddr);
}

function isLoopbackRemote(req) {
  var ip = getRemoteIp(req);
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '::ffff:127.0.0.1' ||
    ip.indexOf('127.') === 0
  );
}

function isAuthorizedTvCaller(req, options) {
  if (isLoopbackRemote(req)) return true;
  if (options && options.requireLoopbackForTvEndpoints) return false;
  var headerToken = String(req.headers['x-companion-tv-token'] || '');
  if (headerToken && constantTimeEquals(headerToken, state.tvToken)) {
    return true;
  }
  return false;
}

function isValidPhoneSession(req) {
  pruneExpiredState();
  var token = String(req.headers['x-companion-token'] || '');
  if (token && state.phoneSessions[token] && state.phoneSessions[token].expiresAt > Date.now()) {
    state.phoneSessions[token].expiresAt = Date.now() + SESSION_TTL_MS;
    return true;
  }
  return false;
}

function countActivePhones() {
  pruneExpiredState();
  return Object.keys(state.phoneSessions).length;
}

function sendJson(res, statusCode, obj) {
  var payload = JSON.stringify(obj);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readBoundedBodyBuffer(req, res, maxBytes, cb) {
  var chunks = [];
  var total = 0;
  var done = false;

  req.on('data', function (chunk) {
    if (done) return;
    total += chunk.length;
    if (total > maxBytes) {
      done = true;
      sendJson(res, 413, { success: false, error: 'Payload exceeds maximum allowed size' });
      try {
        req.destroy();
      } catch (e) {}
      return;
    }
    chunks.push(chunk);
  });

  req.on('error', function (err) {
    if (done) return;
    done = true;
    cb(err || new Error('Request stream error'));
  });

  req.on('end', function () {
    if (done) return;
    done = true;
    cb(null, Buffer.concat(chunks));
  });
}

function readBoundedJson(req, res, maxBytes, cb) {
  if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
    cb(null, req.body);
    return;
  }
  readBoundedBodyBuffer(req, res, maxBytes, function (err, buf) {
    if (err) {
      sendJson(res, 400, { success: false, error: err.message });
      return;
    }
    var raw = buf.toString('utf8').trim();
    if (!raw) {
      cb(null, {});
      return;
    }
    try {
      cb(null, JSON.parse(raw));
    } catch (parseErr) {
      sendJson(res, 400, { success: false, error: 'Invalid JSON payload' });
    }
  });
}

/**
 * Parses multipart/form-data fields + uploaded file in pure Node 6+ JS.
 */
function parseMultipartUpload(bodyBuf, boundary) {
  var boundaryBuf = Buffer.from('--' + boundary);
  var curIndex = 0;
  var result = {
    fields: {},
    filename: null,
    content: null,
  };

  while (curIndex < bodyBuf.length) {
    var boundaryPos = bodyBuf.indexOf(boundaryBuf, curIndex);
    if (boundaryPos === -1) break;
    var nextBoundaryPos = bodyBuf.indexOf(boundaryBuf, boundaryPos + boundaryBuf.length);
    if (nextBoundaryPos === -1) break;

    var part = bodyBuf.slice(boundaryPos + boundaryBuf.length, nextBoundaryPos);
    var headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd !== -1) {
      var headersStr = part.slice(0, headerEnd).toString('utf8');
      var contentBuf = part.slice(headerEnd + 4);
      if (contentBuf.length >= 2 && contentBuf.slice(-2).toString() === '\r\n') {
        contentBuf = contentBuf.slice(0, -2);
      }

      var nameMatch = headersStr.match(/name="([^"]+)"/i);
      var filenameMatch = headersStr.match(/filename="([^"]+)"/i);

      if (filenameMatch) {
        result.filename = filenameMatch[1];
        result.content = contentBuf.toString('utf8');
      } else if (nameMatch) {
        result.fields[nameMatch[1]] = contentBuf.toString('utf8');
      }
    }
    curIndex = nextBoundaryPos;
  }

  return result;
}

function maskUrlSecrets(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { urlPreview: '', editableUrl: '', hasRedactedSecrets: false };
  }
  var hasSecrets = false;
  var masked = rawUrl.replace(
    /([?&](?:password|pass|pwd|token|key|secret|auth|sig|signature)=)([^&#]*)/gi,
    function (_m, prefix, val) {
      if (val) hasSecrets = true;
      return prefix + '***';
    }
  );
  return {
    urlPreview: masked,
    editableUrl: hasSecrets ? '' : rawUrl,
    hasRedactedSecrets: hasSecrets,
  };
}

function sanitizePlaylistSummaries(list) {
  if (!Array.isArray(list)) return [];
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    if (!item || typeof item !== 'object' || !item.id) continue;
    var clean = {
      id: String(item.id),
      name: String(item.name || 'Playlist'),
      type: String(item.type || 'm3u_url'),
      enabled: item.enabled !== false,
      channelCount: Number(item.channelCount || 0),
      lastUpdated: item.lastUpdated ? Number(item.lastUpdated) : undefined,
    };

    if (item.xtream && typeof item.xtream === 'object') {
      clean.xtream = {
        host: String(item.xtream.host || ''),
        user: String(item.xtream.user || ''),
        hasPassword: Boolean(item.xtream.hasPassword),
      };
    }
    if (item.m3uUrl && typeof item.m3uUrl === 'object') {
      var m = maskUrlSecrets(item.m3uUrl.editableUrl || item.m3uUrl.urlPreview || '');
      var redacted = Boolean(item.m3uUrl.hasRedactedSecrets || m.hasRedactedSecrets);
      clean.m3uUrl = {
        urlPreview: String(m.urlPreview || item.m3uUrl.urlPreview || ''),
        editableUrl: redacted ? '' : String(m.editableUrl),
        hasRedactedSecrets: redacted,
      };
    }
    if (item.jsonPortal && typeof item.jsonPortal === 'object') {
      var jp = item.jsonPortal;
      var epMask = maskUrlSecrets(jp.endpointUrl || '');
      clean.jsonPortal = {
        presetId: String(jp.presetId || 'vinebre_config'),
        endpointUrl: epMask.hasRedactedSecrets ? '' : String(jp.endpointUrl || ''),
        endpointPreview: epMask.urlPreview,
        hasRedactedEndpoint: epMask.hasRedactedSecrets,
        deviceParamName: String(jp.deviceParamName || 'device'),
        deviceHexId: String(jp.deviceHexId || ''),
        osParamName: String(jp.osParamName || 'android'),
        osVersion: String(jp.osVersion || '14'),
        modelParamName: String(jp.modelParamName || 'model'),
        deviceModel: String(jp.deviceModel || 'Google Pixel 8'),
        cookieMode: String(jp.cookieMode || 'static_value'),
        hasCookieValue: Boolean(jp.hasCookieValue),
        bootstrapHeaders: {
          userAgent: jp.bootstrapHeaders && jp.bootstrapHeaders.userAgent ? String(jp.bootstrapHeaders.userAgent) : '',
          referer: jp.bootstrapHeaders && jp.bootstrapHeaders.referer ? String(jp.bootstrapHeaders.referer) : '',
        },
        defaultStreamHeaders: {
          userAgent:
            jp.defaultStreamHeaders && jp.defaultStreamHeaders.userAgent
              ? String(jp.defaultStreamHeaders.userAgent)
              : '',
        },
        includePlayableWebviews: Boolean(jp.includePlayableWebviews),
        showServerNotifications: Boolean(jp.showServerNotifications),
      };
    }
    out.push(clean);
  }
  return out;
}

function enqueueJob(payload) {
  pruneExpiredState();
  var jobId = 'job-' + Date.now() + '-' + randomHex(3);
  var action = payload.action || (payload.targetPlaylistId ? 'edit' : 'add');
  var statusObj = {
    jobId: jobId,
    status: 'queued',
    mode: action,
    targetPlaylistId: payload.targetPlaylistId || undefined,
    stage: 'queued',
    progress: 5,
    message: 'Sent to TV — waiting for TV to apply...',
    playlistName: payload.name || undefined,
    updatedAt: Date.now(),
  };

  state.pendingJob = {
    jobId: jobId,
    payload: Object.assign({}, payload, { action: action, timestamp: Date.now() }),
    createdAt: Date.now(),
    claimed: false,
  };
  state.jobsById[jobId] = statusObj;
  return statusObj;
}

function buildSessionInfo(port, mountHtmlAtRoot) {
  var lan = selectPrimaryLanIpv4();
  var basePath = mountHtmlAtRoot ? '/' : '/companion';
  var manualUrl = lan.ip ? 'http://' + lan.ip + ':' + port + basePath : null;
  var companionUrl = manualUrl ? manualUrl + '?pin=' + state.pin : null;
  return {
    success: true,
    bootId: state.bootId,
    pin: state.pin,
    tvToken: state.tvToken,
    localIp: lan.ip,
    port: port,
    interfaceName: lan.interfaceName,
    companionUrl: companionUrl,
    manualUrl: manualUrl,
    candidates: lan.candidates,
    activePhoneCount: countActivePhones(),
    syncedCount: state.syncedPlaylists.length,
  };
}

/**
 * Generates the modern, thumb-first Smartphone Companion Web App (`max-width: 480px`).
 * Zero embedded secrets; authenticates via `?pin=XXXX` query param or 4-digit PIN prompt.
 */
function getCompanionHtml(localIp, port) {
  var hostBadge = localIp ? localIp + ':' + port : 'Local Wi-Fi';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>The IPTV Player PRO — Phone Setup</title>
  <style>
    :root {
      --bg: #070910;
      --surface: #111522;
      --card: #171c2d;
      --accent: #00d2ff;
      --accent-dark: #061018;
      --text: #ffffff;
      --muted: #94a3b8;
      --border: rgba(255, 255, 255, 0.12);
      --ok: #10b981;
      --warn: #f59e0b;
      --err: #f43f5e;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at 50% 0%, rgba(0, 210, 255, 0.12), transparent 50%), var(--bg);
      color: var(--text);
      min-height: 100vh;
      padding: 16px 14px 48px;
      display: flex;
      justify-content: center;
    }
    .app { width: 100%; max-width: 480px; display: flex; flex-direction: column; gap: 14px; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 14px; border-radius: 14px; background: var(--surface); border: 1px solid var(--border);
      font-size: 12px; font-weight: 700;
    }
    .status-pill { display: inline-flex; align-items: center; gap: 7px; color: #e2e8f0; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 8px var(--ok); }
    .host-tag { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--accent); font-size: 11px; }
    .hero { padding: 4px 2px; }
    .hero h1 { font-size: 21px; font-weight: 800; letter-spacing: -0.02em; }
    .hero p { font-size: 13px; color: var(--muted); margin-top: 3px; line-height: 1.4; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 18px; padding: 16px; }
    .mode-switch {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
      background: var(--surface); padding: 5px; border-radius: 14px; border: 1px solid var(--border);
    }
    .mode-btn {
      padding: 10px 8px; border: none; border-radius: 10px; background: transparent;
      color: var(--muted); font-size: 13px; font-weight: 800; cursor: pointer;
    }
    .mode-btn.active { background: var(--accent); color: var(--accent-dark); }
    .tabs {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px;
      background: #0b0e17; padding: 4px; border-radius: 12px; border: 1px solid var(--border); margin-bottom: 14px;
    }
    .tab-btn {
      padding: 8px 4px; border: none; border-radius: 9px; background: transparent;
      color: var(--muted); font-size: 11.5px; font-weight: 700; cursor: pointer;
    }
    .tab-btn.active { background: var(--card); color: #fff; border: 1px solid rgba(255,255,255,0.16); }
    .field { margin-bottom: 12px; }
    .label-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 5px; }
    label { font-size: 12px; font-weight: 700; color: #cbd5e1; }
    .mini-btn {
      border: 1px solid var(--border); background: var(--card); color: var(--accent);
      font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 7px; cursor: pointer;
    }
    input, select {
      width: 100%; padding: 12px 13px; border-radius: 12px; border: 1px solid var(--border);
      background: #0b0e17; color: #fff; font-size: 16px; outline: none;
    }
    input:focus, select:focus { border-color: var(--accent); }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 15px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .chip {
      padding: 6px 10px; border-radius: 999px; border: 1px solid var(--border);
      background: #0b0e17; color: #cbd5e1; font-size: 11.5px; font-weight: 700; cursor: pointer;
    }
    .chip.active { background: rgba(0, 210, 255, 0.18); border-color: var(--accent); color: var(--accent); }
    details {
      margin-bottom: 12px; border: 1px solid var(--border); border-radius: 12px;
      padding: 10px 12px; background: #0d101b;
    }
    summary { font-size: 12.5px; font-weight: 700; color: #cbd5e1; cursor: pointer; }
    .details-body { margin-top: 12px; }
    .btn-primary {
      width: 100%; padding: 14px; border: none; border-radius: 13px;
      background: var(--accent); color: var(--accent-dark); font-size: 15px; font-weight: 800; cursor: pointer;
    }
    .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-secondary {
      width: 100%; padding: 11px; border: 1px solid var(--border); border-radius: 12px;
      background: var(--card); color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; margin-top: 8px;
    }
    .banner {
      padding: 12px 14px; border-radius: 14px; font-size: 13px; font-weight: 600; line-height: 1.4; display: none;
    }
    .banner.info { display: block; background: rgba(0, 210, 255, 0.14); border: 1px solid rgba(0, 210, 255, 0.4); color: #bae6fd; }
    .banner.ok { display: block; background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.45); color: #a7f3d0; }
    .banner.err { display: block; background: rgba(244, 63, 94, 0.16); border: 1px solid rgba(244, 63, 94, 0.45); color: #fecdd3; }
    .edit-pill {
      display: none; align-items: center; justify-content: space-between; gap: 8px;
      padding: 10px 12px; border-radius: 12px; background: rgba(245, 158, 11, 0.16);
      border: 1px solid rgba(245, 158, 11, 0.45); color: #fde68a; font-size: 12.5px; font-weight: 700; margin-bottom: 12px;
    }
    .pl-card {
      background: var(--card); border: 1px solid var(--border); border-radius: 14px;
      padding: 13px; display: flex; flex-direction: column; gap: 9px; margin-bottom: 10px;
    }
    .pl-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .pl-title { font-size: 15px; font-weight: 800; color: #fff; }
    .pl-badge {
      font-size: 10px; font-weight: 800; text-transform: uppercase; padding: 3px 7px;
      border-radius: 6px; background: rgba(0, 210, 255, 0.16); color: var(--accent);
    }
    .pl-meta { font-size: 12px; color: var(--muted); word-break: break-all; }
    .pl-actions { display: grid; grid-template-columns: 1fr 1fr auto; gap: 7px; }
    .pl-btn {
      padding: 9px 10px; border-radius: 10px; border: 1px solid var(--border);
      background: #0b0e17; color: #fff; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .pl-btn.edit { border-color: rgba(0, 210, 255, 0.4); color: var(--accent); }
    .pl-btn.del { border-color: rgba(244, 63, 94, 0.4); color: #fda4af; }
    .dropzone {
      border: 2px dashed rgba(0, 210, 255, 0.35); border-radius: 14px; padding: 24px 14px;
      text-align: center; background: rgba(0, 210, 255, 0.04); cursor: pointer; margin-bottom: 12px;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="app">
    <div class="topbar">
      <div class="status-pill"><span class="dot"></span><span id="pairLabel">Connecting to TV...</span></div>
      <span class="host-tag">${hostBadge}</span>
    </div>

    <div class="hero">
      <h1>The IPTV Player PRO</h1>
      <p>Paste URLs, enter credentials, or edit existing TV playlists using your phone keyboard — your TV updates automatically.</p>
    </div>

    <div id="statusBanner" class="banner"></div>

    <!-- 4-Digit PIN Gate (Auto-skipped when scanned from TV QR code) -->
    <div id="pinGate" class="card hidden">
      <div class="field">
        <div class="label-row"><label for="pinInput">Enter 4-Digit TV Pairing PIN</label></div>
        <input type="tel" id="pinInput" maxlength="4" placeholder="0000" class="mono" autocomplete="one-time-code" />
      </div>
      <button type="button" class="btn-primary" onclick="submitPin()">Pair with TV</button>
    </div>

    <!-- Authenticated Main Workspace -->
    <div id="mainApp" class="hidden">
      <div class="mode-switch">
        <button type="button" id="modeAddBtn" class="mode-btn active" onclick="setMode('add')">+ Add Playlist</button>
        <button type="button" id="modeListBtn" class="mode-btn" onclick="setMode('list')">TV Playlists (<span id="plCount">0</span>)</button>
      </div>

      <!-- Mode 1: Add / Edit Form -->
      <div id="formPanel" class="card" style="margin-top: 12px;">
        <div id="editBanner" class="edit-pill">
          <span id="editBannerText">Editing Playlist</span>
          <button type="button" class="mini-btn" onclick="cancelEdit()">Cancel</button>
        </div>

        <div id="sourceTabs" class="tabs">
          <button type="button" class="tab-btn active" data-tab="xtream" onclick="setTab('xtream')">Xtream</button>
          <button type="button" class="tab-btn" data-tab="m3u_url" onclick="setTab('m3u_url')">M3U URL</button>
          <button type="button" class="tab-btn" data-tab="json_api" onclick="setTab('json_api')">JSON Portal</button>
          <button type="button" class="tab-btn" data-tab="m3u_file" onclick="setTab('m3u_file')">.M3U File</button>
        </div>

        <!-- Xtream Form -->
        <form id="form-xtream" onsubmit="submitXtream(event)">
          <div class="field">
            <div class="label-row">
              <label for="xHost">1. Server URL</label>
              <button type="button" class="mini-btn" onclick="pasteInto('xHost')">Paste</button>
            </div>
            <input type="url" id="xHost" class="mono" placeholder="http://provider.tv:8080" autocapitalize="none" autocorrect="off" spellcheck="false" required />
          </div>
          <div class="field">
            <div class="label-row"><label for="xUser">2. Username</label></div>
            <input type="text" id="xUser" placeholder="Username" autocapitalize="none" autocorrect="off" spellcheck="false" required />
          </div>
          <div class="field">
            <div class="label-row">
              <label for="xPass">3. Password</label>
              <button type="button" class="mini-btn" onclick="togglePass('xPass', this)">Show</button>
            </div>
            <input type="password" id="xPass" placeholder="Password" autocapitalize="none" autocorrect="off" spellcheck="false" />
          </div>
          <div class="field">
            <div class="label-row"><label for="xName">4. Playlist Name (Optional)</label></div>
            <input type="text" id="xName" placeholder="e.g. Living Room TV" />
          </div>
          <button type="submit" id="btnSubmitXtream" class="btn-primary">Send & Load on TV</button>
        </form>

        <!-- M3U URL Form -->
        <form id="form-m3u_url" class="hidden" onsubmit="submitM3uUrl(event)">
          <div class="field">
            <div class="label-row">
              <label for="mUrl">1. M3U / M3U8 URL</label>
              <button type="button" class="mini-btn" onclick="pasteInto('mUrl')">Paste</button>
            </div>
            <input type="url" id="mUrl" class="mono" placeholder="https://example.com/playlist.m3u8" autocapitalize="none" autocorrect="off" spellcheck="false" />
          </div>
          <div class="field">
            <div class="label-row"><label for="mName">2. Playlist Name (Optional)</label></div>
            <input type="text" id="mName" placeholder="e.g. Sports Channels" />
          </div>
          <button type="submit" id="btnSubmitM3u" class="btn-primary">Send & Load on TV</button>
        </form>

        <!-- JSON Portal Form -->
        <form id="form-json_api" class="hidden" onsubmit="submitJsonPortal(event)">
          <div class="chips">
            <button type="button" class="chip active" id="preset-vinebre" onclick="applyPreset('vinebre_config')">Android / Vinebre</button>
            <button type="button" class="chip" id="preset-generic" onclick="applyPreset('generic_json')">Standard JSON</button>
            <button type="button" class="chip" id="preset-custom" onclick="applyPreset('custom')">Custom</button>
          </div>
          <div class="field">
            <div class="label-row">
              <label for="jpEndpoint">1. Portal Endpoint URL</label>
              <button type="button" class="mini-btn" onclick="pasteInto('jpEndpoint')">Paste</button>
            </div>
            <input type="url" id="jpEndpoint" class="mono" placeholder="https://portal.example.com/config.php" autocapitalize="none" autocorrect="off" spellcheck="false" />
          </div>
          <div class="field">
            <div class="label-row"><label for="jpName">2. Playlist Name</label></div>
            <input type="text" id="jpName" placeholder="e.g. Main JSON Portal" />
          </div>
          <div class="field">
            <div class="label-row">
              <label for="jpHex">3. 16-Hex Device ID</label>
              <button type="button" class="mini-btn" onclick="regenHex()">Regenerate</button>
            </div>
            <input type="text" id="jpHex" class="mono" placeholder="a1b2c3d4e5f60708" autocapitalize="none" autocorrect="off" spellcheck="false" />
          </div>
          <details>
            <summary>Advanced Headers & Device Params (Optional)</summary>
            <div class="details-body">
              <div class="field">
                <div class="label-row"><label for="jpUa">Bootstrap User-Agent</label></div>
                <input type="text" id="jpUa" class="mono" value="Android Vinebre Software" autocapitalize="none" autocorrect="off" spellcheck="false" />
              </div>
              <div class="field">
                <div class="label-row"><label for="jpReferer">Referer Header</label></div>
                <input type="text" id="jpReferer" class="mono" value="https://www.digitalturbine.com/" autocapitalize="none" autocorrect="off" spellcheck="false" />
              </div>
              <div class="field">
                <div class="label-row"><label for="jpCookieMode">Cookie Mode</label></div>
                <select id="jpCookieMode">
                  <option value="static_value">Static Value</option>
                  <option value="dynamic_epoch">Dynamic UNIX Epoch</option>
                  <option value="custom_template">Custom {epoch} Template</option>
                  <option value="none">None</option>
                </select>
              </div>
              <div class="field">
                <div class="label-row"><label for="jpCookie">Cookie Value</label></div>
                <input type="text" id="jpCookie" class="mono" value="Update=1763997662" autocapitalize="none" autocorrect="off" spellcheck="false" />
              </div>
              <div class="field">
                <div class="label-row"><label for="jpModel">Device Model</label></div>
                <input type="text" id="jpModel" value="Google Pixel 8" />
              </div>
              <div class="field">
                <div class="label-row"><label for="jpOsVer">Android Version</label></div>
                <input type="text" id="jpOsVer" class="mono" value="14" />
              </div>
            </div>
          </details>
          <button type="submit" id="btnSubmitJson" class="btn-primary">Send & Load on TV</button>
        </form>

        <!-- File Upload Form -->
        <div id="form-m3u_file" class="hidden">
          <div class="field">
            <div class="label-row"><label for="fName">Playlist Name (Optional)</label></div>
            <input type="text" id="fName" placeholder="e.g. Local Channels" />
          </div>
          <div class="dropzone" onclick="document.getElementById('fileInput').click()">
            <div style="font-size: 26px; margin-bottom: 6px;">📂</div>
            <div id="fileLabel" style="font-size: 14px; font-weight: 700;">Tap to select .m3u or .m3u8 file</div>
            <div style="font-size: 12px; color: var(--muted); margin-top: 4px;">Up to 30 MB · Direct Wi-Fi transfer</div>
            <input type="file" id="fileInput" accept=".m3u,.m3u8,.txt" class="hidden" onchange="onFilePicked(event)" />
          </div>
          <button type="button" id="btnSubmitFile" class="btn-primary" disabled onclick="submitFileUpload()">Upload & Load on TV</button>
        </div>
      </div>

      <!-- Mode 2: Existing TV Playlists List -->
      <div id="listPanel" class="card hidden" style="margin-top: 12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
          <span style="font-size:14px;font-weight:800;">Playlists on Your TV</span>
          <button type="button" class="mini-btn" onclick="loadPlaylists()">Refresh</button>
        </div>
        <div id="playlistsContainer"></div>
      </div>
    </div>
  </div>

  <script>
    var sessionToken = sessionStorage.getItem('iptv_companion_token') || '';
    var activeTab = 'xtream';
    var activePreset = 'vinebre_config';
    var editingPlaylist = null;
    var cachedPlaylists = [];
    var pickedFile = null;
    var activePollTimer = null;

    function randomHex16() {
      var h = '';
      for (var i = 0; i < 16; i++) h += Math.floor(Math.random() * 16).toString(16);
      return h;
    }
    document.getElementById('jpHex').value = randomHex16();

    function showBanner(type, html) {
      var el = document.getElementById('statusBanner');
      el.className = 'banner ' + type;
      el.innerHTML = html;
    }

    function regenHex() {
      document.getElementById('jpHex').value = randomHex16();
    }

    function togglePass(id, btn) {
      var el = document.getElementById(id);
      if (el.type === 'password') { el.type = 'text'; btn.textContent = 'Hide'; }
      else { el.type = 'password'; btn.textContent = 'Show'; }
    }

    function pasteInto(id) {
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(function(txt) {
          if (txt) document.getElementById(id).value = txt.trim();
        }).catch(function() {
          document.getElementById(id).focus();
        });
      } else {
        document.getElementById(id).focus();
      }
    }

    function applyPreset(presetId) {
      activePreset = presetId;
      document.getElementById('preset-vinebre').className = 'chip' + (presetId === 'vinebre_config' ? ' active' : '');
      document.getElementById('preset-generic').className = 'chip' + (presetId === 'generic_json' ? ' active' : '');
      document.getElementById('preset-custom').className = 'chip' + (presetId === 'custom' ? ' active' : '');
      if (presetId === 'vinebre_config') {
        document.getElementById('jpUa').value = 'Android Vinebre Software';
        document.getElementById('jpReferer').value = 'https://www.digitalturbine.com/';
        document.getElementById('jpCookieMode').value = 'static_value';
        document.getElementById('jpCookie').value = 'Update=1763997662';
      } else if (presetId === 'generic_json') {
        document.getElementById('jpUa').value = 'Mozilla/5.0';
        document.getElementById('jpReferer').value = '';
        document.getElementById('jpCookieMode').value = 'none';
        document.getElementById('jpCookie').value = '';
      }
    }

    function setMode(mode) {
      document.getElementById('modeAddBtn').className = 'mode-btn' + (mode === 'add' ? ' active' : '');
      document.getElementById('modeListBtn').className = 'mode-btn' + (mode === 'list' ? ' active' : '');
      document.getElementById('formPanel').className = mode === 'add' ? 'card' : 'card hidden';
      document.getElementById('listPanel').className = mode === 'list' ? 'card' : 'card hidden';
      if (mode === 'list') loadPlaylists();
    }

    function setTab(tab) {
      activeTab = tab;
      var btns = document.querySelectorAll('.tab-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].className = 'tab-btn' + (btns[i].getAttribute('data-tab') === tab ? ' active' : '');
      }
      var tabs = ['xtream', 'm3u_url', 'json_api', 'm3u_file'];
      for (var j = 0; j < tabs.length; j++) {
        var f = document.getElementById('form-' + tabs[j]);
        f.className = tabs[j] === tab ? '' : 'hidden';
      }
    }

    function authenticateWithPin(pin, silent) {
      return fetch('/api/companion/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: String(pin || '').trim() })
      })
      .then(function(r) { return r.json().then(function(d) { return { status: r.status, data: d }; }); })
      .then(function(res) {
        if (res.status === 200 && res.data && res.data.sessionToken) {
          sessionToken = res.data.sessionToken;
          sessionStorage.setItem('iptv_companion_token', sessionToken);
          document.getElementById('pinGate').className = 'card hidden';
          document.getElementById('mainApp').className = '';
          document.getElementById('pairLabel').textContent = 'Paired with TV';
          loadPlaylists();
          return true;
        }
        if (!silent) {
          showBanner('err', res.data && res.data.error ? res.data.error : 'Invalid 4-digit PIN. Check your TV screen.');
        }
        document.getElementById('pinGate').className = 'card';
        document.getElementById('mainApp').className = 'hidden';
        document.getElementById('pairLabel').textContent = 'Enter TV PIN';
        return false;
      })
      .catch(function() {
        showBanner('err', 'Cannot reach TV on local Wi-Fi.');
        return false;
      });
    }

    function submitPin() {
      var p = document.getElementById('pinInput').value.trim();
      authenticateWithPin(p, false);
    }

    function apiFetch(url, opts) {
      opts = opts || {};
      opts.headers = opts.headers || {};
      if (sessionToken) opts.headers['X-Companion-Token'] = sessionToken;
      return fetch(url, opts).then(function(r) {
        if (r.status === 401) {
          sessionToken = '';
          sessionStorage.removeItem('iptv_companion_token');
          document.getElementById('pinGate').className = 'card';
          document.getElementById('mainApp').className = 'hidden';
          document.getElementById('pairLabel').textContent = 'Session expired — enter PIN';
          throw new Error('Please enter the 4-digit PIN shown on your TV.');
        }
        return r.json();
      });
    }

    function loadPlaylists() {
      if (!sessionToken) return;
      apiFetch('/api/companion/playlists')
        .then(function(data) {
          cachedPlaylists = (data && data.playlists) || [];
          document.getElementById('plCount').textContent = String(cachedPlaylists.length);
          renderPlaylists();
        })
        .catch(function() {});
    }

    function escapeHtml(s) {
      return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    }

    function renderPlaylists() {
      var box = document.getElementById('playlistsContainer');
      if (!cachedPlaylists.length) {
        box.innerHTML = '<div style="text-align:center;padding:18px 8px;color:var(--muted);font-size:13px;">No saved playlists on TV yet. Tap <strong>+ Add Playlist</strong> above!</div>';
        return;
      }
      var html = '';
      for (var i = 0; i < cachedPlaylists.length; i++) {
        var pl = cachedPlaylists[i];
        var detail = pl.channelCount + ' channels';
        if (pl.xtream && pl.xtream.host) detail += ' · ' + pl.xtream.host;
        else if (pl.m3uUrl && pl.m3uUrl.urlPreview) detail += ' · ' + pl.m3uUrl.urlPreview;
        else if (pl.jsonPortal && pl.jsonPortal.endpointPreview) detail += ' · ' + pl.jsonPortal.endpointPreview;

        html += '<div class="pl-card">' +
          '<div class="pl-head"><span class="pl-title">' + escapeHtml(pl.name) + '</span><span class="pl-badge">' + escapeHtml(pl.type) + '</span></div>' +
          '<div class="pl-meta">' + escapeHtml(detail) + '</div>' +
          '<div class="pl-actions">' +
            '<button type="button" class="pl-btn edit" data-idx="' + i + '" onclick="startEditByIdx(this.getAttribute(\\'data-idx\\'))">✎ Edit</button>' +
            '<button type="button" class="pl-btn" data-idx="' + i + '" onclick="triggerActionByIdx(this.getAttribute(\\'data-idx\\'), \\'reload\\')">↻ Reload</button>' +
            '<button type="button" class="pl-btn del" data-idx="' + i + '" onclick="triggerActionByIdx(this.getAttribute(\\'data-idx\\'), \\'delete\\')">🗑</button>' +
          '</div>' +
        '</div>';
      }
      box.innerHTML = html;
    }

    function startEditByIdx(idxStr) {
      var item = cachedPlaylists[parseInt(idxStr, 10)];
      if (item) startEdit(item.id);
    }

    function triggerActionByIdx(idxStr, action) {
      var item = cachedPlaylists[parseInt(idxStr, 10)];
      if (item) triggerAction(item.id, action);
    }

    function startEdit(id) {
      var pl = null;
      for (var i = 0; i < cachedPlaylists.length; i++) {
        if (cachedPlaylists[i].id === id) { pl = cachedPlaylists[i]; break; }
      }
      if (!pl) return;
      editingPlaylist = pl;
      setMode('add');
      document.getElementById('editBanner').style.display = 'flex';
      document.getElementById('editBannerText').textContent = 'Editing: ' + pl.name;
      document.getElementById('sourceTabs').className = 'tabs hidden';

      var tab = pl.type === 'xtream' ? 'xtream' : pl.type === 'json_api' ? 'json_api' : pl.type === 'm3u_file' ? 'm3u_file' : 'm3u_url';
      setTab(tab);

      if (tab === 'xtream') {
        document.getElementById('xHost').value = (pl.xtream && pl.xtream.host) || '';
        document.getElementById('xUser').value = (pl.xtream && pl.xtream.user) || '';
        document.getElementById('xPass').value = '';
        document.getElementById('xPass').placeholder = pl.xtream && pl.xtream.hasPassword ? 'Leave blank to keep saved password' : 'Password';
        document.getElementById('xName').value = pl.name || '';
        document.getElementById('btnSubmitXtream').textContent = 'Save Changes & Reload on TV';
      } else if (tab === 'm3u_url') {
        document.getElementById('mUrl').value = (pl.m3uUrl && pl.m3uUrl.editableUrl) || '';
        document.getElementById('mUrl').placeholder = pl.m3uUrl && pl.m3uUrl.hasRedactedSecrets ? 'Leave blank to keep saved secret URL' : 'https://example.com/playlist.m3u8';
        document.getElementById('mName').value = pl.name || '';
        document.getElementById('btnSubmitM3u').textContent = 'Save Changes & Reload on TV';
      } else if (tab === 'json_api' && pl.jsonPortal) {
        var jp = pl.jsonPortal;
        applyPreset(jp.presetId || 'vinebre_config');
        document.getElementById('jpEndpoint').value = jp.endpointUrl || '';
        document.getElementById('jpEndpoint').placeholder = jp.hasRedactedEndpoint ? 'Leave blank to keep saved endpoint' : 'https://portal.example.com/config.php';
        document.getElementById('jpName').value = pl.name || '';
        document.getElementById('jpHex').value = jp.deviceHexId || randomHex16();
        document.getElementById('jpUa').value = (jp.bootstrapHeaders && jp.bootstrapHeaders.userAgent) || '';
        document.getElementById('jpReferer').value = (jp.bootstrapHeaders && jp.bootstrapHeaders.referer) || '';
        document.getElementById('jpCookieMode').value = jp.cookieMode || 'static_value';
        document.getElementById('jpCookie').value = '';
        document.getElementById('jpCookie').placeholder = jp.hasCookieValue ? 'Leave blank to keep saved cookie' : 'Update=1763997662';
        document.getElementById('jpModel').value = jp.deviceModel || 'Google Pixel 8';
        document.getElementById('jpOsVer').value = jp.osVersion || '14';
        document.getElementById('btnSubmitJson').textContent = 'Save Changes & Reload on TV';
      } else if (tab === 'm3u_file') {
        document.getElementById('fName').value = pl.name || '';
        document.getElementById('btnSubmitFile').disabled = false;
        document.getElementById('btnSubmitFile').textContent = 'Save Name / Replace File on TV';
      }
    }

    function cancelEdit() {
      editingPlaylist = null;
      document.getElementById('editBanner').style.display = 'none';
      document.getElementById('sourceTabs').className = 'tabs';
      document.getElementById('xPass').placeholder = 'Password';
      document.getElementById('mUrl').placeholder = 'https://example.com/playlist.m3u8';
      document.getElementById('jpEndpoint').placeholder = 'https://portal.example.com/config.php';
      document.getElementById('jpCookie').placeholder = 'Update=1763997662';
      document.getElementById('btnSubmitXtream').textContent = 'Send & Load on TV';
      document.getElementById('btnSubmitM3u').textContent = 'Send & Load on TV';
      document.getElementById('btnSubmitJson').textContent = 'Send & Load on TV';
      document.getElementById('btnSubmitFile').textContent = 'Upload & Load on TV';
      document.getElementById('btnSubmitFile').disabled = !pickedFile;
    }

    function watchJob(jobId) {
      if (activePollTimer) clearInterval(activePollTimer);
      showBanner('info', '⏳ Sent to TV — TV is loading channels...');
      var ticks = 0;
      activePollTimer = setInterval(function() {
        ticks++;
        if (ticks > 90) { clearInterval(activePollTimer); return; }
        apiFetch('/api/companion/job-status?jobId=' + encodeURIComponent(jobId))
          .then(function(res) {
            var job = res && res.job;
            if (!job) return;
            if (job.status === 'processing') {
              showBanner('info', '⏳ ' + escapeHtml(job.message || 'Loading playlist on TV...'));
            } else if (job.status === 'completed') {
              clearInterval(activePollTimer);
              showBanner('ok', '✅ ' + escapeHtml(job.message || 'Live on TV!'));
              cancelEdit();
              setTimeout(loadPlaylists, 500);
            } else if (job.status === 'failed') {
              clearInterval(activePollTimer);
              showBanner('err', '⚠️ ' + escapeHtml(job.error || job.message || 'Failed to load playlist on TV.'));
            }
          })
          .catch(function() {});
      }, 750);
    }

    function triggerAction(targetId, action) {
      if (action === 'delete' && !confirm('Remove this playlist from your TV?')) return;
      apiFetch('/api/companion/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: action,
          targetPlaylistId: targetId,
          type: 'm3u_url'
        })
      }).then(function(res) {
        if (res && res.jobId) watchJob(res.jobId);
      }).catch(function(err) { showBanner('err', err.message); });
    }

    function submitXtream(e) {
      e.preventDefault();
      var host = document.getElementById('xHost').value.trim();
      var user = document.getElementById('xUser').value.trim();
      var pass = document.getElementById('xPass').value.trim();
      var name = document.getElementById('xName').value.trim();
      if (!editingPlaylist && !pass) { showBanner('err', 'Password is required for a new Xtream playlist.'); return; }
      apiFetch('/api/companion/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: editingPlaylist ? 'edit' : 'add',
          targetPlaylistId: editingPlaylist ? editingPlaylist.id : undefined,
          keepExistingSecrets: Boolean(editingPlaylist && !pass),
          type: 'xtream',
          name: name || ('Xtream: ' + user),
          xtreamConfig: { host: host, user: user, pass: pass || undefined }
        })
      }).then(function(res) {
        if (res && res.jobId) watchJob(res.jobId);
      }).catch(function(err) { showBanner('err', err.message); });
    }

    function submitM3uUrl(e) {
      e.preventDefault();
      var url = document.getElementById('mUrl').value.trim();
      var name = document.getElementById('mName').value.trim();
      if (!editingPlaylist && !url) { showBanner('err', 'Please paste an M3U / M3U8 URL.'); return; }
      apiFetch('/api/companion/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: editingPlaylist ? 'edit' : 'add',
          targetPlaylistId: editingPlaylist ? editingPlaylist.id : undefined,
          keepExistingSecrets: Boolean(editingPlaylist && !url),
          type: 'm3u_url',
          url: url || undefined,
          name: name || 'M3U Playlist'
        })
      }).then(function(res) {
        if (res && res.jobId) watchJob(res.jobId);
      }).catch(function(err) { showBanner('err', err.message); });
    }

    function submitJsonPortal(e) {
      e.preventDefault();
      var endpointUrl = document.getElementById('jpEndpoint').value.trim();
      var name = document.getElementById('jpName').value.trim() || 'JSON Portal';
      var hex = document.getElementById('jpHex').value.trim().toLowerCase() || randomHex16();
      var cookieVal = document.getElementById('jpCookie').value.trim();
      var prevJp = editingPlaylist && editingPlaylist.jsonPortal ? editingPlaylist.jsonPortal : null;
      if (!editingPlaylist && !endpointUrl) { showBanner('err', 'Portal Endpoint URL is required.'); return; }
      apiFetch('/api/companion/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: editingPlaylist ? 'edit' : 'add',
          targetPlaylistId: editingPlaylist ? editingPlaylist.id : undefined,
          keepExistingSecrets: Boolean(editingPlaylist && (!endpointUrl || !cookieVal)),
          type: 'json_api',
          name: name,
          jsonPortalConfig: {
            presetId: activePreset,
            endpointUrl: endpointUrl || undefined,
            deviceParamName: prevJp ? prevJp.deviceParamName : 'device',
            deviceHexId: hex,
            osParamName: prevJp ? prevJp.osParamName : 'android',
            osVersion: document.getElementById('jpOsVer').value.trim() || '14',
            modelParamName: prevJp ? prevJp.modelParamName : 'model',
            deviceModel: document.getElementById('jpModel').value.trim() || 'Google Pixel 8',
            cookieMode: document.getElementById('jpCookieMode').value,
            cookieValue: cookieVal || undefined,
            bootstrapHeaders: {
              userAgent: document.getElementById('jpUa').value.trim(),
              referer: document.getElementById('jpReferer').value.trim()
            },
            defaultStreamHeaders:
              prevJp && prevJp.defaultStreamHeaders
                ? prevJp.defaultStreamHeaders
                : { userAgent: 'APlayer/9.0 (Linux; Android {os}) ExoPlayer/1.0' },
            includePlayableWebviews: prevJp ? Boolean(prevJp.includePlayableWebviews) : false,
            showServerNotifications: prevJp ? Boolean(prevJp.showServerNotifications) : false
          }
        })
      }).then(function(res) {
        if (res && res.jobId) watchJob(res.jobId);
      }).catch(function(err) { showBanner('err', err.message); });
    }

    function onFilePicked(e) {
      pickedFile = e.target.files && e.target.files[0];
      if (pickedFile) {
        document.getElementById('fileLabel').textContent = pickedFile.name + ' (' + (pickedFile.size / 1024).toFixed(0) + ' KB)';
        document.getElementById('btnSubmitFile').disabled = false;
      }
    }

    function submitFileUpload() {
      var customName = document.getElementById('fName').value.trim();
      if (editingPlaylist && !pickedFile) {
        apiFetch('/api/companion/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'edit',
            targetPlaylistId: editingPlaylist.id,
            keepExistingSecrets: true,
            type: 'm3u_file',
            name: customName || editingPlaylist.name
          })
        }).then(function(res) { if (res && res.jobId) watchJob(res.jobId); })
          .catch(function(err) { showBanner('err', err.message); });
        return;
      }
      if (!pickedFile) return;
      var reader = new FileReader();
      reader.onload = function(ev) {
        apiFetch('/api/companion/upload-m3u', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetPlaylistId: editingPlaylist ? editingPlaylist.id : undefined,
            filename: pickedFile.name,
            name: customName || pickedFile.name.replace(/\\.[^/.]+$/, ''),
            content: ev.target.result
          })
        }).then(function(res) {
          if (res && res.jobId) watchJob(res.jobId);
        }).catch(function(err) { showBanner('err', err.message); });
      };
      reader.readAsText(pickedFile);
    }

    (function init() {
      var params = {};
      var q = window.location.search.replace(/^\\?/, '').split('&');
      for (var i = 0; i < q.length; i++) {
        var kv = q[i].split('=');
        if (kv[0]) params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
      }
      if (params.pin) {
        authenticateWithPin(params.pin, false);
      } else if (sessionToken) {
        apiFetch('/api/companion/playlists')
          .then(function(data) {
            document.getElementById('pinGate').className = 'card hidden';
            document.getElementById('mainApp').className = '';
            document.getElementById('pairLabel').textContent = 'Paired with TV';
            cachedPlaylists = (data && data.playlists) || [];
            document.getElementById('plCount').textContent = String(cachedPlaylists.length);
            renderPlaylists();
          })
          .catch(function() {
            document.getElementById('pinGate').className = 'card';
            document.getElementById('pairLabel').textContent = 'Enter TV PIN';
          });
      } else {
        document.getElementById('pinGate').className = 'card';
        document.getElementById('pairLabel').textContent = 'Enter TV PIN';
      }
    })();
  </script>
</body>
</html>`;
}

/**
 * Handles companion HTTP requests for both `bundled-service/service.js` and `server.ts`.
 * Returns `true` if the request was matched and handled, `false` otherwise.
 */
function handleHttpRequest(req, res, options) {
  options = options || {};
  var port = Number(options.port || 8080);
  var mountHtmlAtRoot = Boolean(options.mountHtmlAtRoot);
  var parsed = parseReqUrl(req.url || '/');
  var pathname = parsed.pathname || '/';
  var query = parsed.query || {};

  var isRootHtml =
    mountHtmlAtRoot &&
    (pathname === '/' || pathname === '/index.html' || pathname === '/pair' || pathname === '/upload');
  var isCompanionHtml = pathname === '/companion' || pathname === '/companion/';

  if (req.method === 'GET' && (isRootHtml || isCompanionHtml)) {
    var lan = selectPrimaryLanIpv4();
    var html = getCompanionHtml(lan.ip, port);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(html);
    return true;
  }

  // Public health check (no secrets)
  if (
    req.method === 'GET' &&
    (pathname === '/api/companion/status' ||
      pathname === '/api/status' ||
      pathname === '/api/pair-qr' ||
      pathname === '/api/qr-info')
  ) {
    pruneExpiredState();
    var lanInfo = selectPrimaryLanIpv4();
    var basePath = mountHtmlAtRoot ? '/' : '/companion';
    var manualUrl = lanInfo.ip ? 'http://' + lanInfo.ip + ':' + port + basePath : null;
    sendJson(res, 200, {
      online: true,
      success: true,
      bootId: state.bootId,
      localIp: lanInfo.ip,
      port: port,
      interfaceName: lanInfo.interfaceName,
      pairUrl: manualUrl,
      syncedCount: state.syncedPlaylists.length,
      hasPendingJob: Boolean(state.pendingJob),
      activePhoneCount: countActivePhones(),
      timestamp: Date.now(),
    });
    return true;
  }

  // TV Session Claim / Rotate 4-digit PIN
  if (req.method === 'POST' && pathname === '/api/companion/session') {
    var allowInitialClaim = !options.requireLoopbackForTvEndpoints && !state.tvClaimed;
    if (!allowInitialClaim && !isAuthorizedTvCaller(req, options)) {
      sendJson(res, 403, { success: false, error: 'Forbidden TV session endpoint' });
      return true;
    }
    readBoundedJson(req, res, MAX_JSON_BYTES, function (_err, body) {
      state.tvClaimed = true;
      if (body && body.rotatePin) {
        state.pin = generatePin4();
        state.phoneSessions = {};
      }
      sendJson(res, 200, buildSessionInfo(port, mountHtmlAtRoot));
    });
    return true;
  }

  // Phone 4-digit PIN Authentication (Rate-Limited)
  if (req.method === 'POST' && pathname === '/api/companion/auth') {
    var remoteIp = getRemoteIp(req);
    var now = Date.now();
    var failInfo = state.failedPinByIp[remoteIp];
    if (failInfo && failInfo.lockedUntil > now) {
      sendJson(res, 429, {
        success: false,
        error: 'Too many PIN attempts. Please wait 30 seconds.',
      });
      return true;
    }

    readBoundedJson(req, res, MAX_JSON_BYTES, function (_err, body) {
      var candidatePin = String((body && body.pin) || '').trim();
      if (!candidatePin || !constantTimeEquals(candidatePin, state.pin)) {
        var nextCount = (failInfo ? failInfo.count : 0) + 1;
        state.failedPinByIp[remoteIp] = {
          count: nextCount,
          lockedUntil: nextCount >= MAX_FAILED_PIN_ATTEMPTS ? Date.now() + LOCKOUT_WINDOW_MS : 0,
        };
        sendJson(res, 401, { success: false, error: 'Incorrect 4-digit TV PIN.' });
        return;
      }

      delete state.failedPinByIp[remoteIp];
      var sessionToken = randomHex(20);
      var expiresAt = Date.now() + SESSION_TTL_MS;
      state.phoneSessions[sessionToken] = {
        createdAt: Date.now(),
        expiresAt: expiresAt,
      };
      sendJson(res, 200, {
        success: true,
        sessionToken: sessionToken,
        expiresAt: expiresAt,
      });
    });
    return true;
  }

  // TV -> Companion Masked Playlist Sync
  if (req.method === 'POST' && pathname === '/api/companion/sync-playlists') {
    if (!isAuthorizedTvCaller(req, options)) {
      sendJson(res, 403, { success: false, error: 'Forbidden' });
      return true;
    }
    readBoundedJson(req, res, MAX_JSON_BYTES, function (_err, body) {
      state.syncedPlaylists = sanitizePlaylistSummaries(body && body.playlists);
      sendJson(res, 200, {
        success: true,
        bootId: state.bootId,
        count: state.syncedPlaylists.length,
      });
    });
    return true;
  }

  // Phone -> Companion List Masked TV Playlists
  if (req.method === 'GET' && pathname === '/api/companion/playlists') {
    if (!isValidPhoneSession(req)) {
      sendJson(res, 401, { success: false, error: 'Unauthorized phone session' });
      return true;
    }
    sendJson(res, 200, {
      success: true,
      bootId: state.bootId,
      playlists: state.syncedPlaylists,
    });
    return true;
  }

  // Phone -> Companion Push Credentials / Edit / Reload / Delete
  if (
    req.method === 'POST' &&
    (pathname === '/api/companion/push' ||
      pathname === '/api/push-credentials' ||
      pathname === '/api/push-playlist')
  ) {
    if (!isValidPhoneSession(req)) {
      sendJson(res, 401, { success: false, error: 'Unauthorized phone session' });
      return true;
    }
    readBoundedJson(req, res, MAX_JSON_BYTES, function (_err, body) {
      if (!body || typeof body !== 'object') {
        sendJson(res, 400, { success: false, error: 'Empty payload' });
        return;
      }
      var job = enqueueJob(body);
      sendJson(res, 202, {
        success: true,
        jobId: job.jobId,
        status: job.status,
        message: 'Sent to TV',
      });
    });
    return true;
  }

  // Phone -> Companion Upload .M3U File (JSON or multipart/form-data)
  if (
    req.method === 'POST' &&
    (pathname === '/api/companion/upload-m3u' ||
      pathname === '/api/upload-m3u' ||
      pathname === '/api/upload')
  ) {
    if (!isValidPhoneSession(req)) {
      sendJson(res, 401, { success: false, error: 'Unauthorized phone session' });
      return true;
    }
    var contentType = String(req.headers['content-type'] || '');
    readBoundedBodyBuffer(req, res, MAX_UPLOAD_BYTES, function (err, fullBuf) {
      if (err || !fullBuf) {
        sendJson(res, 400, { success: false, error: 'Failed to read upload body' });
        return;
      }
      try {
        var uploadedFilename = 'playlist.m3u';
        var playlistContent = '';
        var playlistName = 'Mobile Upload';
        var targetPlaylistId;

        if (contentType.indexOf('multipart/form-data') !== -1) {
          var boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
          if (boundaryMatch) {
            var boundary = boundaryMatch[1] || boundaryMatch[2];
            var parsedMp = parseMultipartUpload(fullBuf, boundary);
            if (parsedMp && parsedMp.content) {
              uploadedFilename = parsedMp.filename || uploadedFilename;
              playlistContent = parsedMp.content;
              playlistName =
                parsedMp.fields.name || uploadedFilename.replace(/\.[^/.]+$/, '') || playlistName;
              targetPlaylistId = parsedMp.fields.targetPlaylistId || undefined;
            }
          }
        } else {
          var data = JSON.parse(fullBuf.toString('utf8'));
          uploadedFilename = data.filename || uploadedFilename;
          playlistContent = data.content || '';
          playlistName = data.name || uploadedFilename.replace(/\.[^/.]+$/, '');
          targetPlaylistId = data.targetPlaylistId || undefined;
        }

        if (!playlistContent) {
          sendJson(res, 400, { success: false, error: 'No M3U content found in upload' });
          return;
        }

        var extinfMatches = playlistContent.match(/#EXTINF:/gi);
        var channelCount = extinfMatches ? extinfMatches.length : 0;

        var job = enqueueJob({
          action: targetPlaylistId ? 'edit' : 'add',
          targetPlaylistId: targetPlaylistId,
          type: 'm3u_file',
          name: playlistName,
          filename: uploadedFilename,
          content: playlistContent,
          channelCount: channelCount,
        });

        sendJson(res, 202, {
          success: true,
          jobId: job.jobId,
          status: job.status,
          filename: uploadedFilename,
          channelCount: channelCount,
        });
      } catch (uploadErr) {
        sendJson(res, 400, { success: false, error: 'Invalid M3U upload payload' });
      }
    });
    return true;
  }

  // TV Poll Pending Job
  if (
    req.method === 'GET' &&
    (pathname === '/api/companion/poll' || pathname === '/api/credentials')
  ) {
    if (!isAuthorizedTvCaller(req, options)) {
      sendJson(res, 403, { success: false, error: 'Forbidden' });
      return true;
    }
    pruneExpiredState();
    state.lastPollAt = Date.now();
    var emitJob = state.pendingJob && !state.pendingJob.claimed ? state.pendingJob : null;
    sendJson(res, 200, {
      success: true,
      bootId: state.bootId,
      syncedCount: state.syncedPlaylists.length,
      activePhoneCount: countActivePhones(),
      pendingJob: emitJob
        ? {
            jobId: emitJob.jobId,
            payload: emitJob.payload,
          }
        : null,
      credentials: emitJob ? emitJob.payload : null,
    });
    return true;
  }

  // TV Update Job Progress / Completion
  if (req.method === 'POST' && pathname === '/api/companion/job-status') {
    if (!isAuthorizedTvCaller(req, options)) {
      sendJson(res, 403, { success: false, error: 'Forbidden' });
      return true;
    }
    readBoundedJson(req, res, MAX_JSON_BYTES, function (_err, body) {
      var jobId = body && body.jobId ? String(body.jobId) : '';
      if (!jobId) {
        sendJson(res, 400, { success: false, error: 'Missing jobId' });
        return;
      }
      if (state.pendingJob && state.pendingJob.jobId === jobId && body.status !== 'queued') {
        state.pendingJob.claimed = true;
      }
      var prev = state.jobsById[jobId] || { jobId: jobId };
      state.jobsById[jobId] = Object.assign({}, prev, body, { updatedAt: Date.now() });
      sendJson(res, 200, { success: true });
    });
    return true;
  }

  // Phone Poll Live Job Status
  if (req.method === 'GET' && pathname === '/api/companion/job-status') {
    if (!isValidPhoneSession(req)) {
      sendJson(res, 401, { success: false, error: 'Unauthorized phone session' });
      return true;
    }
    pruneExpiredState();
    var targetId = String(query.jobId || '');
    var jobStatus = targetId ? state.jobsById[targetId] || null : null;
    sendJson(res, 200, {
      success: true,
      job: jobStatus,
    });
    return true;
  }

  // TV Acknowledge & Purge Sensitive Payload from RAM
  if (
    req.method === 'POST' &&
    (pathname === '/api/companion/ack' || pathname === '/api/clear')
  ) {
    if (!isAuthorizedTvCaller(req, options)) {
      sendJson(res, 403, { success: false, error: 'Forbidden' });
      return true;
    }
    readBoundedJson(req, res, MAX_JSON_BYTES, function (_err, body) {
      var ackId = body && body.jobId ? String(body.jobId) : '';
      if (!ackId || (state.pendingJob && state.pendingJob.jobId === ackId)) {
        state.pendingJob = null;
      }
      sendJson(res, 200, { success: true });
    });
    return true;
  }

  return false;
}

function createExpressMiddleware(options) {
  return function companionExpressMiddleware(req, res, next) {
    var port = typeof options.getPort === 'function' ? options.getPort() : options.port || 3000;
    var handled = handleHttpRequest(req, res, {
      port: port,
      mountHtmlAtRoot: Boolean(options.mountHtmlAtRoot),
      requireLoopbackForTvEndpoints: Boolean(options.requireLoopbackForTvEndpoints),
    });
    if (!handled) {
      next();
    }
  };
}

module.exports = {
  selectPrimaryLanIpv4: selectPrimaryLanIpv4,
  handleHttpRequest: handleHttpRequest,
  createExpressMiddleware: createExpressMiddleware,
  maskUrlSecrets: maskUrlSecrets,
};
