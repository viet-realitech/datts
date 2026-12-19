// Thử tab Podcast: Claude giả lập viết kịch bản → máy chủ mã nguồn mở THẬT đọc từng đoạn → ghép thành tập.
// SERVER=http://localhost:8000 node e2e/podcast.mjs
import { createRequire } from 'node:module';
import { preview } from 'vite';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const SERVER = process.env.SERVER ?? 'http://localhost:8000';
const shots = process.env.SHOTS;
const server = await preview({ preview: { port: 4182, strictPort: true } });
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const page = await (await browser.newContext({ viewport: { width: 1180, height: 900 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['microphone'] })).newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));

const script = { title: 'Dậy sớm có khó không', description: 'Vì sao dậy sớm khó và cách bắt đầu.',
  chapters: [{ title: 'Mở đầu', segment_index: 0 }, { title: 'Lời kết', segment_index: 2 }],
  segments: [
    { speaker: 'A', style: 'chao', text: 'Xin chào các bạn, mình rất vui được gặp lại các bạn.', pause: 'long' },
    { speaker: 'A', style: 'hoi', text: 'Bạn đã bao giờ đặt năm cái báo thức mà vẫn không dậy nổi chưa?', pause: 'beat' },
    { speaker: 'A', style: 'ket', text: 'Hẹn gặp lại các bạn vào tuần sau.', pause: 'short' },
  ] };
let claudeBody;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
await page.route('https://api.anthropic.com/**', async route => {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  claudeBody = req.postDataJSON();
  const h = await req.allHeaders();
  assert.ok(h['x-api-key'] === 'sk-ant-test' || h.authorization === 'Bearer sk-ant-test', 'thiếu khoá API trong yêu cầu');
  return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({
    id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null,
    content: [{ type: 'text', text: JSON.stringify(script) }], usage: { input_tokens: 10, output_tokens: 10 },
  }) });
});
const synth = [];
page.on('request', r => { if (r.url().endsWith('/synthesize')) synth.push(r.postData() ?? ''); });

await page.goto('http://localhost:4182/');
await page.getByRole('tab', { name: 'Dữ liệu' }).click();
await page.getByLabel('Địa chỉ máy chủ riêng').fill(SERVER);
await page.getByLabel('Khoá API Claude').fill('sk-ant-test');

// Thu một câu hỏi mẫu (ctx-1-2) để có mẫu cho ngữ điệu "hỏi", và tạo một giọng clone từ câu đầu.
await page.getByRole('tab', { name: 'Thu âm' }).click();
await page.locator('.lesson', { hasText: 'Kiểu câu' }).click();
const rec = page.getByTestId('rec');
await rec.click();
await page.getByText('Đang dùng:').waitFor();
for (let i = 0; i < 2; i++) {
  await rec.click(); await page.waitForTimeout(4000); await rec.click();
  await page.locator('.take').first().waitFor();
  if (i === 0) await page.getByRole('button', { name: 'Câu sau' }).click();
}
await page.evaluate(() => new Promise((res, rej) => {
  const open = indexedDB.open('datts');
  open.onsuccess = () => {
    const tx = open.result.transaction('takes', 'readwrite'), st = tx.objectStore('takes');
    st.getAll().onsuccess = e => { for (const t of e.target.result) st.put({ ...t, kept: true, metrics: { ...t.metrics, score: 100 } }); };
    tx.oncomplete = res; tx.onerror = rej;
  };
}));
await page.reload();
await page.getByRole('tab', { name: 'Thử mẫu' }).click();
await page.locator('.picker input[type=checkbox]').first().check();
await page.getByRole('button', { name: /Mỗi bản thu một giọng \(1\)/ }).click();
await page.getByRole('heading', { name: '2 · Tạo mẫu thử' }).waitFor();

await page.getByRole('tab', { name: 'Podcast' }).click();
await page.getByLabel('Chủ đề hoặc tư liệu').fill('Vì sao dậy sớm khó, và ba cách mình đã thử.');
await page.getByRole('button', { name: 'Viết kịch bản' }).click();
await page.getByLabel('Lời đoạn 3').waitFor();
assert.equal(claudeBody.model, 'claude-opus-5-5');
assert.equal(claudeBody.fallbacks, 'default');
assert.equal(claudeBody.output_config.format.type, 'json_schema');
assert.match(claudeBody.messages[0].content, /khoảng 3 phút/);
assert.match(claudeBody.messages[0].content, /Vùng giọng: Nam/);
assert.match(claudeBody.system, /Tiểu từ là ngữ điệu/);
assert.doesNotMatch(claudeBody.system, /Tập hai người dẫn/);
assert.equal(await page.getByLabel('Quãng nghỉ sau đoạn 2').inputValue(), 'beat');
assert.equal(await page.getByLabel('Ngữ điệu đoạn 2').inputValue(), 'hoi');
await page.getByText(/Chưa có bản thu mẫu cho ngữ điệu: Chào, tươi, Chốt, kết/).waitFor();
if (shots) await page.screenshot({ path: `${shots}/11-podcast.png`, fullPage: true });

// Nhạc mở đầu: 3 giây âm thuần, tự tạo.
const { writeFileSync, mkdtempSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const tone = (() => { const sr = 22050, n = sr * 3, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 8)), 44 + i * 2); return b; })();
const musicPath = `${mkdtempSync(`${tmpdir()}/datts-`)}/nhac-mo-dau.wav`;
writeFileSync(musicPath, tone);
await page.locator('.music .filebtn input').first().setInputFiles(musicPath);
await page.getByText('nhac-mo-dau.wav').waitFor();

await page.getByRole('button', { name: 'Dựng tập' }).click();
await page.getByRole('button', { name: 'Tải WAV' }).waitFor({ timeout: 300_000 });
assert.equal(await page.locator('.error').count(), 0);
assert.equal(synth.length, 3);
// Đoạn "hỏi" phải dùng bản thu câu hỏi của người dùng làm mẫu; hai đoạn còn lại dùng mẫu của giọng.
assert.match(synth[1], /filename="ctx-1-2\.wav"/);
assert.match(synth[0], /filename="ctx-1-1\.wav"/);
const d = await page.locator('.result audio').evaluate(a => new Promise(r => { if (a.duration) r(a.duration); else a.onloadedmetadata = () => r(a.duration); }));
console.log('Tập dựng xong dài', d.toFixed(1), 'giây');
assert.ok(d > 8);
// Bỏ nhạc rồi dựng lại (không đọc lại đoạn nào): tập ngắn đi đúng 1,5 giây = 3 giây nhạc trừ 1,5 giây chồng lên giọng.
await page.getByRole('button', { name: 'Bỏ nhạc mở đầu' }).click();
await page.getByRole('button', { name: 'Dựng tập' }).click();
await page.getByRole('button', { name: 'Tải WAV' }).waitFor({ timeout: 300_000 });
const d2 = await page.locator('.result audio').evaluate(a => new Promise(r => { if (a.duration) r(a.duration); else a.onloadedmetadata = () => r(a.duration); }));
assert.ok(Math.abs(d - d2 - 1.5) < 0.05, `chênh ${d - d2}`);
assert.equal(synth.length, 3);

// Sửa một đoạn rồi dựng lại: chỉ đoạn đó được đọc lại.
await page.getByLabel('Lời đoạn 3').fill('Cảm ơn và hẹn gặp lại các bạn.');
await page.getByRole('button', { name: 'Dựng lại' }).click();
await page.getByRole('button', { name: 'Dựng lại' }).waitFor({ timeout: 300_000 });
await page.getByRole('button', { name: 'Tải WAV' }).waitFor({ timeout: 300_000 });
assert.equal(synth.length, 4);

// Sau khi dựng: nghe được từng đoạn và đọc lại riêng một đoạn; có mô tả, mốc chương, phụ đề và tập nằm trong thư viện.
assert.equal(await page.locator('.seg-audio').count(), 3);
await page.getByRole('button', { name: 'Đọc lại đoạn 2' }).click();
await page.getByRole('button', { name: 'Dựng lại' }).waitFor({ timeout: 300_000 });
assert.equal(synth.length, 5);
await page.getByRole('heading', { name: '4 · Đem đi phát hành' }).waitFor();
const chapters = await page.locator('.card', { hasText: 'Đem đi phát hành' }).locator('.chapters li').allInnerTexts();
assert.equal(chapters.length, 2);
assert.match(chapters[0], /^0:00\s+Mở đầu/);
assert.match(chapters[1], /^0:\d\d\s+Lời kết/);
const [srt] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Tải phụ đề (.srt)' }).click()]);
const { readFileSync } = await import('node:fs');
const srtText = readFileSync(await srt.path(), 'utf8');
assert.match(srtText, /^1\n00:00:0\d,\d{3} --> 00:00:0\d,\d{3}\nXin chào các bạn/);
assert.equal(srtText.trim().split('\n\n').length, 3);
await page.getByRole('heading', { name: 'Các tập đã dựng' }).waitFor();
assert.equal(await page.locator('.library li').count(), 1);   // dựng lại cùng kịch bản không chồng thêm bản mới

// Xuất MP3 qua ffmpeg của máy chủ.
const [wavDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Tải WAV' }).click()]);
assert.equal(wavDl.suggestedFilename(), 'Day-som-co-kho-khong.wav');
const [mp3] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Tải MP3' }).click()]);
assert.equal(mp3.suggestedFilename(), 'Day-som-co-kho-khong.mp3');
const { statSync } = await import('node:fs');
const size = statSync(await mp3.path()).size;
console.log('MP3 nặng', Math.round(size / 1024), 'KB');
assert.ok(size > 20_000 && size < 400_000);

// Dán kịch bản có sẵn, không cần AI.
page.once('dialog', d => d.accept());   // kịch bản đã sửa tay nên app hỏi lại trước khi thay
await page.getByRole('button', { name: 'Dán kịch bản có sẵn' }).click();
await page.getByLabel('Kịch bản', { exact: true }).fill('Xin chào. Bạn khoẻ không?\n\nHẹn gặp lại.');
await page.getByText('3 đoạn', { exact: true }).waitFor();
await page.getByRole('button', { name: 'Dùng kịch bản này' }).click();
assert.equal(await page.getByLabel('Ngữ điệu đoạn 2').inputValue(), 'hoi');

// Hai người dẫn: lời nhắc đổi theo, và lượt của người thứ hai đọc bằng giọng dựng sẵn của máy chủ.
await page.getByLabel('Dạng chương trình').selectOption('duo');
script.segments[1].speaker = 'B';
page.once('dialog', d => d.accept());
await Promise.all([
  page.waitForResponse(r => r.url().includes('api.anthropic.com') && r.request().method() === 'POST'),
  page.getByRole('button', { name: 'Viết lại kịch bản' }).click(),
]);
await page.getByLabel('Lời đoạn 3').waitFor();
assert.match(claudeBody.system, /Tập hai người dẫn/);
assert.equal(await page.getByLabel('Người nói đoạn 2').inputValue(), 'B');
const cohost = page.getByLabel('Giọng người dẫn thứ hai');
await cohost.locator('optgroup option').first().waitFor({ state: 'attached' });
await cohost.selectOption({ index: (await cohost.locator('option').count()) - 1 });
const before = synth.length;
await page.getByRole('button', { name: 'Dựng tập' }).click();
await page.getByRole('button', { name: 'Tải WAV' }).first().waitFor({ timeout: 300_000 });
assert.equal(await page.locator('.error').count(), 0);
assert.ok(synth.slice(before).some(b => /name="voice"\r\n\r\npreset:/.test(b)), 'lượt của người thứ hai phải dùng giọng dựng sẵn');

await page.setViewportSize({ width: 390, height: 780 });
const wide = await page.evaluate(() => [...document.querySelectorAll('main *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).map(e => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`).slice(0, 6));
assert.deepEqual(wide, [], 'tràn ngang ở 390px');
await browser.close();
await server.close();
assert.deepEqual(errors, []);
console.log('OK — viết kịch bản, đọc theo ngữ điệu từng đoạn, ghép thành tập');
