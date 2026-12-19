/** Ghép nhạc mở đầu và nhạc kết vào bản đọc. Nhạc do người dùng tự chọn file. */

export interface Clip { samples: Float32Array; rate: number }

/** Đổi tần số lấy mẫu bằng nội suy tuyến tính — đủ tốt cho nhạc nền nằm dưới giọng nói. */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to || !samples.length) return samples;
  const out = new Float32Array(Math.max(1, Math.round((samples.length * to) / from)));
  const step = from / to;
  for (let i = 0; i < out.length; i++) {
    const x = i * step, j = Math.floor(x), f = x - j;
    out[i] = samples[j] * (1 - f) + (samples[Math.min(samples.length - 1, j + 1)] ?? 0) * f;
  }
  return out;
}

const peakOf = (a: Float32Array) => { let p = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > p) p = v; } return p; };

export const INTRO_SEC = 6;      // nhạc mở đầu phát tối đa bấy nhiêu giây
export const OUTRO_SEC = 9;      // nhạc kết phát tối đa bấy nhiêu giây
const OVERLAP = 1.5;             // giọng vào khi nhạc còn chừng này giây, và nhạc kết vào khi giọng còn chừng này
const FADE = 2.5;                // nhạc tắt dần trong chừng này giây
const MUSIC_LEVEL = 0.5;         // nhạc nhỏ hơn giọng khoảng 6 dB

/** Cắt nhạc còn tối đa `maxSec`, chỉnh âm lượng theo giọng, vào nhanh (40 ms) và tắt dần ở cuối. */
function shape(music: Clip, rate: number, maxSec: number, voicePeak: number): Float32Array {
  const src = resample(music.samples, music.rate, rate);
  const out = src.slice(0, Math.min(src.length, Math.round(maxSec * rate)));
  const p = peakOf(out);
  const gain = p > 0 ? (voicePeak * MUSIC_LEVEL) / p : 0;
  const fadeIn = Math.min(out.length, Math.round(0.04 * rate)), fadeOut = Math.min(out.length, Math.round(FADE * rate));
  for (let i = 0; i < out.length; i++) {
    let g = gain;
    if (i < fadeIn) g *= i / fadeIn;
    const fromEnd = out.length - 1 - i;
    if (fromEnd < fadeOut) g *= fromEnd / fadeOut;
    out[i] *= g;
  }
  return out;
}

/** Trả về cả tập: [nhạc mở đầu → giọng (chồng lên đuôi nhạc)] … [giọng → nhạc kết (vào dưới câu cuối)]. */
export function mixEpisode(voice: Float32Array, rate: number, music: { intro?: Clip; outro?: Clip }): Float32Array {
  return mixEpisodeAt(voice, rate, music).audio;
}
/** Như mixEpisode, kèm thời điểm (giây) giọng bắt đầu trong bản ghép — để tính mốc chương và phụ đề. */
export function mixEpisodeAt(voice: Float32Array, rate: number, music: { intro?: Clip; outro?: Clip }): { audio: Float32Array; voiceStart: number } {
  const vp = peakOf(voice) || 1;
  const intro = music.intro ? shape(music.intro, rate, INTRO_SEC, vp) : new Float32Array(0);
  const outro = music.outro ? shape(music.outro, rate, OUTRO_SEC, vp) : new Float32Array(0);
  const lap = Math.round(OVERLAP * rate);
  const voiceAt = Math.max(0, intro.length - Math.min(lap, intro.length));
  const outroAt = outro.length ? voiceAt + Math.max(0, voice.length - Math.min(lap, voice.length)) : 0;
  const out = new Float32Array(Math.max(voiceAt + voice.length, outroAt + outro.length, intro.length));
  out.set(intro, 0);
  for (let i = 0; i < voice.length; i++) out[voiceAt + i] += voice[i];
  for (let i = 0; i < outro.length; i++) out[outroAt + i] += outro[i];
  return { audio: out, voiceStart: voiceAt / rate };
}

/** Đưa đỉnh về khoảng -1 dB. */
export function normalize(a: Float32Array, target = 0.89): Float32Array {
  const p = peakOf(a);
  if (p > 0) { const g = target / p; for (let i = 0; i < a.length; i++) a[i] *= g; }
  return a;
}
