import React, { useState, useEffect } from 'react';
import { useTranslation } from '../../i18n';

export interface LoadingScreenProps {
  /** 'fullscreen' covers entire viewport at app startup; 'view' renders a quiet non-invasive in-app whisper loader */
  variant?: 'fullscreen' | 'view';
  /** Optional custom status text overriding the localized default */
  message?: string;
  /** Optional secondary badge text */
  sublabel?: string;
  /** Optional determinate percentage (0–100); renders smooth accent sweep when omitted */
  progress?: number | null;
  /** Enables smooth opacity fade-out exit without blocking pointer events */
  exiting?: boolean;
  errorMessage?: string | null;
  retryLabel?: string;
  continueLabel?: string;
  onRetry?: () => void;
  onContinue?: () => void;
}

/**
 * Calm Squircle Monolith Splash & Non-Invasive In-App Loading Indicator.
 * Zero CSS blur, 60fps GPU-composited animations for LG webOS 4.0+ (Chromium 53+).
 */
export const LoadingScreen: React.FC<LoadingScreenProps> = React.memo(
  ({
    variant = 'fullscreen',
    message,
    progress = null,
    exiting = false,
    errorMessage,
    retryLabel,
    continueLabel,
    onRetry,
    onContinue,
  }) => {
    const { t } = useTranslation();
    const [showQuietPill, setShowQuietPill] = useState(false);

    useEffect(() => {
      if (variant !== 'view') return;
      const timer = setTimeout(() => setShowQuietPill(true), 150);
      return () => clearTimeout(timer);
    }, [variant]);

    const displayMessage =
      message ||
      (variant === 'view' ? t('loader.loadingView') : t('loader.initializing'));
    const hasProgress = typeof progress === 'number' && !Number.isNaN(progress);
    const clampedProgress = hasProgress ? Math.max(6, Math.min(100, Math.round(progress!))) : 0;

    // Non-invasive whisper indicator for lazy view transitions (never flashes on <150ms chunks)
    if (variant === 'view') {
      return (
        <div
          role={errorMessage ? 'alert' : 'status'}
          aria-live={errorMessage ? 'assertive' : 'polite'}
          aria-label={errorMessage || displayMessage}
          className={`relative flex-1 w-full h-full bg-[#0b0d14] select-none ${
            errorMessage
              ? 'flex flex-col items-center justify-center pointer-events-auto'
              : 'pointer-events-none'
          }`}
        >
          {/* Ultra-thin 2px top edge accent sweep */}
          {!errorMessage && (
            <div className="absolute inset-x-0 top-0 h-[2px] bg-white/[0.05] overflow-hidden">
              <div
                className="tv-loader-beam h-full w-1/3"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 0%, var(--tv-accent, #00d2ff) 50%, transparent 100%)',
                }}
              />
            </div>
          )}

          {/* Quiet compact corner squircle pill */}
          <div
            className={`absolute top-5 right-6 flex items-center space-x-2.5 px-3.5 py-2 rounded-xl bg-[#111522] border border-white/12 shadow-lg transition-opacity duration-150 ${
              showQuietPill ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {!errorMessage && (
              <div
                className="w-3.5 h-3.5 rounded-full border-2 animate-spin shrink-0"
                style={{
                  borderColor: 'var(--tv-accent-subtle, rgba(0, 210, 255, 0.22))',
                  borderTopColor: 'var(--tv-accent, #00d2ff)',
                }}
              />
            )}
            <span className="text-xs font-bold text-zinc-200 tracking-wide">
              {errorMessage || displayMessage}
            </span>
          </div>
          {errorMessage && (
            <LoadingActions
              retryLabel={retryLabel}
              continueLabel={continueLabel}
              onRetry={onRetry}
              onContinue={onContinue}
            />
          )}
        </div>
      );
    }

    // Calm Squircle Monolith Boot Splash (aligned 1:1 with index.html #boot-splash)
    return (
      <div
        role={errorMessage ? 'alert' : 'status'}
        aria-live={errorMessage ? 'assertive' : 'polite'}
        aria-label={errorMessage || displayMessage}
        className={`fixed inset-0 z-[120] flex flex-col items-center justify-center overflow-hidden select-none bg-[#06080f] text-white transition-opacity duration-250 ${
          exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(var(--tv-accent-rgb, 0, 210, 255), 0.08) 0%, #06080f 62%)',
        }}
      >
        <div className="relative z-10 flex flex-col items-center justify-center px-8 text-center max-w-md w-full">
          {/* Calm Breathing Squircle Emblem */}
          <div className="relative w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center mb-6">
            <div
              aria-hidden="true"
              className="tv-loader-pulse absolute -inset-2.5 rounded-[2.15rem] border border-[var(--tv-accent)]/30 pointer-events-none"
            />

            <div
              className="relative w-full h-full rounded-[1.75rem] bg-[#0f1422] border border-white/15 flex items-center justify-center overflow-hidden"
              style={{
                boxShadow:
                  '0 20px 44px rgba(0, 0, 0, 0.65), 0 0 24px rgba(var(--tv-accent-rgb, 0, 210, 255), 0.16)',
              }}
            >
              <img
                src="./assets/icon-512.png"
                alt={t('common.appFullName')}
                className="w-full h-full object-contain p-2.5"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = './assets/largeIcon.png';
                }}
              />
            </div>
          </div>

          {/* Wordmark + Refined Squircle PRO Badge */}
          <div className="flex items-center justify-center gap-2.5 mb-5">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              {t('common.appName')}
            </h1>
            <span className="px-2.5 py-0.5 rounded-lg bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] text-[var(--tv-accent)] text-xs font-black tracking-widest uppercase">
              {t('common.proBadge')}
            </span>
          </div>

          {/* Ultra-Clean 3px Progress Hairline */}
          <div className="w-60 sm:w-64 h-[3px] rounded-full bg-white/10 overflow-hidden mb-3">
            {hasProgress ? (
              <div
                className="h-full rounded-full bg-[var(--tv-accent)] transition-[width] duration-150"
                style={{ width: `${clampedProgress}%` }}
              />
            ) : (
              <div
                className="tv-loader-beam h-full w-2/5 rounded-full"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 0%, var(--tv-accent, #00d2ff) 50%, transparent 100%)',
                }}
              />
            )}
          </div>

          {/* Single Quiet Status Line */}
          <p className="text-xs font-medium text-zinc-400 tracking-wide truncate max-w-xs">
            {errorMessage || displayMessage}
          </p>
          {errorMessage && (
            <LoadingActions
              retryLabel={retryLabel}
              continueLabel={continueLabel}
              onRetry={onRetry}
              onContinue={onContinue}
            />
          )}
        </div>
      </div>
    );
  }
);

function LoadingActions({
  retryLabel,
  continueLabel,
  onRetry,
  onContinue,
}: Pick<LoadingScreenProps, 'retryLabel' | 'continueLabel' | 'onRetry' | 'onContinue'>) {
  if (!onRetry && !onContinue) return null;
  return (
    <div className="mt-5 flex flex-wrap items-center justify-center gap-3 pointer-events-auto">
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="tv-focusable min-w-32 rounded-xl bg-[var(--tv-accent)] px-5 py-3 text-sm font-black text-black"
        >
          {retryLabel || 'Retry'}
        </button>
      )}
      {onContinue && (
        <button
          type="button"
          onClick={onContinue}
          className="tv-focusable min-w-32 rounded-xl border border-white/20 bg-white/10 px-5 py-3 text-sm font-bold text-white"
        >
          {continueLabel || 'Continue'}
        </button>
      )}
    </div>
  );
}
