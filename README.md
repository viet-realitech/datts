# Datts — luyện giọng riêng bằng AI

Web app chạy trên iPad để thu giọng của chính bạn (qua DJI Mic Mini), luyện từng bước, train một model
riêng trên giọng đó, rồi tự dựng thuyết minh và podcast bằng giọng của bạn.

Toàn bộ bản thu nằm trên thiết bị (IndexedDB). Trình duyệt gọi thẳng engine clone giọng mà bạn cấu
hình: máy chủ mã nguồn mở tự chạy, hoặc ElevenLabs.

## Sáu màn hình

| Tab | Việc làm |
| --- | --- |
| **Bắt đầu** | Hành trình năm bước (thu giọng → bật máy chủ → train → nghe thử → làm tập đầu tiên), đang ở bước nào, còn khoảng bao lâu, và một nút "Làm tiếp". Nhắc sao lưu và cài lên Màn hình chính. |
| **Thu âm** | Giáo trình 6 bước: câu văn → ngữ cảnh → nhấn nhá → full bài → bài của tôi → luyện model (300 câu để train). Mỗi bản thu có nhận xét dễ hiểu ("Dùng được" / "Nên thu lại vì…"), số đo kỹ thuật để sau. App nhớ chỗ đang thu dở, có mẹo luyện giọng. |
| **Thử mẫu** | Train giọng của bạn, hoặc clone nhanh từ một câu; sinh mẫu, nghe mù, chấm sao, xem điểm "giống %". |
| **Studio** | Đọc nguyên văn một bài dài bằng công thức đã chọn; có hậu kỳ và kệ "Bài đọc gần đây". |
| **Podcast** | Claude viết kịch bản nói (một hoặc hai người dẫn), app đọc từng đoạn, cắt lặng thừa, nghỉ theo ngữ cảnh, hậu kỳ về −16 LUFS, ghép nhạc; cho nghe và đọc lại từng đoạn; xuất mô tả, mốc chương, lời thoại, phụ đề; lưu vào "Các tập đã dựng". |
| **Dữ liệu** | Máy chủ giọng nói, khoá API, sao lưu và khôi phục bằng file zip. |

## Chạy

```bash
npm install
npm run dev        # máy tính: http://localhost:5173
npm run dev:ipad   # HTTPS tự ký trên mạng LAN, mở địa chỉ "Network" bằng Safari trên iPad
```

### Dùng trên iPad qua GitHub Pages

Bản build sẵn nằm trong `docs/`. Vào **Settings → Pages** của repo, chọn *Deploy from a branch*, chọn
nhánh chứa code và thư mục `/docs`, bấm Save. Sau khoảng một phút, mở
`https://<chủ-repo>.github.io/datts/` bằng Safari trên iPad rồi "Thêm vào Màn hình chính".
Sau mỗi lần sửa code, chạy `npm run build:pages` và commit lại `docs/`. Trang Pages là công khai với
ai có đường dẫn; bản thu và khoá API vẫn chỉ nằm trên iPad của bạn.

### Chạy từ máy tính trong mạng LAN

Safari chỉ cho dùng micro trên HTTPS. Với `dev:ipad`, Safari sẽ cảnh báo chứng chỉ tự ký — chọn
"Hiện chi tiết → truy cập trang web". Để dùng lâu dài, `npm run build` rồi đưa thư mục `dist/` lên bất
kỳ dịch vụ host tĩnh có HTTPS nào, sau đó "Thêm vào Màn hình chính" trên iPad.

## Thu với DJI Mic Mini

Cắm bộ thu vào cổng USB-C của iPad, bấm **Bật micro**, chọn đúng thiết bị trong ô Micro. App tắt
khử vọng, khử ồn và tự chỉnh gain của trình duyệt để lấy tín hiệu thô, lưu WAV 16-bit mono ở tần số
của thiết bị (thường 48 kHz), tự cắt im lặng hai đầu và chừa 0,3 giây đệm.

## Engine

### Mã nguồn mở — VieNeu-TTS v3 Turbo (mặc định, miễn phí)

`public/server/datts_server.py` là một máy chủ nhỏ bọc [VieNeu-TTS](https://github.com/pnnbao97/VieNeu-TTS)
(Apache-2.0, 48 kHz, chạy được trên CPU). Model clone giọng từ **một mẫu 4–8 giây** và bắt chước luôn ngữ
điệu của mẫu, nên trong tab Thử mẫu mỗi bản thu được dùng như một "giọng" riêng để so.

Chạy trên Google Colab (mở được ngay từ iPad) — dán vào một ô rồi bấm ▶:

```
from google.colab import drive; drive.mount('/content/drive')
!pip -q install vieneu peft fastapi uvicorn python-multipart
!wget -q -O datts_server.py https://viet-realitech.github.io/datts/server/datts_server.py
!python datts_server.py --tunnel --data-dir /content/drive/MyDrive/datts
```

Hoặc trên máy Mac/PC/Linux có Python ≥ 3.10: `pip install vieneu fastapi uvicorn python-multipart`
(thêm `torch transformers peft accelerate pyarrow safetensors` nếu muốn train) rồi
`python public/server/datts_server.py --tunnel` (macOS cần `brew install cloudflared` trước).

Máy chủ in ra một dòng `https://….trycloudflare.com#khoá`; dán **nguyên dòng** vào Datts → Dữ liệu → Địa
chỉ máy chủ riêng rồi bấm "Kiểm tra kết nối". Phần sau dấu `#` là khoá ngẫu nhiên sinh ra mỗi lần chạy; app
gửi nó trong header `Authorization`, và máy chủ từ chối mọi yêu cầu không có khoá (trừ `/health`). Địa chỉ
đổi mỗi lần chạy lại. Đặt biến môi trường `DATTS_KEY` nếu muốn tự chọn khoá.

API của máy chủ (để thay bằng model khác nếu muốn):

```
GET  {địa chỉ}/health        → {"ok": true, "engine": "..."}
POST {địa chỉ}/synthesize    multipart/form-data
  text         văn bản cần đọc
  ref_audio    một hoặc nhiều file WAV mẫu (ghép lại, tối đa 8 giây)
  speed        0.6–1.5, 1 là bình thường (đổi bằng ffmpeg, giữ cao độ)
  temperature  0.2–1.3, mặc định 0.8
  denoise      true/false, mặc định false
→ 200, audio/wav 48 kHz
```

### Train model riêng

Clone nhanh chỉ nghe vài giây mẫu. Để giọng bám sát hơn, tab Thử mẫu gửi các bản thu dài 3–15 giây lên
máy chủ và train một LoRA trên VieNeu-TTS v3 Turbo (theo `finetune/` của repo VieNeu-TTS, ghim ở một
commit đã thử). Nên có 100–300 câu, 10–30 phút. Train chạy được trên CPU; bật GPU T4 trong Colab thì nhanh
hơn. Thêm `--data-dir` (trên Colab: một thư mục Google Drive) để giữ bộ dữ liệu và model qua các lần chạy.
Máy chủ giữ một model đã train tại một thời điểm.

Mặc định train 10 vòng. Con số này lấy từ một phép thử trên 20 phút giọng một người thật (150 câu của bộ
VIVOS), đo độ giống người nói trên 12 câu giữ riêng bằng bộ mã hoá giọng của model và bằng Resemblyzer:

| Cách đọc | Bộ mã hoá của model | Resemblyzer |
| --- | --- | --- |
| Bản thu thật của chính người đó | 0,90 | 0,95 |
| Clone nhanh từ một mẫu | 0,76–0,79 | 0,91–0,93 |
| Train 3 vòng | 0,77 | 0,94 |
| Train 10 vòng | 0,82 | 0,95 |
| Train 20 vòng | 0,82 | 0,96 |
| Người khác | 0,32 | 0,69 |

Train 20 vòng không giống hơn 10 vòng một cách đo được (sai số kiểm tra chững từ khoảng vòng 14), và thêm
LoRA cho bộ giải mã âm (`--target all`) chỉ nhỉnh hơn rất ít mà chậm gấp đôi, nên cả hai không là mặc định.
Sau khi train, máy chủ thay "dấu giọng" một câu bằng trung bình của cả bộ thu: trên hai model thử, độ giống
tăng từ 0,80 lên 0,82. Mức còn lại so với giọng thật (0,90) là giới hạn của model này.

Độ giống không đo được giọng có tự nhiên hay "nhựa" — phần đó vẫn phải nghe. Máy chủ trả điểm này cho
từng bản đọc (header `X-Similarity`), app hiện nó trên thẻ mẫu thử.

```
POST   {địa chỉ}/dataset/clip    multipart: name, text, file (WAV)
DELETE {địa chỉ}/dataset
POST   {địa chỉ}/train           form: epochs (mặc định 10), rank (mặc định 16)
GET    {địa chỉ}/train/status    → state, step, total, eval_loss, log
POST   {địa chỉ}/synthesize      thêm voice=finetuned để đọc bằng model đã train
POST   {địa chỉ}/encode          multipart: file (WAV), bitrate → MP3 (cần ffmpeg trên máy chủ)
```

### Podcast

Tab Podcast gọi Claude (`claude-opus-5-5`) thẳng từ trình duyệt bằng khoá API của bạn, lưu trên thiết bị.
Lời nhắc (`src/lib/claude.ts`) soạn theo hướng dẫn viết cho phát thanh và nghiên cứu về tiểu từ tiếng Việt:
viết cho tai, mở bằng một câu móc trước lời chào, dùng tiểu từ đúng vùng giọng (Bắc/Nam), viết mọi con số
và chữ viết tắt đúng như sẽ đọc. Kịch bản trả về theo cấu trúc: mỗi đoạn có người nói, ngữ điệu và quãng
nghỉ sau nó, kèm mô tả tập và các chương.

Khi dựng tập (`src/views/PodcastView.tsx`):

- Mỗi đoạn được đọc riêng; khoảng lặng máy tự chèn ở hai đầu bị cắt đi (đo được 0,1–1,5 giây, thất thường),
  rồi quãng nghỉ được đặt theo ngữ cảnh — sau câu kể khoảng 0,55 giây, sau câu hỏi 0,65, sang ý mới 1,0,
  trước chi tiết đắt giá 0,8 — có xê dịch nhẹ để không đều như máy (`src/lib/master.ts`).
- Với giọng clone nhanh, mỗi đoạn lấy bản thu cùng ngữ điệu của chính bạn làm mẫu.
- Dạng hai người: người thứ hai đọc bằng một giọng khác (giọng dựng sẵn của máy chủ hoặc một giọng bạn tạo).
- Hậu kỳ chạy ngay trong trình duyệt, không cần máy chủ: lọc trầm, cân tiếng, nén nhẹ, nền phòng −63 dBFS
  thay cho im lặng tuyệt đối, đưa độ to về −16 LUFS (chuẩn Apple Podcasts) với trần −2 dBFS.
- Sau khi dựng: nghe từng đoạn và "Đọc lại" riêng đoạn chưa đạt; chép mô tả và mốc chương; tải lời thoại và
  phụ đề `.srt`. Mỗi tập được lưu vào thư viện trên thiết bị.

Không có khoá Claude vẫn dán kịch bản sẵn rồi dựng tập được.

### ElevenLabs (trả phí)

Clone giọng cần gói Starter trở lên. Gói miễn phí vẫn dùng được để soát lời đọc bằng Scribe.

Chỉ clone giọng của chính bạn hoặc người đã đồng ý.

## Dữ liệu trên thiết bị

Bản thu là thứ không làm lại được, nên: âm thanh của mỗi bản thu được lưu trong IndexedDB dưới dạng
`ArrayBuffer` ở một kho riêng và được đọc lại để kiểm tra ngay sau khi ghi (Safari có lúc làm mất file đứng
sau một `Blob`); mọi chỉnh sửa nhỏ đều đọc bản mới nhất rồi ghi trong một giao dịch; file zip sao lưu chứa cả
"Bài của tôi"; trên iPad file được đưa ra bảng Chia sẻ ("Lưu vào Tệp") vì tải qua liên kết hay hỏng khi app
chạy từ Màn hình chính. App trên Màn hình chính và Safari là **hai kho dữ liệu riêng** — chuyển qua lại bằng
xuất/nhập zip. Trang GitHub Pages dùng chung nguồn (origin) với mọi trang Pages khác của cùng tài khoản, nên
khoá API lưu trong trình duyệt đọc được từ các trang đó; nếu tài khoản có trang khác không tin cậy, hãy dùng
tên miền riêng.

## Giao diện

Thiết kế theo hướng dẫn của bộ skill [Uizze](https://github.com/uizze/uizze): một hướng riêng cho sản
phẩm ("bàn thu băng từ" — màu phẳng, viền mực, phím lún, đèn mức theo thang dB), font đóng gói kèm có
đủ dấu tiếng Việt (Bricolage Grotesque, Be Vietnam Pro, JetBrains Mono).

## Kiểm thử

```bash
npm test                        # chấm bản thu, WAV, tách câu, hậu kỳ, ghép nhạc, kịch bản
npm run build && npm run e2e    # chạy trọn luồng trong Chromium, micro giả + ElevenLabs giả lập
SERVER=http://localhost:8000 node e2e/oss.mjs       # app gọi datts_server.py thật đang chạy
SERVER=http://localhost:8000 node e2e/train.mjs     # train thật (chạy máy chủ với DATTS_MIN_CLIPS=3)
SERVER=http://localhost:8000 node e2e/podcast.mjs   # tab Podcast, Claude giả lập + máy chủ thật
node e2e/upgrade.mjs            # dữ liệu kiểu cũ còn nguyên sau khi nâng cấp kho lưu trữ
```

## Sửa giáo trình

Nội dung các bài nằm ở `src/lib/curriculum.ts`. Dùng `*dấu sao*` quanh chữ cần nhấn. Giữ nguyên `id`
của bài khi sửa câu để không mất liên kết với bản thu cũ.
