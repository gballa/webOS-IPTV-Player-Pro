import { Channel, VodItem } from '../types/iptv';
import { DEFAULT_CHANNELS, SAMPLE_VOD } from './DefaultChannels';

const DB_NAME = 'webos_iptv_db_v2';
const DB_VERSION = 1;

export class IndexedDbService {
  private static dbPromise: Promise<IDBDatabase> | null = null;

  static async getDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    const openPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof window === 'undefined' || !window.indexedDB) {
        return reject(new Error('IndexedDB not supported'));
      }

      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      let settled = false;
      const openTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('Catalog database open timed out'));
      }, 10000);

      request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
        const db = (event.target as IDBOpenDBRequest).result;

        // Channels store
        if (!db.objectStoreNames.contains('channels')) {
          const channelStore = db.createObjectStore('channels', { keyPath: 'id' });
          channelStore.createIndex('group', 'group', { unique: false });
          channelStore.createIndex('num', 'num', { unique: false });
        }

        // VOD Movies store
        if (!db.objectStoreNames.contains('vod_movies')) {
          const movieStore = db.createObjectStore('vod_movies', { keyPath: 'id' });
          movieStore.createIndex('genre', 'genre', { unique: false });
        }

        // VOD Series store
        if (!db.objectStoreNames.contains('vod_series')) {
          const seriesStore = db.createObjectStore('vod_series', { keyPath: 'id' });
          seriesStore.createIndex('genre', 'genre', { unique: false });
        }

        // Playlists store
        if (!db.objectStoreNames.contains('playlists')) {
          db.createObjectStore('playlists', { keyPath: 'id' });
        }
      };

      request.onsuccess = () => {
        if (settled) {
          request.result.close();
          return;
        }
        settled = true;
        clearTimeout(openTimer);
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(openTimer);
        reject(request.error || new Error('Could not open the catalog database'));
      };
      request.onblocked = () => {
        if (settled) return;
        settled = true;
        clearTimeout(openTimer);
        reject(new Error('Catalog database is blocked by another app session'));
      };
    });

    this.dbPromise = openPromise;
    openPromise.catch(() => {
      if (this.dbPromise === openPromise) this.dbPromise = null;
    });
    return openPromise;
  }

  private static async readAll<T>(storeName: string): Promise<T[]> {
    const db = await this.getDb();
    return new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const request = tx.objectStore(storeName).getAll();
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { tx.abort(); } catch { /* transaction may already be complete */ }
        reject(new Error(`Reading ${storeName} timed out`));
      }, 10000);
      const fail = (error: DOMException | Error | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error || new Error(`Could not read ${storeName}`));
      };
      request.onsuccess = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(Array.isArray(request.result) ? request.result as T[] : []);
      };
      request.onerror = () => fail(request.error);
      tx.onabort = () => fail(tx.error);
    });
  }

  /** Strict catalog reads for screens that need a retryable error state. */
  static getChannelsStrict(): Promise<Channel[]> {
    return this.readAll<Channel>('channels');
  }

  static async getVodMoviesStrict(): Promise<VodItem[]> {
    return this.readAll<VodItem>('vod_movies');
  }

  static async getVodSeriesStrict(): Promise<VodItem[]> {
    return this.readAll<VodItem>('vod_series');
  }

  /**
   * Save thousands of channels in non-blocking chunked transactions
   */
  static async saveChannels(channels: Channel[], clearExisting: boolean = true): Promise<void> {
    try {
      const db = await this.getDb();
      const chunkSize = 1500;

      if (clearExisting) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('channels', 'readwrite');
          const store = tx.objectStore('channels');
          const req = store.clear();
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        });
      }

      // Write in non-blocking chunks
      for (let i = 0; i < channels.length; i += chunkSize) {
        const chunk = channels.slice(i, i + chunkSize);
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('channels', 'readwrite');
          const store = tx.objectStore('channels');
          for (const item of chunk) {
            store.put(item);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        // Yield to event loop periodically
        if (channels.length > 2000) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    } catch (e) {
      console.warn('[IndexedDbService] Error saving channels', e);
    }
  }

  static async getChannels(allowSampleFallback: boolean = false): Promise<Channel[]> {
    try {
      const db = await this.getDb();
      return new Promise<Channel[]>((resolve, reject) => {
        const tx = db.transaction('channels', 'readonly');
        const store = tx.objectStore('channels');
        const req = store.getAll();
        req.onsuccess = () => {
          const res = req.result;
          if (Array.isArray(res) && res.length > 0) {
            resolve(res);
          } else {
            resolve(allowSampleFallback ? DEFAULT_CHANNELS : []);
          }
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return allowSampleFallback ? DEFAULT_CHANNELS : [];
    }
  }

  /**
   * Fast count of channels in IndexedDB
   */
  static async getChannelsCount(): Promise<number> {
    try {
      const db = await this.getDb();
      return new Promise<number>((resolve) => {
        const tx = db.transaction('channels', 'readonly');
        const store = tx.objectStore('channels');
        const req = store.count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(DEFAULT_CHANNELS.length);
      });
    } catch {
      return DEFAULT_CHANNELS.length;
    }
  }

  /**
   * Save VOD movies to IndexedDB
   */
  static async saveVodMovies(movies: VodItem[], clearExisting: boolean = true): Promise<void> {
    try {
      const db = await this.getDb();
      const chunkSize = 1500;

      if (clearExisting) {
        await new Promise<void>((res, rej) => {
          const tx = db.transaction('vod_movies', 'readwrite');
          const store = tx.objectStore('vod_movies');
          const req = store.clear();
          req.onsuccess = () => res();
          req.onerror = () => rej(req.error);
        });
      }

      for (let i = 0; i < movies.length; i += chunkSize) {
        const chunk = movies.slice(i, i + chunkSize);
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('vod_movies', 'readwrite');
          const store = tx.objectStore('vod_movies');
          for (const m of chunk) {
            store.put(m);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        if (movies.length > 2000) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    } catch (e) {
      console.warn('[IndexedDbService] Error saving VOD movies', e);
    }
  }

  static async getVodMovies(allowSampleFallback: boolean = false): Promise<VodItem[]> {
    try {
      const db = await this.getDb();
      return new Promise<VodItem[]>((resolve) => {
        const tx = db.transaction('vod_movies', 'readonly');
        const store = tx.objectStore('vod_movies');
        const req = store.getAll();
        req.onsuccess = () => {
          const res = req.result;
          if (Array.isArray(res) && res.length > 0) {
            resolve(res);
          } else {
            resolve(allowSampleFallback ? SAMPLE_VOD.filter((v) => v.type === 'movie') : []);
          }
        };
        req.onerror = () =>
          resolve(allowSampleFallback ? SAMPLE_VOD.filter((v) => v.type === 'movie') : []);
      });
    } catch {
      return allowSampleFallback ? SAMPLE_VOD.filter((v) => v.type === 'movie') : [];
    }
  }

  /**
   * Save VOD TV series to IndexedDB
   */
  static async saveVodSeries(series: VodItem[], clearExisting: boolean = true): Promise<void> {
    try {
      const db = await this.getDb();
      const chunkSize = 1500;

      if (clearExisting) {
        await new Promise<void>((res, rej) => {
          const tx = db.transaction('vod_series', 'readwrite');
          const store = tx.objectStore('vod_series');
          const req = store.clear();
          req.onsuccess = () => res();
          req.onerror = () => rej(req.error);
        });
      }

      for (let i = 0; i < series.length; i += chunkSize) {
        const chunk = series.slice(i, i + chunkSize);
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('vod_series', 'readwrite');
          const store = tx.objectStore('vod_series');
          for (const s of chunk) {
            store.put(s);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        if (series.length > 2000) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    } catch (e) {
      console.warn('[IndexedDbService] Error saving VOD series', e);
    }
  }

  static async getVodSeries(allowSampleFallback: boolean = false): Promise<VodItem[]> {
    try {
      const db = await this.getDb();
      return new Promise<VodItem[]>((resolve) => {
        const tx = db.transaction('vod_series', 'readonly');
        const store = tx.objectStore('vod_series');
        const req = store.getAll();
        req.onsuccess = () => {
          const res = req.result;
          if (Array.isArray(res) && res.length > 0) {
            resolve(res);
          } else {
            resolve(allowSampleFallback ? SAMPLE_VOD.filter((v) => v.type === 'series') : []);
          }
        };
        req.onerror = () =>
          resolve(allowSampleFallback ? SAMPLE_VOD.filter((v) => v.type === 'series') : []);
      });
    } catch {
      return allowSampleFallback ? SAMPLE_VOD.filter((v) => v.type === 'series') : [];
    }
  }

  /**
   * Update a single hydrated VOD movie or TV series item in O(1) without rewriting the store
   */
  static async putVodItem(item: VodItem): Promise<void> {
    try {
      const db = await this.getDb();
      const storeName = item.type === 'series' ? 'vod_series' : 'vod_movies';
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        store.put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.warn('[IndexedDbService] Error updating VOD item', e);
    }
  }

  /**
   * Get database statistics across all stores
   */
  static async getStats(
    allowSampleFallback: boolean = false
  ): Promise<{ channelsCount: number; moviesCount: number; seriesCount: number }> {
    try {
      const db = await this.getDb();
      const countStore = (storeName: string): Promise<number> =>
        new Promise((resolve) => {
          const tx = db.transaction(storeName, 'readonly');
          const store = tx.objectStore(storeName);
          const req = store.count();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(0);
        });

      const [channelsCount, moviesCount, seriesCount] = await Promise.all([
        countStore('channels'),
        countStore('vod_movies'),
        countStore('vod_series'),
      ]);

      return {
        channelsCount: channelsCount || (allowSampleFallback ? DEFAULT_CHANNELS.length : 0),
        moviesCount:
          moviesCount ||
          (allowSampleFallback ? SAMPLE_VOD.filter((v) => v.type === 'movie').length : 0),
        seriesCount:
          seriesCount ||
          (allowSampleFallback ? SAMPLE_VOD.filter((v) => v.type === 'series').length : 0),
      };
    } catch {
      return {
        channelsCount: allowSampleFallback ? DEFAULT_CHANNELS.length : 0,
        moviesCount: allowSampleFallback
          ? SAMPLE_VOD.filter((v) => v.type === 'movie').length
          : 0,
        seriesCount: allowSampleFallback
          ? SAMPLE_VOD.filter((v) => v.type === 'series').length
          : 0,
      };
    }
  }

  /**
   * Clear all stores in IndexedDB
   */
  static async clearAll(): Promise<void> {
    try {
      const db = await this.getDb();
      const stores = ['channels', 'vod_movies', 'vod_series'];
      for (const storeName of stores) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          const req = store.clear();
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        });
      }
    } catch (e) {
      console.warn('[IndexedDbService] Error clearing database', e);
    }
  }
}
