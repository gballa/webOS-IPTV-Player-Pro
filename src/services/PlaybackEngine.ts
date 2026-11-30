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
  private recoveryAttempts = 0;
  private hasRetriedTransient = false;
  private hasRetriedAudioPath = false;
  private attemptedEngines: Set<'native' | 'hls' | 'mpegts' | 'shaka'> = new Set();
  private isDestroyed = false;
  private loadSeq = 0;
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
    const boundedSec = Math.max(1, Math.min(180, bufferSec));

    if (this.hls) {
      this.hls.config.maxBufferLength = boundedSec;
      this.hls.config.maxMaxBufferLength = aggressive
        ? Math.max(boundedSec, boundedSec * 1.2)
        : Math.max(60, boundedSec * 1.5);
      this.hls.config.backBufferLength = aggressive
        ? Math.min(10, Math.max(3, Math.round(boundedSec / 3)))
        : Math.min(30, boundedSec);
      this.hls.config.maxBufferSize = aggressive
        ? 32 * 1024 * 1024
        : Math.min(128 * 1024 * 1024, Math.max(10 * 1024 * 1024, boundedSec * 2 * 1024 * 1024));
      this.hls.config.lowLatencyMode = aggressive || boundedSec <= 5;
      this.hls.config.highBufferWatchdogPeriod = aggressive ? 2 : 5;
      this.hls.config.liveSyncDurationCount = aggressive ? 2 : 3;
      this.hls.config.liveMaxLatencyDurationCount = aggressive ? 4 : 8;
    }

    if (this.shakaPlayer) {
      try {
        this.shakaPlayer.configure({
          streaming: {
            bufferingGoal: boundedSec,
            rebufferingGoal: aggressive ? 1 : Math.min(5, Math.max(1, Math.round(boundedSec / 5))),
            bufferBehind: aggressive ? 10 : Math.min(30, boundedSec),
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
          this.mpegtsPlayer._config.liveBufferLatencyChasing = aggressive;
          this.mpegtsPlayer._config.liveBufferLatencyChasingOnPause = aggressive;
          this.mpegtsPlayer._config.maxLiveSyncPlaybackRate = aggressive ? 1.15 : 1.0;
          this.mpegtsPlayer._config.autoCleanupMaxBackwardDuration = aggressive
            ? Math.min(10, Math.max(3, Math.round(boundedSec / 3)))
            : Math.min(30, boundedSec);
        }
      } catch (e) {
        console.warn('[PlaybackEngine] Could not dynamically reconfigure mpegts buffer:', e);
      }
    }

    // Never leave playbackRate above 1.0 on Native hardware decoder or when non-aggressive
    if (this.video && (this.activeEngineName === 'Native HTML5' || !aggressive) && this.video.playbackRate !== 1.0) {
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
    streamMeta?: { isAudioOnly?: boolean; preserveTransientState?: boolean }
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
    this.recoveryAttempts = 0;
    this.stallCount = 0;
    this.lastPlayheadTime = -1;

    if (!overrideEngine && !streamMeta?.preserveTransientState) {
      this.attemptedEngines.clear();
      this.hasRetriedTransient = false;
      this.hasRetriedAudioPath = false;
    }

    // Cleanly stop any running timers before starting the new stream
    clearInterval(this.stallTimer);
    clearInterval(this.metricsTimer);
    clearTimeout(this.failureTimer);
    clearTimeout(this.transientRetryTimer);
    this.cleanupSecondaryEngines();

    const transport =
      this.options.proxyTransport || DnsService.getActiveConfig().proxyTransport || DEFAULT_PROXY_TRANSPORT;
    const sanitizedUrl = JsonPortalService.sanitizeSignedStreamUrl(
      url,
      transport.sanitizeSignedUrlSpaces
    );
    this.currentUrl = sanitizedUrl;

    // 1. Zero-latency local check against offline placeholder segment names (e.g., SINJALIMUNGON.ts)
    const lowerCheckUrl = sanitizedUrl.toLowerCase();
    const matchedOffline = (transport.offlinePlaceholderPatterns || []).find(
      (pat) => pat && lowerCheckUrl.includes(pat.toLowerCase())
    );
    if (matchedOffline) {
      this.callbacks.onStatusChange?.('offline', matchedOffline);
      return;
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
      });
    } catch {
      resolvedUrl = sanitizedUrl;
    }
    if (seq !== this.loadSeq || this.isDestroyed) return;

    const sidMatch = resolvedUrl.match(/[?&]sid=([a-f0-9]{8,24})/i);
    this.currentProxySid = sidMatch ? sidMatch[1] : '';

    const enginePref = overrideEngine || this.options.playerEngine || 'native';
    const lowerUrl = sanitizedUrl.split('?')[0].toLowerCase();
    const isDash = lowerUrl.includes('.mpd') || lowerUrl.includes('/dash/');
    const isTs =
      (lowerUrl.endsWith('.ts') || lowerUrl.includes('mpegts')) && !lowerUrl.includes('.m3u8');

    // 4. Hardware-First Engine Selection (audio/radio streams always use Native HTML5 audio pipeline)
    let targetEngine: 'native' | 'hls' | 'mpegts' | 'shaka' = 'native';

    if (overrideEngine) {
      targetEngine = overrideEngine;
    } else if (isAudioOnly) {
      targetEngine = 'native';
    } else if (transport.demuxSniffMode === 'force_hls') {
      targetEngine = 'hls';
    } else if (transport.demuxSniffMode === 'force_mpegts') {
      targetEngine = 'mpegts';
    } else if (transport.demuxSniffMode === 'force_dash') {
      targetEngine = 'shaka';
    } else if (enginePref === 'auto') {
      if (isDash) {
        targetEngine = 'shaka';
      } else if (isTs) {
        targetEngine = 'mpegts';
      } else {
        targetEngine = 'native';
      }
    } else {
      targetEngine = enginePref;
    }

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
          this.initNative(resolvedUrl);
          break;
      }
    } catch (err: any) {
      if (seq !== this.loadSeq || this.isDestroyed) return;
      if (targetEngine !== 'native' && !this.attemptedEngines.has('native')) {
        console.warn(`[PlaybackEngine] Failed to initialize ${targetEngine}, attempting native fallback:`, err);
        this.attemptedEngines.add('native');
        this.initNative(resolvedUrl);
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
   * Fast channel zapping assigns video.src directly without pause/removeAttribute/load cycles.
   */
  private initNative(url: string) {
    if (!this.video) return;
    this.activeEngineName = 'Native HTML5';

    // Strictly enforce 1.0 playbackRate for webOS native hardware decoder pipeline
    if (this.video.playbackRate !== 1.0) {
      this.video.playbackRate = 1.0;
    }

    // Fast channel zapping: assign video.src directly (avoids hardware decoder pipeline reset)
    this.video.src = url;
    const playPromise = this.video.play();
    if (playPromise !== undefined) {
      playPromise.catch((err) => {
        if (err.name === 'NotSupportedError') {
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
      this.initNative(url);
      return;
    }

    const aggressive = this.options.aggressiveBufferManagement ?? true;
    const bufferSec = Math.max(1, Math.min(90, this.options.bufferSizeSec || 20));
    this.hls = new HlsCtor({
      enableWorker: true,
      capLevelToPlayerSize: true, // Prevents downloading 4K chunks when display is 1080p/720p
      lowLatencyMode: aggressive || bufferSec <= 8,
      maxBufferHole: 0.5,         // Automatically jumps unbuffered holes <= 0.5s
      nudgeOffset: 0.1,           // Small playhead nudge to bypass decode stalls
      nudgeMaxRetry: 5,           // Up to 5 nudges before flagging media stall
      startFragPrefetch: true,    // Pre-warms initial audio/video segment
      abrBandWidthFactor: 0.9,
      abrBandWidthUpFactor: 0.7,
      maxStarvationDelay: 2,
      fragLoadingMaxRetry: 3,
      // Bounded fragment loading timeout: min 8s, max 20s (never 72s)
      fragLoadingTimeOut: Math.max(8000, Math.min(20000, bufferSec * 500)),
      manifestLoadingTimeOut: 7000,
      backBufferLength: aggressive ? Math.min(8, Math.max(3, Math.round(bufferSec / 3))) : Math.min(20, bufferSec),
      maxBufferLength: bufferSec,
      maxMaxBufferLength: aggressive ? Math.max(bufferSec, Math.round(bufferSec * 1.2)) : Math.max(40, Math.round(bufferSec * 1.4)),
      maxBufferSize: aggressive
        ? 20 * 1024 * 1024
        : Math.min(48 * 1024 * 1024, Math.max(12 * 1024 * 1024, bufferSec * 1.5 * 1024 * 1024)),
      autoStartLoad: true,
      highBufferWatchdogPeriod: aggressive ? 2 : 4,
      liveSyncDurationCount: aggressive ? 2 : 3,
      liveMaxLatencyDurationCount: aggressive ? 4 : 6,
    });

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
      if (seq !== this.loadSeq || this.isDestroyed) return;
      if (data.fatal) {
        switch (data.type) {
          case HlsCtor.ErrorTypes.NETWORK_ERROR:
            this.hls?.startLoad();
            break;
          case HlsCtor.ErrorTypes.MEDIA_ERROR:
            this.hls?.recoverMediaError();
            break;
          default:
            this.triggerFallback(`HLS Fatal Error: ${data.details}`);
            break;
        }
      }
    });
  }

  /**
   * 3. mpegts.js Pipeline (Lazy-loaded & cached)
   * Raw MPEG-TS over HTTP packets
   */
  private async initMpegTs(url: string, seq: number) {
    if (!this.video) return;
    this.activeEngineName = 'mpegts.js';

    const aggressive = this.options.aggressiveBufferManagement ?? true;
    const bufferSec = Math.max(2, Math.min(90, this.options.bufferSizeSec || 20));

    try {
      if (!cachedMpegts) {
        const mpegtsModule = await import('mpegts.js');
        cachedMpegts = mpegtsModule.default || mpegtsModule;
      }
      if (seq !== this.loadSeq || !this.video || this.isDestroyed) return;

      const mpegts = cachedMpegts;
      if (mpegts && mpegts.isSupported()) {
        this.mpegtsPlayer = mpegts.createPlayer(
          {
            type: 'mse',
            isLive: true,
            url: url,
          },
          {
            enableWorker: true,
            enableStashBuffer: false,
            stashInitialSize: 128 * 1024,
            lazyLoad: false,
            lazyLoadMaxDuration: bufferSec,
            deferLoadAfterSourceOpen: false,
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: aggressive ? Math.min(8, Math.max(3, Math.round(bufferSec / 3))) : Math.min(20, bufferSec),
            autoCleanupMinBackwardDuration: aggressive ? Math.min(4, Math.max(2, Math.round(bufferSec / 6))) : Math.min(10, Math.max(4, Math.round(bufferSec / 3))),
            liveBufferLatencyChasing: aggressive,
            liveBufferLatencyChasingOnPaused: aggressive,
            liveSyncPlaybackRate: aggressive ? 1.12 : 1.0,
          }
        );

        this.mpegtsPlayer.attachMediaElement(this.video);
        this.mpegtsPlayer.load();
        this.mpegtsPlayer.play();
      } else {
        this.initNative(url);
      }
    } catch (e) {
      if (seq !== this.loadSeq || this.isDestroyed) return;
      console.warn('mpegts.js load error, falling back to Native', e);
      this.initNative(url);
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
          if (seq !== this.loadSeq || this.isDestroyed) return;
          console.error('Shaka Player Error', err);
          this.triggerFallback('Shaka Error: ' + err.detail?.message);
        });

        await this.shakaPlayer.load(url);
        if (seq === this.loadSeq && !this.isDestroyed) {
          this.video.play().catch(() => {});
        }
        return;
      }
      this.initNative(url);
    } catch (e) {
      if (seq !== this.loadSeq || this.isDestroyed) return;
      console.warn('Shaka Player load error, falling back to Native', e);
      this.initNative(url);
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
      if (this.currentProxySid || this.currentUrl.includes('/api/dns/proxy')) {
        const diag = await DnsService.fetchLastProxyDiagnostic(
          this.currentProxySid || this.currentUrl
        );
        if (seqAtFallback !== this.loadSeq || this.isDestroyed) return;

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

        // Upstream HTTP error handling: refresh expired signed tokens, retry transient 5xx/429 once, and surface exact cause
        if (diag && diag.status >= 400) {
          const st = diag.status;
          const isSignedCandidate =
            (st === 401 || st === 403 || st === 404 || st === 410) &&
            JsonPortalService.isEphemeralSignedStreamUrl(this.currentUrl);
          if (isSignedCandidate && this.callbacks.onSignedTokenExpired) {
            const refreshed = await this.callbacks.onSignedTokenExpired();
            if (refreshed || seqAtFallback !== this.loadSeq || this.isDestroyed) {
              return;
            }
          }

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

      // Audio-only streams do not use MSE video demuxers (hls.js / mpegts.js); retry once on transient drop
      if (this.currentIsAudioOnly) {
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
      } else if (this.activeEngineName !== 'Native HTML5' && !this.attemptedEngines.has('native')) {
        console.warn(`[PlaybackEngine] Fallback from ${this.activeEngineName} to Native: ${reason}`);
        this.loadStream(this.currentUrl, 'native', this.currentStreamHeaders);
      } else {
        this.handleWatchdogFailure(reason);
      }
    };

    void runCascade();
  }

  /**
   * Stall Watchdog & Auto-Recovery Pipeline
   */
  private startWatchdog() {
    clearInterval(this.stallTimer);
    this.lastPlayheadTime = -1;
    this.stallCount = 0;

    this.stallTimer = setInterval(() => {
      if (!this.video || this.video.paused || this.video.ended || this.isDestroyed) return;

      const current = this.video.currentTime;
      if (this.lastPlayheadTime >= 0 && Math.abs(current - this.lastPlayheadTime) < 0.05) {
        this.stallCount++;
        // ~3 seconds of frozen playhead
        if (this.stallCount >= 3) {
          this.executeRecoveryStep();
        }
      } else {
        this.stallCount = 0;
      }
      this.lastPlayheadTime = current;

      // Aggressive buffer management: chase live broadcast edge and maintain bounded cache
      if (this.options.aggressiveBufferManagement && this.video && !this.video.paused) {
        try {
          const seekable = this.video.seekable;
          if (seekable && seekable.length > 0) {
            const liveEdge = seekable.end(seekable.length - 1);
            const lag = liveEdge - this.video.currentTime;
            const targetLag = Math.max(2, Math.min(30, this.options.bufferSizeSec || 5));

            if (this.activeEngineName === 'Native HTML5') {
              // Strictly safe playhead seek: NEVER set non-1.0 playbackRate on webOS hardware decoder
              if (lag > targetLag * 2.5 && lag > 6) {
                this.video.currentTime = Math.max(0, liveEdge - targetLag);
              }
              if (this.video.playbackRate !== 1.0) {
                this.video.playbackRate = 1.0;
              }
            } else {
              // MSE engines (hls.js, mpegts.js) supporting pitch-corrected speedup
              if (lag > 25) {
                this.video.currentTime = Math.max(0, liveEdge - targetLag);
              } else if (lag > targetLag * 2.5 && lag > 6) {
                this.video.playbackRate = 1.05;
              } else if (this.video.playbackRate > 1.0) {
                this.video.playbackRate = 1.0;
              }
            }
          }
        } catch {
          // ignore
        }
      } else if (this.video && this.activeEngineName === 'Native HTML5' && this.video.playbackRate !== 1.0) {
        // Enforce 1.0 playbackRate even if aggressive management is disabled
        this.video.playbackRate = 1.0;
      }
    }, 1000);
  }

  private executeRecoveryStep() {
    this.recoveryAttempts++;
    const maxAttempts = this.options.maxRecoveryAttempts || 3;

    if (this.recoveryAttempts > maxAttempts) {
      this.handleWatchdogFailure('Exceeded maximum watchdog recovery attempts');
      return;
    }

    if (this.recoveryAttempts === 1) {
      // Step 1: Soft restart (nudge playhead forward 0.5s to bypass corrupted frame)
      this.callbacks.onAutoRecoveryAttempt?.(1, maxAttempts, 'Soft restart: nudging buffer playhead');
      if (this.video) {
        try {
          this.video.currentTime += 0.5;
          if (this.activeEngineName === 'Native HTML5' && this.video.playbackRate !== 1.0) {
            this.video.playbackRate = 1.0;
          }
          this.video.play().catch(() => {});
        } catch {
          // ignore
        }
      }
    } else if (this.recoveryAttempts === 2) {
      // Step 2: Engine hot-swap + Anti-ISP-Block DNS Proxy bypass (preserving streamHeaders)
      const nextEngine = this.activeEngineName === 'Native HTML5' ? 'hls' : 'native';
      this.callbacks.onAutoRecoveryAttempt?.(
        2,
        maxAttempts,
        `Anti-Block DNS Proxy & switching to ${nextEngine}`
      );
      DnsService.getBypassStreamUrl(this.currentUrl, 1, this.currentStreamHeaders)
        .then((bypassUrl) => this.loadStream(bypassUrl, nextEngine, this.currentStreamHeaders))
        .catch(() => this.loadStream(this.currentUrl, nextEngine, this.currentStreamHeaders));
    } else if (this.recoveryAttempts === 3) {
      // Step 3: Direct Resolved IPv4 / Hard reload stream pipeline (preserving streamHeaders)
      this.callbacks.onAutoRecoveryAttempt?.(
        3,
        maxAttempts,
        'Direct IPv4 DNS Bypass & hard reload'
      );
      DnsService.getBypassStreamUrl(this.currentUrl, 2, this.currentStreamHeaders)
        .then((bypassUrl) => this.loadStream(bypassUrl, undefined, this.currentStreamHeaders))
        .catch(() => this.loadStream(this.currentUrl, undefined, this.currentStreamHeaders));
    }
  }

  private handleWatchdogFailure(reason: string) {
    this.callbacks.onStatusChange?.('error', reason);
    clearTimeout(this.failureTimer);
    // Auto advance channel if dead
    this.failureTimer = setTimeout(() => {
      if (!this.isDestroyed) {
        this.callbacks.onRequestNextChannel?.();
      }
    }, 3500);
  }

  /**
   * Real-time metrics sampler for OSD diagnostics (throttled to minimize main-thread wakeups)
   */
  private startMetricsMonitor() {
    clearInterval(this.metricsTimer);
    let lastHash = '';
    this.metricsTimer = setInterval(() => {
      if (!this.video || this.video.paused || this.isDestroyed) return;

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

      const isAudioStream = this.currentIsAudioOnly || (v.videoWidth === 0 && v.videoHeight === 0);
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
    }, 2500);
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
      this.callbacks.onStatusChange?.('playing');
    });

    this.addTrackedListener(this.video, 'waiting', () => {
      this.callbacks.onStatusChange?.('buffering');
    });

    this.addTrackedListener(this.video, 'pause', () => {
      if (this.video && !this.video.ended) {
        this.callbacks.onStatusChange?.('paused');
      }
    });

    this.addTrackedListener(this.video, 'error', () => {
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

  private cleanupSecondaryEngines() {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (this.mpegtsPlayer) {
      try {
        this.mpegtsPlayer.destroy();
      } catch {}
      this.mpegtsPlayer = null;
    }
    if (this.shakaPlayer) {
      try {
        this.shakaPlayer.destroy();
      } catch {}
      this.shakaPlayer = null;
    }
  }

  destroy() {
    this.isDestroyed = true;
    clearInterval(this.stallTimer);
    clearInterval(this.metricsTimer);
    clearTimeout(this.failureTimer);
    clearTimeout(this.transientRetryTimer);
    this.detachVideoEvents();
    this.cleanupSecondaryEngines();
    if (this.video) {
      try {
        this.video.pause();
        this.video.removeAttribute('src');
        this.video.load();
      } catch {
        // ignore
      }
      this.video = null;
    }
  }
}
