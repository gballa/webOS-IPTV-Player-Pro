import React, { useMemo } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Heart,
  List,
  Subtitles,
  Info,
  ArrowLeft,
  Calendar,
} from 'lucide-react';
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
  onOpenEpg?: () => void;
  onExitPlayer?: () => void;
  onInteract: () => void;
}

function isGenuineProgram(prog?: Program): prog is Program {
  if (!prog || !prog.title) return false;
  if (prog.id && prog.id.indexOf('prog-gen-') === 0) return false;
  if (/—\s*(Live Broadcast|Block #\d+)$/i.test(prog.title)) return false;
  if (prog.title === 'Scheduled Broadcast') return false;
  return true;
}

function getCleanDescription(prog?: Program): string | null {
  if (!prog || !prog.description) return null;
  if (/^Scheduled broadcast on .+ Streamed in /i.test(prog.description)) return null;
  const trimmed = prog.description.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function resolveGenuineQualityTag(channel: Channel, metrics: StreamMetrics | null): string | null {
  if (metrics && metrics.resolution && metrics.resolution !== 'N/A' && metrics.resolution !== '0x0') {
    const parts = metrics.resolution.split('x');
    const height = parseInt(parts[1] || '0', 10);
    if (height >= 2160) return '4K UHD';
    if (height >= 1080) return '1080p';
    if (height >= 720) return '720p';
  }
  if (channel.resolution) {
    return channel.resolution === '4K' ? '4K UHD' : channel.resolution;
  }
  return null;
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
  onOpenEpg,
  onExitPlayer,
  onInteract,
}) => {
  const { t, formatTime } = useTranslation();

  const genuineCurrent = isGenuineProgram(currentProgram) ? currentProgram : null;
  const genuineNext = isGenuineProgram(nextProgram) ? nextProgram : null;
  const cleanDescription = useMemo(() => getCleanDescription(genuineCurrent || undefined), [genuineCurrent]);
  const qualityTag = useMemo(() => resolveGenuineQualityTag(channel, metrics), [channel, metrics]);
  const hdrTag = channel.hdr && channel.hdr !== 'SDR' ? channel.hdr : null;

  const epgProgressPct = useMemo(() => {
    if (!genuineCurrent || !genuineCurrent.start || !genuineCurrent.end || genuineCurrent.end <= genuineCurrent.start) {
      return 0;
    }
    const now = Date.now();
    const elapsed = now - genuineCurrent.start;
    const total = genuineCurrent.end - genuineCurrent.start;
    return Math.max(0, Math.min(100, Math.round((elapsed / total) * 100)));
  }, [genuineCurrent, currentTime]);

  const formatSecs = (sec: number) => {
    if (!isFinite(sec) || isNaN(sec) || sec <= 0) return '00:00';
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const secs = Math.floor(sec % 60);
    const mm = mins < 10 ? `0${mins}` : `${mins}`;
    const ss = secs < 10 ? `0${secs}` : `${secs}`;
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  };

  const hasSeekableTimeline = isFinite(duration) && duration > 15;
  const showInteractiveScrubber = hasSeekableTimeline && !isLive;
  const seekProgressPct = hasSeekableTimeline
    ? Math.max(0, Math.min(100, (currentTime / duration) * 100))
    : 0;

  return (
    <div
      onMouseMove={onInteract}
      className={`player-hud absolute inset-0 z-30 flex flex-col justify-between select-none transition-opacity duration-200 ${
        isVisible ? 'opacity-100 pointer-events-none' : 'opacity-0 pointer-events-none'
      }`}
      aria-hidden={!isVisible}
    >
      {/* Whisper-Light Top Row: Clean Exit Action Only (Status slot on right stays unobstructed) */}
      <div
        className="px-7 sm:px-10 pt-6 pb-10 flex items-center justify-between"
        style={{
          background:
            'linear-gradient(to bottom, rgba(4, 6, 12, 0.72) 0%, rgba(4, 6, 12, 0.2) 60%, rgba(0, 0, 0, 0) 100%)',
        }}
      >
        {onExitPlayer ? (
          <button
            type="button"
            data-player-control="true"
            data-player-zone="top"
            tabIndex={isVisible ? 0 : -1}
            onClick={(e) => {
              e.stopPropagation();
              onExitPlayer();
            }}
            className={`player-pill-btn w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center shadow-lg cursor-pointer ${
              isVisible ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            title={t('common.back')}
            aria-label={t('common.back')}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        ) : (
          <div />
        )}
        <div />
      </div>

      {/* Airy Bottom Cinematic Gradient Scrim (Zero Box Chrome, Zero Backdrop Blur) */}
      <div
        onClick={(e) => {
          e.stopPropagation();
          onInteract();
        }}
        className={`px-7 sm:px-12 pt-20 pb-7 sm:pb-9 flex flex-col space-y-4 ${
          isVisible ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        style={{
          background:
            'linear-gradient(to top, rgba(4, 6, 12, 0.96) 0%, rgba(6, 9, 17, 0.82) 48%, rgba(6, 9, 17, 0.28) 78%, rgba(0, 0, 0, 0) 100%)',
        }}
      >
        {/* Unified Identity + Genuine EPG Metadata Row */}
        <div className="flex items-end justify-between gap-6 min-w-0">
          <div className="flex items-center space-x-4 min-w-0 flex-1">
            <ChannelLogo
              channelName={channel.name}
              logoUrl={channel.logo}
              size="lg"
              className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#0d121e]/90 border border-white/12 p-1.5 shadow-xl shrink-0"
            />

            <div className="min-w-0 flex-1">
              {genuineCurrent ? (
                <>
                  <div className="flex items-center flex-wrap gap-2 text-xs sm:text-sm font-semibold text-white/75 mb-0.5">
                    {channel.num > 0 && (
                      <span className="font-mono font-extrabold text-[var(--tv-accent)] shrink-0">
                        #{channel.num}
                      </span>
                    )}
                    <span className="text-white/90 font-bold truncate max-w-[14rem]">{channel.name}</span>
                    <span className="text-white/40">·</span>
                    <span className="font-mono text-white/70 shrink-0">
                      {formatTime(genuineCurrent.start, { hour: '2-digit', minute: '2-digit' })} –{' '}
                      {formatTime(genuineCurrent.end, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {qualityTag && (
                      <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/12 text-xs font-bold text-white/90 shrink-0">
                        {qualityTag}
                      </span>
                    )}
                    {hdrTag && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/30 text-xs font-bold text-amber-300 shrink-0">
                        {hdrTag}
                      </span>
                    )}
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white text-shadow-tv truncate min-w-0">
                    {genuineCurrent.title}
                  </h1>
                  {cleanDescription && (
                    <p className="text-xs sm:text-sm text-white/70 line-clamp-1 mt-0.5 font-medium">
                      {cleanDescription}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center flex-wrap gap-2 text-xs sm:text-sm font-semibold text-white/75 mb-0.5">
                    {channel.num > 0 && (
                      <span className="font-mono font-extrabold text-[var(--tv-accent)] shrink-0">
                        #{channel.num}
                      </span>
                    )}
                    {channel.group && (
                      <span className="truncate max-w-[16rem]">{channel.group}</span>
                    )}
                    {qualityTag && (
                      <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/12 text-xs font-bold text-white/90 shrink-0">
                        {qualityTag}
                      </span>
                    )}
                    {hdrTag && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/30 text-xs font-bold text-amber-300 shrink-0">
                        {hdrTag}
                      </span>
                    )}
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white text-shadow-tv truncate min-w-0">
                    {channel.name}
                  </h1>
                </>
              )}
            </div>
          </div>

          {/* Quiet Up-Next Caption — Shown ONLY when genuine EPG exists */}
          {genuineNext && (
            <div className="hidden md:flex flex-col items-end text-right shrink-0 max-w-xs">
              <span className="text-xs uppercase tracking-wider font-bold text-white/50">
                {t('player.upNext')} ·{' '}
                {formatTime(genuineNext.start, { hour: '2-digit', minute: '2-digit' })}
              </span>
              <span className="text-sm font-semibold text-white/90 truncate max-w-[16rem] mt-0.5">
                {genuineNext.title}
              </span>
            </div>
          )}
        </div>

        {/* Adaptive Progress Treatment: Interactive DVR/VOD Scrubber OR Thin Real-EPG Hairline */}
        {showInteractiveScrubber ? (
          <div className="flex items-center space-x-3">
            <div
              role="slider"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(currentTime)}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const clickPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                onSeek(clickPct * duration);
              }}
              className="relative flex-1 h-1.5 hover:h-2.5 bg-white/20 rounded-full overflow-hidden cursor-pointer transition-all"
            >
              <div
                className="absolute left-0 top-0 bottom-0 bg-[var(--tv-accent)] rounded-full"
                style={{ width: `${seekProgressPct}%` }}
              />
            </div>
            <span className="font-mono text-xs font-semibold text-white/75 shrink-0">
              {formatSecs(currentTime)} / {formatSecs(duration)}
            </span>
          </div>
        ) : genuineCurrent ? (
          <div className="relative w-full h-[3px] bg-white/15 rounded-full overflow-hidden">
            <div
              className="absolute left-0 top-0 bottom-0 bg-[var(--tv-accent)] rounded-full transition-all duration-300"
              style={{ width: `${epgProgressPct}%` }}
            />
          </div>
        ) : null}

        {/* Sleek Icon-First Control Bar */}
        <div className="flex items-center justify-between gap-4 pt-0.5">
          {/* Left: Transport Controls */}
          <div className="flex items-center space-x-2.5">
            {hasSeekableTimeline && (
              <button
                type="button"
                data-player-control="true"
                data-player-zone="bottom"
                tabIndex={isVisible ? 0 : -1}
                onClick={() => onSeek(currentTime - 10)}
                className="player-pill-btn w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                title={t('player.rewindTitle')}
                aria-label={t('player.rewindTitle')}
              >
                <RotateCcw className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              data-player-control="true"
              data-player-zone="bottom"
              data-player-default-focus="true"
              tabIndex={isVisible ? 0 : -1}
              onClick={onTogglePlay}
              className="player-primary-btn w-12 h-12 sm:w-13 sm:h-13 min-w-[3rem] min-h-[3rem] rounded-full flex items-center justify-center shadow-xl shrink-0 cursor-pointer"
              title={isPlaying ? t('player.pauseTitle') : t('player.playTitle')}
              aria-label={isPlaying ? t('player.pauseTitle') : t('player.playTitle')}
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 sm:w-6 sm:h-6 fill-current" />
              ) : (
                <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-current ml-0.5" />
              )}
            </button>

            {hasSeekableTimeline && (
              <button
                type="button"
                data-player-control="true"
                data-player-zone="bottom"
                tabIndex={isVisible ? 0 : -1}
                onClick={() => onSeek(currentTime + 10)}
                className="player-pill-btn w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                title={t('player.forwardTitle')}
                aria-label={t('player.forwardTitle')}
              >
                <RotateCw className="w-5 h-5" />
              </button>
            )}

            {/* Conditional Return-to-Live Pill ONLY when user paused or seeked behind live */}
            {!isLive && (
              <button
                type="button"
                data-player-control="true"
                data-player-zone="bottom"
                tabIndex={isVisible ? 0 : -1}
                onClick={onGoToLive}
                className="player-pill-btn px-4 h-11 rounded-full font-bold text-xs sm:text-sm flex items-center space-x-2 shrink-0 cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full bg-[var(--tv-accent)] shrink-0" />
                <span>{t('player.returnToLive')}</span>
              </button>
            )}
          </div>

          {/* Right: Clean Quick Actions */}
          <div className="flex items-center space-x-2.5 shrink-0">
            <button
              type="button"
              data-player-control="true"
              data-player-zone="bottom"
              tabIndex={isVisible ? 0 : -1}
              onClick={onOpenChannelPicker}
              className="player-pill-btn px-4 h-11 rounded-full text-xs sm:text-sm font-bold flex items-center space-x-2 shrink-0 cursor-pointer"
              title={t('player.channelsBtn')}
            >
              <List className="w-4 h-4 shrink-0" />
              <span>{t('player.channelsBtn')}</span>
            </button>

            {onOpenEpg && (
              <button
                type="button"
                data-player-control="true"
                data-player-zone="bottom"
                tabIndex={isVisible ? 0 : -1}
                onClick={onOpenEpg}
                className="player-pill-btn w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                title={t('switcher.epgLabel')}
                aria-label={t('switcher.epgLabel')}
              >
                <Calendar className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              data-player-control="true"
              data-player-zone="bottom"
              tabIndex={isVisible ? 0 : -1}
              onClick={onToggleFavorite}
              className="player-pill-btn w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
              title={isFavorite ? t('player.removeFavorite') : t('player.addFavorite')}
              aria-label={isFavorite ? t('player.removeFavorite') : t('player.addFavorite')}
            >
              <Heart
                className={`w-5 h-5 ${isFavorite ? 'text-rose-500 fill-rose-500' : ''}`}
              />
            </button>

            <button
              type="button"
              data-player-control="true"
              data-player-zone="bottom"
              tabIndex={isVisible ? 0 : -1}
              onClick={onOpenAudioSubs}
              className="player-pill-btn w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
              title={t('player.audioSub')}
              aria-label={t('player.audioSub')}
            >
              <Subtitles className="w-5 h-5" />
            </button>

            <button
              type="button"
              data-player-control="true"
              data-player-zone="bottom"
              tabIndex={isVisible ? 0 : -1}
              onClick={onOpenStreamInfo}
              className="player-pill-btn w-11 h-11 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
              title={t('player.diagnostics')}
              aria-label={t('player.diagnostics')}
            >
              <Info className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
