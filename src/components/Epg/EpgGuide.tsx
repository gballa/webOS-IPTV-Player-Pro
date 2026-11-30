import React, { useState, useMemo, useEffect } from 'react';
import { Channel, Program } from '../../types/iptv';
import { Clock, Play, Bell, History, ChevronRight, Check } from 'lucide-react';
import { TvGuideIcon, TvSearchIcon } from '../Common/TvAppIcons';
import { StorageService } from '../../services/StorageService';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { VirtualList } from '../Common/VirtualList';
import { useTranslation } from '../../i18n';

interface EpgGuideProps {
  channels: Channel[];
  programs: Program[];
  currentChannel: Channel;
  onSelectChannel: (channel: Channel, goFullscreen?: boolean) => void;
  onPlayCatchup?: (program: Program, channel: Channel) => void;
  onBackToHome?: () => void;
}

export const EpgGuide: React.FC<EpgGuideProps> = ({
  channels,
  programs,
  currentChannel,
  onSelectChannel,
  onPlayCatchup,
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
    const handleResize = () => {
      setViewportHeight(Math.max(400, window.innerHeight - 200));
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (!isNaN(fs) && fs > 0) setRootFs(fs);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const itemHeight = Math.max(74, Math.min(240, Math.round(rootFs * 4.15)));

  const filteredChannels = useMemo(() => {
    if (!searchQuery.trim()) return channels;
    const q = searchQuery.toLowerCase().trim();
    return channels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.num.toString().includes(q) ||
        c.group.toLowerCase().includes(q)
    );
  }, [channels, searchQuery]);

  const selectedChannel = channels.find((c) => c.id === selectedChannelId) || channels[0];

  // Programs for selected channel sorted chronologically
  const channelPrograms = useMemo(() => {
    return programs
      .filter(p => p.channelId === selectedChannelId)
      .sort((a, b) => a.start - b.start);
  }, [programs, selectedChannelId]);

  // Set default program to currently airing program
  useEffect(() => {
    const now = Date.now();
    const current = channelPrograms.find(p => p.start <= now && p.end > now) || channelPrograms[0];
    if (current) {
      setSelectedProgram(current);
    }
  }, [channelPrograms]);

  // Check if reminder is already set
  useEffect(() => {
    if (selectedProgram) {
      const reminders = StorageService.getReminders();
      setReminderSet(reminders.some(r => r.id === selectedProgram.id));
    }
  }, [selectedProgram]);

  const epgNavRef = React.useRef({
    filteredChannels,
    selectedChannelId,
    selectedProgram,
    selectedChannel,
    channelPrograms,
    onSelectChannel,
    onPlayCatchup,
  });
  epgNavRef.current = {
    filteredChannels,
    selectedChannelId,
    selectedProgram,
    selectedChannel,
    channelPrograms,
    onSelectChannel,
    onPlayCatchup,
  };

  // Remote key navigation in EPG (mounted once for instant channel/program stepping)
  useEffect(() => {
    const unsubscribe = globalRemote.subscribe((event: RemoteEvent) => {
      const s = epgNavRef.current;
      if (document.activeElement?.tagName === 'INPUT') {
        if (event.action === 'DOWN' || event.action === 'ENTER') {
          (document.activeElement as HTMLElement).blur();
          event.stopDefaultNavigation?.();
        }
        return;
      }

      switch (event.action) {
        case 'UP': {
          event.stopDefaultNavigation?.();
          const idx = s.filteredChannels.findIndex(c => c.id === s.selectedChannelId);
          if (idx > 0) {
            setSelectedChannelId(s.filteredChannels[idx - 1].id);
          } else if (idx === -1 && s.filteredChannels.length > 0) {
            setSelectedChannelId(s.filteredChannels[0].id);
          }
          break;
        }
        case 'DOWN': {
          event.stopDefaultNavigation?.();
          const idx = s.filteredChannels.findIndex(c => c.id === s.selectedChannelId);
          if (idx >= 0 && idx < s.filteredChannels.length - 1) {
            setSelectedChannelId(s.filteredChannels[idx + 1].id);
          } else if (idx === -1 && s.filteredChannels.length > 0) {
            setSelectedChannelId(s.filteredChannels[0].id);
          }
          break;
        }
        case 'LEFT': {
          event.stopDefaultNavigation?.();
          const idx = s.channelPrograms.findIndex(p => p.id === s.selectedProgram?.id);
          if (idx > 0) {
            setSelectedProgram(s.channelPrograms[idx - 1]);
          }
          break;
        }
        case 'RIGHT': {
          event.stopDefaultNavigation?.();
          const idx = s.channelPrograms.findIndex(p => p.id === s.selectedProgram?.id);
          if (idx >= 0 && idx < s.channelPrograms.length - 1) {
            setSelectedProgram(s.channelPrograms[idx + 1]);
          }
          break;
        }
        case 'ENTER':
          event.stopDefaultNavigation?.();
          if (s.selectedProgram && s.selectedChannel) {
            const curTime = Date.now();
            if (s.selectedProgram.end <= curTime && s.onPlayCatchup) {
              s.onPlayCatchup(s.selectedProgram, s.selectedChannel);
            } else {
              s.onSelectChannel(s.selectedChannel, true);
            }
          }
          break;
        case 'GREEN': {
          event.stopDefaultNavigation?.();
          const curTime = Date.now();
          const live = s.channelPrograms.find(p => p.start <= curTime && p.end > curTime);
          if (live) setSelectedProgram(live);
          break;
        }
      }
    }, true);

    return () => unsubscribe();
  }, []);

  const handleToggleReminder = () => {
    if (!selectedProgram) return;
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
              focusedIndex={filteredChannels.findIndex((c) => c.id === selectedChannelId)}
              renderItem={(ch) => {
                const isSelected = ch.id === selectedChannelId;
                return (
                  <button
                    key={ch.id}
                    onClick={() => setSelectedChannelId(ch.id)}
                    className={`tv-focusable w-full px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between border transition-colors duration-75 ${
                      isSelected
                        ? 'bg-[var(--tv-accent)] text-black border-white font-black z-10'
                        : 'bg-[#171b26] border-white/10 text-zinc-200 hover:border-white/30 hover:text-white'
                    }`}
                    style={{ height: Math.max(52, itemHeight - 8), ...(isSelected ? { boxShadow: '0 0 0 3px #ffffff, 0 0 14px var(--tv-accent-glow)' } : {}) }}
                  >
                    <div className="flex items-center space-x-3 truncate min-w-0 pr-1.5">
                      <span
                        className={`text-sm sm:text-base font-mono font-black shrink-0 ${
                          isSelected ? 'text-black' : 'text-[var(--tv-accent)]'
                        }`}
                      >
                        #{ch.num.toString().padStart(2, '0')}
                      </span>
                      <div className="truncate min-w-0">
                        <div className="text-sm sm:text-base font-extrabold truncate leading-tight">{ch.name}</div>
                        <div
                          className={`text-xs sm:text-sm font-semibold truncate ${
                            isSelected ? 'text-black/80' : 'text-zinc-400'
                          }`}
                        >
                          {ch.group}
                        </div>
                      </div>
                    </div>
                    <ChevronRight
                      className={`w-5 h-5 shrink-0 ${
                        isSelected ? 'text-black' : 'text-zinc-400'
                      }`}
                    />
                  </button>
                );
              }}
            />
          )}
        </div>
      </div>

      {/* Pane 2 (Center): Timeline Schedule Grid */}
      <div className="flex-1 p-6 flex flex-col overflow-hidden">
        <div className="flex items-center justify-between mb-4 gap-3">
          <div className="flex items-center space-x-3 min-w-0">
            <h2 className="text-xl sm:text-2xl font-black text-white flex items-center space-x-2.5 min-w-0">
              <span className="font-mono text-[var(--tv-accent)] shrink-0">CH {selectedChannel.num}</span>
              <span className="truncate">{selectedChannel.name}</span>
            </h2>
            <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-xs font-bold text-zinc-200 shrink-0">
              {selectedChannel.group}
            </span>
          </div>

          <div className="flex items-center space-x-2 text-xs sm:text-sm font-bold text-zinc-300 shrink-0">
            <span className="w-3 h-3 rounded-full bg-emerald-500 shrink-0"></span>
            <span className="truncate">{t('epg.greenNowPlaying')}</span>
          </div>
        </div>

        {/* Chronological timeline entries */}
        <div className="flex-1 overflow-y-auto space-y-3 pr-2">
          {channelPrograms.map((prog) => {
            const isCurrentlyAiring = prog.start <= now && prog.end > now;
            const isPast = prog.end <= now;
            const isSelected = selectedProgram?.id === prog.id;

            return (
              <div
                key={prog.id}
                onClick={() => setSelectedProgram(prog)}
                className={`tv-focusable p-4 rounded-2xl cursor-pointer border transition-all ${
                  isSelected
                    ? 'bg-white/15 border-[var(--tv-accent)] shadow-xl shadow-[var(--tv-accent-glow)]'
                    : isCurrentlyAiring
                    ? 'bg-[var(--tv-accent-subtle)] border-[var(--tv-accent-border)] text-white'
                    : 'bg-[var(--tv-bg-surface)] border-[var(--tv-border)] hover:bg-[var(--tv-bg-elevated)] text-zinc-200'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5 gap-2">
                  <div className="flex items-center space-x-3 flex-wrap gap-y-1">
                    <div className="flex items-center space-x-1.5 text-xs sm:text-sm font-mono font-black text-[var(--tv-accent)]">
                      <Clock className="w-4 h-4 shrink-0" />
                      <span>{formatTime(prog.start)} - {formatTime(prog.end)}</span>
                    </div>

                    {isCurrentlyAiring && (
                      <span className="px-2.5 py-0.5 rounded-md bg-red-600 text-white text-xs font-black uppercase tracking-wider shadow-sm shrink-0">
                        {t('epg.liveNowBadge')}
                      </span>
                    )}

                    {isPast && (
                      <span className="px-2.5 py-0.5 rounded-md bg-blue-500/25 text-blue-200 border border-blue-400/40 text-xs font-extrabold shrink-0">
                        {t('epg.catchupAvailable')}
                      </span>
                    )}
                  </div>

                  {prog.category && (
                    <span className="text-xs font-bold text-zinc-300 uppercase tracking-wider shrink-0">
                      {prog.category}
                    </span>
                  )}
                </div>

                <div className="text-base sm:text-lg font-extrabold text-white mb-1">{prog.title}</div>
                <p className="text-xs sm:text-sm text-zinc-300 line-clamp-2">{prog.description}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Pane 3 (Right): Program Detail & Action Pane */}
      <div className="w-[var(--tv-preview-width,24rem)] border-l border-[var(--tv-border)] bg-[var(--tv-bg-surface)] p-6 flex flex-col justify-between shrink-0">
        {selectedProgram ? (
          <>
            <div className="space-y-4">
              <div className="flex items-center space-x-2 text-xs sm:text-sm font-black uppercase tracking-wider text-[var(--tv-accent)]">
                <Clock className="w-4 h-4 shrink-0" />
                <span className="truncate">{t('epg.programDetails')}</span>
              </div>

              <div>
                <span className="text-xs sm:text-sm font-mono font-bold text-zinc-300 block mb-1">
                  {formatTime(selectedProgram.start)} - {formatTime(selectedProgram.end)}
                </span>
                <h3 className="text-xl sm:text-2xl font-black text-white mb-2 leading-tight">
                  {selectedProgram.title}
                </h3>
                <div className="flex items-center space-x-2">
                  <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-xs font-bold text-zinc-200">
                    {selectedProgram.category || t('common.general')}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 text-xs font-bold text-zinc-200">
                    {selectedProgram.rating || 'TV-G'}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[var(--tv-bg-elevated)] border border-[var(--tv-border)] text-xs sm:text-sm text-zinc-200 leading-relaxed max-h-56 overflow-y-auto">
                {selectedProgram.description || t('epg.noSynopsis')}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-3 pt-6 border-t border-[var(--tv-border)]">
              {selectedProgram.end <= now ? (
                <button
                  onClick={() => onPlayCatchup?.(selectedProgram, selectedChannel)}
                  className="tv-focusable w-full min-h-[3.25rem] py-3.5 px-4 rounded-2xl bg-[var(--tv-accent)] hover:brightness-110 text-black font-black text-sm flex items-center justify-center space-x-2 shadow-lg shadow-[var(--tv-accent-glow)]"
                >
                  <History className="w-4 h-4 shrink-0" />
                  <span className="truncate">{t('epg.playCatchup')}</span>
                </button>
              ) : selectedProgram.start <= now && selectedProgram.end > now ? (
                <button
                  onClick={() => onSelectChannel(selectedChannel, true)}
                  className="tv-focusable w-full min-h-[3.25rem] py-3.5 px-4 rounded-2xl bg-red-600 hover:bg-red-500 text-white font-black text-sm flex items-center justify-center space-x-2 shadow-lg shadow-red-600/30"
                >
                  <Play className="w-4 h-4 fill-white shrink-0" />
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
                onClick={() => onSelectChannel(selectedChannel, true)}
                className="tv-focusable w-full min-h-[3rem] py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs sm:text-sm font-bold text-white truncate"
              >
                {t('epg.watchCurrentFeed')}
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
