/* MatKit: the Material Manager's materials for other apps. See kit/README.md. Built by src/tools/mm_kit.py; edit the files in src/, not this one. */
const MatKit=(()=>{
const PTG_MAKE=function(self,postMessage){
"use strict";
/* =====================================================================
   Material library. Runs inside Web Workers.
   Every material is registered with def(id, meta, setup):
     meta  : name, group, preview look and the UI schema (sliders p, choices sel)
     setup : (params, seed, N) => pixel(u, v, o)
   pixel() writes colour (o.r, o.g, o.b, sRGB 0..1), height (o.h) and
   roughness (o.ro) for one texel. u runs across, v runs down; every
   material must tile seamlessly in both directions.
   ===================================================================== */
let Y0 = 0, Y1 = 0;                       // row range this worker fills

/* ---------- maths and noise ---------- */
const ss = (a, b, x) => { let t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
const cl = (x, a, b) => x < a ? a : x > b ? b : x;
const mix = (a, b, t) => a + (b - a) * t;
function hash(x, y, s) { let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }
function rng(s) { let a = (Math.imul(s, 2654435761) >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/* periodic value noise: lattice period px by py */
function vn(x, y, px, py, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py, x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, s), b = hash(x1, y0, s), c = hash(x0, y1, s), d = hash(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const nz = (u, v, p, s) => vn(u * p, v * p, p, p, s);
function fbm(u, v, p, o, s) { let a = .5, t = 0, n = 0, f = p; for (let i = 0; i < o; i++) { t += a * vn(u * f, v * f, f, f, s + i * 131); n += a; a *= .5; f *= 2; } return t / n; }
/* periodic Voronoi; results in V1 (nearest), V2 (second), VID (cell id), VCX/VCY (cell centre) */
let V1 = 0, V2 = 0, VID = 0, VCX = 0, VCY = 0;
function cells(n, s, j) { const p = new Float32Array(n * n * 2); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const k = (y * n + x) * 2; p[k] = x + .5 + (hash(x, y, s) - .5) * j; p[k + 1] = y + .5 + (hash(x, y, s + 77) - .5) * j; } return { n, p }; }
function vor(C, u, v, ay = 1, ax = 1) {
  const n = C.n, x = u * n, y = v * n, xi = Math.floor(x), yi = Math.floor(y), RI = ay > 1 ? 2 : 1, RJ = ax > 1 ? 2 : 1;
  V1 = V2 = 1e9;
  for (let dj = -RJ; dj <= RJ; dj++) for (let di = -RI; di <= RI; di++) {
    const ci = xi + di, cj = yi + dj, wi = ((ci % n) + n) % n, wj = ((cj % n) + n) % n, k = (wj * n + wi) * 2;
    const px = C.p[k] + ci - wi, py = C.p[k + 1] + cj - wj, dx = (px - x) * ax, dy = (py - y) * ay, d = Math.sqrt(dx * dx + dy * dy);
    if (d < V1) { V2 = V1; V1 = d; VID = wj * n + wi; VCX = px; VCY = py; } else if (d < V2) V2 = d;
  }
}

/* ---------- colour helpers (o is the texel being written) ---------- */
function rgb(o, r, g, b) { o.r = r; o.g = g; o.b = b; }
function col(o, c, k) { o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k; }
function grey(o, v) { o.r = o.g = o.b = v; }
function shade(o, k) { o.r *= k; o.g *= k; o.b *= k; }
function lift(o, a) { o.r += a; o.g += a; o.b += a; }
function mixc(o, c, t) { if (t > 0) { o.r += (c[0] - o.r) * t; o.g += (c[1] - o.g) * t; o.b += (c[2] - o.b) * t; } }
function mixv(o, r, g, b, t) { if (t > 0) { o.r += (r - o.r) * t; o.g += (g - o.g) * t; o.b += (b - o.b) * t; } }
const pick = (p, h) => p[Math.min(p.length - 1, Math.floor(h * p.length))];
const WHITE = [.86, .86, .82], YEL = [.92, .66, .1], ZEB = [.88, .88, .85], RUST = [.38, .21, .12], MOSS = [.2, .3, .1], KERB = [1, .99, .96], GRASS = [.22, .3, .12];
function weeds(o, u, v, s, t) { if (t <= 0) return; const bl = nz(u, v, 256, s + 7); o.h += t * (.06 + .06 * bl); mixv(o, .2 * (.7 + .6 * bl), .32 * (.7 + .6 * bl), .1, t); }

/* ---------- registry ---------- */
const GROUPS = ['Roads and tracks', 'Paths and paving', 'Walls and roofs', 'Industrial', 'Dirt and mud', 'Grass', 'Sand', 'Snow', 'Ice', 'Swamp', 'Forest floor', 'Interior', 'Fabric and leather', 'Rock and lava', 'Organic and fantasy', 'From a photo'];
const REG = {}, META = [];
function def(id, meta, setup) { REG[id] = setup; META.push(Object.assign({ id }, meta)); }
function G(N) { const n = (Y1 - Y0) * N; return { N, alb: new Float32Array(n * 3), h: new Float32Array(n), r: new Float32Array(n) }; }
function run(id, N, P, s) {
  const px = REG[id](P, s, N), M = G(N), o = { r: 0, g: 0, b: 0, h: 0, ro: .9 };
  for (let y = Y0; y < Y1; y++) {
    const v = y / N; let i = (y - Y0) * N;
    for (let x = 0; x < N; x++, i++) {
      o.ro = .9; px(x / N, v, o);
      M.alb[i * 3] = o.r; M.alb[i * 3 + 1] = o.g; M.alb[i * 3 + 2] = o.b; M.h[i] = o.h; M.r[i] = cl(o.ro, .03, 1);
    }
  }
  return M;
}

/* ---------- shared road pieces ---------- */
function asphalt(u, v, s, o) {
  const g = fbm(u, v, 6, 5, s), fn = fbm(u, v, 48, 3, s + 9), ag = nz(u, v, 192, s + 5), ag2 = nz(u, v, 96, s + 6);
  o.h = .72 + .06 * (g - .5) + .025 * (fn - .5) + (ag > .7 ? .03 * (ag - .7) / .3 : 0) + (ag2 > .75 ? .02 * (ag2 - .75) / .25 : 0);
  const t = .17 + .07 * g - .03 * fn + (ag > .74 ? .16 * (ag - .74) / .26 : 0); rgb(o, t, t * .99, t * 1.02); o.ro = .9;
}
function kerb(o, u, v, s, dd) {
  const top = ss(0, .012, dd), ch = fbm(u, v, 24, 4, s + 40);
  o.h = .78 + .17 * top + .015 * ch; col(o, KERB, .55 + .12 * fbm(u, v, 10, 4, s + 41) - .06 * ch); o.ro = .8;
  if (Math.abs(((v * 4) % 1) - .5) > .49) { o.h -= .05 * top; shade(o, .6); }
}
/* block cracking everywhere plus alligator cracking where wp (wheel path) is high */
function crackMask(cB, cA, u, v, s, amt, wp) {
  if (amt <= 0) return 0;
  const wob = fbm(u, v, 20, 3, s + 3); vor(cB, u, v);
  let ck = ss(.03, .006, (V2 - V1) + (wob - .5) * .06) * ss(.75, .85, fbm(u, v, 4, 3, s + 4) + amt * .6);
  if (wp > .05) { vor(cA, u, v); ck = Math.max(ck, ss(.07, .015, V2 - V1) * ss(.25, .6, wp * amt * 1.6) * (.5 + .5 * ss(.3, .6, wob))); }
  return ck;
}
function applyCrack(o, ck) { if (ck > 0) { o.h -= .22 * ck; shade(o, 1 - .75 * ck); o.ro += (.95 - o.ro) * ck; } }
function paint(o, pa, c, u, v, s, wear, hgt = .015) {
  if (pa <= 0) return; pa *= ss(wear * .65 - .08, wear * .65 + .08, fbm(u, v, 40, 4, s)); if (pa <= 0) return;
  mixc(o, c, pa); o.h += hgt * pa; o.ro += (.5 - o.ro) * pa;
}
const lineAt = (x, c, w) => ss(w + .003, w - .001, Math.abs(x - c));
function holesOf(R, n) { const a = []; for (let k = 0; k < n; k++) a.push([.22 + .56 * R(), R(), .025 + .045 * R()]); return a; }
function potholes(o, u, v, s, holes) {
  if (!holes.length) return; const n = fbm(u, v, 16, 3, s + 30);
  for (const p of holes) {
    let dx = u - p[0], dy = v - p[1]; dy -= Math.round(dy);
    const q = Math.sqrt(dx * dx + dy * dy) / (p[2] * (.7 + .6 * n)); if (q >= 1.25) continue;
    const bw = ss(1, .7, q), gr = nz(u, v, 160, s + 31), gc = .26 + .14 * gr;
    o.h = mix(o.h, .22 + .08 * gr + .1 * q * q, bw); mixv(o, gc * 1.05, gc * .97, gc * .86, bw); o.ro = mix(o.ro, .95, bw);
    const rim = ss(.95, 1.05, q) * ss(1.25, 1.05, q); o.h -= .04 * rim; shade(o, 1 - .4 * rim);
  }
}
function drain(o, ru, v) {
  const lu = ru / .08, lv = (v - .8) / .1, fr = Math.min(lu, 1 - lu, lv, 1 - lv);
  if (fr < .12) { o.h = .74; grey(o, .2); o.ro = .55; return; }
  const sl = ((lv - .12) / .76 * 7) % 1;
  if (sl > .25 && sl < .75 && lu > .18 && lu < .82) { o.h = .06; grey(o, .03); o.ro = .9; } else { o.h = .735; rgb(o, .22, .2, .19); o.ro = .5; }
}
/* straight-ahead arrow, pointing away from the viewer on the right-hand lanes */
function arrowMask(ru, v, L) {
  const li = Math.min(L - 1, Math.floor(ru * L)), lx = (ru * L - li) - .5, up = L === 1 || li >= L / 2, ly = up ? (.34 - v) / .2 : (v - .14) / .2;
  if (ly < 0 || ly > 1) return 0;
  const ax = Math.abs(lx), shaft = ss(.05, .038, ax) * ss(.64, .62, ly) * ss(0, .015, ly), hw = .17 * (1 - ly) / .42, head = ss(-.01, .01, hw - ax) * ss(.565, .585, ly);
  return Math.max(shaft, head);
}
function roadPx(P, s) {
  const R = rng(s), cB = cells(5, s + 11, .9), cA = cells(26, s + 12, .9), L = P.lanes | 0, curb = P.curb === 'curb', e0 = curb ? .07 : 0, e1 = 1 - e0;
  const holes = holesOf(R, Math.round((P.potholes || 0) * 5)), pat = [], ex = P.extras || 'none', arrows = ex === 'arrows' || ex === 'both', rumble = ex === 'rumble' || ex === 'both', dashes = P.dashes || 2;
  for (let k = 0; k < Math.round((P.patches || 0) * 3); k++) { const x0 = .14 + .45 * R(); pat.push([x0, x0 + .12 + .22 * R(), R(), .15 + .3 * R()]); }
  return (u, v, o) => {
    asphalt(u, v, s, o);
    if (u < e0 || u > e1) { kerb(o, u, v, s, u < e0 ? e0 - u : u - e1); return; }
    const ru = (u - e0) / (e1 - e0), li = Math.min(L - 1, Math.floor(ru * L)), d = ru * L - li - .5;
    const wp = Math.exp(-(((Math.abs(d) - .25) / .075) ** 2)), oil = Math.exp(-((d / .07) ** 2));
    o.h -= P.wear * .05 * wp; shade(o, 1 - .35 * P.wear * oil * (.6 + .8 * fbm(u, v, 12, 3, s + 7))); lift(o, .04 * P.wear * wp); o.ro -= .3 * P.wear * wp;
    if (curb) o.h -= .05 * ss(.05, 0, Math.min(ru, 1 - ru));
    for (const p of pat) {
      let dy = v - p[2]; dy -= Math.floor(dy);
      if (u > p[0] && u < p[1] && dy < p[3]) { const ed = Math.min(u - p[0], p[1] - u, dy, p[3] - dy); rgb(o, o.r * .62 + .02, o.g * .62 + .02, o.b * .64 + .02); o.h += .012; o.ro = .82; if (ed < .006) { o.h += .008; grey(o, .05); o.ro = .35; } }
    }
    if (rumble && ((ru > .045 && ru < .085) || (ru > .915 && ru < .955))) { const f = (v * 64) % 1, gm = ss(.3, .4, f) * ss(.9, .8, f); o.h -= .045 * gm; shade(o, 1 - .2 * gm); }
    const ck = crackMask(cB, cA, u, v, s, P.cracks, wp); applyCrack(o, ck);
    let pa = Math.max(lineAt(ru, .03, .008), lineAt(ru, .97, .008)), pc = WHITE;
    if (!(P.band && v > P.band[0] - .1 && v < P.band[1] + .1)) {
      for (let k = 1; k < L; k++) {
        const c = k / L, center = L % 2 === 0 && k === L / 2; let m, cc = WHITE;
        if (center && P.style === 'double') { m = Math.max(lineAt(ru, c - .012, .0055), lineAt(ru, c + .012, .0055)); cc = YEL; }
        else { const f = (v * dashes) % 1, on = (center && P.style === 'solid') ? 1 : ss(.5, .49, f) * ss(0, .01, f); m = lineAt(ru, c, .007) * on; }
        if (m > pa) { pa = m; pc = cc; }
      }
      if (arrows) { const m = arrowMask(ru, v, L); if (m > pa) { pa = m; pc = WHITE; } }
    }
    paint(o, pa * (1 - ck), pc, u, v, s + 20, P.wear);
    potholes(o, u, v, s, holes);
    if (P.drain && ru < .08 && v > .8 && v < .9) drain(o, ru, v);
  };
}

/* =====================================================================
   Roads and tracks
   ===================================================================== */
def('road', { name: 'Asphalt road', g: 0, look: { depth: .035, puddle: .32, tile: 1.6 },
  p: [['lanes', 'Lanes', 1, 4, 1, 2], ['dashes', 'Dashes per tile', 1, 6, 1, 2], ['wear', 'Wear', 0, 1, .01, .4], ['cracks', 'Cracks', 0, 1, .01, .45], ['potholes', 'Potholes', 0, 1, .01, .4], ['patches', 'Repair patches', 0, 1, .01, .35]],
  sel: [['style', 'Centre line', [['double', 'Double yellow'], ['dashed', 'Dashed'], ['solid', 'Solid']]], ['curb', 'Edges', [['curb', 'Kerbs and gutter'], ['none', 'Open shoulder']]], ['extras', 'Extras', [['none', 'None'], ['arrows', 'Lane arrows'], ['rumble', 'Rumble strips'], ['both', 'Both']]]] },
  (P, s) => roadPx(P, s));

def('zebra', { name: 'Zebra crossing', g: 0, look: { depth: .035, puddle: .28, tile: 1.6 },
  p: [['stripes', 'Stripes', 6, 14, 1, 9], ['wear', 'Wear', 0, 1, .01, .35], ['cracks', 'Cracks', 0, 1, .01, .3]],
  sel: [['style', 'Style', [['continental', 'Continental'], ['ladder', 'Ladder']]], ['stop', 'Stop lines', [['yes', 'Yes'], ['no', 'No']]], ['drain', 'Drain grate', [['yes', 'Yes'], ['no', 'No']]]] },
  (P, s) => {
    const b0 = .3, b1 = .7, e0 = .07, e1 = .93, nb = P.stripes | 0;
    const road = roadPx({ lanes: 2, dashes: 2, wear: P.wear, cracks: P.cracks, style: 'double', curb: 'curb', band: [b0, b1], drain: P.drain === 'yes' }, s);
    return (u, v, o) => {
      road(u, v, o); if (u < e0 || u > e1) return;
      const ru = (u - e0) / (e1 - e0); let pa = 0;
      if (v > b0 + .03 && v < b1 - .03 && ru > .035 && ru < .965) { const f = ((ru - .035) / .93 * nb) % 1; pa = ss(.02, .04, f) * ss(.6, .58, f); }
      if (P.style === 'ladder' && ru > .035 && ru < .965 && ((v > b0 + .03 && v < b0 + .05) || (v > b1 - .05 && v < b1 - .03))) pa = 1;
      if (P.stop === 'yes') { if (ru > .04 && ru < .49 && v > b0 - .085 && v < b0 - .06) pa = 1; if (ru > .51 && ru < .96 && v > b1 + .06 && v < b1 + .085) pa = 1; }
      if (pa > 0) { const d = ru * 2 - Math.floor(ru * 2) - .5, wp = Math.exp(-(((Math.abs(d) - .25) / .075) ** 2)); paint(o, pa * (1 - .4 * P.wear * wp), ZEB, u, v, s + 21, P.wear, .018); }
    };
  });

def('parking', { name: 'Parking lot', g: 0, look: { depth: .03, puddle: .22, tile: 2.2 },
  p: [['stalls', 'Bays per tile', 2, 5, 1, 3], ['wear', 'Wear', 0, 1, .01, .35], ['cracks', 'Cracks', 0, 1, .01, .3], ['oil', 'Oil stains', 0, 1, .01, .5]],
  sel: [['angle', 'Bay angle', [['0', 'Straight'], ['30', '30°'], ['45', '45°']]], ['line', 'Lines', [['white', 'White'], ['yellow', 'Yellow']]], ['stops', 'Wheel stops', [['yes', 'Yes'], ['no', 'No']]]] },
  (P, s) => {
    const n = P.stalls | 0, an = (+P.angle) * Math.PI / 180, t = Math.tan(an), ca = Math.cos(an), cB = cells(5, s + 11, .9), cA = cells(26, s + 12, .9), lc = P.line === 'yellow' ? YEL : WHITE;
    return (u, v, o) => {
      asphalt(u, v, s, o);
      const top = v < .5, dv = top ? v : 1 - v, su = u - dv * t, k = Math.floor(su * n), fs = su * n - k, kw = ((k % n) + n) % n, row = top ? 0 : 1, hr = hash(kw, row, s);
      const ais = ss(.3, .45, dv); shade(o, 1 - .18 * P.wear * ais * fbm(u, v, 10, 3, s + 7)); o.ro -= .15 * P.wear * ais;
      if (hr < P.oil) {
        const ox = (fs - .5) / n * ca, oy = dv - .2 - .04 * hash(kw, row, s + 1), rr = (.035 + .03 * hash(kw, row, s + 2)) * (.75 + .5 * fbm(u, v, 24, 3, s + 9));
        const m = ss(rr, rr * .4, Math.hypot(ox * 1.4, oy)); shade(o, 1 - .6 * m); o.ro = mix(o.ro, .3, m);
      }
      const ck = crackMask(cB, cA, u, v, s, P.cracks, 0); applyCrack(o, ck);
      let pa = ss(.0075, .0045, dv);
      if (dv < .42) pa = Math.max(pa, ss(.0075, .0045, Math.min(fs, 1 - fs) / n * ca) * ss(.42, .41, dv));
      paint(o, pa * (1 - ck), lc, u, v, s + 20, P.wear);
      if (P.stops === 'yes' && dv > .045 && dv < .08 && fs > .2 && fs < .8) {
        const e = Math.min(dv - .045, .08 - dv, (fs - .2) / n * ca, (.8 - fs) / n * ca), b = ss(0, .008, e);
        o.h = Math.max(o.h, .72 + .22 * b); col(o, KERB, (.5 + .1 * fbm(u, v, 32, 3, s + 13)) * (.85 + .15 * b)); o.ro = .85;
      }
    };
  });

def('snowroad', { name: 'Snowy road', g: 0, look: { depth: .06, puddle: 0, tile: 1.8 },
  p: [['lanes', 'Lanes', 1, 2, 1, 2], ['snow', 'Snow depth', 0, 1, .01, .6], ['melt', 'Melted tracks', 0, 1, .01, .5], ['wander', 'Track wander', 0, 1, .01, .5]] },
  (P, s) => {
    const L = P.lanes | 0;
    return (u, v, o) => {
      asphalt(u, v, s, o); shade(o, .6); const ah = o.h, ar = o.r, ag = o.g, ab = o.b;
      const mw = P.wander * (.025 * Math.sin(2 * Math.PI * v * 2 + s) + .012 * Math.sin(2 * Math.PI * v * 3 + 1.7 * s));
      let tr = 0, td = 1;
      for (let li = 0; li < L; li++) { const c = (li + .5) / L; for (let q = -1; q <= 1; q += 2) { const dd = Math.abs(u - (c + q * .22 / L + mw)), m = Math.exp(-((dd / (.03 + .02 / L)) ** 2)); if (m > tr) { tr = m; td = dd; } } }
      const sn = fbm(u, v, 8, 5, s + 3), fine = fbm(u, v, 64, 3, s + 4), bank = ss(.13, .02, Math.min(u, 1 - u) + (sn - .5) * .04);
      const inT = ss(.25, .7, tr), ex = ss(.5, .8, tr * (.5 + .9 * P.melt) + (fine - .5) * .35) * (1 - bank);
      const tread = ss(.3, .2, Math.abs(((v * 44 + td * 30) % 1) - .5)) * inT * (1 - ex) * (1 - P.melt);
      const snowH = .62 + .22 * P.snow + .05 * (sn - .5) + .02 * (fine - .5) + .3 * bank * (.7 + .6 * sn), packH = .5 + .06 * P.snow + .025 * tread;
      o.h = mix(mix(snowH, packH, inT), .38 + .5 * (ah - .72), ex);
      const sc = .9 + .08 * fine; rgb(o, .86 * sc, .89 * sc, .93 * sc); o.ro = .72;
      mixv(o, .63, .64, .65, inT * .85); o.ro = mix(o.ro, .45, inT);
      const sl = inT * ss(.2, .6, ex + .3 * P.melt) * (1 - ex); mixv(o, .42, .4, .37, sl * .8); o.ro = mix(o.ro, .25, sl);
      mixv(o, ar, ag, ab, ex); o.ro = mix(o.ro, .14, ex);
      mixv(o, .62, .6, .57, .35 * bank * ss(.4, .7, fbm(u, v, 16, 3, s + 6)));
    };
  });

def('manhole', { name: 'Manhole cover', g: 0, look: { depth: .04, puddle: .15, tile: 1.4 },
  p: [['radius', 'Cover size', .15, .32, .01, .24], ['rust', 'Rust', 0, 1, .01, .35], ['wear', 'Polished wear', 0, 1, .01, .5], ['cracks', 'Cracks around it', 0, 1, .01, .4]],
  sel: [['pattern', 'Cover pattern', [['grid', 'Diamond grid'], ['rings', 'Rings and spokes'], ['drain', 'Slotted drain']]], ['collar', 'Collar', [['round', 'Round'], ['square', 'Square']]]] },
  (P, s) => {
    const R0 = P.radius, cB = cells(5, s + 11, .9), cA = cells(26, s + 12, .9), sq = P.collar === 'square', cr = R0 + .07;
    return (u, v, o) => {
      asphalt(u, v, s, o);
      const dx = u - .5, dy = v - .5, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx), cd = sq ? Math.max(Math.abs(dx), Math.abs(dy)) : r;
      if (cd >= cr) { applyCrack(o, crackMask(cB, cA, u, v, s, P.cracks, ss(cr + .15, cr, cd))); return; }
      const n = fbm(u, v, 24, 4, s + 2); col(o, KERB, .46 + .1 * n); o.h = .715 + .01 * n; o.ro = .85;
      if (cd > cr - .006) { o.h -= .06; grey(o, .08); o.ro = .9; }
      if (r >= R0 + .03) return;
      const rn = fbm(u, v, 48, 3, s + 5); let hh, raised = 0;
      if (r >= R0) { hh = .735 + .01 * rn; raised = .6; }
      else {
        const lr = r / R0; hh = .69;
        if (lr > .92) { hh = .705; raised = .8; }
        else if (P.pattern === 'grid') { const k = 11, c = .7071, X = (dx - dy) * c / R0 * k, Y = (dx + dy) * c / R0 * k, fx = X - Math.floor(X) - .5, fy = Y - Math.floor(Y) - .5, st = ss(.36, .28, Math.max(Math.abs(fx), Math.abs(fy))); hh += .025 * st; raised = st; }
        else if (P.pattern === 'rings') { const rg = ss(.3, .2, Math.abs(((lr * 7) % 1) - .5)), sp = ss(.06, .03, Math.abs(((a / (2 * Math.PI) * 12 + 12) % 1) - .5) * lr), m = Math.max(rg, lr > .2 ? sp : 0); hh += .025 * m; raised = m; }
        else { const ring = (lr * 5) % 1, seg = (a / (2 * Math.PI) * 16 + 16) % 1; if (lr > .15 && ring > .3 && ring < .72 && seg > .14 && seg < .86) { hh = .08; raised = -1; } }
        if (Math.min(Math.hypot(dx - .62 * R0, dy), Math.hypot(dx + .62 * R0, dy)) < .012) { hh = .3; raised = -1; }
      }
      o.h = hh;
      if (raised < 0) { grey(o, .03); o.ro = .9; return; }
      const c = .2 + .05 * rn + .16 * raised * P.wear; rgb(o, c, c * .97, c * .95); o.ro = .5 - .25 * raised * P.wear;
      const rs = P.rust * (1 - raised * .7) * ss(.35, .65, fbm(u, v, 16, 4, s + 9)); mixc(o, RUST, rs * .8); o.ro += (.9 - o.ro) * rs;
    };
  });

def('rail', { name: 'Railway track', g: 0, look: { depth: .09, puddle: 0, tile: 2 },
  p: [['sleepers', 'Sleepers per tile', 3, 8, 1, 5], ['rust', 'Rust', 0, 1, .01, .5], ['weeds', 'Weeds', 0, 1, .01, .3]],
  sel: [['sleeper', 'Sleepers', [['wood', 'Timber'], ['concrete', 'Concrete']]]] },
  (P, s) => {
    const C = cells(44, s + 3, .95), K = P.sleepers | 0, conc = P.sleeper === 'concrete', RA = .36, RB = .64;
    return (u, v, o) => {
      vor(C, u, v);
      const e = (V2 - V1) * .5, hr = hash(VID, 1, s), st = Math.pow(ss(0, .28, e), .6), ed = Math.min(u, 1 - u), tn = (.42 + .24 * hr) * (.62 + .38 * st);
      o.h = .28 + .22 * st + .08 * (hr - .5) + .12 * ss(0, .16, ed); rgb(o, tn * 1.03, tn, tn * .93); o.ro = .92;
      mixc(o, RUST, P.rust * .5 * ss(.2, 0, Math.min(Math.abs(u - RA), Math.abs(u - RB))));
      weeds(o, u, v, s, P.weeds * ss(.52, .66, fbm(u, v, 6, 4, s + 9)) * (ed < .16 ? 1 : .35));
      const sv = (v * K) % 1, sk = Math.floor(v * K), sw = .36, jx = (hash(sk % K, 2, s) - .5) * .02;
      if (sv < sw && u > .15 + jx && u < .85 + jx) {
        const b = ss(0, .006, Math.min(sv, sw - sv) / K) * ss(0, .006, Math.min(u - .15 - jx, .85 + jx - u));
        if (conc) { const n = fbm(u, v, 32, 4, s + 11); o.h = .5 + .14 * b + .01 * n; col(o, KERB, .5 + .08 * n); o.ro = .85; }
        else { const gr = vn(u * 6, v * K * 40, 6, K * 40, s + sk % K), rg = .5 + .5 * Math.sin((v * K * 3 + gr * 2 + hash(sk % K, 3, s) * 9) * 12); o.h = .5 + .12 * b + .02 * rg - .06 * ss(.93, .99, gr); const c = .7 + .2 * rg + .2 * gr; rgb(o, .3 * c, .22 * c, .16 * c); mixv(o, .32, .3, .28, P.rust * .4); o.ro = .88; }
        for (let q = 0; q < 2; q++) { const dx = Math.abs(u - (q ? RB : RA)); if (dx < .045 && sv > .06 && sv < sw - .06) { o.h = Math.max(o.h, .66); rgb(o, .2, .16, .13); o.ro = .7; if (dx > .03 && dx < .04) { o.h = .7; grey(o, .25); } } }
      }
      for (let q = 0; q < 2; q++) {
        const dx = Math.abs(u - (q ? RB : RA)); if (dx >= .026) continue;
        if (dx >= .011) { o.h = Math.max(o.h, .72); const rc = .75 + .5 * fbm(u, v, 24, 3, s + 13); rgb(o, .34 * rc, .2 * rc, .12 * rc); mixv(o, .3, .29, .28, 1 - P.rust); o.ro = .85; }
        else { o.h = 1 - .05 * (dx / .011) ** 2; if (dx < .0075) { rgb(o, .68, .68, .66); o.ro = .18; } else { rgb(o, .36, .24, .16); o.ro = .75; } }
      }
    };
  });

def('dirt', { name: 'Dirt track', g: 0, look: { depth: .07, puddle: .28, tile: 1.8 },
  p: [['ruts', 'Rut depth', 0, 1, .01, .65], ['gravel', 'Gravel', 0, 1, .01, .5], ['grass', 'Grass strip', 0, 1, .01, .7]] },
  (P, s) => {
    const C = cells(36, s + 5, .9);
    return (u, v, o) => {
      const g = fbm(u, v, 4, 5, s), d = fbm(u, v, 32, 4, s + 1); o.h = .55 + .2 * (g - .5) + .05 * (d - .5);
      let rm = 0; const mx = .025 * Math.sin(2 * Math.PI * v * 2 + s) + .012 * Math.sin(2 * Math.PI * v * 5 + 1.3 * s);
      for (let q = 0; q < 2; q++) { const dx = u - ((q ? .7 : .3) + mx), m = Math.exp(-((dx / .055) ** 2)), f = (v * 36 + Math.abs(dx) * 14) % 1; o.h += -P.ruts * .28 * m + .03 * P.ruts * m * ss(.3, .15, Math.abs(f - .5)); if (m > rm) rm = m; }
      const gn = fbm(u, v, 16, 3, s + 3), gm = Math.max(ss(.075, .035, Math.abs(u - .5) + (gn - .5) * .06), ss(.08, .04, Math.min(u, 1 - u) + (gn - .5) * .05)) * P.grass * ss(.3, .45, gn + .1);
      const tn = .8 + .4 * d; rgb(o, .4 * tn, .3 * tn, .2 * tn); o.ro = .95; const wet = rm * P.ruts * .35; shade(o, 1 - wet); o.ro -= wet * .4;
      vor(C, u, v); const st = hash(VID, 4, s) < P.gravel * .7 ? ss(.05, .25, (V2 - V1) * .5) * (1 - gm) : 0, sc = .35 + .2 * hash(VID, 5, s);
      o.h += .07 * st; mixv(o, sc, sc * .95, sc * .9, st);
      if (gm > 0) { const bl = nz(u, v, 256, s + 7); o.h += gm * (.08 + .07 * bl); mixv(o, .22 * (.7 + .6 * bl), .34 * (.7 + .6 * bl), .1, gm); o.ro = mix(o.ro, .9, gm); }
    };
  });

/* =====================================================================
   Paths and paving
   ===================================================================== */
const GRAV = { grey: [[.46, .46, .45], [.36, .36, .37], [.56, .55, .53], [.29, .29, .31]], beige: [[.62, .55, .44], [.53, .46, .37], [.7, .64, .54], [.46, .41, .35]], mixed: [[.56, .46, .36], [.43, .43, .45], [.64, .6, .52], [.36, .31, .29], [.52, .37, .31]] };
def('gravel', { name: 'Gravel path', g: 1, look: { depth: .06, puddle: .12, tile: 1 },
  p: [['size', 'Stones across', 10, 40, 1, 20], ['round', 'Roundness', .3, 1.5, .01, .7], ['sand', 'Sand fill', 0, 1, .01, .3]],
  sel: [['color', 'Stone colour', [['grey', 'Grey'], ['beige', 'Beige'], ['mixed', 'Mixed']]]] },
  (P, s) => {
    const n = P.size | 0, A = cells(n, s, 1), B = cells(n * 2, s + 5, 1), pal = GRAV[P.color];
    return (u, v, o) => {
      vor(A, u, v); const a = Math.pow(ss(0, .45, (V2 - V1) * .5), P.round) * (.75 + .4 * hash(VID, 2, s)), ia = VID;
      vor(B, u, v); const b = Math.pow(ss(0, .45, (V2 - V1) * .5), P.round) * (.55 + .35 * hash(VID, 2, s + 1)), ib = VID + 99999;
      const top = Math.max(a, b), id = a >= b ? ia : ib, sd = .15 + .4 * P.sand + .04 * fbm(u, v, 48, 3, s + 4), sh = .12 + .75 * top + .04 * (fbm(u, v, 64, 2, s + 6) - .5);
      if (sh >= sd) { col(o, pick(pal, hash(id, 3, s)), .8 + .4 * nz(u, v, 128, s + id % 13) + .15 * top); o.h = sh; o.ro = .8 - .2 * top; }
      else { const t = .8 + .3 * nz(u, v, 256, s + 8); rgb(o, .55 * t, .49 * t, .4 * t); o.h = sd; o.ro = .97; }
    };
  });

const STONE = [[.42, .41, .4], [.5, .42, .34], [.36, .38, .42], [.29, .28, .28], [.47, .45, .41]];
function stonesPx(P, s, wall) {
  const n = P.count | 0, C = cells(n, s, P.jitter), ay = wall ? 1.9 : 1, g = P.gap;
  return (u, v, o) => {
    vor(C, u, v, ay);
    const e = (V2 - V1) * .5, id = VID, hr = hash(id, 1, s), h2 = hash(id, 2, s), h3 = hash(id, 3, s), sf = fbm(u, v, 24, 4, s + 5);
    const dome = Math.pow(ss(g * .5, g * .5 + .35, e), wall ? .3 : .5), tilt = ((u * n - VCX) * (h2 - .5) + (v * n - VCY) * (h3 - .5)) * .12;
    const st = .45 + .4 * dome + .12 * (hr - .5) + tilt + .07 * (sf - .5), mo = (wall ? .05 : .12) + .08 * fbm(u, v, 64, 3, s + 6), m = ss(g * .5 - .005, g * .5 + .025, e + (sf - .5) * .04);
    const pc = pick(STONE, hr), tn = .75 + .5 * fbm(u, v, 32, 4, s + (id % 7)), sp = nz(u, v, 256, s + 9) > .8 ? .08 : 0, pol = .08 * dome * P.wear, mt = .8 + .4 * fbm(u, v, 48, 3, s + 12);
    rgb(o, mix((wall ? .34 : .46) * mt, pc[0] * tn + sp + pol, m), mix((wall ? .33 : .41) * mt, pc[1] * tn + sp + pol, m), mix((wall ? .31 : .33) * mt, pc[2] * tn + sp + pol, m));
    const ms = P.moss * ss(.42, .58, fbm(u, v, 8, 4, s + 50)) * (1 - ss(g * .5, g * .5 + .09, e)); mixc(o, MOSS, ms);
    o.h = mix(mo, st, m) + .03 * ms; o.ro = mix(.95, .85 - .35 * P.wear * dome, m);
  };
}
def('cobble', { name: 'Cobblestone', g: 1, look: { depth: .06, puddle: .18, tile: 1.4 },
  p: [['count', 'Stones across', 6, 22, 1, 12], ['jitter', 'Irregularity', 0, 1, .01, .7], ['gap', 'Joint width', .04, .3, .01, .12], ['wear', 'Polish', 0, 1, .01, .5], ['moss', 'Moss', 0, 1, .01, .35]] },
  (P, s) => stonesPx(P, s, false));

const BRICK = { clay: [[.55, .24, .16], [.62, .3, .2], [.48, .2, .15], [.58, .33, .24]], charcoal: [[.25, .25, .26], [.32, .31, .3], [.2, .2, .21], [.38, .37, .35]], mixed: [[.55, .3, .2], [.42, .4, .37], [.6, .5, .36], [.3, .28, .27]] };
def('pavers', { name: 'Brick pavers', g: 1, look: { depth: .04, puddle: .12, tile: 1.3 },
  p: [['units', 'Size (units per tile)', 4, 24, 4, 12], ['joint', 'Joint width', .02, .3, .01, .1], ['bevel', 'Bevel', .02, .4, .01, .12], ['wear', 'Chipping', 0, 1, .01, .35], ['weeds', 'Weeds', 0, 1, .01, .25]],
  sel: [['pattern', 'Pattern', [['herring', 'Herringbone'], ['running', 'Running bond'], ['basket', 'Basket weave']]], ['color', 'Colour', [['clay', 'Clay'], ['charcoal', 'Charcoal'], ['mixed', 'Mixed']]]] },
  (P, s) => {
    const K = P.units | 0, j = P.joint * .5, pal = BRICK[P.color];
    return (u, v, o) => {
      const px = u * K, py = v * K; let ox, oy, w = 2, h = 1;
      if (P.pattern === 'running') { const row = Math.floor(py), off = row & 1; ox = Math.floor((px - off) / 2) * 2 + off; oy = row; }
      else if (P.pattern === 'herring') { const cx = Math.floor(px), cy = Math.floor(py), c = (((cx + cy) % 4) + 4) % 4; if (c === 0) { ox = cx; oy = cy; } else if (c === 1) { ox = cx - 1; oy = cy; } else if (c === 2) { ox = cx; oy = cy; w = 1; h = 2; } else { ox = cx; oy = cy - 1; w = 1; h = 2; } }
      else { const bx = Math.floor(px / 2), by = Math.floor(py / 2); if ((bx + by) & 1) { ox = bx * 2; oy = by * 2 + Math.floor(py - by * 2); } else { ox = bx * 2 + Math.floor(px - bx * 2); oy = by * 2; w = 1; h = 2; } }
      const e = Math.min(px - ox, ox + w - px, py - oy, oy + h - py), hr = hash(((ox % K) + K) % K, ((oy % K) + K) % K, s), ch = fbm(u, v, K * 4, 3, s + 8);
      const e2 = e - j - (ch - .5) * .1 * P.wear - (ch > .7 ? .05 * P.wear : 0), sf = fbm(u, v, 64, 3, s + 3);
      if (e2 < 0) { const mt = .85 + .3 * sf; rgb(o, .5 * mt, .47 * mt, .42 * mt); mixv(o, .18, .3, .08, P.weeds * ss(.5, .62, fbm(u, v, 6, 4, s + 60))); o.h = .15 + .06 * fbm(u, v, 48, 3, s + 4); o.ro = .95; return; }
      const b = Math.pow(ss(0, P.bevel, e2), .6); col(o, pick(pal, hr), (.78 + .44 * fbm(u, v, 24, 4, s + Math.floor(hr * 97))) * (1 - .25 * (1 - b)));
      o.h = .35 + .5 * b + .06 * (hr - .5) + .05 * (sf - .5); o.ro = .8;
    };
  });

const HEXC = { concrete: [[.55, .54, .52], [.48, .47, .46], [.6, .58, .55], [.42, .41, .41]], terracotta: [[.62, .34, .22], [.55, .3, .2], [.68, .42, .28], [.5, .36, .28]], slate: [[.27, .3, .34], [.22, .24, .27], [.33, .35, .38], [.3, .29, .3]] };
def('hex', { name: 'Hex pavers', g: 1, look: { depth: .045, puddle: .1, tile: 1.5 },
  p: [['joint', 'Joint width', .02, .2, .005, .06], ['bevel', 'Bevel', .02, .4, .01, .07], ['uneven', 'Uneven setting', 0, 1, .01, .4], ['moss', 'Moss', 0, 1, .01, .25]],
  sel: [['size', 'Size', [['large', 'Large'], ['medium', 'Medium'], ['small', 'Small']]], ['color', 'Colour', [['concrete', 'Concrete'], ['terracotta', 'Terracotta'], ['slate', 'Slate']]]] },
  (P, s) => {
    const CR = P.size === 'large' ? [5, 6] : P.size === 'small' ? [12, 14] : [7, 8], C = CR[0], R = CR[1], W = 1.7320508, TX = C * W, TY = R * 1.5, pal = HEXC[P.color];
    return (u, v, o) => {
      const X = u * TX, Y = v * TY, j0 = Math.floor(Y / 1.5); let bd = 1e9, bx = 0, by = 0, bi = 0, bj = 0;
      for (let dj = -1; dj <= 1; dj++) { const j = j0 + dj, off = (j & 1) * .5, cy = (j + .5) * 1.5, i0 = Math.floor(X / W - off); for (let di = -1; di <= 1; di++) { const ii = i0 + di, cx = (ii + .5 + off) * W, d = (X - cx) ** 2 + (Y - cy) ** 2; if (d < bd) { bd = d; bx = cx; by = cy; bi = ii; bj = j; } } }
      const qx = Math.abs(X - bx), qy = Math.abs(Y - by), ed = .866 - Math.max(qx, .5 * qx + .866 * qy), hr = hash(((bi % C) + C) % C, ((bj % R) + R) % R, s), sf = fbm(u, v, 48, 3, s + 2);
      const e2 = ed - P.joint + (sf - .5) * .03;
      if (e2 < 0) { const mt = .8 + .3 * sf; rgb(o, .42 * mt, .4 * mt, .36 * mt); mixc(o, GRASS, P.moss * ss(.45, .6, fbm(u, v, 6, 4, s + 9))); o.h = .12 + .06 * fbm(u, v, 64, 3, s + 3); o.ro = .95; return; }
      const b = Math.pow(ss(0, P.bevel, e2), .6); col(o, pick(pal, hr), (.8 + .4 * fbm(u, v, 20, 4, s + Math.floor(hr * 61))) * (1 - .2 * (1 - b)));
      o.h = .4 + .45 * b + (hr - .5) * .12 * P.uneven + .04 * (sf - .5); o.ro = .82;
    };
  });

def('slabs', { name: 'Sidewalk slabs', g: 1, look: { depth: .03, puddle: .08, tile: 1.6 },
  p: [['slabs', 'Slabs per tile', 1, 4, 1, 2], ['heave', 'Heaved slabs', 0, 1, .01, .4], ['cracks', 'Cracked slabs', 0, 1, .01, .3], ['stains', 'Stains', 0, 1, .01, .5]] },
  (P, s) => {
    const n = P.slabs | 0, C = cells(n * 2, s + 3, .9);
    return (u, v, o) => {
      const px = u * n, py = v * n, ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy, ed = Math.min(fx, 1 - fx, fy, 1 - fy) / n;
      const hr = hash(ix, iy, s), h2 = hash(ix, iy, s + 1), h3 = hash(ix, iy, s + 2), gr = ss(.004, .0015, ed), band = ss(.022, .014, ed);
      const br = vn(u * 12, v * 256, 12, 256, s + 5), tilt = P.heave * (((fx - .5) * (h2 - .5) + (fy - .5) * (h3 - .5)) * .15 + (hr - .5) * .08);
      const c = .47 + .07 * (hr - .5) + .06 * (fbm(u, v, 8, 4, s + 7) - .5) + .03 * band - .06 * (br - .5) * (1 - band);
      rgb(o, c, c * .99, c * .96); shade(o, 1 - .3 * ss(.6, .7, fbm(u, v, 6, 4, s + 9)) * P.stains);
      vor(C, u, v); const ck = hash(VID, 7, s) < P.cracks ? ss(.035, .008, (V2 - V1) + (fbm(u, v, 24, 2, s + 8) - .5) * .05) * (1 - band) : 0;
      o.h = .7 + tilt + .012 * (br - .5) * (1 - band) - .25 * gr + .01 * (fbm(u, v, 32, 3, s + 6) - .5) - .15 * ck;
      shade(o, (1 - .6 * ck) * (1 - .5 * gr)); o.ro = .85 - .12 * band;
    };
  });

const TACT = { yellow: [.86, .66, .1], red: [.55, .25, .2], grey: [.56, .55, .53] };
def('tactile', { name: 'Tactile paving', g: 1, look: { depth: .035, puddle: .05, tile: .9 },
  p: [['slabs', 'Slabs per tile', 1, 2, 1, 2], ['dots', 'Studs per row', 4, 8, 1, 6], ['dirt', 'Dirt', 0, 1, .01, .3]],
  sel: [['style', 'Pattern', [['dots', 'Warning studs'], ['bars', 'Guidance bars']]], ['color', 'Colour', [['yellow', 'Yellow'], ['grey', 'Grey'], ['red', 'Red']]]] },
  (P, s) => {
    const k = P.slabs | 0, d = P.dots | 0, c0 = TACT[P.color], m = .07;
    return (u, v, o) => {
      const sx = u * k, sy = v * k, fx = sx - Math.floor(sx), fy = sy - Math.floor(sy), jt = ss(.004, .0015, Math.min(fx, 1 - fx, fy, 1 - fy) / k);
      let bump = 0;
      if (fx > m && fx < 1 - m && fy > m && fy < 1 - m) {
        const lx = (fx - m) / (1 - 2 * m) * d, ly = (fy - m) / (1 - 2 * m) * d, cx = Math.floor(lx) + .5, cy = Math.floor(ly) + .5;
        if (P.style === 'dots') bump = ss(.36, .27, Math.hypot(lx - cx, ly - cy)); else { const yy = ly / d; bump = ss(.2, .13, Math.abs(lx - cx)) * ss(0, .03, yy) * ss(1, .97, yy); }
      }
      const sf = fbm(u, v, 32, 3, s), hr = hash(Math.floor(sx), Math.floor(sy), s);
      col(o, c0, (.88 + .15 * sf + .08 * (hr - .5)) * (1 + .1 * bump * (1 - P.dirt)));
      mixv(o, .22, .2, .17, P.dirt * ss(.38, .62, fbm(u, v, 8, 4, s + 5)) * (1 - .8 * bump)); shade(o, 1 - .6 * jt);
      o.h = .45 + .28 * Math.sqrt(bump) - .3 * jt + .012 * (sf - .5); o.ro = .8 - .2 * bump * (1 - P.dirt);
    };
  });

def('grasspave', { name: 'Grass pavers', g: 1, look: { depth: .07, puddle: .12, tile: 1.4 },
  p: [['cells', 'Openings per tile', 4, 10, 1, 6], ['grass', 'Grass', 0, 1, .01, .7], ['wear', 'Dirt on concrete', 0, 1, .01, .3]],
  sel: [['hole', 'Openings', [['square', 'Square'], ['round', 'Round']]]] },
  (P, s) => {
    const k = P.cells | 0, rnd = P.hole === 'round';
    return (u, v, o) => {
      const X = u * k, Y = v * k, fx = X - Math.floor(X) - .5, fy = Y - Math.floor(Y) - .5, e = rnd ? .31 - Math.hypot(fx, fy) : .29 - Math.max(Math.abs(fx), Math.abs(fy));
      const bx = (X / 2) % 1, by = (Y / 2) % 1, jt = ss(.004, .0015, Math.min(bx, 1 - bx, by, 1 - by) * 2 / k);
      const n = fbm(u, v, 24, 4, s), gr = P.grass * ss(.25, .45, fbm(u, v, 8, 4, s + 3));
      if (e <= 0) {
        const b = ss(0, .05, -e); o.h = .42 + .3 * Math.sqrt(b) - .2 * jt + .01 * (n - .5); col(o, KERB, .44 + .1 * n);
        shade(o, (1 - .25 * P.wear * ss(.4, .7, fbm(u, v, 10, 3, s + 5))) * (1 - .5 * jt)); mixc(o, GRASS, gr * ss(.03, 0, -e) * .6); o.ro = .85; return;
      }
      o.h = .3 + .04 * fbm(u, v, 48, 3, s + 6); rgb(o, .3, .22, .15); shade(o, .8 + .4 * n); o.ro = .95;
      const g = Math.min(1, gr * 1.4) * (.7 + .3 * ss(0, .05, e)); if (g > 0) { const bl = nz(u, v, 256, s + 7); o.h += g * (.2 + .14 * bl); mixv(o, .22 * (.7 + .6 * bl), .38 * (.7 + .6 * bl), .1, g); o.ro = .9; }
    };
  });

const WOOD = { oak: [.55, .38, .22], teak: [.45, .27, .15], grey: [.5, .48, .45] }, NAILX = [.22, .78];
def('planks', { name: 'Wood boardwalk', g: 1, look: { depth: .045, puddle: .06, tile: 1.6 },
  p: [['boards', 'Boards per tile', 3, 10, 1, 6], ['weather', 'Weathering', 0, 1, .01, .4], ['rust', 'Nail rust', 0, 1, .01, .4]],
  sel: [['wood', 'Wood', [['oak', 'Oak'], ['teak', 'Teak'], ['grey', 'Silvered']]]] },
  (P, s) => {
    const nb = P.boards | 0, wc = WOOD[P.wood], wt = P.weather * .8, c0 = mix(wc[0], .52, wt), c1 = mix(wc[1], .5, wt), c2 = mix(wc[2], .47, wt);
    return (u, v, o) => {
      const bx = u * nb, b = Math.floor(bx), fx = bx - b, bw = ((b % nb) + nb) % nb, sv = v * 2 + hash(bw, 1, s), sg = Math.floor(sv), fy = sv - sg, sid = bw * 2 + (((sg % 2) + 2) % 2), hr = hash(sid, 3, s);
      const gx = Math.min(fx, 1 - fx) / nb, gy = Math.min(fy, 1 - fy) / 2;
      if (gx < .0035 || gy < .002) { rgb(o, .04, .035, .03); o.h = .08; o.ro = .95; return; }
      const gr = vn(u * nb * 14, v * 3, nb * 14, 3, s + sid), rg = .5 + .5 * Math.sin((fx * 2.4 + 1.6 * vn(u * nb * 2, v * 5, nb * 2, 5, s + sid * 3)) * 16 + hr * 40);
      let hh = .62 + .05 * Math.sin(Math.PI * fx) + (.015 + .05 * P.weather) * (rg - .5) + .02 * (gr - .5); hh = .3 + (hh - .3) * Math.sqrt(ss(.0035, .007, gx) * ss(.002, .005, gy));
      const tn = .75 + .35 * rg + .15 * (hr - .5) + .1 * gr; rgb(o, c0 * tn, c1 * tn, c2 * tn); o.ro = .72 + .18 * P.weather;
      for (let k = 0; k < 3; k++) {
        let dy = v - (k + .5) / 3; dy -= Math.round(dy);
        for (let q = 0; q < 2; q++) { const dx = (fx - NAILX[q]) / nb, r = Math.hypot(dx, dy); if (r < .0045) { hh -= .02; grey(o, .12); o.ro = .4; } else if (Math.abs(dx) < .003 && dy > 0 && dy < .035) mixv(o, .35, .18, .08, P.rust * (1 - dy / .035) * .7); }
      }
      o.h = hh;
    };
  });

const FT = { white: [[.86, .86, .84], [.83, .83, .81], [.88, .87, .85]], terracotta: [[.66, .36, .22], [.6, .32, .2], [.7, .4, .26]], slate: [[.26, .28, .3], [.3, .31, .33], [.22, .24, .26]], green: [[.2, .4, .33], [.22, .44, .36], [.18, .36, .3]] }, DARKT = [.08, .08, .09], LIGHTT = [.85, .84, .8];
def('tiles', { name: 'Floor tiles', g: 1, look: { depth: .025, puddle: .04, tile: 1.2 },
  p: [['tiles', 'Tiles per row', 2, 12, 1, 6], ['grout', 'Grout width', .02, .15, .005, .05], ['uneven', 'Uneven tiles', 0, 1, .01, .3], ['dirt', 'Dirt and chips', 0, 1, .01, .3]],
  sel: [['style', 'Layout', [['plain', 'Grid'], ['checker', 'Checker'], ['offset', 'Offset']]], ['color', 'Colour', [['white', 'White'], ['terracotta', 'Terracotta'], ['slate', 'Slate'], ['green', 'Green']]], ['finish', 'Finish', [['glazed', 'Glazed'], ['matte', 'Matte']]]] },
  (P, s) => {
    const n = P.tiles | 0, g = P.grout * .5, pal = FT[P.color], glz = P.finish === 'glazed', alt = P.color === 'white' ? DARKT : LIGHTT;
    return (u, v, o) => {
      const Y = v * n, iy = Math.floor(Y); let X = u * n; if (P.style === 'offset') X += (iy & 1) * .5;
      const ix = Math.floor(X), fx = X - ix, fy = Y - iy, iw = ((ix % n) + n) % n, hr = hash(iw, iy, s);
      const cn = Math.hypot(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy)), chip = hash(iw, iy, s + 3) < P.dirt * .5 ? ss(.09, .05, cn) : 0, e = Math.min(fx, 1 - fx, fy, 1 - fy) - g - chip * .06;
      if (e < 0) { const n2 = fbm(u, v, 64, 3, s + 4); grey(o, .52 + .1 * n2); shade(o, 1 - .5 * P.dirt * ss(.3, .7, fbm(u, v, 12, 3, s + 5))); o.h = .2 + .04 * n2; o.ro = .95; return; }
      const b = ss(0, .035, e), pc = (P.style === 'checker' && ((ix + iy) & 1)) ? alt : pick(pal, hr);
      col(o, pc, (.92 + .1 * fbm(u, v, 8, 3, s + Math.floor(hr * 40))) * (1 - .12 * (1 - b))); shade(o, 1 - .2 * P.dirt * (1 - b));
      o.h = .64 + .22 * Math.sqrt(b) + P.uneven * (.08 * (hr - .5) + .06 * (fx - .5) * (hash(iw, iy, s + 1) - .5)); o.ro = glz ? .1 + .15 * P.dirt : .7;
    };
  });

/* =====================================================================
   Walls and roofs
   ===================================================================== */
const BRW = { red: [[.55, .24, .16], [.6, .28, .18], [.48, .2, .14], [.52, .27, .2], [.42, .18, .13]], brown: [[.42, .27, .18], [.5, .33, .22], [.36, .24, .17], [.46, .3, .2]], yellow: [[.72, .6, .42], [.66, .55, .38], [.6, .5, .36], [.7, .62, .48]], white: [[.85, .84, .8], [.82, .81, .78], [.88, .87, .84]] };
def('brickwall', { name: 'Brick wall', g: 2, look: { depth: .05, puddle: 0, tile: 1.2 },
  p: [['bricks', 'Bricks per row', 2, 8, 1, 4], ['joint', 'Mortar joint', .04, .2, .005, .09], ['wear', 'Chipped edges', 0, 1, .01, .3], ['soot', 'Soot streaks', 0, 1, .01, .3], ['salt', 'Efflorescence', 0, 1, .01, .2]],
  sel: [['bond', 'Bond', [['running', 'Stretcher'], ['flemish', 'Flemish'], ['stack', 'Stack']]], ['color', 'Brick', [['red', 'Red'], ['brown', 'Brown'], ['yellow', 'London stock'], ['white', 'Painted white']]]] },
  (P, s) => {
    const C = P.bricks | 0, bond = P.bond, W = bond === 'flemish' ? 3 * C : 2 * C, R = Math.max(2, Math.round(W * .75) * 2), rh = W / R, j = P.joint * .5, pal = BRW[P.color], W2 = W * 2;
    return (u, v, o) => {
      const px = u * W, yr = v * R, row = Math.floor(yr), py = (yr - row) * rh; let ox, w = 2;
      if (bond === 'running') { const off = row & 1; ox = Math.floor((px - off) / 2) * 2 + off; }
      else if (bond === 'stack') ox = Math.floor(px / 2) * 2;
      else { const off = (row & 1) * 1.5, q = px - off, per = Math.floor(q / 3), f = q - per * 3; if (f < 2) ox = per * 3 + off; else { ox = per * 3 + 2 + off; w = 1; } }
      const id = ((Math.round(ox * 2) % W2) + W2) % W2, hr = hash(id, row, s), ch = fbm(u, v, W * 3, 3, s + 8);
      const e = Math.min(px - ox, ox + w - px, py, rh - py) - j - (ch - .5) * .06 * P.wear - (ch > .72 ? .05 * P.wear : 0);
      if (e < 0) { const mt = .8 + .3 * fbm(u, v, 64, 3, s + 4); rgb(o, .56 * mt, .54 * mt, .5 * mt); o.h = .18 + .05 * fbm(u, v, 48, 3, s + 5); o.ro = .95; }
      else {
        const b = Math.pow(ss(0, .07, e), .5), pit = nz(u, v, 256, s + 6) > .86 ? 1 : 0;
        col(o, pick(pal, hr), (.8 + .4 * fbm(u, v, 24, 4, s + Math.floor(hr * 97))) * (1 - .2 * (1 - b)) * (1 - .25 * pit));
        o.h = .6 + .3 * b + .05 * (hr - .5) + .03 * (fbm(u, v, 64, 3, s + 3) - .5) + ((px - ox) / w - .5) * (hash(id, row, s + 1) - .5) * .08 - .03 * pit; o.ro = .86;
      }
      shade(o, 1 - .45 * P.soot * ss(.45, .75, vn(u * W * 2, v * 2, W * 2, 2, s + 9)));
      const ef = P.salt * ss(.55, .68, fbm(u, v, 6, 4, s + 11)); mixv(o, .86, .85, .82, ef * .7); o.ro = mix(o.ro, .97, ef);
    };
  });

def('wall', { name: 'Stone wall', g: 2, look: { depth: .08, puddle: 0, tile: 1.5 },
  p: [['count', 'Stones across', 4, 14, 1, 7], ['jitter', 'Irregularity', 0, 1, .01, .85], ['gap', 'Mortar width', .06, .4, .01, .16], ['wear', 'Weathering', 0, 1, .01, .2], ['moss', 'Moss', 0, 1, .01, .2]] },
  (P, s) => stonesPx(P, s, true));

const TERRA = [[.62, .32, .2], [.55, .28, .18], [.5, .36, .28], [.66, .4, .26], [.42, .3, .26]];
def('roof', { name: 'Clay roof tiles', g: 2, look: { depth: .08, puddle: 0, tile: 1.4 },
  p: [['cols', 'Tile columns', 3, 8, 1, 5], ['rows', 'Tile rows', 3, 10, 1, 7], ['mess', 'Misalignment', 0, 1, .01, .3], ['moss', 'Moss and lichen', 0, 1, .01, .35]] },
  (P, s) => {
    const C = (P.cols | 0) * 2, R = P.rows | 0;
    return (u, v, o) => {
      const px = u * C, cc = Math.floor(px), fx = px - cc, py = v * R + (hash(cc, 0, s) - .5) * P.mess * .4, row = Math.floor(py), fy = py - row, hr = hash(cc, ((row % R) + R) % R, s), cap = (cc & 1) === 0;
      const q = 2 * fx - 1, pr = Math.sqrt(Math.max(0, 1 - q * q));
      o.h = (cap ? .38 + .45 * pr + .14 * fy : .08 + .22 * q * q + .1 * fy) + .02 * ss(.9, 1, fy) + .03 * (fbm(u, v, 48, 3, s + 4) - .5);
      col(o, pick(TERRA, hr), (.8 + .4 * fbm(u, v, 16, 4, s + Math.floor(hr * 50))) * (cap ? 1 : .84) * (1 - .25 * ss(.9, 1, fy)) * (.85 + .3 * vn(u * C * 6, v * 2, C * 6, 2, s + 9)));
      const ms = P.moss * ss(.48, .62, fbm(u, v, 6, 4, s + 7)) * (cap ? ss(.35, 0, fy) + .2 : .8); mixv(o, .2, .27, .09, ms);
      if (P.moss > 0 && nz(u, v, 128, s + 11) > .82) { o.r += .12 * P.moss; o.g += .1 * P.moss; }
      o.h += .03 * ms; o.ro = .75 + .2 * ms;
    };
  });

const SHG = { charcoal: [.2, .2, .21], brown: [.33, .24, .18], slate: [.3, .33, .36], red: [.42, .18, .14], green: [.22, .3, .24] };
def('shingles', { name: 'Asphalt shingles', g: 2, look: { depth: .05, puddle: 0, tile: 1.4 },
  p: [['rows', 'Courses per tile', 6, 14, 1, 9], ['tabs', 'Tabs per course', 3, 8, 1, 4], ['streak', 'Algae streaks', 0, 1, .01, .35], ['wear', 'Granule loss', 0, 1, .01, .2]],
  sel: [['color', 'Colour', [['charcoal', 'Charcoal'], ['brown', 'Brown'], ['slate', 'Slate'], ['red', 'Red'], ['green', 'Green']]]] },
  (P, s) => {
    const R = P.rows | 0, T = P.tabs | 0, base = SHG[P.color];
    return (u, v, o) => {
      const py = v * R, row = Math.floor(py), fy = py - row, px = u * T - (row & 1) * .5, tab = Math.floor(px), fx = px - tab, hr = hash(((tab % T) + T) % T, row, s);
      let hh = .35 + .3 * fy + .02 * ss(.93, 1, fy); const g = nz(u, v, 256, s + 3), g2 = nz(u, v, 128, s + 4);
      col(o, base, (.7 + .5 * g) * (.85 + .3 * hr) * (1 - .2 * ss(.9, 1, fy))); if (g2 > .85) lift(o, .08);
      if (Math.min(fx, 1 - fx) / T < .0035 && fy > .42) { hh -= .14; shade(o, .45); }
      shade(o, 1 - .55 * P.streak * ss(.5, .72, vn(u * T * 4, v * 2, T * 4, 2, s + 9)));
      const wr = P.wear * ss(.68, .78, fbm(u, v, 24, 4, s + 5)); mixv(o, .12, .12, .12, wr);
      o.h = hh - .02 * wr + .015 * (g - .5); o.ro = .88 - .25 * wr;
    };
  });

const CORR = { galv: [.62, .64, .66], red: [.5, .14, .1], blue: [.18, .3, .45], green: [.2, .35, .25] };
def('corrugated', { name: 'Corrugated metal', g: 2, look: { depth: .05, puddle: 0, tile: 1.2 },
  p: [['waves', 'Corrugations per tile', 6, 24, 1, 12], ['sheets', 'Sheets per tile', 1, 4, 1, 2], ['rust', 'Rust', 0, 1, .01, .35]],
  sel: [['finish', 'Finish', [['galv', 'Galvanised'], ['red', 'Barn red'], ['blue', 'Blue'], ['green', 'Green']]]] },
  (P, s) => {
    const n = P.waves | 0, rows = P.sheets | 0, base = CORR[P.finish], galv = P.finish === 'galv';
    return (u, v, o) => {
      const ph = u * n, f = ph - Math.floor(ph), prof = .5 - .5 * Math.cos(2 * Math.PI * f), sy = v * rows, fy = sy - Math.floor(sy), wi = ((Math.floor(ph) % n) + n) % n;
      let hh = .15 + .7 * prof + .05 * fy - (fy > .985 ? .02 : 0);
      col(o, base, (galv ? .82 + .3 * vn(u * 48, v * 48, 48, 48, s + 2) : .9 + .1 * fbm(u, v, 16, 3, s + 3)) * (.9 + .15 * prof)); o.ro = galv ? .35 : .55;
      if ((wi & 1) === 0) { const d = Math.hypot((f - .5) / n, (fy - .94) / rows); if (d < .006) { hh += .05 * Math.sqrt(1 - (d / .006) ** 2); grey(o, .3); o.ro = .4; } }
      const rs = Math.min(1, P.rust * (ss(.62 - .3 * P.rust, .7 - .3 * P.rust, fbm(u, v, 4, 5, s + 5)) + .8 * ss(.75, .9, vn(u * n * 3, v * 3, n * 3, 3, s + 6)) * ss(.2, .8, fy)));
      if (rs > 0) { const rn = .6 + .8 * fbm(u, v, 64, 3, s + 8); mixv(o, .4 * rn, .2 * rn, .1 * rn, rs); o.ro += (.9 - o.ro) * rs; hh += .01 * rs * (rn - 1); }
      o.h = hh;
    };
  });

/* =====================================================================
   Industrial and terrain
   ===================================================================== */
def('plate', { name: 'Diamond plate', g: 3, look: { depth: .03, puddle: 0, tile: .8 },
  p: [['lugs', 'Lugs per row', 5, 14, 1, 8], ['wear', 'Worn lugs', 0, 1, .01, .45], ['rust', 'Rust', 0, 1, .01, .3]] },
  (P, s) => {
    const K = P.lugs | 0;
    return (u, v, o) => {
      const X = u * K, Y = v * K, ix = Math.floor(X), iy = Math.floor(Y), lx = X - ix - .5, ly = Y - iy - .5, al = ((ix + iy) & 1) ? 1 : -1, a = (lx + al * ly) * .7071, b = (ly - al * lx) * .7071;
      const bump = ss(1, .5, Math.sqrt((a / .36) ** 2 + (b / .085) ** 2)), n = fbm(u, v, 8, 4, s);
      const sc = ss(.86, .94, vn(u * 400, v * 5, 400, 5, s + 3)) * .5 + ss(.9, .96, vn(u * 6, v * 380, 6, 380, s + 4)) * .5;
      const rm = P.rust > 0 ? ss(.7 - .25 * P.rust, .76 - .25 * P.rust, fbm(u, v, 4, 5, s + 5)) : 0, rn = fbm(u, v, 64, 3, s + 6), st = .36 + .1 * (n - .5) + .1 * sc * (1 - rm) + .14 * P.wear * bump;
      rgb(o, st, st * 1.01, st * 1.04); o.ro = .42 - .25 * P.wear * bump + .1 * (1 - sc);
      const rc = .6 + .8 * rn; mixv(o, .4 * rc, .2 * rc, .1 * rc, rm); o.ro += (.92 - o.ro) * rm;
      o.h = .4 + .42 * Math.sqrt(bump) + .01 * (n - .5) + .012 * rm * (rn - .5);
    };
  });

def('grating', { name: 'Bar grating', g: 3, look: { depth: .12, puddle: 0, tile: 1 },
  p: [['bars', 'Bearing bars per tile', 8, 24, 1, 14], ['rods', 'Cross rods per tile', 2, 10, 1, 4], ['rust', 'Rust', 0, 1, .01, .25]],
  sel: [['finish', 'Finish', [['galv', 'Galvanised'], ['painted', 'Safety yellow'], ['rusted', 'Bare steel']]], ['serrated', 'Serrated bars', [['no', 'No'], ['yes', 'Yes']]]] },
  (P, s) => {
    const nb = P.bars | 0, nr = P.rods | 0, fin = P.finish, ser = P.serrated === 'yes', base = fin === 'painted' ? [.8, .6, .12] : fin === 'rusted' ? [.36, .3, .27] : [.6, .62, .63], bt = .1 / nb, rt = .0045;
    return (u, v, o) => {
      const fb = (u * nb) % 1, db = Math.min(fb, 1 - fb) / nb, fr = (v * nr) % 1, dr = Math.min(fr, 1 - fr) / nr, gn = fbm(u, v, 12, 4, s + 2);
      o.h = .03 * gn; const gk = .7 + .6 * gn; rgb(o, .11 * gk, .1 * gk, .09 * gk); o.ro = .9;
      let metal = 0, top = 0;
      if (dr < rt) { o.h = .84 + .04 * (1 - (dr / rt) ** 2); metal = 1; top = .4; }
      if (db < bt) { let hh = 1 - .02 * (db / bt) ** 2; if (ser) { const sf = (v * nb * 5) % 1; hh -= .07 * ss(.35, .5, sf) * ss(.65, .5, sf); } o.h = hh; metal = 1; top = 1 - db / bt; }
      if (!metal) return;
      col(o, base, .85 + .25 * nz(u, v, 64, s + 4) * (fin === 'galv' ? 1 : .3) + .12 * top); o.ro = fin === 'galv' ? .35 : fin === 'painted' ? .55 : .7;
      const rs = P.rust * ss(.55, .75, fbm(u, v, 24, 3, s + 5) + .2 * (1 - top)); mixc(o, RUST, rs); o.ro += (.9 - o.ro) * rs;
    };
  });

const SCI = { gunmetal: [.3, .32, .35], white: [.72, .73, .74], military: [.33, .35, .26] };
def('scifi', { name: 'Sci-fi panels', g: 3, look: { depth: .05, puddle: 0, tile: 1.6 },
  p: [['levels', 'Subdivision', 3, 7, 1, 5], ['wear', 'Edge wear', 0, 1, .01, .3]],
  sel: [['palette', 'Finish', [['gunmetal', 'Gunmetal'], ['white', 'White'], ['military', 'Olive']]]] },
  (P, s) => {
    const R = rng(s), rects = [], g = 1 / 32, base = SCI[P.palette];
    const leaf = (a, b, c, d) => rects.push({ x0: a, y0: b, x1: c, y1: d, lv: R(), kind: R(), tone: R(), cx: [a + .016, c - .016], cy: [b + .016, d - .016] });
    const split = (x0, y0, x1, y1, d) => {
      const w = x1 - x0, h = y1 - y0;
      if (d >= P.levels || (d > 1 && R() < .15) || (w < .1 && h < .1)) { leaf(x0, y0, x1, y1); return; }
      if (w > h * 1.25 || (h <= w * 1.25 && R() < .5)) { const q = Math.round((x0 + w * (.3 + .4 * R())) / g) * g; if (q <= x0 + g || q >= x1 - g) { leaf(x0, y0, x1, y1); return; } split(x0, y0, q, y1, d + 1); split(q, y0, x1, y1, d + 1); }
      else { const q = Math.round((y0 + h * (.3 + .4 * R())) / g) * g; if (q <= y0 + g || q >= y1 - g) { leaf(x0, y0, x1, y1); return; } split(x0, y0, x1, q, d + 1); split(x0, q, x1, y1, d + 1); }
    };
    split(0, 0, 1, 1, 0);
    return (u, v, o) => {
      let r = rects[0]; for (const q of rects) if (u >= q.x0 && u < q.x1 && v >= q.y0 && v < q.y1) { r = q; break; }
      const ed = Math.min(u - r.x0, r.x1 - u, v - r.y0, r.y1 - v), bev = ss(.0045, .012, ed), w = r.x1 - r.x0, h = r.y1 - r.y0, inner = ed > .035 && w > .12 && h > .12;
      let hh = .08 + (.34 + .14 * Math.floor(r.lv * 3)) * bev, tone = (.85 + .3 * r.tone) * (.92 + .16 * fbm(u, v, 16, 3, s)); o.ro = .5;
      if (inner && r.kind < .3) hh -= .07 * ss(0, .008, ed - .035);
      if (inner && r.kind > .72) { const f = ((w > h ? u : v) * 48) % 1; if (f > .3 && f < .7) { hh -= .14 * ss(.3, .36, f) * ss(.7, .64, f); tone *= .35; } }
      col(o, base, tone);
      if (r.tone > .9 && inner) { if (((u + v) * 36) % 1 < .5) rgb(o, .85, .62, .08); else grey(o, .06); }
      if (r.tone < .05 && inner) { rgb(o, .25, .85, .8); o.ro = .1; }
      if (w > .05 && h > .05) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { const d = Math.hypot(u - r.cx[a], v - r.cy[b]); if (d < .006) { hh += .03 * Math.sqrt(1 - (d / .006) ** 2); grey(o, .5 * tone); o.ro = .35; } }
      const wr = P.wear * ss(.012, 0, ed) * ss(.5, .7, fbm(u, v, 64, 3, s + 5)); mixv(o, .75, .75, .75, wr); o.ro -= .2 * wr;
      shade(o, 1 - .6 * ss(.006, .002, ed)); o.h = hh;
    };
  });

def('mud', { name: 'Dried mud', g: 4, look: { depth: .06, puddle: .2, tile: 1.4 },
  p: [['plates', 'Plates across', 4, 14, 1, 7], ['crack', 'Crack width', .04, .3, .01, .12], ['curl', 'Curled edges', 0, 1, .01, .5], ['dry', 'Dryness', 0, 1, .01, .75]] },
  (P, s) => {
    const n = P.plates | 0, C = cells(n, s, .95), F = cells(n * 3, s + 9, .95), cw = P.crack * .5;
    return (u, v, o) => {
      const w = fbm(u, v, 24, 3, s + 1); vor(C, u, v);
      const e = (V2 - V1) * .5 + (w - .5) * .05, hr = hash(VID, 1, s), pl = ss(cw, cw + .04, e), curl = P.curl * .25 * ss(.3, cw, e);
      let hh = .08 + pl * (.55 + curl + .06 * (hr - .5) + .03 * (fbm(u, v, 32, 3, s + 2) - .5));
      vor(F, u, v); const fc = ss(.03, .008, (V2 - V1) * .5 + (w - .5) * .02) * pl * (hash(VID, 2, s) < .55 ? 1 : 0); hh -= .12 * fc;
      const dry = P.dry, t = .85 + .3 * fbm(u, v, 16, 4, s + 3); rgb(o, (.38 + .24 * dry) * t, (.28 + .22 * dry) * t, (.2 + .16 * dry) * t);
      shade(o, 1 - .7 * Math.min(1, (1 - pl) + fc * .7)); const salt = dry * ss(.2, .05, e - cw) * pl * .35; o.r += salt; o.g += salt; o.b += salt * .9;
      o.h = hh; o.ro = .95 - .25 * (1 - dry);
    };
  });

const SANDC = { beach: [.76, .66, .5], desert: [.78, .52, .32], black: [.2, .19, .19] };
def('sand', { name: 'Sand ripples', g: 6, look: { depth: .05, puddle: .1, tile: 1.6 },
  p: [['ripples', 'Ripples per tile', 6, 30, 1, 14], ['warp', 'Meander', 0, 1, .01, .5], ['debris', 'Shells and pebbles', 0, 1, .01, .3], ['wet', 'Wetness', 0, 1, .01, 0]],
  sel: [['sand', 'Sand', [['beach', 'Beach'], ['desert', 'Desert'], ['black', 'Volcanic']]]] },
  (P, s) => {
    const k = P.ripples | 0, C = cells(30, s + 5, 1), base = SANDC[P.sand];
    return (u, v, o) => {
      const w = (fbm(u, v, 3, 4, s) - .5) * P.warp * 1.6 + (fbm(u, v, 7, 3, s + 1) - .5) * .25 * P.warp, ph = v * k + w * k * .35, f = ph - Math.floor(ph);
      const prof = f < .72 ? ss(0, .72, f) : ss(1, .72, f), amp = .6 + .4 * fbm(u, v, 4, 3, s + 2), gn = nz(u, v, 256, s + 4);
      let hh = .3 + .35 * prof * amp + .08 * (fbm(u, v, 6, 4, s + 3) - .5) + .015 * (gn - .5);
      col(o, base, (.86 + .12 * prof + .1 * (gn - .5)) * (1 - .12 * (1 - prof))); o.ro = .95;
      vor(C, u, v);
      if (hash(VID, 1, s) < P.debris * .3) { const m = ss(.08, .22, (V2 - V1) * .5); if (m > 0) { hh += .08 * m; if (hash(VID, 2, s) < .5) mixv(o, .88, .82, .76, m); else mixv(o, .25, .24, .23, m); o.ro = mix(o.ro, .6, m); } }
      shade(o, 1 - .4 * P.wet); o.ro = mix(o.ro, .35, P.wet); o.h = hh;
    };
  });

const ROCK = { sandstone: [[.66, .48, .33], [.58, .4, .27], [.72, .56, .4], [.52, .36, .25]], granite: [[.5, .49, .48], [.42, .41, .41], [.58, .56, .54], [.36, .36, .37]], basalt: [[.2, .2, .21], [.26, .25, .25], [.16, .16, .17], [.3, .28, .27]], limestone: [[.72, .7, .64], [.66, .64, .58], [.78, .76, .7], [.6, .58, .52]] };
def('cliff', { name: 'Cliff strata', g: 13, look: { depth: .1, puddle: 0, tile: 2 },
  p: [['layers', 'Layers per tile', 4, 16, 1, 8], ['warp', 'Folding', 0, 1, .01, .5], ['cracks', 'Vertical joints', 0, 1, .01, .5], ['streaks', 'Dark streaks', 0, 1, .01, .3]],
  sel: [['rock', 'Rock', [['sandstone', 'Sandstone'], ['granite', 'Granite'], ['basalt', 'Basalt'], ['limestone', 'Limestone']]]] },
  (P, s) => {
    const n = P.layers | 0, C = cells(5 + Math.round(4 * P.cracks), s + 5, .9), pal = ROCK[P.rock];
    return (u, v, o) => {
      const lp = v * n + P.warp * n * .7 * (fbm(u, v, 3, 4, s) - .5), k = Math.floor(lp), fl = lp - k, hd = hash(((k % n) + n) % n, 1, s), prof = Math.pow(Math.sin(Math.PI * fl), .5), er = fbm(u, v, 16, 5, s + 2);
      let hh = .2 + .4 * (.35 + .65 * hd) * prof + .18 * (er - .5) * (1.2 - hd);
      vor(C, u, v, 1, 2.5); const ck = P.cracks * ss(.06, .012, (V2 - V1) * .5 + (er - .5) * .03); hh -= .3 * ck;
      col(o, pick(pal, hd), (.72 + .5 * er) * (.85 + .25 * prof)); shade(o, (1 - .6 * ck) * (1 - .35 * P.streaks * ss(.55, .8, vn(u * 14, v * 2, 14, 2, s + 7))));
      o.h = hh; o.ro = .92;
    };
  });


/* =====================================================================
   Batch 4: ten more materials
   ===================================================================== */
def('mudroad', { name: 'Muddy ruts', g: 0, look: { depth: .08, puddle: .35, tile: 1.6 },
  p: [['ruts', 'Rut depth', 0, 1, .01, .7], ['tracks', 'Tyre tracks', 1, 4, 1, 2], ['tread', 'Tread marks', 0, 1, .01, .6], ['wet', 'Wetness', 0, 1, .01, .5], ['stones', 'Stones', 0, 1, .01, .3]] },
  (P, s) => {
    const C = cells(28, s + 5, .9), T = P.tracks | 0;
    return (u, v, o) => {
      const g = fbm(u, v, 4, 5, s), d = fbm(u, v, 24, 4, s + 1); let h = .6 + .12 * (g - .5) + .04 * (d - .5), rm = 0;
      for (let k = 0; k < T; k++) {
        const c = (k + .5) / T, dx = u - (c + .03 * Math.sin(2 * Math.PI * v * (1 + k % 2) + s + k * 1.7)), w = .035 + .02 * hash(k, 1, s);
        const m = Math.exp(-((dx / w) ** 2)), ridge = Math.exp(-(((Math.abs(dx) - w * 1.4) / (w * .45)) ** 2)), f = (v * 40 + Math.abs(dx) * 12 + k * .3) % 1;
        h += -P.ruts * .3 * m + P.ruts * .08 * ridge + P.tread * .03 * m * ss(.3, .15, Math.abs(f - .5)); if (m > rm) rm = m;
      }
      const tn = .75 + .4 * d; rgb(o, .33 * tn, .25 * tn, .17 * tn); const wt = P.wet * (.4 + .6 * rm); shade(o, 1 - .45 * wt); o.ro = mix(.95, .3, wt);
      vor(C, u, v);
      if (hash(VID, 4, s) < P.stones * .5) { const st = ss(.06, .22, (V2 - V1) * .5) * (1 - rm); if (st > 0) { h += .06 * st; const sc = .38 + .15 * hash(VID, 5, s); mixv(o, sc, sc * .96, sc * .9, st); o.ro = mix(o.ro, .7, st); } }
      o.h = h;
    };
  });

const PQ = { oak: [.6, .42, .25], walnut: [.36, .23, .15], maple: [.74, .6, .42] };
def('parquet', { name: 'Parquet floor', g: 1, look: { depth: .015, puddle: 0, tile: 1 },
  p: [['units', 'Size (units per tile)', 4, 16, 4, 8], ['wear', 'Wear and scratches', 0, 1, .01, .3], ['gloss', 'Varnish', 0, 1, .01, .6]],
  sel: [['pattern', 'Pattern', [['herring', 'Herringbone'], ['basket', 'Basket weave']]], ['wood', 'Wood', [['oak', 'Oak'], ['walnut', 'Walnut'], ['maple', 'Maple']]]] },
  (P, s) => {
    const K = P.units | 0, wc = PQ[P.wood];
    return (u, v, o) => {
      const px = u * K, py = v * K; let ox, oy, w = 2, hh = 1;
      if (P.pattern === 'herring') { const cx = Math.floor(px), cy = Math.floor(py), c = (((cx + cy) % 4) + 4) % 4; if (c === 0) { ox = cx; oy = cy; } else if (c === 1) { ox = cx - 1; oy = cy; } else if (c === 2) { ox = cx; oy = cy; w = 1; hh = 2; } else { ox = cx; oy = cy - 1; w = 1; hh = 2; } }
      else { const bx = Math.floor(px / 2), by = Math.floor(py / 2); if ((bx + by) & 1) { ox = bx * 2; oy = by * 2 + Math.floor(py - by * 2); } else { ox = bx * 2 + Math.floor(px - bx * 2); oy = by * 2; w = 1; hh = 2; } }
      const horiz = w > hh, along = horiz ? px - ox : py - oy, across = horiz ? py - oy : px - ox, hr = hash(((ox % K) + K) % K, ((oy % K) + K) % K, s);
      const e = Math.min(px - ox, ox + w - px, py - oy, oy + hh - py);
      if (e < .02) { rgb(o, .08, .06, .04); o.h = .5; o.ro = .9; return; }
      const gr = vn(along * 3 + hr * 30, across * 24, 1024, 1024, s), rings = .5 + .5 * Math.sin((across * 5 + gr * 1.5 + hr * 20) * 7);
      const tn = .8 + .22 * rings + .12 * (hr - .5) + .08 * (gr - .5); col(o, wc, tn);
      const sc = P.wear * ss(.9, .97, vn(u * 300, v * 7, 300, 7, s + 3)) * .6 + P.wear * .3 * ss(.5, .8, fbm(u, v, 6, 3, s + 4));
      lift(o, .06 * sc); o.h = .7 + .03 * ss(.02, .05, e) + .008 * (rings - .5) - .01 * sc; o.ro = mix(.7, .15, P.gloss) + .4 * sc;
    };
  });

const PEB = [[.55, .53, .5], [.4, .4, .42], [.68, .65, .6], [.5, .42, .36], [.32, .3, .3], [.6, .5, .42]];
def('pebbles', { name: 'River pebbles', g: 1, look: { depth: .07, puddle: .25, tile: 1 },
  p: [['count', 'Pebbles across', 6, 24, 1, 12], ['gap', 'Gaps', .05, .4, .01, .15], ['wet', 'Wetness', 0, 1, .01, .3]],
  sel: [['fill', 'Between stones', [['sand', 'Sand'], ['mortar', 'Mortar'], ['dark', 'Dark gaps']]]] },
  (P, s) => {
    const n = P.count | 0, C = cells(n, s, .85), g = P.gap * .5, fH = P.fill === 'sand' ? .2 : P.fill === 'mortar' ? .32 : .05, fc = P.fill === 'sand' ? [.6, .53, .42] : P.fill === 'mortar' ? [.55, .54, .52] : [.07, .07, .07];
    return (u, v, o) => {
      vor(C, u, v);
      const e = (V2 - V1) * .5, id = VID, hr = hash(id, 1, s), dome = Math.sqrt(ss(g, g + .3, e)), m = ss(g - .005, g + .015, e);
      const pc = pick(PEB, hr), tn = .85 + .25 * fbm(u, v, 16, 3, s + id % 9), vein = hr > .7 ? ss(.025, .01, Math.abs(vn(u * n * 3 + hr * 7, v * n * 3, n * 3, n * 3, s + 3) - .5)) : 0;
      const ft = .85 + .3 * nz(u, v, 192, s + 4);
      rgb(o, mix(fc[0] * ft, pc[0] * tn, m), mix(fc[1] * ft, pc[1] * tn, m), mix(fc[2] * ft, pc[2] * tn, m)); mixv(o, .9, .88, .85, vein * m * .8);
      shade(o, 1 - .35 * P.wet); o.h = mix(fH + .03 * (ft - 1), .3 + .6 * dome + .08 * (hr - .5), m); o.ro = mix(.95, mix(.6, .12, P.wet), m);
    };
  });

def('cmu', { name: 'Concrete blocks', g: 2, look: { depth: .04, puddle: 0, tile: 1.6 },
  p: [['blocks', 'Blocks per row', 2, 6, 1, 3], ['joint', 'Mortar joint', .03, .15, .005, .06], ['stains', 'Stains', 0, 1, .01, .3]],
  sel: [['face', 'Face', [['smooth', 'Smooth'], ['split', 'Split face'], ['painted', 'Painted']]]] },
  (P, s) => {
    const C = P.blocks | 0, W = 2 * C, R = W, j = P.joint * .5, painted = P.face === 'painted';
    return (u, v, o) => {
      const px = u * W, row = Math.floor(v * R), py = v * R - row, off = row & 1, bx = Math.floor((px - off) / 2), ox = bx * 2 + off, id = ((bx % C) + C) % C, hr = hash(id, row, s);
      const e = Math.min(px - ox, ox + 2 - px, py, 1 - py) - j;
      if (e < 0) { const mt = .8 + .3 * fbm(u, v, 64, 3, s + 4); grey(o, (painted ? .7 : .64) * mt); o.b *= .95; o.h = .18 + .04 * fbm(u, v, 48, 3, s + 5); o.ro = .95; }
      else {
        const b = ss(0, .04, e), pores = nz(u, v, 384, s + 3), fb = fbm(u, v, 32, 4, s + 4); let h = .7 + .12 * Math.sqrt(b);
        if (P.face === 'split') h += .14 * (fbm(u, v, 24, 5, s + Math.floor(hr * 50)) - .5) * b;
        const pit = !painted && pores > .8 ? 1 : 0; h -= .03 * pit;
        const c = painted ? .82 + .03 * (fb - .5) : .44 + .1 * (hr - .5) + .08 * (fb - .5); rgb(o, c, c * .99, c * .97); shade(o, 1 - .3 * pit); o.ro = painted ? .6 : .92; o.h = h;
      }
      shade(o, 1 - .3 * P.stains * ss(.55, .75, vn(u * W, v * 2, W, 2, s + 9)) * (.5 + .5 * v));
    };
  });

const SLATE = [[.26, .28, .32], [.3, .3, .34], [.22, .24, .27], [.33, .31, .33], [.28, .3, .3]];
def('slate', { name: 'Slate roof', g: 2, look: { depth: .05, puddle: 0, tile: 1.4 },
  p: [['rows', 'Courses per tile', 4, 12, 1, 7], ['cols', 'Slates per course', 3, 10, 1, 5], ['mess', 'Irregularity', 0, 1, .01, .4], ['moss', 'Lichen', 0, 1, .01, .2]],
  sel: [['shape', 'Shape', [['rect', 'Rectangular'], ['fish', 'Fish scale']]]] },
  (P, s) => {
    const R = P.rows | 0, C = P.cols | 0;
    return (u, v, o) => {
      const py = v * R, row = Math.floor(py), fy0 = py - row, px = u * C - (row & 1) * .5, ci = Math.floor(px), fx = px - ci, cw = ((ci % C) + C) % C, rw = ((row % R) + R) % R;
      let edge = 1 - .06 * P.mess * hash(cw, rw, s + 2); if (P.shape === 'fish') { const q = 2 * fx - 1; edge = .62 + .38 * Math.sqrt(Math.max(0, 1 - q * q)); }
      let r = row, f = fy0, x = fx, cc = cw;
      if (fy0 > edge) { r = row + 1; const px2 = u * C - (r & 1) * .5, c2 = Math.floor(px2); x = px2 - c2; cc = ((c2 % C) + C) % C; f = (fy0 - edge) * .5; }
      const h2 = hash(cc, ((r % R) + R) % R, s), tilt = (x - .5) * (hash(cc, r, s + 3) - .5) * .1 * P.mess;
      let h = .3 + .45 * f + .04 * (h2 - .5) + tilt + .02 * (fbm(u, v, 48, 3, s + 3) - .5);
      col(o, pick(SLATE, h2), .85 + .3 * fbm(u, v, 24, 4, s + Math.floor(h2 * 40))); o.ro = .55;
      if (Math.min(x, 1 - x) / C < .003) { h -= .1; shade(o, .4); }
      const li = P.moss * (ss(.55, .7, fbm(u, v, 8, 4, s + 7)) * .7 + (nz(u, v, 96, s + 8) > .86 ? .6 : 0)); mixv(o, .62, .62, .45, Math.min(1, li)); o.ro = mix(o.ro, .9, li);
      o.h = h;
    };
  });

const STU = { white: [.84, .82, .78], cream: [.86, .78, .6], terracotta: [.72, .45, .32], grey: [.62, .62, .6] };
def('stucco', { name: 'Stucco plaster', g: 2, look: { depth: .03, puddle: 0, tile: 1.2 },
  p: [['scale', 'Texture scale', 4, 24, 1, 10], ['relief', 'Relief', 0, 1, .01, .6], ['cracks', 'Cracks', 0, 1, .01, .2], ['dirt', 'Grime', 0, 1, .01, .25]],
  sel: [['finish', 'Finish', [['knock', 'Knockdown'], ['sand', 'Sand float'], ['swirl', 'Swirl']]], ['color', 'Colour', [['white', 'White'], ['cream', 'Cream'], ['terracotta', 'Terracotta'], ['grey', 'Grey']]]] },
  (P, s) => {
    const k = P.scale | 0, cB = cells(4, s + 11, .9), cA = cells(20, s + 12, .9), SW = cells(k, s + 4, 1), base = STU[P.color];
    return (u, v, o) => {
      const f = fbm(u, v, k, 4, s), gr = nz(u, v, 256, s + 3); let h;
      if (P.finish === 'knock') h = .4 + .3 * ss(.5, .56, f) * (1 + .3 * (fbm(u, v, k * 4, 2, s + 2) - .5));
      else if (P.finish === 'sand') h = .5 + .25 * (gr - .5) + .15 * (f - .5);
      else { vor(SW, u, v); h = .5 + .2 * Math.sin(V1 * 55 + hash(VID, 1, s) * 6) * ss(0, .3, V1) * ss(.9, .5, V1) + .05 * (f - .5); }
      h = mix(.5, h, P.relief * 1.5) + .03 * (gr - .5);
      col(o, base, .92 + .15 * (h - .5) + .05 * (gr - .5));
      const ck = crackMask(cB, cA, u, v, s, P.cracks, 0); h -= .25 * ck; shade(o, 1 - .6 * ck);
      shade(o, 1 - .35 * P.dirt * ss(.5, .75, vn(u * 6, v * 2, 6, 2, s + 9)) * (.4 + .6 * v)); o.ro = .92; o.h = h;
    };
  });

def('formwork', { name: 'Board-formed concrete', g: 2, look: { depth: .03, puddle: 0, tile: 2 },
  p: [['boards', 'Boards per tile', 4, 16, 1, 10], ['ties', 'Tie holes per row', 2, 6, 1, 3], ['pits', 'Air pockets', 0, 1, .01, .4], ['stains', 'Water stains', 0, 1, .01, .3]] },
  (P, s) => {
    const nb = P.boards | 0, T = P.ties | 0;
    return (u, v, o) => {
      const py = v * nb, b = Math.floor(py), fy = py - b, hb = hash(((b % nb) + nb) % nb, 0, s), grain = vn(u * 4 + hb * 13, v * nb * 30, 4, nb * 30, s + b % 7);
      let h = .6 + .02 * (hb - .5) + .012 * (grain - .5) + .006 * Math.sin((u * 3 + grain * .5 + hb * 10) * 40);
      h += .015 * ss(.03, 0, Math.min(fy, 1 - fy)) + .015 * ss(.004, 0, Math.min(u, 1 - u));
      const c = .6 + .11 * (hb - .5) + .06 * (grain - .5); rgb(o, c, c * .99, c * .96); shade(o, 1 - .25 * ss(.06, 0, Math.min(fy, 1 - fy))); o.ro = .9;
      const fu = (u * T) % 1 - .5, fv = (v * 2) % 1 - .5, d = Math.hypot(fu / T, fv / 2);
      if (d < .02) { const hole = ss(.018, .007, d); h -= .35 * hole; shade(o, 1 - .7 * hole); if (d > .015) h += .01; }
      const pit = nz(u, v, 192, s + 5) > 1 - .12 * P.pits ? 1 : 0; h -= .04 * pit; shade(o, 1 - .4 * pit);
      shade(o, 1 - .3 * P.stains * Math.max(ss(.5, .75, vn(u * 12, v * 2, 12, 2, s + 9)), ss(.025, 0, Math.abs(fu / T)) * (fv > 0 ? ss(.5, 0, fv) : 0)));
      o.h = h;
    };
  });

def('logs', { name: 'Log cabin wall', g: 2, look: { depth: .1, puddle: 0, tile: 2 },
  p: [['logs', 'Logs per tile', 3, 10, 1, 5], ['weather', 'Weathering', 0, 1, .01, .4], ['checks', 'Cracks along logs', 0, 1, .01, .4]],
  sel: [['chink', 'Gaps', [['chinking', 'White chinking'], ['tight', 'Tight fit']]]] },
  (P, s) => {
    const R = P.logs | 0, ck = P.chink === 'chinking', wt = P.weather * .8;
    return (u, v, o) => {
      const py = v * R, r = Math.floor(py), rw = ((r % R) + R) % R, fy = py - r, hr = hash(rw, 0, s), wob = .04 * (vn(u * 3, rw, 3, 1024, s) - .5);
      const q = (fy - .5 + wob) * 2 / (ck ? .86 : .98), prof = Math.sqrt(Math.max(0, 1 - q * q));
      if (prof < .05) { if (ck) { grey(o, .8 * (.9 + .1 * fbm(u, v, 32, 3, s + 2))); o.b *= .92; o.h = .32; o.ro = .9; } else { rgb(o, .06, .04, .03); o.h = .08; o.ro = .95; } return; }
      const grain = vn(u * 3 + hr * 9, fy * 40, 3, 1024, s + rw), rings = .5 + .5 * Math.sin((fy * 8 + grain * 2) * 6);
      const cy = .3 + .4 * hash(rw, 2, s), dd = Math.abs(fy - cy - .02 * (vn(u * 6, rw, 6, 1024, s + 4) - .5)), ckm = P.checks * ss(.012, .003, dd) * ss(.4, .6, vn(u * 4, rw, 4, 1024, s + 5));
      const tn = .8 + .2 * rings + .15 * (grain - .5) + .1 * (hr - .5); rgb(o, mix(.5, .5, wt) * tn, mix(.34, .48, wt) * tn, mix(.2, .44, wt) * tn); shade(o, (1 - .7 * ckm) * (.75 + .25 * prof));
      o.h = .3 + .6 * prof + .015 * (rings - .5) - .08 * ckm; o.ro = .82 + .1 * P.weather;
    };
  });

const RIV = { naval: [.42, .45, .48], green: [.24, .32, .26], black: [.12, .12, .13], bare: [.5, .48, .46] };
def('rivets', { name: 'Riveted steel', g: 3, look: { depth: .03, puddle: 0, tile: 1.4 },
  p: [['plates', 'Plates per tile', 1, 4, 1, 2], ['rivets', 'Rivets per edge', 4, 16, 1, 10], ['rust', 'Rust', 0, 1, .01, .4]],
  sel: [['paint', 'Paint', [['naval', 'Naval grey'], ['green', 'Green'], ['black', 'Black'], ['bare', 'Bare steel']]]] },
  (P, s) => {
    const n = P.plates | 0, rv = P.rivets | 0, base = RIV[P.paint], bare = P.paint === 'bare', ins = .05;
    return (u, v, o) => {
      const px = u * n, py = v * n, ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy, hr = hash(ix, iy, s);
      let h = .5 + .06 * fx + .04 * fy + .02 * (hr - .5) + .01 * (fbm(u, v, 16, 3, s) - .5);
      if (Math.min(fx, 1 - fx, fy, 1 - fy) / n < .002) h -= .06;
      const ty = ((fy * rv) % 1 - .5) / rv, tx = ((fx * rv) % 1 - .5) / rv;
      const rd = Math.min(Math.hypot(fx - ins, ty), Math.hypot(1 - ins - fx, ty), Math.hypot(tx, fy - ins), Math.hypot(tx, 1 - ins - fy));
      col(o, base, .9 + .15 * fbm(u, v, 24, 3, s + 3)); o.ro = bare ? .35 : .5;
      if (rd < .02) { h += .06 * Math.sqrt(1 - (rd / .02) ** 2); lift(o, .05); }
      const rs = Math.min(1, P.rust * (ss(.06, .02, rd) * .8 + ss(.75, .9, vn(u * n * rv, v * 3, n * rv, 3, s + 6)) * ss(.1, .4, fy) * .7 + ss(.65 - .3 * P.rust, .72 - .3 * P.rust, fbm(u, v, 4, 5, s + 5))));
      if (rs > 0) { const rn = .6 + .8 * fbm(u, v, 64, 3, s + 8); mixv(o, .4 * rn, .2 * rn, .1 * rn, rs); o.ro += (.9 - o.ro) * rs; h += .008 * rs * (rn - 1); }
      o.h = h;
    };
  });

const ICE = { blue: [.18, .32, .42], clear: [.06, .1, .13], white: [.55, .62, .68] };
def('ice', { name: 'Cracked ice', g: 8, look: { depth: .03, puddle: 0, tile: 1.6 },
  p: [['cracks', 'Cracks', 0, 1, .01, .6], ['snow', 'Snow dusting', 0, 1, .01, .35], ['bubbles', 'Bubbles', 0, 1, .01, .4]],
  sel: [['tint', 'Ice', [['blue', 'Lake blue'], ['clear', 'Clear dark'], ['white', 'Milky']]]] },
  (P, s) => {
    const C1 = cells(5, s + 3, .9), C2 = cells(14, s + 4, .9), C3 = cells(40, s + 6, 1), base = ICE[P.tint];
    return (u, v, o) => {
      const d = fbm(u, v, 4, 4, s); col(o, base, .8 + .3 * d); o.ro = .06; let h = .6 + .02 * (d - .5);
      vor(C1, u, v); let ck = ss(.02, .004, V2 - V1 + (fbm(u, v, 24, 3, s + 1) - .5) * .03);
      vor(C2, u, v); ck = Math.max(ck, .7 * ss(.012, .003, V2 - V1) * ss(.4, .6, fbm(u, v, 6, 3, s + 2))); ck *= P.cracks;
      mixv(o, .85, .9, .95, ck * .85); h -= .05 * ck; o.ro += .3 * ck;
      vor(C3, u, v); if (hash(VID, 1, s) < P.bubbles * .4) mixv(o, .8, .86, .9, ss(.12, .05, V1) * .6);
      const sn = P.snow * ss(.55, .7, fbm(u, v, 6, 5, s + 8) + (nz(u, v, 64, s + 9) - .5) * .15);
      if (sn > 0) { mixv(o, .9, .92, .95, sn); h += .08 * sn; o.ro = mix(o.ro, .8, sn); }
      o.h = h;
    };
  });


/* =====================================================================
   Natural ground: dirt, grass, sand, snow, ice, swamp, forest floor
   ===================================================================== */
const ridged = (u, v, p, o, s) => 1 - Math.abs(2 * fbm(u, v, p, o, s) - 1);
/* grass tuft: blades radiating from a Voronoi cell centre */
let TID = 0, THR = 0, TR = 0;
function tuft(C, u, v, s, k) {
  vor(C, u, v); const n = C.n, dx = u * n - VCX, dy = v * n - VCY, r = Math.hypot(dx, dy) / .8, a = Math.atan2(dy, dx), hr = hash(VID, 9, s);
  TID = VID; THR = hr; TR = r;
  return Math.max(0, 1 - r) * (.3 + .7 * Math.pow(Math.abs(Math.sin(a * k * .5 + hr * 20 + r * 4 * (hr - .5))), 4));
}
let GID = 0, GR_R = 1;
function grassOver(o, u, v, s, Ls, cover, cg, ct, k = 9) {
  if (cover <= .01) return 0; let best = 0, hr = 0;
  for (let i = 0; i < Ls.length; i++) { const t = tuft(Ls[i], u, v, s + i * 17, k) * (1 - .12 * i); if (t > best) { best = t; hr = THR; GID = TID + i * 7919; GR_R = TR; } }
  const ug = cover * .7 * ss(.2, .5, fbm(u, v, 6, 3, s + 61)), gl = (cg[0] + cg[1] + cg[2]) / 3, fine = .8 + .4 * nz(u, v, 384, s + 62);
  mixv(o, mix(cg[0], gl, .3) * .55 * fine, mix(cg[1], gl, .3) * .55 * fine, mix(cg[2], gl, .3) * .5 * fine, ug);
  const g = best * cover; if (g < .02) return 0;
  const tn = (.72 + .5 * hr) * fine, cv = ss(0, .12, g);
  mixv(o, mix(cg[0], gl, .25) * tn, mix(cg[1], gl, .25) * tn, mix(cg[2], gl, .25) * tn, cv); mixc(o, ct, ss(.55, 1, best) * .55 * cv);
  o.h = Math.max(o.h, .5 + .42 * g); o.ro = mix(o.ro, .8, cv); return g;
}
/* soil base */
/* earth(): three-tone palette blended by macro + mid noise, then micro grain and speckle (calibrated on scanned ground) */
function earth(o, u, v, s, P3, grain) {
  const m = fbm(u, v, 2, 4, s + 101), md = fbm(u, v, 8, 4, s + 102), g1 = nz(u, v, 256, s + 103), g2 = nz(u, v, 128, s + 104), t = cl(.5 + 1.1 * (m - .5) + .7 * (md - .5), 0, 1);
  const lo = t < .5, a = lo ? t * 2 : (t - .5) * 2, A = lo ? P3[0] : P3[1], B = lo ? P3[1] : P3[2], k = 1 + grain * (.25 * (g1 - .5) + .12 * (g2 - .5));
  rgb(o, mix(A[0], B[0], a) * k, mix(A[1], B[1], a) * k, mix(A[2], B[2], a) * k);
  if (g1 > .93) lift(o, .05 * grain); else if (g1 < .06) shade(o, 1 - .25 * grain);
  return t;
}
const SOILC = { tan: [[.4, .34, .26], [.53, .45, .35], [.64, .56, .45]], dark: [[.17, .13, .1], [.26, .2, .15], [.35, .29, .22]], brown: [[.28, .21, .15], [.39, .3, .22], [.5, .41, .31]], red: [[.38, .2, .12], [.52, .3, .19], [.62, .4, .27]], grey: [[.34, .32, .29], [.46, .44, .4], [.58, .56, .51]] };
function soil(o, u, v, s, c) { const g = fbm(u, v, 4, 5, s), d = fbm(u, v, 24, 4, s + 1), gr = nz(u, v, 256, s + 2); earth(o, u, v, s, c, 1); o.h = .45 + .14 * (g - .5) + .04 * (d - .5) + .01 * (gr - .5); shade(o, .9 + .2 * d); o.ro = .95; return g; }
function scatter(C, u, v, s, o, amt, sz, lf = .08) { vor(C, u, v); if (hash(VID, 4, s) >= amt) return 0; const st = ss(.04, sz, (V2 - V1) * .5); if (st > 0) { o.h += lf * st; const sc = .35 + .25 * hash(VID, 5, s); mixv(o, sc * 1.02, sc, sc * .94, st); o.ro = mix(o.ro, .75, st); } return st; }
/* angular rocks that sit on top of whatever is below */
function rocks(C, u, v, s, o, amt, base) {
  vor(C, u, v); if (hash(VID, 4, s) >= amt) return 0;
  const st = Math.pow(ss(.02, .25, (V2 - V1) * .5), .35); if (st <= 0) return 0;
  const hr = hash(VID, 5, s), rh = base + .35 * st + .1 * (hr - .5) + .03 * (fbm(u, v, 48, 3, s + 9) - .5);
  if (rh <= o.h) return 0; o.h = rh; const t = .32 + .25 * hr; rgb(o, t * 1.02, t, t * .95); shade(o, .85 + .3 * fbm(u, v, 32, 3, s + VID % 11)); o.ro = .85; return st;
}
/* trail of left/right prints walking down the tile (K even) */
let PT = 0;
function prints(u, v, K, s, sc, cx0 = .5) {
  let best = 0; PT = 0;
  for (let k = 0; k < K; k++) {
    const side = (k & 1) ? 1 : -1, cy = (k + .5) / K, cx = cx0 + side * .035 * sc + .015 * Math.sin(k * 1.7 + s), an = .1 * side, ca = Math.cos(an), sa = Math.sin(an);
    const dx = u - cx; let dy = v - cy; dy -= Math.round(dy);
    const x = (dx * ca - dy * sa) / sc, y = (dx * sa + dy * ca) / sc;
    const m = Math.max(ss(1.1, .75, (x / .022) ** 2 + ((y + .014) / .034) ** 2), ss(1.1, .75, (x / .018) ** 2 + ((y - .034) / .018) ** 2));
    if (m > best) { best = m; PT = ss(.2, .6, Math.abs(Math.sin(y * 420))); }
  }
  return best;
}
/* leaf: rotated pointed ellipse inside a Voronoi cell */
let LV = 0, LID = 0;
function leaf(C, u, v, s, size, dens) {
  vor(C, u, v); LID = VID; LV = 0; if (hash(VID, 6, s) >= dens) return 0;
  const n = C.n, dx = u * n - VCX, dy = v * n - VCY, an = hash(VID, 3, s) * 6.283, c = Math.cos(an), sn = Math.sin(an), x = (dx * c + dy * sn) / size, y = (-dx * sn + dy * c) / size, w = .4 * (1 - x * x) * (1 + .3 * x);
  if (Math.abs(x) >= 1 || Math.abs(y) >= w) return 0;
  LV = ss(.035, 0, Math.abs(y)); return ss(0, .06, w - Math.abs(y));
}
/* stick: a rotated thin segment in a cell (needles, reeds, chips) */
let NID = 0, NX = 0;
function stick(C, u, v, s, len, wid) {
  vor(C, u, v); const n = C.n, dx = u * n - VCX, dy = v * n - VCY, an = hash(VID, 3, s) * 3.1416, c = Math.cos(an), sn = Math.sin(an), x = dx * c + dy * sn, y = -dx * sn + dy * c;
  NID = VID; NX = x / len; return ss(wid, wid * .4, Math.abs(y)) * ss(len, len * .85, Math.abs(x));
}
function water(o, u, v, s) { const d = fbm(u, v, 6, 4, s + 20); rgb(o, .06 + .04 * d, .08 + .05 * d, .05 + .02 * d); o.h = .08 + .04 * d; o.ro = .1; }

/* ---------------- Dirt ---------------- */
def('footpath', { name: 'Footpath', g: 4, look: { depth: .04, puddle: .15, tile: 1.4 },
  p: [['pebbles', 'Pebbles', 0, 1, .01, .4], ['packed', 'Packed centre', 0, 1, .01, .6], ['prints', 'Footprints', 0, 1, .01, .4]] },
  (P, s) => { const C = cells(40, s + 5, .9), C2 = cells(14, s + 6, .9);
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.tan);
      const pk = P.packed * ss(.28, .18, Math.abs(u - .5) + (fbm(u, v, 8, 3, s + 3) - .5) * .08); o.h = mix(o.h, .48, pk * .7); lift(o, .05 * pk); o.ro -= .1 * pk;
      const pm = prints(u, v, 8, s, 1) * P.prints; o.h -= .04 * pm * (1 - .3 * PT); shade(o, 1 - .15 * pm);
      scatter(C, u, v, s, o, P.pebbles * .6, .22, .06); scatter(C2, u, v, s + 3, o, P.pebbles * .25 * (1 - pk), .3, .12);
    }; });

def('ploughed', { name: 'Ploughed field', g: 4, look: { depth: .08, puddle: .2, tile: 2 },
  p: [['rows', 'Furrows per tile', 4, 20, 1, 10], ['clods', 'Clods', 0, 1, .01, .6], ['moist', 'Moisture', 0, 1, .01, .4]] },
  (P, s) => { const k = P.rows | 0, C = cells(k * 4, s + 5, .9);
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.dark);
      const ph = u * k + (fbm(u, v, 2, 3, s + 7) - .5) * .6, prof = .5 + .5 * Math.cos(2 * Math.PI * ph);
      o.h = .3 + .38 * prof + .3 * (o.h - .45);
      vor(C, u, v); const cl = ss(.05, .3, (V2 - V1) * .5) * ss(.3, .8, prof) * P.clods * (hash(VID, 2, s) < .7 ? 1 : 0); o.h += .1 * cl; lift(o, .04 * cl);
      const wt = P.moist * (1 - prof); shade(o, 1 - .35 * wt); o.ro = mix(.95, .5, wt);
    }; });

def('rocky', { name: 'Rocky soil', g: 4, look: { depth: .07, puddle: .1, tile: 1.5 },
  p: [['rocks', 'Rocks', 0, 1, .01, .6], ['size', 'Rock size', .5, 2, .01, 1]] },
  (P, s) => { const C1 = cells(Math.max(3, Math.round(8 / P.size)), s + 5, .9), C2 = cells(Math.max(6, Math.round(20 / P.size)), s + 6, .9), C3 = cells(60, s + 7, 1);
    return (u, v, o) => { soil(o, u, v, s, SOILC.grey); rocks(C1, u, v, s, o, P.rocks * .7, .45); rocks(C2, u, v, s + 1, o, P.rocks * .8, .42); scatter(C3, u, v, s + 2, o, P.rocks * .5, .2, .05); }; });

def('clay', { name: 'Red clay', g: 4, look: { depth: .05, puddle: .3, tile: 1.6 },
  p: [['puddles', 'Puddle hollows', 0, 1, .01, .5], ['cracks', 'Drying cracks', 0, 1, .01, .4], ['tracks', 'Tyre tracks', 0, 1, .01, .3]] },
  (P, s) => { const C = cells(10, s + 5, .95);
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.red); const b = fbm(u, v, 3, 4, s + 3); o.h -= .35 * P.puddles * ss(.45, .3, b);
      const dry = ss(.4, .6, b); vor(C, u, v); const ck = P.cracks * dry * ss(.03, .008, (V2 - V1) * .5 + (fbm(u, v, 24, 3, s + 4) - .5) * .03); o.h -= .1 * ck; shade(o, 1 - .5 * ck);
      for (let q = 0; q < 2; q++) { const dx = u - (q ? .65 : .35), m = Math.exp(-((dx / .03) ** 2)) * P.tracks, f = (v * 40 + Math.abs(dx) * 10) % 1; o.h -= .12 * m - .02 * m * ss(.3, .15, Math.abs(f - .5)); }
      shade(o, 1 - .3 * (1 - dry)); o.ro = mix(.95, .4, 1 - dry);
    }; });

def('trampled', { name: 'Trampled mud', g: 4, look: { depth: .06, puddle: .3, tile: 1.4 },
  p: [['prints', 'Boot prints', 0, 1, .01, .7], ['wet', 'Wetness', 0, 1, .01, .6]] },
  (P, s) => (u, v, o) => {
    soil(o, u, v, s, SOILC.brown); shade(o, .75); let pm = 0, pt = 0;
    for (let t = 0; t < 3; t++) { const m = prints(u, v, 6 + 2 * t, s + t * 31, .9 + .15 * t, .2 + .3 * t + .04 * Math.sin(2 * Math.PI * v + t)); if (m > pm) { pm = m; pt = PT; } }
    pm *= P.prints; o.h += -.12 * pm + .03 * pm * pt; shade(o, 1 - .35 * P.wet * (.5 + .5 * pm)); o.ro = mix(.95, .25, P.wet * (.4 + .6 * pm));
  });

/* ---------------- Grass ---------------- */
def('lawn', { name: 'Lawn', g: 5, look: { depth: .04, puddle: 0, tile: 1 },
  p: [['density', 'Density', 0, 1, .01, .9], ['dry', 'Dryness', 0, 1, .01, .15], ['stripes', 'Mowing stripes', 0, 1, .01, .4]] },
  (P, s) => { const L = [cells(16, s + 1, 1), cells(24, s + 2, 1), cells(34, s + 3, 1)], cg = [mix(.26, .5, P.dry), mix(.38, .44, P.dry), mix(.12, .22, P.dry)], ct = [mix(.46, .72, P.dry), mix(.54, .64, P.dry), mix(.24, .38, P.dry)];
    return (u, v, o) => { soil(o, u, v, s, SOILC.brown); grassOver(o, u, v, s, L, P.density * ss(.15, .35, fbm(u, v, 8, 3, s + 4) + .15), cg, ct); shade(o, 1 - .14 * P.stripes * ((Math.floor(u * 4) & 1) ? 1 : 0)); }; });

const FLW = [[.95, .95, .92], [.95, .8, .15], [.6, .35, .75], [.85, .2, .2]];
def('meadow', { name: 'Wildflower meadow', g: 5, look: { depth: .06, puddle: 0, tile: 1.2 },
  p: [['flowers', 'Flowers', 0, 1, .01, .5], ['density', 'Density', 0, 1, .01, .85]] },
  (P, s) => { const L = [cells(8, s + 1, 1), cells(12, s + 2, 1), cells(17, s + 3, 1)], cg = [.22, .32, .11], ct = [.42, .5, .2];
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.dark); const g = grassOver(o, u, v, s, L, P.density, cg, ct, 7);
      if (g > .4 && GR_R < .16 && hash(GID, 7, s) < P.flowers * .35) { const f = ss(.16, .1, GR_R); mixc(o, pick(FLW, hash(GID, 8, s)), f); o.h += .04 * f; o.ro = mix(o.ro, .6, f); }
    }; });

def('savanna', { name: 'Dry grassland', g: 5, look: { depth: .05, puddle: 0, tile: 1.4 },
  p: [['cover', 'Grass cover', 0, 1, .01, .7], ['pebbles', 'Pebbles', 0, 1, .01, .3]] },
  (P, s) => { const L = [cells(10, s + 1, 1), cells(15, s + 2, 1)], C = cells(40, s + 6, .9), cg = [.55, .48, .25], ct = [.82, .74, .47];
    return (u, v, o) => { soil(o, u, v, s, SOILC.tan); scatter(C, u, v, s, o, P.pebbles * .5, .2, .05); grassOver(o, u, v, s, L, P.cover * ss(.3, .55, fbm(u, v, 5, 4, s + 4) + .1), cg, ct, 6); }; });

def('patchy', { name: 'Patchy grass', g: 5, look: { depth: .045, puddle: .12, tile: 1.4 },
  p: [['grass', 'Grass amount', 0, 1, .01, .6], ['path', 'Worn path', 0, 1, .01, .5]] },
  (P, s) => { const L = [cells(14, s + 1, 1), cells(21, s + 2, 1)], cg = [.22, .4, .13], ct = [.52, .6, .26];
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.brown); const pw = P.path * ss(.2, .08, Math.abs(u - .5) + (fbm(u, v, 6, 3, s + 5) - .5) * .1); o.h = mix(o.h, .44, pw * .6); lift(o, .03 * pw);
      grassOver(o, u, v, s, L, ss(.62 - .3 * P.grass, .78 - .3 * P.grass, fbm(u, v, 4, 5, s + 4)) * (1 - pw), cg, ct);
    }; });

def('grassrocks', { name: 'Grass with rocks', g: 5, look: { depth: .07, puddle: 0, tile: 1.6 },
  p: [['rocks', 'Rocks', 0, 1, .01, .5], ['size', 'Rock size', .5, 2, .01, 1], ['moss', 'Moss on rocks', 0, 1, .01, .4]] },
  (P, s) => { const L = [cells(16, s + 1, 1), cells(24, s + 2, 1)], R = cells(Math.max(3, Math.round(7 / P.size)), s + 8, .9), cg = [.2, .4, .12], ct = [.5, .62, .25];
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.brown); grassOver(o, u, v, s, L, .9, cg, ct);
      const st = rocks(R, u, v, s, o, P.rocks * .8, .55); if (st > 0) mixc(o, MOSS, P.moss * ss(.5, .2, st) * ss(.4, .6, fbm(u, v, 16, 3, s + 9)));
    }; });

/* ---------------- Sand ---------------- */
const SANDT = { beach: [.76, .66, .5], desert: [.8, .58, .36], white: [.88, .85, .78], dark: [.42, .38, .33] };
function sandBase(o, u, v, s, c) { const gn = nz(u, v, 256, s + 4), d = fbm(u, v, 6, 4, s + 3), m = fbm(u, v, 2, 4, s + 9), gl = (c[0] + c[1] + c[2]) / 3; rgb(o, mix(c[0], gl, .25), mix(c[1], gl, .25), mix(c[2], gl, .25)); shade(o, .86 + .14 * (m - .5) * 2 + .08 * (d - .5) + .12 * (gn - .5)); if (gn > .94) lift(o, .04); else if (gn < .05) shade(o, .85); o.h = .45 + .1 * (d - .5) + .012 * (gn - .5); o.ro = .95; return d; }
const SHELL = [[.92, .88, .82], [.9, .72, .66], [.75, .7, .62]];
def('wetbeach', { name: 'Wet beach', g: 6, look: { depth: .035, puddle: .15, tile: 1.6 },
  p: [['wet', 'Wetness', 0, 1, .01, .6], ['shells', 'Shells', 0, 1, .01, .35], ['rills', 'Backwash rills', 0, 1, .01, .5]] },
  (P, s) => { const C = cells(36, s + 7, .9);
    return (u, v, o) => {
      sandBase(o, u, v, s, SANDT.beach); const wt = P.wet * ss(.3, .7, fbm(u, v, 2, 3, s + 5));
      const r = ridged(u, v, 8, 4, s + 6), rl = ss(.9, .97, r) * P.rills * (.3 + .7 * wt); o.h -= .06 * rl;
      for (let k = 0; k < 3; k++) { let dy = v - (k + .3) / 3 - .03 * Math.sin(2 * Math.PI * u * 2 + k); dy -= Math.round(dy); const ln = ss(.008, .002, Math.abs(dy)) * ss(.4, .6, nz(u, v, 128, s + k)); shade(o, 1 - .5 * ln); o.h += .01 * ln; }
      shade(o, 1 - .35 * wt); o.ro = mix(.95, .2, wt);
      vor(C, u, v); if (hash(VID, 4, s) < P.shells * .4) { const m = ss(.08, .2, (V2 - V1) * .5); if (m > 0) { mixc(o, pick(SHELL, hash(VID, 5, s)), m); o.h += .05 * m * (.6 + .4 * Math.abs(Math.sin((u * 36 - VCX) * 60))); o.ro = mix(o.ro, .5, m); } }
    }; });

def('dunes', { name: 'Desert dunes', g: 6, look: { depth: .08, puddle: 0, tile: 3 },
  p: [['dune', 'Dune height', 0, 1, .01, .7], ['ripples', 'Wind ripples', 0, 1, .01, .6]] },
  (P, s) => (u, v, o) => {
    sandBase(o, u, v, s, SANDT.desert);
    const ph = v * 2 + .35 * (fbm(u, v, 2, 3, s) - .5), f = ph - Math.floor(ph), big = f < .78 ? ss(0, .78, f) : ss(1, .78, f);
    const rp = v * 36 + 3 * (fbm(u, v, 4, 3, s + 1) - .5), fr = rp - Math.floor(rp), rip = (fr < .7 ? fr / .7 : (1 - fr) / .3) * (f < .78 ? 1 : .2);
    o.h = .2 + .6 * P.dune * big + .05 * P.ripples * rip + .02 * (o.h - .45); shade(o, .85 + .2 * big - .06 * P.ripples * (1 - rip));
  });

def('sandprints', { name: 'Footprints in sand', g: 6, look: { depth: .05, puddle: 0, tile: 1.4 },
  p: [['trails', 'Trails', 1, 3, 1, 2], ['wind', 'Wind softening', 0, 1, .01, .3]] },
  (P, s) => { const T = P.trails | 0;
    return (u, v, o) => {
      sandBase(o, u, v, s, SANDT.beach); let pm = 0, rim = 0;
      for (let t = 0; t < T; t++) { const cx = (t + .5) / T + .05 * Math.sin(2 * Math.PI * v + t), m = prints(u, v, 8, s + t * 13, 1, cx), pt = PT, mo = prints(u, v, 8, s + t * 13, 1.35, cx); if (m > pm) pm = m * (1 - .4 * P.wind * pt); rim = Math.max(rim, mo - m); }
      o.h += -.14 * pm * (1 - .5 * P.wind) + .04 * rim * (1 - P.wind); shade(o, 1 - .12 * pm);
    }; });

def('seaweed', { name: 'Seaweed shore', g: 6, look: { depth: .045, puddle: .12, tile: 1.4 },
  p: [['weed', 'Seaweed', 0, 1, .01, .5], ['pebbles', 'Pebbles', 0, 1, .01, .4]] },
  (P, s) => { const C = cells(30, s + 7, .9);
    return (u, v, o) => {
      sandBase(o, u, v, s, SANDT.dark); scatter(C, u, v, s, o, P.pebbles * .5, .25, .07);
      const sw = ss(.93, .985, ridged(u, v, 5, 4, s + 7)) * ss(.55 - .3 * P.weed, .7 - .3 * P.weed, fbm(u, v, 3, 4, s + 8));
      if (sw > 0) { const t = .7 + .5 * nz(u, v, 128, s + 9); mixv(o, .16 * t, .2 * t, .08 * t, sw); o.h += .05 * sw; o.ro = mix(o.ro, .2, sw); }
      shade(o, 1 - .2 * ss(.3, .7, fbm(u, v, 3, 3, s + 5)));
    }; });

def('desertpave', { name: 'Desert pavement', g: 6, look: { depth: .04, puddle: 0, tile: 1 },
  p: [['density', 'Stone density', 0, 1, .01, .7], ['varnish', 'Desert varnish', 0, 1, .01, .6]] },
  (P, s) => { const C = cells(22, s + 5, .9);
    return (u, v, o) => {
      sandBase(o, u, v, s, SANDT.desert); vor(C, u, v); if (hash(VID, 4, s) >= P.density) return;
      const st = Math.pow(ss(.03, .18, (V2 - V1) * .5), .25); if (st <= 0) return;
      const hr = hash(VID, 5, s), t = mix(.55, .2, P.varnish * (.6 + .4 * hr)); mixv(o, t * 1.15, t * .85, t * .65, st); o.h += .06 * st; o.ro = mix(o.ro, .45 - .2 * P.varnish, st);
    }; });

/* ---------------- Snow ---------------- */
function snowBase(o, u, v, s, amp) { const d = fbm(u, v, 4, 5, s), f = fbm(u, v, 32, 3, s + 1), sp = nz(u, v, 256, s + 2), t = .9 + .05 * (f - .5); rgb(o, .85 * t, .9 * t, .95 * t); o.h = .55 + .2 * amp * (d - .5) + .025 * (f - .5); mixv(o, .7, .79, .9, ss(.55, .3, o.h) * .5); o.ro = .7; return sp; }
def('powder', { name: 'Fresh powder', g: 7, look: { depth: .05, puddle: 0, tile: 2 },
  p: [['drift', 'Drifts', 0, 1, .01, .6], ['sparkle', 'Sparkle', 0, 1, .01, .5]] },
  (P, s) => (u, v, o) => { const sp = snowBase(o, u, v, s, 1 + 2 * P.drift); if (sp > 1 - .08 * P.sparkle) { lift(o, .08); o.ro = .1; } });

def('snowprints', { name: 'Footprints in snow', g: 7, look: { depth: .08, puddle: 0, tile: 1.4 },
  p: [['trails', 'Trails', 1, 3, 1, 2], ['depth', 'Print depth', 0, 1, .01, .7]] },
  (P, s) => { const T = P.trails | 0;
    return (u, v, o) => {
      snowBase(o, u, v, s, 1); let pm = 0, rim = 0;
      for (let t = 0; t < T; t++) { const cx = (t + .5) / T + .04 * Math.sin(2 * Math.PI * v * 2 + t * 2), m = prints(u, v, 8, s + t * 17, 1.1, cx), mo = prints(u, v, 8, s + t * 17, 1.45, cx); pm = Math.max(pm, m); rim = Math.max(rim, mo - m); }
      const cr = nz(u, v, 192, s + 5); o.h += -.35 * P.depth * pm + .06 * rim * (.6 + .8 * cr); mixv(o, .62, .68, .78, pm * .7); o.ro = mix(o.ro, .45, pm);
    }; });

def('sastrugi', { name: 'Wind-carved snow', g: 7, look: { depth: .08, puddle: 0, tile: 2 },
  p: [['ridges', 'Ridges per tile', 8, 40, 1, 20], ['strength', 'Ridge strength', 0, 1, .01, .7]] },
  (P, s) => { const k = P.ridges | 0;
    return (u, v, o) => {
      snowBase(o, u, v, s, 1); const n = vn(u * 4 + 1.5 * fbm(u, v, 3, 3, s + 3), v * k, 4, k, s + 4), r = Math.pow(1 - Math.abs(2 * n - 1), 3);
      o.h += .35 * P.strength * (r - .3); shade(o, .94 + .06 * r);
    }; });

def('melting', { name: 'Melting snow', g: 7, look: { depth: .05, puddle: .2, tile: 1.6 },
  p: [['melt', 'Melt', 0, 1, .01, .5], ['wet', 'Slush', 0, 1, .01, .5]] },
  (P, s) => { const L = [cells(14, s + 1, 1)], cg = [.4, .36, .2], ct = [.6, .55, .35];
    return (u, v, o) => {
      const m = .35 + .4 * P.melt, n = fbm(u, v, 4, 5, s + 3) + .1 * (nz(u, v, 64, s + 4) - .5), cov = ss(m - .04, m + .04, n);
      soil(o, u, v, s, SOILC.brown); shade(o, .8); o.ro = .4; grassOver(o, u, v, s, L, .7, cg, ct); const gh = o.h, gr = o.r, gg = o.g, gb = o.b, gro = o.ro;
      snowBase(o, u, v, s, 1); o.h = mix(gh * .8, o.h + .05, cov); rgb(o, mix(gr, o.r, cov), mix(gg, o.g, cov), mix(gb, o.b, cov)); o.ro = mix(gro, .7, cov);
      const edge = ss(0, .5, cov) * ss(1, .5, cov) * P.wet; mixv(o, .55, .58, .6, edge * .8); o.ro = mix(o.ro, .15, edge);
    }; });

def('skitracks', { name: 'Ski tracks', g: 7, look: { depth: .04, puddle: 0, tile: 1.6 },
  p: [['tracks', 'Tracks', 1, 4, 1, 2], ['poles', 'Pole holes', 0, 1, .01, .7]] },
  (P, s) => { const T = P.tracks | 0;
    return (u, v, o) => {
      snowBase(o, u, v, s, .6); let g = 0, ph = 0;
      for (let t = 0; t < T; t++) {
        const c = (t + .5) / T + .06 / T * Math.sin(2 * Math.PI * v * (t + 1) + t);
        for (let q = -1; q <= 1; q += 2) g = Math.max(g, ss(.008, .004, Math.abs(u - c - q * .013)));
        for (let q = -1; q <= 1; q += 2) { let dy = (v * 8 + (q > 0 ? .5 : 0) + t * .3) % 1 - .5; ph = Math.max(ph, ss(.007, .003, Math.hypot(u - c - q * .045, dy / 8))); }
      }
      o.h -= .12 * g + .25 * ph * P.poles; mixv(o, .7, .76, .86, g * .6 + ph * P.poles * .5); o.ro = mix(o.ro, .3, g);
    }; });

/* ---------------- Ice ---------------- */
function iceBase(o, u, v, s, c) { const d = fbm(u, v, 4, 4, s); col(o, c, .8 + .3 * d); o.ro = .05; o.h = .6 + .015 * (d - .5); return d; }
const GLA = [.25, .5, .65], FROSTB = [.1, .13, .16], RINK = [.84, .88, .92], AUT = [[.55, .36, .17], [.62, .47, .22], [.44, .29, .15], [.52, .44, .22], [.4, .33, .2]], ICE_DARK = [.08, .1, .12];
def('frozenleaves', { name: 'Frozen leaves', g: 8, look: { depth: .02, puddle: 0, tile: 1 },
  p: [['leaves', 'Leaves', 0, 1, .01, .6], ['frost', 'Frost', 0, 1, .01, .3]] },
  (P, s) => { const L1 = cells(6, s + 1, .9), L2 = cells(9, s + 2, .9), B = cells(40, s + 6, 1);
    return (u, v, o) => {
      iceBase(o, u, v, s, ICE_DARK);
      let m = leaf(L2, u, v, s + 2, .6, P.leaves), id = LID, vv = LV; const m1 = leaf(L1, u, v, s + 1, .55, P.leaves * .8); if (m1 > 0) { m = m1; id = LID; vv = LV; }
      if (m > 0) { const c = pick(AUT, hash(id, 5, s)); mixv(o, c[0] * .5, c[1] * .55, c[2] * .65, m * .9); lift(o, .05 * vv * m); }
      vor(B, u, v); if (hash(VID, 1, s) < .3) mixv(o, .7, .76, .8, ss(.12, .05, V1) * .5);
      const fr = P.frost * ss(.55, .7, fbm(u, v, 6, 5, s + 8)); mixv(o, .85, .88, .92, fr * .8); o.ro = mix(o.ro, .7, fr); o.h += .03 * fr * nz(u, v, 192, s + 9);
    }; });

def('glacier', { name: 'Glacier ice', g: 8, look: { depth: .07, puddle: 0, tile: 2 },
  p: [['crevasses', 'Crevasses', 0, 1, .01, .3], ['dirt', 'Dirt bands', 0, 1, .01, .5]] },
  (P, s) => { const C = cells(5, s + 3, .9);
    return (u, v, o) => {
      const d = iceBase(o, u, v, s, GLA); o.ro = .35; o.h = .6 + .1 * (fbm(u, v, 8, 4, s + 1) - .5);
      const band = P.dirt * ss(.65, .9, Math.abs(Math.sin(2 * Math.PI * (v * 5 + .4 * fbm(u, v, 2, 3, s + 4))))) * (.5 + .5 * nz(u, v, 64, s + 5)); mixv(o, .3, .29, .27, band * .8);
      vor(C, u, v, 3); const cv = P.crevasses * (hash(VID, 2, s) < .6 ? 1 : .2) * ss(.05, .012, (V2 - V1) * .5 + (fbm(u, v, 16, 3, s + 6) - .5) * .04); o.h -= .5 * cv; mixv(o, .05, .2, .35, cv); lift(o, .05 * (1 - cv) * d);
    }; });

def('hoarfrost', { name: 'Hoarfrost', g: 8, look: { depth: .03, puddle: 0, tile: .8 },
  p: [['cover', 'Coverage', 0, 1, .01, .6], ['size', 'Crystal size', 4, 24, 1, 10]] },
  (P, s) => { const k = P.size | 0;
    return (u, v, o) => {
      iceBase(o, u, v, s, FROSTB); const cov = ss(.55 - .4 * P.cover, .7 - .4 * P.cover, fbm(u, v, 3, 4, s + 3));
      const f = Math.max(ss(.88, .97, ridged(u, v, k, 3, s + 4)), .8 * ss(.9, .98, ridged(u, v, k * 2, 3, s + 5)), .6 * ss(.92, .99, ridged(u, v, k * 4, 2, s + 6))) * cov;
      mixv(o, .88, .92, .96, f); o.h += .2 * f; o.ro = mix(o.ro, .6, f);
    }; });

def('blackice', { name: 'Black ice road', g: 8, look: { depth: .03, puddle: 0, tile: 1.6 },
  p: [['cover', 'Ice cover', 0, 1, .01, .6], ['rime', 'White rime', 0, 1, .01, .4]] },
  (P, s) => (u, v, o) => {
    asphalt(u, v, s, o); const m = P.cover * ss(.4, .55, fbm(u, v, 4, 4, s + 3) + (P.cover - .5) * .3);
    o.h = mix(o.h, .74 + .005 * fbm(u, v, 32, 2, s + 4), m * .85); shade(o, 1 - .25 * m); o.ro = mix(o.ro, .04, m);
    const e = P.rime * ss(0, .3, m) * ss(.6, .3, m) * ss(.4, .7, nz(u, v, 128, s + 5)); mixv(o, .8, .84, .88, e); o.ro = mix(o.ro, .7, e);
  });

def('rink', { name: 'Ice rink', g: 8, look: { depth: .01, puddle: 0, tile: 2 },
  p: [['scratches', 'Skate scratches', 0, 1, .01, .6]], sel: [['marks', 'Rink lines', [['yes', 'Yes'], ['no', 'No']]]] },
  (P, s) => (u, v, o) => {
    const d = iceBase(o, u, v, s, RINK); o.ro = .08;
    if (P.marks === 'yes') { const rl = ss(.012, .008, Math.abs(v - .5)), bl = Math.max(ss(.015, .011, Math.abs(v - .2)), ss(.015, .011, Math.abs(v - .8))); mixv(o, .75, .12, .12, rl * .85); mixv(o, .12, .25, .65, bl * .85); }
    const sc = Math.max(ss(.92, .99, vn(u * 3 + d, v * 260, 3, 260, s + 4)), ss(.93, .99, vn(u * 220, v * 3 + d, 220, 3, s + 5)), ss(.95, .995, vn((u + v) * 4, (u - v) * 150, 4, 150, s + 6))) * P.scratches * ss(.3, .6, fbm(u, v, 3, 3, s + 7));
    mixv(o, .95, .96, .97, sc * .8); o.h -= .015 * sc; o.ro = mix(o.ro, .45, sc);
  });

/* ---------------- Swamp ---------------- */
def('lilypads', { name: 'Lily pads', g: 9, look: { depth: .03, puddle: .3, tile: 1.6 },
  p: [['pads', 'Pads', 0, 1, .01, .6], ['flowers', 'Flowers', 0, 1, .01, .3]] },
  (P, s) => { const C = cells(7, s + 3, .85);
    return (u, v, o) => {
      water(o, u, v, s); vor(C, u, v);
      const n = C.n, dx = u * n - VCX, dy = v * n - VCY, r = Math.hypot(dx, dy), hr = hash(VID, 2, s), R = .32 * (.7 + .5 * hr);
      if (hash(VID, 1, s) < P.pads && r < R) {
        let da = Math.atan2(dy, dx) - hash(VID, 3, s) * 6.283; da = Math.atan2(Math.sin(da), Math.cos(da));
        if (Math.abs(da) > .12 * (1 - r / R * .3)) {
          const edge = ss(R, R * .9, r), vein = ss(.04, 0, Math.abs(Math.sin(Math.atan2(dy, dx) * 9))) * ss(.2, .6, r / R);
          rgb(o, .2, .38, .12); shade(o, .85 + .3 * fbm(u, v, 24, 3, s + 4)); lift(o, .04 * vein); mixv(o, .45, .42, .15, (1 - edge) * .6 + .3 * ss(.55, .75, fbm(u, v, 8, 3, s + VID % 9)));
          o.h = .4 + .02 * (r / R); o.ro = .35;
          if (hash(VID, 4, s) < P.flowers * .5 && r < R * .3) { const pet = ss(.4, .8, Math.abs(Math.cos(Math.atan2(dy, dx) * 4))) * ss(R * .3, R * .1, r); mixv(o, .95, .7, .8, Math.max(pet, ss(R * .08, R * .03, r))); if (r < R * .05) rgb(o, .95, .8, .2); o.h += .06 * ss(R * .3, 0, r); o.ro = .6; }
        }
      }
    }; });

def('duckweed', { name: 'Duckweed pond', g: 9, look: { depth: .02, puddle: .3, tile: 1.2 },
  p: [['cover', 'Duckweed cover', 0, 1, .01, .7], ['algae', 'Algae strands', 0, 1, .01, .4]] },
  (P, s) => (u, v, o) => {
    water(o, u, v, s); const cov = ss(.55 - .4 * P.cover, .62 - .4 * P.cover, fbm(u, v, 5, 5, s + 3));
    const al = P.algae * ss(.9, .97, ridged(u, v, 6, 4, s + 6)); if (al > 0) { mixv(o, .25, .3, .1, al); o.h = Math.max(o.h, .32 * al); o.ro = mix(o.ro, .4, al); }
    const dot = ss(.35, .5, nz(u, v, 256, s + 4)) * cov; if (dot > 0) { const t = .8 + .4 * nz(u, v, 128, s + 5); mixv(o, .35 * t, .55 * t, .14 * t, dot); o.h = Math.max(o.h, .33 * dot + .01); o.ro = mix(o.ro, .5, dot); }
  });

def('peatbog', { name: 'Peat bog', g: 9, look: { depth: .07, puddle: .28, tile: 1.6 },
  p: [['hummocks', 'Hummocks', 0, 1, .01, .6], ['red', 'Red sphagnum', 0, 1, .01, .5]] },
  (P, s) => (u, v, o) => {
    const b = fbm(u, v, 4, 5, s), hm = ss(.5 - .25 * P.hummocks, .7 - .2 * P.hummocks, b), fz = nz(u, v, 256, s + 2);
    water(o, u, v, s); if (hm <= 0) return;
    const m = fbm(u, v, 10, 4, s + 3), red = P.red * ss(.45, .6, m), t = .75 + .35 * fz;
    rgb(o, mix(.34, .5, red) * t, mix(.42, .2, red) * t, mix(.14, .14, red) * t); mixv(o, .55, .45, .2, .4 * ss(.55, .7, fbm(u, v, 6, 3, s + 4)));
    o.h = mix(o.h, .32 + .45 * hm + .04 * (fz - .5), ss(0, .15, hm)); o.ro = .85; shade(o, mix(.5, 1, ss(0, .3, hm)));
  });

def('reedbed', { name: 'Reed bed', g: 9, look: { depth: .06, puddle: .3, tile: 1.2 },
  p: [['density', 'Reed density', 0, 1, .01, .6], ['fallen', 'Fallen reeds', 0, 1, .01, .5]] },
  (P, s) => { const D = cells(46, s + 3, 1), F = cells(10, s + 4, .9);
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.dark); o.h -= .12 * ss(.5, .3, fbm(u, v, 3, 4, s + 6)); o.ro = .5;
      const fm = stick(F, u, v, s, .48, .035) * (hash(NID, 2, s) < P.fallen ? 1 : 0); if (fm > 0) { mixv(o, .62, .55, .35, fm); o.h = Math.max(o.h, .45 + .05 * fm); o.ro = mix(o.ro, .6, fm); }
      vor(D, u, v); if (hash(VID, 1, s) < P.density) { const st = ss(.22, .14, V1); if (st > 0) { const t = .8 + .4 * hash(VID, 2, s); mixv(o, .45 * t, .5 * t, .25 * t, st); o.h = Math.max(o.h, .6 + .3 * st); o.ro = mix(o.ro, .55, st); } }
    }; });

def('swamproots', { name: 'Swamp roots', g: 9, look: { depth: .08, puddle: .3, tile: 1.6 },
  p: [['roots', 'Roots', 0, 1, .01, .6], ['algae', 'Algae and moss', 0, 1, .01, .5]] },
  (P, s) => (u, v, o) => {
    soil(o, u, v, s, SOILC.dark); o.h -= .2 * ss(.55, .35, fbm(u, v, 3, 4, s + 6)); o.ro = .35;
    const wu = u + .06 * (fbm(u, v, 3, 3, s + 7) - .5), wv = v + .06 * (fbm(u, v, 3, 3, s + 8) - .5), r = ridged(wu, wv, 4, 3, s + 9), w = ss(.94 - .1 * P.roots, .99 - .08 * P.roots, r);
    if (w > 0) { const b = .7 + .5 * vn(u * 64, v * 64, 64, 64, s + 10); o.h = Math.max(o.h, .4 + .35 * Math.sqrt(w)); mixv(o, .3 * b, .25 * b, .2 * b, ss(0, .3, w)); o.ro = mix(o.ro, .85, w);
      mixv(o, .25, .38, .12, P.algae * w * ss(.45, .65, fbm(u, v, 12, 3, s + 11))); }
  });

/* ---------------- Forest floor ---------------- */
const LEAFP = { autumn: AUT, brown: [[.4, .28, .17], [.32, .22, .14], [.5, .36, .22]], green: [[.3, .4, .15], [.38, .45, .18], [.25, .33, .12]] };
def('leaflitter', { name: 'Leaf litter', g: 10, look: { depth: .04, puddle: 0, tile: 1 },
  p: [['cover', 'Leaf cover', 0, 1, .01, .85], ['twigs', 'Twigs', 0, 1, .01, .4]], sel: [['season', 'Leaves', [['autumn', 'Autumn'], ['brown', 'Dead brown'], ['green', 'Fresh green']]]] },
  (P, s) => { const Ls = [cells(9, s + 1, .9), cells(13, s + 2, .9), cells(18, s + 3, .9)], pal = LEAFP[P.season], T = cells(5, s + 7, .9);
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.dark);
      for (let i = 0; i < 3; i++) { const m = leaf(Ls[i], u, v, s + i * 5, .6, P.cover); if (m > 0) { const c = pick(pal, hash(LID, 5, s + i)), t = .75 + .35 * fbm(u, v, 24, 3, s + LID % 13); mixv(o, c[0] * t, c[1] * t, c[2] * t, m); lift(o, .05 * LV * m); o.h = mix(o.h, .5 + .06 * (3 - i) + .02 * nz(u, v, 64, s + LID % 7), m); o.ro = mix(o.ro, .7, m); } }
      const tw = stick(T, u, v, s, .45, .02) * (hash(NID, 2, s) < P.twigs ? 1 : 0); if (tw > 0) { mixv(o, .3, .22, .15, tw); o.h = Math.max(o.h, .7 + .05 * tw); }
    }; });

def('pineneedles', { name: 'Pine needles', g: 10, look: { depth: .035, puddle: 0, tile: .8 },
  p: [['needles', 'Needle density', 0, 1, .01, .8], ['cones', 'Pine cones', 0, 1, .01, .3]] },
  (P, s) => { const Ns = [cells(13, s + 1, 1), cells(17, s + 2, 1), cells(22, s + 3, 1), cells(28, s + 4, 1), cells(35, s + 5, 1)], CC = cells(5, s + 8, .8);
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.brown); shade(o, .7);
      for (let i = 0; i < 5; i++) { const m = stick(Ns[i], u, v, s + i, .49, .055) * (hash(NID, 2, s + i) < P.needles ? 1 : 0); if (m > 0) { const t = .65 + .5 * hash(NID, 4, s + i), gy = hash(NID, 6, s + i) < .3 ? .35 : 0; mixv(o, mix(.52, .42, gy) * t, mix(.3, .36, gy) * t, mix(.15, .28, gy) * t, m); o.h = mix(o.h, .5 + .035 * (5 - i), m); o.ro = mix(o.ro, .6, m); } }
      vor(CC, u, v); if (hash(VID, 1, s) < P.cones) {
        const n = CC.n, dx = u * n - VCX, dy = v * n - VCY, an = hash(VID, 3, s) * 6.283, c = Math.cos(an), sn = Math.sin(an), x = (dx * c + dy * sn) / .26, y = (-dx * sn + dy * c) / .14, r = x * x + y * y;
        if (r < 1) { const sc = Math.abs(Math.sin(x * 9 + Math.abs(y) * 6)), m = ss(1, .8, r); mixv(o, .35 * (.6 + .5 * sc), .22 * (.6 + .5 * sc), .12, m); o.h = Math.max(o.h, .55 + .35 * Math.sqrt(1 - r) + .04 * sc); o.ro = .8; }
      }
    }; });

def('treeroots', { name: 'Tree roots', g: 10, look: { depth: .09, puddle: 0, tile: 1.6 },
  p: [['roots', 'Roots', 0, 1, .01, .6], ['moss', 'Moss on roots', 0, 1, .01, .4], ['leaves', 'Leaf bits', 0, 1, .01, .4]] },
  (P, s) => { const Ls = cells(14, s + 2, .9);
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.dark); const m = leaf(Ls, u, v, s + 2, .55, P.leaves); if (m > 0) { const c = pick(LEAFP.brown, hash(LID, 5, s)); mixc(o, c, m); o.h += .02 * m; }
      let w = 0;
      for (let k = 0; k < 2; k++) { const wu = u + .08 * (fbm(u, v, 2, 3, s + 7 + k) - .5), wv = v + .08 * (fbm(u, v, 2, 3, s + 9 + k) - .5); w = Math.max(w, ss(.965 - .04 * P.roots, .992 - .02 * P.roots, ridged(wu, wv, 2 + k, 2, s + 11 + k)) * (k ? .75 : 1)); }
      if (w > 0) { const b = .7 + .5 * vn(u * 48, v * 160, 48, 160, s + 12); o.h = Math.max(o.h, .45 + .45 * Math.sqrt(w)); mixv(o, .36 * b, .29 * b, .23 * b, ss(0, .25, w)); o.ro = mix(o.ro, .85, w); mixc(o, MOSS, P.moss * ss(.5, 1, w) * ss(.45, .62, fbm(u, v, 10, 3, s + 13))); }
    }; });

def('mosscarpet', { name: 'Moss carpet', g: 10, look: { depth: .06, puddle: 0, tile: 1 },
  p: [['size', 'Cushions across', 4, 20, 1, 9], ['stones', 'Stones', 0, 1, .01, .25]] },
  (P, s) => { const C = cells(P.size | 0, s + 3, .9), S2 = cells(Math.max(3, (P.size | 0) >> 1), s + 6, .9);
    return (u, v, o) => {
      vor(C, u, v); const e = (V2 - V1) * .5, hr = hash(VID, 1, s), dome = Math.sqrt(ss(0, .4, e)), fz = nz(u, v, 256, s + 2), t = (.65 + .45 * fz) * (.75 + .3 * dome);
      rgb(o, mix(.22, .42, hr * .7) * t, mix(.4, .45, hr) * t, mix(.1, .16, hr) * t); o.h = .3 + .45 * dome + .05 * (fz - .5); o.ro = .9;
      rocks(S2, u, v, s + 4, o, P.stones * .6, .5);
    }; });

const MUL = { natural: [.45, .3, .18], red: [.5, .2, .12], black: [.16, .14, .12] };
def('mulch', { name: 'Bark mulch', g: 10, look: { depth: .05, puddle: 0, tile: .8 },
  p: [['size', 'Chip size', .5, 2, .01, 1]], sel: [['color', 'Colour', [['natural', 'Natural'], ['red', 'Red'], ['black', 'Black']]]] },
  (P, s) => { const k = 1 / P.size, Cs = [cells(Math.round(14 * k), s + 1, 1), cells(Math.round(20 * k), s + 2, 1), cells(Math.round(28 * k), s + 3, 1)], c = MUL[P.color];
    return (u, v, o) => {
      soil(o, u, v, s, SOILC.dark); shade(o, .6);
      for (let i = 0; i < 3; i++) { const m = stick(Cs[i], u, v, s + i, .46, .16); if (m > 0) { const fib = .7 + .5 * Math.abs(Math.sin(NX * 3 + hash(NID, 4, s + i) * 40 + 30 * (vn(u * 96, v * 96, 96, 96, s + i) - .5))), t = (.75 + .4 * hash(NID, 5, s + i)) * fib; mixv(o, c[0] * t, c[1] * t, c[2] * t, m); o.h = mix(o.h, .5 + .1 * (3 - i) + .03 * fib, m); o.ro = mix(o.ro, .85, m); } }
    }; });


/* =====================================================================
   Batch 6: 30 more materials (urban, interior, fabric, rock, organic)
   ===================================================================== */
const BLK = [.07, .07, .07], TMP = { r: 0, g: 0, b: 0, h: 0, ro: 0 };
let HED = 0, HI = 0, HJ = 0, HDX = 0, HDY = 0;
function hexAt(X, Y) {
  const W = 1.7320508, j0 = Math.floor(Y / 1.5); let bd = 1e9, bx = 0, by = 0;
  for (let dj = -1; dj <= 1; dj++) { const j = j0 + dj, off = (j & 1) * .5, cy = (j + .5) * 1.5, i0 = Math.floor(X / W - off); for (let di = -1; di <= 1; di++) { const ii = i0 + di, cx = (ii + .5 + off) * W, d = (X - cx) ** 2 + (Y - cy) ** 2; if (d < bd) { bd = d; bx = cx; by = cy; HI = ii; HJ = j; } } }
  HDX = X - bx; HDY = Y - by; const qx = Math.abs(HDX), qy = Math.abs(HDY); HED = .866 - Math.max(qx, .5 * qx + .866 * qy);
}
const HEXCR = { large: [5, 6], medium: [7, 8], small: [12, 14] };

/* ---------------- Roads ---------------- */
def('tramtrack', { name: 'Tram tracks', g: 0, look: { depth: .05, puddle: .2, tile: 1.6 },
  p: [['count', 'Setts across', 8, 22, 1, 14], ['rust', 'Rail rust', 0, 1, .01, .3], ['moss', 'Moss', 0, 1, .01, .2]] },
  (P, s) => { const st = stonesPx({ count: P.count, jitter: .35, gap: .1, wear: .6, moss: P.moss }, s, false);
    return (u, v, o) => {
      st(u, v, o);
      for (let q = 0; q < 2; q++) {
        const c = q ? .62 : .38, dx = u - c, ad = Math.abs(dx), inner = q ? -dx : dx; if (ad >= .03) continue;
        if (ad < .012) { o.h = .84 - .01 * (ad / .012) ** 2; const top = ad < .009; if (top) { rgb(o, .62, .62, .6); o.ro = .2; } else { rgb(o, .35, .27, .2); o.ro = .7; } mixc(o, RUST, P.rust * (top ? .1 : .6) * ss(.4, .6, fbm(u, v, 16, 3, s + 8))); }
        else if (inner > 0 && inner < .022) { o.h = .2; grey(o, .05); o.ro = .9; }
        else { asphalt(u, v, s, o); o.h = .8; }
      }
    }; });

def('speedbump', { name: 'Speed bump', g: 0, look: { depth: .07, puddle: .15, tile: 1.6 },
  p: [['height', 'Bump height', 0, 1, .01, .7], ['wear', 'Paint wear', 0, 1, .01, .35]],
  sel: [['paint', 'Stripes', [['yellow', 'Yellow and black'], ['white', 'White chevrons']]]] },
  (P, s) => { const cB = cells(5, s + 11, .9), cA = cells(26, s + 12, .9);
    return (u, v, o) => {
      asphalt(u, v, s, o); applyCrack(o, crackMask(cB, cA, u, v, s, .3, 0));
      const t = cl((v - .35) / .3, 0, 1), hump = Math.sin(Math.PI * t), on = ss(.35, .37, v) * ss(.65, .63, v); o.h += .3 * P.height * hump;
      if (on > 0) {
        if (P.paint === 'yellow') { const f = (u * 8 + v * 2) % 1; if (f < .5) paint(o, on, YEL, u, v, s + 20, P.wear); else { mixc(o, BLK, on * .7); o.ro = mix(o.ro, .5, on); } }
        else { const f = (u * 6 + Math.abs(v - .5) * 4) % 1; paint(o, on * ss(.1, .14, f) * ss(.5, .46, f), WHITE, u, v, s + 20, P.wear); }
      }
    }; });

def('brickroad', { name: 'Brick street', g: 0, look: { depth: .045, puddle: .2, tile: 1.4 },
  p: [['units', 'Size (units per tile)', 8, 24, 4, 12], ['wear', 'Wear', 0, 1, .01, .5], ['patches', 'Asphalt patches', 0, 1, .01, .35]] },
  (P, s) => { const br = REG.pavers({ units: P.units, joint: .08, bevel: .1, wear: P.wear, weeds: .2, pattern: 'running', color: 'clay' }, s);
    return (u, v, o) => {
      br(u, v, o); lift(o, -.05 * P.wear * ss(.4, .7, fbm(u, v, 6, 3, s + 5))); o.ro -= .25 * P.wear * ss(.5, .7, o.h);
      const pm = P.patches > 0 ? ss(.7 - .12 * P.patches, .73 - .12 * P.patches, fbm(u, v, 3, 4, s + 9)) : 0;
      if (pm > 0) { asphalt(u, v, s + 3, TMP); rgb(o, mix(o.r, TMP.r * .85, pm), mix(o.g, TMP.g * .85, pm), mix(o.b, TMP.b * .85, pm)); o.h = mix(o.h, .78 + .3 * (TMP.h - .72), pm); o.ro = mix(o.ro, .9, pm); if (pm < .9 && pm > .1) { grey(o, .06); o.ro = .4; } }
    }; });

def('gravelroad', { name: 'Gravel road', g: 0, look: { depth: .06, puddle: .25, tile: 1.8 },
  p: [['ruts', 'Rut depth', 0, 1, .01, .6], ['grass', 'Centre grass', 0, 1, .01, .5]] },
  (P, s) => { const gr = REG.gravel({ size: 26, round: .7, sand: .35, color: 'mixed' }, s), L = [cells(14, s + 1, 1), cells(20, s + 2, 1)], cg = [.22, .4, .13], ct = [.5, .6, .26];
    return (u, v, o) => {
      gr(u, v, o); let rm = 0; for (let q = 0; q < 2; q++) rm = Math.max(rm, Math.exp(-(((u - (q ? .68 : .32) - .02 * Math.sin(2 * Math.PI * v * 2 + q)) / .06) ** 2)));
      rm *= P.ruts; o.h = mix(o.h, .3 + .15 * (o.h - .5), rm * .8); mixv(o, .5, .45, .36, rm * .6); o.ro = mix(o.ro, .8, rm);
      grassOver(o, u, v, s, L, P.grass * ss(.08, .03, Math.abs(u - .5) + (fbm(u, v, 8, 3, s + 4) - .5) * .05), cg, ct);
    }; });

def('concreteroad', { name: 'Concrete highway', g: 0, look: { depth: .03, puddle: .15, tile: 2 },
  p: [['slabs', 'Slabs per tile', 1, 4, 1, 2], ['seal', 'Joint sealant', 0, 1, .01, .6], ['cracks', 'Cracks', 0, 1, .01, .3], ['stains', 'Tyre and oil stains', 0, 1, .01, .4]] },
  (P, s) => { const n = P.slabs | 0, cB = cells(5, s + 11, .9), cA = cells(26, s + 12, .9);
    return (u, v, o) => {
      const iy = Math.floor(v * n), fy = v * n - iy, ix = u < .5 ? 0 : 1, hr = hash(ix, iy, s), d = Math.min(Math.abs(u - .5), Math.min(u, 1 - u), Math.min(fy, 1 - fy) / n);
      const c = .56 + .06 * (hr - .5) + .05 * (fbm(u, v, 8, 4, s + 2) - .5), tine = .5 + .5 * Math.sin(v * 2 * Math.PI * 180);
      rgb(o, c, c * .99, c * .96); o.h = .7 + .01 * tine + .015 * (hr - .5) + .01 * (fbm(u, v, 32, 3, s + 3) - .5); o.ro = .85;
      for (let q = 0; q < 2; q++) { const wp = Math.exp(-(((Math.abs(u - (q ? .75 : .25)) - .1) / .04) ** 2)); shade(o, 1 - .18 * P.stains * wp * ss(.3, .7, fbm(u, v, 4, 3, s + 5 + q))); }
      shade(o, 1 - .3 * P.stains * ss(.65, .75, fbm(u, v, 6, 4, s + 9)));
      const jt = ss(.004, .0015, d); o.h -= .2 * jt; shade(o, 1 - .5 * jt);
      const sl = P.seal * ss(.009 + .006 * fbm(u, v, 24, 3, s + 6), .003, d); if (sl > 0) { mixc(o, BLK, sl); o.ro = mix(o.ro, .3, sl); o.h = mix(o.h, .69, sl * .5); }
      applyCrack(o, crackMask(cB, cA, u, v, s, P.cracks, 0) * ss(.005, .02, d));
    }; });

/* ---------------- Paving and walls ---------------- */
const FLAG = [[.55, .47, .38], [.48, .45, .42], [.62, .56, .46], [.4, .38, .37], [.58, .44, .34]];
def('flagstone', { name: 'Flagstone path', g: 1, look: { depth: .05, puddle: .15, tile: 1.6 },
  p: [['count', 'Stones across', 3, 10, 1, 5], ['gap', 'Joint width', .04, .3, .01, .12]],
  sel: [['fill', 'Joints', [['grass', 'Grass'], ['gravel', 'Gravel'], ['mortar', 'Mortar']]]] },
  (P, s) => { const C = cells(P.count | 0, s, 1), G = cells(40, s + 4, .9), L = [cells(16, s + 1, 1), cells(24, s + 2, 1)], cg = [.2, .4, .12], ct = [.5, .62, .25], g = P.gap * .5;
    return (u, v, o) => {
      vor(C, u, v); const e = (V2 - V1) * .5 + (fbm(u, v, 16, 3, s + 5) - .5) * .03, id = VID, hr = hash(id, 1, s), m = ss(g - .005, g + .015, e);
      if (m < 1) {
        if (P.fill === 'mortar') { grey(o, .5 + .1 * fbm(u, v, 48, 3, s + 6)); o.h = .3; o.ro = .95; }
        else { soil(o, u, v, s, SOILC.brown); o.h = .3 + .3 * (o.h - .45); if (P.fill === 'grass') grassOver(o, u, v, s, L, .9, cg, ct); else scatter(G, u, v, s, o, .8, .25, .1); }
      }
      if (m > 0) { const flat = Math.pow(ss(g, g + .1, e), .25), t = .8 + .35 * fbm(u, v, 24, 4, s + id % 9); TMP.h = .55 + .2 * flat + .06 * (hr - .5) + .02 * (fbm(u, v, 48, 3, s + 7) - .5); rgb(o, mix(o.r, pick(FLAG, hr)[0] * t, m), mix(o.g, pick(FLAG, hr)[1] * t, m), mix(o.b, pick(FLAG, hr)[2] * t, m)); o.h = mix(o.h, TMP.h, m); o.ro = mix(o.ro, .8, m); }
    }; });

def('ashlar', { name: 'Castle stonework', g: 2, look: { depth: .06, puddle: 0, tile: 2 },
  p: [['rows', 'Courses per tile', 3, 10, 1, 5], ['wear', 'Weathering', 0, 1, .01, .4], ['moss', 'Moss', 0, 1, .01, .25], ['soot', 'Streaks', 0, 1, .01, .3]] },
  (P, s) => {
    const R = P.rows | 0, rr = rng(s), rows = [];
    for (let r = 0; r < R; r++) { const b = [0]; let x = 0; while (x < 1) { x += .14 + .2 * rr(); if (x > .9) x = 1; b.push(Math.min(1, x)); } rows.push({ b, off: rr() }); }
    return (u, v, o) => {
      const py = v * R, r = Math.floor(py), fy = py - r, row = rows[r], uu = (u + row.off) % 1; let k = 1; while (k < row.b.length - 1 && uu >= row.b[k]) k++;
      const x0 = row.b[k - 1], x1 = row.b[k], hr = hash(k, r, s), ch = fbm(u, v, 24, 3, s + 8), e = Math.min(Math.min(uu - x0, x1 - uu) * R, fy, 1 - fy) - .05 - (ch - .5) * .08 * P.wear;
      if (e < 0) { const mt = .8 + .3 * fbm(u, v, 64, 3, s + 4); grey(o, .42 * mt); o.h = .15; o.ro = .95; mixc(o, MOSS, P.moss * ss(.45, .6, fbm(u, v, 8, 4, s + 50))); }
      else {
        const b = Math.pow(ss(0, .1, e), .5), tool = .5 + .5 * Math.sin((uu * R + fy) * 70 + hr * 9), t = (.78 + .3 * fbm(u, v, 20, 4, s + k * 3 + r)) * (1 - .15 * (1 - b));
        rgb(o, .58 * t, .55 * t, .5 * t); shade(o, .9 + .2 * hr); o.h = .55 + .3 * b + .04 * (hr - .5) + .05 * (fbm(u, v, 32, 4, s + 9) - .5) * (.5 + P.wear) + .008 * tool * (1 - P.wear); o.ro = .88;
        mixc(o, MOSS, P.moss * ss(.6, .75, fbm(u, v, 8, 4, s + 50)) * ss(.6, .2, fy));
      }
      shade(o, 1 - .4 * P.soot * ss(.5, .8, vn(u * 10, v * 2, 10, 2, s + 9)));
    }; });

/* ---------------- Industrial ---------------- */
def('perforated', { name: 'Perforated metal', g: 3, look: { depth: .08, puddle: 0, tile: .8 },
  p: [['holes', 'Holes per row', 6, 30, 1, 14], ['size', 'Hole size', .2, .8, .01, .5], ['rust', 'Rust', 0, 1, .01, .15]],
  sel: [['shape', 'Holes', [['round', 'Round'], ['square', 'Square'], ['slot', 'Slots']]], ['finish', 'Finish', [['steel', 'Steel'], ['black', 'Black paint'], ['blue', 'Blue paint']]]] },
  (P, s) => { const k = P.holes | 0, base = P.finish === 'black' ? [.1, .1, .11] : P.finish === 'blue' ? [.15, .28, .5] : [.58, .6, .62];
    return (u, v, o) => {
      const Y = v * k, iy = Math.floor(Y), X = u * k + (iy & 1) * .5, fx = X - Math.floor(X) - .5, fy = Y - iy - .5, r = P.size * .5;
      const d = P.shape === 'round' ? Math.hypot(fx, fy) - r : P.shape === 'square' ? Math.max(Math.abs(fx), Math.abs(fy)) - r * .9 : Math.max(Math.abs(fx) - r * .35, Math.abs(fy) - r * 1.1);
      if (d < 0) { const g = fbm(u, v, 8, 3, s + 2); rgb(o, .05 * g, .05 * g, .05 * g); o.h = .02; o.ro = .9; return; }
      col(o, base, .9 + .1 * nz(u, v, 128, s + 3) + .1 * ss(.03, 0, d)); o.h = .85 - .04 * ss(.025, 0, d); o.ro = P.finish === 'steel' ? .35 : .5;
      const rs = P.rust * ss(.5, .7, fbm(u, v, 6, 4, s + 5) + .3 * ss(.04, 0, d)); mixc(o, RUST, rs); o.ro += (.9 - o.ro) * rs;
    }; });

def('welded', { name: 'Welded steel', g: 3, look: { depth: .025, puddle: 0, tile: 1.2 },
  p: [['panels', 'Panels per tile', 1, 4, 1, 2], ['heat', 'Heat tint', 0, 1, .01, .6], ['dirt', 'Grime', 0, 1, .01, .2]] },
  (P, s) => { const n = P.panels | 0;
    return (u, v, o) => {
      const px = u * n, py = v * n, ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy, alt = (ix + iy) & 1;
      const br = alt ? vn(u * 512, v * 3, 512, 3, s + ix) : vn(u * 3, v * 512, 3, 512, s + iy), c = .58 + .1 * (br - .5) + .04 * (hash(ix, iy, s) - .5);
      rgb(o, c, c * 1.01, c * 1.03); o.h = .6 + .004 * br; o.ro = .3;
      const ed = Math.min(fx, 1 - fx, fy, 1 - fy) / n, along = Math.min(fx, 1 - fx) < Math.min(fy, 1 - fy) ? v : u;
      const bead = ss(.009, .003, ed); if (bead > 0) { const rip = .5 + .5 * Math.sin(along * 2 * Math.PI * 160); o.h += .08 * Math.sqrt(bead) * (.85 + .15 * rip); rgb(o, .42 + .1 * rip, .4 + .1 * rip, .38 + .08 * rip); o.ro = .5; }
      const ht = P.heat * ss(.035, .009, ed) * (1 - bead); if (ht > 0) { const k = ss(.035, .012, ed); mixv(o, mix(.7, .3, k), mix(.58, .32, k), mix(.3, .62, k), ht * .8); }
      shade(o, 1 - .3 * P.dirt * ss(.5, .75, fbm(u, v, 5, 4, s + 9)));
    }; });

def('circuit', { name: 'Circuit board', g: 3, look: { depth: .02, puddle: 0, tile: .6 },
  p: [['grid', 'Grid', 12, 48, 1, 24], ['traces', 'Trace density', 0, 1, .01, .45], ['chips', 'Chips', 0, 1, .01, .5]],
  sel: [['mask', 'Solder mask', [['green', 'Green'], ['blue', 'Blue'], ['black', 'Black'], ['red', 'Red']]]] },
  (P, s) => {
    const G = P.grid | 0, M2 = { green: [.08, .3, .14], blue: [.06, .16, .38], black: [.06, .07, .07], red: [.38, .06, .06] }[P.mask], tr = [M2[0] * 1.8 + .05, M2[1] * 1.8 + .05, M2[2] * 1.8 + .05];
    const conn = (x, y, d) => hash(((x % G) + G) % G, ((y % G) + G) % G, s + d) < P.traces ? 1 : 0, R = rng(s + 3), chips = [];
    for (let k = 0; k < Math.round(P.chips * 5); k++) { const w = (3 + Math.floor(R() * 5)) / G, h = (2 + Math.floor(R() * 3)) / G, x = Math.floor(R() * (1 - w) * G) / G, y = Math.floor(R() * (1 - h) * G) / G; chips.push([x, y, x + w, y + h]); }
    return (u, v, o) => {
      const X = u * G, Y = v * G, cx = Math.floor(X), cy = Math.floor(Y), fx = X - cx - .5, fy = Y - cy - .5, n = nz(u, v, 128, s + 9);
      col(o, M2, .85 + .2 * n); o.h = .5; o.ro = .3;
      for (const c of chips) {
        if (u >= c[0] && u < c[2] && v >= c[1] && v < c[3]) { const e = Math.min(u - c[0], c[2] - u, v - c[1], c[3] - v) * G; if (e > .25) { grey(o, .07 + .02 * n); o.h = .9; o.ro = .45; if (Math.hypot(u - c[0] - .4 / G, v - c[1] - .4 / G) * G < .12) { grey(o, .2); o.h = .87; } } else { const pin = ss(.25, .2, Math.abs(((u * G * 2) % 1) - .5)); if (pin > 0 && (v - c[1] < .25 / G || c[3] - v < .25 / G)) { rgb(o, .75, .75, .72); o.h = .6; o.ro = .2; } } return; }
      }
      const Rr = conn(cx, cy, 0), Ll = conn(cx - 1, cy, 0), Dd = conn(cx, cy, 1), Uu = conn(cx, cy - 1, 1), deg = Rr + Ll + Dd + Uu, r = Math.hypot(fx, fy), w = .1;
      let t = (Math.abs(fy) < w && ((fx >= 0 && Rr) || (fx <= 0 && Ll))) || (Math.abs(fx) < w && ((fy >= 0 && Dd) || (fy <= 0 && Uu))) ? 1 : 0;
      if (t) { col(o, tr, .9 + .2 * n); o.h = .54; o.ro = .25; }
      if ((deg === 1 && r < .24) || (deg === 0 && hash(cx, cy, s + 5) < .12 && r < .2)) { rgb(o, .82, .66, .3); o.h = .56; o.ro = .15; if (r < .08) { grey(o, .04); o.h = .1; } }
    }; });

def('hazard', { name: 'Hazard floor', g: 3, look: { depth: .02, puddle: .1, tile: 1.6 },
  p: [['band', 'Stripe band width', .05, .4, .01, .18], ['wear', 'Wear', 0, 1, .01, .45], ['scuffs', 'Tyre scuffs', 0, 1, .01, .5]] },
  (P, s) => (u, v, o) => {
    const c = .5 + .06 * fbm(u, v, 8, 4, s + 2) + .03 * (nz(u, v, 192, s + 3) - .5); rgb(o, c, c * .99, c * .96); o.h = .6 + .01 * fbm(u, v, 32, 3, s + 4); o.ro = .8;
    const on = ss(P.band * .5 + .004, P.band * .5, Math.abs(u - .5)); if (on > 0) { const f = (u * 10 + v * 10) % 1; if (f < .5) paint(o, on, YEL, u, v, s + 20, P.wear, .01); else { mixc(o, BLK, on * ss(P.wear * .65 - .08, P.wear * .65 + .08, fbm(u, v, 40, 4, s + 21))); } }
    const sc = P.scuffs * ss(.9, .97, ridged(u, v, 3, 3, s + 7)) * ss(.4, .6, fbm(u, v, 4, 3, s + 8)); shade(o, 1 - .55 * sc); o.ro = mix(o.ro, .55, sc);
  });

def('tyre', { name: 'Tyre tread', g: 3, look: { depth: .07, puddle: 0, tile: .8 },
  p: [['wear', 'Wear', 0, 1, .01, .3]], sel: [['tread', 'Tread', [['road', 'Road'], ['offroad', 'Off-road'], ['tractor', 'Tractor']]]] },
  (P, s) => (u, v, o) => {
    const n = nz(u, v, 256, s + 2); grey(o, .07 + .03 * n); o.ro = .75; let up = 1;
    if (P.tread === 'road') { for (const g of [.2, .4, .6, .8]) if (Math.abs(u - g) < .018) up = 0; const z = (v * 24 + .15 * Math.abs(((u * 20) % 2) - 1)) % 1; if (up && z < .06 && u > .05 && u < .95) up = .35; }
    else if (P.tread === 'offroad') { const z = (v * 8 + Math.abs(u - .5) * 1.6) % 1, side = u < .5 ? 0 : .5, z2 = (v * 8 + side + Math.abs(u - .5) * 1.6) % 1; up = (Math.abs(u - .5) < .06 ? z2 < .5 : z < .45) ? 1 : 0; }
    else { const z = (v * 6 + (u < .5 ? (.5 - u) : (u - .5)) * 2.4 + (u < .5 ? .5 : 0)) % 1; up = z < .32 && Math.abs(u - .5) > .03 ? 1 : 0; }
    o.h = .2 + .7 * up - .15 * P.wear * up + .01 * n; if (up < 1) shade(o, .6); else lift(o, .04 * P.wear);
  });

/* ---------------- Interior ---------------- */
const CARP = { red: [.5, .1, .1], blue: [.12, .2, .42], beige: [.66, .58, .46], grey: [.4, .4, .42], green: [.16, .32, .2] };
def('carpet', { name: 'Carpet', g: 11, look: { depth: .03, puddle: 0, tile: .8 },
  p: [['pile', 'Pile depth', 0, 1, .01, .6], ['scale', 'Pattern scale', 2, 12, 1, 4], ['wear', 'Traffic wear', 0, 1, .01, .2]],
  sel: [['pattern', 'Pattern', [['plain', 'Plain'], ['stripes', 'Stripes'], ['diamond', 'Diamonds'], ['tile', 'Carpet tiles']]], ['color', 'Colour', [['red', 'Red'], ['blue', 'Blue'], ['beige', 'Beige'], ['grey', 'Grey'], ['green', 'Green']]]] },
  (P, s) => { const c = CARP[P.color], k = P.scale | 0;
    return (u, v, o) => {
      const loop = nz(u, v, 384, s + 1), tuft = nz(u, v, 192, s + 2); let alt = 0;
      if (P.pattern === 'stripes') alt = ((v * k * 2) % 1) < .3 ? 1 : 0;
      else if (P.pattern === 'diamond') { const fx = (u * k) % 1 - .5, fy = (v * k) % 1 - .5, d = Math.abs(fx) + Math.abs(fy); alt = (d < .3 ? 1 : 0) + (Math.abs(d - .42) < .04 ? .6 : 0); }
      else if (P.pattern === 'tile') { const ix = Math.floor(u * k), iy = Math.floor(v * k); alt = (ix + iy) & 1 ? .4 : 0; if (Math.min((u * k) % 1, 1 - (u * k) % 1, (v * k) % 1, 1 - (v * k) % 1) < .012) alt = 1.5; }
      const t = (.75 + .3 * loop + .1 * (fbm(u, v, 6, 3, s + 3) - .5)) * (1 - .35 * Math.min(alt, 1)); col(o, c, t); if (alt > 0 && P.pattern === 'diamond') mixv(o, .8, .7, .4, ss(.5, 1, alt) * .7);
      const wr = P.wear * ss(.4, .7, fbm(u, v, 3, 3, s + 4)); lift(o, .06 * wr);
      o.h = .5 + (.02 + .3 * P.pile) * (.6 * loop + .4 * tuft - .5) * (1 - .6 * wr) - .05 * Math.min(alt, 1) * (P.pattern === 'tile' ? 0 : 1); o.ro = .97;
    }; });

const TZC = [[.85, .84, .8], [.3, .3, .32], [.7, .35, .25], [.55, .6, .5], [.9, .82, .6], [.15, .2, .35]];
def('terrazzo', { name: 'Terrazzo', g: 11, look: { depth: .008, puddle: 0, tile: .8 },
  p: [['chips', 'Chip density', 0, 1, .01, .7], ['size', 'Chip size', .5, 2, .01, 1], ['strips', 'Brass strips per tile', 0, 4, 1, 1]],
  sel: [['base', 'Base', [['white', 'White'], ['grey', 'Grey'], ['pink', 'Pink']]]] },
  (P, s) => { const k = 1 / P.size, Cs = [cells(Math.round(10 * k), s + 1, 1), cells(Math.round(18 * k), s + 2, 1), cells(Math.round(32 * k), s + 3, 1)], b = { white: [.86, .85, .82], grey: [.55, .55, .55], pink: [.84, .72, .68] }[P.base], ns = P.strips | 0;
    return (u, v, o) => {
      col(o, b, .95 + .06 * (fbm(u, v, 12, 3, s) - .5)); o.h = .6 + .004 * nz(u, v, 256, s + 9); o.ro = .12;
      for (let i = 0; i < 3; i++) { vor(Cs[i], u, v); if (hash(VID, 4, s + i) < P.chips * (.5 + .2 * i)) { const m = ss(.04, .1, (V2 - V1) * .5); if (m > 0) { mixc(o, pick(TZC, hash(VID, 5, s + i)), m); o.h -= .003 * m; } } }
      if (ns > 0) { const d = Math.min(((u * ns) % 1), 1 - ((u * ns) % 1), ((v * ns) % 1), 1 - ((v * ns) % 1)) / ns; const st = ss(.003, .0015, d); if (st > 0) { mixv(o, .75, .6, .3, st); o.ro = mix(o.ro, .25, st); o.h += .012 * st; } }
    }; });

const MARB = { white: [[.9, .89, .86], [.45, .45, .48]], black: [[.1, .1, .11], [.85, .82, .75]], green: [[.15, .3, .22], [.8, .85, .8]], rose: [[.85, .7, .66], [.55, .35, .32]] };
def('marble', { name: 'Marble', g: 11, look: { depth: .01, puddle: 0, tile: 1.2 },
  p: [['tiles', 'Tiles per row (1 = slab)', 1, 6, 1, 2], ['veins', 'Veining', 0, 1, .01, .6]],
  sel: [['color', 'Stone', [['white', 'Carrara white'], ['black', 'Nero black'], ['green', 'Verde green'], ['rose', 'Rosa']]]] },
  (P, s) => { const [bc, vc] = MARB[P.color], n = P.tiles | 0;
    return (u, v, o) => {
      const ix = Math.floor(u * n), iy = Math.floor(v * n), off = hash(ix, iy, s) * 3, wu = u + .25 * (fbm(u, v, 3, 5, s + 1) - .5), wv = v + .25 * (fbm(u, v, 3, 5, s + 2) - .5);
      const vn1 = ss(.9, .985, ridged(wu + off, wv, 2, 5, s + 3)), vn2 = .5 * ss(.94, .99, ridged(wu, wv + off, 5, 4, s + 4)), cloud = fbm(u, v, 4, 5, s + 5);
      col(o, bc, .92 + .12 * (cloud - .5)); mixc(o, vc, Math.min(1, (vn1 + vn2) * P.veins)); o.h = .6 + .003 * (cloud - .5) - .004 * vn1 * P.veins; o.ro = .08;
      if (n > 1) { const d = Math.min((u * n) % 1, 1 - (u * n) % 1, (v * n) % 1, 1 - (v * n) % 1) / n, gr = ss(.0025, .001, d); o.h -= .2 * gr; mixv(o, .7, .69, .66, gr); o.ro = mix(o.ro, .9, gr); }
    }; });

const MOS = { pool: [[.1, .45, .65], [.15, .55, .72], [.08, .38, .58], [.3, .65, .8]], warm: [[.75, .45, .2], [.65, .3, .15], [.85, .65, .35], [.55, .4, .3]], mixed: [[.8, .2, .2], [.2, .45, .7], [.9, .75, .2], [.25, .6, .3], [.9, .9, .88]], gold: [[.85, .65, .25], [.7, .55, .2], [.95, .8, .4], [.4, .3, .15]] };
def('mosaic', { name: 'Mosaic tiles', g: 11, look: { depth: .02, puddle: 0, tile: .8 },
  p: [['tiles', 'Tesserae per row', 16, 64, 1, 32], ['grout', 'Grout', .04, .25, .01, .1], ['wave', 'Wave pattern', 0, 1, .01, .5]],
  sel: [['palette', 'Palette', [['pool', 'Pool blue'], ['warm', 'Warm earth'], ['mixed', 'Mixed'], ['gold', 'Gold glass']]]] },
  (P, s) => { const n = P.tiles | 0, pal = MOS[P.palette];
    return (u, v, o) => {
      const ix = Math.floor(u * n), iy = Math.floor(v * n), fx = u * n - ix, fy = v * n - iy, hr = hash(ix, iy, s), e = Math.min(fx, 1 - fx, fy, 1 - fy) - P.grout * .5;
      if (e < 0) { grey(o, .78 + .05 * nz(u, v, 256, s + 2)); o.h = .3; o.ro = .9; return; }
      const wv = .5 + .5 * Math.sin(2 * Math.PI * ((ix + .5) / n * 2 + (iy + .5) / n + .2 * Math.sin(2 * Math.PI * (iy + .5) / n * 2))), idx = mix(hr, wv, P.wave);
      col(o, pick(pal, idx), .85 + .25 * hash(ix, iy, s + 1)); o.h = .55 + .1 * Math.sqrt(ss(0, .12, e)) + .02 * (hr - .5); o.ro = P.palette === 'gold' ? .1 : .2;
    }; });

const FB = { oak: [.62, .45, .28], walnut: [.36, .24, .16], pine: [.72, .56, .36], grey: [.55, .52, .48] };
def('floorboards', { name: 'Floorboards', g: 11, look: { depth: .015, puddle: 0, tile: 1.4 },
  p: [['boards', 'Boards per tile', 4, 16, 1, 8], ['gloss', 'Varnish', 0, 1, .01, .5], ['wear', 'Wear', 0, 1, .01, .25]],
  sel: [['wood', 'Wood', [['oak', 'Oak'], ['walnut', 'Walnut'], ['pine', 'Pine'], ['grey', 'Grey wash']]]] },
  (P, s) => { const nb = P.boards | 0, wc = FB[P.wood];
    return (u, v, o) => {
      const py = v * nb, b = Math.floor(py), fy = py - b, bw = ((b % nb) + nb) % nb, sx = u * 2 + hash(bw, 1, s), sg = Math.floor(sx), fx = sx - sg, sid = bw * 3 + (((sg % 2) + 2) % 2), hr = hash(sid, 2, s);
      if (Math.min(fy, 1 - fy) / nb < .0025 || Math.min(fx, 1 - fx) / 2 < .0015) { rgb(o, .06, .04, .03); o.h = .4; o.ro = .9; return; }
      const gr = vn(u * 3, v * nb * 30 + hr * 7, 3, nb * 30, s + sid), rg = .5 + .5 * Math.sin((fy * 3 + gr * 1.5 + hr * 20) * 8);
      col(o, wc, .78 + .24 * rg + .14 * (hr - .5) + .08 * (gr - .5)); o.h = .62 + .006 * rg; o.ro = mix(.7, .15, P.gloss);
      for (let k = 0; k < 3; k++) { let dx = u - (k + .5) / 3; dx -= Math.round(dx); for (const q of [.25, .75]) if (Math.hypot(dx, (fy - q) / nb) < .0035) { grey(o, .15); o.ro = .4; } }
      const w = P.wear * ss(.45, .75, fbm(u, v, 4, 3, s + 5)); lift(o, .07 * w); o.ro = mix(o.ro, .75, w);
    }; });

def('rubberfloor', { name: 'Rubber flooring', g: 11, look: { depth: .03, puddle: 0, tile: .6 },
  p: [['studs', 'Studs per row', 4, 16, 1, 8], ['dirt', 'Scuffs', 0, 1, .01, .3]],
  sel: [['style', 'Pattern', [['coin', 'Coin studs'], ['ribbed', 'Ribbed'], ['diamond', 'Diamond']]], ['color', 'Colour', [['black', 'Black'], ['grey', 'Grey'], ['blue', 'Blue']]]] },
  (P, s) => { const k = P.studs | 0, c = { black: [.09, .09, .1], grey: [.32, .33, .35], blue: [.12, .2, .38] }[P.color];
    return (u, v, o) => {
      const fx = (u * k) % 1 - .5, fy = (v * k) % 1 - .5; let m = 0;
      if (P.style === 'coin') m = ss(.3, .27, Math.hypot(fx, fy)); else if (P.style === 'ribbed') m = ss(.22, .18, Math.abs(fy)); else m = ss(.3, .26, Math.abs(fx) + Math.abs(fy));
      col(o, c, .9 + .15 * nz(u, v, 256, s + 2) + .08 * m); o.h = .45 + .25 * m; o.ro = .7 - .15 * m;
      const sc = P.dirt * ss(.92, .98, ridged(u, v, 4, 3, s + 5)); mixv(o, .45, .45, .45, sc * .5);
    }; });

/* ---------------- Fabric and leather ---------------- */
const FAB = { jute: [.62, .5, .32], denim: [.18, .27, .45], canvas: [.75, .7, .6], wool: [.45, .2, .18] };
def('burlap', { name: 'Woven fabric', g: 12, look: { depth: .03, puddle: 0, tile: .4 },
  p: [['threads', 'Threads per tile', 8, 48, 1, 20], ['fuzz', 'Fibre fuzz', 0, 1, .01, .5], ['gaps', 'Open weave', 0, 1, .01, .4]],
  sel: [['weave', 'Weave', [['plain', 'Plain'], ['twill', 'Twill']]], ['cloth', 'Cloth', [['jute', 'Burlap'], ['denim', 'Denim'], ['canvas', 'Canvas'], ['wool', 'Wool']]]] },
  (P, s) => { const k = P.threads | 0, c = FAB[P.cloth];
    return (u, v, o) => {
      const X = u * k, Y = v * k, ix = Math.floor(X), iy = Math.floor(Y), fx = X - ix, fy = Y - iy, warpTop = P.weave === 'plain' ? ((ix + iy) & 1) === 0 : (((ix - iy) % 4 + 4) % 4) < 2;
      const gp = .5 - .32 * P.gaps, wx = ss(gp, gp - .1, Math.abs(fx - .5)), wy = ss(gp, gp - .1, Math.abs(fy - .5));
      const pw = Math.sin(Math.PI * fx), pf = Math.sin(Math.PI * fy), fz = P.fuzz * (nz(u, v, 384, s + 2) - .5);
      let h, t;
      if (warpTop) { h = wx > .05 ? .45 + .35 * pw * wx * (.75 + .25 * pf) : wy > .05 ? .3 + .25 * pf * wy : 0; t = wx > .05 ? 1 : .8; }
      else { h = wy > .05 ? .45 + .35 * pf * wy * (.75 + .25 * pw) : wx > .05 ? .3 + .25 * pw * wx : 0; t = wy > .05 ? .92 : .8; }
      if (h === 0) { col(o, c, .25); o.h = .02; o.ro = .95; return; }
      const strand = .5 + .5 * Math.sin((warpTop ? fy : fx) * 18 + (warpTop ? fx : fy) * 4);
      col(o, c, t * (.75 + .25 * strand + .3 * fz) * (.85 + .15 * h)); o.h = h + .04 * fz; o.ro = .95;
    }; });

const LTH = { brown: [.36, .2, .11], black: [.07, .065, .06], tan: [.62, .42, .25], red: [.42, .08, .07] };
def('leather', { name: 'Leather', g: 12, look: { depth: .02, puddle: 0, tile: .5 },
  p: [['grain', 'Grain size', 20, 90, 1, 50], ['wear', 'Wear', 0, 1, .01, .3]],
  sel: [['color', 'Colour', [['brown', 'Brown'], ['black', 'Black'], ['tan', 'Tan'], ['red', 'Oxblood']]], ['stitch', 'Stitched seam', [['yes', 'Yes'], ['no', 'No']]]] },
  (P, s) => { const C = cells(P.grain | 0, s, .9), c = LTH[P.color];
    return (u, v, o) => {
      vor(C, u, v); const e = (V2 - V1) * .5, dome = Math.sqrt(ss(0, .3, e)), crease = ss(.04, .01, e), big = fbm(u, v, 4, 4, s + 2);
      const wr = P.wear * dome * ss(.4, .7, big); col(o, c, (.8 + .25 * dome) * (1 - .3 * crease)); mixv(o, c[0] * 1.8 + .1, c[1] * 1.8 + .08, c[2] * 1.8 + .05, wr * .6);
      o.h = .5 + .12 * dome - .06 * crease + .05 * (big - .5); o.ro = .55 - .2 * dome * (1 - P.wear);
      if (P.stitch === 'yes') { const d = Math.abs(u - .1); if (d < .008) { o.h -= .03; shade(o, .7); const sf = (v * 40) % 1; if (sf > .15 && sf < .75 && d < .004) { rgb(o, .85, .78, .6); o.h = .6; o.ro = .7; } } }
    }; });

const QLT = { velvet: [.35, .06, .12], leather: [.3, .17, .1], cream: [.85, .8, .7], navy: [.08, .12, .28] };
def('quilted', { name: 'Quilted upholstery', g: 12, look: { depth: .07, puddle: 0, tile: .8 },
  p: [['size', 'Diamonds per tile', 2, 10, 1, 4], ['puff', 'Puffiness', 0, 1, .01, .7]],
  sel: [['fabric', 'Fabric', [['velvet', 'Velvet'], ['leather', 'Leather'], ['cream', 'Cream'], ['navy', 'Navy']]], ['buttons', 'Buttons', [['yes', 'Yes'], ['no', 'No']]]] },
  (P, s) => { const k = P.size | 0, c = QLT[P.fabric];
    return (u, v, o) => {
      const X = (u + v) * k, Y = (u - v) * k, fx = X - Math.floor(X), fy = Y - Math.floor(Y), qx = 2 * fx - 1, qy = 2 * fy - 1, pil = (1 - qx * qx) * (1 - qy * qy);
      const fold = ss(.15, 0, Math.min(fx, 1 - fx, fy, 1 - fy)), sheen = P.fabric === 'velvet' ? .7 + .5 * nz(u, v, 256, s + 2) : P.fabric === 'leather' ? .85 + .2 * nz(u, v, 192, s + 3) : .9 + .1 * nz(u, v, 256, s + 2);
      col(o, c, sheen * (.6 + .5 * Math.sqrt(pil))); o.h = .25 + .6 * P.puff * Math.sqrt(pil) - .05 * fold; o.ro = P.fabric === 'leather' ? .45 : .9;
      if (P.buttons === 'yes') { const d = Math.hypot(Math.min(fx, 1 - fx), Math.min(fy, 1 - fy)) / k; if (d < .012) { const b = Math.sqrt(1 - (d / .012) ** 2); col(o, c, .7 + .3 * b); o.h = .2 + .12 * b; o.ro = .4; } }
    }; });

/* ---------------- Rock and lava ---------------- */
def('lava', { name: 'Lava flow', g: 13, look: { depth: .06, puddle: 0, tile: 1.6 },
  p: [['plates', 'Crust plates', 4, 16, 1, 8], ['glow', 'Glowing cracks', 0, 1, .01, .6], ['ropes', 'Ropy folds', 0, 1, .01, .5]], sel: [['style', 'Style', [['flow', 'Flowing streaks'], ['plates', 'Cooling plates']]]] },
  (P, s) => { const C = cells(P.plates | 0, s, .9);
    return (u, v, o) => {
      if (P.style === 'flow') {
        const w1 = fbm(u, v, 2, 4, s + 11), w2 = fbm(u, v, 2, 4, s + 12), wu = u + .35 * (w1 - .5), wv = v + .35 * (w2 - .5), st = fbm(wu, wv, 3, 5, s + 13), sk = vn(wu * 4 + 2 * st, wv * 40 + 6 * st, 4, 40, s + 14);
        const hot = ss(.62 - .3 * P.glow, .8 - .2 * P.glow, sk * .6 + st * .7) * P.glow, t = .09 + .07 * fbm(u, v, 32, 3, s + 3);
        rgb(o, t * 1.1, t, t * 1.05); const k = ss(.3, 1, hot); mixv(o, mix(.85, 1, k), mix(.22, .7, k), mix(.03, .18, k), hot);
        o.h = .55 + .25 * (sk - .5) * (1 - hot) + .1 * P.ropes * (st - .5) - .25 * hot; o.ro = mix(.75, .3, hot); return;
      }
      vor(C, u, v); const n = C.n, e = (V2 - V1) * .5 + (fbm(u, v, 20, 3, s + 1) - .5) * .06, r = Math.hypot(u * n - VCX, v * n - VCY), rope = .5 + .5 * Math.sin(r * 40 + fbm(u, v, 8, 3, s + 2) * 6);
      const crust = ss(.02, .08, e), t = .1 + .08 * fbm(u, v, 32, 3, s + 3); rgb(o, t * 1.1, t, t * .95); o.h = .3 + .45 * crust + .05 * P.ropes * rope * crust; o.ro = .75;
      const gl = P.glow * (1 - crust); if (gl > 0) { const k = ss(0, .6, 1 - e / .08); mixv(o, mix(.9, 1, k), mix(.25, .75, k), mix(.02, .2, k), gl); o.ro = mix(o.ro, .3, gl); }
      lift(o, .04 * ss(.6, .8, nz(u, v, 128, s + 4)) * crust);
    }; });

def('rockface', { name: 'Granite rock face', g: 13, look: { depth: .1, puddle: 0, tile: 2.5 },
  p: [['fractures', 'Fractures', 0, 1, .01, .5], ['lichen', 'Lichen', 0, 1, .01, .3]], sel: [['rock', 'Rock', [['granite', 'Granite'], ['sandstone', 'Sandstone'], ['basalt', 'Basalt'], ['limestone', 'Limestone']]]] },
  (P, s) => { const C1 = cells(4, s + 1, .9), C2 = cells(9, s + 2, .9), pal = ROCK[P.rock];
    return (u, v, o) => {
      vor(C1, u, v); const id1 = VID, f1 = ss(.02, .1, (V2 - V1) * .5), pl1 = (u * 4 - VCX) * (hash(id1, 2, s) - .5) + (v * 4 - VCY) * (hash(id1, 3, s) - .5);
      vor(C2, u, v); const f2 = ss(.01, .06, (V2 - V1) * .5), pl2 = (u * 9 - VCX) * (hash(VID, 2, s) - .5) + (v * 9 - VCY) * (hash(VID, 3, s) - .5);
      const er = fbm(u, v, 16, 5, s + 4), fr = mix(1, f1 * (.6 + .4 * f2), P.fractures);
      o.h = .45 + .25 * pl1 + .1 * pl2 + .12 * (er - .5) - .3 * (1 - fr); col(o, pick(pal, hash(id1, 4, s)), (.75 + .4 * er) * (.6 + .4 * fr)); o.ro = .9;
      const sp = nz(u, v, 256, s + 5); if (P.rock === 'granite') lift(o, sp > .85 ? .12 : sp < .15 ? -.1 : 0);
      const lc = P.lichen * ss(.6, .72, fbm(u, v, 8, 4, s + 6)) * fr; mixv(o, .7, .72, .45, lc * .8); mixv(o, .8, .55, .15, lc * ss(.7, .8, nz(u, v, 64, s + 7)));
    }; });

def('scoria', { name: 'Volcanic scoria', g: 13, look: { depth: .06, puddle: 0, tile: .8 },
  p: [['pores', 'Porosity', 0, 1, .01, .6], ['size', 'Pore size', 10, 50, 1, 24]], sel: [['color', 'Colour', [['red', 'Red'], ['black', 'Black']]]] },
  (P, s) => { const C = cells(P.size | 0, s, 1), C2 = cells((P.size | 0) * 2, s + 1, 1), c = P.color === 'red' ? [.42, .16, .1] : [.12, .11, .11];
    return (u, v, o) => {
      const b = fbm(u, v, 4, 5, s + 2); col(o, c, .8 + .4 * b); o.h = .5 + .25 * (b - .5); o.ro = .95;
      vor(C, u, v); if (hash(VID, 1, s) < P.pores) { const p = ss(.35, .15, V1); o.h -= .3 * p; shade(o, 1 - .7 * p); }
      vor(C2, u, v); if (hash(VID, 1, s + 1) < P.pores) { const p = ss(.3, .12, V1); o.h -= .15 * p; shade(o, 1 - .5 * p); }
    }; });

const CRY = { amethyst: [.45, .25, .6], quartz: [.85, .85, .88], emerald: [.1, .55, .3], citrine: [.85, .6, .2] };
def('crystals', { name: 'Crystal cluster', g: 13, look: { depth: .1, puddle: 0, tile: .8 },
  p: [['size', 'Crystals across', 4, 20, 1, 9], ['height', 'Point height', 0, 1, .01, .8]], sel: [['gem', 'Crystal', [['amethyst', 'Amethyst'], ['quartz', 'Quartz'], ['emerald', 'Emerald'], ['citrine', 'Citrine']]]] },
  (P, s) => { const C = cells(P.size | 0, s, .8), c = CRY[P.gem];
    return (u, v, o) => {
      vor(C, u, v); const n = C.n, dx = u * n - VCX, dy = v * n - VCY, a0 = hash(VID, 2, s) * 1.047; let hd = 0;
      for (let k = 0; k < 6; k++) { const a = a0 + k * 1.0472; hd = Math.max(hd, dx * Math.cos(a) + dy * Math.sin(a)); }
      const R = .45 + .2 * hash(VID, 3, s), pt = Math.max(0, 1 - hd / R), facet = .5 + .5 * Math.cos(6 * Math.atan2(dy, dx) - 6 * a0);
      o.h = .15 + .8 * P.height * pt * (.7 + .3 * hash(VID, 4, s)); col(o, c, (.5 + .6 * pt) * (.85 + .15 * facet)); o.ro = .08;
      if (pt <= 0.02) { const g = .3 + .2 * fbm(u, v, 32, 3, s + 5); rgb(o, g, g * .95, g * .9); o.ro = .9; }
    }; });

def('seafloor', { name: 'Sea floor', g: 13, look: { depth: .06, puddle: 0, tile: 1.6 },
  p: [['coral', 'Coral', 0, 1, .01, .5], ['rocks', 'Rocks', 0, 1, .01, .4], ['algae', 'Algae', 0, 1, .01, .5]] },
  (P, s) => { const R = cells(6, s + 3, .9), Sh = cells(30, s + 4, .9);
    return (u, v, o) => {
      sandBase(o, u, v, s, SANDT.white); const rp = (v * 20 + 2 * fbm(u, v, 3, 3, s + 1)) % 1; o.h += .04 * rp;
      scatter(Sh, u, v, s + 5, o, .25, .15, .03);
      const st = rocks(R, u, v, s, o, P.rocks * .7, .5); if (st > 0) mixv(o, .25, .4, .18, P.algae * ss(.4, .6, fbm(u, v, 12, 3, s + 6)));
      const co = P.coral * ss(.9, .97, ridged(u, v, 6, 4, s + 7)) * ss(.5, .62, fbm(u, v, 3, 4, s + 8)); if (co > 0) { const hue = hash(Math.floor(fbm(u, v, 3, 2, s + 9) * 7), 1, s); mixv(o, mix(.9, .95, hue), mix(.4, .6, hue), mix(.45, .25, hue), co); o.h = Math.max(o.h, .6 + .3 * co); o.ro = .8; }
      mixv(o, .3, .55, .6, .15);
    }; });

/* ---------------- Organic and fantasy ---------------- */
const SCL = { green: [.2, .45, .2], red: [.6, .12, .08], gold: [.75, .55, .15], black: [.08, .09, .1] };
def('scales', { name: 'Dragon scales', g: 14, look: { depth: .06, puddle: 0, tile: .8 },
  p: [['rows', 'Rows per tile', 4, 16, 1, 8], ['shine', 'Shine', 0, 1, .01, .6]], sel: [['color', 'Colour', [['green', 'Green'], ['red', 'Red'], ['gold', 'Gold'], ['black', 'Black']]]] },
  (P, s) => { const R = P.rows | 0, C = R, c = SCL[P.color];
    return (u, v, o) => {
      const py = v * R, row = Math.floor(py), fy0 = py - row, px = u * C - (row & 1) * .5, ci = Math.floor(px), fx = px - ci, q = 2 * fx - 1, edge = .55 + .45 * Math.sqrt(Math.max(0, 1 - q * q));
      let f = fy0, x = fx, cc = ci, r = row; if (fy0 > edge) { r = row + 1; const p2 = u * C - (r & 1) * .5; cc = Math.floor(p2); x = p2 - cc; f = (fy0 - edge) * .4; }
      const hr = hash(((cc % C) + C) % C, ((r % R) + R) % R, s), ridge = ss(.12, 0, Math.abs(x - .5)) * f;
      o.h = .25 + .55 * f + .08 * ridge; col(o, c, (.55 + .6 * f) * (.85 + .3 * hr)); lift(o, .12 * ridge * P.shine); o.ro = mix(.6, .15, P.shine);
      o.r *= .9 + .2 * hash(cc, r, s + 1); o.b *= .9 + .2 * hash(cc, r, s + 2);
    }; });

def('bark', { name: 'Tree bark', g: 14, look: { depth: .1, puddle: 0, tile: 1 },
  p: [['furrows', 'Furrows across', 3, 14, 1, 7], ['depth', 'Furrow depth', 0, 1, .01, .7], ['lichen', 'Lichen and moss', 0, 1, .01, .12]], sel: [['tree', 'Tree', [['oak', 'Oak'], ['pine', 'Pine'], ['birch', 'Birch']]]] },
  (P, s) => { const k = P.furrows | 0, C = cells(k, s + 3, .9);
    return (u, v, o) => {
      if (P.tree === 'birch') {
        const b = fbm(u, v, 4, 4, s); grey(o, .82 + .08 * b); o.b *= .97; o.h = .6 + .05 * (b - .5); o.ro = .6;
        const len = ss(.88, .95, vn(u * 6, v * 90, 6, 90, s + 2)); shade(o, 1 - .7 * len); o.h -= .04 * len;
        const pat = ss(.62, .7, fbm(u, v, 3, 5, s + 3)); mixv(o, .1, .1, .1, pat * .9); o.h -= .03 * pat;
      } else {
        const wu = u + .04 * (fbm(u, v, 2, 3, s + 1) - .5), n = vn(wu * k, v * 3, k, 3, s + 2), rd = 1 - Math.abs(2 * n - 1);
        let h = .25 + .6 * Math.pow(rd, .6) * P.depth + .25 * (1 - P.depth);
        if (P.tree === 'pine') { vor(C, u, v, 1, 3.5); h = mix(h, .4 + .5 * ss(.02, .1, (V2 - V1) * .5), .7); }
        else h -= .25 * ss(.94, .99, ridged(u, v * 4 % 1, 6, 2, s + 5)) * rd;
        const t = .8 + .25 * fbm(u, v, 24, 3, s + 4); if (P.tree === 'pine') rgb(o, .45 * t, .26 * t, .16 * t); else rgb(o, .32 * t, .26 * t, .2 * t);
        shade(o, .3 + .85 * h); o.h = h; o.ro = .92;
      }
      const lc = P.lichen * ss(.55, .7, fbm(u, v, 6, 4, s + 9)); mixv(o, .55, .62, .35, lc); o.h += .02 * lc;
    }; });

def('honeycomb', { name: 'Honeycomb', g: 14, look: { depth: .08, puddle: 0, tile: .8 },
  p: [['capped', 'Capped cells', 0, 1, .01, .5], ['wall', 'Wall thickness', .04, .2, .01, .08]], sel: [['size', 'Cell size', [['large', 'Large'], ['medium', 'Medium'], ['small', 'Small']]]] },
  (P, s) => { const CR = HEXCR[P.size], C = CR[0], R = CR[1], TX = C * 1.7320508, TY = R * 1.5;
    return (u, v, o) => {
      hexAt(u * TX, v * TY); const hr = hash(((HI % C) + C) % C, ((HJ % R) + R) % R, s), cap = hr < P.capped, e = HED - P.wall;
      if (e < 0) { rgb(o, .88, .72, .35); o.h = .85 + .05 * ss(-P.wall, 0, e); o.ro = .4; return; }
      if (cap) { const d = Math.sqrt(ss(0, .3, e)); rgb(o, .9, .78, .45); shade(o, .85 + .2 * d); o.h = .72 + .06 * d + .01 * nz(u, v, 192, s + 2); o.ro = .55; }
      else { const d = ss(0, .25, e); rgb(o, .75, .38, .05); shade(o, .55 + .35 * (1 - d)); o.h = .3 - .1 * d; o.ro = .05; }
    }; });

def('organic', { name: 'Alien flesh', g: 14, look: { depth: .07, puddle: 0, tile: 1 },
  p: [['veins', 'Veins', 0, 1, .01, .6], ['pores', 'Pores', 0, 1, .01, .4]], sel: [['tone', 'Tone', [['flesh', 'Flesh'], ['toxic', 'Toxic green'], ['void', 'Void purple']]]] },
  (P, s) => { const C = cells(40, s + 4, 1), base = { flesh: [.62, .28, .26], toxic: [.35, .5, .15], void: [.3, .12, .38] }[P.tone], vc = { flesh: [.45, .05, .08], toxic: [.8, .9, .2], void: [.75, .3, .95] }[P.tone];
    return (u, v, o) => {
      const b = fbm(u, v, 5, 5, s), bulge = ss(.35, .75, b); col(o, base, .7 + .5 * bulge); o.h = .3 + .45 * bulge; o.ro = .25;
      const wu = u + .08 * (fbm(u, v, 3, 3, s + 1) - .5), wv = v + .08 * (fbm(u, v, 3, 3, s + 2) - .5), vn1 = ss(.92, .985, ridged(wu, wv, 4, 4, s + 3)) * P.veins;
      if (vn1 > 0) { mixc(o, vc, vn1 * .85); o.h += .06 * vn1; }
      vor(C, u, v); if (hash(VID, 1, s) < P.pores * .6) { const p = ss(.2, .08, V1); o.h -= .08 * p; shade(o, 1 - .6 * p); }
    }; });


/* =====================================================================
   Batch 7: gaps found while reviewing the reference library
   ===================================================================== */
const PAINTC = { blue: [.24, .36, .5], green: [.28, .44, .34], white: [.84, .84, .8], red: [.62, .14, .12], yellow: [.85, .65, .15] };
def('chippedpaint', { name: 'Chipped paint', g: 2, look: { depth: .02, puddle: 0, tile: 1 },
  p: [['chip', 'Paint loss', 0, 1, .01, .4], ['flakes', 'Flake scale', 2, 16, 1, 8], ['grime', 'Grime', 0, 1, .01, .3]],
  sel: [['base', 'Under the paint', [['wood', 'Wood boards'], ['plaster', 'Plaster'], ['metal', 'Rusty metal'], ['brick', 'Brick']]], ['color', 'Paint', [['blue', 'Blue'], ['green', 'Green'], ['white', 'White'], ['red', 'Red'], ['yellow', 'Yellow']]]] },
  (P, s) => {
    const k = P.flakes | 0, pc = PAINTC[P.color], br = P.base === 'brick' ? REG.brickwall({ bricks: 4, joint: .09, wear: .3, soot: 0, salt: 0, bond: 'running', color: 'red' }, s) : null, C = cells(k * 6, s + 9, .9);
    return (u, v, o) => {
      if (P.base === 'wood') { const b = u * 6, fx = b - Math.floor(b), gr = vn(u * 6 * 14, v * 3, 84, 3, s + Math.floor(b)), t = .55 + .3 * gr; rgb(o, .5 * t, .43 * t, .34 * t); o.h = .5 + .02 * (gr - .5); if (Math.min(fx, 1 - fx) < .02) { o.h = .3; shade(o, .4); } }
      else if (P.base === 'plaster') { earth(o, u, v, s, SOILC.grey, .6); o.h = .5 + .03 * (fbm(u, v, 16, 3, s + 2) - .5); }
      else if (P.base === 'metal') { const rn = .6 + .8 * fbm(u, v, 32, 4, s + 2); rgb(o, .4 * rn, .2 * rn, .1 * rn); o.h = .5 + .02 * (rn - 1); }
      else br(u, v, o);
      o.ro = .9; const bh = o.h;
      const n = fbm(u, v, k, 5, s + 7) + .15 * (nz(u, v, 64, s + 8) - .5), th = .66 - .35 * P.chip, lost = ss(th - .015, th + .015, n);
      if (lost < 1) {
        const brush = vn(u * 3, v * 90, 3, 90, s + 4), edge = ss(th - .05, th - .01, n), fade = .9 + .12 * fbm(u, v, 6, 3, s + 5);
        vor(C, u, v); const crk = ss(.03, .008, V2 - V1) * .5;
        const pr = pc[0] * fade * (1 + .05 * (brush - .5)), pg = pc[1] * fade * (1 + .05 * (brush - .5)), pb = pc[2] * fade * (1 + .05 * (brush - .5));
        rgb(o, mix(pr, o.r, lost), mix(pg, o.g, lost), mix(pb, o.b, lost)); shade(o, 1 - .35 * crk * (1 - lost));
        o.h = mix(Math.max(bh, .55) + .02 + .006 * brush + .02 * edge - .01 * crk, bh, lost); o.ro = mix(.45, .9, lost); lift(o, .05 * edge * (1 - lost));
      }
      shade(o, 1 - .4 * P.grime * ss(.5, .8, vn(u * 8, v * 2, 8, 2, s + 11)) * (.4 + .6 * v));
    };
  });

def('fancobble', { name: 'Fan cobblestones', g: 1, look: { depth: .05, puddle: .15, tile: 1.8 },
  p: [['fans', 'Fans across', 2, 6, 1, 3], ['rings', 'Rings per fan', 4, 12, 1, 7], ['gap', 'Joint width', .02, .2, .01, .08], ['moss', 'Moss', 0, 1, .01, .2]] },
  (P, s) => {
    const K = P.fans | 0, RN = P.rings | 0, rho = 1.25;
    return (u, v, o) => {
      const X = u * K, Y = v * K, j0 = Math.floor(Y); let bj = -99, bi = 0, br = 9, ba = 0;
      for (let j = j0; j <= j0 + 1; j++) { const off = (j & 1) * .5, cy = j + 1, i0 = Math.floor(X - off); for (let i = i0 - 1; i <= i0 + 1; i++) { const dx = X - (i + .5 + off), dy = cy - Y, r = Math.hypot(dx, dy); if (dy >= 0 && r < rho && (j > bj || (j === bj && r < br))) { bj = j; bi = i; br = r; ba = Math.atan2(dy, dx); } } }
      const rr = br / rho * RN, ring = Math.floor(rr), fr = rr - ring, rad = Math.max(.5, ring + .5) / RN * rho, nseg = Math.max(1, Math.round(Math.PI * rad * RN / rho * 1.1)), fa = ba / Math.PI * nseg, seg = Math.floor(fa), fs = fa - seg;
      const e = Math.min(Math.min(fr, 1 - fr) / RN * rho, Math.min(fs, 1 - fs) * Math.PI * rad / nseg) * K, id = (((bi % K) + K) % K) * 977 + (((bj % K) + K) % K) * 131 + ring * 17 + seg, hr = hash(id, 1, s), g = P.gap * .1;
      const sf = fbm(u, v, 24, 4, s + 5), m = ss(g, g + .02, e / K * 2 + (sf - .5) * .01);
      const pc = pick(STONE, hr), tn = .75 + .45 * fbm(u, v, 32, 3, s + id % 11);
      rgb(o, mix(.42, pc[0] * tn, m), mix(.38, pc[1] * tn, m), mix(.32, pc[2] * tn, m)); mixc(o, MOSS, P.moss * (1 - m) * ss(.4, .6, fbm(u, v, 8, 4, s + 50)));
      o.h = mix(.15, .55 + .3 * Math.sqrt(ss(g, g + .08, e / K * 2)) + .06 * (hr - .5), m); o.ro = mix(.95, .7, m);
    };
  });

def('interlock', { name: 'Interlocking pavers', g: 1, look: { depth: .04, puddle: .1, tile: 1.3 },
  p: [['units', 'Pavers per row', 2, 8, 1, 4], ['joint', 'Joint width', .02, .15, .005, .05], ['wear', 'Wear', 0, 1, .01, .3]],
  sel: [['color', 'Colour', [['grey', 'Grey'], ['red', 'Red'], ['mixed', 'Mixed'], ['charcoal', 'Charcoal']]]] },
  (P, s) => {
    const K = P.units | 0, R = K * 2, pal = { grey: [[.55, .54, .52], [.5, .49, .47], [.6, .58, .55]], red: [[.55, .3, .22], [.5, .27, .2], [.6, .35, .26]], mixed: [[.55, .3, .22], [.5, .49, .47], [.4, .38, .36], [.6, .5, .4]], charcoal: [[.25, .25, .26], [.3, .3, .3], [.22, .22, .23]] }[P.color];
    const tri = x => { const f = x - Math.floor(x); return Math.abs(f - .5) * 2 - .5; };
    return (u, v, o) => {
      const px = u * K, pyr = v * R + .22 * tri(px * 4), row = Math.floor(pyr), fy = pyr - row, off = (row & 1) * .5, pxx = px - off + .1 * tri(v * R * 2), bx = Math.floor(pxx), fx = pxx - bx;
      const e = Math.min(fx * 2, (1 - fx) * 2, fy, 1 - fy) - P.joint, hr = hash(((bx % K) + K) % K, ((row % R) + R) % R, s), sf = fbm(u, v, 48, 3, s + 3);
      if (e < 0) { grey(o, .45 + .1 * sf); o.h = .15; o.ro = .95; mixc(o, GRASS, .3 * ss(.5, .65, fbm(u, v, 6, 3, s + 7))); return; }
      const b = Math.pow(ss(0, .12, e), .6); col(o, pick(pal, hr), (.85 + .25 * fbm(u, v, 24, 3, s + Math.floor(hr * 50))) * (1 - .15 * (1 - b)) * (1 - .12 * P.wear * ss(.4, .7, fbm(u, v, 4, 3, s + 5))));
      o.h = .4 + .45 * b + .04 * (hr - .5) + .03 * (sf - .5); o.ro = .85;
    };
  });

def('thatch', { name: 'Thatched roof', g: 2, look: { depth: .08, puddle: 0, tile: 1.6 },
  p: [['rows', 'Courses per tile', 3, 10, 1, 5], ['age', 'Age', 0, 1, .01, .4], ['moss', 'Moss', 0, 1, .01, .3]] },
  (P, s) => {
    const R = P.rows | 0;
    return (u, v, o) => {
      const py = v * R + .25 * (fbm(u, v, 3, 3, s) - .5), row = Math.floor(py), fy = py - row, st = vn(u * 260, v * R * 4, 260, R * 4, s + (row & 7)), st2 = vn(u * 520, v * R * 8, 520, R * 8, s + 3), endc = .9 + .08 * (nz(u, v, 128, s + 4) - .5);
      let h = .25 + .5 * fy + .14 * (st - .5) + .05 * (st2 - .5); if (fy > endc) h -= .2;
      const t = .75 + .5 * st, aged = P.age; rgb(o, mix(.74, .42, aged) * t, mix(.6, .38, aged) * t, mix(.36, .31, aged) * t); shade(o, (.6 + .5 * fy) * (st < .3 ? .7 : 1));
      const ms = P.moss * ss(.5, .65, fbm(u, v, 6, 4, s + 7)) * (1 - fy * .6); mixv(o, .3, .36, .15, ms); h += .03 * ms; o.h = h; o.ro = .95;
    };
  });

const SIDC = { raw: [.55, .42, .3], white: [.85, .84, .8], red: [.52, .13, .1], grey: [.45, .44, .42], blue: [.32, .45, .58] };
def('siding', { name: 'Wood siding', g: 2, look: { depth: .022, puddle: 0, tile: 1.6 },
  p: [['boards', 'Boards per tile', 4, 16, 1, 8], ['weather', 'Weathering', 0, 1, .01, .4], ['peel', 'Peeling paint', 0, 1, .01, .2]],
  sel: [['style', 'Style', [['clap', 'Clapboard'], ['shake', 'Cedar shakes'], ['batten', 'Board and batten']]], ['color', 'Finish', [['raw', 'Raw wood'], ['white', 'White paint'], ['red', 'Barn red'], ['grey', 'Grey stain'], ['blue', 'Blue']]]] },
  (P, s) => {
    const n = P.boards | 0, fc = SIDC[P.color], painted = P.color !== 'raw';
    return (u, v, o) => {
      let h, gr, along;
      if (P.style === 'batten') { const bx = u * n, b = Math.floor(bx), fx = bx - b; gr = vn(u * n * 3, v * 2 * 1, n * 3, 2, s + b); h = .5 + .02 * (gr - .5); if (Math.abs(fx - .5) > .42) h = .75 + .03 * Math.cos((fx - .5) * 20); along = v; }
      else if (P.style === 'shake') { const py = v * n, r = Math.floor(py), fy = py - r, px = u * n * .8 + hash(r, 1, s), c = Math.floor(px + .3 * hash(Math.floor(px), r, s)), fx = px - Math.floor(px); gr = vn(u * 120, v * n * 2, 120, n * 2, s + r); h = .3 + .45 * fy + .06 * (hash(c, r, s + 2) - .5) + .04 * (gr - .5); if (Math.min(fx, 1 - fx) < .03) h -= .12; along = v; }
      else { const py = v * n, r = Math.floor(py), fy = py - r; gr = vn(u * 3, v * n * 24, 3, n * 24, s + r); h = .35 + .4 * fy + .01 * (gr - .5); along = u; }
      const t = .82 + .25 * gr; col(o, painted ? fc : SIDC.raw, t * (painted ? .97 : 1)); o.ro = painted ? .55 : .85;
      const wt = P.weather * ss(.35, .7, fbm(u, v, 5, 4, s + 5)); mixv(o, .45, .44, .42, wt * (painted ? .35 : .7)); o.ro = mix(o.ro, .9, wt);
      if (painted && P.peel > 0) { const pl = ss(.66 - .3 * P.peel, .68 - .3 * P.peel, fbm(u, v, 10, 5, s + 9)); mixv(o, .5 * (.8 + .3 * gr), .42 * (.8 + .3 * gr), .33 * (.8 + .3 * gr), pl); h -= .01 * pl; o.ro = mix(o.ro, .9, pl); }
      shade(o, .72 + .36 * cl(h * 1.4 - .1, 0, 1)); o.h = h;
    };
  });

def('facade', { name: 'Building facade', g: 2, look: { depth: .04, puddle: 0, tile: 3 },
  p: [['floors', 'Floors per tile', 2, 8, 1, 4], ['windows', 'Windows per floor', 2, 8, 1, 4], ['size', 'Window size', .3, .8, .01, .55], ['lit', 'Lit windows', 0, 1, .01, .25]],
  sel: [['wall', 'Wall', [['concrete', 'Concrete'], ['brick', 'Brick'], ['stucco', 'Stucco'], ['glass', 'Glass curtain wall']]], ['frame', 'Frames', [['white', 'White'], ['dark', 'Dark'], ['metal', 'Metal']]]] },
  (P, s) => {
    const F = P.floors | 0, Wn = P.windows | 0, br = P.wall === 'brick' ? REG.brickwall({ bricks: Wn * 3, joint: .09, wear: .2, soot: .25, salt: 0, bond: 'running', color: 'red' }, s) : null, fr = { white: [.85, .85, .82], dark: [.12, .12, .13], metal: [.55, .57, .6] }[P.frame], glass = P.wall === 'glass';
    return (u, v, o) => {
      const fx = (u * Wn) % 1, fy = (v * F) % 1, ix = Math.floor(u * Wn), iy = Math.floor(v * F), hr = hash(ix, iy, s);
      if (br) br(u, v, o); else if (P.wall === 'stucco') { earth(o, u, v, s, [[.66, .6, .52], [.75, .7, .62], [.82, .78, .7]], .6); o.h = .6; o.ro = .9; } else { earth(o, u, v, s, SOILC.grey, .5); lift(o, .08); o.h = .6; o.ro = .85; if (Math.abs(fx - .5) > .49 || fy < .01) { o.h = .55; shade(o, .7); } }
      const hw = P.size * .5, wy0 = glass ? .03 : .18, wy1 = glass ? .97 : wy0 + P.size * .9, inX = Math.abs(fx - .5) < (glass ? .48 : hw), inY = fy > wy0 && fy < wy1;
      if (!glass && fy < .035) { shade(o, .85); o.h = .66; }
      if (inX && inY) {
        const ex = Math.min((glass ? .48 : hw) - Math.abs(fx - .5), fy - wy0, wy1 - fy), frame = ex < .03, mull = !glass && Math.abs(fx - .5) < .012;
        if (frame || mull) { col(o, fr, .95); o.h = .52; o.ro = .4; }
        else { const lit = hash(ix, iy, s + 5) < P.lit, g = (fy - wy0) / (wy1 - wy0); if (lit) rgb(o, .9, .72, .42); else rgb(o, .12 + .1 * g + .05 * hr, .16 + .12 * g + .05 * hr, .22 + .14 * g + .05 * hr); o.h = .38; o.ro = lit ? .6 : .05; }
      } else if (!glass && inX && fy >= wy1 && fy < wy1 + .035) { col(o, fr, .8); o.h = .72; o.ro = .7; }
    };
  });

def('mossycliff', { name: 'Mossy cliff', g: 13, look: { depth: .1, puddle: 0, tile: 2.5 },
  p: [['moss', 'Moss', 0, 1, .01, .6], ['grass', 'Grass in cracks', 0, 1, .01, .4]] },
  (P, s) => {
    const rf = REG.rockface({ fractures: .6, lichen: .2, rock: 'granite' }, s), L = [cells(18, s + 1, 1), cells(26, s + 2, 1)], cg = [.26, .36, .12], ct = [.48, .54, .24];
    return (u, v, o) => {
      rf(u, v, o); const low = ss(.45, .25, o.h), m = P.moss * ss(.45, .62, fbm(u, v, 6, 4, s + 3) + .3 * low);
      if (m > 0) { const t = .7 + .5 * nz(u, v, 192, s + 4); mixv(o, .27 * t, .33 * t, .13 * t, m); o.h += .03 * m; o.ro = mix(o.ro, .95, m); }
      grassOver(o, u, v, s, L, P.grass * low, cg, ct);
    };
  });

const MOONC = { grey: [[.3, .3, .3], [.45, .45, .44], [.58, .57, .55]], mars: [[.36, .2, .12], [.55, .32, .2], [.68, .44, .3]], dark: [[.12, .12, .12], [.2, .2, .2], [.3, .3, .29]] };
def('moon', { name: 'Moon and planet surface', g: 13, look: { depth: .08, puddle: 0, tile: 3 },
  p: [['craters', 'Craters', 0, 1, .01, .6], ['size', 'Crater size', .5, 2, .01, 1], ['rays', 'Ejecta brightness', 0, 1, .01, .4]],
  sel: [['tone', 'Surface', [['grey', 'Lunar grey'], ['mars', 'Mars red'], ['dark', 'Dark basalt']]]] },
  (P, s) => {
    const sz = P.size, L = [cells(Math.max(2, Math.round(3 / sz)), s + 1, .9), cells(Math.max(3, Math.round(7 / sz)), s + 2, .9), cells(Math.max(6, Math.round(16 / sz)), s + 3, .9), cells(Math.max(12, Math.round(36 / sz)), s + 4, .9)], pal = MOONC[P.tone];
    return (u, v, o) => {
      earth(o, u, v, s, pal, .7); let h = .55 + .1 * (fbm(u, v, 4, 5, s + 5) - .5) + .01 * (nz(u, v, 256, s + 6) - .5);
      for (let k = 0; k < 4; k++) {
        vor(L[k], u, v); if (hash(VID, 1, s + k) >= P.craters * (.45 + .15 * k)) continue;
        const R = .32 * (.6 + .6 * hash(VID, 2, s + k)), x = V1 / R; if (x >= 1.7) continue;
        const dep = .3 - .06 * k, bowl = x < 1 ? -(1 - x * x) : 0, rim = Math.exp(-(((x - 1) / .18) ** 2)); h += dep * (bowl * .8 + rim * .35); shade(o, 1 - .35 * (x < 1 ? (1 - x) * (1 - x) : 0) * (k < 3 ? 1 : .6)); lift(o, .1 * rim);
        const ang = Math.atan2(v * L[k].n - VCY, u * L[k].n - VCX), ray = P.rays * ss(1.7, 1, x) * (x > 1 ? Math.pow(Math.abs(Math.sin(ang * (5 + 4 * hash(VID, 3, s + k)))), 6) : 0) * (k < 2 ? 1 : .5); lift(o, .12 * ray); if (x < 1) shade(o, 1 - .12 * (1 - x));
      }
      o.h = h; o.ro = .95;
    };
  });

const GRAN = { pink: [[.62, .48, .44], [.78, .6, .55], [.85, .82, .8], [.08, .08, .08]], grey: [[.6, .6, .6], [.85, .85, .84], [.4, .4, .42], [.06, .06, .06]], black: [[.07, .07, .08], [.12, .12, .13], [.45, .45, .5], [.75, .72, .6]], gold: [[.72, .6, .38], [.82, .72, .5], [.5, .4, .3], [.12, .1, .08]] };
def('granite', { name: 'Polished granite', g: 11, look: { depth: .005, puddle: 0, tile: .8 },
  p: [['grain', 'Crystals across', 10, 60, 1, 28], ['polish', 'Polish', 0, 1, .01, .8]],
  sel: [['stone', 'Stone', [['grey', 'Salt and pepper'], ['pink', 'Pink'], ['black', 'Black galaxy'], ['gold', 'Gold']]]] },
  (P, s) => {
    const g = P.grain | 0, C1 = cells(g, s + 1, 1), C2 = cells(Math.round(g * 1.6), s + 2, 1), C3 = cells(Math.round(g * 2.6), s + 3, 1), pal = GRAN[P.stone];
    return (u, v, o) => {
      vor(C1, u, v); col(o, pal[0], .85 + .3 * hash(VID, 1, s)); let e = (V2 - V1) * .5;
      vor(C2, u, v); if (hash(VID, 1, s + 1) < .45) { const m = ss(.03, .1, (V2 - V1) * .5); mixc(o, pal[hash(VID, 2, s) < .6 ? 1 : 2], m); }
      vor(C3, u, v); if (hash(VID, 1, s + 2) < .3) { const m = ss(.05, .15, (V2 - V1) * .5); mixc(o, pal[3], m); if (P.stone === 'black') lift(o, .08 * m); }
      o.h = .6 + .004 * nz(u, v, 256, s + 4) - .004 * ss(.04, 0, e); o.ro = mix(.6, .04, P.polish);
    };
  });

const TRAV = { travertine: [[.78, .7, .58], [.68, .6, .48], [.86, .8, .7], [.6, .5, .38]], onyx: [[.9, .82, .6], [.75, .55, .3], [.95, .92, .82], [.55, .38, .2]], agate: [[.55, .3, .25], [.8, .65, .55], [.35, .2, .2], [.9, .85, .8]] };
def('travertine', { name: 'Travertine and onyx', g: 11, look: { depth: .015, puddle: 0, tile: 1.2 },
  p: [['bands', 'Bands per tile', 4, 30, 1, 14], ['warp', 'Swirl', 0, 1, .01, .5], ['pores', 'Pores', 0, 1, .01, .4], ['tiles', 'Tiles per row (1 = slab)', 1, 4, 1, 2]],
  sel: [['stone', 'Stone', [['travertine', 'Travertine'], ['onyx', 'Honey onyx'], ['agate', 'Red agate']]]] },
  (P, s) => {
    const pal = TRAV[P.stone], k = P.bands | 0, C = cells(40, s + 6, 1), n = P.tiles | 0;
    return (u, v, o) => {
      const w = P.warp * (fbm(u, v, 2, 5, s + 1) - .5) * 2, ph = v * k + w * k * .25 + .3 * (fbm(u, v, 6, 3, s + 2) - .5), f = ph - Math.floor(ph), bi = ((Math.floor(ph) % k) + k) % k, hr = hash(bi, 1, s), fine = .5 + .5 * Math.sin(ph * 2 * Math.PI * 5);
      col(o, pick(pal, hr), .9 + .12 * fine + .08 * (fbm(u, v, 24, 3, s + 3) - .5)); mixc(o, pal[(Math.floor(hr * 4) + 1) % 4], ss(.85, 1, f) * .6);
      let h = .6 + .003 * fine; o.ro = .15;
      if (P.stone === 'travertine') { vor(C, u, v, 2.5); if (hash(VID, 1, s) < P.pores * .4) { const p = ss(.2, .08, V1); h -= .1 * p; shade(o, 1 - .5 * p); o.ro = mix(o.ro, .9, p); } }
      if (n > 1) { const d = Math.min((u * n) % 1, 1 - (u * n) % 1, (v * n) % 1, 1 - (v * n) % 1) / n, gr = ss(.0025, .001, d); h -= .2 * gr; mixv(o, .7, .67, .6, gr); }
      o.h = h;
    };
  });

const SETTS = { royal: [[[.62, .08, .1], 8], [[.06, .1, .3], 4], [[.06, .25, .12], 6], [[.9, .8, .2], 1], [[.06, .1, .3], 4]], black: [[[.72, .1, .1], 6], [[.06, .06, .06], 6]], forest: [[[.08, .25, .12], 8], [[.05, .1, .25], 6], [[.06, .06, .06], 2], [[.88, .82, .4], 1]], gingham: [[[.92, .92, .9], 4], [[.7, .12, .12], 4]], blue: [[[.92, .92, .9], 4], [[.15, .28, .62], 4]] };
const settCol = (st, p) => { let tot = 0; for (const a of st) tot += a[1]; let x = ((p % tot) + tot) % tot; for (const a of st) { if (x < a[1]) return a[0]; x -= a[1]; } return st[0][0]; };
def('plaid', { name: 'Plaid and gingham', g: 12, look: { depth: .02, puddle: 0, tile: .6 },
  p: [['repeat', 'Pattern repeats', 1, 4, 1, 2], ['fuzz', 'Wool fuzz', 0, 1, .01, .4]],
  sel: [['sett', 'Pattern', [['royal', 'Royal tartan'], ['black', 'Buffalo check'], ['forest', 'Forest tartan'], ['gingham', 'Red gingham'], ['blue', 'Blue gingham']]]] },
  (P, s) => {
    const st = SETTS[P.sett]; let tot = 0; for (const a of st) tot += a[1]; const k = tot * (P.repeat | 0) * (P.sett === 'gingham' || P.sett === 'blue' ? 1 : 2), twill = !(P.sett === 'gingham' || P.sett === 'blue');
    return (u, v, o) => {
      const X = u * k * 2, Y = v * k * 2, ix = Math.floor(X), iy = Math.floor(Y), fx = X - ix, fy = Y - iy, top = twill ? (((ix - iy) % 4 + 4) % 4) < 2 : ((ix + iy) & 1) === 0;
      const c = top ? settCol(st, ix >> 1) : settCol(st, iy >> 1), pr = top ? Math.sin(Math.PI * fx) : Math.sin(Math.PI * fy), fz = P.fuzz * (nz(u, v, 384, s + 2) - .5);
      col(o, c, (.78 + .25 * pr + .3 * fz)); o.h = .45 + .25 * pr + .05 * fz; o.ro = .95;
    };
  });

def('wicker', { name: 'Wicker and rattan', g: 12, look: { depth: .05, puddle: 0, tile: .6 },
  p: [['strands', 'Strands per tile', 4, 20, 1, 8], ['gap', 'Gaps', 0, 1, .01, .3]],
  sel: [['weave', 'Weave', [['basket', 'Basket'], ['plain', 'Plain'], ['herring', 'Diagonal']]], ['tone', 'Tone', [['natural', 'Natural'], ['dark', 'Dark stained'], ['white', 'White painted']]]] },
  (P, s) => {
    const k = P.strands | 0, c = { natural: [.68, .52, .32], dark: [.32, .2, .12], white: [.86, .84, .78] }[P.tone];
    return (u, v, o) => {
      const X = u * k, Y = v * k, ix = Math.floor(X), iy = Math.floor(Y), fx = X - ix, fy = Y - iy;
      const top = P.weave === 'basket' ? (((ix >> 1) + (iy >> 1)) & 1) === 0 : P.weave === 'plain' ? ((ix + iy) & 1) === 0 : (((ix + iy) % 4 + 4) % 4) < 2;
      const gp = .5 - .1 * P.gap, wx = ss(gp, gp - .06, Math.abs(fx - .5)), wy = ss(gp, gp - .06, Math.abs(fy - .5));
      const lane = top ? wx : wy; if (lane < .05 && (top ? wy : wx) < .05) { col(o, c, .15); o.h = .05; o.ro = .9; return; }
      const across = top ? fx : fy, along = top ? fy : fx, ridge = .5 + .5 * Math.sin(across * Math.PI * 6), bend = Math.sin(Math.PI * along);
      col(o, c, (.75 + .2 * ridge + .1 * bend) * (.9 + .2 * nz(u, v, 256, s + 2))); o.h = .4 + .3 * bend * lane + .04 * ridge; o.ro = P.tone === 'white' ? .5 : .6;
    };
  });

def('fracturedice', { name: 'Fractured ice', g: 8, look: { depth: .03, puddle: 0, tile: 1.2 },
  p: [['cells', 'Fragments across', 3, 14, 1, 7], ['glow', 'Fracture brightness', 0, 1, .01, .7], ['depth', 'Depth darkness', 0, 1, .01, .5]],
  sel: [['tint', 'Tint', [['grey', 'Grey'], ['teal', 'Teal'], ['blue', 'Blue']]]] },
  (P, s) => {
    const C = cells(P.cells | 0, s, .95), C2 = cells((P.cells | 0) * 3, s + 1, .95), base = { grey: [.25, .28, .3], teal: [.16, .3, .28], blue: [.2, .32, .45] }[P.tint];
    return (u, v, o) => {
      vor(C, u, v); const e = V2 - V1, hr = hash(VID, 1, s); vor(C2, u, v); const e2 = V2 - V1;
      const glow = P.glow * (Math.exp(-e / .06) + .45 * Math.exp(-e2 / .04)), d = fbm(u, v, 6, 4, s + 2), inner = 1 - P.depth * (.5 + .5 * (1 - Math.min(1, e * 3)));
      col(o, base, (.8 + .4 * hr) * inner * (.85 + .3 * d)); mixv(o, .9, .95, .97, Math.min(1, glow)); o.h = .6 - .03 * Math.exp(-e / .02) + .01 * (d - .5); o.ro = .05 + .25 * Math.min(1, glow);
    };
  });

/* =====================================================================
   Biome catalogue (drives the category dropdown)
   ===================================================================== */
const BIOMES = [
  ['Snow', ['powder', 'snowprints', 'sastrugi', 'melting', 'skitracks', 'snowroad']],
  ['Ice and water', ['ice', 'fracturedice', 'frozenleaves', 'glacier', 'hoarfrost', 'blackice', 'rink']],
  ['Desert', ['dunes', 'desertpave', 'sand', 'mud', 'clay']],
  ['Beach and coast', ['wetbeach', 'sandprints', 'seaweed', 'pebbles', 'seafloor']],
  ['Grass and meadow', ['lawn', 'meadow', 'savanna', 'patchy', 'grassrocks', 'grasspave']],
  ['Forest', ['leaflitter', 'pineneedles', 'treeroots', 'mosscarpet', 'mulch', 'bark']],
  ['Swamp', ['lilypads', 'duckweed', 'peatbog', 'reedbed', 'swamproots', 'trampled']],
  ['Dirt and farmland', ['footpath', 'ploughed', 'rocky', 'dirt', 'mudroad', 'gravelroad']],
  ['Rock and mountain', ['cliff', 'rockface', 'mossycliff', 'scoria', 'lava', 'crystals', 'moon', 'gravel']],
  ['Roads', ['road', 'zebra', 'parking', 'manhole', 'speedbump', 'brickroad', 'concreteroad', 'tramtrack', 'rail']],
  ['Paving', ['cobble', 'fancobble', 'pavers', 'interlock', 'hex', 'slabs', 'tactile', 'flagstone', 'planks']],
  ['Walls', ['brickwall', 'wall', 'ashlar', 'cmu', 'stucco', 'formwork', 'logs', 'chippedpaint', 'siding', 'facade']],
  ['Roofs', ['roof', 'shingles', 'slate', 'thatch', 'corrugated']],
  ['Floors and interior', ['tiles', 'parquet', 'floorboards', 'carpet', 'terrazzo', 'marble', 'granite', 'travertine', 'mosaic', 'rubberfloor']],
  ['Industrial', ['plate', 'grating', 'perforated', 'welded', 'rivets', 'circuit', 'hazard', 'tyre', 'scifi']],
  ['Fabric and leather', ['burlap', 'plaid', 'leather', 'quilted', 'wicker']],
  ['Organic and fantasy', ['scales', 'honeycomb', 'organic']],
  ['From a photo', ['image']]];
/* how much crevice shading to bake into the colour map, per biome (scanned textures carry it) */
const CAVITY = { Snow: .25, 'Ice and water': .15, Desert: .4, 'Beach and coast': .4, 'Grass and meadow': .5, Forest: .55, Swamp: .45, 'Dirt and farmland': .5, 'Rock and mountain': .5, Roads: .3, Paving: .4, Walls: .35, Roofs: .4, 'Floors and interior': .1, Industrial: .25, 'Fabric and leather': .3, 'Organic and fantasy': .35, 'From a photo': 0 };

/* =====================================================================
   Photo input (not a procedural preset; handled separately)
   ===================================================================== */
META.push({ id: 'image', name: 'Your image', g: 15, look: { depth: .05, puddle: 0, tile: 1.5 },
  p: [['fine', 'Fine detail', 0, 1.5, .01, .6], ['mid', 'Medium detail', 0, 1.5, .01, .9], ['large', 'Large shapes', 0, 1.5, .01, .5], ['smooth', 'Smoothing', 0, 6, .1, 1], ['curve', 'Height curve', .4, 2.5, .01, 1], ['rough', 'Roughness', 0, 1, .01, .75]],
  sel: [['src', 'Height from', [['albedo', 'Colour photo'], ['normal', 'Normal map'], ['height', 'Height map']]], ['invert', 'Invert height', [['no', 'No'], ['yes', 'Yes']]], ['seam', 'Make seamless', [['no', 'No'], ['yes', 'Yes']]], ['nfmt', 'Uploaded normal is', [['gl', 'OpenGL (Y+)'], ['dx', 'DirectX (Y−)']]]] });

/* ---------- image processing ---------- */
function boxH(a, o, N, r) { const w = 2 * r + 1; for (let y = 0; y < N; y++) { const b = y * N; let s = 0; for (let k = -r; k <= r; k++) s += a[b + ((k % N) + N) % N]; for (let x = 0; x < N; x++) { o[b + x] = s / w; s += a[b + (x + r + 1) % N] - a[b + (((x - r) % N) + N) % N]; } } }
function boxV(a, o, N, r) { const w = 2 * r + 1; for (let x = 0; x < N; x++) { let s = 0; for (let k = -r; k <= r; k++) s += a[(((k % N) + N) % N) * N + x]; for (let y = 0; y < N; y++) { o[y * N + x] = s / w; s += a[((y + r + 1) % N) * N + x] - a[((((y - r) % N) + N) % N) * N + x]; } } }
function blur(a, N, r) { r = Math.min(Math.max(1, Math.round(r)), (N >> 1) - 1); const b = a.slice(), t = new Float32Array(N * N); for (let p = 0; p < 2; p++) { boxH(b, t, N, r); boxV(t, b, N, r); } return b; }
function pnorm(h) { const sm = []; for (let i = 0; i < h.length; i += 7) sm.push(h[i]); sm.sort((a, b) => a - b); const lo = sm[Math.floor(sm.length * .005)], hi = sm[Math.floor(sm.length * .995)], k = hi > lo ? 1 / (hi - lo) : 1; for (let i = 0; i < h.length; i++) h[i] = cl((h[i] - lo) * k, 0, 1); }
/* tangent-space normals (OpenGL, green up) from a height field; D is height range in UV units */
function normals(h, N, D) {
  const o = new Uint8Array(N * N * 4), s = D * N / 8;
  for (let y = 0; y < N; y++) {
    const ym = ((y - 1 + N) % N) * N, y0 = y * N, yp = ((y + 1) % N) * N;
    for (let x = 0; x < N; x++) {
      const xm = (x - 1 + N) % N, xp = (x + 1) % N;
      const dx = (h[ym + xp] + 2 * h[y0 + xp] + h[yp + xp]) - (h[ym + xm] + 2 * h[y0 + xm] + h[yp + xm]), dy = (h[yp + xm] + 2 * h[yp + x] + h[yp + xp]) - (h[ym + xm] + 2 * h[ym + x] + h[ym + xp]);
      const nx = -dx * s, ny = dy * s, il = 1 / Math.sqrt(nx * nx + ny * ny + 1), k = (y0 + x) * 4;
      o[k] = (nx * il * .5 + .5) * 255; o[k + 1] = (ny * il * .5 + .5) * 255; o[k + 2] = (il * .5 + .5) * 255; o[k + 3] = 255;
    }
  }
  return o;
}
function occlusion(h, N) { const occ = new Float32Array(N * N); for (const [r, w] of [[N / 256, .6], [N / 96, .9], [N / 40, 1.1], [N / 16, 1.2]]) { const b = blur(h, N, r); for (let i = 0; i < N * N; i++) { const d = b[i] - h[i]; if (d > 0) occ[i] += d * w; } } return occ; }
function fft1(re, im, n, inv) {
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const a = 2 * Math.PI / len * (inv ? 1 : -1), wr = Math.cos(a), wi = Math.sin(a), hl = len >> 1; for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < hl; k++) { const p = i + k, q = p + hl, xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr; re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
function fft2(re, im, N, inv) {
  const r = new Float64Array(N), m = new Float64Array(N);
  for (let y = 0; y < N; y++) { const o = y * N; for (let x = 0; x < N; x++) { r[x] = re[o + x]; m[x] = im[o + x]; } fft1(r, m, N, inv); for (let x = 0; x < N; x++) { re[o + x] = r[x]; im[o + x] = m[x]; } }
  for (let x = 0; x < N; x++) { for (let y = 0; y < N; y++) { r[y] = re[y * N + x]; m[y] = im[y * N + x]; } fft1(r, m, N, inv); for (let y = 0; y < N; y++) { re[y * N + x] = r[y]; im[y * N + x] = m[y]; } }
}
/* Frankot–Chellappa: least-squares integrable height from a (GL, green-up) normal map */
function heightFromNormals(nm, N) {
  const T = N * N, pr = new Float64Array(T), pi = new Float64Array(T), qr = new Float64Array(T), qi = new Float64Array(T);
  for (let i = 0; i < T; i++) { const nx = nm[i * 4] / 127.5 - 1, ny = nm[i * 4 + 1] / 127.5 - 1, nzz = Math.max(.05, nm[i * 4 + 2] / 127.5 - 1); pr[i] = -nx / nzz; qr[i] = ny / nzz; }
  fft2(pr, pi, N, false); fft2(qr, qi, N, false);
  for (let y = 0; y < N; y++) { const wy = 2 * Math.PI * (y < N / 2 ? y : y - N) / N; for (let x = 0; x < N; x++) { const wx = 2 * Math.PI * (x < N / 2 ? x : x - N) / N, d = wx * wx + wy * wy, i = y * N + x; if (d === 0) { pr[i] = pi[i] = 0; continue; } const re = (wx * pi[i] + wy * qi[i]) / d, im = -(wx * pr[i] + wy * qr[i]) / d; pr[i] = re; pi[i] = im; } }
  fft2(pr, pi, N, true); const h = new Float32Array(T); for (let i = 0; i < T; i++) h[i] = pr[i]; pnorm(h); return h;
}
function seamless(a, N, ch) { const o = new Float32Array(a.length), hN = N >> 1; for (let y = 0; y < N; y++) { const ey = ss(.25, .5, Math.abs(y / N - .5)); for (let x = 0; x < N; x++) { const ex = ss(.25, .5, Math.abs(x / N - .5)), w = 1 - (1 - ex) * (1 - ey), i = y * N + x, j = ((y + hN) % N) * N + (x + hN) % N; for (let c = 0; c < ch; c++) o[i * ch + c] = a[i * ch + c] * (1 - w) + a[j * ch + c] * w; } } return o; }
function genImage(N, P, px, seed, roadP) {
  Y0 = 0; Y1 = N; const M = px.alb ? G(N) : run('road', N, roadP, seed);
  if (px.alb) { const d = px.alb; for (let i = 0; i < N * N; i++) { M.alb[i * 3] = d[i * 4] / 255; M.alb[i * 3 + 1] = d[i * 4 + 1] / 255; M.alb[i * 3 + 2] = d[i * 4 + 2] / 255; } }
  if (P.seam === 'yes') M.alb = seamless(M.alb, N, 3);
  const flipN = d => { const nm = new Uint8Array(d); if (P.nfmt === 'dx') for (let i = 0; i < N * N; i++) nm[i * 4 + 1] = 255 - nm[i * 4 + 1]; return nm; };
  let h;
  if (P.src === 'normal' && px.nrm) { M.nup = flipN(px.nrm); h = heightFromNormals(M.nup, N); }
  else if (P.src === 'height' && px.hgt) { const d = px.hgt; h = new Float32Array(N * N); for (let i = 0; i < N * N; i++) h[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 765; if (P.seam === 'yes') h = seamless(h, N, 1); }
  else {
    const Lm = new Float32Array(N * N); for (let i = 0; i < N * N; i++) Lm[i] = .299 * M.alb[i * 3] + .587 * M.alb[i * 3 + 1] + .114 * M.alb[i * 3 + 2];
    const b1 = blur(Lm, N, N / 512), b2 = blur(Lm, N, N / 96), b3 = blur(Lm, N, N / 24), b4 = blur(Lm, N, N / 6); h = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) h[i] = P.fine * (b1[i] - b2[i]) * 2 + P.mid * (b2[i] - b3[i]) + P.large * (b3[i] - b4[i]);
  }
  if (P.smooth > 0) h = blur(h, N, P.smooth * N / 512); if (P.invert === 'yes') for (let i = 0; i < h.length; i++) h[i] = -h[i];
  pnorm(h); for (let i = 0; i < h.length; i++) h[i] = Math.pow(h[i], P.curve); M.h = h;
  if (px.nrm && P.src !== 'normal') M.nup = flipN(px.nrm);
  for (let i = 0; i < N * N; i++) M.r[i] = cl(P.rough + .15 * (.5 - h[i]), 0, 1); M.img = true; return M;
}
/* half-float mip chain, rows flipped for upload */
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(v) { f32[0] = v; const x = u32[0], sg = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff; if (e <= 0) { if (e < -10) return sg; return sg | ((m | 0x800000) >>> (14 - e)); } if (e >= 31) return sg | 0x7c00; return sg | (e << 10) | (m >>> 13); }
function hmips(h, N) {
  let cur = new Float32Array(N * N); for (let y = 0; y < N; y++) cur.set(h.subarray(y * N, y * N + N), (N - 1 - y) * N);
  const lv = []; let n = N;
  for (;;) { const hf = new Uint16Array(n * n); for (let i = 0; i < n * n; i++) hf[i] = toHalf(cur[i]); lv.push(hf); if (n === 1) break; const m = n >> 1, nx = new Float32Array(m * m); for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const a = 2 * y * n + 2 * x; nx[y * m + x] = (cur[a] + cur[a + 1] + cur[a + n] + cur[a + n + 1]) * .25; } cur = nx; n = m; }
  return lv;
}

/* ---------- message protocol ---------- */
self.onmessage = e => {
  const m = e.data;
  try {
    if (m.type === 'meta') { postMessage({ id: m.id, groups: GROUPS, presets: META, biomes: BIOMES, cavity: CAVITY }); return; }
    if (m.type === 'gen') {
      let M; if (m.preset === 'image') M = genImage(m.N, m.P, m.px, m.seed, m.roadP); else { Y0 = m.y0; Y1 = m.y1; M = run(m.preset, m.N, m.P, m.seed); }
      const tr = [M.alb.buffer, M.h.buffer, M.r.buffer]; if (M.nup) tr.push(M.nup.buffer);
      postMessage({ id: m.id, alb: M.alb, h: M.h, r: M.r, nup: M.nup || null, img: !!M.img }, tr); return;
    }
    if (m.type === 'post') { const occ = occlusion(m.h, m.N), nrm = m.nup ? null : normals(m.h, m.N, m.D), mips = hmips(m.h, m.N), tr = [occ.buffer, ...mips.map(a => a.buffer)]; if (nrm) tr.push(nrm.buffer); postMessage({ id: m.id, occ, nrm, mips }, tr); return; }
    if (m.type === 'nrm') { const nrm = normals(m.h, m.N, m.D); postMessage({ id: m.id, nrm }, [nrm.buffer]); }
  } catch (err) { postMessage({ id: m.id, error: String((err && err.message) || err) }); }
};

;return { GROUPS, META, defaults(id){ const p=META.find(m=>m.id===id), o={}; if(!p) return o; for(const a of p.p||[]) o[a[0]]=a[5]; for(const a of p.sel||[]) o[a[0]]=a[2][0][0]; return o; },
  more(f){ const T={def,REG,META,ss,cl,mix,hash,rng,vn,fbm}; f(T,self,postMessage); if(T.rig) this.rig=T.rig; return this; },
  gen(id,N,seed){ Y0=0; Y1=N; return run(id,N,this.defaults(id),seed); }, post(h,N,D){ return { occ:occlusion(h,N), nrm:normals(h,N,D) }; } }; };
const PTG=PTG_MAKE({},function(){});
const PTG_RIG = function (T, self, postMessage) {
const { ss, cl, mix, hash, rng, vn, fbm, def, REG, META } = T, NAMES = new Set(), PI = Math.PI, TAU = PI * 2;
const slope = a => Math.max(a.dep / a.mm, a.mm >= 1000 ? .03 : a.mm === 500 ? .003 : a.dep < .1 ? .0011 : a.dep < 1 ? .014 : .02);
const add = (id, name, a, setup) => {
NAMES.add(id);
def(id, { name, g: a.g, look: { depth: slope(a), puddle: 0, tile: a.lay || 1.2 }, p: a.p || [], sel: a.sel || [], mm: a.mm, dep: a.dep, tint: a.tint, rig: 1 }, setup);
};
const fr = x => x - Math.floor(x), tri = x => 1 - Math.abs(2 * fr(x) - 1), dome = c => Math.sqrt(Math.max(0, 1 - 4 * c * c)), md = (a, n) => ((a % n) + n) % n;
const put = (o, c, k, h, ro, m, t) => {
o.r = c[0] * k;
o.g = c[1] * k;
o.b = c[2] * k;
o.h = h;
o.ro = ro;
o.m = m;
o.t = t;
};
const over = (o, c, a, t, m, ro) => {
if (a <= 0)
return;
o.r += (c[0] - o.r) * a;
o.g += (c[1] - o.g) * a;
o.b += (c[2] - o.b) * a;
o.t += (t - o.t) * a;
if (m != null)
o.m += (m - o.m) * a;
if (ro != null)
o.ro += (ro - o.ro) * a;
};
const box = (x, y, w, h, r) => {
const a = Math.abs(x) - w + r, b = Math.abs(y) - h + r;
return Math.min(Math.max(a, b), 0) + Math.hypot(Math.max(a, 0), Math.max(b, 0)) - r;
};
const hex = (x, y, r) => {
x = Math.abs(x);
y = Math.abs(y);
return Math.max(x * .8660254 + y * .5, y) - r;
};
const wrapd = (a, b, n) => {
let d = a - b;
return d - n * Math.round(d / n);
};
const W = { d1: 0, d2: 0, id: 0, x: 0, y: 0, e: 0 };
const vo = (x, y, nx, ny, s, j) => {
const xi = Math.floor(x), yi = Math.floor(y);
let d1 = 9, d2 = 9, id = 0, gx = 0, gy = 0;
for (let b = -1; b <= 1; b++)
for (let a = -1; a <= 1; a++) {
const cx = md(xi + a, nx), cy = md(yi + b, ny), px = xi + a + .5 + (hash(cx, cy, s) - .5) * j - x, py = yi + b + .5 + (hash(cx, cy, s + 77) - .5) * j - y, d = px * px + py * py;
if (d < d1) {
d2 = d1;
d1 = d;
id = cy * nx + cx;
gx = px;
gy = py;
}
else if (d < d2)
d2 = d;
}
W.d1 = Math.sqrt(d1);
W.d2 = Math.sqrt(d2);
W.id = id;
W.x = gx;
W.y = gy;
W.e = W.d2 - W.d1;
};
const wn = (u, v, s) => fbm(u, v, 14, 4, s) * 1.15 - .02;
const DIRT = [.07, .06, .05], STEEL = [.62, .63, .65], BARE = [.72, .72, .73];
const Q = { k: 1, n: 0, f: 0 };
const plate = (u, v, s) => {
Q.n = fbm(u, v, 5, 4, s);
Q.f = vn(u * 256, v * 256, 256, 256, s + 5);
Q.k = .88 + .16 * Q.n + .05 * (Q.f - .5);
};
add('rigwire', 'Twisted wire wrap', { g: 3, mm: 24, dep: 1.2, tint: [.83, .62, .24], p: [['wires', 'Wires per tile', 6, 20, 2, 12], ['twist', 'Twists per tile', 6, 30, 1, 15]], sel: [['metal', 'Metal', [['gold', 'Gold'], ['steel', 'Steel']]]] }, (P, s) => {
const n = P.wires | 0, K = P.twist | 0, c0 = P.metal === 'steel' ? [.66, .67, .69] : [.83, .62, .24];
return (u, v, o) => {
const r = v * n + u * 2, i = Math.floor(r), c = r - i - .5, d = dome(c * .97), a = Math.asin(cl(c * 1.94, -1, 1)) / PI, dir = md(i, 2) ? 1 : -1, st = fr(u * K * 2 + dir * a * 1.6), sd = dome((st - .5) * .98);
const h = .15 + d * (.42 + .43 * sd), g = fbm(u, v, 32, 3, s), cav = ss(.75, .25, h);
put(o, c0, (.8 + .25 * sd) * (.92 + .14 * g), h, .24 + .12 * g, 1, 1);
over(o, DIRT, cav * .75, 0, .3, .7);
};
});
add('rigstrip', 'Leather strip wrap', { g: 13, mm: 60, dep: 1.8, tint: [.36, .2, .11], p: [['turns', 'Turns per tile', 2, 8, 1, 4], ['worn', 'Wear', 0, 1, .01, .4]] }, (P, s) => {
const n = P.turns | 0;
return (u, v, o) => {
const wob = (fbm(u, v, 5, 2, s + 9) - .5) * .09, r = v * n + u + wob, c = fr(r), lip = ss(0, .05, c), roll = ss(1, .93, c);
vo(u * 64, v * 64, 64, 64, s, .9);
const peb = ss(.02, .4, W.e), cr = Math.pow(1 - Math.abs(vn(u * 18 + 3 * wob, v * 60, 18, 60, s + 3) * 2 - 1), 6), n1 = fbm(u, v, 9, 4, s + 4), rise = Math.pow(1 - c, .8);
const h = .12 + (.3 + .5 * rise) * lip * (.85 + .15 * roll) + .05 * peb - .035 * cr + .03 * n1;
put(o, [.36, .2, .11], (.72 + .2 * peb + .25 * (n1 - .3)) * (1 - .25 * cr), h, .62 - .12 * peb + .1 * n1, 0, 1);
const edge = ss(.1, .045, c) * lip;
over(o, [.55, .37, .23], edge * (.35 + P.worn * .6) * (.5 + n1), .3, 0, .75);
over(o, DIRT, (1 - lip) * .9 + ss(.9, 1, c) * .55, 0, 0, .9);
};
});
add('rigcord', 'Flat cord wrap, diamond gaps', { g: 13, mm: 45, dep: 2.6, tint: [.09, .1, .14], p: [['cross', 'Crossings per tile', 2, 6, 1, 3], ['gap', 'Gap', .15, .5, .01, .36]] }, (P, s) => {
const n = P.cross | 0, g = P.gap, tape = (q, al) => {
const c = (fr(q) - .5) / (1 - g), a = Math.abs(c) * 2;
return a > 1 ? -1 : a;
};
return (u, v, o) => {
const p = (u + v) * n, q = (u - v) * n, a = tape(p), b = tape(q), even = md(Math.floor(p) + Math.floor(q), 2) === 0;
const top = a >= 0 && (b < 0 || even) ? 1 : b >= 0 ? 2 : 0;
if (!top) {
vo(u * 42, v * 42, 42, 42, s, .55);
const big = .5 + .5 * hash(W.id, 3, s), k = dome(cl(W.d1 / .56, 0, 1) * .5) * big;
put(o, [.82, .79, .7], .62 + .42 * k, .06 + .17 * k, .5, 0, 0);
const near = Math.min(Math.abs(fr(p) - .5), Math.abs(fr(q) - .5));
return;
}
const e = top === 1 ? a : b, al = top === 1 ? q : p, ac = (top === 1 ? fr(p) : fr(q)) - .5, both = a >= 0 && b >= 0;
const th = tri(ac * 18), rib = tri(al * 14 + (Math.floor(ac * 18) & 1) * .5), hump = both ? .22 * Math.cos((fr(al) - .5) * PI) : -.02, f = vn(u * 200, v * 200, 200, 200, s);
const h = .5 + hump + .1 * Math.sqrt(1 - Math.min(1, e * e) * .9) + .035 * rib * th;
put(o, [.09, .1, .14], .75 + .4 * rib * (.4 + .6 * th) + .2 * f, h, .86, 0, 1);
if (e > .9)
over(o, DIRT, (e - .9) * 6, .5);
};
});
add('rigpara', 'Paracord wrap', { g: 13, mm: 32, dep: 2, tint: [.29, .31, .19], p: [['turns', 'Turns per tile', 4, 12, 1, 8], ['fleck', 'Flecks', 0, 1, .01, .6]] }, (P, s) => {
const n = P.turns | 0, K = 16;
return (u, v, o) => {
const r = v * n + u, c = fr(r) - .5, d = dome(c * .97), a = Math.asin(cl(c * 1.94, -1, 1)) / PI, x = u * K, p = x + a * 3, q = x - a * 3, ip = Math.floor(p), iq = Math.floor(q), up = md(ip + iq, 2) === 0;
const st = up ? fr(p) : fr(q), oth = up ? fr(q) : fr(p), b = dome((st - .5) * .95) * (.7 + .3 * dome((oth - .5) * .9)), th = .7 + .3 * tri(st * 3), f = vn(u * 220, v * 220, 220, 220, s);
const h = .1 + d * (.72 + .16 * b), cav = ss(.5, .15, h), fl = md(up ? ip : iq, 8) === 2 ? P.fleck : 0;
put(o, [.29, .31, .19], (.62 + .42 * b) * th * (.9 + .2 * f), h, .82, 0, 1);
over(o, [.6, .53, .38], fl * b, 0);
over(o, DIRT, cav * .85, 0);
};
});
add('rigstipple', 'Stippled polymer grip', { g: 3, mm: 30, dep: .8, tint: [.085, .087, .09], p: [['dots', 'Dots across', 20, 60, 1, 38]] }, (P, s) => {
const n = P.dots | 0;
return (u, v, o) => {
vo(u * n, v * n, n, n, s, .85);
const r = .34 + .16 * hash(W.id, 1, s), d = W.d1 / r, pk = d < 1 ? 1 - d * d * .9 : 0, rim = Math.exp(-Math.pow((d - 1.12) / .18, 2)), hgt = .55 + .45 * hash(W.id, 2, s), f = fbm(u, v, 90, 2, s + 2);
put(o, [.085, .087, .09], .8 + .3 * pk * hgt + .25 * f, .25 + .62 * pk * hgt + .1 * rim + .05 * f, .74 - .14 * pk + .1 * f, 0, 1);
};
});
add('rigchecker', 'Checkered wood grip', { g: 12, mm: 30, dep: .9, tint: [.36, .19, .09], p: [['lines', 'Lines per tile', 12, 32, 1, 20]] }, (P, s) => {
const n = P.lines | 0, m = Math.round(n / 2);
return (u, v, o) => {
const a = tri(u * n + v * m), b = tri(u * n - v * m), py = Math.min(a, b), tip = Math.min(py, .84), w = fbm(u, v, 3, 3, s), gr = vn(u * 90 + 0, v * 4, 90, 4, s + 2) * .6 + vn(u * 180, v * 7, 180, 7, s + 3) * .4, band = tri(u * 3 + (w - .5) * 2.4);
const k = .72 + .3 * gr + .2 * (band - .5);
put(o, [.36, .19, .09], k * (.72 + .36 * tip), .06 + .9 * tip + .04 * (gr - .5), .42 + .2 * (1 - tip) + .08 * gr, 0, 1);
over(o, DIRT, ss(.22, .02, py) * .7, 0, 0, .85);
};
});
add('rigrubber', 'Ribbed rubber grip', { g: 3, mm: 40, dep: 2.2, tint: [.075, .076, .08], p: [['ribs', 'Ribs per tile', 4, 14, 2, 8]] }, (P, s) => {
const n = P.ribs | 0, m = 4;
return (u, v, o) => {
const y = v * n, j = Math.floor(y), c = Math.abs(fr(y) - .5) * 2, x = fr(u * m + (j & 1) * .5) - .5, cut = ss(.035, .075, Math.abs(x) - .0), rib = ss(.78, .5, c) * cut, f = fbm(u, v, 80, 2, s), n1 = fbm(u, v, 6, 3, s + 1), mic = rib > .9 ? tri(u * 60) * tri(v * 60) : 0;
put(o, [.075, .076, .08], .82 + .22 * n1 + .2 * rib, .12 + .74 * rib + .05 * mic + .03 * f, .84 - .16 * rib + .08 * f, 0, 1);
over(o, [.2, .19, .17], (1 - rib) * .28 * n1, 0, 0, .95);
};
});
const GUN = [.2, .21, .23];
const bolts = kind => (P, s) => {
const n = 4;
return (u, v, o) => {
const X = u * n, Y = v * n, i = md(Math.floor(X), n), j = md(Math.floor(Y), n), x = (fr(X) - .5) * 30, y = (fr(Y) - .5) * 30, r = Math.hypot(x, y);
plate(u, v, s);
const sb = Math.abs(y) - 11.5, strap = ss(.5, -.5, sb);
let h = .22 + .16 * strap + .012 * (Q.n - .5), k = Q.k, m = .15, ro = .5 + .15 * Q.n, t = 1, c = [.36, .38, .4], cav = ss(1.6, 0, Math.abs(sb)) * (sb > 0 ? 1 : .15), wear = ss(.8, .1, Math.abs(sb + .5)) * (sb < 0 ? 1 : 0) * ss(.45, .7, wn(u, v, s + 8));
const a = hash(i, j, s) * TAU, ca = Math.cos(a), sa = Math.sin(a), xr = x * ca - y * sa, yr = x * sa + y * ca;
if (kind === 'hex') {
const w = r - 9.4, hd = hex(xr, yr, 6.6);
if (w < 0) {
h = Math.max(h, .38 + .1 * ss(0, -.6, w));
k = .95 + .1 * Q.f;
m = 1;
ro = .38;
t = 0;
c = STEEL;
}
else
cav = Math.max(cav, ss(1.8, 0, w));
if (hd < 0) {
const cham = ss(-.1, -1, -(7.6 - r) * 1);
h = .92 - .16 * ss(6.4, 7.8, r) + .02 * ss(5.6, 5.2, r) * (Math.abs(r - 5) < .3 ? -1 : 0);
h = mix(.55, h, ss(0, -.5, hd));
k = .98 + .12 * vn(u * 300, v * 300, 300, 300, s + 3) - .1 * ss(.5, 0, Math.abs(r - 4.6));
ro = .32 + .1 * Q.f;
}
else if (w < 0)
cav = Math.max(cav, ss(1.2, 0, hd) * .8);
}
else if (kind === 'socket') {
const w = r - 7.6, hd = hex(xr, yr, 3.6);
if (w < 0) {
h = mix(.5, .95, ss(0, -.7, w)) - .05 * ss(6.2, 7.5, r);
c = [.17, .17, .18];
k = 1 + .15 * Q.f;
m = 1;
t = 0;
ro = .36;
if (w > -1.1 && tri(Math.atan2(y, x) / TAU * 36) > .5)
h -= .07;
if (hd < 0) {
h = mix(.8, .3, ss(0, -.5, hd));
k = .45;
ro = .6;
}
else if (hd < .5)
k = 1.5;
}
else
cav = Math.max(cav, ss(2.2, 0, w));
}
else {
const w = r - 7.4, cr = Math.min(Math.max(Math.abs(xr) - 3.6, Math.abs(yr) - .85), Math.max(Math.abs(yr) - 3.6, Math.abs(xr) - .85));
if (w < 0) {
h = .36 - .12 * ss(-.6, 0, w);
c = STEEL;
k = .85 + .1 * vn(r * 6, 0, 512, 4, s) + .1 * Q.f;
m = 1;
t = 0;
ro = .34;
if (cr < 0) {
h = .36 - .3 * ss(0, -.5, cr) * ss(4.2, 1, r);
k *= .5;
}
}
else {
h -= .14 * ss(.8, 0, w);
cav = Math.max(cav, ss(1, 0, w));
}
}
put(o, c, k, h, ro, m, t);
over(o, BARE, wear * .8, 0, 1, .35);
over(o, DIRT, cav * .6, t * .4, .1, .85);
};
};
add('righex', 'Hex bolt rows', { g: 3, mm: 120, dep: 9, tint: [.36, .38, .4] }, bolts('hex'));
add('rigsocket', 'Socket screw rows', { g: 3, mm: 120, dep: 10, tint: [.36, .38, .4] }, bolts('socket'));
add('rigflush', 'Flush screw rows', { g: 3, mm: 120, dep: 3, tint: [.36, .38, .4] }, bolts('flush'));
add('rigslats', 'Vent slats', { g: 3, mm: 160, dep: 16, tint: [.3, .32, .34], p: [['slats', 'Slats per tile', 4, 16, 1, 8]] }, (P, s) => {
const n = P.slats | 0;
return (u, v, o) => {
const y = fr(v * n), x = Math.abs(fr(u * 2) - .5) * 80, post = ss(35.4, 36.4, x);
plate(u, v, s);
const bl = ss(0, .04, y) * ss(.72, .69, y), h0 = bl * (.3 + .55 * y / .7) + .03;
let h = Math.max(h0, post * .95), k = Q.k * (post > .5 ? 1 : .8 + .3 * y);
put(o, [.3, .32, .34], k, h, .46 + .16 * Q.n, .2, 1);
const dark = (1 - bl) * (1 - post);
over(o, [.012, .012, .014], dark, 0, 0, .95);
over(o, BARE, ss(.6, .68, y) * bl * (1 - post) * ss(.4, .7, wn(u, v, s + 4)) * .7, 0, 1, .34);
over(o, DIRT, ss(.2, 0, y) * (1 - post) * .5 * bl + ss(33, 35.4, x) * (1 - post) * .5, .3);
const sx = 40 - x, sy = (fr(v * 4) - .5) * 40, sr = Math.hypot(sx, sy);
if (post > .9 && sr < 2.2) {
o.h -= .04 * ss(2.2, 1.7, sr) * (Math.abs(sy) < .5 ? 2 : .2);
over(o, STEEL, .8, 0, 1, .35);
}
};
});
add('riglouvre', 'Pressed louvres', { g: 3, mm: 160, dep: 11, tint: [.42, .43, .41], p: [['rows', 'Rows per tile', 4, 12, 1, 8]] }, (P, s) => {
const n = P.rows | 0, H = 160 / n;
return (u, v, o) => {
const x = (fr(u * 2) - .5) * 80, y = fr(v * n) * H - H * .5;
plate(u, v, s);
const wd = 32, dx = Math.max(0, Math.abs(x) - wd + 7), top = -H * .34, lip = H * .26, inY = (y - top) / (lip - top), prof = inY > 0 && inY < 1 ? Math.sin(inY * PI * .5) : 0, side = Math.sqrt(Math.max(0, 1 - (dx / 7) ** 2)), up = Math.pow(prof, .8) * side;
let h = .2 + .72 * up + .01 * Q.n, k = Q.k;
const slit = y >= lip && y < lip + H * .13 && Math.abs(x) < wd - 1 ? ss(lip + H * .13, lip + H * .06, y) : 0;
h -= slit * .18;
put(o, [.42, .43, .41], k * (1 + .1 * up), h, .44 + .15 * Q.n, .15, 1);
over(o, [.015, .015, .016], slit, 0, 0, .95);
over(o, BARE, up > .75 && y > lip - 1.6 ? ss(.35, .65, wn(u, v, s + 6)) * .85 : 0, 0, 1, .33);
over(o, DIRT, ss(H * .3, H * .13, y - lip) * (y > lip ? 1 : 0) * .35 * side, .4);
};
});
const shroud = slot => (P, s) => {
const nx = 4, ny = slot ? 6 : 4, S = slot ? 96 : 60;
return (u, v, o) => {
const cy = v * ny, j = Math.floor(cy), y = (fr(cy) - .5) * S / ny, m = slot ? 2 : nx, x = (fr(u * m + (j & 1) * .5) - .5) * S / m, d = slot ? box(x, y, 17, 4.2, 4.2) : Math.hypot(x, y) - 4.6;
plate(u, v, s);
const br = vn(u * 6, v * 300, 6, 300, s + 2);
const ch = ss(0, 1.5, d), inn = ss(.1, -.5, d);
let h = .72 + .2 * ch - inn * .68;
put(o, GUN, Q.k * (.9 + .2 * br), h, .36 + .12 * br, .9, 1);
over(o, BARE, ss(.9, .3, Math.abs(d - .5)) * ss(.42, .7, wn(u, v, s + 7)) * .7, 0, 1, .3);
if (d < 0) {
const b = .5 + .5 * Math.cos((fr(v) - .5) * TAU);
o.h = Math.min(o.h, .06);
over(o, [.05, .05, .055], inn, 0, .6, .5);
}
};
};
add('righoles', 'Barrel shroud, round holes', { g: 3, mm: 60, dep: 3.5, tint: GUN }, shroud(false));
add('rigslots', 'Barrel shroud, slots', { g: 3, mm: 96, dep: 4, tint: GUN }, shroud(true));
add('rigfins', 'Cooling fins', { g: 3, mm: 60, dep: 12, tint: [.44, .45, .47], p: [['fins', 'Fins per tile', 5, 20, 1, 10]] }, (P, s) => {
const n = P.fins | 0;
return (u, v, o) => {
const c = Math.abs(fr(v * n) - .5) * 2, cut = ss(.012, .02, Math.abs(fr(u * 2) - .5) * .5), t = ss(.52, .36, c), f = t * cut, br = vn(u * 4, v * 400, 4, 400, s), n1 = fbm(u, v, 6, 3, s + 1);
const deep = 1 - ss(.36, 1, c);
put(o, [.44, .45, .47], (.8 + .2 * br) * (.35 + .65 * Math.max(f, deep * .5)), .04 + .9 * f + .1 * deep * (1 - f), .36 + .14 * n1 + .25 * (1 - f), .95, 1);
over(o, BARE, ss(.2, .36, c) * f * .5 * ss(.4, .7, n1 + .1), 0, 1, .3);
over(o, DIRT, (1 - f) * (.45 + .4 * n1), 0, .3, .85);
};
});
add('rigrail', 'Accessory rail slots', { g: 3, mm: 60, dep: 5, tint: [.14, .145, .15] }, (P, s) => (u, v, o) => {
const y = Math.abs(fr(v * 2) - .5) * 30, x = Math.abs(fr(u * 6) - .5) * 10;
plate(u, v, s);
const rail = ss(12.2, 10, y), slot = ss(2.35, 2.75, x), br = vn(u * 5, v * 320, 5, 320, s + 2);
let h = .18 + rail * (.32 + .46 * slot);
h -= .1 * ss(2.6, 2.1, y) * rail * slot;
const edge = rail * (ss(.5, .1, Math.abs(x - 2.9)) * (y < 10 ? 1 : 0) + ss(.5, .1, Math.abs(y - 9.8)) * slot), flat = y > 12.2 ? ss(12.2, 13, y) : 0;
h += flat * .05;
put(o, [.14, .145, .15], Q.k * (.9 + .2 * br), h, .5 + .12 * Q.n, .75, 1);
over(o, BARE, cl(edge, 0, 1) * ss(.38, .68, wn(u, v, s + 5)) * .8, 0, 1, .32);
over(o, DIRT, rail * (1 - slot) * .4 + ss(1.4, 0, Math.abs(y - 12.6)) * .6, .4, .2, .85);
});
add('rigbraid', 'Braided steel hoses', { g: 3, mm: 48, dep: 7, tint: [.6, .61, .63], p: [['hoses', 'Hoses per tile', 1, 4, 1, 3]] }, (P, s) => {
const n = P.hoses | 0, K = 10;
return (u, v, o) => {
const c = fr(v * n) - .5, d = dome(c * 1.03), a = Math.asin(cl(c * 2.06, -1, 1)) / PI, x = u * K, p = x + a * 4, q = x - a * 4, ip = Math.floor(p), iq = Math.floor(q), up = md(ip + iq, 2) === 0, st = up ? fr(p) : fr(q), ot = up ? fr(q) : fr(p);
const wi = tri(st * 5), b = Math.sin(ot * PI), f = vn(u * 200, v * 200, 200, 200, s), gap = ss(.0, .09, Math.min(st, 1 - st)), h = d <= 0 ? .02 : .08 + d * .72 + (.1 * b + .05 * wi) * gap * ss(0, .4, d);
put(o, [.6, .61, .63], (.55 + .4 * wi * gap + .12 * b) * (.92 + .16 * f), h, .3 + .1 * f + .2 * (1 - gap), 1, 1);
over(o, DIRT, (1 - gap) * .75 + ss(.45, .1, d) * .8, 0, .2, .8);
};
});
add('rigcables', 'Bundled cables', { g: 3, mm: 60, dep: 11, tint: [.07, .072, .076] }, (P, s) => {
const L = [[4, 4.6, 0, .62], [12.5, 5.4, 1, .8], [21, 3.6, 0, .55], [27.5, 4.4, 2, .7], [36, 5.8, 0, .86], [44, 3.4, 3, .55], [50.5, 4.6, 0, .72], [57, 3.2, 4, .5], [16.6, 2, 5, .98], [32, 1.8, 5, .95], [40.6, 2, 2, 1]], C = [[.07, .072, .076], [.09, .092, .1], [.5, .08, .05], [.62, .44, .06], [.13, .2, .34], [.3, .31, .32]];
return (u, v, o) => {
let best = -1, hb = .02, cb = 0;
for (let i = 0; i < L.length; i++) {
const l = L[i], y = wrapd(v * 60, l[0] + 0.45 * Math.sin(TAU * (u + i * .37)) * ss(.03, .16, Math.abs(u - .5)), 60) / l[1];
if (Math.abs(y) < 1) {
const h = l[3] - (l[1] / 11) * (1 - Math.sqrt(1 - y * y)) * 1.6;
if (h > hb) {
hb = h;
best = i;
cb = y;
}
}
}
const f = fbm(u, v, 40, 2, s);
if (best < 0)
put(o, DIRT, .5, .02, .95, 0, 0);
else {
const c = L[best][2];
put(o, C[c], (.85 + .25 * f) * (.6 + .4 * Math.sqrt(1 - cb * cb)), hb, .42 + .12 * f, 0, c < 2 ? 1 : 0);
}
const b = Math.abs(u - .5) * 60;
if (b < 3.2) {
const e = ss(3.2, 2.7, b), nb = tri(v * 60);
o.h = mix(o.h, Math.max(.66, hb * .5 + .5) + .05 * nb * (b < 2 ? 1 : 0), e);
over(o, [.045, .045, .048], e, 0, 0, .5);
}
};
});
add('rigbellows', 'Bellows joint', { g: 3, mm: 80, dep: 9, tint: [.1, .1, .105], p: [['folds', 'Folds per tile', 4, 16, 1, 8]] }, (P, s) => {
const n = P.folds | 0;
return (u, v, o) => {
const w = (fbm(u, v, 6, 2, s) - .5) * .07, c = Math.abs(fr(v * n + w) - .5) * 2, pk = Math.pow(1 - c, .62), crease = Math.pow(1 - Math.abs(fbm(u, v, 14, 3, s + 1) * 2 - 1), 9) * .6 * ss(.1, .5, c), f = fbm(u, v, 70, 2, s + 2), n1 = fbm(u, v, 5, 3, s + 3), rim = ss(.16, .1, c);
put(o, [.1, .1, .105], .75 + .35 * pk + .2 * (n1 - .5) + .1 * f, .05 + .82 * pk + .06 * rim - .05 * crease + .02 * f, .6 + .12 * f - .12 * rim, 0, 1);
over(o, [.3, .28, .25], ss(.6, 1, c) * .35 * (.4 + n1), 0, 0, .95);
over(o, [.26, .26, .27], rim * ss(.3, .8, n1) * .2, .4, 0, .5);
};
});
const split = (R, min, out, x, y, w, h, d) => {
if (d <= 0 || (w < min * 2 && h < min * 2) || (d < 3 && R() < .22)) {
out.push([x, y, w, h, R(), R()]);
return;
}
if (w > h ? w >= min * 2 || h < min * 2 : h < min * 2) {
const c = Math.round(w * (.32 + .36 * R()));
split(R, min, out, x, y, c, h, d - 1);
split(R, min, out, x + c, y, w - c, h, d - 1);
}
else {
const c = Math.round(h * (.32 + .36 * R()));
split(R, min, out, x, y, w, c, d - 1);
split(R, min, out, x, y + c, w, h - c, d - 1);
}
};
const bins = (L, S, n) => {
const B = Array.from({ length: n * n }, () => []);
L.forEach((b, i) => {
const x0 = Math.floor((b.x - b.w - b.pad) / S * n), x1 = Math.floor((b.x + b.w + b.pad) / S * n), y0 = Math.floor((b.y - b.h - b.pad) / S * n), y1 = Math.floor((b.y + b.h + b.pad) / S * n);
for (let y = y0; y <= y1; y++)
for (let x = x0; x <= x1; x++) {
const q = B[md(y, n) * n + md(x, n)];
if (!q.includes(b))
q.push(b);
}
});
return (u, v) => B[md(Math.floor(v * n), n) * n + md(Math.floor(u * n), n)];
};
add('righatch', 'Panel lines with hatches', { g: 3, mm: 1200, dep: 12, tint: [.55, .57, .58] }, (P, s) => {
const S = 1200, R = rng(s + 40), A = [];
split(R, 210, A, 0, 0, S, S, 4);
const D = A.map(a => ({ x: a[0] + a[2] / 2, y: a[1] + a[3] / 2, w: a[2] / 2, h: a[3] / 2, r: a[4], q: a[5], pad: 10 })), H = [];
for (const d of D)
if (Math.min(d.w, d.h) > 95 && (d.q > .3 || H.length < 3)) {
const w = Math.min(d.w - 45, 60 + 110 * d.r), h = Math.min(d.h - 45, 60 + 70 * d.q);
H.push({ x: d.x + (d.w - w - 45) * (d.r - .5), y: d.y + (d.h - h - 45) * (d.q - .5), w, h, k: d.r, pad: 20 });
}
const at = bins(D, S, 24), ah = bins(H, S, 24);
return (u, v, o) => {
const x = u * S, y = v * S;
plate(u, v, s);
let e = 99, pk = .5, h = .6, cav = 0, wear = 0;
for (const d of at(u, v)) {
const q = box(wrapd(x, d.x, S), wrapd(y, d.y, S), d.w, d.h, 3);
if (q < 0) {
e = -q;
pk = d.r;
}
}
const line = ss(4.2, 2.6, e), str = vn(u * 90, v * 5, 90, 5, s + 9);
h = .6 + .03 * (pk - .5) - .5 * line + .008 * Q.n;
cav = ss(14, 2, e) * .5;
wear = ss(6, 4, e) * (1 - line) * ss(.5, .75, wn(u, v, s + 6));
put(o, [.55, .57, .58], Q.k * (.93 + .12 * pk) * (.94 + .1 * str), h, .45 + .14 * Q.n, .12, 1);
for (const d of ah(u, v)) {
const dx = wrapd(x, d.x, S), dy = wrapd(y, d.y, S), q = box(dx, dy, d.w, d.h, 22);
if (q < 14) {
const g = ss(3.4, 1.8, Math.abs(q));
if (q < 0) {
o.h = .66 + .06 * ss(0, -8, q);
const inn = box(dx, dy, d.w - 24, d.h - 24, 12);
o.h -= .1 * ss(3, -3, inn);
for (const sx of [-1, 1]) {
const lx = dx - sx * d.w * .45, la = box(lx, dy - (d.h - 12), 13, 6, 3);
if (la < 0) {
o.h = .95 - .25 * ss(-1.5, 0, la);
over(o, STEEL, .9, 0, 1, .35);
}
for (const sy of [-1, 1]) {
const c = Math.hypot(dx - sx * (d.w - 13), dy - sy * (d.h - 13));
if (c < 5) {
o.h += c < 3.6 ? .06 : -.08;
over(o, STEEL, c < 3.6 ? .9 : 0, 0, 1, .35);
}
}
}
}
else
o.h += .05 * ss(14, 9, q);
o.h -= .4 * g;
cav = Math.max(cav, g, ss(12, 2, Math.abs(q)) * .35);
wear = Math.max(wear, ss(6, 4, Math.abs(q)) * (1 - g) * ss(.45, .7, wn(u, v, s + 7)));
}
}
over(o, BARE, wear * .75, 0, 1, .34);
over(o, DIRT, cl(Math.max(cav, line), 0, 1) * .8, .2, .05, .85);
};
});
const HULL = [[.42, .44, .46], [.35, .37, .39], [.5, .51, .5], [.27, .29, .32], [.4, .37, .33]];
add('rigmachine', 'Dense hull machinery', { g: 3, mm: 4000, dep: 260, tint: [.42, .44, .46], p: [['dense', 'Parts', 60, 260, 5, 170]], sel: [['part', 'Variation', [['a', 'A'], ['b', 'B'], ['c', 'C'], ['d', 'D']]]] }, (P, s) => {
const S = 100, L = [], kind = ['plain', 'ribs', 'grid', 'tank', 'slots', 'round', 'step', 'tankv', 'dome', 'plain'];
const make = (R, x, y, lim, lv) => {
const big = lv === 0, w = big ? 7 + 9 * R() : lv === 1 ? 3 + 5 * R() : 1 + 2.4 * R(), h = big ? 6 + 9 * R() : lv === 1 ? 2.4 + 5 * R() : 1 + 2 * R(), t = kind[Math.floor(R() * kind.length)], b = { x: Math.round(x), y: Math.round(y), w: Math.round(w * 2) / 2, h: Math.round(h * 2) / 2, z: big ? .22 + .18 * R() : lv === 1 ? .42 + .22 * R() : .62 + .33 * R(), t, c: Math.floor(R() * 8), r: R(), pad: 1 };
if (t === 'round' || t === 'dome')
b.w = b.h = Math.min(b.w, b.h);
if (lim && (b.x - b.w < 3 || b.x + b.w > S - 3 || b.y - b.h < 3 || b.y + b.h > S - 3))
return;
L.push(b);
};
const R0 = rng(9100 + s), R1 = rng(9200 + s * 7 + 'abcd'.indexOf(P.part) * 101), N = P.dense;
for (const lv of [0, 1, 1, 2]) {
const m = [4, 7, 7, 14][lv === 0 ? 0 : lv + 1];
for (let i = 0; i < m; i++) {
make(R0, (i + .2 + .6 * R0()) * S / m, (R0() - .5) * 4, false, lv);
make(R0, (R0() - .5) * 4, (i + .2 + .6 * R0()) * S / m, false, lv);
}
}
for (let i = 0; i < N; i++)
make(R1, 4 + 92 * R1(), 4 + 92 * R1(), true, i < N * .14 ? 0 : i < N * .5 ? 1 : 2);
const at = bins(L, S, 40);
return (u, v, o) => {
const x = u * S, y = v * S;
plate(u, v, s);
let h = .08 + .02 * tri(u * 25) * (tri(v * 25) > .1 ? 1 : 0), B = null, D = 0, BX = 0, BY = 0;
for (const b of at(u, v)) {
const dx = wrapd(x, b.x, S), dy = wrapd(y, b.y, S), round = b.t === 'round' || b.t === 'dome', d = round ? Math.hypot(dx, dy) - b.w : box(dx, dy, b.w, b.h, .35);
if (d > 0)
continue;
let z = b.z - .07 * ss(-.45, 0, d);
if (b.t === 'ribs')
z -= .05 * ss(.45, .7, tri(b.w > b.h ? dx * .9 : dy * .9)) * ss(-.5, -.8, d);
else if (b.t === 'grid')
z -= .06 * ss(.75, .9, Math.max(1 - tri(dx * .55), 1 - tri(dy * .55))) * ss(-.4, -.7, d);
else if (b.t === 'tank')
z = b.z - .22 + .24 * dome(dy / b.h * .5) + (Math.abs(Math.abs(dx) - b.w * .6) < .35 ? .035 : 0);
else if (b.t === 'tankv')
z = b.z - .22 + .24 * dome(dx / b.w * .5) + (Math.abs(Math.abs(dy) - b.h * .6) < .35 ? .035 : 0);
else if (b.t === 'slots')
z -= .11 * ss(.4, .7, tri(dy * .8)) * (Math.abs(dx) < b.w - .9 ? 1 : 0) * ss(-.5, -.8, d);
else if (b.t === 'round')
z += (Math.abs(d + b.w * .4) < b.w * .1 ? -.07 : 0) + (d < -b.w * .75 ? .05 : 0);
else if (b.t === 'dome')
z = b.z - .15 + .2 * Math.sqrt(Math.max(0, 1 - (dx * dx + dy * dy) / (b.w * b.w)));
else if (b.t === 'step')
z += box(dx, dy, b.w * .6, b.h * .6, .2) < 0 ? .06 : 0;
else if (Math.abs(b.w > b.h ? dx : dy) < .13)
z -= .05;
if (z > h) {
h = z;
B = b;
D = d;
BX = dx;
BY = dy;
}
}
const c = B ? HULL[B.c < 4 ? 0 : B.c - 3] || HULL[0] : HULL[3], same = c === HULL[0], n = vn(u * 120, v * 120, 120, 120, s + 3), str = vn(u * 150, v * 8, 150, 8, s + 4);
put(o, c, Q.k * (B ? .9 + .2 * B.r : .7) * (.9 + .16 * str), h, .44 + .16 * Q.n, .35, same ? 1 : .35);
if (B) {
over(o, BARE, ss(-.4, -.1, D) * ss(.5, .72, n) * .7, 0, 1, .33);
over(o, DIRT, ss(.5, .2, h) * .35, .3);
}
else
over(o, DIRT, .55, .2, .1, .85);
};
});
add('rigwindows', 'Lit window rows', { g: 3, mm: 24000, dep: 220, tint: [.4, .42, .45], p: [['decks', 'Decks per tile', 4, 40, 2, 8], ['lit', 'Lit', 0, 1, .01, .62]] }, (P, s) => {
const n = P.decks | 0, m = n * 3;
return (u, v, o) => {
const Y = v * n, j = md(Math.floor(Y), n), y = fr(Y), X = u * m, i = md(Math.floor(X), m), x = fr(X);
plate(u, v, s);
const deck = ss(.035, .015, Math.min(y, 1 - y)), pan = ss(.05, .02, Math.min(fr(X / 6 + (j % 2) * .5), 1 - fr(X / 6 + (j % 2) * .5)) * 6), belt = hash(j, 5, s) < .3 && j % 2 === 0;
const blk = hash(Math.floor(i / 4), j, s + 2), has = blk > .24, wide = hash(Math.floor(i / 4), j, s + 6) > .8;
let h = .7 + .06 * (hash(Math.floor((i + (j % 2) * 3) / 6), j, s + 1) - .5) - .3 * deck - .2 * pan + (belt ? .1 * ss(.8, .86, y) : 0);
put(o, [.4, .42, .45], Q.k * (.92 + .14 * hash(Math.floor((i + (j % 2) * 3) / 6), j, s + 4)), h, .46 + .14 * Q.n, .25, 1);
over(o, DIRT, Math.max(deck, pan) * .8, .2, 0, .9);
const d = wide ? box(x * 1.05 - .52, y - .5, .47, .15, .05) : box((x - .5) * .95, y - .5, .27, .17, .06), rim = ss(.07, .04, d) * (d > 0 ? 1 : 0);
if (has && d < .07) {
const lit = hash(i, j, s + 3) < P.lit, w = hash(i, j, s + 8), g = ss(0, -.03, d);
o.h += .1 * rim;
over(o, [.3, .31, .33], rim * .7, .4);
if (d < 0) {
o.h = mix(o.h, .22, g);
const c = w < .72 ? [1, .83, .56] : w < .9 ? [.8, .9, 1] : [1, .68, .38], in1 = .65 + .35 * vn(u * m * 3, v * n * 4, m * 3, n * 4, s + 7), k = lit ? .5 + .5 * in1 : 0;
over(o, lit ? [c[0] * .9, c[1] * .9, c[2] * .9] : [.03, .035, .045], g, 0, 0, .12);
o.e = g * k * (.55 + .45 * hash(i, j, s + 9));
}
}
};
});
add('rigarmour', 'Layered armour plates', { g: 3, mm: 8000, dep: 160, tint: [.47, .49, .5], p: [['rows', 'Rows per tile', 2, 8, 2, 4]] }, (P, s) => {
const n = P.rows | 0, m = 3;
return (u, v, o) => {
const S = 100, H = S / n, Wd = S / m;
plate(u, v, s);
let h = .1, k = .5, e = 9, id = 0;
const Y = v * n, j = Math.floor(Y), y = (fr(Y) - .5) * H, X = u * m + (md(j, 2)) * .5, i = Math.floor(X), x = (fr(X) - .5) * Wd, ii = md(i, m), jj = md(j, n), a = hash(ii, jj, s), cut = 3 + 4 * hash(ii, jj, s + 1);
const oct = (x, y, w, h, c) => Math.max(Math.abs(x) - w, Math.abs(y) - h, (Math.abs(x) + Math.abs(y) - w - h + c) * .7071);
let d = oct(x, y, Wd / 2 - .45, H / 2 - .45, cut);
if (d < 0) {
h = .36 + .14 * a + .08 * ss(0, -1.3, d) + .05 * (y / H);
e = -d;
id = a;
const g = oct(x, y, Wd / 2 - 4, H / 2 - 4, cut * .8);
if (Math.abs(g) < .22)
h -= .04;
}
const Y2 = v * n + .5, j2 = Math.floor(Y2), X2 = u * m + md(j2, 2) * .5 + .25, i2 = Math.floor(X2), b = hash(md(i2, m), md(j2, n), s + 20);
let top = 0;
if (b > .42) {
const x2 = (fr(X2) - .5) * Wd, y2 = (fr(Y2) - .5) * H, d2 = oct(x2, y2, Wd * (.2 + .16 * b), H * .26, 2.4);
if (d2 < 0) {
h = .74 + .16 * ss(0, -1.1, d2);
e = -d2;
id = b * .7;
top = 1;
const cx = Math.abs(x2) - Wd * (.2 + .16 * b) + 2.4, cy = Math.abs(y2) - H * .26 + 2.6, r = Math.hypot(cx, cy);
if (r < .8)
h -= .09 * ss(.8, .6, r);
}
else if (d2 < 1.6)
e = Math.min(e, d2 * 1.2);
}
const n1 = vn(u * 70, v * 70, 70, 70, s + 3), str = vn(u * 120, v * 5, 120, 5, s + 4);
put(o, [.47, .49, .5], Q.k * (.86 + .22 * id) * (.92 + .12 * str), h, .44 + .16 * Q.n, .3, 1);
over(o, BARE, ss(1.3, .5, e) * (d < 0 || top ? 1 : 0) * ss(.5, .74, n1) * .8, 0, 1, .34);
over(o, DIRT, h < .2 ? .8 : ss(1.2, 0, e) * .3, .2, .1, .85);
};
});
add('rigpipes', 'Pipe and conduit runs', { g: 3, mm: 2000, dep: 170, tint: [.45, .46, .46] }, (P, s) => {
const S = 100, R = rng(s + 300), L = [], C = [[.45, .46, .46], [.52, .5, .44], [.3, .32, .35], [.5, .24, .1], [.42, .44, .3]];
let y = 1.5;
while (y < 94) {
const r = [5.6, 2, 3.4, 1.3, 1.3, 4.4, 2.4, 1.6][Math.floor(R() * 8)], g = .5 + 1.4 * R();
if (y + r * 2 > 98.5)
break;
const F = [];
for (let i = 0; i < 2; i++)
F.push(R());
L.push({ y: y + r, r, c: Math.floor(R() * R() * 5), z: .3 + .06 * r + .12 * R(), F, k: R() });
y += r * 2 + g;
}
const box1 = [[22, 30, 9, 6], [70, 74, 7, 8]];
return (u, v, o) => {
const x = u * S, yy = v * S;
plate(u, v, s);
const seam = ss(.6, .3, Math.min(Math.abs(wrapd(x, 0, 50)), 99));
put(o, [.3, .31, .33], Q.k * .8, .08 - .04 * seam, .6, .2, .5);
over(o, DIRT, .45, .2);
for (const p of L) {
const d = wrapd(yy, p.y, S) / p.r;
for (const f of p.F) {
const a = Math.abs(wrapd(x, f * 100, S)), R1 = 1.22;
if (a < p.r * .32 + .5 && Math.abs(d) < R1) {
const h = p.z + .06 - .2 * p.r / 5.6 * (1 - Math.sqrt(1 - (d / R1) ** 2)) * 1.6;
if (h > o.h) {
put(o, STEEL, .8 + .2 * Q.f, h, .38, .9, 0);
over(o, DIRT, ss(.6, 1, Math.abs(d) / R1) * .5, 0);
}
}
}
if (Math.abs(d) < 1) {
const h = p.z - .2 * p.r / 5.6 * (1 - Math.sqrt(1 - d * d)) * 1.6, w = vn(u * 60, v * 60, 60, 60, s + p.y | 0);
if (h > o.h) {
put(o, C[p.c], Q.k * (.75 + .3 * Math.sqrt(1 - d * d)) * (.94 + .1 * p.k), h, .42 + .1 * Q.n, .35, p.c === 0 ? 1 : .2);
over(o, BARE, ss(.72, .85, w) * .6, 0, 1, .35);
over(o, DIRT, ss(.7, 1, Math.abs(d)) * .5, 0);
}
}
else if (Math.abs(d) < 1.5 && o.h < .1)
over(o, [.02, .02, .02], .5 * (1.5 - Math.abs(d)) * 2, 0);
}
for (const cx of [12, 62]) {
const a = Math.abs(wrapd(x, cx, S));
if (a < 1.5 && o.h < .74) {
put(o, [.26, .27, .29], Q.k, .74 - .05 * ss(1.1, 1.5, a), .45, .6, 0);
const b = Math.abs(fr(v * 8) - .5) * 12.5, r = Math.hypot(a, b);
if (r < .9) {
o.h += .05;
over(o, STEEL, .9, 0, 1, .35);
}
}
}
for (const [bx, by, w, h] of box1) {
const dx = wrapd(x, bx + 20, S), dy = wrapd(yy, by, S), d = box(dx, dy, w, h, 1);
if (d < 0) {
put(o, [.45, .46, .46], Q.k, .92 - .08 * ss(-.7, 0, d) - (Math.abs(d + 1.6) < .22 ? .06 : 0), .46, .3, 1);
const r = Math.hypot(Math.abs(dx) - w + 2.8, Math.abs(dy) - h + 2.8);
if (r < .7)
over(o, STEEL, .9, 0, 1, .35);
if (box(dx, dy, w * .45, .8, .3) < 0) {
o.h -= .03;
over(o, [.05, .05, .05], .8, 0);
}
}
}
};
});
add('righangar', 'Hangar and docking-bay trim', { g: 3, mm: 6000, dep: 240, tint: [.5, .52, .54], sel: [['strip', 'Warning stripes', [['on', 'On'], ['off', 'Off']]]] }, (P, s) => (u, v, o) => {
const y = fr(v * 2) * 100, x = u * 200, n1 = vn(u * 80, v * 80, 80, 80, s + 3);
plate(u, v, s);
put(o, [.5, .52, .54], Q.k, .55, .45 + .14 * Q.n, .25, 1);
const line = a => ss(1, .5, Math.abs(y - a));
if (y < 14) {
const a = Math.abs(fr(u * 4) - .5) * 50, d = Math.max(Math.abs(y - 7) - 2.6, a - 21.5), tr = ss(1.6, .6, Math.max(Math.abs(y - 7) - 3.8, a - 22.8));
o.h = .8 - .4 * tr;
if (d < 0) {
o.h = .5;
over(o, [.86, .95, 1], ss(0, -.5, d), 0, 0, .2);
o.e = ss(0, -.6, d) * (.86 + .14 * tri(u * 120));
}
else
over(o, DIRT, tr * .5, .2);
}
else if (y < 28) {
o.h = .68;
if (P.strip !== 'off') {
const st = ss(.47, .53, tri(u * 14 + y * .0714)), w = ss(.62, .72, n1 * .6 + Q.n * .5);
over(o, st > .5 ? [.86, .6, .06] : [.035, .035, .038], 1 - w, 0, 0, .55);
}
}
else if (y < 82) {
const c = Math.abs(fr(u * 6) - .5) * 33.3, b = ss(5.6, 4.4, c), taper = ss(28, 34, y) * ss(82, 76, y);
if (b > 0)
o.h = mix(.3, .7 + .25 * taper, b);
if (b < 1 && c > 5.6) {
const rb = tri(y / 4.5);
o.h = .26 + .1 * ss(.35, .6, rb);
o.r *= .72;
o.g *= .72;
o.b *= .72;
over(o, DIRT, .3 + .4 * ss(.4, .1, rb), .4);
}
const r = Math.hypot(c, Math.abs(y - 55) - 14);
if (r < 1.7) {
o.h += r < 1.3 ? .05 : -.05;
over(o, STEEL, r < 1.3 ? .9 : 0, 0, 1, .35);
}
over(o, BARE, ss(1.2, .3, Math.abs(c - 4.3)) * ss(.5, .72, n1) * .8, 0, 1, .33);
}
else {
const g = Math.abs(y - 91), ch = ss(3, 2.2, g);
o.h = .74 - .56 * ch + (g < .9 ? .2 : 0);
over(o, DIRT, ch * .75, .1);
over(o, STEEL, g < .9 ? .9 : ss(1, .3, Math.abs(g - 3.4)) * ss(.45, .7, n1), 0, 1, .3);
}
const sm = Math.max(line(14), line(28), line(82), ss(1, .5, Math.min(y, 100 - y)));
o.h -= .3 * sm * (o.e > 0 ? 0 : 1);
over(o, DIRT, sm * .8, .1, 0, .9);
});
add('rigcarapace', 'Overlapping carapace plates', { g: 14, mm: 120, dep: 6, tint: [.2, .15, .1], p: [['rows', 'Rows per tile', 4, 10, 2, 6]] }, (P, s) => {
const n = P.rows | 0, m = 3;
return (u, v, o) => {
const Y = v * n;
let X = 0, t = 0, hit = 0, id = 0, edge = 0, jj = Math.floor(Y) - 2;
for (let j = jj; j <= jj + 3 && !hit; j++) {
const cx = u * m + md(j, 2) * .5, i = Math.floor(cx), x = (cx - i - .5) * 2, wv = (vn(u * 24, v * 24, 24, 24, s + 5) - .5) * .06, low = 1.03 + .7 * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(x), 2.4))) + wv, y = Y - j;
if (y < low && y >= 0) {
hit = 1;
X = x;
t = y / low;
edge = low - y;
id = hash(md(i, m), md(j, n), s);
}
}
const grow = tri(t * 9 + Math.abs(X) * 1.4), n1 = fbm(u, v, 10, 4, s + 1), keel = Math.exp(-X * X * 14), pore = vn(u * 130, v * 130, 130, 130, s + 2), lip = ss(0, .07, edge);
const h = .1 + .62 * t * lip + .16 * keel * t + .03 * grow * t + .1 * dome(X * .48) + .025 * n1;
put(o, [.2, .15, .1], (.55 + .75 * t) * (.85 + .3 * n1) * (.9 + .14 * grow) * (.85 + .3 * id), h * (.4 + .6 * lip), .3 + .2 * (1 - t) + .12 * n1, 0, 1);
over(o, [.5, .36, .2], ss(.2, .04, edge) * lip * .65, .2, 0, .4);
over(o, [.06, .16, .14], ss(.45, .8, t) * .3 * (1 - keel) * n1, .5);
over(o, DIRT, ss(.4, .05, t) * .75, 0, 0, .8);
if (pore > .86)
o.h -= .02;
};
});
add('rigsinew', 'Ribbed sinew and tendon', { g: 14, mm: 80, dep: 4, tint: [.62, .3, .25], p: [['cords', 'Cords per tile', 3, 10, 1, 5]] }, (P, s) => {
const n = P.cords | 0;
return (u, v, o) => {
const w = (fbm(u, v, 3, 2, s) - .5) * .9, r = v * n + w, i = md(Math.floor(r), n), c = fr(r) - .5, d = dome(c * .96), a = Math.asin(cl(c * 1.92, -1, 1)) / PI, fib = vn(u * 9, r * 26, 9, 26 * n, s + 2), f2 = vn(u * 26, r * 60, 26, 60 * n, s + 3), K = 12 + (i % 3) * 3, rb = Math.pow(tri(u * K + Math.abs(a) * .9 + hash(i, 1, s)), .6), n1 = fbm(u, v, 7, 3, s + 4);
const h = .1 + d * (.55 + .16 * rb) + .1 * fib * d + .03 * f2;
put(o, [.62, .3, .25], (.62 + .35 * fib + .15 * f2) * (.75 + .3 * rb), h, .3 + .16 * (1 - fib), 0, 1);
over(o, [.84, .73, .6], cl((fib - .45) * 1.6 + (n1 - .5) * .8, 0, 1) * d * .75, .15, 0, .28);
over(o, [.16, .02, .02], ss(.55, .1, d) * .85, .1, 0, .2);
};
});
add('rigflesh', 'Veined wet flesh, glowing veins', { g: 14, mm: 100, dep: 5, tint: [.42, .12, .13], p: [['veins', 'Veins', 3, 9, 1, 5]] }, (P, s) => {
const n = P.veins | 0;
return (u, v, o) => {
const wx = (fbm(u, v, 5, 3, s) - .5) * .28, wy = (fbm(u, v, 5, 3, s + 9) - .5) * .28;
vo((u + wx) * n, (v + wy) * n, n, n, s + 1, .9);
const a = W.e, th = .1 + .08 * vn(u * 7, v * 7, 7, 7, s + 2), v1 = ss(th, th * .15, a);
vo((u + wx * .7) * n * 3, (v + wy * .7) * n * 3, n * 3, n * 3, s + 3, .9);
const v2 = ss(.09, .01, W.e) * ss(.42, .62, fbm(u, v, 6, 2, s + 4));
vo(u * 34, v * 34, 34, 34, s + 6, .9);
const lump = dome(cl(W.d1, 0, 1) * .55), n1 = fbm(u, v, 6, 4, s + 5), f = vn(u * 160, v * 160, 160, 160, s + 7), vv = Math.max(v1, v2 * .7);
put(o, [.42, .12, .13], .6 + .4 * lump * n1 + .35 * n1, .2 + .24 * n1 + .1 * lump * (1 - vv) + .34 * Math.sqrt(vv) + .012 * f, .14 + .14 * n1 + .08 * (1 - lump), 0, 1);
over(o, [.2, .03, .06], ss(.3, 0, a) * .4 * (1 - v1), .4);
over(o, [.95, .42, .12], vv * .8, 0, 0, .16);
o.e = Math.pow(vv, 1.6) * (.6 + .4 * vn(u * 12, v * 12, 12, 12, s + 8));
};
});
add('rigbone', 'Bone, pores and cracks', { g: 14, mm: 80, dep: 2, tint: [.8, .74, .61], p: [['age', 'Age', 0, 1, .01, .5]] }, (P, s) => (u, v, o) => {
const n1 = fbm(u, v, 5, 4, s), n2 = fbm(u, v, 24, 3, s + 1), fib = vn(u * 90, v * 7, 90, 7, s + 2), wx = (fbm(u, v, 8, 3, s + 3) - .5) * .12;
vo(u * 60, v * 30, 60, 30, s + 4, .95);
const clus = ss(.4, .62, fbm(u, v, 4, 2, s + 5)), big = hash(W.id, 1, s), pore = big > .35 ? ss(.3 * big + .06, .04, W.d1) * clus : 0;
vo((u + wx) * 9, (v + wx * .5) * 2, 9, 2, s + 6, .9);
const cr = ss(.045, .008, W.e) * ss(.42 - .2 * P.age, .62 - .2 * P.age, fbm(u, v, 5, 2, s + 7)), near = ss(.22, 0, W.e) * cr;
put(o, [.8, .74, .61], .8 + .16 * n1 + .1 * fib, .7 + .16 * n1 + .05 * n2 + .03 * fib - .5 * pore - .55 * cr, .5 + .2 * n2, 0, 1);
over(o, [.45, .33, .2], ss(.5, .85, n1 + .1 * n2) * P.age * .55, .3, 0, .7);
over(o, [.16, .1, .06], Math.max(pore * .85, cr * .95), 0, 0, .9);
});
add('rigspines', 'Rows of small spines', { g: 14, mm: 40, dep: 5, tint: [.24, .18, .16], p: [['rows', 'Rows per tile', 4, 14, 2, 8]] }, (P, s) => {
const n = P.rows | 0;
return (u, v, o) => {
const n1 = fbm(u, v, 12, 3, s);
vo(u * 70, v * 70, 70, 70, s + 1, .8);
const skin = ss(.02, .3, W.e);
let h = .1 + .06 * skin + .06 * n1, t = 0, side = 0, base = 9;
const Y = v * n;
for (let j = Math.floor(Y) - 1; j <= Math.floor(Y); j++) {
const cx = u * n + md(j, 2) * .5, i = Math.floor(cx), id = hash(md(i, n), md(j, n), s + 2), x = cx - i - .5 - (id - .5) * .2, y = (Y - j - .22) / (1.05 + .2 * id);
base = Math.min(base, Math.hypot(x, (y - .08) * 1.1));
if (y > -.12 && y < 1) {
const w = .27 * Math.pow(1 - Math.max(0, y), .8), q = Math.abs(x) / w;
if (q < 1) {
const z = (.26 + .66 * Math.pow(Math.max(0, y), .75)) * ss(-.12, .06, y) - .2 * w / .27 * q * q;
if (z > h) {
h = z;
t = Math.max(.01, y);
side = q;
}
}
}
}
if (t > 0) {
put(o, [.24, .18, .16], .8 + .4 * t + .15 * n1, h, .32 + .12 * n1, 0, 1);
over(o, [.86, .78, .62], ss(.3, .95, t) * .9, .1, 0, .26);
over(o, DIRT, ss(.7, 1, side) * .4, .2);
}
else {
put(o, [.24, .18, .16], .62 + .3 * skin + .2 * n1, h + .1 * ss(.42, .25, base), .5, 0, 1);
over(o, [.32, .09, .08], ss(.5, .25, base) * .5, .2);
over(o, DIRT, (1 - skin) * .5, .3);
}
};
});
add('rigsuckers', 'Rows of suckers', { g: 14, mm: 120, dep: 7, tint: [.46, .2, .24], p: [['rows', 'Rows per tile', 2, 8, 2, 4]] }, (P, s) => {
const n = P.rows | 0;
return (u, v, o) => {
const n1 = fbm(u, v, 9, 4, s), f = vn(u * 90, v * 90, 90, 90, s + 1), Y = v * n, j = Math.floor(Y), cx = u * n + md(j, 2) * .5, i = Math.floor(cx), id = hash(md(i, n), md(j, n), s + 2), R = .34 + .09 * id, x = cx - i - .5, y = Y - j - .5, r = Math.hypot(x, y * (1 + .06 * (id - .5))) / R, an = Math.atan2(y, x) / TAU;
let wr = Math.pow(1 - Math.abs(vn(u * 20, v * 44, 20, 44, s + 3) * 2 - 1), 4);
put(o, [.46, .2, .24], .65 + .4 * n1, .22 + .1 * n1 - .05 * wr + .1 * ss(1.35, 1, r), .26 + .2 * n1, 0, 1);
over(o, [.7, .42, .36], ss(.55, .75, f) * .3, .3);
if (r < 1.12) {
const rim = Math.exp(-Math.pow((r - .82) / .16, 2)), rad = tri(an * 22), cup = ss(.74, .2, r);
o.h = .34 + .56 * rim + .05 * rad * rim * ss(.95, .7, r) - .28 * cup + .02 * n1;
over(o, [.86, .66, .56], ss(1.12, .95, r) * (.65 + .3 * rad), .1, 0, .24);
over(o, [.3, .08, .1], cup * .85, .2, 0, .2);
}
else
over(o, [.14, .04, .05], ss(1.3, 1.12, r) * .5, .1);
};
});
const curves = (L, n) => {
const B = Array.from({ length: n * n }, () => []), far = .06;
for (const g of L) {
const x0 = Math.floor((Math.min(g[0], g[2]) - far) * n), x1 = Math.floor((Math.max(g[0], g[2]) + far) * n), y0 = Math.floor((Math.min(g[1], g[3]) - far) * n), y1 = Math.floor((Math.max(g[1], g[3]) + far) * n);
for (let y = y0; y <= y1; y++)
for (let x = x0; x <= x1; x++) {
const ox = Math.floor(x / n), oy = Math.floor(y / n);
B[md(y, n) * n + md(x, n)].push([g[0] - ox, g[1] - oy, g[2] - ox, g[3] - oy, g[4], g[5]]);
}
}
return (u, v) => {
let m = far;
for (const g of B[Math.min(n - 1, v * n | 0) * n + Math.min(n - 1, u * n | 0)]) {
const ax = g[2] - g[0], ay = g[3] - g[1], t = cl(((u - g[0]) * ax + (v - g[1]) * ay) / (ax * ax + ay * ay + 1e-12), 0, 1), d = Math.hypot(u - g[0] - ax * t, v - g[1] - ay * t) - mix(g[4], g[5], t);
if (d < m)
m = d;
}
return m;
};
};
add('rigscroll', 'Engraved scrollwork', { g: 3, mm: 80, dep: .5, tint: [.7, .69, .66], sel: [['metal', 'Metal', [['steel', 'Steel'], ['brass', 'Brass']]]] }, (P, s) => {
const L = [], line = (pts, w) => {
for (let i = 1; i < pts.length; i++)
L.push([pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], w(( i - 1) / (pts.length - 1)), w(i / (pts.length - 1))]);
};
const scroll = (cx, cy, R, a0, dir, turns) => {
const at = t => {
const r = R * Math.pow(1 - t, 1.15) + R * .05, a = a0 + dir * t * turns * TAU;
return [cx + r * Math.cos(a), cy + r * Math.sin(a), a, r];
}, pts = [];
for (let i = 0; i <= 90; i++)
pts.push(at(i / 90));
line(pts, t => .0078 * (1 - .6 * t));
const e = pts[90];
line([[e[0], e[1]], [e[0] + .002, e[1]]], () => .011);
for (let k = 0; k < 12; k++) {
const t = .02 + k * .058, p = at(t), l = p[3] * (.62 - .015 * k), q = [], sw = p[2] + dir * PI * .5;
for (let i = 0; i <= 14; i++) {
const f = i / 14, a = p[2] - dir * (.35 + 1.25 * f), rr = l * Math.sin(f * PI * .62);
q.push([p[0] + rr * Math.cos(a) * .9, p[1] + rr * Math.sin(a) * .9]);
}
line(q, f => .0125 * Math.sin(Math.min(1, f * .95 + .05) * PI) * (l / .11) + .0008);
}
return at(0);
};
const ends = [];
for (const [x, y, d] of [[.25, .25, 1], [.75, .25, -1], [.25, .75, -1], [.75, .75, 1]])
ends.push([scroll(x, y, .19, d > 0 ? PI : 0, d, 2.1), d]);
for (const [e, d] of ends) {
const q = [], x1 = e[0] - d * .066, y1 = e[1] - .25 * 1;
for (let i = 0; i <= 24; i++) {
const f = i / 24;
q.push([e[0] + (x1 - e[0]) * Math.sin(f * PI), e[1] - .5 * f]);
}
line(q, f => .0055 + .004 * Math.sin(f * PI));
}
for (const [x, y] of [[.5, .5], [0, 0], [.5, 0], [0, .5]])
for (let k = 0; k < 6; k++) {
const a = k * TAU / 6 + PI / 6, q = [];
for (let i = 0; i <= 8; i++)
q.push([x + Math.cos(a) * (.01 + .052 * i / 8), y + Math.sin(a) * (.01 + .052 * i / 8)]);
line(q, f => .012 * Math.sin(f * PI) + .001);
}
const dist = curves(L, 48), c0 = P.metal === 'brass' ? [.76, .58, .28] : [.7, .69, .66];
return (u, v, o) => {
const d = dist(u, v), cut = ss(.0012, -.0022, d), n1 = fbm(u, v, 6, 3, s), br = vn(u * 8, v * 420, 8, 420, s + 1);
vo(u * 150, v * 150, 150, 150, s + 2, .7);
const far = ss(.012, .02, d), dot = ss(.36, .2, W.d1) * far;
put(o, c0, .9 + .1 * br + .08 * (n1 - .5), .86 - .72 * cut - .16 * dot + .01 * br, .22 + .1 * br + .1 * n1, 1, 1);
over(o, [.05, .045, .04], cut * .82 + dot * .55, 0, .4, .6);
};
});
add('rigrunes', 'Sign band, glowing', { g: 3, mm: 90, dep: 1.2, tint: [.3, .31, .34], p: [['bands', 'Bands per tile', 1, 3, 1, 2]] }, (P, s) => {
const G = [{ a: [[.5, .55, .34, -.12, .55], [.5, .55, .17, .3, 1.02]], l: [[.16, .12, .5, .12]], d: [[.8, .14, .05]] }, { l: [[.2, .1, .2, .62], [.2, .62, .55, .62], [.55, .62, .55, .34], [.8, .3, .8, .92], [.8, .92, .36, .92]], d: [[.5, .1, .05]] }, { a: [[.36, .72, .2, .1, .88]], l: [[.3, .1, .3, .36], [.56, .1, .56, .5], [.82, .1, .82, .66]], d: [[.36, .72, .05]] }, { l: [[.84, .1, .36, .4], [.36, .4, .84, .7], [.12, .14, .12, .66], [.4, .94, .88, .94]], d: [[.8, .4, .05], [.14, .92, .05]] },
{ a: [[.42, .5, .36, .16, .84]], d: [[.5, .28, .05], [.62, .5, .05], [.5, .72, .05]], l: [[.86, .16, .86, .44], [.86, .6, .86, .84]] }, { l: [[.5, .06, .86, .4], [.86, .4, .6, .66], [.4, .66, .14, .4], [.14, .4, .32, .22], [.5, .34, .5, .94]], d: [[.24, .88, .05], [.76, .88, .05]] }, { a: [[.7, .26, .17, -.4, .42]], l: [[.52, .4, .2, .4], [.2, .4, .2, .66], [.2, .66, .66, .66], [.66, .66, .66, .94]], d: [[.24, .16, .05], [.38, .9, .05]] }, { a: [[.5, .3, .22, .55, .95], [.5, .3, .4, .56, .94]], l: [[.24, .5, .24, .92], [.24, .92, .76, .7], [.76, .7, .76, .5]], d: [[.5, .56, .05]] }];
const n = P.bands | 0, m = n * 4, L = [], w = .0034 * 4 / m * 2, R = rng(s + 70), ord = [];
for (let i = 0; i < n * m; i++)
ord.push((i * 3 + Math.floor(i / 8)) % 8);
for (let j = 0; j < n; j++)
for (let i = 0; i < m; i++) {
const g = G[ord[j * m + i]], sx = .7 / m, X = x => (i + .5) / m + (x - .5) * sx, Y = y => (j + .5) / n + (y - .5) * sx * 1.25;
for (const [x, y, r, a, b] of g.a || []) {
let q = null;
for (let k = 0; k <= 22; k++) {
const t = (a + (b - a) * k / 22) * TAU, p = [X(x + r * Math.cos(t)), Y(y + r * Math.sin(t))];
if (q)
L.push([...q, ...p, w, w]);
q = p;
}
}
for (const [x, y, x1, y1] of g.l || [])
L.push([X(x), Y(y), X(x1), Y(y1), w, w * .55]);
for (const [x, y, r] of g.d || [])
L.push([X(x), Y(y), X(x) + 1e-4, Y(y), r * sx, r * sx]);
}
const dist = curves(L, 40);
return (u, v, o) => {
const d = dist(u, v), y = Math.abs(fr(v * n) - .5), n1 = fbm(u, v, 7, 4, s), br = vn(u * 6, v * 380, 6, 380, s + 1), f = vn(u * 200, v * 200, 200, 200, s + 2);
const inn = ss(.34, .325, y), rail = ss(.012, .007, Math.abs(y - .36)) + ss(.009, .005, Math.abs(y - .415)), cut = ss(.0012, -.0016, d), halo = Math.exp(-Math.max(0, d) * 95);
put(o, [.3, .31, .34], (.78 + .3 * n1 + .12 * br) * (1 - .18 * inn), .8 - .1 * inn - .3 * cl(rail, 0, 1) - .55 * cut + .015 * f, .34 + .16 * n1 + .08 * inn, .95, 1);
over(o, DIRT, cl(rail, 0, 1) * .7, 0, .3, .7);
over(o, [.55, .95, 1], cut, 0, 0, .3);
o.e = cl(cut + halo * .13 * inn, 0, 1);
};
});
add('rigblade', 'Blade, fuller and ground edge', { g: 3, mm: 50, dep: 2.4, tint: [.72, .73, .75] }, (P, s) => (u, v, o) => {
const y = Math.abs(v - .5) * 2, n1 = fbm(u, v, 4, 3, s), f = vn(u * 120, v * 120, 120, 120, s + 4), al = vn(u * 5, v * 460, 5, 460, s + 1), ac = vn(u * 420, v * 6, 420, 6, s + 2);
const full = y < .3 ? Math.sqrt(Math.max(0, 1 - (y / .3) ** 2)) : 0, bev = ss(.62, 1, y), step = ss(.6, .625, y), hone = ss(.93, .945, y);
let h = .82 - .42 * full + (y > .3 && y < .36 ? .05 * Math.sin((y - .3) / .06 * PI) : 0);
if (y > .62)
h = .82 - .62 * Math.pow((y - .62) / .38, 1.1) - .12 * ss(.93, 1, y);
const gr = step > .5 ? ac : al;
h += .006 * gr;
put(o, [.72, .73, .75], .84 + .14 * gr + .08 * (n1 - .5) + .1 * step, h, (full > 0 ? .3 : step > .5 ? .2 : .26) + .14 * gr * (step > .5 ? .8 : 1) - .1 * hone, 1, 1);
over(o, [.3, .27, .24], full * .22 * n1, .5, .9, .4);
over(o, [.4, .33, .27], ss(.66, .8, fbm(u, v, 9, 3, s + 6)) * (1 - step) * .35, .3, .8, .5);
});
add('rigblued', 'Gun finish: polished blue', { g: 3, mm: 50, dep: .015, tint: [.075, .09, .15] }, (P, s) => (u, v, o) => {
const n1 = fbm(u, v, 3, 4, s), al = vn(u * 12, v * 640, 12, 640, s + 1) * .5 + vn(u * 30, v * 1000, 30, 1000, s + 2) * .5, sp = vn(u * 170, v * 170, 170, 170, s + 3);
put(o, [.075, .09, .15], .95 + .12 * al + .5 * (n1 - .5), .5 + .4 * (al - .5), .19 + .08 * al + .1 * n1, 1, 1);
over(o, [.2, .12, .14], ss(.55, .75, n1) * .3, .3);
over(o, [.3, .3, .32], sp > .95 ? .5 : 0, 0, 1, .3);
});
add('rigphos', 'Gun finish: phosphate grey', { g: 3, mm: 50, dep: .06, tint: [.27, .28, .27] }, (P, s) => (u, v, o) => {
vo(u * 230, v * 230, 230, 230, s, 1);
const cr = hash(W.id, 1, s), n1 = fbm(u, v, 4, 4, s + 1), f = fbm(u, v, 90, 3, s + 2);
put(o, [.27, .28, .27], .72 + .28 * cr + .3 * (n1 - .5) + .2 * (f - .5), .3 + .4 * cr + .2 * f, .7 + .12 * cr, .6, 1);
over(o, [.12, .125, .12], ss(.55, .8, n1) * .3, .5, .6, .6);
});
add('rigceramic', 'Gun finish: ceramic coat', { g: 3, mm: 50, dep: .05, tint: [.43, .37, .27] }, (P, s) => (u, v, o) => {
const p1 = fbm(u, v, 150, 3, s), n1 = fbm(u, v, 3, 3, s + 1), sp = vn(u * 400, v * 400, 400, 400, s + 2);
put(o, [.43, .37, .27], .92 + .08 * n1 + .1 * (sp - .5) + .05 * (p1 - .5), .3 + .6 * p1 + .08 * sp, .56 + .1 * p1, .05, 1);
});
add('rigwear', 'Edge-wear layer', { g: 3, mm: 500, dep: .4, tint: [.12, .13, .14], p: [['worn', 'Worn', 0, 1, .01, .5]] }, (P, s) => {
const R = rng(s + 11), L = [];
for (let i = 0; i < 130; i++) {
const x = R(), y = R(), a = R() < .7 ? (R() - .5) * .5 : R() * PI, l = .02 + .16 * R() * R(), w = .0003 + .0009 * R();
let q = [x, y];
for (let k = 1; k <= 5; k++) {
const p = [x + Math.cos(a + .04 * k) * l * k / 5, y + Math.sin(a + .04 * k) * l * k / 5];
L.push([...q, ...p, w * Math.sin(k * .55), w * Math.sin((k + 1) * .5)]);
q = p;
}
}
const dist = curves(L, 32);
return (u, v, o) => {
const n1 = fbm(u, v, 4, 5, s), n2 = fbm(u, v, 22, 4, s + 1);
vo(u * 46 + n2 * .8, v * 46 + n1 * .8, 46, 46, s + 2, 1);
const chip = hash(W.id, 1, s) > .55 ? ss(.55, .1, W.d1 + (n2 - .5) * .6) : 0, sc = ss(.0009, -.0002, dist(u, v)), fine = vn(u * 260, v * 260, 260, 260, s + 3);
const f = cl(.1 + .62 * n1 + .28 * (n2 - .5) + .32 * chip * ss(.35, .6, n1) + .5 * sc + .04 * (fine - .5), 0, 1), w = ss(1 - P.worn * .94 - .02, 1 - P.worn * .94 + .02, f);
put(o, [.12, .13, .14], .9 + .2 * n2, .7 - .5 * w + .05 * fine, .5 + .1 * n2, .1, 1);
over(o, BARE, w * (.8 + .2 * fine), 0, 1, .32);
o.w = f;
};
});
const run = (id, N, P, s, y0, y1, extra) => {
const px = REG[id](P, s, N), n = (y1 - y0) * N, M = { alb: new Float32Array(n * 3), h: new Float32Array(n), r: new Float32Array(n), m: new Float32Array(n), e: new Float32Array(n), t: new Float32Array(n) }, o = { r: 0, g: 0, b: 0, h: 0, ro: .9, m: 0, e: 0, t: 1, w: 0 };
if (extra)
M.w = new Float32Array(n);
for (let y = y0, i = 0; y < y1; y++)
for (let x = 0; x < N; x++, i++) {
o.e = o.w = 0;
px((x + .5) / N, (y + .5) / N, o);
M.alb[i * 3] = cl(o.r, 0, 1);
M.alb[i * 3 + 1] = cl(o.g, 0, 1);
M.alb[i * 3 + 2] = cl(o.b, 0, 1);
M.h[i] = o.h;
M.r[i] = cl(o.ro, .03, 1);
M.m[i] = cl(o.m, 0, 1);
M.e[i] = cl(o.e, 0, 1);
M.t[i] = cl(o.t, 0, 1);
if (extra)
M.w[i] = o.w;
}
return M;
};
const was = self.onmessage;
self.onmessage = e => {
const m = e.data;
if (!m || m.type !== 'gen' || !NAMES.has(m.preset))
return was.call(self, e);
try {
const M = run(m.preset, m.N, m.P, m.seed, m.y0, m.y1);
postMessage({ id: m.id, ...M, nup: null, img: false }, [M.alb.buffer, M.h.buffer, M.r.buffer, M.m.buffer, M.e.buffer, M.t.buffer]);
}
catch (err) {
postMessage({ id: m.id, error: String(err && err.message || err) });
}
};
T.rig = { names: [...NAMES], run, has: id => NAMES.has(id),
depth: id => NAMES.has(id) ? META.find(m => m.id === id).look.depth : .05,
shade(id, occ) {
if (!NAMES.has(id))
return occ;
const k = Math.min(1.5, .12 + META.find(m => m.id === id).look.depth * 14);
for (let i = 0; i < occ.length; i++)
occ[i] = (1 - Math.exp(-occ[i] * k)) / 2.2;
return occ;
} };
};
const PTG_ALL = { src: () => `(${PTG_MAKE.toString()})(self,(m,t)=>postMessage(m,t||[])).more(${PTG_RIG.toString()});`, make: (port, post) => PTG_MAKE(port, post).more(PTG_RIG) };
if (typeof PTG !== 'undefined' && PTG.more)
PTG.more(PTG_RIG);
const PE_MATLIB = (() => {
const G = { M: 'Metal', S: 'Stone and masonry', W: 'Wood', P: 'Plastic and rubber', C: 'Glass and gems', L: 'Liquid, ice and snow', F: 'Fabric and leather', N: 'Ground and plants', O: 'Organic', X: 'Paint and special', R: 'Roads and paving',
B: 'Walls and roofs', I: 'Interior finishes', A: 'Skin and creatures', V: 'Vehicles and armour', K: 'Spacecraft', T: 'Rig and hull detail' };
const defaults = { metal: 0, rough: .5, ior: 1.5, spec: 1, coat: 0, coatRough: .06, sheen: 0, sheenColor: '#ffffff', sss: 0, sssColor: '#ffffff', trans: 0, absorb: '#ffffff', depth: 1, disp: 0, thin: 0,
emit: '#000000', glow: 0, emitMask: 0, aniso: 0, film: 0, filmNm: 380, pattern: 'none', scale: 1, amount: .5, variant: 0, bump: .5, color2: '#808080', rough2: -1, metal2: -1, ptg: '', ptgP: null, ptgIso: 0, ptgAuto: 1, ptgMetal: -1, ptgTint: 0, ptgPuddle: 0,
layer: 0, layColor: '#d08030', layThick: .6, layRough: .05, layMilk: 0, layUneven: .3, lob2: 0, lobRough: .5, edge: '#ffffff', shade: 'Normal', mixWith: 'None', mixHow: 'Patches', mixAmt: .5, mixSize: 1, mixSoft: .15, move: 'Still', moveAmt: .5, moveSpeed: 1, raise: 0, dissolve: 0, disColor: '#ff7a18', disSize: 1, heat: 0, rim: 0, rimColor: '#40b0ff', micro: 0, retro: 0, backOn: false, backColor: '#c8402a', noRepeat: false, decal: 'None', decColor: '#f2c21a', decSize: 1, decWear: .15, toonSteps: 3, toonInk: .5, roomsLit: .55, strands: 0, strLen: .35, strCurl: .2, strDroop: .7, strWide: 1,
density: 1000, friction: .5, bounce: .3, frictionRule: 'average', bounceRule: 'average', hit: 'concrete' };
const list = [];
const M = (id, name, g, color, o) => list.push({ id, name, group: G[g], color, ...o });
M('metal.steel', 'Steel (brushed)', 'M', '#c4c6c7', { metal: 1, rough: .34, aniso: .55, pattern: 'brushed', amount: .5, bump: .3, density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('stone.concrete', 'Concrete', 'S', '#a09e98', { rough: .9, pattern: 'speckle', color2: '#6c6a66', amount: .3, bump: .55, ptg: 'formwork', density: 2400, friction: .9, bounce: .15 });
M('wood.oak', 'Oak', 'W', '#b98f5a', { rough: .62, pattern: 'wood', color2: '#7d5b36', amount: .65, bump: .35, ptg: 'floorboards', density: 750, friction: .6, bounce: .3, hit: 'wood' });
M('glass.window', 'Window glass', 'C', '#ffffff', { rough: 0, ior: 1.52, trans: 1, absorb: '#f1f9f5', depth: 2, density: 2500, friction: .4, bounce: .6, hit: 'glass' });
M('plastic.abs', 'Plastic, glossy (ABS)', 'P', '#c9242b', { rough: .22, ior: 1.53, density: 1050, friction: .45, bounce: .5, hit: 'plastic' });
M('metal.aluminium', 'Aluminium (brushed)', 'M', '#f5f6f6', { metal: 1, rough: .3, aniso: .5, pattern: 'brushed', amount: .4, bump: .25, density: 2700, friction: .45, bounce: .35, hit: 'metal' });
M('stone.brick', 'Red brick', 'S', '#9a4b36', { rough: .92, pattern: 'brick', color2: '#b7b0a2', rough2: .96, bump: .8, ptg: 'brickwall', density: 1900, friction: .8, bounce: .15 });
M('rubber.tyre', 'Rubber (tyre)', 'P', '#1c1c1d', { rough: .82, ior: 1.52, pattern: 'pitted', amount: .2, scale: 1.5, bump: .3, ptg: 'tyre', density: 1150, friction: 1, bounce: .7, hit: 'rubber' });
M('liquid.water', 'Water', 'L', '#ffffff', { rough: 0, ior: 1.333, trans: 1, absorb: '#e3f5f9', depth: 2, pattern: 'ripples', bump: .25, density: 1000, friction: .05, bounce: 0, hit: 'water' });
M('wood.pine', 'Pine', 'W', '#e0bd82', { rough: .66, pattern: 'wood', color2: '#b98c50', scale: .7, amount: .55, bump: .3, ptg: 'floorboards', ptgP: { wood: 'pine', gloss: .2 }, density: 500, friction: .6, bounce: .3, hit: 'wood' });
M('metal.stainless', 'Stainless steel (polished)', 'M', '#cfcdc9', { metal: 1, rough: .1, density: 8000, friction: .5, bounce: .4, hit: 'metal' });
M('stone.asphalt', 'Asphalt', 'S', '#39393b', { rough: .93, pattern: 'speckle', color2: '#77777a', amount: .35, scale: 1.8, bump: .7, ptg: 'blackice', ptgP: { cover: 0, rime: 0 }, ptgIso: 1, density: 2300, friction: .9, bounce: .1 });
M('plastic.pp', 'Plastic, matte (polypropylene)', 'P', '#2f66ad', { rough: .58, ior: 1.49, pattern: 'pitted', amount: .1, scale: 2.5, bump: .15, density: 905, friction: .4, bounce: .45, hit: 'plastic' });
M('fabric.cotton', 'Cotton', 'F', '#e8e4dc', { rough: .92, sheen: .35, pattern: 'weave', color2: '#d8d3c8', bump: .5, ptg: 'burlap', ptgP: { cloth: 'canvas', threads: 36, gaps: .1, fuzz: .35 }, ptgTint: 1, density: 500, friction: .6, bounce: .1, hit: 'cloth' });
M('fabric.leather', 'Leather', 'F', '#6e4024', { rough: .52, coat: .12, coatRough: .3, pattern: 'leather', color2: '#3c2212', amount: .5, bump: .3, ptg: 'leather', ptgP: { stitch: 'no' }, ptgIso: 1, density: 860, friction: .6, bounce: .2, hit: 'cloth' });
M('organic.paper', 'Paper', 'O', '#f2f0e8', { rough: .93, sss: .35, sssColor: '#fff6e4', pattern: 'pitted', amount: .08, scale: 3, bump: .12, density: 800, friction: .5, bounce: .1, hit: 'cloth' });
M('stone.ceramic_tile', 'Ceramic tile (glazed)', 'S', '#f1efe8', { rough: .07, ior: 1.52, pattern: 'tiles', color2: '#989389', rough2: .9, bump: .6, ptg: 'tiles', density: 2300, friction: .5, bounce: .3, hit: 'ceramic' });
M('metal.copper', 'Copper', 'M', '#fad0c0', { metal: 1, rough: .2, density: 8960, friction: .5, bounce: .35, hit: 'metal' });
M('ground.sand', 'Sand', 'N', '#d3bb8e', { rough: .93, pattern: 'grains', color2: '#a98d62', amount: .4, bump: .5, ptg: 'sand', density: 1600, friction: .6, bounce: .02, hit: 'dirt' });
M('ground.soil', 'Soil', 'N', '#513c2b', { rough: .95, pattern: 'grains', color2: '#2c2017', scale: .6, amount: .6, bump: .8, ptg: 'rocky', ptgIso: 1, ptgTint: .6, density: 1300, friction: .7, bounce: .05, hit: 'dirt' });
M('metal.iron_cast', 'Cast iron', 'M', '#9c9c9f', { metal: 1, rough: .62, pattern: 'pitted', amount: .35, bump: .5, ptg: 'manhole', ptgAuto: 0, ptgMetal: 0, density: 7200, friction: .6, bounce: .3, hit: 'metal' });
M('stone.granite', 'Granite (polished)', 'S', '#9a9391', { rough: .22, ior: 1.55, pattern: 'speckle', color2: '#26262a', amount: .65, scale: 2.2, bump: .05, ptg: 'granite', ptgIso: 1, density: 2700, friction: .6, bounce: .2 });
M('stone.marble', 'Marble', 'S', '#efebe5', { rough: .16, ior: 1.49, sss: .25, sssColor: '#f3e7d6', pattern: 'veins', color2: '#8a8f98', amount: .6, bump: 0, ptg: 'marble', ptgP: { tiles: 1 }, ptgIso: 1, density: 2700, friction: .5, bounce: .2 });
M('metal.rust', 'Rusted iron', 'M', '#b9bbbd', { metal: 1, rough: .5, pattern: 'patches', color2: '#7b3b1d', rough2: .92, metal2: 0, amount: .6, bump: .7, ptg: 'chippedpaint', ptgP: { base: 'metal', chip: 1, grime: 0 }, ptgIso: 1, ptgMetal: 0, density: 7000, friction: .7, bounce: .2, hit: 'metal' });
M('paint.wall', 'Wall paint (matte)', 'X', '#efede6', { rough: .94, pattern: 'pitted', amount: .05, scale: 1.2, bump: .2, density: 1300, friction: .6, bounce: .15 });
M('metal.brass', 'Brass', 'M', '#f1dc9e', { metal: 1, rough: .22, density: 8500, friction: .45, bounce: .35, hit: 'metal' });
M('organic.cardboard', 'Cardboard', 'O', '#b28d60', { rough: .94, pattern: 'pitted', color2: '#8e6e46', amount: .2, scale: 2, bump: .25, density: 700, friction: .55, bounce: .1, hit: 'cloth' });
M('ice.ice', 'Ice', 'L', '#f4fbff', { rough: .1, ior: 1.31, trans: .9, absorb: '#c6e6f4', depth: 1.5, sss: .2, sssColor: '#dff3ff', pattern: 'veins', color2: '#ffffff', amount: .3, scale: 1.6, bump: .15, ptg: 'ice', ptgIso: 1, ptgAuto: 0, density: 917, friction: .02, frictionRule: 'min', bounce: .05, hit: 'ice' });
M('ice.snow', 'Snow', 'L', '#f2f5fa', { rough: .96, sss: .85, sssColor: '#dceaff', pattern: 'grains', variant: 1, color2: '#ffffff', amount: .3, scale: 1.5, bump: .35, ptg: 'powder', ptgP: { drift: .3 }, ptgIso: 1, density: 200, friction: .3, bounce: .02, hit: 'snow' });
M('organic.skin', 'Skin', 'O', '#d8a888', { rough: .48, ior: 1.4, sss: .7, sssColor: '#e2553c', pattern: 'leather', color2: '#c99a7e', scale: 2.2, amount: .12, bump: .07, density: 1100, friction: .8, bounce: .2, hit: 'flesh' });
M('stone.plaster', 'Plaster (stucco)', 'S', '#e5e0d4', { rough: .94, pattern: 'pitted', amount: .25, scale: .8, bump: .6, ptg: 'stucco', ptgP: { dirt: 0 }, ptgIso: 1, density: 1700, friction: .7, bounce: .15 });
M('plastic.pvc', 'PVC', 'P', '#dfe1e4', { rough: .38, ior: 1.53, density: 1380, friction: .4, bounce: .4, hit: 'plastic' });
M('fabric.denim', 'Denim', 'F', '#2f4f87', { rough: .88, sheen: .25, pattern: 'weave', variant: 1, color2: '#cdd5e2', amount: .5, scale: 1.1, bump: .5, ptg: 'burlap', ptgP: { cloth: 'denim', weave: 'twill', threads: 32, gaps: .1, fuzz: .4 }, density: 600, friction: .65, bounce: .1, hit: 'cloth' });
M('ground.grass', 'Grass', 'N', '#4c7a29', { rough: .9, sheen: .35, sheenColor: '#b8e07a', sss: .3, sssColor: '#9fd84a', pattern: 'fuzz', variant: 1, color2: '#7c9c3a', amount: .7, scale: .6, bump: .9, ptg: 'lawn', ptgP: { stripes: 0 }, ptgIso: 1, density: 1100, friction: .35, bounce: .2, hit: 'dirt' });
M('ground.gravel', 'Gravel', 'N', '#8e8b85', { rough: .9, pattern: 'stones', color2: '#5d5a55', amount: .5, bump: .9, ptg: 'gravel', ptgIso: 1, density: 1700, friction: .6, bounce: .1, hit: 'dirt' });
M('paint.car', 'Car paint (metallic)', 'X', '#a80f1c', { metal: .55, rough: .42, coat: 1, coatRough: .03, pattern: 'flakes', amount: .7, bump: 0, density: 1200, friction: .4, bounce: .4, hit: 'metal' });
M('metal.chrome', 'Chrome', 'M', '#c2c3c3', { metal: 1, rough: .03, density: 7190, friction: .4, bounce: .4, hit: 'metal' });
M('metal.gold', 'Gold', 'M', '#ffe29b', { metal: 1, rough: .16, density: 19300, friction: .45, bounce: .2, hit: 'metal' });
M('metal.silver', 'Silver', 'M', '#fcfaf5', { metal: 1, rough: .1, density: 10490, friction: .45, bounce: .3, hit: 'metal' });
M('metal.galvanized', 'Galvanized steel', 'M', '#d2d8da', { metal: 1, rough: .36, pattern: 'spangle', amount: .35, bump: .1, ptg: 'corrugated', ptgP: { rust: .08 }, density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('wood.walnut', 'Walnut', 'W', '#6d4b33', { rough: .52, pattern: 'wood', color2: '#3c291b', scale: 1.2, amount: .55, bump: .3, ptg: 'parquet', ptgP: { wood: 'walnut' }, density: 650, friction: .6, bounce: .3, hit: 'wood' });
M('wood.plywood', 'Plywood', 'W', '#d4b27c', { rough: .72, pattern: 'wood', color2: '#b08c55', scale: .4, amount: .45, bump: .25, density: 600, friction: .6, bounce: .3, hit: 'wood' });
M('fabric.wool', 'Wool (felt)', 'F', '#8a8f85', { rough: 1, sheen: .6, pattern: 'fuzz', color2: '#6d7269', bump: .7, density: 300, friction: .7, bounce: .1, hit: 'cloth' });
M('ground.clay', 'Clay', 'N', '#a95b3b', { rough: .72, pattern: 'pitted', color2: '#8a4630', amount: .15, scale: .7, bump: .3, ptg: 'clay', ptgP: { tracks: 0 }, ptgIso: 1, density: 1750, friction: .7, bounce: .05, hit: 'dirt' });
M('stone.limestone', 'Limestone', 'S', '#d0c7ae', { rough: .86, pattern: 'strata', color2: '#b9ae92', amount: .3, bump: .4, ptg: 'cliff', ptgP: { rock: 'limestone' }, density: 2500, friction: .7, bounce: .2 });
M('metal.bronze', 'Bronze', 'M', '#d9a56a', { metal: 1, rough: .34, density: 8800, friction: .45, bounce: .35, hit: 'metal' });
M('metal.titanium', 'Titanium', 'M', '#c1bab1', { metal: 1, rough: .3, aniso: .3, pattern: 'brushed', amount: .12, bump: .15, density: 4506, friction: .5, bounce: .4, hit: 'metal' });
M('metal.nickel', 'Nickel', 'M', '#d3cbbe', { metal: 1, rough: .18, density: 8908, friction: .5, bounce: .4, hit: 'metal' });
M('metal.lead', 'Lead', 'M', '#a8a9ae', { metal: 1, rough: .58, pattern: 'pitted', amount: .2, bump: .3, density: 11340, friction: .6, bounce: .08, hit: 'metal' });
M('metal.platinum', 'Platinum', 'M', '#d5d0c8', { metal: 1, rough: .12, density: 21450, friction: .45, bounce: .3, hit: 'metal' });
M('metal.patina', 'Copper patina (verdigris)', 'M', '#fad0c0', { metal: 1, rough: .35, pattern: 'patches', color2: '#4fa690', rough2: .88, metal2: 0, amount: .7, bump: .5, density: 8960, friction: .6, bounce: .3, hit: 'metal' });
M('metal.anodized', 'Anodized aluminium', 'M', '#2f6ed1', { metal: 1, rough: .36, aniso: .3, pattern: 'brushed', amount: .25, bump: .15, density: 2700, friction: .45, bounce: .35, hit: 'metal' });
M('stone.sandstone', 'Sandstone', 'S', '#c9a06f', { rough: .93, pattern: 'strata', color2: '#a8794a', amount: .65, bump: .7, ptg: 'cliff', density: 2300, friction: .75, bounce: .15 });
M('stone.slate', 'Slate', 'S', '#4b5358', { rough: .58, pattern: 'strata', color2: '#394045', scale: 2, amount: .45, bump: .5, ptg: 'slate', density: 2800, friction: .6, bounce: .2 });
M('stone.basalt', 'Basalt', 'S', '#3b3b3d', { rough: .82, pattern: 'pitted', amount: .5, scale: .7, bump: .8, ptg: 'scoria', ptgP: { color: 'black' }, ptgIso: 1, density: 3000, friction: .7, bounce: .2 });
M('stone.porcelain', 'Porcelain', 'S', '#f6f4ee', { rough: .05, ior: 1.5, sss: .2, sssColor: '#fff4e6', density: 2400, friction: .4, bounce: .4, hit: 'ceramic' });
M('stone.terracotta', 'Terracotta', 'S', '#b6633f', { rough: .86, pattern: 'pitted', color2: '#9a4f30', amount: .2, bump: .4, ptg: 'roof', density: 2000, friction: .7, bounce: .15, hit: 'ceramic' });
M('stone.terrazzo', 'Terrazzo', 'S', '#d9d3c7', { rough: .14, pattern: 'speckle', variant: 1, color2: '#7a5947', amount: .4, scale: 1.3, bump: 0, ptg: 'terrazzo', density: 2400, friction: .5, bounce: .2 });
M('wood.maple', 'Maple', 'W', '#e3c89d', { rough: .5, pattern: 'wood', color2: '#cdab78', scale: 1.4, amount: .35, bump: .2, ptg: 'parquet', ptgP: { wood: 'maple', pattern: 'basket' }, density: 700, friction: .6, bounce: .3, hit: 'wood' });
M('wood.mahogany', 'Mahogany', 'W', '#8b4731', { rough: .46, pattern: 'wood', color2: '#5c2b1e', amount: .55, bump: .25, density: 650, friction: .6, bounce: .3, hit: 'wood' });
M('wood.bamboo', 'Bamboo', 'W', '#dac07f', { rough: .45, pattern: 'wood', variant: 1, color2: '#b59957', bump: .3, density: 700, friction: .55, bounce: .35, hit: 'wood' });
M('wood.ebony', 'Ebony', 'W', '#2b2421', { rough: .34, pattern: 'wood', color2: '#141110', scale: 1.6, amount: .4, bump: .15, density: 1100, friction: .5, bounce: .3, hit: 'wood' });
M('wood.cork', 'Cork', 'W', '#b18b5f', { rough: .95, pattern: 'cells', variant: 1, color2: '#8a6644', amount: .45, bump: .45, density: 240, friction: .7, bounce: .55, hit: 'wood' });
M('wood.varnished', 'Varnished wood (cherry)', 'W', '#9c5433', { rough: .5, coat: 1, coatRough: .05, pattern: 'wood', color2: '#6e3520', amount: .55, bump: 0, density: 630, friction: .5, bounce: .3, hit: 'wood' });
M('plastic.polycarbonate', 'Polycarbonate (clear)', 'P', '#ffffff', { rough: .03, ior: 1.585, trans: 1, absorb: '#eef4f6', density: 1200, friction: .4, bounce: .5, hit: 'plastic' });
M('plastic.acrylic', 'Acrylic (clear)', 'P', '#ffffff', { rough: .01, ior: 1.49, trans: 1, absorb: '#f6fbff', density: 1180, friction: .4, bounce: .45, hit: 'plastic' });
M('plastic.nylon', 'Nylon', 'P', '#e8e3d5', { rough: .5, ior: 1.53, sss: .35, sssColor: '#fff2dc', density: 1140, friction: .3, bounce: .45, hit: 'plastic' });
M('plastic.hdpe', 'Polyethylene (HDPE)', 'P', '#f1f1ec', { rough: .46, ior: 1.54, sss: .65, sssColor: '#fff4e2', density: 950, friction: .25, bounce: .45, hit: 'plastic' });
M('plastic.styrofoam', 'Styrofoam', 'P', '#f6f6f3', { rough: .96, sss: .4, pattern: 'cells', bump: .3, density: 30, friction: .8, bounce: .1, bounceRule: 'min', hit: 'plastic' });
M('rubber.silicone', 'Silicone', 'P', '#e6edf0', { rough: .55, ior: 1.41, sss: .7, sssColor: '#d8ecff', density: 1100, friction: .9, bounce: .6, hit: 'rubber' });
M('plastic.carbon', 'Carbon fibre', 'P', '#17171a', { rough: .36, coat: 1, coatRough: .04, aniso: .75, pattern: 'carbon', color2: '#2b2b30', amount: .6, bump: .15, density: 1600, friction: .4, bounce: .4, hit: 'plastic' });
M('glass.frosted', 'Frosted glass', 'C', '#ffffff', { rough: .42, ior: 1.5, trans: 1, absorb: '#eaf3f1', density: 2500, friction: .5, bounce: .6, hit: 'glass' });
M('glass.bottle', 'Bottle glass (green)', 'C', '#ffffff', { rough: .02, ior: 1.52, trans: 1, absorb: '#2f8f45', depth: 1.2, density: 2500, friction: .4, bounce: .6, hit: 'glass' });
M('glass.obsidian', 'Obsidian', 'C', '#0c0c0e', { rough: .04, ior: 1.49, density: 2400, friction: .4, bounce: .5, hit: 'glass' });
M('fabric.silk', 'Silk', 'F', '#7b3fb2', { rough: .34, aniso: .6, sheen: .5, sheenColor: '#e6c8ff', pattern: 'weave', variant: 2, color2: '#6a339c', scale: 2, amount: .2, bump: .15, density: 700, friction: .3, bounce: .1, hit: 'cloth' });
M('fabric.velvet', 'Velvet', 'F', '#7a0f1f', { rough: .95, sheen: 1, sheenColor: '#ff8fa0', pattern: 'fuzz', color2: '#5a0a16', scale: 2, amount: .3, bump: .3, density: 400, friction: .8, bounce: .1, hit: 'cloth' });
M('fabric.canvas', 'Canvas (burlap)', 'F', '#b8a073', { rough: .96, sheen: .2, pattern: 'weave', color2: '#8b744b', scale: .35, amount: .6, bump: 1, ptg: 'burlap', density: 600, friction: .7, bounce: .1, hit: 'cloth' });
M('fabric.suede', 'Suede', 'F', '#9b7651', { rough: .97, sheen: .75, sheenColor: '#e8c79a', pattern: 'fuzz', color2: '#7f5e3e', scale: 3, amount: .4, bump: .3, density: 700, friction: .8, bounce: .15, hit: 'cloth' });
M('fabric.carpet', 'Carpet', 'F', '#7c6957', { rough: 1, sheen: .45, pattern: 'fuzz', variant: 1, color2: '#5e4e40', scale: .5, amount: .6, bump: 1, ptg: 'carpet', ptgP: { color: 'beige' }, ptgIso: 1, density: 300, friction: .8, bounce: .1, hit: 'cloth' });
M('ground.mud', 'Dried mud', 'N', '#8b755b', { rough: .92, pattern: 'cracks', color2: '#57473a', amount: .22, bump: 1, ptg: 'mud', ptgIso: 1, density: 1700, friction: .7, bounce: .05, hit: 'dirt' });
M('ground.moss', 'Moss', 'N', '#3e5e21', { rough: 1, sheen: .5, sheenColor: '#a8d060', pattern: 'fuzz', color2: '#6c892d', amount: .8, bump: .9, ptg: 'mosscarpet', ptgIso: 1, density: 300, friction: .5, bounce: .1, hit: 'dirt' });
M('ground.bark', 'Tree bark', 'N', '#5b4733', { rough: .96, pattern: 'bark', color2: '#2e2318', amount: .7, bump: 1, ptg: 'bark', density: 500, friction: .8, bounce: .2, hit: 'wood' });
M('organic.bone', 'Bone', 'O', '#e5dbc2', { rough: .6, ior: 1.55, sss: .35, sssColor: '#ffe9c8', pattern: 'cells', variant: 2, color2: '#c9bb9c', scale: 2, amount: .25, bump: .25, density: 1900, friction: .5, bounce: .3, hit: 'wood' });
M('organic.wax', 'Candle wax', 'O', '#f0e2bf', { rough: .5, ior: 1.44, sss: .95, sssColor: '#ffcd86', density: 900, friction: .5, bounce: .1, hit: 'plastic' });
M('organic.chocolate', 'Chocolate', 'O', '#3c2215', { rough: .36, ior: 1.45, sss: .2, sssColor: '#8a4a22', density: 1300, friction: .5, bounce: .1, hit: 'plastic' });
M('liquid.milk', 'Milk', 'L', '#f6f3ea', { rough: .12, ior: 1.35, sss: .9, sssColor: '#fff1dc', density: 1030, friction: .05, bounce: 0, hit: 'water' });
M('liquid.honey', 'Honey', 'L', '#ffffff', { rough: .02, ior: 1.5, trans: .95, absorb: '#e8960f', depth: 1.6, density: 1420, friction: .05, bounce: 0, hit: 'water' });
M('liquid.oil', 'Olive oil', 'L', '#ffffff', { rough: .01, ior: 1.47, trans: 1, absorb: '#cdb820', depth: 1.6, density: 915, friction: .05, bounce: 0, hit: 'water' });
M('liquid.mercury', 'Mercury', 'L', '#e4e4e4', { metal: 1, rough: .02, density: 13534, friction: .05, bounce: 0, hit: 'water' });
M('liquid.lava', 'Lava', 'L', '#1b1411', { rough: .9, emit: '#ff4a08', glow: 3.2, emitMask: 1, pattern: 'cracks', color2: '#7a1c05', amount: .3, bump: .8, ptg: 'lava', ptgP: { style: 'plates' }, ptgIso: 1, density: 2600, friction: .8, bounce: 0, hit: 'lava' });
M('liquid.soap_bubble', 'Soap bubble', 'L', '#ffffff', { rough: 0, ior: 1.33, trans: 1, thin: 1, film: 1, filmNm: 380, density: 1000, friction: .05, bounce: 0, hit: 'water' });
M('gem.diamond', 'Diamond', 'C', '#ffffff', { rough: 0, ior: 2.417, trans: 1, disp: 1, density: 3510, friction: .1, bounce: .5, hit: 'glass' });
M('gem.ruby', 'Ruby', 'C', '#ffffff', { rough: .01, ior: 1.77, trans: 1, disp: .3, absorb: '#d4123c', depth: .9, density: 4000, friction: .2, bounce: .5, hit: 'glass' });
M('gem.sapphire', 'Sapphire', 'C', '#ffffff', { rough: .01, ior: 1.77, trans: 1, disp: .3, absorb: '#1b4fd8', depth: .9, density: 4000, friction: .2, bounce: .5, hit: 'glass' });
M('gem.emerald', 'Emerald', 'C', '#ffffff', { rough: .02, ior: 1.58, trans: 1, disp: .2, absorb: '#17a45a', depth: .9, density: 2760, friction: .2, bounce: .5, hit: 'glass' });
M('gem.amber', 'Amber', 'C', '#ffffff', { rough: .04, ior: 1.55, trans: .92, absorb: '#f29a18', depth: 1.4, sss: .2, sssColor: '#ffb347', density: 1080, friction: .4, bounce: .3, hit: 'plastic' });
M('gem.jade', 'Jade', 'C', '#5ea279', { rough: .24, ior: 1.66, sss: .75, sssColor: '#93d8a4', pattern: 'veins', color2: '#3f8460', amount: .35, bump: 0, density: 3300, friction: .4, bounce: .3, hit: 'ceramic' });
M('gem.pearl', 'Pearl', 'C', '#f3ece1', { rough: .2, ior: 1.6, sss: .35, sssColor: '#ffe9dc', film: .7, filmNm: 430, density: 2700, friction: .4, bounce: .4, hit: 'ceramic' });
M('paint.piano', 'Piano lacquer (black)', 'X', '#050506', { rough: .35, coat: 1, coatRough: .02, density: 1200, friction: .4, bounce: .4, hit: 'wood' });
M('special.hot_steel', 'Red-hot steel', 'X', '#6f6866', { metal: 1, rough: .7, emit: '#ff2a00', glow: 1.3, emitMask: 2, pattern: 'patches', color2: '#2a2422', rough2: .9, metal2: 0, amount: .4, bump: .4, density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('road.asphalt_lanes', 'Asphalt road (lane markings)', 'R', '#3a3a3c', { rough: .9, pattern: 'speckle', color2: '#77777a', amount: .3, scale: 1.6, bump: .6, ptg: 'road', density: 2350, friction: .9, bounce: .1 });
M('road.zebra', 'Zebra crossing', 'R', '#77777a', { rough: .88, pattern: 'speckle', color2: '#d9d9d6', amount: .4, scale: 1.6, bump: .5, ptg: 'zebra', density: 2350, friction: .85, bounce: .1 });
M('road.parking', 'Parking lot', 'R', '#444446', { rough: .9, pattern: 'speckle', color2: '#8a8a8c', amount: .3, scale: 1.6, bump: .55, ptg: 'parking', density: 2350, friction: .9, bounce: .1 });
M('road.concrete_highway', 'Concrete highway', 'R', '#a8a6a0', { rough: .88, pattern: 'speckle', color2: '#74726e', amount: .3, bump: .5, ptg: 'concreteroad', density: 2400, friction: .85, bounce: .12 });
M('road.brick_street', 'Brick street', 'R', '#8a5240', { rough: .9, pattern: 'brick', color2: '#5e5a54', rough2: .95, bump: .7, ptg: 'brickroad', density: 1900, friction: .8, bounce: .12 });
M('road.gravel_road', 'Gravel road', 'R', '#8d8377', { rough: .97, pattern: 'stones', color2: '#5f574d', amount: .5, scale: 1.4, bump: 1, ptg: 'gravelroad', density: 1700, friction: .7, bounce: .1, hit: 'dirt' });
M('road.dirt_track', 'Dirt track', 'R', '#7a6248', { rough: .98, pattern: 'grains', color2: '#57452f', amount: .5, bump: .8, ptg: 'dirt', density: 1500, friction: .65, bounce: .05, hit: 'dirt' });
M('road.muddy_ruts', 'Muddy ruts', 'R', '#4f3d2c', { rough: .6, pattern: 'grains', color2: '#33261a', amount: .5, bump: .9, ptg: 'mudroad', ptgPuddle: .35, density: 1700, friction: .35, bounce: .02, hit: 'dirt' });
M('road.snowy', 'Snowy road', 'R', '#b9c0c8', { rough: .9, sss: .3, sssColor: '#dceaff', pattern: 'grains', variant: 1, color2: '#4a4a4c', amount: .5, bump: .5, ptg: 'snowroad', density: 1800, friction: .3, bounce: .05, hit: 'snow' });
M('road.speed_bump', 'Speed bump', 'R', '#3c3c3e', { rough: .9, pattern: 'speckle', color2: '#d6b21f', amount: .3, scale: 1.6, bump: .6, ptg: 'speedbump', density: 2350, friction: .9, bounce: .1 });
M('road.tram', 'Tram tracks', 'R', '#6d6a66', { rough: .9, pattern: 'stones', color2: '#3f3d3a', amount: .4, scale: 1.2, bump: .9, ptg: 'tramtrack', density: 2500, friction: .75, bounce: .12 });
M('road.railway', 'Railway track', 'R', '#6a625a', { rough: .95, pattern: 'stones', color2: '#3a342e', amount: .5, scale: 1.3, bump: 1, ptg: 'rail', density: 1700, friction: .7, bounce: .1 });
M('pave.cobblestone', 'Cobblestone', 'R', '#77736c', { rough: .85, pattern: 'stones', color2: '#3f3c37', amount: .35, scale: .8, bump: 1, ptg: 'cobble', ptgIso: 1, density: 2600, friction: .7, bounce: .15 });
M('pave.fan_cobble', 'Fan cobblestones', 'R', '#7d7971', { rough: .85, pattern: 'stones', color2: '#45423d', amount: .35, scale: 1, bump: 1, ptg: 'fancobble', density: 2600, friction: .7, bounce: .15 });
M('pave.brick_pavers', 'Brick pavers (herringbone)', 'R', '#9a5a42', { rough: .9, pattern: 'brick', color2: '#6a655d', rough2: .95, scale: 1.3, bump: .6, ptg: 'pavers', density: 2000, friction: .8, bounce: .12 });
M('pave.interlock', 'Interlocking pavers', 'R', '#8f8d89', { rough: .9, pattern: 'brick', color2: '#5c5a57', rough2: .95, scale: 1.2, bump: .5, ptg: 'interlock', density: 2200, friction: .8, bounce: .12 });
M('pave.hex', 'Hex pavers', 'R', '#9b9992', { rough: .9, pattern: 'tiles', color2: '#5f5d58', rough2: .95, scale: .8, bump: .6, ptg: 'hex', density: 2200, friction: .8, bounce: .12 });
M('pave.slabs', 'Sidewalk slabs', 'R', '#a3a19b', { rough: .9, pattern: 'tiles', color2: '#6a6863', rough2: .95, scale: .4, amount: .3, bump: .5, ptg: 'slabs', density: 2300, friction: .85, bounce: .12 });
M('pave.tactile', 'Tactile paving', 'R', '#d6a927', { rough: .8, pattern: 'pitted', color2: '#a37f16', amount: .3, bump: .6, ptg: 'tactile', density: 2300, friction: .9, bounce: .12 });
M('pave.grass_pavers', 'Grass pavers', 'R', '#7f8a6a', { rough: .95, pattern: 'tiles', color2: '#4f6e2c', rough2: 1, scale: 1, amount: 1, bump: .8, ptg: 'grasspave', density: 1900, friction: .75, bounce: .1 });
M('pave.flagstone', 'Flagstone path', 'R', '#8b8478', { rough: .85, pattern: 'stones', color2: '#55683a', amount: .5, scale: .4, bump: .8, ptg: 'flagstone', ptgIso: 1, density: 2500, friction: .75, bounce: .15 });
M('pave.pebbles', 'River pebbles', 'R', '#8c8478', { rough: .6, pattern: 'stones', color2: '#b9a98a', amount: .4, scale: 1.1, bump: 1, ptg: 'pebbles', ptgIso: 1, density: 1800, friction: .6, bounce: .2 });
M('wall.stone', 'Stone wall (rubble)', 'B', '#8a8273', { rough: .9, pattern: 'stones', color2: '#4a443a', amount: .4, scale: .55, bump: 1, ptg: 'wall', ptgIso: 1, density: 2500, friction: .8, bounce: .15 });
M('wall.ashlar', 'Castle stonework (ashlar)', 'B', '#9a9488', { rough: .9, pattern: 'brick', color2: '#5a554c', rough2: .95, scale: .6, bump: .8, ptg: 'ashlar', density: 2500, friction: .8, bounce: .15 });
M('wall.cmu', 'Concrete blocks', 'B', '#a5a39d', { rough: .93, pattern: 'brick', color2: '#77756f', rough2: .95, scale: .5, bump: .6, ptg: 'cmu', ptgP: { stains: 0 }, density: 2000, friction: .85, bounce: .15 });
M('wall.logs', 'Log cabin wall', 'B', '#7b5a3a', { rough: .8, pattern: 'wood', color2: '#4d3620', amount: .7, bump: .7, ptg: 'logs', density: 550, friction: .65, bounce: .25, hit: 'wood' });
M('wall.siding', 'Wood siding (clapboard)', 'B', '#9c7b55', { rough: .75, pattern: 'wood', color2: '#6d5236', amount: .6, bump: .5, ptg: 'siding', density: 500, friction: .6, bounce: .3, hit: 'wood' });
M('wall.shakes', 'Cedar shakes', 'B', '#8a6a48', { rough: .85, pattern: 'wood', color2: '#5c452c', amount: .7, bump: .7, ptg: 'siding', ptgP: { style: 'shake' }, density: 400, friction: .65, bounce: .25, hit: 'wood' });
M('wall.clapboard_white', 'Painted clapboard (white)', 'B', '#e6e3da', { rough: .5, pattern: 'wood', color2: '#d6d3ca', amount: .2, bump: .4, ptg: 'siding', ptgP: { color: 'white' }, density: 500, friction: .55, bounce: .3, hit: 'wood' });
M('wall.facade', 'Building facade', 'B', '#8f8f92', { rough: .7, pattern: 'tiles', color2: '#2f3a48', rough2: .1, scale: .5, amount: 1, bump: .4, ptg: 'facade', density: 2300, friction: .7, bounce: .15 });
M('roof.shingles', 'Asphalt shingles', 'B', '#45464a', { rough: .95, pattern: 'speckle', color2: '#77787c', amount: .4, scale: 2, bump: .6, ptg: 'shingles', density: 1100, friction: .85, bounce: .1 });
M('roof.thatch', 'Thatched roof', 'B', '#a58a52', { rough: 1, sheen: .3, sheenColor: '#e6d08a', pattern: 'fuzz', color2: '#6d5a30', amount: .6, bump: 1, ptg: 'thatch', density: 240, friction: .7, bounce: .1, hit: 'cloth' });
M('metal.diamond_plate', 'Diamond plate', 'M', '#b9bcc0', { metal: 1, rough: .4, pattern: 'pitted', amount: .15, bump: .3, ptg: 'plate', ptgP: { rust: .1, wear: .3 }, density: 7850, friction: .7, bounce: .35, hit: 'metal' });
M('metal.grating', 'Bar grating', 'M', '#a9adb0', { metal: 1, rough: .5, pattern: 'spangle', amount: .4, bump: .3, ptg: 'grating', density: 7850, friction: .8, bounce: .35, hit: 'metal' });
M('metal.riveted', 'Riveted steel (painted)', 'M', '#5f6f7c', { rough: .5, pattern: 'pitted', color2: '#7a3a22', amount: .2, bump: .3, ptg: 'rivets', ptgMetal: 0, density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('metal.perforated', 'Perforated metal', 'M', '#b4b7ba', { metal: 1, rough: .35, aniso: .3, pattern: 'brushed', amount: .3, bump: .2, ptg: 'perforated', density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('metal.welded', 'Welded steel', 'M', '#8f9498', { metal: 1, rough: .45, pattern: 'patches', color2: '#4a5a78', rough2: .5, amount: .3, bump: .2, ptg: 'welded', density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('metal.corrugated_red', 'Corrugated steel (painted red)', 'M', '#a03326', { rough: .5, pattern: 'patches', color2: '#5e2f1c', rough2: .9, amount: .25, bump: .3, ptg: 'corrugated', ptgP: { finish: 'red', rust: .15 }, ptgMetal: 0, density: 7850, friction: .45, bounce: .4, hit: 'metal' });
M('metal.zinc', 'Zinc', 'M', '#bac4c8', { metal: 1, rough: .45, pattern: 'spangle', amount: .3, bump: .1, density: 7140, friction: .5, bounce: .35, hit: 'metal' });
M('metal.pewter', 'Pewter', 'M', '#8f9396', { metal: 1, rough: .42, pattern: 'pitted', color2: '#7d8184', amount: .1, bump: .15, density: 7300, friction: .5, bounce: .3, hit: 'metal' });
M('metal.tungsten', 'Tungsten', 'M', '#817f7c', { metal: 1, rough: .3, density: 19300, friction: .45, bounce: .4, hit: 'metal' });
M('metal.wrought_iron', 'Wrought iron', 'M', '#2b2b2d', { metal: 1, rough: .62, pattern: 'pitted', color2: '#1a1a1c', amount: .25, bump: .5, density: 7700, friction: .6, bounce: .35, hit: 'metal' });
M('metal.corten', 'Weathering steel (Corten)', 'M', '#8a4a2a', { metal: .2, rough: .85, pattern: 'patches', color2: '#5e2f1c', rough2: .95, metal2: 0, amount: .6, bump: .5, density: 7850, friction: .7, bounce: .35, hit: 'metal' });
M('metal.gunmetal', 'Gunmetal (blued steel)', 'M', '#3a3f4a', { metal: 1, rough: .3, density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('metal.rose_gold', 'Rose gold', 'M', '#f1b9a1', { metal: 1, rough: .16, density: 15000, friction: .45, bounce: .25, hit: 'metal' });
M('metal.foil', 'Aluminium foil', 'M', '#eeeeef', { metal: 1, rough: .18, pattern: 'spangle', amount: 1, scale: .7, bump: .8, density: 2700, friction: .4, bounce: .1, hit: 'metal' });
M('metal.hammered_copper', 'Hammered copper', 'M', '#f2a983', { metal: 1, rough: .22, pattern: 'pitted', color2: '#e09a74', metal2: 1, rough2: .26, amount: .6, scale: .3, bump: .35, density: 8960, friction: .5, bounce: .35, hit: 'metal' });
M('metal.damascus', 'Damascus steel', 'M', '#b9bbbd', { metal: 1, rough: .3, pattern: 'strata', color2: '#55585c', amount: .8, scale: 2.2, bump: .1, density: 7800, friction: .5, bounce: .4, hit: 'metal' });
M('stone.rock_face', 'Granite rock face', 'S', '#7f7c78', { rough: .92, pattern: 'strata', color2: '#56534f', amount: .5, bump: 1, ptg: 'rockface', ptgIso: 1, density: 2700, friction: .8, bounce: .2 });
M('stone.mosaic', 'Mosaic tiles', 'S', '#3f8fa8', { rough: .2, ior: 1.52, pattern: 'tiles', color2: '#d9d6cc', rough2: .9, scale: 4, bump: .4, ptg: 'mosaic', density: 2400, friction: .5, bounce: .3, hit: 'ceramic' });
M('stone.travertine', 'Travertine', 'S', '#d8c6a4', { rough: .5, pattern: 'strata', color2: '#b59f78', amount: .5, bump: .4, ptg: 'travertine', density: 2500, friction: .6, bounce: .2 });
M('stone.brick_yellow', 'Yellow brick', 'S', '#c9a45c', { rough: .92, pattern: 'brick', color2: '#b7b0a2', rough2: .96, bump: .8, ptg: 'brickwall', ptgP: { color: 'yellow' }, density: 1900, friction: .8, bounce: .15 });
M('stone.brick_white', 'White brick', 'S', '#dcd8cf', { rough: .9, pattern: 'brick', color2: '#a9a59c', rough2: .96, bump: .8, ptg: 'brickwall', ptgP: { color: 'white', soot: .1 }, density: 1900, friction: .8, bounce: .15 });
M('stone.brick_brown', 'Brown brick (Flemish bond)', 'S', '#6e4634', { rough: .92, pattern: 'brick', color2: '#a39c8f', rough2: .96, bump: .8, ptg: 'brickwall', ptgP: { color: 'brown', bond: 'flemish' }, density: 2000, friction: .8, bounce: .15 });
M('stone.marble_black', 'Black marble', 'S', '#1b1b1d', { rough: .12, sss: .1, pattern: 'veins', color2: '#c9c9c9', amount: .4, bump: 0, ptg: 'marble', ptgP: { color: 'black', tiles: 1 }, ptgIso: 1, density: 2700, friction: .4, bounce: .3, hit: 'ceramic' });
M('stone.marble_green', 'Green marble', 'S', '#1f4a3a', { rough: .12, sss: .15, pattern: 'veins', color2: '#cfe3d6', amount: .4, bump: 0, ptg: 'marble', ptgP: { color: 'green', tiles: 1 }, ptgIso: 1, density: 2700, friction: .4, bounce: .3, hit: 'ceramic' });
M('stone.marble_rose', 'Rose marble', 'S', '#d9a9a0', { rough: .14, sss: .4, sssColor: '#ffd0c0', pattern: 'veins', color2: '#8a4a4a', amount: .35, bump: 0, ptg: 'marble', ptgP: { color: 'rose', tiles: 1 }, ptgIso: 1, density: 2700, friction: .4, bounce: .3, hit: 'ceramic' });
M('stone.granite_pink', 'Pink granite', 'S', '#b98a80', { rough: .12, pattern: 'speckle', color2: '#3a3432', amount: .45, bump: 0, ptg: 'granite', ptgP: { stone: 'pink' }, ptgIso: 1, density: 2700, friction: .5, bounce: .3, hit: 'ceramic' });
M('stone.granite_black', 'Black granite', 'S', '#1d1d1f', { rough: .1, pattern: 'speckle', color2: '#6a6a6e', amount: .3, bump: 0, ptg: 'granite', ptgP: { stone: 'black' }, ptgIso: 1, density: 2900, friction: .5, bounce: .3, hit: 'ceramic' });
M('stone.onyx', 'Onyx', 'S', '#c8a36a', { rough: .1, sss: .5, sssColor: '#ffcf8a', pattern: 'strata', color2: '#7a5226', amount: .7, scale: 1.5, bump: 0, ptg: 'travertine', ptgP: { stone: 'onyx', tiles: 1 }, density: 2650, friction: .4, bounce: .3, hit: 'ceramic' });
M('stone.tile_slate', 'Slate floor tile', 'S', '#4a5057', { rough: .7, pattern: 'tiles', color2: '#8f8d88', rough2: .95, bump: .5, ptg: 'tiles', ptgP: { color: 'slate', finish: 'matte' }, density: 2700, friction: .6, bounce: .25, hit: 'ceramic' });
M('stone.tile_terracotta', 'Terracotta floor tile', 'S', '#b5623f', { rough: .8, pattern: 'tiles', color2: '#a89f90', rough2: .95, bump: .5, ptg: 'tiles', ptgP: { color: 'terracotta', finish: 'matte' }, density: 2000, friction: .7, bounce: .2, hit: 'ceramic' });
M('stone.tile_checker', 'Checkerboard tile', 'S', '#d9d9d6', { rough: .15, pattern: 'tiles', color2: '#2a2a2c', rough2: .9, bump: .3, ptg: 'tiles', ptgP: { style: 'checker' }, density: 2300, friction: .45, bounce: .3, hit: 'ceramic' });
M('stone.stucco_cream', 'Stucco (swirl, cream)', 'S', '#e2d6b8', { rough: .95, pattern: 'pitted', amount: .3, scale: .6, bump: .7, ptg: 'stucco', ptgP: { finish: 'swirl', color: 'cream', dirt: 0 }, ptgIso: 1, density: 1700, friction: .8, bounce: .15 });
M('stone.scoria_red', 'Red lava rock (scoria)', 'S', '#7a3526', { rough: .97, pattern: 'pitted', color2: '#4a1c12', amount: .6, bump: .9, ptg: 'scoria', ptgP: { color: 'red' }, ptgIso: 1, density: 900, friction: .9, bounce: .15 });
M('stone.mosaic_gold', 'Gold mosaic', 'S', '#c9a13f', { rough: .2, pattern: 'tiles', color2: '#5a4a2a', rough2: .9, scale: 4, bump: .4, ptg: 'mosaic', ptgP: { palette: 'gold' }, density: 2400, friction: .5, bounce: .3, hit: 'ceramic' });
M('stone.polished_concrete', 'Polished concrete', 'S', '#9b9a96', { rough: .18, coat: .3, pattern: 'speckle', color2: '#6f6d69', amount: .35, bump: .05, density: 2400, friction: .5, bounce: .15 });
M('stone.quartz', 'Quartz worktop', 'S', '#e9e7e2', { rough: .12, sss: .15, pattern: 'speckle', color2: '#b9b5ad', amount: .25, scale: 2, bump: 0, density: 2400, friction: .4, bounce: .3, hit: 'ceramic' });
M('stone.soapstone', 'Soapstone', 'S', '#56605e', { rough: .55, pattern: 'veins', color2: '#8f9a97', amount: .25, bump: .1, density: 2900, friction: .5, bounce: .2 });
M('stone.chalk', 'Chalk', 'S', '#f1efe8', { rough: 1, pattern: 'grains', color2: '#dedbd2', amount: .2, scale: 1.5, bump: .3, density: 2000, friction: .8, bounce: .1 });
M('stone.coal', 'Coal', 'S', '#161617', { rough: .45, pattern: 'strata', color2: '#2c2c2e', rough2: .2, amount: .5, scale: 1.6, bump: .7, density: 1350, friction: .6, bounce: .15 });
M('stone.drywall', 'Drywall (plasterboard)', 'S', '#e3e1da', { rough: .95, pattern: 'pitted', color2: '#cfcdc6', amount: .05, scale: 2, bump: .1, density: 700, friction: .7, bounce: .15 });
M('stone.alabaster', 'Alabaster', 'S', '#f0e9db', { rough: .35, sss: .7, sssColor: '#ffe2b8', pattern: 'veins', color2: '#cdbb9d', amount: .2, bump: 0, density: 2300, friction: .4, bounce: .25, hit: 'ceramic' });
M('wood.decking_grey', 'Weathered decking (boardwalk)', 'W', '#8d8a82', { rough: .9, pattern: 'wood', color2: '#5f5c55', amount: .7, scale: 1.3, bump: .6, ptg: 'planks', ptgP: { wood: 'grey' }, density: 600, friction: .65, bounce: .3, hit: 'wood' });
M('wood.teak_decking', 'Teak decking', 'W', '#9a6a3c', { rough: .7, pattern: 'wood', color2: '#6a4424', amount: .6, bump: .4, ptg: 'planks', ptgP: { wood: 'teak', weather: .15, rust: .1 }, density: 650, friction: .6, bounce: .3, hit: 'wood' });
M('wood.oak_parquet', 'Oak parquet (herringbone)', 'W', '#b98f5a', { rough: .4, coat: .4, pattern: 'wood', color2: '#7d5b36', amount: .6, bump: .2, ptg: 'parquet', ptgP: { wood: 'oak' }, density: 750, friction: .5, bounce: .3, hit: 'wood' });
M('wood.wicker', 'Wicker (rattan)', 'W', '#b98d54', { rough: .6, pattern: 'weave', color2: '#7a5a30', scale: .45, amount: .8, bump: 1, ptg: 'wicker', density: 400, friction: .6, bounce: .3, hit: 'wood' });
M('wood.cedar', 'Cedar', 'W', '#b5673f', { rough: .6, pattern: 'wood', color2: '#8a4628', amount: .6, bump: .3, density: 380, friction: .6, bounce: .3, hit: 'wood' });
M('wood.birch', 'Birch', 'W', '#ecd9b4', { rough: .55, pattern: 'wood', color2: '#d6bd8f', scale: .9, amount: .35, bump: .2, density: 650, friction: .55, bounce: .3, hit: 'wood' });
M('wood.mdf', 'MDF', 'W', '#b89b72', { rough: .7, pattern: 'grains', color2: '#a58a63', scale: 2, amount: .2, bump: .1, density: 750, friction: .6, bounce: .25, hit: 'wood' });
M('wood.osb', 'Chipboard (OSB)', 'W', '#c9a56a', { rough: .75, pattern: 'speckle', variant: 1, color2: '#8f6c3c', scale: .8, amount: .8, bump: .4, density: 640, friction: .65, bounce: .25, hit: 'wood' });
M('wood.charred', 'Charred wood', 'W', '#141312', { rough: .78, pattern: 'cracks', color2: '#050505', rough2: .95, scale: 1.6, amount: .25, bump: .55, density: 400, friction: .7, bounce: .2, hit: 'wood' });
M('wood.driftwood', 'Driftwood', 'W', '#a39a8c', { rough: .85, pattern: 'wood', color2: '#7d7468', scale: 1.3, amount: .7, bump: .7, density: 450, friction: .65, bounce: .25, hit: 'wood' });
M('wood.painted_white', 'Painted wood (white)', 'W', '#ecebe6', { rough: .4, coat: .2, pattern: 'wood', color2: '#e0dfd9', amount: .15, bump: .25, density: 650, friction: .5, bounce: .3, hit: 'wood' });
M('rubber.flooring', 'Rubber flooring (studded)', 'P', '#232325', { rough: .75, ior: 1.52, pattern: 'pitted', color2: '#141416', amount: .15, scale: 1.5, bump: .3, ptg: 'rubberfloor', density: 1500, friction: 1, bounce: .5, hit: 'rubber' });
M('plastic.pet', 'PET (clear bottle)', 'P', '#ffffff', { rough: .03, ior: 1.575, trans: 1, absorb: '#eef6fb', depth: 1, density: 1380, friction: .4, bounce: .5, hit: 'plastic' });
M('plastic.ptfe', 'PTFE (Teflon)', 'P', '#f4f4f0', { rough: .4, ior: 1.35, sss: .5, density: 2200, friction: .05, frictionRule: 'min', bounce: .4, hit: 'plastic' });
M('plastic.vinyl', 'Vinyl (glossy black)', 'P', '#0c0c0d', { rough: .2, ior: 1.54, density: 1400, friction: .5, bounce: .4, hit: 'plastic' });
M('plastic.epoxy', 'Epoxy resin (clear)', 'P', '#ffffff', { rough: .02, ior: 1.55, trans: 1, absorb: '#f3e3b0', depth: 1.5, density: 1150, friction: .45, bounce: .4, hit: 'plastic' });
M('plastic.fibreglass', 'Fibreglass', 'P', '#cfd8c4', { rough: .45, coat: .5, sss: .2, pattern: 'weave', color2: '#b9c4ac', amount: .3, bump: .2, density: 1900, friction: .45, bounce: .4, hit: 'plastic' });
M('rubber.neoprene', 'Neoprene foam', 'P', '#1a1b1e', { rough: .95, pattern: 'cells', variant: 2, color2: '#0a0a0b', scale: 2.5, amount: .5, bump: .4, density: 150, friction: .9, bounce: .5, hit: 'rubber' });
M('plastic.bakelite', 'Bakelite', 'P', '#3b1c10', { rough: .2, ior: 1.6, pattern: 'patches', color2: '#1e0d07', rough2: .2, amount: .4, bump: 0, density: 1300, friction: .45, bounce: .4, hit: 'plastic' });
M('plastic.translucent', 'Translucent plastic (milky)', 'P', '#f3f3ee', { rough: .35, ior: 1.49, sss: .85, sssColor: '#f4fbff', density: 920, friction: .4, bounce: .5, hit: 'plastic' });
M('gem.amethyst_cluster', 'Amethyst crystal cluster', 'C', '#7b4fb0', { rough: .1, ior: 1.54, coat: .5, sss: .3, sssColor: '#c79cff', pattern: 'stones', color2: '#3a1c5e', amount: .5, bump: 1, ptg: 'crystals', ptgIso: 1, density: 2650, friction: .4, bounce: .4, hit: 'glass' });
M('gem.quartz_cluster', 'Quartz crystal cluster', 'C', '#e6e6ea', { rough: .1, ior: 1.54, coat: .5, sss: .4, pattern: 'stones', color2: '#a9a9b0', amount: .5, bump: 1, ptg: 'crystals', ptgP: { gem: 'quartz' }, ptgIso: 1, density: 2650, friction: .4, bounce: .4, hit: 'glass' });
M('gem.agate', 'Agate', 'C', '#b0623a', { rough: .1, ior: 1.54, sss: .4, sssColor: '#ffb070', pattern: 'strata', color2: '#e6d6c0', amount: .8, scale: 2, bump: 0, ptg: 'travertine', ptgP: { stone: 'agate', tiles: 1 }, density: 2600, friction: .4, bounce: .4, hit: 'glass' });
M('glass.mirror', 'Mirror', 'C', '#f4f6f6', { metal: 1, rough: .01, density: 2500, friction: .4, bounce: .6, hit: 'glass' });
M('glass.tinted', 'Tinted glass (grey)', 'C', '#ffffff', { rough: 0, ior: 1.52, trans: 1, absorb: '#7d8388', depth: 1.2, density: 2500, friction: .4, bounce: .6, hit: 'glass' });
M('glass.cobalt', 'Cobalt blue glass', 'C', '#ffffff', { rough: .01, ior: 1.52, trans: 1, absorb: '#1b3fb0', depth: 1, density: 2500, friction: .4, bounce: .6, hit: 'glass' });
M('glass.crystal', 'Lead crystal', 'C', '#ffffff', { rough: 0, ior: 1.7, trans: 1, disp: .6, density: 3100, friction: .4, bounce: .6, hit: 'glass' });
M('gem.amethyst', 'Amethyst', 'C', '#ffffff', { rough: .01, ior: 1.544, trans: 1, disp: .3, absorb: '#9a4fd0', depth: .9, density: 2650, friction: .2, bounce: .5, hit: 'glass' });
M('gem.garnet', 'Garnet', 'C', '#ffffff', { rough: .01, ior: 1.8, trans: 1, disp: .3, absorb: '#8a1020', depth: .7, density: 4000, friction: .2, bounce: .5, hit: 'glass' });
M('gem.rose_quartz', 'Rose quartz', 'C', '#ffffff', { rough: .12, ior: 1.544, trans: .85, absorb: '#f3b6c2', depth: 1.2, sss: .2, sssColor: '#ffd0da', density: 2650, friction: .3, bounce: .5, hit: 'glass' });
M('gem.opal', 'Opal', 'C', '#e8eef0', { rough: .15, ior: 1.45, sss: .6, sssColor: '#d0f0ff', film: .8, filmNm: 520, density: 2100, friction: .4, bounce: .4, hit: 'ceramic' });
M('gem.turquoise', 'Turquoise', 'C', '#3fb8b0', { rough: .35, ior: 1.62, sss: .2, pattern: 'veins', color2: '#3a2a1c', amount: .35, bump: .05, density: 2700, friction: .4, bounce: .3, hit: 'ceramic' });
M('gem.lapis', 'Lapis lazuli', 'C', '#1f3fa0', { rough: .3, ior: 1.5, pattern: 'speckle', color2: '#d9b84a', metal2: 1, rough2: .3, amount: .25, bump: 0, density: 2800, friction: .4, bounce: .3, hit: 'ceramic' });
M('ice.snow_prints', 'Snow with footprints', 'L', '#eef2f6', { rough: .96, sss: .8, sssColor: '#dceaff', pattern: 'grains', variant: 1, color2: '#ffffff', amount: .3, scale: 1.5, bump: .4, ptg: 'snowprints', density: 250, friction: .3, bounce: .02, hit: 'snow' });
M('ice.sastrugi', 'Wind-carved snow', 'L', '#eef3f8', { rough: .93, sss: .8, sssColor: '#dceaff', pattern: 'grains', variant: 1, color2: '#ffffff', amount: .3, scale: 1.5, bump: .5, ptg: 'sastrugi', density: 350, friction: .25, bounce: .02, hit: 'snow' });
M('ice.melting', 'Melting snow', 'L', '#dfe6ea', { rough: .8, sss: .6, sssColor: '#dceaff', pattern: 'patches', color2: '#5a5448', rough2: .9, amount: .35, bump: .5, ptg: 'melting', ptgIso: 1, ptgPuddle: .2, density: 500, friction: .2, bounce: .02, hit: 'snow' });
M('ice.ski_tracks', 'Ski tracks', 'L', '#f0f4f8', { rough: .9, sss: .8, sssColor: '#dceaff', pattern: 'grains', variant: 1, color2: '#ffffff', amount: .3, scale: 1.5, bump: .3, ptg: 'skitracks', density: 400, friction: .1, frictionRule: 'min', bounce: .02, hit: 'snow' });
M('ice.frozen_leaves', 'Frozen leaves', 'L', '#8a7a5c', { rough: .6, pattern: 'patches', color2: '#e6eef2', rough2: .5, amount: .4, bump: .4, ptg: 'frozenleaves', ptgIso: 1, density: 500, friction: .3, bounce: .05, hit: 'ice' });
M('ice.glacier', 'Glacier ice', 'L', '#a9cfe0', { rough: .3, ior: 1.31, sss: .6, sssColor: '#9fe0ff', pattern: 'veins', color2: '#eaf6fb', amount: .4, bump: .5, ptg: 'glacier', density: 900, friction: .05, frictionRule: 'min', bounce: .05, hit: 'ice' });
M('ice.hoarfrost', 'Hoarfrost', 'L', '#dfeaf2', { rough: .7, sss: .5, sssColor: '#dff3ff', pattern: 'grains', variant: 1, color2: '#ffffff', amount: .5, scale: 2, bump: .6, ptg: 'hoarfrost', ptgIso: 1, density: 300, friction: .2, bounce: .02, hit: 'ice' });
M('ice.rink', 'Ice rink', 'L', '#dfeef5', { rough: .08, ior: 1.31, sss: .4, sssColor: '#dff3ff', pattern: 'brushed', amount: .3, bump: .1, ptg: 'rink', ptgP: { marks: 'no' }, ptgIso: 1, density: 917, friction: .02, frictionRule: 'min', bounce: .05, hit: 'ice' });
M('ice.fractured', 'Fractured ice (glowing)', 'L', '#7fb6c9', { rough: .15, ior: 1.31, sss: .5, sssColor: '#8fe8ff', pattern: 'cracks', color2: '#dff6ff', amount: .15, bump: .3, ptg: 'fracturedice', ptgIso: 1, density: 917, friction: .03, frictionRule: 'min', bounce: .05, hit: 'ice' });
M('liquid.lava_flow', 'Lava (flowing)', 'L', '#2a120a', { rough: .7, emit: '#ff5a10', glow: 3, emitMask: 1, pattern: 'cracks', color2: '#a02806', amount: .6, scale: .7, bump: .6, ptg: 'lava', ptgP: { style: 'flow' }, density: 2600, friction: .6, bounce: 0, hit: 'lava' });
M('liquid.sea', 'Sea water', 'L', '#ffffff', { rough: .02, ior: 1.34, trans: 1, absorb: '#2f8f9f', depth: 1.2, pattern: 'ripples', bump: .5, density: 1025, friction: .05, bounce: 0, hit: 'water' });
M('liquid.crude_oil', 'Crude oil', 'L', '#050505', { rough: .04, ior: 1.47, film: .25, filmNm: 420, pattern: 'ripples', bump: .15, density: 870, friction: .03, bounce: 0, hit: 'water' });
M('liquid.wine', 'Red wine', 'L', '#ffffff', { rough: 0, ior: 1.345, trans: 1, absorb: '#7a0a22', depth: .6, density: 990, friction: .05, bounce: 0, hit: 'water' });
M('liquid.coffee', 'Coffee', 'L', '#2a1408', { rough: .01, ior: 1.34, trans: .85, absorb: '#5a2c0c', depth: .35, density: 1000, friction: .05, bounce: 0, hit: 'water' });
M('liquid.blood', 'Blood', 'L', '#5a0508', { rough: .08, ior: 1.35, sss: .5, sssColor: '#c00012', density: 1060, friction: .05, bounce: 0, hit: 'water' });
M('liquid.ink', 'Ink (black)', 'L', '#06070a', { rough: .03, ior: 1.36, density: 1050, friction: .05, bounce: 0, hit: 'water' });
M('liquid.juice', 'Orange juice', 'L', '#f29a1c', { rough: .15, ior: 1.35, sss: .9, sssColor: '#ffb640', density: 1045, friction: .05, bounce: 0, hit: 'water' });
M('liquid.slime', 'Slime', 'L', '#58c41a', { rough: .08, ior: 1.4, coat: 1, sss: .85, sssColor: '#b6ff4a', pattern: 'ripples', bump: .3, density: 1100, friction: .1, bounce: 0, hit: 'water' });
M('fabric.quilted', 'Quilted velvet', 'F', '#6a1026', { rough: .95, sheen: .9, sheenColor: '#ff8fa0', pattern: 'fuzz', color2: '#4a0a18', scale: 2, amount: .3, bump: .4, ptg: 'quilted', density: 400, friction: .8, bounce: .2, hit: 'cloth' });
M('fabric.quilted_leather', 'Quilted leather', 'F', '#5a2f1c', { rough: .5, pattern: 'leather', color2: '#3a1c10', amount: .5, bump: .5, ptg: 'quilted', ptgP: { fabric: 'leather' }, density: 860, friction: .7, bounce: .2, hit: 'cloth' });
M('fabric.tartan', 'Tartan', 'F', '#8a1c22', { rough: .95, sheen: .4, pattern: 'weave', variant: 1, color2: '#1c3a2a', scale: .5, amount: .9, bump: .5, ptg: 'plaid', density: 500, friction: .7, bounce: .1, hit: 'cloth' });
M('fabric.gingham', 'Gingham', 'F', '#d8dde6', { rough: .95, sheen: .3, pattern: 'weave', color2: '#3f6ab0', scale: .5, amount: .9, bump: .4, ptg: 'plaid', ptgP: { sett: 'gingham' }, density: 400, friction: .7, bounce: .1, hit: 'cloth' });
M('fabric.tweed', 'Tweed (wool)', 'F', '#6e3a34', { rough: 1, sheen: .6, pattern: 'weave', variant: 1, color2: '#3f2420', amount: .6, bump: .7, ptg: 'burlap', ptgP: { cloth: 'wool', weave: 'twill', threads: 28, fuzz: .9, gaps: .15 }, density: 450, friction: .75, bounce: .1, hit: 'cloth' });
M('fabric.leather_black', 'Black leather', 'F', '#161616', { rough: .5, pattern: 'leather', color2: '#050505', amount: .5, bump: .5, ptg: 'leather', ptgP: { color: 'black', stitch: 'no' }, ptgIso: 1, density: 860, friction: .7, bounce: .2, hit: 'cloth' });
M('fabric.leather_tan', 'Tan leather', 'F', '#b5834f', { rough: .55, pattern: 'leather', color2: '#8a5e34', amount: .5, bump: .5, ptg: 'leather', ptgP: { color: 'tan', stitch: 'no' }, ptgIso: 1, density: 860, friction: .7, bounce: .2, hit: 'cloth' });
M('fabric.carpet_tiles', 'Carpet tiles (grey)', 'F', '#7b7d80', { rough: 1, sheen: .5, pattern: 'fuzz', variant: 1, color2: '#5a5c5f', scale: 2, amount: .5, bump: .7, ptg: 'carpet', ptgP: { pattern: 'tile', color: 'grey' }, density: 300, friction: .8, bounce: .1, hit: 'cloth' });
M('fabric.linen', 'Linen', 'F', '#d9cfb8', { rough: .9, sheen: .3, pattern: 'weave', color2: '#c6baa0', scale: 1.3, amount: .5, bump: .5, density: 600, friction: .6, bounce: .1, hit: 'cloth' });
M('fabric.satin', 'Satin', 'F', '#c21d3a', { rough: .28, aniso: .7, sheen: .6, sheenColor: '#ffc0cc', pattern: 'weave', variant: 2, color2: '#a81530', scale: 2.4, amount: .15, bump: .1, density: 700, friction: .25, bounce: .1, hit: 'cloth' });
M('fabric.corduroy', 'Corduroy', 'F', '#6b4a2c', { rough: .95, sheen: .8, sheenColor: '#d9b48a', pattern: 'brushed', scale: .3, amount: 1, bump: 1, density: 500, friction: .75, bounce: .1, hit: 'cloth' });
M('fabric.knit', 'Knit wool', 'F', '#b8b2a4', { rough: 1, sheen: .7, pattern: 'weave', variant: 1, color2: '#9c9588', scale: .6, amount: .7, bump: .9, density: 300, friction: .75, bounce: .1, hit: 'cloth' });
M('fabric.fur', 'Fur', 'F', '#5a3d24', { rough: 1, sheen: 1, sheenColor: '#e0b888', pattern: 'fuzz', variant: 1, color2: '#3a2412', scale: 1.4, amount: .7, bump: 1, density: 200, friction: .6, bounce: .1, hit: 'cloth' });
M('fabric.patent', 'Patent leather', 'F', '#0a0a0b', { rough: .3, coat: 1, coatRough: .02, density: 900, friction: .5, bounce: .2, hit: 'cloth' });
M('fabric.towel', 'Towel (terry)', 'F', '#e9eef2', { rough: 1, sheen: .6, pattern: 'fuzz', variant: 1, color2: '#d4dbe2', scale: 2.2, amount: .5, bump: .8, density: 250, friction: .8, bounce: .1, hit: 'cloth' });
M('ground.footpath', 'Footpath', 'N', '#7a6a55', { rough: .97, pattern: 'grains', color2: '#57493a', amount: .5, bump: .6, ptg: 'footpath', ptgIso: 1, density: 1600, friction: .7, bounce: .05, hit: 'dirt' });
M('ground.ploughed', 'Ploughed field', 'N', '#4d3a2a', { rough: 1, pattern: 'grains', color2: '#33261a', amount: .6, bump: 1, ptg: 'ploughed', density: 1300, friction: .6, bounce: .02, hit: 'dirt' });
M('ground.trampled', 'Trampled mud', 'N', '#4a3a2b', { rough: .6, pattern: 'grains', color2: '#2f2318', amount: .5, bump: .8, ptg: 'trampled', ptgIso: 1, ptgPuddle: .3, density: 1700, friction: .3, bounce: .02, hit: 'dirt' });
M('plant.meadow', 'Wildflower meadow', 'N', '#5d7d2f', { rough: 1, sheen: .4, sheenColor: '#c8e07a', pattern: 'fuzz', variant: 1, color2: '#d9c04a', amount: .5, bump: .9, ptg: 'meadow', ptgIso: 1, density: 1100, friction: .5, bounce: .05, hit: 'dirt' });
M('plant.dry_grass', 'Dry grassland', 'N', '#a8935a', { rough: 1, sheen: .3, sheenColor: '#e6d69a', pattern: 'fuzz', variant: 1, color2: '#7a6238', amount: .6, bump: .8, ptg: 'savanna', ptgIso: 1, density: 1200, friction: .55, bounce: .05, hit: 'dirt' });
M('plant.patchy_grass', 'Patchy grass', 'N', '#6f7a45', { rough: 1, pattern: 'fuzz', variant: 1, color2: '#6a5640', amount: .8, bump: .8, ptg: 'patchy', ptgIso: 1, density: 1300, friction: .55, bounce: .05, hit: 'dirt' });
M('plant.grass_rocks', 'Grass with rocks', 'N', '#62703f', { rough: 1, pattern: 'stones', color2: '#4f6e2c', amount: .9, scale: .5, bump: 1, ptg: 'grassrocks', ptgIso: 1, density: 1600, friction: .6, bounce: .1, hit: 'dirt' });
M('ground.wet_beach', 'Wet beach sand', 'N', '#a89878', { rough: .5, pattern: 'grains', color2: '#8a7a5c', amount: .3, bump: .4, ptg: 'wetbeach', ptgPuddle: .15, density: 1900, friction: .5, bounce: .02, hit: 'dirt' });
M('ground.dunes', 'Desert dunes', 'N', '#d9b47a', { rough: .95, pattern: 'grains', variant: 1, color2: '#b98f55', amount: .3, bump: .5, ptg: 'dunes', density: 1600, friction: .6, bounce: .02, hit: 'dirt' });
M('ground.sand_prints', 'Sand with footprints', 'N', '#d6c49a', { rough: .95, pattern: 'grains', variant: 1, color2: '#b9a374', amount: .3, bump: .5, ptg: 'sandprints', density: 1600, friction: .6, bounce: .02, hit: 'dirt' });
M('ground.sand_desert', 'Desert sand', 'N', '#d2a56a', { rough: .95, pattern: 'grains', variant: 1, color2: '#b0824a', amount: .3, bump: .5, ptg: 'sand', ptgP: { sand: 'desert' }, density: 1600, friction: .6, bounce: .02, hit: 'dirt' });
M('ground.sand_black', 'Black sand (volcanic)', 'N', '#2a2a2c', { rough: .9, pattern: 'grains', variant: 1, color2: '#4a4a4e', amount: .3, bump: .5, ptg: 'sand', ptgP: { sand: 'black' }, density: 1800, friction: .6, bounce: .02, hit: 'dirt' });
M('ground.pea_gravel', 'Pea gravel', 'N', '#b9a888', { rough: .9, pattern: 'stones', color2: '#8a7a5e', amount: .5, scale: 2.2, bump: 1, ptg: 'gravel', ptgP: { color: 'beige', size: 28 }, ptgIso: 1, density: 1700, friction: .65, bounce: .1, hit: 'dirt' });
M('ground.seaweed', 'Seaweed shore', 'N', '#6a6a45', { rough: .5, pattern: 'patches', color2: '#3a4a22', rough2: .3, amount: .5, bump: .6, ptg: 'seaweed', ptgIso: 1, density: 1500, friction: .3, bounce: .02, hit: 'dirt' });
M('ground.desert_pavement', 'Desert pavement', 'N', '#8a6a4c', { rough: .9, pattern: 'stones', color2: '#4a3626', amount: .5, scale: 1.6, bump: .9, ptg: 'desertpave', ptgIso: 1, density: 1900, friction: .7, bounce: .1, hit: 'dirt' });
M('ground.sea_floor', 'Sea floor', 'N', '#6f8a80', { rough: .8, pattern: 'stones', color2: '#c96a5a', amount: .4, bump: .9, ptg: 'seafloor', ptgIso: 1, density: 1800, friction: .6, bounce: .05, hit: 'dirt' });
M('ground.mossy_cliff', 'Mossy cliff', 'N', '#5f6a4a', { rough: .95, pattern: 'strata', color2: '#3e5e21', amount: .6, bump: 1, ptg: 'mossycliff', density: 2500, friction: .7, bounce: .15 });
M('ground.peat_bog', 'Peat bog', 'N', '#4a3a26', { rough: .7, pattern: 'fuzz', variant: 1, color2: '#7a3a22', amount: .5, bump: .9, ptg: 'peatbog', ptgIso: 1, ptgPuddle: .28, density: 1100, friction: .35, bounce: .02, hit: 'dirt' });
M('ground.moon', 'Moon surface', 'N', '#8f8f8f', { rough: 1, pattern: 'pitted', color2: '#5a5a5a', scale: .4, amount: .6, bump: 1, ptg: 'moon', ptgIso: 1, density: 1500, friction: .7, bounce: .05, hit: 'dirt' });
M('ground.mars', 'Mars surface', 'N', '#a8573a', { rough: 1, pattern: 'pitted', color2: '#6a3220', scale: .4, amount: .6, bump: 1, ptg: 'moon', ptgP: { tone: 'mars' }, ptgIso: 1, density: 1500, friction: .7, bounce: .05, hit: 'dirt' });
M('ground.ash', 'Ash', 'N', '#9a9792', { rough: 1, pattern: 'grains', color2: '#d4d2cc', amount: .5, bump: .5, density: 600, friction: .5, bounce: .02, hit: 'dirt' });
M('plant.lily_pads', 'Lily pads', 'N', '#3f6a34', { rough: .4, pattern: 'cells', variant: 1, color2: '#1c3a3a', scale: .4, amount: .5, bump: .3, ptg: 'lilypads', ptgIso: 1, ptgPuddle: .3, density: 1000, friction: .2, bounce: 0, hit: 'water' });
M('plant.duckweed', 'Duckweed pond', 'N', '#5f8a2c', { rough: .6, pattern: 'grains', color2: '#1c3a2a', scale: 1.6, amount: .6, bump: .2, ptg: 'duckweed', ptgIso: 1, ptgPuddle: .3, density: 1000, friction: .1, bounce: 0, hit: 'water' });
M('plant.reed_bed', 'Reed bed', 'N', '#7a7a48', { rough: .8, pattern: 'bark', color2: '#3a4a2a', amount: .6, bump: .9, ptg: 'reedbed', ptgIso: 1, ptgPuddle: .3, density: 1000, friction: .4, bounce: .02, hit: 'water' });
M('plant.swamp_roots', 'Swamp roots', 'N', '#4a4a34', { rough: .7, pattern: 'bark', color2: '#26301c', amount: .7, bump: 1, ptg: 'swamproots', ptgIso: 1, ptgPuddle: .3, density: 1100, friction: .4, bounce: .05, hit: 'wood' });
M('plant.leaf_litter', 'Leaf litter', 'N', '#8a5a2c', { rough: .85, pattern: 'patches', color2: '#b98a2c', amount: .5, bump: .7, ptg: 'leaflitter', ptgIso: 1, density: 300, friction: .5, bounce: .05, hit: 'dirt' });
M('plant.pine_needles', 'Pine needles', 'N', '#7a5a34', { rough: .9, pattern: 'fuzz', color2: '#4a3620', amount: .6, bump: .8, ptg: 'pineneedles', ptgIso: 1, density: 250, friction: .45, bounce: .05, hit: 'dirt' });
M('plant.tree_roots', 'Tree roots', 'N', '#5a4a34', { rough: .9, pattern: 'bark', color2: '#2e2318', amount: .7, bump: 1, ptg: 'treeroots', ptgIso: 1, density: 900, friction: .7, bounce: .15, hit: 'wood' });
M('plant.mulch', 'Bark mulch', 'N', '#5e4028', { rough: .95, pattern: 'stones', color2: '#2e1e12', scale: 1.8, amount: .6, bump: 1, ptg: 'mulch', ptgIso: 1, density: 350, friction: .6, bounce: .05, hit: 'wood' });
M('plant.birch_bark', 'Birch bark', 'N', '#e2ddd0', { rough: .7, pattern: 'bark', color2: '#3a342c', amount: .3, bump: .5, ptg: 'bark', ptgP: { tree: 'birch' }, density: 600, friction: .6, bounce: .2, hit: 'wood' });
M('plant.pine_bark', 'Pine bark', 'N', '#7a5238', { rough: .96, pattern: 'bark', color2: '#3a2416', amount: .8, bump: 1, ptg: 'bark', ptgP: { tree: 'pine' }, density: 450, friction: .8, bounce: .2, hit: 'wood' });
M('plant.straw', 'Straw', 'N', '#d9bd6a', { rough: .8, sheen: .3, sheenColor: '#fff0b0', aniso: .4, pattern: 'brushed', scale: .5, amount: 1, bump: .9, density: 100, friction: .5, bounce: .05, hit: 'cloth' });
M('organic.scales', 'Scales (dragon)', 'O', '#2f6a34', { rough: .35, coat: .6, pattern: 'cells', color2: '#163a1c', scale: .6, amount: .5, bump: .9, ptg: 'scales', density: 1200, friction: .5, bounce: .2, hit: 'flesh' });
M('organic.honeycomb', 'Honeycomb', 'O', '#e0a020', { rough: .4, sss: .7, sssColor: '#ffc850', pattern: 'cells', color2: '#a86a10', scale: .5, amount: .5, bump: 1, ptg: 'honeycomb', density: 960, friction: .6, bounce: .1, hit: 'plastic' });
M('organic.ivory', 'Ivory', 'O', '#f2e9d2', { rough: .3, ior: 1.54, sss: .5, sssColor: '#ffe2b0', pattern: 'veins', color2: '#e0d2b0', amount: .1, bump: 0, density: 1850, friction: .4, bounce: .3, hit: 'ceramic' });
M('organic.horn', 'Horn', 'O', '#4a3a2a', { rough: .3, ior: 1.54, sss: .4, sssColor: '#ffb870', pattern: 'strata', color2: '#c9b48a', scale: 1.5, amount: .6, bump: .05, density: 1300, friction: .4, bounce: .3, hit: 'plastic' });
M('organic.shell', 'Seashell', 'O', '#f0e2d2', { rough: .3, ior: 1.53, film: .25, filmNm: 450, pattern: 'strata', color2: '#d9a98a', scale: 2.5, amount: .5, bump: .3, density: 2700, friction: .4, bounce: .3, hit: 'ceramic' });
M('organic.eggshell', 'Eggshell', 'O', '#efe0c8', { rough: .6, sss: .3, sssColor: '#ffe8c0', pattern: 'pitted', color2: '#e0d0b4', scale: 3, amount: .08, bump: .15, density: 2200, friction: .5, bounce: .2, hit: 'ceramic' });
M('organic.beeswax', 'Beeswax', 'O', '#e2b040', { rough: .45, ior: 1.44, sss: .9, sssColor: '#ffc850', density: 960, friction: .5, bounce: .1, hit: 'plastic' });
M('organic.leaf', 'Green leaf', 'O', '#3f7a22', { rough: .45, coat: .3, sss: .6, sssColor: '#b8e040', pattern: 'veins', color2: '#9cc45a', scale: 2, amount: .3, bump: .2, density: 700, friction: .4, bounce: .1, hit: 'cloth' });
M('food.cheese', 'Cheese', 'O', '#f0c040', { rough: .5, ior: 1.45, sss: .8, sssColor: '#ffd870', pattern: 'cells', variant: 2, color2: '#d9a020', scale: .6, amount: .3, bump: .6, density: 1100, friction: .6, bounce: .1, hit: 'flesh' });
M('food.bread', 'Bread crust', 'O', '#b9772c', { rough: .85, sss: .2, sssColor: '#ffb060', pattern: 'patches', color2: '#7a4418', amount: .45, bump: .5, density: 300, friction: .6, bounce: .1, hit: 'cloth' });
M('food.orange_peel', 'Orange peel', 'O', '#f08a12', { rough: .45, coat: .2, sss: .5, sssColor: '#ffb040', pattern: 'pitted', color2: '#d87808', scale: 2.4, amount: .5, bump: .5, density: 900, friction: .5, bounce: .2, hit: 'flesh' });
M('paint.enamel', 'Enamel paint (gloss)', 'X', '#1c5fb8', { rough: .08, coat: 1, coatRough: .02, density: 1200, friction: .4, bounce: .4, hit: 'metal' });
M('paint.powder_coat', 'Powder coat (satin)', 'X', '#2a2c30', { rough: .5, pattern: 'pitted', color2: '#1e2024', scale: 3, amount: .05, bump: .15, density: 1400, friction: .45, bounce: .4, hit: 'metal' });
M('paint.chipped_steel', 'Chipped paint on steel', 'X', '#a82a22', { rough: .5, pattern: 'patches', color2: '#5e2f1c', rough2: .9, amount: .4, bump: .4, ptg: 'chippedpaint', ptgP: { base: 'metal', color: 'red', grime: 0 }, ptgIso: 1, ptgMetal: 0, density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('paint.peeling_wood', 'Peeling paint on wood', 'X', '#dcd9d0', { rough: .6, pattern: 'patches', color2: '#8a6a48', rough2: .8, amount: .4, bump: .4, ptg: 'chippedpaint', ptgP: { base: 'wood', color: 'white', grime: 0 }, density: 600, friction: .55, bounce: .3, hit: 'wood' });
M('paint.pearlescent', 'Pearlescent paint', 'X', '#f2efe9', { rough: .3, coat: 1, coatRough: .03, film: .5, filmNm: 420, pattern: 'flakes', amount: .3, bump: 0, density: 1200, friction: .4, bounce: .4, hit: 'metal' });
M('paint.gold_leaf', 'Gold leaf', 'X', '#ffd77a', { metal: 1, rough: .2, pattern: 'tiles', color2: '#e6b84f', metal2: 1, rough2: .35, scale: 1.5, amount: .2, bump: .15, density: 19300, friction: .4, bounce: .2, hit: 'metal' });
M('paint.chalkboard', 'Chalkboard', 'X', '#22382c', { rough: .92, pattern: 'patches', color2: '#5a6a60', rough2: 1, amount: .25, bump: .05, density: 2700, friction: .7, bounce: .2 });
M('paint.matte_black', 'Matte black', 'X', '#0d0d0e', { rough: 1, spec: .5, density: 1200, friction: .5, bounce: .3, hit: 'plastic' });
M('special.hazard', 'Hazard floor', 'X', '#c9a51c', { rough: .6, pattern: 'speckle', color2: '#1c1c1e', amount: .4, bump: .3, ptg: 'hazard', density: 2400, friction: .8, bounce: .15 });
M('special.circuit', 'Circuit board', 'X', '#1f6a3a', { rough: .35, coat: .5, pattern: 'tiles', color2: '#c9a13f', metal2: 1, rough2: .3, scale: 3, amount: .3, bump: .3, ptg: 'circuit', density: 1850, friction: .45, bounce: .3, hit: 'plastic' });
M('special.scifi', 'Sci-fi panels', 'X', '#4a5058', { metal: .8, rough: .4, pattern: 'tiles', color2: '#22262c', metal2: .8, rough2: .5, scale: .6, amount: .3, bump: .4, ptg: 'scifi', density: 4500, friction: .5, bounce: .4, hit: 'metal' });
M('special.alien', 'Alien flesh', 'X', '#a04a4a', { rough: .35, coat: .4, sss: .7, sssColor: '#ff4040', pattern: 'veins', color2: '#5a1c2a', amount: .5, bump: .6, ptg: 'organic', ptgIso: 1, density: 1050, friction: .6, bounce: .3, hit: 'flesh' });
M('special.neon', 'Neon tube', 'X', '#ff2bd0', { rough: .2, emit: '#ff2bd0', glow: 3, density: 2500, friction: .4, bounce: .5, hit: 'glass' });
M('special.glow', 'Glow in the dark', 'X', '#c9f0c0', { rough: .6, sss: .5, sssColor: '#a0ffb0', emit: '#5cff8a', glow: .7, density: 1100, friction: .5, bounce: .4, hit: 'plastic' });
M('special.hologram', 'Hologram foil', 'X', '#d0d0d4', { metal: 1, rough: .15, film: 1, filmNm: 600, pattern: 'flakes', amount: .5, bump: 0, density: 1400, friction: .4, bounce: .2, hit: 'plastic' });
M('special.oil_slick', 'Oil slick', 'X', '#060608', { rough: .05, coat: 1, film: .9, filmNm: 480, pattern: 'ripples', bump: .2, density: 900, friction: .03, bounce: 0, hit: 'water' });
M('special.graphite', 'Graphite', 'X', '#3a3b3e', { metal: .6, rough: .35, aniso: .3, pattern: 'brushed', amount: .3, bump: .15, density: 2200, friction: .15, bounce: .2, hit: 'ceramic' });
M('special.beetle', 'Beetle shell (iridescent)', 'X', '#0f3a1c', { metal: .5, rough: .15, coat: 1, film: .9, filmNm: 560, pattern: 'pitted', color2: '#0a2a14', scale: 3, amount: .15, bump: .2, density: 1300, friction: .4, bounce: .3, hit: 'plastic' });
M('metal.tin', 'Tin', 'M', '#d3d4d5', { metal: 1, rough: .3, density: 7310, friction: .5, bounce: .3, hit: 'metal' });
M('metal.palladium', 'Palladium', 'M', '#cfccc6', { metal: 1, rough: .12, density: 12020, friction: .4, bounce: .4, hit: 'metal' });
M('metal.white_gold', 'White gold', 'M', '#e6e2d6', { metal: 1, rough: .1, density: 15600, friction: .4, bounce: .3, hit: 'metal' });
M('metal.silver_tarnished', 'Tarnished silver', 'M', '#cfcac0', { metal: 1, rough: .3, pattern: 'patches', color2: '#4a4038', rough2: .6, metal2: 1, amount: .45, bump: .1, density: 10490, friction: .4, bounce: .4, hit: 'metal' });
M('metal.bismuth', 'Bismuth (rainbow oxide)', 'M', '#c8c0c8', { metal: 1, rough: .2, film: .9, filmNm: 520, pattern: 'cells', color2: '#9aa0b8', metal2: 1, amount: .3, scale: .5, bump: .5, density: 9780, friction: .4, bounce: .2, hit: 'metal' });
M('metal.titanium_anodized', 'Titanium (anodized, rainbow)', 'M', '#b8b4c8', { metal: 1, rough: .28, film: .8, filmNm: 450, density: 4500, friction: .5, bounce: .4, hit: 'metal' });
M('metal.mill_scale', 'Hot-rolled steel (mill scale)', 'M', '#5a5e66', { metal: 1, rough: .55, pattern: 'patches', color2: '#3a3c42', rough2: .75, metal2: .6, amount: .5, bump: .25, density: 7850, friction: .6, bounce: .4, hit: 'metal' });
M('metal.stainless_satin', 'Stainless steel (satin)', 'M', '#c9cbcc', { metal: 1, rough: .38, aniso: .7, pattern: 'brushed', amount: .35, bump: .15, density: 8000, friction: .5, bounce: .4, hit: 'metal' });
M('metal.steel_blasted', 'Sandblasted steel', 'M', '#a8aaad', { metal: 1, rough: .72, pattern: 'pitted', color2: '#96989b', metal2: 1, rough2: .8, amount: .4, scale: 2.5, bump: .15, density: 7850, friction: .7, bounce: .4, hit: 'metal' });
M('metal.cast_aluminium', 'Cast aluminium', 'M', '#c4c6c8', { metal: 1, rough: .6, pattern: 'pitted', color2: '#aeb0b3', metal2: 1, rough2: .7, amount: .5, scale: 1.2, bump: .4, density: 2700, friction: .6, bounce: .35, hit: 'metal' });
M('metal.brass_brushed', 'Brushed brass', 'M', '#dcbf6a', { metal: 1, rough: .32, aniso: .6, pattern: 'brushed', amount: .45, bump: .2, density: 8500, friction: .5, bounce: .35, hit: 'metal' });
M('metal.brass_antique', 'Antique brass', 'M', '#b8975a', { metal: 1, rough: .45, pattern: 'patches', color2: '#5a452a', rough2: .7, metal2: .7, amount: .5, bump: .15, density: 8500, friction: .5, bounce: .35, hit: 'metal' });
M('metal.bronze_oiled', 'Oil-rubbed bronze', 'M', '#4a3a2c', { metal: 1, rough: .5, pattern: 'patches', color2: '#8a6a40', metal2: 1, rough2: .35, amount: .25, bump: .05, density: 8800, friction: .5, bounce: .35, hit: 'metal' });
M('metal.black_chrome', 'Black chrome', 'M', '#3a3c40', { metal: 1, rough: .04, density: 7190, friction: .4, bounce: .4, hit: 'metal' });
M('metal.chain_mail', 'Chain mail', 'M', '#a8aaae', { metal: 1, rough: .4, pattern: 'weave', color2: '#3a3c40', metal2: 1, rough2: .7, scale: 1, amount: .9, bump: 1, density: 4000, friction: .5, bounce: .2, hit: 'metal' });
M('metal.knurled', 'Knurled steel', 'M', '#b4b6b9', { metal: 1, rough: .35, pattern: 'carbon', color2: '#6a6c70', metal2: 1, amount: .7, scale: 1.5, bump: .8, density: 7850, friction: .8, bounce: .4, hit: 'metal' });
M('metal.heat_tint', 'Heat-tinted steel (exhaust blue)', 'M', '#9a9cb0', { metal: 1, rough: .25, film: .7, filmNm: 330, density: 7850, friction: .5, bounce: .4, hit: 'metal' });
M('metal.boiler_plate', 'Boiler plate (riveted, bare)', 'M', '#8a8c90', { metal: 1, rough: .5, pattern: 'pitted', color2: '#6e7074', metal2: 1, rough2: .6, amount: .3, bump: .3, ptg: 'rivets', ptgP: { paint: 'bare' }, density: 7850, friction: .6, bounce: .4, hit: 'metal' });
M('stone.quartzite', 'Quartzite', 'S', '#d9d2c8', { rough: .4, sss: .1, pattern: 'grains', color2: '#b8aea0', amount: .3, bump: .15, density: 2650, friction: .6, bounce: .2 });
M('stone.gneiss', 'Gneiss (banded)', 'S', '#9a9590', { rough: .6, pattern: 'strata', color2: '#3e3c3a', amount: .7, scale: 1.8, bump: .15, density: 2750, friction: .7, bounce: .2 });
M('stone.pumice', 'Pumice', 'S', '#c8c2b8', { rough: .97, pattern: 'pitted', color2: '#9a948a', amount: .9, scale: 1.5, bump: 1, density: 640, friction: .8, bounce: .15 });
M('stone.porphyry', 'Porphyry', 'S', '#6a3a44', { rough: .35, pattern: 'speckle', color2: '#d8c0b8', amount: .5, scale: 1.2, bump: 0, density: 2600, friction: .6, bounce: .2 });
M('stone.diorite', 'Diorite', 'S', '#cfd0cc', { rough: .4, pattern: 'speckle', color2: '#2a2c2e', amount: .55, scale: 1.6, bump: 0, density: 2850, friction: .6, bounce: .2 });
M('stone.conglomerate', 'Conglomerate (puddingstone)', 'S', '#9a7a62', { rough: .8, pattern: 'stones', color2: '#5a4638', amount: .6, scale: .7, bump: .4, density: 2500, friction: .7, bounce: .2 });
M('stone.aggregate', 'Exposed aggregate concrete', 'S', '#a8a296', { rough: .85, pattern: 'stones', color2: '#6e6a62', amount: .5, scale: 2.5, bump: .7, density: 2400, friction: .8, bounce: .15 });
M('stone.cracked_concrete', 'Cracked concrete', 'S', '#a6a39c', { rough: .9, pattern: 'cracks', color2: '#4a4844', amount: .08, scale: .6, bump: .8, density: 2400, friction: .7, bounce: .15 });
M('stone.adobe', 'Adobe', 'S', '#b8875c', { rough: .95, pattern: 'grains', color2: '#96683e', amount: .4, bump: .5, density: 1600, friction: .7, bounce: .1, hit: 'dirt' });
M('stone.rammed_earth', 'Rammed earth', 'S', '#b08a62', { rough: .92, pattern: 'strata', color2: '#8a6644', amount: .5, scale: .6, bump: .3, density: 2000, friction: .7, bounce: .1, hit: 'dirt' });
M('stone.blue_brick', 'Engineering brick (blue)', 'S', '#3c4250', { rough: .5, pattern: 'brick', color2: '#a8a8a4', rough2: .95, bump: .7, density: 2200, friction: .7, bounce: .15 });
M('stone.zellige', 'Zellige tile (teal)', 'S', '#1f7a7a', { rough: .1, ior: 1.52, pattern: 'tiles', color2: '#d8d2c0', rough2: .9, scale: 2, bump: .7, density: 2300, friction: .5, bounce: .3, hit: 'ceramic' });
M('stone.bone_china', 'Bone china', 'S', '#f8f6f0', { rough: .06, ior: 1.5, sss: .6, sssColor: '#fff4e0', density: 2400, friction: .4, bounce: .3, hit: 'ceramic' });
M('stone.raku', 'Raku glaze (crackle)', 'S', '#e8e4d8', { rough: .12, pattern: 'cracks', color2: '#2a2826', amount: .1, scale: 2, bump: .05, density: 2200, friction: .4, bounce: .3, hit: 'ceramic' });
M('stone.venetian_plaster', 'Venetian plaster (polished)', 'S', '#d8c8b0', { rough: .2, pattern: 'patches', color2: '#c4b294', rough2: .3, amount: .5, bump: 0, density: 1700, friction: .5, bounce: .2 });
M('stone.gold_granite', 'Gold granite', 'S', '#c8a868', { rough: .14, pattern: 'speckle', color2: '#5a4428', amount: .5, scale: 1.4, bump: 0, ptg: 'granite', ptgP: { stone: 'gold' }, ptgIso: 1, density: 2700, friction: .5, bounce: .2 });
M('stone.mosaic_warm', 'Roman mosaic (warm)', 'S', '#b8875a', { rough: .5, pattern: 'tiles', color2: '#d8d0c0', rough2: .9, scale: 6, bump: .6, ptg: 'mosaic', ptgP: { palette: 'warm' }, density: 2300, friction: .6, bounce: .2, hit: 'ceramic' });
M('stone.terrazzo_pink', 'Pink terrazzo', 'S', '#e0b8b0', { rough: .14, pattern: 'speckle', variant: 1, color2: '#7a4a48', amount: .4, scale: 1.3, bump: 0, ptg: 'terrazzo', ptgP: { base: 'pink' }, density: 2400, friction: .5, bounce: .2 });
M('wood.ash', 'Ash wood', 'W', '#d8c49a', { rough: .6, pattern: 'wood', color2: '#a88a5a', amount: .6, bump: .3, density: 680, friction: .6, bounce: .35, hit: 'wood' });
M('wood.beech', 'Beech', 'W', '#d9b88a', { rough: .6, pattern: 'wood', color2: '#c09a68', amount: .35, scale: 1.3, bump: .2, density: 720, friction: .6, bounce: .3, hit: 'wood' });
M('wood.rosewood', 'Rosewood', 'W', '#5a2a22', { rough: .4, coat: .3, pattern: 'wood', color2: '#2a1210', amount: .75, bump: .2, density: 850, friction: .5, bounce: .3, hit: 'wood' });
M('wood.zebrawood', 'Zebrawood', 'W', '#c8a468', { rough: .5, pattern: 'wood', color2: '#3a2818', amount: .9, scale: 1.8, bump: .2, density: 800, friction: .6, bounce: .3, hit: 'wood' });
M('wood.wenge', 'Wenge', 'W', '#3a2a20', { rough: .55, pattern: 'wood', color2: '#1a120c', amount: .7, scale: 2.2, bump: .3, density: 870, friction: .6, bounce: .3, hit: 'wood' });
M('wood.purpleheart', 'Purpleheart', 'W', '#6a3058', { rough: .5, pattern: 'wood', color2: '#4a1e3e', amount: .4, bump: .2, density: 880, friction: .6, bounce: .3, hit: 'wood' });
M('wood.balsa', 'Balsa', 'W', '#e8d8b4', { rough: .85, pattern: 'wood', color2: '#d4c098', amount: .25, bump: .15, density: 160, friction: .6, bounce: .2, hit: 'wood' });
M('wood.redwood', 'Redwood', 'W', '#8a4630', { rough: .65, pattern: 'wood', color2: '#5e2c1c', amount: .55, bump: .35, density: 450, friction: .6, bounce: .3, hit: 'wood' });
M('wood.spalted_maple', 'Spalted maple', 'W', '#e0cfa8', { rough: .5, pattern: 'veins', color2: '#2a2420', amount: .45, bump: 0, density: 650, friction: .6, bounce: .3, hit: 'wood' });
M('wood.burl', 'Burl walnut (veneer)', 'W', '#6a4428', { rough: .2, coat: .8, pattern: 'patches', color2: '#2e1c10', amount: .7, scale: 2, bump: 0, density: 650, friction: .4, bounce: .3, hit: 'wood' });
M('wood.barn', 'Reclaimed barn wood', 'W', '#7a6a5a', { rough: .95, pattern: 'wood', color2: '#3e342a', amount: .8, bump: .9, density: 550, friction: .7, bounce: .25, hit: 'wood' });
M('wood.limed_oak', 'Limed oak (whitewashed)', 'W', '#d8d0c0', { rough: .7, pattern: 'wood', color2: '#f0ece2', amount: .5, bump: .3, density: 750, friction: .6, bounce: .3, hit: 'wood' });
M('wood.grey_boards', 'Grey-washed floorboards', 'W', '#a8a49c', { rough: .7, pattern: 'wood', color2: '#7a766e', amount: .5, bump: .3, ptg: 'floorboards', ptgP: { wood: 'grey', gloss: .2 }, density: 700, friction: .6, bounce: .3, hit: 'wood' });
M('wood.white_wicker', 'White wicker', 'W', '#f0ece0', { rough: .7, pattern: 'weave', color2: '#b8b0a0', scale: .8, amount: .9, bump: .9, ptg: 'wicker', ptgP: { tone: 'white' }, density: 400, friction: .6, bounce: .3, hit: 'wood' });
M('plastic.toy_brick', 'Toy brick plastic (red)', 'P', '#c8141c', { rough: .12, ior: 1.53, density: 1050, friction: .4, bounce: .5, hit: 'plastic' });
M('plastic.pu_foam', 'Polyurethane foam (yellow)', 'P', '#e8d070', { rough: 1, pattern: 'cells', color2: '#d0b454', amount: .5, scale: 1, bump: .9, density: 30, friction: .8, bounce: .2, hit: 'cloth' });
M('rubber.latex', 'Latex (glossy black)', 'P', '#0c0c0e', { rough: .08, ior: 1.52, density: 950, friction: .9, bounce: .7, hit: 'plastic' });
M('rubber.gum', 'Natural rubber (gum)', 'P', '#c89a50', { rough: .5, sss: .6, sssColor: '#e8b060', density: 930, friction: .95, bounce: .8, hit: 'plastic' });
M('plastic.cling_film', 'Cling film', 'P', '#ffffff', { rough: .03, ior: 1.5, trans: 1, thin: 1, film: .25, filmNm: 420, density: 920, friction: .6, bounce: .05, hit: 'plastic' });
M('plastic.tarp', 'Tarpaulin (blue)', 'P', '#1a50a8', { rough: .45, pattern: 'weave', color2: '#143f88', scale: 1, amount: .5, bump: .4, density: 950, friction: .5, bounce: .1, hit: 'cloth' });
M('plastic.kevlar', 'Kevlar weave (aramid)', 'P', '#c8a828', { rough: .5, aniso: .5, pattern: 'carbon', color2: '#8a7218', amount: .7, bump: .3, density: 1440, friction: .5, bounce: .3, hit: 'cloth' });
M('plastic.forged_carbon', 'Forged carbon', 'P', '#1c1c20', { rough: .3, coat: 1, coatRough: .04, pattern: 'patches', color2: '#55555c', rough2: .35, amount: .6, scale: 3, bump: 0, density: 1500, friction: .4, bounce: .4, hit: 'plastic' });
M('plastic.acrylic_red', 'Acrylic (red, translucent)', 'P', '#ffffff', { rough: .02, ior: 1.49, trans: 1, absorb: '#e01828', depth: .6, density: 1180, friction: .4, bounce: .5, hit: 'plastic' });
M('plastic.print', 'Printed plastic (layer lines)', 'P', '#e86a1c', { rough: .5, pattern: 'strata', color2: '#c85410', amount: .4, scale: 3, bump: .5, density: 1240, friction: .5, bounce: .4, hit: 'plastic' });
M('plastic.dash', 'Textured plastic (dashboard)', 'P', '#2a2a2e', { rough: .7, pattern: 'leather', color2: '#1e1e22', scale: 1.5, amount: .4, bump: .5, density: 1100, friction: .6, bounce: .3, hit: 'plastic' });
M('plastic.glitter', 'Glitter plastic', 'P', '#6a1ca8', { metal: .3, rough: .3, coat: 1, pattern: 'flakes', amount: 1, bump: 0, density: 1200, friction: .4, bounce: .4, hit: 'plastic' });
M('plastic.tortoiseshell', 'Tortoiseshell (celluloid)', 'P', '#c88a2c', { rough: .1, sss: .5, sssColor: '#ffb040', pattern: 'patches', color2: '#2a140a', amount: .45, scale: .8, bump: 0, density: 1350, friction: .4, bounce: .4, hit: 'plastic' });
M('plastic.turf', 'Artificial turf', 'P', '#2f7a2a', { rough: 1, sheen: .4, sheenColor: '#a0e080', pattern: 'fuzz', variant: 1, color2: '#1a4a18', scale: 2, amount: .7, bump: 1, density: 300, friction: .7, bounce: .2, hit: 'cloth' });
M('rubber.ribbed_mat', 'Ribbed rubber mat', 'P', '#1c1c1e', { rough: .8, ptg: 'rubberfloor', ptgP: { style: 'ribbed' }, density: 1200, friction: .95, bounce: .5, hit: 'plastic' });
M('rubber.tractor', 'Tractor tyre tread', 'P', '#151517', { rough: .85, ptg: 'tyre', ptgP: { tread: 'tractor' }, density: 1150, friction: 1, frictionRule: 'max', bounce: .6, hit: 'plastic' });
M('gem.topaz', 'Topaz (blue)', 'C', '#ffffff', { rough: .01, ior: 1.62, trans: 1, disp: .3, absorb: '#58b8e8', depth: .9, density: 3500, friction: .2, bounce: .5, hit: 'glass' });
M('gem.citrine', 'Citrine', 'C', '#ffffff', { rough: .01, ior: 1.55, trans: 1, disp: .25, absorb: '#f0b028', depth: .9, density: 2650, friction: .2, bounce: .5, hit: 'glass' });
M('gem.aquamarine', 'Aquamarine', 'C', '#ffffff', { rough: .01, ior: 1.58, trans: 1, disp: .25, absorb: '#9adfe0', depth: 1.2, density: 2700, friction: .2, bounce: .5, hit: 'glass' });
M('gem.peridot', 'Peridot', 'C', '#ffffff', { rough: .01, ior: 1.67, trans: 1, disp: .3, absorb: '#9acb2c', depth: .9, density: 3300, friction: .2, bounce: .5, hit: 'glass' });
M('gem.tanzanite', 'Tanzanite', 'C', '#ffffff', { rough: .01, ior: 1.69, trans: 1, disp: .35, absorb: '#5a48c8', depth: .8, density: 3350, friction: .2, bounce: .5, hit: 'glass' });
M('gem.moonstone', 'Moonstone', 'C', '#e8ecf0', { rough: .2, ior: 1.52, sss: .7, sssColor: '#cfe4ff', film: .5, filmNm: 470, density: 2560, friction: .4, bounce: .4, hit: 'ceramic' });
M('gem.labradorite', 'Labradorite', 'C', '#3a4048', { rough: .2, film: .6, filmNm: 470, pattern: 'strata', color2: '#22262c', amount: .4, bump: 0, density: 2700, friction: .4, bounce: .3, hit: 'ceramic' });
M('gem.malachite', 'Malachite', 'C', '#1f8a5a', { rough: .2, pattern: 'strata', color2: '#0c4a2e', amount: .8, scale: 2.5, bump: 0, density: 3800, friction: .4, bounce: .3, hit: 'ceramic' });
M('gem.tiger_eye', 'Tiger eye', 'C', '#b87a1c', { rough: .2, aniso: .7, pattern: 'strata', color2: '#4a2c0a', amount: .7, scale: 3, bump: 0, density: 2650, friction: .4, bounce: .3, hit: 'ceramic' });
M('gem.jasper', 'Red jasper', 'C', '#9a2e20', { rough: .25, pattern: 'patches', color2: '#5a1810', amount: .5, bump: 0, density: 2600, friction: .4, bounce: .3, hit: 'ceramic' });
M('gem.carnelian', 'Carnelian', 'C', '#d8502a', { rough: .12, ior: 1.54, sss: .6, sssColor: '#ff7a30', density: 2600, friction: .4, bounce: .4, hit: 'ceramic' });
M('gem.hematite', 'Hematite', 'C', '#4a4c52', { metal: .9, rough: .08, density: 5260, friction: .4, bounce: .3, hit: 'ceramic' });
M('gem.pyrite', 'Pyrite', 'C', '#d8c070', { metal: 1, rough: .2, pattern: 'cells', color2: '#a89040', metal2: 1, amount: .4, bump: .5, density: 5000, friction: .5, bounce: .3, hit: 'metal' });
M('gem.black_pearl', 'Black pearl', 'C', '#2a2c34', { rough: .18, ior: 1.6, sss: .1, film: .3, filmNm: 520, density: 2700, friction: .4, bounce: .4, hit: 'ceramic' });
M('gem.nacre', 'Mother of pearl', 'C', '#eee8e0', { rough: .15, ior: 1.6, sss: .3, sssColor: '#fff0e8', film: .7, filmNm: 480, pattern: 'strata', color2: '#d8d0e0', amount: .3, bump: 0, density: 2700, friction: .4, bounce: .4, hit: 'ceramic' });
M('gem.coral', 'Red coral', 'C', '#d8402c', { rough: .3, sss: .4, sssColor: '#ff6a50', pattern: 'pitted', color2: '#b83020', amount: .2, bump: .1, density: 2650, friction: .5, bounce: .3, hit: 'ceramic' });
M('gem.goldstone', 'Goldstone (aventurine glass)', 'C', '#7a3a1c', { metal: .4, rough: .08, coat: 1, pattern: 'flakes', amount: 1, bump: 0, density: 2600, friction: .3, bounce: .5, hit: 'glass' });
M('glass.sea', 'Sea glass', 'C', '#ffffff', { rough: .42, ior: 1.52, trans: 1, absorb: '#c8eee2', depth: .5, density: 2500, friction: .6, bounce: .5, hit: 'glass' });
M('glass.amber', 'Amber glass (brown bottle)', 'C', '#ffffff', { rough: .02, ior: 1.52, trans: 1, absorb: '#a85a14', depth: .4, density: 2500, friction: .4, bounce: .6, hit: 'glass' });
M('glass.milk', 'Milk glass', 'C', '#f4f2ee', { rough: .1, ior: 1.5, sss: .8, sssColor: '#ffffff', density: 2500, friction: .4, bounce: .6, hit: 'glass' });
M('glass.uranium', 'Uranium glass', 'C', '#ffffff', { rough: .02, ior: 1.52, trans: 1, absorb: '#c8f060', depth: .8, emit: '#7cff3a', glow: .25, density: 2600, friction: .4, bounce: .6, hit: 'glass' });
M('gem.emerald_cluster', 'Emerald crystal cluster', 'C', '#2fa860', { rough: .1, ior: 1.58, sss: .5, sssColor: '#60e090', ptg: 'crystals', ptgP: { gem: 'emerald' }, ptgIso: 1, density: 2750, friction: .4, bounce: .4, hit: 'glass' });
M('liquid.beer', 'Beer (lager)', 'L', '#ffffff', { rough: 0, ior: 1.345, trans: 1, absorb: '#f0b428', depth: .8, density: 1010, friction: .05, bounce: 0, hit: 'water' });
M('liquid.whisky', 'Whisky', 'L', '#ffffff', { rough: 0, ior: 1.36, trans: 1, absorb: '#c86a14', depth: .7, density: 940, friction: .05, bounce: 0, hit: 'water' });
M('liquid.cola', 'Cola', 'L', '#ffffff', { rough: 0, ior: 1.34, trans: 1, absorb: '#3a1606', depth: .25, density: 1040, friction: .05, bounce: 0, hit: 'water' });
M('liquid.maple_syrup', 'Maple syrup', 'L', '#ffffff', { rough: .02, ior: 1.48, trans: 1, absorb: '#a84a0c', depth: .5, density: 1330, friction: .05, bounce: 0, hit: 'water' });
M('liquid.caramel', 'Caramel', 'L', '#c87a28', { rough: .08, ior: 1.5, sss: .6, sssColor: '#ffa040', density: 1400, friction: .1, bounce: 0, hit: 'water' });
M('liquid.ketchup', 'Ketchup', 'L', '#b01810', { rough: .2, sss: .4, sssColor: '#ff3020', density: 1150, friction: .1, bounce: 0, hit: 'water' });
M('liquid.cream', 'Cream', 'L', '#fbf4e0', { rough: .2, ior: 1.36, sss: .9, sssColor: '#fff0d0', density: 1010, friction: .05, bounce: 0, hit: 'water' });
M('liquid.motor_oil', 'Motor oil', 'L', '#ffffff', { rough: .01, ior: 1.47, trans: 1, absorb: '#c88a18', depth: .6, density: 870, friction: .02, frictionRule: 'min', bounce: 0, hit: 'water' });
M('liquid.swamp', 'Swamp water', 'L', '#ffffff', { rough: .05, ior: 1.333, trans: 1, absorb: '#5a6a28', depth: 1.5, pattern: 'ripples', bump: .15, density: 1000, friction: .05, bounce: 0, hit: 'water' });
M('liquid.lagoon', 'Lagoon water (turquoise)', 'L', '#ffffff', { rough: 0, ior: 1.34, trans: 1, absorb: '#8fe8e0', depth: 2, pattern: 'ripples', bump: .2, density: 1025, friction: .05, bounce: 0, hit: 'water' });
M('liquid.acid', 'Acid (glowing green)', 'L', '#ffffff', { rough: 0, ior: 1.37, trans: 1, absorb: '#70f040', depth: .6, emit: '#50ff20', glow: .5, pattern: 'ripples', bump: .2, density: 1200, friction: .05, bounce: 0, hit: 'water' });
M('liquid.jelly', 'Jelly (red)', 'L', '#ffffff', { rough: .05, ior: 1.35, trans: .9, absorb: '#e01830', depth: .5, density: 1050, friction: .3, bounce: .4, hit: 'flesh' });
M('liquid.ferrofluid', 'Ferrofluid', 'L', '#050506', { metal: .2, rough: .03, coat: 1, pattern: 'cells', color2: '#0a0a0c', amount: .2, scale: .5, bump: 1, density: 1200, friction: .05, bounce: 0, hit: 'water' });
M('ice.lake', 'Lake ice (cracked)', 'L', '#a8d0dc', { rough: .08, ior: 1.31, sss: .4, sssColor: '#b0e8ff', pattern: 'cracks', color2: '#e8f8ff', amount: .1, bump: .2, ptg: 'ice', ptgP: { tint: 'clear', snow: .05 }, ptgIso: 1, density: 917, friction: .03, frictionRule: 'min', bounce: .05, hit: 'ice' });
M('fabric.chiffon', 'Chiffon (sheer)', 'F', '#ffffff', { rough: .5, trans: .85, thin: 1, absorb: '#f0c8d8', sheen: .5, sheenColor: '#ffe8f0', pattern: 'weave', variant: 2, color2: '#e8b8cc', scale: 3, amount: .2, bump: .1, density: 300, friction: .3, bounce: .05, hit: 'cloth' });
M('fabric.ripstop', 'Ripstop nylon', 'F', '#e8601c', { rough: .5, sheen: .3, pattern: 'tiles', color2: '#c84c10', rough2: .5, scale: 3, bump: .2, density: 600, friction: .4, bounce: .1, hit: 'cloth' });
M('fabric.fleece', 'Polyester fleece', 'F', '#2a5a8a', { rough: 1, sheen: .8, sheenColor: '#a0c8f0', pattern: 'fuzz', color2: '#1e4468', scale: 1.5, amount: .5, bump: .6, density: 250, friction: .7, bounce: .1, hit: 'cloth' });
M('fabric.cashmere', 'Cashmere', 'F', '#c8b8a0', { rough: 1, sheen: .9, sheenColor: '#fff0dc', pattern: 'fuzz', color2: '#b4a288', scale: 3, amount: .3, bump: .3, density: 300, friction: .6, bounce: .1, hit: 'cloth' });
M('fabric.brocade', 'Brocade (gold thread)', 'F', '#7a1420', { rough: .5, sheen: .5, pattern: 'weave', variant: 1, color2: '#d8b040', metal2: .8, rough2: .35, scale: .8, amount: .8, bump: .4, density: 700, friction: .5, bounce: .1, hit: 'cloth' });
M('fabric.lame', 'Lamé (gold)', 'F', '#e8c050', { metal: .8, rough: .35, sheen: .3, pattern: 'weave', variant: 2, color2: '#b89030', metal2: .8, scale: 3, amount: .4, bump: .3, density: 600, friction: .4, bounce: .1, hit: 'cloth' });
M('fabric.sequins', 'Sequins', 'F', '#c81840', { metal: .7, rough: .2, pattern: 'spangle', scale: 3, amount: .9, bump: .6, density: 700, friction: .4, bounce: .1, hit: 'cloth' });
M('fabric.taffeta', 'Shot silk (taffeta)', 'F', '#1c7a8a', { rough: .3, aniso: .6, film: .6, filmNm: 620, sheen: .5, sheenColor: '#ffc0e8', pattern: 'weave', variant: 2, color2: '#8a1c6a', scale: 3, amount: .2, bump: .1, density: 700, friction: .3, bounce: .1, hit: 'cloth' });
M('fabric.spandex', 'Spandex (glossy)', 'F', '#101014', { rough: .25, aniso: .3, sheen: .6, sheenColor: '#c0c0ff', density: 1200, friction: .5, bounce: .2, hit: 'cloth' });
M('fabric.waxed', 'Waxed cotton', 'F', '#3a4a2e', { rough: .45, coat: .4, coatRough: .3, pattern: 'weave', color2: '#2e3c24', scale: 2.5, amount: .3, bump: .2, density: 700, friction: .6, bounce: .1, hit: 'cloth' });
M('fabric.gauze', 'Gauze', 'F', '#f4f0e6', { rough: .9, trans: .5, thin: 1, absorb: '#f4f0e6', pattern: 'weave', color2: '#d8d2c4', scale: .8, amount: .8, bump: .5, density: 150, friction: .6, bounce: .05, hit: 'cloth' });
M('fabric.shearling', 'Sheepskin (shearling)', 'F', '#f0e6d0', { rough: 1, sheen: 1, sheenColor: '#fff8e8', pattern: 'fuzz', variant: 1, color2: '#d8c8a8', scale: 2.2, amount: .6, bump: 1, density: 250, friction: .7, bounce: .1, hit: 'cloth' });
M('fabric.crocodile', 'Crocodile leather', 'F', '#2e3a1e', { rough: .35, coat: .4, pattern: 'cells', color2: '#141c0c', amount: .7, scale: .5, bump: .9, density: 900, friction: .6, bounce: .2, hit: 'cloth' });
M('fabric.ostrich', 'Ostrich leather', 'F', '#8a5a34', { rough: .5, pattern: 'pitted', color2: '#6a4022', amount: .5, scale: .25, bump: .7, density: 900, friction: .6, bounce: .2, hit: 'cloth' });
M('fabric.rope', 'Hemp rope', 'F', '#b89a68', { rough: .95, pattern: 'weave', color2: '#6e5a38', scale: .6, amount: .9, bump: 1, density: 900, friction: .8, bounce: .1, hit: 'cloth' });
M('fabric.red_leather', 'Red leather', 'F', '#8a1c1c', { rough: .5, pattern: 'leather', color2: '#6a1212', amount: .3, bump: .4, ptg: 'leather', ptgP: { color: 'red', stitch: 'no' }, ptgIso: 1, density: 900, friction: .6, bounce: .2, hit: 'cloth' });
M('fabric.quilt_navy', 'Quilted jacket (navy)', 'F', '#1c2a4a', { rough: .6, sheen: .4, pattern: 'weave', color2: '#141e36', scale: 2, amount: .3, bump: .3, ptg: 'quilted', ptgP: { fabric: 'navy', buttons: 'no' }, density: 300, friction: .5, bounce: .2, hit: 'cloth' });
M('fabric.black_watch', 'Black Watch tartan', 'F', '#1c2a3a', { rough: .95, sheen: .4, pattern: 'weave', variant: 1, color2: '#1c3a2a', scale: .5, amount: .9, bump: .5, ptg: 'plaid', ptgP: { sett: 'black' }, density: 500, friction: .7, bounce: .1, hit: 'cloth' });
M('fabric.striped_carpet', 'Striped carpet (blue)', 'F', '#2a4a7a', { rough: 1, sheen: .5, pattern: 'fuzz', color2: '#1e3558', scale: 2, amount: .5, bump: .7, ptg: 'carpet', ptgP: { pattern: 'stripes', color: 'blue' }, density: 400, friction: .8, bounce: .1, hit: 'cloth' });
M('fabric.baize', 'Billiard cloth (baize)', 'F', '#1a6a3a', { rough: 1, sheen: .5, sheenColor: '#a0e0b8', pattern: 'fuzz', color2: '#145a30', scale: 4, amount: .2, bump: .15, ptg: 'carpet', ptgP: { color: 'green', pile: .2 }, density: 400, friction: .5, bounce: .1, hit: 'cloth' });
M('ground.salt_flat', 'Salt flat', 'N', '#ece8e0', { rough: .8, pattern: 'cracks', color2: '#c8c0b0', amount: .12, scale: .5, bump: .4, density: 2100, friction: .6, bounce: .05, hit: 'dirt' });
M('ground.laterite', 'Red soil (laterite)', 'N', '#a8482a', { rough: .95, pattern: 'grains', color2: '#7a2e18', amount: .5, bump: .6, density: 1500, friction: .7, bounce: .03, hit: 'dirt' });
M('ground.coral_sand', 'Coral sand (white)', 'N', '#f0e6d4', { rough: .93, pattern: 'grains', color2: '#e0c8b8', amount: .3, bump: .4, density: 1500, friction: .6, bounce: .02, hit: 'dirt' });
M('ground.shells', 'Shell beach', 'N', '#e0d4c0', { rough: .8, pattern: 'speckle', variant: 1, color2: '#b89a88', amount: .6, scale: 1.5, bump: .5, density: 1400, friction: .6, bounce: .05, hit: 'dirt' });
M('ground.compost', 'Compost', 'N', '#2e2218', { rough: 1, pattern: 'grains', color2: '#5a4630', amount: .6, bump: .8, density: 800, friction: .7, bounce: .02, hit: 'dirt' });
M('ground.sawdust', 'Sawdust', 'N', '#d8b888', { rough: 1, pattern: 'grains', color2: '#b89460', amount: .5, bump: .7, density: 210, friction: .7, bounce: .02, hit: 'dirt' });
M('plant.lichen', 'Lichen on rock', 'N', '#6e6e68', { rough: .95, pattern: 'patches', color2: '#b8c070', rough2: 1, amount: .5, bump: .5, density: 2500, friction: .7, bounce: .2 });
M('plant.cactus', 'Cactus skin', 'N', '#3f7a3a', { rough: .5, sss: .3, sssColor: '#80c060', pattern: 'speckle', color2: '#e8e0b0', amount: .15, scale: .6, bump: .3, density: 950, friction: .6, bounce: .2, hit: 'flesh' });
M('plant.hedge', 'Hedge (boxwood)', 'N', '#2e5a22', { rough: 1, sheen: .3, sheenColor: '#a0e080', pattern: 'fuzz', variant: 1, color2: '#163a10', scale: .8, amount: .8, bump: 1, density: 300, friction: .7, bounce: .2, hit: 'dirt' });
M('plant.stump', 'Tree stump (growth rings)', 'N', '#c8a878', { rough: .8, pattern: 'wood', color2: '#7a5a34', amount: .8, scale: 3, bump: .3, density: 700, friction: .7, bounce: .25, hit: 'wood' });
M('ground.crushed_stone', 'Crushed stone (ballast)', 'N', '#7a7872', { rough: .92, pattern: 'stones', color2: '#4a4844', amount: .6, scale: 1.5, bump: 1, ptg: 'gravel', ptgP: { color: 'mixed', round: .3, size: 14 }, ptgIso: 1, density: 1600, friction: .7, bounce: .1, hit: 'dirt' });
M('plant.tall_grass', 'Tall grass', 'N', '#4a7a2a', { rough: 1, sheen: .3, sheenColor: '#c0e890', pattern: 'fuzz', variant: 1, color2: '#2a4a18', scale: 1.2, amount: .8, bump: 1, ptg: 'meadow', ptgP: { flowers: 0 }, ptgIso: 1, density: 300, friction: .6, bounce: .1, hit: 'dirt' });
M('ground.asteroid', 'Asteroid surface', 'N', '#3a3836', { rough: .97, pattern: 'pitted', color2: '#1e1c1a', amount: .7, scale: .5, bump: 1, ptg: 'moon', ptgP: { tone: 'dark' }, ptgIso: 1, density: 2000, friction: .8, bounce: .1, hit: 'dirt' });
M('ground.sandstone_face', 'Sandstone rock face', 'N', '#b88a5a', { rough: .9, pattern: 'strata', color2: '#8a6238', amount: .5, bump: .7, ptg: 'rockface', ptgP: { rock: 'sandstone' }, ptgIso: 1, density: 2300, friction: .8, bounce: .2 });
M('organic.parchment', 'Parchment', 'O', '#e8d8b0', { rough: .8, sss: .3, sssColor: '#f0d090', pattern: 'patches', color2: '#c8b080', amount: .3, bump: .1, density: 900, friction: .5, bounce: .1, hit: 'cloth' });
M('organic.kraft', 'Kraft paper', 'O', '#b8905c', { rough: .9, pattern: 'grains', color2: '#a07a48', amount: .3, bump: .15, density: 700, friction: .5, bounce: .1, hit: 'cloth' });
M('organic.papyrus', 'Papyrus', 'O', '#d8c088', { rough: .9, pattern: 'weave', color2: '#b09a5c', scale: .7, amount: .5, bump: .3, density: 600, friction: .5, bounce: .1, hit: 'cloth' });
M('organic.washi', 'Rice paper (washi)', 'O', '#f6f2e6', { rough: .9, sss: .9, sssColor: '#fff6e0', pattern: 'veins', color2: '#e0d8c4', amount: .2, bump: .05, density: 400, friction: .5, bounce: .05, hit: 'cloth' });
M('organic.enamel', 'Tooth enamel', 'O', '#f4f0e4', { rough: .15, ior: 1.63, sss: .5, sssColor: '#fff0d8', density: 2900, friction: .4, bounce: .3, hit: 'ceramic' });
M('organic.antler', 'Antler', 'O', '#c8b490', { rough: .7, pattern: 'bark', color2: '#7a623e', amount: .4, scale: 3, bump: .5, density: 1800, friction: .5, bounce: .3, hit: 'wood' });
M('organic.sea_sponge', 'Sea sponge', 'O', '#d8b060', { rough: 1, pattern: 'pitted', color2: '#8a6420', amount: .95, scale: .5, bump: 1, density: 60, friction: .8, bounce: .3, hit: 'cloth' });
M('food.butter', 'Butter', 'O', '#f8e080', { rough: .4, ior: 1.46, sss: .9, sssColor: '#ffe890', density: 910, friction: .2, bounce: .05, hit: 'flesh' });
M('food.raw_meat', 'Raw beef', 'O', '#a8242c', { rough: .35, sss: .7, sssColor: '#ff3030', pattern: 'veins', color2: '#f0d8c8', amount: .4, bump: .05, density: 1050, friction: .6, bounce: .1, hit: 'flesh' });
M('food.salmon', 'Salmon flesh', 'O', '#f08a60', { rough: .35, sss: .7, sssColor: '#ff9a70', pattern: 'strata', color2: '#f8d0b8', amount: .5, scale: 3, bump: .05, density: 1050, friction: .5, bounce: .1, hit: 'flesh' });
M('food.watermelon', 'Watermelon flesh', 'O', '#e83a48', { rough: .5, sss: .7, sssColor: '#ff5060', pattern: 'speckle', color2: '#1a1410', amount: .12, scale: .5, bump: .1, density: 960, friction: .4, bounce: .1, hit: 'flesh' });
M('food.apple', 'Apple skin (red)', 'O', '#b81420', { rough: .2, coat: .5, sss: .2, sssColor: '#ff6040', pattern: 'speckle', color2: '#e8c860', amount: .2, scale: 3, bump: 0, density: 850, friction: .4, bounce: .2, hit: 'flesh' });
M('food.banana', 'Banana peel', 'O', '#f0d038', { rough: .5, sss: .2, sssColor: '#fff080', pattern: 'patches', color2: '#5a3a14', amount: .15, bump: .05, density: 950, friction: .3, bounce: .1, hit: 'flesh' });
M('food.avocado', 'Avocado skin', 'O', '#26301a', { rough: .7, pattern: 'pitted', color2: '#141a0c', amount: .8, scale: .8, bump: .8, density: 1000, friction: .6, bounce: .15, hit: 'flesh' });
M('food.tomato', 'Tomato skin', 'O', '#d8201a', { rough: .12, coat: .4, sss: .4, sssColor: '#ff4030', density: 950, friction: .4, bounce: .15, hit: 'flesh' });
M('food.pumpkin', 'Pumpkin', 'O', '#e87818', { rough: .5, sss: .3, sssColor: '#ffa040', pattern: 'strata', color2: '#c85a0c', amount: .3, scale: .3, bump: .3, density: 800, friction: .5, bounce: .15, hit: 'flesh' });
M('organic.coconut', 'Coconut shell', 'O', '#5a3c22', { rough: 1, pattern: 'fuzz', color2: '#3a2412', scale: 1.2, amount: .7, bump: .9, density: 1100, friction: .7, bounce: .3, hit: 'wood' });
M('food.coffee_beans', 'Coffee beans', 'O', '#3a2014', { rough: .4, coat: .2, pattern: 'stones', color2: '#1a0c06', amount: .6, scale: 3, bump: 1, density: 560, friction: .5, bounce: .2, hit: 'wood' });
M('food.cake', 'Sponge cake', 'O', '#f0d890', { rough: 1, sss: .5, sssColor: '#ffe8a0', pattern: 'pitted', color2: '#c8a850', amount: .5, scale: 1.5, bump: .4, density: 300, friction: .7, bounce: .1, hit: 'flesh' });
M('food.fondant', 'Icing (fondant)', 'O', '#fbf6f0', { rough: .35, sss: .8, sssColor: '#fff4ee', density: 1300, friction: .5, bounce: .05, hit: 'flesh' });
M('food.gummy', 'Gummy sweet', 'O', '#ffffff', { rough: .15, ior: 1.4, trans: .9, absorb: '#e83018', depth: .3, density: 1400, friction: .7, bounce: .5, hit: 'flesh' });
M('food.marshmallow', 'Marshmallow', 'O', '#fdf6f4', { rough: .9, sss: .9, sssColor: '#ffe8f0', density: 200, friction: .7, bounce: .3, hit: 'flesh' });
M('organic.petal', 'Rose petal', 'O', '#c8143c', { rough: .6, sss: .8, sssColor: '#ff4070', sheen: .6, sheenColor: '#ffb0c8', density: 600, friction: .4, bounce: .05, hit: 'cloth' });
M('organic.snake', 'Snake skin (black)', 'O', '#1a1a1c', { rough: .3, coat: .3, pattern: 'cells', color2: '#0a0a0c', amount: .6, scale: 1.5, bump: .6, ptg: 'scales', ptgP: { color: 'black', rows: 14 }, density: 1100, friction: .4, bounce: .2, hit: 'flesh' });
M('paint.car_solid', 'Car paint (solid red)', 'X', '#c0101c', { rough: .3, coat: 1, coatRough: .02, density: 1200, friction: .4, bounce: .4, hit: 'metal' });
M('paint.candy', 'Car paint (candy apple)', 'X', '#8a0a14', { metal: .8, rough: .25, coat: 1, coatRough: .02, pattern: 'flakes', amount: .4, bump: 0, density: 1200, friction: .4, bounce: .4, hit: 'metal' });
M('paint.matte_wrap', 'Car wrap (matte grey)', 'X', '#5a5e64', { metal: .3, rough: .7, density: 1300, friction: .5, bounce: .4, hit: 'metal' });
M('paint.chameleon', 'Chameleon paint (colour-shift)', 'X', '#2a1c4a', { metal: .6, rough: .25, coat: 1, film: 1, filmNm: 650, density: 1200, friction: .4, bounce: .4, hit: 'metal' });
M('paint.primer', 'Primer (grey)', 'X', '#8a8c8e', { rough: .85, density: 1300, friction: .6, bounce: .3, hit: 'metal' });
M('paint.hammered', 'Hammered paint (silver-grey)', 'X', '#8a9098', { metal: .5, rough: .35, pattern: 'pitted', color2: '#6e747c', metal2: .5, rough2: .4, amount: .7, scale: .4, bump: .5, density: 1300, friction: .5, bounce: .4, hit: 'metal' });
M('paint.wrinkle', 'Wrinkle paint (black)', 'X', '#141416', { rough: .6, pattern: 'leather', color2: '#0a0a0c', scale: 3, amount: .6, bump: .8, density: 1300, friction: .6, bounce: .4, hit: 'metal' });
M('paint.whiteboard', 'Whiteboard', 'X', '#f8f8f8', { rough: .06, coat: .5, density: 1400, friction: .3, bounce: .3, hit: 'plastic' });
M('paint.hi_vis', 'Fluorescent paint (orange)', 'X', '#ff5a10', { rough: .6, emit: '#ff4a00', glow: .35, density: 1300, friction: .5, bounce: .3, hit: 'plastic' });
M('special.led', 'LED panel (white)', 'X', '#ffffff', { rough: .3, emit: '#fff4e0', glow: 2.5, density: 1200, friction: .4, bounce: .4, hit: 'glass' });
M('special.plasma', 'Plasma (purple)', 'X', '#2a0a4a', { rough: .3, emit: '#a040ff', glow: 2, emitMask: 1, pattern: 'cracks', color2: '#e0b0ff', amount: .3, bump: 0, density: 1, friction: .05, bounce: 0, hit: 'water' });
M('special.embers', 'Glowing embers', 'X', '#1a1412', { rough: .95, emit: '#ff5a10', glow: 2, emitMask: 1, pattern: 'cracks', color2: '#3a2a22', amount: .3, scale: 1.5, bump: .8, density: 400, friction: .7, bounce: .1, hit: 'wood' });
M('special.force_field', 'Force field (blue)', 'X', '#ffffff', { rough: 0, ior: 1.1, trans: 1, thin: 1, absorb: '#c0e0ff', emit: '#3080ff', glow: .4, film: .5, filmNm: 450, density: 1, friction: .05, bounce: .9, hit: 'glass' });
M('special.camo', 'Camouflage paint', 'X', '#6a7a48', { rough: .85, pattern: 'patches', color2: '#2e2a1c', amount: .5, scale: .4, bump: 0, density: 1300, friction: .6, bounce: .3, hit: 'metal' });
M('special.urushi', 'Urushi lacquer (red)', 'X', '#9a1410', { rough: .04, coat: 1, coatRough: .02, density: 1100, friction: .3, bounce: .3, hit: 'wood' });
M('special.ultra_black', 'Ultra-black coating', 'X', '#010101', { rough: 1, spec: 0, density: 1000, friction: .6, bounce: .2, hit: 'plastic' });
M('special.toxic', 'Alien hive (toxic)', 'X', '#5a8a2a', { rough: .4, sss: .6, sssColor: '#a0ff40', pattern: 'veins', color2: '#2a4a10', amount: .5, bump: .5, ptg: 'organic', ptgP: { tone: 'toxic' }, ptgIso: 1, density: 1100, friction: .7, bounce: .2, hit: 'flesh' });
M('special.scifi_white', 'Sci-fi panels (white)', 'X', '#d8dce0', { rough: .4, pattern: 'tiles', color2: '#6a6e74', rough2: .6, scale: 1.5, bump: .6, ptg: 'scifi', ptgP: { palette: 'white' }, density: 2700, friction: .5, bounce: .4, hit: 'metal' });
M('pave.charcoal', 'Charcoal pavers (running bond)', 'R', '#3e4044', { rough: .85, pattern: 'brick', color2: '#8a8a86', rough2: .95, bump: .6, ptg: 'pavers', ptgP: { pattern: 'running', color: 'charcoal' }, density: 2200, friction: .8, bounce: .15 });
M('pave.basket', 'Basket-weave pavers', 'R', '#9a5a40', { rough: .88, pattern: 'brick', color2: '#b0a898', rough2: .95, bump: .6, ptg: 'pavers', ptgP: { pattern: 'basket', color: 'mixed' }, density: 2100, friction: .8, bounce: .15 });
M('pave.terracotta_hex', 'Terracotta hex tiles', 'R', '#b0603c', { rough: .8, pattern: 'tiles', color2: '#c8c0b0', rough2: .95, scale: 2, bump: .5, ptg: 'hex', ptgP: { size: 'small', color: 'terracotta' }, density: 2000, friction: .7, bounce: .2, hit: 'ceramic' });
M('pave.patio', 'Flagstone patio (mortared)', 'R', '#8a8478', { rough: .85, pattern: 'stones', color2: '#b8b2a4', amount: .4, scale: .5, bump: .5, ptg: 'flagstone', ptgP: { fill: 'mortar' }, density: 2400, friction: .8, bounce: .15 });
M('road.manhole', 'Manhole cover', 'R', '#4a4a4c', { metal: 1, rough: .6, pattern: 'pitted', color2: '#3a3a3c', metal2: 1, rough2: .7, amount: .5, bump: .5, ptg: 'manhole', ptgP: { pattern: 'rings' }, density: 7200, friction: .6, bounce: .2, hit: 'metal' });
M('road.drain', 'Storm drain grate', 'R', '#444446', { metal: 1, rough: .65, pattern: 'pitted', color2: '#343436', metal2: 1, rough2: .75, amount: .5, bump: .5, ptg: 'manhole', ptgP: { pattern: 'drain', collar: 'square' }, density: 7200, friction: .6, bounce: .2, hit: 'metal' });
M('road.playground', 'Playground rubber (EPDM)', 'R', '#c84a2a', { rough: .95, pattern: 'speckle', color2: '#2a8a4a', amount: .5, scale: 3, bump: .4, density: 1100, friction: .95, bounce: .6, hit: 'plastic' });
M('road.running_track', 'Running track (red)', 'R', '#a83a2a', { rough: .95, pattern: 'grains', color2: '#8a2a1c', amount: .5, bump: .5, density: 1200, friction: .95, bounce: .5, hit: 'plastic' });
M('road.clay_court', 'Clay tennis court', 'R', '#c8643a', { rough: .95, pattern: 'grains', color2: '#b0522c', amount: .3, bump: .2, density: 1600, friction: .6, bounce: .3, hit: 'dirt' });
M('road.hard_court', 'Tennis hard court (blue)', 'R', '#2a5a9a', { rough: .8, pattern: 'grains', color2: '#244e88', amount: .2, bump: .15, density: 2300, friction: .8, bounce: .4 });
M('wall.split_block', 'Split-face block', 'B', '#9a968c', { rough: .95, pattern: 'brick', color2: '#b8b4aa', rough2: .95, scale: .5, bump: .9, ptg: 'cmu', ptgP: { face: 'split' }, density: 2000, friction: .8, bounce: .15 });
M('roof.fish_slate', 'Fish-scale slate roof', 'B', '#4a4e56', { rough: .7, pattern: 'tiles', color2: '#2a2c30', rough2: .8, scale: 1.5, bump: .7, ptg: 'slate', ptgP: { shape: 'fish' }, density: 2800, friction: .6, bounce: .2 });
M('wall.render_terracotta', 'Terracotta render (sand finish)', 'B', '#c0704a', { rough: .95, pattern: 'grains', color2: '#a85c38', amount: .3, bump: .5, ptg: 'stucco', ptgP: { finish: 'sand', color: 'terracotta', dirt: 0 }, ptgIso: 1, density: 1700, friction: .8, bounce: .15 });
M('wall.batten', 'Board and batten (grey)', 'B', '#8a8c8e', { rough: .8, pattern: 'wood', color2: '#6a6c6e', amount: .4, bump: .5, ptg: 'siding', ptgP: { style: 'batten', color: 'grey' }, density: 550, friction: .6, bounce: .3, hit: 'wood' });
M('wall.barn_red', 'Barn siding (red)', 'B', '#8a2a22', { rough: .85, pattern: 'wood', color2: '#5e1a14', amount: .5, bump: .6, ptg: 'siding', ptgP: { color: 'red', weather: .6 }, density: 550, friction: .6, bounce: .3, hit: 'wood' });
M('wall.curtain', 'Glass curtain wall', 'B', '#5a7a8a', { rough: .05, ior: 1.52, pattern: 'tiles', color2: '#3a3e44', rough2: .4, metal2: 1, scale: .5, bump: .3, ptg: 'facade', ptgP: { wall: 'glass', frame: 'metal' }, density: 2500, friction: .4, bounce: .5, hit: 'glass' });
M('roof.rusty_tin', 'Rusty corrugated iron', 'B', '#8a5a3a', { metal: .4, rough: .8, pattern: 'patches', color2: '#5a2e18', rough2: .95, metal2: 0, amount: .7, bump: .6, ptg: 'corrugated', ptgP: { rust: .9 }, ptgMetal: .3, density: 7850, friction: .7, bounce: .3, hit: 'metal' });
M('wall.pebbledash', 'Pebble-dash wall', 'B', '#b8b0a0', { rough: .95, pattern: 'stones', color2: '#8a8272', amount: .6, scale: 3, bump: .9, ptg: 'pebbles', ptgP: { fill: 'mortar', count: 20 }, ptgIso: 1, density: 2000, friction: .9, bounce: .15 });
M('wall.subway', 'Subway tile (white, offset)', 'B', '#f4f2ec', { rough: .07, ior: 1.52, pattern: 'brick', color2: '#a8a49a', rough2: .9, bump: .5, ptg: 'tiles', ptgP: { style: 'offset' }, density: 2300, friction: .5, bounce: .3, hit: 'ceramic' });
M('wall.sooty_brick', 'Sooty brick (old chimney)', 'B', '#5a3a30', { rough: .95, pattern: 'brick', color2: '#3a3632', rough2: .97, bump: .8, ptg: 'brickwall', ptgP: { soot: .95, wear: .6 }, density: 1900, friction: .8, bounce: .15 });
M('wall.plaster_peel', 'Peeling paint on plaster (blue)', 'B', '#5a8ab0', { rough: .8, pattern: 'patches', color2: '#d8d0c0', rough2: .95, amount: .4, bump: .5, ptg: 'chippedpaint', ptgP: { base: 'plaster', color: 'blue' }, ptgIso: 1, density: 1700, friction: .7, bounce: .15 });
M('wall.acoustic_foam', 'Acoustic foam', 'B', '#2a2a2e', { rough: 1, pattern: 'tiles', color2: '#141416', rough2: 1, scale: 2, bump: 1, density: 30, friction: .9, bounce: .1, hit: 'cloth' });
const hide = { density: 1050, friction: .6, bounce: .15, hit: 'flesh' }, fur = { rough: 1, sheen: .6, density: 300, friction: .7, bounce: .1, hit: 'cloth' };
const cloth = { density: 500, friction: .6, bounce: .1, hit: 'cloth' }, steel = { density: 7850, friction: .6, bounce: .35, hit: 'metal' };
const paintd = { density: 7800, friction: .5, bounce: .35, hit: 'metal' }, food = { density: 1000, friction: .5, bounce: .1, hit: 'flesh' };
const plas = { density: 1200, friction: .5, bounce: .35, hit: 'plastic' }, rock = { density: 2600, friction: .7, bounce: .2 }, woodp = { density: 650, friction: .6, bounce: .3, hit: 'wood' };
const gls = { density: 2500, friction: .4, bounce: .5, hit: 'glass' }, dirt = { density: 1400, friction: .7, bounce: .05, hit: 'dirt' }, cer = { density: 2200, friction: .5, bounce: .3, hit: 'ceramic' };
const energy = { density: 1, friction: .05, bounce: 0, hit: 'water' }, rub = { density: 1150, friction: .95, bounce: .5, hit: 'plastic' };
M('interior.wallpaper_damask', 'Damask wallpaper (gold)', 'I', '#7a1f2a', { rough: .7, pattern: 'motif', color2: '#c8a050', rough2: .4, amount: 1, bump: .1, ...cloth });
M('interior.wallpaper_stripe', 'Regency stripe wallpaper', 'I', '#e8e0cc', { rough: .75, pattern: 'motif', variant: 6, color2: '#7f9a86', amount: 1, scale: 1.6, bump: 0, ...cloth });
M('interior.wallpaper_dots', 'Polka-dot wallpaper', 'I', '#e6b8bc', { rough: .75, pattern: 'motif', variant: 3, color2: '#fbf6ee', amount: 1, bump: 0, ...cloth });
M('interior.linoleum', 'Linoleum (marbled green)', 'I', '#5f7a62', { rough: .35, pattern: 'veins', color2: '#a9b89a', amount: .6, scale: 2.5, bump: 0, ...plas });
M('interior.laminate', 'Laminate worktop (speckled)', 'I', '#cfccc4', { rough: .22, pattern: 'speckle', color2: '#6a655c', amount: .35, scale: 3, bump: 0, ...plas });
M('interior.laminate_floor', 'Laminate floor (grey oak)', 'I', '#a49a8c', { rough: .3, pattern: 'ribs', variant: 3, color2: '#6e655a', amount: .7, bump: .2, ptg: 'floorboards', ptgP: { wood: 'grey', gloss: .9, wear: 0, boards: 6 }, ...woodp });
M('interior.ceiling_tile', 'Acoustic ceiling tile', 'I', '#ecebe5', { rough: .97, pattern: 'pitted', color2: '#8f8d86', amount: .8, scale: 1.6, bump: .6, density: 300, friction: .7, bounce: .1 });
M('interior.tongue_groove', 'Tongue-and-groove panelling (sage)', 'I', '#8fa08c', { rough: .5, pattern: 'ribs', variant: 3, color2: '#5e6d5c', amount: .5, bump: .6, ...woodp });
M('interior.walnut_panel', 'Fluted walnut panel', 'I', '#6b4228', { rough: .4, pattern: 'ribs', color2: '#24130a', amount: .9, bump: 1, ...woodp });
M('interior.grout', 'Tile grout (bare)', 'I', '#b0aca2', { rough: .97, pattern: 'grains', color2: '#8e8a80', amount: .4, scale: 1.5, bump: .35, density: 1900, friction: .8, bounce: .1 });
M('interior.checker_vinyl', 'Slate-effect vinyl tile', 'I', '#4d5358', { rough: .45, pattern: 'tiles', color2: '#2c3033', bump: .3, ptg: 'tiles', ptgP: { color: 'green', finish: 'matte', tiles: 4 }, ptgTint: .8, ...plas });
M('interior.penny_tile', 'Hexagon bathroom tile (white)', 'I', '#f2f1ec', { rough: .12, pattern: 'mesh', variant: 1, color2: '#f2f1ec', amount: .1, bump: .5, ptg: 'hex', ptgP: { size: 'small', color: 'concrete', moss: 0, uneven: .1 }, ptgTint: 1, ...cer });
M('interior.stained_concrete', 'Acid-stained concrete floor', 'I', '#7c5134', { rough: .18, coat: .5, pattern: 'patches', color2: '#3a2618', amount: .6, bump: .03, ...rock });
M('interior.cork_board', 'Pinboard felt (green)', 'I', '#2f6146', { rough: 1, sheen: .3, pattern: 'fuzz', color2: '#234a36', scale: 3, amount: .3, bump: .3, ...cloth });
M('interior.venetian_blind', 'Venetian blind (aluminium)', 'I', '#d5d7d6', { metal: .6, rough: .35, pattern: 'ribs', variant: 4, color2: '#2a2c2c', amount: 1, scale: 1, bump: .8, ...plas });
M('roof.pantile', 'Clay pantile roof', 'B', '#b5552f', { rough: .85, pattern: 'ribs', variant: 2, color2: '#5a2412', amount: .8, bump: 1, ...cer });
M('roof.pantile_blue', 'Glazed roof tile (blue)', 'B', '#1f4f8a', { rough: .12, coat: .6, pattern: 'ribs', variant: 2, color2: '#0c2140', amount: .8, bump: 1, ...cer });
M('roof.standing_seam', 'Standing-seam metal roof', 'B', '#4c555c', { metal: .7, rough: .42, pattern: 'ribs', variant: 1, color2: '#6b757c', amount: .5, bump: .9, ...steel });
M('roof.copper_seam', 'Green copper roof (seamed)', 'B', '#6fb09a', { rough: .75, pattern: 'ribs', variant: 1, color2: '#4a7d6b', amount: .8, bump: .9, density: 8900, friction: .6, bounce: .3, hit: 'metal' });
M('roof.solar', 'Solar panel', 'B', '#0d1b3a', { rough: .08, coat: 1, coatRough: .02, pattern: 'grid', variant: 2, color2: '#b9c2cc', amount: 1, bump: 0, ...gls });
M('roof.green', 'Green roof (sedum)', 'B', '#6b8a3c', { rough: 1, pattern: 'stones', color2: '#a34f3c', amount: .4, scale: 2.5, bump: 1, density: 900, friction: .7, bounce: .1, hit: 'dirt' });
M('roof.bitumen', 'Bitumen felt roof', 'B', '#2b2d2f', { rough: .95, pattern: 'grains', variant: 1, color2: '#55585a', amount: .6, scale: 1.8, bump: .5, density: 1300, friction: .9, bounce: .15 });
M('roof.shingle_red', 'Red asphalt shingles', 'B', '#7a2f28', { rough: .95, pattern: 'brick', color2: '#2e1512', bump: .5, ptg: 'shingles', ptgP: { color: 'red', streak: .15 }, density: 1300, friction: .9, bounce: .15 });
M('wall.glass_block', 'Glass block wall', 'B', '#ffffff', { rough: .08, ior: 1.5, trans: .85, absorb: '#cfeee6', depth: 1.2, pattern: 'tiles', color2: '#c9ccc9', scale: .8, bump: 1, ...gls });
M('wall.chain_link', 'Chain-link fence (dark backing)', 'B', '#a9adb0', { metal: 1, rough: .4, pattern: 'mesh', color2: '#0b0d0e', metal2: 0, rough2: 1, amount: .35, bump: 1, ...steel });
M('wall.insulation', 'Fibreglass insulation (pink)', 'B', '#e79aa8', { rough: 1, sheen: .5, pattern: 'fuzz', color2: '#c97888', scale: 1, amount: .5, bump: 1, density: 20, friction: .8, bounce: .05, hit: 'cloth' });
M('wall.foil_board', 'Foil-faced insulation board', 'B', '#d8dadb', { metal: 1, rough: .28, pattern: 'mesh', variant: 2, color2: '#b4b7b9', metal2: 1, amount: .1, bump: .15, density: 40, friction: .5, bounce: .1, hit: 'metal' });
M('wall.container', 'Shipping container wall (blue)', 'B', '#1d4a7c', { rough: .55, pattern: 'ribs', color2: '#123456', amount: .5, scale: .5, bump: 1, ptg: 'corrugated', ptgP: { finish: 'blue', rust: .3, waves: 8 }, ...steel });
M('wall.flint', 'Flint wall', 'B', '#6a6c6e', { rough: .5, pattern: 'stones', color2: '#c9c3b4', amount: .5, scale: 1, bump: 1, ...rock });
M('wall.hazard_painted', 'Painted block wall (institutional)', 'B', '#b9c7b4', { rough: .4, pattern: 'brick', color2: '#a3b09e', scale: .5, bump: .4, ptg: 'cmu', ptgP: { face: 'painted' }, ...rock });
M('food.rice', 'Rice', 'O', '#f3efe2', { rough: .6, sss: .5, sssColor: '#fff6e0', pattern: 'cells', color2: '#cfc8b4', amount: .4, scale: 1, bump: .5, ...food });
M('food.pasta', 'Dried pasta', 'O', '#e6bf62', { rough: .55, sss: .4, sssColor: '#ffd678', pattern: 'ribs', color2: '#c39a40', amount: .5, bump: .5, ...food });
M('food.sugar', 'Sugar', 'O', '#fbfaf6', { rough: .6, sss: .6, pattern: 'grains', variant: 1, color2: '#e6e4de', amount: .3, scale: 1.5, bump: .7, ...food });
M('food.himalayan_salt', 'Pink salt block', 'O', '#f0a58c', { rough: .4, sss: .8, sssColor: '#ff9a78', pattern: 'veins', color2: '#fbdccf', amount: .6, bump: .2, ...food });
M('food.strawberry', 'Strawberry', 'O', '#c9141f', { rough: .28, coat: .4, sss: .4, sssColor: '#ff4040', pattern: 'spots', color2: '#e8c45a', amount: 0, scale: 2.2, bump: .3, ...food });
M('food.lemon', 'Lemon peel', 'O', '#f4d21c', { rough: .4, sss: .3, sssColor: '#fff06a', pattern: 'pitted', color2: '#d3ac10', amount: .5, scale: 1.4, bump: .5, ...food });
M('food.kiwi', 'Kiwi skin', 'O', '#7a5a30', { rough: 1, sheen: .6, sheenColor: '#d8b880', pattern: 'fuzz', color2: '#5a3f1e', scale: 2.5, amount: .4, bump: .5, ...food });
M('food.egg_yolk', 'Egg yolk', 'O', '#f5a30c', { rough: .08, coat: .8, sss: .8, sssColor: '#ffb020', ...food });
M('food.pizza', 'Pizza (melted cheese)', 'O', '#edb648', { rough: .35, coat: .3, sss: .4, sssColor: '#ffce60', pattern: 'patches', color2: '#a8321a', amount: .5, scale: 1.4, bump: .5, ...food });
M('food.bacon', 'Bacon', 'O', '#a8332c', { rough: .3, coat: .4, sss: .4, sssColor: '#ff7060', pattern: 'stripes', color2: '#f0d2b8', amount: .5, scale: 1.2, bump: .3, ...food });
M('food.pineapple', 'Pineapple skin', 'O', '#b8842a', { rough: .7, pattern: 'scales', variant: 2, color2: '#4f5a1e', amount: .9, scale: .7, bump: 1, ...food });
M('food.corn', 'Sweetcorn', 'O', '#f2c228', { rough: .25, sss: .4, sssColor: '#ffe060', pattern: 'cells', color2: '#c98f10', amount: .4, scale: .9, bump: 1, ...food });
M('food.broccoli', 'Broccoli', 'O', '#3f6e2a', { rough: .95, pattern: 'cells', color2: '#264a18', amount: .5, scale: 1.8, bump: 1, ...food });
M('food.waffle', 'Waffle', 'O', '#c98a3c', { rough: .85, pattern: 'mesh', variant: 2, color2: '#a46622', amount: .9, scale: .5, bump: 1, ...food });
M('food.chilli', 'Aubergine skin', 'O', '#2b1030', { rough: .1, coat: .8, sss: .1, sssColor: '#7a3090', ...food });
M('fabric.lace', 'Lace (over dark)', 'F', '#f4efe6', { rough: .85, pattern: 'mesh', variant: 3, color2: '#1a1518', amount: .7, bump: .5, ...cloth });
M('fabric.camo', 'Camouflage cloth (woodland)', 'F', '#6f7446', { rough: .95, sheen: .2, pattern: 'camo', color2: '#6b4a2c', amount: .5, bump: .1, ...cloth });
M('fabric.houndstooth', 'Houndstooth', 'F', '#efeae0', { rough: .95, sheen: .3, pattern: 'motif', variant: 2, color2: '#17171a', amount: 1, bump: .2, ...cloth });
M('fabric.argyle', 'Argyle knit', 'F', '#8a2230', { rough: 1, sheen: .4, pattern: 'motif', variant: 4, color2: '#24365e', amount: 1, bump: .3, ...cloth });
M('fabric.sports_mesh', 'Sports mesh', 'F', '#d8dadd', { rough: .6, sheen: .3, pattern: 'mesh', variant: 1, color2: '#3a3d42', amount: .9, scale: 3, bump: .6, ...cloth });
M('fabric.parachute', 'Parachute silk', 'F', '#e9e6da', { rough: .4, sheen: .6, trans: .35, thin: 1, absorb: '#fff8e6', pattern: 'mesh', variant: 2, color2: '#d5d0c0', amount: 0, scale: 1, bump: .08, ...cloth });
M('fabric.persian_rug', 'Persian rug', 'F', '#7c1c20', { rough: 1, sheen: .4, pattern: 'motif', variant: 1, color2: '#d5b277', amount: 1, bump: .5, ...cloth });
M('fabric.bubble_wrap', 'Bubble wrap', 'F', '#ffffff', { rough: .08, trans: .8, thin: 1, pattern: 'motif', variant: 3, color2: '#ffffff', amount: 1, scale: 1.4, bump: 1, density: 60, friction: .5, bounce: .3, hit: 'plastic' });
M('fabric.rib_knit', 'Rib-knit jumper (cream)', 'F', '#eadfc8', { rough: 1, sheen: .5, pattern: 'ribs', color2: '#b8a988', amount: .7, bump: 1, ...cloth });
M('fabric.forest_tartan', 'Forest tartan', 'F', '#24492f', { rough: .95, sheen: .4, pattern: 'weave', variant: 1, color2: '#7a1f1f', scale: .5, amount: .9, bump: .4, ptg: 'plaid', ptgP: { sett: 'forest' }, ...cloth });
M('fx.lightning', 'Lightning', 'X', '#070912', { rough: .6, emit: '#9fc4ff', glow: 5, emitMask: 1, pattern: 'nebula', variant: 1, color2: '#1c2a50', bump: 0, ...energy });
M('fx.portal', 'Portal vortex', 'X', '#120428', { rough: .4, emit: '#b04cff', glow: 2, emitMask: 1, pattern: 'nebula', variant: 2, color2: '#05010c', bump: 0, ...energy });
M('fx.galaxy', 'Galaxy', 'X', '#05040f', { rough: .7, emit: '#8a6cff', glow: 1.8, emitMask: 1, pattern: 'nebula', color2: '#30105a', amount: .8, bump: 0, ...energy });
M('fx.nebula_teal', 'Nebula (teal)', 'X', '#021014', { rough: .7, emit: '#30e0c8', glow: 1.5, emitMask: 1, pattern: 'nebula', color2: '#701c50', amount: .9, scale: 1.4, bump: 0, ...energy });
M('fx.holo_grid', 'Holographic grid', 'X', '#02070c', { rough: .3, emit: '#20d8ff', glow: 2.5, emitMask: 1, pattern: 'grid', color2: '#0a4050', bump: 0, ...energy });
M('fx.screen', 'Screen pixels', 'X', '#050608', { rough: .1, coat: 1, emit: '#60ff90', glow: 1.6, emitMask: 1, pattern: 'grid', variant: 1, color2: '#050608', bump: 0, ...gls });
M('fx.energy_crystal', 'Energy crystal (cyan)', 'X', '#4ce8ff', { rough: .08, sss: .8, sssColor: '#80f4ff', emit: '#18b8e8', glow: .25, pattern: 'spangle', amount: 1, bump: 1, ...gls });
M('fx.sun', 'Star surface', 'X', '#3a0c00', { rough: 1, emit: '#ff8a1c', glow: 4, emitMask: 1, pattern: 'nebula', color2: '#ff5000', amount: 1, scale: 2.4, bump: 0, ...energy });
M('fx.void', 'Void growth', 'X', '#140c1c', { rough: .35, pattern: 'veins', color2: '#4a1c6a', amount: .6, bump: .5, ptg: 'organic', ptgP: { tone: 'void' }, ptgIso: 1, ...hide });
M('metal.solder', 'Solder', 'M', '#c3c6c9', { metal: 1, rough: .25, pattern: 'pitted', color2: '#a4a7aa', metal2: 1, amount: .2, scale: .5, bump: .4, density: 8500, friction: .5, bounce: .2, hit: 'metal' });
M('metal.gold_nugget', 'Gold nugget', 'M', '#f0bf4c', { metal: 1, rough: .35, pattern: 'wrinkles', variant: 1, color2: '#b8862a', metal2: 1, amount: .5, scale: .8, bump: 1, density: 19300, friction: .5, bounce: .15, hit: 'metal' });
M('metal.steel_wool', 'Steel wool', 'M', '#8f9396', { metal: 1, rough: .55, pattern: 'fuzz', color2: '#4a4d50', metal2: 1, scale: 1.4, amount: .7, bump: 1, density: 200, friction: .8, bounce: .1, hit: 'metal' });
M('metal.honeycomb_panel', 'Honeycomb panel (aluminium)', 'M', '#c9ccce', { metal: 1, rough: .3, pattern: 'mesh', variant: 1, color2: '#16181a', metal2: 1, rough2: .8, amount: .15, bump: 1, density: 80, friction: .5, bounce: .3, hit: 'metal' });
M('metal.wire_rope', 'Wire rope', 'M', '#8d9194', { metal: 1, rough: .4, pattern: 'ribs', color2: '#2d3032', metal2: 1, amount: .9, scale: 1.6, bump: 1, ...steel });
M('metal.foil_crumpled', 'Crumpled foil', 'M', '#dfe2e4', { metal: 1, rough: .16, pattern: 'spangle', amount: 1, scale: .8, bump: 1, density: 2700, friction: .4, bounce: .1, hit: 'metal' });
M('metal.lead_flashing', 'Pressed tin ceiling', 'M', '#c2c1ba', { metal: 1, rough: .4, pattern: 'motif', color2: '#a3a29a', metal2: 1, amount: 1, bump: 1, ...steel });
M('metal.blue_perforated', 'Perforated sheet (blue, square holes)', 'M', '#2c5f94', { metal: .5, rough: .4, pattern: 'mesh', variant: 2, color2: '#0a0f14', amount: .9, bump: 1, ptg: 'perforated', ptgP: { shape: 'square', finish: 'blue' }, ...steel });
M('stone.flint', 'Flint', 'S', '#3d4044', { rough: .22, pattern: 'patches', color2: '#b8b2a4', amount: .3, bump: .15, ...rock });
M('stone.sulphur', 'Sulphur', 'S', '#e8d42a', { rough: .6, sss: .3, sssColor: '#fff060', pattern: 'grains', variant: 1, color2: '#c0a818', amount: .5, bump: .7, ...rock });
M('stone.geode', 'Citrine geode', 'S', '#d8942a', { rough: .12, sss: .4, sssColor: '#ffc050', pattern: 'spangle', amount: .9, bump: 1, ptg: 'crystals', ptgP: { gem: 'citrine' }, ptgIso: 1, ...rock });
M('stone.fossil', 'Fossil stone', 'S', '#b8a68a', { rough: .75, pattern: 'spots', variant: 1, color2: '#6e5f48', amount: .8, scale: .8, bump: .5, ...rock });
M('stone.serpentine', 'Serpentine', 'S', '#3f5e42', { rough: .2, pattern: 'veins', color2: '#a8c49a', amount: .5, scale: 1.6, bump: 0, ...rock });
M('stone.meteorite', 'Iron meteorite (etched)', 'S', '#9a9c9e', { metal: 1, rough: .35, pattern: 'camo', variant: 2, color2: '#c6c8ca', metal2: 1, amount: .5, scale: 2, bump: .1, density: 7900, friction: .6, bounce: .3, hit: 'metal' });
M('stone.rhodochrosite', 'Rhodochrosite', 'S', '#d8627c', { rough: .2, sss: .3, sssColor: '#ff90a8', pattern: 'strata', color2: '#fbe0e2', amount: .7, scale: 1.8, bump: 0, ...rock });
M('stone.basalt_cliff', 'Basalt cliff', 'S', '#3b3d40', { rough: .88, pattern: 'strata', color2: '#222426', amount: .5, bump: .8, ptg: 'cliff', ptgP: { rock: 'basalt' }, ...rock });
M('ground.hail', 'Hailstones', 'N', '#e2edf2', { rough: .25, sss: .7, sssColor: '#d0f0ff', pattern: 'stones', color2: '#a8c4d0', amount: .1, scale: 1.2, bump: 1, density: 900, friction: .2, bounce: .2, hit: 'ice' });
M('ground.frosted_grass', 'Frosted grass', 'N', '#7d9a80', { rough: .95, sheen: .8, sheenColor: '#f0f8ff', pattern: 'fuzz', variant: 1, color2: '#e2ecee', scale: 1.4, amount: .9, bump: 1, ...dirt });
M('ground.coral_reef', 'Coral reef', 'N', '#c9665a', { rough: .85, sss: .2, sssColor: '#ff9a80', pattern: 'wrinkles', variant: 1, color2: '#e8b890', amount: .8, scale: .8, bump: 1, ...rock });
M('ground.green_leaves', 'Fallen green leaves', 'N', '#5a7f34', { rough: .8, pattern: 'scales', variant: 2, color2: '#33501c', amount: .8, bump: .7, ptg: 'leaflitter', ptgP: { season: 'green' }, ptgIso: 1, ...dirt });
M('ground.red_mulch', 'Red wood chips', 'N', '#8c3a26', { rough: .92, pattern: 'stones', color2: '#4e1c12', amount: .5, scale: 1.8, bump: 1, ptg: 'mulch', ptgP: { color: 'red' }, ptgIso: 1, ...dirt });
M('skin.fair', 'Human skin (fair)', 'A', '#e8b8a0', { rough: .42, sss: .8, sssColor: '#ff8a70', pattern: 'wrinkles', color2: '#d8957c', amount: .2, scale: 2.5, bump: .1, ...hide });
M('skin.olive', 'Human skin (olive)', 'A', '#c49870', { rough: .42, sss: .75, sssColor: '#f08058', pattern: 'wrinkles', color2: '#a87850', amount: .2, scale: 2.5, bump: .1, ...hide });
M('skin.brown', 'Human skin (brown)', 'A', '#8a5a3c', { rough: .4, sss: .65, sssColor: '#d86038', pattern: 'wrinkles', color2: '#6e432a', amount: .2, scale: 2.5, bump: .1, ...hide });
M('skin.deep', 'Human skin (deep brown)', 'A', '#4a2c1e', { rough: .36, sss: .5, sssColor: '#a84828', pattern: 'wrinkles', color2: '#341c12', amount: .2, scale: 2.5, bump: .1, ...hide });
M('skin.freckled', 'Freckled skin', 'A', '#ecc0a8', { rough: .45, sss: .8, sssColor: '#ff9078', pattern: 'spots', color2: '#b06c48', amount: 0, scale: 3.5, bump: .02, ...hide });
M('skin.aged', 'Aged skin (wrinkled)', 'A', '#d2a48a', { rough: .55, sss: .6, sssColor: '#f08068', pattern: 'wrinkles', color2: '#9a6650', amount: .6, bump: .5, ...hide });
M('skin.sunburn', 'Sunburnt skin', 'A', '#d8705c', { rough: .4, sss: .8, sssColor: '#ff5040', pattern: 'patches', color2: '#edb8a0', amount: .4, bump: .05, ...hide });
M('skin.lips', 'Lips', 'A', '#b8505a', { rough: .22, coat: .4, sss: .7, sssColor: '#ff6068', pattern: 'wrinkles', color2: '#8a3440', amount: .5, scale: 1.6, bump: .3, ...hide });
M('skin.nail', 'Fingernail', 'A', '#eec4b8', { rough: .18, coat: .4, sss: .7, sssColor: '#ffa090', ...cer });
M('skin.tongue', 'Tongue', 'A', '#c85a62', { rough: .3, coat: .5, sss: .8, sssColor: '#ff5860', pattern: 'cells', color2: '#a84048', amount: .4, scale: 2.5, bump: .6, ...hide });
M('skin.eye_white', 'Eyeball (sclera)', 'A', '#f2ece6', { rough: .06, coat: 1, coatRough: .02, sss: .6, sssColor: '#ffd0c0', pattern: 'nebula', variant: 1, color2: '#c03030', amount: 1, bump: 0, ...hide });
M('skin.muscle', 'Muscle tissue', 'A', '#9c2424', { rough: .3, coat: .5, sss: .6, sssColor: '#ff3828', pattern: 'ribs', color2: '#d88a80', amount: .5, scale: 1.4, bump: .4, ...hide });
M('skin.brain', 'Brain tissue', 'A', '#d8a098', { rough: .3, coat: .5, sss: .7, sssColor: '#ff8078', pattern: 'wrinkles', color2: '#8c4a48', amount: .9, scale: .45, bump: 1, ...hide });
M('skin.scar', 'Burn scar tissue', 'A', '#c4786a', { rough: .3, sss: .6, sssColor: '#ff6a58', pattern: 'veins', color2: '#ecc4b4', amount: .7, scale: 2, bump: .5, ...hide });
M('hide.zebra', 'Zebra hide', 'A', '#f0ece2', { ...fur, pattern: 'stripes', color2: '#141214', amount: .5, bump: .3 });
M('hide.tiger', 'Tiger fur', 'A', '#d9822b', { ...fur, pattern: 'stripes', variant: 1, color2: '#1a120c', amount: .55, bump: .4 });
M('hide.white_tiger', 'White tiger fur', 'A', '#ece8e0', { ...fur, pattern: 'stripes', variant: 1, color2: '#2e2a28', amount: .5, bump: .4 });
M('hide.leopard', 'Leopard fur', 'A', '#d8a45a', { ...fur, pattern: 'spots', variant: 1, color2: '#1e130c', amount: .7, bump: .3 });
M('hide.snow_leopard', 'Snow leopard fur', 'A', '#cfcac2', { ...fur, pattern: 'spots', variant: 1, color2: '#3c3836', amount: .8, scale: .8, bump: .4 });
M('hide.black_panther', 'Black leopard fur', 'A', '#17151a', { ...fur, rough: .7, pattern: 'spots', variant: 1, color2: '#050506', amount: .7, bump: .3 });
M('hide.cheetah', 'Cheetah fur', 'A', '#dcb070', { ...fur, pattern: 'spots', color2: '#1c120c', amount: .3, scale: 1.4, bump: .3 });
M('hide.jaguar', 'Jaguar fur', 'A', '#c98a3a', { ...fur, pattern: 'spots', variant: 1, color2: '#160e08', amount: 1, scale: .7, bump: .3 });
M('hide.giraffe', 'Giraffe hide', 'A', '#a05a24', { ...fur, pattern: 'cracks', color2: '#edd9b0', amount: .3, scale: .7, bump: .05 });
M('hide.cow', 'Cow hide (black and white)', 'A', '#f1ece4', { ...fur, pattern: 'spots', variant: 2, color2: '#17151a', amount: .55, bump: .3 });
M('hide.cow_brown', 'Cow hide (brown and white)', 'A', '#efe6d8', { ...fur, pattern: 'spots', variant: 2, color2: '#7c3e1c', amount: .6, scale: .8, bump: .3 });
M('hide.dalmatian', 'Dalmatian coat', 'A', '#f4f2ee', { ...fur, pattern: 'spots', color2: '#18181a', amount: .4, bump: .2 });
M('hide.elephant', 'Elephant hide', 'A', '#7d7670', { rough: .92, pattern: 'wrinkles', color2: '#4a4541', amount: .8, bump: 1, ...hide });
M('hide.rhino', 'Rhinoceros hide', 'A', '#8d8880', { rough: .95, pattern: 'leather', color2: '#4e4a44', amount: .9, scale: .5, bump: 1, ...hide });
M('hide.hippo', 'Hippopotamus skin (wet)', 'A', '#6a5658', { rough: .25, coat: .6, sss: .2, sssColor: '#d88080', pattern: 'wrinkles', color2: '#c08a84', amount: .3, scale: .8, bump: .5, ...hide });
M('hide.pig', 'Pig skin', 'A', '#eab0a4', { rough: .5, sss: .7, sssColor: '#ff9080', pattern: 'pitted', color2: '#d08c80', amount: .4, scale: 2, bump: .25, ...hide });
M('hide.bear', 'Brown bear fur', 'A', '#5c3a20', { ...fur, pattern: 'fuzz', color2: '#2e1a0c', scale: .8, amount: .7, bump: 1 });
M('hide.polar_bear', 'Polar bear fur', 'A', '#f2ecd8', { ...fur, sss: .3, pattern: 'fuzz', color2: '#d8ccaa', scale: .8, amount: .4, bump: 1 });
M('hide.wolf', 'Wolf fur (grey)', 'A', '#8c8880', { ...fur, pattern: 'fuzz', color2: '#3c3a38', scale: 1, amount: 1, bump: .9 });
M('hide.fox', 'Fox fur (red)', 'A', '#c05a1e', { ...fur, pattern: 'fuzz', color2: '#7a2e0c', scale: 1.1, amount: .5, bump: .9 });
M('hide.lion', 'Lion fur (short)', 'A', '#c79a5c', { ...fur, pattern: 'fuzz', color2: '#a67c40', scale: 3, amount: .3, bump: .4 });
M('hide.horse', 'Horse coat (chestnut)', 'A', '#7a3c1c', { ...fur, rough: .5, aniso: .5, pattern: 'fuzz', color2: '#5a2810', scale: 4, amount: .2, bump: .15 });
M('hide.deer', 'Fawn coat (white spots)', 'A', '#a86c3a', { ...fur, pattern: 'spots', color2: '#f2e8d6', amount: .15, scale: 1.2, bump: .3 });
M('hide.mole', 'Moleskin', 'A', '#2c2a2e', { ...fur, sheenColor: '#a0a0b0', sheen: 1, pattern: 'fuzz', color2: '#1c1a1e', scale: 5, amount: .2, bump: .15 });
M('hide.hedgehog', 'Hedgehog spines', 'A', '#8a7050', { rough: .8, pattern: 'fuzz', variant: 1, color2: '#2e2014', scale: 1.6, amount: 1, bump: 1, ...hide });
M('hide.armadillo', 'Armadillo shell', 'A', '#a08a70', { rough: .6, pattern: 'scales', color2: '#5a4a38', amount: .7, scale: .8, bump: .8, ...hide });
M('hide.pangolin', 'Pangolin scales', 'A', '#8a6238', { rough: .5, pattern: 'scales', variant: 2, color2: '#3a2612', amount: .8, scale: .6, bump: 1, ...hide });
M('hide.dolphin', 'Dolphin skin', 'A', '#6d7d8a', { rough: .14, coat: .8, sss: .2, sssColor: '#90b0c8', ...hide });
M('hide.orca', 'Orca skin', 'A', '#0c0d10', { rough: .12, coat: .8, pattern: 'spots', variant: 2, color2: '#f0f2f2', amount: .3, scale: .6, bump: 0, ...hide });
M('hide.whale', 'Humpback whale skin (barnacles)', 'A', '#33404a', { rough: .35, coat: .4, pattern: 'wrinkles', variant: 1, color2: '#d0ccc0', amount: .7, scale: .7, bump: .8, ...hide });
M('hide.seal', 'Seal fur (wet, spotted)', 'A', '#7c8086', { rough: .28, coat: .5, pattern: 'spots', color2: '#34363a', amount: .3, scale: 1.8, bump: .05, ...hide });
M('hide.bat_wing', 'Bat wing membrane', 'A', '#3a2420', { rough: .5, sss: .7, sssColor: '#c04830', pattern: 'veins', color2: '#6a3a30', amount: .6, scale: 1.6, bump: .4, ...hide });
M('scale.fish_silver', 'Fish scales (silver)', 'A', '#c3ccd2', { metal: .6, rough: .2, coat: .6, film: .3, filmNm: 420, pattern: 'scales', color2: '#66727c', metal2: .5, amount: .7, bump: .7, ...hide });
M('scale.koi', 'Koi (orange and white)', 'A', '#f2ede4', { rough: .18, coat: .7, sss: .3, sssColor: '#ffb090', pattern: 'spots', variant: 2, color2: '#e0521a', amount: .6, scale: .8, bump: .05, ...hide });
M('scale.goldfish', 'Goldfish scales', 'A', '#f08a1e', { metal: .4, rough: .2, coat: .7, pattern: 'scales', color2: '#b84c08', amount: .6, bump: .6, ptg: 'scales', ptgP: { color: 'gold', rows: 12, shine: 1 }, ptgTint: .6, ...hide });
M('scale.trout', 'Rainbow trout', 'A', '#a9b09a', { metal: .4, rough: .2, coat: .7, film: .4, filmNm: 560, pattern: 'spots', color2: '#23261e', amount: .05, scale: 2.4, bump: .05, ...hide });
M('scale.shark', 'Shark skin', 'A', '#6b757c', { rough: .6, pattern: 'scales', variant: 2, color2: '#4a5258', amount: .4, scale: 4, bump: .3, ...hide });
M('scale.whale_shark', 'Whale shark skin', 'A', '#2f4a5c', { rough: .4, coat: .3, pattern: 'spots', color2: '#d8e2dc', amount: .15, scale: 1, bump: .05, ...hide });
M('scale.clownfish', 'Clownfish', 'A', '#f0641a', { rough: .2, coat: .7, pattern: 'stripes', color2: '#f8f4ee', amount: .28, scale: .4, bump: .05, ...hide });
M('scale.stingray', 'Stingray leather (shagreen)', 'A', '#23272c', { rough: .25, coat: .4, pattern: 'cells', color2: '#c8c4b8', amount: .5, scale: 2, bump: 1, ...hide });
M('scale.octopus', 'Octopus skin', 'A', '#a04a3c', { rough: .22, coat: .7, sss: .5, sssColor: '#ff7050', pattern: 'wrinkles', variant: 1, color2: '#e8a88c', amount: .6, scale: 1.4, bump: .7, ...hide });
M('scale.jellyfish', 'Jellyfish', 'A', '#ffffff', { rough: .12, ior: 1.34, trans: .85, absorb: '#d8a0ff', depth: .7, emit: '#7040c0', glow: .3, pattern: 'veins', color2: '#e0b0ff', amount: .3, bump: .1, ...hide });
M('scale.frog', 'Tree frog skin (green)', 'A', '#4aa82a', { rough: .14, coat: .8, sss: .4, sssColor: '#a0ff50', pattern: 'pitted', color2: '#2e7a18', amount: .3, scale: 1.4, bump: .2, ...hide });
M('scale.dart_frog', 'Poison dart frog (blue)', 'A', '#1c5ae0', { rough: .12, coat: .9, sss: .2, sssColor: '#60a0ff', pattern: 'spots', color2: '#08080e', amount: .35, scale: 1.2, bump: .05, ...hide });
M('scale.toad', 'Toad skin (warty)', 'A', '#7a6440', { rough: .75, pattern: 'wrinkles', variant: 1, color2: '#4c3a20', amount: .6, bump: 1, ...hide });
M('scale.salamander', 'Fire salamander', 'A', '#0e0d0e', { rough: .12, coat: .9, pattern: 'spots', variant: 2, color2: '#f2c40c', amount: .4, scale: 1.6, bump: .05, ...hide });
M('scale.iguana', 'Iguana skin', 'A', '#5a8a3e', { rough: .6, pattern: 'scales', color2: '#2e4a22', amount: .6, scale: 1.4, bump: .7, ...hide });
M('scale.chameleon', 'Chameleon skin', 'A', '#3fae5c', { rough: .5, film: .3, filmNm: 520, pattern: 'cells', color2: '#e0c030', amount: .5, scale: 2, bump: .9, ...hide });
M('scale.gila', 'Gila monster skin', 'A', '#1c1614', { rough: .5, pattern: 'cells', variant: 1, color2: '#f0805a', amount: .7, scale: 1.3, bump: 1, ...hide });
M('scale.python', 'Python skin', 'A', '#c4a06a', { rough: .35, coat: .3, pattern: 'spots', variant: 1, color2: '#3a2414', amount: 1, scale: .6, bump: .15, ...hide });
M('scale.coral_snake', 'Coral snake bands', 'A', '#c8201c', { rough: .25, coat: .5, pattern: 'stripes', color2: '#0e0c0c', amount: .45, scale: .6, bump: .1, ...hide });
M('scale.cobra', 'Cobra scales (brown)', 'A', '#6e5434', { rough: .32, coat: .3, pattern: 'scales', variant: 2, color2: '#2e2010', amount: .7, scale: 1.3, bump: .6, ...hide });
M('scale.dragon_red', 'Dragon scales (red)', 'A', '#9c1a14', { metal: .3, rough: .3, coat: .3, pattern: 'scales', variant: 2, color2: '#2a0604', amount: .9, scale: .6, bump: 1, ptg: 'scales', ptgP: { color: 'red', rows: 6 }, ...hide });
M('scale.turtle', 'Turtle shell', 'A', '#5c5a2c', { rough: .35, coat: .4, pattern: 'mesh', variant: 1, color2: '#6e5a24', amount: .5, scale: .5, bump: .8, ...hide });
M('scale.tortoise', 'Giant tortoise skin', 'A', '#6e6456', { rough: .9, pattern: 'leather', color2: '#3a342c', amount: .8, scale: .8, bump: 1, ...hide });
M('scale.dinosaur', 'Dinosaur hide (pebbled)', 'A', '#6a6a3e', { rough: .8, pattern: 'cells', variant: 1, color2: '#3a3c20', amount: .4, scale: .9, bump: 1, ...hide });
M('feather.white', 'Swan feathers', 'A', '#f5f3ee', { ...fur, pattern: 'scales', variant: 1, color2: '#c8c6c0', amount: .5, bump: .5 });
M('feather.raven', 'Raven feathers', 'A', '#0e0f14', { ...fur, rough: .35, film: .12, filmNm: 440, pattern: 'scales', variant: 1, color2: '#050508', amount: .6, bump: .5 });
M('feather.peacock', 'Peacock feathers', 'A', '#0d6a5c', { ...fur, metal: .5, rough: .3, film: .6, filmNm: 520, pattern: 'scales', variant: 1, color2: '#1c2a80', metal2: .5, amount: 1, bump: .5 });
M('feather.parrot', 'Macaw feathers (red)', 'A', '#d01c18', { ...fur, rough: .6, pattern: 'scales', variant: 1, color2: '#f0b010', amount: .6, bump: .5 });
M('feather.eagle', 'Eagle feathers (brown)', 'A', '#5a3c22', { ...fur, rough: .7, pattern: 'scales', variant: 1, color2: '#c0a070', amount: .6, bump: .6 });
M('feather.flamingo', 'Flamingo feathers', 'A', '#f2788a', { ...fur, pattern: 'scales', variant: 1, color2: '#fbc0c4', amount: .6, bump: .5 });
M('feather.owl', 'Owl feathers (barred)', 'A', '#b89a72', { ...fur, pattern: 'scales', variant: 1, color2: '#4a3622', amount: 1, scale: 1.4, bump: .5 });
M('feather.down', 'Chick down (yellow)', 'A', '#f4d458', { ...fur, sss: .3, sssColor: '#fff0a0', pattern: 'fuzz', color2: '#d8b030', scale: 1.4, amount: .3, bump: .8 });
M('hide.chicken_foot', 'Bird leg scales (yellow)', 'A', '#d8a02c', { rough: .5, pattern: 'scales', color2: '#8a5c10', amount: .7, bump: .9, ...hide });
M('insect.morpho', 'Morpho butterfly wing', 'A', '#1448d8', { metal: .6, rough: .3, film: .5, filmNm: 420, pattern: 'veins', color2: '#06081a', amount: .4, scale: 1.4, bump: .1, density: 200, friction: .4, bounce: .05, hit: 'cloth' });
M('insect.monarch', 'Monarch butterfly wing', 'A', '#e8761a', { rough: .7, sheen: .3, pattern: 'cracks', color2: '#0e0a08', amount: .25, scale: .8, bump: .05, density: 200, friction: .4, bounce: .05, hit: 'cloth' });
M('insect.dragonfly', 'Dragonfly wing', 'A', '#ffffff', { rough: .08, trans: .85, thin: 1, film: .5, filmNm: 380, pattern: 'mesh', variant: 1, color2: '#ffffff', amount: .1, scale: 1.5, bump: .5, density: 200, friction: .4, bounce: .05, hit: 'plastic' });
M('insect.ladybird', 'Ladybird shell', 'A', '#d01410', { rough: .08, coat: 1, pattern: 'spots', color2: '#0a0808', amount: .5, scale: .6, bump: 0, ...plas });
M('insect.bee', 'Bumblebee fuzz', 'A', '#e8a814', { ...fur, pattern: 'stripes', color2: '#14100c', amount: .5, scale: .5, bump: .8 });
M('insect.wasp', 'Wasp shell', 'A', '#f2c80c', { rough: .15, coat: .8, pattern: 'stripes', color2: '#0c0a08', amount: .5, scale: .7, bump: .05, ...plas });
M('insect.ant', 'Ant shell (chitin)', 'A', '#4a1a0c', { rough: .2, coat: .6, sss: .3, sssColor: '#c04010', pattern: 'pitted', color2: '#2a0c06', amount: .4, bump: .2, ...plas });
M('insect.spider', 'Tarantula hair', 'A', '#2c201a', { ...fur, pattern: 'fuzz', variant: 1, color2: '#8a4a24', scale: 1.8, amount: .7, bump: 1 });
M('insect.caterpillar', 'Caterpillar skin', 'A', '#8cc83a', { rough: .4, sss: .6, sssColor: '#d0ff60', pattern: 'ribs', color2: '#4a8a1c', amount: .6, scale: .5, bump: 1, ...hide });
M('insect.cocoon', 'Silk cocoon', 'A', '#f0e8d4', { rough: .7, sss: .6, sheen: .5, pattern: 'veins', color2: '#d0c4a4', amount: .4, scale: 3, bump: .4, ...cloth });
M('insect.scorpion', 'Scorpion shell (black)', 'A', '#121416', { rough: .2, coat: .7, pattern: 'pitted', color2: '#2c3034', amount: .5, scale: .8, bump: .5, ...plas });
M('sea.crab', 'Crab shell', 'A', '#c84a24', { rough: .4, coat: .3, pattern: 'wrinkles', variant: 1, color2: '#f0b088', amount: .7, scale: 1.5, bump: .7, ...cer });
M('sea.lobster', 'Lobster shell (blue)', 'A', '#1c3a5c', { rough: .25, coat: .5, pattern: 'speckle', color2: '#c87a3a', amount: .3, scale: 1.5, bump: .3, ...cer });
M('sea.starfish', 'Starfish', 'A', '#e0702a', { rough: .85, pattern: 'wrinkles', variant: 1, color2: '#fbd8a0', amount: .9, scale: 2, bump: 1, ...hide });
M('sea.urchin', 'Sea urchin shell', 'A', '#7a4a7c', { rough: .6, pattern: 'cells', color2: '#c8a0c0', amount: .5, scale: 1.5, bump: 1, ...cer });
M('sea.slug', 'Slug skin', 'A', '#6a5434', { rough: .1, coat: 1, coatRough: .03, sss: .4, sssColor: '#d0a050', pattern: 'wrinkles', color2: '#3a2c18', amount: .6, bump: .6, ...hide });
M('beast.zombie', 'Zombie skin', 'A', '#7c8a68', { rough: .6, sss: .4, sssColor: '#a0a060', pattern: 'patches', color2: '#5a2c28', amount: .45, bump: .5, ...hide });
M('beast.troll', 'Troll hide (mossy)', 'A', '#5e6a58', { rough: .95, pattern: 'wrinkles', color2: '#3a5a22', amount: 1, scale: .7, bump: 1, ...hide });
M('beast.demon', 'Demon hide (ember cracks)', 'A', '#2a0c0a', { rough: .6, emit: '#ff3a08', glow: 1.6, emitMask: 1, pattern: 'cracks', color2: '#ff6020', amount: .12, scale: 1.2, bump: .8, ...hide });
M('beast.ghost', 'Ghost (ectoplasm)', 'A', '#ffffff', { rough: .3, trans: .8, thin: 1, absorb: '#d0ffe8', emit: '#60ffc0', glow: .25, sss: .3, pattern: 'nebula', color2: '#ffffff', amount: 0, bump: 0, ...energy });
M('beast.bioluminescent', 'Deep-sea creature (glowing spots)', 'A', '#080c1c', { rough: .15, coat: .8, emit: '#20e0ff', glow: 1.6, emitMask: 1, pattern: 'spots', color2: '#80f0ff', amount: .15, scale: 1.5, bump: 0, ...hide });
M('tank.olive', 'Tank armour (olive drab)', 'V', '#4f5232', { rough: .82, pattern: 'armour', color2: '#33351f', amount: .7, bump: .7, ...steel });
M('tank.sand', 'Tank armour (desert sand)', 'V', '#b89a68', { rough: .85, pattern: 'armour', color2: '#8a7048', amount: .7, bump: .7, ...steel });
M('tank.panzer_grey', 'Tank armour (dark grey)', 'V', '#45494d', { rough: .8, pattern: 'armour', color2: '#2c2f32', amount: .7, bump: .7, ...steel });
M('tank.winter', 'Tank armour (worn whitewash)', 'V', '#e2e2dc', { rough: .92, pattern: 'patches', color2: '#4a5038', amount: .45, bump: .25, ...steel });
M('tank.rolled', 'Rolled armour steel (bare)', 'V', '#6e7072', { metal: 1, rough: .5, pattern: 'armour', color2: '#4a4c4e', metal2: 1, amount: .8, scale: .7, bump: .8, ...steel });
M('tank.cast_turret', 'Cast turret steel (green)', 'V', '#4a5436', { rough: .8, pattern: 'pitted', color2: '#343c26', amount: .5, scale: .8, bump: .7, ...steel });
M('tank.era', 'Reactive armour blocks', 'V', '#59603c', { rough: .8, pattern: 'armour', variant: 1, color2: '#23261a', amount: .9, bump: 1, ...steel });
M('tank.era_sand', 'Reactive armour blocks (sand)', 'V', '#b49868', { rough: .82, pattern: 'armour', variant: 1, color2: '#5a4a30', amount: .9, bump: 1, ...steel });
M('tank.track', 'Tank track (steel links)', 'V', '#5c5a58', { metal: .9, rough: .55, pattern: 'armour', variant: 2, color2: '#2a2624', metal2: .3, rough2: .9, amount: .9, bump: 1, ...steel });
M('tank.track_pads', 'Tank track (rubber pads)', 'V', '#4a4846', { metal: .7, rough: .6, pattern: 'armour', variant: 2, color2: '#131314', metal2: 0, rough2: .9, amount: 1, scale: .7, bump: 1, ...rub });
M('tank.track_mud', 'Tank track (caked in mud)', 'V', '#6a5236', { rough: .95, pattern: 'armour', variant: 2, color2: '#3a2c1c', amount: .7, bump: .8, ...steel });
M('tank.zimmerit', 'Anti-magnetic paste (ridged)', 'V', '#a39468', { rough: .97, pattern: 'mesh', variant: 2, color2: '#7e7048', amount: .5, scale: 1, bump: .6, density: 2200, friction: .9, bounce: .15 });
M('tank.slat', 'Slat armour (cage)', 'V', '#565b44', { rough: .7, pattern: 'ribs', variant: 4, color2: '#0c0d0a', amount: 1, scale: .6, bump: 1, ...steel });
M('tank.composite', 'Composite armour (ceramic tiles)', 'V', '#c8c6be', { rough: .45, pattern: 'mesh', variant: 1, color2: '#dcdad2', amount: .05, bump: .7, density: 3900, friction: .5, bounce: .3, hit: 'ceramic' });
M('tank.gun_barrel', 'Gun barrel (phosphate finish)', 'V', '#34373a', { metal: .7, rough: .6, pattern: 'grains', color2: '#26282a', amount: .3, scale: 2, bump: .15, ...steel });
M('tank.muzzle', 'Scorched gun muzzle', 'V', '#6c6a70', { metal: 1, rough: .45, film: .35, filmNm: 340, pattern: 'patches', color2: '#121010', metal2: .2, rough2: .95, amount: .6, bump: .2, ...steel });
M('tank.shell_brass', 'Shell casing (spent brass)', 'V', '#c89a48', { metal: 1, rough: .3, pattern: 'patches', color2: '#4a3218', metal2: .6, rough2: .7, amount: .35, bump: .05, density: 8500, friction: .4, bounce: .4, hit: 'metal' });
M('tank.battle_damage', 'Battle-damaged armour', 'V', '#50543a', { rough: .8, pattern: 'spots', color2: '#8a8c8e', metal2: 1, rough2: .4, amount: .2, scale: .9, bump: .6, ...steel });
M('tank.burnt', 'Burnt-out hull', 'V', '#6e3c22', { rough: .97, pattern: 'patches', color2: '#1a1614', amount: .55, scale: .8, bump: .4, ...steel });
M('tank.optic', 'Periscope glass (coated)', 'V', '#101418', { rough: .02, ior: 1.7, coat: 1, coatRough: .01, film: .3, filmNm: 560, ...gls });
M('tank.antislip', 'Anti-slip deck coating', 'V', '#474b38', { rough: 1, pattern: 'grains', variant: 1, color2: '#2c2f22', amount: .5, bump: 1, ...steel });
M('camo.woodland', 'Woodland camouflage (vehicle)', 'V', '#5c6a3a', { rough: .85, pattern: 'camo', color2: '#6a4a2e', amount: .55, scale: .7, bump: 0, ...paintd });
M('camo.desert', 'Desert camouflage (vehicle)', 'V', '#cbb084', { rough: .88, pattern: 'camo', color2: '#96744a', amount: .5, scale: .7, bump: 0, ...paintd });
M('camo.winter', 'Winter camouflage (vehicle)', 'V', '#eceeee', { rough: .85, pattern: 'camo', color2: '#8c9698', amount: .4, scale: .7, bump: 0, ...paintd });
M('camo.urban', 'Urban camouflage (vehicle)', 'V', '#a4a8aa', { rough: .85, pattern: 'camo', color2: '#54585c', amount: .55, scale: .8, bump: 0, ...paintd });
M('camo.digital_green', 'Digital camouflage (green)', 'V', '#76804e', { rough: .88, pattern: 'camo', variant: 1, color2: '#46502e', amount: .5, bump: 0, ...paintd });
M('camo.digital_desert', 'Digital camouflage (desert)', 'V', '#d0b88c', { rough: .88, pattern: 'camo', variant: 1, color2: '#a08058', amount: .5, bump: 0, ...paintd });
M('camo.digital_navy', 'Digital camouflage (navy)', 'V', '#7c8c9c', { rough: .88, pattern: 'camo', variant: 1, color2: '#2c3c54', amount: .55, bump: 0, ...paintd });
M('camo.splinter', 'Splinter camouflage', 'V', '#8a8a5c', { rough: .88, pattern: 'camo', variant: 2, color2: '#4e5a34', amount: .5, bump: 0, ...paintd });
M('camo.tiger', 'Tiger-stripe camouflage', 'V', '#6e7444', { rough: .9, pattern: 'stripes', variant: 1, color2: '#1a1c12', amount: .7, bump: 0, ...paintd });
M('camo.dazzle', 'Dazzle camouflage (ship)', 'V', '#e6e8e8', { rough: .6, pattern: 'camo', variant: 2, color2: '#1c2c48', amount: .5, scale: .45, bump: 0, ...paintd });
M('mil.stealth', 'Stealth coating (radar-absorbing)', 'V', '#232528', { rough: .75, pattern: 'mesh', variant: 1, color2: '#25272a', amount: 0, scale: .4, bump: .25, density: 2200, friction: .7, bounce: .3, hit: 'plastic' });
M('mil.crate', 'Ammunition crate (green wood)', 'V', '#4c5434', { rough: .88, pattern: 'ribs', variant: 3, color2: '#2a2f1c', amount: .7, bump: .6, ...woodp });
M('mil.webbing', 'Webbing strap (olive nylon)', 'V', '#565a3a', { rough: .75, sheen: .2, pattern: 'ribs', color2: '#33361f', amount: .8, scale: 1.8, bump: .8, ...cloth });
M('mil.sandbag', 'Sandbag', 'V', '#a88e62', { rough: 1, pattern: 'weave', color2: '#7a6440', scale: .8, amount: .6, bump: .8, density: 1600, friction: .9, bounce: .02, hit: 'dirt' });
M('mil.hull_green', 'Riveted hull (green)', 'V', '#3e5a40', { rough: .7, pattern: 'armour', color2: '#25382a', amount: .6, bump: .7, ptg: 'rivets', ptgP: { paint: 'green' }, ...steel });
M('mil.panel', 'Military equipment panel', 'V', '#565c44', { rough: .7, pattern: 'armour', color2: '#2e3224', amount: .8, bump: .8, ptg: 'scifi', ptgP: { palette: 'military' }, ...steel });
M('mil.submarine', 'Submarine hull (rubber tiles)', 'V', '#17191b', { rough: .8, pattern: 'tiles', color2: '#0a0b0c', scale: 1.2, bump: .5, ...rub });
M('car.white_pearl', 'Car paint (tri-coat white)', 'V', '#f3f2ee', { rough: .3, coat: 1, coatRough: .02, film: .12, filmNm: 460, pattern: 'flakes', amount: .3, bump: 0, ...paintd });
M('car.black', 'Car paint (jet black)', 'V', '#050506', { rough: .2, coat: 1, coatRough: .01, ...paintd });
M('car.racing_green', 'Car paint (racing green)', 'V', '#0c3a24', { metal: .4, rough: .3, coat: 1, coatRough: .02, pattern: 'flakes', amount: .4, bump: 0, ...paintd });
M('car.yellow', 'Taxi paint (yellow)', 'V', '#f2b20c', { rough: .35, coat: .8, coatRough: .06, ...paintd });
M('car.faded', 'Sun-faded car paint (peeling lacquer)', 'V', '#9c4a44', { rough: .35, pattern: 'patches', color2: '#c49088', rough2: .95, amount: .5, bump: .1, ...paintd });
M('car.dirty', 'Mud-splashed car paint', 'V', '#2c4c74', { rough: .2, coat: .3, pattern: 'spots', variant: 2, color2: '#7c6444', rough2: 1, amount: .55, scale: 1.8, bump: .3, ...paintd });
M('car.windscreen', 'Windscreen (laminated)', 'V', '#ffffff', { rough: .01, ior: 1.52, trans: 1, thin: 1, absorb: '#dff2e8', film: .1, filmNm: 400, ...gls });
M('car.shattered', 'Shattered windscreen', 'V', '#d8ece6', { rough: .12, sss: .4, trans: .4, absorb: '#d0f0e4', pattern: 'cracks', color2: '#fafffd', amount: .05, scale: 2.5, bump: .7, ...gls });
M('car.privacy_glass', 'Privacy glass (dark)', 'V', '#0c0e10', { rough: .02, ior: 1.52, coat: 1, coatRough: .01, ...gls });
M('car.tail_light', 'Tail light lens (red, lit)', 'V', '#a80810', { rough: .06, coat: 1, emit: '#ff1010', glow: .35, pattern: 'mesh', variant: 1, color2: '#e01018', amount: .1, scale: 2, bump: .8, ...plas });
M('car.headlight', 'Headlight lens (ribbed)', 'V', '#ffffff', { rough: .03, ior: 1.58, trans: .95, pattern: 'ribs', color2: '#ffffff', amount: 0, bump: .6, ...plas });
M('car.indicator', 'Indicator lens (amber)', 'V', '#f08a10', { rough: .08, sss: .8, sssColor: '#ffb030', coat: .8, pattern: 'ribs', color2: '#d06c04', amount: .3, bump: .4, ...plas });
M('car.reflector', 'Reflective number plate', 'V', '#f0e8c0', { metal: .3, rough: .3, sheen: .8, pattern: 'mesh', variant: 1, color2: '#fbf6dc', amount: 0, scale: 4, bump: .2, ...plas });
M('car.alloy', 'Alloy wheel (machined)', 'V', '#d4d6d8', { metal: 1, rough: .22, aniso: .8, pattern: 'brushed', amount: .6, bump: .2, coat: .6, density: 2700, friction: .5, bounce: .4, hit: 'metal' });
M('car.brake_disc', 'Brake disc (worn)', 'V', '#9a9c9e', { metal: 1, rough: .35, aniso: .7, pattern: 'strata', color2: '#6c5a4c', metal2: .8, amount: .4, scale: 3, bump: .1, ...steel });
M('car.brake_carbon', 'Carbon-ceramic brake disc', 'V', '#3a3b3e', { metal: .3, rough: .5, pattern: 'camo', variant: 2, color2: '#54565a', amount: .5, scale: 4, bump: .1, density: 2400, friction: .8, bounce: .3, hit: 'ceramic' });
M('car.exhaust', 'Rusty exhaust pipe', 'V', '#7a5a48', { metal: .5, rough: .8, pattern: 'patches', color2: '#9a4a20', metal2: 0, rough2: .97, amount: .6, scale: 1.6, bump: .4, ...steel });
M('car.radiator', 'Radiator fins', 'V', '#a4a8aa', { metal: 1, rough: .4, pattern: 'ribs', color2: '#1c1e20', metal2: .5, amount: 1, scale: 2, bump: 1, density: 2700, friction: .5, bounce: .2, hit: 'metal' });
M('car.engine_block', 'Engine block (oily cast iron)', 'V', '#4a4a4a', { metal: .8, rough: .5, coat: .4, coatRough: .2, pattern: 'pitted', color2: '#1c1814', metal2: .2, amount: .6, bump: .5, ...steel });
M('car.seat_perforated', 'Perforated car seat leather', 'V', '#2c2a2a', { rough: .5, pattern: 'motif', variant: 3, color2: '#080808', amount: 1, scale: 3, bump: .6, density: 900, friction: .7, bounce: .2, hit: 'cloth' });
M('car.alcantara', 'Microfibre suede (steering wheel)', 'V', '#26282c', { rough: 1, sheen: .9, sheenColor: '#9098a8', pattern: 'fuzz', color2: '#1c1e22', scale: 5, amount: .3, bump: .1, ...cloth });
M('car.seat_belt', 'Seat belt webbing', 'V', '#1c1c1f', { rough: .5, sheen: .3, pattern: 'weave', variant: 1, color2: '#333338', scale: 1, amount: .6, bump: .5, ...cloth });
M('car.offroad_tyre', 'Off-road tyre tread', 'V', '#19191b', { rough: .88, pattern: 'armour', variant: 1, color2: '#0a0a0b', amount: .7, bump: 1, ptg: 'tyre', ptgP: { tread: 'offroad' }, ...rub });
M('truck.tread_floor', 'Lorry bed liner (sprayed)', 'V', '#202123', { rough: .85, pattern: 'pitted', color2: '#121214', amount: .6, scale: 2, bump: .9, ...rub });
M('truck.curtain', 'Lorry curtain (PVC tarpaulin, red)', 'V', '#b0201c', { rough: .35, pattern: 'weave', color2: '#8c1612', scale: 1.4, amount: .4, bump: .2, ...cloth });
M('truck.chevrons', 'Hazard chevron board', 'V', '#f0b810', { rough: .4, pattern: 'motif', variant: 5, color2: '#c01c14', amount: 1, scale: .6, bump: 0, ...paintd });
M('plane.skin', 'Aircraft skin (riveted aluminium)', 'V', '#cdd1d4', { metal: 1, rough: .22, pattern: 'armour', color2: '#9ea2a6', metal2: 1, amount: .5, bump: .3, density: 2800, friction: .4, bounce: .3, hit: 'metal' });
M('plane.white', 'Airliner paint (white)', 'V', '#f4f5f5', { rough: .12, coat: .8, pattern: 'armour', color2: '#c8caca', amount: .3, scale: .6, bump: .12, density: 2800, friction: .4, bounce: .3, hit: 'metal' });
M('plane.fighter', 'Fighter jet grey', 'V', '#8a939a', { rough: .55, pattern: 'armour', color2: '#6e767c', amount: .5, scale: .8, bump: .2, density: 2800, friction: .4, bounce: .3, hit: 'metal' });
M('plane.turbine', 'Turbine blade (nickel alloy)', 'V', '#a8a498', { metal: 1, rough: .3, aniso: .4, film: .2, filmNm: 320, density: 8200, friction: .5, bounce: .3, hit: 'metal' });
M('plane.doped_fabric', 'Doped aircraft fabric', 'V', '#d8c48c', { rough: .4, sss: .4, sssColor: '#ffe0a0', pattern: 'ribs', variant: 1, color2: '#b8a468', amount: .5, bump: .4, ...cloth });
M('space.heat_tile', 'Heat-shield tiles (black)', 'V', '#141518', { rough: .75, pattern: 'mesh', variant: 1, color2: '#1c1d21', amount: .02, bump: .6, density: 200, friction: .6, bounce: .1, hit: 'ceramic' });
M('space.gold_foil', 'Spacecraft gold foil', 'V', '#e8b040', { metal: 1, rough: .2, pattern: 'spangle', amount: 1, scale: .6, bump: 1, density: 1400, friction: .4, bounce: .05, hit: 'metal' });
M('space.charred_hull', 'Re-entry scorched hull', 'V', '#b8b0a4', { rough: .8, pattern: 'strata', color2: '#1c1410', amount: .8, scale: .7, bump: .2, density: 2800, friction: .6, bounce: .2, hit: 'metal' });
M('ship.hull_red', 'Ship hull (antifouling red)', 'V', '#7c241c', { rough: .85, pattern: 'armour', color2: '#4e1410', amount: .5, scale: .6, bump: .3, ...steel });
M('ship.barnacles', 'Barnacled ship hull', 'V', '#3c4a44', { rough: .95, pattern: 'wrinkles', variant: 1, color2: '#d0ccbc', amount: 1, scale: 1.4, bump: 1, ...rock });
M('ship.teak', 'Yacht varnish (high gloss)', 'V', '#a8561c', { rough: .3, coat: 1, coatRough: .02, pattern: 'ribs', variant: 3, color2: '#2a1408', amount: .7, bump: .1, ...woodp });
M('boat.gelcoat', 'Boat gelcoat (navy)', 'V', '#0c1e44', { rough: .06, coat: 1, coatRough: .03, ...plas });
M('boat.inflatable', 'Inflatable boat rubber (grey)', 'V', '#8a8e90', { rough: .6, pattern: 'weave', color2: '#7a7e80', scale: 2, amount: .3, bump: .15, ...rub });
M('train.livery', 'Locomotive paint (crimson)', 'V', '#6e1018', { rough: .3, coat: .7, pattern: 'armour', color2: '#4a0a10', amount: .5, bump: .5, ...steel });
M('train.boiler', 'Steam boiler (black, oily)', 'V', '#0e0f10', { rough: .4, coat: .4, coatRough: .25, pattern: 'armour', color2: '#24201c', amount: .7, scale: .8, bump: .7, ptg: 'rivets', ptgP: { paint: 'black', rust: .15 }, ...steel });
M('train.moquette', 'Train seat moquette', 'V', '#24407c', { rough: 1, sheen: .5, pattern: 'motif', variant: 1, color2: '#d06a24', amount: 1, scale: 2.5, bump: .4, ...cloth });
M('plant.excavator', 'Digger paint (worn yellow)', 'V', '#e0a010', { rough: .5, pattern: 'patches', color2: '#5a4030', rough2: .9, amount: .35, scale: 1.3, bump: .2, ...steel });
M('plant.bucket', 'Digger bucket (scraped steel)', 'V', '#8c8a86', { metal: 1, rough: .4, aniso: .5, pattern: 'brushed', color2: '#5a4a3c', amount: 1, scale: .5, bump: .7, ...steel });
M('plant.hydraulic', 'Hydraulic ram (hard chrome, oiled)', 'V', '#cfd2d4', { metal: 1, rough: .06, coat: .6, coatRough: .02, aniso: .3, ...steel });
M('plant.hose', 'Hydraulic hose (braided)', 'V', '#3a3c3e', { rough: .5, metal: .6, pattern: 'carbon', color2: '#141416', metal2: 0, amount: .9, scale: 1, bump: .9, ...rub });
M('prop.gold_coins', 'Gold coin pile', 'M', '#e8b23c', { metal: 1, rough: .28, pattern: 'scales', color2: '#6a4410', metal2: 1, amount: .8, bump: 1, density: 12000, friction: .5, bounce: .2, hit: 'metal' });
M('prop.bowling_ball', 'Bowling ball (swirl)', 'P', '#1c2a8a', { rough: .05, coat: 1, coatRough: .01, pattern: 'veins', color2: '#c02878', amount: .9, scale: .8, bump: 0, density: 1200, friction: .2, bounce: .4, hit: 'plastic' });
M('prop.basketball', 'Basketball', 'P', '#c8581c', { rough: .7, pattern: 'cells', color2: '#9a3c0c', amount: .3, scale: 1.6, bump: .4, density: 80, friction: .9, bounce: .85, hit: 'plastic' });
M('prop.tennis_ball', 'Tennis ball felt', 'F', '#cfe23a', { ...cloth, rough: 1, sheen: .7, sheenColor: '#f8ffb0', pattern: 'fuzz', color2: '#a8bc20', scale: 2, amount: .3, bump: .7, bounce: .75 });
M('prop.golf_ball', 'Golf ball', 'P', '#f6f6f2', { rough: .15, coat: .7, pattern: 'motif', variant: 8, color2: '#ecece8', amount: 1, scale: 1, bump: .7, density: 1130, friction: .3, bounce: .8, hit: 'plastic' });
M('prop.disco', 'Mirror ball', 'C', '#e4e8ec', { metal: 1, rough: .04, pattern: 'tiles', color2: '#22242a', scale: 2, bump: .5, ...gls });
M('prop.jack_lantern', 'Paper lantern (lit)', 'O', '#f0a030', { rough: .9, sss: .9, sssColor: '#ffc060', emit: '#ff9020', glow: .7, pattern: 'ribs', color2: '#c06010', amount: .5, scale: .6, bump: .5, density: 200, friction: .5, bounce: .1, hit: 'cloth' });
M('prop.stained_glass', 'Stained glass (leaded)', 'C', '#c02040', { rough: .08, sss: .8, sssColor: '#ff5060', emit: '#a01830', glow: .25, emitMask: 1, pattern: 'camo', variant: 3, color2: '#2048c0', amount: .5, scale: .7, bump: .1, ...gls });
M('prop.chainsaw_ice', 'Dry ice', 'L', '#f4f8fa', { rough: .8, sss: .7, sssColor: '#e0f4ff', pattern: 'grains', color2: '#d4e4ec', amount: .4, bump: .3, density: 1560, friction: .3, bounce: .1, hit: 'ice' });
M('prop.pcb_black', 'Circuit board (black)', 'X', '#121416', { rough: .4, coat: .3, pattern: 'grid', variant: 2, color2: '#c8a040', metal2: 1, amount: .8, bump: .2, ptg: 'circuit', ptgP: { mask: 'black', chips: .7 }, ...plas });
M('prop.beach_ball', 'Beach ball vinyl (striped)', 'P', '#f6f4ee', { rough: .12, coat: .5, pattern: 'motif', variant: 6, color2: '#1c6ad0', amount: 1, scale: .5, bump: 0, density: 30, friction: .5, bounce: .7, hit: 'plastic' });
M('prop.football', 'Leather football (hexagon panels)', 'P', '#f0efea', { rough: .3, coat: .3, pattern: 'mesh', variant: 1, color2: '#f4f3ee', amount: .05, scale: .5, bump: .8, density: 80, friction: .7, bounce: .8, hit: 'plastic' });
M('prop.cricket_ball', 'Cricket ball leather (polished)', 'F', '#8a1210', { rough: .22, coat: .7, pattern: 'leather', color2: '#5a0a08', amount: .3, scale: 2.5, bump: .1, density: 900, friction: .4, bounce: .4, hit: 'wood' });
M('prop.yoga_mat', 'Yoga mat foam (teal)', 'P', '#1c8a88', { rough: .95, pattern: 'mesh', variant: 2, color2: '#157270', amount: .6, scale: 1.2, bump: .3, density: 150, friction: .95, bounce: .3, hit: 'cloth' });
M('prop.sandpaper', 'Sandpaper', 'O', '#a0522a', { rough: 1, pattern: 'grains', variant: 1, color2: '#d08a58', amount: .5, scale: 1.8, bump: .7, density: 1400, friction: 1, bounce: .1 });
M('prop.newspaper', 'Newspaper', 'O', '#d8d4c8', { rough: .95, pattern: 'motif', variant: 7, color2: '#2c2b2a', amount: .85, scale: 1, bump: .02, density: 600, friction: .5, bounce: .05, hit: 'cloth' });
M('prop.duct_tape', 'Duct tape', 'P', '#9ea2a6', { metal: .4, rough: .4, pattern: 'mesh', variant: 2, color2: '#8a8e92', metal2: .4, amount: 0, scale: 1.6, bump: .1, ...plas });
M('prop.crayon', 'Wax crayon (blue)', 'O', '#2456c8', { rough: .5, sss: .5, sssColor: '#5080ff', pattern: 'pitted', color2: '#1c44a0', amount: .3, bump: .2, density: 930, friction: .4, bounce: .15, hit: 'plastic' });
M('prop.play_dough', 'Modelling dough (pink)', 'P', '#f0609a', { rough: .75, sss: .5, sssColor: '#ff90b8', pattern: 'wrinkles', color2: '#d84880', amount: .2, scale: .8, bump: .3, density: 1300, friction: .8, bounce: .05, hit: 'flesh' });
M('prop.pencil_lead', 'Charcoal stick', 'O', '#1a1a1b', { rough: .95, pattern: 'bark', color2: '#2e2e30', amount: .4, scale: 2, bump: .4, density: 400, friction: .7, bounce: .1, hit: 'wood' });
M('prop.sponge', 'Kitchen sponge (green scourer)', 'P', '#3f7a3c', { rough: 1, pattern: 'fuzz', variant: 1, color2: '#2a5628', amount: .5, scale: 2.2, bump: .9, density: 60, friction: .9, bounce: .3, hit: 'cloth' });
M('prop.soap', 'Bar soap (lavender)', 'O', '#c4b0dc', { rough: .25, sss: .7, sssColor: '#e0c8ff', pattern: 'veins', color2: '#a890c8', amount: .3, scale: 1.4, bump: 0, density: 1080, friction: .15, bounce: .1, hit: 'plastic' });
M('prop.toothpaste', 'Toothpaste (striped gel)', 'L', '#f4f8f8', { rough: .12, coat: .5, sss: .6, pattern: 'motif', variant: 6, color2: '#20a0c0', amount: 1, scale: 1, bump: 0, density: 1300, friction: .3, bounce: 0, hit: 'water' });
M('prop.wine_cork_foil', 'Chocolate-coin foil (blue)', 'M', '#2a50c0', { metal: 1, rough: .22, pattern: 'wrinkles', color2: '#5078e0', metal2: 1, amount: .4, scale: 1.2, bump: .8, density: 2700, friction: .4, bounce: .1, hit: 'metal' });
M('prop.magma_rock', 'Obsidian with ember veins', 'S', '#0c0b0d', { rough: .08, coat: .5, emit: '#ff5010', glow: 2, emitMask: 1, pattern: 'nebula', variant: 1, color2: '#ff7020', bump: 0, ...rock });
M('prop.rune_stone', 'Rune stone (glowing grid)', 'S', '#4a4e50', { rough: .85, emit: '#40ffd0', glow: 1.2, emitMask: 1, pattern: 'grid', color2: '#1c3a38', scale: .4, bump: .2, ...rock });
M('ice.popsicle', 'Ice lolly (orange)', 'L', '#f88a28', { rough: .2, sss: .9, sssColor: '#ffb050', pattern: 'patches', color2: '#ffd8a8', amount: .3, scale: 1.5, bump: .15, density: 950, friction: .15, bounce: .1, hit: 'ice' });
M('liquid.wet_paint', 'Wet paint drip (magenta)', 'L', '#d0187c', { rough: .05, coat: .8, pattern: 'ripples', bump: .2, density: 1300, friction: .1, bounce: 0, hit: 'water' });
M('liquid.mustard', 'Mustard', 'L', '#dca414', { rough: .25, sss: .3, sssColor: '#ffd040', pattern: 'speckle', color2: '#8a6010', amount: .15, scale: 3, bump: .05, density: 1100, friction: .1, bounce: 0, hit: 'water' });
M('wood.bookcase', 'Pallet wood (rough pine)', 'W', '#c09a64', { rough: .95, pattern: 'ribs', variant: 3, color2: '#6a4c28', amount: .8, bump: .8, ...woodp });
M('road.runway', 'Airport runway (rubber-marked)', 'R', '#5c5e60', { rough: .9, pattern: 'patches', color2: '#232324', amount: .4, scale: 1.2, bump: .1, density: 2400, friction: .85, bounce: .15 });
const alu = { density: 2750, friction: .45, bounce: .35, hit: 'metal' }, foil = { density: 1400, friction: .4, bounce: .05, hit: 'metal' };
M('space.steel_tank', 'Rocket hull (cold-rolled stainless rings)', 'K', '#cfcdca', { metal: 1, rough: .16, aniso: .5, pattern: 'strata', color2: '#a9a6a2', metal2: 1, rough2: .28, amount: .35, scale: .45, bump: .12, ...steel });
M('space.tank_foam', 'Rocket tank insulation foam (orange)', 'K', '#b5622a', { rough: .95, pattern: 'pitted', color2: '#8a421a', amount: .45, scale: .8, bump: .7, density: 40, friction: .8, bounce: .1, hit: 'cloth' });
M('space.cryo_frost', 'Cryogenic tank (frosted over)', 'K', '#c4cad0', { metal: .8, rough: .25, pattern: 'patches', color2: '#f4f9fd', metal2: 0, rough2: .95, amount: .68, scale: .9, bump: .35, ...alu });
M('space.nozzle_tubes', 'Rocket nozzle (cooling tubes)', 'K', '#d2c4b2', { metal: 1, rough: .32, film: .25, filmNm: 330, pattern: 'ribs', color2: '#7a6252', metal2: .9, amount: .8, scale: 1.4, bump: .9, density: 8200, friction: .5, bounce: .3, hit: 'metal' });
M('space.nozzle_niobium', 'Nozzle extension (niobium, oxide blue)', 'K', '#8f8fa6', { metal: 1, rough: .4, film: .75, filmNm: 270, pattern: 'strata', color2: '#5c5a78', metal2: 1, amount: .3, scale: .35, bump: .05, density: 8570, friction: .5, bounce: .3, hit: 'metal' });
M('space.chamber_copper', 'Combustion chamber copper (scorched)', 'K', '#d98f68', { metal: 1, rough: .35, pattern: 'patches', color2: '#2a1712', metal2: .4, rough2: .9, amount: .45, scale: 1.2, bump: .25, density: 8900, friction: .5, bounce: .3, hit: 'metal' });
M('space.grid_fin', 'Grid fin (titanium lattice)', 'K', '#a7a19a', { metal: 1, rough: .45, pattern: 'mesh', variant: 2, color2: '#0a0a0b', metal2: 0, rough2: 1, amount: .55, scale: .5, bump: 1, density: 4430, friction: .5, bounce: .4, hit: 'metal' });
M('space.interstage', 'Carbon interstage (bare composite)', 'K', '#26282b', { rough: .45, coat: .35, coatRough: .3, pattern: 'carbon', color2: '#0e0f11', amount: .8, scale: .4, bump: .25, density: 1600, friction: .4, bounce: .4, hit: 'plastic' });
M('space.quilt_blanket', 'Thermal blanket (quilted, white)', 'K', '#eceae4', { rough: .9, sheen: .25, pattern: 'tiles', color2: '#b9b5ab', scale: 1.1, amount: 0, bump: 1, density: 150, friction: .7, bounce: .05, hit: 'cloth' });
M('space.mli_black', 'Thermal blanket (black, crinkled)', 'K', '#1b1b1e', { metal: .35, rough: .3, pattern: 'wrinkles', color2: '#3a3a40', metal2: .5, amount: .6, scale: .8, bump: 1, ...foil });
M('space.ablator', 'Ablative heat shield (honeycomb resin)', 'K', '#a4744a', { rough: .85, pattern: 'mesh', variant: 1, color2: '#7e5230', amount: .22, scale: 1.7, bump: .45, density: 550, friction: .7, bounce: .1, hit: 'wood' });
M('space.ablator_char', 'Ablative heat shield (charred)', 'K', '#1d1a18', { rough: 1, pattern: 'cracks', color2: '#6e5a4c', amount: .25, scale: 1.2, bump: .9, density: 420, friction: .8, bounce: .05, hit: 'dirt' });
M('space.solar_cells', 'Spacecraft solar cells (triple-junction)', 'K', '#231634', { rough: .12, coat: 1, coatRough: .02, film: .45, filmNm: 480, pattern: 'grid', variant: 2, color2: '#c9a86a', amount: .8, scale: 1.3, bump: 0, ...gls });
M('space.solar_sail', 'Solar sail (aluminised film)', 'K', '#e9ecef', { metal: 1, rough: .07, pattern: 'wrinkles', color2: '#cfd4d9', metal2: 1, amount: .2, scale: .45, bump: .45, ...foil });
M('space.radiator_mirror', 'Radiator panel (mirror tiles)', 'K', '#e6eaf0', { metal: .95, rough: .03, pattern: 'tiles', color2: '#6c727a', metal2: 0, rough2: .7, scale: 2, amount: .1, bump: .2, ...gls });
M('space.radiator_hot', 'Radiator fins (glowing hot)', 'K', '#3a2420', { rough: .7, emit: '#ff3208', glow: .9, emitMask: 2, pattern: 'ribs', variant: 4, color2: '#120a08', amount: 1, scale: .8, bump: .8, ...steel });
M('space.ion_grid', 'Ion thruster grid (glowing)', 'K', '#6a6e78', { metal: .8, rough: .4, emit: '#58b8ff', glow: 1.5, emitMask: 1, pattern: 'grid', variant: 1, color2: '#5a5e68', amount: 1, scale: .45, bump: .3, density: 10200, friction: .5, bounce: .3, hit: 'metal' });
M('space.fusion_wall', 'Reactor lining (hot tungsten tiles)', 'K', '#4a4440', { metal: .8, rough: .5, emit: '#ff5a14', glow: .75, emitMask: 2, pattern: 'armour', variant: 1, color2: '#0c0a0a', metal2: .2, amount: 1, scale: .8, bump: .9, density: 19300, friction: .5, bounce: .3, hit: 'metal' });
M('space.isogrid', 'Milled hull panel (pocketed aluminium)', 'K', '#c6c9c2', { metal: 1, rough: .36, pattern: 'mesh', color2: '#9a9d94', metal2: 1, rough2: .3, amount: .35, scale: .6, bump: 1, ...alu });
M('space.station_pitted', 'Space station module (micrometeoroid pits)', 'K', '#dcdcd8', { rough: .45, pattern: 'spots', color2: '#6f7276', metal2: .9, rough2: .4, amount: .02, scale: 1.8, bump: .2, ...alu });
M('space.docking_ring', 'Docking ring (gold anodised)', 'K', '#e4b452', { metal: 1, rough: .28, aniso: .75, pattern: 'brushed', amount: .25, bump: .12, ...alu });
M('space.starship_hull', 'Starship hull (battleship grey)', 'K', '#7d848b', { metal: .3, rough: .5, pattern: 'armour', variant: 1, color2: '#4c5258', metal2: .3, amount: .6, scale: .4, bump: .5, ...steel });
M('space.cargo_pod', 'Cargo pod (sun-bleached orange)', 'K', '#cf6a2e', { rough: .7, pattern: 'patches', color2: '#e2b48e', rough2: .9, amount: .45, scale: .8, bump: .1, ...alu });
M('space.running_lights', 'Hull light strips (cyan)', 'K', '#0c1116', { rough: .3, coat: .5, emit: '#3ce8ff', glow: 1.2, emitMask: 2, pattern: 'motif', variant: 6, color2: '#14191f', amount: 1, scale: 1, bump: 0, ...alu });
M('space.viewport', 'Spacecraft window (fused silica)', 'K', '#ffffff', { rough: .01, ior: 1.46, trans: 1, absorb: '#eef2ff', film: .35, filmNm: 520, ...gls });
M('space.cryo_pod', 'Cryo-pod lid (iced glass)', 'K', '#dff2ff', { rough: .4, ior: 1.5, trans: .7, sss: .4, sssColor: '#a8dcff', absorb: '#b8e4ff', pattern: 'veins', color2: '#f8fdff', rough2: .85, amount: .7, scale: 1.4, bump: .25, ...gls });
M('space.suit_fabric', 'Spacesuit outer fabric', 'K', '#f1f0ec', { rough: .95, sheen: .3, pattern: 'weave', variant: 2, color2: '#cfcdc6', scale: .7, amount: .6, bump: .7, ...cloth });
M('space.suit_visor', 'Spacesuit visor (gold-coated)', 'K', '#f4ba50', { metal: 1, rough: .02, coat: 1, coatRough: .01, ...plas });
M('space.inflatable_hab', 'Inflatable habitat (woven straps)', 'K', '#d9d2bd', { rough: .85, sheen: .2, pattern: 'armour', variant: 2, color2: '#a79c80', amount: .5, scale: 1.1, bump: .7, ...cloth });
M('space.capsule_chute', 'Capsule parachute (orange and white)', 'K', '#f0ede6', { rough: .7, sheen: .4, sss: .5, sssColor: '#ffd8b0', pattern: 'motif', variant: 6, color2: '#ea5a18', amount: 1, scale: .7, bump: .05, ...cloth });
M('car.silver', 'Car paint (liquid silver)', 'V', '#c3c7cb', { metal: .85, rough: .3, coat: 1, coatRough: .02, pattern: 'flakes', amount: .3, bump: 0, ...paintd });
M('car.burnt_orange', 'Car paint (burnt orange metallic)', 'V', '#b2480e', { metal: .6, rough: .36, coat: 1, coatRough: .02, pattern: 'flakes', amount: .55, bump: 0, ...paintd });
M('car.racing_stripes', 'Racing stripes (white on blue)', 'V', '#0f3f9c', { rough: .3, coat: 1, coatRough: .03, pattern: 'motif', variant: 6, color2: '#f4f5f6', amount: 1, scale: .5, bump: 0, ...paintd });
M('car.rain_beads', 'Car paint (beaded with rain)', 'V', '#1b2230', { rough: .12, coat: 1, coatRough: .02, pattern: 'wrinkles', variant: 1, color2: '#26303f', rough2: .02, amount: .3, scale: 3.4, bump: .55, ...paintd });
M('car.salt_crust', 'Car paint (road-salt crust)', 'V', '#5a1a20', { rough: .3, coat: .3, coatRough: .15, pattern: 'patches', color2: '#d6d4cd', rough2: 1, amount: .42, scale: 1.6, bump: .12, ...paintd });
M('car.body_filler', 'Body shop panel (primer and filler)', 'V', '#8b8f92', { rough: .9, pattern: 'spots', variant: 2, color2: '#c99a94', rough2: .97, amount: .5, scale: .9, bump: .05, ...paintd });
M('car.chrome_pitted', 'Chrome bumper (pitted with rust)', 'V', '#d6d8da', { metal: 1, rough: .06, pattern: 'spots', color2: '#6e3a1c', metal2: 0, rough2: .9, amount: .04, scale: 3.2, bump: .04, ...steel });
M('car.underseal', 'Underseal (waxy brown)', 'V', '#4a3520', { rough: .4, coat: .3, coatRough: .35, pattern: 'wrinkles', variant: 1, color2: '#2e2014', amount: .4, scale: 2.4, bump: .6, density: 1100, friction: .7, bounce: .15, hit: 'rubber' });
M('van.caravan', 'Caravan panel (dimpled aluminium)', 'V', '#d3d7da', { metal: 1, rough: .24, pattern: 'cells', color2: '#b4b9bd', metal2: 1, amount: .2, scale: 1.3, bump: .4, ...alu });
M('truck.tanker', 'Tanker trailer (polished, banded)', 'V', '#dcdee0', { metal: 1, rough: .08, pattern: 'ribs', variant: 1, color2: '#b9bcc0', metal2: 1, rough2: .25, amount: .8, scale: .5, bump: .6, ...alu });
M('car.tyre_wall', 'Tyre sidewall (ribbed)', 'V', '#202022', { rough: .75, pattern: 'ribs', color2: '#161618', amount: .5, scale: 1.8, bump: .35, ...rub });
M('car.slick', 'Racing slick (hot, grained)', 'V', '#141415', { rough: .6, pattern: 'strata', color2: '#2e2d2d', rough2: .95, amount: .6, scale: 2.2, bump: .7, ...rub });
M('bike.chain', 'Bicycle chain (oily links)', 'V', '#8e8c86', { metal: 1, rough: .3, coat: .5, coatRough: .2, pattern: 'armour', variant: 2, color2: '#1a1712', metal2: .4, amount: .95, scale: 2.4, bump: 1, ...steel });
M('bike.exhaust_wrap', 'Exhaust wrap (glass-fibre tape)', 'V', '#a98f62', { rough: .95, sheen: .2, pattern: 'weave', variant: 1, color2: '#6e5834', scale: .45, amount: .7, bump: .8, ...cloth });
M('car.grille', 'Radiator grille (gloss black mesh)', 'V', '#17181a', { rough: .15, coat: .7, pattern: 'mesh', color2: '#020202', rough2: 1, amount: .4, scale: 1, bump: 1, ...plas });
M('car.air_filter', 'Air filter (pleated paper)', 'V', '#e4c98a', { rough: .95, sss: .3, sssColor: '#ffe6b0', pattern: 'ribs', color2: '#a8864a', amount: .6, scale: 1.5, bump: 1, density: 250, friction: .6, bounce: .05, hit: 'cloth' });
M('car.coolant_hose', 'Coolant hose (blue silicone)', 'V', '#1550b4', { rough: .28, sss: .15, sssColor: '#4080ff', pattern: 'ribs', color2: '#0f3c8c', amount: .4, scale: .5, bump: .45, ...rub });
M('car.motor_windings', 'Electric motor windings (enamelled copper)', 'V', '#c9672e', { metal: .9, rough: .25, coat: .8, coatRough: .05, pattern: 'ribs', color2: '#4a1a08', metal2: .6, amount: .9, scale: 1.5, bump: .8, density: 8900, friction: .4, bounce: .2, hit: 'metal' });
M('car.caliper', 'Brake caliper enamel (yellow)', 'V', '#f0c800', { rough: .25, coat: .6, coatRough: .08, pattern: 'pitted', color2: '#c89c00', amount: .2, scale: .8, bump: .35, ...alu });
M('car.matrix_led', 'Matrix headlight (lit)', 'V', '#0d0f12', { rough: .08, coat: 1, emit: '#eaf4ff', glow: 1.6, emitMask: 1, pattern: 'grid', variant: 1, color2: '#0d0f12', amount: 1, scale: .25, bump: 0, ...plas });
M('car.dash_screen', 'Instrument screen (lit, amber)', 'V', '#07080a', { rough: .08, coat: 1, emit: '#ff9a20', glow: 1.5, emitMask: 1, pattern: 'grid', color2: '#1a1006', scale: 1.4, bump: 0, ...gls });
M('plane.canopy', 'Fighter canopy (gold-tinted)', 'V', '#fff2cc', { rough: .02, ior: 1.49, trans: .85, absorb: '#c89a4a', film: .5, filmNm: 420, ...plas });
M('plane.afterburner', 'Afterburner liner (glowing)', 'V', '#5a4038', { metal: .7, rough: .6, emit: '#ff4208', glow: .95, emitMask: 2, pattern: 'mesh', variant: 2, color2: '#1a0e0a', metal2: 0, amount: .75, scale: .6, bump: .7, density: 8300, friction: .5, bounce: .3, hit: 'metal' });
M('plane.propeller', 'Wooden propeller (laminated, varnished)', 'V', '#9c5c26', { rough: .35, coat: 1, coatRough: .04, pattern: 'strata', color2: '#4e260c', amount: .7, scale: .8, bump: 0, ...woodp });
M('air.airship', 'Airship skin (silver dope)', 'V', '#bcc1c5', { metal: .55, rough: .42, pattern: 'ribs', variant: 1, color2: '#959ba0', metal2: .5, amount: .5, scale: .45, bump: .5, ...cloth });
M('air.balloon', 'Hot-air balloon (red and yellow spiral)', 'V', '#d8241c', { rough: .55, sheen: .4, sss: .5, sssColor: '#ff9040', pattern: 'motif', variant: 5, color2: '#f6c21c', amount: 1, scale: .45, bump: 0, ...cloth });
M('train.fluted_steel', 'Subway car (fluted stainless)', 'V', '#c9cacb', { metal: 1, rough: .22, aniso: .4, pattern: 'ribs', color2: '#8c8e90', metal2: 1, amount: .4, scale: .7, bump: .8, ...steel });
M('train.coal_wagon', 'Coal wagon (rust and black dust)', 'V', '#7c4226', { rough: .95, pattern: 'patches', color2: '#141212', rough2: 1, amount: .5, scale: 1.1, bump: .5, ...steel });
M('boat.sail', 'Racing sail (carbon and film)', 'V', '#2b2b2e', { rough: .3, sss: .4, sssColor: '#fff4d8', pattern: 'mesh', color2: '#dedac8', amount: 0, scale: .7, bump: .15, ...cloth });
M('boat.kayak', 'Kayak plastic (red and yellow swirl)', 'V', '#e8a010', { rough: .42, pattern: 'spots', variant: 2, color2: '#c8201c', amount: .3, scale: .6, bump: .03, ...plas });
const gm = { density: 7850, friction: .45, bounce: .35, hit: 'metal' }, flsh = { density: 1100, friction: .5, bounce: .2, hit: 'flesh' }, rig = (id, name, color, ptg, ptgP, o) => M(id, name, 'T', color, { pattern: 'none', ptg, ptgP, ...o });
rig('wrap.wire_gold', 'Wire wrap (twisted gold)', '#d49e3d', 'rigwire', { metal: 'gold' }, { metal: 1, rough: .3, ...gm, density: 19300 });
rig('wrap.wire_steel', 'Wire wrap (twisted steel)', '#a8abb0', 'rigwire', { metal: 'steel' }, { metal: 1, rough: .3, ...gm });
rig('wrap.leather_strip', 'Leather strip wrap (spiral)', '#5c331c', 'rigstrip', null, { rough: .62, density: 860, friction: .7, bounce: .15, hit: 'cloth' });
rig('wrap.cord_diamond', 'Flat cord wrap (diamond gaps)', '#171a24', 'rigcord', null, { rough: .85, density: 900, friction: .75, bounce: .1, hit: 'cloth' });
rig('wrap.paracord', 'Paracord wrap', '#4a4f30', 'rigpara', null, { rough: .82, density: 1000, friction: .7, bounce: .1, hit: 'cloth' });
rig('grip.stippled', 'Grip, stippled polymer', '#161617', 'rigstipple', null, { rough: .75, ptgIso: 1, density: 1140, friction: .75, bounce: .3, hit: 'plastic' });
rig('grip.checkered', 'Grip, checkered wood', '#5c3017', 'rigchecker', null, { rough: .5, density: 650, friction: .7, bounce: .3, hit: 'wood' });
rig('grip.ribbed', 'Grip, ribbed rubber', '#131314', 'rigrubber', null, { rough: .8, density: 1150, friction: 1, bounce: .6, hit: 'rubber' });
rig('mech.hex_bolts', 'Bolt rows (hex heads)', '#5c6166', 'righex', null, { rough: .5, ...gm });
rig('mech.socket_screws', 'Screw rows (socket heads)', '#5c6166', 'rigsocket', null, { rough: .5, ...gm });
rig('mech.flush_screws', 'Screw rows (flush, cross slot)', '#5c6166', 'rigflush', null, { rough: .5, ...gm });
rig('mech.vent_slats', 'Vent slats', '#4c5257', 'rigslats', null, { rough: .5, ...gm });
rig('mech.louvres', 'Pressed louvres', '#6b6e69', 'riglouvre', null, { rough: .5, ...gm });
rig('mech.shroud_round', 'Barrel shroud (round holes)', '#33363b', 'righoles', null, { metal: .9, rough: .4, ...gm });
rig('mech.shroud_slots', 'Barrel shroud (slots)', '#33363b', 'rigslots', null, { metal: .9, rough: .4, ...gm });
rig('mech.cooling_fins', 'Cooling fins (machined)', '#707378', 'rigfins', null, { metal: .95, rough: .4, ...gm, density: 2700 });
rig('mech.rail', 'Accessory rail (cross slots)', '#242526', 'rigrail', null, { metal: .75, rough: .5, ...gm, density: 2750 });
rig('mech.braided_hose', 'Hoses in steel braid', '#999ca1', 'rigbraid', null, { metal: 1, rough: .35, density: 3000, friction: .5, bounce: .3, hit: 'metal' });
rig('mech.cable_bundle', 'Cable bundle (strapped)', '#121213', 'rigcables', null, { rough: .45, density: 1900, friction: .6, bounce: .3, hit: 'rubber' });
rig('mech.bellows', 'Bellows joint (rubber)', '#1a1a1b', 'rigbellows', null, { rough: .6, density: 1200, friction: .9, bounce: .6, hit: 'rubber' });
rig('mech.panel_hatches', 'Panel lines with access hatches', '#8c9194', 'righatch', null, { rough: .5, ...gm, density: 2750 });
rig('ship.machinery_a', 'Dense hull machinery A', '#6b7075', 'rigmachine', { part: 'a' }, { metal: .35, rough: .5, ...gm });
rig('ship.machinery_b', 'Dense hull machinery B', '#6b7075', 'rigmachine', { part: 'b' }, { metal: .35, rough: .5, ...gm });
rig('ship.machinery_c', 'Dense hull machinery C', '#6b7075', 'rigmachine', { part: 'c' }, { metal: .35, rough: .5, ...gm });
rig('ship.machinery_d', 'Dense hull machinery D', '#6b7075', 'rigmachine', { part: 'd' }, { metal: .35, rough: .5, ...gm });
rig('ship.windows_low', 'Lit window rows (sparse)', '#666b73', 'rigwindows', { decks: 6, lit: .5 }, { metal: .25, rough: .5, emit: '#ffffff', glow: 2, emitMask: 2, ...gm });
rig('ship.windows_mid', 'Lit window rows (medium)', '#666b73', 'rigwindows', { decks: 12, lit: .62 }, { metal: .25, rough: .5, emit: '#ffffff', glow: 2, emitMask: 2, ...gm });
rig('ship.windows_high', 'Lit window rows (dense)', '#666b73', 'rigwindows', { decks: 24, lit: .72 }, { metal: .25, rough: .5, emit: '#ffffff', glow: 2, emitMask: 2, ...gm });
rig('ship.armour_layers', 'Hull armour, layered with seams', '#787d80', 'rigarmour', null, { metal: .3, rough: .5, ...gm });
rig('ship.pipe_runs', 'Pipe and conduit runs', '#737575', 'rigpipes', null, { metal: .35, rough: .5, ...gm });
rig('ship.hangar_trim', 'Hangar and docking-bay trim', '#80858a', 'righangar', null, { metal: .25, rough: .5, emit: '#ffffff', glow: 2, emitMask: 2, ...gm });
rig('alien.carapace', 'Carapace, overlapping plates', '#33261a', 'rigcarapace', null, { rough: .4, coat: .25, coatRough: .25, ...flsh, density: 1300 });
rig('alien.sinew', 'Sinew and tendon (ribbed)', '#9e4d40', 'rigsinew', null, { rough: .35, sss: .3, sssColor: '#d86a50', ...flsh });
rig('alien.vein_flesh', 'Wet flesh with glowing veins', '#6b1f21', 'rigflesh', null, { rough: .2, coat: .4, coatRough: .1, sss: .25, sssColor: '#c83020', emit: '#ffc890', glow: 2.6, emitMask: 2, ...flsh });
rig('alien.bone_cracked', 'Bone, porous and cracked', '#ccbd9c', 'rigbone', null, { rough: .6, sss: .25, sssColor: '#f0dcb0', density: 1900, friction: .5, bounce: .25, hit: 'stone' });
rig('alien.spines', 'Rows of small spines', '#3d2e29', 'rigspines', null, { rough: .4, ...flsh });
rig('alien.suckers', 'Rows of suckers', '#75333d', 'rigsuckers', null, { rough: .3, coat: .3, coatRough: .15, sss: .3, sssColor: '#e07060', ...flsh, friction: 1 });
rig('blade.scrollwork', 'Engraved scrollwork (steel)', '#b3b0a8', 'rigscroll', null, { metal: 1, rough: .3, ...gm });
rig('blade.sign_band', 'Sign band (glowing, invented marks)', '#4d4f57', 'rigrunes', null, { metal: .95, rough: .4, emit: '#59d9ff', glow: 3, emitMask: 2, ...gm });
rig('blade.fuller', 'Blade with fuller and ground edge', '#b8babf', 'rigblade', null, { metal: 1, rough: .25, ...gm });
rig('finish.blued', 'Gun finish, polished blue', '#131726', 'rigblued', null, { metal: 1, rough: .28, ...gm });
rig('finish.phosphate', 'Gun finish, phosphate grey', '#454745', 'rigphos', null, { metal: .6, rough: .75, ptgIso: 1, ...gm });
rig('finish.ceramic', 'Gun finish, ceramic coat (tan)', '#6e5e45', 'rigceramic', null, { rough: .6, ptgIso: 1, ...gm });
rig('finish.edge_wear', 'Edge wear over dark paint', '#1f2124', 'rigwear', null, { rough: .5, ptgIso: 1, ...gm });
M('gem.abalone', 'Abalone shell', 'C', '#7fa8a4', { rough: .14, ior: 1.6, film: 1, filmNm: 520, pattern: 'strata', color2: '#9a86a8', amount: .5, scale: 1.2, bump: .12, coat: .5, coatRough: .05, density: 2700, friction: .4, bounce: .4, hit: 'ceramic' });
M('metal.molten_bronze', 'Molten bronze', 'M', '#ff9a3c', { metal: .6, rough: .35, pattern: 'patches', color2: '#3a2618', metal2: .7, rough2: .6, scale: .9, amount: .5, bump: .5, emit: '#ff6a14', glow: 3, emitMask: 2, density: 7700, friction: .3, bounce: 0, hit: 'lava' });
M('gem.lava_glass', 'Lava glass (lit from inside)', 'C', '#ff8a60', { rough: .05, ior: 1.5, pattern: 'patches', color2: '#1a0a08', rough2: .05, scale: .8, amount: .62, bump: .05, coat: 1, coatRough: .03, sss: .5, sssColor: '#ff4418', emit: '#ff3208', glow: 1.3, emitMask: 2, density: 2450, friction: .3, bounce: .4, hit: 'glass' });
M('special.fibre_optic', 'Fibre-optic bundle (carrying light)', 'X', '#0c1620', { rough: .25, pattern: 'grid', variant: 3, color2: '#04070b', rough2: .5, bump: .3, emit: '#7ae0ff', glow: 1.6, emitMask: 1, density: 1200, friction: .4, bounce: .3, hit: 'plastic' });
M('organic.mycelium', 'Glowing mycelium', 'O', '#1a2418', { rough: .8, pattern: 'nebula', variant: 4, color2: '#2f4a2c', scale: 1.1, amount: .8, bump: .8, emit: '#8cff3c', glow: 1.9, emitMask: 1, density: 400, friction: .7, bounce: .1, hit: 'flesh' });
M('liquid.pool', 'Swimming pool (light on the floor)', 'L', '#1c9cb4', { rough: .04, ior: 1.33, coat: 1, coatRough: .02, pattern: 'nebula', variant: 3, color2: '#1c9cb4', amount: 0, scale: 1, bump: .15, emit: '#7fe6e6', glow: .55, emitMask: 1, density: 1000, friction: .1, bounce: 0, hit: 'water' });
M('stone.celadon', 'Celadon glaze', 'S', '#a9cdb9', { rough: .08, ior: 1.52, coat: 1, coatRough: .02, sss: .35, sssColor: '#d8f4e4', pattern: 'patches', color2: '#7fae98', rough2: .08, scale: .7, amount: .4, bump: .04, density: 2400, friction: .35, bounce: .3, hit: 'ceramic' });
const hair = (id, name, color, o) => M('hair.' + id, 'Hair (' + name + ')', 'A', color, { shade: 'Hair', rough: .32, density: 1300, friction: .4, bounce: .1, hit: 'cloth', ...o });
const eye = (id, name, color, color2, o) => M('eye.' + id, name, 'A', color, { shade: 'Eye', color2, amount: .34, rough: .3, bump: 0, coat: 1, coatRough: .015, sss: .3, sssColor: '#ff9a80', density: 1100, friction: .1, bounce: .2, hit: 'flesh', ...o });
M('layer.shellac', 'Walnut under amber shellac', 'I', '#6e4a30', { rough: .5, pattern: 'wood', color2: '#3a2416', amount: .7, bump: .3, layer: 1, layColor: '#e08a2c', layThick: .55, layRough: .05, layUneven: .5, density: 650, friction: .4, bounce: .3, hit: 'wood' });
M('layer.candy_blue', 'Blue lacquer over brushed metal', 'V', '#e4e6e8', { metal: 1, rough: .28, aniso: .6, pattern: 'brushed', amount: .6, bump: .3, layer: 1, layColor: '#1450d8', layThick: .7, layRough: .03, layUneven: .15, density: 2700, friction: .35, bounce: .4, hit: 'metal' });
M('layer.ice_rock', 'Rock under a sheet of ice', 'L', '#6a6058', { rough: .85, pattern: 'speckle', color2: '#33302c', amount: .5, bump: 1.2, layer: 1, layColor: '#a8d8ea', layThick: .7, layRough: .05, layMilk: .05, layUneven: .9, density: 2300, friction: .06, bounce: .15, hit: 'ice' });
M('layer.frosted_steel', 'Steel behind frosted film', 'I', '#c4c6c7', { metal: 1, rough: .15, aniso: .5, pattern: 'brushed', amount: .5, bump: .3, layer: 1, layColor: '#e6f0f2', layThick: .8, layRough: .42, layMilk: .07, layUneven: 0, density: 7000, friction: .5, bounce: .4, hit: 'metal' });
M('layer.resin_brass', 'Brass in green resin', 'X', '#d8b45c', { metal: 1, rough: .3, pattern: 'flakes', amount: .8, scale: .6, layer: 1, layColor: '#1f9a58', layThick: .9, layRough: .02, layUneven: .4, density: 1800, friction: .4, bounce: .4, hit: 'plastic' });
M('metal.chrome_hazy', 'Hazy chrome (second highlight)', 'M', '#d6d7d9', { metal: 1, rough: .04, lob2: .5, lobRough: .42, density: 7190, friction: .45, bounce: .4, hit: 'metal' });
M('metal.gold_rose_edge', 'Two-tone gold (pink at the edges)', 'M', '#e8b84c', { metal: 1, rough: .2, lob2: .3, lobRough: .5, edge: '#ff5a7a', density: 15000, friction: .45, bounce: .3, hit: 'metal' });
hair('black', 'black', '#0c0a0a');
hair('brown', 'dark brown', '#2e1a10');
hair('auburn', 'auburn', '#6a2410', { rough: .3 });
hair('blonde', 'blonde', '#b98d4e', { rough: .36 });
hair('silver', 'silver', '#a9abb0', { rough: .4 });
eye('brown', 'Eye (brown)', '#5a3014', '#8a4a18');
eye('blue', 'Eye (blue)', '#3f7fc0', '#a8b48c');
eye('green', 'Eye (green)', '#4f8a48', '#b08a34');
eye('cat', 'Eye (cat, slit pupil)', '#c8b020', '#6fae30', { variant: 1, amount: .3 });
eye('dragon', 'Eye (dragon)', '#d83a08', '#ffb400', { variant: 1, amount: .16, coatRough: .01 });
const leaf = (id, name, color, color2, glow, o) => M('leaf.' + id, name, 'O', color, { shade: 'Thin leaf', color2, sssColor: glow, rough: .42, amount: .8, bump: 0, density: 600, friction: .4, bounce: .05, hit: 'cloth', ...o });
leaf('maple', 'Maple leaf (light through)', '#a8300c', '#6a1a08', '#ff7a20');
leaf('beech', 'Beech leaf (light through)', '#4c8420', '#2c5210', '#c4f03c');
leaf('petal', 'Flower petal (light through)', '#e47aa4', '#b03a70', '#ffa0b8', { rough: .55, amount: .35 });
M('special.unlit', 'Unlit white', 'X', '#e8e8e8', { shade: 'Unlit', rough: 1, spec: 0, density: 1000, friction: .5, bounce: .3, hit: 'plastic' });
const toon = (id, name, color, o) => M('toon.' + id, 'Cartoon ' + name, 'X', color, { shade: 'Cartoon', rough: .35, density: 1000, friction: .5, bounce: .4, hit: 'plastic', ...o });
toon('red', 'red', '#d8262a');
toon('blue', 'blue', '#2a7ad8');
toon('skin', 'skin', '#f0b48c', { rough: .9, toonSteps: 2 });
toon('metal', 'metal', '#b9c0c8', { rough: .12, toonSteps: 5 });
const cloud = (id, name, color, color2, o) => M('cloud.' + id, name, 'X', color, { shade: 'Cloud', color2, amount: .5, rough: 1, spec: 0, sss: .01, density: 1, friction: .02, bounce: 0, hit: 'cloth', ...o });
cloud('white', 'White cloud', '#ffffff', '#9fb0c8');
cloud('storm', 'Storm cloud', '#8c929c', '#2c313a', { amount: .85 });
cloud('smoke', 'Orange signal smoke', '#ff8a2c', '#8a2c08', { amount: .7, scale: 1.4 });
M('rooms.office', 'Office windows at night (rooms inside)', 'S', '#8d9096', { shade: 'Rooms behind windows', rough: .6, roomsLit: .7, density: 2300, friction: .6, bounce: .1, hit: 'glass' });
M('rooms.brick', 'Apartment windows (rooms inside)', 'S', '#8a4632', { shade: 'Rooms behind windows', rough: .85, roomsLit: .4, density: 1900, friction: .6, bounce: .1, hit: 'glass' });
M('heat.iron_900', 'Iron at 900 degrees', 'M', '#3a3532', { metal: .6, rough: .7, pattern: 'patches', color2: '#5a4a40', amount: .3, bump: .4, heat: 900, density: 7800, friction: .5, bounce: .1, hit: 'metal' });
M('heat.steel_1300', 'Steel at 1,300 degrees', 'M', '#4a4540', { metal: .6, rough: .6, pattern: 'patches', color2: '#2c2622', amount: .25, bump: .4, heat: 1300, density: 7800, friction: .5, bounce: .1, hit: 'metal' });
M('sign.film_yellow', 'Road-sign film (yellow)', 'V', '#f2b90c', { rough: .35, retro: .9, coat: .5, density: 1300, friction: .5, bounce: .2, hit: 'plastic' });
M('sign.film_white', 'Road-sign film (white)', 'V', '#e8eaec', { rough: .35, retro: .8, coat: .5, density: 1300, friction: .5, bounce: .2, hit: 'plastic' });
M('organic.jelly_wobble', 'Wobbling jelly', 'O', '#d81c3a', { trans: .7, ior: 1.35, depth: .9, absorb: '#e0203c', rough: .04, sss: .4, sssColor: '#ff4a5a', move: 'Jelly', moveAmt: .55, density: 1050, friction: .2, bounce: .6, hit: 'flesh' });
const byId = new Map(list.map((m, i) => [m.id, i]));
const byName = new Map(list.map((m, i) => [m.name.toLowerCase(), i]));
const lin = h => {
const n = parseInt(String(h).slice(1), 16);
return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].map(c => Math.pow(c, 2.2));
};
return { list, defaults, groups: Object.values(G), lin,
index(k) {
const i = byId.get(k);
return i != null ? i : byName.has(String(k).toLowerCase()) ? byName.get(String(k).toLowerCase()) : -1;
},
get(k) {
const i = typeof k === 'number' ? k : this.index(k);
return list[i] ? { ...defaults, ...list[i], rank: i + 1 } : null;
},
inGroup(g) {
return list.filter(m => m.group === g).map(m => m.id);
},
toEngine(m) {
m = typeof m === 'string' ? this.get(m) : { ...defaults, ...m };
const mirror = m.metal > .5 ? Math.max(0, Math.min(.95, 1 - m.rough * 1.7)) : m.trans > .5 ? .5 : Math.max(0, .12 - m.rough * .25) + m.coat * .2;
const e = m.glow > 0 ? { color: lin(m.emit), strength: m.glow, map: m.pattern === 'cracks' ? 'lava' : 'flat', scale: 1, pulse: m.emitMask ? .2 : 0 } : null;
return { color: lin(m.color), rough: m.rough, metal: m.metal, mirror: +mirror.toFixed(3), emissive: e, label: m.name, group: m.group, library: true,
params: { ior: m.ior, coat: m.coat, sheen: m.sheen, sss: m.sss, trans: m.trans, aniso: m.aniso, film: m.film, density: m.density, friction: m.friction, bounce: m.bounce } };
},
phys(m) {
m = typeof m === 'string' ? this.get(m) : { ...defaults, ...m };
return { friction: m.friction, restitution: m.bounce, frictionRule: m.frictionRule, restitutionRule: m.bounceRule, density: m.density };
} };
})();
const MM_EXTRA_GLSL = {
flags: [['LK_PATCH', 'uLkE.x'], ['LK_TOP', 'uLkE.z'], ['LK_VIEW', 'uLkD.w']],
decl: `uniform vec4 uLkE;
#define LK_PATCH (uLkE.x>0.)
#define LK_TOP (uLkE.z>0.)
#define LK_VIEW (uLkD.w>0.)
float mmNm,mmFy;   /* the film's thickness here (nm) and how much film there is */
`,
mat: `
/* a film that is thicker in some places than in others. Opal: small patches, each its own colour, that light up at different angles. Shell and oil: slow bands */
void mmPatch(vec3 p,float c,inout vec3 base){ float k=floor(uLkE.x), s=fract(uLkE.x);
  if(k<1.5){ vec3 w=p*5.2+(mmN(p*4.)-.5)*1.6, V=mmV(w); float e=smoothstep(.0,.16,V.y-V.x), h=fract(V.z*7.31), on=smoothstep(.25,.85,.5+.5*sin(V.z*41.+c*9.));
    mmNm*=1.+s*(h*1.5-.62); vec3 f=mmFilm(c,250.+h*330.); base=mix(base,base*(.25+f*1.5),s*e*(.25+.75*on)); }
  else { float a=mmF(p*1.5+vec3(3.,7.,1.),4), b=mmF(p*vec3(3.2,4.4,3.2)+a*5.,4); float t=a*.9+b*.6; mmNm*=1.+s*(t*2.4-1.7);
    base=mix(base,base*(.45+1.1*mmFilm(c,220.+520.*t)),s*.45); } }
/* what has settled on the sides that face up. Gives how much of this point it covers, and turns the surface into it */
float mmTop(vec3 p,float ny,float nyb,float occ,inout vec3 base,inout float rough,inout float metal,out float h){
  float k=uLkE.z, n=mmF(p*3.1+5.,4), f=mmN(p*70.), g=mmN(p*17.+2.), up=mix(ny,nyb,.3);
  float e=up+(n-.5)*(k<1.5?.55:.95)+(1.-occ)*.12-(1.1-1.35*uLkE.w), c=k<1.5?smoothstep(.0,.17,e):k<2.5?smoothstep(.0,.2,e+(g-.5)*.25):smoothstep(-.1,.75,e)*(.72+.28*f);
  vec3 b=k<1.5?vec3(.84,.88,.93)*(.95+.05*f):k<2.5?mix(vec3(.035,.07,.012),vec3(.17,.24,.05),clamp(g*.8+f*.5-.15,0.,1.)):vec3(.4,.345,.27)*(.9+.2*f);
  base=mix(base,b,c); rough=mix(rough,k<1.5?.7:k<2.5?1.:.95,c); metal*=1.-c;
  h=k<1.5?smoothstep(.0,.4,e)*.03+n*.012+f*.0006:k<2.5?smoothstep(.0,.3,e)*.012+g*.007+f*.004:0.; return c; }
/* one square of the test pattern: colours that grow along u (red) and v (green), and a letter F, so a mirrored, turned or stretched texture shows at once */
vec3 mmSquares(vec2 u){ vec2 f=fract(u), q=floor(f*4.); float k=mod(q.x+q.y,2.); vec3 c=mix(vec3(.1,.11,.14),vec3(.5),k)+vec3(f.x,f.y,.12)*.45;
  bool F=(f.x>.3&&f.x<.42&&f.y>.18&&f.y<.82)||(f.x>.3&&f.x<.74&&f.y>.7&&f.y<.82)||(f.x>.3&&f.x<.64&&f.y>.45&&f.y<.56);
  float ed=min(min(f.x,1.-f.x),min(f.y,1.-f.y)); return F?vec3(1.):ed<.012?vec3(1.,.75,.1):c; }
`,
flow: `if(k>3.5){ if(k>6.5) return 1.; float x=k<4.5?p.y*.62+.05*sin(p.x*7.+p.z*5.):k<5.5?atan(p.z,p.x)*.31831+floor(p.y*3.)*.37:mmF(p*1.5+4.,3)*3.2;
    float d=fract((k<4.5?x:-x)-t*(k>5.5?.24:.3)); d=k<4.5?d:1.-d; float w=exp(-d*6.)*smoothstep(0.,.2,d); return .55+3.6*w; }
  `,
main: `
  mmNm=uFx.z; mmFy=uFx.y; float cov=0.; if(LK_PATCH) mmPatch(vO,max(dot(N,V),0.),base);
  if(LK_TOP){ float th; cov=mmTop(vO,Ng.y,N.y,ao,base,rough,metal,th); vec3 Nt=normalize(mix(Ng,mmBump(Ng,th),gz)); N=normalize(mix(N,Nt,cov)); ao=mix(ao,1.,cov*.8); }
  if(LK_VIEW){ cov=1.; base=vec3(.42); rough=.72; metal=0.; }
  float bare=1.-cov; mmFy*=bare; pt.n*=bare;`,
end: `
  if(LK_VIEW){ if(uLkD.w>2.5){ vec2 u=tri?(an.x>an.y&&an.x>an.z?pX:an.y>an.z?pY:pZ):uvm; col=mmSquares(u)*(.25+1.3*dot(col,vec3(.333))); } else if(uLkD.w>1.5) col=pow(N*.5+.5,vec3(2.2)); }`
};
const MM_MORE_GLSL = {
flags: [['LK_LAYER', 'uLay.x'], ['LK_LOBE', 'uLob.x'], ['LK_SHADE', 'uLob.z'], ['LK_EDGE', 'uEdge.a'], ['LK_MIX', 'uMix.x']],
decl: `uniform vec4 uLay,uLayC,uLob,uEdge,uMix;
#define LK_LAYER (uLay.x>0.)
#define LK_LOBE (uLob.x>0.)
#define LK_SHADE (uLob.z>0.)
#define LK_EDGE (uEdge.a>0.)
#define LK_MIX (uMix.x>0.)
float mmHh=.5,mmMk=1.;   /* the height of the surface here (0..1), how much of the material under this one is covered */
`,
mat: `
/* where a material laid over another shows. Its own high parts come through first, so stones, rust and paint break along their own shapes */
float mmMixAt(vec3 p,float ny,float h){ float k=uMix.x, s=uMix.z, f, n=mmF(p*1.7*s+11.,5);
  if(k<1.5) f=(n-.5)*2.1; else if(k<2.5) f=(mmF(vec3(p.x*7.*s,p.y*.4*s,p.z*7.*s)+3.,4)-.5)*2.+(p.y-1.)*.35; else if(k<3.5) f=1.-p.y+(n-.5)*.8;
  else if(k<4.5) f=ny*.8+(n-.5)*.9; else if(k<5.5) f=(mmN(p*19.*s)-.5)*1.7+(n-.5)*.7; else if(k<6.5) f=(abs(fract(p.y*1.6*s)-.5)-.25)*3.6; else f=p.x*2.;
  f+=(h-.5)*(k>5.5?.0:.7)+(uMix.y-.5)*(k>6.5?2.:2.3); float w=max(uMix.w*.6,.012); return smoothstep(-w,w,f); }
/* an eye. d: the direction from the middle of the ball, Vo: the way to the viewer, Lo: to the light, all in the shape's own space. The iris lies behind a clear bulge
   and is seen through it, so it shifts as the view moves; light entering on one side brightens the other. Gives how much this is cornea; n is the tilt of the bulge */
float mmEye(vec3 d,vec3 Vo,vec3 Lo,inout vec3 base,inout float rough,out vec3 n){ const float A=.56, S=.5312, C=.8473;   /* half the iris's angle, its sine, its cosine */
  float c=clamp(d.z,-1.,1.), r=acos(c)/A; n=vec3(d.xy,0.)*(1.-smoothstep(.72,1.12,r))*.55*smoothstep(0.,.3,r);
  /* the white: a little yellow and pink away from the iris, with fine blood vessels that thin out towards it */
  vec3 q=d*3.2; q+=(vec3(mmN(q*1.7),mmN(q*1.7+5.),mmN(q*1.7+9.))-.5)*1.1; float v1=pow(1.-abs(mmN(q*1.9)*2.-1.),26.), v2=pow(1.-abs(mmN(q*4.3+4.)*2.-1.),18.)*.55;
  vec3 w=mix(vec3(.80,.77,.73),vec3(.74,.60,.52),smoothstep(1.,3.6,r)); w=mix(w,vec3(.55,.06,.04),clamp((v1+v2)*smoothstep(1.15,2.6,r)*.75,0.,1.));
  vec3 R=refract(-Vo,normalize(d+n),1./1.376); float t=(C-.05-c)/min(R.z,-.12); vec2 p=(d.xy+R.xy*max(t,0.))/S; float ir=length(p), an=atan(p.y,p.x)*.1591549;
  float slit=uPatP.z, pr=uPatP.y, pd=slit>.5?length(vec2(p.x/(.16+.5*pr),p.y/.92))*pr*1.35:ir;   /* the pupil: round, or an upright slit */
  float f1=mmNp(vec2(an*90.,ir*2.2),vec2(90.,64.),3.), f2=mmNp(vec2(an*210.+f1*2.,ir*5.),vec2(210.,64.),8.), f3=mmNp(vec2(an*26.,ir*3.),vec2(26.,64.),5.);
  float fib=f1*.5+f2*.3+f3*.35, col1=smoothstep(pr+.34,pr+.06,ir+(f1-.5)*.16);
  vec3 I=mix(uBase,uBase2,col1*.85)*(.28+1.45*fib*fib+.25*f3); I*=mix(1.,.16,smoothstep(.76,1.,ir)); I*=.62+1.15*clamp(.45-dot(p,Lo.xy)*.75,0.,1.);
  float pu=smoothstep(pr-.02,pr+.035,pd); I*=pu; float in1=1.-smoothstep(.93,1.06,r+(f3-.5)*.05);
  base=mix(w*(1.-.45*smoothstep(1.35,1.,r)),I,in1); rough=mix(.28,.6,in1); return in1; }
/* hair: strands run along B. Two highlights, one white and moved towards the root, one in the hair's colour and moved towards the tip; light behind glows through */
vec3 mmHair(vec3 base,vec3 Bt,vec3 Ng,vec3 V,vec3 L,vec3 E,vec3 K,float s1,float s2,float ao,float ro,vec3 P){
  vec3 H=normalize(L+V), T1=normalize(Bt+Ng*(-.10+(s1-.5)*.5+(s2-.5)*.09)), T2=normalize(Bt+Ng*(.17+(s1-.5)*.6+(s2-.5)*.09)); float e1=mix(420.,24.,ro), h1=dot(T1,H), h2=dot(T2,H);
  float a=pow(max(1.-h1*h1,0.),e1*.5)*sqrt(e1)*.05, b=pow(max(1.-h2*h2,0.),e1*.11)*sqrt(e1)*.028*(.35+1.3*s1), nl=dot(Ng,L), tl=dot(Bt,L);
  vec3 tint=pow(max(base,1e-3),vec3(.62)), c=base*(E*(.25+.75*sqrt(max(1.-tl*tl,0.)))*clamp((nl+.35)/1.35,0.,1.)*.36+mmIrr(Ng)*ao*.8);
  float w=smoothstep(-.1,.35,nl); c+=E*w*(a+tint*b*2.2); c+=K*tint*tint*pow(max(dot(-V,L),0.),5.)*(1.-abs(dot(Ng,V)))*.55;
  /* the room in the strands: what a thin rod mirrors is spread across it, so the reflection is taken with the strand's direction removed */
  vec3 n1=normalize(V-T1*dot(V,T1)), n2=normalize(V-T2*dot(V,T2)); n1=normalize(mix(n1,Ng,.55)); n2=normalize(mix(n2,Ng,.55));
  float fr=.045+.5*pow(1.-max(dot(Ng,V),0.),5.); return c+(mmEnv(reflect(-V,n1),clamp(ro+.12,0.,1.))*fr*1.6+mmEnv(reflect(-V,n2),clamp(ro+.4,0.,1.))*tint*.17*(.4+1.2*s1))*ao; }
`,
first: `
  if(LK_MIX){ mmHh=uTexOn==1?mmHh:pt.h; mmMk=mmMixAt(vO,Ng.y,mmHh); if(mmMk<.004) discard; }
  float eyeC=0., hs1=.5, hs2=.5, lfV=0.; if(LK_SHADE){ mat3 R3=mat3(uM);
    if(LK_KF>1.5&&LK_KF<2.5){ vec3 en, Vo=normalize(V*R3), d=normalize(vNo)*side; vec3 gz=normalize(mix(vec3(.36,0.,.93),normalize((uEye-(uM*vec4(0.,.7,0.,1.)).xyz)*R3),.82)), gx=normalize(cross(vec3(0.,1.,0.),gz)); mat3 G=transpose(mat3(gx,cross(gz,gx),gz));   /* it follows the viewer, with a little sway as the shape turns */
      eyeC=mmEye(G*d,G*Vo,G*normalize(uKeyD*R3),base,rough,en); metal=0.; N=normalize(N+R3*(en*G)); }
    else if(LK_KF>2.5){ if(LK_KF<3.5){ vec2 q=vUv*uMap.xy*vec2(2.,1.); float lx=abs(fract(q.x)-.5)*2., sy=abs(fract(q.y*9.-pow(lx,1.25)*2.2)-.5), wx=fwidth(q.x)*2., wy=fwidth(q.y)*9.;   /* a midrib, side veins that rise from it, a fine net between */
        vec3 c=mmV(vO*21.); float ft=1.-smoothstep(.2,.8,length(fwidth(vO))*21.); lfV=max(max((1.-smoothstep(.02,.045+wx,lx))*min(1.,.14/(wx+.001)),(1.-smoothstep(.02,.055+wy,sy))*min(1.,.3/(wy+.001))*.8*(1.-.55*lx)),(1.-smoothstep(.0,.09,c.y-c.x))*.38*ft);
        base=mix(uBase*(.8+.4*mmF(vO*3.,3)),uBase2,lfV*uPatP.y); N=normalize(N+T0*sign(fract(q.x)-.5)*(1.-smoothstep(.0,.12,lx))*.35*min(1.,.05/(wx+.001))); } }
    else if(LK_KF<1.5){ bool al=uLob.w>.5; vec2 hq=al?vUv.yx*uMap.yx:vUv*uMap.xy, hw=al?ceil(uPatR.yx):ceil(uPatR), hf=al?vec2(56.,2.):vec2(96.,2.);   /* x across the strands, y along them */
      float wv=(mmNp(hq*vec2(5.,1.),vec2(hw.x*5.,hw.y),6.)-.5)*7.; vec2 hu=hq*hf; hu.x+=wv; vec2 hp=hw*hf;
      float k1=1.-smoothstep(.45,1.1,fwidth(hu.x)), k2=1.-smoothstep(.45,1.1,fwidth(hu.x)*2.), k3=1.-smoothstep(.45,1.1,fwidth(hu.x)*4.);
      hs1=.5+(mmNp(hu,hp,4.)-.5)*.5*k1+(mmNp(hu*2.,hp*2.,9.)-.5)*.45*k2+(mmNp(hu*4.,hp*4.,2.)-.5)*.4*k3; hs2=mmNp(vec2(hq.x*17.+wv*.5,hq.y),vec2(hw.x*17.,hw.y),2.); metal=0.;
      base*=(.42+1.*hs1)*(.7+.55*hs2); ao*=.6+.6*hs2; vec3 ac=al?B0:T0; N=normalize(N+ac*((hs2-.5)*.4+(hs1-.5)*.7)); } }`,
under: `
  float lyC=0., lyT=0.; if(LK_LAYER){ float n=mmF(vO*2.1+17.,4); lyT=max(uLay.y*(1.+uLay.w*((n-.5)*2.4+(1.-ao)*.9)),.02); lyC=uLay.x>.995?1.:smoothstep(1.-uLay.x-.1,1.-uLay.x+.06,(mmF(vO*1.6+31.,5)-.5)*1.5+.5+(1.-ao)*.15); lyC*=bare;
    float br=uLay.z*min(lyT,1.5)*.8; rough=mix(rough,min(sqrt(rough*rough+br*br),1.),lyC); }`,
lobe: `
  vec3 eR=mmEnvP(vP,Rr,rough); if(LK_LOBE){ float r2=clamp(uLob.y,.02,1.), a2=max(r2*r2,.0015); eR=mix(eR,mmEnvP(vP,Rr,r2),uLob.x); spec=mix(spec,Fh*mmD(a2,nh)*mmVis(a2,nv,nl),uLob.x); }
  if(LK_EDGE){ Fe*=mix(vec3(1.),uEdge.rgb,pow(1.-nv,2.5)); spec*=mix(vec3(1.),uEdge.rgb,pow(1.-vh,2.5)); }`,
hair: `
  if(LK_SHADE&&LK_KF<1.5) col=mix(col,mmHair(base,uLob.w>.5?T0:B0,normalize(mix(Ng,Nb,.6)),V,L,E,uKeyC*mix(sh,1.,.4),hs1,hs2,ao,rough,vP),bare);
  /* a thin leaf: light on the far side comes through in the light-through colour, darker along the veins. Unlit: the colour as it is, no light sums */
  if(LK_SHADE&&LK_KF>2.5){ if(LK_KF<3.5){ vec3 tt=uSss.rgb*(.55+.45*clamp(base*2.2,0.,1.))*(1.-.6*lfV); col+=tt*(uKeyC*max(dot(-Nb,L)*.85+.15,0.)*.3183099+mmIrr(-Nb)*.55)*bare; } else if(LK_KF<4.5) col=mix(col,base,bare); }`,
over: `
  if(LK_LAYER&&lyC>0.){ vec3 Nl=normalize(mix(N,Ng,clamp(.35+lyT,0.,.92))); float lr=clamp(uLay.z,.02,1.), la=max(lr*lr,.0015), lv=max(dot(Nl,V),1e-4), ll=max(dot(Nl,L),0.), lh=max(dot(Nl,H),0.);
    float cv=sqrt(1.-(1.-lv*lv)*.444), F1=.04+.96*pow(1.-lv,5.)*(1.-.6*lr), Fk=.04+.96*pow(1.-vh,5.), pa=lyT*(.55/cv+.55), mk=1.-exp(-uLayC.a*lyT*3.);
    vec3 Tl=pow(max(uLayC.rgb,vec3(1e-3)),vec3(pa)), mc=mix(vec3(.85),uLayC.rgb,.75)*(uKeyC*sh*(ll*.75+.25*max(dot(Ng,L)*.5+.5,0.))*.3183099+mmIrr(Nl)*mix(ao,1.,.6));
    vec3 cl=mix(col*Tl*(1.-F1)*.96,mc*(1.-F1),mk)+uKeyC*ll*sh*Fk*mmD(la,lh)*mmVis(la,lv,ll)*uKeySpec+mmEnvP(vP,reflect(-V,Nl),lr)*F1; col=mix(col,cl,lyC); lum*=mix(vec3(1.),Tl*(1.-mk),lyC); }`,
out: ` if(LK_MIX) o.a=mmMk;`
};
const MM_PLUS_GLSL = {
flags: [['LK_DIS', 'uPa.x'], ['LK_HEAT', 'uPa.y'], ['LK_RIM', 'uPa.z'], ['LK_FINE', 'uPa.w'], ['LK_RETRO', 'uPb.a'], ['LK_BACKC', 'uPc.a'], ['LK_HEX', 'uTn.w'], ['LK_DECAL', 'uDe.x']],
decl: `uniform vec4 uPa,uPaC,uPb,uPc,uTn,uDe,uDeC; uniform sampler2D uScene;
#define LK_DIS (uPa.x>0.)
#define LK_HEAT (uPa.y>0.)
#define LK_RIM (uPa.z>0.)
#define LK_FINE (uPa.w>0.)
#define LK_RETRO (uPb.a>0.)
#define LK_BACKC (uPc.a>0.)
#define LK_HEX (uTn.w>0.)
#define LK_DECAL (uDe.x>0.)
#define LK_KF (uLob.z)
`,
move: `
layout(location=4) in vec3 aO; uniform vec4 uMv;
vec3 mmDef(vec3 p,vec3 n){ float k=uMv.x, a=uMv.y, t=uMv.z;
  if(k<1.5){ float g=.55+.45*sin(t*.7+sin(t*.31)*2.), y=p.y*p.y*.25; return p+vec3(a*(g*.9+.18*sin(t*3.1+p.y*2.)),0.,a*.35*sin(t*1.3+1.))*y+n*a*.05*sin(t*7.+p.x*5.+p.y*6.)*g*y; }
  if(k<2.5){ float d=length(p-vec3(.3,2.,.4)); return p+n*a*.16*sin(d*11.-t*4.)*exp(-d*.35); }
  if(k<3.5){ float s=.5+.5*sin(t*1.6); s=s*s*(3.-2.*s); return p+n*a*.28*(s-.35)*smoothstep(0.,.5,p.y); }
  if(k<4.5){ float s=sin(t*5.)*a*.3, l=sin(t*5.-1.1)*a*.22; float y=p.y*(1.+s); return vec3(p.x/sqrt(1.+s)+l*y*y*.35,y,p.z/sqrt(1.+s)); }
  if(k<5.5) return p+n*a*.3*(sin(p.x*3.4-t*3.4+p.y*.8)*.7+sin(p.z*4.1-t*2.7+p.x*1.9)*.3);
  float w=sin(t*1.1)*a*1.5*p.y, c=cos(w), s=sin(w); return vec3(c*p.x+s*p.z,p.y,c*p.z-s*p.x); }
/* the moved point, and the way the moved surface faces: from two neighbours a little way along it */
void mmMove(inout vec3 p,inout vec3 n,vec3 t){ const float e=.012; vec3 T=normalize(t-n*dot(t,n)+vec3(1e-6)), B=cross(n,T), q=mmDef(p,n), a=mmDef(p+T*e,n)-q, b=mmDef(p+B*e,n)-q, m=cross(a,b); float l=dot(m,m); p=q; if(l>1e-14) n=m/sqrt(l); }
`,
gobo: `
uniform vec4 uGo; float mmGh(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float mmGo(vec3 P){ if(uGo.x<.5) return 1.; vec3 r=normalize(cross(vec3(0.,1.,.001),uKeyD)), u=cross(uKeyD,r); vec2 q=vec2(dot(P,r),dot(P,u)-.8)/uGo.y; float s=.02+uGo.z*.22, k=uGo.x, o;
  if(k<1.5){ vec2 a=abs(q); o=(1.-smoothstep(1.2-s,1.2+s,a.x))*(1.-smoothstep(1.5-s,1.5+s,a.y))*smoothstep(.05-s*.4,.05+s,abs(a.x-.0))*smoothstep(.05-s*.4,.05+s,abs(a.y-.5)); }
  else if(k<2.5) o=smoothstep(.5-s*2.4,.5+s*2.4,abs(fract(q.y*3.4)-.5)*2.)*(1.-smoothstep(.0,.05+s,.04-abs(abs(q.x)-.8)));
  else if(k<3.5){ o=1.; for(int l=0;l<3;l++){ float z=1.6+float(l)*.9; vec2 c=q*z+float(l)*7.3+vec2(sin(uGo.w*.9+float(l)),cos(uGo.w*.7+float(l)*2.))*.07, id=floor(c);
      for(int i=0;i<9;i++){ vec2 g=id+vec2(i%3-1,i/3-1); float h=mmGh(g+float(l)*31.); if(h>.62) continue; vec2 d=c-g-vec2(mmGh(g+3.),mmGh(g+9.)); float an=h*20.+sin(uGo.w*1.7+h*30.)*.12; d=vec2(cos(an)*d.x+sin(an)*d.y,cos(an)*d.y-sin(an)*d.x);
        float w=.2*(1.-d.x*d.x*4.6); o*=1.-(1.-smoothstep(-s,s,abs(d.y)-w))*step(abs(d.x),.47)*.92; } } }
  else if(k<4.5){ vec2 a=abs(fract(vec2(q.x*2.2,q.y*.9))-.5); o=smoothstep(.13-s,.13+s,a.x)*smoothstep(.04-s*.5,.04+s*.5,a.y); }
  else { vec3 w=vec3(q*3.4,1.7); float c=0., z=1.; for(int i=0;i<3;i++){ w+=.6*sin(w.yzx*1.7+vec3(1.,2.3,4.1)*float(i)+uGo.w*vec3(.8,-.66,.57)); vec2 a=abs(sin(w.xy)); c+=pow(1.-min(a.x,a.y),mix(9.,3.,uGo.z))*z; z*=.6; } return .45+min(pow(c*.6,1.5),1.4)*1.5; }   /* light on the floor of a pool */
  return mix(.05,1.,o); }
`,
mat: `
float mmDn(vec3 p,float s){ return clamp((mmF(p*2.6*s+5.,5)-.22)/.56,0.,1.); }
/* the colour of something that glows from heat, and how strongly */
vec3 mmHeat(float k){ float t=k*10.; vec3 c=vec3(1.,clamp(.3901*log(max(t,1.))-.6318,0.,1.),t<20.?0.:clamp(.5432*log(max(t-10.,1.))-1.1963,0.,1.)); if(k>6.6) c=vec3(.75,.85,1.); return pow(c,vec3(1.,1.75,1.7))*min(pow(k/1.25,4.4)*.55,12.); }
/* decals: x how much of it is here, y how much of that is its dark part, z bare metal */
vec3 mmDecalAt(vec3 p,vec3 n){ float k=uDe.x, s=uDe.y, y=p.y-uDe.w; vec2 q=vec2(n.z<0.?-p.x:p.x,y)/(s*.6); float f=smoothstep(.12,.3,abs(n.z)), w=max(fwidth(q.y),.004)*1.2; vec3 r=vec3(0.);
  if(k<1.5){ float x=abs(abs(p.x)-.17*s); r.x=1.-smoothstep(.11*s,.11*s+w*s*.6,x); }
  else if(k<2.5){ float a=atan(p.x,p.z)*1.6, b=abs(y)/(s*.24); r.x=1.-smoothstep(1.,1.+w*2.5,b); float d=fract(a*1.9+y*2.6/s), dw=min(fwidth(a*1.9+y*2.6/s),.3); r.y=smoothstep(0.,dw,d)*(1.-smoothstep(.5,.5+dw,d)); r.y=max(r.y,smoothstep(.86,.86+w*2.,b)); }
  else if(k<3.5){ float a=atan(q.x,q.y), c=mod(a+.6283185,1.2566371)-.6283185; vec2 v=length(q)*vec2(cos(c),abs(sin(c))); float e=dot(v-vec2(1.,0.),normalize(vec2(.2245,.6910))); e=(v.x-1.)*.5878*1.0+v.y*1.18; r.x=(1.-smoothstep(-w,w,e+.13))*f; }
  else if(k<4.5){ vec2 a=vec2(abs(q.x),q.y); float h=max(a.x-.24,abs(a.y+.4)-.55), t=max(a.x*.82+a.y*.7-.72,-a.y+.02); r.x=(1.-smoothstep(-w,w,min(h,t)))*f; }
  else if(k<5.5){ for(int i=0;i<9;i++){ float fi=float(i); vec2 c=vec2(mmH(vec3(fi,3.,1.)),mmH(vec3(fi,7.,2.)))*2.-1.; float sd=.6+.7*mmH(vec3(fi,1.,5.)), d=length(q-c)/(.13*sd), a=atan(q.y-c.y,q.x-c.x), e=d+(mmN(vec3(a*3.,fi,1.))-.5)*.35; float in1=1.-smoothstep(.5,.6,e), ri=1.-smoothstep(.95,1.2,e); r.x=max(r.x,ri*f); r.y=max(r.y,in1*f); r.z=max(r.z,ri*(1.-in1)*f); } }
  else { float d=length(q), a=atan(q.y,q.x), e=d-.5-.32*pow(mmN(vec3(cos(a)*2.6,sin(a)*2.6,4.)),2.)*2.-.1*mmN(vec3(cos(a)*9.,sin(a)*9.,1.)); float dr=0.; for(int i=0;i<5;i++){ float x=(float(i)-2.)*.23+.05, l=.55+.9*mmH(vec3(float(i),2.,8.)); dr=max(dr,(1.-smoothstep(.035,.035+w,abs(q.x-x)))*step(q.y,0.)*(1.-smoothstep(l,l+w,-q.y))); }
    vec2 g=floor(q*5.), o=fract(q*5.)-.5; float dt=(1.-smoothstep(.16,.16+w*5.,length(o)))*step(.86,mmH(vec3(g,3.)))*step(d,1.5); r.x=max(max(1.-smoothstep(-w,w,e),dr),dt)*f; }
  if(uDe.z>0.) r.x*=smoothstep(uDe.z*.75-.06,uDe.z*.75+.06,mmF(p*7.,4)*.75+mmN(p*47.)*.25); return r; }
/* a room behind a window: where the view ray meets its walls. f where on the window, d the ray going in; gives the colour, and in a how much of it is lamplight */
vec4 mmRoom(vec2 f,vec3 d,vec2 id,vec3 day){ vec3 h3=mmH3(vec3(id,4.)); float dp=1.15; vec3 t3=vec3((d.x>0.?1.-f.x:-f.x)/(abs(d.x)<1e-4?1e-4:d.x),(d.y>0.?1.-f.y:-f.y)/(abs(d.y)<1e-4?1e-4:d.y),dp/max(d.z,.02)); float t=min(t3.x,min(t3.y,t3.z)); vec3 p=vec3(f,0.)+d*t; float z=p.z/dp;
  vec3 wall=mix(vec3(.62,.55,.45),mix(vec3(.45,.55,.62),vec3(.66,.42,.34),step(.6,h3.y)),step(.35,h3.x)), c=wall; float lamp=0.;
  if(t==t3.y){ if(d.y<0.) c=vec3(.26,.17,.1)*(.8+.4*step(.5,fract(p.x*4.))); else { c=vec3(.8); lamp=1.-smoothstep(.12,.16,length((p.xz-vec2(.5,.55))*vec2(1.,.8))); } }
  else if(t==t3.z){ vec2 q=p.xy; float pic=step(abs(q.x-.35-.3*h3.z),.13)*step(abs(q.y-.62),.12); c=mix(c,mmH3(vec3(id,9.))*.7+.1,pic); c=mix(c,vec3(.16,.1,.06),step(q.y,.62)*step(abs(q.x-.85+.3*h3.x),.12)); }
  float tf=.62*dp/max(d.z,.02); vec2 q=f+d.xy*tf; if(tf<t){ float so=step(q.y,.3)*step(abs(q.x-.3-.4*h3.y),.24), pe=step(.55,h3.z)*max(step(length((q-vec2(.72-.4*h3.x,.56))*vec2(1.,1.)),.065),step(abs(q.x-.72+.4*h3.x),.085)*step(q.y,.49)); if(so+pe>.5){ c=mix(vec3(.3,.12,.1),vec3(.12,.16,.26),h3.y)*(pe>.5?.25:1.); z=.62; lamp=0.; } }
  float on=step(1.-uTn.z,mmH(vec3(id,11.))); vec3 warm=mix(vec3(1.,.74,.42),vec3(.86,.93,1.),step(.7,h3.x)); float cu=step(.72,mmH(vec3(id,13.))), bl=cu*step(.45+.4*h3.y,f.y);   /* a blind part of the way down */
  vec3 r=c*(day*(1.-.75*z)*.5+on*warm*(.55+.5*(1.-abs(z-.5))))+on*warm*lamp*5.; r=mix(r,vec3(.7,.66,.58)*(.55+.45*step(.4,fract(f.y*22.)))*(day*.5+on*warm*.35),bl); return vec4(r,on); }
`,
lay: `
/* the maps laid a second time, shifted, in patches: the eye no longer finds the tile that repeats */
void mmLayR(inout MMS S,float w,vec2 uv,vec2 gx,vec2 gy,vec3 T,vec3 B,vec3 Ng,vec3 V,vec3 L){
  if(LK_HEX){ float k=smoothstep(.44,.56,mmN(vO*1.9+7.)*.65+mmN(vO*5.3)*.35); if(k<1.) mmLay(S,w*(1.-k),uv,gx,gy,T,B,Ng,V,L); if(k>0.) mmLay(S,w*k,uv+vec2(.373,.619),gx,gy,T,B,Ng,V,L); }
  else mmLay(S,w,uv,gx,gy,T,B,Ng,V,L); }
`,
first: `
  float disE=0., rmW=0.; vec4 rmC=vec4(0.);
  if(LK_DIS){ float n=mmDn(vO,uPaC.a), c=uPa.x*1.08-.04; if(n<c) discard; disE=1.-smoothstep(0.,.07,n-c); base*=1.-.9*smoothstep(0.,1.,1.-smoothstep(.0,.2,n-c)); }
  if(LK_BACKC&&side<0.){ base=uPc.rgb; }
  if(LK_FINE){ float px=max(length(dFdx(vO)),length(dFdy(vO))), k=uPa.w*(1.-smoothstep(.003,.014,px)); if(k>0.){ float n=mmN(vO*64.)*.5+mmN(vO*141.)*.3+mmN(vO*310.)*.2; N=normalize(mix(N,mmBump(N,n*.004*k),gz)); base*=1.+(n-.5)*.5*k; rough=clamp(rough*(1.+(n-.5)*.7*k),.02,1.); } }
  if(LK_DECAL){ vec3 d=mmDecalAt(vO,vNo); base=mix(base,mix(uDeC.rgb,vec3(.02),d.y),d.x); base=mix(base,vec3(.6),d.z); metal=mix(metal,d.z,d.x); rough=mix(rough,.42,d.x*.8); pt.n*=1.-d.x; }
  if(LK_SHADE&&LK_KF>6.5){ vec2 q=uvm*2., f=fract(q), id=mod(floor(q),max(ceil(uPatR),vec2(1.))*2.), g=abs(f-.5); vec2 fw=fwidth(q); float w=max(fw.x,fw.y); rmW=(1.-smoothstep(.41,.41+w,g.x))*(1.-smoothstep(.39,.39+w,g.y))*smoothstep(.008,.008+w,g.x)*step(abs(vNo.y),.72);   /* not on a roof */
    vec3 d=vec3(-dot(V,T0),-dot(V,B0),max(dot(V,Ng),.04)); rmC=mmRoom(clamp((f-.09)/.82,0.,1.),d,id,mmIrr(Ng)); base=mix(base*(.85+.3*mmN(vO*31.)),vec3(.015),rmW); rough=mix(rough,.04,rmW); metal*=1.-rmW; }`,
kinds: `
  if(LK_SHADE&&LK_KF>4.5){
    if(LK_KF<5.5){ float n=max(uTn.x,1.5), l=clamp(dot(Nb,L)*.5+.5,0.,1.), s=l*n, w=max(fwidth(s),.02), q=clamp((floor(s)+smoothstep(1.-w,1.,fract(s)))/(n-1.),0.,1.);   /* cartoon: light in steps, shade leaning to blue, a hard shine, an inked edge */
      vec3 am=mix(mmIrr(vec3(0.,1.,0.)),mmIrr(vec3(0.,-1.,0.)),.4), c=base*mix(vec3(.62,.66,.92),vec3(1.),q)*(am*(.5+.5*q)+uKeyC*.3183099*q);
      float sp=pow(nh,mix(260.,9.,rough)); c+=(uKeyC*.12+am*.35)*smoothstep(.5,.5+max(fwidth(sp),.02),sp)*sh*(1.-.7*rough);
      float ri=1.-nv; c+=base*am*.8*smoothstep(.7,.72,ri*(.55+.45*dot(Ng,L))); c*=mix(vec3(.6,.62,.78),vec3(1.),sh); c*=smoothstep(uTn.y*.13,uTn.y*.13+.05,max(dot(Ng,V),0.)+step(uTn.y,0.)); col=mix(col,c,bare); }
    else if(LK_KF<6.5){ mat3 R3=mat3(uM); vec3 vo=-V*R3, lo=L*R3, ac=vec3(0.); float len=thick, st=len/20., tr=1., j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))), g=dot(-V,L), ph=.55+.9*pow(max(g*.5+.5,0.),6.);   /* a cloud: twenty steps through the shape, each lit by how thin it is towards the light */
      vec3 am=mmIrr(vec3(0.,1.,0.)), am2=mmIrr(vec3(0.,-1.,0.)); float sc=uPatP.x*1.9, dn=mix(4.,30.,uPatP.y);
      for(int i=0;i<20;i++){ float t=(float(i)+j)*st; vec3 p=vO+vo*t, q=p*sc+vec3(0.,-uPatP.w*.07,uPatP.w*.05); float ed=min(min(t,len-t)*1.05,.5)-.44, n=(mmF(q,5)-.5)*1.55+.5+ed, d=max(n-.40,0.)*dn; if(d>.01){ float n2=(mmF(q+lo*.34,3)-.5)*1.55+.5+ed+dot(normalize(p-vec3(0.,1.,0.)+1e-4),lo)*-.10, li=clamp(.52+(n-n2)*2.6,0.,1.), hp=clamp(p.y*.5,0.,1.), a1=1.-exp(-d*st*2.6); li*=li*(3.-2.*li); vec3 e=mix(uBase2,uBase,li)*(uKeyC*(.1+li)*ph*.42+mix(am2,am,hp)*(.62+.75*li))+uEmit.rgb*pt.e; ac+=e*a1*tr; tr*=1.-a1; if(tr<.02) break; } }
      vec3 bk=uDeC.a>.5?texture(uScene,gl_FragCoord.xy/uRes).rgb:mmEnvP(vP,-V,0.); col=ac+bk*tr; }
    else { float k=rmW*(1.-Fv.r); col+=rmC.rgb*k; } }`,
glow: `
  if(LK_HEAT||LK_RIM||LK_DIS||LK_RETRO||(LK_SHADE&&LK_KF>6.5)){ vec3 l2=vec3(0.);
    if(LK_HEAT) l2+=mmHeat(uPa.y*(.76+.36*mmF(vO*1.9+3.,4)-.08*pt.m-.05*(1.-nv)))*bare;
    if(LK_RIM) l2+=uPb.rgb*uPa.z*pow(1.-max(dot(Nb,V),0.),2.6)*2.2;
    if(LK_DIS) l2+=uPaC.rgb*disE*disE*7.;
    if(LK_RETRO){ vec2 q=vUv*uMap.xy*90.; q.x+=.5*mod(floor(q.y),2.); float c=1.-smoothstep(.3,.5,length(fract(q)-.5)), kf=1.-smoothstep(.3,.9,fwidth(q.x)); col+=base*(mmEnv(V,.3)*1.4+uKeyC*pow(max(dot(V,L),0.),10.)*.8+.55*mmIrr(V))*uPb.a*mix(.75,.55+.6*c,kf)*max(nv,.15); }
    if(LK_SHADE&&LK_KF>6.5) lum+=rmC.rgb*rmC.a*rmW*.35;
    lum+=l2; col+=l2; }`
};
const MM_PHYS_GLSL = {
light: `
uniform vec4 uAr0,uAr1,uAr2,uAr3;
vec3 mmArE(vec3 a,vec3 b){ float x=dot(a,b), y=abs(x), v=(.8543985+(.4965155+.0145206*y)*y)/(3.4175940+(4.1616724+y)*y); return cross(a,b)*(x>0.?v:.5*inversesqrt(max(1.-x*x,1e-7))-v); }
/* how much of what a point sees is the lit rectangle, weighted by the way it faces: the exact sum over the four edges */
float mmArD(vec3 P,vec3 N){ vec3 c=uAr0.xyz-P, r=uAr1.xyz, u=uAr2.xyz, a=normalize(c-r-u), b=normalize(c+r-u), d=normalize(c+r+u), e=normalize(c-r+u), F=mmArE(a,b)+mmArE(b,d)+mmArE(d,e)+mmArE(e,a);
  if(dot(F,c)<0.) F=-F; float l=length(F), z=dot(F,N); return max((l*l+z)/(l+1.),0.); }
float mmArG(float q,float w){ return .5*(tanh(min((1.-q)*w,9.))+tanh(min((1.+q)*w,9.))); }
/* its mirror image: where the reflected ray meets the rectangle's plane, with edges as soft as the surface is rough */
float mmArS(vec3 P,vec3 R,float rough){ vec3 c=uAr0.xyz-P, n=normalize(cross(uAr1.xyz,uAr2.xyz)); float d=dot(R,n), t=dot(c,n)/(abs(d)<1e-4?1e-4:d); if(t<=0.) return 0.; vec3 q=R*t-c; float a=max(rough*rough*1.25,.004)*t; vec2 h=vec2(length(uAr1.xyz),length(uAr2.xyz));
  return mmArG(abs(dot(q,uAr1.xyz))/(h.x*h.x),h.x/a)*mmArG(abs(dot(q,uAr2.xyz))/(h.y*h.y),h.y/a); }
/* a ball in the way of it, for the floor */
float mmArO(vec3 P,vec3 c,float r){ vec3 d=uAr0.xyz-P, o=c-P; float L=length(d); d/=L; float t=clamp(dot(o,d),0.,L), m=length(o-d*t), s=max(length(uAr1.xyz),length(uAr2.xyz))/L*t+.03; return smoothstep(r*.86-s,r*.86+s,m); }
`,
shape: `
  if(uAr0.a>.5&&!(LK_SHADE&&LK_KF>3.5)){ vec3 l3=uAr3.rgb; vec3 c3=dif*l3*(mmArD(vP,Nb)*mix(1.,.6,uSss.a*.5)*ao+(uSss.a>0.?uSss.rgb*mmArD(vP,-Nb)*uSss.a*exp(-thick*2.):vec3(0.)))*(1.-trans); c3+=l3*mmArS(vP,Rr,rough)*Fe*so; if(uCoat.x>0.) c3=c3*(1.-.05*uCoat.x)+l3*mmArS(vP,reflect(-V,N),uCoat.y)*(.04+.96*pow(1.-nv,5.))*uCoat.x; col+=c3*bare; }`,
floor: `
  if(uAr0.a>.5){ float k3=mmArO(vP,uObj.xyz,uObj.w*.8); col+=G.c*uAr3.rgb*mmArD(vP,N)*k3+uAr3.rgb*mmArS(vP,R,max(rr,.12))*fr*mix(.3,1.,G.g)*k3; }`,
strandVs: `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec2 aUv; layout(location=3) in vec4 aT;
uniform mat4 uVP,uM; uniform vec3 uEye; uniform vec4 uSt,uSt2; out vec3 vP,vN,vB; out vec2 vUv; out vec4 vR; out float vH; out float vS;
vec3 sAt(float t,vec3 T,vec3 B,vec3 n){ float l=uSt.x*(.55+.6*aT.y), g=uSt.z; vec3 dn=vec3(0.,-1.,0.); dn-=n*min(dot(dn,n),0.)*1.04; float a=aT.z*6.2831853; dn+=(T*cos(a)+B*sin(a))*.3;
  float c=uSt.y*.055, w=a*3.+t*(4.+uSt.y*13.); vec3 p=aP+n*l*t*(1.-.5*g*t)+dn*l*g*t*t*.72+(T*cos(a*5.)+B*sin(a*5.))*l*.13*t+(T*cos(w)+B*sin(w))*c*min(t*2.,1.);
  p+=vec3(1.,0.,.3)*uSt2.y*l*t*t*(.6+.4*sin(uSt2.x*2.3+aP.x*3.+aP.y*2.+aT.x*1.5)+.15*sin(uSt2.x*7.+aT.w*9.)); p.y=max(p.y,.006); return p; }
void main(){ int i=gl_VertexID/2; float s=float(gl_VertexID%2)*2.-1., t=float(i)/7.; vec3 n=normalize(aN), T=normalize(abs(n.y)<.9?cross(vec3(0.,1.,0.),n):cross(vec3(1.,0.,0.),n)), B=cross(n,T);
  vec3 p=sAt(t,T,B,n), q=sAt(t+.03,T,B,n)-sAt(max(t-.03,0.),T,B,n); mat3 m=mat3(uM); vec4 w=uM*vec4(p,1.); vB=normalize(m*q+1e-7); vec3 V=normalize(uEye-w.xyz), sd=normalize(cross(vB,V)+1e-6);
  w.xyz+=sd*s*uSt.w*(1.-.88*t*t)*(.7+.6*aT.w); vP=w.xyz; vN=normalize(m*n); vUv=aUv; vR=aT; vH=t; vS=s; gl_Position=uVP*w; }`,
strandFs: `
in vec3 vP,vN,vB; in vec2 vUv; in vec4 vR; in float vH,vS; out vec4 o; uniform vec3 uEye,uBase,uBase2,uTint; uniform vec4 uMap,uSurf,uSt2; uniform sampler2D uTAlb;
`,
strandMain: `
void main(){ vec3 V=normalize(uEye-vP), L=uKeyD, B=normalize(vB); vec3 c=uSt2.w>.5?textureLod(uTAlb,vUv*uMap.xy,2.).rgb*uTint:mix(uBase,uBase2,vR.x*.6); c*=(.62+.7*vR.w)*mix(.8,1.15,vH);
  vec3 N=normalize(mix(vN,normalize(cross(B,cross(V,B))),.45)); float ao=mix(.22,1.,smoothstep(0.,.85,vH)), sh=mix(mmShadow(vP,vN*.0),1.,.12), ro=clamp(uSurf.y,.18,.8);
  float tl=dot(B,L); vec3 dd=c*(uKeyC*sh*mix(.35,1.,vH)*(.3+.7*sqrt(max(1.-tl*tl,0.)))*clamp((dot(vN,L)+.5)/1.5,0.,1.)*.42+mmIrr(N)*ao*1.05);
  o=vec4(mix(dd,mmHair(c,B,N,V,L,uKeyC*sh*mix(.35,1.,vH),uKeyC*mix(sh,1.,.3),vR.x,vR.w,ao*ao,ro,vP),.24)+(uAr0.a>.5?c*uAr3.rgb*mmArD(vP,N)*ao:vec3(0.)),1.); }`
};
const MM_LOOK_GLSL = {
flags: ['LK_WEAR', 'LK_SMUDGE', 'LK_VARY', 'LK_HJOIN', 'LK_ROUGH', 'LK_SKIN', 'LK_FILM', 'LK_GLINT', 'LK_HOLE', 'LK_FLOW', 'LK_JIT', 'LK_STEP'],
decl: `uniform vec4 uLkA,uLkB,uLkC,uLkD;
#define LK_WEAR (uLkA.x>0.)
#define LK_SMUDGE (uLkA.y>0.)
#define LK_VARY (uLkA.z>0.)
#define LK_HJOIN (uLkA.w>0.)
#define LK_ROUGH (uLkB.x>0.)
#define LK_SKIN (uLkB.y>0.)
#define LK_FILM (uLkB.z>0.)
#define LK_GLINT (uLkB.w>0.)
#define LK_HOLE (uLkC.x>0.)
#define LK_FLOW (uLkC.y>0.)
#define LK_JIT (uLkC.z>0.)
#define LK_STEP (uLkC.w>0.)
`,
mat: `
/* how far this point is from the shape's nearest edge, in metres (9: it has none) */
float mmEdge(vec3 p,vec2 uv){ vec3 d;
  if(uLkD.x<.5) return 9.;
  if(uLkD.x<1.5) d=.8-abs(p-vec3(0.,.8,0.));
  else if(uLkD.x<2.5) d=vec3((1.1475-.85*p.y-1.35*abs(p.x))*.62684,p.y,(1.1475-.85*p.y-1.35*abs(p.z))*.62684);
  else if(uLkD.x>3.5) return max(.74-length(p.xz),min(p.y,1.6-p.y));
  else { vec2 e=min(uv,1.-uv)*2.; return min(e.x,e.y); }
  return max(min(d.x,d.y),min(max(d.x,d.y),d.z)); }
/* worn edges and high spots, dirt in the low ones. h: height here, 0..1 */
void mmWear(vec3 p,vec2 uv,float h,float occ,float up,inout vec3 base,inout float rough,inout float metal){
  float n1=mmN(p*8.), n=n1*.62+mmN(p*17.+3.)*.38, n2=mmN(p*2.3+5.)*.7+n1*.3, f=mmN(p*47.), e=mmEdge(p,uv), k=uLkA.x;
  float w=1.-smoothstep(.0,.05,e+(n-.42)*.2); w=max(w,smoothstep(.655,.69,n*.72+f*.12+n2*.16+(h-.5)*.12)); w=clamp(w*(.55+.7*f),0.,1.)*min(k*1.7,1.);
  float g=smoothstep(.42,.72,n2*.75+(1.-h)*.2+(1.-occ)*.5+.12*(1.-clamp(p.y,0.,1.5)/1.5)-.12*up)*k*(1.-w);
  if(uLkD.y>.5){ base=mix(base,vec3(.46,.45,.43)*(.75+.5*f),w); metal=mix(metal,1.,w); rough=mix(rough,.36,w); }
  else { base=mix(base,min(base*1.22+.02,vec3(1.)),w); rough=mix(rough,rough*.6,w); }
  base=mix(base,base*vec3(.5,.44,.37),g*.85); rough=mix(rough,max(rough,.72),g*.7); metal*=1.-.45*g; }
/* fingerprints, smears, hair scratches and dust on a smooth surface: x how much rougher, y scratches, z dust */
vec3 mmSmudge(vec3 p,vec3 an,float up){
  vec2 q=an.x>an.y&&an.x>an.z?p.zy:an.y>an.z?p.xz:p.xy; vec2 c=q/.36, id=floor(c), f=(fract(c)-.5)*.36; vec3 r=mmH3(vec3(id,an.x>an.y&&an.x>an.z?1.:an.y>an.z?2.:3.)); float s=0.;
  if(r.x<.3){ float a=(r.y-.5)*2.4, co=cos(a), si=sin(a); vec2 u=mat2(co,si,-si,co)*(f-(r.yz-.5)*.12); float m=1.-smoothstep(.7,1.,length(u/vec2(.052,.074)));
    if(m>0.){ vec2 v=u+vec2(0.,.022); v.x+=.006*sin(v.y*55.+r.z*9.); float d=length(v*vec2(1.,.78))*150., w=fwidth(d); float ri=mix(.5,smoothstep(.25,.75,abs(fract(d)-.5)*2.),1.-smoothstep(.3,.7,w));
      s=m*(.3+.7*ri)*(.45+.55*smoothstep(.25,.6,mmN(p*38.))); } }
  float lo=mmN(p*vec3(3.1,1.9,3.1)+11.), sm=smoothstep(.45,.85,lo*.7+mmN(p*7.3)*.3), sc=0.;
  for(int i=0;i<2;i++){ float a=.5+float(i)*1.9; vec2 u=vec2(q.x*cos(a)-q.y*sin(a),q.x*sin(a)+q.y*cos(a)); u.y+=.03*sin(u.x*2.+a); float L=u.y*95., w=fwidth(L);
    float hh=mmH(vec3(floor(L),floor(u.x*1.3+mmH(vec3(floor(L),3.,1.))),float(i)*7.)); if(hh>.965&&w<1.) sc+=smoothstep(0.,.25,.5-abs(fract(u.x*1.3+mmH(vec3(floor(L),3.,1.)))-.5))*(1.-smoothstep(.1,.35,abs(fract(L)-.5)))*(1.-smoothstep(.3,1.,w)); }
  float du=up>.25?smoothstep(.25,1.,up)*smoothstep(.25,.75,lo)*(.5+.5*mmN(p*160.)):0.;
  return vec3(s*.2+sm*.07,sc,du); }
/* a thin film the way eyes see one: thick films lose their colour, and the colours change how much is reflected instead of being laid on top */
vec3 mmFilmC(vec3 F,vec3 f0,float c,float nm){ float ct=sqrt(1.-(1.-c*c)/1.7689); vec3 ph=16.7133*nm*ct/vec3(650.,532.,450.), v=exp(-ph*ph*.0036), f=.5-.5*v*cos(ph);
  float g=mix(5.5,1.45,smoothstep(.06,.4,max(f0.r,max(f0.g,f0.b)))); return min(F*(.12+g*f),vec3(1.)); }
/* light on a very rough surface: flatter, and not darker at the rim (Fujii's form of Oren and Nayar) */
float mmRough(float r,float nl,float nv,float lv){ float s=lv-nl*nv, t=s>0.?max(max(nl,nv),1e-3):1., k=r*r*.95, A=1./(1.+.2877*k); return max(A*(1.+k*s/t),0.); }
/* one size of glitter: a cell of space holds one flake with its own tilt */
float mmGl(vec3 p,float s,vec3 N,vec3 H){ vec3 c=p/s, r=mmH3(floor(c)), q=fract(c)-.5-(r.zxy-.5)*.4; if(r.y>.5) return 0.; vec3 n=normalize(N+(r-.5)*vec3(1.5,1.5,1.5));
  float b=max(dot(n,H),0.); b*=b; b*=b; b*=b; b*=b; b*=b; b*=b; return b*b*(1.-smoothstep(.25,.6,length(q))); }
/* glitter fixed to the surface. The cells stay about two pixels wide whatever the distance: two sizes are blended, so none pops */
float mmGlint(vec3 p,vec3 N,vec3 H){ float px=max(length(dFdx(p)),length(dFdy(p)))*1.7, l=max(log2(px),log2(uLkD.z)), a=floor(l), f=l-a;
  return mix(mmGl(p,exp2(a),N,H),mmGl(p,exp2(a+1.),N,H),f); }
/* glow that moves: heat drifting through lava, embers breathing, lightning in slow pulses (under one a second, never a flicker) */
float mmFlow(vec3 p,float t){ float k=uLkC.y;
  ${MM_EXTRA_GLSL.flow}  if(k<1.5) return .3+1.45*smoothstep(.3,.72,mmF(p*2.1+vec3(.06*t,-.11*t,.05*t),3));
  if(k<2.5) return .25+1.5*smoothstep(.28,.75,mmF(p*3.4+vec3(0.,-.32*t,.12*t),3));
  float a=fract(t*.31), b=fract(t*.47+.4); return .4+1.3*exp(-a*3.5)*smoothstep(0.,.06,a)+.8*exp(-b*4.)*smoothstep(0.,.06,b); }
`,
floor: `
uniform sampler2D uShD,uAoT,uMir,uCau,uG0,uG1; uniform vec4 uShK,uCauP,uCauC,uMirP; uniform vec2 uAoR; uniform float uAoE;
struct GND{ vec3 c; float h; float r; float g; float s; };   /* colour, height (m), roughness, how much it mirrors, sparkle */
float gFd(vec2 p,float cells){ return 1.-smoothstep(.25,.8,max(length(dFdx(p)),length(dFdy(p)))*cells); }
float gH(vec2 p){ vec3 q=fract(p.xyx*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float gN(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(gH(i),gH(i+vec2(1.,0.)),f.x),mix(gH(i+vec2(0.,1.)),gH(i+1.),f.x),f.y); }
float gF(vec2 p,int n){ float a=.5,s=0.,w=0.; for(int i=0;i<4;i++){ if(i>=n) break; s+=a*gN(p); w+=a; p=mat2(1.62,1.18,-1.18,1.62)*p+vec2(1.7,9.2); a*=.5; } return s/w; }
/* flat cells: distance to the nearest centre and the next, and a number for the cell */
vec3 gV(vec2 p){ vec2 i=floor(p), f=fract(p); float d1=8., d2=8., id=0.; for(int a=-1;a<=1;a++) for(int b=-1;b<=1;b++){ vec2 g=vec2(float(a),float(b)); float h=gH(i+g); vec2 o=g+vec2(h,fract(h*57.3))*.86+.07-f; float d=dot(o,o); if(d<d1){ d2=d1; d1=d; id=fract(h*91.7); } else if(d<d2) d2=d; } return vec3(sqrt(d1),sqrt(d2),id); }
/* boards: x colour, y gap, z grain */
vec3 gBoards(vec2 p,float w,float l){ float x=p.x/w, i=floor(x), o=mmH(vec3(i,1.,2.))*l, y=(p.y+o)/l, j=floor(y); vec2 f=vec2(fract(x)*w,fract(y)*l); float e=min(min(f.x,w-f.x),min(f.y,l-f.y)), fw=max(length(dFdx(p)),length(dFdy(p)));
  float g=1.-smoothstep(.002,.005+fw*1.2,e); float gr=gF(vec2(p.x*26.+3.*gN(p*vec2(3.,.8)),p.y*1.7+i*3.1+j*7.),3); return vec3(mmH(vec3(i,j,5.)),g*min(.004/max(fw,.004)+.25,1.),gr); }
GND ground(vec2 p){ GND G; G.c=uFloorC; G.h=0.; G.r=.6; G.g=0.; G.s=0.; float a;
  if(uKind==0){ G.r=.24; G.g=.36; return G; }                                                       /* a smooth studio sweep */
  float big=gF(p*.35,2);
  if(uKind==1){ vec2 q=p/.9, f=abs(fract(q)-.5)*.9; float e=.45-max(f.x,f.y), j=1.-smoothstep(.006,.02,e); a=gF(p*7.,4); G.c*=(.82+.3*a+.12*(mmH(vec3(floor(q),1.))-.5))*(1.-.5*j); G.h=.002*gN(p*60.)*gFd(p,60.)-.006*j; G.r=.7; return G; }   /* paving */
  if(uKind==2||uKind==4||uKind==10){ /* tarmac; damp, then wet, then raining an hour ago */
    float w=uKind==2?.25:uKind==4?.62:.6; a=gN(p*95.)*.6+gN(p*47.)*.4; float k=gFd(p,95.), pu=smoothstep(.56-.3*w,.66-.3*w,gF(p*.62+2.,4)+.05*(a-.5)); float dk=uKind==2?.9:.75;
    G.c*=mix(1.,.55+.9*a,k)*(.8+.4*big)*mix(1.,.5,pu)*dk; G.h=.004*a*k*(1.-pu); G.r=mix(uKind==2?.6:.36,.13,pu); G.g=mix(uKind==2?.05:.42,1.,pu);
    if(uKind==10){ float ln=(1.-smoothstep(.07,.085,abs(p.x+2.1)))*(1.-.5*gN(p*21.)); G.c=mix(G.c,vec3(.3,.29,.26),ln*(1.-.6*pu)); } return G; }
  if(uKind==3||uKind==16){ /* deck boards; a polished gallery floor */
    vec3 b=uKind==3?gBoards(p,.14,3.2):gBoards(p.yx,.11,1.5); G.c*=(.72+.5*b.x)*(.78+.42*b.z)*(1.-.85*b.y); G.h=.0009*b.z*gFd(p,60.)-.004*b.y; G.r=uKind==3?.5:.16; G.g=uKind==3?.12:.75; if(uKind==16) G.h*=.25; return G; }
  if(uKind==5||uKind==9){ /* short grass; leaves and moss under trees */
    float k=gFd(p,70.); if(uKind==5){ vec2 q=p+.03*vec2(gN(p*9.),gN(p*9.+7.)); float s=gN(q*vec2(85.,22.)), t=gN(q*vec2(24.,80.)+7.); a=mix(.5,max(s,t),k); G.c=mix(uFloorC*vec3(.4,.8,.3),uFloorC*vec3(1.05,1.5,.6),a)*(.45+.55*gF(p*1.4,4)+.6*mix(.5,gF(p*11.,3),gFd(p,20.))); G.h=.02*a*k; }
    else { vec3 v=gV(p*21.+.35*vec2(gN(p*31.),gN(p*31.+9.))); float ed=smoothstep(.0,.14,v.y-v.x), mo=smoothstep(.5,.62,gF(p*1.1+4.,4)); vec3 lf=mix(vec3(.2,.095,.03),vec3(.34,.21,.06),v.z)*(.55+.6*fract(v.z*7.)); G.c=mix(mix(vec3(.05,.035,.02),lf,mix(.8,ed,k)),vec3(.075,.13,.022)*(.6+.8*gN(p*55.)),mo); G.h=(.014*(1.-v.x)*(1.-mo)+.01*gN(p*55.)*mo)*k; }
    G.r=.85; return G; }
  if(uKind==6){ vec3 v=gV(p*6.); float gp=smoothstep(.03,.2,v.y-v.x), k=gFd(p,19.); vec3 u=gp<.999&&k>0.?gV(p*17.+3.):vec3(.4,.6,.5); vec3 c1=mix(vec3(.2,.2,.21),vec3(.34,.3,.26),fract(v.z*5.))*(.55+.7*v.z), c2=mix(vec3(.16,.15,.14),vec3(.28,.26,.23),u.z);
    G.c=mix(c2*mix(1.,.5+.8*smoothstep(.0,.25,u.y-u.x),k),c1*(.8+.4*gN(p*40.)),gp)*.95; G.h=.035*gp*(1.-v.x*v.x)+.008*(1.-u.x)*k; G.r=.6; return G; }   /* pebbles */
  if(uKind==7||uKind==8||uKind==14){ /* sand with wind (or water) ripples */
    float wv=gF(p*.8,3)*5., ph=(p.x*.55+p.y+wv*.32)*(uKind==14?15.:26.), k=gFd(p,uKind==14?5.:9.), r=sin(ph+1.3*gN(p*3.)); r=.5+.5*r; r=r*r*(3.-2.*r); float am=(uKind==8?.3:1.)*smoothstep(.2,.55,gF(p*.5+8.,3));
    a=gN(p*210.); G.c*=(.86+.22*big+.14*(r-.5)*am)*mix(1.,.84+.32*a,gFd(p,210.)); G.h=(uKind==14?.02:.0085)*r*am*k+.0012*a*gFd(p,210.); G.r=.8; G.s=uKind==7?.5:.3; if(uKind==14) G.s=0.; return G; }
  if(uKind==11){ a=gF(p*1.1,4); G.c*=.93+.12*a; G.h=.05*a+.0015*gN(p*130.)*gFd(p,130.); G.r=.7; G.s=1.; return G; }   /* snow */
  if(uKind==15){ vec2 q=p/2.4, f=abs(fract(q+.5)-.5)*2.4; float e=min(f.x,f.y), j=1.-smoothstep(.006,.016,e); a=gF(p*2.2,5); float st=smoothstep(.56,.7,gF(p*.8+6.,4)); G.c*=(.7+.5*a)*(1.-.35*st)*(1.-.6*j); G.h=.0012*gN(p*50.)*gFd(p,50.)-.004*j; G.r=mix(.42,.2,st); G.g=mix(.3,.6,st); return G; }   /* concrete with stains */
  return G; }
/* the shadow: sharp where the shape touches, wider the further the light has come past it. Looks for what is in the way first, then reads that wide */
float softShadow(vec3 P){ if(uShP.x<.5) return 1.; vec4 s=uShM*vec4(P,1.); vec3 q=s.xyz*.5+.5; vec2 b=abs(q.xy-.5); if(max(b.x,b.y)>.56||q.z>1.) return 1.;
  float an=6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))), R=uShK.x; mat2 M=mat2(cos(an),sin(an),-sin(an),cos(an)); float z=0., n=0.;
  for(int i=0;i<7;i++){ float r=sqrt((float(i)+.5)*.142857), t=2.39996323*float(i); vec2 o=M*vec2(cos(t),sin(t))*r*R; float d=texture(uShD,q.xy+o).r; if(d<q.z-.002){ z+=d; n+=1.; } }
  if(n<.5) return 1.; float w=clamp((q.z-z/n)*uShK.y,uShP.y*.9,R), l=0.;
  if(n>6.5&&w<R*.5){ float c4=0.; for(int i=0;i<4;i++){ float t=1.5707963*float(i); c4+=texture(uSh,vec3(q.xy+M*vec2(cos(t),sin(t))*w,q.z-.0012)); } if(c4<=0.) return 0.; }   /* all dark round about */
  for(int i=0;i<12;i++){ float r=sqrt((float(i)+.5)*.0833333), t=2.39996323*float(i); vec2 o=M*vec2(cos(t),sin(t))*r*w; l+=texture(uSh,vec3(q.xy+o,q.z-.0012)); }
  return l*.0833333; }
void main(){ vec3 V=normalize(uEye-vP); vec2 c=vP.xz-uObj.xz; GND G; vec3 N=vec3(0.,1.,0.);
  if(LF_GC){ ivec2 at=ivec2(gl_FragCoord.xy); vec4 g0=texelFetch(uG0,at,0), g1=texelFetch(uG1,at,0); G.c=g0.rgb; G.g=g0.a; G.r=g1.z; G.s=g1.w; G.h=0.; N=vec3(g1.x,sqrt(max(1.-dot(g1.xy,g1.xy),0.)),g1.y); }   /* worked out once for this view (mm_speed.js) */
  else {
  if(LF_GROUND) G=ground(vP.xz); else { G.c=uFloorC; G.h=0.; G.r=.24; G.g=uKind==0?.36:uKind==10||uKind==4||uKind==16?.6:0.; G.s=0.; }
  vec3 dx=dFdx(vP), dy=dFdy(vP); float hx=dFdx(G.h), hy=dFdy(G.h), det=dx.x*dy.z-dx.z*dy.x;
  if(abs(det)>1e-12){ vec2 g=vec2(hx*dy.z-hy*dx.z,hy*dx.x-hx*dy.x)/det; N=normalize(vec3(-g.x,1.,-g.y)); } }
  float sh=mix(1.,LF_SOFT?softShadow(vP)*mmGo(vP):mmShadow(vP,vec3(0.,1.,0.)),uFloorP.w), nl=max(dot(N,uKeyD),0.), ao, oc;
  if(LF_AO){ vec2 q=vec2(c.x*uAoR.x-c.y*uAoR.y,c.x*uAoR.y+c.y*uAoR.x)/uAoE; float k=1.-smoothstep(.8,1.,LF_NEAR?length(q):max(abs(q.x),abs(q.y))); ao=mix(1.,texture(uAoT,q*.5+.5).r,k); oc=1.-ao; }
  else { vec3 D=uObj.xyz-vP; float d=length(D); oc=clamp(uObj.w*uObj.w/max(d*d,1e-3),0.,1.)*max(D.y/d,0.); ao=1.-uFloorP.z*oc; }
  vec3 key=uKeyC*nl*sh*.3183099;
  if(LF_CAUS){ vec2 q=(vP.xz-uCauP.xy)/uCauP.z*.5+.5; if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.) key+=uKeyC*max(uKeyD.y,0.)*.3183099*min(textureLod(uCau,q,uCauP.w).rgb,vec3(30.))*uCauC.a; }
  vec3 col=G.c*(uGlowC*oc*1.6+mmIrr(N)*ao+key);
  float nv=max(dot(N,V),.02), fr=.04+.96*pow(1.-nv,5.); vec3 R=reflect(-V,N); R.y=abs(R.y); float rr=mix(.6,G.r,G.g>0.?1.:0.);
  vec3 en=mmEnv(R,rr); float ks=mix(.3,1.,G.g)*mix(ao,1.,G.g*.5);
  if(LF_MIR&&G.g>0.){ /* the shape, drawn upside down below the floor, read wider the rougher the floor and the higher the thing it shows */
    vec2 uv=gl_FragCoord.xy*uMirP.xy+N.xz*vec2(.22,.3); vec2 h=normalize(uObj.xz-uEye.xz+1e-5); float t=max(dot(uObj.xz-vP.xz,h),0.)+.05, l=log2(1.+t*G.r*uMirP.z); vec4 m=textureLod(uMir,uv,l); float k=clamp(m.a,0.,1.);
    en=en*(1.-k)+m.rgb; ks=mix(ks,mix(.3,1.,G.g),k); fr+=.05*G.g*k; }
  col+=en*fr*ks;
  if(uKeySpec>0.&&G.g>0.){ vec3 H=normalize(uKeyD+V); float a=max(G.r*G.r,.02), nh=max(dot(N,H),0.), d=nh*nh*(a*a-1.)+1.; col+=uKeyC*nl*sh*G.g*.04*min(a*a/(3.14159*d*d),60.)*.25/max(nv,.1); }
  if(LF_GLINT&&G.s>0.) col+=uKeyC*sh*G.s*3.*mmGlint(vP,vec3(0.,1.,0.),normalize(uKeyD+V));
${MM_PHYS_GLSL.floor}
  float k=smoothstep(uFloorP.x,uFloorP.x*.3,length(c)); o=vec4(mix(mmBg(-V),col,k),1.); }`,
shellVs: `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec2 aUv; layout(location=3) in vec4 aT;
uniform mat4 uVP,uM; uniform vec4 uFz; uniform vec3 uEye; out vec3 vP,vN,vO,vNo; out vec2 vUv; out float vH;
void main(){ vH=(uFz.y-float(gl_InstanceID))/uFz.y;   /* the tips first: what they cover is then never worked out */ vec3 p=aP+aN*uFz.x*vH; p.y-=uFz.w*uFz.x*vH*vH; vec4 w=uM*vec4(p,1.); vP=w.xyz; vN=mat3(uM)*aN; vNo=aN; vUv=aUv; vO=aP; gl_Position=dot(normalize(vN),normalize(uEye-vP))>.46?vec4(0.,0.,-9.,1.):uVP*w; }`,
shellFs: `
void main(){ vec3 V=normalize(uEye-vP), N=normalize(vN); float nv=dot(N,V); if(nv>.35||nv<-.3) discard;
  vec3 c=(vO+vec3(sin(vO.y*31.+vO.z*17.),0.,cos(vO.y*27.+vO.x*19.))*uFz.x*.35*vH*vH)*uFz.z, r=mmH3(floor(c)); vec3 q=fract(c)-.5-(r-.5)*.5;
  float len=.45+.55*r.y; if(vH>len) discard; float w=.5*(1.-vH/len), d=length(q), a=1.-smoothstep(w,w+.12,d); a*=smoothstep(.35,.16,nv+.16*(r.z-.5)); if(a<.12) discard;
  vec3 base; if(uTexOn==1){ vec3 n=abs(vNo), sg=vec3(vNo.x<0.?-1.:1.,vNo.y<0.?-1.:1.,vNo.z<0.?-1.:1.), O=vO*uMap.z; vec2 t=uMap.w<.5?vUv*uMap.xy:n.x>n.y&&n.x>n.z?vec2(-sg.x*O.z,O.y)+.37:n.y>n.z?vec2(O.x,-sg.y*O.z)+.71:vec2(sg.z*O.x,O.y); base=textureLod(uTAlb,t,3.).rgb*uTint; }
  else if(uPat==12) base=mix(uBase,uBase2,r.z*.55)*(.9+.2*r.x); else { MMPat pt=mmPattern(vO); base=mix(uBase,uBase2,pt.m)*pt.v; }
  float l=dot(N,uKeyD), sh=smoothstep(-.35,.45,l); vec3 ir=mmIrr(N), col=base*(uKeyC*sh*.3183099*max((l+.4)/1.4,0.)+ir)*mix(.74,1.12,vH)*(.8+.4*r.x);
  col+=ir*uSheen.rgb*.35*vH; o=vec4(col,min(a*1.3,1.)); }`,
holeFs: `
void main(){ vec2 u=vUv*uMap.xy; if(uTexOn==1){ if(texture(uTH,u).r<uLkC.x*.5) discard; } else if(mmPat2(u,.5).m>.5) discard; o=vec4(1.); }`,
lmapVs: `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; uniform mat4 uVP,uM; out vec3 vP,vN; void main(){ vec4 w=uM*vec4(aP,1.); vP=w.xyz; vN=mat3(uM)*aN; gl_Position=uVP*w; }`,
lmapFs: `
in vec3 vP,vN; out vec4 o; uniform vec3 uC,uL; void main(){ o=vec4(normalize(vN),dot(uC-vP,uL)+3.); }`,
splatVs: `
uniform sampler2D uFr,uBk; uniform vec3 uC,uL,uRt,uUp,uAb; uniform vec4 uSp,uCauP; uniform vec3 uCh; out vec3 vE;
void main(){ int n=int(uSp.x); ivec2 g=ivec2(gl_VertexID%n,gl_VertexID/n); vec2 uv=(vec2(g)+.5)/uSp.x; gl_PointSize=3.; gl_Position=vec4(9.,9.,9.,1.); vE=vec3(0.);
  vec4 f=textureLod(uFr,uv,0.); if(f.w<1.) return; vec3 N=normalize(f.xyz), I=-uL, P=uC+(uRt*(uv.x*2.-1.)+uUp*(uv.y*2.-1.))*uSp.y+uL*(3.-f.w); float ci=max(dot(N,uL),0.); vec3 t=refract(I,N,1./uSp.z);
  vec4 b=textureLod(uBk,uv,0.); if(b.w<1.) return; float d=max(b.w-f.w,.02); vec3 M=normalize(b.xyz);
  for(int i=0;i<3;i++){ vec3 Q=P+t*d-uC; vec2 v=vec2(dot(Q,uRt),dot(Q,uUp))/uSp.y*.5+.5; vec4 e=textureLod(uBk,v,0.); if(e.w<1.) break; M=normalize(e.xyz); d=max((e.w-f.w)/max(dot(t,I),.2),.02); }
  vec3 Q=P+t*d, u=refract(t,-M,uSp.z); if(dot(u,u)<.01||u.y>-.03) return; vec2 q=Q.xz+u.xz*(max(Q.y,0.)/-u.y); float f0=(uSp.z-1.)/(uSp.z+1.); f0*=f0; float F=f0+(1.-f0)*pow(1.-ci,5.), F2=f0+(1.-f0)*pow(1.-max(dot(u,M),0.),5.);
  vE=uCh*uSp.w*(1.-F)*(1.-F2)*pow(max(uAb,vec3(1e-4)),vec3(d)); gl_Position=vec4((q-uCauP.xy)/uCauP.z,0.,1.); }`,
splatFs: `
in vec3 vE; out vec4 o; void main(){ vec2 d=gl_PointCoord-.5; o=vec4(vE*max(1.-length(d)*1.4,0.)*1.9,1.); }`
};
const PE_MAT_PATTERNS = {
none: { id: 0, f: [0, 0, 0, 0] },
brushed: { id: 1, f: [0, 0, 0, 0], uv: 1 },
pitted: { id: 2, f: [26, 14, 5, 70] },
patches: { id: 3, f: [0, 2.6, 11, 45] },
spangle: { id: 4, f: [7, 0, 0, 0] },
speckle: { id: 5, f: [16, 2.4, 9, 60] },
brick: { id: 6, f: [0, 0, 0, 0], uv: 1 },
veins: { id: 7, f: [0, 1.6, 6, 0] },
strata: { id: 8, f: [0, 1.4, 5, 55] },
wood: { id: 9, f: [0, 1.2, 4, 0] },
tiles: { id: 10, f: [0, 0, 0, 50], uv: 1 },
weave: { id: 11, f: [0, 0, 0, 0], uv: 1 },
fuzz: { id: 12, f: [9, 4, 0, 70] },
leather: { id: 13, f: [15, 2.5, 0, 80] },
flakes: { id: 14, f: [0, 0, 0, 380] },
carbon: { id: 15, f: [0, 0, 0, 0], uv: 1 },
cracks: { id: 16, f: [4.6, 5, 9, 0] },
grains: { id: 17, f: [0, 3, 2.2, 120] },
bark: { id: 18, f: [0, 1.5, 3, 40] },
ripples: { id: 19, f: [0, .8, 0, 0] },
cells: { id: 20, f: [14, 3, 0, 60] },
stones: { id: 21, f: [9, 0, 0, 40] },
stripes: { id: 22, f: [0, 1.3, 4, 60] },
spots: { id: 23, f: [4.5, 1.6, 7, 60] },
scales: { id: 24, f: [0, 0, 0, 40], uv: 1 },
camo: { id: 25, f: [3, 2.2, 9, 60] },
mesh: { id: 26, f: [0, 0, 0, 40], uv: 1 },
ribs: { id: 27, f: [0, 0, 0, 40], uv: 1 },
armour: { id: 28, f: [0, 0, 0, 60], uv: 1 },
wrinkles: { id: 29, f: [7, 2, 8, 60] },
nebula: { id: 30, f: [0, 1.2, 3, 0] },
grid: { id: 31, f: [0, 0, 0, 40], uv: 1 },
motif: { id: 32, f: [0, 0, 0, 60], uv: 1 }
};
const PE_MAT_GLSL = (() => {
const head = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp samplerCube; precision highp sampler2DShadow;
uniform vec4 uFast,uFast2;
${MM_LOOK_GLSL.decl}${MM_EXTRA_GLSL.decl}${MM_MORE_GLSL.decl}${MM_PLUS_GLSL.decl}`;
const noise = `
float mmH(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
vec3 mmH3(vec3 p){ p=vec3(dot(p,vec3(127.1,311.7,74.7)),dot(p,vec3(269.5,183.3,246.1)),dot(p,vec3(113.5,271.9,124.6)));
  return fract(sin(p)*43758.5453123); }
float mmN(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(mmH(i),mmH(i+vec3(1,0,0)),f.x),mix(mmH(i+vec3(0,1,0)),mmH(i+vec3(1,1,0)),f.x),f.y),
    mix(mix(mmH(i+vec3(0,0,1)),mmH(i+vec3(1,0,1)),f.x),mix(mmH(i+vec3(0,1,1)),mmH(i+vec3(1,1,1)),f.x),f.y),f.z); }
float mmF(vec3 p,int oc){ float a=.5,s=0.,n=0.;
  float fw=uFast.w>.5?max(max(fwidth(p.x),fwidth(p.y)),fwidth(p.z)):0.;   /* how many cells of this layer one pixel covers */
  for(int i=0;i<6;i++){ if(i>=oc) break; float k=1.-smoothstep(.5,1.,fw);   /* a layer finer than a pixel is its own average, .5 */
    if(k>0.) s+=a*mix(.5,mmN(p),k); else s+=a*.5;
    n+=a; p=p*2.03+vec3(1.7,9.2,3.1); fw*=2.03; a*=.5; } return s/n; }
/* flat noise that repeats: the lattice wraps every per cells, so a pattern built from it has no seam where it meets itself */
float mmNp(vec2 x,vec2 per,float s){ vec2 i=floor(x), f=fract(x); f=f*f*(3.-2.*f); vec2 a=mod(i,per), b=mod(i+1.,per);
  return mix(mix(mmH(vec3(a,s)),mmH(vec3(b.x,a.y,s)),f.x),mix(mmH(vec3(a.x,b.y,s)),mmH(vec3(b,s)),f.x),f.y); }
float mmFp(vec2 x,vec2 per,float s){ return mmNp(x,per,s)*.5+mmNp(x*2.,per*2.,s+3.)*.3+mmNp(x*4.,per*4.,s+7.)*.2; }
/* cells: x distance to the nearest centre, y to the second nearest, z a random number for the nearest cell */
vec3 mmV(vec3 x){ vec3 i=floor(x), f=fract(x); float d1=8., d2=8., id=0.;
  for(int a=-1;a<=1;a++) for(int b=-1;b<=1;b++) for(int c=-1;c<=1;c++){
    vec3 g=vec3(float(a),float(b),float(c)), o=mmH3(i+g), r=g+o-f; float d=dot(r,r);
    if(d<d1){ d2=d1; d1=d; id=o.x; } else if(d<d2) d2=d; }
  return vec3(sqrt(d1),sqrt(d2),id); }
`;
const pattern = `
uniform int uPat; uniform vec4 uPatP,uPatF; uniform vec2 uPatR;
/* what a pattern says about one point: h height 0..1, m how much of the second colour, v a brightness factor, e glow 0..1,
   n a small tilt of the surface (flakes, sparkle), t 1 where the brushing direction turns a quarter (carbon weave) */
struct MMPat{ float h; float m; float v; float e; vec3 n; float t; };
MMPat mmPat0(){ MMPat P; P.h=.5; P.m=0.; P.v=1.; P.e=0.; P.n=vec3(0.); P.t=0.; return P; }
bool mmFlat(){ return uPat==1||uPat==6||uPat==10||uPat==11||uPat==15||uPat==24||(uPat>=26&&uPat<=28)||uPat>=31; }
/* the patterns laid out flat. u counts tiles (one tile is a metre at pattern size 1); uPatR is how many tiles there are before the
   surface meets itself, so every cell number wraps there and the two ends match. n3 is a fine solid noise for the grout. */
MMPat mmPat2(vec2 u,float n3){
  MMPat P=mmPat0(); float am=uPatP.y, va=uPatP.z;
  if(uPat==1){ /* brushed: long fine scratches along u */
    float a=mmNp(u*vec2(2.,46.),uPatR*vec2(2.,46.),3.), b=mmNp(u*vec2(5.,140.),uPatR*vec2(5.,140.),11.);
    float k=1.-smoothstep(.25,.7,fwidth(u.y)*140.);
    P.h=.5+(a-.5)*.2+(b-.5)*.12*k; P.v=1.+((a-.5)*.7+(b-.5)*.5*k)*.3*am; }
  else if(uPat==6){ /* brick: courses in running bond, mortar between */
    vec2 b=u*vec2(3.,6.), per=uPatR*vec2(3.,6.); float row=floor(b.y); b.x+=.5*mod(row,2.); vec2 f=fract(b), id=mod(floor(b),per);
    float w=.035+.05*am, d=min(min(f.x,1.-f.x)*2.,min(f.y,1.-f.y)), mo=1.-smoothstep(w,w+.035,d);
    float r=mmH(vec3(id,7.)), g=mmFp(u*vec2(27.,54.)+r*9.,uPatR*vec2(27.,54.),2.);
    P.m=mo; P.v=mix(.78+.4*r,1.,mo)*(.9+.2*g); P.h=mix(.75+.2*g,.2+.2*g,mo); }
  else if(uPat==10){ /* tiles: square tiles, grout between */
    vec2 b=u*4.; vec2 f=fract(b), id=mod(floor(b),uPatR*4.); float d=min(min(f.x,1.-f.x),min(f.y,1.-f.y)), w=.02+.03*am;
    float gr=1.-smoothstep(w,w+.02,d);
    P.m=gr; P.v=mix(.97+.06*mmH(vec3(id,3.)),.9+.2*n3,gr); P.h=mix(.6+.4*smoothstep(w,w+.09,d),.2,gr); }
  else if(uPat==11){ /* weave: threads over and under; variant 1: twill (denim), 2: satin */
    float th=va<1.5?48.:50.; vec2 b=u*th; vec2 id=floor(b), f=fract(b), fw=fwidth(b); float k=1.-smoothstep(.12,.9,max(fw.x,fw.y));
    float ov=va<.5?mod(id.x+id.y,2.):va<1.5?step(mod(id.x+id.y,4.),2.5):step(mod(id.x*2.+id.y,5.),3.5);
    float a=sin(f.x*3.14159), c=sin(f.y*3.14159), avg=va<.5?.5:va<1.5?.75:.8; /* too fine to see: the threads blend into their average */
    P.h=mix(.6,mix(c*(.55+.3*a),a*(.7+.3*c),ov),k); P.m=mix(1.-avg,1.-ov,k)*am;
    P.v=(.9+.14*P.h)*(.95+.1*mmNp(u*18.,uPatR*18.,1.)); }
  else if(uPat==15){ /* carbon: a 2 by 2 twill of flat tows; each tow reflects along its own fibres */
    vec2 b=u*28.; vec2 id=floor(b), f=fract(b); float ov=step(mod(id.x+id.y,4.),1.5);
    vec2 q=ov>.5?vec2(b.x*36.,id.y):vec2(b.y*36.,id.x), qp=ov>.5?uPatR*vec2(1008.,28.):uPatR.yx*vec2(1008.,28.);
    float fl=mmNp(q,qp,1.);
    P.t=ov; P.h=(ov>.5?sin(f.x*3.14159):sin(f.y*3.14159))*.6+fl*.2; P.m=(1.-ov)*am; P.v=.88+.24*fl; }
  else if(uPat==24){ /* scales: rows lying over one another, tips down; variant 1: feathers, 2: pointed scales */
    vec2 b=u*(va>.5&&va<1.5?vec2(6.,8.):vec2(10.,14.)), per=uPatR*(va>.5&&va<1.5?vec2(6.,8.):vec2(10.,14.));
    float r=floor(b.y), fy=b.y-r, bx=b.x+.5*mod(r,2.), x=fract(bx)-.5, ax=abs(x)*2.;
    float lo=va>1.5?ax*.95:va>.5?ax*ax*.9:1.-sqrt(max(1.-ax*ax,0.)), d=fy-lo, t=fy*.5;
    if(d<0.){ r-=1.; bx=b.x+.5*mod(r,2.); x=fract(bx)-.5; t=(fy+1.)*.5; }   /* past the tip: the row underneath shows */
    vec2 id=mod(vec2(floor(bx),r),per); float rn=mmH(vec3(id,5.));
    float rim=d<0.?smoothstep(.22,0.,-d):smoothstep(.12,.0,d);
    P.h=.95-t*.8+(n3-.5)*.06; P.m=clamp(rim*am*(d<0.?1.:.6)+(rn-.5)*.3*am,0.,1.); P.v=(.8+.4*rn)*(d<0.?1.-.35*rim:1.);
    if(va>.5&&va<1.5){ float sh=1.-smoothstep(.015,.05,abs(x)), ba=sin((t*2.+abs(x)*1.4)*70.), k=1.-smoothstep(.02,.08,max(fwidth(b.x),fwidth(b.y)));
      P.h+=sh*.12+ba*.05*k; P.v*=1.+ba*.12*k+sh*.25; } }
  else if(uPat==26){ /* mesh: wires over a dark backing; variant 0 chain-link diamonds, 1 honeycomb panel, 2 square mesh, 3 lace */
    float w=.03+.14*am, d;
    if(va<.5){ vec2 b=abs(fract(vec2(u.x+u.y,u.x-u.y)*7.)-.5); d=min(b.x,b.y); }
    else if(va<1.5){ vec2 q=u*7., s2=vec2(1.,1.75), a=mod(q,s2)-s2*.5, c=mod(q-s2*.5,s2)-s2*.5, g=abs(dot(a,a)<dot(c,c)?a:c);
      d=.5-max(g.x,dot(g,vec2(.5,.866))); }
    else if(va<2.5){ vec2 b=abs(fract(u*14.)-.5); d=min(b.x,b.y); }
    else { vec2 b=fract(u*5.)-.5; float r=length(b), a=atan(b.y,b.x); vec2 g=abs(fract(u*40.)-.5);
      d=min(abs(r-.3-.06*cos(a*8.)),abs(r-.13-.04*cos(a*4.))); d=min(d,min(g.x,g.y)*.45+.02); w*=.55; }
    P.m=smoothstep(w,w+.05,d); P.h=.9*(1.-P.m); P.v=.94+.12*n3; }
  else if(uPat==27){ /* ribs (five kinds): variant 0 round ribs, 1 standing seams, 2 curved roof tiles, 3 flat boards with grooves */
    if(va>3.5){ float f=fract(u.y*12.), g=1.-smoothstep(.0,.03,f-.62); P.h=g*(.45+.5*sin(clamp(f/.65,0.,1.)*3.14159)); P.m=(1.-g)*am; P.v=.95+.1*n3; }   /* 4 level slats */
    else if(va<.5){ float c=cos(u.x*16.*6.2831853)*.5+.5; P.h=c; P.m=(1.-c)*am; P.v=.95+.1*n3; }
    else if(va<1.5){ float f=abs(fract(u.x*4.)-.5), s1=1.-smoothstep(.02,.05,f); P.h=.3+s1*.6; P.m=s1*am; P.v=.96+.08*n3; }
    else if(va<2.5){ vec2 b=u*vec2(6.,5.), f=fract(b), id=mod(floor(b),uPatR*vec2(6.,5.)); float c=sin(f.x*6.2831853)*.5+.5;
      P.h=c*.6+(1.-f.y)*.4; P.m=(1.-smoothstep(.0,.07,1.-f.y))*am; P.v=(.78+.4*mmH(vec3(id,4.)))*(.7+.3*c); }
    else { vec2 b=vec2(u.x*6.,u.y); float f=fract(b.x), g=smoothstep(.0,.05,min(f,1.-f)), id=mod(floor(b.x),uPatR.x*6.);
      P.h=.2+.6*g; P.m=clamp((1.-g)+(mmNp(u*vec2(90.,3.),uPatR*vec2(90.,3.),id)-.5)*.8,0.,1.)*am; P.v=.88+.24*mmH(vec3(id,2.,9.)); } }
  else if(uPat==28){ /* armour: variant 0 welded plates with bolts, 1 add-on armour blocks, 2 track links */
    if(va<.5){ vec2 f=fract(u*2.), c=mod(floor(u*10.),5.), g=fract(u*10.)-.5; float d=min(min(f.x,1.-f.x),min(f.y,1.-f.y));
      float we=1.-smoothstep(.012,.03,d), at=(c.x<.5||c.x>3.5||c.y<.5||c.y>3.5)?1.:0., bo=(1.-smoothstep(.2,.27,length(g)))*at;
      P.h=.5+bo*.35+we*(.2+.2*sin((u.x+u.y)*200.))+(n3-.5)*.08; P.m=clamp(we*.8+(1.-smoothstep(.0,.09,abs(length(g)-.29)))*at*.7,0.,1.)*am;
      P.v=.93+.14*mmH(vec3(mod(floor(u*2.),uPatR*2.),6.)); }
    else if(va<1.5){ vec2 b=u*vec2(4.,6.), f=fract(b); float d=min(min(f.x,1.-f.x)*1.5,min(f.y,1.-f.y)), e=smoothstep(.05,.14,d);
      float bo=1.-smoothstep(.07,.1,length(vec2(abs(f.x-.5)-.3,(f.y-.5)*.67)));
      P.h=e*.75+bo*.2; P.m=clamp(1.-e+bo*.5,0.,1.)*am; P.v=.9+.2*mmH(vec3(mod(floor(b),uPatR*vec2(4.,6.)),8.)); }
    else { vec2 b=u*vec2(2.,8.), f=fract(b); float ga=smoothstep(.02,.07,min(f.y,1.-f.y))*smoothstep(.01,.03,min(f.x,1.-f.x));
      float pad=smoothstep(.02,.05,.33-abs(f.y-.5))*smoothstep(.01,.03,.17-abs(abs(f.x-.5)-.24));
      P.h=ga*.4+pad*.5; P.m=clamp(1.-ga+pad*.6,0.,1.)*am; P.v=.85+.3*n3; } }
  else if(uPat==31){ /* grid: variant 0 thin glowing lines, 1 screen pixels, 2 solar cells */
    if(va<.5){ vec2 f=abs(fract(u*8.)-.5); float d=.5-max(f.x,f.y); P.e=1.-smoothstep(.02,.06,d); P.m=P.e; }
    else if(va<1.5){ vec2 b=u*30., f=abs(fract(b)-.5); float r=mmNp(u*5.,uPatR*5.,3.); P.e=(1.-smoothstep(.3,.42,max(f.x,f.y)))*(.25+1.1*r); P.m=1.-P.e; }
    else if(va>2.5){ vec2 b=u*vec2(1.,44.); float id=mod(floor(b.y),uPatR.y*44.), y=abs(fract(b.y)-.5), k=1.-smoothstep(.2,.7,fwidth(b.y)), h=mmH(vec3(id,7.,2.)), g=fract(u.x-uPatP.w*(.16+.12*h)+h*7.); g=exp(-g*9.)*smoothstep(0.,.02,g);   /* 3 light-carrying threads */
      float s=mix(.4,1.-smoothstep(.1,.42,y),k); P.e=s*(.22+.3*h+3.*g); P.m=1.-s; P.h=s; }
    else { vec2 f=fract(u*5.), g=fract(u*vec2(5.,60.)); float d=min(min(f.x,1.-f.x),min(f.y,1.-f.y)), k=1.-smoothstep(.2,.6,fwidth(u.y)*60.);
      P.m=clamp(1.-smoothstep(.012,.025,d)+(1.-smoothstep(.01,.02,abs(abs(f.x-.5)-.18)))*.8+mix(.12,1.-step(.18,g.y),k)*.35,0.,1.)*am; P.h=.5; } }
  else if(uPat==32){ /* motif: variant 0 damask, 1 rug, 2 houndstooth, 3 dots, 4 argyle */
    if(va<.5){ vec2 b=u*vec2(4.,3.); b.x+=0.; vec2 f=fract(b)-.5, g=fract(b+.5)-.5; float r=length(f), a=atan(f.x,f.y), r2=length(g), a2=atan(g.x,g.y);
      float k=1.-smoothstep(.0,.025,r-(.24+.12*cos(a*4.)+.05*cos(a*12.))); k*=smoothstep(.0,.02,abs(r-.13)-.015);
      float l=1.-smoothstep(.0,.02,r2-(.13+.08*cos(a2*6.))); P.m=max(k,l)*am; P.h=.5+.25*P.m; }
    else if(va<1.5){ vec2 b=u*vec2(2.,3.), f=fract(b)-.5; float d=abs(f.x)+abs(f.y), z=floor(d*14.); vec2 g=fract(u*vec2(16.,24.))-.5;
      float bd=step(.43,max(abs(f.x),abs(f.y))); P.m=mix(step(.5,mmH(vec3(z,3.,1.))),step(abs(g.x)+abs(g.y),.3),max(bd,step(.6,d)))*am;
      P.v=.75+.5*mmH(vec3(z,8.,2.)); P.h=.4+n3*.5; }
    else if(va<2.5){ vec2 b=u*48., id=floor(b); float ov=step(mod(id.x+id.y,4.),1.5); P.m=(ov>.5?step(4.,mod(id.x,8.)):step(4.,mod(id.y,8.)))*am;
      P.h=.4+n3*.3+ov*.1; P.v=.95+.1*n3; }
    else if(va<3.5){ vec2 b=u*6.; b.x+=.5*mod(floor(b.y),2.); P.m=(1.-smoothstep(.2,.225,length(fract(b)-.5)))*am; P.h=.3+.5*(1.-smoothstep(.0,.24,length(fract(b)-.5))); }
    else if(va<4.5){ vec2 f=abs(fract(u*vec2(4.,3.))-.5), g=abs(fract(u*vec2(4.,3.)+.25)-.5); float ln=1.-smoothstep(.01,.025,abs(g.x-g.y));
      P.m=step(f.x+f.y,.5)*am; P.v=1.-.4*ln; P.h=.4+n3*.4; }
    else if(va<6.5){ float x=va<5.5?u.x*4.+u.y*4.:u.x*3., f=abs(fract(x)-.5), w=max(fwidth(x),.004); P.m=smoothstep(.25-w,.25+w,f)*am; }   /* 5 slanting bars, 6 upright bars */
    else if(va<7.5){ vec2 b=u*vec2(60.,40.), f=fract(b), id=mod(floor(b),uPatR*vec2(60.,40.)); float co=step(.05,abs(fract(u.x*3.)-.5)-.0)*step(abs(fract(u.x*3.)-.5),.45);
      float wd=step(.22,mmH(vec3(floor(id.x/2.),id.y,3.)))*step(.25,f.y)*step(f.y,.72)*step(.12,f.x), hd=step(.84,fract(u.y*2.));   /* 7 columns of print under a headline */
      P.m=mix(wd*co,step(.3,mmH(vec3(floor(u.x*24.),floor(u.y*2.),5.)))*step(.88,fract(u.y*2.))*step(fract(u.y*2.),.97),hd)*am; }
    else { vec2 b=u*8.; b.x+=.5*mod(floor(b.y),2.); float r=length(fract(b)-.5); P.h=.9-.7*(1.-smoothstep(.0,.42,r)); } }   /* 8 dimples */
  if(uSurf2.w>.5&&uPat>=24){ /* finer than the pixels: relief and colour ease into their average, so nothing shimmers */
    float fq=uPat==24?12.:uPat==26?(va<.5?14.:va<1.5?9.:va<2.5?14.:20.):uPat==27?(va<.5?16.:va<2.5?6.:va<3.5?8.:14.):uPat==28?14.:uPat==32?(va>7.5?8.:va>6.5?30.:va>1.5&&va<2.5?16.:4.):8.;
    float sz=max(length(dFdx(u)),length(dFdy(u)))*fq, k=1.-smoothstep(.12,.5,sz), av=uPat==26?.75:uPat==27?.5*am:P.m;
    P.h=mix(.5,P.h,k*k); P.m=mix(av,P.m,uPat==26||uPat==27?k:1.); }
  return P; }
/* the solid patterns: p is the point in the shape's own space */
MMPat mmPattern(vec3 p){
  MMPat P=mmPat0();
  float sc=uPatP.x, am=uPatP.y, va=uPatP.z, tm=uPatP.w; vec3 q=p*sc;
  vec3 V=uPatF.x>0.?mmV(q*uPatF.x):vec3(1.,1.,0.);
  float n1=uPatF.y>0.?mmF(q*uPatF.y,5):.5, n2=uPatF.z>0.?mmF(q*uPatF.z,3):.5, n3=uPatF.w>0.?mmN(q*uPatF.w):.5;
  if(uPat==2){ /* pitted: fine grain with small pits (cast metal, plaster, rubber, paper) */
    float pit=smoothstep(.34,.0,V.x)*step(.45,V.z);
    P.h=n1*.6+n3*.4-pit*1.6*am; P.m=clamp(pit*am*2.,0.,1.); P.v=.92+.16*n2; }
  else if(uPat==3){ /* patches: rust, patina, scale; the second colour spreads from the low spots */
    float k=(n1*.7+n2*.3)*1.15, a=1.-am; P.m=smoothstep(a-.1,a+.1,k);
    P.h=.45+P.m*(.2+.5*n3); P.v=1.+(n2-.5)*.6*P.m; }
  else if(uPat==4){ /* spangle: zinc crystals, each a little brighter or darker and tilted its own way */
    P.v=1.+(V.z-.5)*.5*am; P.n=(mmH3(vec3(V.z*91.,V.z*37.,1.))-.5)*.16*am; P.h=.5+.15*smoothstep(.0,.06,V.y-V.x); }
  else if(uPat==5){ /* speckle: blotchy stone with flecks (concrete, asphalt, granite); variant 1: big chips (terrazzo) */
    float th=1.-am*.8;
    float fl=va>.5?step(1.-am,V.z)*smoothstep(.02,.1,V.y-V.x):smoothstep(th,th+.12,V.z)*smoothstep(.55,.2,V.x);
    P.m=fl; P.v=(.86+.28*n1)*(va>.5?(.72+.56*fract(V.z*7.3)):1.);
    P.h=n1*.5+n3*.3-(va>.5?0.:.7*smoothstep(.8,1.,n2*1.3)*(1.-fl)); }
  else if(uPat==7){ /* veins: marble, jade, the white cracks inside ice */
    float t=dot(q,vec3(.8,.45,.3))+(n1-.5)*2.6+(n2-.5)*.5, v1=pow(1.-abs(sin(t*3.14159)),9.);
    float t2=dot(q,vec3(-.5,.9,1.3))+(n1-.5)*3.4+(n2-.5)*.9, v2=pow(1.-abs(sin(t2*3.14159)),18.)*.55;
    P.m=clamp((v1+v2)*am*1.5+(n1-.5)*.5*am,0.,1.); P.v=.94+.12*n2; P.h=.5-.3*P.m; }
  else if(uPat==8){ /* strata: layers laid down one on another (sandstone, slate, limestone) */
    float y=q.y*7.+(n1-.5)*5., band=mmN(vec3(y,3.7,1.3))*.6+mmN(vec3(y*3.1,9.1,4.))*.4;
    P.m=clamp((band-.5)*am*3.2+.5,0.,1.)*min(1.,am*2.); P.v=.92+.16*n2; P.h=band*.5+n3*.5; }
  else if(uPat==9){ /* wood: growth rings round the trunk, seen where the surface cuts them; variant 1: bamboo */
    float fib=mmN(vec3(q.x*70.,q.y*2.5,q.z*70.));
    if(va>.5){ float node=1.-smoothstep(.0,.035,abs(fract(q.y*.9+.3)-.5));
      P.m=clamp(node*.85+(fib-.35)*.6*am,0.,1.); P.h=.5+node*.4-fib*.2; P.v=.95+.1*n2; }
    else { vec2 c=q.xz+vec2(.37,.21); float r=length(c)*6.+(n1-.5)*2.4+q.y*.25, ring=fract(r);
      float late=smoothstep(.45,.9,ring)*(1.-smoothstep(.93,1.,ring));
      P.m=clamp(late*am*1.4+(fib-.5)*.35,0.,1.); P.v=.93+.14*n2; P.h=.5-late*.35+(fib-.5)*.3; } }
  else if(uPat==12){ /* fuzz: fibres standing up (felt, velvet, moss); variant 1: tufts (carpet, turf) */
    float tuft=va>.5?1.-smoothstep(.0,.75,V.x):n3;
    P.h=tuft*.6+n3*.4; P.m=clamp((n1-.5)*2.4*am+.5*am,0.,1.); P.v=.88+.24*mix(n3,tuft,.5);
    P.n=(mmH3(floor(q*uPatF.w))-.5)*.14; }
  else if(uPat==13){ /* leather: creases between raised cells, fine pores */
    float cr=1.-smoothstep(.0,.13,V.y-V.x); P.h=1.-cr*.7+(n3-.5)*.12; P.m=cr*am; P.v=.9+.2*n1; }
  else if(uPat==14){ /* flakes: metal flakes under a clear coat, each catching the light its own way */
    vec3 r=mmH3(floor(q*uPatF.w)+.5); P.n=(r-.5)*.8*am*step(.55,r.z); P.v=1.+(r.y-.5)*.35*am; }
  else if(uPat==16){ /* cracks: plates with gaps between (dried mud; lava, where the gaps glow) */
    float w=.05+.25*am, cr=1.-smoothstep(.0,w,V.y-V.x);
    P.e=pow(cr,1.5)*(.75+.25*sin(tm*1.3+V.z*40.))+.2*smoothstep(.45,.9,n2)*cr; P.m=cr; P.h=1.-cr; P.v=.85+.3*n1*(1.-cr); }
  else if(uPat==17){ /* grains: sand, soil, snow; variant 1 adds sparkle */
    P.h=n3*.55+n1*.45; P.m=smoothstep(.55,.8,mmN(q*uPatF.w*.61+7.))*am*1.5; P.v=.86+.28*n2;
    if(va>.5){ vec3 r=mmH3(floor(q*uPatF.w*1.7)); P.n=(r-.5)*.22*step(.9,r.z); } }
  else if(uPat==18){ /* bark: deep furrows running up the trunk */
    float f1=abs(mmN(vec3(q.x*5.+n1*2.,q.y*.9,q.z*5.+n1*2.))*2.-1.), rg=pow(f1,.6);
    P.h=rg*.8+n3*.2; P.m=(1.-rg)*am; P.v=.85+.3*n2; }
  else if(uPat==19){ /* ripples: a liquid surface, moving */
    float a=sin(q.x*5.+tm*1.1+n1*5.)+sin(q.z*4.3-tm*.9+n1*4.)+sin((q.x+q.z)*3.1+q.y*4.+tm*.7); P.h=.5+a*.24*am; }
  else if(uPat==20){ /* cells: beads pressed together (styrofoam); variant 1: granules (cork); 2: pores (bone, sponge) */
    float edge=smoothstep(.0,.22,V.y-V.x);
    if(va<.5){ P.h=edge*(1.-V.x*.6); P.v=.93+.1*edge; }
    else if(va<1.5){ P.h=edge*.7+n3*.3; P.m=step(1.-am*.75,V.z)*.9; P.v=.8+.4*fract(V.z*5.7); }
    else { float po=smoothstep(.32,.1,V.x)*step(.5,V.z); P.h=1.-po; P.m=clamp(po*am*2.,0.,1.); P.v=.94+.12*n1; } }
  else if(uPat==21){ /* stones: gravel, rounded stones packed together */
    float gap=1.-smoothstep(.02,.12,V.y-V.x); P.h=1.-smoothstep(.0,.75,V.x)-gap*.3;
    P.m=clamp(gap*.8+step(1.-am*.5,V.z)*.7,0.,1.); P.v=(.8+.4*fract(V.z*9.1))*(.92+.16*n3)*(1.-.35*gap); }
  else if(uPat==22){ /* stripes: an animal's; variant 1: broken and tapering (tiger) */
    float y=q.y*4.5+(n1-.5)*4.+sin(q.x*2.3+q.z*1.7)*.4, s1=abs(fract(y)-.5)*2., w=am*(.6+.8*n2);
    if(va>.5) w*=smoothstep(.25,.6,mmN(vec3(q.x*2.6,q.y*4.,q.z*2.6)+5.))*1.25;
    P.m=1.-smoothstep(w-.06,w+.06,s1); P.h=.4+n3*.4; P.v=.88+.24*n2; }
  else if(uPat==23){ /* spots: variant 0 round spots, 1 rosettes (leopard), 2 large blotches (cow) */
    if(va>1.5){ float th=.66-.32*am; P.m=smoothstep(th-.012,th+.012,n1*.88+n2*.12); }
    else { float d=V.x+(n2-.5)*.35, r=(.16+.34*am)*(.75+.5*V.z); P.m=1.-smoothstep(r-.03,r+.03,d);
      if(va>.5){ float in1=1.-smoothstep(r*.55-.03,r*.55+.03,d), br=smoothstep(.3,.42,mmN(q*9.+3.)); P.m*=(1.-in1)*br; P.v=1.-.22*in1; } }
    P.e=P.m; P.h=.4+n3*.4; P.v*=.9+.2*n2; }
  else if(uPat==25){ /* camo: hard-edged shapes in three tones (the third is the second colour's dark); variant 1: digital, 2: splinter */
    float a,b2; if(va>1.5){ a=V.z; b2=fract(V.z*7.3); P.m=step(1.-am,a); P.v=mix(1.,.45,step(.7,b2));
      if(va>2.5){ float ld=smoothstep(.03,.05,V.y-V.x); P.m*=ld; P.v=mix(.01,.75+.5*b2,ld); P.e=ld; P.h=1.-ld; } }   /* 3 leaded glass */
    else { vec3 c=va>.5?(floor(q*14.)+.5)/14.:q; a=mmF(c*uPatF.y,va>.5?4:3); b2=mmF(c*uPatF.y*1.15+17.,va>.5?4:3); float e=va>.5?.002:.012, th=.6-.2*am;
      P.m=smoothstep(th-e,th+e,a); P.v=mix(1.,.4,smoothstep(.57-e,.57+e,b2)); }
    P.h=.45+n3*.1; }
  else if(uPat==29){ /* wrinkles: folded hide; variant 1: warts */
    if(va>.5){ float w=(1.-smoothstep(.05,.5,V.x))*smoothstep(.25,.6,V.z); P.h=.3+w*.65+n3*.08; P.m=w*am; P.v=.85+.3*n1; }
    else { float c1=pow(1.-abs(mmN(q*vec3(6.,11.,6.)+n1*4.)*2.-1.),5.), c2=pow(1.-abs(mmN(q*vec3(19.,13.,19.)+n2*2.)*2.-1.),5.), c=clamp(c1+c2*.55,0.,1.);
      P.h=1.-c*.8+(n3-.5)*.1; P.m=c*am; P.v=.88+.24*n1; } }
  else if(uPat==30){ /* nebula: glowing cloud with stars; variant 1: lightning, 2: a turning vortex */
    if(va<.5){ float c=mmF(q*2.+vec3(n1,n2,n1)*2.6,5); vec3 sc3=q*22., st=mmH3(floor(sc3)); float sr=length(fract(sc3)-.5);
      P.e=pow(smoothstep(.4,.75,c),1.6)*.9+step(.965,st.x)*(1.-smoothstep(.08,.3,sr))*2.5; P.m=smoothstep(.35,.7,c)*am; }
    else if(va<1.5){ float r1=1.-abs(mmF(q*1.7+vec3(0.,tm*.15,0.),5)*2.-1.), r2=1.-abs(mmF(q*3.1+9.,4)*2.-1.); P.e=pow(r1,26.)+pow(r2,40.)*.5; P.m=P.e; }
    else if(va>3.5){ vec3 w=q+(vec3(mmN(q*1.9),mmN(q*1.9+5.),mmN(q*1.9+9.))-.5)*.7+(vec3(mmN(q*7.),mmN(q*7.+4.),mmN(q*7.+8.))-.5)*.12; vec3 A=mmV(w*2.6), B=mmV(w*6.5+3.);   /* 4 branching threads: a coarse net and a fine one that comes and goes */
      float k=smoothstep(.38,.62,n1), a=1.-smoothstep(.0,.05+.05*n2,A.y-A.x), b=(1.-smoothstep(.0,.1,B.y-B.x))*k; P.e=clamp(a*a+b*b*.45,0.,1.); P.m=smoothstep(.35,.7,n2)*am; P.h=.35+.25*n2+.5*P.e; }
    else if(va>2.5){ vec3 w=q*2.6; float c=0., s=1.; for(int i=0;i<3;i++){ w+=.55*sin(w.yzx*1.7+vec3(1.,2.3,4.1)*float(i)+tm*vec3(.5,-.42,.36)); vec3 z=abs(sin(w)); c+=pow(1.-min(z.x,min(z.y,z.z)),7.)*s; s*=.62; } P.e=pow(clamp(c*.62,0.,1.5),1.6); P.h=.5+.1*n1; }   /* 3 light on the floor of a pool */
    else { float r=length(q.xy)*2., a=atan(q.y,q.x); P.e=pow(.5+.5*sin(a*3.+r*9.-tm*1.5+n1*4.),2.)*(.4+n2); P.m=1.-P.e; } }
  return P; }
`;
const pom = `
uniform sampler2D uTAlb,uTNrm,uTOrh,uTH,uTCone; uniform vec4 uTex,uPom,uWet,uCone; uniform float uCav; uniform vec3 uTint;
vec2 mmGX,mmGY; float mmDep,mmFk,mmLod,mmPx,mmIt;
/* uTCone: a half-size map baked beside the heights. Red: how far across the map a ray may go for each unit it is above green, without meeting anything
   (uCone.x = that distance at red 1). Green: a level (in steps of uCone.y) no lower than anything around that texel. uCone.z: one and a half texels. */
float mmHt(vec2 uv){ return LK_STEP?textureLod(uTH,uv,mmLod).r:textureGrad(uTH,uv,mmGX,mmGY).r; }   /* the level is the same for the whole search: worked out once */
vec2 mmPom(vec2 uv,vec3 V,out float dh){
  dh=1.-mmHt(uv); int me=int(uPom.x+.5);
  if(me==0||mmDep<1e-4) return uv;
  if(me==1) return uv-V.xy*dh*mmDep;                               /* offset, limited */
  float n=max(2.,floor(mix(uPom.z,uPom.y,clamp(V.z,0.,1.))*mix(.3,1.,mmFk)));
  vec2 dv=V.xy/max(V.z,.15)*mmDep; float R=length(dv);                 /* how far the ray moves across the map on its way to the bottom */
  if(uFast2.y>.5) n=min(n,max(4.,ceil(R*uTex.z/mmPx*2.)));             /* never more than two steps for each pixel it crosses (mmPx: texels a pixel, the finer way) */
  float ld=1./n; vec2 du=dv/n, c=uv; float cur=0., d=dh;
  if(LK_JIT){ float j=.02+.96*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); c-=du*j; cur=ld*j; d=1.-mmHt(c); }   /* each pixel starts part of a step in: no step lines */
  for(int i=0;i<200;i++){ if(cur>=d||float(i)>=n) break; float m=1.;
    /* the first two steps may be long ones: as many whole steps as the cone map says are clear, so the same points are tested as without it */
    if(uFast.z>.5&&i<2&&mmLod<2.){ vec2 cn=textureLod(uTCone,c,0.).rg; float g=(1.-cur)-floor(cn.g*255.+.5)*uCone.y, c0=cn.r*uCone.x;
      if(g>0.&&c0>0.) m=max(1.,floor((c0*g*R/(R+c0)-uCone.z*exp2(max(mmLod,0.)))*n/max(R,1e-6))); }
    c-=du*m; d=1.-mmHt(c); cur+=ld*m; mmIt+=1.; }
  if(me==3){ vec2 pc=c+du; float af=d-cur, bf=(1.-mmHt(pc))-cur+ld, w=af/(af-bf+1e-6);   /* occlusion: the crossing, interpolated */
    c=mix(c,pc,w); dh=cur-ld*w; return c; }
  if(me==4){ vec2 dd=du; float dl=ld;                            /* relief: the crossing, by halving */
    for(int i=0;i<6;i++){ dd*=.5; dl*=.5; d=1.-mmHt(c); if(cur>d){ c+=dd; cur-=dl; } else { c-=dd; cur+=dl; } } }
  dh=cur; return c; }
float mmPomSh(vec2 uv,float h0,vec3 L){
  if(L.z<=0.) return 0.;
  if(mmDep<1e-4) return 1.;
  float n=floor((12.+20.*(1.-L.z))*mix(.4,1.,mmFk)); bool fast=uFast.y>.5;
  if(fast) n=clamp(floor(n*.4),5.,12.);                                /* fewer steps, each reading a level of the height map as wide as the step */
  float dh=(1.-h0)/n; if(dh<1e-4) return 1.;
  vec2 du=L.xy/max(L.z,.15)*mmDep*dh, p=uv+du; float hh=h0+dh, s=0., lw=max(mmLod,log2(length(du)*uTex.z+1e-6));
  for(int i=0;i<40;i++){ if(float(i)>=n||s>=1.) break; float df=(fast?textureLod(uTH,p,lw).r:mmHt(p))-hh;
    if(df>0.) s=max(s,df*uPom.w*(1.-float(i)/n)); p+=du; hh+=dh; }
  return 1.-clamp(s,0.,1.); }
/* one lay of the maps (weight w): where the view ray lands, then colour, normal, occlusion, roughness, self-shadow and puddle there */
struct MMS{ vec3 alb; vec3 n; float ao; float ro; float sh; float wet; float h; vec2 mg; };
void mmLay(inout MMS S,float w,vec2 uv,vec2 gx,vec2 gy,vec3 T,vec3 B,vec3 Ng,vec3 V,vec3 L){
  mmGX=gx; mmGY=gy; float lod=log2(max(length(gx),length(gy))*uTex.z+1e-8);
  mmLod=lod; mmPx=max(min(length(gx),length(gy))*uTex.z,1e-4); mmFk=1.-smoothstep(uTex.w,uTex.w+1.5,lod); mmDep=uTex.x*mmFk;   /* the relief fades out where the height map is seen small */
  vec3 Vt=normalize(vec3(dot(V,T),dot(V,B),max(dot(V,Ng),1e-3)));
  float dh; vec2 t=mmPom(uv,Vt,dh);
  vec4 a4=textureGrad(uTAlb,t,gx,gy), n4=textureGrad(uTNrm,t,gx,gy); vec3 a=a4.rgb, tn=n4.xyz*2.-1.; vec2 m2;
  if(uFast2.x>.5) m2=vec2(n4.a,a4.a); else m2=textureGrad(uTOrh,t,gx,gy).rg;   /* occlusion and roughness ride in the fourth channels: one read fewer */
  tn.xy*=uTex.y; float sh=1.;
  if(uPom.w>0.&&uPom.x>1.5){ vec3 Lt=normalize(vec3(dot(L,T),dot(L,B),dot(L,Ng))); if(Lt.z>0.) sh=mmPomSh(t,1.-dh,Lt); }
  float wet=uWet.x>0.?smoothstep(1.-uWet.x-.012,1.-uWet.x+.002,dh):0.;
  if(uSurf2.z<0.) S.mg+=textureGrad(uTOrh,t,gx,gy).ba*w;                  /* a texture with its own metal and glow maps */
  a*=uTint*(1.-min(.55,(1.-m2.r)*uCav));                              /* crevices a little darker, as scanned textures have them */
  S.alb+=a*w; S.n+=normalize(T*tn.x+B*tn.y+Ng*tn.z)*w; S.ao+=clamp(1.-(1.-m2.r)*uWet.w,0.,1.)*w; S.ro+=m2.g*w; S.sh+=sh*w; S.wet+=wet*w; S.h+=(1.-dh)*w; }
`;
const light = `
uniform samplerCube uEnv,uIrr; uniform float uEnvLod,uEnvI; uniform vec2 uEnvR;
uniform vec3 uKeyD,uKeyC; uniform float uKeySpec;
uniform sampler2DShadow uSh; uniform mat4 uShM; uniform vec4 uShP;
vec3 mmRot(vec3 d){ return vec3(d.x*uEnvR.x-d.z*uEnvR.y,d.y,d.x*uEnvR.y+d.z*uEnvR.x); }
vec3 mmEnv(vec3 d,float rough){ return textureLod(uEnv,mmRot(d),rough*uEnvLod).rgb*uEnvI; }
vec3 mmIrr(vec3 n){ return texture(uIrr,mmRot(n)).rgb*uEnvI; }
/* the key light's shadow: uShP = on, one texel, softness in texels, bias along the normal */
${MM_PLUS_GLSL.gobo}${MM_PHYS_GLSL.light}float mmShadow0(vec3 P,vec3 N){ if(uShP.x<.5) return 1.;
  vec4 s=uShM*vec4(P+N*uShP.w,1.); vec3 q=s.xyz/s.w*.5+.5; if(q.x<0.||q.x>1.||q.y<0.||q.y>1.||q.z>1.) return 1.;
  const vec2 pk[12]=vec2[12](vec2(-.326,-.406),vec2(-.840,-.074),vec2(-.696,.457),vec2(-.203,.621),vec2(.962,-.195),vec2(.473,-.480),
    vec2(.519,.767),vec2(.185,-.893),vec2(.507,.064),vec2(.896,.412),vec2(-.322,-.933),vec2(-.792,-.598));
  float lit=0., r=uShP.y*uShP.z, zc=q.z-.0012;
  if(uFast.x>.5){ /* four of the twelve, far apart, first: all lit or all dark settles it; in between, the other eight make the same sum as before */
    lit=texture(uSh,vec3(q.xy+pk[1]*r,zc))+texture(uSh,vec3(q.xy+pk[4]*r,zc))+texture(uSh,vec3(q.xy+pk[6]*r,zc))+texture(uSh,vec3(q.xy+pk[10]*r,zc));
    if(lit<=0.||lit>=4.) return lit*.25;
    for(int i=0;i<12;i++){ if(i==1||i==4||i==6||i==10) continue; lit+=texture(uSh,vec3(q.xy+pk[i]*r,zc)); }
    return lit/12.; }
  for(int i=0;i<12;i++) lit+=texture(uSh,vec3(q.xy+pk[i]*r,zc)); return lit/12.; }
float mmShadow(vec3 P,vec3 N){ return mmShadow0(P,N)*mmGo(P); }
`;
const ground = `
uniform vec4 uGndC,uGndP;
vec3 mmEnvP(vec3 P,vec3 d,float r){ vec3 e=mmEnv(d,r); if(uGndC.a<.5||d.y>-.004) return e;
  vec2 q=P.xz+d.xz*(max(P.y,0.)/-d.y); float R=length(q), k=smoothstep(uGndP.x,uGndP.x*.3,R)*smoothstep(0.,.04+r*.7,-d.y); if(k<=0.) return e;
  float sh=1.; if(uShP.x>.5){ vec4 s=uShM*vec4(q.x,.012,q.y,1.); vec3 v=s.xyz/s.w*.5+.5; if(v.x>0.&&v.x<1.&&v.y>0.&&v.y<1.&&v.z<1.) sh=texture(uSh,vec3(v.xy,v.z-.0012)); }
  float oc=1.-.6*exp(-R*R*1.6); return mix(e,uGndC.rgb*(mmIrr(vec3(0.,1.,0.))*oc+uKeyC*max(uKeyD.y,0.)*sh*.3183099),k); }
`;
const brdf = `
float mmD(float a,float nh){ float a2=a*a, d=nh*nh*(a2-1.)+1.; return a2/(3.14159265*d*d+1e-7); }
float mmVis(float a,float nv,float nl){ float a2=a*a, gv=nl*sqrt(nv*nv*(1.-a2)+a2), gl=nv*sqrt(nl*nl*(1.-a2)+a2); return .5/max(gv+gl,1e-5); }
float mmDa(float at,float ab,float th,float bh,float nh){ float a2=at*ab; vec3 v=vec3(ab*th,at*bh,a2*nh); float w=a2/max(dot(v,v),1e-7);
  return min(a2*w*w*.3183099,1e4); }
float mmVa(float at,float ab,float tv,float bv,float tl,float bl,float nv,float nl){
  float lv=nl*length(vec3(at*tv,ab*bv,nv)), ll=nv*length(vec3(at*tl,ab*bl,nl)); return min(.5/max(lv+ll,1e-5),10.); }
vec2 mmDfg(float r,float nv){ const vec4 c0=vec4(-1.,-.0275,-.572,.022), c1=vec4(1.,.0425,1.04,-.04); vec4 q=r*c0+c1;
  float a=min(q.x*q.x,exp2(-9.28*nv))*q.x+q.y; return vec2(-1.04,1.04)*a+q.zw; }
float mmDc(float r,float nh){ float inv=1./max(r*r,1e-3), s2=max(1.-nh*nh,.0078125); return (2.+inv)*pow(s2,inv*.5)/6.2831853; }
float mmVn(float nv,float nl){ return clamp(1./(4.*(nl+nv-nl*nv)),0.,1.); }
/* a thin film: how much of each colour a film this thick (nanometres) reflects at this angle (two reflections half a wave apart) */
vec3 mmFilm(float c,float nm){ float ct=sqrt(1.-(1.-c*c)/1.7689); vec3 ph=16.7133*nm*ct/vec3(650.,532.,450.); return .5-.5*cos(ph); }
`;
const vary = 'vec3 vP,vN,vO,vNo; ';
const vs = head + `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec2 aUv; layout(location=3) in vec4 aT;
uniform mat4 uVP,uM; out ${vary}out vec4 vT; out vec2 vUv;${MM_PLUS_GLSL.move}invariant gl_Position;
void main(){ vec3 p=aP, n=aN; if(uMv.x>.5) mmMove(p,n,aT.xyz); vec4 w=uM*vec4(p,1.); vP=w.xyz; mat3 m=mat3(uM); vN=m*n; vNo=aN; vT=vec4(m*aT.xyz,aT.w); vUv=aUv; vO=uMv.w>.5?aO:aP; gl_Position=uVP*w; }`;
const fs = head + `in ${vary}in vec4 vT; in vec2 vUv; out vec4 o;
uniform mat4 uVP,uM; uniform vec3 uEye; uniform vec2 uRes; uniform vec4 uMap;
uniform vec3 uBase,uBase2; uniform vec4 uSurf,uSurf2,uCoat,uSheen,uSss,uTrans,uAbsorb,uEmit,uFx;
uniform int uTexOn,uBackOn,uOut; uniform sampler2D uBack; uniform float uExpo;
${noise}${pattern}${pom}${light}${ground}${brdf}${MM_LOOK_GLSL.mat}${MM_EXTRA_GLSL.mat}${MM_MORE_GLSL.mat}${MM_PLUS_GLSL.mat}${MM_PLUS_GLSL.lay}
vec3 mmBump(vec3 N,float h){ vec3 dx=dFdx(vP), dy=dFdy(vP); float hx=dFdx(h), hy=dFdy(h);
  vec3 r1=cross(dy,N), r2=cross(N,dx); float det=dot(dx,r1); vec3 g=sign(det)*(hx*r1+hy*r2); return normalize(abs(det)*N-g); }
/* Fresnel, with the thin film's colours mixed in when the material has one */
vec3 mmFr(vec3 f0,float c){ vec3 F=f0+(1.-f0)*pow(1.-c,5.);
  if(uFx.y>0.&&LK_FILM) return mix(F,mmFilmC(F,f0,c,mmNm),mmFy);
  if(uFx.y>0.) F=mix(F,mmFilm(c,mmNm)*(.45+.55*pow(1.-c,3.)),mmFy); return F; }
/* light that went through the shape: in at the front (bent by ior), out at the back (bent again, or bounced inside if it cannot leave) */
vec3 mmThrough(vec3 N,vec3 V,float ior,float rough,out float d){
  d=.03; if(uAbsorb.a>.5) return mmEnvP(vP,-V,rough);
  vec3 t1=refract(-V,N,1./ior), N2=-N;
  if(uBackOn==1){ vec4 bk=texture(uBack,gl_FragCoord.xy/uRes); float df=length(uEye-vP);
    if(bk.a>0.){ d=max(bk.a-df,.03); N2=normalize(bk.xyz);
      vec4 c2=uVP*vec4(vP+t1*d,1.); vec4 b2=texture(uBack,c2.xy/c2.w*.5+.5); if(b2.a>0.) N2=normalize(b2.xyz); } }
  vec3 t2=refract(t1,-N2,ior); if(dot(t2,t2)<.01) t2=reflect(t1,-N2);
  return mmEnvP(vP+t1*d,t2,rough); }
/* a direction lying in the surface, as near to d as the surface allows */
vec3 mmFlatT(vec3 d,vec3 N){ vec3 t=d-N*dot(d,N); return t*inversesqrt(max(dot(t,t),1e-8)); }
void main(){
  vec3 V=normalize(uEye-vP); float side=gl_FrontFacing?1.:-1.; vec3 Ng=normalize(vN)*side;
  vec3 T0=normalize(vT.xyz-Ng*dot(vT.xyz,Ng)), B0=cross(Ng,T0)*vT.w*side;
  /* uMap = repeats along u, along v, tiles a metre, 1 when laid from three sides. From three sides: the shape's own x, y and z planes, each the
     right way round for the side it is seen from; the weights keep one lay nearly everywhere and blend only close to where two are equal. */
  bool tri=uMap.w>.5; vec2 uvm=vUv*uMap.xy, gmx=dFdx(uvm), gmy=dFdy(uvm);
  vec3 No=normalize(vNo)*side, sg=vec3(No.x<0.?-1.:1.,No.y<0.?-1.:1.,No.z<0.?-1.:1.), an=abs(No);
  vec3 tw=clamp((an-(max(an.x,max(an.y,an.z))-.14))/.14,0.,1.); tw/=tw.x+tw.y+tw.z;
  float km=uMap.z; vec3 dOx=dFdx(vO)*km, dOy=dFdy(vO)*km, Oq=vO*km;
  vec2 pX=vec2(-sg.x*Oq.z,Oq.y)+.37, pY=vec2(Oq.x,-sg.y*Oq.z)+.71, pZ=vec2(sg.z*Oq.x,Oq.y);
  mat3 M3=mat3(uM);
  vec3 TX=mmFlatT(M3*vec3(0.,0.,-sg.x),Ng), BX=mmFlatT(M3*vec3(0.,1.,0.),Ng), TY=mmFlatT(M3*vec3(1.,0.,0.),Ng), BY=mmFlatT(M3*vec3(0.,0.,-sg.y),Ng);
  vec3 TZ=mmFlatT(M3*vec3(sg.z,0.,0.),Ng), BZ=BX;
  MMPat pt=mmPat0();
  if(uTexOn!=1&&uPat!=0){
    if(mmFlat()){ float n3=uPatF.w>0.?mmN(vO*uPatP.x*uPatF.w):.5;
      if(!tri) pt=mmPat2(uvm,n3);
      else { MMPat a=mmPat2(pX,n3), b=mmPat2(pY,n3), c=mmPat2(pZ,n3);
        pt.h=a.h*tw.x+b.h*tw.y+c.h*tw.z; pt.m=a.m*tw.x+b.m*tw.y+c.m*tw.z; pt.v=a.v*tw.x+b.v*tw.y+c.v*tw.z;
        pt.t=tw.x>tw.y&&tw.x>tw.z?a.t:tw.y>tw.z?b.t:c.t; T0=mmFlatT(TX*tw.x+TY*tw.y+TZ*tw.z,Ng); B0=cross(Ng,T0); } }
    else pt=mmPattern(vO); }
  float hole=0.; if(LK_HOLE&&uTexOn!=1){ hole=pt.m; pt.m=0.; if(hole>.98) discard; }
  vec3 base=mix(uBase,uBase2,pt.m)*pt.v; float rough=mix(uSurf.y,uSurf2.x,pt.m), metal=mix(uSurf.x,uSurf2.y,pt.m), ao=1., psh=1., wet=0.; vec3 N=Ng;
  float gz=smoothstep(.03,.32,dot(Ng,V)); /* bumps fade out towards the silhouette, where a bump worked out from screen neighbours goes wild */
  vec3 hot=vec3(0.);
  if(uTexOn==1){ /* the baked maps */
    MMS S; S.alb=vec3(0.); S.n=vec3(0.); S.ao=0.; S.ro=0.; S.sh=0.; S.wet=0.; S.h=0.; S.mg=vec2(0.);
    if(!tri) mmLayR(S,1.,uvm,gmx,gmy,T0,B0,Ng,V,uKeyD);
    else {
      if(LK_HJOIN){ vec3 t2=clamp((an-(max(an.x,max(an.y,an.z))-.24))/.24,0.,1.);   /* where two lays meet the higher one shows: stones stay whole */
        if(max(t2.x,max(t2.y,t2.z))>=1.&&t2.x+t2.y+t2.z>1.001){ vec3 hh=vec3(-9.); if(t2.x>0.) hh.x=t2.x*1.5+textureGrad(uTH,pX,dOx.zy,dOy.zy).r; if(t2.y>0.) hh.y=t2.y*1.5+textureGrad(uTH,pY,dOx.xz,dOy.xz).r;
          if(t2.z>0.) hh.z=t2.z*1.5+textureGrad(uTH,pZ,dOx.xy,dOy.xy).r; tw=max(hh-(max(hh.x,max(hh.y,hh.z))-.2),0.)*step(1e-5,t2)*min(t2*8.,1.); tw/=max(tw.x+tw.y+tw.z,1e-5); } }
      if(tw.x>0.) mmLayR(S,tw.x,pX,vec2(-sg.x*dOx.z,dOx.y),vec2(-sg.x*dOy.z,dOy.y),TX,BX,Ng,V,uKeyD);
      if(tw.y>0.) mmLayR(S,tw.y,pY,vec2(dOx.x,-sg.y*dOx.z),vec2(dOy.x,-sg.y*dOy.z),TY,BY,Ng,V,uKeyD);
      if(tw.z>0.) mmLayR(S,tw.z,pZ,vec2(sg.z*dOx.x,dOx.y),vec2(sg.z*dOy.x,dOy.y),TZ,BZ,Ng,V,uKeyD); }
    base=S.alb; rough=clamp(S.ro,.03,1.); psh=S.sh; wet=S.wet; metal=uSurf2.z<0.?S.mg.x:uSurf2.z; N=normalize(S.n); mmHh=S.h;
    if(LK_HOLE){ hole=1.-smoothstep(uLkC.x*.5-.08,uLkC.x*.5+.08,textureGrad(uTH,uvm,gmx,gmy).r); if(hole>.98) discard; }
    ao=mix(S.ao,1.,uSss.a*.7);                                   /* light under the surface fills the hollows (snow, wax, marble) */
    hot=uSurf2.z<0.?base*S.mg.y*1.6:base*smoothstep(.03,.15,base.r-base.b*2.)*3.;            /* where the colour map itself is red-hot */
    /* a fine grain that only shows close up, where the maps run out of detail (rough surfaces only) */
    float px=max(length(dFdx(vP)),length(dFdy(vP))), gk=uWet.z*smoothstep(.0007,.00025,px)*smoothstep(.25,.7,rough)*(1.-wet);
    float gn=mmN(vO*900.)*.65+mmN(vO*2300.)*.35*smoothstep(.0003,.0001,px);
    if(uWet.z>0.){ N=normalize(mix(N,mmBump(N,gn*.00045*gk),gz)); base*=1.+(gn-.5)*.22*gk; }
    /* water: puddles in the low parts lie flat, dark and smooth; rain darkens and smooths everything a little */
    N=normalize(mix(N,Ng,wet)); base*=mix(1.,.6,uWet.y)*mix(1.,.42,wet); rough=mix(rough*mix(1.,.45,uWet.y),.03,wet); }
  if(uTexOn!=1&&uPat!=0&&uFx.w>0.) N=normalize(mix(Ng,mmBump(Ng,pt.h*uFx.w*.03),gz));
${MM_MORE_GLSL.first}${MM_PLUS_GLSL.first}
  if(LK_VARY) base*=1.+uLkA.z*(mmN(vO*1.25+3.)*.6+mmN(vO*2.9+8.)*.4-.5)*vec3(.62,.56,.46);
  if(LK_SKIN){ float px=max(length(dFdx(vO)),length(dFdy(vO))), k=1.-smoothstep(.004,.014,px); if(k>0.){ float po=smoothstep(.62,.9,mmN(vO*150.));   /* pores, and skin that is oilier in places */
      N=normalize(mix(N,mmBump(N,-po*.0013*k),gz)); rough*=1.+.35*po*k; } rough*=.82+.4*mmN(vO*4.+2.); }
  if(LK_WEAR) mmWear(vO,vUv,uTexOn==1?clamp(ao,0.,1.):pt.h,ao,Ng.y,base,rough,metal);
  float smC=0.; if(LK_SMUDGE){ vec3 sm=mmSmudge(vO,abs(vNo),Ng.y)*uLkA.y; smC=sm.x; rough+=(sm.x+sm.y*.12)*(1.-rough); if(uTrans.x<=0.){ base=mix(base,vec3(.42,.4,.37),sm.z*.16); metal*=1.-.16*sm.z; rough=mix(rough,.8,sm.z*.12); } }
${MM_EXTRA_GLSL.main}${MM_MORE_GLSL.under}
  vec3 Nb=N; if(dot(pt.n,pt.n)>0.) Nb=normalize(N+(T0*pt.n.x+B0*pt.n.y)*gz);
  rough=clamp(rough,.02,1.);
  vec3 ao3=vec3(ao); float fine=uCoat.z;                        /* 1: the finer light sums below */
  if(fine>.5){ vec3 nx=dFdx(Nb), ny=dFdy(Nb); float va=min((dot(nx,nx)+dot(ny,ny))*.25,.12);   /* a normal that turns within a pixel widens the highlight: less sparkle */
    rough=sqrt(sqrt(min(rough*rough*rough*rough+va*va*4.,1.)));
    ao3=max(ao3,((ao*(2.0404*base-.3324)+(.6417-4.7951*base))*ao+(2.7552*base+.6903))*ao); }   /* light bounced about in a hollow keeps its colour */
  float a=max(rough*rough,.0015), nv=max(dot(Nb,V),1e-4);
  vec3 f0=mix(vec3(uSurf.z*uSurf.w),base,metal), dif=base*(1.-metal); float trans=uTrans.x*(1.-metal)*bare;
  vec3 L=uKeyD, H=normalize(L+V); float nl=max(dot(Nb,L),0.), nh=max(dot(Nb,H),0.), vh=max(dot(V,H),0.);
  float sh=(uFast2.w>.5?smoothstep(-.12-.6*uSss.a,.2+.15*uSss.a,dot(Ng,L))*mmGo(vP):mmShadow(vP,Ng))*psh;   /* a shape with no hollows cannot shadow itself: no reads */ vec3 E=uKeyC*nl*sh, Fh=mmFr(f0,vh), Fv=mmFr(f0,nv);
  vec3 T=T0, B=B0; if(pt.t>.5){ T=B0; B=-T0; }
  /* how thick the shape is behind this pixel (for light under the surface and for tinting what comes through) */
  float thick=.03; if(uBackOn==1){ vec4 bk=texture(uBack,gl_FragCoord.xy/uRes); if(bk.a>0.) thick=max(bk.a-length(uEye-vP),.03); }
  /* key light: highlight (only for a small, sharp light: a soft box is in the environment cube already) and body colour */
  vec3 spec=vec3(0.);
  if(uKeySpec>0.){ if(abs(uFx.x)>.01){ float at=max(a*(1.+uFx.x),.0015), ab=max(a*(1.-uFx.x),.0015);
      spec=Fh*mmDa(at,ab,dot(T,H),dot(B,H),nh)*mmVa(at,ab,dot(T,V),dot(B,V),dot(T,L),dot(B,L),nv,nl); }
    else spec=Fh*mmD(a,nh)*mmVis(a,nv,nl); }
  float kd=1.-max(Fv.r,max(Fv.g,Fv.b));
  vec3 body=E*dif*.3183099*kd*(LK_ROUGH?mmRough(rough,nl,nv,dot(L,V)):1.)+dif*mmIrr(Nb)*ao3*kd;
  /* light under the surface: wraps past the shadow line and shines through thin parts */
  if(uSss.a>0.){ float w=uSss.a*(1.-metal)*bare; float wrap=max((dot(Nb,L)+.6)/1.6,0.);
    vec3 thru=uSss.rgb*exp(-thick*2.2*(1.05-uSss.rgb));
    if(LK_SKIN){ vec3 ws=vec3(.5,.2,.12), wl=max((vec3(dot(mix(Nb,Ng,.6),L),dot(mix(Nb,Ng,.25),L),dot(Nb,L))+ws)/(1.+ws),0.); wl*=mix(wl,vec3(1.),.35);   /* red light travels furthest in skin: a warm edge to every shadow */
      body=mix(body,dif*kd*(uKeyC*psh*(uFast2.w>.5?1.:mix(sh,1.,.25))*wl*.3183099+mmIrr(normalize(mix(Nb,Ng,.5)))*mix(vec3(ao),vec3(1.),vec3(.45,.15,.1))),w); }
    else body=mix(body,dif*kd*(uKeyC*sh*mix(nl,wrap,.7)*.3183099*mix(vec3(1.),uSss.rgb,.35*(1.-nl))+mmIrr(Nb)*ao),w);
    body+=w*dif*thru*(uKeyC*(max(dot(-Nb,L),0.)*.5+.5*pow(max(dot(V,-L),0.),3.))*.3183099+mmIrr(-Nb)*.45); }
  vec3 col=body;
  /* see-through: what is behind, bent, tinted by the distance inside; colours split a little in gems */
  if(trans>0.){ float d; vec3 tc;
    if(uTrans.w>0.){ float k=.012*uTrans.w; tc.r=mmThrough(Nb,V,uTrans.y*(1.-k),rough,d).r; tc.b=mmThrough(Nb,V,uTrans.y*(1.+k),rough,d).b;
      tc.g=mmThrough(Nb,V,uTrans.y,rough,d).g; }
    else tc=mmThrough(Nb,V,uTrans.y,rough,d);
    tc*=pow(max(uAbsorb.rgb,vec3(1e-4)),vec3(d/max(uTrans.z,.01)))*base;
    col=mix(col,tc*(1.-Fv),trans); }
  /* reflections of the room, bent along the brushing where there is any */
  vec3 Nr=Nb; if(abs(uFx.x)>.01){ vec3 ad=uFx.x>=0.?B:T, at2=cross(ad,V), an2=cross(at2,ad);
    Nr=normalize(mix(Nb,an2,abs(uFx.x)*clamp(5.*rough,0.,1.))); }
  vec2 dfg=mmDfg(rough,nv); vec3 Fe=uFx.y>0.?mix(f0*dfg.x+dfg.y,Fv,mmFy):f0*dfg.x+dfg.y;
  float so=clamp(pow(nv+ao,exp2(-16.*rough-1.))-1.+ao,0.,1.);
  vec3 Rr=reflect(-V,Nr);
  if(fine>.5){ vec3 ms=1.+f0*(1./max(dfg.x+dfg.y,.2)-1.); Fe*=ms; spec*=ms;   /* rough metal: the light that bounces twice is put back */
    float hz=clamp(1.+1.3*dot(Rr,Ng),0.,1.); so*=hz*hz; }                     /* no reflection from below the surface */
${MM_MORE_GLSL.lobe}
  col+=eR*Fe*so+E*spec*uKeySpec;${MM_MORE_GLSL.hair}${MM_PLUS_GLSL.kinds}
  /* cloth sheen */
  if(uSheen.r+uSheen.g+uSheen.b>0.) col+=(E*uSheen.rgb*mmDc(clamp(uSheen.a,.07,1.),nh)*mmVn(nv,nl)+mmIrr(Nb)*uSheen.rgb*pow(1.-nv,3.)*.7*ao)*(1.-wet)*bare;
  /* clear coat: its own sharp reflection on the smooth top surface; what is underneath loses that much light */
  if(uCoat.x>0.){ float cR=min(uCoat.y+smC,1.), ca=max(cR*cR,.0015), cv=max(dot(N,V),1e-4), cl=max(dot(N,L),0.), ch=max(dot(N,H),0.);
    float Fc=(.04+.96*pow(1.-vh,5.))*uCoat.x*bare, Fce=(.04+.96*pow(1.-cv,5.))*uCoat.x*bare;
    col=col*(1.-Fce)+uKeyC*cl*sh*Fc*mmD(ca,ch)*mmVis(ca,cv,cl)*uKeySpec+mmEnvP(vP,reflect(-V,N),cR)*Fce; }
  if(LK_GLINT) col+=bare*uKeyC*sh*smoothstep(0.,.15,nl)*uLkB.w*mmGlint(vO,Ng,H)*mix(vec3(1.),base*1.5,metal*.7+.2);
  /* glow: uEmit.a 0 all over, 1 in the pattern's cracks, 2 where the second colour is not. Under baked maps a masked glow follows the map's
     own hot colours instead (lava), as strong as the material's glow. */
  vec3 lum=uTexOn==1&&uEmit.a>.5?hot*(uSurf2.z<0.?uEmit.rgb:vec3(dot(uEmit.rgb,vec3(.5)))):uEmit.rgb*(uEmit.a<.5?1.:uEmit.a<1.5?pt.e:1.-pt.m); if(LK_FLOW) lum*=mmFlow(vO,uPatP.w); lum*=bare; col+=lum;${MM_PLUS_GLSL.glow}${MM_PHYS_GLSL.shape}${MM_MORE_GLSL.over}${MM_EXTRA_GLSL.end}
  if(uOut==1){ col*=uExpo; col=clamp((col*(2.51*col+.03))/(col*(2.43*col+.59)+.14),0.,1.); col=pow(col,vec3(1./2.2)); }
  if(uFast2.z>.5) col=vec3(mmIt);                               /* for measuring: the picture is the number of relief steps taken */
  o=vec4(col,uOut==1?1.:1.+max(lum.r,max(lum.g,lum.b))); if(LK_HOLE&&hole>0.) o.a=1.-hole;${MM_MORE_GLSL.out} }`;
const floorFs = head + `in vec3 vP; out vec4 o; uniform vec3 uEye,uFloorC; uniform vec4 uObj,uFloorP; uniform int uBgMode; uniform vec3 uBgC,uGlowC; uniform vec4 uGndP; uniform samplerCube uSky;
${light}
vec3 mmBg(vec3 d){ return uBgMode==0?texture(uSky,mmRot(d)).rgb*uEnvI:uBgMode==1?uBgC*(.55+.45*smoothstep(-.3,.6,d.y)):mmEnv(d,uFloorP.y); }
void main(){ vec3 V=normalize(uEye-vP), N=vec3(0.,1.,0.); float sh=mix(1.,mmShadow(vP,N),uFloorP.w), nl=max(uKeyD.y,0.);
  vec3 D=uObj.xyz-vP; float d=length(D); float occ=clamp(uObj.w*uObj.w/max(d*d,1e-3),0.,1.)*max(D.y/d,0.);
  float ao=1.-uFloorP.z*occ; vec3 col=uFloorC*(uGlowC*occ*1.6+mmIrr(N)*ao+uKeyC*nl*sh*.3183099);
  float fr=.04+.96*pow(1.-max(V.y,0.),5.); col+=mmEnv(reflect(-V,N),.6)*fr*.3*ao;
  float k=smoothstep(uFloorP.x,uFloorP.x*.3,length(vP.xz-uObj.xz)); o=vec4(mix(mmBg(-V),col,k),1.); }`;
const floorVs = head + `layout(location=0) in vec2 aPos; uniform mat4 uVP; uniform vec4 uObj; uniform float uSize; out vec3 vP;
void main(){ vP=vec3(aPos.x*uSize+uObj.x,0.,aPos.y*uSize+uObj.z); gl_Position=uVP*vec4(vP,1.); }`;
const bgFs = head + `uniform samplerCube uSky; in vec2 vUv; out vec4 o; uniform mat4 uIVP; uniform vec3 uEye,uBgC; uniform int uBgMode; uniform float uBgBlur;
${light}
void main(){ vec4 p=uIVP*vec4(vUv*2.-1.,1.,1.); vec3 d=normalize(p.xyz/p.w-uEye);
  o=vec4(uBgMode==0?texture(uSky,mmRot(d)).rgb*uEnvI:uBgMode==1?uBgC*(.55+.45*smoothstep(-.3,.6,d.y)):mmEnv(d,uBgBlur),1.); }`;
const backFs = head + `in ${vary}in vec4 vT; in vec2 vUv; out vec4 o; uniform vec3 uEye;
void main(){ o=vec4(normalize(vN),length(uEye-vP)); }`;
const depthFs = head + `in ${vary}in vec4 vT; in vec2 vUv; out vec4 o; void main(){ o=vec4(1.); }`;
const K = MM_LOOK_GLSL, fzHead = head + 'uniform int uTexOn; uniform vec4 uMap,uFz,uSheen,uSurf2; uniform vec3 uEye,uBase,uBase2;\n' + noise + pattern;
const gl0 = (a, b) => K.mat.slice(K.mat.indexOf(a), K.mat.indexOf(b));
const look = { floorFs: floorFs.slice(0, floorFs.indexOf('void main')).replace('uniform int uBgMode;', 'uniform int uBgMode; const int uKind=0;').replace(light, noise + light + gl0('/* one size of glitter', '/* glow that moves')) + K.floor,
shellVs: head + K.shellVs, shellFs: fzHead + 'in vec3 vP,vN,vO,vNo; in vec2 vUv; in float vH; out vec4 o; uniform sampler2D uTAlb; uniform vec3 uTint;\n' + light + K.shellFs,
holeFs: fzHead + 'in vec4 vT; in vec2 vUv; out vec4 o; uniform sampler2D uTH;\n' + K.holeFs, lmapVs: head + K.lmapVs, lmapFs: head + K.lmapFs, splatVs: head + K.splatVs, splatFs: head + K.splatFs };
return { look, head, noise, pattern, pom, light, brdf, vs, fs, floorVs, floorFs, bgFs, backFs, depthFs, lib: noise + pattern + pom + light + brdf };
})();
const PE_MATINFO = (() => {
const STYLES = ['modern', 'traditional', 'rustic', 'industrial', 'commercial', 'luxury', 'farm', 'medieval', 'desert', 'tropical', 'military', 'scifi', 'play'];
const PTG_REAL = { road: [p => p.lanes * 3.5, 12], zebra: [6, 10], parking: [p => p.stalls * 2.5, 12], snowroad: [p => p.lanes * 3.5, 60], manhole: [p => .3 / p.radius, 15], rail: [p => p.sleepers * .6, 180], dirt: [3, 80], gravel: [p => p.size * .03, 15], cobble: [p => p.count * .1, 18],
pavers: [p => p.units * .1, 6], hex: [p => ({ large: 1.6, medium: 1.2, small: .5 })[p.size], 5], slabs: [p => p.slabs * .6, 10], tactile: [p => p.slabs * .4, 5], grasspave: [p => p.cells * .1, 40], planks: [p => p.boards * .14, 8], tiles: [p => p.tiles * .2, 2], brickwall: [p => p.bricks * .225, 10], wall: [p => p.count * .22, 35],
roof: [p => p.cols * .22, 45], shingles: [p => p.tabs * .333, 6], corrugated: [p => p.waves * .076, 18], plate: [p => p.lugs * .035, 2], grating: [p => p.bars * .03, 30], scifi: [2, 25], mud: [p => p.plates * .1, 20], sand: [p => p.ripples * .07, 12], cliff: [4, 200], mudroad: [3, 90], parquet: [p => p.units * .07, 1], pebbles: [p => p.count * .035, 14],
cmu: [p => p.blocks * .4, 8], slate: [p => p.cols * .25, 8], stucco: [1.5, 4], ice: [2, 8], footpath: [2, 25], ploughed: [p => p.rows * .3, 120], formwork: [p => p.boards * .15, 5], logs: [p => p.logs * .25, 90], rivets: [p => p.plates * .8, 10], rocky: [1.5, 50], clay: [2, 25], trampled: [1.2, 40], lawn: [1, 30], meadow: [1.5, 60],
savanna: [1.5, 50], patchy: [2, 35], grassrocks: [2, 80], wetbeach: [2, 15], dunes: [8, 300], sandprints: [1.6, 25], seaweed: [1.5, 25], desertpave: [.8, 15], powder: [2, 40], snowprints: [1.6, 90], sastrugi: [3, 90], melting: [2, 45], skitracks: [2, 40], frozenleaves: [.6, 5], glacier: [6, 250], hoarfrost: [.3, 6], blackice: [2.5, 5], rink: [4, 1],
lilypads: [1.5, 8], duckweed: [.5, 3], peatbog: [2, 90], reedbed: [1.5, 60], swamproots: [2, 120], leaflitter: [.8, 20], pineneedles: [.4, 10], treeroots: [1.5, 100], mosscarpet: [.6, 25], mulch: [.6, 22], tramtrack: [2.9, 30], speedbump: [3, 70], brickroad: [p => p.units * .1, 10], gravelroad: [3.5, 70], concreteroad: [p => p.slabs * 3, 8],
flagstone: [p => p.count * .35, 14], ashlar: [p => p.rows * .3, 20], perforated: [p => p.holes * .012, 2], welded: [p => p.panels * .6, 4], circuit: [.12, 1], hazard: [1.5, 2], tyre: [.3, 9], carpet: [.8, 6], terrazzo: [1, .4], marble: [p => p.tiles > 1 ? p.tiles * .6 : 1.5, .6], mosaic: [p => p.tiles * .02, 1.5], floorboards: [p => p.boards * .12, 2],
rubberfloor: [p => p.studs * .05, 2.5], burlap: [p => p.threads * ({ jute: .0025, canvas: .0016, wool: .002, denim: .001 })[p.cloth], .8], leather: [.25, .6], quilted: [p => p.size * .12, 18], lava: [3, 120], rockface: [4, 220], scoria: [.6, 25], crystals: [.4, 60], seafloor: [2, 90], scales: [p => p.rows * .05, 6], bark: [.8, 35],
honeycomb: [p => ({ large: .06, medium: .08, small: .1 })[p.size], 6], organic: [.8, 25], chippedpaint: [1, 1.5], fancobble: [p => p.fans * .6, 14], interlock: [p => p.units * .2, 6], thatch: [1.6, 60], siding: [p => p.boards * ({ clap: .12, shake: .15, batten: .28 })[p.style], 14], facade: [p => p.floors * 3.5, 120], mossycliff: [4, 220], moon: [20, 900],
granite: [.6, .2], travertine: [p => p.tiles > 1 ? p.tiles * .6 : 1.5, 1], plaid: [p => p.repeat * .15, .7], wicker: [p => p.strands * .014, 6], fracturedice: [1.2, 8],
rigwire: [.024, 1.2], rigstrip: [.06, 1.8], rigcord: [.045, 2.6], rigpara: [.032, 2], rigstipple: [.03, .8], rigchecker: [.03, .9], rigrubber: [.04, 2.2], righex: [.12, 9], rigsocket: [.12, 10], rigflush: [.12, 3], rigslats: [.16, 16], riglouvre: [.16, 11], righoles: [.06, 3.5], rigslots: [.096, 4], rigfins: [.06, 12], rigrail: [.06, 5],
rigbraid: [.048, 7], rigcables: [.06, 11], rigbellows: [.08, 9], righatch: [1.2, 12], rigmachine: [4, 260], rigwindows: [24, 220], rigarmour: [8, 160], rigpipes: [2, 170], righangar: [6, 240], rigcarapace: [.12, 6], rigsinew: [.08, 4], rigflesh: [.1, 5], rigbone: [.08, 2], rigspines: [.04, 5], rigsuckers: [.12, 7],
rigscroll: [.08, .5], rigrunes: [.09, 1.2], rigblade: [.05, 2.4], rigblued: [.05, .015], rigphos: [.05, .06], rigceramic: [.05, .05], rigwear: [.5, .4] };
const PAT = { none: [[1, 1], [1, 1], 0], brushed: [[.3, .3], [2, 2], .3], pitted: [[.11, .11], [6, 6], 2.5], patches: [[.45, .45], [3, 3], 1.5], spangle: [[.11, .11], [6, 6], 1.2], speckle: [[.16, .16], [6, 6], 1.5], brick: [[.675, .45], [2, 3], 10], veins: [[.5, .5], [3, 3], .5],
strata: [[.4, .4], [3, 3], 10], wood: [[.2, .6], [3, 2], .8], tiles: [[.8, .8], [1, 1], 2], weave: [[.05, .05], [5, 5], .7], fuzz: [[.09, .09], [4, 4], 3], leather: [[.06, .06], [6, 6], .6], flakes: [[.1, .1], [2, 2], 0], carbon: [[.056, .056], [6, 6], .3], cracks: [[.45, .45], [3, 3], 15], grains: [[.14, .14], [6, 6], 4],
bark: [[.4, .4], [2, 2], 25], ripples: [[.5, .5], [4, 4], 15], cells: [[.07, .07], [6, 6], 2], stones: [[.18, .18], [6, 6], 14], stripes: [[.6, .6], [3, 3], 1], spots: [[.4, .4], [4, 4], 1], scales: [[.2, .2], [4, 4], 4], camo: [[1, 1], [3, 3], 0], wrinkles: [[.2, .2], [5, 5], 2], nebula: [[.6, .6], [3, 3], 0],
'mesh0': [[.42, .42], [2, 2], 5], 'mesh1': [[.35, .35], [4, 4], 3], 'mesh2': [[.35, .35], [3, 3], 5], 'mesh3': [[.25, .25], [2, 2], .8], 'ribs0': [[.4, .4], [2, 2], 9], 'ribs1': [[1.8, 1.8], [1, 1], 28], 'ribs2': [[1.2, 1.6], [2, 1], 60], 'ribs3': [[.72, .72], [2, 2], 5], 'ribs4': [[.3, .3], [3, 3], 9],
'armour0': [[1.2, 1.2], [2, 2], 7], 'armour1': [[1, 1.2], [2, 2], 22], 'armour2': [[1, 1.2], [2, 2], 45], 'grid0': [[1.6, 1.6], [2, 2], 0], 'grid1': [[.09, .09], [6, 6], 0], 'grid2': [[.8, .8], [2, 2], 1], motif: [[1, 1], [1, 1], 1], 'motif0': [[1.2, 1.2], [1, 1], .3], 'motif1': [[.8, .8], [2, 2], 5], 'motif2': [[.12, .12], [5, 5], .5],
'motif3': [[.6, .6], [2, 2], 1.5], 'motif4': [[.8, .8], [1, 1], .5], 'motif5': [[.9, .9], [2, 2], 0], 'motif6': [[.6, .6], [2, 2], 0], 'motif7': [[.4, .3], [2, 2], 0], 'motif8': [[.032, .032], [6, 6], .3], 'cells1': [[.055, .055], [8, 8], 1], 'cells2': [[.07, .07], [6, 6], 2.5], 'speckle1': [[.2, .2], [5, 5], .5], 'fuzz1': [[.11, .11], [6, 6], 12] };
const SIZE = { 'wood.plywood': [[.4, 1.2], [3, 1], .4], 'wood.osb': [[.3, .3], [4, 4], 1.5], 'wood.mdf': [[.08, .08], [6, 6], .2], 'wood.cork': [[.06, .06], [8, 8], .8], 'wood.barn': [[.2, .8], [4, 2], 4], 'wood.charred': [[.35, .5], [3, 2], 9], 'wood.bookcase': [[.6, .9], [2, 2], 6], 'wood.burl': [[.3, .3], [3, 3], .2],
'stone.drywall': [[.12, .12], [8, 8], .25], 'stone.polished_concrete': [[.3, .3], [5, 5], .3], 'stone.cracked_concrete': [[.9, .9], [2, 2], 8], 'stone.aggregate': [[.12, .12], [8, 8], 6], 'stone.adobe': [[.3, .3], [5, 5], 8], 'stone.rammed_earth': [[.7, .7], [3, 3], 9], 'stone.zellige': [[.4, .4], [3, 3], 1.5], 'stone.venetian_plaster': [[.6, .6], [3, 3], .3],
'stone.quartz': [[.1, .1], [8, 8], .1], 'stone.basalt': [[.2, .2], [4, 4], 5], 'stone.limestone': [[.6, .6], [3, 3], 2], 'stone.sandstone': [[.6, .6], [3, 3], 3], 'stone.plaster': [[.35, .35], [6, 6], .8], 'interior.linoleum': [[.35, .35], [4, 4], .1], 'interior.laminate': [[.07, .07], [8, 8], .05], 'interior.ceiling_tile': [[.15, .15], [4, 4], 3], 'interior.walnut_panel': [[.48, .48], [2, 2], 10], 'interior.stained_concrete': [[.9, .9], [3, 3], .3], 'interior.cork_board': [[.06, .06], [8, 8], .5],
'interior.venetian_blind': [[.42, .42], [2, 2], 9], 'interior.wallpaper_stripe': [[.4, .4], [2, 2], 0], 'interior.wallpaper_dots': [[.5, .5], [2, 2], .1], 'interior.grout': [[.05, .05], [6, 6], .5], 'interior.tongue_groove': [[.6, .6], [2, 2], 5], 'wall.acoustic_foam': [[.2, .2], [5, 5], 40], 'wall.glass_block': [[.8, .8], [1, 1], 8], 'wall.insulation': [[.3, .3], [4, 4], 25],
'wall.chain_link': [[.36, .36], [3, 3], 4], 'wall.foil_board': [[.12, .12], [6, 6], .1], 'wall.flint': [[.8, .8], [2, 2], 30], 'roof.green': [[.12, .12], [10, 10], 25], 'roof.bitumen': [[.05, .05], [10, 10], 1], 'roof.solar': [[.8, .8], [2, 2], 1], 'roof.pantile': [[1.2, 1.6], [2, 1], 60], 'roof.pantile_blue': [[1.2, 1.6], [2, 1], 60],
'paint.wall': [[.06, .06], [10, 10], .15], 'paint.chalkboard': [[.7, .7], [3, 3], 0], 'paint.gold_leaf': [[.32, .32], [4, 4], .05], 'metal.lead_flashing': [[1.2, 1.2], [1, 1], 2], 'metal.corten': [[.6, .6], [4, 4], .8], 'metal.hammered_copper': [[.12, .12], [8, 8], 1.2], 'metal.honeycomb_panel': [[.1, .1], [6, 6], 6], 'metal.wire_rope': [[.05, .05], [4, 4], 1.5],
'metal.patina': [[.7, .7], [3, 3], .4], 'metal.knurled': [[.03, .03], [8, 8], .5], 'metal.chain_mail': [[.4, .4], [1, 1], 2], 'metal.steel_wool': [[.04, .04], [6, 6], 2], 'fabric.persian_rug': [[1.2, 1.2], [1, 1], 5], 'fabric.corduroy': [[.12, .12], [3, 3], 1.2], 'fabric.rib_knit': [[.07, .07], [4, 4], 1.5], 'fabric.knit': [[.2, .2], [2, 2], 2.5], 'fabric.rope': [[.5, .5], [1, 1], 5],
'fabric.crocodile': [[.25, .25], [2, 2], 1.5], 'fabric.brocade': [[.06, .06], [6, 6], .5], 'plastic.turf': [[.08, .08], [10, 10], 25], 'plastic.tarp': [[.12, .12], [5, 5], .4], 'plastic.fibreglass': [[.12, .12], [6, 6], .5], 'road.playground': [[.05, .05], [12, 12], 3], 'road.running_track': [[.06, .06], [10, 10], 2.5], 'road.clay_court': [[.1, .1], [8, 8], 1.5],
'road.hard_court': [[.08, .08], [8, 8], .6], 'road.runway': [[1.5, 1.5], [3, 3], 3], 'ground.crushed_stone': [[.2, .2], [6, 6], 20], 'ground.salt_flat': [[1, 1], [3, 3], 20], 'plant.hedge': [[.2, .2], [6, 6], 60], 'plant.straw': [[.2, .2], [4, 4], 12], 'mil.sandbag': [[.12, .12], [5, 5], 2], 'mil.crate': [[.72, .72], [2, 2], 5], 'mil.submarine': [[2.4, 2.4], [1, 1], 6],
'mil.stealth': [[1.2, 1.2], [2, 2], 1], 'mil.webbing': [[.05, .05], [4, 4], 1], 'ship.teak': [[.36, .36], [3, 3], 2], 'truck.tanker': [[2, 2], [1, 1], 8], 'train.fluted_steel': [[.7, .7], [2, 2], 7], 'air.airship': [[4, 4], [1, 1], 10], 'air.balloon': [[2.4, 2.4], [1, 1], 0], 'van.caravan': [[.12, .12], [6, 6], .8], 'space.isogrid': [[1.4, 1.4], [1, 1], 12],
'space.grid_fin': [[1.4, 1.4], [1, 1], 60], 'space.quilt_blanket': [[.6, .6], [2, 2], 9], 'space.starship_hull': [[4, 4.8], [1, 1], 40], 'space.solar_cells': [[.4, .4], [3, 3], .3], 'space.running_lights': [[.4, .4], [2, 2], 0], 'space.fusion_wall': [[.8, .8], [2, 2], 12], 'space.radiator_hot': [[.9, .9], [2, 2], 20], 'space.radiator_mirror': [[.4, .4], [3, 3], .5],
'prop.stained_glass': [[.35, .35], [4, 4], 3], 'prop.disco': [[.04, .04], [6, 6], .3], 'prop.pcb_black': [[.12, .12], [1, 1], 1], 'fx.holo_grid': [[1.6, 1.6], [1, 1], 0], 'organic.paper': [[.03, .03], [6, 6], .03], 'organic.cardboard': [[.05, .05], [6, 6], .1], 'organic.kraft': [[.04, .04], [6, 6], .05], 'prop.newspaper': [[.4, .5], [1, 1], 0] };
const C = { rough: .95, density: 2000, friction: .8, bounce: .1 }, IN = {
brick: ['Broken brick', '#a4573c', { rough: .97, pattern: 'pitted', color2: '#6f3422', amount: .7, bump: 1 }, [[.05, .05], [8, 8], 9]],
concrete: ['Broken concrete, stones showing', '#a7a39b', { rough: .97, pattern: 'speckle', variant: 1, color2: '#7b7368', amount: .55, bump: 1 }, [[.13, .13], [6, 6], 14]],
block: ['Broken concrete block', '#9b9890', { rough: .98, pattern: 'pitted', color2: '#6c6962', amount: .9, bump: 1 }, [[.07, .07], [8, 8], 7]],
mortar: ['Broken mortar', '#b4aea1', { rough: .98, pattern: 'grains', color2: '#8c867a', amount: .5, bump: 1 }, [[.06, .06], [8, 8], 4]],
stone: ['Broken stone', 'own', { rough: .95, pattern: 'spangle', color2: 'own', amount: .55, bump: 1 }, [[.3, .3], [4, 4], 9]],
marble: ['Broken marble, sugary', 'own', { rough: .8, pattern: 'grains', variant: 1, color2: 'own', amount: .3, bump: .8 }, [[.05, .05], [8, 8], 4]],
plaster: ['Broken plaster', '#e6e1d6', { rough: .98, pattern: 'pitted', color2: '#c9c3b5', amount: .4, bump: .8 }, [[.05, .05], [8, 8], 3]],
gypsum: ['Plasterboard core', '#efede6', { rough: 1, pattern: 'grains', color2: '#d8d4c8', amount: .4, bump: .7 }, [[.05, .05], [8, 8], 3]],
clay: ['Broken fired clay', '#b5653f', { rough: .95, pattern: 'pitted', color2: '#8e4527', amount: .4, bump: .9 }, [[.04, .04], [8, 8], 3]],
porcelain: ['Broken tile body', '#e9e4da', { rough: .85, pattern: 'pitted', color2: '#cdc6b8', amount: .25, bump: .6 }, [[.03, .03], [8, 8], 1.5]],
slate: ['Split slate', 'own', { rough: .85, pattern: 'strata', color2: 'own', amount: .6, bump: 1 }, [[.12, .05], [4, 8], 5]],
glass: ['Glass edge', '#7fb8a4', { rough: .12, pattern: 'ripples', color2: '#4f8f7c', amount: .5, bump: .4 }, [[.05, .05], [4, 4], 1.5]],
wood: ['Splintered raw wood', '#c79a62', { rough: .95, pattern: 'bark', color2: '#8a5f34', amount: .6, bump: 1 }, [[.09, .5], [6, 2], 9]],
darkwood: ['Splintered dark wood', '#7d5434', { rough: .95, pattern: 'bark', color2: '#4b2e1a', amount: .6, bump: 1 }, [[.09, .5], [6, 2], 9]],
ply: ['Plywood layers', '#c9a672', { rough: .95, pattern: 'strata', color2: '#8f6a3e', amount: .8, bump: 1 }, [[.12, .017], [4, 12], 2.5]],
board: ['Pressed wood fibre', '#a98458', { rough: 1, pattern: 'grains', color2: '#7f5f3b', amount: .6, bump: 1 }, [[.04, .04], [8, 8], 3]],
steel: ['Torn steel', '#a9abad', { metal: 1, rough: .42, pattern: 'bark', color2: '#7d7f82', amount: .5, bump: .6 }, [[.03, .1], [6, 3], 1.5]],
metal: ['Torn metal', 'own', { metal: 1, rough: .4, pattern: 'bark', color2: 'own', amount: .4, bump: .6 }, [[.03, .1], [6, 3], 1.5]],
iron: ['Broken cast iron, crystals showing', '#77787b', { metal: .8, rough: .7, pattern: 'spangle', color2: '#4d4e51', amount: 1, bump: 1 }, [[.04, .04], [8, 8], 3]],
plastic: ['Snapped plastic', 'own', { rough: .75, pattern: 'pitted', color2: 'own', amount: .15, bump: .6 }, [[.06, .06], [6, 6], 1.5]],
foam: ['Torn foam', '#e8dfb8', { rough: 1, pattern: 'cells', color2: '#c9bd90', bump: 1 }, [[.05, .05], [8, 8], 3]],
rubber: ['Torn rubber', 'own', { rough: .97, pattern: 'pitted', color2: 'own', amount: .5, bump: .8 }, [[.04, .04], [8, 8], 3]],
fibre: ['Torn threads', 'own', { rough: 1, pattern: 'fuzz', color2: 'own', amount: .5, bump: 1 }, [[.04, .04], [6, 6], 4]],
hide: ['Raw leather edge', '#b98c5e', { rough: 1, pattern: 'fuzz', color2: '#8f6840', amount: .5, bump: .7 }, [[.03, .03], [6, 6], 1.5]],
asphalt: ['Broken asphalt', '#2f2e2d', { rough: .95, pattern: 'speckle', variant: 1, color2: '#6d6963', amount: .5, bump: 1 }, [[.1, .1], [8, 8], 11]],
felt: ['Torn roofing felt', '#26241f', { rough: 1, pattern: 'fuzz', color2: '#4a443a', amount: .5, bump: .8 }, [[.05, .05], [6, 6], 3]],
earth: ['Earth', '#5e4630', { rough: 1, pattern: 'grains', color2: '#8a6d4c', amount: .6, bump: 1 }, [[.2, .2], [5, 5], 25]],
sand: ['Sand', '#c2a878', { rough: 1, pattern: 'grains', color2: '#9c845a', amount: .4, bump: .5 }, [[.1, .1], [8, 8], 5]],
ice: ['Broken ice', '#d3e8f2', { rough: .25, pattern: 'spangle', color2: '#f3fafd', amount: .45, bump: 1 }, [[.35, .35], [3, 3], 7]],
snow: ['Snow', '#f2f6fa', { rough: 1, pattern: 'grains', variant: 1, color2: '#dfe8f0', amount: .3, bump: .7 }, [[.12, .12], [6, 6], 9]],
straw: ['Reed ends', '#b99a5a', { rough: 1, pattern: 'cells', variant: 2, color2: '#6d5628', amount: .8, bump: 1 }, [[.06, .06], [8, 8], 6]],
card: ['Torn paper', '#cdb48c', { rough: 1, pattern: 'fuzz', color2: '#a98f66', amount: .4, bump: .6 }, [[.03, .03], [6, 6], 1.5]],
composite: ['Broken fibre composite', '#3a3b3d', { rough: .8, pattern: 'bark', color2: '#8c8c88', amount: .6, bump: 1 }, [[.03, .25], [8, 2], 4]],
wool: ['Insulation wool', '#e8b7b4', { rough: 1, pattern: 'fuzz', variant: 1, color2: '#c98f8c', amount: .5, bump: 1 }, [[.12, .12], [6, 6], 20]],
flesh: ['Inside', '#8c2f2c', { rough: .5, pattern: 'ribs', color2: '#c9807a', amount: .5, bump: .4 }, [[.08, .08], [6, 6], 3]],
own: ['The same all through', 'own', { rough: .9, pattern: 'grains', color2: 'own', amount: .4, bump: .7 }, [[.08, .08], [6, 6], 4]]
};
const KIND = { brick: ['brick', 'crumble', 3, .06, .35, .4, '#a8694f', .8, .05, 12], block: ['block', 'crumble', 2, .08, .4, .35, '#a9a59c', .85, 0, 12], concrete: ['concrete', 'crumble', 4, .08, .6, .5, '#b1ada5', .8, .1, 14], stone: ['stone', 'crumble', 10, .1, .7, .6, 'own', .5, .15, 8], softstone: ['stone', 'crumble', 4, .06, .45, .35, 'own', .7, 0, 14],
marble: ['marble', 'shatter', 9, .05, .5, .7, 'own', .4, 0, 10], plaster: ['plaster', 'crumble', 1, .03, .25, .2, '#e4dfd4', 1, 0, 18], drywall: ['gypsum', 'crumble', 2, .05, .5, .2, '#ecebe6', .9, 0, 10], tile: ['clay', 'shatter', 25, .02, .15, .8, '#cdb7a5', .3, 0, 14], porcelain: ['porcelain', 'shatter', 40, .02, .18, .9, '#e2ddd3', .25, 0, 14],
glass: ['glass', 'shatter', 40, .01, .35, 1, '#dfeee9', .1, 0, 24], tempered: ['glass', 'shatter', 120, .006, .015, .3, '#dfeee9', .1, 0, 60], laminated: ['glass', 'bend', 45, .02, .5, .7, '#dfeee9', .1, 0, 20], gem: ['stone', 'shatter', 60, .01, .1, .9, 'own', .1, .05, 14],
wood: ['wood', 'splinter', 80, .05, 1.2, .8, '#c7a06a', .25, 0, 16], darkwood: ['darkwood', 'splinter', 100, .05, 1.2, .8, '#7b563a', .2, 0, 14], ply: ['ply', 'splinter', 45, .06, .8, .7, '#c2a070', .25, 0, 14], board: ['board', 'crumble', 25, .05, .5, .3, '#b08e62', .5, 0, 12],
sheet: ['steel', 'bend', 350, .2, 1.5, .7, '#8a8a8a', .03, .7, 3], metal: ['metal', 'bend', 300, .15, 1.2, .6, '#8a8a8a', .02, .6, 3], solidmetal: ['metal', 'bend', 450, .2, 1, .4, '#8a8a8a', .02, .9, 2], iron: ['iron', 'shatter', 200, .06, .5, .7, '#6d6e70', .1, .8, 6], armour: ['steel', 'bend', 1000, .3, 1.5, .6, '#7a7a78', .05, 1, 3],
plastic: ['plastic', 'shatter', 45, .02, .3, .6, 'own', .05, 0, 8], softplastic: ['plastic', 'bend', 25, .05, .6, .2, 'own', .02, 0, 3], composite: ['composite', 'splinter', 600, .04, .6, .8, '#3b3b3d', .2, 0, 12], foam: ['foam', 'crumble', .3, .02, .25, 0, '#ebe4c8', .2, 0, 20], rubber: ['rubber', 'tear', 15, .05, .5, 0, 'own', .02, 0, 3],
cloth: ['fibre', 'tear', 30, .05, .8, 0, 'own', .05, 0, 4], leather: ['hide', 'tear', 25, .05, .5, 0, '#a98a62', .02, 0, 3], paper: ['card', 'tear', 20, .03, .4, 0, '#d8c8a8', .1, 0, 8], asphalt: ['asphalt', 'crumble', 2, .06, .5, .3, '#4a4846', .5, 0, 12], shingle: ['felt', 'tear', 5, .08, .35, .2, '#4b4742', .3, 0, 8], slate: ['slate', 'shatter', 50, .04, .25, .9, 'own', .3, 0, 10],
thatch: ['straw', 'tear', .5, .1, .5, 0, '#c0a468', .6, 0, 20], wool: ['wool', 'tear', .05, .05, .4, 0, '#f0cfcc', .4, 0, 10], earth: ['earth', 'crumble', .05, .02, .25, 0, '#80664a', .8, 0, 20], sand: ['sand', 'crumble', .01, .005, .06, 0, '#cdb68a', 1, 0, 30], plant: ['earth', 'tear', .5, .02, .3, 0, '#6a7040', .2, 0, 14], gravel: ['stone', 'crumble', .02, .02, .06, .2, 'own', .6, .05, 30],
ice: ['ice', 'shatter', 1.5, .03, .5, .8, '#eaf4fa', .4, 0, 16], snow: ['snow', 'crumble', .05, .03, .4, 0, '#f4f8fc', 1, 0, 20], liquid: ['own', 'splash', 0, .01, .1, 0, 'own', 0, 0, 20], flesh: ['flesh', 'tear', 2, .03, .3, 0, 'own', 0, 0, 6], food: ['own', 'crumble', .3, .01, .1, 0, 'own', .05, 0, 10], energy: ['own', 'none', 0, 0, 0, 0, 'own', 0, 0, 0] };
const GROUP = { Metal: 'metal', 'Stone and masonry': 'stone', Wood: 'wood', 'Plastic and rubber': 'plastic', 'Glass and gems': 'gem', 'Liquid, ice and snow': 'liquid', 'Fabric and leather': 'cloth', 'Ground and plants': 'earth', Organic: 'food', 'Paint and special': 'metal', 'Roads and paving': 'concrete', 'Walls and roofs': 'concrete', 'Interior finishes': 'board', 'Skin and creatures': 'flesh', 'Vehicles and armour': 'sheet', Spacecraft: 'metal', 'Rig and hull detail': 'metal' };
const NAMED = { gem: 'gem.diamond', food: 'food.strawberry prop.play_dough', plastic: 'plastic.toy_brick car.tail_light car.headlight car.indicator car.reflector car.matrix_led car.grille special.led', sheet: 'plane.skin plant.excavator plant.bucket plant.hydraulic ship.barnacles paint.enamel train.coal_wagon', cloth: 'truck.curtain space.quilt_blanket space.mli_black space.gold_foil space.solar_sail boat.sail wood.wicker wood.white_wicker',
liquid: 'special.oil_slick', plant: 'organic.leaf', leather: 'car.seat_perforated', rubber: 'boat.inflatable prop.basketball prop.football prop.beach_ball', flesh: 'organic.skin special.alien special.toxic special.beetle organic.scales organic.snake', wood: 'paint.piano special.urushi', composite: 'special.circuit prop.pcb_black tank.composite', board: 'paint.whiteboard', softplastic: 'plastic.polycarbonate fabric.bubble_wrap',
ice: 'ground.hail', glass: 'space.cryo_pod car.dash_screen', laminated: 'space.suit_visor', metal: 'prop.wine_cork_foil' };
Object.assign(NAMED, { wood: (NAMED.wood || '') + ' layer.shellac', cloth: NAMED.cloth + ' wrap.cord_diamond wrap.paracord', leather: NAMED.leather + ' wrap.leather_strip', plastic: NAMED.plastic + ' grip.stippled mech.cable_bundle', darkwood: 'grip.checkered', rubber: NAMED.rubber + ' grip.ribbed mech.bellows', flesh: NAMED.flesh + ' alien.carapace alien.sinew alien.vein_flesh alien.spines alien.suckers', softstone: 'alien.bone_cracked',
armour: 'ship.armour_layers', sheet: NAMED.sheet + ' mech.vent_slats mech.louvres mech.panel_hatches ship.machinery_a ship.machinery_b ship.machinery_c ship.machinery_d ship.windows_low ship.windows_mid ship.windows_high ship.hangar_trim', solidmetal: 'blade.scrollwork blade.sign_band blade.fuller finish.blued finish.phosphate finish.ceramic mech.rail' });
const byName = new Map(Object.entries(NAMED).flatMap(([k, v]) => v.split(' ').filter(Boolean).map(id => [id, k])));
const RULE = [[/^skin|^hide|^scale|^feather|^insect|^sea\.|^beast\.(?!ghost)/, 'flesh'], [/brick(?!_street)|sooty|pave\.basket|pave\.charcoal/, 'brick'], [/road\.brick_street|pave\.brick/, 'brick'], [/cmu|split_block|hazard_painted/, 'block'], [/concrete|aggregate|pave\.(slabs|hex|interlock|tactile|grass)|road\.(railway|tram)|interior\.grout|special\.hazard|pebbledash/, 'concrete'], [/^stone\.asphalt|^road\.(asphalt|zebra|parking|speed|snowy|manhole|drain|runway|hard_court)/, 'asphalt'],
[/^road\.(gravel|dirt|muddy|clay)/, 'earth'], [/^road\.(playground|running)/, 'rubber'], [/plaster(?!_peel)|stucco|render|^paint\.(wall|chalkboard)|plaster_peel|wallpaper/, 'plaster'], [/drywall|ceiling_tile/, 'drywall'], [/tile_(slate|terracotta|checker)|ceramic|zellige|mosaic|subway|penny|raku|terracotta/, 'tile'], [/porcelain|china|enamel$/, 'porcelain'],
[/marble|onyx|travertine|alabaster|terrazzo|quartz$|granite/, 'marble'], [/limestone|sandstone|chalk|pumice|adobe|rammed|coal|soapstone|sulphur/, 'softstone'], [/^stone\.slate|fish_slate/, 'slate'], [/pantile|stone\.terracotta/, 'tile'], [/^glass|mirror|curtain|glass_block|stained_glass|disco|solar/, 'glass'], [/windscreen|canopy|optic|viewport/, 'laminated'], [/shattered|privacy/, 'tempered'], [/^wall\.facade|stained_concrete/, 'concrete'],
[/^wood\.(walnut|ebony|mahogany|rosewood|wenge|charred|purpleheart)|walnut_panel|propeller/, 'darkwood'], [/plywood/, 'ply'], [/mdf|osb|cork|cardboard|laminate|parchment|cork_board/, 'board'], [/^wood|siding|shakes|clapboard|batten|barn|logs|tongue_groove|crate|ship\.teak|peeling_wood|decking/, 'wood'], [/wicker/, 'cloth'],
[/shingle|bitumen/, 'shingle'], [/thatch|straw/, 'thatch'], [/insulation/, 'wool'], [/foil|leaf$|sail$|blanket|mli/, 'metal'], [/rusty_tin|container|seam|galvan|corrugat|perforat|grating|metal\.(steel|stainless)$|diamond|riveted|welded|chipped_steel|paint\.(enamel|powder|primer|hammered|wrinkle|car|candy|matte|chamel|pearl)|scifi|panel$|barrier|venetian|chain_link/, 'sheet'], [/iron_cast|engine_block|manhole/, 'iron'], [/platinum|tungsten|coins|nugget|boiler_plate/, 'solidmetal'],
[/^tank|armour|hull(?!_light)|rolled|gun|submarine/, 'armour'], [/^rubber|tyre|slick|hose|track_pads|neoprene|yoga|latex|mat$/, 'rubber'], [/foam|styrofoam|sponge|tank_foam/, 'foam'], [/carbon|fibreglass|kevlar|gelcoat|interstage|nose|ablator|heat_tile/, 'composite'], [/^plastic\.(pp|hdpe|ptfe|vinyl|nylon|cling|tarp|pet)|linoleum|vinyl|kayak|turf|duct/, 'softplastic'],
[/^fabric\.(leather|red_leather|crocodile|ostrich|patent|quilted_leather|suede)|seat_perforated/, 'leather'], [/moquette|webbing|sandbag|curtain$|seat_belt|suit_fabric|chute|balloon|airship|hab$|doped|alcantara|boat\.sail|exhaust_wrap/, 'cloth'], [/paper|kraft|papyrus|washi|parchment|newspaper|air_filter/, 'paper'],
[/^ground\.(sand|dunes|wet_beach|desert|coral_sand|salt|shells|ash|sawdust)|^ground\.moon|^ground\.mars/, 'sand'], [/gravel|pebbles|crushed|^pave\.(cobble|fan|flag|patio)|stones/, 'stone'], [/pea_gravel|ground\.gravel|crushed_stone/, 'gravel'], [/^ground\.(mossy_cliff|sandstone|asteroid|coral_reef)/, 'stone'], [/^plant|^ground\.(grass|moss|frosted|green)/, 'plant'],
[/^ice\.snow|sastrugi|melting|ski_tracks/, 'snow'], [/^ice/, 'ice'], [/roof\.green/, 'plant'], [/^organic\.(bone|horn|ivory|antler|shell|eggshell)/, 'porcelain'], [/^fx|force_field|glow$|plasma|embers|hologram|neon|ghost/, 'energy'], [/^gem|obsidian|geode|crystal/, 'gem'], [/^stone\.stucco|venetian_plaster/, 'plaster'], [/^wall\.(stone|ashlar|flint)|basalt_cliff|rock_face|cliff/, 'stone'], [/acoustic_foam/, 'foam']];
const BACK = { brickwork: { layers: [['Brick', 102, 'brick'], ['Mortar and cavity', 50, 'mortar'], ['Concrete block', 100, 'block']], frame: null }, blockwork: { layers: [['Concrete block', 200, 'block']], frame: ['rebar', .8, [.012], 'steel'] }, cast: { layers: [['Concrete', 200, 'concrete']], frame: ['rebar', .2, [.012], 'steel'] },
render: { layers: [['Render', 15, 'plaster'], ['Brick or block', 200, 'block']], frame: null }, studwall: { layers: [['Plasterboard', 13, 'gypsum'], ['Insulation wool', 90, 'wool']], frame: ['studs', .4, [.045, .09], 'wood'] }, tiled: { layers: [['Tile', 8, 'own'], ['Adhesive', 4, 'mortar'], ['Plasterboard', 13, 'gypsum']], frame: ['studs', .4, [.045, .09], 'wood'] },
clad: { layers: [['Boards', 20, 'wood'], ['Sheathing', 12, 'ply'], ['Insulation wool', 90, 'wool']], frame: ['studs', .4, [.045, .14], 'wood'] }, solidwood: { layers: [['Timber', 200, 'wood']], frame: null }, masonry: { layers: [['Stone', 300, 'own'], ['Rubble and mortar', 200, 'mortar']], frame: null }, panel: { layers: [['Sheet metal', 1, 'steel'], ['Insulation wool', 60, 'wool']], frame: ['studs', .6, [.05, .1], 'steel'] },
glazed: { layers: [['Glass', 6, 'glass']], frame: null }, boards: { layers: [['Boards', 20, 'wood'], ['Subfloor', 18, 'ply']], frame: ['studs', .4, [.045, .2], 'wood'] }, tilefloor: { layers: [['Tile', 10, 'own'], ['Bedding', 20, 'mortar'], ['Concrete slab', 150, 'concrete']], frame: ['rebar', .2, [.012], 'steel'] }, slab: { layers: [['Concrete slab', 150, 'concrete']], frame: ['rebar', .2, [.012], 'steel'] },
soft: { layers: [['Covering', 8, 'own'], ['Underlay', 8, 'foam'], ['Subfloor', 18, 'ply']], frame: ['studs', .4, [.045, .2], 'wood'] }, tiledroof: { layers: [['Tiles', 12, 'own'], ['Roofing felt', 2, 'felt']], frame: ['rafters', .6, [.045, .15], 'wood'] }, metalroof: { layers: [['Sheet metal', 1, 'steel'], ['Roofing felt', 2, 'felt'], ['Decking', 18, 'ply']], frame: ['rafters', .6, [.045, .2], 'wood'] },
flatroof: { layers: [['Roofing felt', 5, 'felt'], ['Insulation board', 100, 'foam'], ['Concrete slab', 150, 'concrete']], frame: ['rebar', .2, [.012], 'steel'] }, road: { layers: [['Surface', 60, 'own'], ['Crushed stone', 200, 'mortar'], ['Earth', 1000, 'earth']], frame: null } };
const PLACE = `
wall:o:modern traditional industrial:stone.brick stone.brick_brown stone.brick_yellow stone.brick_white
wall:io:industrial modern rustic:stone.brick stone.brick_white wall.sooty_brick stone.blue_brick
wall floor:io:modern industrial commercial:stone.concrete
wall:o:modern industrial commercial military:wall.cmu wall.split_block stone.cracked_concrete
wall:i:commercial industrial:wall.hazard_painted
wall:o:traditional luxury medieval:wall.ashlar stone.limestone stone.sandstone wall.flint
wall:o:rustic farm medieval traditional:wall.stone wall.flint
wall:o:modern traditional desert tropical:stone.stucco_cream stone.plaster wall.render_terracotta
wall:o:traditional:wall.pebbledash
wall:o:desert rustic:stone.adobe stone.rammed_earth wall.render_terracotta
wall:o:traditional farm modern:wall.siding wall.clapboard_white wall.shakes wall.batten
wall:o:farm rustic:wall.barn_red wall.batten wood.barn wall.logs
wall:i:rustic:wall.logs wood.barn wood.pine
wall window:o:modern commercial:wall.curtain
wall:o:commercial:wall.facade
wall:io:industrial military:wall.container metal.corrugated_red metal.galvanized roof.rusty_tin metal.rust
wall:o:modern industrial:metal.corten metal.honeycomb_panel plastic.fibreglass
wall:io:scifi:special.scifi special.scifi_white space.starship_hull space.isogrid space.running_lights space.fusion_wall
wall:o:military:tank.olive tank.sand mil.sandbag mil.hull_green mil.panel mil.stealth mil.submarine camo.woodland camo.desert
wall:i:modern traditional commercial:stone.plaster paint.wall stone.drywall
wall:i:luxury:stone.venetian_plaster stone.marble stone.travertine interior.walnut_panel interior.wallpaper_damask fabric.brocade stone.onyx stone.marble_green stone.marble_black paint.gold_leaf stone.mosaic_gold
wall:i:traditional:interior.wallpaper_damask interior.wallpaper_stripe interior.tongue_groove interior.wallpaper_dots
wall:i:modern commercial:wall.subway stone.ceramic_tile stone.zellige interior.penny_tile wall.glass_block
wall floor:io:tropical modern:stone.mosaic
wall:i:tropical desert:stone.zellige stone.mosaic_warm wood.bamboo stone.tile_terracotta
wall:i:commercial:wall.acoustic_foam paint.chalkboard paint.whiteboard interior.cork_board
wall:i:play:paint.chalkboard interior.wallpaper_dots prop.stained_glass
wall window:io:medieval luxury:prop.stained_glass
wall:i:industrial:wall.plaster_peel wall.insulation wall.foil_board wood.osb wood.plywood metal.riveted metal.boiler_plate
wall floor:i:industrial:metal.welded
floor:i:traditional modern luxury:wood.oak wood.oak_parquet wood.walnut wood.maple interior.laminate_floor wood.grey_boards
floor:i:rustic farm:wood.pine wood.barn wood.grey_boards pave.flagstone
floor:io:modern:stone.tile_slate stone.polished_concrete interior.stained_concrete stone.terrazzo
floor:i:commercial:stone.terrazzo stone.terrazzo_pink interior.linoleum interior.checker_vinyl fabric.carpet_tiles rubber.flooring rubber.ribbed_mat stone.polished_concrete stone.ceramic_tile fabric.striped_carpet
floor:i:luxury:stone.marble stone.marble_black stone.marble_rose stone.travertine stone.granite stone.granite_black wood.walnut fabric.persian_rug stone.tile_checker stone.mosaic_warm
floor:i:traditional modern:fabric.carpet stone.tile_checker interior.penny_tile
floor:io:desert tropical traditional:stone.tile_terracotta pave.terracotta_hex stone.mosaic_warm
floor:i:play:road.playground prop.yoga_mat fabric.carpet interior.checker_vinyl
floor:io:industrial military:metal.diamond_plate metal.grating special.hazard tank.antislip metal.welded
floor:io:scifi:special.scifi metal.grating special.scifi_white fx.holo_grid
floor:i:medieval:pave.flagstone stone.tile_slate wood.barn
floor:o:modern tropical:wood.teak_decking wood.decking_grey pave.patio pave.hex
floor ground:o:traditional rustic:pave.brick_pavers pave.basket pave.flagstone pave.patio wood.decking_grey
floor ground:o:modern commercial:pave.slabs pave.interlock pave.charcoal pave.hex road.concrete_highway pave.tactile pave.grass_pavers
ground:o:medieval traditional:pave.cobblestone pave.fan_cobble road.brick_street
ground:o:commercial modern industrial:road.asphalt_lanes road.parking stone.asphalt road.zebra road.speed_bump
ground:o:industrial:road.railway road.tram road.manhole road.drain
ground:o:rustic farm:road.gravel_road road.dirt_track road.muddy_ruts ground.gravel ground.pea_gravel ground.crushed_stone ground.ploughed plant.straw ground.footpath
ground:o:traditional modern farm:ground.grass plant.meadow plant.patchy_grass plant.mulch ground.soil ground.red_mulch plant.leaf_litter plant.tall_grass
ground:o:desert:ground.sand ground.sand_desert ground.desert_pavement ground.dunes ground.laterite
ground:o:tropical:ground.sand ground.coral_sand ground.wet_beach
ground:o:play:road.playground road.running_track road.hard_court road.clay_court plastic.turf
ground:o:military:road.runway ground.trampled ground.mud
ground:o:scifi:ground.moon ground.mars ground.asteroid
roof:o:traditional modern:roof.shingles roof.shingle_red roof.fish_slate stone.slate
roof:o:traditional desert tropical:stone.terracotta roof.pantile roof.pantile_blue
roof:o:rustic medieval tropical:roof.thatch wall.shakes stone.slate
roof:o:modern farm industrial:roof.standing_seam metal.galvanized metal.corrugated_red
roof:o:luxury traditional:roof.copper_seam metal.patina metal.lead_flashing
roof:o:industrial farm:roof.rusty_tin
roof:o:commercial modern:roof.bitumen roof.green roof.solar
roof:o:scifi:roof.solar space.solar_cells space.isogrid space.radiator_mirror
ceiling:i:modern traditional commercial luxury:stone.plaster paint.wall stone.drywall
ceiling:i:commercial:interior.ceiling_tile
ceiling:i:rustic traditional farm:interior.tongue_groove wood.pine wood.barn wood.cedar
ceiling:i:industrial:stone.concrete metal.galvanized
ceiling:i:luxury:paint.gold_leaf stone.venetian_plaster
ceiling:i:scifi:special.scifi_white space.running_lights
trim door:i:traditional modern farm:wood.painted_white wood.limed_oak wood.birch wood.ash wood.beech
trim door:io:luxury traditional:wood.mahogany wood.varnished wood.rosewood wood.redwood
trim:io:modern commercial industrial:metal.aluminium metal.stainless_satin paint.powder_coat metal.stainless paint.matte_black
trim:o:traditional luxury medieval:stone.limestone stone.sandstone wall.ashlar
trim:io:luxury:metal.brass metal.brass_brushed metal.gold stone.marble metal.bronze_oiled wood.ebony
trim:o:rustic farm:wood.barn wood.cedar wood.driftwood
trim door:io:industrial military:metal.steel metal.wrought_iron metal.steel_blasted paint.chipped_steel metal.gunmetal
trim door:io:scifi:special.scifi paint.powder_coat space.steel_tank metal.anodized special.led
trim door:o:rustic farm traditional:paint.peeling_wood paint.enamel
trim:o:desert:stone.sandstone wood.driftwood
trim:i:play:plastic.toy_brick plastic.abs plastic.hdpe
structure:io:industrial modern:metal.steel metal.mill_scale paint.primer metal.riveted stone.concrete metal.rust
structure:io:rustic farm medieval:wood.barn wood.driftwood wood.cedar wall.logs
window:io:modern traditional commercial luxury:glass.window glass.tinted
window:i:traditional commercial:glass.frosted wall.glass_block interior.venetian_blind
furniture:i:modern traditional:wood.birch wood.ash wood.beech wood.maple fabric.wool fabric.linen fabric.cotton fabric.tweed plastic.abs plastic.pp metal.chrome
furniture:i:luxury:wood.mahogany wood.rosewood wood.ebony wood.zebrawood wood.burl fabric.velvet fabric.silk fabric.quilted fabric.quilted_leather fabric.leather stone.marble gem.malachite paint.piano special.urushi metal.gold
furniture:i:traditional rustic:fabric.leather fabric.leather_tan fabric.tartan fabric.gingham fabric.corduroy wood.pine wood.spalted_maple fabric.quilt_navy fabric.towel fabric.shearling wood.wicker
furniture:i:modern commercial:interior.laminate stone.quartz fabric.leather_black fabric.houndstooth wood.plywood wood.mdf plastic.acrylic glass.tinted metal.stainless train.moquette
furniture:io:industrial:metal.steel wood.bookcase metal.perforated metal.wrought_iron mil.crate
furniture:o:tropical farm:wood.wicker wood.white_wicker wood.bamboo fabric.canvas wood.redwood
furniture:i:play:plastic.toy_brick plastic.pu_foam fabric.fleece fabric.baize prop.beach_ball
furniture:i:scifi:plastic.carbon special.scifi_white plastic.polycarbonate special.led space.cryo_pod
furniture:o:military:mil.crate mil.webbing fabric.camo fabric.canvas`;
const SET = {
'Brick town house': ['traditional', { wall: 'stone.brick', wall2: 'stone.limestone', roof: 'stone.slate', trim: 'wood.painted_white', door: 'paint.enamel', floor: 'wood.oak', inside: 'stone.plaster', tiles: 'stone.tile_checker', path: 'pave.brick_pavers' }],
'White farmhouse': ['farm', { wall: 'wall.clapboard_white', wall2: 'wall.batten', roof: 'roof.standing_seam', trim: 'wood.painted_white', door: 'wood.barn', floor: 'wood.pine', inside: 'interior.tongue_groove', tiles: 'wall.subway', path: 'ground.pea_gravel' }],
'Red barn': ['farm', { wall: 'wall.barn_red', wall2: 'wall.stone', roof: 'metal.galvanized', trim: 'wood.painted_white', door: 'wood.barn', floor: 'stone.concrete', inside: 'wood.barn', path: 'road.dirt_track' }],
'Log cabin': ['rustic', { wall: 'wall.logs', wall2: 'wall.stone', roof: 'wall.shakes', trim: 'wood.cedar', door: 'wood.barn', floor: 'wood.pine', inside: 'wood.pine', tiles: 'pave.flagstone', path: 'ground.gravel' }],
'Stone cottage': ['rustic', { wall: 'wall.stone', wall2: 'stone.plaster', roof: 'roof.thatch', trim: 'wood.driftwood', door: 'paint.peeling_wood', floor: 'pave.flagstone', inside: 'stone.plaster', tiles: 'stone.tile_terracotta', path: 'pave.cobblestone' }],
'Mediterranean villa': ['desert', { wall: 'stone.stucco_cream', wall2: 'wall.render_terracotta', roof: 'roof.pantile', trim: 'stone.sandstone', door: 'wood.varnished', floor: 'stone.tile_terracotta', inside: 'stone.venetian_plaster', tiles: 'stone.zellige', path: 'pave.terracotta_hex' }],
'Desert adobe': ['desert', { wall: 'stone.adobe', wall2: 'stone.rammed_earth', roof: 'roof.bitumen', trim: 'wood.driftwood', door: 'wood.driftwood', floor: 'stone.tile_terracotta', inside: 'stone.plaster', tiles: 'stone.mosaic_warm', path: 'ground.desert_pavement' }],
'Modern white house': ['modern', { wall: 'stone.plaster', wall2: 'wood.cedar', roof: 'roof.bitumen', trim: 'metal.aluminium', door: 'wood.varnished', floor: 'stone.polished_concrete', inside: 'paint.wall', tiles: 'stone.tile_slate', path: 'pave.slabs' }],
'Concrete and wood': ['modern', { wall: 'stone.concrete', wall2: 'wall.batten', roof: 'roof.green', trim: 'paint.matte_black', door: 'wood.cedar', floor: 'wood.oak_parquet', inside: 'stone.concrete', tiles: 'stone.terrazzo', path: 'pave.charcoal' }],
'Rusted steel studio': ['modern', { wall: 'metal.corten', wall2: 'stone.concrete', roof: 'roof.standing_seam', trim: 'paint.matte_black', door: 'metal.steel', floor: 'interior.stained_concrete', inside: 'wood.plywood', tiles: 'wall.subway', path: 'ground.crushed_stone' }],
'Glass office': ['commercial', { wall: 'wall.curtain', wall2: 'metal.aluminium', roof: 'roof.bitumen', trim: 'metal.stainless_satin', door: 'glass.window', floor: 'fabric.carpet_tiles', inside: 'paint.wall', ceiling: 'interior.ceiling_tile', tiles: 'stone.granite', path: 'pave.slabs' }],
'School': ['commercial', { wall: 'stone.brick_yellow', wall2: 'stone.concrete', roof: 'roof.bitumen', trim: 'paint.powder_coat', door: 'wood.birch', floor: 'interior.linoleum', inside: 'wall.hazard_painted', ceiling: 'interior.ceiling_tile', tiles: 'interior.penny_tile', path: 'pave.interlock' }],
'Shop and mall': ['commercial', { wall: 'stone.travertine', wall2: 'wall.curtain', roof: 'roof.bitumen', trim: 'metal.stainless', door: 'glass.window', floor: 'stone.terrazzo', inside: 'paint.wall', ceiling: 'stone.drywall', tiles: 'stone.ceramic_tile', path: 'pave.charcoal' }],
'Brick factory': ['industrial', { wall: 'wall.sooty_brick', wall2: 'metal.riveted', roof: 'roof.rusty_tin', trim: 'metal.wrought_iron', door: 'paint.chipped_steel', floor: 'stone.concrete', inside: 'stone.brick_white', ceiling: 'metal.galvanized', tiles: 'metal.diamond_plate', path: 'road.brick_street' }],
'Metal warehouse': ['industrial', { wall: 'metal.galvanized', wall2: 'wall.cmu', roof: 'roof.standing_seam', trim: 'metal.steel', door: 'paint.powder_coat', floor: 'stone.polished_concrete', inside: 'wall.foil_board', tiles: 'special.hazard', path: 'stone.asphalt' }],
'Loft': ['industrial', { wall: 'stone.brick', wall2: 'metal.steel', roof: 'roof.bitumen', trim: 'paint.matte_black', door: 'metal.steel', floor: 'wood.grey_boards', inside: 'stone.brick_white', ceiling: 'stone.concrete', tiles: 'wall.subway', path: 'pave.slabs' }],
'Marble bank': ['luxury', { wall: 'wall.ashlar', wall2: 'stone.marble', roof: 'roof.copper_seam', trim: 'metal.brass', door: 'metal.bronze_oiled', floor: 'stone.marble', inside: 'stone.marble', ceiling: 'stone.venetian_plaster', tiles: 'stone.marble_black', path: 'pave.fan_cobble' }],
'Grand hotel': ['luxury', { wall: 'stone.limestone', wall2: 'stone.marble_rose', roof: 'roof.copper_seam', trim: 'metal.brass_brushed', door: 'wood.mahogany', floor: 'wood.walnut', inside: 'interior.wallpaper_damask', ceiling: 'paint.gold_leaf', tiles: 'stone.marble_green', path: 'pave.charcoal' }],
'Victorian': ['traditional', { wall: 'stone.brick_brown', wall2: 'wall.siding', roof: 'roof.fish_slate', trim: 'wood.painted_white', door: 'paint.enamel', floor: 'wood.walnut', inside: 'interior.wallpaper_stripe', tiles: 'interior.penny_tile', path: 'pave.basket' }],
'Castle': ['medieval', { wall: 'wall.ashlar', wall2: 'wall.flint', roof: 'stone.slate', trim: 'metal.wrought_iron', door: 'wood.barn', floor: 'pave.flagstone', inside: 'wall.stone', ceiling: 'wood.barn', path: 'pave.cobblestone' }],
'Beach house': ['tropical', { wall: 'wall.shakes', wall2: 'wall.clapboard_white', roof: 'roof.standing_seam', trim: 'wood.painted_white', door: 'paint.peeling_wood', floor: 'wood.grey_boards', inside: 'interior.tongue_groove', tiles: 'stone.mosaic', path: 'wood.decking_grey' }],
'Tropical resort': ['tropical', { wall: 'stone.stucco_cream', wall2: 'wood.bamboo', roof: 'roof.thatch', trim: 'wood.redwood', door: 'wood.redwood', floor: 'wood.teak_decking', inside: 'stone.plaster', tiles: 'stone.mosaic', path: 'ground.coral_sand' }],
'Bunker': ['military', { wall: 'stone.cracked_concrete', wall2: 'mil.sandbag', roof: 'stone.concrete', trim: 'metal.steel_blasted', door: 'mil.hull_green', floor: 'stone.concrete', inside: 'wall.cmu', tiles: 'metal.diamond_plate', path: 'ground.trampled' }],
'Space station': ['scifi', { wall: 'special.scifi_white', wall2: 'space.isogrid', roof: 'space.solar_cells', trim: 'metal.anodized', door: 'special.scifi', floor: 'metal.grating', inside: 'special.scifi_white', ceiling: 'space.running_lights', tiles: 'rubber.flooring', path: 'ground.moon' }],
'Playground and nursery': ['play', { wall: 'stone.brick_yellow', wall2: 'paint.powder_coat', roof: 'roof.shingle_red', trim: 'plastic.toy_brick', door: 'plastic.abs', floor: 'interior.checker_vinyl', inside: 'interior.wallpaper_dots', tiles: 'interior.penny_tile', path: 'road.playground' }]
};
const DRAWN = new Set(['stone.limestone', 'stone.sandstone', 'stone.plaster', 'stone.basalt', 'metal.iron_cast']);
const GRAIN = { floorboards: () => 'x', siding: p => p.style === 'clap' ? 'x' : 'y', logs: () => 'x' };
const L = PE_MATLIB, memo = new Map(), where = new Map();
let sets = null;
const ptgDef = id => {
if (typeof PTG !== 'undefined')
return PTG.defaults(id);
ptgDef.lib = ptgDef.lib || (typeof PTG_MAKE !== 'undefined' ? PTG_ALL.make({}, () => { }) : { defaults: () => ({}) });
return ptgDef.lib.defaults(id);
};
const patternSize = m => {
if (m.unit)
return { units: m.unit[1], meters: m.unit[0].map((v, i) => +(v * m.unit[1][i]).toFixed(4)), depth: +(m.unit[2] * m.bump / 1000).toFixed(6) };
const p = m.pattern || 'none', S = SIZE[m.id], q = S || PAT[p + (m.variant || 0)] || PAT[p] || PAT.none, k = S || p === 'none' ? 1 : 1 / Math.max(.2, m.scale || 1);
return { units: q[1], meters: q[0].map((v, i) => +(v * k * q[1][i]).toFixed(4)), depth: +(q[2] * (S ? 1 : Math.min(2, k)) * (m.bump || 0) / 1000).toFixed(6) };
};
const kindOf = m => {
if (byName.has(m.id))
return byName.get(m.id);
for (const [r, k] of RULE)
if (r.test(m.id))
return k;
return GROUP[m.group] || 'stone';
};
const backOf = (m, k, pl) => {
const w = pl.includes('wall'), f = pl.includes('floor'), id = m.id;
if (pl.includes('roof'))
return /bitumen|green|solar/.test(id) ? 'flatroof' : k === 'sheet' || k === 'metal' ? 'metalroof' : 'tiledroof';
if (/^road|^pave/.test(id) || (pl.includes('ground') && k === 'asphalt'))
return 'road';
if (w && k === 'brick')
return 'brickwork';
if (k === 'block')
return 'blockwork';
if (/logs/.test(id))
return 'solidwood';
if (w && k === 'glass')
return 'glazed';
if (w && !f && k === 'concrete')
return 'cast';
if (w && (k === 'stone' || k === 'softstone'))
return 'masonry';
if (/stucco|render|pebbledash/.test(id))
return 'render';
if (w && (k === 'plaster' || k === 'drywall' || k === 'board'))
return 'studwall';
if (w && (k === 'tile' || k === 'porcelain' || k === 'marble'))
return 'tiled';
if (w && (k === 'wood' || k === 'darkwood' || k === 'ply'))
return 'clad';
if (w && (k === 'sheet' || k === 'metal'))
return 'panel';
if (f)
return /wood|darkwood|ply|board/.test(k) ? 'boards' : /cloth|softplastic|rubber/.test(k) ? 'soft' : k === 'concrete' ? 'slab' : k === 'sheet' ? '' : 'tilefloor';
return '';
};
const parse = () => {
for (const row of PLACE.trim().split('\n')) {
const [p, w, s, ids] = row.split(':');
for (const id of ids.split(' ')) {
const real = L.index(id) >= 0;
if (!real)
continue;
const o = where.get(id) || { places: new Set(), where: new Set(), styles: new Set() };
p.split(' ').forEach(x => o.places.add(x));
if (w.includes('i'))
o.where.add('indoor');
if (w.includes('o'))
o.where.add('outdoor');
s.split(' ').forEach(x => o.styles.add(x));
where.set(id, o);
}
}
sets = Object.entries(SET).map(([name, [style, S]]) => ({ name, style, ...S }));
};
const get = id => {
const m = L.get(id);
if (!m)
return null;
if (memo.has(m.id))
return memo.get(m.id);
if (!sets)
parse();
const W = where.get(m.id), places = W ? [...W.places] : [], k = kindOf(m), K = KIND[k], own = c => c === 'own' ? m.color : c;
let real = patternSize(m);
let grain = /wood|ply|board/.test(k) ? 'y' : '';
if (m.ptg && PTG_REAL[m.ptg] && !DRAWN.has(m.id)) {
grain = GRAIN[m.ptg] ? GRAIN[m.ptg]({ ...ptgDef(m.ptg), ...(m.ptgP || {}) }) : grain;
const [f, mm] = PTG_REAL[m.ptg], w = typeof f === 'function' ? f({ ...ptgDef(m.ptg), ...(m.ptgP || {}) }) : f;
real = { units: null, meters: [+(w || 1).toFixed(4), +(w || 1).toFixed(4)], depth: mm / 1000 };
}
const b = BACK[backOf(m, k, places)], core = K[0], one = c => c === 'own' ? core : c;
const r = { id: m.id, name: m.name, kind: k, real, grain, drawn: DRAWN.has(m.id), inside: { core, name: IN[core][0], color: own(IN[core][1]), layers: b ? b.layers.map(([n, mm, c]) => ({ name: n, mm, core: one(c) })) : [], frame: b && b.frame ? { kind: b.frame[0], every: b.frame[1], size: b.frame[2], core: b.frame[3] } : null },
breaks: { style: K[1], strength: K[2], chunk: [K[3], K[4]], sharp: K[5], dust: own(K[6]), dustAmount: K[7], sparks: K[8], bits: K[9] }, places, where: W ? [...W.where] : [], styles: W ? [...W.styles] : [], sets: sets.filter(s => Object.values(s).includes(m.id)).map(s => s.name) };
memo.set(m.id, r);
return r;
};
const insideRecord = (id, core) => {
if (id.startsWith('inside.')) {
core = id.slice(7);
id = 'stone.brick';
}
const m = core && !L.get(id) ? null : { ...L.get(id), ...(core ? { color: '#9b9b98' } : {}) }, I = get(id), c = core || I.inside.core, [name, col, o, unit] = IN[c], shade = (h, k) => '#' + [1, 3, 5].map(i => Math.max(0, Math.min(255, Math.round(parseInt(h.slice(i, i + 2), 16) * k))).toString(16).padStart(2, '0')).join('');
return { ...L.defaults, ...C, ...o, id: core ? 'inside.' + c : m.id + '/inside', name: core ? name : m.name + ': ' + name.toLowerCase(), group: 'Inside', color: col === 'own' ? m.color : col, color2: o.color2 === 'own' ? shade(m.color, .72) : o.color2, unit };
};
return { STYLES, KINDS: Object.keys(KIND), PLACES: ['floor', 'wall', 'ceiling', 'roof', 'trim', 'door', 'window', 'furniture', 'structure', 'ground'], get, insideRecord, patternSize,
get sets() {
if (!sets)
parse();
return sets;
},
set(name) {
return this.sets.find(s => s.name === name) || null;
},
setsFor(q = {}) {
return this.sets.filter(s => !q.style || s.style === q.style);
},
insides: Object.fromEntries(Object.entries(IN).map(([k, v]) => [k, { name: v[0], color: v[1], ...v[2], unit: v[3] }])),
find(q = {}) {
if (!sets)
parse();
return L.list.map(m => m.id).filter(id => {
const I = get(id);
return (!q.place || I.places.includes(q.place)) && (!q.where || I.where.includes(q.where)) && (!q.style || I.styles.includes(q.style)) && (!q.kind || I.kind === q.kind) && (!q.tileable || L.get(id).trans < .5);
});
},
problems() {
const bad = [], known = id => L.index(id) >= 0;
for (const row of PLACE.trim().split('\n'))
row.split(':')[3].split(' ').forEach(id => known(id) || bad.push('place: ' + id));
for (const [n, [st, S]] of Object.entries(SET)) {
if (!STYLES.includes(st))
bad.push('style: ' + st);
for (const [k, id] of Object.entries(S))
known(id) ? get(id).places.length || bad.push('set ' + n + ': ' + id + ' has no place') : bad.push('set ' + n + ', ' + k + ': ' + id);
}
Object.keys(SIZE).forEach(id => known(id) || bad.push('size: ' + id));
L.list.forEach(m => m.ptg && !PTG_REAL[m.ptg] && bad.push('no size for texture ' + m.ptg));
return bad;
} };
})();
const PE_MATBAKE = (() => {
const G = {}, DAMAGE = ['none', 'cracked', 'scorched', 'wet', 'dirty'], CRACK = { shatter: 1, splinter: 2, bend: 3, tear: 4 };
const VS = `#version 300 es
void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }`;
const TILE = `
uniform vec2 uU,uN; uniform float uSeed;
vec2 tL(float f){ return max(floor(f*uU+.5),1.); }
vec2 tL2(vec2 f){ return max(floor(f*uU+.5),1.); }
/* a lattice finer than the texels is only dust: it stops there */
float tN(vec2 uv,vec2 L,float s){ L=min(L,uN); return mix(.5,mmNp(uv*L,L,s+uSeed*7.),.9); }
float tNw(vec2 uv,vec2 L,vec2 w,float s){ return mix(.5,mmNp(uv*L+w,L,s+uSeed*7.),.9); }
float tF(vec2 uv,vec2 L,vec2 w,int oc,float s){ float a=.5,t=0.,n=0.; /* bent a little, so that large blotches do not line up with the lattice */
  w+=(vec2(mmNp(uv*L,L,s+61.+uSeed*7.),mmNp(uv*L,L,s+67.+uSeed*7.))-.5)*1.5; for(int i=0;i<6;i++){ if(i>=oc) break;
  t+=a*mmNp(uv*L+w*exp2(float(i)),L,s+float(i)*3.+uSeed*7.); n+=a; L*=2.; a*=.5; } return mix(.5,t/n,.9); }
vec3 tV(vec2 uv,vec2 L){ vec2 x=uv*L; vec3 i=vec3(floor(x),0.), f=vec3(fract(x),.5); float d1=8.,d2=8.,id=0.;
  for(int a=-1;a<=1;a++) for(int b=-1;b<=1;b++) for(int c=-1;c<=1;c++){ vec3 g=vec3(float(a),float(b),float(c)), k=i+g; k.xy=mod(k.xy,L); k.z+=uSeed*5.+9.;
    vec3 o=mmH3(k), r=g+o-f; float d=dot(r,r); if(d<d1){ d2=d1; d1=d; id=o.x; } else if(d<d2) d2=d; }
  return vec3(sqrt(d1),sqrt(d2),id); }
MMPat tPat(vec2 uv){
  MMPat P=mmPat0(); float am=uPatP.y, va=uPatP.z; const float PI2=6.2831853;
  vec3 V=uPatF.x>0.?tV(uv,tL(uPatF.x)):vec3(1.,1.,0.);
  float n1=uPatF.y>0.?tF(uv,tL(uPatF.y),vec2(0.),5,1.):.5, n2=uPatF.z>0.?tF(uv,tL(uPatF.z),vec2(0.),3,40.):.5, n3=uPatF.w>0.?tN(uv,tL(uPatF.w),80.):.5;
  if(uPat==2){ float pit=smoothstep(.34,.0,V.x)*step(.45,V.z); P.h=n1*.6+n3*.4-pit*1.6*am; P.m=clamp(pit*am*2.,0.,1.); P.v=.92+.16*n2; }
  else if(uPat==3){ float k=(n1*.7+n2*.3)*1.15, a=1.-am; P.m=smoothstep(a-.1,a+.1,k); P.h=.45+P.m*(.2+.5*n3); P.v=1.+(n2-.5)*.6*P.m; }
  else if(uPat==4){ P.v=1.+(V.z-.5)*.5*am; P.n=(mmH3(vec3(V.z*91.,V.z*37.,1.))-.5)*.16*am; P.h=.5+.15*smoothstep(.0,.06,V.y-V.x); }
  else if(uPat==5){ float th=1.-am*.8, fl=va>.5?step(1.-am,V.z)*smoothstep(.02,.1,V.y-V.x):smoothstep(th,th+.12,V.z)*smoothstep(.55,.2,V.x);
    P.m=fl; P.v=(.86+.28*n1)*(va>.5?(.72+.56*fract(V.z*7.3)):1.); P.h=n1*.5+n3*.3-(va>.5?0.:.7*smoothstep(.8,1.,n2*1.3)*(1.-fl)); }
  else if(uPat==7){ vec2 a=max(floor(uU*vec2(.8,.45)+.5),vec2(1.,0.)), b=max(floor(uU*vec2(.5,.9)+.5),vec2(0.,1.));
    float t=dot(uv,a)+(n1-.5)*2.6+(n2-.5)*.5, v1=pow(1.-abs(sin(t*3.14159265)),9.), t2=dot(uv,vec2(-b.x,b.y))+(n1-.5)*3.4+(n2-.5)*.9, v2=pow(1.-abs(sin(t2*3.14159265)),18.)*.55;
    P.m=clamp((v1+v2)*am*1.5+(n1-.5)*.5*am,0.,1.); P.v=.94+.12*n2; P.h=.5-.3*P.m; }
  else if(uPat==8){ float k=tL2(vec2(1.,7.)).y, k2=k*3., w=(n1-.5)*5.; float band=mmNp(vec2(3.7,uv.y*k+w),vec2(64.,k),uSeed)*.6+mmNp(vec2(9.1,uv.y*k2+w*3.),vec2(64.,k2),uSeed+4.)*.4;
    P.m=clamp((band-.5)*am*3.2+.5,0.,1.)*min(1.,am*2.); P.v=.92+.16*n2; P.h=band*.5+n3*.5; }
  else if(uPat==9){ float fib=tN(uv,tL2(vec2(70.,2.5)),30.);
    if(va>.5){ float node=1.-smoothstep(.0,.035,abs(fract(uv.y*tL(.9).y+.3)-.5)); P.m=clamp(node*.85+(fib-.35)*.6*am,0.,1.); P.h=.5+node*.4-fib*.2; P.v=.95+.1*n2; }
    else { /* a board sawn along the trunk: rings as long lines that bow where the saw met them at a slant */
      float bow=tF(uv,tL2(vec2(1.2,.45)),vec2(0.),2,50.), r=uv.x*tL(6.).x+(bow-.5)*7.+(n1-.5)*.7, ring=fract(r), late=smoothstep(.45,.9,ring)*(1.-smoothstep(.93,1.,ring));
      P.m=clamp(late*am*1.4+(fib-.5)*.35,0.,1.); P.v=.93+.14*n2; P.h=.5-late*.35+(fib-.5)*.3; } }
  else if(uPat==12){ float tuft=va>.5?1.-smoothstep(.0,.75,V.x):n3; P.h=tuft*.6+n3*.4; P.m=clamp((n1-.5)*2.4*am+.5*am,0.,1.); P.v=.88+.24*mix(n3,tuft,.5); }
  else if(uPat==13){ float cr=1.-smoothstep(.0,.13,V.y-V.x); P.h=1.-cr*.7+(n3-.5)*.12; P.m=cr*am; P.v=.9+.2*n1; }
  else if(uPat==14){ vec2 L=min(tL(uPatF.w),uN); vec3 r=mmH3(vec3(mod(floor(uv*L),L),uSeed)+.5); P.n=(r-.5)*.8*am*step(.55,r.z); P.v=1.+(r.y-.5)*.35*am; }
  else if(uPat==16){ float w=.05+.25*am, cr=1.-smoothstep(.0,w,V.y-V.x); P.e=pow(cr,1.5)*(.75+.25*sin(V.z*40.))+.2*smoothstep(.45,.9,n2)*cr; P.m=cr; P.h=1.-cr; P.v=.85+.3*n1*(1.-cr); }
  else if(uPat==17){ P.h=n3*.55+n1*.45; P.m=smoothstep(.55,.8,tN(uv,tL(uPatF.w*.61),90.))*am*1.5; P.v=.86+.28*n2; }
  else if(uPat==18){ float f1=abs(tNw(uv,tL2(vec2(6.,.9)),vec2(n1*2.,0.),60.)*2.-1.), rg=pow(f1,.6); P.h=rg*.8+n3*.2; P.m=(1.-rg)*am; P.v=.85+.3*n2; }
  else if(uPat==19){ vec2 a=tL2(vec2(.8,.3)), b=tL2(vec2(.3,.7)); float s=sin(PI2*dot(uv,a)+n1*5.)+sin(PI2*dot(uv,vec2(-b.x,b.y))+n1*4.)+sin(PI2*dot(uv,vec2(a.x,-b.y))+n1*6.); P.h=.5+s*.16*am; }
  else if(uPat==20){ float edge=smoothstep(.0,.22,V.y-V.x);
    if(va<.5){ P.h=edge*(1.-V.x*.6); P.v=.93+.1*edge; }
    else if(va<1.5){ P.h=edge*.7+n3*.3; P.m=step(1.-am*.75,V.z)*.9; P.v=.8+.4*fract(V.z*5.7); }
    else { float po=smoothstep(.32,.1,V.x)*step(.5,V.z); P.h=1.-po; P.m=clamp(po*am*2.,0.,1.); P.v=.94+.12*n1; } }
  else if(uPat==21){ float gap=1.-smoothstep(.02,.12,V.y-V.x); P.h=1.-smoothstep(.0,.75,V.x)-gap*.3; P.m=clamp(gap*.8+step(1.-am*.5,V.z)*.7,0.,1.); P.v=(.8+.4*fract(V.z*9.1))*(.92+.16*n3)*(1.-.35*gap); }
  else if(uPat==22){ float y=uv.y*tL(4.5).y+(n1-.5)*4.+sin(PI2*uv.x*tL(.4).x)*.4, s1=abs(fract(y)-.5)*2., w=am*(.6+.8*n2);
    if(va>.5) w*=smoothstep(.25,.6,tN(uv,tL2(vec2(2.6,4.)),70.))*1.25; P.m=1.-smoothstep(w-.06,w+.06,s1); P.h=.4+n3*.4; P.v=.88+.24*n2; }
  else if(uPat==23){ if(va>1.5){ float th=.66-.32*am; P.m=smoothstep(th-.012,th+.012,n1*.88+n2*.12); }
    else { float d=V.x+(n2-.5)*.35, r=(.16+.34*am)*(.75+.5*V.z); P.m=1.-smoothstep(r-.03,r+.03,d);
      if(va>.5){ float in1=1.-smoothstep(r*.55-.03,r*.55+.03,d), br=smoothstep(.3,.42,tN(uv,tL(9.),71.)); P.m*=(1.-in1)*br; P.v=1.-.22*in1; } }
    P.e=P.m; P.h=.4+n3*.4; P.v*=.9+.2*n2; }
  else if(uPat==25){ if(va>1.5){ float a=V.z, b2=fract(V.z*7.3); P.m=step(1.-am,a); P.v=mix(1.,.45,step(.7,b2));
      if(va>2.5){ float ld=smoothstep(.03,.05,V.y-V.x); P.m*=ld; P.v=mix(.01,.75+.5*b2,ld); P.e=ld; P.h=1.-ld; } }
    else { vec2 g=tL(14.), c=va>.5?(floor(uv*g)+.5)/g:uv; float a=tF(c,tL(uPatF.y),vec2(0.),4,5.), b2=tF(c,tL(uPatF.y*1.15),vec2(0.),4,25.), e=va>.5?.002:.012, th=.6-.2*am;
      P.m=smoothstep(th-e,th+e,a); P.v=mix(1.,.4,smoothstep(.57-e,.57+e,b2)); }
    P.h=.45+n3*.1; }
  else if(uPat==29){ if(va>.5){ float w=(1.-smoothstep(.05,.5,V.x))*smoothstep(.25,.6,V.z); P.h=.3+w*.65+n3*.08; P.m=w*am; P.v=.85+.3*n1; }
    else { float c1=pow(1.-abs(tNw(uv,tL2(vec2(6.,11.)),vec2(n1*4.),72.)*2.-1.),5.), c2=pow(1.-abs(tNw(uv,tL2(vec2(19.,13.)),vec2(n2*2.),73.)*2.-1.),5.), c=clamp(c1+c2*.55,0.,1.);
      P.h=1.-c*.8+(n3-.5)*.1; P.m=c*am; P.v=.88+.24*n1; } }
  else if(uPat==30){ if(va<.5){ float c=tF(uv,tL(2.),vec2(n1,n2)*2.6,5,74.); vec2 L=tL(22.), x=uv*L; vec3 st=mmH3(vec3(mod(floor(x),L),3.)); float sr=length(fract(x)-.5);
      P.e=pow(smoothstep(.4,.75,c),1.6)*.9+step(.965,st.x)*(1.-smoothstep(.08,.3,sr))*2.5; P.m=smoothstep(.35,.7,c)*am; }
    else if(va<1.5){ float r1=1.-abs(tF(uv,tL(1.7),vec2(0.),5,75.)*2.-1.), r2=1.-abs(tF(uv,tL(3.1),vec2(0.),4,76.)*2.-1.); P.e=pow(r1,26.)+pow(r2,40.)*.5; P.m=P.e; }
    else { P.e=pow(.5+.5*sin(PI2*dot(uv,tL2(vec2(1.,2.)))+n1*9.),2.)*(.4+n2); P.m=1.-P.e; } }
  return P; }
uniform vec3 uA,uB; uniform vec4 uS; uniform float uGl;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;
vec2 hi(float h){ float v=floor(clamp(h,0.,1.)*65535.+.5), a=floor(v/256.); return vec2(a,v-a*256.)/255.; }
void main(){ vec3 c=vec3(0.),n=vec3(0.); vec4 s=vec4(0.);
  for(int i=0;i<4;i++){ vec2 uv=fract((gl_FragCoord.xy+vec2(float(i&1),float(i>>1))*.5-.25)/uN); MMPat p;
    if(uPat==0) p=mmPat0(); else if(mmFlat()) p=mmPat2(uv*uU,tN(uv,max(tL(uPatF.w),1.),80.)); else p=tPat(uv);
    c+=clamp(mix(uA,uB,clamp(p.m,0.,1.))*p.v,0.,1.); n+=p.n; s+=vec4(clamp(p.h,0.,1.),clamp(mix(uS.x,uS.z,p.m),0.,1.),clamp(mix(uS.y,uS.w,p.m),0.,1.),uGl<.5?1.:uGl<1.5?p.e:1.-p.m); }
  o0=vec4(pow(c*.25,vec3(1./2.2)),clamp(s.w*.25,0.,1.)); o1=vec4(hi(s.x*.25),s.y*.25,s.z*.25); o2=vec4(clamp(n.xy*.125+.5,0.,1.),0.,1.); }`;
const FIN = `
uniform sampler2D uT0,uT1,uT2; uniform vec2 uN,uM; uniform vec4 uD,uK; uniform float uSeed,uHasN,uLin; uniform vec3 uBare;
vec2 swp(vec2 v){ return uK.w>.5?v.yx:v; }
/* uM metres; uD depth (m), damage kind, amount, how it cracks; uK wood 1, upright 1, porous 0..1, boards run across 1 */
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2; layout(location=3) out vec4 o3;
vec2 ml(float cell){ return max(floor(uM/cell+.5),1.); }
vec2 ml2(vec2 cell){ return max(floor(uM/cell+.5),1.); }
float dN(vec2 uv,vec2 L,float s){ return mmNp(uv*L,L,s+uSeed*11.); }
float dF(vec2 uv,vec2 L,float s){ return mmFp(uv*L,L,s+uSeed*11.); }
/* cells on a flat lattice: distance to the border between the two nearest, and a number for the cell */
vec2 dV(vec2 x,vec2 L,float s){ vec2 i=floor(x),f=fract(x),mg=vec2(0.),mr=vec2(0.); float d=9.,id=0.;
  for(int a=-1;a<=1;a++) for(int b=-1;b<=1;b++){ vec2 g=vec2(float(a),float(b)); vec3 h=mmH3(vec3(mod(i+g,L),s+uSeed*11.)); vec2 r=g+h.xy*.8+.1-f; float q=dot(r,r); if(q<d){ d=q; mr=r; mg=g; id=h.z; } }
  d=9.; for(int a=-2;a<=2;a++) for(int b=-2;b<=2;b++){ vec2 g=mg+vec2(float(a),float(b)); vec2 r=g+mmH3(vec3(mod(i+g,L),s+uSeed*11.)).xy*.8+.1-f; vec2 e=r-mr; if(dot(e,e)>1e-5) d=min(d,dot(.5*(mr+r),normalize(e))); }
  return vec2(d,id); }
float px(){ return max(uM.x/uN.x,uM.y/uN.y); }
/* x how far the surface is pushed in (m), y the crack or burn itself, z softer surroundings */
vec3 dmg(vec2 uv){ int k=int(uD.y+.5), st=int(uD.w+.5); float am=uD.z; vec3 r=vec3(0.);
  if(k==1){
    if(st==1){ /* glass and glaze: sharp shards, big ones broken again into small */
      vec2 L=ml(.16); vec2 a=dV(uv*L,L,1.), L2=ml(.055), b=dV(uv*L2,L2,2.); float w=max(.0012,px()*.8), c=1.-smoothstep(w*.5,w*1.6,a.x*.16), e=(1.-smoothstep(w*.4,w*1.3,b.x*.055))*step(1.-am*.8,a.y);
      r=vec3(.0012*max(c,e),max(c,e*.8),step(1.-am*.8,a.y)*.25); }
    else if(st==2){ /* wood: splits along the grain */
      float s=0.; for(int i=0;i<2;i++){ float q=float(i); vec2 L=ml2(swp(vec2(.09-.045*q,1.4-.5*q))), wv=swp(vec2((dN(uv,ml2(swp(vec2(.3,.25))),9.)-.5)*.012,0.))/uM; float n=dN(uv+wv,L,20.+q*7.), w=(.03+.03*am)*(1.-.4*q), g=smoothstep(.62-.4*am,.8-.4*am,dN(uv,ml2(swp(vec2(.12,.5))),31.+q)); s=max(s,(1.-smoothstep(w*.3,w,abs(n-.5)))*g); }
      r=vec3(.005*s,s,s*.3); }
    else if(st==3){ /* metal: dents and scratches down to the bare metal */
      float d=smoothstep(.62-.18*am,.86,dF(uv,ml(.22),40.)); vec2 L=ml(.35),x=uv*L; float s=0.; for(int i=0;i<3;i++){ float q=float(i); vec3 h=mmH3(vec3(mod(floor(x),L),50.+q+uSeed)); vec2 f=fract(x)-.5; float an=h.x*3.14159; vec2 t=vec2(cos(an),sin(an)); float al=dot(f,t),ac=dot(f,vec2(-t.y,t.x))+(h.y-.5)*.4;
        float w=max(.0025,px()*2.); s=max(s,(1.-smoothstep(w,w*2.2,abs(ac)))*smoothstep(.36,.2,abs(al))*step(h.z,am)); }
      r=vec3(.008*d+.0003*s,max(s,smoothstep(.8,.95,dN(uv,ml(.02),44.))*d),d); }
    else if(st==4){ /* cloth and skins: worn thin, then torn */
      float n=dF(uv,ml(.16),60.), t=smoothstep(.80-.3*am,.84-.3*am,n), f=smoothstep(.70-.3*am,.82-.3*am,n); r=vec3(.003*t,t,f); }
    else { /* masonry, plaster, concrete, plastic: wandering cracks with crumbled edges */
      vec2 wv=vec2(dF(uv,ml(.12),70.),dF(uv,ml(.12),71.))-.5; vec2 L=ml(.42); float c=0.,z=0.;
      vec2 a=dV(uv*L+wv*.55,L,3.); float g=smoothstep(.75-.75*am,.95-.6*am,dF(uv,ml(.5),72.)+.25), w=max(.0035*(.4+dN(uv,ml(.05),73.)*1.4),px()*.9); c=(1.-smoothstep(w*.45,w*1.5,a.x*.42))*g; z=(1.-smoothstep(0.,.03,a.x*.42))*g;
      vec2 L2=ml(.15), b=dV(uv*L2+wv*.4,L2,4.); float g2=smoothstep(.95-.6*am,1.1-.6*am,dF(uv,ml(.35),74.)+.2); c=max(c,(1.-smoothstep(w*.3,w*1.1,b.x*.15))*g2*.8);
      float ch=smoothstep(.5,.62,dF(uv,ml(.025),75.))*z*smoothstep(.2,.9,am); r=vec3(.006*c+.0035*ch,c,max(z*.35,ch)); } }
  else if(k==2){ float n=dF(uv,ml(.55),80.)*.75+dF(uv,ml(.09),81.)*.25, a=1.-am; float ch=smoothstep(a*.72+.08,a*.72+.30,n); float al=0.;
    if(uK.x>.5){ vec2 L=ml2(swp(vec2(.035,.055))); al=(1.-smoothstep(.02,.14,dV(uv*L,L,8.).x))*smoothstep(.5,1.,ch); } r=vec3(.004*al,ch,smoothstep(a*.72-.12,a*.72+.1,n)); }
  else if(k==3){ float n=dF(uv,ml(.6),90.); r=vec3(0.,smoothstep(.75-.9*am,1.-.75*am,n+.2),0.); }
  else if(k==4){ float n=dF(uv,ml(.5),95.)*.7+dF(uv,ml(.07),96.)*.3, s=uK.y>.5?dF(uv,ml2(vec2(.05,1.1)),97.)*.6+dN(uv,ml2(vec2(.018,.6)),98.)*.4:n; r=vec3(0.,smoothstep(.72-.5*am,1.-.4*am,n*.55+s*.45+.12),n); }
  return r; }
float hAt(ivec2 p){ vec4 t=texelFetch(uT1,ivec2(mod(vec2(p),uN)),0); return (t.r*65280.+t.g*255.)/65535.; }
vec2 hi(float h){ float v=floor(clamp(h,0.,1.)*65535.+.5), a=floor(v/256.); return vec2(a,v-a*256.)/255.; }
void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec2 uv=gl_FragCoord.xy/uN, tx=uM/uN; vec4 t0=texelFetch(uT0,p,0),t1=texelFetch(uT1,p,0),t2=texelFetch(uT2,p,0);
  float h=hAt(p), D=uD.x, rough=t1.b, metal=t1.a; vec3 col=pow(t0.rgb,vec3(2.2)); vec2 g;
  if(uHasN>.5){ vec3 n=t2.xyz*2.-1.; g=-n.xy/max(n.z,.15); } else g=vec2(hAt(p+ivec2(1,0))-hAt(p-ivec2(1,0)),hAt(p+ivec2(0,1))-hAt(p-ivec2(0,1)))*.5*D/tx-(t2.xy*2.-1.)*2.;
  float occ; if(uHasN>.5) occ=t2.a; else { float r=max(2.,uN.x*.012),a=0.; for(int i=0;i<12;i++){ float an=float(i)*2.39996,q=r*sqrt((float(i)+.5)/12.); a+=max(0.,hAt(p+ivec2(round(vec2(cos(an),sin(an))*q)))-h); } occ=1.-clamp(a/12.*D/(r*max(tx.x,tx.y))*2.2,0.,.8); }
  float dh=0.; int k=int(uD.y+.5);
  if(k>0){ vec3 d=dmg(uv); vec2 e=1./uN; float dx=dmg(uv+vec2(e.x,0.)).x-dmg(uv-vec2(e.x,0.)).x, dy=dmg(uv+vec2(0.,e.y)).x-dmg(uv-vec2(0.,e.y)).x; g-=vec2(dx,dy)*.5/tx; dh=d.x; int st=int(uD.w+.5);
    if(k==1){ if(st==1){ col=mix(col,mix(col,vec3(.85),.55),d.y); col*=1.-.08*d.z; rough=mix(rough,.45,d.y); }
      else if(st==3){ col=mix(col,uBare,d.y*.8); metal=mix(metal,1.,d.y*.8); rough=mix(rough,.38,d.y*.8); }
      else if(st==4){ col=mix(col,col*1.25+.02,d.z*.5); col*=1.-.85*d.y; rough=mix(rough,1.,d.z); }
      else if(st==2){ col*=1.-.8*d.y; rough=mix(rough,.95,d.y); }
      else { col=mix(col,uBare,d.z*.7); col*=1.-.85*d.y; rough=mix(rough,.95,max(d.y,d.z)); metal*=1.-max(d.y,d.z); }
      occ*=1.-.6*d.y; }
    else if(k==2){ vec3 br=col*vec3(.42,.27,.16); col=mix(col,br,d.z*.85); vec3 ash=mix(vec3(.012,.011,.010),vec3(.10,.095,.09),dF(uv,ml(.03),83.)*.5); col=mix(col,ash,d.y*.96); rough=mix(rough,.96,max(d.y,d.z*.5)); metal*=1.-.75*d.y; occ*=1.-.35*d.x/.004; }
    else if(k==3){ float w=d.y, lo=smoothstep(.6,.25,h)*step(.0005,D)*w; col*=mix(1.,mix(.92,.42,uK.z),w); rough=mix(rough,mix(.07,.22,uK.z),w); rough=mix(rough,.03,lo); g*=1.-.55*w-.4*lo; }
    else if(k==4){ float c=clamp((1.-occ)*1.6,0.,1.), w=clamp(d.y*.85+c*uD.z*1.3*(.4+d.z),0.,1.)*mix(.75,1.,uD.z); vec3 di=mix(vec3(.060,.045,.032),vec3(.17,.14,.105),dF(uv,ml(.04),99.)); col=mix(col,mix(col*.5,di,.72),w); rough=mix(rough,.94,w); metal*=1.-.8*w; } }
  float H=D>1e-6?clamp(h-dh/max(D,.004),0.,1.):.5; vec3 n=normalize(vec3(-g,1.)); col=clamp(col,0.,1.);
  o0=vec4(uLin>.5?col:pow(col,vec3(1./2.2)),1.); o1=vec4(n*.5+.5,1.); o2=vec4(occ,rough,metal,H); o3=vec4(hi(H),t0.a*(k==2?1.-dmg(uv).y:1.),1.); }`;
const flat = () => {
const f = PE_MAT_GLSL.fs, a = f.indexOf('float mmH(vec3 p){'), b = f.indexOf('/* the solid patterns:');
return '#version 300 es\nprecision highp float; precision highp int; precision highp sampler2D;\nconst vec4 uFast=vec4(0.),uFast2=vec4(0.),uSurf2=vec4(0.);\n' + f.slice(a, b);
};
const ctxs = new WeakMap();
const kit = gl => {
let K = ctxs.get(gl);
if (K && gl.isProgram(K.base.p))
return K;
const make = fs => {
const p = gl.createProgram(), sh = [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]].map(([t, s]) => {
const o = gl.createShader(t);
gl.shaderSource(o, s);
gl.compileShader(o);
gl.attachShader(p, o);
return o;
});
gl.linkProgram(p);
if (!gl.getProgramParameter(p, gl.LINK_STATUS))
throw new Error('material baker: ' + (gl.getShaderInfoLog(sh[1]) || gl.getProgramInfoLog(p) || 'the graphics context was lost').slice(0, 300));
sh.forEach(o => gl.deleteShader(o));
const u = {};
for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
const a = gl.getActiveUniform(p, i);
u[a.name] = [gl.getUniformLocation(p, a.name), a.type];
}
return { p, u };
};
const head = flat();
K = { base: make(head + TILE), fin: make(head + FIN), vao: gl.createVertexArray() };
ctxs.set(gl, K);
return K;
};
const set = (gl, X, U) => {
gl.useProgram(X.p);
for (const k in U) {
const L = X.u[k], v = U[k];
if (!L)
continue;
if (L[1] === gl.INT || L[1] === gl.SAMPLER_2D)
gl.uniform1i(L[0], v);
else if (L[1] === gl.FLOAT)
gl.uniform1f(L[0], v);
else
gl['uniform' + v.length + 'fv'](L[0], v);
}
};
const own = () => {
if (G.gl && !G.gl.isContextLost())
return G.gl;
const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(4, 4) : document.createElement('canvas');
G.gl = c.getContext('webgl2', { antialias: false, depth: false, alpha: true, premultipliedAlpha: false, powerPreference: 'low-power' });
if (!G.gl)
throw new Error('material baker: this browser gave no WebGL2 context');
return G.gl;
};
const keep = gl => {
const B = [], A = gl.getParameter(gl.ACTIVE_TEXTURE);
for (let i = 0; i < 3; i++) {
gl.activeTexture(gl.TEXTURE0 + i);
B.push([gl.getParameter(gl.TEXTURE_BINDING_2D), gl.getParameter(gl.SAMPLER_BINDING)]);
gl.bindSampler(i, null);
}
const S = { p: gl.getParameter(gl.CURRENT_PROGRAM), v: gl.getParameter(gl.VERTEX_ARRAY_BINDING), d: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), r: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), w: gl.getParameter(gl.VIEWPORT), m: gl.getParameter(gl.COLOR_WRITEMASK),
fl: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL), pm: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL), al: gl.getParameter(gl.UNPACK_ALIGNMENT), pb: gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING), pk: gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) };
const E = [gl.BLEND, gl.CULL_FACE, gl.DEPTH_TEST, gl.SCISSOR_TEST, gl.STENCIL_TEST, gl.RASTERIZER_DISCARD, gl.SAMPLE_COVERAGE, gl.SAMPLE_ALPHA_TO_COVERAGE].filter(e => gl.isEnabled(e));
E.forEach(e => gl.disable(e));
gl.colorMask(true, true, true, true);
gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
return () => {
E.forEach(e => gl.enable(e));
B.forEach(([t, s], i) => {
gl.activeTexture(gl.TEXTURE0 + i);
gl.bindTexture(gl.TEXTURE_2D, t);
gl.bindSampler(i, s);
});
gl.activeTexture(A);
gl.useProgram(S.p);
gl.bindVertexArray(S.v);
gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, S.d);
gl.bindFramebuffer(gl.READ_FRAMEBUFFER, S.r);
gl.viewport(...S.w);
gl.colorMask(...S.m);
gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, S.fl);
gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, S.pm);
gl.pixelStorei(gl.UNPACK_ALIGNMENT, S.al);
gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, S.pb);
gl.bindBuffer(gl.PIXEL_PACK_BUFFER, S.pk);
};
};
const texOf = (gl, N, data, fmt) => {
const t = gl.createTexture();
gl.activeTexture(gl.TEXTURE0);
gl.bindTexture(gl.TEXTURE_2D, t);
gl.texImage2D(gl.TEXTURE_2D, 0, fmt || gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data || null);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
return t;
};
const draw = (gl, K, N, out) => {
const f = gl.createFramebuffer();
gl.bindFramebuffer(gl.FRAMEBUFFER, f);
out.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
gl.drawBuffers(out.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
gl.viewport(0, 0, N, N);
gl.bindVertexArray(K.vao);
gl.drawArrays(gl.TRIANGLES, 0, 3);
return f;
};
const local = msg => {
if (!G.port) {
G.port = {};
G.out = [];
PTG_ALL.make(G.port, m => G.out.push(m));
}
G.out.length = 0;
G.port.onmessage({ data: msg });
const r = G.out.pop();
if (!r || r.error)
throw new Error(r ? r.error : 'the texture library gave no answer');
return r;
};
const pool = () => {
if (G.wk || G.noWorker || typeof Worker === 'undefined')
return G.wk;
try {
const url = URL.createObjectURL(new Blob([PTG_ALL.src()], { type: 'text/javascript' })), W = G.wk = { list: [], waits: new Map(), id: 0 };
const n = Math.max(1, Math.min(4, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1));
for (let i = 0; i < n; i++) {
const w = new Worker(url);
w.onmessage = e => {
const c = W.waits.get(e.data.id);
W.waits.delete(e.data.id);
if (c)
e.data.error ? c[1](new Error(e.data.error)) : c[0](e.data);
};
w.onerror = () => {
G.noWorker = 1;
const all = [...W.waits.values()];
W.waits.clear();
G.wk = null;
all.forEach(c => c[1](new Error('worker')));
};
W.list.push(w);
}
}
catch (e) {
G.noWorker = 1;
G.wk = null;
}
return G.wk;
};
const call = (W, i, msg) => new Promise((res, rej) => {
msg.id = ++W.id;
W.waits.set(msg.id, [res, rej]);
W.list[i % W.list.length].postMessage(msg);
});
const ptgMaps = async (id, P, seed, N) => {
const lib = typeof PTG !== 'undefined' ? PTG : G.lib || (G.lib = PTG_ALL.make({}, () => { }));
const run = async (W) => {
const k = Math.min(W ? W.list.length : 4, Math.ceil(N / 64)), step = Math.ceil(N / k), parts = [], jobs = [];
for (let y0 = 0; y0 < N; y0 += step)
jobs.push({ type: 'gen', preset: id, P, seed, N, y0, y1: Math.min(N, y0 + step) });
if (W)
parts.push(...await Promise.all(jobs.map((j, i) => call(W, i, j))));
else
for (const j of jobs) {
await new Promise(r => setTimeout(r, 0));
parts.push(local({ ...j, id: 0 }));
}
const alb = new Float32Array(N * N * 3), h = new Float32Array(N * N), r = new Float32Array(N * N), met = parts[0].m ? new Float32Array(N * N) : null, lit = met && new Float32Array(N * N);
parts.forEach((d, i) => {
if (met) {
met.set(d.m, jobs[i].y0 * N);
lit.set(d.e, jobs[i].y0 * N);
}
alb.set(d.alb, jobs[i].y0 * N * 3);
h.set(d.h, jobs[i].y0 * N);
r.set(d.r, jobs[i].y0 * N);
});
let lo = 1e9, hi = -1e9;
for (const v of h) {
lo = Math.min(lo, v);
hi = Math.max(hi, v);
}
const s = hi > lo ? Math.min(1 / (hi - lo), 8) : 1;
for (let i = 0; i < h.length; i++)
h[i] = (h[i] - lo) * s;
const pm = { type: 'post', h, N, D: lib.rig.depth(id), nup: false }, post = W ? await call(W, 0, pm) : local({ ...pm, id: 0 });
return { alb, r, h, occ: lib.rig.shade(id, post.occ), nrm: post.nrm, met, lit };
};
const W = pool();
try {
return await run(W);
}
catch (e) {
if (!W || !G.noWorker)
throw e;
return run(null);
}
};
const b8 = v => Math.max(0, Math.min(255, Math.round(v * 255)));
const plan = (id, o = {}) => {
const bare = String(id).startsWith('inside.') && PE_MATINFO.insides[id.slice(7)], m0 = bare ? PE_MATINFO.insideRecord(id) : PE_MATLIB.get(id);
if (!m0)
throw new Error('no material called ' + id);
const inside = !!bare || o.face === 'inside', I = PE_MATINFO.get(bare ? 'stone.concrete' : m0.id), m = bare ? m0 : inside ? PE_MATINFO.insideRecord(m0.id) : m0;
const ptg = !inside && m.ptg && o.source !== 'pattern' && (!I.drawn || o.source === 'texture') && typeof PTG_MAKE !== 'undefined' ? m.ptg : '', pat = PE_MAT_PATTERNS[m.pattern] || PE_MAT_PATTERNS.none;
const R = ptg ? I.real : PE_MATINFO.patternSize(m), N = Math.max(16, Math.min(4096, 2 ** Math.round(Math.log2(o.size || 512))));
let units = R.units || [1, 1], meters = R.meters;
if (!ptg && o.meters) {
const w = Array.isArray(o.meters) ? o.meters : [o.meters, o.meters], u = [meters[0] / units[0], meters[1] / units[1]];
units = [0, 1].map(i => Math.max(1, Math.round(w[i] / u[i])));
meters = [0, 1].map(i => units[i] * u[i]);
}
const damage = Math.max(0, DAMAGE.indexOf(o.damage || 'none'));
return { m0, m, I, ptg, pat, N, units, meters: meters.map(v => +v.toFixed(4)), depth: R.depth, damage, amount: o.amount == null ? .5 : o.amount, seed: o.seed == null ? 1 : o.seed, inside };
};
const finish = (gl, K, J, src, o, out, hasN, sd) => {
const { m, N, I } = J, lin = PE_MATLIB.lin, D = J.depth, br = I.breaks, bare = br.style === 'bend' ? [.42, .42, .43] : lin(I.inside.color), res = [texOf(gl, N, null, o.gl && o.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8), texOf(gl, N), texOf(gl, N), texOf(gl, N)];
src.forEach((t, i) => {
gl.activeTexture(gl.TEXTURE0 + i);
gl.bindTexture(gl.TEXTURE_2D, t);
});
set(gl, K.fin, { uT0: 0, uT1: 1, uT2: 2, uN: [N, N], uM: J.meters, uD: [D, J.damage, J.damage ? Math.max(0, Math.min(1, J.amount)) : 0, CRACK[br.style] || 0], uK: [/wood|board|ply/.test(I.kind) ? 1 : 0, I.places.includes('floor') || I.places.includes('ground') ? 0 : 1, m.metal > .5 ? 0 : Math.max(0, Math.min(1, (m.rough - .3) * 1.8)), I.grain === 'x' ? 1 : 0], uSeed: sd, uHasN: hasN ? 1 : 0, uLin: o.gl && o.srgb ? 1 : 0, uBare: bare });
const f = draw(gl, K, N, res);
Object.assign(out, { id: J.m0.id, name: J.m0.name, size: N, meters: J.meters, depth: D, face: J.inside ? 'inside' : 'surface', damage: DAMAGE[J.damage], material: m });
if (o.gl) {
gl.deleteFramebuffer(f);
gl.deleteTexture(res[3]);
out.tex = { color: res[0], normal: res[1], ormh: res[2] };
out.bytes = Math.round(N * N * 16);
gl.activeTexture(gl.TEXTURE0);
for (let i = 0; i < 3; i++) {
gl.bindTexture(gl.TEXTURE_2D, res[i]);
gl.generateMipmap(gl.TEXTURE_2D);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
}
}
else {
const rd = i => {
const a = new Uint8Array(N * N * 4);
gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, a);
return a;
};
const orm = rd(2), h3 = rd(3), h = new Uint8Array(N * N * 4), h16 = new Uint16Array(N * N), glow = m.glow > 0 && m.emitMask ? new Uint8Array(N * N * 4) : null, ge = lin(m.emit).map(v => v ** (1 / 2.2));
for (let i = 0; i < N * N; i++) {
const q = i * 4;
h16[i] = h3[q] << 8 | h3[q + 1];
h[q] = h[q + 1] = h[q + 2] = orm[q + 3];
h[q + 3] = orm[q + 3] = 255;
if (glow) {
const g = (h3[q + 2] / 255) ** (1 / 2.2);
for (let k = 0; k < 3; k++)
glow[q + k] = b8(g * ge[k]);
glow[q + 3] = 255;
}
}
out.maps = { color: rd(0), normal: rd(1), orm, height: h, ...(glow ? { glow } : {}) };
out.height16 = h16;
gl.deleteFramebuffer(f);
res.forEach(t => gl.deleteTexture(t));
}
src.forEach(t => gl.deleteTexture(t));
if (gl.isContextLost())
throw new Error('material baker: the graphics context was lost');
return out;
};
const finishInto = (gl, id, src, N, o = {}) => finish(gl, kit(gl), { ...plan(id, { ...o, size: N }), N }, src, { ...o, gl }, {}, true, ((o.seed == null ? 1 : o.seed) * 13 + own1(id)) % 97);
const own1 = id => [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 97, 7);
const render = async (gl, id, o) => {
const J = plan(id, o), { m, N, I } = J, lin = PE_MATLIB.lin, out = {};
let M = null, src;
const sd = (J.seed * 13 + own1(J.m0.id)) % 97;
if (J.ptg) {
const lib = typeof PTG !== 'undefined' ? PTG : G.lib || (G.lib = PTG_ALL.make({}, () => { }));
M = await ptgMaps(J.ptg, { ...lib.defaults(J.ptg), ...(m.ptgP || {}) }, J.seed, N);
}
const back = o.gl ? keep(gl) : null, K = kit(gl);
try {
const mask = m.glow > 0 && m.emitMask ? +m.emitMask || 0 : 0, r2 = m.rough2 < 0 ? m.rough : m.rough2, m2 = m.metal2 < 0 ? m.metal : m.metal2;
if (M) {
const n = N * N, a = new Uint8Array(n * 4), b = new Uint8Array(n * 4), c = new Uint8Array(n * 4), avg = [0, 0, 0], want = lin(m.color), met = b8(m.ptgMetal >= 0 ? m.ptgMetal : m.metal);
for (let i = 0; i < n * 3; i++)
avg[i % 3] += M.alb[i] ** 2.2 / n;
const tint = avg.map((v, i) => 1 + (Math.max(.1, Math.min(10, want[i] / Math.max(v, .004))) - 1) * (m.ptgTint || 0)), ti = tint.map(t => t ** (1 / 2.2));
const st = M.nrm.length / n;
for (let i = 0; i < n; i++) {
const q = ((N - 1 - (i / N | 0)) * N + i % N) * 4;
for (let k = 0; k < 3; k++) {
a[q + k] = b8(M.alb[i * 3 + k] * ti[k]);
c[q + k] = M.nrm[i * st + k];
}
const r = (M.alb[i * 3] * ti[0]) ** 2.2, bl = (M.alb[i * 3 + 2] * ti[2]) ** 2.2, t = Math.max(0, Math.min(1, (r - bl * 2 - .03) / .12));
a[q + 3] = m.glow > 0 && m.emitMask ? b8(M.lit ? M.lit[i] : t * t * (3 - 2 * t)) : 255;
const h = Math.round(Math.max(0, Math.min(1, M.h[i])) * 65535);
b[q] = h >> 8;
b[q + 1] = h & 255;
b[q + 2] = b8(M.r[i]);
b[q + 3] = M.met ? b8(M.met[i]) : met;
c[q + 3] = b8(1 - Math.min(1, M.occ[i] * 2.2));
}
src = [texOf(gl, N, a), texOf(gl, N, b), texOf(gl, N, c)];
}
else {
src = [texOf(gl, N), texOf(gl, N), texOf(gl, N)];
set(gl, K.base, { uPat: J.pat.id, uPatP: [1, m.amount, m.variant, 0], uPatF: J.pat.f, uPatR: J.units, uU: J.units, uN: [N, N], uSeed: sd, uA: lin(m.trans > .5 && m.color === '#ffffff' ? m.absorb : m.color), uB: lin(m.color2 || m.color), uS: [m.rough, m.metal, r2, m2], uGl: mask });
gl.deleteFramebuffer(draw(gl, K, N, src));
}
finish(gl, K, J, src, o, out, !!M, sd);
out.from = M ? 'texture library' : m.pattern === 'none' ? 'plain' : 'pattern';
}
finally {
if (back)
back();
}
return out;
};
const queue = fn => {
const r = (G.last || Promise.resolve()).then(fn);
G.last = r.catch(() => { });
return r;
};
return { damages: DAMAGE.slice(1), plan, keep, texOf, draw, finishInto,
bake: (id, o = {}) => queue(() => render(own(), id, { ...o, gl: null })),
bakeInto: (gl, id, o = {}) => queue(() => render(gl, id, { ...o, gl })),
picture(B, k = 'color') {
const N = B.size, S = B.maps[k], c = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(N, N), D = new Uint8ClampedArray(S.length);
c.width = c.height = N;
for (let y = 0; y < N; y++)
D.set(S.subarray((N - 1 - y) * N * 4, (N - y) * N * 4), y * N * 4);
c.getContext('2d').putImageData(new ImageData(D, N, N), 0, 0);
return c;
},
free() {
if (G.wk)
G.wk.list.forEach(w => w.terminate());
if (G.gl) {
const x = G.gl.getExtension('WEBGL_lose_context');
if (x)
x.loseContext();
}
G.wk = G.gl = null;
} };
})();
const PE_MATKIT = (() => {
const VS = '#version 300 es\nvoid main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(p*2.-1.,0.,1.); }';
const FS = `#version 300 es
precision highp float; uniform sampler2D uA,uB; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
void main(){ ivec2 p=ivec2(gl_FragCoord.xy); vec3 a=texelFetch(uA,p,0).rgb,b=texelFetch(uB,p,0).rgb; vec2 n=a.xy*2.-1.; o0=vec4(b.r,b.r,a.b,b.b); o1=vec4(a.xy,sqrt(max(1.-dot(n,n),.02))*.5+.5,b.g); }`;
const progs = new WeakMap();
const prog = gl => {
if (progs.has(gl) && gl.isProgram(progs.get(gl).p))
return progs.get(gl);
const p = gl.createProgram();
for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
const o = gl.createShader(t);
gl.shaderSource(o, s);
gl.compileShader(o);
gl.attachShader(p, o);
gl.deleteShader(o);
}
gl.linkProgram(p);
if (!gl.getProgramParameter(p, gl.LINK_STATUS))
throw new Error('MatKit: ' + gl.getProgramInfoLog(p));
const X = { p, a: gl.getUniformLocation(p, 'uA'), b: gl.getUniformLocation(p, 'uB'), vao: gl.createVertexArray() };
progs.set(gl, X);
return X;
};
const openPack = async (base = 'pack/', get = u => fetch(u)) => {
const ask = async (u) => {
const r = await get(u);
if (r.ok === false)
throw new Error('MatKit: ' + u + ' ' + r.status);
return r;
};
base = base.replace(/\/?$/, '/');
const info = await (await ask(base + 'pack.json')).json(), M = info.materials;
const bmp = async (u) => createImageBitmap(await (await ask(u)).blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
const P = { info, ids: Object.keys(M), has: id => id in M,
async images(id) {
if (!M[id])
throw new Error('MatKit: the pack has no ' + id);
const [color, nr, hm] = await Promise.all(['c', 'n', 'h'].map(k => bmp(base + id + '.' + k + '.jpg')));
return { color, nr, hm };
},
async into(gl, id, o = {}) {
const S = await P.images(id), N = S.color.width, back = PE_MATBAKE.keep(gl), X = prog(gl);
try {
const up = bmp => {
const t = PE_MATBAKE.texOf(gl, N);
gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
return t;
};
const c = up(S.color), n = up(S.nr), h = up(S.hm), a = PE_MATBAKE.texOf(gl, N), b = PE_MATBAKE.texOf(gl, N);
gl.activeTexture(gl.TEXTURE1);
gl.bindTexture(gl.TEXTURE_2D, h);
gl.activeTexture(gl.TEXTURE0);
gl.bindTexture(gl.TEXTURE_2D, n);
gl.useProgram(X.p);
gl.uniform1i(X.a, 0);
gl.uniform1i(X.b, 1);
gl.deleteFramebuffer(PE_MATBAKE.draw(gl, X, N, [a, b]));
gl.deleteTexture(n);
gl.deleteTexture(h);
return { ...PE_MATBAKE.finishInto(gl, id, [c, a, b], N, o), from: 'pack' };
}
finally {
for (const k in S)
S[k].close();
back();
}
} };
return P;
};
const K = { version: 222, openPack };
for (const [k, f] of Object.entries({ lib: () => PE_MATLIB, facts: () => PE_MATINFO, baker: () => PE_MATBAKE, list: () => PE_MATLIB.list, insides: () => PE_MATINFO.insides, STYLES: () => PE_MATINFO.STYLES, PLACES: () => PE_MATINFO.PLACES, sets: () => PE_MATINFO.sets, damages: () => PE_MATBAKE.damages }))
Object.defineProperty(K, k, { enumerable: true, get: f });
for (const [k, f] of Object.entries({ get: id => PE_MATLIB.get(id), info: id => PE_MATINFO.get(id), find: q => PE_MATINFO.find(q), set: n => PE_MATINFO.set(n), setsFor: q => PE_MATINFO.setsFor(q), bake: (...a) => PE_MATBAKE.bake(...a), bakeInto: (...a) => PE_MATBAKE.bakeInto(...a), picture: (...a) => PE_MATBAKE.picture(...a), free: () => PE_MATBAKE.free() }))
K[k] = f;
return K;
})();
return PE_MATKIT;
})();
if(typeof globalThis!=="undefined") globalThis.MatKit=MatKit;
