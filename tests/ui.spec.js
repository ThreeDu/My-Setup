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

const row = (page, table, name) => page.locator(`${table} tbody tr`, { hasText: name });

test('hiện danh sách với trạng thái thật sau khi làm mới', async ({ page }) => {
  await expect(page.locator('#summary')).toHaveText('4 app · 3 đã cài · 1 có bản mới');
  await expect(row(page, '#apps', 'Git.Git').locator('.chip')).toHaveText('Có bản mới');
  await expect(row(page, '#apps', 'Google.Chrome').locator('.chip')).toHaveText('Chưa cài');
  await expect(row(page, '#apps', '7zip.7zip').locator('.chip')).toHaveText('Đã cài');
});

test('nút hành động chỉ bật khi có app được chọn', async ({ page }) => {
  await expect(page.locator('#btnInstall')).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Chọn Git' }).check();
  await expect(page.locator('#selCount')).toHaveText('1 đã chọn');
  await expect(page.locator('#btnInstall')).toBeEnabled();
});

test('cập nhật app rồi tự làm mới trạng thái', async ({ page }) => {
  await page.getByRole('checkbox', { name: 'Chọn Git' }).check();
  await page.locator('#btnUpdate').click();
  await expect(row(page, '#apps', 'Git.Git').locator('.chip')).toHaveText('Đã cài');
  await expect(page.locator('#log')).toContainText('Git.Git -> Ok');
});

test('tìm, đánh dấu app đã có, thêm app mới vào danh sách', async ({ page }) => {
  await page.keyboard.press('Control+k');
  await expect(page.locator('#query')).toBeFocused();
  await page.locator('#query').fill('zip');
  await page.keyboard.press('Enter');
  await expect(row(page, '#results', '7zip.7zip').getByRole('checkbox')).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Chọn NanaZip' }).check();
  await page.locator('#btnAdd').click();
  await expect(row(page, '#apps', 'M2Team.NanaZip')).toBeVisible();
  await expect(row(page, '#results', 'M2Team.NanaZip').getByRole('checkbox')).toBeDisabled();
});

test('bỏ khỏi danh sách rồi hoàn tác', async ({ page }) => {
  await page.getByRole('checkbox', { name: 'Chọn Google Chrome' }).check();
  await page.locator('#btnRemove').click();
  await expect(row(page, '#apps', 'Google.Chrome')).toHaveCount(0);
  await page.locator('#btnUndo').click();
  await expect(row(page, '#apps', 'Google.Chrome')).toHaveCount(1);
  await expect(page.locator('#btnUndo')).toBeHidden();
});

test('tìm không có kết quả, tìm lỗi, ô tìm rỗng', async ({ page }) => {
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

for (const width of [320, 375, 768]) {
  test(`không cuộn ngang ở ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
