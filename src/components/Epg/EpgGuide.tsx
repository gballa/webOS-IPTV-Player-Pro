import React, { useState, useMemo, useEffect } from 'react';
import { AppSettings, Channel, Program } from '../../types/iptv';
import { Clock, Play, Bell, History, Check, RefreshCw } from 'lucide-react';
import { TvGuideIcon, TvSearchIcon } from '../Common/TvAppIcons';
import { ChannelLogo } from '../Common/ChannelLogo';
import { StorageService } from '../../services/StorageService';
import { ParentalService } from '../../services/ParentalService';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { VirtualList } from '../Common/VirtualList';
import { useTranslation } from '../../i18n';

interface EpgGuideProps {
  channels: Channel[];
  programs: Program[];
  currentChannel: Channel;
  settings?: AppSettings;
  onSelectChannel: (channel: Channel, goFullscreen?: boolean) => void;
  onPlayCatchup?: (program: Program, channel: Channel) => void;
  onRefreshEpg?: () => void;
  isRefreshingEpg?: boolean;
  epgRefreshNotice?: string | null;
  onBackToHome?: () => void;
}

const EMPTY_PROGRAMS: Program[] = [];

/**
 * Returns true only for genuine XMLTV / Xtream EPG programs (strictly rejecting synthetic
 * `prog-gen-*`, `synth-*`, `— Block #N`, `— Live Broadcast`, and `Scheduled Broadcast` items).
 */
export function isGenuineGuideProgram(prog?: Program | null): prog is Program {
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

/**
 * Strips synthetic boilerplate descriptions from EPG items.
 */
export function cleanGuideDescription(description?: string | null): string | null {
  if (!description || typeof description !== 'string') return null;
  const trimmed = description.trim();
  if (!trimmed) return null;
  if (/^Scheduled broadcast on .+ Streamed in /i.test(trimmed)) return null;
  return trimmed;
}

/**
 * Filters an EPG program array down to genuine provider schedule entries.
 */
export function filterGenuineEpgPrograms(programs: readonly Program[]): Program[] {
  const result: Program[] = [];
  for (let i = 0; i < programs.length; i++) {
    const prog = programs[i];
    if (isGenuineGuideProgram(prog)) {
      result.push(prog);
    }
  }
  return result;
}

/**
 * Pre-indexes genuine EPG programs by channelId in O(P) and sorts each channel's
 * schedule chronologically once so switching channels in the EPG is O(1).
 */
export function buildProgramsByChannelMap(programs: readonly Program[]): Map<string, Program[]> {
  const map = new Map<string, Program[]>();
  for (let i = 0; i < programs.length; i++) {
    const prog = programs[i];
    if (!isGenuineGuideProgram(prog)) continue;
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

/**
 * Builds an O(1) channelId -> array index lookup map for virtual list focus & D-pad stepping.
 */
export function buildChannelIndexMap(channels: readonly Channel[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < channels.length; i++) {
    map.set(channels[i].id, i);
  }
  return map;
}

export const EpgGuide: React.FC<EpgGuideProps> = ({
  channels,
  programs,
  currentChannel,
  settings,
  onSelectChannel,
  onPlayCatchup,
  onRefreshEpg,
  isRefreshingEpg = false,
  epgRefreshNotice,
  onBackToHome,
}) => {
  const { t, formatTime: formatLocaleTime, formatNumber } = useTranslation();
  const [selectedChannelId, setSelectedChannelId] = useState(currentChannel.id);
  const [selectedProgram, setSelectedProgram] = useState<Program | null>(null);
  const [reminderSet, setReminderSet] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewportHeight, setViewportHeight] = useState(600);
  const [rootFs, setRootFs] = useState(16);

  useEffect(() => {
    globalRemote.clearVisualFocus();
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        globalRemote.clearVisualFocus();
      });
    });

    const handleResize = () => {
      setViewportHeight(Math.max(400, window.innerHeight - 200));
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (!isNaN(fs) && fs > 0) setRootFs(fs);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  const itemHeight = Math.max(74, Math.min(240, Math.round(rootFs * 4.15)));

  const safeChannels = useMemo(
    () =>
      settings?.parentalControlActive
        ? channels.filter((c) => !ParentalService.isChannelLocked(c, settings))
        : channels,
    [channels, settings]
  );

  const channelById = useMemo(() => {
    const map = new Map<string, Channel>();
    for (let i = 0; i < safeChannels.length; i++) {
      map.set(safeChannels[i].id, safeChannels[i]);
    }
    return map;
  }, [safeChannels]);

  const filteredChannels = useMemo(() => {
    if (!searchQuery.trim()) return safeChannels;
    const q = searchQuery.toLowerCase().trim();
    return safeChannels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.num.toString().includes(q) ||
        c.group.toLowerCase().includes(q)
    );
  }, [safeChannels, searchQuery]);

  const filteredChannelIndexMap = useMemo(
    () => buildChannelIndexMap(filteredChannels),
    [filteredChannels]
  );

  const selectedChannelIndex = useMemo(() => {
    const idx = filteredChannelIndexMap.get(selectedChannelId);
    return idx !== undefined ? idx : -1;
  }, [filteredChannelIndexMap, selectedChannelId]);

  const selectedChannel = channelById.get(selectedChannelId) || safeChannels[0] || channels[0];

  // Pre-index genuine EPG programs once (excluding locked channels) for O(1) lookup
  const safePrograms = useMemo(
    () =>
      settings?.parentalControlActive
        ? programs.filter((p) => channelById.has(p.channelId))
        : programs,
    [programs, channelById, settings?.parentalControlActive]
  );
  const programsByChannel = useMemo(() => buildProgramsByChannelMap(safePrograms), [safePrograms]);

  const channelPrograms = useMemo(
    () => programsByChannel.get(selectedChannelId) || EMPTY_PROGRAMS,
    [programsByChannel, selectedChannelId]
  );

  const programIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < channelPrograms.length; i++) {
      map.set(channelPrograms[i].id, i);
    }
    return map;
  }, [channelPrograms]);

  // Set default program to currently airing program (or null if no genuine EPG)
  useEffect(() => {
    const now = Date.now();
    const current = channelPrograms.find((p) => p.start <= now && p.end > now) || channelPrograms[0];
    if (current) {
      setSelectedProgram(current);
    } else {
      setSelectedProgram(null);
    }
  }, [channelPrograms]);

  // Check if reminder is already set
  useEffect(() => {
    if (selectedProgram) {
      const reminders = StorageService.getReminders();
      setReminderSet(reminders.some((r) => r.id === selectedProgram.id));
    } else {
      setReminderSet(false);
    }
  }, [selectedProgram]);

  const epgNavRef = React.useRef({
    filteredChannels,
    filteredChannelIndexMap,
    selectedChannelId,
    selectedProgram,
    selectedChannel,
    channelPrograms,
    programIndexMap,
    onSelectChannel,
    onPlayCatchup,
    onRefreshEpg,
    onBackToHome,
  });
  epgNavRef.current = {
    filteredChannels,
    filteredChannelIndexMap,
    selectedChannelId,
    selectedProgram,
    selectedChannel,
    channelPrograms,
    programIndexMap,
    onSelectChannel,
    onPlayCatchup,
    onRefreshEpg,
    onBackToHome,
  };

  // Remote key navigation in EPG (mounted once for instant O(1) channel/program stepping)
  useEffect(() => {
    const unsubscribe = globalRemote.subscribe((event: RemoteEvent) => {
      if (document.querySelector('[role="dialog"], [data-tv-modal="true"], .tv-modal-container')) {
        return;
      }

      const s = epgNavRef.current;
      if (document.activeElement?.tagName === 'INPUT') {
        if (event.action === 'DOWN' || event.action === 'ENTER') {
          (document.activeElement as HTMLElement).blur();
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
        } else if (event.action === 'UP' || event.action === 'LEFT' || event.action === 'RIGHT') {
          event.stopDefaultNavigation?.();
        }
        return;
      }

      switch (event.action) {
        case 'RED':
          if (s.onRefreshEpg) {
            s.onRefreshEpg();
            event.stopDefaultNavigation?.();
            event.stopPropagation?.();
          }
          break;
        case 'UP': {
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          const rawIdx = s.filteredChannelIndexMap.get(s.selectedChannelId);
          const idx = rawIdx !== undefined ? rawIdx : -1;
          if (idx > 0) {
            setSelectedChannelId(s.filteredChannels[idx - 1].id);
          } else if (idx === -1 && s.filteredChannels.length > 0) {
            setSelectedChannelId(s.filteredChannels[0].id);
          }
          break;
        }
        case 'DOWN': {
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          const rawIdx = s.filteredChannelIndexMap.get(s.selectedChannelId);
          const idx = rawIdx !== undefined ? rawIdx : -1;
          if (idx >= 0 && idx < s.filteredChannels.length - 1) {
            setSelectedChannelId(s.filteredChannels[idx + 1].id);
          } else if (idx === -1 && s.filteredChannels.length > 0) {
            setSelectedChannelId(s.filteredChannels[0].id);
          }
          break;
        }
        case 'LEFT': {
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          const rawIdx = s.selectedProgram ? s.programIndexMap.get(s.selectedProgram.id) : undefined;
          const idx = rawIdx !== undefined ? rawIdx : -1;
          if (idx > 0) {
            setSelectedProgram(s.channelPrograms[idx - 1]);
          }
          break;
        }
        case 'RIGHT': {
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          const rawIdx = s.selectedProgram ? s.programIndexMap.get(s.selectedProgram.id) : undefined;
          const idx = rawIdx !== undefined ? rawIdx : -1;
          if (idx >= 0 && idx < s.channelPrograms.length - 1) {
            setSelectedProgram(s.channelPrograms[idx + 1]);
          }
          break;
        }
        case 'ENTER':
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          if (s.selectedChannel) {
            if (s.selectedProgram) {
              const curTime = Date.now();
              if (s.selectedProgram.end <= curTime && s.onPlayCatchup) {
                s.onPlayCatchup(s.selectedProgram, s.selectedChannel);
              } else {
                s.onSelectChannel(s.selectedChannel, true);
              }
            } else {
              s.onSelectChannel(s.selectedChannel, true);
            }
          }
          break;
        case 'GREEN': {
          globalRemote.clearVisualFocus();
          event.stopDefaultNavigation?.();
          event.stopPropagation?.();
          event.originalEvent?.stopPropagation?.();
          const curTime = Date.now();
          const live = s.channelPrograms.find((p) => p.start <= curTime && p.end > curTime);
          if (live) setSelectedProgram(live);
          break;
        }
        case 'BACK':
          if (s.onBackToHome) {
            event.stopDefaultNavigation?.();
            event.stopPropagation?.();
            s.onBackToHome();
          }
          break;
      }
    }, true);

    return () => unsubscribe();
  }, []);

  const handleToggleReminder = () => {
    if (!selectedProgram || !selectedChannel) return;
    if (reminderSet) {
      StorageService.removeReminder(selectedProgram.id);
      setReminderSet(false);
    } else {
      StorageService.addReminder({
        id: selectedProgram.id,
        channelId: selectedChannel.id,
        channelName: selectedChannel.name,
        programTitle: selectedProgram.title,
        startTime: selectedProgram.start,
      });
      setReminderSet(true);
    }
  };

  const now = Date.now();
  const formatTime = (ts: number) => formatLocaleTime(ts);
  const selectedProgramDesc = selectedProgram ? cleanGuideDescription(selectedProgram.description) : null;

  return (
    <div className="flex-1 flex overflow-hidden bg-[var(--tv-bg-primary)]">
      {/* Pane 1 (Left): Channels List (unified 22% sidebar matching Live TV & VOD) */}
      <div className="w-[22%] min-w-[15.5rem] max-w-[20rem] border-r border-white/10 bg-[#0e111a] flex flex-col shrink-0 overflow-hidden">
        {/* Top Active Header Pill */}
        <div className="px-3.5 py-3 border-b border-white/10 bg-[#121622] shrink-0 flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2.5 truncate min-w-0">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border bg-[#181d2a] border-white/10 text-[var(--tv-accent)]">
              <TvGuideIcon className="w-4.5 h-4.5" />
            </div>
            <span className="font-extrabold text-sm sm:text-base text-white truncate">{t('epg.title')}</span>
          </div>
          <span className="text-xs sm:text-sm font-mono font-bold text-zinc-200 px-2.5 py-0.5 rounded-md bg-white/10 shrink-0">
            {formatNumber(filteredChannels.length)}
          </span>
        </div>

        <div className="p-2.5 pb-0 shrink-0 space-y-2.5">
          {onBackToHome && (
            <button
              onClick={onBackToHome}
              className="tv-focusable w-full min-h-[3.1rem] px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-bold text-sm flex items-center justify-between cursor-pointer gap-2"
            >
              <span className="truncate">← {t('common.backToHome')}</span>
              <span className="px-2 py-0.5 rounded bg-black/40 text-xs font-mono text-[var(--tv-accent)] shrink-0">
                {t('common.back')}
              </span>
            </button>
          )}

          {/* Search Bar for fast navigation across 10K+ channels */}
          <div className="relative">
            <TvSearchIcon className="w-5 h-5 text-zinc-300 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder={t('epg.searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[3.1rem] bg-[#171b26] border border-white/15 rounded-xl pl-11 pr-3 py-2.5 text-sm sm:text-base font-semibold text-white placeholder-zinc-400 focus:outline-none focus:border-[var(--tv-accent)]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-hidden p-2.5" style={{ contain: 'strict' }}>
          {filteredChannels.length === 0 ? (
            <div className="h-full flex items-center justify-center text-zinc-300 text-sm sm:text-base font-semibold text-center px-3">
              {t('epg.noMatch', { query: searchQuery })}
            </div>
          ) : (
            <VirtualList
              items={filteredChannels}
              itemHeight={itemHeight}
              viewportHeight={viewportHeight}
              overscan={2}
              maxDomNodes={15}
              getItemKey={(ch) => ch.id}
              focusedIndex={selectedChannelIndex}
              renderItem={(ch) => {
                const isSelected = ch.id === selectedChannelId;
                const chList = programsByChannel.get(ch.id);
                const liveNow = chList?.find((p) => p.start <= now && p.end > now);
                return (
                  <button
                    key={ch.id}
                    onClick={() => setSelectedChannelId(ch.id)}
                    className={`tv-focusable w-full px-3 py-2 rounded-xl text-left flex items-center space-x-2.5 border transition-colors duration-75 ${
                      isSelected
                        ? 'bg-gradient-to-r from-[#f59e0b] to-[#fb923c] text-black border-white font-black z-10'
                        : 'bg-[#171b26] border-white/10 text-zinc-200 hover:border-white/30 hover:text-white'
                    }`}
                    style={{
                      height: Math.max(52, itemHeight - 8),
                      ...(isSelected ? { boxShadow: '0 0 0 2px #ffffff, 0 0 14px rgba(245, 158, 11, 0.45)' } : {}),
                    }}
                  >
                    <ChannelLogo channelName={ch.name} logoUrl={ch.logo} size="sm" />
                    <div className="truncate min-w-0 flex-1">
                      <div className="flex items-center space-x-1.5 min-w-0">
                        <span
                          className={`text-xs font-mono font-black shrink-0 ${
                            isSelected ? 'text-black/80' : 'text-amber-400'
                          }`}
                        >
                          #{ch.num}
                        </span>
                        <span className="text-sm sm:text-base font-extrabold truncate leading-tight">
                          {ch.name}
                        </span>
                      </div>
                      <div
                        className={`text-xs font-semibold truncate mt-0.5 ${
                          isSelected ? 'text-black/75' : 'text-zinc-400'
                        }`}
                      >
                        {liveNow ? liveNow.title : ch.group}
                      </div>
                    </div>
                  </button>
                );
              }}
            />
          )}
        </div>
      </div>

      {/* Pane 2 (Center): Today Timeline Schedule Grid */}
      <div className="flex-1 p-6 flex flex-col overflow-hidden">
        <div className="flex items-center justify-between mb-4 gap-3">
          <div className="flex items-center space-x-3 min-w-0">
            {selectedChannel && (
              <ChannelLogo channelName={selectedChannel.name} logoUrl={selectedChannel.logo} size="sm" />
            )}
            <div className="min-w-0">
              <h2 className="text-xl sm:text-2xl font-black text-white flex items-center space-x-2 min-w-0">
                <span className="font-mono text-amber-400 shrink-0">#{selectedChannel?.num}</span>
                <span className="truncate">{selectedChannel?.name}</span>
              </h2>
              <div className="text-xs font-bold text-zinc-400 truncate">
                {selectedChannel?.group}
                {selectedChannel?.resolution ? ` · ${selectedChannel.resolution}` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-2 text-xs sm:text-sm font-bold text-zinc-300 shrink-0">
            {epgRefreshNotice && <span className="max-w-48 truncate text-zinc-400">{epgRefreshNotice}</span>}
            {onRefreshEpg && (
              <button
                type="button"
                onClick={onRefreshEpg}
                disabled={isRefreshingEpg}
                className="tv-focusable flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/8 border border-white/12 hover:bg-white/15 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingEpg ? 'animate-spin' : ''}`} />
                <span>{t(isRefreshingEpg ? 'epg.refreshing' : 'epg.refreshButton')}</span>
              </button>
            )}
            {channelPrograms.length > 0 && (
              <>
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0"></span>
                <span className="truncate">{t('epg.greenNowPlaying')}</span>
              </>
            )}
          </div>
        </div>

        {/* Chronological stacked timeline cards */}
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-2">
          {channelPrograms.length === 0 ? (
            <div className="h-full min-h-56 flex items-center justify-center p-4">
              <div className="max-w-md w-full rounded-2xl bg-[#101420] border border-white/10 p-6 text-center flex flex-col items-center">
                <div className="w-12 h-12 rounded-2xl bg-[#171c2b] border border-white/10 flex items-center justify-center text-zinc-400 mb-3.5">
                  <TvGuideIcon className="w-6 h-6" />
                </div>
                <h3 className="text-base sm:text-lg font-extrabold text-white">{t('live.noProgramGuide')}</h3>
                <p className="mt-1.5 text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  {t('epg.noProgramDataDesc')}
                </p>
                <div className="mt-5 flex items-center justify-center gap-2.5 w-full">
                  {selectedChannel && (
                    <button
                      type="button"
                      onClick={() => onSelectChannel(selectedChannel, true)}
                      className="tv-focusable px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#f59e0b] to-[#fb923c] text-black font-black text-sm flex items-center justify-center space-x-2 cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-black shrink-0" />
                      <span>{t('epg.watchLive')}</span>
                    </button>
                  )}
                  {onBackToHome && (
                    <button
                      type="button"
                      onClick={onBackToHome}
                      className="tv-focusable px-4 py-2.5 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 text-zinc-200 font-bold text-sm cursor-pointer"
                    >
                      {t('common.backToHome')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            channelPrograms.map((prog, index) => {
              const isCurrentlyAiring = prog.start <= now && prog.end > now;
              const isPast = prog.end <= now;
              const isNext = !isCurrentlyAiring && !isPast && (index === 0 || channelPrograms[index - 1].end <= now || (channelPrograms[index - 1].start <= now && channelPrograms[index - 1].end > now));
              const isSelected = selectedProgram?.id === prog.id;
              const cleanDesc = cleanGuideDescription(prog.description);
              const progressPct = isCurrentlyAiring
                ? Math.min(100, Math.max(2, ((now - prog.start) / Math.max(1, prog.end - prog.start)) * 100))
                : 0;

              return (
                <div
                  key={prog.id}
                  onClick={() => setSelectedProgram(prog)}
                  className={`tv-focusable p-4 rounded-2xl cursor-pointer border transition-colors duration-100 ${
                    isSelected
                      ? 'bg-[#1a2030] border-amber-400'
                      : isCurrentlyAiring
                      ? 'bg-[#111a20] border-emerald-500/35 text-white'
                      : 'bg-[#101420] border-white/10 hover:bg-[#161b29] text-zinc-200'
                  }`}
                >
                  {/* Row 1: Monospace time window + status pill */}
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center space-x-2 min-w-0">
                      <span className="text-xs sm:text-sm font-mono font-bold text-zinc-300 shrink-0">
                        {formatTime(prog.start)} – {formatTime(prog.end)}
                      </span>
                      {isCurrentlyAiring && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-black uppercase tracking-wider shrink-0">
                          • LIVE
                        </span>
                      )}
                      {isNext && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[11px] font-black uppercase tracking-wider shrink-0">
                          NEXT
                        </span>
                      )}
                      {isPast && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/35 text-rose-300 text-[11px] font-black uppercase tracking-wider shrink-0">
                          CATCH-UP
                        </span>
                      )}
                    </div>
                    {prog.category && (
                      <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider truncate">
                        {prog.category}
                      </span>
                    )}
                  </div>

                  {/* Row 2: 100%-width bold program title */}
                  <div className="text-base sm:text-lg font-extrabold text-white truncate">
                    {prog.title}
                  </div>

                  {cleanDesc && (isCurrentlyAiring || isSelected) && (
                    <p className="text-xs sm:text-sm text-zinc-400 line-clamp-1 mt-1">{cleanDesc}</p>
                  )}

                  {isCurrentlyAiring && (
                    <div className="mt-2.5 h-1 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 rounded-full"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Pane 3 (Right): Program Detail or Clean Channel Summary */}
      <div className="w-[var(--tv-preview-width,24rem)] border-l border-[var(--tv-border)] bg-[var(--tv-bg-surface)] p-6 flex flex-col justify-between shrink-0">
        {selectedProgram ? (
          <>
            <div className="space-y-4">
              <div className="flex items-center space-x-2 text-xs sm:text-sm font-black uppercase tracking-wider text-amber-400">
                <Clock className="w-4 h-4 shrink-0" />
                <span className="truncate">{t('epg.programDetails')}</span>
              </div>

              <div>
                <span className="text-xs sm:text-sm font-mono font-bold text-zinc-300 block mb-1">
                  {formatTime(selectedProgram.start)} – {formatTime(selectedProgram.end)}
                </span>
                <h3 className="text-xl sm:text-2xl font-black text-white mb-2 leading-tight">
                  {selectedProgram.title}
                </h3>
                <div className="flex items-center space-x-2">
                  <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-xs font-bold text-zinc-200">
                    {selectedProgram.category || t('common.general')}
                  </span>
                  {selectedProgram.rating && (
                    <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-xs font-bold text-zinc-200">
                      {selectedProgram.rating}
                    </span>
                  )}
                </div>
              </div>

              {selectedProgramDesc && (
                <div className="p-4 rounded-2xl bg-[var(--tv-bg-elevated)] border border-[var(--tv-border)] text-xs sm:text-sm text-zinc-200 leading-relaxed max-h-56 overflow-y-auto">
                  {selectedProgramDesc}
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="space-y-3 pt-6 border-t border-[var(--tv-border)]">
              {selectedProgram.end <= now ? (
                <button
                  onClick={() => selectedChannel && onPlayCatchup?.(selectedProgram, selectedChannel)}
                  className="tv-focusable w-full min-h-[3.25rem] py-3.5 px-4 rounded-2xl bg-[var(--tv-accent)] hover:brightness-110 text-black font-black text-sm flex items-center justify-center space-x-2"
                >
                  <History className="w-4 h-4 shrink-0" />
                  <span className="truncate">{t('epg.playCatchup')}</span>
                </button>
              ) : selectedProgram.start <= now && selectedProgram.end > now ? (
                <button
                  onClick={() => selectedChannel && onSelectChannel(selectedChannel, true)}
                  className="tv-focusable w-full min-h-[3.25rem] py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#f59e0b] to-[#fb923c] text-black font-black text-sm flex items-center justify-center space-x-2"
                >
                  <Play className="w-4 h-4 fill-black shrink-0" />
                  <span className="truncate">{t('epg.tuneLive')}</span>
                </button>
              ) : (
                <button
                  onClick={handleToggleReminder}
                  className={`tv-focusable w-full min-h-[3.25rem] py-3.5 px-4 rounded-2xl font-black text-sm flex items-center justify-center space-x-2 transition-colors ${
                    reminderSet
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-white/10 hover:bg-white/20 text-white border border-white/25'
                  }`}
                >
                  {reminderSet ? (
                    <>
                      <Check className="w-4 h-4 shrink-0" />
                      <span className="truncate">{t('epg.reminderScheduled')}</span>
                    </>
                  ) : (
                    <>
                      <Bell className="w-4 h-4 shrink-0" />
                      <span className="truncate">{t('epg.setReminder')}</span>
                    </>
                  )}
                </button>
              )}

              <button
                onClick={() => selectedChannel && onSelectChannel(selectedChannel, true)}
                className="tv-focusable w-full min-h-[3rem] py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs sm:text-sm font-bold text-white truncate"
              >
                {t('epg.watchCurrentFeed')}
              </button>
            </div>
          </>
        ) : selectedChannel ? (
          <>
            <div className="space-y-4">
              <div className="flex items-center space-x-3.5">
                <ChannelLogo channelName={selectedChannel.name} logoUrl={selectedChannel.logo} size="lg" />
                <div className="min-w-0">
                  <span className="text-xs font-mono font-black text-amber-400 block">
                    CH #{selectedChannel.num}
                  </span>
                  <h3 className="text-xl font-black text-white truncate leading-tight">
                    {selectedChannel.name}
                  </h3>
                </div>
              </div>
              <div className="flex items-center flex-wrap gap-2">
                <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-xs font-bold text-zinc-200">
                  {selectedChannel.group}
                </span>
                {selectedChannel.resolution && (
                  <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-xs font-mono font-bold text-zinc-200">
                    {selectedChannel.resolution}
                  </span>
                )}
              </div>
            </div>

            <div className="pt-6 border-t border-[var(--tv-border)]">
              <button
                type="button"
                onClick={() => onSelectChannel(selectedChannel, true)}
                className="tv-focusable w-full min-h-[3.25rem] py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#f59e0b] to-[#fb923c] text-black font-black text-sm flex items-center justify-center space-x-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-black shrink-0" />
                <span className="truncate">{t('epg.watchLive')}</span>
              </button>
            </div>
          </>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-zinc-400 text-sm font-bold text-center px-4">
            {t('epg.selectProgramPrompt')}
          </div>
        )}
      </div>
    </div>
  );
};
