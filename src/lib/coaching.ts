// Lời nhắc luyện giọng ngắn, soạn theo hướng dẫn thu giọng của Microsoft/NVIDIA và tài liệu luyện thanh (xem README).
export const CHECKLIST = [
  'Uống vài ngụm nước ấm; tránh cà phê, sữa ngay trước buổi thu.',
  'Khởi động 2 phút: rung môi “brrr”, ngân “ừm” trầm lên bổng, thổi qua ống hút.',
  'Ngồi thẳng, hai chân chạm sàn, vai thả lỏng, iPad ngang tầm mắt.',
  'Kẹp mic giữa ngực, cách miệng một gang tay, không để vải cọ vào mic.',
  'Nghe lại một câu của buổi trước rồi thu cho khớp giọng, khớp năng lượng.',
  'Thu khoảng 20–30 phút thì nghỉ 5 phút; thấy khàn giọng thì dừng hẳn.',
];
export const FAULTS: [string, string][] = [
  ['Cuối câu tắt hơi, nuốt chữ', 'Lấy hơi trước câu, đọc chữ cuối rõ như chữ đầu.'],
  ['Đọc ê a như hát', 'Nói như kể cho một người bạn, mỗi câu chỉ nhấn một chữ.'],
  ['Giọng đều đều, thiếu sức sống', 'Hình dung một người nghe cụ thể; mỉm cười hoặc gật đầu theo ý câu.'],
  ['Đọc vội', 'Dấu phẩy nghỉ nửa nhịp, dấu chấm nghỉ trọn nhịp; chậm mà rõ.'],
  ['Tiếng lách tách trong miệng', 'Nhấp nước, thở bằng mũi giữa các câu, thoa chút son dưỡng.'],
  ['Tiếng bụp ở b, p, ph', 'Đừng cúi đầu nói thẳng xuống mic; giữ đầu thẳng.'],
  ['Đọc khác chữ in', 'Đọc thầm câu một lần trước; vấp hay đổi chữ là thu lại.'],
  ['Mỗi buổi một giọng', 'Thu cùng giờ, cùng chỗ ngồi; nghe câu của buổi trước rồi mới bắt đầu.'],
];
/** Gợi ý cách đọc cho từng ngữ điệu (khoá trùng với STYLES trong podcast.ts). */
export const STYLE_TIPS: Record<string, string> = {
  chao: 'Mỉm cười thật khi đọc, năng lượng cao hơn giọng kể một chút, không hét.',
  ke: 'Giọng trò chuyện, tốc độ vừa, hạ nhẹ ở cuối câu.',
  hoi: 'Hỏi như thật sự muốn biết, lên nhẹ chữ cuối, dừng một nhịp.',
  'cam-than': 'Mở rộng cao thấp, nhấn chữ gây bất ngờ, nhưng giữ đúng dấu thanh.',
  'tam-tinh': 'Nói nhỏ lại nhưng không thì thầm, chậm và để khoảng lặng.',
  nghiem: 'Rành mạch, nhấn vào con số và đơn vị, không kéo dài chữ.',
  ket: 'Chậm dần, hạ giọng chắc ở chữ cuối, im hai giây rồi mới dừng thu.',
};
