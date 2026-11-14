import React, { useState, useEffect, useCallback, useMemo, Suspense } from 'react';
import { Channel, Program, VodItem, AppTab, AppSettings, PlaylistSource } from './types/iptv';
import { StorageService, ACCENT_OPTIONS } from './services/StorageService';
import { IndexedDbService } from './services/IndexedDbService';
import { CacheManagerService } from './services/CacheManagerService';
import { DnsService } from './services/DnsService';
import { EpgWorkerClient } from './workers/epg-worker';
import { DEFAULT_CHANNELS, generateSyntheticEpg, SAMPLE_VOD } from './services/DefaultChannels';
import { globalRemote, RemoteEvent } from './services/RemoteController';
import { XtreamService } from './services/XtreamService';
import { StreamingPlaylistParser } from './services/StreamingPlaylistParser';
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
  const [vodMovies, setVodMovies] = useState<VodItem[]>(() =>
    SAMPLE_VOD.filter((v) => v.type === 'movie')
  );
  const [vodSeries, setVodSeries] = useState<VodItem[]>(() =>
    SAMPLE_VOD.filter((v) => v.type === 'series')
  );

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

    Promise.allSettled([
      IndexedDbService.getChannels().then((loaded) => {
        if (!cancelled && loaded && loaded.length > 0) {
          setChannels(loaded);
          if (!currentChannel || currentChannel.id === DEFAULT_CHANNELS[0].id) {
            setCurrentChannel(loaded[0]);
          }
        }
        if (!cancelled) setBootProgress((p) => Math.max(p, 58));
      }),
      IndexedDbService.getVodMovies().then((movies) => {
        if (!cancelled && movies && movies.length > 0) {
          setVodMovies(movies);
        }
        if (!cancelled) setBootProgress((p) => Math.max(p, 78));
      }),
      IndexedDbService.getVodSeries().then((series) => {
        if (!cancelled && series && series.length > 0) {
          setVodSeries(series);
        }
        if (!cancelled) setBootProgress((p) => Math.max(p, 92));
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

    // Initialize Smart DNS & DoH / Bundled Service Resolver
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

  // VOD item play
  const handlePlayVod = useCallback((item: VodItem, streamUrl?: string) => {
    const vodChannel: Channel = {
      id: item.id,
      num: 999,
      name: item.title,
      group: item.type === 'movie' ? 'Movies (VOD)' : 'Series (VOD)',
      streamUrl: streamUrl || item.streamUrl,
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

  // Set initial remote focus immediately after view paint (zero artificial 150ms delay)
  useEffect(() => {
    if (bootPhase === 'active') return;
    if (!isFullscreenPlayer && (showOnboarding || (activeTab !== 'live' && activeTab !== 'favorites'))) {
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

      switch (event.action) {
        case 'RED':
          if (activeTab === 'live' || activeTab === 'favorites') return;
          setActiveTab('epg');
          break;
        case 'BLUE':
          if (activeTab === 'live' || activeTab === 'favorites') return;
          setActiveTab('settings');
          break;
        case 'YELLOW':
          if (activeTab === 'live' || activeTab === 'favorites') return;
          setIsSearchOpen((prev) => !prev);
          break;
        case 'GREEN':
          if (activeTab === 'live' || activeTab === 'favorites') return;
          if (currentChannel) {
            handleToggleFavorite(currentChannel.id);
          }
          break;
        case 'CH_UP':
          handleCycleTab('next');
          break;
        case 'CH_DOWN':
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
      sourceName: string
    ) => {
      if (result.channels && result.channels.length > 0) {
        setChannels(result.channels);
        setCurrentChannel(result.channels[0]);
        StorageService.saveChannels(result.channels);
        IndexedDbService.saveChannels(result.channels, true);
      }
      if (result.movies && result.movies.length > 0) {
        setVodMovies(result.movies);
        IndexedDbService.saveVodMovies(result.movies, true);
      }
      if (result.series && result.series.length > 0) {
        setVodSeries(result.series);
        IndexedDbService.saveVodSeries(result.series, true);
      }
    },
    []
  );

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

  // Reload the active playlist source (Xtream or M3U stream)
  const handleRefreshActivePlaylist = useCallback(async () => {
    const active = playlists.find((p) => p.enabled) || playlists[0];
    if (!active) return;

    if (active.type === 'xtream' && active.xtreamConfig) {
      const service = new XtreamService(active.xtreamConfig);
      await service.authenticate();
      const catalog = await service.fetchFullCatalog();
      handleImportCatalog(catalog, active.name);
      const updatedPlaylists = playlists.map((p) =>
        p.id === active.id
          ? { ...p, channelCount: catalog.channels.length, lastUpdated: Date.now() }
          : p
      );
      setPlaylists(updatedPlaylists);
      StorageService.savePlaylists(updatedPlaylists);
    } else if (active.type === 'm3u_url' && active.url) {
      const result = await StreamingPlaylistParser.parseUrlStream(active.url);
      handleImportCatalog(result, active.name);
      const updatedPlaylists = playlists.map((p) =>
        p.id === active.id
          ? { ...p, channelCount: result.channels.length, lastUpdated: Date.now() }
          : p
      );
      setPlaylists(updatedPlaylists);
      StorageService.savePlaylists(updatedPlaylists);
    }
  }, [playlists, handleImportCatalog]);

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
            const updatedPlaylists = [
              ...playlists.filter((p) => p.id !== 'default-curated'),
              newSource,
            ];
            setPlaylists(updatedPlaylists);
            StorageService.savePlaylists(updatedPlaylists);
            handleImportCatalog(result, newSource.name);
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
            currentProgram={currentProgram}
            nextProgram={nextProgram}
            settings={settings}
            favoriteIds={favoriteIds}
            onChannelChange={(ch) => handleSelectChannel(ch, true)}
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
                  onPlayVod={handlePlayVod}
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
                  onPlayVod={handlePlayVod}
                  defaultType="series"
                  settings={settings}
                  onBackToHome={() => setActiveTab('home')}
                />
              )}

              {activeTab === 'favorites' && (
                <ChannelBrowser
                  channels={channels.filter(c => favoriteIds.includes(c.id))}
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
