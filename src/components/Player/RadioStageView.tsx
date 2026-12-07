import React, { useMemo } from 'react';
import { Channel, PlaybackStatus, RadioInterfaceStyle } from '../../types/iptv';
import { JsonPortalService } from '../../services/JsonPortalService';
import { ChannelLogo } from '../Common/ChannelLogo';
import { useTranslation, TranslationKey } from '../../i18n';

export const RADIO_INTERFACE_OPTIONS: readonly {
  id: RadioInterfaceStyle;
  titleKey: TranslationKey;
  descKey: TranslationKey;
  badge: string;
}[] = [
  {
    id: 'vinyl_studio',
    titleKey: 'settings.radio.vinylTitle',
    descKey: 'settings.radio.vinylDesc',
    badge: 'STUDIO',
  },
  {
    id: 'spectrum_pulse',
    titleKey: 'settings.radio.spectrumTitle',
    descKey: 'settings.radio.spectrumDesc',
    badge: 'SPECTRUM',
  },
  {
    id: 'analog_tuner',
    titleKey: 'settings.radio.analogTitle',
    descKey: 'settings.radio.analogDesc',
    badge: 'FM HI-FI',
  },
  {
    id: 'minimal_zen',
    titleKey: 'settings.radio.zenTitle',
    descKey: 'settings.radio.zenDesc',
    badge: 'OLED ZEN',
  },
];

export function isRadioStreamChannel(
  channel: Pick<Channel, 'name' | 'group' | 'streamUrl' | 'isAudioOnly'> | null | undefined
): boolean {
  if (!channel) return false;
  return Boolean(
    channel.isAudioOnly ||
      JsonPortalService.isLikelyAudioStreamUrl(channel.streamUrl, channel.group, channel.name)
  );
}

/**
 * Computes a deterministic, realistic FM frequency in 88.1–107.9 MHz (odd tenths)
 * so every radio station has a consistent, authentic dial position.
 */
export function computeStationFmFrequency(
  channel: Pick<Channel, 'id' | 'name' | 'num'>
): string {
  const seedStr = `${channel.id || ''}:${channel.name || ''}:${channel.num || 0}`;
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // 100 discrete odd-tenth FM channels: 88.1, 88.3, ..., 107.9
  const slot = Math.abs(hash) % 100;
  const freq = 88.1 + slot * 0.2;
  return freq.toFixed(1);
}

export interface RadioStageViewProps {
  channel: Pick<Channel, 'id' | 'num' | 'name' | 'group' | 'logo' | 'audioCodec'>;
  styleId?: RadioInterfaceStyle;
  isPlaying?: boolean;
  status?: PlaybackStatus;
  visualizerActive?: boolean;
  currentProgramTitle?: string | null;
  variant?: 'fullscreen' | 'preview' | 'settings_demo';
}

const VINYL_EQ_BARS = [0.42, 0.78, 0.62, 0.94, 0.55, 0.86, 0.72, 0.98, 0.48, 0.82, 0.66, 0.52];
const SPECTRUM_BARS = [
  0.22, 0.38, 0.54, 0.72, 0.88, 0.65, 0.94, 0.78, 0.58, 0.84, 0.96, 0.7, 0.46, 0.3,
];
const VU_SEGMENTS = 14;
const FM_TICKS = [88, 92, 96, 100, 104, 108];

const RADIO_KEYFRAMES = `
@keyframes tvRadioVinylSpin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}
@keyframes tvRadioEqBounce {
  0%, 100% { transform: scaleY(0.28); }
  50% { transform: scaleY(1); }
}
@keyframes tvRadioZenPulse {
  0%, 100% { transform: scale3d(0.96, 0.96, 1); opacity: 0.35; }
  50% { transform: scale3d(1.06, 1.06, 1); opacity: 0.7; }
}
@keyframes tvRadioVuWave {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}
`;

export const RadioStageView: React.FC<RadioStageViewProps> = React.memo(
  ({
    channel,
    styleId = 'vinyl_studio',
    isPlaying = true,
    status = 'playing',
    visualizerActive = true,
    currentProgramTitle,
    variant = 'fullscreen',
  }) => {
    const { t } = useTranslation();
    const animate = Boolean(visualizerActive && isPlaying);
    const isCompact = variant === 'preview' || variant === 'settings_demo';
    const isPreview = variant === 'preview';

    const fmFreq = useMemo(
      () => computeStationFmFrequency(channel),
      [channel.id, channel.name, channel.num]
    );
    const fmPct = useMemo(() => {
      const val = parseFloat(fmFreq);
      return Math.min(98, Math.max(2, ((val - 88) / 20) * 100));
    }, [fmFreq]);

    const statusBadgeText =
      status === 'buffering' || status === 'loading'
        ? 'TUNING'
        : status === 'paused'
        ? 'PAUSED'
        : t('radio.onAir');

    // 1. VINYL BROADCAST STUDIO
    if (styleId === 'vinyl_studio') {
      const discSize = isPreview ? 'w-28 h-28' : isCompact ? 'w-36 h-36' : 'w-64 h-64 sm:w-80 sm:h-80';
      return (
        <div
          className="w-full h-full relative overflow-hidden flex items-center justify-center select-none"
          style={{
            background:
              'radial-gradient(circle at 30% 35%, rgba(245, 158, 11, 0.16) 0%, #0d111b 52%, #07090f 100%)',
          }}
        >
          <style>{RADIO_KEYFRAMES}</style>
          <div
            className={`relative z-10 flex items-center ${
              isCompact ? 'gap-5 px-5 max-w-full' : 'gap-10 sm:gap-14 px-10 max-w-5xl'
            } w-full justify-center`}
          >
            {/* Spinning Studio Vinyl Deck */}
            <div className="relative shrink-0">
              <div
                className={`${discSize} rounded-full relative flex items-center justify-center border-2 border-white/15 shadow-2xl`}
                style={{
                  background:
                    'repeating-radial-gradient(circle at center, #141824 0px, #141824 4px, #0b0e16 5px, #191f2e 7px)',
                  animation: 'tvRadioVinylSpin 18s linear infinite',
                  animationPlayState: animate ? 'running' : 'paused',
                }}
              >
                <div
                  className="rounded-full flex items-center justify-center border-2 border-white/25"
                  style={{
                    width: '44%',
                    height: '44%',
                    background:
                      'radial-gradient(circle at 30% 30%, var(--tv-accent, #00d2ff), #0f172a 85%)',
                  }}
                >
                  <ChannelLogo
                    channelName={channel.name}
                    logoUrl={channel.logo}
                    size={isCompact ? 'sm' : 'lg'}
                  />
                </div>
                <div className="w-2.5 h-2.5 rounded-full bg-[#07090f] border border-white/40 absolute" />
              </div>

              {/* Tonearm SVG Silhouette */}
              <svg
                viewBox="0 0 80 120"
                className={`absolute -top-2 -right-3 pointer-events-none ${
                  isCompact ? 'w-10 h-14' : 'w-20 h-28'
                }`}
                aria-hidden="true"
              >
                <circle cx="58" cy="18" r="10" fill="#1e2433" stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
                <path
                  d="M58 18 L44 74 L24 98"
                  fill="none"
                  stroke="#d4d4d8"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <rect x="16" y="94" width="14" height="8" rx="2" transform="rotate(-40 23 98)" fill="#f59e0b" />
              </svg>
            </div>

            {/* Station Info + 12-Bar Warm Equalizer */}
            <div className="min-w-0 flex-1 max-w-md">
              <div className="flex items-center space-x-2 mb-1.5">
                <span className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/40 text-rose-300 text-[11px] font-black tracking-widest uppercase">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                  <span>{statusBadgeText}</span>
                </span>
                <span className="text-xs font-mono font-bold text-amber-400">{fmFreq} MHz</span>
              </div>

              <div
                className={`font-black text-white truncate leading-tight ${
                  isPreview ? 'text-base' : isCompact ? 'text-xl' : 'text-3xl sm:text-4xl'
                }`}
              >
                {channel.name}
              </div>

              <div
                className={`font-semibold text-zinc-400 truncate mt-1 ${
                  isCompact ? 'text-xs' : 'text-sm sm:text-base'
                }`}
              >
                #{channel.num} · {currentProgramTitle || channel.group}
                {channel.audioCodec ? ` · ${channel.audioCodec}` : ''}
              </div>

              {/* 12-bar GPU scaleY Equalizer */}
              <div
                className={`flex items-end space-x-1.5 ${isCompact ? 'h-7 mt-3' : 'h-12 mt-5'}`}
                aria-hidden="true"
              >
                {VINYL_EQ_BARS.map((height, idx) => (
                  <div
                    key={idx}
                    className="w-2 rounded-t-full bg-gradient-to-t from-amber-500 via-orange-400 to-amber-200 origin-bottom"
                    style={{
                      height: `${Math.round(height * 100)}%`,
                      animation: `tvRadioEqBounce ${0.65 + (idx % 5) * 0.14}s ease-in-out ${(idx % 4) * 0.11}s infinite`,
                      animationPlayState: animate ? 'running' : 'paused',
                      transform: animate ? undefined : 'scaleY(0.28)',
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      );
    }

    // 2. NEON SPECTRUM STAGE
    if (styleId === 'spectrum_pulse') {
      const mirroredBars = [...SPECTRUM_BARS, ...[...SPECTRUM_BARS].reverse()];
      return (
        <div
          className="w-full h-full relative overflow-hidden flex flex-col items-center justify-center select-none px-6"
          style={{
            background:
              'radial-gradient(ellipse at 50% 45%, rgba(56, 189, 248, 0.18) 0%, #0a0d18 55%, #05070d 100%)',
          }}
        >
          <style>{RADIO_KEYFRAMES}</style>

          {/* Symmetrical 28-bar neon spectrum behind/around station card */}
          <div
            className={`w-full max-w-4xl flex items-center justify-center gap-1 ${
              isPreview ? 'h-14 mb-2' : isCompact ? 'h-20 mb-3' : 'h-40 sm:h-48 mb-6'
            }`}
            aria-hidden="true"
          >
            {mirroredBars.map((scale, idx) => {
              const hueClass =
                idx % 3 === 0
                  ? 'from-cyan-400 via-sky-400 to-blue-500'
                  : idx % 3 === 1
                  ? 'from-purple-400 via-fuchsia-400 to-cyan-400'
                  : 'from-sky-300 via-cyan-400 to-indigo-500';
              return (
                <div
                  key={idx}
                  className={`flex-1 max-w-[10px] rounded-full bg-gradient-to-t ${hueClass} origin-center`}
                  style={{
                    height: `${Math.round(scale * 100)}%`,
                    animation: `tvRadioEqBounce ${0.58 + (idx % 6) * 0.12}s ease-in-out ${(idx % 7) * 0.08}s infinite`,
                    animationPlayState: animate ? 'running' : 'paused',
                    transform: animate ? undefined : 'scaleY(0.25)',
                  }}
                />
              );
            })}
          </div>

          {/* Floating Station Card */}
          <div
            className={`relative z-10 flex items-center space-x-3.5 rounded-2xl bg-[#0e1322]/95 border border-white/15 shadow-2xl max-w-full ${
              isCompact ? 'px-4 py-2.5' : 'px-7 py-5'
            }`}
          >
            <ChannelLogo
              channelName={channel.name}
              logoUrl={channel.logo}
              size={isCompact ? 'sm' : 'lg'}
            />
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <span className="px-2 py-0.5 rounded-md bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 text-[10px] font-black tracking-widest uppercase">
                  {t('radio.liveRadio')}
                </span>
                <span className="text-xs font-mono font-bold text-zinc-400">#{channel.num}</span>
              </div>
              <div
                className={`font-black text-white truncate mt-0.5 ${
                  isPreview ? 'text-sm' : isCompact ? 'text-lg' : 'text-2xl sm:text-3xl'
                }`}
              >
                {channel.name}
              </div>
              <div className="text-xs sm:text-sm font-semibold text-zinc-400 truncate">
                {currentProgramTitle || channel.group} · {fmFreq} MHz
              </div>
            </div>
          </div>
        </div>
      );
    }

    // 3. FM ANALOG TUNER & VU
    if (styleId === 'analog_tuner') {
      return (
        <div
          className="w-full h-full relative overflow-hidden flex items-center justify-center select-none p-4 sm:p-8"
          style={{
            background:
              'linear-gradient(180deg, #121621 0%, #0b0e16 55%, #07090f 100%)',
          }}
        >
          <style>{RADIO_KEYFRAMES}</style>
          <div
            className={`w-full max-w-3xl rounded-2xl bg-[#10141f] border border-white/15 shadow-2xl ${
              isCompact ? 'p-3.5 space-y-2.5' : 'p-7 sm:p-8 space-y-6'
            }`}
          >
            {/* Top Receiver Readout */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center space-x-3 min-w-0">
                <ChannelLogo
                  channelName={channel.name}
                  logoUrl={channel.logo}
                  size={isCompact ? 'xs' : 'md'}
                />
                <div className="min-w-0">
                  <div
                    className={`font-black text-white truncate ${
                      isCompact ? 'text-sm sm:text-base' : 'text-2xl'
                    }`}
                  >
                    {channel.name}
                  </div>
                  <div className="text-[11px] sm:text-xs font-semibold text-zinc-400 truncate">
                    #{channel.num} · {currentProgramTitle || channel.group}
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                <div
                  className={`font-mono font-black text-amber-400 leading-none ${
                    isCompact ? 'text-lg sm:text-xl' : 'text-3xl sm:text-4xl'
                  }`}
                >
                  {fmFreq} <span className="text-xs sm:text-sm text-amber-200/80">MHz</span>
                </div>
                <div className="text-[10px] font-black tracking-widest uppercase text-emerald-400 mt-1">
                  {t('radio.fmStereo')}
                </div>
              </div>
            </div>

            {/* Precision 88–108 MHz FM Frequency Dial */}
            <div className="relative rounded-xl bg-[#070a10] border border-white/10 px-4 py-3">
              <div className="flex items-center justify-between text-[10px] sm:text-xs font-mono font-bold text-zinc-400 mb-2">
                {FM_TICKS.map((tick) => (
                  <span key={tick}>{tick}</span>
                ))}
              </div>
              <div className="relative h-4 flex items-center">
                <div className="w-full h-[2px] bg-white/15" />
                {/* Glowing Station Needle */}
                <div
                  className="absolute top-0 bottom-0 w-1 rounded-full bg-amber-400"
                  style={{
                    left: `${fmPct}%`,
                    boxShadow: '0 0 10px rgba(245, 158, 11, 0.9)',
                  }}
                />
              </div>
            </div>

            {/* Dual L / R Segmented Stereo VU Meters */}
            <div className="space-y-1.5" aria-hidden="true">
              {(['L', 'R'] as const).map((chLabel, rowIdx) => (
                <div key={chLabel} className="flex items-center space-x-2">
                  <span className="w-4 text-[10px] font-mono font-black text-zinc-400">{chLabel}</span>
                  <div className="flex-1 flex items-center gap-1">
                    {Array.from({ length: VU_SEGMENTS }).map((_, segIdx) => {
                      const isPeak = segIdx >= VU_SEGMENTS - 3;
                      const isWarm = segIdx >= VU_SEGMENTS - 6 && !isPeak;
                      const colorClass = isPeak
                        ? 'bg-rose-500'
                        : isWarm
                        ? 'bg-amber-400'
                        : 'bg-emerald-400';
                      const activeLimit = rowIdx === 0 ? 10 : 9;
                      const isLit = segIdx < activeLimit;
                      return (
                        <div
                          key={segIdx}
                          className={`flex-1 ${isCompact ? 'h-2' : 'h-3'} rounded-sm ${
                            isLit ? colorClass : 'bg-white/10'
                          }`}
                          style={
                            isLit && animate && segIdx >= 5
                              ? {
                                  animation: `tvRadioVuWave ${0.45 + (segIdx % 4) * 0.14}s ease-in-out ${(rowIdx * 0.15 + segIdx * 0.05).toFixed(2)}s infinite`,
                                }
                              : undefined
                          }
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    // 4. AMBIENT OLED ZEN
    return (
      <div
        className="w-full h-full relative overflow-hidden flex flex-col items-center justify-center text-center select-none px-6"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(0, 210, 255, 0.12) 0%, #06080e 56%, #030408 100%)',
        }}
      >
        <style>{RADIO_KEYFRAMES}</style>

        {/* Breathing Concentric OLED Halos */}
        <div className="relative flex items-center justify-center mb-4">
          <div
            className={`absolute rounded-full border border-white/10 ${
              isCompact ? 'w-28 h-28' : 'w-52 h-52 sm:w-64 sm:h-64'
            }`}
            style={{
              animation: 'tvRadioZenPulse 4.5s ease-in-out infinite',
              animationPlayState: animate ? 'running' : 'paused',
            }}
          />
          <div
            className={`absolute rounded-full border border-[var(--tv-accent-border,rgba(0,210,255,0.35))] ${
              isCompact ? 'w-20 h-20' : 'w-36 h-36 sm:w-44 sm:h-44'
            }`}
            style={{
              animation: 'tvRadioZenPulse 3.6s ease-in-out 0.6s infinite',
              animationPlayState: animate ? 'running' : 'paused',
            }}
          />
          <div className="relative z-10 p-2 rounded-3xl bg-[#0b0f18] border border-white/15">
            <ChannelLogo
              channelName={channel.name}
              logoUrl={channel.logo}
              size={isCompact ? 'md' : 'lg'}
            />
          </div>
        </div>

        <div className="inline-flex items-center space-x-2 text-[11px] font-black uppercase tracking-[0.22em] text-zinc-400 mb-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          <span>{statusBadgeText}</span>
          <span>·</span>
          <span className="font-mono">{fmFreq} MHz</span>
        </div>

        <div
          className={`font-black text-white tracking-tight truncate max-w-2xl ${
            isPreview ? 'text-base' : isCompact ? 'text-xl' : 'text-3xl sm:text-5xl'
          }`}
        >
          {channel.name}
        </div>

        <div
          className={`font-medium text-zinc-400 truncate max-w-xl mt-1.5 ${
            isCompact ? 'text-xs' : 'text-sm sm:text-base'
          }`}
        >
          {currentProgramTitle || channel.group}
        </div>
      </div>
    );
  }
);
