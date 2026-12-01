# Mondiro Spine Preview for Art

Xem file Spine 3.7.94 (.json + ảnh rời trong thư mục `images`), không cần atlas.
Lưu đè ảnh trong Photoshop là app tự cập nhật ngay.

## Cài app
Tải file `Mondiro_Spine_Preview_for_Art_Setup_x.y.z.exe` ở mục **Releases** của repo rồi nhấp đôi để cài.
App tự kiểm tra bản mới mỗi lần mở (nút mũi tên xoay góc phải trên).

## Chạy từ source
1. Cài Node.js (bản LTS) nếu máy chưa có.
2. Nhấp đôi `run.bat`. Lần đầu sẽ tự cài thư viện, mất vài phút.

## Đóng gói thành file cài .exe
Nhấp đôi `build.bat`, file nằm trong thư mục `dist`.

## Phát hành bản mới
Tăng `version` trong `package.json`, cập nhật `whatsnew.json`, rồi đẩy tag `vX.Y.Z` lên GitHub.
GitHub Actions sẽ tự build bản cài Windows và đăng lên Releases.

## Cách dùng
- Kéo thả 1 hoặc nhiều file .json vào cửa sổ, hoặc bấm **Thêm json** (Ctrl+O, chọn được nhiều file).
- Mỗi json là 1 **layer**, vẽ chồng lên nhau. Layer trên cùng trong danh sách vẽ đè lên các layer dưới.
- Giữ và kéo layer để đổi thứ tự. Nút con mắt để ẩn/hiện, nút X (hoặc Delete) để gỡ.
- Bấm vào layer để chọn: skin, animation, danh sách ảnh bên phải là của layer đang chọn.
- Mọi layer chạy cùng nhịp thời gian: chạy, dừng, kéo thanh thời gian đều áp dụng cho tất cả.
- Thư mục ảnh được tìm theo thứ tự: đường dẫn images ghi trong json, thư mục `images` cạnh file json,
  thư mục `images` **cùng cấp với thư mục chứa json** (vd `nhanvat/json/hero.json` + `nhanvat/images/`), hoặc chính thư mục json.
  Thư mục nào có nhiều ảnh json cần nhất sẽ được dùng.
- Ảnh khác kích thước gốc sẽ hiện theo kích thước thật và có cảnh báo màu vàng ở thanh dưới.
- Ảnh bị thiếu hiện ô ca-rô hồng để dễ nhận ra.

## Danh sách ảnh (panel bên phải)
- Liệt kê toàn bộ png/jpg trong thư mục images, kể cả thư mục con.
- Chữ **xanh**: json đang dùng. Chữ **trắng**: json chưa dùng. Chữ **đỏ** (thiếu): json cần nhưng không thấy file.
- Rê chuột vào tên ảnh: khung vàng nhấp nháy hiện đúng vị trí ảnh trong preview, phần còn lại mờ đi.
- Bấm vào tên ảnh để ghim highlight (bấm lần nữa hoặc Esc để bỏ ghim).
- Double-click tên ảnh: mở Windows Explorer và chọn sẵn file ảnh đó.
- Ô "Lọc theo tên" để tìm nhanh.
- Thêm hoặc xóa ảnh trong thư mục thì danh sách tự cập nhật.

## Phím tắt
| Thao tác | Phím |
|---|---|
| Phóng to, thu nhỏ | Lăn chuột |
| Di chuyển khung nhìn | Giữ chuột phải (hoặc chuột giữa) rồi kéo |
| Chạy, dừng | Space |
| Lùi, tới 1 khung | ← → |
| Đổi animation (layer đang chọn) | ↑ ↓ |
| Thêm json | Ctrl+O |
| Ẩn, hiện layer đang chọn | H |
| Gỡ layer đang chọn | Delete |
| Về khung đầu, khung cuối | Home, End |
| Vừa khung | F |
| Bỏ ghim highlight ảnh | Esc |

Created by Mondiro
