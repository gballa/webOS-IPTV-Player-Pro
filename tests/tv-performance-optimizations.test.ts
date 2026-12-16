import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import { XtreamService } from '../src/services/XtreamService';
import { stampCatalogWithSourceId } from '../src/services/PlaylistCatalogService';
import { StorageService } from '../src/services/StorageService';
import { DEFAULT_CHANNELS } from '../src/services/DefaultChannels';
import { DnsService } from '../src/services/DnsService';
import {
  PlaybackEngine,
  supportsNativeHlsPlayback,
  selectInitialStreamEngine,
  computeWebOsHlsBufferConfig,
  isWebOsTvRuntime,
} from '../src/services/PlaybackEngine';
import {
  RemoteController,
  DIRECTIONAL_REPEAT_MIN_MS,
  RemoteEvent,
} from '../src/services/RemoteController';
import {
  MAX_FAILED_LOGO_CACHE,
  markFailedLogoUrl,
  isFailedLogoUrl,
  clearFailedLogoCache,
  getFailedLogoCacheSize,
  resolveChannelLogoSrc,
} from '../src/components/Common/ChannelLogo';
import {
  buildProgramsByChannelMap,
  buildChannelIndexMap,
  isGenuineGuideProgram,
  filterGenuineEpgPrograms,
} from '../src/components/Epg/EpgGuide';
import {
  isGenuineEpgProgram,
  cleanEpgDescription,
  buildTodaySchedule,
  resolveRestoredChannelBrowserState,
} from '../src/components/LiveTv/ChannelBrowser';
import {
  normalizeQuickPickerGroup,
  buildQuickPickerGroups,
  filterQuickPickerChannels,
  resolveInitialQuickPickerState,
} from '../src/components/Player/ChannelQuickPicker';
import {
  RADIO_INTERFACE_OPTIONS,
  isRadioStreamChannel,
  computeStationFmFrequency,
} from '../src/components/Player/RadioStageView';
import { MAX_VIRTUAL_DOM_NODES } from '../src/components/Common/VirtualList';
import { computeCompanionPollDelayMs } from '../src/App';
import type {
  AppSettings,
  Channel,
  PlaylistSource,
  Program,
  PlaybackStatus,
  StreamMetrics,
} from '../src/types/iptv';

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

test('XtreamService preserves authentic server liveCategoryOrder and exact stream array order', async (t) => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const action = u.searchParams.get('action');
    res.setHeader('Content-Type', 'application/json');

    if (action === 'get_live_categories') {
      res.end(
        JSON.stringify([
          { category_id: '30', category_name: 'VIP Sports UHD' },
          { category_id: '10', category_name: 'UK Entertainment' },
          { category_id: '20', category_name: 'Global News' },
        ])
      );
      return;
    }

    if (action === 'get_live_streams') {
      // Non-monotonic `num` sequence: must NOT be sorted by `a.num - b.num`
      res.end(
        JSON.stringify([
          { stream_id: 901, num: 500, name: 'Sky Sports Main Event 4K', category_id: '30' },
          { stream_id: 102, num: 12, name: 'BBC One HD', category_id: '10' },
          { stream_id: 405, num: 88, name: 'World News Live', category_id: '20' },
        ])
      );
      return;
    }

    res.end('[]');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => server.close());

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const svc = new XtreamService({ host: `http://127.0.0.1:${port}`, user: 'bob', pass: 'pw123' });

  const liveRes = await svc.getLiveStreamsWithCategories();
  assert.deepEqual(liveRes.categoryOrder, ['VIP Sports UHD', 'UK Entertainment', 'Global News']);
  assert.deepEqual(
    liveRes.channels.map((c) => c.num),
    [500, 12, 88],
    'Live channels must keep exact provider order rather than re-sorting by channel number'
  );
  assert.deepEqual(
    liveRes.channels.map((c) => c.group),
    ['VIP Sports UHD', 'UK Entertainment', 'Global News']
  );

  const catalog = await svc.fetchFullCatalog();
  assert.deepEqual(catalog.liveCategoryOrder, ['VIP Sports UHD', 'UK Entertainment', 'Global News']);

  const stamped = stampCatalogWithSourceId(catalog, 'xtream-test');
  assert.deepEqual(stamped.liveCategoryOrder, ['VIP Sports UHD', 'UK Entertainment', 'Global News']);
  assert.equal(stamped.channels[0].id, 'xtream-test:xtream-live-901');
});

test('StorageService enforces zero dummy favorites for user playlists and persists custom category order', (t) => {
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

  // 1. Before any user playlist exists, curated defaults are allowed
  const initialFavs = StorageService.getFavoriteIds();
  assert.ok(initialFavs.length > 0);

  // 2. Once a real user playlist is stored, unset favorites must default to [] (zero dummy count)
  StorageService.savePlaylists([
    {
      id: 'xtream-user-1',
      name: 'My Provider',
      type: 'xtream',
      enabled: true,
    },
  ]);
  assert.deepEqual(StorageService.getFavoriteIds(), []);

  // 3. Stale DEFAULT_CHANNELS sample IDs mixed into saved favorites are stripped automatically
  const sampleId = DEFAULT_CHANNELS[0].id;
  StorageService.saveFavoriteIds([sampleId, 'xtream-user-1:xtream-live-901']);
  assert.deepEqual(StorageService.getFavoriteIds(), ['xtream-user-1:xtream-live-901']);

  // 4. Custom category Move order round-trips cleanly
  assert.deepEqual(StorageService.getCustomCategoryOrder(), []);
  StorageService.saveCustomCategoryOrder(['Sports', '', 'Cinema 4K', 'News']);
  assert.deepEqual(StorageService.getCustomCategoryOrder(), ['Sports', 'Cinema 4K', 'News']);
});

test('EpgGuide O(1) pre-indexing and adaptive companion polling backoff behave deterministically', () => {
  const unsortedPrograms: Program[] = [
    { id: 'p3', channelId: 'ch-1', title: 'Late Show', description: '', start: 3000, end: 4000 },
    { id: 'p1', channelId: 'ch-1', title: 'Morning News', description: '', start: 1000, end: 2000 },
    { id: 'p2', channelId: 'ch-1', title: 'Midday', description: '', start: 2000, end: 3000 },
    { id: 'p4', channelId: 'ch-2', title: 'Live Match', description: '', start: 1500, end: 3500 },
  ];

  const byChannel = buildProgramsByChannelMap(unsortedPrograms);
  assert.deepEqual(
    byChannel.get('ch-1')?.map((p) => p.id),
    ['p1', 'p2', 'p3']
  );
  assert.deepEqual(
    byChannel.get('ch-2')?.map((p) => p.id),
    ['p4']
  );

  const channels: Channel[] = Array.from({ length: 2500 }, (_, idx) => ({
    id: `ch-${idx}`,
    num: idx + 1,
    name: `Channel ${idx + 1}`,
    group: 'General',
    streamUrl: `http://example.com/${idx}.m3u8`,
  }));
  const indexMap = buildChannelIndexMap(channels);
  assert.equal(indexMap.get('ch-0'), 0);
  assert.equal(indexMap.get('ch-2499'), 2499);
  assert.equal(indexMap.get('missing'), undefined);

  // Companion poller adaptive cadence
  assert.equal(computeCompanionPollDelayMs({ online: true, isFullscreenPlayer: false }), 2500);
  assert.equal(
    computeCompanionPollDelayMs({ online: true, isFullscreenPlayer: false, hasPendingJob: true }),
    1500
  );
  assert.equal(computeCompanionPollDelayMs({ online: false, isFullscreenPlayer: false }), 10000);
  assert.equal(
    computeCompanionPollDelayMs({ online: true, isFullscreenPlayer: true, activePhoneCount: 0 }),
    10000
  );
  assert.equal(
    computeCompanionPollDelayMs({ online: true, isFullscreenPlayer: true, activePhoneCount: 1 }),
    2500
  );
  assert.equal(
    computeCompanionPollDelayMs({ online: true, isFullscreenPlayer: false, isHidden: true }),
    15000
  );
});

test('ChannelLogo bounded LRU failed-URL cache prevents repeat dead-URL resolution and caps memory at 2,000', (t) => {
  clearFailedLogoCache();
  t.after(() => clearFailedLogoCache());

  const brokenUrl = 'https://dead-cdn.example.com/logo-404.png';
  assert.equal(resolveChannelLogoSrc('Custom Regional TV', brokenUrl), brokenUrl);

  markFailedLogoUrl(brokenUrl);
  assert.equal(isFailedLogoUrl(brokenUrl), true);
  // Dead URL is skipped immediately in O(1), yielding null for crisp monogram fallback
  assert.equal(resolveChannelLogoSrc('Custom Regional TV', brokenUrl), null);

  // Known channel falls back to curated official logo when provider URL is marked dead
  const fallbackKnown = resolveChannelLogoSrc('BBC News', brokenUrl);
  assert.ok(fallbackKnown && fallbackKnown.includes('wikimedia.org'));

  // Enforce strict LRU bound of MAX_FAILED_LOGO_CACHE (2,000)
  clearFailedLogoCache();
  for (let i = 0; i < MAX_FAILED_LOGO_CACHE; i++) {
    markFailedLogoUrl(`https://cdn.example.com/dead-${i}.png`);
  }
  assert.equal(getFailedLogoCacheSize(), MAX_FAILED_LOGO_CACHE);

  // Touch dead-0 so it becomes MRU, then insert 10 new URLs -> dead-1..dead-10 evicted, dead-0 retained
  markFailedLogoUrl('https://cdn.example.com/dead-0.png');
  for (let i = 0; i < 10; i++) {
    markFailedLogoUrl(`https://cdn.example.com/overflow-${i}.png`);
  }
  assert.equal(getFailedLogoCacheSize(), MAX_FAILED_LOGO_CACHE);
  assert.equal(isFailedLogoUrl('https://cdn.example.com/dead-0.png'), true);
  assert.equal(isFailedLogoUrl('https://cdn.example.com/dead-1.png'), false);
  assert.equal(isFailedLogoUrl('https://cdn.example.com/overflow-9.png'), true);
});

test('RemoteController coalesces held directional key-repeats at 50ms while keeping single taps and direction switches 0ms instant', (t) => {
  const listeners = new Map<string, Set<(ev: any) => void>>();
  let fakeNow = 1000;

  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  const prevPerfNow = performance.now;

  const mockWindow = {
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener(type: string, fn: (ev: any) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (ev: any) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string, ev: any) {
      listeners.get(type)?.forEach((fn) => fn(ev));
    },
  };

  (globalThis as any).window = mockWindow;
  (globalThis as any).document = {
    body: { tagName: 'BODY', contains: () => false },
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  performance.now = () => fakeNow;

  const controller = new RemoteController();
  t.after(() => {
    controller.destroy();
    performance.now = prevPerfNow;
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevDocument === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = prevDocument;
  });

  const received: string[] = [];
  controller.subscribe((ev: RemoteEvent) => {
    ev.stopDefaultNavigation?.();
    received.push(ev.action);
  });

  const fireKey = (type: 'keydown' | 'keyup', keyCode: number, repeat = false) => {
    let prevented = false;
    const ev = {
      keyCode,
      which: keyCode,
      repeat,
      preventDefault() {
        prevented = true;
      },
    };
    mockWindow.dispatch(type, ev);
    return prevented;
  };

  // Initial tap DOWN (keyCode 40) at t=1000 -> dispatches immediately
  assert.equal(fireKey('keydown', 40, false), true);
  assert.deepEqual(received, ['DOWN']);

  // Held auto-repeat DOWN 12ms later (< 50ms) -> coalesced, but preventDefault() still called!
  fakeNow = 1012;
  assert.equal(fireKey('keydown', 40, true), true);
  assert.deepEqual(received, ['DOWN']);

  // Held auto-repeat DOWN at t=1000 + DIRECTIONAL_REPEAT_MIN_MS -> dispatches cleanly
  fakeNow = 1000 + DIRECTIONAL_REPEAT_MIN_MS;
  assert.equal(fireKey('keydown', 40, true), true);
  assert.deepEqual(received, ['DOWN', 'DOWN']);

  // Immediate direction switch to UP (keyCode 38) only 5ms later -> 0ms instant!
  fakeNow += 5;
  assert.equal(fireKey('keydown', 38, true), true);
  assert.deepEqual(received, ['DOWN', 'DOWN', 'UP']);

  // Keyup resets repeat gate so rapid manual double-tap UP within 10ms is 0ms instant!
  fakeNow += 5;
  fireKey('keyup', 38, false);
  fakeNow += 5;
  fireKey('keydown', 38, false);
  assert.deepEqual(received, ['DOWN', 'DOWN', 'UP', 'UP']);
});

test('PlaybackEngine suppresses aborted-stream errors on teardown, guards out-of-order zaps, and avoids false Audio Only on 0x0 frames', async (t) => {
  const prevResolve = DnsService.resolveStreamUrl;
  const resolvers = new Map<string, (resolved: string) => void>();

  DnsService.resolveStreamUrl = (url: string) =>
    new Promise<string>((resolve) => {
      resolvers.set(url, resolve);
    });

  const statuses: { status: Exclude<PlaybackStatus, 'idle'>; err?: string }[] = [];
  let latestMetrics: StreamMetrics | null = null;

  const videoListeners = new Map<string, EventListener[]>();
  let srcAttr: string | null = null;
  let loadCalls = 0;
  let pauseCalls = 0;

  const mockVideo: any = {
    paused: false,
    ended: false,
    currentTime: 2,
    duration: Infinity,
    playbackRate: 1.0,
    videoWidth: 0,
    videoHeight: 0,
    buffered: { length: 1, end: () => 8 },
    error: { code: 4 },
    get src() {
      return srcAttr || '';
    },
    set src(val: string) {
      srcAttr = val;
    },
    get currentSrc() {
      return srcAttr || '';
    },
    hasAttribute(name: string) {
      return name === 'src' && srcAttr !== null;
    },
    getAttribute(name: string) {
      return name === 'src' ? srcAttr : null;
    },
    removeAttribute(name: string) {
      if (name === 'src') srcAttr = null;
    },
    pause() {
      pauseCalls++;
      this.paused = true;
    },
    load() {
      loadCalls++;
    },
    play() {
      this.paused = false;
      return Promise.resolve();
    },
    addEventListener(type: string, fn: EventListener) {
      if (!videoListeners.has(type)) videoListeners.set(type, []);
      videoListeners.get(type)!.push(fn);
    },
    removeEventListener(type: string, fn: EventListener) {
      const list = videoListeners.get(type);
      if (list) {
        videoListeners.set(
          type,
          list.filter((l) => l !== fn)
        );
      }
    },
    emit(type: string) {
      (videoListeners.get(type) || []).forEach((fn) => fn(new Event(type)));
    },
  };

  const engine = new PlaybackEngine(
    {
      onStatusChange: (status, err) => statuses.push({ status, err }),
      onMetricsUpdate: (m) => {
        latestMetrics = m;
      },
    },
    { playerEngine: 'native', bufferSizeSec: 20, aggressiveBufferManagement: true }
  );

  t.after(() => {
    engine.destroy();
    DnsService.resolveStreamUrl = prevResolve;
  });

  engine.attachVideo(mockVideo);

  // Rapid zap: start loading ch1, then immediately zap to ch2 before ch1 DNS resolves
  const p1 = engine.loadStream('https://cdn.example.com/live/ch1.m3u8');
  const p2 = engine.loadStream('https://cdn.example.com/live/ch2.m3u8');

  // Resolve ch2 FIRST, then resolve stale ch1 AFTER
  resolvers.get('https://cdn.example.com/live/ch2.m3u8')?.('https://cdn.example.com/live/ch2-resolved.m3u8');
  await p2;
  assert.equal(mockVideo.src, 'https://cdn.example.com/live/ch2-resolved.m3u8');

  resolvers.get('https://cdn.example.com/live/ch1.m3u8')?.('https://cdn.example.com/live/ch1-stale.m3u8');
  await p1;
  assert.equal(
    mockVideo.src,
    'https://cdn.example.com/live/ch2-resolved.m3u8',
    'Stale async DNS resolution from previous zap must never overwrite active channel'
  );

  // Pre-decode 0x0 videoWidth/videoHeight on a video channel must NOT be classified as Audio Only
  await new Promise((r) => setTimeout(r, 1050));
  assert.ok(latestMetrics, '1Hz metrics monitor should emit metrics while playing');
  assert.notEqual(
    (latestMetrics as StreamMetrics).resolution,
    'Audio Only',
    'Video stream with 0x0 pre-decode dimensions must not report Audio Only'
  );

  // Clean stop() resets decoder and suppresses spurious error events from torn-down stream
  const errorsBeforeStop = statuses.filter((s) => s.status === 'error').length;
  engine.stop();
  assert.equal(srcAttr, null);
  assert.ok(pauseCalls >= 1);
  assert.ok(loadCalls >= 1);

  mockVideo.emit('error');
  mockVideo.emit('waiting');
  const errorsAfterStop = statuses.filter((s) => s.status === 'error').length;
  assert.equal(errorsAfterStop, errorsBeforeStop, 'Aborted media events after stop() must be suppressed');
});

test('UI & webOS CSS invariants hold across VirtualList, OSD, VideoPlayer, ChannelBrowser, and index.css', () => {
  assert.equal(MAX_VIRTUAL_DOM_NODES, 15);

  const root = path.resolve(process.cwd());
  const osdSrc = fs.readFileSync(path.join(root, 'src/components/Player/OSD.tsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(root, 'src/components/Player/VideoPlayer.tsx'), 'utf8');
  const browserSrc = fs.readFileSync(path.join(root, 'src/components/LiveTv/ChannelBrowser.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');

  // OSD: no Subtitles or Calendar buttons
  assert.equal(/\bSubtitles\b/.test(osdSrc), false);
  assert.equal(/\bCalendar\b/.test(osdSrc), false);
  assert.equal(osdSrc.includes('data-player-channels="true"'), true);

  // VideoPlayer: no centered Audio-Only Live Radio Surface box; single-press BACK calls onExitPlayer
  assert.equal(playerSrc.includes('Audio-Only Live Radio Surface'), false);
  assert.equal(playerSrc.includes('onExitPlayer?.()'), true);

  // ChannelBrowser: no ChevronRight, click-only preview via activePlayingChannel, 4-pane nav & Blue Move mode
  assert.equal(/\bChevronRight\b/.test(browserSrc), false);
  assert.equal(browserSrc.includes('const previewChannel = activePlayingChannel || null;'), true);
  assert.equal(browserSrc.includes("t('live.selectChannelToWatch')"), true);
  assert.equal(browserSrc.includes("Save Position' : 'Move'"), true);

  // CSS: GPU-safe focus selector preserved, zero backdrop-blur, zero transition-all
  assert.equal(cssSrc.includes('.tv-focusable:not(.absolute):not(.fixed):not(.sticky)'), true);
  assert.equal(/backdrop-blur|backdrop-filter/.test(cssSrc), false);
  assert.equal(/transition-all|transition:\s*all\b/.test(cssSrc), false);

  // Round 2 ChannelQuickPicker & ChannelBrowser schedule UX hygiene
  const pickerSrc = fs.readFileSync(
    path.join(root, 'src/components/Player/ChannelQuickPicker.tsx'),
    'utf8'
  );
  assert.equal(/backdrop-blur|backdrop-filter/.test(pickerSrc), false);
  assert.equal(/transition-all|transition:\s*all\b/.test(pickerSrc), false);
  assert.equal(/\b(TODO|FIXME)\b/.test(pickerSrc), false);
  assert.equal(pickerSrc.includes('event.stopPropagation?.()'), true);
  assert.equal(browserSrc.includes("t('live.noProgramGuide')"), true);
});

test('isGenuineEpgProgram and buildTodaySchedule reject synthetic prog-gen/Block entries and build clean Now/Next slots', () => {
  const nowMs = Date.UTC(2026, 11, 2, 14, 30, 0); // 14:30 UTC

  const syntheticWorkerLive: Program = {
    id: 'prog-gen-ch1-0',
    channelId: 'ch1',
    title: 'ALERT — Live Broadcast',
    description: 'Scheduled broadcast on ALERT (General). Streamed in 1080p.',
    start: nowMs - 1_800_000,
    end: nowMs + 1_800_000,
  };
  const syntheticBlock: Program = {
    id: 'ext-99',
    channelId: 'ch1',
    title: 'ALERT — Block #2',
    description: 'Some text',
    start: nowMs + 1_800_000,
    end: nowMs + 5_400_000,
  };
  const syntheticSlot: Program = {
    id: 'synth-ch1-0-1',
    channelId: 'ch1',
    title: 'Morning News',
    description: 'News',
    start: nowMs,
    end: nowMs + 3_600_000,
  };
  const scheduledPlaceholder: Program = {
    id: 'raw-placeholder',
    channelId: 'ch1',
    title: 'Scheduled Broadcast',
    description: '',
    start: nowMs,
    end: nowMs + 3_600_000,
  };

  assert.equal(isGenuineEpgProgram(syntheticWorkerLive), false);
  assert.equal(isGenuineEpgProgram(syntheticBlock), false);
  assert.equal(isGenuineEpgProgram(syntheticSlot), false);
  assert.equal(isGenuineEpgProgram(scheduledPlaceholder), false);

  // Channel with only synthetic items yields [] (triggers calm "No Program Guide" state)
  const fmt = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  assert.deepEqual(
    buildTodaySchedule([syntheticWorkerLive, syntheticBlock, syntheticSlot], nowMs, fmt),
    []
  );

  // Genuine EPG items: past show excluded, live show gets progressPct=50 & isLive=true, first upcoming gets isNext=true
  const pastShow: Program = {
    id: 'epg-0',
    channelId: 'ch1',
    title: 'Morning Briefing',
    description: 'Earlier news.',
    start: nowMs - 7_200_000,
    end: nowMs - 1_800_000,
  };
  const liveShow: Program = {
    id: 'epg-1',
    channelId: 'ch1',
    title: 'Champions League Pre-Match',
    description: 'Live studio analysis from London.',
    start: nowMs - 1_800_000, // 14:00
    end: nowMs + 1_800_000,   // 15:00
  };
  const nextShow: Program = {
    id: 'epg-2',
    channelId: 'ch1',
    title: 'UEFA Champions League Kickoff',
    description: 'Scheduled broadcast on Sports HD (Sports). Streamed in 4K.',
    start: nowMs + 1_800_000, // 15:00
    end: nowMs + 5_400_000,   // 16:00
  };
  const laterShow: Program = {
    id: 'epg-3',
    channelId: 'ch1',
    title: 'Post-Match Highlights',
    description: 'Full goals and interviews.',
    start: nowMs + 5_400_000, // 16:00
    end: nowMs + 7_200_000,   // 16:30
  };

  assert.equal(cleanEpgDescription(nextShow.description), null);
  assert.equal(cleanEpgDescription(liveShow.description), 'Live studio analysis from London.');

  const schedule = buildTodaySchedule(
    [laterShow, syntheticWorkerLive, pastShow, nextShow, liveShow],
    nowMs,
    fmt
  );
  assert.equal(schedule.length, 3);
  assert.deepEqual(
    schedule.map((s) => s.id),
    ['epg-1', 'epg-2', 'epg-3']
  );
  assert.equal(schedule[0].isLive, true);
  assert.equal(schedule[0].isNext, false);
  assert.equal(schedule[0].progressPct, 50);
  assert.equal(schedule[0].startStr, '14:00');
  assert.equal(schedule[0].endStr, '15:00');
  assert.equal(schedule[0].description, 'Live studio analysis from London.');

  assert.equal(schedule[1].isLive, false);
  assert.equal(schedule[1].isNext, true);
  assert.equal(schedule[1].description, null);

  assert.equal(schedule[2].isLive, false);
  assert.equal(schedule[2].isNext, false);
});

test('ChannelQuickPicker helpers preserve Xtream/custom category order, filter favorites & locked groups, and resolve initial focus', () => {
  assert.equal(normalizeQuickPickerGroup('  Sports UHD  '), 'Sports UHD');
  assert.equal(normalizeQuickPickerGroup('   '), 'General');

  const channels: Channel[] = [
    { id: 'c1', num: 101, name: 'Cinema Premiere', group: 'Movies', streamUrl: 'http://x/1.m3u8' },
    { id: 'c2', num: 102, name: 'Sky Sports Main', group: 'VIP Sports', streamUrl: 'http://x/2.m3u8' },
    { id: 'c3', num: 103, name: 'Sky Sports F1', group: 'VIP Sports', streamUrl: 'http://x/3.m3u8' },
    { id: 'c4', num: 104, name: 'World News 24', group: 'News', streamUrl: 'http://x/4.m3u8' },
    { id: 'c5', num: 105, name: 'Late Lounge', group: 'Adult 18+', streamUrl: 'http://x/5.m3u8' },
  ];

  const playlists: PlaylistSource[] = [
    {
      id: 'xt-1',
      name: 'Provider',
      type: 'xtream',
      enabled: true,
      liveCategoryOrder: ['VIP Sports', 'News', 'Movies', 'Adult 18+'],
    },
  ];

  const lockedSettings = {
    parentalControlActive: true,
    hideLockedContent: true,
    lockedCategories: ['Adult', '18+'],
  } as unknown as AppSettings;

  // 1. With favorites + Xtream liveCategoryOrder + hideLockedContent
  const built1 = buildQuickPickerGroups({
    channels,
    favoriteIds: ['c3'],
    playlists,
    settings: lockedSettings,
  });
  assert.deepEqual(built1.groups, ['ALL', 'FAVORITES', 'VIP Sports', 'News', 'Movies']);
  assert.equal(built1.counts.get('ALL'), 4);
  assert.equal(built1.counts.get('FAVORITES'), 1);
  assert.equal(built1.counts.get('Adult 18+'), undefined);

  // 2. Custom Move category order overrides provider order cleanly and omits FAVORITES when empty
  const built2 = buildQuickPickerGroups({
    channels,
    favoriteIds: [],
    playlists,
    customCategoryOrder: ['News', 'Movies'],
    settings: lockedSettings,
  });
  assert.deepEqual(built2.groups, ['ALL', 'News', 'Movies', 'VIP Sports']);

  // 3. Filtering by category and FAVORITES
  const favFiltered = filterQuickPickerChannels({
    channels,
    selectedGroup: 'FAVORITES',
    favSet: built1.favSet,
    settings: lockedSettings,
  });
  assert.deepEqual(
    favFiltered.map((c) => c.id),
    ['c3']
  );

  // 4. Initial state opens directly on the playing channel's category and exact row index
  const init = resolveInitialQuickPickerState({
    channels,
    currentChannelId: 'c3',
    groups: built1.groups,
    favSet: built1.favSet,
    settings: lockedSettings,
  });
  assert.equal(init.selectedGroup, 'VIP Sports');
  assert.equal(init.focusedIndex, 1);
});

test('supportsNativeHlsPlayback and selectInitialStreamEngine route 0ms to MSE when native HLS/TS is unsupported while preserving webOS hardware native', () => {
  // 1. supportsNativeHlsPlayback detection
  assert.equal(supportsNativeHlsPlayback(null), false);
  const chromiumVideo = {
    canPlayType: (_mime: string) => '',
  } as unknown as HTMLVideoElement;
  const webosVideo = {
    canPlayType: (mime: string) =>
      mime === 'application/vnd.apple.mpegurl' ? 'probably' : '',
  } as unknown as HTMLVideoElement;
  assert.equal(supportsNativeHlsPlayback(chromiumVideo), false);
  assert.equal(supportsNativeHlsPlayback(webosVideo), true);

  // 2. Chromium / Web (canPlayNativeHls: false, hasMse: true): 0ms direct MSE routing (zero fail-then-reload glitch)
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/live/alice/pw/101.m3u8',
      enginePref: 'native',
      isAudioOnly: false,
      canPlayNativeHls: false,
      hasMse: true,
    }),
    'hls'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/live/alice/pw/101.m3u8?token=abc',
      enginePref: 'auto',
      isAudioOnly: false,
      canPlayNativeHls: false,
      hasMse: true,
    }),
    'hls'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/live/alice/pw/101.ts',
      enginePref: 'native',
      isAudioOnly: false,
      canPlayNativeHls: false,
      hasMse: true,
    }),
    'mpegts'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/dash/manifest.mpd',
      enginePref: 'native',
      isAudioOnly: false,
      canPlayNativeHls: false,
      hasMse: true,
    }),
    'shaka'
  );

  // 3. LG webOS TV (canPlayNativeHls: true): keeps 'native' hardware decoder for .m3u8 & extensionless URLs
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/live/alice/pw/101.m3u8',
      enginePref: 'native',
      isAudioOnly: false,
      canPlayNativeHls: true,
      hasMse: true,
    }),
    'native'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/live/alice/pw/123',
      enginePref: 'native',
      isAudioOnly: false,
      canPlayNativeHls: false,
      hasMse: true,
    }),
    'hls'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/live/alice/pw/123',
      enginePref: 'native',
      isAudioOnly: false,
      canPlayNativeHls: true,
      hasMse: true,
    }),
    'native'
  );

  // 4. Audio-only streams: .m3u8 HLS radio routes to 'hls' when !canPlayNativeHls && hasMse, while .mp3 / webOS native stay 'native'
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://radio.example.com/stream.m3u8',
      enginePref: 'native',
      isAudioOnly: true,
      canPlayNativeHls: false,
      hasMse: true,
    }),
    'hls'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://radio.example.com/stream.m3u8',
      enginePref: 'native',
      isAudioOnly: true,
      canPlayNativeHls: true,
      hasMse: true,
    }),
    'native'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://radio.example.com/live.mp3',
      enginePref: 'native',
      isAudioOnly: true,
      canPlayNativeHls: false,
      hasMse: true,
    }),
    'native'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/live/101.m3u8',
      enginePref: 'native',
      overrideEngine: 'mpegts',
      isAudioOnly: false,
      canPlayNativeHls: true,
      hasMse: true,
    }),
    'mpegts'
  );
  assert.equal(
    selectInitialStreamEngine({
      url: 'http://provider.tv/live/101',
      enginePref: 'native',
      demuxSniffMode: 'force_hls',
      isAudioOnly: false,
      canPlayNativeHls: true,
      hasMse: true,
    }),
    'hls'
  );
});

test('EpgGuide isGenuineGuideProgram & filterGenuineEpgPrograms purge synthetic items, and Round 5 CSS/VideoPlayer invariants hold', () => {
  const nowMs = Date.UTC(2026, 11, 7, 15, 0, 0);
  const fake1: Program = {
    id: 'prog-gen-1-0',
    channelId: 'c1',
    title: 'BBC — Live Broadcast',
    description: 'Scheduled broadcast on BBC (News). Streamed in 1080p.',
    start: nowMs - 1000,
    end: nowMs + 3600000,
  };
  const fake2: Program = {
    id: 'synth-1-0',
    channelId: 'c1',
    title: 'News — Block #1',
    description: '',
    start: nowMs,
    end: nowMs + 3600000,
  };
  const real1: Program = {
    id: 'xmltv-101',
    channelId: 'c1',
    title: 'Evening News Special',
    description: 'Live global coverage.',
    start: nowMs - 1000,
    end: nowMs + 3600000,
  };

  assert.equal(isGenuineGuideProgram(fake1), false);
  assert.equal(isGenuineGuideProgram(fake2), false);
  assert.equal(isGenuineGuideProgram(real1), true);
  assert.deepEqual(
    filterGenuineEpgPrograms([fake1, real1, fake2]).map((p) => p.id),
    ['xmltv-101']
  );

  // Verify buildProgramsByChannelMap filters out synthetic items automatically
  const indexed = buildProgramsByChannelMap([fake1, real1, fake2]);
  assert.deepEqual(
    indexed.get('c1')?.map((p) => p.id),
    ['xmltv-101']
  );

  // Verify Round 5 slim 4px OEM scrollbars in index.css & Mini Zap Banner in VideoPlayer.tsx
  const root = path.resolve(process.cwd());
  const cssSrc = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(root, 'src/components/Player/VideoPlayer.tsx'), 'utf8');
  const epgSrc = fs.readFileSync(path.join(root, 'src/components/Epg/EpgGuide.tsx'), 'utf8');

  assert.equal(cssSrc.includes('width: 4px;'), true);
  assert.equal(cssSrc.includes('scrollbar-width: thin;'), true);
  assert.equal(cssSrc.includes('.tv-focusable:not(.absolute):not(.fixed):not(.sticky)'), true);
  assert.equal(playerSrc.includes('isZapBannerVisible'), true);
  assert.equal(playerSrc.includes('triggerZapBanner'), true);
  assert.equal(/\bChevronRight\b/.test(epgSrc), false);
  assert.equal(epgSrc.includes("t('live.noProgramGuide')"), true);
});

test('RadioStageView helpers, 4 distinct radio layouts, StorageService radioInterface persistence, and CSS hygiene', (t) => {
  assert.equal(RADIO_INTERFACE_OPTIONS.length, 4);
  assert.deepEqual(
    RADIO_INTERFACE_OPTIONS.map((o) => o.id),
    ['vinyl_studio', 'spectrum_pulse', 'analog_tuner', 'minimal_zen']
  );

  // isRadioStreamChannel detection
  assert.equal(isRadioStreamChannel(null), false);
  assert.equal(
    isRadioStreamChannel({
      name: 'Radio Tirana FM',
      group: 'Radio',
      streamUrl: 'http://stream.example.com/live.m3u8',
    }),
    true
  );
  assert.equal(
    isRadioStreamChannel({
      name: 'Chill Audio',
      group: 'General',
      streamUrl: 'http://stream.example.com/live.mp3',
    }),
    true
  );
  assert.equal(
    isRadioStreamChannel({
      name: 'Private Audio',
      group: 'General',
      streamUrl: 'http://stream.example.com/101',
      isAudioOnly: true,
    }),
    true
  );
  assert.equal(
    isRadioStreamChannel({
      name: 'BBC News HD',
      group: 'News',
      streamUrl: 'http://stream.example.com/bbc.m3u8',
    }),
    false
  );

  // computeStationFmFrequency produces deterministic realistic FM frequencies in 88.1–107.9 MHz
  const freq1 = computeStationFmFrequency({ id: 'r1', num: 101, name: 'Radio Tirana' });
  const freq1Repeat = computeStationFmFrequency({ id: 'r1', num: 101, name: 'Radio Tirana' });
  assert.equal(freq1, freq1Repeat);
  const parsedFreq = parseFloat(freq1);
  assert.ok(parsedFreq >= 88.1 && parsedFreq <= 107.9, `Expected FM freq in 88.1..107.9, got ${freq1}`);

  // StorageService radioInterface & radioVisualizerActive defaults + persistence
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

  const defaults = StorageService.getSettings();
  assert.equal(defaults.radioInterface, 'vinyl_studio');
  assert.equal(defaults.radioVisualizerActive, true);

  StorageService.saveSettings({
    ...defaults,
    radioInterface: 'analog_tuner',
    radioVisualizerActive: false,
  });
  const saved = StorageService.getSettings();
  assert.equal(saved.radioInterface, 'analog_tuner');
  assert.equal(saved.radioVisualizerActive, false);

  // RadioStageView.tsx hygiene: zero backdrop-blur, zero transition-all, zero TODOs
  const radioSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/Player/RadioStageView.tsx'),
    'utf8'
  );
  assert.equal(/backdrop-blur|backdrop-filter/.test(radioSrc), false);
  assert.equal(/transition-all|transition:\s*all\b/.test(radioSrc), false);
  assert.equal(/\b(TODO|FIXME)\b/.test(radioSrc), false);
});

test('webOS TV speed & non-blocking stream optimizations enforce lean MSE bounds, proxy Keep-Alive, and zero-re-render invariants', async () => {
  // 1. Lean webOS MSE buffer config prevents 5s Blink GC stalls while honoring user bufferSec
  const smallBuf = computeWebOsHlsBufferConfig(10);
  assert.equal(smallBuf.liveBackBufferLength, 0);
  assert.equal(smallBuf.backBufferLength, 6);
  assert.equal(smallBuf.maxBufferLength, 10);
  assert.equal(smallBuf.maxMaxBufferLength, 16);
  assert.equal(smallBuf.maxBufferSize, 30 * 1024 * 1024);

  const largeBuf = computeWebOsHlsBufferConfig(60);
  assert.equal(largeBuf.maxBufferLength, 30);
  assert.equal(largeBuf.maxMaxBufferLength, 45);
  assert.equal(largeBuf.liveBackBufferLength, 0);

  // Non-webOS Node runtime detects false
  assert.equal(isWebOsTvRuntime(), false);

  // 2. Bundled proxy exports pooled HTTP/HTTPS Keep-Alive agents & DNS cache helpers
  const proxyCore = await import('../bundled-service/proxyCore.js');
  const core = proxyCore.default || proxyCore;
  assert.equal((core.httpKeepAliveAgent as any).keepAlive, true);
  assert.equal((core.httpsStrictAgent as any).keepAlive, true);
  assert.equal((core.httpsPermissiveAgent as any).keepAlive, true);
  assert.equal(typeof core.getResolvedDnsCacheSize, 'function');
  assert.equal(typeof core.clearResolvedDnsCache, 'function');

  // 3. UI zero-re-render & compositor pass-through invariants
  const root = path.resolve(process.cwd());
  const osdSrc = fs.readFileSync(path.join(root, 'src/components/Player/OSD.tsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(root, 'src/components/Player/VideoPlayer.tsx'), 'utf8');
  const homeSrc = fs.readFileSync(path.join(root, 'src/components/Home/HomeScreen.tsx'), 'utf8');
  const sleepSrc = fs.readFileSync(path.join(root, 'src/components/Player/SleepTimerOverlay.tsx'), 'utf8');

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const engineSrc = fs.readFileSync(path.join(root, 'src/services/PlaybackEngine.ts'), 'utf8');

  assert.equal(osdSrc.includes('if (!isVisible) {\n    return null;\n  }'), true);
  assert.equal(playerSrc.includes('isMetricsVisibleRef.current'), true);
  assert.equal(playerSrc.includes('settings.streamClockStyle'), true);
  assert.equal(playerSrc.includes('<Clock '), false);
  assert.equal(playerSrc.includes('onSignedTokenExpired'), false);
  assert.equal(appSrc.includes('refreshStalePortals'), false);
  assert.equal(engineSrc.includes('onSignedTokenExpired()'), false);
  assert.equal(homeSrc.includes('nowMinuteBucket'), true);
  assert.equal(homeSrc.includes('favoriteIdSet.has('), true);
  assert.equal(/transition-all|transition:\s*all\b/.test(sleepSrc), false);
});

test('ChannelBrowser preserves last selected category and channel cursor instead of resetting to ALL #0', (t) => {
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

  StorageService.saveLastLiveCategoryState({
    selectedGroup: 'Sports',
    focusedChannelId: 'ch-s2',
    focusedIndex: 1,
    sortBy: 'default',
  });
  const persisted = StorageService.getLastLiveCategoryState();
  assert.deepEqual(persisted, {
    selectedGroup: 'Sports',
    focusedChannelId: 'ch-s2',
    focusedIndex: 1,
    sortBy: 'default',
  });

  const channels: Channel[] = [
    { id: 'ch-n1', num: 1, name: 'News 1', group: 'News', streamUrl: 'http://x/1.m3u8' },
    { id: 'ch-s1', num: 2, name: 'Sport 1', group: 'Sports', streamUrl: 'http://x/2.m3u8' },
    { id: 'ch-s2', num: 3, name: 'Sport 2', group: 'Sports', streamUrl: 'http://x/3.m3u8' },
    { id: 'ch-s3', num: 4, name: 'Sport 3', group: 'Sports', streamUrl: 'http://x/4.m3u8' },
  ];

  // Even when currentChannel is in 'News', reopening ChannelBrowser must stay in 'Sports' at 'ch-s2' (index 1)
  const restored = resolveRestoredChannelBrowserState({
    channels,
    savedState: {
      selectedGroup: 'Sports',
      focusedChannelId: 'ch-s2',
      focusedIndex: 1,
      sortBy: 'default',
      searchQuery: '',
      isSearchOpen: false,
    },
    currentChannel: channels[0],
    activePlayingChannel: null,
    favoriteIds: [],
  });
  assert.equal(restored.selectedGroup, 'Sports');
  assert.equal(restored.focusedIndex, 1);

  // If saved category no longer exists in the playlist, gracefully fall back to ALL
  const fallback = resolveRestoredChannelBrowserState({
    channels,
    savedState: {
      selectedGroup: 'Deleted Category',
      focusedChannelId: 'missing',
      focusedIndex: 5,
      sortBy: 'default',
      searchQuery: '',
      isSearchOpen: false,
    },
    currentChannel: channels[0],
    activePlayingChannel: null,
    favoriteIds: [],
  });
  assert.equal(fallback.selectedGroup, 'ALL');
  assert.equal(fallback.focusedIndex, 0);
});

test('PlaybackEngine calm-buffering watchdog surfaces buffering without reloading or tearing down stream', async (t) => {
  const prevSetInterval = globalThis.setInterval;
  const prevClearInterval = globalThis.clearInterval;
  const intervalFns: Array<() => void> = [];
  (globalThis as any).setInterval = (fn: () => void) => {
    intervalFns.push(fn);
    return intervalFns.length;
  };
  (globalThis as any).clearInterval = () => {};
  t.after(() => {
    globalThis.setInterval = prevSetInterval;
    globalThis.clearInterval = prevClearInterval;
  });

  const statuses: PlaybackStatus[] = [];
  let removeSrcCalls = 0;
  let loadCalls = 0;
  let playCalls = 0;
  let currentSrc = '';
  const listeners = new Map<string, Array<() => void>>();

  const mockVideo: any = {
    paused: false,
    ended: false,
    playbackRate: 1.0,
    currentTime: 0,
    networkState: 2, // NETWORK_LOADING
    error: null,
    buffered: {
      length: 1,
      start: () => 0,
      end: () => 1.0,
    },
    get src() {
      return currentSrc;
    },
    set src(v: string) {
      currentSrc = v;
    },
    get currentSrc() {
      return currentSrc;
    },
    canPlayType: (mime: string) => (mime.includes('mpegurl') ? 'maybe' : ''),
    hasAttribute: (attr: string) => attr === 'src' && Boolean(currentSrc),
    getAttribute: (attr: string) => (attr === 'src' ? currentSrc : null),
    removeAttribute: (attr: string) => {
      if (attr === 'src') {
        removeSrcCalls++;
        currentSrc = '';
      }
    },
    load: () => {
      loadCalls++;
    },
    pause: () => {},
    play: () => {
      playCalls++;
      return Promise.resolve();
    },
    addEventListener: (type: string, cb: () => void) => {
      const arr = listeners.get(type) || [];
      arr.push(cb);
      listeners.set(type, arr);
    },
    removeEventListener: () => {},
  };

  const engine = new PlaybackEngine(
    {
      onStatusChange: (status) => {
        statuses.push(status);
      },
    },
    { playerEngine: 'native', maxRecoveryAttempts: 3 }
  );
  engine.attachVideo(mockVideo);
  await engine.loadStream('http://example.com/live/channel.m3u8', 'native');

  const watchdogTick = intervalFns[intervalFns.length - 1];
  assert.ok(watchdogTick, 'Watchdog interval should be registered');

  // Record baseline teardown counters after initial load
  const initialRemoveSrc = removeSrcCalls;
  const initialLoadCalls = loadCalls;
  const initialSrc = currentSrc;
  assert.ok(initialSrc.includes('channel.m3u8'));

  // 1. Playback starts and advances
  mockVideo.currentTime = 0.0;
  watchdogTick();
  mockVideo.currentTime = 1.0;
  watchdogTick();
  mockVideo.currentTime = 2.0;
  watchdogTick();

  // 2. Playhead freezes for 25 seconds while network is actively buffering (networkState === 2)
  for (let sec = 0; sec < 25; sec++) {
    watchdogTick();
  }

  assert.equal(statuses.includes('buffering'), true, 'Watchdog must surface calm buffering state after 2s');
  assert.equal(statuses.includes('error'), false, 'Buffering must never escalate to error');
  assert.equal(removeSrcCalls, initialRemoveSrc, 'Buffering must never tear down video src');
  assert.equal(loadCalls, initialLoadCalls, 'Buffering must never hard-reload video');
  assert.equal(currentSrc, initialSrc, 'Stream URL must stay intact during buffering');

  // 3. Playhead advances again -> status calmly returns to 'playing'
  mockVideo.currentTime = 3.0;
  watchdogTick();
  assert.equal(statuses[statuses.length - 1], 'playing', 'Status must return to playing when frames resume');
  assert.ok(playCalls >= 1);

  engine.destroy();
});

test('All 10 i18n locales maintain 100% key parity, non-empty strings, and matching placeholders', async () => {
  const { en } = await import('../src/i18n/locales/en');
  const localeLoaders = {
    sq: () => import('../src/i18n/locales/sq').then((m) => m.sq),
    de: () => import('../src/i18n/locales/de').then((m) => m.de),
    fr: () => import('../src/i18n/locales/fr').then((m) => m.fr),
    es: () => import('../src/i18n/locales/es').then((m) => m.es),
    el: () => import('../src/i18n/locales/el').then((m) => m.el),
    cs: () => import('../src/i18n/locales/cs').then((m) => m.cs),
    da: () => import('../src/i18n/locales/da').then((m) => m.da),
    fi: () => import('../src/i18n/locales/fi').then((m) => m.fi),
    pl: () => import('../src/i18n/locales/pl').then((m) => m.pl),
  };

  const enKeys = Object.keys(en) as Array<keyof typeof en>;
  const extractPlaceholders = (text: string) =>
    [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

  for (const [code, load] of Object.entries(localeLoaders)) {
    const dict = await load();
    const missing = enKeys.filter((k) => !(k in dict));
    const empty = enKeys.filter((k) => !String(dict[k] || '').trim());
    assert.deepEqual(missing, [], `Locale ${code} is missing keys`);
    assert.deepEqual(empty, [], `Locale ${code} has empty translations`);

    for (const k of enKeys) {
      const enVars = extractPlaceholders(en[k]);
      const locVars = extractPlaceholders(dict[k]);
      assert.deepEqual(
        locVars,
        enVars,
        `Locale ${code} key "${k}" placeholder mismatch: expected ${JSON.stringify(enVars)}, got ${JSON.stringify(locVars)}`
      );
    }
  }
});
