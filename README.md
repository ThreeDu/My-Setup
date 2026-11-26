# My-Setup

App desktop (Rust + Tauri) để quản lý danh sách app hay dùng và cài / cập nhật / gỡ chúng qua winget.

## Cần có
Rust (MSVC), Node.js, WebView2 (Windows 11 có sẵn). Backend dùng module PowerShell `Microsoft.WinGet.Client`; lần chạy đầu app sẽ hỏi để cài module cho tài khoản của bạn.

## Chạy / build
```
npm install
npm run dev                       # chạy thử
npx tauri build --no-bundle       # ra file src-tauri/target/release/my-setup.exe
npm run bake                      # nhúng danh sách bạn đã sửa vào exe rồi build (xem bên dưới)
npm run build                     # ra bộ cài NSIS
```

## Dùng
- **Làm mới**: xem app nào đã cài, chưa cài hay có bản mới.
- **Cài / Cập nhật / Gỡ**: tick các dòng rồi bấm nút; mỗi nút chỉ áp dụng cho app hợp lệ (Cài: chưa cài, Cập nhật: có bản mới, Gỡ: đã cài). Tick **Mở bộ cài** để hiện cửa sổ của bộ cài thay vì cài im lặng.
- **Bỏ khỏi danh sách**: chỉ bỏ app khỏi danh sách, không gỡ app khỏi máy (có Hoàn tác 10 giây).
- **Lọc** (Ctrl F) danh sách của bạn; **Tìm** (Ctrl K) app trên winget rồi bấm **Thêm vào danh sách**.

## Danh sách app và file exe
- Danh sách mặc định là [apps.json](apps.json) trong repo, được **nhúng vào `my-setup.exe`** lúc build.
- Khi bạn thêm / bỏ app trong giao diện, app lưu danh sách đã sửa ở `%APPDATA%\com.mysetup.app\apps.json` (app đang chạy không ghi được vào chính exe của nó).
- `npm run bake` chép danh sách đã sửa đó về `apps.json` của repo (kiểm tra hợp lệ trước khi ghi đè) rồi build lại, nên exe mới mang đúng danh sách của bạn: sang máy khác chỉ cần **một file exe**.

## Phát hành
1. Nâng `version` trong [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json) (ví dụ `0.2.0`), commit và push.
2. Đẩy tag cùng số: `git tag v0.2.0` rồi `git push origin v0.2.0`.
3. GitHub Actions build `my-setup.exe` và tạo Release **nháp** kèm file đó. Xem lại nội dung rồi bấm **Publish**.

Workflow dừng ngay nếu tag không khớp `version`.

## Test
```
npm run check                     # giống CI: cú pháp JS, test giao diện, cargo fmt/clippy/test
```
