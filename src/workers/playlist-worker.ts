// Web Worker for asynchronous off-main-thread parsing of M3U/M3U8 playlists & metadata classification

function extractAttribute(line: string, attr: string): string | null {
  const regex = new RegExp(`${attr}="([^"]*)"`, 'i');
  const match = line.match(regex);
  if (match && match[1]) return match[1];
  const regexSingle = new RegExp(`${attr}='([^']*)'`, 'i');
  const matchSingle = line.match(regexSingle);
  if (matchSingle && matchSingle[1]) return matchSingle[1];
  const regexNoQuote = new RegExp(`${attr}=([^\\s,]+)`, 'i');
  const matchNoQuote = line.match(regexNoQuote);
  if (matchNoQuote && matchNoQuote[1]) return matchNoQuote[1];
  return null;
}

function extractYear(title: string): string | null {
  const match = title.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? match[1] : null;
}

function assignWorkerHeader(target: any, key: string, val: string): any {
  const k = (key || '').trim();
  const v = (val || '').trim();
  if (!k || !v) return target;
  const next = target || {};
  const low = k.toLowerCase();
  if (low === 'user-agent' || low === 'user_agent' || low === 'http-user-agent') next.userAgent = v;
  else if (low === 'referer' || low === 'referrer' || low === 'http-referrer' || low === 'http-referer') next.referer = v;
  else if (low === 'origin' || low === 'http-origin') next.origin = v;
  else if (low === 'cookie' || low === 'http-cookie') next.cookie = v;
  else if (low === 'x-forwarded-for' || low === 'http-x-forwarded-for') next.xForwardedFor = v;
  else {
    if (!next.customHeaders) next.customHeaders = {};
    next.customHeaders[k] = v;
  }
  return next;
}

function parseWorkerHeaderQuery(qStr: string, existing: any): any {
  let target = existing;
  const pairs = qStr.split('&');
  for (let p = 0; p < pairs.length; p++) {
    const eq = pairs[p].indexOf('=');
    if (eq === -1) continue;
    const rk = pairs[p].slice(0, eq).trim();
    let rv = pairs[p].slice(eq + 1).trim();
    try {
      if (rv.includes('%')) rv = decodeURIComponent(rv);
    } catch {
      // keep raw
    }
    target = assignWorkerHeader(target, rk, rv);
  }
  return target;
}

self.onmessage = function (e: MessageEvent) {
  const { content } = e.data || {};
  if (!content) {
    self.postMessage({ type: 'ERROR', error: 'No playlist content provided' });
    return;
  }

  const lines = content.split(/\r?\n/);
  const channels: any[] = [];
  const movies: any[] = [];
  const seriesMap = new Map<string, any>();
  const groupsSet = new Set<string>();

  let currentExtinf: string | null = null;
  let currentHeaders: any = null;
  let chNo = 1;
  const totalLines = lines.length;
  const startTime = Date.now();

  for (let i = 0; i < totalLines; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const upperLine = line.toUpperCase();

    if (line.startsWith('#EXTINF:')) {
      currentExtinf = line;
      currentHeaders = null;
    } else if (upperLine.startsWith('#EXTVLCOPT:')) {
      const rest = line.slice(11).trim();
      const eq = rest.indexOf('=');
      if (eq !== -1) {
        currentHeaders = assignWorkerHeader(currentHeaders, rest.slice(0, eq), rest.slice(eq + 1));
      }
    } else if (upperLine.startsWith('#KODIPROP:')) {
      const rest = line.slice(10).trim();
      if (rest.toLowerCase().startsWith('inputstream.adaptive.stream_headers=')) {
        currentHeaders = parseWorkerHeaderQuery(rest.slice(36), currentHeaders);
      }
    } else if (!line.startsWith('#') && currentExtinf) {
      const pipeIdx = line.indexOf('|');
      const streamUrl = pipeIdx !== -1 ? line.slice(0, pipeIdx).trim() : line;
      let itemHeaders = currentHeaders ? { ...currentHeaders } : null;
      if (pipeIdx !== -1) {
        itemHeaders = parseWorkerHeaderQuery(line.slice(pipeIdx + 1).trim(), itemHeaders);
      }
      const commaIdx = currentExtinf.indexOf(',');
      const rawTitle = commaIdx !== -1 ? currentExtinf.substring(commaIdx + 1).trim() : 'Channel ' + chNo;

      const tvgId = extractAttribute(currentExtinf, 'tvg-id');
      const tvgName = extractAttribute(currentExtinf, 'tvg-name') || rawTitle;
      const tvgLogo =
        extractAttribute(currentExtinf, 'tvg-logo') ||
        extractAttribute(currentExtinf, 'logo') ||
        extractAttribute(currentExtinf, 'stream_icon') ||
        extractAttribute(currentExtinf, 'logo-url');
      const groupTitle = extractAttribute(currentExtinf, 'group-title') || 'General';
      const tvgChno = extractAttribute(currentExtinf, 'tvg-chno');
      const catchupDays = extractAttribute(currentExtinf, 'catchup-days');

      const cleanTitle = tvgName.replace(/\s+/g, ' ').trim();
      const lowerTitle = cleanTitle.toLowerCase();
      const lowerGroup = groupTitle.toLowerCase();
      const lowerUrl = streamUrl.toLowerCase();

      const isSeries =
        lowerGroup.includes('series') ||
        lowerGroup.includes('serials') ||
        lowerGroup.includes('tv shows') ||
        lowerGroup.includes('temporada') ||
        lowerUrl.includes('/series/') ||
        /s\d{1,2}\s?e\d{1,2}/i.test(lowerTitle) ||
        /\bseason\s?\d+/i.test(lowerTitle);

      if (isSeries) {
        const seasonMatch = cleanTitle.match(/s(\d{1,2})/i) || cleanTitle.match(/season\s?(\d{1,2})/i);
        const episodeMatch = cleanTitle.match(/e(\d{1,2})/i) || cleanTitle.match(/episode\s?(\d{1,2})/i);
        const seasonNum = seasonMatch ? parseInt(seasonMatch[1], 10) : 1;
        const episodeNum = episodeMatch ? parseInt(episodeMatch[1], 10) : 1;

        let baseSeriesTitle = cleanTitle
          .replace(/s\d{1,2}\s?e\d{1,2}.*$/i, '')
          .replace(/season\s?\d+.*$/i, '')
          .replace(/[-–—]\s*\d+.*$/, '')
          .trim();
        if (!baseSeriesTitle) baseSeriesTitle = cleanTitle;

        const seriesKey = baseSeriesTitle.toLowerCase();
        let seriesObj = seriesMap.get(seriesKey);
        if (!seriesObj) {
          seriesObj = {
            id: `series-${seriesKey.replace(/[^a-z0-9]/g, '_').substring(0, 30)}`,
            title: baseSeriesTitle,
            type: 'series',
            poster: tvgLogo || undefined,
            backdrop: tvgLogo || undefined,
            genre: groupTitle,
            streamUrl,
            streamHeaders: itemHeaders || undefined,
            year: extractYear(cleanTitle) || '2024',
            rating: 8.5,
            seasons: [],
          };
          seriesMap.set(seriesKey, seriesObj);
        }

        let season = seriesObj.seasons.find((s: any) => s.seasonNumber === seasonNum);
        if (!season) {
          season = { seasonNumber: seasonNum, episodes: [] };
          seriesObj.seasons.push(season);
          seriesObj.seasons.sort((a: any, b: any) => a.seasonNumber - b.seasonNumber);
        }
        if (!season.episodes.some((ep: any) => ep.episodeNumber === episodeNum)) {
          season.episodes.push({
            id: `ep-${seasonNum}-${episodeNum}-${chNo}`,
            episodeNumber: episodeNum,
            title: cleanTitle,
            streamUrl,
            streamHeaders: itemHeaders || undefined,
            duration: 2700,
          });
          season.episodes.sort((a: any, b: any) => a.episodeNumber - b.episodeNumber);
        }
      } else {
        const isMovie =
          lowerGroup.includes('movie') ||
          lowerGroup.includes('vod') ||
          lowerGroup.includes('cinema') ||
          lowerGroup.includes('film') ||
          lowerGroup.includes('pelicula') ||
          lowerUrl.includes('/movie/') ||
          lowerUrl.endsWith('.mp4') ||
          lowerUrl.endsWith('.mkv') ||
          lowerUrl.endsWith('.avi');

        if (isMovie) {
          movies.push({
            id: `vod-${chNo}-${Math.random().toString(36).substring(2, 7)}`,
            title: cleanTitle,
            type: 'movie',
            poster: tvgLogo || undefined,
            backdrop: tvgLogo || undefined,
            genre: groupTitle,
            streamUrl,
            streamHeaders: itemHeaders || undefined,
            year: extractYear(cleanTitle) || '2024',
            rating: 8.2,
            duration: 7200,
          });
        } else {
          const lowerCombo = lowerTitle + ' ' + lowerGroup;
          let resolution = '1080p';
          let hdr = 'SDR';
          let codec = 'H.264 / AVC';
          let bitrateKbps = 6400;
          let fps = 50;

          if (lowerCombo.includes('4k') || lowerCombo.includes('uhd') || lowerCombo.includes('2160p')) {
            resolution = '4K';
            codec = 'HEVC / H.265';
            bitrateKbps = 18500;
            fps = 60;
          } else if (lowerCombo.includes('720p') || lowerCombo.includes('sd')) {
            resolution = '720p';
            bitrateKbps = 3600;
          }

          if (lowerCombo.includes('hdr') || lowerCombo.includes('hdr10')) hdr = 'HDR10';
          else if (lowerCombo.includes('dolby vision') || lowerCombo.includes('dv')) hdr = 'DolbyVision';
          else if (lowerCombo.includes('hlg')) hdr = 'HLG';

          const num = tvgChno ? parseInt(tvgChno, 10) : chNo;
          channels.push({
            id: `ch-${tvgId || ''}-${num}-${chNo}`,
            num: isNaN(num) ? chNo : num,
            name: cleanTitle,
            logo: tvgLogo || undefined,
            group: groupTitle.trim(),
            streamUrl: streamUrl.trim(),
            streamHeaders: itemHeaders || undefined,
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
          groupsSet.add(groupTitle.trim());
        }
      }

      chNo++;
      currentExtinf = null;
      currentHeaders = null;

      if (chNo % 2000 === 0) {
        const elapsed = Math.max(0.1, (Date.now() - startTime) / 1000);
        self.postMessage({
          type: 'PROGRESS',
          parsedCount: channels.length,
          channelsCount: channels.length,
          moviesCount: movies.length,
          seriesCount: seriesMap.size,
          speedLinesPerSec: Math.round(i / elapsed),
          percent: Math.min(99, Math.round((i / totalLines) * 100)),
        });
      }
    }
  }

  self.postMessage({
    type: 'COMPLETE',
    channels,
    movies,
    series: Array.from(seriesMap.values()),
    groups: Array.from(groupsSet).sort(),
  });
};
