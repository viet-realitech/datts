import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { analyze, peaks } from './analyze';
import { put, uid, type Take } from './db';
import type { Lesson } from './curriculum';
import { plain } from './text';

/** Gói bản thu thành bộ dữ liệu kiểu LJSpeech: wavs/*.wav + metadata.csv (id|văn bản) + takes.json. */
export async function buildDataset(takes: Take[], customLessons: Lesson[] = []): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  const rows: string[] = [];
  const meta: unknown[] = [];
  const sorted = [...takes].sort((a, b) => a.itemId.localeCompare(b.itemId) || a.createdAt - b.createdAt);
  const seen = new Map<string, number>();
  for (const t of sorted) {
    const n = (seen.get(t.itemId) ?? 0) + 1; seen.set(t.itemId, n);
    const id = n === 1 ? t.itemId : `${t.itemId}_${n}`;
    files[`wavs/${id}.wav`] = new Uint8Array(await t.blob.arrayBuffer());
    rows.push(`${id}|${plain(t.text)}`);
    meta.push({ id, itemId: t.itemId, createdAt: t.createdAt, lesson: t.lessonId, text: plain(t.text), markedText: t.text, sampleRate: t.sampleRate, kept: t.kept, transcript: t.transcript, match: t.match, metrics: t.metrics });
  }
  files['metadata.csv'] = strToU8(rows.join('\n') + '\n');
  files['takes.json'] = strToU8(JSON.stringify(meta, null, 2));
  // "Bài của tôi": thiếu file này thì khôi phục xong sẽ không còn thấy các bản thu của bài tự soạn.
  files['lessons.json'] = strToU8(JSON.stringify(customLessons, null, 2));
  // WAV không nén thêm được bao nhiêu; lưu nguyên để nhanh và nhẹ RAM trên iPad.
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}

/** Đọc WAV PCM 16-bit (đúng kiểu file app ghi ra) thành mẫu float mono. */
export function readWav(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('không phải file WAV');
  let o = 12, sampleRate = 0, channels = 1, bits = 16;
  while (o + 8 <= bytes.length) {
    const id = tag(o), size = v.getUint32(o + 4, true);
    if (id === 'fmt ') { channels = v.getUint16(o + 10, true); sampleRate = v.getUint32(o + 12, true); bits = v.getUint16(o + 22, true); }
    else if (id === 'data') {
      if (bits !== 16 || !sampleRate) throw new Error('chỉ nhận WAV 16-bit');
      const n = Math.floor(Math.min(size, bytes.length - o - 8) / (2 * channels));
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < channels; c++) s += v.getInt16(o + 8 + (i * channels + c) * 2, true); samples[i] = s / channels / 32768; }
      return { samples, sampleRate };
    }
    o += 8 + size + (size % 2);
  }
  throw new Error('WAV thiếu phần âm thanh');
}

/** Nhập lại bản thu từ file zip đã xuất. Bỏ qua bản đã có sẵn (cùng câu, cùng thời điểm thu). */
export async function importDataset(file: Blob, existing: Take[], knownLessonIds: string[] = []): Promise<{ added: number; skipped: number; lessons: number }> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  if (!files['takes.json']) throw new Error('File zip này không phải bản xuất từ Datts (thiếu takes.json).');
  let lessons = 0;
  if (files['lessons.json']) {
    for (const l of JSON.parse(strFromU8(files['lessons.json'])) as Lesson[]) {
      if (l?.id && Array.isArray(l.items) && !knownLessonIds.includes(l.id)) { await put('lessons', { ...l, custom: true }); lessons++; }
    }
  }
  const meta = JSON.parse(strFromU8(files['takes.json'])) as { id: string; itemId?: string; createdAt?: number; lesson: string; text: string; markedText?: string; kept?: boolean; transcript?: string; match?: number }[];
  const have = new Set(existing.map(t => `${t.itemId}@${t.createdAt}`));
  const keptItems = new Set(existing.filter(t => t.kept).map(t => t.itemId));
  let added = 0, skipped = 0;
  for (const [i, m] of meta.entries()) {
    const wav = files[`wavs/${m.id}.wav`];
    const itemId = m.itemId ?? m.id.replace(/_\d+$/, '');
    const createdAt = m.createdAt ?? Date.now() + i;
    if (!wav || have.has(`${itemId}@${createdAt}`)) { skipped++; continue; }
    const { samples, sampleRate } = readWav(wav);
    const text = m.markedText ?? m.text;
    const kept = !!m.kept && !keptItems.has(itemId);   // không tranh chỗ bản chính đang có
    if (kept) keptItems.add(itemId);
    await put('takes', {
      id: uid(), itemId, lessonId: m.lesson, text, createdAt, sampleRate, blob: new Blob([wav.slice()], { type: 'audio/wav' }),
      metrics: analyze(samples, sampleRate, text), peaks: Array.from(peaks(samples, 160)), kept, transcript: m.transcript, match: m.match,
    });
    added++;
  }
  return { added, skipped, lessons };
}

/** Tên file chỉ gồm ký tự ASCII: có trình duyệt bỏ hẳn tên có dấu và lưu thành "download" không đuôi. */
export function safeFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  const base = (dot > 0 ? name.slice(0, dot) : name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return (base || 'datts') + ext;
}

/** iPad/iPhone: tải file qua liên kết hay hỏng khi app chạy từ Màn hình chính, nên ở đó đưa file ra bảng Chia sẻ ("Lưu vào Tệp"). */
const appleTouch = () => typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1 && /Mac|iPad|iPhone/.test(navigator.platform ?? '');

/** Đưa file cho người dùng. Phải gọi ngay trong lúc xử lý một cú chạm (bảng Chia sẻ đòi vậy); nếu không chia sẻ được thì tải theo cách thường. */
export async function saveFile(blob: Blob, name: string): Promise<void> {
  name = safeFileName(name);
  if (appleTouch() && typeof navigator.canShare === 'function') {
    const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; }
      catch (e) { if ((e as Error).name === 'AbortError') return; /* lỗi khác: thử cách thường bên dưới */ }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
export const download = (blob: Blob, name: string) => { void saveFile(blob, name); };
