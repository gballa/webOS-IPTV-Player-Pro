import React from 'react';
import { X, Volume2, Subtitles, Check } from 'lucide-react';
import { MediaTrack } from '../../types/iptv';
import { useTranslation } from '../../i18n';

interface AudioSubtitleSelectorProps {
  isOpen: boolean;
  onClose: () => void;
  audioTracks: MediaTrack[];
  subtitleTracks: MediaTrack[];
  currentAudioId: number;
  currentSubtitleId: number;
  onSelectAudio: (id: number) => void;
  onSelectSubtitle: (id: number) => void;
}

export const AudioSubtitleSelector: React.FC<AudioSubtitleSelectorProps> = ({
  isOpen,
  onClose,
  audioTracks,
  subtitleTracks,
  currentAudioId,
  currentSubtitleId,
  onSelectAudio,
  onSelectSubtitle,
}) => {
  const { t } = useTranslation();

  if (!isOpen) return null;

  return (
    <div className="fixed inset-y-0 right-0 w-80 z-50 bg-[var(--tv-bg-surface)] border-l border-[var(--tv-border)] p-6 flex flex-col shadow-2xl select-none text-[var(--tv-text-primary)]">
      <div className="flex items-center justify-between pb-4 border-b border-[var(--tv-border)]">
        <h3 className="text-base font-bold text-[var(--tv-text-primary)] flex items-center space-x-2 min-w-0">
          <span className="truncate">{t('player.audioAndSubtitles')}</span>
        </h3>
        <button
          onClick={onClose}
          className="tv-focusable p-1.5 rounded-full hover:bg-white/10 text-[var(--tv-text-secondary)] hover:text-[var(--tv-text-primary)] shrink-0"
          title={t('common.close')}
          aria-label={t('common.close')}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto py-4 space-y-6">
        {/* Audio Tracks */}
        <div>
          <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--tv-text-secondary)] uppercase tracking-wider mb-2">
            <Volume2 className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
            <span className="truncate">{t('player.audioStream')}</span>
          </div>
          <div className="space-y-1.5">
            {audioTracks.length === 0 ? (
              <div className="p-3 rounded-xl bg-[var(--tv-bg-elevated)] border border-[var(--tv-border)] text-xs text-[var(--tv-text-secondary)]">
                {t('player.defaultStereo')}
              </div>
            ) : (
              audioTracks.map((track) => (
                <button
                  key={track.id}
                  onClick={() => onSelectAudio(track.id)}
                  className={`tv-focusable w-full p-3 rounded-xl text-left text-xs font-semibold flex items-center justify-between transition-colors ${
                    track.id === currentAudioId
                      ? 'bg-[var(--tv-accent)] text-black'
                      : 'bg-[var(--tv-bg-elevated)] hover:bg-white/10 text-[var(--tv-text-primary)]'
                  }`}
                >
                  <span className="truncate min-w-0 pr-2">{track.name} ({track.lang.toUpperCase()})</span>
                  {track.id === currentAudioId && <Check className="w-4 h-4 shrink-0" />}
                </button>
              ))
            )}
          </div>
        </div>

        {/* Subtitles */}
        <div>
          <div className="flex items-center space-x-2 text-xs font-semibold text-[var(--tv-text-secondary)] uppercase tracking-wider mb-2">
            <Subtitles className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
            <span className="truncate">{t('player.subtitles')}</span>
          </div>
          <div className="space-y-1.5">
            <button
              onClick={() => onSelectSubtitle(-1)}
              className={`tv-focusable w-full p-3 rounded-xl text-left text-xs font-semibold flex items-center justify-between transition-colors ${
                currentSubtitleId === -1
                  ? 'bg-[var(--tv-accent)] text-black'
                  : 'bg-[var(--tv-bg-elevated)] hover:bg-white/10 text-[var(--tv-text-primary)]'
              }`}
            >
              <span className="truncate min-w-0 pr-2">{t('player.subtitlesOff')}</span>
              {currentSubtitleId === -1 && <Check className="w-4 h-4 shrink-0" />}
            </button>
            {subtitleTracks.map((track) => (
              <button
                key={track.id}
                onClick={() => onSelectSubtitle(track.id)}
                className={`tv-focusable w-full p-3 rounded-xl text-left text-xs font-semibold flex items-center justify-between transition-colors ${
                  track.id === currentSubtitleId
                    ? 'bg-[var(--tv-accent)] text-black'
                    : 'bg-[var(--tv-bg-elevated)] hover:bg-white/10 text-[var(--tv-text-primary)]'
                }`}
              >
                <span className="truncate min-w-0 pr-2">{track.name} ({track.lang.toUpperCase()})</span>
                {track.id === currentSubtitleId && <Check className="w-4 h-4 shrink-0" />}
              </button>
            ))}
          </div>
        </div>
      </div>

      <button
        onClick={onClose}
        className="tv-focusable w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs cursor-pointer shrink-0"
      >
        {t('common.done')}
      </button>
    </div>
  );
};
