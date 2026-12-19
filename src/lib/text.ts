/** Bỏ ký hiệu nhấn (*từ*) để lấy văn bản thuần dùng làm transcript. */
export const plain = (s: string) => s.replace(/\*/g, '').replace(/\s+/g, ' ').trim();

/** Chuẩn hoá để so khớp: chữ thường, bỏ dấu câu (giữ dấu thanh tiếng Việt). */
export function normalize(s: string): string[] {
  return plain(s).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
}

/** Tiếng Việt: mỗi âm tiết cách nhau một dấu cách. */
export const countSyllables = (s: string) => normalize(s).length;

export interface DiffWord { word: string; ok: boolean }
/** So bản đọc (ASR) với kịch bản; trả về độ khớp 0..1 và từng từ kịch bản có được đọc đúng không. */
export function compare(script: string, heard: string): { score: number; words: DiffWord[] } {
  const a = normalize(script), b = normalize(heard);
  const m = a.length, n = b.length;
  if (!m) return { score: n ? 0 : 1, words: [] };
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array<number>(n).fill(0)]);
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  const words: DiffWord[] = [];
  let i = m, j = n;
  while (i > 0) {
    if (j > 0 && a[i - 1] === b[j - 1] && d[i][j] === d[i - 1][j - 1]) { words.push({ word: a[i - 1], ok: true }); i--; j--; }
    else if (j > 0 && d[i][j] === d[i - 1][j - 1] + 1) { words.push({ word: a[i - 1], ok: false }); i--; j--; }
    else if (d[i][j] === d[i - 1][j] + 1) { words.push({ word: a[i - 1], ok: false }); i--; }
    else j--;
  }
  words.reverse();
  // Điểm = tỉ lệ chữ trong kịch bản được đọc đúng. Chữ máy nghe thừa (tiếng đệm) không làm mất điểm.
  return { score: words.filter(w => w.ok).length / m, words };
}

// Viết tắt có dấu chấm nhưng không kết câu.
const ABBR = /(?:^|[\s(“"'])(?:TP|Tp|tp|TS|ThS|PGS|GS|BS|Th|Ths|Mr|Mrs|Dr|St|Q|P|Đ|đ|v\.v|vv|No)\.$/;

/** Tách văn bản dài thành các câu để thu/đọc từng câu. Không dùng lookbehind (Safari cũ không hiểu và sẽ trắng trang). */
export function splitSentences(s: string): string[] {
  const out: string[] = [];
  for (const line of s.replace(/\r/g, '').split(/\n+/)) {
    // Dấu kết câu, kèm ngoặc kép/ngoặc đơn đóng nếu có, rồi tới khoảng trắng.
    const re = /[.!?…]+["”’')\]]*(?=\s|$)/g;
    let start = 0, m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const end = m.index + m[0].length;
      const piece = line.slice(start, end);
      const rest = line.slice(end).trimStart();
      // "TP. Hồ Chí Minh", "v.v." hay dấu ba chấm giữa câu (chữ sau viết thường) thì chưa phải hết câu.
      if (m[0].startsWith('.') && ABBR.test(piece)) continue;
      if (/^[…]|^\.{3}/.test(m[0]) && rest && /^\p{Ll}/u.test(rest)) continue;
      if (piece.trim().length > 1) out.push(piece.trim());
      start = end;
    }
    const tail = line.slice(start).trim();
    if (tail.length > 1) out.push(tail);
  }
  return out;
}

/** Bẻ một câu quá dài ở dấu phẩy (hoặc khoảng trắng) gần giới hạn nhất, để một lần gọi máy chủ không vượt thời gian chờ. */
function wrapLong(sentence: string, max: number): string[] {
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
    cut = cut > max * 0.4 ? cut + 1 : head.lastIndexOf(' ');
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Gom câu thành các đoạn ≤ `max` ký tự để tổng hợp bài dài. */
export function chunkText(s: string, max = 700): string[] {
  const out: string[] = [];
  for (const para of s.replace(/\r/g, '').split(/\n\s*\n|\n/).map(p => p.trim()).filter(Boolean)) {
    let cur = '';
    for (const sent of splitSentences(para).flatMap(x => wrapLong(x, max))) {
      if (cur && (cur + ' ' + sent).length > max) { out.push(cur); cur = sent; }
      else cur = cur ? cur + ' ' + sent : sent;
    }
    if (cur) out.push(cur);
  }
  return out;
}
