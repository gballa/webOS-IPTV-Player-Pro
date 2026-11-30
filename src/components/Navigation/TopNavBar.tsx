import React, { useState, useEffect } from 'react';
import { Radio, Clock, Zap, Mic } from 'lucide-react';
import {
  TvHomeIcon,
  TvLiveIcon,
  TvMoviesIcon,
  TvSeriesIcon,
  TvSettingsIcon,
  TvSearchIcon,
} from '../Common/TvAppIcons';
import { AppTab } from '../../types/iptv';
import { useTranslation } from '../../i18n';

interface TopNavBarProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onOpenRemoteSim: () => void;
  onOpenSearch: () => void;
  onOpenQuickSwitcher: () => void;
  favoritesCount?: number;
}

export const TopNavBar: React.FC<TopNavBarProps> = React.memo(({
  activeTab,
  onTabChange,
  onOpenRemoteSim,
  onOpenSearch,
  onOpenQuickSwitcher,
}) => {
  const { t, locale, formatTime } = useTranslation();
  const [timeStr, setTimeStr] = useState(() => formatTime(new Date()));

  // Digital clock that synchronizes and updates every minute
  useEffect(() => {
    const updateTime = () => {
      setTimeStr(formatTime(new Date()));
    };

    updateTime();

    // Calculate milliseconds until the next minute boundary
    const now = new Date();
    const msUntilNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();

    let minuteInterval: ReturnType<typeof setInterval> | null = null;
    const timeout = setTimeout(() => {
      updateTime();
      // Tick every minute (60,000 ms)
      minuteInterval = setInterval(updateTime, 60000);
    }, msUntilNextMinute);

    return () => {
      clearTimeout(timeout);
      if (minuteInterval) clearInterval(minuteInterval);
    };
  }, [locale, formatTime]);

  const navItems: { id: AppTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'home', label: t('nav.home'), icon: <TvHomeIcon className="w-5 h-5" /> },
    { id: 'live', label: t('nav.live'), icon: <TvLiveIcon className="w-5 h-5" /> },
    { id: 'vod', label: t('nav.vod'), icon: <TvMoviesIcon className="w-5 h-5" /> },
    { id: 'series', label: t('nav.series'), icon: <TvSeriesIcon className="w-5 h-5" /> },
    { id: 'settings', label: t('nav.settings'), icon: <TvSettingsIcon className="w-5 h-5" /> },
  ];

  return (
    <header className="h-[var(--tv-header-height,4.85rem)] px-4 sm:px-6 flex items-center justify-between border-b border-[var(--tv-border)] bg-[var(--tv-bg-primary)] z-30 select-none shrink-0 gap-3">
      {/* Brand & Badge */}
      <button
        onClick={() => onTabChange('home')}
        className="tv-focusable flex items-center space-x-3 text-left cursor-pointer group rounded-2xl px-2.5 py-1.5 focus:outline-none shrink-0"
      >
        <div className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-2xl overflow-hidden shadow-lg transition-transform duration-200 group-hover:scale-105 shrink-0 bg-[#121212] border border-white/25">
          <img
            src="./assets/largeIcon.png"
            alt={t('common.appFullName')}
            className="w-full h-full object-cover"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = './assets/icon.png';
            }}
          />
        </div>
        <div className="flex flex-col justify-center">
          <div className="flex items-center space-x-2 leading-none">
            <span className="font-black tracking-wide text-lg sm:text-xl text-white group-hover:text-[var(--tv-accent)] transition-colors whitespace-nowrap">
              {t('common.appName')}
            </span>
            <span className="px-2 py-0.5 text-xs sm:text-sm font-black rounded-md bg-[var(--tv-accent)] text-black leading-none uppercase shadow-sm">
              {t('common.proBadge')}
            </span>
          </div>
          <span className="text-xs sm:text-sm text-[var(--tv-text-secondary)] font-bold hidden sm:block mt-1 tracking-tight whitespace-nowrap">
            {t('common.webosEdition')}
          </span>
        </div>
      </button>

      {/* Primary Navigation Bar Dock & Quick Switcher */}
      <div className="flex items-center space-x-2 shrink-0 min-w-0">
        <nav className="flex items-center p-1.5 bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] rounded-2xl shadow-inner min-w-0">
          {navItems.map((item, idx) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id)}
                className={`tv-focusable min-h-[3.1rem] px-3.5 rounded-xl text-sm sm:text-base font-black flex items-center space-x-2 transition-all duration-150 shrink-0 ${
                  isActive
                    ? 'bg-[var(--tv-accent)] text-black shadow-md shadow-[var(--tv-accent-glow)]'
                    : 'text-zinc-100 hover:text-white hover:bg-white/10'
                }`}
                title={t('nav.switchTooltip', { label: item.label, num: idx + 1 })}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="hidden md:inline truncate">{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`ml-1 px-2 py-0.5 rounded-full text-xs font-black ${
                      isActive
                        ? 'bg-black text-[var(--tv-accent)]'
                        : 'bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] border border-[var(--tv-accent-border)]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Quick Page Switcher Launcher */}
        <button
          onClick={onOpenQuickSwitcher}
          className="tv-focusable min-h-[3.1rem] px-3 rounded-2xl bg-[var(--tv-bg-surface)] hover:bg-white/15 text-white text-sm font-extrabold flex items-center space-x-1.5 transition-all border border-[var(--tv-border)] shadow-inner shrink-0 whitespace-nowrap"
          title={t('nav.quickSwitcherTooltip')}
        >
          <Zap className="w-4.5 h-4.5 text-[var(--tv-accent)] shrink-0" />
          <span className="text-xs sm:text-sm font-mono font-black px-2 py-0.5 rounded-lg bg-black text-[var(--tv-accent)] border border-[var(--tv-accent-border)] shrink-0">
            {t('nav.quickSwitcherBadge')}
          </span>
        </button>
      </div>

      {/* Right Controls: Search, Remote Simulator & Clock */}
      <div className="flex items-center space-x-2 shrink-0">
        {/* Search button with Voice badge */}
        <button
          onClick={onOpenSearch}
          title={t('nav.searchTooltip')}
          className="tv-focusable min-h-[3.1rem] px-3.5 rounded-2xl bg-[var(--tv-bg-surface)] hover:bg-white/15 border border-[var(--tv-border)] hover:border-yellow-400 text-sm sm:text-base font-extrabold text-white transition-all flex items-center space-x-2 shadow-inner shrink-0 whitespace-nowrap"
        >
          <TvSearchIcon className="w-5 h-5 text-yellow-400 shrink-0" />
          <span className="hidden md:inline">{t('common.search')}</span>
          <Mic className="w-4 h-4 text-rose-400 ml-0.5 hidden sm:inline shrink-0" />
        </button>

        {/* Remote simulator toggle button */}
        <button
          onClick={onOpenRemoteSim}
          title={t('nav.remoteTooltip')}
          className="tv-focusable min-h-[3.1rem] px-3.5 rounded-2xl bg-[var(--tv-bg-surface)] hover:bg-white/15 border border-[var(--tv-border)] hover:border-[var(--tv-accent)] text-sm sm:text-base font-extrabold text-white transition-all flex items-center space-x-2 shadow-inner shrink-0 whitespace-nowrap"
        >
          <Radio className="w-5 h-5 text-[var(--tv-accent)] shrink-0" />
          <span className="hidden lg:inline">{t('nav.remoteLabel')}</span>
        </button>

        {/* Digital Clock + Online Status Display */}
        <div
          className="min-h-[3.1rem] px-3.5 rounded-2xl bg-black border border-white/25 text-white shadow-md flex items-center space-x-2 font-mono shrink-0 select-none"
          title={t('nav.clockTooltip')}
        >
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" title={t('nav.onlineIndicatorTooltip')} />
          <Clock className="w-4.5 h-4.5 text-[var(--tv-accent)] shrink-0" />
          <span className="text-base sm:text-lg font-black text-white tracking-wider">
            {timeStr}
          </span>
        </div>
      </div>
    </header>
  );
});
