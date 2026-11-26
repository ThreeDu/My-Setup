# My-Setup

App desktop (Rust + Tauri) để quản lý danh sách app hay dùng và cài/cập nhật chúng qua winget.

## Cần có
Rust (MSVC), Node.js, WebView2 (Windows 11 có sẵn). Backend dùng module PowerShell `Microsoft.WinGet.Client`; lần chạy đầu app sẽ hỏi để cài module cho tài khoản của bạn.

## Chạy / build
```
npm install
npm run dev                       # chạy thử
npx tauri build --no-bundle       # ra file src-tauri/target/release/my-setup.exe
npm run build                     # ra bộ cài NSIS
```

## Dùng
- **Làm mới**: xem app nào đã cài, chưa cài hay có bản mới.
- **Cài / Cập nhật mục đã chọn**: tick các dòng rồi bấm nút.
- **Xoá khỏi danh sách**: chỉ bỏ app khỏi danh sách, không gỡ app khỏi máy.
- **Tìm**: tìm trên winget, tick kết quả rồi bấm **Thêm vào danh sách**.

Danh sách lưu ở `%APPDATA%\com.mysetup.app\apps.json` (đường dẫn hiện trong ô log khi mở app). Lần đầu, danh sách được tạo từ [apps.json](apps.json) trong repo.

## Test
```
cd src-tauri
cargo test
```
