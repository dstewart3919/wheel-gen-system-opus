// Geometry core. Everything is authored in millimetres and scaled to metres on output.
// Wheel axis is Z, +Z is the outboard (street) side.
import * as THREE from 'three';

export const TAU = Math.PI * 2;
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
// polynomial smooth min / max
export const smax = (a, b, k) => { if (k <= 0) return Math.max(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };
export const smin = (a, b, k) => -smax(-a, -b, k);
// rounded box, negative inside
export const sdBox = (x, y, hx, hy, r = 0) => {
  const qx = Math.abs(x) - hx + r, qy = Math.abs(y) - hy + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
// tapered bar from (x0,y0) to (x1,y1); positive inside
export const bar = (x, y, x0, y0, x1, y1, h0, h1) => {
  const dx = x1 - x0, dy = y1 - y0;
  const t = clamp(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy));
  return h0 + (h1 - h0) * t - Math.hypot(x - x0 - dx * t, y - y0 - dy * t);
};

export class Buf {
  constructor() { this.p = []; this.n = []; this.t = []; this.m = []; this.i = []; }
  get count() { return this.p.length / 3; }
  v(x, y, z, nx, ny, nz, u = 0, v = 0, m = 0) {
    const l = Math.hypot(nx, ny, nz) || 1;
    this.p.push(x, y, z); this.n.push(nx / l, ny / l, nz / l); this.t.push(u, v); this.m.push(m);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  // rotate copies about Z
  repeat(n) {
    const V = this.count, I = this.i.length;
    const { p, n: nn, t, m, i } = this;
    for (let k = 1; k < n; k++) {
      const c = Math.cos(TAU * k / n), s = Math.sin(TAU * k / n), o = V * k;
      for (let q = 0; q < V; q++) {
        const a = q * 3;
        p.push(p[a] * c - p[a + 1] * s, p[a] * s + p[a + 1] * c, p[a + 2]);
        nn.push(nn[a] * c - nn[a + 1] * s, nn[a] * s + nn[a + 1] * c, nn[a + 2]);
        t.push(t[q * 2], t[q * 2 + 1]); m.push(m[q]);
      }
      for (let q = 0; q < I; q++) i.push(i[q] + o);
    }
    return this;
  }
  add(b, M) {
    const o = this.count, flip = M && M.determinant() < 0;
    if (M) {
      const e = M.elements, N = new THREE.Matrix3().getNormalMatrix(M).elements;
      for (let q = 0; q < b.p.length; q += 3) {
        const x = b.p[q], y = b.p[q + 1], z = b.p[q + 2], a = b.n[q], c = b.n[q + 1], d = b.n[q + 2];
        this.v(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14],
          N[0] * a + N[3] * c + N[6] * d, N[1] * a + N[4] * c + N[7] * d, N[2] * a + N[5] * c + N[8] * d,
          b.t[q / 3 * 2], b.t[q / 3 * 2 + 1], b.m[q / 3]);
      }
    } else {
      for (const x of b.p) this.p.push(x); for (const x of b.n) this.n.push(x);
      for (const x of b.t) this.t.push(x); for (const x of b.m) this.m.push(x);
    }
    for (let q = 0; q < b.i.length; q += 3) flip ? this.i.push(b.i[q] + o, b.i[q + 2] + o, b.i[q + 1] + o) : this.i.push(b.i[q] + o, b.i[q + 1] + o, b.i[q + 2] + o);
    return this;
  }
  geo(planar) {
    const g = new THREE.BufferGeometry(), P = new Float32Array(this.p.length);
    for (let q = 0; q < P.length; q++) P[q] = this.p[q] * 0.001;
    if (planar) for (let q = 0; q < this.m.length; q++) { this.t[q * 2] = this.p[q * 3] / 100; this.t[q * 2 + 1] = this.p[q * 3 + 1] / 100; }
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.t), 2));
    g.setAttribute('mask', new THREE.BufferAttribute(new Float32Array(this.m), 1));
    g.setIndex(new THREE.BufferAttribute(this.count > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), 1));
    g.computeBoundingSphere();
    return g;
  }
}

/* slab(): turns a 2D signed distance field into a solid plate with rounded edges.
   The field is positive inside the material. The top is meshed where d >= b with
   marching squares; the edge is then rolled over by stepping along the gradient,
   dropped down the side wall and closed on the back.
   node(i,j) -> [x,y] in the plane, i then j counter-clockwise.
   face:false keeps only the back half, edge:false leaves the rim of the plate open.
   map(x,y,h,out) optionally bends the plate (tyre crown, caliper saddle). */
export function slab(B, o) {
  const { nu, nv, node, sdf, b = 1, K = 3, draft = 0, b2 = 0.8, top, bot, map, mask, back = true, edge = true, face = true, uv } = o;
  const W = nu + 1, H = nv + 1, X = new Float64Array(W * H), Y = new Float64Array(W * H), D = new Float64Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const q = j * W + i, c = node(i, j); X[q] = c[0]; Y[q] = c[1]; D[q] = sdf(c[0], c[1]) - b;
  }
  const e = 0.2, F = new Int32Array(W * H).fill(-1), R = new Int32Array(W * H).fill(-1), E = new Int32Array(W * H * 2).fill(-1);
  const rings = [], P0 = [0, 0, 0], P1 = [0, 0, 0], P2 = [0, 0, 0], P3 = [0, 0, 0];
  const emit = (x, y, h, nx, ny, nz, m) => {
    let u = x, v = y; if (uv) [u, v] = uv(x, y);
    if (!map) return B.v(x, y, h, nx, ny, nz, u, v, m);
    map(x, y, h, P0); map(x + 0.1, y, h, P1); map(x, y + 0.1, h, P2); map(x, y, h + 0.1, P3);
    const a = [P1[0] - P0[0], P1[1] - P0[1], P1[2] - P0[2]], c = [P2[0] - P0[0], P2[1] - P0[1], P2[2] - P0[2]], d = [P3[0] - P0[0], P3[1] - P0[1], P3[2] - P0[2]];
    const X3 = (p, q, r) => p[(r + 1) % 3] * q[(r + 2) % 3] - p[(r + 2) % 3] * q[(r + 1) % 3];
    const N = [0, 1, 2].map(r => nx * X3(c, d, r) + ny * X3(d, a, r) + nz * X3(a, c, r));
    return B.v(P0[0], P0[1], P0[2], N[0], N[1], N[2], u, v, m);
  };
  const dT = (f, x, y) => [(f(x + e, y) - f(x - e, y)) / (2 * e), (f(x, y + e) - f(x, y - e)) / (2 * e)];
  const front = (x, y) => { const g = dT(top, x, y); return emit(x, y, top(x, y), -g[0], -g[1], 1, mask ? mask(x, y) : 1); };
  const rear = (x, y) => { const g = dT(bot, x, y); return emit(x, y, Math.min(bot(x, y), top(x, y) - b - b2 - 0.3), g[0], g[1], -1, 0); };
  const cross = (qa, qb, id) => {
    if (E[id] >= 0) return E[id];
    let t0 = 0, t1 = 1, d0 = D[qa], d1 = D[qb], t = 0.5, x, y;
    for (let k = 0; k < 4; k++) {
      t = lerp(t0, t1, clamp(d0 / (d0 - d1), 0.04, 0.96));
      x = lerp(X[qa], X[qb], t); y = lerp(Y[qa], Y[qb], t);
      const d = sdf(x, y) - b; if (Math.abs(d) < 0.01) break;
      if (d > 0 === d0 > 0) { t0 = t; d0 = d; } else { t1 = t; d1 = d; }
    }
    const ring = [front(x, y)];
    if (edge) {
      let [gx, gy] = dT(sdf, x, y); const gl = Math.hypot(gx, gy) || 1; gx /= gl; gy /= gl;
      const zt = top(x, y), zb = Math.min(bot(x, y), zt - b - b2 - 0.3), tn = dT(top, x, y);
      for (let k = 1; k <= K; k++) {
        const f = k / K * Math.PI / 2, s = Math.sin(f), c = Math.cos(f), w = b * s / Math.max(gl, 0.6);
        ring.push(emit(x - gx * w, y - gy * w, zt - b * (1 - c), -tn[0] * c - gx * s, -tn[1] * c - gy * s, c, 0));
      }
      const w = b / Math.max(gl, 0.6) + (typeof draft === 'function' ? draft(x, y) : draft);
      if (back) {
        ring.push(emit(x - gx * w, y - gy * w, zb + b2, -gx, -gy, 0, 0));
        ring.push(emit(x - gx * (w - b2), y - gy * (w - b2), zb, -gx * 0.6, -gy * 0.6, -1, 0));
        ring.push(rear(x, y));
      } else ring.push(emit(x - gx * w, y - gy * w, zb, -gx, -gy, 0, 0));
    } else if (back) ring.push(rear(x, y));
    rings.push(ring); return (E[id] = rings.length - 1);
  };
  const nf = q => F[q] >= 0 ? F[q] : (F[q] = front(X[q], Y[q])), nr = q => R[q] >= 0 ? R[q] : (R[q] = rear(X[q], Y[q]));
  const pf = [], pb = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const c = [j * W + i, j * W + i + 1, (j + 1) * W + i + 1, (j + 1) * W + i], ids = [c[0] * 2, c[1] * 2 + 1, c[3] * 2, c[0] * 2 + 1];
    pf.length = pb.length = 0; let first = -1, exit = -1;
    for (let k = 0; k < 4; k++) {
      const a = c[k], n = c[(k + 1) % 4], ia = D[a] > 0, ib = D[n] > 0;
      if (ia) { pf.push(nf(a)); if (back) pb.push(nr(a)); }
      if (ia !== ib) {
        const r = cross(a, n, ids[k]), g = rings[r];
        pf.push(g[0]); if (back) pb.push(g[g.length - 1]);
        if (ia) exit = r; else if (exit >= 0) { strip(exit, r); exit = -1; } else first = r;
      }
    }
    if (exit >= 0 && first >= 0) strip(exit, first);
    for (let k = 2; k < pf.length; k++) { if (face) B.tri(pf[0], pf[k - 1], pf[k]); if (back) B.tri(pb[0], pb[k], pb[k - 1]); }
  }
  function strip(a, b) {
    if (!edge) return; const p = rings[a], q = rings[b];
    for (let k = face ? 0 : K; k < p.length - 1; k++) B.quad(q[k], p[k], p[k + 1], q[k + 1]);
  }
  return B;
}

// polar grid helper for slab()
// skew(r) turns the grid with the spokes so ridges run along grid lines
export const polar = (r0, r1, a0, a1, cell, rm = (r0 + r1) / 2, skew = null) => {
  const nu = Math.max(2, Math.round((r1 - r0) / cell)), nv = Math.max(2, Math.round((a1 - a0) * rm / cell));
  return { nu, nv, node: (i, j) => { const r = r0 + (r1 - r0) * i / nu, a = a0 + (a1 - a0) * j / nv + (skew ? skew(r) : 0); return [r * Math.cos(a), r * Math.sin(a)]; } };
};
export const rect = (x0, x1, y0, y1, cx, cy = cx) => {
  const nu = Math.max(1, Math.round((x1 - x0) / cx)), nv = Math.max(1, Math.round((y1 - y0) / cy));
  return { nu, nv, node: (i, j) => [x0 + (x1 - x0) * i / nu, y0 + (y1 - y0) * j / nv] };
};

// polyline with filleted corners. pts: [a, b, radius]
export function round(pts, closed = false, arc = 5) {
  const out = [], n = pts.length;
  for (let k = 0; k < n; k++) {
    const p = pts[k], r = p[2] || 0;
    if (!r || (!closed && (k === 0 || k === n - 1))) { out.push([p[0], p[1]]); continue; }
    const a = pts[(k + n - 1) % n], b = pts[(k + 1) % n];
    let ux = a[0] - p[0], uy = a[1] - p[1], vx = b[0] - p[0], vy = b[1] - p[1];
    const ul = Math.hypot(ux, uy) || 1, vl = Math.hypot(vx, vy) || 1; ux /= ul; uy /= ul; vx /= vl; vy /= vl;
    const half = Math.acos(clamp(ux * vx + uy * vy, -1, 1)) / 2;
    if (half > 1.55 || half < 0.02) { out.push([p[0], p[1]]); continue; }
    const t = Math.min(r / Math.tan(half), ul * 0.49, vl * 0.49), rr = t * Math.tan(half);
    let mx = ux + vx, my = uy + vy; const ml = Math.hypot(mx, my); mx /= ml; my /= ml;
    const L = rr / Math.sin(half), cx = p[0] + mx * L, cy = p[1] + my * L;
    const A = Math.atan2(p[1] + uy * t - cy, p[0] + ux * t - cx); let d = Math.atan2(p[1] + vy * t - cy, p[0] + vx * t - cx) - A;
    while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU;
    for (let q = 0; q <= arc; q++) out.push([cx + Math.cos(A + d * q / arc) * rr, cy + Math.sin(A + d * q / arc) * rr]);
  }
  if (closed) out.push([out[0][0], out[0][1]]);
  return out;
}

// surface of revolution about Z. path: [r, z], counter-clockwise when r points right and z up.
export function lathe(B, path, seg, { mask = 1, u = 1, v0 = 0, v1 = 1, crease = 0.7, a0 = 0, a1 = TAU } = {}) {
  const P = path.filter((p, k) => !k || Math.hypot(p[0] - path[k - 1][0], p[1] - path[k - 1][1]) > 1e-4), n = P.length, S = [];
  let L = 0; const len = [0];
  for (let k = 0; k < n - 1; k++) { const a = P[k + 1][0] - P[k][0], b = P[k + 1][1] - P[k][1], l = Math.hypot(a, b); S.push([b / l, -a / l]); len.push(L += l); }
  const shut = Math.hypot(P[0][0] - P[n - 1][0], P[0][1] - P[n - 1][1]) < 1e-3;
  const row = (k, N) => {
    const b = B.count;
    for (let j = 0; j <= seg; j++) { const a = a0 + (a1 - a0) * j / seg, c = Math.cos(a), s = Math.sin(a); B.v(P[k][0] * c, P[k][0] * s, P[k][1], N[0] * c, N[0] * s, N[1], u * j / seg, lerp(v0, v1, len[k] / L), typeof mask === 'function' ? mask(P[k][0], P[k][1]) : mask); }
    return b;
  };
  const avg = (a, b) => [a[0] + b[0], a[1] + b[1]];
  let prev = row(0, shut ? avg(S[0], S[n - 2]) : S[0]);
  for (let k = 1; k < n; k++) {
    const nx = k < n - 1 ? S[k] : shut ? S[0] : S[k - 1], hard = S[k - 1][0] * nx[0] + S[k - 1][1] * nx[1] < Math.cos(crease);
    const cur = row(k, hard ? S[k - 1] : avg(S[k - 1], nx));
    for (let j = 0; j < seg; j++) B.quad(prev + j, prev + j + 1, cur + j + 1, cur + j);
    prev = hard && k < n - 1 ? row(k, nx) : cur;
  }
  return B;
}

// flat-sided prism along Z with a chamfered top; sides > 14 shade smooth
export function prism(B, { x = 0, y = 0, z0 = 0, z1 = 10, r = 5, r1 = r, sides = 6, ch = 0.8, rot = 0, mask = 1, cap = true }) {
  const soft = sides > 9, P = [[r, z0], [r1, z1 - ch], [r1 - ch, z1]];
  for (let j = 0; j < sides; j++) {
    const a = rot + TAU * j / sides, b = rot + TAU * (j + 1) / sides, m = (a + b) / 2, na = soft ? a : m, nb = soft ? b : m;
    for (let k = 0; k < 2; k++) {
      const dz = P[k + 1][1] - P[k][1], dr = P[k][0] - P[k + 1][0], nr = dz, nz = dr;
      const pt = (q, t, n) => B.v(x + q[0] * Math.cos(t), y + q[0] * Math.sin(t), q[1], Math.cos(n) * nr, Math.sin(n) * nr, nz, 0, 0, mask);
      B.quad(pt(P[k], a, na), pt(P[k], b, nb), pt(P[k + 1], b, nb), pt(P[k + 1], a, na));
    }
    if (cap) { const q = P[2]; B.tri(B.v(x, y, z1, 0, 0, 1, 0, 0, mask), B.v(x + q[0] * Math.cos(a), y + q[0] * Math.sin(a), z1, 0, 0, 1, 0, 0, mask), B.v(x + q[0] * Math.cos(b), y + q[0] * Math.sin(b), z1, 0, 0, 1, 0, 0, mask)); }
  }
  return B;
}

// round tube through 3D points; rad may be a number or per-point array
export function tube(B, pts, rad, sides = 8, mask = 1) {
  const V = pts.map(p => new THREE.Vector3(...p)), T = new THREE.Vector3(), N = new THREE.Vector3(), C = new THREE.Vector3(); let prev = -1;
  V.forEach((p, k) => {
    T.subVectors(V[Math.min(k + 1, V.length - 1)], V[Math.max(k - 1, 0)]).normalize();
    if (!k) N.set(Math.abs(T.z) < 0.9 ? 0 : 1, 0, Math.abs(T.z) < 0.9 ? 1 : 0);
    N.addScaledVector(T, -N.dot(T)).normalize(); C.crossVectors(T, N);
    const r = Array.isArray(rad) ? rad[k] : rad, b = B.count;
    for (let j = 0; j <= sides; j++) { const a = TAU * j / sides, c = Math.cos(a), s = Math.sin(a), x = N.x * c + C.x * s, y = N.y * c + C.y * s, z = N.z * c + C.z * s; B.v(p.x + x * r, p.y + y * r, p.z + z * r, x, y, z, j / sides, k, mask); }
    if (prev >= 0) for (let j = 0; j < sides; j++) B.quad(prev + j, prev + j + 1, b + j + 1, b + j);
    prev = b;
  });
  return B;
}

// arc-length parametrised profile in the (z, r) plane with outward normals
export class Profile {
  constructor(pts, n = 400) {
    const L = [0]; for (let k = 1; k < pts.length; k++) L.push(L[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    this.len = L[L.length - 1]; this.n = n; this.q = []; let k = 0;
    for (let i = 0; i <= n; i++) { const s = this.len * i / n; while (k < pts.length - 2 && L[k + 1] < s) k++; const t = clamp((s - L[k]) / (L[k + 1] - L[k] || 1)); this.q.push([lerp(pts[k][0], pts[k + 1][0], t), lerp(pts[k][1], pts[k + 1][1], t), 0, 0]); }
    for (let i = 0; i <= n; i++) { const a = this.q[Math.max(i - 2, 0)], b = this.q[Math.min(i + 2, n)], dz = b[0] - a[0], dr = b[1] - a[1], l = Math.hypot(dz, dr) || 1; this.q[i][2] = -dr / l; this.q[i][3] = dz / l; }
  }
  // returns [z, r] at arc length s (from the start), pushed h along the outward normal
  at(s, h = 0) {
    const f = clamp(s / this.len) * this.n, i = Math.min(Math.floor(f), this.n - 1), t = f - i, a = this.q[i], b = this.q[i + 1];
    return [lerp(a[0], b[0], t) + lerp(a[2], b[2], t) * h, lerp(a[1], b[1], t) + lerp(a[3], b[3], t) * h];
  }
}
