import React, { useState, useCallback } from 'react';
import { AppTab, Channel } from '../../types/iptv';
import {
  TvHomeIcon,
  TvLiveIcon,
  TvGuideIcon,
  TvMoviesIcon,
  TvSeriesIcon,
  TvSettingsIcon,
  TvSearchIcon,
  TvQrIcon,
} from '../Common/TvAppIcons';
import { Columns2, Play, Radio } from 'lucide-react';
import { isRadioStreamChannel } from '../Player/RadioStageView';
import { useTranslation } from '../../i18n';

interface SpatialRailProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onOpenSearch: () => void;
  onOpenQrModal?: () => void;
  onOpenMultiView?: () => void;
  onResumeFullscreen?: () => void;
  currentChannel?: Channel | null;
  channelsCount: number;
  favoritesCount: number;
}

/**
 * Unified auto-collapsing left-edge Spatial Rail (64px collapsed -> 208px expanded).
 * Zero backdrop-blur and GPU-safe transitions for webOS Chromium 53+.
 */
export const SpatialRail: React.FC<SpatialRailProps> = React.memo(({
  activeTab,
  onTabChange,
  onOpenSearch,
  onOpenQrModal,
  onOpenMultiView,
  onResumeFullscreen,
  currentChannel,
  channelsCount,
}) => {
  const { t, formatNumber } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);

  const handleFocus = useCallback(() => setIsExpanded(true), []);
  const handleBlur = useCallback((e: React.FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsExpanded(false);
    }
  }, []);

  const navItems: Array<{
    id: string;
    label: string;
    icon: React.ReactNode;
    active: boolean;
    badge?: string;
    onClick: () => void;
  }> = [
    {
      id: 'home',
      label: t('nav.home'),
      icon: <TvHomeIcon className="w-5 h-5" />,
      active: activeTab === 'home',
      onClick: () => onTabChange('home'),
    },
    {
      id: 'live',
      label: t('nav.live'),
      icon: <TvLiveIcon className="w-5 h-5" />,
      active: activeTab === 'live' || activeTab === 'favorites',
      badge: channelsCount > 0 ? formatNumber(channelsCount) : undefined,
      onClick: () => onTabChange('live'),
    },
    {
      id: 'epg',
      label: t('epg.title'),
      icon: <TvGuideIcon className="w-5 h-5" />,
      active: activeTab === 'epg',
      onClick: () => onTabChange('epg'),
    },
    {
      id: 'vod',
      label: t('nav.vod'),
      icon: <TvMoviesIcon className="w-5 h-5" />,
      active: activeTab === 'vod',
      onClick: () => onTabChange('vod'),
    },
    {
      id: 'series',
      label: t('nav.series'),
      icon: <TvSeriesIcon className="w-5 h-5" />,
      active: activeTab === 'series',
      onClick: () => onTabChange('series'),
    },
    {
      id: 'search',
      label: t('common.search'),
      icon: <TvSearchIcon className="w-5 h-5" />,
      active: false,
      onClick: onOpenSearch,
    },
  ];

  return (
    <aside
      data-tv-pane="rail"
      aria-label="Spatial Navigation Rail"
      onFocusCapture={handleFocus}
      onBlurCapture={handleBlur}
      onMouseEnter={() => setIsExpanded(true)}
      onMouseLeave={() => setIsExpanded(false)}
      className={`relative z-30 shrink-0 h-full flex flex-col justify-between bg-[#080c16] border-r border-white/12 py-3 px-2 select-none transition-[width] duration-150 ${
        isExpanded ? 'w-52' : 'w-16'
      }`}
    >
      {/* Brand */}
      <button
        type="button"
        onClick={() => onTabChange('home')}
        className="tv-focusable flex items-center gap-2.5 px-1.5 py-1.5 rounded-xl text-left cursor-pointer overflow-hidden"
      >
        <div className="w-9 h-9 rounded-xl bg-[#111827] border border-white/20 flex items-center justify-center shrink-0 overflow-hidden">
          <img
            src="./assets/largeIcon.png"
            alt={t('common.appFullName')}
            className="w-full h-full object-cover"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = './assets/icon.png';
            }}
          />
        </div>
        {isExpanded && (
          <div className="min-w-0 leading-tight">
            <div className="text-xs font-black text-white truncate">{t('common.appName')}</div>
            <div className="text-[10px] font-black text-[var(--tv-accent)] uppercase tracking-wider">
              {t('common.proBadge')} · OS
            </div>
          </div>
        )}
      </button>

      {/* Primary Tabs */}
      <nav className="flex-1 flex flex-col justify-center gap-1.5 my-3 overflow-y-auto no-scrollbar">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            data-tv-active={item.active ? 'true' : undefined}
            onClick={item.onClick}
            title={item.label}
            className={`tv-focusable h-11 px-3 rounded-xl flex items-center gap-3 transition-colors cursor-pointer overflow-hidden ${
              item.active
                ? 'bg-[var(--tv-accent)] text-black font-black shadow-md'
                : 'text-zinc-300 hover:text-white hover:bg-white/10 font-semibold'
            }`}
          >
            <span className="shrink-0">{item.icon}</span>
            {isExpanded && (
              <>
                <span className="text-sm truncate flex-1 text-left">{item.label}</span>
                {item.badge && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-black shrink-0 ${
                      item.active ? 'bg-black/20 text-black' : 'bg-white/10 text-zinc-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </>
            )}
          </button>
        ))}

        {onOpenMultiView && (
          <button
            type="button"
            onClick={onOpenMultiView}
            title={t('home.multiViewBtn')}
            className="tv-focusable h-11 px-3 rounded-xl flex items-center gap-3 text-emerald-300 hover:text-white hover:bg-emerald-500/15 font-semibold transition-colors cursor-pointer overflow-hidden"
          >
            <Columns2 className="w-5 h-5 shrink-0" />
            {isExpanded && <span className="text-sm truncate flex-1 text-left">{t('nav.multiView')}</span>}
          </button>
        )}
      </nav>

      {/* Bottom Utilities + Active Stream Snap */}
      <div className="space-y-1.5 pt-2 border-t border-white/10">
        {currentChannel && onResumeFullscreen && (
          <button
            type="button"
            onClick={onResumeFullscreen}
            title={`${currentChannel.name} (Fullscreen)`}
            className="tv-focusable w-full h-11 px-3 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 hover:bg-emerald-500/25 flex items-center gap-3 transition-colors cursor-pointer overflow-hidden"
          >
            {isRadioStreamChannel(currentChannel) ? (
              <Radio className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <Play className="w-4 h-4 shrink-0 fill-emerald-400 text-emerald-400" />
            )}
            {isExpanded && (
              <span className="text-xs font-bold truncate flex-1 text-left">
                #{currentChannel.num} {currentChannel.name}
              </span>
            )}
          </button>
        )}

        {onOpenQrModal && (
          <button
            type="button"
            onClick={onOpenQrModal}
            title={t('nav.qrRemote')}
            className="tv-focusable w-full h-11 px-3 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10 flex items-center gap-3 transition-colors cursor-pointer overflow-hidden"
          >
            <TvQrIcon className="w-5 h-5 shrink-0" />
            {isExpanded && <span className="text-sm font-semibold truncate">{t('nav.qrRemote')}</span>}
          </button>
        )}

        <button
          type="button"
          data-tv-active={activeTab === 'settings' ? 'true' : undefined}
          onClick={() => onTabChange('settings')}
          title={t('nav.settings')}
          className={`tv-focusable w-full h-11 px-3 rounded-xl flex items-center gap-3 transition-colors cursor-pointer overflow-hidden ${
            activeTab === 'settings'
              ? 'bg-[var(--tv-accent)] text-black font-black'
              : 'text-zinc-300 hover:text-white hover:bg-white/10 font-semibold'
          }`}
        >
          <TvSettingsIcon className="w-5 h-5 shrink-0" />
          {isExpanded && <span className="text-sm truncate">{t('nav.settings')}</span>}
        </button>
      </div>
    </aside>
  );
});
