import { Channel, VodItem } from '../types/iptv';
import { DnsService } from './DnsService';
import { inferChannelGroup, normalizeGroupName } from './PlaylistParser';
import { isIntrinsicAdultText } from './ParentalService';

export interface XtreamConfig {
  host: string; // e.g. "http://example.com:8080"
  user: string;
  pass: string;
}

export interface XtreamCategory {
  category_id: string;
  category_name: string;
  parent_id?: number;
}

export interface XtreamAuthResponse {
  user_info: {
    username: string;
    status: string;
    exp_date: string;
    is_trial: string;
    active_cons: string;
    max_connections: string;
  };
  server_info: {
    url: string;
    port: string;
    https_port: string;
    server_protocol: string;
    rtmp_port: string;
    timezone: string;
    timestamp_now: number;
    time_now: string;
  };
}

function cleanProviderGroupTitle(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.replace(/^["'\s]+|["'\s]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!trimmed || /^(undefined|null|none|n\/a)$/i.test(trimmed)) return '';
  return trimmed;
}

export class XtreamService {
  private config: XtreamConfig;
  private cleanHost: string;

  constructor(config: XtreamConfig) {
    this.config = config;
    let h = config.host.trim();
    if (!h.startsWith('http://') && !h.startsWith('https://')) {
      h = 'http://' + h;
    }
    this.cleanHost = h.replace(/\/+$/, '');
  }

  private getBaseUrl(): string {
    return `${this.cleanHost}/player_api.php?username=${encodeURIComponent(this.config.user)}&password=${encodeURIComponent(this.config.pass)}`;
  }

  async authenticate(): Promise<XtreamAuthResponse> {
    const res = await DnsService.fetchWithDns(this.getBaseUrl());
    if (!res.ok) {
      throw new Error(`Xtream server returned status ${res.status}`);
    }
    const data = await res.json();
    if (!data.user_info || (data.user_info.status && data.user_info.status !== 'Active')) {
      throw new Error('Authentication failed or account inactive.');
    }
    return data;
  }

  async fetchXmltv(signal?: AbortSignal): Promise<string> {
    const url = `${this.cleanHost}/xmltv.php?username=${encodeURIComponent(this.config.user)}&password=${encodeURIComponent(this.config.pass)}`;
    const response = await DnsService.fetchWithDns(url, { signal });
    if (!response.ok) {
      throw new Error(`Xtream XMLTV endpoint returned status ${response.status}`);
    }
    const xml = await response.text();
    if (!xml.trim()) throw new Error('Xtream XMLTV feed was empty.');
    return xml;
  }

  async getLiveCategories(): Promise<XtreamCategory[]> {
    try {
      const res = await DnsService.fetchWithDns(`${this.getBaseUrl()}&action=get_live_categories`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  async getVodCategories(): Promise<XtreamCategory[]> {
    try {
      const res = await DnsService.fetchWithDns(`${this.getBaseUrl()}&action=get_vod_categories`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  async getSeriesCategories(): Promise<XtreamCategory[]> {
    try {
      const res = await DnsService.fetchWithDns(`${this.getBaseUrl()}&action=get_series_categories`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  private static buildCategoryLookup(categories: XtreamCategory[]): {
    map: Map<string, string>;
    rank: Map<string, number>;
    orderedNames: string[];
  } {
    const map = new Map<string, string>();
    const rank = new Map<string, number>();
    const orderedNames: string[] = [];
    const seenNames = new Set<string>();

    categories.forEach((cat, idx) => {
      if (cat && cat.category_id !== undefined && cat.category_name) {
        const cleanName = cleanProviderGroupTitle(cat.category_name) || normalizeGroupName(String(cat.category_name));
        if (cleanName) {
          const cid = String(cat.category_id).trim();
          map.set(cid, cleanName);
          rank.set(cid, idx);
          if (!seenNames.has(cleanName)) {
            seenNames.add(cleanName);
            orderedNames.push(cleanName);
          }
        }
      }
    });

    return { map, rank, orderedNames };
  }

  private static resolveLiveCategoryName(
    item: any,
    categoryMap: Map<string, string>,
    fallbackTitle: string,
    defaultGroup: string
  ): string {
    if (item.category_id !== undefined && item.category_id !== null) {
      const mapped = categoryMap.get(String(item.category_id).trim());
      if (mapped) return mapped;
    }

    if (Array.isArray(item.category_ids)) {
      for (const cid of item.category_ids) {
        const mapped = categoryMap.get(String(cid).trim());
        if (mapped) return mapped;
      }
    }

    if (typeof item.category_name === 'string' && item.category_name.trim()) {
      return cleanProviderGroupTitle(item.category_name) || defaultGroup;
    }

    return inferChannelGroup(fallbackTitle, defaultGroup);
  }

  private static resolveVodGroupInfo(
    item: any,
    categoryMap: Map<string, string>,
    categoryRank: Map<string, number>,
    fallbackGroup: string
  ): { group: string; categoryId?: string; groupOrder?: number } {
    if (item.category_id !== undefined && item.category_id !== null) {
      const cid = String(item.category_id).trim();
      const mapped = categoryMap.get(cid);
      if (mapped) {
        return {
          group: mapped,
          categoryId: cid,
          groupOrder: categoryRank.get(cid),
        };
      }
    }

    if (Array.isArray(item.category_ids)) {
      for (const rawCid of item.category_ids) {
        const cid = String(rawCid).trim();
        const mapped = categoryMap.get(cid);
        if (mapped) {
          return {
            group: mapped,
            categoryId: cid,
            groupOrder: categoryRank.get(cid),
          };
        }
      }
    }

    const directCat = cleanProviderGroupTitle(item.category_name);
    if (directCat) {
      return { group: directCat };
    }

    return { group: fallbackGroup };
  }

  async getLiveStreamsWithCategories(categoryId?: string): Promise<{
    channels: Channel[];
    categoryOrder: string[];
  }> {
    const url = categoryId
      ? `${this.getBaseUrl()}&action=get_live_streams&category_id=${categoryId}`
      : `${this.getBaseUrl()}&action=get_live_streams`;

    const [categories, res] = await Promise.all([
      this.getLiveCategories(),
      DnsService.fetchWithDns(url),
    ]);

    if (!res.ok) {
      throw new Error(`Failed to fetch Xtream live streams (${res.status})`);
    }

    const rawData = await res.json();
    const data: any[] = Array.isArray(rawData) ? rawData : [];
    const { map: categoryMap, orderedNames } = XtreamService.buildCategoryLookup(categories);

    // Preserve exact channel sequence returned by the Xtream server (no re-sorting by num)
    const channels: Channel[] = data.map((item, index) => {
      const streamId = item.stream_id ?? index + 1;
      const streamUrl = `${this.cleanHost}/live/${this.config.user}/${this.config.pass}/${streamId}.m3u8`;

      const num = item.num ? parseInt(String(item.num), 10) : index + 1;
      const name = String(item.name || `Live ${streamId}`).trim();
      const group = XtreamService.resolveLiveCategoryName(item, categoryMap, name, 'General');
      const lower = (name + ' ' + group).toLowerCase();

      const isAdult =
        Number(item.is_adult) === 1 ||
        item.is_adult === '1' ||
        isIntrinsicAdultText(group) ||
        isIntrinsicAdultText(name);

      return {
        id: `xtream-live-${streamId}`,
        num: isNaN(num) ? index + 1 : num,
        name,
        group,
        logo: item.stream_icon || undefined,
        streamUrl,
        ...(isAdult ? { isAdult: true } : {}),
        epgId: item.epg_channel_id || undefined,
        catchupDays: item.tv_archive ? Number(item.tv_archive_duration || 3) : undefined,
        resolution:
          lower.includes('4k') || lower.includes('uhd') || lower.includes('2160p')
            ? '4K'
            : lower.includes('720p') || lower.includes('sd')
            ? '720p'
            : '1080p',
        hdr: lower.includes('dolby vision')
          ? 'DolbyVision'
          : lower.includes('hlg')
          ? 'HLG'
          : lower.includes('hdr')
          ? 'HDR10'
          : 'SDR',
        isFavorite: false,
      };
    });

    return { channels, categoryOrder: orderedNames };
  }

  async getLiveStreams(categoryId?: string): Promise<Channel[]> {
    const res = await this.getLiveStreamsWithCategories(categoryId);
    return res.channels;
  }

  async getVodStreamsWithCategories(): Promise<{
    movies: VodItem[];
    categoryOrder: string[];
  }> {
    try {
      const [categories, res] = await Promise.all([
        this.getVodCategories(),
        DnsService.fetchWithDns(`${this.getBaseUrl()}&action=get_vod_streams`),
      ]);
      if (!res.ok) return { movies: [], categoryOrder: [] };
      const rawData = await res.json();
      const data: any[] = Array.isArray(rawData) ? rawData : [];
      const { map: categoryMap, rank: categoryRank, orderedNames } =
        XtreamService.buildCategoryLookup(categories);

      const movies: VodItem[] = data.map((item, idx) => {
        const streamId = String(item.stream_id ?? idx + 1);
        const ext = String(item.container_extension || 'mp4').replace(/^\./, '');
        const streamUrl = `${this.cleanHost}/movie/${this.config.user}/${this.config.pass}/${streamId}.${ext}`;
        const title = String(item.name || 'Movie').trim();
        const { group, categoryId, groupOrder } = XtreamService.resolveVodGroupInfo(
          item,
          categoryMap,
          categoryRank,
          'Uncategorized'
        );
        const rawRating = item.rating !== undefined && item.rating !== null ? parseFloat(String(item.rating)) : NaN;
        const cleanGenre = cleanProviderGroupTitle(item.genre) || group;

        const isAdult =
          Number(item.is_adult) === 1 ||
          item.is_adult === '1' ||
          isIntrinsicAdultText(group) ||
          isIntrinsicAdultText(title);

        return {
          id: `xtream-vod-${streamId}`,
          xtreamVodId: streamId,
          containerExtension: ext,
          title,
          type: 'movie' as const,
          ...(isAdult ? { isAdult: true } : {}),
          poster: item.stream_icon || undefined,
          backdrop: item.stream_icon || undefined,
          rating: !isNaN(rawRating) && rawRating > 0 ? rawRating : undefined,
          year: item.year ? String(item.year).substring(0, 4) : undefined,
          group,
          groupOrder,
          categoryId,
          genre: cleanGenre,
          plot: item.plot || item.description || undefined,
          cast: item.cast || item.actors || undefined,
          director: item.director || undefined,
          streamUrl,
        };
      });

      return { movies, categoryOrder: orderedNames };
    } catch {
      return { movies: [], categoryOrder: [] };
    }
  }

  async getVodStreams(): Promise<VodItem[]> {
    const res = await this.getVodStreamsWithCategories();
    return res.movies;
  }

  async getSeriesStreamsWithCategories(): Promise<{
    series: VodItem[];
    categoryOrder: string[];
  }> {
    try {
      const [categories, res] = await Promise.all([
        this.getSeriesCategories(),
        DnsService.fetchWithDns(`${this.getBaseUrl()}&action=get_series`),
      ]);
      if (!res.ok) return { series: [], categoryOrder: [] };
      const rawData = await res.json();
      const data: any[] = Array.isArray(rawData) ? rawData : [];
      const { map: categoryMap, rank: categoryRank, orderedNames } =
        XtreamService.buildCategoryLookup(categories);

      const series: VodItem[] = data.map((item, idx) => {
        const seriesId = String(item.series_id ?? idx + 1);
        const title = String(item.name || 'Series').trim();
        const { group, categoryId, groupOrder } = XtreamService.resolveVodGroupInfo(
          item,
          categoryMap,
          categoryRank,
          'Uncategorized'
        );
        const cover = item.cover || item.stream_icon || undefined;
        const backdropCandidate = Array.isArray(item.backdrop_path)
          ? item.backdrop_path[0]
          : item.backdrop_path;
        const rawRating = item.rating !== undefined && item.rating !== null ? parseFloat(String(item.rating)) : NaN;
        const cleanGenre = cleanProviderGroupTitle(item.genre) || group;

        const isAdult =
          Number(item.is_adult) === 1 ||
          item.is_adult === '1' ||
          isIntrinsicAdultText(group) ||
          isIntrinsicAdultText(title);

        return {
          id: `xtream-series-${seriesId}`,
          xtreamSeriesId: seriesId,
          title,
          type: 'series' as const,
          ...(isAdult ? { isAdult: true } : {}),
          poster: cover,
          backdrop: backdropCandidate || cover,
          rating: !isNaN(rawRating) && rawRating > 0 ? rawRating : undefined,
          year: item.releaseDate
            ? String(item.releaseDate).substring(0, 4)
            : item.year
            ? String(item.year).substring(0, 4)
            : undefined,
          group,
          groupOrder,
          categoryId,
          genre: cleanGenre,
          plot: item.plot || undefined,
          cast: item.cast || undefined,
          director: item.director || undefined,
          streamUrl: `${this.cleanHost}/series/${this.config.user}/${this.config.pass}/${seriesId}.mp4`,
        };
      });

      return { series, categoryOrder: orderedNames };
    } catch {
      return { series: [], categoryOrder: [] };
    }
  }

  async getSeriesStreams(): Promise<VodItem[]> {
    const res = await this.getSeriesStreamsWithCategories();
    return res.series;
  }

  /**
   * Fetches rich Xtream VOD movie metadata (`action=get_vod_info&vod_id=...`) on demand.
   */
  async getVodInfo(vodId: string | number, signal?: AbortSignal): Promise<Partial<VodItem> | null> {
    try {
      const url = `${this.getBaseUrl()}&action=get_vod_info&vod_id=${encodeURIComponent(String(vodId))}`;
      const res = await DnsService.fetchWithDns(url, { signal });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || typeof data !== 'object') return null;

      const info = data.info && typeof data.info === 'object' ? data.info : {};
      const movieData = data.movie_data && typeof data.movie_data === 'object' ? data.movie_data : {};
      const backdropCandidate = Array.isArray(info.backdrop_path)
        ? info.backdrop_path[0]
        : info.backdrop_path;
      const rawRating = info.rating !== undefined && info.rating !== null ? parseFloat(String(info.rating)) : NaN;
      const ext = String(movieData.container_extension || '').replace(/^\./, '');
      const resolvedSid = movieData.stream_id ?? vodId;

      return {
        poster: info.movie_image || info.cover_big || undefined,
        backdrop: backdropCandidate || info.cover_big || info.movie_image || undefined,
        plot: info.plot || info.description || undefined,
        cast: info.cast || info.actors || undefined,
        director: info.director || undefined,
        genre: cleanProviderGroupTitle(info.genre) || undefined,
        year: info.releasedate ? String(info.releasedate).substring(0, 4) : undefined,
        rating: !isNaN(rawRating) && rawRating > 0 ? rawRating : undefined,
        duration: info.duration_secs ? Number(info.duration_secs) : undefined,
        durationLabel: info.duration ? String(info.duration) : undefined,
        ...(ext
          ? {
              containerExtension: ext,
              streamUrl: `${this.cleanHost}/movie/${this.config.user}/${this.config.pass}/${resolvedSid}.${ext}`,
            }
          : {}),
        detailsLoadedAt: Date.now(),
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetches full Xtream TV Series seasons & episodes (`action=get_series_info&series_id=...`) on demand.
   */
  async getSeriesInfo(
    seriesId: string | number,
    signal?: AbortSignal
  ): Promise<Partial<VodItem> | null> {
    try {
      const url = `${this.getBaseUrl()}&action=get_series_info&series_id=${encodeURIComponent(String(seriesId))}`;
      const res = await DnsService.fetchWithDns(url, { signal });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || typeof data !== 'object') return null;

      const info = data.info && typeof data.info === 'object' ? data.info : {};
      const rawEpisodes = data.episodes;
      const seasons: NonNullable<VodItem['seasons']> = [];

      const mapEpisodeList = (epList: any[], seasonNumber: number) => {
        const mapped = epList
          .filter((ep) => ep && (ep.id !== undefined || ep.stream_id !== undefined))
          .map((ep, idx) => {
            const epId = String(ep.id ?? ep.stream_id);
            const ext = String(ep.container_extension || 'mp4').replace(/^\./, '');
            const epNum = Number(ep.episode_num ?? ep.episode ?? idx + 1) || idx + 1;
            const rawEpTitle = String(ep.title || `Episode ${epNum}`).trim();
            return {
              id: `xtream-ep-${seriesId}-${seasonNumber}-${epId}`,
              episodeNumber: epNum,
              title: rawEpTitle,
              streamUrl: `${this.cleanHost}/series/${this.config.user}/${this.config.pass}/${epId}.${ext}`,
              duration: ep.info?.duration_secs ? Number(ep.info.duration_secs) : undefined,
              overview: ep.info?.plot || ep.plot || undefined,
            };
          })
          .sort((a, b) => a.episodeNumber - b.episodeNumber);

        if (mapped.length > 0) {
          seasons.push({ seasonNumber, episodes: mapped });
        }
      };

      if (Array.isArray(rawEpisodes)) {
        rawEpisodes.forEach((entry, idx) => {
          if (Array.isArray(entry) && entry.length > 0) {
            const sNum = Number(entry[0]?.season ?? idx + 1) || idx + 1;
            mapEpisodeList(entry, sNum);
          }
        });
      } else if (rawEpisodes && typeof rawEpisodes === 'object') {
        Object.keys(rawEpisodes).forEach((seasonKey) => {
          const list = rawEpisodes[seasonKey];
          if (Array.isArray(list) && list.length > 0) {
            const sNum = parseInt(seasonKey, 10) || Number(list[0]?.season) || 1;
            mapEpisodeList(list, sNum);
          }
        });
      }

      seasons.sort((a, b) => a.seasonNumber - b.seasonNumber);

      const backdropCandidate = Array.isArray(info.backdrop_path)
        ? info.backdrop_path[0]
        : info.backdrop_path;
      const rawRating = info.rating !== undefined && info.rating !== null ? parseFloat(String(info.rating)) : NaN;

      return {
        poster: info.cover || undefined,
        backdrop: backdropCandidate || info.cover || undefined,
        plot: info.plot || undefined,
        cast: info.cast || undefined,
        director: info.director || undefined,
        genre: cleanProviderGroupTitle(info.genre) || undefined,
        year: info.releaseDate ? String(info.releaseDate).substring(0, 4) : undefined,
        rating: !isNaN(rawRating) && rawRating > 0 ? rawRating : undefined,
        seasons,
        ...(seasons[0]?.episodes[0]?.streamUrl
          ? { streamUrl: seasons[0].episodes[0].streamUrl }
          : {}),
        detailsLoadedAt: Date.now(),
      };
    } catch {
      return null;
    }
  }

  async fetchFullCatalog(onStatus?: (msg: string) => void): Promise<{
    channels: Channel[];
    movies: VodItem[];
    series: VodItem[];
    groups: string[];
    liveCategoryOrder: string[];
    vodCategoryOrder: string[];
    seriesCategoryOrder: string[];
  }> {
    onStatus?.('Fetching Xtream live categories & channels...');
    const liveRes = await this.getLiveStreamsWithCategories();

    onStatus?.('Fetching Xtream VOD movies & TV series categories...');
    const [vodRes, seriesRes] = await Promise.all([
      this.getVodStreamsWithCategories(),
      this.getSeriesStreamsWithCategories(),
    ]);

    const groupsSet = new Set<string>(liveRes.categoryOrder);
    for (const ch of liveRes.channels) {
      if (ch.group) groupsSet.add(ch.group);
    }

    return {
      channels: liveRes.channels,
      movies: vodRes.movies,
      series: seriesRes.series,
      groups: Array.from(groupsSet),
      liveCategoryOrder: liveRes.categoryOrder,
      vodCategoryOrder: vodRes.categoryOrder,
      seriesCategoryOrder: seriesRes.categoryOrder,
    };
  }
}
