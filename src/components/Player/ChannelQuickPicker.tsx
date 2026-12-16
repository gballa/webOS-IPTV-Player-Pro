import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { X, Heart, Lock } from 'lucide-react';
import { Channel, PlaylistSource, AppSettings } from '../../types/iptv';
import { StorageService } from '../../services/StorageService';
import { ParentalService } from '../../services/ParentalService';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { VirtualList } from '../Common/VirtualList';
import { ChannelLogo } from '../Common/ChannelLogo';
import { TvLiveIcon } from '../Common/TvAppIcons';
import { useTranslation } from '../../i18n';

export interface ChannelQuickPickerProps {
  isOpen: boolean;
  onClose: () => void;
  channels: Channel[];
  playlists?: PlaylistSource[];
  settings?: AppSettings;
  unlockedGroups?: ReadonlySet<string>;
  onRequestUnlockGroup?: (groupName: string) => void;
  currentChannelId: string;
  onSelectChannel: (channel: Channel) => void;
  favoriteIds: string[];
}

export function normalizeQuickPickerGroup(raw?: string): string {
  return (raw || 'General').trim() || 'General';
}

export function buildQuickPickerGroups(params: {
  channels: Channel[];
  favoriteIds: Iterable<string>;
  playlists?: PlaylistSource[];
  customCategoryOrder?: string[];
  settings?: AppSettings;
  unlockedGroups?: ReadonlySet<string>;
}): {
  groups: string[];
  counts: Map<string, number>;
  favSet: Set<string>;
} {
  const {
    channels,
    favoriteIds,
    playlists,
    customCategoryOrder = [],
    settings,
    unlockedGroups,
  } = params;
  const favSet = favoriteIds instanceof Set ? favoriteIds : new Set(favoriteIds);
  const hideLocked = Boolean(settings?.parentalControlActive && settings?.hideLockedContent);

  const counts = new Map<string, number>();
  let totalVisible = 0;
  let favCount = 0;

  for (let i = 0; i < channels.length; i++) {
    const ch = channels[i];
    const g = normalizeQuickPickerGroup(ch.group);
    const catLocked = ParentalService.isCategoryLocked(g, settings, unlockedGroups);
    if (hideLocked && catLocked) continue;

    counts.set(g, (counts.get(g) || 0) + 1);

    if (!ParentalService.isChannelLocked(ch, settings, unlockedGroups)) {
      totalVisible++;
      if (favSet.has(ch.id)) favCount++;
    }
  }

  counts.set('ALL', totalVisible);
  counts.set('FAVORITES', favCount);

  const isReserved = (k: string) => k === 'ALL' || k === 'FAVORITES';
  const seen = new Set<string>();
  const initialOrder: string[] = [];

  // 1. Authoritative Xtream provider liveCategoryOrder
  if (Array.isArray(playlists)) {
    for (let i = 0; i < playlists.length; i++) {
      const p = playlists[i];
      if (p.type === 'xtream' && Array.isArray(p.liveCategoryOrder)) {
        for (let j = 0; j < p.liveCategoryOrder.length; j++) {
          const cat = (p.liveCategoryOrder[j] || '').trim();
          if (cat && !isReserved(cat) && counts.has(cat) && !seen.has(cat)) {
            seen.add(cat);
            initialOrder.push(cat);
          }
        }
      }
    }
  }

  // 2. Remaining groups in exact natural appearance order
  counts.forEach((_cnt, groupKey) => {
    if (!isReserved(groupKey) && !seen.has(groupKey)) {
      seen.add(groupKey);
      initialOrder.push(groupKey);
    }
  });

  // 3. Persisted custom category Move order
  let orderedRealGroups: string[];
  if (customCategoryOrder.length > 0) {
    const placed = new Set<string>();
    orderedRealGroups = [];
    for (let i = 0; i < customCategoryOrder.length; i++) {
      const cat = customCategoryOrder[i];
      if (seen.has(cat) && !placed.has(cat)) {
        placed.add(cat);
        orderedRealGroups.push(cat);
      }
    }
    for (let i = 0; i < initialOrder.length; i++) {
      const cat = initialOrder[i];
      if (!placed.has(cat)) {
        placed.add(cat);
        orderedRealGroups.push(cat);
      }
    }
  } else {
    orderedRealGroups = initialOrder;
  }

  const groups: string[] = ['ALL'];
  if (favCount > 0) {
    groups.push('FAVORITES');
  }
  if (orderedRealGroups.length > 1) {
    groups.push(...orderedRealGroups);
  }

  return { groups, counts, favSet };
}

export function filterQuickPickerChannels(params: {
  channels: Channel[];
  selectedGroup: string;
  favSet: Set<string>;
  settings?: AppSettings;
  unlockedGroups?: ReadonlySet<string>;
}): Channel[] {
  const { channels, selectedGroup, favSet, settings, unlockedGroups } = params;

  if (
    selectedGroup !== 'ALL' &&
    selectedGroup !== 'FAVORITES' &&
    ParentalService.isCategoryLocked(selectedGroup, settings, unlockedGroups)
  ) {
    return [];
  }

  return channels.filter((ch) => {
    if (ParentalService.isChannelLocked(ch, settings, unlockedGroups)) return false;
    const g = normalizeQuickPickerGroup(ch.group);
    if (selectedGroup === 'FAVORITES') return favSet.has(ch.id);
    if (selectedGroup !== 'ALL') return g === selectedGroup;
    return true;
  });
}

export function resolveInitialQuickPickerState(params: {
  channels: Channel[];
  currentChannelId: string;
  groups: string[];
  favSet: Set<string>;
  settings?: AppSettings;
  unlockedGroups?: ReadonlySet<string>;
}): { selectedGroup: string; focusedIndex: number } {
  const { channels, currentChannelId, groups, favSet, settings, unlockedGroups } = params;
  const activeCh = channels.find((c) => c.id === currentChannelId);
  const preferredGroup = activeCh ? normalizeQuickPickerGroup(activeCh.group) : 'ALL';
  const selectedGroup =
    groups.includes(preferredGroup) &&
    !ParentalService.isCategoryLocked(preferredGroup, settings, unlockedGroups)
      ? preferredGroup
      : 'ALL';

  const list = filterQuickPickerChannels({ channels, selectedGroup, favSet, settings, unlockedGroups });
  const idx = list.findIndex((c) => c.id === currentChannelId);
  return {
    selectedGroup,
    focusedIndex: idx >= 0 ? idx : 0,
  };
}

export const ChannelQuickPicker: React.FC<ChannelQuickPickerProps> = React.memo(({
  isOpen,
  onClose,
  channels,
  playlists,
  settings,
  unlockedGroups,
  onRequestUnlockGroup,
  currentChannelId,
  onSelectChannel,
  favoriteIds,
}) => {
  const { t, formatNumber } = useTranslation();
  const [rootFs, setRootFs] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return isNaN(fs) || fs <= 0 ? 25.34 : fs;
    }
    return 25.34;
  });
  const [listViewportHeight, setListViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(360, window.innerHeight - 180) : 620
  );
  const [customCatOrder, setCustomCatOrder] = useState<string[]>(() =>
    StorageService.getCustomCategoryOrder()
  );
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [focusedIndex, setFocusedIndex] = useState<number>(0);

  const listContainerRef = useRef<HTMLDivElement>(null);
  const pillRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const wasOpenRef = useRef<boolean>(false);

  const { groups, favSet } = useMemo(
    () =>
      buildQuickPickerGroups({
        channels,
        favoriteIds,
        playlists,
        customCategoryOrder: customCatOrder,
        settings,
        unlockedGroups,
      }),
    [channels, favoriteIds, playlists, customCatOrder, settings, unlockedGroups]
  );

  const filteredChannels = useMemo(
    () =>
      filterQuickPickerChannels({
        channels,
        selectedGroup,
        favSet,
        settings,
        unlockedGroups,
      }),
    [channels, selectedGroup, favSet, settings, unlockedGroups]
  );

  const isSelectedGroupLocked =
    selectedGroup !== 'ALL' &&
    selectedGroup !== 'FAVORITES' &&
    ParentalService.isCategoryLocked(selectedGroup, settings, unlockedGroups);

  // Sync root font-size and dynamic VirtualList viewport height (Chromium 53+ safe)
  useEffect(() => {
    if (!isOpen) return;

    const measure = () => {
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (!isNaN(fs) && fs > 0) {
        setRootFs(fs);
      }
      const el = listContainerRef.current;
      if (el && el.clientHeight > 0) {
        setListViewportHeight(el.clientHeight);
      } else if (typeof window !== 'undefined') {
        setListViewportHeight(Math.max(360, window.innerHeight - 180));
      }
    };

    measure();
    const rafId = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && listContainerRef.current) {
      observer = new ResizeObserver(() => measure());
      observer.observe(listContainerRef.current);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measure);
      if (observer) observer.disconnect();
    };
  }, [isOpen, groups.length]);

  // Hydrate initial group & focused channel synchronously when drawer opens
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      globalRemote.clearVisualFocus();
      const latestOrder = StorageService.getCustomCategoryOrder();
      setCustomCatOrder(latestOrder);

      const built = buildQuickPickerGroups({
        channels,
        favoriteIds,
        playlists,
        customCategoryOrder: latestOrder,
        settings,
        unlockedGroups,
      });
      const initial = resolveInitialQuickPickerState({
        channels,
        currentChannelId,
        groups: built.groups,
        favSet: built.favSet,
        settings,
        unlockedGroups,
      });
      setSelectedGroup(initial.selectedGroup);
      setFocusedIndex(initial.focusedIndex);
    } else if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
    }
  }, [isOpen, channels, favoriteIds, playlists, settings, unlockedGroups, currentChannelId]);

  // Keep selectedGroup valid if catalog or favorites mutate while open
  useEffect(() => {
    if (!isOpen) return;
    if (!groups.includes(selectedGroup)) {
      setSelectedGroup('ALL');
      setFocusedIndex(0);
    }
  }, [isOpen, groups, selectedGroup]);

  // Clamp focusedIndex safely
  useEffect(() => {
    setFocusedIndex((prev) => Math.min(prev, Math.max(0, filteredChannels.length - 1)));
  }, [filteredChannels.length]);

  // Scroll active category pill into view safely on Chromium 53+
  useEffect(() => {
    if (!isOpen || groups.length <= 1) return;
    const activeGroupIdx = groups.indexOf(selectedGroup);
    if (activeGroupIdx < 0) return;
    const pillEl = pillRefs.current[activeGroupIdx];
    if (pillEl) {
      try {
        pillEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } catch {
        pillEl.scrollIntoView(false);
      }
    }
  }, [isOpen, groups, selectedGroup]);

  const selectGroupAt = useCallback(
    (gIdx: number) => {
      if (gIdx < 0 || gIdx >= groups.length) return;
      globalRemote.clearVisualFocus();
      const nextGroup = groups[gIdx];
      setSelectedGroup(nextGroup);
      const nextList = filterQuickPickerChannels({
        channels,
        selectedGroup: nextGroup,
        favSet,
        settings,
        unlockedGroups,
      });
      const activeIdx = nextList.findIndex((c) => c.id === currentChannelId);
      setFocusedIndex(activeIdx >= 0 ? activeIdx : 0);
    },
    [groups, channels, favSet, settings, unlockedGroups, currentChannelId]
  );

  // Live state snapshot ref for zero-churn priority remote key listener
  const stateRef = useRef({
    groups,
    selectedGroup,
    isSelectedGroupLocked,
    filteredChannels,
    focusedIndex,
    selectGroupAt,
    onRequestUnlockGroup,
    onSelectChannel,
    onClose,
  });
  stateRef.current = {
    groups,
    selectedGroup,
    isSelectedGroupLocked,
    filteredChannels,
    focusedIndex,
    selectGroupAt,
    onRequestUnlockGroup,
    onSelectChannel,
    onClose,
  };

  useEffect(() => {
    if (!isOpen) return;

    const consumeEvent = (event: RemoteEvent) => {
      event.stopDefaultNavigation?.();
      event.stopPropagation?.();
      event.originalEvent?.preventDefault?.();
      event.originalEvent?.stopPropagation?.();
    };

    const handleRemote = (event: RemoteEvent) => {
      const s = stateRef.current;

      switch (event.action) {
        case 'UP':
          consumeEvent(event);
          globalRemote.clearVisualFocus();
          setFocusedIndex((prev) => Math.max(0, prev - 1));
          break;

        case 'DOWN':
          consumeEvent(event);
          globalRemote.clearVisualFocus();
          setFocusedIndex((prev) => Math.min(Math.max(0, s.filteredChannels.length - 1), prev + 1));
          break;

        case 'CH_UP':
          consumeEvent(event);
          globalRemote.clearVisualFocus();
          setFocusedIndex((prev) => Math.max(0, prev - 10));
          break;

        case 'CH_DOWN':
          consumeEvent(event);
          globalRemote.clearVisualFocus();
          setFocusedIndex((prev) => Math.min(Math.max(0, s.filteredChannels.length - 1), prev + 10));
          break;

        case 'LEFT':
          consumeEvent(event);
          if (s.groups.length > 1) {
            const curIdx = Math.max(0, s.groups.indexOf(s.selectedGroup));
            const nextIdx = (curIdx - 1 + s.groups.length) % s.groups.length;
            s.selectGroupAt(nextIdx);
          }
          break;

        case 'RIGHT':
          consumeEvent(event);
          if (s.groups.length > 1) {
            const curIdx = Math.max(0, s.groups.indexOf(s.selectedGroup));
            const nextIdx = (curIdx + 1) % s.groups.length;
            s.selectGroupAt(nextIdx);
          }
          break;

        case 'ENTER': {
          consumeEvent(event);
          if (s.isSelectedGroupLocked) {
            s.onRequestUnlockGroup?.(s.selectedGroup);
            break;
          }
          const ch = s.filteredChannels[s.focusedIndex];
          if (ch) {
            s.onSelectChannel(ch);
            s.onClose();
          }
          break;
        }

        case 'BACK':
          consumeEvent(event);
          s.onClose();
          break;
      }
    };

    const unsubscribe = globalRemote.subscribe(handleRemote, true);

    const handleKeyDown = (e: KeyboardEvent) => {
      const len = stateRef.current.filteredChannels.length;
      if (len === 0) return;
      if (e.key === 'PageUp') {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex((prev) => Math.max(0, prev - 10));
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex((prev) => Math.min(len - 1, prev + 10));
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex(Math.max(0, len - 1));
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unsubscribe();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const itemHeight = Math.max(74, Math.min(248, Math.round(rootFs * 4.2)));

  return (
    <div
      data-tv-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label={t('player.channelsBtn')}
      className="fixed inset-0 z-50 select-none"
      onClick={onClose}
      style={{
        background:
          'linear-gradient(to right, rgba(6, 8, 14, 0.88) 0%, rgba(6, 8, 14, 0.42) 46%, rgba(6, 8, 14, 0.08) 100%)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fixed top-3.5 bottom-3.5 left-3.5 w-[clamp(23rem,33vw,30rem)] rounded-2xl bg-[#0c0f17] border border-white/12 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#0e121c] border-b border-white/10 flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center space-x-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-400 shrink-0">
              <TvLiveIcon className="w-5 h-5" />
            </div>
            <h3 className="text-base font-extrabold text-white truncate min-w-0">
              {t('player.channelsBtn')}
            </h3>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-300 font-mono text-xs font-bold shrink-0">
              {formatNumber(filteredChannels.length)}
            </span>
          </div>

          <button
            type="button"
            tabIndex={-1}
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-zinc-200 hover:text-white shrink-0 cursor-pointer transition-colors duration-75"
            title={t('common.close')}
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Concise Category Quick-Filter Strip (Switchable via LEFT / RIGHT) */}
        {groups.length > 1 && (
          <div
            className="px-3 py-2 bg-[#0e121c]/80 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto shrink-0"
            style={{ scrollbarWidth: 'none' }}
          >
            {groups.map((grp, gIdx) => {
              const isSelected = grp === selectedGroup;
              const isGrpLocked =
                grp !== 'ALL' &&
                grp !== 'FAVORITES' &&
                ParentalService.isCategoryLocked(grp, settings, unlockedGroups);
              const label =
                grp === 'ALL'
                  ? 'All'
                  : grp === 'FAVORITES'
                  ? t('live.favorites')
                  : grp;

              return (
                <button
                  key={grp}
                  ref={(el) => {
                    pillRefs.current[gIdx] = el;
                  }}
                  type="button"
                  tabIndex={-1}
                  onClick={() => selectGroupAt(gIdx)}
                  style={{
                    background: isSelected
                      ? 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)'
                      : undefined,
                  }}
                  className={`px-3 py-1.5 rounded-xl border text-xs whitespace-nowrap shrink-0 flex items-center space-x-1.5 cursor-pointer transition-colors duration-75 ${
                    isSelected
                      ? 'border-white text-black font-black shadow-md'
                      : 'bg-[#161b28] hover:bg-[#1d2334] border-white/10 text-zinc-300 font-bold'
                  }`}
                >
                  {grp === 'FAVORITES' && (
                    <Heart
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isSelected ? 'fill-black text-black' : 'fill-rose-500 text-rose-500'
                      }`}
                    />
                  )}
                  {isGrpLocked && (
                    <Lock
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isSelected ? 'text-black' : 'text-amber-400'
                      }`}
                    />
                  )}
                  <span className="max-w-[10rem] truncate">{label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Non-Clipping Virtualized Channel List */}
        <div
          ref={listContainerRef}
          className="flex-1 min-h-0 overflow-hidden"
          style={{ contain: 'strict' }}
        >
          {isSelectedGroupLocked ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-400 mb-3">
                <Lock className="w-6 h-6" />
              </div>
              <p className="text-sm font-extrabold text-white">
                {t('player.lockedCategoryPrompt')}
              </p>
              <p className="text-xs text-zinc-400 mt-1">{selectedGroup}</p>
              {onRequestUnlockGroup && (
                <button
                  type="button"
                  onClick={() => onRequestUnlockGroup(selectedGroup)}
                  className="mt-4 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black cursor-pointer"
                >
                  {t('live.unlockPrompt')}
                </button>
              )}
            </div>
          ) : filteredChannels.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
              <TvLiveIcon className="w-9 h-9 text-zinc-500 mb-2" />
              <p className="text-sm font-bold text-zinc-200">{t('live.noChannelsTitle')}</p>
            </div>
          ) : (
            <VirtualList
              items={filteredChannels}
              itemHeight={itemHeight}
              viewportHeight={listViewportHeight}
              overscan={2}
              maxDomNodes={15}
              focusedIndex={focusedIndex}
              getItemKey={(ch) => ch.id}
              renderItem={(ch, idx, isFocused) => {
                const isCurrent = ch.id === currentChannelId;
                const isFav = favSet.has(ch.id);
                const showGroupSub = selectedGroup === 'ALL' || selectedGroup === 'FAVORITES';

                return (
                  <div
                    style={{ height: `${itemHeight}px` }}
                    className="px-2.5 py-1 box-border w-full"
                  >
                    <div
                      onClick={() => {
                        onSelectChannel(ch);
                        onClose();
                      }}
                      style={{
                        background: isFocused
                          ? 'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)'
                          : undefined,
                        boxShadow: isFocused
                          ? '0 0 0 2px #ffffff, 0 4px 14px rgba(245, 158, 11, 0.35)'
                          : undefined,
                      }}
                      className={`w-full h-full box-border rounded-xl px-3 flex items-center justify-between border cursor-pointer select-none overflow-hidden min-w-0 ${
                        isFocused
                          ? 'border-white text-black font-black shadow-lg'
                          : isCurrent
                          ? 'bg-amber-500/12 border-amber-400/50 text-white'
                          : 'bg-[#151924] border-white/8 text-zinc-100 hover:bg-[#1b2130] hover:border-white/20'
                      }`}
                    >
                      {/* Left: Compact Number + ChannelLogo + 1-line Name (+ subtle group only in All/Favorites) */}
                      <div className="flex items-center space-x-2.5 min-w-0 flex-1 pr-2">
                        <span
                          className={`w-9 font-mono text-xs font-black text-right shrink-0 ${
                            isFocused ? 'text-black' : 'text-amber-400'
                          }`}
                        >
                          {ch.num || idx + 1}
                        </span>
                        <ChannelLogo channelName={ch.name} logoUrl={ch.logo} size="sm" />
                        <div className="min-w-0 flex-1 overflow-hidden">
                          <div
                            className={`text-sm leading-tight truncate ${
                              isFocused ? 'text-black font-black' : 'text-white font-bold'
                            }`}
                          >
                            {ch.name}
                          </div>
                          {showGroupSub && (
                            <div
                              className={`text-xs leading-tight truncate mt-0.5 font-semibold ${
                                isFocused ? 'text-black/75' : 'text-zinc-400'
                              }`}
                            >
                              {normalizeQuickPickerGroup(ch.group)}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right: Concise Status Badges (NOW pill + 4K + Favorite Heart) */}
                      <div className="flex items-center space-x-1.5 shrink-0">
                        {isCurrent ? (
                          <span
                            className={`px-2 py-0.5 rounded-md text-xs font-black uppercase tracking-wide flex items-center space-x-1 shrink-0 ${
                              isFocused
                                ? 'bg-black/85 text-amber-300'
                                : 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-300'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                isFocused ? 'bg-amber-300' : 'bg-emerald-400'
                              }`}
                            />
                            <span>{t('player.nowBadge')}</span>
                          </span>
                        ) : ch.resolution === '4K' ? (
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-xs font-black shrink-0 ${
                              isFocused
                                ? 'bg-black text-amber-300'
                                : 'bg-purple-600/30 border border-purple-500/40 text-purple-300'
                            }`}
                          >
                            {t('common.uhd4k')}
                          </span>
                        ) : null}

                        {isFav && (
                          <Heart
                            className={`w-4 h-4 shrink-0 ${
                              isFocused ? 'fill-black text-black' : 'fill-rose-500 text-rose-500'
                            }`}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
});
