import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Channel, Program, AppSettings, PlaylistSource, PlaybackStatus } from '../../types/iptv';
import { PlaybackEngine } from '../../services/PlaybackEngine';
import { JsonPortalService } from '../../services/JsonPortalService';
import { StorageService } from '../../services/StorageService';
import { ParentalService } from '../../services/ParentalService';
import { VirtualList } from '../Common/VirtualList';
import { useToast } from '../Common/TvToastContext';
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
} from 'lucide-react';
import {
  TvLiveIcon,
  TvMoviesIcon,
  TvFavoritesIcon,
  TvSearchIcon,
  TvGuideIcon,
} from '../Common/TvAppIcons';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { NumberOverlay } from '../Player/NumberOverlay';
import { RadioStageView, isRadioStreamChannel } from '../Player/RadioStageView';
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
  activePlayingChannel?: Channel | null;
  showLivePreview: boolean;
  settings?: AppSettings;
  onSelectChannel: (channel: Channel, goFullscreen?: boolean, bypassParental?: boolean) => void;
  /** Session unlocks owned by the app. The browser mirrors these so a PIN entered here is visible to playback. */
  unlockedGroups?: ReadonlySet<string>;
  onUnlockGroup?: (groupName: string) => void;
  onRelockGroups?: () => void;
  onReorderChannels?: (reordered: Channel[]) => void;
  onToggleFavorite: (channelId: string) => void;
  onOpenFullscreen: () => void;
  onBackToHome?: () => void;
}

export function getChannelTechSpecs(ch: Channel) {
  let codec = ch.codec;
  let bitrateKbps = ch.bitrateKbps;
  const fps = ch.fps || (ch.resolution === '4K' ? 60 : 50);
  let audioCodec = ch.audioCodec;

  if (!codec) {
    if (ch.resolution === '4K') {
      codec = 'HEVC / H.265';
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
        className={`w-5 h-5 shrink-0 ${isSelected ? 'text-white' : 'text-rose-500'}`}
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

type LiveTvPane = 'categories' | 'channels' | 'preview' | 'epg';
type ChannelSortMode = 'default' | 'name' | 'quality';
type MoveTarget =
  | { kind: 'category'; groupName: string }
  | { kind: 'channel'; channelId: string }
  | null;

interface ChannelBrowserSessionState {
  selectedGroup: string;
  sortBy: ChannelSortMode;
  searchQuery: string;
  isSearchOpen: boolean;
  focusedChannelId?: string;
  focusedIndex: number;
}

let savedChannelBrowserState: ChannelBrowserSessionState | null = null;

/**
 * Pure helper to restore the last browsed category and channel cursor without resetting to the beginning.
 * Preserves the user's last selected category even if the active/current channel belongs to a different group.
 */
export function resolveRestoredChannelBrowserState(params: {
  channels: Channel[];
  savedState: ChannelBrowserSessionState;
  activePlayingChannel?: Channel | null;
  currentChannel?: Channel | null;
  favoriteIds: string[];
  settings?: AppSettings;
  unlockedGroups?: ReadonlySet<string>;
}): {
  selectedGroup: string;
  sortBy: ChannelSortMode;
  searchQuery: string;
  isSearchOpen: boolean;
  focusedIndex: number;
} {
  const {
    channels,
    savedState,
    activePlayingChannel,
    currentChannel,
    favoriteIds,
    settings,
    unlockedGroups,
  } = params;
  const initialUnlocked = new Set<string>(unlockedGroups ?? []);
  const initialFavSet = new Set<string>(favoriteIds);
  const savedSort = savedState.sortBy || 'default';
  const rawSavedGroup = savedState.selectedGroup || 'ALL';
  const safeSavedGroup =
    rawSavedGroup === 'SEARCH' ||
    ParentalService.isCategoryLocked(rawSavedGroup, settings, initialUnlocked)
      ? 'ALL'
      : rawSavedGroup;

  const candidateWithSavedFilter = filterAndSortChannelList({
    channels,
    selectedGroup: safeSavedGroup,
    favSet: initialFavSet,
    query: savedState.searchQuery || '',
    sortBy: savedSort,
    settings,
    unlocked: initialUnlocked,
  });

  // Always stay in the saved category as long as it still has channels (never jump back to ALL #0)
  if (candidateWithSavedFilter.length > 0) {
    let restoredIdx = -1;
    if (activePlayingChannel) {
      restoredIdx = candidateWithSavedFilter.findIndex((c) => c.id === activePlayingChannel.id);
    }
    if (restoredIdx < 0 && savedState.focusedChannelId) {
      restoredIdx = candidateWithSavedFilter.findIndex((c) => c.id === savedState.focusedChannelId);
    }
    if (restoredIdx < 0 && currentChannel && safeSavedGroup === 'ALL') {
      restoredIdx = candidateWithSavedFilter.findIndex((c) => c.id === currentChannel.id);
    }
    if (restoredIdx < 0) {
      restoredIdx = Math.max(
        0,
        Math.min(savedState.focusedIndex || 0, candidateWithSavedFilter.length - 1)
      );
    }
    return {
      selectedGroup: safeSavedGroup,
      sortBy: savedSort,
      searchQuery: savedState.searchQuery || '',
      isSearchOpen: Boolean(savedState.isSearchOpen),
      focusedIndex: restoredIdx,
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
  const anchorChannel = activePlayingChannel || currentChannel;
  const idxInAll = anchorChannel
    ? allFiltered.findIndex((c) => c.id === anchorChannel.id)
    : -1;

  return {
    selectedGroup: 'ALL',
    sortBy: savedSort,
    searchQuery: '',
    isSearchOpen: false,
    focusedIndex: idxInAll >= 0 ? idxInAll : 0,
  };
}

function releasePreviewDecoder(videoEl: HTMLVideoElement | null) {
  if (!videoEl) return;
  try {
    videoEl.pause();
    if (videoEl.hasAttribute('src') || videoEl.currentSrc) {
      videoEl.removeAttribute('src');
      videoEl.load();
    }
  } catch {
    // ignore
  }
}

function normalizeGroupName(raw?: string): string {
  return (raw || 'General').trim() || 'General';
}

/** Category PIN reveals that category's channel list. A PIN for one channel tunes it. */
export function applyLiveCategoryPinUnlock(input: {
  pendingLockTarget: string | null;
  pendingDialChannel: Channel | null;
}): { unlockGroup: string | null; playChannel: Channel | null; revealGroup: string | null } {
  if (!input.pendingLockTarget) {
    return { unlockGroup: null, playChannel: null, revealGroup: null };
  }
  if (input.pendingDialChannel) {
    return {
      unlockGroup: input.pendingLockTarget,
      playChannel: input.pendingDialChannel,
      revealGroup: null,
    };
  }
  return {
    unlockGroup: input.pendingLockTarget,
    playChannel: null,
    revealGroup: input.pendingLockTarget,
  };
}

export interface TodayScheduleSlot {
  id: string;
  title: string;
  description: string | null;
  start: number;
  end: number;
  startStr: string;
  endStr: string;
  isLive: boolean;
  isNext: boolean;
  progressPct: number;
}

export function isGenuineEpgProgram(prog?: Program | null): prog is Program {
  if (!prog || typeof prog.title !== 'string') return false;
  const trimmedTitle = prog.title.trim();
  if (!trimmedTitle) return false;
  if (prog.id && (prog.id.startsWith('prog-gen-') || prog.id.startsWith('synth-'))) {
    return false;
  }
  if (/—\s*(Live Broadcast|Block #\d+)$/i.test(trimmedTitle)) return false;
  if (trimmedTitle.toLowerCase() === 'scheduled broadcast') return false;
  if (!Number.isFinite(prog.start) || !Number.isFinite(prog.end) || prog.end <= prog.start) {
    return false;
  }
  return true;
}

export function cleanEpgDescription(description?: string | null): string | null {
  if (!description || typeof description !== 'string') return null;
  const trimmed = description.trim();
  if (!trimmed) return null;
  if (/^Scheduled broadcast on .+ Streamed in /i.test(trimmed)) return null;
  return trimmed;
}

export function buildTodaySchedule(
  programsForChannel: Program[] | undefined,
  nowMs: number,
  formatTimeFn: (ms: number, opts?: Intl.DateTimeFormatOptions) => string,
  maxItems = 8
): TodayScheduleSlot[] {
  if (!programsForChannel || programsForChannel.length === 0) return [];

  const nowDate = new Date(nowMs);
  const startOfDay = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
    0,
    0,
    0,
    0
  ).getTime();
  // Include rest of Today (with a 6h horizon near midnight so late-night viewers still see upcoming shows)
  const horizonEnd = Math.max(startOfDay + 86_400_000, nowMs + 6 * 3_600_000);

  const genuineActiveOrUpcoming: Program[] = [];
  for (let i = 0; i < programsForChannel.length; i++) {
    const p = programsForChannel[i];
    if (!isGenuineEpgProgram(p)) continue;
    if (p.end > nowMs && p.start < horizonEnd) {
      genuineActiveOrUpcoming.push(p);
    }
  }

  if (genuineActiveOrUpcoming.length > 1) {
    genuineActiveOrUpcoming.sort((a, b) => a.start - b.start);
  }

  const sliced = genuineActiveOrUpcoming.slice(0, Math.max(1, maxItems));
  let markedNext = false;

  return sliced.map((p) => {
    const isLive = p.start <= nowMs && p.end > nowMs;
    const isNext = !isLive && !markedNext && p.start >= nowMs;
    if (isNext) markedNext = true;

    const progressPct = isLive
      ? Math.max(0, Math.min(100, Math.round(((nowMs - p.start) / (p.end - p.start)) * 100)))
      : 0;

    return {
      id: p.id,
      title: p.title.trim(),
      description: cleanEpgDescription(p.description),
      start: p.start,
      end: p.end,
      startStr: formatTimeFn(p.start, { hour: '2-digit', minute: '2-digit' }),
      endStr: formatTimeFn(p.end, { hour: '2-digit', minute: '2-digit' }),
      isLive,
      isNext,
      progressPct,
    };
  });
}

function checkCategoryLocked(
  groupName: string | undefined,
  settings: AppSettings | undefined,
  unlocked: Set<string>
): boolean {
  return ParentalService.isCategoryLocked(groupName, settings, unlocked);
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

  const list = channels.filter((ch) => {
    // Always exclude locked channels from ALL, FAVORITES, SEARCH, and any locked category until PIN is entered
    if (ParentalService.isChannelLocked(ch, settings, unlocked)) {
      return false;
    }

    const chGroup = normalizeGroupName(ch.group);
    if (selectedGroup === 'FAVORITES') {
      if (!favSet.has(ch.id)) return false;
    } else if (selectedGroup === 'SEARCH') {
      // Show search results in SEARCH mode
    } else if (selectedGroup !== 'ALL') {
      if (chGroup !== selectedGroup) return false;
    }

    if (hasSearch) {
      return (
        ch.name.toLowerCase().includes(q) ||
        ch.num.toString().includes(q) ||
        chGroup.toLowerCase().includes(q)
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
  // 'default': preserve exact provider/custom playlist array order without re-sorting by ch.num
  return list;
}

interface CategoryListSectionProps {
  categoryList: string[];
  categoryCounts: Map<string, number>;
  selectedGroup: string;
  focusedGroupIndex: number; // -1 when categories pane is not active
  movingGroupName: string | null;
  isCategoryLocked: (groupName?: string) => boolean;
  onCategoryClick: (cat: string, idx: number) => void;
  onCategoryDragStart: (cat: string, e: React.DragEvent<HTMLButtonElement>) => void;
  onCategoryDragOver: (canDrag: boolean, e: React.DragEvent<HTMLButtonElement>) => void;
  onCategoryDrop: (cat: string, canDrag: boolean, e: React.DragEvent<HTMLButtonElement>) => void;
  onCategoryDragEnd: () => void;
  categoryItemRefs: React.MutableRefObject<(HTMLButtonElement | null)[]>;
  allLabel: string;
  favoritesLabel: string;
  searchLabel: string;
  formatNumber: (n: number) => string;
}

const CategoryListSection: React.FC<CategoryListSectionProps> = React.memo(({
  categoryList,
  categoryCounts,
  selectedGroup,
  focusedGroupIndex,
  movingGroupName,
  isCategoryLocked,
  onCategoryClick,
  onCategoryDragStart,
  onCategoryDragOver,
  onCategoryDrop,
  onCategoryDragEnd,
  categoryItemRefs,
  allLabel,
  favoritesLabel,
  searchLabel,
  formatNumber,
}) => {
  return (
    <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
      {categoryList.map((cat, idx) => {
        const isSelected = selectedGroup === cat;
        const isFocused = focusedGroupIndex === idx;
        const isMovingRow = movingGroupName === cat;
        const locked = isCategoryLocked(cat);
        const count = categoryCounts.get(cat) ?? 0;
        const canDragCat = idx >= 3;

        return (
          <button
            key={cat}
            type="button"
            draggable={canDragCat}
            onDragStart={(e) => {
              if (canDragCat) onCategoryDragStart(cat, e);
            }}
            onDragOver={(e) => onCategoryDragOver(canDragCat, e)}
            onDrop={(e) => onCategoryDrop(cat, canDragCat, e)}
            onDragEnd={onCategoryDragEnd}
            ref={(el) => {
              categoryItemRefs.current[idx] = el;
            }}
            onClick={() => onCategoryClick(cat, idx)}
            style={{
              background: isMovingRow
                ? 'linear-gradient(90deg, #0284c7 0%, #38bdf8 100%)'
                : isFocused
                ? isSelected
                  ? 'linear-gradient(90deg, #7c3aed 0%, #ec4899 100%)'
                  : 'var(--tv-accent)'
                : isSelected
                ? 'linear-gradient(90deg, #6d28d9 0%, #db2777 100%)'
                : undefined,
            }}
            className={`w-full min-h-[3.35rem] px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between cursor-pointer border relative ${
              isMovingRow
                ? 'border-sky-200 text-black font-black z-20 ring-2 ring-sky-300'
                : isFocused
                ? isSelected
                  ? 'border-white text-white font-black z-10 ring-2 ring-white'
                  : 'border-white text-black font-black z-10 ring-2 ring-white'
                : isSelected
                ? 'border-transparent text-white font-black'
                : 'bg-[#171b26] border-white/10 text-zinc-200 hover:border-white/30 hover:text-white'
            }`}
          >
            <div className="flex items-center space-x-2.5 truncate min-w-0 pr-1.5 flex-1">
              {getCategoryIcon(
                cat,
                isMovingRow
                  ? false
                  : isSelected && !isFocused
                  ? true
                  : isFocused && !isSelected
                  ? false
                  : isSelected
              )}
              {locked && (
                <Lock
                  className={`w-4 h-4 shrink-0 ${
                    isMovingRow || (isFocused && !isSelected) ? 'text-black' : 'text-amber-400'
                  }`}
                />
              )}
              <span className="truncate min-w-0 text-sm sm:text-base font-bold">
                {cat === 'ALL'
                  ? allLabel
                  : cat === 'FAVORITES'
                  ? favoritesLabel
                  : cat === 'SEARCH'
                  ? searchLabel
                  : cat}
              </span>
            </div>
            <div className="flex items-center space-x-1.5 shrink-0">
              {isMovingRow && (
                <span className="text-xs px-2 py-0.5 rounded bg-black/80 text-sky-300 font-black">
                  ↕ Moving
                </span>
              )}
              {locked && (
                <span
                  className={`text-xs px-1.5 py-0.5 rounded font-black ${
                    isMovingRow || (isFocused && !isSelected)
                      ? 'bg-black/20 text-black'
                      : 'bg-amber-500/25 text-amber-300'
                  }`}
                >
                  PIN
                </span>
              )}
              {cat !== 'SEARCH' && (
                <span
                  className={`text-xs sm:text-sm px-2 py-0.5 rounded font-mono font-bold ${
                    isMovingRow || (isFocused && !isSelected)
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
  );
});

interface ChannelListRowProps {
  channel: Channel;
  idx: number;
  itemHeight: number;
  isFav: boolean;
  isPlayingNow: boolean;
  isLocked: boolean;
  isFocused: boolean;
  isParked: boolean;
  isMovingChannel: boolean;
  canDragChannel: boolean;
  pinLabel: string;
  uhdLabel: string;
  recLabel: string;
  onRowClick: (ch: Channel, idx: number) => void;
  onToggleFavorite: (channelId: string) => void;
  onDragStart: (channelId: string, e: React.DragEvent<HTMLDivElement>) => void;
  onDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
  onDrop: (channelId: string, e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
}

const ChannelListRow: React.FC<ChannelListRowProps> = React.memo(({
  channel: ch,
  idx,
  itemHeight,
  isFav,
  isPlayingNow,
  isLocked,
  isFocused,
  isParked,
  isMovingChannel,
  canDragChannel,
  pinLabel,
  uhdLabel,
  recLabel,
  onRowClick,
  onToggleFavorite,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}) => {
  return (
    <div style={{ height: `${itemHeight}px` }} className="px-2 py-1 box-border w-full">
      <div
        draggable={canDragChannel}
        onDragStart={canDragChannel ? (e) => onDragStart(ch.id, e) : undefined}
        onDragOver={canDragChannel ? onDragOver : undefined}
        onDrop={canDragChannel ? (e) => onDrop(ch.id, e) : undefined}
        onDragEnd={canDragChannel ? onDragEnd : undefined}
        onClick={() => onRowClick(ch, idx)}
        style={{
          background: isMovingChannel
            ? 'linear-gradient(90deg, #0284c7 0%, #38bdf8 100%)'
            : isFocused
            ? 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)'
            : undefined,
        }}
        className={`w-full h-full rounded-xl px-3.5 flex items-center justify-between cursor-pointer border select-none transition-none min-w-0 ${
          isMovingChannel
            ? 'border-sky-200 text-black font-black ring-2 ring-sky-300'
            : isFocused
            ? 'border-white text-black font-black ring-2 ring-white'
            : isParked
            ? 'bg-amber-500/15 border-2 border-amber-400/75 text-white'
            : isPlayingNow
            ? 'bg-amber-500/10 border-amber-500/40 text-white'
            : 'bg-[#151924] border-white/10 text-zinc-200 hover:border-white/25 hover:bg-[#1c2232]'
        }`}
      >
        {/* Left: Number + Logo + Name */}
        <div className="flex items-center space-x-2.5 min-w-0 flex-1 pr-2">
          <span
            className={`w-10 font-mono text-sm sm:text-base font-black text-right shrink-0 ${
              isMovingChannel || isFocused ? 'text-black' : 'text-amber-400'
            }`}
          >
            {ch.num || idx + 1}
          </span>
          <ChannelLogo channelName={ch.name} logoUrl={ch.logo} size="md" />
          <span
            className={`truncate min-w-0 text-sm sm:text-base font-bold flex-1 ${
              isMovingChannel || isFocused ? 'text-black font-black' : 'text-white'
            }`}
          >
            {ch.name}
          </span>
        </div>

        {/* Right: Badges & Favorite Toggle */}
        <div className="flex items-center space-x-1.5 shrink-0">
          {isMovingChannel && (
            <span className="text-xs px-2 py-0.5 rounded bg-black/85 text-sky-300 font-black">
              ↕ Moving
            </span>
          )}
          {isLocked && (
            <span
              className={`flex items-center space-x-1 text-xs px-1.5 py-0.5 rounded font-black ${
                isMovingChannel || isFocused
                  ? 'bg-black/20 text-black'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              <Lock className="w-3 h-3" />
              <span>{pinLabel}</span>
            </span>
          )}
          {ch.resolution === '4K' && (
            <span
              className={`text-xs px-1.5 py-0.5 rounded font-black font-mono ${
                isMovingChannel || isFocused
                  ? 'bg-black text-amber-300'
                  : 'bg-purple-600/30 text-purple-300 border border-purple-500/40'
              }`}
            >
              {uhdLabel}
            </span>
          )}
          {ch.catchupDays && ch.catchupDays > 0 ? (
            <span
              className={`text-xs px-1.5 py-0.5 rounded font-black font-mono ${
                isMovingChannel || isFocused
                  ? 'bg-black text-rose-300'
                  : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
              }`}
            >
              {recLabel}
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
              className={`w-4 h-4 ${
                isFav
                  ? isMovingChannel || isFocused
                    ? 'fill-black text-black'
                    : 'fill-rose-500 text-rose-500'
                  : isMovingChannel || isFocused
                  ? 'text-black/60 hover:text-black'
                  : 'text-zinc-500 hover:text-zinc-300'
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
});

export const ChannelBrowser: React.FC<ChannelBrowserProps> = ({
  channels,
  playlists,
  programs,
  favoriteIds,
  currentChannel,
  activePlayingChannel,
  showLivePreview,
  settings,
  onSelectChannel,
  unlockedGroups,
  onUnlockGroup,
  onRelockGroups,
  onReorderChannels,
  onToggleFavorite,
  onBackToHome,
}) => {
  const { t, formatTime, formatNumber } = useTranslation();
  const { showToast } = useToast();

  // Optimistic ordered channel list synced from `channels` prop for 0ms Move reordering
  const [orderedChannels, setOrderedChannels] = useState<Channel[]>(channels);
  useEffect(() => {
    setOrderedChannels(channels);
  }, [channels]);

  const [customCatOrder, setCustomCatOrder] = useState<string[]>(() =>
    StorageService.getCustomCategoryOrder()
  );
  const [moveTarget, setMoveTarget] = useState<MoveTarget>(null);
  const dragSourceRef = useRef<MoveTarget>(null);

  // Compute restored session state & exact index of last browsed category/channel synchronously on mount
  const initialHydrated = useMemo(() => {
    const persisted = savedChannelBrowserState || StorageService.getLastLiveCategoryState();
    const baseState: ChannelBrowserSessionState = persisted
      ? {
          selectedGroup: persisted.selectedGroup || 'ALL',
          sortBy: persisted.sortBy || 'default',
          searchQuery:
            'searchQuery' in persisted && typeof persisted.searchQuery === 'string'
              ? persisted.searchQuery
              : '',
          isSearchOpen: 'isSearchOpen' in persisted ? Boolean(persisted.isSearchOpen) : false,
          focusedChannelId: persisted.focusedChannelId,
          focusedIndex: persisted.focusedIndex || 0,
        }
      : {
          selectedGroup: 'ALL',
          sortBy: 'default',
          searchQuery: '',
          isSearchOpen: false,
          focusedIndex: 0,
        };
    return resolveRestoredChannelBrowserState({
      channels,
      savedState: baseState,
      activePlayingChannel,
      currentChannel,
      favoriteIds,
      settings,
      unlockedGroups,
    });
    // Intentionally evaluated once on mount to restore cursor to the last category and channel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Navigation State Machine across Categories, Channels, Preview Controls, and EPG
  const [activePane, setActivePane] = useState<LiveTvPane>('channels');
  const [selectedGroup, setSelectedGroup] = useState<string>(() => initialHydrated.selectedGroup);
  const [groupIndex, setGroupIndex] = useState<number>(0);
  const [focusedIndex, setFocusedIndex] = useState<number>(() => initialHydrated.focusedIndex);
  const [previewBtnIndex, setPreviewBtnIndex] = useState<0 | 1>(0);
  const [epgIndex, setEpgIndex] = useState(0);

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState<string>(() => initialHydrated.searchQuery);
  const [debouncedSearch, setDebouncedSearch] = useState<string>(() => initialHydrated.searchQuery);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(() => initialHydrated.isSearchOpen);
  const [sortBy, setSortBy] = useState<ChannelSortMode>(() => initialHydrated.sortBy);

  // Live Preview & Media State
  const [previewMuted, setPreviewMuted] = useState(true);
  const [previewStatus, setPreviewStatus] = useState<PlaybackStatus>('idle');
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
  const previewEngineRef = useRef<PlaybackEngine | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const categoryItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const epgItemRefs = useRef<(HTMLDivElement | null)[]>([]);

  const destroyPreviewEngine = useCallback(() => {
    if (previewEngineRef.current) {
      previewEngineRef.current.destroy();
      previewEngineRef.current = null;
    }
    releasePreviewDecoder(previewVideoRef.current);
  }, []);

  const showTransientToast = useCallback(
    (msg: string, durationMs = 2000) => {
      showToast(msg, { variant: 'info', durationMs });
    },
    [showToast]
  );

  // Clear stale DOM button focus rings when Live TV mounts so our virtual cursor owns focus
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

  // Local mirror of the app session unlock so the channel list updates in the same turn as the PIN.
  const [unlockedCategories, setUnlockedCategories] = useState<Set<string>>(
    () => new Set(unlockedGroups ?? [])
  );
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pendingLockTarget, setPendingLockTarget] = useState<string | null>(null);
  const [pendingDialChannel, setPendingDialChannel] = useState<Channel | null>(null);

  useEffect(() => {
    const incoming = unlockedGroups ?? new Set<string>();
    setUnlockedCategories((prev) => {
      if (prev.size === incoming.size && [...incoming].every((group) => prev.has(group))) return prev;
      return new Set(incoming);
    });
  }, [unlockedGroups]);

  // Ref holding latest session state for debounced persistence & unmount flush
  const persistStateRef = useRef<ChannelBrowserSessionState>({
    selectedGroup: initialHydrated.selectedGroup,
    sortBy: initialHydrated.sortBy,
    searchQuery: initialHydrated.searchQuery,
    isSearchOpen: initialHydrated.isSearchOpen,
    focusedIndex: initialHydrated.focusedIndex,
  });

  useEffect(() => {
    return () => {
      const s = persistStateRef.current;
      StorageService.saveLastLiveCategoryState({
        selectedGroup: s.selectedGroup,
        focusedChannelId: s.focusedChannelId,
        focusedIndex: s.focusedIndex,
        sortBy: s.sortBy,
      });
    };
  }, []);

  // Check if a category or channel is protected by Parental Controls
  const isCategoryLocked = useCallback(
    (groupName?: string) => checkCategoryLocked(groupName, settings, unlockedCategories),
    [settings, unlockedCategories]
  );

  const isChannelLocked = useCallback(
    (ch?: Channel | null) => ParentalService.isChannelLocked(ch, settings, unlockedCategories),
    [settings, unlockedCategories]
  );

  // Cleanup timers AND tear down preview PlaybackEngine/decoder on unmount so two decoders never run simultaneously
  useEffect(() => {
    const videoElOnMount = previewVideoRef.current;
    return () => {
      if (dialTimeoutRef.current) {
        clearTimeout(dialTimeoutRef.current);
      }
      if (previewEngineRef.current) {
        previewEngineRef.current.destroy();
        previewEngineRef.current = null;
      }
      releasePreviewDecoder(previewVideoRef.current || videoElOnMount);
    };
  }, []);

  // Centralized parental-guarded fullscreen channel tune helper (closes preview HTTP socket BEFORE fullscreen VideoPlayer opens)
  const tuneChannel = useCallback(
    (ch: Channel) => {
      if (isChannelLocked(ch)) {
        setPendingLockTarget(normalizeGroupName(ch.group));
        setPendingDialChannel(ch);
        setIsPinModalOpen(true);
      } else {
        destroyPreviewEngine();
        onSelectChannel(ch, true, unlockedCategories.has(normalizeGroupName(ch.group)));
      }
    },
    [isChannelLocked, destroyPreviewEngine, onSelectChannel, unlockedCategories]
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

  // Debounce search input for 10,000+ channel catalogs (skip when unchanged so mount never resets focusedIndex)
  useEffect(() => {
    if (searchQuery === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setFocusedIndex(0);
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery, debouncedSearch]);

  // Fast O(1) lookup set for Favorites
  const favSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  // Extract categories preserving Xtream liveCategoryOrder, JSON Portal natural order, custom Move order & exact Favorites count
  const { categoryList, allRealOrderedGroups, categoryCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    counts.set('SEARCH', 0);

    let publicCount = 0;
    let favCount = 0;
    for (let i = 0; i < orderedChannels.length; i++) {
      const ch = orderedChannels[i];
      const g = normalizeGroupName(ch.group);
      counts.set(g, (counts.get(g) || 0) + 1);
      if (!ParentalService.isChannelLocked(ch, settings, unlockedCategories)) {
        publicCount++;
        if (favSet.has(ch.id)) {
          favCount++;
        }
      }
    }
    counts.set('ALL', publicCount);
    counts.set('FAVORITES', favCount);

    const isReservedGroup = (k: string) => k === 'ALL' || k === 'FAVORITES' || k === 'SEARCH';
    const seenGroups = new Set<string>();
    const initialGroupOrder: string[] = [];

    // 1. Authoritative Xtream provider liveCategoryOrder first
    if (Array.isArray(playlists)) {
      for (let i = 0; i < playlists.length; i++) {
        const p = playlists[i];
        if (p.type === 'xtream' && Array.isArray(p.liveCategoryOrder)) {
          for (let j = 0; j < p.liveCategoryOrder.length; j++) {
            const cat = (p.liveCategoryOrder[j] || '').trim();
            if (cat && !isReservedGroup(cat) && counts.has(cat) && !seenGroups.has(cat)) {
              seenGroups.add(cat);
              initialGroupOrder.push(cat);
            }
          }
        }
      }
    }

    // 2. Remaining groups in exact natural appearance order (JSON Portals / M3U)
    counts.forEach((_count, groupKey) => {
      if (!isReservedGroup(groupKey) && !seenGroups.has(groupKey)) {
        seenGroups.add(groupKey);
        initialGroupOrder.push(groupKey);
      }
    });

    // 3. Apply persisted custom category order if configured
    let mergedGroups: string[];
    if (customCatOrder.length > 0) {
      const placed = new Set<string>();
      mergedGroups = [];
      for (let i = 0; i < customCatOrder.length; i++) {
        const cat = customCatOrder[i];
        if (seenGroups.has(cat) && !placed.has(cat)) {
          placed.add(cat);
          mergedGroups.push(cat);
        }
      }
      for (let i = 0; i < initialGroupOrder.length; i++) {
        const cat = initialGroupOrder[i];
        if (!placed.has(cat)) {
          placed.add(cat);
          mergedGroups.push(cat);
        }
      }
    } else {
      mergedGroups = initialGroupOrder;
    }

    const visibleGroups = mergedGroups.filter((k) => {
      if (settings?.parentalControlActive && settings?.hideLockedContent) {
        return !isCategoryLocked(k);
      }
      return true;
    });

    return {
      categoryList: ['ALL', 'FAVORITES', 'SEARCH', ...visibleGroups],
      allRealOrderedGroups: mergedGroups,
      categoryCounts: counts,
    };
  }, [
    orderedChannels,
    favSet,
    playlists,
    customCatOrder,
    settings?.parentalControlActive,
    settings?.hideLockedContent,
    isCategoryLocked,
  ]);

  // Keep selectedGroup valid and reset to ALL if it is locked by Parental Controls
  useEffect(() => {
    if (moveTarget?.kind === 'category') return;
    if (selectedGroup !== 'ALL' && selectedGroup !== 'FAVORITES' && selectedGroup !== 'SEARCH' && isCategoryLocked(selectedGroup)) {
      setSelectedGroup('ALL');
      setGroupIndex(0);
      setFocusedIndex(0);
      return;
    }
    const activeIdx = categoryList.indexOf(selectedGroup);
    if (activeIdx === -1) {
      setSelectedGroup('ALL');
      setGroupIndex(0);
      setFocusedIndex(0);
    } else {
      setGroupIndex(activeIdx);
      categoryItemRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
  }, [categoryList, selectedGroup, moveTarget, isCategoryLocked]);

  // Filtered & sorted channel list
  const filteredChannels = useMemo(
    () =>
      filterAndSortChannelList({
        channels: orderedChannels,
        selectedGroup,
        favSet,
        query: debouncedSearch,
        sortBy,
        settings,
        unlocked: unlockedCategories,
      }),
    [orderedChannels, selectedGroup, favSet, debouncedSearch, sortBy, settings, unlockedCategories]
  );

  const focusedChannel = filteredChannels[focusedIndex] || orderedChannels[0] || currentChannel;

  // Persist browsing session in memory (instant) and localStorage (debounced so rapid D-pad arrows never block main thread)
  useEffect(() => {
    const curCh = filteredChannels[focusedIndex];
    const nextState: ChannelBrowserSessionState = {
      selectedGroup,
      sortBy,
      searchQuery,
      isSearchOpen,
      focusedChannelId: curCh?.id,
      focusedIndex,
    };
    savedChannelBrowserState = nextState;
    persistStateRef.current = nextState;

    const saveTimer = setTimeout(() => {
      StorageService.saveLastLiveCategoryState({
        selectedGroup: nextState.selectedGroup,
        focusedChannelId: nextState.focusedChannelId,
        focusedIndex: nextState.focusedIndex,
        sortBy: nextState.sortBy,
      });
    }, 300);
    return () => clearTimeout(saveTimer);
  }, [selectedGroup, sortBy, searchQuery, isSearchOpen, focusedIndex, filteredChannels]);
  const previewChannel = activePlayingChannel || null;
  const isPreviewChannelLocked = previewChannel ? isChannelLocked(previewChannel) : false;
  const isPreviewRadio = Boolean(previewChannel && isRadioStreamChannel(previewChannel));
  const latestPreviewContextRef = useRef({ playlists, settings });
  latestPreviewContextRef.current = { playlists, settings };

  // Click-Only Stream Preview powered by PlaybackEngine (stable primitive deps so unrelated re-renders never restart playback)
  useEffect(() => {
    if (!showLivePreview || !previewChannel) {
      destroyPreviewEngine();
      setPreviewStatus('idle');
      return;
    }

    if (isPreviewChannelLocked) {
      destroyPreviewEngine();
      setPreviewStatus('idle');
      return;
    }

    const { playlists: latestPlaylists, settings: latestSettings } = latestPreviewContextRef.current;
    const offlinePatterns = latestSettings?.proxyTransport?.offlinePlaceholderPatterns || [
      'SINJALIMUNGON.ts',
      'offline.ts',
    ];
    const lowerPreviewUrl = (previewChannel.streamUrl || '').toLowerCase();
    if (offlinePatterns.some((p) => p && lowerPreviewUrl.includes(p.toLowerCase()))) {
      destroyPreviewEngine();
      setPreviewStatus('offline');
      return;
    }

    if (!previewVideoRef.current || !previewChannel.streamUrl) {
      destroyPreviewEngine();
      setPreviewStatus('error');
      return;
    }

    destroyPreviewEngine();
    let cancelled = false;
    setPreviewStatus('loading');

    const engine = new PlaybackEngine(
      {
        onStatusChange: (st) => {
          if (!cancelled) {
            setPreviewStatus(st);
          }
        },
      },
      {
        playerEngine: latestSettings?.playerEngine || 'native',
        bufferSizeSec: 8,
        aggressiveBufferManagement: true,
        maxRecoveryAttempts: 1,
        proxyTransport: latestSettings?.proxyTransport,
      }
    );

    engine.attachVideo(previewVideoRef.current);
    previewEngineRef.current = engine;

    const effectiveHeaders = JsonPortalService.resolveEffectiveChannelHeaders(
      previewChannel,
      latestPlaylists
    );
    const isAudioOnly = Boolean(
      previewChannel.isAudioOnly ||
        JsonPortalService.isLikelyAudioStreamUrl(
          previewChannel.streamUrl,
          previewChannel.group,
          previewChannel.name
        )
    );

    void engine.loadStream(previewChannel.streamUrl, undefined, effectiveHeaders, {
      isAudioOnly,
    });

    return () => {
      cancelled = true;
      if (previewEngineRef.current === engine) {
        previewEngineRef.current = null;
      }
      engine.destroy();
      releasePreviewDecoder(previewVideoRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    previewChannel?.id,
    previewChannel?.streamUrl,
    previewChannel?.isAudioOnly,
    showLivePreview,
    isPreviewChannelLocked,
    destroyPreviewEngine,
  ]);

  // Pre-index genuine EPG programs by channelId once (sorted chronologically) so cursor movement is O(1)
  const programsByChannelId = useMemo(() => {
    const map = new Map<string, Program[]>();
    for (let i = 0; i < programs.length; i++) {
      const p = programs[i];
      if (!isGenuineEpgProgram(p)) continue;
      const bucket = map.get(p.channelId);
      if (bucket) {
        bucket.push(p);
      } else {
        map.set(p.channelId, [p]);
      }
    }
    map.forEach((bucket) => {
      if (bucket.length > 1) {
        bucket.sort((a, b) => a.start - b.start);
      }
    });
    return map;
  }, [programs]);

  // Debounce heavy EPG schedule computation during rapid held-arrow scrolling (0ms on initial mount, 120ms while zapping)
  const [epgChannelId, setEpgChannelId] = useState<string | undefined>(() => focusedChannel?.id);
  useEffect(() => {
    const nextId = focusedChannel?.id;
    if (nextId === epgChannelId) return;
    const timer = setTimeout(() => {
      setEpgChannelId(nextId);
    }, 120);
    return () => clearTimeout(timer);
  }, [focusedChannel?.id, epgChannelId]);

  // Genuine Today EPG Program Schedule for focusedChannel (zero synthetic fallback slots)
  const daySchedule = useMemo(() => {
    if (!epgChannelId) return [];
    return buildTodaySchedule(
      programsByChannelId.get(epgChannelId),
      Date.now(),
      formatTime
    );
  }, [epgChannelId, programsByChannelId, formatTime]);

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
            filteredChannels.find((c) => c.num === num) || orderedChannels.find((c) => c.num === num);
          if (finalMatch) {
            if (isChannelLocked(finalMatch)) {
              setPendingLockTarget(normalizeGroupName(finalMatch.group));
              setPendingDialChannel(finalMatch);
              setIsPinModalOpen(true);
            } else {
              tuneChannel(finalMatch);
            }
          }
          setDialBuffer('');
        }, 1500);

        return updated;
      });
    },
    [filteredChannels, orderedChannels, tuneChannel, isChannelLocked]
  );

  // Cycle Sort Handler: 'default' -> 'name' -> 'quality' -> 'default'
  const triggerSortCycle = useCallback(() => {
    if (moveTarget) return;
    const activeId = navStateRef.current.focusedChannel?.id;
    setSortBy((prev) => {
      const next: ChannelSortMode =
        prev === 'default' ? 'name' : prev === 'name' ? 'quality' : 'default';
      const label =
        next === 'default'
          ? 'Playlist'
          : next === 'name'
          ? t('live.sortNameAsc')
          : t('live.sortUhd4k');
      showTransientToast(t('live.sortedBy', { mode: label }));
      if (activeId) {
        const reordered = filterAndSortChannelList({
          channels: navStateRef.current.orderedChannels,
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
  }, [moveTarget, t, showTransientToast, favSet, debouncedSearch, settings, unlockedCategories]);

  // Category & Channel Move Reorder Helpers (Remote BLUE + OK + HTML5 Drag-and-Drop)
  const commitCategoryReorder = useCallback(
    (nextVisibleGroups: string[]) => {
      const visibleSet = new Set(nextVisibleGroups);
      const hiddenTail = allRealOrderedGroups.filter((g) => !visibleSet.has(g));
      const fullNextOrder = [...nextVisibleGroups, ...hiddenTail];
      setCustomCatOrder(fullNextOrder);
      StorageService.saveCustomCategoryOrder(fullNextOrder);
    },
    [allRealOrderedGroups]
  );

  const stepActiveMove = useCallback(
    (delta: -1 | 1) => {
      const s = navStateRef.current;
      if (!s.moveTarget) return;

      if (s.moveTarget.kind === 'category') {
        const curIdx = s.categoryList.indexOf(s.moveTarget.groupName);
        const nextIdx = curIdx + delta;
        if (curIdx < 3 || nextIdx < 3 || nextIdx >= s.categoryList.length) return;
        const visibleReal = s.categoryList.slice(3);
        const relCur = curIdx - 3;
        const relNext = nextIdx - 3;
        const swapped = [...visibleReal];
        const tmp = swapped[relCur];
        swapped[relCur] = swapped[relNext];
        swapped[relNext] = tmp;
        commitCategoryReorder(swapped);
        setGroupIndex(nextIdx);
        return;
      }

      if (s.moveTarget.kind === 'channel') {
        const movingChannelId = s.moveTarget.channelId;
        const curIdx = s.filteredChannels.findIndex((c) => c.id === movingChannelId);
        const nextIdx = curIdx + delta;
        if (curIdx < 0 || nextIdx < 0 || nextIdx >= s.filteredChannels.length) return;
        const chA = s.filteredChannels[curIdx];
        const chB = s.filteredChannels[nextIdx];
        const posA = s.orderedChannels.findIndex((c) => c.id === chA.id);
        const posB = s.orderedChannels.findIndex((c) => c.id === chB.id);
        if (posA < 0 || posB < 0) return;

        const nextChannels = [...s.orderedChannels];
        nextChannels[posA] = chB;
        nextChannels[posB] = chA;
        setOrderedChannels(nextChannels);
        setFocusedIndex(nextIdx);
        onReorderChannels?.(nextChannels);
      }
    },
    [commitCategoryReorder, onReorderChannels]
  );

  const toggleOrCommitMove = useCallback(() => {
    const s = navStateRef.current;
    if (s.moveTarget) {
      if (s.moveTarget.kind === 'category') {
        commitCategoryReorder(s.categoryList.slice(3));
      } else {
        onReorderChannels?.(s.orderedChannels);
      }
      setMoveTarget(null);
      showTransientToast('Position saved', 1400);
      return;
    }

    if (s.activePane === 'categories') {
      if (s.groupIndex >= 3 && s.categoryList[s.groupIndex]) {
        setMoveTarget({ kind: 'category', groupName: s.categoryList[s.groupIndex] });
        showTransientToast('Use ▲ / ▼ to move category, press OK or Blue to lock', 2200);
      } else {
        showTransientToast('Pinned system tabs cannot be moved', 1600);
      }
      return;
    }

    // Channel Move mode (when in channels, preview, or epg with a valid channel & no active search filter)
    if (s.debouncedSearch || s.selectedGroup === 'SEARCH') {
      showTransientToast('Clear search filter before moving channels', 1800);
      return;
    }

    const targetCh = s.filteredChannels[s.focusedIndex];
    if (!targetCh) return;

    if (s.sortBy !== 'default') {
      const defaultFiltered = filterAndSortChannelList({
        channels: s.orderedChannels,
        selectedGroup: s.selectedGroup,
        favSet,
        query: '',
        sortBy: 'default',
        settings,
        unlocked: unlockedCategories,
      });
      const newIdx = defaultFiltered.findIndex((c) => c.id === targetCh.id);
      setSortBy('default');
      if (newIdx >= 0) {
        setFocusedIndex(newIdx);
      }
    }

    setActivePane('channels');
    setMoveTarget({ kind: 'channel', channelId: targetCh.id });
    showTransientToast('Use ▲ / ▼ to move channel, press OK or Blue to lock', 2200);
  }, [commitCategoryReorder, onReorderChannels, showTransientToast, favSet, settings, unlockedCategories]);

  // HTML5 Drag-and-Drop handlers for Categories & Channels
  const handleCategoryDrop = useCallback(
    (targetGroup: string) => {
      const drag = dragSourceRef.current;
      dragSourceRef.current = null;
      if (!drag || drag.kind !== 'category' || drag.groupName === targetGroup) return;
      const visibleReal = categoryList.slice(3);
      const fromIdx = visibleReal.indexOf(drag.groupName);
      const toIdx = visibleReal.indexOf(targetGroup);
      if (fromIdx < 0 || toIdx < 0) return;

      const reordered = [...visibleReal];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(toIdx, 0, moved);
      commitCategoryReorder(reordered);
      setGroupIndex(toIdx + 3);
      setActivePane('categories');
      showTransientToast('Position saved', 1400);
    },
    [categoryList, commitCategoryReorder, showTransientToast]
  );

  const handleChannelDrop = useCallback(
    (targetChannelId: string) => {
      const drag = dragSourceRef.current;
      dragSourceRef.current = null;
      if (!drag || drag.kind !== 'channel' || drag.channelId === targetChannelId) return;
      if (debouncedSearch || selectedGroup === 'SEARCH') return;

      const fromIdx = orderedChannels.findIndex((c) => c.id === drag.channelId);
      const toIdx = orderedChannels.findIndex((c) => c.id === targetChannelId);
      if (fromIdx < 0 || toIdx < 0) return;

      const nextChannels = [...orderedChannels];
      const [moved] = nextChannels.splice(fromIdx, 1);
      nextChannels.splice(toIdx, 0, moved);

      if (sortBy !== 'default') {
        setSortBy('default');
      }
      setOrderedChannels(nextChannels);
      onReorderChannels?.(nextChannels);

      const nextFiltered = filterAndSortChannelList({
        channels: nextChannels,
        selectedGroup,
        favSet,
        query: '',
        sortBy: 'default',
        settings,
        unlocked: unlockedCategories,
      });
      const nextFocusIdx = nextFiltered.findIndex((c) => c.id === drag.channelId);
      if (nextFocusIdx >= 0) {
        setFocusedIndex(nextFocusIdx);
      }
      setActivePane('channels');
      showTransientToast('Position saved', 1400);
    },
    [
      debouncedSearch,
      selectedGroup,
      orderedChannels,
      sortBy,
      onReorderChannels,
      favSet,
      settings,
      unlockedCategories,
      showTransientToast,
    ]
  );

  // Keep indices safely clamped whenever filtered datasets change
  useEffect(() => {
    setGroupIndex((prev) => Math.min(prev, Math.max(0, categoryList.length - 1)));
  }, [categoryList.length]);

  useEffect(() => {
    setFocusedIndex((prev) => Math.min(prev, Math.max(0, filteredChannels.length - 1)));
  }, [filteredChannels.length]);

  useEffect(() => {
    if (daySchedule.length === 0 && activePane === 'epg') {
      setActivePane('channels');
      setEpgIndex(0);
      return;
    }
    setEpgIndex((prev) => Math.min(prev, Math.max(0, daySchedule.length - 1)));
  }, [daySchedule.length, activePane]);

  // Live snapshot ref eliminates per-keypress unsubscribe/resubscribe listener churn
  const navStateRef = useRef({
    activePane,
    selectedGroup,
    groupIndex,
    focusedIndex,
    previewBtnIndex,
    epgIndex,
    categoryList,
    filteredChannels,
    dayScheduleLen: daySchedule.length,
    focusedChannel,
    previewChannel,
    isCategoryLocked,
    isChannelLocked,
    tuneChannel,
    isPinModalOpen,
    isSearchOpen,
    searchQuery,
    debouncedSearch,
    sortBy,
    moveTarget,
    dialBuffer,
    handleNumberInput,
    triggerSortCycle,
    toggleOrCommitMove,
    stepActiveMove,
    onToggleFavorite,
    onBackToHome,
    orderedChannels,
  });
  navStateRef.current = {
    activePane,
    selectedGroup,
    groupIndex,
    focusedIndex,
    previewBtnIndex,
    epgIndex,
    categoryList,
    filteredChannels,
    dayScheduleLen: daySchedule.length,
    focusedChannel,
    previewChannel,
    isCategoryLocked,
    isChannelLocked,
    tuneChannel,
    isPinModalOpen,
    isSearchOpen,
    searchQuery,
    debouncedSearch,
    sortBy,
    moveTarget,
    dialBuffer,
    handleNumberInput,
    triggerSortCycle,
    toggleOrCommitMove,
    stepActiveMove,
    onToggleFavorite,
    onBackToHome,
    orderedChannels,
  };

  // Spatial Navigation Remote Key Listener (mounts once for zero-latency key handling)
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
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
        }
        return;
      }

      // Active Move mode intercepts UP/DOWN/ENTER/BLUE/BACK/LEFT/RIGHT cleanly
      if (s.moveTarget) {
        if (event.action === 'UP') {
          globalRemote.clearVisualFocus();
          s.stepActiveMove(-1);
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.preventDefault?.();
          return;
        }
        if (event.action === 'DOWN') {
          globalRemote.clearVisualFocus();
          s.stepActiveMove(1);
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.preventDefault?.();
          return;
        }
        if (event.action === 'BLUE' || event.action === 'ENTER' || event.action === 'BACK') {
          globalRemote.clearVisualFocus();
          s.toggleOrCommitMove();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.preventDefault?.();
          event.originalEvent?.stopPropagation?.();
          return;
        }
        if (event.action === 'LEFT' || event.action === 'RIGHT') {
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          return;
        }
      }

      switch (event.action) {
        case 'NUMBER':
          if (event.numberKey !== undefined && event.numberKey >= 0 && event.numberKey <= 9) {
            s.handleNumberInput(event.numberKey);
          }
          break;

        case 'LEFT':
          globalRemote.clearVisualFocus();
          if (s.activePane === 'preview') {
            if (s.previewBtnIndex === 1) {
              setPreviewBtnIndex(0);
            } else {
              setActivePane('channels');
            }
          } else if (s.activePane === 'epg') {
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
            setPreviewBtnIndex(0);
            setActivePane('preview');
          } else if (s.activePane === 'preview') {
            if (s.previewBtnIndex === 0) {
              setPreviewBtnIndex(1);
            }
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
            if (s.epgIndex === 0) {
              setActivePane('preview');
            } else {
              setEpgIndex((prev) => Math.max(0, prev - 1));
            }
          }
          break;

        case 'DOWN':
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          if (s.activePane === 'categories') {
            setGroupIndex((prev) => Math.min(Math.max(0, s.categoryList.length - 1), prev + 1));
          } else if (s.activePane === 'channels') {
            setFocusedIndex((prev) => Math.min(Math.max(0, s.filteredChannels.length - 1), prev + 1));
          } else if (s.activePane === 'preview') {
            if (s.dayScheduleLen > 0) {
              setEpgIndex(0);
              setActivePane('epg');
            }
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
              s.orderedChannels.find((c) => c.num === num) ||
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
          } else if (s.activePane === 'preview') {
            if (s.previewBtnIndex === 0) {
              setPreviewMuted((m) => !m);
            } else {
              const target = s.previewChannel || s.focusedChannel;
              if (target) {
                s.tuneChannel(target);
              }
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
          if (s.focusedChannel && !s.isChannelLocked(s.focusedChannel)) {
            s.onToggleFavorite(s.focusedChannel.id);
          }
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          break;

        case 'BLUE':
          globalRemote.clearVisualFocus();
          s.toggleOrCommitMove();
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
            event.stopPropagation?.();
            event.originalEvent?.stopPropagation?.();
            return;
          }
          if (s.onBackToHome) {
            s.onBackToHome();
            event.stopDefaultNavigation?.();
            event.stopPropagation?.();
            event.originalEvent?.preventDefault?.();
            event.originalEvent?.stopPropagation?.();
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
      if (moveTarget) return;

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
  }, [filteredChannels.length, handleNumberInput, moveTarget]);

  // Stable callbacks for memoized CategoryListSection & ChannelListRow (prevents full re-render on every D-pad tap)
  const handleCategoryClickStable = useCallback(
    (cat: string, idx: number) => {
      globalRemote.clearVisualFocus();
      if (moveTarget) {
        toggleOrCommitMove();
        return;
      }
      if (cat === 'SEARCH') {
        setGroupIndex(idx);
        setActivePane('categories');
        setIsSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 50);
        return;
      }
      if (isCategoryLocked(cat)) {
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
    },
    [moveTarget, toggleOrCommitMove, isCategoryLocked]
  );

  const handleCategoryDragStartStable = useCallback(
    (cat: string, e: React.DragEvent<HTMLButtonElement>) => {
      dragSourceRef.current = { kind: 'category', groupName: cat };
      e.dataTransfer.effectAllowed = 'move';
    },
    []
  );

  const handleCategoryDragOverStable = useCallback(
    (canDrag: boolean, e: React.DragEvent<HTMLButtonElement>) => {
      if (canDrag && dragSourceRef.current?.kind === 'category') {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      }
    },
    []
  );

  const handleCategoryDropStable = useCallback(
    (cat: string, canDrag: boolean, e: React.DragEvent<HTMLButtonElement>) => {
      if (!canDrag) return;
      e.preventDefault();
      handleCategoryDrop(cat);
    },
    [handleCategoryDrop]
  );

  const handleDragEndStable = useCallback(() => {
    dragSourceRef.current = null;
  }, []);

  const handleChannelRowClickStable = useCallback(
    (ch: Channel, idx: number) => {
      globalRemote.clearVisualFocus();
      if (moveTarget) {
        toggleOrCommitMove();
        return;
      }
      setFocusedIndex(idx);
      setActivePane('channels');
      tuneChannel(ch);
    },
    [moveTarget, toggleOrCommitMove, tuneChannel]
  );

  const handleChannelDragStartStable = useCallback(
    (channelId: string, e: React.DragEvent<HTMLDivElement>) => {
      dragSourceRef.current = { kind: 'channel', channelId };
      e.dataTransfer.effectAllowed = 'move';
    },
    []
  );

  const handleChannelDragOverStable = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (dragSourceRef.current?.kind === 'channel') {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    }
  }, []);

  const handleChannelDropStable = useCallback(
    (channelId: string, e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      handleChannelDrop(channelId);
    },
    [handleChannelDrop]
  );

  const allChannelsLabel = t('live.allChannels');
  const favoritesLabel = t('live.favorites');
  const searchLabel = t('common.search');
  const pinRequiredLabel = t('common.pinRequired');
  const uhd4kLabel = t('common.uhd4k');
  const recLabel = t('common.rec');

  // Rem-synced proportional row height matching enlarged TV living-room scale (~105px at 1080p, 74px at 720p, ~210px at 4K)
  const itemHeight = Math.max(74, Math.min(240, Math.round(rootFs * 4.15)));
  const isPreviewLocked = previewChannel ? isCategoryLocked(previewChannel.group) : false;
  const canDragChannel = !debouncedSearch && selectedGroup !== 'SEARCH';

  return (
    <div className="flex-1 flex overflow-hidden bg-[#0a0d14] select-none text-white font-sans">
      {/* =========================================================================
          COLUMN 1: Categories Sidebar (cursor-aware active styling & Move reorder)
          ========================================================================= */}
      <div
        data-tv-pane="categories"
        className={`w-[28%] min-w-[18rem] max-w-[27rem] shrink-0 bg-[#0e111a] flex flex-col overflow-hidden transition-colors border-r ${
          activePane === 'categories'
            ? 'border-r-2 border-[var(--tv-accent)]/70'
            : 'border-white/10'
        }`}
      >
        {/* Top Active Category Header Pill */}
        <div
          className={`px-3.5 py-3 border-b shrink-0 flex items-center justify-between gap-2 transition-colors ${
            activePane === 'categories'
              ? 'bg-purple-600/20 border-[var(--tv-accent)]/50'
              : 'border-white/10'
          }`}
        >
          <div className="flex items-center space-x-2.5 truncate min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                activePane === 'categories'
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
            {formatNumber(categoryCounts.get(selectedGroup) ?? filteredChannels.length)}
          </span>
        </div>

        {/* Inline Search Input Bar */}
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

        {/* Memoized Vertical Category Cards Scrollable List (0 re-renders while scrolling channels) */}
        <CategoryListSection
          categoryList={categoryList}
          categoryCounts={categoryCounts}
          selectedGroup={selectedGroup}
          focusedGroupIndex={activePane === 'categories' ? groupIndex : -1}
          movingGroupName={moveTarget?.kind === 'category' ? moveTarget.groupName : null}
          isCategoryLocked={isCategoryLocked}
          onCategoryClick={handleCategoryClickStable}
          onCategoryDragStart={handleCategoryDragStartStable}
          onCategoryDragOver={handleCategoryDragOverStable}
          onCategoryDrop={handleCategoryDropStable}
          onCategoryDragEnd={handleDragEndStable}
          categoryItemRefs={categoryItemRefs}
          allLabel={allChannelsLabel}
          favoritesLabel={favoritesLabel}
          searchLabel={searchLabel}
          formatNumber={formatNumber}
        />

        {/* Back to Home Quick Button */}
        {onBackToHome && (
          <div className="p-2.5 border-t border-white/10 shrink-0">
            <button
              type="button"
              onClick={onBackToHome}
              className="w-full py-2.5 px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-bold text-zinc-200 hover:text-white flex items-center justify-between gap-2"
            >
              <span className="truncate">← {t('common.backToHome')}</span>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-black/40 text-zinc-300 shrink-0">
                BACK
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
        className={`w-[32%] min-w-[22rem] max-w-[27rem] shrink-0 bg-[#0c0f17] flex flex-col overflow-hidden transition-colors border-r ${
          activePane === 'channels' ? 'border-r-2 border-amber-400/70' : 'border-white/10'
        }`}
      >
        {/* Header Bar */}
        <div
          className={`px-3.5 py-3 border-b shrink-0 flex items-center justify-between gap-2 transition-colors ${
            activePane === 'channels'
              ? 'bg-amber-500/15 border-amber-400/50'
              : 'border-white/10'
          }`}
        >
          <div className="flex items-center space-x-2.5 truncate min-w-0">
            {activePane === 'channels' && (
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
            )}
            <span className="font-extrabold text-sm sm:text-base text-white truncate">
              {selectedGroup === 'ALL'
                ? t('live.allChannels')
                : selectedGroup === 'FAVORITES'
                ? t('live.favorites')
                : selectedGroup === 'SEARCH'
                ? t('common.search')
                : selectedGroup}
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
              renderItem={(ch, idx, isIndexMatch) => (
                <ChannelListRow
                  key={ch.id}
                  channel={ch}
                  idx={idx}
                  itemHeight={itemHeight}
                  isFav={favSet.has(ch.id)}
                  isPlayingNow={previewChannel ? ch.id === previewChannel.id : false}
                  isLocked={isCategoryLocked(ch.group)}
                  isFocused={isIndexMatch && activePane === 'channels'}
                  isParked={isIndexMatch && activePane !== 'channels'}
                  isMovingChannel={moveTarget?.kind === 'channel' && moveTarget.channelId === ch.id}
                  canDragChannel={canDragChannel}
                  pinLabel={pinRequiredLabel}
                  uhdLabel={uhd4kLabel}
                  recLabel={recLabel}
                  onRowClick={handleChannelRowClickStable}
                  onToggleFavorite={onToggleFavorite}
                  onDragStart={handleChannelDragStartStable}
                  onDragOver={handleChannelDragOverStable}
                  onDrop={handleChannelDropStable}
                  onDragEnd={handleDragEndStable}
                />
              )}
            />
          )}
        </div>
      </div>

      {/* =========================================================================
          COLUMN 3: Stream Preview & EPG Schedule (flex-1 main right pane, #0b0e16)
          ========================================================================= */}
      <div
        data-tv-pane="content"
        className="flex-1 bg-[#0b0e16] p-3.5 flex flex-col min-w-[20rem] overflow-hidden"
      >
        {/* Top 4 Color-Key Remote Action Dock */}
        <div className="flex flex-col gap-2 pb-2.5 border-b border-white/10 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0e121c] border border-white/10 shadow-inner w-full">
            {unlockedCategories.size > 0 && onRelockGroups && (
              <button
                type="button"
                onClick={() => {
                  onRelockGroups();
                  setUnlockedCategories(new Set());
                  showTransientToast(t('live.relockedToast'));
                }}
                aria-label={t('live.relockNow')}
                className="tv-focusable col-span-2 flex items-center justify-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-400/35 hover:bg-rose-500/25 text-xs font-bold text-rose-200 transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('live.relockNow')}</span>
              </button>
            )}
            {/* Red: Sort */}
            <button
              type="button"
              onClick={triggerSortCycle}
              className="flex items-center space-x-2 px-2.5 py-1.5 rounded-lg bg-[#151924] hover:bg-[#1c2231] border border-white/8 hover:border-white/20 text-xs font-bold text-zinc-200 transition-colors cursor-pointer min-w-0"
            >
              <span className="w-1.5 h-3.5 rounded-full bg-rose-500 shrink-0" />
              <span className="truncate">
                {t('live.sortKey')}:{' '}
                {sortBy === 'default' ? 'Playlist' : sortBy === 'name' ? 'A–Z' : t('common.uhd4k')}
              </span>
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
              className={`flex items-center space-x-2 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer min-w-0 ${
                activePane === 'categories'
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-white'
                  : 'bg-[#151924] hover:bg-[#1c2231] border-white/8 hover:border-white/20 text-zinc-200'
              }`}
            >
              <span className="w-1.5 h-3.5 rounded-full bg-emerald-400 shrink-0" />
              <span className="truncate">{t('live.categoryKey')}</span>
            </button>

            {/* Yellow: Favorites */}
            <button
              type="button"
              onClick={() => {
                if (focusedChannel) onToggleFavorite(focusedChannel.id);
              }}
              className="flex items-center space-x-2 px-2.5 py-1.5 rounded-lg bg-[#151924] hover:bg-[#1c2231] border border-white/8 hover:border-white/20 text-xs font-bold text-zinc-200 transition-colors cursor-pointer min-w-0"
            >
              <span className="w-1.5 h-3.5 rounded-full bg-amber-400 shrink-0" />
              <span className="truncate">{t('live.favoritesKey')}</span>
            </button>

            {/* Blue: Move (Reorder Categories & Channels) */}
            <button
              type="button"
              onClick={() => {
                globalRemote.clearVisualFocus();
                toggleOrCommitMove();
              }}
              className={`flex items-center space-x-2 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer min-w-0 ${
                moveTarget
                  ? 'bg-sky-500/25 border-sky-400/60 text-sky-100 ring-1 ring-sky-400'
                  : 'bg-[#151924] hover:bg-[#1c2231] border-white/8 hover:border-white/20 text-zinc-200'
              }`}
            >
              <span className="w-1.5 h-3.5 rounded-full bg-sky-400 shrink-0" />
              <span className="truncate">{moveTarget ? 'Save Position' : 'Move'}</span>
            </button>
          </div>
        </div>

        {/* 16:9 Stream Preview Box (Plays ONLY explicitly selected/playing channel; Mute & Expand reachable via arrows) */}
        <div
          data-tv-pane="preview"
          className={`relative aspect-video w-full h-[12.75rem] max-h-[12.75rem] rounded-xl overflow-hidden border shadow-xl shrink-0 mt-2.5 ${
            showLivePreview && previewChannel && !isPreviewLocked ? 'bg-transparent' : 'bg-black'
          } ${
            activePane === 'preview' ? 'border-[var(--tv-accent)]' : 'border-white/10'
          }`}
        >
          {/* Underlying <video> surface kept mounted & absolutely positioned for Chromium 53 aspect-video::before compatibility */}
          <video
            ref={previewVideoRef}
            muted={previewMuted}
            playsInline
            autoPlay
            className={`absolute inset-0 w-full h-full object-cover ${
              showLivePreview && previewChannel && !isPreviewLocked ? 'block' : 'hidden'
            }`}
          />

          {previewChannel && isPreviewLocked ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 bg-[#10131e] text-center">
              <Lock className="w-10 h-10 text-amber-400 mb-2" />
              <h4 className="text-base font-black text-white">{t('live.protectedStream')}</h4>
              <p className="text-sm text-zinc-400 mt-1 max-w-xs">{t('pin.lockedChannelDesc')}</p>
              <button
                type="button"
                onClick={() => {
                  setPendingLockTarget(previewChannel.group);
                  setIsPinModalOpen(true);
                }}
                className="mt-3 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-black text-sm"
              >
                {t('live.unlockPrompt')}
              </button>
            </div>
          ) : !showLivePreview || !previewChannel ? (
            <div
              onClick={() => {
                if (focusedChannel) tuneChannel(focusedChannel);
              }}
              className="absolute inset-0 flex flex-col items-center justify-center p-4 bg-[#0d111b] text-center cursor-pointer"
            >
              <Radio className="w-8 h-8 text-zinc-500 mb-2 stroke-[1.6]" />
              <span className="text-sm font-extrabold text-zinc-200 tracking-tight">
                {t('live.streamPreview')}
              </span>
              <span className="text-xs text-zinc-400 mt-1">
                {t('live.selectChannelToWatch')}
              </span>
            </div>
          ) : (
            <>
              {isPreviewRadio && (
                <div className="absolute inset-0 pointer-events-none">
                  <RadioStageView
                    channel={previewChannel}
                    styleId={settings?.radioInterface || 'vinyl_studio'}
                    visualizerActive={settings?.radioVisualizerActive !== false}
                    isPlaying={previewStatus === 'playing'}
                    status={previewStatus}
                    variant="preview"
                  />
                </div>
              )}
              <div className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-md bg-black/75 text-xs font-bold text-zinc-200 border border-white/12 pointer-events-none truncate max-w-[60%]">
                {t('live.streamPreview')} · {previewChannel.name}
              </div>
              {(previewStatus === 'loading' || previewStatus === 'buffering') && (
                <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-md bg-black/80 border border-white/12 text-xs font-semibold text-zinc-200 flex items-center space-x-2 pointer-events-none">
                  <span
                    className="w-3 h-3 rounded-full border-2 animate-spin shrink-0"
                    style={{
                      borderColor: 'rgba(255, 255, 255, 0.22)',
                      borderTopColor: 'var(--tv-accent)',
                    }}
                  />
                  <span>{t('live.connecting')}</span>
                </div>
              )}
              {(previewStatus === 'offline' || previewStatus === 'error') && (
                <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-md bg-black/85 border border-rose-400/35 text-xs font-semibold text-rose-200 pointer-events-none">
                  {t('live.streamUnavailable')}
                </div>
              )}
              <div
                onClick={() => tuneChannel(previewChannel)}
                className="absolute inset-0 cursor-pointer"
              />
            </>
          )}

          {/* Always-accessible Mute & Expand Preview Controls (reachable via RIGHT from Channels) */}
          {!(previewChannel && isPreviewLocked) && (
            <div className="absolute top-2.5 right-2.5 z-10 flex items-center space-x-2 opacity-100">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setPreviewBtnIndex(0);
                  setActivePane('preview');
                  setPreviewMuted((m) => !m);
                }}
                className={`p-2 rounded-lg border cursor-pointer transition-colors ${
                  activePane === 'preview' && previewBtnIndex === 0
                    ? 'bg-[var(--tv-accent)] text-black border-white ring-2 ring-white shadow-lg font-black opacity-100'
                    : 'bg-black/75 hover:bg-black/95 text-white border-white/15 opacity-100'
                }`}
                title={previewMuted ? t('live.unmute') : t('live.mute')}
                aria-label={previewMuted ? t('live.unmute') : t('live.mute')}
              >
                {previewMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setPreviewBtnIndex(1);
                  setActivePane('preview');
                  const target = previewChannel || focusedChannel;
                  if (target) tuneChannel(target);
                }}
                className={`p-2 rounded-lg border cursor-pointer transition-colors ${
                  activePane === 'preview' && previewBtnIndex === 1
                    ? 'bg-[var(--tv-accent)] text-black border-white ring-2 ring-white shadow-lg font-black opacity-100'
                    : 'bg-black/75 hover:bg-black/95 text-white border-white/15 opacity-100'
                }`}
                title={t('live.fullscreen')}
                aria-label={t('live.fullscreen')}
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Collision-Proof Channel Banner directly beneath preview */}
        {focusedChannel && (
          <div className="mt-2.5 px-3.5 py-2.5 rounded-xl bg-[#131722] border border-white/10 flex items-center space-x-3 shrink-0 min-w-0">
            <ChannelLogo
              channelName={focusedChannel.name}
              logoUrl={focusedChannel.logo}
              size="sm"
            />
            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="flex items-baseline space-x-2 min-w-0">
                <span className="font-mono text-sm font-black text-amber-400 shrink-0">
                  #{focusedChannel.num}
                </span>
                <h3 className="text-base font-extrabold text-white truncate min-w-0 flex-1">
                  {focusedChannel.name}
                </h3>
              </div>
              <div className="flex items-center space-x-2 mt-0.5 min-w-0 text-xs font-semibold text-zinc-400">
                <span className="truncate min-w-0">
                  {normalizeGroupName(focusedChannel.group)}
                </span>
                {focusedTech?.resLabel && (
                  <>
                    <span className="text-white/25 shrink-0">·</span>
                    <span className="px-1.5 py-0 rounded bg-purple-500/15 border border-purple-400/30 font-mono text-xs font-bold text-purple-200 shrink-0">
                      {focusedTech.resLabel}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Schedule Section Header */}
        <div className="flex items-center justify-between mt-3 mb-2 px-1 shrink-0 gap-2">
          <div className="flex items-center space-x-2 text-xs font-black uppercase tracking-wider text-zinc-300 truncate min-w-0">
            {activePane === 'epg' && (
              <span className="w-2 h-2 rounded-full bg-[var(--tv-accent)] shrink-0" />
            )}
            <TvGuideIcon className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
            <span className="truncate">{t('live.programSchedule')}</span>
          </div>
          {daySchedule.length > 0 && (
            <span className="text-xs font-mono text-zinc-400 font-bold shrink-0">
              {t('live.today')}
            </span>
          )}
        </div>

        {/* Genuine Stacked Timeline OR Calm Empty-Guide Card */}
        <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-0" data-tv-pane="epg">
          {daySchedule.length === 0 ? (
            <div className="rounded-2xl bg-[#111520] border border-white/8 px-5 py-6 flex flex-col items-center justify-center text-center">
              <div className="w-11 h-11 rounded-2xl bg-white/6 border border-white/10 flex items-center justify-center text-zinc-400 mb-2.5">
                <TvGuideIcon className="w-6 h-6" />
              </div>
              <div className="text-sm font-extrabold text-zinc-200">
                {t('live.noProgramGuide')}
              </div>
              <p className="text-xs text-zinc-400 mt-1 max-w-[22rem]">
                {t('live.noProgramGuideDesc')}
              </p>
            </div>
          ) : (
            daySchedule.map((prog, pIdx) => {
              const isEpgFocused = activePane === 'epg' && epgIndex === pIdx;
              const showDesc = Boolean(prog.description && (prog.isLive || isEpgFocused));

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
                      ? '0 0 0 2px #ffffff, 0 4px 14px var(--tv-accent-glow)'
                      : undefined,
                  }}
                  className={`px-3.5 py-2.5 rounded-xl border cursor-pointer transition-colors duration-75 min-w-0 ${
                    isEpgFocused
                      ? 'bg-[#1b2234] border-white text-white'
                      : prog.isLive
                      ? 'bg-[#151b29] border-emerald-500/35 text-white'
                      : 'bg-[#111520] border-white/6 text-zinc-200 hover:bg-[#161b29] hover:border-white/15'
                  }`}
                >
                  {/* Row 1: Monospace Time Range + Concise LIVE / NEXT Pill */}
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="font-mono text-xs font-bold text-zinc-300 truncate">
                      {prog.startStr} – {prog.endStr}
                    </span>

                    {prog.isLive ? (
                      <span
                        className="inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-black uppercase tracking-wider shrink-0"
                        title={t('live.liveNow')}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                        <span>{t('common.live')}</span>
                      </span>
                    ) : prog.isNext ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-300 text-xs font-black uppercase tracking-wider shrink-0">
                        NEXT
                      </span>
                    ) : null}
                  </div>

                  {/* Row 2: 100%-Width Program Title (Zero Horizontal Collision) */}
                  <div className="mt-1 text-sm sm:text-base font-extrabold text-white truncate min-w-0">
                    {prog.title}
                  </div>

                  {/* Row 3: 1-Line Synopsis ONLY on Live or Focused Card */}
                  {showDesc && (
                    <p className="mt-0.5 text-xs text-zinc-400 truncate min-w-0">
                      {prog.description}
                    </p>
                  )}

                  {/* Row 4: Subtle Live Progress Hairline */}
                  {prog.isLive && (
                    <div className="mt-2 w-full h-1 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-400"
                        style={{ width: `${prog.progressPct}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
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
          setPendingDialChannel(null);
        }}
        onSuccess={() => {
          const outcome = applyLiveCategoryPinUnlock({
            pendingLockTarget,
            pendingDialChannel,
          });
          if (outcome.unlockGroup) {
            setUnlockedCategories((prev) =>
              prev.has(outcome.unlockGroup!) ? prev : new Set([...prev, outcome.unlockGroup!])
            );
            onUnlockGroup?.(outcome.unlockGroup);
          }
          if (outcome.playChannel) {
            destroyPreviewEngine();
            onSelectChannel(outcome.playChannel, true, true);
          } else if (outcome.revealGroup) {
            setSelectedGroup(outcome.revealGroup);
            setFocusedIndex(0);
            setActivePane('channels');
            globalRemote.clearVisualFocus();
            showTransientToast(t('live.categoryUnlockedToast', { category: outcome.revealGroup }));
          }
          setIsPinModalOpen(false);
          setPendingLockTarget(null);
          setPendingDialChannel(null);
        }}
        correctPin={settings?.parentalPin || '0000'}
        targetName={
          pendingLockTarget
            ? `${t('live.categoryKey')}: ${pendingLockTarget}`
            : t('pin.protectedChannel')
        }
        description={
          pendingLockTarget && !pendingDialChannel
            ? t('pin.lockedCategoryDesc')
            : t('pin.lockedChannelDesc')
        }
      />
    </div>
  );
};
