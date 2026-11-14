import React, { useState, useEffect } from 'react';
import { useTranslation } from '../../i18n';

export interface LoadingScreenProps {
  /** 'fullscreen' covers entire viewport at app startup; 'view' renders an unobtrusive in-app loader */
  variant?: 'fullscreen' | 'view';
  /** Optional custom status text overriding the localized default */
  message?: string;
  /** Optional secondary badge text */
  sublabel?: string;
  /** Optional determinate percentage (0–100); renders laser sweep bar when omitted */
  progress?: number | null;
  /** Enables smooth opacity fade-out exit without blocking pointer events */
  exiting?: boolean;
}

export const LoadingScreen: React.FC<LoadingScreenProps> = React.memo(
  ({ variant = 'fullscreen', message, sublabel, progress = null, exiting = false }) => {
    const { t } = useTranslation();
    const [showQuietPill, setShowQuietPill] = useState(false);

    useEffect(() => {
      if (variant !== 'view') return;
      const timer = setTimeout(() => setShowQuietPill(true), 120);
      return () => clearTimeout(timer);
    }, [variant]);

    const displayMessage =
      message ||
      (variant === 'view' ? t('loader.loadingView') : t('loader.initializing'));
    const displaySublabel = sublabel || t('loader.readyBadge');
    const hasProgress = typeof progress === 'number' && !Number.isNaN(progress);
    const clampedProgress = hasProgress ? Math.max(4, Math.min(100, Math.round(progress!))) : 0;

    // Non-invasive minimal in-app indicator for view transitions (full splash stays startup-only)
    if (variant === 'view') {
      return (
        <div
          role="status"
          aria-live="polite"
          aria-label={displayMessage}
          className="relative flex-1 w-full h-full bg-[#0b0d14] select-none pointer-events-none"
        >
          {/* Subtle top hairline sweep so transitions never feel blocked */}
          <div className="absolute inset-x-0 top-0 h-[2px] bg-white/5 overflow-hidden">
            <div
              className="tv-loader-beam h-full w-1/3"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, var(--tv-accent, #00d2ff) 50%, transparent 100%)',
              }}
            />
          </div>

          {/* Quiet compact corner status pill, deferred 120ms so instant chunks never flash */}
          <div
            className={`absolute top-6 right-8 flex items-center space-x-2.5 px-4 py-2 rounded-full bg-[#131722] border border-white/15 shadow-lg transition-opacity duration-150 ${
              showQuietPill ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div
              className="w-4 h-4 rounded-full border-2 animate-spin shrink-0"
              style={{
                borderColor: 'var(--tv-accent-subtle, rgba(0, 210, 255, 0.25))',
                borderTopColor: 'var(--tv-accent, #00d2ff)',
              }}
            />
            <span className="text-xs sm:text-sm font-bold text-zinc-200 tracking-wide">
              {displayMessage}
            </span>
          </div>
        </div>
      );
    }

    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={displayMessage}
        className={`fixed inset-0 z-[120] flex flex-col items-center justify-center overflow-hidden select-none bg-[#070910] text-white transition-opacity duration-300 ${
          exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        {/* Pure Radial Ambient Stage (Zero CSS blur for 60fps on LG webOS hardware) */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 22% 24%, rgba(0, 210, 255, 0.14) 0%, transparent 45%), radial-gradient(circle at 78% 76%, rgba(168, 85, 247, 0.16) 0%, transparent 48%), radial-gradient(circle at 50% 50%, #0d1221 0%, #06080f 100%)',
          }}
        />

        {/* Subtle Geometric Tiles matching App Launcher DNA */}
        <div className="smarters-geo-tile w-[26rem] h-[26rem] -top-28 -left-24 opacity-25" />
        <div className="smarters-geo-tile w-[32rem] h-[32rem] -bottom-36 -right-28 opacity-20" />

        {/* Centerpiece Stage */}
        <div className="relative z-10 flex flex-col items-center justify-center px-8 text-center max-w-[44rem] w-full">
          {/* Orbital Logo Frame */}
          <div className="relative w-32 h-32 sm:w-36 sm:h-36 lg:w-44 lg:h-44 flex items-center justify-center mb-7">
            {/* Soft Expanding Radar Ring */}
            <div className="tv-loader-pulse absolute inset-1 rounded-full border border-[var(--tv-accent)]/40 pointer-events-none" />

            {/* Outer Cyan/Blue Orbital Arc */}
            <div
              className="tv-loader-orbit-cw absolute inset-0 rounded-full border-[3px] border-transparent pointer-events-none"
              style={{
                borderTopColor: 'var(--tv-accent, #00d2ff)',
                borderRightColor: 'rgba(59, 130, 246, 0.45)',
              }}
            />

            {/* Inner Magenta/Violet Counter-Orbital Arc */}
            <div
              className="tv-loader-orbit-ccw absolute inset-3 rounded-full border-[2.5px] border-transparent pointer-events-none"
              style={{
                borderBottomColor: '#ec4899',
                borderLeftColor: 'rgba(168, 85, 247, 0.5)',
              }}
            />

            {/* App Brand Icon Tile */}
            <div
              className="relative w-20 h-20 sm:w-24 sm:h-24 lg:w-28 lg:h-28 rounded-3xl bg-[#101422] border border-white/20 flex items-center justify-center overflow-hidden shadow-2xl"
              style={{
                boxShadow:
                  '0 18px 42px rgba(0, 0, 0, 0.65), 0 0 28px rgba(0, 210, 255, 0.22)',
              }}
            >
              <img
                src="./assets/icon-512.png"
                alt={t('common.appFullName')}
                className="w-full h-full object-contain p-1.5"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = './assets/largeIcon.png';
                }}
              />
            </div>
          </div>

          {/* Wordmark + PRO Badge */}
          <div className="flex items-center justify-center gap-3 mb-2.5">
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-white">
              {t('common.appName')}
            </h1>
            <span
              className="px-2.5 py-1 rounded-lg text-xs sm:text-sm font-black tracking-wider uppercase text-white shadow-lg"
              style={{
                background: 'linear-gradient(135deg, #00d2ff 0%, #7c3aed 55%, #ec4899 100%)',
              }}
            >
              {t('common.proBadge')}
            </span>
          </div>

          {/* Dynamic Phase Message + Waveform Equalizer */}
          <div className="flex items-center justify-center gap-3 mb-6 min-h-[1.75rem]">
            <div className="flex items-end gap-1 h-4 shrink-0" aria-hidden="true">
              <span className="tv-loader-bar w-1 rounded-full bg-[#00d2ff]" style={{ animationDelay: '0ms' }} />
              <span className="tv-loader-bar w-1 rounded-full bg-[#8b5cf6]" style={{ animationDelay: '160ms' }} />
              <span className="tv-loader-bar w-1 rounded-full bg-[#ec4899]" style={{ animationDelay: '320ms' }} />
            </div>
            <p className="text-sm sm:text-base lg:text-lg font-bold text-slate-200 tracking-wide truncate">
              {displayMessage}
            </p>
          </div>

          {/* Laser Progress Track */}
          <div className="w-72 sm:w-88 lg:w-[26rem] h-2 rounded-full bg-white/10 border border-white/10 overflow-hidden relative shadow-inner mb-4">
            {hasProgress ? (
              <div
                className="h-full rounded-full transition-[width] duration-150"
                style={{
                  width: `${clampedProgress}%`,
                  background: 'linear-gradient(90deg, #00d2ff 0%, #6366f1 55%, #ec4899 100%)',
                }}
              />
            ) : (
              <div
                className="tv-loader-beam h-full w-2/5 rounded-full"
                style={{
                  background: 'linear-gradient(90deg, transparent 0%, #00d2ff 35%, #a855f7 70%, #ec4899 100%)',
                }}
              />
            )}
          </div>

          {/* Engine Telemetry / Edition Pill */}
          <div className="flex items-center justify-center gap-2.5 flex-wrap">
            <span className="px-3 py-1 rounded-full bg-white/5 border border-white/12 text-xs font-extrabold tracking-widest uppercase text-cyan-300">
              {displaySublabel}
            </span>
            {hasProgress && (
              <span className="px-2.5 py-1 rounded-full bg-white/10 text-xs font-mono font-black text-white">
                {clampedProgress}%
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }
);
