export type SmartCookieMode = 'none' | 'static_value' | 'dynamic_epoch' | 'custom_template';
export type JsonPortalPresetId = 'vinebre_config' | 'generic_json' | 'custom';
export type RedirectHeaderPolicy = 'same_origin_sensitive' | 'preserve_all' | 'origin_only';
export type DemuxSniffMode = 'auto_sniff' | 'force_hls' | 'force_mpegts' | 'force_dash' | 'trust_headers';

export interface StreamHttpHeaders {
  userAgent?: string;
  referer?: string;
  origin?: string;
  cookie?: string;
  xForwardedFor?: string;
  customHeaders?: Record<string, string>;
}

export interface JsonPortalSourceConfig {
  presetId: JsonPortalPresetId;
  endpointUrl: string;
  deviceParamName: string;
  deviceHexId: string;
  osParamName: string;
  osVersion: string;
  modelParamName: string;
  deviceModel: string;
  extraQueryParams?: Record<string, string>;
  cookieMode: SmartCookieMode;
  cookieValue: string;
  bootstrapHeaders: StreamHttpHeaders;
  defaultStreamHeaders?: StreamHttpHeaders;
  includePlayableWebviews: boolean;
  showServerNotifications: boolean;
}

export interface ProxyTransportSettings {
  allowCleartextHttp: boolean;
  followRedirects: boolean;
  followSslRedirects: boolean;
  maxRedirectHops: number;
  autoConnectionRetries: boolean;
  allowPermissiveTls: boolean;
  allowPrivateLanTargets: boolean;
  redirectHeaderPolicy: RedirectHeaderPolicy;
  demuxSniffMode: DemuxSniffMode;
  sanitizeSignedUrlSpaces: boolean;
  offlinePlaceholderPatterns: string[];
}

export interface Channel {
  id: string;
  num: number;
  name: string;
  logo?: string;
  group: string;
  streamUrl: string;
  sourceId?: string;
  streamHeaders?: StreamHttpHeaders;
  portalChannelId?: string;
  isAudioOnly?: boolean;
  isAdult?: boolean;
  epgId?: string;
  isFavorite?: boolean;
  isHidden?: boolean;
  catchupDays?: number;
  catchupSource?: string;
  hdr?: 'SDR' | 'HDR10' | 'HLG' | 'DolbyVision';
  resolution?: '4K' | '1080p' | '720p' | 'SD';
  codec?: string;        // e.g. 'HEVC / H.265', 'H.264 / AVC', 'AV1'
  audioCodec?: string;   // e.g. 'Dolby Atmos', 'E-AC3 5.1', 'AAC-LC'
  bitrateKbps?: number;  // e.g. 14500, 8200, 4500
  fps?: number;          // e.g. 50, 60, 24
}

export interface Program {
  id: string;
  channelId: string;
  title: string;
  description: string;
  start: number; // Unix timestamp in ms
  end: number;   // Unix timestamp in ms
  category?: string;
  poster?: string;
  rating?: string;
}

export interface VodItem {
  id: string;
  title: string;
  type: 'movie' | 'series';
  poster?: string;
  backdrop?: string;
  rating?: number;
  year?: string;
  group?: string;             // Authoritative playlist category / folder name
  groupOrder?: number;        // Provider category sequence index
  categoryId?: string;        // Raw Xtream category_id
  genre?: string;             // Descriptive genre(s)
  cast?: string;
  director?: string;
  durationLabel?: string;
  plot?: string;
  streamUrl: string;
  sourceId?: string;
  streamHeaders?: StreamHttpHeaders;
  isAdult?: boolean;
  xtreamVodId?: string;       // Raw Xtream stream_id for action=get_vod_info
  xtreamSeriesId?: string;    // Raw Xtream series_id for action=get_series_info
  containerExtension?: string;
  detailsLoadedAt?: number;
  duration?: number; // seconds
  watchProgressSec?: number; // Continue watching progress
  inWatchlist?: boolean;
  seasons?: {
    seasonNumber: number;
    episodes: {
      id: string;
      episodeNumber: number;
      title: string;
      streamUrl: string;
      streamHeaders?: StreamHttpHeaders;
      duration?: number;
      overview?: string;
    }[];
  }[];
}

export interface PlaylistSource {
  id: string;
  name: string;
  type: 'm3u_url' | 'm3u_file' | 'xtream' | 'json_api';
  url?: string;
  content?: string;
  xtreamConfig?: {
    host: string;
    user: string;
    pass: string;
  };
  jsonPortalConfig?: JsonPortalSourceConfig;
  defaultStreamHeaders?: StreamHttpHeaders;
  lastServerNotification?: string;
  liveCategoryOrder?: string[];
  vodCategoryOrder?: string[];
  seriesCategoryOrder?: string[];
  enabled: boolean;
  lastUpdated?: number;
  channelCount?: number;
}

export type PlayerEngineType = 'native' | 'hls' | 'mpegts' | 'shaka' | 'auto';

export interface StreamMetrics {
  resolution: string;
  fps: number;
  bitrateKbps: number;
  droppedFrames: number;
  bufferSecs: number;
  videoCodec: string;
  audioCodec: string;
  hdrType: string;
  engine: 'Native HTML5' | 'hls.js' | 'mpegts.js' | 'Shaka Player';
}

export interface MediaTrack {
  id: number;
  name: string;
  lang: string;
}

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'offline' | 'error';

export type AppTab = 'home' | 'live' | 'epg' | 'vod' | 'series' | 'favorites' | 'settings';

export type AppTheme = 'dark' | 'light' | 'oled' | 'soft_dark';
export type UiDensity = 'comfortable' | 'compact';
export type HomeLayoutMode = 'easy' | 'classic';
export type RadioInterfaceStyle = 'vinyl_studio' | 'spectrum_pulse' | 'analog_tuner' | 'minimal_zen';
export type AccentColorId = 'teal' | 'emerald' | 'blue' | 'purple' | 'gold' | 'ruby' | 'pink' | 'coral';
export type DnsProviderId = 'cloudflare' | 'google' | 'hybrid' | 'quad9' | 'adguard' | 'system' | 'custom';
export type AntiBlockMode = 'smart' | 'local_proxy' | 'ip_direct' | 'custom_relay';
export type StreamUserAgentId = 'default' | 'tivimate' | 'vlc' | 'smarters' | 'mag254';

export interface DnsPresetOption {
  id: DnsProviderId;
  name: string;
  badge: string;
  primaryDns: string;
  secondaryDns: string;
  dohEndpoint: string;
  description: string;
}

export interface AccentOption {
  id: AccentColorId;
  label: string;
  hex: string;
  rgb: string;
  description: string;
}

export type StreamClockPosition = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export type StreamClockStyle = 'minimal_sans' | 'cinema_mono' | 'editorial_serif' | 'thin_oled';

export interface AppSettings {
  theme: AppTheme; // 'dark' (default), 'oled', 'soft_dark', 'light'
  accentColor: AccentColorId;
  accentColorHex: string;
  accentColorRgb?: string;
  fontScale: number; // 0.85 to 1.50
  uiDensity: UiDensity; // 'comfortable' or 'compact'
  homeLayout?: HomeLayoutMode; // 'easy' (default IPTV Smarters style) or 'classic'
  playerEngine: PlayerEngineType; // Default = 'native'
  bufferSizeSec: number;
  aggressiveBufferManagement?: boolean; // Tighter buffer eviction, low latency & memory protection
  autoRecoveryRetries: number;
  parentalPin: string;
  parentalControlActive: boolean;
  adultLockMigratedV1?: boolean;
  lockedCategories?: string[]; // Channel categories / groups hidden or locked by PIN
  hiddenCategoriesByPlaylist?: Record<string, string[]>; // Hidden live channel groups by playlist ID
  lockedVodGenres?: string[]; // VOD genres or categories hidden or locked by PIN
  lockedChannelIds?: string[]; // Individual channel IDs locked by PIN
  hideLockedContent?: boolean; // Whether to completely hide locked channels and VODs from list
  sleepTimerMinutes?: number; // Configured sleep timer duration (minutes, e.g. 30, 60, 90, 120)
  lanPort: number;
  activeLanguage: string;
  showLivePreview: boolean;
  showStreamClock?: boolean;
  streamClockPosition?: StreamClockPosition;
  streamClockStyle?: StreamClockStyle;
  radioInterface?: RadioInterfaceStyle;
  radioVisualizerActive?: boolean;
  // Smart DNS & Network Resolver Settings
  dnsProvider?: DnsProviderId; // Default = 'cloudflare' (1.1.1.1 / 8.8.8.8)
  primaryDns?: string;         // e.g. '1.1.1.1', '8.8.8.8', '4.4.4.4'
  secondaryDns?: string;       // e.g. '1.0.0.1', '8.8.4.4', '8.8.8.8'
  dohEndpoint?: string;        // Direct-IP DNS-over-HTTPS endpoint
  dnsEnabled?: boolean;        // Enable App-level Smart DNS & Node.js service DNS override
  dnsOverHttps?: boolean;      // Use encrypted DoH by direct IP to bypass ISP DNS poisoning
  dnsStreamProxy?: boolean;    // Route HTTP streams/playlists via local DNS-resolved IP or service proxy
  antiBlockMode?: AntiBlockMode; // 'smart' (auto failover), 'local_proxy', 'ip_direct', 'custom_relay'
  customRelayUrl?: string;     // Optional Cloudflare Worker / HTTPS Relay URL (e.g. https://relay.workers.dev/?url=)
  streamUserAgent?: StreamUserAgentId; // Spoofed STB User-Agent for proxy requests
  domainReplaceFrom?: string;  // Blocked provider domain (e.g. blocked-line.tv)
  domainReplaceTo?: string;    // Alternate mirror domain or IP (e.g. backup-line.net)
  proxyTransport?: ProxyTransportSettings;
}

export interface ReminderItem {
  id: string;
  channelId: string;
  channelName: string;
  programTitle: string;
  startTime: number;
}
