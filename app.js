'use strict';

/* ---------- Constantes y utilidades ---------- */
const S = 512;            // lado del sticker
const PAD = 64;           // margen visible alrededor del lienzo
const V = S + PAD * 2;
const MARGIN = 16;        // margen recomendado
const MAX_IMG = 1024;
const MAX_PACK = 30;
const WA_MAX = 100 * 1024;
const TG_MAX = 512 * 1024;
const BASE = 72;          // tamaño base de letra

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rad = (d) => (d * Math.PI) / 180;

function mkCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.filter((x) => x != null));
  return n;
}
let toastTimer;
function toast(msg, action) {
  const t = $('toast');
  // Un diálogo modal taparía el aviso: se muestra dentro de él.
  (document.querySelector('dialog[open]') || document.body).append(t);
  t.replaceChildren(msg);
  if (action) t.append(el('button', { className: 'btn', onclick: () => { t.hidden = true; action.run(); } }, action.label));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 15000 : 4000);
}

/* ---------- Estado e historial ---------- */
const FX0 = { outline: 8, outlineColor: '#ffffff', shadow: false };
let layers = [];
let fx = { ...FX0 };
let sel = null;           // id de la capa seleccionada
let nextId = 1;
let tool = 'mover';
let packId = null;        // sticker del pack que se está editando
let dirty = false;
const opts = { penColor: '#16211f', penSize: 12, brush: 36, brushMode: 'borrar', tol: 32 };

let history = [];
let hIndex = -1;
const snap = () => ({ layers: layers.map((l) => ({ ...l })), fx: { ...fx }, sel });

function commit() {
  history = history.slice(0, hIndex + 1);
  history.push(snap());
  if (history.length > 40) history.shift();
  hIndex = history.length - 1;
  dirty = layers.length > 0;
  syncUi();
}
function travel(step) {
  const s = history[hIndex + step];
  if (!s) return;
  hIndex += step;
  layers = s.layers.map((l) => ({ ...l }));
  fx = { ...s.fx };
  sel = s.sel;
  dirty = true;
  renderProps(); renderFx(); syncUi(); draw();
}
function resetHistory() {
  history = [snap()];
  hIndex = 0;
  dirty = false;
  renderProps(); renderFx(); syncUi(); draw();
}
const current = () => layers.find((l) => l.id === sel) || null;

/* ---------- Capas ---------- */
function addLayer(l) {
  const layer = { id: nextId++, x: S / 2, y: S / 2, scale: 1, rot: 0, flip: 1, opacity: 1, ...l };
  layers.push(layer);
  sel = layer.id;
  return layer;
}
function addText(text, extra = {}) {
  addLayer({
    type: 'text', text, font: 'Impact', color: '#ffffff', stroke: '#000000',
    sw: 6, curve: 0, y: S * 0.8, ...extra,
  });
  setTool('mover');
  commit(); draw();
}
const SHAPES = {
  bubble: 'Globo', heart: 'Corazón', star: 'Estrella', burst: 'Explosión', circle: 'Círculo', rounded: 'Cuadro',
};
function addShape(kind) {
  addLayer({ type: 'shape', kind, w: kind === 'bubble' ? 300 : 240, h: kind === 'bubble' ? 220 : 240, color: '#ffc933', stroke: '#16211f', sw: 6 });
  setTool('mover');
  commit(); draw();
}
function layerName(l) {
  if (l.type === 'text') return l.text.trim().replace(/\s+/g, ' ') || 'Texto vacío';
  if (l.type === 'image') return 'Imagen';
  if (l.type === 'shape') return SHAPES[l.kind];
  return 'Trazo';
}
function removeLayer(id) {
  layers = layers.filter((l) => l.id !== id);
  if (sel === id) sel = null;
  renderProps(); commit(); draw();
}
function duplicate() {
  const l = current();
  if (!l) return;
  addLayer({ ...l, id: nextId++, x: l.x + 24, y: l.y + 24 });
  renderProps(); commit(); draw();
}
function moveLayer(id, d) {
  const i = layers.findIndex((l) => l.id === id);
  const j = i + d;
  if (i < 0 || j < 0 || j >= layers.length) return;
  [layers[i], layers[j]] = [layers[j], layers[i]];
  commit(); draw();
}
function fitLayer(l) {
  const b = bounds(l);
  const c = Math.abs(Math.cos(rad(l.rot))), s = Math.abs(Math.sin(rad(l.rot)));
  const room = S - 2 * Math.max(MARGIN, fx.outline + (fx.shadow ? 12 : 2));
  l.scale = Math.min(room / (b.w * c + b.h * s), room / (b.w * s + b.h * c));
  l.x = l.y = S / 2;
}

/* ---------- Formas ---------- */
function shapePath(ctx, kind, w, h) {
  ctx.beginPath();
  if (kind === 'circle') {
    ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (kind === 'rounded') {
    ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) * 0.18);
  } else if (kind === 'heart') {
    ctx.moveTo(0, -h * 0.26);
    ctx.bezierCurveTo(-w * 0.12, -h * 0.56, -w * 0.5, -h * 0.54, -w * 0.5, -h * 0.15);
    ctx.bezierCurveTo(-w * 0.5, h * 0.14, -w * 0.2, h * 0.3, 0, h * 0.5);
    ctx.bezierCurveTo(w * 0.2, h * 0.3, w * 0.5, h * 0.14, w * 0.5, -h * 0.15);
    ctx.bezierCurveTo(w * 0.5, -h * 0.54, w * 0.12, -h * 0.56, 0, -h * 0.26);
  } else if (kind === 'star' || kind === 'burst') {
    const n = kind === 'star' ? 5 : 14, inner = kind === 'star' ? 0.24 : 0.38;
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? inner : 0.5, a = -Math.PI / 2 + (i * Math.PI) / n;
      ctx.lineTo(Math.cos(a) * r * w, Math.sin(a) * r * h);
    }
  } else if (kind === 'bubble') {
    const x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h * 0.3, r = h * 0.22;
    ctx.moveTo(x0 + r, y0);
    ctx.arcTo(x1, y0, x1, y1, r);
    ctx.arcTo(x1, y1, x0, y1, r);
    ctx.lineTo(-w * 0.06, y1);
    ctx.lineTo(-w * 0.3, h / 2);
    ctx.lineTo(-w * 0.24, y1);
    ctx.arcTo(x0, y1, x0, y0, r);
    ctx.arcTo(x0, y0, x1, y0, r);
  }
  ctx.closePath();
}

/* ---------- Texto ---------- */
const measure = mkCanvas(1, 1).getContext('2d');
const FONTS = {
  Impact: 'Impact', 'Arial Black': 'Arial Black', 'Comic Sans MS': 'Comic Sans', Bahnschrift: 'Bahnschrift',
  Georgia: 'Georgia', 'Segoe Script': 'Manuscrita', 'Courier New': 'Máquina de escribir',
};
const fontOf = (l) => `${l.font === 'Impact' || l.font === 'Arial Black' ? '' : 'bold '}${BASE}px "${l.font}", "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
const segmenter = new Intl.Segmenter('es', { granularity: 'grapheme' });

function textLayout(l) {
  measure.font = fontOf(l);
  const pad = l.sw * 2 + 8;
  if (!l.curve) {
    const lines = l.text.split('\n');
    const w = Math.max(20, ...lines.map((t) => measure.measureText(t).width));
    return { lines, w: w + pad, h: lines.length * BASE * 1.1 + pad };
  }
  const chars = [...segmenter.segment(l.text.replace(/\n/g, ' '))].map((s) => ({ t: s.segment, w: measure.measureText(s.segment).width }));
  const total = Math.max(20, chars.reduce((a, c) => a + c.w, 0));
  const R = total / Math.abs(rad(l.curve)), dir = Math.sign(l.curve);
  let s = -total / 2, minX = 0, maxX = 0, minY = Infinity, maxY = -Infinity;
  for (const c of chars) {
    const a = (s + c.w / 2) / R;
    s += c.w;
    c.x = R * Math.sin(a);
    c.y = dir * (R - R * Math.cos(a));
    c.a = dir * a;
    const hx = (Math.abs(Math.cos(a)) * c.w + Math.abs(Math.sin(a)) * BASE) / 2;
    const hy = (Math.abs(Math.sin(a)) * c.w + Math.abs(Math.cos(a)) * BASE * 1.1) / 2;
    minX = Math.min(minX, c.x - hx); maxX = Math.max(maxX, c.x + hx);
    minY = Math.min(minY, c.y - hy); maxY = Math.max(maxY, c.y + hy);
  }
  if (!chars.length) { minY = -BASE / 2; maxY = BASE / 2; }
  return { chars, cy: (minY + maxY) / 2, w: Math.max(maxX, -minX) * 2 + pad, h: maxY - minY + pad };
}
function drawText(ctx, l) {
  const t = textLayout(l);
  ctx.font = fontOf(l);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = l.sw * 2;
  ctx.strokeStyle = l.stroke;
  ctx.fillStyle = l.color;
  const each = (fn) => {
    if (t.lines) {
      t.lines.forEach((s, i) => fn(s, 0, (i - (t.lines.length - 1) / 2) * BASE * 1.1));
    } else {
      for (const c of t.chars) {
        ctx.save();
        ctx.translate(c.x, c.y - t.cy);
        ctx.rotate(c.a);
        fn(c.t, 0, 0);
        ctx.restore();
      }
    }
  };
  if (l.sw > 0) each((s, x, y) => ctx.strokeText(s, x, y));
  each((s, x, y) => ctx.fillText(s, x, y));
}

/* ---------- Dibujo ---------- */
function bounds(l) {
  if (l.type === 'text') return textLayout(l);
  if (l.type === 'image' && l.mask) { const s = Math.min(l.w, l.h); return { w: s, h: s }; }
  return { w: l.w, h: l.h };
}
function tracePoints(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 1) ctx.lineTo(pts[0].x + 0.01, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
  }
  if (pts.length > 1) ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
}
function drawLayer(ctx, l) {
  ctx.save();
  ctx.globalAlpha = l.opacity;
  ctx.translate(l.x, l.y);
  ctx.rotate(rad(l.rot));
  ctx.scale(l.scale * l.flip, l.scale);
  if (l.type === 'image') {
    if (l.mask) { const b = bounds(l); shapePath(ctx, l.mask, b.w, b.h); ctx.clip(); }
    ctx.drawImage(l.bmp, -l.w / 2, -l.h / 2);
  } else if (l.type === 'text') {
    drawText(ctx, l);
  } else if (l.type === 'shape') {
    shapePath(ctx, l.kind, l.w, l.h);
    ctx.lineJoin = 'round';
    if (l.sw > 0) { ctx.lineWidth = l.sw * 2; ctx.strokeStyle = l.stroke; ctx.stroke(); }
    ctx.fillStyle = l.color;
    ctx.fill();
  } else if (l.type === 'draw') {
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.lineWidth = l.sw;
    ctx.strokeStyle = l.color;
    tracePoints(ctx, l.pts);
    ctx.stroke();
  }
  ctx.restore();
}
const comp = mkCanvas(S, S), sil = mkCanvas(S, S), out = mkCanvas(S, S);

/** Compone todas las capas con contorno y sombra; devuelve un canvas de 512×512. */
function compose() {
  const c = comp.getContext('2d');
  c.clearRect(0, 0, S, S);
  for (const l of layers) drawLayer(c, l);
  if (stroke) drawLayer(c, stroke);

  const o = out.getContext('2d');
  o.clearRect(0, 0, S, S);
  if (fx.outline > 0) {
    const s = sil.getContext('2d');
    s.globalCompositeOperation = 'source-over';
    s.clearRect(0, 0, S, S);
    s.drawImage(comp, 0, 0);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = fx.outlineColor;
    s.fillRect(0, 0, S, S);
    // Dilatación: la silueta repetida en anillos concéntricos.
    for (let r = fx.outline; r > 0; r -= 6) {
      const n = Math.max(12, Math.ceil(r * 2.5));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        o.drawImage(sil, Math.cos(a) * r, Math.sin(a) * r);
      }
    }
  }
  o.drawImage(comp, 0, 0);
  if (fx.shadow) {
    const s = sil.getContext('2d');
    s.globalCompositeOperation = 'source-over';
    s.clearRect(0, 0, S, S);
    s.save();
    s.shadowColor = 'rgba(0,0,0,.45)';
    s.shadowBlur = 10;
    s.shadowOffsetY = 4;
    s.drawImage(out, 0, 0);
    s.restore();
    return sil;
  }
  return out;
}

const view = $('view');
const checker = (() => {
  const c = mkCanvas(32, 32), x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 32, 32);
  x.fillStyle = '#e3e9e5'; x.fillRect(0, 0, 16, 16); x.fillRect(16, 16, 16, 16);
  return c;
})();
let frame = 0;
let guides = { x: false, y: false };
let hover = null;
function draw() {
  if (!frame) frame = requestAnimationFrame(paint);
}
function handles(l) {
  const b = bounds(l), k = V / (view.clientWidth || V);
  const hw = (b.w * l.scale) / 2, hh = (b.h * l.scale) / 2, a = rad(l.rot);
  const at = (x, y) => ({ x: l.x + x * Math.cos(a) - y * Math.sin(a), y: l.y + x * Math.sin(a) + y * Math.cos(a) });
  return { box: [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)], top: at(0, -hh), rot: at(0, -hh - 28 * k), k };
}
function paint() {
  frame = 0;
  const px = Math.max(1, Math.round(view.clientWidth * (window.devicePixelRatio || 1)));
  if (view.width !== px) view.width = view.height = px;
  const ctx = view.getContext('2d');
  ctx.setTransform(px / V, 0, 0, px / V, 0, 0);
  ctx.clearRect(0, 0, V, V);
  ctx.translate(PAD, PAD);
  ctx.fillStyle = ctx.createPattern(checker, 'repeat');
  ctx.fillRect(0, 0, S, S);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(compose(), 0, 0);

  const k = V / (view.clientWidth || V);
  ctx.lineWidth = 1.5 * k;
  ctx.strokeStyle = '#d6336c';
  if (guides.x) { ctx.beginPath(); ctx.moveTo(S / 2, 0); ctx.lineTo(S / 2, S); ctx.stroke(); }
  if (guides.y) { ctx.beginPath(); ctx.moveTo(0, S / 2); ctx.lineTo(S, S / 2); ctx.stroke(); }

  const l = current();
  if (l && tool === 'mover') {
    const h = handles(l);
    const line = () => {
      ctx.beginPath();
      h.box.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.closePath();
      ctx.moveTo(h.top.x, h.top.y);
      ctx.lineTo(h.rot.x, h.rot.y);
      ctx.stroke();
    };
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4 * k; line();
    ctx.strokeStyle = '#16211f'; ctx.lineWidth = 1.5 * k; line();
    for (const p of [...h.box, h.rot]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7 * k, 0, Math.PI * 2);
      ctx.fillStyle = p === h.rot ? '#ffffff' : '#ffc933';
      ctx.fill();
      ctx.stroke();
    }
  }
  if (hover && (tool === 'borrador' || tool === 'lapiz')) {
    ctx.beginPath();
    ctx.arc(hover.x, hover.y, (tool === 'lapiz' ? opts.penSize : opts.brush) / 2, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3 * k; ctx.stroke();
    ctx.strokeStyle = '#16211f'; ctx.lineWidth = 1.2 * k; ctx.stroke();
  }
  $('empty').hidden = layers.length > 0 || !!stroke || tool === 'lapiz';
}
new ResizeObserver(draw).observe(view);

/* ---------- Edición de píxeles ---------- */
function toLocal(l, p) {
  const a = -rad(l.rot), dx = p.x - l.x, dy = p.y - l.y;
  return {
    x: (dx * Math.cos(a) - dy * Math.sin(a)) / (l.scale * l.flip),
    y: (dx * Math.sin(a) + dy * Math.cos(a)) / l.scale,
  };
}
function hit(l, p) {
  const q = toLocal(l, p), b = bounds(l);
  return Math.abs(q.x) <= b.w / 2 && Math.abs(q.y) <= b.h / 2;
}
const cloneCanvas = (c) => {
  const n = mkCanvas(c.width, c.height);
  n.getContext('2d').drawImage(c, 0, 0);
  return n;
};
function brushSegment(l, a, b) {
  const p = toLocal(l, a), q = toLocal(l, b);
  const seg = (ctx) => {
    ctx.lineCap = 'round';
    ctx.lineWidth = opts.brush / l.scale;
    ctx.beginPath();
    ctx.moveTo(p.x + l.w / 2, p.y + l.h / 2);
    ctx.lineTo(q.x + l.w / 2 + 0.01, q.y + l.h / 2);
    ctx.stroke();
  };
  const ctx = l.bmp.getContext('2d');
  ctx.save();
  if (opts.brushMode === 'borrar') {
    ctx.globalCompositeOperation = 'destination-out';
    seg(ctx);
  } else {
    const t = mkCanvas(l.w, l.h), x = t.getContext('2d');
    seg(x);
    x.globalCompositeOperation = 'source-in';
    x.drawImage(l.orig, 0, 0);
    ctx.drawImage(t, 0, 0);
  }
  ctx.restore();
}

/** Borra la zona conectada a las semillas cuyo color se parece a ref. */
function floodErase(l, seeds, ref) {
  const { w, h } = l;
  const bmp = cloneCanvas(l.bmp), ctx = bmp.getContext('2d');
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  const tol = opts.tol * 2.2;
  const dist = (i) => Math.hypot(d[i * 4] - ref[0], d[i * 4 + 1] - ref[1], d[i * 4 + 2] - ref[2]);
  const seen = new Uint8Array(w * h); // 1 = borrar
  const stack = [];
  const push = (i) => {
    if (seen[i]) return;
    if (d[i * 4 + 3] === 0 || dist(i) <= tol) { seen[i] = 1; stack.push(i); }
  };
  seeds.forEach(push);
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  let count = 0;
  for (let i = 0; i < seen.length; i++) {
    if (seen[i]) {
      if (d[i * 4 + 3]) count++;
      d[i * 4 + 3] = 0;
      continue;
    }
    // Suaviza el borde del recorte.
    const x = i % w;
    if ((x > 0 && seen[i - 1]) || (x < w - 1 && seen[i + 1]) || (i >= w && seen[i - w]) || (i < w * (h - 1) && seen[i + w])) {
      d[i * 4 + 3] *= clamp((dist(i) - tol) / (tol * 0.6 + 1), 0.25, 1);
    }
  }
  if (!count) return 0;
  ctx.putImageData(img, 0, 0);
  l.bmp = bmp;
  return count / (w * h);
}
function wand(l, p) {
  const q = toLocal(l, p), x = Math.floor(q.x + l.w / 2), y = Math.floor(q.y + l.h / 2);
  if (x < 0 || y < 0 || x >= l.w || y >= l.h) return;
  const c = l.bmp.getContext('2d').getImageData(x, y, 1, 1).data;
  if (!c[3]) return;
  if (floodErase(l, [y * l.w + x], c)) { commit(); draw(); }
}
/** Quita el fondo a partir del color dominante del borde. Devuelve la fracción borrada. */
function removeBackground(l) {
  const { w, h } = l, d = l.bmp.getContext('2d').getImageData(0, 0, w, h).data;
  const edge = [];
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) edge.push(y * w, y * w + w - 1);
  const bins = new Map();
  let clear = 0;
  for (const i of edge) {
    if (d[i * 4 + 3] < 128) { clear++; continue; }
    const key = (d[i * 4] >> 5) + '-' + (d[i * 4 + 1] >> 5) + '-' + (d[i * 4 + 2] >> 5);
    const b = bins.get(key) || [0, 0, 0, 0];
    b[0] += d[i * 4]; b[1] += d[i * 4 + 1]; b[2] += d[i * 4 + 2]; b[3]++;
    bins.set(key, b);
  }
  if (clear > edge.length / 2) return 0; // el fondo ya es transparente
  const best = [...bins.values()].sort((a, b) => b[3] - a[3])[0];
  return best ? floodErase(l, edge, best.slice(0, 3).map((v) => v / best[3])) : 0;
}
function autoRemove(l) {
  if (!removeBackground(l)) { toast('No encontré un fondo de color uniforme. Prueba la varita o el borrador.'); return; }
  commit(); draw();
}

/* ---------- Puntero ---------- */
let drag = null;
let stroke = null;        // trazo de lápiz en curso
const pos = (e) => {
  const r = view.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * V - PAD, y: ((e.clientY - r.top) / r.height) * V - PAD };
};
const near = (a, b, d) => Math.hypot(a.x - b.x, a.y - b.y) <= d;

function targetImage(p) {
  const c = current();
  if (c && c.type === 'image') return c;
  const l = [...layers].reverse().find((x) => x.type === 'image' && hit(x, p));
  if (l) { sel = l.id; syncUi(); } else toast('Primero añade una imagen.');
  return l;
}
view.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || drag || stroke) return;
  const p = pos(e);
  try { view.setPointerCapture(e.pointerId); } catch { /* evento sintético */ }
  if (tool === 'lapiz') {
    stroke = { type: 'draw', x: 0, y: 0, scale: 1, rot: 0, flip: 1, opacity: 1, sw: opts.penSize, color: opts.penColor, pts: [p] };
    draw();
    return;
  }
  if (tool === 'borrador') {
    const l = targetImage(p);
    if (!l) return;
    l.bmp = cloneCanvas(l.bmp);
    drag = { mode: 'brush', l, last: p };
    brushSegment(l, p, p);
    draw();
    return;
  }
  if (tool === 'varita') {
    const l = targetImage(p);
    if (l) wand(l, p);
    return;
  }
  const c = current();
  if (c) {
    const h = handles(c), reach = (e.pointerType === 'touch' ? 22 : 13) * h.k;
    if (near(p, h.rot, reach)) {
      drag = { mode: 'rot', l: c, a0: Math.atan2(p.y - c.y, p.x - c.x), r0: c.rot };
      return;
    }
    if (h.box.some((q) => near(p, q, reach))) {
      drag = { mode: 'scale', l: c, d0: Math.hypot(p.x - c.x, p.y - c.y), s0: c.scale };
      return;
    }
  }
  const l = [...layers].reverse().find((x) => hit(x, p));
  if ((l ? l.id : null) !== sel) {
    sel = l ? l.id : null;
    renderProps(); syncUi();
  }
  if (l) drag = { mode: 'move', l, p0: p, x0: l.x, y0: l.y };
  draw();
});
view.addEventListener('pointermove', (e) => {
  const p = pos(e);
  hover = p;
  if (stroke) {
    if (!near(stroke.pts[stroke.pts.length - 1], p, 1.5)) stroke.pts.push(p);
  } else if (drag) {
    const { l } = drag;
    if (drag.mode === 'brush') {
      brushSegment(l, drag.last, p);
      drag.last = p;
    } else {
      if (drag.mode === 'move') {
        l.x = drag.x0 + p.x - drag.p0.x;
        l.y = drag.y0 + p.y - drag.p0.y;
        guides = { x: Math.abs(l.x - S / 2) < 6, y: Math.abs(l.y - S / 2) < 6 };
        if (guides.x) l.x = S / 2;
        if (guides.y) l.y = S / 2;
      } else if (drag.mode === 'scale') {
        l.scale = clamp((drag.s0 * Math.hypot(p.x - l.x, p.y - l.y)) / Math.max(1, drag.d0), 0.05, 10);
      } else {
        let r = drag.r0 + ((Math.atan2(p.y - l.y, p.x - l.x) - drag.a0) * 180) / Math.PI;
        r = ((((r + 180) % 360) + 360) % 360) - 180;
        const q = Math.round(r / 45) * 45;
        l.rot = Math.abs(r - q) < 4 ? q : r;
      }
      drag.moved = true;
      refreshFields();
    }
  } else if (tool !== 'borrador' && tool !== 'lapiz') {
    return;
  }
  draw();
});
function endDrag() {
  if (stroke) {
    const s = stroke;
    stroke = null;
    const xs = s.pts.map((q) => q.x), ys = s.pts.map((q) => q.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    addLayer({ ...s, x: cx, y: cy, w: x1 - x0 + s.sw, h: y1 - y0 + s.sw, pts: s.pts.map((q) => ({ x: q.x - cx, y: q.y - cy })) });
    commit();
  } else if (drag) {
    const changed = drag.moved || drag.mode === 'brush';
    drag = null;
    guides = { x: false, y: false };
    if (changed) commit();
  }
  draw();
}
view.addEventListener('pointerup', endDrag);
view.addEventListener('pointercancel', endDrag);
view.addEventListener('pointerleave', () => { hover = null; draw(); });
view.addEventListener('dblclick', () => {
  const l = current();
  if (l && l.type === 'text' && tool === 'mover') $('txt')?.focus();
});
let wheelTimer;
view.addEventListener('wheel', (e) => {
  const l = current();
  if (!l || tool !== 'mover') return;
  e.preventDefault();
  l.scale = clamp(l.scale * Math.exp(-e.deltaY * 0.001), 0.05, 10);
  refreshFields(); draw();
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(commit, 300);
}, { passive: false });

/* ---------- Panel de propiedades ---------- */
let live = [];            // funciones que resincronizan los controles
const refreshFields = () => live.forEach((f) => f());

function slider(label, get, set, min, max, step = 1, unit = '', done = commit) {
  const o = el('output');
  const input = el('input', { type: 'range', min, max, step });
  const sync = () => { input.value = get(); o.textContent = Math.round(get()) + unit; };
  sync();
  input.addEventListener('input', () => { set(+input.value); o.textContent = Math.round(get()) + unit; draw(); });
  input.addEventListener('change', done);
  live.push(sync);
  return el('label', { className: 'field' }, el('span', {}, label), input, o);
}
function color(label, get, set, done = commit) {
  const input = el('input', { type: 'color', value: get() });
  input.addEventListener('input', () => { set(input.value); draw(); });
  input.addEventListener('change', done);
  return el('label', { className: 'field wide' }, el('span', {}, label), input);
}
function choice(label, options, get, set) {
  const s = el('select', { onchange: () => { set(s.value); commit(); draw(); } },
    ...Object.entries(options).map(([v, t]) => el('option', { value: v }, t)));
  s.value = get();
  return el('label', { className: 'field wide' }, el('span', {}, label), s);
}
const nop = () => {};
const button = (label, run, cls = '') => el('button', { className: 'btn ' + cls, onclick: run }, label);
const row = (...b) => el('div', { className: 'row' }, ...b);

const EMOJI = '😂 🤣 😍 🥰 😎 🤔 😭 😡 🥳 😴 🙄 🤯 😱 🤡 💀 👻 👍 👎 👏 🙏 💪 🤝 👀 🔥 ❤️ 💔 💯 ✨ 🎉 ⚡ ☕ 🍕 🍺 🐶 🐱 🐸'.split(' ');
const PRESETS = {
  Meme: { font: 'Impact', color: '#ffffff', stroke: '#000000', sw: 6 },
  Cómic: { font: 'Comic Sans MS', color: '#ffc933', stroke: '#16211f', sw: 7 },
  Grito: { font: 'Arial Black', color: '#ff3b30', stroke: '#ffffff', sw: 7 },
  Carta: { font: 'Segoe Script', color: '#16211f', stroke: '#ffffff', sw: 5 },
};

function renderProps() {
  live = [];
  const box = $('props');
  const l = current();
  const kids = [];
  const title = (t) => kids.push(el('h2', {}, t));

  if (tool === 'emoji') {
    title('Emojis');
    kids.push(el('div', { className: 'grid-pick' }, ...EMOJI.map((e) =>
      el('button', { 'aria-label': 'Añadir ' + e, onclick: () => addText(e, { sw: 0, scale: 2.2, y: S / 2 }) }, e))));
  } else if (tool === 'formas') {
    title('Formas');
    kids.push(row(...Object.entries(SHAPES).map(([k, n]) => button(n, () => addShape(k)))));
  } else if (tool === 'lapiz') {
    title('Lápiz');
    kids.push(color('Color', () => opts.penColor, (v) => { opts.penColor = v; }, nop));
    kids.push(slider('Grosor', () => opts.penSize, (v) => { opts.penSize = v; }, 2, 60, 1, '', nop));
  } else if (tool === 'borrador') {
    title('Borrador de imagen');
    const mode = (v, n) => {
      const b = button(n, () => { opts.brushMode = v; renderProps(); });
      b.setAttribute('aria-pressed', opts.brushMode === v);
      return b;
    };
    kids.push(row(mode('borrar', 'Borrar'), mode('restaurar', 'Restaurar')));
    kids.push(slider('Tamaño', () => opts.brush, (v) => { opts.brush = v; }, 4, 140, 1, '', nop));
    kids.push(el('p', { className: 'hint' }, '«Restaurar» recupera las partes borradas de la imagen.'));
  } else if (tool === 'varita') {
    title('Varita');
    kids.push(slider('Tolerancia', () => opts.tol, (v) => { opts.tol = v; }, 2, 100, 1, '', nop));
    kids.push(el('p', { className: 'hint' }, 'Haz clic en un color de la imagen para borrarlo. Sube la tolerancia si quedan restos.'));
  } else if (!l) {
    title('Propiedades');
    kids.push(el('p', { className: 'hint' }, 'Selecciona algo en el lienzo para editarlo.'));
  } else {
    title(l.type === 'text' ? 'Texto' : l.type === 'image' ? 'Imagen' : l.type === 'shape' ? 'Forma' : 'Trazo');
    // Los controles buscan la capa por id: deshacer reemplaza los objetos.
    const g = (k) => () => current()?.[k] ?? 0;
    const s = (k) => (v) => { const c = current(); if (c) c[k] = v; };
    if (l.type === 'text') {
      kids.push(el('textarea', {
        id: 'txt', value: l.text, rows: 2, 'aria-label': 'Contenido del texto',
        oninput: (e) => { s('text')(e.target.value); draw(); }, onchange: commit,
      }));
      kids.push(row(...Object.entries(PRESETS).map(([n, p]) => button(n, () => { Object.assign(current(), p); renderProps(); commit(); draw(); }))));
      kids.push(choice('Letra', FONTS, g('font'), s('font')));
      kids.push(color('Relleno', g('color'), s('color')));
      kids.push(color('Borde', g('stroke'), s('stroke')));
      kids.push(slider('Grosor', g('sw'), s('sw'), 0, 20));
      kids.push(slider('Curva', g('curve'), s('curve'), -300, 300, 5, '°'));
    }
    if (l.type === 'image') {
      kids.push(row(button('Quitar fondo', () => autoRemove(current())),
        button('Imagen original', () => { const c = current(); c.bmp = c.orig; commit(); draw(); }),
        button('Separar en varios…', guard(splitCurrent))));
      kids.push(slider('Tolerancia', () => opts.tol, (v) => { opts.tol = v; }, 2, 100, 1, '', nop));
      kids.push(choice('Recorte', { '': 'Sin recorte', circle: 'Círculo', rounded: 'Cuadro redondeado', heart: 'Corazón', star: 'Estrella', burst: 'Explosión' }, () => current()?.mask || '', s('mask')));
    }
    if (l.type === 'shape') {
      kids.push(color('Relleno', g('color'), s('color')));
      kids.push(color('Borde', g('stroke'), s('stroke')));
      kids.push(slider('Grosor', g('sw'), s('sw'), 0, 20));
    }
    if (l.type === 'draw') kids.push(color('Color', g('color'), s('color')));
    kids.push(slider('Tamaño', () => (current()?.scale ?? 1) * 100, (v) => s('scale')(v / 100), 5, 400, 1, '%'));
    kids.push(slider('Giro', g('rot'), s('rot'), -180, 180, 1, '°'));
    kids.push(slider('Opacidad', () => (current()?.opacity ?? 1) * 100, (v) => s('opacity')(v / 100), 5, 100, 1, '%'));
    kids.push(row(
      button('Ajustar', () => { fitLayer(current()); refreshFields(); commit(); draw(); }),
      button('Voltear', () => { current().flip *= -1; commit(); draw(); }),
      button('Duplicar', duplicate),
      button('Eliminar', () => removeLayer(sel), 'danger'),
    ));
  }
  box.replaceChildren(...kids);
}
function renderFx() {
  const shadow = el('input', { type: 'checkbox', checked: fx.shadow, onchange: () => { fx.shadow = shadow.checked; commit(); draw(); } });
  const keep = live;
  live = [];
  $('fx').replaceChildren(
    el('h2', {}, 'Contorno del sticker'),
    slider('Grosor', () => fx.outline, (v) => { fx.outline = v; }, 0, 30),
    color('Color', () => fx.outlineColor, (v) => { fx.outlineColor = v; }),
    el('label', { className: 'field wide' }, el('span', {}, 'Sombra'), shadow),
  );
  live = keep;
}
function syncUi() {
  $('undo').disabled = hIndex <= 0;
  $('redo').disabled = hIndex >= history.length - 1;
  $('save-pack').disabled = $('open-export').disabled = !layers.length;
  $('save-pack').textContent = packId ? 'Actualizar en el pack' : 'Guardar en el pack';
  const list = [...layers].reverse().map((l, i) => {
    const mini = (t, label, run, disabled = false) => el('button', { className: 'mini', title: label, 'aria-label': `${label}: ${layerName(l)}`, disabled, onclick: run }, t);
    return el('li', { className: l.id === sel ? 'on' : '' },
      el('button', { className: 'name', onclick: () => { sel = l.id; setTool('mover'); syncUi(); } }, layerName(l)),
      mini('↑', 'Subir', () => moveLayer(l.id, 1), i === 0),
      mini('↓', 'Bajar', () => moveLayer(l.id, -1), i === layers.length - 1),
      mini('×', 'Eliminar', () => removeLayer(l.id)));
  });
  $('layers').replaceChildren(...(list.length ? list : [el('li', { className: 'hint' }, 'Aún no hay capas.')]));
}

/* ---------- Herramientas ---------- */
const TOOLS = [
  ['mover', 'Mover', '<path d="M5 3l14 8-6 2-2 6z"/>'],
  ['imagen', 'Imagen', '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-4 3 2 4-5 5 6"/>'],
  ['texto', 'Texto', '<path d="M5 7V4h14v3M12 4v16M9 20h6"/>'],
  ['emoji', 'Emoji', '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1.8 2.3 5.200 2.3 7 0M9 9.500v.1M15 9.500v.1"/>'],
  ['formas', 'Formas', '<rect x="3" y="11" width="10" height="10" rx="1"/><circle cx="15.500" cy="8.500" r="5.500"/>'],
  ['lapiz', 'Lápiz', '<path d="M4 20l1-5L16 4l4 4L9 19zM13.500 6.500l4 4"/>'],
  ['borrador', 'Borrador', '<path d="M8 20l-5-5L14 4l7 7-9 9zM8.500 9.500l7 7M8 20h13"/>'],
  ['varita', 'Varita', '<path d="M4 20L15 9M17 3v4M15 5h4M20 11v3M18.500 12.500h3M10 3v3M8.500 4.500h3"/>'],
];
const parser = new DOMParser();
for (const [id, label, path] of TOOLS) {
  const svg = parser.parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`, 'image/svg+xml').documentElement;
  const b = el('button', { onclick: () => setTool(id) }, document.importNode(svg, true), label);
  b.dataset.tool = id;
  $('tools').append(b);
}
function setTool(id) {
  if (id === 'imagen') { $('file').click(); return; }
  if (id === 'texto') {
    addText('TU TEXTO');
    $('txt').focus(); $('txt').select();
    return;
  }
  tool = id;
  for (const b of $('tools').children) b.setAttribute('aria-pressed', b.dataset.tool === id);
  view.style.cursor = id === 'mover' ? 'default' : id === 'varita' ? 'crosshair' : id === 'lapiz' || id === 'borrador' ? 'none' : 'default';
  renderProps(); draw();
}

/* ---------- Separar una imagen en varios stickers ---------- */
const MAX_SHEET = 2048;
const LOW = 400;          // resolución a la que se buscan los diseños

/** Busca grupos de píxeles visibles; gap une las partes que están cerca. */
function findParts(cut, gap) {
  const k = Math.min(1, LOW / Math.max(cut.width, cut.height));
  const w = Math.max(1, Math.round(cut.width * k)), h = Math.max(1, Math.round(cut.height * k)), n = w * h;
  const c = mkCanvas(w, h), x = c.getContext('2d');
  x.drawImage(cut, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const fg = new Uint8Array(n);
  for (let i = 0; i < n; i++) fg[i] = d[i * 4 + 3] > 40 ? 1 : 0;

  // Dilatación horizontal y luego vertical.
  const r = Math.round(gap / 2);
  const spread = (src, len, lines, step, jump) => {
    const dst = new Uint8Array(n);
    for (let a = 0; a < lines; a++) {
      let last = -Infinity;
      for (let b = 0; b < len; b++) { const i = a * jump + b * step; if (src[i]) last = b; if (b - last <= r) dst[i] = 1; }
      last = Infinity;
      for (let b = len - 1; b >= 0; b--) { const i = a * jump + b * step; if (src[i]) last = b; if (last - b <= r) dst[i] = 1; }
    }
    return dst;
  };
  const fat = spread(spread(fg, w, h, 1, w), h, w, w, 1);

  const label = new Int32Array(n);
  let comps = [];
  for (let s = 0; s < n; s++) {
    if (!fat[s] || label[s]) continue;
    const p = { ids: [comps.length + 1], area: 0, x0: w, y0: h, x1: -1, y1: -1 };
    const stack = [s];
    label[s] = p.ids[0];
    while (stack.length) {
      const i = stack.pop(), px = i % w, py = (i - px) / w;
      if (fg[i]) {
        p.area++;
        p.x0 = Math.min(p.x0, px); p.x1 = Math.max(p.x1, px);
        p.y0 = Math.min(p.y0, py); p.y1 = Math.max(p.y1, py);
      }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = px + dx, qy = py + dy, q = qy * w + qx;
        if (qx >= 0 && qy >= 0 && qx < w && qy < h && fat[q] && !label[q]) { label[q] = p.ids[0]; stack.push(q); }
      }
    }
    comps.push(p);
  }

  // Los fragmentos pequeños se unen al diseño más cercano; el ruido suelto se descarta.
  const biggest = Math.max(0, ...comps.map((p) => p.area));
  const big = comps.filter((p) => p.area >= biggest * 0.1 && p.area > n * 0.001);
  const away = (a, b) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
  const merge = (into, p) => {
    into.ids.push(...p.ids); into.area += p.area;
    into.x0 = Math.min(into.x0, p.x0); into.y0 = Math.min(into.y0, p.y0);
    into.x1 = Math.max(into.x1, p.x1); into.y1 = Math.max(into.y1, p.y1);
  };
  const homes = comps.filter((p) => !big.includes(p)).map((p) => {
    const home = big.map((b) => [away(p, b), b]).sort((a, b) => a[0] - b[0])[0];
    return home && home[0] <= Math.max(w, h) * 0.06 ? [home[1], p] : null;
  });
  for (const m of homes) if (m) merge(...m);

  // Orden de lectura: por filas y de izquierda a derecha.
  const rows = [];
  for (const p of big.sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)) {
    const mid = (p.y0 + p.y1) / 2, last = rows[rows.length - 1];
    if (last && mid < last[0].y1 && mid > last[0].y0) last.push(p); else rows.push([p]);
  }
  return {
    label, w, h,
    parts: rows.flatMap((q) => q.sort((a, b) => a.x0 - b.x0)).map((p) => ({
      ids: new Set(p.ids),
      x: p.x0 / w, y: p.y0 / h, w: (p.x1 + 1 - p.x0) / w, h: (p.y1 + 1 - p.y0) / h,
    })),
  };
}
/** Recorta una parte; con mapa de etiquetas borra lo que pertenece a los vecinos. */
function cropPart(src, part, map, max) {
  const pad = map ? 3 / Math.max(map.w, map.h) * Math.max(src.width, src.height) : 0;
  const x = Math.max(0, Math.floor(part.x * src.width - pad)), y = Math.max(0, Math.floor(part.y * src.height - pad));
  const w = Math.max(1, Math.min(src.width, Math.ceil((part.x + part.w) * src.width + pad)) - x);
  const h = Math.max(1, Math.min(src.height, Math.ceil((part.y + part.h) * src.height + pad)) - y);
  const k = Math.min(1, max / Math.max(w, h));
  const c = mkCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))), ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  if (map) {
    const img = ctx.getImageData(0, 0, c.width, c.height);
    for (let j = 0; j < c.height; j++) {
      const ly = Math.min(map.h - 1, Math.floor(((y + (j + 0.5) / k) / src.height) * map.h));
      for (let i = 0; i < c.width; i++) {
        const lx = Math.min(map.w - 1, Math.floor(((x + (i + 0.5) / k) / src.width) * map.w));
        const id = map.label[ly * map.w + lx];
        if (id && !part.ids.has(id)) img.data[(j * c.width + i) * 4 + 3] = 0;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  return c;
}
function prepareSheet(src) {
  const l = { bmp: src, w: src.width, h: src.height };
  removeBackground(l);
  return { src, cut: l.bmp };
}

/** Muestra el diálogo. Resuelve con 'one', null (cancelado) o los recortes elegidos. */
function askSplit(sheet, allowOne, room) {
  const dlg = $('split');
  let parts = [], map = null, off = new Set();
  $('split-one').hidden = !allowOne;
  $('split-mode').value = 'auto';
  $('split-bg').checked = true;
  $('split-gap').value = 4;

  const source = () => ($('split-bg').checked ? sheet.cut : sheet.src);
  const crop = (p, max) => {
    if (map || !$('split-bg').checked) return cropPart(source(), p, $('split-bg').checked ? map : null, max);
    // En cuadrícula cada celda puede tener su propio fondo.
    const c = cropPart(sheet.src, p, null, max);
    const l = { bmp: c, w: c.width, h: c.height };
    removeBackground(l);
    return l.bmp;
  };
  const status = () => {
    const n = parts.length - off.size;
    $('split-go').disabled = !n || n > room;
    $('split-go').textContent = n === 1 ? 'Crear 1 sticker' : `Crear ${n} stickers`;
    $('split-msg').textContent = n > room
      ? `En el pack caben ${room} stickers más. Desmarca algunos o quita stickers del pack.`
      : parts.length ? 'Pulsa un resultado para incluirlo o quitarlo.' : 'No encontré diseños separados. Prueba con la cuadrícula.';
    const v = $('split-view'), k = Math.min(1, 900 / Math.max(sheet.src.width, sheet.src.height));
    v.width = Math.round(sheet.src.width * k); v.height = Math.round(sheet.src.height * k);
    const x = v.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, v.width, v.height);
    x.drawImage(sheet.src, 0, 0, v.width, v.height);
    const u = Math.max(v.width, v.height) / 450;
    parts.forEach((p, i) => {
      if (off.has(i)) return;
      x.lineWidth = 2 * u; x.strokeStyle = '#0f5c57';
      x.strokeRect(p.x * v.width, p.y * v.height, p.w * v.width, p.h * v.height);
      const cx = p.x * v.width + 11 * u, cy = p.y * v.height + 11 * u;
      x.fillStyle = '#ffc933'; x.beginPath(); x.arc(cx, cy, 10 * u, 0, 7); x.fill();
      x.fillStyle = '#16211f'; x.font = `bold ${13 * u}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(i + 1, cx, cy);
    });
  };
  const update = () => {
    const grid = $('split-mode').value === 'grid';
    for (const f of dlg.querySelectorAll('[data-for]')) f.hidden = f.dataset.for !== $('split-mode').value;
    for (const id of ['split-gap', 'split-cols', 'split-rows']) $(id + '-out').textContent = $(id).value;
    off = new Set();
    if (grid) {
      const cols = +$('split-cols').value, rows = +$('split-rows').value;
      map = null;
      parts = Array.from({ length: cols * rows }, (_, i) => ({ x: (i % cols) / cols, y: Math.floor(i / cols) / rows, w: 1 / cols, h: 1 / rows }));
    } else {
      map = findParts(sheet.cut, +$('split-gap').value);
      parts = map.parts;
    }
    $('split-thumbs').replaceChildren(...parts.map((p, i) => {
      const mini = crop(p, 140);
      // Las celdas vacías de la cuadrícula empiezan desmarcadas.
      const px = mini.getContext('2d').getImageData(0, 0, mini.width, mini.height).data;
      if (!px.some((v, j) => j % 4 === 3 && v > 40)) off.add(i);
      const b = el('button', { 'aria-label': `Diseño ${i + 1}`, 'aria-pressed': String(!off.has(i)) }, mini);
      b.addEventListener('click', () => {
        if (off.has(i)) off.delete(i); else off.add(i);
        b.setAttribute('aria-pressed', !off.has(i));
        status();
      });
      return b;
    }));
    status();
  };
  for (const id of ['split-mode', 'split-gap', 'split-cols', 'split-rows', 'split-bg']) $(id).oninput = update;
  update();
  dlg.showModal();
  return new Promise((res) => {
    let answer = null;
    const end = (v) => { answer = v; dlg.close(); };
    $('split-close').onclick = () => end(null);
    $('split-one').onclick = () => end('one');
    $('split-go').onclick = () => end(parts.filter((_, i) => !off.has(i)).map((p) => crop(p, MAX_IMG)));
    dlg.onclose = () => res(answer);
  });
}
/** Compone un sticker aparte sin tocar el que se está editando. */
function renderAlone(ls, f) {
  const keep = [layers, fx, stroke];
  [layers, fx, stroke] = [ls, f, null];
  const c = cloneCanvas(compose());
  [layers, fx, stroke] = keep;
  return c;
}
async function createStickers(crops) {
  const wasEmpty = !layers.length, items = [], t0 = Date.now();
  for (const [i, bmp] of crops.entries()) {
    const l = { id: 1, type: 'image', x: S / 2, y: S / 2, scale: 1, rot: 0, flip: 1, opacity: 1, bmp, orig: bmp, w: bmp.width, h: bmp.height, mask: '' };
    const f = { ...FX0 }, keep = fx;
    fx = f; fitLayer(l); fx = keep;
    const png = await toBlob(renderAlone([l], f), 'image/png'), file = await toBlob(bmp, 'image/png');
    items.push({ id: crypto.randomUUID(), created: t0 + i, png, layers: [{ ...l, bmp: file, orig: file }], fx: f });
  }
  await store('readwrite', (s) => { let r; for (const it of items) r = s.put(it); return r; });
  await renderPack();
  if (wasEmpty && !layers.length) await editItem(items[0]);
  toast(`${items.length} stickers añadidos al pack. Pulsa cualquiera para editarlo.`);
}
const roomInPack = async () => MAX_PACK - (await store('readonly', (s) => s.count()));
async function splitCurrent() {
  const l = current();
  if (!l) return;
  const got = await askSplit(prepareSheet(l.orig), false, await roomInPack());
  if (got) await createStickers(got);
}

/* ---------- Entrada de imágenes ---------- */
async function blobToCanvas(blob, max = MAX_IMG) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || S, h = img.naturalHeight || S;
    const k = Math.min(1, max / Math.max(w, h));
    const c = mkCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function addImage(blob) {
  try {
    let c = await blobToCanvas(blob, MAX_SHEET);
    const sheet = prepareSheet(c);
    if (findParts(sheet.cut, 4).parts.length > 1) {
      const got = await askSplit(sheet, true, await roomInPack().catch(() => 0));
      if (!got) return;
      if (got !== 'one') { await createStickers(got).catch((e) => toast(e.message)); return; }
    }
    if (Math.max(c.width, c.height) > MAX_IMG) c = await blobToCanvas(blob);
    const l = addLayer({ type: 'image', bmp: c, orig: c, w: c.width, h: c.height, mask: '' });
    fitLayer(l);
    setTool('mover');
    commit(); draw();
  } catch {
    toast('No pude abrir ese archivo como imagen.');
  }
}
const addFiles = async (files) => {
  if (document.querySelector('dialog[open]')) return;
  for (const f of files) await addImage(f); };
$('file').addEventListener('change', async (e) => { const f = [...e.target.files]; e.target.value = ''; await addFiles(f); });
$('empty-pick').addEventListener('click', () => $('file').click());
addEventListener('paste', (e) => {
  const f = [...e.clipboardData.files].filter((x) => x.type.startsWith('image/'));
  if (f.length) { e.preventDefault(); addFiles(f); }
});
addEventListener('dragover', (e) => { e.preventDefault(); $('mat').classList.add('drop'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('mat').classList.remove('drop'); });
addEventListener('drop', (e) => {
  e.preventDefault();
  $('mat').classList.remove('drop');
  const f = [...e.dataTransfer.files].filter((x) => x.type.startsWith('image/'));
  if (f.length) addFiles(f);
  else toast('Suelta un archivo de imagen.');
});

/** Imagen enviada desde el menú contextual de la extensión. */
async function loadFromHash() {
  const m = location.hash.match(/^#img=(.+)$/);
  // Solo dentro de la extensión: una web no debe poder precargar direcciones.
  if (!m || !globalThis.chrome?.runtime?.id) return;
  const url = decodeURIComponent(m[1]);
  history_replace();
  const load = async () => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    await addImage(await r.blob());
  };
  try {
    await load();
  } catch {
    let origin;
    try { origin = new URL(url).origin; } catch { origin = ''; }
    if (!/^https?:/.test(origin)) { toast('No pude leer esa imagen. Cópiala y pégala aquí con Ctrl+V.'); return; }
    toast('El sitio de la imagen necesita tu permiso para leerla.', {
      label: 'Permitir',
      run: async () => {
        try {
          if (await chrome.permissions.request({ origins: [origin + '/*'] })) await load();
        } catch { toast('No pude leer esa imagen. Cópiala y pégala aquí con Ctrl+V.'); }
      },
    });
  }
}
const history_replace = () => window.history.replaceState(null, '', location.pathname);

/* ---------- Exportación ---------- */
const toBlob = (c, type, q) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo codificar'))), type, q));
async function encodeWebp(canvas, max) {
  for (const q of [0.95, 0.88, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1]) {
    const b = await toBlob(canvas, 'image/webp', q);
    if (b.type !== 'image/webp') throw new Error('Este navegador no puede crear WebP. Usa Chrome o Edge.');
    if (b.size <= max) return b;
  }
  throw new Error(`El sticker pesa más de ${max / 1024} KB. Quita detalle o capas.`);
}
const encodeWhatsApp = (c) => encodeWebp(c, WA_MAX);
async function encodeTelegram(c) {
  const png = await toBlob(c, 'image/png');
  return png.size <= TG_MAX ? png : encodeWebp(c, TG_MAX);
}
const ext = (b) => (b.type === 'image/png' ? 'png' : 'webp');
function download(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const guard = (fn) => async () => { try { await fn(); } catch (e) { toast(e.message || 'Algo falló. Inténtalo de nuevo.'); } };

$('open-export').addEventListener('click', () => {
  $('pv-light').src = $('pv-dark').src = compose().toDataURL('image/png');
  $('export').showModal();
});
$('dl-wa').addEventListener('click', guard(async () => {
  const b = await encodeWhatsApp(cloneCanvas(compose()));
  download(b, 'sticker-whatsapp.webp');
  $('export').close();
  toast(`Sticker descargado: ${Math.ceil(b.size / 1024)} KB.`);
}));
$('dl-tg').addEventListener('click', guard(async () => {
  const b = await encodeTelegram(cloneCanvas(compose()));
  download(b, 'sticker-telegram.' + ext(b));
  $('export').close();
  toast(`Sticker descargado: ${Math.ceil(b.size / 1024)} KB.`);
}));
$('copy').addEventListener('click', guard(async () => {
  const c = cloneCanvas(compose());
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': toBlob(c, 'image/png') })]);
  $('export').close();
  toast('Imagen copiada.');
}));

/* ---------- ZIP (sin compresión; las imágenes ya vienen comprimidas) ---------- */
const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = (u8) => { let c = ~0; for (const b of u8) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
async function makeZip(files) {
  const parts = [], central = [];
  let offset = 0, centralSize = 0;
  const enc = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const data = new Uint8Array(await f.blob.arrayBuffer()), name = enc.encode(f.name), crc = crc32(data);
    const common = (v, o) => {
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 4, 0, true);
      v.setUint16(o + 6, time, true); v.setUint16(o + 8, date, true); v.setUint32(o + 10, crc, true);
      v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, name.length, true);
    };
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); common(lh, 4);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); common(ch, 6); ch.setUint32(42, offset, true);
    parts.push(lh, name, data);
    central.push(ch, name);
    offset += 30 + name.length + data.length;
    centralSize += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

/* ---------- Pack (IndexedDB) ---------- */
const db = new Promise((res, rej) => {
  const r = indexedDB.open('sticker-studio', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('stickers', { keyPath: 'id' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(new Error('El navegador no permite guardar el pack.'));
});
db.catch(() => {});
async function store(mode, fn) {
  const tx = (await db).transaction('stickers', mode);
  const req = fn(tx.objectStore('stickers'));
  return new Promise((res, rej) => {
    tx.oncomplete = () => res(req.result);
    tx.onerror = tx.onabort = () => rej(new Error('No se pudo guardar. Puede que falte espacio.'));
  });
}
let thumbs = [];
async function renderPack() {
  const items = (await store('readonly', (s) => s.getAll())).sort((a, b) => a.created - b.created);
  thumbs.forEach(URL.revokeObjectURL);
  thumbs = [];
  $('pack-count').textContent = `${items.length} de ${MAX_PACK} stickers`;
  $('pack-zip').disabled = $('pack-wipe').disabled = !items.length;
  $('pack-list').replaceChildren(...(items.length ? items.map((it, i) => {
    const url = URL.createObjectURL(it.png);
    thumbs.push(url);
    return el('li', { className: it.id === packId ? 'on' : '' },
      el('button', { className: 'thumb', title: 'Editar', 'aria-label': `Editar sticker ${i + 1}`, onclick: guard(() => editItem(it)) }, el('img', { src: url, alt: '' })),
      el('button', {
        className: 'del', 'aria-label': `Quitar sticker ${i + 1} del pack`,
        onclick: guard(async () => {
          await store('readwrite', (s) => s.delete(it.id));
          if (packId === it.id) { packId = null; syncUi(); }
          await renderPack();
          toast('Sticker quitado del pack.', { label: 'Deshacer', run: guard(async () => { await store('readwrite', (s) => s.put(it)); await renderPack(); }) });
        }),
      }, '×'));
  }) : [el('li', { className: 'hint' }, 'Guarda aquí tus stickers para descargarlos juntos o volver a editarlos.')]));
  return items;
}
async function savePack() {
  const items = await store('readonly', (s) => s.getAll());
  const old = items.find((i) => i.id === packId);
  if (!old && items.length >= MAX_PACK) throw new Error(`El pack ya tiene ${MAX_PACK} stickers, el máximo de WhatsApp.`);
  const saved = snap();
  const png = await toBlob(cloneCanvas(compose()), 'image/png');
  const data = [];
  for (const l of saved.layers) {
    data.push(l.type === 'image'
      ? { ...l, bmp: await toBlob(l.bmp, 'image/png'), orig: await toBlob(l.orig, 'image/png') }
      : l);
  }
  const id = old ? old.id : crypto.randomUUID();
  await store('readwrite', (s) => s.put({ id, created: old ? old.created : Date.now(), png, layers: data, fx: saved.fx }));
  packId = id;
  dirty = false;
  syncUi();
  await renderPack();
  toast(old ? 'Sticker actualizado.' : 'Sticker guardado en el pack.');
}
const okToDiscard = () => !dirty || confirm('Hay cambios sin guardar en este sticker. ¿Descartarlos?');
async function editItem(it) {
  if (!okToDiscard()) return;
  const loaded = [];
  for (const l of it.layers) {
    loaded.push(l.type === 'image'
      ? { ...l, id: nextId++, bmp: await blobToCanvas(l.bmp), orig: await blobToCanvas(l.orig) }
      : { ...l, id: nextId++ });
  }
  layers = loaded;
  fx = { ...it.fx };
  sel = loaded.length === 1 ? loaded[0].id : null;
  packId = it.id;
  setTool('mover');
  resetHistory();
  await renderPack();
}
$('save-pack').addEventListener('click', guard(savePack));
$('pack-zip').addEventListener('click', guard(async () => {
  const items = await renderPack();
  const files = [];
  for (const [i, it] of items.entries()) {
    const c = await blobToCanvas(it.png), n = String(i + 1).padStart(2, '0');
    const tg = await encodeTelegram(c);
    files.push({ name: `whatsapp/sticker-${n}.webp`, blob: await encodeWhatsApp(c) }, { name: `telegram/sticker-${n}.${ext(tg)}`, blob: tg });
  }
  const name = $('pack-name').value.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'stickers';
  download(await makeZip(files), name + '.zip');
  toast('Pack descargado, con una carpeta para cada aplicación.');
}));
/** Pide dos confirmaciones. Los botones cambian de lado en la segunda para que un doble clic no la acepte. */
function confirmWipe(n) {
  const dlg = $('wipe'), what = n === 1 ? 'el sticker' : `los ${n} stickers`;
  return new Promise((res) => {
    let ok = false;
    const step = (title, msg, buttons) => {
      $('wipe-title').textContent = title;
      $('wipe-msg').textContent = msg;
      $('wipe-actions').replaceChildren(...buttons);
    };
    const cancel = () => el('button', { className: 'btn', onclick: () => dlg.close() }, 'Cancelar');
    const second = () => {
      const no = cancel();
      step('¿Seguro que quieres vaciar el pack?', `Última confirmación: se borrará ${n === 1 ? 'el sticker' : `todo el pack (${n} stickers)`} de este navegador.`, [
        el('button', { className: 'btn danger solid', onclick: () => { ok = true; dlg.close(); } }, 'Sí, eliminar todo'), no]);
      no.focus();
    };
    const no = cancel();
    step(`¿Eliminar ${what} del pack?`, 'Si quieres conservarlos, descarga antes el pack.', [
      no, el('button', { className: 'btn danger', onclick: second }, 'Continuar')]);
    dlg.onclose = () => res(ok);
    dlg.showModal();
    no.focus();
  });
}
$('pack-wipe').addEventListener('click', guard(async () => {
  const items = await renderPack();
  if (!items.length || !(await confirmWipe(items.length))) return;
  await store('readwrite', (s) => s.clear());
  packId = null;
  syncUi();
  await renderPack();
  toast('Pack vaciado.', {
    label: 'Deshacer',
    run: guard(async () => {
      await store('readwrite', (s) => { let r; for (const it of items) r = s.put(it); return r; });
      await renderPack();
    }),
  });
}));
$('pack-name').value = localStorage.getItem('pack-name') || 'Mis stickers';
$('pack-name').addEventListener('change', (e) => localStorage.setItem('pack-name', e.target.value));

/* ---------- Barra superior y teclado ---------- */
$('undo').addEventListener('click', () => travel(-1));
$('redo').addEventListener('click', () => travel(1));
$('nuevo').addEventListener('click', () => {
  if (!okToDiscard()) return;
  layers = []; fx = { ...FX0 }; sel = null; packId = null;
  setTool('mover');
  resetHistory();
  renderPack().catch(() => {});
});
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (document.querySelector('dialog[open]') || e.target.matches('textarea, input[type="text"]')) return;
  if (!mod && e.target.matches('select, input')) return; // las flechas mueven el control
  if (mod && k === 'z') { e.preventDefault(); travel(e.shiftKey ? 1 : -1); return; }
  if (mod && k === 'y') { e.preventDefault(); travel(1); return; }
  if (mod && k === 'd') { e.preventDefault(); duplicate(); return; }
  const l = current();
  if (!l || mod) return;
  if (k === 'delete' || k === 'backspace') { e.preventDefault(); removeLayer(l.id); }
  else if (k === 'escape') { sel = null; renderProps(); syncUi(); draw(); }
  else if (k.startsWith('arrow')) {
    e.preventDefault();
    const d = e.shiftKey ? 10 : 1;
    if (k === 'arrowleft') l.x -= d;
    if (k === 'arrowright') l.x += d;
    if (k === 'arrowup') l.y -= d;
    if (k === 'arrowdown') l.y += d;
    draw();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(commit, 300);
  }
});
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

/* ---------- Inicio ---------- */
setTool('mover');
resetHistory();
renderPack().catch((e) => { $('pack-count').textContent = e.message; $('pack-zip').disabled = true; });
loadFromHash();
