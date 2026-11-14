import React, { useState, useEffect } from 'react';
import { Play, Pause, Rewind, FastForward, Radio, Heart, Activity, Volume2, List } from 'lucide-react';
import { Channel, Program, StreamMetrics } from '../../types/iptv';
import { ChannelLogo } from '../Common/ChannelLogo';
import { useTranslation } from '../../i18n';

interface OSDProps {
  isVisible: boolean;
  channel: Channel;
  currentProgram?: Program;
  nextProgram?: Program;
  isPlaying: boolean;
  isLive: boolean;
  currentTime: number;
  duration: number;
  isFavorite: boolean;
  metrics: StreamMetrics | null;
  onTogglePlay: () => void;
  onSeek: (seconds: number) => void;
  onGoToLive: () => void;
  onToggleFavorite: () => void;
  onOpenAudioSubs: () => void;
  onOpenStreamInfo: () => void;
  onOpenChannelPicker: () => void;
  onInteract: () => void;
}

export const OSD: React.FC<OSDProps> = React.memo(({
  isVisible,
  channel,
  currentProgram,
  nextProgram,
  isPlaying,
  isLive,
  currentTime,
  duration,
  isFavorite,
  metrics,
  onTogglePlay,
  onSeek,
  onGoToLive,
  onToggleFavorite,
  onOpenAudioSubs,
  onOpenStreamInfo,
  onOpenChannelPicker,
  onInteract,
}) => {
  const { t } = useTranslation();
  const [nowProgress, setNowProgress] = useState(45);

  useEffect(() => {
    if (currentProgram && currentProgram.start && currentProgram.end) {
      const now = Date.now();
      const total = currentProgram.end - currentProgram.start;
      const elapsed = now - currentProgram.start;
      const pct = Math.max(0, Math.min(100, (elapsed / total) * 100));
      setNowProgress(Math.round(pct));
    }
  }, [currentProgram]);

  if (!isVisible) return null;

  const formatSecs = (sec: number) => {
    if (isNaN(sec) || sec <= 0) return '00:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const isDvrActive = !isLive || duration > 0;

  return (
    <div
      onMouseMove={onInteract}
      className="absolute inset-0 z-40 flex flex-col justify-between pointer-events-none p-6 sm:p-8 select-none transition-opacity duration-200"
    >
      {/* Floating Top Header Bar */}
      <div className="flex items-center justify-between pointer-events-auto bg-[#0b0e17]/95 border border-white/15 rounded-2xl px-6 py-3.5 shadow-2xl">
        <div className="flex items-center space-x-4 min-w-0 flex-1 mr-4">
          <ChannelLogo
            channelName={channel.name}
            logoUrl={channel.logo}
            size="lg"
            className="w-14 h-14 rounded-xl shadow-lg border border-white/20 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center space-x-3 min-w-0">
              <span className="text-2xl sm:text-3xl font-black text-[var(--tv-accent)] font-mono shrink-0">
                CH {channel.num}
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-white truncate min-w-0">
                {channel.name}
              </h1>
              <button
                onClick={onToggleFavorite}
                className="tv-focusable p-2 min-h-[2.75rem] min-w-[2.75rem] shrink-0 flex items-center justify-center rounded-full hover:bg-white/15 text-white/80 hover:text-red-400"
                title={isFavorite ? t('player.removeFavorite') : t('player.addFavorite')}
              >
                <Heart
                  className={`w-6 h-6 ${isFavorite ? 'text-red-500 fill-red-500' : 'text-zinc-300'}`}
                />
              </button>
            </div>
            <div className="flex items-center space-x-2.5 text-xs sm:text-sm text-zinc-200 mt-1 flex-wrap gap-y-1">
              <span className="font-bold text-zinc-300 truncate max-w-[12rem]">{channel.group}</span>
              <span>•</span>
              <span className="px-2.5 py-0.5 rounded-md bg-white/15 border border-white/20 font-extrabold text-white uppercase text-xs shrink-0">
                {channel.resolution || '1080p'}
              </span>
              {channel.hdr && channel.hdr !== 'SDR' && (
                <span className="px-2.5 py-0.5 rounded-md bg-amber-500/25 text-amber-300 border border-amber-500/40 font-extrabold text-xs shrink-0">
                  {channel.hdr}
                </span>
              )}
              <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 font-extrabold text-xs shrink-0">
                {metrics?.engine || t('player.nativeEngine')}
              </span>
            </div>
          </div>
        </div>

        {/* Live Badge & Channel Switcher Button */}
        <div className="flex items-center space-x-3 shrink-0">
          {isLive ? (
            <div className="flex items-center space-x-2 px-3.5 py-1.5 min-h-[2.75rem] rounded-full bg-red-600/30 border border-red-500 text-red-300 text-xs sm:text-sm font-black uppercase tracking-wider shrink-0">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping"></span>
              <span>{t('common.live')}</span>
            </div>
          ) : (
            <button
              onClick={onGoToLive}
              className="tv-focusable flex items-center space-x-2 px-4 py-2 min-h-[2.75rem] rounded-full bg-[var(--tv-accent)] text-black font-black text-xs sm:text-sm uppercase tracking-wider shadow-lg shadow-[var(--tv-accent-glow)] shrink-0"
            >
              <Radio className="w-4 h-4" />
              <span>{t('player.returnToLive')}</span>
            </button>
          )}

          <button
            onClick={onOpenChannelPicker}
            className="tv-focusable flex items-center space-x-2 px-4 py-2 min-h-[2.75rem] rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-xs sm:text-sm font-extrabold text-white shrink-0"
          >
            <List className="w-5 h-5" />
            <span>{t('player.channelsBtn')}</span>
          </button>
        </div>
      </div>

      {/* Floating Lower-Third Dock (<= 28% viewport height, center video 100% visible) */}
      <div className="pointer-events-auto max-h-[28%] bg-[#0b0e17]/95 border border-white/15 rounded-2xl p-4 sm:p-5 shadow-2xl flex flex-col justify-between space-y-3">
        {/* EPG Program Summary / Channel Info (Zero generic boilerplate placeholder) */}
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            {currentProgram ? (
              <>
                <div className="flex items-center space-x-2.5 text-xs text-[var(--tv-accent)] font-black uppercase tracking-wider mb-0.5">
                  <span className="shrink-0">{t('player.nowPlaying')}</span>
                  {currentProgram.category && (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] text-white text-[0.7rem] font-bold shrink-0">
                      {currentProgram.category}
                    </span>
                  )}
                </div>
                <h2 className="text-lg sm:text-xl font-black text-white truncate min-w-0">
                  {currentProgram.title}
                </h2>
                {currentProgram.description && (
                  <p className="text-xs text-zinc-300 line-clamp-1 font-medium mt-0.5">
                    {currentProgram.description}
                  </p>
                )}
              </>
            ) : (
              <div className="flex items-center space-x-3 min-w-0">
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-xs font-black uppercase tracking-wider shrink-0">
                  {t('player.liveFeed')}
                </span>
                <h2 className="text-lg sm:text-xl font-black text-white truncate min-w-0">
                  {channel.name}
                </h2>
                <span className="text-xs font-bold text-zinc-400 shrink-0 truncate max-w-[10rem]">
                  • {channel.group}
                </span>
              </div>
            )}
          </div>

          {nextProgram && (
            <div className="text-right text-xs sm:text-sm max-w-xs pl-4 border-l border-white/15 shrink-0 hidden sm:block">
              <span className="text-[0.7rem] uppercase font-black text-[var(--tv-accent)] block mb-0.5 shrink-0">
                {t('player.upNext')}
              </span>
              <div className="font-bold text-white truncate max-w-[14rem]">{nextProgram.title}</div>
            </div>
          )}
        </div>

        {/* Live DVR Seekbar */}
        <div className="space-y-1.5">
          <div
            className="relative h-2.5 bg-white/20 rounded-full overflow-hidden cursor-pointer"
            onClick={(e) => {
              if (duration > 0) {
                const rect = e.currentTarget.getBoundingClientRect();
                const clickPct = (e.clientX - rect.left) / rect.width;
                onSeek(clickPct * duration);
              }
            }}
          >
            <div
              className="absolute left-0 top-0 bottom-0 bg-[var(--tv-accent)] rounded-full transition-all duration-200"
              style={{ width: `${nowProgress}%` }}
            />
          </div>
          <div className="flex justify-between text-xs font-mono font-bold text-zinc-300">
            <span className="truncate mr-2">
              {isDvrActive ? formatSecs(currentTime) : t('player.liveProgress')} ({nowProgress}%)
            </span>
            <span className="shrink-0">
              {isLive ? t('player.liveEdge') : t('player.dvrTimeshift', { time: formatSecs(Math.max(0, duration - currentTime)) })}
            </span>
          </div>
        </div>

        {/* Action Buttons Row */}
        <div className="flex items-center justify-between pt-0.5">
          <div className="flex items-center space-x-2.5">
            <button
              onClick={() => onSeek(currentTime - 10)}
              className="tv-focusable p-2.5 min-h-[2.75rem] min-w-[2.75rem] flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 border border-white/15 text-white shrink-0"
              title={t('player.rewindTitle')}
            >
              <Rewind className="w-5 h-5" />
            </button>
            <button
              onClick={onTogglePlay}
              className="tv-focusable p-3 min-h-[3rem] min-w-[3rem] flex items-center justify-center rounded-xl bg-[var(--tv-accent)] hover:brightness-110 text-black shadow-lg shadow-[var(--tv-accent-glow)] shrink-0"
              title={isPlaying ? t('player.pauseTitle') : t('player.playTitle')}
            >
              {isPlaying ? <Pause className="w-6 h-6 fill-black" /> : <Play className="w-6 h-6 fill-black" />}
            </button>
            <button
              onClick={() => onSeek(currentTime + 10)}
              className="tv-focusable p-2.5 min-h-[2.75rem] min-w-[2.75rem] flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 border border-white/15 text-white shrink-0"
              title={t('player.forwardTitle')}
            >
              <FastForward className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center space-x-2.5 shrink-0">
            <button
              onClick={onOpenAudioSubs}
              className="tv-focusable flex items-center space-x-2 px-3 sm:px-4 py-2 min-h-[2.75rem] rounded-xl bg-white/15 hover:bg-white/25 border border-white/15 text-xs sm:text-sm font-extrabold text-white shrink-0"
            >
              <Volume2 className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
              <span className="truncate">{t('player.audioSub')}</span>
            </button>
            <button
              onClick={onOpenStreamInfo}
              className="tv-focusable flex items-center space-x-2 px-3 sm:px-4 py-2 min-h-[2.75rem] rounded-xl bg-white/15 hover:bg-white/25 border border-white/15 text-xs sm:text-sm font-extrabold text-white shrink-0"
            >
              <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">{t('player.diagnostics')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
