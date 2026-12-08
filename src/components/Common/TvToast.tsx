import React from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

export type TvToastVariant = 'success' | 'error' | 'info';
export type TvToastPlacement = 'bottom' | 'top';

interface TvToastProps {
  message: string | null;
  variant?: TvToastVariant;
  placement?: TvToastPlacement;
  className?: string;
}

/**
 * Floating 10-foot TV-OS notification toast (zero backdrop-blur for webOS Chromium 53 safety).
 * Uses system theme and accent tokens so it stays consistent across all themes and screens.
 */
export const TvToast: React.FC<TvToastProps> = React.memo(({
  message,
  variant = 'info',
  placement = 'bottom',
  className = '',
}) => {
  if (!message) return null;

  const styles: Record<TvToastVariant, { border: string; badgeBg: string; icon: React.ReactNode }> = {
    success: {
      border: 'border-emerald-400/45',
      badgeBg: 'bg-emerald-500/20 text-emerald-400',
      icon: <CheckCircle2 className="w-4.5 h-4.5 text-emerald-400 shrink-0" />,
    },
    error: {
      border: 'border-rose-400/50',
      badgeBg: 'bg-rose-500/20 text-rose-400',
      icon: <AlertCircle className="w-4.5 h-4.5 text-rose-400 shrink-0" />,
    },
    info: {
      border: 'border-[var(--tv-accent-border)]',
      badgeBg: 'bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)]',
      icon: <Info className="w-4.5 h-4.5 text-[var(--tv-accent)] shrink-0" />,
    },
  };

  const active = styles[variant];
  const posClass = placement === 'top' ? 'top-8' : 'bottom-7';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed ${posClass} left-1/2 -translate-x-1/2 z-50 pointer-events-none max-w-[min(42rem,90vw)] px-4 py-2.5 rounded-2xl bg-[var(--tv-bg-elevated)] border ${active.border} shadow-2xl flex items-center space-x-3 select-none ${className}`}
    >
      <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${active.badgeBg}`}>
        {active.icon}
      </span>
      <span className="text-sm font-bold text-[var(--tv-text-primary)] tracking-wide leading-snug truncate">
        {message}
      </span>
    </div>
  );
});
