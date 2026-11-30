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
    <div
      className="fixed inset-0 z-50 select-none"
      onClick={onClose}
      style={{
        background: 'linear-gradient(to right, rgba(4, 6, 12, 0.78) 0%, rgba(4, 6, 12, 0.18) 100%)',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fixed top-4 bottom-4 left-4 w-[clamp(20rem,25vw,28rem)] rounded-3xl bg-[#090d16]/96 border border-white/12 p-5 flex flex-col shadow-2xl"
      >
        <div className="flex items-center justify-between pb-3.5 border-b border-white/10">
          <div className="flex items-center space-x-2.5 min-w-0 flex-1 mr-2">
            <Radio className="w-5 h-5 text-[var(--tv-accent)] shrink-0" />
            <h3 className="text-base sm:text-lg font-extrabold text-white truncate min-w-0">
              {t('player.channelSwitcher')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tv-focusable w-10 h-10 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 border border-white/10 text-zinc-200 hover:text-white shrink-0 cursor-pointer"
            title={t('common.close')}
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 mt-3.5 overflow-hidden">
          <VirtualList
            items={channels}
            itemHeight={Math.round(4.35 * rootFs)}
            viewportHeight={620}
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
                  className={`mx-1 p-3 rounded-2xl cursor-pointer flex items-center justify-between border transition-colors ${
                    isCurrent
                      ? 'bg-white text-[#090d16] border-white font-black shadow-lg'
                      : isFocused
                      ? 'bg-white/15 text-white border-[var(--tv-accent)]'
                      : 'hover:bg-white/10 text-zinc-200 border-transparent'
                  }`}
                >
                  <div className="flex items-center space-x-3 min-w-0 flex-1 overflow-hidden pr-2">
                    <span
                      className={`text-sm font-mono font-extrabold shrink-0 ${
                        isCurrent ? 'text-[#090d16]' : 'text-[var(--tv-accent)]'
                      }`}
                    >
                      #{ch.num}
                    </span>
                    <div className="min-w-0 flex-1 overflow-hidden leading-tight">
                      <div className="text-sm sm:text-base truncate whitespace-nowrap font-bold">
                        {ch.name}
                      </div>
                      <div
                        className={`text-xs truncate whitespace-nowrap mt-0.5 font-medium ${
                          isCurrent ? 'text-[#090d16]/75' : 'text-white/60'
                        }`}
                      >
                        {ch.group}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center space-x-2 shrink-0">
                    {ch.resolution === '4K' && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-xs font-bold uppercase shrink-0 ${
                          isCurrent
                            ? 'bg-[#090d16]/15 text-[#090d16]'
                            : 'bg-white/10 border border-white/12 text-white'
                        }`}
                      >
                        {t('common.uhd4k')}
                      </span>
                    )}
                    {isFav && <Heart className="w-4 h-4 fill-rose-500 text-rose-500 shrink-0" />}
                  </div>
                </div>
              );
            }}
          />
        </div>
      </div>
    </div>
  );
});
