import {
  AppSettings,
  DnsPresetOption,
  DnsProviderId,
  AntiBlockMode,
  StreamUserAgentId,
  StreamHttpHeaders,
  ProxyTransportSettings,
} from '../types/iptv';
import { DEFAULT_PROXY_TRANSPORT, JsonPortalService } from './JsonPortalService';

export interface ProxyLastDiagnostic {
  status: number;
  offline?: boolean;
  matchedPattern?: string;
  sniffedFormat?:
    | 'hls'
    | 'dash'
    | 'mpegts'
    | 'audio'
    | 'html'
    | 'passthrough'
    | 'offline'
    | 'error';
  errorCode?: string;
  error?: string;
  contentType?: string;
  finalUrl?: string;
  timestamp?: number;
}

export interface DnsCacheEntry {
  hostname: string;
  ip: string;
  ips: string[];
  provider: string;
  resolverIp: string;
  latencyMs: number;
  ttl: number;
  expiresAt: number;
  timestamp: number;
}

export interface DnsBenchmarkResult {
  id: DnsProviderId;
  name: string;
  primaryDns: string;
  secondaryDns: string;
  latencyMs: number | null;
  status: 'online' | 'unreachable';
  resolvedIp?: string;
}

export interface WebOsNetworkStatus {
  isInternetConnectionAvailable: boolean;
  connectionType: 'wifi' | 'wired' | 'unknown';
  ipAddress?: string;
  gateway?: string;
  netmask?: string;
  dns1?: string;
  dns2?: string;
  method?: string;
  lunaAvailable: boolean;
}

const DNS_CACHE_STORAGE_KEY = 'webos_iptv_dns_cache_v1';
const MAX_DNS_CACHE_ENTRIES = 250;

export const DNS_PRESETS: DnsPresetOption[] = [
  {
    id: 'cloudflare',
    name: 'Cloudflare 1.1.1.1 (Default)',
    badge: 'Fastest • Anti-ISP Block',
    primaryDns: '1.1.1.1',
    secondaryDns: '1.0.0.1',
    dohEndpoint: 'https://1.1.1.1/dns-query',
    description:
      'Ultra-low latency (~12ms) privacy-first resolver. Bypasses ISP IPTV domain blocking and accelerates stream handshakes.',
  },
  {
    id: 'google',
    name: 'Google Public DNS (8.8.8.8 / 4.4.4.4)',
    badge: 'Global CDN Standard',
    primaryDns: '8.8.8.8',
    secondaryDns: '8.8.4.4',
    dohEndpoint: 'https://8.8.8.8/resolve',
    description:
      'Google global anycast DNS (8.8.8.8 & 8.8.4.4 / 4.4.4.4). Maximum worldwide uptime and optimal CDN edge routing.',
  },
  {
    id: 'hybrid',
    name: 'Cloudflare + Google Hybrid',
    badge: 'Dual-Provider Redundancy',
    primaryDns: '1.1.1.1',
    secondaryDns: '8.8.8.8',
    dohEndpoint: 'https://1.1.1.1/dns-query',
    description:
      'Uses Cloudflare 1.1.1.1 as primary for speed with automatic instant failover to Google 8.8.8.8.',
  },
  {
    id: 'quad9',
    name: 'Quad9 Security (9.9.9.9)',
    badge: 'Swiss Privacy & Threat Block',
    primaryDns: '9.9.9.9',
    secondaryDns: '149.112.112.112',
    dohEndpoint: 'https://9.9.9.9:5053/dns-query',
    description:
      'Neutral Swiss foundation DNS with built-in malicious host filtering and zero IP logging.',
  },
  {
    id: 'adguard',
    name: 'AdGuard DNS (94.140.14.14)',
    badge: 'Ad & Tracker Shield',
    primaryDns: '94.140.14.14',
    secondaryDns: '94.140.15.15',
    dohEndpoint: 'https://94.140.14.14/dns-query',
    description:
      'Filters out telemetry, tracking, and ad domains embedded in third-party M3U playlists and EPG feeds.',
  },
  {
    id: 'system',
    name: 'TV System / Router Default',
    badge: 'OS DHCP Default',
    primaryDns: 'System DHCP',
    secondaryDns: 'Router DNS',
    dohEndpoint: '',
    description:
      'Uses the default DNS assigned by your home router or ISP without app-level DoH or resolver overrides.',
  },
  {
    id: 'custom',
    name: 'Custom DNS Server (IPv4 / DoH)',
    badge: 'Manual Configuration',
    primaryDns: '1.1.1.1',
    secondaryDns: '4.4.4.4',
    dohEndpoint: 'https://1.1.1.1/dns-query',
    description:
      'Specify any custom Primary & Secondary IPv4 DNS servers (e.g. 1.1.1.1, 4.4.4.4, 8.8.8.8, or private SmartDNS).',
  },
];

export class DnsService {
  private static cache: Map<string, DnsCacheEntry> = new Map();
  private static initialized = false;
  private static lunaKeepAliveHandle: any = null;
  private static registeredSids: Set<string> = new Set();
  private static activeSettings: {
    dnsProvider: DnsProviderId;
    primaryDns: string;
    secondaryDns: string;
    dohEndpoint: string;
    dnsEnabled: boolean;
    dnsOverHttps: boolean;
    dnsStreamProxy: boolean;
    antiBlockMode: AntiBlockMode;
    customRelayUrl: string;
    streamUserAgent: StreamUserAgentId;
    domainReplaceFrom: string;
    domainReplaceTo: string;
    lanPort: number;
    proxyTransport: ProxyTransportSettings;
  } = {
    dnsProvider: 'cloudflare',
    primaryDns: '1.1.1.1',
    secondaryDns: '8.8.8.8',
    dohEndpoint: 'https://1.1.1.1/dns-query',
    dnsEnabled: true,
    dnsOverHttps: true,
    dnsStreamProxy: false,
    antiBlockMode: 'smart',
    customRelayUrl: '',
    streamUserAgent: 'tivimate',
    domainReplaceFrom: '',
    domainReplaceTo: '',
    lanPort: 8080,
    proxyTransport: { ...DEFAULT_PROXY_TRANSPORT },
  };

  /**
   * Hydrate DNS cache and apply active settings on startup or settings change
   */
  static init(settings: AppSettings) {
    if (!this.initialized) {
      this.initialized = true;
      try {
        const raw = localStorage.getItem(DNS_CACHE_STORAGE_KEY);
        if (raw) {
          const parsed: DnsCacheEntry[] = JSON.parse(raw);
          const now = Date.now();
          for (const entry of parsed) {
            if (entry && entry.hostname && entry.expiresAt > now) {
              this.cache.set(entry.hostname.toLowerCase(), entry);
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
    }

    this.configure(settings);
  }

  /**
   * Update active DNS configuration and push to bundled webOS Node.js service
   */
  static configure(settings: AppSettings) {
    const provider = settings.dnsProvider || 'cloudflare';
    const preset = DNS_PRESETS.find((p) => p.id === provider) || DNS_PRESETS[0];

    this.activeSettings = {
      dnsProvider: provider,
      primaryDns: settings.primaryDns || preset.primaryDns || '1.1.1.1',
      secondaryDns: settings.secondaryDns || preset.secondaryDns || '8.8.8.8',
      dohEndpoint:
        settings.dohEndpoint !== undefined ? settings.dohEndpoint : preset.dohEndpoint,
      dnsEnabled: settings.dnsEnabled !== false && provider !== 'system',
      dnsOverHttps: settings.dnsOverHttps !== false,
      dnsStreamProxy: Boolean(settings.dnsStreamProxy),
      antiBlockMode: settings.antiBlockMode || (settings.dnsStreamProxy ? 'local_proxy' : 'smart'),
      customRelayUrl: (settings.customRelayUrl || '').trim(),
      streamUserAgent: settings.streamUserAgent || 'tivimate',
      domainReplaceFrom: (settings.domainReplaceFrom || '').trim(),
      domainReplaceTo: (settings.domainReplaceTo || '').trim(),
      lanPort: settings.lanPort || 8080,
      proxyTransport: {
        ...DEFAULT_PROXY_TRANSPORT,
        ...(settings.proxyTransport || {}),
      },
    };

    // Synchronize with local bundled Node.js service (calls dns.setServers in Node.js)
    this.syncWithBundledService().catch(() => {});
  }

  /**
   * Wakes and holds open `com.theiptvplayerpro.app.service` on real LG webOS TVs via Luna Bus
   * (`subscribe: true`) so `ActivityManager` never 5-second-kills `:8080` during live HLS streams.
   * Supports `window.webOS`, native `WebOSServiceBridge` (webOS 4+), and `PalmServiceBridge`.
   */
  static ensureBundledServiceAwake(): void {
    if (typeof window === 'undefined' || this.lunaKeepAliveHandle) return;
    const w = window as any;
    const serviceUri = 'luna://com.theiptvplayerpro.app.service/keepAlive';

    try {
      if (w.webOS?.service?.request) {
        this.lunaKeepAliveHandle = w.webOS.service.request(
          'luna://com.theiptvplayerpro.app.service',
          {
            method: 'keepAlive',
            parameters: { subscribe: true },
            onSuccess: () => {},
            onFailure: () => {
              this.lunaKeepAliveHandle = null;
            },
          }
        );
        return;
      }

      const BridgeCtor = w.WebOSServiceBridge || w.PalmServiceBridge;
      if (typeof BridgeCtor === 'function') {
        const bridge = new BridgeCtor();
        bridge.onservicecallback = () => {};
        bridge.call(serviceUri, JSON.stringify({ subscribe: true }));
        this.lunaKeepAliveHandle = bridge;
      }
    } catch {
      this.lunaKeepAliveHandle = null;
    }
  }

  static getActiveConfig() {
    return { ...this.activeSettings };
  }

  /**
   * Check if a string is already an IPv4 or IPv6 literal or localhost
   */
  static isIpOrLocal(hostname: string): boolean {
    if (!hostname) return true;
    const h = hostname.trim().toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) {
      return true;
    }
    // IPv4 check
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(h)) {
      return true;
    }
    // IPv6 check
    if (h.includes(':')) {
      return true;
    }
    return false;
  }

  /**
   * Normalizes shorthand DNS IPs (e.g. 4.4.4.4 -> also includes 8.8.4.4 for DoH & UDP fallback)
   */
  static getEffectiveDnsServers(primary?: string, secondary?: string): string[] {
    const p = (primary || this.activeSettings.primaryDns || '1.1.1.1').trim();
    const s = (secondary || this.activeSettings.secondaryDns || '8.8.8.8').trim();
    const list: string[] = [];

    const addIp = (ip: string) => {
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) && !list.includes(ip)) {
        list.push(ip);
      }
      // If user enters 4.4.4.4, include Google's 8.8.4.4 and Level3 4.2.2.4 as companion resolvers
      if (ip === '4.4.4.4') {
        if (!list.includes('8.8.4.4')) list.push('8.8.4.4');
        if (!list.includes('4.2.2.4')) list.push('4.2.2.4');
      }
    };

    addIp(p);
    addIp(s);
    if (list.length === 0) {
      list.push('1.1.1.1', '8.8.8.8');
    }
    return list;
  }

  /**
   * Direct-IP DoH endpoints corresponding to configured DNS servers.
   * Because these URLs use literal IP addresses (1.1.1.1, 8.8.8.8, etc.), they never
   * depend on the ISP's default DNS resolver.
   */
  private static getDirectIpDohTargets(overrideServerIp?: string): Array<{
    name: string;
    ip: string;
    url: (hostname: string) => string;
  }> {
    const targets: Array<{ name: string; ip: string; url: (h: string) => string }> = [];
    const servers = overrideServerIp
      ? this.getEffectiveDnsServers(overrideServerIp, '1.1.1.1')
      : this.getEffectiveDnsServers();

    for (const ip of servers) {
      if (ip === '1.1.1.1' || ip === '1.0.0.1') {
        targets.push({
          name: 'Cloudflare DoH',
          ip,
          url: (h) => `https://${ip}/dns-query?name=${encodeURIComponent(h)}&type=A`,
        });
      } else if (ip === '8.8.8.8' || ip === '8.8.4.4' || ip === '4.4.4.4') {
        const gIp = ip === '4.4.4.4' ? '8.8.4.4' : ip;
        targets.push({
          name: 'Google DoH',
          ip,
          url: (h) => `https://${gIp}/resolve?name=${encodeURIComponent(h)}&type=A`,
        });
      } else if (ip === '9.9.9.9' || ip === '149.112.112.112') {
        targets.push({
          name: 'Quad9 DoH',
          ip,
          url: (h) => `https://9.9.9.9:5053/dns-query?name=${encodeURIComponent(h)}&type=A`,
        });
      } else if (ip === '94.140.14.14' || ip === '94.140.15.15') {
        targets.push({
          name: 'AdGuard DoH',
          ip,
          url: (h) => `https://94.140.14.14/dns-query?name=${encodeURIComponent(h)}&type=A`,
        });
      }
    }

    // Custom DoH endpoint if configured
    if (this.activeSettings.dohEndpoint && !overrideServerIp) {
      const ep = this.activeSettings.dohEndpoint.trim();
      if (ep.startsWith('https://')) {
        targets.unshift({
          name: 'Configured DoH',
          ip: servers[0] || '1.1.1.1',
          url: (h) =>
            `${ep}${ep.includes('?') ? '&' : '?'}name=${encodeURIComponent(h)}&type=A`,
        });
      }
    }

    // Always ensure Cloudflare 1.1.1.1 and Google 8.8.8.8 are at the tail as fallback
    targets.push({
      name: 'Cloudflare 1.1.1.1',
      ip: '1.1.1.1',
      url: (h) => `https://1.1.1.1/dns-query?name=${encodeURIComponent(h)}&type=A`,
    });
    targets.push({
      name: 'Google 8.8.8.8',
      ip: '8.8.8.8',
      url: (h) => `https://8.8.8.8/resolve?name=${encodeURIComponent(h)}&type=A`,
    });

    return targets;
  }

  /**
   * Resolve a hostname to IPv4 address(es) using:
   * 1. In-memory LRU DNS Cache
   * 2. Local webOS bundled Node.js service (native UDP port 53 dns.Resolver)
   * 3. Direct-IP DNS-over-HTTPS (1.1.1.1 / 8.8.8.8 / 8.8.4.4 / 9.9.9.9)
   */
  static async resolveHostname(
    hostname: string,
    options?: { bypassCache?: boolean; serverIp?: string }
  ): Promise<DnsCacheEntry | null> {
    const cleanHost = hostname.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
    if (!cleanHost) return null;

    if (this.isIpOrLocal(cleanHost)) {
      return {
        hostname: cleanHost,
        ip: cleanHost,
        ips: [cleanHost],
        provider: 'Direct IP',
        resolverIp: cleanHost,
        latencyMs: 0,
        ttl: 86400,
        expiresAt: Date.now() + 86400000,
        timestamp: Date.now(),
      };
    }

    if (!options?.bypassCache && !options?.serverIp) {
      const cached = this.cache.get(cleanHost);
      if (cached && cached.expiresAt > Date.now()) {
        return cached;
      }
    }

    // 1. Try local bundled Node.js DNS resolver service first (supports ANY arbitrary UDP DNS IP including 4.4.4.4, 1.1.1.1, 8.8.8.8)
    try {
      const port = this.activeSettings.lanPort || 8080;
      const serverParam = options?.serverIp ? `&server=${encodeURIComponent(options.serverIp)}` : '';
      const startMs = performance.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1800);
      const res = await fetch(
        `http://127.0.0.1:${port}/api/dns/resolve?hostname=${encodeURIComponent(cleanHost)}${serverParam}`,
        { signal: ctrl.signal }
      );
      clearTimeout(timer);

      if (res.ok) {
        const data = await res.json();
        if (data && data.success && Array.isArray(data.ips) && data.ips.length > 0) {
          const latencyMs = data.latencyMs || Math.max(1, Math.round(performance.now() - startMs));
          const entry: DnsCacheEntry = {
            hostname: cleanHost,
            ip: data.ips[0],
            ips: data.ips,
            provider: `Node UDP DNS (${data.server || options?.serverIp || this.activeSettings.primaryDns})`,
            resolverIp: data.server || options?.serverIp || this.activeSettings.primaryDns,
            latencyMs,
            ttl: data.ttl || 300,
            expiresAt: Date.now() + (data.ttl || 300) * 1000,
            timestamp: Date.now(),
          };
          this.saveCacheEntry(entry);
          return entry;
        }
      }
    } catch {
      // Bundled service not reachable in browser dev mode -> fall through to Direct-IP DoH
    }

    // 2. Query Direct-IP DNS-over-HTTPS (DoH) endpoints
    const dohTargets = this.getDirectIpDohTargets(options?.serverIp);
    for (const target of dohTargets) {
      try {
        const startMs = performance.now();
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 2500);

        const res = await fetch(target.url(cleanHost), {
          headers: { Accept: 'application/dns-json' },
          signal: ctrl.signal,
        });
        clearTimeout(timer);

        if (!res.ok) continue;
        const json = await res.json();
        const latencyMs = Math.max(1, Math.round(performance.now() - startMs));

        if (json && Array.isArray(json.Answer)) {
          // Type 1 = IPv4 A record
          const aRecords = json.Answer.filter((ans: any) => ans.type === 1 && ans.data);
          if (aRecords.length > 0) {
            const ips = aRecords.map((a: any) => String(a.data));
            const minTtl = Math.max(60, Math.min(...aRecords.map((a: any) => Number(a.TTL) || 300)));
            const entry: DnsCacheEntry = {
              hostname: cleanHost,
              ip: ips[0],
              ips,
              provider: target.name,
              resolverIp: target.ip,
              latencyMs,
              ttl: minTtl,
              expiresAt: Date.now() + minTtl * 1000,
              timestamp: Date.now(),
            };
            this.saveCacheEntry(entry);
            return entry;
          }
        }
      } catch {
        // Try next DoH endpoint
      }
    }

    return null;
  }

  /**
   * Benchmark all preset DNS providers in parallel and return real latency in ms
   */
  static async benchmarkPresets(testDomain = 'iptv-org.github.io'): Promise<DnsBenchmarkResult[]> {
    const testablePresets = DNS_PRESETS.filter((p) => p.id !== 'system' && p.id !== 'custom');

    const results = await Promise.all(
      testablePresets.map(async (preset): Promise<DnsBenchmarkResult> => {
        const uniqueHost = `${testDomain}`;
        const entry = await this.resolveHostname(uniqueHost, {
          bypassCache: true,
          serverIp: preset.primaryDns,
        });

        if (entry && entry.ip) {
          return {
            id: preset.id,
            name: preset.name,
            primaryDns: preset.primaryDns,
            secondaryDns: preset.secondaryDns,
            latencyMs: entry.latencyMs,
            status: 'online',
            resolvedIp: entry.ip,
          };
        }

        return {
          id: preset.id,
          name: preset.name,
          primaryDns: preset.primaryDns,
          secondaryDns: preset.secondaryDns,
          latencyMs: null,
          status: 'unreachable',
        };
      })
    );

    return results.sort((a, b) => {
      if (a.latencyMs === null) return 1;
      if (b.latencyMs === null) return -1;
      return a.latencyMs - b.latencyMs;
    });
  }

  /**
   * Synchronize active DNS configuration with the bundled Node.js background service
   */
  static async syncWithBundledService(): Promise<{
    synced: boolean;
    activeServers?: string[];
  }> {
    try {
      const port = this.activeSettings.lanPort || 8080;
      const servers =
        this.activeSettings.dnsProvider === 'system'
          ? []
          : this.getEffectiveDnsServers(
              this.activeSettings.primaryDns,
              this.activeSettings.secondaryDns
            );

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch(`http://127.0.0.1:${port}/api/dns/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: this.activeSettings.dnsEnabled,
          provider: this.activeSettings.dnsProvider,
          primaryDns: this.activeSettings.primaryDns,
          secondaryDns: this.activeSettings.secondaryDns,
          servers,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = await res.json();
        return { synced: true, activeServers: data.servers };
      }
    } catch {
      // Ignore if running in browser without bundled service
    }
    return { synced: false };
  }

  /**
   * Applies user-configured blocked domain -> mirror domain replacement
   */
  static applyDomainReplacement(rawUrl: string): string {
    if (!rawUrl) return rawUrl;
    const fromHost = this.activeSettings.domainReplaceFrom
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');
    const toHost = this.activeSettings.domainReplaceTo
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');

    if (!fromHost || !toHost) return rawUrl;

    try {
      const parsed = new URL(rawUrl);
      if (
        parsed.host.toLowerCase() === fromHost.toLowerCase() ||
        parsed.hostname.toLowerCase() === fromHost.toLowerCase()
      ) {
        if (toHost.includes(':')) {
          parsed.host = toHost;
        } else {
          parsed.hostname = toHost;
        }
        return parsed.toString();
      }
    } catch {
      // Fallback string replace
    }
    return rawUrl;
  }

  /**
   * Computes deterministic 12-hex session key matching `proxyCore.js` `hashSessionKey`,
   * scoped by `originUrl` when provided so multi-domain channels sharing identical headers never collide.
   */
  static computeProxySid(
    headers?: StreamHttpHeaders,
    transport?: ProxyTransportSettings,
    originUrl?: string
  ): string {
    const cleanHeaders = JsonPortalService.cleanHeaders(headers);
    const effTransport = transport || this.activeSettings.proxyTransport || DEFAULT_PROXY_TRANSPORT;
    const normOrigin = (originUrl || '').trim().toLowerCase();
    const canonicalObj: Record<string, unknown> = {
      headers: cleanHeaders,
      transport: effTransport,
    };
    if (normOrigin) {
      canonicalObj.originUrl = normOrigin;
    }
    const canonical = JSON.stringify(canonicalObj);
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < canonical.length; i++) {
      const c = canonical.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    const p1 = ('00000000' + (h1 >>> 0).toString(16)).slice(-8);
    const p2 = ('0000' + (h2 >>> 0).toString(16)).slice(-4);
    return `${p1}${p2}`;
  }

  static encodeBase64UrlBrowser(str: string): string {
    try {
      const utf8Bytes = encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, (_m, hex) =>
        String.fromCharCode(parseInt(hex, 16))
      );
      return btoa(utf8Bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    } catch {
      return '';
    }
  }

  static hasDisguisedWrapperExtension(urlStr: string): boolean {
    const pathOnly = (urlStr || '').split('?')[0].toLowerCase();
    return (
      pathOnly.endsWith('.js') ||
      pathOnly.endsWith('.php') ||
      pathOnly.endsWith('.ashx') ||
      pathOnly.endsWith('.aspx')
    );
  }

  private static getProxyBaseOrigin(): string {
    if (typeof window === 'undefined') return '';
    if (window.location.protocol === 'file:') {
      return `http://127.0.0.1:${this.activeSettings.lanPort || 8080}`;
    }
    if (window.location.origin && window.location.origin !== 'null') {
      return window.location.origin;
    }
    return '';
  }

  /**
   * Builds the local DNS-aware & header-injecting proxy URL.
   * Uses `/api/dns/proxy/stream.m3u8` so webOS Native HTML5 GStreamer recognizes `.m3u8` paths
   * even when the upstream wrapper ends in `.js` or `.php`.
   */
  static getLocalProxyUrl(
    targetUrl: string,
    streamHeaders?: StreamHttpHeaders,
    transportOverride?: ProxyTransportSettings,
    virtualFileHint?: 'audio' | 'hls' | 'mpegts' | 'dash'
  ): string {
    const base = this.getProxyBaseOrigin();
    const transport = transportOverride || this.activeSettings.proxyTransport || DEFAULT_PROXY_TRANSPORT;
    const sanitizedTarget = JsonPortalService.sanitizeSignedStreamUrl(
      targetUrl,
      transport.sanitizeSignedUrlSpaces
    );
    const isAudioTarget =
      virtualFileHint === 'audio' || JsonPortalService.isLikelyAudioStreamUrl(sanitizedTarget);
    const hasCustomHdrs = JsonPortalService.hasCustomHeaders(streamHeaders);
    const hasNonDefaultTransport =
      transport.demuxSniffMode !== 'auto_sniff' ||
      transport.redirectHeaderPolicy !== 'same_origin_sensitive' ||
      !transport.allowCleartextHttp ||
      !transport.followRedirects ||
      !transport.followSslRedirects ||
      !transport.allowPermissiveTls ||
      transport.allowPrivateLanTargets ||
      (Array.isArray(transport.offlinePlaceholderPatterns) &&
        transport.offlinePlaceholderPatterns.length === 0);

    if (
      !hasCustomHdrs &&
      !hasNonDefaultTransport &&
      !isAudioTarget &&
      !this.hasDisguisedWrapperExtension(sanitizedTarget)
    ) {
      const ua = this.activeSettings.streamUserAgent || 'tivimate';
      const simpleVirtualName = /\.ts(?:\?|$)/i.test(sanitizedTarget) ? 'seg.ts' : 'stream.m3u8';
      return `${base}/api/dns/proxy/${simpleVirtualName}?ua=${encodeURIComponent(ua)}&url=${encodeURIComponent(sanitizedTarget)}`;
    }

    const cleanHeaders = JsonPortalService.cleanHeaders(streamHeaders);
    let originUrl = '';
    try {
      originUrl = new URL(sanitizedTarget).origin.toLowerCase();
    } catch {
      originUrl = '';
    }
    const sid = this.computeProxySid(cleanHeaders, transport, originUrl);
    const ctxPayload = this.encodeBase64UrlBrowser(
      JSON.stringify({ headers: cleanHeaders, transport, originUrl })
    );

    // Opportunistically register `sid` in background (bounded at 256 cached IDs)
    if (!this.registeredSids.has(sid)) {
      if (this.registeredSids.size >= 256) {
        this.registeredSids.clear();
      }
      this.registeredSids.add(sid);
      const sessionEndpoint = `${base}/api/dns/proxy-session`;
      fetch(sessionEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid, headers: cleanHeaders, transport, originUrl }),
      }).catch(() => {
        this.registeredSids.delete(sid);
      });
    }

    const virtualName =
      transport.demuxSniffMode === 'force_mpegts' || virtualFileHint === 'mpegts'
        ? 'seg.ts'
        : transport.demuxSniffMode === 'force_dash' || virtualFileHint === 'dash'
        ? 'manifest.mpd'
        : isAudioTarget && transport.demuxSniffMode !== 'force_hls'
        ? 'stream.mp3'
        : 'stream.m3u8';

    return `${base}/api/dns/proxy/${virtualName}?sid=${encodeURIComponent(sid)}&ctx=${encodeURIComponent(ctxPayload)}&url=${encodeURIComponent(sanitizedTarget)}`;
  }

  /**
   * Queries the local proxy's in-memory diagnostic map (`0` upstream network hits)
   * after a playback error to inspect `offline` (`SINJALIMUNGON.ts`) or `sniffedFormat`.
   */
  static async fetchLastProxyDiagnostic(
    sidOrUrl: string
  ): Promise<ProxyLastDiagnostic | null> {
    if (!sidOrUrl) return null;
    const base = this.getProxyBaseOrigin();
    const isSid = /^[a-f0-9]{8,24}$/i.test(sidOrUrl);
    const query = isSid
      ? `sid=${encodeURIComponent(sidOrUrl)}`
      : `url=${encodeURIComponent(sidOrUrl)}`;

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 900);
      const res = await fetch(`${base}/api/dns/proxy-last-status?${query}`, {
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const json = await res.json();
      return json?.found && json?.diagnostic ? (json.diagnostic as ProxyLastDiagnostic) : null;
    } catch {
      return null;
    }
  }

  /**
   * Builds the external Custom Relay / Cloudflare Worker URL if configured
   */
  static getCustomRelayTargetUrl(targetUrl: string): string | null {
    const relay = this.activeSettings.customRelayUrl;
    if (!relay) return null;
    if (relay.includes('{url}')) {
      return relay.replace('{url}', encodeURIComponent(targetUrl));
    }
    if (relay.endsWith('=') || relay.endsWith('?url=')) {
      return `${relay}${encodeURIComponent(targetUrl)}`;
    }
    const sep = relay.includes('?') ? '&' : '?';
    return `${relay}${sep}url=${encodeURIComponent(targetUrl)}`;
  }

  /**
   * Smart fetch wrapper that pre-resolves domains via configured DNS (1.1.1.1 / 8.8.8.8 / 4.4.4.4)
   * and falls back to the local DNS-aware proxy or custom relay if ISP blocking occurs.
   */
  static async fetchWithDns(inputUrl: string, init?: RequestInit): Promise<Response> {
    const effectiveUrl = this.applyDomainReplacement(inputUrl);

    if (!this.activeSettings.dnsEnabled || this.activeSettings.dnsProvider === 'system') {
      return fetch(effectiveUrl, init);
    }

    let parsed: URL | null = null;
    try {
      parsed = new URL(effectiveUrl);
    } catch {
      return fetch(effectiveUrl, init);
    }

    // 1. If Custom Relay mode is active, try the encrypted external relay first
    if (this.activeSettings.antiBlockMode === 'custom_relay' && this.activeSettings.customRelayUrl) {
      const relayUrl = this.getCustomRelayTargetUrl(effectiveUrl);
      if (relayUrl) {
        try {
          const relayRes = await fetch(relayUrl, init);
          if (relayRes.ok) return relayRes;
        } catch {
          // Fall through
        }
      }
    }

    // Pre-resolve hostname in background / cache
    const resolved = await this.resolveHostname(parsed.hostname);

    // 2. If user enabled Local DNS Proxy mode, route via local DNS-aware proxy first
    if (
      this.activeSettings.dnsStreamProxy ||
      this.activeSettings.antiBlockMode === 'local_proxy'
    ) {
      try {
        const proxyUrl = this.getLocalProxyUrl(effectiveUrl);
        const proxyRes = await fetch(proxyUrl, init);
        if (proxyRes.ok) return proxyRes;
      } catch {
        // Fallback to direct fetch
      }
    }

    try {
      const directRes = await fetch(effectiveUrl, init);
      return directRes;
    } catch (firstErr) {
      // Automatic anti-ISP-block fallback chain:
      // Fallback A: Local DNS-aware proxy (resolves via 1.1.1.1 / 8.8.8.8 and spoofs STB User-Agent)
      try {
        const proxyUrl = this.getLocalProxyUrl(effectiveUrl);
        const proxyRes = await fetch(proxyUrl, init);
        if (proxyRes.ok) return proxyRes;
      } catch {
        // Continue to next fallback
      }

      // Fallback B: Bundled service loopback explicitly if running on port 3000/8080
      try {
        const loopbackProxy = `http://127.0.0.1:${this.activeSettings.lanPort || 8080}/api/dns/proxy?ua=${encodeURIComponent(this.activeSettings.streamUserAgent)}&url=${encodeURIComponent(effectiveUrl)}`;
        const loopRes = await fetch(loopbackProxy, init);
        if (loopRes.ok) return loopRes;
      } catch {
        // Continue
      }

      // Fallback C: Custom Relay URL if configured
      const relayUrl = this.getCustomRelayTargetUrl(effectiveUrl);
      if (relayUrl) {
        try {
          const relayRes = await fetch(relayUrl, init);
          if (relayRes.ok) return relayRes;
        } catch {
          // Continue
        }
      }

      // Fallback D: For plain http:// IPTV URLs where ISP poisoned DNS, rewrite hostname to resolved IPv4
      if (parsed.protocol === 'http:' && resolved && resolved.ip && resolved.ip !== parsed.hostname) {
        const ipUrl = new URL(effectiveUrl);
        ipUrl.hostname = resolved.ip;
        return fetch(ipUrl.toString(), init);
      }

      throw firstErr;
    }
  }

  /**
   * Resolves a stream URL for playback according to the active Anti-Block mode:
   * - Applies mirror domain replacement if configured
   * - 'custom_relay': wraps stream URL in the encrypted Cloudflare Worker / Relay URL
   * - 'local_proxy': wraps stream URL in `/api/dns/proxy` (which resolves via 1.1.1.1/8.8.8.8 & rewrites .m3u8 segments)
   * - 'ip_direct': rewrites `http://blocked-domain:port/...` -> `http://<resolved-ip>:port/...`
   * - 'smart': plays direct first while pre-warming DNS cache, and auto-switches on error via `getBypassStreamUrl`
   */
  static async resolveStreamUrl(
    streamUrl: string,
    streamHeaders?: StreamHttpHeaders,
    options?: { isAudioOnly?: boolean; ignoreOfflinePlaceholders?: boolean }
  ): Promise<string> {
    if (!streamUrl) return streamUrl;
    const baseTransport = this.activeSettings.proxyTransport || DEFAULT_PROXY_TRANSPORT;
    const transport = options?.ignoreOfflinePlaceholders
      ? { ...baseTransport, offlinePlaceholderPatterns: [] }
      : baseTransport;
    const sanitized = JsonPortalService.sanitizeSignedStreamUrl(
      streamUrl,
      transport.sanitizeSignedUrlSpaces
    );
    const replacedUrl = this.applyDomainReplacement(sanitized);

    // Avoid double-wrapping already proxied URLs
    if (replacedUrl.includes('/api/dns/proxy')) {
      return replacedUrl;
    }

    const isAudio =
      Boolean(options?.isAudioOnly) || JsonPortalService.isLikelyAudioStreamUrl(replacedUrl);

    const requiresHeaderOrSniffProxy =
      isAudio ||
      JsonPortalService.hasCustomHeaders(streamHeaders) ||
      this.hasDisguisedWrapperExtension(replacedUrl) ||
      transport.demuxSniffMode === 'force_hls' ||
      transport.demuxSniffMode === 'force_mpegts' ||
      transport.demuxSniffMode === 'force_dash';

    // Channels with audio MIME normalization (`audio/aacp`), custom headers, or disguised `.js`/`.php` wrappers
    // tunnel through local proxy regardless of DNS mode because HTML5 `<video>` cannot attach headers.
    if (requiresHeaderOrSniffProxy) {
      return this.getLocalProxyUrl(
        replacedUrl,
        streamHeaders,
        transport,
        isAudio ? 'audio' : undefined
      );
    }

    if (!this.activeSettings.dnsEnabled || this.activeSettings.dnsProvider === 'system') {
      return replacedUrl;
    }

    try {
      const parsed = new URL(replacedUrl);
      if (this.isIpOrLocal(parsed.hostname)) {
        return replacedUrl;
      }

      const mode = this.activeSettings.antiBlockMode || 'smart';

      if (mode === 'custom_relay' && this.activeSettings.customRelayUrl) {
        return this.getCustomRelayTargetUrl(replacedUrl) || replacedUrl;
      }

      if (mode === 'local_proxy' || this.activeSettings.dnsStreamProxy) {
        return this.getLocalProxyUrl(replacedUrl, streamHeaders, transport);
      }

      if (mode === 'ip_direct' && parsed.protocol === 'http:') {
        // Fast path: check in-memory cache synchronously (0ms overhead)
        const cached = this.cache.get(parsed.hostname.toLowerCase());
        if (cached && cached.expiresAt > Date.now() && cached.ip) {
          const ipUrl = new URL(replacedUrl);
          ipUrl.hostname = cached.ip;
          return ipUrl.toString();
        }
        // Cap uncached lookup to 450ms max so channel zapping never stalls
        const resolved = await Promise.race([
          this.resolveHostname(parsed.hostname),
          new Promise<null>((r) => setTimeout(() => r(null), 450)),
        ]);
        if (resolved?.ip) {
          const ipUrl = new URL(replacedUrl);
          ipUrl.hostname = resolved.ip;
          return ipUrl.toString();
        }
        return replacedUrl;
      }

      // Default 'smart' mode: 0ms blocking overhead!
      // Warm the DNS cache asynchronously in the background while returning the stream URL immediately.
      this.resolveHostname(parsed.hostname).catch(() => {});
    } catch {
      // Ignore malformed URL
    }

    return replacedUrl;
  }

  /**
   * Called automatically by PlaybackEngine when a stream fails to load (e.g., ISP DNS or domain block).
   * Preserves `streamHeaders` across recovery steps and avoids bare IPv4 rewrites when custom headers exist.
   */
  static async getBypassStreamUrl(
    originalUrl: string,
    attempt: number,
    streamHeaders?: StreamHttpHeaders
  ): Promise<string> {
    if (!originalUrl || originalUrl.includes('/api/dns/proxy')) {
      return originalUrl;
    }
    const transport = this.activeSettings.proxyTransport || DEFAULT_PROXY_TRANSPORT;
    const sanitized = JsonPortalService.sanitizeSignedStreamUrl(
      originalUrl,
      transport.sanitizeSignedUrlSpaces
    );
    const cleanUrl = this.applyDomainReplacement(sanitized);
    const hasCustomHdrs = JsonPortalService.hasCustomHeaders(streamHeaders);

    // If custom headers exist, always keep routing through the header-injecting local proxy
    if (hasCustomHdrs || this.hasDisguisedWrapperExtension(cleanUrl)) {
      return this.getLocalProxyUrl(cleanUrl, streamHeaders, transport);
    }

    // If user configured a Custom Relay, try that first on bypass
    if (this.activeSettings.customRelayUrl && attempt === 1) {
      const relay = this.getCustomRelayTargetUrl(cleanUrl);
      if (relay) return relay;
    }

    // Attempt 1: Route through Local Anti-Block DNS & .m3u8 Proxy
    if (attempt <= 1) {
      return this.getLocalProxyUrl(cleanUrl, streamHeaders, transport);
    }

    // Attempt 2: Direct IP rewrite for plain HTTP streams without custom headers
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol === 'http:' && !this.isIpOrLocal(parsed.hostname)) {
        const resolved = await this.resolveHostname(parsed.hostname);
        if (resolved && resolved.ip) {
          parsed.hostname = resolved.ip;
          return parsed.toString();
        }
      }
    } catch {}

    return this.getLocalProxyUrl(cleanUrl, streamHeaders, transport);
  }

  /**
   * Returns a complete, ready-to-deploy Cloudflare Worker script that acts as a private
   * encrypted HTTPS relay for both M3U playlists and HLS (.m3u8 / .ts) live streams.
   * Bypasses even hard ISP IP-level blocks!
   */
  static getCloudflareWorkerRelayScript(): string {
    return `// Cloudflare Worker — Personal Anti-ISP-Block IPTV Stream & M3U Relay
// Deploy free at https://dash.cloudflare.com -> Workers & Pages -> Create Worker
// Then paste your Worker URL (e.g. https://my-relay.workers.dev/?url=) in Settings -> DNS & Network!

export default {
  async fetch(request) {
    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get('url');
    if (!target) {
      return new Response('IPTV Relay Ready. Pass ?url=https://...', { status: 200 });
    }

    const targetUrl = new URL(target);
    const resp = await fetch(targetUrl.toString(), {
      headers: {
        'User-Agent': 'TiviMate/4.7.0 (Linux; Android 11; TV)',
        'Accept': '*/*',
      },
      redirect: 'follow',
    });

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    // Rewrite .m3u8 segment & child playlist URLs so video chunks also tunnel through the Worker
    if (targetUrl.pathname.endsWith('.m3u8') || contentType.includes('mpegurl')) {
      const text = await resp.text();
      if (text.includes('#EXT-X-TARGETDURATION') || text.includes('#EXT-X-STREAM-INF')) {
        const baseRelay = reqUrl.origin + reqUrl.pathname + '?url=';
        const rewritten = text.split(/\\r?\\n/).map((line) => {
          const t = line.trim();
          if (!t || t.startsWith('#')) return line;
          try {
            return baseRelay + encodeURIComponent(new URL(t, targetUrl.toString()).toString());
          } catch {
            return line;
          }
        }).join('\\n');
        return new Response(rewritten, {
          status: resp.status,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Content-Type': 'application/vnd.apple.mpegurl',
          },
        });
      }
      return new Response(text, {
        status: resp.status,
        headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': contentType || 'text/plain' },
      });
    }

    const newHeaders = new Headers(resp.headers);
    newHeaders.set('Access-Control-Allow-Origin', '*');
    return new Response(resp.body, { status: resp.status, headers: newHeaders });
  }
};`;
  }

  /**
   * Query LG webOS Luna System Bus (`luna://com.webos.service.connectionmanager/getstatus`)
   * for real hardware network & DNS state.
   */
  static async getWebOsNetworkStatus(): Promise<WebOsNetworkStatus> {
    return new Promise((resolve) => {
      const w = window as any;
      const hasWebOs = Boolean(w.webOS?.service?.request || w.PalmServiceBridge);

      if (!hasWebOs) {
        resolve({
          isInternetConnectionAvailable: navigator.onLine,
          connectionType: 'unknown',
          lunaAvailable: false,
        });
        return;
      }

      let settled = false;
      const finish = (status: WebOsNetworkStatus) => {
        if (!settled) {
          settled = true;
          resolve(status);
        }
      };

      const timeout = setTimeout(() => {
        finish({
          isInternetConnectionAvailable: navigator.onLine,
          connectionType: 'unknown',
          lunaAvailable: true,
        });
      }, 2000);

      try {
        if (w.webOS?.service?.request) {
          w.webOS.service.request('luna://com.webos.service.connectionmanager', {
            method: 'getstatus',
            parameters: {},
            onSuccess: (res: any) => {
              clearTimeout(timeout);
              const wired = res?.wired?.state === 'connected' ? res.wired : null;
              const wifi = res?.wifi?.state === 'connected' ? res.wifi : null;
              const activeIface = wired || wifi || res?.wired || res?.wifi || {};
              finish({
                isInternetConnectionAvailable: Boolean(
                  res?.isInternetConnectionAvailable ?? navigator.onLine
                ),
                connectionType: wired ? 'wired' : wifi ? 'wifi' : 'unknown',
                ipAddress: activeIface.ipAddress,
                gateway: activeIface.gateway,
                netmask: activeIface.netmask,
                dns1: activeIface.dns1,
                dns2: activeIface.dns2,
                method: activeIface.method,
                lunaAvailable: true,
              });
            },
            onFailure: () => {
              clearTimeout(timeout);
              finish({
                isInternetConnectionAvailable: navigator.onLine,
                connectionType: 'unknown',
                lunaAvailable: true,
              });
            },
          });
        } else {
          clearTimeout(timeout);
          finish({
            isInternetConnectionAvailable: navigator.onLine,
            connectionType: 'unknown',
            lunaAvailable: false,
          });
        }
      } catch {
        clearTimeout(timeout);
        finish({
          isInternetConnectionAvailable: navigator.onLine,
          connectionType: 'unknown',
          lunaAvailable: false,
        });
      }
    });
  }

  /**
   * Attempt to apply DNS servers at the LG webOS System level via
   * `luna://com.webos.service.connectionmanager/setdns` AND synchronize App + Bundled Node Service.
   */
  static async applyDnsEverywhere(settings: AppSettings): Promise<{
    appDohActive: boolean;
    nodeServiceSynced: boolean;
    webOsSystemApplied: boolean;
    message: string;
  }> {
    this.configure(settings);
    const servers = this.getEffectiveDnsServers(settings.primaryDns, settings.secondaryDns);
    const nodeSync = await this.syncWithBundledService();

    const w = window as any;
    let webOsSystemApplied = false;

    if (w.webOS?.service?.request && settings.dnsProvider !== 'system') {
      webOsSystemApplied = await new Promise<boolean>((resolve) => {
        let done = false;
        const timer = setTimeout(() => {
          if (!done) {
            done = true;
            resolve(false);
          }
        }, 1800);

        try {
          w.webOS.service.request('luna://com.webos.service.connectionmanager', {
            method: 'setdns',
            parameters: {
              dns: servers.slice(0, 2),
            },
            onSuccess: (res: any) => {
              clearTimeout(timer);
              if (!done) {
                done = true;
                resolve(Boolean(res?.returnValue !== false));
              }
            },
            onFailure: () => {
              clearTimeout(timer);
              if (!done) {
                done = true;
                resolve(false);
              }
            },
          });
        } catch {
          clearTimeout(timer);
          if (!done) {
            done = true;
            resolve(false);
          }
        }
      });
    }

    const primaryLabel = servers[0] || '1.1.1.1';
    const secondaryLabel = servers[1] || '8.8.8.8';

    let message = `Smart DNS active (${primaryLabel} / ${secondaryLabel}) via App DoH`;
    if (nodeSync.synced) {
      message += ' + Bundled TV Service UDP Resolver';
    }
    if (webOsSystemApplied) {
      message += ' + webOS System Network';
    }

    return {
      appDohActive: this.activeSettings.dnsEnabled,
      nodeServiceSynced: nodeSync.synced,
      webOsSystemApplied,
      message,
    };
  }

  /**
   * Launch native LG webOS Network Settings panel so user can inspect or edit TV OS network config
   */
  static openWebOsNetworkSettings(): boolean {
    const w = window as any;
    if (w.webOS?.service?.request) {
      try {
        w.webOS.service.request('luna://com.webos.applicationManager', {
          method: 'launch',
          parameters: {
            id: 'com.palm.app.settings',
            params: { target: 'network' },
          },
        });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  static getCachedEntries(): DnsCacheEntry[] {
    const now = Date.now();
    const list: DnsCacheEntry[] = [];
    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt > now) {
        list.push(entry);
      } else {
        this.cache.delete(key);
      }
    }
    return list.sort((a, b) => b.timestamp - a.timestamp);
  }

  static clearCache() {
    this.cache.clear();
    try {
      localStorage.removeItem(DNS_CACHE_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  private static saveCacheEntry(entry: DnsCacheEntry) {
    if (this.cache.size >= MAX_DNS_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(entry.hostname.toLowerCase(), entry);
    try {
      const serialized = JSON.stringify(Array.from(this.cache.values()).slice(-100));
      localStorage.setItem(DNS_CACHE_STORAGE_KEY, serialized);
    } catch {
      // ignore
    }
  }
}
