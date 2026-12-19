import { describe, expect, it } from 'vitest';
import { loudnessLufs, master, pauseSeconds, roomTone, seededRng, trimEdges, type PauseKind } from '../src/lib/master';

const R = 48000;

function rmsOf(x: Float32Array, s = 0, e = x.length): number {
  let a = 0;
  for (let i = s; i < e; i++) a += x[i] * x[i];
  return Math.sqrt(a / (e - s));
}
const db = (v: number) => 20 * Math.log10(v);

function sine(sec: number, rate: number, amp: number, f = 997): Float32Array {
  const n = Math.round(sec * rate), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * f * i) / rate);
  return out;
}

/** Tín hiệu giống giọng nói: nhiễu băng 200–3k điều biên 4 Hz, từng cụm 1.5 s cách nhau bởi khoảng lặng 0.6 s (digital zero). */
function speechLike(rate: number, seed = 7, bursts = 8): { x: Float32Array; gaps: [number, number][] } {
  const rng = seededRng(seed);
  const burst = Math.round(1.5 * rate), gap = Math.round(0.6 * rate);
  const x = new Float32Array(bursts * (burst + gap));
  const gaps: [number, number][] = [];
  let lp = 0, hp = 0, prev = 0;
  const aL = 1 - Math.exp((-2 * Math.PI * 3000) / rate), aH = Math.exp((-2 * Math.PI * 200) / rate);
  let p = 0;
  for (let b = 0; b < bursts; b++) {
    const amp = 0.15 + 0.25 * rng();
    for (let i = 0; i < burst; i++, p++) {
      const w = rng() * 2 - 1;
      lp += aL * (w - lp);
      hp = aH * (hp + lp - prev); prev = lp;
      const env = 0.55 + 0.45 * Math.sin((2 * Math.PI * 4 * i) / rate);
      const fade = Math.min(1, i / (0.02 * rate), (burst - i) / (0.02 * rate));
      x[p] = 3 * amp * env * fade * hp;
    }
    gaps.push([p, p + gap]);
    p += gap;
  }
  return { x, gaps };
}

describe('trimEdges', () => {
  it('cuts 0.8 s lead and 0.5 s tail of low noise around a 1 s tone', () => {
    const rng = seededRng(3);
    const lead = Math.round(0.8 * R), tone = R, tail = Math.round(0.5 * R);
    const x = new Float32Array(lead + tone + tail);
    for (let i = 0; i < x.length; i++) x[i] = (rng() * 2 - 1) * 0.001;
    for (let i = 0; i < tone; i++) x[lead + i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / R);
    const y = trimEdges(x, R);
    expect(y.length / R).toBeGreaterThan(1.08);
    expect(y.length / R).toBeLessThan(1.12);
    expect(Math.abs(y[0])).toBeLessThan(1e-3); // fade-in tại điểm cắt
  });

  it('keeps content when there is no silence', () => {
    const x = sine(1, R, 0.5, 440);
    const y = trimEdges(x, R);
    expect(y.length).toBe(x.length);
    expect(Array.from(y.subarray(1000, 1010))).toEqual(Array.from(x.subarray(1000, 1010)));
  });

  it('returns the input when all silent', () => {
    const x = new Float32Array(R);
    expect(trimEdges(x, R)).toBe(x);
    const quiet = new Float32Array(R).fill(0.0001);
    expect(trimEdges(quiet, R)).toBe(quiet);
  });
});

describe('pauseSeconds', () => {
  const ranges: Record<PauseKind, [number, number, number]> = {
    none: [120, 90, 160], short: [550, 400, 800], question: [650, 450, 900],
    beat: [800, 600, 1000], long: [1000, 800, 1400], topic: [1700, 1400, 2200],
  };
  for (const [kind, [mean, lo, hi]] of Object.entries(ranges) as [PauseKind, [number, number, number]][]) {
    it(`${kind}: inside range over 2000 draws, mean within 8 %`, () => {
      const rng = seededRng(42);
      let sum = 0;
      for (let i = 0; i < 2000; i++) {
        const v = pauseSeconds(kind, 15, rng) * 1000;
        expect(v).toBeGreaterThanOrEqual(lo);
        expect(v).toBeLessThanOrEqual(hi);
        sum += v;
      }
      expect(Math.abs(sum / 2000 - mean) / mean).toBeLessThan(0.08);
    });
  }

  it('longer sentences give longer short pauses', () => {
    const avg = (words: number) => {
      const rng = seededRng(9);
      let s = 0;
      for (let i = 0; i < 2000; i++) s += pauseSeconds('short', words, rng);
      return s / 2000;
    };
    expect(avg(35)).toBeGreaterThan(avg(15) * 1.1);
    expect(avg(15)).toBeGreaterThan(avg(3));
  });

  it('is deterministic for a seed', () => {
    const a = seededRng(5), b = seededRng(5);
    for (let i = 0; i < 50; i++) expect(pauseSeconds('long', 10, a)).toBe(pauseSeconds('long', 10, b));
  });
});

describe('roomTone', () => {
  it('has the requested RMS', () => {
    const t = roomTone(R * 2, R, 0.0007, 1);
    expect(t.length).toBe(R * 2);
    expect(Math.abs(rmsOf(t) / 0.0007 - 1)).toBeLessThan(0.1);
    expect(Array.from(roomTone(1000, R, 0.0007, 4))).toEqual(Array.from(roomTone(1000, R, 0.0007, 4)));
  });

  it('keeps most energy between 100 Hz and 7 kHz', () => {
    const N = 4096;
    const t = roomTone(N + R, R, 0.001, 2).subarray(R, R + N);
    let inBand = 0, total = 0;
    for (let k = 1; k < N / 2; k++) {
      let re = 0, im = 0;
      const w = (2 * Math.PI * k) / N;
      for (let n = 0; n < N; n++) {
        const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);
        re += t[n] * h * Math.cos(w * n); im -= t[n] * h * Math.sin(w * n);
      }
      const p = re * re + im * im, f = (k * R) / N;
      total += p;
      if (f >= 100 && f <= 7000) inBand += p;
    }
    expect(inBand / total).toBeGreaterThan(0.8);
  });
});

describe('loudnessLufs', () => {
  for (const rate of [48000, 44100]) {
    it(`997 Hz sine at -18 dBFS = -21 LUFS at ${rate} Hz`, () => {
      const l = loudnessLufs(sine(5, rate, 0.1259), rate);
      expect(Math.abs(l - -21.0)).toBeLessThan(0.3);
      const l2 = loudnessLufs(sine(5, rate, 0.2518), rate);
      expect(Math.abs(l2 - l - 6.02)).toBeLessThan(0.05);
    });
  }
  it('silence is -Infinity', () => {
    expect(loudnessLufs(new Float32Array(R * 2), R)).toBe(-Infinity);
  });
});

describe('master', () => {
  const { x, gaps } = speechLike(R);
  const y = master(x, R, { seed: 11 });
  const ceil = Math.pow(10, -1.5 / 20);

  it('keeps length and hits -16 LUFS', () => {
    expect(y.length).toBe(x.length);
    expect(y).not.toBe(x);
    expect(Math.abs(loudnessLufs(y, R) - -16)).toBeLessThan(0.5);
  });

  it('never exceeds the ceiling', () => {
    let peak = 0;
    for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]));
    expect(peak).toBeLessThanOrEqual(ceil + 1e-4);
  });

  it('fills gaps with room tone', () => {
    const [s, e] = gaps[3];
    const g = db(rmsOf(y, s + Math.round(0.2 * R), e - Math.round(0.1 * R)));
    expect(g).toBeGreaterThan(-70);
    expect(g).toBeLessThan(-55);
  });

  it('is deterministic and voiceChain:false still normalises', () => {
    expect(Array.from(master(x, R, { seed: 11 }).subarray(50000, 50100))).toEqual(Array.from(y.subarray(50000, 50100)));
    const z = master(x, R, { seed: 11, voiceChain: false, targetLufs: -18 });
    expect(Math.abs(loudnessLufs(z, R) - -18)).toBeLessThan(0.5);
  });

  it('returns a copy for silence', () => {
    const s = new Float32Array(R);
    const o = master(s, R);
    expect(o).not.toBe(s);
    expect(o.every((v) => v === 0)).toBe(true);
  });
});
