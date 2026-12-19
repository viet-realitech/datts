import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Metrics } from './analyze';
import type { Lesson } from './curriculum';
import type { EngineId, SynthSettings } from './engines/types';

export interface Take {
  id: string; itemId: string; lessonId: string; text: string; createdAt: number;
  sampleRate: number; blob: Blob; metrics: Metrics; peaks: number[];
  kept: boolean;            // bản được chọn cho câu này
  transcript?: string; match?: number;
}
export interface Voice {
  id: string; name: string; engine: EngineId; takeIds: string[]; remoteId?: string;
  denoise: boolean; seconds: number; createdAt: number;
  finetuned?: boolean;      // giọng từ model đã train trên máy chủ riêng, không cần bản thu mẫu
  preset?: string;          // giọng dựng sẵn của máy chủ (người dẫn thứ hai)
}
export interface Trial {
  id: string; voiceId: string; voiceName: string; engine: EngineId; model: string; preset: string;
  settings: SynthSettings; textId: string; text: string; blob: Blob; createdAt: number;
  rating: number; note: string;
  similarity?: number;      // độ giống giọng thật do máy chủ chấm (0..1)
}
export interface Asset { id: 'intro' | 'outro'; name: string; blob: Blob }
/** Một sản phẩm đã dựng xong: tập podcast hoặc bài đọc ở Studio. */
export interface Episode {
  id: string; kind: 'podcast' | 'studio'; title: string; createdAt: number; seconds: number; blob: Blob;
  description?: string; chapters?: { title: string; at: number }[]; transcript?: string;
}

// Safari trên iPad có lúc làm mất file đứng sau một Blob lưu trong IndexedDB (dòng vẫn còn, đọc thì lỗi).
// Bản thu là thứ không làm lại được, nên âm thanh của nó nằm riêng trong kho `audio` dưới dạng ArrayBuffer;
// dòng trong `takes` chỉ còn thông tin mô tả, nhỏ và sửa nhanh. Mẫu thử, nhạc và tập đã dựng là thứ làm lại được nên vẫn lưu Blob.
type TakeRow = Omit<Take, 'blob'> & { blob?: Blob };
interface AudioRow { id: string; bytes: ArrayBuffer; mime: string }
interface Schema extends DBSchema {
  takes: { key: string; value: TakeRow; indexes: { item: string } };
  audio: { key: string; value: AudioRow };
  lessons: { key: string; value: Lesson };
  voices: { key: string; value: Voice };
  trials: { key: string; value: Trial };
  assets: { key: string; value: Asset };
  episodes: { key: string; value: Episode };
}
interface Values { takes: Take; lessons: Lesson; voices: Voice; trials: Trial; assets: Asset; episodes: Episode }
type Store = keyof Values;

let dbp: Promise<IDBPDatabase<Schema>> | undefined;
const db = () => (dbp ??= openDB<Schema>('datts', 3, {
  upgrade(d, oldVersion) {
    if (oldVersion < 1) {
      d.createObjectStore('takes', { keyPath: 'id' }).createIndex('item', 'itemId');
      d.createObjectStore('lessons', { keyPath: 'id' });
      d.createObjectStore('voices', { keyPath: 'id' });
      d.createObjectStore('trials', { keyPath: 'id' });
    }
    if (oldVersion < 2) d.createObjectStore('assets', { keyPath: 'id' });     // nhạc mở đầu / kết của podcast
    if (oldVersion < 3) {
      d.createObjectStore('episodes', { keyPath: 'id' });                     // thư viện sản phẩm đã dựng
      d.createObjectStore('audio', { keyPath: 'id' });                        // âm thanh của bản thu
    }
  },
}));

// Blob của từng bản thu, dựng một lần rồi dùng lại: mỗi lần làm mới danh sách chỉ phải đọc phần mô tả.
const blobs = new Map<string, Blob>();
/** Số bản thu có dòng mô tả nhưng không còn đọc được âm thanh (trình duyệt đã làm mất). */
export let lostTakes = 0;

async function loadTakes(): Promise<Take[]> {
  const d = await db();
  const out: Take[] = [];
  let lost = 0;
  for (const row of await d.getAll('takes')) {
    let blob = blobs.get(row.id);
    try {
      if (!blob) {
        const a = await d.get('audio', row.id);
        if (a) blob = new Blob([a.bytes], { type: a.mime });
        else if (row.blob) {
          // Dòng kiểu cũ: chuyển âm thanh sang kho mới ngay lần đọc đầu.
          const bytes = await row.blob.arrayBuffer();
          const tx = d.transaction(['takes', 'audio'], 'readwrite');
          const { blob: _old, ...meta } = row;
          await tx.objectStore('audio').put({ id: row.id, bytes, mime: row.blob.type || 'audio/wav' });
          await tx.objectStore('takes').put(meta);
          await tx.done;
          blob = new Blob([bytes], { type: row.blob.type || 'audio/wav' });
        }
        if (blob) blobs.set(row.id, blob);
      }
    } catch { blob = undefined; }
    if (!blob || !blob.size) { lost++; continue; }
    const { blob: _inline, ...meta } = row;
    out.push({ ...meta, blob });
  }
  lostTakes = lost;
  return out;
}

export async function all<S extends Store>(s: S): Promise<Values[S][]> {
  if (s === 'takes') return (await loadTakes()) as Values[S][];
  return (await (await db()).getAll(s)) as Values[S][];
}
export async function put<S extends Store>(s: S, v: Values[S]): Promise<void> {
  const d = await db();
  if (s !== 'takes') { await d.put(s, v as never); return; }
  const { blob, ...meta } = v as Take;
  const bytes = await blob.arrayBuffer();
  const tx = d.transaction(['takes', 'audio'], 'readwrite');
  await tx.objectStore('audio').put({ id: meta.id, bytes, mime: blob.type || 'audio/wav' });
  await tx.objectStore('takes').put(meta);
  await tx.done;
  blobs.set(meta.id, blob);
}
export async function del(s: Store, id: string): Promise<void> {
  const d = await db();
  if (s !== 'takes') { await d.delete(s, id); return; }
  const tx = d.transaction(['takes', 'audio'], 'readwrite');
  await tx.objectStore('takes').delete(id);
  await tx.objectStore('audio').delete(id);
  await tx.done;
  blobs.delete(id);
}
export async function clearAll(): Promise<void> {
  const d = await db();
  await Promise.all((['takes', 'audio', 'lessons', 'voices', 'trials', 'assets', 'episodes'] as const).map(s => d.clear(s)));
  blobs.clear();
}

/** Sửa vài trường của một dòng dựa trên bản MỚI NHẤT trong kho, trong một giao dịch — không ghi đè bằng bản cũ đang nằm trong bộ nhớ của giao diện. */
export async function patch<S extends Store>(s: S, id: string, change: Partial<Omit<Values[S], 'blob'>>): Promise<boolean> {
  const tx = (await db()).transaction(s, 'readwrite');
  const cur = await tx.store.get(id);
  if (!cur) { await tx.done; return false; }
  await tx.store.put({ ...cur, ...change } as never);
  await tx.done;
  return true;
}

/** Lưu một bản thu rồi đọc lại để chắc âm thanh đã nằm trọn trong kho (đủ số byte). */
export async function saveTake(take: Take): Promise<void> {
  await put('takes', take);
  const back = await (await db()).get('audio', take.id);
  if (!back || back.bytes.byteLength !== take.blob.size) throw new Error('Bản thu chưa được lưu trọn vẹn — bộ nhớ thiết bị có thể đã đầy. Hãy xuất zip sao lưu rồi thử lại.');
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Chọn một bản thu làm bản chính của câu (bỏ chọn các bản khác cùng câu), trong một giao dịch. */
export async function keepTake(takeId: string): Promise<void> {
  const tx = (await db()).transaction('takes', 'readwrite');
  const take = await tx.store.get(takeId);
  if (take) {
    for (const other of await tx.store.index('item').getAll(take.itemId)) {
      if (other.id !== takeId && other.kept) await tx.store.put({ ...other, kept: false });
    }
    await tx.store.put({ ...take, kept: true });
  }
  await tx.done;
}

// Cấu hình nhỏ (khoá API, micro, công thức đang dùng) để ở localStorage trên chính thiết bị này.
export interface Config {
  elevenKey: string; customUrl: string; deviceId: string; claudeKey: string;
  autoNext?: boolean;       // tự sang câu sau khi bản thu đạt (mặc định bật)
  recipe?: { voiceId: string; model: string; preset: string; settings: SynthSettings };
  region?: 'bac' | 'nam';   // vùng giọng của người dẫn: quyết định tiểu từ và cách đọc số trong kịch bản
  position?: { lessonId: string; idx: number };   // chỗ đang thu dở
  welcomed?: boolean;       // đã xem màn hình chào
  lastBackup?: number;      // lần xuất zip gần nhất
  takesAtBackup?: number;   // số bản thu lúc xuất zip gần nhất
}
const KEY = 'datts.config';
export function loadConfig(): Config {
  const empty: Config = { elevenKey: '', customUrl: '', deviceId: '', claudeKey: '' };
  try { return { ...empty, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return empty; }
}
export function saveConfig(c: Config) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* chế độ riêng tư */ } }
