import { useEffect, useState } from 'react';
import { all, del, type Episode } from '../lib/db';
import { clock } from '../lib/podcast';
import { useStore } from '../store';
import { Downloads, fmtSec, Player } from '../ui';

/** Kệ sản phẩm đã dựng: thứ người dùng làm ra phải còn đó khi họ quay lại. */
export default function Library({ kind, version }: { kind: Episode['kind']; version: number }) {
  const { cfg } = useStore();
  const [items, setItems] = useState<Episode[]>([]);
  const [open, setOpen] = useState<string>();
  useEffect(() => { void all('episodes').then(l => setItems(l.filter(e => e.kind === kind).sort((a, b) => b.createdAt - a.createdAt))); }, [kind, version]);
  if (!items.length) return null;
  const total = items.reduce((n, e) => n + e.blob.size, 0);
  return (
    <section className="card">
      <h2>{kind === 'podcast' ? 'Các tập đã dựng' : 'Bài đọc gần đây'}</h2>
      <p className="dim">Lưu ngay trên thiết bị này ({(total / 1e6).toFixed(0)} MB). Tải về rồi xoá bớt nếu máy sắp đầy.</p>
      <ul className="library">
        {items.map(e => (
          <li key={e.id}>
            <div className="row between wrap">
              <button className="title" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? undefined : e.id)}>
                <b>{e.title}</b>
                <span className="dim">{new Date(e.createdAt).toLocaleDateString('vi')} · {fmtSec(e.seconds)} · {(e.blob.size / 1e6).toFixed(1)} MB</span>
              </button>
              <button className="ghost danger" aria-label={`Xoá ${e.title}`} onClick={async () => {
                if (!confirm(`Xoá “${e.title}” khỏi thiết bị?`)) return;
                await del('episodes', e.id); setItems(l => l.filter(x => x.id !== e.id));
              }}>Xoá</button>
            </div>
            {open === e.id && (
              <div className="detail">
                <Player blob={e.blob} />
                <div className="row wrap"><Downloads blob={e.blob} name={e.title} serverUrl={cfg.customUrl} /></div>
                {e.description && <p>{e.description}</p>}
                {!!e.chapters?.length && <ul className="chapters">{e.chapters.map((c, i) => <li key={i}><b>{clock(c.at)}</b> {c.title}</li>)}</ul>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
