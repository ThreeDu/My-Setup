const { invoke } = window.__TAURI__.core;
const $ = (s) => document.querySelector(s);
const STATUS = { 'Có bản mới': 'new', 'Đã cài': 'ok', 'Chưa cài': 'no' };
const ACTION_BUTTONS = ['#btnInstall', '#btnUpdate', '#btnRemove'];

let appRows = [];
let lastResults = null;
let checked = false; // chưa Làm mới lần nào thì chưa biết trạng thái thật
let busy = false;
let undoTimer = null;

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

function appCell(name, id) {
  const td = el('td', 'c-app');
  td.append(el('span', 'app-name', name || id), el('span', 'app-id mono', id));
  return td;
}

// Vẽ bảng bằng textContent (không dùng innerHTML) vì tên app đến từ winget
function render(sel, rows, cells, isLocked = () => false) {
  const table = $(sel);
  table.tBodies[0].replaceChildren(...rows.map((r) => {
    const tr = el('tr');
    tr._row = r;
    const box = el('input');
    box.type = 'checkbox';
    box.setAttribute('aria-label', `Chọn ${r.name ?? r.Name ?? r.id ?? r.Id}`);
    box.disabled = isLocked(r);
    tr.classList.toggle('is-locked', box.disabled);
    box.onchange = () => { tr.classList.toggle('is-sel', box.checked); syncButtons(); };
    const pick = el('td', 'c-pick');
    pick.append(box);
    tr.append(pick, ...cells(r));
    return tr;
  }));
  table.querySelector('.all').checked = false;
  table.hidden = rows.length === 0;
  document.getElementById(`${table.id}-empty`).hidden = rows.length > 0;
  syncButtons();
}

const selected = (sel) => [...document.querySelectorAll(`${sel} tbody tr`)]
  .filter((tr) => tr.querySelector('input').checked).map((tr) => tr._row);

function showApps(rows) {
  appRows = rows;
  render('#apps', rows, (r) => {
    const status = checked ? r.status : 'Đang kiểm tra';
    const chip = el('span', `chip chip--${checked ? STATUS[r.status] : 'wait'}`, status);
    const end = el('td', 'c-end');
    end.append(chip);
    return [
      appCell(r.name, r.id),
      el('td', 'c-num c-hide-sm', r.version || '—'),
      el('td', `c-num c-hide-sm${r.available ? ' is-new' : ''}`, r.available || '—'),
      end,
    ];
  });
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
  render('#results', res, (r) => {
    const end = el('td', 'c-end');
    if (inList(r.Id)) end.append(el('span', 'chip', 'Đã có'));
    else {
      const v = el('span', 'c-num', r.Version || '—');
      v.title = r.Version || '';
      end.append(v);
    }
    return [appCell(r.Name, r.Id), end];
  }, (r) => inList(r.Id));
}

function syncButtons() {
  const nApps = selected('#apps').length;
  const nRes = selected('#results').length;
  for (const b of ACTION_BUTTONS) $(b).disabled = busy || nApps === 0;
  $('#btnAdd').disabled = busy || nRes === 0;
  for (const b of ['#btnRefresh', '#btnSearch']) $(b).disabled = busy;
  const c = $('#selCount');
  c.textContent = nApps ? `${nApps} đã chọn` : 'Chưa chọn app';
  c.classList.toggle('has-sel', nApps > 0);
}

// Gọi backend; khoá nút trong lúc chạy; nếu thiếu module thì hỏi cài rồi thử lại
async function call(label, cmd, args, btn) {
  if (label) log(label + '…', 'step');
  busy = true;
  if (btn) btn.dataset.state = 'loading';
  syncButtons();
  try {
    return await invoke(cmd, args);
  } catch (e) {
    if (e === 'MODULE_MISSING') {
      if (confirm('Cần cài module Microsoft.WinGet.Client (của Microsoft, từ PowerShell Gallery) cho tài khoản hiện tại. Cài ngay?')) {
        log('Đang cài module Microsoft.WinGet.Client…', 'step');
        try {
          await invoke('install_module');
          log('Đã cài module.');
          return await invoke(cmd, args);
        } catch (e2) { log('Lỗi: ' + e2, 'error'); }
      } else log('Chưa có module Microsoft.WinGet.Client nên chưa kiểm tra được máy.', 'error');
    } else log('Lỗi: ' + e, 'error');
    if (btn) { btn.dataset.state = 'error'; setTimeout(() => delete btn.dataset.state, 1600); }
    return null;
  } finally {
    busy = false;
    if (btn?.dataset.state === 'loading') delete btn.dataset.state;
    syncButtons();
  }
}

async function refresh() {
  const rows = await call('Kiểm tra app trên máy', 'refresh', undefined, $('#btnRefresh'));
  if (rows) { checked = true; showApps(rows); }
}

async function action(kind, label, btn) {
  const ids = selected('#apps').map((r) => r.id);
  if (!ids.length) return;
  const out = await call(`${label} ${ids.join(', ')}`, 'run_action', { action: kind, ids }, btn);
  if (out) { out.forEach((l) => log(l, /LỖI|fail|error/i.test(l) ? 'error' : null)); await refresh(); }
}

document.querySelectorAll('.all').forEach((all) => (all.onchange = () => {
  all.closest('table').querySelectorAll('tbody input:not(:disabled)').forEach((b) => { b.checked = all.checked; b.onchange(); });
}));

$('#btnRefresh').onclick = refresh;
$('#btnInstall').onclick = (e) => action('install', 'Cài', e.currentTarget);
$('#btnUpdate').onclick = (e) => action('update', 'Cập nhật', e.currentTarget);

// Bỏ khỏi danh sách: làm ngay, cho Hoàn tác 10 giây thay vì hộp thoại xác nhận
$('#btnRemove').onclick = async (e) => {
  const removed = selected('#apps').map((r) => ({ Id: r.id, Name: r.name }));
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

$('#btnAdd').onclick = async (e) => {
  const apps = selected('#results').map((r) => ({ Id: r.Id, Name: r.Name }));
  if (!apps.length) return;
  const rows = await call(null, 'add_apps', { apps }, e.currentTarget);
  if (rows) { showApps(rows); log(`Đã thêm: ${apps.map((a) => a.Id).join(', ')}`); }
};

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#query').focus(); $('#query').select(); }
});

(async () => {
  const rows = await call(null, 'list_apps');
  if (rows) showApps(rows);
  log('Danh sách lưu tại: ' + (await invoke('apps_file')));
  refresh();
})();
