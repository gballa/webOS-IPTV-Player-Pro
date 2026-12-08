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
      <div className="rounded-2xl bg-[var(--tv-bg-elevated)] border border-[var(--tv-border)] p-5 sm:p-6 space-y-5 text-[var(--tv-text-primary)]">
        {/* Top Header + Honest Live Status Pill */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[var(--tv-border)]">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] flex items-center justify-center text-[var(--tv-accent)] shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h4 className="text-base sm:text-lg font-black text-[var(--tv-text-primary)] truncate">
                Phone QR Setup & Playlist Editor
              </h4>
              <p className="text-xs text-[var(--tv-text-secondary)] truncate">
                Add new playlists or edit existing TV playlists using your phone keyboard
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            {loading ? (
              <span className="px-3.5 py-1.5 rounded-full bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] text-xs font-bold text-[var(--tv-text-secondary)] flex items-center space-x-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--tv-accent)]" />
                <span>Checking Wi-Fi…</span>
              </span>
            ) : isOnlineWithLanIp ? (
              <span className="px-3.5 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-xs font-bold text-emerald-300 flex items-center space-x-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>
                  Online · {session?.localIp}:{session?.port}
                </span>
              </span>
            ) : (
              <span className="px-3.5 py-1.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-xs font-bold text-amber-300 flex items-center space-x-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>Wi-Fi IP Not Detected</span>
              </span>
            )}
          </div>
        </div>

        {/* Main Body: QR Code + 3-Step Visual Guide */}
        {isOnlineWithLanIp ? (
          <div className="flex flex-col md:flex-row items-center md:items-stretch gap-6">
            {/* Left: Scannable Auto-Pairing QR + PIN */}
            <div className="flex flex-col items-center justify-center space-y-3 p-4 rounded-2xl bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] shrink-0">
              <div className="p-3 bg-white rounded-2xl shadow-xl">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="Scan with smartphone camera"
                    className={compact ? 'w-40 h-40' : 'w-44 h-44'}
                  />
                ) : (
                  <div
                    className={`${
                      compact ? 'w-40 h-40' : 'w-44 h-44'
                    } flex items-center justify-center text-zinc-500 text-xs`}
                  >
                    QR…
                  </div>
                )}
              </div>

              <div className="flex items-center space-x-2 w-full justify-center">
                <span className="px-3.5 py-1.5 rounded-xl bg-[var(--tv-bg-elevated)] border border-[var(--tv-border)] font-mono text-sm font-black tracking-widest text-[var(--tv-text-primary)] flex items-center space-x-2">
                  <KeyRound className="w-4 h-4 text-[var(--tv-accent)]" />
                  <span>{session?.pin}</span>
                </span>
                <button
                  type="button"
                  onClick={() => refreshSession(true)}
                  className="tv-focusable px-3 py-1.5 rounded-xl bg-[var(--tv-bg-elevated)] hover:bg-white/15 border border-[var(--tv-border)] text-xs font-bold text-[var(--tv-text-primary)] cursor-pointer"
                  title="Generate a new 4-digit pairing PIN"
                >
                  New PIN
                </button>
              </div>
            </div>

            {/* Right: Clear 3-Step Instructions + Full Manual URL */}
            <div className="flex-1 min-w-0 flex flex-col justify-between space-y-3.5 w-full">
              <div className="space-y-2.5 text-sm text-[var(--tv-text-secondary)]">
                <div className="flex items-start space-x-3">
                  <span className="w-6 h-6 rounded-full bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] font-mono text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    Connect your phone to the <strong className="text-[var(--tv-text-primary)]">same Wi-Fi</strong> as this TV.
                  </span>
                </div>
                <div className="flex items-start space-x-3">
                  <span className="w-6 h-6 rounded-full bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] font-mono text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    Scan the <strong className="text-[var(--tv-text-primary)]">QR code</strong> with your phone camera to pair automatically.
                  </span>
                </div>
                <div className="flex items-start space-x-3">
                  <span className="w-6 h-6 rounded-full bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] font-mono text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span>
                    Add or edit <strong className="text-[var(--tv-text-primary)]">Xtream, M3U, or JSON Portal</strong> lists on your phone — TV syncs automatically.
                  </span>
                </div>
              </div>

              {/* Manual URL Fallback Box (Full Unwrapped URL) */}
              <div className="p-3.5 rounded-xl bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs uppercase tracking-wider font-bold text-[var(--tv-text-muted)]">
                    Manual browser URL (PIN {session?.pin})
                  </div>
                  <div className="font-mono text-sm font-bold text-[var(--tv-accent)] break-all select-all mt-0.5">
                    {session?.manualUrl}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="tv-focusable px-3.5 py-2 rounded-xl bg-[var(--tv-bg-elevated)] hover:bg-white/15 border border-[var(--tv-border)] text-xs font-bold text-[var(--tv-text-primary)] flex items-center space-x-1.5 shrink-0 cursor-pointer"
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
              <div className="px-3.5 py-2.5 rounded-xl bg-[var(--tv-bg-surface)] border border-[var(--tv-border)] flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center space-x-2 min-w-0">
                  <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-[var(--tv-text-primary)] font-semibold leading-snug">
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
                  className="tv-focusable p-1.5 rounded-lg hover:bg-white/10 text-[var(--tv-text-secondary)] hover:text-[var(--tv-text-primary)] shrink-0 cursor-pointer"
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
