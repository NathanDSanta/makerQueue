// 3D preview: STL, OBJ and 3MF (including Bambu Studio / MakerWorld multi-file 3MF projects)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { unzipSync, strFromU8 } from 'fflate';

const COLORS = ['#00ae42', '#e8eaed', '#2b2f33', '#f5a524', '#4c8dff', '#ef4444', '#c084fc'];
export const PREVIEWABLE = /\.(stl|3mf|obj)$/i;

let renderer, scene, camera, controls, modelGroup, grid, raf, material, current;
const $ = (id) => document.getElementById(id);
const state = { color: COLORS[0], wire: false, spin: false, files: [], itemId: null, token: 0 };

function setup() {
  if (renderer) return;
  const stage = $('viewerStage');
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.prepend(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20000);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x404850, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(1, 2, 1.5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xbfe9cf, 0.8);
  rim.position.set(-1.5, 0.8, -1.2);
  scene.add(rim);
  camera.add(new THREE.PointLight(0xffffff, 0.35));
  scene.add(camera);

  material = new THREE.MeshStandardMaterial({ color: state.color, roughness: 0.55, metalness: 0.05, flatShading: false });
  modelGroup = new THREE.Group();
  scene.add(modelGroup);

  new ResizeObserver(resize).observe(stage);

  // toolbar
  document.querySelector('.viewer-tools').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    const v = b.dataset.v;
    if (v === 'close') closeViewer();
    if (v === 'reset') frame();
    if (v === 'wire') { state.wire = !state.wire; material.wireframe = state.wire; b.classList.toggle('on', state.wire); }
    if (v === 'spin') { state.spin = !state.spin; controls.autoRotate = state.spin; b.classList.toggle('on', state.spin); }
  });
  const sw = $('swatches');
  sw.innerHTML = COLORS.map((c) => `<button style="--c:${c}" data-c="${c}" class="${c === state.color ? 'on' : ''}" title="${c}"></button>`).join('');
  sw.addEventListener('click', (e) => {
    const c = e.target.dataset.c;
    if (!c) return;
    state.color = c;
    material.color.set(c);
    sw.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.c === c));
  });
  $('viewerFiles').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (b) load(+b.dataset.i);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('viewer').hidden) closeViewer(); });
}

function resize() {
  const stage = $('viewerStage');
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function loop() {
  raf = requestAnimationFrame(loop);
  controls.update();
  renderer.render(scene, camera);
}

export function openViewer(itemId, files, start = 0) {
  setup();
  state.itemId = itemId;
  state.files = files.filter((f) => PREVIEWABLE.test(f.name));
  $('viewer').hidden = false;
  document.body.style.overflow = 'hidden';
  $('viewerFiles').innerHTML = state.files
    .map((f, i) => `<button data-i="${i}" title="${esc(f.name)}">${esc(f.name)}</button>`).join('');
  resize();
  cancelAnimationFrame(raf);
  loop();
  const idx = Math.max(0, state.files.findIndex((f) => f.id === files[start]?.id));
  load(idx);
}

export function closeViewer() {
  $('viewer').hidden = true;
  document.body.style.overflow = '';
  cancelAnimationFrame(raf);
  clearModel();
}

function clearModel() {
  modelGroup?.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  modelGroup?.clear();
  if (grid) { scene.remove(grid); grid.geometry.dispose(); grid = null; }
}

const status = (t) => { $('viewerStatus').innerHTML = t || ''; };

async function load(i) {
  const f = state.files[i];
  if (!f) return;
  const token = ++state.token;
  current = f;
  document.querySelectorAll('#viewerFiles button').forEach((b) => b.classList.toggle('on', +b.dataset.i === i));
  clearModel();
  $('viewerInfo').innerHTML = '';
  status('<span><span class="spin"></span>&nbsp; Downloading…</span>');
  try {
    const res = await fetch(`/files/${state.itemId}/${f.id}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || f.size || 0;
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      if (total && token === state.token) status(`<span><span class="spin"></span>&nbsp; Downloading… ${Math.round((got / total) * 100)}%</span>`);
    }
    if (token !== state.token) return;
    const buf = new Uint8Array(got);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    status('<span><span class="spin"></span>&nbsp; Building mesh…</span>');
    await new Promise((r) => setTimeout(r, 20));

    const ext = f.name.split('.').pop().toLowerCase();
    let geoms;
    if (ext === 'stl') geoms = [new STLLoader().parse(buf.buffer)];
    else if (ext === 'obj') {
      const obj = new OBJLoader().parse(new TextDecoder().decode(buf));
      geoms = [];
      obj.traverse((o) => { if (o.isMesh) { o.updateMatrixWorld(); geoms.push(o.geometry.clone().applyMatrix4(o.matrixWorld)); } });
    } else geoms = parse3MF(buf);
    if (token !== state.token) return;
    if (!geoms.length) throw new Error('No printable geometry found in this file');

    let tris = 0;
    for (const g of geoms) {
      if (!g.attributes.normal) g.computeVertexNormals();
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      modelGroup.add(new THREE.Mesh(g, material));
    }
    // CAD files are Z-up, three.js is Y-up
    modelGroup.rotation.set(-Math.PI / 2, 0, 0);
    modelGroup.position.set(0, 0, 0);
    modelGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(modelGroup);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    modelGroup.position.set(-center.x, -box.min.y, -center.z);

    const span = Math.max(size.x, size.z);
    const bed = span <= 256 ? 256 : Math.ceil(span / 50) * 50 + 50;
    const dark = document.documentElement.dataset.theme !== 'light';
    grid = new THREE.GridHelper(bed, bed / 10, dark ? 0x3a4144 : 0xc4cbc8, dark ? 0x24292b : 0xe1e6e3);
    grid.position.y = -0.01;
    scene.add(grid);
    frame();
    status('');
    $('viewerInfo').innerHTML = `
      <span>${size.x.toFixed(1)} × ${size.z.toFixed(1)} × ${size.y.toFixed(1)} mm</span>
      <span>${Math.round(tris).toLocaleString()} triangles</span>
      ${geoms.length > 1 ? `<span>${geoms.length} objects</span>` : ''}
      <span>${fmtSize(f.size)}</span>`;
  } catch (e) {
    if (token !== state.token) return;
    console.error(e);
    status(`<span style="color:var(--red)">Could not preview this file: ${esc(e.message)}</span>`);
  }
}

function frame() {
  const box = new THREE.Box3().setFromObject(modelGroup);
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const r = Math.max(sphere.radius, 5);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.05;
  camera.position.copy(sphere.center).add(new THREE.Vector3(0.9, 0.75, 1.1).normalize().multiplyScalar(dist));
  camera.near = dist / 100;
  camera.far = dist * 100;
  camera.updateProjectionMatrix();
  controls.target.copy(sphere.center);
  controls.update();
}

// ------------------------------------------------------------------ 3MF
// Handles the core spec plus the Production extension (p:path components) used by Bambu Studio.
function parse3MF(bytes) {
  const zip = unzipSync(bytes, { filter: (f) => /\.model$/i.test(f.name) || /_rels\/\.rels$/i.test(f.name) });
  const files = {};
  for (const [name, data] of Object.entries(zip)) files['/' + name.replace(/^\/+/, '')] = data;

  let rootPath = '/3D/3dmodel.model';
  const rels = Object.keys(files).find((k) => /^\/_rels\/\.rels$/i.test(k));
  if (rels) {
    const m = strFromU8(files[rels]).match(/Target="([^"]+\.model)"/i);
    if (m) rootPath = '/' + m[1].replace(/^\/+/, '');
  }
  if (!files[rootPath]) rootPath = Object.keys(files).find((k) => /\.model$/i.test(k));
  if (!rootPath) throw new Error('Not a valid 3MF (no model part)');

  const cache = {};
  const model = (p) => (cache[p] ||= parseModelXml(strFromU8(files[p] || new Uint8Array())));
  const root = model(rootPath);

  const out = [];
  const build = root.build.length ? root.build : Object.keys(root.objects).map((id) => ({ objectid: id, transform: null }));
  for (const item of build) {
    const positions = [];
    const path = item.path ? '/' + item.path.replace(/^\/+/, '') : rootPath;
    collect(model, path, item.objectid, toMatrix(item.transform), positions, 0);
    if (!positions.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    out.push(g);
  }
  return out;
}

function collect(model, path, objectId, matrix, out, depth) {
  if (depth > 16) return;
  const m = model(path);
  const obj = m.objects[objectId];
  if (!obj) return;
  if (obj.vertices) {
    const v = obj.vertices, t = obj.triangles, e = matrix.elements;
    for (let i = 0; i < t.length; i++) {
      const k = t[i] * 3;
      const x = v[k], y = v[k + 1], z = v[k + 2];
      out.push(
        e[0] * x + e[4] * y + e[8] * z + e[12],
        e[1] * x + e[5] * y + e[9] * z + e[13],
        e[2] * x + e[6] * y + e[10] * z + e[14],
      );
    }
  }
  for (const c of obj.components) {
    const childPath = c.path ? '/' + c.path.replace(/^\/+/, '') : path;
    collect(model, childPath, c.objectid, matrix.clone().multiply(toMatrix(c.transform)), out, depth + 1);
  }
}

function toMatrix(str) {
  const m = new THREE.Matrix4();
  if (!str) return m;
  const n = str.trim().split(/\s+/).map(Number);
  if (n.length !== 12 || n.some(isNaN)) return m;
  // 3MF uses row vectors: [x y z 1] * M, translation in the last row
  m.set(n[0], n[3], n[6], n[9], n[1], n[4], n[7], n[10], n[2], n[5], n[8], n[11], 0, 0, 0, 1);
  return m;
}

const attrs = (s) => {
  const o = {};
  for (const m of s.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) o[m[1]] = m[2];
  return o;
};

function parseModelXml(xml) {
  const objects = {};
  for (const m of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
    const a = attrs(m[1]);
    const body = m[2];
    const obj = { components: [] };
    const mesh = body.indexOf('<vertices');
    if (mesh >= 0) {
      const verts = [];
      let found = 0;
      for (const v of body.matchAll(/<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"/g)) { verts.push(+v[1], +v[2], +v[3]); found++; }
      if (!found) for (const v of body.matchAll(/<vertex\b([^>]*)\/?>/g)) { const p = attrs(v[1]); verts.push(+p.x, +p.y, +p.z); }
      const tris = [];
      found = 0;
      for (const t of body.matchAll(/<triangle\s+v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"/g)) { tris.push(+t[1], +t[2], +t[3]); found++; }
      if (!found) for (const t of body.matchAll(/<triangle\b([^>]*)\/?>/g)) { const p = attrs(t[1]); tris.push(+p.v1, +p.v2, +p.v3); }
      obj.vertices = new Float32Array(verts);
      obj.triangles = new Uint32Array(tris);
    }
    for (const c of body.matchAll(/<component\b([^>]*)\/?>/g)) {
      const p = attrs(c[1]);
      obj.components.push({ objectid: p.objectid, transform: p.transform, path: p['p:path'] || p.path });
    }
    objects[a.id] = obj;
  }
  const build = [];
  const b = xml.match(/<build\b[^>]*>([\s\S]*?)<\/build>/);
  if (b) for (const it of b[1].matchAll(/<item\b([^>]*)\/?>/g)) {
    const p = attrs(it[1]);
    if (p.printable === '0') continue;
    build.push({ objectid: p.objectid, transform: p.transform, path: p['p:path'] });
  }
  return { objects, build };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
