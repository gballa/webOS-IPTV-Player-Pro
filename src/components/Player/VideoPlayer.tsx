import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { PlaybackEngine } from '../../services/PlaybackEngine';
import { JsonPortalService } from '../../services/JsonPortalService';
import { Channel, Program, StreamMetrics, MediaTrack, AppSettings, PlaylistSource } from '../../types/iptv';
import { OSD } from './OSD';
import { StreamInfoModal } from './StreamInfoModal';
import { AudioSubtitleSelector } from './AudioSubtitleSelector';
import { ChannelQuickPicker } from './ChannelQuickPicker';
import { NumberOverlay } from './NumberOverlay';
import { SleepTimerOverlay } from './SleepTimerOverlay';
import { PinEntryModal } from '../Common/PinEntryModal';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { AlertCircle, Radio, RefreshCw } from 'lucide-react';
import { useTranslation } from '../../i18n';

interface VideoPlayerProps {
  channel: Channel;
  channels: Channel[];
  playlists?: PlaylistSource[];
  currentProgram?: Program;
  nextProgram?: Program;
  settings: AppSettings;
  favoriteIds: string[];
  onChannelChange: (newChannel: Channel) => void;
  onRefreshSource?: (sourceId: string, targetChannelId?: string) => Promise<Channel | null>;
  onToggleFavorite: (channelId: string) => void;
  onOpenEpg?: () => void;
  onOpenSettings?: () => void;
  onExitPlayer?: () => void;
  sleepTimerRemainingSec?: number | null;
  onSetSleepTimer?: (minutes: number) => void;
  onCancelSleepTimer?: () => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  channel,
  channels,
  playlists,
  currentProgram,
  nextProgram,
  settings,
  favoriteIds,
  onChannelChange,
  onRefreshSource,
  onToggleFavorite,
  onOpenEpg,
  onOpenSettings,
  onExitPlayer,
  sleepTimerRemainingSec,
  onSetSleepTimer,
  onCancelSleepTimer,
}) => {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const engineRef = useRef<PlaybackEngine | null>(null);

  // Playback States
  const [status, setStatus] = useState<
    'loading' | 'playing' | 'paused' | 'buffering' | 'offline' | 'error'
  >('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<StreamMetrics | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isLive, setIsLive] = useState(true);

  // Tracks
  const [audioTracks, setAudioTracks] = useState<MediaTrack[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<MediaTrack[]>([]);
  const [currentAudioId, setCurrentAudioId] = useState(0);
  const [currentSubtitleId, setCurrentSubtitleId] = useState(-1);

  // UI Overlays
  const [isOsdVisible, setIsOsdVisible] = useState(true);
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
  const [isAudioModalOpen, setIsAudioModalOpen] = useState(false);
  const [isQuickPickerOpen, setIsQuickPickerOpen] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);

  // Timers & Throttling
  const numberTimeoutRef = useRef<any>(null);
  const osdTimerRef = useRef<any>(null);
  const recoveryTimerRef = useRef<any>(null);
  const lastTimeUpdateRef = useRef<number>(0);
  const isFirstStreamRef = useRef<boolean>(true);
  const initialUrlRef = useRef<string>(channel.streamUrl);

  // Direct Number Dialing
  const [numberBuffer, setNumberBuffer] = useState('');

  // Reset & show OSD with 4.5-second auto-hide & instant playhead sync
  const triggerOsd = useCallback(() => {
    setIsOsdVisible(true);
    if (videoRef.current) {
      const cur = videoRef.current.currentTime;
      const dur = videoRef.current.duration;
      setCurrentTime(cur);
      setDuration(isNaN(dur) ? 0 : dur);
      if (!isFinite(dur) || dur === 0) {
        setIsLive(true);
      }
    }
    clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => {
      setIsOsdVisible(false);
    }, 4500);
  }, []);

  // Channel Step Handlers
  const handleNextChannel = useCallback(() => {
    if (channels.length === 0) return;
    const currentIdx = channels.findIndex((c) => c.id === channel.id);
    const nextIdx = (currentIdx + 1) % channels.length;
    onChannelChange(channels[nextIdx]);
    triggerOsd();
  }, [channels, channel.id, onChannelChange, triggerOsd]);

  const handlePrevChannel = useCallback(() => {
    if (channels.length === 0) return;
    const currentIdx = channels.findIndex((c) => c.id === channel.id);
    const prevIdx = (currentIdx - 1 + channels.length) % channels.length;
    onChannelChange(channels[prevIdx]);
    triggerOsd();
  }, [channels, channel.id, onChannelChange, triggerOsd]);

  const handleNextChannelRef = useRef<() => void>(handleNextChannel);
  handleNextChannelRef.current = handleNextChannel;

  const effectiveHeaders = useMemo(
    () => JsonPortalService.resolveEffectiveChannelHeaders(channel, playlists),
    [channel, playlists]
  );

  const isAudioChannel = useMemo(
    () =>
      Boolean(
        channel.isAudioOnly ||
          JsonPortalService.isLikelyAudioStreamUrl(channel.streamUrl, channel.group, channel.name)
      ),
    [channel.isAudioOnly, channel.streamUrl, channel.group, channel.name]
  );

  // Keep latest streamUrl, effectiveHeaders & refresh refs for engine-config re-init without extra recreations
  initialUrlRef.current = channel.streamUrl;
  const initialHeadersRef = useRef(effectiveHeaders);
  initialHeadersRef.current = effectiveHeaders;
  const initialAudioOnlyRef = useRef(isAudioChannel);
  initialAudioOnlyRef.current = isAudioChannel;
  const refreshedTokenForChannelRef = useRef<string | null>(null);
  const latestChannelAndRefreshRef = useRef({ channel, onRefreshSource });
  latestChannelAndRefreshRef.current = { channel, onRefreshSource };

  // Initialize persistent PlaybackEngine (only when engine type or recovery attempts config changes)
  useEffect(() => {
    if (!videoRef.current) return;

    const engine = new PlaybackEngine(
      {
        onStatusChange: (newStatus, err) => {
          setStatus(newStatus);
          if (err) setErrorMessage(err);
          else if (newStatus === 'playing') setErrorMessage(null);
        },
        onMetricsUpdate: (m) => setMetrics(m),
        onTracksDiscovered: (aTracks, sTracks) => {
          setAudioTracks(aTracks);
          setSubtitleTracks(sTracks);
        },
        onAutoRecoveryAttempt: (attempt, max, action) => {
          setRecoveryNotice(t('player.watchdogToast', { attempt, max, action }));
          clearTimeout(recoveryTimerRef.current);
          recoveryTimerRef.current = setTimeout(() => setRecoveryNotice(null), 4000);
        },
        onSignedTokenExpired: async () => {
          const { channel: curCh, onRefreshSource: refreshFn } = latestChannelAndRefreshRef.current;
          if (!refreshFn || !curCh.sourceId || refreshedTokenForChannelRef.current === curCh.id) {
            return false;
          }
          refreshedTokenForChannelRef.current = curCh.id;
          setRecoveryNotice('Refreshing expired portal stream token…');
          clearTimeout(recoveryTimerRef.current);
          recoveryTimerRef.current = setTimeout(() => setRecoveryNotice(null), 4000);

          const refreshedCh = await refreshFn(curCh.sourceId, curCh.id);
          if (refreshedCh && refreshedCh.streamUrl && refreshedCh.streamUrl !== curCh.streamUrl) {
            return true;
          }
          return false;
        },
        onRequestNextChannel: () => {
          handleNextChannelRef.current();
        },
      },
      {
        playerEngine: settings.playerEngine,
        bufferSizeSec: settings.bufferSizeSec,
        aggressiveBufferManagement: settings.aggressiveBufferManagement,
        maxRecoveryAttempts: settings.autoRecoveryRetries,
        proxyTransport: settings.proxyTransport,
      }
    );

    engine.attachVideo(videoRef.current);
    engineRef.current = engine;

    // Load stream
    setStatus('loading');
    setErrorMessage(null);
    engine.loadStream(initialUrlRef.current, undefined, initialHeadersRef.current, {
      isAudioOnly: initialAudioOnlyRef.current,
    });

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [settings.playerEngine, settings.autoRecoveryRetries, t]);

  // Keep transport configuration synchronized on running engine
  useEffect(() => {
    if (engineRef.current && settings.proxyTransport) {
      engineRef.current.setOptions({ proxyTransport: settings.proxyTransport });
    }
  }, [settings.proxyTransport]);

  // Fast Channel Zapping: Reuse existing PlaybackEngine instance without recreation
  useEffect(() => {
    if (isFirstStreamRef.current) {
      isFirstStreamRef.current = false;
      return;
    }
    if (engineRef.current) {
      setStatus('loading');
      setErrorMessage(null);
      engineRef.current.loadStream(channel.streamUrl, undefined, effectiveHeaders, {
        isAudioOnly: isAudioChannel,
      });
    }
  }, [channel.streamUrl, effectiveHeaders, isAudioChannel]);

  // Instant Channel Zapping Feedback: Trigger OSD header whenever channel ID changes
  useEffect(() => {
    refreshedTokenForChannelRef.current = null;
    triggerOsd();
  }, [channel.id, triggerOsd]);

  // Dynamically configure buffer parameters in real-time
  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.updateBufferConfig(
        settings.bufferSizeSec,
        !!settings.aggressiveBufferManagement
      );
    }
  }, [settings.bufferSizeSec, settings.aggressiveBufferManagement]);

  // Cleanup ALL pending timers on unmount
  useEffect(() => {
    return () => {
      clearTimeout(osdTimerRef.current);
      clearTimeout(numberTimeoutRef.current);
      clearTimeout(recoveryTimerRef.current);
    };
  }, []);

  // Throttled timeupdate: Throttle to at most once per 2000ms when OSD is hidden to save CPU
  const handleTimeUpdate = useCallback(() => {
    if (!videoRef.current) return;
    const now = performance.now();

    if (!isOsdVisible) {
      if (now - lastTimeUpdateRef.current < 2000) {
        return;
      }
    }

    lastTimeUpdateRef.current = now;
    const cur = videoRef.current.currentTime;
    const dur = videoRef.current.duration;
    setCurrentTime(cur);
    setDuration(isNaN(dur) ? 0 : dur);
    if (!isFinite(dur) || dur === 0) {
      setIsLive(true);
    }
  }, [isOsdVisible]);

  // Parental Control State for Number Dialing
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pendingChannel, setPendingChannel] = useState<Channel | null>(null);

  const isCategoryLocked = useCallback(
    (groupName: string) => {
      if (!settings.parentalControlActive) return false;
      const lockedList = settings.lockedCategories || [];
      return lockedList.some((k) => groupName.toLowerCase().includes(k.toLowerCase()));
    },
    [settings.parentalControlActive, settings.lockedCategories]
  );

  // Channel direct jump logic
  const handleNumberInput = useCallback(
    (digit: number) => {
      setNumberBuffer((prev) => {
        const updated = prev + digit.toString();
        clearTimeout(numberTimeoutRef.current);
        numberTimeoutRef.current = setTimeout(() => {
          const targetNum = parseInt(updated, 10);
          const match = channels.find((c) => c.num === targetNum);
          if (match) {
            if (isCategoryLocked(match.group)) {
              setPendingChannel(match);
              setIsPinModalOpen(true);
            } else {
              onChannelChange(match);
            }
          }
          setNumberBuffer('');
        }, 1400);
        return updated;
      });
    },
    [channels, onChannelChange, isCategoryLocked]
  );

  const togglePlay = useCallback(() => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play().catch(() => {});
      setStatus('playing');
    } else {
      videoRef.current.pause();
      setStatus('paused');
      setIsLive(false);
    }
  }, []);

  const matchedDialChannel = useMemo(() => {
    if (!numberBuffer) return undefined;
    const targetNum = parseInt(numberBuffer, 10);
    if (isNaN(targetNum)) return undefined;
    return (
      channels.find((c) => c.num === targetNum) ||
      channels.find((c) => c.num.toString().indexOf(numberBuffer) === 0)
    );
  }, [numberBuffer, channels]);

  const hideOsd = useCallback(() => {
    clearTimeout(osdTimerRef.current);
    setIsOsdVisible(false);
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl && activeEl.closest('.player-hud')) {
      activeEl.blur();
    }
  }, []);

  const handleSurfaceClick = useCallback(() => {
    if (isOsdVisible) {
      hideOsd();
    } else {
      triggerOsd();
    }
  }, [isOsdVisible, hideOsd, triggerOsd]);

  // Remote key handling with 2-State HUD Navigation (Passive Zap vs Interactive Control Focus)
  useEffect(() => {
    const unsubscribe = globalRemote.subscribe((event: RemoteEvent) => {
      // Back key dismisses active modal or OSD immediately before exiting player
      if (event.action === 'BACK') {
        event.stopDefaultNavigation?.();
        event.originalEvent?.preventDefault?.();
        if (isInfoModalOpen) {
          setIsInfoModalOpen(false);
          return;
        }
        if (isAudioModalOpen) {
          setIsAudioModalOpen(false);
          return;
        }
        if (isQuickPickerOpen) {
          setIsQuickPickerOpen(false);
          return;
        }
        if (isOsdVisible) {
          hideOsd();
          return;
        }
        onExitPlayer?.();
        return;
      }

      // Let open modals handle their own spatial focus and Enter activation naturally
      if (isInfoModalOpen || isAudioModalOpen || isQuickPickerOpen || isPinModalOpen) {
        return;
      }

      // Quick Color keys
      if (event.action === 'RED') {
        event.stopDefaultNavigation?.();
        onOpenEpg?.();
        return;
      }
      if (event.action === 'GREEN') {
        event.stopDefaultNavigation?.();
        onToggleFavorite(channel.id);
        triggerOsd();
        return;
      }
      if (event.action === 'YELLOW') {
        event.stopDefaultNavigation?.();
        setIsInfoModalOpen((prev) => !prev);
        return;
      }
      if (event.action === 'BLUE') {
        event.stopDefaultNavigation?.();
        onOpenSettings?.();
        return;
      }

      // Numbers 0-9
      if (event.action === 'NUMBER' && event.numberKey !== undefined) {
        event.stopDefaultNavigation?.();
        handleNumberInput(event.numberKey);
        return;
      }

      // Hardware Channel Step always zaps immediately
      if (event.action === 'CH_UP') {
        event.stopDefaultNavigation?.();
        handleNextChannel();
        return;
      }
      if (event.action === 'CH_DOWN') {
        event.stopDefaultNavigation?.();
        handlePrevChannel();
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      const focusedHudControl =
        isOsdVisible && activeEl && activeEl.matches('[data-player-control="true"]')
          ? activeEl
          : null;

      // D-Pad navigation when an OSD control button is actively focused
      if (focusedHudControl) {
        const bottomControls = Array.from(
          document.querySelectorAll<HTMLElement>(
            '.player-hud [data-player-control="true"][data-player-zone="bottom"]'
          )
        );
        const topControl = document.querySelector<HTMLElement>(
          '.player-hud [data-player-control="true"][data-player-zone="top"]'
        );
        const zone = focusedHudControl.getAttribute('data-player-zone');

        if (event.action === 'LEFT' && zone === 'bottom') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          const idx = bottomControls.indexOf(focusedHudControl);
          if (idx > 0) {
            bottomControls[idx - 1].focus();
          }
          triggerOsd();
          return;
        }
        if (event.action === 'RIGHT' && zone === 'bottom') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          const idx = bottomControls.indexOf(focusedHudControl);
          if (idx >= 0 && idx < bottomControls.length - 1) {
            bottomControls[idx + 1].focus();
          }
          triggerOsd();
          return;
        }
        if (event.action === 'UP') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          if (zone === 'bottom' && topControl) {
            topControl.focus();
            triggerOsd();
            return;
          }
        }
        if (event.action === 'DOWN') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          if (zone === 'top' && bottomControls.length > 0) {
            const defBtn =
              document.querySelector<HTMLElement>('.player-hud [data-player-default-focus="true"]') ||
              bottomControls[0];
            defBtn?.focus();
            triggerOsd();
            return;
          }
        }
        if (event.action === 'ENTER') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          focusedHudControl.click();
          triggerOsd();
          return;
        }
      }

      // Default Immersive Viewing & Passive Peek D-Pad Behavior
      switch (event.action) {
        case 'UP':
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          handlePrevChannel();
          break;
        case 'DOWN':
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          handleNextChannel();
          break;
        case 'LEFT':
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          if (videoRef.current && isFinite(videoRef.current.duration) && videoRef.current.duration > 15) {
            videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
            setIsLive(false);
          }
          triggerOsd();
          break;
        case 'RIGHT':
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          if (videoRef.current && isFinite(videoRef.current.duration) && videoRef.current.duration > 15) {
            videoRef.current.currentTime = Math.min(
              videoRef.current.duration,
              videoRef.current.currentTime + 10
            );
          }
          triggerOsd();
          break;
        case 'ENTER': {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          triggerOsd();
          requestAnimationFrame(() => {
            const defBtn = document.querySelector<HTMLElement>(
              '.player-hud [data-player-default-focus="true"]'
            );
            defBtn?.focus();
          });
          break;
        }
        case 'PLAY':
        case 'PAUSE':
        case 'PLAY_PAUSE':
          event.stopDefaultNavigation?.();
          togglePlay();
          triggerOsd();
          break;
      }
    });

    return () => unsubscribe();
  }, [
    isOsdVisible,
    isInfoModalOpen,
    isAudioModalOpen,
    isQuickPickerOpen,
    isPinModalOpen,
    channel.id,
    handleNextChannel,
    handlePrevChannel,
    handleNumberInput,
    hideOsd,
    onOpenEpg,
    onOpenSettings,
    onExitPlayer,
    onToggleFavorite,
    triggerOsd,
    togglePlay,
  ]);

  const handleSeek = (seconds: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, seconds);
      setIsLive(false);
      triggerOsd();
    }
  };

  const handleGoToLive = () => {
    if (videoRef.current && duration > 0) {
      videoRef.current.currentTime = duration;
      setIsLive(true);
      triggerOsd();
    }
  };

  const hasActiveSleepBadge = Boolean(sleepTimerRemainingSec && sleepTimerRemainingSec > 0);

  return (
    <div
      onClick={handleSurfaceClick}
      className="relative w-full h-full bg-black overflow-hidden select-none cursor-default"
    >
      {/* Native HTML5 <video> Hardware Surface */}
      <video
        ref={videoRef}
        onTimeUpdate={handleTimeUpdate}
        className="w-full h-full object-contain bg-black"
        playsInline
        autoPlay
      />

      {/* Audio-Only Live Radio Surface (Shown when playing a radio station so screen isn't blank black) */}
      {(isAudioChannel || metrics?.resolution === 'Audio Only') &&
        (status === 'playing' || status === 'paused' || status === 'buffering') && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center pointer-events-none px-6">
            <div className="flex flex-col items-center p-8 rounded-3xl bg-[#0c111d] border border-white/10 shadow-2xl max-w-md w-full text-center">
              {channel.logo ? (
                <img
                  src={channel.logo}
                  alt={channel.name}
                  className="w-24 h-24 rounded-2xl object-contain bg-black/40 p-2.5 border border-white/10 mb-5"
                />
              ) : (
                <div
                  className="w-20 h-20 rounded-2xl flex items-center justify-center border border-white/15 mb-5"
                  style={{ backgroundColor: 'var(--tv-accent-subtle)' }}
                >
                  <Radio className="w-10 h-10" style={{ color: 'var(--tv-accent)' }} />
                </div>
              )}
              <span className="px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-white/8 text-white/80 border border-white/10 mb-3">
                {channel.group || 'Live Radio'} · {status === 'paused' ? 'Paused' : 'On Air'}
              </span>
              <h2 className="text-2xl font-extrabold text-white tracking-tight truncate max-w-full">
                {channel.name}
              </h2>
              <p className="text-xs text-white/55 mt-1.5">
                {metrics?.audioCodec || channel.audioCodec || 'MP3 / AAC Stereo Broadcast'}
              </p>
            </div>
          </div>
        )}

      {/* Quiet, Modern Top-Right Tuning / Buffering Pill (Shifts cleanly when sleep badge is active) */}
      {status === 'loading' || status === 'buffering' ? (
        <div
          className={`absolute top-7 ${
            hasActiveSleepBadge ? 'right-36' : 'right-8'
          } z-30 flex items-center space-x-2.5 px-4 py-2 rounded-full bg-[#090d16]/90 border border-white/12 shadow-xl pointer-events-none`}
        >
          <div
            className="w-3.5 h-3.5 rounded-full border-2 animate-spin shrink-0"
            style={{
              borderColor: 'rgba(255, 255, 255, 0.2)',
              borderTopColor: 'var(--tv-accent)',
            }}
          />
          <span className="text-xs font-semibold text-white/90 shrink-0">
            {status === 'loading' ? t('player.tuningStream') : t('player.buffering')}
          </span>
        </div>
      ) : null}

      {/* Channel Signal Offline Placeholder Banner (e.g. SINJALIMUNGON.ts) */}
      {status === 'offline' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-8 left-1/2 -translate-x-1/2 z-40 px-5 py-3.5 rounded-2xl bg-[#120e07]/95 border border-amber-500/40 text-white flex items-center space-x-3.5 shadow-2xl max-w-[90vw]"
        >
          <Radio className="w-5 h-5 text-amber-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-extrabold text-amber-300 truncate">
              {t('player.offlineSignalTitle')}
            </div>
            <div className="text-xs text-white/75 truncate">
              {t('player.offlineSignalDesc', {
                pattern: errorMessage || 'Offline',
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              engineRef.current?.loadStream(channel.streamUrl, undefined, effectiveHeaders, {
                isAudioOnly: isAudioChannel,
              })
            }
            className="tv-focusable px-3.5 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-black text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('common.retry')}</span>
          </button>
        </div>
      )}

      {/* Error / Fallback Banner (Zero Backdrop Blur) */}
      {status === 'error' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-8 left-1/2 -translate-x-1/2 z-40 px-5 py-3.5 rounded-2xl bg-[#14090b]/95 border border-rose-500/40 text-white flex items-center space-x-3.5 shadow-2xl max-w-[90vw]"
        >
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-extrabold truncate">{t('player.playbackErrorTitle')}</div>
            <div className="text-xs text-rose-200/85 truncate">
              {errorMessage || t('player.playbackErrorFallback')}
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              engineRef.current?.loadStream(channel.streamUrl, undefined, effectiveHeaders, {
                isAudioOnly: isAudioChannel,
              })
            }
            className="tv-focusable px-3.5 py-1.5 rounded-full bg-rose-500 hover:bg-rose-400 text-black text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('common.retry')}</span>
          </button>
        </div>
      )}

      {/* Watchdog Auto Recovery Toast (Zero Backdrop Blur, Calm Surface) */}
      {recoveryNotice && (
        <div
          className="absolute top-8 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-full border border-white/15 bg-[#090d16]/95 text-xs font-semibold text-white/90 shadow-xl pointer-events-none"
        >
          {recoveryNotice}
        </div>
      )}

      {/* Direct Channel Number Overlay */}
      <NumberOverlay
        inputBuffer={numberBuffer}
        matchedChannelName={matchedDialChannel?.name}
      />

      {/* Sleep Timer Floating Overlay HUD */}
      <SleepTimerOverlay
        remainingSeconds={sleepTimerRemainingSec ?? null}
        onSetTimerMinutes={onSetSleepTimer ?? (() => {})}
        onCancelTimer={onCancelSleepTimer ?? (() => {})}
      />

      {/* Parental PIN Entry Modal for Locked Channels */}
      <PinEntryModal
        isOpen={isPinModalOpen}
        onClose={() => {
          setIsPinModalOpen(false);
          setPendingChannel(null);
        }}
        onSuccess={() => {
          if (pendingChannel) {
            onChannelChange(pendingChannel);
          }
          setIsPinModalOpen(false);
          setPendingChannel(null);
        }}
        correctPin={settings.parentalPin || '0000'}
        targetName={
          pendingChannel
            ? `#${pendingChannel.num} - ${pendingChannel.name} (${pendingChannel.group})`
            : t('pin.protectedChannel')
        }
        description={t('pin.lockedChannelDesc')}
      />

      {/* On-Screen Display (OSD) */}
      <OSD
        isVisible={isOsdVisible}
        channel={channel}
        currentProgram={currentProgram}
        nextProgram={nextProgram}
        isPlaying={status === 'playing'}
        isLive={isLive}
        currentTime={currentTime}
        duration={duration}
        isFavorite={favoriteIds.includes(channel.id)}
        metrics={metrics}
        onTogglePlay={togglePlay}
        onSeek={handleSeek}
        onGoToLive={handleGoToLive}
        onToggleFavorite={() => onToggleFavorite(channel.id)}
        onOpenAudioSubs={() => setIsAudioModalOpen(true)}
        onOpenStreamInfo={() => setIsInfoModalOpen(true)}
        onOpenChannelPicker={() => setIsQuickPickerOpen(true)}
        onOpenEpg={onOpenEpg}
        onExitPlayer={onExitPlayer}
        onInteract={triggerOsd}
      />

      {/* Audio & Subtitles Track Drawer */}
      <AudioSubtitleSelector
        isOpen={isAudioModalOpen}
        onClose={() => setIsAudioModalOpen(false)}
        audioTracks={audioTracks}
        subtitleTracks={subtitleTracks}
        currentAudioId={currentAudioId}
        currentSubtitleId={currentSubtitleId}
        onSelectAudio={(id) => {
          setCurrentAudioId(id);
          engineRef.current?.setAudioTrack(id);
        }}
        onSelectSubtitle={(id) => {
          setCurrentSubtitleId(id);
          engineRef.current?.setSubtitleTrack(id);
        }}
      />

      {/* Technical Stream Diagnostics Modal */}
      <StreamInfoModal
        isOpen={isInfoModalOpen}
        onClose={() => setIsInfoModalOpen(false)}
        metrics={metrics}
        channelName={channel.name}
      />

      {/* Quick Channel Picker Left Drawer */}
      <ChannelQuickPicker
        isOpen={isQuickPickerOpen}
        onClose={() => setIsQuickPickerOpen(false)}
        channels={channels}
        currentChannelId={channel.id}
        onSelectChannel={onChannelChange}
        favoriteIds={favoriteIds}
      />
    </div>
  );
};
