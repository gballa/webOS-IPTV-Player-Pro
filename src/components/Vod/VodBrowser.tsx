import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { AppSettings, PlaylistSource, VodItem } from '../../types/iptv';
import { VirtualGrid } from '../Common/VirtualGrid';
import { VirtualList } from '../Common/VirtualList';
import {
  Star,
  Bookmark,
  Lock,
  Loader2,
  LayoutGrid,
  List,
  ChevronLeft,
  Play,
} from 'lucide-react';
import {
  TvMoviesIcon,
  TvSeriesIcon,
  TvPlaylistsIcon,
} from '../Common/TvAppIcons';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { PinEntryModal } from '../Common/PinEntryModal';
import { ImdbService, ImdbMetadata } from '../../services/ImdbService';
import { SAMPLE_VOD } from '../../services/DefaultChannels';
import {
  VodCategorySidebar,
  VodCollectionType,
  VodSidebarEntry,
} from './VodCategorySidebar';
import { VodDetailModal } from './VodDetailModal';
import { useTranslation } from '../../i18n';

export interface VodBrowserProps {
  vodItems: VodItem[];
  movies?: VodItem[];
  series?: VodItem[];
  playlists?: PlaylistSource[];
  onPlayVod: (item: VodItem, streamUrl?: string) => void;
  onUpdateVodItem?: (updated: VodItem) => void;
  onOpenSettingsSources?: () => void;
  defaultType?: 'movie' | 'series';
  settings?: AppSettings;
  onBackToHome?: () => void;
}

const SAMPLE_VOD_IDS = new Set(SAMPLE_VOD.map((v) => v.id));

const SmoothPosterImg: React.FC<{ src: string; className?: string }> = React.memo(
  ({ src, className = 'absolute inset-0 w-full h-full object-cover z-10' }) => {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
      setFailed(false);
    }, [src]);

    if (failed) return null;

    return (
      <img
        src={src}
        alt=""
        width={240}
        height={360}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={className}
      />
    );
  }
);

export const VodBrowser: React.FC<VodBrowserProps> = React.memo(
  ({
    vodItems,
    movies,
    series,
    playlists = [],
    onPlayVod,
    onUpdateVodItem,
    onOpenSettingsSources,
    defaultType = 'movie',
    settings,
    onBackToHome,
  }) => {
    const { t, formatNumber } = useTranslation();
    const [activeType, setActiveType] = useState<'movie' | 'series'>(defaultType);
    const [selectedVod, setSelectedVod] = useState<VodItem | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [selectedCollection, setSelectedCollection] = useState<VodCollectionType>('RECENT');
    const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
    const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('webos_iptv_vod_view_mode_v1');
        if (saved === 'list' || saved === 'grid') return saved;
      }
      return 'grid';
    });

    const hasUserPlaylist = useMemo(
      () => playlists.some((p) => p.id !== 'default-curated'),
      [playlists]
    );

    // 3-Zone Deterministic Spatial Navigation State ('sidebar' | 'header' | 'grid' | 'empty')
    const [activePane, setActivePane] = useState<'sidebar' | 'header' | 'grid' | 'empty'>('grid');
    const [sidebarIndex, setSidebarIndex] = useState(0);
    const [headerIndex, setHeaderIndex] = useState(0);
    const [focusedIndex, setFocusedIndex] = useState(0);
    const [emptyBtnIndex, setEmptyBtnIndex] = useState(0);

    // Responsive layout state (4-column cinema grid max for large readable posters & fast horizontal travel)
    const [viewportHeight, setViewportHeight] = useState(650);
    const [gridColumns, setGridColumns] = useState(4);
    const [gridContainerWidth, setGridContainerWidth] = useState<number>(0);
    const [rootFs, setRootFs] = useState<number>(() => {
      if (typeof window !== 'undefined') {
        const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
        return isNaN(fs) || fs <= 0 ? 25.34 : fs;
      }
      return 25.34;
    });

    // Persisted watchlist (zero fake 'vod-sintel' seed)
    const [watchlistIds, setWatchlistIds] = useState<string[]>(() => {
      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('webos_iptv_vod_watchlist_v1');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              return parsed.filter((id) => typeof id === 'string' && !SAMPLE_VOD_IDS.has(id));
            }
          }
        } catch {
          // Ignore storage errors
        }
      }
      return [];
    });

    useEffect(() => {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('webos_iptv_vod_watchlist_v1', JSON.stringify(watchlistIds));
        } catch {
          // Ignore quota errors
        }
      }
    }, [watchlistIds]);

    useEffect(() => {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('webos_iptv_vod_view_mode_v1', viewMode);
        } catch {
          // Ignore quota errors
        }
      }
    }, [viewMode]);

    // Clear stale DOM focus ring on mount so VodBrowser's virtual cursor owns focus cleanly
    useEffect(() => {
      globalRemote.clearVisualFocus();
    }, []);

    // Parental Security Lock session state
    const [unlockedVodIds, setUnlockedVodIds] = useState<Set<string>>(new Set());
    const [unlockedGroups, setUnlockedGroups] = useState<Set<string>>(new Set());
    const [isPinModalOpen, setIsPinModalOpen] = useState(false);
    const [pendingVodItem, setPendingVodItem] = useState<VodItem | null>(null);
    const [pendingGroupLock, setPendingGroupLock] = useState<string | null>(null);

    // IMDb metadata cache
    const [imdbDataMap, setImdbDataMap] = useState<Record<string, ImdbMetadata>>({});
    const [isBulkFetchingImdb, setIsBulkFetchingImdb] = useState(false);

    const handleSaveImdb = useCallback((itemId: string, meta: ImdbMetadata) => {
      setImdbDataMap((prev) => ({ ...prev, [itemId]: meta }));
    }, []);

    // Element refs
    const searchInputRef = useRef<HTMLInputElement>(null);
    const gridContainerRef = useRef<HTMLDivElement>(null);

    const isGroupLocked = useCallback(
      (groupName?: string) => {
        if (!settings?.parentalControlActive || !groupName) return false;
        if (unlockedGroups.has(groupName)) return false;
        const lower = groupName.toLowerCase();
        const lockedGenres = settings?.lockedVodGenres || ['Adult', '18+'];
        const lockedCats = settings?.lockedCategories || [];
        return (
          lockedGenres.some((g) => g && lower.includes(g.toLowerCase())) ||
          lockedCats.some((c) => c && lower.includes(c.toLowerCase()))
        );
      },
      [settings?.parentalControlActive, settings?.lockedVodGenres, settings?.lockedCategories, unlockedGroups]
    );

    const isVodLocked = useCallback(
      (item: VodItem) => {
        if (!settings?.parentalControlActive) return false;
        if (unlockedVodIds.has(item.id)) return false;
        const groupLabel = item.group || item.genre || '';
        if (groupLabel && unlockedGroups.has(groupLabel)) return false;
        const haystack = `${item.group || ''} ${item.genre || ''} ${item.title || ''}`.toLowerCase();
        const lockedGenres = settings?.lockedVodGenres || ['Adult', '18+'];
        const lockedCats = settings?.lockedCategories || [];
        return (
          lockedGenres.some((g) => g && haystack.includes(g.toLowerCase())) ||
          lockedCats.some((c) => c && haystack.includes(c.toLowerCase()))
        );
      },
      [settings?.parentalControlActive, settings?.lockedVodGenres, settings?.lockedCategories, unlockedVodIds, unlockedGroups]
    );

    // Sync activeType when defaultType prop changes
    useEffect(() => {
      setActiveType(defaultType);
      setSelectedCollection('RECENT');
      setSelectedGroup('ALL');
      setFocusedIndex(0);
    }, [defaultType]);

    // Debounce search input
    useEffect(() => {
      const timer = setTimeout(() => {
        setDebouncedSearch(searchQuery);
        setFocusedIndex(0);
      }, 150);
      return () => clearTimeout(timer);
    }, [searchQuery]);

    // Dynamic viewport sizing & 4-column max grid
    useEffect(() => {
      const handleResize = () => {
        const width = window.innerWidth;
        if (width >= 1100) setGridColumns(4);
        else if (width >= 768) setGridColumns(3);
        else setGridColumns(2);

        const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
        const currentFs = !isNaN(fs) && fs > 0 ? fs : 25.34;
        setRootFs(currentFs);
        setViewportHeight(Math.max(440, window.innerHeight - Math.round(8.5 * currentFs)));

        if (gridContainerRef.current) {
          const w = gridContainerRef.current.clientWidth;
          if (w > 0) setGridContainerWidth(w);
        }
      };
      handleResize();
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Active pool (strictly real playlist items when user playlists exist)
    const currentPool: VodItem[] = useMemo(() => {
      const base =
        activeType === 'movie'
          ? movies !== undefined
            ? movies
            : vodItems.filter((i) => i.type === 'movie')
          : series !== undefined
          ? series
          : vodItems.filter((i) => i.type === 'series');

      if (!hasUserPlaylist) return base;
      return base.filter((item) => !SAMPLE_VOD_IDS.has(item.id));
    }, [activeType, movies, series, vodItems, hasUserPlaylist]);

    // Authentic Group extraction preserving Xtream / provider category sequence
    const { orderedGroups, groupCounts } = useMemo(() => {
      const counts = new Map<string, number>();
      const minOrder = new Map<string, number>();
      const providerRank = new Map<string, number>();

      let rankCounter = 0;
      for (const pl of playlists) {
        const orderArr =
          activeType === 'movie' ? pl.vodCategoryOrder : pl.seriesCategoryOrder;
        if (Array.isArray(orderArr)) {
          for (const name of orderArr) {
            if (name && !providerRank.has(name)) {
              providerRank.set(name, rankCounter++);
            }
          }
        }
      }

      for (let i = 0; i < currentPool.length; i++) {
        const item = currentPool[i];
        const g = (item.group || item.genre || 'Uncategorized').trim() || 'Uncategorized';
        if (settings?.parentalControlActive && settings?.hideLockedContent && isGroupLocked(g)) {
          continue;
        }
        counts.set(g, (counts.get(g) || 0) + 1);
        const itemRank =
          providerRank.get(g) ??
          (item.groupOrder !== undefined ? item.groupOrder : undefined);
        if (itemRank !== undefined) {
          const prev = minOrder.get(g);
          if (prev === undefined || itemRank < prev) {
            minOrder.set(g, itemRank);
          }
        }
      }

      const groups = Array.from(counts.keys()).sort((a, b) => {
        const rA = minOrder.get(a);
        const rB = minOrder.get(b);
        if (rA !== undefined && rB !== undefined) return rA - rB;
        if (rA !== undefined) return -1;
        if (rB !== undefined) return 1;
        return (counts.get(b) || 0) - (counts.get(a) || 0);
      });

      return { orderedGroups: groups, groupCounts: counts };
    }, [currentPool, playlists, activeType, settings?.parentalControlActive, settings?.hideLockedContent, isGroupLocked]);

    // Authentic Continue Watching (strictly items with real watchProgressSec > 0)
    const continueWatchingItems = useMemo(
      () => currentPool.filter((item) => (item.watchProgressSec || 0) > 0),
      [currentPool]
    );

    const watchlistSet = useMemo(() => new Set(watchlistIds), [watchlistIds]);
    const watchlistItems = useMemo(
      () => currentPool.filter((v) => watchlistSet.has(v.id) || v.inWatchlist),
      [currentPool, watchlistSet]
    );

    // Build flat, 1-to-1 indexed Sidebar Entries shared by Movies and Series
    const showHomeButton = Boolean(onBackToHome && settings?.homeLayout !== 'classic');
    const sidebarEntries: VodSidebarEntry[] = useMemo(() => {
      const list: VodSidebarEntry[] = [];
      if (showHomeButton) {
        list.push({
          id: 'nav:home',
          kind: 'home',
          label: t('common.home'),
        });
      }
      list.push({
        id: 'nav:search',
        kind: 'search',
        label:
          activeType === 'movie'
            ? t('vod.searchMoviesPlaceholder')
            : t('vod.searchSeriesPlaceholder'),
      });
      list.push({
        id: 'col:RECENT',
        kind: 'collection',
        collection: 'RECENT',
        label: t('vod.recentlyAdded'),
        count: currentPool.length,
      });
      if (continueWatchingItems.length > 0) {
        list.push({
          id: 'col:CONTINUE',
          kind: 'collection',
          collection: 'CONTINUE',
          label: t('vod.continueWatching'),
          count: continueWatchingItems.length,
        });
      }
      list.push({
        id: 'col:FAVORITES',
        kind: 'collection',
        collection: 'FAVORITES',
        label: t('vod.favorites'),
        count: watchlistItems.length,
      });

      for (const g of orderedGroups) {
        list.push({
          id: `grp:${g}`,
          kind: 'group',
          groupName: g,
          label: g,
          count: groupCounts.get(g) || 0,
          locked: isGroupLocked(g),
        });
      }
      return list;
    }, [
      showHomeButton,
      activeType,
      currentPool.length,
      continueWatchingItems.length,
      watchlistItems.length,
      orderedGroups,
      groupCounts,
      isGroupLocked,
      t,
    ]);

    const activeSidebarEntryId = useMemo(() => {
      if (selectedCollection === 'GROUP') return `grp:${selectedGroup}`;
      return `col:${selectedCollection}`;
    }, [selectedCollection, selectedGroup]);

    // Ensure selectedGroup stays valid when switching tabs/playlists
    useEffect(() => {
      if (selectedCollection === 'GROUP' && !orderedGroups.includes(selectedGroup)) {
        setSelectedCollection('RECENT');
        setSelectedGroup('ALL');
        setFocusedIndex(0);
      }
    }, [orderedGroups, selectedCollection, selectedGroup]);

    // Filtered items for active collection/group & search query
    const filteredItems = useMemo(() => {
      let baseList: VodItem[];
      if (selectedCollection === 'CONTINUE') {
        baseList = continueWatchingItems;
      } else if (selectedCollection === 'FAVORITES') {
        baseList = watchlistItems;
      } else if (selectedCollection === 'GROUP') {
        baseList = currentPool.filter((item) => {
          const g = (item.group || item.genre || 'Uncategorized').trim() || 'Uncategorized';
          return g === selectedGroup;
        });
      } else {
        baseList = currentPool;
      }

      const hideLocked = Boolean(settings?.parentalControlActive && settings?.hideLockedContent);
      const q = debouncedSearch.trim().toLowerCase();

      if (q) {
        return currentPool.filter((item) => {
          if (hideLocked && isVodLocked(item)) return false;
          return (
            item.title.toLowerCase().includes(q) ||
            (item.group ? item.group.toLowerCase().includes(q) : false) ||
            (item.genre ? item.genre.toLowerCase().includes(q) : false)
          );
        });
      }

      if (!hideLocked) return baseList;
      return baseList.filter((item) => !isVodLocked(item));
    }, [
      currentPool,
      continueWatchingItems,
      watchlistItems,
      selectedCollection,
      selectedGroup,
      debouncedSearch,
      settings?.parentalControlActive,
      settings?.hideLockedContent,
      isVodLocked,
    ]);

    // Keep pane & indices valid when catalog is empty or changes
    useEffect(() => {
      setSidebarIndex((prev) => Math.min(prev, Math.max(0, sidebarEntries.length - 1)));
    }, [sidebarEntries.length]);

    useEffect(() => {
      setFocusedIndex((prev) => Math.min(prev, Math.max(0, filteredItems.length - 1)));
      if (filteredItems.length === 0 && activePane === 'grid') {
        setActivePane('sidebar');
        const idx = sidebarEntries.findIndex((e) => e.id === activeSidebarEntryId);
        if (idx >= 0) setSidebarIndex(idx);
      } else if (filteredItems.length > 0 && activePane === 'empty') {
        setActivePane('grid');
      }
    }, [filteredItems.length, activePane, sidebarEntries, activeSidebarEntryId]);

    useEffect(() => {
      if (gridContainerRef.current) {
        const w = gridContainerRef.current.clientWidth;
        if (w > 0) setGridContainerWidth(w);
      }
    }, [filteredItems.length, viewMode]);

    const toggleWatchlist = useCallback((id: string) => {
      setWatchlistIds((prev) =>
        prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
      );
    }, []);

    const handleBulkFetchImdb = useCallback(async () => {
      if (isBulkFetchingImdb || filteredItems.length === 0) return;
      setIsBulkFetchingImdb(true);
      try {
        const candidates = filteredItems.slice(0, 20).filter((it) => !imdbDataMap[it.id]);
        if (candidates.length === 0) return;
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
    }, [isBulkFetchingImdb, filteredItems, imdbDataMap]);

    // Jump into Sidebar synced directly onto the currently active Group/Collection
    const jumpToActiveGroupInSidebar = useCallback(() => {
      globalRemote.clearVisualFocus();
      const idx = sidebarEntries.findIndex((e) => e.id === activeSidebarEntryId);
      if (idx >= 0) {
        setSidebarIndex(idx);
      }
      setActivePane('sidebar');
    }, [sidebarEntries, activeSidebarEntryId]);

    // Select a Sidebar Entry (`jumpToContent=false` previews while scrolling; `true` enters content)
    const handleSelectSidebarEntry = useCallback(
      (idx: number, jumpToContent: boolean) => {
        const entry = sidebarEntries[idx];
        if (!entry) return;
        setSidebarIndex(idx);

        if (entry.kind === 'home') {
          if (jumpToContent) {
            onBackToHome?.();
          }
          return;
        }

        if (entry.kind === 'search') {
          if (jumpToContent) {
            searchInputRef.current?.focus();
          }
          return;
        }

        if (entry.kind === 'group' && entry.groupName) {
          if (isGroupLocked(entry.groupName)) {
            if (jumpToContent) {
              setPendingGroupLock(entry.groupName);
              setIsPinModalOpen(true);
            }
            return;
          }
          const isSameGroup =
            selectedCollection === 'GROUP' && selectedGroup === entry.groupName && !debouncedSearch;
          if (!isSameGroup) {
            if (debouncedSearch) {
              setSearchQuery('');
              setDebouncedSearch('');
            }
            setSelectedCollection('GROUP');
            setSelectedGroup(entry.groupName);
            setFocusedIndex(0);
          }
          if (jumpToContent) {
            const nextCount = groupCounts.get(entry.groupName) || 0;
            setActivePane(nextCount > 0 ? 'grid' : 'empty');
          }
          return;
        }

        if (entry.kind === 'collection' && entry.collection) {
          const isSameCol =
            selectedCollection === entry.collection && !debouncedSearch;
          if (!isSameCol) {
            if (debouncedSearch) {
              setSearchQuery('');
              setDebouncedSearch('');
            }
            setSelectedCollection(entry.collection);
            setSelectedGroup('ALL');
            setFocusedIndex(0);
          }
          if (jumpToContent) {
            const nextCount = entry.count || 0;
            setActivePane(nextCount > 0 ? 'grid' : 'empty');
          }
        }
      },
      [
        sidebarEntries,
        onBackToHome,
        isGroupLocked,
        selectedCollection,
        selectedGroup,
        debouncedSearch,
        groupCounts,
      ]
    );

    const triggerHeaderControl = useCallback(
      (idx: number) => {
        if (idx === 0) {
          jumpToActiveGroupInSidebar();
        } else if (idx === 1) {
          setActiveType('movie');
          setSelectedCollection('RECENT');
          setSelectedGroup('ALL');
          setFocusedIndex(0);
        } else if (idx === 2) {
          setActiveType('series');
          setSelectedCollection('RECENT');
          setSelectedGroup('ALL');
          setFocusedIndex(0);
        } else if (idx === 3) {
          setViewMode((prev) => (prev === 'grid' ? 'list' : 'grid'));
        } else if (idx === 4) {
          handleBulkFetchImdb();
        }
      },
      [jumpToActiveGroupInSidebar, handleBulkFetchImdb]
    );

    const headerControlsCount = 5;
    const effectiveCols = viewMode === 'list' ? 1 : gridColumns;

    // Live ref eliminates remote listener churn on every keypress
    const navRef = useRef({
      selectedVod,
      isPinModalOpen,
      activePane,
      sidebarIndex,
      sidebarEntries,
      headerIndex,
      focusedIndex,
      emptyBtnIndex,
      filteredItems,
      effectiveCols,
      hasOpenSourcesAction: Boolean(onOpenSettingsSources),
      handleSelectSidebarEntry,
      jumpToActiveGroupInSidebar,
      triggerHeaderControl,
      onPlayVod,
      toggleWatchlist,
      isVodLocked,
      onBackToHome,
      onOpenSettingsSources,
    });
    navRef.current = {
      selectedVod,
      isPinModalOpen,
      activePane,
      sidebarIndex,
      sidebarEntries,
      headerIndex,
      focusedIndex,
      emptyBtnIndex,
      filteredItems,
      effectiveCols,
      hasOpenSourcesAction: Boolean(onOpenSettingsSources),
      handleSelectSidebarEntry,
      jumpToActiveGroupInSidebar,
      triggerHeaderControl,
      onPlayVod,
      toggleWatchlist,
      isVodLocked,
      onBackToHome,
      onOpenSettingsSources,
    };

    // Glitch-Free 3-Zone Spatial D-Pad Listener
    useEffect(() => {
      const consume = (event: RemoteEvent) => {
        event.stopDefaultNavigation?.();
        event.stopPropagation?.();
        event.originalEvent?.preventDefault?.();
      };

      const handleRemote = (event: RemoteEvent) => {
        const s = navRef.current;

        // Yield cleanly when Detail Modal or PIN Modal is open
        if (s.selectedVod) return;
        if (s.isPinModalOpen) {
          if (event.action === 'BACK') {
            consume(event);
            setIsPinModalOpen(false);
            setPendingVodItem(null);
            setPendingGroupLock(null);
          }
          return;
        }

        // Allow native typing inside Search <input>
        if (document.activeElement === searchInputRef.current) {
          if (event.action === 'DOWN') {
            consume(event);
            searchInputRef.current?.blur();
            globalRemote.clearVisualFocus();
            const nextIdx = Math.min(s.sidebarEntries.length - 1, s.sidebarIndex + 1);
            s.handleSelectSidebarEntry(nextIdx, false);
          } else if (event.action === 'ENTER') {
            consume(event);
            searchInputRef.current?.blur();
            globalRemote.clearVisualFocus();
            setActivePane(s.filteredItems.length > 0 ? 'grid' : 'empty');
          } else if (event.action === 'BACK') {
            consume(event);
            searchInputRef.current?.blur();
            globalRemote.clearVisualFocus();
            setSearchQuery('');
            setDebouncedSearch('');
          } else if (
            event.action === 'LEFT' ||
            event.action === 'RIGHT' ||
            event.action === 'UP'
          ) {
            event.stopDefaultNavigation?.();
          }
          return;
        }

        // Global VOD shortcuts: GREEN jumps straight to Groups from anywhere; YELLOW toggles Favorite
        if (event.action === 'GREEN') {
          consume(event);
          s.jumpToActiveGroupInSidebar();
          return;
        }
        if (event.action === 'YELLOW') {
          consume(event);
          if (s.activePane === 'grid' && s.filteredItems[s.focusedIndex]) {
            s.toggleWatchlist(s.filteredItems[s.focusedIndex].id);
          }
          return;
        }

        // ZONE 1: SIDEBAR
        if (s.activePane === 'sidebar') {
          switch (event.action) {
            case 'UP':
              consume(event);
              globalRemote.clearVisualFocus();
              s.handleSelectSidebarEntry(Math.max(0, s.sidebarIndex - 1), false);
              break;
            case 'DOWN':
              consume(event);
              globalRemote.clearVisualFocus();
              s.handleSelectSidebarEntry(
                Math.min(s.sidebarEntries.length - 1, s.sidebarIndex + 1),
                false
              );
              break;
            case 'RIGHT': {
              consume(event);
              globalRemote.clearVisualFocus();
              const curEntry = s.sidebarEntries[s.sidebarIndex];
              if (curEntry?.kind === 'home' || curEntry?.kind === 'search') {
                setActivePane(s.filteredItems.length > 0 ? 'grid' : 'header');
              } else {
                s.handleSelectSidebarEntry(s.sidebarIndex, true);
              }
              break;
            }
            case 'ENTER':
              consume(event);
              globalRemote.clearVisualFocus();
              s.handleSelectSidebarEntry(s.sidebarIndex, true);
              break;
            case 'BACK':
              if (s.onBackToHome) {
                consume(event);
                globalRemote.clearVisualFocus();
                s.onBackToHome();
              }
              break;
          }
          return;
        }

        // ZONE 2: TOP HEADER BAR
        if (s.activePane === 'header') {
          switch (event.action) {
            case 'LEFT':
              consume(event);
              globalRemote.clearVisualFocus();
              if (s.headerIndex === 0) {
                s.jumpToActiveGroupInSidebar();
              } else {
                setHeaderIndex((prev) => Math.max(0, prev - 1));
              }
              break;
            case 'RIGHT':
              consume(event);
              globalRemote.clearVisualFocus();
              setHeaderIndex((prev) => Math.min(headerControlsCount - 1, prev + 1));
              break;
            case 'DOWN':
              consume(event);
              globalRemote.clearVisualFocus();
              setActivePane(s.filteredItems.length > 0 ? 'grid' : 'empty');
              break;
            case 'ENTER':
              consume(event);
              globalRemote.clearVisualFocus();
              s.triggerHeaderControl(s.headerIndex);
              break;
            case 'BACK':
              consume(event);
              s.jumpToActiveGroupInSidebar();
              break;
          }
          return;
        }

        // ZONE 3: EMPTY STATE CARD
        if (s.activePane === 'empty') {
          const maxBtn = s.hasOpenSourcesAction && s.onBackToHome ? 1 : 0;
          switch (event.action) {
            case 'LEFT':
              consume(event);
              globalRemote.clearVisualFocus();
              if (s.emptyBtnIndex === 0) {
                s.jumpToActiveGroupInSidebar();
              } else {
                setEmptyBtnIndex(0);
              }
              break;
            case 'RIGHT':
              consume(event);
              globalRemote.clearVisualFocus();
              setEmptyBtnIndex(maxBtn);
              break;
            case 'UP':
              consume(event);
              globalRemote.clearVisualFocus();
              setActivePane('header');
              break;
            case 'ENTER':
              consume(event);
              globalRemote.clearVisualFocus();
              if (s.emptyBtnIndex === 0 && s.onOpenSettingsSources) {
                s.onOpenSettingsSources();
              } else {
                s.onBackToHome?.();
              }
              break;
            case 'BACK':
              consume(event);
              s.jumpToActiveGroupInSidebar();
              break;
          }
          return;
        }

        // ZONE 4: POSTER GRID / 1-COL LIST
        if (s.activePane === 'grid') {
          switch (event.action) {
            case 'LEFT':
              consume(event);
              globalRemote.clearVisualFocus();
              if (s.filteredItems.length === 0 || s.focusedIndex % s.effectiveCols === 0) {
                s.jumpToActiveGroupInSidebar();
              } else {
                setFocusedIndex((prev) => Math.max(0, prev - 1));
              }
              break;

            case 'RIGHT':
              consume(event);
              globalRemote.clearVisualFocus();
              setFocusedIndex((prev) =>
                Math.min(Math.max(0, s.filteredItems.length - 1), prev + 1)
              );
              break;

            case 'UP':
              consume(event);
              globalRemote.clearVisualFocus();
              if (s.focusedIndex - s.effectiveCols >= 0) {
                setFocusedIndex((prev) => prev - s.effectiveCols);
              } else {
                setActivePane('header');
              }
              break;

            case 'DOWN': {
              consume(event);
              globalRemote.clearVisualFocus();
              const totalRows = Math.ceil(s.filteredItems.length / s.effectiveCols);
              const curRow = Math.floor(s.focusedIndex / s.effectiveCols);
              if (curRow < totalRows - 1) {
                setFocusedIndex((prev) =>
                  Math.min(s.filteredItems.length - 1, prev + s.effectiveCols)
                );
              }
              break;
            }

            case 'CH_UP':
              consume(event);
              globalRemote.clearVisualFocus();
              setFocusedIndex((prev) => Math.max(0, prev - s.effectiveCols * 2));
              break;

            case 'CH_DOWN':
              consume(event);
              globalRemote.clearVisualFocus();
              setFocusedIndex((prev) =>
                Math.min(Math.max(0, s.filteredItems.length - 1), prev + s.effectiveCols * 2)
              );
              break;

            case 'BACK':
              // 1-Click jump from ANY column in Movies/Series straight to Groups sidebar!
              consume(event);
              s.jumpToActiveGroupInSidebar();
              break;

            case 'ENTER':
              consume(event);
              globalRemote.clearVisualFocus();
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
              consume(event);
              globalRemote.clearVisualFocus();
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
          }
        }
      };

      const unsubscribe = globalRemote.subscribe(handleRemote, true);
      return () => unsubscribe();
    }, []);

    // Proportional card row height for 4-column poster grid
    const computedRowHeight = useMemo(() => {
      const effectiveWidth =
        gridContainerWidth > 0
          ? gridContainerWidth
          : Math.max(400, window.innerWidth - Math.round(20 * rootFs));
      const horizontalPadding = Math.round(rootFs * 1);
      const gapSize = Math.round(rootFs * 1);
      const totalGaps = (gridColumns - 1) * gapSize;
      const availableWidth = Math.max(100, effectiveWidth - horizontalPadding - totalGaps);
      const cardWidth = Math.max(90, availableWidth / gridColumns);
      const posterHeight = cardWidth * 1.48;
      const footerAllowance = Math.round(rootFs * 4.8);
      const totalHeight = Math.round(posterHeight + footerAllowance);
      const minFloor = Math.round(rootFs * 17.5);
      const maxCeil = Math.round(rootFs * 25.5);
      return Math.max(minFloor, Math.min(maxCeil, totalHeight));
    }, [gridContainerWidth, rootFs, gridColumns]);

    const listItemHeight = useMemo(
      () => Math.max(92, Math.min(220, Math.round(rootFs * 4.75))),
      [rootFs]
    );

    const headerTitle = useMemo(() => {
      if (debouncedSearch.trim()) {
        return t('vod.searchHeader', { query: debouncedSearch });
      }
      if (selectedCollection === 'RECENT') return t('vod.recentlyAdded');
      if (selectedCollection === 'CONTINUE') return t('vod.continueWatching');
      if (selectedCollection === 'FAVORITES') return t('vod.favorites');
      if (selectedCollection === 'GROUP') return selectedGroup;
      return t('vod.onDemand');
    }, [debouncedSearch, selectedCollection, selectedGroup, t]);

    const headerFocusStyle = (idx: number): React.CSSProperties | undefined =>
      activePane === 'header' && headerIndex === idx
        ? { boxShadow: '0 0 0 2.5px #ffffff, 0 0 14px var(--tv-accent-glow)' }
        : undefined;

    return (
      <div className="flex-1 flex overflow-hidden bg-[#0b0d14] select-none text-white">
        {/* 1. Shared Movies & Series Groups Sidebar */}
        <VodCategorySidebar
          activeType={activeType}
          headerTitle={headerTitle}
          headerCount={filteredItems.length}
          entries={sidebarEntries}
          isSidebarActive={activePane === 'sidebar'}
          focusedEntryIndex={sidebarIndex}
          activeEntryId={activeSidebarEntryId}
          searchQuery={searchQuery}
          searchInputRef={searchInputRef}
          onSearchChange={setSearchQuery}
          onClearSearch={() => {
            setSearchQuery('');
            setDebouncedSearch('');
          }}
          onSelectEntry={handleSelectSidebarEntry}
          onSearchKeyExit={(moveToContent) => {
            globalRemote.clearVisualFocus();
            if (moveToContent) {
              setActivePane(filteredItems.length > 0 ? 'grid' : 'empty');
            } else {
              const nextIdx = Math.min(sidebarEntries.length - 1, sidebarIndex + 1);
              handleSelectSidebarEntry(nextIdx, false);
            }
          }}
        />

        {/* 2. Right Main Content Area */}
        <main className="flex-1 p-4 flex flex-col overflow-hidden bg-[#0b0d14]">
          {/* Top Header Bar with 1-Click Groups Jump, Movies/Series Switcher, View Toggle & IMDb */}
          <div className="flex items-center justify-between mb-3 px-4 py-2.5 rounded-2xl bg-[#131722] border border-white/10 shrink-0 gap-3">
            <div className="flex items-center space-x-3 min-w-0">
              {/* Control 0: Instant 1-Click Jump to Groups Sidebar */}
              <button
                type="button"
                onClick={jumpToActiveGroupInSidebar}
                style={headerFocusStyle(0)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-extrabold flex items-center space-x-1.5 cursor-pointer transition-colors shrink-0 ${
                  activePane === 'header' && headerIndex === 0
                    ? 'bg-[var(--tv-accent)] text-black border-white font-black'
                    : 'bg-[#0e111a] hover:bg-white/10 border-white/12 text-zinc-200 hover:text-white'
                }`}
                title={t('live.categoryKey')}
              >
                <ChevronLeft className="w-4 h-4 shrink-0" />
                <span>{t('live.categoryKey')}</span>
                {activePane === 'grid' && (
                  <span className="hidden xl:inline px-1.5 py-0.2 rounded bg-white/10 font-mono text-[0.65rem] text-[var(--tv-accent)]">
                    {t('common.back')}
                  </span>
                )}
              </button>

              <h2 className="text-lg sm:text-xl font-black text-white tracking-tight flex items-center space-x-2.5 min-w-0">
                {activeType === 'movie' ? (
                  <TvMoviesIcon className="w-6 h-6 text-[var(--tv-accent)] shrink-0" />
                ) : (
                  <TvSeriesIcon className="w-6 h-6 text-[var(--tv-accent)] shrink-0" />
                )}
                <span className="truncate">{headerTitle}</span>
              </h2>

              <span className="px-3 py-1 rounded-full bg-white/10 text-xs font-mono font-bold text-zinc-200 shrink-0">
                {formatNumber(filteredItems.length)}{' '}
                {filteredItems.length === 1 ? t('vod.titleSingular') : t('vod.titlePlural')}
              </span>
            </div>

            <div className="flex items-center space-x-2 shrink-0">
              {/* Controls 1 & 2: Movies / Series Switcher */}
              <div className="flex items-center p-1 rounded-xl bg-[#0e111a] border border-white/10">
                <button
                  type="button"
                  onClick={() => triggerHeaderControl(1)}
                  style={headerFocusStyle(1)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-extrabold flex items-center space-x-1.5 transition-colors cursor-pointer ${
                    activePane === 'header' && headerIndex === 1
                      ? 'bg-[var(--tv-accent)] text-black font-black'
                      : activeType === 'movie'
                      ? 'bg-[var(--tv-accent-subtle)] text-white border border-[var(--tv-accent-border)]'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <TvMoviesIcon className="w-4 h-4 shrink-0" />
                  <span>{t('vod.movies')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerHeaderControl(2)}
                  style={headerFocusStyle(2)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-extrabold flex items-center space-x-1.5 transition-colors cursor-pointer ${
                    activePane === 'header' && headerIndex === 2
                      ? 'bg-[var(--tv-accent)] text-black font-black'
                      : activeType === 'series'
                      ? 'bg-[var(--tv-accent-subtle)] text-white border border-[var(--tv-accent-border)]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <TvSeriesIcon className="w-4 h-4 shrink-0" />
                  <span>{t('vod.series')}</span>
                </button>
              </div>

              {/* Control 3: Grid / 1-Col List View Toggle */}
              <button
                type="button"
                onClick={() => triggerHeaderControl(3)}
                style={headerFocusStyle(3)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition-colors cursor-pointer ${
                  activePane === 'header' && headerIndex === 3
                    ? 'bg-[var(--tv-accent)] text-black border-white font-black'
                    : 'bg-[#0e111a] hover:bg-white/10 text-zinc-200 border-white/10'
                }`}
                title={viewMode === 'grid' ? t('vod.switchToList') : t('vod.switchToGrid')}
              >
                {viewMode === 'grid' ? (
                  <>
                    <LayoutGrid className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">{t('vod.viewGrid')}</span>
                  </>
                ) : (
                  <>
                    <List className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">{t('vod.viewList')}</span>
                  </>
                )}
              </button>

              {/* Control 4: IMDb Batch Enrich */}
              <button
                type="button"
                onClick={() => triggerHeaderControl(4)}
                disabled={isBulkFetchingImdb || filteredItems.length === 0}
                style={headerFocusStyle(4)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center space-x-1.5 border transition-colors cursor-pointer disabled:opacity-50 ${
                  activePane === 'header' && headerIndex === 4
                    ? 'bg-[var(--tv-accent)] text-black border-white font-black'
                    : isBulkFetchingImdb
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-[#0e111a] hover:bg-white/10 text-zinc-300 hover:text-white border-white/10'
                }`}
                title={t('vod.imdbInfo')}
              >
                {isBulkFetchingImdb ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                    <span className="hidden sm:inline">{t('vod.fetchingImdb')}</span>
                  </>
                ) : (
                  <>
                    <span className="px-1.5 py-0.2 rounded bg-[#f5c518] text-black font-black text-[0.65rem] leading-tight shrink-0">
                      IMDb
                    </span>
                    <span className="hidden lg:inline">{t('vod.imdbInfo')}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 3. Poster Grid / 1-Column List / Honest 10-Foot Empty State */}
          <div ref={gridContainerRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {filteredItems.length === 0 ? (
              <div className="h-full flex items-center justify-center p-6">
                <div className="max-w-md w-full p-8 rounded-3xl bg-[#111522] border border-white/10 text-center space-y-4 shadow-xl">
                  <div className="w-20 h-20 rounded-3xl bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] mx-auto flex items-center justify-center">
                    {activeType === 'movie' ? (
                      <TvMoviesIcon className="w-10 h-10 text-[var(--tv-accent)]" />
                    ) : (
                      <TvSeriesIcon className="w-10 h-10 text-[var(--tv-accent)]" />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="text-xl font-black text-white">{t('vod.noTitlesFound')}</h3>
                    <p className="text-sm text-zinc-400 leading-relaxed">
                      {debouncedSearch
                        ? t('vod.noMatchesFor', { query: debouncedSearch })
                        : currentPool.length === 0
                        ? `${t('settings.sources.headerSubtitle')}`
                        : t('live.noChannelsSubtitle')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                    {onOpenSettingsSources && (
                      <button
                        type="button"
                        onClick={onOpenSettingsSources}
                        style={
                          activePane === 'empty' && emptyBtnIndex === 0
                            ? { boxShadow: '0 0 0 2.5px #ffffff, 0 0 14px var(--tv-accent-glow)' }
                            : undefined
                        }
                        className={`min-h-[3.1rem] px-5 py-2.5 rounded-xl font-black text-sm flex items-center space-x-2 cursor-pointer border transition-colors ${
                          activePane === 'empty' && emptyBtnIndex === 0
                            ? 'bg-[var(--tv-accent)] text-black border-white'
                            : 'bg-[#181d2c] hover:bg-white/10 text-white border-white/15'
                        }`}
                      >
                        <TvPlaylistsIcon className="w-4.5 h-4.5 shrink-0" />
                        <span>{t('settings.navSources')}</span>
                      </button>
                    )}

                    {onBackToHome && (
                      <button
                        type="button"
                        onClick={onBackToHome}
                        style={
                          activePane === 'empty' &&
                          (emptyBtnIndex === 1 || !onOpenSettingsSources)
                            ? { boxShadow: '0 0 0 2.5px #ffffff, 0 0 14px var(--tv-accent-glow)' }
                            : undefined
                        }
                        className={`min-h-[3.1rem] px-5 py-2.5 rounded-xl font-bold text-sm flex items-center space-x-2 cursor-pointer border transition-colors ${
                          activePane === 'empty' &&
                          (emptyBtnIndex === 1 || !onOpenSettingsSources)
                            ? 'bg-[var(--tv-accent)] text-black border-white font-black'
                            : 'bg-white/5 hover:bg-white/10 text-zinc-200 border-white/12'
                        }`}
                      >
                        <span>← {t('common.backToHome')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 h-full flex flex-col gap-3">
                {/* Inline Cinema Stage: live preview of focused item without modal jump */}
                {filteredItems[focusedIndex] && (() => {
                  const stageItem = filteredItems[focusedIndex];
                  const stageImdb = imdbDataMap[stageItem.id];
                  const stageRating = stageImdb?.rating || stageItem.rating;
                  const stagePlot = stageImdb?.plot || stageItem.plot;
                  const stageLocked = isVodLocked(stageItem);
                  const stagePct =
                    stageItem.watchProgressSec && stageItem.duration
                      ? Math.min(100, Math.round((stageItem.watchProgressSec / stageItem.duration) * 100))
                      : 0;
                  return (
                    <div className="shrink-0 rounded-2xl bg-[#0b1220] border border-white/12 px-5 py-3.5 flex items-center justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 text-xs font-bold text-zinc-400">
                          <span className="px-2 py-0.5 rounded bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] uppercase font-black">
                            {stageItem.type === 'series' ? t('vod.badgeSeries') : t('vod.badgeCinema')}
                          </span>
                          {stageItem.year && <span>{stageItem.year}</span>}
                          {(stageItem.group || stageItem.genre) && (
                            <span className="truncate">· {stageItem.group || stageItem.genre}</span>
                          )}
                          {stageRating && stageRating > 0 && (
                            <span className="text-amber-400 font-mono">★ {stageRating.toFixed(1)}</span>
                          )}
                        </div>
                        <div className="text-lg font-black text-white truncate">{stageItem.title}</div>
                        {stagePlot && !stageLocked && (
                          <div className="text-xs text-zinc-400 line-clamp-1">{stagePlot}</div>
                        )}
                        {stagePct > 0 && (
                          <div className="max-w-xs h-1 rounded-full bg-white/10 overflow-hidden mt-1">
                            <div className="h-full bg-[var(--tv-accent)]" style={{ width: `${stagePct}%` }} />
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (stageLocked) {
                            setPendingVodItem(stageItem);
                            setIsPinModalOpen(true);
                          } else {
                            onPlayVod(stageItem);
                          }
                        }}
                        className="shrink-0 px-4 py-2.5 rounded-xl bg-[var(--tv-accent)] text-black font-black text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-black" />
                        <span>{stagePct > 0 ? t('vod.resume') : t('vod.playNow')}</span>
                      </button>
                    </div>
                  );
                })()}

                <div className="flex-1 min-h-0 w-full flex overflow-hidden">
                  {viewMode === 'list' ? (
              <VirtualList
                items={filteredItems}
                itemHeight={listItemHeight}
                viewportHeight={viewportHeight}
                overscan={1}
                maxDomNodes={10}
                getItemKey={(item) => item.id}
                focusedIndex={activePane === 'grid' ? focusedIndex : -1}
                renderItem={(item, idx) => {
                  const isFocused = activePane === 'grid' && focusedIndex === idx;
                  const inWatchlist = watchlistSet.has(item.id) || Boolean(item.inWatchlist);
                  const locked = isVodLocked(item);
                  const imdb = imdbDataMap[item.id];
                  const posterUrl = imdb?.poster || item.poster;
                  const ratingVal = imdb?.rating || item.rating;
                  const groupLabel = item.group || item.genre;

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
                          ? { boxShadow: '0 0 0 2.5px #ffffff, 0 0 16px var(--tv-accent-glow)' }
                          : undefined
                      }
                      className={`h-full px-4 py-2.5 rounded-2xl border flex items-center justify-between gap-4 cursor-pointer transition-colors duration-75 ${
                        isFocused
                          ? 'bg-[#182034] border-[var(--tv-accent)] z-10'
                          : 'bg-[#121622] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center space-x-4 min-w-0 flex-1">
                        <div className="w-12 h-16 rounded-xl bg-[#161b2a] border border-white/10 overflow-hidden relative shrink-0 flex items-center justify-center">
                          {item.type === 'series' ? (
                            <TvSeriesIcon className="w-6 h-6 text-[var(--tv-accent)] opacity-35" />
                          ) : (
                            <TvMoviesIcon className="w-6 h-6 text-[var(--tv-accent)] opacity-35" />
                          )}
                          {posterUrl && <SmoothPosterImg src={posterUrl} />}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center space-x-2 min-w-0">
                            <h4 className="text-base sm:text-lg font-extrabold text-white truncate">
                              {item.title}
                            </h4>
                            {inWatchlist && (
                              <Bookmark className="w-4 h-4 text-amber-400 fill-amber-400 shrink-0" />
                            )}
                          </div>
                          <div className="flex items-center space-x-2 text-xs sm:text-sm text-zinc-400 mt-0.5 truncate">
                            {item.year && <span className="font-mono shrink-0">{item.year}</span>}
                            {item.year && groupLabel && <span>·</span>}
                            {groupLabel && <span className="truncate">{groupLabel}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center space-x-3 shrink-0">
                        {locked ? (
                          <span className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold text-xs flex items-center space-x-1">
                            <Lock className="w-3.5 h-3.5" />
                            <span>{t('common.locked')}</span>
                          </span>
                        ) : ratingVal !== undefined && ratingVal > 0 ? (
                          <span className="px-2.5 py-1 rounded-lg bg-black/70 border border-white/10 text-amber-400 font-mono font-bold text-xs flex items-center space-x-1">
                            <Star className="w-3.5 h-3.5 fill-amber-400" />
                            <span>{ratingVal.toFixed(1)}</span>
                          </span>
                        ) : null}

                        <span
                          className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                            isFocused
                              ? 'bg-[var(--tv-accent)] text-black'
                              : 'bg-white/[0.07] text-zinc-300'
                          }`}
                        >
                          <Play className="w-4 h-4 fill-current" />
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
            ) : (
              <VirtualGrid
                items={filteredItems}
                columns={gridColumns}
                rowHeight={computedRowHeight}
                viewportHeight={viewportHeight}
                overscanRows={0}
                focusedIndex={activePane === 'grid' ? focusedIndex : -1}
                getItemKey={(item) => item.id}
                renderItem={(item, idx, isFocused) => {
                  const inWatchlist = watchlistSet.has(item.id) || Boolean(item.inWatchlist);
                  const locked = isVodLocked(item);
                  const imdb = imdbDataMap[item.id];
                  const posterUrl = imdb?.poster || item.poster;
                  const ratingVal = imdb?.rating || item.rating;
                  const subtitleMeta = [item.year, item.group || item.genre]
                    .filter(Boolean)
                    .join(' · ');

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
                          ? { boxShadow: '0 0 0 2.5px var(--tv-accent), 0 0 18px var(--tv-accent-glow)' }
                          : undefined
                      }
                      className={`group relative rounded-2xl overflow-hidden cursor-pointer flex flex-col border transition-colors duration-75 h-full ${
                        isFocused
                          ? 'border-white shadow-xl bg-[#182034] z-10'
                          : 'border-white/10 hover:border-white/25 bg-[#121622]'
                      }`}
                    >
                      {/* 2:3 Vertical Poster Area with Smooth Fade-In over Calm Squircle Placeholder */}
                      <div className="flex-1 min-h-0 w-full bg-[#131826] relative overflow-hidden">
                        <div className="absolute inset-0 flex flex-col items-center justify-center p-3 text-center z-0">
                          {item.type === 'series' ? (
                            <TvSeriesIcon className="w-10 h-10 mb-2 text-[var(--tv-accent)] opacity-30" />
                          ) : (
                            <TvMoviesIcon className="w-10 h-10 mb-2 text-[var(--tv-accent)] opacity-30" />
                          )}
                          <span className="text-xs font-bold text-zinc-300 line-clamp-2 px-1">
                            {item.title}
                          </span>
                        </div>

                        {posterUrl && <SmoothPosterImg src={posterUrl} />}

                        {locked ? (
                          <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-lg bg-red-600 text-white font-bold text-xs flex items-center space-x-1 shadow-md z-20">
                            <Lock className="w-3.5 h-3.5" />
                            <span>{t('common.locked')}</span>
                          </div>
                        ) : ratingVal !== undefined && ratingVal > 0 ? (
                          <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-lg bg-black/85 flex items-center space-x-1 text-xs font-bold border border-white/10 shadow-md z-20">
                            <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                            <span className="text-amber-400 font-mono font-extrabold">
                              {ratingVal.toFixed(1)}
                            </span>
                          </div>
                        ) : null}

                        {inWatchlist && !locked && (
                          <div className="absolute top-2.5 left-2.5 p-1.5 rounded-lg bg-amber-500 text-black shadow-md z-20">
                            <Bookmark className="w-3.5 h-3.5 fill-black" />
                          </div>
                        )}
                      </div>

                      {/* Clean Bottom Title Footer Bar */}
                      <div className="px-3.5 py-2.5 shrink-0 bg-[#121622] border-t border-white/5 min-h-0 flex flex-col justify-center">
                        <h4 className="text-sm sm:text-base font-extrabold text-white group-hover:text-[var(--tv-accent)] transition-colors truncate min-w-0">
                          {item.title}
                        </h4>
                        {subtitleMeta && (
                          <div className="text-xs text-zinc-400 mt-0.5 truncate min-w-0">
                            {subtitleMeta}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }}
              />
                  )}
                </div>
              </div>
            )}
          </div>
        </main>

        {/* 4. Unified Cinema Showcase Modal (Shared by Movies & Series) */}
        {selectedVod && (
          <VodDetailModal
            item={selectedVod}
            playlists={playlists}
            inWatchlist={watchlistSet.has(selectedVod.id) || Boolean(selectedVod.inWatchlist)}
            cachedImdb={imdbDataMap[selectedVod.id]}
            onSaveImdb={handleSaveImdb}
            onUpdateVodItem={(updated) => {
              setSelectedVod(updated);
              onUpdateVodItem?.(updated);
            }}
            onToggleWatchlist={toggleWatchlist}
            onPlay={onPlayVod}
            onClose={() => {
              setSelectedVod(null);
              globalRemote.clearVisualFocus();
            }}
          />
        )}

        {/* 5. Parental PIN Entry Security Modal */}
        <PinEntryModal
          isOpen={isPinModalOpen}
          onClose={() => {
            setIsPinModalOpen(false);
            setPendingVodItem(null);
            setPendingGroupLock(null);
          }}
          onSuccess={() => {
            if (pendingGroupLock) {
              setUnlockedGroups((prev) => new Set([...prev, pendingGroupLock]));
              setSelectedCollection('GROUP');
              setSelectedGroup(pendingGroupLock);
              setFocusedIndex(0);
              setActivePane('grid');
            } else if (pendingVodItem) {
              setUnlockedVodIds((prev) => new Set([...prev, pendingVodItem.id]));
              setSelectedVod(pendingVodItem);
            }
            setIsPinModalOpen(false);
            setPendingVodItem(null);
            setPendingGroupLock(null);
          }}
          correctPin={settings?.parentalPin || '0000'}
          targetName={
            pendingGroupLock
              ? pendingGroupLock
              : pendingVodItem
              ? `${pendingVodItem.title} (${pendingVodItem.group || pendingVodItem.genre || t('vod.onDemand')})`
              : t('vod.protectedVod')
          }
          description={t('pin.defaultDescription')}
        />
      </div>
    );
  }
);
