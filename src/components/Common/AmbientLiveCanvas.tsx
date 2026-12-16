import React, { useEffect, useRef } from 'react';
import { AppSettings, Channel, PlaylistSource } from '../../types/iptv';
import { PlaybackEngine } from '../../services/PlaybackEngine';
import { JsonPortalService } from '../../services/JsonPortalService';
import { isRadioStreamChannel } from '../Player/RadioStageView';

interface AmbientLiveCanvasProps {
  channel: Channel | null;
  playlists?: PlaylistSource[];
  settings: AppSettings;
  enabled: boolean;
}

/**
 * Always-on muted ambient video backdrop behind Classic Home & EPG.
 * Uses a zero-backdrop-blur gradient scrim so Chromium 53 GPUs stay at 60fps.
 */
export const AmbientLiveCanvas: React.FC<AmbientLiveCanvasProps> = React.memo(({
  channel,
  playlists,
  settings,
  enabled,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<PlaybackEngine | null>(null);
  const isRadio = channel ? isRadioStreamChannel(channel) : false;

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!enabled || !channel || !videoEl || !channel.streamUrl || isRadio) {
      if (engineRef.current) {
        engineRef.current.destroy();
        engineRef.current = null;
      }
      return;
    }

    const engine = new PlaybackEngine(
      {},
      {
        playerEngine: settings.playerEngine,
        bufferSizeSec: Math.min(settings.bufferSizeSec || 20, 8),
        aggressiveBufferManagement: true,
        maxRecoveryAttempts: 0,
        proxyTransport: settings.proxyTransport,
      }
    );
    engineRef.current = engine;
    engine.attachVideo(videoEl);
    videoEl.muted = true;
    videoEl.volume = 0;

    const effectiveHeaders = JsonPortalService.resolveEffectiveChannelHeaders(channel, playlists);
    void engine.loadStream(
      channel.streamUrl,
      undefined,
      effectiveHeaders,
      { isAudioOnly: false }
    );

    return () => {
      engine.destroy();
      if (engineRef.current === engine) {
        engineRef.current = null;
      }
    };
  }, [enabled, channel?.id, channel?.streamUrl, isRadio, settings.playerEngine, settings.bufferSizeSec, settings.proxyTransport]);

  if (!enabled || !channel || isRadio) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#050811]"
    >
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className="w-full h-full object-cover opacity-35"
      />
      {/* Zero-blur multi-stop gradient scrim for crisp 10-foot legibility */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(115deg, rgba(5,8,17,0.94) 0%, rgba(7,12,24,0.78) 52%, rgba(5,8,17,0.92) 100%)',
        }}
      />
    </div>
  );
});
