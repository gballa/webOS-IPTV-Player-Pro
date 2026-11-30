import React, { useEffect, useRef } from 'react';
import { Clock, Play, Lock, ChevronRight, Layers } from 'lucide-react';
import {
  TvMoviesIcon,
  TvSeriesIcon,
  TvFavoritesIcon,
  TvSearchIcon,
} from '../Common/TvAppIcons';
import { useTranslation } from '../../i18n';

export type VodCollectionType = 'RECENT' | 'CONTINUE' | 'FAVORITES' | 'GROUP';

export interface VodSidebarEntry {
  id: string;
  kind: 'home' | 'search' | 'collection' | 'group';
  label: string;
  count?: number;
  collection?: VodCollectionType;
  groupName?: string;
  locked?: boolean;
}

export interface VodCategorySidebarProps {
  activeType: 'movie' | 'series';
  headerTitle: string;
  headerCount: number;
  entries: VodSidebarEntry[];
  isSidebarActive: boolean;
  focusedEntryIndex: number;
  activeEntryId: string;
  searchQuery: string;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onSearchChange: (val: string) => void;
  onClearSearch: () => void;
  onSelectEntry: (index: number, jumpToContent: boolean) => void;
  onSearchKeyExit: (moveToContent: boolean) => void;
}

/**
 * Shared 10-Foot Categories & Groups Sidebar used identically by Movies and TV Series.
 * Preserves authentic Xtream / M3U group ordering and 1-to-1 D-pad cursor indexing.
 */
export const VodCategorySidebar: React.FC<VodCategorySidebarProps> = React.memo(
  ({
    activeType,
    headerTitle,
    headerCount,
    entries,
    isSidebarActive,
    focusedEntryIndex,
    activeEntryId,
    searchQuery,
    searchInputRef,
    onSearchChange,
    onClearSearch,
    onSelectEntry,
    onSearchKeyExit,
  }) => {
    const { t, formatNumber } = useTranslation();
    const itemRefs = useRef<(HTMLElement | null)[]>([]);

    useEffect(() => {
      if (isSidebarActive) {
        const el = itemRefs.current[focusedEntryIndex];
        if (el) {
          el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
        }
      }
    }, [focusedEntryIndex, isSidebarActive]);

    const firstGroupIdx = entries.findIndex((e) => e.kind === 'group');
    const groupsCount = firstGroupIdx >= 0 ? entries.length - firstGroupIdx : 0;

    const renderEntryIcon = (entry: VodSidebarEntry, isFocused: boolean, isSelected: boolean) => {
      if (entry.kind === 'collection') {
        if (entry.collection === 'RECENT') {
          return <Clock className="w-5 h-5 shrink-0" />;
        }
        if (entry.collection === 'CONTINUE') {
          return <Play className="w-5 h-5 shrink-0" />;
        }
        if (entry.collection === 'FAVORITES') {
          return (
            <TvFavoritesIcon
              className={`w-5 h-5 shrink-0 ${
                isFocused && !isSelected
                  ? 'text-black'
                  : isSelected
                  ? 'text-rose-400'
                  : 'text-rose-400'
              }`}
            />
          );
        }
      }
      if (entry.kind === 'group') {
        if (entry.locked) {
          return (
            <Lock
              className={`w-4 h-4 shrink-0 ${
                isFocused && !isSelected ? 'text-black' : 'text-amber-400'
              }`}
            />
          );
        }
        return (
          <Layers
            className={`w-4.5 h-4.5 shrink-0 ${
              isFocused && !isSelected
                ? 'text-black/80'
                : isSelected
                ? 'text-[var(--tv-accent)]'
                : 'text-zinc-400'
            }`}
          />
        );
      }
      return null;
    };

    return (
      <aside
        data-tv-pane="sidebar"
        aria-label={t('live.categoryKey')}
        className={`w-[22%] min-w-[15.5rem] max-w-[20rem] shrink-0 bg-[#0e111a] flex flex-col overflow-hidden transition-colors border-r ${
          isSidebarActive ? 'border-r-2 border-[var(--tv-accent)]' : 'border-white/10'
        }`}
      >
        {/* Top Active Header Pill */}
        <div
          className={`px-3.5 py-3 border-b shrink-0 flex items-center justify-between gap-2 transition-colors ${
            isSidebarActive
              ? 'bg-[var(--tv-accent-subtle)] border-[var(--tv-accent-border)]'
              : 'bg-[#121622] border-white/10'
          }`}
        >
          <div className="flex items-center space-x-2.5 truncate min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                isSidebarActive
                  ? 'bg-[var(--tv-accent)] text-black border-white'
                  : 'bg-[#181d2a] border-white/10 text-[var(--tv-accent)]'
              }`}
            >
              {activeType === 'movie' ? (
                <TvMoviesIcon className="w-4.5 h-4.5" />
              ) : (
                <TvSeriesIcon className="w-4.5 h-4.5" />
              )}
            </div>
            <span className="font-extrabold text-sm sm:text-base text-white truncate">
              {headerTitle}
            </span>
          </div>
          <span className="text-xs sm:text-sm px-2.5 py-0.5 rounded-md bg-white/10 text-zinc-200 font-mono font-bold shrink-0">
            {formatNumber(headerCount)}
          </span>
        </div>

        {/* Unified Scrollable Entries Stack */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {entries.map((entry, idx) => {
            const isFocused = isSidebarActive && focusedEntryIndex === idx;
            const isSelected = entry.id === activeEntryId;

            if (entry.kind === 'home') {
              return (
                <button
                  key={entry.id}
                  type="button"
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  onClick={() => onSelectEntry(idx, true)}
                  style={
                    isFocused
                      ? {
                          background: 'var(--tv-accent)',
                          boxShadow: '0 0 0 2.5px #ffffff, 0 0 14px var(--tv-accent-glow)',
                        }
                      : undefined
                  }
                  className={`w-full min-h-[3.1rem] px-3.5 py-2.5 rounded-xl border font-bold text-sm flex items-center justify-between cursor-pointer transition-colors gap-2 ${
                    isFocused
                      ? 'text-black font-black border-white z-10'
                      : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-200 hover:text-white'
                  }`}
                >
                  <span className="flex items-center space-x-2 min-w-0">
                    <span>←</span>
                    <span className="truncate">{entry.label}</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-xs font-mono shrink-0 ${
                      isFocused ? 'bg-black/25 text-black font-black' : 'bg-black/40 text-[var(--tv-accent)]'
                    }`}
                  >
                    {t('common.back')}
                  </span>
                </button>
              );
            }

            if (entry.kind === 'search') {
              return (
                <div
                  key={entry.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  onClick={() => searchInputRef.current?.focus()}
                  style={
                    isFocused
                      ? { boxShadow: '0 0 0 2.5px var(--tv-accent), 0 0 14px var(--tv-accent-glow)' }
                      : undefined
                  }
                  className={`relative rounded-xl border transition-colors ${
                    isFocused
                      ? 'bg-[#1b2030] border-white'
                      : 'bg-[#171b26] border-white/15 hover:border-white/25'
                  }`}
                >
                  <TvSearchIcon className="w-5 h-5 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder={entry.label}
                    value={searchQuery}
                    onChange={(e) => onSearchChange(e.target.value)}
                    onFocus={() => onSelectEntry(idx, false)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        e.currentTarget.blur();
                        onSearchKeyExit(false);
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                        onSearchKeyExit(true);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.currentTarget.blur();
                        onClearSearch();
                      }
                    }}
                    className="w-full min-h-[3.1rem] bg-transparent pl-11 pr-9 py-2.5 text-sm sm:text-base font-semibold text-white placeholder-zinc-400 focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClearSearch();
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white text-base font-bold p-1 cursor-pointer"
                      title={t('vod.clearSearch')}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            }

            const showGroupHeader = entry.kind === 'group' && idx === firstGroupIdx;

            return (
              <React.Fragment key={entry.id}>
                {showGroupHeader && (
                  <div className="pt-3 pb-1 px-2 text-xs font-extrabold uppercase tracking-wider text-zinc-300 flex items-center justify-between border-t border-white/10 mt-1">
                    <span className="truncate">{t('live.categoryKey')}</span>
                    <span className="font-mono text-zinc-400 shrink-0">
                      {formatNumber(groupsCount)}
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  onClick={() => onSelectEntry(idx, true)}
                  style={
                    isFocused
                      ? {
                          background: 'var(--tv-accent)',
                          boxShadow: '0 0 0 2.5px #ffffff, 0 0 14px var(--tv-accent-glow)',
                        }
                      : isSelected
                      ? {
                          background: 'var(--tv-accent-subtle)',
                          borderColor: 'var(--tv-accent-border)',
                        }
                      : undefined
                  }
                  className={`w-full min-h-[3.35rem] px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between transition-colors duration-75 cursor-pointer border relative select-none ${
                    isFocused
                      ? 'border-white text-black font-black z-10'
                      : isSelected
                      ? 'text-white font-black shadow-sm'
                      : 'bg-[#171b26] border-white/10 text-zinc-200 hover:border-white/30 hover:text-white font-bold'
                  }`}
                >
                  <div className="flex items-center space-x-2.5 min-w-0 pr-2 flex-1">
                    {isFocused && <ChevronRight className="w-4 h-4 shrink-0 text-black" />}
                    {renderEntryIcon(entry, isFocused, isSelected)}
                    <span className="truncate min-w-0 text-sm sm:text-base">{entry.label}</span>
                  </div>
                  {entry.count !== undefined && (
                    <span
                      className={`text-xs sm:text-sm px-2 py-0.5 rounded font-mono font-bold shrink-0 ${
                        isFocused
                          ? 'bg-black/20 text-black'
                          : isSelected
                          ? 'bg-black/40 text-[var(--tv-accent)]'
                          : 'bg-black/30 text-zinc-300'
                      }`}
                    >
                      {formatNumber(entry.count)}
                    </span>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </aside>
    );
  }
);
