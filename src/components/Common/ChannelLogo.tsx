import React, { useState, useMemo, useCallback } from 'react';
import { ChannelLogoService } from '../../services/ChannelLogoService';

interface ChannelLogoProps {
  channelName: string;
  logoUrl?: string;
  className?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export const MAX_FAILED_LOGO_CACHE = 2000;

const failedLogoUrlCache = new Set<string>();

/**
 * Records a dead logo URL in a bounded LRU Set so virtual list remounts
 * skip broken URLs in O(1) without re-firing failed HTTP requests.
 */
export function markFailedLogoUrl(url: string | null | undefined): void {
  if (!url) return;
  if (failedLogoUrlCache.has(url)) {
    failedLogoUrlCache.delete(url);
    failedLogoUrlCache.add(url);
    return;
  }
  if (failedLogoUrlCache.size >= MAX_FAILED_LOGO_CACHE) {
    const oldest = failedLogoUrlCache.values().next().value;
    if (oldest !== undefined) {
      failedLogoUrlCache.delete(oldest);
    }
  }
  failedLogoUrlCache.add(url);
}

export function isFailedLogoUrl(url: string | null | undefined): boolean {
  return Boolean(url && failedLogoUrlCache.has(url));
}

export function clearFailedLogoCache(): void {
  failedLogoUrlCache.clear();
}

export function getFailedLogoCacheSize(): number {
  return failedLogoUrlCache.size;
}

export function resolveChannelLogoSrc(channelName: string, logoUrl?: string): string | null {
  const safeUrl = ChannelLogoService.getSafeLogoUrl(logoUrl);
  if (safeUrl && !failedLogoUrlCache.has(safeUrl)) {
    return safeUrl;
  }

  const matched = ChannelLogoService.matchKnownLogo(channelName);
  if (matched && !failedLogoUrlCache.has(matched)) {
    return matched;
  }

  return null;
}

// Enlarged 10-foot living-room dimensions mapping (readable at 3–5m on 42–77" TVs)
const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
  xs: 'w-7 h-7 text-xs rounded-lg',
  sm: 'w-9 h-9 text-xs rounded-xl',
  md: 'w-11 h-11 text-sm rounded-xl',
  lg: 'w-14 h-14 text-base rounded-2xl',
};

export const ChannelLogo: React.FC<ChannelLogoProps> = React.memo(({
  channelName,
  logoUrl,
  className = '',
  size = 'sm',
}) => {
  const [retryTick, setRetryTick] = useState(0);

  const currentSrc = useMemo(() => {
    void retryTick;
    return resolveChannelLogoSrc(channelName, logoUrl);
  }, [channelName, logoUrl, retryTick]);

  const monogram = useMemo(
    () => (currentSrc ? null : ChannelLogoService.getMonogram(channelName)),
    [channelName, currentSrc]
  );

  const handleImageError = useCallback(() => {
    if (currentSrc) {
      markFailedLogoUrl(currentSrc);
      setRetryTick((n) => n + 1);
    }
  }, [currentSrc]);

  // Fallback high-contrast monogram
  if (!currentSrc || !monogram === false) {
    const badge = monogram || ChannelLogoService.getMonogram(channelName);
    return (
      <div
        className={`${SIZE_CLASSES[size]} shrink-0 bg-gradient-to-br ${badge.gradient} p-1 border border-white/30 shadow-inner flex items-center justify-center font-black tracking-wider text-white select-none ${className}`}
        title={channelName}
      >
        <span className="drop-shadow font-mono uppercase">{badge.initials}</span>
      </div>
    );
  }

  return (
    <div
      className={`${SIZE_CLASSES[size]} shrink-0 bg-black/80 border border-white/20 p-1 flex items-center justify-center overflow-hidden select-none ${className}`}
      title={channelName}
    >
      <img
        src={currentSrc}
        alt={channelName}
        loading="lazy"
        decoding="async"
        onError={handleImageError}
        referrerPolicy="no-referrer"
        className="w-full h-full object-contain"
      />
    </div>
  );
});
