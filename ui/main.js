const { invoke } = window.__TAURI__.core;
const $ = (s) => document.querySelector(s);
const STATUS = { 'Có bản mới': 'new', 'Đã cài': 'ok', 'Chưa cài': 'no' };
const OTHER = 'Khác';
const PREF_INTERACTIVE = 'mysetup.interactive';

let appRows = [];
let lastResults = null;
let checked = false; // chưa Làm mới lần nào thì chưa biết trạng thái thật
let busyDepth = 0; // > 0 khi đang chạy; đếm để cả lượt nhiều app giữ trạng thái bận
let undoTimer = null;
// Lựa chọn giữ theo Id để không mất khi lọc / vẽ lại bảng
const selApps = new Set();
const selResults = new Set();

// Mỗi nút chỉ áp dụng cho app hợp lệ trong số đã chọn
const ELIGIBLE = {
  install: (r) => checked && r.status === 'Chưa cài',
  update: (r) => checked && r.status === 'Có bản mới',
  uninstall: (r) => checked && r.status !== 'Chưa cài' && !!r.installed_id,
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function log(text, kind) {
  const line = el('div', 'log-line' + (kind ? ` is-${kind}` : ''));
  line.append(el('span', 'log-time', new Date().toLocaleTimeString('vi-VN')), text);
  $('#log').append(line);
  $('#log').scrollTop = $('#log').scrollHeight;
}

// Ô phiên bản: cắt bằng … nếu quá dài (vd "1.3.10.2586.g81a118a22460"), rê chuột để xem đủ
function numCell(cls, text) {
  const td = el('td', cls);
  const v = el('span', 'c-num', text || '—');
  v.title = text || '';
  td.append(v);
  return td;
}

function appCell(name, id) {
  const td = el('td', 'c-app');
  td.append(el('span', 'app-name', name || id), el('span', 'app-id mono', id));
  return td;
}

const idOf = (r) => r.id ?? r.Id;
const nameOf = (r) => r.name ?? r.Name ?? idOf(r);
const catOf = (r) => r.category || OTHER;

// Vẽ bảng bằng textContent (không dùng innerHTML) vì tên app đến từ winget
// collapsed: Set danh mục đang thu gọn (null = mở hết, vd khi đang lọc); onToggle(cat) khi bấm tiêu đề nhóm
function render(sel, rows, cells, { selSet, isLocked = () => false, groups = false, collapsed = null, onToggle } = {}) {
  const table = $(sel);
  const ncols = table.tHead.rows[0].cells.length;
  const isHidden = (r) => groups && !!collapsed?.has(catOf(r));
  const out = [];
  let lastCat = null;
  for (const r of rows) {
    if (groups && catOf(r) !== lastCat) {
      const cat = (lastCat = catOf(r));
      const inCat = rows.filter((x) => catOf(x) === cat);
      const closed = !!collapsed?.has(cat);
      const tr = el('tr', 'group');
      const th = el('th');
      th.colSpan = ncols;
      th.scope = 'colgroup';
      const btn = el('button', 'group-toggle');
      btn.type = 'button';
      btn.disabled = !collapsed; // đang lọc: mở hết, không cho thu gọn
      btn.setAttribute('aria-expanded', String(!closed));
      btn.append(el('span', 'group-chevron'), el('span', 'group-name', cat), el('span', 'group-count', String(inCat.length)));
      // Nhóm đang đóng mà có app được chọn: nhắc để không quên lựa chọn bị ẩn
      const nSel = inCat.filter((x) => selSet.has(idOf(x))).length;
      if (closed && nSel) btn.append(el('span', 'group-sel', `${nSel} đã chọn`));
      btn.onclick = () => onToggle(cat);
      th.append(btn);
      tr.append(th);
      out.push(tr);
    }
    if (isHidden(r)) continue;
    const tr = el('tr');
    tr._row = r;
    const box = el('input');
    box.type = 'checkbox';
    box.setAttribute('aria-label', `Chọn ${nameOf(r)}`);
    box.disabled = isLocked(r);
    box.checked = !box.disabled && selSet.has(idOf(r));
    tr.classList.toggle('is-locked', box.disabled);
    tr.classList.toggle('is-sel', box.checked);
    box.onchange = () => {
      if (box.checked) selSet.add(idOf(r)); else selSet.delete(idOf(r));
      tr.classList.toggle('is-sel', box.checked);
      syncButtons();
    };
    const pick = el('td', 'c-pick');
    pick.append(box);
    tr.append(pick, ...cells(r));
    out.push(tr);
  }
  table.tBodies[0].replaceChildren(...out);
  // "Chọn tất cả" chỉ xét các dòng đang hiện (không tính nhóm đang thu gọn)
  const shown = rows.filter((r) => !isHidden(r));
  table.querySelector('.all').checked = shown.length > 0 && shown.every((r) => isLocked(r) || selSet.has(idOf(r)));
  table.hidden = rows.length === 0;
  syncButtons();
}

const selected = (rows, set) => rows.filter((r) => set.has(idOf(r)));

// Gom theo danh mục, giữ thứ tự xuất hiện; "Khác" luôn ở cuối
function grouped(rows) {
  const order = [...new Set(rows.map(catOf))].sort((a, b) => (a === OTHER) - (b === OTHER));
  return order.flatMap((c) => rows.filter((r) => catOf(r) === c));
}

function visibleApps() {
  const q = $('#filter').value.trim().toLowerCase();
  if (!q) return appRows;
  return appRows.filter((r) => [r.name, r.id, catOf(r)].some((s) => s.toLowerCase().includes(q)));
}

// Danh mục đang thu gọn, nhớ giữa các lần mở app
const PREF_COLLAPSED = 'mysetup.collapsed';
const collapsedCats = new Set(JSON.parse(localStorage.getItem(PREF_COLLAPSED) || '[]'));
function saveCollapsed() { localStorage.setItem(PREF_COLLAPSED, JSON.stringify([...collapsedCats])); }
function toggleCat(cat) {
  if (collapsedCats.has(cat)) collapsedCats.delete(cat); else collapsedCats.add(cat);
  saveCollapsed();
  drawApps();
}

function drawApps() {
  const q = $('#filter').value.trim();
  const rows = grouped(visibleApps());
  render('#apps', rows, (r) => {
    const status = checked ? r.status : 'Đang kiểm tra';
    const chip = el('span', `chip chip--${checked ? STATUS[r.status] : 'wait'}`, status);
    const end = el('td', 'c-end');
    end.append(chip);
    return [
      appCell(r.name, r.id),
      numCell('c-hide-sm', r.version),
      numCell(`c-hide-sm${r.available ? ' is-new' : ''}`, r.available),
      end,
    ];
  }, { selSet: selApps, groups: true, collapsed: q ? null : collapsedCats, onToggle: toggleCat });
  $('#apps-empty').hidden = appRows.length > 0;
  const cats = [...new Set(appRows.map(catOf))];
  const allClosed = cats.length > 0 && cats.every((c) => collapsedCats.has(c));
  $('#btnCollapseAll').textContent = allClosed ? 'Mở tất cả' : 'Thu gọn tất cả';
  $('#btnCollapseAll').disabled = !!q || cats.length === 0;
  $('#apps-nomatch').hidden = !(appRows.length > 0 && rows.length === 0);
  $('#apps-nomatch-text').textContent = `Danh sách chưa có app nào khớp "${q}".`;
  $('#btnFindFromFilter').textContent = `Tìm "${q}" trên winget`;
}

// Phần tìm trên winget thu gọn mặc định; mở khi cần (nút, Ctrl K, hoặc lọc không ra kết quả)
function setFind(open) {
  $('#findPane').hidden = !open;
  $('#split').classList.toggle('is-collapsed', !open);
  $('#btnFind').setAttribute('aria-expanded', String(open));
  if (open) { $('#query').focus(); $('#query').select(); }
}

function showApps(rows) {
  appRows = rows;
  const ids = new Set(rows.map(idOf));
  for (const id of selApps) if (!ids.has(id)) selApps.delete(id);
  drawApps();
  const s = $('#summary');
  if (!checked) { s.textContent = `${rows.length} app trong danh sách · đang kiểm tra máy…`; return; }
  const n = (st) => rows.filter((r) => r.status === st).length;
  const upd = n('Có bản mới');
  s.replaceChildren(el('b', null, String(rows.length)), ' app · ', el('b', null, String(n('Đã cài') + upd)), ' đã cài · ',
    el('b', upd ? 'is-new' : null, String(upd)), ' có bản mới');
  // Kết quả tìm kiếm phụ thuộc danh sách (để đánh dấu "đã có"), nên vẽ lại
  if (lastResults) showResults(lastResults);
}

const inList = (id) => appRows.some((a) => a.id.toLowerCase() === String(id).toLowerCase());
function showResults(res) {
  lastResults = res;
  for (const r of res) if (inList(r.Id)) selResults.delete(r.Id);
  render('#results', res, (r) => {
    if (!inList(r.Id)) return [appCell(r.Name, r.Id), numCell('c-end', r.Version)];
    const end = el('td', 'c-end');
    end.append(el('span', 'chip', 'Đã có'));
    return [appCell(r.Name, r.Id), end];
  }, { selSet: selResults, isLocked: (r) => inList(r.Id) });
  $('#results-empty').hidden = res.length > 0;
}

const BUTTONS = { install: ['#btnInstall', 'Cài'], update: ['#btnUpdate', 'Cập nhật'], uninstall: ['#btnUninstall', 'Gỡ'] };
function syncButtons() {
  const sel = selected(appRows, selApps);
  for (const [kind, [id, label]] of Object.entries(BUTTONS)) {
    const n = sel.filter(ELIGIBLE[kind]).length;
    $(id).disabled = busyDepth > 0 || n === 0;
    if ($(id).dataset.state !== 'loading') $(id).textContent = n ? `${label} ${n}` : label;
  }
  $('#btnRemove').disabled = busyDepth > 0 || sel.length === 0;
  $('#btnAdd').disabled = busyDepth > 0 || selected(lastResults || [], selResults).length === 0;
  for (const b of ['#btnRefresh', '#btnSearch']) $(b).disabled = busyDepth > 0;
  const c = $('#selCount');
  c.textContent = sel.length ? `${sel.length} đã chọn` : 'Chưa chọn app';
  c.classList.toggle('has-sel', sel.length > 0);
}

// Hộp thoại xác nhận trong trang (không phụ thuộc confirm() của WebView); mặc định là Huỷ
function askConfirm({ title, text, items = [], ok, danger = false }) {
  const d = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-items').replaceChildren(...items.map((t) => el('li', null, t)));
  $('#confirm-items').hidden = items.length === 0;
  const okBtn = $('#confirm-ok');
  okBtn.textContent = ok;
  okBtn.className = `btn ${danger ? 'btn--danger-solid' : 'btn--primary'}`;
  d.returnValue = 'cancel';
  d.showModal();
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
}

// Gọi backend; khoá nút trong lúc chạy; nếu thiếu module thì hỏi cài rồi thử lại
async function call(label, cmd, args, btn) {
  if (label) log(label + '…', 'step');
  busyDepth++;
  if (btn) btn.dataset.state = 'loading';
  syncButtons();
  try {
    return await invoke(cmd, args);
  } catch (e) {
    if (e === 'MODULE_MISSING') {
      const yes = await askConfirm({
        title: 'Cần module WinGet',
        text: 'Cần cài module Microsoft.WinGet.Client (của Microsoft, từ PowerShell Gallery) cho tài khoản hiện tại.',
        ok: 'Cài module',
      });
      if (yes) {
        log('Đang cài module Microsoft.WinGet.Client…', 'step');
        try {
          await invoke('install_module');
          log('Đã cài module.');
          return await invoke(cmd, args);
        } catch (e2) { log('Lỗi: ' + e2, 'error'); }
      } else log('Chưa có module Microsoft.WinGet.Client nên chưa kiểm tra được máy.', 'error');
    } else log('Lỗi: ' + e, 'error');
    if (btn) { btn.dataset.state = 'error'; setTimeout(() => { delete btn.dataset.state; syncButtons(); }, 1600); }
    return null;
  } finally {
    busyDepth--;
    if (btn?.dataset.state === 'loading') delete btn.dataset.state;
    syncButtons();
  }
}

async function refresh() {
  const rows = await call('Kiểm tra app trên máy', 'refresh', undefined, $('#btnRefresh'));
  if (rows) { checked = true; showApps(rows); }
}

async function action(kind, label, btn) {
  const rows = selected(appRows, selApps).filter(ELIGIBLE[kind]);
  if (!rows.length) return;
  if (kind === 'uninstall') {
    const yes = await askConfirm({
      title: `Gỡ ${rows.length} app khỏi máy?`,
      text: 'Các app này sẽ bị gỡ cài đặt. Không hoàn tác được; dữ liệu cá nhân của app thường vẫn còn.',
      items: rows.map((r) => `${r.name} (${r.version || r.installed_id})`),
      ok: `Gỡ ${rows.length} app`,
      danger: true,
    });
    if (!yes) return;
  }
  const interactive = $('#optInteractive').checked;
  const [doing, done] = VERB[kind];
  log(`${label} ${rows.length} app${interactive ? ' (mở bộ cài)' : ''}`, 'step');
  // Hàng đợi trong nhật ký: mỗi app một dòng, cập nhật tại chỗ (chờ → đang chạy → xong / lỗi)
  const lines = rows.map((r, i) => queueLine(`${i + 1}/${rows.length}`, r.name));
  let failed = 0;
  busyDepth++;
  btn.dataset.state = 'loading';
  try {
    // Chạy lần lượt từng app (mỗi lần một lệnh) để biết app nào xong, app nào đang tới lượt
    for (const [i, r] of rows.entries()) {
      btn.textContent = `${label} ${i + 1}/${rows.length}`;
      lines[i].set(`${doing}…`, 'run');
      // Gỡ theo Id thật trên máy (có thể là "ARP\…"); cài / cập nhật theo Id winget
      const id = kind === 'uninstall' ? r.installed_id : r.id;
      const msg = (await call(null, 'run_action', { action: kind, ids: [id], interactive }))?.[0] ?? '';
      const result = msg.split('->')[1]?.trim() || 'không chạy được';
      const ok = /^Ok\b/.test(result);
      if (!ok) failed++;
      lines[i].set(ok ? done : `lỗi: ${result}`, ok ? 'ok' : 'error');
    }
  } finally {
    busyDepth--;
    delete btn.dataset.state;
    syncButtons();
  }
  log(`Xong ${rows.length - failed}/${rows.length}${failed ? ` · ${failed} lỗi` : ''}.`, failed ? 'error' : null);
  await refresh();
}

const VERB = {
  install: ['đang cài', 'đã cài'],
  update: ['đang cập nhật', 'đã cập nhật'],
  uninstall: ['đang gỡ', 'đã gỡ'],
};

function queueLine(pos, name) {
  const time = el('span', 'log-time', new Date().toLocaleTimeString('vi-VN'));
  const state = el('span', 'log-state', 'đang chờ');
  const line = el('div', 'log-line is-wait');
  line.append(time, el('span', 'log-pos', pos), el('span', 'log-name', name), state);
  $('#log').append(line);
  $('#log').scrollTop = $('#log').scrollHeight;
  return {
    set(text, kind) {
      time.textContent = new Date().toLocaleTimeString('vi-VN');
      state.textContent = text;
      line.className = `log-line is-${kind}`;
      line.scrollIntoView({ block: 'nearest' });
    },
  };
}

document.querySelectorAll('.all').forEach((all) => (all.onchange = () => {
  all.closest('table').querySelectorAll('tbody input:not(:disabled)').forEach((b) => {
    if (b.checked !== all.checked) { b.checked = all.checked; b.onchange(); }
  });
}));

$('#btnRefresh').onclick = refresh;
$('#btnInstall').onclick = (e) => action('install', 'Cài', e.currentTarget);
$('#btnUpdate').onclick = (e) => action('update', 'Cập nhật', e.currentTarget);
$('#btnUninstall').onclick = (e) => action('uninstall', 'Gỡ', e.currentTarget);

$('#optInteractive').checked = localStorage.getItem(PREF_INTERACTIVE) === '1';
$('#optInteractive').onchange = (e) => localStorage.setItem(PREF_INTERACTIVE, e.target.checked ? '1' : '0');

$('#filter').oninput = drawApps;
$('#btnCollapseAll').onclick = () => {
  const cats = [...new Set(appRows.map(catOf))];
  const allClosed = cats.every((c) => collapsedCats.has(c));
  for (const c of cats) if (allClosed) collapsedCats.delete(c); else collapsedCats.add(c);
  saveCollapsed();
  drawApps();
};

// Bỏ khỏi danh sách: làm ngay, cho Hoàn tác 10 giây thay vì hộp thoại xác nhận
$('#btnRemove').onclick = async (e) => {
  const removed = selected(appRows, selApps).map((r) => ({ Id: r.id, Name: r.name, Category: r.category }));
  if (!removed.length) return;
  const rows = await call(null, 'remove_apps', { ids: removed.map((a) => a.Id) }, e.currentTarget);
  if (!rows) return;
  showApps(rows);
  log(`Đã bỏ khỏi danh sách (app vẫn còn trên máy): ${removed.map((a) => a.Id).join(', ')}`);
  const undo = $('#btnUndo');
  undo.hidden = false;
  undo.onclick = async () => {
    undo.hidden = true;
    const back = await call(null, 'add_apps', { apps: removed });
    if (back) { showApps(back); log('Đã hoàn tác.'); }
  };
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => (undo.hidden = true), 10000);
};

$('#searchForm').onsubmit = async (ev) => {
  ev.preventDefault();
  const q = $('#query');
  const query = q.value.trim();
  q.setAttribute('aria-invalid', String(!query));
  if (!query) return q.focus();
  const res = await call(`Tìm "${query}"`, 'search', { query }, $('#btnSearch'));
  if (res) {
    showResults(res);
    if (!res.length) $('#results-empty').textContent = `Không có app nào khớp "${query}".`;
    log(`Tìm thấy ${res.length} kết quả.`);
  }
};
$('#query').oninput = () => $('#query').removeAttribute('aria-invalid');
$('#query').onkeydown = (e) => {
  if (e.key === 'Escape' && !$('#query').value) { setFind(false); $('#btnFind').focus(); }
};

$('#btnFind').onclick = () => setFind($('#findPane').hidden);
$('#btnFindClose').onclick = () => { setFind(false); $('#btnFind').focus(); };
// Lọc danh sách không ra app nào → mở phần tìm trên winget với sẵn từ khoá đó
$('#btnFindFromFilter').onclick = () => {
  setFind(true);
  $('#query').value = $('#filter').value.trim();
  $('#searchForm').requestSubmit();
};

$('#btnAdd').onclick = async (e) => {
  const apps = selected(lastResults || [], selResults).map((r) => ({ Id: r.Id, Name: r.Name }));
  if (!apps.length) return;
  const rows = await call(null, 'add_apps', { apps }, e.currentTarget);
  if (rows) { selResults.clear(); showApps(rows); log(`Đã thêm: ${apps.map((a) => a.Id).join(', ')}`); }
};

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === 'k') { e.preventDefault(); setFind(true); }
  if (k === 'f') { e.preventDefault(); $('#filter').focus(); $('#filter').select(); }
});

(async () => {
  const rows = await call(null, 'list_apps');
  if (rows) showApps(rows);
  refresh();
})();
