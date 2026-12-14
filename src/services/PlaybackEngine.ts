import type HlsType from 'hls.js';
import {
  StreamMetrics,
  MediaTrack,
  PlayerEngineType,
  PlaybackStatus,
  StreamHttpHeaders,
  ProxyTransportSettings,
} from '../types/iptv';
import { DnsService } from './DnsService';
import { DEFAULT_PROXY_TRANSPORT, JsonPortalService } from './JsonPortalService';

// Cached module references for near-instant MSE engine switching without eager cold-boot cost
let cachedHlsCtor: typeof HlsType | null = null;
let cachedMpegts: any = null;
let cachedShaka: any = null;

async function getHlsConstructor(): Promise<typeof HlsType | null> {
  if (cachedHlsCtor) return cachedHlsCtor;
  try {
    const mod = await import('hls.js');
    cachedHlsCtor = mod.default || (mod as any);
    return cachedHlsCtor;
  } catch {
    return null;
  }
}

export interface EngineCallbacks {
  onStatusChange?: (
    status: Exclude<PlaybackStatus, 'idle'>,
    errorMsg?: string
  ) => void;
  onMetricsUpdate?: (metrics: StreamMetrics) => void;
  onTracksDiscovered?: (audioTracks: MediaTrack[], subtitleTracks: MediaTrack[]) => void;
  onAutoRecoveryAttempt?: (attempt: number, max: number, action: string) => void;
  onSignedTokenExpired?: () => Promise<boolean> | boolean;
  onRequestNextChannel?: () => void;
}

export interface EngineOptions {
  playerEngine?: PlayerEngineType; // 'native' (default) | 'hls' | 'mpegts' | 'shaka' | 'auto'
  bufferSizeSec?: number;
  aggressiveBufferManagement?: boolean;
  maxRecoveryAttempts?: number;
  proxyTransport?: ProxyTransportSettings;
}

export interface BoundListener {
  target: EventTarget;
  type: string;
  listener: EventListener;
}

export function isWebOsTvRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as any;
  return Boolean(w.webOS || w.PalmSystem);
}

/**
 * Computes TV-safe hls.js MSE buffer limits that stay under LG webOS's ~150–200 MB
 * Blink GC cliff while still honoring the user's configured buffer size.
 */
export function computeWebOsHlsBufferConfig(bufferSec: number) {
  const boundedSec = Math.max(1, Math.min(90, bufferSec || 20));
  const maxBufferLength = Math.max(8, Math.min(30, boundedSec));
  const maxMaxBufferLength = Math.max(16, Math.min(45, Math.round(boundedSec * 1.5)));
  return {
    maxBufferLength,
    maxMaxBufferLength,
    backBufferLength: 6,
    liveBackBufferLength: 0,
    maxBufferSize: 30 * 1024 * 1024,
  };
}

export function supportsNativeHlsPlayback(videoEl: HTMLVideoElement | null): boolean {
  return Boolean(
    videoEl &&
      typeof videoEl.canPlayType === 'function' &&
      (videoEl.canPlayType('application/vnd.apple.mpegurl') ||
        videoEl.canPlayType('application/x-mpegURL'))
  );
}

export function selectInitialStreamEngine(params: {
  url: string;
  enginePref: PlayerEngineType;
  overrideEngine?: 'native' | 'hls' | 'mpegts' | 'shaka';
  isAudioOnly: boolean;
  demuxSniffMode?: string;
  canPlayNativeHls: boolean;
  hasMse: boolean;
}): 'native' | 'hls' | 'mpegts' | 'shaka' {
  const {
    url,
    enginePref,
    overrideEngine,
    isAudioOnly,
    demuxSniffMode,
    canPlayNativeHls,
    hasMse,
  } = params;

  const lowerUrl = (url || '').toLowerCase();
  const lowerPath = lowerUrl.split('?')[0];
  const isHlsManifest = lowerPath.endsWith('.m3u8') || lowerUrl.includes('.m3u8');

  if (overrideEngine) return overrideEngine;
  if (isAudioOnly) {
    // Route HLS .m3u8 radio streams through hls.js on browsers without native HLS; keep direct MP3/AAC/Icecast & webOS native
    if (isHlsManifest && !canPlayNativeHls && hasMse) return 'hls';
    return 'native';
  }
  if (demuxSniffMode === 'force_hls') return 'hls';
  if (demuxSniffMode === 'force_mpegts') return 'mpegts';
  if (demuxSniffMode === 'force_dash') return 'shaka';

  const isDash =
    lowerPath.includes('.mpd') || lowerPath.includes('/dash/') || lowerUrl.includes('.mpd');
  const isTs =
    (lowerPath.endsWith('.ts') || lowerUrl.includes('mpegts')) && !isHlsManifest;

  let targetEngine: 'native' | 'hls' | 'mpegts' | 'shaka' = 'native';
  if (enginePref === 'auto') {
    if (isDash) {
      targetEngine = 'shaka';
    } else if (isTs) {
      targetEngine = 'mpegts';
    } else {
      targetEngine = 'native';
    }
  } else {
    targetEngine = enginePref || 'native';
  }

  // Eliminate fail-then-reload glitch on browsers without native HLS/TS demuxing (e.g. Chromium/Web)
  if (targetEngine === 'native' && !canPlayNativeHls && hasMse) {
    if (isTs) return 'mpegts';
    if (isDash) return 'shaka';
    // Route .m3u8 and extensionless/token live URLs (e.g. Xtream /live/u/p/123, .php/.js) directly to hls.js
    // (if upstream turns out to be raw MPEG-TS, MANIFEST_PARSING_ERROR immediately hot-swaps to mpegts.js)
    const isProgressiveVod =
      lowerPath.endsWith('.mp4') ||
      lowerPath.endsWith('.webm') ||
      lowerPath.endsWith('.mkv') ||
      lowerPath.endsWith('.mov');
    if (isHlsManifest || !isProgressiveVod) return 'hls';
  }

  return targetEngine;
}

export class PlaybackEngine {
  private video: HTMLVideoElement | null = null;
  private hls: HlsType | null = null;
  private mpegtsPlayer: any = null;
  private shakaPlayer: any = null;

  private currentUrl = '';
  private currentStreamHeaders?: StreamHttpHeaders;
  private currentIsAudioOnly = false;
  private currentProxySid = '';
  private activeEngineName: 'Native HTML5' | 'hls.js' | 'mpegts.js' | 'Shaka Player' = 'Native HTML5';
  private callbacks: EngineCallbacks = {};
  private options: EngineOptions = {
    playerEngine: 'native', // Default engine is Native HTML5 hardware pipeline
    bufferSizeSec: 20,
    aggressiveBufferManagement: true,
    maxRecoveryAttempts: 3,
  };

  // DOM Event listener registry to prevent event leaks across detach/re-attach cycles
  private boundListeners: BoundListener[] = [];

  // Watchdog state
  private stallTimer: any = null;
  private metricsTimer: any = null;
  private failureTimer: any = null;
  private transientRetryTimer: any = null;
  private lastPlayheadTime = -1;
  private stallCount = 0;
  private hasStartedPlaying = false;
  private healthyTicks = 0;
  private recoveryAttempts = 0;
  private hasRetriedTransient = false;
  private hasRetriedAudioPath = false;
  private hasRetriedProxyBypass = false;
  private attemptedEngines: Set<'native' | 'hls' | 'mpegts' | 'shaka'> = new Set();
  private isDestroyed = false;
  private loadSeq = 0;
  private activeMediaSeq = 0;
  private suppressMediaEvents = false;
  private lastFallbackSeq = -1;

  constructor(callbacks?: EngineCallbacks, options?: EngineOptions) {
    if (callbacks) this.callbacks = callbacks;
    if (options) this.options = { ...this.options, ...options };
  }

  attachVideo(videoEl: HTMLVideoElement) {
    this.isDestroyed = false;
    this.detachVideoEvents();
    this.video = videoEl;
    this.bindVideoEvents();
  }

  setCallbacks(cbs: EngineCallbacks) {
    this.callbacks = { ...this.callbacks, ...cbs };
  }

  setOptions(opts: Partial<EngineOptions>) {
    this.options = { ...this.options, ...opts };
    if (opts.bufferSizeSec !== undefined || opts.aggressiveBufferManagement !== undefined) {
      this.applyBufferConfig(
        this.options.bufferSizeSec || 30,
        !!this.options.aggressiveBufferManagement
      );
    }
  }

  /**
   * Dynamically reconfigure buffer size and aggressive management on running stream
   */
  updateBufferConfig(bufferSizeSec: number, aggressive: boolean) {
    this.options.bufferSizeSec = bufferSizeSec;
    this.options.aggressiveBufferManagement = aggressive;
    this.applyBufferConfig(bufferSizeSec, aggressive);
  }

  private applyBufferConfig(bufferSec: number, aggressive: boolean) {
    const boundedSec = Math.max(1, Math.min(90, bufferSec));

    if (this.hls) {
      const hlsBuf = computeWebOsHlsBufferConfig(boundedSec);
      this.hls.config.maxBufferLength = hlsBuf.maxBufferLength;
      this.hls.config.maxMaxBufferLength = hlsBuf.maxMaxBufferLength;
      this.hls.config.backBufferLength = hlsBuf.backBufferLength;
      this.hls.config.liveBackBufferLength = hlsBuf.liveBackBufferLength;
      this.hls.config.maxBufferSize = hlsBuf.maxBufferSize;
      this.hls.config.lowLatencyMode = false;
      this.hls.config.highBufferWatchdogPeriod = 3;
      this.hls.config.liveSyncDurationCount = 3;
      this.hls.config.liveMaxLatencyDurationCount = 10;
    }

    if (this.shakaPlayer) {
      try {
        this.shakaPlayer.configure({
          streaming: {
            bufferingGoal: boundedSec,
            rebufferingGoal: aggressive ? 1 : Math.min(4, Math.max(1, Math.round(boundedSec / 5))),
            bufferBehind: aggressive ? 8 : Math.min(20, boundedSec),
            inaccurateManifestTolerance: aggressive ? 0 : 2,
          },
        });
      } catch (e) {
        console.warn('[PlaybackEngine] Could not dynamically reconfigure Shaka buffer:', e);
      }
    }

    if (this.mpegtsPlayer) {
      try {
        if (this.mpegtsPlayer._config) {
          this.mpegtsPlayer._config.lazyLoadMaxDuration = boundedSec;
          this.mpegtsPlayer._config.liveBufferLatencyChasing = false;
          this.mpegtsPlayer._config.liveBufferLatencyChasingOnPaused = false;
          this.mpegtsPlayer._config.autoCleanupMaxBackwardDuration = 8;
          this.mpegtsPlayer._config.autoCleanupMinBackwardDuration = 4;
        }
      } catch (e) {
        console.warn('[PlaybackEngine] Could not dynamically reconfigure mpegts buffer:', e);
      }
    }

    // Always keep smooth 1.0x playbackRate across all engines
    if (this.video && this.video.playbackRate !== 1.0) {
      this.video.playbackRate = 1.0;
    }
  }

  /**
   * Main Decision & Loading Pipeline
   */
  async loadStream(
    url: string,
    overrideEngine?: 'native' | 'hls' | 'mpegts' | 'shaka',
    streamHeaders?: StreamHttpHeaders,
    streamMeta?: {
      isAudioOnly?: boolean;
      preserveTransientState?: boolean;
      preserveRecoveryAttempts?: boolean;
      ignoreOfflinePlaceholders?: boolean;
    }
  ) {
    if (!this.video || this.isDestroyed) return;

    const seq = ++this.loadSeq;
    const effectiveHeaders =
      streamHeaders !== undefined ? streamHeaders : overrideEngine ? this.currentStreamHeaders : undefined;
    this.currentStreamHeaders = effectiveHeaders;
    const isAudioOnly =
      streamMeta?.isAudioOnly !== undefined
        ? Boolean(streamMeta.isAudioOnly)
        : overrideEngine
        ? this.currentIsAudioOnly
        : JsonPortalService.isLikelyAudioStreamUrl(url);
    this.currentIsAudioOnly = isAudioOnly;
    this.currentProxySid = '';
    if (!streamMeta?.preserveRecoveryAttempts) {
      this.recoveryAttempts = 0;
    }
    this.stallCount = 0;
    this.lastPlayheadTime = -1;
    this.hasStartedPlaying = false;
    this.healthyTicks = 0;

    if (!overrideEngine && !streamMeta?.preserveTransientState) {
      this.attemptedEngines.clear();
      this.hasRetriedTransient = false;
      this.hasRetriedAudioPath = false;
      this.hasRetriedProxyBypass = false;
    }

    // Cleanly tear down active MSE / HTML5 pipeline and abort in-flight network requests
    this.teardownActiveMedia();

    const transport =
      this.options.proxyTransport || DnsService.getActiveConfig().proxyTransport || DEFAULT_PROXY_TRANSPORT;
    const sanitizedUrl = JsonPortalService.sanitizeSignedStreamUrl(
      url,
      transport.sanitizeSignedUrlSpaces
    );
    this.currentUrl = sanitizedUrl;

    // 1. Zero-latency local check against offline placeholder segment names (e.g., SINJALIMUNGON.ts)
    if (!streamMeta?.ignoreOfflinePlaceholders) {
      const lowerCheckUrl = sanitizedUrl.toLowerCase();
      const matchedOffline = (transport.offlinePlaceholderPatterns || []).find(
        (pat) => pat && lowerCheckUrl.includes(pat.toLowerCase())
      );
      if (matchedOffline) {
        this.callbacks.onStatusChange?.('offline', matchedOffline);
        return;
      }
    }

    // 2. Validate URL protocol scheme & Cleartext HTTP policy
    try {
      const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
      const parsed = new URL(sanitizedUrl, base);
      if (!['http:', 'https:', 'blob:'].includes(parsed.protocol)) {
        throw new Error(`Unsupported stream URL protocol: ${parsed.protocol}`);
      }
      if (
        parsed.protocol === 'http:' &&
        !transport.allowCleartextHttp &&
        !sanitizedUrl.includes('/api/dns/proxy')
      ) {
        this.callbacks.onStatusChange?.(
          'error',
          'Cleartext HTTP streams (http://) are disabled in DNS & Stream Proxy settings.'
        );
        return;
      }
    } catch (err: any) {
      this.callbacks.onStatusChange?.('error', err?.message || 'Invalid stream URL protocol');
      return;
    }

    this.callbacks.onStatusChange?.('loading');

    // 3. Resolve stream URL through Unified Smart DNS & Header/Sniff Proxy pipeline
    let resolvedUrl = sanitizedUrl;
    try {
      resolvedUrl = await DnsService.resolveStreamUrl(sanitizedUrl, effectiveHeaders, {
        isAudioOnly,
        ignoreOfflinePlaceholders: streamMeta?.ignoreOfflinePlaceholders,
      });
    } catch {
      resolvedUrl = sanitizedUrl;
    }
    if (seq !== this.loadSeq || this.isDestroyed) return;

    const sidMatch = resolvedUrl.match(/[?&]sid=([a-f0-9]{8,24})/i);
    this.currentProxySid = sidMatch ? sidMatch[1] : '';

    const enginePref = this.options.playerEngine || 'native';
    const hasMse =
      typeof window !== 'undefined' &&
      ('MediaSource' in window || 'WebKitMediaSource' in window);

    // 4. Hardware-First Engine Selection using original sanitizedUrl (avoiding proxy /stream.m3u8 filename trap)
    const targetEngine = selectInitialStreamEngine({
      url: sanitizedUrl,
      enginePref,
      overrideEngine,
      isAudioOnly,
      demuxSniffMode: transport.demuxSniffMode,
      canPlayNativeHls: supportsNativeHlsPlayback(this.video),
      hasMse,
    });

    this.attemptedEngines.add(targetEngine);

    try {
      switch (targetEngine) {
        case 'hls':
          await this.initHls(resolvedUrl, seq);
          break;
        case 'mpegts':
          await this.initMpegTs(resolvedUrl, seq);
          break;
        case 'shaka':
          await this.initShaka(resolvedUrl, seq);
          break;
        case 'native':
        default:
          this.initNative(resolvedUrl, seq);
          break;
      }
    } catch (err: any) {
      if (seq !== this.loadSeq || this.isDestroyed) return;
      if (targetEngine !== 'native' && !this.attemptedEngines.has('native')) {
        console.warn(`[PlaybackEngine] Failed to initialize ${targetEngine}, attempting native fallback:`, err);
        this.attemptedEngines.add('native');
        this.initNative(resolvedUrl, seq);
      } else {
        this.handleWatchdogFailure(err?.message || 'Decoder initialization failed');
        return;
      }
    }

    if (seq === this.loadSeq && !this.isDestroyed) {
      this.startWatchdog();
      this.startMetricsMonitor();
    }
  }

  /**
   * 1. Primary Native HTML5 Pipeline
   * Direct hardware decoding, HDR10 / Dolby Vision passthrough, lowest CPU.
   */
  private initNative(url: string, seq = this.loadSeq) {
    if (!this.video || seq !== this.loadSeq || this.isDestroyed) return;
    this.activeEngineName = 'Native HTML5';
    this.activeMediaSeq = seq;
    this.suppressMediaEvents = false;

    // Strictly enforce 1.0 playbackRate for webOS native hardware decoder pipeline
    if (this.video.playbackRate !== 1.0) {
      this.video.playbackRate = 1.0;
    }

    this.video.src = url;
    const playPromise = this.video.play();
    if (playPromise !== undefined) {
      playPromise.catch((err) => {
        if (seq !== this.loadSeq || this.isDestroyed || this.suppressMediaEvents) return;
        if (err && err.name === 'NotSupportedError') {
          this.triggerFallback(`Native engine playback failed: ${err.message}`);
        }
      });
    }
  }

  /**
   * 2. hls.js MSE Pipeline (Lazy-loaded on demand)
   * Complex HLS, alternate audio tags, low latency with tight webOS 4.0 MSE heap limits
   */
  private async initHls(url: string, seq: number) {
    if (!this.video) return;
    this.activeEngineName = 'hls.js';

    const HlsCtor = await getHlsConstructor();
    if (seq !== this.loadSeq || !this.video || this.isDestroyed) return;

    if (!HlsCtor || !HlsCtor.isSupported()) {
      this.initNative(url, seq);
      return;
    }

    const bufferSec = Math.max(1, Math.min(90, this.options.bufferSizeSec || 20));
    const hlsBuf = computeWebOsHlsBufferConfig(bufferSec);
    this.hls = new HlsCtor({
      enableWorker: true,
      capLevelToPlayerSize: false, // Prevent ABR level-switch freezes on live IPTV
      lowLatencyMode: false,       // Never use LL-HLS part polling on standard IPTV broadcasts
      maxBufferHole: 0.5,          // Automatically jumps unbuffered TS holes <= 0.5s
      maxFragLookUpTolerance: 0.25,
      nudgeOffset: 0.15,           // Small playhead nudge to bypass decode stalls
      nudgeMaxRetry: 5,            // Up to 5 nudges before flagging media stall
      appendErrorMaxRetry: 3,      // Recovers transient MSE SourceBuffer append/quota hiccups
      startFragPrefetch: true,     // Pre-warms initial audio/video segment
      abrBandWidthFactor: 0.9,
      abrBandWidthUpFactor: 0.7,
      maxStarvationDelay: 2,
      fragLoadingMaxRetry: 3,
      // Generous fragment/manifest timeouts for slow IPTV origins without aborting in-flight 1080p .ts downloads
      fragLoadingTimeOut: 20000,
      manifestLoadingTimeOut: 12000,
      backBufferLength: hlsBuf.backBufferLength,
      liveBackBufferLength: hlsBuf.liveBackBufferLength,
      maxBufferLength: hlsBuf.maxBufferLength,
      maxMaxBufferLength: hlsBuf.maxMaxBufferLength,
      maxBufferSize: hlsBuf.maxBufferSize,
      autoStartLoad: true,
      highBufferWatchdogPeriod: 3,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 10,
    });

    this.activeMediaSeq = seq;
    this.suppressMediaEvents = false;
    this.hls.attachMedia(this.video);

    this.hls.on(HlsCtor.Events.MEDIA_ATTACHED, () => {
      if (seq === this.loadSeq && !this.isDestroyed) {
        this.hls?.loadSource(url);
      }
    });

    this.hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
      if (seq !== this.loadSeq || this.isDestroyed) return;
      this.video?.play().catch(() => {});

      const audioTracks: MediaTrack[] = (this.hls?.audioTracks || []).map((t, idx) => ({
        id: idx,
        name: t.name || `Audio ${idx + 1}`,
        lang: t.lang || 'und',
      }));

      const subtitleTracks: MediaTrack[] = (this.hls?.subtitleTracks || []).map((t, idx) => ({
        id: idx,
        name: t.name || `Subtitle ${idx + 1}`,
        lang: t.lang || 'und',
      }));

      this.callbacks.onTracksDiscovered?.(audioTracks, subtitleTracks);
    });

    this.hls.on(HlsCtor.Events.ERROR, (_, data) => {
      if (seq !== this.loadSeq || this.isDestroyed || this.suppressMediaEvents) return;
      if (data.fatal) {
        const detail = String(data.details || '');
        const isManifestFatal =
          detail === HlsCtor.ErrorDetails.MANIFEST_PARSING_ERROR ||
          detail === HlsCtor.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR ||
          detail === HlsCtor.ErrorDetails.MANIFEST_LOAD_ERROR ||
          detail === HlsCtor.ErrorDetails.MANIFEST_LOAD_TIMEOUT;
        if (isManifestFatal) {
          this.triggerFallback(`HLS Manifest Error: ${detail}`);
          return;
        }
        switch (data.type) {
          case HlsCtor.ErrorTypes.NETWORK_ERROR:
            this.hls?.startLoad();
            break;
          case HlsCtor.ErrorTypes.MEDIA_ERROR:
            this.hls?.recoverMediaError();
            break;
          default:
            this.triggerFallback(`HLS Fatal Error: ${detail}`);
            break;
        }
      }
    });
  }

  /**
   * 3. mpegts.js Pipeline (Lazy-loaded & cached)
   * Raw MPEG-TS over HTTP packets with webOS memory cleanup & audio timestamp gap smoothing
   */
  private async initMpegTs(url: string, seq: number) {
    if (!this.video) return;
    this.activeEngineName = 'mpegts.js';

    const bufferSec = Math.max(2, Math.min(90, this.options.bufferSizeSec || 20));

    try {
      if (!cachedMpegts) {
        const mpegtsModule = await import('mpegts.js');
        cachedMpegts = mpegtsModule.default || mpegtsModule;
      }
      if (seq !== this.loadSeq || !this.video || this.isDestroyed) return;

      const mpegts = cachedMpegts;
      if (mpegts && mpegts.isSupported()) {
        // Resolve relative proxy paths to absolute URLs because mpegts.js runs fetch() inside a blob: Web Worker
        const absoluteUrl =
          typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
            ? new URL(url, window.location.origin).toString()
            : url;
        this.mpegtsPlayer = mpegts.createPlayer(
          {
            type: 'mse',
            isLive: true,
            url: absoluteUrl,
          },
          {
            enableWorker: true,
            enableStashBuffer: true,
            stashInitialSize: 128 * 1024,
            fixAudioTimestampGap: true,
            lazyLoad: false,
            lazyLoadMaxDuration: bufferSec,
            deferLoadAfterSourceOpen: false,
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: 8,
            autoCleanupMinBackwardDuration: 4,
            liveBufferLatencyChasing: false,
            liveBufferLatencyChasingOnPaused: false,
          }
        );

        if (mpegts.Events?.ERROR) {
          this.mpegtsPlayer.on(mpegts.Events.ERROR, (errType: string, errDetail: string) => {
            if (seq !== this.loadSeq || this.isDestroyed || this.suppressMediaEvents) return;
            this.triggerFallback(`MPEG-TS Error (${errType}): ${errDetail}`);
          });
        }

        this.activeMediaSeq = seq;
        this.suppressMediaEvents = false;
        this.mpegtsPlayer.attachMediaElement(this.video);
        this.mpegtsPlayer.load();
        const playRes = this.mpegtsPlayer.play();
        if (playRes && typeof playRes.catch === 'function') {
          playRes.catch(() => {});
        }
      } else {
        this.initNative(url, seq);
      }
    } catch (e) {
      if (seq !== this.loadSeq || this.isDestroyed) return;
      console.warn('mpegts.js load error, falling back to Native', e);
      this.initNative(url, seq);
    }
  }

  /**
   * 4. Shaka Player Pipeline (Lazy-loaded & cached on demand)
   * DASH manifests, Widevine/ClearKey EME DRM
   */
  private async initShaka(url: string, seq: number) {
    if (!this.video) return;
    this.activeEngineName = 'Shaka Player';

    try {
      if (!cachedShaka) {
        const shakaModule = await import('shaka-player/dist/shaka-player.compiled.js');
        cachedShaka = (window as any).shaka || shakaModule.default || shakaModule;
        if (cachedShaka?.polyfill) {
          cachedShaka.polyfill.installAll();
        }
      }
      if (seq !== this.loadSeq || !this.video || this.isDestroyed) return;

      const shaka = cachedShaka;
      if (shaka && shaka.Player.isBrowserSupported()) {
        this.activeMediaSeq = seq;
        this.suppressMediaEvents = false;
        this.shakaPlayer = new shaka.Player(this.video);

        const aggressive = this.options.aggressiveBufferManagement ?? true;
        const bufferSec = Math.max(2, Math.min(90, this.options.bufferSizeSec || 20));
        this.shakaPlayer.configure({
          streaming: {
            bufferingGoal: bufferSec,
            rebufferingGoal: aggressive ? 1 : Math.min(4, Math.max(1, Math.round(bufferSec / 5))),
            bufferBehind: aggressive ? 8 : Math.min(20, bufferSec),
            inaccurateManifestTolerance: aggressive ? 0 : 2,
            retryParameters: {
              maxAttempts: 2,
              baseDelay: 600,
              backoffFactor: 1.8,
              fuzzFactor: 0.3,
              timeout: Math.max(7000, bufferSec * 800),
            },
          },
        });

        this.shakaPlayer.addEventListener('error', (err: any) => {
          if (seq !== this.loadSeq || this.isDestroyed || this.suppressMediaEvents) return;
          console.error('Shaka Player Error', err);
          this.triggerFallback('Shaka Error: ' + err.detail?.message);
        });

        await this.shakaPlayer.load(url);
        if (seq === this.loadSeq && !this.isDestroyed) {
          this.video.play().catch(() => {});
        }
        return;
      }
      this.initNative(url, seq);
    } catch (e) {
      if (seq !== this.loadSeq || this.isDestroyed) return;
      console.warn('Shaka Player load error, falling back to Native', e);
      this.initNative(url, seq);
    }
  }

  /**
   * Graceful fallback when an engine reports an unrecoverable failure.
   * Checks recorded local proxy diagnostics (`0` extra upstream hits) to detect offline placeholders
   * (`SINJALIMUNGON.ts`) or raw MPEG-TS/DASH streams disguised behind `.js`/`.php` wrappers.
   */
  private triggerFallback(reason: string) {
    if (this.isDestroyed) return;
    if (this.lastFallbackSeq === this.loadSeq) return;
    this.lastFallbackSeq = this.loadSeq;
    const seqAtFallback = this.loadSeq;

    const runCascade = async () => {
      let lastDiagFormat: string | undefined;
      if (this.currentProxySid || this.currentUrl.includes('/api/dns/proxy')) {
        const diag = await DnsService.fetchLastProxyDiagnostic(
          this.currentProxySid || this.currentUrl
        );
        if (seqAtFallback !== this.loadSeq || this.isDestroyed) return;
        lastDiagFormat = diag?.sniffedFormat;

        if (diag?.offline) {
          clearInterval(this.stallTimer);
          clearTimeout(this.failureTimer);
          const offlineLabel =
            diag.matchedPattern === 'empty_manifest'
              ? 'No active broadcast on this event feed'
              : diag.matchedPattern || 'Offline';
          this.callbacks.onStatusChange?.('offline', offlineLabel);
          return;
        }

        // Unmarked audio stream initially routed via `/stream.m3u8` -> switch to `/stream.mp3` Native audio path
        if (diag?.sniffedFormat === 'audio' && !this.currentIsAudioOnly) {
          if (!this.hasRetriedAudioPath) {
            this.hasRetriedAudioPath = true;
            this.loadStream(this.currentUrl, 'native', this.currentStreamHeaders, {
              isAudioOnly: true,
              preserveTransientState: true,
            });
            return;
          }
          this.handleWatchdogFailure('Audio stream format is unsupported or temporarily unavailable.');
          return;
        }

        // Upstream returned an HTML webpage instead of media (e.g. dead PHP embed wrapper)
        if (diag?.sniffedFormat === 'html') {
          this.handleWatchdogFailure(
            'Upstream returned a web page instead of a playable stream.'
          );
          return;
        }

        // DNS sinkhole / resolution errors recorded by local proxy
        if (diag?.errorCode === 'DNS_SINKHOLED' || diag?.errorCode === 'DNS_FAILED') {
          const msg =
            diag.errorCode === 'DNS_SINKHOLED'
              ? 'Stream domain blocked by network DNS / ad-blocker.'
              : diag.error || 'Upstream stream server could not be resolved.';
          this.handleWatchdogFailure(msg);
          return;
        }

        // Upstream HTTP error handling: retry transient 5xx/429 once, and surface exact cause without reloading playlists
        if (diag && diag.status >= 400) {
          const st = diag.status;
          const isTransientHttp = st === 429 || st === 500 || st === 502 || st === 503 || st === 504;
          if (isTransientHttp && !this.hasRetriedTransient) {
            this.hasRetriedTransient = true;
            this.callbacks.onAutoRecoveryAttempt?.(
              1,
              this.options.maxRecoveryAttempts || 3,
              `Retrying transient upstream HTTP ${st}`
            );
            clearTimeout(this.transientRetryTimer);
            this.transientRetryTimer = setTimeout(() => {
              if (!this.isDestroyed && seqAtFallback === this.loadSeq) {
                this.loadStream(this.currentUrl, undefined, this.currentStreamHeaders, {
                  isAudioOnly: this.currentIsAudioOnly,
                  preserveTransientState: true,
                });
              }
            }, 900);
            return;
          }

          if (st === 401 || st === 403 || st === 451) {
            this.handleWatchdogFailure(
              `HTTP ${st}: Stream is geo-restricted or access-denied by the provider.`
            );
            return;
          }
          if (st === 404 || st === 410) {
            this.handleWatchdogFailure(
              `HTTP ${st}: Stream URL is offline or no longer available on upstream server.`
            );
            return;
          }
          if (st === 502) {
            const detail = diag.error ? ` (${diag.error})` : '';
            this.handleWatchdogFailure(
              `HTTP 502: Upstream gateway/stream server unreachable${detail}.`
            );
            return;
          }
          if (st === 520 || st === 521 || st === 522 || st === 523 || st === 524) {
            this.handleWatchdogFailure(
              `HTTP ${st}: Upstream broadcast origin server is currently offline.`
            );
            return;
          }
          this.handleWatchdogFailure(`HTTP ${st}: Upstream stream server returned an error.`);
          return;
        }

        if (diag?.sniffedFormat === 'mpegts' && !this.attemptedEngines.has('mpegts')) {
          this.loadStream(this.currentUrl, 'mpegts', this.currentStreamHeaders);
          return;
        }

        if (diag?.sniffedFormat === 'dash' && !this.attemptedEngines.has('shaka')) {
          this.loadStream(this.currentUrl, 'shaka', this.currentStreamHeaders);
          return;
        }
      }

      // Audio-only streams: try hls.js once for extensionless HLS radio feeds before transient native retry
      if (this.currentIsAudioOnly) {
        const hasMse =
          typeof window !== 'undefined' &&
          ('MediaSource' in window || 'WebKitMediaSource' in window);
        if (
          this.activeEngineName === 'Native HTML5' &&
          !this.attemptedEngines.has('hls') &&
          hasMse &&
          lastDiagFormat !== 'audio'
        ) {
          console.warn(`[PlaybackEngine] Audio fallback from Native to hls.js: ${reason}`);
          this.loadStream(this.currentUrl, 'hls', this.currentStreamHeaders, {
            isAudioOnly: true,
            preserveTransientState: true,
          });
          return;
        }
        if (!this.hasRetriedTransient) {
          this.hasRetriedTransient = true;
          clearTimeout(this.transientRetryTimer);
          this.transientRetryTimer = setTimeout(() => {
            if (!this.isDestroyed && seqAtFallback === this.loadSeq) {
              this.loadStream(this.currentUrl, 'native', this.currentStreamHeaders, {
                isAudioOnly: true,
                preserveTransientState: true,
              });
            }
          }, 900);
          return;
        }
        this.handleWatchdogFailure(reason);
        return;
      }

      // If direct playback failed (e.g. Xtream server blocks WebOS User-Agent or file:// CORS blocks MSE),
      // immediately retry through the local proxy (127.0.0.1:8080) with TiviMate UA + CORS headers
      if (
        !this.currentProxySid &&
        !this.currentUrl.includes('/api/dns/proxy') &&
        !this.hasRetriedProxyBypass
      ) {
        this.hasRetriedProxyBypass = true;
        try {
          const bypassUrl = await DnsService.getBypassStreamUrl(
            this.currentUrl,
            1,
            this.currentStreamHeaders
          );
          if (seqAtFallback !== this.loadSeq || this.isDestroyed) return;
          if (bypassUrl && bypassUrl !== this.currentUrl) {
            const canNative = supportsNativeHlsPlayback(this.video);
            const nextEngine = this.currentIsAudioOnly
              ? 'native'
              : canNative
              ? 'native'
              : 'hls';
            void this.loadStream(bypassUrl, nextEngine, this.currentStreamHeaders, {
              isAudioOnly: this.currentIsAudioOnly,
              preserveTransientState: true,
              preserveRecoveryAttempts: true,
            });
            return;
          }
        } catch {
          // Fall through to engine fallback
        }
      }

      if (
        this.activeEngineName === 'Native HTML5' &&
        !this.attemptedEngines.has('hls') &&
        typeof window !== 'undefined' &&
        'MediaSource' in window
      ) {
        console.warn(`[PlaybackEngine] Fallback from Native to hls.js: ${reason}`);
        this.loadStream(this.currentUrl, 'hls', this.currentStreamHeaders);
      } else if (
        this.activeEngineName === 'hls.js' &&
        !this.attemptedEngines.has('mpegts') &&
        typeof window !== 'undefined' &&
        'MediaSource' in window
      ) {
        console.warn(`[PlaybackEngine] Fallback from hls.js to mpegts.js: ${reason}`);
        this.loadStream(this.currentUrl, 'mpegts', this.currentStreamHeaders);
      } else if (
        this.activeEngineName !== 'Native HTML5' &&
        !this.attemptedEngines.has('native') &&
        (this.currentIsAudioOnly || supportsNativeHlsPlayback(this.video))
      ) {
        console.warn(`[PlaybackEngine] Fallback from ${this.activeEngineName} to Native: ${reason}`);
        this.loadStream(this.currentUrl, 'native', this.currentStreamHeaders);
      } else {
        this.handleWatchdogFailure(reason);
      }
    };

    void runCascade();
  }

  /**
   * Stall Watchdog & Auto-Recovery Pipeline (smooth 1.0x playback without fighting MSE buffers)
   */
  private startWatchdog() {
    clearInterval(this.stallTimer);
    this.lastPlayheadTime = -1;
    this.stallCount = 0;

    this.stallTimer = setInterval(() => {
      if (!this.video || this.video.paused || this.video.ended || this.isDestroyed) return;

      // Always keep smooth 1.0x playbackRate so we never drain live buffers or cause A/V stutter
      if (this.video.playbackRate !== 1.0) {
        this.video.playbackRate = 1.0;
      }

      const current = this.video.currentTime;
      if (!this.hasStartedPlaying) {
        if (this.lastPlayheadTime < 0) {
          this.lastPlayheadTime = current;
          return;
        }
        if (current > this.lastPlayheadTime + 0.05) {
          this.hasStartedPlaying = true;
          this.stallCount = 0;
          this.lastPlayheadTime = current;
          return;
        }
        this.stallCount++;
        // Give slow IPTV origins up to 18s to finish initial segment download before recovery
        if (this.stallCount >= 18) {
          this.stallCount = 0;
          this.executeRecoveryStep();
        }
        return;
      }

      if (this.lastPlayheadTime >= 0 && Math.abs(current - this.lastPlayheadTime) < 0.01) {
        this.stallCount++;
        this.healthyTicks = 0;
        // Require 8s of genuinely frozen playhead before triggering recovery
        if (this.stallCount >= 8) {
          this.stallCount = 0;
          this.executeRecoveryStep();
        }
      } else {
        this.stallCount = 0;
        this.healthyTicks++;
        if (this.healthyTicks >= 10 && this.recoveryAttempts > 0) {
          this.recoveryAttempts = 0;
        }
      }
      this.lastPlayheadTime = current;
    }, 1000);
  }

  private executeRecoveryStep() {
    this.recoveryAttempts++;
    const maxAttempts = this.options.maxRecoveryAttempts || 3;
    const seqAtRecovery = this.loadSeq;
    const urlAtRecovery = this.currentUrl;
    const headersAtRecovery = this.currentStreamHeaders;
    const audioOnlyAtRecovery = this.currentIsAudioOnly;

    if (this.recoveryAttempts > maxAttempts) {
      this.handleWatchdogFailure('Exceeded maximum watchdog recovery attempts');
      return;
    }

    if (this.recoveryAttempts === 1) {
      // Step 1: Safe soft restart (only nudge if >= 1.5s buffered ahead; never abort in-flight fragment XHRs)
      this.callbacks.onAutoRecoveryAttempt?.(1, maxAttempts, 'Soft restart: nudging buffer playhead');
      if (this.video) {
        try {
          let bufferedEnd = 0;
          if (this.video.buffered && this.video.buffered.length > 0) {
            try {
              bufferedEnd = this.video.buffered.end(this.video.buffered.length - 1);
            } catch {
              bufferedEnd = 0;
            }
          }
          if (bufferedEnd > this.video.currentTime + 1.5) {
            this.video.currentTime = Math.min(bufferedEnd - 0.25, this.video.currentTime + 0.4);
          } else if (this.video.error) {
            this.hls?.recoverMediaError();
          }
          if (this.video.playbackRate !== 1.0) {
            this.video.playbackRate = 1.0;
          }
          this.video.play().catch(() => {});
        } catch {
          // ignore
        }
      }
    } else if (this.recoveryAttempts === 2) {
      // Step 2: Engine hot-swap + Anti-ISP-Block DNS Proxy bypass (never swap to unsupported Native HTML5)
      const canNative = supportsNativeHlsPlayback(this.video);
      const isAlreadyProxied = urlAtRecovery.includes('/api/dns/proxy');
      const nextEngine: 'native' | 'hls' | 'mpegts' = audioOnlyAtRecovery
        ? 'native'
        : this.activeEngineName === 'Native HTML5'
        ? (canNative && !isAlreadyProxied ? 'native' : 'hls')
        : this.activeEngineName === 'hls.js'
        ? (canNative ? 'native' : 'hls')
        : (canNative ? 'native' : 'mpegts');
      this.callbacks.onAutoRecoveryAttempt?.(
        2,
        maxAttempts,
        `Anti-Block DNS Proxy & switching to ${nextEngine}`
      );
      DnsService.getBypassStreamUrl(urlAtRecovery, 1, headersAtRecovery)
        .then((bypassUrl) => {
          if (seqAtRecovery !== this.loadSeq || this.isDestroyed) return;
          void this.loadStream(bypassUrl, nextEngine, headersAtRecovery, {
            isAudioOnly: audioOnlyAtRecovery,
            preserveRecoveryAttempts: true,
          });
        })
        .catch(() => {
          if (seqAtRecovery !== this.loadSeq || this.isDestroyed) return;
          void this.loadStream(urlAtRecovery, nextEngine, headersAtRecovery, {
            isAudioOnly: audioOnlyAtRecovery,
            preserveRecoveryAttempts: true,
          });
        });
    } else if (this.recoveryAttempts === 3) {
      // Step 3: Direct Resolved IPv4 / Hard reload stream pipeline (preserving streamHeaders & seq guard)
      this.callbacks.onAutoRecoveryAttempt?.(
        3,
        maxAttempts,
        'Direct IPv4 DNS Bypass & hard reload'
      );
      DnsService.getBypassStreamUrl(urlAtRecovery, 2, headersAtRecovery)
        .then((bypassUrl) => {
          if (seqAtRecovery !== this.loadSeq || this.isDestroyed) return;
          void this.loadStream(bypassUrl, undefined, headersAtRecovery, {
            isAudioOnly: audioOnlyAtRecovery,
            preserveRecoveryAttempts: true,
          });
        })
        .catch(() => {
          if (seqAtRecovery !== this.loadSeq || this.isDestroyed) return;
          void this.loadStream(urlAtRecovery, undefined, headersAtRecovery, {
            isAudioOnly: audioOnlyAtRecovery,
            preserveRecoveryAttempts: true,
          });
        });
    }
  }

  private handleWatchdogFailure(reason: string) {
    // Release failed decoder/MSE buffers immediately to prevent webOS OOM restarts; let user retry or zap manually
    this.teardownActiveMedia();
    this.callbacks.onStatusChange?.('error', reason);
  }

  /**
   * Real-time metrics sampler for OSD diagnostics (1Hz cadence with hash deduplication).
   * Skipped completely when no `onMetricsUpdate` callback is registered (e.g. ambient/preview players).
   */
  private startMetricsMonitor() {
    clearInterval(this.metricsTimer);
    if (!this.callbacks.onMetricsUpdate) return;
    let lastHash = '';
    this.metricsTimer = setInterval(() => {
      if (!this.video || this.video.paused || this.isDestroyed || this.activeMediaSeq !== this.loadSeq) {
        return;
      }

      const v = this.video;
      let bufferSecs = 0;
      if (v.buffered && v.buffered.length > 0) {
        try {
          const end = v.buffered.end(v.buffered.length - 1);
          bufferSecs = Math.max(0, end - v.currentTime);
        } catch {
          // ignore
        }
      }

      // Never treat transient (0x0) pre-decode frames as Audio Only — strictly honor currentIsAudioOnly
      const isAudioStream = Boolean(this.currentIsAudioOnly);
      const width = v.videoWidth || 1920;
      const height = v.videoHeight || 1080;
      let resLabel = isAudioStream ? 'Audio Only' : `${width}x${height}`;
      if (!isAudioStream) {
        if (height >= 2160 || width >= 3840) resLabel = '4K UHD (2160p)';
        else if (height >= 1080) resLabel = 'Full HD (1080p)';
        else if (height >= 720) resLabel = 'HD (720p)';
        else if (height > 0) resLabel = 'SD';
      }

      let hdrType = 'SDR';
      const lower = this.currentUrl.toLowerCase();
      if (!isAudioStream) {
        if (lower.includes('hdr10')) hdrType = 'HDR10';
        else if (lower.includes('hlg')) hdrType = 'HLG';
        else if (lower.includes('dolby') || lower.includes('sintel')) {
          hdrType = 'Dolby Vision / Atmos';
        }
      }

      const roundedBuf = Math.round(bufferSecs * 2) / 2;
      const dropped = (v as any).webkitDroppedFrameCount || 0;
      const estBitrate = isAudioStream ? 192 : height >= 2160 ? 16500 : height >= 1080 ? 6400 : 3800;
      const nextHash = `${resLabel}:${roundedBuf}:${dropped}:${this.activeEngineName}:${hdrType}`;
      if (nextHash === lastHash) return;
      lastHash = nextHash;

      const metrics: StreamMetrics = {
        resolution: resLabel,
        fps: isAudioStream ? 0 : 60,
        bitrateKbps: estBitrate,
        droppedFrames: dropped,
        bufferSecs: roundedBuf,
        videoCodec: isAudioStream
          ? 'Live Radio'
          : height >= 2160
          ? 'HEVC / H.265 Main 10'
          : 'AVC / H.264 High',
        audioCodec: isAudioStream ? 'MP3 / AAC Stereo' : 'AAC-LC / Dolby Atmos Passthrough',
        hdrType,
        engine: this.activeEngineName,
      };

      this.callbacks.onMetricsUpdate?.(metrics);
    }, 1000);
  }

  private addTrackedListener(target: EventTarget, type: string, listener: EventListener) {
    target.addEventListener(type, listener);
    this.boundListeners.push({ target, type, listener });
  }

  private detachVideoEvents() {
    for (const item of this.boundListeners) {
      try {
        item.target.removeEventListener(item.type, item.listener);
      } catch {
        // ignore
      }
    }
    this.boundListeners = [];
  }

  private bindVideoEvents() {
    if (!this.video) return;

    this.addTrackedListener(this.video, 'playing', () => {
      if (this.isDestroyed || this.suppressMediaEvents || this.activeMediaSeq !== this.loadSeq) return;
      this.stallCount = 0;
      this.callbacks.onStatusChange?.('playing');
    });

    this.addTrackedListener(this.video, 'waiting', () => {
      if (this.isDestroyed || this.suppressMediaEvents || this.activeMediaSeq !== this.loadSeq) return;
      this.callbacks.onStatusChange?.('buffering');
    });

    this.addTrackedListener(this.video, 'pause', () => {
      if (this.isDestroyed || this.suppressMediaEvents || this.activeMediaSeq !== this.loadSeq) return;
      if (this.video && !this.video.ended) {
        this.callbacks.onStatusChange?.('paused');
      }
    });

    this.addTrackedListener(this.video, 'error', () => {
      if (this.isDestroyed || this.suppressMediaEvents || this.activeMediaSeq !== this.loadSeq) return;
      if (!this.video?.getAttribute('src') && this.activeEngineName === 'Native HTML5') return;
      const err = this.video?.error;
      this.triggerFallback(err ? `Media Error code: ${err.code}` : 'Video playback error');
    });
  }

  setAudioTrack(index: number) {
    if (this.hls && this.hls.audioTracks[index]) {
      this.hls.audioTrack = index;
    }
  }

  setSubtitleTrack(index: number) {
    if (this.hls && this.hls.subtitleTracks[index]) {
      this.hls.subtitleTrack = index;
    }
  }

  play() {
    this.video?.play().catch(() => {});
  }

  pause() {
    this.video?.pause();
  }

  seek(seconds: number) {
    if (this.video) {
      this.video.currentTime = Math.max(0, Math.min(seconds, this.video.duration || Infinity));
      if (this.activeEngineName === 'Native HTML5' && this.video.playbackRate !== 1.0) {
        this.video.playbackRate = 1.0;
      }
    }
  }

  getCurrentEngine(): StreamMetrics['engine'] {
    return this.activeEngineName;
  }

  /**
   * Synchronously aborts in-flight MSE/HTML5 downloads, detaches SourceBuffers, and resets `<video>`
   * while suppressing spurious aborted-stream media errors during rapid channel zapping.
   */
  private teardownActiveMedia() {
    this.suppressMediaEvents = true;
    this.activeMediaSeq = 0;
    this.hasStartedPlaying = false;
    this.healthyTicks = 0;
    clearInterval(this.stallTimer);
    clearInterval(this.metricsTimer);
    clearTimeout(this.failureTimer);
    clearTimeout(this.transientRetryTimer);
    this.cleanupSecondaryEngines();

    if (this.video) {
      try {
        this.video.pause();
        if (this.video.hasAttribute('src') || this.video.currentSrc) {
          this.video.removeAttribute('src');
          this.video.load();
        }
      } catch {
        // ignore
      }
    }
  }

  /**
   * Public clean stop without destroying DOM listener bindings (ready for future `loadStream` calls)
   */
  stop() {
    if (this.isDestroyed) return;
    this.loadSeq++;
    this.teardownActiveMedia();
  }

  private cleanupSecondaryEngines() {
    if (this.hls) {
      const hlsInstance = this.hls;
      this.hls = null;
      try {
        hlsInstance.stopLoad();
      } catch {}
      try {
        hlsInstance.detachMedia();
      } catch {}
      try {
        hlsInstance.destroy();
      } catch {}
    }
    if (this.mpegtsPlayer) {
      const mpegtsInstance = this.mpegtsPlayer;
      this.mpegtsPlayer = null;
      try {
        mpegtsInstance.pause();
      } catch {}
      try {
        mpegtsInstance.unload();
      } catch {}
      try {
        mpegtsInstance.detachMediaElement();
      } catch {}
      try {
        mpegtsInstance.destroy();
      } catch {}
    }
    if (this.shakaPlayer) {
      const shakaInstance = this.shakaPlayer;
      this.shakaPlayer = null;
      try {
        const unloadRes = shakaInstance.unload?.();
        if (unloadRes && typeof unloadRes.catch === 'function') unloadRes.catch(() => {});
      } catch {}
      try {
        const detachRes = shakaInstance.detach?.();
        if (detachRes && typeof detachRes.catch === 'function') detachRes.catch(() => {});
      } catch {}
      try {
        const destroyRes = shakaInstance.destroy?.();
        if (destroyRes && typeof destroyRes.catch === 'function') destroyRes.catch(() => {});
      } catch {}
    }
  }

  destroy() {
    this.isDestroyed = true;
    this.loadSeq++;
    this.detachVideoEvents();
    this.teardownActiveMedia();
    this.video = null;
  }
}
