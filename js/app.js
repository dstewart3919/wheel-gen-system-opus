import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clamp, lerp, TAU } from './mesher.js';
import { STYLES, STYLE_DEF, FAMILY, dims, design, buildRim } from './rim.js';
import { TREADS, tireDims, buildTire, treadTextures, wallTextures, tireSize, field } from './tire.js';
import { SURF, CAL, VANE, brakeDims, buildRotor, buildCaliper, buildHub } from './brakes.js';
import { FIN, LIGHTS, metal, rotorMat, rubber, makeEnv, labelTexture, capTexture, shared } from './materials.js';
import { DEFAULTS, PRESETS, RUBBER_BRANDS } from './presets.js';
import { lib, loadKit, list as matList, groups as matGroups, inGroup, TOP, isLib, libFinish, tiles, trim, preview } from './library.js';

const $ = id => document.getElementById(id), KEY = 'wheel-generator';
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(KEY + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* private mode */ } } };
const touch = matchMedia('(pointer:coarse)').matches, still = matchMedia('(prefers-reduced-motion:reduce)').matches;

// ---------- state ----------
const styled = id => ({ ...STYLE_DEF, ...STYLES[id].def });
const make = p => { const s = p.style || DEFAULTS.style; return { ...DEFAULTS, ...styled(s), ...(p.brand ? { capText: p.brand[0], calText: p.brand.toUpperCase() } : {}), ...p, lod: P?.lod || (touch ? 'medium' : 'high'), light: P?.light || DEFAULTS.light }; };
let P = null, tab = 'builds', preset = 0, past = [];
P = make(PRESETS[0].p);
const valid = q => q && STYLES[q.style] && TREADS[q.tread] && CAL[q.cal] && SURF[q.surf];
const old = store.get(':now'); if (valid(old)) P = { ...P, ...old };
const show = { tire: true, rim: true, rotor: true, caliper: true, hub: true };
let explode = 0, explodeTo = 0, spin = 0, spinning = false, wire = false;

// ---------- scene ----------
const stage = $('stage'), R3 = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
R3.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); R3.shadowMap.enabled = true; R3.shadowMap.type = THREE.PCFSoftShadowMap; R3.toneMapping = THREE.ACESFilmicToneMapping; R3.toneMappingExposure = 1.05;
stage.prepend(R3.domElement);
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(27, 1, 0.05, 40), orbit = new OrbitControls(cam, R3.domElement);
orbit.enableDamping = !still; orbit.dampingFactor = 0.09; orbit.minDistance = 0.25; orbit.maxDistance = 9; orbit.maxPolarAngle = Math.PI * 0.53; orbit.enablePan = true;
const key = new THREE.DirectionalLight('#fff6ea', 2); key.castShadow = true; key.shadow.mapSize.set(touch ? 1024 : 2048, touch ? 1024 : 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.004; key.shadow.radius = 5; scene.add(key, key.target, new THREE.HemisphereLight('#ffffff', '#8a7f6a', 0.55));
const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.ShadowMaterial({ opacity: 0.24 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
const blob = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(0,0,0,.85)'); g.addColorStop(0.4, 'rgba(0,0,0,.4)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.y = 0.001; scene.add(m); return m; })();
const root = new THREE.Group(); scene.add(root);
const G = {}; for (const n of ['hub', 'studs', 'rotor', 'caliper', 'rim', 'nuts', 'tire']) { G[n] = new THREE.Group(); G[n].name = n; root.add(G[n]); }
const cal2 = new THREE.Group();

// ---------- parts ----------
const parts = {}, mats = {}, keys = {};
function put(name, group, buf, mat, planar) {
  const old = parts[name]; if (old) { old.geometry.dispose(); old.parent.remove(old); delete parts[name]; }
  if (!buf || !buf.count) return;
  const m = new THREE.Mesh(buf.geo(planar), mat); m.name = name; m.castShadow = m.receiveShadow = true; parts[name] = m; group.add(m);
}
function mat(name, m) { const o = mats[name]; mats[name] = m; if (parts[name]) parts[name].material = m; if (o) { for (const k of ['map', 'normalMap']) o[k]?.dispose(); o.dispose(); } m.wireframe = wire; return m; }
const TILE = touch ? 512 : 1024;
const fin = id => isLib(id) ? libFinish(id) : id === 'custom' ? { name: 'Custom', c: P.custom, m: 0.45, r: 0.3, cc: 1, k: 0 } : FIN[id] || FIN.silver;
// slots that are a plain color unless a library material is laid on them
const COLOR = { nutM: () => ({ name: '', c: P.nutC, m: 0.9, r: 0.22, cc: 0.6, k: 0 }), hatM: () => ({ name: '', c: P.hatC, m: 0.75, r: 0.42, cc: 0, k: 0 }), calM: () => ({ name: '', c: P.calC, m: P.calG ? 0.15 : 0.6, r: P.calG ? 0.34 : 0.62, cc: P.calG ? 1 : 0, k: 5 * !P.calG }) };
const slotFin = k => COLOR[k] ? (P[k] ? libFinish(P[k]) : COLOR[k]()) : fin(P[k]);
const slotKey = k => isLib(P[k]) ? [P[k], !!tiles(P[k], TILE), lib.ready] : P[k];
const surf = (a, b = a) => metal(slotFin(a), slotFin(b), tiles(P[a], TILE), tiles(P[b], TILE));
const changed = (k, ...v) => { const s = JSON.stringify(v); if (keys[k] === s) return false; keys[k] = s; return true; };
const plain = (c, m = 0, r = 0.6) => new THREE.MeshStandardMaterial({ color: c, metalness: m, roughness: r });
const pick = (...k) => k.map(q => P[q]);
let D, X, Q, info = {};

function build() {
  D = dims(P); X = brakeDims(P, D);
  // slide the disc inboard until the caliper face clears the back of the spokes
  const zoneGap = () => { if (!X.zone) return 99; const g = design(P, D); let q = 99; for (let r = X.zone.r0; r <= Math.min(X.zone.r1, D.rr); r += 6) q = Math.min(q, g.z0(r) - 10 - X.zone.z); return q; };
  let gap = zoneGap() - (P.under !== 'none' && STYLES[P.style].wire !== true ? Math.max(P.underD - 2, 0) : 0); const g0 = gap; 
  if (P.fit && gap < 3) { const add = Math.min(P.hat + Math.ceil(3 - gap), 140) - P.hat; X = brakeDims({ ...P, hat: P.hat + add }, D); gap = g0 + add; }
  Q = tireDims(P, D);
  const lod = P.lod, rimK = pick('style', 'N', 'w', 'tp', 'tw', 'fil', 'xs', 'cr', 'cv', 'pk', 'wall', 'be', 'dia', 'width', 'et', 'lip', 'hubT', 'ring', 'lugs', 'pcd', 'bolts', 'bead', 'cap', 'under', 'underD', 'pin');
  // finishes
  if (changed('mface', slotKey('face'), slotKey('side'), P.custom)) { mat('face', surf('face', 'side')); mat('hubpad', surf('face', 'side')); mat('wire', surf('face')); }
  if (changed('munder', slotKey('underF'), P.custom)) mat('under', surf('underF'));
  if (changed('mbar', slotKey('lipF'), slotKey('barF'), P.custom)) { mat('barrel', surf('lipF', 'barF')); mat('ring', surf('lipF')); }
  if (!mats.bolts) { mat('bolts', plain('#b9bbbd', 1, 0.25)); mat('valve', plain('#1b1b1c', 0.1, 0.5)); }
  if (changed('mnut', slotKey('nutM'), P.nutC)) { mat('nuts', surf('nutM')); mat('cap', surf('nutM')); }
  if (changed('mpin', P.pinC)) mat('pin', plain(P.pinC, 0, 0.32));
  if (changed('rim', rimK, X.zone, lod)) {
    const o = buildRim(P, D, X.zone);
    put('face', G.rim, o.face, mats.face, true); put('under', G.rim, o.under, mats.under, true); put('pin', G.rim, o.pin, mats.pin); put('hubpad', G.rim, o.hub, mats.hubpad, true); put('wire', G.rim, o.wire, mats.wire); put('barrel', G.rim, o.barrel, mats.barrel); put('ring', G.rim, o.ring, mats.ring);
    put('bolts', G.rim, o.bolts, mats.bolts); put('valve', G.rim, o.valve, mats.valve); put('nuts', G.nuts, o.nuts, mats.nuts); put('cap', G.nuts, o.cap, mats.cap);
    info.cap = o.capTop ? [o.capTop, o.capR] : null; keys.badge = '';
  }
  if (changed('badge', P.capText, P.nutC, info.cap)) {
    const b = parts.badge; if (b) { b.geometry.dispose(); b.material.map.dispose(); b.material.dispose(); b.parent.remove(b); delete parts.badge; }
    if (info.cap && P.capText) { const lum = new THREE.Color(P.nutC).getHSL({}).l; const m = new THREE.Mesh(new THREE.CircleGeometry(info.cap[1] / 1000, 48), new THREE.MeshPhysicalMaterial({ map: capTexture(P.capText.slice(0, 4), lum > 0.35 ? '#17181a' : '#d9dadb', lum > 0.35 ? '#f3f1ea' : '#17181a'), roughness: 0.35, clearcoat: 1 })); m.position.z = info.cap[0] / 1000 + 0.0002; m.name = 'badge'; parts.badge = m; G.nuts.add(m); }
  }
  // tyre
  const tk = [...pick('tread', 'sec', 'asp', 'td', 'crown', 'dia', 'width'), lod];
  if (changed('ttex', tk)) mat('tread', rubber({ ...treadTextures(P, Q), color: '#d8d8da', ns: 0.9 }));
  if (changed('wtex', tk, ...pick('brand', 'model', 'letter', 'letterSize', 'stripe'), fontsReady)) mat('wall', rubber({ ...wallTextures(P, D, Q, touch ? 2048 : 4096), color: '#d8d8da', roughness: 0.74, ns: 0.8 }));
  if (!mats.carcass) mat('carcass', rubber({ color: '#29292a', roughness: 0.95 }));
  if (changed('tire', tk)) { const o = buildTire(P, D, Q); put('tread', G.tire, o.tread, mats.tread); put('wall', G.tire, o.wall, mats.wall); put('carcass', G.tire, o.carcass, mats.carcass); }
  // brakes
  if (changed('mrot', P.rmat, X.ri, X.Rr)) mat('disc', rotorMat(P.rmat, X.ri, X.Rr));
  if (changed('mhat', slotKey('hatM'), P.hatC)) mat('hat', surf('hatM'));
  if (!mats.core) { mat('core', plain('#4a4543', 0.6, 0.75)); mat('bob', plain('#c4c6c8', 1, 0.25)); mat('steel', plain('#a9abad', 1, 0.36)); mat('iron', plain('#55585b', 0.6, 0.62)); mat('shield', plain('#7d8083', 0.9, 0.5)); mat('pad', plain('#1d1d1f', 0.3, 0.6)); mat('lining', plain('#4c4642', 0.25, 0.85)); mat('pins', plain('#c9cbcd', 1, 0.24)); mat('rubber', plain('#141415', 0, 0.75)); mat('bracket', plain('#6a6d6f', 0.7, 0.55)); }
  const xr = [X.Rr, X.ri, X.rhat, X.T, X.hatH, lod, P.surf];
  if (changed('rotor', xr, ...pick('vane', 'slots', 'hole', 'edge', 'hatType'))) { const o = buildRotor(P, D, X); for (const k of ['disc', 'hat', 'core', 'bob']) put(k, G.rotor, o[k], mats[k]); }
  if (changed('mcal', slotKey('calM'), P.calC, P.calG)) { mat('body', surf('calM')); keys.twin = ''; }
  if (changed('cal', xr, P.cal, P.padw, P.surf)) { const o = X.drum ? {} : buildCaliper(P, D, X); info.logo = o.logoAspect; for (const k of ['body', 'pad', 'lining', 'pins', 'rubber', 'bracket', 'logo']) put(k, G.caliper, o[k], mats[k] || mats.body, false); if (parts.logo) parts.logo.castShadow = false; keys.logo = ''; keys.twin = ''; }
  const flip = Math.sin(P.pos * Math.PI / 180) < -0.2;
  if (parts.logo && changed('logo', P.calText, P.calTC, info.logo, fontsReady, flip)) { const t = labelTexture(P.calText.toUpperCase(), P.calTC, info.logo); if (flip) { t.center.set(0.5, 0.5); t.rotation = Math.PI; } mat('logo', new THREE.MeshPhysicalMaterial({ map: t, transparent: true, roughness: 0.4, clearcoat: 1, polygonOffset: true, polygonOffsetFactor: -2 })); keys.twin = ''; }
  if (changed('twin', P.twin, P.calC, P.calG, P.cal, xr)) { cal2.clear(); if (P.twin) for (const m of G.caliper.children) if (m !== cal2) cal2.add(m.clone()); G.caliper.add(cal2); cal2.rotation.z = Math.PI; }
  if (changed('hub', xr, X.rin, X.La, D.lugR, D.cl, D.truck, ...pick('lugs', 'pos', 'twin', 'shield'))) { const o = buildHub(P, D, X); put('steel', G.studs, o.steel, mats.steel); put('iron', G.hub, o.iron, mats.iron); put('shield', G.hub, o.shield, mats.shield); }
  info.gap = gap; shared.heat.value = P.heat / 100; shared.grime.value = P.grime / 100; shared.tile.value = P.tex / 285; shared.spoke.value.set(Math.max(3, Math.round(P.N)), D.rh / 1000, D.rr / 1000, P.tw * Math.PI / 180); trim(SLOTS.map(k => P[k]));
  place(); stats();
}

const SLOTS = ['face', 'side', 'underF', 'lipF', 'barF', 'nutM', 'hatM', 'calM'];
function place() {
  const defl = D.H * P.press / 100 * 0.62, g = (D.R - defl) / 1000, cz = X.cz / 1000, w = D.W / 1000, e = explode;
  root.position.y = lerp(g, D.R / 1000 + 0.02, e); shared.squash.value.set(lerp(g, D.R / 1000, Math.min(e * 4, 1)), -Math.PI / 2 - spin, D.R / 1000, D.seat / 1000);
  for (const n of ['hub', 'studs', 'rotor', 'caliper']) G[n].position.set(0, 0, cz);
  const a = P.pos * Math.PI / 180, out = 0.13 * e; G.caliper.rotation.z = a; G.caliper.position.x += Math.cos(a) * out; G.caliper.position.y += Math.sin(a) * out; if (P.twin) cal2.position.x = -out * 2 * 0;
  G.hub.position.z -= 0.16 * e; G.studs.position.z -= 0.1 * e; G.rim.position.z = (w * 1.25 + 0.06) * e; G.nuts.position.z = (w * 1.25 + 0.17) * e; G.tire.position.z = (w * 2.6 + 0.3) * e;
  for (const n of ['studs', 'rotor', 'rim', 'nuts', 'tire']) G[n].rotation.z = spin;
  for (const [n, k] of [['tire', 'tire'], ['rim', 'rim'], ['nuts', 'rim'], ['rotor', 'rotor'], ['caliper', 'caliper'], ['hub', 'hub'], ['studs', 'hub']]) G[n].visible = show[k];
  const s = D.R / 1000; blob.scale.set(s * 1.5, w * 1.9 + s * 0.2, 1); blob.position.z = lerp(0, G.tire.position.z, e); blob.visible = show.tire; blob.material.opacity = 1 - e * 0.5;
  key.target.position.set(0, s, e * w); const L = 2.4 + s * 2 + e; key.position.set(-L * 0.55, s + L, L * 0.95 + e * w); const c = key.shadow.camera, q = s * 1.7 + e * 0.9; c.left = c.bottom = -q; c.right = c.top = q; c.near = 0.1; c.far = L * 3.4; c.updateProjectionMatrix();
  dirty = true;
}

function stats() {
  let t = 0; root.traverse(o => { if (o.isMesh) t += o.geometry.index.count / 3; }); info.tris = t;
  $('spec').textContent = `${tireSize(P)} on ${P.dia}×${P.width}, ET ${P.et}`;
  const od = D.R * 2, box = $('facts'); if (!box) return;
  const f = [[`${Math.round(od)} mm`, `Tire diameter (${(od / 25.4).toFixed(1)} in)`], [Math.round(1e6 / (Math.PI * od * 0.97)), 'Turns per km'], [X.drum ? 'Drum' : `${X.dia} mm`, X.drum ? `${P.rotor} mm brake` : `Rotor, ${X.max} mm fits`], [X.drum ? 'Clear' : `${Math.max(0, Math.round(info.gap))} mm`, 'Caliper to spoke'], [t > 1e6 ? (t / 1e6).toFixed(2) + ' M' : Math.round(t / 1000) + ' k', 'Triangles']];
  box.innerHTML = f.map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`).join('');
  const w = []; if (!X.fits) w.push(`The rotor and caliper are too tall for a ${P.dia} in barrel. Turn on auto-fit or go down to ${X.max} mm.`); if (info.gap < 0) w.push('The caliper touches the spokes. Lower the offset, deepen the hat or add concave.');
  if (P.sec < P.width * 25.4 * 0.86) w.push('Stretched fit: the tire is narrower than makers allow for this rim.');
  $('warn').textContent = w.join(' ');
}

// ---------- camera ----------
const VIEWS = [[0.62, 0.2, 1], [0, 0.02, 1], [-0.75, 0.12, 0.62], [1, 0.16, 0.12], [0.55, 0.3, -1], [0.3, 0.05, 0.6]]; let view = 0, fly = null;
function aim(k, now) {
  const [x, y, z] = VIEWS[k], s = D.R / 1000, e = explodeTo, w = D.W / 1000, close = k === 5, span = close ? s * 0.62 : s * 1.3 + e * w * 1.5, asp = stage.clientWidth / Math.max(stage.clientHeight - 60, 100);
  const t = new THREE.Vector3(close ? s * 0.18 : 0, close ? s * 1.08 : s * 0.97, e * (w * 1.45 + 0.12)), d = span / Math.tan(cam.fov * Math.PI / 360) / Math.min(asp * 0.94, 1), p = new THREE.Vector3(x + (e && !k ? 0.9 : 0), y, z).normalize().multiplyScalar(d).add(t);
  if (now || still) { cam.position.copy(p); orbit.target.copy(t); fly = null; } else fly = { p0: cam.position.clone(), t0: orbit.target.clone(), p, t, k: 0 }; dirty = true;
}
orbit.addEventListener('change', () => (dirty = true)); orbit.addEventListener('start', () => (fly = null));

// ---------- loop ----------
let dirty = true, need = true, last = 0, fontsReady = 0, failed = false;
const later = () => { need = true; };
function frame(t) {
  requestAnimationFrame(frame); const dt = Math.min((t - last) / 1000, 0.05); last = t;
  if (need) { need = false; try { build(); failed = false; } catch (e) { if (!failed) console.error(e); failed = true; } }
  if (explode !== explodeTo) { const d = explodeTo - explode; explode = still || Math.abs(d) < 0.002 ? explodeTo : explode + d * Math.min(dt * 7, 1); place(); }
  if (spinning) { spin = (spin - P.speed / 3.6 / (D.R / 1000) * dt) % TAU; place(); }
  if (fly) { fly.k = Math.min(fly.k + dt * 1.7, 1); const q = 1 - (1 - fly.k) ** 3; cam.position.lerpVectors(fly.p0, fly.p, q); orbit.target.lerpVectors(fly.t0, fly.t, q); if (fly.k === 1) fly = null; dirty = true; }
  orbit.update(); if (dirty) { dirty = false; R3.render(scene, cam); }
}
function size() { const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return; R3.setSize(w, h, false); cam.aspect = w / h; cam.setViewOffset(w, h, w > 620 ? 22 : 24, w > 620 ? -8 : 6, w, h); cam.updateProjectionMatrix(); dirty = true; }
function paint() {
  const c = new THREE.Color(P.bg), k = document.createElement('canvas'); k.width = k.height = 256; const x = k.getContext('2d'), g = x.createRadialGradient(118, 105, 10, 128, 128, 200), l = c.clone().lerp(new THREE.Color('#fff'), 0.16), d = c.clone().multiplyScalar(0.72);
  g.addColorStop(0, l.getStyle()); g.addColorStop(0.45, c.getStyle()); g.addColorStop(1, d.getStyle()); x.fillStyle = g; x.fillRect(0, 0, 256, 256); scene.background?.dispose?.(); const t = new THREE.CanvasTexture(k); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; document.documentElement.style.setProperty('--wall', P.bg); document.documentElement.style.setProperty('--on', lum > 0.16 ? '#16150f' : '#ffffff'); dirty = true;
}
function light() { scene.environment?.dispose(); scene.environment = makeEnv(R3, P.light); key.intensity = LIGHTS[P.light].key; dirty = true; }

// ---------- panel ----------
const TABS = { builds: 'Builds', rim: 'Rim', tire: 'Tire', rotor: 'Rotor', caliper: 'Caliper', scene: 'View' };
const save = () => store.set(':now', P);
const snap = () => { past.push(JSON.stringify(P)); if (past.length > 60) past.shift(); };
let held = null; // one undo step per slider drag
function set(o, redraw) { preset = -1; if (!redraw || held === null) { if (held === null) snap(); } Object.assign(P, o); later(); save(); if (redraw && !slot) panel(); names(); }
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const rng = (k, label, a, b, st, unit = '') => `<div class="row"><label for="f-${k}">${label}</label><span class="val" id="v-${k}"></span><input type="range" id="f-${k}" data-k="${k}" data-u="${unit}" min="${a}" max="${b}" step="${st}" value="${P[k]}"></div>`;
const chips = (k, list) => `<div class="chips" role="group">${list.map(([v, n]) => `<button data-set="${k}" data-v="${esc(JSON.stringify(v))}" aria-pressed="${P[k] === v}">${n}</button>`).join('')}</div>`;
const sub = s => `<p class="sub">${s}</p>`;
const libBtn = k => `<div class="chips"><button class="act lib1" data-lib="${k}">${isLib(P[k]) ? `<i data-mat="${esc(P[k].slice(3))}"></i>${esc(libFinish(P[k]).name)}` : 'Open material library'}</button>${COLOR[k] && P[k] ? `<button data-set="${k}" data-v="&quot;&quot;">Back to plain color</button>` : ''}</div>`;
const swf = (k, extra = true) => `<div class="sw" role="group">${Object.entries(FIN).map(([id, f]) => `<button data-set="${k}" data-v="${esc(JSON.stringify(id))}" aria-label="${f.name}" title="${f.name}" aria-pressed="${P[k] === id}" style="background:${f.k === 2 ? 'repeating-linear-gradient(45deg,#2b2d30 0 4px,#4a4d52 4px 8px)' : f.m > 0.8 ? `linear-gradient(135deg,#fff,${f.c} 45%,#333 130%)` : f.c}"></button>`).join('')}${extra ? `<button data-set="${k}" data-v="&quot;custom&quot;" aria-label="Custom paint" title="Custom paint" aria-pressed="${P[k] === 'custom'}" style="background:conic-gradient(#e2521d,#e8b400,#17a05a,#1c5fc8,#7a2bd0,#e2521d)"></button>` : ''}<span>${esc(P[k] === 'custom' ? 'Custom paint' : FIN[P[k]]?.name || '')}</span></div>${libBtn(k)}`;
const swc = (k, list) => `<div class="sw" role="group">${list.map(c => `<button data-set="${k}" data-v="${esc(JSON.stringify(c))}" aria-label="${c}" aria-pressed="${P[k].toLowerCase() === c}" style="background:${c}"></button>`).join('')}<input type="color" id="f-${k}" data-k="${k}" value="${P[k]}" aria-label="Pick any color"></div>`;
const txt = (k, label, n = 18) => `<div class="txt"><label for="f-${k}">${label}</label><input id="f-${k}" data-k="${k}" maxlength="${n}" value="${esc(P[k])}" autocomplete="off"></div>`;
const tiled = (k, list, img) => `<div class="lib">${Object.entries(list).map(([id, s]) => `<button data-pick="${k}" data-v="${id}" aria-pressed="${P[k] === id}">${img ? `<i data-th="${img}" data-id="${id}"></i>` : ''}${s.name || s}</button>`).join('')}</div>`;

const thumbs = {};
function thumb(id, n, f) { if (thumbs[id]) return thumbs[id]; const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'), I = x.createImageData(n, n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) I.data[(j * n + i) * 4 + 3] = 255 * clamp(f((i + 0.5) / n * 2 - 1, 1 - (j + 0.5) / n * 2)); x.putImageData(I, 0, 0); return (thumbs[id] = c.toDataURL()); }
const rimThumb = id => {
  const p = { ...DEFAULTS, ...styled(id), style: id, dia: 19, width: 8, lugs: 5 }, d = dims(p), px = d.seat / 52, S = STYLES[id];
  if (S.wire) return thumb('r' + id, 92, (x, y) => { const r = Math.hypot(x, y) * d.seat * 1.12, a = Math.atan2(y, x); if (r > d.seat * 0.93) return r < d.seat * 1.08 ? 1 : 0; if (r < 52) return 1; let q = 99; for (const s of [-1, 1]) { const o = a + s * 0.7 * (1 - r / d.seat), k = TAU / 16; q = Math.min(q, Math.abs(o - Math.round(o / k) * k) * r); } return (4 - q) / px + 0.5; });
  const g = design(p, d); return thumb('r' + id, 92, (x, y) => { const X = x * d.seat * 1.12, Y = y * d.seat * 1.12, r = Math.hypot(X, Y); if (r > d.rr - 2) return (d.seat * 1.08 - r) / px; if (r < d.rh) { const a = Math.atan2(Y, X), k = TAU / 5, b = a - Math.round(a / k) * k; return Math.min(r - 26, Math.hypot(r * Math.cos(b) - d.lugR, r * Math.sin(b)) - 11) / px; } return g.sdf(X, Y) / px + 0.4; });
};
const treadThumb = id => { const T = TREADS[id], c = { T, L: T.L * (T.L > 100 ? 1 : 1), S: 100 }, f = field(c), k = Math.max(105, T.L * 0.9); return thumb('t' + id, 92, (x, y) => { let q = 0; for (const [a, b] of [[-0.004, 0], [0.004, 0.004], [0, -0.004]]) q += clamp(f((y + a) * k + 500 * T.L, (x + b) * 108) / 1.6 + 0.5); return q / 3; }); };

// thumbnails are drawn a few at a time so the panel opens at once
let thumbRun = 0;
function fillThumbs() {
  const run = ++thumbRun, q = [...$('body').querySelectorAll('i[data-th]')], put = i => i.style.setProperty('--m', `url(${(i.dataset.th === 'rim' ? rimThumb : treadThumb)(i.dataset.id)})`);
  const go = () => { if (run !== thumbRun) return; const t = performance.now(); while (q.length && performance.now() - t < 9) put(q.shift()); if (q.length) requestAnimationFrame(go); }; go();
  const mats = [...$('body').querySelectorAll('i[data-mat]')]; if (!mats.length) return;
  const show = i => preview(i.dataset.mat, () => i.isConnected).then(u => { if (u) i.style.backgroundImage = `url(${u})`; }), io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); show(e.target); } }, { root: $('body'), rootMargin: '120px' });
  if (lib.ready) for (const i of mats) io.observe(i);
}
// ---- material library sheet ----
const SLOT_NAME = { face: 'Face', side: 'Pockets, sides and back', underF: 'Second layer', lipF: 'Lip', barF: 'Barrel', nutM: 'Nuts and cap', hatM: 'Rotor hat', calM: 'Caliper' };
let slot = null, mGroup = TOP, mQuery = '', mShown = 60;
const matHits = () => { const q = mQuery.trim().toLowerCase(); return q ? matList().filter(m => (m.name + ' ' + m.group).toLowerCase().includes(q)) : inGroup(mGroup); };
function matGrid() {
  const g = $('mgrid'); if (!g) return; const l = matHits();
  g.innerHTML = l.slice(0, mShown).map(m => `<button data-pm="${esc(m.id)}" aria-pressed="${P[slot] === 'mk:' + m.id}"><i class="ball" data-mat="${esc(m.id)}" style="background-color:${esc(m.color)}"></i>${esc(m.name)}</button>`).join('') || '<p>Nothing by that name. Try a color, a metal or a finish.</p>';
  $('mmore').hidden = l.length <= mShown; $('mcount').textContent = mQuery ? `${l.length} found` : `${l.length} in this group, ${matList().length} in all`; fillThumbs();
}
function sheet() {
  $('body').innerHTML = `<div class="mhead"><button class="act" id="mback">Back</button><h2>${SLOT_NAME[slot]}</h2></div>` + (lib.ready ? `<div class="txt"><label for="msearch">Search</label><input id="msearch" value="${esc(mQuery)}" placeholder="chrome, camo, wood" autocomplete="off"></div><div class="txt"><label for="mgroup">Group</label><select id="mgroup">${matGroups().map(g => `<option${g === mGroup ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select></div>${rng('tex', 'Pattern size', 20, 300, 5, ' %')}<p class="sub" id="mcount"></p><div class="lib" id="mgrid"></div><div class="chips"><button class="act" id="mmore">Show more</button></div>` : '<p>Loading the material library</p>');
  for (const x of $('body').querySelectorAll('input[type=range]')) fill(x); if (lib.ready) matGrid(); else loadKit().catch(() => { if (slot) $('body').insertAdjacentHTML('beforeend', '<p class="warn">The library did not load. Check the connection and open it again.</p>'); });
}
lib.onChange = () => { later(); if (slot && lib.ready && !$('mgrid')) sheet(); else if (!slot && !held && document.activeElement?.tagName !== 'INPUT' && $('body').querySelector('.lib1 i:not([style])')) panel(); names(); };

let family = 'All';
function panel() {
  if (slot) return sheet();
  const b = $('body'), y = b.scrollTop; let h = '';
  if (tab === 'builds') {
    const mine = store.get(':saved', []);
    h = `<div class="lib">${PRESETS.map((p, i) => `<button data-preset="${i}" aria-pressed="${i === preset}"><i data-th="rim" data-id="${p.p.style || 'twin'}"></i>${p.name}</button>`).join('')}</div>
    <h2>Fit check</h2><div class="facts" id="facts"></div><p class="warn" id="warn"></p>
    <h2>Save and export</h2><div class="chips"><button class="act main" id="x-glb">Save 3D model</button><button class="act" id="x-pic">Save picture</button><button class="act" id="x-keep">Keep this build</button><button class="act" id="x-copy">Copy recipe</button><button class="act" id="x-paste">Load recipe</button></div>
    <div class="txt" id="pasterow" hidden><label for="paste">Recipe</label><input id="paste" placeholder="Paste a recipe, then press Enter" autocomplete="off"></div><p id="note" role="status"></p>
    ${mine.map((m, i) => `<div class="saved"><button class="act" data-mine="${i}">${esc(m.name)}</button><button class="act" data-drop="${i}" aria-label="Delete ${esc(m.name)}">Delete</button></div>`).join('')}`;
  }
  if (tab === 'rim') h = `<h2>Design</h2>${`<div class="chips">${['All', ...Object.keys(FAMILY)].map(f => `<button data-fam="${f}" aria-pressed="${family === f}">${f}</button>`).join('')}</div>`}${tiled('style', family === 'All' ? STYLES : Object.fromEntries(FAMILY[family].map(k => [k, STYLES[k]])), 'rim')}
    <h2>Spokes</h2>${P.style === 'wire' ? rng('N', 'Wire count', 24, 96, 4) + rng('w', 'Wire thickness', 10, 80, 1, ' %') : rng('N', 'Count', 3, 30, 1) + rng('w', STYLES[P.style].h ? 'Window or web size' : 'Width', 8, 90, 1, ' %') + rng('tp', 'Width at the rim', 25, 200, 1, ' %') + rng('tw', 'Twist', -90, 90, 1, '°') + rng('fil', 'Fillet', 2, 40, 1, ' mm') + rng('cv', 'Concave', -80, 100, 1, ' %') + rng('be', 'Edge radius', 0.6, 5, 0.2, ' mm')
      + sub('Spoke section') + chips('xs', [['flat', 'Flat'], ['crown', 'Crowned'], ['ridge', 'Knife edge'], ['groove', 'Stepped edge'], ['fan', 'Fan'], ['stamp', 'Stamped']]) + rng('cr', 'Section depth', 0, 18, 0.5, ' mm') + rng('pk', 'Milled pocket', 0, 12, 0.5, ' mm') + rng('wall', 'Pocket wall', 2, 12, 0.5, ' mm') + `<h2>Second layer</h2>` + chips('under', [['none', 'None'], ['single', 'Thin spokes'], ['fine', 'Fine spokes'], ['cross', 'Lattice']]) + (P.under !== 'none' ? rng('underD', 'Set back', 8, 40, 1, ' mm') + sub('Second layer finish') + swf('underF') : '')}
    <h2>Size and fitment</h2>${rng('dia', 'Diameter', 13, 26, 0.5, ' in')}${rng('width', 'Width', 4, 14, 0.25, ' in')}${rng('et', 'Offset', -60, 150, 1, ' mm')}${rng('lip', 'Lip depth', 2, 140, 1, ' mm')}${rng('hubT', 'Hub thickness', 18, 70, 1, ' mm')}${rng('ring', 'Outer ring', 6, 40, 1, ' mm')}
    <h2>Hub and hardware</h2>${sub('Lugs')}${chips('lugs', [[1, 'Center lock'], [3, '3'], [4, '4'], [5, '5'], [6, '6'], [8, '8'], [10, '10']])}${D.cl ? '' : rng('pcd', 'Lug circle', 98, 290, 0.1, ' mm')}${sub('Center cap')}${chips('cap', [['flush', 'Flush'], ['dome', 'Domed'], ['spinner', 'Knock-off'], ['open', 'Open']])}${txt('capText', 'Cap letters', 4)}${sub('Nuts and cap')}${swc('nutC', ['#8d9094', '#17181a', '#c99a3b', '#c8161d', '#1c5fc8', '#7a2bd0'])}${libBtn('nutM')}
    ${rng('bolts', 'Rim bolts', 0, 48, 2)}${chips('bead', [[false, 'Plain lip'], [true, 'Beadlock ring']])}
    <h2>Finish</h2>${sub('Face')}${swf('face')}${sub('Pockets, sides and back')}${swf('side')}${sub('Lip')}${swf('lipF')}${sub('Barrel')}${swf('barF')}${[P.face, P.side, P.lipF, P.barF, P.underF].includes('custom') ? sub('Custom paint color') + swc('custom', ['#e2521d', '#e8b400', '#17a05a', '#7a2bd0', '#e36aa0']) : ''}${sub('Lip pinstripe')}${chips('pin', [[false, 'Off'], [true, 'On']])}${P.pin ? swc('pinC', ['#c8161d', '#e8b400', '#1c5fc8', '#17a05a', '#ffffff', '#17181a']) : ''}${rng('grime', 'Road grime', 0, 100, 1, ' %')}`;
  if (tab === 'tire') h = `<h2>Tread</h2>${tiled('tread', TREADS, 'tread')}
    <h2>Size</h2>${rng('sec', 'Section width', 105, 405, 5, ' mm')}${rng('asp', 'Sidewall height', 20, 100, 5, ' %')}${rng('td', 'Tread depth', 1, 36, 0.5, ' mm')}${rng('crown', 'Crown roundness', 0, 150, 5, ' %')}${rng('press', 'Load on the tire', 0, 100, 1, ' %')}
    <h2>Sidewall</h2>${txt('brand', 'Brand')}${txt('model', 'Model')}${sub('Lettering')}${chips('letter', [['black', 'Raised black'], ['white', 'White'], ['outline', 'White outline'], ['yellow', 'Yellow'], ['red', 'Red']])}${rng('letterSize', 'Letter size', 50, 130, 5, ' %')}${sub('Band')}${chips('stripe', [['none', 'None'], ['whitewall', 'Whitewall'], ['thin', 'Thin white'], ['red', 'Red line'], ['blue', 'Blue line'], ['yellow', 'Yellow line']])}`;
  if (tab === 'rotor') h = `<h2>Rotor type</h2>${chips('surf', Object.entries(SURF))}
    ${X.drum ? rng('rotor', 'Drum diameter', 180, 440, 2, ' mm') : `${rng('slots', 'Slots or hole rows', 4, 24, 1)}${rng('hole', 'Hole size', 3, 12, 0.5, ' mm')}${sub('Outer edge')}${chips('edge', [['round', 'Round'], ['wave', 'Wave']])}
    <h2>Size</h2>${chips('fit', [[true, 'Auto-fit to the rim'], [false, 'Free size']])}${rng('rotor', 'Diameter', 200, 480, 2, ' mm')}${rng('thick', 'Thickness', 8, 48, 1, ' mm')}${rng('ringH', 'Swept band', 30, 90, 1, ' mm')}
    <h2>Vents</h2>${chips('vane', Object.entries(VANE))}<h2>Material</h2>${chips('rmat', [['iron', 'Cast iron'], ['ceramic', 'Carbon ceramic']])}${rng('heat', 'Brake heat', 0, 100, 1, ' %')}`}
    <h2>Hat</h2>${X.drum ? '' : chips('hatType', [['float', 'Two-piece floating'], ['one', 'One-piece']])}${rng('hat', 'Hat depth', 25, 130, 1, ' mm')}${swc('hatC', ['#17181a', '#8d9094', '#c99a3b', '#c8161d', '#1c5fc8', '#5c5e60'])}${libBtn('hatM')}${sub('Dust shield')}${chips('shield', [[false, 'Off'], [true, 'On']])}`;
  if (tab === 'caliper') h = X.drum ? `<h2>Drum brake fitted</h2><p>A drum has its shoes inside, so there is no caliper to shape. Pick any other rotor type to bring it back.</p><div class="chips"><button class="act main" data-set="surf" data-v="&quot;both&quot;">Fit a disc brake</button></div>` : `<h2>Caliper type</h2>${chips('cal', Object.entries(CAL).map(([k, c]) => [k, c.name]))}${rng('pos', 'Position on the hub', 0, 359, 1, '°')}${chips('twin', [[false, 'One caliper'], [true, 'Two calipers']])}
    <h2>Color</h2>${swc('calC', ['#c8161d', '#e8b400', '#1c5fc8', '#17a05a', '#e2521d', '#7a2bd0', '#17181a', '#8d9094', '#eceae4'])}${chips('calG', [[true, 'Gloss paint'], [false, 'Cast or anodized']])}${libBtn('calM')}
    <h2>Logo</h2>${txt('calText', 'Lettering')}${swc('calTC', ['#ffffff', '#16150f', '#c8161d', '#e8b400'])}<h2>Pads</h2>${rng('padw', 'Pad life', 0, 100, 1, ' %')}`;
  if (tab === 'scene') h = `<h2>Show</h2><div class="chips">${Object.entries({ tire: 'Tire', rim: 'Rim', rotor: 'Rotor', caliper: 'Caliper', hub: 'Hub' }).map(([k, n]) => `<button data-show="${k}" aria-pressed="${show[k]}">${n}</button>`).join('')}<button id="x-wire" aria-pressed="${wire}">Wireframe</button></div>
    <h2>Mesh detail</h2>${chips('lod', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])}<div class="facts" id="facts"></div><p class="warn" id="warn"></p>
    <h2>Spin speed</h2>${rng('speed', 'Road speed', 1, 120, 1, ' km/h')}<h2>Lighting</h2>${chips('light', Object.entries(LIGHTS).map(([k, l]) => [k, l.name]))}<h2>Backdrop</h2>${swc('bg', ['#f0b91c', '#d9632a', '#7f1d2b', '#4c7fb0', '#7fb3a8', '#e8e4da', '#2b2b2c'])}`;
  b.innerHTML = h; b.scrollTop = y; fillThumbs(); for (const r of b.querySelectorAll('input[type=range]')) fill(r); stats();
}
function fill(r) { $('v-' + r.dataset.k).textContent = (+r.value).toLocaleString('en-US', { maximumFractionDigits: 2 }) + r.dataset.u; r.style.setProperty('--f', (r.value - r.min) / (r.max - r.min) * 100 + '%'); }
function go(t) { slot = null; tab = t; for (const b of $('tabs').querySelectorAll('[role=tab]')) b.setAttribute('aria-selected', b.dataset.t === t); $('body').scrollTop = 0; panel(); names(); }
$('tabs').innerHTML = Object.entries(TABS).map(([k, n]) => `<button role="tab" data-t="${k}" id="tab-${k}">${n}</button>`).join('') + '<button id="fold" aria-label="Hide or show controls">▾</button>';
$('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'fold') { const s = $('panel').classList.toggle('shut'); b.textContent = s ? '▴' : '▾'; aimSoon(); return; } if ($('panel').classList.contains('shut')) $('fold').click(); go(b.dataset.t); if (b.dataset.t === 'caliper' || b.dataset.t === 'rotor') { /* keep the camera where the user left it */ } };
const aimSoon = () => requestAnimationFrame(() => { size(); aim(view); });

// the stepper on the stage follows the open tab
const STEP = { builds: ['Build', () => PRESETS.map((p, i) => [i, p.name]), () => preset, i => load(i)], rim: ['Rim', () => Object.entries(STYLES).map(([k, s]) => [k, s.name]), () => P.style, k => pickOne('style', k)], tire: ['Tread', () => Object.entries(TREADS).map(([k, s]) => [k, s.name]), () => P.tread, k => pickOne('tread', k)], rotor: ['Rotor', () => Object.entries(SURF), () => P.surf, k => set({ surf: k }, true)], caliper: ['Caliper', () => Object.entries(CAL).map(([k, s]) => [k, s.name]), () => P.cal, k => set(X.drum ? { cal: k, surf: 'both' } : { cal: k }, true)] };
STEP.scene = STEP.builds;
const matStep = () => ['Material', () => matHits().map(m => ['mk:' + m.id, m.name]), () => P[slot], v => { set({ [slot]: v }); for (const q of $('mgrid')?.children || []) q.setAttribute('aria-pressed', 'mk:' + q.dataset.pm === v); }];
const stepper = () => (slot && lib.ready ? matStep() : tab === 'rim' && family !== 'All' ? [0, () => FAMILY[family].map(k => [k, STYLES[k].name]), STEP.rim[2], STEP.rim[3]] : STEP[tab]);
function names() { for (const q of $('body').querySelectorAll('[data-preset]')) q.setAttribute('aria-pressed', +q.dataset.preset === preset); const s = stepper(), l = s[1](), f = l.find(q => q[0] === s[2]()); $('stepname').textContent = f ? f[1] : slot ? 'Pick a material' : tab === 'rim' ? STYLES[P.style].name : 'Custom build'; }
const step = d => { const s = stepper(), l = s[1](), i = l.findIndex(q => q[0] === s[2]()); if (l.length) s[3](l[i < 0 ? 0 : (i + d + l.length) % l.length][0]); };
$('prev').onclick = () => step(-1); $('next').onclick = () => step(1);

function pickOne(k, v) {
  if (k === 'style') set({ style: v, ...styled(v), ...(P.pk > 0 && !STYLES[v].wire ? { pk: P.pk } : {}) }, true);
  else set({ tread: v, td: TREADS[v].dep }, true);
}
const refit = () => { const r = D.R; return () => { if (Math.abs(D.R - r) > 8) aim(view); }; };
function load(i) { snap(); const f = refit(); preset = i; P = make(PRESETS[i].p); need = false; build(); paint(); f(); save(); panel(); names(); }
function restore(q) { const f = refit(), l = P.light; P = { ...P, ...q }; preset = -1; need = false; build(); paint(); if (l !== P.light) light(); f(); save(); panel(); names(); }
const SHOW = ['paint.chameleon', 'paint.candy', 'plastic.forged_carbon', 'plastic.carbon', 'metal.titanium_anodized', 'metal.heat_tint', 'metal.rose_gold', 'metal.black_chrome', 'metal.damascus', 'metal.titanium', 'metal.copper', 'car.white_pearl', 'car.racing_green', 'paint.pearlescent', 'paint.powder_coat', 'metal.bronze', 'car.alloy', 'metal.brass_brushed', 'special.beetle', 'paint.hammered', 'plastic.kevlar', 'metal.stainless_satin'];
function shuffle() {
  const was = P; snap(); const r = a => a[Math.floor(Math.random() * a.length)], n = (a, b, s = 1) => Math.round((a + Math.random() * (b - a)) / s) * s, f = refit();
  const style = r(Object.keys(STYLES).filter(k => k !== 'wire' && k !== 'artil')), off = Math.random() < 0.22, s = styled(style), dia = off ? n(16, 18) : n(17, 22), width = off ? 9 : n(8, 11.5, 0.5), base = r(['silver', 'gun', 'gloss', 'satin', 'bronze', 'gold', 'white', 'hyper', 'red', 'blue', 'green', 'custom']), two = Math.random() < 0.4, lip = r(['turned', 'polish', base]);
  const tread = off ? r(['at', 'mud', 'rally']) : r(['sport', 'semi', 'wet', 'touring', 'slick']), hue = () => '#' + new THREE.Color().setHSL(Math.random(), 0.75, 0.42).getHexString(), cc = r(['#c8161d', '#e8b400', '#1c5fc8', '#17a05a', '#17181a', '#8d9094', hue()]);
  P = { ...make({ style, ...s, N: clamp(s.N + n(-2, 3), 3, 28), tp: clamp(s.tp + n(-20, 25), 25, 200), tw: s.tw || (Math.random() < 0.3 ? n(-40, 40) : 0), cv: s.cv + n(-10, 45), xs: Math.random() < 0.5 ? s.xs : r(['crown', 'ridge', 'groove', 'flat']), pk: two && !STYLES[style].h ? n(3, 8) : 0, wall: n(3, 6),
    dia, width, et: off ? n(-10, 25) : n(8, 42), lip: Math.random() < 0.3 ? n(25, 65) : n(3, 14), lugs: off ? 6 : r([5, 5, 5, 4, 1]), pcd: off ? 139.7 : 114.3, bolts: Math.random() < 0.25 ? 30 : 0, face: two ? 'turned' : base, side: base, lipF: lip, barF: base, custom: hue(), nutC: r(['#8d9094', '#17181a', '#c8161d', '#c99a3b']),
    tread, td: TREADS[tread].dep, sec: Math.round((off ? 285 : width * 27.5) / 10) * 10 + 5, asp: off ? n(65, 75, 5) : n(30, 45, 5), brand: r(RUBBER_BRANDS), letter: r(['black', 'black', 'white', 'outline', 'yellow']), stripe: r(['none', 'none', 'none', 'red', 'blue']), surf: r(['plain', 'drilled', 'slotted', 'both', 'hook', 'dimple']), edge: Math.random() < 0.2 ? 'wave' : 'round', vane: r(['straight', 'curved', 'pillar']), slots: n(8, 16), rmat: Math.random() < 0.25 ? 'ceramic' : 'iron', rotor: 420, hatType: r(['float', 'float', 'one']), cal: r(off ? ['slide2', 'four'] : ['four', 'six', 'eight', 'ten']), calC: cc, calTC: ['#e8b400', '#8d9094'].includes(cc) ? '#16150f' : '#ffffff', pos: r([20, 35, 145, 160]), bg: P.bg }) };
  P.calText = P.brand; P.under = !STYLES[style].h && Math.random() < 0.22 ? r(['single', 'fine', 'cross']) : 'none'; P.underF = r(['gun', 'bronze', 'turned', 'gold', 'red']); P.pin = Math.random() < 0.2; P.pinC = cc;
  if (Math.random() < 0.45) { const m = 'mk:' + r(SHOW); P.face = m; if (!two) P.side = m; } if (Math.random() < 0.2) P.calM = 'mk:' + r(SHOW);
  // on a part's own tab only that part changes
  const only = { rim: /^(style|N|w|tp|tw|fil|xs|cr|cv|pk|wall|be|lip|bolts|face|side|lipF|barF|custom|nutC|nutM|under|underD|underF|pin|pinC)$/, tire: /^(tread|td|letter|stripe|brand|model)$/, rotor: /^(surf|edge|vane|slots|rmat|hatType|hatC|hatM)$/, caliper: /^(cal|calC|calM|calG|calTC|pos)$/ }[tab];
  if (only) { const q = P; P = { ...was }; for (const k in q) if (only.test(k)) P[k] = q[k]; if (tab === 'caliper' && P.surf === 'drum') P.surf = 'both'; }
  preset = -1; need = false; build(); f(); save(); panel(); names();
}
$('t-mix').onclick = shuffle;
$('t-undo').onclick = () => { if (!past.length) return; const q = JSON.parse(past.pop()); restore(q); };
$('t-view').onclick = () => { view = (view + 1) % VIEWS.length; aim(view); };
$('t-explode').onclick = e => { explodeTo = explodeTo ? 0 : 1; e.currentTarget.setAttribute('aria-pressed', !!explodeTo); if (still) { explode = explodeTo; place(); } view = 0; aim(0); };
$('t-spin').onclick = e => { spinning = !spinning; e.currentTarget.setAttribute('aria-pressed', spinning); };
addEventListener('keydown', e => { if (/INPUT/.test(e.target.tagName)) return; if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); else if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); $('t-undo').click(); } });

const note = s => { const n = $('note'); if (n) n.textContent = s; };
$('body').addEventListener('pointerdown', e => { if (e.target.type === 'range') { snap(); held = e.target.dataset.k; } });
addEventListener('pointerup', () => setTimeout(() => (held = null))); addEventListener('pointercancel', () => (held = null));
let tw = 0;
$('body').addEventListener('input', e => {
  const t = e.target, k = t.dataset.k; if (t.id === 'msearch') { mQuery = t.value; mShown = 60; matGrid(); names(); } if (t.id === 'mgroup') { mGroup = t.value; mQuery = $('msearch').value = ''; mShown = 60; matGrid(); names(); } if (!k) return;
  if (t.type === 'range') { fill(t); const r0 = D.R; set({ [k]: +t.value }); if (['dia', 'sec', 'asp'].includes(k)) requestAnimationFrame(() => requestAnimationFrame(() => { const q = D.R / r0; if (q !== 1) { orbit.target.y *= q; cam.position.sub(orbit.target).multiplyScalar(q).add(orbit.target); } })); }
  else if (t.type === 'color') { set({ [k]: t.value }); if (k === 'bg') paint(); }
  else { clearTimeout(tw); tw = setTimeout(() => set({ [k]: t.value }), 220); }
});
$('body').addEventListener('keydown', e => { if (e.target.id === 'paste' && e.key === 'Enter') { try { const q = JSON.parse(e.target.value); if (!valid({ ...P, ...q })) throw 0; const ok = {}; for (const k in DEFAULTS) if (k in q && typeof q[k] === typeof DEFAULTS[k]) ok[k] = q[k]; for (const k of ['custom', 'nutC', 'hatC', 'calC', 'calTC', 'bg']) if (k in ok && !/^#[0-9a-f]{6}$/i.test(ok[k])) delete ok[k]; snap(); restore(ok); note('Recipe loaded.'); } catch { note('That text is not a wheel recipe. Copy one with Copy recipe and paste it whole.'); } } });
$('body').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.set) { const v = JSON.parse(d.v); preset = -1; set({ [d.set]: v }, true); need = false; build(); if (d.set === 'light') light(); if (d.set === 'bg') paint(); panel(); }
  else if (d.fam) { family = d.fam; panel(); names(); }
  else if (d.lib) { slot = d.lib; mShown = 60; mQuery = ''; $('body').scrollTop = 0; sheet(); names(); }
  else if (d.pm) { set({ [slot]: 'mk:' + d.pm }); for (const q of $('mgrid').children) q.setAttribute('aria-pressed', q === b); }
  else if (b.id === 'mback') { slot = null; panel(); names(); }
  else if (b.id === 'mmore') { mShown += 60; matGrid(); }
  else if (b.id === 'x-pic') picture(b);
  else if (d.pick) { preset = -1; pickOne(d.pick, d.v); }
  else if (d.preset) load(+d.preset);
  else if (d.show) { show[d.show] = !show[d.show]; b.setAttribute('aria-pressed', show[d.show]); place(); }
  else if (d.mine) { snap(); restore(store.get(':saved', [])[+d.mine].p); }
  else if (d.drop) { const l = store.get(':saved', []); l.splice(+d.drop, 1); store.set(':saved', l); panel(); }
  else if (b.id === 'x-wire') { wire = !wire; b.setAttribute('aria-pressed', wire); for (const m of Object.values(mats)) m.wireframe = wire; dirty = true; }
  else if (b.id === 'x-keep') { const l = store.get(':saved', []); l.unshift({ name: `${STYLES[P.style].name} ${P.dia} in, ${CAL[P.cal].name.toLowerCase()}`, p: { ...P } }); store.set(':saved', l.slice(0, 24)); panel(); note('Kept in this browser.'); }
  else if (b.id === 'x-copy') { try { await navigator.clipboard.writeText(JSON.stringify(P)); note('Recipe copied. Paste it into Load recipe on any device.'); } catch { $('pasterow').hidden = false; $('paste').value = JSON.stringify(P); $('paste').select(); note('Copy was blocked here, so the recipe is in the box above.'); } }
  else if (b.id === 'x-paste') { $('pasterow').hidden = false; $('paste').value = ''; $('paste').focus(); }
  else if (b.id === 'x-glb') exportModel(b);
});

// ---------- export ----------
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function zip(files) { // stored, no compression
  const out = [], dir = []; let at = 0; const enc = new TextEncoder();
  for (const [name, data] of files) { let c = ~0; for (let i = 0; i < data.length; i++) c = crcT[(c ^ data[i]) & 255] ^ (c >>> 8); c = ~c >>> 0; const nm = enc.encode(name), h = (sig, n) => { const v = new DataView(new ArrayBuffer(n)); v.setUint32(0, sig, true); return v; };
    const a = h(0x04034b50, 30); a.setUint16(4, 20, true); a.setUint16(12, 0x5c21, true); a.setUint32(14, c, true); a.setUint32(18, data.length, true); a.setUint32(22, data.length, true); a.setUint16(26, nm.length, true);
    const z = h(0x02014b50, 46); z.setUint16(4, 20, true); z.setUint16(6, 20, true); z.setUint16(14, 0x5c21, true); z.setUint32(16, c, true); z.setUint32(20, data.length, true); z.setUint32(24, data.length, true); z.setUint16(28, nm.length, true); z.setUint32(42, at, true);
    out.push(a, nm, data); dir.push(z, nm); at += 30 + nm.length + data.length; }
  const size = dir.reduce((s, q) => s + (q.byteLength ?? q.length), 0), v = new DataView(new ArrayBuffer(22)); v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true);
  return new Blob([...out, ...dir, v], { type: 'application/zip' });
}
// one finish of a mesh, with texture coordinates laid out the way the viewer's shader does it
function carve(g, part, t, turn) {
  const p = g.attributes.position.array, n = g.attributes.normal.array, mk = g.attributes.mask.array, ix = g.index.array, P1 = [], N1 = [], U = [], I = [], seen = new Map(), T = shared.tile.value, qx = t ? t.meters[0] * T : 1, qy = t ? t.meters[1] * T : 1, rep = Math.max(1, Math.round(1.13 / qx));
  for (let i = 0; i < ix.length; i += 3) {
    const v = [ix[i], ix[i + 1], ix[i + 2]]; if (part >= 0 && ((mk[v[0]] + mk[v[1]] + mk[v[2]]) / 3 > 0.5 ? 0 : 1) !== part) continue;
    const flat = Math.abs(n[v[0] * 3 + 2] + n[v[1] * 3 + 2] + n[v[2] * 3 + 2]) > 1.5, mode = !t ? 0 : flat ? (turn === 1 ? 1 : 2) : 3, a0 = Math.atan2(p[v[0] * 3 + 1], p[v[0] * 3]);
    for (const q of v) {
      const x = p[q * 3], y = p[q * 3 + 1], z = p[q * 3 + 2]; let w = 0, a = 0; if (mode === 1 || mode === 3) { a = Math.atan2(y, x); if (a - a0 > Math.PI) w = -1; if (a - a0 < -Math.PI) w = 1; a += w * TAU; }
      const k = q * 12 + mode * 3 + w + 1; let id = seen.get(k); if (id === undefined) { id = P1.length / 3; seen.set(k, id); P1.push(x, y, z); N1.push(n[q * 3], n[q * 3 + 1], n[q * 3 + 2]); if (t) mode === 2 ? U.push(x / qx, y / qy) : U.push(a / TAU * rep, (mode === 1 ? Math.hypot(x, y) : z) / qy); } I.push(id);
    }
  }
  if (!I.length) return null; const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(P1, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(N1, 3)); if (t) o.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); o.setIndex(I); return o;
}
async function glb() {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'), s = new THREE.Group(); s.name = 'wheel';
  const e0 = explode, s0 = spin; explode = 0; spin = 0; place();
  for (const [n, g] of Object.entries(G)) { if (!g.visible) continue; const o = new THREE.Group(); o.name = n; o.position.copy(g.position); o.rotation.copy(g.rotation); s.add(o);
    g.traverse(m => { if (!m.isMesh) return; const a = m.material, f = a.userData.fin, add = (q, k, n) => { const w = new THREE.Mesh(q, k); w.name = k.name = n; if (m.parent === cal2) w.rotation.z = Math.PI; w.position.copy(m.position); o.add(w); };
      if (f) { const two = JSON.stringify(f[0]) !== JSON.stringify(f[1]); for (const i of two ? [0, 1] : [0]) { const q = carve(m.geometry, two ? i : -1, a.userData.tiles[i], f[i].turn); if (!q) continue; const t = a.userData.tiles[i], k = new THREE.MeshStandardMaterial({ color: t ? '#fff' : f[i].c, metalness: t ? 1 : f[i].m, roughness: t ? 1 : f[i].r }); if (t) { k.map = t.color; k.normalMap = t.normal; k.roughnessMap = k.metalnessMap = k.aoMap = t.orm; } add(q, k, m.name + (i ? '-side' : '')); } return; }
      const q = m.geometry.clone(); q.deleteAttribute('mask'); const k = new THREE.MeshStandardMaterial({ color: a.color, metalness: a.metalness, roughness: a.roughness, map: a.map || null, normalMap: a.normalMap || null, transparent: a.transparent }); if (a.normalMap) k.normalScale.copy(a.normalScale); add(q, k, m.name); }); }
  explode = e0; spin = s0; place(); s.updateMatrixWorld(true);
  const buf = await new GLTFExporter().parseAsync(s, { binary: true, maxTextureSize: 2048 }); s.traverse(m => m.isMesh && m.geometry.dispose()); return new Uint8Array(buf);
}
let downloads; const dl = window.claude?.use ? window.claude.use('downloads').then(d => (downloads = d)).catch(() => null) : null;
async function send(name, blob, done) { // through Claude's save prompt, or a plain download on a normal site
  if (dl) { await dl; if (!downloads) { note('Saving files is not available in this view. Open the page on claude.ai to save.'); return; } await downloads.save({ filename: name, data: blob }); }
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9e3); }
  note(done);
}
async function picture(b) {
  b.disabled = true; try { const w = stage.clientWidth, h = stage.clientHeight, k = Math.min(2400 / Math.max(w, h), 4); R3.setPixelRatio(k); R3.setSize(w, h, false); R3.render(scene, cam); const blob = await new Promise(ok => R3.domElement.toBlob(ok, 'image/png')); R3.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); size(); await send(`wheel-${P.style}.png`, blob, 'Picture saved.'); }
  catch (e) { note(e?.code === 'declined' ? 'Save cancelled.' : 'The picture could not be saved here.'); } finally { b.disabled = false; }
}
async function exportModel(b) {
  b.disabled = true; note('Packing the model');
  try {
    const data = await glb(), name = `wheel-${P.style}-${String(P.dia).replace('.', '_')}in`, mb = (data.length / 1048576).toFixed(1);
    if (dl) { await dl; if (!downloads) { note('Saving files is not available in this view. Open the page on claude.ai to save the model.'); return; } await downloads.save({ filename: name + '.zip', data: zip([[name + '.glb', data], [name + '-recipe.json', new TextEncoder().encode(JSON.stringify(P, null, 1))]]) }); note(`Saved. The zip holds a ${mb} MB GLB in meters plus its recipe.`); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' })); a.download = name + '.glb'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9e3); note(`Saved a ${mb} MB GLB in meters.`); }
  } catch (e) { note(e?.code === 'declined' ? 'Save cancelled.' : 'The model could not be saved here. Try a lower mesh detail in View.'); console.warn(e); } finally { b.disabled = false; }
}

// ---------- start ----------
function start(s) {
  if (valid(s?.P)) P = { ...P, ...s.P }; if (TABS[s?.tab]) tab = s.tab;
  if (old && !s?.P) preset = PRESETS.findIndex(p => { const m = make(p.p); return Object.keys(m).every(k => m[k] === P[k] || k === 'hat' || k === 'lod' || k === 'light'); });
  build(); need = false; paint(); light(); size(); aim(0, true); go(tab); requestAnimationFrame(frame);
  new ResizeObserver(size).observe(stage);
  document.fonts?.load('italic 800 40px "Saira Semi Condensed"').then(() => { fontsReady = 1; keys.badge = ''; later(); }).catch(() => {});
}
window.claude?.hot?.snapshot?.(() => ({ P, tab }));
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
window.__wheel = { get P() { return P; }, set, load, restore, shuffle, info, PRESETS, aim, glb, stats: () => ({ D, X, Q, info }), go, explode(v) { explode = explodeTo = v; place(); }, G, render() { if (need) { need = false; build(); } R3.render(scene, cam); } };
