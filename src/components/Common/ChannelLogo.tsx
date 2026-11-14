import React, { useState, useEffect } from 'react';
import { ChannelLogoService } from '../../services/ChannelLogoService';

interface ChannelLogoProps {
  channelName: string;
  logoUrl?: string;
  className?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export const ChannelLogo: React.FC<ChannelLogoProps> = React.memo(({
  channelName,
  logoUrl,
  className = '',
  size = 'sm',
}) => {
  const [loadError, setLoadError] = useState(false);
  const [currentSrc, setCurrentSrc] = useState<string | null>(null);

  useEffect(() => {
    setLoadError(false);
    // 1. Try provided safe logo URL
    const safeUrl = ChannelLogoService.getSafeLogoUrl(logoUrl);
    if (safeUrl) {
      setCurrentSrc(safeUrl);
      return;
    }

    // 2. Try known channel logo match
    const matched = ChannelLogoService.matchKnownLogo(channelName);
    if (matched) {
      setCurrentSrc(matched);
      return;
    }

    setCurrentSrc(null);
  }, [channelName, logoUrl]);

  const handleImageError = () => {
    // If the primary logo failed, try known channel logo fallback once before monogram
    const matched = ChannelLogoService.matchKnownLogo(channelName);
    if (matched && currentSrc !== matched) {
      setCurrentSrc(matched);
      return;
    }
    setLoadError(true);
  };

  // Enlarged 10-foot living-room dimensions mapping (readable at 3–5m on 42–77" TVs)
  const sizeClasses = {
    xs: 'w-7 h-7 text-xs rounded-lg',
    sm: 'w-9 h-9 text-xs rounded-xl',
    md: 'w-11 h-11 text-sm rounded-xl',
    lg: 'w-14 h-14 text-base rounded-2xl',
  };

  // Fallback high-contrast monogram
  if (!currentSrc || loadError) {
    const { initials, gradient } = ChannelLogoService.getMonogram(channelName);
    return (
      <div
        className={`${sizeClasses[size]} shrink-0 bg-gradient-to-br ${gradient} p-1 border border-white/30 shadow-inner flex items-center justify-center font-black tracking-wider text-white select-none ${className}`}
        title={channelName}
      >
        <span className="drop-shadow font-mono uppercase">{initials}</span>
      </div>
    );
  }

  return (
    <div
      className={`${sizeClasses[size]} shrink-0 bg-black/80 border border-white/20 p-1 flex items-center justify-center overflow-hidden select-none ${className}`}
      title={channelName}
    >
      <img
        src={currentSrc}
        alt={channelName}
        loading="lazy"
        decoding="async"
        onError={handleImageError}
        referrerPolicy="no-referrer"
        className="w-full h-full object-contain filter drop-shadow-sm transition-opacity duration-200"
      />
    </div>
  );
});
