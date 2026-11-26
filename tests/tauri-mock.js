// Giả lập backend Tauri cho test UI trong trình duyệt
(() => {
  const installed = {
    'git.git': { version: '2.40.0', available: '2.47.1' },
    '7zip.7zip': { version: '24.08', available: '' },
    'microsoft.visualstudiocode': { version: '1.96.2', available: '' },
  };
  let list = [
    { Id: 'Git.Git', Name: 'Git' },
    { Id: 'Microsoft.VisualStudioCode', Name: 'Visual Studio Code' },
    { Id: '7zip.7zip', Name: '7-Zip' },
    { Id: 'Google.Chrome', Name: 'Google Chrome' },
  ];
  let refreshed = false;
  const rows = () => list.map((a) => {
    const p = refreshed && installed[a.Id.toLowerCase()];
    return { name: a.Name, id: a.Id, version: p ? p.version : '', available: p ? p.available : '',
      status: !p ? 'Chưa cài' : p.available ? 'Có bản mới' : 'Đã cài' };
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__calls = [];
  window.__TAURI__ = { core: { invoke: async (cmd, args) => {
    window.__calls.push([cmd, args]);
    switch (cmd) {
      case 'list_apps': return rows();
      case 'apps_file': return 'C:\\Users\\test\\AppData\\Roaming\\com.mysetup.app\\apps.json';
      case 'refresh': await wait(400); refreshed = true; return rows();
      case 'search': await wait(300);
        if (args.query === 'zzz') return [];
        if (args.query === 'boom') throw 'Find-WinGetPackage : mạng lỗi';
        return [
          { Name: '7-Zip', Id: '7zip.7zip', Version: '24.09', Source: 'winget' },
          { Name: 'NanaZip', Id: 'M2Team.NanaZip', Version: '5.0.1263.0', Source: 'winget' },
          { Name: 'PeaZip', Id: 'Giorgiotani.Peazip', Version: '10.2.0', Source: 'winget' },
        ];
      case 'add_apps': for (const a of args.apps) if (!list.some((x) => x.Id.toLowerCase() === a.Id.toLowerCase())) list.push(a); return rows();
      case 'remove_apps': list = list.filter((a) => !args.ids.includes(a.Id)); return rows();
      case 'run_action': await wait(500);
        if (args.action === 'install') for (const id of args.ids) installed[id.toLowerCase()] = { version: '1.0', available: '' };
        if (args.action === 'update') for (const id of args.ids) if (installed[id.toLowerCase()]) installed[id.toLowerCase()].available = '';
        return args.ids.map((id) => `${id} -> Ok `);
      default: throw 'unknown ' + cmd;
    }
  } } };
})();
