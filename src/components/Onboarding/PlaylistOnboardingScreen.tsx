import React, { useState, useEffect, useRef } from 'react';
import {
  Link2,
  FolderUp,
  Sparkles,
  ArrowRight,
  Globe,
  AlertCircle,
  CheckCircle2,
  XCircle,
  ChevronRight,
  User,
  KeyRound,
  Tag,
  Eye,
  EyeOff,
  RefreshCw,
  LucideIcon,
} from 'lucide-react';
import {
  TvPlaylistsIcon,
  TvPortalIcon,
  TvSettingsIcon,
  TvQrIcon,
} from '../Common/TvAppIcons';
import {
  AppSettings,
  Channel,
  JsonPortalPresetId,
  JsonPortalSourceConfig,
  PlaylistSource,
  VodItem,
} from '../../types/iptv';
import { StreamingPlaylistParser, StreamingParseProgress } from '../../services/StreamingPlaylistParser';
import { XtreamService } from '../../services/XtreamService';
import { JsonPortalService, JSON_PORTAL_PRESETS } from '../../services/JsonPortalService';
import { stampCatalogWithSourceId } from '../../services/PlaylistCatalogService';
import { MobileCompanionCard } from '../Common/MobileCompanionCard';
import { SettingActionButton } from '../Settings/SettingsPrimitives';
import { useTranslation, SUPPORTED_LOCALES, type LocaleCode } from '../../i18n';

export interface PlaylistOnboardingScreenProps {
  settings: AppSettings;
  onChangeLanguage: (locale: LocaleCode) => void;
  onImportComplete: (
    result: { channels: Channel[]; movies: VodItem[]; series: VodItem[]; groups: string[] },
    newSource: PlaylistSource
  ) => void;
  onSkip: () => void;
}

type SourceTab = 'xtream' | 'm3u' | 'json_api' | 'file';

interface OnboardingRowInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  rightSlot?: React.ReactNode;
}

/** Single-row 10-foot input element aligned one-per-line for effortless D-pad traversal. */
const OnboardingRowInput: React.FC<OnboardingRowInputProps> = ({
  label,
  icon: Icon,
  rightSlot,
  className = '',
  ...rest
}) => (
  <div className="rounded-2xl bg-[#0b0e17] border border-white/15 focus-within:border-[var(--tv-accent)] focus-within:ring-2 focus-within:ring-white/80 flex flex-col sm:flex-row sm:items-center overflow-hidden transition-colors">
    <div className="sm:w-48 md:w-52 px-4 py-2.5 sm:py-3.5 flex items-center space-x-2.5 border-b sm:border-b-0 sm:border-r border-white/10 bg-white/[0.025] shrink-0">
      <Icon className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
      <span className="text-sm font-bold text-zinc-200 truncate">{label}</span>
    </div>
    <div className="flex-1 min-w-0 flex items-center pr-2">
      <input
        className={`w-full min-h-[3rem] sm:min-h-[3.25rem] bg-transparent px-4 py-2.5 text-base font-semibold text-white placeholder-zinc-500 focus:outline-none ${className}`}
        {...rest}
      />
      {rightSlot && <div className="shrink-0 pl-1">{rightSlot}</div>}
    </div>
  </div>
);

export const PlaylistOnboardingScreen: React.FC<PlaylistOnboardingScreenProps> = ({
  settings,
  onChangeLanguage,
  onImportComplete,
  onSkip,
}) => {
  const { t, locale, formatNumber } = useTranslation();

  const [sourceTab, setSourceTab] = useState<SourceTab>('xtream');
  const [m3uUrl, setM3uUrl] = useState('');
  const [playlistName, setPlaylistName] = useState('');

  const [xtreamHost, setXtreamHost] = useState('');
  const [xtreamUser, setXtreamUser] = useState('');
  const [xtreamPass, setXtreamPass] = useState('');
  const [showXtreamPass, setShowXtreamPass] = useState(false);
  const [xtreamName, setXtreamName] = useState('');

  const [jsonPortalConfig, setJsonPortalConfig] = useState<JsonPortalSourceConfig>(() =>
    JsonPortalService.createDefaultConfig('vinebre_config')
  );
  const [jsonPortalName, setJsonPortalName] = useState('');
  const [showJsonAdvanced, setShowJsonAdvanced] = useState(false);

  const [isImporting, setIsImporting] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [parseProgress, setParseProgress] = useState<StreamingParseProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const companionPort = settings.lanPort || 8080;

  const finishTimerRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      clearTimeout(finishTimerRef.current);
    };
  }, []);

  const finishWithCatalog = (
    result: { channels: Channel[]; movies: VodItem[]; series: VodItem[]; groups: string[] },
    newSource: PlaylistSource
  ) => {
    const stamped = stampCatalogWithSourceId(result, newSource.id);
    setSuccessMessage(
      t('onboarding.successLoaded', { channels: formatNumber(stamped.channels.length) })
    );
    setErrorMessage(null);
    clearTimeout(finishTimerRef.current);
    finishTimerRef.current = setTimeout(() => {
      onImportComplete(stamped, newSource);
    }, 450);
  };

  const handleImportXtream = async () => {
    if (!xtreamHost.trim() || !xtreamUser.trim() || !xtreamPass.trim()) {
      setErrorMessage(t('settings.sources.xtreamValidationError'));
      return;
    }

    setErrorMessage(null);
    setSuccessMessage(null);
    setIsImporting(true);
    setParseProgress(null);
    setImportStatus(t('settings.sources.statusXtreamAuth'));

    try {
      const host = xtreamHost.trim();
      const user = xtreamUser.trim();
      const pass = xtreamPass.trim();
      const service = new XtreamService({ host, user, pass });
      await service.authenticate();

      setImportStatus(t('settings.sources.statusXtreamFetching'));
      const fullCatalog = await service.fetchFullCatalog((status) => {
        setImportStatus(status);
      });

      const newSource: PlaylistSource = {
        id: `xtream-${Date.now()}`,
        name: xtreamName.trim() || `Xtream: ${user}`,
        type: 'xtream',
        xtreamConfig: { host, user, pass },
        enabled: true,
        channelCount: fullCatalog.channels.length,
        lastUpdated: Date.now(),
      };

      finishWithCatalog(fullCatalog, newSource);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setErrorMessage(t('settings.sources.statusXtreamError', { error: msg }));
      setImportStatus('');
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportM3uUrl = async () => {
    const trimmedUrl = m3uUrl.trim();
    if (!trimmedUrl) {
      setErrorMessage(t('settings.sources.m3uValidationError'));
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsImporting(true);
    setImportStatus(t('settings.sources.statusConnectingM3u'));

    try {
      const result = await StreamingPlaylistParser.parseUrlStream(
        trimmedUrl,
        (progress) => setParseProgress(progress),
        controller.signal
      );

      if (result.channels.length === 0 && result.movies.length === 0 && result.series.length === 0) {
        setErrorMessage(t('settings.sources.statusNoValidStreams'));
        return;
      }

      const newSource: PlaylistSource = {
        id: `m3u-${Date.now()}`,
        name: playlistName.trim() || t('settings.sources.typeM3u'),
        type: 'm3u_url',
        url: trimmedUrl,
        enabled: true,
        channelCount: result.channels.length,
        lastUpdated: Date.now(),
      };

      finishWithCatalog(result, newSource);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error';
      if (msg !== 'Aborted') {
        setErrorMessage(t('settings.sources.statusFailed', { error: msg }));
      }
    } finally {
      setIsImporting(false);
      setParseProgress(null);
      abortControllerRef.current = null;
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsImporting(true);
    setImportStatus(t('settings.sources.statusInitFile'));

    try {
      const result = await StreamingPlaylistParser.parseFileStream(
        file,
        (progress) => setParseProgress(progress),
        controller.signal
      );

      if (result.channels.length === 0 && result.movies.length === 0 && result.series.length === 0) {
        setErrorMessage(t('settings.sources.statusNoValidStreams'));
        return;
      }

      const newSource: PlaylistSource = {
        id: `file-${Date.now()}`,
        name: file.name.replace(/\.[^/.]+$/, '') || t('settings.sources.typeFile'),
        type: 'm3u_file',
        enabled: true,
        channelCount: result.channels.length,
        lastUpdated: Date.now(),
      };

      finishWithCatalog(result, newSource);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'File error';
      if (msg !== 'Aborted') {
        setErrorMessage(t('settings.sources.statusFailed', { error: msg }));
      }
    } finally {
      setIsImporting(false);
      setParseProgress(null);
      abortControllerRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleImportJsonPortal = async () => {
    if (!jsonPortalConfig.endpointUrl.trim()) {
      setErrorMessage(t('settings.sources.jsonValidationError'));
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsImporting(true);
    setImportStatus(t('settings.sources.statusConnectingJson'));

    try {
      const sourceId = `json-${Date.now()}`;
      const disablePublicDnsFallback =
        settings.dnsEnabled === false || settings.dnsProvider === 'system';
      const result = await JsonPortalService.fetchAndParsePortal(
        jsonPortalConfig,
        settings.proxyTransport,
        companionPort,
        controller.signal,
        sourceId,
        { disablePublicDnsFallback }
      );

      if (result.channels.length === 0) {
        setErrorMessage(t('settings.sources.statusNoValidStreams'));
        return;
      }

      const newSource: PlaylistSource = {
        id: sourceId,
        name: jsonPortalName.trim() || t('settings.sources.tabJsonPortal'),
        type: 'json_api',
        jsonPortalConfig: { ...jsonPortalConfig },
        defaultStreamHeaders: result.defaultStreamHeaders,
        lastServerNotification: result.serverNotification,
        enabled: true,
        channelCount: result.channels.length,
        lastUpdated: Date.now(),
      };

      finishWithCatalog(result, newSource);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error';
      if (msg !== 'Parsing cancelled by user' && msg !== 'Aborted') {
        setErrorMessage(t('settings.sources.statusFailed', { error: msg }));
      }
    } finally {
      setIsImporting(false);
      setParseProgress(null);
      abortControllerRef.current = null;
    }
  };

  const currentLocaleObj = SUPPORTED_LOCALES.find((l) => l.code === locale) || SUPPORTED_LOCALES[0];

  const handleCycleLanguage = () => {
    const idx = SUPPORTED_LOCALES.findIndex((l) => l.code === locale);
    const next = SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length];
    onChangeLanguage(next.code);
  };

  const sourceOptions: {
    id: SourceTab;
    label: string;
    badge: string;
    desc: string;
    icon: LucideIcon | React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: 'xtream',
      label: t('onboarding.xtreamTab'),
      badge: t('settings.sources.tabXtreamBadge'),
      desc: t('settings.sources.tabXtreamDesc'),
      icon: TvPlaylistsIcon,
    },
    {
      id: 'm3u',
      label: t('onboarding.m3uTab'),
      badge: t('settings.sources.tabM3uBadge'),
      desc: t('settings.sources.tabM3uDesc'),
      icon: Link2,
    },
    {
      id: 'json_api',
      label: t('onboarding.jsonPortalTab'),
      badge: t('settings.sources.tabJsonPortalBadge'),
      desc: t('settings.sources.tabJsonPortalDesc'),
      icon: TvPortalIcon,
    },
    {
      id: 'file',
      label: t('onboarding.fileTab'),
      badge: t('settings.sources.tabFileBadge'),
      desc: t('settings.sources.tabFileDesc'),
      icon: TvQrIcon,
    },
  ];

  return (
    <div
      data-tv-onboarding="true"
      className="fixed inset-0 z-40 bg-[#06080f] text-white flex flex-col overflow-y-auto overflow-x-hidden select-none"
    >
      {/* Radial Ambient Spotlight Canvas (Zero Blur for Chromium 53+ 60fps) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(circle at 18% 20%, rgba(0, 210, 255, 0.14) 0%, transparent 45%), radial-gradient(circle at 82% 80%, rgba(168, 85, 247, 0.16) 0%, transparent 48%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-1 bg-gradient-to-r from-[#00d2ff] via-[#7c3aed] to-[#ec4899] z-20"
      />

      <div className="relative z-10 w-full max-w-6xl mx-auto px-5 sm:px-8 py-4 sm:py-6 flex-1 flex flex-col justify-between gap-4">
        {/* Top Bar: Modern Brand Lockup + Language Quick-Cycle + Skip */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-3.5 min-w-0">
            <div
              className="w-12 h-12 rounded-2xl bg-[#101422] border border-white/20 flex items-center justify-center overflow-hidden shrink-0"
              style={{
                boxShadow: '0 10px 26px rgba(0, 0, 0, 0.55), 0 0 18px rgba(0, 210, 255, 0.18)',
              }}
            >
              <img
                src="./assets/icon-512.png"
                alt={t('common.appFullName')}
                className="w-full h-full object-contain p-1"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src = './assets/largeIcon.png';
                }}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <span className="text-lg sm:text-xl font-black tracking-tight text-white truncate">
                  {t('common.appName')}
                </span>
                <span
                  className="px-2 py-0.5 rounded-md text-xs font-black uppercase text-white shrink-0"
                  style={{
                    background: 'linear-gradient(135deg, #00d2ff 0%, #7c3aed 55%, #ec4899 100%)',
                  }}
                >
                  {t('common.proBadge')}
                </span>
                <span className="hidden sm:inline-block px-2.5 py-0.5 rounded-lg bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] border border-[var(--tv-accent-border)] text-xs font-black uppercase tracking-wider shrink-0">
                  {t('onboarding.badge')}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-400 font-medium truncate">
                {t('onboarding.qrTip')}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2.5 shrink-0">
            <button
              type="button"
              onClick={handleCycleLanguage}
              className="tv-focusable min-h-[2.85rem] px-4 py-2 rounded-xl bg-[#111522] border border-white/15 hover:border-white/30 text-white text-sm font-bold flex items-center space-x-2 cursor-pointer"
              title={t('settings.theme.languageCardTitle')}
            >
              <Globe className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
              <span>{currentLocaleObj.nativeName}</span>
            </button>

            <button
              type="button"
              onClick={onSkip}
              disabled={isImporting}
              className="tv-focusable min-h-[2.85rem] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white text-sm font-bold flex items-center space-x-2 cursor-pointer disabled:opacity-50"
            >
              <span>{t('onboarding.skipDemo')}</span>
              <ArrowRight className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
            </button>
          </div>
        </header>

        {/* Main Modern Split Setup Stage */}
        <section className="rounded-3xl bg-[#111522] border border-white/12 shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Left Source Rail */}
          <aside className="lg:col-span-4 bg-[#0d111b] border-b lg:border-b-0 lg:border-r border-white/10 p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center space-x-2 text-[var(--tv-accent)] text-xs font-black uppercase tracking-widest">
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>{t('onboarding.chooseSource')}</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                  {t('onboarding.title')}
                </h1>
                <p className="text-xs sm:text-sm text-zinc-300 font-medium leading-relaxed">
                  {t('onboarding.subtitle')}
                </p>
              </div>

              <div className="space-y-2.5">
                {sourceOptions.map((opt, idx) => {
                  const Icon = opt.icon;
                  const isActive = sourceTab === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-tv-primary-focus={idx === 0 ? 'true' : undefined}
                      onClick={() => {
                        setSourceTab(opt.id);
                        setErrorMessage(null);
                      }}
                      style={
                        isActive
                          ? {
                              background: 'linear-gradient(90deg, #6d28d9 0%, #db2777 100%)',
                              boxShadow: '0 0 0 2px rgba(255,255,255,0.85)',
                            }
                          : undefined
                      }
                      className={`tv-focusable w-full px-4 py-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                        isActive
                          ? 'border-white text-white shadow-lg'
                          : 'bg-[#151a28] border-white/10 text-zinc-200 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center space-x-3 min-w-0 flex-1">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            isActive ? 'bg-black/25 text-white' : 'bg-[#0b0e17] text-[var(--tv-accent)]'
                          }`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm sm:text-base font-black truncate">{opt.label}</div>
                          <div
                            className={`text-xs truncate ${
                              isActive ? 'text-white/85' : 'text-zinc-400'
                            }`}
                          >
                            {opt.badge}
                          </div>
                        </div>
                      </div>
                      <ChevronRight
                        className={`w-5 h-5 shrink-0 ${
                          isActive ? 'text-white' : 'text-zinc-500'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="hidden lg:block pt-3 border-t border-white/10 text-xs text-zinc-400 font-medium leading-relaxed">
              {t('onboarding.continueLaterHint')}
            </div>
          </aside>

          {/* Right Form Stage (One Input Element Per Line) */}
          <div className="lg:col-span-8 p-5 sm:p-7 flex flex-col justify-center space-y-4">
            {/* Status / Error / Success Alerts */}
            {errorMessage && (
              <div className="p-3.5 rounded-2xl bg-red-500/15 border border-red-500/40 text-red-200 flex items-center space-x-3">
                <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
                <span className="text-sm font-semibold">{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 flex items-center space-x-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                <span className="text-sm font-bold">{successMessage}</span>
              </div>
            )}

            {/* Active Progress Panel */}
            {isImporting && (
              <div className="p-4 rounded-2xl bg-[#0b0e17] border border-[var(--tv-accent-border)] space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm sm:text-base font-bold text-white truncate">
                    {importStatus || t('settings.sources.streamingParsing')}
                  </span>
                  {parseProgress && (
                    <span className="font-mono text-sm font-black text-[var(--tv-accent)] shrink-0">
                      {Math.round(parseProgress.percent)}% •{' '}
                      {formatNumber(parseProgress.channelsCount)} CH
                    </span>
                  )}
                </div>
                <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[var(--tv-accent)] transition-all duration-150"
                    style={{
                      width: `${Math.max(
                        12,
                        Math.min(100, parseProgress ? parseProgress.percent : 65)
                      )}%`,
                    }}
                  />
                </div>
                {abortControllerRef.current && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => abortControllerRef.current?.abort()}
                      className="tv-focusable px-3.5 py-1.5 rounded-lg bg-red-500/20 border border-red-500/40 text-red-200 text-xs font-bold flex items-center space-x-1.5 cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>{t('common.cancel')}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Tab 1: Xtream Codes API (Strictly 1 element per line: URL -> Username -> Password -> Playlist Name) */}
            {sourceTab === 'xtream' && (
              <div className="flex flex-col space-y-3">
                <OnboardingRowInput
                  label={t('settings.sources.xtreamServerLabel')}
                  icon={Globe}
                  type="url"
                  placeholder="http://provider.example.com:8080"
                  value={xtreamHost}
                  onChange={(e) => setXtreamHost(e.target.value)}
                  disabled={isImporting}
                />
                <OnboardingRowInput
                  label={t('settings.sources.xtreamUserLabel')}
                  icon={User}
                  placeholder={t('settings.sources.xtreamUserPlaceholder')}
                  value={xtreamUser}
                  onChange={(e) => setXtreamUser(e.target.value)}
                  disabled={isImporting}
                />
                <OnboardingRowInput
                  label={t('settings.sources.xtreamPassLabel')}
                  icon={KeyRound}
                  type={showXtreamPass ? 'text' : 'password'}
                  placeholder={t('settings.sources.xtreamPassPlaceholder')}
                  value={xtreamPass}
                  onChange={(e) => setXtreamPass(e.target.value)}
                  disabled={isImporting}
                  rightSlot={
                    <button
                      type="button"
                      onClick={() => setShowXtreamPass((prev) => !prev)}
                      className="tv-focusable p-2.5 rounded-xl text-zinc-400 hover:text-white cursor-pointer"
                      aria-label={showXtreamPass ? 'Hide password' : 'Show password'}
                    >
                      {showXtreamPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  }
                />
                <OnboardingRowInput
                  label={t('settings.sources.xtreamNameLabel')}
                  icon={Tag}
                  placeholder={t('settings.sources.xtreamNamePlaceholder')}
                  value={xtreamName}
                  onChange={(e) => setXtreamName(e.target.value)}
                  disabled={isImporting}
                />

                <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                  <SettingActionButton
                    label={
                      isImporting
                        ? t('settings.sources.xtreamConnecting')
                        : t('settings.sources.xtreamConnectBtn')
                    }
                    icon={TvPlaylistsIcon}
                    loading={isImporting}
                    onClick={handleImportXtream}
                    className="w-full sm:w-auto px-7"
                  />
                </div>
              </div>
            )}

            {/* Tab 2: M3U / M3U8 URL (Strictly 1 element per line: URL -> Playlist Name) */}
            {sourceTab === 'm3u' && (
              <div className="flex flex-col space-y-3">
                <OnboardingRowInput
                  label={t('settings.sources.m3uUrlLabel')}
                  icon={Link2}
                  type="url"
                  placeholder="https://example.com/playlist.m3u8"
                  value={m3uUrl}
                  onChange={(e) => setM3uUrl(e.target.value)}
                  disabled={isImporting}
                />
                <OnboardingRowInput
                  label={t('settings.sources.m3uNameLabel')}
                  icon={Tag}
                  placeholder={t('settings.sources.m3uNamePlaceholder')}
                  value={playlistName}
                  onChange={(e) => setPlaylistName(e.target.value)}
                  disabled={isImporting}
                />

                <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-zinc-400 mr-1">
                      {t('settings.sources.quickFillLabel')}
                    </span>
                    {[
                      {
                        label: t('settings.sources.quickFillGlobal'),
                        url: 'https://iptv-org.github.io/iptv/index.m3u',
                        name: 'IPTV-Org Global',
                      },
                      {
                        label: t('settings.sources.quickFillUs'),
                        url: 'https://iptv-org.github.io/iptv/countries/us.m3u',
                        name: 'US Public Broadcasts',
                      },
                      {
                        label: t('settings.sources.quickFillNews'),
                        url: 'https://iptv-org.github.io/iptv/categories/news.m3u',
                        name: 'Global News Stream',
                      },
                    ].map((preset) => (
                      <button
                        key={preset.url}
                        type="button"
                        disabled={isImporting}
                        onClick={() => {
                          setM3uUrl(preset.url);
                          if (!playlistName) setPlaylistName(preset.name);
                        }}
                        className="tv-focusable px-3 py-1.5 rounded-lg bg-[#181d2c] border border-white/10 hover:border-white/30 text-xs font-bold text-zinc-200 hover:text-white cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <SettingActionButton
                    label={
                      isImporting
                        ? t('settings.sources.m3uFetching')
                        : t('settings.sources.m3uLoadBtn')
                    }
                    icon={Link2}
                    loading={isImporting}
                    onClick={handleImportM3uUrl}
                    className="w-full sm:w-auto px-7"
                  />
                </div>
              </div>
            )}

            {/* Tab 3: Authenticated JSON Portal (Compact 3-Row 10-Foot Flow + Optional Header Drawer) */}
            {sourceTab === 'json_api' && (
              <div className="flex flex-col space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {JSON_PORTAL_PRESETS.map((p) => {
                    const isSel = jsonPortalConfig.presetId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={isImporting}
                        onClick={() =>
                          setJsonPortalConfig((prev) =>
                            JsonPortalService.applyPreset(prev, p.id as JsonPortalPresetId)
                          )
                        }
                        className={`tv-focusable px-3.5 py-2 rounded-xl text-xs font-black border cursor-pointer ${
                          isSel
                            ? 'bg-[var(--tv-accent)] text-black border-white'
                            : 'bg-[#0b0e17] text-zinc-200 border-white/15 hover:border-white/35'
                        }`}
                      >
                        {p.id === 'vinebre_config'
                          ? t('settings.sources.jsonPresetAndroid')
                          : p.id === 'generic_json'
                          ? t('settings.sources.jsonPresetGeneric')
                          : t('settings.sources.jsonPresetCustom')}
                      </button>
                    );
                  })}
                </div>

                <OnboardingRowInput
                  label={t('settings.sources.jsonEndpointLabel')}
                  icon={Globe}
                  type="url"
                  placeholder="https://portal.example.com/config.php"
                  value={jsonPortalConfig.endpointUrl}
                  onChange={(e) =>
                    setJsonPortalConfig((prev) => ({ ...prev, endpointUrl: e.target.value }))
                  }
                  disabled={isImporting}
                />

                <OnboardingRowInput
                  label={t('settings.sources.jsonDeviceHexLabel')}
                  icon={TvPortalIcon}
                  placeholder="a1b2c3d4e5f60708"
                  value={jsonPortalConfig.deviceHexId}
                  onChange={(e) =>
                    setJsonPortalConfig((prev) => ({
                      ...prev,
                      deviceHexId: e.target.value.trim().toLowerCase(),
                    }))
                  }
                  disabled={isImporting}
                  className="font-mono"
                  rightSlot={
                    <button
                      type="button"
                      onClick={() =>
                        setJsonPortalConfig((prev) => ({
                          ...prev,
                          deviceHexId: JsonPortalService.generateDeviceHexId(),
                        }))
                      }
                      className="tv-focusable px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold text-white flex items-center space-x-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-[var(--tv-accent)]" />
                      <span>{t('settings.sources.jsonRegenerateHex')}</span>
                    </button>
                  }
                />

                <OnboardingRowInput
                  label={t('settings.sources.m3uNameLabel')}
                  icon={Tag}
                  placeholder={t('settings.sources.jsonNamePlaceholder')}
                  value={jsonPortalName}
                  onChange={(e) => setJsonPortalName(e.target.value)}
                  disabled={isImporting}
                />

                {showJsonAdvanced && (
                  <div className="space-y-2.5 pt-1">
                    <OnboardingRowInput
                      label="User-Agent"
                      icon={TvPortalIcon}
                      placeholder="Android Vinebre Software"
                      value={jsonPortalConfig.bootstrapHeaders.userAgent || ''}
                      onChange={(e) =>
                        setJsonPortalConfig((prev) => ({
                          ...prev,
                          presetId: 'custom',
                          bootstrapHeaders: {
                            ...prev.bootstrapHeaders,
                            userAgent: e.target.value,
                          },
                        }))
                      }
                      disabled={isImporting}
                      className="font-mono text-sm"
                    />
                    <OnboardingRowInput
                      label="Referer"
                      icon={Link2}
                      placeholder="https://www.digitalturbine.com/"
                      value={jsonPortalConfig.bootstrapHeaders.referer || ''}
                      onChange={(e) =>
                        setJsonPortalConfig((prev) => ({
                          ...prev,
                          presetId: 'custom',
                          bootstrapHeaders: {
                            ...prev.bootstrapHeaders,
                            referer: e.target.value,
                          },
                        }))
                      }
                      disabled={isImporting}
                      className="font-mono text-sm"
                    />
                    <OnboardingRowInput
                      label="Cookie"
                      icon={KeyRound}
                      placeholder="Update=1763997662"
                      value={jsonPortalConfig.cookieValue}
                      onChange={(e) =>
                        setJsonPortalConfig((prev) => ({
                          ...prev,
                          cookieValue: e.target.value,
                        }))
                      }
                      disabled={isImporting}
                      className="font-mono text-sm"
                    />
                  </div>
                )}

                <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                  <SettingActionButton
                    label={
                      showJsonAdvanced
                        ? t('settings.sources.jsonHideAdvanced')
                        : t('settings.sources.jsonShowAdvanced')
                    }
                    variant="secondary"
                    icon={TvSettingsIcon}
                    onClick={() => setShowJsonAdvanced((prev) => !prev)}
                  />

                  <SettingActionButton
                    label={
                      isImporting
                        ? t('settings.sources.m3uFetching')
                        : t('settings.sources.jsonConnectBtn')
                    }
                    icon={TvPortalIcon}
                    loading={isImporting}
                    onClick={handleImportJsonPortal}
                    className="w-full sm:w-auto px-7"
                  />
                </div>
              </div>
            )}

            {/* Tab 3: Local File & Mobile QR */}
            {sourceTab === 'file' && (
              <div className="flex flex-col space-y-3.5">
                {/* Local M3U File Upload Row */}
                <div className="rounded-2xl bg-[#0b0e17] border border-white/12 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center space-x-2.5 text-white font-black text-base">
                      <FolderUp className="w-5 h-5 text-[var(--tv-accent)] shrink-0" />
                      <span>{t('settings.sources.uploadLocalTitle')}</span>
                    </div>
                    <p className="text-xs sm:text-sm text-zinc-300 font-medium">
                      {t('settings.sources.uploadLocalDesc')}
                    </p>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".m3u,.m3u8,.txt"
                    onChange={handleFileUpload}
                    className="hidden"
                  />

                  <SettingActionButton
                    label={t('settings.sources.uploadLocalTitle')}
                    icon={FolderUp}
                    loading={isImporting}
                    onClick={() => fileInputRef.current?.click()}
                    className="shrink-0"
                  />
                </div>

                {/* Mobile QR Companion Card */}
                <MobileCompanionCard lanPort={companionPort} compact />
              </div>
            )}
          </div>
        </section>

        {/* Compact Footer Hint + Skip on Small Viewports */}
        <footer className="flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-zinc-400 lg:hidden">
          <span>{t('onboarding.continueLaterHint')}</span>
          <button
            type="button"
            onClick={onSkip}
            disabled={isImporting}
            className="tv-focusable px-4 py-2 rounded-xl bg-[#111522] border border-white/10 hover:border-white/25 text-zinc-200 hover:text-white font-bold cursor-pointer"
          >
            {t('onboarding.skipDemo')}
          </button>
        </footer>
      </div>
    </div>
  );
};
