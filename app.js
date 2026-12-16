/* Palco — apresentador de slides com tela de público separada.
   Um único arquivo para os dois modos: ?view=audience (TV/monitor) e o console do apresentador. */
(() => {
'use strict';

/* ================================================================
   Utilitários
================================================================ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const params = new URLSearchParams(location.search);
const IS_AUD = params.get('view') === 'audience';
/* Plataforma: Electron (Windows/Mac/Linux), Capacitor (iOS/Android) ou navegador comum. */
const ELECTRON = window.palcoNative || null;
const CAPN = (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ? window.Capacitor : null;
const NativeDisplay = CAPN && CAPN.registerPlugin ? CAPN.registerPlugin('PalcoDisplay') : null;
const IS_NATIVE_APP = !!(ELECTRON || CAPN);
function b64FromBuf(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
function bufFromB64(b) { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; }
const toWire = (m) => JSON.stringify(m, (k, v) => (v instanceof ArrayBuffer ? { __ab: b64FromBuf(v) } : v));
const fromWire = (j) => JSON.parse(j, (k, v) => (v && typeof v === 'object' && v.__ab ? bufFromB64(v.__ab) : v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => Math.random().toString(36).slice(2, 10);
const mk = (tag, cls, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.append(e); return e; };
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* cheio ou bloqueado */ } },
};
const libs = {};
const lib = (src) => libs[src] || (libs[src] = new Promise((ok, err) => {
  const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => err(new Error('Não foi possível carregar ' + src)); document.head.append(s);
}));
let toastT;
function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms); }
const fmt = (s) => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(ss).padStart(2, '0'); };
/* Servidor de pareamento do PeerJS. Padrão: nuvem pública gratuita; dá para apontar para um próprio via localStorage 'palco-peer' = {host,port,path,secure}. */
const PEER_OPTS = () => Object.assign({ debug: 0 }, store.get('palco-peer', {}));
const ROOM_ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newRoom = () => Array.from({ length: 5 }, () => ROOM_ALPHA[Math.floor(Math.random() * ROOM_ALPHA.length)]).join('');

/* ================================================================
   Traço e caixa de slide (compartilhados por palco, preview e TV)
   Coordenadas dos traços: x e y normalizados pela LARGURA do slide.
================================================================ */
const TEMP_HOLD = 2500, TEMP_FADE = 1000; // rabisco temporário: fica 2,5 s e some em 1 s
function drawStroke(ctx, s, k, a = 1) {
  const p = s.pts; if (!p || !p.length) return;
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = s.color; ctx.fillStyle = s.color; ctx.lineWidth = Math.max(1, s.w * k);
  ctx.globalAlpha = a * (s.tool === 'hl' ? 0.38 : 1);
  if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0][0] * k, p[0][1] * k, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); }
  else {
    ctx.beginPath(); ctx.moveTo(p[0][0] * k, p[0][1] * k);
    for (let i = 1; i < p.length - 1; i++) { const mx = (p[i][0] + p[i + 1][0]) / 2 * k, my = (p[i][1] + p[i + 1][1]) / 2 * k; ctx.quadraticCurveTo(p[i][0] * k, p[i][1] * k, mx, my); }
    const l = p[p.length - 1]; ctx.lineTo(l[0] * k, l[1] * k); ctx.stroke();
  }
  ctx.restore();
}

class SlideBox {
  constructor(root) {
    this.root = root; root.classList.add('sbox');
    this.frame = mk('div', 'frame', root);
    this.img = mk('img', 'slide', this.frame); this.img.alt = ''; this.img.draggable = false;
    this.ink = mk('canvas', 'ink', this.frame); this.ctx = this.ink.getContext('2d');
    this.dot = mk('div', 'laser', this.frame);
    this.ar = 16 / 9; this.k = 1; this.dpr = 1; this.strokes = []; this.live = new Map(); this.temps = []; this._raf = 0;
    new ResizeObserver(() => this.layout()).observe(root);
  }
  setSlide(url, w, h) { this.ar = w / h; this.img.src = url; this.layout(); }
  layout() {
    const W = this.root.clientWidth, H = this.root.clientHeight; if (!W || !H) return;
    let w = W, h = W / this.ar; if (h > H) { h = H; w = H * this.ar; }
    w = Math.floor(w); h = Math.floor(h);
    this.frame.style.width = w + 'px'; this.frame.style.height = h + 'px';
    this.dpr = Math.min(window.devicePixelRatio || 1, 2); this.k = w;
    this.ink.width = Math.round(w * this.dpr); this.ink.height = Math.round(h * this.dpr);
    this.draw();
  }
  schedule() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); }); }
  draw() {
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.ink.width, this.ink.height);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const s of this.strokes) drawStroke(c, s, this.k);
    for (const s of this.live.values()) drawStroke(c, s, this.k);
    if (this.temps.length) {
      const now = performance.now(); this.temps = this.temps.filter((s) => now - s.end < TEMP_HOLD + TEMP_FADE);
      for (const s of this.temps) drawStroke(c, s, this.k, Math.min(1, 1 - (now - s.end - TEMP_HOLD) / TEMP_FADE));
      if (this.temps.length) this.schedule();
    }
  }
  laser(x, y, on) {
    this.dot.style.display = on ? 'block' : 'none';
    if (on) { this.dot.style.left = (x * 100) + '%'; this.dot.style.top = (y * this.ar * 100) + '%'; }
  }
  point(e) { const r = this.frame.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.width]; }
}

/* O que o público vê. Recebe as mesmas mensagens no preview do iPad e na TV. */
class Viewer {
  constructor(root) {
    this.box = new SlideBox(root); this.i = -1; this.url = null;
    this.black = mk('div', 'blackout', root);
  }
  handle(m) {
    const b = this.box;
    switch (m.t) {
      case 'slide': {
        const blob = m.img instanceof Blob ? m.img : new Blob([m.img], { type: 'image/jpeg' });
        const url = URL.createObjectURL(blob); const old = this.url; this.url = url; this.i = m.i;
        b.live.clear(); b.temps = []; b.strokes = m.strokes || []; b.setSlide(url, m.w, m.h);
        if (old) setTimeout(() => URL.revokeObjectURL(old), 1500);
        break;
      }
      case 'strokes': if (m.i === this.i) { b.live.clear(); b.strokes = m.strokes || []; b.schedule(); } break;
      case 'live': {
        if (m.i !== this.i) break;
        let s = b.live.get(m.id);
        if (!s) { if (!m.color) break; s = { tool: m.tool, color: m.color, w: m.w, pts: [], temp: !!m.temp }; b.live.set(m.id, s); }
        for (const p of m.pts) s.pts.push(p); b.schedule(); break;
      }
      case 'tempend': { const s = b.live.get(m.id); if (s && m.i === this.i) { b.live.delete(m.id); s.end = performance.now(); b.temps.push(s); b.schedule(); } break; }
      case 'laser': b.laser(m.x, m.y, m.on); break;
      case 'black': b.root.classList.toggle('black', !!m.on); break;
      default: break;
    }
  }
}

/* ================================================================
   MODO TV / MONITOR
================================================================ */
function startAudience() {
  document.title = 'Palco — Tela do público';
  const aud = $('#audience'); aud.hidden = false;
  const viewer = new Viewer($('#audRoot'));
  const room = (params.get('room') || '').toUpperCase(); const via = params.get('via') || 'remote';
  const msg = $('#audMsg');
  const myId = uid(); let bcRef = null, connRef = null, nativeOut = null, cmdN = 0;
  const out = (m) => { m.cid = myId + ':' + (++cmdN); try { if (bcRef) bcRef.postMessage(m); } catch (e) { /* ok */ } try { if (connRef && connRef.open) connRef.send(m); } catch (e) { /* ok */ } if (nativeOut) nativeOut(m); };
  window.addEventListener('keydown', (e) => {
    if (e.target.matches && e.target.matches('input')) return;
    if (e.key === 'Escape') { if (ELECTRON && ELECTRON.closeAudience) ELECTRON.closeAudience(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'f' || e.key === 'F') { aud.click(); e.preventDefault(); return; }
    e.preventDefault(); out({ t: 'cmd', e: { key: e.key, shiftKey: e.shiftKey } });
  });
  let lastN = 0;
  const onMsg = (m) => { if (!m || !m.t) return; if (m.n) { if (m.n <= lastN) return; lastN = m.n; } viewer.handle(m); if (m.t === 'slide') aud.classList.add('live'); };

  aud.addEventListener('click', () => {
    const el = document.documentElement; const rq = el.requestFullscreen || el.webkitRequestFullscreen;
    if (rq && !document.fullscreenElement && !document.webkitFullscreenElement) { try { const p = rq.call(el); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignora */ } }
  });
  let idle; const hideCursor = () => { aud.style.cursor = 'default'; clearTimeout(idle); idle = setTimeout(() => { aud.style.cursor = 'none'; }, 2000); };
  aud.addEventListener('mousemove', hideCursor);

  if (via === 'native') {
    const post = (m) => { const j = toWire(m); try { if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.palco) window.webkit.messageHandlers.palco.postMessage(j); else if (window.PalcoBridge) window.PalcoBridge.post(j); } catch (e) { /* ok */ } };
    nativeOut = post; window.__palcoRecv = (j) => { try { onMsg(fromWire(j)); } catch (e) { console.error(e); } };
    msg.textContent = 'Aguardando o apresentador…'; post({ t: 'hello', id: myId, via: 'native' }); setInterval(() => post({ t: 'ping', id: myId }), 4000);
    return;
  }
  if (!room) {
    msg.textContent = 'Digite o código mostrado no iPad.'; $('#audForm').hidden = false; $('#audCode').focus();
    $('#audForm').addEventListener('submit', (e) => { e.preventDefault(); const c = $('#audCode').value.trim().toUpperCase(); if (c) location.search = '?view=audience&room=' + encodeURIComponent(c); });
    return;
  }
  msg.textContent = 'Aguardando o apresentador… (sala ' + room + ')';

  if (via === 'local' || via === 'auto') {
    const bc = new BroadcastChannel('palco-' + room); bcRef = bc;
    bc.onmessage = (e) => onMsg(e.data);
    const hello = () => bc.postMessage({ t: 'hello', id: myId, via: 'local' });
    hello(); setInterval(() => bc.postMessage({ t: 'ping', id: myId }), 4000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) hello(); });
    if (via === 'local') return;
  }

  // remoto (outro aparelho) via PeerJS
  let peer = null, conn = null, pingT = null;
  let retrying = false;
  const retry = () => { clearInterval(pingT); if (retrying) return; retrying = true; setTimeout(() => { retrying = false; connect(); }, 3000); };
  async function connect() {
    try { if (peer) peer.destroy(); } catch (e) { /* ok */ }
    try { await lib('vendor/peerjs.min.js'); } catch (e) { msg.textContent = 'Sem acesso ao serviço de conexão. Verifique a internet.'; return retry(); }
    peer = new window.Peer(PEER_OPTS());
    peer.on('open', () => {
      msg.textContent = 'Procurando o apresentador… (sala ' + room + ')';
      conn = peer.connect('palco-' + room, { reliable: true });
      conn.on('open', () => {
        connRef = conn;
        msg.textContent = 'Conectado. Aguardando o primeiro slide…';
        conn.send({ t: 'hello', id: myId, via: 'remote' });
        clearInterval(pingT); pingT = setInterval(() => { try { conn.send({ t: 'ping', id: myId }); } catch (e) { /* cai no close */ } }, 4000);
      });
      conn.on('data', onMsg); conn.on('close', retry); conn.on('error', retry);
    });
    peer.on('error', (e) => { msg.textContent = e.type === 'peer-unavailable' ? 'Apresentador não encontrado. Tentando de novo… (sala ' + room + ')' : 'Reconectando…'; retry(); });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { /* ok */ } });
  }
  connect();
}

/* ================================================================
   MODO APRESENTADOR
================================================================ */
const S = {
  doc: null, idx: 0, gen: 0,
  ann: {}, hist: {}, redo: {}, notes: {}, notesDef: {},
  tool: 'pen', color: '#ef4444', width: 0.0045,
  black: false, freeze: false, showAnn: true, penSeen: false,
  finger: store.get('palco-finger', 'auto'),
  aud: null, pushTok: 0, key: '',
  timer: { run: false, t0: 0, acc: 0 },
};
const COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#38bdf8', '#ffffff', '#111111'];
let stageBox, viewer, cache = new Map(), thumbs = [];

/* ---------- carregamento de documentos ---------- */
const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isPptx = (f) => /\.pptx$/i.test(f.name) || f.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
function showLoad(msg, err) { const m = $('#loadMsg'); m.hidden = !msg; m.textContent = msg || ''; m.style.color = err ? 'var(--bad)' : 'var(--warn)'; }

async function openPdf(file) {
  const L = await import('./vendor/pdf.min.mjs'); L.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.mjs';
  const pdf = await L.getDocument({ data: new Uint8Array(await file.arrayBuffer()), standardFontDataUrl: 'vendor/standard_fonts/', cMapUrl: 'vendor/cmaps/', cMapPacked: true, wasmUrl: 'vendor/wasm/', iccUrl: 'vendor/iccs/' }).promise;
  return {
    name: file.name, key: `${file.name}|${file.size}|${pdf.numPages}`, count: pdf.numPages,
    async render(i) {
      const page = await pdf.getPage(i + 1); const v1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(2000 / v1.width, 2200 / v1.height) });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport: vp }).promise; return c;
    },
    async notes() { return ''; },
  };
}
async function openPptx(file) {
  await lib('vendor/jszip.min.js');
  const d = await window.PptxDoc.open(file, window.JSZip);
  return { name: file.name, key: `${file.name}|${file.size}|${d.count}`, count: d.count, render: (i) => d.render(i, 2000), notes: (i) => d.notes(i), pptx: true };
}
async function openImages(files) {
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return {
    name: files.length === 1 ? files[0].name : `${files.length} imagens`, key: files.map((f) => f.name + f.size).join('|').slice(0, 200), count: files.length,
    async render(i) {
      const bmp = await createImageBitmap(files[i]); const s = Math.min(1, 2400 / bmp.width, 2200 / bmp.height);
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); return c;
    },
    async notes() { return ''; },
  };
}
async function handleFiles(list) {
  const files = Array.from(list || []); if (!files.length) return;
  const pdf = files.find(isPdf), pp = files.find(isPptx), imgs = files.filter((f) => f.type.startsWith('image/'));
  showLoad('Carregando…');
  try {
    let doc;
    if (pdf) doc = await openPdf(pdf); else if (pp) doc = await openPptx(pp); else if (imgs.length) doc = await openImages(imgs);
    else throw new Error('Formato não suportado. Use PDF, PPTX ou imagens (no Keynote: Arquivo ▸ Exportar para ▸ PDF).');
    if (!doc.count) throw new Error('O arquivo não tem slides.');
    showLoad('');
    await startDoc(doc);
    if (doc.pptx) toast('PPTX: fidelidade aproximada. Para o visual exato, exporte como PDF.', 5000);
  } catch (e) { console.error(e); showLoad('Erro ao abrir: ' + (e.message || e), true); }
}

/* ---------- cache de slides renderizados ---------- */
function ensure(i) { if (!cache.has(i)) { const p = renderSlide(i); cache.set(i, p); p.catch(() => { if (cache.get(i) === p) cache.delete(i); }); } return cache.get(i); }
async function renderSlide(i) {
  const gen = S.gen; const c = await S.doc.render(i);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  const t = document.createElement('canvas'); t.width = 240; t.height = Math.max(1, Math.round(240 * c.height / c.width));
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  const thumb = t.toDataURL('image/jpeg', 0.7);
  const sl = { blob, url: URL.createObjectURL(blob), w: c.width, h: c.height, thumb, buf: null, async buffer() { if (!this.buf) this.buf = await blob.arrayBuffer(); return this.buf; } };
  if (gen === S.gen && thumbs[i]) thumbs[i].querySelector('img').src = thumb;
  return sl;
}
async function prerender(gen) {
  for (let i = 0; i < S.doc.count && gen === S.gen; i++) { try { await ensure(i); } catch (e) { console.warn('render', i, e); } await sleep(10); }
}

/* ---------- persistência ---------- */
let saveT;
function persistNow() {
  clearTimeout(saveT); saveT = 0;
  if (!S.key) return;
  const ann = {}; for (const k in S.ann) if (S.ann[k].length) ann[k] = S.ann[k].map((s) => ({ ...s, pts: s.pts.map((p) => [+p[0].toFixed(4), +p[1].toFixed(4)]) }));
  store.set('palco:' + S.key, { ann, notes: S.notes });
}
function persist() { clearTimeout(saveT); saveT = setTimeout(persistNow, 600); }
window.addEventListener('pagehide', () => { if (saveT) persistNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && saveT) persistNow(); });

/* ---------- rede (BroadcastChannel + PeerJS) ---------- */
const Net = {
  room: store.get('palco-room', null) || newRoom(), bc: null, peer: null, conns: new Set(), displays: new Map(), peerState: 'off',
  init() {
    store.set('palco-room', this.room);
    if (this.bc) this.bc.close();
    this.bc = new BroadcastChannel('palco-' + this.room);
    this.bc.onmessage = (e) => this.onMsg(e.data, null);
    if (NativeDisplay && !this._nl) {
      this._nl = true;
      NativeDisplay.addListener('display', (e) => { try { this.onMsg(fromWire(e.json), null); } catch (x) { console.error(x); } });
      NativeDisplay.addListener('displaysChanged', (e) => { if (!e.count) this.native = false; if (!$('#settings').hidden) refreshScreens(); });
    }
    if (ELECTRON && ELECTRON.onDisplaysChanged && !this._el) { this._el = true; ELECTRON.onDisplaysChanged(() => { if (!$('#settings').hidden) refreshScreens(); }); }
  },
  n: 0,
  stamp(m) { m.n = performance.timeOrigin + performance.now() + (++this.n) / 1000; return m; },
  native: false,
  nativeSend(m) { if (this.native && NativeDisplay) { try { NativeDisplay.send({ json: toWire(m) }).catch(() => {}); } catch (e) { /* ok */ } } },
  local(m) { try { this.bc.postMessage(m); } catch (e) { /* ok */ } this.nativeSend(m); },
  send(m) { this.stamp(m); this.local(m); for (const c of this.conns) if (c.open) { try { c.send(m); } catch (e) { /* ok */ } } },
  onMsg(m, conn) {
    if (!m || !m.t) return;
    if (m.t === 'cmd') { if (m.cid && seenCmd.has(m.cid)) return; if (m.cid) { seenCmd.add(m.cid); if (seenCmd.size > 200) seenCmd.clear(); } onKey({ key: m.e.key, shiftKey: !!m.e.shiftKey, ctrlKey: false, metaKey: false, altKey: false }); return; }
    if (m.t === 'hello' || m.t === 'ping') {
      const known = this.displays.has(m.id);
      this.displays.set(m.id, { seen: Date.now(), via: m.via || 'remote' });
      if (m.t === 'hello' || !known) sendFull(conn);
      updateTv();
    }
  },
  async startPeer(explicit) {
    if (this.peer) return;
    if (!explicit && IS_NATIVE_APP) return; // app instalado não precisa do serviço de pareamento, a menos que o usuário peça
    this.peerState = 'loading'; updatePeerUi();
    try { await lib('vendor/peerjs.min.js'); } catch (e) { this.peerState = 'error'; updatePeerUi('Não foi possível carregar a biblioteca de conexão.'); return; }
    const make = () => {
      const p = new window.Peer('palco-' + this.room, PEER_OPTS()); this.peer = p;
      p.on('open', () => { this.peerState = 'on'; updatePeerUi(); });
      p.on('connection', (c) => {
        c.on('open', () => { this.conns.add(c); sendFull(c); });
        c.on('data', (m) => this.onMsg(m, c));
        c.on('close', () => { this.conns.delete(c); }); c.on('error', () => { this.conns.delete(c); });
      });
      p.on('error', (e) => {
        if (e.type === 'unavailable-id') { try { p.destroy(); } catch (x) { /* ok */ } this.room = newRoom(); this.init(); renderTvDlg(); make(); return; }
        this.peerState = 'error'; try { p.destroy(); } catch (x) { /* ok */ } if (this.peer === p) this.peer = null;
        updatePeerUi('Falha na conexão (' + (e.type || e.message) + '). Verifique a internet e toque em Ativar conexão.');
      });
      p.on('disconnected', () => { try { p.reconnect(); } catch (e) { /* ok */ } });
    };
    make();
  },
};
function liveDisplays() { const now = Date.now(); for (const [k, v] of Net.displays) if (now - v.seen > 12000) Net.displays.delete(k); return Net.displays.size; }

function visibleStrokes(i) { return S.showAnn ? (S.ann[i] || []) : []; }
function emit(m) { if (S.freeze && m.t !== 'black') return; viewer.handle(m); Net.send(m); }
async function pushSlide() {
  if (S.freeze || !S.doc) return;
  const tok = ++S.pushTok, i = S.idx; let sl; try { sl = await ensure(i); } catch (e) { return; } if (tok !== S.pushTok) return;
  S.aud = { i, sl };
  const strokes = visibleStrokes(i);
  viewer.handle({ t: 'slide', i, img: sl.blob, w: sl.w, h: sl.h, strokes });
  const buf = await sl.buffer(); if (tok !== S.pushTok) return;
  Net.send({ t: 'slide', i, img: buf, w: sl.w, h: sl.h, strokes });
}
async function sendFull(conn) {
  if (!S.aud) { const m = Net.stamp({ t: 'black', on: S.black }); if (conn) { try { conn.send(m); } catch (e) { /* ok */ } } else Net.local(m); return; }
  const { i, sl } = S.aud; const buf = await sl.buffer();
  const msgs = [Net.stamp({ t: 'slide', i, img: buf, w: sl.w, h: sl.h, strokes: visibleStrokes(i) }), Net.stamp({ t: 'black', on: S.black })];
  for (const m of msgs) { if (conn) { try { conn.send(m); } catch (e) { /* ok */ } } else Net.local(m); }
}

/* ---------- iniciar documento ---------- */
async function startDoc(doc) {
  persistNow(); // grava o documento anterior antes de trocar
  S.gen++; cache.forEach((p) => p.then((s) => URL.revokeObjectURL(s.url)).catch(() => {})); cache = new Map();
  Object.assign(S, { doc, idx: 0, ann: {}, hist: {}, redo: {}, notes: {}, notesDef: {}, aud: null, freeze: false, black: false, key: doc.key });
  const saved = store.get('palco:' + doc.key, null); if (saved) { S.ann = saved.ann || {}; S.notes = saved.notes || {}; }
  $('#docName').textContent = doc.name; $('#welcome').hidden = true; $('#console').hidden = false;
  $('#btnFreeze').classList.remove('on'); $('#btnBlack').classList.remove('on'); viewer.box.root.classList.remove('black', 'frozen');
  const strip = $('#strip'); strip.innerHTML = ''; thumbs = [];
  for (let i = 0; i < doc.count; i++) {
    const b = mk('button', 'th', strip); mk('img', '', b).alt = ''; mk('b', '', b).textContent = i + 1; b.onclick = () => go(i); thumbs.push(b);
  }
  S.timer = { run: false, t0: 0, acc: 0 }; updateTimer();
  await go(0, true); prerender(S.gen); maybeAutoOpen();
  Net.send({ t: 'black', on: false });
}

/* ---------- navegação ---------- */
async function go(n, force) {
  if (!S.doc) return; n = clamp(n, 0, S.doc.count - 1); if (n === S.idx && !force) return;
  if (S.cancelDraw) S.cancelDraw();
  S.idx = n; const i = n;
  stageBox.laser(0, 0, false);
  if (!S.ann[i]) S.ann[i] = [];
  stageBox.strokes = S.ann[i]; stageBox.live.clear(); stageBox.temps = [];
  updateNav();
  let sl; try { sl = await ensure(i); } catch (e) { console.error(e); toast('Não foi possível renderizar o slide ' + (i + 1) + '.', 5000); return; }
  if (S.idx !== i) return;
  stageBox.setSlide(sl.url, sl.w, sl.h);
  pushSlide();
  if (i + 1 < S.doc.count) ensure(i + 1).then((nx) => { if (S.idx === i) $('#nextImg').src = nx.url; }).catch(() => {}); else $('#nextImg').removeAttribute('src');
  if (i > 0) ensure(i - 1).catch(() => {});
  if (S.notesDef[i] === undefined) { S.notesDef[i] = ''; Promise.resolve(S.doc.notes(i)).then((t) => { S.notesDef[i] = t || ''; if (S.idx === i) loadNotes(); }).catch(() => {}); }
  loadNotes();
}
function loadNotes() { const t = S.notes[S.idx] !== undefined ? S.notes[S.idx] : (S.notesDef[S.idx] || ''); const n = $('#notes'); if (document.activeElement !== n) n.value = t; }
function updateNav() {
  const c = S.doc.count; $('#counter').textContent = `${S.idx + 1} / ${c}`; $('#cbCount').textContent = `${S.idx + 1}/${c}`;
  $('#btnPrev').disabled = S.idx === 0; $('#btnNext').disabled = S.idx === c - 1;
  thumbs.forEach((b, i) => { b.classList.toggle('on', i === S.idx); b.classList.toggle('ann', !!(S.ann[i] && S.ann[i].length)); });
  const cur = thumbs[S.idx]; const strip = $('#strip');
  if (cur) strip.scrollTo({ left: cur.offsetLeft - strip.clientWidth / 2 + cur.clientWidth / 2, behavior: 'smooth' });
  $('#btnUndo').disabled = !(S.hist[S.idx] && S.hist[S.idx].length); $('#btnRedo').disabled = !(S.redo[S.idx] && S.redo[S.idx].length);
  updateTv();
}

/* ---------- anotações ---------- */
function snapshot() { const i = S.idx; (S.hist[i] = S.hist[i] || []).push((S.ann[i] || []).slice()); if (S.hist[i].length > 60) S.hist[i].shift(); S.redo[i] = []; }
function commitStrokes() {
  const i = S.idx; stageBox.strokes = S.ann[i]; stageBox.schedule();
  emit({ t: 'strokes', i, strokes: visibleStrokes(i) });
  persist(); updateNav();
}
function undo() { const i = S.idx, h = S.hist[i]; if (!h || !h.length) return; (S.redo[i] = S.redo[i] || []).push((S.ann[i] || []).slice()); S.ann[i] = h.pop(); commitStrokes(); }
function redo() { const i = S.idx, r = S.redo[i]; if (!r || !r.length) return; (S.hist[i] = S.hist[i] || []).push((S.ann[i] || []).slice()); S.ann[i] = r.pop(); commitStrokes(); }
function clearSlide() { const i = S.idx; if (!(S.ann[i] || []).length) return; snapshot(); S.ann[i] = []; commitStrokes(); toast('Anotações do slide apagadas — toque em desfazer para voltar.'); }

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy; let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function eraseAt(x, y) {
  const i = S.idx, r = 0.016; const list = S.ann[i] || []; let hit = false;
  const keep = list.filter((s) => {
    const p = s.pts, tol = r + s.w / 2; let h = false;
    if (p.length === 1) h = Math.hypot(x - p[0][0], y - p[0][1]) < tol;
    else for (let k = 0; k < p.length - 1 && !h; k++) h = segDist(x, y, p[k][0], p[k][1], p[k + 1][0], p[k + 1][1]) < tol;
    if (h) hit = true; return !h;
  });
  if (hit) { S.ann[i] = keep; stageBox.strokes = keep; stageBox.schedule(); return true; }
  return false;
}

function setupPointer() {
  const el = stageBox.root; let cur = null, swipe = null, flushT = 0, eraseSend = 0;
  S.cancelDraw = () => { if (!cur) return; clearTimeout(flushT); flushT = 0; stageBox.live.delete('me'); if (cur.laser) laserSend([0, 0], false); cur = null; };
  const fingerDraws = () => S.finger === 'draw' || (S.finger === 'auto' && !S.penSeen);
  const flush = () => {
    flushT = 0; if (!cur || !cur.stroke || !cur.pending.length) return;
    const m = { t: 'live', i: S.idx, id: cur.sid, pts: cur.pending }; if (!cur.sent) { Object.assign(m, { tool: cur.stroke.tool, color: cur.stroke.color, w: cur.stroke.w, temp: !!cur.stroke.temp }); cur.sent = true; }
    cur.pending = []; if (S.showAnn || cur.stroke.temp) emit(m);
  };
  const laserSend = (p, on) => { stageBox.laser(p[0], p[1], on); emit({ t: 'laser', x: p[0], y: p[1], on }); };

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') S.penSeen = true;
    if (cur) return;
    if (e.pointerType === 'touch' && !fingerDraws()) { swipe = { x: e.clientX, y: e.clientY, id: e.pointerId }; return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (x) { /* ponteiro sintético */ }
    const p = stageBox.point(e), tool = S.tool;
    if (tool === 'laser') { cur = { pointer: e.pointerId, laser: true }; laserSend(p, true); return; }
    if (tool === 'eraser') { snapshot(); cur = { pointer: e.pointerId, erase: true, changed: false }; if (eraseAt(p[0], p[1])) cur.changed = true; return; }
    const temp = tool === 'sketch'; if (!temp) snapshot();
    const stroke = { tool: temp ? 'pen' : tool, temp, color: S.color, w: S.width * (tool === 'hl' ? 5 : temp ? 1.4 : 1), pts: [p] };
    cur = { pointer: e.pointerId, stroke, sid: uid(), pending: [p], sent: false };
    stageBox.live.set('me', stroke); stageBox.schedule();
    if (!flushT) flushT = setTimeout(flush, 30);
  }, { passive: false });

  el.addEventListener('pointermove', (e) => {
    if (swipe && e.pointerId === swipe.id) return;
    if (S.tool === 'laser' && e.pointerType !== 'touch' && !cur) { const p = stageBox.point(e); if (p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1 / stageBox.ar) laserSend(p, true); return; }
    if (!cur || cur.pointer !== e.pointerId) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]; const list = evs.length ? evs : [e];
    for (const ev of list) {
      const p = stageBox.point(ev);
      if (cur.laser) { laserSend(p, true); continue; }
      if (cur.erase) { if (eraseAt(p[0], p[1])) { cur.changed = true; const now = performance.now(); if (now - eraseSend > 60) { eraseSend = now; emit({ t: 'strokes', i: S.idx, strokes: visibleStrokes(S.idx) }); } } continue; }
      const last = cur.stroke.pts[cur.stroke.pts.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.0007) continue;
      cur.stroke.pts.push(p); cur.pending.push(p);
    }
    if (cur.stroke) { stageBox.schedule(); if (!flushT) flushT = setTimeout(flush, 30); }
  }, { passive: false });

  const end = (e) => {
    if (swipe && e.pointerId === swipe.id) {
      const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y; swipe = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) go(S.idx + (dx < 0 ? 1 : -1));
      return;
    }
    if (!cur || cur.pointer !== e.pointerId) return;
    const c = cur; cur = null;
    if (c.laser) { laserSend([0, 0], false); return; }
    if (c.erase) { if (c.changed) commitStrokes(); else S.hist[S.idx].pop(); return; }
    cur = c; clearTimeout(flushT); flush(); cur = null;
    stageBox.live.delete('me');
    if (c.stroke.temp) { c.stroke.end = performance.now(); stageBox.temps.push(c.stroke); emit({ t: 'tempend', i: S.idx, id: c.sid }); stageBox.schedule(); return; }
    (S.ann[S.idx] = S.ann[S.idx] || []).push(c.stroke);
    stageBox.strokes = S.ann[S.idx]; commitStrokes();
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', (e) => { if (S.tool === 'laser' && !cur && e.pointerType !== 'touch') laserSend([0, 0], false); });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('gesturestart', (e) => e.preventDefault());
}

/* ---------- controles de TV ---------- */
function setBlack(on) { S.black = on; $('#btnBlack').classList.toggle('on', on); emit({ t: 'black', on }); updateTv(); }
function setFreeze(on) {
  S.freeze = on; $('#btnFreeze').classList.toggle('on', on); viewer.box.root.classList.toggle('frozen', on);
  if (!on) { pushSlide(); } updateTv();
  toast(on ? 'TV congelada neste slide. Navegue à vontade — o público não vê.' : 'TV acompanhando de novo.');
}
function setShowAnn(on) {
  S.showAnn = on; $('#btnAnnTv').classList.toggle('on', on);
  if (S.aud) emit({ t: 'strokes', i: S.aud.i, strokes: visibleStrokes(S.aud.i) });
  toast(on ? 'Suas anotações aparecem na TV.' : 'Anotações ocultas na TV (só você vê).');
}
function updateTv() {
  const n = liveDisplays(); const b = $('#tvBadge');
  let cls = 'badge', txt;
  if (S.freeze) { cls += ' warn'; txt = 'congelado'; } else if (S.black) { cls += ' warn'; txt = 'tela preta'; }
  else if (n > 0) { cls += ' ok'; txt = `${n} tela${n > 1 ? 's' : ''} conectada${n > 1 ? 's' : ''}`; }
  else { cls += ' off'; txt = 'sem TV conectada'; }
  b.className = cls; b.textContent = txt; $('#tvLabel').textContent = n > 0 ? `TV · ${n}` : 'TV';
  const di = $('#dispInfo'); if (di) di.textContent = n > 0 ? `${n} tela(s) recebendo o slide agora.` : 'Nenhuma tela conectada ainda.';
}
function renderTvDlg() {
  const base = location.origin + location.pathname.replace(/index\.html$/, '');
  $('#tvUrl').textContent = location.protocol === 'file:' ? '(hospede o app em https para usar este modo)' : base + '?view=audience';
  $('#tvCode').textContent = Net.room; $('#tvLink').href = tvUrl(); $('#tvUrlA').textContent = tvUrl(); updatePeerUi();
}
function updatePeerUi(err) {
  const st = Net.peerState, p = $('#peerState'), b = $('#enablePeer');
  b.disabled = st === 'loading' || st === 'on';
  b.textContent = st === 'on' ? 'Conexão ativa ✓' : st === 'loading' ? 'Conectando…' : 'Ativar conexão';
  if (err) p.textContent = err; else if (st === 'on') p.textContent = 'Pronto. No outro aparelho, abra o endereço e digite o código acima.';
}
const IS_IPAD = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_STANDALONE = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const tvUrl = (via = 'auto') => new URL('./?view=audience&via=' + via + '&room=' + Net.room, location.href.split(/[?#]/)[0]).href;
async function copyTvUrl() {
  const url = tvUrl(); let ok = false;
  try { await navigator.clipboard.writeText(url); ok = true; } catch (e) { /* tenta o método antigo */ }
  if (!ok) { // iOS: seleciona o texto visível e copia
    const box = $('#tvUrlA'); try { const r = document.createRange(); r.selectNodeContents(box); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); ok = document.execCommand('copy'); } catch (e) { ok = false; }
  }
  toast(ok ? 'Endereço copiado: ' + url : 'Não consegui copiar sozinho. Toque e segure o endereço mostrado e escolha Copiar.', 6000);
}
async function openTvWindow() {
  Net.startPeer(); // permite a TV conectar mesmo se a janela abrir em outro contexto do navegador
  const url = tvUrl();
  const w = IS_IPAD ? window.open(url, 'palco-tv') : window.open(url, 'palco-tv', 'popup,width=1280,height=720');
  if (!w) { renderTvDlg(); $('#dlg').hidden = false; toast('O navegador bloqueou a janela. Permita pop-ups para este site ou use o endereço abaixo.', 6000); }
  else toast(IS_IPAD ? 'Janela da TV aberta. Arraste-a (ou a aba, segurando) até a tela externa e toque nela para tela cheia.' : 'Janela da TV aberta. Arraste-a para a tela externa e toque nela para tela cheia.', 7000);
}

/* ---------- telas (monitor / TV) ---------- */
const Screens = {
  kind: ELECTRON ? 'electron' : NativeDisplay ? 'native' : (typeof window.getScreenDetails === 'function' ? 'web' : 'none'),
  cache: [], sel: store.get('palco-screen', null), auto: store.get('palco-screen-auto', true), isOpen: false,
  async list() {
    if (this.kind === 'electron') {
      this.cache = (await ELECTRON.displays()).map((d, i) => ({ id: String(d.id), label: d.label || `Tela ${i + 1}`, w: d.bounds.width, h: d.bounds.height, primary: !!d.primary }));
    } else if (this.kind === 'native') {
      const r = await NativeDisplay.list(); this.cache = (r.displays || []).map((d) => ({ id: String(d.id), label: d.name || 'Tela externa', w: d.width, h: d.height, primary: false }));
    } else if (this.kind === 'web') {
      const det = await window.getScreenDetails();
      this.cache = det.screens.map((sc, i) => ({ id: `${sc.left},${sc.top},${sc.width}x${sc.height}`, label: sc.label || `Tela ${i + 1}`, w: sc.width, h: sc.height, primary: !!sc.isPrimary, _s: sc }));
    } else this.cache = [];
    return this.cache;
  },
  pick() { const l = this.cache; if (!l.length) return null; return l.find((x) => x.id === this.sel) || l.find((x) => !x.primary) || l[0]; },
  async open(t) {
    const multi = this.cache.length > 1;
    if (this.kind === 'electron') await ELECTRON.openAudience({ displayId: t.id, fullscreen: multi, url: tvUrl('local') });
    else if (this.kind === 'native') { await NativeDisplay.open({ id: t.id }); Net.native = true; }
    else {
      const sc = t._s; const feat = multi && sc ? `popup,left=${sc.availLeft},top=${sc.availTop},width=${sc.availWidth},height=${sc.availHeight}` : 'popup,width=1280,height=720';
      Net.startPeer(); if (!window.open(tvUrl('auto'), 'palco-tv', feat)) throw new Error('popup');
    }
    this.isOpen = true;
  },
  async close() {
    if (this.kind === 'electron') await ELECTRON.closeAudience(); else if (this.kind === 'native') { await NativeDisplay.close(); Net.native = false; }
    this.isOpen = false;
  },
  async identify() {
    if (this.kind === 'electron') return ELECTRON.identify();
    if (this.kind !== 'web') return;
    this.cache.forEach((t, i) => {
      const sc = t._s; if (!sc) return;
      const w = window.open('', '_blank', `popup,left=${sc.availLeft},top=${sc.availTop},width=${Math.min(600, sc.availWidth)},height=${Math.min(400, sc.availHeight)}`);
      if (w) { w.document.write(`<body style="margin:0;background:#4da3ff;color:#04121f;font:700 160px sans-serif;display:grid;place-items:center">${i + 1}</body>`); setTimeout(() => w.close(), 2500); }
    });
  },
};
async function openTv() {
  if (Screens.kind === 'none') { openTvWindow(); return; }
  try {
    const list = await Screens.list();
    if (!list.length) { toast(Screens.kind === 'native' ? 'Nenhuma tela externa detectada. Conecte HDMI/USB-C ou ative o AirPlay (modo estendido).' : 'Nenhuma tela detectada.', 6000); return; }
    if (list.length > 1 && !Screens.sel) { openSettings(); toast('Há mais de uma tela. Escolha em qual mostrar a apresentação.', 5000); return; }
    const t = Screens.pick(); await Screens.open(t);
    toast(`Apresentação enviada para: ${t.label}.` + (Screens.kind === 'web' ? ' Toque na janela para tela cheia.' : ''), 5000);
  } catch (e) {
    console.warn(e);
    if (Screens.kind === 'web') { if (e && e.name === 'NotAllowedError') toast('Permita “Gerenciar janelas” para escolher a tela. Abrindo janela comum.', 5000); openTvWindow(); }
    else toast('Não foi possível abrir a tela da apresentação.', 5000);
  }
}
function screenText(t) { return `${t.label}${t.primary ? ' (principal)' : ''} — ${t.w}×${t.h}`; }
async function refreshScreens() {
  const sel = $('#screenSel'), st = $('#screenState'); $('#screenBox').dataset.kind = Screens.kind;
  if (Screens.kind === 'none') { sel.innerHTML = ''; st.textContent = 'Este navegador não deixa escolher a tela. Use o Chrome/Edge no computador ou o app instalado.'; return; }
  try {
    const list = await Screens.list();
    sel.innerHTML = ''; list.forEach((t, i) => { const o = document.createElement('option'); o.value = t.id; o.textContent = `${i + 1}. ${screenText(t)}`; sel.append(o); });
    const p = Screens.pick(); if (p) sel.value = p.id;
    st.textContent = !list.length ? (Screens.kind === 'native' ? 'Nenhuma tela externa conectada.' : 'Nenhuma tela detectada.') : list.length > 1 ? `${list.length} telas detectadas. A apresentação vai em tela cheia na tela escolhida.` : 'Só uma tela detectada: a apresentação abre em janela (não cobre o seu painel).';
  } catch (e) { st.textContent = Screens.kind === 'web' ? 'Toque em “Detectar telas” e permita “Gerenciar janelas”.' : 'Não consegui listar as telas.'; }
}
function openSettings() { $('#settings').hidden = false; $('#screenAuto').checked = !!Screens.auto; updateInstallUi(); if (Screens.kind !== 'web') refreshScreens(); else { $('#screenBox').dataset.kind = 'web'; if (Screens.cache.length) refreshScreens(); else $('#screenState').textContent = 'Toque em “Detectar telas” para o navegador listar os monitores.'; } }
let autoTried = false;
async function maybeAutoOpen() {
  if (autoTried || !Screens.auto || !IS_NATIVE_APP || Screens.isOpen) return; autoTried = true;
  try { const l = await Screens.list(); const ext = l.find((x) => !x.primary); if (ext) { const t = l.find((x) => x.id === Screens.sel) || ext; await Screens.open(t); } } catch (e) { /* sem tela externa */ }
}

/* ---------- instalar o app (PWA) ---------- */
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; updateInstallUi(); });
window.addEventListener('appinstalled', () => { deferredInstall = null; updateInstallUi(); toast('Palco instalado.'); });
function updateInstallUi() {
  const box = $('#installBox'); if (!box) return;
  const hide = IS_NATIVE_APP || IS_STANDALONE; box.hidden = hide; if (hide) return;
  const b = $('#installBtn'), t = $('#installText');
  if (deferredInstall) { b.hidden = false; t.textContent = 'Instale o Palco como app: ícone próprio, tela cheia e funciona offline.'; }
  else if (IS_IPAD) { b.hidden = true; t.textContent = 'No iPhone/iPad: toque em Compartilhar ▸ Adicionar à Tela de Início.'; }
  else { b.hidden = true; t.textContent = 'No Chrome/Edge: ícone de instalar na barra de endereço, ou menu ⋮ ▸ Instalar Palco. No Safari do Mac: Arquivo ▸ Adicionar ao Dock.'; }
}
async function installApp() { if (!deferredInstall) return; deferredInstall.prompt(); try { await deferredInstall.userChoice; } catch (e) { /* ok */ } deferredInstall = null; updateInstallUi(); }

/* ---------- salvar / abrir projeto (anotações + notas) ---------- */
function saveProject() {
  if (!S.doc) return; persistNow();
  const ann = {}; for (const k in S.ann) if (S.ann[k].length) ann[k] = S.ann[k];
  const data = { app: 'palco', v: 1, name: S.doc.name, pages: S.doc.count, ann, notes: S.notes };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = S.doc.name.replace(/\.[^.]+$/, '') + '.palco.json'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  toast('Projeto salvo: anotações, rabiscos e notas de todos os slides.');
}
async function loadProject(file) {
  try {
    const d = JSON.parse(await file.text()); if (d.app !== 'palco') throw new Error('Arquivo não é um projeto do Palco.');
    if (!S.doc) throw new Error('Abra primeiro o PDF/PPTX correspondente.');
    S.ann = d.ann || {}; S.notes = d.notes || {}; S.hist = {}; S.redo = {}; if (!S.ann[S.idx]) S.ann[S.idx] = [];
    stageBox.strokes = S.ann[S.idx]; stageBox.schedule(); loadNotes(); persist(); updateNav();
    if (S.aud) emit({ t: 'strokes', i: S.aud.i, strokes: visibleStrokes(S.aud.i) });
    toast('Projeto carregado' + (d.pages && d.pages !== S.doc.count ? ' (atenção: o número de slides é diferente).' : '.'));
  } catch (e) { toast(e.message || 'Não foi possível abrir o projeto.', 5000); }
}

/* ---------- exportar PDF anotado ---------- */
function wrapLines(g, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/)) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t; }
    out.push(line);
  }
  return out;
}
async function exportPdf(withNotes) {
  if (!S.doc) return; const n = S.doc.count; const enc = new TextEncoder(); const parts = []; const offs = []; let pos = 0;
  const push = (u) => { parts.push(u); pos += u.length; }; const str = (s) => push(enc.encode(s));
  str('%PDF-1.4\n'); const objs = 2 + n * 3; const mark = (id) => { offs[id] = pos; };
  mark(1); str('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  const kidsRef = Array.from({ length: n }, (_, i) => `${3 + i * 3} 0 R`).join(' ');
  mark(2); str(`2 0 obj\n<< /Type /Pages /Kids [${kidsRef}] /Count ${n} >>\nendobj\n`);
  for (let i = 0; i < n; i++) {
    toast(`Exportando ${i + 1}/${n}…`, 60000);
    const sl = await ensure(i); const bmp = await createImageBitmap(sl.blob);
    let note = ''; if (withNotes) { note = S.notes[i] !== undefined ? S.notes[i] : (S.notesDef[i] || await Promise.resolve(S.doc.notes(i)).catch(() => '') || ''); }
    let panel = 0, lines = [], fpx = Math.round(sl.w / 46);
    if (note.trim()) { const m = document.createElement('canvas').getContext('2d'); m.font = `${fpx}px sans-serif`; lines = wrapLines(m, note, sl.w - fpx * 2); panel = Math.round(lines.length * fpx * 1.35 + fpx * 2.2); }
    const c = document.createElement('canvas'); c.width = sl.w; c.height = sl.h + panel; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0);
    for (const s of S.ann[i] || []) drawStroke(g, s, c.width);
    if (panel) { g.fillStyle = '#f3f4f6'; g.fillRect(0, sl.h, c.width, panel); g.fillStyle = '#111'; g.font = `${fpx}px sans-serif`; g.textBaseline = 'top'; lines.forEach((l, k) => g.fillText(l, fpx, sl.h + fpx * 1.1 + k * fpx * 1.35)); }
    const jpg = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer());
    const pw = 720, ph = +(720 * c.height / c.width).toFixed(2); const pid = 3 + i * 3, cid = pid + 1, iid = pid + 2;
    mark(pid); str(`${pid} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${iid} 0 R >> >> /Contents ${cid} 0 R >>\nendobj\n`);
    const cs = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    mark(cid); str(`${cid} 0 obj\n<< /Length ${cs.length} >>\nstream\n${cs}\nendstream\nendobj\n`);
    mark(iid); str(`${iid} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); push(jpg); str('\nendstream\nendobj\n');
    await sleep(0);
  }
  const xref = pos; let x = `xref\n0 ${objs + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= objs; id++) x += String(offs[id]).padStart(10, '0') + ' 00000 n \n';
  x += `trailer\n<< /Size ${objs + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`; str(x);
  const blob = new Blob(parts, { type: 'application/pdf' }); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = S.doc.name.replace(/\.[^.]+$/, '') + (withNotes ? '-anotado-com-notas.pdf' : '-anotado.pdf'); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000); toast('PDF anotado gerado.');
}

/* ---------- atalhos de teclado ---------- */
let numBuf = '', numT = 0;
function hint(msg) { const h = $('#stageHint'); h.textContent = msg; h.classList.add('show'); clearTimeout(h._t); h._t = setTimeout(() => h.classList.remove('show'), 1600); }
function cycleColor(d) { const n = COLORS[(COLORS.indexOf(S.color) + d + COLORS.length) % COLORS.length]; S.color = n; $$('.sw').forEach((x) => x.classList.toggle('on', x.dataset.c === n)); if (S.tool === 'eraser' || S.tool === 'laser') setTool('pen'); hint('Cor ' + n); }
function cycleWidth(d) { const ws = $$('.wbtn'); const i = ws.findIndex((b) => +b.dataset.w === S.width); ws[clamp(i + d, 0, ws.length - 1)].click(); hint('Espessura ajustada'); }
function toggleFullscreen() {
  const el = document.documentElement, on = document.fullscreenElement || document.webkitFullscreenElement;
  try { if (on) (document.exitFullscreen || document.webkitExitFullscreen).call(document); else { const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el); if (p && p.catch) p.catch(() => {}); } } catch (e) { /* sem suporte */ }
}
const seenCmd = new Set();
function closeOverlays() { let any = false; for (const sel of ['#dlg', '#keys', '#settings', '#menu']) { const e = $(sel); if (!e.hidden) { e.hidden = true; any = true; } } return any; }
function onKey(e) {
  const k = e.key, mod = e.ctrlKey || e.metaKey, lk = k.length === 1 ? k.toLowerCase() : k;
  if (k === 'Escape') {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (closeOverlays()) return true;
    if (numBuf) { numBuf = ''; hint('Cancelado'); return true; }
    if (document.body.classList.contains('clean')) { setClean(false); return true; }
    if (document.fullscreenElement || document.webkitFullscreenElement) { toggleFullscreen(); return true; }
    return false;
  }
  if (mod) {
    if (lk === 'o') { $('#fileIn').click(); return true; }
    if (!S.doc) return false;
    if (lk === 's') { saveProject(); return true; }
    if (lk === 'e') { exportPdf(e.shiftKey); return true; }
    if (lk === 'z') { e.shiftKey ? redo() : undo(); return true; }
    if (lk === 'y') { redo(); return true; }
    return false;
  }
  if (e.altKey) return false;
  if (k === '?' || k === 'F1') { $('#keys').hidden = !$('#keys').hidden; return true; }
  if (!S.doc) return false;
  if (/^[0-9]$/.test(k)) { numBuf = (numBuf + k).slice(0, 4); clearTimeout(numT); numT = setTimeout(() => { numBuf = ''; }, 2500); hint(`Ir para o slide ${numBuf} — Enter`); return true; }
  if (k === 'Enter' && numBuf) { const n = +numBuf; numBuf = ''; go(n - 1); return true; }
  switch (k) {
    case 'ArrowRight': case 'ArrowDown': case 'PageDown': case ' ': case 'Enter': case 'n': case 'N': go(S.idx + 1); return true;
    case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace': go(S.idx - 1); return true;
    case 'Home': go(0); return true;
    case 'End': go(S.doc.count - 1); return true;
    default: break;
  }
  switch (lk) {
    case 'b': case '.': setBlack(!S.black); return true;
    case 'f': if (e.shiftKey) { toggleFullscreen(); } else setFreeze(!S.freeze); return true;
    case 'a': setShowAnn(!S.showAnn); return true;
    case 'p': setTool('pen'); return true;
    case 'h': setTool('hl'); return true;
    case 'e': setTool('eraser'); return true;
    case 'l': setTool('laser'); return true;
    case 's': setTool('sketch'); return true;
    case 'z': undo(); return true;
    case 'y': redo(); return true;
    case 'c': clearSlide(); return true;
    case 'm': setClean(!document.body.classList.contains('clean')); return true;
    case 't': $('#tPlay').click(); return true;
    case 'r': $('#tReset').click(); return true;
    case ']': cycleColor(1); return true;
    case '[': cycleColor(-1); return true;
    case '=': case '+': cycleWidth(1); return true;
    case '-': cycleWidth(-1); return true;
    default: return false;
  }
}

/* ---------- interface ---------- */
function setTool(t) {
  S.tool = t; $$('.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  const hints = { sketch: 'Rabisco — aparece na TV e some sozinho', pen: 'Caneta — fica salva no slide', hl: 'Marca-texto', eraser: 'Borracha — passe sobre o traço', laser: 'Laser — a TV mostra o ponteiro' };
  const h = $('#stageHint'); h.textContent = hints[t]; h.classList.add('show'); clearTimeout(h._t); h._t = setTimeout(() => h.classList.remove('show'), 1600);
  if (t !== 'laser') { stageBox.laser(0, 0, false); emit({ t: 'laser', x: 0, y: 0, on: false }); }
}
function updateFingerLabel() { $('#fingerLabel').textContent = 'Dedo: ' + ({ auto: 'automático (desenha até detectar a caneta)', draw: 'sempre desenha', nav: 'só passa slides (arrastar)' })[S.finger]; }
function updateTimer() {
  const t = S.timer; const el = t.acc + (t.run ? (Date.now() - t.t0) / 1000 : 0); $('#elapsed').textContent = fmt(el);
  $('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function setClean(on) {
  document.body.classList.toggle('clean', on); $('#cleanBar').hidden = !on;
  if (on) { $('#dlg').hidden = true; $('#menu').hidden = true; toast('Modo limpo: a TV espelhada mostra só o slide. Os botões ficam no canto.', 4500); }
  requestAnimationFrame(() => { stageBox.layout(); });
}
function buildUi() {
  stageBox = new SlideBox($('#stage')); viewer = new Viewer($('#tvPrev'));
  const colors = $('#colors'); COLORS.forEach((c, i) => { const b = mk('button', 'sw' + (i === 0 ? ' on' : ''), colors); b.style.background = c; b.dataset.c = c; b.setAttribute('aria-label', 'Cor ' + c); });
  colors.addEventListener('click', (e) => { const b = e.target.closest('.sw'); if (!b) return; S.color = b.dataset.c; $$('.sw').forEach((x) => x.classList.toggle('on', x === b)); if (S.tool === 'eraser' || S.tool === 'laser') setTool('pen'); });
  $('#widths').addEventListener('click', (e) => { const b = e.target.closest('.wbtn'); if (!b) return; S.width = +b.dataset.w; $$('.wbtn').forEach((x) => x.classList.toggle('on', x === b)); });
  $$('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo; $('#btnClear').onclick = clearSlide; $('#cbUndo').onclick = undo;
  $('#btnPrev').onclick = () => go(S.idx - 1); $('#btnNext').onclick = () => go(S.idx + 1); $('#cbPrev').onclick = () => go(S.idx - 1); $('#cbNext').onclick = () => go(S.idx + 1);
  $('#btnBlack').onclick = () => setBlack(!S.black); $('#btnFreeze').onclick = () => setFreeze(!S.freeze); $('#btnAnnTv').onclick = () => setShowAnn(!S.showAnn);
  $('#projIn').onchange = (e) => { if (e.target.files[0]) loadProject(e.target.files[0]); e.target.value = ''; };
  $('#btnOpen').onclick = () => $('#fileIn').click(); $('#fileIn').onchange = (e) => { handleFiles(e.target.files); e.target.value = ''; };
  $('#btnTv').onclick = () => { openTv(); };
  $('#helpBtn0').onclick = () => { renderTvDlg(); $('#dlg').hidden = false; Net.startPeer(); };
  $('#dlgX').onclick = () => { $('#dlg').hidden = true; }; $('#keysX').onclick = () => { $('#keys').hidden = true; }; $('#keys').addEventListener('click', (e) => { if (e.target.id === 'keys') $('#keys').hidden = true; }); $('#dlg').addEventListener('click', (e) => { if (e.target.id === 'dlg') $('#dlg').hidden = true; });
  document.body.classList.toggle('ipad', IS_IPAD);
  $('#tvLink').addEventListener('click', (e) => { e.preventDefault(); openTvWindow(); });
  $('#copyTv').onclick = copyTvUrl;
  $('#settingsX').onclick = () => { $('#settings').hidden = true; }; $('#settings').addEventListener('click', (e) => { if (e.target.id === 'settings') $('#settings').hidden = true; });
  $('#screenSel').onchange = (e) => { Screens.sel = e.target.value; store.set('palco-screen', Screens.sel); };
  $('#screenRefresh').onclick = () => refreshScreens(); $('#screenIdentify').onclick = () => Screens.identify().catch(() => {});
  $('#screenOpen').onclick = async () => { const t = Screens.cache.find((x) => x.id === $('#screenSel').value) || Screens.pick(); if (!t) { toast('Nenhuma tela para usar.'); return; } Screens.sel = t.id; store.set('palco-screen', t.id); try { await Screens.open(t); toast('Apresentação enviada para: ' + t.label, 4000); } catch (e) { toast('Não foi possível abrir nessa tela.', 4000); } };
  $('#screenClose').onclick = () => { Screens.close().catch(() => {}); };
  $('#screenAuto').onchange = (e) => { Screens.auto = e.target.checked; store.set('palco-screen-auto', Screens.auto); };
  if (ELECTRON && ELECTRON.onOpenFile) ELECTRON.onOpenFile((f) => handleFiles([new File([f.data], f.name)]));
  $('#installBtn').onclick = installApp; $('#btnSettings').onclick = openSettings; $('#enablePeer').onclick = () => Net.startPeer(true); $('#goClean').onclick = () => setClean(true); $('#cbExit').onclick = () => setClean(false);
  $('#btnMenu').onclick = (e) => { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; };
  document.addEventListener('click', (e) => { if (!e.target.closest('#menu')) $('#menu').hidden = true; });
  $('#menu').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; const a = b.dataset.act; $('#menu').hidden = true;
    if (a === 'export') exportPdf(false);
    else if (a === 'exportnotes') exportPdf(true);
    else if (a === 'save') saveProject();
    else if (a === 'load') $('#projIn').click();
    else if (a === 'clearslide') clearSlide();
    else if (a === 'clean') setClean(true);
    else if (a === 'help') { renderTvDlg(); $('#dlg').hidden = false; Net.startPeer(); }
    else if (a === 'keys') { $('#keys').hidden = false; }
    else if (a === 'settings') openSettings();
    else if (a === 'tvopts') { renderTvDlg(); $('#dlg').hidden = false; Net.startPeer(); }
    else if (a === 'finger') { S.finger = ({ auto: 'draw', draw: 'nav', nav: 'auto' })[S.finger]; store.set('palco-finger', S.finger); updateFingerLabel(); }
    else if (a === 'clearall') { if (confirm('Apagar as anotações de TODOS os slides?')) { S.ann = {}; S.hist = {}; S.redo = {}; if (S.doc) { S.ann[S.idx] = []; stageBox.strokes = S.ann[S.idx]; stageBox.schedule(); if (S.aud) emit({ t: 'strokes', i: S.aud.i, strokes: [] }); } persist(); updateNav(); } }
  });
  updateFingerLabel();
  let nsz = store.get('palco-nsz', 16); const applyN = () => { document.documentElement.style.setProperty('--nsz', nsz + 'px'); store.set('palco-nsz', nsz); }; applyN();
  $('#notesPlus').onclick = () => { nsz = Math.min(40, nsz + 2); applyN(); }; $('#notesMinus').onclick = () => { nsz = Math.max(11, nsz - 2); applyN(); };
  $('#notes').addEventListener('input', (e) => { S.notes[S.idx] = e.target.value; persist(); });
  $('#tPlay').onclick = () => { const t = S.timer; if (t.run) { t.acc += (Date.now() - t.t0) / 1000; t.run = false; } else { t.t0 = Date.now(); t.run = true; } updateTimer(); };
  $('#tReset').onclick = () => { S.timer = { run: false, t0: 0, acc: 0 }; updateTimer(); };
  setInterval(updateTimer, 500); setInterval(updateTv, 2500); updateTimer();

  // arrastar e soltar
  const dz = $('#dropzone');
  ['dragenter', 'dragover'].forEach((ev) => window.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => window.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
  window.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });
  $('#fileIn').addEventListener('change', (e) => { if (e.target.files && e.target.files.length) { handleFiles(e.target.files); e.target.value = ''; } });

  // teclado (inclui "clickers" que enviam PageUp/PageDown)
  window.addEventListener('keydown', (e) => {
    const typing = e.target.matches && e.target.matches('textarea,input');
    if (typing && e.key !== 'Escape') return;
    if (onKey(e)) e.preventDefault();
  });
  setupPointer();
}

/* ================================================================
   Boot
================================================================ */
if (IS_AUD) {
  document.addEventListener('DOMContentLoaded', startAudience);
  if (document.readyState !== 'loading') startAudience();
} else {
  const boot = () => { $('#presenter').hidden = false; Net.init(); buildUi(); renderTvDlg(); updateTv();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !IS_NATIVE_APP) {
      const had = !!navigator.serviceWorker.controller; let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had || reloading) return; if (!S.doc) { reloading = true; location.reload(); } else toast('Nova versão instalada. Ela entra em uso na próxima vez que abrir o app.', 6000); });
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    updateInstallUi();
    window.__palco = { S, go, handleFiles, Net, setTool, ensure }; };
  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState !== 'loading') boot();
}
})();
