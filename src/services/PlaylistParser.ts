import { Channel, StreamHttpHeaders } from '../types/iptv';
import { JsonPortalService } from './JsonPortalService';

export interface ParseResult {
  channels: Channel[];
  groups: string[];
}

/**
 * Normalizes a raw group/category title from Xtream Codes or M3U playlists
 * into a clean, readable 10-foot TV sidebar category name.
 */
export function normalizeGroupName(rawGroup: string | null | undefined): string {
  if (!rawGroup) return '';
  let g = rawGroup
    .replace(/^["'\s|•\-:]+|["'\s|•\-:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!g || g === '""' || g === "''" || /^undefined|null|none|n\/a$/i.test(g)) {
    return '';
  }

  // Handle semicolon-separated M3U group-title values (e.g. "Kids;Family" -> "Kids & Family", "News;General" -> "News")
  if (g.includes(';')) {
    const parts = g
      .split(';')
      .map((p) => p.trim())
      .filter((p) => p && !/^general|other|undefined$/i.test(p));
    if (parts.length === 0) return 'General';
    if (parts.length === 1) {
      g = parts[0];
    } else {
      g = `${parts[0]} & ${parts[1]}`;
    }
  }

  // Capitalize all-lowercase single/multi-word categories (e.g. "news" -> "News", "kids & family" -> "Kids & Family")
  if (g === g.toLowerCase()) {
    g = g.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  }

  return g;
}

/**
 * Intelligently infers a channel category/group when an Xtream or M3U item
 * lacks an explicit group-title / category_id, using common IPTV prefix conventions
 * (e.g. "UK | Sky Sports", "[US] CNN", "|AL| Top Channel", "DE: ZDF") or title keywords.
 */
export function inferChannelGroup(channelName: string, fallback = 'General'): string {
  const clean = (channelName || '').trim();
  if (!clean) return fallback;

  // 1. Bracketed or piped prefix: "[UK] Sky News", "|AL| Top Channel", "(DE) Das Erste"
  const bracketMatch = clean.match(/^(?:\[([^\]|]{2,24})\]|\|([^|]{2,24})\|| list\s*[:-]\s*([^\s]+))\s*/i);
  if (bracketMatch) {
    const prefix = normalizeGroupName(bracketMatch[1] || bracketMatch[2] || bracketMatch[3]);
    if (prefix) return prefix;
  }

  // 2. Delimiter prefix: "UK | Sky Sports", "US : NBC", "AL - Klan HD", "VIP / HBO"
  const delimMatch = clean.match(/^([A-Za-z0-9 &+]{2,24}?)\s*(?:\||:|—|–|\s-\s)\s+.+/);
  if (delimMatch) {
    const candidate = normalizeGroupName(delimMatch[1]);
    if (candidate && !/^(ch|channel|live|tv|hd|fhd|uhd|4k|sd|\d+)$/i.test(candidate)) {
      return candidate;
    }
  }

  // 3. Keyword-based semantic category classification
  const lower = clean.toLowerCase();
  if (/\b(news|cnn|bbc world|euronews|al jazeera|sky news|fox news|cnbc|bloomberg|france 24|dw )\b/.test(lower)) {
    return 'News';
  }
  if (/\b(sport|sports|espn|bein|dazn|sky sport|eurosport|premier league|ufc|nba|nfl|f1|fifa| tennis|golf|racing)\b/.test(lower)) {
    return 'Sports';
  }
  if (/\b(kids|cartoon|disney|nick|nickelodeon|boomerang|baby|junior|family|cbeebies|pbs kids|anime|animation)\b/.test(lower)) {
    return 'Kids & Family';
  }
  if (/\b(movie|movies|cinema|film|hbo|cinemax|showtime|starz|sky cinema|paramount|tcm|box office)\b/.test(lower)) {
    return 'Cinema & VOD';
  }
  if (/\b(discovery|nat geo|national geographic|animal planet|history|science|nasa|docu|documentary|nature|smithsonian)\b/.test(lower)) {
    return 'Science & Nature';
  }
  if (/\b(music|mtv|vh1|vevo|trace|mezz|stingray|concert|radio|hits)\b/.test(lower)) {
    return 'Music';
  }
  if (/\b(4k|uhd|2160p|hdr)\b/.test(lower)) {
    return 'UHD & 4K';
  }

  return fallback;
}

export class PlaylistParser {
  /**
   * Fast M3U/M3U8 parser optimized for low-memory webOS environments.
   * Supports #EXTINF attributes (group-title, tvg-group, group, category) and #EXTGRP lines.
   */
  static parseM3U(content: string, startChannelNumber = 1): ParseResult {
    const lines = content.split(/\r?\n/);
    const channels: Channel[] = [];
    const groupsSet = new Set<string>();

    let currentExtinf: string | null = null;
    let currentExtGrp: string | null = null;
    let currentHeaders: StreamHttpHeaders | undefined = undefined;
    let chNo = startChannelNumber;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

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
        // Stream URL found for the previous EXTINF
        const channel = this.parseChannelLine(
          currentExtinf,
          line,
          chNo,
          currentExtGrp,
          currentHeaders
        );
        if (channel) {
          channels.push(channel);
          groupsSet.add(channel.group);
          chNo++;
        }
        currentExtinf = null;
        currentExtGrp = null;
        currentHeaders = undefined;
      }
    }

    return {
      channels,
      groups: Array.from(groupsSet),
    };
  }

  private static parseChannelLine(
    extinf: string,
    streamUrl: string,
    fallbackNum: number,
    extGrp?: string | null,
    directiveHeaders?: StreamHttpHeaders
  ): Channel | null {
    try {
      // Extract tvg-name or trailing channel title
      const commaIdx = extinf.indexOf(',');
      const rawTitle = commaIdx !== -1 ? extinf.substring(commaIdx + 1).trim() : 'Channel ' + fallbackNum;

      // Extract attributes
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
      const catchupSource = this.extractAttribute(extinf, 'catchup-source');

      const num = tvgChno ? parseInt(tvgChno, 10) : fallbackNum;

      // Detect resolution / HDR from name
      let resolution: Channel['resolution'] = '1080p';
      let hdr: Channel['hdr'] = 'SDR';

      const lower = (cleanTitle + ' ' + groupTitle).toLowerCase();
      if (lower.includes('4k') || lower.includes('uhd') || lower.includes('2160p')) {
        resolution = '4K';
      } else if (lower.includes('720p') || lower.includes('sd')) {
        resolution = '720p';
      }

      if (lower.includes('hdr') || lower.includes('hdr10')) {
        hdr = 'HDR10';
      } else if (lower.includes('hlg')) {
        hdr = 'HLG';
      } else if (lower.includes('dolby vision') || lower.includes('dv')) {
        hdr = 'DolbyVision';
      }

      const { cleanUrl, streamHeaders } = JsonPortalService.extractPipeHeadersFromUrl(
        streamUrl,
        directiveHeaders
      );
      const id = `ch-${tvgId || ''}-${num}-${Math.random().toString(36).substring(2, 7)}`;

      return {
        id,
        num: isNaN(num) ? fallbackNum : num,
        name: cleanTitle,
        logo: tvgLogo || undefined,
        group: groupTitle,
        streamUrl: cleanUrl,
        streamHeaders,
        epgId: tvgId || undefined,
        catchupDays: catchupDays ? parseInt(catchupDays, 10) : undefined,
        catchupSource: catchupSource || undefined,
        resolution,
        hdr,
        isFavorite: false,
      };
    } catch {
      return null;
    }
  }

  static extractAttribute(text: string, attrName: string): string | null {
    const quotedDouble = new RegExp(`${attrName}="([^"]*)"`, 'i');
    const matchDouble = text.match(quotedDouble);
    if (matchDouble !== null) {
      const val = matchDouble[1].trim();
      return val.length > 0 ? val : null;
    }

    const quotedSingle = new RegExp(`${attrName}='([^']*)'`, 'i');
    const matchSingle = text.match(quotedSingle);
    if (matchSingle !== null) {
      const val = matchSingle[1].trim();
      return val.length > 0 ? val : null;
    }

    // Unquoted attribute: attr=val (explicitly excluding quotes)
    const unquotedRegex = new RegExp(`${attrName}=([^\\s"',]+)`, 'i');
    const unquotedMatch = text.match(unquotedRegex);
    return unquotedMatch && unquotedMatch[1] ? unquotedMatch[1].trim() : null;
  }
}
