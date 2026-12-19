// Người dùng cũ có sẵn dữ liệu ở phiên bản kho lưu trữ 1: nâng lên bản mới phải giữ nguyên bản thu.
import { createRequire } from 'node:module';
import { preview } from 'vite';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const server = await preview({ preview: { port: 4183, strictPort: true } });
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));

await page.goto('http://localhost:4183/icon.svg');   // cùng nguồn nhưng chưa chạy mã của app
await page.evaluate(() => new Promise((res, rej) => {
  const open = indexedDB.open('datts', 1);
  open.onupgradeneeded = () => {
    const d = open.result;
    d.createObjectStore('takes', { keyPath: 'id' }).createIndex('item', 'itemId');
    for (const s of ['lessons', 'voices', 'trials']) d.createObjectStore(s, { keyPath: 'id' });
  };
  open.onsuccess = () => {
    const tx = open.result.transaction('takes', 'readwrite');
    tx.objectStore('takes').put({ id: 'old1', itemId: 'cau-1-1', lessonId: 'cau-1', text: 'Ba bà bán bánh bao bên bến Bình Ba.', createdAt: 1, sampleRate: 48000,
      blob: new Blob([new Uint8Array(100)], { type: 'audio/wav' }), peaks: [0.1, 0.2], kept: true,
      metrics: { duration: 4, peakDb: -6, speechDb: -20, noiseDb: -60, snrDb: 40, clipped: 0, lead: 0.3, trail: 0.3, speechStart: 0.3, speechEnd: 3.7, rate: 4, score: 100, issues: [] } });
    tx.oncomplete = () => { open.result.close(); res(); }; tx.onerror = rej;
  };
  open.onerror = rej;
}));

await page.goto('http://localhost:4183/');
await page.getByRole('tab', { name: 'Thu âm' }).click();
await page.locator('.take.kept').waitFor();
assert.match(await page.locator('.lesson.on .count').innerText(), /1\/12/);
const stores = await page.evaluate(() => new Promise(res => { const o = indexedDB.open('datts'); o.onsuccess = () => res([o.result.version, [...o.result.objectStoreNames]]); }));
assert.deepEqual(stores, [3, ['assets', 'audio', 'episodes', 'lessons', 'takes', 'trials', 'voices']]);
// Âm thanh của bản thu cũ đã được chuyển sang kho riêng, đủ số byte.
const moved = await page.evaluate(() => new Promise(res => { const o = indexedDB.open('datts'); o.onsuccess = () => { const tx = o.result.transaction(['audio', 'takes']); tx.objectStore('audio').get('old1').onsuccess = e => { const a = e.target.result; tx.objectStore('takes').get('old1').onsuccess = e2 => res([a?.bytes?.byteLength, 'blob' in e2.target.result]); }; }; }));
assert.deepEqual(moved, [100, false]);
await browser.close();
await server.close();
assert.deepEqual(errors, []);
console.log('OK — dữ liệu cũ còn nguyên sau khi nâng cấp kho lưu trữ');
