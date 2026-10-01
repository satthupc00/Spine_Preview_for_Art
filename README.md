# Mondiro Spine Preview for Art

Xem file Spine 3.7.94 (.json + ảnh rời trong thư mục `images`), không cần atlas.
Lưu đè ảnh trong Photoshop là app tự cập nhật ngay.

## Chạy app
1. Cài Node.js (bản LTS) nếu máy chưa có.
2. Nhấp đôi `run.bat`. Lần đầu sẽ tự cài thư viện, mất vài phút.

## Đóng gói thành file .exe
Nhấp đôi `build.bat`, file nằm trong thư mục `dist`.

## Cách dùng
- Kéo thả file .json vào cửa sổ, hoặc bấm **Mở file json** (Ctrl+O).
- Ảnh được đọc từ đường dẫn images ghi trong json (thường là `./images/`), nếu không có thì tìm thư mục `images` cạnh file json.
- Ảnh khác kích thước gốc sẽ hiện theo kích thước thật và có cảnh báo màu vàng ở thanh dưới.
- Ảnh bị thiếu hiện ô ca-rô hồng để dễ nhận ra.

## Danh sách ảnh (panel bên phải)
- Liệt kê toàn bộ png/jpg trong thư mục images, kể cả thư mục con.
- Chữ **xanh**: json đang dùng. Chữ **trắng**: json chưa dùng. Chữ **đỏ** (thiếu): json cần nhưng không thấy file.
- Rê chuột vào tên ảnh: khung vàng nhấp nháy hiện đúng vị trí ảnh trong preview, phần còn lại mờ đi.
- Bấm vào tên ảnh để ghim highlight (bấm lần nữa hoặc Esc để bỏ ghim).
- Ô "Lọc theo tên" để tìm nhanh.
- Thêm hoặc xóa ảnh trong thư mục thì danh sách tự cập nhật.

## Phím tắt
| Thao tác | Phím |
|---|---|
| Phóng to, thu nhỏ | Lăn chuột |
| Di chuyển khung nhìn | Giữ chuột phải (hoặc chuột giữa) rồi kéo |
| Chạy, dừng | Space |
| Lùi, tới 1 khung | ← → |
| Đổi animation | ↑ ↓ |
| Về khung đầu, khung cuối | Home, End |
| Vừa khung | F |
| Bỏ ghim highlight ảnh | Esc |

## Thử nhanh
Mở `sample_test/hero.json`, rồi thay ảnh trong `sample_test/images` để xem app tự cập nhật.

Created by Mondiro
