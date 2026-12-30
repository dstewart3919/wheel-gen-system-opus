// Brakes: rotors, hats, vanes, calipers, pads, hub carrier. Rotor centre plane is z = 0 here;
// app.js shifts the group so the hat face meets the wheel's mounting pad.
import * as THREE from 'three';
import { Buf, slab, polar, rect, round, lathe, prism, tube, Profile, sdBox, smin, clamp, lerp, smooth, TAU } from './mesher.js';

const pol = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
export const SURF = { plain: 'Plain', drilled: 'Drilled', slotted: 'Slotted', both: 'Drilled + slotted', hook: 'J-hook', dimple: 'Arc slots', drum: 'Drum brake' };
export const CAL = {
  slide1: { name: 'Single slider', pots: [0], rad: 27, La: 76, slide: true },
  slide2: { name: 'Twin slider', pots: [-29, 29], rad: 22, La: 88, slide: true },
  four: { name: '4 piston', pots: [-34, 34], rad: 21, La: 80 },
  six: { name: '6 piston', pots: [-60, -4, 50], rad: 20, rads: [16, 18.5, 21], La: 101 },
  eight: { name: '8 piston', pots: [-69, -24, 24, 69], rad: 18, La: 112 },
  ten: { name: '10 piston', pots: [-88, -47, -4, 41, 88], rad: 17, rads: [14, 16, 17.5, 18.5, 19.5], La: 128 },
};
export const VANE = { straight: 'Straight', curved: 'Curved', pillar: 'Pillar', solid: 'Solid disc' };

export function brakeDims(P, D) {
  const over = 21, max = Math.floor((D.minIn - over - 3) * 2 / 2) * 2, dia = P.fit ? Math.min(P.rotor, max) : P.rotor;
  const Rr = dia / 2, C = CAL[P.cal], drum = P.surf === 'drum', T = P.vane === 'solid' ? Math.min(P.thick, 14) : P.thick;
  const rhat = clamp(D.cl ? 62 : D.lugR + 17, 40, Rr - 30), ring = clamp(P.ringH, 28, Rr - rhat - 6), ri = Rr - ring, hatH = P.hat;
  const k = clamp(Rr / 185, 0.62, 1.15), La = Math.min(C.La * k, Rr * 0.8), face = T / 2 + 40 * clamp(k, 0.8, 1), rin = Math.max(ri - 6, 42), rtop = Rr + over - 1;
  const cz = D.et - hatH; // rotor centre plane in wheel space
  const calZ = drum ? D.et : cz + face + 5;
  // clearance between caliper face and the spoke backs is measured in app.js
  return { Rr, dia, max, T, rhat, ri, ring, hatH, k, La, face, rin, rtop, cz, C, drum, zone: drum ? null : { r0: rin, r1: rtop, z: calZ }, clearR: D.minIn - rtop, fits: dia <= max };
}

const CELL = { high: 1.9, medium: 2.7, low: 6 }, SEG = { high: 160, medium: 110, low: 48 };

export function buildRotor(P, D, X) {
  const out = {}, seg = SEG[P.lod], cell = CELL[P.lod], { Rr, ri, rhat, T, hatH } = X, disc = new Buf(), core = new Buf(), hat = new Buf(), bob = new Buf();
  if (X.drum) {
    const f = Rr + 4, zt = hatH - 4, d = new Buf(), P2 = [[Rr - 8, -46], [f + 4, -46, 2], [f + 4, -38, 2]];
    for (let k = 0; k < 6; k++) { const z = -36 + k * 8; P2.push([f - 3, z, 1], [f - 3, z + 3, 1], [f + 5, z + 3, 1], [f + 5, z + 6, 1]); }
    P2.push([f - 2, 16, 3], [f - 14, zt - 4, 12], [rhat + 8, zt - 2, 4], [rhat, hatH, 3], [30, hatH], [30, hatH - 7], [rhat, hatH - 8], [Rr - 14, zt - 12, 6], [Rr - 8, 8, 4]);
    lathe(d, round(P2, true, 3), seg); out.hat = d;
    const back = new Buf(); lathe(back, round([[40, -50], [Rr + 2, -50, 2], [Rr + 2, -46, 2], [40, -46]], true), seg); lathe(back, [[60, -62], [60, -50]].map(p => p), 40); out.core = back; return out;
  }
  const low = P.lod === 'low', solid = P.vane === 'solid', plate = solid ? T / 2 : Math.max(6, T * 0.25), z = T / 2;
  const drilled = P.surf === 'drilled' || P.surf === 'both', slots = ['slotted', 'both', 'hook', 'dimple'].includes(P.surf);
  const nS = P.surf === 'both' ? Math.max(4, Math.round(P.slots / 2)) : P.slots, N = drilled ? (P.surf === 'both' ? nS * 2 : clamp(Math.round(P.slots * 1.4), 8, 24)) : nS;
  const A = TAU / N, a0 = 7, a1 = Rr - ri - 7, wave = P.edge === 'wave' ? 4.5 : 0, nw = Math.max(1, Math.round(10 / N)) * N;
  // hole and slot fields, evaluated in one angular sector
  const fold = (x, y) => { const r = Math.hypot(x, y), a = Math.atan2(y, x); return [r, a - Math.round(a / A) * A]; };
  const holes = (x, y) => {
    if (!drilled) return 99; const [r, a] = fold(x, y); let d = 99;
    const rows = Math.max(3, Math.round((a1 - a0) / 14)), odd = P.surf === 'both' ? A * 0.5 : 0;
    for (let k = 0; k < rows; k++) { const R = ri + lerp(a0 + 4, a1 - 4, k / (rows - 1)), t = odd + (k / (rows - 1) - 0.5) * A * (P.surf === 'both' ? 0.42 : 0.86); for (const w of [-A, 0, A]) { const da = a - t + w; d = Math.min(d, Math.hypot(r - R, R * da)); } }
    return d - P.hole / 2;
  };
  const slot = (x, y) => {
    if (!slots) return 99; const [r, a] = fold(x, y), q = (r - ri) / (Rr - ri); let d = 99;
    for (const w of [-A, 0, A]) {
      const b = a + w;
      if (P.surf === 'hook') { const f = 0.34 * (q - 0.45), g = Math.abs(r * (b - f)) / 1.35 - 1.7, h = Math.hypot(r - lerp(ri, Rr, 0.76), r * (b - 0.34 * 0.31) - 6.5); d = Math.min(d, Math.max(g, lerp(ri, Rr, 0.16) - r, r - lerp(ri, Rr, 0.78)), Math.max(Math.abs(h - 6.5) - 1.7, lerp(ri, Rr, 0.76) - r), Math.max(Math.abs(r * (b - 0.34 * 0.31) - 13) - 1.7, r - lerp(ri, Rr, 0.77), lerp(ri, Rr, 0.6) - r)); }
      else if (P.surf === 'dimple') { const f = 0.5 * q * q - 0.16; d = Math.min(d, Math.max(Math.abs(r * (b - f)) / Math.hypot(1, r * q / (Rr - ri)) - 1.7, ri + a0 - r, r - Rr + 4)); }
      else { const f = 0.3 * (q - 0.5); d = Math.min(d, Math.max(Math.abs(r * (b - f)) / Math.hypot(1, r * 0.3 / (Rr - ri)) - 1.7, ri + a0 - r, r - Rr + 5)); }
    }
    return d;
  };
  const edgeO = (x, y) => { const r = Math.hypot(x, y); return Math.min(Rr - r + (wave ? wave * (Math.cos(Math.atan2(y, x) * nw) - 1) * 0.5 : 0), r - ri - (wave ? wave * 0.6 * (1 - Math.cos(Math.atan2(y, x) * nw)) * 0.5 : 0)); };
  const side = new Buf(), s2 = new Buf();
  if (low) lathe(side, round([[Rr, z - plate], [Rr, z, 1], [ri, z, 1], [ri, z - plate]], false, 1), seg);
  else {
    const g = polar(ri - 1, Rr + 1, 0, A, cell, lerp(ri, Rr, 0.6)), plain = !drilled && !slots;
    const g2 = plain ? { ...polar(ri - 1, Rr + 1, 0, A, 6, Rr), } : g;
    slab(side, { ...g2, sdf: (x, y) => Math.min(edgeO(x, y), holes(x, y), slot(x, y)), top: () => z, bot: (x, y) => { const e = edgeO(x, y), h = holes(x, y), s = slot(x, y); return s < h && s < e ? z - 1.6 : z - plate; }, b: 0.7, K: P.lod === 'high' ? 2 : 1, back: false });
    if (slots) slab(s2, { ...g, sdf: (x, y) => -slot(x, y) + 0.4, top: () => z - 1.5, bot: () => 0, b: 0.05, K: 1, edge: false, back: false });
    side.add(s2); side.repeat(N);
  }
  lathe(side, [[Rr - 13, z - plate], [Rr - 0.6, z - plate]], seg);
  lathe(side, [[ri + 0.6, z - plate], [ri + 13, z - plate]], seg);
  const mir = new THREE.Matrix4().makeScale(1, 1, -1);
  disc.add(side); disc.add(side, mir);
  if (!solid) {
    const nv = low ? 24 : P.vane === 'pillar' ? 40 : 44, h = z - plate + 0.5, cv = P.vane === 'curved' ? 0.32 : 0;
    lathe(core, [[Rr - 11, 0], [ri + 11, 0]], seg); lathe(core, [[ri + 11, -0.1], [Rr - 11, -0.1]], seg);
    for (let k = 0; k < nv; k++) {
      const a = TAU * k / nv;
      if (P.vane === 'pillar') { for (const r of [Rr - 6, lerp(ri, Rr, 0.5), ri + 6]) { const p = pol(r, a + (r === Rr - 6 ? 0 : 0.07)); prism(core, { x: p[0], y: p[1], z0: -h, z1: h, r: 4, sides: 8, ch: 0.1, cap: false }); } continue; }
      const st = low ? 1 : 4, w = 2.4, ring = [];
      for (let q = 0; q <= st; q++) { const t = q / st, r = lerp(ri + 3, Rr - 1.5, t), b = a + cv * t * t; ring.push([pol(r, b - w / r), pol(r, b + w / r)]); }
      for (let q = 0; q < st; q++) for (const s of [0, 1]) { const p = ring[q][s], n = ring[q + 1][s], nx = (n[1] - p[1]) * (s ? -1 : 1), ny = -(n[0] - p[0]) * (s ? -1 : 1), v = (c, Z) => core.v(c[0], c[1], Z, nx, ny, 0); s ? core.quad(v(n, -h), v(p, -h), v(p, h), v(n, h)) : core.quad(v(p, -h), v(n, -h), v(n, h), v(p, h)); }
      const e = ring[st], c = pol(1, a + cv), v = (x, Z) => core.v(x[0], x[1], Z, c[0], c[1], 0); core.quad(v(e[0], -h), v(e[1], -h), v(e[1], h), v(e[0], h));
    }
  }
  // hat
  const bore = 33;
  if (P.hatType === 'one') {
    lathe(hat, round([[ri + 3, z - 6], [ri + 3, z - 2], [rhat + 5, z - 2, 4], [rhat, hatH, 4], [bore, hatH], [bore, hatH - 7], [rhat - 7, hatH - 7, 4], [rhat - 7, -z + 5], [ri + 3, -z + 5]], false, 4), seg);
  } else {
    const nb = P.lod === 'low' ? 8 : 10, tb = ri + 1;
    lathe(hat, round([[rhat + 3, 4], [rhat, hatH, 4], [bore, hatH], [bore, hatH - 7], [rhat - 7, hatH - 7, 4], [rhat - 7, -4]], false, 4), seg);
    const fl = new Buf();
    slab(fl, { ...polar(rhat - 7, ri + 11, -Math.PI / nb, Math.PI / nb, low ? 5 : 2.6), sdf: (x, y) => -smin(Math.hypot(x, y) - (rhat + 5), Math.hypot(x - tb, y) - 8.5, 9), top: () => 5, bot: () => -4, b: 1.2, K: 2, b2: 1 });
    hat.add(fl.repeat(nb));
    for (let k = 0; k < nb; k++) { const p = pol(tb, TAU * k / nb); prism(bob, { x: p[0], y: p[1], z0: -z - 2, z1: z + 2.4, r: 8.5, sides: 18, ch: 0.8 }); prism(bob, { x: p[0], y: p[1], z0: z + 2, z1: z + 5, r: 5, sides: 6, ch: 0.8 }); }
  }
  Object.assign(out, { disc, hat }); if (core.count) out.core = core; if (bob.count) out.bob = bob;
  return out;
}

export function buildCaliper(P, D, X) {
  const out = {}, { Rr, T, La, face, rin, rtop, C, k } = X, body = new Buf(), pad = new Buf(), lining = new Buf(), pins = new Buf(), low = P.lod === 'low';
  const cell = { high: 1.8, medium: 2.8, low: 6 }[P.lod], zi = -face - (C.slide ? 6 : 0), zo = C.slide ? face - 12 : face, Rm = (Rr + rtop) / 2;
  const cr = 24 * clamp(k, 0.75, 1), path = round([[zi, rin], [zi, rtop, cr], [zo, rtop, cr], [zo, rin]], false, 14), prof = new Profile(path), Lt = prof.len;
  // s = 0 sits on the top centre line above the disc
  let s0 = 0; for (let q = 0; q <= 400; q++) if (prof.q[q][0] >= 0) { s0 = q / 400 * Lt; break; }
  const sI = -s0, sO = Lt - s0, map = (a, s, h, o) => { const p = prof.at(s0 + s, h), t = a / Rm; o[0] = p[1] * Math.cos(t); o[1] = p[1] * Math.sin(t); o[2] = p[0]; return o; };
  const pots = C.pots.map((p, i) => ({ a: p * k, r: (C.rads ? C.rads[i] : C.rad) * k })), rp = Rr - X.ring * 0.52, off = Math.hypot(0, rtop - rp), sP = sO - (rp - rin), sPi = sI + (rp - rin);
  const gap = T / 2 + 15, nw = C.pots.length > 2 ? 2 : 1, ww = nw === 1 ? La * 0.52 : La * 0.35, wc = nw === 1 ? [0] : [-La * 0.42, La * 0.42];
  const sdf = (a, s) => {
    const e = s > 0 ? s / sO : s / sI, taper = C.slide ? 6 : lerp(0, 16, e * e) * k;
    let d = smin(La - taper - Math.abs(a), Math.min(sO - s, s - sI), 26 * k);
    for (const c of wc) d = Math.min(d, sdBox(a - c, s, ww, C.slide ? gap * 0.8 : gap, 7));
    if (C.slide) for (const p of pots) d = Math.min(d, sdBox(a - p.a, s - sO, pots.length > 1 ? 17 : 21, (sO - sP) + 14, 12));
    else if (!low) for (let q = 0; q < pots.length - 1; q++) { const m = (pots[q].a + pots[q + 1].a) / 2; d = smin(d, Math.min(Math.hypot(a - m, s - sO - 6), Math.hypot(a - m, s - sI + 6)) - 11 * k, 10 * k); }
    return d;
  };
  const top = (a, s) => {
    let h = 0; for (const p of pots) { if (!C.slide) h = Math.max(h, 5 * smooth(p.r + 11, p.r - 1, Math.hypot(a - p.a, s - sP))); h = Math.max(h, (C.slide ? 13 : 5) * smooth(p.r + 12, p.r - 1, Math.hypot(a - p.a, s - sPi))); }
    if (!C.slide) { const e = Math.abs(s) - gap; h -= 2.6 * smooth(La * 0.86, La * 0.98, Math.abs(a)) * smooth(0, 10, e); h += 2.2 * smooth(5, 1, Math.abs(Math.abs(s) - gap - 7)) * smooth(La - 6, La - 12, Math.abs(a)); }
    return h;
  };
  const inn = zo - T / 2 - 17, thk = s => Math.abs(s) < gap + 6 ? 12 : Math.min(inn, 20);
  const g = rect(-La - 2, La + 2, sI - 2, sO + 2, cell);
  slab(body, { ...g, sdf, top, bot: (a, s) => -lerp(12, thk(s) , smooth(gap + 2, gap + 14, Math.abs(s))), map, b: 2.6, K: low ? 1 : 3, b2: 1 });
  const O = [0, 0, 0], M = new THREE.Matrix4();
  // frame on the caliper surface: X along the arc, Y toward the axle, Z out
  const at = (a, s, h) => { map(a, s, h, O); const p = [...O]; const t = a / Rm, z = s > 0 ? 1 : -1; M.makeBasis(new THREE.Vector3(-Math.sin(t) * z, Math.cos(t) * z, 0), new THREE.Vector3(-Math.cos(t), -Math.sin(t), 0), new THREE.Vector3(0, 0, z)); M.setPosition(p[0], p[1], p[2]); return M; };
  // piston bore plugs
  for (const p of pots) {
    const b = new Buf(); lathe(b, round([[p.r * 0.86, -2], [p.r * 0.86, 2.6, 1], [p.r * 0.7, 2.6, 1], [p.r * 0.62, 0.8, 1], [0.01, 0.8]], false, 3), low ? 14 : 32);
    if (!low) prism(b, { z0: 0.6, z1: 2.4, r: p.r * 0.3, sides: 6, ch: 0.6 });
    if (!C.slide) pins.add(b, at(p.a, sP, 4.6)); pins.add(b, at(p.a, sPi, C.slide ? 12.6 : 4.6));
  }
  // pads and pistons
  const pa = La * (C.slide ? 0.72 : 0.8) / Rm, p0 = X.ri + 3, p1 = Rr - 2, mk = (B, r0, r1, ha, z0, z1) => {
    const b = new Buf(), rm = (r0 + r1) / 2;
    slab(b, { ...polar(r0 - 1, r1 + 1, -ha - 0.02, ha + 0.02, low ? 7 : 3.4, r1), sdf: (x, y) => { const r = Math.hypot(x, y), a = Math.abs(Math.atan2(y, x)); return smin(smin(r1 - r, r - r0, 1), rm * (ha - a), 14); }, top: () => z1, bot: () => z0, b: 0.8, K: 1, b2: 0.5 });
    B.add(b); B.add(b, new THREE.Matrix4().makeScale(1, 1, -1));
  };
  const wear = lerp(3, 11, P.padw / 100); mk(lining, p0, p1, pa * 0.97, T / 2 + 0.4, T / 2 + wear); mk(pad, p0 - 1, p1 + 5, pa, T / 2 + wear, T / 2 + wear + 5);
  for (const p of pots) for (const z of C.slide ? [-1] : [-1, 1]) { const c = pol(rp, p.a / Rm), z0 = T / 2 + wear + 4.5, z1 = z0 + 26; tube(pins, [[...c, z * z0], [...c, z * Math.min(z1, face - 8)]], p.r * 0.8, low ? 10 : 24); }
  // retaining pins across the window, spring clip
  const rP = Rr + 8, half = gap + 6; if (!C.slide) for (const c of wc) for (const o of nw === 1 ? [-0.55, 0.55] : [0]) { const q = pol(rP, (c + o * ww) / Rm); tube(pins, [[...q, -half], [...q, half]], 2.7, low ? 6 : 12); }
  if (!C.slide && !low) for (const c of wc) { const w = ww * 0.86, e = [-1, 1]; for (const f of e) tube(pins, [-1, -0.5, 0, 0.5, 1].map(t => [...pol(rP + 3.2 - 3 * t * t, (c + t * w) / Rm), f * t * gap * 0.62]), 1.5, 6); }
  // bleeders, crossover pipe, hose
  const by = low ? [] : C.slide ? [[La * 0.55, sI * 0.62]] : [[La * 0.84, -gap - 16], [La * 0.84, gap + 16]], rub = new Buf();
  for (const [a, s] of by) { const p = map(a, s, 0, [0, 0, 0]).slice(), q = map(a, s, 9, [0, 0, 0]).slice(), r = map(a, s, 13, [0, 0, 0]).slice(); tube(pins, [p, q], [5, 4], 6); tube(rub, [q, r, map(a, s, 17, [0, 0, 0]).slice()], [4.2, 4.2, 2.6], 10); }
  if (!C.slide && !low) { const st = []; for (let q = 0; q <= 18; q++) { const s = lerp(sI * 0.42, sO * 0.42, q / 18), e = Math.sin(q / 18 * Math.PI); st.push(map(-La + 3 - 6 * Math.min(1, e * 3), s, 0.5, [0, 0, 0]).slice()); } tube(pins, st, 2.4, 8); }
  const hs = map(-La * 0.55, sI * 0.7, 2, [0, 0, 0]).slice(); tube(rub, [0, 0.2, 0.4, 0.6, 0.8, 1].map(t => [hs[0] - 70 * t * t - 6 * t, hs[1] - 30 * t, hs[2] - 58 * Math.sin(t * 1.5)]), 5.5, low ? 6 : 12); prism(pins, { x: hs[0], y: hs[1], z0: hs[2] - 12, z1: hs[2] + 2, r: 8, sides: 6 });
  if (C.slide) {
    const br = new Buf(), zb = -T / 2 - 8;
    for (const e of [-1, 1]) { const c = pol(rin + 26, e * (La + 11) / Rm); prism(br, { x: c[0], y: c[1], z0: zi - 6, z1: T / 2 + 14, r: 11, sides: 16, ch: 2 }); tube(rub, [0, 1, 2, 3, 4, 5].map(q => [...c, zi - 6 - q * 3]), [9, 11, 9, 11, 9, 7], 12); const d = pol(rin + 20, e * (La * 0.7) / Rm); tube(br, [[...c, zb - 6], [...d, zb - 6]], 9, 8); }
    out.bracket = br;
  }
  Object.assign(out, { body, pad, lining, pins, rubber: rub });
  // logo patch
  const ls = C.slide ? 0 : 1, A0 = La * 0.86, sA = ls ? gap + 11 : -gap, sB = ls ? Math.min(sP - pots[0].r - 4, sO) : 0;
  const cS = C.slide ? -gap - 10 : (gap + 12 + Math.max(sP - pots[0].r, gap + 26)) / 2, hh = C.slide ? 9 : clamp((sP - pots[0].r - gap - 9) / 2, 8, 13), logo = new Buf(), nx = 24, ny = 3;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const a = lerp(-A0, A0, i / nx) * 0.86, s = cS + lerp(-hh, hh, j / ny), p = map(a, s, top(a, s) + 0.5, [0, 0, 0]), q = map(a, s, 5, [0, 0, 0]).slice(); const pp = map(a, s, 0, [0, 0, 0]); logo.v(p[0], p[1], p[2], q[0] - pp[0], q[1] - pp[1], q[2] - pp[2], 1 - i / nx, 1 - j / ny); void p; }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const b = j * (nx + 1) + i; logo.quad(b, b + 1, b + nx + 2, b + nx + 1); }
  out.logo = logo; out.logoAspect = A0 * 1.72 / (hh * 2);
  return out;
}

export function buildHub(P, D, X) {
  const steel = new Buf(), iron = new Buf(), seg = P.lod === 'low' ? 32 : 72, h = X.hatH, L = D.lugR;
  // flange, spigot, studs (z = 0 is the rotor plane, hat face at hatH)
  lathe(steel, round([[24, -60], [44, -60, 3], [44, h - 26, 8], [L + 12, h - 20, 3], [L + 12, h - 7.5, 2], [32.5, h - 7.5], [32.5, h + 7, 2], [20, h + 7, 2], [20, h - 2], [0.01, h - 2]]), seg);
  if (!D.cl) for (let k = 0; k < P.lugs; k++) { const p = pol(L, TAU * k / P.lugs), r = D.truck ? 10 : 6; prism(steel, { x: p[0], y: p[1], z0: h - 1, z1: h + 34, r, sides: 14, ch: 1.5 }); if (P.lod === 'high') for (let q = 0; q < 14; q++) prism(steel, { x: p[0], y: p[1], z0: h + 4 + q * 2, z1: h + 5.6 + q * 2, r: r + 0.5, r1: r + 0.5, sides: 14, ch: 0.5 }); }
  else { lathe(steel, round([[30, h], [30, h + 38, 2], [18, h + 38, 2], [18, h + 10], [0.01, h + 10]]), 40); }
  const C = P.pos * Math.PI / 180, ears = X.drum ? [] : (P.twin ? [C, C + Math.PI] : [C]).flatMap(a => [-1, 1].map(e => pol(X.rin + 14, a + e * X.La * 0.66 / X.Rr))), zk = -X.T / 2 - 26;
  // knuckle: a smooth union of the bearing housing, caliper ears and ball-joint arms
  const arms = [pol(Math.min(X.Rr * 0.8, 150), Math.PI / 2), pol(Math.min(X.Rr * 0.8, 150), -Math.PI / 2)], Rk = Math.max(X.rin + 32, 150);
  const seg2 = (x, y, q, r) => { const t = clamp((x * q[0] + y * q[1]) / (q[0] ** 2 + q[1] ** 2)); return Math.hypot(x - q[0] * t, y - q[1] * t) - lerp(26, r, t); };
  slab(iron, { ...polar(30, Rk, 0, TAU, P.lod === 'low' ? 9 : 5, Rk * 0.7), sdf: (x, y) => { let d = Math.hypot(x, y) - 62; for (const e of ears) d = smin(d, seg2(x, y, e, 13), 22); for (const e of arms) d = smin(d, seg2(x, y, e, 11), 22); return -d; }, top: () => zk + 13, bot: () => zk - 5, b: 3, K: 2, b2: 2 });
  for (const e of ears) prism(iron, { x: e[0], y: e[1], z0: zk + 8, z1: zk + 22, r: 12, sides: 18, ch: 1 });
  lathe(iron, round([[62, zk - 14], [62, zk + 18, 4], [46, zk + 18, 2], [46, zk - 14], [62, zk - 14]], false), seg);
  tube(iron, [[0, 0, -150], [0, 0, -84], [0, 0, -70], [0, 0, -58]], [13, 13, 30, 34], 24);
  const out = { steel, iron };
  if (P.shield && !X.drum) {
    const sh = new Buf(), z = -X.T / 2 - 9, R = X.Rr + 5;
    slab(sh, { ...polar(54, R + 2, 0, TAU, P.lod === 'low' ? 9 : 5, R * 0.8), sdf: (x, y) => { const r = Math.hypot(x, y); let d = Math.min(R - r, r - 56); for (const c of P.twin ? [C, C + Math.PI] : [C]) { let a = Math.atan2(y, x) - c; a -= Math.round(a / TAU) * TAU; d = Math.min(d, Math.max(Math.abs(a) * r - X.La - 14, X.rin - 14 - r)); } return d; }, top: (x, y) => z + 4 * smooth(R - 10, R - 2, Math.hypot(x, y)) - 2, bot: () => z - 5, b: 0.6, K: 1, b2: 0.4 });
    out.shield = sh;
  }
  return out;
}
