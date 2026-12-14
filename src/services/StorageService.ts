import { Channel, AppSettings, PlaylistSource, ReminderItem, AccentOption } from '../types/iptv';
import { DEFAULT_CHANNELS } from './DefaultChannels';
import { DEFAULT_PROXY_TRANSPORT } from './JsonPortalService';
import { DEFAULT_ADULT_CATEGORIES, DEFAULT_ADULT_VOD_GENRES } from './ParentalService';
import { detectSystemLocale, resolveSupportedLocale } from '../i18n/utils';

const CHANNELS_KEY = 'webos_iptv_channels_v1';
const PLAYLISTS_KEY = 'webos_iptv_playlists_v1';
const ONBOARDING_COMPLETED_KEY = 'webos_iptv_onboarding_completed_v1';
const SETTINGS_KEY = 'webos_iptv_settings_v1';
const FAVORITES_KEY = 'webos_iptv_favorites_v1';
const RECENT_KEY = 'webos_iptv_recent_channels_v1';
const REMINDERS_KEY = 'webos_iptv_reminders_v1';
const CUSTOM_CATEGORY_ORDER_KEY = 'webos_iptv_custom_cat_order_v1';
const LAST_LIVE_STATE_KEY = 'webos_iptv_last_live_state_v1';

export interface PersistedLiveCategoryState {
  selectedGroup: string;
  focusedChannelId?: string;
  focusedIndex: number;
  sortBy: 'default' | 'name' | 'quality';
}

export const ACCENT_OPTIONS: AccentOption[] = [
  {
    id: 'teal',
    label: 'Teal Pro',
    hex: '#00d2ff',
    rgb: '0, 210, 255',
    description: 'Signature webOS electric teal, maximum OLED contrast & vivid focus glow',
  },
  {
    id: 'emerald',
    label: 'Emerald Jade',
    hex: '#10b981',
    rgb: '16, 185, 129',
    description: 'Vibrant natural emerald green, crisp and easy on the eyes',
  },
  {
    id: 'blue',
    label: 'Ocean Electric',
    hex: '#3b82f6',
    rgb: '59, 130, 246',
    description: 'Deep high-definition sapphire blue for a cinematic experience',
  },
  {
    id: 'purple',
    label: 'Royal Violet',
    hex: '#a855f7',
    rgb: '168, 85, 247',
    description: 'Sophisticated amethyst glow popular in luxury TV interfaces',
  },
  {
    id: 'gold',
    label: 'Sunset Amber',
    hex: '#f59e0b',
    rgb: '245, 158, 11',
    description: 'Warm golden amber, ideal for nighttime and low-light living rooms',
  },
  {
    id: 'ruby',
    label: 'Crimson Ruby',
    hex: '#ef4444',
    rgb: '239, 68, 68',
    description: 'High-energy cinematic scarlet red with intense presence',
  },
  {
    id: 'pink',
    label: 'Neon Rose',
    hex: '#ec4899',
    rgb: '236, 72, 153',
    description: 'Punchy magenta glow with modern OLED luminescence',
  },
  {
    id: 'coral',
    label: 'Solar Coral',
    hex: '#f97316',
    rgb: '249, 115, 22',
    description: 'Bright citrus coral orange with high daytime visibility',
  },
];

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  fontScale: 1,
  uiDensity: 'comfortable',
  homeLayout: 'easy',
  playerEngine: 'native', // Default engine is Native HTML5 pipeline
  bufferSizeSec: 20,
  aggressiveBufferManagement: true,
  autoRecoveryRetries: 3,
  parentalPin: '0000',
  parentalControlActive: true,
  adultLockMigratedV1: true,
  lockedCategories: [...DEFAULT_ADULT_CATEGORIES],
  hiddenCategoriesByPlaylist: {},
  lockedVodGenres: [...DEFAULT_ADULT_VOD_GENRES],
  lockedChannelIds: [],
  hideLockedContent: false,
  sleepTimerMinutes: 0,
  lanPort: 8080,
  activeLanguage: 'en',
  showLivePreview: true,
  showStreamClock: true,
  streamClockPosition: 'top-right',
  streamClockStyle: 'minimal_sans',
  radioInterface: 'vinyl_studio',
  radioVisualizerActive: true,
  accentColor: 'teal',
  accentColorHex: '#00d2ff',
  accentColorRgb: '0, 210, 255',
  dnsProvider: 'cloudflare',
  primaryDns: '1.1.1.1',
  secondaryDns: '8.8.8.8',
  dohEndpoint: 'https://1.1.1.1/dns-query',
  dnsEnabled: true,
  dnsOverHttps: true,
  dnsStreamProxy: false,
  antiBlockMode: 'smart',
  customRelayUrl: '',
  streamUserAgent: 'tivimate',
  domainReplaceFrom: '',
  domainReplaceTo: '',
  proxyTransport: { ...DEFAULT_PROXY_TRANSPORT },
};

export class StorageService {
  static getChannels(): Channel[] {
    try {
      const raw = localStorage.getItem(CHANNELS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Fallback
    }
    return DEFAULT_CHANNELS;
  }

  static saveChannels(channels: Channel[]) {
    try {
      // Keep only up to 2,500 channels in synchronous localStorage snapshot (full 100K+ catalog lives in IndexedDB)
      const bounded = channels.slice(0, 2500);
      localStorage.setItem(CHANNELS_KEY, JSON.stringify(bounded));
    } catch (e) {
      console.warn('Storage quota exceeded, pruning channels', e);
    }
  }

  static getPlaylists(): PlaylistSource[] {
    try {
      const raw = localStorage.getItem(PLAYLISTS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return [
      {
        id: 'default-curated',
        name: 'Curated UHD & News Live',
        type: 'm3u_url',
        enabled: true,
        channelCount: DEFAULT_CHANNELS.length,
        lastUpdated: Date.now(),
      },
    ];
  }

  static savePlaylists(playlists: PlaylistSource[]) {
    try {
      localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(playlists));
    } catch (e) {
      console.error('Failed to save playlists', e);
    }
  }

  static getSettings(): AppSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const baseLockedCats = Array.isArray(parsed.lockedCategories)
            ? parsed.lockedCategories.filter((c: unknown): c is string => typeof c === 'string')
            : [...DEFAULT_ADULT_CATEGORIES];
          const baseLockedVod = Array.isArray(parsed.lockedVodGenres)
            ? parsed.lockedVodGenres.filter((g: unknown): g is string => typeof g === 'string')
            : [...DEFAULT_ADULT_VOD_GENRES];
          const hiddenCategoriesByPlaylist =
            parsed.hiddenCategoriesByPlaylist &&
            typeof parsed.hiddenCategoriesByPlaylist === 'object' &&
            !Array.isArray(parsed.hiddenCategoriesByPlaylist)
              ? Object.fromEntries(
                  Object.entries(parsed.hiddenCategoriesByPlaylist).map(([playlistId, groups]) => [
                    playlistId,
                    Array.isArray(groups)
                      ? [...new Set(groups.filter((group): group is string => typeof group === 'string' && group.trim().length > 0))]
                      : [],
                  ])
                )
              : {};

          const needsAdultMigration = parsed.adultLockMigratedV1 !== true;
          const mergedLockedCats = needsAdultMigration
            ? Array.from(new Set([...baseLockedCats, ...DEFAULT_ADULT_CATEGORIES]))
            : baseLockedCats;
          const mergedLockedVod = needsAdultMigration
            ? Array.from(new Set([...baseLockedVod, ...DEFAULT_ADULT_VOD_GENRES]))
            : baseLockedVod;

          const validRadioStyles = ['vinyl_studio', 'spectrum_pulse', 'analog_tuner', 'minimal_zen'];
          const validClockStyles = ['minimal_sans', 'cinema_mono', 'editorial_serif', 'thin_oled'];
          const resolved: AppSettings = {
            ...DEFAULT_SETTINGS,
            ...parsed,
            streamClockStyle: validClockStyles.includes(parsed.streamClockStyle)
              ? parsed.streamClockStyle
              : DEFAULT_SETTINGS.streamClockStyle,
            radioInterface: validRadioStyles.includes(parsed.radioInterface)
              ? parsed.radioInterface
              : DEFAULT_SETTINGS.radioInterface,
            radioVisualizerActive:
              typeof parsed.radioVisualizerActive === 'boolean'
                ? parsed.radioVisualizerActive
                : true,
            parentalControlActive: needsAdultMigration ? true : Boolean(parsed.parentalControlActive),
            adultLockMigratedV1: true,
            activeLanguage: parsed.activeLanguage
              ? resolveSupportedLocale(parsed.activeLanguage)
              : detectSystemLocale(),
            lockedCategories: mergedLockedCats,
            lockedVodGenres: mergedLockedVod,
            hiddenCategoriesByPlaylist,
            proxyTransport: {
              ...DEFAULT_PROXY_TRANSPORT,
              ...(parsed.proxyTransport && typeof parsed.proxyTransport === 'object'
                ? parsed.proxyTransport
                : {}),
              offlinePlaceholderPatterns: Array.isArray(
                parsed.proxyTransport?.offlinePlaceholderPatterns
              )
                ? parsed.proxyTransport.offlinePlaceholderPatterns.filter(
                    (p: unknown): p is string => typeof p === 'string' && p.trim().length > 0
                  )
                : DEFAULT_PROXY_TRANSPORT.offlinePlaceholderPatterns,
            },
          };

          if (needsAdultMigration) {
            try {
              localStorage.setItem(SETTINGS_KEY, JSON.stringify(resolved));
            } catch {
              // ignore storage write failures
            }
          }

          return resolved;
        }
      }
    } catch {
      // ignore
    }
    return {
      ...DEFAULT_SETTINGS,
      activeLanguage: detectSystemLocale(),
    };
  }

  static saveSettings(settings: AppSettings) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {
      console.error('Failed to save settings', e);
    }
  }

  private static hasUserPlaylistStored(): boolean {
    try {
      const raw = localStorage.getItem(PLAYLISTS_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return (
        Array.isArray(parsed) &&
        parsed.some((p: PlaylistSource) => p && p.id !== 'default-curated')
      );
    } catch {
      return false;
    }
  }

  static getFavoriteIds(): string[] {
    const hasRealPlaylist = this.hasUserPlaylistStored();
    try {
      const raw = localStorage.getItem(FAVORITES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter((id): id is string => typeof id === 'string');
          if (hasRealPlaylist) {
            const defaultIds = new Set(DEFAULT_CHANNELS.map((c) => c.id));
            return valid.filter((id) => !defaultIds.has(id));
          }
          return valid;
        }
      }
    } catch {
      // ignore
    }
    if (hasRealPlaylist) {
      return [];
    }
    return DEFAULT_CHANNELS.filter((c) => c.isFavorite).map((c) => c.id);
  }

  static saveFavoriteIds(ids: string[]): void {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(ids));
    } catch {
      // ignore
    }
  }

  static getCustomCategoryOrder(): string[] {
    try {
      const raw = localStorage.getItem(CUSTOM_CATEGORY_ORDER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((g): g is string => typeof g === 'string' && g.length > 0);
        }
      }
    } catch {
      // ignore
    }
    return [];
  }

  static saveCustomCategoryOrder(order: string[]): void {
    try {
      const cleaned = Array.isArray(order)
        ? order.filter((g): g is string => typeof g === 'string' && g.length > 0)
        : [];
      localStorage.setItem(CUSTOM_CATEGORY_ORDER_KEY, JSON.stringify(cleaned));
    } catch {
      // ignore
    }
  }

  static saveRecentChannelIds(ids: string[]): void {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(ids));
    } catch {
      // ignore
    }
  }

  static toggleFavorite(channelId: string): string[] {
    const favs = this.getFavoriteIds();
    const idx = favs.indexOf(channelId);
    let updated: string[];
    if (idx !== -1) {
      updated = favs.filter(id => id !== channelId);
    } else {
      updated = [...favs, channelId];
    }
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
    return updated;
  }

  static getRecentChannelIds(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return [];
  }

  static addRecentChannel(channelId: string) {
    try {
      const recents = this.getRecentChannelIds().filter(id => id !== channelId);
      recents.unshift(channelId);
      localStorage.setItem(RECENT_KEY, JSON.stringify(recents.slice(0, 20)));
    } catch {
      // ignore
    }
  }

  static getReminders(): ReminderItem[] {
    try {
      const raw = localStorage.getItem(REMINDERS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return [];
  }

  static addReminder(reminder: ReminderItem) {
    const list = this.getReminders().filter(r => r.id !== reminder.id);
    list.push(reminder);
    try {
      localStorage.setItem(REMINDERS_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  }

  static removeReminder(id: string) {
    const list = this.getReminders().filter(r => r.id !== id);
    try {
      localStorage.setItem(REMINDERS_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  }

  /**
   * Returns true once the user has completed or skipped first-run playlist setup,
   * or already has a non-default playlist stored locally.
   */
  static isOnboardingCompleted(): boolean {
    try {
      if (localStorage.getItem(ONBOARDING_COMPLETED_KEY) === 'true') {
        return true;
      }
      const raw = localStorage.getItem(PLAYLISTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.some((p: PlaylistSource) => p && p.id !== 'default-curated')) {
          return true;
        }
      }
    } catch {
      // ignore storage errors on restricted origins
    }
    return false;
  }

  static setOnboardingCompleted(completed = true): void {
    try {
      if (completed) {
        localStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
      } else {
        localStorage.removeItem(ONBOARDING_COMPLETED_KEY);
      }
    } catch {
      // ignore
    }
  }

  static getLastLiveCategoryState(): PersistedLiveCategoryState | null {
    try {
      const raw = localStorage.getItem(LAST_LIVE_STATE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const selectedGroup =
        typeof parsed.selectedGroup === 'string' && parsed.selectedGroup.trim()
          ? parsed.selectedGroup.trim()
          : 'ALL';
      const sortBy =
        parsed.sortBy === 'name' || parsed.sortBy === 'quality' ? parsed.sortBy : 'default';
      const focusedIndex =
        typeof parsed.focusedIndex === 'number' && Number.isFinite(parsed.focusedIndex) && parsed.focusedIndex >= 0
          ? Math.floor(parsed.focusedIndex)
          : 0;
      const focusedChannelId =
        typeof parsed.focusedChannelId === 'string' && parsed.focusedChannelId.trim()
          ? parsed.focusedChannelId
          : undefined;
      return { selectedGroup, focusedChannelId, focusedIndex, sortBy };
    } catch {
      return null;
    }
  }

  static saveLastLiveCategoryState(state: PersistedLiveCategoryState): void {
    try {
      localStorage.setItem(LAST_LIVE_STATE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }
}
