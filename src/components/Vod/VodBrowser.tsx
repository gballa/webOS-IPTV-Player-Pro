import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { VodItem, AppSettings } from '../../types/iptv';
import { VirtualGrid } from '../Common/VirtualGrid';
import {
  Film,
  Clapperboard,
  Star,
  Play,
  X,
  Search,
  Clock,
  Bookmark,
  Sparkles,
  Lock,
  Loader2,
  ChevronRight,
} from 'lucide-react';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { PinEntryModal } from '../Common/PinEntryModal';
import { ImdbService, ImdbMetadata } from '../../services/ImdbService';
import { normalizeGroupName } from '../../services/PlaylistParser';
import { useTranslation } from '../../i18n';

export interface VodBrowserProps {
  vodItems: VodItem[];
  movies?: VodItem[];
  series?: VodItem[];
  onPlayVod: (item: VodItem, streamUrl?: string) => void;
  defaultType?: 'movie' | 'series';
  settings?: AppSettings;
  onBackToHome?: () => void;
}

type VodCollection = 'RECENT' | 'CONTINUE' | 'FAVORITES' | 'GENRE';

export const VodBrowser: React.FC<VodBrowserProps> = React.memo(({
  vodItems,
  movies,
  series,
  onPlayVod,
  defaultType = 'movie',
  settings,
  onBackToHome,
}) => {
  const { t, formatNumber } = useTranslation();
  const [activeType, setActiveType] = useState<'movie' | 'series'>(defaultType);
  const [selectedVod, setSelectedVod] = useState<VodItem | null>(null);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCollection, setSelectedCollection] = useState<VodCollection>('RECENT');
  const [selectedGenre, setSelectedGenre] = useState<string>('ALL');

  // 2D Spatial Navigation state
  const [activePane, setActivePane] = useState<'sidebar' | 'grid'>('grid');
  const [sidebarIndex, setSidebarIndex] = useState(1); // 0=Search, 1=Recently Added, 2=Continue Watching, 3=Favorites, 4+=genres
  const [focusedIndex, setFocusedIndex] = useState(0);

  // Responsive layout state
  const [viewportHeight, setViewportHeight] = useState(650);
  const [gridColumns, setGridColumns] = useState(5);
  const [gridContainerWidth, setGridContainerWidth] = useState<number>(0);
  const [rootFs, setRootFs] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return isNaN(fs) || fs <= 0 ? 25.34 : fs;
    }
    return 25.34;
  });

  // Watchlist persisted state
  const [watchlistIds, setWatchlistIds] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('webos_iptv_vod_watchlist_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {
        // Fallback to default
      }
    }
    return ['vod-sintel'];
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('webos_iptv_vod_watchlist_v1', JSON.stringify(watchlistIds));
      } catch {
        // Storage quota / privacy mode guard
      }
    }
  }, [watchlistIds]);

  // Parental controls unlocked VOD items session cache
  const [unlockedVodIds, setUnlockedVodIds] = useState<Set<string>>(new Set());
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pendingVodItem, setPendingVodItem] = useState<VodItem | null>(null);

  // IMDb metadata cache & fetching status
  const [imdbDataMap, setImdbDataMap] = useState<Record<string, ImdbMetadata>>({});
  const [loadingImdb, setLoadingImdb] = useState(false);
  const [isBulkFetchingImdb, setIsBulkFetchingImdb] = useState(false);

  // Element refs
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sidebarListRef = useRef<HTMLDivElement>(null);
  const sidebarItemRefs = useRef<(HTMLElement | null)[]>([]);
  const gridContainerRef = useRef<HTMLDivElement>(null);

  // Sync activeType when defaultType prop changes
  useEffect(() => {
    setActiveType(defaultType);
    setSelectedCollection('RECENT');
    setSelectedGenre('ALL');
    setSidebarIndex(1);
    setFocusedIndex(0);
  }, [defaultType]);

  // Auto-fetch rich IMDb metadata when item inspector modal opens
  useEffect(() => {
    if (!selectedVod) return;
    if (imdbDataMap[selectedVod.id]) return;

    setLoadingImdb(true);
    ImdbService.fetchMetadata(selectedVod.title, selectedVod.type)
      .then((meta) => {
        if (meta) {
          setImdbDataMap((prev) => ({ ...prev, [selectedVod.id]: meta }));
        }
      })
      .finally(() => setLoadingImdb(false));
  }, [selectedVod, imdbDataMap]);

  // Check if VOD item is restricted by Parental Controls
  const isVodLocked = useCallback(
    (item: VodItem) => {
      if (!settings?.parentalControlActive) return false;
      if (unlockedVodIds.has(item.id)) return false;
      const genre = item.genre?.toLowerCase() || '';
      const title = item.title?.toLowerCase() || '';
      const lockedGenres = settings?.lockedVodGenres || ['Adult', '18+'];
      const lockedCats = settings?.lockedCategories || [];
      const isGenreMatch = lockedGenres.some((g) => genre.includes(g.toLowerCase()) || title.includes(g.toLowerCase()));
      const isCatMatch = lockedCats.some((c) => genre.includes(c.toLowerCase()) || title.includes(c.toLowerCase()));
      return isGenreMatch || isCatMatch;
    },
    [settings?.parentalControlActive, settings?.lockedVodGenres, settings?.lockedCategories, unlockedVodIds]
  );

  // Debounce search input to maintain 60 FPS on 10,000+ catalogs
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setFocusedIndex(0);
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Dynamic viewport sizing, grid container width & fluid root font scaling
  useEffect(() => {
    const handleResize = () => {
      const width = window.innerWidth;
      if (width >= 1100) setGridColumns(5);
      else if (width >= 800) setGridColumns(4);
      else setGridColumns(3);

      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const currentFs = !isNaN(fs) && fs > 0 ? fs : 25.34;
      setRootFs(currentFs);

      setViewportHeight(Math.max(450, window.innerHeight - Math.round(9 * currentFs)));

      if (gridContainerRef.current) {
        const w = gridContainerRef.current.clientWidth;
        if (w > 0) setGridContainerWidth(w);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Separate pools for movies and TV series
  const currentPool: VodItem[] = useMemo(() => {
    if (activeType === 'movie') {
      if (movies && movies.length > 0) return movies;
      return vodItems.filter((i) => i.type === 'movie');
    } else {
      if (series && series.length > 0) return series;
      return vodItems.filter((i) => i.type === 'series');
    }
  }, [activeType, movies, series, vodItems]);

  // Pre-calculate genre counts in O(N) single pass
  const { genreList, genreCounts } = useMemo(() => {
    const counts = new Map<string, number>();

    currentPool.forEach((item) => {
      const g = normalizeGroupName(item.genre) || 'General';
      counts.set(g, (counts.get(g) || 0) + 1);
    });

    const sortedGenres = Array.from(counts.keys()).sort(
      (a, b) => (counts.get(b) || 0) - (counts.get(a) || 0)
    );

    return {
      genreList: sortedGenres,
      genreCounts: counts,
    };
  }, [currentPool]);

  // Continue Watching items (items with progress or recent slice)
  const continueWatchingItems = useMemo(() => {
    const withProgress = currentPool.filter(
      (item) => item.watchProgressSec !== undefined && item.watchProgressSec > 0
    );
    if (withProgress.length > 0) return withProgress;
    return currentPool.slice(0, 3).map((item, idx) => ({
      ...item,
      watchProgressSec: idx === 0 ? 3600 : idx === 1 ? 1200 : 2700,
    }));
  }, [currentPool]);

  // Watchlist items
  const watchlistItems = useMemo(() => {
    return currentPool.filter((v) => watchlistIds.includes(v.id) || v.inWatchlist);
  }, [currentPool, watchlistIds]);

  // Filtered catalog based on selected collection/genre and search query
  const filteredItems = useMemo(() => {
    let baseList: VodItem[];

    if (selectedCollection === 'CONTINUE') {
      baseList = continueWatchingItems;
    } else if (selectedCollection === 'FAVORITES') {
      baseList = watchlistItems;
    } else if (selectedCollection === 'GENRE') {
      baseList = currentPool.filter((item) => {
        const g = normalizeGroupName(item.genre) || 'General';
        return g === selectedGenre;
      });
    } else {
      baseList = currentPool;
    }

    if (debouncedSearch.trim()) {
      const q = debouncedSearch.toLowerCase();
      return currentPool.filter((item) => {
        if (settings?.parentalControlActive && settings?.hideLockedContent) {
          if (isVodLocked(item)) return false;
        }
        const matchesTitle = item.title.toLowerCase().includes(q);
        const matchesGenre = item.genre ? item.genre.toLowerCase().includes(q) : false;
        return matchesTitle || matchesGenre;
      });
    }

    return baseList.filter((item) => {
      if (settings?.parentalControlActive && settings?.hideLockedContent) {
        if (isVodLocked(item)) return false;
      }
      return true;
    });
  }, [
    currentPool,
    continueWatchingItems,
    watchlistItems,
    selectedCollection,
    selectedGenre,
    debouncedSearch,
    settings?.parentalControlActive,
    settings?.hideLockedContent,
    isVodLocked,
  ]);

  // Update container width once mounted/catalog populated
  useEffect(() => {
    if (gridContainerRef.current) {
      const w = gridContainerRef.current.clientWidth;
      if (w > 0) setGridContainerWidth(w);
    }
  }, [filteredItems.length]);

  // Bulk enrich visible catalog items with IMDb data (posters, ratings, plots)
  const handleBulkFetchImdb = async () => {
    if (isBulkFetchingImdb) return;
    setIsBulkFetchingImdb(true);
    try {
      const candidates = filteredItems.slice(0, 24).filter((it) => !imdbDataMap[it.id]);
      if (candidates.length === 0) return;
      // Offload batch title normalization to Web Worker first
      await ImdbService.cleanTitlesBatchOffThread(
        candidates.map((it) => ({ id: it.id, title: it.title, type: it.type }))
      );
      for (const it of candidates) {
        const meta = await ImdbService.fetchMetadata(it.title, it.type);
        if (meta) {
          setImdbDataMap((prev) => ({ ...prev, [it.id]: meta }));
        }
      }
    } finally {
      setIsBulkFetchingImdb(false);
    }
  };

  const toggleWatchlist = useCallback((id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setWatchlistIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  }, []);

  // Category switch handler
  const applySidebarCategory = useCallback(
    (index: number, andJumpToGrid: boolean = false) => {
      setSidebarIndex(index);
      if (index === 0) {
        if (andJumpToGrid) {
          searchInputRef.current?.focus();
        }
        return;
      }
      if (debouncedSearch) {
        setSearchQuery('');
        setDebouncedSearch('');
      }
      if (index === 1) {
        setSelectedCollection('RECENT');
        setSelectedGenre('ALL');
      } else if (index === 2) {
        setSelectedCollection('CONTINUE');
        setSelectedGenre('ALL');
      } else if (index === 3) {
        setSelectedCollection('FAVORITES');
        setSelectedGenre('ALL');
      } else if (index >= 4) {
        const g = genreList[index - 4];
        if (g) {
          setSelectedCollection('GENRE');
          setSelectedGenre(g);
        }
      }
      setFocusedIndex(0);
      if (andJumpToGrid) {
        setActivePane('grid');
      }
    },
    [genreList, debouncedSearch]
  );

  // Keep focused sidebar item scrolled into view instantaneously (zero smooth-scroll lag)
  useEffect(() => {
    if (activePane === 'sidebar') {
      const el = sidebarItemRefs.current[sidebarIndex];
      if (el) {
        el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      }
    }
  }, [sidebarIndex, activePane]);

  // Live ref eliminates unsubscribe/resubscribe churn on every D-pad press
  const vodNavRef = useRef({
    selectedVod,
    isPinModalOpen,
    activePane,
    sidebarIndex,
    genreList,
    filteredItems,
    focusedIndex,
    gridColumns,
    applySidebarCategory,
    onPlayVod,
    toggleWatchlist,
    isVodLocked,
  });
  vodNavRef.current = {
    selectedVod,
    isPinModalOpen,
    activePane,
    sidebarIndex,
    genreList,
    filteredItems,
    focusedIndex,
    gridColumns,
    applySidebarCategory,
    onPlayVod,
    toggleWatchlist,
    isVodLocked,
  };

  // Remote key handling for TV remote (mounted once)
  useEffect(() => {
    const handleRemote = (event: RemoteEvent) => {
      const s = vodNavRef.current;

      // 1. Modals: if selectedVod or isPinModalOpen is active, handle BACK only and let RemoteController handle modal D-pad
      if (s.selectedVod) {
        if (event.action === 'BACK') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.stopPropagation?.();
          event.originalEvent?.preventDefault?.();
          setSelectedVod(null);
        }
        return;
      }

      if (s.isPinModalOpen) {
        if (event.action === 'BACK') {
          event.stopDefaultNavigation?.();
          event.originalEvent?.stopPropagation?.();
          event.originalEvent?.preventDefault?.();
          setIsPinModalOpen(false);
          setPendingVodItem(null);
        }
        return;
      }

      // 2. Sidebar Pane Navigation
      if (s.activePane === 'sidebar') {
        const totalItems = 4 + s.genreList.length;

        switch (event.action) {
          case 'UP':
            event.stopDefaultNavigation?.();
            s.applySidebarCategory(Math.max(0, s.sidebarIndex - 1), false);
            break;

          case 'DOWN':
            event.stopDefaultNavigation?.();
            s.applySidebarCategory(Math.min(totalItems - 1, s.sidebarIndex + 1), false);
            break;

          case 'ENTER':
            event.stopDefaultNavigation?.();
            if (s.sidebarIndex === 0) {
              searchInputRef.current?.focus();
            } else {
              s.applySidebarCategory(s.sidebarIndex, true);
            }
            break;

          case 'RIGHT':
            event.stopDefaultNavigation?.();
            s.applySidebarCategory(s.sidebarIndex, true);
            break;
        }
        return;
      }

      // 3. Poster Grid Navigation
      if (s.activePane === 'grid') {
        switch (event.action) {
          case 'LEFT':
            event.stopDefaultNavigation?.();
            if (s.filteredItems.length === 0 || s.focusedIndex % s.gridColumns === 0) {
              setActivePane('sidebar');
            } else {
              setFocusedIndex((prev) => Math.max(0, prev - 1));
            }
            break;

          case 'RIGHT':
            event.stopDefaultNavigation?.();
            setFocusedIndex((prev) => Math.min(Math.max(0, s.filteredItems.length - 1), prev + 1));
            break;

          case 'UP':
            event.stopDefaultNavigation?.();
            if (s.focusedIndex - s.gridColumns >= 0) {
              setFocusedIndex((prev) => prev - s.gridColumns);
            }
            break;

          case 'DOWN':
            event.stopDefaultNavigation?.();
            setFocusedIndex((prev) => Math.min(Math.max(0, s.filteredItems.length - 1), prev + s.gridColumns));
            break;

          case 'ENTER':
            event.stopDefaultNavigation?.();
            if (s.filteredItems[s.focusedIndex]) {
              const item = s.filteredItems[s.focusedIndex];
              if (s.isVodLocked(item)) {
                setPendingVodItem(item);
                setIsPinModalOpen(true);
              } else {
                setSelectedVod(item);
              }
            }
            break;

          case 'PLAY':
            event.stopDefaultNavigation?.();
            if (s.filteredItems[s.focusedIndex]) {
              const item = s.filteredItems[s.focusedIndex];
              if (s.isVodLocked(item)) {
                setPendingVodItem(item);
                setIsPinModalOpen(true);
              } else {
                s.onPlayVod(item);
              }
            }
            break;

          case 'GREEN':
            event.stopDefaultNavigation?.();
            if (s.filteredItems[s.focusedIndex]) {
              s.toggleWatchlist(s.filteredItems[s.focusedIndex].id);
            }
            break;
        }
      }
    };

    const subscribeFn = globalRemote.subscribe as (
      fn: (e: RemoteEvent) => void,
      prepend?: boolean
    ) => () => void;
    const unsubscribe = subscribeFn.call(globalRemote, handleRemote, true);

    const controllerWithListeners = globalRemote as unknown as {
      listeners?: ((e: RemoteEvent) => void)[];
    };
    if (
      Array.isArray(controllerWithListeners.listeners) &&
      controllerWithListeners.listeners[controllerWithListeners.listeners.length - 1] === handleRemote
    ) {
      controllerWithListeners.listeners.pop();
      controllerWithListeners.listeners.unshift(handleRemote);
    }

    return () => unsubscribe();
  }, []);

  // Proportional rowHeight: card width (poster 2:3 aspect = width * 1.5) + proportional footer allowance (rootFs * 6.0)
  const computedRowHeight = useMemo(() => {
    const effectiveWidth =
      gridContainerWidth > 0
        ? gridContainerWidth
        : Math.max(400, window.innerWidth - Math.round(20 * rootFs));
    const horizontalPadding = Math.round(rootFs * 1);
    const gapSize = Math.round(rootFs * 1);
    const totalGaps = (gridColumns - 1) * gapSize;
    const availableWidth = Math.max(100, effectiveWidth - horizontalPadding - totalGaps);
    const cardWidth = Math.max(80, availableWidth / gridColumns);
    const posterHeight = cardWidth * 1.5;
    const footerAllowance = Math.round(rootFs * 6.0);
    const totalHeight = Math.round(posterHeight + footerAllowance);
    const minFloor = Math.round(rootFs * 19);
    const maxCeil = Math.round(rootFs * 26);
    return Math.max(minFloor, Math.min(maxCeil, totalHeight));
  }, [gridContainerWidth, rootFs, gridColumns]);

  // Dynamic header bar title
  const headerTitle = useMemo(() => {
    if (debouncedSearch.trim()) {
      return t('vod.searchHeader', { query: debouncedSearch });
    }
    if (selectedCollection === 'RECENT') return t('vod.recentlyAdded');
    if (selectedCollection === 'CONTINUE') return t('vod.continueWatching');
    if (selectedCollection === 'FAVORITES') return t('vod.favorites');
    if (selectedCollection === 'GENRE') return selectedGenre;
    return t('vod.onDemand');
  }, [debouncedSearch, selectedCollection, selectedGenre, t]);

  // Sidebar item renderer helper (unified 10-foot geometry matching Live TV ChannelBrowser)
  const renderSidebarItem = (
    idx: number,
    label: string,
    icon: React.ReactNode | null,
    count: number,
    isActive: boolean
  ) => {
    const isFocused = activePane === 'sidebar' && sidebarIndex === idx;

    let btnClass =
      'w-full min-h-[3.35rem] px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between transition-colors duration-75 cursor-pointer border relative select-none ';

    if (isActive && isFocused) {
      btnClass += 'border-white text-white font-black z-10 ';
    } else if (isActive) {
      btnClass += 'border-transparent text-white font-black shadow-md ';
    } else if (isFocused) {
      btnClass += 'border-white text-black font-black z-10 ';
    } else {
      btnClass += 'bg-[#171b26] border-white/10 text-zinc-200 hover:border-white/30 hover:text-white ';
    }

    const activeStyle: React.CSSProperties = {
      background: isFocused
        ? isActive
          ? 'linear-gradient(90deg, #7c3aed 0%, #ec4899 100%)'
          : 'var(--tv-accent)'
        : isActive
        ? 'linear-gradient(90deg, #6d28d9 0%, #db2777 100%)'
        : undefined,
      boxShadow: isFocused
        ? '0 0 0 3px #ffffff, 0 0 14px var(--tv-accent-glow)'
        : undefined,
    };

    return (
      <button
        key={label + idx}
        ref={(el) => {
          sidebarItemRefs.current[idx] = el;
        }}
        onClick={() => applySidebarCategory(idx, true)}
        style={activeStyle}
        className={btnClass}
      >
        <div className="flex items-center space-x-2.5 min-w-0 pr-2 flex-1">
          {isFocused && (
            <ChevronRight
              className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-black'}`}
            />
          )}
          {icon}
          <span className="truncate min-w-0 text-sm sm:text-base font-bold">{label}</span>
        </div>
        <span
          className={`text-xs sm:text-sm px-2 py-0.5 rounded font-mono font-bold shrink-0 ${
            isFocused && !isActive
              ? 'bg-black/20 text-black'
              : isActive
              ? 'bg-black/30 text-white'
              : 'bg-black/30 text-zinc-300'
          }`}
        >
          {formatNumber(count)}
        </span>
      </button>
    );
  };

  return (
    <div className="flex-1 flex overflow-hidden bg-[#0b0d14] select-none text-white">
      {/* 1. Left Sidebar: Unified 22% Width, Active Header Pill, Search, Collections & Genres */}
      <aside
        data-tv-pane="sidebar"
        className={`w-[22%] min-w-[15.5rem] max-w-[20rem] shrink-0 bg-[#0e111a] flex flex-col overflow-hidden transition-colors border-r ${
          activePane === 'sidebar' ? 'border-r-2 border-[var(--tv-accent)]/70' : 'border-white/10'
        }`}
        aria-label={t('vod.genres')}
      >
        {/* Top Active Collection Header Pill */}
        <div
          className={`px-3.5 py-3 border-b shrink-0 flex items-center justify-between gap-2 transition-colors ${
            activePane === 'sidebar'
              ? 'bg-purple-600/20 border-[var(--tv-accent)]/50'
              : 'border-white/10'
          }`}
        >
          <div className="flex items-center space-x-2.5 truncate min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                activePane === 'sidebar'
                  ? 'bg-[var(--tv-accent)] text-black border-white'
                  : 'bg-[#181d2a] border-white/10 text-purple-400'
              }`}
            >
              {activeType === 'movie' ? <Film className="w-4 h-4" /> : <Clapperboard className="w-4 h-4" />}
            </div>
            <span className="font-extrabold text-sm sm:text-base text-white truncate">
              {headerTitle}
            </span>
          </div>
          <span className="text-xs sm:text-sm px-2.5 py-0.5 rounded-md bg-white/10 text-zinc-200 font-mono font-bold shrink-0">
            {formatNumber(filteredItems.length)}
          </span>
        </div>

        <div className="p-2.5 pb-0 shrink-0 space-y-2.5">
          {onBackToHome && settings?.homeLayout !== 'classic' && (
            <button
              onClick={onBackToHome}
              className="w-full min-h-[3.1rem] px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 hover:text-white font-bold text-sm flex items-center justify-between cursor-pointer transition-colors gap-2"
            >
              <span className="flex items-center space-x-2 min-w-0">
                <span>←</span>
                <span className="truncate">{t('common.home')}</span>
              </span>
              <span className="px-2 py-0.5 rounded bg-black/40 text-xs font-mono text-[var(--tv-accent)] shrink-0">
                {t('common.back')}
              </span>
            </button>
          )}

          {/* Search Bar / Pill (Index 0) */}
          <div
            ref={(el) => {
              sidebarItemRefs.current[0] = el;
            }}
            style={
              activePane === 'sidebar' && sidebarIndex === 0
                ? { boxShadow: '0 0 0 3px #ffffff, 0 0 14px var(--tv-accent-glow)' }
                : undefined
            }
            className={`relative rounded-xl border transition-colors ${
              activePane === 'sidebar' && sidebarIndex === 0
                ? 'bg-[#1b2030] border-white'
                : 'bg-[#171b26] border-white/15 hover:border-white/25'
            }`}
          >
            <Search className="w-5 h-5 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder={activeType === 'movie' ? t('vod.searchMoviesPlaceholder') : t('vod.searchSeriesPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => {
                setActivePane('sidebar');
                setSidebarIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.currentTarget.blur();
                  applySidebarCategory(1, false);
                } else if (e.key === 'Enter') {
                  e.currentTarget.blur();
                  applySidebarCategory(1, true);
                }
              }}
              className="w-full min-h-[3.1rem] bg-transparent pl-11 pr-9 py-2.5 text-sm sm:text-base font-semibold text-white placeholder-zinc-400 focus:outline-none"
            />
            {searchQuery && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  setDebouncedSearch('');
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white text-base font-bold p-1 cursor-pointer"
                title={t('vod.clearSearch')}
              >
                ×
              </button>
            )}
          </div>
        </div>

        {/* Sidebar Collections and Genres List */}
        <div ref={sidebarListRef} className="flex-1 overflow-y-auto space-y-2 p-2.5">
          {/* Recently Added (Index 1) */}
          {renderSidebarItem(
            1,
            t('vod.recentlyAdded'),
            <Clock className="w-5 h-5 shrink-0" />,
            currentPool.length,
            selectedCollection === 'RECENT'
          )}

          {/* Continue Watching (Index 2) */}
          {renderSidebarItem(
            2,
            t('vod.continueWatching'),
            <Play className="w-5 h-5 shrink-0" />,
            continueWatchingItems.length,
            selectedCollection === 'CONTINUE'
          )}

          {/* Favorites (Index 3) */}
          {renderSidebarItem(
            3,
            t('vod.favorites'),
            <Bookmark className="w-5 h-5 shrink-0" />,
            watchlistItems.length,
            selectedCollection === 'FAVORITES'
          )}

          {/* Genres Header & List */}
          {genreList.length > 0 && (
            <div className="pt-2.5 pb-1 px-2 text-xs font-extrabold uppercase tracking-wider text-zinc-400 flex items-center justify-between">
              <span>{t('vod.genres')}</span>
              <span className="text-zinc-400 font-mono text-xs">{formatNumber(genreList.length)}</span>
            </div>
          )}

          {genreList.map((genre, i) => {
            const idx = 4 + i;
            const count = genreCounts.get(genre) || 0;
            const isActive = selectedCollection === 'GENRE' && selectedGenre === genre;
            return renderSidebarItem(idx, genre, null, count, isActive);
          })}
        </div>
      </aside>

      {/* 2. Right Main Area: Top Pill Header + 5-Column Virtualized Poster Grid */}
      <main className="flex-1 p-4 flex flex-col overflow-hidden bg-[#0b0d14]">
        {/* Top Header Pill Bar */}
        <div className="flex items-center justify-between mb-3 px-4 py-3 rounded-2xl bg-[#141824] border border-white/10 shrink-0 gap-3">
          <div className="flex items-center space-x-3 min-w-0">
            <h2 className="text-lg sm:text-xl font-black text-white tracking-tight flex items-center space-x-2.5 min-w-0">
              {activeType === 'movie' ? (
                <Film className="w-6 h-6 text-purple-400 shrink-0" />
              ) : (
                <Clapperboard className="w-6 h-6 text-pink-400 shrink-0" />
              )}
              <span className="truncate">{headerTitle}</span>
            </h2>
            <span className="px-3 py-1 rounded-full bg-white/10 text-xs sm:text-sm font-mono font-bold text-zinc-200 shrink-0">
              {formatNumber(filteredItems.length)} {filteredItems.length === 1 ? t('vod.titleSingular') : t('vod.titlePlural')}
            </span>
          </div>

          <div className="flex items-center space-x-2.5 shrink-0">
            {/* Quick Movies / Series Switch Pill */}
            <div className="flex items-center p-1 rounded-xl bg-[#0e111a] border border-white/10">
              <button
                onClick={() => {
                  setActiveType('movie');
                  setSelectedCollection('RECENT');
                  setSelectedGenre('ALL');
                  setSidebarIndex(1);
                  setFocusedIndex(0);
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-extrabold flex items-center space-x-1.5 transition-colors cursor-pointer ${
                  activeType === 'movie'
                    ? 'bg-gradient-to-r from-[#6d28d9] to-[#db2777] text-white shadow-sm'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Film className="w-4 h-4 shrink-0" />
                <span>{t('vod.movies')}</span>
              </button>
              <button
                onClick={() => {
                  setActiveType('series');
                  setSelectedCollection('RECENT');
                  setSelectedGenre('ALL');
                  setSidebarIndex(1);
                  setFocusedIndex(0);
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-extrabold flex items-center space-x-1.5 transition-colors cursor-pointer ${
                  activeType === 'series'
                    ? 'bg-gradient-to-r from-[#6d28d9] to-[#db2777] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Clapperboard className="w-3.5 h-3.5 shrink-0" />
                <span>{t('vod.series')}</span>
              </button>
            </div>

            {/* IMDb Info Enrich Button */}
            <button
              onClick={handleBulkFetchImdb}
              disabled={isBulkFetchingImdb}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition-all cursor-pointer ${
                isBulkFetchingImdb
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-[#0e111a] hover:bg-white/10 text-zinc-300 hover:text-white border-white/10'
              }`}
              title={t('vod.imdbInfo')}
            >
              {isBulkFetchingImdb ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                  <span>{t('vod.fetchingImdb')}</span>
                </>
              ) : (
                <>
                  <span className="px-1 py-0.2 rounded bg-[#f5c518] text-black font-black text-[0.625rem] leading-none shrink-0">
                    IMDb
                  </span>
                  <span>{t('vod.imdbInfo')}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* 5-Column Virtualized Poster Grid */}
        <div ref={gridContainerRef} className="flex-1 overflow-hidden">
          {filteredItems.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-zinc-500">
              <Film className="w-12 h-12 mb-3 stroke-[1.5] text-zinc-600" />
              <p className="text-sm font-semibold">{t('vod.noTitlesFound')}</p>
              {debouncedSearch && (
                <p className="text-xs text-zinc-500 mt-1">
                  {t('vod.noMatchesFor', { query: debouncedSearch })}
                </p>
              )}
            </div>
          ) : (
            <VirtualGrid
              items={filteredItems}
              columns={gridColumns}
              rowHeight={computedRowHeight}
              viewportHeight={viewportHeight}
              focusedIndex={activePane === 'grid' ? focusedIndex : -1}
              getItemKey={(item) => item.id}
              renderItem={(item, idx, isFocused) => {
                const inWatchlist = watchlistIds.includes(item.id) || item.inWatchlist;
                const locked = isVodLocked(item);
                const imdb = imdbDataMap[item.id];
                const posterUrl = imdb?.poster || item.poster;
                const ratingVal = imdb?.rating || item.rating;

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      setFocusedIndex(idx);
                      setActivePane('grid');
                      if (locked) {
                        setPendingVodItem(item);
                        setIsPinModalOpen(true);
                      } else {
                        setSelectedVod(item);
                      }
                    }}
                    style={
                      isFocused
                        ? { boxShadow: '0 0 0 3px #ffffff, 0 0 14px var(--tv-accent-glow)' }
                        : undefined
                    }
                    className={`group relative rounded-xl overflow-hidden cursor-pointer flex flex-col border transition-colors duration-75 h-full ${
                      isFocused
                        ? 'border-white shadow-xl bg-[#1b2236] z-10'
                        : 'border-white/10 hover:border-white/25 bg-[#121622]'
                    }`}
                  >
                    {/* 2:3 Vertical Poster Area */}
                    <div className="flex-1 min-h-0 w-full bg-[#151926] relative overflow-hidden">
                      {/* Graceful Fallback Icon & Title */}
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-950 text-zinc-400 p-3 text-center z-0">
                        {item.type === 'movie' ? (
                          <Film className="w-10 h-10 mb-1.5 text-purple-400 opacity-75" />
                        ) : (
                          <Clapperboard className="w-10 h-10 mb-1.5 text-pink-400 opacity-75" />
                        )}
                        <span className="text-xs sm:text-sm font-bold text-zinc-200 line-clamp-2">
                          {item.title}
                        </span>
                      </div>

                      {/* Crisp Poster Image */}
                      {posterUrl && (
                        <img
                          src={posterUrl}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            (e.currentTarget as HTMLElement).style.display = 'none';
                          }}
                          className="absolute inset-0 w-full h-full object-cover z-10"
                        />
                      )}

                      {/* Locked Badge Overlay */}
                      {locked ? (
                        <div className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-red-600 text-white font-bold text-xs flex items-center space-x-1 shadow-md z-20">
                          <Lock className="w-3.5 h-3.5" />
                          <span>{t('common.locked')}</span>
                        </div>
                      ) : ratingVal ? (
                        /* Minimal Compact Rating Badge */
                        <div className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/85 flex items-center space-x-1 text-xs font-bold border border-white/10 shadow-md z-20">
                          <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                          <span className="text-amber-400 font-mono font-extrabold">{ratingVal.toFixed(1)}</span>
                        </div>
                      ) : null}

                      {/* Subtle Bookmark Indicator */}
                      {inWatchlist && !locked && (
                        <div className="absolute top-2 left-2 p-1.5 rounded-md bg-amber-500 text-black shadow-md z-20">
                          <Bookmark className="w-3.5 h-3.5 fill-black" />
                        </div>
                      )}
                    </div>

                    {/* Clean Bottom Title Footer Bar with Anti-Overlap Guards */}
                    <div className="px-3 py-2.5 shrink-0 bg-[#121622] border-t border-white/5 min-h-0 flex flex-col justify-center">
                      <h4 className="text-sm sm:text-base font-extrabold text-white group-hover:text-purple-300 transition-colors truncate min-w-0 line-clamp-1">
                        {item.title}
                      </h4>
                      <div className="flex items-center space-x-1.5 text-xs sm:text-sm text-zinc-300 mt-0.5 min-w-0 truncate">
                        <span className="shrink-0 font-mono">{item.year || '2024'}</span>
                        {item.genre && (
                          <>
                            <span className="shrink-0">•</span>
                            <span className="truncate min-w-0">{item.genre}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              }}
            />
          )}
        </div>
      </main>

      {/* 3. Detailed Inspector Modal for Movies & TV Series (Zero-Blur for Chrome 53) */}
      {selectedVod && (() => {
        const currentImdb = imdbDataMap[selectedVod.id];
        const backdropUrl =
          currentImdb?.backdrop || currentImdb?.poster || selectedVod.backdrop || selectedVod.poster;
        const displayRating = currentImdb?.rating || selectedVod.rating;
        const displayPlot = currentImdb?.plot || selectedVod.plot;

        return (
          <div
            data-tv-modal="true"
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-[#000000]/85 flex items-center justify-center p-4 sm:p-6 animate-fadeIn select-none"
          >
            <div className="bg-[#0d1018] border border-white/15 rounded-3xl max-w-[56rem] w-full max-h-[92vh] overflow-hidden flex flex-col shadow-2xl">
              {/* Header with Backdrop */}
              <div className="relative h-[15rem] sm:h-[17rem] bg-zinc-900 shrink-0">
                {backdropUrl && (
                  <img
                    src={backdropUrl}
                    alt={selectedVod.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-35"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0d1018] via-[#0d1018]/50 to-transparent" />

                {/* Close Button */}
                <button
                  onClick={() => setSelectedVod(null)}
                  className="tv-focusable absolute top-4 right-4 p-2.5 rounded-full bg-black/70 hover:bg-black/90 text-white border border-white/15 transition-colors z-10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>

                {/* Banner Details */}
                <div className="absolute bottom-6 left-6 right-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div className="space-y-1.5 min-w-0 flex-1 pr-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-purple-400">
                      <span>{selectedVod.type === 'series' ? t('vod.tvSeriesBadge') : t('vod.featureFilmBadge')}</span>
                      <span>•</span>
                      <span>{currentImdb?.year || selectedVod.year || '2024'}</span>
                      <span>•</span>
                      <span>{currentImdb?.genres?.slice(0, 2).join(' / ') || selectedVod.genre || t('common.general')}</span>

                      {/* IMDb Gold Rating Badge */}
                      {displayRating && (
                        <div className="flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-[#f5c518] text-black font-black text-[0.6875rem] shadow-md">
                          <span>IMDb</span>
                          <span className="font-mono">{displayRating.toFixed(1)}/10</span>
                        </div>
                      )}

                      {/* IMDb Fetching indicator */}
                      {loadingImdb && (
                        <span className="flex items-center space-x-1 text-amber-300 text-[0.6875rem] font-medium bg-amber-500/20 px-2 py-0.5 rounded-md border border-amber-500/30">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>{t('vod.fetchingImdb')}</span>
                        </span>
                      )}
                    </div>

                    <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight truncate">
                      {selectedVod.title}
                    </h1>
                  </div>

                  {/* Primary Play Action Button & Re-sync */}
                  <div className="flex items-center space-x-2 shrink-0">
                    <button
                      onClick={() => {
                        setLoadingImdb(true);
                        ImdbService.fetchMetadata(selectedVod.title, selectedVod.type)
                          .then((meta) => {
                            if (meta) {
                              setImdbDataMap((prev) => ({ ...prev, [selectedVod.id]: meta }));
                            }
                          })
                          .finally(() => setLoadingImdb(false));
                      }}
                      className="tv-focusable p-3 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/10 text-zinc-300 hover:text-white transition-all cursor-pointer"
                      title={t('vod.imdbInfo')}
                    >
                      <Sparkles className="w-5 h-5 text-amber-400" />
                    </button>

                    {selectedVod.type === 'movie' && (
                      <button
                        onClick={() => {
                          onPlayVod(selectedVod);
                          setSelectedVod(null);
                        }}
                        className="tv-focusable flex items-center space-x-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-[#6d28d9] to-[#db2777] text-white font-extrabold text-sm shadow-xl hover:scale-105 transition-all cursor-pointer"
                      >
                        <Play className="w-5 h-5 fill-white" />
                        <span>{t('vod.watchMovie')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Content Body */}
              <div className="p-6 overflow-y-auto space-y-5 flex-1">
                {/* IMDb Production & Technical Details */}
                {currentImdb && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-2xl bg-white/5 border border-white/10 text-xs">
                    {currentImdb.director && (
                      <div>
                        <div className="text-[0.6875rem] uppercase font-bold text-zinc-400 tracking-wider">{t('vod.director')}</div>
                        <div className="font-semibold text-white mt-0.5 truncate">{currentImdb.director}</div>
                      </div>
                    )}
                    {currentImdb.cast && currentImdb.cast.length > 0 && (
                      <div className="sm:col-span-2">
                        <div className="text-[0.6875rem] uppercase font-bold text-zinc-400 tracking-wider">{t('vod.cast')}</div>
                        <div className="font-semibold text-white mt-0.5 truncate">{currentImdb.cast.join(', ')}</div>
                      </div>
                    )}
                    {currentImdb.runtime && (
                      <div>
                        <div className="text-[0.6875rem] uppercase font-bold text-zinc-400 tracking-wider">{t('vod.runtime')}</div>
                        <div className="font-semibold text-white mt-0.5">{currentImdb.runtime}</div>
                      </div>
                    )}
                    {currentImdb.imdbId && (
                      <div>
                        <div className="text-[0.6875rem] uppercase font-bold text-zinc-400 tracking-wider">{t('vod.imdbId')}</div>
                        <div className="font-mono font-bold text-amber-400 mt-0.5">{currentImdb.imdbId}</div>
                      </div>
                    )}
                  </div>
                )}

                {/* Synopsis */}
                <div>
                  <h3 className="text-xs font-bold text-zinc-400 uppercase tracking-wider mb-1.5 flex items-center space-x-2">
                    <span>{t('vod.synopsisHeading')}</span>
                    {currentImdb?.imdbId && (
                      <span className="text-[0.625rem] px-1.5 py-0.2 rounded bg-[#f5c518] text-black font-black">
                        {t('vod.verifiedImdb')}
                      </span>
                    )}
                  </h3>
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    {displayPlot ||
                      `${selectedVod.title} — ${t('vod.verifiedImdb')}`}
                  </p>
                </div>

                {/* Series Season and Episode Selector */}
                {selectedVod.type === 'series' && selectedVod.seasons && selectedVod.seasons.length > 0 && (
                  <div className="space-y-4">
                    {/* Season Tabs */}
                    <div className="flex items-center space-x-2.5 border-b border-white/10 pb-3.5 overflow-x-auto">
                      <span className="text-sm font-bold text-zinc-300 mr-2 shrink-0">{t('vod.seasonLabel')}</span>
                      {selectedVod.seasons.map((season) => (
                        <button
                          key={season.seasonNumber}
                          onClick={() => setSelectedSeason(season.seasonNumber)}
                          className={`tv-focusable px-4 py-2 rounded-xl text-sm font-bold shrink-0 transition-colors cursor-pointer ${
                            selectedSeason === season.seasonNumber
                              ? 'bg-gradient-to-r from-[#6d28d9] to-[#db2777] text-white font-extrabold shadow-md'
                              : 'bg-white/5 text-zinc-200 hover:bg-white/10'
                          }`}
                        >
                          {t('vod.seasonNum', { num: season.seasonNumber })}
                        </button>
                      ))}
                    </div>

                    {/* Episode List */}
                    <div>
                      <h4 className="text-sm font-bold text-zinc-300 uppercase tracking-wider mb-3">
                        {t('vod.episodesCount', {
                          count:
                            selectedVod.seasons.find((s) => s.seasonNumber === selectedSeason)
                              ?.episodes.length || 0,
                        })}
                      </h4>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {selectedVod.seasons
                          .find((s) => s.seasonNumber === selectedSeason)
                          ?.episodes.map((ep) => (
                            <div
                              key={ep.id}
                              onClick={() => {
                                onPlayVod(selectedVod, ep.streamUrl);
                                setSelectedVod(null);
                              }}
                              className="tv-focusable min-h-[3.5rem] px-4 py-3 rounded-xl bg-[#171b26] border border-white/10 hover:border-purple-400 flex items-center justify-between cursor-pointer group transition-colors"
                            >
                              <div className="flex items-center space-x-3 min-w-0 pr-2">
                                <span className="font-mono text-sm font-extrabold text-purple-300 shrink-0">
                                  E{ep.episodeNumber.toString().padStart(2, '0')}
                                </span>
                                <span className="text-sm sm:text-base font-semibold text-white group-hover:text-purple-300 truncate">
                                  {ep.title}
                                </span>
                              </div>

                              <button className="p-2 rounded-lg bg-gradient-to-r from-[#6d28d9] to-[#db2777] text-white shrink-0">
                                <Play className="w-4 h-4 fill-white" />
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Parental PIN Entry Security Modal */}
      <PinEntryModal
        isOpen={isPinModalOpen}
        onClose={() => {
          setIsPinModalOpen(false);
          setPendingVodItem(null);
        }}
        onSuccess={() => {
          if (pendingVodItem) {
            setUnlockedVodIds((prev) => new Set([...prev, pendingVodItem.id]));
            setSelectedVod(pendingVodItem);
          }
          setIsPinModalOpen(false);
          setPendingVodItem(null);
        }}
        correctPin={settings?.parentalPin || '0000'}
        targetName={
          pendingVodItem
            ? `${pendingVodItem.title} (${pendingVodItem.genre || t('vod.onDemand')})`
            : t('vod.protectedVod')
        }
        description={t('pin.defaultDescription')}
      />
    </div>
  );
});
