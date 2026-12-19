import { concatFloat32 } from './wav';

/** Giữ micro mở giữa các lần thu để bấm là thu ngay; chỉ gom PCM khi đang thu. */
export class Recorder {
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private node?: AudioWorkletNode;
  private chunks: Float32Array[] = [];
  private recording = false;
  onLevel?: (peak: number) => void;
  /** Micro bị ngắt giữa chừng (rút bộ thu, khoá màn hình, app khác chiếm micro). */
  onLost?: (why: string) => void;
  label = '';
  /** Cảnh báo khi tần số của micro khác tần số đang ghi: bản thu có thể bị nhanh/chậm bất thường. */
  rateWarning = '';

  get sampleRate() { return this.ctx?.sampleRate ?? 48000; }
  get open() { return !!this.stream; }

  async start(deviceId?: string): Promise<void> {
    await this.close();
    // Tắt mọi xử lý của trình duyệt: cần tín hiệu thô từ mic để clone giọng.
    const audio: MediaTrackConstraints = {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    };
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio }); }
    catch (e) {
      if (!deviceId) throw e;
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: undefined } });
    }
    const track = this.stream.getAudioTracks()[0];
    this.label = track?.label ?? '';
    if (track) {
      track.onended = () => this.onLost?.('Micro đã bị ngắt. Kiểm tra bộ thu rồi bấm “Bật micro” lại.');
      track.onmute = () => { if (this.recording) this.onLost?.('Micro tạm mất tín hiệu giữa lúc thu. Bản thu dở đã được giữ lại; hãy nghe thử và thu lại nếu thiếu.'); };
    }
    setAudioSession('play-and-record');
    const Ctx: typeof AudioContext = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    try { this.ctx = new Ctx({ sampleRate: 48000, latencyHint: 'interactive' }); } catch { this.ctx = new Ctx(); }
    await this.ctx.audioWorklet.addModule(import.meta.env.BASE_URL + 'recorder-worklet.js');
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    this.node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
      const c = ev.data;
      if (this.recording) this.chunks.push(c);
      if (this.onLevel) { let m = 0; for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > m) m = a; } this.onLevel(m); }
    };
    const mute = this.ctx.createGain(); mute.gain.value = 0;   // kéo đồ thị chạy mà không phát ra loa
    src.connect(this.node).connect(mute).connect(this.ctx.destination);
    if (this.ctx.state !== 'running') await this.ctx.resume();
    const trackRate = track?.getSettings?.().sampleRate;
    this.rateWarning = trackRate && Math.abs(trackRate - this.ctx.sampleRate) > 1
      ? `Micro chạy ở ${trackRate} Hz nhưng đang ghi ở ${this.ctx.sampleRate} Hz. Nghe lại bản thu đầu tiên: nếu giọng bị nhanh hoặc méo, hãy rút bộ thu ra cắm lại rồi bật micro lại.` : '';
  }

  begin() { this.chunks = []; this.recording = true; }
  end(): Float32Array { this.recording = false; const out = concatFloat32(this.chunks); this.chunks = []; return out; }

  async close(): Promise<void> {
    this.recording = false;
    if (this.stream) { for (const t of this.stream.getAudioTracks()) { t.onended = null; t.onmute = null; } }
    this.stream?.getTracks().forEach(t => t.stop());
    this.node?.disconnect();
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close().catch(() => {});
    this.stream = undefined; this.ctx = undefined; this.node = undefined;
  }
}

export async function listMics(): Promise<MediaDeviceInfo[]> {
  return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
}

export async function decodeToMono(blob: Blob): Promise<{ samples: Float32Array; sampleRate: number }> {
  const Ctx: typeof AudioContext = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const out = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels; }
    return { samples: out, sampleRate: buf.sampleRate };
  } finally { void ctx.close(); }
}

/** Safari: báo cho hệ thống biết đang thu hay chỉ phát, để loa không bị bóp tiếng sau khi đã nhả micro. Trình duyệt khác bỏ qua. */
export function setAudioSession(type: 'play-and-record' | 'playback' | 'auto') {
  try {
    const s = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (!s) return;
    if (type === 'playback') { s.type = 'playback'; s.type = 'auto'; } else s.type = type;
  } catch { /* không hỗ trợ */ }
}

/** Giữ màn hình sáng trong lúc thu / gửi dữ liệu / dựng tập. Trả về hàm nhả khoá. Không hỗ trợ thì thôi. */
export function keepAwake(): () => void {
  let lock: { release(): Promise<void> } | undefined, done = false;
  const wl = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
  const grab = () => { if (!done && wl && document.visibilityState === 'visible') wl.request('screen').then(l => { if (done) void l.release(); else lock = l; }).catch(() => {}); };
  grab();
  document.addEventListener('visibilitychange', grab);   // khoá tự mất khi app ra nền; lấy lại khi quay vào
  return () => { done = true; document.removeEventListener('visibilitychange', grab); void lock?.release().catch(() => {}); };
}
