import React from 'react';
import { useTranslation } from '../../i18n';

interface NumberOverlayProps {
  inputBuffer: string;
}

export const NumberOverlay: React.FC<NumberOverlayProps> = React.memo(({ inputBuffer }) => {
  const { t } = useTranslation();

  if (!inputBuffer) return null;

  return (
    <div className="fixed top-12 right-12 z-50 pointer-events-none">
      <div
        className="flex items-center space-x-4 px-7 py-5 rounded-2xl bg-black/95 border-2 border-[var(--tv-accent)] shadow-2xl"
        style={{ boxShadow: '0 8px 32px var(--tv-accent-glow)' }}
      >
        <span className="text-sm font-black uppercase tracking-wider text-[var(--tv-accent)] shrink-0">
          {t('player.channelLabel')}
        </span>
        <span className="text-5xl font-black text-white font-mono tracking-widest">{inputBuffer}</span>
      </div>
    </div>
  );
});
