import React, { useEffect, useState, useCallback } from 'react';
import {
  Smartphone,
  RefreshCw,
  Copy,
  Check,
  KeyRound,
  AlertTriangle,
  Wifi,
} from 'lucide-react';
import {
  CompanionSessionInfo,
  LanCompanionService,
} from '../../services/LanCompanionService';

export interface MobileCompanionCardProps {
  lanPort?: number;
  compact?: boolean;
  liveNotice?: string | null;
}

export const MobileCompanionCard: React.FC<MobileCompanionCardProps> = React.memo(
  ({ lanPort = 8080, compact = false, liveNotice }) => {
    const [loading, setLoading] = useState(true);
    const [session, setSession] = useState<CompanionSessionInfo | null>(() =>
      LanCompanionService.getCachedSession()
    );
    const [qrDataUrl, setQrDataUrl] = useState('');
    const [copied, setCopied] = useState(false);

    const refreshSession = useCallback(
      async (rotatePin: boolean = false) => {
        setLoading(true);
        const info = await LanCompanionService.ensureSession(lanPort, rotatePin);
        setSession(info);
        if (info && info.companionUrl) {
          const qr = await LanCompanionService.generateQrCode(info.companionUrl);
          setQrDataUrl(qr);
        } else {
          setQrDataUrl('');
        }
        setLoading(false);
      },
      [lanPort]
    );

    useEffect(() => {
      refreshSession(false);
    }, [refreshSession]);

    const isOnlineWithLanIp = Boolean(session && session.companionUrl && session.localIp);

    const handleCopyUrl = () => {
      const urlToCopy = session?.companionUrl || session?.manualUrl || '';
      if (!urlToCopy || !navigator.clipboard?.writeText) return;
      navigator.clipboard.writeText(urlToCopy).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      });
    };

    return (
      <div className="rounded-2xl bg-[#131722] border border-white/12 p-5 sm:p-6 space-y-4">
        {/* Top Header + Honest Live Status Pill */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] flex items-center justify-center text-[var(--tv-accent)] shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h4 className="text-base sm:text-lg font-black text-white truncate">
                Phone QR Setup & Playlist Editor
              </h4>
              <p className="text-xs text-zinc-400 truncate">
                Add new playlists or edit existing TV playlists using your phone keyboard
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            {loading ? (
              <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-bold text-zinc-300 flex items-center space-x-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--tv-accent)]" />
                <span>Checking Wi-Fi…</span>
              </span>
            ) : isOnlineWithLanIp ? (
              <span className="px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-xs font-bold text-emerald-300 flex items-center space-x-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>
                  Online · {session?.localIp}:{session?.port}
                </span>
              </span>
            ) : (
              <span className="px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/40 text-xs font-bold text-amber-300 flex items-center space-x-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>Wi-Fi IP Not Detected</span>
              </span>
            )}
          </div>
        </div>

        {/* Main Body: QR Code + 3-Step Visual Guide */}
        {isOnlineWithLanIp ? (
          <div className="flex flex-col md:flex-row items-center md:items-start gap-6">
            {/* Left: Scannable Auto-Pairing QR + PIN */}
            <div className="flex flex-col items-center space-y-2.5 shrink-0">
              <div className="p-3 bg-white rounded-2xl shadow-xl">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="Scan with smartphone camera"
                    className={compact ? 'w-36 h-36' : 'w-44 h-44'}
                  />
                ) : (
                  <div
                    className={`${
                      compact ? 'w-36 h-36' : 'w-44 h-44'
                    } flex items-center justify-center text-zinc-500 text-xs`}
                  >
                    QR…
                  </div>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <span className="px-3 py-1 rounded-lg bg-[#0b0e17] border border-white/15 font-mono text-xs font-black text-white flex items-center space-x-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[var(--tv-accent)]" />
                  <span>PIN: {session?.pin}</span>
                </span>
                <button
                  type="button"
                  onClick={() => refreshSession(true)}
                  className="tv-focusable px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer"
                  title="Generate a new 4-digit pairing PIN"
                >
                  New PIN
                </button>
              </div>
            </div>

            {/* Right: Clear 3-Step Instructions + Manual URL */}
            <div className="flex-1 min-w-0 space-y-3.5 w-full">
              <div className="space-y-2 text-xs sm:text-sm text-zinc-200">
                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] font-mono text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    Connect your smartphone to the <strong>same Wi-Fi network</strong> as this
                    screen.
                  </span>
                </div>
                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] font-mono text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    Point your <strong>phone camera</strong> at the QR code (pairs automatically —
                    no PIN typing needed).
                  </span>
                </div>
                <div className="flex items-start space-x-2.5">
                  <span className="w-5 h-5 rounded-full bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] font-mono text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span>
                    Paste Xtream, M3U, or JSON Portal details — or tap <strong>TV Playlists</strong>{' '}
                    on your phone to edit existing playlists. Your TV updates automatically!
                  </span>
                </div>
              </div>

              {/* Manual URL Fallback Box */}
              <div className="p-3 rounded-xl bg-[#0b0e17] border border-white/12 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[0.7rem] uppercase tracking-wider font-bold text-zinc-400">
                    Or open manually in phone browser (enter PIN {session?.pin}):
                  </div>
                  <div className="font-mono text-xs sm:text-sm font-bold text-[var(--tv-accent)] truncate select-all mt-0.5">
                    {session?.manualUrl}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="tv-focusable px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white flex items-center space-x-1.5 shrink-0 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              {/* Live Sync Status Bar */}
              <div className="px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center space-x-2 min-w-0">
                  <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-zinc-200 font-semibold truncate">
                    {liveNotice
                      ? liveNotice
                      : session && session.activePhoneCount > 0
                      ? `Phone connected (${session.activePhoneCount}) — changes apply automatically`
                      : 'Ready — waiting for your phone scan…'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => refreshSession(false)}
                  className="tv-focusable p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white shrink-0 cursor-pointer"
                  title="Refresh connection status"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 text-xs sm:text-sm">
              <div className="font-bold text-amber-300">
                Local Wi-Fi Companion Not Reachable Yet
              </div>
              <p className="text-zinc-300">
                Make sure your TV or computer is connected to a local Wi-Fi / LAN network so your
                phone can reach it, then tap Retry.
              </p>
            </div>
            <button
              type="button"
              onClick={() => refreshSession(false)}
              className="tv-focusable px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-black text-xs flex items-center space-x-2 shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry Connection</span>
            </button>
          </div>
        )}
      </div>
    );
  }
);
