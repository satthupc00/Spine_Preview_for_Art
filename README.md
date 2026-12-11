# Mondiro Spine Preview for Art

Xem file Spine 3.7.94 (.json + ảnh rời trong thư mục `images`), không cần atlas.
Lưu đè ảnh trong Photoshop là app tự cập nhật ngay.

## Cài app
Tải file `Mondiro_Spine_Preview_for_Art_Setup_x.y.z.exe` ở mục **Releases** của repo rồi nhấp đôi để cài.
App tự kiểm tra bản mới mỗi lần mở và mỗi giờ, có bản mới thì tự tải ngầm (chỉ phần thay đổi); tải xong bấm **Khởi động lại để cập nhật**.

## Quản lý quyền sử dụng (key)

App **dùng chung key với Spine Preview và Mondiro Toolbox**: danh sách key nằm ở `access/keys.json` trong repo
`satthupc00/Spine_Preview`. Đồng nghiệp đã có key `SPV-...` thì nhập luôn key đó vào app này.
Thu hồi hoặc xóa key ở bảng Admin của bất kỳ app nào trong 3 app sẽ khóa cả 3. Giới hạn số máy cũng tính chung:
1 máy tính chỉ chiếm 1 chỗ dù đăng nhập ở app nào.

### Lần đầu: tạo GitHub token cho Admin

1. Vào GitHub → ảnh đại diện → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Đặt tên (ví dụ `Spine Preview Admin`) và chọn thời hạn. Dùng lại token đã tạo cho Spine Preview cũng được.
3. **Repository access** → **Only select repositories** → chọn `Spine_Preview`.
4. **Permissions** → **Contents** → **Read and write**.
5. Bấm **Generate token** rồi copy token (bắt đầu bằng `github_pat_`).

### Dùng bảng Admin

- Mở bảng Admin bằng phím tắt riêng (chỉ Mondiro biết) → dán token → **Đăng nhập Admin**.
  Token được mã hóa và chỉ lưu trên máy bạn, mỗi app cần đăng nhập Admin 1 lần. Máy đã đăng nhập Admin thì luôn dùng được app.
- **Tạo key mới**: nhập tên đồng nghiệp, số máy được dùng → **+ Tạo key mới**. Ở dòng của người đó bấm **Hiện** hoặc **Copy** để lấy key.
- **Quản lý máy**: xem các máy đang dùng key, đổi số máy tối đa, gỡ máy cũ để nhường chỗ.
- **Thu hồi**: khóa tạm, có thể **Mở lại** sau. **Xóa**: xóa hẳn, key đó không dùng lại được.
- Sau khi thu hồi hoặc xóa, máy kia sẽ bị khóa trong khoảng **15–20 phút** (hoặc ngay lần mở app tiếp theo).

> **Lưu ý:**
> - Tên và ghi chú của key hiện công khai trong `access/keys.json` trên GitHub. Bản thân key thì không lộ, vì file chỉ lưu mã băm.
> - Nếu mất mạng, máy đã kích hoạt vẫn dùng được thêm **7 ngày** kể từ lần kiểm tra thành công gần nhất.
> - Đây là cách khóa mức cơ bản cho nội bộ team, đủ để chặn người dùng thông thường, nhưng không chống được người cố tình sửa app.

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

## Draw order (cột thứ 2)
- Liệt kê slot của layer đang chọn, trên cùng là slot vẽ đè lên các slot dưới.
- Giữ và kéo tên slot để đổi thứ tự, preview đổi theo ngay. Kéo sát mép trên/dưới để danh sách tự cuộn.
- Rê chuột hoặc bấm tên slot để highlight slot đó trong preview.
- Animation có key draw order thì preview đi theo key (có dòng nhắc màu vàng).

## Nhãn Edit và nút Xuất Edit
- Ảnh được sửa (lưu đè) kể từ lúc mở app và slot đã kéo đổi thứ tự sẽ có nhãn **Edit** màu vàng.
- Ảnh lưu lại mà giống hệt bản gốc lúc app mới đọc tới (so từng byte, rồi so từng điểm ảnh) thì không có nhãn.
  Bản gốc được giữ tạm trong thư mục temp của Windows và tự xoá khi đóng app.
- Kéo slot về đúng vị trí cũ thì nhãn tự mất.
- Bấm **Xuất Edit** (Ctrl+E): chép các ảnh có nhãn Edit vào thư mục `Edit` trong thư mục images (giữ thư mục con),
  và ghi file `<tên json>_draw_order.md` cho mỗi json có slot đổi thứ tự. Mỗi dòng trong file:
  `tên layer trên - tên layer đã đổi - tên layer dưới`, `---` là không có (đã nằm trên cùng hoặc dưới cùng).

## Xuất PSD
- Bấm **Xuất PSD** (Ctrl+Shift+E): xuất đúng khung đang hiện trên preview thành file .psd.
- Mỗi layer json đang hiện là 1 group, bên trong xếp đúng thứ tự vẽ như trong json. Layer json đang ẩn không được xuất.
- Mỗi ảnh là 1 **Smart Object**: bên trong là đúng file ảnh gốc trong thư mục images (khổ gốc, chưa xoay),
  còn vị trí, scale, góc xoay (cả scale lệch trục) nằm ở transform của Smart Object. Art mở Smart Object ra sửa,
  animator chỉ cần lấy ảnh đó thay lại. Ảnh dùng ở nhiều slot thì dùng chung 1 nội dung.
- Mesh cũng thành Smart Object. Mesh đang bị biến dạng (key deform, weight) thì hình dạng nằm ở **Warp** của Smart Object
  (lưới 10×10 ô, cần Photoshop 2020 trở lên), transform vẫn giữ scale và góc xoay gần đúng nhất. Ảnh bên trong vẫn là ảnh gốc.
  App kiểm tra lưới không bị gập (Photoshop báo lỗi Transform nếu lưới gập); cần thì dùng lưới thưa hơn (8×8, 6×6, 4×4).
- Mesh chỉ dùng 1 phần ảnh (phần ảnh đặc nằm ngoài viền mesh) thì layer có thêm **layer mask đúng hình mesh**.
- Mesh bị gấp hoặc tự chồng lên nhau (Warp không diễn tả được, lệch quá 2 px) và ảnh thiếu thì xuất thành layer ảnh thường,
  đúng như preview (tên có thêm `(mesh)`).
- Slot đang tắt: không có attachment hoặc bị thu về 0 (scale 0) thì không xuất; slot ẩn bằng alpha 0 thì xuất thành
  layer **tắt mắt** (opacity 100%), bật mắt lên là thấy ảnh. Khổ PSD chỉ tính theo các slot đang hiện.
- **Clipping** thành group `Clip · <tên>` có layer mask đúng hình vùng clipping, chứa các slot bị cắt.
- Độ mờ của slot thành Opacity của layer. Blend mode giữ lại: Additive thành Linear Dodge, Multiply, Screen.
  Slot có màu tint: layer có hiệu ứng **Color Overlay** chế độ Multiply đúng màu tint (tắt hiệu ứng là thấy ảnh gốc).
  Tint Black (màu tối, 2 màu) thì chưa giữ được, app báo số slot sau khi xuất.
- 1 đơn vị Spine = 1 pixel, khổ PSD vừa khít các ảnh của khung đó.
- Tên file gợi ý: `<tên json>_<animation>_f<số khung>.psd`, lưu cạnh file json (đổi được trong hộp thoại lưu).

## Script Photoshop: xuất lại bộ images từ PSD
Sau khi art sửa file PSD do app xuất, dùng script này để lấy lại bộ images gốc cho animator thay vào.

1. Trong app: **Cài đặt** → **Script Photoshop**. App lưu file `Mondiro_Export_Images.jsx` vào thư mục
   Documents → `Mondiro Spine Preview for Art` và mở sẵn thư mục đó.
   (Hoặc lấy file ở thư mục `photoshop/` của repo.)
2. Mở file PSD trong Photoshop → **File** → **Scripts** → **Browse…** → chọn `Mondiro_Export_Images.jsx`.
3. Chọn thư mục để xuất (file trùng tên sẽ bị ghi đè). Xong script báo số ảnh đã xuất và ghi `_export_log.txt`.

Script làm gì:
- **Smart Object**: lấy thẳng file ảnh bên trong (lệnh Export Contents của Photoshop), nên đúng màu gốc,
  không dính Color Overlay, opacity, mask, scale hay xoay. Nhiều layer dùng chung 1 ảnh thì chỉ xuất 1 lần.
- **Layer ảnh thường** (art vẽ thêm): bỏ hiệu ứng, mask, opacity, cắt sát, lưu PNG theo tên layer.
- Layer có đuôi `(mesh)` là mesh bị biến dạng, không phải ảnh gốc, nên được để riêng vào thư mục `_mesh_bien_dang`.
- Tên layer dạng `thu_muc/ten_anh` thì ảnh xuất vào đúng thư mục con. Layer chữ, shape, adjustment thì bỏ qua.

## Hoàn tác, làm lại
- Ctrl+Z hoàn tác, Ctrl+Y (hoặc Ctrl+Shift+Z) làm lại, tối đa 10 bước. Có 2 nút mũi tên trên header.
- Áp dụng cho: đổi thứ tự slot, đổi thứ tự layer, ẩn/hiện layer, thêm và gỡ layer.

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
| Xuất file có nhãn Edit | Ctrl+E |
| Xuất khung đang xem thành PSD | Ctrl+Shift+E |
| Hoàn tác, làm lại | Ctrl+Z, Ctrl+Y |
| Ẩn, hiện layer đang chọn | H |
| Gỡ layer đang chọn | Delete |
| Về khung đầu, khung cuối | Home, End |
| Vừa khung | F |
| Bỏ ghim highlight ảnh | Esc |

Created by Mondiro
