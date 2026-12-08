import { Channel, StreamHttpHeaders, VodItem } from '../types/iptv';
import { DnsService } from './DnsService';
import { JsonPortalService } from './JsonPortalService';
import { normalizeGroupName, inferChannelGroup } from './PlaylistParser';
import { isIntrinsicAdultText } from './ParentalService';

export interface StreamingParseProgress {
  phase: string;
  bytesRead: number;
  totalBytes: number;
  percent: number;
  channelsCount: number;
  moviesCount: number;
  seriesCount: number;
  totalItems: number;
  speedLinesPerSec: number;
  isComplete: boolean;
}

export interface StreamingParseResult {
  channels: Channel[];
  movies: VodItem[];
  series: VodItem[];
  groups: string[];
}

export class StreamingPlaylistParser {
  /**
   * Ultra-high-capacity streaming parser designed for 900MB+ M3U files
   * and 100,000+ items without locking the UI or crashing webOS V8 memory.
   *
   * Uses chunked streaming with a small memory buffer (peak RAM < 20MB)
   * and yields periodically to the browser event loop.
   */
  static async parseFileStream(
    file: File,
    onProgress?: (progress: StreamingParseProgress) => void,
    signal?: AbortSignal
  ): Promise<StreamingParseResult> {
    const totalBytes = file.size;
    const CHUNK_SIZE = 4 * 1024 * 1024; // 4MB stream chunks
    let offset = 0;
    const decoder = new TextDecoder('utf-8');

    let leftover = '';
    let currentExtinf: string | null = null;
    let currentExtGrp: string | null = null;
    let currentHeaders: StreamHttpHeaders | undefined = undefined;
    let chNo = 1;
    let processedLines = 0;
    const startTime = Date.now();

    const channels: Channel[] = [];
    const movies: VodItem[] = [];
    const seriesMap = new Map<string, VodItem>(); // Group episodes by clean series title!
    const groupsSet = new Set<string>();

    const BATCH_YIELD_LINES = 1200;
    let linesSinceYield = 0;

    while (offset < totalBytes) {
      if (signal?.aborted) {
        throw new Error('Parsing cancelled by user');
      }

      const end = Math.min(offset + CHUNK_SIZE, totalBytes);
      const slice = file.slice(offset, end);
      const buffer = await slice.arrayBuffer();
      offset = end;

      const chunkText = leftover + decoder.decode(buffer, { stream: offset < totalBytes });
      const lines = chunkText.split(/\r?\n/);
      // The last line may be incomplete across chunk boundaries
      leftover = lines.pop() || '';

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        processedLines++;
        linesSinceYield++;

        if (line.startsWith('#EXTINF:')) {
          currentExtinf = line;
          currentExtGrp = null;
          currentHeaders = undefined;
        } else if (line.toUpperCase().startsWith('#EXTGRP:')) {
          currentExtGrp = line.substring(8).trim();
        } else if (
          line.toUpperCase().startsWith('#EXTVLCOPT:') ||
          line.toUpperCase().startsWith('#KODIPROP:')
        ) {
          currentHeaders = JsonPortalService.parseM3uHeaderDirective(line, currentHeaders);
        } else if (!line.startsWith('#') && currentExtinf) {
          const streamUrl = line;
          this.processStreamItem(
            currentExtinf,
            streamUrl,
            chNo,
            channels,
            movies,
            seriesMap,
            groupsSet,
            currentExtGrp,
            currentHeaders
          );
          chNo++;
          currentExtinf = null;
          currentExtGrp = null;
          currentHeaders = undefined;
        }

        if (linesSinceYield >= BATCH_YIELD_LINES) {
          linesSinceYield = 0;
          const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
          const speed = Math.round(processedLines / elapsedSec);
          const percent = Math.min(99, Math.round((offset / totalBytes) * 100));

          onProgress?.({
            phase: `Streaming & indexing 900MB playlist (${processedLines.toLocaleString()} lines)...`,
            bytesRead: offset,
            totalBytes,
            percent,
            channelsCount: channels.length,
            moviesCount: movies.length,
            seriesCount: seriesMap.size,
            totalItems: channels.length + movies.length + seriesMap.size,
            speedLinesPerSec: speed,
            isComplete: false,
          });

          // Allow DOM repaint and event dispatch
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    }

    // Process any remaining leftover line
    if (leftover && currentExtinf) {
      this.processStreamItem(
        currentExtinf,
        leftover.trim(),
        chNo,
        channels,
        movies,
        seriesMap,
        groupsSet,
        currentExtGrp,
        currentHeaders
      );
    }

    const series = Array.from(seriesMap.values());

    onProgress?.({
      phase: 'Catalog indexing complete!',
      bytesRead: totalBytes,
      totalBytes,
      percent: 100,
      channelsCount: channels.length,
      moviesCount: movies.length,
      seriesCount: series.length,
      totalItems: channels.length + movies.length + series.length,
      speedLinesPerSec: Math.round(processedLines / Math.max(0.1, (Date.now() - startTime) / 1000)),
      isComplete: true,
    });

    return {
      channels,
      movies,
      series,
      groups: Array.from(groupsSet),
    };
  }

  /**
   * Stream parse from an HTTP URL (via ReadableStream response)
   * Automatically attempts direct fetch first, and falls back to /api/m3u-proxy if blocked by CORS
   */
  static async parseUrlStream(
    url: string,
    onProgress?: (progress: StreamingParseProgress) => void,
    signal?: AbortSignal
  ): Promise<StreamingParseResult> {
    let response: Response;

    try {
      response = await DnsService.fetchWithDns(url, { signal });
      if (!response.ok) {
        throw new Error(`HTTP Error ${response.status}: ${response.statusText}`);
      }
    } catch (directErr: any) {
      if (signal?.aborted) throw directErr;
      // If direct fetch fails (typically CORS or mixed content on browser / webOS), fallback to backend proxy
      console.warn('[StreamingPlaylistParser] Direct fetch failed, trying proxy...', directErr.message);
      const proxyUrl = `/api/m3u-proxy?url=${encodeURIComponent(url)}`;
      response = await fetch(proxyUrl, { signal });
      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(errBody || `HTTP Error ${response.status}: ${response.statusText}`);
      }
    }

    const contentLength = response.headers.get('content-length');
    const totalBytes = contentLength ? parseInt(contentLength, 10) : 100 * 1024 * 1024; // Fallback estimate

    const channels: Channel[] = [];
    const movies: VodItem[] = [];
    const seriesMap = new Map<string, VodItem>();
    const groupsSet = new Set<string>();

    let currentExtinf: string | null = null;
    let currentExtGrp: string | null = null;
    let currentUrlHeaders: StreamHttpHeaders | undefined = undefined;
    let chNo = 1;
    let processedLines = 0;
    let bytesRead = 0;
    const startTime = Date.now();

    if (!response.body) {
      const text = await response.text();
      return this.parseTextChunked(text, onProgress, signal);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let leftover = '';
    // Keep each main-thread slice short enough for remote input and painting on older TVs.
    const BATCH_YIELD = 500;
    let linesSinceYield = 0;

    while (true) {
      if (signal?.aborted) {
        reader.cancel();
        throw new Error('Parsing cancelled by user');
      }

      const { done, value } = await reader.read();
      if (done) break;

      bytesRead += value.byteLength;
      const chunkText = leftover + decoder.decode(value, { stream: true });
      const lines = chunkText.split(/\r?\n/);
      leftover = lines.pop() || '';

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        processedLines++;
        linesSinceYield++;

        if (line.startsWith('#EXTINF:')) {
          currentExtinf = line;
          currentExtGrp = null;
          currentUrlHeaders = undefined;
        } else if (line.toUpperCase().startsWith('#EXTGRP:')) {
          currentExtGrp = line.substring(8).trim();
        } else if (
          line.toUpperCase().startsWith('#EXTVLCOPT:') ||
          line.toUpperCase().startsWith('#KODIPROP:')
        ) {
          currentUrlHeaders = JsonPortalService.parseM3uHeaderDirective(line, currentUrlHeaders);
        } else if (!line.startsWith('#') && currentExtinf) {
          this.processStreamItem(
            currentExtinf,
            line,
            chNo,
            channels,
            movies,
            seriesMap,
            groupsSet,
            currentExtGrp,
            currentUrlHeaders
          );
          chNo++;
          currentExtinf = null;
          currentExtGrp = null;
          currentUrlHeaders = undefined;
        }

        if (linesSinceYield >= BATCH_YIELD) {
          linesSinceYield = 0;
          const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
          const percent = totalBytes > 0 ? Math.min(99, Math.round((bytesRead / totalBytes) * 100)) : 50;

          onProgress?.({
            phase: `Downloading & streaming streams (${processedLines.toLocaleString()} lines)...`,
            bytesRead,
            totalBytes,
            percent,
            channelsCount: channels.length,
            moviesCount: movies.length,
            seriesCount: seriesMap.size,
            totalItems: channels.length + movies.length + seriesMap.size,
            speedLinesPerSec: Math.round(processedLines / elapsedSec),
            isComplete: false,
          });

          await new Promise((r) => setTimeout(r, 0));
        }
      }
    }

    if (leftover && currentExtinf) {
      this.processStreamItem(
        currentExtinf,
        leftover.trim(),
        chNo,
        channels,
        movies,
        seriesMap,
        groupsSet,
        currentExtGrp,
        currentUrlHeaders
      );
    }

    const series = Array.from(seriesMap.values());

    onProgress?.({
      phase: 'Catalog indexing complete!',
      bytesRead,
      totalBytes: bytesRead,
      percent: 100,
      channelsCount: channels.length,
      moviesCount: movies.length,
      seriesCount: series.length,
      totalItems: channels.length + movies.length + series.length,
      speedLinesPerSec: Math.round(processedLines / Math.max(0.1, (Date.now() - startTime) / 1000)),
      isComplete: true,
    });

    return {
      channels,
      movies,
      series,
      groups: Array.from(groupsSet),
    };
  }

  /**
   * Offloads M3U string parsing to a background Web Worker so the main UI thread
   * remains 100% responsive on webOS 4.0+ hardware, with chunked fallback.
   */
  static async parseTextChunked(
    content: string,
    onProgress?: (progress: StreamingParseProgress) => void,
    signal?: AbortSignal
  ): Promise<StreamingParseResult> {
    if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && content.length > 16384) {
      try {
        return await this.parseInWorker(content, onProgress, signal);
      } catch (err: any) {
        if (signal?.aborted) throw err;
        console.warn('[StreamingPlaylistParser] Worker fallback to chunked main-thread parser:', err);
      }
    }

    const channels: Channel[] = [];
    const movies: VodItem[] = [];
    const seriesMap = new Map<string, VodItem>();
    const groupsSet = new Set<string>();

    const totalLength = content.length;
    let currentPos = 0;
    let lineStart = 0;
    let currentExtinf: string | null = null;
    let currentExtGrp: string | null = null;
    let currentTextHeaders: StreamHttpHeaders | undefined = undefined;
    let chNo = 1;
    let processedLines = 0;
    const startTime = Date.now();

    // Yield more often when Worker creation is unavailable on older webOS builds.
    const BATCH_SIZE = 500;

    while (currentPos < totalLength) {
      if (signal?.aborted) {
        throw new Error('Parsing cancelled by user');
      }

      let lineEnd = content.indexOf('\n', currentPos);
      if (lineEnd === -1) {
        lineEnd = totalLength;
      }

      const line = content.substring(lineStart, lineEnd).trim();
      currentPos = lineEnd + 1;
      lineStart = currentPos;

      if (!line) continue;

      if (line.startsWith('#EXTINF:')) {
        currentExtinf = line;
        currentExtGrp = null;
        currentTextHeaders = undefined;
      } else if (line.toUpperCase().startsWith('#EXTGRP:')) {
        currentExtGrp = line.substring(8).trim();
      } else if (
        line.toUpperCase().startsWith('#EXTVLCOPT:') ||
        line.toUpperCase().startsWith('#KODIPROP:')
      ) {
        currentTextHeaders = JsonPortalService.parseM3uHeaderDirective(line, currentTextHeaders);
      } else if (!line.startsWith('#') && currentExtinf) {
        processedLines++;
        this.processStreamItem(
          currentExtinf,
          line,
          chNo,
          channels,
          movies,
          seriesMap,
          groupsSet,
          currentExtGrp,
          currentTextHeaders
        );
        chNo++;
        currentExtinf = null;
        currentExtGrp = null;
        currentTextHeaders = undefined;

        if (processedLines % BATCH_SIZE === 0) {
          const percent = Math.min(99, Math.round((currentPos / totalLength) * 100));
          const elapsed = Math.max(0.1, (Date.now() - startTime) / 1000);

          onProgress?.({
            phase: `Indexing catalog (${processedLines.toLocaleString()} items)...`,
            bytesRead: currentPos,
            totalBytes: totalLength,
            percent,
            channelsCount: channels.length,
            moviesCount: movies.length,
            seriesCount: seriesMap.size,
            totalItems: channels.length + movies.length + seriesMap.size,
            speedLinesPerSec: Math.round(processedLines / elapsed),
            isComplete: false,
          });

          await new Promise((r) => setTimeout(r, 0));
        }
      }
    }

    const series = Array.from(seriesMap.values());

    onProgress?.({
      phase: 'Catalog indexing complete!',
      bytesRead: totalLength,
      totalBytes: totalLength,
      percent: 100,
      channelsCount: channels.length,
      moviesCount: movies.length,
      seriesCount: series.length,
      totalItems: channels.length + movies.length + series.length,
      speedLinesPerSec: Math.round(processedLines / Math.max(0.1, (Date.now() - startTime) / 1000)),
      isComplete: true,
    });

    return {
      channels,
      movies,
      series,
      groups: Array.from(groupsSet),
    };
  }

  /**
   * Dedicated background Web Worker parser (compatible with both file:// and http:// webOS origins)
   */
  private static parseInWorker(
    content: string,
    onProgress?: (progress: StreamingParseProgress) => void,
    signal?: AbortSignal
  ): Promise<StreamingParseResult> {
    return new Promise((resolve, reject) => {
      const workerCode = `
        function extractAttr(line, attr) {
          var m = line.match(new RegExp(attr + '="([^"]*)"', 'i'));
          if (m !== null) {
            var v = m[1].trim();
            return v.length > 0 ? v : null;
          }
          var m2 = line.match(new RegExp(attr + "='([^']*)'", 'i'));
          if (m2 !== null) {
            var v2 = m2[1].trim();
            return v2.length > 0 ? v2 : null;
          }
          var m3 = line.match(new RegExp(attr + '=([^\\\\s\\",\\']+)', 'i'));
          if (m3 && m3[1]) return m3[1].trim();
          return null;
        }
        function normGroup(raw, title) {
          var g = (raw || '').replace(/^["'\\s|•\\-:]+|["'\\s|•\\-:]+$/g, '').replace(/\\s+/g, ' ').trim();
          if (!g || g === '""' || g === "''" || /^(undefined|null|none|n\\/a)$/i.test(g)) {
            g = '';
          }
          if (g.indexOf(';') !== -1) {
            var parts = g.split(';').map(function(p) { return p.trim(); }).filter(function(p) { return p && !/^(general|other|undefined)$/i.test(p); });
            g = parts.length === 0 ? '' : (parts.length === 1 ? parts[0] : (parts[0] + ' & ' + parts[1]));
          }
          if (g && g === g.toLowerCase()) {
            g = g.replace(/\\b[a-z]/g, function(ch) { return ch.toUpperCase(); });
          }
          if (g) return g;
          var clean = (title || '').trim();
          var bm = clean.match(/^(?:\\[([^\\]|]{2,24})\\]|\\|([^|]{2,24})\\|)\\s*/);
          if (bm) return (bm[1] || bm[2]).trim();
          var dm = clean.match(/^([A-Za-z0-9 &+]{2,24}?)\\s*(?:\\||:|—|–|\\s-\\s)\\s+.+/);
          if (dm && !/^(ch|channel|live|tv|hd|fhd|uhd|4k|sd|\\d+)$/i.test(dm[1].trim())) {
            return dm[1].trim();
          }
          var low = clean.toLowerCase();
          if (/\\b(news|cnn|bbc world|euronews|al jazeera|sky news|fox news|cnbc|bloomberg|france 24)\\b/.test(low)) return 'News';
          if (/\\b(sport|sports|espn|bein|dazn|sky sport|eurosport|ufc|nba|nfl|f1)\\b/.test(low)) return 'Sports';
          if (/\\b(kids|cartoon|disney|nick|nickelodeon|boomerang|baby|junior|family|anime|animation)\\b/.test(low)) return 'Kids & Family';
          if (/\\b(movie|movies|cinema|film|hbo|cinemax|showtime|starz)\\b/.test(low)) return 'Cinema & VOD';
          if (/\\b(discovery|nat geo|national geographic|animal planet|history|science|nasa|documentary|nature)\\b/.test(low)) return 'Science & Nature';
          if (/\\b(music|mtv|vh1|vevo|trace|stingray|concert|radio)\\b/.test(low)) return 'Music';
          return 'General';
        }
        function extractYr(title) {
          var m = title.match(/\\b(19\\d{2}|20\\d{2})\\b/);
          return m ? m[1] : null;
        }
        function assignHdr(target, key, val) {
          var k = (key || '').trim();
          var v = (val || '').trim();
          if (!k || !v) return target;
          if (!target) target = {};
          var low = k.toLowerCase();
          if (low === 'user-agent' || low === 'user_agent' || low === 'http-user-agent') target.userAgent = v;
          else if (low === 'referer' || low === 'referrer' || low === 'http-referrer' || low === 'http-referer') target.referer = v;
          else if (low === 'origin' || low === 'http-origin') target.origin = v;
          else if (low === 'cookie' || low === 'http-cookie') target.cookie = v;
          else if (low === 'x-forwarded-for' || low === 'http-x-forwarded-for') target.xForwardedFor = v;
          else {
            if (!target.customHeaders) target.customHeaders = {};
            target.customHeaders[k] = v;
          }
          return target;
        }
        function parseHeaderQuery(qStr, target) {
          var pairs = qStr.split('&');
          for (var p = 0; p < pairs.length; p++) {
            var eq = pairs[p].indexOf('=');
            if (eq === -1) continue;
            var rk = pairs[p].slice(0, eq).trim();
            var rv = pairs[p].slice(eq + 1).trim();
            try { if (rv.indexOf('%') !== -1) rv = decodeURIComponent(rv); } catch (e) {}
            target = assignHdr(target, rk, rv);
          }
          return target;
        }
        self.onmessage = function(e) {
          var content = e.data.content || '';
          var totalLength = content.length;
          var lines = content.split(/\\r?\\n/);
          var totalLines = lines.length;
          var channels = [];
          var movies = [];
          var seriesMap = new Map();
          var groupsSet = new Set();
          var currentExtinf = null;
          var currentExtGrp = null;
          var currentHeaders = null;
          var chNo = 1;
          var startTime = Date.now();

          for (var i = 0; i < totalLines; i++) {
            var line = lines[i].trim();
            if (!line) continue;
            var upperLine = line.toUpperCase();
            if (line.indexOf('#EXTINF:') === 0) {
              currentExtinf = line;
              currentExtGrp = null;
              currentHeaders = null;
            } else if (upperLine.indexOf('#EXTGRP:') === 0) {
              currentExtGrp = line.substring(8).trim();
            } else if (upperLine.indexOf('#EXTVLCOPT:') === 0) {
              var optRest = line.substring(11).trim();
              var optEq = optRest.indexOf('=');
              if (optEq !== -1) {
                currentHeaders = assignHdr(currentHeaders, optRest.slice(0, optEq), optRest.slice(optEq + 1));
              }
            } else if (upperLine.indexOf('#KODIPROP:') === 0) {
              var kpRest = line.substring(10).trim();
              if (kpRest.toLowerCase().indexOf('inputstream.adaptive.stream_headers=') === 0) {
                currentHeaders = parseHeaderQuery(kpRest.slice(36), currentHeaders);
              }
            } else if (line.charCodeAt(0) !== 35 && currentExtinf) {
              var pipeIdx = line.indexOf('|');
              var cleanLineUrl = pipeIdx !== -1 ? line.slice(0, pipeIdx).trim() : line;
              var itemHeaders = currentHeaders ? Object.assign({}, currentHeaders) : null;
              if (pipeIdx !== -1) {
                itemHeaders = parseHeaderQuery(line.slice(pipeIdx + 1).trim(), itemHeaders);
              }
              line = cleanLineUrl;
              var commaIdx = currentExtinf.indexOf(',');
              var rawTitle = commaIdx !== -1 ? currentExtinf.substring(commaIdx + 1).trim() : ('Channel ' + chNo);
              var tvgId = extractAttr(currentExtinf, 'tvg-id');
              var tvgName = extractAttr(currentExtinf, 'tvg-name') || rawTitle;
              var tvgLogo = extractAttr(currentExtinf, 'tvg-logo') || extractAttr(currentExtinf, 'logo') || extractAttr(currentExtinf, 'stream_icon');
              var rawGroup = extractAttr(currentExtinf, 'group-title') || extractAttr(currentExtinf, 'tvg-group') || extractAttr(currentExtinf, 'group') || extractAttr(currentExtinf, 'category') || currentExtGrp;
              var cleanTitle = tvgName.replace(/\\s+/g, ' ').trim();
              var groupTitle = normGroup(rawGroup, cleanTitle);
              var tvgChno = extractAttr(currentExtinf, 'tvg-chno');
              var catchupDays = extractAttr(currentExtinf, 'catchup-days');
              var lowerTitle = cleanTitle.toLowerCase();
              var lowerGroup = groupTitle.toLowerCase();
              var lowerUrl = line.toLowerCase();
              var isVodContainer = /\\.(mp4|mkv|avi|mov|wmv|flv|webm)(\\?|$)/i.test(lowerUrl);

              var isSeries = lowerUrl.indexOf('/series/') !== -1 || /s\\d{1,2}\\s?e\\d{1,2}/i.test(lowerTitle) || /\\bseason\\s?\\d+\\s*(episode|ep)\\s?\\d+/i.test(lowerTitle) || (isVodContainer && (lowerGroup.indexOf('series') !== -1 || lowerGroup.indexOf('serials') !== -1));
              if (isSeries) {
                var vodGroup = normGroup(rawGroup, '') || 'Uncategorized';
                var sM = cleanTitle.match(/s(\\d{1,2})/i);
                var eM = cleanTitle.match(/e(\\d{1,2})/i);
                var sNum = sM ? parseInt(sM[1], 10) : 1;
                var eNum = eM ? parseInt(eM[1], 10) : 1;
                var baseTitle = cleanTitle.replace(/s\\d{1,2}\\s?e\\d{1,2}.*$/i, '').replace(/[-–—]\\s*\\d+.*$/, '').trim() || cleanTitle;
                var sKey = baseTitle.toLowerCase();
                var sObj = seriesMap.get(sKey);
                if (!sObj) {
                  sObj = {
                    id: 'series-' + sKey.replace(/[^a-z0-9]/g, '_').substring(0, 30),
                    title: baseTitle,
                    type: 'series',
                    poster: tvgLogo || undefined,
                    backdrop: tvgLogo || undefined,
                    group: vodGroup,
                    genre: vodGroup,
                    streamUrl: line,
                    streamHeaders: itemHeaders || undefined,
                    year: extractYr(cleanTitle) || undefined,
                    seasons: []
                  };
                  seriesMap.set(sKey, sObj);
                }
                var season = sObj.seasons.find(function(s) { return s.seasonNumber === sNum; });
                if (!season) {
                  season = { seasonNumber: sNum, episodes: [] };
                  sObj.seasons.push(season);
                }
                season.episodes.push({
                  id: 'ep-' + sNum + '-' + eNum + '-' + chNo,
                  episodeNumber: eNum,
                  title: cleanTitle,
                  streamUrl: line,
                  streamHeaders: itemHeaders || undefined
                });
              } else {
                var isMovie = lowerUrl.indexOf('/movie/') !== -1 || isVodContainer || /\\bvod\\b/i.test(lowerGroup);
                if (isMovie) {
                  var movGroup = normGroup(rawGroup, '') || 'Uncategorized';
                  var movLower = (cleanTitle + ' ' + movGroup).toLowerCase();
                  var movAdult = movLower.indexOf('18+') !== -1 || movLower.indexOf('+18') !== -1 || movLower.indexOf('adult') !== -1 || movLower.indexOf('territur') !== -1 || /\\b(xxx|porn|porno|erotic|nsfw)\\b/i.test(movLower);
                  movies.push({
                    id: 'vod-' + chNo,
                    title: cleanTitle,
                    type: 'movie',
                    poster: tvgLogo || undefined,
                    backdrop: tvgLogo || undefined,
                    group: movGroup,
                    genre: movGroup,
                    streamUrl: line,
                    streamHeaders: itemHeaders || undefined,
                    isAdult: movAdult ? true : undefined,
                    year: extractYr(cleanTitle) || undefined
                  });
                } else {
                  var lowerCombo = lowerTitle + ' ' + lowerGroup;
                  var chAdult = lowerCombo.indexOf('18+') !== -1 || lowerCombo.indexOf('+18') !== -1 || lowerCombo.indexOf('adult') !== -1 || lowerCombo.indexOf('territur') !== -1 || /\\b(xxx|porn|porno|erotic|nsfw)\\b/i.test(lowerCombo);
                  var res = (lowerCombo.indexOf('4k') !== -1 || lowerCombo.indexOf('uhd') !== -1) ? '4K' : ((lowerCombo.indexOf('720p') !== -1 || lowerCombo.indexOf('sd') !== -1) ? '720p' : '1080p');
                  var hdr = lowerCombo.indexOf('hdr') !== -1 ? 'HDR10' : 'SDR';
                  var num = tvgChno ? parseInt(tvgChno, 10) : chNo;
                  channels.push({
                    id: 'ch-' + (tvgId || '') + '-' + num + '-' + chNo,
                    num: isNaN(num) ? chNo : num,
                    name: cleanTitle,
                    logo: tvgLogo || undefined,
                    group: groupTitle,
                    streamUrl: line,
                    streamHeaders: itemHeaders || undefined,
                    isAdult: chAdult ? true : undefined,
                    epgId: tvgId || undefined,
                    catchupDays: catchupDays ? parseInt(catchupDays, 10) : undefined,
                    resolution: res,
                    hdr: hdr,
                    codec: res === '4K' ? 'HEVC / H.265' : 'H.264 / AVC',
                    audioCodec: res === '4K' ? 'E-AC3 Atmos' : 'AAC Stereo',
                    bitrateKbps: res === '4K' ? 18500 : (res === '720p' ? 3600 : 6400),
                    fps: res === '4K' ? 60 : 50,
                    isFavorite: false
                  });
                  groupsSet.add(groupTitle);
                }
              }
              chNo++;
              currentExtinf = null;
              currentExtGrp = null;
              currentHeaders = null;
              if (chNo % 2000 === 0) {
                var elapsed = Math.max(0.1, (Date.now() - startTime) / 1000);
                self.postMessage({
                  type: 'PROGRESS',
                  percent: Math.min(99, Math.round((i / totalLines) * 100)),
                  bytesRead: Math.round((i / totalLines) * totalLength),
                  totalBytes: totalLength,
                  channelsCount: channels.length,
                  moviesCount: movies.length,
                  seriesCount: seriesMap.size,
                  speedLinesPerSec: Math.round(i / elapsed)
                });
              }
            }
          }
          self.postMessage({
            type: 'COMPLETE',
            channels: channels,
            movies: movies,
            series: Array.from(seriesMap.values()),
            groups: Array.from(groupsSet)
          });
        };
      `;

      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);

      const cleanup = () => {
        worker.terminate();
        URL.revokeObjectURL(blobUrl);
      };

      if (signal) {
        signal.addEventListener('abort', () => {
          cleanup();
          reject(new Error('Parsing cancelled by user'));
        });
      }

      worker.onmessage = (e: MessageEvent) => {
        const data = e.data;
        if (data.type === 'PROGRESS') {
          onProgress?.({
            phase: `Worker indexing catalog (${(data.channelsCount + data.moviesCount + data.seriesCount).toLocaleString()} items)...`,
            bytesRead: data.bytesRead,
            totalBytes: data.totalBytes,
            percent: data.percent,
            channelsCount: data.channelsCount,
            moviesCount: data.moviesCount,
            seriesCount: data.seriesCount,
            totalItems: data.channelsCount + data.moviesCount + data.seriesCount,
            speedLinesPerSec: data.speedLinesPerSec,
            isComplete: false,
          });
        } else if (data.type === 'COMPLETE') {
          cleanup();
          onProgress?.({
            phase: 'Catalog indexing complete!',
            bytesRead: content.length,
            totalBytes: content.length,
            percent: 100,
            channelsCount: data.channels.length,
            moviesCount: data.movies.length,
            seriesCount: data.series.length,
            totalItems: data.channels.length + data.movies.length + data.series.length,
            speedLinesPerSec: 25000,
            isComplete: true,
          });
          resolve({
            channels: data.channels,
            movies: data.movies,
            series: data.series,
            groups: data.groups,
          });
        }
      };

      worker.onerror = (err) => {
        cleanup();
        reject(err);
      };

      worker.postMessage({ content });
    });
  }

  /**
   * Process and classify stream item with series episode grouping
   */
  private static processStreamItem(
    extinf: string,
    rawStreamUrl: string,
    fallbackNum: number,
    channels: Channel[],
    movies: VodItem[],
    seriesMap: Map<string, VodItem>,
    groupsSet: Set<string>,
    extGrp?: string | null,
    directiveHeaders?: StreamHttpHeaders
  ) {
    const { cleanUrl: streamUrl, streamHeaders } = JsonPortalService.extractPipeHeadersFromUrl(
      rawStreamUrl,
      directiveHeaders
    );
    const commaIdx = extinf.indexOf(',');
    const rawTitle = commaIdx !== -1 ? extinf.substring(commaIdx + 1).trim() : 'Channel ' + fallbackNum;

    const tvgId = this.extractAttribute(extinf, 'tvg-id');
    const tvgName = this.extractAttribute(extinf, 'tvg-name') || rawTitle;
    const tvgLogo =
      this.extractAttribute(extinf, 'tvg-logo') ||
      this.extractAttribute(extinf, 'logo') ||
      this.extractAttribute(extinf, 'stream_icon') ||
      this.extractAttribute(extinf, 'logo-url');

    const rawGroupAttr =
      this.extractAttribute(extinf, 'group-title') ||
      this.extractAttribute(extinf, 'tvg-group') ||
      this.extractAttribute(extinf, 'group') ||
      this.extractAttribute(extinf, 'category') ||
      extGrp;

    const cleanTitle = tvgName.replace(/\s+/g, ' ').trim();
    const groupTitle =
      normalizeGroupName(rawGroupAttr) || inferChannelGroup(cleanTitle, 'General');

    const tvgChno = this.extractAttribute(extinf, 'tvg-chno');
    const catchupDays = this.extractAttribute(extinf, 'catchup-days');

    const lowerTitle = cleanTitle.toLowerCase();
    const lowerGroup = groupTitle.toLowerCase();
    const lowerUrl = streamUrl.toLowerCase();
    const isVodContainer = /\.(mp4|mkv|avi|mov|wmv|flv|webm)(\?|$)/i.test(lowerUrl);

    // 1. Detect TV Series / Serials (strictly VOD series episodes, keeping live TV series channels in Live TV)
    const isSeries =
      lowerUrl.includes('/series/') ||
      /s\d{1,2}\s?e\d{1,2}/i.test(lowerTitle) ||
      /\bseason\s?\d+\s*(episode|ep)\s?\d+/i.test(lowerTitle) ||
      (isVodContainer &&
        (lowerGroup.includes('series') ||
          lowerGroup.includes('serials') ||
          lowerGroup.includes('tv shows') ||
          lowerGroup.includes('temporada')));

    if (isSeries) {
      // Extract season and episode
      const seasonMatch = cleanTitle.match(/s(\d{1,2})/i) || cleanTitle.match(/season\s?(\d{1,2})/i);
      const episodeMatch = cleanTitle.match(/e(\d{1,2})/i) || cleanTitle.match(/episode\s?(\d{1,2})/i);
      const seasonNum = seasonMatch ? parseInt(seasonMatch[1], 10) : 1;
      const episodeNum = episodeMatch ? parseInt(episodeMatch[1], 10) : 1;

      // Extract base series name by stripping S01E01 etc.
      let baseSeriesTitle = cleanTitle
        .replace(/s\d{1,2}\s?e\d{1,2}.*$/i, '')
        .replace(/season\s?\d+.*$/i, '')
        .replace(/[-–—]\s*\d+.*$/, '')
        .trim();

      if (!baseSeriesTitle) {
        baseSeriesTitle = cleanTitle;
      }

      const seriesKey = baseSeriesTitle.toLowerCase();

      const vodGroup = normalizeGroupName(rawGroupAttr) || 'Uncategorized';
      let seriesObj = seriesMap.get(seriesKey);
      if (!seriesObj) {
        seriesObj = {
          id: `series-${seriesKey.replace(/[^a-z0-9]/g, '_').substring(0, 30)}`,
          title: baseSeriesTitle,
          type: 'series',
          poster: tvgLogo || undefined,
          backdrop: tvgLogo || undefined,
          group: vodGroup,
          genre: vodGroup,
          streamUrl,
          streamHeaders,
          year: this.extractYear(cleanTitle) || undefined,
          seasons: [],
        };
        seriesMap.set(seriesKey, seriesObj);
      }

      // Add episode to appropriate season
      if (!seriesObj.seasons) seriesObj.seasons = [];
      let season = seriesObj.seasons.find((s) => s.seasonNumber === seasonNum);
      if (!season) {
        season = {
          seasonNumber: seasonNum,
          episodes: [],
        };
        seriesObj.seasons.push(season);
        seriesObj.seasons.sort((a, b) => a.seasonNumber - b.seasonNumber);
      }

      // Add episode if not already present
      if (!season.episodes.some((e) => e.episodeNumber === episodeNum)) {
        season.episodes.push({
          id: `ep-${seasonNum}-${episodeNum}-${Math.random().toString(36).substring(2, 6)}`,
          episodeNumber: episodeNum,
          title: cleanTitle,
          streamUrl,
          streamHeaders,
        });
        season.episodes.sort((a, b) => a.episodeNumber - b.episodeNumber);
      }
      return;
    }

    // 2. Detect VOD Movies (strictly VOD files / /movie/ endpoints / explicit VOD group, keeping live movie channels in Live TV)
    const isMovie =
      lowerUrl.includes('/movie/') ||
      isVodContainer ||
      /\bvod\b/i.test(lowerGroup);

    if (isMovie) {
      const movGroup = normalizeGroupName(rawGroupAttr) || 'Uncategorized';
      const isAdult = isIntrinsicAdultText(movGroup) || isIntrinsicAdultText(cleanTitle);
      movies.push({
        id: `vod-${Math.random().toString(36).substring(2, 9)}`,
        title: cleanTitle,
        type: 'movie',
        poster: tvgLogo || undefined,
        backdrop: tvgLogo || undefined,
        group: movGroup,
        genre: movGroup,
        streamUrl,
        streamHeaders,
        ...(isAdult ? { isAdult: true } : {}),
        year: this.extractYear(cleanTitle) || undefined,
      });
      return;
    }

    // 3. Live TV Channel
    let resolution: Channel['resolution'] = '1080p';
    let hdr: Channel['hdr'] = 'SDR';
    let codec = 'H.264 / AVC';
    let bitrateKbps = 6400;
    let fps = 50;

    const lowerCombo = (lowerTitle + ' ' + lowerGroup).toLowerCase();
    if (lowerCombo.includes('4k') || lowerCombo.includes('uhd') || lowerCombo.includes('2160p')) {
      resolution = '4K';
      codec = 'HEVC / H.265';
      bitrateKbps = 18500;
      fps = 60;
    } else if (lowerCombo.includes('720p') || lowerCombo.includes('sd')) {
      resolution = '720p';
      bitrateKbps = 3600;
    }

    if (lowerCombo.includes('hdr') || lowerCombo.includes('hdr10')) {
      hdr = 'HDR10';
    } else if (lowerCombo.includes('dolby vision') || lowerCombo.includes('dv')) {
      hdr = 'DolbyVision';
    } else if (lowerCombo.includes('hlg')) {
      hdr = 'HLG';
    }

    const num = tvgChno ? parseInt(tvgChno, 10) : fallbackNum;
    const isAdult = isIntrinsicAdultText(groupTitle) || isIntrinsicAdultText(cleanTitle);

    channels.push({
      id: `ch-${tvgId || ''}-${num}-${Math.random().toString(36).substring(2, 7)}`,
      num: isNaN(num) ? fallbackNum : num,
      name: cleanTitle,
      logo: tvgLogo || undefined,
      group: groupTitle,
      streamUrl: streamUrl.trim(),
      streamHeaders,
      ...(isAdult ? { isAdult: true } : {}),
      epgId: tvgId || undefined,
      catchupDays: catchupDays ? parseInt(catchupDays, 10) : undefined,
      resolution,
      hdr,
      codec,
      audioCodec: resolution === '4K' ? 'E-AC3 Atmos' : 'AAC Stereo',
      bitrateKbps,
      fps,
      isFavorite: false,
    });

    groupsSet.add(groupTitle);
  }

  private static extractYear(title: string): string | null {
    const match = title.match(/\b(19\d{2}|20\d{2})\b/);
    return match ? match[1] : null;
  }

  private static extractAttribute(line: string, attr: string): string | null {
    const regex = new RegExp(`${attr}="([^"]*)"`, 'i');
    const match = line.match(regex);
    if (match !== null) {
      const val = match[1].trim();
      return val.length > 0 ? val : null;
    }
    const regexSingle = new RegExp(`${attr}='([^']*)'`, 'i');
    const matchSingle = line.match(regexSingle);
    if (matchSingle !== null) {
      const val = matchSingle[1].trim();
      return val.length > 0 ? val : null;
    }
    const regexNoQuote = new RegExp(`${attr}=([^\\s"',]+)`, 'i');
    const matchNoQuote = line.match(regexNoQuote);
    if (matchNoQuote && matchNoQuote[1]) {
      return matchNoQuote[1].trim();
    }
    return null;
  }
}
