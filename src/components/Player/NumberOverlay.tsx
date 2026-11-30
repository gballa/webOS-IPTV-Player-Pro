import React from 'react';

interface NumberOverlayProps {
  inputBuffer: string;
  matchedChannelName?: string;
}

export const NumberOverlay: React.FC<NumberOverlayProps> = React.memo(
  ({ inputBuffer, matchedChannelName }) => {
    if (!inputBuffer) return null;

    return (
      <div className="fixed top-7 right-8 z-50 pointer-events-none">
        <div className="flex flex-col items-end px-5 py-3 rounded-2xl bg-[#090d16]/95 border border-white/15 shadow-2xl">
          <div className="flex items-baseline space-x-2.5">
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--tv-accent)] shrink-0">
              CH
            </span>
            <span className="text-4xl font-black text-white font-mono tracking-wider">
              {inputBuffer}
            </span>
          </div>
          {matchedChannelName && (
            <span className="text-xs font-semibold text-white/70 truncate max-w-[14rem] mt-0.5">
              {matchedChannelName}
            </span>
          )}
        </div>
      </div>
    );
  }
);
