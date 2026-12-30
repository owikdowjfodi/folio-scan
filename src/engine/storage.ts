import { DEFAULT_APP_SETTINGS, DEFAULT_PAGE_NUMBER_CONFIG } from '../types';
import type {
  AppSettings, FolderRecord, FolderSummary, PageNumberConfig, ScanPageRecord, VideoRecord,
} from '../types';

type Store = 'folders' | 'pages' | 'videos' | 'settings';
type PageInput = Omit<ScanPageRecord, 'id' | 'folderId' | 'createdAt' | 'updatedAt' | 'order'>;
type VideoInput = Omit<VideoRecord, 'id' | 'createdAt' | 'updatedAt'>;
type FolderPatch = Partial<Pick<FolderRecord, 'defaultFilter'>> & {
  pageNumberConfig?: Partial<PageNumberConfig>;
};

let connection: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (connection) return connection;
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('folioscan-db', 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('folders', { keyPath: 'id' });
      const pages = db.createObjectStore('pages', { keyPath: 'id' });
      pages.createIndex('folderId', 'folderId');
      // Count, cover lookup and append need no deserialization of the other scans.
      pages.createIndex('folderOrder', ['folderId', 'order']);
      db.createObjectStore('videos', { keyPath: 'id' }).createIndex('folderId', 'folderId');
      db.createObjectStore('settings');
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('請關閉其他 FolioScan 分頁後再試。'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      const reset = () => {
        if (connection === pending) connection = undefined;
      };
      db.onversionchange = () => { db.close(); reset(); };
      db.onclose = reset;
      resolve(db);
    };
  });
  connection = pending;
  pending.catch(() => { if (connection === pending) connection = undefined; });
  return pending;
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Only await IDB requests inside work. Even a successful put may fail at commit
// (e.g. quota exceeded), so callers never see a result before oncomplete.
async function transaction<T>(
  stores: Store[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const db = await database();
  const tx = db.transaction(stores, mode);
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('儲存操作已取消。'));
  });
  try {
    const [result] = await Promise.all([work(tx), committed]);
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* already aborted */ }
    throw error;
  }
}

function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (byte, i) =>
    ([4, 6, 8, 10].includes(i) ? '-' : '') + byte.toString(16).padStart(2, '0')).join('');
}

function title(value: string) {
  const name = value.trim();
  if (!name) throw new Error('名稱不可留空。');
  return name;
}

async function required<T>(store: IDBObjectStore, id: string): Promise<T> {
  const item = await read(store.get(id));
  if (!item) throw new Error('找不到記錄，請重新整理。');
  return item;
}

async function touch(tx: IDBTransaction, folderId: string) {
  const store = tx.objectStore('folders');
  const folder = await required<FolderRecord>(store, folderId);
  store.put({ ...folder, updatedAt: Date.now() });
}

export function listFolderSummaries(): Promise<FolderSummary[]> {
  return transaction(['folders', 'pages', 'videos'], 'readonly', async tx => {
    const folders: FolderRecord[] = await read(tx.objectStore('folders').getAll());
    const pages = tx.objectStore('pages');
    const videos = tx.objectStore('videos').index('folderId');
    return Promise.all(folders.sort((a, b) => b.updatedAt - a.updatedAt).map(async folder => {
      const [pageCount, videoCount, cover] = await Promise.all([
        read(pages.index('folderId').count(folder.id)),
        read(videos.count(folder.id)),
        read(pages.index('folderOrder').get([folder.id, 0])),
      ]);
      return { ...folder, pageCount, videoCount, coverThumbnailBlob: cover?.thumbnailBlob };
    }));
  });
}

export function getFolder(id: string): Promise<FolderRecord | undefined> {
  return transaction(['folders'], 'readonly', tx => read(tx.objectStore('folders').get(id)));
}

export function createFolder(name: string): Promise<FolderRecord> {
  return transaction(['folders', 'settings'], 'readwrite', async tx => {
    const settings: AppSettings | undefined = await read(tx.objectStore('settings').get('app'));
    const now = Date.now();
    const folder: FolderRecord = {
      id: newId(), name: title(name), createdAt: now, updatedAt: now,
      pageNumberConfig: { ...DEFAULT_PAGE_NUMBER_CONFIG },
      defaultFilter: settings?.defaultFilter ?? DEFAULT_APP_SETTINGS.defaultFilter,
    };
    tx.objectStore('folders').add(folder);
    return folder;
  });
}

function editFolder(id: string, patch: FolderPatch & { name?: string }): Promise<FolderRecord> {
  return transaction(['folders'], 'readwrite', async tx => {
    const store = tx.objectStore('folders');
    const current = await required<FolderRecord>(store, id);
    const updated = {
      ...current, updatedAt: Date.now(),
      name: patch.name === undefined ? current.name : title(patch.name),
      defaultFilter: patch.defaultFilter ?? current.defaultFilter,
      pageNumberConfig: { ...current.pageNumberConfig, ...patch.pageNumberConfig },
    };
    store.put(updated);
    return updated;
  });
}

export function renameFolder(id: string, name: string) {
  return editFolder(id, { name });
}

export function updateFolderConfig(id: string, patch: FolderPatch) {
  return editFolder(id, patch);
}

export function deleteFolder(id: string): Promise<void> {
  return transaction(['folders', 'pages', 'videos'], 'readwrite', async tx => {
    await Promise.all(['pages', 'videos'].map(async name => {
      const store = tx.objectStore(name);
      const ids = await read(store.index('folderId').getAllKeys(id));
      for (const key of ids) store.delete(key);
    }));
    tx.objectStore('folders').delete(id);
  });
}

function pagesFrom(store: IDBObjectStore, folderId: string, start = 0): Promise<ScanPageRecord[]> {
  const range = IDBKeyRange.bound([folderId, start], [folderId, Number.MAX_SAFE_INTEGER]);
  return read(store.index('folderOrder').getAll(range));
}

export function listPagesByFolder(folderId: string) {
  return transaction(['pages'], 'readonly', tx => pagesFrom(tx.objectStore('pages'), folderId));
}

function renumber(store: IDBObjectStore, pages: ScanPageRecord[], start: number) {
  const updatedAt = Date.now();
  pages.forEach((page, i) => {
    const order = start + i;
    if (page.order !== order) store.put({ ...page, order, updatedAt });
  });
}

export function addPage(folderId: string, pageInput: PageInput, insertAtIndex?: number): Promise<ScanPageRecord> {
  return transaction(['folders', 'pages'], 'readwrite', async tx => {
    await touch(tx, folderId);
    const store = tx.objectStore('pages');
    const count = await read(store.index('folderId').count(folderId));
    const order = insertAtIndex === undefined ? count : Math.max(0, Math.min(count, insertAtIndex));
    if (!Number.isInteger(order)) throw new RangeError('無效頁碼。');
    if (order < count) renumber(store, await pagesFrom(store, folderId, order), order + 1);
    const now = Date.now();
    const page = { ...pageInput, id: newId(), folderId, order, createdAt: now, updatedAt: now };
    store.add(page);
    return page;
  });
}

export function reorderPages(folderId: string, orderedPageIds: string[]): Promise<void> {
  const ids = [...orderedPageIds];
  return transaction(['folders', 'pages'], 'readwrite', async tx => {
    await touch(tx, folderId);
    const store = tx.objectStore('pages');
    const pages = await pagesFrom(store, folderId);
    const byId = new Map(pages.map(page => [page.id, page]));
    if (ids.length !== pages.length || new Set(ids).size !== pages.length || ids.some(id => !byId.has(id))) {
      throw new Error('頁面清單已變更，請重新整理後再排序。');
    }
    renumber(store, ids.map(id => byId.get(id)!), 0);
  });
}

export function updatePage(pageId: string, patch: Partial<PageInput>): Promise<ScanPageRecord> {
  return transaction(['folders', 'pages'], 'readwrite', async tx => {
    const store = tx.objectStore('pages');
    const page = await required<ScanPageRecord>(store, pageId);
    await touch(tx, page.folderId);
    const { id, folderId, order, createdAt } = page;
    const updated = { ...page, ...patch, id, folderId, order, createdAt, updatedAt: Date.now() };
    store.put(updated);
    return updated;
  });
}

export function deletePage(pageId: string): Promise<void> {
  return transaction(['folders', 'pages'], 'readwrite', async tx => {
    const store = tx.objectStore('pages');
    const page: ScanPageRecord | undefined = await read(store.get(pageId));
    if (!page) return;
    await touch(tx, page.folderId);
    store.delete(page.id);
    renumber(store, await pagesFrom(store, page.folderId, page.order + 1), page.order);
  });
}

export function deleteLastPage(folderId: string): Promise<ScanPageRecord | undefined> {
  return transaction(['folders', 'pages'], 'readwrite', async tx => {
    const store = tx.objectStore('pages');
    const count = await read(store.index('folderId').count(folderId));
    if (!count) return undefined;
    const page = await read(store.index('folderOrder').get([folderId, count - 1]));
    await touch(tx, folderId);
    store.delete(page.id);
    return page;
  });
}

export function listVideosByFolder(folderId: string): Promise<VideoRecord[]> {
  return transaction(['videos'], 'readonly', async tx => {
    const videos: VideoRecord[] = await read(tx.objectStore('videos').index('folderId').getAll(folderId));
    return videos.sort((a, b) => b.createdAt - a.createdAt);
  });
}

export function saveVideo(videoInput: VideoInput): Promise<VideoRecord> {
  return transaction(['folders', 'videos'], 'readwrite', async tx => {
    const now = Date.now();
    const video = { ...videoInput, id: newId(), title: title(videoInput.title), createdAt: now, updatedAt: now };
    await touch(tx, video.folderId);
    tx.objectStore('videos').add(video);
    return video;
  });
}

export function createFolderAndSaveVideo(
  folderName: string,
  videoInput: Omit<VideoInput, 'folderId'>,
): Promise<{ folder: FolderRecord; video: VideoRecord }> {
  return transaction(['folders', 'videos', 'settings'], 'readwrite', async tx => {
    const settings: AppSettings | undefined = await read(tx.objectStore('settings').get('app'));
    const now = Date.now();
    const folder: FolderRecord = {
      id: newId(),
      name: title(folderName),
      createdAt: now,
      updatedAt: now,
      pageNumberConfig: { ...DEFAULT_PAGE_NUMBER_CONFIG },
      defaultFilter: settings?.defaultFilter ?? DEFAULT_APP_SETTINGS.defaultFilter,
    };
    const video: VideoRecord = {
      ...videoInput,
      folderId: folder.id,
      id: newId(),
      title: title(videoInput.title),
      createdAt: now,
      updatedAt: now,
    };
    tx.objectStore('folders').add(folder);
    tx.objectStore('videos').add(video);
    return { folder, video };
  });
}

function editVideo(videoId: string, patch: Partial<Pick<VideoRecord, 'title' | 'folderId'>>): Promise<VideoRecord> {
  return transaction(['folders', 'videos'], 'readwrite', async tx => {
    const store = tx.objectStore('videos');
    const video = await required<VideoRecord>(store, videoId);
    await touch(tx, video.folderId);
    if (patch.folderId !== undefined && patch.folderId !== video.folderId) await touch(tx, patch.folderId);
    const updated = { ...video, ...patch, updatedAt: Date.now() };
    store.put(updated);
    return updated;
  });
}

export function moveVideoToFolder(videoId: string, folderId: string) {
  return editVideo(videoId, { folderId });
}

export async function renameVideo(videoId: string, name: string) {
  return editVideo(videoId, { title: title(name) });
}

export function deleteVideo(videoId: string): Promise<void> {
  return transaction(['folders', 'videos'], 'readwrite', async tx => {
    const store = tx.objectStore('videos');
    const video: VideoRecord | undefined = await read(store.get(videoId));
    if (!video) return;
    await touch(tx, video.folderId);
    store.delete(videoId);
  });
}

export function getSettings(): Promise<AppSettings> {
  return transaction(['settings'], 'readonly', async tx => ({
    ...DEFAULT_APP_SETTINGS, ...await read(tx.objectStore('settings').get('app')),
  }));
}

export function saveSettings(settings: Partial<AppSettings>): Promise<void> {
  return transaction(['settings'], 'readwrite', async tx => {
    const store = tx.objectStore('settings');
    const current = await read(store.get('app'));
    store.put({ ...DEFAULT_APP_SETTINGS, ...current, ...settings }, 'app');
  });
}

export async function estimateStorageUsage(): Promise<{ usage: number; quota: number }> {
  const estimate = await globalThis.navigator?.storage?.estimate?.().catch(() => undefined);
  return { usage: estimate?.usage ?? 0, quota: estimate?.quota ?? 0 };
}
