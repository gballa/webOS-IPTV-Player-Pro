import React from 'react';
import { X, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, CornerDownLeft, Play, Pause, FastForward, Rewind } from 'lucide-react';
import { globalRemote, RemoteAction } from '../../services/RemoteController';
import { useTranslation } from '../../i18n';

interface RemoteSimModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const RemoteSimModal: React.FC<RemoteSimModalProps> = ({ isOpen, onClose }) => {
  const { t } = useTranslation();
  if (!isOpen) return null;

  const trigger = (action: RemoteAction, num?: number) => {
    globalRemote.emitSimulated(action, num);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85">
      <div className="bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] text-[var(--tv-text-primary)] rounded-3xl p-6 w-[400px] shadow-2xl relative select-none">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-[var(--tv-border)]">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[var(--tv-text-primary)] flex items-center space-x-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--tv-accent)] shrink-0"></span>
              <span className="truncate">{t('remote.title')}</span>
            </h3>
            <p className="text-xs text-[var(--tv-text-secondary)] truncate">{t('remote.subtitle')}</p>
          </div>
          <button
            onClick={onClose}
            className="tv-focusable p-1.5 rounded-full hover:bg-white/10 text-[var(--tv-text-secondary)] hover:text-[var(--tv-text-primary)] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Remote Body */}
        <div className="py-4 space-y-4">
          {/* Numbers 1-9 & 0 */}
          <div className="grid grid-cols-3 gap-2">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
              <button
                key={num}
                onClick={() => trigger('NUMBER', num)}
                className="tv-focusable py-2.5 bg-[var(--tv-bg-elevated)] hover:bg-white/15 active:bg-[var(--tv-accent)] active:text-black rounded-lg text-sm font-bold text-[var(--tv-text-primary)] transition-colors"
              >
                {num}
              </button>
            ))}
            <div className="flex items-center justify-center text-xs text-[var(--tv-text-muted)] truncate">{t('remote.info')}</div>
            <button
              onClick={() => trigger('NUMBER', 0)}
              className="tv-focusable py-2.5 bg-[var(--tv-bg-elevated)] hover:bg-white/15 active:bg-[var(--tv-accent)] active:text-black rounded-lg text-sm font-bold text-[var(--tv-text-primary)] transition-colors"
            >
              0
            </button>
            <div className="flex items-center justify-center text-xs text-[var(--tv-text-muted)] truncate">{t('remote.guide')}</div>
          </div>

          {/* D-Pad Controller */}
          <div className="relative w-48 h-48 mx-auto my-2 rounded-full bg-[#1c1c24] border-2 border-white/15 p-2 shadow-inner flex items-center justify-center">
            {/* UP */}
            <button
              onClick={() => trigger('UP')}
              title={t('remote.upTitle')}
              className="absolute top-2 left-1/2 -translate-x-1/2 p-2 hover:bg-white/15 active:bg-cyan-500 active:text-black rounded-full text-zinc-200"
            >
              <ChevronUp className="w-6 h-6" />
            </button>
            {/* DOWN */}
            <button
              onClick={() => trigger('DOWN')}
              title={t('remote.downTitle')}
              className="absolute bottom-2 left-1/2 -translate-x-1/2 p-2 hover:bg-white/15 active:bg-cyan-500 active:text-black rounded-full text-zinc-200"
            >
              <ChevronDown className="w-6 h-6" />
            </button>
            {/* LEFT */}
            <button
              onClick={() => trigger('LEFT')}
              title={t('remote.leftTitle')}
              className="absolute left-2 top-1/2 -translate-y-1/2 p-2 hover:bg-white/15 active:bg-cyan-500 active:text-black rounded-full text-zinc-200"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
            {/* RIGHT */}
            <button
              onClick={() => trigger('RIGHT')}
              title={t('remote.rightTitle')}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 hover:bg-white/15 active:bg-cyan-500 active:text-black rounded-full text-zinc-200"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
            {/* CENTER OK */}
            <button
              onClick={() => trigger('ENTER')}
              title={t('remote.okTitle')}
              className="tv-focusable w-16 h-16 rounded-full bg-[var(--tv-accent)] hover:opacity-90 active:scale-95 text-black font-extrabold text-sm flex items-center justify-center shadow-lg transition-transform"
            >
              {t('common.ok')}
            </button>
          </div>

          {/* Action Row: Back, Channel Up/Down */}
          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={() => trigger('BACK')}
              className="py-2.5 px-3 bg-red-500/20 border border-red-500/30 hover:bg-red-500/30 active:bg-red-500 active:text-white rounded-lg text-xs font-bold text-red-300 flex items-center justify-center space-x-1 min-w-0"
            >
              <CornerDownLeft className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t('common.back')}</span>
            </button>
            <button
              onClick={() => trigger('CH_UP')}
              className="py-2.5 bg-white/5 hover:bg-white/15 active:bg-cyan-500 active:text-black rounded-lg text-xs font-bold text-zinc-200 truncate"
            >
              {t('remote.chPlus')}
            </button>
            <button
              onClick={() => trigger('CH_DOWN')}
              className="py-2.5 bg-white/5 hover:bg-white/15 active:bg-cyan-500 active:text-black rounded-lg text-xs font-bold text-zinc-200 truncate"
            >
              {t('remote.chMinus')}
            </button>
          </div>

          {/* Color Keys (webOS 403, 404, 405, 406) */}
          <div className="grid grid-cols-4 gap-2 pt-1">
            <button
              onClick={() => trigger('RED')}
              className="py-2 rounded-lg bg-red-600 hover:bg-red-500 active:scale-95 text-[11px] font-bold text-white shadow-md shadow-red-600/20 truncate"
              title={t('remote.epgTitle')}
            >
              {t('remote.epg')}
            </button>
            <button
              onClick={() => trigger('GREEN')}
              className="py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-[11px] font-bold text-white shadow-md shadow-emerald-600/20 truncate"
              title={t('remote.favTitle')}
            >
              {t('remote.fav')}
            </button>
            <button
              onClick={() => trigger('YELLOW')}
              className="py-2 rounded-lg bg-yellow-500 hover:bg-yellow-400 active:scale-95 text-[11px] font-bold text-black shadow-md shadow-yellow-500/20 truncate"
              title={t('remote.osdTitle')}
            >
              {t('remote.osd')}
            </button>
            <button
              onClick={() => trigger('BLUE')}
              className="py-2 rounded-lg bg-blue-600 hover:bg-blue-500 active:scale-95 text-[11px] font-bold text-white shadow-md shadow-blue-600/20 truncate"
              title={t('remote.setupTitle')}
            >
              {t('remote.setup')}
            </button>
          </div>

          {/* Media Playback Keys */}
          <div className="flex items-center justify-around pt-1 border-t border-white/10">
            <button
              onClick={() => trigger('REWIND')}
              title={t('remote.seekBackTitle')}
              className="p-2 hover:bg-white/10 rounded-lg text-zinc-300"
            >
              <Rewind className="w-4 h-4" />
            </button>
            <button
              onClick={() => trigger('PLAY')}
              title={t('remote.playTitle')}
              className="p-2 hover:bg-white/10 rounded-lg text-zinc-300"
            >
              <Play className="w-4 h-4" />
            </button>
            <button
              onClick={() => trigger('PAUSE')}
              title={t('remote.pauseTitle')}
              className="p-2 hover:bg-white/10 rounded-lg text-zinc-300"
            >
              <Pause className="w-4 h-4" />
            </button>
            <button
              onClick={() => trigger('FAST_FORWARD')}
              title={t('remote.seekFwdTitle')}
              className="p-2 hover:bg-white/10 rounded-lg text-zinc-300"
            >
              <FastForward className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="pt-2 text-center text-[10px] text-zinc-500 border-t border-white/5">
          {t('remote.footerTip')}
        </div>
      </div>
    </div>
  );
};
