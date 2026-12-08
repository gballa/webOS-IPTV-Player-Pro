import {
  Channel,
  JsonPortalPresetId,
  JsonPortalSourceConfig,
  PlaylistSource,
  ProxyTransportSettings,
  StreamHttpHeaders,
  VodItem,
} from '../types/iptv';
import { inferChannelGroup, normalizeGroupName } from './PlaylistParser';
import { isIntrinsicAdultText } from './ParentalService';

export interface JsonPortalPresetOption {
  id: JsonPortalPresetId;
  label: string;
  badge: string;
  description: string;
}

export const JSON_PORTAL_PRESETS: JsonPortalPresetOption[] = [
  {
    id: 'vinebre_config',
    label: 'Android Config Portal',
    badge: 'config.php',
    description: 'Pre-configured 16-hex device telemetry, smart Update cookie & APlayer/ExoPlayer stream headers.',
  },
  {
    id: 'generic_json',
    label: 'Standard JSON Feed',
    badge: 'Clean HTTP',
    description: 'Fetches standard JSON channel arrays without spoofed device parameters or cookies.',
  },
  {
    id: 'custom',
    label: 'Custom Header Profile',
    badge: 'Manual',
    description: 'Full manual control over query parameters, cookies, Referer, Origin, and stream headers.',
  },
];

export const DEFAULT_PROXY_TRANSPORT: ProxyTransportSettings = {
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

export interface PortalGuideMetadataEntry {
  name?: string;
  logo?: string;
  category?: string;
}

export type PortalGuideMetadataMap = Record<string, PortalGuideMetadataEntry>;

export interface JsonPortalParseResult {
  channels: Channel[];
  movies: VodItem[];
  series: VodItem[];
  groups: string[];
  defaultStreamHeaders?: StreamHttpHeaders;
  serverNotification?: string;
  hasEphemeralSignedStreams?: boolean;
}

const GUIDE_CATEGORY_LABELS: Record<string, string> = {
  kombetare: 'Albanian TV',
  lokale: 'Local TV',
  sport: 'Sports',
  filma: 'Movies',
  dokumentare: 'Documentary',
  femije: 'Kids',
  muzike: 'Music',
  radio: 'Radio',
  bbvip: 'Reality & Events',
  english: 'UK & News',
  worldtv: 'World TV',
  italy: 'Italy',
  germany: 'Germany',
  turkey: 'Turkey',
  greece: 'Greece',
  territur: 'Adult 18+',
};

const KNOWN_PORTAL_ID_FALLBACKS: Record<string, { name: string; group: string }> = {
  bb1al: { name: 'BB VIP Albania 1', group: 'Reality & Events' },
  bb2al: { name: 'BB VIP Albania 2', group: 'Reality & Events' },
  bbvk1: { name: 'BB VIP Kosova 1', group: 'Reality & Events' },
  bbvk2: { name: 'BB VIP Kosova 2', group: 'Reality & Events' },
  bbvk11: { name: 'BB VIP Kosova 1 (Backup)', group: 'Reality & Events' },
  bbvk22: { name: 'BB VIP Kosova 2 (Backup)', group: 'Reality & Events' },
  ferma1: { name: 'Ferma VIP 1', group: 'Reality & Events' },
  ferma2: { name: 'Ferma VIP 2', group: 'Reality & Events' },
};

const FEED_PREFIX_PATTERNS: Array<{
  regex: RegExp;
  formatName: (m: RegExpExecArray) => string;
  group: string;
}> = [
  {
    regex: /^dami(\d+)$/i,
    formatName: (m) => `DamiTV Event ${m[1]}`,
    group: 'Live Events',
  },
  {
    regex: /^sg(\d+)$/i,
    formatName: (m) => `StreamsGate Event ${m[1]}`,
    group: 'Live Events',
  },
  {
    regex: /^tuk(\d+)$/i,
    formatName: (m) => `TukTuk Sport ${m[1]}`,
    group: 'Live Events',
  },
  {
    regex: /^vave(\d+)$/i,
    formatName: (m) => `Vave Sport ${m[1]}`,
    group: 'Live Events',
  },
  {
    regex: /^iko(\d+)$/i,
    formatName: (m) => `IKO Stream ${m[1]}`,
    group: 'Live Events',
  },
  {
    regex: /^ndeshjes(\d+)$/i,
    formatName: (m) => `Live Match S${m[1]}`,
    group: 'Sports',
  },
  {
    regex: /^ndeshjet(\d+)$/i,
    formatName: (m) => `Live Match T${m[1]}`,
    group: 'Sports',
  },
];

export class JsonPortalService {
  /**
   * Generates a cryptographically random 16-character lowercase hexadecimal device identifier.
   */
  static generateDeviceHexId(): string {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(8);
        crypto.getRandomValues(bytes);
        let out = '';
        for (let i = 0; i < bytes.length; i++) {
          out += ('0' + bytes[i].toString(16)).slice(-2);
        }
        return out;
      }
    } catch {
      // Fallback for older embedded runtimes
    }
    let fallback = '';
    for (let i = 0; i < 16; i++) {
      fallback += Math.floor(Math.random() * 16).toString(16);
    }
    return fallback;
  }

  static validateDeviceHexId(hex: string): boolean {
    return /^[a-f0-9]{16}$/i.test((hex || '').trim());
  }

  static createDefaultConfig(presetId: JsonPortalPresetId = 'vinebre_config'): JsonPortalSourceConfig {
    const hex = this.generateDeviceHexId();
    if (presetId === 'generic_json') {
      return {
        presetId: 'generic_json',
        endpointUrl: '',
        deviceParamName: '',
        deviceHexId: hex,
        osParamName: '',
        osVersion: '14',
        modelParamName: '',
        deviceModel: '',
        cookieMode: 'none',
        cookieValue: '',
        bootstrapHeaders: {
          userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36',
        },
        defaultStreamHeaders: undefined,
        includePlayableWebviews: false,
        showServerNotifications: false,
      };
    }

    return {
      presetId,
      endpointUrl: '',
      deviceParamName: 'device',
      deviceHexId: hex,
      osParamName: 'android',
      osVersion: '14',
      modelParamName: 'model',
      deviceModel: 'Google Pixel 8',
      cookieMode: 'static_value',
      cookieValue: 'Update=1763997662',
      bootstrapHeaders: {
        userAgent: 'Android Vinebre Software',
        referer: 'https://www.digitalturbine.com/',
      },
      defaultStreamHeaders: {
        userAgent: 'APlayer/9.0 (Linux; Android {os}) ExoPlayer/1.0',
      },
      includePlayableWebviews: false,
      showServerNotifications: false,
    };
  }

  static applyPreset(
    current: JsonPortalSourceConfig,
    presetId: JsonPortalPresetId
  ): JsonPortalSourceConfig {
    const base = this.createDefaultConfig(presetId);
    return {
      ...base,
      presetId,
      endpointUrl: current.endpointUrl,
      deviceHexId: this.validateDeviceHexId(current.deviceHexId)
        ? current.deviceHexId.toLowerCase()
        : base.deviceHexId,
      includePlayableWebviews: current.includePlayableWebviews,
      showServerNotifications: current.showServerNotifications,
    };
  }

  static resolveCookieHeader(
    config: JsonPortalSourceConfig,
    nowEpochSec: number = Math.floor(Date.now() / 1000)
  ): string | undefined {
    if (config.cookieMode === 'none') return undefined;
    if (config.cookieMode === 'dynamic_epoch') {
      return `Update=${nowEpochSec}`;
    }
    const raw = (config.cookieValue || '').trim();
    if (!raw) {
      return config.cookieMode === 'static_value' ? 'Update=1763997662' : undefined;
    }
    return raw.replace(/\{(?:epoch|now)\}/gi, String(nowEpochSec));
  }

  static resolveBootstrapHeaders(
    config: JsonPortalSourceConfig,
    nowEpochSec?: number
  ): StreamHttpHeaders {
    const cookie = this.resolveCookieHeader(config, nowEpochSec);
    return this.cleanHeaders({
      ...config.bootstrapHeaders,
      cookie: cookie || config.bootstrapHeaders?.cookie,
    });
  }

  static resolveDefaultStreamHeaders(config: JsonPortalSourceConfig): StreamHttpHeaders | undefined {
    if (!config.defaultStreamHeaders) return undefined;
    const osVer = (config.osVersion || '14').trim() || '14';
    const ua = config.defaultStreamHeaders.userAgent
      ? config.defaultStreamHeaders.userAgent.replace(/\{(?:os|android)\}/gi, osVer)
      : undefined;
    const cleaned = this.cleanHeaders({
      ...config.defaultStreamHeaders,
      userAgent: ua,
    });
    return this.hasCustomHeaders(cleaned) ? cleaned : undefined;
  }

  /**
   * Builds the exact encoded Stage 1 GET URL using strict `%20` percent-encoding (`encodeURIComponent`)
   * so spaces in `model=Google Pixel 8` become `model=Google%20Pixel%208` rather than `+`.
   */
  static buildBootstrapUrl(config: JsonPortalSourceConfig): string {
    const rawEndpoint = (config.endpointUrl || '').trim();
    if (!rawEndpoint) return '';

    const pairs: string[] = [];
    const addParam = (key?: string, val?: string) => {
      const k = (key || '').trim();
      const v = (val || '').trim();
      if (k && v) {
        pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
      }
    };

    if (config.deviceParamName.trim()) {
      const hex = (config.deviceHexId || '').trim().toLowerCase();
      addParam(config.deviceParamName, hex);
    }
    if (config.osParamName.trim()) {
      addParam(config.osParamName, config.osVersion);
    }
    if (config.modelParamName.trim()) {
      addParam(config.modelParamName, config.deviceModel);
    }

    if (config.extraQueryParams) {
      for (const [k, v] of Object.entries(config.extraQueryParams)) {
        addParam(k, v);
      }
    }

    if (pairs.length === 0) {
      return this.sanitizeSignedStreamUrl(rawEndpoint, true);
    }

    const sanitizedBase = this.sanitizeSignedStreamUrl(rawEndpoint, true);
    const sep = sanitizedBase.includes('?') ? '&' : '?';
    return `${sanitizedBase}${sep}${pairs.join('&')}`;
  }

  static buildBootstrapRequestPreview(
    config: JsonPortalSourceConfig,
    nowEpochSec?: number
  ): { url: string; headers: Record<string, string> } {
    const url = this.buildBootstrapUrl({
      ...config,
      endpointUrl: config.endpointUrl.trim() || 'https://portal.example.com/config.php',
    });
    const resolved = this.resolveBootstrapHeaders(config, nowEpochSec);
    const headers: Record<string, string> = {};
    if (resolved.userAgent) headers['User-Agent'] = resolved.userAgent;
    if (resolved.referer) headers['Referer'] = resolved.referer;
    if (resolved.origin) headers['Origin'] = resolved.origin;
    if (resolved.cookie) headers['Cookie'] = resolved.cookie;
    if (resolved.xForwardedFor) headers['X-Forwarded-For'] = resolved.xForwardedFor;
    if (resolved.customHeaders) {
      for (const [k, v] of Object.entries(resolved.customHeaders)) {
        headers[k] = v;
      }
    }
    return { url, headers };
  }

  /**
   * Safely replaces raw ASCII spaces (`0x20`) in URL path/query segments with `%20`
   * without re-serializing query parameters (`+`, `=`, `/`, `&`) so HMAC signatures stay valid.
   */
  static sanitizeSignedStreamUrl(rawUrl: string, enabled = true): string {
    if (!rawUrl) return '';
    const trimmed = rawUrl.trim();
    if (!enabled) return trimmed;
    const match = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]+)([\s\S]*)$/);
    if (!match) {
      return trimmed.replace(/ /g, '%20');
    }
    return match[1] + match[2].replace(/ /g, '%20');
  }

  static cleanHeaders(headers?: StreamHttpHeaders): StreamHttpHeaders {
    if (!headers) return {};
    const out: StreamHttpHeaders = {};
    if (headers.userAgent?.trim()) out.userAgent = headers.userAgent.trim();
    if (headers.referer?.trim()) out.referer = headers.referer.trim();
    if (headers.origin?.trim()) out.origin = headers.origin.trim();
    if (headers.cookie?.trim()) out.cookie = headers.cookie.trim();
    if (headers.xForwardedFor?.trim()) out.xForwardedFor = headers.xForwardedFor.trim();
    if (headers.customHeaders) {
      const custom: Record<string, string> = {};
      for (const [k, v] of Object.entries(headers.customHeaders)) {
        const ck = k.trim();
        const cv = typeof v === 'string' ? v.trim() : '';
        if (ck && cv && !/[\r\n]/.test(ck) && !/[\r\n]/.test(cv)) {
          custom[ck] = cv;
        }
      }
      if (Object.keys(custom).length > 0) out.customHeaders = custom;
    }
    return out;
  }

  static hasCustomHeaders(headers?: StreamHttpHeaders): boolean {
    if (!headers) return false;
    return Boolean(
      headers.userAgent ||
        headers.referer ||
        headers.origin ||
        headers.cookie ||
        headers.xForwardedFor ||
        (headers.customHeaders && Object.keys(headers.customHeaders).length > 0)
    );
  }

  static mergeStreamHeaders(
    base?: StreamHttpHeaders,
    override?: StreamHttpHeaders
  ): StreamHttpHeaders | undefined {
    if (!base && !override) return undefined;
    const mergedCustom = {
      ...(base?.customHeaders || {}),
      ...(override?.customHeaders || {}),
    };
    const merged = this.cleanHeaders({
      userAgent: override?.userAgent || base?.userAgent,
      referer: override?.referer || base?.referer,
      origin: override?.origin || base?.origin,
      cookie: override?.cookie || base?.cookie,
      xForwardedFor: override?.xForwardedFor || base?.xForwardedFor,
      customHeaders: Object.keys(mergedCustom).length > 0 ? mergedCustom : undefined,
    });
    return this.hasCustomHeaders(merged) ? merged : undefined;
  }

  static diffFromDefaultHeaders(
    itemHeaders?: StreamHttpHeaders,
    defaultHeaders?: StreamHttpHeaders
  ): StreamHttpHeaders | undefined {
    const cleaned = this.cleanHeaders(itemHeaders);
    if (!this.hasCustomHeaders(cleaned)) return undefined;
    if (!defaultHeaders) return cleaned;

    const diff: StreamHttpHeaders = {};
    if (cleaned.userAgent && cleaned.userAgent !== defaultHeaders.userAgent) {
      diff.userAgent = cleaned.userAgent;
    }
    if (cleaned.referer && cleaned.referer !== defaultHeaders.referer) {
      diff.referer = cleaned.referer;
    }
    if (cleaned.origin && cleaned.origin !== defaultHeaders.origin) {
      diff.origin = cleaned.origin;
    }
    if (cleaned.cookie && cleaned.cookie !== defaultHeaders.cookie) {
      diff.cookie = cleaned.cookie;
    }
    if (cleaned.xForwardedFor && cleaned.xForwardedFor !== defaultHeaders.xForwardedFor) {
      diff.xForwardedFor = cleaned.xForwardedFor;
    }
    if (cleaned.customHeaders) {
      const customDiff: Record<string, string> = {};
      for (const [k, v] of Object.entries(cleaned.customHeaders)) {
        if (defaultHeaders.customHeaders?.[k] !== v) {
          customDiff[k] = v;
        }
      }
      if (Object.keys(customDiff).length > 0) {
        diff.customHeaders = customDiff;
      }
    }
    return this.hasCustomHeaders(diff) ? diff : undefined;
  }

  static resolveEffectiveChannelHeaders(
    item: { sourceId?: string; streamHeaders?: StreamHttpHeaders } | null | undefined,
    playlists?: PlaylistSource[]
  ): StreamHttpHeaders | undefined {
    if (!item) return undefined;
    const sourceDefaults =
      item.sourceId && Array.isArray(playlists)
        ? playlists.find((p) => p.id === item.sourceId)?.defaultStreamHeaders
        : undefined;
    return this.mergeStreamHeaders(sourceDefaults, item.streamHeaders);
  }

  /**
   * Parses `#EXTVLCOPT:` and `#KODIPROP:inputstream.adaptive.stream_headers=` lines in M3U playlists.
   */
  static parseM3uHeaderDirective(
    line: string,
    existing?: StreamHttpHeaders
  ): StreamHttpHeaders | undefined {
    const trimmed = line.trim();
    const upper = trimmed.toUpperCase();
    const next: StreamHttpHeaders = {
      ...(existing || {}),
      customHeaders: existing?.customHeaders ? { ...existing.customHeaders } : undefined,
    };

    if (upper.startsWith('#EXTVLCOPT:')) {
      const rest = trimmed.slice(11).trim();
      const eqIdx = rest.indexOf('=');
      if (eqIdx !== -1) {
        const key = rest.slice(0, eqIdx).trim().toLowerCase();
        const val = rest.slice(eqIdx + 1).trim();
        if (val) {
          if (key === 'http-user-agent') next.userAgent = val;
          else if (key === 'http-referrer' || key === 'http-referer') next.referer = val;
          else if (key === 'http-origin') next.origin = val;
          else if (key === 'http-cookie') next.cookie = val;
          else if (key === 'http-x-forwarded-for') next.xForwardedFor = val;
        }
      }
    } else if (upper.startsWith('#KODIPROP:')) {
      const rest = trimmed.slice(10).trim();
      const lowerRest = rest.toLowerCase();
      if (lowerRest.startsWith('inputstream.adaptive.stream_headers=')) {
        const headerQuery = rest.slice('inputstream.adaptive.stream_headers='.length).trim();
        this.applyKeyValueHeaderPairs(headerQuery, next);
      }
    }

    const cleaned = this.cleanHeaders(next);
    return this.hasCustomHeaders(cleaned) ? cleaned : existing;
  }

  /**
   * Extracts Kodi / IPTV pipe header syntax (`https://cdn/live.m3u8|User-Agent=...&Referer=...`).
   */
  static extractPipeHeadersFromUrl(
    rawUrl: string,
    existing?: StreamHttpHeaders
  ): { cleanUrl: string; streamHeaders?: StreamHttpHeaders } {
    const pipeIdx = rawUrl.indexOf('|');
    if (pipeIdx === -1) {
      return {
        cleanUrl: rawUrl.trim(),
        streamHeaders: existing,
      };
    }

    const cleanUrl = rawUrl.slice(0, pipeIdx).trim();
    const headerTail = rawUrl.slice(pipeIdx + 1).trim();
    if (!headerTail) {
      return { cleanUrl, streamHeaders: existing };
    }

    const next: StreamHttpHeaders = {
      ...(existing || {}),
      customHeaders: existing?.customHeaders ? { ...existing.customHeaders } : undefined,
    };
    this.applyKeyValueHeaderPairs(headerTail, next);

    const cleaned = this.cleanHeaders(next);
    return {
      cleanUrl,
      streamHeaders: this.hasCustomHeaders(cleaned) ? cleaned : existing,
    };
  }

  private static applyKeyValueHeaderPairs(queryLike: string, target: StreamHttpHeaders) {
    const pairs = queryLike.split('&');
    for (const pair of pairs) {
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const rawK = pair.slice(0, eq).trim();
      let rawV = pair.slice(eq + 1).trim();
      try {
        if (rawV.includes('%')) rawV = decodeURIComponent(rawV);
      } catch {
        // Keep raw value if unencoded '%' exists
      }
      this.assignNamedHeader(target, rawK, rawV);
    }
  }

  private static assignNamedHeader(target: StreamHttpHeaders, key: string, value: string) {
    const k = key.trim();
    const v = value.trim();
    if (!k || !v) return;
    const lower = k.toLowerCase();
    if (lower === 'user-agent' || lower === 'user_agent') target.userAgent = v;
    else if (lower === 'referer' || lower === 'referrer') target.referer = v;
    else if (lower === 'origin') target.origin = v;
    else if (lower === 'cookie') target.cookie = v;
    else if (lower === 'x-forwarded-for') target.xForwardedFor = v;
    else {
      if (!target.customHeaders) target.customHeaders = {};
      target.customHeaders[k] = v;
    }
  }

  private static pickCleanText(...candidates: unknown[]): string {
    for (const cand of candidates) {
      if (cand === null || cand === undefined || typeof cand === 'object' || typeof cand === 'boolean') {
        continue;
      }
      const cleaned = String(cand)
        .replace(/<[^>]*>/g, ' ')
        .replace(/[\x00-\x1f\x7f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned) return cleaned;
    }
    return '';
  }

  static isOpaquePlaceholderName(rawName: string, rawId?: string): boolean {
    const clean = (rawName || '').trim();
    if (!clean) return true;
    if (/^(?:ch|channel|kanali|canal)\s*#?\s*\d+$/i.test(clean)) return true;
    if (/^(?:kool|backup|mirror|server\s*\d*)$/i.test(clean)) return true;
    if (/^(?:tuk|dami|sg|vave|iko|ndeshjes|ndeshjet)\d+$/i.test(clean)) return true;
    if (
      rawId &&
      clean === clean.toLowerCase() &&
      clean === rawId.trim().toLowerCase() &&
      /^[a-z]{1,6}\d*$/.test(clean)
    ) {
      return true;
    }
    return false;
  }

  private static extractDescriptiveSlugFromUrl(urlStr: string): string {
    try {
      const parsed = new URL(urlStr);
      const segments = parsed.pathname
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean);
      if (segments.length === 0) return '';
      const rawLast = decodeURIComponent(segments[segments.length - 1]).replace(
        /\.(?:m3u8|m3u|ts|mpd|mp4|js|php|smil|stream|mp3|aac)$/i,
        ''
      );
      const clean = rawLast.replace(/^smil:/i, '').replace(/[_-]+/g, ' ').trim();
      if (!clean || clean.length < 3 || clean.length > 32) return '';
      if (
        /^(?:index|playlist\d*|master|live|mono|stream|manifest|out|default|listen|play|video|audio|\d+)$/i.test(
          clean
        )
      ) {
        return '';
      }
      // Reject random mixed-case token hashes such as `6bC989Cx9x` or `84U3Nw8MhE`
      const hasDigit = /\d/.test(clean);
      const hasUpper = /[A-Z]/.test(clean);
      const hasLower = /[a-z]/.test(clean);
      if (!clean.includes(' ') && clean.length >= 8 && hasDigit && hasUpper && hasLower) {
        return '';
      }
      if (/^[a-f0-9]{8,}$/i.test(clean)) return '';
      return clean
        .split(/\s+/)
        .map((w) => (w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ');
    } catch {
      return '';
    }
  }

  static isLikelyAudioStreamUrl(urlStr: string, groupName = '', channelName = ''): boolean {
    const lowerGroup = (groupName || '').toLowerCase();
    if (lowerGroup.includes('radio') || lowerGroup === 'audio') return true;

    const lowerUrl = (urlStr || '').toLowerCase();
    const pathOnly = lowerUrl.split('?')[0];
    if (
      /\.(?:mp3|aac|ogg|opus|flac|nsv)$/.test(pathOnly) ||
      pathOnly.endsWith('/;') ||
      pathOnly.includes(';stream') ||
      lowerUrl.includes('mp=/stream') ||
      lowerUrl.includes('mp=/;stream') ||
      /:(?:8000|8010|8040|8088|8555|8824|9504|10030)\//.test(lowerUrl) ||
      /(?:^https?:\/\/radio\.|radiostreaming\.|myradiostream\.|shoutca\.st|voscast\.com|zeno\.fm|radio\.co\/)/.test(
        lowerUrl
      )
    ) {
      return true;
    }

    const upperName = (channelName || '').toUpperCase();
    if (
      (upperName.startsWith('RADIO ') || upperName.endsWith(' RADIO') || upperName.endsWith(' FM')) &&
      !lowerGroup.includes('movie') &&
      !lowerGroup.includes('sport')
    ) {
      return true;
    }
    return false;
  }

  static isEphemeralSignedStreamUrl(urlStr: string): boolean {
    if (!urlStr) return false;
    return /[?&](?:signature|sig|token|wmsAuthSign|hdnts)=/i.test(urlStr) && /[?&](?:time|exp|expires|cip)=/i.test(urlStr);
  }

  /**
   * Finds a matching backup/mirror channel (e.g. `(B)`, `(Backup)`, `(KOOL)`) for an offline channel.
   */
  static findBackupChannel(current: Channel | null | undefined, allChannels: Channel[]): Channel | undefined {
    if (!current || !Array.isArray(allChannels) || allChannels.length === 0) return undefined;
    const normalizeBaseName = (name: string): string =>
      (name || '')
        .replace(/\((?:a|b|backup|mirror|kool|hd|fhd|sd|uhd|4k)\)/gi, '')
        .replace(/\b(?:backup|mirror)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const targetBase = normalizeBaseName(current.name);
    if (!targetBase) return undefined;

    const candidates = allChannels.filter(
      (ch) =>
        ch.id !== current.id &&
        ch.streamUrl !== current.streamUrl &&
        normalizeBaseName(ch.name) === targetBase
    );
    if (candidates.length === 0) return undefined;

    const score = (ch: Channel): number => {
      let s = 0;
      if (ch.sourceId === current.sourceId) s += 4;
      if (/\((?:b|backup|kool|mirror)\)/i.test(ch.name)) s += 2;
      return s;
    };
    candidates.sort((a, b) => score(b) - score(a));
    return candidates[0];
  }

  static isPortalCatalogStale(
    source: PlaylistSource | undefined,
    sourceChannels?: Channel[],
    maxAgeMs = 4 * 60 * 1000
  ): boolean {
    if (!source || source.type !== 'json_api' || !source.enabled) return false;
    const age = Date.now() - (source.lastUpdated || 0);
    if (age >= 30 * 60 * 1000) return true;
    if (age < maxAgeMs) return false;
    if (!sourceChannels || sourceChannels.length === 0) return true;
    return sourceChannels.some((ch) => this.isEphemeralSignedStreamUrl(ch.streamUrl));
  }

  private static mapGuideCategoryToGroup(categorySlug?: string): string {
    const clean = (categorySlug || '').trim().toLowerCase();
    if (!clean) return '';
    return GUIDE_CATEGORY_LABELS[clean] || normalizeGroupName(clean);
  }

  static parsePortalJsonPayload(
    payload: unknown,
    config: JsonPortalSourceConfig,
    sourceId?: string,
    guideMetadata?: PortalGuideMetadataMap
  ): JsonPortalParseResult {
    const root: Record<string, any> =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, any>)
        : { channels: Array.isArray(payload) ? payload : [] };

    const rawChannels: any[] = Array.isArray(root.channels)
      ? root.channels
      : Array.isArray(root.streams)
      ? root.streams
      : Array.isArray(root.list)
      ? root.list
      : Array.isArray(root.items)
      ? root.items
      : [];

    const guideMap: PortalGuideMetadataMap =
      guideMetadata && typeof guideMetadata === 'object'
        ? guideMetadata
        : root.guideMetadata && typeof root.guideMetadata === 'object'
        ? (root.guideMetadata as PortalGuideMetadataMap)
        : {};

    // Index raw channels by `id` so backup/mirror entries (e.g. `k-fthriller` -> `fthriller`) can resolve base metadata
    const rawEntryById = new Map<string, any>();
    for (const item of rawChannels) {
      if (item && typeof item === 'object' && item.id !== undefined && item.id !== null) {
        const eid = String(item.id).trim();
        if (eid && !rawEntryById.has(eid)) {
          rawEntryById.set(eid, item);
        }
      }
    }

    const resolveBaseTitleAndMeta = (targetId: string): {
      name: string;
      logo: string;
      group: string;
    } => {
      const gHit = guideMap[targetId] || guideMap[targetId.toLowerCase()];
      const knownHit = KNOWN_PORTAL_ID_FALLBACKS[targetId.toLowerCase()];
      const baseEntry = rawEntryById.get(targetId);
      const baseRawName = baseEntry
        ? this.pickCleanText(
            baseEntry.name,
            baseEntry.title,
            baseEntry.channel_name,
            baseEntry.tvg_name,
            baseEntry.label
          )
        : '';

      const resolvedName =
        (gHit?.name && gHit.name.trim()) ||
        (knownHit?.name) ||
        (!this.isOpaquePlaceholderName(baseRawName, targetId) ? baseRawName : '') ||
        '';
      const resolvedLogo =
        (gHit?.logo && gHit.logo.trim()) ||
        (baseEntry ? this.pickCleanText(baseEntry.logo, baseEntry.icon, baseEntry.stream_icon, baseEntry.tvg_logo) : '');
      const resolvedGroup =
        this.mapGuideCategoryToGroup(gHit?.category) ||
        knownHit?.group ||
        (baseEntry ? this.pickCleanText(baseEntry.category, baseEntry.group, baseEntry.group_title) : '');

      return { name: resolvedName, logo: resolvedLogo, group: resolvedGroup };
    };

    const defaultHeaders = this.resolveDefaultStreamHeaders(config);
    const channels: Channel[] = [];
    const movies: VodItem[] = [];
    const series: VodItem[] = [];
    const groupsSet = new Set<string>();
    let hasEphemeralSignedStreams = false;

    let chNum = 1;

    const pushPlayableEntry = (entry: any, fallbackCategory?: string) => {
      if (!entry || typeof entry !== 'object') return;
      const rawStreamUrl = this.pickCleanText(
        entry.url,
        entry.stream_url,
        entry.streamUrl,
        entry.link,
        entry.src
      );
      if (!rawStreamUrl) return;

      const { cleanUrl, streamHeaders: pipeHeaders } = this.extractPipeHeadersFromUrl(rawStreamUrl);
      let resolvedCleanUrl = cleanUrl;
      if (resolvedCleanUrl && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(resolvedCleanUrl) && config.endpointUrl) {
        try {
          resolvedCleanUrl = new URL(
            this.sanitizeSignedStreamUrl(resolvedCleanUrl, true),
            this.sanitizeSignedStreamUrl(config.endpointUrl, true)
          ).toString();
        } catch {
          // Keep original string if base URL is invalid
        }
      }
      const sanitizedUrl = this.sanitizeSignedStreamUrl(resolvedCleanUrl, true);
      if (!/^https?:\/\//i.test(sanitizedUrl)) return;

      if (!hasEphemeralSignedStreams && this.isEphemeralSignedStreamUrl(sanitizedUrl)) {
        hasEphemeralSignedStreams = true;
      }

      const rawId =
        entry.id !== undefined && entry.id !== null ? String(entry.id).trim() : '';
      const rawCandidateName = this.pickCleanText(
        entry.name,
        entry.title,
        entry.channel_name,
        entry.tvg_name,
        entry.stream_display_name,
        entry.label,
        entry.nombre,
        entry.titulo
      );

      const directGuide = rawId ? guideMap[rawId] || guideMap[rawId.toLowerCase()] : undefined;
      const knownIdMeta = rawId ? KNOWN_PORTAL_ID_FALLBACKS[rawId.toLowerCase()] : undefined;

      let clarifiedName = '';
      let inheritedLogo = '';
      let inheritedGroup = '';

      // 1. Authoritative WebView Guide match (`go:<id>`) when raw name is missing or opaque (`CH01`, `CH57`, etc.)
      if (directGuide?.name && this.isOpaquePlaceholderName(rawCandidateName, rawId)) {
        clarifiedName = directGuide.name.trim();
      }

      // 2. Mirror / backup channel IDs (`k-<baseId>` e.g. `k-fthriller` -> `FILM THRILLER (KOOL)`)
      if (!clarifiedName && rawId) {
        const koolMirrorMatch = /^k-(.+)$/i.exec(rawId);
        if (koolMirrorMatch) {
          const baseMeta = resolveBaseTitleAndMeta(koolMirrorMatch[1]);
          if (baseMeta.name) {
            const suffix =
              rawCandidateName && rawCandidateName.toUpperCase() !== baseMeta.name.toUpperCase()
                ? rawCandidateName.toUpperCase()
                : 'Backup';
            clarifiedName = `${baseMeta.name} (${suffix})`;
            inheritedLogo = baseMeta.logo;
            inheritedGroup = baseMeta.group;
          }
        } else {
          // Repeated-digit backup IDs (`bbvk11` -> `bbvk1`, `bbvk22` -> `bbvk2`)
          const dupDigitMatch = /^([a-z]+)(\d)\2$/i.exec(rawId);
          if (dupDigitMatch && this.isOpaquePlaceholderName(rawCandidateName, rawId)) {
            const baseMeta = resolveBaseTitleAndMeta(`${dupDigitMatch[1]}${dupDigitMatch[2]}`);
            if (baseMeta.name) {
              const cleanedBase = baseMeta.name.replace(/\s*\(A\)\s*$/i, '').trim();
              clarifiedName = `${cleanedBase} (B)`;
              inheritedLogo = baseMeta.logo;
              inheritedGroup = baseMeta.group;
            }
          }
        }
      }

      // 3. Known structured portal IDs & event feed series (`bb1al`, `ferma1`, `dami1..8`, `sg1..8`, `tuk1..8`, `ndeshjes1..4`)
      if (!clarifiedName && this.isOpaquePlaceholderName(rawCandidateName, rawId)) {
        if (knownIdMeta) {
          clarifiedName = knownIdMeta.name;
          inheritedGroup = inheritedGroup || knownIdMeta.group;
        } else {
          const probeToken = rawId || rawCandidateName;
          for (const pat of FEED_PREFIX_PATTERNS) {
            const m = pat.regex.exec(probeToken);
            if (m) {
              clarifiedName = pat.formatName(m);
              inheritedGroup = inheritedGroup || pat.group;
              break;
            }
          }
        }
      }

      // 4. URL filename or ID humanizer if still empty or opaque (`CH01` with `topchannel.m3u8` / `id: "kks"`)
      if (!clarifiedName) {
        if (!this.isOpaquePlaceholderName(rawCandidateName, rawId)) {
          clarifiedName = rawCandidateName;
        } else {
          const urlSlug = this.extractDescriptiveSlugFromUrl(sanitizedUrl);
          if (urlSlug) {
            clarifiedName = urlSlug;
          } else if (rawCandidateName && rawId && rawCandidateName.toLowerCase() !== rawId.toLowerCase()) {
            clarifiedName = `${rawCandidateName} (${rawId.toUpperCase()})`;
          } else if (rawCandidateName) {
            clarifiedName = rawCandidateName;
          } else if (rawId && !/^\d+$/.test(rawId)) {
            clarifiedName = rawId.toUpperCase();
          } else {
            clarifiedName = `Channel ${chNum}`;
          }
        }
      }

      const rawGroup = this.pickCleanText(
        entry.category,
        entry.group,
        entry.group_title,
        this.mapGuideCategoryToGroup(directGuide?.category),
        inheritedGroup,
        fallbackCategory
      );
      const group = normalizeGroupName(rawGroup) || inferChannelGroup(clarifiedName, 'General');
      const logo = this.pickCleanText(
        entry.logo,
        entry.icon,
        entry.stream_icon,
        entry.tvg_logo,
        directGuide?.logo,
        inheritedLogo
      );

      const itemHeaders: StreamHttpHeaders = { ...(pipeHeaders || {}) };
      const customUa = this.pickCleanText(
        entry.custom_user_agent,
        entry.user_agent,
        entry.userAgent
      );
      if (customUa) {
        itemHeaders.userAgent = customUa;
      }

      if (entry.headers && typeof entry.headers === 'object') {
        for (const [hk, hv] of Object.entries(entry.headers)) {
          if (typeof hv === 'string' && hv.trim()) {
            this.assignNamedHeader(itemHeaders, hk, hv);
          }
        }
      }

      const effectiveItemHeaders = this.mergeStreamHeaders(defaultHeaders, itemHeaders);
      const storedDiffHeaders = sourceId
        ? this.diffFromDefaultHeaders(effectiveItemHeaders, defaultHeaders)
        : effectiveItemHeaders;

      const isAudioOnly = this.isLikelyAudioStreamUrl(sanitizedUrl, group, clarifiedName);
      const lowerCombo = `${clarifiedName} ${group}`.toLowerCase();
      const resolution: Channel['resolution'] = isAudioOnly
        ? 'SD'
        : lowerCombo.includes('4k') || lowerCombo.includes('uhd') || lowerCombo.includes('2160p')
        ? '4K'
        : lowerCombo.includes('720p') || lowerCombo.includes('sd')
        ? '720p'
        : '1080p';
      const hdr: Channel['hdr'] = isAudioOnly
        ? 'SDR'
        : lowerCombo.includes('dolby vision')
        ? 'DolbyVision'
        : lowerCombo.includes('hlg')
        ? 'HLG'
        : lowerCombo.includes('hdr')
        ? 'HDR10'
        : 'SDR';

      const explicitNum = Number(entry.num || entry.number || entry.tvg_chno);
      const finalNum = Number.isFinite(explicitNum) && explicitNum > 0 ? explicitNum : chNum;

      const isAdult =
        Number(entry.is_adult) === 1 ||
        entry.is_adult === '1' ||
        isIntrinsicAdultText(group) ||
        isIntrinsicAdultText(clarifiedName);

      channels.push({
        id: `jp-${sourceId || 'src'}-${String(entry.id ?? chNum)}-${chNum}`,
        num: finalNum,
        name: clarifiedName,
        logo: logo || undefined,
        group,
        streamUrl: sanitizedUrl,
        sourceId,
        streamHeaders: storedDiffHeaders,
        portalChannelId: rawId || undefined,
        isAudioOnly: isAudioOnly || undefined,
        ...(isAdult ? { isAdult: true } : {}),
        epgId:
          entry.epg_id || entry.tvg_id
            ? String(entry.epg_id || entry.tvg_id)
            : rawId || undefined,
        resolution,
        hdr,
        codec: isAudioOnly ? 'Audio Stream' : resolution === '4K' ? 'HEVC / H.265' : 'H.264 / AVC',
        audioCodec: isAudioOnly
          ? 'MP3 / AAC Stereo'
          : resolution === '4K'
          ? 'E-AC3 Atmos'
          : 'AAC Stereo',
        bitrateKbps: isAudioOnly
          ? 192
          : resolution === '4K'
          ? 18500
          : resolution === '720p'
          ? 3600
          : 6400,
        fps: isAudioOnly ? 0 : resolution === '4K' ? 60 : 50,
        isFavorite: false,
      });

      groupsSet.add(group);
      chNum++;
    };

    for (const item of rawChannels) {
      pushPlayableEntry(item);
    }

    // Optional extraction of direct playable streams from `webviews[]` (ads & splashscreen stay suppressed)
    if (config.includePlayableWebviews && Array.isArray(root.webviews)) {
      for (const wv of root.webviews) {
        const candidateUrl = String(wv?.url || wv?.stream_url || wv?.link || '').trim();
        if (/\.(m3u8|ts|mp4|mpd)(\?|$)/i.test(candidateUrl)) {
          pushPlayableEntry(wv, 'Web Streams');
        }
      }
    }

    let serverNotification: string | undefined;
    if (config.showServerNotifications && root.notifications) {
      if (typeof root.notifications === 'string' && root.notifications.trim()) {
        serverNotification = root.notifications.trim();
      } else if (Array.isArray(root.notifications) && root.notifications.length > 0) {
        const first = root.notifications[0];
        serverNotification =
          typeof first === 'string'
            ? first.trim()
            : String(first?.message || first?.title || first?.text || '').trim() || undefined;
      } else if (typeof root.notifications === 'object') {
        serverNotification =
          String(
            root.notifications.message || root.notifications.title || root.notifications.text || ''
          ).trim() || undefined;
      }
    }

    return {
      channels,
      movies,
      series,
      groups: Array.from(groupsSet),
      defaultStreamHeaders: defaultHeaders,
      serverNotification,
      hasEphemeralSignedStreams,
    };
  }

  /**
   * Executes Stage 1 authenticated JSON bootstrap through the local companion/dev proxy
   * (including automatic companion WebView `go:<id>` guide metadata enrichment)
   * and normalizes Stage 2 channel definitions & headers.
   */
  static async fetchAndParsePortal(
    config: JsonPortalSourceConfig,
    transport: ProxyTransportSettings = DEFAULT_PROXY_TRANSPORT,
    lanPort = 8080,
    signal?: AbortSignal,
    sourceId?: string,
    options?: { disablePublicDnsFallback?: boolean; skipGuideEnrichment?: boolean }
  ): Promise<JsonPortalParseResult> {
    const bootstrapUrl = this.buildBootstrapUrl(config);
    if (!bootstrapUrl) {
      throw new Error('Portal endpoint URL is required.');
    }

    const headers = this.resolveBootstrapHeaders(config);
    const bodyPayload = JSON.stringify({
      url: bootstrapUrl,
      headers,
      transport,
      disablePublicDnsFallback: Boolean(options?.disablePublicDnsFallback),
      skipGuideEnrichment: Boolean(options?.skipGuideEnrichment),
    });

    const isFileOrigin =
      typeof window !== 'undefined' && window.location.protocol === 'file:';
    const endpoints = isFileOrigin
      ? [`http://127.0.0.1:${lanPort}/api/json-portal/bootstrap`]
      : [
          '/api/json-portal/bootstrap',
          `http://127.0.0.1:${lanPort}/api/json-portal/bootstrap`,
        ];

    let lastError: Error | null = null;

    for (const ep of endpoints) {
      try {
        const res = await fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: bodyPayload,
          signal,
        });

        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          const msg =
            json?.error || `Bootstrap request failed with HTTP ${res.status}`;
          const proxyErr = new Error(msg);
          // If an active proxy endpoint responded with a structured JSON error (e.g. 403 SSRF_BLOCKED or 502 upstream error),
          // surface it directly rather than masking it behind a fallback loopback connection error.
          if (json && typeof json.error === 'string' && res.status !== 404) {
            throw Object.assign(proxyErr, { definitiveProxyError: true });
          }
          throw proxyErr;
        }

        return this.parsePortalJsonPayload(
          json.data,
          config,
          sourceId,
          json.guideMetadata as PortalGuideMetadataMap | undefined
        );
      } catch (err: unknown) {
        if (signal?.aborted) {
          throw new Error('Parsing cancelled by user');
        }
        if (err && typeof err === 'object' && (err as { definitiveProxyError?: boolean }).definitiveProxyError) {
          throw err instanceof Error ? err : new Error(String(err));
        }
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }

    throw lastError || new Error('Unable to reach local proxy service for JSON Portal bootstrap.');
  }
}
