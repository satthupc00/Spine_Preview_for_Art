# Quy tắc làm việc với repo này

Chủ repo (Mondiro) là artist, không phải lập trình viên. Trả lời bằng tiếng Việt, giải thích dễ hiểu.

## Phiên bản và phát hành

- Sửa xong thì tự nâng `version` trong `package.json` (sửa lỗi nhỏ: +0.0.1, tính năng mới: +0.1.0)
  và cập nhật `release-notes.json` (chỉ là ghi chú của GitHub Release; app không có bảng What's new và không tự kiểm tra bản mới, đừng thêm lại).
- Merge lên `main` rồi chạy workflow **Release** (GitHub Actions) để build bản cài và phát hành; app đã cài lên bản mới khi bấm nút cập nhật.
- **Thay đổi về key, giới hạn số máy, quyền Admin, khóa app** → `release-notes.json` và ghi chú phát hành chỉ ghi
  đúng 1 dòng `Update quyền Admin`, không ghi chi tiết (các thay đổi khác cùng bản vẫn ghi bình thường).

## Key

- Danh sách key **dùng chung với Spine Preview và M Toolbox**: `access/keys.json` trong repo `satthupc00/Spine_Preview`.
  Không tạo danh sách key riêng trong repo này.
- Không đổi tiền tố `SPV-`, chuỗi muối băm `spine-preview:` và `spv-device:` trong `license.js`,
  đổi là key cũ và chỗ máy (giới hạn số máy) không khớp nữa.
- `license.js` giữ giống bản trong repo `Spine_Preview`; khi bản đó đổi logic key thì chép sang cho khớp.

## Bí mật

- Không ghi phím tắt mở bảng Admin vào bất kỳ file công khai nào (README, release-notes, commit message, mô tả PR).
  Repo để Public.
- Giao diện không được có chữ "Firebase".
