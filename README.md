# Corner Pin Studio

**Dùng ngay:** https://lamyy99.github.io/corner-pin-studio/ (Chrome hoặc Edge trên máy tính)

Ứng dụng web ghép video/ảnh lên một bề mặt bất kỳ (màn LED, TV, khung tranh…) bằng cách kéo 4 góc,
sau đó xuất MP4 (H.264 + AAC). Mọi xử lý chạy **trong trình duyệt** (WebGL2 + WebCodecs), file của người dùng không được tải lên máy chủ.

## Tính năng chính

| Nhóm | Chi tiết |
|---|---|
| Tải lên | Nền: JPG/JPEG/PNG/WebP/MP4/MOV/WebM · Overlay: ảnh + video · Nhạc: MP3/M4A/WAV/OGG… · Kéo thả hoặc chọn file · Thay file mà giữ nguyên góc/hiệu ứng/keyframe/âm lượng · Nhiều lớp overlay |
| Corner Pin | 4 điểm TL/TR/BR/BL kéo độc lập (chuột + cảm ứng) · Biến đổi **homography thật** trong fragment shader (không dùng CSS skew) · Chế độ Góc / Cứng (di chuyển, xoay, co giãn) / Phối cảnh (keystone đối xứng) · Đặt lại · Nhập toạ độ pixel · Zoom khung xem (Ctrl+cuộn, nút, pinch) + kính lúp khi kéo góc · Phím mũi tên dịch góc 1px (Shift = 10px) |
| Tự động khớp khung | Nút **Tự động khớp khung** (phím `F`): đặt 4 góc gần đúng quanh màn hình/khung, app phân tích ảnh nền (hoặc khung hình nền tại playhead nếu nền là video) và kéo từng cạnh bám vào đường viền thật · **Dò khung tự động** (`Shift+F`): tự tìm màn hình trên toàn ảnh bằng Hough transform · Có **Hoàn tác** · Cảnh báo khi có cạnh không rõ |
| Thời lượng | Đọc thời lượng chính xác từ metadata container (mediabunny) · **Không có giới hạn cứng** · Chế độ: theo overlay / theo nền / theo lớp dài nhất / tuỳ chỉnh (nhập giây hoặc HH:MM:SS) · Nền là ảnh → mặc định theo overlay · Nền video ngắn hơn → chọn lặp / giữ khung cuối / cắt overlay / tuỳ chỉnh · Overlay **không** bị tự cắt/lặp/đổi tốc độ |
| Timeline | Track nền, video, ảnh, âm thanh gốc, nhạc · Playhead, play/pause, thời gian hiện tại/tổng · Zoom · Kéo di chuyển clip, kéo mép trái (cắt đầu) / phải (độ dài) · Bắt dính (snap) · Nhập số trực tiếp ở bảng thuộc tính |
| Hiệu ứng (có trong file xuất) | Opacity, Brightness, Contrast, Saturation, Rotation, Scale, Blur, 13 blend mode, Lật ngang/dọc, Crop, Reset |
| Keyframe | Vị trí 4 góc, opacity, rotation, scale · nội suy tuyến tính · Không có keyframe = góc cố định suốt video |
| Âm thanh | Giữ tiếng gốc overlay · Bật/tắt tiếng nền · Âm lượng từng lớp 0–200% · Nhạc nền · Trộn theo từng đoạn 1 giây (không nạp cả file vào RAM) |
| Xuất | MP4 H.264 + AAC 48 kHz · 720p / 1080p / 2K / 4K · 24/25/30/60 fps · Bitrate tuỳ chỉnh · 16:9, 9:16, 1:1 hoặc theo nền gốc (lấp đầy / vừa khung) · % tiến độ, tốc độ, thời gian còn lại · Huỷ · Tải về · **Tự đọc lại metadata file vừa xuất** để đối chiếu thời lượng · Ghi thẳng ra ổ đĩa (File System Access API) cho video dài/4K |
| Lưu project | Tự động lưu ~0,7 s sau mỗi thay đổi vào IndexedDB của trình duyệt (project + file media gốc, không tải lên máy chủ) · Mở lại trang → hỏi "Mở lại dự án" / "Bắt đầu dự án mới" · Chỉ báo "Đã lưu HH:MM:SS" · Nút "Dự án mới" xoá bản lưu · File của lớp đã xoá được dọn khỏi bộ nhớ · Báo lỗi rõ khi hết dung lượng trình duyệt |
| Giao diện | Dark mode, desktop 3 cột + timeline, điện thoại dạng tab · Tiếng Việt mặc định, có tiếng Anh |

## Cài đặt & chạy local

Yêu cầu: Node.js 20+.

```bash
npm install
npm run dev        # http://localhost:5173
```

Build bản production:

```bash
npm run build      # kết quả trong dist/
npm run preview    # chạy thử bản build
```

## Deploy

**Đang dùng: GitHub Pages.** Mỗi lần `git push` lên nhánh `main`, workflow `.github/workflows/deploy.yml` tự build
(với `BASE_PATH=/<tên-repo>/`) và cập nhật trang sau khoảng 1 phút. Theo dõi ở tab *Actions* của repo.

`dist/` là site tĩnh thuần, không cần backend. Có thể đưa lên bất kỳ static host nào:

- **Vercel**: import repo → Framework: Vite → Build `npm run build` → Output `dist`.
- **Netlify**: Build command `npm run build`, publish directory `dist`.
- **Cloudflare Pages / Nginx**: upload thư mục `dist`.
- Khi host ở đường dẫn con (ví dụ `/ten-repo/`), build với biến môi trường `BASE_PATH=/ten-repo/`.

Bắt buộc phục vụ qua **HTTPS** (hoặc localhost) vì WebCodecs và File System Access chỉ chạy trong secure context.

## Trình duyệt hỗ trợ

- Chrome / Edge 94+ trên Windows, macOS: đầy đủ (H.264 + AAC). **Đây là môi trường đã kiểm thử.**
- Trình duyệt không mã hoá được AAC (ví dụ Chrome trên Linux, Firefox): âm thanh tự chuyển sang Opus trong MP4 và hiển thị cảnh báo.
- Không có WebCodecs / H.264 ở độ phân giải đã chọn: hộp thoại xuất báo lỗi cụ thể và khoá nút xuất.
- File HEVC/ProRes (thường gặp ở MOV từ iPhone/máy quay) mà trình duyệt không giải mã được: báo lỗi khi nạp file.

## Kiến trúc

```
src/
  types.ts               Kiểu dữ liệu project / layer / keyframe / effects
  store.ts               Store toàn cục + mọi action (thêm/thay file, keyframe, timing…)
  i18n.ts                Từ điển vi/en
  lib/
    homography.ts        Ma trận chiếu square→quad (Heckbert), nghịch đảo, kiểm tra tứ giác lồi
    renderer.ts          Compositor WebGL2: nền → từng overlay (ping-pong FBO), homography nghịch đảo
                         theo từng pixel, màu sắc, blur, blend mode, crop, flip, khử răng cưa cạnh
    compose.ts           Dựng mô tả 1 khung hình tại thời điểm t — DÙNG CHUNG cho preview và xuất
                         nên phối cảnh khi xuất trùng khớp preview
    timing.ts            Thời lượng dự án, ánh xạ thời gian timeline → thời gian nguồn (trim/lặp/giữ),
                         nội suy keyframe, kích thước đầu ra, parse HH:MM:SS
    media.ts             Đọc metadata (mediabunny), giải mã ảnh
    player.ts            Phát preview thời gian thực: đồng hồ chuẩn + hiệu chỉnh lệch cho <video>, Web Audio gain
    persist.ts           Lưu/khôi phục project + file media trong IndexedDB, autosave có debounce
    autofit.ts           Bản đồ cạnh (Sobel), khớp từng cạnh theo pháp tuyến, Hough tìm tứ giác, chấm điểm khung
    autofitAction.ts     Lấy khung hình nền, chạy khớp, áp vào lớp (có keyframe), hoàn tác
    exporter.ts          Xuất: CanvasSink giải mã tuần tự từng khung → render → CanvasSource (H.264)
    audioMix.ts          Giải mã + resample + trộn âm thanh theo đoạn 1 s → AudioBufferSource (AAC)
  components/            TopBar/App, MediaPanel, Preview, PropertiesPanel, Timeline, ExportDialog, ui
```

Quản lý bộ nhớ khi xuất: mỗi lớp video chỉ giữ 3 canvas (pool) và 2 khung hình hiện hành; âm thanh chỉ giữ ~1–2 s
đã giải mã; không có mảng khung hình nào được tích luỹ. Khi xuất vào bộ nhớ, chỉ file MP4 đã nén nằm trong RAM;
chọn "Ghi thẳng vào ổ đĩa" để ghi dần ra file.

## Kết quả kiểm thử (đã chạy thật)

Môi trường: Chromium 156 (Windows 11), video test sinh bằng ffmpeg; file xuất được đo lại bằng **ffprobe** và bằng
bước kiểm tra metadata trong app.

| # | Kịch bản | Kết quả đo được |
|---|---|---|
| 1 | Ảnh JPG + MP4 30 s, 1080p30 | 1920×1080 H.264 High + AAC LC · video 30.000 s (900 frames) · audio 30.016 s · 0 khung đen · âm lượng −21 dB · render 3,4 s |
| 2 | Ảnh PNG + MP4 3 phút | video 180.000 s (5400 frames) · audio 180.01 s · render 16,5 s |
| 3 | Ảnh + MP4 10 phút | video 600.000 s (18000 frames) · audio 600.000 s · render 53,6 s · JS heap 16 MB khi xong |
| 4 | Nền video 8 s + overlay 30 s | Mặc định giữ khung cuối → 30 s · Lặp nền → 30 s, khung nền giây 2 và 10 giống hệt (PSNR 48 dB) · Cắt theo nền → 8.000 s |
| 5 | Video có âm thanh | Tiếng overlay + tiếng nền đều có trong file (−18 dB khi trộn 2 nguồn) |
| 6 | Video không có âm thanh + nhạc nền 50% | File có AAC từ nhạc (−27,6 dB ≈ −21 dB −6 dB), thời lượng theo overlay 20 s |
| 7 | Kéo 4 góc độc lập | Kéo bằng chuột trong UI; khung xuất tại giây 5 có 4 góc đúng pixel đã đặt, timecode overlay đúng 00:00:05.000 |
| 8 | 1080p | Như #1–#4; ngoài ra 720p60 (1200 frames/20 s) và 4K 3840×2160 qua hộp thoại xuất |
| 9 | Thay overlay 30 s → 3 phút → 10 phút | Thời lượng dự án tự cập nhật 30 → 180 → 600 s; góc và hiệu ứng được giữ |
| 10 | Đọc metadata file xuất | Hộp thoại hiện thời lượng file vs dự án; khớp với ffprobe |

Ngoài ra: keyframe (khung 0,5 s / 5 s / 15 s nằm trái / giữa / phải đúng nội suy), huỷ xuất giữa chừng rồi xuất lại,
nhập thời lượng `00:01:30`, bố cục điện thoại 375 px, chuyển ngôn ngữ.

Tự động khớp khung: ảnh sân khấu giả lập 1920×1080 (màn hình nghiêng phối cảnh, có viền, đèn, người, nội dung slide gây nhiễu,
biết trước toạ độ góc): đặt góc lệch ngẫu nhiên 20–120 px → sai số sau khi khớp ≤ 2,4 px; dò toàn ảnh ≤ 2,4 px. Ảnh sân khấu
thật 1008×495: lệch 15–60 px → về cùng một kết quả (sai số ≤ 0,6 px giữa các lần); mỗi lần khớp ≤ 0,2 s. Khi góc đặt lệch quá xa
(khoảng ≥ 9% chiều ngang ảnh theo các hướng khác nhau) có thể bám nhầm — dùng Hoàn tác và đặt lại gần hơn.

Lưu project: nạp ảnh + video 30 s + nhạc, chỉnh góc/hiệu ứng/keyframe/thiết lập xuất → tải lại trang → "Mở lại dự án"
khôi phục đủ 3 lớp, file gốc đúng dung lượng (28,5 MB), góc đúng pixel, hiệu ứng, keyframe, 720p25; xuất từ project
khôi phục ra file 30 s đúng chuẩn; xoá lớp nhạc → file nhạc bị xoá khỏi IndexedDB; "Dự án mới" → không còn file lưu,
tải lại không hỏi khôi phục.

AAC có thêm ~10–16 ms ở cuối (khung đệm của bộ mã hoá AAC) – đây là đặc tính chuẩn của AAC, video track luôn đúng
chính xác thời lượng dự án.

## Giới hạn hiện tại (chưa làm / chưa kiểm thử)

- Bản lưu nằm trong trình duyệt của máy đó (không đồng bộ giữa máy/trình duyệt); chỉ giữ 1 dự án gần nhất; xoá dữ liệu trang web sẽ mất bản lưu.
- Chưa có FFmpeg.wasm dự phòng; trình duyệt không có WebCodecs sẽ nhận thông báo lỗi.
- Render chạy trên luồng chính (bộ mã hoá WebCodecs tự chạy nền); UI vẫn phản hồi nhưng không dùng Web Worker riêng.
- Preview phát theo đồng hồ thực và hiệu chỉnh lệch > 0,3 s, nên có thể lệch nhẹ khi máy yếu; **file xuất luôn chính xác từng khung**.
- GIF động được xử lý như ảnh tĩnh (khung đầu).
- Blur là xấp xỉ 32 mẫu, bán kính lớn có thể hơi nhiễu hạt.
- Chưa có undo/redo chung (chỉ hoàn tác lần tự khớp gần nhất), chưa tự động tracking theo chuyển động.
- Tự khớp cần khung có viền thẳng, tương phản rõ; màn hình cong, bị che nhiều hoặc rất mờ có thể khớp sai.
- Chưa kiểm thử trên Safari, Firefox và điện thoại thật (chỉ giả lập khung 375 px).
- Video 4K dài cần GPU/bộ mã hoá phần cứng; máy yếu sẽ chậm (hộp thoại hiển thị tốc độ và thời gian còn lại).

## Phím tắt

- `Space`: phát/dừng · giữ `Space` + kéo (hoặc chuột giữa): kéo khung xem
- `Ctrl` + cuộn: zoom khung xem · Pinch trên cảm ứng
- Mũi tên: dịch góc đang chọn 1 px, `Shift` = 10 px
- Rigid: giữ `Shift` khi xoay để bước 15°
- Double-click thanh trượt: đặt lại giá trị
