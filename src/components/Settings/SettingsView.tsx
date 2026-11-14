import React, { useState, useEffect, useRef } from 'react';
import { AppSettings, PlaylistSource, Channel, VodItem, Program } from '../../types/iptv';
import { StorageService, ACCENT_OPTIONS } from '../../services/StorageService';
import { LanCompanionService } from '../../services/LanCompanionService';
import { XtreamService } from '../../services/XtreamService';
import { StreamingPlaylistParser, StreamingParseProgress } from '../../services/StreamingPlaylistParser';
import { IndexedDbService } from '../../services/IndexedDbService';
import { CacheManagerService, CacheSettings, CacheMetrics } from '../../services/CacheManagerService';
import {
  DnsService,
  DNS_PRESETS,
  DnsBenchmarkResult,
  DnsCacheEntry,
  WebOsNetworkStatus,
} from '../../services/DnsService';
import { useTranslation, TranslationKey } from '../../i18n';
import {
  Sliders,
  Palette,
  Tv,
  QrCode,
  Shield,
  Plus,
  Trash2,
  RefreshCw,
  Check,
  Upload,
  Globe,
  Lock,
  Cpu,
  Info,
  Sparkles,
  Zap,
  Gauge,
  Activity,
  RotateCcw,
  Minus,
  Wifi,
  HardDrive,
  Film,
  Clapperboard,
  Flame,
  Eye,
  EyeOff,
  Moon,
  Clock,
  ShieldAlert,
  Unlock,
  AlertTriangle,
  Database,
  Layers,
  Image,
  Languages,
} from 'lucide-react';
import {
  SettingSectionHeader,
  SettingCard,
  SettingToggle,
  SettingSegmented,
  SettingStatTile,
  SettingActionButton,
  SettingInput,
} from './SettingsPrimitives';

export interface SettingsViewProps {
  settings: AppSettings;
  playlists: PlaylistSource[];
  channels: Channel[];
  onUpdateSettings: (newSettings: AppSettings) => void;
  onUpdatePlaylists: (newPlaylists: PlaylistSource[]) => void;
  onImportChannels: (newChannels: Channel[], sourceName: string) => void;
  onImportCatalog?: (
    result: { channels: Channel[]; movies: VodItem[]; series: VodItem[]; groups: string[] },
    sourceName: string
  ) => void;
  onClearDatabase?: () => void;
  sleepTimerRemainingSec?: number | null;
  onSetSleepTimer?: (minutes: number) => void;
  onCancelSleepTimer?: () => void;
  programs?: Program[];
  onUpdatePrograms?: (updated: Program[]) => void;
  initialSection?: 'sources' | 'playback' | 'dns' | 'theme' | 'lan' | 'parental' | 'database' | 'about';
  onBackToHome?: () => void;
}

const BUFFER_PRESETS = [
  { sec: 5, label: '5s' },
  { sec: 10, label: '10s' },
  { sec: 15, label: '15s' },
  { sec: 20, label: '20s' },
  { sec: 25, label: '25s' },
  { sec: 30, label: '30s' },
] as const;

function getBufferProfile(
  sec: number,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string
) {
  if (sec <= 5) {
    return {
      tag: t('settings.playback.prof5Tag'),
      icon: '⚡',
      badgeClass: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30',
      description: t('settings.playback.prof5Desc'),
      latency: t('settings.playback.prof5Delay'),
      profile: t('settings.playback.prof5Name'),
    };
  }
  if (sec <= 10) {
    return {
      tag: t('settings.playback.prof10Tag'),
      icon: '⚡',
      badgeClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30',
      description: t('settings.playback.prof10Desc'),
      latency: t('settings.playback.prof10Delay'),
      profile: t('settings.playback.prof10Name'),
    };
  }
  if (sec <= 15) {
    return {
      tag: t('settings.playback.prof15Tag'),
      icon: '⚡',
      badgeClass: 'bg-blue-500/20 text-blue-300 border-blue-500/30',
      description: t('settings.playback.prof15Desc'),
      latency: t('settings.playback.prof15Delay'),
      profile: t('settings.playback.prof15Name'),
    };
  }
  if (sec <= 20) {
    return {
      tag: t('settings.playback.prof20Tag'),
      icon: '✓',
      badgeClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30',
      description: t('settings.playback.prof20Desc'),
      latency: t('settings.playback.prof20Delay'),
      profile: t('settings.playback.prof20Name'),
    };
  }
  return {
    tag: t('settings.playback.prof25Tag'),
    icon: '✓',
    badgeClass: 'bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] border-[var(--tv-accent-border)]',
    description: t('settings.playback.prof25Desc'),
    latency: t('settings.playback.prof25Delay'),
    profile: t('settings.playback.prof25Name'),
  };
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  playlists,
  channels,
  onUpdateSettings,
  onUpdatePlaylists,
  onImportChannels,
  onImportCatalog,
  onClearDatabase,
  sleepTimerRemainingSec,
  onSetSleepTimer,
  onCancelSleepTimer,
  programs,
  onUpdatePrograms,
  initialSection,
  onBackToHome,
}) => {
  const { t, locale, localeMeta, supportedLocales, setLocale, formatNumber } = useTranslation();

  const [activeSection, setActiveSection] = useState<
    'sources' | 'playback' | 'dns' | 'theme' | 'lan' | 'parental' | 'database' | 'about'
  >(initialSection || 'sources');

  useEffect(() => {
    if (initialSection) {
      setActiveSection(initialSection);
    }
  }, [initialSection]);

  // Smart DNS & Network Resolver states
  const [customPrimaryDns, setCustomPrimaryDns] = useState(settings.primaryDns || '1.1.1.1');
  const [customSecondaryDns, setCustomSecondaryDns] = useState(settings.secondaryDns || '8.8.8.8');
  const [customDohEndpoint, setCustomDohEndpoint] = useState(
    settings.dohEndpoint || 'https://1.1.1.1/dns-query'
  );
  const [dnsBenchmarks, setDnsBenchmarks] = useState<DnsBenchmarkResult[]>([]);
  const [isBenchmarkingDns, setIsBenchmarkingDns] = useState(false);
  const [dnsTestDomain] = useState('iptv-org.github.io');
  const [dnsCachedEntries, setDnsCachedEntries] = useState<DnsCacheEntry[]>(() =>
    DnsService.getCachedEntries()
  );
  const [webOsNetStatus, setWebOsNetStatus] = useState<WebOsNetworkStatus | null>(null);
  const [dnsStatusMessage, setDnsStatusMessage] = useState<string | null>(null);
  const [showWorkerScriptModal, setShowWorkerScriptModal] = useState(false);
  const [copiedWorkerScript, setCopiedWorkerScript] = useState(false);
  const [domainFromInput, setDomainFromInput] = useState(settings.domainReplaceFrom || '');
  const [domainToInput, setDomainToInput] = useState(settings.domainReplaceTo || '');
  const [relayUrlInput, setRelayUrlInput] = useState(settings.customRelayUrl || '');

  useEffect(() => {
    if (activeSection === 'dns') {
      setDnsCachedEntries(DnsService.getCachedEntries());
      DnsService.getWebOsNetworkStatus().then(setWebOsNetStatus);
    }
  }, [activeSection]);

  // Parental controls states
  const [showPin, setShowPin] = useState(false);
  const [pinInput, setPinInput] = useState(settings.parentalPin || '0000');
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [customVodGenreInput, setCustomVodGenreInput] = useState('');
  const [parentalNotice, setParentalNotice] = useState<string | null>(null);

  // Sleep timer custom slider state (minutes)
  const [customSleepMinutes, setCustomSleepMinutes] = useState(settings.sleepTimerMinutes || 30);

  // New Playlist form states
  const [m3uUrl, setM3uUrl] = useState('');
  const [playlistName, setPlaylistName] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [parseProgress, setParseProgress] = useState<StreamingParseProgress | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [dbStats, setDbStats] = useState<{
    channelsCount: number;
    moviesCount: number;
    seriesCount: number;
  } | null>(null);

  // Cache Manager state for periodic EPG & image cleanup
  const [cacheSettings, setCacheSettings] = useState<CacheSettings>(() => CacheManagerService.getSettings());
  const [cacheMetrics, setCacheMetrics] = useState<CacheMetrics>(() => CacheManagerService.getMetrics());
  const [isCleaningCache, setIsCleaningCache] = useState(false);
  const [cacheCleanNotice, setCacheCleanNotice] = useState<string | null>(null);

  useEffect(() => {
    IndexedDbService.getStats().then(setDbStats);
  }, [channels.length]);

  useEffect(() => {
    const unsub = CacheManagerService.subscribeMetrics((metrics) => {
      setCacheMetrics(metrics);
    });
    return unsub;
  }, []);

  // 3-Tab Playlist Setup State ('xtream' | 'm3u' | 'mobile_file')
  const [activeSourceTab, setActiveSourceTab] = useState<'xtream' | 'm3u' | 'mobile_file'>('xtream');

  // Xtream Form states
  const [xtreamHost, setXtreamHost] = useState('');
  const [xtreamUser, setXtreamUser] = useState('');
  const [xtreamPass, setXtreamPass] = useState('');
  const [xtreamName, setXtreamName] = useState('');
  const [xtreamLoading, setXtreamLoading] = useState(false);

  // QR Code state
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [pendingMobileCreds, setPendingMobileCreds] = useState<any | null>(null);
  const companionUrl = `http://${LanCompanionService.getEstimatedLanIp()}:${settings.lanPort || 8080}`;

  useEffect(() => {
    LanCompanionService.generateQrCode(companionUrl).then(setQrDataUrl);
  }, [companionUrl, settings.lanPort]);

  // Poll companion service for credentials sent from mobile device
  useEffect(() => {
    const pollInterval = setInterval(async () => {
      const creds = await LanCompanionService.fetchPendingCredentials(settings.lanPort || 8080);
      if (creds) {
        setPendingMobileCreds(creds);
      }
    }, 2500);

    return () => clearInterval(pollInterval);
  }, [settings.lanPort]);

  const handleApplyPendingCredentials = async () => {
    if (!pendingMobileCreds) return;
    try {
      if (pendingMobileCreds.type === 'xtream' && pendingMobileCreds.xtreamConfig) {
        const { host, user, pass } = pendingMobileCreds.xtreamConfig;
        const service = new XtreamService({ host, user, pass });
        await service.authenticate();
        const catalog = await service.fetchFullCatalog();
        const newSource: PlaylistSource = {
          id: `xtream-${Date.now()}`,
          name: pendingMobileCreds.name || `Xtream: ${user}`,
          type: 'xtream',
          xtreamConfig: { host, user, pass },
          enabled: true,
          channelCount: catalog.channels.length,
          lastUpdated: Date.now(),
        };
        const updatedPlaylists = playlists.filter((p) => p.id !== 'default-curated');
        onUpdatePlaylists([...updatedPlaylists, newSource]);
        if (onImportCatalog) {
          onImportCatalog(catalog, newSource.name);
        } else {
          onImportChannels(catalog.channels, newSource.name);
        }
      } else if (pendingMobileCreds.type === 'm3u_url' && pendingMobileCreds.url) {
        const result = await StreamingPlaylistParser.parseUrlStream(pendingMobileCreds.url);
        const newSource: PlaylistSource = {
          id: `m3u-${Date.now()}`,
          name: pendingMobileCreds.name || 'Mobile Pushed Playlist',
          type: 'm3u_url',
          url: pendingMobileCreds.url,
          enabled: true,
          channelCount: result.channels.length,
          lastUpdated: Date.now(),
        };
        const updatedPlaylists = playlists.filter((p) => p.id !== 'default-curated');
        onUpdatePlaylists([...updatedPlaylists, newSource]);
        if (onImportCatalog) {
          onImportCatalog(result, newSource.name);
        } else {
          onImportChannels(result.channels, newSource.name);
        }
      } else if (pendingMobileCreds.type === 'm3u_file' && pendingMobileCreds.content) {
        const result = await StreamingPlaylistParser.parseTextChunked(pendingMobileCreds.content);
        const newSource: PlaylistSource = {
          id: `file-${Date.now()}`,
          name: pendingMobileCreds.name || 'Mobile Pushed File',
          type: 'm3u_file',
          enabled: true,
          channelCount: result.channels.length,
          lastUpdated: Date.now(),
        };
        const updatedPlaylists = playlists.filter((p) => p.id !== 'default-curated');
        onUpdatePlaylists([...updatedPlaylists, newSource]);
        if (onImportCatalog) {
          onImportCatalog(result, newSource.name);
        } else {
          onImportChannels(result.channels, newSource.name);
        }
      }

      await LanCompanionService.clearPendingCredentials(settings.lanPort || 8080);
      setPendingMobileCreds(null);
    } catch (err: any) {
      alert(t('settings.sources.mobileError', { error: err.message || 'Unknown error' }));
    }
  };

  // Import M3U from URL (supports massive playlists up to 900MB+)
  const handleImportM3uUrl = async () => {
    if (!m3uUrl.trim()) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsImporting(true);
    setImportStatus(t('settings.sources.statusConnectingM3u'));

    try {
      const result = await StreamingPlaylistParser.parseUrlStream(
        m3uUrl.trim(),
        (progress) => setParseProgress(progress),
        controller.signal
      );

      if (result.channels.length === 0 && result.movies.length === 0 && result.series.length === 0) {
        throw new Error(t('settings.sources.statusNoValidStreams'));
      }

      setImportStatus(t('settings.sources.statusSavingIdb'));
      await Promise.all([
        IndexedDbService.saveChannels(result.channels),
        IndexedDbService.saveVodMovies(result.movies),
        IndexedDbService.saveVodSeries(result.series),
      ]);

      const newSource: PlaylistSource = {
        id: `m3u-${Date.now()}`,
        name: playlistName.trim() || 'M3U Web Stream',
        type: 'm3u_url',
        url: m3uUrl.trim(),
        enabled: true,
        channelCount: result.channels.length,
        lastUpdated: Date.now(),
      };

      const updatedPlaylists = playlists.filter((p) => p.id !== 'default-curated');
      onUpdatePlaylists([...updatedPlaylists, newSource]);
      if (onImportCatalog) {
        onImportCatalog(result, newSource.name);
      } else {
        onImportChannels(result.channels, newSource.name);
      }

      setImportStatus(
        t('settings.sources.statusM3uSuccess', {
          channels: formatNumber(result.channels.length),
          movies: formatNumber(result.movies.length),
          series: formatNumber(result.series.length),
        })
      );
      setM3uUrl('');
      setPlaylistName('');
      const updatedStats = await IndexedDbService.getStats();
      setDbStats(updatedStats);
    } catch (err: any) {
      setImportStatus(
        err.message === 'Parsing cancelled by user'
          ? t('settings.sources.statusCancelled')
          : t('settings.sources.statusFailed', { error: err.message || 'Network error' })
      );
    } finally {
      setIsImporting(false);
      setParseProgress(null);
      abortControllerRef.current = null;
    }
  };

  // Upload M3U File from local disk (chunked stream processing for 900MB+ files)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsImporting(true);
    const mbSize = (file.size / (1024 * 1024)).toFixed(1);
    setImportStatus(t('settings.sources.statusInitFile', { name: file.name, mb: mbSize }));

    try {
      const result = await StreamingPlaylistParser.parseFileStream(
        file,
        (progress) => setParseProgress(progress),
        controller.signal
      );

      setImportStatus(t('settings.sources.statusSavingIdb'));
      await Promise.all([
        IndexedDbService.saveChannels(result.channels),
        IndexedDbService.saveVodMovies(result.movies),
        IndexedDbService.saveVodSeries(result.series),
      ]);

      const newSource: PlaylistSource = {
        id: `file-${Date.now()}`,
        name: file.name.replace(/\.[^/.]+$/, ''),
        type: 'm3u_file',
        enabled: true,
        channelCount: result.channels.length,
        lastUpdated: Date.now(),
      };

      const updatedPlaylists = playlists.filter((p) => p.id !== 'default-curated');
      onUpdatePlaylists([...updatedPlaylists, newSource]);
      if (onImportCatalog) {
        onImportCatalog(result, newSource.name);
      } else {
        onImportChannels(result.channels, newSource.name);
      }

      setImportStatus(
        t('settings.sources.statusFileSuccess', {
          channels: formatNumber(result.channels.length),
          movies: formatNumber(result.movies.length),
          series: formatNumber(result.series.length),
        })
      );
      const updatedStats = await IndexedDbService.getStats();
      setDbStats(updatedStats);
    } catch (err: any) {
      setImportStatus(
        err.message === 'Parsing cancelled by user'
          ? t('settings.sources.statusCancelled')
          : t('settings.sources.statusFailed', { error: err.message })
      );
    } finally {
      setIsImporting(false);
      setParseProgress(null);
      abortControllerRef.current = null;
    }
  };

  // Connect Xtream Codes
  const handleConnectXtream = async () => {
    if (!xtreamHost.trim() || !xtreamUser.trim() || !xtreamPass.trim()) return;
    setXtreamLoading(true);
    setImportStatus(t('settings.sources.statusXtreamAuth'));

    try {
      const service = new XtreamService({
        host: xtreamHost.trim(),
        user: xtreamUser.trim(),
        pass: xtreamPass.trim(),
      });

      await service.authenticate();
      setImportStatus(t('settings.sources.statusXtreamFetching'));
      const fullCatalog = await service.fetchFullCatalog((status) => setImportStatus(status));

      const newSource: PlaylistSource = {
        id: `xtream-${Date.now()}`,
        name: xtreamName.trim() || `Xtream: ${xtreamUser}`,
        type: 'xtream',
        xtreamConfig: {
          host: xtreamHost.trim(),
          user: xtreamUser.trim(),
          pass: xtreamPass.trim(),
        },
        enabled: true,
        channelCount: fullCatalog.channels.length,
        lastUpdated: Date.now(),
      };

      const updatedPlaylists = playlists.filter((p) => p.id !== 'default-curated');
      onUpdatePlaylists([...updatedPlaylists, newSource]);

      if (onImportCatalog) {
        onImportCatalog(fullCatalog, newSource.name);
      } else {
        onImportChannels(fullCatalog.channels, newSource.name);
      }

      setImportStatus(
        t('settings.sources.statusXtreamSuccess', {
          channels: formatNumber(fullCatalog.channels.length),
          groups: formatNumber(fullCatalog.groups.length),
          movies: formatNumber(fullCatalog.movies.length),
          series: formatNumber(fullCatalog.series.length),
        })
      );
      setXtreamHost('');
      setXtreamUser('');
      setXtreamPass('');
      setXtreamName('');
    } catch (err: any) {
      setImportStatus(
        t('settings.sources.statusXtreamError', {
          error: err.message || 'Check host, user and password',
        })
      );
    } finally {
      setXtreamLoading(false);
    }
  };

  const handleCancelImport = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setIsImporting(false);
    setXtreamLoading(false);
    setParseProgress(null);
    setImportStatus(t('settings.sources.statusCancelled'));
  };

  // Reload or switch active playlist from saved sources
  const handleReloadPlaylist = async (pl: PlaylistSource) => {
    setIsImporting(true);
    setImportStatus(t('settings.sources.statusReloading', { name: pl.name }));
    try {
      if (pl.type === 'xtream' && pl.xtreamConfig) {
        const service = new XtreamService(pl.xtreamConfig);
        await service.authenticate();
        const catalog = await service.fetchFullCatalog((s) => setImportStatus(s));
        if (onImportCatalog) {
          onImportCatalog(catalog, pl.name);
        } else {
          onImportChannels(catalog.channels, pl.name);
        }
        setImportStatus(
          t('settings.sources.statusReloaded', {
            name: pl.name,
            count: formatNumber(catalog.channels.length),
          })
        );
      } else if (pl.type === 'm3u_url' && pl.url) {
        const result = await StreamingPlaylistParser.parseUrlStream(pl.url);
        if (onImportCatalog) {
          onImportCatalog(result, pl.name);
        } else {
          onImportChannels(result.channels, pl.name);
        }
        setImportStatus(
          t('settings.sources.statusReloaded', {
            name: pl.name,
            count: formatNumber(result.channels.length),
          })
        );
      }
    } catch (err: any) {
      setImportStatus(
        t('settings.sources.statusReloadFailed', {
          error: err.message || 'Error fetching source',
        })
      );
    } finally {
      setIsImporting(false);
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  const NAV_ITEMS = [
    { id: 'sources' as const, labelKey: 'settings.navSources' as const, icon: Globe },
    { id: 'theme' as const, labelKey: 'settings.navTheme' as const, icon: Palette },
    { id: 'playback' as const, labelKey: 'settings.navPlayback' as const, icon: Tv },
    { id: 'dns' as const, labelKey: 'settings.navDns' as const, icon: Wifi },
    { id: 'lan' as const, labelKey: 'settings.navLan' as const, icon: QrCode },
    { id: 'parental' as const, labelKey: 'settings.navParental' as const, icon: Shield },
    { id: 'database' as const, labelKey: 'settings.navDatabase' as const, icon: HardDrive },
    { id: 'about' as const, labelKey: 'settings.navAbout' as const, icon: Info },
  ];

  return (
    <div className="flex-1 flex overflow-hidden bg-[#0b0d14]">
      {/* Settings Left 10-Foot TV Navigation Sidebar (unified 22% width matching Live TV & VOD) */}
      <div
        data-tv-pane="sidebar"
        className="w-[22%] min-w-[15.5rem] max-w-[20rem] bg-[#0e111a] border-r border-white/10 flex flex-col justify-between shrink-0 overflow-hidden"
      >
        <div className="flex-1 flex flex-col min-h-0">
          {/* Header & Back to Home Button */}
          <div className="px-3.5 py-3 border-b border-white/10 bg-[#121622] shrink-0 flex items-center justify-between gap-2">
            <div className="flex items-center space-x-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] flex items-center justify-center text-[var(--tv-accent)] shrink-0">
                <Sliders className="w-4 h-4" />
              </div>
              <h2 className="text-base sm:text-lg font-black text-white tracking-tight truncate">{t('settings.title')}</h2>
            </div>
            <span className="text-xs sm:text-sm font-mono font-bold text-zinc-200 px-2.5 py-0.5 rounded-md bg-white/10 shrink-0">
              {NAV_ITEMS.length}
            </span>
          </div>

          <div className="p-2.5 pb-0 shrink-0">
            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="tv-focusable w-full min-h-[3.1rem] px-3.5 py-2.5 rounded-xl bg-[#1b2030] hover:bg-white/15 border border-white/15 text-white font-bold text-sm sm:text-base flex items-center justify-between cursor-pointer gap-2"
                title={t('settings.returnHomeTitle')}
              >
                <span className="truncate">← {t('common.backToHome')}</span>
                <span className="px-2 py-0.5 rounded bg-black/60 text-xs font-mono text-[var(--tv-accent)] font-bold shrink-0">
                  {t('common.back')}
                </span>
              </button>
            )}
          </div>

          {/* 8-Item Navigation Stack matching Live TV / VOD row scale */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isAct = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tv-active={isAct ? 'true' : undefined}
                  onClick={() => setActiveSection(item.id)}
                  onFocus={() => setActiveSection(item.id)}
                  className={`tv-focusable w-full min-h-[3.35rem] py-2.5 px-3.5 rounded-xl text-left text-sm sm:text-base font-bold flex items-center space-x-3 transition-colors duration-75 cursor-pointer border ${
                    isAct
                      ? 'bg-[var(--tv-accent)] text-black border-white font-black shadow-md'
                      : 'bg-[#171b26] border-white/10 text-zinc-200 hover:border-white/30 hover:text-white'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="truncate min-w-0">{t(item.labelKey)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-3.5 py-3 border-t border-white/10 text-xs sm:text-sm font-bold text-zinc-300 flex items-center justify-between shrink-0 bg-[#0b0d14]/40">
          <span className="truncate">{t('settings.channelsLoaded')}</span>
          <span className="font-mono font-black text-[var(--tv-accent)] shrink-0">{formatNumber(channels.length)}</span>
        </div>
      </div>

      {/* Settings Content Area */}
      <div
        data-tv-pane="content"
        className="flex-1 p-6 sm:p-8 overflow-y-auto bg-[#0b0d14]"
      >
        {/* Section 1: Playlist Sources */}
        {activeSection === 'sources' && (
          <div className="max-w-5xl space-y-6">
            <SettingSectionHeader
              title={t('settings.sources.headerTitle')}
              subtitle={t('settings.sources.headerSubtitle')}
              icon={Globe}
              badge={t('settings.sources.configuredBadge', { count: formatNumber(playlists.length) })}
            />

            {/* Saved Playlists Cards with Correct Row Alignment (Left=Metadata, Right=Actions) */}
            <div className="space-y-3">
              {playlists.map((pl, idx) => (
                <div
                  key={pl.id}
                  className="rounded-2xl bg-[#131722] border border-white/10 p-5 flex items-center justify-between gap-4"
                >
                  {/* Left: Metadata */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center space-x-3">
                      <h4 className="text-lg sm:text-xl font-black text-white truncate">{pl.name}</h4>
                      <span className="px-2.5 py-0.5 rounded text-xs sm:text-sm font-black uppercase bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 shrink-0">
                        {pl.type === 'xtream'
                          ? t('settings.sources.typeXtream')
                          : pl.type === 'm3u_url'
                          ? t('settings.sources.typeM3u')
                          : t('settings.sources.typeFile')}
                      </span>
                    </div>
                    <div className="text-sm sm:text-base text-zinc-300 font-semibold mt-1">
                      {t('settings.sources.channelsCount', {
                        count: formatNumber(pl.channelCount || 0),
                      })}
                    </div>
                  </div>

                  {/* Right: Actions */}
                  <div className="flex items-center space-x-2.5 shrink-0">
                    <SettingActionButton
                      label={t('settings.sources.reload')}
                      variant="secondary"
                      icon={RefreshCw}
                      dataTvPrimaryFocus={idx === 0}
                      onClick={() => handleReloadPlaylist(pl)}
                      className="min-h-[3rem] px-4 py-2 text-sm font-bold"
                    />
                    <SettingActionButton
                      label=""
                      variant="danger"
                      icon={Trash2}
                      onClick={() => {
                        const updated = playlists.filter((p) => p.id !== pl.id);
                        onUpdatePlaylists(updated);
                      }}
                      className="min-h-[3rem] px-3.5 py-2 text-sm"
                      title={t('settings.sources.deleteTitle')}
                    />
                  </div>
                </div>
              ))}

              {playlists.length === 0 && (
                <div className="rounded-2xl bg-[#131722]/60 border border-dashed border-white/15 p-6 text-center text-zinc-300 text-base font-medium">
                  {t('settings.sources.empty')}
                </div>
              )}
            </div>

            {/* Consolidated 3-Tab Playlist Setup Card */}
            <SettingCard
              title={t('settings.sources.addCardTitle')}
              description={t('settings.sources.addCardDesc')}
              icon={Plus}
            >
              <div className="space-y-5">
                {/* 3-Tab Segmented Switcher */}
                <SettingSegmented
                  options={[
                    {
                      value: 'xtream' as const,
                      label: t('settings.sources.tabXtream'),
                      badge: t('settings.sources.tabXtreamBadge'),
                      desc: t('settings.sources.tabXtreamDesc'),
                      icon: Tv,
                    },
                    {
                      value: 'm3u' as const,
                      label: t('settings.sources.tabM3u'),
                      badge: t('settings.sources.tabM3uBadge'),
                      desc: t('settings.sources.tabM3uDesc'),
                      icon: Globe,
                    },
                    {
                      value: 'mobile_file' as const,
                      label: t('settings.sources.tabFile'),
                      badge: t('settings.sources.tabFileBadge'),
                      desc: t('settings.sources.tabFileDesc'),
                      icon: QrCode,
                    },
                  ]}
                  value={activeSourceTab}
                  onChange={(tab) => setActiveSourceTab(tab)}
                  columns={3}
                  dataTvPrimaryFocus={playlists.length === 0}
                />

                {/* Tab 1: Xtream Codes API */}
                {activeSourceTab === 'xtream' && (
                  <div className="space-y-4 pt-2">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <SettingInput
                        label={t('settings.sources.xtreamServerLabel')}
                        placeholder="http://line.provider.tv:8080"
                        value={xtreamHost}
                        onChange={(e) => setXtreamHost(e.target.value)}
                        helper={t('settings.sources.xtreamServerHelper')}
                        className="font-mono text-sm"
                      />
                      <SettingInput
                        label={t('settings.sources.xtreamUserLabel')}
                        placeholder={t('settings.sources.xtreamUserPlaceholder')}
                        value={xtreamUser}
                        onChange={(e) => setXtreamUser(e.target.value)}
                        helper={t('settings.sources.xtreamUserHelper')}
                      />
                      <SettingInput
                        label={t('settings.sources.xtreamPassLabel')}
                        placeholder={t('settings.sources.xtreamPassPlaceholder')}
                        type="password"
                        value={xtreamPass}
                        onChange={(e) => setXtreamPass(e.target.value)}
                        helper={t('settings.sources.xtreamPassHelper')}
                      />
                      <SettingInput
                        label={t('settings.sources.xtreamNameLabel')}
                        placeholder={t('settings.sources.xtreamNamePlaceholder')}
                        value={xtreamName}
                        onChange={(e) => setXtreamName(e.target.value)}
                        helper={t('settings.sources.xtreamNameHelper')}
                      />
                    </div>

                    <div className="flex justify-end pt-2 border-t border-white/10">
                      <SettingActionButton
                        label={
                          xtreamLoading
                            ? t('settings.sources.xtreamConnecting')
                            : t('settings.sources.xtreamConnectBtn')
                        }
                        variant="primary"
                        icon={Tv}
                        loading={xtreamLoading}
                        onClick={() => {
                          if (!xtreamHost.trim() || !xtreamUser.trim() || !xtreamPass.trim()) {
                            setImportStatus(t('settings.sources.xtreamValidationError'));
                            return;
                          }
                          handleConnectXtream();
                        }}
                        className="min-h-[3rem] px-6 text-sm font-black"
                      />
                    </div>
                  </div>
                )}

                {/* Tab 2: Remote M3U URL */}
                {activeSourceTab === 'm3u' && (
                  <div className="space-y-4 pt-2">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <SettingInput
                        label={t('settings.sources.m3uNameLabel')}
                        placeholder={t('settings.sources.m3uNamePlaceholder')}
                        value={playlistName}
                        onChange={(e) => setPlaylistName(e.target.value)}
                        helper={t('settings.sources.m3uNameHelper')}
                      />
                      <SettingInput
                        label={t('settings.sources.m3uUrlLabel')}
                        placeholder="https://example.com/playlist.m3u8"
                        value={m3uUrl}
                        onChange={(e) => setM3uUrl(e.target.value)}
                        type="url"
                        className="font-mono text-sm"
                        helper={t('settings.sources.m3uUrlHelper')}
                      />
                    </div>

                    {/* Quick Preset Samples */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-xs font-bold text-zinc-400 uppercase tracking-wider shrink-0">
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
                          onClick={() => {
                            setM3uUrl(preset.url);
                            if (!playlistName) setPlaylistName(preset.name);
                          }}
                          className="tv-focusable px-3 py-1.5 rounded-lg bg-[#1b2030] hover:bg-white/15 text-white text-xs font-bold border border-white/10 cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex justify-end pt-2 border-t border-white/10">
                      <SettingActionButton
                        label={
                          isImporting
                            ? t('settings.sources.m3uFetching')
                            : t('settings.sources.m3uLoadBtn')
                        }
                        variant="primary"
                        icon={isImporting ? RefreshCw : Plus}
                        loading={isImporting}
                        onClick={() => {
                          if (!m3uUrl.trim()) {
                            setImportStatus(t('settings.sources.m3uValidationError'));
                            return;
                          }
                          handleImportM3uUrl();
                        }}
                        className="min-h-[3rem] px-6 text-sm font-black"
                      />
                    </div>
                  </div>
                )}

                {/* Tab 3: Phone QR Companion & Local File Upload */}
                {activeSourceTab === 'mobile_file' && (
                  <div className="space-y-5 pt-2">
                    {pendingMobileCreds && (
                      <div className="p-4 rounded-2xl bg-emerald-950/80 border border-emerald-500 shadow-xl flex items-center justify-between gap-4 animate-pulse">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-emerald-300">
                            {t('settings.sources.pendingMobileCreds')}
                          </div>
                          <div className="text-xs text-zinc-300 truncate">
                            {t('settings.sources.typeLabel')}{' '}
                            <span className="font-mono text-white font-bold">{pendingMobileCreds.type}</span>
                            {pendingMobileCreds.name && ` (${pendingMobileCreds.name})`}
                          </div>
                        </div>
                        <SettingActionButton
                          label={t('settings.sources.importToTv')}
                          variant="primary"
                          dataTvPrimaryFocus
                          onClick={handleApplyPendingCredentials}
                          className="shrink-0 min-h-[2.5rem] px-4 text-xs font-black"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {/* Left: Mobile QR Companion */}
                      <div className="p-5 rounded-xl bg-[#1b2030] border border-white/10 flex flex-col items-center sm:flex-row gap-5">
                        {qrDataUrl && (
                          <div className="p-2.5 bg-white rounded-xl shadow-xl shrink-0">
                            <img
                              src={qrDataUrl}
                              alt={t('settings.sources.qrAlt')}
                              className="w-36 h-36"
                            />
                          </div>
                        )}
                        <div className="space-y-2 flex-1 min-w-0">
                          <h5 className="text-base font-black text-white">
                            {t('settings.sources.pushFromPhone')}
                          </h5>
                          <p className="text-xs text-zinc-300 leading-relaxed">
                            {t('settings.sources.pushFromPhoneDesc')}
                          </p>
                          <div className="p-2 rounded-lg bg-[#0b0d14] border border-white/15 font-mono text-[var(--tv-accent)] text-xs truncate select-all">
                            {companionUrl}
                          </div>
                          <div className="flex items-center space-x-2 text-xs text-emerald-400">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                            <span>
                              {t('settings.sources.lanActivePort', {
                                port: settings.lanPort || 8080,
                              })}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Right: Upload Local .m3u File */}
                      <div className="p-5 rounded-xl bg-[#1b2030] border border-white/10 flex flex-col justify-between space-y-4">
                        <div className="space-y-2">
                          <h5 className="text-base font-black text-white">
                            {t('settings.sources.uploadLocalTitle')}
                          </h5>
                          <p className="text-xs text-zinc-300 leading-relaxed">
                            {t('settings.sources.uploadLocalDesc')}
                          </p>
                        </div>

                        <div>
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept=".m3u,.m3u8,.txt"
                            onChange={handleFileUpload}
                            className="hidden"
                          />
                          <SettingActionButton
                            label={t('settings.sources.uploadLocalTitle')}
                            variant="secondary"
                            icon={Upload}
                            onClick={() => fileInputRef.current?.click()}
                            className="w-full min-h-[3rem] px-4 text-sm font-bold"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Real-time Progress & Cancel Bar */}
                {(isImporting || xtreamLoading) && (
                  <div className="p-4 rounded-xl bg-[#1b2030] border border-[var(--tv-accent)]/50 space-y-3 animate-fadeIn">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center space-x-3 min-w-0 flex-1">
                        <div className="w-8 h-8 rounded-lg bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent)] flex items-center justify-center shrink-0">
                          <RefreshCw className="w-4 h-4 text-[var(--tv-accent)] animate-spin" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-black text-white truncate">
                            {importStatus ||
                              (xtreamLoading
                                ? t('settings.sources.loadingXtreamCatalog')
                                : t('settings.sources.streamingParsing'))}
                          </div>
                          {parseProgress && (
                            <div className="text-xs text-zinc-300 font-mono mt-0.5 truncate">
                              {t('settings.sources.countsSummary', {
                                channels: formatNumber(parseProgress.channelsCount),
                                movies: formatNumber(parseProgress.moviesCount),
                                series: formatNumber(parseProgress.seriesCount),
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center space-x-3 shrink-0">
                        {parseProgress && (
                          <span className="font-mono text-base font-black text-[var(--tv-accent)]">
                            {parseProgress.percent}%
                          </span>
                        )}
                        <SettingActionButton
                          label={t('common.cancel')}
                          variant="danger"
                          onClick={handleCancelImport}
                          className="min-h-[2.25rem] px-3.5 py-1 text-xs font-bold"
                        />
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="h-2.5 w-full bg-black/60 rounded-full overflow-hidden p-0.5 border border-white/10">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${!parseProgress ? 'animate-pulse' : ''}`}
                        style={{
                          width: parseProgress ? `${Math.max(5, parseProgress.percent)}%` : '100%',
                          background: 'var(--tv-accent-gradient, var(--tv-accent))',
                          boxShadow: '0 0 10px var(--tv-accent-glow)',
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Import Status Notice (when complete/idle) */}
                {!isImporting && !xtreamLoading && importStatus && (
                  <div className="p-3.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-sm font-bold text-white flex items-center justify-between gap-3">
                    <div className="flex items-center space-x-2.5 min-w-0 flex-1">
                      <Check className="w-4 h-4 shrink-0 text-[var(--tv-accent)]" />
                      <span className="truncate">{importStatus}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setImportStatus(null)}
                      className="tv-focusable text-xs text-zinc-400 hover:text-white px-2 py-1 shrink-0 cursor-pointer"
                    >
                      {t('common.dismiss')}
                    </button>
                  </div>
                )}
              </div>
            </SettingCard>
          </div>
        )}

        {/* Section 2: Display, Layout & Language */}
        {activeSection === 'theme' && (
          <div className="max-w-5xl space-y-6">
            <SettingSectionHeader
              title={t('settings.theme.headerTitle')}
              subtitle={t('settings.theme.headerSubtitle')}
              icon={Palette}
              badge={t('settings.theme.oledBadge')}
            />

            {/* App Language (Top of Display & Layout Section) */}
            <SettingCard
              title={t('settings.theme.languageCardTitle')}
              description={t('settings.theme.languageCardDesc')}
              icon={Languages}
              headerAction={
                <span className="px-2.5 py-1 rounded-full bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] border border-[var(--tv-accent-border)] text-xs font-mono font-bold shrink-0">
                  {t('settings.theme.languageActiveBadge', { name: localeMeta.nativeName })}
                </span>
              }
            >
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {supportedLocales.map((loc, idx) => {
                  const isSelected = locale === loc.code;
                  return (
                    <button
                      key={loc.code}
                      type="button"
                      data-tv-primary-focus={idx === 0}
                      onClick={() => {
                        setLocale(loc.code);
                        const updated: AppSettings = { ...settings, activeLanguage: loc.code };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                      }}
                      className={`tv-focusable p-3.5 rounded-xl border text-left transition-all cursor-pointer relative flex flex-col justify-between min-w-0 ${
                        isSelected
                          ? 'border-[var(--tv-accent)] bg-[var(--tv-accent-subtle)] shadow-md ring-1 ring-[var(--tv-accent)]'
                          : 'border-white/10 bg-[#1b2030] hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2 gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-black tracking-wider uppercase shrink-0 ${
                            isSelected
                              ? 'bg-[var(--tv-accent)] text-black'
                              : 'bg-white/10 text-zinc-200'
                          }`}
                        >
                          {loc.regionLabel}
                        </span>
                        {isSelected && (
                          <Check className="w-4 h-4 text-[var(--tv-accent)] stroke-[3] shrink-0" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-black text-white truncate">{loc.nativeName}</div>
                        <div className="text-xs text-zinc-400 font-medium truncate mt-0.5">
                          {loc.englishName}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </SettingCard>

            {/* App Layout Mode */}
            <SettingCard
              title={t('settings.theme.layoutCardTitle')}
              description={t('settings.theme.layoutCardDesc')}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  {
                    id: 'easy' as const,
                    label: t('settings.theme.simpleLayoutTitle'),
                    badge: t('settings.theme.simpleLayoutBadge'),
                    desc: t('settings.theme.simpleLayoutDesc'),
                  },
                  {
                    id: 'classic' as const,
                    label: t('settings.theme.classicLayoutTitle'),
                    badge: t('settings.theme.classicLayoutBadge'),
                    desc: t('settings.theme.classicLayoutDesc'),
                  },
                ].map((mode) => {
                  const isSelected = (settings.homeLayout || 'easy') === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        const updated: AppSettings = { ...settings, homeLayout: mode.id };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                      }}
                      className={`tv-focusable p-4 rounded-xl border text-left transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[var(--tv-accent)] bg-[var(--tv-accent-subtle)]'
                          : 'border-white/10 bg-[#1b2030] hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-base font-black text-white truncate">{mode.label}</span>
                        {isSelected && <Check className="w-5 h-5 text-[var(--tv-accent)] stroke-[3] shrink-0" />}
                      </div>
                      <span className="inline-block px-2 py-0.5 rounded bg-white/10 text-xs font-bold uppercase text-[var(--tv-accent)] mb-1">
                        {mode.badge}
                      </span>
                      <p className="text-xs text-zinc-300 font-medium leading-relaxed">{mode.desc}</p>
                    </button>
                  );
                })}
              </div>
            </SettingCard>

            {/* Base Themes */}
            <SettingCard
              title={t('settings.theme.baseThemeTitle')}
              description={t('settings.theme.baseThemeDesc')}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  {
                    id: 'dark' as const,
                    label: t('settings.theme.darkName'),
                    desc: t('settings.theme.darkDesc'),
                    bg: '#0a0a0e',
                    border: '#27272a',
                  },
                  {
                    id: 'oled' as const,
                    label: t('settings.theme.oledName'),
                    desc: t('settings.theme.oledDesc'),
                    bg: '#000000',
                    border: '#27272a',
                  },
                  {
                    id: 'soft_dark' as const,
                    label: t('settings.theme.slateName'),
                    desc: t('settings.theme.slateDesc'),
                    bg: '#12141a',
                    border: '#334155',
                  },
                  {
                    id: 'light' as const,
                    label: t('settings.theme.lightName'),
                    desc: t('settings.theme.lightDesc'),
                    bg: '#e5e7eb',
                    border: '#94a3b8',
                  },
                ].map((th) => {
                  const isSelected = settings.theme === th.id;
                  return (
                    <button
                      key={th.id}
                      type="button"
                      onClick={() => {
                        const updated: AppSettings = { ...settings, theme: th.id };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                        document.documentElement.setAttribute('data-theme', th.id);
                      }}
                      className={`tv-focusable p-4 rounded-xl border text-left cursor-pointer transition-all ${
                        isSelected
                          ? 'border-[var(--tv-accent)] bg-[var(--tv-accent-subtle)]'
                          : 'border-white/10 bg-[#1b2030] hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-base font-black text-white truncate">{th.label}</span>
                        {isSelected && <Check className="w-5 h-5 text-[var(--tv-accent)] stroke-[3] shrink-0" />}
                      </div>
                      <p className="text-xs text-zinc-300 font-medium mb-2">{th.desc}</p>
                      <div
                        className="h-8 rounded-lg flex items-center px-3 space-x-2 border"
                        style={{ backgroundColor: th.bg, borderColor: th.border }}
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: settings.accentColorHex }}
                        />
                        <span
                          className="text-xs font-mono font-bold truncate"
                          style={{ color: th.id === 'light' ? '#0f172a' : '#f8fafc' }}
                        >
                          {t('settings.theme.surfaceTag')}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </SettingCard>

            {/* Accent Color Palette */}
            <SettingCard
              title={t('settings.theme.accentTitle')}
              description={t('settings.theme.accentDesc')}
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {ACCENT_OPTIONS.map((acc) => {
                  const isSelected = (settings.accentColor || 'teal') === acc.id;
                  const labelKey = `accent.${acc.id}.label` as TranslationKey;
                  const descKey = `accent.${acc.id}.desc` as TranslationKey;
                  const accLabel = t(labelKey) !== labelKey ? t(labelKey) : acc.label;
                  const accDesc = t(descKey) !== descKey ? t(descKey) : acc.description;

                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => {
                        const updated: AppSettings = {
                          ...settings,
                          accentColor: acc.id,
                          accentColorHex: acc.hex,
                          accentColorRgb: acc.rgb,
                        };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                        document.documentElement.setAttribute('data-accent', acc.id);
                        document.documentElement.style.setProperty('--tv-accent', acc.hex);
                        document.documentElement.style.setProperty('--tv-accent-rgb', acc.rgb);
                        document.documentElement.style.setProperty('--tv-accent-glow', `rgba(${acc.rgb}, 0.45)`);
                        document.documentElement.style.setProperty('--tv-accent-subtle', `rgba(${acc.rgb}, 0.15)`);
                        document.documentElement.style.setProperty('--tv-accent-border', `rgba(${acc.rgb}, 0.38)`);
                      }}
                      className={`tv-focusable p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[var(--tv-accent)] bg-white/10'
                          : 'border-white/10 bg-[#1b2030] hover:bg-white/10'
                      }`}
                      style={{ borderColor: isSelected ? acc.hex : undefined }}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center space-x-2 truncate">
                          <span
                            className="w-4 h-4 rounded-full shrink-0 border border-white/30"
                            style={{ backgroundColor: acc.hex }}
                          />
                          <span className="text-sm font-black text-white truncate">{accLabel}</span>
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-white stroke-[3] shrink-0" />}
                      </div>
                      <p className="text-xs text-zinc-400 font-medium truncate">{accDesc}</p>
                    </button>
                  );
                })}
              </div>
            </SettingCard>

            {/* UI Density & Text Scale */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <SettingCard title={t('settings.theme.densityTitle')}>
                <div className="flex items-center space-x-2 pt-1">
                  {[
                    { id: 'comfortable' as const, label: t('settings.theme.densityComfortable') },
                    { id: 'compact' as const, label: t('settings.theme.densityCompact') },
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        const updated: AppSettings = { ...settings, uiDensity: mode.id };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                        document.documentElement.setAttribute('data-density', mode.id);
                      }}
                      className={`tv-focusable flex-1 py-2.5 px-3 rounded-xl text-xs font-black border transition-all cursor-pointer text-center truncate ${
                        settings.uiDensity === mode.id
                          ? 'bg-[var(--tv-accent)] text-black border-white'
                          : 'bg-[#1b2030] text-white border-white/10 hover:bg-white/15'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </SettingCard>

              <SettingCard title={t('settings.theme.textScaleTitle')}>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {[0.85, 1.0, 1.15, 1.3, 1.5].map((scale) => (
                    <button
                      key={scale}
                      type="button"
                      onClick={() => {
                        const updated = { ...settings, fontScale: scale };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                        document.documentElement.style.setProperty('--tv-font-scale', scale.toString());
                      }}
                      className={`tv-focusable flex-1 min-w-[3.5rem] py-3 px-2.5 rounded-xl text-sm sm:text-base font-black border transition-colors cursor-pointer text-center ${
                        Math.abs(settings.fontScale - scale) < 0.05
                          ? 'bg-[var(--tv-accent)] text-black border-white'
                          : 'bg-[#1b2030] text-white border-white/10 hover:bg-white/15'
                      }`}
                    >
                      {Math.round(scale * 100)}%
                    </button>
                  ))}
                </div>
              </SettingCard>
            </div>
          </div>
        )}

        {/* Section 3: Player & Buffer */}
        {activeSection === 'playback' && (
          <div className="max-w-5xl space-y-6">
            <SettingSectionHeader
              title={t('settings.playback.headerTitle')}
              subtitle={t('settings.playback.headerSubtitle')}
              icon={Tv}
              badge={t('settings.playback.engineBadge', {
                engine: settings.playerEngine.toUpperCase(),
              })}
            />

            {/* 5 User-Selectable Engines */}
            <SettingCard
              title={t('settings.playback.engineCardTitle')}
              description={t('settings.playback.engineCardDesc')}
            >
              <div className="space-y-2">
                {[
                  {
                    id: 'native' as const,
                    title: t('settings.playback.engNativeName'),
                    desc: t('settings.playback.engNativeDesc'),
                    badge: t('settings.playback.engNativeBadge'),
                  },
                  {
                    id: 'auto' as const,
                    title: t('settings.playback.engAutoName'),
                    desc: t('settings.playback.engAutoDesc'),
                    badge: t('settings.playback.engAutoBadge'),
                  },
                  {
                    id: 'hls' as const,
                    title: t('settings.playback.engHlsName'),
                    desc: t('settings.playback.engHlsDesc'),
                    badge: t('settings.playback.engHlsBadge'),
                  },
                  {
                    id: 'mpegts' as const,
                    title: t('settings.playback.engMpegtsName'),
                    desc: t('settings.playback.engMpegtsDesc'),
                    badge: t('settings.playback.engMpegtsBadge'),
                  },
                  {
                    id: 'shaka' as const,
                    title: t('settings.playback.engShakaName'),
                    desc: t('settings.playback.engShakaDesc'),
                    badge: t('settings.playback.engShakaBadge'),
                  },
                ].map((engine, idx) => {
                  const isSelected = settings.playerEngine === engine.id;
                  return (
                    <button
                      key={engine.id}
                      type="button"
                      data-tv-primary-focus={idx === 0}
                      onClick={() => {
                        const updated: AppSettings = { ...settings, playerEngine: engine.id };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                      }}
                      className={`tv-focusable w-full p-3.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                        isSelected
                          ? 'bg-[var(--tv-accent-subtle)] border-[var(--tv-accent)] shadow-md'
                          : 'bg-[#1b2030] border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center space-x-3 flex-1 min-w-0 pr-3">
                        <div
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]'
                              : 'border-zinc-500'
                          }`}
                        >
                          {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-black" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <span
                            className={`text-sm font-bold truncate block ${
                              isSelected ? 'text-[var(--tv-accent)]' : 'text-white'
                            }`}
                          >
                            {engine.title}
                          </span>
                          <p className="text-xs text-zinc-300 font-medium truncate mt-0.5">{engine.desc}</p>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded text-xs font-bold uppercase bg-white/10 text-zinc-300 border border-white/10 shrink-0">
                        {engine.badge}
                      </span>
                    </button>
                  );
                })}
              </div>
            </SettingCard>

            {/* Dynamic Buffer Size (5s to 30s) */}
            {(() => {
              const currentSec = Math.max(5, Math.min(30, settings.bufferSizeSec || 15));
              const bufferProfile = getBufferProfile(currentSec, t);
              const sliderPercent = Math.max(0, Math.min(100, ((currentSec - 5) / (30 - 5)) * 100));

              return (
                <SettingCard
                  title={t('settings.playback.bufferCardTitle')}
                  description={bufferProfile.description}
                  badge={`${bufferProfile.icon} ${bufferProfile.tag}`}
                >
                  <div className="space-y-4">
                    {/* Metrics Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <SettingStatTile
                        label={t('settings.playback.statLiveDelay')}
                        value={bufferProfile.latency}
                        icon={Zap}
                        variant="accent"
                      />
                      <SettingStatTile
                        label={t('settings.playback.statCacheRam')}
                        value={`~${Math.round(currentSec * 1.8)} MB`}
                        icon={HardDrive}
                        variant="cyan"
                      />
                      <SettingStatTile
                        label={t('settings.playback.statProfile')}
                        value={bufferProfile.profile}
                        icon={Activity}
                        variant="emerald"
                      />
                      <SettingStatTile
                        label={t('settings.playback.statActiveEngine')}
                        value={settings.playerEngine.toUpperCase()}
                        icon={Cpu}
                        variant="purple"
                      />
                    </div>

                    {/* Slider & Steppers */}
                    <div className="p-4 rounded-xl bg-[#1b2030] border border-white/10 space-y-3">
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span className="text-white">{t('settings.playback.sliderLabel')}</span>
                        <div className="flex items-center space-x-1.5">
                          <input
                            type="number"
                            min="5"
                            max="30"
                            step="1"
                            value={currentSec}
                            onChange={(e) => {
                              const parsed = parseInt(e.target.value, 10);
                              if (!isNaN(parsed)) {
                                const clamped = Math.max(5, Math.min(30, parsed));
                                const updated = { ...settings, bufferSizeSec: clamped };
                                onUpdateSettings(updated);
                                StorageService.saveSettings(updated);
                              }
                            }}
                            className="tv-focusable w-14 bg-black/60 border border-white/20 rounded px-2 py-0.5 text-center font-mono text-base font-black text-[var(--tv-accent)]"
                          />
                          <span className="text-zinc-400 font-mono">{t('common.sec')}</span>
                        </div>
                      </div>

                      <div className="flex items-center space-x-2">
                        <button
                          type="button"
                          onClick={() => {
                            const next = Math.max(5, currentSec - 5);
                            const updated = { ...settings, bufferSizeSec: next };
                            onUpdateSettings(updated);
                            StorageService.saveSettings(updated);
                          }}
                          className="tv-focusable px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-bold shrink-0"
                        >
                          -5s
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = Math.max(5, currentSec - 1);
                            const updated = { ...settings, bufferSizeSec: next };
                            onUpdateSettings(updated);
                            StorageService.saveSettings(updated);
                          }}
                          className="tv-focusable px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-bold shrink-0"
                        >
                          -1s
                        </button>

                        <div className="flex-1 relative flex items-center px-1">
                          <input
                            type="range"
                            min="5"
                            max="30"
                            step="1"
                            value={currentSec}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              const updated = { ...settings, bufferSizeSec: val };
                              onUpdateSettings(updated);
                              StorageService.saveSettings(updated);
                            }}
                            className="w-full h-2.5 rounded-lg appearance-none cursor-pointer accent-[var(--tv-accent)] tv-focusable"
                            style={{
                              background: `linear-gradient(to right, var(--tv-accent) 0%, var(--tv-accent) ${sliderPercent}%, rgba(255,255,255,0.15) ${sliderPercent}%, rgba(255,255,255,0.15) 100%)`,
                            }}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            const next = Math.min(30, currentSec + 1);
                            const updated = { ...settings, bufferSizeSec: next };
                            onUpdateSettings(updated);
                            StorageService.saveSettings(updated);
                          }}
                          className="tv-focusable px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-bold shrink-0"
                        >
                          +1s
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = Math.min(30, currentSec + 5);
                            const updated = { ...settings, bufferSizeSec: next };
                            onUpdateSettings(updated);
                            StorageService.saveSettings(updated);
                          }}
                          className="tv-focusable px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-bold shrink-0"
                        >
                          +5s
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = { ...settings, bufferSizeSec: 15 };
                            onUpdateSettings(updated);
                            StorageService.saveSettings(updated);
                          }}
                          className="tv-focusable px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-300 text-xs font-bold shrink-0"
                        >
                          {t('settings.playback.reset15s')}
                        </button>
                      </div>

                      <div className="flex justify-between text-xs font-mono text-zinc-400 px-1 pt-0.5">
                        <span className={currentSec === 5 ? 'text-[var(--tv-accent)] font-bold' : ''}>
                          {t('settings.playback.tickSports')}
                        </span>
                        <span className={currentSec === 15 ? 'text-[var(--tv-accent)] font-bold' : ''}>
                          {t('settings.playback.tickResponsive')}
                        </span>
                        <span className={currentSec === 30 ? 'text-[var(--tv-accent)] font-bold' : ''}>
                          {t('settings.playback.tickBalanced')}
                        </span>
                      </div>
                    </div>

                    {/* Buffer Preset Buttons */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                      {BUFFER_PRESETS.map((preset) => {
                        const isSelected = currentSec === preset.sec;
                        const nameKey = `settings.playback.preset${preset.sec}Name` as TranslationKey;
                        const catKey = `settings.playback.preset${preset.sec}Cat` as TranslationKey;

                        return (
                          <button
                            key={preset.sec}
                            type="button"
                            onClick={() => {
                              const updated = { ...settings, bufferSizeSec: preset.sec };
                              onUpdateSettings(updated);
                              StorageService.saveSettings(updated);
                            }}
                            className={`tv-focusable p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-[var(--tv-accent)] text-black border-[var(--tv-accent)] font-bold shadow-md'
                                : 'bg-[#1b2030] border-white/10 text-white hover:bg-white/10'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-base font-black">{preset.label}</span>
                              {isSelected && <Check className="w-4 h-4 stroke-[3]" />}
                            </div>
                            <div className={`text-sm truncate font-bold ${isSelected ? 'text-black/90' : 'text-zinc-200'}`}>
                              {t(nameKey)}
                            </div>
                            <div className={`text-xs truncate ${isSelected ? 'text-black/75' : 'text-zinc-400'}`}>
                              {t(catKey)}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </SettingCard>
              );
            })()}

            {/* Aggressive Buffer Toggle & Technical Matrix */}
            <SettingCard title={t('settings.playback.evictionCardTitle')}>
              <div className="space-y-4">
                <SettingToggle
                  title={t('settings.playback.evictionToggleLabel')}
                  description={t('settings.playback.evictionToggleDesc')}
                  checked={!!settings.aggressiveBufferManagement}
                  onChange={(checked) => {
                    const updated = { ...settings, aggressiveBufferManagement: checked };
                    onUpdateSettings(updated);
                    StorageService.saveSettings(updated);
                  }}
                  icon={Flame}
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3.5 rounded-xl bg-[#1b2030] border border-white/10 text-xs">
                  <div>
                    <span className="text-zinc-400 font-bold uppercase tracking-wider block">
                      {t('settings.playback.memoryCapLabel')}
                    </span>
                    <span className="font-semibold text-white mt-0.5 block">
                      {settings.aggressiveBufferManagement
                        ? t('settings.playback.memoryCapHard')
                        : t('settings.playback.memoryCapRelaxed')}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-400 font-bold uppercase tracking-wider block">
                      {t('settings.playback.backwardPurgeLabel')}
                    </span>
                    <span className="font-semibold text-white mt-0.5 block">
                      {settings.aggressiveBufferManagement
                        ? t('settings.playback.backwardPurgeAuto')
                        : t('settings.playback.backwardPurgeDefault')}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-400 font-bold uppercase tracking-wider block">
                      {t('settings.playback.liveEdgeLabel')}
                    </span>
                    <span className="font-semibold text-white mt-0.5 block">
                      {settings.aggressiveBufferManagement
                        ? t('settings.playback.liveEdgeActive')
                        : t('settings.playback.liveEdgeRelaxed')}
                    </span>
                  </div>
                </div>
              </div>
            </SettingCard>

            {/* Live Preview & Recovery Retries */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <SettingCard title={t('settings.playback.previewCardTitle')}>
                <SettingToggle
                  title={t('settings.playback.previewToggleLabel')}
                  description={t('settings.playback.previewToggleDesc')}
                  checked={!!settings.showLivePreview}
                  onChange={(checked) => {
                    const updated = { ...settings, showLivePreview: checked };
                    onUpdateSettings(updated);
                    StorageService.saveSettings(updated);
                  }}
                />
              </SettingCard>

              <SettingCard title={t('settings.playback.watchdogCardTitle')}>
                <div className="space-y-2">
                  <span className="text-xs text-zinc-300 font-medium block">
                    {t('settings.playback.watchdogLabel')}
                  </span>
                  <div className="flex items-center space-x-2">
                    {[1, 3, 5].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => {
                          const updated = { ...settings, autoRecoveryRetries: cnt };
                          onUpdateSettings(updated);
                          StorageService.saveSettings(updated);
                        }}
                        className={`tv-focusable flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all text-center border ${
                          settings.autoRecoveryRetries === cnt
                            ? 'bg-[var(--tv-accent)] text-black border-white'
                            : 'bg-[#1b2030] text-zinc-300 border-white/10 hover:bg-white/15'
                        }`}
                      >
                        {t('settings.playback.retriesOption', { count: cnt })}
                      </button>
                    ))}
                  </div>
                </div>
              </SettingCard>
            </div>

            {/* Sleep Timer */}
            <SettingCard
              title={t('settings.playback.sleepCardTitle')}
              description={t('settings.playback.sleepCardDesc')}
              icon={Moon}
              headerAction={
                sleepTimerRemainingSec && sleepTimerRemainingSec > 0 ? (
                  <div className="flex items-center space-x-2">
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-xs font-mono font-bold animate-pulse">
                      {t('settings.playback.sleepRemaining', {
                        m: Math.floor(sleepTimerRemainingSec / 60),
                        s: sleepTimerRemainingSec % 60,
                      })}
                    </span>
                    {onCancelSleepTimer && (
                      <button
                        type="button"
                        onClick={onCancelSleepTimer}
                        className="tv-focusable px-3 py-1 rounded-lg bg-red-500/20 text-red-300 text-xs font-bold"
                      >
                        {t('common.cancel')}
                      </button>
                    )}
                  </div>
                ) : null
              }
            >
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                  {[
                    { min: 0, label: t('settings.playback.sleepOff') },
                    { min: 30, label: t('settings.playback.sleep30') },
                    { min: 60, label: t('settings.playback.sleep60') },
                    { min: 90, label: t('settings.playback.sleep90') },
                    { min: 120, label: t('settings.playback.sleep120') },
                    { min: 180, label: t('settings.playback.sleep180') },
                  ].map((p) => {
                    const isActive = (settings.sleepTimerMinutes || 0) === p.min;
                    return (
                      <button
                        key={p.min}
                        type="button"
                        onClick={() => {
                          setCustomSleepMinutes(p.min);
                          const updated = { ...settings, sleepTimerMinutes: p.min };
                          onUpdateSettings(updated);
                          StorageService.saveSettings(updated);
                          if (p.min > 0 && onSetSleepTimer) {
                            onSetSleepTimer(p.min);
                          } else if (p.min === 0 && onCancelSleepTimer) {
                            onCancelSleepTimer();
                          }
                        }}
                        className={`tv-focusable p-2.5 rounded-xl text-center text-xs font-bold border transition-all ${
                          isActive
                            ? 'bg-[var(--tv-accent)] text-black border-white'
                            : 'bg-[#1b2030] border-white/10 text-zinc-300 hover:bg-white/15'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center space-x-3 pt-2">
                  <input
                    type="range"
                    min={0}
                    max={240}
                    step={15}
                    value={customSleepMinutes}
                    onChange={(e) => setCustomSleepMinutes(parseInt(e.target.value, 10))}
                    className="flex-1 accent-[var(--tv-accent)] cursor-pointer tv-focusable"
                  />
                  <span className="font-mono text-sm font-bold text-[var(--tv-accent)] w-16 text-right">
                    {customSleepMinutes > 0 ? `${customSleepMinutes}m` : t('settings.playback.sleepOff')}
                  </span>
                  <SettingActionButton
                    label={t('common.apply')}
                    variant="primary"
                    onClick={() => {
                      const updated = { ...settings, sleepTimerMinutes: customSleepMinutes };
                      onUpdateSettings(updated);
                      StorageService.saveSettings(updated);
                      if (customSleepMinutes > 0 && onSetSleepTimer) {
                        onSetSleepTimer(customSleepMinutes);
                      } else if (customSleepMinutes === 0 && onCancelSleepTimer) {
                        onCancelSleepTimer();
                      }
                    }}
                    className="min-h-[2.5rem] px-4 py-1.5 text-xs"
                  />
                </div>
              </div>
            </SettingCard>
          </div>
        )}

        {/* Section 4: DNS & Anti-Block */}
        {activeSection === 'dns' && (
          <div className="max-w-5xl space-y-6">
            <SettingSectionHeader
              title={t('settings.dns.headerTitle')}
              subtitle={t('settings.dns.headerSubtitle')}
              icon={Wifi}
              action={
                <SettingActionButton
                  label={isBenchmarkingDns ? t('settings.dns.benchmarking') : t('settings.dns.benchmarkBtn')}
                  variant="primary"
                  icon={Zap}
                  loading={isBenchmarkingDns}
                  dataTvPrimaryFocus
                  onClick={async () => {
                    setIsBenchmarkingDns(true);
                    try {
                      const results = await DnsService.benchmarkPresets(dnsTestDomain || 'iptv-org.github.io');
                      setDnsBenchmarks(results);
                      if (results[0] && results[0].latencyMs !== null) {
                        setDnsStatusMessage(
                          t('settings.dns.benchmarkComplete', {
                            name: results[0].name,
                            ms: results[0].latencyMs,
                          })
                        );
                      }
                    } finally {
                      setIsBenchmarkingDns(false);
                    }
                  }}
                />
              }
            />

            {dnsStatusMessage && (
              <div className="p-3.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-xs sm:text-sm font-bold text-[var(--tv-accent)] flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{dnsStatusMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setDnsStatusMessage(null)}
                  className="tv-focusable text-xs text-zinc-400 hover:text-white px-2"
                >
                  {t('common.dismiss')}
                </button>
              </div>
            )}

            {/* Active DNS Overview */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <SettingStatTile
                label={t('settings.dns.statPrimary')}
                value={
                  settings.dnsEnabled === false || settings.dnsProvider === 'system'
                    ? webOsNetStatus?.dns1 || 'DHCP'
                    : settings.primaryDns || '1.1.1.1'
                }
                sublabel={`${settings.dnsProvider?.toUpperCase() || 'CLOUDFLARE'} Profile`}
                icon={Globe}
                variant="accent"
              />
              <SettingStatTile
                label={t('settings.dns.statSecondary')}
                value={
                  settings.dnsEnabled === false || settings.dnsProvider === 'system'
                    ? webOsNetStatus?.dns2 || 'Default'
                    : settings.secondaryDns || '8.8.8.8'
                }
                sublabel={t('settings.dns.statFailoverSub')}
                icon={Zap}
                variant="emerald"
              />
              <SettingStatTile
                label={t('settings.dns.statDoh')}
                value={
                  settings.dnsEnabled !== false && settings.dnsProvider !== 'system'
                    ? t('settings.dns.encrypted')
                    : t('settings.dns.bypassed')
                }
                sublabel={t('settings.dns.cachedRam', {
                  count: formatNumber(dnsCachedEntries.length),
                })}
                icon={Shield}
                variant="cyan"
              />
              <SettingStatTile
                label={t('settings.dns.statWebosNet')}
                value={webOsNetStatus?.ipAddress || LanCompanionService.getEstimatedLanIp()}
                sublabel={
                  webOsNetStatus?.connectionType
                    ? t('settings.dns.connectedType', {
                        type: webOsNetStatus.connectionType.toUpperCase(),
                      })
                    : t('common.online')
                }
                icon={Wifi}
                variant="default"
              />
            </div>

            {/* DNS Presets */}
            <SettingCard
              title={t('settings.dns.presetsTitle')}
              description={t('settings.dns.presetsDesc')}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {DNS_PRESETS.map((preset) => {
                  const isSelected = (settings.dnsProvider || 'cloudflare') === preset.id;
                  const bench = dnsBenchmarks.find((b) => b.id === preset.id);

                  const nameKey = `dnsPreset.${preset.id}.name` as TranslationKey;
                  const badgeKey = `dnsPreset.${preset.id}.badge` as TranslationKey;
                  const descKey = `dnsPreset.${preset.id}.desc` as TranslationKey;
                  const presetName = t(nameKey) !== nameKey ? t(nameKey) : preset.name;
                  const presetBadge = t(badgeKey) !== badgeKey ? t(badgeKey) : preset.badge;
                  const presetDesc = t(descKey) !== descKey ? t(descKey) : preset.description;

                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={async () => {
                        const nextPrimary = preset.id === 'custom' ? customPrimaryDns : preset.primaryDns;
                        const nextSecondary = preset.id === 'custom' ? customSecondaryDns : preset.secondaryDns;
                        const nextDoh = preset.id === 'custom' ? customDohEndpoint : preset.dohEndpoint;

                        const updated: AppSettings = {
                          ...settings,
                          dnsProvider: preset.id,
                          primaryDns: nextPrimary,
                          secondaryDns: nextSecondary,
                          dohEndpoint: nextDoh,
                          dnsEnabled: preset.id !== 'system',
                        };
                        setCustomPrimaryDns(nextPrimary);
                        setCustomSecondaryDns(nextSecondary);
                        setCustomDohEndpoint(nextDoh);
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);

                        const status = await DnsService.applyDnsEverywhere(updated);
                        setDnsStatusMessage(status.message);
                      }}
                      className={`tv-focusable text-left p-4 rounded-xl border transition-all cursor-pointer flex flex-col justify-between ${
                        isSelected
                          ? 'bg-[var(--tv-accent-subtle)] border-[var(--tv-accent)] shadow-md'
                          : 'bg-[#1b2030] border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-sm font-black text-white truncate">{presetName}</span>
                          <div className="flex items-center space-x-1.5 shrink-0">
                            {bench && bench.latencyMs !== null && (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono text-xs font-bold">
                                {bench.latencyMs} ms
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded text-xs font-bold uppercase bg-white/10 text-zinc-300">
                              {presetBadge}
                            </span>
                          </div>
                        </div>
                        <p className="text-xs text-zinc-300 leading-relaxed mb-2">{presetDesc}</p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-white/10 text-xs font-mono">
                        <span className="text-[var(--tv-accent)] font-bold truncate">
                          {t('settings.dns.primaryLabel')} {preset.primaryDns}
                        </span>
                        <span className="text-zinc-400 truncate">
                          {t('settings.dns.secondaryLabel')} {preset.secondaryDns}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </SettingCard>

            {/* Custom DNS Inputs */}
            <SettingCard
              title={t('settings.dns.customTitle')}
              description={t('settings.dns.customDesc')}
              headerAction={
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    {
                      label: '1.1.1.1 + 1.0.0.1',
                      p: '1.1.1.1',
                      s: '1.0.0.1',
                      doh: 'https://1.1.1.1/dns-query',
                      id: 'cloudflare' as const,
                    },
                    {
                      label: '8.8.8.8 + 4.4.4.4',
                      p: '8.8.8.8',
                      s: '4.4.4.4',
                      doh: 'https://8.8.8.8/resolve',
                      id: 'google' as const,
                    },
                    {
                      label: '9.9.9.9 + 1.1.1.1',
                      p: '9.9.9.9',
                      s: '1.1.1.1',
                      doh: 'https://9.9.9.9:5053/dns-query',
                      id: 'quad9' as const,
                    },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={async () => {
                        setCustomPrimaryDns(chip.p);
                        setCustomSecondaryDns(chip.s);
                        setCustomDohEndpoint(chip.doh);
                        const updated: AppSettings = {
                          ...settings,
                          dnsProvider: chip.id,
                          primaryDns: chip.p,
                          secondaryDns: chip.s,
                          dohEndpoint: chip.doh,
                          dnsEnabled: true,
                        };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                        const status = await DnsService.applyDnsEverywhere(updated);
                        setDnsStatusMessage(status.message);
                      }}
                      className="tv-focusable px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-mono font-bold text-[var(--tv-accent)]"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              }
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <SettingInput
                    label={t('settings.dns.customPrimaryInput')}
                    placeholder="1.1.1.1"
                    value={customPrimaryDns}
                    onChange={(e) => setCustomPrimaryDns(e.target.value)}
                    className="font-mono"
                  />
                  <SettingInput
                    label={t('settings.dns.customSecondaryInput')}
                    placeholder="8.8.8.8"
                    value={customSecondaryDns}
                    onChange={(e) => setCustomSecondaryDns(e.target.value)}
                    className="font-mono"
                  />
                  <SettingInput
                    label={t('settings.dns.customDohInput')}
                    placeholder="https://1.1.1.1/dns-query"
                    value={customDohEndpoint}
                    onChange={(e) => setCustomDohEndpoint(e.target.value)}
                    className="font-mono"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
                  <SettingActionButton
                    label={t('settings.dns.openTvNetBtn')}
                    variant="secondary"
                    icon={Globe}
                    onClick={() => {
                      const launched = DnsService.openWebOsNetworkSettings();
                      if (!launched) {
                        setDnsStatusMessage(t('settings.dns.webosNetAvailable'));
                      }
                    }}
                  />

                  <SettingActionButton
                    label={t('settings.dns.applyCustomBtn')}
                    variant="primary"
                    icon={Check}
                    onClick={async () => {
                      const updated: AppSettings = {
                        ...settings,
                        dnsProvider: 'custom',
                        primaryDns: customPrimaryDns.trim() || '1.1.1.1',
                        secondaryDns: customSecondaryDns.trim() || '8.8.8.8',
                        dohEndpoint: customDohEndpoint.trim(),
                        dnsEnabled: true,
                      };
                      onUpdateSettings(updated);
                      StorageService.saveSettings(updated);
                      const status = await DnsService.applyDnsEverywhere(updated);
                      setDnsStatusMessage(status.message);
                    }}
                  />
                </div>
              </div>
            </SettingCard>

            {/* DNS Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <SettingToggle
                title={t('settings.dns.toggleOverrideLabel')}
                description={t('settings.dns.toggleOverrideDesc')}
                checked={settings.dnsEnabled !== false}
                onChange={(checked) => {
                  const updated: AppSettings = { ...settings, dnsEnabled: checked };
                  onUpdateSettings(updated);
                  StorageService.saveSettings(updated);
                  DnsService.configure(updated);
                }}
              />
              <SettingToggle
                title={t('settings.dns.toggleDohLabel')}
                description={t('settings.dns.toggleDohDesc')}
                checked={settings.dnsOverHttps !== false}
                onChange={(checked) => {
                  const updated: AppSettings = { ...settings, dnsOverHttps: checked };
                  onUpdateSettings(updated);
                  StorageService.saveSettings(updated);
                  DnsService.configure(updated);
                }}
              />
              <SettingToggle
                title={t('settings.dns.toggleProxyLabel')}
                description={t('settings.dns.toggleProxyDesc')}
                checked={!!settings.dnsStreamProxy}
                onChange={(checked) => {
                  const updated: AppSettings = { ...settings, dnsStreamProxy: checked };
                  onUpdateSettings(updated);
                  StorageService.saveSettings(updated);
                  DnsService.configure(updated);
                }}
              />
            </div>

            {/* Anti-Block Modes & Mirror Rules */}
            <SettingCard
              title={t('settings.dns.antiBlockTitle')}
              description={t('settings.dns.antiBlockDesc')}
              icon={Shield}
              headerAction={
                <SettingActionButton
                  label={
                    showWorkerScriptModal
                      ? t('settings.dns.hideRelayScript')
                      : t('settings.dns.showRelayScript')
                  }
                  variant="secondary"
                  onClick={() => setShowWorkerScriptModal((prev) => !prev)}
                  className="min-h-[2.5rem] px-3 py-1 text-xs"
                />
              }
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    {
                      id: 'smart' as const,
                      title: t('settings.dns.modeSmartTitle'),
                      badge: t('settings.dns.modeSmartBadge'),
                      desc: t('settings.dns.modeSmartDesc'),
                    },
                    {
                      id: 'local_proxy' as const,
                      title: t('settings.dns.modeProxyTitle'),
                      badge: t('settings.dns.modeProxyBadge'),
                      desc: t('settings.dns.modeProxyDesc'),
                    },
                    {
                      id: 'ip_direct' as const,
                      title: t('settings.dns.modeIpTitle'),
                      badge: t('settings.dns.modeIpBadge'),
                      desc: t('settings.dns.modeIpDesc'),
                    },
                    {
                      id: 'custom_relay' as const,
                      title: t('settings.dns.modeRelayTitle'),
                      badge: t('settings.dns.modeRelayBadge'),
                      desc: t('settings.dns.modeRelayDesc'),
                    },
                  ].map((mode) => {
                    const isSel = (settings.antiBlockMode || 'smart') === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                          const updated: AppSettings = {
                            ...settings,
                            antiBlockMode: mode.id,
                            dnsStreamProxy: mode.id === 'local_proxy',
                          };
                          onUpdateSettings(updated);
                          StorageService.saveSettings(updated);
                          DnsService.configure(updated);
                          setDnsStatusMessage(
                            t('settings.dns.antiBlockSet', { title: mode.title })
                          );
                        }}
                        className={`tv-focusable text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                          isSel
                            ? 'bg-[var(--tv-accent-subtle)] border-[var(--tv-accent)] shadow-md'
                            : 'bg-[#1b2030] border-white/10 hover:bg-white/10'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-base font-bold text-white truncate">{mode.title}</span>
                          <span className="text-xs font-black uppercase px-2 py-0.5 rounded bg-white/10 text-zinc-200 shrink-0">
                            {mode.badge}
                          </span>
                        </div>
                        <p className="text-sm text-zinc-300 font-medium leading-relaxed">{mode.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {/* User-Agent Spoofing */}
                <div className="pt-2 border-t border-white/10">
                  <span className="text-xs font-bold text-zinc-300 block mb-2">
                    {t('settings.dns.uaLabel')}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'tivimate' as const, label: 'TiviMate 4.7' },
                      { id: 'vlc' as const, label: 'VLC / LibVLC' },
                      { id: 'smarters' as const, label: 'IPTV Smarters' },
                      { id: 'mag254' as const, label: 'MAG254 STB' },
                      { id: 'default' as const, label: t('settings.dns.uaWebosDefault') },
                    ].map((ua) => {
                      const isSel = (settings.streamUserAgent || 'tivimate') === ua.id;
                      return (
                        <button
                          key={ua.id}
                          type="button"
                          onClick={() => {
                            const updated: AppSettings = { ...settings, streamUserAgent: ua.id };
                            onUpdateSettings(updated);
                            StorageService.saveSettings(updated);
                            DnsService.configure(updated);
                          }}
                          className={`tv-focusable px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                            isSel
                              ? 'bg-[var(--tv-accent)] text-black border-white'
                              : 'bg-[#1b2030] text-zinc-300 border-white/10 hover:bg-white/15'
                          }`}
                        >
                          {ua.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Domain Replacement & Custom Relay */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-white/10">
                  <SettingInput
                    label={t('settings.dns.blockedHostLabel')}
                    placeholder="blocked.provider.com"
                    value={domainFromInput}
                    onChange={(e) => setDomainFromInput(e.target.value)}
                    className="font-mono text-xs"
                  />
                  <SettingInput
                    label={t('settings.dns.mirrorHostLabel')}
                    placeholder="mirror.provider.net or IP"
                    value={domainToInput}
                    onChange={(e) => setDomainToInput(e.target.value)}
                    className="font-mono text-xs"
                  />
                  <SettingInput
                    label={t('settings.dns.relayUrlLabel')}
                    placeholder="https://worker.dev/?url="
                    value={relayUrlInput}
                    onChange={(e) => setRelayUrlInput(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>

                <div className="flex justify-end pt-1">
                  <SettingActionButton
                    label={t('settings.dns.saveMirrorBtn')}
                    variant="primary"
                    icon={Check}
                    onClick={() => {
                      const updated: AppSettings = {
                        ...settings,
                        domainReplaceFrom: domainFromInput.trim(),
                        domainReplaceTo: domainToInput.trim(),
                        customRelayUrl: relayUrlInput.trim(),
                        antiBlockMode: relayUrlInput.trim() ? 'custom_relay' : settings.antiBlockMode || 'smart',
                      };
                      onUpdateSettings(updated);
                      StorageService.saveSettings(updated);
                      DnsService.configure(updated);
                      setDnsStatusMessage(t('settings.dns.mirrorSaved'));
                    }}
                  />
                </div>

                {/* Cloudflare Worker Script Drawer */}
                {showWorkerScriptModal && (
                  <div className="p-4 rounded-xl bg-black/90 border border-[var(--tv-accent)] space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[var(--tv-accent)]">
                        {t('settings.dns.workerTitle')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(DnsService.getCloudflareWorkerRelayScript());
                          setCopiedWorkerScript(true);
                          setTimeout(() => setCopiedWorkerScript(false), 2000);
                        }}
                        className="tv-focusable px-3 py-1 rounded bg-[var(--tv-accent)] text-black font-bold text-xs"
                      >
                        {copiedWorkerScript ? t('settings.dns.copied') : t('settings.dns.copyScript')}
                      </button>
                    </div>
                    <pre className="p-3 rounded-lg bg-black/80 border border-white/10 text-xs font-mono text-emerald-300 overflow-x-auto max-h-48 select-all">
                      {DnsService.getCloudflareWorkerRelayScript()}
                    </pre>
                  </div>
                )}
              </div>
            </SettingCard>
          </div>
        )}

        {/* Section 5: Mobile QR Setup */}
        {activeSection === 'lan' && (
          <div className="max-w-2xl space-y-6">
            <SettingSectionHeader
              title={t('settings.lan.headerTitle')}
              subtitle={t('settings.lan.headerSubtitle')}
              icon={QrCode}
            />

            {pendingMobileCreds && (
              <div className="p-4 rounded-2xl bg-emerald-950/80 border border-emerald-500 shadow-xl flex items-center justify-between animate-pulse">
                <div>
                  <div className="text-sm font-bold text-emerald-300">
                    {t('settings.sources.pendingMobileCreds')}
                  </div>
                  <div className="text-xs text-zinc-300">
                    {t('settings.sources.typeLabel')}{' '}
                    <span className="font-mono text-white font-bold">{pendingMobileCreds.type}</span>
                    {pendingMobileCreds.name && ` (${pendingMobileCreds.name})`}
                  </div>
                </div>
                <SettingActionButton
                  label={t('settings.sources.importToTv')}
                  variant="primary"
                  dataTvPrimaryFocus
                  onClick={handleApplyPendingCredentials}
                />
              </div>
            )}

            <SettingCard className="flex flex-col md:flex-row items-center gap-6 p-6">
              {qrDataUrl && (
                <div className="p-2.5 bg-white rounded-xl shadow-xl shrink-0">
                  <img
                    src={qrDataUrl}
                    alt={t('settings.sources.qrAlt')}
                    className="w-44 h-44"
                  />
                </div>
              )}

              <div className="space-y-3 flex-1 min-w-0">
                <h4 className="text-lg font-black text-white">{t('settings.lan.scanHeading')}</h4>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  {t('settings.lan.scanDesc')}
                </p>
                <div className="p-2.5 rounded-lg bg-[#0b0d14] border border-white/15 font-mono text-[var(--tv-accent)] text-xs select-all">
                  {companionUrl}
                </div>
                <div className="flex items-center space-x-2 text-xs text-emerald-400">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>
                    {t('settings.lan.serverActivePort', { port: settings.lanPort || 8080 })}
                  </span>
                </div>
              </div>
            </SettingCard>
          </div>
        )}

        {/* Section 6: Parental Controls */}
        {activeSection === 'parental' && (
          <div className="max-w-5xl space-y-6">
            <SettingSectionHeader
              title={t('settings.parental.headerTitle')}
              subtitle={t('settings.parental.headerSubtitle')}
              icon={Shield}
              badge={settings.parentalControlActive ? t('common.active') : t('common.disabled')}
              badgeVariant={settings.parentalControlActive ? 'danger' : 'neutral'}
            />

            {parentalNotice && (
              <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs font-semibold text-emerald-300 flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span>{parentalNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setParentalNotice(null)}
                  className="tv-focusable text-zinc-400 hover:text-white"
                >
                  &times;
                </button>
              </div>
            )}

            {/* Master Toggle & PIN */}
            <SettingCard title={t('settings.parental.securityCardTitle')}>
              <div className="space-y-4">
                <SettingToggle
                  title={t('settings.parental.masterLabel')}
                  description={t('settings.parental.masterDesc')}
                  checked={!!settings.parentalControlActive}
                  dataTvPrimaryFocus
                  onChange={(checked) => {
                    const updated = { ...settings, parentalControlActive: checked };
                    onUpdateSettings(updated);
                    StorageService.saveSettings(updated);
                    setParentalNotice(
                      checked
                        ? t('settings.parental.activatedNotice')
                        : t('settings.parental.disabledNotice')
                    );
                  }}
                  icon={Shield}
                />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#1b2030] border border-white/10">
                  <div>
                    <span className="text-sm font-bold text-white block">
                      {t('settings.parental.pinLabel')}
                    </span>
                    <span className="text-xs text-zinc-400">
                      {t('settings.parental.pinDesc')}
                    </span>
                  </div>

                  <div className="flex items-center space-x-2">
                    <div className="relative">
                      <input
                        type={showPin ? 'text' : 'password'}
                        maxLength={4}
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value.replace(/[^0-9]/g, ''))}
                        className="tv-focusable bg-[#0b0d14] border border-white/20 rounded-lg pl-3 pr-8 py-1.5 text-center font-mono tracking-widest text-sm text-[var(--tv-accent)] w-24"
                        placeholder="0000"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPin(!showPin)}
                        className="tv-focusable absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                      >
                        {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>

                    <SettingActionButton
                      label={t('settings.parental.savePinBtn')}
                      variant="primary"
                      disabled={pinInput.length !== 4}
                      onClick={() => {
                        if (pinInput.length === 4) {
                          const updated = { ...settings, parentalPin: pinInput };
                          onUpdateSettings(updated);
                          StorageService.saveSettings(updated);
                          setParentalNotice(
                            t('settings.parental.pinSavedNotice', { pin: pinInput })
                          );
                        }
                      }}
                      className="min-h-[2.5rem] px-3.5 py-1 text-xs"
                    />
                  </div>
                </div>

                <SettingToggle
                  title={t('settings.parental.hideLockedLabel')}
                  description={t('settings.parental.hideLockedDesc')}
                  checked={!!settings.hideLockedContent}
                  onChange={(checked) => {
                    const updated = { ...settings, hideLockedContent: checked };
                    onUpdateSettings(updated);
                    StorageService.saveSettings(updated);
                  }}
                />
              </div>
            </SettingCard>

            {/* Locked Categories */}
            <SettingCard
              title={t('settings.parental.lockedGroupsTitle')}
              description={t('settings.parental.lockedGroupsDesc')}
              badge={t('settings.parental.lockedBadge', {
                count: formatNumber((settings.lockedCategories || []).length),
              })}
              headerAction={
                <div className="flex items-center space-x-2">
                  <SettingActionButton
                    label={t('settings.parental.lock18Btn')}
                    variant="danger"
                    onClick={() => {
                      const adultDefaults = ['Adult', 'XXX', '18+', 'For Adults'];
                      const current = settings.lockedCategories || [];
                      const merged = Array.from(new Set([...current, ...adultDefaults]));
                      const updated = { ...settings, lockedCategories: merged };
                      onUpdateSettings(updated);
                      StorageService.saveSettings(updated);
                    }}
                    className="min-h-[2.25rem] px-3 py-1 text-xs"
                  />
                  <SettingActionButton
                    label={t('settings.parental.unlockAllBtn')}
                    variant="secondary"
                    onClick={() => {
                      const updated = { ...settings, lockedCategories: [] };
                      onUpdateSettings(updated);
                      StorageService.saveSettings(updated);
                    }}
                    className="min-h-[2.25rem] px-3 py-1 text-xs"
                  />
                </div>
              }
            >
              <div className="space-y-3">
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    placeholder={t('settings.parental.groupPlaceholder')}
                    value={customCategoryInput}
                    onChange={(e) => setCustomCategoryInput(e.target.value)}
                    className="tv-focusable flex-1 bg-[#0b0d14] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white"
                  />
                  <SettingActionButton
                    label={t('settings.parental.lockBtn')}
                    variant="secondary"
                    icon={Plus}
                    disabled={!customCategoryInput.trim()}
                    onClick={() => {
                      if (!customCategoryInput.trim()) return;
                      const val = customCategoryInput.trim();
                      const current = settings.lockedCategories || [];
                      if (!current.includes(val)) {
                        const updated = { ...settings, lockedCategories: [...current, val] };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                      }
                      setCustomCategoryInput('');
                    }}
                    className="min-h-[2.25rem] px-3 py-1 text-xs"
                  />
                </div>

                <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto pr-1">
                  {Array.from(
                    new Set([
                      'Adult',
                      'XXX',
                      '18+',
                      'For Adults',
                      ...channels.map((c) => c.group || 'General'),
                      ...(settings.lockedCategories || []),
                    ])
                  )
                    .filter((g) => g && g !== 'ALL' && g !== 'FAVORITES' && g !== 'RECENTS')
                    .sort()
                    .map((category) => {
                      const isLocked = (settings.lockedCategories || []).some(
                        (l) => l.toLowerCase() === category.toLowerCase()
                      );
                      return (
                        <button
                          key={category}
                          type="button"
                          onClick={() => {
                            const current = settings.lockedCategories || [];
                            const updatedList = isLocked
                              ? current.filter((l) => l.toLowerCase() !== category.toLowerCase())
                              : [...current, category];
                            const updated = { ...settings, lockedCategories: updatedList };
                            onUpdateSettings(updated);
                            StorageService.saveSettings(updated);
                          }}
                          className={`tv-focusable px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1.5 border transition-all cursor-pointer ${
                            isLocked
                              ? 'bg-red-500/20 text-red-300 border-red-500/40'
                              : 'bg-[#1b2030] text-zinc-300 border-white/10 hover:bg-white/15'
                          }`}
                        >
                          {isLocked ? (
                            <Lock className="w-3.5 h-3.5 text-red-400" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5 text-zinc-400" />
                          )}
                          <span className="truncate">{category}</span>
                        </button>
                      );
                    })}
                </div>
              </div>
            </SettingCard>

            {/* Locked VOD Genres */}
            <SettingCard
              title={t('settings.parental.lockedVodTitle')}
              description={t('settings.parental.lockedVodDesc')}
              badge={t('settings.parental.restrictedBadge', {
                count: formatNumber((settings.lockedVodGenres || []).length),
              })}
              headerAction={
                <div className="flex items-center space-x-2">
                  <SettingActionButton
                    label={t('settings.parental.lockAdultBtn')}
                    variant="danger"
                    onClick={() => {
                      const adultDefaults = ['Adult', '18+', 'Erotic'];
                      const current = settings.lockedVodGenres || [];
                      const merged = Array.from(new Set([...current, ...adultDefaults]));
                      const updated = { ...settings, lockedVodGenres: merged };
                      onUpdateSettings(updated);
                      StorageService.saveSettings(updated);
                    }}
                    className="min-h-[2.25rem] px-3 py-1 text-xs"
                  />
                  <SettingActionButton
                    label={t('settings.parental.unlockAllBtn')}
                    variant="secondary"
                    onClick={() => {
                      const updated = { ...settings, lockedVodGenres: [] };
                      onUpdateSettings(updated);
                      StorageService.saveSettings(updated);
                    }}
                    className="min-h-[2.25rem] px-3 py-1 text-xs"
                  />
                </div>
              }
            >
              <div className="space-y-3">
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    placeholder={t('settings.parental.genrePlaceholder')}
                    value={customVodGenreInput}
                    onChange={(e) => setCustomVodGenreInput(e.target.value)}
                    className="tv-focusable flex-1 bg-[#0b0d14] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white"
                  />
                  <SettingActionButton
                    label={t('settings.parental.lockBtn')}
                    variant="secondary"
                    icon={Plus}
                    disabled={!customVodGenreInput.trim()}
                    onClick={() => {
                      if (!customVodGenreInput.trim()) return;
                      const val = customVodGenreInput.trim();
                      const current = settings.lockedVodGenres || [];
                      if (!current.includes(val)) {
                        const updated = { ...settings, lockedVodGenres: [...current, val] };
                        onUpdateSettings(updated);
                        StorageService.saveSettings(updated);
                      }
                      setCustomVodGenreInput('');
                    }}
                    className="min-h-[2.25rem] px-3 py-1 text-xs"
                  />
                </div>

                <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto pr-1">
                  {Array.from(
                    new Set([
                      'Adult',
                      '18+',
                      'Erotic',
                      'Horror',
                      'Thriller',
                      'Crime',
                      'Action',
                      'Drama',
                      'Sci-Fi',
                      ...(settings.lockedVodGenres || []),
                    ])
                  )
                    .sort()
                    .map((genre) => {
                      const isLocked = (settings.lockedVodGenres || []).some(
                        (l) => l.toLowerCase() === genre.toLowerCase()
                      );
                      return (
                        <button
                          key={genre}
                          type="button"
                          onClick={() => {
                            const current = settings.lockedVodGenres || [];
                            const updatedList = isLocked
                              ? current.filter((l) => l.toLowerCase() !== genre.toLowerCase())
                              : [...current, genre];
                            const updated = { ...settings, lockedVodGenres: updatedList };
                            onUpdateSettings(updated);
                            StorageService.saveSettings(updated);
                          }}
                          className={`tv-focusable px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1.5 border transition-all cursor-pointer ${
                            isLocked
                              ? 'bg-red-500/20 text-red-300 border-red-500/40'
                              : 'bg-[#1b2030] text-zinc-300 border-white/10 hover:bg-white/15'
                          }`}
                        >
                          {isLocked ? (
                            <Lock className="w-3.5 h-3.5 text-red-400" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5 text-zinc-400" />
                          )}
                          <span className="truncate">{genre}</span>
                        </button>
                      );
                    })}
                </div>
              </div>
            </SettingCard>
          </div>
        )}

        {/* Section 7: Storage & Cache */}
        {activeSection === 'database' && (
          <div className="max-w-5xl space-y-6">
            <SettingSectionHeader
              title={t('settings.database.headerTitle')}
              subtitle={t('settings.database.headerSubtitle')}
              icon={HardDrive}
            />

            {/* Storage Metric Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <SettingStatTile
                label={t('settings.database.liveChannels')}
                value={
                  dbStats ? formatNumber(dbStats.channelsCount) : formatNumber(channels.length)
                }
                sublabel={t('settings.database.indexedSub')}
                icon={Tv}
                variant="accent"
              />
              <SettingStatTile
                label={t('settings.database.vodMovies')}
                value={dbStats ? formatNumber(dbStats.moviesCount) : '8'}
                sublabel={t('settings.database.readySub')}
                icon={Film}
                variant="cyan"
              />
              <SettingStatTile
                label={t('settings.database.tvSeries')}
                value={dbStats ? formatNumber(dbStats.seriesCount) : '3'}
                sublabel={t('settings.database.seasonsSub')}
                icon={Clapperboard}
                variant="purple"
              />
            </div>

            {/* webOS Cache Manager */}
            <SettingCard
              title={t('settings.database.managerTitle')}
              description={t('settings.database.managerDesc')}
              icon={Activity}
              headerAction={
                <SettingActionButton
                  label={
                    isCleaningCache
                      ? t('settings.database.optimizing')
                      : t('settings.database.cleanCacheBtn')
                  }
                  variant="primary"
                  icon={RefreshCw}
                  loading={isCleaningCache}
                  dataTvPrimaryFocus
                  onClick={async () => {
                    setIsCleaningCache(true);
                    setCacheCleanNotice(null);
                    try {
                      const res = await CacheManagerService.runMaintenance(programs, onUpdatePrograms);
                      setCacheCleanNotice(
                        t('settings.database.purgeNotice', {
                          epg: formatNumber(res.epgPruned),
                          images: formatNumber(res.imagesPruned),
                          bytes: CacheManagerService.formatBytes(res.bytesFreed),
                          ms: formatNumber(res.executionTimeMs),
                        })
                      );
                      const stats = await IndexedDbService.getStats();
                      setDbStats(stats);
                    } catch (err: any) {
                      setCacheCleanNotice(
                        t('settings.database.purgeError', { error: err.message || 'Failed' })
                      );
                    } finally {
                      setIsCleaningCache(false);
                    }
                  }}
                  className="min-h-[2.5rem] px-3.5 py-1 text-xs"
                />
              }
            >
              <div className="space-y-4">
                {cacheCleanNotice && (
                  <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs flex items-center space-x-2">
                    <Check className="w-4 h-4 shrink-0 text-emerald-400" />
                    <span>{cacheCleanNotice}</span>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <SettingStatTile
                    label={t('settings.database.totalPruned')}
                    value={formatNumber(cacheMetrics.itemsPrunedCount)}
                  />
                  <SettingStatTile
                    label={t('settings.database.expiredEpg')}
                    value={formatNumber(cacheMetrics.epgPrunedCount)}
                    variant="emerald"
                  />
                  <SettingStatTile
                    label={t('settings.database.imagesFlushed')}
                    value={formatNumber(cacheMetrics.imagesPrunedCount)}
                    variant="cyan"
                  />
                  <SettingStatTile
                    label={t('settings.database.estRamFreed')}
                    value={CacheManagerService.formatBytes(cacheMetrics.freedBytesEstimate)}
                    variant="purple"
                  />
                </div>

                <div className="space-y-3 pt-2 border-t border-white/10">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-white block">
                        {t('settings.database.intervalTitle')}
                      </span>
                      <span className="text-xs text-zinc-400">
                        {t('settings.database.intervalDesc')}
                      </span>
                    </div>

                    <div className="flex items-center space-x-1.5 bg-[#1b2030] p-1 rounded-xl border border-white/10">
                      {[
                        { min: 60, label: '1h' },
                        { min: 180, label: '3h' },
                        { min: 360, label: '6h' },
                        { min: 720, label: '12h' },
                        { min: 1440, label: t('settings.database.intervalDaily') },
                      ].map((opt) => {
                        const isSel =
                          cacheSettings.autoCleanEnabled && cacheSettings.intervalMinutes === opt.min;
                        return (
                          <button
                            key={opt.min}
                            type="button"
                            onClick={() => {
                              const updated = {
                                ...cacheSettings,
                                autoCleanEnabled: true,
                                intervalMinutes: opt.min,
                              };
                              setCacheSettings(updated);
                              CacheManagerService.saveSettings(updated);
                            }}
                            className={`tv-focusable px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                              isSel ? 'bg-[var(--tv-accent)] text-black' : 'text-zinc-300 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <SettingToggle
                      title={t('settings.database.flushBootLabel')}
                      description={t('settings.database.flushBootDesc')}
                      checked={!!cacheSettings.clearTempImagesOnBoot}
                      onChange={(checked) => {
                        const updated = { ...cacheSettings, clearTempImagesOnBoot: checked };
                        setCacheSettings(updated);
                        CacheManagerService.saveSettings(updated);
                      }}
                    />
                    <SettingToggle
                      title={t('settings.database.heapCompactLabel')}
                      description={t('settings.database.heapCompactDesc')}
                      checked={!!cacheSettings.aggressiveMemoryCompaction}
                      onChange={(checked) => {
                        const updated = { ...cacheSettings, aggressiveMemoryCompaction: checked };
                        setCacheSettings(updated);
                        CacheManagerService.saveSettings(updated);
                      }}
                    />
                  </div>
                </div>
              </div>
            </SettingCard>

            {/* Database Actions */}
            <SettingCard title={t('settings.database.toolsTitle')}>
              <div className="flex items-center space-x-3">
                <SettingActionButton
                  label={t('settings.database.clearAllBtn')}
                  variant="danger"
                  icon={Trash2}
                  onClick={async () => {
                    if (confirm(t('settings.database.confirmClear'))) {
                      await IndexedDbService.clearAll();
                      if (onClearDatabase) onClearDatabase();
                      const stats = await IndexedDbService.getStats();
                      setDbStats(stats);
                    }
                  }}
                />

                <SettingActionButton
                  label={t('settings.database.refreshStatsBtn')}
                  variant="secondary"
                  icon={RefreshCw}
                  onClick={async () => {
                    const stats = await IndexedDbService.getStats();
                    setDbStats(stats);
                  }}
                />
              </div>
            </SettingCard>
          </div>
        )}

        {/* Section 8: System Info & Diagnostics */}
        {activeSection === 'about' && (
          <div className="max-w-3xl space-y-6">
            <SettingSectionHeader
              title={t('settings.about.headerTitle')}
              subtitle={t('settings.about.headerSubtitle')}
              icon={Info}
            />

            {/* Brand Header */}
            <div className="flex items-center space-x-4 p-5 rounded-2xl bg-[#131722] border border-white/10">
              <div className="w-14 h-14 rounded-xl overflow-hidden shadow-xl shrink-0 border border-white/20 bg-[#121212]">
                <img
                  src="./assets/largeIcon.png"
                  alt="App Logo"
                  className="w-full h-full object-cover"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = './assets/icon.png';
                  }}
                />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center space-x-2.5">
                  <h3 className="text-xl font-black text-white tracking-wide truncate">
                    {t('common.appFullName')}
                  </h3>
                  <span className="px-2 py-0.5 text-xs font-black rounded bg-[var(--tv-accent-subtle)] text-[var(--tv-accent)] border border-[var(--tv-accent-border)] uppercase shrink-0">
                    {t('common.proBadge')}
                  </span>
                </div>
                <p className="text-xs text-zinc-300 mt-0.5 truncate">
                  {t('settings.about.officialPackage')}
                </p>
                <span className="text-xs font-mono text-zinc-400 mt-0.5 block">
                  v1.0.0 • com.theiptvplayerpro.app
                </span>
              </div>
            </div>

            {/* Diagnostics Grid */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <SettingStatTile
                label={t('settings.about.targetPlatform')}
                value={t('settings.about.targetPlatformVal')}
                sublabel={t('settings.about.targetPlatformSub')}
              />
              <SettingStatTile
                label={t('settings.about.chromiumBaseline')}
                value={t('settings.about.chromiumBaselineVal')}
                sublabel={t('settings.about.chromiumBaselineSub')}
              />
              <SettingStatTile
                label={t('settings.about.videoDecoder')}
                value={t('settings.about.videoDecoderVal')}
                sublabel={t('settings.about.videoDecoderSub')}
              />
              <SettingStatTile
                label={t('settings.about.hdrPassthrough')}
                value={t('settings.about.hdrPassthroughVal')}
                sublabel={t('settings.about.hdrPassthroughSub')}
              />
              <SettingStatTile
                label={t('settings.about.audioEngine')}
                value={t('settings.about.audioEngineVal')}
                sublabel={t('settings.about.audioEngineSub')}
              />
              <SettingStatTile
                label={t('settings.about.privacy')}
                value={t('settings.about.privacyVal')}
                sublabel={t('settings.about.privacySub')}
                variant="emerald"
              />
            </div>

            <div className="p-4 rounded-xl bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] text-xs text-[var(--tv-accent)] leading-relaxed">
              {t('settings.about.footerPackageNotice')}
            </div>
          </div>
        )}
      </div>

      {/* Real-Time Non-Blocking Streaming Parse Progress Modal (active when navigating away from sources) */}
      {parseProgress && activeSection !== 'sources' && (
        <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-6 animate-fadeIn">
          <div className="bg-[#131722] border border-[var(--tv-accent)] rounded-3xl max-w-lg w-full p-7 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent)] flex items-center justify-center">
                  <RefreshCw className="w-5 h-5 text-[var(--tv-accent)] animate-spin" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-white">{t('settings.parser.heading')}</h3>
                  <p className="text-xs text-zinc-400">{t('settings.parser.subtitle')}</p>
                </div>
              </div>
              <span className="font-mono text-xl font-black text-[var(--tv-accent)]">
                {parseProgress.percent}%
              </span>
            </div>

            {/* Progress Bar */}
            <div className="h-3 w-full bg-black/60 rounded-full overflow-hidden p-0.5 border border-white/10">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${parseProgress.percent}%`,
                  background: 'var(--tv-accent-gradient, var(--tv-accent))',
                  boxShadow: '0 0 12px var(--tv-accent-glow)',
                }}
              />
            </div>

            {/* Live Statistics */}
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <SettingStatTile
                label={t('settings.parser.channels')}
                value={formatNumber(parseProgress.channelsCount)}
              />
              <SettingStatTile
                label={t('settings.parser.movies')}
                value={formatNumber(parseProgress.moviesCount)}
                variant="cyan"
              />
              <SettingStatTile
                label={t('settings.parser.tvSeries')}
                value={formatNumber(parseProgress.seriesCount)}
                variant="purple"
              />
            </div>

            <div className="flex items-center justify-between text-xs text-zinc-300 pt-2 border-t border-white/10">
              <span>
                {t('settings.parser.processedItems', {
                  count: formatNumber(parseProgress.totalItems),
                })}
              </span>
              <SettingActionButton
                label={t('settings.parser.cancelImport')}
                variant="danger"
                onClick={() => {
                  if (abortControllerRef.current) {
                    abortControllerRef.current.abort();
                  }
                }}
                className="min-h-[2.25rem] px-3 py-1 text-xs"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
