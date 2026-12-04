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

// Nhật ký thu gọn còn 1 dòng: luôn hiện tin mới nhất ở đầu dải
function setLast(text, kind) {
  $('#logLast').textContent = text;
  $('#logLast').className = 'log-last' + (kind ? ` is-${kind}` : '');
}
function setLog(open) {
  $('#log').hidden = !open;
  $('#btnLog').setAttribute('aria-expanded', String(open));
  if (open) $('#log').scrollTop = $('#log').scrollHeight;
}

function log(text, kind) {
  const line = el('div', 'log-line' + (kind ? ` is-${kind}` : ''));
  line.append(el('span', 'log-time', new Date().toLocaleTimeString('vi-VN')), text);
  $('#log').append(line);
  $('#log').scrollTop = $('#log').scrollHeight;
  setLast(text, kind);
}

// Ô phiên bản: cắt bằng … nếu quá dài (vd "1.3.10.2586.g81a118a22460"), rê chuột để xem đủ
function numSpan(text, cls = '') {
  const v = el('span', `c-num${cls ? ' ' + cls : ''}`, text || '—');
  v.title = text || '';
  return v;
}
function numCell(cls, text) {
  const td = el('td', cls);
  td.append(numSpan(text));
  return td;
}
// Một cột phiên bản: "2.40.0" hoặc "2.40.0 → 2.47.1" khi có bản mới
function versionCell(r) {
  const td = el('td', 'c-hide-sm c-ver');
  td.append(numSpan(r.version));
  if (r.available) td.append(el('span', 'ver-arrow', '→'), numSpan(r.available, 'is-new'));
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

// Chế độ xem ở sidebar: theo trạng thái, hoặc "cat:<danh mục>". Nhớ giữa các lần mở app.
const PREF_VIEW = 'mysetup.view';
const VIEWS = [
  ['all', 'Tất cả', () => true],
  ['new', 'Có bản mới', (r) => r.status === 'Có bản mới'],
  ['missing', 'Chưa cài', (r) => r.status === 'Chưa cài'],
  ['installed', 'Đã cài', (r) => r.status !== 'Chưa cài'],
];
let view = localStorage.getItem(PREF_VIEW) || 'all';
const viewCat = () => (view.startsWith('cat:') ? view.slice(4) : null);
const viewDef = () => VIEWS.find(([k]) => k === view) || VIEWS[0];
// Xem theo trạng thái khi chưa Làm mới lần nào thì chưa có gì để lọc
const viewWaiting = () => !viewCat() && view !== 'all' && !checked;
function setView(v) {
  view = v;
  localStorage.setItem(PREF_VIEW, v);
  $('#filter').value = ''; // chọn mục ở sidebar = thoát chế độ lọc
  drawApps();
}

// Ô lọc tìm trên toàn bộ danh sách (bỏ qua mục đang xem) để không có app nào bị giấu
function visibleApps() {
  const q = $('#filter').value.trim().toLowerCase();
  if (q) return appRows.filter((r) => [r.name, r.id, catOf(r)].some((s) => s.toLowerCase().includes(q)));
  if (viewCat()) return appRows.filter((r) => catOf(r) === viewCat());
  if (viewWaiting()) return [];
  return appRows.filter(viewDef()[2]);
}

function sideItem(key, label, count, { accent = false, dot = false } = {}) {
  const b = el('button', 'side-item' + (accent ? ' is-accent' : ''));
  b.type = 'button';
  b.append(el('span', 'side-name', label));
  if (dot) b.append(el('span', 'side-dot', null));
  b.append(el('span', 'side-count', count));
  if (!$('#filter').value.trim() && view === key) b.setAttribute('aria-current', 'true');
  b.onclick = () => setView(key);
  const li = el('li');
  li.append(b);
  return li;
}

function drawSidebar(cats) {
  $('#views').replaceChildren(...VIEWS.map(([key, label, test]) => {
    const n = key === 'all' || checked ? String(appRows.filter(test).length) : '…';
    return sideItem(key, label, n, { accent: key === 'new' && checked && n !== '0' });
  }));
  $('#cats').replaceChildren(...cats.map((c) => {
    const inCat = appRows.filter((r) => catOf(r) === c);
    // Chấm xanh: danh mục có app cần cập nhật
    return sideItem(`cat:${c}`, c, String(inCat.length), { dot: checked && inCat.some((r) => r.status === 'Có bản mới') });
  }));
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

let shownIds = new Set(); // Id các dòng đang thấy trên bảng (để báo lựa chọn nằm ở mục khác)

function drawApps() {
  const q = $('#filter').value.trim();
  const cats = [...new Set(grouped(appRows).map(catOf))];
  if (viewCat() && !cats.includes(viewCat())) view = 'all'; // danh mục đã lưu không còn nữa
  const rows = grouped(visibleApps());
  // Xem một danh mục thì không cần tiêu đề nhóm; các chế độ khác gom theo danh mục, thu gọn được
  const groups = !!q || !viewCat();
  const collapsed = q ? null : collapsedCats;
  render('#apps', rows, (r) => {
    const status = checked ? r.status : 'Đang kiểm tra';
    const chip = el('span', `chip chip--${checked ? STATUS[r.status] : 'wait'}`, status);
    const end = el('td', 'c-end');
    end.append(chip);
    return [appCell(r.name, r.id), versionCell(r), end];
  }, { selSet: selApps, groups, collapsed, onToggle: toggleCat });
  shownIds = new Set(rows.filter((r) => !(groups && collapsed?.has(catOf(r)))).map(idOf));

  const label = viewCat() || viewDef()[1];
  $('#viewTitle').textContent = q ? 'Kết quả lọc' : label;
  $('#viewCount').textContent = String(rows.length);
  drawSidebar(cats);

  const shownCats = [...new Set(rows.map(catOf))];
  const allClosed = shownCats.length > 0 && shownCats.every((c) => collapsedCats.has(c));
  $('#btnCollapseAll').hidden = !groups;
  $('#btnCollapseAll').textContent = allClosed ? 'Mở tất cả' : 'Thu gọn tất cả';
  $('#btnCollapseAll').disabled = !!q || shownCats.length === 0;

  const has = appRows.length > 0;
  $('#apps-empty').hidden = has;
  $('#apps-wait').hidden = !(has && !q && viewWaiting());
  $('#apps-none').hidden = !(has && !q && !viewWaiting() && rows.length === 0);
  $('#apps-none').textContent = view === 'new' ? 'Mọi app đều đã là bản mới nhất.' : `Không có app nào ở mục "${label}".`;
  $('#apps-nomatch').hidden = !(has && q && rows.length === 0);
  $('#apps-nomatch-text').textContent = `Danh sách chưa có app nào khớp "${q}".`;
  $('#btnFindFromFilter').textContent = `Tìm "${q}" trên winget`;
  syncButtons();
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
  // Thanh hành động chỉ hiện khi đã chọn app
  $('#selbar').hidden = sel.length === 0;
  const elsewhere = sel.filter((r) => !shownIds.has(idOf(r))).length;
  $('#selCount').textContent = `${sel.length} đã chọn` + (elsewhere ? ` · ${elsewhere} ở mục khác` : '');
  $('#btnClearSel').disabled = busyDepth > 0;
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

// label = null: làm mới im lặng (sau khi cài / gỡ), để dòng nhật ký cuối vẫn là kết quả của lượt đó
async function refresh(label = 'Kiểm tra app trên máy') {
  const rows = await call(label, 'refresh', undefined, $('#btnRefresh'));
  if (rows) {
    checked = true;
    showApps(rows);
    // Dòng xem trước không được kẹt ở "Kiểm tra…" (trông như vẫn đang chạy); không thêm dòng log mới
    if (label) setLast(`Đã kiểm tra lúc ${new Date().toLocaleTimeString('vi-VN')}`);
  }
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
  // "Mở bộ cài" chỉ dành cho cài mới; cập nhật và gỡ luôn chạy im lặng
  const interactive = kind === 'install' && $('#optInteractive').checked;
  const [doing, done] = VERB[kind];
  setLog(true); // mở nhật ký để theo dõi hàng đợi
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
  await refresh(null);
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
      setLast(`${pos} ${name} — ${text}`, kind);
    },
  };
}

document.querySelectorAll('.all').forEach((all) => (all.onchange = () => {
  all.closest('table').querySelectorAll('tbody input:not(:disabled)').forEach((b) => {
    if (b.checked !== all.checked) { b.checked = all.checked; b.onchange(); }
  });
}));

$('#btnRefresh').onclick = () => refresh();
$('#btnInstall').onclick = (e) => action('install', 'Cài', e.currentTarget);
$('#btnUpdate').onclick = (e) => action('update', 'Cập nhật', e.currentTarget);
$('#btnUninstall').onclick = (e) => action('uninstall', 'Gỡ', e.currentTarget);

$('#optInteractive').checked = localStorage.getItem(PREF_INTERACTIVE) === '1';
$('#optInteractive').onchange = (e) => localStorage.setItem(PREF_INTERACTIVE, e.target.checked ? '1' : '0');

$('#filter').oninput = drawApps;
$('#btnClearSel').onclick = () => { selApps.clear(); drawApps(); };
$('#btnLog').onclick = () => setLog($('#log').hidden);
$('#btnCollapseAll').onclick = () => {
  const cats = [...new Set(visibleApps().map(catOf))];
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
