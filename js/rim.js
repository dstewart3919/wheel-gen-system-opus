// Rim: dimensions, spoke design library, face, barrel, hub, hardware.
import { Buf, slab, polar, round, lathe, prism, tube, bar, sdBox, smax, smin, clamp, lerp, smooth, TAU } from './mesher.js';

const pol = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
/* Spoke designs. Two kinds:
   s(x,y,c,add)  spokes: call add(d) with d positive inside metal; everything is blended with a fillet
   h(x,y,c)      windows: return distance to the window edge, positive in the metal
   x runs radially along the spoke, y across it. c = {rh, rr, N, w, tp, half, L} in mm.
   def = slider defaults applied when the design is picked. */
export const STYLES = {
  five: { name: 'Five spoke', def: { N: 5, w: 30, tp: 75 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)) },
  twin: { name: 'Twin five', def: { N: 5, w: 14, tp: 90 }, s: (x, y, c, add) => { const o = c.w * 1.75; for (const s of [-1, 1]) add(bar(x, y, c.a, s * o * 0.8, c.b, s * o * 1.25, c.w, c.w * c.tp)); } },
  splitv: { name: 'Split V', def: { N: 5, w: 15, tp: 80 }, s: (x, y, c, add) => { for (const s of [-1, 1]) add(bar(x, y, c.a, s * c.w * 0.4, c.b, s * c.half(c.rr) * 0.45, c.w, c.w * c.tp)); } },
  yspoke: { name: 'Y spoke', def: { N: 7, w: 20, tp: 70 }, s: (x, y, c, add) => { const m = lerp(c.rh, c.rr, 0.42); add(bar(x, y, c.a, 0, m, 0, c.w * 1.15, c.w)); for (const s of [-1, 1]) add(bar(x, y, m, 0, c.b, s * c.half(c.rr) * 0.5, c.w * 0.85, c.w * c.tp)); } },
  multi: { name: 'Multi spoke', def: { N: 12, w: 24, tp: 80 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)) },
  mesh: { name: 'Cross mesh', reach: 3, def: { N: 14, w: 17, tp: 85, fil: 5 }, s: (x, y, c, add) => { const A = Math.PI / c.N * 1.5; for (const s of [-1, 1]) { const p = pol(c.a, -s * A * 0.75), q = pol(c.b, s * A); add(bar(x, y, p[0], p[1], q[0], q[1], c.w, c.w * c.tp)); } } },
  snow: { name: 'Snowflake', reach: 2, def: { N: 9, w: 17, tp: 85, fil: 8 }, s: (x, y, c, add) => { const m = lerp(c.rh, c.rr, 0.38), A = Math.PI / c.N; add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * 0.75)); for (const s of [-1, 1]) { const q = pol(c.b, s * A); add(bar(x, y, m, 0, q[0], q[1], c.w * 0.85, c.w * c.tp)); } } },
  star: { name: 'Star', def: { N: 5, w: 46, tp: 38, fil: 18, xs: 'ridge', cr: 9 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)) },
  petal: { name: 'Petal', def: { N: 5, w: 34, tp: 185, fil: 12, xs: 'crown', cr: 7 }, s: (x, y, c, add) => { const e = c.w * c.tp; add(bar(x, y, c.a, 0, c.rr - e * 0.55, 0, c.w, e)); } },
  tri: { name: 'Tri spoke', def: { N: 3, w: 27, tp: 70, fil: 26 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)) },
  blade: { name: 'Offset blade', def: { N: 5, w: 24, tp: 60, fil: 12 }, s: (x, y, c, add) => { const h = c.half(c.rr), m = lerp(c.rh, c.rr, 0.3); add(bar(x, y, c.a, -c.w * 0.3, c.b, h * 0.3, c.w, c.w * c.tp)); add(bar(x, y, m, 0, c.b, -h * 0.55, c.w * 0.5, c.w * 0.38)); } },
  duo: { name: 'Long and short', def: { N: 6, w: 20, tp: 80 }, s: (x, y, c, add) => { add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)); const A = Math.PI / c.N; for (const s of [-1, 1]) { const p = pol(c.a, s * A), q = pol(c.b, s * A * 0.72); add(bar(x, y, p[0], p[1], q[0], q[1], c.w * 0.45, c.w * 0.5)); } } },
  truss: { name: 'Truss', def: { N: 5, w: 11, tp: 90, fil: 7 }, s: (x, y, c, add) => { const o = c.w * 2.4; for (const s of [-1, 1]) add(bar(x, y, c.a, s * o * 0.7, c.b, s * o * 1.35, c.w, c.w * c.tp)); for (const t of [0.42, 0.74]) { const X = lerp(c.rh, c.rr, t); add(bar(x, y, X, -o, X, o, c.w * 0.75, c.w * 0.75)); } } },
  zig: { name: 'Lightning', def: { N: 8, w: 21, tp: 80, fil: 6 }, s: (x, y, c, add) => { const k = c.half(c.rh + c.L / 2) * 0.42, m = lerp(c.rh, c.rr, 0.4), n = lerp(c.rh, c.rr, 0.62); add(bar(x, y, c.a, -k * 0.5, m, k, c.w, c.w)); add(bar(x, y, m, k, n, -k, c.w, c.w)); add(bar(x, y, n, -k, c.b, k, c.w, c.w * c.tp)); } },
  turbine: { name: 'Turbine', def: { N: 20, w: 27, tp: 95, tw: 34, fil: 5, xs: 'ridge', cr: 5 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)) },
  swirl: { name: 'Swirl', def: { N: 7, w: 25, tp: 70, tw: 48, fil: 14, xs: 'crown', cr: 7 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)) },
  slot: { name: 'Slot mag', def: { N: 5, w: 34, tp: 100, fil: 18, xs: 'crown', cr: 4 }, h: (x, y, c) => { const r = Math.hypot(x, y), a = Math.abs(Math.atan2(y, x)), A = Math.PI / c.N; return smax(smax(c.rh + c.L * 0.16 - r, r - c.rr + c.L * 0.06, c.fil), r * Math.sin(Math.min(a - A, 1.5)) + c.w * 0.7, c.fil); } },
  dial: { name: 'Dial', def: { N: 16, w: 58, tp: 100, xs: 'flat' }, h: (x, y, c) => Math.hypot(x - lerp(c.rh, c.rr, 0.66), y) - Math.min(c.w, c.L * 0.3) },
  honey: { name: 'Honeycomb', def: { N: 13, w: 60, tp: 100, xs: 'flat', be: 1.6 }, h: (x, y, c) => {
    // rings of hexagons from the rim inwards, each one nested into the last
    let d = 1e3, r = c.rr - 5; const A = Math.PI / c.N, q = A * clamp(c.wf, 0.2, 0.86) * 1.08;
    for (let k = 0; k < 8; k++) { const R = q * r / (1 + q), m = r - R; if (R < 7 || m - R < c.rh + 2) break; for (const s of k % 2 ? [-1, 1] : [0]) { const p = pol(m, s * A), X = Math.abs((x - p[0]) * Math.cos(s * A) + (y - p[1]) * Math.sin(s * A)), Y = Math.abs(-(x - p[0]) * Math.sin(s * A) + (y - p[1]) * Math.cos(s * A)); d = Math.min(d, Math.max(X * 0.866 + Y * 0.5, Y) - R * 0.92); } r = m - R * 0.8; }
    return d; } },
  perf: { name: 'Drilled disc', def: { N: 20, w: 52, tp: 100, xs: 'flat' }, h: (x, y, c) => { let d = 1e3; const A = Math.PI / c.N; for (let k = 0; k < 3; k++) { const r = lerp(c.rh, c.rr, 0.24 + k * 0.29), R = Math.PI * r / c.N * c.wf; for (const s of k % 2 ? [-1, 1] : [0]) { const p = pol(r, s * A); d = Math.min(d, Math.hypot(x - p[0], y - p[1]) - Math.min(R, c.L * 0.12)); } } return d; } },
  sun: { name: 'Sunburst', def: { N: 24, w: 38, tp: 100, tw: 10, xs: 'flat' }, h: (x, y, c) => sdBox(x - lerp(c.rh, c.rr, 0.56), y, c.L * 0.36, c.w * 0.8, c.w * 0.79) },
  aero: { name: 'Aero disc', def: { N: 10, w: 40, tp: 100, tw: 12, xs: 'fan', cr: 5 }, h: (x, y, c) => sdBox(x - (c.rr - c.L * 0.14), y, c.L * 0.075, c.w * 1.25, c.L * 0.07) },
  moon: { name: 'Moon disc', def: { N: 8, w: 40, tp: 100, cv: -60, xs: 'flat' }, h: () => 1e3 },
  steel: { name: 'Steelie', def: { N: 12, w: 46, tp: 100, cv: 0, xs: 'stamp', cr: 14, fil: 6 }, h: (x, y, c) => sdBox(x - (c.rr - c.L * 0.15), y, c.L * 0.105, Math.min(c.w, 24), c.L * 0.1) },
  hauler: { name: 'Hauler', def: { N: 10, w: 48, tp: 100, cv: -45, xs: 'flat' }, h: (x, y, c) => sdBox(x - lerp(c.rh, c.rr, 0.52), y, c.L * 0.19, Math.min(c.w, c.L * 0.24), c.L * 0.18) },
  wire: { name: 'Wire', def: { N: 60, w: 30, tp: 100 }, wire: true },
  artil: { name: 'Artillery', def: { N: 12, w: 38, tp: 78, xs: 'crown', cr: 12, fil: 3, cv: 0 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w * 0.85, c.w * c.tp)) },
  // --- second batch ---
  tree: { name: 'Branching', def: { N: 5, w: 17, tp: 60, fil: 10 }, s: (x, y, c, add) => { const m = lerp(c.rh, c.rr, 0.28), n = lerp(c.rh, c.rr, 0.62), h = c.half(n), H = c.half(c.rr); add(bar(x, y, c.a, 0, m, 0, c.w * 1.2, c.w)); for (const s of [-1, 1]) { add(bar(x, y, m, 0, n, s * h * 0.45, c.w * 0.9, c.w * 0.75)); for (const q of [0.24, 0.74]) add(bar(x, y, n, s * h * 0.45, c.b, s * H * q, c.w * 0.7, c.w * c.tp * 0.9)); } } },
  triple: { name: 'Triple five', def: { N: 5, w: 9, tp: 85, fil: 7 }, s: (x, y, c, add) => { for (const s of [-1, 0, 1]) add(bar(x, y, c.a, s * c.w * 2.5, c.b, s * c.w * 4.1, c.w, c.w * c.tp)); } },
  tentwin: { name: 'Ten twin', def: { N: 10, w: 13, tp: 80, fil: 6 }, s: (x, y, c, add) => { for (const s of [-1, 1]) add(bar(x, y, c.a, s * c.w * 1.5, c.b, s * c.w * 2.9, c.w, c.w * c.tp)); } },
  xspoke: { name: 'X spoke', def: { N: 5, w: 13, tp: 90, fil: 9 }, s: (x, y, c, add) => { const o = c.half(c.rh) * 0.55, q = c.half(c.rr) * 0.5; for (const s of [-1, 1]) add(bar(x, y, c.a, -s * o, c.b, s * q, c.w, c.w * c.tp)); } },
  diamond: { name: 'Diamond', def: { N: 8, w: 15, tp: 80, fil: 7 }, s: (x, y, c, add) => { const m = lerp(c.rh, c.rr, 0.55), o = c.half(m) * 0.62; for (const s of [-1, 1]) { add(bar(x, y, c.a, 0, m, s * o, c.w, c.w * 0.85)); add(bar(x, y, m, s * o, c.b, 0, c.w * 0.85, c.w * c.tp)); } } },
  wish: { name: 'Wishbone', def: { N: 6, w: 15, tp: 125, fil: 12 }, s: (x, y, c, add) => { const m = lerp(c.rh, c.rr, 0.68), o = c.half(c.rh) * 0.68; for (const s of [-1, 1]) add(bar(x, y, c.a, s * o, m, 0, c.w * 0.85, c.w)); add(bar(x, y, m, 0, c.b, 0, c.w, c.w * c.tp)); } },
  fork: { name: 'Tuning fork', def: { N: 7, w: 15, tp: 85, fil: 9 }, s: (x, y, c, add) => { const m = lerp(c.rh, c.rr, 0.36), o = c.half(m) * 0.52; add(bar(x, y, c.a, 0, m, 0, c.w * 1.3, c.w * 1.1)); add(bar(x, y, m, -o, m, o, c.w, c.w)); for (const s of [-1, 1]) add(bar(x, y, m, s * o, c.b, s * o * 1.12, c.w, c.w * c.tp)); } },
  anchor: { name: 'Anchor', def: { N: 6, w: 20, tp: 80, fil: 14 }, s: (x, y, c, add) => { const r = Math.hypot(x, y), a = Math.abs(Math.atan2(y, x)), Rk = lerp(c.rh, c.rr, 0.76); add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)); add(Math.min(c.w * 0.62 - Math.abs(r - Rk), (Math.PI / c.N * 0.72 - a) * r)); } },
  arrow: { name: 'Arrowhead', def: { N: 7, w: 12, tp: 90, fil: 5 }, s: (x, y, c, add) => { add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)); for (const t of [0.3, 0.58, 0.86]) { const X = lerp(c.rh, c.rr, t), o = c.half(X) * 0.78; for (const s of [-1, 1]) add(bar(x, y, X + c.L * 0.1, 0, X - c.L * 0.1, s * o, c.w * 0.95, c.w * 0.55)); } } },
  claw: { name: 'Claw', def: { N: 9, w: 21, tp: 40, fil: 8, xs: 'ridge', cr: 5 }, s: (x, y, c, add) => { const h = c.half(c.rr), m = lerp(c.rh, c.rr, 0.5); add(bar(x, y, c.a, -h * 0.1, m, h * 0.24, c.w * 1.05, c.w * 0.9)); add(bar(x, y, m, h * 0.24, c.b, -h * 0.42, c.w * 0.9, c.w * c.tp)); add(bar(x, y, m, h * 0.24, c.b, h * 0.45, c.w * 0.5, c.w * 0.4)); } },
  crescent: { name: 'Crescent', reach: 2, def: { N: 14, w: 18, tp: 90, fil: 6, xs: 'crown', cr: 5 }, s: (x, y, c, add) => { const m = (c.rh + c.rr) / 2, h = c.L / 2 + 8, Rk = h * 1.12, cy = Math.sqrt(Rk * Rk - h * h); add(Math.min(c.w - Math.abs(Math.hypot(x - m, y - cy) - Rk), cy - y + c.w)); } },
  fan: { name: 'Fan blade', def: { N: 9, w: 62, tp: 74, tw: 30, fil: 5, xs: 'ridge', cr: 13 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w * 0.62, c.w * c.tp)) },
  ninja: { name: 'Throwing star', def: { N: 6, w: 58, tp: 16, tw: -52, fil: 9, xs: 'ridge', cr: 12 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w * 0.8, Math.max(c.w * c.tp, 4))) },
  ripple: { name: 'Ripple', def: { N: 11, w: 20, tp: 85, fil: 6 }, s: (x, y, c, add) => { const t = (x - c.rh) / c.L, q = c.half(c.rh + c.L / 2) * 0.34, y0 = q * Math.sin(t * Math.PI * 3), sl = q * Math.cos(t * Math.PI * 3) * Math.PI * 3 / c.L; add(Math.min((lerp(c.w, c.w * c.tp, clamp(t)) - Math.abs(y - y0)) / Math.sqrt(1 + sl * sl), x - c.a, c.b - x)); } },
  pixel: { name: 'Pixel', def: { N: 8, w: 22, tp: 100, fil: 2, be: 1.2 }, s: (x, y, c, add) => { const n = 6, h = c.L / n; for (let k = -1; k <= n; k++) add(-sdBox(x - (c.rh + h * (k + 0.5)), y - (k % 2 ? 1 : -1) * c.w * 0.62, h * 0.58, c.w, 0)); } },
  cross: { name: 'Four spoke', def: { N: 4, w: 30, tp: 62, fil: 26, xs: 'crown', cr: 7 }, s: (x, y, c, add) => add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)) },
  web: { name: 'Spider web', once: true, def: { N: 12, w: 9, tp: 90, fil: 4, be: 1.6 }, s: (x, y, c, add) => { const r = Math.hypot(x, y), a = Math.atan2(y, x); add(bar(x, y, c.a, 0, c.b, 0, c.w, c.w * c.tp)); for (const t of [0.26, 0.5, 0.75]) { const Rk = lerp(c.rh, c.rr, t); add(c.w * 0.85 - Math.abs(r - Rk * (1 - 0.05 * (1 - Math.cos(a * c.N))))); } } },
  orbit: { name: 'Orbit', def: { N: 9, w: 13, tp: 90, fil: 8 }, s: (x, y, c, add) => { const r = Math.hypot(x, y), A = Math.PI / c.N, r1 = lerp(c.rh, c.rr, 0.34), r2 = lerp(c.rh, c.rr, 0.68); add(c.w * 0.8 - Math.abs(r - r1)); add(c.w * 0.8 - Math.abs(r - r2)); add(bar(x, y, c.a, 0, r1, 0, c.w, c.w)); add(bar(x, y, r2, 0, c.b, 0, c.w, c.w * c.tp)); for (const s of [-1, 1]) { const p = pol(r1, s * A), q = pol(r2, s * A); add(bar(x, y, p[0], p[1], q[0], q[1], c.w, c.w)); } } },
  flower: { name: 'Interlace', reach: 3, def: { N: 10, w: 11, tp: 100, fil: 5, be: 1.6 }, s: (x, y, c, add) => add(c.w - Math.abs(Math.hypot(x - (c.rh + c.rr) / 2, y) - c.L / 2 - 3)) },
  basket: { name: 'Curved mesh', once: true, def: { N: 14, w: 14, tp: 100, fil: 5, be: 1.8 }, s: (x, y, c, add) => { const r = Math.hypot(x, y), a = Math.atan2(y, x), t = (r - c.rh) / c.L, A = TAU / c.N, K = A * 2.2; for (const s of [-1, 1]) { const f = s * K * Math.pow(clamp(t, 0, 1.2), 1.5), sl = clamp(t) > 0 ? r * K * 1.5 * Math.sqrt(clamp(t, 0, 1.2)) / c.L : 0, d = a - f; add((c.w - Math.abs(r * (d - Math.round(d / A) * A)) / Math.sqrt(1 + sl * sl)) * 1); } } },
  bionic: { name: 'Bionic', once: true, def: { N: 5, w: 5, tp: 100, fil: 9, be: 2 },
    init: c => { let s = 11; const q = () => (s = (s * 16807) % 2147483647) / 2147483647, A = TAU / c.N; c.pts = []; for (let k = 0; k < 4; k++) { const r = lerp(c.rh, c.rr, 0.1 + k * 0.29), n = Math.max(1, Math.round(A * r / (c.L * 0.36))); for (let j = 0; j < n; j++) c.pts.push([r + (q() - 0.5) * c.L * 0.16, ((j + 0.5 + (q() - 0.5) * 0.55) / n - 0.5) * A]); } c.pts = [-1, 0, 1].flatMap(w => c.pts.map(p => pol(p[0], p[1] + w * A))); },
    s: (x, y, c, add) => { let a = 1e9, b = 1e9, pa, pb; for (const p of c.pts) { const d = (x - p[0]) ** 2 + (y - p[1]) ** 2; if (d < a) { b = a; pb = pa; a = d; pa = p; } else if (d < b) { b = d; pb = p; } } add(c.w * 0.9 - (b - a) / (2 * Math.hypot(pa[0] - pb[0], pa[1] - pb[1]))); } },
  bubble: { name: 'Bubbles', once: true, def: { N: 5, w: 60, tp: 100, be: 2 },
    init: c => { let s = 5; const q = () => (s = (s * 16807) % 2147483647) / 2147483647, A = TAU / c.N, gap = lerp(16, 5, clamp(c.wf)); c.pts = []; for (const R of [0.27, 0.27, 0.2, 0.2, 0.15, 0.15, 0.11, 0.11, 0.08, 0.08, 0.08, 0.06, 0.06, 0.06].map(v => v * c.L)) for (let k = 0; k < 60; k++) { const r = lerp(c.rh + R + 5, c.rr - R - 3, q()), t = (q() - 0.5) * A, p = pol(r, t); if (c.pts.every(o => Math.hypot(p[0] - o[0], p[1] - o[1]) > R + o[2] + gap)) { for (const w of [-1, 0, 1]) c.pts.push([...pol(r, t + w * A), R]); break; } } },
    h: (x, y, c) => { let d = 1e3; for (const p of c.pts) d = Math.min(d, Math.hypot(x - p[0], y - p[1]) - p[2]); return d; } },
  kidney: { name: 'Kidney', def: { N: 5, w: 74, tp: 100, xs: 'flat', be: 3 }, h: (x, y, c) => { const r = Math.hypot(x, y), a = Math.abs(Math.atan2(y, x)); return smax(Math.abs(r - lerp(c.rh, c.rr, 0.56)) - c.L * 0.27, (a - Math.PI / c.N * clamp(c.wf, 0.2, 0.92)) * r, c.L * 0.3); } },
  tear: { name: 'Teardrop', def: { N: 12, w: 52, tp: 100, tw: 14, xs: 'flat' }, h: (x, y, c) => -bar(x, y, lerp(c.rh, c.rr, 0.16), 0, c.rr - Math.min(c.w, c.L * 0.22) - 7, 0, 2, Math.min(c.w, c.L * 0.22)) },
  leaf: { name: 'Leaf', def: { N: 13, w: 66, tp: 100, tw: 22, xs: 'flat', be: 1.8 }, h: (x, y, c) => { const h = c.L * 0.45, w = c.w * 0.72, Rk = (h * h + w * w) / (2 * w), o = Rk - w, m = lerp(c.rh, c.rr, 0.53); return Math.max(Math.hypot(x - m, y + o), Math.hypot(x - m, y - o)) - Rk; } },
  saw: { name: 'Saw blade', def: { N: 16, w: 40, tp: 100, tw: -46, xs: 'fan', cr: 6 }, h: (x, y, c) => sdBox(x - lerp(c.rh, c.rr, 0.62), y, c.L * 0.3, c.w * 0.55, c.w * 0.54) },
  window8: { name: 'Eight window', def: { N: 8, w: 22, tp: 100, fil: 13, xs: 'stamp', cr: 6, cv: 0 }, h: (x, y, c) => { const r = Math.hypot(x, y), a = Math.abs(Math.atan2(y, x)), A = Math.PI / c.N; return smax(smax(c.rh + c.L * 0.34 - r, r - c.rr + 5, c.fil), r * Math.sin(Math.min(a - A, 1.5)) + c.w * 0.75, c.fil); } },
  wagon: { name: 'Wagon', def: { N: 14, w: 24, tp: 82, fil: 3, xs: 'crown', cr: 11, cv: 0 }, s: (x, y, c, add) => { const t = clamp((x - c.rh) / c.L), q = c.w * (0.72 + 0.5 * Math.exp(-(((t - 0.36) / 0.2) ** 2))) * lerp(1, c.tp, t); add(Math.min(q - Math.abs(y), x - c.a, c.b - x)); } },
};
// how the library is grouped in the panel
export const FAMILY = {
  'Spokes': ['five', 'twin', 'splitv', 'yspoke', 'multi', 'star', 'tri', 'cross', 'duo', 'triple', 'tentwin', 'xspoke', 'wish', 'fork', 'anchor', 'tree', 'blade'],
  'Mesh': ['mesh', 'snow', 'basket', 'diamond', 'truss', 'arrow', 'web', 'orbit', 'flower', 'honey', 'bionic'],
  'Directional': ['turbine', 'swirl', 'fan', 'claw', 'crescent', 'ninja', 'zig', 'ripple', 'saw', 'sun', 'leaf', 'tear'],
  'Disc': ['aero', 'moon', 'dial', 'perf', 'bubble', 'kidney', 'steel', 'window8', 'hauler', 'slot', 'pixel'],
  'Classic': ['petal', 'wire', 'artil', 'wagon', 'slot', 'steel', 'five', 'mesh'],
};
export const STYLE_DEF = { tw: 0, fil: 10, xs: 'flat', cr: 4, cv: 35, pk: 0, be: 2.5 };
const CELL = { high: 2.3, medium: 3.4, low: 7 }, PCELL = { high: 1.8, medium: 2.5, low: 5 };

export function dims(P) {
  const seat = P.dia * 12.7, W = P.width * 25.4, fl = 17.5, zl = W / 2 + 11, deep = P.lip > 34;
  const zd = (deep ? -1 : 1) * Math.max(W / 2 - 58, 0), dc = P.dia > 14 ? 18 : 14;
  const cl = P.lugs === 1, truck = P.lugs === 10, lugR = P.pcd / 2, lugH = truck ? 18 : 14.5;
  const bore = cl ? 38 : clamp(lugR - lugH - 9, 16, 84);
  const rh = cl ? 60 : lugR + lugH + 6;
  const hubT = P.hubT, zH = P.et + hubT, zR = zl - 3 - P.lip;
  // inner barrel surface, back to front, as [z, r]
  const inner = [[-zl, seat + fl - 5], [-W / 2 + 4, seat - 6], [-W / 2 + 22, seat - 6]];
  const mid = seat - 15, dr = [[zd - 22, mid], [zd - 14, seat - dc - 5], [zd + 14, seat - dc - 5], [zd + 22, mid]];
  if (W > 130) inner.push(...dr);
  inner.push([W / 2 - 22, seat - 6], [W / 2 - 6, seat - 6], [zl, seat + fl - 5]);
  const rIn = z => { if (z <= inner[0][0]) return inner[0][1]; for (let k = 1; k < inner.length; k++) if (z <= inner[k][0]) return lerp(inner[k - 1][1], inner[k][1], (z - inner[k - 1][0]) / Math.max(inner[k][0] - inner[k - 1][0], 0.01)); return inner[inner.length - 1][1]; };
  const r1 = rIn(zR) + 2.5, rr = r1 - P.ring, minIn = Math.min(...inner.map(p => p[1]));
  const sec = P.sec, H = sec * P.asp / 100, R = seat + H;
  return { seat, W, fl, zl, zd, dc, cl, truck, lugR, lugH, bore, rh: Math.min(rh, rr - 25), zH, zR, inner, rIn, r1, rr, minIn, H, R, et: P.et, deep, mid };
}

// builds the 2D field and height functions for the current parameters
export function design(P, D) {
  const S = STYLES[P.style], { rh, rr } = D, L = rr - rh, N = Math.max(3, Math.round(P.N)), half = r => Math.PI * r / N;
  const w = P.w / 100 * half((rh + rr) / 2), K = Math.max(P.fil / 3.2, 0.55), tw = P.tw * Math.PI / 180;
  const c = { rh, rr, N, w, wf: P.w / 100, tp: P.tp / 100, half, L, a: rh - 12, b: rr + 12, fil: P.fil };
  const A = TAU / N, reach = S.reach || 1, ang = Array.from({ length: reach * 2 + 1 }, (_, k) => [Math.cos((k - reach) * A), Math.sin((k - reach) * A)]);
  const swirl = P.style === 'swirl', turns = S.once ? [[1, 0]] : ang; S.init?.(c);
  const skew = tw ? r => { const t = clamp((r - rh) / L); return tw * (swirl ? Math.sin(t * Math.PI) * 0.6 + t * 0.4 : t); } : null;
  const sdf = (x, y) => {
    const r = Math.hypot(x, y); let th = Math.atan2(y, x), q = 1;
    if (tw) { const t = clamp((r - rh) / L); th -= tw * (swirl ? Math.sin(t * Math.PI) * 0.6 + t * 0.4 : t); if (t > 0 && t < 1) { const sl = r * tw / L * (swirl ? Math.cos(t * Math.PI) * Math.PI * 0.6 + 0.4 : 1); q = 1 / Math.sqrt(1 + sl * sl); } }
    th -= Math.round(th / A) * A; const X = r * Math.cos(th), Y = r * Math.sin(th);
    if (S.h) { let d = 1e3; for (const [C, Z] of turns) d = Math.min(d, S.h(X * C + Y * Z, -X * Z + Y * C, c)); return d * q; }
    let sum = Math.exp((rh - r) / K) + Math.exp((r - rr) / K); const add = d => { sum += Math.exp(d * q / K); };
    for (const [C, Z] of turns) S.s(X * C + Y * Z, -X * Z + Y * C, c, add);
    return K * Math.log(sum);
  };
  const cv = P.cv / 100, ease = t => cv >= 0 ? Math.pow(t, 1 + 2 * cv) : 1 - Math.pow(1 - t, 1 - 2 * cv);
  const z0 = r => { const t = clamp((r - rh) / L); return lerp(D.zH, D.zR, ease(t)) + (P.xs === 'stamp' ? P.cr * Math.sin(t * Math.PI) ** 2 * (1 + 0.5 * t) : 0); };
  const cw = P.xs === 'ridge' ? Math.max(w * 1.05, 6) : clamp(w * 0.9, 4, 16);
  // milled pocket: positive inside the pocket outline
  const wall = Math.max(P.wall, Math.min(P.be, 1) * 1.35 + PCELL[P.lod] * 1.45), pocket = P.pk > 0 ? (x, y) => { const r = Math.hypot(x, y); return smin(sdf(x, y) - wall, Math.min(r - rh - 6, rr - 3 - r), 7); } : null;
  const top = (x, y) => {
    const r = Math.hypot(x, y); let z = z0(r);
    const cr = P.xs !== 'flat' && P.xs !== 'stamp' && P.cr > 0;
    if (cr) {
      const e = 1.3, d = P.xs === 'ridge' ? (sdf(x + e, y) + sdf(x - e, y) + sdf(x, y + e) + sdf(x, y - e)) / 4 : sdf(x, y), m = smooth(rh, rh + 14, r) * smooth(rr + 4, rr - 8, r);
      if (P.xs === 'crown') z -= P.cr * (1 - clamp(d / cw)) ** 2 * m;
      else if (P.xs === 'ridge') z -= P.cr * (1 - clamp(d / cw)) * m;
      else if (P.xs === 'groove') z -= P.cr * smooth(cw * 0.55, cw * 0.95, d) * m;
      else if (P.xs === 'fan') { const a = Math.atan2(y, x) - tw * clamp((r - rh) / L); z -= P.cr * (0.5 + 0.5 * Math.cos(a * N)) ** 4 * m; }
    }
    return z;
  };
  return { sdf, top, z0, pocket, N, w, S, skew };
}

const SEG = { high: 180, medium: 110, low: 48 };

export function buildRim(P, D, brakeZ) {
  const out = {}, cell = CELL[P.lod], seg = SEG[P.lod], K = P.lod === 'high' ? 3 : P.lod === 'medium' ? 2 : 1;
  const G = design(P, D), { rh, rr, r1, zH, zR, seat, W, fl, zl, et, bore } = D;
  const thick = r => lerp(30, 17, clamp((r - rh) / (rr - rh)));
  // spokes are relieved on the back so the caliper always gets as much room as the casting allows
  const bot = (x, y) => {
    const r = Math.hypot(x, y); let z = G.z0(r) - (P.style === 'steel' || P.style === 'moon' ? 6 : thick(r));
    if (brakeZ) { const m = smooth(brakeZ.r0 - 14, brakeZ.r0 - 4, r) * smooth(brakeZ.r1 + 14, brakeZ.r1 + 4, r); z = Math.max(z, lerp(-1e3, Math.min(brakeZ.z + 4, G.z0(r) - 9), m)); }
    return z;
  };

  // --- face ---
  if (!G.S.wire) {
    const face = new Buf();
    const pk = G.pocket, be = pk ? Math.min(P.be, 1) : P.be, dp = Math.max(P.pk, be + 1), o = { ...polar(rh, r1, 0, TAU / G.N, pk ? PCELL[P.lod] : cell, rh + (r1 - rh) * 0.62, G.skew), sdf: G.sdf, top: G.top, bot, b: be, K, draft: 2.5, b2: 1.5 };
    if (!pk) slab(face, o);
    else {
      // ledge with the pocket cut out of it, pocket floor, then the back of the casting
      const wallS = (x, y) => -3 * pk(x, y);
      slab(face, { ...o, sdf: (x, y) => Math.min(G.sdf(x, y), wallS(x, y)), bot: (x, y) => (wallS(x, y) < G.sdf(x, y) ? G.top(x, y) - dp - 0.4 : bot(x, y) + 1.5), draft: (x, y) => (wallS(x, y) < G.sdf(x, y) ? 0 : 2.5), back: false });
      slab(face, { ...o, sdf: (x, y) => pk(x, y) + 1, top: (x, y) => G.top(x, y) - dp, b: 0.02, K: 1, edge: false, back: false, mask: () => 0 });
      slab(face, { ...o, face: false });
    }
    out.face = face.repeat(G.N);
  }

  // --- second layer: thin spokes set back between the main ones ---
  if (P.under !== 'none' && !G.S.wire) {
    const un = new Buf(), n = G.N * (P.under === 'fine' ? 2 : 1), A = TAU / n, w = clamp(Math.PI * rh / n * 0.3, 3, 8), Kf = 1.6, off = P.under === 'cross' ? 0.9 : 0;
    const us = (x, y) => { const r = Math.hypot(x, y), t = clamp((r - rh) / (rr - rh)), a0 = Math.atan2(y, x) - A / 2 - P.tw * Math.PI / 180 * t; let sum = Math.exp((rh - r) / Kf) + Math.exp((r - rr) / Kf); for (const s of off ? [-1, 1] : [0]) { const a = a0 - s * off * A * t, d = a - Math.round(a / A) * A; sum += Math.exp((w - Math.abs(r * d) / Math.hypot(1, s * off * A * r / (rr - rh))) / Kf); } return Kf * Math.log(sum); };
    const ut = (x, y) => { const r = Math.hypot(x, y); return G.z0(r) - P.underD * smooth(rh, rh + 16, r) * smooth(r1, rr - 16, r) - 0.4; };
    slab(un, { ...polar(rh, r1, 0, A, cell, rh + (r1 - rh) * 0.62), sdf: us, top: ut, bot: (x, y) => ut(x, y) - 8, b: 1.4, K: Math.min(K, 2), b2: 1, mask: () => 1 });
    out.under = un.repeat(n);
  }

  // --- hub pad with lug holes ---
  const hub = new Buf(), n = D.cl ? 12 : P.lugs, dk = P.lod === 'low' ? 5 : 2.4;
  const hs = (x, y) => D.cl ? 50 : Math.hypot(x - D.lugR, y) - D.lugH;
  if (!G.S.wire) {
    const hb = new Buf();
    slab(hb, { ...polar(bore, rh, -Math.PI / n, Math.PI / n, dk), sdf: hs, top: () => zH, bot: () => et, b: 1.6, K, b2: 1 });
    hb.repeat(n); hub.add(hb);
    lathe(hub, [[rh, et], [rh, zH - 12]], seg, { mask: 0 });
    lathe(hub, [[bore, zH], [bore, et]], 48, { mask: 0 });
  } else {
    // splined wire hub: barrel, two flanges, laced spokes with nipples
    const zb = Math.max(et + 4, (brakeZ ? brakeZ.z : et) + 6 - 10), zt = zH + 14;
    lathe(hub, round([[34, et], [58, et, 2], [58, et + 7, 2], [36, et + 10, 4], [32, zt - 14, 6], [50, zt - 9, 2], [50, zt - 3, 2], [30, zt, 3], [26, zt]]), 64);
    const ns = Math.round(G.N / 4) * 4, wire = new Buf(), rad = 1.2 + P.w / 28, sd = P.lod === 'low' ? 4 : 7;
    for (let k = 0; k < ns; k++) {
      const outb = k % 2, dir = (k >> 1) % 2 ? 1 : -1, a = TAU * k / ns, a0 = a + dir * 0.95;
      const zr = lerp(Math.max(zb + 24, zR - 34), zR - 6, outb), rr2 = D.rIn(zr) - 1, r0 = outb ? 47 : 55, z0 = outb ? zt - 6 : et + 4;
      const p = [...pol(r0, a0), z0], q = [...pol(rr2, a), zr], m = p.map((v, i) => lerp(v, q[i], 0.93));
      tube(wire, [p, m], rad, sd); tube(wire, [m, q], [rad * 1.9, rad * 1.7], sd);
    }
    out.wire = wire;
  }
  out.hub = hub;

  // --- barrel ---
  const { zd, dc, mid } = D, wd = W > 130;
  const o = [[seat + fl, -zl, 4], [seat + fl, -W / 2, 3], [seat, -W / 2, 6], [seat - 0.6, -W / 2 + 22, 5]];
  if (wd) { const dl = [[mid + 5, zd - 22, 6], [seat - dc, zd - 13, 7], [seat - dc, zd + 13, 7], [mid + 5, zd + 22, 6]]; if (!D.deep) o.push([mid + 5, -W / 2 + 34, 6]); o.push(...dl); if (D.deep) o.push([mid + 5, W / 2 - 34, 6]); }
  o.push([seat - 0.6, W / 2 - 22, 5], [seat, W / 2, 6], [seat + fl, W / 2, 3], [seat + fl, zl, 4], [seat + fl - 5, zl, 4]);
  for (let k = D.inner.length - 2; k > 0; k--) o.push([D.inner[k][1], D.inner[k][0], k === 1 || k === D.inner.length - 2 ? 12 : 7]);
  o.push([seat + fl - 5, -zl, 4]);
  const barrel = new Buf();
  // subdivide the lip so the finish break is crisp
  const bp = round(o, true, P.lod === 'low' ? 2 : 5);
  lathe(barrel, bp, seg, { mask: (r, z) => (z > zR - 4 && r > seat - 8 ? 1 : 0) });
  out.barrel = barrel;

  if (P.pin) {
    const a = [seat - 6, W / 2 - 6], b = [seat + fl - 5, zl], l = Math.hypot(b[0] - a[0], b[1] - a[1]), nr = -(b[1] - a[1]) / l * 0.45, nz = (b[0] - a[0]) / l * 0.45, at = t => [lerp(a[0], b[0], t) + nr, lerp(a[1], b[1], t) + nz];
    out.pin = lathe(new Buf(), [at(0.74), at(0.5)], seg);
  }

  // --- hardware ---
  const bolts = new Buf(), nb = Math.round(P.bolts / 2) * 2;
  if (nb > 0 && !P.bead) {
    const rb = (rr + r1) / 2 + 1; for (let k = 0; k < nb; k++) { const a = TAU * (k + 0.5) / nb, p = pol(rb, a); prism(bolts, { x: p[0], y: p[1], z0: zR - 3, z1: zR + 1.4, r: 5, sides: 14, ch: 0.5 }); prism(bolts, { x: p[0], y: p[1], z0: zR + 1.2, z1: zR + 5.5, r: 3.4, sides: 6, ch: 0.7, rot: a }); }
  }
  if (P.bead) {
    const ring = new Buf(), m = Math.max(nb, 16) || 24;
    lathe(ring, round([[seat + fl + 7, zl - 1, 3], [seat + fl + 7, zl + 9, 3], [seat - 7, zl + 9, 3], [seat - 7, zl - 1, 1]], true), seg);
    for (let k = 0; k < m; k++) { const p = pol(seat + 5.5, TAU * k / m); prism(bolts, { x: p[0], y: p[1], z0: zl + 8, z1: zl + 10, r: 8, sides: 16, ch: 0.5 }); prism(bolts, { x: p[0], y: p[1], z0: zl + 10, z1: zl + 16, r: 6, sides: 6, ch: 1, rot: TAU * k / m }); }
    out.ring = ring;
  }
  if (bolts.count) out.bolts = bolts;
  // valve
  const vl = new Buf(), va = Math.PI / G.N * (1 + 2 * Math.round(G.N * 0.6)) + (P.tw * Math.PI / 180) * 0.8, vz = P.lip > 26 ? zR + 12 : zR - 26, vr = D.rIn(vz) - 1, vp = pol(vr, va), vq = pol(vr - 26, va);
  tube(vl, [[...vp, vz], [...pol(vr - 7, va), vz + 3]], [6.5, 4.5], 10); tube(vl, [[...pol(vr - 6, va), vz + 3], [...vq, vz + 18]], 3.2, 10); tube(vl, [[...vq, vz + 18], [...pol(vr - 27, va), vz + 18.8]], [3.2, 0.1], 10);
  if (!G.S.h || P.lip > 26) out.valve = vl;

  // --- nuts and centre ---
  const nuts = new Buf(), cap = new Buf();
  if (D.cl || P.cap === 'spinner') {
    const z = G.S.wire ? zH + 12 : zH - 4, e = D.cl ? 1 : 0.8;
    lathe(cap, round([[44 * e, z, 0], [44 * e, z + 10, 3], [37 * e, z + 12, 3], [35 * e, z + 24, 3], [22 * e, z + 28, 6], [0.01, z + 28]]), 48);
    if (P.cap === 'spinner') for (let k = 0; k < 3; k++) { const a = TAU * k / 3 + 0.3; tube(cap, [[...pol(20, a), z + 18], [...pol(46, a), z + 21], [...pol(70, a), z + 29], [...pol(78, a), z + 32]], [11, 9.5, 7, 0.5], 12); }
    else prism(cap, { z0: z + 11, z1: z + 27, r: 40 * e, sides: 6, ch: 2 });
    out.capTop = z + 28.2; out.capR = 21 * e;
  } else if (P.cap !== 'open') {
    const h = P.cap === 'dome' ? 22 : 3, z = G.S.wire ? zH + 12 : zH - 1;
    lathe(cap, round([[bore + 3, z, 0], [bore + 3, z + 3, 2], [bore * 0.82, z + h, h * 0.8], [0.01, z + h]]), 48);
    out.capTop = z + h + 0.15; out.capR = bore * 0.72;
  }
  if (!D.cl && !G.S.wire) for (let k = 0; k < P.lugs; k++) {
    const p = pol(D.lugR, TAU * k / P.lugs), h = D.truck ? 16 : 10.6, zs = et + 9, ze = Math.min(zs + 30, zH + 10);
    prism(nuts, { x: p[0], y: p[1], z0: zs, z1: zs + 4, r: h + 1.5, sides: 18, ch: 1 });
    prism(nuts, { x: p[0], y: p[1], z0: zs + 3, z1: ze, r: h, sides: 6, ch: 1.6, rot: k });
    prism(nuts, { x: p[0], y: p[1], z0: ze - 1, z1: ze + 3.5, r: h * 0.8, sides: 16, ch: 3 });
  }
  if (nuts.count) out.nuts = nuts;
  if (cap.count) out.cap = cap;
  return out;
}
