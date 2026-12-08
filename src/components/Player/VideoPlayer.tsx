import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { PlaybackEngine } from '../../services/PlaybackEngine';
import { JsonPortalService } from '../../services/JsonPortalService';
import { ParentalService } from '../../services/ParentalService';
import { Channel, Program, StreamMetrics, MediaTrack, AppSettings, PlaylistSource } from '../../types/iptv';
import { OSD } from './OSD';
import { StreamInfoModal } from './StreamInfoModal';
import { AudioSubtitleSelector } from './AudioSubtitleSelector';
import { ChannelQuickPicker } from './ChannelQuickPicker';
import { RadioStageView, isRadioStreamChannel } from './RadioStageView';
import { NumberOverlay } from './NumberOverlay';
import { SleepTimerOverlay } from './SleepTimerOverlay';
import { PinEntryModal } from '../Common/PinEntryModal';
import { ChannelLogo } from '../Common/ChannelLogo';
import { useToast } from '../Common/TvToastContext';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { AlertCircle, ArrowRightLeft, Clock, Play, Radio, RefreshCw } from 'lucide-react';
import { useTranslation } from '../../i18n';

const EMPTY_UNLOCKED_GROUPS: ReadonlySet<string> = new Set();

function isGenuineZapProgram(prog?: Program | null): prog is Program {
  if (!prog || typeof prog.title !== 'string') return false;
  const trimmed = prog.title.trim();
  if (!trimmed) return false;
  if (prog.id && (prog.id.startsWith('prog-gen-') || prog.id.startsWith('synth-'))) {
    return false;
  }
  if (/—\s*(Live Broadcast|Block #\d+)$/i.test(trimmed)) return false;
  if (trimmed.toLowerCase() === 'scheduled broadcast') return false;
  return true;
}

interface VideoPlayerProps {
  channel: Channel;
  channels: Channel[];
  playlists?: PlaylistSource[];
  currentProgram?: Program;
  nextProgram?: Program;
  settings: AppSettings;
  favoriteIds: string[];
  onChannelChange: (newChannel: Channel) => void;
  unlockedGroups?: ReadonlySet<string>;
  onUnlockGroup?: (groupName: string) => void;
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
  unlockedGroups: unlockedGroupsProp,
  onUnlockGroup,
  onRefreshSource,
  onToggleFavorite,
  onOpenEpg,
  onOpenSettings,
  onExitPlayer,
  sleepTimerRemainingSec,
  onSetSleepTimer,
  onCancelSleepTimer,
}) => {
  const { t, formatTime } = useTranslation();
  const { showToast } = useToast();
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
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
  const [isZapBannerVisible, setIsZapBannerVisible] = useState(false);
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
  const [isAudioModalOpen, setIsAudioModalOpen] = useState(false);
  const [isQuickPickerOpen, setIsQuickPickerOpen] = useState(false);

  // Timers & Throttling
  const numberTimeoutRef = useRef<any>(null);
  const osdTimerRef = useRef<any>(null);
  const zapBannerTimerRef = useRef<any>(null);
  const suppressNextOsdOnZapRef = useRef<boolean>(false);
  const lastTimeUpdateRef = useRef<number>(0);
  const lastRoundedSecRef = useRef<number>(-1);
  const lastRoundedDurRef = useRef<number>(-1);
  const zapSeqRef = useRef<number>(0);
  const isFirstStreamRef = useRef<boolean>(true);
  const initialUrlRef = useRef<string>(channel.streamUrl);

  // O(1) channel index & favorite lookups for 10,000+ channel catalogs
  const channelIndexById = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < channels.length; i++) {
      map.set(channels[i].id, i);
    }
    return map;
  }, [channels]);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  // Direct Number Dialing. Session unlocks live in the app and are passed in.
  const [numberBuffer, setNumberBuffer] = useState('');
  const unlockedGroups = unlockedGroupsProp ?? EMPTY_UNLOCKED_GROUPS;
  const [pendingUnlockGroup, setPendingUnlockGroup] = useState<string | null>(null);

  const unlockGroup = useCallback(
    (groupName: string) => {
      const name = groupName.trim();
      if (!name) return;
      onUnlockGroup?.(name);
    },
    [onUnlockGroup]
  );

  const isCurrentChannelLocked = useMemo(
    () => ParentalService.isChannelLocked(channel, settings, unlockedGroups),
    [channel, settings, unlockedGroups]
  );
  const mountedLockedRef = useRef(isCurrentChannelLocked);

  const hideZapBanner = useCallback(() => {
    clearTimeout(zapBannerTimerRef.current);
    setIsZapBannerVisible(false);
  }, []);

  const triggerZapBanner = useCallback(() => {
    clearTimeout(osdTimerRef.current);
    setIsOsdVisible(false);
    setIsZapBannerVisible(true);
    clearTimeout(zapBannerTimerRef.current);
    zapBannerTimerRef.current = setTimeout(() => {
      setIsZapBannerVisible(false);
    }, 2800);
  }, []);

  // Reset & show OSD with 4.5-second auto-hide & instant playhead sync
  const triggerOsd = useCallback(() => {
    hideZapBanner();
    setIsOsdVisible(true);
    if (videoRef.current) {
      const cur = videoRef.current.currentTime;
      const dur = videoRef.current.duration;
      const cleanDur = isNaN(dur) || !isFinite(dur) ? 0 : dur;
      lastRoundedSecRef.current = Math.floor(cur);
      lastRoundedDurRef.current = Math.floor(cleanDur);
      setCurrentTime(cur);
      setDuration(cleanDur);
      if (cleanDur === 0) {
        setIsLive(true);
      }
    }
    clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => {
      setIsOsdVisible(false);
    }, 4500);
  }, [hideZapBanner]);

  // Channel Step Handlers (O(1) lookup via channelIndexById, skipping locked 18+ channels & using lightweight zap banner)
  const handleNextChannel = useCallback(() => {
    if (channels.length === 0) return;
    const currentIdx = channelIndexById.get(channel.id) ?? 0;
    for (let step = 1; step <= channels.length; step++) {
      const candidate = channels[(currentIdx + step) % channels.length];
      if (!ParentalService.isChannelLocked(candidate, settings, unlockedGroups)) {
        suppressNextOsdOnZapRef.current = true;
        onChannelChange(candidate);
        triggerZapBanner();
        return;
      }
    }
  }, [channels, channelIndexById, channel.id, settings, unlockedGroups, onChannelChange, triggerZapBanner]);

  const handlePrevChannel = useCallback(() => {
    if (channels.length === 0) return;
    const currentIdx = channelIndexById.get(channel.id) ?? 0;
    for (let step = 1; step <= channels.length; step++) {
      const candidate = channels[(currentIdx - step + channels.length) % channels.length];
      if (!ParentalService.isChannelLocked(candidate, settings, unlockedGroups)) {
        suppressNextOsdOnZapRef.current = true;
        onChannelChange(candidate);
        triggerZapBanner();
        return;
      }
    }
  }, [channels, channelIndexById, channel.id, settings, unlockedGroups, onChannelChange, triggerZapBanner]);

  const handleNextChannelRef = useRef<() => void>(handleNextChannel);
  handleNextChannelRef.current = handleNextChannel;

  const effectiveHeaders = useMemo(
    () => JsonPortalService.resolveEffectiveChannelHeaders(channel, playlists),
    [channel, playlists]
  );

  const isAudioChannel = useMemo(() => isRadioStreamChannel(channel), [channel]);
  const isJsonPortalChannel = useMemo(
    () => playlists?.some((p) => p.id === channel.sourceId && p.type === 'json_api') ?? false,
    [playlists, channel.sourceId]
  );
  const backupChannel = useMemo(
    () => JsonPortalService.findBackupChannel(channel, channels),
    [channel, channels]
  );
  const [isRefreshingOfflineSource, setIsRefreshingOfflineSource] = useState(false);
  const primaryRecoveryBtnRef = useRef<HTMLButtonElement | null>(null);
  const [streamClockStr, setStreamClockStr] = useState(() =>
    formatTime(new Date(), { hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    if (settings.showStreamClock === false) return;
    const updateClock = () => {
      setStreamClockStr(formatTime(new Date(), { hour: '2-digit', minute: '2-digit' }));
    };
    updateClock();
    const timer = setInterval(updateClock, 15000);
    return () => clearInterval(timer);
  }, [settings.showStreamClock, formatTime]);

  // Keep latest streamUrl, effectiveHeaders & refresh refs for engine-config re-init without extra recreations
  initialUrlRef.current = channel.streamUrl;
  const initialHeadersRef = useRef(effectiveHeaders);
  initialHeadersRef.current = effectiveHeaders;
  const initialAudioOnlyRef = useRef(isAudioChannel);
  initialAudioOnlyRef.current = isAudioChannel;
  const initialLockedRef = useRef(isCurrentChannelLocked);
  initialLockedRef.current = isCurrentChannelLocked;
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
          showToastRef.current(t('player.watchdogToast', { attempt, max, action }), {
            variant: 'info',
            placement: 'top',
            durationMs: 3800,
          });
        },
        onSignedTokenExpired: async () => {
          const seqAtRefresh = zapSeqRef.current;
          const { channel: curCh, onRefreshSource: refreshFn } = latestChannelAndRefreshRef.current;
          if (!refreshFn || !curCh.sourceId || refreshedTokenForChannelRef.current === curCh.id) {
            return false;
          }
          refreshedTokenForChannelRef.current = curCh.id;
          showToastRef.current('Refreshing expired portal stream token…', {
            variant: 'info',
            placement: 'top',
            durationMs: 3800,
          });

          const refreshedCh = await refreshFn(curCh.sourceId, curCh.id);
          if (seqAtRefresh !== zapSeqRef.current) {
            return false;
          }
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

    // Hard Stream Gate: never load a locked 18+ stream until PIN is verified
    if (!initialLockedRef.current) {
      setStatus('loading');
      setErrorMessage(null);
      engine.loadStream(initialUrlRef.current, undefined, initialHeadersRef.current, {
        isAudioOnly: initialAudioOnlyRef.current,
      });
    } else {
      engine.stop();
    }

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

  // Fast Channel Zapping & Hard Parental Gate: Reuse existing PlaybackEngine instance without recreation
  useEffect(() => {
    zapSeqRef.current += 1;
    if (isCurrentChannelLocked) {
      engineRef.current?.stop();
      setStatus('paused');
      return;
    }
    if (isFirstStreamRef.current) {
      isFirstStreamRef.current = false;
      // The mount effect skipped the first load while the channel was locked.
      // After the PIN, start that stream instead of treating it as already playing.
      if (!mountedLockedRef.current) return;
    }
    if (engineRef.current) {
      setStatus('loading');
      setErrorMessage(null);
      void engineRef.current.loadStream(channel.streamUrl, undefined, effectiveHeaders, {
        isAudioOnly: isAudioChannel,
      });
    }
  }, [channel.streamUrl, effectiveHeaders, isAudioChannel, isCurrentChannelLocked]);

  // Reset token refresh state and show OSD on direct channel open (skip when CH_UP/CH_DOWN zap banner is active)
  useEffect(() => {
    refreshedTokenForChannelRef.current = null;
    if (suppressNextOsdOnZapRef.current) {
      suppressNextOsdOnZapRef.current = false;
      return;
    }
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
      clearTimeout(zapBannerTimerRef.current);
      clearTimeout(numberTimeoutRef.current);
    };
  }, []);

  // 1Hz timeupdate gate: skip invisible React state updates when OSD is hidden; update only on 1s boundaries when visible
  const handleTimeUpdate = useCallback(() => {
    if (!isOsdVisible || !videoRef.current) return;
    const now = performance.now();
    if (now - lastTimeUpdateRef.current < 950) {
      return;
    }

    lastTimeUpdateRef.current = now;
    const cur = videoRef.current.currentTime;
    const dur = videoRef.current.duration;
    const cleanDur = isNaN(dur) || !isFinite(dur) ? 0 : dur;
    const roundedSec = Math.floor(cur);
    const roundedDur = Math.floor(cleanDur);

    if (roundedSec !== lastRoundedSecRef.current) {
      lastRoundedSecRef.current = roundedSec;
      setCurrentTime(cur);
    }
    if (roundedDur !== lastRoundedDurRef.current) {
      lastRoundedDurRef.current = roundedDur;
      setDuration(cleanDur);
    }
    if (cleanDur === 0 && !isLive) {
      setIsLive(true);
    }
  }, [isOsdVisible, isLive]);

  // Parental Control State for Number Dialing & Locked Streams
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pendingChannel, setPendingChannel] = useState<Channel | null>(null);

  // Dismiss Mini Zapping Banner whenever any modal/drawer opens
  useEffect(() => {
    if (isQuickPickerOpen || isInfoModalOpen || isPinModalOpen || isCurrentChannelLocked) {
      hideZapBanner();
    }
  }, [isQuickPickerOpen, isInfoModalOpen, isPinModalOpen, isCurrentChannelLocked, hideZapBanner]);

  // Auto-focus primary recovery button when an offline or error banner is shown
  useEffect(() => {
    if (
      (status === 'offline' || status === 'error') &&
      !isQuickPickerOpen &&
      !isPinModalOpen &&
      !isInfoModalOpen &&
      !isAudioModalOpen
    ) {
      requestAnimationFrame(() => {
        primaryRecoveryBtnRef.current?.focus();
      });
    }
  }, [status, isQuickPickerOpen, isPinModalOpen, isInfoModalOpen, isAudioModalOpen]);

  // Channel direct jump logic (with hard 18+ ParentalService gate)
  const handleNumberInput = useCallback(
    (digit: number) => {
      setNumberBuffer((prev) => {
        const updated = prev + digit.toString();
        clearTimeout(numberTimeoutRef.current);
        numberTimeoutRef.current = setTimeout(() => {
          const targetNum = parseInt(updated, 10);
          const match = channels.find((c) => c.num === targetNum);
          if (match) {
            if (ParentalService.isChannelLocked(match, settings, unlockedGroups)) {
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
    [channels, onChannelChange, settings, unlockedGroups]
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
      globalRemote.clearVisualFocus();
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

  // Remote key handling: Single-press BACK exit + 1-press arrow access to Channels & HUD controls
  useEffect(() => {
    const focusHudButton = (btn: HTMLElement | null | undefined) => {
      if (!btn) return;
      btn.focus();
      globalRemote.applyVisualFocus(btn);
    };

    const wakeAndFocusSelector = (selector: string) => {
      const wasVisible = isOsdVisible;
      triggerOsd();
      const apply = () => {
        const target =
          document.querySelector<HTMLElement>(selector) ||
          document.querySelector<HTMLElement>('.player-hud [data-player-default-focus="true"]');
        focusHudButton(target);
      };
      if (wasVisible) {
        apply();
      } else {
        requestAnimationFrame(apply);
      }
    };

    const unsubscribe = globalRemote.subscribe((event: RemoteEvent) => {
      // Back key dismisses open sub-modals first, otherwise exits player immediately on single press
      if (event.action === 'BACK') {
        event.stopDefaultNavigation?.();
        event.stopPropagation?.();
        event.originalEvent?.preventDefault?.();
        event.originalEvent?.stopPropagation?.();
        if (isPinModalOpen) {
          setIsPinModalOpen(false);
          setPendingChannel(null);
          return;
        }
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
            focusHudButton(bottomControls[idx - 1]);
          }
          triggerOsd();
          return;
        }
        if (event.action === 'RIGHT' && zone === 'bottom') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          const idx = bottomControls.indexOf(focusedHudControl);
          if (idx >= 0 && idx < bottomControls.length - 1) {
            focusHudButton(bottomControls[idx + 1]);
          }
          triggerOsd();
          return;
        }
        if (event.action === 'UP') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          if (zone === 'bottom' && topControl) {
            focusHudButton(topControl);
          }
          triggerOsd();
          return;
        }
        if (event.action === 'DOWN') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          if (zone === 'top' && bottomControls.length > 0) {
            const defBtn =
              document.querySelector<HTMLElement>('.player-hud [data-player-default-focus="true"]') ||
              bottomControls[0];
            focusHudButton(defBtn);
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

      // Passive OSD / Immersive Viewing D-Pad Behavior
      switch (event.action) {
        case 'UP': {
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          if (isOsdVisible) {
            const topControl = document.querySelector<HTMLElement>(
              '.player-hud [data-player-control="true"][data-player-zone="top"]'
            );
            if (topControl) {
              triggerOsd();
              focusHudButton(topControl);
              break;
            }
          }
          handlePrevChannel();
          break;
        }
        case 'DOWN':
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          handleNextChannel();
          break;
        case 'LEFT':
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          wakeAndFocusSelector('.player-hud [data-player-default-focus="true"]');
          break;
        case 'RIGHT':
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          wakeAndFocusSelector('.player-hud [data-player-channels="true"]');
          break;
        case 'ENTER':
          event.stopDefaultNavigation?.();
          event.originalEvent?.preventDefault?.();
          wakeAndFocusSelector('.player-hud [data-player-default-focus="true"]');
          break;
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

      {/* Modern User-Selectable Radio Stage (Fullscreen Audio / Radio Channels) */}
      {isAudioChannel && !isCurrentChannelLocked && (
        <div className="absolute inset-0 z-10 pointer-events-none">
          <RadioStageView
            channel={channel}
            styleId={settings.radioInterface || 'vinyl_studio'}
            visualizerActive={settings.radioVisualizerActive !== false}
            isPlaying={status === 'playing'}
            status={status}
            currentProgramTitle={
              isGenuineZapProgram(currentProgram) ? currentProgram.title.trim() : null
            }
            variant="fullscreen"
          />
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
          className="absolute top-8 left-1/2 -translate-x-1/2 z-40 w-[min(44rem,92vw)] px-5 py-4 rounded-2xl bg-[#120e07]/95 border border-amber-500/40 text-white flex flex-col gap-3 shadow-2xl"
        >
          <div className="flex items-start space-x-3 min-w-0">
            <Radio className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-extrabold text-amber-300 truncate">
                {t('player.offlineSignalTitle')}
              </div>
              <div className="text-xs text-white/75 leading-snug break-words">
                {t('player.offlineSignalDesc', {
                  pattern: errorMessage || 'Offline',
                })}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {backupChannel && (
              <button
                ref={primaryRecoveryBtnRef}
                type="button"
                onClick={() => onChannelChange(backupChannel)}
                className="tv-focusable max-w-full px-3.5 py-1.5 rounded-full bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[16rem]">Backup: {backupChannel.name}</span>
              </button>
            )}
            {isJsonPortalChannel && channel.sourceId && onRefreshSource && (
              <button
                type="button"
                disabled={isRefreshingOfflineSource}
                onClick={async () => {
                  if (!channel.sourceId || !onRefreshSource || isRefreshingOfflineSource) return;
                  setIsRefreshingOfflineSource(true);
                  try {
                    const refreshed = await onRefreshSource(channel.sourceId, channel.id);
                    if (refreshed && refreshed.streamUrl === channel.streamUrl) {
                      const refreshedHeaders = JsonPortalService.resolveEffectiveChannelHeaders(
                        refreshed,
                        playlists
                      );
                      engineRef.current?.loadStream(refreshed.streamUrl, undefined, refreshedHeaders, {
                        isAudioOnly: isAudioChannel,
                      });
                    }
                  } finally {
                    setIsRefreshingOfflineSource(false);
                  }
                }}
                className="tv-focusable px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingOfflineSource ? 'animate-spin' : ''}`} />
                <span>{isRefreshingOfflineSource ? 'Refreshing...' : 'Refresh Portal'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                engineRef.current?.loadStream(channel.streamUrl, undefined, effectiveHeaders, {
                  isAudioOnly: isAudioChannel,
                  ignoreOfflinePlaceholders: true,
                })
              }
              className="tv-focusable px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Play Anyway</span>
            </button>
            <button
              ref={!backupChannel ? primaryRecoveryBtnRef : undefined}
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
        </div>
      )}

      {/* Error / Fallback Banner (Zero Backdrop Blur) */}
      {status === 'error' && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-8 left-1/2 -translate-x-1/2 z-40 w-[min(44rem,92vw)] px-5 py-4 rounded-2xl bg-[#14090b]/95 border border-rose-500/40 text-white flex flex-col gap-3 shadow-2xl"
        >
          <div className="flex items-start space-x-3 min-w-0">
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-extrabold truncate">{t('player.playbackErrorTitle')}</div>
              <div className="text-xs text-rose-200/85 leading-snug break-words">
                {errorMessage || t('player.playbackErrorFallback')}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {backupChannel && (
              <button
                ref={primaryRecoveryBtnRef}
                type="button"
                onClick={() => onChannelChange(backupChannel)}
                className="tv-focusable max-w-full px-3.5 py-1.5 rounded-full bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[16rem]">Backup: {backupChannel.name}</span>
              </button>
            )}
            {isJsonPortalChannel && channel.sourceId && onRefreshSource && (
              <button
                type="button"
                disabled={isRefreshingOfflineSource}
                onClick={async () => {
                  if (!channel.sourceId || !onRefreshSource || isRefreshingOfflineSource) return;
                  setIsRefreshingOfflineSource(true);
                  try {
                    const refreshed = await onRefreshSource(channel.sourceId, channel.id);
                    if (refreshed && refreshed.streamUrl === channel.streamUrl) {
                      const refreshedHeaders = JsonPortalService.resolveEffectiveChannelHeaders(
                        refreshed,
                        playlists
                      );
                      engineRef.current?.loadStream(refreshed.streamUrl, undefined, refreshedHeaders, {
                        isAudioOnly: isAudioChannel,
                      });
                    }
                  } finally {
                    setIsRefreshingOfflineSource(false);
                  }
                }}
                className="tv-focusable px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingOfflineSource ? 'animate-spin' : ''}`} />
                <span>{isRefreshingOfflineSource ? 'Refreshing...' : 'Refresh Portal'}</span>
              </button>
            )}
            <button
              ref={!backupChannel ? primaryRecoveryBtnRef : undefined}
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
        </div>
      )}

      {/* Lightweight Mini Channel Zapping Banner (CH_UP / CH_DOWN without waking full OSD) */}
      {isZapBannerVisible &&
        !isOsdVisible &&
        !isQuickPickerOpen &&
        !isPinModalOpen &&
        !isCurrentChannelLocked && (
          <div className="absolute bottom-8 left-8 z-30 max-w-[min(34rem,88vw)] pointer-events-none select-none">
            <div className="rounded-2xl bg-[#0b0f19]/95 border border-white/15 px-4 py-3 shadow-2xl flex items-center space-x-3.5">
              <ChannelLogo channelName={channel.name} logoUrl={channel.logo} size="md" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center space-x-2 min-w-0">
                  <span className="text-amber-400 font-mono font-black text-base shrink-0">
                    #{channel.num}
                  </span>
                  <span className="text-white font-extrabold text-base truncate min-w-0">
                    {channel.name}
                  </span>
                  <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-xs font-black shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span>{t('common.live')}</span>
                  </span>
                </div>
                <div className="text-xs text-zinc-300 font-semibold truncate mt-0.5">
                  {isGenuineZapProgram(currentProgram)
                    ? `${currentProgram.title.trim()} · ${channel.group}`
                    : `${channel.group}${channel.resolution ? ` · ${channel.resolution}` : ''}`}
                </div>
              </div>
            </div>
          </div>
        )}

      {/* Always-On Corner Clock While Streaming (Shown only after menus, banners, and loading indicators hide) */}
      {settings.showStreamClock !== false &&
        (status === 'playing' || status === 'paused') &&
        !isCurrentChannelLocked &&
        !isOsdVisible &&
        !isQuickPickerOpen &&
        !isInfoModalOpen &&
        !isAudioModalOpen &&
        !isPinModalOpen &&
        !isZapBannerVisible &&
        !numberBuffer && (() => {
          const pos = settings.streamClockPosition || 'top-right';
          const posClasses =
            pos === 'top-left'
              ? sleepTimerRemainingSec && sleepTimerRemainingSec > 0
                ? 'top-20 left-8'
                : 'top-7 left-8'
              : pos === 'bottom-right'
              ? 'bottom-7 right-8'
              : pos === 'bottom-left'
              ? 'bottom-7 left-8'
              : 'top-7 right-8';
          return (
            <div
              aria-hidden="true"
              className={`absolute ${posClasses} z-30 pointer-events-none select-none px-3.5 py-2 rounded-2xl bg-[var(--tv-bg-elevated)]/90 border border-[var(--tv-border)] text-[var(--tv-text-primary)] shadow-xl flex items-center space-x-2 font-mono`}
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
              <Clock className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
              <span className="text-base sm:text-lg font-black tracking-wider leading-none">
                {streamClockStr}
              </span>
            </div>
          );
        })()}

      {/* Direct Channel Number Overlay (masks locked 18+ channel names) */}
      <NumberOverlay
        inputBuffer={numberBuffer}
        matchedChannelName={
          matchedDialChannel
            ? ParentalService.isChannelLocked(matchedDialChannel, settings, unlockedGroups)
              ? t('pin.protectedChannel')
              : matchedDialChannel.name
            : undefined
        }
      />

      {/* Sleep Timer Floating Overlay HUD */}
      <SleepTimerOverlay
        remainingSeconds={sleepTimerRemainingSec ?? null}
        onSetTimerMinutes={onSetSleepTimer ?? (() => {})}
        onCancelTimer={onCancelSleepTimer ?? (() => {})}
      />

      {/* Parental PIN Entry Modal for Locked Channels & Quick-Picker Categories */}
      <PinEntryModal
        isOpen={isPinModalOpen || isCurrentChannelLocked}
        onClose={() => {
          if (isCurrentChannelLocked) {
            onExitPlayer?.();
            return;
          }
          setIsPinModalOpen(false);
          setPendingChannel(null);
          setPendingUnlockGroup(null);
        }}
        onSuccess={() => {
          if (isCurrentChannelLocked) {
            const grp = (channel.group || 'General').trim() || 'General';
            unlockGroup(grp);
            setIsPinModalOpen(false);
            return;
          }
          if (pendingUnlockGroup) {
            unlockGroup(pendingUnlockGroup);
            setPendingUnlockGroup(null);
            setIsPinModalOpen(false);
            return;
          }
          if (pendingChannel) {
            const grp = (pendingChannel.group || 'General').trim() || 'General';
            unlockGroup(grp);
            onChannelChange(pendingChannel);
          }
          setIsPinModalOpen(false);
          setPendingChannel(null);
        }}
        correctPin={settings.parentalPin || '0000'}
        targetName={
          isCurrentChannelLocked
            ? t('pin.protectedChannel')
            : pendingUnlockGroup
            ? pendingUnlockGroup
            : pendingChannel
            ? t('pin.protectedChannel')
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
        isFavorite={favoriteSet.has(channel.id)}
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
        playlists={playlists}
        settings={settings}
        unlockedGroups={unlockedGroups}
        onRequestUnlockGroup={(grp) => {
          setPendingUnlockGroup(grp);
          setIsPinModalOpen(true);
        }}
        currentChannelId={channel.id}
        onSelectChannel={(selectedCh) => {
          if (ParentalService.isChannelLocked(selectedCh, settings, unlockedGroups)) {
            setPendingChannel(selectedCh);
            setIsPinModalOpen(true);
          } else {
            onChannelChange(selectedCh);
          }
        }}
        favoriteIds={favoriteIds}
      />
    </div>
  );
};
