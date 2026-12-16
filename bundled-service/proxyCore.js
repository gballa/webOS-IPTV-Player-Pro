'use strict';

/**
 * Shared Zero-Dependency Stream Proxy, SSRF Guard, Body Sniffer & JSON Bootstrap Core
 * Compatible with LG webOS 4.0+ (Node.js 6.11+ / 8.12+ through Node 22+).
 */

const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');
const legacyUrl = require('url');

const NativeURL = typeof global !== 'undefined' && global.URL ? global.URL : legacyUrl.URL;

const MAX_MANIFEST_BYTES = 5 * 1024 * 1024; // 5 MB bounded HLS manifest cap
const MAX_BOOTSTRAP_BYTES = 10 * 1024 * 1024; // 10 MB bounded Stage 1 JSON cap
const SNIFF_PEEK_BYTES = 4096; // 4 KB inline format peek
const MAX_SESSIONS = 256;
const SESSION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

const DEFAULT_UA_MAP = {
  tivimate: 'TiviMate/4.7.0 (Linux; Android 11; TV)',
  vlc: 'VLC/3.0.20 LibVLC/3.0.20',
  smarters: 'IPTVSmartersPro/3.1.5 (iPad; iOS 16.5)',
  mag254:
    'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
};

const DEFAULT_TRANSPORT = {
  allowCleartextHttp: true,
  followRedirects: true,
  followSslRedirects: true,
  maxRedirectHops: 6,
  autoConnectionRetries: true,
  allowPermissiveTls: true,
  allowPrivateLanTargets: false,
  redirectHeaderPolicy: 'same_origin_sensitive',
  demuxSniffMode: 'auto_sniff',
  sanitizeSignedUrlSpaces: true,
  offlinePlaceholderPatterns: ['SINJALIMUNGON.ts', 'offline.ts'],
};

const TWO_PART_SUFFIXES = {
  'co.uk': true,
  'org.uk': true,
  'ac.uk': true,
  'com.au': true,
  'net.au': true,
  'com.br': true,
  'co.jp': true,
  'co.kr': true,
  'com.tr': true,
  'com.al': true,
  'net.al': true,
  'org.al': true,
  'com.gr': true,
  'com.pl': true,
  'com.es': true,
  'com.mx': true,
  'co.nz': true,
  'co.in': true,
};

// Bounded LRU maps for compact proxy sessions (`sid`), diagnostics, DNS caches, and portal guide caches
const sessionStore = new Map();
const diagnosticsStore = new Map();
const dnsFallbackCache = new Map();
const resolvedDnsCache = new Map();
const guideCacheStore = new Map();
const MAX_DNS_FALLBACK_CACHE = 512;
const DNS_FALLBACK_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_RESOLVED_DNS_CACHE = 512;
const RESOLVED_DNS_TTL_MS = 3 * 60 * 1000; // 3 minutes
const MAX_GUIDE_CACHE = 16;
const GUIDE_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_GUIDE_PAGE_BYTES = 512 * 1024; // 512 KB bounded HTML page cap

// Shared HTTP/HTTPS Keep-Alive agents eliminate per-segment TCP + TLS handshakes on TV Wi-Fi
const httpKeepAliveAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 16,
  maxFreeSockets: 6,
});
const httpsStrictAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 16,
  maxFreeSockets: 6,
  maxCachedSessions: 32,
  rejectUnauthorized: true,
});
const httpsPermissiveAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 16,
  maxFreeSockets: 6,
  maxCachedSessions: 32,
  rejectUnauthorized: false,
});

function supportsMinTlsVersion() {
  try {
    const parts = String(process.versions && process.versions.node ? process.versions.node : '0.0.0')
      .split('.')
      .map(function (n) {
        return parseInt(n, 10) || 0;
      });
    return parts[0] > 11 || (parts[0] === 11 && parts[1] >= 4);
  } catch (e) {
    return false;
  }
}

const HAS_MIN_TLS_OPTION = supportsMinTlsVersion();

/**
 * Node 6/8+ safe Base64URL encoder (avoids Node 14.18+ 'base64url' encoding name)
 */
function encodeBase64Url(input) {
  const str = typeof input === 'string' ? input : JSON.stringify(input);
  return Buffer.from(str, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Node 6/8+ safe Base64URL decoder
 */
function decodeBase64Url(b64u) {
  if (!b64u || typeof b64u !== 'string') return '';
  let normalized = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const mod = normalized.length % 4;
  if (mod === 2) normalized += '==';
  else if (mod === 3) normalized += '=';
  else if (mod === 1) return '';
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function hashSessionKey(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16);
  const p2 = (h2 >>> 0).toString(16);
  return ('00000000' + p1).slice(-8) + ('0000' + p2).slice(-4);
}

function normalizeHeadersConfig(rawHeaders) {
  if (!rawHeaders || typeof rawHeaders !== 'object') return {};
  const out = {};
  if (typeof rawHeaders.userAgent === 'string' && rawHeaders.userAgent.trim()) {
    out.userAgent = rawHeaders.userAgent.trim();
  }
  if (typeof rawHeaders.referer === 'string' && rawHeaders.referer.trim()) {
    out.referer = rawHeaders.referer.trim();
  }
  if (typeof rawHeaders.origin === 'string' && rawHeaders.origin.trim()) {
    out.origin = rawHeaders.origin.trim();
  }
  if (typeof rawHeaders.cookie === 'string' && rawHeaders.cookie.trim()) {
    out.cookie = rawHeaders.cookie.trim();
  }
  if (typeof rawHeaders.xForwardedFor === 'string' && rawHeaders.xForwardedFor.trim()) {
    out.xForwardedFor = rawHeaders.xForwardedFor.trim();
  }
  if (rawHeaders.customHeaders && typeof rawHeaders.customHeaders === 'object') {
    const custom = {};
    const keys = Object.keys(rawHeaders.customHeaders);
    for (let i = 0; i < keys.length; i++) {
      const k = String(keys[i]).trim();
      const v = rawHeaders.customHeaders[keys[i]];
      if (k && typeof v === 'string' && v.trim() && !/[\r\n]/.test(k) && !/[\r\n]/.test(v)) {
        custom[k] = v.trim();
      }
    }
    if (Object.keys(custom).length > 0) {
      out.customHeaders = custom;
    }
  }
  return out;
}

function normalizeTransportConfig(rawTransport) {
  const src = rawTransport && typeof rawTransport === 'object' ? rawTransport : {};
  const patterns = Array.isArray(src.offlinePlaceholderPatterns)
    ? src.offlinePlaceholderPatterns
        .filter(function (p) {
          return typeof p === 'string' && p.trim().length > 0;
        })
        .map(function (p) {
          return p.trim();
        })
    : DEFAULT_TRANSPORT.offlinePlaceholderPatterns.slice();

  const maxHops =
    typeof src.maxRedirectHops === 'number' && !isNaN(src.maxRedirectHops)
      ? Math.max(0, Math.min(15, Math.floor(src.maxRedirectHops)))
      : DEFAULT_TRANSPORT.maxRedirectHops;

  const policy =
    src.redirectHeaderPolicy === 'preserve_all' ||
    src.redirectHeaderPolicy === 'origin_only' ||
    src.redirectHeaderPolicy === 'same_origin_sensitive'
      ? src.redirectHeaderPolicy
      : DEFAULT_TRANSPORT.redirectHeaderPolicy;

  const sniffMode =
    src.demuxSniffMode === 'force_hls' ||
    src.demuxSniffMode === 'force_mpegts' ||
    src.demuxSniffMode === 'force_dash' ||
    src.demuxSniffMode === 'trust_headers' ||
    src.demuxSniffMode === 'auto_sniff'
      ? src.demuxSniffMode
      : DEFAULT_TRANSPORT.demuxSniffMode;

  return {
    allowCleartextHttp:
      src.allowCleartextHttp !== undefined
        ? Boolean(src.allowCleartextHttp)
        : DEFAULT_TRANSPORT.allowCleartextHttp,
    followRedirects:
      src.followRedirects !== undefined
        ? Boolean(src.followRedirects)
        : DEFAULT_TRANSPORT.followRedirects,
    followSslRedirects:
      src.followSslRedirects !== undefined
        ? Boolean(src.followSslRedirects)
        : DEFAULT_TRANSPORT.followSslRedirects,
    maxRedirectHops: maxHops,
    autoConnectionRetries:
      src.autoConnectionRetries !== undefined
        ? Boolean(src.autoConnectionRetries)
        : DEFAULT_TRANSPORT.autoConnectionRetries,
    allowPermissiveTls:
      src.allowPermissiveTls !== undefined
        ? Boolean(src.allowPermissiveTls)
        : DEFAULT_TRANSPORT.allowPermissiveTls,
    allowPrivateLanTargets:
      src.allowPrivateLanTargets !== undefined
        ? Boolean(src.allowPrivateLanTargets)
        : DEFAULT_TRANSPORT.allowPrivateLanTargets,
    redirectHeaderPolicy: policy,
    demuxSniffMode: sniffMode,
    sanitizeSignedUrlSpaces:
      src.sanitizeSignedUrlSpaces !== undefined
        ? Boolean(src.sanitizeSignedUrlSpaces)
        : DEFAULT_TRANSPORT.sanitizeSignedUrlSpaces,
    offlinePlaceholderPatterns: patterns,
  };
}

function registerSession(payload) {
  const headers = normalizeHeadersConfig(payload && payload.headers);
  const transport = normalizeTransportConfig(payload && payload.transport);
  const originUrl =
    payload && payload.originUrl ? String(payload.originUrl).trim().toLowerCase() : '';
  const canonicalObj = { headers: headers, transport: transport };
  if (originUrl) {
    canonicalObj.originUrl = originUrl;
  }
  const canonical = JSON.stringify(canonicalObj);
  const sid =
    payload && typeof payload.sid === 'string' && /^[a-f0-9]{8,24}$/i.test(payload.sid)
      ? payload.sid.toLowerCase()
      : hashSessionKey(canonical);

  if (sessionStore.has(sid)) {
    sessionStore.delete(sid);
  } else if (sessionStore.size >= MAX_SESSIONS) {
    const oldestKey = sessionStore.keys().next().value;
    if (oldestKey) sessionStore.delete(oldestKey);
  }

  sessionStore.set(sid, {
    sid: sid,
    headers: headers,
    transport: transport,
    originUrl: originUrl,
    originDomain: payload && payload.originDomain ? String(payload.originDomain) : '',
    expiresAt: Date.now() + SESSION_TTL_MS,
  });

  return sid;
}

function getSession(sid) {
  if (!sid || typeof sid !== 'string') return null;
  const key = sid.toLowerCase();
  const entry = sessionStore.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    sessionStore.delete(key);
    return null;
  }
  entry.expiresAt = Date.now() + SESSION_TTL_MS;
  return entry;
}

function recordDiagnostic(key, info) {
  if (!key) return;
  if (diagnosticsStore.has(key)) {
    diagnosticsStore.delete(key);
  } else if (diagnosticsStore.size >= MAX_SESSIONS) {
    const oldest = diagnosticsStore.keys().next().value;
    if (oldest) diagnosticsStore.delete(oldest);
  }
  diagnosticsStore.set(
    key,
    Object.assign(
      {
        timestamp: Date.now(),
      },
      info
    )
  );
}

function getDiagnostic(key) {
  if (!key) return null;
  return diagnosticsStore.get(key) || null;
}

/**
 * Replaces raw ASCII spaces (0x20) in path/query without mutating '+', '=', '/', parameter order,
 * or base64 HMAC signatures (`&signature=...`).
 */
function sanitizeSignedUrlSpaces(rawUrl, enabled) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (enabled === false) return trimmed;
  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]+)([\s\S]*)$/);
  if (!schemeMatch) {
    return trimmed.replace(/ /g, '%20');
  }
  return schemeMatch[1] + schemeMatch[2].replace(/ /g, '%20');
}

/**
 * Parses URL safely across Node 6.11+ through Node 22+, preserving exact raw path+query slice
 * so HMAC signatures with '+' or unescaped '=' never get mutated.
 */
function parseUrlSafe(rawUrlStr, baseStr) {
  let resolvedStr = typeof rawUrlStr === 'string' ? rawUrlStr.trim() : '';
  if (!resolvedStr) return null;

  if (baseStr && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(resolvedStr)) {
    if (NativeURL) {
      try {
        resolvedStr = new NativeURL(resolvedStr, baseStr).toString();
      } catch (e) {
        resolvedStr = legacyUrl.resolve(baseStr, resolvedStr);
      }
    } else {
      resolvedStr = legacyUrl.resolve(baseStr, resolvedStr);
    }
  }

  let protocol = '';
  let hostname = '';
  let host = '';
  let port = '';
  let pathname = '/';

  if (NativeURL) {
    try {
      const u = new NativeURL(resolvedStr);
      protocol = u.protocol;
      hostname = u.hostname;
      host = u.host;
      port = u.port;
      pathname = u.pathname || '/';
    } catch (e) {
      return null;
    }
  } else {
    const p = legacyUrl.parse(resolvedStr);
    if (!p || !p.protocol || !p.hostname) return null;
    protocol = p.protocol;
    hostname = p.hostname;
    host = p.host || p.hostname;
    port = p.port || '';
    pathname = p.pathname || '/';
  }

  // Strip IPv6 brackets for dns/net calls
  const bareHostname = hostname.replace(/^\[|\]$/g, '');

  // Extract exact raw path+query from resolvedStr without re-encoding query parameters
  let rawPathAndQuery = '/';
  const afterScheme = resolvedStr.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]+([^\r\n#]*)/);
  if (afterScheme && afterScheme[1]) {
    rawPathAndQuery = afterScheme[1].replace(/ /g, '%20');
    if (rawPathAndQuery.charAt(0) !== '/') {
      rawPathAndQuery = '/' + rawPathAndQuery;
    }
  }

  const normalizedProtocol = protocol.toLowerCase();
  const hasAsciiHost = /^[\x20-\x7e]+$/.test(resolvedStr.split('/')[2] || '');
  const normalizedHref = hasAsciiHost
    ? resolvedStr
    : normalizedProtocol + '//' + host + rawPathAndQuery;

  return {
    href: normalizedHref,
    protocol: normalizedProtocol,
    hostname: bareHostname,
    host: host,
    port: port,
    pathname: pathname,
    rawPathAndQuery: rawPathAndQuery,
    origin: normalizedProtocol + '//' + host.toLowerCase(),
  };
}

function isPrivateOrLoopbackIpv4(v4Str) {
  if (!net.isIPv4(v4Str)) return true;
  const octets = v4Str.split('.').map(function (n) {
    return parseInt(n, 10);
  });
  const a = octets[0];
  const b = octets[1];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function hextetsToIpv4(hi, lo) {
  return ((hi >> 8) & 0xff) + '.' + (hi & 0xff) + '.' + ((lo >> 8) & 0xff) + '.' + (lo & 0xff);
}

/**
 * Parses any canonical or non-canonical IPv6 literal (including embedded dotted-quad IPv4)
 * into 8 16-bit unsigned integers (0..0xffff), or returns null if malformed.
 */
function parseIpv6Hextets(cleanV6) {
  let str = cleanV6;
  const lastColon = str.lastIndexOf(':');
  if (lastColon !== -1 && str.indexOf('.', lastColon) !== -1) {
    const v4Tail = str.slice(lastColon + 1);
    if (!net.isIPv4(v4Tail)) return null;
    const oct = v4Tail.split('.').map(function (n) {
      return parseInt(n, 10);
    });
    const hiHex = (((oct[0] << 8) | oct[1]) >>> 0).toString(16);
    const loHex = (((oct[2] << 8) | oct[3]) >>> 0).toString(16);
    str = str.slice(0, lastColon + 1) + hiHex + ':' + loHex;
  }

  const dblParts = str.split('::');
  if (dblParts.length > 2) return null;

  const left = dblParts[0] ? dblParts[0].split(':') : [];
  const right = dblParts.length === 2 && dblParts[1] ? dblParts[1].split(':') : [];

  let groups;
  if (dblParts.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = left.concat(Array(missing).fill('0'), right);
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  if (groups.length !== 8) return null;
  const out = [];
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/i.test(groups[i])) return null;
    out.push(parseInt(groups[i], 16));
  }
  return out;
}

/**
 * Checks whether an IPv4 or IPv6 literal belongs to loopback, RFC1918 private LAN,
 * link-local (169.254.0.0/16), CGNAT (100.64.0.0/10), multicast, NAT64/mapped/translated IPv6, or ULA ranges.
 */
function isPrivateOrLoopbackIp(ipStr) {
  if (!ipStr || typeof ipStr !== 'string') return true;
  const clean = ipStr
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .replace(/\.+$/, '');

  if (!clean || clean === 'localhost') {
    return true;
  }

  if (net.isIPv4(clean)) {
    return isPrivateOrLoopbackIpv4(clean);
  }

  if (net.isIPv6(clean)) {
    const h = parseIpv6Hextets(clean);
    if (!h) return true;

    const first5Zero = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
    const first6Zero = first5Zero && h[5] === 0;

    // Unspecified ::/128 or Loopback ::1/128
    if (first6Zero && h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true;
    // IPv4-compatible ::/96 (deprecated RFC4291)
    if (first6Zero) {
      return isPrivateOrLoopbackIpv4(hextetsToIpv4(h[6], h[7]));
    }
    // IPv4-mapped ::ffff:0:0/96
    if (first5Zero && h[5] === 0xffff) {
      return isPrivateOrLoopbackIpv4(hextetsToIpv4(h[6], h[7]));
    }
    // IPv4-translated ::ffff:0:0:0/96 (RFC2765 SIIT)
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
      return isPrivateOrLoopbackIpv4(hextetsToIpv4(h[6], h[7]));
    }
    // NAT64 Well-Known Prefix 64:ff9b::/96 (RFC6052) & Local-Use NAT64 64:ff9b:1::/48 (RFC8215)
    if (h[0] === 0x0064 && h[1] === 0xff9b) {
      if (h[2] === 0x0001) return true;
      if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
        return isPrivateOrLoopbackIpv4(hextetsToIpv4(h[6], h[7]));
      }
    }
    // 6to4 2002::/16 (embeds IPv4 in h[1], h[2])
    if (h[0] === 0x2002) {
      return isPrivateOrLoopbackIpv4(hextetsToIpv4(h[1], h[2]));
    }
    // Teredo 2001:0000::/32 (obfuscated client IPv4 in ~h[6], ~h[7])
    if (h[0] === 0x2001 && h[1] === 0x0000) {
      return isPrivateOrLoopbackIpv4(hextetsToIpv4(h[6] ^ 0xffff, h[7] ^ 0xffff));
    }
    // Documentation 2001:db8::/32 & Discard-Only 100::/64
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true;
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
    // Link-Local fe80::/10 & Site-Local fec0::/10
    if ((h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0) return true;
    // Unique Local fc00::/7 (fc00..fdff)
    if ((h[0] & 0xfe00) === 0xfc00) return true;
    // Multicast ff00::/8
    if ((h[0] & 0xff00) === 0xff00) return true;

    return false;
  }

  return false;
}

function isLocalHostname(hostname) {
  if (!hostname) return true;
  const h = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (
    !h ||
    h === 'localhost' ||
    h === 'localhost.localdomain' ||
    h.slice(-10) === '.localhost' ||
    h.slice(-6) === '.local' ||
    h.slice(-9) === '.internal'
  ) {
    return true;
  }
  return false;
}

function getRegistrableDomain(hostname) {
  if (!hostname) return '';
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(clean)) return clean;
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  const lastTwo = parts.slice(-2).join('.');
  if (TWO_PART_SUFFIXES[lastTwo] && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

function scopeHeadersForTarget(headersCfg, initialUrlObj, currentUrlObj, policy) {
  if (!headersCfg) return {};
  const effPolicy = policy || 'same_origin_sensitive';
  if (effPolicy === 'preserve_all') {
    return headersCfg;
  }

  if (effPolicy === 'origin_only') {
    if (initialUrlObj && currentUrlObj && initialUrlObj.origin === currentUrlObj.origin) {
      return headersCfg;
    }
    return headersCfg.userAgent ? { userAgent: headersCfg.userAgent } : {};
  }

  // Default: 'same_origin_sensitive' -> keep UA, Referer, Origin; keep Cookie/XFF/Auth only on same registrable domain
  const sameDomain =
    initialUrlObj &&
    currentUrlObj &&
    getRegistrableDomain(initialUrlObj.hostname) === getRegistrableDomain(currentUrlObj.hostname);

  if (sameDomain) {
    return headersCfg;
  }

  const scoped = {};
  if (headersCfg.userAgent) scoped.userAgent = headersCfg.userAgent;
  if (headersCfg.referer) scoped.referer = headersCfg.referer;
  if (headersCfg.origin) scoped.origin = headersCfg.origin;
  if (headersCfg.customHeaders) {
    const safeCustom = {};
    const keys = Object.keys(headersCfg.customHeaders);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const lower = k.toLowerCase();
      if (lower !== 'cookie' && lower !== 'authorization' && lower !== 'x-forwarded-for') {
        safeCustom[k] = headersCfg.customHeaders[k];
      }
    }
    if (Object.keys(safeCustom).length > 0) scoped.customHeaders = safeCustom;
  }
  return scoped;
}

function isUnspecifiedSinkholeIp(ipStr) {
  if (!ipStr || typeof ipStr !== 'string') return false;
  const clean = ipStr.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    clean === '0.0.0.0' ||
    clean === '::' ||
    clean === '0:0:0:0:0:0:0:0' ||
    clean === '::ffff:0.0.0.0' ||
    clean === '::ffff:0:0'
  );
}

function cachePublicDnsIp(hostname, ip, ttlSec) {
  const key = hostname.toLowerCase();
  if (dnsFallbackCache.has(key)) {
    dnsFallbackCache.delete(key);
  } else if (dnsFallbackCache.size >= MAX_DNS_FALLBACK_CACHE) {
    const oldest = dnsFallbackCache.keys().next().value;
    if (oldest) dnsFallbackCache.delete(oldest);
  }
  const ttlMs = Math.max(60000, Math.min(DNS_FALLBACK_TTL_MS, (ttlSec || 300) * 1000));
  dnsFallbackCache.set(key, {
    ip: ip,
    expiresAt: Date.now() + ttlMs,
  });
}

function getCachedPublicDnsIp(hostname) {
  const key = hostname.toLowerCase();
  const hit = dnsFallbackCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    dnsFallbackCache.delete(key);
    return null;
  }
  return hit.ip;
}

function queryDirectHttpsDohSingle(targetIp, servername, pathStr, callback) {
  let done = false;
  function finish(err, ips, ttl) {
    if (done) return;
    done = true;
    callback(err, ips, ttl);
  }

  const req = https.request(
    {
      hostname: targetIp,
      port: 443,
      path: pathStr,
      method: 'GET',
      servername: servername,
      headers: {
        Host: servername,
        Accept: 'application/dns-json',
        'User-Agent': 'webOS-IPTV-Player-Pro/1.0',
      },
    },
    function (res) {
      if ((res.statusCode || 500) < 200 || (res.statusCode || 500) >= 300) {
        res.resume();
        finish(new Error('DoH HTTP ' + res.statusCode));
        return;
      }
      readBoundedBufferStream(
        res,
        res.headers['content-encoding'],
        64 * 1024,
        function () {
          try {
            req.abort();
          } catch (e) {}
        },
        function (readErr, buf) {
          if (readErr) {
            finish(readErr);
            return;
          }
          try {
            const json = JSON.parse(buf.toString('utf8'));
            const answers = Array.isArray(json && json.Answer) ? json.Answer : [];
            const ipv4s = [];
            let minTtl = 300;
            for (let i = 0; i < answers.length; i++) {
              const ans = answers[i];
              if (ans && ans.type === 1 && typeof ans.data === 'string' && net.isIPv4(ans.data.trim())) {
                ipv4s.push(ans.data.trim());
                if (typeof ans.TTL === 'number' && ans.TTL > 0 && ans.TTL < minTtl) {
                  minTtl = ans.TTL;
                }
              }
            }
            if (ipv4s.length === 0) {
              finish(new Error('No A records in DoH response'));
              return;
            }
            finish(null, ipv4s, minTtl);
          } catch (parseErr) {
            finish(parseErr);
          }
        }
      );
    }
  );

  req.setTimeout(2500, function () {
    req.abort();
    finish(new Error('DoH timeout'));
  });
  req.on('error', function (err) {
    finish(err);
  });
  req.end();
}

function resolveViaPublicDnsFallback(hostname, allowPrivateLan, callback) {
  if (/\.(?:invalid|test|example)$/i.test(hostname)) {
    callback(new Error('Reserved test TLD'));
    return;
  }

  const cachedIp = getCachedPublicDnsIp(hostname);
  if (cachedIp && (allowPrivateLan || !isPrivateOrLoopbackIp(cachedIp))) {
    callback(null, cachedIp);
    return;
  }

  function validateCandidateIps(ips, ttl, nextFallback) {
    if (!Array.isArray(ips) || ips.length === 0) {
      nextFallback();
      return;
    }
    const validPublic = [];
    for (let i = 0; i < ips.length; i++) {
      const ip = ips[i];
      if (isUnspecifiedSinkholeIp(ip)) continue;
      if (!allowPrivateLan && isPrivateOrLoopbackIp(ip)) {
        callback({
          code: 'SSRF_BLOCKED',
          statusCode: 403,
          message: 'Blocked DNS-resolved private IP (' + ip + ') for ' + hostname,
        });
        return;
      }
      validPublic.push(ip);
    }
    if (validPublic.length > 0) {
      cachePublicDnsIp(hostname, validPublic[0], ttl || 300);
      callback(null, validPublic[0]);
      return;
    }
    nextFallback();
  }

  function tryDohChain() {
    const encHost = encodeURIComponent(hostname);
    queryDirectHttpsDohSingle(
      '1.1.1.1',
      'cloudflare-dns.com',
      '/dns-query?name=' + encHost + '&type=A',
      function (_cfErr, cfIps, cfTtl) {
        validateCandidateIps(cfIps, cfTtl, function () {
          queryDirectHttpsDohSingle(
            '8.8.8.8',
            'dns.google',
            '/resolve?name=' + encHost + '&type=A',
            function (_gErr, gIps, gTtl) {
              validateCandidateIps(gIps, gTtl, function () {
                callback(new Error('Public DNS & DoH fallback exhausted'));
              });
            }
          );
        });
      }
    );
  }

  if (typeof dns.Resolver === 'function') {
    try {
      const pubResolver = new dns.Resolver();
      pubResolver.setServers(['1.1.1.1', '8.8.8.8']);
      let udpDone = false;
      const udpTimer = setTimeout(function () {
        if (!udpDone) {
          udpDone = true;
          tryDohChain();
        }
      }, 1800);
      pubResolver.resolve4(hostname, function (uErr, uAddrs) {
        if (udpDone) return;
        udpDone = true;
        clearTimeout(udpTimer);
        if (uErr || !Array.isArray(uAddrs) || uAddrs.length === 0) {
          tryDohChain();
          return;
        }
        validateCandidateIps(uAddrs, 300, tryDohChain);
      });
      return;
    } catch (e) {
      // Fall through to HTTPS DoH
    }
  }

  tryDohChain();
}

function getCachedResolvedDns(hostname, allowPrivateLan) {
  const key = (allowPrivateLan ? '1:' : '0:') + hostname.toLowerCase();
  const hit = resolvedDnsCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    resolvedDnsCache.delete(key);
    return null;
  }
  return hit;
}

function setCachedResolvedDns(hostname, allowPrivateLan, primaryIp, altIps) {
  const key = (allowPrivateLan ? '1:' : '0:') + hostname.toLowerCase();
  if (resolvedDnsCache.has(key)) {
    resolvedDnsCache.delete(key);
  } else if (resolvedDnsCache.size >= MAX_RESOLVED_DNS_CACHE) {
    const oldest = resolvedDnsCache.keys().next().value;
    if (oldest) resolvedDnsCache.delete(oldest);
  }
  resolvedDnsCache.set(key, {
    primaryIp: primaryIp,
    altIps: Array.isArray(altIps) ? altIps : [],
    expiresAt: Date.now() + RESOLVED_DNS_TTL_MS,
  });
}

/**
 * Resolves hostname and enforces SSRF IP validation on all resolved addresses.
 * Uses a fast SSRF-validated LRU DNS cache to eliminate per-segment DNS latency.
 * Automatically recovers from DNS sinkholes (`0.0.0.0`) or filtered resolvers via Cloudflare/Google DNS & DoH
 * unless `disablePublicDnsFallback` is explicitly set.
 */
function resolveAndValidateTarget(hostname, allowPrivateLan, callback, disablePublicDnsFallback) {
  if (!allowPrivateLan && isLocalHostname(hostname)) {
    callback({
      code: 'SSRF_BLOCKED',
      statusCode: 403,
      message: 'Blocked local hostname target by SSRF guard: ' + hostname,
    });
    return;
  }

  if (net.isIP(hostname)) {
    if (!allowPrivateLan && isPrivateOrLoopbackIp(hostname)) {
      callback({
        code: 'SSRF_BLOCKED',
        statusCode: 403,
        message: 'Blocked private or loopback IP target by SSRF guard: ' + hostname,
      });
      return;
    }
    callback(null, hostname);
    return;
  }

  const cachedResolution = getCachedResolvedDns(hostname, allowPrivateLan);
  if (cachedResolution) {
    callback(null, cachedResolution.primaryIp, cachedResolution.altIps);
    return;
  }

  let sinkholed = false;

  function failOrTryPublicFallback() {
    if (disablePublicDnsFallback) {
      callback({
        code: sinkholed ? 'DNS_SINKHOLED' : 'DNS_FAILED',
        statusCode: 502,
        message: sinkholed
          ? 'Domain blocked by DNS filter (0.0.0.0): ' + hostname
          : 'Unable to resolve upstream host: ' + hostname,
      });
      return;
    }

    resolveViaPublicDnsFallback(hostname, allowPrivateLan, function (fbErr, resolvedIp) {
      if (!fbErr && resolvedIp) {
        setCachedResolvedDns(hostname, allowPrivateLan, resolvedIp, []);
        callback(null, resolvedIp);
        return;
      }
      if (fbErr && fbErr.code === 'SSRF_BLOCKED') {
        callback(fbErr);
        return;
      }
      callback({
        code: sinkholed ? 'DNS_SINKHOLED' : 'DNS_FAILED',
        statusCode: 502,
        message: sinkholed
          ? 'Domain blocked by DNS filter (0.0.0.0): ' + hostname
          : 'Unable to resolve upstream host: ' + hostname,
      });
    });
  }

  dns.resolve4(hostname, function (err, addresses) {
    if (!err && Array.isArray(addresses) && addresses.length > 0) {
      const nonSinkhole = [];
      for (let i = 0; i < addresses.length; i++) {
        if (isUnspecifiedSinkholeIp(addresses[i])) {
          sinkholed = true;
          continue;
        }
        if (!allowPrivateLan && isPrivateOrLoopbackIp(addresses[i])) {
          callback({
            code: 'SSRF_BLOCKED',
            statusCode: 403,
            message: 'Blocked DNS-resolved private IP (' + addresses[i] + ') for ' + hostname,
          });
          return;
        }
        nonSinkhole.push(addresses[i]);
      }
      if (nonSinkhole.length > 0) {
        const primary = nonSinkhole[0];
        const alts = nonSinkhole.slice(1);
        setCachedResolvedDns(hostname, allowPrivateLan, primary, alts);
        callback(null, primary, alts);
        return;
      }
      failOrTryPublicFallback();
      return;
    }

    // Fallback to OS dns.lookup (covers IPv6 or /etc/hosts)
    dns.lookup(hostname, { all: true }, function (lookupErr, records) {
      if (lookupErr || !Array.isArray(records) || records.length === 0) {
        failOrTryPublicFallback();
        return;
      }

      const validRecords = [];
      for (let j = 0; j < records.length; j++) {
        const addr = records[j] && records[j].address ? records[j].address : String(records[j]);
        if (isUnspecifiedSinkholeIp(addr)) {
          sinkholed = true;
          continue;
        }
        if (!allowPrivateLan && isPrivateOrLoopbackIp(addr)) {
          callback({
            code: 'SSRF_BLOCKED',
            statusCode: 403,
            message: 'Blocked looked-up private IP (' + addr + ') for ' + hostname,
          });
          return;
        }
        validRecords.push(records[j]);
      }

      if (validRecords.length === 0) {
        failOrTryPublicFallback();
        return;
      }

      const preferred =
        validRecords.find(function (r) {
          return r && r.family === 4;
        }) || validRecords[0];
      const primaryAddr = preferred.address || String(preferred);
      const altAddrs = validRecords
        .map(function (r) {
          return r && r.address ? r.address : String(r);
        })
        .filter(function (addr) {
          return addr && addr !== primaryAddr;
        });
      setCachedResolvedDns(hostname, allowPrivateLan, primaryAddr, altAddrs);
      callback(null, primaryAddr, altAddrs);
    });
  });
}

function matchOfflinePattern(targetStr, patterns) {
  if (!targetStr || !Array.isArray(patterns) || patterns.length === 0) return null;
  const lower = targetStr.toLowerCase();
  for (let i = 0; i < patterns.length; i++) {
    const pat = String(patterns[i] || '').trim();
    if (pat && lower.indexOf(pat.toLowerCase()) !== -1) {
      return pat;
    }
  }
  return null;
}

/**
 * Bounded streaming body collector supporting gzip / deflate / raw streams without one-shot OOM.
 * Returns raw Buffer so non-#EXTM3U binary payloads are never corrupted by premature UTF-8 decoding,
 * binds error listeners on both source and zlib streams, and aborts upstream sockets on overflow.
 */
function readBoundedBufferStream(resStream, contentEncoding, maxBytes, onAbortUpstream, callback) {
  let settled = false;
  function finish(err, buf) {
    if (settled) return;
    settled = true;
    callback(err, buf);
  }

  const enc = String(contentEncoding || '').toLowerCase();
  let stream = resStream;
  if (enc.indexOf('gzip') !== -1) {
    const gunzip = zlib.createGunzip();
    resStream.on('error', function (srcErr) {
      try {
        if (typeof gunzip.destroy === 'function') gunzip.destroy();
      } catch (e) {}
      finish(srcErr);
    });
    resStream.pipe(gunzip);
    stream = gunzip;
  } else if (enc.indexOf('deflate') !== -1) {
    const inflate = zlib.createInflate();
    resStream.on('error', function (srcErr) {
      try {
        if (typeof inflate.destroy === 'function') inflate.destroy();
      } catch (e) {}
      finish(srcErr);
    });
    resStream.pipe(inflate);
    stream = inflate;
  }

  const chunks = [];
  let totalBytes = 0;

  stream.on('data', function (chunk) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      try {
        if (typeof onAbortUpstream === 'function') onAbortUpstream();
        if (typeof stream.destroy === 'function') stream.destroy();
        if (typeof resStream.destroy === 'function') resStream.destroy();
      } catch (e) {}
      finish(new Error('Upstream payload exceeded maximum bounded limit (' + maxBytes + ' bytes)'));
      return;
    }
    chunks.push(buf);
  });

  stream.on('end', function () {
    finish(null, Buffer.concat(chunks));
  });

  stream.on('error', function (err) {
    finish(err);
  });
}

function sniffInitialBuffer(buf, contentTypeHeader, pathname, sniffMode) {
  if (sniffMode === 'force_hls') return 'hls';
  if (sniffMode === 'force_mpegts') return 'mpegts';
  if (sniffMode === 'force_dash') return 'dash';

  const cType = String(contentTypeHeader || '').toLowerCase();
  const lowerPath = String(pathname || '').toLowerCase();

  if (sniffMode !== 'trust_headers' && buf && buf.length > 0) {
    // Strip optional UTF-8 BOM (EF BB BF) and leading whitespace
    let startIdx = 0;
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      startIdx = 3;
    }
    while (
      startIdx < buf.length &&
      (buf[startIdx] === 0x20 || buf[startIdx] === 0x09 || buf[startIdx] === 0x0d || buf[startIdx] === 0x0a)
    ) {
      startIdx++;
    }

    const headText = buf.slice(startIdx, Math.min(buf.length, startIdx + 512)).toString('utf8');
    if (headText.indexOf('#EXTM3U') === 0) {
      return 'hls';
    }
    if (
      headText.indexOf('<MPD') === 0 ||
      (headText.indexOf('<?xml') === 0 && headText.indexOf('<MPD') !== -1)
    ) {
      return 'dash';
    }
    // MPEG-TS 188-byte packet sync byte 0x47 ('G')
    if (
      buf[0] === 0x47 &&
      (buf.length < 189 || (buf[188] === 0x47 && (buf.length < 377 || buf[376] === 0x47)))
    ) {
      return 'mpegts';
    }
    // Audio container magic bytes: ID3v2 ('ID3'), Ogg ('OggS'), FLAC ('fLaC')
    if (
      headText.indexOf('ID3') === 0 ||
      headText.indexOf('OggS') === 0 ||
      headText.indexOf('fLaC') === 0
    ) {
      return 'audio';
    }
    const lowerHead = headText.slice(0, 128).toLowerCase();
    if (lowerHead.indexOf('<!doctype html') === 0 || lowerHead.indexOf('<html') === 0) {
      return 'html';
    }
  }

  if (
    lowerPath.indexOf('.m3u8') !== -1 ||
    cType.indexOf('mpegurl') !== -1 ||
    cType.indexOf('x-mpegurl') !== -1
  ) {
    return 'hls';
  }
  if (lowerPath.indexOf('.mpd') !== -1 || cType.indexOf('dash+xml') !== -1) {
    return 'dash';
  }
  if (
    lowerPath.indexOf('.ts') === lowerPath.length - 3 ||
    cType.indexOf('video/mp2t') !== -1 ||
    cType.indexOf('video/mpeg') !== -1
  ) {
    return 'mpegts';
  }
  if (
    (cType.indexOf('audio/') === 0 && cType.indexOf('mpegurl') === -1) ||
    cType.indexOf('application/ogg') === 0 ||
    /\.(?:mp3|aac|ogg|opus|flac|m4a)$/.test(lowerPath)
  ) {
    return 'audio';
  }
  if (cType.indexOf('text/html') === 0 && (!buf || buf.length === 0)) {
    return 'html';
  }
  return 'passthrough';
}

function inspectHlsOfflineStatus(manifestText, patterns) {
  if (!manifestText) return null;
  const effPatterns = Array.isArray(patterns) ? patterns : [];
  const lines = manifestText.split(/\r?\n/);
  let mediaEntryCount = 0;
  let offlineMatchCount = 0;
  let firstMatchedPattern = null;
  let hasHlsDirectiveTag = false;
  let hasTagUriAttr = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.charAt(0) === '#') {
      if (
        trimmed.indexOf('#EXT-X-STREAM-INF') === 0 ||
        trimmed.indexOf('#EXT-X-TARGETDURATION') === 0 ||
        trimmed.indexOf('#EXTINF:') === 0
      ) {
        hasHlsDirectiveTag = true;
      }
      if (trimmed.indexOf('URI="') !== -1) {
        hasTagUriAttr = true;
      }
      continue;
    }
    mediaEntryCount++;
    if (effPatterns.length > 0) {
      const matched = matchOfflinePattern(trimmed, effPatterns);
      if (matched) {
        offlineMatchCount++;
        if (!firstMatchedPattern) firstMatchedPattern = matched;
      }
    }
  }

  if (mediaEntryCount > 0 && offlineMatchCount === mediaEntryCount) {
    return firstMatchedPattern;
  }
  if (mediaEntryCount === 0 && hasHlsDirectiveTag && !hasTagUriAttr) {
    return 'empty_manifest';
  }
  return null;
}

/**
 * Detects ExoPlayer / Android IPTV single-entry `#EXTINF:0,` or `#EXTINF:-1,` redirect wrappers
 * that encapsulate either a child `.m3u8` playlist or a continuous live MPEG-TS stream (`/mpegts?token=...`)
 * inside a synthetic 1-item `#EXTM3U` + `#EXT-X-ENDLIST` wrapper.
 */
function extractSingleWrapperTarget(manifestText, baseUrlStr) {
  if (!manifestText) return null;
  if (
    manifestText.indexOf('#EXT-X-STREAM-INF') !== -1 ||
    manifestText.indexOf('#EXT-X-MEDIA:') !== -1 ||
    manifestText.indexOf('#EXT-X-KEY:') !== -1 ||
    manifestText.indexOf('#EXT-X-MAP:') !== -1
  ) {
    return null;
  }

  const lines = manifestText.split(/\r?\n/);
  const mediaUris = [];
  let hasZeroOrNegativeExtinf = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.charAt(0) === '#') {
      if (/^#EXTINF:\s*(?:0(?:\.0*)?|-1)(?=[,\s]|$)/i.test(trimmed)) {
        hasZeroOrNegativeExtinf = true;
      }
      continue;
    }
    mediaUris.push(trimmed);
    if (mediaUris.length > 1) return null;
  }

  if (mediaUris.length !== 1) return null;
  const rawUri = sanitizeSignedUrlSpaces(mediaUris[0], true);
  const parsed = parseUrlSafe(rawUri, baseUrlStr);
  if (!parsed) return null;

  const hasHlsTargetDuration =
    manifestText.indexOf('#EXT-X-TARGETDURATION') !== -1 ||
    manifestText.indexOf('#EXT-X-MEDIA-SEQUENCE') !== -1;
  const lowerPath = parsed.pathname.toLowerCase();
  const isNestedM3u = lowerPath.slice(-5) === '.m3u8' || lowerPath.slice(-4) === '.m3u';
  const isDiscreteMediaSegment = /\.(?:ts|m4s|mp4|aac|cmfv|mp3)$/i.test(lowerPath);

  if (isNestedM3u || (hasZeroOrNegativeExtinf && (!isDiscreteMediaSegment || !hasHlsTargetDuration))) {
    return parsed;
  }
  return null;
}

function isLikelyPlaylistUri(uriStr, prevTagOrContext) {
  const isVariant =
    prevTagOrContext === 'variant' ||
    (typeof prevTagOrContext === 'string' && prevTagOrContext.indexOf('#EXT-X-STREAM-INF') === 0);
  if (isVariant) {
    return true;
  }

  const isSegment =
    prevTagOrContext === 'segment' ||
    (typeof prevTagOrContext === 'string' && prevTagOrContext.indexOf('#EXTINF:') === 0);

  const rawStr = String(uriStr || '');
  const qIdx = rawStr.indexOf('?');
  const clean = (qIdx === -1 ? rawStr : rawStr.slice(0, qIdx)).toLowerCase();
  const queryPart = qIdx === -1 ? '' : rawStr.slice(qIdx + 1).toLowerCase();

  if (clean.slice(-5) === '.m3u8' || clean.slice(-4) === '.m3u') {
    return true;
  }
  // Under `#EXTINF:` (even when `#EXT-X-PROGRAM-DATE-TIME` / `#EXT-X-BYTERANGE` intervene!),
  // `.php` or `.js` endpoints are dynamic media segments (`hls.php?id=23&file=seg_01.ts`), so keep `/seg.ts`.
  if (isSegment || /\.(?:ts|m4s|aac|mp4)(?:&|$)/.test(queryPart)) {
    return false;
  }
  if (clean.slice(-3) === '.js' || clean.slice(-4) === '.php') {
    return true;
  }
  return false;
}

function rewriteHlsManifest(manifestText, baseUrlStr, proxyOriginPrefix, queryPrefix) {
  const lines = manifestText.split(/\r?\n/);
  const out = [];
  let pendingUriRole = ''; // 'variant' | 'segment' | ''

  const playlistProxyPrefix = proxyOriginPrefix + '/api/dns/proxy/stream.m3u8?' + queryPrefix + 'url=';
  const segmentProxyPrefix = proxyOriginPrefix + '/api/dns/proxy/seg.ts?' + queryPrefix + 'url=';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.charAt(0) === '#') {
      if (trimmed.indexOf('#EXT-X-STREAM-INF') === 0) {
        pendingUriRole = 'variant';
      } else if (trimmed.indexOf('#EXTINF:') === 0) {
        pendingUriRole = 'segment';
      }
      if (trimmed.indexOf('URI="') !== -1) {
        const isMediaPlaylistTag =
          trimmed.indexOf('#EXT-X-MEDIA') === 0 || trimmed.indexOf('#EXT-X-I-FRAME-STREAM-INF') === 0;
        const attrPrefix = isMediaPlaylistTag ? playlistProxyPrefix : segmentProxyPrefix;
        const replaced = line.replace(/URI="([^"]+)"/g, function (_match, uriVal) {
          const sanitizedUri = sanitizeSignedUrlSpaces(uriVal, true);
          const parsedChild = parseUrlSafe(sanitizedUri, baseUrlStr);
          if (!parsedChild) return _match;
          return 'URI="' + attrPrefix + encodeURIComponent(parsedChild.href) + '"';
        });
        out.push(replaced);
      } else {
        out.push(line);
      }
      continue;
    }

    const sanitizedLine = sanitizeSignedUrlSpaces(trimmed, true);
    const parsedTarget = parseUrlSafe(sanitizedLine, baseUrlStr);
    if (!parsedTarget) {
      out.push(line);
      pendingUriRole = '';
      continue;
    }

    const prefix = isLikelyPlaylistUri(parsedTarget.rawPathAndQuery || parsedTarget.pathname, pendingUriRole)
      ? playlistProxyPrefix
      : segmentProxyPrefix;
    out.push(prefix + encodeURIComponent(parsedTarget.href));
    pendingUriRole = '';
  }

  return out.join('\n');
}

function buildUpstreamRequestHeaders(incomingReqHeaders, effectiveHeadersCfg, targetUrlObj, defaultUa, forceIdentityEncoding) {
  const out = {
    Host: targetUrlObj.host,
    'User-Agent': (effectiveHeadersCfg && effectiveHeadersCfg.userAgent) || defaultUa,
    Accept: (incomingReqHeaders && incomingReqHeaders['accept']) || '*/*',
    Connection: 'keep-alive',
  };

  if (forceIdentityEncoding) {
    out['Accept-Encoding'] = 'identity';
  }
  if (incomingReqHeaders && incomingReqHeaders['range']) {
    out['Range'] = incomingReqHeaders['range'];
  }
  if (effectiveHeadersCfg) {
    if (effectiveHeadersCfg.referer) out['Referer'] = effectiveHeadersCfg.referer;
    if (effectiveHeadersCfg.origin) out['Origin'] = effectiveHeadersCfg.origin;
    if (effectiveHeadersCfg.cookie) out['Cookie'] = effectiveHeadersCfg.cookie;
    if (effectiveHeadersCfg.xForwardedFor) out['X-Forwarded-For'] = effectiveHeadersCfg.xForwardedFor;
    if (effectiveHeadersCfg.customHeaders) {
      const keys = Object.keys(effectiveHeadersCfg.customHeaders);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (k.toLowerCase() !== 'host') {
          out[k] = effectiveHeadersCfg.customHeaders[k];
        }
      }
    }
  }
  return out;
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Accept');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'X-Sniffed-Format, X-Stream-Offline, X-Offline-Pattern, X-Proxy-Sid, Content-Length, Content-Range, Accept-Ranges'
  );
}

function sendJson(res, statusCode, obj, extraHeaders) {
  if (res.headersSent) return;
  setCorsHeaders(res);
  const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extraHeaders || {});
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    res.setHeader(keys[i], headers[keys[i]]);
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(obj));
}

function readJsonRequestBody(req, maxBytes, callback) {
  if (
    req.body &&
    typeof req.body === 'object' &&
    (req._body || req.readableEnded || req.complete || Object.keys(req.body).length > 0)
  ) {
    callback(null, req.body);
    return;
  }
  const chunks = [];
  let total = 0;
  let failed = false;

  req.on('data', function (chunk) {
    if (failed) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      failed = true;
      callback(new Error('Request JSON body too large'));
      return;
    }
    chunks.push(buf);
  });

  req.on('end', function () {
    if (failed) return;
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) {
      callback(null, {});
      return;
    }
    try {
      callback(null, JSON.parse(raw));
    } catch (err) {
      callback(new Error('Invalid JSON request body'));
    }
  });

  req.on('error', function (err) {
    if (!failed) {
      failed = true;
      callback(err);
    }
  });
}

/**
 * Resolves proxy context from query parameters (`sid`, `ctx`, legacy `ua`).
 */
function resolveProxyContextFromQuery(queryParams, reqHeaders) {
  const sidParam = queryParams.sid || '';
  const ctxParam = queryParams.ctx || '';
  const uaParam = queryParams.ua || 'tivimate';

  let decodedCtx = null;
  if (ctxParam) {
    try {
      const jsonStr = decodeBase64Url(ctxParam);
      if (jsonStr) decodedCtx = JSON.parse(jsonStr);
    } catch (e) {
      decodedCtx = null;
    }
  }

  let ctxOriginUrl =
    decodedCtx && decodedCtx.originUrl ? String(decodedCtx.originUrl).trim().toLowerCase() : '';
  if (!ctxOriginUrl && decodedCtx && queryParams.url) {
    const parsedInitial = parseUrlSafe(sanitizeSignedUrlSpaces(queryParams.url, true));
    if (parsedInitial) ctxOriginUrl = parsedInitial.origin;
  }

  let session = sidParam ? getSession(sidParam) : null;
  if (
    decodedCtx &&
    (!session || (ctxOriginUrl && session.originUrl && session.originUrl !== ctxOriginUrl))
  ) {
    const useExplicitSid = !session && sidParam ? sidParam : undefined;
    const newSid = registerSession({
      sid: useExplicitSid,
      headers: decodedCtx.headers,
      transport: decodedCtx.transport,
      originUrl: ctxOriginUrl,
      originDomain: decodedCtx.originDomain,
    });
    session = getSession(newSid);
  }

  const headersCfg = session
    ? session.headers
    : decodedCtx
    ? normalizeHeadersConfig(decodedCtx.headers)
    : {};
  const transportCfg = session
    ? session.transport
    : decodedCtx
    ? normalizeTransportConfig(decodedCtx.transport)
    : normalizeTransportConfig(null);

  const defaultUa =
    DEFAULT_UA_MAP[uaParam] ||
    (uaParam && uaParam !== 'default' ? uaParam : (reqHeaders && reqHeaders['user-agent']) || DEFAULT_UA_MAP.tivimate);

  return {
    sid: session ? session.sid : '',
    originUrl: (session && session.originUrl) || (decodedCtx && decodedCtx.originUrl) || '',
    originDomain: (session && session.originDomain) || (decodedCtx && decodedCtx.originDomain) || '',
    uaParam: uaParam,
    defaultUa: defaultUa,
    headers: headersCfg,
    transport: transportCfg,
  };
}

/**
 * Core HTTP/HTTPS Stream & Manifest Proxy Handler (`GET /api/dns/proxy` & `/api/dns/proxy/:virtualFile`)
 */
function handleStreamProxyRequest(req, res, options) {
  if (req && req.socket && typeof req.socket.setNoDelay === 'function') {
    req.socket.setNoDelay(true);
  }
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const queryParams = (options && options.query) || {};
  const rawTargetUrl = queryParams.url || '';
  if (!rawTargetUrl) {
    sendJson(res, 400, { error: 'Missing url parameter' });
    return;
  }

  const ctx = resolveProxyContextFromQuery(queryParams, req.headers || {});
  const transport = ctx.transport;
  const sanitizedInitialStr = sanitizeSignedUrlSpaces(rawTargetUrl, transport.sanitizeSignedUrlSpaces);
  const initialUrlObj = parseUrlSafe(sanitizedInitialStr);

  if (!initialUrlObj || (initialUrlObj.protocol !== 'http:' && initialUrlObj.protocol !== 'https:')) {
    sendJson(res, 400, { error: 'Unsupported or invalid upstream URL protocol' });
    return;
  }

  if (initialUrlObj.protocol === 'http:' && !transport.allowCleartextHttp) {
    recordDiagnostic(ctx.sid || rawTargetUrl, {
      status: 403,
      offline: false,
      error: 'Cleartext HTTP blocked by transport configuration',
    });
    sendJson(res, 403, { error: 'Cleartext HTTP streams are disabled in proxy settings' });
    return;
  }

  // Immediate URL-level offline placeholder check
  const directOfflineMatch = matchOfflinePattern(initialUrlObj.pathname, transport.offlinePlaceholderPatterns);
  if (directOfflineMatch) {
    const diag = {
      status: 503,
      offline: true,
      matchedPattern: directOfflineMatch,
      sniffedFormat: 'offline',
      finalUrl: initialUrlObj.href,
    };
    if (ctx.sid) recordDiagnostic(ctx.sid, diag);
    recordDiagnostic(rawTargetUrl, diag);
    sendJson(
      res,
      503,
      {
        error: 'Channel signal offline',
        offline: true,
        matchedPattern: directOfflineMatch,
      },
      {
        'X-Stream-Offline': 'true',
        'X-Offline-Pattern': directOfflineMatch,
      }
    );
    return;
  }

  // Ensure a compact `sid` exists whenever custom headers or non-default transport options are active
  let activeSid = ctx.sid;
  if (!activeSid && Object.keys(ctx.headers).length > 0) {
    activeSid = registerSession({
      headers: ctx.headers,
      transport: transport,
      originUrl: initialUrlObj.origin,
      originDomain: initialUrlObj.hostname,
    });
  } else if (activeSid) {
    const existingSess = getSession(activeSid);
    if (existingSess && !existingSess.originUrl) {
      existingSess.originUrl = initialUrlObj.origin;
      existingSess.originDomain = initialUrlObj.hostname;
    }
  }

  // Anchor `same_origin_sensitive` cookie/auth scoping to the session's original portal/manifest origin
  const activeSessionObj = activeSid ? getSession(activeSid) : null;
  const sessionOriginUrlStr =
    (activeSessionObj && activeSessionObj.originUrl) || ctx.originUrl || '';
  const scopingOriginUrlObj =
    (sessionOriginUrlStr && parseUrlSafe(sessionOriginUrlStr)) || initialUrlObj;

  const proxyOriginPrefix =
    options && typeof options.proxyOriginPrefix === 'string'
      ? options.proxyOriginPrefix
      : req.headers && req.headers.host
      ? 'http://' + req.headers.host
      : '';

  const queryPrefix = activeSid
    ? 'sid=' + encodeURIComponent(activeSid) + '&'
    : 'ua=' + encodeURIComponent(ctx.uaParam || 'tivimate') + '&';

  let clientAborted = false;
  let activeUpstreamReq = null;
  req.on('close', function () {
    clientAborted = true;
    if (activeUpstreamReq) {
      try {
        activeUpstreamReq.abort();
      } catch (e) {}
    }
  });

  function recordAndSendError(statusCode, errorMsg, errorCode, finalHref) {
    const errDiag = {
      status: statusCode,
      offline: false,
      sniffedFormat: 'error',
      errorCode: errorCode || 'UPSTREAM_ERROR',
      error: errorMsg,
      finalUrl: finalHref || initialUrlObj.href,
    };
    if (activeSid) recordDiagnostic(activeSid, errDiag);
    recordDiagnostic(rawTargetUrl, errDiag);
    sendJson(res, statusCode, { error: errorMsg, code: errorCode });
  }

  function executeUpstreamHop(currentUrlObj, redirectDepth, retryCount, overrideIp) {
    if (clientAborted) return;

    if (redirectDepth > transport.maxRedirectHops) {
      recordAndSendError(
        502,
        'Exceeded maximum redirect hops (' + transport.maxRedirectHops + ')',
        'MAX_REDIRECTS',
        currentUrlObj.href
      );
      return;
    }

    if (currentUrlObj.protocol === 'http:' && !transport.allowCleartextHttp) {
      sendJson(res, 403, { error: 'Redirect to cleartext HTTP blocked by transport configuration' });
      return;
    }

    const hopOffline = matchOfflinePattern(currentUrlObj.pathname, transport.offlinePlaceholderPatterns);
    if (hopOffline) {
      const diag = {
        status: 503,
        offline: true,
        matchedPattern: hopOffline,
        sniffedFormat: 'offline',
        finalUrl: currentUrlObj.href,
      };
      if (activeSid) recordDiagnostic(activeSid, diag);
      recordDiagnostic(rawTargetUrl, diag);
      sendJson(
        res,
        503,
        { error: 'Channel signal offline', offline: true, matchedPattern: hopOffline },
        { 'X-Stream-Offline': 'true', 'X-Offline-Pattern': hopOffline }
      );
      return;
    }

    resolveAndValidateTarget(
      currentUrlObj.hostname,
      transport.allowPrivateLanTargets,
      function (dnsErr, resolvedIp, alternateIps) {
        if (clientAborted) return;
        if (dnsErr) {
          recordAndSendError(
            dnsErr.statusCode || 502,
            dnsErr.message,
            dnsErr.code || 'DNS_FAILED',
            currentUrlObj.href
          );
          return;
        }
        const targetIp = overrideIp || resolvedIp;
        const nextAltIp =
          Array.isArray(alternateIps) && alternateIps.length > 0
            ? alternateIps.find(function (ip) {
                return ip && ip !== targetIp;
              })
            : undefined;

      const isHttps = currentUrlObj.protocol === 'https:';
      const client = isHttps ? https : http;
      const scopedHeaders = scopeHeadersForTarget(
        ctx.headers,
        scopingOriginUrlObj,
        currentUrlObj,
        transport.redirectHeaderPolicy
      );
      const reqHeaders = buildUpstreamRequestHeaders(
        req.headers || {},
        scopedHeaders,
        currentUrlObj,
        ctx.defaultUa,
        true
      );

      const reqOptions = {
        protocol: currentUrlObj.protocol,
        hostname: targetIp,
        port: currentUrlObj.port || (isHttps ? 443 : 80),
        path: currentUrlObj.rawPathAndQuery,
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: reqHeaders,
        agent: isHttps
          ? transport.allowPermissiveTls
            ? httpsPermissiveAgent
            : httpsStrictAgent
          : httpKeepAliveAgent,
      };

      if (isHttps) {
        if (!net.isIP(currentUrlObj.hostname)) {
          reqOptions.servername = currentUrlObj.hostname;
        }
        reqOptions.rejectUnauthorized = !transport.allowPermissiveTls;
        if (HAS_MIN_TLS_OPTION && !transport.allowPermissiveTls) {
          reqOptions.minVersion = 'TLSv1.2';
        }
      }

      let responseReceived = false;
      const proxyReq = client.request(reqOptions, function (proxyRes) {
        responseReceived = true;
        // Clear initial 15s connect/TTFB timeout once headers arrive so long/paused streams never abort mid-pipe
        proxyReq.setTimeout(0);
        const status = proxyRes.statusCode || 200;

        // Redirect handling
        if ([301, 302, 303, 307, 308].indexOf(status) !== -1 && proxyRes.headers.location) {
          proxyRes.resume();
          if (!transport.followRedirects) {
            sendJson(res, status, { error: 'Redirects disabled', location: proxyRes.headers.location });
            return;
          }

          const sanitizedLoc = sanitizeSignedUrlSpaces(proxyRes.headers.location, transport.sanitizeSignedUrlSpaces);
          const nextUrlObj = parseUrlSafe(sanitizedLoc, currentUrlObj.href);
          if (!nextUrlObj || (nextUrlObj.protocol !== 'http:' && nextUrlObj.protocol !== 'https:')) {
            sendJson(res, 502, { error: 'Invalid redirect target URL' });
            return;
          }

          const protocolChanged = nextUrlObj.protocol !== currentUrlObj.protocol;
          if (protocolChanged && !transport.followSslRedirects) {
            sendJson(res, 502, { error: 'Cross-protocol SSL redirect blocked by transport settings' });
            return;
          }

          executeUpstreamHop(nextUrlObj, redirectDepth + 1, 0);
          return;
        }

        if (req.method === 'HEAD' || status < 200 || status >= 300) {
          const errDiag = {
            status: status,
            offline: false,
            sniffedFormat: 'error',
            finalUrl: currentUrlObj.href,
          };
          if (activeSid) recordDiagnostic(activeSid, errDiag);
          recordDiagnostic(rawTargetUrl, errDiag);

          setCorsHeaders(res);
          if (activeSid) res.setHeader('X-Proxy-Sid', activeSid);
          res.setHeader('Content-Type', proxyRes.headers['content-type'] || 'application/octet-stream');
          res.statusCode = status;
          proxyRes.pipe(res);
          return;
        }

        // Inline 4 KB peek for extension-agnostic #EXTM3U / DASH / MPEG-TS body sniffing
        const peekChunks = [];
        let peekLen = 0;
        let peekDecided = false;

        function finalizeStreamDecision(initialBuf, streamEnded) {
          if (peekDecided || clientAborted) return;
          peekDecided = true;

          const cEnc = String(proxyRes.headers['content-encoding'] || '').toLowerCase();
          const cType = String(proxyRes.headers['content-type'] || '');

          // If gzipped/deflated and likely text/manifest/disguised .js/.php, decompress bounded up to 5MB
          const lowerPath = currentUrlObj.pathname.toLowerCase();
          const lowerCType = cType.toLowerCase();
          const isCompressedText =
            (cEnc.indexOf('gzip') !== -1 || cEnc.indexOf('deflate') !== -1) &&
            (lowerPath.indexOf('.m3u8') !== -1 ||
              lowerPath.indexOf('.js') !== -1 ||
              lowerPath.indexOf('.php') !== -1 ||
              lowerPath.indexOf('.ashx') !== -1 ||
              lowerPath.indexOf('.aspx') !== -1 ||
              lowerCType.indexOf('mpegurl') !== -1 ||
              lowerCType.indexOf('javascript') !== -1 ||
              lowerCType.indexOf('text/') !== -1 ||
              (!lowerCType || (lowerCType.indexOf('video/') !== 0 && lowerCType.indexOf('audio/') !== 0)));

          const format = isCompressedText
            ? 'hls_candidate'
            : sniffInitialBuffer(initialBuf, cType, currentUrlObj.pathname, transport.demuxSniffMode);

          if (format === 'hls' || format === 'hls_candidate') {
            // Replay initialBuf + remaining proxyRes into bounded buffer reader (<= 5 MB)
            const { PassThrough } = require('stream');
            const combined = new PassThrough();
            proxyRes.on('error', function (srcErr) {
              combined.emit('error', srcErr);
            });
            if (initialBuf.length > 0) combined.write(initialBuf);
            if (streamEnded) {
              combined.end();
            } else {
              proxyRes.pipe(combined);
            }

            const abortUpstream = function () {
              try {
                proxyReq.abort();
              } catch (e) {}
              try {
                if (typeof proxyRes.destroy === 'function') proxyRes.destroy();
              } catch (e) {}
            };

            readBoundedBufferStream(
              combined,
              cEnc,
              MAX_MANIFEST_BYTES,
              abortUpstream,
              function (readErr, rawBuffer) {
                if (clientAborted) return;
                if (readErr) {
                  recordAndSendError(502, readErr.message, 'MANIFEST_READ_ERROR', currentUrlObj.href);
                  return;
                }

                // Check leading non-BOM bytes before UTF-8 decoding so binary responses stay byte-exact
                let checkIdx = 0;
                if (
                  rawBuffer.length >= 3 &&
                  rawBuffer[0] === 0xef &&
                  rawBuffer[1] === 0xbb &&
                  rawBuffer[2] === 0xbf
                ) {
                  checkIdx = 3;
                }
                while (
                  checkIdx < rawBuffer.length &&
                  (rawBuffer[checkIdx] === 0x20 ||
                    rawBuffer[checkIdx] === 0x09 ||
                    rawBuffer[checkIdx] === 0x0d ||
                    rawBuffer[checkIdx] === 0x0a)
                ) {
                  checkIdx++;
                }
                const leadingAscii = rawBuffer
                  .slice(checkIdx, Math.min(rawBuffer.length, checkIdx + 16))
                  .toString('utf8');
                const isActualM3u = leadingAscii.indexOf('#EXTM3U') === 0;

                if (!isActualM3u) {
                  const passthroughDiag = {
                    status: status,
                    offline: false,
                    sniffedFormat: 'passthrough',
                    contentType: cType,
                    finalUrl: currentUrlObj.href,
                  };
                  if (activeSid) recordDiagnostic(activeSid, passthroughDiag);
                  recordDiagnostic(rawTargetUrl, passthroughDiag);

                  setCorsHeaders(res);
                  if (activeSid) res.setHeader('X-Proxy-Sid', activeSid);
                  res.setHeader('Content-Type', cType || 'application/octet-stream');
                  res.statusCode = status;
                  res.end(rawBuffer);
                  return;
                }

                const trimmedManifest = rawBuffer.toString('utf8').replace(/^\uFEFF/, '').trim();

              // Check if #EXTM3U resolves exclusively to an offline placeholder (e.g. SINJALIMUNGON.ts)
              const offlinePattern = inspectHlsOfflineStatus(
                trimmedManifest,
                transport.offlinePlaceholderPatterns
              );
              if (offlinePattern) {
                const offDiag = {
                  status: 503,
                  offline: true,
                  matchedPattern: offlinePattern,
                  sniffedFormat: 'offline',
                  finalUrl: currentUrlObj.href,
                };
                if (activeSid) recordDiagnostic(activeSid, offDiag);
                recordDiagnostic(rawTargetUrl, offDiag);

                sendJson(
                  res,
                  503,
                  {
                    error: 'Channel signal offline',
                    offline: true,
                    matchedPattern: offlinePattern,
                  },
                  {
                    'X-Stream-Offline': 'true',
                    'X-Offline-Pattern': offlinePattern,
                  }
                );
                return;
              }

              // Unwrap single-entry ExoPlayer/IPTV `#EXTINF:0,` wrappers pointing to child `.m3u8` or live `/mpegts`
              const unwrappedTarget = extractSingleWrapperTarget(trimmedManifest, currentUrlObj.href);
              if (
                unwrappedTarget &&
                transport.followRedirects &&
                redirectDepth < transport.maxRedirectHops &&
                (unwrappedTarget.protocol === 'http:' || unwrappedTarget.protocol === 'https:') &&
                (unwrappedTarget.protocol === currentUrlObj.protocol || transport.followSslRedirects) &&
                (unwrappedTarget.protocol !== 'http:' || transport.allowCleartextHttp)
              ) {
                executeUpstreamHop(unwrappedTarget, redirectDepth + 1, 0);
                return;
              }

              const isHlsManifestBody =
                trimmedManifest.indexOf('#EXT-X-TARGETDURATION') !== -1 ||
                trimmedManifest.indexOf('#EXT-X-STREAM-INF') !== -1 ||
                trimmedManifest.indexOf('#EXT-X-MEDIA-SEQUENCE') !== -1 ||
                trimmedManifest.indexOf('#EXTINF:') !== -1;

              // Ensure a session ID exists before rewriting child segments so manifest stays compact
              if (!activeSid) {
                activeSid = registerSession({
                  headers: ctx.headers,
                  transport: transport,
                  originUrl: scopingOriginUrlObj.origin,
                  originDomain: scopingOriginUrlObj.hostname,
                });
              }
              const effectiveQueryPrefix = 'sid=' + encodeURIComponent(activeSid) + '&';

              const rewritten = isHlsManifestBody
                ? rewriteHlsManifest(
                    trimmedManifest,
                    currentUrlObj.href,
                    proxyOriginPrefix,
                    effectiveQueryPrefix
                  )
                : trimmedManifest;

              const okDiag = {
                status: status,
                offline: false,
                sniffedFormat: 'hls',
                contentType: 'application/vnd.apple.mpegurl',
                finalUrl: currentUrlObj.href,
              };
              recordDiagnostic(activeSid, okDiag);
              recordDiagnostic(rawTargetUrl, okDiag);

              setCorsHeaders(res);
              res.setHeader('X-Proxy-Sid', activeSid);
              res.setHeader('X-Sniffed-Format', 'hls');
              res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
              res.statusCode = status;
              res.end(rewritten);
            });
            return;
          }

          // Streaming binary/XML/Audio passthrough (DASH, MPEG-TS, MP4, MP3/AAC Radio, Key) with normalized MIME
          let outContentType = cType || 'application/octet-stream';
          if (format === 'dash') {
            outContentType = 'application/dash+xml';
          } else if (format === 'mpegts') {
            outContentType = 'video/mp2t';
          } else if (format === 'audio') {
            const lowerCt = cType.toLowerCase();
            if (lowerCt.indexOf('audio/aacp') === 0 || lowerCt.indexOf('audio/x-aac') === 0) {
              outContentType = 'audio/aac';
            } else if (!cType || lowerCt.indexOf('octet-stream') !== -1) {
              outContentType = 'audio/mpeg';
            }
          }

          const isLiveRadioIcy =
            format === 'audio' &&
            Boolean(
              proxyRes.headers['icy-metaint'] ||
                proxyRes.headers['icy-name'] ||
                proxyRes.headers['icy-br']
            );

          const streamDiag = {
            status: status,
            offline: false,
            sniffedFormat: format,
            contentType: outContentType,
            finalUrl: currentUrlObj.href,
          };
          if (activeSid) recordDiagnostic(activeSid, streamDiag);
          recordDiagnostic(rawTargetUrl, streamDiag);

          setCorsHeaders(res);
          if (activeSid) res.setHeader('X-Proxy-Sid', activeSid);
          res.setHeader('X-Sniffed-Format', format);
          res.setHeader('Content-Type', outContentType);
          if (proxyRes.headers['content-length'] && !isLiveRadioIcy) {
            res.setHeader('Content-Length', proxyRes.headers['content-length']);
          }
          if (proxyRes.headers['content-range']) {
            res.setHeader('Content-Range', proxyRes.headers['content-range']);
          }
          if (proxyRes.headers['accept-ranges']) {
            res.setHeader('Accept-Ranges', proxyRes.headers['accept-ranges']);
          }
          res.statusCode = status;

          if (initialBuf.length > 0) {
            res.write(initialBuf);
          }
          if (streamEnded) {
            res.end();
          } else {
            proxyRes.pipe(res);
          }
        }

        const respCtLower = String(proxyRes.headers['content-type'] || '').toLowerCase();
        const respEncLower = String(proxyRes.headers['content-encoding'] || '').toLowerCase();
        const isImmediateAudioHeader =
          (respCtLower.indexOf('audio/') === 0 && respCtLower.indexOf('mpegurl') === -1) ||
          Boolean(
            proxyRes.headers['icy-name'] ||
              proxyRes.headers['icy-metaint'] ||
              proxyRes.headers['icy-br']
          );
        const isConfirmedBinaryMedia =
          transport.demuxSniffMode !== 'force_hls' &&
          respEncLower.indexOf('gzip') === -1 &&
          respEncLower.indexOf('deflate') === -1 &&
          (respCtLower.indexOf('video/mp2t') === 0 ||
            respCtLower.indexOf('video/mp4') === 0 ||
            respCtLower.indexOf('video/iso.segment') === 0 ||
            isImmediateAudioHeader);

        // Zero-copy streaming fast-path: skip 4 KB peek buffer for confirmed binary video/audio chunks
        if (isConfirmedBinaryMedia) {
          finalizeStreamDecision(Buffer.alloc(0), false);
          proxyRes.on('error', function (streamErr) {
            if (!res.headersSent) {
              recordAndSendError(
                502,
                'Upstream stream interrupted: ' + streamErr.message,
                streamErr.code || 'STREAM_INTERRUPTED',
                currentUrlObj.href
              );
            } else {
              try {
                res.end();
              } catch (e) {}
            }
          });
          return;
        }

        const targetPeekBytes = SNIFF_PEEK_BYTES;

        function onPeekData(chunk) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          peekChunks.push(buf);
          peekLen += buf.length;
          if (peekLen >= targetPeekBytes) {
            proxyRes.removeListener('data', onPeekData);
            proxyRes.removeListener('end', onPeekEnd);
            proxyRes.pause();
            const initialBuf = Buffer.concat(peekChunks);
            finalizeStreamDecision(initialBuf, false);
            proxyRes.resume();
          }
        }

        function onPeekEnd() {
          proxyRes.removeListener('data', onPeekData);
          const initialBuf = Buffer.concat(peekChunks);
          finalizeStreamDecision(initialBuf, true);
        }

        proxyRes.on('data', onPeekData);
        proxyRes.on('end', onPeekEnd);
        proxyRes.on('error', function (streamErr) {
          if (!res.headersSent) {
            recordAndSendError(
              502,
              'Upstream stream interrupted: ' + streamErr.message,
              streamErr.code || 'STREAM_INTERRUPTED',
              currentUrlObj.href
            );
          } else {
            try {
              res.end();
            } catch (e) {}
          }
        });
      });

      activeUpstreamReq = proxyReq;
      proxyReq.on('socket', function (sock) {
        if (sock && typeof sock.setNoDelay === 'function') {
          sock.setNoDelay(true);
        }
      });
      proxyReq.setTimeout(15000, function () {
        proxyReq.destroy(new Error('Upstream connection timed out'));
      });

      proxyReq.on('error', function (err) {
        if (clientAborted) return;
        const isTransient =
          !responseReceived &&
          transport.autoConnectionRetries &&
          retryCount < 1 &&
          (err.code === 'ECONNRESET' ||
            err.code === 'ECONNREFUSED' ||
            err.code === 'EHOSTUNREACH' ||
            err.code === 'ENETUNREACH' ||
            err.code === 'ETIMEDOUT' ||
            err.code === 'EPIPE' ||
            err.code === 'EAI_AGAIN' ||
            err.message.indexOf('socket hang up') !== -1 ||
            err.message.indexOf('timed out') !== -1);

        if (isTransient) {
          executeUpstreamHop(currentUrlObj, redirectDepth, retryCount + 1, nextAltIp);
          return;
        }
        recordAndSendError(
          502,
          'Upstream proxy request failed: ' + err.message,
          err.code || 'UPSTREAM_CONNECT_FAILED',
          currentUrlObj.href
        );
      });

        proxyReq.end();
      },
      Boolean(queryParams.noPubDns === '1' || (transport && transport.disablePublicDnsFallback))
    );
  }

  executeUpstreamHop(initialUrlObj, 0, 0);
}

/**
 * Stage 1 Authenticated JSON Portal Bootstrap Handler (`POST /api/json-portal/bootstrap`)
 */
function handleJsonBootstrapRequest(req, res) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  readJsonRequestBody(req, 256 * 1024, function (bodyErr, body) {
    if (bodyErr) {
      sendJson(res, 400, { success: false, error: bodyErr.message });
      return;
    }

    const rawUrl = body && typeof body.url === 'string' ? body.url : '';
    if (!rawUrl) {
      sendJson(res, 400, { success: false, error: 'Missing bootstrap url' });
      return;
    }

    const headersCfg = normalizeHeadersConfig(body.headers);
    const transport = normalizeTransportConfig(body.transport);
    const sanitizedUrlStr = sanitizeSignedUrlSpaces(rawUrl, transport.sanitizeSignedUrlSpaces);
    const initialUrlObj = parseUrlSafe(sanitizedUrlStr);

    if (!initialUrlObj || (initialUrlObj.protocol !== 'http:' && initialUrlObj.protocol !== 'https:')) {
      sendJson(res, 400, { success: false, error: 'Invalid bootstrap URL protocol' });
      return;
    }

    if (initialUrlObj.protocol === 'http:' && !transport.allowCleartextHttp) {
      sendJson(res, 403, { success: false, error: 'Cleartext HTTP disabled in proxy settings' });
      return;
    }

    function fetchJsonHop(currentUrlObj, redirectDepth, retryCount) {
      if (redirectDepth > transport.maxRedirectHops) {
        sendJson(res, 502, { success: false, error: 'Too many redirects on JSON bootstrap' });
        return;
      }

      if (currentUrlObj.protocol === 'http:' && !transport.allowCleartextHttp) {
        sendJson(res, 403, { success: false, error: 'Redirect to cleartext HTTP blocked' });
        return;
      }

      resolveAndValidateTarget(
        currentUrlObj.hostname,
        transport.allowPrivateLanTargets,
        function (dnsErr, resolvedIp) {
          if (dnsErr) {
            sendJson(res, dnsErr.statusCode || 502, {
              success: false,
              error: dnsErr.message,
              code: dnsErr.code,
            });
            return;
          }

          const isHttps = currentUrlObj.protocol === 'https:';
          const client = isHttps ? https : http;
          const scopedHeaders = scopeHeadersForTarget(
            headersCfg,
            initialUrlObj,
            currentUrlObj,
            transport.redirectHeaderPolicy
          );
          const reqHeaders = buildUpstreamRequestHeaders(
            { accept: 'application/json, text/plain, */*' },
            scopedHeaders,
            currentUrlObj,
            'webOS-IPTV-Player-Pro/1.0',
            false
          );

          const reqOptions = {
            protocol: currentUrlObj.protocol,
            hostname: resolvedIp,
            port: currentUrlObj.port || (isHttps ? 443 : 80),
            path: currentUrlObj.rawPathAndQuery,
            method: 'GET',
            headers: reqHeaders,
          };

          if (isHttps) {
            if (!net.isIP(currentUrlObj.hostname)) {
              reqOptions.servername = currentUrlObj.hostname;
            }
            reqOptions.rejectUnauthorized = !transport.allowPermissiveTls;
            if (HAS_MIN_TLS_OPTION && !transport.allowPermissiveTls) {
              reqOptions.minVersion = 'TLSv1.2';
            }
          }

          let responseStarted = false;
          const upReq = client.request(reqOptions, function (upRes) {
            responseStarted = true;
            const status = upRes.statusCode || 200;

            if ([301, 302, 303, 307, 308].indexOf(status) !== -1 && upRes.headers.location) {
              upRes.resume();
              if (!transport.followRedirects) {
                sendJson(res, status, { success: false, error: 'Redirects disabled' });
                return;
              }
              const nextObj = parseUrlSafe(
                sanitizeSignedUrlSpaces(upRes.headers.location, transport.sanitizeSignedUrlSpaces),
                currentUrlObj.href
              );
              if (!nextObj || (nextObj.protocol !== 'http:' && nextObj.protocol !== 'https:')) {
                sendJson(res, 502, { success: false, error: 'Invalid redirect URL' });
                return;
              }
              if (nextObj.protocol !== currentUrlObj.protocol && !transport.followSslRedirects) {
                sendJson(res, 502, { success: false, error: 'Cross-protocol redirect blocked' });
                return;
              }
              fetchJsonHop(nextObj, redirectDepth + 1, 0);
              return;
            }

            const abortBootstrap = function () {
              try {
                upReq.abort();
              } catch (e) {}
              try {
                if (typeof upRes.destroy === 'function') upRes.destroy();
              } catch (e) {}
            };

            readBoundedBufferStream(
              upRes,
              upRes.headers['content-encoding'],
              MAX_BOOTSTRAP_BYTES,
              abortBootstrap,
              function (readErr, rawBuffer) {
                if (readErr) {
                  sendJson(res, 502, { success: false, error: readErr.message });
                  return;
                }

                const rawBody = rawBuffer.toString('utf8');

                if (status < 200 || status >= 300) {
                  sendJson(res, status, {
                    success: false,
                    upstreamStatus: status,
                    error: 'Upstream returned HTTP ' + status,
                    preview: rawBody.slice(0, 240),
                  });
                  return;
                }

                try {
                  const cleaned = rawBody.replace(/^\uFEFF/, '').trim();
                  const parsedJson = JSON.parse(cleaned);
                  const skipGuideEnrichment = Boolean(body && body.skipGuideEnrichment);
                  if (skipGuideEnrichment) {
                    sendJson(res, 200, {
                      success: true,
                      upstreamStatus: status,
                      finalUrl: currentUrlObj.href,
                      data: parsedJson,
                    });
                    return;
                  }

                  crawlPortalGuideWebviews(
                    parsedJson,
                    transport,
                    Boolean(body && body.disablePublicDnsFallback),
                    function (guideMetadata) {
                      sendJson(res, 200, {
                        success: true,
                        upstreamStatus: status,
                        finalUrl: currentUrlObj.href,
                        data: parsedJson,
                        guideMetadata: guideMetadata,
                      });
                    }
                  );
                } catch (parseErr) {
                  sendJson(res, 502, {
                    success: false,
                    upstreamStatus: status,
                    error: 'Upstream response is not valid JSON: ' + parseErr.message,
                    preview: rawBody.slice(0, 240),
                  });
                }
              }
            );
          });

          upReq.setTimeout(20000, function () {
            upReq.abort();
          });

          upReq.on('error', function (err) {
            if (
              !responseStarted &&
              transport.autoConnectionRetries &&
              retryCount < 1 &&
              (err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT' || err.code === 'EPIPE')
            ) {
              fetchJsonHop(currentUrlObj, redirectDepth, retryCount + 1);
              return;
            }
            sendJson(res, 502, {
              success: false,
              error: 'Bootstrap request failed: ' + err.message,
            });
          });

          upReq.end();
        },
        Boolean(body && body.disablePublicDnsFallback)
      );
    }

    fetchJsonHop(initialUrlObj, 0, 0);
  });
}

const GUIDE_NAV_ACTION_IDS = {
  main: true,
  crazy: true,
  chat: true,
  abonim: true,
  guide: true,
  home: true,
  back: true,
  settings: true,
  search: true,
  login: true,
};

function decodeHtmlEntities(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, function (_m, dec) {
      const code = parseInt(dec, 10);
      return code > 0 && code < 0x10ffff ? String.fromCharCode(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function inferCategorySlugFromUrl(pageUrlStr) {
  const parsed = parseUrlSafe(pageUrlStr);
  if (!parsed) return '';
  const parts = parsed.pathname
    .split('/')
    .map(function (s) {
      return s.trim();
    })
    .filter(Boolean);
  if (parts.length === 0) return '';
  const last = parts[parts.length - 1].replace(/\.(?:php|html?|asp|aspx)$/i, '').toLowerCase();
  if (!last || last === 'index' || last === 'main' || last === 'guide') return '';
  return last;
}

/**
 * Extracts `go:<channelId>` tiles (both single-quoted and double-quoted attributes) and
 * discovers same-origin category sub-page links from Android WebView launcher HTML pages.
 */
function extractGuideEntriesFromHtml(html, pageUrlStr, categoryOverride) {
  const entries = {};
  const subLinks = [];
  if (!html || typeof html !== 'string') {
    return { entries: entries, subLinks: subLinks };
  }

  const baseObj = parseUrlSafe(pageUrlStr);
  const categorySlug =
    typeof categoryOverride === 'string' && categoryOverride
      ? categoryOverride
      : inferCategorySlugFromUrl(pageUrlStr);

  // 1. Parse <a ... href="go:<id>" ...>...</a> tiles
  const anchorRegex = /<a\b[^>]*\bhref\s*=\s*(['"])go:([^'"\s>#]+)\1[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRegex.exec(html)) !== null) {
    const rawId = String(match[2] || '').trim();
    if (!rawId || GUIDE_NAV_ACTION_IDS[rawId.toLowerCase()]) continue;
    const innerHtml = match[3] || '';

    let title = '';
    const titleDivMatch = innerHtml.match(
      /<(?:div|span|p|h[1-6])\b[^>]*\bclass\s*=\s*(['"])[^'"]*menu-titull[^'"]*\1[^>]*>([\s\S]*?)<\/(?:div|span|p|h[1-6])>/i
    );
    if (titleDivMatch && titleDivMatch[2]) {
      title = decodeHtmlEntities(titleDivMatch[2].replace(/<[^>]+>/g, ' '));
    }
    if (!title) {
      const altMatch = innerHtml.match(/<img\b[^>]*\balt\s*=\s*(['"])([^'"]*)\1/i);
      if (altMatch && altMatch[2]) {
        title = decodeHtmlEntities(altMatch[2]);
      }
    }
    if (!title) {
      const plain = decodeHtmlEntities(
        innerHtml.replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, ' ').replace(/<[^>]+>/g, ' ')
      );
      if (plain && plain.length <= 64) {
        title = plain;
      }
    }

    let logoUrl = '';
    const imgSrcMatch = innerHtml.match(/<img\b[^>]*\bsrc\s*=\s*(['"])([^'"]+)\1/i);
    if (imgSrcMatch && imgSrcMatch[2]) {
      const resolvedImg = parseUrlSafe(imgSrcMatch[2].trim(), pageUrlStr);
      if (resolvedImg && (resolvedImg.protocol === 'http:' || resolvedImg.protocol === 'https:')) {
        logoUrl = resolvedImg.href;
      }
    }

    if (title || logoUrl || categorySlug) {
      const prev = entries[rawId];
      entries[rawId] = {
        name: title || (prev && prev.name) || '',
        logo: logoUrl || (prev && prev.logo) || '',
        category: categorySlug || (prev && prev.category) || '',
      };
    }
  }

  // 2. Discover same-origin category HTML/PHP links (e.g. kategori/kombetare.php, ../kategori/italy.php)
  if (baseObj) {
    const hrefRegex = /<a\b[^>]*\bhref\s*=\s*(['"])([^'"]+)\1/gi;
    let linkMatch;
    const seenLinks = {};
    while ((linkMatch = hrefRegex.exec(html)) !== null) {
      const rawHref = String(linkMatch[2] || '').trim();
      if (
        !rawHref ||
        rawHref.charAt(0) === '#' ||
        /^(?:go:|javascript:|mailto:|tel:)/i.test(rawHref)
      ) {
        continue;
      }
      const parsedLink = parseUrlSafe(rawHref, pageUrlStr);
      if (!parsedLink || parsedLink.origin !== baseObj.origin) continue;

      const lowerLinkPath = parsedLink.pathname.toLowerCase();
      if (lowerLinkPath.indexOf('/kategori/') === -1) continue;
      if (
        /\/(?:extra\/guide\.php|extra\/?$|entry-page\.php|abonim\.php|speedtest\.php|privatedns\.php|androidtv\.php|androidbox\.php|firetv\.php|androidmobile\.php|kushtet\.php|bbsondazh)/i.test(
          lowerLinkPath
        )
      ) {
        continue;
      }
      const cleanHref = parsedLink.origin + parsedLink.pathname;
      if (!seenLinks[cleanHref]) {
        seenLinks[cleanHref] = true;
        subLinks.push(cleanHref);
      }
    }
  }

  return { entries: entries, subLinks: subLinks };
}

function fetchGuideHtmlPage(urlStr, customHeaders, transport, disablePublicDnsFallback, callback) {
  let finished = false;
  function done(err, html, finalUrl) {
    if (finished) return;
    finished = true;
    callback(err, html, finalUrl);
  }

  const initialUrlObj = parseUrlSafe(urlStr);
  if (!initialUrlObj || (initialUrlObj.protocol !== 'http:' && initialUrlObj.protocol !== 'https:')) {
    done(new Error('Invalid guide URL'));
    return;
  }

  const maxHops = Math.min(3, transport.maxRedirectHops);

  function hop(urlObj, depth) {
    if (depth > maxHops) {
      done(new Error('Too many guide redirects'));
      return;
    }
    if (urlObj.protocol === 'http:' && !transport.allowCleartextHttp) {
      done(new Error('Cleartext HTTP disabled'));
      return;
    }

    resolveAndValidateTarget(
      urlObj.hostname,
      transport.allowPrivateLanTargets,
      function (dnsErr, resolvedIp) {
        if (dnsErr) {
          done(new Error(dnsErr.message || 'Guide DNS failed'));
          return;
        }

        const isHttps = urlObj.protocol === 'https:';
        const client = isHttps ? https : http;
        const scopedHeaders = scopeHeadersForTarget(
          customHeaders,
          initialUrlObj,
          urlObj,
          transport.redirectHeaderPolicy
        );
        const reqHeaders = buildUpstreamRequestHeaders(
          { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
          scopedHeaders,
          urlObj,
          'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36',
          false
        );

        const reqOpts = {
          protocol: urlObj.protocol,
          hostname: resolvedIp,
          port: urlObj.port || (isHttps ? 443 : 80),
          path: urlObj.rawPathAndQuery,
          method: 'GET',
          headers: reqHeaders,
        };
        if (isHttps) {
          reqOpts.servername = urlObj.hostname;
          reqOpts.rejectUnauthorized = !transport.allowPermissiveTls;
          if (HAS_MIN_TLS_OPTION && !transport.allowPermissiveTls) {
            reqOpts.minVersion = 'TLSv1.2';
          }
        }

        const req = client.request(reqOpts, function (res) {
          const st = res.statusCode || 500;
          if ([301, 302, 303, 307, 308].indexOf(st) !== -1 && res.headers.location) {
            res.resume();
            if (!transport.followRedirects) {
              done(new Error('Redirects disabled'));
              return;
            }
            const nextObj = parseUrlSafe(
              sanitizeSignedUrlSpaces(res.headers.location, transport.sanitizeSignedUrlSpaces),
              urlObj.href
            );
            if (!nextObj || (nextObj.protocol !== 'http:' && nextObj.protocol !== 'https:')) {
              done(new Error('Invalid guide redirect'));
              return;
            }
            if (nextObj.protocol !== urlObj.protocol && !transport.followSslRedirects) {
              done(new Error('Cross-protocol guide redirect blocked'));
              return;
            }
            hop(nextObj, depth + 1);
            return;
          }
          if (st < 200 || st >= 300) {
            res.resume();
            done(new Error('Guide HTTP ' + st));
            return;
          }
          readBoundedBufferStream(
            res,
            res.headers['content-encoding'],
            MAX_GUIDE_PAGE_BYTES,
            function () {
              try {
                req.abort();
              } catch (e) {}
            },
            function (readErr, buf) {
              if (readErr) {
                done(readErr);
                return;
              }
              done(null, buf.toString('utf8'), urlObj.href);
            }
          );
        });

        req.setTimeout(4500, function () {
          req.abort();
          done(new Error('Guide page timeout'));
        });
        req.on('error', function (err) {
          done(err);
        });
        req.end();
      },
      disablePublicDnsFallback
    );
  }

  hop(initialUrlObj, 0);
}

/**
 * Crawls companion Android WebView guide pages (`webviews[]`) up to 2 hops (max 22 pages, 7.5s budget)
 * to recover canonical channel names, logos, and categories mapped via `go:<channelId>` tiles.
 */
function crawlPortalGuideWebviews(parsedJson, transport, disablePublicDnsFallback, callback) {
  if (!parsedJson || typeof parsedJson !== 'object') {
    callback({});
    return;
  }
  const webviews = Array.isArray(parsedJson.webviews) ? parsedJson.webviews : [];
  const channels = Array.isArray(parsedJson.channels) ? parsedJson.channels : [];
  if (webviews.length === 0 || channels.length === 0) {
    callback({});
    return;
  }

  let primaryGuideWv = null;
  for (let i = 0; i < webviews.length; i++) {
    const wv = webviews[i];
    if (!wv || typeof wv !== 'object') continue;
    const rawU = String(wv.url || '').trim();
    if (!rawU || /\.(?:m3u8|ts|mp4|mpd)(?:\?|$)/i.test(rawU)) continue;
    const wvId = String(wv.id || '').toLowerCase();
    if (wvId === 'main' || wvId === 'guide' || /\/guide/i.test(rawU)) {
      if (!/entry-page\.php|abonim\.php|tawk\.to|alchemypay|finchpay/i.test(rawU)) {
        primaryGuideWv = wv;
        break;
      }
    }
  }

  if (!primaryGuideWv) {
    callback({});
    return;
  }

  const primaryObj = parseUrlSafe(String(primaryGuideWv.url).trim());
  if (!primaryObj) {
    callback({});
    return;
  }

  const baseDirPath = primaryObj.pathname.replace(/\/[^/]*$/, '/');
  const cacheKey = primaryObj.origin + baseDirPath;
  const cachedGuide = guideCacheStore.get(cacheKey);
  if (cachedGuide && cachedGuide.expiresAt > Date.now()) {
    callback(cachedGuide.data);
    return;
  }

  const seedHeaders = normalizeHeadersConfig({
    userAgent: primaryGuideWv.custom_user_agent || undefined,
    referer: primaryGuideWv.headers && primaryGuideWv.headers.Referer,
    origin: primaryGuideWv.headers && primaryGuideWv.headers.Origin,
    cookie: primaryGuideWv.headers && primaryGuideWv.headers.Cookie,
  });

  const MAX_PAGES = 22;
  const CONCURRENCY = 6;
  const queue = [{ url: primaryObj.href, depth: 0 }];
  const visited = {};
  visited[primaryObj.origin + primaryObj.pathname] = true;

  // Include any additional same-origin category webviews (e.g. `territur.php`), bounded by MAX_PAGES
  for (let j = 0; j < webviews.length && queue.length < MAX_PAGES; j++) {
    const extraWv = webviews[j];
    const extraUrl = extraWv && typeof extraWv.url === 'string' ? extraWv.url.trim() : '';
    if (!extraUrl) continue;
    const extraObj = parseUrlSafe(extraUrl);
    if (
      extraObj &&
      extraObj.origin === primaryObj.origin &&
      /\/kategori\//i.test(extraObj.pathname) &&
      !/entry-page\.php|abonim\.php/i.test(extraObj.pathname)
    ) {
      const cleanExtra = extraObj.origin + extraObj.pathname;
      if (!visited[cleanExtra]) {
        visited[cleanExtra] = true;
        queue.push({ url: extraObj.href, depth: 1 });
      }
    }
  }

  const mergedEntries = {};
  let inFlight = 0;
  let totalFetched = 0;
  let settled = false;

  const safetyTimer = setTimeout(function () {
    finishCrawl();
  }, 7500);

  function finishCrawl() {
    if (settled) return;
    settled = true;
    clearTimeout(safetyTimer);
    if (Object.keys(mergedEntries).length > 0) {
      if (guideCacheStore.has(cacheKey)) {
        guideCacheStore.delete(cacheKey);
      } else if (guideCacheStore.size >= MAX_GUIDE_CACHE) {
        const oldest = guideCacheStore.keys().next().value;
        if (oldest) guideCacheStore.delete(oldest);
      }
      guideCacheStore.set(cacheKey, {
        data: mergedEntries,
        expiresAt: Date.now() + GUIDE_CACHE_TTL_MS,
      });
    }
    callback(mergedEntries);
  }

  function pumpQueue() {
    if (settled) return;
    if ((queue.length === 0 || totalFetched >= MAX_PAGES) && inFlight === 0) {
      finishCrawl();
      return;
    }
    while (inFlight < CONCURRENCY && queue.length > 0 && totalFetched < MAX_PAGES) {
      const item = queue.shift();
      inFlight++;
      totalFetched++;
      fetchGuideHtmlPage(
        item.url,
        seedHeaders,
        transport,
        disablePublicDnsFallback,
        function (err, html, finalPageUrl) {
          inFlight--;
          if (settled) return;
          if (!err && html) {
            const parsedPage = extractGuideEntriesFromHtml(html, finalPageUrl || item.url);
            const ids = Object.keys(parsedPage.entries);
            for (let k = 0; k < ids.length; k++) {
              const cid = ids[k];
              const incoming = parsedPage.entries[cid];
              const existing = mergedEntries[cid];
              if (!existing) {
                mergedEntries[cid] = incoming;
              } else {
                mergedEntries[cid] = {
                  name: existing.name || incoming.name,
                  logo: existing.logo || incoming.logo,
                  category: existing.category || incoming.category,
                };
              }
            }
            if (item.depth < 2) {
              for (let m = 0; m < parsedPage.subLinks.length; m++) {
                const subUrl = parsedPage.subLinks[m];
                if (!visited[subUrl] && totalFetched + queue.length < MAX_PAGES) {
                  visited[subUrl] = true;
                  queue.push({ url: subUrl, depth: item.depth + 1 });
                }
              }
            }
          }
          pumpQueue();
        }
      );
    }
    if ((queue.length === 0 || totalFetched >= MAX_PAGES) && inFlight === 0) {
      finishCrawl();
    }
  }

  pumpQueue();
}

/**
 * Registers a compact session (`POST /api/dns/proxy-session`)
 */
function handleProxySessionRegister(req, res) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  readJsonRequestBody(req, 64 * 1024, function (err, body) {
    if (err) {
      sendJson(res, 400, { success: false, error: err.message });
      return;
    }
    const sid = registerSession({
      sid: body && body.sid,
      headers: body && body.headers,
      transport: body && body.transport,
      originUrl: body && body.originUrl,
      originDomain: body && body.originDomain,
    });
    sendJson(res, 200, { success: true, sid: sid });
  });
}

/**
 * Returns last recorded inline sniff/offline status (`GET /api/dns/proxy-last-status`)
 */
function handleProxyLastStatus(req, res, queryParams) {
  setCorsHeaders(res);
  const q = queryParams || {};
  const key = q.sid || q.url || '';
  const diag = getDiagnostic(key);
  sendJson(res, 200, {
    success: true,
    found: Boolean(diag),
    diagnostic: diag || null,
  });
}

module.exports = {
  encodeBase64Url: encodeBase64Url,
  decodeBase64Url: decodeBase64Url,
  sanitizeSignedUrlSpaces: sanitizeSignedUrlSpaces,
  parseUrlSafe: parseUrlSafe,
  isPrivateOrLoopbackIp: isPrivateOrLoopbackIp,
  getRegistrableDomain: getRegistrableDomain,
  scopeHeadersForTarget: scopeHeadersForTarget,
  sniffInitialBuffer: sniffInitialBuffer,
  inspectHlsOfflineStatus: inspectHlsOfflineStatus,
  extractSingleWrapperTarget: extractSingleWrapperTarget,
  rewriteHlsManifest: rewriteHlsManifest,
  extractGuideEntriesFromHtml: extractGuideEntriesFromHtml,
  crawlPortalGuideWebviews: crawlPortalGuideWebviews,
  registerSession: registerSession,
  getSession: getSession,
  getDiagnostic: getDiagnostic,
  getResolvedDnsCacheSize: function () {
    return resolvedDnsCache.size;
  },
  clearResolvedDnsCache: function () {
    resolvedDnsCache.clear();
  },
  httpKeepAliveAgent: httpKeepAliveAgent,
  httpsStrictAgent: httpsStrictAgent,
  httpsPermissiveAgent: httpsPermissiveAgent,
  handleStreamProxyRequest: handleStreamProxyRequest,
  handleJsonBootstrapRequest: handleJsonBootstrapRequest,
  handleProxySessionRegister: handleProxySessionRegister,
  handleProxyLastStatus: handleProxyLastStatus,
};
