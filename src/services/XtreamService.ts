import { Channel, VodItem } from '../types/iptv';
import { DnsService } from './DnsService';
import { inferChannelGroup, normalizeGroupName } from './PlaylistParser';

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

  private static buildCategoryMap(categories: XtreamCategory[]): Map<string, string> {
    const map = new Map<string, string>();
    for (const cat of categories) {
      if (cat && cat.category_id !== undefined && cat.category_name) {
        const cleanName = normalizeGroupName(String(cat.category_name));
        if (cleanName) {
          map.set(String(cat.category_id).trim(), cleanName);
        }
      }
    }
    return map;
  }

  private static resolveCategoryName(
    item: any,
    categoryMap: Map<string, string>,
    fallbackTitle: string,
    defaultGroup: string
  ): string {
    // 1. Primary Xtream category_id lookup against get_*_categories
    if (item.category_id !== undefined && item.category_id !== null) {
      const mapped = categoryMap.get(String(item.category_id).trim());
      if (mapped) return mapped;
    }

    // 2. Xtream category_ids array lookup
    if (Array.isArray(item.category_ids)) {
      for (const cid of item.category_ids) {
        const mapped = categoryMap.get(String(cid).trim());
        if (mapped) return mapped;
      }
    }

    // 3. Direct category_name or genre field if server includes it inline
    if (typeof item.category_name === 'string' && item.category_name.trim()) {
      return normalizeGroupName(item.category_name);
    }
    if (typeof item.genre === 'string' && item.genre.trim()) {
      return normalizeGroupName(item.genre);
    }

    // 4. Infer group from channel/stream title prefix or category keywords
    return inferChannelGroup(fallbackTitle, defaultGroup);
  }

  async getLiveStreams(categoryId?: string): Promise<Channel[]> {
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
    const categoryMap = XtreamService.buildCategoryMap(categories);

    // Build category order rank so channels/groups preserve the Xtream server's category sequence
    const categoryRank = new Map<string, number>();
    categories.forEach((c, idx) => {
      if (c && c.category_id !== undefined) {
        categoryRank.set(String(c.category_id).trim(), idx);
      }
    });

    const channels: Channel[] = data.map((item, index) => {
      const streamId = item.stream_id ?? index + 1;
      const streamUrl = `${this.cleanHost}/live/${this.config.user}/${this.config.pass}/${streamId}.m3u8`;

      const num = item.num ? parseInt(String(item.num), 10) : index + 1;
      const name = String(item.name || `Live ${streamId}`).trim();
      const group = XtreamService.resolveCategoryName(item, categoryMap, name, 'General');
      const lower = (name + ' ' + group).toLowerCase();

      return {
        id: `xtream-live-${streamId}`,
        num: isNaN(num) ? index + 1 : num,
        name,
        group,
        logo: item.stream_icon || undefined,
        streamUrl,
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

    // If categories were returned by Xtream, ensure first-appearance order matches get_live_categories
    if (categoryRank.size > 0) {
      channels.sort((a, b) => a.num - b.num);
    }

    return channels;
  }

  async getVodStreams(): Promise<VodItem[]> {
    try {
      const [categories, res] = await Promise.all([
        this.getVodCategories(),
        DnsService.fetchWithDns(`${this.getBaseUrl()}&action=get_vod_streams`),
      ]);
      if (!res.ok) return [];
      const rawData = await res.json();
      const data: any[] = Array.isArray(rawData) ? rawData : [];
      const categoryMap = XtreamService.buildCategoryMap(categories);

      return data.map((item, idx) => {
        const streamId = item.stream_id ?? idx + 1;
        const ext = item.container_extension || 'mp4';
        const streamUrl = `${this.cleanHost}/movie/${this.config.user}/${this.config.pass}/${streamId}.${ext}`;
        const title = String(item.name || 'Movie').trim();
        const genre = XtreamService.resolveCategoryName(item, categoryMap, title, 'Movies');

        return {
          id: `xtream-vod-${streamId}`,
          title,
          type: 'movie' as const,
          poster: item.stream_icon || undefined,
          backdrop: item.stream_icon || undefined,
          rating: item.rating ? parseFloat(String(item.rating)) : undefined,
          year: item.year ? String(item.year) : undefined,
          genre,
          plot: item.plot || item.description || undefined,
          streamUrl,
        };
      });
    } catch {
      return [];
    }
  }

  async getSeriesStreams(): Promise<VodItem[]> {
    try {
      const [categories, res] = await Promise.all([
        this.getSeriesCategories(),
        DnsService.fetchWithDns(`${this.getBaseUrl()}&action=get_series`),
      ]);
      if (!res.ok) return [];
      const rawData = await res.json();
      const data: any[] = Array.isArray(rawData) ? rawData : [];
      const categoryMap = XtreamService.buildCategoryMap(categories);

      return data.map((item, idx) => {
        const seriesId = item.series_id ?? idx + 1;
        const title = String(item.name || 'Series').trim();
        const genre = XtreamService.resolveCategoryName(item, categoryMap, title, 'TV Series');
        const cover = item.cover || item.stream_icon || undefined;

        return {
          id: `xtream-series-${seriesId}`,
          title,
          type: 'series' as const,
          poster: cover,
          backdrop: (Array.isArray(item.backdrop_path) ? item.backdrop_path[0] : item.backdrop_path) || cover,
          rating: item.rating ? parseFloat(String(item.rating)) : undefined,
          year: item.releaseDate ? String(item.releaseDate).substring(0, 4) : item.year ? String(item.year) : undefined,
          genre,
          plot: item.plot || undefined,
          streamUrl: `${this.cleanHost}/series/${this.config.user}/${this.config.pass}/${seriesId}.mp4`,
        };
      });
    } catch {
      return [];
    }
  }

  async fetchFullCatalog(onStatus?: (msg: string) => void): Promise<{
    channels: Channel[];
    movies: VodItem[];
    series: VodItem[];
    groups: string[];
  }> {
    onStatus?.('Fetching Xtream live categories & channels...');
    const channels = await this.getLiveStreams();

    onStatus?.('Fetching Xtream VOD movies & TV series categories...');
    const [movies, series] = await Promise.all([
      this.getVodStreams(),
      this.getSeriesStreams(),
    ]);

    const groupsSet = new Set<string>();
    for (const ch of channels) {
      if (ch.group) groupsSet.add(ch.group);
    }

    return {
      channels,
      movies,
      series,
      groups: Array.from(groupsSet),
    };
  }
}
