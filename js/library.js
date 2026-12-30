// Bridge to the Material Manager kit (matkit.js, from the material-manager repo).
// Loads the kit on first use, bakes a material to seamless tiles and hands them to three.js.
import * as THREE from 'three';

let kit = null, loading = null;
export const lib = { ready: false, version: 0, onChange: () => {} };
export function loadKit() {
  return loading ||= new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = new URL('./matkit.js', import.meta.url).href;
    s.onload = () => { kit = globalThis.MatKit; lib.ready = true; lib.version++; lib.onChange(); ok(kit); };
    s.onerror = () => { loading = null; no(new Error('kit')); }; document.head.append(s);
  });
}
// see-through, hair, cloud and unlit kinds need light sums a wheel shader does not have
const usable = m => m.trans < 0.5 && !m.thin && !m.strands && !/^(cloud|toon|liquid|water|skin|hair|eye)\./.test(m.id) && m.group !== 'Liquid, ice and snow';
let all = null;
export const list = () => (all ||= kit.list.map(m => kit.get(m.id)).filter(usable));
export const FIRST = ['Vehicles and armour', 'Metal', 'Paint and special', 'Spacecraft', 'Plastic and rubber', 'Rig and hull detail'];
// the ones people actually put on wheels, first in the list
const PICKS = 'car.alloy metal.aluminium metal.stainless metal.chrome metal.chrome_hazy metal.black_chrome metal.titanium metal.titanium_anodized metal.heat_tint metal.anodized metal.gunmetal metal.bronze metal.bronze_oiled metal.brass_brushed metal.copper metal.rose_gold metal.gold metal.damascus metal.cast_aluminium metal.steel_blasted metal.mill_scale metal.rust metal.knurled metal.bismuth paint.car paint.candy paint.chameleon paint.pearlescent paint.powder_coat paint.hammered paint.wrinkle paint.matte_wrap paint.primer paint.chipped_steel paint.hi_vis car.white_pearl car.black car.racing_green car.yellow car.caliper plastic.carbon plastic.forged_carbon plastic.kevlar special.beetle special.hologram special.oil_slick special.graphite camo.woodland camo.digital_navy camo.dazzle mil.stealth wood.ash wood.walnut'.split(' ');
export const TOP = 'Best for wheels';
export const inGroup = g => g === TOP ? PICKS.map(id => list().find(m => m.id === id)).filter(Boolean) : list().filter(m => m.group === g);
export const groups = () => { const g = [...new Set(list().map(m => m.group))]; return [TOP, ...FIRST.filter(x => g.includes(x)), ...g.filter(x => !FIRST.includes(x))]; };
export const isLib = id => typeof id === 'string' && id.startsWith('mk:');
export const record = id => (kit && isLib(id) ? kit.get(id.slice(3)) || null : null);

// finish record in the shape materials.js expects
export function libFinish(id) {
  const m = record(id); if (!m) return { name: 'Loading', c: '#8f9296', m: 0.6, r: 0.4, cc: 0, k: 0, mk: id };
  return { name: m.name, c: m.color, m: m.metal, r: m.rough, cc: m.coat, k: 0, mk: id, film: m.film, nm: m.filmNm, glow: m.glow, emit: m.emit, spot: m.emitMask > 0, turn: /^wood\./.test(m.id) ? (kit.info(m.id)?.grain === 'x' ? 3 : 2) : m.pattern === 'brushed' || m.pattern === 'strata' ? 1 : 0 };
}
// some timbers bake as laid flooring; a spoke wants the plain board instead
const grain = id => (/^wood\./.test(id) && /parquet|board|plank/.test(kit.get(id).ptg || '') ? { source: 'pattern' } : {});
const cache = new Map();
const dt = (a, N, srgb, aniso) => { const t = new THREE.DataTexture(a, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
// returns the baked tiles, or null while they are being made
export function tiles(id, size) {
  if (!isLib(id)) return null;
  const key = id + size, hit = cache.get(key); if (hit) { hit.used = performance.now(); return hit.t; }
  const e = { t: null, used: performance.now() }; cache.set(key, e);
  loadKit().then(async () => {
    if (!record(id)) return; const B = await kit.bake(id.slice(3), { size, ...grain(id.slice(3)) }), c = B.maps.color, g = B.maps.glow;
    if (id === 'mk:plastic.forged_carbon') for (let i = 0; i < c.length; i++) if (i % 4 < 3) c[i] = Math.min(255, 26 * Math.pow(c[i] / 74, 2.6) + 12); // the kit bakes this one paler than its own preview
    for (let i = 0; i < c.length; i += 4) c[i + 3] = g ? Math.max(g[i], g[i + 1], g[i + 2]) : 255;
    e.t = { color: dt(c, B.size, true, 8), normal: dt(B.maps.normal, B.size, false, 8), orm: dt(B.maps.orm, B.size, false, 4), meters: B.meters }; lib.version++; lib.onChange();
  }).catch(() => cache.delete(key));
  return null;
}
// drop tiles nobody has used lately; keep = ids on the wheel now
export function trim(keep, max = 14) {
  const old = [...cache].filter(([k, e]) => e.t && !keep.some(id => k.startsWith(id))).sort((a, b) => a[1].used - b[1].used);
  while (cache.size > max && old.length) { const [k, e] = old.shift(); for (const n of ['color', 'normal', 'orm']) e.t[n].dispose(); cache.delete(k); }
}
const pics = new Map(); let chain = Promise.resolve();
// small preview tile as a data URL, one at a time so scrolling stays smooth
export function preview(id, alive) {
  if (pics.has(id)) return pics.get(id);
  const p = chain.then(async () => { if (alive && !alive()) { pics.delete(id); return null; } const B = await kit.bake(id, { size: 64, ...grain(id) }); return kit.picture(B).toDataURL('image/jpeg', 0.8); }).catch(() => null);
  chain = p; pics.set(id, p); return p;
}
