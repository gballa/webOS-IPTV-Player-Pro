import QRCode from 'qrcode';
import { DnsService } from './DnsService';
import { JsonPortalSourceConfig, PlaylistSource } from '../types/iptv';

export type CompanionSourceType = 'xtream' | 'm3u_url' | 'm3u_file' | 'json_api';
export type CompanionActionType = 'add' | 'edit' | 'reload' | 'delete';
export type CompanionJobState = 'queued' | 'processing' | 'completed' | 'failed';

export interface CompanionPlaylistSummary {
  id: string;
  name: string;
  type: CompanionSourceType;
  enabled: boolean;
  channelCount: number;
  lastUpdated?: number;
  xtream?: {
    host: string;
    user: string;
    hasPassword: boolean;
  };
  m3uUrl?: {
    urlPreview: string;
    editableUrl?: string;
    hasRedactedSecrets: boolean;
  };
  jsonPortal?: {
    presetId: string;
    endpointUrl?: string;
    endpointPreview: string;
    hasRedactedEndpoint: boolean;
    deviceParamName: string;
    deviceHexId: string;
    osParamName: string;
    osVersion: string;
    modelParamName: string;
    deviceModel: string;
    cookieMode: string;
    hasCookieValue: boolean;
    bootstrapHeaders: {
      userAgent?: string;
      referer?: string;
    };
    defaultStreamHeaders?: {
      userAgent?: string;
    };
    includePlayableWebviews: boolean;
    showServerNotifications: boolean;
  };
}

export interface CompanionSessionInfo {
  bootId: string;
  pin: string;
  tvToken: string;
  localIp: string | null;
  port: number;
  interfaceName: string | null;
  companionUrl: string | null;
  manualUrl: string | null;
  activePhoneCount: number;
  syncedCount: number;
}

export interface PushedCredentials {
  action?: CompanionActionType;
  targetPlaylistId?: string;
  keepExistingSecrets?: boolean;
  type: CompanionSourceType;
  name?: string;
  url?: string;
  epgUrl?: string;
  filename?: string;
  content?: string;
  xtreamConfig?: {
    host: string;
    user: string;
    pass?: string;
  };
  jsonPortalConfig?: Partial<JsonPortalSourceConfig>;
  timestamp?: number;
}

export interface CompanionJobStatus {
  jobId: string;
  status: CompanionJobState;
  mode: CompanionActionType;
  targetPlaylistId?: string;
  stage: 'queued' | 'authenticating' | 'fetching' | 'parsing' | 'saving' | 'completed' | 'failed';
  progress: number;
  message: string;
  playlistId?: string;
  playlistName?: string;
  channelCount?: number;
  movieCount?: number;
  seriesCount?: number;
  error?: string;
  updatedAt?: number;
}

export interface CompanionPollResponse {
  online: boolean;
  bootId?: string;
  syncedCount?: number;
  activePhoneCount?: number;
  pendingJob?: {
    jobId: string;
    payload: PushedCredentials;
  } | null;
}

function maskUrlSecretsClient(rawUrl?: string): {
  urlPreview: string;
  editableUrl: string;
  hasRedactedSecrets: boolean;
} {
  if (!rawUrl) {
    return { urlPreview: '', editableUrl: '', hasRedactedSecrets: false };
  }
  let hasSecrets = false;
  const masked = rawUrl.replace(
    /([?&](?:password|pass|pwd|token|key|secret|auth|sig|signature)=)([^&#]*)/gi,
    (_m, prefix, val) => {
      if (val) hasSecrets = true;
      return `${prefix}***`;
    }
  );
  return {
    urlPreview: masked,
    editableUrl: hasSecrets ? '' : rawUrl,
    hasRedactedSecrets: hasSecrets,
  };
}

export class LanCompanionService {
  private static cachedTvToken: string = '';
  private static cachedSession: CompanionSessionInfo | null = null;
  private static consecutiveFailures = 0;

  /**
   * Resolves the correct API origin:
   * - On LG webOS packaged `.ipk` (`file://`), talks to the bundled companion service at `http://127.0.0.1:<lanPort>`.
   * - On Web (`http://` or `https://`), uses same-origin `''` (`server.ts` mounts `companionCore.js` directly).
   */
  static getApiBaseOrigin(lanPort: number = 8080): string {
    const isFileProtocol =
      typeof window !== 'undefined' && window.location.protocol === 'file:';
    return isFileProtocol ? `http://127.0.0.1:${lanPort}` : '';
  }

  private static buildTvHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(extra || {}),
    };
    if (this.cachedTvToken) {
      headers['X-Companion-Tv-Token'] = this.cachedTvToken;
    }
    return headers;
  }

  static async generateQrCode(url: string): Promise<string> {
    if (!url) return '';
    try {
      return await QRCode.toDataURL(url, {
        width: 320,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      });
    } catch {
      return '';
    }
  }

  /**
   * Claims or refreshes the companion session, waking the bundled webOS service if needed,
   * and resolves the real LAN IPv4 address + 4-digit pairing PIN (never a hardcoded fake IP).
   */
  static async ensureSession(
    lanPort: number = 8080,
    rotatePin: boolean = false
  ): Promise<CompanionSessionInfo | null> {
    const isFileProtocol =
      typeof window !== 'undefined' && window.location.protocol === 'file:';
    if (isFileProtocol) {
      DnsService.ensureBundledServiceAwake();
    }

    const base = this.getApiBaseOrigin(lanPort);
    try {
      const res = await fetch(`${base}/api/companion/session`, {
        method: 'POST',
        headers: this.buildTvHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ rotatePin }),
      });
      if (!res.ok) {
        this.consecutiveFailures++;
        return null;
      }
      const data = await res.json();
      if (data && data.tvToken) {
        this.cachedTvToken = data.tvToken;
      }

      let resolvedIp: string | null = data.localIp || null;
      const resolvedPort: number =
        data.port ||
        (isFileProtocol
          ? lanPort
          : Number(window.location.port) || (window.location.protocol === 'https:' ? 443 : 80));

      // Fallback 1: LG webOS Luna ConnectionManager IP if Node os.networkInterfaces returned null
      if (!resolvedIp && isFileProtocol) {
        try {
          const net = await DnsService.getWebOsNetworkStatus();
          if (net && net.ipAddress && net.ipAddress !== '127.0.0.1') {
            resolvedIp = net.ipAddress;
          }
        } catch {
          // Ignore Luna fallback error
        }
      }

      // Fallback 2: Non-loopback browser hostname when opened over LAN on web
      if (
        !resolvedIp &&
        typeof window !== 'undefined' &&
        window.location.hostname &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1' &&
        window.location.hostname !== '::1'
      ) {
        resolvedIp = window.location.hostname;
      }

      const pathSuffix = isFileProtocol ? '/' : '/companion';
      const manualUrl = resolvedIp ? `http://${resolvedIp}:${resolvedPort}${pathSuffix}` : null;
      const companionUrl =
        manualUrl && data.pin ? `${manualUrl}?pin=${encodeURIComponent(data.pin)}` : manualUrl;

      const info: CompanionSessionInfo = {
        bootId: data.bootId || '',
        pin: data.pin || '',
        tvToken: data.tvToken || this.cachedTvToken,
        localIp: resolvedIp,
        port: resolvedPort,
        interfaceName: data.interfaceName || null,
        companionUrl,
        manualUrl,
        activePhoneCount: Number(data.activePhoneCount || 0),
        syncedCount: Number(data.syncedCount || 0),
      };

      this.cachedSession = info;
      this.consecutiveFailures = 0;
      return info;
    } catch {
      this.consecutiveFailures++;
      if (isFileProtocol && this.consecutiveFailures >= 2) {
        DnsService.ensureBundledServiceAwake();
      }
      return null;
    }
  }

  static getCachedSession(): CompanionSessionInfo | null {
    return this.cachedSession;
  }

  /**
   * Builds masked playlist summaries safe to display on an authenticated LAN phone
   * (passwords, cookies, and secret tokens stripped).
   */
  static toMaskedSummaries(playlists: PlaylistSource[]): CompanionPlaylistSummary[] {
    return playlists
      .filter((p) => p.id !== 'default-curated')
      .map((pl) => {
        const summary: CompanionPlaylistSummary = {
          id: pl.id,
          name: pl.name,
          type: pl.type,
          enabled: pl.enabled,
          channelCount: pl.channelCount || 0,
          lastUpdated: pl.lastUpdated,
        };

        if (pl.type === 'xtream' && pl.xtreamConfig) {
          summary.xtream = {
            host: pl.xtreamConfig.host,
            user: pl.xtreamConfig.user,
            hasPassword: Boolean(pl.xtreamConfig.pass),
          };
        } else if (pl.type === 'm3u_url') {
          const masked = maskUrlSecretsClient(pl.url);
          summary.m3uUrl = {
            urlPreview: masked.urlPreview,
            editableUrl: masked.editableUrl || undefined,
            hasRedactedSecrets: masked.hasRedactedSecrets,
          };
        } else if (pl.type === 'json_api' && pl.jsonPortalConfig) {
          const jp = pl.jsonPortalConfig;
          const epMask = maskUrlSecretsClient(jp.endpointUrl);
          summary.jsonPortal = {
            presetId: jp.presetId,
            endpointUrl: epMask.hasRedactedSecrets ? undefined : jp.endpointUrl,
            endpointPreview: epMask.urlPreview,
            hasRedactedEndpoint: epMask.hasRedactedSecrets,
            deviceParamName: jp.deviceParamName,
            deviceHexId: jp.deviceHexId,
            osParamName: jp.osParamName,
            osVersion: jp.osVersion,
            modelParamName: jp.modelParamName,
            deviceModel: jp.deviceModel,
            cookieMode: jp.cookieMode,
            hasCookieValue: Boolean(jp.cookieValue),
            bootstrapHeaders: {
              userAgent: jp.bootstrapHeaders?.userAgent,
              referer: jp.bootstrapHeaders?.referer,
            },
            defaultStreamHeaders: {
              userAgent: jp.defaultStreamHeaders?.userAgent,
            },
            includePlayableWebviews: jp.includePlayableWebviews,
            showServerNotifications: jp.showServerNotifications,
          };
        }

        return summary;
      });
  }

  static async syncPlaylists(
    playlists: PlaylistSource[],
    lanPort: number = 8080
  ): Promise<{ bootId?: string; count: number } | null> {
    if (!this.cachedTvToken) {
      await this.ensureSession(lanPort, false);
    }
    const base = this.getApiBaseOrigin(lanPort);
    const summaries = this.toMaskedSummaries(playlists);
    try {
      const res = await fetch(`${base}/api/companion/sync-playlists`, {
        method: 'POST',
        headers: this.buildTvHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ playlists: summaries }),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  static async pollPendingJob(lanPort: number = 8080): Promise<CompanionPollResponse> {
    if (!this.cachedTvToken) {
      await this.ensureSession(lanPort, false);
    }
    const base = this.getApiBaseOrigin(lanPort);
    try {
      const res = await fetch(`${base}/api/companion/poll`, {
        headers: this.buildTvHeaders(),
      });
      if (!res.ok) {
        this.consecutiveFailures++;
        return { online: false };
      }
      this.consecutiveFailures = 0;
      const data = await res.json();
      return {
        online: true,
        bootId: data.bootId,
        syncedCount: data.syncedCount,
        activePhoneCount: data.activePhoneCount,
        pendingJob: data.pendingJob || null,
      };
    } catch {
      this.consecutiveFailures++;
      if (
        typeof window !== 'undefined' &&
        window.location.protocol === 'file:' &&
        this.consecutiveFailures >= 2
      ) {
        DnsService.ensureBundledServiceAwake();
      }
      return { online: false };
    }
  }

  static async reportJobStatus(
    status: CompanionJobStatus,
    lanPort: number = 8080
  ): Promise<boolean> {
    const base = this.getApiBaseOrigin(lanPort);
    try {
      const res = await fetch(`${base}/api/companion/job-status`, {
        method: 'POST',
        headers: this.buildTvHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(status),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static async ackJob(jobId: string, lanPort: number = 8080): Promise<boolean> {
    const base = this.getApiBaseOrigin(lanPort);
    try {
      const res = await fetch(`${base}/api/companion/ack`, {
        method: 'POST',
        headers: this.buildTvHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ jobId }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static async checkStatus(
    lanPort: number = 8080
  ): Promise<{ online: boolean; localIp?: string | null; port?: number }> {
    const base = this.getApiBaseOrigin(lanPort);
    try {
      const res = await fetch(`${base}/api/companion/status`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return { online: false };
      const data = await res.json();
      return {
        online: true,
        localIp: data.localIp || null,
        port: data.port,
      };
    } catch {
      return { online: false };
    }
  }
}
