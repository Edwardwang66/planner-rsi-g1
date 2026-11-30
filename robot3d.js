/* 3D replay of logged whole-body motion (demo 1). The browser computes every body pose by forward kinematics from the
   logged pelvis pose and joint angles (data/motion/*.bin) on the decimated G1 model (data/robot/).
   Nothing is fetched until the section is within 600 px of the viewport. Then three.js and OrbitControls are imported
   from the jsDelivr CDN (the import map in index.html pins version 0.160.0), followed by the model and the motion data.
   If WebGL, the import or the data fail, the stage says so and links to the 2D replay. */

let THREE, OrbitControls, AX, qa, qb, vp, vone, vtmp;
window.__r3ok = true;   // read by the inline script after the module tag: if this module never ran, it replaces "Loading"

const root = document.getElementById('demo-3d');
const $ = s => root.querySelector(s);
const $$ = s => Array.from(root.querySelectorAll(s));
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const onMedia = (q, f) => { const m = matchMedia(q); if (m.addEventListener) m.addEventListener('change', f); else if (m.addListener) m.addListener(f); return m; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const list = xs => xs.length < 2 ? String(xs[0]) : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
const mb = b => (b >= 995e3 ? (b / 1e6).toFixed(1) : String(+(b / 1e6).toFixed(2))) + ' MB';
const wait = ms => new Promise(r => setTimeout(r, ms));

/* One automatic retry for a network error or a server error; a 404 fails at once. */
async function fetchOK(u) {
  for (let attempt = 0; ; attempt++) {
    let r;
    try { r = await fetch(u); } catch (e) { if (attempt) throw e; await wait(800); continue; }
    if (r.ok) return r;
    if (attempt || r.status < 500) throw new Error(u + ' ' + r.status);
    await wait(800);
  }
}
const getJSON = u => fetchOK(u).then(r => r.json());
const getBin = u => fetchOK(u).then(r => r.arrayBuffer());

const VAR = { frozen: '--arm-frozen', richer: '--arm-richer', A2: '--arm-richer', fixed_i0: '--arm-fixed', search: '--arm-search', vocab: '--arm-vocab' };
const ORDER = { frozen: 0, richer: 1, fixed_i0: 2, search: 3, A2: 0, vocab: 1 };
/* Second cue besides colour: the two learned-rule planners get dashed and dotted trails, swatches and number rings. */
const DASH = {
  fixed_i0: { dash: .14, gap: .09, css: '0 6px,transparent 6px 9px', border: 'dashed' },
  search: { dash: .03, gap: .07, css: '0 3px,transparent 3px 7px', border: 'dotted' }
};
const NOTE = {
  b1w07: 'Two ordered goals. Only the hand-written rules finish; the other three planners use all 24 selections without finishing.',
  b1w13: 'Two ordered goals. Three planners finish; the learned generation-0 rules use all 24 selections without finishing.',
  c2w01: 'Two ordered goals. With the two calibrated long options the robot finishes; with the base options it uses all 24 selections without finishing.',
  c2w06: 'Same comparison on another world: with the long options the robot finishes in 11 selections; with the base options it uses all 24 without finishing.'
};
const WORLD_NAME = { b1w07: 'b1w07 · feedback rules, 4 planners', b1w13: 'b1w13 · feedback rules, 4 planners', c2w01: 'c2w01 · long options vs base', c2w06: 'c2w06 · long options vs base' };
const TAIL = 3;       // seconds of replay kept after the last robot is held or has finished
const MAX_DT = .25;   // largest clock step per animation frame, so a background tab does not jump the replay
const TAG_Z = .72;    // height of the number tag above the pelvis, m
const WHY = {
  webgl: 'This browser could not start 3D graphics (WebGL is turned off or not supported).',
  three: 'The three.js library could not be loaded from the jsDelivr CDN. It may be blocked on this network, or this browser may be too old for it.',
  data: 'The robot model or the motion index could not be downloaded. Reload the page to try again.'
};
class Fail extends Error { constructor(kind, cause) { super(kind); this.kind = kind; this.cause = cause; } }

let renderer, scene, camera, controls, canvas, sel, seek, tagBox, robotDoc, robotParts, pelvis = 0, meta, world = null;
let t = 0, T = 1, playing = false, last = 0, follow = true, focus = 0, visible = false, started = false, raf = 0, dirty = true, loadingMsg = '', loadingShown = false;
const cache = {}, ready = {};
const reducedMotion = onMedia('(prefers-reduced-motion: reduce)', () => { if (controls) controls.enableDamping = !reduced(); });
const reduced = () => reducedMotion.matches;

/* ---------- pure helpers (tested in Node) ---------- */

/* First frame at which two runs differ, for every pair; Infinity when the runs are identical throughout. */
function splitFrames(datas, stride) {
  const n = datas.length, D = datas.map(() => new Array(n).fill(Infinity));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const A = datas[i], B = datas[j], len = Math.min(A.length, B.length) / stride;
    let f = 0;
    outer: for (; f < len; f++) { const o = f * stride; for (let c = 0; c < stride; c++) if (A[o + c] !== B[o + c]) break outer; }
    D[i][j] = D[j][i] = f === len && A.length === B.length ? Infinity : f;
  }
  return D;
}
/* Robots i and j are drawn in exactly the same pose at frame position k (interpolated) when k <= D[i][j] - 1. */
function groupsAt(D, members, k) {
  const groups = [];
  for (const i of members) { const g = groups.find(g => k <= D[g[0]][i] - 1); if (g) g.push(i); else groups.push([i]); }
  return groups;
}
/* Plain-English account of which robots overlap and for how long. Identical frames form an ultrametric, so the
   robots that overlap longer than d always form clean sub-groups. */
function overlapSummary(labels, D, rate) {
  const n = labels.length, out = [];
  const comps = (members, link) => {
    const seen = {}, res = [];
    for (const i of members) {
      if (seen[i]) continue; const c = [i]; seen[i] = true;
      for (let q = 0; q < c.length; q++) for (const j of members) if (!seen[j] && link(c[q], j)) { seen[j] = true; c.push(j); }
      res.push(c);
    }
    return res;
  };
  const minD = c => { let d = Infinity; for (const i of c) for (const j of c) if (i < j) d = Math.min(d, D[i][j]); return d; };
  const secs = d => ((d - 1) / rate).toFixed(1);
  const names = c => c.length === n ? (n === 2 ? 'The two robots' : 'All ' + (['', '', 'two', 'three', 'four', 'five', 'six'][n] || n) + ' robots') : list(c.map(i => labels[i]));
  const nested = c => {
    const parts = [];
    comps(c, (i, j) => D[i][j] > minD(c)).forEach(s => {
      if (s.length < 2) return; const d = minD(s);
      parts.push(d === Infinity ? names(s) + ' never separate' : names(s) + ' stay together until ' + secs(d) + ' s');
      if (d !== Infinity) parts.push(...nested(s));
    });
    return parts;
  };
  comps(labels.map((_, i) => i), (i, j) => D[i][j] >= 1).forEach(c => {
    if (c.length < 2) return; const d = minD(c);
    if (d === Infinity) { out.push(names(c) + ' move identically for the whole attempt, so they look like one robot.'); return; }
    out.push(names(c) + ' move identically for the first ' + secs(d) + ' s, so they look like one robot.');
    const parts = nested(c);
    if (parts.length) out.push('After that, ' + parts.join('; ') + '.');
  });
  return out.join(' ');
}
/* What the robot is doing at time t, given s selections made so far. */
function statusText(a, t, s) {
  if (t >= a.end) return a.passed ? 'finished at ' + (a.time != null ? a.time : a.end).toFixed(1) + ' s' : 'stopped at the ' + a.end.toFixed(0) + ' s budget';
  if (a.heldAt != null && t >= a.heldAt) return a.held === 'selection_cap' ? 'out of selections after ' + a.sel.length + '; standing until the ' + a.end.toFixed(0) + ' s budget' : 'held, standing';
  return s ? 'selection ' + s + ': ' + a.sel[s - 1][1] : 'standing, warm-up';
}
/* Replay length: up to TAIL seconds after the last robot is held or has finished, never past the longest log. */
function replayLength(arms) {
  const end = Math.max(...arms.map(a => a.end)), still = Math.max(...arms.map(a => (a.heldAt != null ? a.heldAt : a.end) + TAIL));
  return Math.min(end, still);
}

/* ---------- stage overlay ---------- */

function overlay(msg, opt) {
  const l = $('#r3-loading'); if (!l) return; opt = opt || {};
  l.textContent = ''; loadingShown = false;
  if (!msg) { l.hidden = true; return; }
  l.hidden = false;
  const box = el('span', 'r3-msg', msg);
  if (opt.fallback) { const a = el('a', null, '2D replay below'); a.href = '#demo-replay'; box.append(' The ', a, ' shows the same attempts from above.'); }
  if (opt.retry) { const b = el('button', null, 'Try again'); b.type = 'button'; b.addEventListener('click', opt.retry); box.append(' ', b); }
  l.appendChild(box);
}
function loading(msg) { loadingMsg = msg; overlay(msg); loadingShown = true; }
const size = key => meta && meta.bytes && meta.bytes[key] ? ' (' + mb(meta.bytes[key]) + ')' : '';

/* ---------- scene ---------- */

function setupScene() {
  canvas = $('#r3-canvas');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, .05, 80); camera.up.set(0, 0, 1); camera.position.set(-2.2, -3.2, 2.0);
  controls = new OrbitControls(camera, canvas); controls.target.set(0, 0, .7); controls.enableDamping = !reduced(); controls.maxPolarAngle = Math.PI * .49; controls.minDistance = .8; controls.maxDistance = 16;
  /* Touch: one finger dragging sideways orbits, a vertical swipe scrolls the page, pinch zooms. OrbitControls sets
     touch-action:none on the canvas itself, so this must come after it. */
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
  canvas.style.touchAction = 'pan-y';
  controls.addEventListener('change', () => { dirty = true; });
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(3, -4, 7); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: .5, far: 20 }); scene.add(sun, sun.target); scene.userData.sun = sun;
  const resize = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true; if (!raf && world) render(); };
  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas); else addEventListener('resize', resize);
  resize(); theme();
  onMedia('(prefers-color-scheme: dark)', () => { theme(); if (world) { buildWorld(world); frame(); } });
  canvas.addEventListener('webglcontextlost', () => overlay('The 3D view lost its graphics context. Reload the page to restart it.', { fallback: true }));
  canvas.addEventListener('webglcontextrestored', () => { overlay(null); if (world) frame(); });
  /* Keyboard: the canvas takes focus; arrow keys orbit, + and - zoom. */
  canvas.tabIndex = 0; canvas.setAttribute('role', 'application');
  const keys = el('span', 'r3-sr', 'Arrow keys orbit the camera, plus and minus zoom.'); keys.id = 'r3-keys';
  canvas.parentNode.appendChild(keys); canvas.setAttribute('aria-describedby', 'r3-keys');
  canvas.addEventListener('keydown', onKey);
  /* Number tags above the robots, so they can be told apart without colour; aria-hidden, the panel says the same. */
  tagBox = el('div', 'r3-tags'); tagBox.setAttribute('aria-hidden', 'true'); canvas.parentNode.insertBefore(tagBox, canvas.nextSibling);
}
function theme() { scene.background = new THREE.Color(cssVar('--stage') || '#ffffff'); }
function onKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const rot = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  const zoom = { '+': .85, '=': .85, '-': 1 / .85, '_': 1 / .85 }[e.key];
  if (!rot && !zoom) return;
  e.preventDefault();
  const off = camera.position.clone().sub(controls.target);
  if (rot) {
    off.applyAxisAngle(AX.Z, rot[0] * Math.PI / 18);
    const r = off.length(), phi = clamp(Math.acos(clamp(off.z / r, -1, 1)) + rot[1] * Math.PI / 36, .05, controls.maxPolarAngle);
    const h = Math.hypot(off.x, off.y) || 1e-6, s = Math.sin(phi) * r / h;
    off.set(off.x * s, off.y * s, Math.cos(phi) * r);
  } else off.setLength(clamp(off.length() * zoom, controls.minDistance, controls.maxDistance));
  camera.position.copy(controls.target).add(off); controls.update(); dirty = true;
  if (!raf) render();
}

async function loadRobot() {
  const [doc, buf] = await Promise.all([getJSON('data/robot/robot.json'), getBin('data/robot/robot.bin')]);
  robotDoc = doc; pelvis = doc.bodies.indexOf('pelvis');
  robotDoc.chain.forEach(j => { j.Am = new THREE.Matrix4().set(...j.A); j.Bm = new THREE.Matrix4().set(...j.B); });
  robotParts = doc.parts.map(p => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, p.offset, p.vertices * 3), 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, p.index_offset, p.triangles * 3), 1)); g.computeVertexNormals();
    return { body: p.body, color: doc.colors[p.color], geometry: g };
  });
}

/* One robot: an Object3D per body, positioned by forward kinematics each frame. Geometries are shared by all robots;
   the light parts get a tint that is reapplied when the theme changes. */
function makeRobot() {
  const group = new THREE.Group(), bodies = robotDoc.bodies.map(() => { const o = new THREE.Object3D(); o.matrixAutoUpdate = false; group.add(o); return o; });
  const mats = {}, tinted = [];
  robotParts.forEach(p => {
    const key = p.color.join(','), light = p.color[0] > .6;
    if (!mats[key]) {
      const base = new THREE.Color().setRGB(p.color[0], p.color[1], p.color[2], THREE.SRGBColorSpace);
      mats[key] = new THREE.MeshStandardMaterial({ color: base.clone(), roughness: .55, metalness: .1, flatShading: true, side: THREE.DoubleSide });
      if (light) tinted.push({ mat: mats[key], base });
    }
    const m = new THREE.Mesh(p.geometry, mats[key]); m.castShadow = true; bodies[p.body].add(m);
  });
  return { group, bodies, tinted, mats: Object.values(mats), T: robotDoc.bodies.map(() => new THREE.Matrix4()), motion: new THREE.Matrix4() };
}
function tintRobot(r, color) { const c = new THREE.Color(color); r.tinted.forEach(x => x.mat.color.copy(x.base).lerp(c, .55)); }

function pose(r, a, k, out) {
  const n = a.frames, s = meta.stride, f = Math.min(Math.max(k, 0), n - 1), i = Math.max(0, Math.min(Math.floor(f), n - 2)), u = n > 1 ? f - i : 0, A = a.data, o = i * s, p = n > 1 ? (i + 1) * s : o;
  const lerp = c => A[o + c] + (A[p + c] - A[o + c]) * u;
  qa.set(A[o + 4], A[o + 5], A[o + 6], A[o + 3]); qb.set(A[p + 4], A[p + 5], A[p + 6], A[p + 3]); qa.normalize(); qb.normalize(); qa.slerp(qb, u);
  vp.set(lerp(0) / 1000, lerp(1) / 1000, lerp(2) / 1000);
  r.T[pelvis].compose(vp, qa, vone);
  for (const j of robotDoc.chain) {
    const q = j.angle >= 0 ? lerp(7 + j.angle) / 10000 * j.sign : 0;
    if (j.kind === 'revolute') r.motion.makeRotationAxis(AX[j.axis], q); else if (j.kind === 'prismatic') { r.motion.identity(); r.motion.elements[12 + 'XYZ'.indexOf(j.axis)] = q; } else r.motion.identity();
    r.T[j.child].copy(r.T[j.parent]).multiply(j.Am).multiply(r.motion).multiply(j.Bm);
  }
  r.bodies.forEach((b, i) => { b.matrix.copy(r.T[i]); b.matrixWorldNeedsUpdate = true; });
  if (out) { out.x = vp.x; out.y = vp.y; out.z = vp.z; }
}

/* Free the GPU objects of a world: floor, grid, boxes, goals and trails, and with `robots` also the robots' materials
   (when the world is left). Robots are detached first because their geometries are shared by all robots; a theme
   rebuild keeps them and only retints them. */
function disposeRoot(w, robots) {
  if (!w.root) return;
  w.arms.forEach(a => { if (!a.robot) return; w.root.remove(a.robot.group); if (robots) { a.robot.mats.forEach(m => m.dispose()); a.robot = null; } });
  w.root.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()); });
  scene.remove(w.root); w.root = null; w.goalMeshes = [];
}
function buildWorld(w) {
  disposeRoot(w);
  const g = new THREE.Group(); w.root = g;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: cssVar('--stage') || '#ffffff', roughness: 1 })); floor.receiveShadow = true; g.add(floor);
  const grid = new THREE.GridHelper(8, 8, cssVar('--obst-line') || '#9a968b', cssVar('--grid') || '#ece9e1'); grid.rotation.x = Math.PI / 2; grid.position.z = .001; g.add(grid);
  const boxMat = new THREE.MeshStandardMaterial({ color: cssVar('--obst') || '#c9c5ba', roughness: .9 });
  for (const b of meta.boxes[w.id]) { const m = new THREE.Mesh(new THREE.BoxGeometry(b[2], b[3], b[4]), boxMat); m.position.set(b[0], b[1], b[4] / 2); m.castShadow = m.receiveShadow = true; g.add(m); }
  w.goalMeshes = w.goals.map(q => { const m = new THREE.Mesh(new THREE.CircleGeometry(q[2], 40), new THREE.MeshBasicMaterial({ color: cssVar('--goal') || '#1f5fc4', transparent: true, opacity: .35 })); m.position.set(q[0], q[1], .004); g.add(m); return m; });
  w.arms.forEach(a => {
    const color = cssVar(VAR[a.arm]) || '#6b7280', d = DASH[a.arm];
    if (!a.robot) a.robot = makeRobot();
    tintRobot(a.robot, color); g.add(a.robot.group);
    a.trail = new THREE.Line(new THREE.BufferGeometry(), d ? new THREE.LineDashedMaterial({ color, dashSize: d.dash, gapSize: d.gap }) : new THREE.LineBasicMaterial({ color }));
    const pts = new Float32Array(a.x.length * 3);
    for (let i = 0; i < a.x.length; i++) { pts[3 * i] = a.x[i] / 100; pts[3 * i + 1] = a.y[i] / 100; pts[3 * i + 2] = .01; }
    a.trail.geometry.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    if (d) a.trail.computeLineDistances();
    a.robot.group.visible = a.trail.visible = a.show; g.add(a.trail);
  });
  scene.add(g);
}

function fetchWorld(id) {
  if (!cache[id]) cache[id] = (async () => {
    const w = await getJSON(`data/replays/${id}.json`); w.arms.sort((a, b) => ORDER[a.arm] - ORDER[b.arm]);
    await Promise.all(w.arms.map(async a => {
      a.data = new Int16Array(await getBin(`data/motion/${a.run}.bin`));
      a.frames = a.data.length / meta.stride; a.end = (a.frames - 1) / meta.rate_hz; a.show = true; a.pos = { x: 0, y: 0, z: .8 };
      a.heldAt = a.held_t != null ? a.held_t : meta.held && meta.held[a.run] != null ? meta.held[a.run] : null;
    }));
    w.split = splitFrames(w.arms.map(a => a.data), meta.stride);
    w.summary = overlapSummary(w.arms.map(a => a.label), w.split, meta.rate_hz);
    w.T = replayLength(w.arms);
    return w;
  })().catch(e => { delete cache[id]; throw e; });
  return cache[id];
}
async function loadWorld(id) {
  if (!ready[id]) { const n = meta.runs && meta.runs[id] ? meta.runs[id].length + ' logged attempts' : 'logged attempts'; loading(`Loading world ${id}: ${n}${size(id)}…`); }
  const w = await fetchWorld(id); ready[id] = true;
  if (sel.value !== id) return false;
  if (world && world !== w) disposeRoot(world, true);
  world = w; T = w.T; t = 0; seek.max = T.toFixed(2); focus = Math.max(0, w.arms.findIndex(a => a.passed));
  buildWorld(w); buildPanel(); placeCamera(); frame(); overlay(null); playLabel();
  return true;
}
function switchWorld(id) {
  pause();
  loadWorld(id).then(shown => { if (shown && started && !reduced()) play(); }).catch(err => {
    console.error(err);
    if (sel.value !== id) return;
    if (world) { sel.value = world.id; overlay(null); $('#r3-note').textContent = `World ${id} could not be loaded. Choose it again to retry.`; }
    else overlay(`World ${id} could not be loaded.`, { fallback: true, retry: () => switchWorld(sel.value) });
  });
}

function numChip(i) {
  const a = world.arms[i], c = el('span', 'r3-num', String(i + 1));
  c.style.borderColor = `var(${VAR[a.arm]})`; if (DASH[a.arm]) c.style.borderStyle = DASH[a.arm].border;
  return c;
}
function buildPanel() {
  const box = $('#r3-arms'); box.textContent = '';
  $('#r3-note').textContent = [NOTE[world.id], world.summary].filter(Boolean).join(' ');
  world.arms.forEach((a, i) => {
    const row = el('div', 'arm3');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = a.show; cb.setAttribute('aria-label', `Show robot ${i + 1}, ${a.label}`);
    cb.addEventListener('change', () => { a.show = cb.checked; frame(); });
    const result = a.passed ? `passed ${a.time.toFixed(0)} s` : 'failed';
    const name = el('button', 'arm3-name'); name.type = 'button'; name.setAttribute('aria-pressed', String(i === focus)); name.title = 'Follow this robot';
    name.setAttribute('aria-label', `Follow robot ${i + 1}: ${a.label}, ${result}`);
    const sw = el('span', 'sw'); sw.style.background = DASH[a.arm] ? `repeating-linear-gradient(90deg,var(${VAR[a.arm]}) ${DASH[a.arm].css})` : `var(${VAR[a.arm]})`;
    name.append(numChip(i), sw, document.createTextNode(a.label + ' '), el('span', 'badge ' + (a.passed ? 'pass' : 'fail'), result));
    name.addEventListener('click', () => {
      if (!a.show) { a.show = true; cb.checked = true; }
      focus = i; follow = true; $('#r3-follow').setAttribute('aria-pressed', 'true'); markFocus(); placeCamera(); frame();
    });
    a.status = el('div', 'meta'); row.append(cb, name, a.status); box.appendChild(row);
  });
}
function markFocus() { $$('.arm3-name').forEach((b, k) => b.setAttribute('aria-pressed', String(k === focus))); }
function placeCamera() {
  const a = world.arms[focus]; pose(a.robot, a, t * meta.rate_hz, a.pos);
  if (follow) { controls.target.set(a.pos.x, a.pos.y, .7); camera.position.copy(controls.target).add(vtmp.set(-2.4, -3.3, 2.0)); }
  else { controls.target.set(0, 0, 0); camera.position.set(-5.5, -7.5, 8); }
  controls.update();
}

/* Recompute poses, trails and status text for time t, then draw. Called on every played frame and on every change of
   state (seek, world, theme, visibility of a planner); a paused, idle view is not redrawn. */
function frame() {
  if (!world) return;
  const arms = world.arms, k = t * meta.rate_hz;
  if (!arms[focus].show) { const j = arms.findIndex(a => a.show); if (j >= 0) { focus = j; markFocus(); } }
  const shown = []; arms.forEach((a, i) => { if (a.show) shown.push(i); });
  arms.forEach((a, i) => {
    a.robot.group.visible = a.trail.visible = a.show; a.robot.group.renderOrder = i === focus ? 1 : 0;   // the followed robot is drawn last, so its tint shows
    if (a.show) { pose(a.robot, a, k, a.pos); a.trail.geometry.setDrawRange(0, clamp(Math.floor((Math.min(t, a.end) - a.t0) / a.dt) + 1, 0, a.x.length)); }
    let s = 0; while (s < a.sel.length && a.sel[s][0] <= t) s++;
    const twins = a.show ? shown.filter(j => j !== i && k <= world.split[i][j] - 1).map(j => j + 1) : [];
    const text = statusText(a, t, s) + (twins.length ? ` · same pose as robot${twins.length > 1 ? 's' : ''} ${list(twins)}` : '');
    if (a.status.textContent !== text) a.status.textContent = text;
  });
  const f = arms[focus];
  if (follow && f.show) { const dx = f.pos.x - controls.target.x, dy = f.pos.y - controls.target.y; controls.target.x += dx; controls.target.y += dy; camera.position.x += dx; camera.position.y += dy; }
  const sun = scene.userData.sun; sun.position.set(controls.target.x + 3, controls.target.y - 4, 7); sun.target.position.set(controls.target.x, controls.target.y, 0);
  world.goalMeshes.forEach((m, gi) => { m.material.opacity = shown.some(i => arms[i].visits.some(v => v[0] === 'goal_' + gi && v[1] <= t)) ? .8 : .3; });
  seek.value = t; $('#r3-time').textContent = `${t.toFixed(1)} / ${T.toFixed(1)} s`; if (!playing) syncSeek();
  controls.update(); render();
}
function render() { renderer.render(scene, camera); updateTags(); dirty = false; }
function syncSeek() { seek.setAttribute('aria-valuetext', `${t.toFixed(1)} of ${T.toFixed(1)} seconds`); }

/* One tag per group of robots in the same pose, listing their numbers; tags that would overlap are stacked. */
function updateTags() {
  if (!world || !tagBox) return;
  const w = canvas.clientWidth, h = canvas.clientHeight, k = t * meta.rate_hz, shown = [];
  world.arms.forEach((a, i) => { if (a.show) shown.push(i); });
  const groups = groupsAt(world.split, shown, k), placed = [];
  while (tagBox.children.length < groups.length) tagBox.appendChild(el('div', 'r3-tag'));
  Array.from(tagBox.children).forEach((tag, gi) => {
    const g = groups[gi];
    if (!g) { tag.hidden = true; return; }
    const isFocus = g.indexOf(focus) >= 0, key = world.id + ':' + g.join(',') + (isFocus ? '*' : '');
    if (tag._key !== key) { tag._key = key; tag._w = 0; tag.textContent = ''; tag.className = 'r3-tag' + (isFocus ? ' focus' : ''); g.forEach(i => tag.appendChild(numChip(i))); }
    const p = world.arms[g[0]].pos; vtmp.set(p.x, p.y, p.z + TAG_Z).project(camera);
    const x = (vtmp.x + 1) / 2 * w, y = (1 - vtmp.y) / 2 * h;
    if (vtmp.z > 1 || vtmp.z < -1 || x < -40 || x > w + 40 || y < -40 || y > h + 40) { tag.hidden = true; return; }
    tag.hidden = false;
    if (!tag._w) { tag._w = tag.offsetWidth; tag._h = tag.offsetHeight; }
    const tw = tag._w, th = tag._h; let cy = y - th / 2;
    for (let n = 0; n < 6; n++) { const r = placed.find(r => Math.abs(r.x - x) < (r.w + tw) / 2 + 2 && Math.abs(r.y - cy) < (r.h + th) / 2 + 2); if (!r) break; cy = r.y - (r.h + th) / 2 - 2; }
    placed.push({ x, y: cy, w: tw, h: th });
    tag.style.transform = `translate(${x.toFixed(1)}px,${cy.toFixed(1)}px) translate(-50%,-50%)`;
  });
}

function loop(now) {
  raf = 0;
  const dt = clamp((now - last) / 1000, 0, MAX_DT); last = now;
  if (playing) { t += dt * Number($('#r3-speed').value); if (t >= T) { t = T; playing = false; playLabel(); } frame(); }
  else { controls.update(); if (dirty) render(); }
  if (visible) raf = requestAnimationFrame(loop);
}
function startLoop() { if (!raf && visible) { last = performance.now(); raf = requestAnimationFrame(loop); } }
function playLabel() { $('#r3-play').textContent = playing ? 'Pause' : t >= T ? 'Replay' : 'Play'; }
function play() { if (!world) return; if (t >= T) t = 0; playing = true; started = true; playLabel(); startLoop(); }
function pause() { playing = false; playLabel(); syncSeek(); }
function seekTo(v) { pause(); t = clamp(v, 0, T); playLabel(); frame(); }

async function boot() {
  /* Only while a loading message is on the stage: not over a world that is already drawn or over an error message. */
  const slow = setTimeout(() => { if (loadingShown) overlay(loadingMsg + ' This is taking longer than usual.', { fallback: true }); }, 15000);
  try {
    const probe = document.createElement('canvas');
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) throw new Fail('webgl');
    loading('Loading three.js from the jsDelivr CDN…');
    try {
      const [three, orbit] = await Promise.all([import('three'), import('three/addons/controls/OrbitControls.js')]);
      THREE = three; OrbitControls = orbit.OrbitControls;
    } catch (e) { throw new Fail('three', e); }
    AX = { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) };
    qa = new THREE.Quaternion(); qb = new THREE.Quaternion(); vp = new THREE.Vector3(); vone = new THREE.Vector3(1, 1, 1); vtmp = new THREE.Vector3();
    try { meta = await getJSON('data/motion/index.json'); } catch (e) { throw new Fail('data', e); }
    try { setupScene(); } catch (e) { throw new Fail('webgl', e); }
    loading('Loading the robot model' + size('robot') + '…');
    try { await loadRobot(); } catch (e) { throw new Fail('data', e); }
    sel = $('#r3-world'); seek = $('#r3-seek');
    meta.worlds.forEach(id => { const o = el('option', null, WORLD_NAME[id] || id); o.value = id; sel.appendChild(o); });
    sel.addEventListener('change', () => switchWorld(sel.value));
    $('#r3-play').addEventListener('click', () => playing ? pause() : play());
    seek.addEventListener('input', () => seekTo(Number(seek.value)));
    seek.addEventListener('keydown', e => {   // native steps are 0.05 s; arrows move 1 s, Shift+arrow and Page keys 10 s
      const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
      if (d === undefined) return; e.preventDefault(); seekTo(t + d * (e.shiftKey && Math.abs(d) === 1 ? 10 : 1));
    });
    $('#r3-follow').addEventListener('click', e => { follow = !follow; e.currentTarget.setAttribute('aria-pressed', String(follow)); if (world) { placeCamera(); frame(); } });
    document.addEventListener('visibilitychange', () => { last = performance.now(); });
    /* If the visitor picks another world while the first one loads, switchWorld reports on that world instead. */
    const first = sel.value;
    try { await loadWorld(first); }
    catch (err) { console.error(err); if (!world && sel.value === first) overlay(`World ${first} could not be loaded.`, { fallback: true, retry: () => switchWorld(sel.value) }); }
    new IntersectionObserver(es => {
      const e = es[es.length - 1]; visible = e.isIntersecting;
      if (visible) { startLoop(); if (!started && !reduced() && e.intersectionRatio >= .5) play(); }
    }, { threshold: [0, .5] }).observe($('.stage3d') || root);
    window.__robot3d = { get t() { return t; }, seek: seekTo, world: () => world, renderer };
  } catch (err) {
    console.error(err.cause || err);
    overlay(WHY[err.kind] || 'The 3D view could not start in this browser.', { fallback: true });
  } finally { clearTimeout(slow); }
}

if (root) {
  const l = $('#r3-loading'); if (l) l.setAttribute('role', 'status');
  if (window.IntersectionObserver) {
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); boot(); } }, { rootMargin: '600px' });
    io.observe(root);
  } else boot();
}
