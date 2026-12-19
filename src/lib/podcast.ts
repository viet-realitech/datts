import type { Take } from './db';
import { splitSentences } from './text';

/** Ngữ điệu của một đoạn. Mỗi ngữ điệu ứng với vài câu trong giáo trình, dùng làm mẫu khi clone nhanh. */
export const STYLES = [
  { id: 'chao', label: 'Chào, tươi', items: ['ctx-2-1', 'train-4-1', 'train-4-9', 'full-1-2'] },
  { id: 'ke', label: 'Kể bình thường', items: ['ctx-1-1', 'train-1-1', 'train-3-1', 'cau-1-3', 'train-1-6'] },
  { id: 'hoi', label: 'Hỏi, gợi mở', items: ['ctx-1-2', 'train-5-1', 'train-5-2', 'train-4-13'] },
  { id: 'cam-than', label: 'Ngạc nhiên, hào hứng', items: ['train-5-3', 'train-5-6', 'ctx-2-7', 'ctx-1-3'] },
  { id: 'tam-tinh', label: 'Tâm tình, chậm', items: ['ctx-2-5', 'ctx-2-2', 'train-4-8', 'train-1-30'] },
  { id: 'nghiem', label: 'Nghiêm túc, số liệu', items: ['ctx-2-4', 'train-6-1', 'train-3-7', 'cau-2-4'] },
  { id: 'ket', label: 'Chốt, kết', items: ['ctx-1-8', 'ctx-2-8', 'train-4-22', 'train-4-30'] },
] as const;
export type StyleId = (typeof STYLES)[number]['id'];
export const STYLE_IDS = STYLES.map(s => s.id) as [StyleId, ...StyleId[]];

export type Pause = 'none' | 'short' | 'long' | 'beat';
export type Region = 'bac' | 'nam';
export type Format = 'solo' | 'duo';
/** Một đoạn đọc liền hơi. `pause` là quãng nghỉ SAU đoạn; `take` tăng lên mỗi lần bấm "Đọc lại" để lấy một lượt đọc khác. */
export interface Segment { id: string; speaker: 'A' | 'B'; style: StyleId; text: string; pause: Pause; take: number }
export interface Chapter { title: string; segment: number }
export interface Script { title: string; description: string; chapters: Chapter[]; segments: Segment[] }
export const PAUSES: { id: Pause; label: string }[] = [
  { id: 'none', label: 'Nối liền' }, { id: 'short', label: 'Nghỉ ngắn' }, { id: 'beat', label: 'Lặng một nhịp' }, { id: 'long', label: 'Nghỉ dài, sang ý mới' },
];

/** Bản nháp kiểu cũ đánh dấu "nghỉ dài TRƯỚC đoạn" (newPara); đổi sang "nghỉ SAU đoạn" và bổ sung trường mới. */
export function upgradeSegments(list: unknown[]): Segment[] {
  const old = list as (Partial<Segment> & { newPara?: boolean })[];
  return old.map((s, i) => ({
    id: s.id ?? `m${i}`, speaker: s.speaker ?? 'A', style: s.style ?? 'ke', text: s.text ?? '', take: s.take ?? 0,
    pause: s.pause ?? (old[i + 1]?.newPara ? 'long' : 'short'),
  }));
}

export const TONES = [
  { id: 'tro-chuyen', label: 'Trò chuyện thân mật', brief: 'Một người dẫn nói chuyện trực tiếp với người nghe, xưng "mình", gọi "bạn". Câu ngắn, có câu hỏi tu từ, có ví dụ đời thường.' },
  { id: 'thuyet-minh', label: 'Thuyết minh', brief: 'Giọng thuyết minh phim tài liệu: điềm tĩnh, giàu hình ảnh, không xưng hô với người nghe.' },
  { id: 'ke-chuyen', label: 'Kể chuyện', brief: 'Kể một câu chuyện có mở, thắt, gỡ; nhịp chậm, có khoảng lặng trước chi tiết quan trọng.' },
  { id: 'giai-thich', label: 'Giải thích kiến thức', brief: 'Giải thích một vấn đề cho người không chuyên: đi từ ví dụ quen thuộc tới ý chính, mỗi ý một đoạn.' },
] as const;
export type ToneId = (typeof TONES)[number]['id'];

/** Kịch bản dán sẵn: gộp câu kể ngắn cho liền hơi, tách riêng câu hỏi/cảm thán, đoán ngữ điệu từ dấu câu và vị trí. */
export function scriptFromText(text: string): Segment[] {
  const out: Segment[] = [];
  const paras = text.normalize('NFC').replace(/\r/g, '').split(/\n\s*\n|\n/).map(p => p.trim()).filter(Boolean);
  paras.forEach((p, pi) => {
    let cur = '';
    const flush = () => {
      if (!cur) return;
      const t = cur.trim();
      const style: StyleId = /\?["”'’]?$/.test(t) ? 'hoi' : /!["”'’]?$/.test(t) ? 'cam-than' : pi === 0 && !out.length ? 'chao' : pi === paras.length - 1 && paras.length > 1 ? 'ket' : 'ke';
      out.push({ id: `p${pi}-${out.length}`, speaker: 'A', style, text: t, pause: 'short', take: 0 });
      cur = '';
    };
    for (const s of splitSentences(p)) {
      const special = /[?!]["”'’]?$/.test(s);
      if (cur && (special || (cur + ' ' + s).length > 200)) flush();
      cur = cur ? `${cur} ${s}` : s;
      if (special) flush();
    }
    flush();
    if (out.length && pi < paras.length - 1) out[out.length - 1].pause = 'long';   // hết một đoạn văn: nghỉ dài
  });
  return out;
}

/** Loại quãng nghỉ thực tế sau một đoạn: câu hỏi/cảm thán được nghỉ lâu hơn câu kể một chút. */
export function pauseKind(seg: Segment): 'none' | 'short' | 'question' | 'long' | 'beat' {
  return seg.pause === 'short' && /[?!]["”'’]?$/.test(seg.text.trim()) ? 'question' : seg.pause;
}

/** Phụ đề SRT từ mốc thời gian của từng đoạn. */
export function toSrt(cues: { start: number; end: number; text: string }[]): string {
  const t = (s: number) => {
    const ms = Math.max(0, Math.round(s * 1000));
    const p = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return cues.map((c, i) => `${i + 1}\n${t(c.start)} --> ${t(c.end)}\n${c.text}\n`).join('\n');
}
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Bản thu của người dùng hợp với ngữ điệu này nhất (3–8 giây, đã chọn làm bản chính). */
export function referenceFor(style: StyleId, takes: Take[]): Take | undefined {
  const ok = (t: Take) => t.kept && t.metrics.duration >= 3 && t.metrics.duration <= 8.5 && t.metrics.score >= 55;
  for (const id of STYLES.find(s => s.id === style)!.items) {
    const t = takes.find(t => t.itemId === id && ok(t));
    if (t) return t;
  }
  return undefined;
}
