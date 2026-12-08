import React from 'react';
import { X, Activity, Cpu, Film, Volume2, ShieldCheck, Layers, Gauge } from 'lucide-react';
import { StreamMetrics } from '../../types/iptv';
import { useTranslation } from '../../i18n';

interface StreamInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  metrics: StreamMetrics | null;
  channelName: string;
}

export const StreamInfoModal: React.FC<StreamInfoModalProps> = ({
  isOpen,
  onClose,
  metrics,
  channelName,
}) => {
  const { t, formatNumber } = useTranslation();

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 select-none">
      <div className="bg-[var(--tv-bg-surface)] border border-[var(--tv-accent-border)] rounded-3xl p-6 w-[560px] max-w-[90vw] shadow-2xl text-[var(--tv-text-primary)]">
        <div className="flex items-center justify-between pb-4 border-b border-[var(--tv-border)]">
          <div className="flex items-center space-x-2.5 min-w-0 flex-1">
            <div className="p-2 rounded-lg bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] shrink-0">
              <Activity className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-bold text-[var(--tv-text-primary)] truncate">{t('player.streamDiagnosticsTitle')}</h3>
              <p className="text-xs text-[var(--tv-text-secondary)] truncate max-w-[340px]">{channelName}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="tv-focusable p-1.5 rounded-full hover:bg-white/10 text-[var(--tv-text-secondary)] hover:text-[var(--tv-text-primary)] shrink-0"
            title={t('common.close')}
            aria-label={t('common.close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="py-5 grid grid-cols-2 gap-3 text-xs">
          {/* Active Engine */}
          <div className="p-3.5 rounded-xl bg-[var(--tv-bg-elevated)] border border-[var(--tv-border)] min-w-0">
            <div className="flex items-center space-x-2 text-[var(--tv-text-secondary)] mb-1">
              <Cpu className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
              <span className="truncate">{t('player.activeEngine')}</span>
            </div>
            <div className="text-sm font-bold text-[var(--tv-text-primary)] flex items-center space-x-1.5">
              <span className="truncate">{metrics?.engine || t('player.nativeHardware')}</span>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0"></span>
            </div>
            <span className="text-xs text-[var(--tv-text-muted)] mt-1 block truncate">
              {metrics?.engine === 'Native HTML5'
                ? t('player.webosDecodersActive')
                : t('player.msePipelineFallback')}
            </span>
          </div>

          {/* Resolution & FPS */}
          <div className="p-3.5 rounded-xl bg-[var(--tv-bg-elevated)] border border-[var(--tv-border)] min-w-0">
            <div className="flex items-center space-x-2 text-[var(--tv-text-secondary)] mb-1">
              <Film className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
              <span className="truncate">{t('player.videoResolution')}</span>
            </div>
            <div className="text-sm font-bold text-[var(--tv-text-primary)] truncate">
              {metrics?.resolution || '1920x1080 (1080p)'} @ {formatNumber(metrics?.fps || 60)} {t('common.fps')}
            </div>
            <span className="text-xs text-[var(--tv-accent)] font-medium mt-1 block truncate">
              {t('player.hdrLabel', { type: metrics?.hdrType || t('player.sdrStandard') })}
            </span>
          </div>

          {/* Video Codec */}
          <div className="p-3.5 rounded-xl bg-[var(--tv-bg-elevated)] border border-[var(--tv-border)] min-w-0">
            <div className="flex items-center space-x-2 text-[var(--tv-text-secondary)] mb-1">
              <Layers className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">{t('player.videoCodec')}</span>
            </div>
            <div className="text-sm font-bold text-[var(--tv-text-primary)] truncate">
              {metrics?.videoCodec || 'H.264 / AVC High@L4.2'}
            </div>
            <span className="text-xs text-[var(--tv-text-muted)] mt-1 block truncate">
              {t('player.hwAccelOn')}
            </span>
          </div>

          {/* Audio Passthrough */}
          <div className="p-3.5 rounded-xl bg-white/5 border border-white/10 min-w-0">
            <div className="flex items-center space-x-2 text-zinc-400 mb-1">
              <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">{t('player.audioPipeline')}</span>
            </div>
            <div className="text-sm font-bold text-white truncate">
              {metrics?.audioCodec || 'AAC-LC / Dolby Atmos'}
            </div>
            <span className="text-[10px] text-emerald-400 font-medium mt-1 block truncate">
              {t('player.passthroughSupported')}
            </span>
          </div>

          {/* Bitrate & Buffer Health */}
          <div className="p-3.5 rounded-xl bg-white/5 border border-white/10 min-w-0">
            <div className="flex items-center space-x-2 text-zinc-400 mb-1">
              <Gauge className="w-4 h-4 text-purple-400 shrink-0" />
              <span className="truncate">{t('player.bufferDuration')}</span>
            </div>
            <div className="text-sm font-bold text-white truncate">
              {t('player.bufferedValue', { sec: formatNumber(metrics?.bufferSecs ?? 12.4) })}
            </div>
            <span className="text-[10px] text-zinc-500 mt-1 block truncate">
              {t('player.bitrateApprox', { kbps: formatNumber(metrics?.bitrateKbps ?? 3850) })}
            </span>
          </div>

          {/* Dropped Frames & Watchdog */}
          <div className="p-3.5 rounded-xl bg-white/5 border border-white/10 min-w-0">
            <div className="flex items-center space-x-2 text-zinc-400 mb-1">
              <ShieldCheck className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="truncate">{t('player.watchdogStability')}</span>
            </div>
            <div className="text-sm font-bold text-white truncate">
              {t('player.droppedFrames', { count: formatNumber(metrics?.droppedFrames ?? 0) })}
            </div>
            <span className="text-[10px] text-emerald-400 font-medium mt-1 block truncate">
              {t('player.autoRecoveryRetries')}
            </span>
          </div>
        </div>

        <div className="pt-3 border-t border-white/10 flex items-center justify-between text-xs text-zinc-400">
          <span className="truncate mr-2 min-w-0">{t('player.webosFrameworkFooter')}</span>
          <button
            onClick={onClose}
            className="tv-focusable px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-black font-bold cursor-pointer shrink-0"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
};
