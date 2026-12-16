import React, { useEffect, useRef, useState, useCallback } from 'react';
import { AppSettings, Channel, PlaylistSource } from '../../types/iptv';
import { PlaybackEngine, isWebOsTvRuntime } from '../../services/PlaybackEngine';
import { JsonPortalService } from '../../services/JsonPortalService';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import { ChannelLogo } from '../Common/ChannelLogo';
import { isRadioStreamChannel } from './RadioStageView';
import { Volume2, VolumeX, Maximize2, X, ChevronUp, ChevronDown } from 'lucide-react';
import { useI18n } from '../../i18n';

interface MultiViewPlayerProps {
  channels: Channel[];
  playlists?: PlaylistSource[];
  initialPrimaryChannel: Channel;
  settings: AppSettings;
  onPromoteChannel: (channel: Channel) => void;
  onExit: () => void;
}

/**
 * 2-Channel Picture-by-Picture Multi-View for simultaneous live sports/news monitoring.
 * LEFT/RIGHT toggles active audio focus, UP/DOWN zaps the focused pane, ENTER promotes to fullscreen.
 */
export const MultiViewPlayer: React.FC<MultiViewPlayerProps> = ({
  channels,
  playlists,
  initialPrimaryChannel,
  settings,
  onPromoteChannel,
  onExit,
}) => {
  const { t } = useI18n();
  const safeChannels = channels.length > 0 ? channels : [initialPrimaryChannel];

  const [leftChannel, setLeftChannel] = useState<Channel>(initialPrimaryChannel);
  const [rightChannel, setRightChannel] = useState<Channel>(() => {
    const idx = safeChannels.findIndex((c) => c.id === initialPrimaryChannel.id);
    return safeChannels[(idx + 1) % safeChannels.length] || initialPrimaryChannel;
  });
  const [activePane, setActivePane] = useState<'left' | 'right'>('left');
  // Consumer LG webOS TVs expose a single hardware video decoder pipeline; decode only the focused pane on webOS
  const isSingleDecoderTv = isWebOsTvRuntime();
  const isLeftDecoding = !isSingleDecoderTv || activePane === 'left';
  const isRightDecoding = !isSingleDecoderTv || activePane === 'right';

  const leftVideoRef = useRef<HTMLVideoElement | null>(null);
  const rightVideoRef = useRef<HTMLVideoElement | null>(null);
  const leftEngineRef = useRef<PlaybackEngine | null>(null);
  const rightEngineRef = useRef<PlaybackEngine | null>(null);

  const stepPaneChannel = useCallback(
    (pane: 'left' | 'right', delta: number) => {
      if (safeChannels.length <= 1) return;
      const current = pane === 'left' ? leftChannel : rightChannel;
      const idx = safeChannels.findIndex((c) => c.id === current.id);
      const nextIdx = (Math.max(0, idx) + delta + safeChannels.length) % safeChannels.length;
      const nextCh = safeChannels[nextIdx];
      if (!nextCh) return;
      if (pane === 'left') setLeftChannel(nextCh);
      else setRightChannel(nextCh);
    },
    [safeChannels, leftChannel, rightChannel]
  );

  // Mount Left Engine
  useEffect(() => {
    const videoEl = leftVideoRef.current;
    if (!isLeftDecoding || !videoEl || !leftChannel?.streamUrl) {
      if (leftEngineRef.current) {
        leftEngineRef.current.destroy();
        leftEngineRef.current = null;
      }
      return;
    }
    const engine = new PlaybackEngine(
      {},
      {
        playerEngine: settings.playerEngine,
        bufferSizeSec: Math.min(settings.bufferSizeSec || 20, 12),
        aggressiveBufferManagement: true,
        maxRecoveryAttempts: 2,
        proxyTransport: settings.proxyTransport,
      }
    );
    leftEngineRef.current = engine;
    engine.attachVideo(videoEl);
    void engine.loadStream(
      leftChannel.streamUrl,
      undefined,
      JsonPortalService.resolveEffectiveChannelHeaders(leftChannel, playlists),
      { isAudioOnly: isRadioStreamChannel(leftChannel) }
    );
    return () => {
      engine.destroy();
      if (leftEngineRef.current === engine) leftEngineRef.current = null;
    };
  }, [isLeftDecoding, leftChannel.id, leftChannel.streamUrl, leftChannel.isAudioOnly, settings.playerEngine, settings.bufferSizeSec, settings.proxyTransport]);

  // Mount Right Engine
  useEffect(() => {
    const videoEl = rightVideoRef.current;
    if (!isRightDecoding || !videoEl || !rightChannel?.streamUrl) {
      if (rightEngineRef.current) {
        rightEngineRef.current.destroy();
        rightEngineRef.current = null;
      }
      return;
    }
    const engine = new PlaybackEngine(
      {},
      {
        playerEngine: settings.playerEngine,
        bufferSizeSec: Math.min(settings.bufferSizeSec || 20, 12),
        aggressiveBufferManagement: true,
        maxRecoveryAttempts: 2,
        proxyTransport: settings.proxyTransport,
      }
    );
    rightEngineRef.current = engine;
    engine.attachVideo(videoEl);
    void engine.loadStream(
      rightChannel.streamUrl,
      undefined,
      JsonPortalService.resolveEffectiveChannelHeaders(rightChannel, playlists),
      { isAudioOnly: isRadioStreamChannel(rightChannel) }
    );
    return () => {
      engine.destroy();
      if (rightEngineRef.current === engine) rightEngineRef.current = null;
    };
  }, [isRightDecoding, rightChannel.id, rightChannel.streamUrl, rightChannel.isAudioOnly, settings.playerEngine, settings.bufferSizeSec, settings.proxyTransport]);

  // Route Audio Focus
  useEffect(() => {
    if (leftVideoRef.current) {
      leftVideoRef.current.muted = activePane !== 'left';
      leftVideoRef.current.volume = activePane === 'left' ? 1 : 0;
    }
    if (rightVideoRef.current) {
      rightVideoRef.current.muted = activePane !== 'right';
      rightVideoRef.current.volume = activePane === 'right' ? 1 : 0;
    }
  }, [activePane, leftChannel.id, rightChannel.id]);

  // Remote Control Handling
  useEffect(() => {
    const unsubscribe = globalRemote.subscribe((event: RemoteEvent) => {
      switch (event.action) {
        case 'LEFT':
          setActivePane('left');
          break;
        case 'RIGHT':
          setActivePane('right');
          break;
        case 'UP':
        case 'CH_UP':
          stepPaneChannel(activePane, -1);
          break;
        case 'DOWN':
        case 'CH_DOWN':
          stepPaneChannel(activePane, 1);
          break;
        case 'ENTER':
          onPromoteChannel(activePane === 'left' ? leftChannel : rightChannel);
          break;
        case 'BACK':
          onExit();
          break;
      }
    });
    return () => unsubscribe();
  }, [activePane, leftChannel, rightChannel, stepPaneChannel, onPromoteChannel, onExit]);

  const renderPane = (
    pane: 'left' | 'right',
    ch: Channel,
    videoRef: React.RefObject<HTMLVideoElement | null>,
    isDecoding: boolean
  ) => {
    const isFocused = activePane === pane;
    return (
      <div
        onClick={() => setActivePane(pane)}
        className={`relative flex-1 rounded-2xl overflow-hidden bg-black border-2 transition-colors cursor-pointer flex flex-col justify-between ${
          isFocused
            ? 'border-[var(--tv-accent)] shadow-[0_0_24px_var(--tv-accent-glow)]'
            : 'border-white/15 opacity-85'
        }`}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={!isFocused}
          className={`w-full h-full object-contain bg-black ${isDecoding ? '' : 'hidden'}`}
        />
        {!isDecoding && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#080d1a] px-6 text-center">
            <ChannelLogo channelName={ch.name} logoUrl={ch.logo} size="lg" />
            <div className="text-base font-black text-white truncate max-w-full">{ch.name}</div>
            <div className="text-xs font-semibold text-zinc-400">
              {t('multiview.decoderHint', { arrow: pane === 'left' ? '◀' : '▶' })}
            </div>
          </div>
        )}

        {/* Top Bar */}
        <div
          className="absolute inset-x-0 top-0 p-4 flex items-center justify-between gap-3"
          style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0) 100%)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <ChannelLogo channelName={ch.name} logoUrl={ch.logo} size="sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-black text-[var(--tv-accent)]">#{ch.num}</span>
                <span className="text-sm sm:text-base font-black text-white truncate">{ch.name}</span>
              </div>
              <div className="text-xs text-zinc-300 truncate">
                {ch.group || 'Live TV'} · {ch.resolution || 'HD'}
              </div>
            </div>
          </div>

          <span
            className={`px-3 py-1 rounded-full text-xs font-black flex items-center gap-1.5 shrink-0 ${
              isFocused
                ? 'bg-[var(--tv-accent)] text-black'
                : 'bg-black/70 text-zinc-300 border border-white/15'
            }`}
          >
            {isFocused ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{isFocused ? t('multiview.audioOn') : t('multiview.muted')}</span>
          </span>
        </div>

        {/* Bottom Controls */}
        <div
          className="absolute inset-x-0 bottom-0 p-4 flex items-center justify-between gap-2"
          style={{ background: 'linear-gradient(0deg, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0) 100%)' }}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stepPaneChannel(pane, -1);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <ChevronUp className="w-4 h-4" />
              <span>{t('multiview.prev')}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stepPaneChannel(pane, 1);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <ChevronDown className="w-4 h-4" />
              <span>{t('multiview.next')}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPromoteChannel(ch);
            }}
            className="px-3 py-1.5 rounded-lg bg-[var(--tv-accent)] text-black text-xs font-black flex items-center gap-1.5 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>{t('multiview.fullscreen')}</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#04070e] flex flex-col p-4 sm:p-6 gap-4 select-none">
      {/* Header */}
      <header className="flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <span className="px-2.5 py-1 rounded-lg bg-[var(--tv-accent)] text-black text-xs font-black uppercase">
            {t('multiview.badge')}
          </span>
          <span className="text-sm text-zinc-300 font-semibold hidden sm:inline">
            {t('multiview.controlsHint')}
          </span>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="tv-focusable px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
        >
          <X className="w-4 h-4" />
          <span>{t('multiview.exit')}</span>
        </button>
      </header>

      {/* Split Screen */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4">
        {renderPane('left', leftChannel, leftVideoRef, isLeftDecoding)}
        {renderPane('right', rightChannel, rightVideoRef, isRightDecoding)}
      </div>
    </div>
  );
};
