// 3D pain map: drag to rotate, pinch or scroll to zoom, tap to mark a region.
// Loads web/assets/body.glb (or body.obj) if present; otherwise shows a built-in stand-in figure.
// Regions come from where the tap lands (lib/regions3d.js), so any standing human mesh works.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { h, vibrate } from '../lib/ui.js';
import { REGIONS, regionById } from '../lib/regions.js';
import { regionAt, regionAnchor, H } from '../lib/regions3d.js';

// Turn the loaded model so it faces +Z (the region map's front). The Free Pack male base mesh already
// faces +Z, so no turn: an earlier half turn here showed its front first and swapped front and back.
const MODEL_YAW = 0;
const MODEL_URLS = ['assets/body.obj', 'assets/body.glb'];

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch { return false; }
}

/** markers: array of { regionId, side, intensity, modelPoint? }, mutated in place. */
/**
 * colourOf: a spot's colour from its pain, 0 to 10.
 * readOnly: for looking, not marking (the map of every spot so far). Taps then name the spot instead of
 * adding one, there are no chips, and a marker's `scale` and `label` (how often it was marked) are used.
 */
export function Body3D({ markers, defaultIntensity = () => 5, onChange = () => {}, onAdd = () => {}, readOnly = false, colourOf = null }) {
  const canvas = h('canvas', { class: 'body3d-canvas', role: 'img', 'aria-label': '3D body. Drag to turn it, pinch to zoom, tap where it hurts.' });
  const label = h('div', { class: 'body3d-label', 'aria-live': 'polite' });
  const chips = h('div', { class: 'chips wrap center body3d-chips' });
  const stage = h('div', { class: 'body3d' }, canvas, label);
  const root = h('div', { class: 'body3d-wrap' }, stage, chips);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 40);
  camera.position.set(0, 1.05, -4.4); // start behind the figure: it's a back pain app
  const START_DISTANCE = camera.position.distanceTo(new THREE.Vector3(0, 0.95, 0));

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.95, 0);
  Object.assign(controls, {
    enablePan: false, enableDamping: true, dampingFactor: 0.08, rotateSpeed: 0.9, zoomSpeed: 0.9,
    // Zooming keeps the body in the middle, wherever the fingers are
    minDistance: 1.1, maxDistance: 6, minPolarAngle: Math.PI * 0.22, maxPolarAngle: Math.PI * 0.78, zoomToCursor: false,
  });
  // On iPhone a two-finger gesture can be taken by the page or the sheet scrolling under it; on the
  // body, every touch is the body's
  canvas.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
  for (const g of ['gesturestart', 'gesturechange']) canvas.addEventListener(g, e => e.preventDefault());

  scene.add(new THREE.HemisphereLight(0xffffff, 0x1a1a1c, 1.4));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(1.5, 3, 2);
  const keyBack = new THREE.DirectionalLight(0xffffff, 1.4);
  keyBack.position.set(-1.2, 2.5, -3);
  scene.add(key, keyBack);

  const skin = new THREE.MeshStandardMaterial({ color: 0x8a8a90, roughness: 0.75, metalness: 0 });

  const body = new THREE.Group(); // model space: feet at y=0, height H, facing +Z
  const markerGroup = new THREE.Group();
  body.add(markerGroup);
  scene.add(body);
  let meshes = [];
  let ready = false;

  loadModel(skin).then(model => {
    body.add(model);
    meshes = [];
    model.traverse(o => { if (o.isMesh) meshes.push(o); });
    ready = true;
    introStart = performance.now();
    drawMarkers();
  });

  // ---------- markers ----------
  // Glows add light on a dark page; on a light one that bleaches them white, so there they're painted on
  const light = () => document.documentElement.dataset.theme === 'light';
  const glowBlend = () => (light() ? THREE.NormalBlending : THREE.AdditiveBlending);
  // A colour of its own where one's given, else by how much it hurts (green to red), else red
  const markerColor = m => (m.color ? new THREE.Color(m.color) : colourOf ? new THREE.Color(colourOf(m.intensity ?? 5))
    : new THREE.Color().setHSL(0.01, 1, 0.62 - m.intensity * 0.012));
  const halo = haloTexture();
  function drawMarkers() {
    if (readOnly) return syncMarkers();
    markerGroup.clear();
    for (const m of markers) {
      const p = m.modelPoint ? new THREE.Vector3(m.modelPoint.x, m.modelPoint.y, m.modelPoint.z) : anchorPoint(m.regionId);
      if (!p) continue;
      const color = markerColor(m);
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.026, 20, 16), new THREE.MeshBasicMaterial({ color }));
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color, blending: glowBlend(), depthWrite: false, transparent: true }));
      glow.scale.setScalar((0.22 + m.intensity * 0.012) * (m.scale ?? 1));
      core.scale.setScalar(m.scale ? Math.sqrt(m.scale) : 1);
      core.userData.marker = m;
      core.position.copy(p);
      glow.position.copy(p);
      glow.userData.pulse = Math.random() * Math.PI * 2;
      markerGroup.add(core, glow);
    }
    if (readOnly) return;
    chips.replaceChildren(...markers.map(m => h('button', {
      type: 'button', class: 'chip spot', 'aria-label': `Remove ${regionById[m.regionId].displayName}`,
      onclick: () => { removeRegion(m.regionId); },
    }, regionById[m.regionId].displayName, h('span', { 'aria-hidden': 'true' }, ' ✕'))));
  }

  // Just looking, the spots move as the markers change (the timeline scrubbing or playing through days):
  // each new spot takes over the nearest one already showing and travels round the body to its place, so
  // pain is seen moving rather than blinking. Extra spots split off the nearest one; spots no longer there
  // drift into the nearest that stays as they shrink. All on springs, so they settle with a little give.
  let live = [];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Positions travel around the body's upright axis (angle, distance out, height), so a spot going from
  // one side of the back to the other follows the back rather than cutting through it
  const toCyl = p => ({ a: Math.atan2(p.x, p.z), r: Math.hypot(p.x, p.z), y: p.y });
  const spring = () => ({ x: 0, v: 0, to: 0 });
  /** Sends a spot towards a place, turning the short way round the body. */
  const aim = (sp, at) => {
    let a = at.a;
    while (a - sp.a.x > Math.PI) a -= 2 * Math.PI;
    while (a - sp.a.x < -Math.PI) a += 2 * Math.PI;
    sp.a.to = a; sp.r.to = at.r; sp.y.to = at.y;
  };
  function newSpot(at, color) {
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.026, 20, 16), new THREE.MeshBasicMaterial({ color }));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color: color.clone(), blending: glowBlend(), depthWrite: false, transparent: true }));
    core.scale.setScalar(0.001);
    glow.scale.setScalar(0.001);
    glow.userData.pulse = Math.random() * Math.PI * 2;
    markerGroup.add(core, glow);
    const s = { core, glow, a: spring(), r: spring(), y: spring(), sc: spring(), gl: spring(), color };
    s.a.x = s.a.to = at.a; s.r.x = s.r.to = at.r; s.y.x = s.y.to = at.y;
    return s;
  }
  function syncMarkers() {
    const wanted = [];
    for (const m of markers) {
      const p = m.modelPoint ? new THREE.Vector3(m.modelPoint.x, m.modelPoint.y, m.modelPoint.z) : anchorPoint(m.regionId);
      if (!p) continue;
      const at = toCyl(p);
      // Several spots with no exact place in one area: a small fan around it, so each shows
      if (m.nth) { at.a += (((m.nth % 5) + 1) >> 1) * (m.nth % 2 ? 1 : -1) * 0.12; at.y += (Math.floor(m.nth / 5) % 4) * -0.035; }
      wanted.push({ m, p, at, color: markerColor(m) });
    }
    const here = live.filter(s => !s.gone);
    const dist = (s, w) => w.p.distanceTo(new THREE.Vector3(s.r.x * Math.sin(s.a.x), s.y.x, s.r.x * Math.cos(s.a.x)));
    // Nearest pairs first
    const pairs = here.flatMap(s => wanted.map(w => [dist(s, w), s, w])).sort((x, y) => x[0] - y[0]);
    const takenS = new Set(), takenW = new Map();
    for (const [, sp, w] of pairs) if (!takenS.has(sp) && !takenW.has(w)) { takenS.add(sp); takenW.set(w, sp); }
    for (const w of wanted) {
      let sp = takenW.get(w);
      if (!sp) {
        // A new spot grows out of the nearest one showing, or in place when there's none
        const from = here.reduce((b, x) => (dist(x, w) < (b ? dist(b, w) : Infinity) ? x : b), null);
        sp = newSpot(from ? { a: from.a.x, r: from.r.x, y: from.y.x } : w.at, w.color);
        live.push(sp);
      }
      Object.assign(sp, { gone: false, color: w.color });
      aim(sp, w.at);
      sp.sc.to = w.m.scale ? Math.sqrt(w.m.scale) : 1;
      sp.gl.to = (0.22 + w.m.intensity * 0.012) * (w.m.scale ?? 1);
      sp.core.userData.marker = w.m;
    }
    for (const sp of here) {
      if (takenS.has(sp)) continue;
      sp.gone = true;
      sp.core.userData.marker = null;
      sp.sc.to = 0; sp.gl.to = 0;
      const into = wanted.reduce((b, w) => (dist(sp, w) < (b ? dist(sp, b) : Infinity) ? w : b), null);
      if (into) aim(sp, into.at);
    }
  }
  // A spring that settles in about a third of a second with a touch of overshoot
  const K = 170, C = 2 * 0.72 * Math.sqrt(K);
  let lastStep = performance.now();
  function easeMarkers() {
    const now = performance.now(), dt = Math.min(0.04, (now - lastStep) / 1000);
    lastStep = now;
    const blend = reduce ? 1 : 1 - Math.exp(-dt / 0.12);
    // Zooming in keeps each spot about the same size on screen, so crowded spots spread apart rather than
    // growing into one another
    const zoom = Math.min(1, camera.position.distanceTo(controls.target) / START_DISTANCE);
    live = live.filter(s => {
      for (const k of ['a', 'r', 'y', 'sc', 'gl']) {
        const q = s[k];
        if (reduce) { q.x = q.to; q.v = 0; continue; }
        q.v += (K * (q.to - q.x) - C * q.v) * dt;
        q.x += q.v * dt;
      }
      s.core.scale.setScalar(Math.max(0.001, s.sc.x * zoom));
      s.glow.scale.setScalar(Math.max(0.001, s.gl.x * zoom));
      s.core.position.set(s.r.x * Math.sin(s.a.x), s.y.x, s.r.x * Math.cos(s.a.x));
      s.glow.position.copy(s.core.position);
      s.core.material.color.lerp(s.color, blend);
      s.glow.material.color.lerp(s.color, blend);
      if (s.gone && s.gl.x < 0.01 && Math.abs(s.gl.v) < 0.05) {
        markerGroup.remove(s.core, s.glow);
        s.core.geometry.dispose(); s.core.material.dispose(); s.glow.material.dispose();
        return false;
      }
      return true;
    });
  }

  /** Surface point for a region without a saved tap point: cast a ray at the region's anchor from outside. */
  function anchorPoint(regionId) {
    if (!meshes.length) return null;
    const a = regionAnchor(regionId);
    const z = a.back ? -3 : 3;
    const origin = body.localToWorld(new THREE.Vector3(a.fx * H, a.fy * H, z));
    const target = body.localToWorld(new THREE.Vector3(a.fx * H, a.fy * H, 0));
    const ray = new THREE.Raycaster(origin, target.sub(origin).normalize());
    const hit = ray.intersectObjects(meshes, false)[0];
    return hit ? body.worldToLocal(hit.point.clone()) : null;
  }

  function removeRegion(regionId) {
    const i = markers.findIndex(m => m.regionId === regionId);
    if (i < 0) return;
    markers.splice(i, 1);
    vibrate(6);
    drawMarkers();
    say(`Removed ${regionById[regionId].displayName.toLowerCase()}`);
    onChange(markers);
  }

  /** Where the point sits between the body's back (0) and front (1) surfaces, along a front-to-back line. */
  function depthAt(p) {
    const surfaceZ = fromZ => {
      const origin = body.localToWorld(new THREE.Vector3(p.x, p.y, fromZ));
      const target = body.localToWorld(new THREE.Vector3(p.x, p.y, 0));
      const hit = new THREE.Raycaster(origin, target.sub(origin).normalize()).intersectObjects(meshes, false)[0];
      return hit ? body.worldToLocal(hit.point.clone()).z : null;
    };
    const front = surfaceZ(3), back = surfaceZ(-3);
    if (front == null || back == null || front - back < 0.02) return null;
    return Math.min(1, Math.max(0, (p.z - back) / (front - back)));
  }

  // ---------- tapping ----------
  const raycaster = new THREE.Raycaster();
  let down = null;
  // A pinch is never a tap, even when one finger lifts without moving
  const fingers = new Set();
  canvas.addEventListener('pointerdown', e => {
    fingers.add(e.pointerId);
    down = fingers.size > 1 ? null : { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  for (const end of ['pointercancel', 'pointerleave']) canvas.addEventListener(end, e => { fingers.delete(e.pointerId); if (end === 'pointercancel') down = null; });
  canvas.addEventListener('pointerup', e => {
    fingers.delete(e.pointerId);
    if (!down || !ready) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 450;
    down = null;
    if (moved < 8 && quick) pick(e);
  });

  function pick(e) {
    const r = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    // Just looking: a tap picks the spot nearest the finger and says what and when it was; tapping off
    // the spots lets it go
    if (readOnly) {
      const spot = spotAt(e.clientX - r.left, e.clientY - r.top, r);
      select(spot);
      return;
    }
    const hit = raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return;
    const point = body.worldToLocal(hit.point.clone());
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
      .applyQuaternion(body.quaternion.clone().invert());
    const regionId = regionAt(point, normal, H, depthAt(point));
    if (markers.some(m => m.regionId === regionId)) return removeRegion(regionId);
    markers.push({
      regionId, side: regionById[regionId].side, intensity: defaultIntensity(),
      modelPoint: { x: +point.x.toFixed(4), y: +point.y.toFixed(4), z: +point.z.toFixed(4) },
    });
    vibrate(8);
    drawMarkers();
    say(regionById[regionId].displayName);
    onChange(markers);
    onAdd(regionId);
  }

  let sayTimer;
  function say(text, stay = false) {
    label.textContent = text;
    label.classList.add('show');
    clearTimeout(sayTimer);
    if (!stay) sayTimer = setTimeout(() => label.classList.remove('show'), 1600);
  }

  // ---------- picking a spot ----------
  // Spots are small, more so zoomed in, so a tap takes the nearest one showing within a fingertip of it
  // rather than needing to land on it exactly. One hidden behind the body can't be picked.
  const REACH = 30;
  function spotAt(x, y, r) {
    let best = null, bestD = REACH;
    const eye = camera.position;
    for (const sp of live) {
      if (sp.gone || !sp.core.userData.marker) continue;
      const world = sp.core.getWorldPosition(new THREE.Vector3());
      const v = world.clone().project(camera);
      const d = Math.hypot(((v.x + 1) / 2) * r.width - x, ((1 - v.y) / 2) * r.height - y);
      if (d >= bestD) continue;
      const dir = world.clone().sub(eye), far = dir.length();
      const block = new THREE.Raycaster(eye, dir.normalize(), 0, far).intersectObjects(meshes, false)[0];
      if (block && block.distance < far - 0.04) continue;
      best = sp; bestD = d;
    }
    return best;
  }
  // The picked spot wears a thin white ring, as the strip's chosen day does
  const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), depthTest: false, transparent: true }));
  ring.renderOrder = 10;
  ring.visible = false;
  body.add(ring);
  let selected = null;
  function select(sp) {
    selected = sp;
    ring.visible = !!sp;
    if (!sp) { label.classList.remove('show'); return; }
    vibrate(4);
    const m = sp.core.userData.marker;
    say(m.label ?? regionById[m.regionId].displayName, true);
  }
  function placeRing() {
    if (!selected) return;
    if (selected.gone || !selected.core.userData.marker) return select(null);
    ring.position.copy(selected.core.position);
    ring.scale.setScalar(Math.max(0.05, selected.core.scale.x * 0.026 * 2 * 1.9));
  }

  // ---------- sizing & loop ----------
  const resize = () => {
    const { width, height } = stage.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  let introStart = null;
  let wasConnected = false;
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    if (root.isConnected) wasConnected = true;
    else if (wasConnected) return dispose();
    const t = clock.getElapsedTime();
    // Entrance: the figure turns in and settles
    if (introStart != null) {
      const k = Math.min(1, (performance.now() - introStart) / 1100);
      const ease = 1 - Math.pow(1 - k, 3);
      body.rotation.y = (1 - ease) * -0.9;
      body.scale.setScalar(0.92 + 0.08 * ease);
      skin.opacity = ease;
      if (k === 1) introStart = null;
    }
    if (readOnly) { easeMarkers(); placeRing(); }
    // Softer on a light page, where the glow is painted on rather than adding light
    // The look can change while it's open (light by day, dark from 5pm), so the glows follow it
    const base = light() ? 0.5 : 1, blend = glowBlend();
    for (const s of markerGroup.children) {
      if (!s.isSprite) continue;
      if (s.material.blending !== blend) { s.material.blending = blend; s.material.needsUpdate = true; }
      s.material.opacity = base * (0.65 + 0.35 * Math.sin(t * 3 + s.userData.pulse));
    }
    controls.update();
    renderer.render(scene, camera);
  });
  skin.transparent = true;
  skin.opacity = 0;

  function dispose() {
    renderer.setAnimationLoop(null);
    ro.disconnect();
    controls.dispose();
    renderer.dispose();
  }

  root.setMarkers = arr => {
    markers.splice(0, markers.length, ...arr.map(({ regionId, side, intensity, quality, modelPoint }) => ({ regionId, side, intensity, quality, modelPoint: modelPoint ?? null })));
    drawMarkers();
    onChange(markers);
  };
  /** Just looking: swaps in a new set of spots, keeping their size and label. */
  root.showMarkers = arr => { select(null); markers.splice(0, markers.length, ...arr); drawMarkers(); };
  return root;
}

// ---------- body scan ----------

// From the feet to the top of the head, as the light rises (the usual order for a body scan)
const SCAN_PARTS = [[0.06, 'Feet'], [0.28, 'Lower legs'], [0.45, 'Knees and thighs'], [0.56, 'Hips'], [0.64, 'Lower back and belly'],
  [0.74, 'Chest and upper back'], [0.8, 'Shoulders and arms'], [0.86, 'Neck'], [0.93, 'Face'], [1.01, 'Top of the head']];
// One slow pass up the body; about a minute per part, as guided body scans go
export const SCAN_PASS_MS = 150_000;

/**
 * The body scan: the 3D figure facing you, softly lit, with a warm band of light moving very slowly up
 * from the feet to the head. Parts already passed keep a faint glow; the part it's on is named below.
 */
export function BodyScan() {
  const canvas = h('canvas', { class: 'scan3d-canvas', 'aria-hidden': 'true' });
  const word = h('div', { class: 'scan3d-word', 'aria-live': 'polite' });
  const root = h('div', { class: 'scan3d' }, canvas, word);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 0.05, 40);
  camera.position.set(0, H * 0.52, 5.1);
  camera.lookAt(0, H * 0.5, 0);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { uScan: { value: 0 }, uH: { value: H } },
    vertexShader: `
      varying vec3 vNormal; varying float vY;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vY = world.y;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform float uScan; uniform float uH;
      varying vec3 vNormal; varying float vY;
      void main() {
        float y = vY / uH;
        vec3 n = normalize(vNormal);
        float light = 0.55 + 0.45 * max(dot(n, normalize(vec3(0.3, 0.7, 0.8))), 0.0);
        float rim = pow(1.0 - abs(n.z), 2.2);
        vec3 calm = mix(vec3(0.56, 0.52, 0.72), vec3(0.86, 0.82, 0.92), light);
        float d = y - uScan;
        float band = exp(-d * d / (2.0 * 0.045 * 0.045));
        float trail = smoothstep(0.0, 0.35, -d) * step(d, 0.0) * 0.28;
        vec3 warm = mix(vec3(1.0, 0.6, 0.48), vec3(1.0, 0.82, 0.62), light);
        vec3 col = mix(calm, mix(calm, warm, 0.45), trail * 2.0);
        col = mix(col, warm, band * 0.8);
        col += vec3(1.0, 0.85, 0.8) * rim * (0.18 + band * 0.25);
        gl_FragColor = vec4(col, 0.94);
      }`,
  });

  const body = new THREE.Group();
  scene.add(body);
  loadModel(material).then(model => body.add(model));

  const resize = () => {
    const { width, height } = root.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(root);

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const t0 = performance.now();
  let wasConnected = false, last = '';
  renderer.setAnimationLoop(now => {
    if (root.isConnected) wasConnected = true;
    else if (wasConnected) { renderer.setAnimationLoop(null); ro.disconnect(); renderer.dispose(); return; }
    const f = reduce ? 0.5 : ((now - t0) % SCAN_PASS_MS) / SCAN_PASS_MS;
    // Starts just below the feet and ends just above the head, so the light rises in and away
    material.uniforms.uScan.value = -0.06 + f * 1.14;
    // A barely-there sway, so the figure feels present rather than frozen
    body.rotation.y = reduce ? 0 : Math.sin((now - t0) / 9000) * 0.12;
    const part = (SCAN_PARTS.find(([top]) => material.uniforms.uScan.value < top) ?? SCAN_PARTS.at(-1))[1];
    if (part !== last) { last = part; word.textContent = part; }
    renderer.render(scene, camera);
  });
  return root;
}

// ---------- model ----------

async function loadModel(material) {
  for (const url of MODEL_URLS) {
    // Loaded directly (no existence check first) so the offline copy from the service worker is used
    try {
      const obj = url.endsWith('.glb')
        ? (await new (await import('three/addons/loaders/GLTFLoader.js')).GLTFLoader().loadAsync(url)).scene
        : await new (await import('three/addons/loaders/OBJLoader.js')).OBJLoader().loadAsync(url);
      obj.traverse(o => {
        if (!o.isMesh) return;
        o.material = material;
        if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      });
      return normalise(obj);
    } catch (e) {
      console.info(`No model at ${url}`, e?.message ?? e);
    }
  }
  return standInFigure(material);
}

/** Scale to height H, feet on y=0, centred, facing +Z (3ds Max exports are often Z-up). */
function normalise(obj) {
  const wrap = new THREE.Group();
  wrap.add(obj);
  let size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  if (size.z > size.y * 1.2) obj.rotation.x = -Math.PI / 2;
  obj.rotation.y += MODEL_YAW;
  obj.updateMatrixWorld(true);
  size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  obj.scale.multiplyScalar(H / size.y);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const centre = box.getCenter(new THREE.Vector3());
  obj.position.set(-centre.x, -box.min.y, -centre.z);
  return wrap;
}

/** Built-in stand-in: a smooth A-pose figure built from capsules, in the same proportions the region map uses. */
function standInFigure(material) {
  const g = new THREE.Group();
  const capsule = (r, len, x, y, z = 0, rotZ = 0, sx = 1, sz = 1) => {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 12, 28), material);
    m.position.set(x, y, z);
    m.rotation.z = rotZ;
    m.scale.set(sx, 1, sz);
    g.add(m);
  };
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 40, 32), material);
  head.position.set(0, 1.665, 0.01);
  head.scale.set(0.9, 1.12, 1);
  g.add(head);
  capsule(0.06, 0.08, 0, 1.5);                           // neck
  capsule(0.16, 0.36, 0, 1.2, 0, 0, 1.12, 0.66);         // chest and back
  capsule(0.15, 0.08, 0, 0.93, 0, 0, 1.1, 0.72);         // pelvis
  for (const s of [1, -1]) {
    capsule(0.05, 0.27, s * 0.235, 1.28, 0, s * 0.18);   // upper arm
    capsule(0.042, 0.25, s * 0.285, 0.98, 0.02, s * 0.1); // forearm
    capsule(0.078, 0.34, s * 0.095, 0.65, 0);             // thigh
    capsule(0.058, 0.33, s * 0.095, 0.27, -0.005);        // shin and calf
    const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.13, 8, 16), material);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(s * 0.095, 0.04, 0.06);
    foot.scale.set(1.1, 1, 0.8);
    g.add(foot);
  }
  return g;
}

function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** A thin white ring with a soft dark edge, so it reads on the light page as well as the dark. */
function ringTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.lineWidth = 9;
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.arc(64, 64, 50, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#fff';
  ctx.beginPath(); ctx.arc(64, 64, 50, 0, Math.PI * 2); ctx.stroke();
  return new THREE.CanvasTexture(c);
}

/** Fallback where WebGL isn't available: the regions as a list of toggles. Same interface as Body3D. */
export function RegionList({ markers, defaultIntensity = () => 5, onChange = () => {}, onAdd = () => {} }) {
  const root = h('div', { class: 'chips wrap center region-list' });
  const render = () => root.replaceChildren(...REGIONS.map(r => {
    const on = markers.some(m => m.regionId === r.regionId);
    return h('button', {
      type: 'button', class: `chip${on ? ' on' : ''}`, 'aria-pressed': String(on),
      onclick: () => {
        const i = markers.findIndex(m => m.regionId === r.regionId);
        if (i >= 0) markers.splice(i, 1);
        else markers.push({ regionId: r.regionId, side: r.side, intensity: defaultIntensity(), modelPoint: null });
        render();
        onChange(markers);
        if (i < 0) onAdd(r.regionId);
      },
    }, r.displayName);
  }));
  root.setMarkers = arr => { markers.splice(0, markers.length, ...arr.map(m => ({ ...m }))); render(); onChange(markers); };
  root.showMarkers = arr => { markers.splice(0, markers.length, ...arr); render(); };
  render();
  return root;
}
