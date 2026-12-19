// Chuyển PCM thô về luồng chính; không xử lý gì thêm để giữ nguyên tín hiệu mic.
// Bộ thu không dây có thể gửi stereo với mic nằm ở kênh phải: chỉ lấy kênh 0 thì thu ra im lặng.
// Vì vậy mỗi khối lấy kênh nào to hơn (không cộng hai kênh, để khỏi lệch pha hay cộng thêm nhiễu của kênh trống).
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.pick = 0; this.hold = 0; }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length || !input[0].length) return true;
    if (input.length > 1) {
      // Chọn lại kênh mỗi ~0,5 giây chứ không phải mỗi khối, để không nhảy kênh giữa một chữ.
      if (this.hold <= 0) {
        let best = 0, bestSum = -1;
        for (let c = 0; c < input.length; c++) {
          let sum = 0; const ch = input[c];
          for (let i = 0; i < ch.length; i += 4) sum += Math.abs(ch[i]);
          if (sum > bestSum * 1.5) { best = c; bestSum = sum; }
        }
        this.pick = best; this.hold = 180;
      }
      this.hold--;
    }
    this.port.postMessage(input[this.pick] ? input[this.pick].slice(0) : input[0].slice(0));
    return true;
  }
}
registerProcessor('capture', CaptureProcessor);
