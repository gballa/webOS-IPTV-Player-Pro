import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Play, X, Sparkles, Loader2 } from 'lucide-react';
import { PlaylistSource, VodItem } from '../../types/iptv';
import { XtreamService } from '../../services/XtreamService';
import { ImdbService, ImdbMetadata } from '../../services/ImdbService';
import { globalRemote, RemoteEvent } from '../../services/RemoteController';
import {
  TvMoviesIcon,
  TvSeriesIcon,
  TvFavoritesIcon,
} from '../Common/TvAppIcons';
import { useTranslation } from '../../i18n';

export interface VodDetailModalProps {
  item: VodItem;
  playlists?: PlaylistSource[];
  inWatchlist: boolean;
  cachedImdb?: ImdbMetadata;
  onSaveImdb: (itemId: string, meta: ImdbMetadata) => void;
  onUpdateVodItem?: (updated: VodItem) => void;
  onToggleWatchlist: (itemId: string) => void;
  onPlay: (item: VodItem, episodeStreamUrl?: string) => void;
  onClose: () => void;
}

function formatDurationSeconds(sec?: number): string | null {
  if (!sec || sec <= 0 || !Number.isFinite(sec)) return null;
  const totalMin = Math.max(1, Math.round(sec / 60));
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function resolveRawXtreamId(item: VodItem): string | null {
  if (item.type === 'series' && item.xtreamSeriesId) return String(item.xtreamSeriesId);
  if (item.type === 'movie' && item.xtreamVodId) return String(item.xtreamVodId);
  const match = item.id.match(/xtream-(?:vod|series)-(\d+)/i);
  return match ? match[1] : null;
}

/**
 * Unified 10-Foot Cinema Showcase Modal for both Movies and TV Series.
 * - Zero backdrop-blur for 60fps rendering on LG webOS 4.0+ (Chromium 53+)
 * - Non-clipping flex header bar (`[Type · Group]` <-> `[BACK ✕]`)
 * - 2:3 vertical poster card + atmospheric directional scrim + unified CTA bar
 * - On-demand Xtream `get_vod_info` / `get_series_info` hydration with calm inline shimmer
 */
export const VodDetailModal: React.FC<VodDetailModalProps> = ({
  item,
  playlists = [],
  inWatchlist,
  cachedImdb,
  onSaveImdb,
  onUpdateVodItem,
  onToggleWatchlist,
  onPlay,
  onClose,
}) => {
  const { t } = useTranslation();
  const [hydratedItem, setHydratedItem] = useState<VodItem>(item);
  const [loadingProvider, setLoadingProvider] = useState(false);
  const [loadingImdb, setLoadingImdb] = useState(false);
  const [posterLoaded, setPosterLoaded] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const primaryActionRef = useRef<HTMLButtonElement>(null);
  const posterImgRef = useRef<HTMLImageElement>(null);
  const attemptedHydrateIdsRef = useRef<Set<string>>(new Set());
  const latestItemRef = useRef<VodItem>(item);
  latestItemRef.current = hydratedItem;

  useEffect(() => {
    setHydratedItem(item);
  }, [item]);

  const posterUrl = hydratedItem.poster || cachedImdb?.poster;
  const backdropUrl =
    hydratedItem.backdrop || cachedImdb?.backdrop || hydratedItem.poster || cachedImdb?.poster;

  // Reset poster load state ONLY when posterUrl itself changes (prevents disappearing poster on metadata merge)
  useEffect(() => {
    setPosterFailed(false);
    if (!posterUrl) {
      setPosterLoaded(false);
      return;
    }
    const imgEl = posterImgRef.current;
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      setPosterLoaded(true);
    } else {
      setPosterLoaded(false);
    }
  }, [posterUrl]);

  useEffect(() => {
    setBackdropFailed(false);
  }, [backdropUrl]);

  const effectiveSeasons = hydratedItem.seasons || [];
  const [selectedSeason, setSelectedSeason] = useState<number>(
    () => effectiveSeasons[0]?.seasonNumber ?? 1
  );

  useEffect(() => {
    if (
      effectiveSeasons.length > 0 &&
      !effectiveSeasons.some((s) => s.seasonNumber === selectedSeason)
    ) {
      setSelectedSeason(effectiveSeasons[0].seasonNumber);
    }
  }, [effectiveSeasons, selectedSeason]);

  // Deterministic initial focus onto Primary Play CTA on open
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (primaryActionRef.current) {
        primaryActionRef.current.focus({ preventScroll: true });
        globalRemote.applyVisualFocus(primaryActionRef.current);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [item.id]);

  // Trap BACK & background global shortcuts inside modal so keys never leak to underlying views
  const modalActionRef = useRef({ onClose, onToggleWatchlist, itemId: hydratedItem.id });
  modalActionRef.current = { onClose, onToggleWatchlist, itemId: hydratedItem.id };

  useEffect(() => {
    const unsubscribe = globalRemote.subscribe((event: RemoteEvent) => {
      if (event.action === 'BACK') {
        event.stopDefaultNavigation?.();
        event.stopPropagation?.();
        event.originalEvent?.preventDefault?.();
        event.originalEvent?.stopPropagation?.();
        modalActionRef.current.onClose();
        return;
      }

      if (event.action === 'GREEN' || event.action === 'YELLOW') {
        event.stopDefaultNavigation?.();
        event.stopPropagation?.();
        event.originalEvent?.preventDefault?.();
        modalActionRef.current.onToggleWatchlist(modalActionRef.current.itemId);
        return;
      }

      if (
        event.action === 'RED' ||
        event.action === 'BLUE' ||
        event.action === 'GUIDE' ||
        event.action === 'CH_UP' ||
        event.action === 'CH_DOWN' ||
        event.action === 'NUMBER'
      ) {
        event.stopDefaultNavigation?.();
        event.stopPropagation?.();
        event.originalEvent?.preventDefault?.();
      }
    }, true);
    return () => unsubscribe();
  }, []);

  // Lazy-hydrate Xtream `get_series_info` or `get_vod_info` at most once per item
  useEffect(() => {
    if (attemptedHydrateIdsRef.current.has(item.id)) return;

    const needsSeriesEpisodes =
      item.type === 'series' && (!item.seasons || item.seasons.length === 0);
    const needsProviderDetails = !item.detailsLoadedAt || needsSeriesEpisodes;
    if (!needsProviderDetails) {
      attemptedHydrateIdsRef.current.add(item.id);
      return;
    }

    const rawId = resolveRawXtreamId(item);
    if (!rawId) {
      attemptedHydrateIdsRef.current.add(item.id);
      return;
    }

    const matchedSource =
      playlists.find((p) => p.id === item.sourceId && p.type === 'xtream') ||
      playlists.find((p) => p.type === 'xtream');

    if (!matchedSource?.xtreamConfig) {
      attemptedHydrateIdsRef.current.add(item.id);
      return;
    }

    attemptedHydrateIdsRef.current.add(item.id);
    const controller = new AbortController();
    setLoadingProvider(true);

    const svc = new XtreamService(matchedSource.xtreamConfig);
    const task =
      item.type === 'series'
        ? svc.getSeriesInfo(rawId, controller.signal)
        : svc.getVodInfo(rawId, controller.signal);

    task
      .then((patch) => {
        if (controller.signal.aborted || !patch) return;
        const base = latestItemRef.current;
        const merged: VodItem = {
          ...base,
          poster: patch.poster || base.poster,
          backdrop: patch.backdrop || base.backdrop,
          plot: patch.plot || base.plot,
          cast: patch.cast || base.cast,
          director: patch.director || base.director,
          genre: patch.genre || base.genre,
          year: patch.year || base.year,
          rating: patch.rating ?? base.rating,
          duration: patch.duration ?? base.duration,
          durationLabel: patch.durationLabel || base.durationLabel,
          containerExtension: patch.containerExtension || base.containerExtension,
          streamUrl: patch.streamUrl || base.streamUrl,
          seasons: patch.seasons && patch.seasons.length > 0 ? patch.seasons : base.seasons,
          detailsLoadedAt: patch.detailsLoadedAt || Date.now(),
        };
        setHydratedItem(merged);
        onUpdateVodItem?.(merged);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingProvider(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [item.id, item.sourceId, item.type, item.detailsLoadedAt, item.seasons, playlists, onUpdateVodItem]);

  // Secondary IMDb fallback only when plot or rating is missing
  useEffect(() => {
    if (cachedImdb) return;
    if (hydratedItem.plot && hydratedItem.rating) return;

    let cancelled = false;
    setLoadingImdb(true);
    ImdbService.fetchMetadata(hydratedItem.title, hydratedItem.type)
      .then((meta) => {
        if (!cancelled && meta) {
          onSaveImdb(hydratedItem.id, meta);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingImdb(false);
      });

    return () => {
      cancelled = true;
    };
  }, [hydratedItem.id, hydratedItem.title, hydratedItem.type, hydratedItem.plot, hydratedItem.rating, cachedImdb, onSaveImdb]);

  const handleManualRefreshImdb = () => {
    if (loadingImdb) return;
    setLoadingImdb(true);
    ImdbService.fetchMetadata(hydratedItem.title, hydratedItem.type)
      .then((meta) => {
        if (meta) onSaveImdb(hydratedItem.id, meta);
      })
      .finally(() => setLoadingImdb(false));
  };

  const displayRating = hydratedItem.rating || cachedImdb?.rating;
  const displayYear = hydratedItem.year || cachedImdb?.year;
  const displayGenre =
    (cachedImdb?.genres && cachedImdb.genres.length > 0
      ? cachedImdb.genres.slice(0, 3).join(' · ')
      : null) ||
    hydratedItem.genre ||
    hydratedItem.group;
  const displayDirector = hydratedItem.director || cachedImdb?.director;
  const displayCast =
    hydratedItem.cast ||
    (cachedImdb?.cast && cachedImdb.cast.length > 0 ? cachedImdb.cast.join(', ') : undefined);
  const displayRuntime =
    hydratedItem.durationLabel ||
    formatDurationSeconds(hydratedItem.duration) ||
    cachedImdb?.runtime;
  const displayPlot = hydratedItem.plot || cachedImdb?.plot;

  const activeSeasonObj = useMemo(
    () =>
      effectiveSeasons.find((s) => s.seasonNumber === selectedSeason) ||
      effectiveSeasons[0] ||
      null,
    [effectiveSeasons, selectedSeason]
  );

  const firstPlayableEpisode = activeSeasonObj?.episodes?.[0] || null;
  const isAwaitingSeriesEpisodes =
    hydratedItem.type === 'series' && loadingProvider && !firstPlayableEpisode;
  const resumeProgressPercent =
    hydratedItem.watchProgressSec && hydratedItem.duration && hydratedItem.duration > 0
      ? Math.min(98, Math.max(4, Math.round((hydratedItem.watchProgressSec / hydratedItem.duration) * 100)))
      : 0;

  const handlePrimaryPlay = () => {
    if (isAwaitingSeriesEpisodes) return;
    if (hydratedItem.type === 'series') {
      if (firstPlayableEpisode) {
        onPlay(hydratedItem, firstPlayableEpisode.streamUrl);
        onClose();
      } else if (hydratedItem.streamUrl) {
        onPlay(hydratedItem, hydratedItem.streamUrl);
        onClose();
      }
      return;
    }
    onPlay(hydratedItem);
    onClose();
  };

  const primaryCtaLabel =
    hydratedItem.type === 'series'
      ? firstPlayableEpisode
        ? `S${String(activeSeasonObj?.seasonNumber ?? 1).padStart(2, '0')} · E${String(
            firstPlayableEpisode.episodeNumber
          ).padStart(2, '0')} — ${t('vod.episodeNum', { num: firstPlayableEpisode.episodeNumber })}`
        : loadingProvider
        ? t('loader.loadingView')
        : t('vod.series')
      : t('vod.watchMovie');

  return (
    <div
      data-tv-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label={hydratedItem.title}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/88 flex items-center justify-center p-4 sm:p-6 lg:p-8 animate-fadeIn select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[66rem] max-h-[90vh] rounded-[2rem] bg-[#0a0d16] border border-white/14 shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Zero-Blur Atmospheric Backdrop Layer (60fps Chromium 53 Safe) */}
        {backdropUrl && !backdropFailed && (
          <div className="absolute inset-x-0 top-0 h-[22rem] pointer-events-none overflow-hidden">
            <img
              src={backdropUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setBackdropFailed(true)}
              className="w-full h-full object-cover object-top opacity-28"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(90deg, #0a0d16 0%, rgba(10,13,22,0.9) 46%, rgba(10,13,22,0.42) 100%), linear-gradient(180deg, rgba(10,13,22,0.38) 0%, rgba(10,13,22,0.86) 72%, #0a0d16 100%)',
              }}
            />
          </div>
        )}

        {/* Top Non-Clipping Flex Header Bar */}
        <div className="relative z-20 flex items-center justify-between gap-3 px-6 sm:px-7 pt-5 pb-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="px-3 py-1.5 rounded-xl bg-white/[0.07] border border-white/12 text-xs font-extrabold uppercase tracking-wider text-zinc-100 flex items-center space-x-2 shrink-0">
              {hydratedItem.type === 'series' ? (
                <TvSeriesIcon className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
              ) : (
                <TvMoviesIcon className="w-4 h-4 text-[var(--tv-accent)] shrink-0" />
              )}
              <span>
                {hydratedItem.type === 'series' ? t('vod.tvSeriesBadge') : t('vod.featureFilmBadge')}
              </span>
            </span>

            {hydratedItem.group && (
              <span className="px-3 py-1.5 rounded-xl bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] text-xs font-bold text-[var(--tv-accent)] truncate max-w-[18rem]">
                {hydratedItem.group}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="tv-focusable h-11 px-4 rounded-xl bg-[#141926] hover:bg-white/15 border border-white/15 text-zinc-200 hover:text-white flex items-center space-x-2 text-xs font-bold cursor-pointer shrink-0 transition-colors"
          >
            <span className="font-mono font-black text-[var(--tv-accent)]">{t('common.back')}</span>
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Scrollable Content Stage */}
        <div
          data-tv-pane="content"
          className="relative z-10 flex-1 overflow-y-auto px-6 sm:px-7 pb-7 pt-2 space-y-6"
        >
          {/* Hero Showcase: 2:3 Poster Card + Metadata & Action Column */}
          <div className="flex flex-col sm:flex-row items-start gap-6">
            {/* Left 2:3 Vertical Cinema Poster */}
            <div className="w-36 sm:w-44 md:w-52 aspect-[2/3] rounded-2xl bg-[#131826] border border-white/15 shadow-2xl overflow-hidden shrink-0 relative self-center sm:self-start">
              <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-zinc-500">
                {hydratedItem.type === 'series' ? (
                  <TvSeriesIcon className="w-12 h-12 text-[var(--tv-accent)] opacity-35 mb-2" />
                ) : (
                  <TvMoviesIcon className="w-12 h-12 text-[var(--tv-accent)] opacity-35 mb-2" />
                )}
                <span className="text-xs font-bold text-zinc-400 line-clamp-2">
                  {hydratedItem.title}
                </span>
              </div>

              {posterUrl && !posterFailed && (
                <img
                  ref={posterImgRef}
                  src={posterUrl}
                  alt={hydratedItem.title}
                  referrerPolicy="no-referrer"
                  onLoad={() => setPosterLoaded(true)}
                  onError={() => setPosterFailed(true)}
                  className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                    posterLoaded ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              )}

              {resumeProgressPercent > 0 && (
                <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/70">
                  <div
                    className="h-full bg-[var(--tv-accent)]"
                    style={{ width: `${resumeProgressPercent}%` }}
                  />
                </div>
              )}
            </div>

            {/* Right Column: Title, Authentic Metadata, Unified Actions, Synopsis & Credits */}
            <div className="flex-1 min-w-0 space-y-4 w-full">
              <div className="space-y-2">
                <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black text-white tracking-tight leading-tight line-clamp-2">
                  {hydratedItem.title}
                </h1>

                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-bold text-zinc-300">
                  {displayRating !== undefined && displayRating > 0 && (
                    <span className="px-2.5 py-0.5 rounded-md bg-[#f5c518] text-black font-black font-mono text-xs shadow-sm">
                      IMDb {displayRating.toFixed(1)}
                    </span>
                  )}

                  {displayYear && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-white/[0.07] border border-white/10 font-mono text-zinc-200">
                      {displayYear}
                    </span>
                  )}

                  {hydratedItem.type === 'series' && effectiveSeasons.length > 0 ? (
                    <span className="px-2.5 py-0.5 rounded-lg bg-white/[0.07] border border-white/10 text-zinc-200">
                      {t('vod.seasonNum', { num: effectiveSeasons.length })}
                    </span>
                  ) : displayRuntime ? (
                    <span className="px-2.5 py-0.5 rounded-lg bg-white/[0.07] border border-white/10 text-zinc-200">
                      {displayRuntime}
                    </span>
                  ) : null}

                  {displayGenre && displayGenre !== hydratedItem.group && (
                    <span className="text-zinc-300 truncate max-w-[20rem]">{displayGenre}</span>
                  )}

                  {(loadingProvider || loadingImdb) && (
                    <span className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs font-semibold text-zinc-300">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--tv-accent)]" />
                      <span>{loadingImdb ? t('vod.fetchingImdb') : t('loader.loadingView')}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Unified Primary CTA Bar (Primary button stays focusable during async episode load) */}
              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                <button
                  ref={primaryActionRef}
                  type="button"
                  data-tv-primary-focus="true"
                  onClick={handlePrimaryPlay}
                  className={`tv-focusable min-h-[3.35rem] px-6 sm:px-7 py-3 rounded-2xl bg-[var(--tv-accent)] text-black font-black text-sm sm:text-base shadow-lg flex items-center space-x-2.5 cursor-pointer transition-transform ${
                    isAwaitingSeriesEpisodes ? 'opacity-80' : ''
                  }`}
                >
                  {isAwaitingSeriesEpisodes ? (
                    <Loader2 className="w-5 h-5 animate-spin text-black shrink-0" />
                  ) : (
                    <Play className="w-5 h-5 fill-black text-black shrink-0" />
                  )}
                  <span className="truncate max-w-[18rem]">{primaryCtaLabel}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleWatchlist(hydratedItem.id)}
                  className={`tv-focusable min-h-[3.35rem] px-4 py-3 rounded-2xl border font-bold text-sm flex items-center space-x-2 cursor-pointer transition-colors ${
                    inWatchlist
                      ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                      : 'bg-[#151a28] hover:bg-white/10 border-white/12 text-white'
                  }`}
                >
                  <TvFavoritesIcon
                    className={`w-5 h-5 shrink-0 ${
                      inWatchlist ? 'text-rose-400' : 'text-zinc-300'
                    }`}
                  />
                  <span>{t('vod.favorites')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleManualRefreshImdb}
                  title={t('vod.imdbInfo')}
                  className="tv-focusable min-h-[3.35rem] px-4 py-3 rounded-2xl bg-[#151a28] hover:bg-white/10 border border-white/12 text-zinc-200 hover:text-white font-bold text-sm flex items-center space-x-2 cursor-pointer transition-colors"
                >
                  {loadingImdb ? (
                    <Loader2 className="w-4.5 h-4.5 animate-spin text-amber-400 shrink-0" />
                  ) : (
                    <Sparkles className="w-4.5 h-4.5 text-amber-400 shrink-0" />
                  )}
                  <span>{t('vod.imdbInfo')}</span>
                </button>
              </div>

              {/* Synopsis */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center space-x-2 text-xs font-extrabold uppercase tracking-wider text-zinc-400">
                  <span>{t('vod.synopsisHeading')}</span>
                  {cachedImdb?.imdbId && (
                    <span className="px-2 py-0.5 rounded bg-[#f5c518] text-black font-black text-[0.65rem] font-mono">
                      {cachedImdb.imdbId}
                    </span>
                  )}
                </div>

                {displayPlot ? (
                  <p className="text-sm sm:text-base text-zinc-200 leading-relaxed line-clamp-4">
                    {displayPlot}
                  </p>
                ) : loadingProvider || loadingImdb ? (
                  <div className="space-y-2 py-1" aria-hidden="true">
                    <div className="h-4 w-5/6 rounded-lg bg-white/[0.06] animate-pulse" />
                    <div className="h-4 w-2/3 rounded-lg bg-white/[0.05] animate-pulse" />
                  </div>
                ) : (
                  <p className="text-sm text-zinc-400 italic">{t('epg.noSynopsis')}</p>
                )}
              </div>

              {/* Compact Director & Cast Strip */}
              {(displayDirector || displayCast) && (
                <div className="pt-3 border-t border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs sm:text-sm">
                  {displayDirector && (
                    <div className="min-w-0">
                      <span className="block text-[0.7rem] font-extrabold uppercase tracking-wider text-zinc-400">
                        {t('vod.director')}
                      </span>
                      <span className="font-bold text-white truncate block mt-0.5">
                        {displayDirector}
                      </span>
                    </div>
                  )}
                  {displayCast && (
                    <div className={displayDirector ? 'sm:col-span-2 min-w-0' : 'sm:col-span-3 min-w-0'}>
                      <span className="block text-[0.7rem] font-extrabold uppercase tracking-wider text-zinc-400">
                        {t('vod.cast')}
                      </span>
                      <span className="font-semibold text-zinc-200 line-clamp-2 mt-0.5">
                        {displayCast}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* TV Series Seasons & Single-Button Episodes Section */}
          {hydratedItem.type === 'series' && (
            <div className="pt-4 border-t border-white/10 space-y-4">
              {loadingProvider && effectiveSeasons.length === 0 ? (
                <div className="space-y-3" aria-live="polite">
                  <div className="flex items-center space-x-2 text-xs font-bold uppercase tracking-wider text-zinc-300">
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--tv-accent)]" />
                    <span>{t('loader.loadingView')}</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {[0, 1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className="h-[3.75rem] rounded-2xl bg-white/[0.04] border border-white/[0.06] animate-pulse"
                      />
                    ))}
                  </div>
                </div>
              ) : effectiveSeasons.length > 0 ? (
                <>
                  {/* Season Selector Rail */}
                  <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                    <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-zinc-400 shrink-0 mr-1">
                      {t('vod.seasonLabel')}
                    </span>
                    {effectiveSeasons.map((season) => {
                      const isSel = season.seasonNumber === (activeSeasonObj?.seasonNumber ?? selectedSeason);
                      return (
                        <button
                          key={season.seasonNumber}
                          type="button"
                          onClick={() => setSelectedSeason(season.seasonNumber)}
                          className={`tv-focusable px-4 py-2 rounded-xl text-xs sm:text-sm font-black shrink-0 border cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-[var(--tv-accent)] text-black border-white shadow-md'
                              : 'bg-[#151a28] border-white/10 text-zinc-200 hover:bg-white/10'
                          }`}
                        >
                          {t('vod.seasonNum', { num: season.seasonNumber })} ({season.episodes.length})
                        </button>
                      );
                    })}
                  </div>

                  {/* Single-Element Focusable Episode Cards (zero nested button traps) */}
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-extrabold text-zinc-400 uppercase tracking-wider">
                      {t('vod.episodesCount', {
                        count: activeSeasonObj?.episodes.length || 0,
                      })}
                    </h4>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {(activeSeasonObj?.episodes || []).map((ep) => {
                        const epDur = formatDurationSeconds(ep.duration);
                        return (
                          <button
                            key={ep.id}
                            type="button"
                            onClick={() => {
                              onPlay(hydratedItem, ep.streamUrl);
                              onClose();
                            }}
                            className="tv-focusable min-h-[3.75rem] px-4 py-3 rounded-2xl bg-[#131826] hover:bg-[#192033] border border-white/10 hover:border-white/25 text-left flex items-center justify-between gap-3 cursor-pointer group transition-colors"
                          >
                            <div className="flex items-center space-x-3 min-w-0 flex-1">
                              <span className="px-2.5 py-1 rounded-lg bg-[var(--tv-accent-subtle)] border border-[var(--tv-accent-border)] font-mono text-xs font-black text-[var(--tv-accent)] shrink-0">
                                E{String(ep.episodeNumber).padStart(2, '0')}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="text-sm sm:text-base font-bold text-white group-hover:text-[var(--tv-accent)] truncate">
                                  {ep.title}
                                </div>
                                {epDur && (
                                  <div className="text-xs font-mono text-zinc-400 mt-0.5">
                                    {epDur}
                                  </div>
                                )}
                              </div>
                            </div>

                            <span
                              aria-hidden="true"
                              className="w-9 h-9 rounded-xl bg-[var(--tv-accent)] text-black flex items-center justify-center shrink-0 shadow-sm"
                            >
                              <Play className="w-4 h-4 fill-black text-black" />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
