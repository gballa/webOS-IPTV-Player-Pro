import React from 'react';
import { X, Radio, Heart } from 'lucide-react';
import { Channel } from '../../types/iptv';
import { VirtualList } from '../Common/VirtualList';
import { useTranslation } from '../../i18n';

interface ChannelQuickPickerProps {
  isOpen: boolean;
  onClose: () => void;
  channels: Channel[];
  currentChannelId: string;
  onSelectChannel: (channel: Channel) => void;
  favoriteIds: string[];
}

export const ChannelQuickPicker: React.FC<ChannelQuickPickerProps> = React.memo(({
  isOpen,
  onClose,
  channels,
  currentChannelId,
  onSelectChannel,
  favoriteIds,
}) => {
  const { t } = useTranslation();
  const [rootFs, setRootFs] = React.useState(16);

  React.useEffect(() => {
    const updateFs = () => {
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (!isNaN(fs) && fs > 0) setRootFs(fs);
    };
    updateFs();
    window.addEventListener('resize', updateFs);
    return () => window.removeEventListener('resize', updateFs);
  }, []);

  if (!isOpen) return null;

  const currentIdx = channels.findIndex((c) => c.id === currentChannelId);

  return (
    <div className="fixed inset-y-0 left-0 w-[clamp(20rem,26vw,30rem)] z-50 bg-[#0d1018]/98 border-r-2 border-[var(--tv-border)] p-6 flex flex-col shadow-2xl select-none">
      <div className="flex items-center justify-between pb-4 border-b border-[var(--tv-border)]">
        <div className="flex items-center space-x-2.5 min-w-0 flex-1 mr-2">
          <Radio className="w-5 h-5 text-[var(--tv-accent)] shrink-0" />
          <h3 className="text-base sm:text-lg font-black text-white truncate min-w-0">
            {t('player.channelSwitcher')}
          </h3>
        </div>
        <button
          onClick={onClose}
          className="tv-focusable p-2 min-h-[2.75rem] min-w-[2.75rem] flex items-center justify-center rounded-full hover:bg-white/15 text-zinc-300 hover:text-white shrink-0"
          title={t('common.close')}
          aria-label={t('common.close')}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 mt-4 overflow-hidden">
        <VirtualList
          items={channels}
          itemHeight={Math.round(4.5 * rootFs)}
          viewportHeight={600}
          overscan={2}
          maxDomNodes={15}
          focusedIndex={currentIdx}
          getItemKey={(ch) => ch.id}
          renderItem={(ch, _, isFocused) => {
            const isCurrent = ch.id === currentChannelId;
            const isFav = favoriteIds.includes(ch.id);

            return (
              <div
                onClick={() => {
                  onSelectChannel(ch);
                  onClose();
                }}
                className={`mx-1 p-3 rounded-xl cursor-pointer flex items-center justify-between transition-colors ${
                  isCurrent
                    ? 'bg-[var(--tv-accent)] text-black font-black shadow-md shadow-[var(--tv-accent-glow)]'
                    : isFocused
                    ? 'bg-white/20 text-white border-2 border-[var(--tv-accent)]'
                    : 'hover:bg-white/10 text-zinc-200 border border-transparent'
                }`}
              >
                <div className="flex items-center space-x-3.5 min-w-0 flex-1 overflow-hidden pr-2">
                  <span className={`text-sm sm:text-base font-mono font-black shrink-0 ${isCurrent ? 'text-black' : 'text-[var(--tv-accent)]'}`}>
                    #{ch.num.toString().padStart(2, '0')}
                  </span>
                  <div className="min-w-0 flex-1 overflow-hidden leading-tight">
                    <div className="text-sm sm:text-base truncate whitespace-nowrap font-extrabold">{ch.name}</div>
                    <div className={`text-xs truncate whitespace-nowrap mt-0.5 font-semibold ${isCurrent ? 'text-black/80' : 'text-zinc-300'}`}>
                      {ch.group}
                    </div>
                  </div>
                </div>

                <div className="flex items-center space-x-2 shrink-0">
                  {ch.resolution === '4K' && (
                    <span className="px-2 py-0.5 rounded bg-black/40 border border-white/15 text-xs font-black uppercase shrink-0">
                      {t('common.uhd4k')}
                    </span>
                  )}
                  {isFav && <Heart className="w-4 h-4 fill-red-500 text-red-500 shrink-0" />}
                </div>
              </div>
            );
          }}
        />
      </div>
    </div>
  );
});
