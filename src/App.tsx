import React, { useState, useEffect, useCallback, useMemo, Suspense } from 'react';
import { Channel, Program, VodItem, AppTab, AppSettings, PlaylistSource } from './types/iptv';
import { StorageService, ACCENT_OPTIONS } from './services/StorageService';
import { IndexedDbService } from './services/IndexedDbService';
import { CacheManagerService } from './services/CacheManagerService';
import { DnsService } from './services/DnsService';
import { JsonPortalService } from './services/JsonPortalService';
import { EpgWorkerClient } from './workers/epg-worker';
import { DEFAULT_CHANNELS, generateSyntheticEpg, SAMPLE_VOD } from './services/DefaultChannels';
import { globalRemote, RemoteEvent } from './services/RemoteController';
import { LanCompanionService } from './services/LanCompanionService';
import {
  PlaylistCatalogService,
  UpsertPlaylistResult,
  mergeCatalogForSource,
  remapChannelIdsAcrossReload,
} from './services/PlaylistCatalogService';
import { TopNavBar } from './components/Navigation/TopNavBar';
import { HomeScreen } from './components/Home/HomeScreen';
import { SleepTimerOverlay } from './components/Player/SleepTimerOverlay';
import { NumberOverlay } from './components/Player/NumberOverlay';
import { LoadingScreen } from './components/Common/LoadingScreen';
import { PlaylistOnboardingScreen } from './components/Onboarding/PlaylistOnboardingScreen';
import { useTranslation } from './i18n';

// Loader thunks enable instant background prefetching after boot so tab transitions have zero chunk stall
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

const ChannelBrowser = React.lazy(loadChannelBrowser);
const VideoPlayer = React.lazy(loadVideoPlayer);
const EpgGuide = React.lazy(loadEpgGuide);
const VodBrowser = React.lazy(loadVodBrowser);
const SettingsView = React.lazy(loadSettingsView);
const RemoteSimModal = React.lazy(loadRemoteSimModal);
const SearchModal = React.lazy(loadSearchModal);
const QuickPageSwitcher = React.lazy(loadQuickPageSwitcher);
const PinEntryModal = React.lazy(loadPinEntryModal);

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

export default function App() {
  const { t, setLocale } = useTranslation();
  // App state with high-capacity IndexedDB fallback
  const [channels, setChannels] = useState<Channel[]>(() => StorageService.getChannels());
  const [playlists, setPlaylists] = useState<PlaylistSource[]>(() => StorageService.getPlaylists());
  const [settings, setSettings] = useState<AppSettings>(() => StorageService.getSettings());

  // Keep active UI locale synchronized with persisted AppSettings
  useEffect(() => {
    setLocale(settings.activeLanguage);
  }, [settings.activeLanguage, setLocale]);
  const [settingsInitialSection, setSettingsInitialSection] = useState<
    'sources' | 'playback' | 'dns' | 'theme' | 'lan' | 'parental' | 'database' | 'about'
  >('sources');
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => StorageService.getFavoriteIds());
  const [recentIds, setRecentIds] = useState<string[]>(() => StorageService.getRecentChannelIds());
  const [programs, setPrograms] = useState<Program[]>(() =>
    generateSyntheticEpg(DEFAULT_CHANNELS.slice(0, 30))
  );
  const [vodMovies, setVodMovies] = useState<VodItem[]>(() => {
    const initialPlaylists = StorageService.getPlaylists();
    const hasReal = initialPlaylists.some((p) => p.id !== 'default-curated');
    return hasReal ? [] : SAMPLE_VOD.filter((v) => v.type === 'movie');
  });
  const [vodSeries, setVodSeries] = useState<VodItem[]>(() => {
    const initialPlaylists = StorageService.getPlaylists();
    const hasReal = initialPlaylists.some((p) => p.id !== 'default-curated');
    return hasReal ? [] : SAMPLE_VOD.filter((v) => v.type === 'series');
  });

  // Startup boot overlay + pre-React splash handoff
  const [bootPhase, setBootPhase] = useState<'active' | 'exiting' | 'done'>('active');
  const [bootProgress, setBootProgress] = useState<number>(28);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(
    () => !StorageService.isOnboardingCompleted()
  );

  // Unified VOD pool
  const allVodItems = useMemo(
    () => [...vodMovies, ...vodSeries],
    [vodMovies, vodSeries]
  );

  // Dismiss static pre-React boot splash immediately and run hydrated TV engine startup
  useEffect(() => {
    let cancelled = false;

    const preSplash = document.getElementById('boot-splash');
    if (preSplash) {
      preSplash.remove();
    }

    const startTime = Date.now();
    const safetyTimer = setTimeout(() => {
      if (!cancelled) {
        setBootProgress(100);
        setBootPhase('exiting');
      }
    }, 850);

    const initialHasUserPlaylist = playlists.some((p) => p.id !== 'default-curated');
    const sampleIdSet = new Set(SAMPLE_VOD.map((v) => v.id));
    const defaultChIdSet = new Set(DEFAULT_CHANNELS.map((c) => c.id));

    Promise.allSettled([
      IndexedDbService.getChannels(!initialHasUserPlaylist).then((loaded) => {
        if (cancelled) return;
        const cleaned = initialHasUserPlaylist
          ? loaded.filter((c) => !defaultChIdSet.has(c.id))
          : loaded;
        if (cleaned.length > 0) {
          setChannels(cleaned);
          if (!currentChannel || currentChannel.id === DEFAULT_CHANNELS[0].id) {
            setCurrentChannel(cleaned[0]);
          }
          if (cleaned.length !== loaded.length) {
            IndexedDbService.saveChannels(cleaned, true);
          }
        }
        setBootProgress((p) => Math.max(p, 58));
      }),
      IndexedDbService.getVodMovies(!initialHasUserPlaylist).then((movies) => {
        if (cancelled) return;
        if (initialHasUserPlaylist) {
          const cleaned = movies.filter((m) => !sampleIdSet.has(m.id));
          setVodMovies(cleaned);
          if (cleaned.length !== movies.length) {
            IndexedDbService.saveVodMovies(cleaned, true);
          }
        } else if (movies.length > 0) {
          setVodMovies(movies);
        }
        setBootProgress((p) => Math.max(p, 78));
      }),
      IndexedDbService.getVodSeries(!initialHasUserPlaylist).then((series) => {
        if (cancelled) return;
        if (initialHasUserPlaylist) {
          const cleaned = series.filter((s) => !sampleIdSet.has(s.id));
          setVodSeries(cleaned);
          if (cleaned.length !== series.length) {
            IndexedDbService.saveVodSeries(cleaned, true);
          }
        } else if (series.length > 0) {
          setVodSeries(series);
        }
        setBootProgress((p) => Math.max(p, 92));
      }),
    ]).then(() => {
      if (cancelled) return;
      clearTimeout(safetyTimer);
      setBootProgress(100);
      const elapsed = Date.now() - startTime;
      // Brief minimum showcase beat (420ms total) for crisp visual continuity, then smooth fade
      const remaining = Math.max(0, 420 - elapsed);
      setTimeout(() => {
        if (!cancelled) setBootPhase('exiting');
      }, remaining);
    });

    // Initialize webOS Cache Manager periodic maintenance
    CacheManagerService.init((filteredProgs) => {
      setPrograms(filteredProgs);
    });

    // Initialize Smart DNS, Luna Keep-Alive & Bundled Service Resolver
    DnsService.ensureBundledServiceAwake();
    DnsService.init(settings);

    // Prefetch lazy view chunks during idle time so navigating between screens is instantaneous
    const prefetchAll = () => {
      void loadChannelBrowser();
      void loadVodBrowser();
      void loadSettingsView();
      void loadEpgGuide();
      void loadVideoPlayer();
      void loadQuickPageSwitcher();
      void loadPinEntryModal();
      void loadSearchModal();
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const idleId =
      typeof w.requestIdleCallback === 'function'
        ? w.requestIdleCallback(prefetchAll, { timeout: 600 })
        : window.setTimeout(prefetchAll, 160);

    return () => {
      cancelled = true;
      clearTimeout(safetyTimer);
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
  const [currentChannel, setCurrentChannel] = useState<Channel>(() => channels[0] || DEFAULT_CHANNELS[0]);
  const [isFullscreenPlayer, setIsFullscreenPlayer] = useState(false);
  const [isRemoteSimOpen, setIsRemoteSimOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isQuickSwitcherOpen, setIsQuickSwitcherOpen] = useState(false);

  // Sleep Timer countdown engine
  const [sleepTimerRemainingSec, setSleepTimerRemainingSec] = useState<number | null>(() => {
    return settings.sleepTimerMinutes && settings.sleepTimerMinutes > 0
      ? settings.sleepTimerMinutes * 60
      : null;
  });

  // Global channel number direct jump buffer & parental lock
  const [globalNumberBuffer, setGlobalNumberBuffer] = useState('');
  const globalNumberTimeoutRef = React.useRef<any>(null);
  const [isGlobalPinOpen, setIsGlobalPinOpen] = useState(false);
  const [pendingGlobalChannel, setPendingGlobalChannel] = useState<Channel | null>(null);

  // Sleep timer ticker: counts down every second and turns off player on expiry
  useEffect(() => {
    if (sleepTimerRemainingSec === null || sleepTimerRemainingSec <= 0) return;

    const interval = setInterval(() => {
      setSleepTimerRemainingSec((prev) => {
        if (prev === null || prev <= 1) {
          setIsFullscreenPlayer(false);
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [sleepTimerRemainingSec]);

  const handleSetSleepTimer = useCallback((minutes: number) => {
    if (minutes <= 0) {
      setSleepTimerRemainingSec(null);
      const updated = { ...settings, sleepTimerMinutes: 0 };
      setSettings(updated);
      StorageService.saveSettings(updated);
    } else {
      setSleepTimerRemainingSec(minutes * 60);
      const updated = { ...settings, sleepTimerMinutes: minutes };
      setSettings(updated);
      StorageService.saveSettings(updated);
    }
  }, [settings]);

  const handleCancelSleepTimer = useCallback(() => {
    setSleepTimerRemainingSec(null);
    const updated = { ...settings, sleepTimerMinutes: 0 };
    setSettings(updated);
    StorageService.saveSettings(updated);
  }, [settings]);

  const [unlockedParentalGroups, setUnlockedParentalGroups] = useState<Set<string>>(() => new Set());

  // Check if channel is locked by parental control settings
  const isChannelLockedByParental = useCallback(
    (channel: Channel) => {
      if (!settings.parentalControlActive) return false;
      const groupName = channel?.group || '';
      if (groupName && unlockedParentalGroups.has(groupName)) return false;
      const lockedList = Array.isArray(settings.lockedCategories) ? settings.lockedCategories : [];
      return lockedList.some((k) => typeof k === 'string' && groupName.toLowerCase().includes(k.toLowerCase()));
    },
    [settings.parentalControlActive, settings.lockedCategories, unlockedParentalGroups]
  );

  // Jump to channel directly by remote number keys
  const handleGlobalNumberInput = useCallback(
    (digit: number) => {
      setGlobalNumberBuffer((prev) => {
        const updated = prev + digit.toString();
        clearTimeout(globalNumberTimeoutRef.current);
        globalNumberTimeoutRef.current = setTimeout(() => {
          const targetNum = parseInt(updated, 10);
          const match =
            channels.find((c) => c.num === targetNum) ||
            channels.find((c) => c.num.toString().startsWith(updated));
          if (match) {
            if (isChannelLockedByParental(match)) {
              setPendingGlobalChannel(match);
              setIsGlobalPinOpen(true);
            } else {
              setCurrentChannel(match);
              setIsFullscreenPlayer(true);
            }
          }
          setGlobalNumberBuffer('');
        }, 1400);
        return updated;
      });
    },
    [channels, isChannelLockedByParental]
  );

  const ALL_TABS: { id: AppTab; title: string; num: number }[] = useMemo(() => [
    { id: 'home', title: 'Home', num: 1 },
    { id: 'live', title: 'Live TV', num: 2 },
    { id: 'epg', title: 'TV Guide (EPG)', num: 3 },
    { id: 'vod', title: 'Movies', num: 4 },
    { id: 'series', title: 'Series', num: 5 },
    { id: 'favorites', title: 'Favorites', num: 6 },
    { id: 'settings', title: 'Settings', num: 7 },
  ], []);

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

  // Regenerate synthetic EPG off-main-thread via Web Worker (capped at 60 channels to keep TV RAM low)
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      EpgWorkerClient.generateSyntheticEpg(channels.slice(0, 60), 60).then((generated) => {
        if (!cancelled && generated.length > 0) {
          setPrograms(generated as Program[]);
        }
      });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [channels]);

  // Toggle favorite
  const handleToggleFavorite = useCallback((channelId: string) => {
    const updated = StorageService.toggleFavorite(channelId);
    setFavoriteIds(updated);
  }, []);

  // Channel select
  const handleSelectChannel = useCallback(
    (channel: Channel, goFullscreen: boolean = false, bypassParental: boolean = false) => {
      if (goFullscreen && !bypassParental && isChannelLockedByParental(channel)) {
        setPendingGlobalChannel(channel);
        setIsGlobalPinOpen(true);
        return;
      }
      setCurrentChannel(channel);
      StorageService.addRecentChannel(channel.id);
      setRecentIds(StorageService.getRecentChannelIds());
      if (goFullscreen) {
        setIsFullscreenPlayer(true);
      }
    },
    [isChannelLockedByParental]
  );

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

  // Find active program for current channel
  const { currentProgram, nextProgram } = useMemo(() => {
    const now = Date.now();
    const chProgs = programs.filter(p => p.channelId === currentChannel.id);
    const curr = chProgs.find(p => p.start <= now && p.end > now) || chProgs[0];
    const nxt = chProgs.find(p => p.start >= now);
    return { currentProgram: curr, nextProgram: nxt };
  }, [currentChannel.id, programs]);

  const defaultChannelIds = useMemo(() => new Set(DEFAULT_CHANNELS.map((c) => c.id)), []);
  const sampleVodIds = useMemo(() => new Set(SAMPLE_VOD.map((v) => v.id)), []);
  const [companionNotice, setCompanionNotice] = useState<string | null>(null);
  const companionProcessingRef = React.useRef<string | null>(null);
  const lastCompanionBootRef = React.useRef<string>('');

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
        );
        if (nextFavs.join('|') !== favoriteIds.join('|')) {
          setFavoriteIds(nextFavs);
          StorageService.saveFavoriteIds(nextFavs);
        }

        const nextRecents = remapChannelIdsAcrossReload(
          recentIds,
          channels,
          merged.channels,
          res.source.id
        );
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
          setCurrentChannel(keepCurrent || res.catalog.channels[0] || merged.channels[0]);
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
        setChannels(DEFAULT_CHANNELS);
        setCurrentChannel(DEFAULT_CHANNELS[0]);
        setVodMovies(SAMPLE_VOD.filter((v) => v.type === 'movie'));
        setVodSeries(SAMPLE_VOD.filter((v) => v.type === 'series'));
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

  // Global Zero-Remote Mobile QR Companion Poller & Auto-Import Pipeline
  const latestCompanionRefs = React.useRef({
    playlists,
    settings,
    showOnboarding,
    handleUpsertPlaylistResult,
    handleDeletePlaylist,
  });
  latestCompanionRefs.current = {
    playlists,
    settings,
    showOnboarding,
    handleUpsertPlaylistResult,
    handleDeletePlaylist,
  };

  useEffect(() => {
    let noticeTimer: any = null;
    const lanPort = settings.lanPort || 8080;

    const tick = async () => {
      if (companionProcessingRef.current) return;
      const poll = await LanCompanionService.pollPendingJob(lanPort);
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
    };

    const interval = setInterval(tick, 2200);
    return () => {
      clearInterval(interval);
      clearTimeout(noticeTimer);
    };
  }, [settings.lanPort]);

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
    setChannels(DEFAULT_CHANNELS);
    setCurrentChannel(DEFAULT_CHANNELS[0]);
    setVodMovies(SAMPLE_VOD.filter((v) => v.type === 'movie'));
    setVodSeries(SAMPLE_VOD.filter((v) => v.type === 'series'));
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

  // Automatically refresh stale JSON Portal sources whose channels embed ephemeral IP/timestamp signatures
  useEffect(() => {
    if (bootPhase !== 'done' || showOnboarding) return;

    const refreshStalePortals = () => {
      for (const src of playlists) {
        if (src.type !== 'json_api' || !src.enabled) continue;
        const srcChannels = channels.filter((c) => c.sourceId === src.id);
        if (JsonPortalService.isPortalCatalogStale(src, srcChannels, 4 * 60 * 1000)) {
          void handleRefreshPortalSource(src.id);
        }
      }
    };

    const initialTimer = setTimeout(refreshStalePortals, 800);
    const interval = setInterval(refreshStalePortals, 4 * 60 * 1000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [bootPhase, showOnboarding, playlists, channels, handleRefreshPortalSource]);

  return (
    <div className="w-screen h-screen flex flex-col overflow-hidden bg-[var(--tv-bg-primary)] text-white select-none relative">
      {/* Fancy Modern Startup Loading Screen */}
      {bootPhase !== 'done' && (
        <LoadingScreen
          variant="fullscreen"
          message={bootProgress < 70 ? t('loader.initializing') : t('loader.loadingChannels')}
          progress={bootProgress}
          exiting={bootPhase === 'exiting'}
        />
      )}

      {/* Global Phone QR Companion Sync Whisper Pill + Top Hairline */}
      {companionNotice && (
        <>
          {!companionNotice.startsWith('✓') && !companionNotice.startsWith('Removed') && !companionNotice.startsWith('Phone sync failed') && (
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
          <div className="fixed top-5 right-6 z-50 px-4 py-2.5 rounded-2xl bg-[#101422] border border-[var(--tv-accent-border)] text-xs sm:text-sm font-bold text-white shadow-2xl pointer-events-none flex items-center space-x-2.5">
            <span className="w-2 h-2 rounded-full bg-[var(--tv-accent)] shrink-0" />
            <span>{companionNotice}</span>
          </div>
        </>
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
            channels={channels}
            playlists={playlists}
            currentProgram={currentProgram}
            nextProgram={nextProgram}
            settings={settings}
            favoriteIds={favoriteIds}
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
            onSetSleepTimer={handleSetSleepTimer}
            onCancelSleepTimer={handleCancelSleepTimer}
          />
        </Suspense>
      ) : (
        <>
          {/* Top 10-Foot Navigation Bar (Hidden in Simple/Easy Layout and in Live TV full-screen browser) */}
          {settings.homeLayout === 'classic' && activeTab !== 'live' && activeTab !== 'favorites' && (
            <TopNavBar
              activeTab={activeTab}
              onTabChange={(tab) => {
                setActiveTab(tab);
              }}
              onOpenRemoteSim={() => setIsRemoteSimOpen(true)}
              onOpenSearch={() => setIsSearchOpen(true)}
              onOpenQuickSwitcher={() => setIsQuickSwitcherOpen(true)}
              favoritesCount={favoriteIds.length}
            />
          )}

          {/* Active Tab Views */}
          <main className="flex-1 flex overflow-hidden">
            {activeTab === 'home' && (
              <HomeScreen
                channels={channels}
                programs={programs}
                vodItems={allVodItems}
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
              />
            )}

            <Suspense fallback={<LoadingScreen variant="view" message={t('loader.loadingView')} />}>
              {activeTab === 'live' && (
                <ChannelBrowser
                  channels={channels}
                  playlists={playlists}
                  programs={programs}
                  favoriteIds={favoriteIds}
                  recentIds={recentIds}
                  currentChannel={currentChannel}
                  showLivePreview={settings.showLivePreview}
                  settings={settings}
                  onSelectChannel={handleSelectChannel}
                  onToggleFavorite={handleToggleFavorite}
                  onOpenFullscreen={() => setIsFullscreenPlayer(true)}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {activeTab === 'epg' && (
                <EpgGuide
                  channels={channels}
                  programs={programs}
                  currentChannel={currentChannel}
                  onSelectChannel={handleSelectChannel}
                  onPlayCatchup={handlePlayCatchup}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {activeTab === 'vod' && (
                <VodBrowser
                  vodItems={allVodItems}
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

              {activeTab === 'series' && (
                <VodBrowser
                  vodItems={allVodItems}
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

              {activeTab === 'favorites' && (
                <ChannelBrowser
                  channels={channels.filter(c => favoriteIds.includes(c.id))}
                  playlists={playlists}
                  programs={programs}
                  favoriteIds={favoriteIds}
                  recentIds={recentIds}
                  currentChannel={currentChannel}
                  showLivePreview={settings.showLivePreview}
                  settings={settings}
                  onSelectChannel={handleSelectChannel}
                  onToggleFavorite={handleToggleFavorite}
                  onOpenFullscreen={() => setIsFullscreenPlayer(true)}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {activeTab === 'settings' && (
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
        </>
      )}

      {/* Floating Sleep Timer HUD in non-fullscreen */}
      {!isFullscreenPlayer && (
        <SleepTimerOverlay
          remainingSeconds={sleepTimerRemainingSec}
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
            favoritesCount={favoriteIds.length}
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
            channels={channels}
            programs={programs}
            vodItems={allVodItems}
            onSelectChannel={handleSelectChannel}
            onSelectVod={handlePlayVod}
          />
        )}
      </Suspense>
    </div>
  );
}
