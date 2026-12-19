// Hậu kỳ podcast thuần TypeScript: không phụ thuộc Web Audio để chạy được trên iPad,
// test được trong Node và cho kết quả giống hệt nhau mỗi lần render (deterministic).

// ---------- Biquad (RBJ Audio EQ Cookbook, transposed direct form II, state double) ----------

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number; z1: number; z2: number }

function makeBiquad(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): Biquad {
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, z1: 0, z2: 0 };
}

function highpass(rate: number, f0: number, q: number): Biquad {
  const w = (2 * Math.PI * f0) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  return makeBiquad((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al);
}

function lowpass(rate: number, f0: number, q: number): Biquad {
  const w = (2 * Math.PI * f0) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  return makeBiquad((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al);
}

function peaking(rate: number, f0: number, db: number, q: number): Biquad {
  const A = Math.pow(10, db / 40), w = (2 * Math.PI * f0) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  return makeBiquad(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A);
}

/** Shelf với slope S = 1 (cookbook). */
function shelf(rate: number, f0: number, db: number, high: boolean): Biquad {
  const A = Math.pow(10, db / 40), w = (2 * Math.PI * f0) / rate, c = Math.cos(w), s = Math.sin(w);
  const al = (s / 2) * Math.SQRT2; // sqrt((A + 1/A)(1/S - 1) + 2) với S = 1
  const k = 2 * Math.sqrt(A) * al;
  if (!high) {
    return makeBiquad(
      A * (A + 1 - (A - 1) * c + k), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - k),
      A + 1 + (A - 1) * c + k, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - k,
    );
  }
  return makeBiquad(
    A * (A + 1 + (A - 1) * c + k), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - k),
    A + 1 - (A - 1) * c + k, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - k,
  );
}

function step(f: Biquad, x: number): number {
  const y = f.b0 * x + f.z1;
  f.z1 = f.b1 * x - f.a1 * y + f.z2;
  f.z2 = f.b2 * x - f.a2 * y;
  return y;
}

function runChain(buf: Float32Array, chain: Biquad[]): void {
  const n = buf.length, m = chain.length;
  for (let i = 0; i < n; i++) {
    let x = buf[i];
    for (let k = 0; k < m; k++) x = step(chain[k], x);
    buf[i] = x;
  }
}

const dbToLin = (db: number) => Math.pow(10, db / 20);

// ---------- trimEdges ----------

export function trimEdges(samples: Float32Array, rate: number, leadSec = 0.04, tailSec = 0.06): Float32Array {
  const n = samples.length;
  const frame = Math.max(1, Math.round(rate * 0.01));
  const frames = Math.ceil(n / frame);
  if (frames === 0) return samples;
  const rms = new Float64Array(frames);
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    const s = f * frame, e = Math.min(n, s + frame);
    let acc = 0;
    for (let i = s; i < e; i++) acc += samples[i] * samples[i];
    rms[f] = Math.sqrt(acc / (e - s));
    if (rms[f] > peak) peak = rms[f];
  }
  // Ngưỡng tương đối để giọng nhỏ vẫn giữ được, nhưng không thấp hơn -45 dBFS để nhiễu nền bị cắt.
  const thr = Math.max(dbToLin(-45), peak * dbToLin(-40));
  let first = -1, last = -1;
  for (let f = 0; f < frames; f++) if (rms[f] >= thr) { if (first < 0) first = f; last = f; }
  if (first < 0) return samples;

  const start = Math.max(0, first * frame - Math.round(leadSec * rate));
  const end = Math.min(n, (last + 1) * frame + Math.round(tailSec * rate));
  const out = samples.slice(start, end);
  const fade = Math.min(Math.round(rate * 0.005), out.length >> 1);
  if (fade > 0) {
    if (start > 0) for (let i = 0; i < fade; i++) out[i] *= i / fade;
    if (end < n) for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  }
  return out;
}

// ---------- pauses ----------

export type PauseKind = 'none' | 'short' | 'question' | 'long' | 'beat' | 'topic';

const PAUSES: Record<PauseKind, [mean: number, lo: number, hi: number]> = {
  none: [120, 90, 160],
  short: [550, 400, 800],
  question: [650, 450, 900],
  beat: [800, 600, 1000],
  long: [1000, 800, 1400],
  topic: [1700, 1400, 2200],
};

export function pauseSeconds(kind: PauseKind, words: number, rng: () => number): number {
  const [base, lo, hi] = PAUSES[kind] ?? PAUSES.short;
  let mean = base;
  // Câu dài thì người nghe cần nghỉ lâu hơn; chỉ dịch trung bình, giữ nguyên biên để không lố.
  if (kind === 'short' || kind === 'question') {
    mean *= Math.min(1.4, Math.max(0.85, 1 + 0.02 * ((Number.isFinite(words) ? words : 15) - 15)));
  }
  const sd = 0.15 * mean;
  for (let tries = 0; tries < 32; tries++) {
    const u1 = 1 - rng(), u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const v = mean + sd * z;
    if (v >= lo && v <= hi) return v / 1000;
  }
  return Math.min(hi, Math.max(lo, mean)) / 1000;
}

export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- room tone ----------

export function roomTone(length: number, rate: number, rms = 0.0007, seed = 1): Float32Array {
  const out = new Float32Array(Math.max(0, Math.floor(length)));
  if (out.length === 0 || rms <= 0) return out;
  const rng = seededRng(seed);
  const hiCut = Math.min(7000, rate * 0.45);
  const chain = [highpass(rate, 100, 0.7071), highpass(rate, 100, 0.7071), lowpass(rate, hiCut, 0.7071), lowpass(rate, hiCut, 0.7071)];
  // Pink noise (Paul Kellet, bản "refined").
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  const pink = () => {
    const w = rng() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    const p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    return p;
  };
  // Pre-roll để bộ lọc và trạng thái pink ổn định, tránh "thump" ở đầu.
  const pre = Math.round(rate * 0.5);
  for (let i = 0; i < pre; i++) { let x = pink(); for (const f of chain) x = step(f, x); }
  let acc = 0;
  for (let i = 0; i < out.length; i++) {
    let x = pink();
    for (let k = 0; k < 4; k++) x = step(chain[k], x);
    out[i] = x;
    acc += x * x;
  }
  const cur = Math.sqrt(acc / out.length);
  if (cur > 0) { const g = rms / cur; for (let i = 0; i < out.length; i++) out[i] *= g; }
  return out;
}

// ---------- BS.1770-4 loudness ----------

/** Hệ số K-weighting tính lại theo sample rate, cùng cách libebur128 (ffmpeg dùng). */
function kWeighting(rate: number): Biquad[] {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / rate);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  const pre = makeBiquad(
    (Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0,
    1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0,
  );
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / rate);
  const d = 1 + K / Q + K * K;
  const rlb = makeBiquad(1, -2, 1, 1, (2 * (K * K - 1)) / d, (1 - K / Q + K * K) / d);
  return [pre, rlb];
}

export function loudnessLufs(samples: Float32Array, rate: number): number {
  const [f1, f2] = kWeighting(rate);
  const hop = Math.round(rate * 0.1); // 400 ms block, 75 % overlap = 4 sub-block 100 ms
  const subs = Math.floor(samples.length / hop);
  if (subs < 4) return -Infinity;
  const sub = new Float64Array(subs);
  for (let s = 0, i = 0; s < subs; s++) {
    let acc = 0;
    for (const e = i + hop; i < e; i++) { const y = step(f2, step(f1, samples[i])); acc += y * y; }
    sub[s] = acc;
  }
  const nb = subs - 3, len = 4 * hop;
  const z = new Float64Array(nb);
  const absZ = Math.pow(10, (-70 + 0.691) / 10);
  let sum = 0, cnt = 0;
  for (let b = 0; b < nb; b++) {
    z[b] = (sub[b] + sub[b + 1] + sub[b + 2] + sub[b + 3]) / len;
    if (z[b] > absZ) { sum += z[b]; cnt++; }
  }
  if (cnt === 0) return -Infinity;
  const relZ = (sum / cnt) * 0.1; // -10 LU
  sum = 0; cnt = 0;
  for (let b = 0; b < nb; b++) if (z[b] > absZ && z[b] > relZ) { sum += z[b]; cnt++; }
  if (cnt === 0) return -Infinity;
  return -0.691 + 10 * Math.log10(sum / cnt);
}

// ---------- master ----------

export interface MasterOptions { targetLufs?: number; ceilingDb?: number; roomToneRms?: number; seed?: number; voiceChain?: boolean }

function compress(buf: Float32Array, rate: number): void {
  const T = -18, R = 2, W = 3;
  const det = 1 - Math.exp(-1 / (0.005 * rate)); // cửa sổ RMS ~5 ms
  const att = Math.exp(-1 / (0.012 * rate)), rel = Math.exp(-1 / (0.18 * rate));
  const slope = 1 / R - 1;
  let p = 0, g = 0; // g: dB giảm (≤ 0)
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    p += det * (x * x - p);
    const L = 10 * Math.log10(p + 1e-20), over = L - T;
    let target = 0;
    if (2 * over > W) target = slope * over;
    else if (2 * over > -W) { const t = over + W / 2; target = (slope * t * t) / (2 * W); }
    g = target < g ? att * g + (1 - att) * target : rel * g + (1 - rel) * target;
    buf[i] = x * Math.pow(10, g / 20);
  }
}

/** Look-ahead limiter: min trượt trên cửa sổ L+1 rồi trung bình hộp L+1 ⇒ gain tại mỗi mẫu
 *  luôn ≤ gain cần thiết của chính mẫu đó, nên không bao giờ vượt trần; ramp mượt trong L mẫu. */
function limit(buf: Float32Array, rate: number, ceiling: number): void {
  const n = buf.length;
  const L = Math.max(1, Math.round(rate * 0.005));
  const W = L + 1;
  const relC = 1 - Math.exp(-1 / (0.06 * rate));
  const dqV = new Float64Array(W + 1), dqI = new Int32Array(W + 1); // deque đơn điệu (ring)
  let head = 0, tail = 0, size = 0;
  const box = new Float64Array(W); let boxSum = W, boxPos = 0; box.fill(1);
  let r = 1;
  for (let t = 0; t < n + 2 * L; t++) {
    // đưa g_req[t] vào deque
    const a = t < n ? Math.abs(buf[t]) : 0;
    const req = a > ceiling ? ceiling / a : 1;
    while (size > 0 && dqV[(tail - 1 + W + 1) % (W + 1)] >= req) { tail = (tail - 1 + W + 1) % (W + 1); size--; }
    dqV[tail] = req; dqI[tail] = t; tail = (tail + 1) % (W + 1); size++;
    const j = t - L; // m[j] = min(req[j..j+L]) đã đủ dữ liệu
    if (j < 0) continue;
    while (dqI[head] < j) { head = (head + 1) % (W + 1); size--; }
    const m = dqV[head];
    r = m < r ? m : r + relC * (1 - r);
    if (r > m) r = m;
    boxSum += r - box[boxPos]; box[boxPos] = r; boxPos = (boxPos + 1) % W;
    // hộp đang chứa r[j-L..j] ⇒ đây là s[j]
    if (j < n) {
      let y = buf[j] * Math.min(1, boxSum / W);
      if (y > ceiling) y = ceiling; else if (y < -ceiling) y = -ceiling;
      buf[j] = y;
    }
  }
}

export function master(samples: Float32Array, rate: number, opts: MasterOptions = {}): Float32Array {
  const target = opts.targetLufs ?? -16;
  const ceiling = dbToLin(opts.ceilingDb ?? -1.5);
  const toneRms = opts.roomToneRms ?? 0.0007;
  const out = samples.slice();
  let peak = 0;
  for (let i = 0; i < out.length; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
  if (peak === 0 || !Number.isFinite(loudnessLufs(out, rate))) return out;

  if (opts.voiceChain !== false) {
    runChain(out, [
      highpass(rate, 80, Math.SQRT1_2),
      peaking(rate, 300, -1.5, 1),
      shelf(rate, 150, 1.5, false),
      peaking(rate, Math.min(3500, rate * 0.45), 2, 1),
      shelf(rate, Math.min(10000, rate * 0.45), 1, true),
    ]);
    compress(out, rate);
  }

  let lufs = loudnessLufs(out, rate);
  if (!Number.isFinite(lufs)) return samples.slice();
  if (toneRms > 0) {
    // Thêm nền ở mức rms/gain để sau khi chuẩn hoá loudness nền đúng bằng mức yêu cầu.
    const gain = dbToLin(target - lufs);
    const tone = roomTone(out.length, rate, toneRms / gain, opts.seed ?? 1);
    for (let i = 0; i < out.length; i++) out[i] += tone[i];
    lufs = loudnessLufs(out, rate);
  }

  // Gain → limiter → đo lại; vài vòng để bù phần loudness limiter "ăn" mất.
  for (let it = 0; it < 4; it++) {
    const g = dbToLin(target - lufs);
    for (let i = 0; i < out.length; i++) out[i] *= g;
    limit(out, rate, ceiling);
    lufs = loudnessLufs(out, rate);
    if (Math.abs(lufs - target) < 0.05) break;
  }
  return out;
}
