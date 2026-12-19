import { httpError, type Engine, type SynthRequest } from './types';

/**
 * Máy chủ mã nguồn mở tự chạy — `server/datts_server.py` (VieNeu-TTS) hoặc bất kỳ máy chủ nào theo cùng hợp đồng:
 * POST {url}/synthesize, multipart gồm text, speed, temperature, ref_text và các file ref_audio (WAV);
 * trả về thân là âm thanh. GET {url}/health trả JSON có `engine`.
 */
/** Độ giống giọng thật (0..1) mà máy chủ chấm cho từng bản đọc, nếu có. */
export const similarity = new WeakMap<Blob, number>();

/** Địa chỉ dán vào có dạng `https://máy-chủ#khoá`: phần sau dấu # là khoá riêng, gửi kèm mọi yêu cầu. */
export function parseServer(raw: string): { base: string; headers: Record<string, string> } {
  const [url, key = ''] = raw.trim().split('#');
  return { base: url.replace(/\/+$/, ''), headers: key ? { Authorization: `Bearer ${key}` } : {} };
}
const GONE = 'Không gọi được máy chủ riêng. Kiểm tra máy chủ còn chạy và địa chỉ trong mục Dữ liệu còn đúng (địa chỉ đổi mỗi lần chạy lại).';
/** fetch tới máy chủ riêng, kèm khoá; lỗi mạng thành một câu người dùng hiểu được. */
async function call(raw: string, path: string, init: RequestInit = {}): Promise<Response> {
  const { base, headers } = parseServer(raw);
  try { return await fetch(base + path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } }); }
  catch { throw new Error(GONE); }
}

export function custom(url: string): Engine {
  return {
    id: 'custom', label: 'Máy chủ riêng', needsVoice: false,
    models: async () => [{ id: 'default', name: 'Model của máy chủ', vi: true }],
    createVoice: async () => '',
    deleteVoice: async () => {},
    async synthesize(req: SynthRequest) {
      const fd = new FormData();
      fd.append('text', req.text);
      fd.append('ref_text', req.clips.map(c => c.text).join(' '));
      fd.append('speed', String(req.settings.speed));
      fd.append('temperature', String(req.settings.temperature ?? 0.8));
      if (req.finetuned) fd.append('voice', 'finetuned');
      else if (req.presetVoice) fd.append('voice', `preset:${req.presetVoice}`);
      else for (const c of req.clips) fd.append('ref_audio', c.blob, c.name);
      const res = await call(url, '/synthesize', { method: 'POST', body: fd });
      if (!res.ok) throw await httpError(res);
      const blob = await res.blob();
      const sim = Number(res.headers.get('X-Similarity'));
      if (res.headers.has('X-Similarity') && Number.isFinite(sim)) similarity.set(blob, sim);
      return blob;
    },
  };
}

export interface TrainStatus { state: 'idle' | 'preparing' | 'training' | 'packaging' | 'done' | 'error'; step: number; total: number; eval_loss: number | null; message: string; log: string[] }
export interface ServerHealth {
  engine?: string; gpu?: boolean; can_train?: boolean; finetuned?: boolean; min_clips?: number;
  boot?: string; needs_key?: boolean; authorized?: boolean;
  dataset?: { clips: number; seconds: number }; train?: TrainStatus;
}
async function json<T>(res: Response): Promise<T> { if (!res.ok) throw await httpError(res); return res.json() as Promise<T>; }

export const serverHealth = async (url: string) => json<ServerHealth>(await call(url, '/health'));
export async function checkServer(url: string): Promise<string> {
  const h = await serverHealth(url);
  if (h.needs_key && !h.authorized) throw new Error('Máy chủ này cần khoá. Hãy dán nguyên dòng địa chỉ Colab in ra, gồm cả phần sau dấu #.');
  return h.engine ?? 'máy chủ không tên';
}
export const clearDataset = async (url: string) => json<unknown>(await call(url, '/dataset', { method: 'DELETE' }));
export async function uploadClip(url: string, name: string, text: string, blob: Blob) {
  const fd = new FormData();
  fd.append('name', name); fd.append('text', text); fd.append('file', blob, `${name}.wav`);
  return json<{ clips: number; seconds: number }>(await call(url, '/dataset/clip', { method: 'POST', body: fd }));
}
export async function startTrain(url: string, epochs: number) {
  const fd = new FormData();
  fd.append('epochs', String(epochs));
  return json<TrainStatus>(await call(url, '/train', { method: 'POST', body: fd }));
}
/** Nhờ máy chủ đổi WAV thành MP3 (ffmpeg). */
export async function encodeMp3(url: string, wav: Blob): Promise<Blob> {
  const fd = new FormData();
  fd.append('file', wav, 'audio.wav');
  const res = await call(url, '/encode', { method: 'POST', body: fd });
  if (!res.ok) throw await httpError(res);
  return res.blob();
}
export const trainStatus = async (url: string) => json<TrainStatus>(await call(url, '/train/status'));
export interface PresetVoice { name: string; label: string }
/** Giọng dựng sẵn của máy chủ, dùng làm người dẫn thứ hai. */
export const presetVoices = async (url: string) => (await json<{ voices: PresetVoice[] }>(await call(url, '/voices'))).voices;
