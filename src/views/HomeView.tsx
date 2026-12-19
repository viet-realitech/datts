import { useEffect, useState } from 'react';
import { all, lostTakes } from '../lib/db';
import { TRAIN_STAGE } from '../lib/corpus';
import { isStandalone } from '../pwa';
import { useStore } from '../store';
import { fmtSec } from '../ui';

export type ServerState = 'none' | 'checking' | 'ok' | 'down' | 'key';
type Go = (tab: 'record' | 'lab' | 'podcast' | 'settings') => void;

const TARGET_CLIPS = 150;          // mốc đã đo: khoảng 150 câu ≈ 20 phút là đủ để train ra giọng giống hơn clone nhanh
const SEC_PER_CLIP = 16;           // đọc + nghe lại + bấm, tính trung bình

/** Trang mở đầu: cho thấy đích đến, đang ở bước nào, và một việc nên làm tiếp. */
export default function HomeView({ go, server }: { go: Go; server: ServerState }) {
  const { takes, lessons, voices, trials, cfg, setCfg } = useStore();
  const [episodes, setEpisodes] = useState(0);
  useEffect(() => { void all('episodes').then(l => setEpisodes(l.filter(e => e.kind === 'podcast').length)); }, []);

  const kept = takes.filter(t => t.kept);
  const trainLessons = new Set(lessons.filter(l => l.stage === TRAIN_STAGE).map(l => l.id));
  const usable = kept.filter(t => t.metrics.duration >= 3 && t.metrics.duration <= 15 && t.metrics.score >= 55);
  const seconds = usable.reduce((s, t) => s + t.metrics.duration, 0);
  const styleDone = kept.filter(t => !trainLessons.has(t.lessonId)).length;
  const trained = voices.some(v => v.finetuned);
  const rated = trials.some(t => t.rating > 0);
  const left = Math.max(0, TARGET_CLIPS - usable.length);
  const unsaved = takes.length - (cfg.takesAtBackup ?? 0);

  const steps = [
    { id: 'record', title: 'Thu giọng của bạn', done: usable.length >= TARGET_CLIPS,
      status: usable.length ? `${usable.length}/${TARGET_CLIPS} câu dùng được · ${fmtSec(seconds)}` : 'Chưa thu câu nào',
      detail: left ? `Còn khoảng ${left} câu ≈ ${Math.ceil((left * SEC_PER_CLIP) / 60)} phút, tức ${Math.ceil((left * SEC_PER_CLIP) / 60 / 15)} buổi 15 phút. Thu lúc nào cũng được, app nhớ chỗ đang dở.` : 'Đủ để train. Thu thêm tới 300 câu thì giọng càng ổn định.',
      cta: usable.length ? 'Thu tiếp' : 'Bắt đầu thu', go: 'record' as const },
    { id: 'server', title: 'Bật máy chủ giọng nói', done: server === 'ok',
      status: server === 'ok' ? 'Đang chạy' : server === 'key' ? 'Thiếu khoá — dán lại nguyên dòng địa chỉ' : server === 'down' ? 'Mất kết nối — mở lại Colab' : server === 'checking' ? 'Đang kiểm tra…' : 'Chưa cài',
      detail: 'Một trang Google Colab miễn phí làm “bộ não” đọc và train giọng. Mỗi buổi làm việc mở nó lên một lần, mất vài phút.',
      cta: server === 'ok' ? 'Xem cài đặt' : 'Mở hướng dẫn', go: 'settings' as const },
    { id: 'train', title: 'Train giọng', done: trained,
      status: trained ? 'Đã có giọng đã train' : usable.length >= 20 ? 'Sẵn sàng train' : 'Cần ít nhất 20 câu',
      detail: 'Máy học trên toàn bộ bản thu, khoảng 10–40 phút. Kết quả là một giọng đọc mang chất giọng của bạn.',
      cta: trained ? 'Train lại' : 'Train', go: 'lab' as const },
    { id: 'listen', title: 'Nghe thử và chọn', done: rated,
      status: rated ? `Đã chấm ${trials.filter(t => t.rating > 0).length} mẫu` : trials.length ? `${trials.length} mẫu chờ bạn nghe` : 'Chưa có mẫu',
      detail: 'Cho máy đọc vài đoạn, nghe mù và chấm sao để biết giọng nào, kiểu đọc nào hợp tai bạn nhất.',
      cta: 'Nghe thử', go: 'lab' as const },
    { id: 'podcast', title: 'Làm tập podcast đầu tiên', done: episodes > 0,
      status: episodes ? `${episodes} tập đã dựng` : 'Chưa có tập nào',
      detail: 'Đưa một chủ đề, AI viết kịch bản, máy đọc bằng giọng bạn, có nhạc mở đầu, mô tả, chương và phụ đề để đăng.',
      cta: episodes ? 'Làm tập mới' : 'Làm tập đầu tiên', go: 'podcast' as const },
  ];
  // Việc nên làm tiếp: bước chưa xong đầu tiên mà điều kiện của nó đã đủ.
  const next = !usable.length ? steps[0]
    : server !== 'ok' ? steps[1]
    : !trained && usable.length >= 20 && (usable.length >= TARGET_CLIPS || usable.length % 50 < 5) ? steps[2]
    : !trained ? steps[0]
    : !rated ? steps[3] : steps[4];

  return (
    <main className="pad lab home">
      <section className="card hero">
        <h1>Giọng của bạn, đọc thay bạn.</h1>
        <p>Thu giọng theo bài có sẵn, dạy máy đọc bằng đúng giọng đó, rồi biến một chủ đề thành một tập podcast hoàn chỉnh. Mọi bản thu nằm trên chính thiết bị này.</p>
        <div className="row wrap">
          <button className="primary big" onClick={() => go(next.go)}>Làm tiếp: {next.title} ›</button>
          <span className="dim">{next.status}</span>
        </div>
      </section>

      <ol className="journey">
        {steps.map((s, i) => (
          <li key={s.id} className={`${s.done ? 'done' : ''} ${s.id === next.id ? 'next' : ''}`}>
            <span className="n" aria-hidden>{s.done ? '✓' : i + 1}</span>
            <div>
              <h3>{s.title} <small>{s.status}</small></h3>
              <p className="dim">{s.detail}</p>
            </div>
            <button className={s.id === next.id ? 'primary' : 'ghost'} onClick={() => go(s.go)}>{s.cta}</button>
          </li>
        ))}
      </ol>

      {styleDone < 12 && usable.length > 0 && (
        <p className="dim tip">Mẹo: thu thêm bài “Ngữ cảnh” ở tab Thu âm (16 câu). Đó là mẫu ngữ điệu — câu hỏi, lời chào, lời kết — giúp tập podcast nghe có lên xuống.</p>
      )}
      {(unsaved >= 20 || lostTakes > 0) && (
        <section className="card banner warn" role="status">
          <span>{lostTakes > 0 ? `Có ${lostTakes} bản thu không còn đọc được âm thanh. ` : ''}{unsaved >= 20 ? `Bạn có ${unsaved} bản thu chưa sao lưu. Trình duyệt có thể dọn dữ liệu khi máy đầy.` : ''}</span>
          <button className="primary" onClick={() => go('settings')}>Sao lưu ngay</button>
        </section>
      )}
      {!isStandalone() && !cfg.welcomed && (
        <section className="card banner">
          <span><b>Nên thêm vào Màn hình chính</b> (nút Chia sẻ → Thêm vào Màn hình chính) rồi mở app từ đó: dữ liệu được giữ bền hơn và app mở được cả khi mất mạng. Lưu ý: app trên Màn hình chính có kho dữ liệu riêng — nếu đã thu trong Safari, hãy xuất zip rồi nhập lại ở đó.</span>
          <button className="ghost" onClick={() => setCfg({ ...cfg, welcomed: true })}>Đã hiểu</button>
        </section>
      )}
    </main>
  );
}
