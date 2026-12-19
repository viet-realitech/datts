import { useState } from 'react';
import { getEngine } from '../lib/engines';
import { presetLabel, type SynthSettings } from '../lib/engines/types';
import { decodeToMono, keepAwake } from '../lib/recorder';
import { put, uid } from '../lib/db';
import { master, pauseSeconds, seededRng, trimEdges } from '../lib/master';
import Library from './Library';
import { chunkText } from '../lib/text';
import { concatFloat32, encodeWav } from '../lib/wav';
import { useStore } from '../store';
import { Downloads, errMsg, Player } from '../ui';
import { clipsOf } from './LabView';

const SLIDERS: { key: keyof SynthSettings; label: string; min: number; max: number; tip: string }[] = [
  { key: 'stability', label: 'Ổn định', min: 0, max: 1, tip: 'Thấp: biểu cảm, dễ thất thường. Cao: đều, dễ đơn điệu.' },
  { key: 'similarity', label: 'Giống giọng gốc', min: 0, max: 1, tip: 'Cao quá có thể bê cả tạp âm của bản thu.' },
  { key: 'style', label: 'Cường điệu', min: 0, max: 1, tip: 'Tăng để nhấn nhá mạnh hơn; để 0 cho thuyết minh.' },
  { key: 'speed', label: 'Tốc độ', min: 0.7, max: 1.2, tip: 'Thuyết minh 0,9–1,0; quảng cáo 1,05–1,1.' },
];
const TEMP = { key: 'temperature' as const, label: 'Ngẫu hứng', min: 0.3, max: 1.2, tip: 'Thấp: đều, an toàn. Cao: sinh động hơn nhưng dễ đọc lạc.' };

export default function StudioView({ goLab }: { goLab: () => void }) {
  const { takes, voices, cfg, setCfg } = useStore();
  const [text, setTextState] = useState(() => { try { return localStorage.getItem('datts.studio') ?? ''; } catch { return ''; } });
  const setText = (t: string) => { setTextState(t); try { localStorage.setItem('datts.studio', t); } catch { /* chế độ riêng tư */ } };
  const [polish, setPolish] = useState(true);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [out, setOut] = useState<Blob>();
  const recipe = cfg.recipe;
  const voice = voices.find(v => v.id === recipe?.voiceId);

  if (!recipe || !voice) return (
    <main className="pad narrow">
      <h2>Studio</h2>
      <p>Studio đọc nguyên văn một bài bạn dán vào (thuyết minh, bài viết), không viết lại. Muốn AI soạn kịch bản và dựng thành tập có mở đầu, chương, nhạc thì dùng tab Podcast.</p>
      <p>Chưa có công thức giọng. Vào tab Thử mẫu, chấm điểm các mẫu rồi bấm “Dùng công thức này” ở mẫu bạn ưng nhất.</p>
      <button className="primary" onClick={goLab}>Sang Thử mẫu</button>
    </main>
  );
  const set = (settings: SynthSettings) => setCfg({ ...cfg, recipe: { ...recipe, settings } });
  // Máy chủ riêng đọc chậm hơn và đường hầm cắt kết nối sau ~100 giây, nên chia đoạn ngắn hơn.
  const chunks = chunkText(text, voice.engine === 'custom' ? 240 : 700);

  const run = async () => {
    setError(''); setOut(undefined);
    const release = keepAwake();
    try {
      const eng = getEngine(voice.engine, cfg);
      const clips = clipsOf(voice, takes);
      const parts: Float32Array[] = [];
      const rng = seededRng(chunks.length + text.length);
      let rate = 44100;
      for (let i = 0; i < chunks.length; i++) {
        setProgress(`Đang đọc đoạn ${i + 1}/${chunks.length}…`);
        const blob = await eng.synthesize({ remoteId: voice.remoteId, clips, finetuned: voice.finetuned, text: chunks[i], model: recipe.model, settings: recipe.settings, previousText: chunks[i - 1], nextText: chunks[i + 1] });
        const { samples, sampleRate } = await decodeToMono(blob);
        rate = sampleRate;
        // Cắt khoảng lặng thất thường máy tự chèn ở hai đầu, rồi nghỉ theo nhịp đọc tự nhiên.
        if (i) parts.push(new Float32Array(Math.round(rate * pauseSeconds('long', 15, rng))));
        parts.push(trimEdges(samples, sampleRate));
      }
      let audio = concatFloat32(parts);
      if (polish) audio = master(audio, rate, { targetLufs: -16, ceilingDb: -2 });
      const wav = encodeWav(audio, rate);
      setOut(wav);
      await put('episodes', { id: uid(), kind: 'studio', title: text.trim().split(/\s+/).slice(0, 8).join(' ') + '…', createdAt: Date.now(), seconds: audio.length / rate, blob: wav });
      setLibraryVersion(v => v + 1);
    } catch (e) { setError(errMsg(e)); }
    release(); setProgress('');
  };

  return (
    <main className="pad lab">
      <section className="card">
        <h2>Công thức đang dùng</h2>
        <p><b>{voice.name}</b> <span className="dim">· {recipe.model} · bắt đầu từ kiểu “{presetLabel(recipe.preset)}”</span></p>
        {(
          <div className="sliders">
            {(voice.engine === 'elevenlabs' ? SLIDERS : [SLIDERS[3], TEMP]).map(s => (
              <label key={s.key} title={s.tip}>
                <span>{s.label} <b>{(recipe.settings[s.key] ?? 0.8).toFixed(2)}</b></span>
                <input type="range" min={s.min} max={s.max} step={0.05} value={recipe.settings[s.key] ?? 0.8} onChange={e => set({ ...recipe.settings, [s.key]: Number(e.target.value) })} />
                <small className="dim">{s.tip}</small>
              </label>
            ))}
          </div>
        )}
      </section>
      <section className="card">
        <h2>Đọc cả bài</h2>
        <textarea rows={12} value={text} onChange={e => setText(e.target.value)} placeholder="Dán kịch bản thuyết minh hoặc podcast. Mỗi đoạn xuống dòng sẽ được nghỉ một nhịp." />
        <label className="row"><input type="checkbox" checked={polish} onChange={e => setPolish(e.target.checked)} /> Hậu kỳ: cân tiếng, nền phòng, độ to chuẩn</label>
        <div className="row end">
          <span className="dim">{text.length.toLocaleString('vi')} ký tự · {chunks.length} đoạn</span>
          <button className="primary" disabled={!chunks.length || !!progress} onClick={run}>{progress || 'Tạo bản đọc'}</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {out && (
          <div className="result">
            <Player blob={out} />
            <Downloads blob={out} name={`datts-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}`} serverUrl={cfg.customUrl} />
          </div>
        )}
      </section>
      <Library kind="studio" version={libraryVersion} />
    </main>
  );
}
