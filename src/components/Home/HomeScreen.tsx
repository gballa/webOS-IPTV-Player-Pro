import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Channel, Program, VodItem, AppTab, AppSettings, PlaylistSource } from '../../types/iptv';
import {
  Play,
  Radio,
  ChevronRight,
  Gauge,
  Hash,
  Moon,
  X,
  Sparkles,
  Flame,
  User,
  RefreshCw,
  CheckCircle2,
  Cpu,
  Wifi,
} from 'lucide-react';
import { ChannelLogo } from '../Common/ChannelLogo';
import { useToast } from '../Common/TvToastContext';
import {
  TvLiveIcon,
  TvGuideIcon,
  TvMoviesIcon,
  TvSeriesIcon,
  TvSettingsIcon,
  TvPlaylistsIcon,
  TvFavoritesIcon,
  TvSearchIcon,
  TvQrIcon,
} from '../Common/TvAppIcons';
import { MobileCompanionCard } from '../Common/MobileCompanionCard';
import { useTranslation } from '../../i18n';

interface HomeScreenProps {
  channels: Channel[];
  programs: Program[];
  vodItems: VodItem[];
  favoriteIds: string[];
  recentIds: string[];
  playlists?: PlaylistSource[];
  settings: AppSettings;
  currentChannel?: Channel | null;
  onNavigateTab: (tab: AppTab) => void;
  onSelectChannel: (channel: Channel, goFullscreen?: boolean) => void;
  onSelectVod: (vod: VodItem) => void;
  onOpenSearch: () => void;
  onToggleFavorite?: (channelId: string) => void;
  onUpdateSettings?: (settings: AppSettings) => void;
  onOpenSettingsSection?: (section: 'playlists' | 'engine' | 'dns' | 'theme' | 'parental' | 'lan' | 'shortcuts') => void;
  sleepTimerRemainingSec?: number | null;
  onSetSleepTimer?: (minutes: number) => void;
  onCancelSleepTimer?: () => void;
  onRefreshActivePlaylist?: () => Promise<void>;
}

export const HomeScreen: React.FC<HomeScreenProps> = React.memo(({
  channels,
  programs,
  vodItems,
  favoriteIds,
  recentIds,
  playlists = [],
  settings,
  currentChannel,
  onNavigateTab,
  onSelectChannel,
  onSelectVod,
  onOpenSearch,
  onToggleFavorite,
  onUpdateSettings,
  onOpenSettingsSection,
  sleepTimerRemainingSec,
  onSetSleepTimer,
  onCancelSleepTimer,
  onRefreshActivePlaylist,
}) => {
  const { t, locale, formatDate, formatTime, formatNumber } = useTranslation();
  const { showToast } = useToast();
  const isEasyLayout = (settings.homeLayout || 'easy') === 'easy';
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');
  const [currentDateFormatted, setCurrentDateFormatted] = useState<string>('');
  const [currentDateStr, setCurrentDateStr] = useState<string>('');
  const [spotlightIndex, setSpotlightIndex] = useState<number>(0);

  // Modals & Popovers
  const [isChannelJumpOpen, setIsChannelJumpOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState('');
  const [isSleepModalOpen, setIsSleepModalOpen] = useState(false);
  const [isLanModalOpen, setIsLanModalOpen] = useState(false);

  // Refresh feedback state
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Live real-time clock ticker (throttled to 15s since display is HH:MM, avoiding 1Hz full HomeScreen re-renders)
  useEffect(() => {
    const updateDateTime = () => {
      const now = new Date();
      setCurrentTimeStr(formatTime(now));
      setCurrentDateFormatted(formatDate(now, { day: '2-digit', month: '2-digit', year: 'numeric' }));
      setCurrentDateStr(formatDate(now, { weekday: 'long', month: 'short', day: 'numeric' }));
    };
    updateDateTime();
    const timer = setInterval(updateDateTime, 15000);
    return () => clearInterval(timer);
  }, [locale, formatDate, formatTime]);

  const handleRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      if (onRefreshActivePlaylist) {
        await onRefreshActivePlaylist();
      }
      showToast(t('home.refreshSuccess', { count: formatNumber(channels.length) }), {
        variant: 'success',
      });
    } catch (err: any) {
      showToast(t('home.refreshFailed', { error: err.message || 'Connection error' }), {
        variant: 'error',
      });
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, onRefreshActivePlaylist, t, formatNumber, channels.length, showToast]);

  const now = Date.now();

  // Exact catalog counts (never substitute fake counts when a playlist is Live-TV-only)
  const movieCount = useMemo(
    () => vodItems.filter((v) => v.type === 'movie').length,
    [vodItems]
  );
  const seriesCount = useMemo(
    () => vodItems.filter((v) => v.type === 'series').length,
    [vodItems]
  );
  const activePlaylist = useMemo(
    () => playlists.find((p) => p.enabled) || playlists[0] || null,
    [playlists]
  );

  // Favorite & Recent Channels (skipped in Easy layout to avoid scanning 3,000+ channels)
  const favoriteChannels = useMemo(
    () => (isEasyLayout ? [] : channels.filter((c) => favoriteIds.includes(c.id))),
    [channels, favoriteIds, isEasyLayout]
  );
  const recentChannels = useMemo(
    () => (isEasyLayout ? [] : channels.filter((c) => recentIds.includes(c.id))),
    [channels, recentIds, isEasyLayout]
  );

  const featuredLiveChannel = currentChannel || channels[0] || null;

  // Precomputed O(1) program lookup map (skipped in Easy layout for zero main-thread overhead)
  const scheduleMap = useMemo(() => {
    const map = new Map<
      string,
      { current: Program | null; next: Program | null; progressPercent: number; timeRemainingMin: number }
    >();
    if (isEasyLayout) return map;

    const progsByChannel = new Map<string, Program[]>();
    for (let i = 0; i < programs.length; i++) {
      const p = programs[i];
      let arr = progsByChannel.get(p.channelId);
      if (!arr) {
        arr = [];
        progsByChannel.set(p.channelId, arr);
      }
      arr.push(p);
    }

    for (const [chId, chProgs] of progsByChannel.entries()) {
      const curr =
        chProgs.find((p) => p.start <= now && p.end > now) ||
        chProgs[0] ||
        null;
      const nxt = chProgs.find((p) => p.start >= now) || chProgs[1] || null;

      let progressPercent = 45;
      let timeRemainingMin = 25;
      if (curr && curr.end > curr.start) {
        const total = curr.end - curr.start;
        const elapsed = Math.max(0, now - curr.start);
        progressPercent = Math.min(100, Math.max(0, Math.round((elapsed / total) * 100)));
        timeRemainingMin = Math.max(1, Math.round((curr.end - now) / 60000));
      }

      map.set(chId, { current: curr, next: nxt, progressPercent, timeRemainingMin });
    }

    return map;
  }, [programs, now, isEasyLayout]);

  const getProgramInfo = (channelId: string) => {
    return (
      scheduleMap.get(channelId) || {
        current: null,
        next: null,
        progressPercent: 50,
        timeRemainingMin: 25,
      }
    );
  };

  // Build Spotlight Items: mixes top live channels with top 4K VOD premiere items (Classic mode only)
  const spotlightItems = useMemo(() => {
    if (isEasyLayout) return [];
    const items: Array<{
      id: string;
      type: 'live' | 'vod';
      channel?: Channel;
      vod?: VodItem;
      title: string;
      subtitle: string;
      badgeText: string;
      description: string;
      backdropUrl: string;
      logoUrl?: string;
      progress?: number;
      specs: string[];
    }> = [];

    const featuredLive = currentChannel || favoriteChannels[0] || channels[0];
    if (featuredLive) {
      const prog = getProgramInfo(featuredLive.id);
      items.push({
        id: `live-${featuredLive.id}`,
        type: 'live',
        channel: featuredLive,
        title: prog.current?.title || `${featuredLive.name} Live Broadcast`,
        subtitle: `Channel #${featuredLive.num} · ${featuredLive.name}`,
        badgeText: 'Live Broadcast Spotlight',
        description:
          prog.current?.description ||
          `High-definition broadcast stream with instant hardware decoding powered by ${settings.playerEngine.toUpperCase()}.`,
        backdropUrl:
          'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=1600&auto=format&fit=crop&q=80',
        logoUrl: featuredLive.logo,
        progress: prog.progressPercent,
        specs: [
          featuredLive.group || 'Live TV',
          featuredLive.resolution || '1080p',
          featuredLive.fps ? `${featuredLive.fps} FPS` : '60 FPS',
          featuredLive.audioCodec || 'Dolby Atmos',
          `${prog.timeRemainingMin}m remaining`,
        ],
      });
    }

    vodItems.slice(0, 3).forEach((vod) => {
      items.push({
        id: `vod-${vod.id}`,
        type: 'vod',
        vod: vod,
        title: vod.title,
        subtitle: `${vod.year || '2024'} · ${vod.genre || 'Cinema'} · ★ ${vod.rating || '8.8'}`,
        badgeText: vod.type === 'series' ? 'TV Boxset Premiere' : '4K UHD Cinema Feature',
        description:
          vod.plot ||
          'Mastered in ultra-high bitrate 4K with cinema spatial sound. Stream instantly on-demand.',
        backdropUrl:
          vod.backdrop ||
          vod.poster ||
          'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=1600&auto=format&fit=crop&q=80',
        progress: vod.watchProgressSec && vod.duration ? Math.round((vod.watchProgressSec / vod.duration) * 100) : undefined,
        specs: [
          vod.type === 'series' ? 'Series' : 'Movie',
          vod.genre || 'Cinema',
          vod.year || '2024',
          '4K Dolby Vision',
          'Dolby Atmos 5.1',
        ],
      });
    });

    return items;
  }, [isEasyLayout, currentChannel, favoriteChannels, channels, vodItems, settings.playerEngine, scheduleMap]);

  const currentSpotlight = spotlightItems[spotlightIndex] || spotlightItems[0];

  useEffect(() => {
    if (isEasyLayout || spotlightItems.length <= 1) return;
    const interval = setInterval(() => {
      setSpotlightIndex((prev) => (prev + 1) % spotlightItems.length);
    }, 12000);
    return () => clearInterval(interval);
  }, [isEasyLayout, spotlightItems.length]);

  const availableGroups = useMemo(() => {
    if (isEasyLayout) return ['All'];
    const set = new Set<string>();
    channels.forEach((c) => {
      if (c.group) set.add(c.group);
    });
    return ['All', ...Array.from(set).slice(0, 7)];
  }, [channels, isEasyLayout]);

  const onAirChannels = useMemo(() => {
    if (isEasyLayout) return [];
    if (selectedCategory === 'All') return channels.slice(0, 10);
    return channels.filter((c) => c.group === selectedCategory).slice(0, 10);
  }, [channels, selectedCategory, isEasyLayout]);

  const continueWatchingItems = useMemo(() => {
    if (isEasyLayout || vodItems.length === 0) return [];
    return vodItems
      .filter((v) => (v.watchProgressSec || 0) > 0)
      .slice(0, 3)
      .map((v) => {
        const dur = v.duration && v.duration > 0 ? v.duration : 5400;
        const prog = Math.min(99, Math.max(5, Math.round(((v.watchProgressSec || 0) / dur) * 100)));
        const remMin = Math.max(1, Math.round(Math.max(60, dur - (v.watchProgressSec || 0)) / 60));
        return {
          ...v,
          progressPercent: prog,
          timeLeft: t('home.sleepLeft', { time: `${remMin}m` }),
        };
      });
  }, [vodItems, isEasyLayout, t]);

  const primeTimeHighlights = useMemo(() => {
    if (isEasyLayout) return [];
    const highlights: Array<{
      channel: Channel;
      program: Program;
      timeStr: string;
      isFav: boolean;
    }> = [];

    const topChannels = [...favoriteChannels, ...channels].slice(0, 4);
    for (const ch of topChannels) {
      const info = getProgramInfo(ch.id);
      if (info.next) {
        highlights.push({
          channel: ch,
          program: info.next,
          timeStr: formatTime(info.next.start, { hour: '2-digit', minute: '2-digit' }),
          isFav: favoriteIds.includes(ch.id),
        });
      }
    }
    return highlights;
  }, [isEasyLayout, favoriteChannels, channels, favoriteIds, scheduleMap, formatTime]);

  const matchedChannel = useMemo(() => {
    if (!jumpInput) return null;
    const num = parseInt(jumpInput, 10);
    if (isNaN(num)) return null;
    return channels.find((c) => c.num === num) || null;
  }, [jumpInput, channels]);

  const handleExecuteJump = () => {
    if (matchedChannel) {
      onSelectChannel(matchedChannel, true);
      setIsChannelJumpOpen(false);
      setJumpInput('');
    }
  };

  const formatSleepMinutes = (sec?: number | null) => {
    if (!sec || sec <= 0) return t('home.sleepOff');
    const mins = Math.ceil(sec / 60);
    return t('home.sleepLeft', { time: `${mins}m` });
  };

  const handleToggleLayout = () => {
    if (onUpdateSettings) {
      onUpdateSettings({
        ...settings,
        homeLayout: isEasyLayout ? 'classic' : 'easy',
      });
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-y-auto bg-[var(--tv-bg-primary)] select-none">
      {isEasyLayout ? (
        /* =====================================================================
           SMARTERS PRO 10-FOOT HERO LAUNCHER (Default `easy` Layout)
           Asymmetric 5-card hero grid, clean top utility header, and status bar
           ===================================================================== */
        <div className="flex-1 flex flex-col justify-between p-4 sm:p-5 lg:p-6 select-none smarters-bg-canvas relative overflow-hidden h-full">
          {/* Subtle Non-Invasive Top 2px Refresh Sweep Hairline */}
          {isRefreshing && (
            <div className="absolute inset-x-0 top-0 h-[2px] bg-white/[0.05] overflow-hidden z-20 pointer-events-none">
              <div
                className="tv-loader-beam h-full w-1/3"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 0%, var(--tv-accent, #00d2ff) 50%, transparent 100%)',
                }}
              />
            </div>
          )}

          {/* Lightweight Zero-Blur Geometric Background Accents (Chromium 53 Safe) */}
          <div className="smarters-geo-tile w-96 h-96 -top-24 -left-20 opacity-25" />
          <div className="smarters-geo-tile w-[30rem] h-[30rem] -bottom-32 -right-24 opacity-15" />
          <div className="smarters-geo-tile w-64 h-64 top-1/3 left-2/3 opacity-10" />

          {/* TOP HEADER BAR */}
          <header className="relative z-10 flex items-center justify-between gap-4 px-2 py-1">
            {/* Left: Brand Identity */}
            <div className="flex items-center space-x-3.5 min-w-0 shrink-0">
              <img
                src="./assets/largeIcon.png"
                alt={t('common.appFullName')}
                className="w-10 h-10 lg:w-11 lg:h-11 object-contain drop-shadow-md shrink-0"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = './assets/icon.png';
                }}
              />
              <div className="flex items-center space-x-2.5 min-w-0">
                <h1 className="text-xl lg:text-2xl font-black text-[var(--tv-text-primary)] tracking-tight leading-none truncate min-w-0">
                  {t('common.appName')}
                </h1>
                <span className="px-2 py-0.5 rounded-md bg-gradient-to-r from-pink-500 to-purple-600 text-[0.65rem] lg:text-xs font-black text-white uppercase tracking-wider shadow-sm shrink-0">
                  {t('common.proBadge')}
                </span>
              </div>
            </div>

            {/* Right: Clock & Date pill, Profile button, Refresh button, Search button, Sleep pill */}
            <div className="flex items-center space-x-3 shrink-0">
              {/* Compact Clock + Date Pill */}
              <div className="flex items-center space-x-2.5 px-4 py-2 rounded-full bg-[var(--smarters-surface)] border border-[var(--smarters-border)] text-xs font-mono text-[var(--tv-text-secondary)] shadow-sm shrink-0">
                <span className="font-extrabold text-[var(--tv-text-primary)] text-sm tracking-wide">
                  {currentTimeStr || '12:00'}
                </span>
                <span className="text-[var(--tv-text-muted)]">|</span>
                <span className="text-[var(--tv-text-secondary)] font-semibold">
                  {currentDateFormatted || '01/01/2026'}
                </span>
              </div>

              {/* Circular Search Icon Button */}
              <button
                type="button"
                onClick={onOpenSearch}
                className="tv-focusable w-11 h-11 rounded-full bg-[var(--smarters-surface)] border border-[var(--smarters-border)] hover:border-[var(--tv-border-hover)] flex items-center justify-center text-[var(--tv-text-primary)] cursor-pointer transition-colors shadow-sm"
                title={t('home.headerSearchTooltip')}
              >
                <TvSearchIcon className="w-5 h-5" />
              </button>

              {/* Circular Profile Icon Button (Routes to Settings -> Sources/Playlists) */}
              <button
                type="button"
                onClick={() => {
                  if (onOpenSettingsSection) {
                    onOpenSettingsSection('playlists');
                  } else {
                    onNavigateTab('settings');
                  }
                }}
                className="tv-focusable w-11 h-11 rounded-full bg-[var(--smarters-surface)] border border-[var(--smarters-border)] hover:border-[var(--tv-border-hover)] flex items-center justify-center text-[var(--tv-text-primary)] cursor-pointer transition-colors shadow-sm"
                title={t('home.headerAccountsTooltip')}
              >
                <User className="w-5 h-5 stroke-[2.25]" />
              </button>

              {/* Circular Refresh Icon Button */}
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                className={`tv-focusable w-11 h-11 rounded-full bg-[#131722] border border-white/15 hover:border-white/40 flex items-center justify-center text-zinc-200 hover:text-white cursor-pointer transition-colors shadow-sm ${isRefreshing ? 'opacity-70 pointer-events-none' : ''
                  }`}
                title={t('home.headerRefreshTooltip')}
              >
                <RefreshCw
                  className={`w-5 h-5 stroke-[2.25] ${isRefreshing ? 'animate-spin text-[var(--tv-accent)]' : ''
                    }`}
                />
              </button>

              {/* Sleep Timer Indicator Pill if active */}
              {sleepTimerRemainingSec && sleepTimerRemainingSec > 0 && (
                <button
                  type="button"
                  onClick={() => setIsSleepModalOpen(true)}
                  className="tv-focusable px-3 py-1.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold flex items-center space-x-1.5 cursor-pointer shadow-sm"
                  title={t('home.headerSleepTooltip')}
                >
                  <Moon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>{formatSleepMinutes(sleepTimerRemainingSec)}</span>
                </button>
              )}
            </div>
          </header>

          {/* CENTER 5-CARD ASYMMETRIC HERO GRID */}
          <section
            aria-label={t('home.cardLiveTitle')}
            className="relative z-10 flex-1 grid grid-cols-1 md:grid-cols-[1.08fr_1fr_1fr] md:grid-rows-[1.85fr_1fr] gap-4 lg:gap-5 my-2.5 sm:my-3 lg:my-4 p-2 items-stretch min-h-0 overflow-visible"
          >
            {/* CARD 1: LIVE TV (Left column, spanning 2 rows, tall hero card) */}
            <button
              type="button"
              data-tv-autofocus="true"
              onClick={() => onNavigateTab('live')}
              className="tv-card-focus md:row-span-2 rounded-3xl p-5 lg:p-7 flex flex-col justify-between relative overflow-hidden border border-white/15 text-left cursor-pointer shadow-xl min-h-0"
              style={{
                background: 'linear-gradient(145deg, #43c6a8 0%, #3b82f6 52%, #3141c9 100%)',
              }}
            >
              {/* Subtle background TV watermark */}
              <div className="absolute -top-6 -right-6 opacity-10 pointer-events-none">
                <TvLiveIcon className="w-56 h-56 text-white" />
              </div>

              {/* Top Count Pill */}
              <div className="relative z-10 flex items-center justify-between">
                <span className="px-3 py-1 rounded-full bg-black/30 border border-white/20 text-xs font-bold text-white uppercase tracking-wider shrink-0">
                  {t('home.cardLiveSubtitle', { count: formatNumber(channels.length) })}
                </span>
              </div>

              {/* Centered Large TV Icon */}
              <div className="flex-1 flex flex-col items-center justify-center py-3 lg:py-5">
                <div className="w-20 h-20 lg:w-28 lg:h-28 rounded-3xl bg-white/15 border border-white/25 flex items-center justify-center shadow-inner">
                  <TvLiveIcon className="w-12 h-12 lg:w-16 lg:h-16 text-white" />
                </div>
              </div>

              {/* Bottom Information */}
              <div className="relative z-10 space-y-1.5 min-w-0">
                <h2 className="text-2xl sm:text-3xl lg:text-4xl font-black text-white tracking-tight leading-none truncate min-w-0">
                  {t('home.cardLiveTitle')}
                </h2>
                <p className="text-xs lg:text-sm font-semibold text-white/90 truncate min-w-0 line-clamp-1">
                  {featuredLiveChannel
                    ? `${t('home.playingNow')}: #${featuredLiveChannel.num} ${featuredLiveChannel.name}`
                    : t('home.classicLiveDesc')}
                </p>
              </div>
            </button>

            {/* CARD 2: MOVIES (Top-middle card) */}
            <button
              type="button"
              onClick={() => onNavigateTab('vod')}
              className="tv-card-focus rounded-3xl p-5 lg:p-6 flex flex-col justify-between relative overflow-hidden border border-white/15 text-left cursor-pointer shadow-xl"
              style={{
                background: 'linear-gradient(135deg, #ec3b65 0%, #f17238 55%, #f59e0b 100%)',
              }}
            >
              <div className="absolute -top-4 -right-4 opacity-10 pointer-events-none">
                <TvMoviesIcon className="w-40 h-40 text-white" />
              </div>

              <div className="flex-1 flex flex-col items-center justify-center py-4">
                <div className="w-16 h-16 lg:w-20 lg:h-20 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shadow-inner">
                  <TvMoviesIcon className="w-9 h-9 lg:w-11 lg:h-11 text-white" />
                </div>
              </div>

              <div className="relative z-10 space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <h2 className="text-xl sm:text-2xl lg:text-3xl font-black text-white tracking-tight leading-none truncate min-w-0">
                    {t('home.cardMoviesTitle')}
                  </h2>
                  <span className="px-2 py-0.5 lg:px-2.5 rounded-full bg-black/35 border border-white/20 text-[0.7rem] lg:text-xs font-bold text-white uppercase shrink-0">
                    {t('home.cardMoviesSubtitle', { count: formatNumber(movieCount) })}
                  </span>
                </div>
                <p className="text-xs text-white/90 font-medium truncate min-w-0 line-clamp-1">
                  {t('home.classicVodDesc')}
                </p>
              </div>
            </button>

            {/* CARD 3: SERIES (Top-right card) */}
            <button
              type="button"
              onClick={() => onNavigateTab('series')}
              className="tv-card-focus rounded-3xl p-5 lg:p-6 flex flex-col justify-between relative overflow-hidden border border-white/15 text-left cursor-pointer shadow-xl min-h-0"
              style={{
                background: 'linear-gradient(135deg, #9333ea 0%, #6366f1 55%, #60a5fa 100%)',
              }}
            >
              <div className="absolute -top-4 -right-4 opacity-10 pointer-events-none">
                <TvSeriesIcon className="w-40 h-40 text-white" />
              </div>

              <div className="flex-1 flex flex-col items-center justify-center py-4">
                <div className="w-16 h-16 lg:w-20 lg:h-20 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shadow-inner">
                  <TvSeriesIcon className="w-9 h-9 lg:w-11 lg:h-11 text-white" />
                </div>
              </div>

              <div className="relative z-10 space-y-1 min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <h2 className="text-xl sm:text-2xl lg:text-3xl font-black text-white tracking-tight leading-none truncate min-w-0">
                    {t('home.cardSeriesTitle')}
                  </h2>
                  <span className="px-2 py-0.5 lg:px-2.5 rounded-full bg-black/35 border border-white/20 text-[0.7rem] lg:text-xs font-bold text-white uppercase shrink-0">
                    {t('home.cardSeriesSubtitle', { count: formatNumber(seriesCount) })}
                  </span>
                </div>
                <p className="text-xs text-white/90 font-medium truncate min-w-0 line-clamp-1">
                  {t('home.classicSeriesDesc')}
                </p>
              </div>
            </button>

            {/* CARD 4: SETTINGS (Bottom-middle horizontal bar) */}
            <button
              type="button"
              onClick={() => onNavigateTab('settings')}
              className="tv-card-focus rounded-2xl px-5 lg:px-6 py-3.5 lg:py-4 flex items-center space-x-4 border border-white/15 text-left cursor-pointer shadow-lg min-h-0"
              style={{
                background: 'linear-gradient(90deg, #457968 0%, #639681 100%)',
              }}
            >
              <div className="w-11 h-11 lg:w-13 lg:h-13 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                <TvSettingsIcon className="w-6 h-6 lg:w-7 lg:h-7 text-white" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-lg sm:text-xl lg:text-2xl font-black text-white tracking-tight leading-none truncate min-w-0">
                  {t('home.cardSettingsTitle')}
                </h3>
                <p className="text-xs text-white/90 font-medium truncate min-w-0 line-clamp-1 mt-1">
                  {t('home.cardSettingsSubtitle')}
                </p>
              </div>
            </button>

            {/* CARD 5: PLAYLISTS (Bottom-right horizontal bar) */}
            <button
              type="button"
              onClick={() => {
                if (onOpenSettingsSection) {
                  onOpenSettingsSection('playlists');
                } else {
                  onNavigateTab('settings');
                }
              }}
              className="tv-card-focus rounded-2xl px-5 lg:px-6 py-3.5 lg:py-4 flex items-center space-x-4 border border-white/15 text-left cursor-pointer shadow-lg min-h-0"
              style={{
                background: 'linear-gradient(90deg, #457968 0%, #639681 100%)',
              }}
            >
              <div className="w-11 h-11 lg:w-13 lg:h-13 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                <TvPlaylistsIcon className="w-6 h-6 lg:w-7 lg:h-7 text-white" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-lg sm:text-xl lg:text-2xl font-black text-white tracking-tight leading-none truncate min-w-0">
                  {t('home.cardPlaylistsTitle')}
                </h3>
                <p className="text-xs text-white/90 font-medium truncate min-w-0 line-clamp-1 mt-1">
                  {t('home.cardPlaylistsSubtitle', { count: formatNumber(playlists.length || 1) })}
                </p>
              </div>
            </button>
          </section>

          {/* BOTTOM STATUS BAR */}
          <footer className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 px-2 py-1 text-xs sm:text-sm shrink-0 min-w-0">
            {/* Left: Active Playlist Status Pill */}
            <button
              type="button"
              onClick={() => {
                if (featuredLiveChannel) {
                  onSelectChannel(featuredLiveChannel, true);
                } else if (onOpenSettingsSection) {
                  onOpenSettingsSection('playlists');
                }
              }}
              className="tv-focusable px-3.5 py-1.5 lg:px-4 lg:py-2 rounded-full bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] hover:border-[var(--tv-border-hover)] text-xs font-semibold text-[var(--tv-text-secondary)] flex items-center space-x-2.5 cursor-pointer shadow-sm transition-colors min-w-0 max-w-full"
              title={t('home.headerAccountsTooltip')}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0"></span>
              <span className="text-[var(--tv-text-primary)] font-bold truncate min-w-0 max-w-[14rem] line-clamp-1">
                {activePlaylist ? activePlaylist.name : t('common.appFullName')}
              </span>
              <span className="text-[var(--tv-text-muted)] shrink-0">·</span>
              <span className="font-mono text-[var(--tv-text-secondary)] shrink-0">
                {t('home.cardLiveSubtitle', { count: formatNumber(channels.length) })}
              </span>
            </button>

            {/* Right: Engine/DNS pill, LAN Companion pill, Channel Jump pill */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="px-3 py-1.5 lg:px-3.5 lg:py-2 rounded-full bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] text-xs text-[var(--tv-text-secondary)] font-mono shadow-sm flex items-center space-x-2 shrink-0">
                <span className="truncate">
                  {t('home.engineLabel')} <strong className="text-[var(--tv-text-primary)] uppercase">{settings.playerEngine}</strong>
                </span>
                <span className="text-[var(--tv-text-muted)]">·</span>
                <span className="truncate">
                  {t('home.dnsLabel')}{' '}
                  <strong className="text-[var(--tv-text-primary)]">
                    {settings.dnsEnabled === false ? 'DHCP' : settings.primaryDns || '1.1.1.1'}
                  </strong>
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsLanModalOpen(true)}
                className="tv-focusable px-3 py-1.5 lg:px-3.5 lg:py-2 rounded-full bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] hover:border-[var(--tv-border-hover)] text-xs font-semibold text-[var(--tv-text-secondary)] flex items-center space-x-1.5 cursor-pointer shadow-sm transition-colors shrink-0"
                title={t('home.lanModalTitle')}
              >
                <TvQrIcon className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
                <span className="truncate">{t('home.lanSetupLabel', { port: settings.lanPort || 8080 })}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsChannelJumpOpen(true)}
                className="tv-focusable px-3 py-1.5 lg:px-3.5 lg:py-2 rounded-full bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] hover:border-[var(--tv-border-hover)] text-xs font-semibold text-[var(--tv-text-secondary)] flex items-center space-x-1.5 cursor-pointer shadow-sm transition-colors shrink-0"
                title={t('home.channelJumpSubtitle')}
              >
                <Hash className="w-3.5 h-3.5 text-[var(--tv-accent)] shrink-0" />
                <span className="truncate">{t('home.channelJumpLabel')}</span>
              </button>
            </div>
          </footer>
        </div>
      ) : (
        <div className="flex-1 flex flex-col justify-between p-4 sm:p-6 lg:p-7 select-none smarters-bg-canvas text-[var(--tv-text-primary)] relative overflow-hidden h-full">
          {/* Subtle Top 2px Refresh Sweep Hairline */}
          {isRefreshing && (
            <div className="absolute inset-x-0 top-0 h-[2px] bg-white/[0.05] overflow-hidden z-20 pointer-events-none">
              <div
                className="tv-loader-beam h-full w-1/3"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 0%, var(--tv-accent, #00d2ff) 50%, transparent 100%)',
                }}
              />
            </div>
          )}

          {/* Lightweight Zero-Blur Geometric Background Accents (Chromium 53 Safe) */}
          <div className="smarters-geo-tile w-96 h-96 -top-24 -left-20 opacity-20" />
          <div className="smarters-geo-tile w-[30rem] h-[30rem] -bottom-32 -right-24 opacity-15" />

          {/* TOP HEADER BAR: Brand Left | Search + Date + Clock Right */}
          <header className="relative z-10 flex items-center justify-between gap-4 px-1 pb-3 shrink-0">
            <div className="flex items-center space-x-3.5 min-w-0">
              <img
                src="./assets/largeIcon.png"
                alt={t('common.appFullName')}
                className="w-11 h-11 lg:w-12 lg:h-12 object-contain drop-shadow-md shrink-0"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = './assets/icon.png';
                }}
              />
              <div className="flex items-center space-x-2.5 min-w-0">
                <h1 className="text-xl lg:text-2xl font-black text-white tracking-tight leading-none truncate">
                  {t('common.appName')}
                </h1>
                <span className="px-2.5 py-0.5 rounded-md bg-[var(--tv-accent)] text-black text-xs font-black uppercase tracking-wider shrink-0">
                  {t('common.proBadge')}
                </span>
              </div>
            </div>

            <div className="flex items-center space-x-3 shrink-0">
              <button
                type="button"
                onClick={onOpenSearch}
                className="tv-focusable w-11 h-11 rounded-full bg-[var(--smarters-surface)] border border-white/15 hover:border-white/40 flex items-center justify-center text-white cursor-pointer transition-colors"
                title={t('home.headerSearchTooltip')}
                aria-label={t('common.search')}
              >
                <TvSearchIcon className="w-5 h-5" />
              </button>

              <div className="flex items-center space-x-3 px-4 py-2 rounded-2xl bg-[var(--smarters-surface)] border border-white/12 shadow-sm">
                <span className="text-xs sm:text-sm font-semibold text-zinc-300 hidden sm:inline">
                  {currentDateStr || t('live.today')}
                </span>
                <span className="text-zinc-600 hidden sm:inline">|</span>
                <span className="font-mono text-xl sm:text-2xl font-black text-white tracking-wider leading-none">
                  {currentTimeStr || '00:00'}
                </span>
              </div>
            </div>
          </header>

          {/* MAIN 2-COLUMN DASHBOARD */}
          <div className="relative z-10 flex-1 min-h-0 flex flex-col md:flex-row gap-4 lg:gap-5">
            {/* LEFT COLUMN: Framed Navigation Sidebar + Status Pills */}
            <aside className="w-full md:w-[25%] md:min-w-[16rem] md:max-w-[21rem] flex flex-col justify-between gap-3 min-h-0 shrink-0">
              <nav
                aria-label="Home Navigation"
                className="flex-1 min-h-0 overflow-y-auto rounded-2xl bg-[var(--smarters-surface)] border border-white/15 p-2.5 space-y-1.5 shadow-xl"
              >
                {[
                  {
                    id: 'live',
                    label: t('home.cardLiveTitle'),
                    icon: <TvLiveIcon className="w-5 h-5" />,
                    badge: formatNumber(channels.length),
                    primary: true,
                    onClick: () => onNavigateTab('live'),
                  },
                  {
                    id: 'vod',
                    label: t('home.cardMoviesTitle'),
                    icon: <TvMoviesIcon className="w-5 h-5" />,
                    badge: movieCount > 0 ? formatNumber(movieCount) : undefined,
                    onClick: () => onNavigateTab('vod'),
                  },
                  {
                    id: 'series',
                    label: t('home.cardSeriesTitle'),
                    icon: <TvSeriesIcon className="w-5 h-5" />,
                    badge: seriesCount > 0 ? formatNumber(seriesCount) : undefined,
                    onClick: () => onNavigateTab('series'),
                  },
                  {
                    id: 'playlists',
                    label: t('home.cardPlaylistsTitle'),
                    icon: <TvPlaylistsIcon className="w-5 h-5" />,
                    badge: playlists.length > 0 ? formatNumber(playlists.length) : undefined,
                    onClick: () => {
                      if (onOpenSettingsSection) onOpenSettingsSection('playlists');
                      else onNavigateTab('settings');
                    },
                  },
                  {
                    id: 'epg',
                    label: t('epg.title'),
                    icon: <TvGuideIcon className="w-5 h-5" />,
                    onClick: () => onNavigateTab('epg'),
                  },
                  {
                    id: 'settings',
                    label: t('home.cardSettingsTitle'),
                    icon: <TvSettingsIcon className="w-5 h-5" />,
                    onClick: () => onNavigateTab('settings'),
                  },
                  {
                    id: 'jump',
                    label: t('home.channelJumpLabel'),
                    icon: <Hash className="w-5 h-5" />,
                    onClick: () => setIsChannelJumpOpen(true),
                  },
                  {
                    id: 'reload',
                    label: t('settings.sources.reload'),
                    icon: <RefreshCw className={`w-5 h-5 ${isRefreshing ? 'animate-spin' : ''}`} />,
                    onClick: () => void handleRefresh(),
                  },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-tv-autofocus={item.primary ? 'true' : undefined}
                    onClick={item.onClick}
                    className={`tv-focusable w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      item.primary
                        ? 'bg-[var(--tv-accent)] text-black font-black shadow-md'
                        : 'bg-white/[0.04] hover:bg-white/[0.1] border border-white/8 text-white font-bold'
                    }`}
                  >
                    <div className="flex items-center space-x-3 min-w-0">
                      <span className={`shrink-0 ${item.primary ? 'text-black' : 'text-[var(--tv-accent)]'}`}>
                        {item.icon}
                      </span>
                      <span className="text-sm sm:text-base truncate">{item.label}</span>
                    </div>
                    {item.badge && (
                      <span
                        className={`px-2 py-0.5 rounded-md font-mono text-xs font-black shrink-0 ${
                          item.primary ? 'bg-black/20 text-black' : 'bg-white/10 text-zinc-200'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                ))}
              </nav>

              {/* Bottom-Left Playlist & Status Pills */}
              <div className="space-y-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenSettingsSection) onOpenSettingsSection('playlists');
                    else onNavigateTab('settings');
                  }}
                  className="tv-focusable w-full px-3.5 py-2.5 rounded-xl bg-[var(--smarters-surface)] border border-white/12 hover:border-white/30 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <TvPlaylistsIcon className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
                    <span className="text-xs sm:text-sm font-bold text-white truncate">
                      {activePlaylist ? activePlaylist.name : t('common.appFullName')}
                    </span>
                  </div>
                  <span className="font-mono text-xs text-zinc-300 shrink-0">
                    {formatNumber(channels.length)}
                  </span>
                </button>

                <div className="px-3.5 py-2 rounded-xl bg-[var(--smarters-surface)] border border-white/12 flex items-center space-x-2 text-xs font-semibold text-zinc-300">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    Status: <strong className="text-emerald-300">{t('common.online')}</strong>
                  </span>
                </div>
              </div>
            </aside>

            {/* RIGHT COLUMN: Featured Live Channels Showcase + Bottom System Pills */}
            <section className="flex-1 min-w-0 flex flex-col justify-between gap-3 min-h-0">
              <div className="flex-1 min-h-0 rounded-2xl bg-[var(--smarters-surface)] border border-white/15 p-4 sm:p-5 flex flex-col justify-between shadow-xl">
                <div className="flex items-center justify-between gap-3 pb-3 shrink-0">
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
                    <h2 className="text-base sm:text-lg font-black text-white tracking-tight truncate">
                      {t('home.playingNow')}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('live')}
                    className="tv-focusable px-3.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-xs font-bold text-zinc-200 cursor-pointer shrink-0"
                  >
                    {t('home.cardLiveSubtitle', { count: formatNumber(channels.length) })}
                  </button>
                </div>

                {channels.length > 0 ? (
                  <div className="flex-1 min-h-0 grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {channels.slice(0, 4).map((ch, idx) => {
                      const prog = scheduleMap.get(ch.id)?.current;
                      const cardGradients = [
                        'linear-gradient(160deg, #1d4ed8 0%, #0f172a 100%)',
                        'linear-gradient(160deg, #7c3aed 0%, #0f172a 100%)',
                        'linear-gradient(160deg, #0f766e 0%, #0f172a 100%)',
                        'linear-gradient(160deg, #be185d 0%, #0f172a 100%)',
                      ];
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => onSelectChannel(ch, true)}
                          style={{ background: cardGradients[idx % cardGradients.length] }}
                          className="tv-card-focus rounded-2xl border border-white/15 p-4 flex flex-col justify-between text-left cursor-pointer shadow-lg overflow-hidden min-h-0"
                        >
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span className="px-2.5 py-0.5 rounded-full bg-black/40 border border-white/15 text-xs font-bold text-emerald-300 flex items-center space-x-1.5 shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              <span>{t('common.live')}</span>
                            </span>
                            <span className="font-mono text-xs font-black text-white/85 shrink-0">
                              #{ch.num}
                            </span>
                          </div>

                          <div className="flex-1 flex flex-col items-center justify-center py-3 min-h-0">
                            <ChannelLogo
                              channelName={ch.name}
                              logoUrl={ch.logo}
                              size="lg"
                              className="w-16 h-16 lg:w-20 lg:h-20 rounded-2xl bg-black/35 border border-white/15 p-2 shadow-md"
                            />
                            <div className="mt-3 text-sm sm:text-base font-black text-white text-center line-clamp-2 leading-snug w-full">
                              {ch.name}
                            </div>
                          </div>

                          <div className="pt-2.5 border-t border-white/15 w-full">
                            <div className="text-xs font-bold text-white/90 truncate">
                              {prog ? prog.title : ch.group || 'General'}
                            </div>
                            <div className="text-xs text-white/65 truncate mt-0.5 flex items-center space-x-1">
                              <Play className="w-3 h-3 fill-current shrink-0" />
                              <span>{ch.resolution || 'HD'}</span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
                    <p className="text-sm text-zinc-300 mb-3">{t('home.classicLiveDesc')}</p>
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenSettingsSection) onOpenSettingsSection('playlists');
                        else onNavigateTab('settings');
                      }}
                      className="tv-focusable px-5 py-2.5 rounded-xl bg-[var(--tv-accent)] text-black font-black text-sm cursor-pointer"
                    >
                      {t('home.cardPlaylistsTitle')}
                    </button>
                  </div>
                )}
              </div>

              {/* Bottom-Right Hardware & LAN Info Pills */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenSettingsSection) onOpenSettingsSection('engine');
                    else onNavigateTab('settings');
                  }}
                  className="tv-focusable px-4 py-2.5 rounded-xl bg-[var(--smarters-surface)] border border-white/12 hover:border-white/30 flex items-center justify-between gap-3 text-xs sm:text-sm font-mono text-zinc-300 cursor-pointer"
                >
                  <div className="flex items-center space-x-2 min-w-0">
                    <Cpu className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
                    <span className="truncate">
                      {t('home.engineLabel')} <strong className="text-white uppercase">{settings.playerEngine}</strong>
                    </span>
                  </div>
                  <span className="truncate text-zinc-400">
                    {t('home.dnsLabel')}{' '}
                    <strong className="text-white">
                      {settings.dnsEnabled === false ? 'DHCP' : settings.primaryDns || '1.1.1.1'}
                    </strong>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsLanModalOpen(true)}
                  className="tv-focusable px-4 py-2.5 rounded-xl bg-[var(--smarters-surface)] border border-white/12 hover:border-white/30 flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold text-zinc-200 cursor-pointer"
                >
                  <div className="flex items-center space-x-2 min-w-0">
                    <TvQrIcon className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
                    <span className="truncate">{t('home.lanSetupLabel', { port: settings.lanPort || 8080 })}</span>
                  </div>
                  <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />
                </button>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Modal 1: Channel Direct Jump Modal */}
      {isChannelJumpOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-tv-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Hash className="w-5 h-5 text-[var(--tv-accent)]" />
                <h3 className="text-base font-bold text-white">{t('home.channelJumpTitle')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsChannelJumpOpen(false)}
                aria-label={t('common.close')}
                className="p-1 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-black/50 border border-white/10 text-center">
              <div className="font-mono text-3xl font-extrabold text-white tracking-widest min-h-[2.5rem] flex items-center justify-center">
                {jumpInput || <span className="text-zinc-600">___</span>}
              </div>
              <div className="text-xs text-zinc-400 mt-1 truncate">
                {matchedChannel
                  ? `#${matchedChannel.num} · ${matchedChannel.name}`
                  : t('home.channelJumpSubtitle')}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setJumpInput((prev) => (prev.length < 4 ? prev + n : prev))}
                  className="tv-focusable py-3 rounded-xl bg-white/5 hover:bg-white/15 text-lg font-bold text-white transition-colors"
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setJumpInput((prev) => prev.slice(0, -1))}
                className="tv-focusable py-3 rounded-xl bg-white/5 hover:bg-white/15 text-xs font-bold text-zinc-400 transition-colors uppercase"
              >
                {t('common.del')}
              </button>
              <button
                type="button"
                onClick={() => setJumpInput((prev) => (prev.length < 4 ? prev + '0' : prev))}
                className="tv-focusable py-3 rounded-xl bg-white/5 hover:bg-white/15 text-lg font-bold text-white transition-colors"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => setJumpInput('')}
                className="tv-focusable py-3 rounded-xl bg-white/5 hover:bg-white/15 text-xs font-bold text-zinc-400 transition-colors uppercase"
              >
                {t('common.clear')}
              </button>
            </div>

            <div className="flex items-center space-x-2 pt-1">
              <button
                type="button"
                onClick={handleExecuteJump}
                disabled={!matchedChannel}
                className={`tv-focusable flex-1 py-2.5 rounded-xl font-bold text-sm text-black flex items-center justify-center space-x-2 transition-all ${matchedChannel
                    ? 'opacity-100 cursor-pointer shadow-lg'
                    : 'opacity-40 cursor-not-allowed'
                  }`}
                style={{
                  backgroundColor: 'var(--tv-accent)',
                  boxShadow: matchedChannel ? '0 2px 10px var(--tv-accent-glow)' : 'none',
                }}
              >
                <Play className="w-4 h-4 fill-black" />
                <span>{t('home.channelJumpTune')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Quick Sleep Timer Modal */}
      {isSleepModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-tv-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Moon className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold text-white">{t('home.sleepModalTitle')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsSleepModalOpen(false)}
                aria-label={t('common.close')}
                className="p-1 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              {t('home.sleepModalSubtitle')}
            </p>

            <div className="p-3 rounded-xl bg-black/40 border border-white/10 flex items-center justify-between text-xs">
              <span className="text-zinc-400">{t('player.timeRemaining')}</span>
              <span className="font-bold text-amber-400">
                {formatSleepMinutes(sleepTimerRemainingSec)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[15, 30, 45, 60, 90, 120].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    if (onSetSleepTimer) onSetSleepTimer(mins);
                    setIsSleepModalOpen(false);
                  }}
                  className="tv-focusable py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/15 text-xs font-bold text-white transition-colors text-center"
                >
                  {formatNumber(mins)} min
                </button>
              ))}
            </div>

            {sleepTimerRemainingSec && sleepTimerRemainingSec > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (onCancelSleepTimer) onCancelSleepTimer();
                  setIsSleepModalOpen(false);
                }}
                className="w-full py-2.5 rounded-xl bg-red-500/20 text-red-300 hover:bg-red-500/30 text-xs font-bold transition-colors cursor-pointer"
              >
                {t('player.cancelTimer')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Modal 3: LAN Remote Mobile Companion Modal */}
      {isLanModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-tv-modal="true"
          onClick={() => setIsLanModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl rounded-3xl bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] text-[var(--tv-text-primary)] p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center space-x-2.5">
                <TvQrIcon className="w-5 h-5 text-[var(--tv-accent)]" />
                <h3 className="text-lg font-black text-[var(--tv-text-primary)]">{t('home.lanModalTitle')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsLanModalOpen(false)}
                aria-label={t('common.close')}
                className="tv-focusable p-2 rounded-full bg-[var(--tv-bg-elevated)] hover:bg-white/20 text-[var(--tv-text-secondary)] hover:text-[var(--tv-text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <MobileCompanionCard lanPort={settings.lanPort || 8080} compact />
          </div>
        </div>
      )}
    </div>
  );
});
