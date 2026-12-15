/* pptx.js — renderizador PPTX simplificado (XML -> canvas).
   Suporta: fundo, formas básicas, texto (herança de layout/master, quebra de linha,
   marcadores, autoajuste), imagens (com recorte), grupos, tabelas simples e notas do orador.
   Não suporta: gráficos, SmartArt, efeitos, EMF/WMF, animações. */
(function () {
  'use strict';
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PT = 12700; // EMU por ponto

  const kids = (el, n) => (el ? Array.from(el.children).filter((c) => c.localName === n) : []);
  const kid = (el, n) => (el ? Array.from(el.children).find((c) => c.localName === n) || null : null);
  const pth = (el, ...names) => { for (const n of names) { el = kid(el, n); if (!el) return null; } return el; };
  const num = (v, d = 0) => (v == null || v === '' || isNaN(+v) ? d : +v);
  const attr = (el, n, d) => (el && el.hasAttribute(n) ? el.getAttribute(n) : d);

  /* ---------- cores ---------- */
  const CLR = ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'hslClr', 'scrgbClr'];
  const PRESET = { black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], gray: [128, 128, 128], grey: [128, 128, 128], orange: [255, 165, 0], purple: [128, 0, 128], cyan: [0, 255, 255], magenta: [255, 0, 255], ltGray: [211, 211, 211], dkGray: [64, 64, 64] };
  const hex = (h) => { h = (h || '000000').padEnd(6, '0'); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
    if (mx !== mn) {
      const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6;
    }
    return [h, s, l];
  }
  function hsl2rgb(h, s, l) {
    if (s === 0) { const v = l * 255; return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
  }
  function clrChild(el) { return el ? Array.from(el.children).find((c) => CLR.includes(c.localName)) || null : null; }
  function resolveColor(el, T) {
    if (!el) return null;
    const c = CLR.includes(el.localName) ? el : clrChild(el);
    if (!c) return null;
    const val = c.getAttribute('val');
    let rgb;
    switch (c.localName) {
      case 'srgbClr': rgb = hex(val); break;
      case 'sysClr': rgb = hex(c.getAttribute('lastClr') || (val === 'window' ? 'FFFFFF' : '000000')); break;
      case 'prstClr': rgb = PRESET[val] || [0, 0, 0]; break;
      case 'schemeClr': { const v = T.map[val] || val; rgb = T.colors[v] || [0, 0, 0]; break; }
      default: rgb = [0, 0, 0];
    }
    let a = 1;
    for (const m of c.children) {
      const v = num(m.getAttribute('val')) / 100000;
      switch (m.localName) {
        case 'lumMod': { const [h, s, l] = rgb2hsl(...rgb); rgb = hsl2rgb(h, s, Math.min(1, l * v)); break; }
        case 'lumOff': { const [h, s, l] = rgb2hsl(...rgb); rgb = hsl2rgb(h, s, Math.max(0, Math.min(1, l + v))); break; }
        case 'satMod': { const [h, s, l] = rgb2hsl(...rgb); rgb = hsl2rgb(h, Math.min(1, s * v), l); break; }
        case 'tint': rgb = rgb.map((x) => x * v + 255 * (1 - v)); break;
        case 'shade': rgb = rgb.map((x) => x * v); break;
        case 'alpha': a = v; break;
        default: break;
      }
    }
    return `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${a})`;
  }

  /* ---------- geometria ---------- */
  function readXfrm(parent) {
    const x = kid(parent, 'xfrm'); if (!x) return null;
    const off = kid(x, 'off'), ext = kid(x, 'ext'); if (!off || !ext) return null;
    const chOff = kid(x, 'chOff'), chExt = kid(x, 'chExt');
    return {
      x: num(off.getAttribute('x')), y: num(off.getAttribute('y')), w: num(ext.getAttribute('cx')), h: num(ext.getAttribute('cy')),
      rot: num(x.getAttribute('rot')) / 60000, flipH: /^(1|true)$/.test(attr(x, 'flipH', '0')), flipV: /^(1|true)$/.test(attr(x, 'flipV', '0')),
      chX: chOff ? num(chOff.getAttribute('x')) : 0, chY: chOff ? num(chOff.getAttribute('y')) : 0,
      chW: chExt ? num(chExt.getAttribute('cx')) : 0, chH: chExt ? num(chExt.getAttribute('cy')) : 0,
    };
  }
  function rrect(p, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    p.moveTo(x + r, y); p.arcTo(x + w, y, x + w, y + h, r); p.arcTo(x + w, y + h, x, y + h, r); p.arcTo(x, y + h, x, y, r); p.arcTo(x, y, x + w, y, r); p.closePath();
  }
  function poly(p, pts) { p.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) p.lineTo(pts[i][0], pts[i][1]); p.closePath(); }
  function adjOf(geom, name, def) {
    const av = kid(geom, 'avLst'); if (!av) return def;
    for (const gd of kids(av, 'gd')) if (gd.getAttribute('name') === name) { const m = /val\s+(-?\d+)/.exec(gd.getAttribute('fmla') || ''); if (m) return +m[1]; }
    return def;
  }
  function presetPath(geom, w, h) {
    const prst = attr(geom, 'prst', 'rect'); const p = new Path2D(); let strokeOnly = false;
    switch (prst) {
      case 'roundRect': rrect(p, 0, 0, w, h, Math.min(w, h) * adjOf(geom, 'adj', 16667) / 100000); break;
      case 'ellipse': p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); break;
      case 'triangle': poly(p, [[w / 2, 0], [w, h], [0, h]]); break;
      case 'rtTriangle': poly(p, [[0, 0], [0, h], [w, h]]); break;
      case 'diamond': poly(p, [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]); break;
      case 'line': case 'straightConnector1': case 'bentConnector2': case 'bentConnector3': p.moveTo(0, 0); p.lineTo(w, h); strokeOnly = true; break;
      case 'rightArrow': case 'leftArrow': {
        const ss = Math.min(w, h), t = h * adjOf(geom, 'adj1', 50000) / 200000, hl = ss * adjOf(geom, 'adj2', 50000) / 100000;
        const pts = [[0, h / 2 - t], [w - hl, h / 2 - t], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, h / 2 + t], [0, h / 2 + t]];
        poly(p, prst === 'leftArrow' ? pts.map(([x, y]) => [w - x, y]) : pts); break;
      }
      case 'homePlate': { const d = Math.min(w, h) * adjOf(geom, 'adj', 50000) / 100000; poly(p, [[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h]]); break; }
      case 'chevron': { const d = Math.min(w, h) * adjOf(geom, 'adj', 50000) / 100000; poly(p, [[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]]); break; }
      case 'hexagon': { const d = Math.min(w, h) * 0.25; poly(p, [[d, 0], [w - d, 0], [w, h / 2], [w - d, h], [d, h], [0, h / 2]]); break; }
      case 'parallelogram': { const d = Math.min(w, h) * adjOf(geom, 'adj', 25000) / 100000; poly(p, [[d, 0], [w, 0], [w - d, h], [0, h]]); break; }
      default: p.rect(0, 0, w, h);
    }
    return { path: p, strokeOnly };
  }
  function custPath(cg, w, h) {
    const p = new Path2D();
    for (const pa of kids(kid(cg, 'pathLst'), 'path')) {
      const pw = num(pa.getAttribute('w')) || w, ph = num(pa.getAttribute('h')) || h, sx = w / pw, sy = h / ph;
      for (const c of pa.children) {
        const pts = kids(c, 'pt').map((pt) => [num(pt.getAttribute('x')) * sx, num(pt.getAttribute('y')) * sy]);
        switch (c.localName) {
          case 'moveTo': p.moveTo(...pts[0]); break;
          case 'lnTo': p.lineTo(...pts[0]); break;
          case 'cubicBezTo': p.bezierCurveTo(...pts[0], ...pts[1], ...pts[2]); break;
          case 'quadBezTo': p.quadraticCurveTo(...pts[0], ...pts[1]); break;
          case 'close': p.closePath(); break;
          default: break;
        }
      }
    }
    return p;
  }

  /* ---------- placeholders ---------- */
  function getPh(el) {
    const nv = kid(el, 'nvSpPr') || kid(el, 'nvPicPr') || kid(el, 'nvCxnSpPr') || kid(el, 'nvGraphicFramePr');
    return pth(nv, 'nvPr', 'ph');
  }
  const normType = (t) => (t === 'ctrTitle' ? 'title' : t || 'obj');
  function treeShapes(doc) { const t = pth(doc.root, 'cSld', 'spTree'); return t ? Array.from(t.children).filter((c) => ['sp', 'pic', 'graphicFrame'].includes(c.localName)) : []; }
  function matchPh(doc, ph, useIdx) {
    if (!doc || !ph) return null;
    const type = normType(ph.getAttribute('type')), idx = ph.getAttribute('idx');
    const list = treeShapes(doc).map((s) => ({ s, ph: getPh(s) })).filter((x) => x.ph);
    if (useIdx && idx != null) { const m = list.find((x) => x.ph.getAttribute('idx') === idx && normType(x.ph.getAttribute('type')) === type) || list.find((x) => x.ph.getAttribute('idx') === idx); if (m) return m.s; }
    let m = list.find((x) => normType(x.ph.getAttribute('type')) === type); if (m) return m.s;
    if (type !== 'title' && !['dt', 'ftr', 'sldNum'].includes(type)) { m = list.find((x) => normType(x.ph.getAttribute('type')) === 'body'); if (m) return m.s; }
    return null;
  }

  /* ---------- abrir o arquivo ---------- */
  async function open(file, JSZip) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const dirOf = (p) => p.slice(0, p.lastIndexOf('/') + 1);
    const resolve = (base, t) => {
      if (t.startsWith('/')) return t.slice(1);
      const parts = (base + t).split('/'); const out = [];
      for (const s of parts) { if (s === '..') out.pop(); else if (s !== '.' && s !== '') out.push(s); }
      return out.join('/');
    };
    const xmlCache = new Map();
    const xml = async (p) => {
      if (xmlCache.has(p)) return xmlCache.get(p);
      const f = zip.file(p); let d = null;
      if (f) d = new DOMParser().parseFromString(await f.async('string'), 'application/xml');
      xmlCache.set(p, d); return d;
    };
    const relsOf = async (p) => {
      const d = await xml(dirOf(p) + '_rels/' + p.slice(p.lastIndexOf('/') + 1) + '.rels'); const m = {};
      if (d) for (const r of d.getElementsByTagName('Relationship')) m[r.getAttribute('Id')] = { path: resolve(dirOf(p), r.getAttribute('Target')), type: r.getAttribute('Type') || '' };
      return m;
    };
    const docOf = async (p) => { const d = await xml(p); return d ? { root: d.documentElement, rels: await relsOf(p), path: p } : null; };
    const relByType = (rels, t) => Object.values(rels).find((r) => r.type.endsWith('/' + t));

    const pres = await docOf('ppt/presentation.xml');
    if (!pres) throw new Error('Arquivo PPTX inválido (sem presentation.xml).');
    const sz = kid(pres.root, 'sldSz'); const CX = num(attr(sz, 'cx'), 9144000), CY = num(attr(sz, 'cy'), 6858000);
    const slidePaths = kids(kid(pres.root, 'sldIdLst'), 'sldId').map((s) => pres.rels[s.getAttributeNS(NS_R, 'id')]).filter(Boolean).map((r) => r.path);
    const defaultTextStyle = kid(pres.root, 'defaultTextStyle');

    const themeCache = new Map();
    async function themeOf(master) {
      const rel = relByType(master.rels, 'theme'); const key = rel ? rel.path : 'none';
      if (themeCache.has(key)) return themeCache.get(key);
      const T = { colors: {}, major: 'Calibri', minor: 'Calibri', lnW: [] };
      const d = rel ? await xml(rel.path) : null;
      if (d) {
        const cs = d.getElementsByTagNameNS('*', 'clrScheme')[0];
        if (cs) for (const c of cs.children) { const cc = clrChild(c); if (!cc) continue; T.colors[c.localName] = hex(cc.getAttribute('val') && cc.localName === 'srgbClr' ? cc.getAttribute('val') : cc.getAttribute('lastClr') || '000000'); }
        const mj = d.getElementsByTagNameNS('*', 'majorFont')[0], mn = d.getElementsByTagNameNS('*', 'minorFont')[0];
        if (mj) T.major = attr(kid(mj, 'latin'), 'typeface', T.major);
        if (mn) T.minor = attr(kid(mn, 'latin'), 'typeface', T.minor);
        const ls = d.getElementsByTagNameNS('*', 'lnStyleLst')[0];
        if (ls) T.lnW = kids(ls, 'ln').map((l) => num(l.getAttribute('w'), 12700));
      }
      themeCache.set(key, T); return T;
    }
    const layoutCache = new Map();
    async function layoutOf(slide) {
      const rel = relByType(slide.rels, 'slideLayout'); if (!rel) return { layout: null, master: null };
      if (layoutCache.has(rel.path)) return layoutCache.get(rel.path);
      const layout = await docOf(rel.path);
      const mrel = layout && relByType(layout.rels, 'slideMaster');
      const master = mrel ? await docOf(mrel.path) : null;
      const r = { layout, master }; layoutCache.set(rel.path, r); return r;
    }

    const imgCache = new Map();
    async function loadImg(p) {
      if (imgCache.has(p)) return imgCache.get(p);
      let res = null;
      try {
        const f = zip.file(p);
        if (f) {
          const blob = await f.async('blob');
          try { res = await createImageBitmap(blob); } catch (e) {
            res = await new Promise((ok) => { const u = URL.createObjectURL(blob); const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = u; });
          }
        }
      } catch (e) { res = null; }
      imgCache.set(p, res); return res;
    }

    /* ---------- renderização ---------- */
    async function render(i, W) {
      W = W || 2000;
      const sc = W / CX, H = Math.round(CY * sc);
      const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
      const g = canvas.getContext('2d');
      const slide = await docOf(slidePaths[i]);
      const { layout, master } = await layoutOf(slide);
      const T = master ? await themeOf(master) : { colors: {}, major: 'Calibri', minor: 'Calibri', lnW: [] };
      T.map = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
      const cm = master && kid(master.root, 'clrMap');
      if (cm) for (const a of cm.attributes) T.map[a.name] = a.value;
      const ov = pth(slide.root, 'clrMapOvr', 'overrideClrMapping') || pth(layout && layout.root, 'clrMapOvr', 'overrideClrMapping');
      if (ov) for (const a of ov.attributes) T.map[a.name] = a.value;
      const R = { g, sc, W, H, T, slide, layout, master, pxPt: sc * PT };

      // fundo
      let painted = false;
      for (const d of [slide, layout, master]) {
        const bg = d && pth(d.root, 'cSld', 'bg'); if (!bg) continue;
        const bgPr = kid(bg, 'bgPr');
        if (bgPr) { const f = fillOf(R, bgPr, null, d); if (f) { await paint(R, f, new Path2D(), 0, 0, W, H, true); painted = true; break; } }
        const ref = kid(bg, 'bgRef');
        if (ref) { const css = resolveColor(ref, T); if (css) { g.fillStyle = css; g.fillRect(0, 0, W, H); painted = true; break; } }
      }
      if (!painted) { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); }

      const id = { ox: 0, oy: 0, sx: 1, sy: 1 };
      const showMaster = attr(slide.root, 'showMasterSp', '1') !== '0';
      const layoutShows = layout ? attr(layout.root, 'showMasterSp', '1') !== '0' : true;
      if (master && showMaster && layoutShows) await drawTree(R, pth(master.root, 'cSld', 'spTree'), master, id, true);
      if (layout && showMaster) await drawTree(R, pth(layout.root, 'cSld', 'spTree'), layout, id, true);
      await drawTree(R, pth(slide.root, 'cSld', 'spTree'), slide, id, false);
      return canvas;
    }

    async function notes(i) {
      try {
        const slide = await docOf(slidePaths[i]); const rel = relByType(slide.rels, 'notesSlide'); if (!rel) return '';
        const n = await docOf(rel.path); const out = [];
        for (const sp of treeShapes(n)) {
          const ph = getPh(sp); if (!ph || ph.getAttribute('type') !== 'body') continue;
          for (const p of kids(kid(sp, 'txBody'), 'p')) out.push(Array.from(p.children).map((c) => (c.localName === 'br' ? '\n' : c.localName === 'r' || c.localName === 'fld' ? (kid(c, 't') || {}).textContent || '' : '')).join(''));
        }
        return out.join('\n').trim();
      } catch (e) { return ''; }
    }

    /* ---------- fundo/linhas ---------- */
    function fillOf(R, spPr, style, own) {
      for (const c of spPr.children) {
        switch (c.localName) {
          case 'noFill': return null;
          case 'solidFill': { const css = resolveColor(c, R.T); return css ? { kind: 'solid', css } : null; }
          case 'gradFill': {
            const stops = kids(kid(c, 'gsLst'), 'gs').map((gs) => ({ pos: num(gs.getAttribute('pos')) / 100000, css: resolveColor(gs, R.T) || '#000' }));
            const lin = kid(c, 'lin');
            return { kind: 'grad', stops, ang: lin ? num(lin.getAttribute('ang')) / 60000 : 90, radial: !!pth(c, 'path') };
          }
          case 'blipFill': { const b = kid(c, 'blip'); const rid = b && b.getAttributeNS(NS_R, 'embed'); const r = rid && own && own.rels[rid]; return r ? { kind: 'blip', path: r.path } : null; }
          case 'pattFill': { const css = resolveColor(kid(c, 'fgClr'), R.T); return css ? { kind: 'solid', css } : null; }
          default: break;
        }
      }
      const fr = style && kid(style, 'fillRef');
      if (fr && num(fr.getAttribute('idx')) > 0) { const css = resolveColor(fr, R.T); if (css) return { kind: 'solid', css }; }
      return null;
    }
    function lineOf(R, spPr, style, k) {
      const ln = kid(spPr, 'ln'); let css = null, w = null, dash = null;
      if (ln) {
        if (kid(ln, 'noFill')) return null;
        w = num(ln.getAttribute('w'), 0) || null;
        const sf = kid(ln, 'solidFill'); if (sf) css = resolveColor(sf, R.T);
        const pd = kid(ln, 'prstDash'); if (pd) dash = pd.getAttribute('val');
      }
      const lr = style && kid(style, 'lnRef');
      if (!css && lr && num(lr.getAttribute('idx')) > 0) { css = resolveColor(lr, R.T); if (!w) w = R.T.lnW[num(lr.getAttribute('idx')) - 1] || 12700; }
      if (!css) return null;
      return { w: Math.max(1, (w || 12700) * R.sc * k), css, dash };
    }
    async function paint(R, f, path, x, y, w, h, absolute) {
      const g = R.g; g.save();
      if (f.kind === 'solid') { g.fillStyle = f.css; }
      else if (f.kind === 'grad') {
        const cx = x + w / 2, cy = y + h / 2; let gr;
        if (f.radial) gr = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) / 2);
        else {
          const th = (f.ang * Math.PI) / 180, dx = Math.cos(th), dy = Math.sin(th), L = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
          gr = g.createLinearGradient(cx - dx * L, cy - dy * L, cx + dx * L, cy + dy * L);
        }
        for (const s of f.stops) gr.addColorStop(Math.max(0, Math.min(1, s.pos)), s.css);
        g.fillStyle = gr;
      } else if (f.kind === 'blip') {
        const im = await loadImg(f.path);
        if (im) { g.save(); if (!absolute) g.clip(path); g.drawImage(im, x, y, w, h); g.restore(); }
        g.restore(); return;
      }
      if (absolute) g.fillRect(x, y, w, h); else g.fill(path);
      g.restore();
    }

    /* ---------- árvore de formas ---------- */
    async function drawTree(R, tree, own, xf, skipPh) {
      if (!tree) return;
      for (const el of tree.children) {
        try {
          switch (el.localName) {
            case 'sp': case 'cxnSp': if (skipPh && getPh(el)) break; await drawSp(R, el, own, xf); break;
            case 'pic': if (skipPh && getPh(el)) break; await drawPic(R, el, own, xf); break;
            case 'graphicFrame': await drawFrame(R, el, own, xf); break;
            case 'grpSp': {
              const t = readXfrm(kid(el, 'grpSpPr')); if (!t) break;
              const kx = t.chW ? t.w / t.chW : 1, ky = t.chH ? t.h / t.chH : 1;
              await drawTree(R, el, own, { ox: xf.ox + (t.x - t.chX * kx) * xf.sx, oy: xf.oy + (t.y - t.chY * ky) * xf.sy, sx: kx * xf.sx, sy: ky * xf.sy }, skipPh);
              break;
            }
            case 'AlternateContent': { const ch = kid(el, 'Choice') || kid(el, 'Fallback'); if (ch) await drawTree(R, ch, own, xf, skipPh); break; }
            default: break;
          }
        } catch (e) { console.warn('PPTX: falha ao desenhar', el.localName, e); }
      }
    }
    function geomBox(R, t, xf) {
      return { x: (xf.ox + t.x * xf.sx) * R.sc, y: (xf.oy + t.y * xf.sy) * R.sc, w: t.w * xf.sx * R.sc, h: t.h * xf.sy * R.sc };
    }
    function inheritedXfrm(R, ph, own) {
      if (!ph) return null;
      const lay = own === R.slide ? R.layout : null;
      let s = lay && matchPh(lay, ph, true); let t = s && readXfrm(kid(s, 'spPr'));
      if (!t) { s = R.master && matchPh(R.master, ph, false); t = s && readXfrm(kid(s, 'spPr')); }
      return t;
    }
    function buildChain(R, ph, own, ownLst) {
      const hi = [ownLst], bodyPrs = [];
      if (ph) {
        const lay = own === R.slide ? R.layout : null;
        const ls = lay && matchPh(lay, ph, true), ms = R.master && matchPh(R.master, ph, false);
        for (const s of [ls, ms]) { const tb = s && kid(s, 'txBody'); hi.push(kid(tb, 'lstStyle')); bodyPrs.push(kid(tb, 'bodyPr')); }
        const ty = normType(ph.getAttribute('type'));
        const tx = R.master && kid(R.master.root, 'txStyles');
        hi.push(kid(tx, ty === 'title' ? 'titleStyle' : ['dt', 'ftr', 'sldNum'].includes(ty) ? 'otherStyle' : 'bodyStyle'));
      }
      const lo = [];
      if (!ph) lo.push(kid(R.master && kid(R.master.root, 'txStyles'), 'otherStyle'));
      lo.push(defaultTextStyle);
      const H = hi.filter(Boolean);
      return { chain: [...H, ...lo.filter(Boolean)], split: H.length, bodyPrs };
    }

    async function drawSp(R, el, own, xf) {
      const g = R.g; const spPr = kid(el, 'spPr'); const style = kid(el, 'style'); const ph = getPh(el);
      let t = readXfrm(spPr); if (!t && ph) t = inheritedXfrm(R, ph, own);
      if (!t) return;
      const b = geomBox(R, t, xf);
      const kk = Math.min(xf.sx, xf.sy);
      const geom = kid(spPr, 'prstGeom'), cg = kid(spPr, 'custGeom');
      const fill = fillOf(R, spPr || el, style, own) || null;
      const isLine = el.localName === 'cxnSp' || ['line', 'straightConnector1', 'bentConnector2', 'bentConnector3'].includes(attr(geom, 'prst', ''));
      const ln = lineOf(R, spPr, style, kk);
      g.save();
      g.translate(b.x + b.w / 2, b.y + b.h / 2); if (t.rot) g.rotate((t.rot * Math.PI) / 180);
      g.save();
      g.scale(t.flipH ? -1 : 1, t.flipV ? -1 : 1); g.translate(-b.w / 2, -b.h / 2);
      let path = null, strokeOnly = isLine;
      if (cg) path = custPath(cg, b.w, b.h); else if (geom || !ph) { const r = presetPath(geom, b.w, b.h); path = r.path; strokeOnly = strokeOnly || r.strokeOnly; }
      if (path) {
        if (fill && !strokeOnly) await paint(R, fill, path, 0, 0, b.w, b.h, false);
        if (ln) { g.lineWidth = ln.w; g.strokeStyle = ln.css; g.lineJoin = 'round'; if (ln.dash && ln.dash !== 'solid') g.setLineDash(ln.dash.includes('dot') || ln.dash === 'sysDot' ? [ln.w, ln.w * 2] : [ln.w * 4, ln.w * 3]); g.stroke(path); }
      }
      g.restore();
      const tb = kid(el, 'txBody');
      if (tb && kids(tb, 'p').length) {
        const c = buildChain(R, ph, own, kid(tb, 'lstStyle'));
        const frc = style && kid(style, 'fontRef');
        drawText(R, tb, { x: -b.w / 2, y: -b.h / 2, w: b.w, h: b.h }, { chain: c.chain, split: c.split, bodyPrs: [kid(tb, 'bodyPr'), ...c.bodyPrs], fontRefColor: frc ? resolveColor(frc, R.T) : null, isTitle: ph && normType(ph.getAttribute('type')) === 'title' });
      }
      g.restore();
    }

    async function drawPic(R, el, own, xf) {
      const g = R.g; const spPr = kid(el, 'spPr'); const ph = getPh(el);
      let t = readXfrm(spPr); if (!t && ph) t = inheritedXfrm(R, ph, own); if (!t) return;
      const bf = kid(el, 'blipFill'); const bl = kid(bf, 'blip'); const rid = bl && bl.getAttributeNS(NS_R, 'embed');
      const rel = rid && own.rels[rid]; if (!rel) return;
      const im = await loadImg(rel.path); if (!im) return;
      const b = geomBox(R, t, xf);
      const sr = kid(bf, 'srcRect'); const iw = im.width, ih = im.height;
      const l = num(attr(sr, 'l', 0)) / 100000, tp = num(attr(sr, 't', 0)) / 100000, r = num(attr(sr, 'r', 0)) / 100000, bt = num(attr(sr, 'b', 0)) / 100000;
      g.save(); g.translate(b.x + b.w / 2, b.y + b.h / 2); if (t.rot) g.rotate((t.rot * Math.PI) / 180); g.scale(t.flipH ? -1 : 1, t.flipV ? -1 : 1);
      const geom = kid(spPr, 'prstGeom');
      if (geom && ['ellipse', 'roundRect'].includes(attr(geom, 'prst'))) { const { path } = presetPath(geom, b.w, b.h); g.translate(-b.w / 2, -b.h / 2); g.clip(path); g.translate(b.w / 2, b.h / 2); }
      g.drawImage(im, iw * l, ih * tp, iw * (1 - l - r), ih * (1 - tp - bt), -b.w / 2, -b.h / 2, b.w, b.h);
      g.restore();
      const ln = lineOf(R, spPr, null, Math.min(xf.sx, xf.sy));
      if (ln) { g.save(); g.lineWidth = ln.w; g.strokeStyle = ln.css; g.strokeRect(b.x, b.y, b.w, b.h); g.restore(); }
    }

    async function drawFrame(R, el, own, xf) {
      const g = R.g; const t = readXfrm(el); if (!t) return; const b = geomBox(R, t, xf);
      const tbl = el.getElementsByTagNameNS('*', 'tbl')[0];
      if (!tbl) {
        g.save(); g.strokeStyle = 'rgba(128,128,128,.8)'; g.setLineDash([8, 6]); g.lineWidth = 2; g.strokeRect(b.x, b.y, b.w, b.h);
        g.fillStyle = 'rgba(128,128,128,.9)'; g.font = `${Math.max(14, R.pxPt * 14)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('[Gráfico/objeto não suportado — exporte como PDF]', b.x + b.w / 2, b.y + b.h / 2); g.restore(); return;
      }
      const cols = kids(kid(tbl, 'tblGrid'), 'gridCol').map((c) => num(c.getAttribute('w')));
      const rows = kids(tbl, 'tr'); const totalW = cols.reduce((a, c) => a + c, 0) || 1;
      const kx = b.w / (totalW * R.sc * xf.sx) * xf.sx; // preserva proporção da grade
      const pr = kid(tbl, 'tblPr'); const firstRow = attr(pr, 'firstRow', '0') === '1', bandRow = attr(pr, 'bandRow', '0') === '1';
      const acc = R.T.colors.accent1 || [68, 114, 196];
      const lay = own === R.slide ? R.layout : null; void lay;
      const chainBase = [defaultTextStyle].filter(Boolean);
      let y = b.y;
      for (let ri = 0; ri < rows.length; ri++) {
        const rh = num(rows[ri].getAttribute('h')) * R.sc * xf.sy; let x = b.x; const cells = kids(rows[ri], 'tc');
        for (let ci = 0; ci < cells.length; ci++) {
          const tc = cells[ci]; const span = num(attr(tc, 'gridSpan', 1)) || 1; let cw = 0;
          for (let s = 0; s < span; s++) cw += (cols[ci + s] || 0) * R.sc * xf.sx * kx / xf.sx;
          if (attr(tc, 'hMerge', '0') !== '1' && attr(tc, 'vMerge', '0') !== '1') {
            const tcPr = kid(tc, 'tcPr'); let css = null; const sf = kid(tcPr, 'solidFill');
            if (sf) css = resolveColor(sf, R.T);
            else if (firstRow && ri === 0) css = `rgba(${acc.join(',')},1)`;
            else if (bandRow && ri % 2 === 1) css = `rgba(${acc.join(',')},0.15)`;
            if (css) { g.fillStyle = css; g.fillRect(x, y, cw, rh); }
            g.strokeStyle = 'rgba(128,128,128,.55)'; g.lineWidth = Math.max(1, R.sc * 6350); g.strokeRect(x, y, cw, rh);
            const tb = kid(tc, 'txBody');
            if (tb) drawText(R, tb, { x, y, w: cw, h: rh }, {
              chain: chainBase, split: 0, bodyPrs: [tcPr ? Object.assign(tcPr, {}) : null], insets: { l: num(attr(tcPr, 'marL', 91440)), r: num(attr(tcPr, 'marR', 91440)), t: num(attr(tcPr, 'marT', 45720)), b: num(attr(tcPr, 'marB', 45720)) },
              anchor: attr(tcPr, 'anchor', 't'), defColor: firstRow && ri === 0 && !sf ? '#fff' : null, defBold: firstRow && ri === 0,
            });
          }
          x += cw;
        }
        y += rh;
      }
    }

    /* ---------- texto ---------- */
    const toAlpha = (n, up) => { let s = ''; n = Math.max(1, n); while (n > 0) { s = String.fromCharCode(97 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return up ? s.toUpperCase() : s; };
    function drawText(R, tb, box, o) {
      const g = R.g, bps = (o.bodyPrs || []).filter(Boolean);
      const ba = (n, d) => { for (const b of bps) if (b.hasAttribute(n)) return b.getAttribute(n); return d; };
      const ins = o.insets || {};
      const lIns = (ins.l != null ? ins.l : num(ba('lIns', 91440))) * R.sc, rIns = (ins.r != null ? ins.r : num(ba('rIns', 91440))) * R.sc;
      const tIns = (ins.t != null ? ins.t : num(ba('tIns', 45720))) * R.sc, bIns = (ins.b != null ? ins.b : num(ba('bIns', 45720))) * R.sc;
      const anchor = o.anchor || ba('anchor', 't'), wrap = ba('wrap', 'square') !== 'none';
      const af = bps.map((b) => kid(b, 'normAutofit')).find(Boolean);
      let fscale = af ? num(attr(af, 'fontScale', 100000), 100000) / 100000 : 1;
      const availW = Math.max(1, box.w - lIns - rIns), availH = box.h - tIns - bIns;
      const T = R.T, paras = kids(tb, 'p');
      const fam = (f) => { if (f === '+mj-lt') f = T.major; else if (f === '+mn-lt' || !f) f = T.minor; return `"${f}", Calibri, Carlito, "Segoe UI", "Helvetica Neue", Arial, sans-serif`; };
      const splitN = o.split || 0;

      function build(scale) {
        const out = []; let total = 0; const counters = [];
        paras.forEach((p, pi) => {
          const pPr = kid(p, 'pPr'); const lvl = num(attr(pPr, 'lvl', 0));
          const lvs = o.chain.map((l, idx) => ({ e: kid(l, 'lvl' + (lvl + 1) + 'pPr'), hi: idx < splitN }));
          const pp = [pPr, ...lvs.map((x) => x.e)].filter(Boolean);
          const pa = (n, d) => { for (const e of pp) if (e.hasAttribute(n)) return e.getAttribute(n); return d; };
          const pc = (n) => { for (const e of pp) { const c = kid(e, n); if (c) return c; } return null; };
          const algn = pa('algn', 'l'); const marL = num(pa('marL', 0)) * R.sc, indent = num(pa('indent', 0)) * R.sc;
          const lnS = pc('lnSpc'); const lnPct = lnS && kid(lnS, 'spcPct') ? num(kid(lnS, 'spcPct').getAttribute('val')) / 100000 : 1;
          const lnPts = lnS && kid(lnS, 'spcPts') ? num(kid(lnS, 'spcPts').getAttribute('val')) / 100 * R.pxPt * scale : 0;
          const sp = (n, size) => { const e = pc(n); if (!e) return 0; const pc2 = kid(e, 'spcPct'), pt2 = kid(e, 'spcPts'); return pc2 ? num(pc2.getAttribute('val')) / 100000 * size * 1.2 : pt2 ? num(pt2.getAttribute('val')) / 100 * R.pxPt : 0; };
          let bullet = null; for (const e of pp) { const b = Array.from(e.children).find((c) => ['buNone', 'buChar', 'buAutoNum'].includes(c.localName)); if (b) { bullet = b; break; } }
          if (bullet && bullet.localName === 'buNone') bullet = null;

          const defs = lvs.map((x) => ({ e: kid(x.e, 'defRPr'), hi: x.hi })).filter((x) => x.e);
          const style = (rPr) => {
            const srcs = [rPr, ...defs.map((d) => d.e)].filter(Boolean);
            const first = (n) => { for (const e of srcs) if (e.hasAttribute(n)) return e.getAttribute(n); return null; };
            const sz = (num(first('sz'), 1800) / 100) * R.pxPt * scale * fscale;
            const bo = first('b'), it = first('i'), un = first('u');
            let css = null;
            for (const e of [rPr, ...defs.filter((d) => d.hi).map((d) => d.e)]) { const sf = e && kid(e, 'solidFill'); if (sf) { css = resolveColor(sf, T); break; } }
            if (!css) css = o.defColor || o.fontRefColor || null;
            if (!css) for (const d of defs.filter((x) => !x.hi)) { const sf = kid(d.e, 'solidFill'); if (sf) { css = resolveColor(sf, T); break; } }
            let lat = null; for (const e of srcs) { const l = kid(e, 'latin'); if (l) { lat = l.getAttribute('typeface'); break; } }
            if (!lat && o.isTitle) lat = '+mj-lt';
            const bold = bo != null ? /^(1|true)$/.test(bo) : !!o.defBold, ital = it != null && /^(1|true)$/.test(it);
            return { size: sz, color: css || 'rgba(0,0,0,1)', font: `${ital ? 'italic ' : ''}${bold ? 'bold ' : ''}${sz.toFixed(1)}px ${fam(lat)}`, under: un && un !== 'none' };
          };

          // átomos
          const atoms = []; // {text,w,st,br}
          for (const c of p.children) {
            if (c.localName === 'r' || c.localName === 'fld') {
              const st = style(kid(c, 'rPr')); const text = (kid(c, 't') || {}).textContent || ''; g.font = st.font;
              for (const tok of text.split(/(\s+)/)) { if (!tok) continue; atoms.push({ text: tok, w: g.measureText(tok).width, st, sp: /^\s+$/.test(tok) }); }
            } else if (c.localName === 'br') atoms.push({ br: true, st: style(kid(c, 'rPr')) });
          }
          const endSt = style(kid(p, 'endParaRPr'));
          const firstSt = (atoms.find((a) => a.st) || { st: endSt }).st;
          const hasText = atoms.some((a) => !a.br && !a.sp);
          let bu = null;
          if (bullet && hasText) {
            let ch = '•';
            if (bullet.localName === 'buChar') ch = bullet.getAttribute('char') || '•';
            else {
              for (let l = lvl + 1; l < counters.length; l++) counters[l] = 0;
              counters[lvl] = counters[lvl] ? counters[lvl] + 1 : num(attr(bullet, 'startAt', 1), 1);
              const ty = attr(bullet, 'type', 'arabicPeriod'), n = counters[lvl];
              ch = ty.startsWith('alphaLc') ? toAlpha(n, false) : ty.startsWith('alphaUc') ? toAlpha(n, true) : String(n);
              ch += ty.includes('ParenR') ? ')' : '.';
            }
            if (bullet.localName === 'buChar') { for (let l = lvl; l < counters.length; l++) counters[l] = 0; }
            g.font = firstSt.font; bu = { ch, st: firstSt };
          } else if (!bullet && hasText) { for (let l = lvl; l < counters.length; l++) counters[l] = 0; }

          const startFirst = bu ? marL : marL + indent, startRest = marL;
          const lines = []; let cur = { atoms: [], w: 0 };
          const pushLine = () => { lines.push(cur); cur = { atoms: [], w: 0 }; };
          for (const a of atoms) {
            if (a.br) { cur.atoms.push(a); pushLine(); continue; }
            const avail = availW - (lines.length === 0 ? startFirst : startRest);
            if (wrap && !a.sp && cur.w + a.w > avail && cur.atoms.some((x) => !x.sp)) { while (cur.atoms.length && cur.atoms[cur.atoms.length - 1].sp) cur.w -= cur.atoms.pop().w; pushLine(); }
            if (a.sp && cur.atoms.length === 0) continue;
            cur.atoms.push(a); cur.w += a.w;
          }
          pushLine();
          for (const ln of lines) { while (ln.atoms.length && ln.atoms[ln.atoms.length - 1].sp) ln.w -= ln.atoms.pop().w; }
          const basePx = firstSt.size;
          const before = pi === 0 ? 0 : sp('spcBef', basePx), after = sp('spcAft', basePx);
          total += before; const items = [];
          lines.forEach((ln, li) => {
            const size = Math.max(basePx * (ln.atoms.length ? 0 : 1), ...ln.atoms.map((a) => a.st.size));
            const lh = lnPts || size * 1.2 * lnPct;
            items.push({ ln, size, lh, x: li === 0 ? startFirst : startRest, bu: li === 0 ? bu : null, buX: marL + indent });
            total += lh;
          });
          total += after;
          out.push({ items, before, after, algn });
        });
        return { out, total };
      }
      let res = build(1);
      if (af) { let tries = 0, s = 1; while (res.total > availH && tries++ < 12 && s > 0.35) { s *= 0.92; res = build(s); } }
      let y = box.y + tIns + (anchor === 'ctr' ? (availH - res.total) / 2 : anchor === 'b' ? availH - res.total : 0);
      g.save(); g.textBaseline = 'alphabetic'; g.textAlign = 'left';
      for (const P of res.out) {
        y += P.before;
        for (const it of P.items) {
          const lw = availW - it.x; let x = box.x + lIns + it.x;
          if (P.algn === 'ctr') x += (lw - it.ln.w) / 2; else if (P.algn === 'r') x += lw - it.ln.w;
          const base = y + it.lh - it.size * 0.27;
          if (it.bu) { g.font = it.bu.st.font; g.fillStyle = it.bu.st.color; g.fillText(it.bu.ch, box.x + lIns + it.buX, base); }
          for (const a of it.ln.atoms) {
            if (a.br) continue;
            g.font = a.st.font; g.fillStyle = a.st.color; g.fillText(a.text, x, base);
            if (a.st.under) { g.fillRect(x, base + a.st.size * 0.08, a.w, Math.max(1, a.st.size * 0.06)); }
            x += a.w;
          }
          y += it.lh;
        }
        y += P.after;
      }
      g.restore();
    }

    return { count: slidePaths.length, render, notes, ratio: CX / CY };
  }

  window.PptxDoc = { open };
})();
