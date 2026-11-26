// npm run bake: chép danh sách app bạn đã sửa trong app (%APPDATA%\com.mysetup.app\apps.json)
// vào apps.json của repo, để lần build sau nhúng đúng danh sách đó vào my-setup.exe.
// Dùng: node scripts/bake.js [nguồn] [đích]   (mặc định: file trong %APPDATA% -> ./apps.json)
const fs = require('fs');
const path = require('path');

const src = process.argv[2] || path.join(process.env.APPDATA || '', 'com.mysetup.app', 'apps.json');
const dest = process.argv[3] || path.join(__dirname, '..', 'apps.json');

if (!fs.existsSync(src)) {
  console.log(`Chưa có danh sách đã sửa (${src}) — giữ nguyên apps.json hiện tại.`);
  process.exit(0);
}

// Kiểm tra kỹ trước khi ghi đè: file hỏng thì dừng, không làm mất danh sách trong repo
let list;
try {
  list = JSON.parse(fs.readFileSync(src, 'utf8').replace(/^﻿/, ''));
} catch (e) {
  console.error(`LỖI: ${src} không phải JSON hợp lệ: ${e.message}`);
  process.exit(1);
}
const problems = [];
if (!Array.isArray(list)) problems.push('phải là một mảng');
else {
  const seen = new Set();
  list.forEach((a, i) => {
    if (!a || typeof a.Id !== 'string' || !a.Id.trim()) problems.push(`mục ${i + 1} thiếu "Id"`);
    else if (seen.has(a.Id.toLowerCase())) problems.push(`trùng Id "${a.Id}"`);
    else seen.add(a.Id.toLowerCase());
    if (a && typeof a.Name !== 'string') problems.push(`mục ${i + 1} thiếu "Name"`);
    if (a && a.Category != null && typeof a.Category !== 'string') problems.push(`mục ${i + 1} có "Category" không phải chuỗi`);
  });
}
if (problems.length) {
  console.error(`LỖI: ${src} không hợp lệ:\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}

// Mỗi app một dòng, giống định dạng apps.json trong repo
const line = (a) => `  { "Id": ${JSON.stringify(a.Id)}, "Name": ${JSON.stringify(a.Name)}` +
  (a.Category ? `, "Category": ${JSON.stringify(a.Category)}` : '') + ' }';
const text = `[\n${list.map(line).join(',\n')}\n]\n`;

const before = fs.existsSync(dest) ? JSON.parse(fs.readFileSync(dest, 'utf8')) : [];
const ids = (l) => new Set(l.map((a) => a.Id.toLowerCase()));
const [oldIds, newIds] = [ids(before), ids(list)];
const added = list.filter((a) => !oldIds.has(a.Id.toLowerCase())).map((a) => a.Id);
const removed = before.filter((a) => !newIds.has(a.Id.toLowerCase())).map((a) => a.Id);

fs.writeFileSync(dest, text);
console.log(`Đã chép ${list.length} app vào ${dest}` +
  (added.length ? `\n  + thêm: ${added.join(', ')}` : '') +
  (removed.length ? `\n  - bỏ: ${removed.join(', ')}` : '') +
  (!added.length && !removed.length ? ' (danh sách app không đổi)' : ''));
