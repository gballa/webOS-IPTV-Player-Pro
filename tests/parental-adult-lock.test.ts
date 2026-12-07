import test from 'node:test';
import assert from 'node:assert/strict';

import { StorageService, DEFAULT_SETTINGS } from '../src/services/StorageService';
import { ParentalService, DEFAULT_ADULT_CATEGORIES } from '../src/services/ParentalService';
import {
  buildQuickPickerGroups,
  filterQuickPickerChannels,
} from '../src/components/Player/ChannelQuickPicker';
import type { AppSettings, Channel, VodItem } from '../src/types/iptv';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('StorageService defaults parentalControlActive to true and upgrades legacy stored settings once', (t) => {
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const memStorage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: memStorage,
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prevStorage,
        configurable: true,
        writable: true,
      });
    }
  });

  // 1. Fresh install defaults
  assert.equal(DEFAULT_SETTINGS.parentalControlActive, true);
  assert.equal(DEFAULT_SETTINGS.adultLockMigratedV1, true);
  const fresh = StorageService.getSettings();
  assert.equal(fresh.parentalControlActive, true);
  assert.equal(fresh.adultLockMigratedV1, true);
  for (const cat of ['Adult', '18+', 'XXX', 'For Adults', 'Territur']) {
    assert.ok(
      fresh.lockedCategories?.includes(cat),
      `Expected default lockedCategories to include ${cat}`
    );
  }

  // 2. Legacy stored settings with parentalControlActive: false (and no adultLockMigratedV1)
  memStorage.setItem(
    'webos_iptv_settings_v1',
    JSON.stringify({
      theme: 'oled',
      parentalControlActive: false,
      lockedCategories: ['CustomLocked'],
      lockedVodGenres: ['CustomVod'],
    })
  );

  const upgraded = StorageService.getSettings();
  assert.equal(upgraded.parentalControlActive, true);
  assert.equal(upgraded.adultLockMigratedV1, true);
  assert.equal(upgraded.theme, 'oled');
  assert.ok(upgraded.lockedCategories?.includes('CustomLocked'));
  assert.ok(upgraded.lockedCategories?.includes('Adult'));
  assert.ok(upgraded.lockedCategories?.includes('18+'));
  assert.ok(upgraded.lockedCategories?.includes('Territur'));
  assert.ok(upgraded.lockedVodGenres?.includes('18+'));

  // Verify migration was persisted so user can later explicitly disable it if PIN-unlocked
  const persistedRaw = JSON.parse(memStorage.getItem('webos_iptv_settings_v1') || '{}');
  assert.equal(persistedRaw.adultLockMigratedV1, true);
  assert.equal(persistedRaw.parentalControlActive, true);

  StorageService.saveSettings({ ...upgraded, parentalControlActive: false });
  assert.equal(StorageService.getSettings().parentalControlActive, false);
});

test('ParentalService locks Adult/18+/XXX/For Adults/Territur/isAdult channels, categories, and VODs until unlocked', () => {
  const settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    parentalControlActive: true,
    lockedCategories: [...DEFAULT_ADULT_CATEGORIES],
    lockedChannelIds: ['ch-manual-lock'],
  };

  // Categories
  assert.equal(ParentalService.isCategoryLocked('Adult 18+', settings), true);
  assert.equal(ParentalService.isCategoryLocked('XXX Premium', settings), true);
  assert.equal(ParentalService.isCategoryLocked('For Adults', settings), true);
  assert.equal(ParentalService.isCategoryLocked('Kanale për të rritur', settings), true);
  assert.equal(ParentalService.isCategoryLocked('Territur', settings), true);
  assert.equal(ParentalService.isCategoryLocked('Sports UHD', settings), false);

  // Channels
  const adultGroupCh: Channel = {
    id: 'ch-1',
    num: 101,
    name: 'Late Night',
    group: 'Adult 18+',
    streamUrl: 'http://x/1.m3u8',
  };
  const adultTitleCh: Channel = {
    id: 'ch-2',
    num: 102,
    name: 'Cinema [18+] After Dark',
    group: 'General',
    streamUrl: 'http://x/2.m3u8',
  };
  const adultFlagCh: Channel = {
    id: 'ch-3',
    num: 103,
    name: 'Private Feed',
    group: 'General',
    streamUrl: 'http://x/3.m3u8',
    isAdult: true,
  };
  const safeCh: Channel = {
    id: 'ch-4',
    num: 104,
    name: 'BBC News HD',
    group: 'News',
    streamUrl: 'http://x/4.m3u8',
  };

  assert.equal(ParentalService.isChannelLocked(adultGroupCh, settings), true);
  assert.equal(ParentalService.isChannelLocked(adultTitleCh, settings), true);
  assert.equal(ParentalService.isChannelLocked(adultFlagCh, settings), true);
  assert.equal(ParentalService.isChannelLocked(safeCh, settings), false);

  // Unlocking the group unlocks channels in that group (unless individually locked)
  const unlocked = new Set<string>(['Adult 18+']);
  assert.equal(ParentalService.isCategoryLocked('Adult 18+', settings, unlocked), false);
  assert.equal(ParentalService.isChannelLocked(adultGroupCh, settings, unlocked), false);
  assert.equal(ParentalService.isChannelLocked(adultTitleCh, settings, unlocked), true);

  // VOD
  const adultVod: VodItem = {
    id: 'v-1',
    title: 'After Midnight XXX',
    type: 'movie',
    group: 'Movies',
    streamUrl: 'http://x/v1.mp4',
  };
  const safeVod: VodItem = {
    id: 'v-2',
    title: 'Planet Earth',
    type: 'movie',
    group: 'Documentaries',
    streamUrl: 'http://x/v2.mp4',
  };
  assert.equal(ParentalService.isVodLocked(adultVod, settings), true);
  assert.equal(ParentalService.isVodLocked(safeVod, settings), false);
});

test('ChannelQuickPicker excludes locked 18+ channels from ALL and FAVORITES while locked', () => {
  const settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    parentalControlActive: true,
    hideLockedContent: false,
    lockedCategories: [...DEFAULT_ADULT_CATEGORIES],
  };

  const channels: Channel[] = [
    { id: 'c1', num: 1, name: 'News 24', group: 'News', streamUrl: 'http://x/1.m3u8' },
    { id: 'c2', num: 2, name: 'Redlight HD', group: 'Adult 18+', streamUrl: 'http://x/2.m3u8', isAdult: true },
    { id: 'c3', num: 3, name: 'Sports 1', group: 'Sports', streamUrl: 'http://x/3.m3u8' },
  ];

  const built = buildQuickPickerGroups({
    channels,
    favoriteIds: ['c1', 'c2'],
    settings,
  });

  // ALL and FAVORITES counts exclude locked c2 even when hideLockedContent is false
  assert.equal(built.counts.get('ALL'), 2);
  assert.equal(built.counts.get('FAVORITES'), 1);

  const allList = filterQuickPickerChannels({
    channels,
    selectedGroup: 'ALL',
    favSet: built.favSet,
    settings,
  });
  assert.deepEqual(
    allList.map((c) => c.id),
    ['c1', 'c3']
  );

  const favList = filterQuickPickerChannels({
    channels,
    selectedGroup: 'FAVORITES',
    favSet: built.favSet,
    settings,
  });
  assert.deepEqual(
    favList.map((c) => c.id),
    ['c1']
  );

  const lockedGroupList = filterQuickPickerChannels({
    channels,
    selectedGroup: 'Adult 18+',
    favSet: built.favSet,
    settings,
  });
  assert.deepEqual(lockedGroupList, []);

  // Once Adult 18+ is unlocked in session, c2 becomes accessible
  const unlocked = new Set<string>(['Adult 18+']);
  const unlockedGroupList = filterQuickPickerChannels({
    channels,
    selectedGroup: 'Adult 18+',
    favSet: built.favSet,
    settings,
    unlockedGroups: unlocked,
  });
  assert.deepEqual(
    unlockedGroupList.map((c) => c.id),
    ['c2']
  );
});
