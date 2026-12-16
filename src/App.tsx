import React, { useState, useEffect, useCallback, useMemo, Suspense } from 'react';
import { Channel, Program, VodItem, AppTab, AppSettings, PlaylistSource } from './types/iptv';
import { StorageService, ACCENT_OPTIONS } from './services/StorageService';
import { ParentalService } from './services/ParentalService';
import { IndexedDbService } from './services/IndexedDbService';
import { CacheManagerService } from './services/CacheManagerService';
import { DnsService } from './services/DnsService';
import { JsonPortalService } from './services/JsonPortalService';
import { EpgWorkerClient } from './workers/epg-worker';
import { XtreamService } from './services/XtreamService';
import { DEFAULT_CHANNELS, SAMPLE_VOD } from './services/DefaultChannels';
import { globalRemote, RemoteEvent } from './services/RemoteController';
import { LanCompanionService } from './services/LanCompanionService';
import {
  PlaylistCatalogService,
  UpsertPlaylistResult,
  mergeCatalogForSource,
  remapChannelIdsAcrossReload,
} from './services/PlaylistCatalogService';
import { SpatialRail } from './components/Navigation/SpatialRail';
import { AmbientLiveCanvas } from './components/Common/AmbientLiveCanvas';
import { HomeScreen } from './components/Home/HomeScreen';
import { SleepTimerOverlay } from './components/Player/SleepTimerOverlay';
import { NumberOverlay } from './components/Player/NumberOverlay';
import { LoadingScreen } from './components/Common/LoadingScreen';
import { ChunkLoadBoundary } from './components/Common/ChunkLoadBoundary';
import { useToast } from './components/Common/TvToastContext';
import { PlaylistOnboardingScreen } from './components/Onboarding/PlaylistOnboardingScreen';
import { useTranslation } from './i18n';

// Loader thunks keep less-used screens out of the initial bundle.
const loadChannelBrowser = () =>
  import('./components/LiveTv/ChannelBrowser').then((m) => ({ default: m.ChannelBrowser }));
const loadVideoPlayer = () =>
  import('./components/Player/VideoPlayer').then((m) => ({ default: m.VideoPlayer }));
const loadEpgGuide = () =>
  import('./components/Epg/EpgGuide').then((m) => ({ default: m.EpgGuide }));
const loadVodBrowser = () =>
  import('./components/Vod/VodBrowser').then((m) => ({ default: m.VodBrowser }));
const loadSettingsView = () =>
  import('./components/Settings/SettingsView').then((m) => ({ default: m.SettingsView }));
const loadRemoteSimModal = () =>
  import('./components/Navigation/RemoteSimModal').then((m) => ({ default: m.RemoteSimModal }));
const loadSearchModal = () =>
  import('./components/Navigation/SearchModal').then((m) => ({ default: m.SearchModal }));
const loadQuickPageSwitcher = () =>
  import('./components/Navigation/QuickPageSwitcher').then((m) => ({ default: m.QuickPageSwitcher }));
const loadPinEntryModal = () =>
  import('./components/Common/PinEntryModal').then((m) => ({ default: m.PinEntryModal }));
const loadMultiViewPlayer = () =>
  import('./components/Player/MultiViewPlayer').then((m) => ({ default: m.MultiViewPlayer }));

const ChannelBrowser = React.lazy(loadChannelBrowser);
const VideoPlayer = React.lazy(loadVideoPlayer);
const EpgGuide = React.lazy(loadEpgGuide);
const VodBrowser = React.lazy(loadVodBrowser);
const SettingsView = React.lazy(loadSettingsView);
const RemoteSimModal = React.lazy(loadRemoteSimModal);
const SearchModal = React.lazy(loadSearchModal);
const QuickPageSwitcher = React.lazy(loadQuickPageSwitcher);
const PinEntryModal = React.lazy(loadPinEntryModal);
const MultiViewPlayer = React.lazy(loadMultiViewPlayer);

function getAccentRgb(hex: string, id: string): string {
  const match = ACCENT_OPTIONS.find(o => o.id === id);
  if (match) return match.rgb;
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    return `${r}, ${g}, ${b}`;
  }
  return '0, 210, 255';
}

export function computeCompanionPollDelayMs(opts: {
  online: boolean;
  isFullscreenPlayer: boolean;
  activePhoneCount?: number;
  hasPendingJob?: boolean;
  isHidden?: boolean;
}): number {
  if (opts.isHidden) return 15000;
  if (!opts.online) return 10000;
  if (opts.hasPendingJob) return 1500;
  if (opts.isFullscreenPlayer && (opts.activePhoneCount || 0) === 0) return 10000;
  return 2500;
}

function indexProgramsByChannel(programs: readonly Program[]): Map<string, Program[]> {
  const map = new Map<string, Program[]>();
  for (let i = 0; i < programs.length; i++) {
    const prog = programs[i];
    const bucket = map.get(prog.channelId);
    if (bucket) {
      bucket.push(prog);
    } else {
      map.set(prog.channelId, [prog]);
    }
  }
  map.forEach((bucket) => {
    if (bucket.length <= 1) return;
    let sorted = true;
    for (let i = 1; i < bucket.length; i++) {
      if (bucket[i].start < bucket[i - 1].start) {
        sorted = false;
        break;
      }
    }
    if (!sorted) {
      bucket.sort((a, b) => a.start - b.start);
    }
  });
  return map;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Catalog loading timed out')), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export default function App() {
  const { t, setLocale } = useTranslation();
  const { showToast } = useToast();
  const [playlists, setPlaylists] = useState<PlaylistSource[]>(() => StorageService.getPlaylists());
  const hasInitialUserPlaylist = playlists.some((p) => p.id !== 'default-curated');
  const hasUserPlaylistAtRuntime = playlists.some((p) => p.id !== 'default-curated');
  // Render a small built-in catalog first; read the larger saved snapshot after the first paint.
  const [channels, setChannels] = useState<Channel[]>(() =>
    hasInitialUserPlaylist ? [] : DEFAULT_CHANNELS
  );
  const [settings, setSettings] = useState<AppSettings>(() => StorageService.getSettings());
  const [channelsReady, setChannelsReady] = useState(false);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [channelsLoadError, setChannelsLoadError] = useState(false);
  const channelLoadAttemptRef = React.useRef(0);

  // Keep active UI locale synchronized with persisted AppSettings
  useEffect(() => {
    setLocale(settings.activeLanguage);
  }, [settings.activeLanguage, setLocale]);
  const [settingsInitialSection, setSettingsInitialSection] = useState<
    'sources' | 'playback' | 'dns' | 'theme' | 'lan' | 'parental' | 'database' | 'about'
  >('sources');
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => StorageService.getFavoriteIds());
  const [recentIds, setRecentIds] = useState<string[]>(() => StorageService.getRecentChannelIds());
  const [programs, setPrograms] = useState<Program[]>([]);
  const [isEpgRefreshing, setIsEpgRefreshing] = useState(false);
  const [epgRefreshNotice, setEpgRefreshNotice] = useState<string | null>(null);
  const epgRefreshSequenceRef = React.useRef(0);
  const autoEpgSignatureRef = React.useRef('');
  const [vodMovies, setVodMovies] = useState<VodItem[]>(() => {
    return hasInitialUserPlaylist ? [] : SAMPLE_VOD.filter((v) => v.type === 'movie');
  });
  const [vodSeries, setVodSeries] = useState<VodItem[]>(() => {
    return hasInitialUserPlaylist ? [] : SAMPLE_VOD.filter((v) => v.type === 'series');
  });
  const [vodMoviesReady, setVodMoviesReady] = useState(false);
  const [vodSeriesReady, setVodSeriesReady] = useState(false);
  const [vodCatalogLoading, setVodCatalogLoading] = useState(false);
  const [vodCatalogLoadError, setVodCatalogLoadError] = useState(false);
  const vodLoadAttemptRef = React.useRef(0);

  // Startup boot overlay + pre-React splash handoff
  const [bootPhase, setBootPhase] = useState<'active' | 'exiting' | 'done'>('active');
  const [showOnboarding, setShowOnboarding] = useState<boolean>(
    () => !StorageService.isOnboardingCompleted()
  );

  // Unified VOD pool (only merges when Search modal is open so Movies/Series never duplicate RAM)
  const allVodItems = useMemo(
    () => (vodMovies.length === 0 ? vodSeries : vodSeries.length === 0 ? vodMovies : [...vodMovies, ...vodSeries]),
    [vodMovies, vodSeries]
  );

  // Hand off the static HTML splash only after React has painted its matching version.
  useEffect(() => {
    let cancelled = false;

    const preSplash = document.getElementById('boot-splash');
    const bootWindow = window as Window & { __bootRecoveryTimer?: number };
    if (bootWindow.__bootRecoveryTimer !== undefined) {
      clearTimeout(bootWindow.__bootRecoveryTimer);
      bootWindow.__bootRecoveryTimer = undefined;
    }
    if (preSplash) {
      preSplash.classList.add('is-done');
    }

    // Keep the React splash fully visible underneath until the HTML splash finishes its fade.
    const removeStaticSplash = window.setTimeout(() => {
      preSplash?.remove();
      if (!cancelled) setBootPhase('exiting');
    }, 240);

    // Initialize webOS Cache Manager periodic maintenance (strip any legacy synthetic EPG entries)
    CacheManagerService.init((filteredProgs) => {
      setPrograms(
        filteredProgs.filter(
          (p) =>
            p &&
            !p.id.startsWith('prog-gen-') &&
            !p.id.startsWith('synth-')
        )
      );
    });

    // Initialize Smart DNS, Luna Keep-Alive & Bundled Service Resolver
    DnsService.ensureBundledServiceAwake();
    DnsService.init(settings);

    // Warm the player and two main browsing screens after startup settles so first play has zero chunk lag.
    const prefetchMainScreens = () => {
      void Promise.all([loadVideoPlayer(), loadChannelBrowser(), loadVodBrowser()]);
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const idleId =
      typeof w.requestIdleCallback === 'function'
        ? w.requestIdleCallback(prefetchMainScreens, { timeout: 1200 })
        : window.setTimeout(prefetchMainScreens, 1200);

    return () => {
      cancelled = true;
      clearTimeout(removeStaticSplash);
      if (typeof w.cancelIdleCallback === 'function' && typeof idleId === 'number') {
        w.cancelIdleCallback(idleId);
      } else {
        clearTimeout(idleId);
      }
    };
  }, []);

  // Finish fading out the boot LoadingScreen and remove from DOM
  useEffect(() => {
    if (bootPhase !== 'exiting') return;
    const tFade = setTimeout(() => setBootPhase('done'), 260);
    return () => clearTimeout(tFade);
  }, [bootPhase]);

  // Keep DnsService synchronized whenever settings change
  useEffect(() => {
    DnsService.configure(settings);
  }, [
    settings.dnsProvider,
    settings.primaryDns,
    settings.secondaryDns,
    settings.dohEndpoint,
    settings.dnsEnabled,
    settings.dnsOverHttps,
    settings.dnsStreamProxy,
    settings.antiBlockMode,
    settings.customRelayUrl,
    settings.streamUserAgent,
    settings.domainReplaceFrom,
    settings.domainReplaceTo,
    settings.lanPort,
    settings.proxyTransport,
  ]);

  // Navigation
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [currentChannel, setCurrentChannel] = useState<Channel>(
    () =>
      channels.find(
        (c) =>
          !ParentalService.isChannelLocked(c, settings) &&
          !ParentalService.isChannelCategoryHidden(c, settings)
      ) || channels[0] || DEFAULT_CHANNELS[0]
  );
  const loadChannelCatalog = useCallback(async (force = false) => {
    if (channelsReady || (channelsLoading && !force) || (channelsLoadError && !force)) return;
    const attempt = ++channelLoadAttemptRef.current;
    setChannelsLoading(true);
    setChannelsLoadError(false);
    try {
      const loaded = await withTimeout(
        IndexedDbService.getChannelsStrict(),
        12000
      );
      if (attempt !== channelLoadAttemptRef.current) return;
      const defaultIds = new Set(DEFAULT_CHANNELS.map((channel) => channel.id));
      const cleaned = hasUserPlaylistAtRuntime
        ? loaded.filter((channel) => !defaultIds.has(channel.id))
        : loaded;
      if (hasUserPlaylistAtRuntime && cleaned.length === 0 && channels.length === 0) {
        throw new Error('No saved channels are available');
      }
      const nextChannels = cleaned.length > 0
        ? cleaned
        : channels.length > 0
        ? channels
        : hasUserPlaylistAtRuntime
        ? []
        : DEFAULT_CHANNELS;
      setChannels(nextChannels);
      const safeChannel = nextChannels.find(
        (channel) =>
          !ParentalService.isChannelLocked(channel, settings) &&
          !ParentalService.isChannelCategoryHidden(channel, settings)
      ) || nextChannels[0] || DEFAULT_CHANNELS[0];
      setCurrentChannel((current) =>
        !current ||
        current.id === DEFAULT_CHANNELS[0].id ||
        !nextChannels.some((channel) => channel.id === current.id) ||
        ParentalService.isChannelLocked(current, settings) ||
        ParentalService.isChannelCategoryHidden(current, settings)
          ? safeChannel
          : current
      );
      setChannelsReady(true);
      if (cleaned.length !== loaded.length) void IndexedDbService.saveChannels(cleaned, true);
    } catch {
      if (attempt === channelLoadAttemptRef.current) setChannelsLoadError(true);
    } finally {
      if (attempt === channelLoadAttemptRef.current) setChannelsLoading(false);
    }
  }, [channels, channelsReady, channelsLoading, channelsLoadError, hasUserPlaylistAtRuntime, settings]);

  const loadVodCatalog = useCallback(async (scope: 'movie' | 'series' | 'all' = 'all', force = false) => {
    const needMovies = (scope === 'movie' || scope === 'all') && (!vodMoviesReady || force);
    const needSeries = (scope === 'series' || scope === 'all') && (!vodSeriesReady || force);
    if ((!needMovies && !needSeries) || (vodCatalogLoading && !force) || (vodCatalogLoadError && !force)) return;
    const attempt = ++vodLoadAttemptRef.current;
    setVodCatalogLoading(true);
    setVodCatalogLoadError(false);
    try {
      const sampleIds = new Set(SAMPLE_VOD.map((item) => item.id));
      if (needMovies) {
        const movies = await withTimeout(IndexedDbService.getVodMoviesStrict(), 15000);
        if (attempt !== vodLoadAttemptRef.current) return;
        const cleanedMovies = hasUserPlaylistAtRuntime
          ? movies.filter((item) => !sampleIds.has(item.id))
          : movies;
        setVodMovies(
          cleanedMovies.length || hasUserPlaylistAtRuntime
            ? cleanedMovies
            : SAMPLE_VOD.filter((item) => item.type === 'movie')
        );
        setVodMoviesReady(true);
        if (cleanedMovies.length !== movies.length) void IndexedDbService.saveVodMovies(cleanedMovies, true);
      }
      if (needSeries) {
        const series = await withTimeout(IndexedDbService.getVodSeriesStrict(), 15000);
        if (attempt !== vodLoadAttemptRef.current) return;
        const cleanedSeries = hasUserPlaylistAtRuntime
          ? series.filter((item) => !sampleIds.has(item.id))
          : series;
        setVodSeries(
          cleanedSeries.length || hasUserPlaylistAtRuntime
            ? cleanedSeries
            : SAMPLE_VOD.filter((item) => item.type === 'series')
        );
        setVodSeriesReady(true);
        if (cleanedSeries.length !== series.length) void IndexedDbService.saveVodSeries(cleanedSeries, true);
      }
    } catch {
      if (attempt === vodLoadAttemptRef.current) setVodCatalogLoadError(true);
    } finally {
      if (attempt === vodLoadAttemptRef.current) setVodCatalogLoading(false);
    }
  }, [vodMoviesReady, vodSeriesReady, vodCatalogLoading, vodCatalogLoadError, hasUserPlaylistAtRuntime]);

  const continueWithCachedChannels = useCallback(() => {
    setChannelsLoadError(false);
    setChannelsReady(true);
  }, []);
  const continueWithoutVodCatalog = useCallback(() => {
    setVodCatalogLoadError(false);
    setVodMoviesReady(true);
    setVodSeriesReady(true);
  }, []);

  // Parse the bounded local snapshot only after the first app frame, then keep Live TV's
  // complete catalog loading demand-driven so Home can appear quickly.
  useEffect(() => {
    let snapshotTimer: number | undefined;
    const snapshotFrame = requestAnimationFrame(() => {
      snapshotTimer = window.setTimeout(() => {
        const snapshot = StorageService.getChannels();
        const defaultIds = new Set(DEFAULT_CHANNELS.map((channel) => channel.id));
        const cleaned = hasInitialUserPlaylist
          ? snapshot.filter((channel) => !defaultIds.has(channel.id))
          : snapshot;
        if (cleaned.length === 0) return;
        setChannels((current) => current.length > cleaned.length ? current : cleaned);
        setCurrentChannel((current) =>
          cleaned.some((channel) => channel.id === current.id)
            ? current
            : cleaned.find(
                (channel) =>
                  !ParentalService.isChannelLocked(channel, settings) &&
                  !ParentalService.isChannelCategoryHidden(channel, settings)
              ) || cleaned[0]
        );
      }, 0);
    });
    return () => {
      cancelAnimationFrame(snapshotFrame);
      if (snapshotTimer !== undefined) clearTimeout(snapshotTimer);
    };
  }, []);

  const [activeLiveChannel, setActiveLiveChannel] = useState<Channel | null>(null);
  const [isFullscreenPlayer, setIsFullscreenPlayer] = useState(false);
  const [isMultiViewOpen, setIsMultiViewOpen] = useState(false);
  const [isRemoteSimOpen, setIsRemoteSimOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isQuickSwitcherOpen, setIsQuickSwitcherOpen] = useState(false);

  useEffect(() => {
    if (activeTab === 'live' || activeTab === 'favorites' || activeTab === 'epg' || activeTab === 'settings' || isFullscreenPlayer || isSearchOpen) {
      void loadChannelCatalog();
    }
  }, [activeTab, isFullscreenPlayer, isSearchOpen, loadChannelCatalog]);

  useEffect(() => {
    if (
      bootPhase !== 'done' ||
      channelsReady ||
      channelsLoading ||
      channelsLoadError
    ) return;

    const w = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const task = () => void loadChannelCatalog();
    const taskId = typeof w.requestIdleCallback === 'function'
      ? w.requestIdleCallback(task, { timeout: 1800 })
      : window.setTimeout(task, 1200);
    return () => {
      if (typeof w.cancelIdleCallback === 'function' && typeof taskId === 'number') {
        w.cancelIdleCallback(taskId);
      } else {
        clearTimeout(taskId);
      }
    };
  }, [bootPhase, channelsReady, channelsLoading, channelsLoadError, loadChannelCatalog]);

  useEffect(() => {
    if (activeTab === 'vod') {
      void loadVodCatalog('movie');
    } else if (activeTab === 'series') {
      void loadVodCatalog('series');
    } else if (isSearchOpen) {
      void loadVodCatalog('all');
    }
  }, [activeTab, isSearchOpen, loadVodCatalog]);

  // Sleep Timer countdown engine (timestamp-based: zero 1Hz root <App /> re-renders)
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(() => {
    return settings.sleepTimerMinutes && settings.sleepTimerMinutes > 0
      ? Date.now() + settings.sleepTimerMinutes * 60 * 1000
      : null;
  });
  const sleepTimerRemainingSec = sleepTimerEndsAt
    ? Math.max(1, Math.ceil((sleepTimerEndsAt - Date.now()) / 1000))
    : null;

  // Global channel number direct jump buffer & parental lock
  const [globalNumberBuffer, setGlobalNumberBuffer] = useState('');
  const globalNumberTimeoutRef = React.useRef<any>(null);
  const [isGlobalPinOpen, setIsGlobalPinOpen] = useState(false);
  const [pendingGlobalChannel, setPendingGlobalChannel] = useState<Channel | null>(null);

  // Single expiry timeout instead of a 1Hz interval in root App
  useEffect(() => {
    if (!sleepTimerEndsAt) return;
    const delayMs = Math.max(0, sleepTimerEndsAt - Date.now());
    const timer = setTimeout(() => {
      setIsFullscreenPlayer(false);
      setSleepTimerEndsAt(null);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [sleepTimerEndsAt]);

  const handleSetSleepTimer = useCallback((minutes: number) => {
    if (minutes <= 0) {
      setSleepTimerEndsAt(null);
      const updated = { ...settings, sleepTimerMinutes: 0 };
      setSettings(updated);
      StorageService.saveSettings(updated);
    } else {
      setSleepTimerEndsAt(Date.now() + minutes * 60 * 1000);
      const updated = { ...settings, sleepTimerMinutes: minutes };
      setSettings(updated);
      StorageService.saveSettings(updated);
    }
  }, [settings]);

  const handleCancelSleepTimer = useCallback(() => {
    setSleepTimerEndsAt(null);
    const updated = { ...settings, sleepTimerMinutes: 0 };
    setSettings(updated);
    StorageService.saveSettings(updated);
  }, [settings]);

  const [unlockedParentalGroups, setUnlockedParentalGroups] = useState<Set<string>>(() => new Set());
  const handleUnlockParentalGroup = useCallback((groupName: string) => {
    const normalized = groupName.trim();
    if (!normalized) return;
    setUnlockedParentalGroups((prev) =>
      prev.has(normalized) ? prev : new Set([...prev, normalized])
    );
  }, []);
  const handleRelockParentalGroups = useCallback(() => {
    setUnlockedParentalGroups((prev) => (prev.size > 0 ? new Set() : prev));
  }, []);

  // Keep PIN unlocks in Live TV, Favorites, and fullscreen playback; relock after leaving them.
  useEffect(() => {
    if (activeTab !== 'live' && activeTab !== 'favorites' && !isFullscreenPlayer) {
      setUnlockedParentalGroups((prev) => (prev.size > 0 ? new Set() : prev));
    }
  }, [activeTab, isFullscreenPlayer]);

  useEffect(() => {
    setUnlockedParentalGroups((prev) => (prev.size > 0 ? new Set() : prev));
  }, [settings.parentalControlActive, settings.lockedCategories]);

  // Ensure activeLiveChannel and currentChannel are never left pointing at a locked 18+ channel
  useEffect(() => {
    if (
      activeLiveChannel &&
      (ParentalService.isChannelLocked(activeLiveChannel, settings, unlockedParentalGroups) ||
        ParentalService.isChannelCategoryHidden(activeLiveChannel, settings))
    ) {
      setActiveLiveChannel(null);
      setIsFullscreenPlayer(false);
    }
    if (
      currentChannel &&
      (ParentalService.isChannelLocked(currentChannel, settings, unlockedParentalGroups) ||
        ParentalService.isChannelCategoryHidden(currentChannel, settings))
    ) {
      const safeFallback =
        channels.find(
          (c) =>
            !ParentalService.isChannelLocked(c, settings, unlockedParentalGroups) &&
            !ParentalService.isChannelCategoryHidden(c, settings)
        ) ||
        channels[0];
      if (safeFallback && safeFallback.id !== currentChannel.id) {
        setCurrentChannel(safeFallback);
      }
    }
  }, [activeLiveChannel, currentChannel, channels, settings, unlockedParentalGroups]);

  // Check if channel is locked by parental control settings (Single Source of Truth)
  const isChannelLockedByParental = useCallback(
    (channel: Channel) => ParentalService.isChannelLocked(channel, settings, unlockedParentalGroups),
    [settings, unlockedParentalGroups]
  );

  const channelByNum = useMemo(() => {
    const map = new Map<number, Channel>();
    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i];
      if (!map.has(ch.num) && !ParentalService.isChannelCategoryHidden(ch, settings)) {
        map.set(ch.num, ch);
      }
    }
    return map;
  }, [channels, settings.hiddenCategoriesByPlaylist]);

  // Jump to channel directly by remote number keys
  const handleGlobalNumberInput = useCallback(
    (digit: number) => {
      setGlobalNumberBuffer((prev) => {
        const updated = prev + digit.toString();
        clearTimeout(globalNumberTimeoutRef.current);
        globalNumberTimeoutRef.current = setTimeout(() => {
          const targetNum = parseInt(updated, 10);
          const match =
            channelByNum.get(targetNum) ||
            channels.find(
              (c) =>
                c.num.toString().startsWith(updated) &&
                !ParentalService.isChannelCategoryHidden(c, settings)
            );
          if (match) {
            if (isChannelLockedByParental(match)) {
              setPendingGlobalChannel(match);
              setIsGlobalPinOpen(true);
            } else {
              setCurrentChannel(match);
              setActiveLiveChannel(match);
              setIsFullscreenPlayer(true);
            }
          }
          setGlobalNumberBuffer('');
        }, 1400);
        return updated;
      });
    },
    [channels, channelByNum, isChannelLockedByParental, settings]
  );

  const ALL_TABS: { id: AppTab; title: string; num: number }[] = useMemo(() => [
    { id: 'home', title: t('nav.home'), num: 1 },
    { id: 'live', title: t('nav.live'), num: 2 },
    { id: 'epg', title: t('epg.title'), num: 3 },
    { id: 'vod', title: t('nav.vod'), num: 4 },
    { id: 'series', title: t('nav.series'), num: 5 },
    { id: 'favorites', title: t('live.favorites'), num: 6 },
    { id: 'settings', title: t('nav.settings'), num: 7 },
  ], [t]);

  const handleCycleTab = useCallback((direction: 'next' | 'prev') => {
    setActiveTab((curr) => {
      const idx = ALL_TABS.findIndex((t) => t.id === curr);
      const nextIdx =
        direction === 'next'
          ? (idx + 1) % ALL_TABS.length
          : (idx - 1 + ALL_TABS.length) % ALL_TABS.length;
      return ALL_TABS[nextIdx].id;
    });
  }, [ALL_TABS]);

  // Keyboard navigation shortcuts
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (isFullscreenPlayer) return;
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key === 'q' || e.key === 'Q') {
        e.preventDefault();
        setIsQuickSwitcherOpen((prev) => !prev);
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setActiveTab('home');
      } else if (e.key === '[' || e.key === ',') {
        e.preventDefault();
        handleCycleTab('prev');
      } else if (e.key === ']' || e.key === '.') {
        e.preventDefault();
        handleCycleTab('next');
      } else if (!isQuickSwitcherOpen && activeTab !== 'live' && activeTab !== 'favorites') {
        if (e.key >= '0' && e.key <= '9') {
          e.preventDefault();
          handleGlobalNumberInput(parseInt(e.key, 10));
        }
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isFullscreenPlayer, isQuickSwitcherOpen, activeTab, handleCycleTab, handleGlobalNumberInput]);

  // Apply theme, accent color, font scale, and layout density system-wide
  useEffect(() => {
    const accentId = settings.accentColor || 'teal';
    const hex = settings.accentColorHex || '#00d2ff';
    const rgb = settings.accentColorRgb || getAccentRgb(hex, accentId);
    const activeDensity = settings.uiDensity || 'comfortable';

    document.documentElement.setAttribute('data-theme', settings.theme || 'dark');
    document.documentElement.setAttribute('data-accent', accentId);
    document.documentElement.setAttribute('data-density', activeDensity);
    document.documentElement.style.setProperty('--tv-accent', hex);
    document.documentElement.style.setProperty('--tv-accent-rgb', rgb);
    document.documentElement.style.setProperty('--tv-accent-glow', `rgba(${rgb}, 0.55)`);
    document.documentElement.style.setProperty('--tv-accent-subtle', `rgba(${rgb}, 0.18)`);
    document.documentElement.style.setProperty('--tv-accent-border', `rgba(${rgb}, 0.48)`);
    document.documentElement.style.setProperty('--tv-font-scale', (settings.fontScale || 1).toString());
  }, [settings]);

  // Keep only genuine provider EPG entries for active channels (never generate synthetic dummy EPG blocks)
  useEffect(() => {
    const liveChannelIds = new Set(channels.map((channel) => channel.id));
    setPrograms((previous) => {
      const cleaned = previous.filter(
        (program) =>
          program &&
          !program.id.startsWith('prog-gen-') &&
          !program.id.startsWith('synth-') &&
          liveChannelIds.has(program.channelId)
      );
      return cleaned.length === previous.length ? previous : cleaned;
    });
  }, [channels]);

  // Toggle favorite
  const handleToggleFavorite = useCallback((channelId: string) => {
    const updated = StorageService.toggleFavorite(channelId);
    setFavoriteIds(updated);
  }, []);

  // Channel select
  const handleSelectChannel = useCallback(
    (channel: Channel, goFullscreen: boolean = false, bypassParental: boolean = false) => {
      if (ParentalService.isChannelCategoryHidden(channel, settings)) return;
      if (!bypassParental && ParentalService.isChannelLocked(channel, settings, unlockedParentalGroups)) {
        setPendingGlobalChannel(channel);
        setIsGlobalPinOpen(true);
        return;
      }
      setCurrentChannel(channel);
      setActiveLiveChannel(channel);
      StorageService.addRecentChannel(channel.id);
      setRecentIds(StorageService.getRecentChannelIds());
      if (goFullscreen) {
        setIsFullscreenPlayer(true);
      }
    },
    [settings, unlockedParentalGroups]
  );

  const handleReorderChannels = useCallback((reordered: Channel[]) => {
    setChannels((prev) => {
      let next = reordered;
      if (reordered.length > 0 && reordered.length < prev.length) {
        const subsetIds = new Set(reordered.map((c) => c.id));
        let cursor = 0;
        next = prev.map((ch) => (subsetIds.has(ch.id) ? reordered[cursor++] : ch));
      }
      StorageService.saveChannels(next);
      IndexedDbService.saveChannels(next, true);
      return next;
    });
  }, []);

  // VOD item play (forwards sourceId and custom streamHeaders for authenticated streams)
  const handlePlayVod = useCallback((item: VodItem, streamUrl?: string) => {
    let resolvedEpisodeHeaders = item.streamHeaders;
    if (streamUrl && item.seasons) {
      for (const s of item.seasons) {
        const ep = s.episodes.find((e) => e.streamUrl === streamUrl);
        if (ep?.streamHeaders) {
          resolvedEpisodeHeaders = ep.streamHeaders;
          break;
        }
      }
    }
    const vodChannel: Channel = {
      id: item.id,
      num: 999,
      name: item.title,
      group: item.type === 'movie' ? 'Movies (VOD)' : 'Series (VOD)',
      streamUrl: streamUrl || item.streamUrl,
      sourceId: item.sourceId,
      streamHeaders: resolvedEpisodeHeaders,
      resolution: '4K',
      hdr: 'DolbyVision',
    };
    setCurrentChannel(vodChannel);
    setIsFullscreenPlayer(true);
  }, []);

  // Catch-up play
  const handlePlayCatchup = useCallback((program: Program, channel: Channel) => {
    const catchupChannel: Channel = {
      ...channel,
      name: `${channel.name} [Catch-up: ${program.title}]`,
      streamUrl: channel.streamUrl,
    };
    setCurrentChannel(catchupChannel);
    setActiveLiveChannel(catchupChannel);
    setIsFullscreenPlayer(true);
  }, []);

  // Set initial remote focus immediately after view paint (skip virtual-cursor views: live, favorites, vod, series)
  useEffect(() => {
    if (bootPhase === 'active') return;
    const isVirtualCursorTab =
      activeTab === 'live' ||
      activeTab === 'favorites' ||
      activeTab === 'vod' ||
      activeTab === 'series';
    if (!isFullscreenPlayer && (showOnboarding || !isVirtualCursorTab)) {
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          globalRemote.focusInitialElement();
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      };
    }
  }, [activeTab, isFullscreenPlayer, bootPhase, showOnboarding]);

  // Global remote control handler
  useEffect(() => {
    const unsubscribe = globalRemote.subscribe((event: RemoteEvent) => {
      if (event.propagationStopped) return;

      if (isFullscreenPlayer) {
        event.stopDefaultNavigation?.();
        return;
      }

      if (showOnboarding) {
        return;
      }

      const isSelfManagedTab =
        activeTab === 'live' ||
        activeTab === 'favorites' ||
        activeTab === 'vod' ||
        activeTab === 'series';

      switch (event.action) {
        case 'RED':
          if (isSelfManagedTab) return;
          setActiveTab('epg');
          break;
        case 'BLUE':
          if (isSelfManagedTab) return;
          setActiveTab('settings');
          break;
        case 'YELLOW':
          if (activeTab === 'live' || activeTab === 'favorites') return;
          setIsSearchOpen((prev) => !prev);
          break;
        case 'GREEN':
          if (isSelfManagedTab) return;
          if (currentChannel) {
            handleToggleFavorite(currentChannel.id);
          }
          break;
        case 'CH_UP':
          if (activeTab === 'vod' || activeTab === 'series') return;
          handleCycleTab('next');
          break;
        case 'CH_DOWN':
          if (activeTab === 'vod' || activeTab === 'series') return;
          handleCycleTab('prev');
          break;
        case 'GUIDE':
          setActiveTab('epg');
          break;
        case 'BACK':
          if (event.defaultPrevented || event.propagationStopped) return;
          if (isGlobalPinOpen) {
            setIsGlobalPinOpen(false);
          } else if (isQuickSwitcherOpen) {
            setIsQuickSwitcherOpen(false);
          } else if (isSearchOpen) {
            setIsSearchOpen(false);
          } else if (isRemoteSimOpen) {
            setIsRemoteSimOpen(false);
          } else {
            const hasModal = !!document.querySelector(
              '[role="dialog"], [data-tv-modal="true"], .tv-modal-container'
            );
            if (!hasModal && activeTab !== 'home') {
              setActiveTab('home');
            }
          }
          break;
        case 'NUMBER':
          if (event.numberKey !== undefined && event.numberKey >= 0 && event.numberKey <= 9) {
            if (isQuickSwitcherOpen && event.numberKey >= 1 && event.numberKey <= 7) {
              const target = ALL_TABS.find((t) => t.num === event.numberKey);
              if (target) {
                setActiveTab(target.id);
                setIsQuickSwitcherOpen(false);
              }
            } else if (activeTab !== 'live' && activeTab !== 'favorites') {
              handleGlobalNumberInput(event.numberKey);
            }
          }
          break;
      }
    });

    return () => unsubscribe();
  }, [isFullscreenPlayer, showOnboarding, isGlobalPinOpen, isRemoteSimOpen, isSearchOpen, isQuickSwitcherOpen, activeTab, currentChannel, ALL_TABS, handleToggleFavorite, handleCycleTab, handleGlobalNumberInput]);

  // Pre-index EPG programs once so channel switches perform O(1) Map lookups
  const programsByChannel = useMemo(() => indexProgramsByChannel(programs), [programs]);

  // Find active program for current channel in O(1) wrt catalog size
  const { currentProgram, nextProgram } = useMemo(() => {
    const chProgs = programsByChannel.get(currentChannel.id);
    if (!chProgs || chProgs.length === 0) {
      return { currentProgram: undefined, nextProgram: undefined };
    }
    const now = Date.now();
    let curr: Program | undefined;
    let nxt: Program | undefined;
    for (let i = 0; i < chProgs.length; i++) {
      const p = chProgs[i];
      if (!curr && p.start <= now && p.end > now) {
        curr = p;
      }
      if (!nxt && p.start >= now) {
        nxt = p;
      }
      if (curr && nxt) break;
    }
    return { currentProgram: curr || chProgs[0], nextProgram: nxt };
  }, [currentChannel.id, programsByChannel]);

  const defaultChannelIds = useMemo(() => new Set(DEFAULT_CHANNELS.map((c) => c.id)), []);
  const sampleVodIds = useMemo(() => new Set(SAMPLE_VOD.map((v) => v.id)), []);
  const refreshXtreamEpg = useCallback(async () => {
    const requestSequence = ++epgRefreshSequenceRef.current;
    const sources = playlists.filter((source) => source.enabled && source.type === 'xtream' && source.xtreamConfig);
    if (sources.length === 0) {
      const msg = t('epg.noXtreamSources');
      setEpgRefreshNotice(msg);
      showToast(msg, { variant: 'info' });
      return;
    }

    setIsEpgRefreshing(true);
    setEpgRefreshNotice(null);
    try {
      const results = await Promise.all(
        sources.map(async (source) => {
          const sourceChannels = channels.filter((channel) => channel.sourceId === source.id);
          if (!sourceChannels.length || !source.xtreamConfig) {
            return { channelIds: [] as string[], programs: [] as Program[], error: false };
          }

          try {
            const service = new XtreamService(source.xtreamConfig);
            const xml = await service.fetchXmltv();
            const parsed = await EpgWorkerClient.parseXmltv(
              xml,
              Date.now() - 2 * 3600000,
              Date.now() + 48 * 3600000,
              25000
            );
            const internalChannelByEpgId = new Map<string, string>();
            for (const channel of sourceChannels) {
              if (channel.epgId?.trim()) {
                internalChannelByEpgId.set(channel.epgId.trim().toLowerCase(), channel.id);
              }
            }
            const mappedPrograms: Program[] = [];
            for (const program of parsed) {
              const channelId = internalChannelByEpgId.get(String(program.channelId).trim().toLowerCase());
              if (!channelId) continue;
              mappedPrograms.push({
                ...program,
                id: `xtream-epg-${source.id}-${channelId}-${program.start}`,
                channelId,
              });
            }
            return {
              channelIds: sourceChannels.map((channel) => channel.id),
              programs: mappedPrograms,
              error: false,
            };
          } catch {
            return {
              channelIds: sourceChannels.map((channel) => channel.id),
              programs: [] as Program[],
              error: true,
            };
          }
        })
      );

      if (requestSequence !== epgRefreshSequenceRef.current) return;
      setPrograms((previous) => {
        let next = previous;
        for (const result of results) {
          if (!result.channelIds.length) continue;
          const affected = new Set(result.channelIds);
          next = next.filter((program) => !affected.has(program.channelId));
          next = next.concat(result.programs);
        }
        return next;
      });

      const programCount = results.reduce((total, result) => total + result.programs.length, 0);
      const hadError = results.some((result) => result.error);
      const epgMsg =
        programCount > 0
          ? t('epg.programsLoaded', { count: programCount })
          : hadError
          ? t('epg.providerUnavailable')
          : t('epg.noProviderListings');
      setEpgRefreshNotice(epgMsg);
      showToast(epgMsg, {
        variant: programCount > 0 ? 'success' : hadError ? 'error' : 'info',
      });
    } catch {
      if (requestSequence === epgRefreshSequenceRef.current) {
        const errMsg = t('epg.providerUnavailable');
        setEpgRefreshNotice(errMsg);
        showToast(errMsg, { variant: 'error' });
      }
    } finally {
      if (requestSequence === epgRefreshSequenceRef.current) {
        setIsEpgRefreshing(false);
      }
    }
  }, [channels, playlists, t]);

  const autoEpgSignature = playlists
    .filter((source) => source.enabled && source.type === 'xtream' && source.xtreamConfig)
    .map((source) => `${source.id}:${source.lastUpdated || 0}`)
    .join('|');

  useEffect(() => {
    if (bootPhase !== 'done' || !channelsReady || !channels.length || !autoEpgSignature) return;
    if (autoEpgSignatureRef.current === autoEpgSignature) return;
    autoEpgSignatureRef.current = autoEpgSignature;
    void refreshXtreamEpg();
  }, [bootPhase, channelsReady, channels.length, autoEpgSignature, refreshXtreamEpg]);

  const hasUserPlaylist = useMemo(
    () => playlists.some((p) => p.id !== 'default-curated'),
    [playlists]
  );

  // Strip any leftover DEFAULT_CHANNELS sample IDs from favoriteIds whenever a real playlist is active
  useEffect(() => {
    if (!hasUserPlaylist || favoriteIds.length === 0) return;
    if (favoriteIds.some((id) => defaultChannelIds.has(id))) {
      const cleaned = favoriteIds.filter((id) => !defaultChannelIds.has(id));
      setFavoriteIds(cleaned);
      StorageService.saveFavoriteIds(cleaned);
    }
  }, [hasUserPlaylist, favoriteIds, defaultChannelIds]);

  const visibleChannels = useMemo(
    () => channels.filter((channel) => !ParentalService.isChannelCategoryHidden(channel, settings)),
    [channels, settings]
  );

  const safePublicChannels = useMemo(
    () =>
      visibleChannels.filter((c) => !ParentalService.isChannelLocked(c, settings, unlockedParentalGroups)),
    [visibleChannels, settings, unlockedParentalGroups]
  );

  const safePublicVodItems = useMemo(
    () =>
      allVodItems.filter((v) => !ParentalService.isVodLocked(v, settings, unlockedParentalGroups)),
    [allVodItems, settings, unlockedParentalGroups]
  );

  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const favoriteChannels = useMemo(
    () =>
      favoriteIdSet.size === 0
        ? []
        : safePublicChannels.filter((c) => favoriteIdSet.has(c.id)),
    [safePublicChannels, favoriteIdSet]
  );

  const [companionNotice, setCompanionNotice] = useState<string | null>(null);
  const companionProcessingRef = React.useRef<string | null>(null);
  const lastCompanionBootRef = React.useRef<string>('');

  useEffect(() => {
    if (!companionNotice) return;
    const isSuccess = companionNotice.startsWith('✓') || companionNotice.startsWith('Removed');
    const isError = companionNotice.startsWith('Phone sync failed');
    showToast(companionNotice, {
      variant: isSuccess ? 'success' : isError ? 'error' : 'info',
      placement: isFullscreenPlayer ? 'top' : 'bottom',
      durationMs: isSuccess || isError ? 3400 : 4500,
    });
  }, [companionNotice, isFullscreenPlayer, showToast]);

  const handleUpsertPlaylistResult = useCallback(
    (res: UpsertPlaylistResult) => {
      const cleanedPrev = playlists.filter((p) => p.id !== 'default-curated');
      const exists = cleanedPrev.some((p) => p.id === res.source.id);
      const nextPlaylists = exists
        ? cleanedPrev.map((p) => (p.id === res.source.id ? res.source : p))
        : [...cleanedPrev, res.source];

      setPlaylists(nextPlaylists);
      StorageService.savePlaylists(nextPlaylists);

      if (!res.metadataOnly && res.catalog) {
        const merged = mergeCatalogForSource(
          channels,
          vodMovies,
          vodSeries,
          playlists,
          res.source.id,
          res.catalog,
          defaultChannelIds,
          sampleVodIds
        );

        const nextFavs = remapChannelIdsAcrossReload(
          favoriteIds,
          channels,
          merged.channels,
          res.source.id
        ).filter((id) => !defaultChannelIds.has(id));
        if (nextFavs.join('|') !== favoriteIds.join('|')) {
          setFavoriteIds(nextFavs);
          StorageService.saveFavoriteIds(nextFavs);
        }

        const nextRecents = remapChannelIdsAcrossReload(
          recentIds,
          channels,
          merged.channels,
          res.source.id
        ).filter((id) => !defaultChannelIds.has(id));
        if (nextRecents.join('|') !== recentIds.join('|')) {
          setRecentIds(nextRecents);
          StorageService.saveRecentChannelIds(nextRecents);
        }

        setChannels(merged.channels);
        if (merged.channels.length > 0) {
          const keepCurrent =
            merged.channels.find((c) => c.id === currentChannel.id) ||
            (currentChannel.portalChannelId
              ? merged.channels.find(
                  (c) =>
                    c.sourceId === currentChannel.sourceId &&
                    c.portalChannelId === currentChannel.portalChannelId
                )
              : undefined);
          const safeDefault =
            merged.channels.find((c) => !ParentalService.isChannelLocked(c, settings)) ||
            res.catalog.channels[0] ||
            merged.channels[0];
          const chosen =
            keepCurrent && !ParentalService.isChannelLocked(keepCurrent, settings)
              ? keepCurrent
              : safeDefault;
          setCurrentChannel(chosen);
          setActiveLiveChannel((prevActive) => {
            if (!prevActive) return null;
            return (
              merged.channels.find((c) => c.id === prevActive.id) ||
              (prevActive.portalChannelId
                ? merged.channels.find(
                    (c) =>
                      c.sourceId === prevActive.sourceId &&
                      c.portalChannelId === prevActive.portalChannelId
                  ) || null
                : null)
            );
          });
        }
        StorageService.saveChannels(merged.channels);
        IndexedDbService.saveChannels(merged.channels, true);

        setVodMovies(merged.movies);
        IndexedDbService.saveVodMovies(merged.movies, true);

        setVodSeries(merged.series);
        IndexedDbService.saveVodSeries(merged.series, true);
      }
    },
    [
      playlists,
      channels,
      vodMovies,
      vodSeries,
      favoriteIds,
      recentIds,
      currentChannel.id,
      currentChannel.portalChannelId,
      currentChannel.sourceId,
      defaultChannelIds,
      sampleVodIds,
    ]
  );

  const handleDeletePlaylist = useCallback(
    (playlistId: string) => {
      const nextPlaylists = playlists.filter((p) => p.id !== playlistId && p.id !== 'default-curated');
      setPlaylists(nextPlaylists);
      StorageService.savePlaylists(nextPlaylists);

      if (nextPlaylists.length === 0) {
        channelLoadAttemptRef.current++;
        vodLoadAttemptRef.current++;
        setChannels(DEFAULT_CHANNELS);
        setCurrentChannel(DEFAULT_CHANNELS[0]);
        setActiveLiveChannel(null);
        setVodMovies(SAMPLE_VOD.filter((v) => v.type === 'movie'));
        setVodSeries(SAMPLE_VOD.filter((v) => v.type === 'series'));
        setChannelsReady(true);
        setChannelsLoading(false);
        setChannelsLoadError(false);
        setVodMoviesReady(true);
        setVodSeriesReady(true);
        setVodCatalogLoading(false);
        setVodCatalogLoadError(false);
        StorageService.saveChannels(DEFAULT_CHANNELS);
        IndexedDbService.saveChannels(DEFAULT_CHANNELS, true);
        IndexedDbService.saveVodMovies(SAMPLE_VOD.filter((v) => v.type === 'movie'), true);
        IndexedDbService.saveVodSeries(SAMPLE_VOD.filter((v) => v.type === 'series'), true);
      } else {
        const nextChannels = channels.filter((c) => c.sourceId !== playlistId);
        const safeChannels = nextChannels.length > 0 ? nextChannels : DEFAULT_CHANNELS;
        setChannels(safeChannels);
        if (currentChannel.sourceId === playlistId) {
          setCurrentChannel(safeChannels[0]);
        }
        setActiveLiveChannel((prevActive) =>
          prevActive && prevActive.sourceId === playlistId ? null : prevActive
        );
        StorageService.saveChannels(safeChannels);
        IndexedDbService.saveChannels(safeChannels, true);

        const nextMovies = vodMovies.filter((m) => m.sourceId !== playlistId);
        setVodMovies(nextMovies);
        IndexedDbService.saveVodMovies(nextMovies, true);

        const nextSeries = vodSeries.filter((s) => s.sourceId !== playlistId);
        setVodSeries(nextSeries);
        IndexedDbService.saveVodSeries(nextSeries, true);
      }
    },
    [playlists, channels, vodMovies, vodSeries, currentChannel.sourceId]
  );

  // Sync masked playlist summaries to companion service whenever playlists update
  useEffect(() => {
    const lanPort = settings.lanPort || 8080;
    LanCompanionService.syncPlaylists(playlists, lanPort).then((res) => {
      if (res?.bootId) lastCompanionBootRef.current = res.bootId;
    });
  }, [playlists, settings.lanPort]);

  // Global Zero-Remote Mobile QR Companion Poller & Auto-Import Pipeline (Adaptive Backoff)
  const latestCompanionRefs = React.useRef({
    playlists,
    settings,
    showOnboarding,
    isFullscreenPlayer,
    handleUpsertPlaylistResult,
    handleDeletePlaylist,
  });
  latestCompanionRefs.current = {
    playlists,
    settings,
    showOnboarding,
    isFullscreenPlayer,
    handleUpsertPlaylistResult,
    handleDeletePlaylist,
  };
  const companionWakeRef = React.useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;
    let pollTimer: any = null;
    let noticeTimer: any = null;
    let pollInFlight = false;
    const lanPort = settings.lanPort || 8080;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      clearTimeout(pollTimer);
      pollTimer = setTimeout(tick, delayMs);
    };

    const tick = async () => {
      if (cancelled) return;
      if (companionProcessingRef.current || pollInFlight) {
        scheduleNext(2500);
        return;
      }

      pollInFlight = true;
      let nextDelayMs = 2500;
      try {
        const poll = await LanCompanionService.pollPendingJob(lanPort);
        if (cancelled) return;

        nextDelayMs = computeCompanionPollDelayMs({
          online: poll.online,
          isFullscreenPlayer: latestCompanionRefs.current.isFullscreenPlayer,
          activePhoneCount: poll.activePhoneCount,
          hasPendingJob: Boolean(poll.pendingJob),
          isHidden: typeof document !== 'undefined' && document.hidden,
        });

        if (!poll.online) return;

        const cur = latestCompanionRefs.current;
        const userPlaylistsCount = cur.playlists.filter((p) => p.id !== 'default-curated').length;
        if (
          (poll.bootId && poll.bootId !== lastCompanionBootRef.current) ||
          (userPlaylistsCount > 0 && poll.syncedCount === 0)
        ) {
          const synced = await LanCompanionService.syncPlaylists(cur.playlists, lanPort);
          if (synced?.bootId) lastCompanionBootRef.current = synced.bootId;
        }

        if (!poll.pendingJob) return;

        const { jobId, payload } = poll.pendingJob;
        companionProcessingRef.current = jobId;
        const mode = payload.action || (payload.targetPlaylistId ? 'edit' : 'add');

        try {
          await LanCompanionService.reportJobStatus(
            {
              jobId,
              status: 'processing',
              mode,
              targetPlaylistId: payload.targetPlaylistId,
              stage: 'fetching',
              progress: 15,
              message:
                mode === 'delete'
                  ? 'Removing playlist from TV...'
                  : `Applying "${payload.name || payload.type}" on TV...`,
            },
            lanPort
          );

          if (mode === 'delete' && payload.targetPlaylistId) {
            const targetName =
              cur.playlists.find((p) => p.id === payload.targetPlaylistId)?.name || 'Playlist';
            cur.handleDeletePlaylist(payload.targetPlaylistId);
            setCompanionNotice(`Removed "${targetName}" via phone`);
            await LanCompanionService.reportJobStatus(
              {
                jobId,
                status: 'completed',
                mode: 'delete',
                targetPlaylistId: payload.targetPlaylistId,
                stage: 'completed',
                progress: 100,
                message: `Removed "${targetName}" from TV.`,
              },
              lanPort
            );
            await LanCompanionService.ackJob(jobId, lanPort);
          } else {
            setCompanionNotice(`Syncing "${payload.name || payload.type}" from phone…`);
            const res = await PlaylistCatalogService.executeUpsert({
              payload,
              existingPlaylists: cur.playlists,
              settings: cur.settings,
              onStatus: (stage, msg, prog) => {
                setCompanionNotice(msg);
                LanCompanionService.reportJobStatus(
                  {
                    jobId,
                    status: 'processing',
                    mode,
                    targetPlaylistId: payload.targetPlaylistId,
                    stage,
                    progress: prog ? Math.min(92, Math.max(20, Math.round(prog.percent))) : 55,
                    message: msg,
                  },
                  lanPort
                );
              },
            });

            cur.handleUpsertPlaylistResult(res);
            if (cur.showOnboarding) {
              StorageService.setOnboardingCompleted(true);
              setShowOnboarding(false);
            }

            const doneMsg = res.metadataOnly
              ? `Updated "${res.source.name}" on TV.`
              : `"${res.source.name}" is live on TV (${res.source.channelCount || 0} channels)!`;
            setCompanionNotice(`✓ ${doneMsg}`);

            await LanCompanionService.reportJobStatus(
              {
                jobId,
                status: 'completed',
                mode,
                targetPlaylistId: payload.targetPlaylistId,
                stage: 'completed',
                progress: 100,
                playlistId: res.source.id,
                playlistName: res.source.name,
                channelCount: res.source.channelCount || 0,
                message: doneMsg,
              },
              lanPort
            );
            await LanCompanionService.ackJob(jobId, lanPort);
          }
        } catch (err: any) {
          const errMsg = err?.message || 'Failed to load playlist';
          setCompanionNotice(`Phone sync failed: ${errMsg}`);
          await LanCompanionService.reportJobStatus(
            {
              jobId,
              status: 'failed',
              mode,
              targetPlaylistId: payload.targetPlaylistId,
              stage: 'failed',
              progress: 100,
              message: errMsg,
              error: errMsg,
            },
            lanPort
          );
          await LanCompanionService.ackJob(jobId, lanPort);
        } finally {
          companionProcessingRef.current = null;
          clearTimeout(noticeTimer);
          noticeTimer = setTimeout(() => setCompanionNotice(null), 5000);
        }
      } finally {
        pollInFlight = false;
        scheduleNext(nextDelayMs);
      }
    };

    companionWakeRef.current = () => {
      if (!pollInFlight && !companionProcessingRef.current) {
        scheduleNext(600);
      }
    };

    scheduleNext(2500);
    return () => {
      cancelled = true;
      companionWakeRef.current = null;
      clearTimeout(pollTimer);
      clearTimeout(noticeTimer);
    };
  }, [settings.lanPort]);

  // Resume normal 2.5s companion responsiveness promptly after exiting fullscreen playback
  useEffect(() => {
    if (!isFullscreenPlayer) {
      companionWakeRef.current?.();
    }
  }, [isFullscreenPlayer]);

  const handleImportChannels = (newChannels: Channel[], sourceName: string) => {
    const isDefaultCatalog =
      channels.length === DEFAULT_CHANNELS.length &&
      channels.every((c, i) => c.id === DEFAULT_CHANNELS[i]?.id);
    const updated = isDefaultCatalog ? newChannels : [...channels, ...newChannels];
    setChannels(updated);
    if (newChannels.length > 0) {
      setCurrentChannel(newChannels[0]);
    }
    StorageService.saveChannels(updated);
    IndexedDbService.saveChannels(updated, isDefaultCatalog);
  };

  const handleImportCatalog = useCallback(
    (
      result: { channels: Channel[]; movies: VodItem[]; series: VodItem[]; groups: string[] },
      _sourceName: string
    ) => {
      if (result.channels && result.channels.length > 0) {
        setChannels(result.channels);
        setCurrentChannel(result.channels[0]);
        StorageService.saveChannels(result.channels);
        IndexedDbService.saveChannels(result.channels, true);
      }
      const nextMovies = result.movies || [];
      setVodMovies(nextMovies);
      IndexedDbService.saveVodMovies(nextMovies, true);

      const nextSeries = result.series || [];
      setVodSeries(nextSeries);
      IndexedDbService.saveVodSeries(nextSeries, true);
    },
    []
  );

  const handleUpdateVodItem = useCallback((updatedItem: VodItem) => {
    if (updatedItem.type === 'series') {
      setVodSeries((prev) => prev.map((s) => (s.id === updatedItem.id ? updatedItem : s)));
    } else {
      setVodMovies((prev) => prev.map((m) => (m.id === updatedItem.id ? updatedItem : m)));
    }
    IndexedDbService.putVodItem(updatedItem);
  }, []);

  const handleClearDatabase = useCallback(() => {
    channelLoadAttemptRef.current++;
    vodLoadAttemptRef.current++;
    setChannels(DEFAULT_CHANNELS);
    setCurrentChannel(DEFAULT_CHANNELS[0]);
    setActiveLiveChannel(null);
    setVodMovies(SAMPLE_VOD.filter((v) => v.type === 'movie'));
    setVodSeries(SAMPLE_VOD.filter((v) => v.type === 'series'));
    setChannelsReady(true);
    setChannelsLoading(false);
    setChannelsLoadError(false);
    setVodMoviesReady(true);
    setVodSeriesReady(true);
    setVodCatalogLoading(false);
    setVodCatalogLoadError(false);
    StorageService.saveChannels(DEFAULT_CHANNELS);
    IndexedDbService.saveChannels(DEFAULT_CHANNELS, true);
    IndexedDbService.saveVodMovies(SAMPLE_VOD.filter((v) => v.type === 'movie'), true);
    IndexedDbService.saveVodSeries(SAMPLE_VOD.filter((v) => v.type === 'series'), true);
  }, []);

  // Reload the active playlist source cleanly via PlaylistCatalogService (preserving sourceId & group ordering)
  const inFlightSourceRefreshRef = React.useRef<Map<string, Promise<UpsertPlaylistResult | null>>>(
    new Map()
  );

  const handleRefreshPortalSource = useCallback(
    async (sourceId: string, targetChannelId?: string): Promise<Channel | null> => {
      const targetSource = playlists.find((p) => p.id === sourceId && p.enabled);
      if (!targetSource || targetSource.id === 'default-curated' || targetSource.type === 'm3u_file') {
        return null;
      }

      let pending = inFlightSourceRefreshRef.current.get(sourceId);
      if (!pending) {
        pending = PlaylistCatalogService.reloadExistingSource(targetSource, settings)
          .then((res) => {
            handleUpsertPlaylistResult(res);
            return res;
          })
          .catch((err) => {
            console.warn('[App] Background source refresh failed:', err);
            return null;
          })
          .finally(() => {
            inFlightSourceRefreshRef.current.delete(sourceId);
          });
        inFlightSourceRefreshRef.current.set(sourceId, pending);
      }

      const res = await pending;
      if (!res?.catalog?.channels) return null;
      if (!targetChannelId) return res.catalog.channels[0] || null;
      return (
        res.catalog.channels.find((c) => c.id === targetChannelId) ||
        res.catalog.channels.find(
          (c) =>
            currentChannel.portalChannelId &&
            c.portalChannelId === currentChannel.portalChannelId
        ) ||
        null
      );
    },
    [playlists, settings, handleUpsertPlaylistResult, currentChannel.portalChannelId]
  );

  const handleRefreshActivePlaylist = useCallback(async () => {
    const active = playlists.find((p) => p.enabled && p.id !== 'default-curated') || playlists[0];
    if (!active || active.id === 'default-curated' || active.type === 'm3u_file') return;

    await handleRefreshPortalSource(active.id);
  }, [playlists, handleRefreshPortalSource]);

  return (
    <ChunkLoadBoundary failureMessage={t('loader.screenFailed')} retryLabel={t('common.retry')}>
    <div className="w-screen h-screen flex flex-col overflow-hidden bg-[var(--tv-bg-primary)] text-[var(--tv-text-primary)] select-none relative">
      {/* Fancy Modern Startup Loading Screen */}
      {bootPhase !== 'done' && (
        <LoadingScreen
          variant="fullscreen"
          message={t('loader.initializing')}
          progress={null}
          exiting={bootPhase === 'exiting'}
        />
      )}

      {/* Global Phone QR Companion Sync Top Progress Hairline */}
      {companionNotice &&
        !companionNotice.startsWith('✓') &&
        !companionNotice.startsWith('Removed') &&
        !companionNotice.startsWith('Phone sync failed') && (
          <div className="fixed inset-x-0 top-0 h-[2px] bg-white/[0.05] overflow-hidden z-50 pointer-events-none">
            <div
              className="tv-loader-beam h-full w-1/3"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, var(--tv-accent, #00d2ff) 50%, transparent 100%)',
              }}
            />
          </div>
        )}

      {/* First-Run Playlist Setup Onboarding */}
      {showOnboarding && bootPhase !== 'active' && (
        <PlaylistOnboardingScreen
          settings={settings}
          onChangeLanguage={(nextLocale) => {
            const updated = { ...settings, activeLanguage: nextLocale };
            setSettings(updated);
            StorageService.saveSettings(updated);
          }}
          onImportComplete={(result, newSource) => {
            handleUpsertPlaylistResult({
              source: newSource,
              catalog: result,
              metadataOnly: false,
            });
            StorageService.setOnboardingCompleted(true);
            setShowOnboarding(false);
          }}
          onSkip={() => {
            StorageService.setOnboardingCompleted(true);
            setShowOnboarding(false);
          }}
        />
      )}

      {/* Fullscreen Video Player Mode */}
      {isFullscreenPlayer ? (
        <Suspense fallback={<LoadingScreen variant="view" message={t('loader.preparingStream')} />}>
          <VideoPlayer
            channel={currentChannel}
            channels={visibleChannels}
            playlists={playlists}
            currentProgram={currentProgram}
            nextProgram={nextProgram}
            settings={settings}
            favoriteIds={favoriteIds}
            unlockedGroups={unlockedParentalGroups}
            onUnlockGroup={handleUnlockParentalGroup}
            onChannelChange={(ch) => handleSelectChannel(ch, true)}
            onRefreshSource={handleRefreshPortalSource}
            onToggleFavorite={handleToggleFavorite}
            onOpenEpg={() => {
              setIsFullscreenPlayer(false);
              setActiveTab('epg');
            }}
            onOpenSettings={() => {
              setIsFullscreenPlayer(false);
              setActiveTab('settings');
            }}
            onExitPlayer={() => setIsFullscreenPlayer(false)}
            sleepTimerRemainingSec={sleepTimerRemainingSec}
            sleepTimerEndsAt={sleepTimerEndsAt}
            onSetSleepTimer={handleSetSleepTimer}
            onCancelSleepTimer={handleCancelSleepTimer}
          />
        </Suspense>
      ) : isMultiViewOpen && currentChannel ? (
        <Suspense fallback={<LoadingScreen variant="view" message={t('loader.loadingView')} />}>
          <MultiViewPlayer
            channels={safePublicChannels}
            playlists={playlists}
            initialPrimaryChannel={currentChannel}
            settings={settings}
            onPromoteChannel={(ch) => {
              setIsMultiViewOpen(false);
              handleSelectChannel(ch, true);
            }}
            onExit={() => setIsMultiViewOpen(false)}
          />
        </Suspense>
      ) : (
        <div className="relative flex-1 flex overflow-hidden">
          {settings.homeLayout === 'classic' && (
            <AmbientLiveCanvas
              channel={currentChannel}
              playlists={playlists}
              settings={settings}
              enabled={
                settings.showLivePreview &&
                (activeTab === 'home' || activeTab === 'epg')
              }
            />
          )}

          {/* Unified Left-Edge Spatial Rail (Classic Layout across all tabs) */}
          {settings.homeLayout === 'classic' && (
            <SpatialRail
              activeTab={activeTab}
              onTabChange={setActiveTab}
              onOpenSearch={() => setIsSearchOpen(true)}
              onOpenQrModal={() => {
                setSettingsInitialSection('lan');
                setActiveTab('settings');
              }}
              onOpenMultiView={() => setIsMultiViewOpen(true)}
              onResumeFullscreen={() => setIsFullscreenPlayer(true)}
              currentChannel={currentChannel}
              channelsCount={safePublicChannels.length}
              favoritesCount={favoriteChannels.length}
            />
          )}

          {/* Active Tab Views */}
          <main className="relative z-10 flex-1 flex overflow-hidden">
            {activeTab === 'home' && (
              <HomeScreen
                channels={safePublicChannels}
                programs={programs}
                vodItems={safePublicVodItems}
                favoriteIds={favoriteIds}
                recentIds={recentIds}
                playlists={playlists}
                settings={settings}
                currentChannel={currentChannel}
                onNavigateTab={setActiveTab}
                onSelectChannel={handleSelectChannel}
                onSelectVod={handlePlayVod}
                onOpenSearch={() => setIsSearchOpen(true)}
                onToggleFavorite={handleToggleFavorite}
                onUpdateSettings={(s) => {
                  setSettings(s);
                  StorageService.saveSettings(s);
                }}
                onOpenSettingsSection={(sec) => {
                  if (sec === 'playlists') setSettingsInitialSection('sources');
                  else if (sec === 'engine') setSettingsInitialSection('playback');
                  else if (sec === 'theme') setSettingsInitialSection('theme');
                  else if (sec === 'dns') setSettingsInitialSection('dns');
                  else setSettingsInitialSection('sources');
                  setActiveTab('settings');
                }}
                sleepTimerRemainingSec={sleepTimerRemainingSec}
                onSetSleepTimer={handleSetSleepTimer}
                onCancelSleepTimer={handleCancelSleepTimer}
                onRefreshActivePlaylist={handleRefreshActivePlaylist}
                onOpenMultiView={() => setIsMultiViewOpen(true)}
                onResumeFullscreen={() => setIsFullscreenPlayer(true)}
              />
            )}

            <Suspense fallback={<LoadingScreen variant="view" message={t('loader.loadingView')} />}>
              {activeTab === 'live' && !channelsReady && (
                <LoadingScreen
                  variant="view"
                  message={t('loader.loadingChannels')}
                  errorMessage={channelsLoadError ? t('loader.loadFailed') : null}
                  retryLabel={t('common.retry')}
                  continueLabel={t('common.continue')}
                  onRetry={channelsLoadError ? () => void loadChannelCatalog(true) : undefined}
                  onContinue={channelsLoadError ? continueWithCachedChannels : undefined}
                />
              )}
              {activeTab === 'live' && channelsReady && (
                <ChannelBrowser
                  channels={visibleChannels}
                  playlists={playlists}
                  programs={programs}
                  favoriteIds={favoriteIds}
                  recentIds={recentIds}
                  currentChannel={currentChannel}
                  activePlayingChannel={activeLiveChannel}
                  showLivePreview={settings.showLivePreview}
                  settings={settings}
                  unlockedGroups={unlockedParentalGroups}
                  onUnlockGroup={handleUnlockParentalGroup}
                  onRelockGroups={handleRelockParentalGroups}
                  onSelectChannel={handleSelectChannel}
                  onToggleFavorite={handleToggleFavorite}
                  onReorderChannels={handleReorderChannels}
                  onOpenFullscreen={() => setIsFullscreenPlayer(true)}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {activeTab === 'epg' && !channelsReady && (
                <LoadingScreen
                  variant="view"
                  message={t('loader.loadingChannels')}
                  errorMessage={channelsLoadError ? t('loader.loadFailed') : null}
                  retryLabel={t('common.retry')}
                  continueLabel={t('common.continue')}
                  onRetry={channelsLoadError ? () => void loadChannelCatalog(true) : undefined}
                  onContinue={channelsLoadError ? continueWithCachedChannels : undefined}
                />
              )}
              {activeTab === 'epg' && channelsReady && (
                <EpgGuide
                  channels={safePublicChannels}
                  programs={programs}
                  currentChannel={currentChannel}
                  settings={settings}
                  onSelectChannel={handleSelectChannel}
                  onPlayCatchup={handlePlayCatchup}
                  onRefreshEpg={() => void refreshXtreamEpg()}
                  isRefreshingEpg={isEpgRefreshing}
                  epgRefreshNotice={epgRefreshNotice}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {((activeTab === 'vod' && !vodMoviesReady) || (activeTab === 'series' && !vodSeriesReady)) && (
                <LoadingScreen
                  variant="view"
                  message={t('loader.loadingVod')}
                  errorMessage={vodCatalogLoadError ? t('loader.loadFailed') : null}
                  retryLabel={t('common.retry')}
                  continueLabel={t('common.continue')}
                  onRetry={
                    vodCatalogLoadError
                      ? () => void loadVodCatalog(activeTab === 'series' ? 'series' : 'movie', true)
                      : undefined
                  }
                  onContinue={vodCatalogLoadError ? continueWithoutVodCatalog : undefined}
                />
              )}
              {activeTab === 'vod' && vodMoviesReady && (
                <VodBrowser
                  vodItems={vodMovies}
                  movies={vodMovies}
                  series={vodSeries}
                  playlists={playlists}
                  onPlayVod={handlePlayVod}
                  onUpdateVodItem={handleUpdateVodItem}
                  onOpenSettingsSources={() => {
                    setSettingsInitialSection('sources');
                    setActiveTab('settings');
                  }}
                  defaultType="movie"
                  settings={settings}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {activeTab === 'series' && vodSeriesReady && (
                <VodBrowser
                  vodItems={vodSeries}
                  movies={vodMovies}
                  series={vodSeries}
                  playlists={playlists}
                  onPlayVod={handlePlayVod}
                  onUpdateVodItem={handleUpdateVodItem}
                  onOpenSettingsSources={() => {
                    setSettingsInitialSection('sources');
                    setActiveTab('settings');
                  }}
                  defaultType="series"
                  settings={settings}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {activeTab === 'favorites' && !channelsReady && (
                <LoadingScreen
                  variant="view"
                  message={t('loader.loadingChannels')}
                  errorMessage={channelsLoadError ? t('loader.loadFailed') : null}
                  retryLabel={t('common.retry')}
                  continueLabel={t('common.continue')}
                  onRetry={channelsLoadError ? () => void loadChannelCatalog(true) : undefined}
                  onContinue={channelsLoadError ? continueWithCachedChannels : undefined}
                />
              )}
              {activeTab === 'favorites' && channelsReady && (
                <ChannelBrowser
                  channels={favoriteChannels}
                  playlists={playlists}
                  programs={programs}
                  favoriteIds={favoriteIds}
                  recentIds={recentIds}
                  currentChannel={currentChannel}
                  activePlayingChannel={activeLiveChannel}
                  showLivePreview={settings.showLivePreview}
                  settings={settings}
                  unlockedGroups={unlockedParentalGroups}
                  onUnlockGroup={handleUnlockParentalGroup}
                  onRelockGroups={handleRelockParentalGroups}
                  onSelectChannel={handleSelectChannel}
                  onToggleFavorite={handleToggleFavorite}
                  onReorderChannels={handleReorderChannels}
                  onOpenFullscreen={() => setIsFullscreenPlayer(true)}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {activeTab === 'settings' && !channelsReady && (
                <LoadingScreen
                  variant="view"
                  message={t('loader.loadingChannels')}
                  errorMessage={channelsLoadError ? t('loader.loadFailed') : null}
                  retryLabel={t('common.retry')}
                  continueLabel={t('common.continue')}
                  onRetry={channelsLoadError ? () => void loadChannelCatalog(true) : undefined}
                  onContinue={channelsLoadError ? continueWithCachedChannels : undefined}
                />
              )}
              {activeTab === 'settings' && channelsReady && (
                <SettingsView
                  settings={settings}
                  playlists={playlists}
                  channels={channels}
                  onUpdateSettings={(s) => {
                    setSettings(s);
                    StorageService.saveSettings(s);
                  }}
                  onUpdatePlaylists={(p) => {
                    setPlaylists(p);
                    StorageService.savePlaylists(p);
                  }}
                  onImportChannels={handleImportChannels}
                  onImportCatalog={handleImportCatalog}
                  onUpsertPlaylistResult={handleUpsertPlaylistResult}
                  onDeletePlaylist={handleDeletePlaylist}
                  companionLiveNotice={companionNotice}
                  onClearDatabase={handleClearDatabase}
                  sleepTimerRemainingSec={sleepTimerRemainingSec}
                  onSetSleepTimer={handleSetSleepTimer}
                  onCancelSleepTimer={handleCancelSleepTimer}
                  programs={programs}
                  onUpdatePrograms={setPrograms}
                  initialSection={settingsInitialSection}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}
            </Suspense>
          </main>
        </div>
      )}

      {/* Floating Sleep Timer HUD in non-fullscreen */}
      {!isFullscreenPlayer && (
        <SleepTimerOverlay
          remainingSeconds={sleepTimerRemainingSec}
          endsAt={sleepTimerEndsAt}
          onSetTimerMinutes={handleSetSleepTimer}
          onCancelTimer={handleCancelSleepTimer}
        />
      )}

      {/* Direct Channel Number Dialing Overlay */}
      <NumberOverlay inputBuffer={globalNumberBuffer} />

      <Suspense fallback={null}>
        {/* Parental PIN Entry Modal for Direct Channel Dialing */}
        {isGlobalPinOpen && (
          <PinEntryModal
            isOpen={isGlobalPinOpen}
            onClose={() => {
              setIsGlobalPinOpen(false);
              setPendingGlobalChannel(null);
            }}
            onSuccess={() => {
              if (pendingGlobalChannel) {
                if (pendingGlobalChannel.group) {
                  setUnlockedParentalGroups((prev) => new Set([...prev, pendingGlobalChannel.group]));
                }
                handleSelectChannel(pendingGlobalChannel, true, true);
              }
              setIsGlobalPinOpen(false);
              setPendingGlobalChannel(null);
            }}
            correctPin={settings.parentalPin || '0000'}
            targetName={
              pendingGlobalChannel
                ? `#${pendingGlobalChannel.num} - ${pendingGlobalChannel.name} (${pendingGlobalChannel.group})`
                : t('pin.protectedChannel')
            }
            description={t('pin.lockedChannelDesc')}
          />
        )}

        {/* Quick 10-Foot Page Switcher Modal */}
        {isQuickSwitcherOpen && (
          <QuickPageSwitcher
            isOpen={isQuickSwitcherOpen}
            onClose={() => setIsQuickSwitcherOpen(false)}
            activeTab={activeTab}
            onSelectTab={(tab) => {
              setActiveTab(tab);
            }}
            channelsCount={channels.length}
            favoritesCount={favoriteChannels.length}
            moviesCount={vodMovies.length}
            seriesCount={vodSeries.length}
            currentChannel={currentChannel}
            playerEngine={settings.playerEngine}
            bufferSec={settings.bufferSizeSec}
            sleepTimerRemainingSec={sleepTimerRemainingSec}
            onOpenSearch={() => setIsSearchOpen(true)}
          />
        )}

        {/* Virtual Remote Control Simulator Modal */}
        {isRemoteSimOpen && (
          <RemoteSimModal
            isOpen={isRemoteSimOpen}
            onClose={() => setIsRemoteSimOpen(false)}
          />
        )}

        {/* Global 10-Foot Search Modal */}
        {isSearchOpen && (
          <SearchModal
            isOpen={isSearchOpen}
            onClose={() => setIsSearchOpen(false)}
            channels={safePublicChannels}
            programs={programs}
            vodItems={safePublicVodItems}
            settings={settings}
            onSelectChannel={handleSelectChannel}
            onSelectVod={handlePlayVod}
          />
        )}
      </Suspense>
    </div>
    </ChunkLoadBoundary>
  );
}
