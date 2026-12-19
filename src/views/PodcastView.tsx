import { useEffect, useMemo, useRef, useState } from 'react';
import { all, del, put, uid, type Asset, type Voice } from '../lib/db';
import { getEngine } from '../lib/engines';
import { presetVoices, type PresetVoice } from '../lib/engines/custom';
import type { SynthSettings } from '../lib/engines/types';
import { saveFile } from '../lib/export';
import { master, pauseSeconds, seededRng, trimEdges } from '../lib/master';
import { INTRO_SEC, mixEpisodeAt, OUTRO_SEC, resample } from '../lib/mix';
import { clock, PAUSES, pauseKind, referenceFor, scriptFromText, STYLES, TONES, toSrt, upgradeSegments, type Chapter, type Format, type Pause, type Segment, type StyleId, type ToneId } from '../lib/podcast';
import { decodeToMono, keepAwake } from '../lib/recorder';
import { countSyllables, plain } from '../lib/text';
import { concatFloat32, encodeWav } from '../lib/wav';
import { useStore } from '../store';
import { Downloads, errMsg, fmtSec, Player } from '../ui';
import { clipsOf } from './LabView';
import Library from './Library';

const DRAFT = 'datts.podcast';
interface Snapshot { title: string; description: string; chapters: Chapter[]; segments: Segment[] }
interface Draft extends Snapshot {
  source: string; minutes: number; tone: ToneId; host: string; cohost: string; format: Format;
  voiceId: string; cohostVoice: string;   // cohostVoice: id của một giọng, hoặc "preset:<tên>"
  byStyle: boolean; polish: boolean; disclose: boolean;
  edited: boolean; prev?: Snapshot; episodeId?: string;
}
const EMPTY: Draft = {
  source: '', minutes: 3, tone: 'tro-chuyen', host: '', cohost: '', format: 'solo', title: '', description: '', chapters: [], segments: [],
  voiceId: '', cohostVoice: '', byStyle: true, polish: true, disclose: true, edited: false,
};
function loadDraft(): Draft {
  try {
    const raw = { ...EMPTY, ...JSON.parse(localStorage.getItem(DRAFT) || '{}') } as Draft;
    return { ...raw, segments: upgradeSegments(raw.segments ?? []), prev: undefined };
  } catch { return EMPTY; }
}

const DEFAULTS: SynthSettings = { stability: 0.5, similarity: 0.75, style: 0.2, speed: 1 };
const AI_NOTE = 'Giọng đọc trong tập này được tạo bằng AI từ giọng của chính người dẫn.';
interface Built { blob: Blob; seconds: number; chapters: { title: string; at: number }[]; cues: { start: number; end: number; text: string }[]; clips: Map<string, Blob> }

export default function PodcastView({ goLab, goSettings }: { goLab: () => void; goSettings: () => void }) {
  const { takes, voices, cfg, setCfg } = useStore();
  const [d, setD] = useState(loadDraft);
  const [writing, setWriting] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState('');
  const [out, setOut] = useState<Built>();
  const [presets, setPresets] = useState<PresetVoice[]>([]);
  const [copied, setCopied] = useState(false);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [music, setMusic] = useState<{ intro?: Asset; outro?: Asset }>({});
  // Âm thanh từng đoạn đã đọc (đã cắt lặng hai đầu), để sửa hay đọc lại một đoạn thì không phải đọc lại cả tập.
  const cache = useRef(new Map<string, { samples: Float32Array; rate: number }>());
  const set = (p: Partial<Draft>) => setD(prev => ({ ...prev, ...p }));
  useEffect(() => { try { localStorage.setItem(DRAFT, JSON.stringify({ ...d, prev: undefined })); } catch { /* chế độ riêng tư */ } }, [d]);
  useEffect(() => { void all('assets').then(l => setMusic({ intro: l.find(a => a.id === 'intro'), outro: l.find(a => a.id === 'outro') })); }, []);
  useEffect(() => {
    if (d.format !== 'duo' || !cfg.customUrl) return;
    let alive = true;
    presetVoices(cfg.customUrl).then(v => { if (alive) setPresets(v); }).catch(() => { if (alive) setPresets([]); });
    return () => { alive = false; };
  }, [d.format, cfg.customUrl]);

  const region = cfg.region ?? 'nam';
  const voice = voices.find(v => v.id === d.voiceId) ?? voices.find(v => v.id === cfg.recipe?.voiceId) ?? voices.find(v => v.finetuned) ?? voices[voices.length - 1];
  const recipe = cfg.recipe && cfg.recipe.voiceId === voice?.id ? cfg.recipe : undefined;
  const canStyle = !!voice && voice.engine === 'custom' && !voice.finetuned && !voice.preset;
  const styled = canStyle && d.byStyle;
  const duo = d.format === 'duo';
  const cohost: Voice | undefined = d.cohostVoice.startsWith('preset:')
    ? { id: d.cohostVoice, name: d.cohostVoice.slice(7), engine: 'custom', takeIds: [], denoise: false, seconds: 0, createdAt: 0, preset: d.cohostVoice.slice(7) }
    : voices.find(v => v.id === d.cohostVoice);
  const refs = useMemo(() => new Map(STYLES.map(s => [s.id, referenceFor(s.id, takes)] as const)), [takes]);
  const missing = styled ? [...new Set(d.segments.filter(s => s.speaker === 'A').map(s => s.style))].filter(s => !refs.get(s)) : [];
  const chars = d.segments.reduce((n, s) => n + s.text.length, 0);
  const editSeg = (id: string, p: Partial<Segment>) => set({ edited: true, segments: d.segments.map(s => (s.id === id ? { ...s, ...p } : s)) });
  const snapshot = (): Snapshot => ({ title: d.title, description: d.description, chapters: d.chapters, segments: d.segments });

  const pickMusic = async (id: Asset['id'], file?: File) => {
    if (file) { const a: Asset = { id, name: file.name, blob: file }; await put('assets', a); setMusic(m => ({ ...m, [id]: a })); }
    else { await del('assets', id); setMusic(m => ({ ...m, [id]: undefined })); }
    setOut(undefined);
  };

  const write = async () => {
    if (d.segments.length && d.edited && !confirm('Viết lại sẽ thay kịch bản bạn đã sửa. Vẫn viết lại? (Sau đó vẫn bấm “Hoàn tác” để lấy lại được.)')) return;
    setError(''); setWriting(true);
    const { writeScript, claudeError } = await import('../lib/claude');
    try {
      const script = await writeScript(cfg.claudeKey, { source: d.source.trim(), minutes: d.minutes, tone: d.tone, host: d.host.trim(), cohost: d.cohost.trim(), region, format: d.format });
      set({ ...script, edited: false, prev: d.segments.length ? snapshot() : undefined, episodeId: undefined });
      setOut(undefined);
    } catch (e) { setError(claudeError(e)); }
    setWriting(false);
  };

  const build = async (segments = d.segments) => {
    if (!voice) return;
    if (duo && !cohost) { setError('Chọn giọng cho người dẫn thứ hai trước khi dựng tập.'); return; }
    setError('');
    const segs = segments.filter(s => plain(s.text));
    const release = keepAwake();
    try {
      const parts: Float32Array[] = [], marks: { id: string; start: number; end: number }[] = [], clips = new Map<string, Blob>();
      let rate = 0, at = 0;
      const rng = seededRng(segs.length * 7919 + chars);   // cùng một kịch bản thì quãng nghỉ ra giống nhau mỗi lần dựng
      const modelOf = new Map<string, string>();
      for (let i = 0; i < segs.length; i++) {
        setProgress({ done: i, total: segs.length });
        const s = segs[i], text = plain(s.text), v = duo && s.speaker === 'B' ? cohost! : voice;
        const eng = getEngine(v.engine, cfg);
        if (!modelOf.has(v.engine)) { const ms = await eng.models(); modelOf.set(v.engine, (v.id === voice.id && recipe?.model) || (ms.find(m => m.vi) ?? ms[0]).id); }
        const model = modelOf.get(v.engine)!;
        const settings = (v.id === voice.id && recipe?.settings) || DEFAULTS;
        const ref = v.id === voice.id && styled ? refs.get(s.style) : undefined;
        const clipList = ref ? [{ name: `${ref.itemId}.wav`, blob: ref.blob, text: plain(ref.text) }] : clipsOf(v, takes);
        const key = JSON.stringify([v.id, ref?.id ?? '', model, settings, text, s.take]);
        let audio = cache.current.get(key);
        if (!audio) {
          const blob = await eng.synthesize({ remoteId: v.remoteId, clips: clipList, finetuned: v.finetuned, presetVoice: v.preset, text, model, settings, previousText: segs[i - 1]?.text, nextText: segs[i + 1]?.text });
          const dec = await decodeToMono(blob);
          // Máy đọc tự chèn khoảng lặng dài ngắn thất thường ở hai đầu mỗi đoạn; cắt đi để quãng nghỉ do kịch bản quyết định.
          audio = { samples: trimEdges(dec.samples, dec.sampleRate), rate: dec.sampleRate };
          cache.current.set(key, audio);
        }
        rate ||= audio.rate;
        const samples = audio.rate === rate ? audio.samples : resample(audio.samples, audio.rate, rate);
        clips.set(s.id, encodeWav(samples, rate));
        marks.push({ id: s.id, start: at, end: at + samples.length / rate });
        parts.push(samples); at += samples.length / rate;
        if (i < segs.length - 1) {
          // Đổi người nói thì đáp nhanh hơn một chút so với một người tự nói tiếp.
          const turn = duo && segs[i + 1].speaker !== s.speaker && s.pause === 'short';
          const gap = pauseSeconds(turn ? 'none' : pauseKind(s), countSyllables(text), rng) * (turn ? 2.2 : 1);
          parts.push(new Float32Array(Math.round(gap * rate))); at += gap;
        }
      }
      setProgress({ done: segs.length, total: segs.length });
      const clip = async (a?: Asset) => { if (!a) return undefined; const m = await decodeToMono(a.blob); return { samples: m.samples, rate: m.sampleRate }; };
      let intro, outro;
      try { intro = await clip(music.intro); outro = await clip(music.outro); }
      catch { throw new Error('Không đọc được file nhạc. Hãy chọn file MP3, M4A hoặc WAV khác'); }
      let speech = concatFloat32(parts);
      // Hậu kỳ: cân tiếng, nén nhẹ, nền phòng rất nhỏ thay cho im lặng tuyệt đối, và đưa về độ to chuẩn podcast (-16 LUFS).
      if (d.polish) speech = master(speech, rate, { targetLufs: -16, ceilingDb: -2, seed: segs.length });
      const mixed = mixEpisodeAt(speech, rate, { intro, outro });
      let peak = 0;
      for (let i = 0; i < mixed.audio.length; i++) { const a = Math.abs(mixed.audio[i]); if (a > peak) peak = a; }
      const limit = d.polish ? 0.794 : 0.89;   // nhạc chồng lên có thể đẩy đỉnh vượt trần; chỉ hạ xuống, không đẩy lên
      if (peak > limit || !d.polish) { const g = limit / (peak || 1); for (let i = 0; i < mixed.audio.length; i++) mixed.audio[i] *= g; }
      const shift = mixed.voiceStart;
      const built: Built = {
        blob: encodeWav(mixed.audio, rate), seconds: mixed.audio.length / rate, clips,
        cues: marks.map((m, i) => ({ start: m.start + shift, end: m.end + shift, text: plain(segs[i].text) })),
        chapters: d.chapters.map(c => { const seg = d.segments[c.segment]; const m = seg && marks.find(x => x.id === seg.id); return { title: c.title, at: m ? (c.segment === 0 ? 0 : m.start + shift) : 0 }; }),
      };
      setOut(built);
      // Cất vào thư viện; dựng lại cùng một kịch bản thì thay bản cũ chứ không chồng thêm.
      const episodeId = d.episodeId ?? uid();
      await put('episodes', { id: episodeId, kind: 'podcast', title: d.title || 'Tập chưa đặt tên', createdAt: Date.now(), seconds: built.seconds, blob: built.blob, description: d.description, chapters: built.chapters, transcript: built.cues.map(c => c.text).join('\n') });
      set({ episodeId }); setLibraryVersion(v => v + 1);
    } catch (e) { setError(`${errMsg(e)} — các đoạn đã đọc xong được giữ lại, bấm “Dựng tập” để đọc tiếp.`); }
    release(); setProgress(undefined);
  };

  const reread = (id: string) => {
    const segments = d.segments.map(s => (s.id === id ? { ...s, take: s.take + 1 } : s));
    set({ segments }); void build(segments);
  };

  const notes = () => [d.title, '', d.description, ...(out?.chapters.length ? ['', ...out.chapters.map(c => `${clock(c.at)} ${c.title}`)] : []), ...(d.disclose ? ['', AI_NOTE] : [])].join('\n').trim();
  const fileBase = (d.title || 'podcast').slice(0, 60);

  return (
    <main className="pad lab">
      {!voices.length && (
        <section className="card notice">
          <h2>Cần có giọng đọc trước</h2>
          <p>Tab này biến một chủ đề thành một tập podcast bằng giọng của bạn. Bạn chưa có giọng nào: hãy train hoặc clone giọng ở tab Thử mẫu trước, kẻo viết xong kịch bản mà chưa đọc được.</p>
          <button className="primary" onClick={goLab}>Sang Thử mẫu</button>
        </section>
      )}
      <section className="card">
        <h2>1 · Viết kịch bản</h2>
        <p className="dim">Đưa chủ đề, ghi chú hoặc dán cả bài viết. AI soạn thành lời nói tự nhiên: có câu mở gây tò mò, chia đoạn, gắn ngữ điệu và quãng nghỉ, viết sẵn mô tả và chương.</p>
        <label>Chủ đề hoặc tư liệu
          <textarea id="pod-source" rows={5} value={d.source} onChange={e => set({ source: e.target.value })} placeholder="VD: Vì sao dậy sớm khó, và ba cách mình đã thử trong 30 ngày. Hoặc dán nguyên bài blog của bạn." />
        </label>
        <div className="row wrap fields">
          <label>Dạng chương trình
            <select value={d.format} onChange={e => { set({ format: e.target.value as Format }); setOut(undefined); }}>
              <option value="solo">Một người dẫn</option><option value="duo">Hai người trò chuyện</option>
            </select>
          </label>
          <label>Thời lượng
            <select value={d.minutes} onChange={e => set({ minutes: Number(e.target.value) })}>{[1, 2, 3, 5, 8, 12].map(m => <option key={m} value={m}>khoảng {m} phút</option>)}</select>
          </label>
          <label>Kiểu nói
            <select value={d.tone} onChange={e => set({ tone: e.target.value as ToneId })}>{TONES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
          </label>
          <label>Giọng vùng
            <select value={region} onChange={e => setCfg({ ...cfg, region: e.target.value as 'bac' | 'nam' })}><option value="nam">Miền Nam (nha, nè, ngàn)</option><option value="bac">Miền Bắc (nhé, đấy, nghìn)</option></select>
          </label>
        </div>
        <div className="row wrap fields">
          <label>{duo ? 'Tên người dẫn chính (tuỳ chọn)' : 'Tên người dẫn (tuỳ chọn)'}<input value={d.host} onChange={e => set({ host: e.target.value })} placeholder="VD: Đạt" /></label>
          {duo && <label>Tên người dẫn thứ hai (tuỳ chọn)<input value={d.cohost} onChange={e => set({ cohost: e.target.value })} placeholder="VD: Mai" /></label>}
        </div>
        {duo && <p className="dim">Người dẫn thứ hai đóng vai người nghe: hỏi lại, xin ví dụ, đôi lúc nghi ngờ. Hai giọng đối đáp là thứ làm một tập nghe “có người” hơn hẳn một người đọc một mạch.</p>}
        <div className="row end wrap">
          {d.prev && <button className="ghost" onClick={() => { set({ ...d.prev!, prev: undefined, edited: true }); setOut(undefined); }}>Hoàn tác — lấy lại kịch bản trước</button>}
          <button className="ghost" onClick={() => setPasting(true)}>Dán kịch bản có sẵn</button>
          {cfg.claudeKey
            ? <button className="primary" disabled={writing || !d.source.trim()} onClick={write}>{writing ? 'Đang viết… (khoảng nửa phút)' : d.segments.length ? 'Viết lại kịch bản' : 'Viết kịch bản'}</button>
            : <button className="primary" onClick={goSettings}>Nhập khoá Claude để AI viết</button>}
        </div>
      </section>

      {d.segments.length > 0 && (
        <section className="card">
          <h2>2 · Kịch bản</h2>
          <p className="dim">Sửa lời cho đúng ý bạn. Mỗi đoạn có ngữ điệu và quãng nghỉ sau nó; muốn nhấn một ý, hãy tách nó thành một đoạn ngắn riêng. Sau khi dựng, bạn nghe được từng đoạn và bấm “Đọc lại” nếu máy đọc chưa đạt.</p>
          <label>Tên tập<input value={d.title} onChange={e => set({ title: e.target.value, edited: true })} /></label>
          <ol className="segments">
            {d.segments.map((s, i) => (
              <li key={s.id} className={`${i > 0 && d.segments[i - 1].pause === 'long' ? 'para' : ''} ${s.speaker === 'B' ? 'spk-b' : ''}`}>
                <div className="seg-head">
                  {duo && (
                    <select aria-label={`Người nói đoạn ${i + 1}`} className="who" value={s.speaker} onChange={e => editSeg(s.id, { speaker: e.target.value as 'A' | 'B' })}>
                      <option value="A">{d.host || 'Người dẫn'}</option><option value="B">{d.cohost || 'Người thứ hai'}</option>
                    </select>
                  )}
                  <select aria-label={`Ngữ điệu đoạn ${i + 1}`} value={s.style} onChange={e => editSeg(s.id, { style: e.target.value as StyleId })}>
                    {STYLES.map(st => <option key={st.id} value={st.id}>{st.label}</option>)}
                  </select>
                  <select aria-label={`Quãng nghỉ sau đoạn ${i + 1}`} className="pause" value={s.pause} onChange={e => editSeg(s.id, { pause: e.target.value as Pause })}>
                    {PAUSES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                  <button className="ghost danger" aria-label={`Xoá đoạn ${i + 1}`} onClick={() => set({ edited: true, segments: d.segments.filter(x => x.id !== s.id), chapters: d.chapters.filter(c => c.segment !== i).map(c => (c.segment > i ? { ...c, segment: c.segment - 1 } : c)) })}>Xoá</button>
                </div>
                <textarea aria-label={`Lời đoạn ${i + 1}`} rows={Math.max(2, Math.ceil(s.text.length / 70))} value={s.text} onChange={e => editSeg(s.id, { text: e.target.value })} />
                {out?.clips.get(s.id) && (
                  <div className="seg-audio">
                    <Player blob={out.clips.get(s.id)!} />
                    <button className="ghost" disabled={!!progress} aria-label={`Đọc lại đoạn ${i + 1}`} onClick={() => reread(s.id)}>Đọc lại</button>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="row between wrap">
            <button className="ghost" onClick={() => set({ edited: true, segments: [...d.segments, { id: uid(), speaker: 'A', style: 'ke', text: '', pause: 'short', take: 0 }] })}>＋ Thêm đoạn</button>
            <span className="dim">{d.segments.length} đoạn · {chars.toLocaleString('vi')} ký tự · ước chừng {fmtSec(chars / 14.5)}</span>
          </div>
        </section>
      )}

      {d.segments.length > 0 && voice && (
        <section className="card">
          <h2>3 · Dựng tập</h2>
          <div className="row wrap fields">
            <label>{duo ? 'Giọng người dẫn chính' : 'Giọng đọc'}
              <select value={voice.id} onChange={e => { set({ voiceId: e.target.value }); setOut(undefined); }}>{voices.map(v => <option key={v.id} value={v.id}>{v.name}{v.finetuned ? ' (đã train)' : ''}</option>)}</select>
            </label>
            {duo && (
              <label>Giọng người dẫn thứ hai
                <select value={d.cohostVoice} onChange={e => { set({ cohostVoice: e.target.value }); setOut(undefined); }}>
                  <option value="">— chọn giọng —</option>
                  {voices.filter(v => v.id !== voice.id).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                  {presets.length > 0 && <optgroup label="Giọng dựng sẵn của máy chủ">{presets.map(p => <option key={p.name} value={`preset:${p.name}`}>{p.label.replace(/^⭐\s*/, '')}</option>)}</optgroup>}
                </select>
              </label>
            )}
          </div>
          {duo && d.cohostVoice.startsWith('preset:') && <p className="dim">Giọng dựng sẵn đi kèm model mã nguồn mở; nhóm làm model cho biết chúng lấy từ video giấy phép mở, không có thoả thuận riêng với người nói. Nếu tập này để kiếm tiền, an toàn nhất là dùng giọng của một người bạn đã đồng ý (thu ở “Bài của tôi”, rồi clone ở tab Thử mẫu).</p>}
          {duo && !presets.length && voices.length < 2 && <p className="warn">Chưa có giọng thứ hai. Cần máy chủ đang chạy để dùng giọng dựng sẵn, hoặc tạo thêm một giọng ở tab Thử mẫu.</p>}
          <div className="row wrap checks">
            {canStyle && <label className="row"><input type="checkbox" checked={d.byStyle} onChange={e => { set({ byStyle: e.target.checked }); setOut(undefined); }} /> Đổi mẫu theo ngữ điệu từng đoạn</label>}
            <label className="row"><input type="checkbox" checked={d.polish} onChange={e => { set({ polish: e.target.checked }); setOut(undefined); }} /> Hậu kỳ: cân tiếng, nền phòng, độ to chuẩn podcast</label>
          </div>
          <p className="dim">
            {voice.finetuned ? 'Giọng đã train đọc cả tập bằng một chất giọng thống nhất; nhãn ngữ điệu chủ yếu quyết định nhịp nghỉ.'
              : styled ? 'Mỗi đoạn được clone từ bản thu của chính bạn có cùng ngữ điệu (câu hỏi lấy mẫu câu hỏi, lời chào lấy mẫu lời chào…), nên tập nghe có lên xuống.'
              : 'Cả tập đọc theo ngữ điệu của mẫu giọng đã chọn.'}
            {recipe ? ' Tốc độ và thông số lấy từ công thức bạn chọn ở Studio.' : ''}
          </p>
          <div className="row wrap music">
            {([['intro', 'Nhạc mở đầu', INTRO_SEC], ['outro', 'Nhạc kết', OUTRO_SEC]] as const).map(([id, label, sec]) => (
              music[id]
                ? <span key={id} className="chosen"><b>{label}:</b> {music[id]!.name} <button className="ghost" aria-label={`Bỏ ${label.toLowerCase()}`} onClick={() => pickMusic(id)}>Bỏ</button></span>
                : <label key={id} className="filebtn">＋ {label} <small>(tối đa {sec} giây đầu)</small>
                    <input type="file" accept="audio/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pickMusic(id, f); }} />
                  </label>
            ))}
          </div>
          {missing.length > 0 && <p className="warn">Chưa có bản thu mẫu cho ngữ điệu: {missing.map(m => STYLES.find(s => s.id === m)!.label).join(', ')}. Các đoạn đó sẽ dùng mẫu của giọng đã chọn. Thu các bài “Ngữ cảnh” và “Dẫn podcast” để có đủ.</p>}
          <div className="row end wrap">
            <button className="primary" disabled={!!progress} onClick={() => build()}>{progress ? (progress.done < progress.total ? `Đang đọc đoạn ${progress.done + 1}/${progress.total}…` : 'Đang ghép và hậu kỳ…') : out ? 'Dựng lại' : 'Dựng tập'}</button>
          </div>
          {progress && <div className="bar"><i style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div>}
          {out && (
            <div className="result">
              <Player blob={out.blob} />
              <span className="dim">{fmtSec(out.seconds)}</span>
              <Downloads blob={out.blob} name={fileBase} serverUrl={cfg.customUrl} />
            </div>
          )}
        </section>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {out && (
        <section className="card">
          <h2>4 · Đem đi phát hành</h2>
          <p className="dim">Mô tả và mốc chương để dán vào Spotify, YouTube hay Apple Podcasts; lời thoại và phụ đề để làm video hoặc bài viết kèm theo.</p>
          <label>Mô tả tập<textarea rows={3} value={d.description} onChange={e => set({ description: e.target.value })} placeholder="Hai, ba câu giới thiệu tập này." /></label>
          {out.chapters.length > 0 && <ul className="chapters">{out.chapters.map((c, i) => <li key={i}><b>{clock(c.at)}</b> {c.title}</li>)}</ul>}
          <label className="row"><input type="checkbox" checked={d.disclose} onChange={e => set({ disclose: e.target.checked })} /> Ghi rõ đây là giọng AI ở cuối phần mô tả (nên bật: quy định về nội dung AI ở Việt Nam và các nền tảng đều theo hướng yêu cầu ghi nhãn)</label>
          <div className="row wrap">
            <button className="primary" onClick={async () => { try { await navigator.clipboard.writeText(notes()); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setError('Không chép tự động được. Hãy bôi đen phần mô tả rồi chép tay.'); } }}>{copied ? '✓ Đã chép' : 'Chép tên tập, mô tả và chương'}</button>
            <button className="ghost" onClick={() => saveFile(new Blob([out.cues.map(c => c.text).join('\n\n')], { type: 'text/plain' }), `${fileBase}.txt`)}>Tải lời thoại</button>
            <button className="ghost" onClick={() => saveFile(new Blob([toSrt(out.cues)], { type: 'application/x-subrip' }), `${fileBase}.srt`)}>Tải phụ đề (.srt)</button>
          </div>
        </section>
      )}

      <Library kind="podcast" version={libraryVersion} />

      {pasting && <PasteScript onClose={() => setPasting(false)} onDone={segments => {
        if (d.segments.length && d.edited && !confirm('Thay kịch bản đang có bằng kịch bản vừa dán?')) return;
        set({ segments, chapters: [], description: '', title: d.title || 'Tập mới', edited: false, prev: d.segments.length ? snapshot() : undefined, episodeId: undefined }); setOut(undefined); setPasting(false);
      }} />}
    </main>
  );
}

function PasteScript({ onClose, onDone }: { onClose: () => void; onDone: (s: Segment[]) => void }) {
  const [text, setText] = useState('');
  const segs = scriptFromText(text);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Dán kịch bản có sẵn">
      <form className="sheet" onSubmit={e => { e.preventDefault(); onDone(segs.map(s => ({ ...s, id: uid() }))); }}>
        <h2>Dán kịch bản có sẵn</h2>
        <p className="dim">App tự chia đoạn theo câu, đoán ngữ điệu từ dấu câu và nghỉ dài ở chỗ xuống dòng. Bạn chỉnh lại ở bước sau.</p>
        <textarea id="pod-paste" aria-label="Kịch bản" rows={10} value={text} onChange={e => setText(e.target.value)} required />
        <div className="row end">
          <span className="dim">{segs.length} đoạn</span>
          <button type="button" className="ghost" onClick={onClose}>Huỷ</button>
          <button className="primary" disabled={!segs.length}>Dùng kịch bản này</button>
        </div>
      </form>
    </div>
  );
}
