import { AppSettings, Channel, VodItem } from '../types/iptv';

export const DEFAULT_ADULT_CATEGORIES: string[] = [
  'Adult',
  '18+',
  '+18',
  'XXX',
  'For Adults',
  'Porn',
  'Erotic',
  'NSFW',
  'Territur',
  'Të rritur',
];

export const DEFAULT_ADULT_VOD_GENRES: string[] = [
  'Adult',
  '18+',
  'XXX',
  'Porn',
  'Erotic',
];

const ADULT_WORD_REGEX =
  /\b(xxx|porn|porno|erotic|erotika|nsfw|playboy|brazzers|hustler|penthouse|dorcel|redlight|babestation|vivid|bangbros|xvideos|xnxx|onlyfans)\b/i;

export function isIntrinsicAdultText(text?: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const lower = text.toLowerCase();
  if (
    lower.includes('18+') ||
    lower.includes('+18') ||
    lower.includes('adult') ||
    lower.includes('for adults') ||
    lower.includes('territur') ||
    lower.includes('të rritur') ||
    lower.includes('te rritur')
  ) {
    return true;
  }
  return ADULT_WORD_REGEX.test(lower);
}

export function isCategoryLocked(
  groupName: string | undefined,
  settings?: AppSettings,
  unlockedGroups?: ReadonlySet<string>
): boolean {
  if (!settings?.parentalControlActive || !groupName) return false;
  const g = groupName.trim();
  if (!g) return false;
  if (unlockedGroups?.has(g) || unlockedGroups?.has(groupName)) return false;

  if (isIntrinsicAdultText(g)) return true;

  const lower = g.toLowerCase();
  const lockedList = Array.isArray(settings.lockedCategories) ? settings.lockedCategories : [];
  return lockedList.some((k) => typeof k === 'string' && k.trim().length > 0 && lower.includes(k.trim().toLowerCase()));
}

export function isChannelLocked(
  ch: Channel | null | undefined,
  settings?: AppSettings,
  unlockedGroups?: ReadonlySet<string>
): boolean {
  if (!ch || !settings?.parentalControlActive) return false;

  const explicitlyLockedById =
    Array.isArray(settings.lockedChannelIds) && settings.lockedChannelIds.includes(ch.id);
  if (explicitlyLockedById) return true;

  const g = (ch.group || 'General').trim() || 'General';
  if (unlockedGroups?.has(g) || (ch.group && unlockedGroups?.has(ch.group))) {
    return false;
  }

  if (Boolean(ch.isAdult)) return true;
  if (isIntrinsicAdultText(ch.name)) return true;
  if (isCategoryLocked(g, settings, unlockedGroups)) return true;

  return false;
}

export function vodSessionKey(id: string): string {
  return `vod:${id}`;
}

export function isChannelCategoryHidden(ch: Channel | null | undefined, settings?: AppSettings): boolean {
  if (!ch || !settings?.hiddenCategoriesByPlaylist) return false;
  const playlistId = (ch.sourceId || 'default-curated').trim() || 'default-curated';
  const group = (ch.group || 'General').trim() || 'General';
  const hiddenGroups = settings.hiddenCategoriesByPlaylist[playlistId];
  return Array.isArray(hiddenGroups) && hiddenGroups.some(
    (hidden) => typeof hidden === 'string' && hidden.trim().toLowerCase() === group.toLowerCase()
  );
}

export function isVodLocked(
  vod: VodItem | null | undefined,
  settings?: AppSettings,
  unlockedGroups?: ReadonlySet<string>
): boolean {
  if (!vod || !settings?.parentalControlActive) return false;

  if (unlockedGroups?.has(vodSessionKey(vod.id))) return false;

  const group = (vod.group || '').trim();
  const genre = (vod.genre || '').trim();
  if (
    (group && unlockedGroups?.has(group)) ||
    (vod.group && unlockedGroups?.has(vod.group)) ||
    (genre && unlockedGroups?.has(genre)) ||
    (vod.genre && unlockedGroups?.has(vod.genre))
  ) {
    return false;
  }

  if (Boolean(vod.isAdult)) return true;
  if (isIntrinsicAdultText(vod.title)) return true;
  if (isIntrinsicAdultText(group)) return true;
  if (isIntrinsicAdultText(genre)) return true;

  const lockedVodGenres = Array.isArray(settings.lockedVodGenres) ? settings.lockedVodGenres : [];
  const lowerGroup = group.toLowerCase();
  const lowerGenre = genre.toLowerCase();
  return lockedVodGenres.some((k) => {
    if (typeof k !== 'string') return false;
    const kw = k.trim().toLowerCase();
    if (!kw) return false;
    return lowerGroup.includes(kw) || lowerGenre.includes(kw);
  });
}

export const ParentalService = {
  DEFAULT_ADULT_CATEGORIES,
  DEFAULT_ADULT_VOD_GENRES,
  isIntrinsicAdultText,
  isCategoryLocked,
  isChannelLocked,
  isChannelCategoryHidden,
  isVodLocked,
  vodSessionKey,
};
