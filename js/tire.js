// Tyre: section profile, tread pattern library, sidewall and tread textures.
import * as THREE from 'three';
import { Buf, slab, rect, lathe, Profile, clamp, lerp, smooth, TAU } from './mesher.js';

const wrap = (x, L) => x - Math.round(x / L) * L;
const tri = x => Math.abs(((x % 1) + 1) % 1 * 2 - 1) * 2 - 1; // -1..1 triangle wave
// circumferential groove, lateral groove; both return distance to the groove edge, positive in rubber
const lon = (s, s0, w) => Math.abs(s - s0) - w / 2;
const lat = (u, s, c, f, w, a = -1e3, b = 1e3) => {
  const sl = (f(s + 1) - f(s - 1)) / 2;
  return Math.max(Math.abs(wrap(u - f(s), c.L)) / Math.sqrt(1 + sl * sl) - w / 2, a - s, s - b);
};
const m = Math.min;
/* d(u,s,c): u along the tread (periodic over pitch length L), s across it from -S (inboard) to +S (outboard), in mm.
   sipe(...) is a hairline cut, drawn in the texture instead of the mesh.
   L pitch, dep depth, tw tread/section width ratio, wrap how far blocks run down the sidewall, cr crown drop, step shoulder step */
export const TREADS = {
  sport: { name: 'Sport', L: 34, dep: 7.5, tw: 0.9, cr: 5,
    d: (u, s, c) => { const S = c.S; let d = m(lon(s, -0.52 * S, 9), lon(s, -0.15 * S, 9.5), lon(s, 0.22 * S, 9), lon(s, 0.58 * S, 5.5)); d = m(d, lat(u, s, c, x => x * 0.25, 5, 0.7 * S), lat(u, s, c, x => -x * 0.2 + 8, 5, -1e3, -0.62 * S)); return m(d, lat(u, s, c, x => x * 0.75, 4.6, -0.42 * S, -0.27 * S), lat(u, s, c, x => x * 0.75 + 9, 4.6, 0.3 * S, 0.47 * S)); },
    sipe: (u, s, c) => lat(u, s, c, x => x * 0.4 + 17, 0.7, -0.12 * c.S, 0.12 * c.S) },
  semi: { name: 'Semi slick', L: 92, dep: 5.5, tw: 0.93, cr: 3,
    d: (u, s, c) => { const S = c.S; return m(lon(s, -0.2 * S, 9), lon(s, 0.2 * S, 9), lat(u, s, c, x => 0.0055 * x * x * (100 / S) + x * 0.3, 6, 0.34 * S, 0.86 * S), lat(u, s, c, x => 0.0055 * x * x * (100 / S) - x * 0.3 + 46, 6, -0.86 * S, -0.34 * S)); } },
  slick: { name: 'Slick', L: 60, dep: 3, tw: 0.94, cr: 3, d: () => 50, sipe: (u, s, c) => (Math.abs(Math.abs(s) - 0.55 * c.S) < 3 ? Math.hypot(wrap(u, c.L), Math.abs(s) - 0.55 * c.S) - 2 : 9) },
  wet: { name: 'Directional V', L: 46, dep: 8.5, tw: 0.89, cr: 7,
    d: (u, s, c) => { const S = c.S, a = Math.abs(s), f = x => 0.85 * Math.abs(x) + 0.0022 * x * x; let d = m(lon(a, 0.09 * S, 6.5), lon(a, 0.48 * S, 7.5)); d = m(d, lat(u, a, c, f, 6.5, 0.09 * S)); return m(d, lat(u, a, c, x => f(x) + c.L / 2, 4.8, 0.56 * S)); },
    sipe: (u, s, c) => lat(u, Math.abs(s), c, x => 0.85 * x + 0.0022 * x * x + c.L / 2, 0.7, 0.14 * c.S, 0.42 * c.S) },
  touring: { name: 'Touring', L: 27, dep: 8, tw: 0.84, cr: 7,
    d: (u, s, c) => { const S = c.S, a = Math.abs(s); return m(lon(a, 0.2 * S, 8), lon(a, 0.62 * S, 8), lat(u, s, c, x => (x > 0 ? 0 : 12) + x * 0.12, 4.6, 0.72 * S), lat(u, s, c, x => 12 + x * 0.12, 4.6, -1e3, -0.72 * S)); },
    sipe: (u, s, c) => m(lat(u, s, c, x => x * 0.5, 0.8, -0.14 * c.S, 0.14 * c.S), lat(u, Math.abs(s), c, x => x * -0.45 + 6, 0.8, 0.27 * c.S, 0.55 * c.S), lat(u, Math.abs(s), c, x => 6 + x * 0.12, 0.8, 0.7 * c.S)) },
  winter: { name: 'Winter', L: 36, dep: 9, tw: 0.84, cr: 7,
    d: (u, s, c) => { const S = c.S, a = Math.abs(s), z = tri(u / c.L) * 3; return m(lon(s, z, 6), lon(a, 0.36 * S + z * 0.6, 6.5), lon(a, 0.68 * S, 7), lat(u, a, c, x => x * 0.55, 6, 0, 0.36 * S), lat(u, a, c, x => x * 0.4 + 14, 6.5, 0.36 * S, 0.68 * S), lat(u, a, c, x => x * 0.12, 7, 0.68 * S)); },
    sipe: (u, s, c) => { let d = 9; for (let k = 1; k < 5; k++) d = m(d, lat(u, s, c, x => k * c.L / 5 + Math.sin(x * 0.9) * 1.5, 0.7)); return d; } },
  rib: { name: 'Highway rib', L: 24, dep: 9, tw: 0.8, cr: 8,
    d: (u, s, c) => { const z = tri(u / c.L) * 1.6; let d = 99; for (const q of [-0.66, -0.33, 0, 0.33, 0.66]) d = m(d, lon(s, q * c.S + z, 6)); return d; },
    sipe: (u, s, c) => lat(u, s, c, x => tri(x / 12) * 2, 0.8) },
  at: { name: 'All terrain', L: 50, dep: 12, tw: 0.84, cr: 9, wrap: 16, step: 5, W: 1,
    d: (u, s, c) => { const S = c.S, a = Math.abs(s), g = s > 0 ? 0 : c.L / 2, U = u + g, z = tri(U / c.L) * 5; return m(lon(s, tri(u / c.L) * 5, 8), lon(a, 0.45 * S + z, 9), lat(U, a, c, x => x * 0.35, 8, 0, 0.45 * S), lat(U, a, c, x => c.L / 2 + tri(x / 34) * 3, 9, 0.45 * S), lat(U, a, c, x => tri(x / 30) * 3, 5, 0.68 * S)); },
    sipe: (u, s, c) => m(lat(u, s, c, x => 14 + tri(x / 9) * 2, 0.9), lat(u, s, c, x => 37 + tri(x / 9) * 2, 0.9)) },
  mud: { name: 'Mud terrain', L: 78, dep: 17, tw: 0.86, cr: 10, wrap: 34, step: 9,
    d: (u, s, c) => { const S = c.S, a = Math.abs(s), g = s > 0 ? 0 : c.L / 2, U = u + g; return m(lon(s, tri(u / c.L) * 9, 11), lon(a, 0.43 * S + tri(U / c.L + 0.2) * 7, 13), lat(U, a, c, x => x * 0.6, 15, 0, 0.44 * S), lat(U, a, c, x => 26 + x * 0.12, 16, 0.42 * S), Math.max(lat(U, a, c, x => 65 + x * 0.12, 13, 0.42 * S), 0.72 * S - a)); } },
  rally: { name: 'Rally gravel', L: 38, dep: 12, tw: 0.86, cr: 5, step: 3,
    d: (u, s, c) => { const S = c.S; let d = 99; for (const q of [-0.72, -0.36, 0, 0.36, 0.72]) d = m(d, lon(s, q * S, 7.5)); return m(d, lat(u, s, c, x => Math.floor((x / S + 0.72) / 0.36) % 2 ? 0 : c.L / 2, 8)); } },
  truck: { name: 'Long haul', L: 44, dep: 14, tw: 0.8, cr: 5, step: 2,
    d: (u, s, c) => { const S = c.S, z = tri(u / c.L) * 2; return m(lon(s, -0.5 * S + z, 11), lon(s, -0.17 * S + z, 11), lon(s, 0.17 * S - z, 11), lon(s, 0.5 * S - z, 11), lat(u, s, c, () => 0, 6, 0.86 * S), lat(u, s, c, () => 0, 6, -1e3, -0.86 * S)); },
    sipe: (u, s, c) => lat(u, s, c, x => 22 + tri(x / 16) * 2, 1) },
  vintage: { name: 'Vintage crossply', L: 20, dep: 7, tw: 0.74, cr: 17,
    d: (u, s, c) => { let d = 99; const z = tri(u / c.L) * 3.2; for (const q of [-0.7, -0.42, -0.14, 0.14, 0.42, 0.7]) d = m(d, lon(s, q * c.S + z, 5)); return d; } },
  bar: { name: 'Tractor bar', L: 150, dep: 34, tw: 0.9, cr: 14, wrap: 10, step: 20,
    d: (u, s, c) => { const a = Math.abs(s), U = u + (s > 0 ? 0 : c.L / 2); return Math.min(13 - Math.abs(wrap(U - a * 0.85, c.L)) / 1.31, a - 1); } },
  paddle: { name: 'Sand paddle', L: 120, dep: 30, tw: 0.88, cr: 12, step: 26,
    d: (u, s, c) => 9 - Math.abs(wrap(u - 0.0032 * s * s * (110 / c.S), c.L)) / 1.1 },
};

export function tireDims(P, D) {
  const T = TREADS[P.tread], { seat, W, R, H } = D, SW = P.sec + 0.4 * (W - P.sec * 0.86), zs = P.sec * T.tw / 2, cr = T.cr * P.crown / 50;
  const half = []; for (let k = 0; k <= 24; k++) { const z = zs * k / 24; half.push([z, R - cr * Math.pow(k / 24, 2.4)]); }
  const bez = (a, b, c, d, n) => { for (let k = 1; k <= n; k++) { const t = k / n, q = 1 - t; half.push([0, 1].map(i => q * q * q * a[i] + 3 * q * q * t * b[i] + 3 * q * t * t * c[i] + t * t * t * d[i])); } };
  const B = half[24], sl = -2.4 * cr / zs, C = [Math.max(SW / 2, zs + 4), seat + H * 0.5], dr = B[1] - C[1], dz = C[0] - B[0], sq = Math.max(dz * 0.75, Math.min(9, dr * 0.3));
  bez(B, [B[0] + sq, B[1] + sl * sq - sq * 0.12], [C[0], C[1] + dr * 0.6], C, 26);
  const F = [W / 2 + 6, seat + 18.5];
  bez(C, [C[0], C[1] - (C[1] - F[1]) * 0.5], [F[0] + (C[0] - F[0]) * 0.35, F[1] + (C[1] - F[1]) * 0.25], F, 20);
  const nF = half.length - 1;
  half.push([W / 2 + 1, seat + 13], [W / 2 - 0.5, seat + 7], [W / 2 - 3, seat + 1], [W / 2 - 20, seat - 0.4]);
  const full = [...half.slice(1).reverse().map(p => [-p[0], p[1]]), ...half], prof = new Profile(full, 900);
  let sB = 0, sF = 0; for (let k = 1; k <= nF; k++) { const l = Math.hypot(half[k][0] - half[k - 1][0], half[k][1] - half[k - 1][1]); if (k <= 24) sB += l; sF += l; }
  const S = Math.min(sB + (T.wrap || 0), sF - 26), n = Math.max(8, Math.round(TAU * R / (T.L * clamp(P.sec / 245, 0.75, 1.35))));
  return { T, prof, mid: prof.len / 2, S, sF, n, L: TAU * R / n, dep: P.td, step: Math.min(T.step ?? 1.6, P.td * 0.8), SW: C[0] * 2 };
}

const TC = { high: 3, medium: 4, low: 0 }, SEG = { high: 180, medium: 120, low: 56 };
export const field = Q => { const c = { L: Q.L, S: Q.S }; return (u, s) => Math.min(Q.T.d(u, s, c), Q.S - Math.abs(s)); };

export function buildTire(P, D, Q) {
  const out = {}, seg = SEG[P.lod], { prof, mid, S, sF, L, n, dep, step } = Q;
  const line = (a, b, k, h) => Array.from({ length: k + 1 }, (_, i) => { const s = lerp(a, b, i / k), p = prof.at(mid + s, h(s)); return [p[1], p[0]]; });
  const tread = new Buf();
  if (P.lod === 'low') lathe(tread, line(-S, S, 16, () => 0), seg, { u: n, crease: 9 });
  else {
    const cx = TC[P.lod], g = rect(0, L, -S, S, Math.min(cx, L / 4), cx);
    slab(tread, { ...g, sdf: field(Q), top: () => 0, bot: () => -dep, b: P.lod === 'high' ? 0.9 : 0.6, K: 1, back: false, uv: (x, y) => [x / L, (y + S) / (2 * S)],
      map: (x, y, h, o) => { const p = prof.at(mid + y, h), a = TAU / n * x / L; o[0] = p[1] * Math.cos(a); o[1] = p[1] * Math.sin(a); o[2] = p[0]; } });
    tread.repeat(n);
  }
  out.tread = tread;
  const carcass = new Buf();
  if (P.lod !== 'low') lathe(carcass, line(-S, S, 26, s => -lerp(dep, step, smooth(S - 7, S, Math.abs(s)))), seg, { crease: 9 });
  const N = 22, hs = s => -step * (1 - smooth(S, S + 13, Math.abs(s)));
  const wall = new Buf();
  lathe(wall, line(S, sF, N, hs), seg, { u: -2, v0: 1, v1: 0, crease: 9 });
  lathe(wall, line(-sF, -S, N, hs), seg, { u: 2, v0: 0, v1: 1, crease: 9 });
  out.wall = wall;
  const e = mid, bead = line(sF, e, 10, () => 0), bead2 = line(-e, -sF, 10, () => 0);
  lathe(carcass, bead, seg); lathe(carcass, bead2, seg);
  // inner liner
  lathe(carcass, line(-e, e, 40, s => -lerp(9, dep + 9, smooth(S + 12, S - 8, Math.abs(s)))).reverse(), seg, { crease: 9 });
  out.carcass = carcass;
  return out;
}

// ---- textures ----
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
export function normalFrom(H, w, h, k) {
  const c = canvas(w, h), x = c.getContext('2d'), I = x.createImageData(w, h), o = I.data;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const a = j * w, dx = (H[a + (i + 1) % w] - H[a + (i + w - 1) % w]) * k, dy = (H[Math.min(j + 1, h - 1) * w + i] - H[Math.max(j - 1, 0) * w + i]) * k, l = 1 / Math.hypot(dx, dy, 1), q = (a + i) * 4;
    o[q] = 127.5 - dx * l * 127.5; o[q + 1] = 127.5 + dy * l * 127.5; o[q + 2] = 127.5 + l * 127.5; o[q + 3] = 255;
  }
  x.putImageData(I, 0, 0); return c;
}
const tex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };

export function treadTextures(P, Q) {
  const w = 128, h = P.lod === 'high' ? 1024 : 512, f = field(Q), c = { L: Q.L, S: Q.S }, H = new Float32Array(w * h), col = canvas(w, h), x = col.getContext('2d'), I = x.createImageData(w, h), low = P.lod === 'low';
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const u = (i + 0.5) / w * Q.L, s = (1 - (j + 0.5) / h) * 2 * Q.S - Q.S; let y = 1, k = 1;
    if (Q.T.sipe) { const d = smooth(-0.25, 0.35, Q.T.sipe(u, s, c)); y = 0.5 + 0.5 * d; k = 0.35 + 0.65 * d; }
    if (low) { const d = smooth(-0.8, 0.8, f(u, s)); y *= d; k *= 0.25 + 0.75 * d; }
    const q = (j * w + i) * 4, g = 0.93 + rnd() * 0.07; H[j * w + i] = y; I.data[q] = 46 * k * g; I.data[q + 1] = 46 * k * g; I.data[q + 2] = 47 * k * g; I.data[q + 3] = 255;
  }
  x.putImageData(I, 0, 0);
  return { map: tex(col, true), normalMap: tex(normalFrom(H, w, h, low ? 2.2 : 1.4)) };
}

export function wallTextures(P, D, Q, maxW = 4096) {
  const W = P.lod === 'low' ? 1024 : P.lod === 'medium' ? Math.min(2048, maxW) : maxW, H = W / 8, a = canvas(W, H), b = canvas(W, H), h = a.getContext('2d'), c = b.getContext('2d');
  const len = Q.sF - Q.S, rm = D.seat + D.H * 0.5, sx = (W / (Math.PI * rm)) / (H / len), Y = t => t * H, mm = H / len;
  h.fillStyle = '#777'; h.fillRect(0, 0, W, H); c.fillStyle = '#303032'; c.fillRect(0, 0, W, H);
  // serrated band behind the lettering, rim protector rings
  h.fillStyle = '#6a6a6a'; h.fillRect(0, Y(0.2), W, Y(0.46)); h.fillStyle = '#808080'; const st = W / 512; for (let i = 0; i < 512; i++) h.fillRect(i * st, Y(0.2), st * 0.5, Y(0.46));
  h.fillStyle = '#a8a8a8'; for (const [t, w] of [[0.185, 0.012], [0.665, 0.012], [0.9, 0.03], [0.95, 0.02], [0.08, 0.008], [0.11, 0.008]]) h.fillRect(0, Y(t), W, Y(w));
  // stripes
  const ring = (t, w, col) => { c.fillStyle = col; c.fillRect(0, Y(t), W, Y(w)); };
  const base = '#303032', ww = P.stripe === 'whitewall';
  if (ww) { ring(0.3, 0.58, '#e9e4d6'); h.fillStyle = '#7c7c7c'; h.fillRect(0, Y(0.3), W, Y(0.58)); }
  if (P.stripe === 'thin') ring(0.5, 0.09, '#e9e4d6');
  if (P.stripe === 'red') ring(0.7, Math.min(0.05, 7 / len), '#c8201c');
  if (P.stripe === 'blue') ring(0.7, Math.min(0.05, 7 / len), '#1c5fc8');
  if (P.stripe === 'yellow') ring(0.7, Math.min(0.05, 7 / len), '#f0c010');
  const F = "'Saira Semi Condensed', 'Arial Narrow', sans-serif";
  const text = (s, x, y, size, wt, big) => {
    if (!s) return; const px = Math.max(size * H, 6);
    for (const g of [h, c]) {
      g.save(); g.translate(x * W, y * H); g.scale(sx, 1); g.font = `${big ? 'italic ' : ''}${wt} ${px}px ${F}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const mw = W * 0.44 / sx, tw = g.measureText(s).width; if (tw > mw) g.scale(mw / tw, 1);
      if (g === h) { g.fillStyle = '#d0d0d0'; g.fillText(s, 0, 0); }
      else if (big && !ww) {
        const col = { white: '#f1efe8', outline: '#f1efe8', yellow: '#f2c21a', red: '#d32a22' }[P.letter];
        if (col) { if (P.letter === 'outline') { g.strokeStyle = col; g.lineWidth = Math.max(px * 0.05, 1.5); g.strokeText(s, 0, 0); } else { g.fillStyle = col; g.fillText(s, 0, 0); } }
        else { g.fillStyle = '#4d4d4f'; g.fillText(s, 0, 0); }
      }
      g.restore();
    }
  };
  const big = clamp(26 / len, 0.2, 0.4) * (P.letterSize / 100), ty = ww ? 0.14 : 0.43, k = ww ? 0.45 : 1;
  text(P.brand.toUpperCase(), 0.25, ty, big * k, 800, true); text(P.model.toUpperCase(), 0.75, ty, big * 0.82 * k, 700, true);
  const size = tireSize(P), sm = clamp(7 / len, 0.05, 0.11);
  if (!ww) { text(size, 0.5, 0.78, sm * 1.25, 700); text('TUBELESS  RADIAL', 0.12, 0.78, sm * 0.8, 600); text(`TREAD ${P.td} MM  ·  MAX LOAD ${Math.round(P.sec * D.H * D.seat / 9e3) * 5} KG`, 0.31, 0.78, sm * 0.7, 600); text('OUTSIDE', 0.69, 0.78, sm * 0.8, 600); for (const x of [0, 1]) text(size, x, 0.78, sm * 1.25, 700); text('ROTATION  ▸▸', 0.86, 0.78, sm * 0.8, 600); }
  const src = h.getImageData(0, 0, W, H).data, hh = new Float32Array(W * H); for (let i = 0; i < hh.length; i++) hh[i] = src[i * 4] / 255;
  return { map: tex(b, true), normalMap: tex(normalFrom(hh, W, H, 5)) };
}
export const tireSize = P => `${P.sec}/${P.asp} R${P.dia}`;
