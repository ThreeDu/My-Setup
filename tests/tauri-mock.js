// Backend Tauri giả lập cho UI test — phản chiếu các command trong src-tauri/src/main.rs.
// Không bao giờ gọi winget thật: gỡ / cài ở đây chỉ sửa dữ liệu trong bộ nhớ.
(() => {
  // installedId khác Id winget = app cài ngoài winget (Id dạng ARP\...)
  const installed = {
    'git.git': { version: '2.40.0', available: '2.47.1', installedId: 'Git.Git' },
    '7zip.7zip': { version: '24.08', available: '', installedId: '7zip.7zip' },
    'google.chrome': { version: '131.0', available: '', installedId: 'ARP\\Machine\\X86\\Google Chrome' },
  };
  let list = [
    { Id: 'Google.Chrome', Name: 'Google Chrome', Category: 'Trình duyệt' },
    { Id: 'Mozilla.Firefox', Name: 'Mozilla Firefox', Category: 'Trình duyệt' },
    { Id: 'OpenAI.ChatGPT', Name: 'ChatGPT', Category: 'AI' },
    { Id: 'Git.Git', Name: 'Git', Category: 'Lập trình' },
    { Id: '7zip.7zip', Name: '7-Zip', Category: 'Tiện ích' },
  ];
  let refreshed = false;
  const rows = () => list.map((a) => {
    const p = refreshed && installed[a.Id.toLowerCase()];
    return {
      name: a.Name, id: a.Id, category: a.Category || '',
      installed_id: p ? p.installedId : '',
      version: p ? p.version : '', available: p ? p.available : '',
      status: !p ? 'Chưa cài' : p.available ? 'Có bản mới' : 'Đã cài',
    };
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__calls = [];
  window.__failIds = []; // test đặt Id vào đây để giả lập cài / cập nhật / gỡ bị lỗi
  // __hold = true: mỗi run_action đứng chờ tới khi test gọi __release(), để test bắt được
  // trạng thái giữa chừng mà không phải chạy đua với thời gian (CI chậm hơn máy dev)
  window.__hold = false;
  window.__gates = [];
  window.__release = () => { const g = window.__gates.shift(); if (g) g(); return !!g; };
  window.__TAURI__ = { core: { invoke: async (cmd, args) => {
    window.__calls.push([cmd, args]);
    switch (cmd) {
      case 'list_apps': return rows();
      case 'refresh': await wait(300); refreshed = true; return rows();
      case 'search': await wait(200);
        if (args.query === 'zzz') return [];
        if (args.query === 'boom') throw 'Find-WinGetPackage : mạng lỗi';
        return [
          { Name: '7-Zip', Id: '7zip.7zip', Version: '24.09', Source: 'winget' },
          { Name: 'NanaZip', Id: 'M2Team.NanaZip', Version: '5.0.1263.0', Source: 'winget' },
          { Name: 'PeaZip', Id: 'Giorgiotani.Peazip', Version: '10.2.0', Source: 'winget' },
        ];
      case 'add_apps': for (const a of args.apps) if (!list.some((x) => x.Id.toLowerCase() === a.Id.toLowerCase())) list.push(a); return rows();
      case 'remove_apps': list = list.filter((a) => !args.ids.includes(a.Id)); return rows();
      case 'run_action':
        if (window.__hold) await new Promise((r) => window.__gates.push(r)); else await wait(300);
        if (args.ids.some((id) => window.__failIds.includes(id))) return args.ids.map((id) => `${id} -> InstallError 0x8A15000F`);
        for (const id of args.ids) {
          if (args.action === 'install') installed[id.toLowerCase()] = { version: '1.0', available: '', installedId: id };
          if (args.action === 'update' && installed[id.toLowerCase()]) installed[id.toLowerCase()].available = '';
          if (args.action === 'uninstall') for (const k of Object.keys(installed)) if (installed[k].installedId === id) delete installed[k];
        }
        return args.ids.map((id) => `${id} -> Ok `);
      default: throw 'unknown ' + cmd;
    }
  } } };
})();
