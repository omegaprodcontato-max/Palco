const { app, BrowserWindow, protocol, net, screen, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const WWW = path.join(__dirname, '..', 'www');
const MIME = { '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.json':'application/json',
  '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml', '.png':'image/png', '.wasm':'application/wasm',
  '.bcmap':'application/octet-stream', '.pfb':'application/octet-stream', '.ttf':'font/ttf', '.icc':'application/octet-stream' };

protocol.registerSchemesAsPrivileged([{ scheme: 'palco', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

let main = null, aud = null, pendingFile = null;

function register() {
  protocol.handle('palco', async (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(WWW, rel));
    if (!file.startsWith(WWW + path.sep)) return new Response('forbidden', { status: 403 });
    try {
      const r = await net.fetch(pathToFileURL(file).toString());
      const h = new Headers(r.headers);
      h.set('content-type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
      return new Response(r.body, { status: r.status, headers: h });
    } catch { return new Response('not found', { status: 404 }); }
  });
}

function sendFile(p) {
  if (!(main && !main.isDestroyed())) { pendingFile = p; return; }
  try { main.webContents.send('openFile', { name: path.basename(p), data: fs.readFileSync(p) }); } catch (e) { console.error(e); }
}

function createMain() {
  main = new BrowserWindow({ width: 1280, height: 860, backgroundColor: '#111', title: 'Palco',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  main.setMenuBarVisibility(false);
  main.loadURL('palco://app/index.html');
  main.on('closed', () => { main = null; if (aud && !aud.isDestroyed()) aud.close(); });
  main.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } }));
  main.webContents.on('did-finish-load', () => { if (pendingFile) { sendFile(pendingFile); pendingFile = null; } });
}

function displayList() {
  const primary = screen.getPrimaryDisplay().id;
  const mainDisp = main && !main.isDestroyed() ? screen.getDisplayMatching(main.getBounds()).id : primary;
  return screen.getAllDisplays().map((d, i) => ({
    id: String(d.id), label: d.label || ('Tela ' + (i + 1)),
    bounds: { width: d.bounds.width, height: d.bounds.height }, primary: d.id === primary, isCurrent: d.id === mainDisp,
  }));
}

ipcMain.handle('displays', () => displayList());
ipcMain.handle('openAudience', (_e, o) => {
  o = o || {};
  const all = screen.getAllDisplays();
  const d = all.find((x) => String(x.id) === String(o.displayId)) || all.find((x) => x.id !== screen.getDisplayMatching(main.getBounds()).id) || all[0];
  if (aud && !aud.isDestroyed()) aud.close();
  const full = o.fullscreen !== false && all.length > 1;
  aud = new BrowserWindow({
    x: d.bounds.x + (full ? 0 : 60), y: d.bounds.y + (full ? 0 : 60),
    width: full ? d.bounds.width : 1280, height: full ? d.bounds.height : 720,
    backgroundColor: '#000', title: 'Palco — Apresentação', autoHideMenuBar: true, frame: !full, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  aud.setMenuBarVisibility(false);
  aud.loadURL(o.url);
  aud.once('ready-to-show', () => { aud.show(); if (full) aud.setFullScreen(true); });
  aud.on('closed', () => { aud = null; });
  return true;
});
ipcMain.handle('closeAudience', () => { if (aud && !aud.isDestroyed()) aud.close(); return true; });
ipcMain.handle('identify', async () => {
  const wins = screen.getAllDisplays().map((d, i) => {
    const w = new BrowserWindow({ x: d.bounds.x + 40, y: d.bounds.y + 40, width: 260, height: 260, frame: false, transparent: true, focusable: false, alwaysOnTop: true, skipTaskbar: true, webPreferences: { sandbox: true } });
    w.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;display:grid;place-items:center;height:100vh;background:rgba(20,20,20,.88);color:#fff;font:700 150px system-ui;border-radius:24px">' + (i + 1) + '</body>'));
    return w;
  });
  setTimeout(() => wins.forEach((w) => !w.isDestroyed() && w.close()), 2500);
  return true;
});

const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
  app.on('second-instance', (_e, argv) => { if (main) { if (main.isMinimized()) main.restore(); main.focus(); } const f = argv.find((a) => /\.(pdf|pptx)$/i.test(a)); if (f) sendFile(f); });
  app.on('open-file', (e, p) => { e.preventDefault(); sendFile(p); });
  app.whenReady().then(() => {
    register(); createMain();
    const notify = () => { if (main && !main.isDestroyed()) main.webContents.send('displaysChanged'); };
    screen.on('display-added', notify); screen.on('display-removed', notify); screen.on('display-metrics-changed', notify);
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createMain(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
