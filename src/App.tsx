import { useCallback, useEffect, useState } from 'react';
import { serverHealth } from './lib/engines/custom';
import { useStore } from './store';
import HomeView, { type ServerState } from './views/HomeView';
import RecordView from './views/RecordView';
import LabView from './views/LabView';
import StudioView from './views/StudioView';
import PodcastView from './views/PodcastView';
import SettingsView from './views/SettingsView';

const TABS = [
  { id: 'home', label: 'Bắt đầu' },
  { id: 'record', label: 'Thu âm' },
  { id: 'lab', label: 'Thử mẫu' },
  { id: 'studio', label: 'Studio' },
  { id: 'podcast', label: 'Podcast' },
  { id: 'settings', label: 'Dữ liệu' },
] as const;
type Tab = (typeof TABS)[number]['id'];
const SERVER_LABEL: Record<ServerState, string> = { none: 'Chưa cài máy chủ', checking: 'Đang kiểm tra máy chủ…', ok: 'Máy chủ đang chạy', down: 'Mất kết nối máy chủ', key: 'Máy chủ cần khoá' };

export default function App() {
  const { ready, takes, cfg } = useStore();
  // Người mới vào trang Bắt đầu; người đang thu dở vào thẳng chỗ thu.
  const [tab, setTab] = useState<Tab>('home');
  const [seen, setSeen] = useState<Set<Tab>>(new Set(['home']));
  const [server, setServer] = useState<ServerState>(cfg.customUrl ? 'checking' : 'none');
  const open = useCallback((t: Tab) => { setSeen(s => (s.has(t) ? s : new Set(s).add(t))); setTab(t); }, []);

  const check = useCallback(async () => {
    if (!cfg.customUrl) { setServer('none'); return; }
    try { const h = await serverHealth(cfg.customUrl); setServer(h.needs_key && !h.authorized ? 'key' : 'ok'); }
    catch { setServer('down'); }
  }, [cfg.customUrl]);
  useEffect(() => {
    void check();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void check(); }, 45_000);
    const onVis = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [check]);

  // Các tab đã mở được giữ nguyên (chỉ ẩn đi): đổi tab không làm mất văn bản đang gõ, tập đang dựng hay lượt thu.
  const pane = (t: Tab, node: React.ReactNode) => (seen.has(t) ? <div key={t} className="pane" hidden={tab !== t}>{node}</div> : null);
  return (
    <div className="app">
      <header className="top">
        <button className="brand" onClick={() => open('home')} aria-label="Datts — về trang Bắt đầu"><img src="./icon.svg" alt="" width="28" height="28" /><span>Datts</span></button>
        <nav role="tablist">
          {TABS.map(t => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => open(t.id)}>{t.label}</button>
          ))}
        </nav>
        <button className={`server ${server}`} onClick={() => open('settings')} title={SERVER_LABEL[server]} aria-label={SERVER_LABEL[server]}><i aria-hidden /><span>{server === 'ok' ? 'Máy chủ' : server === 'none' ? 'Chưa có máy chủ' : server === 'checking' ? 'Máy chủ…' : 'Máy chủ lỗi'}</span></button>
      </header>
      {!ready ? <main className="pad">Đang mở dữ liệu… {takes.length === 0 ? 'Lần đầu sau khi cập nhật có thể mất một lúc.' : ''}</main> : (
        <>
          {pane('home', <HomeView go={open} server={server} />)}
          {pane('record', <RecordView />)}
          {pane('lab', <LabView goStudio={() => open('studio')} goSettings={() => open('settings')} />)}
          {pane('studio', <StudioView goLab={() => open('lab')} />)}
          {pane('podcast', <PodcastView goLab={() => open('lab')} goSettings={() => open('settings')} />)}
          {pane('settings', <SettingsView onServerChange={check} />)}
        </>
      )}
    </div>
  );
}
