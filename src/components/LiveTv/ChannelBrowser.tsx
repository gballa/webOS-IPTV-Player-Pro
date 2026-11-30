import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Channel, Program, AppSettings, PlaylistSource } from '../../types/iptv';
import { DnsService } from '../../services/DnsService';
import { JsonPortalService } from '../../services/JsonPortalService';
import { VirtualList } from '../Common/VirtualList';
import {
  Heart,
  Clock,
  Radio,
  Volume2,
  VolumeX,
  Maximize2,
  Layers,
  Sparkles,
  Lock,
  Globe,
  Music,
  Compass,
  Activity,
  Gauge,
  X,
  LayoutGrid,
  ChevronRight,
} from 'lucide-react';
import {
  TvLiveIcon,
  TvMoviesIcon,
  TvFavoritesIcon,
  TvSearchIcon,
} from '../Common/TvAppIcons';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { NumberOverlay } from '../Player/NumberOverlay';
import { PinEntryModal } from '../Common/PinEntryModal';
import { ChannelLogo } from '../Common/ChannelLogo';
import { useTranslation } from '../../i18n';

export interface ChannelBrowserProps {
  channels: Channel[];
  playlists?: PlaylistSource[];
  programs: Program[];
  favoriteIds: string[];
  recentIds: string[];
  currentChannel: Channel;
  showLivePreview: boolean;
  settings?: AppSettings;
  onSelectChannel: (channel: Channel, goFullscreen?: boolean, bypassParental?: boolean) => void;
  onToggleFavorite: (channelId: string) => void;
  onOpenFullscreen: () => void;
  onBackToHome?: () => void;
}

export function getChannelTechSpecs(ch: Channel) {
  let codec = ch.codec;
  let bitrateKbps = ch.bitrateKbps;
  let fps = ch.fps || (ch.resolution === '4K' ? 60 : 50);
  let audioCodec = ch.audioCodec;

  if (!codec) {
    if (ch.resolution === '4K') {
      codec = 'HEVC / H.265';
    } else if (ch.resolution === '720p') {
      codec = 'H.264 / AVC';
    } else {
      codec = 'H.264 / AVC';
    }
  }

  if (!bitrateKbps) {
    if (ch.resolution === '4K') {
      bitrateKbps = ch.hdr ? 18500 : 15000;
    } else if (ch.resolution === '720p') {
      bitrateKbps = 3600;
    } else {
      bitrateKbps = 6400;
    }
  }

  if (!audioCodec) {
    if (ch.resolution === '4K') {
      audioCodec = 'E-AC3 Atmos';
    } else {
      audioCodec = 'AAC 5.1';
    }
  }

  const bitrateMbps = (bitrateKbps / 1000).toFixed(1);

  return {
    codec,
    audioCodec,
    bitrateKbps,
    bitrateMbps: `${bitrateMbps} Mbps`,
    fps: `${fps}fps`,
    resLabel: ch.resolution === '4K' ? '4K UHD' : ch.resolution || '1080p',
  };
}

export function getCategoryIcon(group: string, isSelected: boolean) {
  if (group === 'FAVORITES') {
    return (
      <TvFavoritesIcon
        className={`w-5 h-5 shrink-0 ${isSelected ? 'text-white' : 'text-rose-500'
          }`}
      />
    );
  }
  if (group === 'RECENTS') {
    return <Clock className="w-5 h-5 shrink-0 text-cyan-300" />;
  }
  if (group === 'ALL') {
    return <TvLiveIcon className="w-5 h-5 shrink-0 text-amber-400" />;
  }
  if (group === 'SEARCH') {
    return <TvSearchIcon className="w-5 h-5 shrink-0 text-purple-400" />;
  }

  const lower = group.toLowerCase();
  if (lower.includes('news') || lower.includes('info') || lower.includes('cnn') || lower.includes('bbc')) {
    return <Globe className="w-5 h-5 shrink-0 text-sky-400" />;
  }
  if (lower.includes('sport') || lower.includes('racing') || lower.includes('football') || lower.includes('soccer')) {
    return <Activity className="w-5 h-5 shrink-0 text-emerald-400" />;
  }
  if (lower.includes('kid') || lower.includes('child') || lower.includes('cartoon') || lower.includes('anim') || lower.includes('family')) {
    return <Sparkles className="w-5 h-5 shrink-0 text-amber-300" />;
  }
  if (lower.includes('movie') || lower.includes('cinema') || lower.includes('film') || lower.includes('vod') || lower.includes('series')) {
    return <TvMoviesIcon className="w-5 h-5 shrink-0 text-rose-400" />;
  }
  if (lower.includes('sci') || lower.includes('nat') || lower.includes('geo') || lower.includes('docu') || lower.includes('space')) {
    return <Compass className="w-5 h-5 shrink-0 text-teal-300" />;
  }
  if (lower.includes('music') || lower.includes('radio') || lower.includes('song')) {
    return <Music className="w-5 h-5 shrink-0 text-fuchsia-400" />;
  }
  if (lower.includes('4k') || lower.includes('uhd') || lower.includes('hdr')) {
    return <Gauge className="w-5 h-5 shrink-0 text-purple-400" />;
  }

  return <Layers className="w-5 h-5 shrink-0 text-zinc-400" />;
}

type LiveTvPane = 'categories' | 'channels' | 'epg';
type ChannelSortMode = 'num' | 'name' | 'quality';

interface ChannelBrowserSessionState {
  selectedGroup: string;
  sortBy: ChannelSortMode;
  searchQuery: string;
  isSearchOpen: boolean;
  unlockedCategories: string[];
}

let savedChannelBrowserState: ChannelBrowserSessionState = {
  selectedGroup: 'ALL',
  sortBy: 'num',
  searchQuery: '',
  isSearchOpen: false,
  unlockedCategories: [],
};

function checkCategoryLocked(
  groupName: string | undefined,
  settings: AppSettings | undefined,
  unlocked: Set<string>
): boolean {
  if (!settings?.parentalControlActive || !groupName) return false;
  if (unlocked.has(groupName)) return false;
  const lockedList = Array.isArray(settings?.lockedCategories) ? settings.lockedCategories : [];
  const target = groupName.toLowerCase();
  return lockedList.some((k) => typeof k === 'string' && target.includes(k.toLowerCase()));
}

function filterAndSortChannelList(params: {
  channels: Channel[];
  selectedGroup: string;
  favSet: Set<string>;
  query: string;
  sortBy: ChannelSortMode;
  settings?: AppSettings;
  unlocked: Set<string>;
}): Channel[] {
  const { channels, selectedGroup, favSet, query, sortBy, settings, unlocked } = params;
  const q = query.trim().toLowerCase();
  const hasSearch = q.length > 0;
  const hideLocked = Boolean(settings?.parentalControlActive && settings?.hideLockedContent);

  const list = channels.filter((ch) => {
    if (hideLocked && checkCategoryLocked(ch.group, settings, unlocked)) {
      return false;
    }

    if (selectedGroup === 'FAVORITES') {
      if (!favSet.has(ch.id)) return false;
    } else if (selectedGroup === 'SEARCH') {
      // Show search results in SEARCH mode
    } else if (selectedGroup !== 'ALL') {
      if (ch.group !== selectedGroup) return false;
    }

    if (hasSearch) {
      return (
        ch.name.toLowerCase().includes(q) ||
        ch.num.toString().includes(q) ||
        ch.group.toLowerCase().includes(q)
      );
    }
    return true;
  });

  if (sortBy === 'name') {
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }
  if (sortBy === 'quality') {
    return [...list].sort((a, b) => {
      const scoreA = (a.resolution === '4K' ? 2 : 1) + (a.hdr && a.hdr !== 'SDR' ? 1 : 0);
      const scoreB = (b.resolution === '4K' ? 2 : 1) + (b.hdr && b.hdr !== 'SDR' ? 1 : 0);
      return scoreB - scoreA;
    });
  }
  return [...list].sort((a, b) => a.num - b.num);
}

export const ChannelBrowser: React.FC<ChannelBrowserProps> = ({
  channels,
  playlists,
  programs,
  favoriteIds,
  recentIds,
  currentChannel,
  showLivePreview,
  settings,
  onSelectChannel,
  onToggleFavorite,
  onOpenFullscreen,
  onBackToHome,
}) => {
  const { t, formatTime, formatNumber } = useTranslation();

  // Compute restored session state & exact index of `currentChannel` synchronously on mount
  const initialHydrated = useMemo(() => {
    const initialUnlocked = new Set<string>(savedChannelBrowserState.unlockedCategories);
    const initialFavSet = new Set<string>(favoriteIds);
    const savedSort = savedChannelBrowserState.sortBy;

    const candidateWithSavedFilter = filterAndSortChannelList({
      channels,
      selectedGroup: savedChannelBrowserState.selectedGroup,
      favSet: initialFavSet,
      query: savedChannelBrowserState.searchQuery,
      sortBy: savedSort,
      settings,
      unlocked: initialUnlocked,
    });

    const idxInSaved = currentChannel
      ? candidateWithSavedFilter.findIndex((c) => c.id === currentChannel.id)
      : -1;

    if (idxInSaved >= 0) {
      return {
        selectedGroup: savedChannelBrowserState.selectedGroup,
        sortBy: savedSort,
        searchQuery: savedChannelBrowserState.searchQuery,
        isSearchOpen: savedChannelBrowserState.isSearchOpen,
        focusedIndex: idxInSaved,
        unlocked: initialUnlocked,
      };
    }

    const allFiltered = filterAndSortChannelList({
      channels,
      selectedGroup: 'ALL',
      favSet: initialFavSet,
      query: '',
      sortBy: savedSort,
      settings,
      unlocked: initialUnlocked,
    });
    const idxInAll = currentChannel
      ? allFiltered.findIndex((c) => c.id === currentChannel.id)
      : -1;

    return {
      selectedGroup: 'ALL',
      sortBy: savedSort,
      searchQuery: '',
      isSearchOpen: false,
      focusedIndex: idxInAll >= 0 ? idxInAll : 0,
      unlocked: initialUnlocked,
    };
    // Intentionally evaluated once on mount to restore cursor to the clicked/active channel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Navigation State Machine across 3 Columns
  const [activePane, setActivePane] = useState<LiveTvPane>('channels');
  const [selectedGroup, setSelectedGroup] = useState<string>(() => initialHydrated.selectedGroup);
  const [groupIndex, setGroupIndex] = useState<number>(0);
  const [focusedIndex, setFocusedIndex] = useState<number>(() => initialHydrated.focusedIndex);
  const [epgIndex, setEpgIndex] = useState(0);

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState<string>(() => initialHydrated.searchQuery);
  const [debouncedSearch, setDebouncedSearch] = useState<string>(() => initialHydrated.searchQuery);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(() => initialHydrated.isSearchOpen);
  const [sortBy, setSortBy] = useState<ChannelSortMode>(() => initialHydrated.sortBy);
  const [sortToast, setSortToast] = useState<string | null>(null);
  const sortToastTimerRef = useRef<any>(null);

  // Live Preview & Media State
  const [previewMuted, setPreviewMuted] = useState(true);
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window !== 'undefined' ? Math.max(480, window.innerHeight - 150) : 680
  );
  const [rootFs, setRootFs] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return isNaN(fs) || fs <= 0 ? 25.34 : fs;
    }
    return 25.34;
  });
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const categoryItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const epgItemRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Clear stale DOM button focus rings when Live TV mounts so our 3-pane cursor owns focus
  useEffect(() => {
    globalRemote.clearVisualFocus();
  }, []);

  // Keep focused items scrolled into view instantaneously in Categories and EPG panes
  useEffect(() => {
    if (activePane === 'categories') {
      categoryItemRefs.current[groupIndex]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    } else if (activePane === 'epg') {
      epgItemRefs.current[epgIndex]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  }, [activePane, groupIndex, epgIndex]);

  // Remote Number Dialing State
  const [dialBuffer, setDialBuffer] = useState('');
  const dialTimeoutRef = useRef<any>(null);

  // Parental Security Lock State
  const [unlockedCategories, setUnlockedCategories] = useState<Set<string>>(
    () => initialHydrated.unlocked
  );
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pendingLockTarget, setPendingLockTarget] = useState<string | null>(null);

  // Persist browsing session so returning from VideoPlayer restores exact category, sort & unlocked state
  useEffect(() => {
    savedChannelBrowserState = {
      selectedGroup,
      sortBy,
      searchQuery,
      isSearchOpen,
      unlockedCategories: Array.from(unlockedCategories),
    };
  }, [selectedGroup, sortBy, searchQuery, isSearchOpen, unlockedCategories]);

  // Check if a category is protected by Parental Controls
  const isCategoryLocked = useCallback(
    (groupName?: string) => checkCategoryLocked(groupName, settings, unlockedCategories),
    [settings, unlockedCategories]
  );

  // Cleanup remote dial & sort toast timers on unmount
  useEffect(() => {
    return () => {
      if (dialTimeoutRef.current) {
        clearTimeout(dialTimeoutRef.current);
      }
      if (sortToastTimerRef.current) {
        clearTimeout(sortToastTimerRef.current);
      }
    };
  }, []);

  // Centralized parental-guarded fullscreen channel tune helper
  const tuneChannel = useCallback(
    (ch: Channel) => {
      if (isCategoryLocked(ch.group)) {
        setPendingLockTarget(ch.group);
        setIsPinModalOpen(true);
      } else {
        onSelectChannel(ch, true, unlockedCategories.has(ch.group));
      }
    },
    [isCategoryLocked, onSelectChannel, unlockedCategories]
  );

  // Dynamic responsive viewport height and root font size sync for strict virtualization
  useEffect(() => {
    const handleResize = () => {
      setViewportHeight(Math.max(480, window.innerHeight - 150));
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (!isNaN(fs) && fs > 0) {
        setRootFs(fs);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Debounce search input for 10,000+ channel catalogs (skip when unchanged so mount never resets focusedIndex!)
  useEffect(() => {
    if (searchQuery === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setFocusedIndex(0);
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery, debouncedSearch]);

  // Fast O(1) lookup sets
  const favSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  // Extract categories and precompute counts
  const { categoryList, categoryCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    counts.set('ALL', channels.length);
    counts.set('FAVORITES', favoriteIds.length);
    counts.set('SEARCH', 0);

    for (let i = 0; i < channels.length; i++) {
      const g = (channels[i].group || 'General').trim() || 'General';
      counts.set(g, (counts.get(g) || 0) + 1);
    }

    const uniqueGroups = Array.from(counts.keys())
      .filter((k) => k !== 'ALL' && k !== 'FAVORITES' && k !== 'SEARCH')
      .filter((k) => {
        if (settings?.parentalControlActive && settings?.hideLockedContent) {
          return !isCategoryLocked(k);
        }
        return true;
      });

    return {
      categoryList: ['ALL', 'FAVORITES', 'SEARCH', ...uniqueGroups],
      categoryCounts: counts,
    };
  }, [channels, favoriteIds.length, settings?.parentalControlActive, settings?.hideLockedContent, isCategoryLocked]);

  // Keep selectedGroup valid and keep groupIndex aligned when restoring category on mount
  useEffect(() => {
    const activeIdx = categoryList.indexOf(selectedGroup);
    if (activeIdx === -1) {
      setSelectedGroup('ALL');
      setGroupIndex(0);
      setFocusedIndex(0);
    } else {
      setGroupIndex(activeIdx);
      categoryItemRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  }, [categoryList, selectedGroup]);

  // Filtered & sorted channel list
  const filteredChannels = useMemo(
    () =>
      filterAndSortChannelList({
        channels,
        selectedGroup,
        favSet,
        query: debouncedSearch,
        sortBy,
        settings,
        unlocked: unlockedCategories,
      }),
    [channels, selectedGroup, favSet, debouncedSearch, sortBy, settings, unlockedCategories]
  );

  const focusedChannel = filteredChannels[focusedIndex] || channels[0] || currentChannel;

  // 300ms Debounced Preview Video Player Update (routes through DnsService proxy when headers/wrappers exist)
  useEffect(() => {
    if (!showLivePreview || !focusedChannel) return;

    if (isCategoryLocked(focusedChannel.group)) {
      if (previewVideoRef.current) {
        previewVideoRef.current.removeAttribute('src');
        previewVideoRef.current.load();
      }
      return;
    }

    const offlinePatterns = settings?.proxyTransport?.offlinePlaceholderPatterns || [
      'SINJALIMUNGON.ts',
      'offline.ts',
    ];
    const lowerPreviewUrl = (focusedChannel.streamUrl || '').toLowerCase();
    if (offlinePatterns.some((p) => p && lowerPreviewUrl.includes(p.toLowerCase()))) {
      if (previewVideoRef.current) {
        previewVideoRef.current.removeAttribute('src');
        previewVideoRef.current.load();
      }
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      if (!previewVideoRef.current || !focusedChannel.streamUrl) return;
      const effectiveHeaders = JsonPortalService.resolveEffectiveChannelHeaders(
        focusedChannel,
        playlists
      );
      let targetUrl = focusedChannel.streamUrl;
      try {
        targetUrl = await DnsService.resolveStreamUrl(focusedChannel.streamUrl, effectiveHeaders);
      } catch {
        targetUrl = focusedChannel.streamUrl;
      }
      if (!cancelled && previewVideoRef.current) {
        previewVideoRef.current.src = targetUrl;
        previewVideoRef.current.play().catch(() => { });
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    focusedChannel?.id,
    focusedChannel?.streamUrl,
    focusedChannel?.group,
    playlists,
    settings?.proxyTransport,
    showLivePreview,
    isCategoryLocked,
  ]);

  // EPG Program Schedule for focusedChannel (Today)
  const daySchedule = useMemo(() => {
    if (!focusedChannel) return [];

    const now = new Date();
    const targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfDay = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 0, 0, 0).getTime();
    const endOfDay = startOfDay + 86400000;

    const matching = programs
      .filter((p) => p.channelId === focusedChannel.id && p.end > startOfDay && p.start < endOfDay)
      .sort((a, b) => a.start - b.start);

    if (matching.length > 0) {
      return matching.map((p) => {
        const isLive = p.start <= Date.now() && p.end > Date.now();
        const startStr = formatTime(p.start, { hour: '2-digit', minute: '2-digit' });
        const endStr = formatTime(p.end, { hour: '2-digit', minute: '2-digit' });
        return {
          id: p.id,
          title: p.title,
          description: p.description,
          startStr,
          endStr,
          isLive,
        };
      });
    }

    // Deterministic synthetic fallback slots matching Smarters screenshot layout
    const slots = [
      { startH: 6, startM: 0, endH: 8, endM: 30, title: t('live.synNewsTitle'), desc: t('live.synNewsDesc') },
      { startH: 8, startM: 30, endH: 11, endM: 0, title: t('live.synBroadcastTitle'), desc: t('live.synBroadcastDesc') },
      { startH: 11, startM: 0, endH: 13, endM: 30, title: t('live.synSportsTitle'), desc: t('live.synSportsDesc') },
      { startH: 13, startM: 30, endH: 16, endM: 0, title: t('live.synBroadcastTitle'), desc: t('live.synBroadcastDesc') },
      { startH: 16, startM: 0, endH: 18, endM: 30, title: t('live.synDocsTitle'), desc: t('live.synDocsDesc') },
      { startH: 18, startM: 30, endH: 20, endM: 30, title: t('live.synNewsTitle'), desc: t('live.synNewsDesc') },
      { startH: 20, startM: 30, endH: 22, endM: 45, title: t('live.synCinemaTitle'), desc: t('live.synCinemaDesc') },
      { startH: 22, startM: 45, endH: 24, endM: 0, title: t('live.synUpNext'), desc: t('live.synUpNextDesc') },
    ];

    const nowTime = Date.now();
    return slots.map((slot, sIdx) => {
      const slotStart = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), slot.startH, slot.startM).getTime();
      const slotEnd = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), slot.endH, slot.endM).getTime();
      const isLive = slotStart <= nowTime && slotEnd > nowTime;
      const pad = (n: number) => n.toString().padStart(2, '0');
      return {
        id: `synth-${focusedChannel.id}-0-${sIdx}`,
        title: `${focusedChannel.name}: ${slot.title}`,
        description: slot.desc,
        startStr: `${pad(slot.startH)}:${pad(slot.startM)}`,
        endStr: `${pad(slot.endH === 24 ? 0 : slot.endH)}:${pad(slot.endM)}`,
        isLive,
      };
    });
  }, [focusedChannel, programs, t, formatTime]);

  // Channel Technical Stream Specifications
  const focusedTech = useMemo(() => {
    if (!focusedChannel) return null;
    return getChannelTechSpecs(focusedChannel);
  }, [focusedChannel]);

  // Remote Number Dialing handler
  const handleNumberInput = useCallback(
    (digit: number) => {
      setDialBuffer((prev) => {
        const updated = prev + digit.toString();
        clearTimeout(dialTimeoutRef.current);

        const targetNum = parseInt(updated, 10);
        const exactIdx = filteredChannels.findIndex((c) => c.num === targetNum);
        if (exactIdx !== -1) {
          setFocusedIndex(exactIdx);
        } else {
          const prefixIdx = filteredChannels.findIndex((c) => c.num.toString().startsWith(updated));
          if (prefixIdx !== -1) {
            setFocusedIndex(prefixIdx);
          }
        }

        dialTimeoutRef.current = setTimeout(() => {
          const num = parseInt(updated, 10);
          const finalMatch =
            filteredChannels.find((c) => c.num === num) || channels.find((c) => c.num === num);
          if (finalMatch) {
            tuneChannel(finalMatch);
          }
          setDialBuffer('');
        }, 1500);

        return updated;
      });
    },
    [filteredChannels, channels, tuneChannel]
  );

  // Cycle Sort Handler (retains focus on the currently highlighted channel across sort changes)
  const triggerSortCycle = useCallback(() => {
    const activeId = navStateRef.current.focusedChannel?.id;
    setSortBy((prev) => {
      const next = prev === 'num' ? 'name' : prev === 'name' ? 'quality' : 'num';
      const label = next === 'num' ? t('live.sortChannelNum') : next === 'name' ? t('live.sortNameAsc') : t('live.sortUhd4k');
      setSortToast(t('live.sortedBy', { mode: label }));
      clearTimeout(sortToastTimerRef.current);
      sortToastTimerRef.current = setTimeout(() => setSortToast(null), 1800);
      if (activeId) {
        const reordered = filterAndSortChannelList({
          channels: navStateRef.current.channels,
          selectedGroup: navStateRef.current.selectedGroup,
          favSet,
          query: debouncedSearch,
          sortBy: next,
          settings,
          unlocked: unlockedCategories,
        });
        const newIdx = reordered.findIndex((c) => c.id === activeId);
        if (newIdx >= 0) {
          setFocusedIndex(newIdx);
        }
      }
      return next;
    });
  }, [t, favSet, debouncedSearch, settings, unlockedCategories]);

  // Keep indices safely clamped whenever filtered datasets change
  useEffect(() => {
    setGroupIndex((prev) => Math.min(prev, Math.max(0, categoryList.length - 1)));
  }, [categoryList.length]);

  useEffect(() => {
    setFocusedIndex((prev) => Math.min(prev, Math.max(0, filteredChannels.length - 1)));
  }, [filteredChannels.length]);

  useEffect(() => {
    setEpgIndex((prev) => Math.min(prev, Math.max(0, daySchedule.length - 1)));
  }, [daySchedule.length]);

  // Live snapshot ref eliminates per-keypress unsubscribe/resubscribe listener churn
  const navStateRef = useRef({
    activePane,
    selectedGroup,
    groupIndex,
    focusedIndex,
    epgIndex,
    categoryList,
    filteredChannels,
    dayScheduleLen: daySchedule.length,
    focusedChannel,
    isCategoryLocked,
    tuneChannel,
    isPinModalOpen,
    isSearchOpen,
    searchQuery,
    dialBuffer,
    handleNumberInput,
    triggerSortCycle,
    onToggleFavorite,
    onBackToHome,
    channels,
  });
  navStateRef.current = {
    activePane,
    selectedGroup,
    groupIndex,
    focusedIndex,
    epgIndex,
    categoryList,
    filteredChannels,
    dayScheduleLen: daySchedule.length,
    focusedChannel,
    isCategoryLocked,
    tuneChannel,
    isPinModalOpen,
    isSearchOpen,
    searchQuery,
    dialBuffer,
    handleNumberInput,
    triggerSortCycle,
    onToggleFavorite,
    onBackToHome,
    channels,
  };

  // 4-Column Spatial Navigation Remote Key Listener (mounts once for zero-latency key handling)
  useEffect(() => {
    const enterSelectedCategory = (cat: string, moveToChannels: boolean) => {
      const s = navStateRef.current;
      if (cat === 'SEARCH') {
        setIsSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }
      if (s.isCategoryLocked(cat)) {
        setPendingLockTarget(cat);
        setIsPinModalOpen(true);
        return;
      }
      if (s.selectedGroup !== cat) {
        setSelectedGroup(cat);
        setFocusedIndex(0);
      }
      if (moveToChannels) {
        setActivePane('channels');
      }
    };

    const handleRemoteEvent = (event: RemoteEvent) => {
      const s = navStateRef.current;
      const hasExternalModal =
        s.isPinModalOpen ||
        !!document.querySelector('[role="dialog"], [data-tv-modal="true"], .tv-modal-container');

      if (hasExternalModal) {
        if (s.isPinModalOpen && event.action === 'BACK') {
          setIsPinModalOpen(false);
          setPendingLockTarget(null);
          event.stopDefaultNavigation?.();
          event.originalEvent?.stopPropagation?.();
        }
        return;
      }

      // Let inline search input handle horizontal caret keys naturally
      if (document.activeElement === searchInputRef.current) {
        if (event.action === 'DOWN' || event.action === 'ENTER') {
          searchInputRef.current?.blur();
          setActivePane('channels');
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
        } else if (event.action === 'LEFT' || event.action === 'RIGHT' || event.action === 'UP') {
          event.stopDefaultNavigation?.();
        } else if (event.action === 'BACK') {
          searchInputRef.current?.blur();
          setIsSearchOpen(false);
          setSearchQuery('');
          setActivePane('categories');
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          event.originalEvent?.stopPropagation?.();
        }
        return;
      }

      switch (event.action) {
        case 'NUMBER':
          if (event.numberKey !== undefined && event.numberKey >= 0 && event.numberKey <= 9) {
            s.handleNumberInput(event.numberKey);
          }
          break;

        case 'LEFT':
          globalRemote.clearVisualFocus();
          if (s.activePane === 'epg') {
            setActivePane('channels');
          } else if (s.activePane === 'channels') {
            const activeCatIdx = s.categoryList.indexOf(s.selectedGroup);
            if (activeCatIdx >= 0) {
              setGroupIndex(activeCatIdx);
            }
            setActivePane('categories');
          }
          event.stopDefaultNavigation?.();
          break;

        case 'RIGHT': {
          globalRemote.clearVisualFocus();
          if (s.activePane === 'categories') {
            const targetCat = s.categoryList[s.groupIndex];
            if (targetCat) {
              enterSelectedCategory(targetCat, true);
            } else {
              setActivePane('channels');
            }
          } else if (s.activePane === 'channels') {
            setActivePane('epg');
          }
          event.stopDefaultNavigation?.();
          break;
        }

        case 'UP':
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          if (s.activePane === 'categories') {
            setGroupIndex((prev) => Math.max(0, prev - 1));
          } else if (s.activePane === 'channels') {
            setFocusedIndex((prev) => Math.max(0, prev - 1));
          } else if (s.activePane === 'epg') {
            setEpgIndex((prev) => Math.max(0, prev - 1));
          }
          break;

        case 'DOWN':
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          if (s.activePane === 'categories') {
            setGroupIndex((prev) => Math.min(Math.max(0, s.categoryList.length - 1), prev + 1));
          } else if (s.activePane === 'channels') {
            setFocusedIndex((prev) => Math.min(Math.max(0, s.filteredChannels.length - 1), prev + 1));
          } else if (s.activePane === 'epg') {
            setEpgIndex((prev) => Math.min(Math.max(0, s.dayScheduleLen - 1), prev + 1));
          }
          break;

        case 'CH_UP':
          globalRemote.clearVisualFocus();
          setActivePane('channels');
          setFocusedIndex((prev) => Math.max(0, prev - 50));
          event.stopDefaultNavigation?.();
          break;

        case 'CH_DOWN':
          globalRemote.clearVisualFocus();
          setActivePane('channels');
          setFocusedIndex((prev) => Math.min(Math.max(0, s.filteredChannels.length - 1), prev + 50));
          event.stopDefaultNavigation?.();
          break;

        case 'ENTER':
          event.stopDefaultNavigation?.();
          globalRemote.clearVisualFocus();
          if (s.dialBuffer) {
            clearTimeout(dialTimeoutRef.current);
            const num = parseInt(s.dialBuffer, 10);
            const target =
              s.filteredChannels.find((c) => c.num === num) ||
              s.channels.find((c) => c.num === num) ||
              s.filteredChannels[s.focusedIndex];
            if (target) {
              s.tuneChannel(target);
            }
            setDialBuffer('');
            return;
          }

          if (s.activePane === 'categories') {
            const targetCat = s.categoryList[s.groupIndex];
            if (targetCat) {
              enterSelectedCategory(targetCat, true);
            }
          } else if (s.activePane === 'channels') {
            const ch = s.filteredChannels[s.focusedIndex];
            if (ch) {
              s.tuneChannel(ch);
            }
          } else if (s.activePane === 'epg') {
            if (s.focusedChannel) {
              s.tuneChannel(s.focusedChannel);
            }
          }
          break;

        case 'RED':
          s.triggerSortCycle();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          break;

        case 'GREEN': {
          globalRemote.clearVisualFocus();
          const activeCatIdx = s.categoryList.indexOf(s.selectedGroup);
          if (activeCatIdx >= 0) setGroupIndex(activeCatIdx);
          setActivePane('categories');
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          break;
        }

        case 'YELLOW':
          if (s.focusedChannel) {
            s.onToggleFavorite(s.focusedChannel.id);
          }
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          break;

        case 'BLUE':
          s.onBackToHome?.();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          break;

        case 'BACK':
          if (s.isSearchOpen || s.searchQuery) {
            setIsSearchOpen(false);
            setSearchQuery('');
            setActivePane('categories');
            globalRemote.clearVisualFocus();
            event.stopDefaultNavigation?.();
            event.originalEvent?.stopPropagation?.();
            return;
          }
          break;

        case 'PLAY':
          if (s.focusedChannel) {
            s.tuneChannel(s.focusedChannel);
          }
          event.stopDefaultNavigation?.();
          break;
      }
    };

    const unsubscribe = (globalRemote.subscribe as any)(handleRemoteEvent, true);
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // PageUp / PageDown & 0-9 Keyboard Listeners
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleNumberInput(parseInt(e.key, 10));
        return;
      }

      if (e.key === 'PageUp') {
        e.preventDefault();
        setFocusedIndex((prev) => Math.max(0, prev - 50));
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        setFocusedIndex((prev) => Math.min(filteredChannels.length - 1, prev + 50));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setFocusedIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setFocusedIndex(Math.max(0, filteredChannels.length - 1));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [filteredChannels.length, handleNumberInput]);

  // Rem-synced proportional row height matching enlarged TV living-room scale (~105px at 1080p, 74px at 720p, ~210px at 4K)
  const itemHeight = Math.max(74, Math.min(240, Math.round(rootFs * 4.15)));
  const isCurrentCategoryLocked = focusedChannel ? isCategoryLocked(focusedChannel.group) : false;

  return (
    <div className="flex-1 flex overflow-hidden bg-[#0a0d14] select-none text-white font-sans">
      {/* =========================================================================
          COLUMN 1: Categories Sidebar (22% width, cursor-aware active styling)
          ========================================================================= */}
      <div
        data-tv-pane="categories"
        className={`w-[28%] min-w-[18rem] max-w-[27rem] shrink-0 bg-[#0e111a] flex flex-col overflow-hidden transition-colors border-r ${activePane === 'categories' ? 'border-r-2 border-[var(--tv-accent)]/70' : 'border-white/10'
          }`}
      >
        {/* Top Active Category Header Pill */}
        <div
          className={`px-3.5 py-3 border-b shrink-0 flex items-center justify-between gap-2 transition-colors ${activePane === 'categories'
            ? 'bg-purple-600/20 border-[var(--tv-accent)]/50'
            : 'border-white/10'
            }`}
        >
          <div className="flex items-center space-x-2.5 truncate min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${activePane === 'categories'
                ? 'bg-[var(--tv-accent)] text-black border-white'
                : 'bg-[#181d2a] border-white/10 text-purple-400'
                }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </div>
            <span className="font-extrabold text-sm sm:text-base text-white truncate">
              {selectedGroup === 'ALL'
                ? t('live.allChannels')
                : selectedGroup === 'FAVORITES'
                  ? t('live.favorites')
                  : selectedGroup === 'SEARCH'
                    ? t('common.search')
                    : selectedGroup}
            </span>
          </div>
          <span className="text-xs sm:text-sm px-2.5 py-0.5 rounded-md bg-white/10 text-zinc-200 font-mono font-bold shrink-0">
            {formatNumber(categoryCounts.get(selectedGroup) || filteredChannels.length)}
          </span>
        </div>

        {/* Inline Search Input Bar (Shown when search is open or query is non-empty) */}
        {(isSearchOpen || searchQuery) && (
          <div className="p-2.5 bg-[#121622] border-b border-white/10 shrink-0">
            <div className="relative flex items-center">
              <TvSearchIcon className="w-4 h-4 text-zinc-400 absolute left-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder={t('live.searchChannels')}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setFocusedIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' || e.key === 'Enter') {
                    searchInputRef.current?.blur();
                    setActivePane('channels');
                  }
                }}
                className="w-full bg-[#171b26] border border-white/20 rounded-xl pl-9 pr-8 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-purple-400 font-semibold"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 text-zinc-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Vertical Category Cards Scrollable List */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {categoryList.map((cat, idx) => {
            const isSelected = selectedGroup === cat;
            const isFocused = activePane === 'categories' && groupIndex === idx;
            const locked = isCategoryLocked(cat);
            const count = categoryCounts.get(cat) ?? 0;

            return (
              <button
                key={cat}
                type="button"
                ref={(el) => {
                  categoryItemRefs.current[idx] = el;
                }}
                onClick={() => {
                  globalRemote.clearVisualFocus();
                  if (cat === 'SEARCH') {
                    setGroupIndex(idx);
                    setActivePane('categories');
                    setIsSearchOpen(true);
                    setTimeout(() => searchInputRef.current?.focus(), 50);
                    return;
                  }
                  if (locked) {
                    setGroupIndex(idx);
                    setActivePane('categories');
                    setPendingLockTarget(cat);
                    setIsPinModalOpen(true);
                    return;
                  }
                  setSelectedGroup(cat);
                  setGroupIndex(idx);
                  setFocusedIndex(0);
                  setActivePane('channels');
                }}
                style={{
                  background: isFocused
                    ? isSelected
                      ? 'linear-gradient(90deg, #7c3aed 0%, #ec4899 100%)'
                      : 'var(--tv-accent)'
                    : isSelected
                      ? 'linear-gradient(90deg, #6d28d9 0%, #db2777 100%)'
                      : undefined,
                  boxShadow: isFocused
                    ? '0 0 0 3px #ffffff, 0 0 14px var(--tv-accent-glow)'
                    : undefined,
                }}
                className={`w-full min-h-[3.35rem] px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between transition-colors duration-75 cursor-pointer border relative ${isFocused
                  ? isSelected
                    ? 'border-white text-white font-black z-10'
                    : 'border-white text-black font-black z-10'
                  : isSelected
                    ? 'border-transparent text-white font-black shadow-md'
                    : 'bg-[#171b26] border-white/10 text-zinc-200 hover:border-white/30 hover:text-white'
                  }`}
              >
                <div className="flex items-center space-x-2.5 truncate min-w-0 pr-1.5 flex-1">
                  {isFocused && (
                    <ChevronRight
                      className={`w-4 h-4 shrink-0 ${isSelected ? 'text-white' : 'text-black'}`}
                    />
                  )}
                  {getCategoryIcon(cat, isSelected && !isFocused ? true : isFocused && !isSelected ? false : isSelected)}
                  {locked && (
                    <Lock
                      className={`w-4 h-4 shrink-0 ${isFocused && !isSelected ? 'text-black' : 'text-amber-400'
                        }`}
                    />
                  )}
                  <span className="truncate min-w-0 text-sm sm:text-base font-bold">
                    {cat === 'ALL' ? t('live.allChannels') : cat === 'FAVORITES' ? t('live.favorites') : cat === 'SEARCH' ? t('common.search') : cat}
                  </span>
                </div>
                <div className="flex items-center space-x-1.5 shrink-0">
                  {locked && (
                    <span
                      className={`text-xs px-1.5 py-0.5 rounded font-black ${isFocused && !isSelected
                        ? 'bg-black/20 text-black'
                        : 'bg-amber-500/25 text-amber-300'
                        }`}
                    >
                      PIN
                    </span>
                  )}
                  {cat !== 'SEARCH' && (
                    <span
                      className={`text-xs sm:text-sm px-2 py-0.5 rounded font-mono font-bold ${isFocused && !isSelected
                        ? 'bg-black/20 text-black'
                        : isSelected
                          ? 'bg-black/30 text-white'
                          : 'bg-black/40 text-zinc-300'
                        }`}
                    >
                      {formatNumber(count)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Back to Home Quick Button */}
        {onBackToHome && (
          <div className="p-2.5 border-t border-white/10 shrink-0">
            <button
              type="button"
              onClick={onBackToHome}
              className="w-full py-2.5 px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-bold text-zinc-200 hover:text-white flex items-center justify-between gap-2"
            >
              <span className="truncate">← {t('common.backToHome')}</span>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-black/40 text-purple-300 shrink-0">
                BLUE
              </span>
            </button>
          </div>
        )}
      </div>

      {/* =========================================================================
          COLUMN 2: Numbered Virtualized Channel List (32% width)
          ========================================================================= */}
      <div
        data-tv-pane="channels"
        className={`w-[32%] min-w-[22rem] max-w-[27rem] shrink-0 bg-[#0c0f17] flex flex-col overflow-hidden transition-colors border-r ${activePane === 'channels' ? 'border-r-2 border-amber-400/70' : 'border-white/10'
          }`}
      >
        {/* Header Bar */}
        <div
          className={`px-3.5 py-3 border-b shrink-0 flex items-center justify-between gap-2 transition-colors ${activePane === 'channels'
            ? 'bg-amber-500/15 border-amber-400/50'
            : 'border-white/10'
            }`}
        >
          <div className="flex items-center space-x-2.5 truncate min-w-0">
            {activePane === 'channels' && (
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
            )}
            <span className="font-extrabold text-sm sm:text-base text-white truncate">
              {selectedGroup === 'ALL' ? t('live.allChannels') : selectedGroup === 'FAVORITES' ? t('live.favorites') : selectedGroup === 'SEARCH' ? t('common.search') : selectedGroup}
            </span>
            <span className="text-xs sm:text-sm px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-mono font-bold shrink-0">
              {formatNumber(filteredChannels.length)}
            </span>
          </div>
          {debouncedSearch && (
            <span className="text-xs text-zinc-400 font-mono truncate max-w-[8rem] shrink-0">
              "{debouncedSearch}"
            </span>
          )}
        </div>

        {/* Virtualized Channel List with Strict webOS Containment */}
        <div className="flex-1 overflow-hidden" style={{ contain: 'strict' }}>
          {filteredChannels.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-zinc-500 p-4 text-center">
              <Radio className="w-11 h-11 mb-2 stroke-[1.5]" />
              <p className="text-base font-bold text-zinc-300">{t('live.noChannelsTitle')}</p>
              <p className="text-sm text-zinc-500 mt-1">{t('live.noChannelsSubtitle')}</p>
            </div>
          ) : (
            <VirtualList
              items={filteredChannels}
              itemHeight={itemHeight}
              viewportHeight={viewportHeight}
              overscan={2}
              maxDomNodes={15}
              focusedIndex={focusedIndex}
              getItemKey={(ch) => ch.id}
              renderItem={(ch, idx, isIndexMatch) => {
                const isFav = favSet.has(ch.id);
                const isCurrent = ch.id === currentChannel.id;
                const isLocked = isCategoryLocked(ch.group);
                const isFocused = isIndexMatch && activePane === 'channels';
                const isParked = isIndexMatch && activePane !== 'channels';

                return (
                  <div
                    key={ch.id}
                    style={{ height: `${itemHeight}px` }}
                    className="px-2 py-1 box-border w-full"
                  >
                    <div
                      onClick={() => {
                        globalRemote.clearVisualFocus();
                        setFocusedIndex(idx);
                        setActivePane('channels');
                        tuneChannel(ch);
                      }}
                      style={{
                        background: isFocused
                          ? 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)'
                          : undefined,
                        boxShadow: isFocused
                          ? '0 0 0 2px #ffffff, 0 4px 14px rgba(245, 158, 11, 0.35)'
                          : undefined,
                      }}
                      className={`w-full h-full rounded-xl px-3.5 flex items-center justify-between cursor-pointer border select-none transition-none min-w-0 ${isFocused
                        ? 'border-white text-black font-black shadow-lg'
                        : isParked
                          ? 'bg-amber-500/15 border-2 border-amber-400/75 text-white'
                          : isCurrent
                            ? 'bg-amber-500/10 border-amber-500/40 text-white'
                            : 'bg-[#151924] border-white/10 text-zinc-200 hover:border-white/25 hover:bg-[#1c2232]'
                        }`}
                    >
                      {/* Left: Cursor Arrow + Number + Logo + Name */}
                      <div className="flex items-center space-x-2.5 min-w-0 flex-1 pr-2">
                        {isFocused && (
                          <ChevronRight className="w-4 h-4 text-black shrink-0" />
                        )}
                        <span
                          className={`w-10 font-mono text-sm sm:text-base font-black text-right shrink-0 ${isFocused ? 'text-black' : 'text-amber-400'
                            }`}
                        >
                          {ch.num || idx + 1}
                        </span>
                        <ChannelLogo channelName={ch.name} logoUrl={ch.logo} size="md" />
                        <span
                          className={`truncate min-w-0 text-sm sm:text-base font-bold flex-1 ${isFocused ? 'text-black font-black' : 'text-white'
                            }`}
                        >
                          {ch.name}
                        </span>
                      </div>

                      {/* Right: Badges & Favorite Toggle */}
                      <div className="flex items-center space-x-1.5 shrink-0">
                        {isLocked && (
                          <span
                            className={`flex items-center space-x-1 text-xs px-1.5 py-0.5 rounded font-black ${isFocused ? 'bg-black/20 text-black' : 'bg-amber-500/20 text-amber-300'
                              }`}
                          >
                            <Lock className="w-3 h-3" />
                            <span>{t('common.lock')}</span>
                          </span>
                        )}
                        {ch.resolution === '4K' && (
                          <span
                            className={`text-xs px-1.5 py-0.5 rounded font-black font-mono ${isFocused ? 'bg-black text-amber-300' : 'bg-purple-600/30 text-purple-300 border border-purple-500/40'
                              }`}
                          >
                            {t('common.uhd4k')}
                          </span>
                        )}
                        {ch.catchupDays && ch.catchupDays > 0 ? (
                          <span
                            className={`text-xs px-1.5 py-0.5 rounded font-black font-mono ${isFocused ? 'bg-black text-rose-300' : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                              }`}
                          >
                            {t('common.rec')}
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite(ch.id);
                          }}
                          className="p-1.5 rounded-lg hover:bg-white/10"
                          title="Toggle Favorite (Yellow)"
                        >
                          <Heart
                            className={`w-4 h-4 ${isFav
                              ? isFocused
                                ? 'fill-black text-black'
                                : 'fill-rose-500 text-rose-500'
                              : isFocused
                                ? 'text-black/60 hover:text-black'
                                : 'text-zinc-500 hover:text-zinc-300'
                              }`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }}
            />
          )}
        </div>
      </div>

      {/* =========================================================================
          COLUMN 3: Live Preview & EPG Schedule (flex-1 main right pane, #0b0e16)
          ========================================================================= */}
      <div
        data-tv-pane="content"
        className="flex-1 bg-[#0b0e16] p-3.5 flex flex-col min-w-[20rem] overflow-hidden"
      >
        {/* Top 4 Color-Key Legend Bar Matching TV Remote (flex-wrap prevents long-locale overflow) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {/* Red: Sort */}
            <button
              type="button"
              onClick={triggerSortCycle}
              className="flex items-center space-x-2 px-3 py-1.5 rounded-full bg-[#161a26] border border-white/10 hover:border-white/30 text-xs sm:text-sm font-bold text-zinc-200 transition-all cursor-pointer"
            >
              <span className="w-3 h-3 rounded-full bg-rose-500 shrink-0" />
              <span className="truncate">{t('live.sortKey')}: {sortBy === 'num' ? '#' : sortBy === 'name' ? 'A–Z' : t('common.uhd4k')}</span>
            </button>

            {/* Green: Category */}
            <button
              type="button"
              onClick={() => {
                globalRemote.clearVisualFocus();
                const activeCatIdx = categoryList.indexOf(selectedGroup);
                if (activeCatIdx >= 0) setGroupIndex(activeCatIdx);
                setActivePane('categories');
              }}
              className={`flex items-center space-x-2 px-3 py-1.5 rounded-full border text-xs sm:text-sm font-bold transition-all cursor-pointer ${activePane === 'categories'
                ? 'bg-emerald-500/20 border-emerald-400 text-white'
                : 'bg-[#161a26] border-white/10 hover:border-white/30 text-zinc-200'
                }`}
            >
              <span className="w-3 h-3 rounded-full bg-emerald-400 shrink-0" />
              <span className="truncate">{t('live.categoryKey')}</span>
            </button>

            {/* Yellow: Favorites */}
            <button
              type="button"
              onClick={() => {
                if (focusedChannel) onToggleFavorite(focusedChannel.id);
              }}
              className="flex items-center space-x-2 px-3 py-1.5 rounded-full bg-[#161a26] border border-white/10 hover:border-white/30 text-xs sm:text-sm font-bold text-zinc-200 transition-all cursor-pointer"
            >
              <span className="w-3 h-3 rounded-full bg-amber-400 shrink-0" />
              <span className="truncate">{t('live.favoritesKey')}</span>
            </button>

            {/* Blue: Menu */}
            <button
              type="button"
              onClick={onBackToHome}
              className="flex items-center space-x-2 px-3 py-1.5 rounded-full bg-[#161a26] border border-white/10 hover:border-white/30 text-xs sm:text-sm font-bold text-zinc-200 transition-all cursor-pointer"
            >
              <span className="w-3 h-3 rounded-full bg-sky-400 shrink-0" />
              <span className="truncate">{t('common.menu')}</span>
            </button>
          </div>

          {/* Sort Toast Indicator */}
          {sortToast && (
            <div className="px-3 py-1 rounded-full bg-purple-600/40 border border-purple-400/50 text-xs font-mono font-bold text-purple-100 animate-pulse shrink-0">
              {sortToast}
            </div>
          )}
        </div>

        {/* 16:9 Live Preview Player */}
        <div className="relative aspect-video w-full max-h-[12.75rem] rounded-xl overflow-hidden bg-black border border-white/10 shadow-xl group shrink-0 mt-2.5">
          {isCurrentCategoryLocked ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 bg-[#10131e] text-center">
              <Lock className="w-10 h-10 text-amber-400 mb-2" />
              <h4 className="text-base font-black text-white">{t('live.protectedStream')}</h4>
              <p className="text-sm text-zinc-400 mt-1 max-w-xs">
                {t('pin.lockedChannelDesc')}
              </p>
              <button
                type="button"
                onClick={() => {
                  if (focusedChannel) {
                    setPendingLockTarget(focusedChannel.group);
                    setIsPinModalOpen(true);
                  }
                }}
                className="mt-3 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-black text-sm"
              >
                {t('live.unlockPrompt')}
              </button>
            </div>
          ) : (
            <>
              <video
                ref={previewVideoRef}
                muted={previewMuted}
                playsInline
                autoPlay
                className="w-full h-full object-cover"
              />
              <div className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-black/70 text-xs font-black uppercase text-rose-400 flex items-center space-x-1.5 shadow-md border border-white/10">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                <span>{t('common.live')}</span>
              </div>

              {/* Preview Controls Overlay */}
              <div className="absolute top-2.5 right-2.5 z-10 flex items-center space-x-2 opacity-85 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => setPreviewMuted(!previewMuted)}
                  className="p-2 rounded-lg bg-black/70 hover:bg-black/95 text-white border border-white/15"
                  title={previewMuted ? t('live.unmute') : t('live.mute')}
                >
                  {previewMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => tuneChannel(focusedChannel)}
                  className="p-2 rounded-lg bg-black/70 hover:bg-black/95 text-white border border-white/15"
                  title={t('live.fullscreen')}
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
              </div>

              <div
                onClick={() => tuneChannel(focusedChannel)}
                className="absolute inset-0 cursor-pointer"
              />
            </>
          )}
        </div>

        {/* Channel Banner directly beneath preview */}
        {focusedChannel && (
          <div className="mt-2.5 px-3.5 py-2.5 rounded-xl bg-[#141824] border border-white/10 flex items-center justify-between shrink-0 min-w-0 gap-2">
            <div className="flex items-center space-x-3 min-w-0 flex-1 pr-2">
              <span className="font-mono text-xl font-black text-amber-400 shrink-0">
                #{focusedChannel.num}
              </span>
              <ChannelLogo channelName={focusedChannel.name} logoUrl={focusedChannel.logo} size="md" />
              <div className="truncate min-w-0 flex-1">
                <div className="text-base font-extrabold text-white truncate min-w-0">
                  {focusedChannel.name}
                </div>
                <span className="text-xs sm:text-sm text-zinc-400 font-semibold truncate block min-w-0">
                  {focusedChannel.group}
                </span>
              </div>
            </div>

            {focusedTech && (
              <div className="flex items-center space-x-2 shrink-0 text-xs font-mono">
                <span className="px-2.5 py-1 rounded bg-purple-600/30 text-purple-300 border border-purple-500/40 font-bold">
                  {focusedTech.resLabel}
                </span>
                <span className="px-2.5 py-1 rounded bg-white/10 text-zinc-300 font-bold hidden sm:inline">
                  {focusedTech.audioCodec}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Scrollable EPG Program Schedule List */}
        <div className="flex items-center justify-between mt-3 mb-1.5 px-1 shrink-0 gap-2">
          <div className="flex items-center space-x-2 text-xs sm:text-sm font-black uppercase tracking-wider text-zinc-300 truncate min-w-0">
            {activePane === 'epg' && (
              <span className="w-2.5 h-2.5 rounded-full bg-purple-400 shrink-0" />
            )}
            <Clock className="w-4 h-4 text-purple-400 shrink-0" />
            <span className="truncate">{t('live.programSchedule')}</span>
          </div>
          <span className="text-xs sm:text-sm font-mono text-zinc-300 font-bold shrink-0">
            {t('live.today')}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-0" data-tv-pane="epg">
          {daySchedule.map((prog, pIdx) => {
            const isEpgFocused = activePane === 'epg' && epgIndex === pIdx;

            return (
              <div
                key={prog.id}
                ref={(el) => {
                  epgItemRefs.current[pIdx] = el;
                }}
                onClick={() => {
                  globalRemote.clearVisualFocus();
                  setEpgIndex(pIdx);
                  setActivePane('epg');
                  if (focusedChannel) tuneChannel(focusedChannel);
                }}
                style={{
                  boxShadow: isEpgFocused
                    ? '0 0 0 2px #ffffff, 0 0 12px var(--tv-accent-glow)'
                    : undefined,
                }}
                className={`px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 transition-all cursor-pointer border ${isEpgFocused
                  ? 'bg-purple-600/35 border-white text-white'
                  : prog.isLive
                    ? 'bg-[#181c2a] border-purple-500/40 text-white'
                    : 'bg-[#121520] border-white/5 text-zinc-300 hover:bg-[#181c2a]'
                  }`}
              >
                <div className="flex items-center space-x-2 truncate min-w-0 flex-1 pr-2">
                  {isEpgFocused && (
                    <ChevronRight className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
                  )}
                  <div className="truncate min-w-0 flex-1">
                    <span className="font-bold text-sm sm:text-base truncate block min-w-0">
                      {prog.title}
                    </span>
                    {prog.description && (
                      <span className="text-xs text-zinc-400 truncate block min-w-0">
                        {prog.description}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center space-x-2 shrink-0">
                  <span className="font-mono text-xs sm:text-sm text-zinc-300 font-semibold">
                    {prog.startStr} – {prog.endStr}
                  </span>
                  {prog.isLive ? (
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" title={t('live.liveNow')} />
                  ) : (
                    <span className="w-2.5 h-2.5 rounded-full bg-zinc-600" />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Visual Remote Number Dialing Overlay */}
      <NumberOverlay inputBuffer={dialBuffer} />

      {/* Parental PIN Entry Security Modal */}
      <PinEntryModal
        isOpen={isPinModalOpen}
        onClose={() => {
          setIsPinModalOpen(false);
          setPendingLockTarget(null);
        }}
        onSuccess={() => {
          if (pendingLockTarget) {
            setUnlockedCategories((prev) => new Set([...prev, pendingLockTarget]));
            const targetCh =
              (focusedChannel && focusedChannel.group === pendingLockTarget ? focusedChannel : null) ||
              filteredChannels.find((c) => c.group === pendingLockTarget) ||
              channels.find((c) => c.group === pendingLockTarget);
            if (targetCh) {
              onSelectChannel(targetCh, true, true);
            }
          }
          setIsPinModalOpen(false);
          setPendingLockTarget(null);
        }}
        correctPin={settings?.parentalPin || '0000'}
        targetName={pendingLockTarget ? `${t('live.categoryKey')}: ${pendingLockTarget}` : t('pin.protectedChannel')}
        description={t('pin.lockedChannelDesc')}
      />
    </div>
  );
};
