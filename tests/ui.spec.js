const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const UI = path.join(__dirname, '..', 'ui');
const ORIGIN = 'http://app.test';

// Phục vụ thẳng file trong ui/ (không cần web server) và cài backend giả trước khi trang chạy
test.beforeEach(async ({ page }) => {
  await page.route(`${ORIGIN}/**`, (route) => {
    const rel = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    const file = path.join(UI, rel);
    if (!file.startsWith(UI) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
    return route.fulfill({ path: file });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.errors = errors;
  await page.addInitScript({ path: path.join(__dirname, 'tauri-mock.js') });
  await page.goto(`${ORIGIN}/index.html`);
  await expect(page.locator('#summary')).toContainText('có bản mới');
});

test.afterEach(async ({ page }) => {
  expect(page.errors, 'không có lỗi JS / console').toEqual([]);
});

const row = (page, table, id) => page.locator(`${table} tbody tr:not(.group)`, { hasText: id });
const pick = (page, name) => page.getByRole('checkbox', { name: `Chọn ${name}`, exact: true }).check();
const runCalls = (page) => page.evaluate(() => window.__calls.filter(([c]) => c === 'run_action').map(([, a]) => a));

test('hiện danh sách với trạng thái thật sau khi làm mới', async ({ page }) => {
  await expect(page.locator('#summary')).toHaveText('5 app · 3 đã cài · 1 có bản mới');
  await expect(row(page, '#apps', 'Git.Git').locator('.chip')).toHaveText('Có bản mới');
  await expect(row(page, '#apps', 'Mozilla.Firefox').locator('.chip')).toHaveText('Chưa cài');
  await expect(row(page, '#apps', 'Google.Chrome').locator('.chip')).toHaveText('Đã cài');
  // Đường dẫn file danh sách không còn hiện trong nhật ký
  await expect(page.locator('#log')).not.toContainText('Danh sách lưu tại');
});

test('app được nhóm theo danh mục', async ({ page }) => {
  const groups = page.locator('#apps tr.group th');
  await expect(groups).toHaveText(['Trình duyệt2', 'AI1', 'Lập trình1', 'Tiện ích1']);
});

const side = (page, name) => page.locator('.side-item', { has: page.locator('.side-name', { hasText: new RegExp(`^${name}$`) }) });
const listIds = (page) => page.locator('#apps tbody tr:not(.group) .app-id').allTextContents();

test('sidebar: đếm theo chế độ xem và danh mục, bấm để xem riêng', async ({ page }) => {
  await expect(side(page, 'Tất cả').locator('.side-count')).toHaveText('5');
  await expect(side(page, 'Có bản mới').locator('.side-count')).toHaveText('1');
  await expect(side(page, 'Chưa cài').locator('.side-count')).toHaveText('2');
  await expect(side(page, 'Đã cài').locator('.side-count')).toHaveText('3');
  await expect(side(page, 'Lập trình').locator('.side-dot')).toHaveCount(1); // Git có bản mới

  await side(page, 'Có bản mới').click();
  await expect(side(page, 'Có bản mới')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#viewTitle')).toHaveText('Có bản mới');
  expect(await listIds(page)).toEqual(['Git.Git']);

  await side(page, 'Trình duyệt').click();
  expect(await listIds(page)).toEqual(['Google.Chrome', 'Mozilla.Firefox']);
  await expect(page.locator('#apps tr.group')).toHaveCount(0); // xem một danh mục: không cần tiêu đề nhóm
  await expect(page.locator('#btnCollapseAll')).toBeHidden();
  await expect(page.locator('#viewCount')).toHaveText('2');
});

test('sidebar nhớ mục đang xem sau khi mở lại app', async ({ page }) => {
  await side(page, 'Chưa cài').click();
  await page.reload();
  await expect(page.locator('#summary')).toContainText('có bản mới');
  await expect(side(page, 'Chưa cài')).toHaveAttribute('aria-current', 'true');
  expect(await listIds(page)).toEqual(['Mozilla.Firefox', 'OpenAI.ChatGPT']);
});

test('ô lọc tìm trên toàn bộ danh sách, kể cả khi đang xem một danh mục khác', async ({ page }) => {
  await side(page, 'Trình duyệt').click();
  await page.locator('#filter').fill('git');
  expect(await listIds(page)).toEqual(['Git.Git']);
  await expect(page.locator('#viewTitle')).toHaveText('Kết quả lọc');
  await expect(page.locator('.side-item[aria-current]')).toHaveCount(0);
  await side(page, 'Tiện ích').click(); // chọn mục ở sidebar = thoát lọc
  await expect(page.locator('#filter')).toHaveValue('');
  expect(await listIds(page)).toEqual(['7zip.7zip']);
});

test('thanh hành động chỉ hiện khi đã chọn, báo app chọn ở mục khác, Bỏ chọn', async ({ page }) => {
  await expect(page.locator('#selbar')).toBeHidden();
  await pick(page, 'Git');
  await pick(page, 'Mozilla Firefox');
  await expect(page.locator('#selbar')).toBeVisible();
  await expect(page.locator('#selCount')).toHaveText('2 đã chọn');
  await side(page, 'Trình duyệt').click();
  await expect(page.locator('#selCount')).toHaveText('2 đã chọn · 1 ở mục khác');
  await expect(page.locator('#btnUpdate')).toHaveText('Cập nhật 1'); // vẫn tính app ở mục khác
  await page.locator('#btnClearSel').click();
  await expect(page.locator('#selbar')).toBeHidden();
});

test('nhật ký thu gọn còn 1 dòng, tự mở khi đang chạy, bấm để đóng / mở', async ({ page }) => {
  await expect(page.locator('#log')).toBeHidden();
  await expect(page.locator('#logLast')).toContainText('Đã kiểm tra lúc'); // không kẹt ở "Kiểm tra…"
  await pick(page, 'Mozilla Firefox');
  await page.locator('#btnInstall').click();
  await expect(page.locator('#log')).toBeVisible();
  await expect(page.locator('#logLast')).toContainText('Xong 1/1.');
  await page.locator('#btnLog').click();
  await expect(page.locator('#log')).toBeHidden();
  await expect(page.locator('#btnLog')).toHaveAttribute('aria-expanded', 'false');
});

const groupBtn = (page, cat) => page.locator('#apps .group-toggle', { has: page.locator('.group-name', { hasText: new RegExp(`^${cat}$`) }) });

test('thu gọn / mở từng danh mục, được nhớ sau khi mở lại app', async ({ page }) => {
  await groupBtn(page, 'AI').click();
  await expect(groupBtn(page, 'AI')).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, '#apps', 'OpenAI.ChatGPT')).toHaveCount(0);
  await expect(row(page, '#apps', 'Git.Git')).toHaveCount(1); // nhóm khác vẫn mở
  await page.reload();
  await expect(page.locator('#summary')).toContainText('có bản mới');
  await expect(groupBtn(page, 'AI')).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, '#apps', 'OpenAI.ChatGPT')).toHaveCount(0);
  await groupBtn(page, 'AI').click();
  await expect(row(page, '#apps', 'OpenAI.ChatGPT')).toHaveCount(1);
});

test('nhóm đang đóng vẫn giữ lựa chọn và nhắc số app đã chọn', async ({ page }) => {
  await pick(page, 'ChatGPT');
  await groupBtn(page, 'AI').click();
  await expect(groupBtn(page, 'AI').locator('.group-sel')).toHaveText('1 đã chọn');
  await expect(page.locator('#btnInstall')).toHaveText('Cài 1');
});

test('đang lọc thì mở hết nhóm; Thu gọn / Mở tất cả', async ({ page }) => {
  await page.locator('#btnCollapseAll').click();
  await expect(page.locator('#apps tbody tr:not(.group)')).toHaveCount(0);
  await expect(page.locator('#btnCollapseAll')).toHaveText('Mở tất cả');
  await page.locator('#filter').fill('chat');
  await expect(row(page, '#apps', 'OpenAI.ChatGPT')).toHaveCount(1); // không bị nhóm đóng giấu đi
  await expect(groupBtn(page, 'AI')).toBeDisabled();
  await expect(page.locator('#btnCollapseAll')).toBeDisabled();
  await page.locator('#filter').fill('');
  await expect(page.locator('#apps tbody tr:not(.group)')).toHaveCount(0); // hết lọc: trở lại trạng thái đã đóng
  await page.locator('#btnCollapseAll').click();
  await expect(page.locator('#apps tbody tr:not(.group)')).toHaveCount(5);
  await expect(page.locator('#btnCollapseAll')).toHaveText('Thu gọn tất cả');
});

test('nhiều app: chạy lần lượt, nhật ký cho biết app nào xong, app nào đang chờ', async ({ page }) => {
  // Backend giả giữ từng lệnh cài cho tới khi test thả ra → kiểm tra được trạng thái giữa chừng
  // một cách tất định (không phụ thuộc tốc độ máy)
  await page.evaluate(() => { window.__hold = true; });
  const release = async () => {
    await expect.poll(() => page.evaluate(() => window.__gates.length)).toBe(1);
    await page.evaluate(() => window.__release());
  };
  await pick(page, 'Mozilla Firefox');
  await pick(page, 'ChatGPT');
  await page.locator('#btnInstall').click();
  const q = page.locator('#log .log-line:has(.log-pos)');
  // App 1 đang cài, app 2 đang chờ, nút hiện tiến độ
  await expect(q.nth(0)).toContainText('1/2Mozilla Firefoxđang cài…');
  await expect(q.nth(1)).toContainText('2/2ChatGPTđang chờ');
  await expect(page.locator('#btnInstall')).toHaveText('Cài 1/2');
  await release();
  // App 1 xong thì tới lượt app 2
  await expect(q.nth(0)).toHaveClass(/is-ok/);
  await expect(q.nth(1)).toContainText('2/2ChatGPTđang cài…');
  await expect(page.locator('#btnInstall')).toHaveText('Cài 2/2');
  await release();
  await expect(q.nth(1)).toHaveClass(/is-ok/);
  await expect(page.locator('#log')).toContainText('Xong 2/2.');
  // Mỗi app một lần gọi, đúng thứ tự
  expect((await runCalls(page)).map((a) => a.ids)).toEqual([['Mozilla.Firefox'], ['OpenAI.ChatGPT']]);
  await expect(row(page, '#apps', 'OpenAI.ChatGPT').locator('.chip')).toHaveText('Đã cài');
});

test('nhiều app: một app lỗi thì báo lỗi dòng đó và vẫn chạy tiếp app sau', async ({ page }) => {
  await page.evaluate(() => window.__failIds.push('Mozilla.Firefox'));
  await pick(page, 'Mozilla Firefox');
  await pick(page, 'ChatGPT');
  await page.locator('#btnInstall').click();
  const q = page.locator('#log .log-line:has(.log-pos)');
  await expect(q.nth(1)).toHaveClass(/is-ok/);
  await expect(q.nth(0)).toHaveClass(/is-error/);
  await expect(q.nth(0)).toContainText('lỗi: InstallError 0x8A15000F');
  await expect(page.locator('#log')).toContainText('Xong 1/2 · 1 lỗi.');
  // Nhãn nút không kẹt ở "Cài 2/2": Firefox lỗi vẫn chưa cài, vẫn được chọn → bấm lại để thử lại
  await expect(page.locator('#btnInstall')).toHaveText('Cài 1');
  await expect(page.locator('#btnInstall')).toBeEnabled();
});

test('phần tìm trên winget thu gọn mặc định, mở / đóng khi cần', async ({ page }) => {
  await expect(page.locator('#findPane')).toBeHidden();
  await page.locator('#btnFind').click();
  await expect(page.locator('#findPane')).toBeVisible();
  await expect(page.locator('#query')).toBeFocused();
  await page.keyboard.press('Escape'); // ô tìm rỗng + Esc = thu gọn
  await expect(page.locator('#findPane')).toBeHidden();
  await expect(page.locator('#btnFind')).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.locator('#findPane')).toBeVisible();
  await page.locator('#btnFindClose').click();
  await expect(page.locator('#findPane')).toBeHidden();
});

test('lọc không ra app nào thì mở phần tìm trên winget với sẵn từ khoá', async ({ page }) => {
  await page.locator('#filter').fill('zip');
  await page.locator('#filter').fill('nanazip');
  const btn = page.locator('#btnFindFromFilter');
  await expect(btn).toHaveText('Tìm "nanazip" trên winget');
  await btn.click();
  await expect(page.locator('#findPane')).toBeVisible();
  await expect(page.locator('#query')).toHaveValue('nanazip');
  await expect(row(page, '#results', 'M2Team.NanaZip')).toBeVisible();
});

test('lọc danh sách theo tên / Id / danh mục, giữ lựa chọn khi lọc', async ({ page }) => {
  await pick(page, 'Git');
  await page.keyboard.press('Control+f');
  await expect(page.locator('#filter')).toBeFocused();
  await page.locator('#filter').fill('trình duyệt');
  await expect(page.locator('#apps tbody tr:not(.group)')).toHaveCount(2);
  await page.locator('#filter').fill('zip');
  await expect(page.locator('#apps tbody tr:not(.group)')).toHaveCount(1);
  await page.locator('#filter').fill('không có app này');
  await expect(page.locator('#apps-nomatch')).toBeVisible();
  await page.locator('#filter').fill('');
  await expect(page.getByRole('checkbox', { name: 'Chọn Git', exact: true })).toBeChecked();
  await expect(page.locator('#selCount')).toHaveText('1 đã chọn');
});

test('mỗi nút chỉ bật cho app hợp lệ và hiện số app sẽ xử lý', async ({ page }) => {
  for (const id of ['#btnInstall', '#btnUpdate', '#btnUninstall', '#btnRemove']) await expect(page.locator(id)).toBeDisabled();
  await pick(page, 'Mozilla Firefox'); // chưa cài
  await expect(page.locator('#btnInstall')).toHaveText('Cài 1');
  await expect(page.locator('#btnUninstall')).toBeDisabled();
  await expect(page.locator('#btnUpdate')).toBeDisabled();
  await pick(page, 'Git'); // có bản mới
  await pick(page, '7-Zip'); // đã cài
  await expect(page.locator('#btnInstall')).toHaveText('Cài 1');
  await expect(page.locator('#btnUpdate')).toHaveText('Cập nhật 1');
  await expect(page.locator('#btnUninstall')).toHaveText('Gỡ 2');
});

test('cài chỉ gửi app chưa cài, cập nhật rồi tự làm mới', async ({ page }) => {
  await pick(page, 'Mozilla Firefox');
  await pick(page, '7-Zip');
  await page.locator('#btnInstall').click();
  await expect(row(page, '#apps', 'Mozilla.Firefox').locator('.chip')).toHaveText('Đã cài');
  expect((await runCalls(page))[0]).toEqual({ action: 'install', ids: ['Mozilla.Firefox'], interactive: false });

  await pick(page, 'Git');
  await page.locator('#btnUpdate').click();
  await expect(row(page, '#apps', 'Git.Git').locator('.chip')).toHaveText('Đã cài');
});

test('gỡ cài đặt: hỏi xác nhận, Huỷ thì không gọi backend, đồng ý thì gỡ theo Id thật trên máy', async ({ page }) => {
  await pick(page, 'Google Chrome');
  await page.locator('#btnUninstall').click();
  const dlg = page.locator('#confirm');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('li')).toHaveText(['Google Chrome (131.0)']);
  await dlg.getByRole('button', { name: 'Huỷ' }).click();
  await expect(dlg).toBeHidden();
  expect(await runCalls(page)).toEqual([]);

  await page.locator('#btnUninstall').click();
  await page.keyboard.press('Escape'); // Esc cũng là Huỷ
  expect(await runCalls(page)).toEqual([]);

  await page.locator('#btnUninstall').click();
  await dlg.getByRole('button', { name: 'Gỡ 1 app' }).click();
  await expect(row(page, '#apps', 'Google.Chrome').locator('.chip')).toHaveText('Chưa cài');
  expect(await runCalls(page)).toEqual([
    { action: 'uninstall', ids: ['ARP\\Machine\\X86\\Google Chrome'], interactive: false },
  ]);
});

test('tuỳ chọn "Mở bộ cài" được gửi kèm và được nhớ sau khi mở lại', async ({ page }) => {
  await pick(page, 'Mozilla Firefox'); // ô "Mở bộ cài" nằm trên thanh hành động, chỉ hiện khi đã chọn app
  await page.locator('#optInteractive').check();
  await page.locator('#btnInstall').click();
  await expect(row(page, '#apps', 'Mozilla.Firefox').locator('.chip')).toHaveText('Đã cài');
  expect((await runCalls(page))[0].interactive).toBe(true);
  await page.reload();
  await expect(page.locator('#optInteractive')).toBeChecked();
});

test('"Mở bộ cài" chỉ áp dụng khi cài mới: cập nhật và gỡ luôn chạy im lặng', async ({ page }) => {
  await pick(page, 'Git'); // có bản mới
  await page.locator('#optInteractive').check();
  await page.locator('#btnUpdate').click();
  await expect(row(page, '#apps', 'Git.Git').locator('.chip')).toHaveText('Đã cài');

  await page.locator('#btnClearSel').click(); // Git vẫn đang được chọn sau lượt cập nhật
  await pick(page, 'Google Chrome'); // đã cài
  await page.locator('#btnUninstall').click();
  await page.locator('#confirm').getByRole('button', { name: /^Gỡ/ }).click();
  await expect(row(page, '#apps', 'Google.Chrome').locator('.chip')).toHaveText('Chưa cài');

  const calls = await runCalls(page);
  expect(calls.map((c) => [c.action, c.interactive])).toEqual([['update', false], ['uninstall', false]]);
});

test('tìm, đánh dấu app đã có, thêm app mới (vào nhóm Khác)', async ({ page }) => {
  await page.keyboard.press('Control+k');
  await expect(page.locator('#query')).toBeFocused();
  await page.locator('#query').fill('zip');
  await page.keyboard.press('Enter');
  await expect(row(page, '#results', '7zip.7zip').getByRole('checkbox')).toBeDisabled();
  await pick(page, 'NanaZip');
  await page.locator('#btnAdd').click();
  await expect(row(page, '#apps', 'M2Team.NanaZip')).toBeVisible();
  await expect(page.locator('#apps tr.group th').last()).toHaveText('Khác1');
  await expect(row(page, '#results', 'M2Team.NanaZip').getByRole('checkbox')).toBeDisabled();
});

test('bỏ khỏi danh sách rồi hoàn tác, giữ nguyên danh mục', async ({ page }) => {
  await pick(page, 'Google Chrome');
  await page.locator('#btnRemove').click();
  await expect(row(page, '#apps', 'Google.Chrome')).toHaveCount(0);
  await page.locator('#btnUndo').click();
  await expect(row(page, '#apps', 'Google.Chrome')).toHaveCount(1);
  await expect(page.locator('#btnUndo')).toBeHidden();
  await expect(page.locator('#apps tr.group th').first()).toHaveText('Trình duyệt2');
});

test('tìm không có kết quả, tìm lỗi, ô tìm rỗng', async ({ page }) => {
  await page.keyboard.press('Control+k');
  await page.locator('#query').fill('zzz');
  await page.keyboard.press('Enter');
  await expect(page.locator('#results-empty')).toHaveText('Không có app nào khớp "zzz".');

  await page.locator('#query').fill('boom');
  await page.keyboard.press('Enter');
  await expect(page.locator('#log .is-error').last()).toContainText('mạng lỗi');

  await page.locator('#query').fill('');
  await page.keyboard.press('Enter');
  await expect(page.locator('#query')).toHaveAttribute('aria-invalid', 'true');
});

test('ô tìm: chỉ chừa chỗ cho nhãn phím tắt khi ô trống, nút xoá sát mép phải', async ({ page }) => {
  const padR = (sel) => page.locator(sel).evaluate((e) => getComputedStyle(e).paddingRight);
  expect(await padR('#filter')).toBe('60px'); // trống: chừa chỗ cho "Ctrl F"
  await page.locator('#filter').fill('intel');
  expect(await padR('#filter')).toBe('8px'); // đã gõ: nhãn ẩn, nút × sát mép
  await page.keyboard.press('Control+k');
  await page.locator('#query').fill('intel');
  expect(await padR('#query')).toBe('8px'); // ô tìm winget không có nhãn phím tắt
});

for (const width of [320, 375, 768]) {
  test(`không cuộn ngang ở ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
