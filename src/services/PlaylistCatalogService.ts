import {
  AppSettings,
  Channel,
  JsonPortalSourceConfig,
  PlaylistSource,
  VodItem,
} from '../types/iptv';
import { XtreamService } from './XtreamService';
import { StreamingPlaylistParser, StreamingParseProgress } from './StreamingPlaylistParser';
import { JsonPortalService } from './JsonPortalService';
import { PushedCredentials } from './LanCompanionService';

export interface CatalogData {
  channels: Channel[];
  movies: VodItem[];
  series: VodItem[];
  groups: string[];
  liveCategoryOrder?: string[];
  vodCategoryOrder?: string[];
  seriesCategoryOrder?: string[];
}

export interface UpsertPlaylistResult {
  source: PlaylistSource;
  catalog: CatalogData | null; // null on metadata-only fast-path rename
  metadataOnly: boolean;
  serverNotification?: string;
}

/**
 * Stamps `sourceId` onto every channel/VOD item and prefixes IDs when needed so
 * multiple playlists never collide in IndexedDB or overwrite each other on edit/delete.
 */
export function stampCatalogWithSourceId(catalog: CatalogData, sourceId: string): CatalogData {
  const prefix = `${sourceId}:`;
  const channels = catalog.channels.map((ch) => ({
    ...ch,
    sourceId,
    id: ch.id.indexOf(prefix) === 0 ? ch.id : `${prefix}${ch.id}`,
  }));
  const movies = catalog.movies.map((m) => ({
    ...m,
    sourceId,
    id: m.id.indexOf(prefix) === 0 ? m.id : `${prefix}${m.id}`,
  }));
  const series = catalog.series.map((s) => ({
    ...s,
    sourceId,
    id: s.id.indexOf(prefix) === 0 ? s.id : `${prefix}${s.id}`,
  }));
  return {
    channels,
    movies,
    series,
    groups: catalog.groups,
    liveCategoryOrder: catalog.liveCategoryOrder,
    vodCategoryOrder: catalog.vodCategoryOrder,
    seriesCategoryOrder: catalog.seriesCategoryOrder,
  };
}

/**
 * Merges a newly fetched/updated playlist catalog into existing multi-playlist arrays
 * while replacing only items belonging to `sourceId` (and dropping sample default items).
 */
export function mergeCatalogForSource(
  existingChannels: Channel[],
  existingMovies: VodItem[],
  existingSeries: VodItem[],
  existingPlaylists: PlaylistSource[],
  sourceId: string,
  incoming: CatalogData,
  defaultChannelIds: Set<string>,
  sampleVodIds: Set<string>
): { channels: Channel[]; movies: VodItem[]; series: VodItem[] } {
  const stamped = stampCatalogWithSourceId(incoming, sourceId);
  const hadOnlyDefault =
    existingPlaylists.length === 0 ||
    existingPlaylists.every((p) => p.id === 'default-curated');

  const keptChannels = hadOnlyDefault
    ? []
    : existingChannels.filter(
        (c) =>
          c.sourceId !== sourceId &&
          !defaultChannelIds.has(c.id) &&
          Boolean(c.sourceId || existingPlaylists.length <= 1 ? c.sourceId && c.sourceId !== sourceId : true)
      );

  const keptMovies = hadOnlyDefault
    ? []
    : existingMovies.filter(
        (m) => m.sourceId && m.sourceId !== sourceId && !sampleVodIds.has(m.id)
      );

  const keptSeries = hadOnlyDefault
    ? []
    : existingSeries.filter(
        (s) => s.sourceId && s.sourceId !== sourceId && !sampleVodIds.has(s.id)
      );

  return {
    channels: [...keptChannels, ...stamped.channels],
    movies: [...keptMovies, ...stamped.movies],
    series: [...keptSeries, ...stamped.series],
  };
}

/**
 * Remaps favorite/recent channel IDs across an in-place playlist edit/reload so user
 * favorites survive URL or credential updates.
 */
export function remapChannelIdsAcrossReload(
  oldIds: string[],
  oldChannels: Channel[],
  newChannels: Channel[],
  sourceId: string
): string[] {
  if (oldIds.length === 0) return oldIds;
  const newById = new Set(newChannels.map((c) => c.id));
  const oldById = new Map(
    oldChannels.filter((c) => c.sourceId === sourceId || !c.sourceId).map((c) => [c.id, c])
  );
  const newByPortalId = new Map<string, string>();
  const newByName = new Map<string, string>();
  for (const ch of newChannels) {
    if (ch.sourceId === sourceId || !ch.sourceId) {
      if (ch.portalChannelId) {
        newByPortalId.set(ch.portalChannelId.toLowerCase(), ch.id);
      }
      newByName.set(ch.name.trim().toLowerCase(), ch.id);
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of oldIds) {
    let mapped = id;
    if (!newById.has(id)) {
      const prevCh = oldById.get(id);
      if (prevCh) {
        const byPortalId = prevCh.portalChannelId
          ? newByPortalId.get(prevCh.portalChannelId.toLowerCase())
          : undefined;
        const byName = newByName.get(prevCh.name.trim().toLowerCase());
        if (byPortalId) mapped = byPortalId;
        else if (byName) mapped = byName;
      }
    }
    if (!seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  return out;
}

export class PlaylistCatalogService {
  /**
   * Executes a mobile push or TV form submission (`add`, `edit`, or `reload`),
   * merging preserved secrets when editing an existing playlist.
   */
  static async executeUpsert(params: {
    payload: PushedCredentials;
    existingPlaylists: PlaylistSource[];
    settings: AppSettings;
    signal?: AbortSignal;
    onStatus?: (stage: 'authenticating' | 'fetching' | 'parsing', message: string, progress?: StreamingParseProgress) => void;
  }): Promise<UpsertPlaylistResult> {
    const { payload, existingPlaylists, settings, signal, onStatus } = params;
    const existing = payload.targetPlaylistId
      ? existingPlaylists.find((p) => p.id === payload.targetPlaylistId) || null
      : null;

    // Handle explicit reload of existing playlist
    if (payload.action === 'reload' && existing) {
      return this.reloadExistingSource(existing, settings, signal, onStatus);
    }

    const effectiveType = existing ? existing.type : payload.type;
    const sourceId = existing ? existing.id : `${effectiveType}-${Date.now()}`;

    if (effectiveType === 'xtream') {
      const prevCfg = existing?.xtreamConfig;
      const host = (payload.xtreamConfig?.host || prevCfg?.host || '').trim();
      const user = (payload.xtreamConfig?.user || prevCfg?.user || '').trim();
      const pass = (
        payload.xtreamConfig?.pass && payload.xtreamConfig.pass.trim()
          ? payload.xtreamConfig.pass
          : prevCfg?.pass || ''
      ).trim();

      if (!host || !user || !pass) {
        throw new Error('Xtream Server URL, Username, and Password are required.');
      }

      const nextName = (payload.name || existing?.name || `Xtream: ${user}`).trim();

      // 0ms Metadata-only fast path if editing and credentials did not change
      if (
        existing &&
        prevCfg &&
        prevCfg.host === host &&
        prevCfg.user === user &&
        prevCfg.pass === pass &&
        existing.name !== nextName
      ) {
        return {
          source: { ...existing, name: nextName, lastUpdated: Date.now() },
          catalog: null,
          metadataOnly: true,
        };
      }

      onStatus?.('authenticating', `Authenticating Xtream (${user})...`);
      const service = new XtreamService({ host, user, pass });
      await service.authenticate();

      onStatus?.('fetching', 'Downloading Live TV, Movies & Series catalog...');
      const fullCatalog = await service.fetchFullCatalog((msg) => onStatus?.('fetching', msg));
      const stamped = stampCatalogWithSourceId(fullCatalog, sourceId);

      return {
        source: {
          id: sourceId,
          name: nextName,
          type: 'xtream',
          xtreamConfig: { host, user, pass },
          liveCategoryOrder: fullCatalog.liveCategoryOrder,
          vodCategoryOrder: fullCatalog.vodCategoryOrder,
          seriesCategoryOrder: fullCatalog.seriesCategoryOrder,
          enabled: existing ? existing.enabled : true,
          channelCount: stamped.channels.length,
          lastUpdated: Date.now(),
        },
        catalog: stamped,
        metadataOnly: false,
      };
    }

    if (effectiveType === 'm3u_url') {
      const nextUrl = (payload.url && payload.url.trim() ? payload.url : existing?.url || '').trim();
      if (!nextUrl) {
        throw new Error('A valid M3U / M3U8 URL is required.');
      }
      const nextName = (payload.name || existing?.name || 'M3U Playlist').trim();

      // 0ms Metadata-only fast path if URL is unchanged
      if (existing && existing.url === nextUrl && existing.name !== nextName) {
        return {
          source: { ...existing, name: nextName, lastUpdated: Date.now() },
          catalog: null,
          metadataOnly: true,
        };
      }

      onStatus?.('fetching', 'Fetching & parsing M3U playlist stream...');
      const parsed = await StreamingPlaylistParser.parseUrlStream(
        nextUrl,
        (prog) => onStatus?.('parsing', `Parsed ${prog.channelsCount} channels...`, prog),
        signal
      );

      if (parsed.channels.length === 0 && parsed.movies.length === 0 && parsed.series.length === 0) {
        throw new Error('No playable streams found in this M3U URL.');
      }

      const stamped = stampCatalogWithSourceId(parsed, sourceId);
      return {
        source: {
          id: sourceId,
          name: nextName,
          type: 'm3u_url',
          url: nextUrl,
          enabled: existing ? existing.enabled : true,
          channelCount: stamped.channels.length,
          lastUpdated: Date.now(),
        },
        catalog: stamped,
        metadataOnly: false,
      };
    }

    if (effectiveType === 'json_api') {
      const baseCfg: JsonPortalSourceConfig = existing?.jsonPortalConfig
        ? { ...existing.jsonPortalConfig }
        : JsonPortalService.createDefaultConfig('vinebre_config');

      const incomingCfg = payload.jsonPortalConfig || {};
      const nextPresetId = incomingCfg.presetId || baseCfg.presetId;
      const mergedDefaultStreamHeaders =
        nextPresetId === 'generic_json' && incomingCfg.defaultStreamHeaders === undefined
          ? undefined
          : 'defaultStreamHeaders' in incomingCfg && incomingCfg.defaultStreamHeaders === undefined
          ? undefined
          : baseCfg.defaultStreamHeaders || incomingCfg.defaultStreamHeaders
          ? {
              ...(baseCfg.defaultStreamHeaders || {}),
              ...(incomingCfg.defaultStreamHeaders || {}),
            }
          : undefined;

      const mergedCfg: JsonPortalSourceConfig = {
        ...baseCfg,
        ...incomingCfg,
        endpointUrl: (incomingCfg.endpointUrl && incomingCfg.endpointUrl.trim()
          ? incomingCfg.endpointUrl
          : baseCfg.endpointUrl
        ).trim(),
        cookieValue:
          incomingCfg.cookieValue !== undefined && incomingCfg.cookieValue !== ''
            ? incomingCfg.cookieValue
            : baseCfg.cookieValue,
        bootstrapHeaders: {
          ...baseCfg.bootstrapHeaders,
          ...(incomingCfg.bootstrapHeaders || {}),
        },
        defaultStreamHeaders: mergedDefaultStreamHeaders,
      };

      if (!mergedCfg.endpointUrl) {
        throw new Error('JSON Portal Endpoint URL is required.');
      }

      const nextName = (payload.name || existing?.name || 'JSON Portal').trim();

      // 0ms Metadata-only fast path if config JSON is identical and only name changed
      if (
        existing &&
        existing.jsonPortalConfig &&
        JSON.stringify(existing.jsonPortalConfig) === JSON.stringify(mergedCfg) &&
        existing.name !== nextName
      ) {
        return {
          source: { ...existing, name: nextName, lastUpdated: Date.now() },
          catalog: null,
          metadataOnly: true,
        };
      }

      onStatus?.('fetching', 'Connecting to authenticated JSON Portal...');
      const disablePublicDnsFallback =
        settings.dnsEnabled === false || settings.dnsProvider === 'system';
      const result = await JsonPortalService.fetchAndParsePortal(
        mergedCfg,
        settings.proxyTransport,
        settings.lanPort || 8080,
        signal,
        sourceId,
        { disablePublicDnsFallback }
      );

      if (result.channels.length === 0) {
        throw new Error('JSON Portal returned 0 playable channels.');
      }

      const stamped = stampCatalogWithSourceId(result, sourceId);
      return {
        source: {
          id: sourceId,
          name: nextName,
          type: 'json_api',
          jsonPortalConfig: mergedCfg,
          defaultStreamHeaders: result.defaultStreamHeaders,
          lastServerNotification: result.serverNotification,
          enabled: existing ? existing.enabled : true,
          channelCount: stamped.channels.length,
          lastUpdated: Date.now(),
        },
        catalog: stamped,
        metadataOnly: false,
        serverNotification: result.serverNotification,
      };
    }

    // m3u_file (either new upload, file replacement, or metadata rename)
    const nextFileName = (payload.name || existing?.name || 'Local M3U File').trim();
    if (existing && !payload.content) {
      return {
        source: { ...existing, name: nextFileName, lastUpdated: Date.now() },
        catalog: null,
        metadataOnly: true,
      };
    }

    if (!payload.content) {
      throw new Error('No M3U file content provided.');
    }

    onStatus?.('parsing', 'Parsing uploaded M3U playlist file...');
    const parsedFile = await StreamingPlaylistParser.parseTextChunked(
      payload.content,
      (prog) => onStatus?.('parsing', `Parsed ${prog.channelsCount} channels...`, prog),
      signal
    );

    if (parsedFile.channels.length === 0 && parsedFile.movies.length === 0 && parsedFile.series.length === 0) {
      throw new Error('Uploaded file contained 0 playable streams.');
    }

    const stampedFile = stampCatalogWithSourceId(parsedFile, sourceId);
    return {
      source: {
        id: sourceId,
        name: nextFileName,
        type: 'm3u_file',
        enabled: existing ? existing.enabled : true,
        channelCount: stampedFile.channels.length,
        lastUpdated: Date.now(),
      },
      catalog: stampedFile,
      metadataOnly: false,
    };
  }

  static async reloadExistingSource(
    existing: PlaylistSource,
    settings: AppSettings,
    signal?: AbortSignal,
    onStatus?: (stage: 'authenticating' | 'fetching' | 'parsing', message: string, progress?: StreamingParseProgress) => void
  ): Promise<UpsertPlaylistResult> {
    if (existing.type === 'm3u_file') {
      throw new Error('Local file playlists cannot be re-downloaded — edit to upload an updated .m3u file.');
    }
    return this.executeUpsert({
      payload: {
        action: 'edit',
        targetPlaylistId: existing.id,
        keepExistingSecrets: true,
        type: existing.type,
        name: existing.name,
        url: existing.url,
        xtreamConfig: existing.xtreamConfig,
        jsonPortalConfig: existing.jsonPortalConfig,
      },
      existingPlaylists: [existing],
      settings,
      signal,
      onStatus,
    });
  }
}
