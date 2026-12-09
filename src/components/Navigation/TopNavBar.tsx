import React, { useState, useEffect } from 'react';
import { Clock } from 'lucide-react';
import {
  TvHomeIcon,
  TvLiveIcon,
  TvMoviesIcon,
  TvSeriesIcon,
  TvSettingsIcon,
} from '../Common/TvAppIcons';
import { AppTab } from '../../types/iptv';
import { useTranslation } from '../../i18n';

interface TopNavBarProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onOpenRemoteSim?: () => void;
  onOpenSearch?: () => void;
  onOpenQuickSwitcher?: () => void;
  favoritesCount?: number;
}

export const TopNavBar: React.FC<TopNavBarProps> = React.memo(({
  activeTab,
  onTabChange,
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
    { id: 'home', label: t('nav.home'), icon: <TvHomeIcon className="w-4 h-4" /> },
    { id: 'live', label: t('nav.live'), icon: <TvLiveIcon className="w-4 h-4" /> },
    { id: 'vod', label: t('nav.vod'), icon: <TvMoviesIcon className="w-4 h-4" /> },
    { id: 'series', label: t('nav.series'), icon: <TvSeriesIcon className="w-4 h-4" /> },
    { id: 'settings', label: t('nav.settings'), icon: <TvSettingsIcon className="w-4 h-4" /> },
  ];

  return (
    <header className="h-[var(--tv-header-height,4.25rem)] px-3 sm:px-5 flex items-center justify-between border-b border-[var(--tv-border)] bg-[var(--tv-bg-primary)] z-30 select-none shrink-0 gap-2 overflow-hidden">
      {/* Brand & Badge */}
      <button
        onClick={() => onTabChange('home')}
        className="tv-focusable flex items-center gap-2 text-left cursor-pointer group rounded-xl px-1.5 py-1 focus:outline-none shrink-0"
      >
        <div className="relative w-9 h-9 rounded-xl overflow-hidden shadow-md transition-transform duration-200 group-hover:scale-105 shrink-0 bg-[#121212] border border-white/25">
          <img
            src="./assets/largeIcon.png"
            alt={t('common.appFullName')}
            className="w-full h-full object-cover"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = './assets/icon.png';
            }}
          />
        </div>
        <div className="flex items-center gap-1.5 leading-none">
          <span className="hidden lg:inline font-black tracking-wide text-sm xl:text-base text-white group-hover:text-[var(--tv-accent)] transition-colors whitespace-nowrap">
            {t('common.appName')}
          </span>
          <span className="px-1.5 py-0.5 text-[10px] sm:text-xs font-black rounded-md bg-[var(--tv-accent)] text-black leading-none uppercase shadow-sm">
            {t('common.proBadge')}
          </span>
        </div>
      </button>

      {/* Primary Navigation Bar Dock & Quick Switcher */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
        <nav className="flex items-center p-1 bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] rounded-xl shadow-inner min-w-0 gap-0.5 sm:gap-1 overflow-x-auto no-scrollbar">
          {navItems.map((item, idx) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id)}
                className={`tv-focusable min-h-[2.45rem] px-2.5 sm:px-3 rounded-lg text-xs lg:text-sm font-black flex items-center gap-1.5 transition-all duration-150 shrink-0 ${
                  isActive
                    ? 'bg-[var(--tv-accent)] text-black shadow-md shadow-[var(--tv-accent-glow)]'
                    : 'text-zinc-100 hover:text-white hover:bg-white/10'
                }`}
                title={t('nav.switchTooltip', { label: item.label, num: idx + 1 })}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="hidden md:inline whitespace-nowrap">{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-black ${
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
      </div>

      {/* Right Controls: Clock */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Digital Clock + Online Status Display */}
        <div
          className="min-h-[2.45rem] px-2.5 sm:px-3 rounded-xl bg-black border border-white/25 text-white shadow-md flex items-center gap-1.5 font-mono shrink-0 select-none"
          title={t('nav.clockTooltip')}
        >
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" title={t('nav.onlineIndicatorTooltip')} />
          <Clock className="w-3.5 h-3.5 text-[var(--tv-accent)] shrink-0 hidden sm:inline" />
          <span className="text-xs sm:text-sm font-black text-white tracking-wider whitespace-nowrap">
            {timeStr}
          </span>
        </div>
      </div>
    </header>
  );
});
