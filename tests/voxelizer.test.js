const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const fixtures = require('./fixtures/reconstruction-fixtures.js');

function loadRuntime() {
  const context = { window: {}, console, TextEncoder };
  vm.createContext(context);
  const root = path.resolve(__dirname, '..', 'voxelizer');
  const files = ['voxel.js', 'voxio.js'];
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    vm.runInContext(source, context, { filename: file });
  }
  return {
    Voxel: context.window.Voxel,
    VoxIO: context.window.VoxIO,
  };
}

function loadScript(file, context) {
  const root = path.resolve(__dirname, '..', 'voxelizer');
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  vm.runInContext(source, context, { filename: file });
}

function loadViewportRuntime() {
  const context = { window: {}, console };
  vm.createContext(context);
  loadScript('viewport.js', context);
  return context.window.VoxelViewport;
}

function loadProfileDepthRuntime() {
  const context = { window: {}, console };
  vm.createContext(context);
  loadScript('profile-depth.js', context);
  return context.window.VoxelProfileDepth;
}

function loadPaletteIORuntime() {
  const context = { window: {}, console };
  vm.createContext(context);
  loadScript('palette-io.js', context);
  return context.window.PaletteIO;
}

function fakeVector(x = 0, y = 0, z = 0) {
  return { x, y, z, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };
}

function fakeCamera(kind) {
  return {
    kind,
    position: fakeVector(),
    up: fakeVector(0, 1, 0),
    fov: 42,
    aspect: 1,
    zoom: 1,
    near: 0.1,
    far: 1000,
    projectionUpdates: 0,
    lookAtTarget: null,
    lookAt(target) { this.lookAtTarget = [target.x, target.y, target.z]; },
    updateProjectionMatrix() { this.projectionUpdates++; },
  };
}

function fakeCameraHarness(dimensions = [44, 44, 44], aspect = 1) {
  const Viewport = loadViewportRuntime();
  const perspectiveCamera = fakeCamera('perspective');
  const orthographicCamera = fakeCamera('orthographic');
  const controls = {
    object: null,
    target: fakeVector(),
    enableRotate: true,
    enablePan: true,
    enableZoom: true,
    autoRotate: true,
    updates: 0,
    update() { this.updates++; },
  };
  const controller = Viewport.createCameraController({ perspectiveCamera, orthographicCamera, controls, dimensions, aspect, autoRotate: true });
  return { Viewport, controller, perspectiveCamera, orthographicCamera, controls };
}

function assertModelInsideClip(camera, controls, dims) {
  const Viewport = loadViewportRuntime();
  const position = [camera.position.x, camera.position.y, camera.position.z];
  const target = [controls.target.x, controls.target.y, controls.target.z];
  const distance = Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2]);
  const radius = Viewport.boundingSphere(dims).radius;
  assert.ok(camera.near < distance - radius + 1e-9, `near ${camera.near} should be less than ${distance - radius}`);
  assert.ok(camera.far > distance + radius - 1e-9, `far ${camera.far} should be greater than ${distance + radius}`);
}

function assertModelInsideOrthoFrustum(camera, dims, mode) {
  const [x, y, z] = dims;
  const halfWidth = (camera.right - camera.left) / 2;
  const halfHeight = (camera.top - camera.bottom) / 2;
  let contentWidth = x, contentHeight = y;
  if (mode === 'profile') contentWidth = z;
  else if (mode === 'top') contentHeight = z;
  assert.ok(halfWidth >= contentWidth / 2, `frustum half-width ${halfWidth} should cover ${contentWidth / 2}`);
  assert.ok(halfHeight >= contentHeight / 2, `frustum half-height ${halfHeight} should cover ${contentHeight / 2}`);
}

function loadWorkerRuntime() {
  const messages = [];
  const transferLists = [];
  const context = {
    console,
    importScripts(...files) {
      for (const file of files) loadScript(file, context);
    },
    postMessage(message, transferList) {
      messages.push(message);
      transferLists.push(transferList || []);
    },
  };
  context.self = context;
  vm.createContext(context);
  loadScript('worker.js', context);
  return {
    dispatch(data) {
      context.onmessage({ data });
      return messages.pop();
    },
    takeTransferList() {
      return transferLists.pop();
    },
  };
}

function fakeElement(id) {
  const children = [];
  const listeners = {};
  const el = {
    id,
    tagName: String(id).toUpperCase(),
    textContent: '',
    innerHTML: '',
    value: '',
    disabled: false,
    hidden: false,
    style: {},
    className: '',
    classList: {
      toggle(cls, force) {
        const classes = new Set((el.className || '').split(/\s+/).filter(Boolean));
        if (force === undefined) {
          if (classes.has(cls)) classes.delete(cls); else classes.add(cls);
        } else if (force) {
          classes.add(cls);
        } else {
          classes.delete(cls);
        }
        el.className = [...classes].join(' ');
      },
      remove(cls) { el.classList.toggle(cls, false); },
      add(cls) { el.classList.toggle(cls, true); },
      contains(cls) { return (el.className || '').split(/\s+/).filter(Boolean).includes(cls); },
    },
    dataset: {},
    children,
    replaceChildren(...newChildren) { children.length = 0; children.push(...newChildren); },
    appendChild(child) { children.push(child); child.parentElement = el; return child; },
    append(...nodes) { children.push(...nodes); },
    removeChild(child) { const i = children.indexOf(child); if (i >= 0) children.splice(i, 1); },
    addEventListener(type, handler) { (listeners[type] ||= []).push(handler); },
    removeEventListener() {},
    dispatchEvent(event) { const list = listeners[event.type] || []; for (const handler of list) handler(event); },
    getContext() {
      return {
        clearRect() {}, fillRect() {}, drawImage() {}, fillText() {}, strokeRect() {},
        beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {},
        fill() {}, arc() {}, scale() {}, imageSmoothingEnabled: false,
      };
    },
    getAttribute(name) { return el.dataset[name] || null; },
    setAttribute(name, value) { el.dataset[name] = value; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    focus() {},
    click() {},
    remove() { if (el.parentElement && el.parentElement.removeChild) el.parentElement.removeChild(el); },
    getBoundingClientRect() { return { width: 800, height: 600 }; },
  };
  return el;
}

function fakeDocument() {
  const elements = new Map();
  return {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, fakeElement(id));
      return elements.get(id);
    },
    createElement(tag) { return fakeElement(tag); },
    createTextNode(text) { return { textContent: text }; },
    querySelectorAll() { return []; },
    querySelector(selector) {
      if (selector === '.window') {
        if (!elements.has('window')) elements.set('window', fakeElement('window'));
        return elements.get('window');
      }
      return null;
    },
    body: fakeElement('body'),
  };
}

function fakeVector3(x = 0, y = 0, z = 0) {
  return { x, y, z, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } };
}

function FakePerspectiveCamera(fov, aspect, near, far) {
  this.kind = 'perspective';
  this.position = fakeVector3();
  this.up = fakeVector3(0, 1, 0);
  this.fov = fov;
  this.aspect = aspect;
  this.near = near;
  this.far = far;
  this.zoom = 1;
  this.projectionUpdates = 0;
  this.lookAtTarget = null;
}
FakePerspectiveCamera.prototype.lookAt = function(target) { this.lookAtTarget = [target.x, target.y, target.z]; };
FakePerspectiveCamera.prototype.updateProjectionMatrix = function() { this.projectionUpdates++; };

function FakeOrthographicCamera(left, right, top, bottom, near, far) {
  this.kind = 'orthographic';
  this.position = fakeVector3();
  this.up = fakeVector3(0, 1, 0);
  this.left = left;
  this.right = right;
  this.top = top;
  this.bottom = bottom;
  this.near = near;
  this.far = far;
  this.zoom = 1;
  this.projectionUpdates = 0;
  this.lookAtTarget = null;
}
FakeOrthographicCamera.prototype.lookAt = function(target) { this.lookAtTarget = [target.x, target.y, target.z]; };
FakeOrthographicCamera.prototype.updateProjectionMatrix = function() { this.projectionUpdates++; };

function FakeOrbitControls(camera, domElement) {
  this.object = camera;
  this.target = fakeVector3();
  this.enableDamping = false;
  this.dampingFactor = 0;
  this.autoRotate = false;
  this.autoRotateSpeed = 0;
}
FakeOrbitControls.prototype.update = function() {};

function FakeGroup() {
  this.children = [];
  this.position = fakeVector3();
  this.scale = { setScalar(k) { this.k = k; } };
}
FakeGroup.prototype.add = function(child) { this.children.push(child); };
FakeGroup.prototype.remove = function(child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); };

function FakeBufferGeometry() {
  this.attributes = {};
  this.index = null;
}
FakeBufferGeometry.prototype.setAttribute = function(name, attr) { this.attributes[name] = attr; };
FakeBufferGeometry.prototype.setIndex = function(idx) { this.index = idx; };
FakeBufferGeometry.prototype.computeVertexNormals = function() {};
FakeBufferGeometry.prototype.dispose = function() {};

function FakeFloat32BufferAttribute(array, itemSize) {
  this.array = array;
  this.itemSize = itemSize;
}
FakeFloat32BufferAttribute.prototype.dispose = function() {};

function FakeMeshBasicMaterial(opts) {
  this.opts = opts || {};
  this.side = this.opts.side;
}
FakeMeshBasicMaterial.prototype.dispose = function() {};

function FakeLineBasicMaterial(opts) { this.opts = opts || {}; }
FakeLineBasicMaterial.prototype.dispose = function() {};

function FakeColor(r, g, b) { this.r = r; this.g = g; this.b = b; }
FakeColor.prototype.multiplyScalar = function(s) { this.r *= s; this.g *= s; this.b *= s; return this; };
FakeColor.prototype.setRGB = function(r, g, b) { this.r = r; this.g = g; this.b = b; return this; };

function FakeMeshStandardMaterial(opts) {
  this.opts = opts || {};
  const color = this.opts.color || {};
  this.color = { r: color.r || 0, g: color.g || 0, b: color.b || 0 };
  this.metalness = this.opts.metalness != null ? this.opts.metalness : 0;
  this.roughness = this.opts.roughness != null ? this.opts.roughness : 1;
  const emissive = this.opts.emissive || {};
  this.emissive = { r: emissive.r || 0, g: emissive.g || 0, b: emissive.b || 0 };
  this.side = this.opts.side;
}
FakeMeshStandardMaterial.prototype.dispose = function() {};

function FakeAmbientLight(color, intensity) { this.color = color; this.intensity = intensity; }
function FakeDirectionalLight(color, intensity) { this.color = color; this.intensity = intensity; this.position = fakeVector3(); }

function FakeMesh(geo, mat) {
  this.kind = 'mesh';
  this.geometry = geo;
  this.material = mat;
  this.visible = true;
  this.position = fakeVector3();
}
FakeMesh.prototype.dispose = function() {
  if (this.geometry && this.geometry.dispose) this.geometry.dispose();
  if (this.material && this.material.dispose) this.material.dispose();
};

function FakeLineSegments(geo, mat) {
  this.kind = 'wire';
  this.geometry = geo;
  this.material = mat;
  this.visible = true;
  this.position = fakeVector3();
}
FakeLineSegments.prototype.dispose = function() {
  if (this.geometry && this.geometry.dispose) this.geometry.dispose();
  if (this.material && this.material.dispose) this.material.dispose();
};

function FakeWebGLRenderer() {
  this.domElement = fakeElement('renderer-dom');
  this.domElement.width = 800;
  this.domElement.height = 600;
  this.domElement.clientWidth = 800;
  this.domElement.clientHeight = 600;
}
FakeWebGLRenderer.prototype.setPixelRatio = function() {};
FakeWebGLRenderer.prototype.setSize = function() {};
FakeWebGLRenderer.prototype.render = function() {};

function FakeVector3(x, y, z) { this.x = x; this.y = y; this.z = z; this.normalize = function() {}; }

function FakeGridHelper() { this.position = fakeVector3(); }

function FakeScene() { this.children = []; this.add = function(child) { this.children.push(child); }; }

function loadAppRuntime(setupDocument) {
  const context = {};
  context.window = context;
  context.document = fakeDocument();
  context.addEventListener = function() {};
  context.removeEventListener = function() {};
  context.setTimeout = function(fn, ms) { if (typeof fn === 'function') fn(); return 0; };
  context.clearTimeout = function() {};
  context.setInterval = function() { return 0; };
  context.clearInterval = function() {};
  context.__rafCalls = 0;
  context.requestAnimationFrame = function() { return ++context.__rafCalls; };
  context.cancelAnimationFrame = function() {};
  context.devicePixelRatio = 1;
  context.SAMPLE_SPRITES = [];
  context.ResizeObserver = undefined;
  context.location = { href: '' };
  context.console = console;
  context.structuredClone = structuredClone;
  context.TextEncoder = TextEncoder;
  context.performance = { now() { return 0; } };
  context.URL = { createObjectURL() { return 'blob:fake'; }, revokeObjectURL() {} };
  context.Blob = function Blob(parts, opts) { this.parts = parts; this.opts = opts; };
  context.THREE = {
    WebGLRenderer: FakeWebGLRenderer,
    Scene: FakeScene,
    PerspectiveCamera: FakePerspectiveCamera,
    OrthographicCamera: FakeOrthographicCamera,
    OrbitControls: FakeOrbitControls,
    GridHelper: FakeGridHelper,
    Group: FakeGroup,
    Mesh: FakeMesh,
    LineSegments: FakeLineSegments,
    BufferGeometry: FakeBufferGeometry,
    Float32BufferAttribute: FakeFloat32BufferAttribute,
    MeshBasicMaterial: FakeMeshBasicMaterial,
    MeshStandardMaterial: FakeMeshStandardMaterial,
    LineBasicMaterial: FakeLineBasicMaterial,
    AmbientLight: FakeAmbientLight,
    DirectionalLight: FakeDirectionalLight,
    Color: FakeColor,
    Vector3: FakeVector3,
    DoubleSide: 2,
  };
  if (typeof setupDocument === 'function') setupDocument(context.document);
  vm.createContext(context);
  const scripts = ['transfer.js', 'batch.js', 'worker-channel.js', 'profile-depth.js', 'viewport.js', 'voxel.js', 'voxio.js', 'palette-io.js', 'zip.js', 'app.js'];
  for (const file of scripts) loadScript(file, context);
  return context;
}

function loadLodAppRuntime() {
  return loadAppRuntime(document => {
    const selector = document.getElementById('lodSeg');
    for (const lod of ['high', 'medium', 'low']) {
      const button = fakeElement(`lod-${lod}`);
      button.dataset.lod = lod;
      button.classList.toggle('on', lod === 'high');
      button.setAttribute('aria-pressed', lod === 'high' ? 'true' : 'false');
      selector.appendChild(button);
    }
  });
}

function makeModelResult(marker) {
  return {
    grid: new Int16Array([0, 0]),
    dims: [1, 1, 2],
    voxels: 2,
    palette: [[255, 0, 0]],
    greedyFacesList: [{
      normal: [0, 0, 1],
      color: 0,
      corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
      ao: [1, 1, 1, 1],
    }],
    naiveFacesList: [],
    metrics: {},
    diagnostics: { warnings: [], views: [] },
    marker,
  };
}

function readZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tail = bytes.byteLength - 22;
  assert.equal(view.getUint32(tail, true), 0x06054b50);
  const total = view.getUint16(tail + 10, true);
  let offset = view.getUint32(tail + 16, true);
  const decoder = new TextDecoder();
  const names = [];
  for (let i = 0; i < total; i++) {
    assert.equal(view.getUint32(offset, true), 0x02014b50);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    names.push(decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen)));
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function makePixels(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (x + w * y) * 4;
      const [r, g, b, a] = fn(x, y);
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { w, h, data };
}

function occupiedZ(result, x, py) {
  const out = [], y = result.dims[1] - 1 - py;
  for (let z = 0; z < result.dims[2]; z++) if (result.grid[x + result.dims[0] * (y + result.dims[1] * z)] >= 0) out.push(z);
  return out;
}

function connectedMaterialResults(Voxel) {
  const front = fixtures.clonePixels(fixtures.connectedMaterialFront);
  const side = fixtures.clonePixels(fixtures.connectedMaterialSide);
  const alphaConfig = Voxel.createDefaultConfig(); alphaConfig.depth.layers = 6; alphaConfig.material.enabled = false;
  const materialConfig = Voxel.createDefaultConfig(); materialConfig.depth.layers = 6; materialConfig.material.tolerance = 45;
  return {
    alphaOnly: Voxel.voxelize(front, alphaConfig, { side }),
    aware: Voxel.voxelize(front, materialConfig, { side }),
  };
}

function baseOpts(extra) {
  return Object.assign({
    depth: 1,
    alpha: 0,
    colors: 32,
    greedy: true,
    depthMode: 'uniform',
    relief: 1,
    dtRound: 1,
    poissonTension: 0,
    sfsGamma: 1,
    comboMix: 0.5,
    humTorso: 0.6,
    humRound: 1,
    humPrior: 0.4,
    humHead: 0.25,
    humSmooth: 0.3,
  }, extra || {});
}

function makeVoxelResult(marker) {
  return {
    grid: new Int16Array([-1]),
    dims: [1, 1, 1],
    voxels: 0,
    palette: [],
    greedyFacesList: [],
    metrics: {},
    diagnostics: { warnings: [] },
    marker,
  };
}

function fakeCanvas(w, h, fill = [0, 0, 0, 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = fill[3];
  }
  return {
    width: w,
    height: h,
    getContext(type) {
      return {
        imageSmoothingEnabled: false,
        drawImage() {},
        getImageData() { return { data }; },
        clearRect() {}, fillRect() {}, fillText() {}, strokeRect() {},
        beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {},
        fill() {}, arc() {}, scale() {},
      };
    },
  };
}

test('alpha 0 no voxeliza pixeles totalmente transparentes', () => {
  const { Voxel } = loadRuntime();
  assert.equal(Voxel.normalizeConfig({}).material.enabled, true);
  const pixels = makePixels(1, 1, () => [12, 34, 56, 0]);
  const result = Voxel.voxelize(pixels, baseOpts({ alpha: 0 }), {});
  assert.equal(result.voxels, 0);
  assert.deepEqual(Array.from(result.dims), [1, 1, 1]);
});

test('la cuantizacion remapea colores excedentes sin borrar voxeles', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(161, 1, x => [x, 0, 255 - x, 255]);
  const result = Voxel.voxelize(pixels, baseOpts({ colors: 32 }), {});
  assert.equal(result.voxels, 161);
  assert.equal(result.palette.length, 32);
});

test('el visual hull respeta la profundidad pedida en multivista', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(3, 1, () => [255, 255, 255, 255]);
  const shallow = Voxel.voxelize(front, baseOpts({ depth: 1 }), { side });
  const deep = Voxel.voxelize(front, baseOpts({ depth: 6 }), { side });
  assert.equal(shallow.dims[2], 1);
  assert.equal(shallow.voxels, 1);
  assert.equal(deep.dims[2], 6);
  assert.equal(deep.voxels, 6);
});

test('profundidad 64 conserva las 64 columnas del perfil sin limite legacy 32', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(64, 1, () => [255, 255, 255, 255]);
  const result = Voxel.voxelize(front, baseOpts({ depth: 64, materialAwareness: false }), { side });
  assert.equal(Voxel.normalizeConfig({ depth: 64 }).depth.layers, 64);
  assert.deepEqual(Array.from(result.dims), [1, 1, 64]);
  assert.equal(result.voxels, 64);
});

test('profundidad maxima 256 acepta el grid exacto y rechaza un solo plano extra', () => {
  const { Voxel } = loadRuntime();
  assert.equal(Voxel.MAX_DEPTH_LAYERS, 256);
  assert.equal(Voxel.MAX_VOXEL_COUNT, 256 ** 3);
  assert.equal(Voxel.normalizeConfig({ depth: 999 }).depth.layers, 256);
  const exact = makePixels(256, 256, (x, y) => x === 0 && y === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const result = Voxel.voxelize(exact, baseOpts({ depth: 256, materialAwareness: false }), {});
  assert.deepEqual(Array.from(result.dims), [256, 256, 256]);
  assert.equal(result.voxels, 256);
  const over = makePixels(257, 256, () => [0, 0, 0, 0]);
  assert.throws(
    () => Voxel.voxelize(over, baseOpts({ depth: 256, materialAwareness: false }), {}),
    error => error.code === 'VOXEL_BUDGET_EXCEEDED'
  );
});

test('Match profile usa el ancho de la frame lateral ya cortada del spritesheet', () => {
  const ProfileDepth = loadProfileDepthRuntime();
  const context = { window: {}, console, structuredClone, TextEncoder };
  vm.createContext(context); loadScript('batch.js', context);
  const sideSheet = makePixels(128, 64, (x, y) => [x, y, 0, 255]);
  const selectedFrame = context.window.VoxelBatch.slicePixels(sideSheet, { c: 2, r: 1 }, 1);
  const match = ProfileDepth.actionState({ views: [{ role: 'side', pixels: selectedFrame }] }, 256);
  assert.equal(selectedFrame.w, 64);
  assert.deepEqual({ enabled: match.enabled, depth: match.depth, sourceWidth: match.sourceWidth, clamped: match.clamped }, {
    enabled: true, depth: 64, sourceWidth: 64, clamped: false,
  });
  const capped = ProfileDepth.actionState({ views: [{ role: 'side', pixels: makePixels(300, 1, () => [0, 0, 0, 255]) }] }, 256);
  assert.deepEqual({ depth: capped.depth, clamped: capped.clamped }, { depth: 256, clamped: true });
});

test('Match profile usa right como vista lateral visible y conserva side como compatibilidad', () => {
  const ProfileDepth = loadProfileDepthRuntime();
  const right = makePixels(72, 1, x => x >= 20 && x < 50
    ? [255, 255, 255, 255]
    : [0, 0, 0, 0]);
  const side = makePixels(48, 1, () => [255, 255, 255, 255]);
  const visible = ProfileDepth.actionState({ views: [{ role: 'right', pixels: right }] }, 256);
  assert.deepEqual({ enabled: visible.enabled, depth: visible.depth, sourceWidth: visible.sourceWidth, opaqueWidth: visible.opaqueWidth }, {
    enabled: true, depth: 30, sourceWidth: 72, opaqueWidth: 30,
  });
  const compatible = ProfileDepth.actionState({ views: [{ role: 'side', pixels: side }] }, 256);
  assert.deepEqual({ enabled: compatible.enabled, depth: compatible.depth, sourceWidth: compatible.sourceWidth }, {
    enabled: true, depth: 48, sourceWidth: 48,
  });
  const preferred = ProfileDepth.actionState({ views: [{ role: 'side', pixels: side }, { role: 'right', pixels: right }] }, 256);
  assert.deepEqual({ sourceWidth: preferred.sourceWidth, opaqueWidth: preferred.opaqueWidth }, {
    sourceWidth: 72, opaqueWidth: 30,
  });
});

test('Match profile queda deshabilitado sin vista lateral y no infiere desde frontal', () => {
  const ProfileDepth = loadProfileDepthRuntime();
  const match = ProfileDepth.actionState({ views: [{ role: 'top', pixels: makePixels(64, 64, () => [0, 0, 0, 0]) }] }, 256);
  assert.equal(match.enabled, false);
  assert.equal(match.depth, null);
  assert.equal(match.status, ProfileDepth.STATUS.NO_SIDE_VIEW);
});

test('Match profile rechaza pixels laterales con bytes invalidos', () => {
  const ProfileDepth = loadProfileDepthRuntime();
  const badLength = { views: [{ role: 'side', pixels: { w: 4, h: 4, data: new Uint8Array(4) } }] };
  const match = ProfileDepth.actionState(badLength, 256);
  assert.equal(match.enabled, false);
  assert.equal(match.depth, null);
  assert.equal(match.sourceWidth, null);
  assert.equal(match.clamped, false);
  assert.equal(match.status, ProfileDepth.STATUS.INVALID_SIDE_PIXELS);
  assert.equal(match.busy, false);
  assert.equal(match.disabled, true);
  const nonTyped = { views: [{ role: 'side', pixels: { w: 1, h: 1, data: [0, 0, 0, 255] } }] };
  assert.equal(ProfileDepth.actionState(nonTyped, 256).status, ProfileDepth.STATUS.INVALID_SIDE_PIXELS);
});

test('Match profile se deshabilita durante preview o batch', () => {
  const ProfileDepth = loadProfileDepthRuntime();
  const side = makePixels(64, 64, () => [255, 255, 255, 255]);
  const previewBusy = ProfileDepth.actionState({ views: [{ role: 'side', pixels: side }] }, 256, { previewBusy: true });
  assert.equal(previewBusy.busy, true);
  assert.equal(previewBusy.disabled, true);
  const batchBusy = ProfileDepth.actionState({ views: [{ role: 'side', pixels: side }] }, 256, { batchBusy: true });
  assert.equal(batchBusy.busy, true);
  assert.equal(batchBusy.disabled, true);
  const idle = ProfileDepth.actionState({ views: [{ role: 'side', pixels: side }] }, 256);
  assert.equal(idle.busy, false);
  assert.equal(idle.disabled, false);
});

test('diagnostico de perfil separa compresion de IoU sobre el grid', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(64, 1, () => [255, 255, 255, 255]);
  const compressed = Voxel.voxelize(front, baseOpts({ depth: 32, materialAwareness: false }), { side });
  const view = compressed.diagnostics.views[0];
  assert.equal(view.iou, 1, 'the resampled grid projection can remain exact');
  assert.deepEqual(JSON.parse(JSON.stringify(view.profileResolution)), {
    sourceWidth: 64,
    gridDepth: 32,
    compressionRatio: 0.5,
    downsampled: true,
    label: 'Profile 64 → 32 layers',
  });
  assert.ok(compressed.diagnostics.warnings.some(warning => warning.code === 'PROFILE_DOWNSAMPLED'));
  const exact = Voxel.voxelize(front, baseOpts({ depth: 64, materialAwareness: false }), { side });
  assert.equal(exact.diagnostics.views[0].profileResolution.downsampled, false);
  assert.ok(!exact.diagnostics.warnings.some(warning => warning.code === 'PROFILE_DOWNSAMPLED'));
});

test('poses ortograficas respetan los ejes canonicos frontal perfil y cenital', () => {
  const Viewport = loadViewportRuntime();
  const right = pose => {
    const direction = pose.target.map((value, index) => value - pose.position[index]);
    return [
      direction[1] * pose.up[2] - direction[2] * pose.up[1],
      direction[2] * pose.up[0] - direction[0] * pose.up[2],
      direction[0] * pose.up[1] - direction[1] * pose.up[0],
    ].map(value => value === 0 ? 0 : Math.sign(value));
  };
  assert.deepEqual(Array.from(right(Viewport.orthographicPose('front', [64, 64, 64]))), [1, 0, 0]);
  assert.deepEqual(Array.from(right(Viewport.orthographicPose('profile', [64, 64, 64]))), [0, 0, 1]);
  assert.deepEqual(Array.from(right(Viewport.orthographicPose('top', [64, 64, 64]))), [1, 0, 0]);
  assert.deepEqual(Array.from(Viewport.orthographicPose('top', [64, 64, 64]).up), [0, 0, -1]);
});

test('frustum ortografico encuadra el modelo segun modo y aspect ratio', () => {
  const Viewport = loadViewportRuntime();
  const front = Viewport.orthographicFrustum('front', [40, 20, 80], 2, 1);
  const profile = Viewport.orthographicFrustum('profile', [40, 20, 80], 2, 1);
  const top = Viewport.orthographicFrustum('top', [40, 20, 80], 2, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(front)), { left: -20, right: 20, top: 10, bottom: -10 });
  assert.deepEqual(JSON.parse(JSON.stringify(profile)), { left: -40, right: 40, top: 20, bottom: -20 });
  assert.deepEqual(JSON.parse(JSON.stringify(top)), { left: -80, right: 80, top: 40, bottom: -40 });
});

test('controlador recorre modos y restaura preferencia de rotacion en perspectiva', () => {
  const { controller, perspectiveCamera, orthographicCamera, controls } = fakeCameraHarness();
  assert.equal(controller.mode, 'perspective');
  assert.equal(controller.activeCamera, perspectiveCamera);
  assert.equal(controls.enableRotate, true);
  assert.equal(controls.enablePan, true);
  assert.equal(controls.autoRotate, true);

  controller.setMode('front');
  assert.equal(controller.mode, 'front');
  assert.equal(controller.activeCamera, orthographicCamera);
  assert.equal(controls.enableRotate, false);
  assert.equal(controls.enablePan, false);
  assert.equal(controls.autoRotate, false);

  controller.setMode('profile');
  assert.equal(controller.mode, 'profile');
  assert.equal(controller.activeCamera, orthographicCamera);

  controller.setMode('top');
  assert.equal(controller.mode, 'top');
  assert.equal(controller.activeCamera, orthographicCamera);

  controller.setMode('perspective');
  assert.equal(controller.mode, 'perspective');
  assert.equal(controller.activeCamera, perspectiveCamera);
  assert.equal(controls.autoRotate, true, 'auto-rotate preference must be restored');
  assert.equal(controls.enableRotate, true);
  assert.equal(controls.enablePan, true);
});

test('modelo 1x1x256 permanece dentro del frustum y clip en todo modo, reset, resize y cambio material', () => {
  const dims = [1, 1, 256];
  const { controller, perspectiveCamera, orthographicCamera, controls } = fakeCameraHarness(dims, 1);
  for (const mode of ['perspective', 'front', 'profile', 'top']) {
    controller.setMode(mode);
    controller.reset();
    const camera = mode === 'perspective' ? perspectiveCamera : orthographicCamera;
    assertModelInsideClip(camera, controls, dims);
    if (mode !== 'perspective') assertModelInsideOrthoFrustum(camera, dims, mode);

    controller.resize(2);
    assertModelInsideClip(camera, controls, dims);
    if (mode !== 'perspective') assertModelInsideOrthoFrustum(camera, dims, mode);

    const materialDims = [2, 2, 256];
    controller.setDimensions(materialDims);
    assertModelInsideClip(camera, controls, materialDims);
    if (mode !== 'perspective') assertModelInsideOrthoFrustum(camera, materialDims, mode);
  }
});

test('exportOBJ referencia el MTL solicitado sin AO', () => {
  const { Voxel, VoxIO } = loadRuntime();
  const pixels = makePixels(1, 1, () => [200, 120, 80, 255]);
  const result = Voxel.voxelize(pixels, baseOpts({ depth: 2 }), {});
  const exported = VoxIO.exportOBJ(result, { scale: 1, useAO: false, mtlName: 'hero.mtl' });
  assert.match(exported.obj, /mtllib hero\.mtl/);
  assert.doesNotMatch(exported.obj, /mtllib model\.mtl/);
});

test('exportOBJ referencia el MTL solicitado con AO', () => {
  const { Voxel, VoxIO } = loadRuntime();
  const pixels = makePixels(1, 1, () => [120, 180, 240, 255]);
  const result = Voxel.voxelize(pixels, baseOpts({ depth: 2 }), {});
  const exported = VoxIO.exportOBJ(result, {
    scale: 1,
    useAO: true,
    aoStrength: 0.8,
    annotateAO: Voxel.annotateAO,
    mtlName: 'hero-ao.mtl',
  });
  assert.match(exported.obj, /mtllib hero-ao\.mtl/);
  assert.match(exported.obj, /usemtl voxel/);
  assert.doesNotMatch(exported.obj, /mtllib model\.mtl/);
});

test('voxel.js expone Voxel en globalThis para compatibilidad con workers', () => {
  const context = { console };
  vm.createContext(context);
  loadScript('voxel.js', context);
  assert.ok(context.Voxel);
  assert.equal(typeof context.Voxel.voxelize, 'function');
});

test('fixtures de reconstruccion son payloads validos e independientes tras clonar', () => {
  const { Voxel } = loadRuntime();
  const pixelFixtures = {
    frontL: fixtures.frontL,
    sideFullDepth: fixtures.sideFullDepth,
    topFullDepth: fixtures.topFullDepth,
    depthMapGradient: fixtures.depthMapGradient,
    disconnectedUnequal: fixtures.disconnectedUnequal,
    connectedMaterialFront: fixtures.connectedMaterialFront,
    connectedMaterialSide: fixtures.connectedMaterialSide,
  };
  for (const [name, original] of Object.entries(pixelFixtures)) {
    const cloned = fixtures.clonePixels(original);
    const validated = Voxel.validatePixels(cloned);
    assert.equal(validated.w, original.w, name);
    assert.equal(validated.h, original.h, name);
    assert.equal(validated.data.length, original.w * original.h * 4, name);
    assert.notEqual(validated.data, original.data, name);
    cloned.data[0] = 99;
    assert.notEqual(original.data[0], 99, name);
  }
});

test('la config versionada por defecto conserva el grid legacy actual', () => {
  const { Voxel } = loadRuntime();
  const pixels = fixtures.clonePixels(fixtures.frontL);
  const legacy = Voxel.defaultLegacyOptions();
  const config = Voxel.createDefaultConfig();
  const previous = Voxel.voxelize(pixels, legacy, {});
  const current = Voxel.voxelize(pixels, config, {});
  assert.deepEqual(Array.from(current.dims), Array.from(previous.dims));
  assert.deepEqual(Array.from(current.grid), Array.from(previous.grid));
  assert.deepEqual(current.palette, previous.palette);
});

test('normalizeConfig migra opciones legacy parciales sin perder defaults', () => {
  const { Voxel } = loadRuntime();
  const config = Voxel.normalizeConfig({
    alpha: 18,
    colors: 12,
    depth: 5,
    depthMode: 'combo',
    comboMix: 0.75,
    greedy: false,
    scale: 2.5,
    silhouette: { resampling: 'bilinear' },
    reconstruction: { mode: 'weighted', threshold: 0.6, sideWeight: 2.5 },
    alignment: { side: { offsetX: 8, rotation: 90, scale: 1.5 } },
    mesh: { ao: true, aoStrength: 0.35 },
  });
  assert.equal(config.version, 3);
  assert.equal(config.silhouette.alphaThreshold, 18);
  assert.equal(config.silhouette.resampling, 'bilinear');
  assert.equal(config.palette.colors, 12);
  assert.equal(config.depth.layers, 5);
  assert.equal(config.depth.profile, 'combo');
  assert.equal(config.depth.comboMix, 0.75);
  assert.equal(config.reconstruction.mode, 'weighted');
  assert.equal(config.reconstruction.threshold, 0.6);
  assert.equal(config.reconstruction.sideWeight, 2.5);
  assert.equal(config.mesh.greedy, false);
  assert.equal(config.mesh.scale, 2.5);
  assert.equal(config.mesh.ao, true);
  assert.equal(config.mesh.aoStrength, 0.35);
  assert.equal(config.alignment.side.offsetX, 8);
  assert.equal(config.alignment.side.rotation, 90);
  assert.equal(config.alignment.side.scale, 1.5);
  assert.equal(config.alignment.top.scale, 1);
});

test('voxelize devuelve metricas por etapa y estimacion de memoria', () => {
  const { Voxel } = loadRuntime();
  const result = Voxel.voxelize(fixtures.clonePixels(fixtures.frontL), Voxel.createDefaultConfig(), {
    side: fixtures.clonePixels(fixtures.sideFullDepth),
    top: fixtures.clonePixels(fixtures.topFullDepth),
  });
  assert.ok(result.metrics);
  assert.ok(result.metrics.totalMs >= 0);
  assert.ok(result.metrics.memoryEstimateBytes > 0);
  assert.ok(Object.prototype.hasOwnProperty.call(result.metrics.stageMs, 'normalizeConfig'));
  assert.ok(Object.prototype.hasOwnProperty.call(result.metrics.stageMs, 'prepareDepth'));
  assert.ok(Object.prototype.hasOwnProperty.call(result.metrics.stageMs, 'prepareSilhouettes'));
  assert.ok(Object.prototype.hasOwnProperty.call(result.metrics.stageMs, 'calculateOccupancy'));
  assert.ok(Object.prototype.hasOwnProperty.call(result.metrics.stageMs, 'extractMesh'));
});

test('worker conserva la configuracion normalizada en la respuesta', () => {
  const worker = loadWorkerRuntime();
  const message = worker.dispatch({
    jobId: 'job-1',
    pixels: fixtures.clonePixels(fixtures.frontL),
    opts: {
      silhouette: { alphaThreshold: 12, resampling: 'bilinear' },
      depth: { layers: 4, profile: 'dt', dtRound: 0.4 },
      reconstruction: { mode: 'weighted', threshold: 0.8, topWeight: 1.7 },
      mesh: { ao: true, aoStrength: 0.5, greedy: false },
    },
    views: {
      side: fixtures.clonePixels(fixtures.sideFullDepth),
    },
  });
  assert.equal(message.jobId, 'job-1');
  assert.equal(message.ok, true);
  assert.equal(message.result.configVersion, 3);
  assert.equal(message.result.config.silhouette.alphaThreshold, 12);
  assert.equal(message.result.config.silhouette.resampling, 'bilinear');
  assert.equal(message.result.config.depth.layers, 4);
  assert.equal(message.result.config.depth.profile, 'dt');
  assert.equal(message.result.config.depth.dtRound, 0.4);
  assert.equal(message.result.config.reconstruction.mode, 'weighted');
  assert.equal(message.result.config.reconstruction.threshold, 0.8);
  assert.equal(message.result.config.reconstruction.topWeight, 1.7);
  assert.equal(message.result.config.mesh.ao, true);
  assert.equal(message.result.config.mesh.greedy, false);
});

test('material-aware ya no filtra geometria (solo color)', () => {
  const { Voxel } = loadRuntime();
  const { alphaOnly, aware } = connectedMaterialResults(Voxel);
  // Material awareness no longer affects voxel EXISTENCE, only COLOR.
  // Both results should have the same geometry / voxel count.
  assert.equal(aware.voxels, alphaOnly.voxels, 'material-aware debe tener la misma geometria que alpha-only');
  assert.deepEqual(occupiedZ(aware, 0, 1), occupiedZ(alphaOnly, 0, 1), 'cluster 0 debe ocupar el mismo rango Z');
});

test('material-aware conserva el volumen del material estructural compatible', () => {
  const { Voxel } = loadRuntime();
  const { aware } = connectedMaterialResults(Voxel);
  // With geometry/color separation, all Z layers are occupied regardless of material
  assert.deepEqual(occupiedZ(aware, 2, 1), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(occupiedZ(aware, 3, 1), [0, 1, 2, 3, 4, 5]);
  const structural = aware.diagnostics.material.clusters.find(cluster => cluster.supported);
  assert.ok(structural.structuralVoxels > 0);
});

test('material-aware conserva detalles decorativos solo en la superficie frontal', () => {
  const { Voxel } = loadRuntime();
  const { aware } = connectedMaterialResults(Voxel);
  const black = aware.palette.findIndex(color => color[0] < 12 && color[1] < 12 && color[2] < 12);
  assert.ok(black >= 0);
  assert.equal(Array.from(aware.grid).filter(index => index === black).length, 1);
  assert.ok(aware.greedyFacesList.some(face => face.normal[2] === 1 && face.color === black));
  assert.ok(aware.diagnostics.material.unmatchedFrontMaterials.some(item => item.surfaceOnly));
  assert.equal(aware.diagnostics.material.decorativeFrontFaceArea, 1);
});

test('tolerancia perceptual afecta color no geometria', () => {
  const { Voxel } = loadRuntime();
  const front = fixtures.clonePixels(fixtures.connectedMaterialFront);
  const side = fixtures.clonePixels(fixtures.connectedMaterialSide);
  for (let i = 0; i < side.w * side.h; i++) {
    if (side.data[i * 4] === 245) {
      side.data[i * 4] = 220;
      side.data[i * 4 + 1] = 165;
      side.data[i * 4 + 2] = 20;
    }
  }
  const tolerant = Voxel.createDefaultConfig(); tolerant.depth.layers = 6; tolerant.material.tolerance = 45;
  const exactish = Voxel.createDefaultConfig(); exactish.depth.layers = 6; exactish.material.tolerance = 5;
  const wide = Voxel.voxelize(front, tolerant, { side });
  const narrow = Voxel.voxelize(front, exactish, { side });
  // Tolerance no longer affects geometry, only color
  assert.equal(wide.voxels, narrow.voxels, 'tolerance no debe afectar las capas ocupadas');
});

test('material-aware degrada exactamente a alpha-only con metadata mask-only', () => {
  const { Voxel } = loadRuntime();
  const front = fixtures.clonePixels(fixtures.connectedMaterialFront);
  const maskOnly = fixtures.makePixels(6, 4, (z, y) => (z >= 1 || (z === 0 && y >= 1)) ? [0, 0, 0, 255] : [0, 0, 0, 0]);
  const alpha = Voxel.createDefaultConfig(); alpha.depth.layers = 6; alpha.material.enabled = false;
  const aware = Voxel.createDefaultConfig(); aware.depth.layers = 6;
  const views = { views: [{ id: 'mask', role: 'side', pixels: maskOnly, materialEvidence: false }] };
  const expected = Voxel.voxelize(front, alpha, views);
  const actual = Voxel.voxelize(front, aware, views);
  assert.deepEqual(Array.from(actual.grid), Array.from(expected.grid));
  assert.equal(actual.diagnostics.material.reason, 'mask-only');
  assert.ok(actual.diagnostics.warnings.some(warning => warning.code === 'MATERIAL_RGB_MISSING'));
  assert.deepEqual(JSON.parse(JSON.stringify(actual.diagnostics.views[0].material)), {
    eligible: false, evaluated: false, applied: false, compatible: 0, incompatible: 0, compatibility: null,
  });
});

test('RGB negro puro es evidencia material valida sin sentinel implicito', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [0, 0, 0, 255]);
  const side = makePixels(3, 1, () => [0, 0, 0, 255]);
  const result = Voxel.voxelize(front, { depth: { layers: 3 } }, { side });
  assert.equal(result.diagnostics.material.active, true);
  assert.equal(result.diagnostics.material.reason, 'active');
  assert.equal(result.diagnostics.views[0].material.evaluated, true);
  // Material compatibility no longer affects geometry, only color assignment
});

test('config v1 sin campos materiales preserva el grid alpha legacy', () => {
  const { Voxel } = loadRuntime();
  const front = fixtures.clonePixels(fixtures.connectedMaterialFront);
  const side = fixtures.clonePixels(fixtures.connectedMaterialSide);
  const migrated = Voxel.normalizeConfig({ version: 1, depth: { layers: 6 } });
  const alpha = Voxel.createDefaultConfig(); alpha.depth.layers = 6; alpha.depth.localWidthAware = false; alpha.material.enabled = false;
  assert.equal(migrated.material.enabled, false);
  assert.deepEqual(
    Array.from(Voxel.voxelize(front, migrated, { side }).grid),
    Array.from(Voxel.voxelize(front, alpha, { side }).grid)
  );
});

test('configs v1 y v2 sin campos materiales reproducen exactamente el grid previo', () => {
  const { Voxel } = loadRuntime();
  const front = fixtures.clonePixels(fixtures.connectedMaterialFront);
  const side = fixtures.clonePixels(fixtures.connectedMaterialSide);
  const alpha = Voxel.createDefaultConfig(); alpha.depth.layers = 6; alpha.depth.localWidthAware = false; alpha.material.enabled = false;
  const expected = Array.from(Voxel.voxelize(front, alpha, { side }).grid);
  for (const version of [1, 2]) {
    const migrated = Voxel.normalizeConfig({ version, depth: { layers: 6 } });
    assert.equal(migrated.material.enabled, false);
    assert.deepEqual(Array.from(Voxel.voxelize(front, migrated, { side }).grid), expected, `v${version}`);
    const unknownOnly = Voxel.normalizeConfig({ version, depth: { layers: 6 }, material: { pluginMetadata: 'ignored' } });
    assert.equal(unknownOnly.material.enabled, false, `unknown-only v${version}`);
    assert.deepEqual(Array.from(Voxel.voxelize(front, unknownOnly, { side }).grid), expected, `unknown-only v${version}`);
  }
});

test('diagnosticos distinguen ausencia, desactivado, fuerza cero, mask-only y activo', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [180, 30, 40, 255]);
  const side = makePixels(2, 1, () => [180, 30, 40, 255]);
  const absent = Voxel.voxelize(front, { depth: { layers: 2 } }, {});
  assert.equal(absent.diagnostics.material.reason, 'no-auxiliary-views');
  assert.equal(absent.diagnostics.material.requested, true);
  assert.equal(absent.diagnostics.material.active, false);
  assert.equal(absent.diagnostics.warnings.some(warning => warning.stage === 'material'), false);
  const disabled = Voxel.voxelize(front, { depth: { layers: 2 }, material: { enabled: false } }, { side });
  assert.equal(disabled.diagnostics.material.reason, 'disabled');
  assert.equal(disabled.diagnostics.material.requested, false);
  assert.equal(disabled.diagnostics.material.effective, false);
  const zero = Voxel.voxelize(front, { depth: { layers: 2 }, material: { strength: 0 } }, { side });
  assert.equal(zero.diagnostics.material.reason, 'zero-strength');
  assert.equal(zero.diagnostics.material.requested, true);
  assert.equal(zero.diagnostics.material.effective, false);
  const mask = Voxel.voxelize(front, { depth: { layers: 2 } }, { views: [{ role: 'side', pixels: side, materialEvidence: false }] });
  assert.equal(mask.diagnostics.material.reason, 'mask-only');
  const active = Voxel.voxelize(front, { depth: { layers: 2 } }, { side });
  assert.equal(active.diagnostics.material.reason, 'active');
  assert.equal(active.diagnostics.material.active, true);
});

test('vista sin pixels compatibles registra incompatibilidad sin eliminar geometria', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [220, 20, 20, 255]);
  const side = makePixels(3, 1, () => [220, 20, 20, 255]);
  const top = makePixels(1, 3, () => [20, 40, 220, 255]);
  for (const mode of ['strict', 'weighted']) {
    const config = Voxel.createDefaultConfig();
    config.depth.layers = 3; config.reconstruction.mode = mode; config.reconstruction.threshold = 1; config.material.strength = 0.6;
    const result = Voxel.voxelize(front, config, { side, top });
    // Geometry should survive even with incompatible materials
    assert.ok(result.voxels > 0, mode + ': voxels should exist with incompatible material');
    const topDiagnostic = result.diagnostics.views.find(view => view.role === 'top').material;
    assert.equal(topDiagnostic.evaluated, true);
    assert.equal(topDiagnostic.compatibility, 0);
    // Material incompatibility no longer affects geometry, only color assignment
  }
});

test('detalle frontal no colorea caras +Z internas de cavidades desconectadas', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(2, 1, x => x === 0 ? [150, 35, 170, 255] : [0, 0, 0, 255]);
  const side = makePixels(3, 1, z => z === 1 ? [0, 0, 0, 0] : [150, 35, 170, 255]);
  const result = Voxel.voxelize(front, { depth: { layers: 3 }, material: { tolerance: 30 } }, { side });
  const black = result.palette.findIndex(color => color.every(value => value < 12));
  const y = 0;
  assert.ok(black >= 0);
  const faces = JSON.parse(JSON.stringify(result.greedyFacesList));
  const internal = faces.find(face => face.normal[2] === 1 && face.corners.every(point => point[2] === 1)
    && Math.min(...face.corners.map(point => point[0])) <= 1 && Math.max(...face.corners.map(point => point[0])) >= 2);
  assert.ok(internal);
  assert.notEqual(internal.color, black);
  assert.ok(faces.some(face => face.normal[2] === 1 && face.color === black && face.corners.every(point => point[2] === 3)));
  assert.deepEqual(occupiedZ(result, 1, y), [0, 2]);
});

test('weighted incorpora compatibilidad material, diagnosticos, overlays y memoria acotada', () => {
  const { Voxel } = loadRuntime();
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 6;
  config.reconstruction.mode = 'weighted';
  config.reconstruction.threshold = 1;
  config.material.tolerance = 45;
  const result = Voxel.voxelize(fixtures.clonePixels(fixtures.connectedMaterialFront), config, {
    side: fixtures.clonePixels(fixtures.connectedMaterialSide),
  });
  const view = result.diagnostics.views[0];
  assert.equal(result.diagnostics.material.active, true);
  assert.ok(view.materialCoverage > 0);
  assert.ok(view.materialCandidateCompatibility >= 0 && view.materialCandidateCompatibility < 1);
  assert.equal(view.materialOverlay.length, 24);
  // Material overlay now shows initial match/mismatch from prepareMaterialEvidence,
  // not from per-voxel candidates (those were part of the old geometry+color coupling)
  assert.ok(result.metrics.materialEvidenceBytes > 0);
  assert.ok(result.metrics.materialEvidenceBytes <= 8 * 1024 * 1024);
  assert.equal(result.metrics.materialEvidenceBytes, result.diagnostics.material.memoryBytes);
  assert.ok(result.metrics.materialCompareWork > 0 && result.metrics.materialCompareWork <= 64 * 1024 * 1024);
  assert.ok(result.metrics.memoryEstimateBytes >= result.metrics.materialEvidenceBytes);
  assert.equal(result.config.material.enabled, true);
  assert.equal(result.legacyOptions.materialAwareness, true);
});

test('worker serializa configuracion y diagnosticos material-aware completos', () => {
  const worker = loadWorkerRuntime();
  const message = worker.dispatch({
    jobId: 'material-job',
    pixels: fixtures.clonePixels(fixtures.connectedMaterialFront),
    opts: { depth: 6, materialAwareness: true, materialTolerance: 45, materialStrength: 0.7 },
    views: { side: fixtures.clonePixels(fixtures.connectedMaterialSide) },
  });
  assert.equal(message.ok, true);
  assert.equal(message.result.config.material.tolerance, 45);
  assert.equal(message.result.config.material.strength, 0.7);
  assert.equal(message.result.diagnostics.material.active, true);
  assert.ok(ArrayBuffer.isView(message.result.diagnostics.views[0].materialOverlay));
  assert.ok(message.result.diagnostics.warnings.some(warning => warning.code === 'SURFACE_ONLY_DETAILS'));
  const transferList = worker.takeTransferList();
  assert.ok(Array.isArray(transferList) && transferList.length > 0);
  assert.equal(new Set(transferList).size, transferList.length, 'transfer buffers must be deduplicated');
  assert.ok(transferList.includes(message.result.grid.buffer));
  assert.ok(transferList.includes(message.result.diagnostics.views[0].materialOverlay.buffer));
  assert.ok(transferList.every(buffer => Number.isInteger(buffer.byteLength)));
});

test('presupuesto de comparacion material degrada a alpha-only antes del trabajo cuadratico', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 10000, (x, y) => y === 0 ? [150, 35, 170, 255] : [0, 0, 0, 0]);
  const side = makePixels(64, 10000, () => [150, 35, 170, 255]);
  const alpha = Voxel.createDefaultConfig(); alpha.depth.layers = 64; alpha.material.enabled = false;
  const aware = Voxel.createDefaultConfig(); aware.depth.layers = 64;
  const expected = Voxel.voxelize(front, alpha, { side });
  const actual = Voxel.voxelize(front, aware, { side });
  assert.deepEqual(Array.from(actual.grid), Array.from(expected.grid));
  assert.equal(actual.diagnostics.material.reason, 'material-compare-budget');
  assert.ok(actual.diagnostics.warnings.some(warning => warning.code === 'MATERIAL_COMPARE_BUDGET'));
  assert.ok(actual.metrics.materialCompareWork <= 64 * 1024 * 1024);
});

test('ruta publica normalizada limita bytes transformados con profundidad legal', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(4096, 64, () => [0, 0, 0, 0]);
  const largeTop = makePixels(4096, 96, () => [255, 0, 0, 255]);
  assert.throws(
    () => Voxel.voxelize(front, { depth: { layers: 64 } }, { views: Array.from({ length: 8 }, (_, index) => ({
      id: `top-${index}`, role: 'top', pixels: largeTop,
    })) }),
    error => error.code === 'TRANSFORMED_VIEW_BUDGET_EXCEEDED'
  );
});

test('presupuesto incluye lookups de ocupacion y degrada antes de reconstruir', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(512, 256, () => [150, 35, 170, 255]);
  const side = makePixels(64, 256, (z) => z === 0 ? [150, 35, 170, 255] : [0, 0, 0, 0]);
  const top = makePixels(512, 64, (x, z) => x === 0 && z === 0 ? [150, 35, 170, 255] : [0, 0, 0, 0]);
  const views = { views: [
    ...Array.from({ length: 4 }, (_, index) => ({ id: `side-${index}`, role: 'side', pixels: side })),
    ...Array.from({ length: 4 }, (_, index) => ({ id: `top-${index}`, role: 'top', pixels: top })),
  ] };
  const config = Voxel.createDefaultConfig(); config.depth.layers = 64;
  const result = Voxel.voxelize(front, config, views);
  assert.equal(result.diagnostics.material.reason, 'material-occupancy-budget');
  assert.equal(result.diagnostics.material.active, false);
  assert.equal(result.metrics.materialOccupancyCompareWork, 0);
  assert.ok(result.metrics.materialOccupancyCompareWorkEstimate + result.metrics.materialPrepareCompareWork > 64 * 1024 * 1024);
  assert.ok(result.diagnostics.warnings.some(warning => warning.code === 'MATERIAL_OCCUPANCY_BUDGET'));
});

test('contabilidad material cerca de 8 MiB incluye arrays fijos, rangos y overlays', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(4096, 63, () => [150, 35, 170, 255]);
  const top = makePixels(4096, 64, (x) => x === 0 ? [150, 35, 170, 255] : [0, 0, 0, 0]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 64;
  const result = Voxel.voxelize(front, config, { views: Array.from({ length: 4 }, (_, index) => ({
    id: `near-cap-${index}`, role: 'top', pixels: top,
  })) });
  assert.equal(result.metrics.materialEvidenceBytes, 8149203);
  assert.ok(result.metrics.materialEvidenceBytes > 7.75 * 1024 * 1024, result.metrics.materialEvidenceBytes);
  assert.ok(result.metrics.materialEvidenceBytes <= 8 * 1024 * 1024);
  assert.equal(result.metrics.materialEvidenceBytes, result.diagnostics.material.memoryBytes);
  assert.equal(result.diagnostics.material.reason, 'active');
  assert.ok(result.diagnostics.material.clusters[0].acceptedZSpan);
  assert.ok(result.diagnostics.views.every(view => view.materialOverlay && view.materialOverlay.length === 4096 * 64));
});

test('la alineacion multivista respeta el espejo horizontal esperado', () => {
  const { Voxel } = loadRuntime();
  const side = makePixels(3, 3, (x, y) => (x === 0 && y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig();
  config.silhouette.alphaThreshold = 1;
  config.depth.layers = 3;
  config.alignment.side.flipX = true;
  const silhouettes = Voxel.prepareSilhouettes(config, { side }, [3, 3, 3]);
  assert.equal(silhouettes.previews.side.bounds.minX, 2);
  assert.equal(silhouettes.previews.side.bounds.maxX, 2);
  assert.equal(silhouettes.previews.side.bounds.minY, 1);
  assert.equal(silhouettes.previews.side.bounds.maxY, 1);
});

test('el autoajuste por bounding box elimina margenes al preparar la vista lateral', () => {
  const { Voxel } = loadRuntime();
  const side = makePixels(6, 6, (x, y) => (x >= 2 && x <= 3 && y >= 1 && y <= 4 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  const manual = Voxel.createDefaultConfig();
  manual.silhouette.alphaThreshold = 1;
  manual.depth.layers = 4;
  const auto = Voxel.createDefaultConfig();
  auto.silhouette.alphaThreshold = 1;
  auto.depth.layers = 4;
  auto.alignment.side.autoFit = true;
  const manualPrep = Voxel.prepareSilhouettes(manual, { side }, [4, 4, 4]);
  const autoPrep = Voxel.prepareSilhouettes(auto, { side }, [4, 4, 4]);
  assert.ok(autoPrep.previews.side.bounds.width > manualPrep.previews.side.bounds.width);
  assert.equal(autoPrep.previews.side.bounds.width, 4);
  assert.equal(autoPrep.previews.side.bounds.height, 4);
});

test('autoalineacion mapea solo ejes comparables en el espacio destino de cada proyeccion', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(100, 80, (x, y) => x >= 20 && x < 60 && y >= 10 && y < 70 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const back = makePixels(50, 40, (x, y) => x >= 20 && x < 30 && y >= 5 && y < 30 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const side = makePixels(30, 40, (x, y) => x < 10 && y >= 10 && y < 30 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const left = makePixels(60, 40, (x, y) => x >= 40 && y >= 10 && y < 30 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const right = makePixels(20, 160, (x, y) => x >= 10 && y >= 60 && y < 100 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const top = makePixels(50, 20, (x, y) => x >= 5 && x < 15 && y < 5 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const aligned = Voxel.autoAlignViews([
    { role: 'front', pixels: front },
    { role: 'back', pixels: back },
    { role: 'side', pixels: side },
    { role: 'left', pixels: left },
    { role: 'right', pixels: right },
    { role: 'top', pixels: top },
  ], 0, true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(aligned.slice(1).map(view => [view.role, view.autoOffsetX, view.autoOffsetY]))),
    [['back', 10, 10], ['side', 0, 10], ['left', 0, 10], ['right', 0, 20], ['top', 20, 0]]
  );
});

test('autoalineacion respeta alpha 0 para siluetas con alpha bajo', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(4, 4, (x, y) => x === 1 && y === 3 ? [255, 255, 255, 1] : [0, 0, 0, 0]);
  const side = makePixels(4, 4, (x, y) => x === 3 && y === 1 ? [255, 255, 255, 1] : [0, 0, 0, 0]);
  const aligned = Voxel.autoAlignViews([{ role: 'front', pixels: front }, { role: 'side', pixels: side }], 0, true);
  assert.deepEqual({ offsetX: aligned[1].autoOffsetX, offsetY: aligned[1].autoOffsetY }, { offsetX: 0, offsetY: 2 });
});

test('autoalineacion no calcula offsets con alignment.autoAlign apagado', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(4, 4, (x, y) => y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const side = makePixels(4, 4, (x, y) => y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const aligned = Voxel.autoAlignViews([{ role: 'front', pixels: front }, { role: 'side', pixels: side }], 0, false);
  assert.deepEqual({ offsetX: aligned[1].autoOffsetX, offsetY: aligned[1].autoOffsetY }, { offsetX: 0, offsetY: 0 });
});

test('autoalineacion alinea bounds finales despues de transforms base y autoFit por vista', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(12, 10, (x, y) => x >= 3 && x <= 8 && y >= 2 && y <= 8 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const back = makePixels(6, 5, (x, y) => x >= 1 && x <= 3 && y <= 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const side = makePixels(4, 5, (x, y) => x >= 1 && x <= 2 && y >= 1 && y <= 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const top = makePixels(6, 4, (x, y) => x <= 2 && y <= 2 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const config = Voxel.createDefaultConfig();
  config.silhouette.alphaThreshold = 0;
  config.depth.layers = 8;
  config.alignment.autoAlign = true;
  config.alignment.side.autoFit = true;
  const descriptors = [
    { role: 'back', pixels: back },
    { role: 'side', pixels: side },
    { role: 'top', pixels: top },
  ];
  const aligned = Voxel.applyAutoAlignment(config, [{ role: 'front', pixels: front }, ...descriptors]);
  const silhouettes = Voxel.prepareSilhouettes(Voxel.normalizeConfig(aligned), { views: descriptors }, [12, 10, 8]);
  const bounds = Object.fromEntries(silhouettes.prepared.map(view => [view.role, view.bounds]));
  const frontBounds = Voxel.opaqueBounds(front, 0);
  const frontCenter = (frontBounds.minX + frontBounds.maxX) / 2;
  assert.equal(bounds.side.maxY, frontBounds.maxY);
  assert.equal((bounds.top.minX + bounds.top.maxX) / 2, frontCenter);
  assert.equal(bounds.back.maxY, frontBounds.maxY);
  assert.equal((bounds.back.minX + bounds.back.maxX) / 2, 11 - frontCenter);
});

test('app activa autoAlign por defecto y el opt-out conserva side autoFit base', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  assert.equal(dbg.state.opts.alignment.autoAlign, true);
  const front = makePixels(4, 4, (x, y) => y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const side = makePixels(4, 4, (x, y) => y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const views = [{ role: 'front', pixels: front }, { role: 'side', pixels: side }];
  const active = dbg.cloneOpts(dbg.state.opts, views);
  assert.equal(active.alignment.autoByView['side-0'].offsetY, 2);
  const optedOut = structuredClone(dbg.state.opts);
  optedOut.alignment.autoAlign = false;
  optedOut.alignment.side.autoFit = true;
  const disabled = dbg.cloneOpts(optedOut, views);
  assert.deepEqual(JSON.parse(JSON.stringify(disabled.alignment.autoByView)), {});
  const [normalizedSide] = win.Voxel.normalizeViewInputs({ views: [{ role: 'side', pixels: side }] }, win.Voxel.normalizeConfig(disabled));
  assert.equal(normalizedSide.transform.autoFit, true);
});

test('normalizeViewInputs compone manual, rol, id y descriptor por campo', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(3, 3, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  Object.assign(config.alignment.side, { offsetX: 1, offsetY: 2, scale: 1.1, rotation: 5, flipX: false });
  config.alignment.byView = {
    left: { offsetY: 7, rotation: 15 },
    camera: { offsetX: 9, flipX: true },
  };
  const [view] = Voxel.normalizeViewInputs({ views: [{
    id: ' camera ', role: 'left', pixels, transform: { scale: 2 },
  }] }, Voxel.normalizeConfig(config));
  assert.deepEqual(JSON.parse(JSON.stringify(view.transform)), {
    offsetX: 9, offsetY: 7, scale: 2, rotation: 15, flipX: true, autoFit: false,
  });
});

test('normalizeViewInputs recorta ids y resuelve duplicados sin colisiones', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(3, 3, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  config.alignment.byView = {
    ' camera ': { offsetX: 7 },
    'camera-2': { offsetX: 9 },
    left: { offsetX: 1 },
    right: { offsetX: 2 },
  };
  const views = Voxel.normalizeViewInputs({ views: [
    { id: ' camera ', role: 'left', pixels },
    { id: 'camera', role: 'right', pixels },
  ] }, Voxel.normalizeConfig(config));
  assert.deepEqual(
    JSON.parse(JSON.stringify(views.map(view => [view.id, view.transform.offsetX]))),
    [['camera', 7], ['camera-2', 9]]
  );
});

test('autoByView usa la identidad unica de cada descriptor aunque compartan rol', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(6, 6, (x, y) => y === 5 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const descriptors = [
    { role: 'side', pixels: makePixels(6, 6, (x, y) => y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]) },
    { role: 'side', pixels: makePixels(6, 6, (x, y) => y === 2 ? [255, 255, 255, 255] : [0, 0, 0, 0]) },
    { id: 'side', role: 'side', pixels: makePixels(6, 6, (x, y) => y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]) },
  ];
  const config = Voxel.createDefaultConfig();
  config.silhouette.alphaThreshold = 0;
  config.alignment.byView.side = { flipX: true };
  const aligned = Voxel.applyAutoAlignment(config, [{ role: 'front', pixels: front }, ...descriptors]);
  assert.deepEqual(JSON.parse(JSON.stringify(aligned.alignment.autoByView)), {
    'side-0': { offsetY: 4 },
    'side-1': { offsetY: 3 },
    side: { offsetY: 2 },
  });
  const normalized = Voxel.normalizeViewInputs({ views: descriptors }, Voxel.normalizeConfig(aligned));
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalized.map(view => [view.id, view.autoOffsetY, view.transform.flipX]))),
    [['side-0', 4, true], ['side-1', 3, true], ['side', 2, true]]
  );
  assert.ok(descriptors.every((view, index) => index === 2 || !Object.prototype.hasOwnProperty.call(view, 'id')));
});

test('alignment.byView aplica el offset de back unicamente a la vista back', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(3, 3, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  config.alignment.side.offsetX = 4;
  config.alignment.side.offsetY = -2;
  config.alignment.byView = { back: { offsetX: 7, offsetY: 3 } };
  const views = Voxel.normalizeViewInputs({ views: [
    { role: 'back', pixels },
    { role: 'right', pixels },
  ] }, Voxel.normalizeConfig(config));
  assert.deepEqual({ offsetX: views[0].transform.offsetX, offsetY: views[0].transform.offsetY }, { offsetX: 7, offsetY: 3 });
  assert.deepEqual({ offsetX: views[1].transform.offsetX, offsetY: views[1].transform.offsetY }, { offsetX: 4, offsetY: -2 });
});

test('alignment.byView mantiene offsets distintos de left y right con los ajustes manuales compartidos', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(3, 3, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  Object.assign(config.alignment.side, { offsetX: 5, offsetY: 1, scale: 1.25, rotation: 15, flipX: true });
  config.alignment.byView = {
    left: { offsetX: 8, offsetY: -3 },
    right: { offsetX: -4, offsetY: 6 },
  };
  const views = Voxel.normalizeViewInputs({ views: [
    { role: 'left', pixels },
    { role: 'right', pixels },
  ] }, Voxel.normalizeConfig(config));
  assert.deepEqual(
    JSON.parse(JSON.stringify(views.map(view => ({ role: view.role, offsetX: view.transform.offsetX, offsetY: view.transform.offsetY })))),
    [{ role: 'left', offsetX: 8, offsetY: -3 }, { role: 'right', offsetX: -4, offsetY: 6 }]
  );
  assert.ok(views.every(view => view.transform.scale === 1.25 && view.transform.rotation === 15 && view.transform.flipX));
});

test('cloneOpts compone autoalineacion sin mutar overrides manuales', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  Object.assign(dbg.state.opts.alignment.side, { offsetX: 5, offsetY: 2, rotation: 10 });
  dbg.state.opts.alignment.byView = { right: { rotation: 20 } };
  const front = makePixels(4, 4, (x, y) => y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const right = makePixels(4, 4, (x, y) => y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const cloned = dbg.cloneOpts(dbg.state.opts, [{ role: 'front', pixels: front }, { role: 'right', pixels: right }]);
  assert.deepEqual(JSON.parse(JSON.stringify(cloned.alignment.byView)), { right: { rotation: 20 } });
  assert.deepEqual(JSON.parse(JSON.stringify(cloned.alignment.autoByView)), { 'right-0': { offsetY: 1 } });
  assert.deepEqual(
    { offsetX: cloned.alignment.side.offsetX, offsetY: cloned.alignment.side.offsetY },
    { offsetX: 5, offsetY: 2 }
  );
});

test('los ajustes manuales laterales conservan su comportamiento sin overrides por vista', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(3, 3, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  Object.assign(config.alignment.side, { offsetX: 6, offsetY: -4, scale: 1.5, rotation: -20, flipX: true });
  const views = Voxel.normalizeViewInputs({ views: ['side', 'left', 'right'].map(role => ({ role, pixels })) }, Voxel.normalizeConfig(config));
  assert.ok(views.every(view => view.transform.offsetX === 6 && view.transform.offsetY === -4));
  assert.ok(views.every(view => view.transform.scale === 1.5 && view.transform.rotation === -20 && view.transform.flipX));
});

test('cloneOpts sin autoalineacion conserva las opciones actuales sin cambios', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  dbg.state.autoAlignment = {};
  const before = structuredClone(dbg.state.opts);
  const cloned = dbg.cloneOpts();
  assert.deepEqual(JSON.parse(JSON.stringify(cloned)), JSON.parse(JSON.stringify(before)));
  assert.notEqual(cloned, dbg.state.opts);
});

test('applyAutoAlignment es idempotente y limpia autoByView al desactivar', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(4, 4, (x, y) => y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const right = makePixels(4, 4, (x, y) => y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const views = [{ role: 'front', pixels: front }, { role: 'right', pixels: right }];
  const config = Voxel.createDefaultConfig();
  config.alignment.byView = { right: { rotation: 20 } };
  const first = Voxel.applyAutoAlignment(config, views);
  const second = Voxel.applyAutoAlignment(first, views);
  assert.deepEqual(JSON.parse(JSON.stringify(second.alignment.autoByView)), JSON.parse(JSON.stringify(first.alignment.autoByView)));
  assert.deepEqual(JSON.parse(JSON.stringify(second.alignment.byView)), { right: { rotation: 20 } });
  second.alignment.autoAlign = false;
  const disabled = Voxel.applyAutoAlignment(second, views);
  assert.deepEqual(JSON.parse(JSON.stringify(disabled.alignment.autoByView)), {});
  assert.deepEqual(JSON.parse(JSON.stringify(disabled.alignment.byView)), { right: { rotation: 20 } });
});

test('rotaciones y espejos no cambian las dimensiones finales del volumen', () => {
  const { Voxel } = loadRuntime();
  const front = fixtures.clonePixels(fixtures.frontL);
  const side = fixtures.clonePixels(fixtures.sideFullDepth);
  const base = Voxel.voxelize(front, Voxel.createDefaultConfig(), { side });
  const aligned = Voxel.createDefaultConfig();
  aligned.alignment.side.rotation = 90;
  aligned.alignment.side.flipX = true;
  const result = Voxel.voxelize(front, aligned, { side });
  assert.deepEqual(Array.from(result.dims), Array.from(base.dims));
});

test('una vista ausente no altera la reconstruccion de las vistas presentes', () => {
  const { Voxel } = loadRuntime();
  const front = fixtures.clonePixels(fixtures.frontL);
  const side = fixtures.clonePixels(fixtures.sideFullDepth);
  const clean = Voxel.createDefaultConfig();
  clean.depth.layers = 4;
  const noisy = Voxel.createDefaultConfig();
  noisy.depth.layers = 4;
  noisy.alignment.top.offsetX = 14;
  noisy.alignment.top.offsetY = -9;
  noisy.alignment.top.rotation = 45;
  noisy.alignment.top.scale = 1.8;
  noisy.alignment.top.flipX = true;
  noisy.alignment.top.autoFit = true;
  const base = Voxel.voxelize(front, clean, { side });
  const same = Voxel.voxelize(front, noisy, { side });
  assert.deepEqual(Array.from(same.grid), Array.from(base.grid));
});

test('zip.js empaqueta multiples archivos en un ZIP valido', () => {
  const context = { window: {}, console, TextEncoder };
  vm.createContext(context);
  loadScript('zip.js', context);
  const zip = context.window.ZipUtil.createZip([
    { name: 'hero.obj', data: 'v 0 0 0\n' },
    { name: 'hero.mtl', data: 'newmtl voxel\n' },
    { name: 'hero.vox', data: new Uint8Array([1, 2, 3, 4]) },
  ], new Date('2024-01-02T03:04:05Z'));
  assert.ok(ArrayBuffer.isView(zip));
  assert.deepEqual(readZipEntries(zip), ['hero.obj', 'hero.mtl', 'hero.vox']);
});

test('los perfiles conservan los grids legacy v1 cuando ancho local esta desactivado', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(3, 3, (x, y) => (x === 1 || y === 1)
    ? [50 + x * 70, 60 + y * 60, 100, 255] : [0, 0, 0, 0]);
  for (const [profile, expectedGrid] of Object.entries(fixtures.legacyDepthGrids)) {
    const config = Voxel.createDefaultConfig();
    config.depth.layers = 4;
    config.depth.profile = profile;
    config.depth.localWidthAware = false;
    assert.deepEqual(Array.from(Voxel.voxelize(front, config, {}).grid), expectedGrid, profile);
  }
});

test('valida dimensiones y longitud de payload antes de reconstruir', () => {
  const { Voxel } = loadRuntime();
  assert.throws(() => Voxel.voxelize({ w: 2, h: 2, data: new Uint8Array(3) }, {}, {}), /w\*h\*4/);
  assert.throws(() => Voxel.validatePixels({ w: 0, h: 1, data: new Uint8Array() }), /positive safe integers/);
});

test('el umbral alpha usa la misma semantica estricta en frontal y auxiliares', () => {
  const { Voxel } = loadRuntime();
  const equal = makePixels(1, 1, () => [255, 0, 0, 40]);
  const config = Voxel.createDefaultConfig();
  config.silhouette.alphaThreshold = 40;
  assert.equal(Voxel.voxelize(equal, config, {}).voxels, 0);
  assert.equal(Voxel.prepareSilhouettes(config, { side: equal }, [1, 1, 1]).previews.side.bounds, null);
});

test('preprocesamiento elimina ruido, cierra huecos y mantiene defaults conservadores', () => {
  const { Voxel } = loadRuntime();
  const noise = makePixels(3, 3, (x, y) => (x === 1 && y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  const untouched = Voxel.createDefaultConfig();
  untouched.silhouette.alphaThreshold = 1;
  assert.equal(Voxel.voxelize(noise, untouched, {}).voxels, untouched.depth.layers);
  const clean = Voxel.createDefaultConfig();
  clean.silhouette.alphaThreshold = 1;
  clean.silhouette.enabled = true;
  clean.silhouette.denoiseRadius = 1;
  assert.equal(Voxel.voxelize(noise, clean, {}).voxels, 0);
  const gap = makePixels(3, 1, x => (x === 1 ? [0, 0, 0, 0] : [255, 255, 255, 255]));
  clean.silhouette.denoiseRadius = 0;
  clean.silhouette.closeRadius = 1;
  assert.ok(Voxel.preprocessPixels(gap, clean.silhouette).data[7] > 0);
});

test('nearest, area y bilinear producen remuestreos de silueta validos', () => {
  const { Voxel } = loadRuntime();
  const side = makePixels(2, 1, x => (x === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  for (const mode of ['nearest', 'area', 'bilinear']) {
    const config = Voxel.createDefaultConfig();
    config.silhouette.alphaThreshold = 1;
    config.silhouette.resampling = mode;
    const preview = Voxel.prepareSilhouettes(config, { side }, [1, 1, 4]).previews.side;
    assert.equal(preview.mask.length, 4);
    assert.ok(preview.bounds, mode);
  }
});

test('frontRatio 0, 0.5 y 1 desplaza el relieve hacia +Z frontal', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(7, 7, (x, y) => (x >= 1 && x <= 5 && y >= 1 && y <= 5) ? [255, 0, 0, 255] : [0, 0, 0, 0]);
  const occupiedZ = ratio => {
    const config = Voxel.createDefaultConfig();
    config.depth.layers = 8; config.depth.profile = 'dt'; config.depth.mode = 'asymmetric'; config.depth.frontRatio = ratio;
    const result = Voxel.voxelize(front, config, {}), zs = [];
    for (let z = 0; z < 8; z++) if (result.grid[1 + 7 * (3 + 7 * z)] >= 0) zs.push(z);
    return zs;
  };
  assert.deepEqual(occupiedZ(0), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(occupiedZ(0.5), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(occupiedZ(1), [2, 3, 4, 5, 6, 7]);
});

test('depth-map aplica fuerza e inversion y diagnostica cuando falta', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(2, 1, () => [255, 0, 0, 255]);
  const map = makePixels(2, 1, x => x ? [255, 255, 255, 255] : [0, 0, 0, 255]);
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 4; config.depth.mode = 'depthmap'; config.depth.depthMapStrength = 1;
  const normal = Voxel.voxelize(front, config, { depthMap: map });
  config.depth.invertDepthMap = true;
  const inverted = Voxel.voxelize(front, config, { depthMap: map });
  assert.notDeepEqual(Array.from(normal.grid), Array.from(inverted.grid));
  const missing = Voxel.voxelize(front, config, {});
  assert.ok(missing.diagnostics.warnings.some(w => w.code === 'DEPTH_MAP_MISSING'));
});

test('strict y weighted aplican threshold, tolerancia y pesos por vista', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(3, 1, x => x === 1 ? [0, 255, 0, 255] : [0, 0, 0, 0]);
  const strict = Voxel.createDefaultConfig(); strict.depth.layers = 3;
  assert.equal(Voxel.voxelize(front, strict, { side }).voxels, 1);
  const weighted = Voxel.createDefaultConfig(); weighted.depth.layers = 3; weighted.reconstruction.mode = 'weighted'; weighted.reconstruction.threshold = 0.5;
  assert.equal(Voxel.voxelize(front, weighted, { side }).voxels, 3);
  weighted.reconstruction.threshold = 0.75;
  assert.equal(Voxel.voxelize(front, weighted, { side }).voxels, 1);
  weighted.reconstruction.threshold = 1;
  weighted.reconstruction.sideWeight = 0;
  assert.equal(Voxel.voxelize(front, weighted, { side }).voxels, 3);
  strict.reconstruction.edgeTolerance = 1;
  assert.equal(Voxel.voxelize(front, strict, { side }).voxels, 3);
});

test('hard-front constraint puede relajarse de forma explicita en weighted', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(3, 1, x => x === 1 ? [255, 0, 0, 255] : [0, 0, 0, 0]);
  const side = makePixels(2, 1, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 2; config.reconstruction.mode = 'weighted'; config.reconstruction.threshold = 0.5;
  const constrained = Voxel.voxelize(front, config, { side });
  config.reconstruction.hardFrontConstraint = false;
  const relaxed = Voxel.voxelize(front, config, { side });
  assert.ok(relaxed.voxels > constrained.voxels);
});

test('diagnosticos identifican mascaras vacias y vistas contradictorias', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const empty = makePixels(3, 1, () => [0, 0, 0, 0]);
  const result = Voxel.voxelize(front, baseOpts({ depth: 3 }), { side: empty });
  const codes = result.diagnostics.warnings.map(w => w.code);
  assert.ok(codes.includes('EMPTY_VIEW'));
  assert.ok(codes.includes('EMPTY_RECONSTRUCTION'));
  assert.equal(result.diagnostics.views[0].role, 'side');
  assert.equal(result.debug.silhouettes.side.overlay.length, 3);
});

test('contrato views serializable conserva roles, orientacion, confianza y frames', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const full = makePixels(3, 1, () => [255, 255, 255, 255]);
  const center = makePixels(3, 1, x => x === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const views = { frame: 1, views: [{
    id: 'profile', role: 'side', confidence: 0.4, frames: [full, center],
    orientation: { projection: 'orthographic', horizontal: '+Z', vertical: '-Y' },
  }] };
  const config = Voxel.createDefaultConfig(); config.depth.layers = 3;
  const normalized = Voxel.normalizeViewInputs(views, config);
  assert.equal(normalized[0].id, 'profile');
  assert.equal(normalized[0].confidence, 0.4);
  assert.equal(normalized[0].orientation.horizontal, '+Z');
  assert.equal(Voxel.voxelize(front, config, views).voxels, 1);
  const unsupported = Voxel.voxelize(front, config, { views: [{ role: 'rear-oblique', pixels: full }] });
  assert.ok(unsupported.diagnostics.warnings.some(w => w.code === 'UNSUPPORTED_VIEW_ROLE'));
});

test('feather produce confianza espacial sin alterar la mascara binaria', () => {
  const { Voxel } = loadRuntime();
  const side = makePixels(5, 5, (x, y) => (x >= 1 && x <= 3 && y >= 1 && y <= 3) ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const config = Voxel.createDefaultConfig();
  config.silhouette.enabled = true; config.silhouette.feather = 0.5; config.silhouette.alphaThreshold = 1;
  const prepared = Voxel.prepareSilhouettes(config, { side }, [1, 5, 5]).prepared[0];
  assert.equal(prepared.mask[2 + 5 * 2], 1);
  assert.ok(prepared.confidenceMap[1 + 5] < prepared.confidenceMap[2 + 5 * 2]);
});

test('landmarks calibrados desplazan la silueta auxiliar de forma determinista', () => {
  const { Voxel } = loadRuntime();
  const side = makePixels(3, 1, x => x === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 3; config.silhouette.alphaThreshold = 1;
  const prepared = Voxel.prepareSilhouettes(config, { views: [{ role: 'side', pixels: side, landmarks: [{ source: [0.5, 0.5], target: [2.5, 0.5] }] }] }, [1, 1, 3]);
  assert.equal(prepared.previews.side.bounds.maxX, 2);
});

test('fusion auxiliar usa RGB calibrado y conserva modo frontal compatible', () => {
  const { Voxel, VoxIO } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(3, 1, () => [0, 0, 255, 255]);
  const frontOnly = Voxel.createDefaultConfig(); frontOnly.depth.layers = 3;
  const conservative = Voxel.voxelize(front, frontOnly, { side });
  assert.equal(JSON.stringify(conservative.palette), '[[255,0,0]]');
  const fusedConfig = Voxel.createDefaultConfig(); fusedConfig.depth.layers = 3; fusedConfig.color.mode = 'auxiliary';
  const fused = Voxel.voxelize(front, fusedConfig, { side });
  assert.ok(fused.palette.some(c => c[2] > c[0]));
  assert.match(VoxIO.exportOBJ(fused, { mtlName: 'fused.mtl' }).mtl, /Kd 0\.0000 0\.0000 1\.0000/);
});

test('VOX nunca envuelve el indice interno 255 al indice reservado cero', () => {
  const { VoxIO } = loadRuntime();
  const palette = Array.from({ length: 256 }, (_, i) => [i, 0, 255 - i]);
  const bytes = VoxIO.exportVox({ grid: new Int16Array([255]), dims: [1, 1, 1], palette });
  const marker = [0x58, 0x59, 0x5a, 0x49];
  let offset = -1;
  for (let i = 0; i < bytes.length - 4; i++) if (marker.every((v, j) => bytes[i + j] === v)) { offset = i; break; }
  assert.ok(offset >= 0);
  assert.equal(bytes[offset + 12 + 4 + 3], 1);
  const rgba = bytes.findIndex((_, i) => bytes[i] === 0x52 && bytes[i + 1] === 0x47 && bytes[i + 2] === 0x42 && bytes[i + 3] === 0x41);
  assert.ok(rgba >= 0);
  assert.deepEqual(Array.from(bytes.slice(rgba + 12, rgba + 16)), [255, 0, 0, 255]);
});

test('config no anuncia malla smooth no implementada', () => {
  const { Voxel } = loadRuntime();
  const config = Voxel.normalizeConfig({ mesh: { mode: 'smooth', smoothing: 1, isoLevel: 0.2 } });
  assert.equal(config.mesh.mode, 'voxel');
  assert.equal(Object.prototype.hasOwnProperty.call(config.mesh, 'smoothing'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(config.mesh, 'isoLevel'), false);
});

test('CONFIG_VERSION 3 migra v1/v2 y round-trip de campos nuevos no deriva', () => {
  const { Voxel } = loadRuntime();
  const v1 = Voxel.normalizeConfig({ version: 1, depth: { profile: 'dt' }, color: { darken: 0.41 } });
  assert.equal(v1.version, 3);
  assert.equal(v1.depth.localWidthAware, false);
  assert.equal(v1.material.enabled, false);
  const v2 = Voxel.normalizeConfig({ version: 2, depth: { layers: 6 }, reconstruction: { mode: 'strict' } });
  assert.equal(v2.version, 3);
  assert.equal(v2.material.enabled, false);
  const explicitV1 = Voxel.normalizeConfig({ version: 1, material: { enabled: true, tolerance: 31, strength: 0.4 } });
  const explicitV2 = Voxel.normalizeConfig({ version: 2, material: { enabled: true, tolerance: 29, strength: 0.3 } });
  const partialV2 = Voxel.normalizeConfig({ version: 2, material: { tolerance: 27, strength: 0.2 } });
  assert.deepEqual(JSON.parse(JSON.stringify(explicitV1.material)), { enabled: true, tolerance: 31, strength: 0.4 });
  assert.deepEqual(JSON.parse(JSON.stringify(explicitV2.material)), { enabled: true, tolerance: 29, strength: 0.3 });
  assert.deepEqual(JSON.parse(JSON.stringify(partialV2.material)), { enabled: true, tolerance: 27, strength: 0.2 });
  assert.equal(Voxel.normalizeConfig({ material: { tolerance: 999 } }).material.tolerance, 128);
  const legacy = Voxel.legacyOptionsFromConfig(Voxel.normalizeConfig({
    depth: { localWidthAware: true }, material: { enabled: true, tolerance: 37, strength: 0.72 }, color: { mode: 'auxiliary', side: 'darken', back: 'darken', darken: 0.41 },
  }));
  const roundTrip = Voxel.normalizeConfig(legacy);
  assert.equal(roundTrip.depth.localWidthAware, true);
  assert.equal(roundTrip.material.enabled, true);
  assert.equal(roundTrip.material.tolerance, 37);
  assert.equal(roundTrip.material.strength, 0.72);
  assert.equal(roundTrip.color.mode, 'auxiliary');
  assert.equal(roundTrip.color.side, 'darken');
  assert.equal(roundTrip.color.back, 'darken');
  assert.equal(roundTrip.color.darken, 0.41);
});

test('modulacion por ancho local es opt-in y no altera baseline por defecto', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(5, 3, (x, y) => (y === 1 || (x === 2 && y === 0)) ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const legacy = Voxel.createDefaultConfig(); legacy.depth.layers = 5; legacy.depth.profile = 'dt';
  const aware = Voxel.createDefaultConfig(); aware.depth.layers = 5; aware.depth.profile = 'dt'; aware.depth.localWidthAware = true;
  const legacyGrid = Array.from(Voxel.voxelize(front, legacy, {}).grid);
  const awareGrid = Array.from(Voxel.voxelize(front, aware, {}).grid);
  const explicitLegacy = Voxel.createDefaultConfig(); explicitLegacy.depth.layers = 5; explicitLegacy.depth.profile = 'dt'; explicitLegacy.depth.localWidthAware = false;
  assert.deepEqual(Array.from(Voxel.voxelize(front, explicitLegacy, {}).grid), legacyGrid);
  assert.notDeepEqual(awareGrid, legacyGrid);
});

test('dos landmarks resuelven escala, rotacion y traslacion alrededor del centro', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(10, 10, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  const view = Voxel.normalizeViewInputs({ views: [{
    role: 'top', pixels,
    landmarks: [{ source: [2, 2], target: [8, 3] }, { source: [6, 2], target: [8, 9] }],
  }] }, config)[0];
  const transform = Voxel._landmarkTransform(view, 10, 10);
  assert.ok(Math.abs(transform.scale - 1.5) < 1e-9);
  assert.ok(Math.abs(transform.rotation - 90) < 1e-9);
  assert.deepEqual(Array.from(Voxel._forwardTransformPoint([2, 2], 10, 10, transform), v => Math.round(v * 1e6) / 1e6), [8, 3]);
  assert.deepEqual(Array.from(Voxel._forwardTransformPoint([6, 2], 10, 10, transform), v => Math.round(v * 1e6) / 1e6), [8, 9]);
});

test('orientaciones no canonicas se ignoran con diagnostico estructurado', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(3, 1, () => [255, 255, 255, 255]);
  const result = Voxel.voxelize(front, { depth: { layers: 3 } }, { views: [{
    id: 'perspective-side', role: 'side', pixels: side,
    orientation: { projection: 'perspective', horizontal: '+X', vertical: '+Y' },
  }] });
  assert.equal(result.voxels, 3, 'invalid auxiliary view must be ignored');
  const warning = result.diagnostics.warnings.find(item => item.code === 'UNSUPPORTED_ORIENTATION');
  assert.equal(warning.view, 'perspective-side');
  assert.equal(warning.stage, 'input');
});

test('descriptores y landmarks malformados degradan a diagnosticos sin crash', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(1, 1, () => [255, 255, 255, 255]);
  const result = Voxel.voxelize(front, {}, { views: [null, { role: 'side', pixels: side, landmarks: [{ source: [0], target: null }] }] });
  const codes = result.diagnostics.warnings.map(item => item.code);
  assert.ok(codes.includes('MALFORMED_VIEW'));
  assert.ok(codes.includes('INVALID_LANDMARK'));
});

test('weighted con peso efectivo cero devuelve vacio y diagnostico', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const config = Voxel.createDefaultConfig();
  config.reconstruction.mode = 'weighted'; config.reconstruction.frontWeight = 0;
  config.reconstruction.sideWeight = 0; config.reconstruction.topWeight = 0;
  const result = Voxel.voxelize(front, config, {});
  assert.equal(result.voxels, 0);
  assert.ok(result.diagnostics.warnings.some(item => item.code === 'ZERO_TOTAL_WEIGHT'));
});

test('auxiliary sin fuente util conserva color frontal y politica back configurada', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [200, 100, 50, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2; config.color.mode = 'auxiliary';
  const withoutViews = Voxel.voxelize(front, config, {});
  assert.equal(JSON.stringify(withoutViews.palette), '[[200,100,50]]');
  const emptySide = makePixels(2, 1, () => [0, 0, 0, 0]);
  const ignored = Voxel.voxelize(front, config, { side: emptySide });
  assert.equal(JSON.stringify(ignored.palette), '[[200,100,50]]');
});

test('presupuestos rechazan tipos, pixels y volumen antes de asignaciones gigantes', () => {
  const { Voxel } = loadRuntime();
  assert.throws(() => Voxel.validatePixels({ w: 1, h: 1, data: [0, 0, 0, 0] }), /Uint8Array/);
  assert.throws(() => Voxel.validatePixels({ w: Number.MAX_SAFE_INTEGER, h: 2, data: new Uint8Array() }), error => error.code === 'PIXEL_DIMENSION_OVERFLOW');
  const tiny = makePixels(1, 1, () => [255, 255, 255, 255]);
  const oversized = { ...tiny, w: 4097, h: 1024, data: new Uint8Array(4097 * 1024 * 4) };
  assert.throws(() => Voxel.validatePixels(oversized), error => error.code === 'PIXEL_BUDGET_EXCEEDED');
  const largeFront = { w: 1024, h: 1024, data: new Uint8Array(1024 * 1024 * 4) };
  const config = Voxel.createDefaultConfig(); config.depth.layers = 17;
  assert.throws(() => Voxel.voxelize(largeFront, config, {}), error => error.code === 'VOXEL_BUDGET_EXCEEDED');
  config.depth.layers = 1; config.silhouette.enabled = true; config.silhouette.denoiseRadius = 16;
  assert.throws(() => Voxel.voxelize(largeFront, config, {}), error => error.code === 'MORPH_BUDGET_EXCEEDED');
  const meshFront = makePixels(200, 200, () => [255, 255, 255, 255]);
  const meshConfig = Voxel.createDefaultConfig(); meshConfig.depth.layers = 64;
  assert.throws(() => Voxel.voxelize(meshFront, meshConfig, {}), error => error.code === 'MESH_BUDGET_EXCEEDED');
});

test('previews, overlays y metricas se indexan por id para vistas del mismo rol', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(2, 1, () => [255, 255, 255, 255]);
  const result = Voxel.voxelize(front, { depth: { layers: 2 } }, { views: [
    { id: 'left-profile', role: 'side', pixels: side }, { id: 'right-profile', role: 'side', pixels: side },
  ] });
  assert.deepEqual(Object.keys(result.debug.views).sort(), ['left-profile', 'right-profile']);
  assert.deepEqual(Object.keys(result.metrics.viewBytes).sort(), ['left-profile', 'right-profile']);
  assert.ok(result.debug.views['left-profile'].overlay);
  assert.ok(result.debug.views['right-profile'].overlay);
});

test('depth-map strength compara espesor neutro, medio y completo', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(2, 1, () => [255, 0, 0, 255]);
  const map = makePixels(2, 1, x => x ? [255, 255, 255, 255] : [0, 0, 0, 255]);
  const voxelsAt = strength => {
    const config = Voxel.createDefaultConfig(); config.depth.layers = 4; config.depth.mode = 'depthmap'; config.depth.depthMapStrength = strength;
    return Voxel.voxelize(front, config, { depthMap: map }).voxels;
  };
  assert.equal(voxelsAt(0), 8);
  assert.ok(voxelsAt(0.5) < voxelsAt(0));
  assert.ok(voxelsAt(1) < voxelsAt(0.5));
});

test('VOX rechaza mas de 255 colores usados en lugar de corromper RGBA', () => {
  const { VoxIO } = loadRuntime();
  const palette = Array.from({ length: 256 }, (_, i) => [i, (i * 17) & 255, (i * 31) & 255]);
  assert.throws(() => VoxIO.exportVox({ grid: Int16Array.from({ length: 256 }, (_, i) => i), dims: [256, 1, 1], palette }), /at most 255/);
});

test('VOX total bytes igual a 1096 mas cuatro por voxel ocupado', () => {
  const { VoxIO } = loadRuntime();
  const palette = [[255, 0, 0], [0, 255, 0]];
  const grid = new Int16Array([-1, 0, 1, -1]);
  const bytes = VoxIO.exportVox({ grid, dims: [2, 2, 1], palette });
  assert.equal(bytes.length, VoxIO.VOX_FIXED_BYTES + 2 * 4);
  assert.equal(bytes.length, 1096 + 2 * 4);
});

test('VOX rechaza exportacion que excede el presupuesto de bytes antes de asignar', () => {
  const { VoxIO } = loadRuntime();
  const dims = [256, 256, 64];
  const grid = new Int16Array(dims[0] * dims[1] * dims[2]).fill(0);
  const palette = [[255, 0, 0]];
  assert.throws(() => VoxIO.exportVox({ grid, dims, palette }), error => error.code === 'VOX_EXPORT_BUDGET_EXCEEDED');
});

test('transfer helper deduplica buffers compartidos y clona payloads', () => {
  const context = { window: {}, console, structuredClone };
  vm.createContext(context); loadScript('transfer.js', context);
  const array = new Uint8Array([1, 2, 3]);
  const payload = { a: array, nested: [array] };
  assert.equal(context.window.VoxelTransfer.buffers(payload).length, 1);
  const clone = context.window.VoxelTransfer.clone(payload);
  clone.a[0] = 9;
  assert.equal(array[0], 1);
});

test('worker channel preserva worker idle, cancela pending y expone fallback', async () => {
  const context = { window: {}, console, structuredClone, setTimeout, clearTimeout };
  vm.createContext(context); loadScript('transfer.js', context); loadScript('worker-channel.js', context);
  const instances = [];
  class FakeWorker {
    constructor() { this.terminated = false; instances.push(this); }
    postMessage(payload) { this.payload = payload; }
    terminate() { this.terminated = true; }
  }
  const result = () => makeVoxelResult();
  const channel = context.window.VoxelWorkerChannel.create({ WorkerCtor: FakeWorker, voxelize: result, transfer: context.window.VoxelTransfer });
  const first = channel.run(makePixels(1, 1, () => [0, 0, 0, 0]), {}, {});
  instances[0].onmessage({ data: { jobId: instances[0].payload.jobId, ok: true, result: result() } });
  await first;
  channel.cancelPending('stale');
  assert.equal(instances[0].terminated, false, 'idle worker must be preserved');
  const second = channel.run(makePixels(1, 1, () => [0, 0, 0, 0]), {}, {});
  channel.cancelPending('stale');
  await assert.rejects(second, /stale/);
  assert.equal(instances[0].terminated, true);
  const fallback = context.window.VoxelWorkerChannel.create({ WorkerCtor: null, voxelize: result, transfer: context.window.VoxelTransfer });
  const degraded = await fallback.run(makePixels(1, 1, () => [0, 0, 0, 0]), {}, {});
  assert.equal(degraded.metrics.workerMode, 'main-thread');
  assert.ok(degraded.diagnostics.warnings.some(item => item.code === 'WORKER_FALLBACK'));
});

test('reconstruccion moderada mantiene metricas y tiempo de ejecucion acotados', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(64, 64, (x, y) => (x > 7 && x < 56 && y > 7 && y < 56) ? [x * 4, y * 4, 128, 255] : [0, 0, 0, 0]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 16;
  const started = Date.now(), result = Voxel.voxelize(front, config, {}), elapsed = Date.now() - started;
  assert.ok(elapsed < 2000, `elapsed=${elapsed}ms`);
  assert.ok(result.metrics.memoryEstimateBytes >= result.grid.byteLength);
  assert.ok(result.metrics.faceEstimateBytes > 0);
  assert.ok(result.metrics.bytesPerVoxel > 0);
});

test('presupuesto de caras rechaza checkerboards antes de crear objetos de malla', () => {
  const { Voxel } = loadRuntime();
  const dims = [64, 64, 64], grid = new Int16Array(dims[0] * dims[1] * dims[2]).fill(-1);
  for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) {
    if ((x + y + z) % 2 === 0) grid[x + dims[0] * (y + dims[1] * z)] = 0;
  }
  assert.throws(() => Voxel.extractMesh(grid, dims, Voxel.createDefaultConfig()), error => error.code === 'FACE_BUDGET_EXCEEDED');
});

test('presupuestos auxiliares limitan cantidad, pixels y morfologia individual y agregada', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 255, 255, 255]);
  const tiny = makePixels(1, 1, () => [255, 255, 255, 255]);
  assert.throws(() => Voxel.voxelize(front, {}, { views: Array.from({ length: 9 }, (_, index) => ({ id: `v${index}`, role: 'side', pixels: tiny })) }), error => error.code === 'VIEW_COUNT_BUDGET_EXCEEDED');

  const oversized = { w: 4097, h: 1024, data: new Uint8Array(4) };
  const oversizedResult = Voxel.voxelize(front, {}, { views: [{ id: 'oversized', role: 'side', pixels: oversized }] });
  assert.ok(oversizedResult.diagnostics.warnings.some(warning => warning.code === 'PIXEL_BUDGET_EXCEEDED' && warning.view === 'oversized'));

  const large = makePixels(2048, 1536, () => [255, 255, 255, 255]);
  assert.throws(() => Voxel.voxelize(front, {}, { views: [0, 1, 2].map(index => ({ id: `large${index}`, role: 'side', pixels: large })) }), error => error.code === 'AUX_PIXEL_BUDGET_EXCEEDED');

  const individual = makePixels(1024, 1024, () => [255, 255, 255, 255]);
  const individualConfig = Voxel.createDefaultConfig(); individualConfig.silhouette.enabled = true; individualConfig.silhouette.closeRadius = 4;
  assert.throws(() => Voxel.voxelize(front, individualConfig, { side: individual }), error => error.code === 'AUX_MORPH_BUDGET_EXCEEDED');

  const aggregate = makePixels(512, 512, () => [255, 255, 255, 255]);
  const aggregateConfig = Voxel.createDefaultConfig(); aggregateConfig.silhouette.enabled = true; aggregateConfig.silhouette.closeRadius = 3;
  assert.throws(() => Voxel.voxelize(front, aggregateConfig, { views: [0, 1, 2].map(index => ({ id: `morph${index}`, role: 'side', pixels: aggregate })) }), error => error.code === 'AUX_MORPH_TOTAL_BUDGET_EXCEEDED');
});

test('DT y Combo conservan grids v1 exactos en componentes desconectados desiguales', () => {
  const { Voxel } = loadRuntime();
  for (const mode of ['dt', 'combo']) {
    const config = Voxel.createDefaultConfig();
    config.depth.layers = 6; config.depth.profile = mode; config.depth.relief = 1; config.depth.localWidthAware = false;
    const result = Voxel.voxelize(fixtures.clonePixels(fixtures.disconnectedUnequal), config, {});
    assert.deepEqual(Array.from(result.grid), fixtures.disconnectedLegacyGrids[mode], mode);
    config.depth.localWidthAware = true;
    const local = Voxel.voxelize(fixtures.clonePixels(fixtures.disconnectedUnequal), config, {});
    assert.notDeepEqual(Array.from(local.grid), fixtures.disconnectedLegacyGrids[mode], `${mode} component-local mode must remain opt-in`);
  }
});

test('calibracion de dos landmarks con flipX mapea ambos puntos', () => {
  const { Voxel } = loadRuntime();
  const view = {
    pixels: makePixels(10, 10, () => [255, 255, 255, 255]),
    transform: { offsetX: 0, offsetY: 0, scale: 1, rotation: 0, flipX: true, autoFit: false },
    landmarks: [{ source: [2, 2], target: [8, 3] }, { source: [6, 2], target: [8, 9] }],
  };
  const transform = Voxel._landmarkTransform(view, 10, 10);
  for (const mark of view.landmarks) {
    const mapped = Voxel._forwardTransformPoint(mark.source, 10, 10, transform);
    assert.ok(Math.abs(mapped[0] - mark.target[0]) < 1e-9);
    assert.ok(Math.abs(mapped[1] - mark.target[1]) < 1e-9);
  }
});

test('ids reservados sobreviven en mapas de diagnostico con claves propias', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(2, 1, () => [255, 255, 255, 255]);
  const result = Voxel.voxelize(front, { depth: { layers: 2 } }, { views: [
    { id: '__proto__', role: 'side', pixels: side },
    { id: 'constructor', role: 'side', pixels: side },
  ] });
  assert.equal(Object.getPrototypeOf(result.debug.views), null);
  assert.ok(Object.hasOwn(result.debug.views, '__proto__'));
  assert.ok(Object.hasOwn(result.debug.views, 'constructor'));
  assert.ok(Object.hasOwn(result.metrics.viewBytes, '__proto__'));
});

test('colores auxiliares son especificos por cara y VOX declara fusion voxel lossless-imposible', () => {
  const { Voxel, VoxIO } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const side = makePixels(2, 1, () => [0, 0, 255, 255]);
  const top = makePixels(1, 2, () => [0, 255, 0, 255]);
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 2; config.color.mode = 'auxiliary'; config.color.back = 'darken'; config.color.darken = 0.5;
  const result = Voxel.voxelize(front, config, { side, top });
  const colorFor = normal => {
    const face = result.greedyFacesList.find(item => item.normal.every((value, index) => value === normal[index]));
    assert.ok(face, `missing face ${normal}`);
    return result.palette[face.color];
  };
  assert.deepEqual(Array.from(colorFor([0, 0, 1])), [255, 0, 0]);
  assert.deepEqual(Array.from(colorFor([0, 0, -1])), [128, 0, 0]);
  assert.deepEqual(Array.from(colorFor([1, 0, 0])), [0, 0, 255]);
  assert.deepEqual(Array.from(colorFor([0, 1, 0])), [0, 255, 0]);
  assert.equal(result.voxelColorPolicy, 'mean-of-exposed-face-colors');
  assert.deepEqual(Array.from(result.palette[result.grid[0]]), [26, 102, 102]);
  assert.deepEqual(Array.from(result.palette[result.grid[1]]), [51, 102, 102]);
  const exported = VoxIO.exportOBJ(result, { mtlName: 'faces.mtl' });
  for (const face of result.greedyFacesList) {
    assert.match(exported.obj, new RegExp(`usemtl color_${face.color}`));
    assert.match(exported.mtl, new RegExp(`newmtl color_${face.color}`));
  }
  const vox = VoxIO.exportVox(result);
  const rgbaOffset = vox.findIndex((_, index) => vox[index] === 0x52 && vox[index + 1] === 0x47 && vox[index + 2] === 0x42 && vox[index + 3] === 0x41);
  assert.ok(rgbaOffset >= 0);
  assert.deepEqual(Array.from(vox.slice(rgbaOffset + 12, rgbaOffset + 20)), [26, 102, 102, 255, 51, 102, 102, 255]);
});

test('app invalida malla, estadisticas, diagnosticos y export ante fallo de reconstruccion', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  assert.ok(dbg, 'app.js must expose a debug seam');
  const result = makeModelResult('stale');
  dbg.buildModel(result);
  assert.ok(dbg.mesh, 'mesh must exist after successful build');
  assert.equal(dbg.modelGroup.children.length, 2, 'mesh and wireframe must be in the scene group');
  dbg.invalidatePreviewEvidence('Error de reconstruccion');
  assert.equal(dbg.mesh, null, 'mesh must be cleared after failure');
  assert.equal(dbg.wire, null, 'wireframe must be cleared after failure');
  assert.equal(dbg.state.last, null, 'last result must be cleared after failure');
  assert.equal(Object.keys(dbg.state.diagnosticViewIds).length, 0, 'diagnostic view ids must be cleared after failure');
  const stVox = win.document.getElementById('stVox');
  const stRaw = win.document.getElementById('stRaw');
  const stGreedy = win.document.getElementById('stGreedy');
  const stRed = win.document.getElementById('stRed');
  const statDims = win.document.getElementById('statDims');
  const swatches = win.document.getElementById('swatches');
  const diagnostics = win.document.getElementById('diagnostics');
  assert.equal(stVox.textContent, '—');
  assert.equal(stRaw.textContent, '—');
  assert.equal(stGreedy.textContent, '—');
  assert.equal(stRed.textContent, '—');
  assert.equal(statDims.textContent, '— grid');
  assert.equal(swatches.children.length, 0);
  assert.equal(diagnostics.children.length, 0);
  dbg.refreshActionState();
  assert.equal(win.document.getElementById('exportBtn').disabled, true, 'export must be disabled after failure');
});

test('app reemplaza modelo obsoleto sin perder el material en reconstrucciones exitosas', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const first = makeModelResult('first');
  const second = makeModelResult('second');
  second.palette = [[0, 255, 0]];
  dbg.buildModel(first);
  const firstMesh = dbg.mesh;
  assert.ok(firstMesh);
  dbg.buildModel(second);
  const secondMesh = dbg.mesh;
  assert.ok(secondMesh);
  assert.notEqual(firstMesh, secondMesh, 'a new mesh instance must replace the stale one');
  assert.equal(dbg.modelGroup.children.length, 2, 'only one mesh and one wireframe remain');
  assert.equal(dbg.modelGroup.children.filter(o => o.kind === 'mesh').length, 1, 'exactly one mesh remains');
  dbg.state.last = second;
  assert.equal(dbg.state.last.marker, 'second', 'last result must reflect the new valid result');
  dbg.refreshActionState();
  assert.equal(win.document.getElementById('exportBtn').disabled, false, 'export must be enabled after success');
});

test('worker channel conserva snapshot canonico, degrada replies nulas e ignora errores tardios', async () => {
  const context = { window: {}, console, structuredClone, setTimeout, clearTimeout };
  vm.createContext(context); loadScript('transfer.js', context); loadScript('worker-channel.js', context);
  const instances = [], fallbackBytes = [];
  class MutatingWorker {
    constructor() { instances.push(this); }
    postMessage(payload) { this.payload = payload; payload.pixels.data[0] = 99; }
    terminate() { this.terminated = true; }
  }
  const voxelize = pixels => {
    fallbackBytes.push(pixels.data[0]);
    return makeVoxelResult(pixels.data[0]);
  };
  const channel = context.window.VoxelWorkerChannel.create({ WorkerCtor: MutatingWorker, voxelize, transfer: context.window.VoxelTransfer, backoffBaseMs: 0 });
  const original = makePixels(1, 1, () => [7, 0, 0, 255]);
  const first = channel.run(original, {}, {});
  const companion = channel.run(makePixels(1, 1, () => [8, 0, 0, 255]), {}, {});
  instances[0].onmessage({ data: null });
  assert.equal((await first).marker, 7);
  assert.equal((await companion).marker, 8);
  assert.deepEqual(fallbackBytes, [7, 8]);

  const second = channel.run(original, {}, {});
  assert.equal(instances.length, 2);
  instances[0].onerror({ message: 'late stale failure' });
  assert.equal(channel.status().pending, 1);
  instances[1].onmessage({ data: { jobId: instances[1].payload.jobId, ok: true, result: makeVoxelResult('worker') } });
  assert.equal((await second).marker, 'worker');
});

test('worker protocol settlea toda la encarnacion ante ids, envelopes o dispatch invalidos', async () => {
  const context = { window: {}, console, structuredClone };
  vm.createContext(context); loadScript('transfer.js', context); loadScript('worker-channel.js', context);
  const createHarness = WorkerClass => {
    const instances = [];
    class Wrapped extends WorkerClass { constructor(...args) { super(...args); instances.push(this); } }
    const channel = context.window.VoxelWorkerChannel.create({ WorkerCtor: Wrapped, voxelize: pixels => makeVoxelResult(pixels.data[0]), transfer: context.window.VoxelTransfer, backoffBaseMs: 0 });
    return { channel, instances };
  };
  class PassiveWorker {
    postMessage(payload) { this.payload = payload; }
    terminate() { this.terminated = true; }
  }

  const unknown = createHarness(PassiveWorker);
  const unknownA = unknown.channel.run(makePixels(1, 1, () => [1, 0, 0, 255]), {}, {});
  const unknownB = unknown.channel.run(makePixels(1, 1, () => [2, 0, 0, 255]), {}, {});
  unknown.instances[0].onmessage({ data: { jobId: 'unknown-current-job', ok: true, result: makeVoxelResult() } });
  assert.deepEqual([(await unknownA).marker, (await unknownB).marker], [1, 2]);
  assert.equal(unknown.channel.status().pending, 0);

  const empty = createHarness(PassiveWorker);
  const emptyA = empty.channel.run(makePixels(1, 1, () => [3, 0, 0, 255]), {}, {});
  const emptyB = empty.channel.run(makePixels(1, 1, () => [4, 0, 0, 255]), {}, {});
  empty.instances[0].onmessage({ data: { jobId: empty.instances[0].payload.jobId, ok: true, result: {} } });
  assert.deepEqual([(await emptyA).marker, (await emptyB).marker], [3, 4]);
  assert.equal(empty.channel.status().pending, 0);

  class ThrowSecondWorker extends PassiveWorker {
    postMessage(payload) { this.calls = (this.calls || 0) + 1; if (this.calls === 2) throw new Error('second dispatch failed'); super.postMessage(payload); }
  }
  const dispatch = createHarness(ThrowSecondWorker);
  const dispatchA = dispatch.channel.run(makePixels(1, 1, () => [5, 0, 0, 255]), {}, {});
  const dispatchB = dispatch.channel.run(makePixels(1, 1, () => [6, 0, 0, 255]), {}, {});
  assert.deepEqual([(await dispatchA).marker, (await dispatchB).marker], [5, 6]);
  assert.equal(dispatch.channel.status().pending, 0);
});

test('worker fallback rechaza trabajo oversized con WORKER_FALLBACK_WORK_EXCEEDED sin bloquear', async () => {
  const context = { window: {}, console, structuredClone, setTimeout, clearTimeout };
  vm.createContext(context); loadScript('transfer.js', context); loadScript('worker-channel.js', context);
  const channel = context.window.VoxelWorkerChannel.create({
    WorkerCtor: null,
    voxelize: () => makeVoxelResult(),
    transfer: context.window.VoxelTransfer,
    maxSynchronousWork: 1,
  });
  const promise = channel.run(makePixels(2, 2, () => [255, 0, 0, 255]), { depth: { layers: 2 } }, {});
  await assert.rejects(promise, error => error.code === 'WORKER_FALLBACK_WORK_EXCEEDED');
  assert.equal(channel.status().pending, 0, 'oversized fallback must not leave pending jobs');
});

test('worker settlea todos los pending ante fallo de constructor', async () => {
  const context = { window: {}, console, structuredClone, setTimeout, clearTimeout };
  vm.createContext(context); loadScript('transfer.js', context); loadScript('worker-channel.js', context);
  class FailingConstructorWorker {
    constructor() { throw new Error('constructor failure'); }
  }
  const calls = [];
  const voxelize = pixels => { calls.push(pixels.data[0]); return makeVoxelResult(pixels.data[0]); };
  const channel = context.window.VoxelWorkerChannel.create({
    WorkerCtor: FailingConstructorWorker,
    voxelize,
    transfer: context.window.VoxelTransfer,
    maxSynchronousWork: 10,
  });
  const a = channel.run(makePixels(1, 1, () => [1, 0, 0, 255]), {}, {});
  const b = channel.run(makePixels(1, 1, () => [2, 0, 0, 255]), {}, {});
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(ra.marker, 1);
  assert.equal(rb.marker, 2);
  assert.deepEqual(calls, [1, 2]);
  assert.equal(channel.status().pending, 0);
});

test('worker settlea todos los pending ante fallo de runtime', async () => {
  const context = { window: {}, console, structuredClone, setTimeout, clearTimeout };
  vm.createContext(context); loadScript('transfer.js', context); loadScript('worker-channel.js', context);
  const instances = [];
  class RuntimeFailureWorker {
    constructor() { instances.push(this); }
    postMessage(payload) { this.payload = payload; }
    terminate() { this.terminated = true; }
  }
  const calls = [];
  const voxelize = pixels => { calls.push(pixels.data[0]); return makeVoxelResult(pixels.data[0]); };
  const channel = context.window.VoxelWorkerChannel.create({
    WorkerCtor: RuntimeFailureWorker,
    voxelize,
    transfer: context.window.VoxelTransfer,
    backoffBaseMs: 0,
    maxSynchronousWork: 10,
  });
  const a = channel.run(makePixels(1, 1, () => [1, 0, 0, 255]), {}, {});
  const b = channel.run(makePixels(1, 1, () => [2, 0, 0, 255]), {}, {});
  instances[0].onerror({ message: 'runtime failure' });
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(ra.marker, 1);
  assert.equal(rb.marker, 2);
  assert.deepEqual(calls, [1, 2]);
  assert.equal(channel.status().pending, 0);
});

test('worker no settlea pending duplicados ante fallo de encarnacion', async () => {
  const context = { window: {}, console, structuredClone, setTimeout, clearTimeout };
  vm.createContext(context); loadScript('transfer.js', context); loadScript('worker-channel.js', context);
  const instances = [];
  let resolves = 0;
  class PassiveWorker {
    constructor() { instances.push(this); }
    postMessage(payload) { this.payload = payload; }
    terminate() { this.terminated = true; }
  }
  const voxelize = () => { resolves++; return makeVoxelResult(); };
  const channel = context.window.VoxelWorkerChannel.create({
    WorkerCtor: PassiveWorker,
    voxelize,
    transfer: context.window.VoxelTransfer,
    backoffBaseMs: 0,
    maxSynchronousWork: 10,
  });
  const a = channel.run(makePixels(1, 1, () => [1, 0, 0, 255]), {}, {});
  const b = channel.run(makePixels(1, 1, () => [2, 0, 0, 255]), {}, {});
  instances[0].onerror({ message: 'runtime failure' });
  await Promise.all([a, b]);
  assert.equal(resolves, 2, 'each pending job must settle exactly once');
  assert.equal(channel.status().pending, 0);
});

test('manifest batch snapshottea una vez, genera lazy, limita memoria y nombres duplicados', () => {
  const context = { window: {}, console, structuredClone, TextEncoder };
  vm.createContext(context); loadScript('batch.js', context); loadScript('zip.js', context);
  const Batch = context.window.VoxelBatch;
  const source = makePixels(4, 2, (x, y) => [x, y, 0, 255]);
  const side = makePixels(4, 2, () => [0, 0, 255, 255]);
  let reads = 0;
  const records = [0, 1].map(() => ({ name: 'hero.png', canvas: source, side, viewMetadata: { side: { frameMode: 'static' } } }));
  const manifest = Batch.createManifest(records, { depth: 2 }, { c: 2, r: 1 }, {
    readPixels(value) { reads++; return value; }, clone: structuredClone, alignmentFor: () => ({}),
  });
  assert.equal(reads, 4, 'source and static side are each snapshotted once per record');
  assert.deepEqual(Array.from(manifest.records, record => record.archiveBase), ['hero', 'hero-2']);
  const archive = context.window.ZipUtil.createZip(manifest.records.map(record => ({ name: `${record.archiveBase}.vox`, data: new Uint8Array([1]) })), new Date(2024, 0, 1));
  assert.deepEqual(readZipEntries(archive), ['hero.vox', 'hero-2.vox']);
  const first = Batch.jobAt(manifest, 0);
  first.opts.depth = 99;
  first.views.views[0].pixels.data[0] = 99;
  first.pixels.data[0] = 99;
  const second = Batch.jobAt(manifest, 1);
  assert.notEqual(first.pixels, second.pixels);
  assert.notEqual(first.views.views[0].pixels, second.views.views[0].pixels);
  assert.equal(second.opts.depth, 2);
  assert.notEqual(second.views.views[0].pixels.data[0], 99);
  assert.notEqual(second.pixels.data[0], 99);
  const progress = Batch.setProgressTotals(Batch.createProgress(manifest), 2);
  Batch.markProgress(progress, 0, true); Batch.markProgress(progress, 0, false);
  assert.deepEqual({ processed: progress[0].processed, succeeded: progress[0].succeeded, failed: progress[0].failed, status: progress[0].status }, { processed: 2, succeeded: 1, failed: 1, status: 'failed' });
  assert.equal(Batch.terminalLabel({ cancelled: false, failed: false, failures: 0 }), 'Batch completado');

  const tooMany = Array.from({ length: Batch.MAX_BATCH_JOBS + 1 }, (_, index) => ({ name: `x${index}.png`, canvas: source }));
  assert.throws(() => Batch.createManifest(tooMany, { depth: 1 }, { c: 1, r: 1 }, { readPixels: value => value, clone: structuredClone }), error => error.code === 'BATCH_JOB_BUDGET_EXCEEDED');
  const huge = makePixels(1024, 1024, () => [0, 0, 0, 0]);
  assert.throws(() => Batch.createManifest([{ name: 'huge.png', canvas: huge }], { depth: 17 }, { c: 1, r: 1 }, { readPixels: value => value, clone: structuredClone }), error => error.code === 'BATCH_EXPECTED_OUTPUT_BUDGET_EXCEEDED');
  let clonedPixelPayloads = 0;
  const atLimit = { w: 1, h: 1, data: { byteLength: Batch.MAX_BATCH_INPUT_BYTES } };
  const rejected = { w: 1, h: 1, data: { byteLength: 1 } };
  assert.throws(() => Batch.createManifest([{ name: 'first.png', canvas: atLimit }, { name: 'rejected.png', canvas: rejected }], { depth: 1 }, { c: 1, r: 1 }, {
    readPixels: value => value,
    clone(value) { if (value && value.data) clonedPixelPayloads++; return value; },
  }), error => error.code === 'BATCH_INPUT_BUDGET_EXCEEDED');
  assert.equal(clonedPixelPayloads, 1, 'the over-budget source must be rejected before clone');
  assert.throws(() => Batch.appendOutput([], [{ name: 'x.bin', data: new Uint8Array(4) }], { bytes: 0, maxBytes: 3 }), error => error.code === 'BATCH_OUTPUT_BUDGET_EXCEEDED');
});

test('batch recalcula autoalineacion con los pixels reales de cada registro', () => {
  const context = { window: {}, console, structuredClone, TextEncoder };
  vm.createContext(context); loadScript('voxel.js', context); loadScript('batch.js', context);
  const { Voxel, VoxelBatch: Batch } = context.window;
  const alignmentA = Voxel.createDefaultConfig().alignment;
  const alignmentB = Voxel.createDefaultConfig().alignment;
  alignmentA.autoAlign = true;
  alignmentB.autoAlign = true;
  const records = [
    {
      name: 'first.png',
      canvas: makePixels(4, 4, (x, y) => y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]),
      side: makePixels(4, 4, (x, y) => y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]),
      alignment: alignmentA,
    },
    {
      name: 'second.png',
      canvas: makePixels(4, 4, (x, y) => y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]),
      side: makePixels(4, 4, (x, y) => y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]),
      alignment: alignmentB,
    },
  ];
  const manifest = Batch.createManifest(records, { depth: 2, alpha: 0 }, { c: 1, r: 1 }, {
    readPixels: value => value,
    clone: structuredClone,
    alignmentFor: record => record.alignment,
  });
  const adapters = { applyAutoAlignment: Voxel.applyAutoAlignment };
  const first = Batch.jobAt(manifest, 0, adapters);
  const second = Batch.jobAt(manifest, 1, adapters);
  assert.equal(first.opts.alignment.autoByView['side-0'].offsetY, 2);
  assert.equal(second.opts.alignment.autoByView['side-0'].offsetY, -2);
  assert.equal(first.opts.alignment.side.offsetY, 0);
  assert.equal(second.opts.alignment.side.offsetY, 0);
});

test('batch y preview voxelizan igual con inferencia post-preprocesado en weighted', () => {
  const context = { window: {}, console, structuredClone, TextEncoder };
  vm.createContext(context); loadScript('voxel.js', context); loadScript('batch.js', context);
  const { Voxel, VoxelBatch: Batch } = context.window;
  const sheet = { c: 2, r: 1 };
  const frontSheet = makePixels(14, 7, (x, y) => {
    const localX = x % 7;
    const selectedFrame = x >= 7;
    const body = localX >= 1 && localX <= 5 && y >= 1 && y <= 5;
    const hole = localX === 3 && y === 3;
    return selectedFrame && body && !hole ? [220, 80, 40, 255] : [0, 0, 0, 0];
  });
  const opts = Voxel.createDefaultConfig();
  opts.depth.layers = 3;
  opts.silhouette.alphaThreshold = 0;
  opts.silhouette.enabled = true;
  opts.silhouette.closeRadius = 1;
  opts.silhouette.feather = 1;
  opts.reconstruction.mode = 'weighted';
  opts.reconstruction.threshold = 1;
  opts.material.enabled = false;
  opts.inference.enabled = true;
  opts.inference.back = true;
  const record = { name: 'hero.png', canvas: frontSheet, alignment: opts.alignment };
  const manifest = Batch.createManifest([record], opts, sheet, {
    readPixels: value => value,
    clone: structuredClone,
    alignmentFor: item => item.alignment,
  });
  const job = Batch.jobAt(manifest, 1, { applyAutoAlignment: Voxel.applyAutoAlignment });
  const previewFrame = Batch.slicePixels(frontSheet, sheet, 1);
  const previewOpts = Voxel.applyAutoAlignment(opts, [{ role: 'front', pixels: previewFrame }]);
  const preview = Voxel.voxelize(previewFrame, previewOpts, { views: [] });
  const batch = Voxel.voxelize(job.pixels, job.opts, job.views);
  assert.equal(batch.voxels, preview.voxels);
  assert.deepEqual(Array.from(batch.grid), Array.from(preview.grid));
  assert.equal(job.views.views.some(view => view.role === 'back'), false);
});

// ---------- Unit 1: view-merging foundation + UI role selector ----------

test('app addItem crea item con datos basicos', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const canvas = fakeCanvas(2, 2, [255, 0, 0, 255]);
  const rec = dbg.addItem('hero.png', canvas, 'done', false);
  assert.equal(rec.name, 'hero.png');
  assert.equal(rec.canvas, canvas);
  assert.ok(rec.el);
  assert.ok(rec.st);
  assert.ok(rec.alignment);
  const delBtn = rec.el.children.find(c => c.className && c.className.includes('del-item'));
  assert.ok(delBtn, 'delete button should exist');
});

test('app renderiza item sin selector de rol', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const canvas = fakeCanvas(2, 2, [255, 0, 0, 255]);
  const rec = dbg.addItem('hero.png', canvas, 'done', false);
  const meta = rec.el.children.find(child => child.className === 'meta');
  assert.ok(meta);
  const roleSel = meta.children.find(child => child.className === 'role');
  assert.equal(roleSel, undefined, 'role selector should not exist');
  const delBtn = rec.el.children.find(c => c.className && c.className.includes('del-item'));
  assert.ok(delBtn, 'delete button should exist');
  assert.equal(delBtn.getAttribute('aria-label'), 'Eliminar hero.png');
});

test('getItemViews emite vistas desde slots del item activo', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const frontCanvas = fakeCanvas(2, 2, [255, 0, 0, 255]);
  const backCanvas = fakeCanvas(2, 2, [0, 0, 255, 255]);
  const leftCanvas = fakeCanvas(2, 2, [0, 255, 0, 255]);
  const rightCanvas = fakeCanvas(3, 2, [255, 255, 0, 255]);
  const rec = dbg.addItem('hero.png', frontCanvas, 'done', false);
  rec.back = backCanvas;
  rec.left = leftCanvas;
  rec.right = rightCanvas;
  const views = dbg.getItemViews(rec);
  assert.equal(views.views.length, 3);
  const roles = views.views.map(view => view.role);
  assert.ok(roles.includes('back'));
  assert.ok(roles.includes('left'));
  assert.ok(roles.includes('right'));
  assert.ok(!roles.includes('front'));
  const backView = views.views.find(view => view.role === 'back');
  assert.equal(backView.pixels.data.length, backCanvas.getContext('2d').getImageData().data.length);
  assert.equal(backView.pixels.data[0], 0);
  assert.equal(backView.pixels.data[2], 255);
  const match = win.VoxelProfileDepth.actionState(views, 256);
  assert.deepEqual({ enabled: match.enabled, depth: match.depth, sourceWidth: match.sourceWidth }, {
    enabled: true, depth: 3, sourceWidth: 3,
  });
});

test('batch manifest procesa cada registro con sus slots de vista', () => {
  const context = { window: {}, console, structuredClone, TextEncoder };
  vm.createContext(context); loadScript('batch.js', context); loadScript('zip.js', context);
  const Batch = context.window.VoxelBatch;
  const source = makePixels(2, 2, () => [255, 0, 0, 255]);
  const back = makePixels(2, 2, () => [0, 0, 255, 255]);
  const records = [
    { name: 'hero.png', canvas: source, back },
    { name: 'enemy.png', canvas: source },
  ];
  const manifest = Batch.createManifest(records, { depth: 2 }, { c: 1, r: 1 }, {
    readPixels: value => value, clone: structuredClone, alignmentFor: () => ({}),
  });
  assert.equal(manifest.records.length, 2);
  assert.equal(manifest.totalJobs, 2);
  assert.ok(manifest.records.every(record => record.role === 'front'));
  const hero = manifest.records.find(record => record.archiveBase === 'hero');
  assert.ok(hero);
  assert.equal(hero.views.back.w, 2);
  assert.deepEqual(Array.from(hero.views.back.data), Array.from(back.data));
  const enemy = manifest.records.find(record => record.archiveBase === 'enemy');
  assert.ok(enemy);
  assert.equal(enemy.views.back, undefined);
});

test('jobAt crea trabajos para cada registro con vistas desde slots', () => {
  const context = { window: {}, console, structuredClone, TextEncoder };
  vm.createContext(context); loadScript('batch.js', context); loadScript('zip.js', context);
  const Batch = context.window.VoxelBatch;
  const source = makePixels(2, 2, () => [255, 0, 0, 255]);
  const back = makePixels(2, 2, () => [0, 0, 255, 255]);
  const records = [
    { name: 'hero.png', canvas: source, back },
  ];
  const manifest = Batch.createManifest(records, { depth: 2 }, { c: 1, r: 1 }, {
    readPixels: value => value, clone: structuredClone, alignmentFor: () => ({}),
  });
  const job = Batch.jobAt(manifest, 0);
  assert.equal(job.name, 'hero.png');
  assert.equal(job.archiveBase, 'hero');
  assert.equal(job.views.views.length, 1);
  assert.equal(job.views.views[0].role, 'back');
  assert.equal(job.views.views[0].pixels.data.length, back.data.length);
  assert.equal(Batch.jobAt(manifest, 1), null);
});

// ---------- Unit 2: back-view silhouette fusion ----------

test('normalizeViewInputs acepta rol back y rechaza orientacion no canonica', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const back = makePixels(1, 1, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2;
  const valid = Voxel.normalizeViewInputs({ views: [{ id: 'rear', role: 'back', pixels: back }] }, config);
  assert.equal(valid[0].role, 'back');
  assert.equal(valid[0].valid, true);
  assert.equal(valid[0].issues.length, 0);
  const invalid = Voxel.voxelize(front, config, { views: [{
    id: 'bad-rear', role: 'back', pixels: back,
    orientation: { projection: 'orthographic', horizontal: '+X', vertical: '-Y' },
  }] });
  assert.ok(invalid.diagnostics.warnings.some(w => w.code === 'UNSUPPORTED_ORIENTATION' && w.view === 'bad-rear'));
});

test('prepareSilhouettes muestrea back a W x H con peso frontWeight', () => {
  const { Voxel } = loadRuntime();
  const back = makePixels(3, 3, (x, y) => (x === 1 && y === 1 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2; config.silhouette.alphaThreshold = 1;
  const silhouettes = Voxel.prepareSilhouettes(config, { views: [{ id: 'rear', role: 'back', pixels: back }] }, [3, 3, 2]);
  assert.equal(silhouettes.prepared.length, 1);
  const prepared = silhouettes.prepared[0];
  assert.equal(prepared.w, 3);
  assert.equal(prepared.h, 3);
  assert.equal(prepared.role, 'back');
  assert.equal(Voxel._viewSample(prepared, 1, 1, 0), 1 + 3 * 1);
  assert.equal(Voxel._viewSample(prepared, 2, 0, 1), 0);
  const weight = Voxel._viewWeight(prepared, config);
  assert.equal(weight, config.reconstruction.frontWeight);
  assert.ok(silhouettes.previews.back);
  assert.equal(silhouettes.previews.back.id, 'rear');
});

test('fusion front+back recorta la huella a la interseccion de siluetas', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(5, 5, (x, y) => (x >= 1 && x <= 3 && y >= 1 && y <= 3 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const back = makePixels(5, 5, (x, y) => (x === 2 && y === 2 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2; config.silhouette.alphaThreshold = 1;
  config.material.enabled = false;
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back }] });
  assert.equal(result.dims[0], 5);
  assert.equal(result.dims[1], 5);
  assert.equal(result.dims[2], 2);
  assert.equal(result.voxels, 2);
  const center = 2;
  const y = result.dims[1] - 1 - 2;
  for (let z = 0; z < result.dims[2]; z++) {
    for (let x = 0; x < result.dims[0]; x++) {
      const index = x + result.dims[0] * (y + result.dims[1] * z);
      if (x === center) assert.ok(result.grid[index] >= 0, `voxel should exist at x=${x}`);
      else assert.equal(result.grid[index], -1, `voxel should be empty at x=${x}`);
    }
  }
});

test('color back se mezcla en la cara -Z cuando color.back es auxiliary', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const back = makePixels(1, 1, () => [0, 0, 255, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2;
  config.color.mode = 'auxiliary'; config.color.back = 'auxiliary';
  config.material.enabled = false;
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back }] });
  const backFace = result.greedyFacesList.find(face => face.normal[2] === -1);
  assert.ok(backFace);
  const backColor = result.palette[backFace.color];
  assert.equal(backColor[0], 0);
  assert.equal(backColor[1], 0);
  assert.equal(backColor[2], 255);
  const frontFace = result.greedyFacesList.find(face => face.normal[2] === 1);
  assert.ok(frontFace);
  const frontColor = result.palette[frontFace.color];
  assert.equal(frontColor[0], 255);
  assert.equal(frontColor[1], 0);
  assert.equal(frontColor[2], 0);
});

test('back mas ancho que front no expande la huella frontal', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(3, 3, (x, y) => (x === 1 && y === 1 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const back = makePixels(3, 3, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2; config.silhouette.alphaThreshold = 1;
  config.material.enabled = false;
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back }] });
  assert.equal(result.voxels, 2);
  assert.deepEqual(Array.from(result.dims), [3, 3, 2]);
});

test('politica back usa colores auxiliares cuando hay vista trasera', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const back = makePixels(1, 1, () => [0, 0, 255, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2;
  config.color.mode = 'auxiliary'; config.color.back = 'front';
  config.material.enabled = false;
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back }] });
  const backFace = result.greedyFacesList.find(face => face.normal[2] === -1);
  assert.ok(backFace);
  const backColor = result.palette[backFace.color];
  // When back view is available, use its colors (blue) instead of front (red)
  assert.equal(backColor[0], 0);
  assert.equal(backColor[1], 0);
  assert.equal(backColor[2], 255);
});

// ---------- Unit 3: left/right/top silhouette roles ----------

test('normalizeViewInputs acepta roles left, right y top con ejes canonicos', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(1, 1, () => [255, 0, 0, 255]);
  const left = makePixels(1, 1, () => [255, 255, 255, 255]);
  const right = makePixels(1, 1, () => [255, 255, 255, 255]);
  const top = makePixels(1, 1, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2;
  const views = {
    views: [
      { id: 'l', role: 'left', pixels: left },
      { id: 'r', role: 'right', pixels: right },
      { id: 't', role: 'top', pixels: top },
    ],
  };
  const normalized = Voxel.normalizeViewInputs(views, config);
  const roles = normalized.map(view => view.role);
  assert.ok(roles.includes('left'));
  assert.ok(roles.includes('right'));
  assert.ok(roles.includes('top'));
  assert.ok(normalized.every(view => view.valid && view.issues.length === 0));
  const invalid = Voxel.voxelize(front, config, {
    views: [
      { id: 'bad-left', role: 'left', pixels: left, orientation: { projection: 'orthographic', horizontal: '+X', vertical: '-Y' } },
    ],
  });
  assert.ok(invalid.diagnostics.warnings.some(w => w.code === 'UNSUPPORTED_ORIENTATION' && w.view === 'bad-left'));
});

test('prepareSilhouettes dimensiona left/right a D x H y top a W x D', () => {
  const { Voxel } = loadRuntime();
  const left = makePixels(4, 3, () => [255, 255, 255, 255]);
  const right = makePixels(4, 3, () => [255, 255, 255, 255]);
  const top = makePixels(5, 4, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2; config.silhouette.alphaThreshold = 1;
  const silhouettes = Voxel.prepareSilhouettes(config, {
    views: [
      { id: 'l', role: 'left', pixels: left },
      { id: 'r', role: 'right', pixels: right },
      { id: 't', role: 'top', pixels: top },
    ],
  }, [5, 3, 4]);
  const leftView = silhouettes.prepared.find(view => view.role === 'left');
  const rightView = silhouettes.prepared.find(view => view.role === 'right');
  const topView = silhouettes.prepared.find(view => view.role === 'top');
  assert.equal(leftView.w, 4);
  assert.equal(leftView.h, 3);
  assert.equal(rightView.w, 4);
  assert.equal(rightView.h, 3);
  assert.equal(topView.w, 5);
  assert.equal(topView.h, 4);
});

test('_viewSample mapea left, right y top segun ejes del diseno', () => {
  const { Voxel } = loadRuntime();
  const left = makePixels(4, 3, () => [255, 255, 255, 255]);
  const right = makePixels(4, 3, () => [255, 255, 255, 255]);
  const top = makePixels(5, 4, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2; config.silhouette.alphaThreshold = 1;
  const silhouettes = Voxel.prepareSilhouettes(config, {
    views: [
      { id: 'l', role: 'left', pixels: left },
      { id: 'r', role: 'right', pixels: right },
      { id: 't', role: 'top', pixels: top },
    ],
  }, [5, 3, 4]);
  const leftView = silhouettes.prepared.find(view => view.role === 'left');
  const rightView = silhouettes.prepared.find(view => view.role === 'right');
  const topView = silhouettes.prepared.find(view => view.role === 'top');
  assert.equal(Voxel._viewSample(rightView, 2, 1, 3), 3 + 4 * 1);
  assert.equal(Voxel._viewSample(leftView, 2, 1, 3), (4 - 1 - 3) + 4 * 1);
  assert.equal(Voxel._viewSample(topView, 2, 1, 3), 2 + 5 * 3);
});

test('_viewWeight asigna sideWeight a left/right y topWeight a top', () => {
  const { Voxel } = loadRuntime();
  const left = makePixels(4, 3, () => [255, 255, 255, 255]);
  const right = makePixels(4, 3, () => [255, 255, 255, 255]);
  const top = makePixels(5, 4, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  config.reconstruction.sideWeight = 1.7;
  config.reconstruction.topWeight = 2.3;
  config.depth.layers = 2; config.silhouette.alphaThreshold = 1;
  const silhouettes = Voxel.prepareSilhouettes(config, {
    views: [
      { id: 'l', role: 'left', pixels: left },
      { id: 'r', role: 'right', pixels: right },
      { id: 't', role: 'top', pixels: top },
    ],
  }, [5, 3, 4]);
  const leftView = silhouettes.prepared.find(view => view.role === 'left');
  const rightView = silhouettes.prepared.find(view => view.role === 'right');
  const topView = silhouettes.prepared.find(view => view.role === 'top');
  assert.equal(Voxel._viewWeight(leftView, config), 1.7);
  assert.equal(Voxel._viewWeight(rightView, config), 1.7);
  assert.equal(Voxel._viewWeight(topView, config), 2.3);
});

test('fusion front+back+right recorta la profundidad Z por la silueta lateral', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(5, 5, (x, y) => (x >= 1 && x <= 3 && y >= 1 && y <= 3 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const back = makePixels(5, 5, (x, y) => (x === 2 && y === 2 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const right = makePixels(4, 5, (z, y) => (z === 2 && y >= 1 && y <= 3 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig(); config.depth.layers = 4; config.silhouette.alphaThreshold = 1;
  config.material.enabled = false;
  const result = Voxel.voxelize(front, config, {
    views: [
      { id: 'rear', role: 'back', pixels: back },
      { id: 'right', role: 'right', pixels: right },
    ],
  });
  assert.deepEqual(Array.from(result.dims), [5, 5, 4]);
  assert.equal(result.voxels, 1);
  const y = result.dims[1] - 1 - 2;
  for (let z = 0; z < result.dims[2]; z++) {
    for (let x = 0; x < result.dims[0]; x++) {
      const index = x + result.dims[0] * (y + result.dims[1] * z);
      if (x === 2 && z === 2) assert.ok(result.grid[index] >= 0, `voxel should exist at x=${x}, z=${z}`);
      else assert.equal(result.grid[index], -1, `voxel should be empty at x=${x}, z=${z}`);
    }
  }
});

test('colores auxiliares de left/right/top se mezclan en caras laterales y cenital', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(2, 2, () => [255, 0, 0, 255]);
  const right = makePixels(2, 2, () => [0, 0, 255, 255]);
  const top = makePixels(2, 2, () => [0, 255, 0, 255]);
  const config = Voxel.createDefaultConfig(); config.depth.layers = 2;
  config.color.mode = 'auxiliary'; config.color.back = 'front';
  config.material.enabled = false;
  const result = Voxel.voxelize(front, config, {
    views: [
      { id: 'right', role: 'right', pixels: right },
      { id: 'top', role: 'top', pixels: top },
    ],
  });
  const rightFace = result.greedyFacesList.find(face => face.normal[0] === 1);
  assert.ok(rightFace);
  const rightColor = result.palette[rightFace.color];
  assert.equal(rightColor[0], 0);
  assert.equal(rightColor[1], 0);
  assert.equal(rightColor[2], 255);
  const topFace = result.greedyFacesList.find(face => face.normal[1] === 1);
  assert.ok(topFace);
  const topColor = result.palette[topFace.color];
  assert.equal(topColor[0], 0);
  assert.equal(topColor[1], 255);
  assert.equal(topColor[2], 0);
});



// ---------- Phase 7: Mirrored-back inference ----------

test('inferViews devuelve null cuando inference.enabled es false', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(2, 2, (x, y) => [x * 127, y * 127, 0, 255]);
  const disabled = Voxel.createDefaultConfig();
  disabled.inference.enabled = false;
  assert.equal(Voxel.inferViews(front, disabled), null);
});

test('inferViews espeja filas horizontalmente y conserva alpha', () => {
  const { Voxel } = loadRuntime();
  const two = makePixels(2, 2, (x, y) => [x * 100, y * 100, 50, x === 0 ? 255 : 128]);
  const config = Voxel.createDefaultConfig();
  config.inference.enabled = true;
  const inferred2 = Voxel.inferViews(two, config);
  assert.equal(inferred2.role, 'back');
  assert.equal(inferred2.pixels.w, 2);
  assert.equal(inferred2.pixels.h, 2);
  assert.deepEqual(Array.from(inferred2.pixels.data), [100, 0, 50, 128, 0, 0, 50, 255, 100, 100, 50, 128, 0, 100, 50, 255]);

  const three = makePixels(3, 3, (x, y) => [x * 80, y * 80, 120, x === 1 ? 200 : 255]);
  const inferred3 = Voxel.inferViews(three, config);
  assert.equal(inferred3.pixels.w, 3);
  assert.equal(inferred3.pixels.h, 3);
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      const src = ((2 - x) + 3 * y) * 4;
      const dst = (x + 3 * y) * 4;
      assert.equal(inferred3.pixels.data[dst], three.data[src], `r at ${x},${y}`);
      assert.equal(inferred3.pixels.data[dst + 3], three.data[src + 3], `a at ${x},${y}`);
    }
  }
});

test('inferencia no reemplaza una vista back real', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(3, 3, (x, y) => (x === 1 && y === 1 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const realBack = makePixels(3, 3, (x, y) => (x === 1 && y === 1 ? [0, 0, 255, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 2; config.silhouette.alphaThreshold = 1; config.material.enabled = false;
  config.color.back = 'auxiliary';
  config.inference.enabled = true;
  const result = Voxel.voxelize(front, config, { views: [{ id: 'real-rear', role: 'back', pixels: realBack }] });
  const backView = result.diagnostics.views.find(view => view.role === 'back');
  assert.ok(backView);
  assert.equal(backView.id, 'real-rear');
  const backFace = result.greedyFacesList.find(face => face.normal[2] === -1);
  assert.ok(backFace);
  assert.deepEqual(Array.from(result.palette[backFace.color]), [0, 0, 255]);
});

test('inferencia provee una vista back cuando solo hay frontal y esta habilitada', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(3, 3, (x, y) => (x === 1 && y === 1 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 2; config.silhouette.alphaThreshold = 1; config.material.enabled = false;
  config.inference.enabled = true;
  const result = Voxel.voxelize(front, config, {});
  const backView = result.debug.silhouettes.back;
  assert.ok(backView, 'inferred back view should be prepared');
  assert.equal(backView.role, 'back');
  assert.equal(backView.w, 3);
  assert.equal(backView.h, 3);
  assert.equal(result.diagnostics.views.find(view => view.role === 'back').iou, 1);
});

test('inferencia deshabilitada conserva el comportamiento previo', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(3, 3, (x, y) => (x === 1 && y === 1 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 2; config.silhouette.alphaThreshold = 1; config.material.enabled = false;
  const baseline = Voxel.voxelize(front, config, {});
  config.inference.enabled = false;
  const disabled = Voxel.voxelize(front, config, {});
  assert.deepEqual(Array.from(disabled.grid), Array.from(baseline.grid));
  assert.deepEqual(disabled.dims, baseline.dims);
  assert.equal(disabled.debug.silhouettes.back, null);
  assert.equal(disabled.diagnostics.views.find(view => view.role === 'back'), undefined);
});

test('inferencia con back deshabilitado no genera vista trasera', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(3, 3, (x, y) => (x === 1 && y === 1 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 2; config.silhouette.alphaThreshold = 1; config.material.enabled = false;
  config.inference.enabled = true;
  config.inference.back = false;

  assert.equal(Voxel.inferViews(front, config), null);

  const result = Voxel.voxelize(front, config, {});
  assert.equal(result.debug.silhouettes.back, null);
  assert.equal(result.diagnostics.views.find(view => view.role === 'back'), undefined);
});

test('batch delega back inferido a voxelize y conserva back explicito', () => {
  const context = { window: {}, console, structuredClone, TextEncoder };
  vm.createContext(context); loadScript('batch.js', context); loadScript('zip.js', context);
  const Batch = context.window.VoxelBatch;
  const source = makePixels(3, 2, (x, y) => [x * 80, y * 80, 120, 255]);
  const records = [{ name: 'hero.png', canvas: source }];
  const manifest = Batch.createManifest(records, { depth: 2, inferenceEnabled: true }, { c: 1, r: 1 }, {
    readPixels: value => value, clone: structuredClone, alignmentFor: () => ({}),
  });
  assert.equal(manifest.records.length, 1);
  assert.equal(manifest.totalJobs, 1);
  assert.equal(manifest.records[0].views.back, undefined);
  const job = Batch.jobAt(manifest, 0);
  assert.equal(job.views.views.some(view => view.role === 'back'), false);
  assert.equal(job.opts.inferenceEnabled, true);

  const noInference = Batch.createManifest(records, { depth: 2, inferenceEnabled: false }, { c: 1, r: 1 }, {
    readPixels: value => value, clone: structuredClone, alignmentFor: () => ({}),
  });
  assert.equal(noInference.records[0].views.back, undefined);

  const withRealBack = makePixels(3, 2, () => [0, 0, 255, 255]);
  const recordsWithBack = [
    { name: 'hero.png', canvas: source, back: withRealBack },
  ];
  const manifestWithBack = Batch.createManifest(recordsWithBack, { depth: 2, inferenceEnabled: true }, { c: 1, r: 1 }, {
    readPixels: value => value, clone: structuredClone, alignmentFor: () => ({}),
  });
  assert.deepEqual(Array.from(manifestWithBack.records[0].views.back.data), Array.from(withRealBack.data));
  const explicitJob = Batch.jobAt(manifestWithBack, 0);
  assert.equal(explicitJob.views.views.filter(view => view.role === 'back').length, 1);
  assert.deepEqual(Array.from(explicitJob.views.views[0].pixels.data), Array.from(withRealBack.data));
});

test('batch conserva cada frame frontal sin materializar back inferido', () => {
  const context = { window: {}, console, structuredClone, TextEncoder };
  vm.createContext(context); loadScript('batch.js', context);
  const Batch = context.window.VoxelBatch;
  const source = makePixels(6, 1, x => [x * 30, 255 - x * 30, x, 255]);
  const manifest = Batch.createManifest([{ name: 'hero.png', canvas: source }], {
    depth: 2, inferenceEnabled: true,
  }, { c: 3, r: 1 }, {
    readPixels: value => value,
    clone: structuredClone,
    alignmentFor: () => ({}),
  });
  for (let frame = 0; frame < 3; frame++) {
    const job = Batch.jobAt(manifest, frame);
    assert.deepEqual([job.pixels.w, job.pixels.h], [2, 1]);
    assert.equal(job.views.views.some(view => view.role === 'back'), false);
    assert.equal(job.opts.inferenceEnabled, true);
    assert.deepEqual(Array.from(job.pixels.data), Array.from(Batch.slicePixels(source, { c: 3, r: 1 }, frame).data));
  }
});

test('inferencia activada produce silueta y colores traseros desde solo frontal', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(5, 5, (x, y) => (x >= 1 && x <= 3 && y >= 1 && y <= 3 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 3; config.silhouette.alphaThreshold = 1; config.material.enabled = false;
  config.color.mode = 'auxiliary'; config.color.back = 'auxiliary'; config.inference.enabled = true;
  const result = Voxel.voxelize(front, config, {});
  assert.ok(result.debug.silhouettes.back, 'back silhouette should be inferred');
  assert.equal(result.diagnostics.views.find(view => view.role === 'back').iou, 1);
  const backFace = result.greedyFacesList.find(face => face.normal[2] === -1);
  assert.ok(backFace);
  assert.deepEqual(Array.from(result.palette[backFace.color]), [255, 0, 0]);
});

test('vista inferida que excede presupuesto de pixeles auxiliares lanza error de presupuesto', () => {
  const { Voxel } = loadRuntime();
  const size = 2048;
  const front = makePixels(size, size, () => [255, 255, 255, 255]);
  const side = makePixels(size, size, () => [255, 255, 255, 255]);
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 1;
  config.inference.enabled = true;
  assert.throws(
    () => Voxel.voxelize(front, config, { side }),
    error => error.code === 'AUX_PIXEL_BUDGET_EXCEEDED' || error.code === 'TRANSFORMED_VIEW_BUDGET_EXCEEDED'
  );
});

test('toggle de inferencia actualiza state.opts.inferenceEnabled', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  assert.equal(dbg.state.opts.inferenceEnabled, false);
  const btn = win.document.getElementById('inferenceEnabled');
  btn.dispatchEvent({ type: 'click' });
  assert.equal(dbg.state.opts.inferenceEnabled, true);
  assert.ok(btn.classList.contains('on'));
  btn.dispatchEvent({ type: 'click' });
  assert.equal(dbg.state.opts.inferenceEnabled, false);
  assert.ok(!btn.classList.contains('on'));
});

// ---------- Unit 4: palette I/O and remapping ----------

test('index.html carga palette-io.js antes de app.js', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'voxelizer', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)><\/script>/gi)]
    .map(match => ({ src: match[2], attrs: `${match[1]} ${match[3]}` }));
  const paletteScripts = scripts.filter(script => script.src === 'palette-io.js');
  const appScripts = scripts.filter(script => script.src === 'app.js');
  assert.equal(paletteScripts.length, 1, 'index.html debe cargar palette-io.js exactamente una vez');
  assert.equal(appScripts.length, 1, 'index.html debe cargar app.js exactamente una vez');
  assert.doesNotMatch(paletteScripts[0].attrs, /\basync\b/i, 'palette-io.js no puede cargarse con async');
  assert.doesNotMatch(appScripts[0].attrs, /\basync\b/i, 'app.js no puede cargarse con async');
  const paletteIOIndex = scripts.indexOf(paletteScripts[0]);
  const appIndex = scripts.indexOf(appScripts[0]);
  assert.ok(paletteIOIndex < appIndex, 'palette-io.js debe cargarse antes de app.js');
});

// RED: parseGpl tests (task 1.1)
test('parseGpl lee nombre y colores de un archivo .gpl valido', () => {
  const PaletteIO = loadPaletteIORuntime();
  const gpl = [
    'GIMP Palette',
    'Name: Hero Palette',
    'Columns: 1',
    '#',
    '255 0 0 red',
    '  0 255 0  green',
    '0 0 255 blue',
  ].join('\n');
  const parsed = PaletteIO.parseGpl(gpl);
  assert.equal(parsed.name, 'Hero Palette');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.colors)), [[255, 0, 0], [0, 255, 0], [0, 0, 255]]);
});

test('parseGpl acepta paletas grandes sin truncar', () => {
  const PaletteIO = loadPaletteIORuntime();
  const lines = ['GIMP Palette', 'Name: Big', 'Columns: 1', '#'];
  const expected = [];
  for (let i = 0; i < 64; i++) {
    lines.push(`${i} ${i} ${i} color-${i}`);
    expected.push([i, i, i]);
  }
  const parsed = PaletteIO.parseGpl(lines.join('\n'));
  assert.equal(parsed.colors.length, 64);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.colors)), expected);
});

test('parseGpl roundtrip con serializeGpl conserva nombre y colores', () => {
  const PaletteIO = loadPaletteIORuntime();
  const colors = [[128, 64, 32], [0, 0, 0], [255, 255, 255]];
  const serialized = PaletteIO.serializeGpl('Roundtrip', colors);
  const parsed = PaletteIO.parseGpl(serialized);
  assert.equal(parsed.name, 'Roundtrip');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.colors)), colors);
});

// RED: parseJascPal tests (task 1.3)
test('parseJascPal lee colores RGB de un archivo .pal valido', () => {
  const PaletteIO = loadPaletteIORuntime();
  const pal = [
    'JASC-PAL',
    '0100',
    '3',
    '255 0 0',
    '0 255 0',
    '0 0 255',
  ].join('\n');
  const parsed = PaletteIO.parseJascPal(pal);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.colors)), [[255, 0, 0], [0, 255, 0], [0, 0, 255]]);
});

test('parseJascPal rechaza encabezado invalido', () => {
  const PaletteIO = loadPaletteIORuntime();
  const bad = [
    'RIFF-PAL',
    '0100',
    '1',
    '255 0 0',
  ].join('\n');
  assert.throws(() => PaletteIO.parseJascPal(bad), /JASC-PAL/);
});

test('parseJascPal roundtrip con serializeJascPal conserva colores', () => {
  const PaletteIO = loadPaletteIORuntime();
  const colors = [[128, 64, 32], [0, 0, 0], [255, 255, 255]];
  const serialized = PaletteIO.serializeJascPal(colors);
  const parsed = PaletteIO.parseJascPal(serialized);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.colors)), colors);
});

// RED: applyRemap tests (task 1.5)
function makeRemapResult() {
  return {
    grid: new Int16Array([0, 1, -1, 0]),
    dims: [2, 2, 1],
    voxels: 3,
    palette: [[255, 0, 0], [0, 255, 0]],
    greedyFacesList: [{ color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] }],
    naiveFacesList: [{ color: 1, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] }],
    metrics: {},
  };
}

test('applyRemap remapea grid y conserva indices vacios', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResult();
  const editedPalette = [[0, 0, 255], [255, 255, 0]];
  const remapped = PaletteIO.applyRemap(result, editedPalette, [1, 0]);
  assert.deepEqual(Array.from(remapped.grid), [1, 0, -1, 1]);
  assert.deepEqual(JSON.parse(JSON.stringify(remapped.palette)), editedPalette);
});

test('applyRemap remapea colores en greedyFacesList y naiveFacesList', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResult();
  const editedPalette = [[0, 0, 255], [255, 255, 0]];
  const remapped = PaletteIO.applyRemap(result, editedPalette, [1, 0]);
  assert.equal(remapped.greedyFacesList[0].color, 1);
  assert.equal(remapped.naiveFacesList[0].color, 0);
});

test('applyRemap no muta el resultado original', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResult();
  const originalGrid = Array.from(result.grid);
  const originalPalette = JSON.parse(JSON.stringify(result.palette));
  const editedPalette = [[0, 0, 255], [255, 255, 0]];
  PaletteIO.applyRemap(result, editedPalette, [1, 0]);
  assert.deepEqual(Array.from(result.grid), originalGrid);
  assert.deepEqual(JSON.parse(JSON.stringify(result.palette)), originalPalette);
  assert.equal(result.greedyFacesList[0].color, 0);
  assert.equal(result.naiveFacesList[0].color, 1);
});

test('applyRemap lanza error si un indice remapeado excede la paleta editada', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResult();
  const editedPalette = [[0, 0, 255], [255, 255, 0]];
  assert.throws(
    () => PaletteIO.applyRemap(result, editedPalette, [0, 2]),
    /out of range/
  );
});

test('applyRemap lanza error si un indice remapeado es negativo', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResult();
  const editedPalette = [[0, 0, 255], [255, 255, 0]];
  assert.throws(
    () => PaletteIO.applyRemap(result, editedPalette, [-1, 0]),
    /out of range/
  );
});

// ---------- Unit 5: advanced-palette editor state and preview rebuild ----------

function makeTwoColorResult() {
  return {
    grid: new Int16Array([0, 1, 0, 1]),
    dims: [2, 2, 1],
    voxels: 4,
    naiveCount: 8,
    palette: [[255, 0, 0], [0, 255, 0]],
    greedyFacesList: [
      { color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] },
      { color: 1, normal: [0, 0, 1], corners: [[1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0]], ao: [1, 1, 1, 1] },
    ],
    naiveFacesList: [],
    metrics: {},
    diagnostics: { warnings: [], views: [] },
  };
}

// RED: state.paletteEdit shape tests (task 2.1)
test('app expone state.paletteEdit con forma inicial vacia', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  assert.ok(Object.prototype.hasOwnProperty.call(dbg.state, 'paletteEdit'), 'paletteEdit must exist on state');
  assert.equal(dbg.state.paletteEdit, null, 'paletteEdit must be null before a result');
});

// RED: initPaletteEdit tests (task 2.1)
test('initPaletteEdit construye estado original, paleta, mapa e identidad dirty', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.initPaletteEdit(result);
  const edit = dbg.state.paletteEdit;
  assert.ok(edit);
  assert.deepEqual(JSON.parse(JSON.stringify(edit.original)), [[255, 0, 0], [0, 255, 0]]);
  assert.deepEqual(JSON.parse(JSON.stringify(edit.palette)), [[255, 0, 0], [0, 255, 0]]);
  assert.deepEqual(edit.map, [0, 1]);
  assert.equal(edit.dirty, false);
  assert.equal(dbg.state.last, null);
});

// RED: preview rebuild path tests (task 2.3)
test('buildPreview no reconstruye cuando paletteEdit es null', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  dbg.state.last = makeTwoColorResult();
  const preview = dbg.buildPreview();
  assert.equal(preview, null);
});

// RED: preview rebuild path tests (task 2.3)
test('buildPreview no reconstruye cuando paletteEdit no esta dirty', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const preview = dbg.buildPreview();
  assert.equal(preview, null);
});

// RED: preview rebuild path tests (task 2.3)
test('buildPreview reconstruye con paleta editada sin enviar mensaje al worker', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.state.paletteEdit.palette[0] = [0, 0, 255];
  dbg.state.paletteEdit.dirty = true;
  const preview = dbg.buildPreview();
  assert.ok(preview, 'preview result must be produced');
  assert.deepEqual(JSON.parse(JSON.stringify(preview.palette)), [[0, 0, 255], [0, 255, 0]]);
  assert.equal(preview.greedyFacesList[0].color, 0, 'first face keeps index 0 after identity remap');
  assert.equal(preview.greedyFacesList[1].color, 1, 'second face keeps index 1 after identity remap');
  const mesh = dbg.mesh;
  assert.ok(mesh, 'mesh must be rebuilt from preview');
  const colors = mesh.geometry.attributes.color.array;
  assert.ok(colors.length > 0, 'mesh must have vertex colors');
  assert.notEqual(colors[0], (255 / 255) * 0.42, 'mesh must not use original red');
  const stVox = win.document.getElementById('stVox');
  assert.equal(stVox.textContent, '4', 'readouts must update from preview');
});

// RED: preview rebuild path tests (task 2.3)
test('buildPreview remapea indices cuando el mapa cambia', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.state.paletteEdit.palette = [[0, 0, 255]];
  dbg.state.paletteEdit.map = [0, 0];
  dbg.state.paletteEdit.dirty = true;
  const preview = dbg.buildPreview();
  assert.ok(preview);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.palette)), [[0, 0, 255]]);
  assert.deepEqual(Array.from(preview.grid), [0, 0, 0, 0]);
  assert.equal(preview.greedyFacesList[0].color, 0);
  assert.equal(preview.greedyFacesList[1].color, 0);
});

// RED: reset tests (task 2.5)
test('resetPaletteEdit restaura paleta original y limpia dirty', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.state.paletteEdit.palette[0] = [0, 0, 255];
  dbg.state.paletteEdit.dirty = true;
  dbg.resetPaletteEdit();
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.palette)), [[255, 0, 0], [0, 255, 0]]);
  assert.deepEqual(dbg.state.paletteEdit.map, [0, 1]);
  assert.equal(dbg.state.paletteEdit.dirty, false);
  const preview = dbg.buildPreview();
  assert.equal(preview, null, 'after reset the preview must be the canonical result');
});

// RED: export integration tests (task 2.3 / 2.5)
test('effectiveResult devuelve el resultado remapeado cuando paletteEdit esta dirty', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const original = dbg.effectiveResult();
  assert.equal(original, result, 'clean edit must return canonical result');
  dbg.state.paletteEdit.palette[0] = [0, 0, 255];
  dbg.state.paletteEdit.dirty = true;
  const preview = dbg.effectiveResult();
  assert.notEqual(preview, result, 'dirty edit must return a preview clone');
  assert.deepEqual(JSON.parse(JSON.stringify(preview.palette)), [[0, 0, 255], [0, 255, 0]]);
  assert.deepEqual(Array.from(preview.grid), [0, 1, 0, 1]);
});

test('effectiveResult devuelve canonical result cuando no hay paletteEdit', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.last = result;
  assert.equal(dbg.effectiveResult(), result);
});

// ---------- Unit 6: palette editor UI handlers ----------

// RED: edit/reorder/merge map tests (task 3.1)
test('editPaletteColor actualiza el color y marca dirty', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.editPaletteColor(0, [0, 0, 255]);
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.palette[0])), [0, 0, 255]);
  assert.equal(dbg.state.paletteEdit.dirty, true);
  assert.deepEqual(dbg.state.paletteEdit.map, [0, 1]);
});

test('editPaletteColor rechaza indice fuera de rango', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  assert.throws(() => dbg.editPaletteColor(5, [0, 0, 255]), /out of range/);
  assert.throws(() => dbg.editPaletteColor(-1, [0, 0, 255]), /out of range/);
});

test('reorderPaletteColor mueve un color y ajusta el mapa', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.reorderPaletteColor(0, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.palette)), [[0, 255, 0], [255, 0, 0]]);
  assert.deepEqual(dbg.state.paletteEdit.map, [1, 0]);
  assert.equal(dbg.state.paletteEdit.dirty, true);
});

test('mergePaletteColors combina origen en destino y reduce la paleta', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.mergePaletteColors(1, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.palette)), [[255, 0, 0]]);
  assert.deepEqual(dbg.state.paletteEdit.map, [0, 0]);
  assert.equal(dbg.state.paletteEdit.dirty, true);
});

test('mergePaletteColors rechaza indices invalidos', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  assert.throws(() => dbg.mergePaletteColors(0, 5), /out of range/);
  assert.throws(() => dbg.mergePaletteColors(0, 0), /source and target must be different/);
});

// RED: import/export file handlers tests (task 3.3)
test('importPaletteFile aplica un .gpl valido a los primeros colores', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const gpl = [
    'GIMP Palette',
    'Name: Imported',
    'Columns: 1',
    '#',
    '10 20 30 c1',
    '40 50 60 c2',
  ].join('\n');
  dbg.importPaletteFile(gpl, 'gpl');
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.palette)), [[10, 20, 30], [40, 50, 60]]);
  assert.equal(dbg.state.paletteEdit.dirty, true);
});

test('importPaletteFile aplica un .pal JASC valido', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const pal = ['JASC-PAL', '0100', '2', '11 22 33', '44 55 66'].join('\n');
  dbg.importPaletteFile(pal, 'pal');
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.palette)), [[11, 22, 33], [44, 55, 66]]);
  assert.equal(dbg.state.paletteEdit.dirty, true);
});

test('importPaletteFile rechaza paleta con mas colores que la actual', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const gpl = ['GIMP Palette', '#', '1 1 1', '2 2 2', '3 3 3'].join('\n');
  assert.throws(() => dbg.importPaletteFile(gpl, 'gpl'), /too large/);
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.palette)), [[255, 0, 0], [0, 255, 0]]);
});

test('exportPaletteFile devuelve .gpl valido', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const gpl = dbg.exportPaletteFile('gpl');
  assert.ok(gpl.includes('GIMP Palette'));
  assert.ok(gpl.includes('255 0 0 color_0'));
  assert.ok(gpl.includes('0 255 0 color_1'));
});

test('exportPaletteFile devuelve JASC-.pal valido', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const pal = dbg.exportPaletteFile('pal');
  assert.ok(pal.startsWith('JASC-PAL\n0100\n2'));
  assert.ok(pal.includes('255 0 0'));
  assert.ok(pal.includes('0 255 0'));
});

test('exportPaletteFile refleja cambios editados en la paleta', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.editPaletteColor(0, [0, 0, 255]);
  const gpl = dbg.exportPaletteFile('gpl');
  assert.ok(gpl.includes('0 0 255 color_0'));
  assert.ok(gpl.includes('0 255 0 color_1'));
});

// GREEN: UI wiring tests (task 3.4)
test('boton de restablecer paleta dispara resetPaletteEdit', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.editPaletteColor(0, [0, 0, 255]);
  const resetBtn = win.document.getElementById('resetPaletteBtn');
  resetBtn.dispatchEvent({ type: 'click' });
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.palette)), [[255, 0, 0], [0, 255, 0]]);
  assert.equal(dbg.state.paletteEdit.dirty, false);
});

test('boton de exportar .gpl descarga el contenido de la paleta', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const exportBtn = win.document.getElementById('exportPaletteGplBtn');
  assert.doesNotThrow(() => exportBtn.dispatchEvent({ type: 'click' }));
});

test('boton de exportar .pal descarga el contenido de la paleta', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResult();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  const exportBtn = win.document.getElementById('exportPalettePalBtn');
  assert.doesNotThrow(() => exportBtn.dispatchEvent({ type: 'click' }));
});

// ---------- Unit 7: materials-textures foundation (PR #1) ----------

function makeRemapResultWithMaterials() {
  return {
    grid: new Int16Array([0, 1, -1, 0]),
    dims: [2, 2, 1],
    voxels: 3,
    palette: [[255, 0, 0], [0, 255, 0]],
    surfaceMaterials: [
      { metallic: 0, roughness: 0, emissive: 0 },
      { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
    ],
    greedyFacesList: [{ color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] }],
    naiveFacesList: [{ color: 1, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] }],
    metrics: {},
  };
}

// RED: task 1.1

test('voxelize devuelve surfaceMaterials con longitud igual a palette y valores cero por defecto', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(2, 2, () => [255, 0, 0, 255]);
  const result = Voxel.voxelize(front, Voxel.createDefaultConfig(), {});
  assert.ok(Array.isArray(result.surfaceMaterials));
  assert.equal(result.surfaceMaterials.length, result.palette.length);
  const materials = JSON.parse(JSON.stringify(result.surfaceMaterials));
  assert.deepEqual(materials, Array(result.palette.length).fill({ metallic: 0, roughness: 0, emissive: 0 }));
});

// RED: task 1.1 triangulation (multi-color palette)

test('voxelize mantiene surfaceMaterials alineado con paleta multicolor', () => {
  const { Voxel } = loadRuntime();
  const front = makePixels(2, 1, x => (x === 0 ? [255, 0, 0, 255] : [0, 255, 0, 255]));
  const result = Voxel.voxelize(front, Voxel.createDefaultConfig(), {});
  assert.equal(result.surfaceMaterials.length, result.palette.length);
  assert.ok(result.surfaceMaterials.length >= 2);
  assert.ok(result.surfaceMaterials.every(m => m.metallic === 0 && m.roughness === 0 && m.emissive === 0));
});

// RED: task 1.3

test('applyRemap remapea surfaceMaterials mediante indexMap', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResultWithMaterials();
  const editedPalette = [[0, 0, 255], [255, 255, 0]];
  const remapped = PaletteIO.applyRemap(result, editedPalette, [1, 0]);
  assert.deepEqual(JSON.parse(JSON.stringify(remapped.surfaceMaterials)), [
    { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
    { metallic: 0, roughness: 0, emissive: 0 },
  ]);
});

// RED: task 1.3 triangulation (merge keeps target material)

test('applyRemap descarta material de origen al combinar en destino', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResultWithMaterials();
  const editedPalette = [[255, 0, 0]];
  const remapped = PaletteIO.applyRemap(result, editedPalette, [0, 0]);
  assert.equal(remapped.surfaceMaterials.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(remapped.surfaceMaterials[0])), { metallic: 0, roughness: 0, emissive: 0 });
});

// ---------- Unit 8: materials-textures PBR preview, lighting, and export (PR #2) ----------

function makeModelResultWithMaterials(surfaceMaterials) {
  return {
    grid: new Int16Array([0, 1, -1, 0]),
    dims: [2, 2, 1],
    voxels: 3,
    palette: [[255, 0, 0], [0, 255, 0]],
    surfaceMaterials,
    greedyFacesList: [
      { color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] },
      { color: 1, normal: [0, 0, 1], corners: [[1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0]], ao: [1, 1, 1, 1] },
    ],
    naiveFacesList: [],
    metrics: {},
    diagnostics: { warnings: [], views: [] },
  };
}

// RED: task 2.1

test('buildModel usa MeshStandardMaterial cuando algun material es no-default', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeModelResultWithMaterials([
    { metallic: 0, roughness: 0, emissive: 0 },
    { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
  ]);
  dbg.buildModel(result);
  const meshes = dbg.modelGroup.children.filter(o => o.kind === 'mesh');
  assert.ok(meshes.length > 0, 'PBR path must produce at least one mesh');
  assert.ok(meshes.every(m => m.material instanceof FakeMeshStandardMaterial), 'PBR path must use MeshStandardMaterial');
  const pbrMaterial = meshes.find(m => m.material instanceof FakeMeshStandardMaterial && m.material.metalness === 0.8).material;
  assert.ok(pbrMaterial, 'must have material with metallic 0.8');
  assert.equal(pbrMaterial.roughness, 0.3);
  assert.equal(pbrMaterial.emissive.g, 0.5);
});

// RED: task 2.1 triangulation (flat path)

test('buildModel mantiene MeshBasicMaterial cuando todos los materiales son default', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeModelResultWithMaterials([
    { metallic: 0, roughness: 0, emissive: 0 },
    { metallic: 0, roughness: 0, emissive: 0 },
  ]);
  dbg.buildModel(result);
  const meshes = dbg.modelGroup.children.filter(o => o.kind === 'mesh');
  assert.equal(meshes.length, 1, 'flat path must keep a single mesh');
  assert.ok(meshes[0].material instanceof FakeMeshBasicMaterial, 'flat path must use MeshBasicMaterial');
});

// RED: task 2.3

test('exportOBJ emite Pm, Pr y Ke para materiales no-default', () => {
  const { VoxIO } = loadRuntime();
  const result = {
    grid: new Int16Array([0]),
    dims: [1, 1, 1],
    voxels: 1,
    palette: [[255, 128, 0]],
    surfaceMaterials: [{ metallic: 0.8, roughness: 0.3, emissive: 0.5 }],
    greedyFacesList: [{ color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] }],
    naiveFacesList: [],
  };
  const exported = VoxIO.exportOBJ(result, { mtlName: 'pbr.mtl', useAO: false });
  assert.match(exported.mtl, /Pm 0\.8000/);
  assert.match(exported.mtl, /Pr 0\.3000/);
  assert.match(exported.mtl, /Ke 0\.5000 0\.2510 0\.0000/);
});

// RED: task 2.3 triangulation (default material)

test('exportOBJ omite extensiones PBR para materiales default', () => {
  const { VoxIO } = loadRuntime();
  const result = {
    grid: new Int16Array([0]),
    dims: [1, 1, 1],
    voxels: 1,
    palette: [[255, 0, 0]],
    surfaceMaterials: [{ metallic: 0, roughness: 0, emissive: 0 }],
    greedyFacesList: [{ color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] }],
    naiveFacesList: [],
  };
  const exported = VoxIO.exportOBJ(result, { mtlName: 'default.mtl', useAO: false });
  assert.doesNotMatch(exported.mtl, /Pm/);
  assert.doesNotMatch(exported.mtl, /Pr/);
  assert.doesNotMatch(exported.mtl, /Ke/);
});

// RED: task 2.5

test('la escena contiene luz ambiental y direccional cuando el path PBR esta activo', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeModelResultWithMaterials([
    { metallic: 0, roughness: 0, emissive: 0 },
    { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
  ]);
  dbg.buildModel(result);
  const ambient = dbg.scene.children.find(o => o instanceof FakeAmbientLight);
  const directional = dbg.scene.children.find(o => o instanceof FakeDirectionalLight);
  assert.ok(ambient, 'scene must contain ambient light');
  assert.ok(directional, 'scene must contain directional light');
});

// RED: task 2.5 triangulation (flat path does not break)

test('la luz PBR no rompe el path flat', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeModelResultWithMaterials([
    { metallic: 0, roughness: 0, emissive: 0 },
    { metallic: 0, roughness: 0, emissive: 0 },
  ]);
  dbg.buildModel(result);
  const meshes = dbg.modelGroup.children.filter(o => o.kind === 'mesh');
  assert.equal(meshes.length, 1, 'flat path must keep a single mesh');
  assert.ok(meshes[0].material instanceof FakeMeshBasicMaterial, 'flat path must still use MeshBasicMaterial');
});

// ---------- Unit 9: materials-textures palette editor UI controls (PR #3) ----------

function makeTwoColorResultWithMaterials() {
  return {
    grid: new Int16Array([0, 1, 0, 1]),
    dims: [2, 2, 1],
    voxels: 4,
    naiveCount: 8,
    palette: [[255, 0, 0], [0, 255, 0]],
    surfaceMaterials: [
      { metallic: 0, roughness: 0, emissive: 0 },
      { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
    ],
    greedyFacesList: [
      { color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] },
      { color: 1, normal: [0, 0, 1], corners: [[1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0]], ao: [1, 1, 1, 1] },
    ],
    naiveFacesList: [],
    metrics: {},
    diagnostics: { warnings: [], views: [] },
  };
}

// RED: task 3.1
test('initPaletteEdit copia surfaceMaterials originales y editados', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResultWithMaterials();
  dbg.initPaletteEdit(result);
  const edit = dbg.state.paletteEdit;
  assert.ok(edit);
  assert.ok(Array.isArray(edit.surfaceMaterials));
  assert.equal(edit.surfaceMaterials.length, result.surfaceMaterials.length);
  assert.deepEqual(JSON.parse(JSON.stringify(edit.surfaceMaterials)), result.surfaceMaterials);
  assert.ok(Array.isArray(edit.originalSurfaceMaterials));
  assert.deepEqual(JSON.parse(JSON.stringify(edit.originalSurfaceMaterials)), result.surfaceMaterials);
  assert.notEqual(edit.surfaceMaterials, result.surfaceMaterials, 'must be a copy');
  assert.notEqual(edit.originalSurfaceMaterials, result.surfaceMaterials, 'must be a copy');
  assert.notEqual(edit.surfaceMaterials, edit.originalSurfaceMaterials, 'original and edited must be independent');
});

// RED: task 3.3
test('editSurfaceMaterial actualiza el material, lo clampa a [0,1] y reconstruye el preview', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResultWithMaterials();
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  dbg.editSurfaceMaterial(1, 'metallic', 1.5);
  assert.equal(dbg.state.paletteEdit.surfaceMaterials[1].metallic, 1.0);
  dbg.editSurfaceMaterial(1, 'roughness', -0.2);
  assert.equal(dbg.state.paletteEdit.surfaceMaterials[1].roughness, 0.0);
  dbg.editSurfaceMaterial(1, 'emissive', 0.75);
  assert.equal(dbg.state.paletteEdit.surfaceMaterials[1].emissive, 0.75);
  assert.equal(dbg.state.paletteEdit.dirty, true);
  const meshes = dbg.modelGroup.children.filter(o => o.kind === 'mesh');
  assert.ok(meshes.every(m => m.material instanceof FakeMeshStandardMaterial), 'preview must switch to PBR path');
});

// RED: task 3.3 triangulation (rejects invalid index)
test('editSurfaceMaterial rechaza indice fuera de rango', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResultWithMaterials();
  dbg.state.last = result;
  dbg.initPaletteEdit(result);
  assert.throws(() => dbg.editSurfaceMaterial(5, 'metallic', 0.5), /out of range/);
  assert.throws(() => dbg.editSurfaceMaterial(-1, 'emissive', 0.5), /out of range/);
});

// RED: task 3.5
test('resetPaletteEdit restaura surfaceMaterials originales', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResultWithMaterials();
  dbg.state.last = result;
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.initPaletteEdit(result);
  dbg.editSurfaceMaterial(1, 'metallic', 1.0);
  dbg.resetPaletteEdit();
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.surfaceMaterials)), result.surfaceMaterials);
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.originalSurfaceMaterials)), result.surfaceMaterials);
  assert.equal(dbg.state.paletteEdit.dirty, false);
});

// RED: task 3.5 triangulation (reorder)
test('reorderPaletteColor mueve surfaceMaterials junto con los colores', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResultWithMaterials();
  dbg.state.last = result;
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.initPaletteEdit(result);
  dbg.reorderPaletteColor(0, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.surfaceMaterials)), [
    { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
    { metallic: 0, roughness: 0, emissive: 0 },
  ]);
  const preview = dbg.buildPreview();
  assert.deepEqual(JSON.parse(JSON.stringify(preview.surfaceMaterials)), [
    { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
    { metallic: 0, roughness: 0, emissive: 0 },
  ]);
});

// RED: task 3.5 triangulation (merge)
test('mergePaletteColors descarta surfaceMaterial del origen y conserva el del destino', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResultWithMaterials();
  dbg.state.last = result;
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.initPaletteEdit(result);
  dbg.editSurfaceMaterial(0, 'metallic', 0.5);
  dbg.mergePaletteColors(1, 0);
  assert.equal(dbg.state.paletteEdit.surfaceMaterials.length, 1);
  assert.equal(dbg.state.paletteEdit.surfaceMaterials[0].metallic, 0.5);
  const preview = dbg.buildPreview();
  assert.equal(preview.surfaceMaterials.length, 1);
  assert.equal(preview.surfaceMaterials[0].metallic, 0.5);
});

// RED: task 3.5 triangulation (import)
test('importPaletteFile conserva surfaceMaterials de colores no tocados', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResultWithMaterials();
  dbg.state.last = result;
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.initPaletteEdit(result);
  dbg.editSurfaceMaterial(1, 'metallic', 1.0);
  const gpl = ['GIMP Palette', '#', '10 20 30'].join('\n');
  dbg.importPaletteFile(gpl, 'gpl');
  assert.deepEqual(JSON.parse(JSON.stringify(dbg.state.paletteEdit.surfaceMaterials)), [
    { metallic: 0, roughness: 0, emissive: 0 },
    { metallic: 1.0, roughness: 0.3, emissive: 0.5 },
  ]);
});

// RED: task 3.4
test('updateSwatches renderiza inputs M/R/E por swatch y los cablea a editSurfaceMaterial', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeTwoColorResultWithMaterials();
  dbg.state.last = result;
  dbg.state.pixels = { w: 2, h: 2 };
  dbg.initPaletteEdit(result);
  dbg.updateSwatches();
  const swatches = win.document.getElementById('swatches');
  const items = swatches.children;
  assert.equal(items.length, 2, 'must render one item per palette entry');
  const firstItem = items[0];
  const colorButton = firstItem.children.find(child => child.tagName === 'I');
  assert.ok(colorButton, 'swatch must contain a color button');
  const inputs = firstItem.children.filter(child => child.className === 'mat');
  assert.equal(inputs.length, 3, 'must render M/R/E inputs');
  const metallicInput = inputs.find(input => input.title === 'M 0');
  assert.ok(metallicInput, 'must label metallic input');
  metallicInput.value = '0.5';
  metallicInput.dispatchEvent({ type: 'change', stopPropagation() {}, target: metallicInput });
  assert.equal(dbg.state.paletteEdit.surfaceMaterials[0].metallic, 0.5);
  assert.equal(dbg.state.paletteEdit.dirty, true);
});

// ---------- Unit 10: glTF/GLB export (PR #1) ----------

function parseGLB(glb) {
  const bytes = glb instanceof Uint8Array ? glb : new Uint8Array(glb);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = new TextDecoder().decode(bytes.subarray(0, 4));
  const version = view.getUint32(4, true);
  const length = view.getUint32(8, true);
  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  const jsonBytes = bytes.subarray(20, 20 + jsonLen);
  const json = JSON.parse(new TextDecoder().decode(jsonBytes));
  let binOffset = 20 + jsonLen;
  binOffset += (4 - (binOffset % 4)) % 4;
  const binLen = view.getUint32(binOffset, true);
  const binType = view.getUint32(binOffset + 4, true);
  const bin = bytes.subarray(binOffset + 8, binOffset + 8 + binLen);
  return { magic, version, length, json, bin, jsonLen, binLen, jsonType, binType };
}

function readAccessor(gltf, bin, accessorIndex) {
  const accessor = gltf.accessors[accessorIndex];
  const bufferView = gltf.bufferViews[accessor.bufferView];
  const offset = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
  const componentType = accessor.componentType;
  const count = accessor.count;
  const type = accessor.type;
  const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
  const bytesPerComponent = { 5123: 2, 5125: 4, 5126: 4 }[componentType];
  const stride = bufferView.byteStride || (components * bytesPerComponent);
  const values = [];
  const view = new DataView(bin.buffer, bin.byteOffset + offset, count * stride);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < components; c++) {
      const idx = i * stride + c * bytesPerComponent;
      if (componentType === 5126) values.push(view.getFloat32(idx, true));
      else if (componentType === 5125) values.push(view.getUint32(idx, true));
      else values.push(view.getUint16(idx, true));
    }
  }
  return { accessor, values, min: accessor.min, max: accessor.max };
}

function makeCubeResult(opts = {}) {
  const palette = opts.palette || [[200, 120, 80]];
  const surfaceMaterials = opts.surfaceMaterials || [{ metallic: 0.8, roughness: 0.3, emissive: 0.5 }];
  return {
    grid: new Int16Array([0]),
    dims: [1, 1, 1],
    voxels: 1,
    palette,
    surfaceMaterials,
    greedyFacesList: [
      { normal: [0, 0, 1], color: 0, corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] },
      { normal: [0, 0, -1], color: 0, corners: [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]], ao: [1, 1, 1, 1] },
      { normal: [0, 1, 0], color: 0, corners: [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], ao: [1, 1, 1, 1] },
      { normal: [0, -1, 0], color: 0, corners: [[0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]], ao: [1, 1, 1, 1] },
      { normal: [1, 0, 0], color: 0, corners: [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]], ao: [1, 1, 1, 1] },
      { normal: [-1, 0, 0], color: 0, corners: [[0, 0, 1], [0, 0, 0], [0, 1, 0], [0, 1, 1]], ao: [1, 1, 1, 1] },
    ],
    naiveFacesList: [],
    metrics: {},
    diagnostics: { warnings: [], views: [] },
  };
}

function makeManyFacesResult(faceCount) {
  const faces = [];
  for (let i = 0; i < faceCount; i++) {
    faces.push({
      normal: [0, 0, 1],
      color: 0,
      corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
      ao: [1, 1, 1, 1],
    });
  }
  return {
    grid: new Int16Array([0]),
    dims: [1, 1, 1],
    voxels: 1,
    palette: [[255, 0, 0]],
    surfaceMaterials: [{ metallic: 0, roughness: 0, emissive: 0 }],
    greedyFacesList: faces,
    naiveFacesList: [],
    metrics: {},
    diagnostics: { warnings: [], views: [] },
  };
}

// RED: task 1.1
test('buildIndexedMesh emits outward winding matching exportOBJ', () => {
  const { VoxIO } = loadRuntime();
  const result = makeCubeResult();
  const mesh = VoxIO.buildIndexedMesh(result, {});
  let idx = 0;
  for (const face of result.greedyFacesList) {
    for (let t = 0; t < 2; t++) {
      const i0 = mesh.indices[idx + t * 3];
      const i1 = mesh.indices[idx + t * 3 + 1];
      const i2 = mesh.indices[idx + t * 3 + 2];
      const p0 = [mesh.positions[i0 * 3], mesh.positions[i0 * 3 + 1], mesh.positions[i0 * 3 + 2]];
      const p1 = [mesh.positions[i1 * 3], mesh.positions[i1 * 3 + 1], mesh.positions[i1 * 3 + 2]];
      const p2 = [mesh.positions[i2 * 3], mesh.positions[i2 * 3 + 1], mesh.positions[i2 * 3 + 2]];
      const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
      const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      const cross = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ];
      const len = Math.hypot(...cross);
      assert.ok(len > 0, 'triangle must have area');
      const normalized = cross.map(v => v / len);
      assert.deepEqual(normalized.map(v => Math.round(v * 1e6) / 1e6), face.normal);
    }
    idx += 6;
  }
});

// RED: task 2.1
test('exportGLB throws descriptive error for empty greedyFacesList', () => {
  const { VoxIO } = loadRuntime();
  const result = makeVoxelResult('empty');
  assert.throws(() => VoxIO.exportGLB(result, {}), /empty/i);
});

// RED: task 2.2
test('exportGLB produces GLB 2.0 with JSON and BIN chunks', () => {
  const { VoxIO } = loadRuntime();
  const glb = VoxIO.exportGLB(makeCubeResult(), {});
  const parsed = parseGLB(glb);
  assert.equal(parsed.magic, 'glTF');
  assert.equal(parsed.version, 2);
  assert.equal(parsed.jsonType, 0x4E4F534A);
  assert.equal(parsed.binType, 0x004E4942);
  assert.ok(parsed.json.asset);
  assert.equal(parsed.json.asset.version, '2.0');
  assert.equal(parsed.json.meshes.length, 1);
  assert.equal(parsed.json.buffers[0].byteLength % 4, 0, 'buffer length must be 4-byte aligned');
});

// RED: task 2.3
test('exportGLB emits 12 triangles for a 1x1x1 voxel', () => {
  const { VoxIO } = loadRuntime();
  const glb = VoxIO.exportGLB(makeCubeResult(), {});
  const parsed = parseGLB(glb);
  const mesh = parsed.json.meshes[0];
  const indexCounts = mesh.primitives.map(p => parsed.json.accessors[p.indices].count);
  const totalIndices = indexCounts.reduce((a, b) => a + b, 0);
  assert.equal(totalIndices, 36, '6 faces * 6 indices = 36');
  assert.equal(totalIndices / 3, 12, '12 triangles');
  assert.ok(mesh.primitives.every(p => p.mode === 4), 'all primitives use TRIANGLES');
});

// RED: task 2.4
test('exportGLB centers at origin and applies scale', () => {
  const { VoxIO } = loadRuntime();
  const glb = VoxIO.exportGLB(makeCubeResult(), { scale: 2.5 });
  const parsed = parseGLB(glb);
  const primitive = parsed.json.meshes[0].primitives[0];
  const pos = readAccessor(parsed.json, parsed.bin, primitive.attributes.POSITION);
  const accessor = pos.accessor;
  assert.equal(accessor.min[0], -1.25);
  assert.equal(accessor.max[0], 1.25);
  assert.equal(accessor.min[1], -1.25);
  assert.equal(accessor.max[1], 1.25);
  assert.equal(accessor.min[2], -1.25);
  assert.equal(accessor.max[2], 1.25);
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < pos.values.length; i += 3) {
    cx += pos.values[i];
    cy += pos.values[i + 1];
    cz += pos.values[i + 2];
  }
  const n = pos.values.length / 3;
  assert.equal(cx / n, 0);
  assert.equal(cy / n, 0);
  assert.equal(cz / n, 0);
});

// RED: task 2.5
test('exportGLB maps PBR metallic roughness and emissive factors', () => {
  const { VoxIO } = loadRuntime();
  const result = makeCubeResult({
    palette: [[255, 128, 0]],
    surfaceMaterials: [{ metallic: 0.8, roughness: 0.3, emissive: 0.5 }],
  });
  const glb = VoxIO.exportGLB(result, {});
  const parsed = parseGLB(glb);
  const material = parsed.json.materials[0];
  assert.equal(material.pbrMetallicRoughness.metallicFactor, 0.8);
  assert.equal(material.pbrMetallicRoughness.roughnessFactor, 0.3);
  assert.equal(material.pbrMetallicRoughness.baseColorFactor[0], 1);
  assert.ok(Math.abs(material.pbrMetallicRoughness.baseColorFactor[1] - 128 / 255) < 1e-6);
  assert.equal(material.pbrMetallicRoughness.baseColorFactor[2], 0);
  assert.equal(material.pbrMetallicRoughness.baseColorFactor[3], 1);
  assert.ok(Math.abs(material.emissiveFactor[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(material.emissiveFactor[1] - (128 / 255) * 0.5) < 1e-6);
  assert.equal(material.emissiveFactor[2], 0);
});

// RED: task 2.7 triangulation (promotion)
test('exportGLB uses UNSIGNED_SHORT for small meshes and UNSIGNED_INT for large meshes', () => {
  const { VoxIO } = loadRuntime();
  const small = VoxIO.exportGLB(makeManyFacesResult(100), {});
  const smallParsed = parseGLB(small);
  const smallIdx = smallParsed.json.accessors[smallParsed.json.meshes[0].primitives[0].indices];
  assert.equal(smallIdx.componentType, 5123, 'UNSIGNED_SHORT for small meshes');

  const large = VoxIO.exportGLB(makeManyFacesResult(10923), {});
  const largeParsed = parseGLB(large);
  const largeIdx = largeParsed.json.accessors[largeParsed.json.meshes[0].primitives[0].indices];
  assert.equal(largeIdx.componentType, 5125, 'UNSIGNED_INT when faces*6 > 65535');
});

// RED: task 2.8
test('exportGLB emits COLOR_0 when vertexColors is true and modulates by AO', () => {
  const { VoxIO } = loadRuntime();
  const result = makeCubeResult({ palette: [[255, 128, 0]] });
  result.greedyFacesList[0].ao = [1, 0.5, 0.25, 1];
  const glb = VoxIO.exportGLB(result, { vertexColors: true });
  const parsed = parseGLB(glb);
  const primitive = parsed.json.meshes[0].primitives[0];
  assert.ok(Object.prototype.hasOwnProperty.call(primitive.attributes, 'COLOR_0'), 'COLOR_0 must exist');
  const colors = readAccessor(parsed.json, parsed.bin, primitive.attributes.COLOR_0);
  const expected = [1, 128 / 255, 0];
  for (let v = 0; v < 4; v++) {
    const ao = result.greedyFacesList[0].ao[v];
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(colors.values[v * 3 + c] - expected[c] * ao) < 1e-6,
        `vertex ${v} channel ${c}: expected ${expected[c] * ao}, got ${colors.values[v * 3 + c]}`);
    }
  }
});

// RED: task 2.8 triangulation (no COLOR_0 by default)
test('exportGLB omits COLOR_0 when vertexColors is false', () => {
  const { VoxIO } = loadRuntime();
  const result = makeCubeResult({ palette: [[255, 128, 0]] });
  const glb = VoxIO.exportGLB(result, {});
  const parsed = parseGLB(glb);
  const primitive = parsed.json.meshes[0].primitives[0];
  assert.equal(Object.prototype.hasOwnProperty.call(primitive.attributes, 'COLOR_0'), false);
});

// RED: task 2.9 — PBR material index alignment after palette remap
test('exportGLB uses remapped palette material indices after applyRemap', () => {
  const { VoxIO } = loadRuntime();
  const PaletteIO = loadPaletteIORuntime();
  const result = {
    grid: new Int16Array([0, 1]),
    dims: [2, 1, 1],
    voxels: 2,
    palette: [[255, 0, 0], [0, 255, 0]],
    surfaceMaterials: [
      { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
      { metallic: 0, roughness: 0, emissive: 0 },
    ],
    greedyFacesList: [
      { color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] },
      { color: 1, normal: [0, 0, 1], corners: [[1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0]], ao: [1, 1, 1, 1] },
    ],
    naiveFacesList: [],
    metrics: {},
    diagnostics: { warnings: [], views: [] },
  };
  const editedPalette = [[0, 255, 0], [255, 0, 0]];
  const remapped = PaletteIO.applyRemap(result, editedPalette, [1, 0]);
  assert.deepEqual(JSON.parse(JSON.stringify(remapped.palette)), editedPalette);
  assert.equal(remapped.greedyFacesList[0].color, 1, 'first face remapped to index 1');
  assert.equal(remapped.greedyFacesList[1].color, 0, 'second face remapped to index 0');
  assert.equal(remapped.surfaceMaterials[1].metallic, 0.8, 'remapped surfaceMaterials[1] carries original PBR');
  const glb = VoxIO.exportGLB(remapped, {});
  const parsed = parseGLB(glb);
  assert.equal(parsed.json.materials.length, 2);
  assert.equal(parsed.json.materials[0].pbrMetallicRoughness.metallicFactor, 0);
  assert.equal(parsed.json.materials[1].pbrMetallicRoughness.metallicFactor, 0.8);
  const primitives = parsed.json.meshes[0].primitives;
  assert.equal(primitives.length, 2);
  assert.equal(primitives[0].material, 1, 'first face primitive references remapped PBR material');
  assert.equal(primitives[1].material, 0, 'second face primitive references remapped default material');
});

// RED: task 1.3
test('exportFBX stub throws descriptive error for empty greedyFacesList', () => {
  const { VoxIO } = loadRuntime();
  const result = makeVoxelResult('empty');
  assert.throws(() => VoxIO.exportFBX(result, {}), /empty|FBX/i);
});

// ---------- Unit 11: FBX ASCII export (PR #2) ----------

function parseFBXArray(fbx, label) {
  const re = new RegExp(label + ': \\*(\\d+) \\{ a: ([^}]*) \\}');
  const m = fbx.match(re);
  if (!m) return null;
  const values = m[2].split(',').filter(Boolean).map(Number);
  return { count: parseInt(m[1], 10), values };
}

// RED: task 3.1
test('exportFBX throws descriptive error for empty greedyFacesList', () => {
  const { VoxIO } = loadRuntime();
  const result = makeVoxelResult('empty');
  assert.throws(() => VoxIO.exportFBX(result, {}), /empty|FBX/i);
});

// RED: task 3.2
test('exportFBX produces FBX 7.5 header and top-level sections', () => {
  const { VoxIO } = loadRuntime();
  const fbx = VoxIO.exportFBX(makeCubeResult(), {});
  assert.match(fbx, /^; FBX 7\.5\.0 project project/m);
  assert.match(fbx, /FBXHeaderExtension:/);
  assert.match(fbx, /FBXVersion: 7500/);
  assert.match(fbx, /GlobalSettings:/);
  assert.match(fbx, /Documents:/);
  assert.match(fbx, /References:/);
  assert.match(fbx, /Definitions:/);
  assert.match(fbx, /Objects:/);
  assert.match(fbx, /Connections:/);
});

// RED: task 3.3
test('exportFBX emits Model:Mesh, Geometry, and 36 PolygonVertexIndex entries', () => {
  const { VoxIO } = loadRuntime();
  const fbx = VoxIO.exportFBX(makeCubeResult(), {});
  assert.match(fbx, /Model:\s*\d+, "Model::Mesh", "Mesh"/);
  assert.match(fbx, /Geometry:\s*\d+, "Geometry::Mesh", "Mesh"/);
  assert.match(fbx, /C: "OO",\d+,\d+/);
  const pvi = parseFBXArray(fbx, 'PolygonVertexIndex');
  assert.ok(pvi, 'PolygonVertexIndex array must exist');
  assert.equal(pvi.values.length, 36, 'cube has 12 triangle polygons');
  for (let i = 2; i < pvi.values.length; i += 3) {
    assert.ok(pvi.values[i] < 0, `polygon ${i / 3} end marker must be negative, got ${pvi.values[i]}`);
  }
});

// RED: task 3.4
test('exportFBX declares Y-up GlobalSettings and applies opts.scale', () => {
  const { VoxIO } = loadRuntime();
  const fbx = VoxIO.exportFBX(makeCubeResult(), { scale: 2.5 });
  assert.match(fbx, /P: "UpAxis", "int", "Integer", "",1/);
  const verts = parseFBXArray(fbx, 'Vertices');
  assert.ok(verts, 'Vertices array must exist');
  assert.ok(verts.values.includes(-1.25), 'scaled min must be -1.25');
  assert.ok(verts.values.includes(1.25), 'scaled max must be 1.25');
});

// RED: task 3.5
test('exportFBX maps metallic, roughness and emissive material properties', () => {
  const { VoxIO } = loadRuntime();
  const fbx = VoxIO.exportFBX(makeCubeResult({
    palette: [[255, 128, 0]],
    surfaceMaterials: [{ metallic: 0.8, roughness: 0.3, emissive: 0.5 }],
  }), {});
  assert.match(fbx, /Material:\s*\d+, "Material::color_0", ""/);
  assert.match(fbx, /P: "Metallic", "double", "Number", "",0\.800000/);
  assert.match(fbx, /P: "Roughness", "double", "Number", "",0\.300000/);
  assert.match(fbx, /P: "EmissiveColor", "Color", "", "E",0\.500000,0\.250980,0\.000000/);
});

// RED: task 3.7
test('exportFBX rejects outputs that exceed the memory budget', () => {
  const { VoxIO } = loadRuntime();
  assert.throws(() => {
    VoxIO.exportFBX(makeManyFacesResult(100000), {});
  }, error => error.code === 'FBX_EXPORT_BUDGET_EXCEEDED');
});

// RED: task 3.8 — PBR material index alignment after palette remap
test('exportFBX uses remapped palette material indices after applyRemap', () => {
  const { VoxIO } = loadRuntime();
  const PaletteIO = loadPaletteIORuntime();
  const result = {
    grid: new Int16Array([0, 1]),
    dims: [2, 1, 1],
    voxels: 2,
    palette: [[255, 0, 0], [0, 255, 0]],
    surfaceMaterials: [
      { metallic: 0.8, roughness: 0.3, emissive: 0.5 },
      { metallic: 0, roughness: 0, emissive: 0 },
    ],
    greedyFacesList: [
      { color: 0, normal: [0, 0, 1], corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], ao: [1, 1, 1, 1] },
      { color: 1, normal: [0, 0, 1], corners: [[1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0]], ao: [1, 1, 1, 1] },
    ],
    naiveFacesList: [],
    metrics: {},
    diagnostics: { warnings: [], views: [] },
  };
  const editedPalette = [[0, 255, 0], [255, 0, 0]];
  const remapped = PaletteIO.applyRemap(result, editedPalette, [1, 0]);
  assert.equal(remapped.greedyFacesList[0].color, 1, 'first face remapped to index 1');
  assert.equal(remapped.greedyFacesList[1].color, 0, 'second face remapped to index 0');
  assert.equal(remapped.surfaceMaterials[1].metallic, 0.8, 'remapped surfaceMaterials[1] carries original PBR');
  const fbx = VoxIO.exportFBX(remapped, {});
  const materialBlocks = fbx.split('    Material: ').slice(1);
  assert.equal(materialBlocks.length, 2);
  const color0Block = materialBlocks[0];
  const color1Block = materialBlocks[1];
  assert.match(color0Block, /"Material::color_0"/);
  assert.match(color1Block, /"Material::color_1"/);
  assert.match(color0Block, /P: "Metallic", "double", "Number", "",0\.000000/);
  assert.match(color1Block, /P: "Metallic", "double", "Number", "",0\.800000/);
  const materials = parseFBXArray(fbx, 'Materials');
  assert.ok(materials, 'LayerElementMaterial Materials array must exist');
  assert.deepEqual(materials.values, [1, 1, 0, 0], 'first face polygons use remapped material 1, second face use material 0');
});

// ---------- Unit 12: export-formats UI toggles and app wiring (PR #3) ----------

// RED: task 4.1
test('fmtGlb and fmtFbx format toggles are present and wired', () => {
  const win = loadAppRuntime();
  const fmtGlb = win.document.getElementById('fmtGlb');
  const fmtFbx = win.document.getElementById('fmtFbx');
  assert.ok(fmtGlb, 'fmtGlb toggle must exist');
  assert.ok(fmtFbx, 'fmtFbx toggle must exist');
  assert.ok(fmtGlb.classList.contains('on'), 'fmtGlb must default to on');
  assert.ok(fmtFbx.classList.contains('on'), 'fmtFbx must default to on');
  fmtGlb.dispatchEvent({ type: 'click' });
  assert.ok(!fmtGlb.classList.contains('on'), 'fmtGlb must toggle off');
  fmtFbx.dispatchEvent({ type: 'click' });
  assert.ok(!fmtFbx.classList.contains('on'), 'fmtFbx must toggle off');
  fmtGlb.dispatchEvent({ type: 'click' });
  fmtFbx.dispatchEvent({ type: 'click' });
  assert.ok(fmtGlb.classList.contains('on'), 'fmtGlb must toggle back on');
  assert.ok(fmtFbx.classList.contains('on'), 'fmtFbx must toggle back on');
});

// RED: task 4.3
test('collectResultFiles includes glb and fbx when requested', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeCubeResult();
  const files = dbg.collectResultFiles('hero', result, false, false, true, true);
  const names = files.map(file => file.name);
  assert.ok(names.includes('hero.glb'), 'must include hero.glb');
  assert.ok(names.includes('hero.fbx'), 'must include hero.fbx');
  assert.ok(!names.includes('hero.obj'), 'must not include hero.obj');
  assert.ok(!names.includes('hero.vox'), 'must not include hero.vox');
  assert.ok(!names.includes('hero.mtl'), 'must not include hero.mtl');
});

// RED: task 4.3 triangulation (obj/vox still work)
test('collectResultFiles keeps obj and vox when requested without glb/fbx', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeCubeResult();
  const files = dbg.collectResultFiles('hero', result, true, true, false, false);
  const names = files.map(file => file.name);
  assert.ok(names.includes('hero.obj'));
  assert.ok(names.includes('hero.mtl'));
  assert.ok(names.includes('hero.vox'));
  assert.ok(!names.includes('hero.glb'));
  assert.ok(!names.includes('hero.fbx'));
});

// RED: task 4.3 triangulation (glb/fbx off)
test('collectResultFiles excludes glb and fbx when not requested', () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const result = makeCubeResult();
  const files = dbg.collectResultFiles('hero', result, true, true, false, false);
  const names = files.map(file => file.name);
  assert.ok(!names.includes('hero.glb'));
  assert.ok(!names.includes('hero.fbx'));
});

// RED: task 4.4
test('exportBatch includes glb and fbx when toggles are on', async () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const canvas = fakeCanvas(2, 2, [255, 0, 0, 255]);
  dbg.addItem('hero.png', canvas, 'done', false);
  dbg.state.last = makeCubeResult();
  const fmtGlb = win.document.getElementById('fmtGlb');
  const fmtFbx = win.document.getElementById('fmtFbx');
  if (!fmtGlb.classList.contains('on')) fmtGlb.dispatchEvent({ type: 'click' });
  if (!fmtFbx.classList.contains('on')) fmtFbx.dispatchEvent({ type: 'click' });
  const fmtObj = win.document.getElementById('fmtObj');
  const fmtVox = win.document.getElementById('fmtVox');
  if (fmtObj.classList.contains('on')) fmtObj.dispatchEvent({ type: 'click' });
  if (fmtVox.classList.contains('on')) fmtVox.dispatchEvent({ type: 'click' });
  await dbg.exportBatch();
  assert.ok(dbg.downloadHistory.length > 0, 'batch must trigger a download');
  const lastDownload = dbg.downloadHistory[dbg.downloadHistory.length - 1];
  assert.ok(lastDownload.name.endsWith('.zip'), 'batch must download a zip');
  const entries = readZipEntries(lastDownload.bytes);
  assert.ok(entries.includes('hero.glb'), 'zip must contain hero.glb');
  assert.ok(entries.includes('hero.fbx'), 'zip must contain hero.fbx');
  assert.ok(!entries.includes('hero.obj'), 'zip must not contain hero.obj');
  assert.ok(!entries.includes('hero.vox'), 'zip must not contain hero.vox');
});

// RED: task 4.4 triangulation (all formats)
test('exportBatch includes all enabled formats', async () => {
  const win = loadAppRuntime();
  const dbg = win.__dbg;
  const canvas = fakeCanvas(2, 2, [255, 0, 0, 255]);
  dbg.addItem('hero.png', canvas, 'done', false);
  dbg.state.last = makeCubeResult();
  const fmtGlb = win.document.getElementById('fmtGlb');
  const fmtFbx = win.document.getElementById('fmtFbx');
  const fmtObj = win.document.getElementById('fmtObj');
  const fmtVox = win.document.getElementById('fmtVox');
  if (!fmtGlb.classList.contains('on')) fmtGlb.dispatchEvent({ type: 'click' });
  if (!fmtFbx.classList.contains('on')) fmtFbx.dispatchEvent({ type: 'click' });
  if (!fmtObj.classList.contains('on')) fmtObj.dispatchEvent({ type: 'click' });
  if (!fmtVox.classList.contains('on')) fmtVox.dispatchEvent({ type: 'click' });
  await dbg.exportBatch();
  const lastDownload = dbg.downloadHistory[dbg.downloadHistory.length - 1];
  const entries = readZipEntries(lastDownload.bytes);
  assert.ok(entries.includes('hero.glb'));
  assert.ok(entries.includes('hero.fbx'));
  assert.ok(entries.includes('hero.obj'));
  assert.ok(entries.includes('hero.mtl'));
  assert.ok(entries.includes('hero.vox'));
});

// ---------- Unit 13: LOD generation (PR #1) ----------

function fillGrid(dims, fn) {
  const [w, h, d] = dims;
  const grid = new Int16Array(w * h * d);
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        grid[x + w * (y + h * z)] = fn(x, y, z);
      }
    }
  }
  return grid;
}

function assertManifold(faces, label) {
  const edges = new Map();
  for (const face of faces) {
    const c = face.corners;
    for (let i = 0; i < 4; i++) {
      const a = c[i].join(',');
      const b = c[(i + 1) % 4].join(',');
      const key = a < b ? `${a}--${b}` : `${b}--${a}`;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  for (const [key, count] of edges) {
    assert.equal(count, 2, `${label}: edge ${key} must be shared by exactly two faces, got ${count}`);
  }
}

// RED: task 1.1
test('downsampleGrid selects dominant color with first-found tie-breaker', () => {
  const { Voxel } = loadRuntime();
  const dominant = new Int16Array([0, 0, 0, 0, 0, 1, 1, 1]);
  const out = Voxel.downsampleGrid(dominant, [2, 2, 2], 2);
  assert.deepEqual(Array.from(out.dims), [1, 1, 1]);
  assert.equal(out.grid[0], 0);

  const tie = new Int16Array([0, 1, 0, 1, 1, 0, 1, 0]);
  const tieOut = Voxel.downsampleGrid(tie, [2, 2, 2], 2);
  assert.equal(tieOut.grid[0], 0, 'first-found color wins ties');
});

// RED: task 1.1 triangulation (4x4x4 two-color slab)
test('downsampleGrid produces expected 2x2x2 grid from two-color 4x4x4 slab', () => {
  const { Voxel } = loadRuntime();
  const grid = fillGrid([4, 4, 4], (x, y, z) => (z < 2 ? 0 : 1));
  const out = Voxel.downsampleGrid(grid, [4, 4, 4], 2);
  assert.deepEqual(Array.from(out.dims), [2, 2, 2]);
  for (let z = 0; z < 2; z++) {
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        assert.equal(out.grid[x + 2 * (y + 2 * z)], z === 0 ? 0 : 1, `cell ${x},${y},${z}`);
      }
    }
  }
});

// RED: task 1.2 / 1.3
test('extractMesh builds lodFaces with strict budget ordering', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(4, 4, (x, y) => [x * 17, y * 17, 128, 255]);
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 4;
  const result = Voxel.voxelize(pixels, config, {});
  assert.ok(result.lodFaces);
  assert.ok(Array.isArray(result.lodFaces.high));
  assert.ok(Array.isArray(result.lodFaces.medium));
  assert.ok(Array.isArray(result.lodFaces.low));
  assert.ok(result.lodFaces.low.length < result.lodFaces.medium.length, `low ${result.lodFaces.low.length} < medium ${result.lodFaces.medium.length}`);
  assert.ok(result.lodFaces.medium.length < result.lodFaces.high.length, `medium ${result.lodFaces.medium.length} < high ${result.lodFaces.high.length}`);
});

// RED: task 1.4
test('every LOD face list is a closed manifold', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(4, 4, (x, y) => [x * 17, y * 17, 128, 255]);
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 4;
  const result = Voxel.voxelize(pixels, config, {});
  assertManifold(result.lodFaces.high, 'high');
  assertManifold(result.lodFaces.medium, 'medium');
  assertManifold(result.lodFaces.low, 'low');
});

// RED: task 1.2 default behavior
test('default LOD is high and greedyFacesList matches lodFaces.high', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(4, 4, () => [200, 120, 80, 255]);
  const result = Voxel.voxelize(pixels, Voxel.createDefaultConfig(), {});
  assert.equal(result.selectedLod, 'high');
  assert.equal(result.greedyFacesList.length, result.lodFaces.high.length);
  assert.deepEqual(JSON.parse(JSON.stringify(result.greedyFacesList)), JSON.parse(JSON.stringify(result.lodFaces.high)));
});

// RED: task 1.2 level selection
test('mesh.lod medium selects medium LOD and keeps high as default list', () => {
  const { Voxel } = loadRuntime();
  const pixels = makePixels(4, 4, (x, y) => [x * 17, y * 17, 128, 255]);
  const config = Voxel.createDefaultConfig();
  config.depth.layers = 4;
   config.mesh.lod = 'medium';
   const result = Voxel.voxelize(pixels, config, {});
    assert.equal(result.selectedLod, 'medium');
    assert.ok(result.lodFaces.medium.length < result.lodFaces.high.length);
});

// ---------- Work Unit 2: LOD export selection and palette remap ----------

function makeLodExportResult() {
  const result = makeCubeResult();
  result.lodFaces = {
    high: result.greedyFacesList,
    medium: result.greedyFacesList.slice(0, 2),
    low: result.greedyFacesList.slice(0, 1),
  };
  result.selectedLod = 'high';
  return result;
}

// RED: task 2.1
test('exportOBJ selects the requested low LOD and disables AO', () => {
  const { VoxIO } = loadRuntime();
  const result = makeLodExportResult();
  let annotateCalls = 0;
  const exported = VoxIO.exportOBJ(result, {
    lod: 'low',
    useAO: true,
    annotateAO() { annotateCalls++; },
  });
  assert.equal((exported.obj.match(/^f /gm) || []).length, 1);
  assert.equal(annotateCalls, 0);
  assert.match(exported.obj, /^usemtl color_0$/m);
});

// RED: task 2.1 triangulation (high LOD keeps AO)
test('exportOBJ selects the requested high LOD and keeps AO enabled', () => {
  const { VoxIO } = loadRuntime();
  const result = makeLodExportResult();
  let annotatedFaces = null;
  const exported = VoxIO.exportOBJ(result, {
    lod: 'high',
    useAO: true,
    annotateAO(faces) { annotatedFaces = faces; },
  });
  assert.equal((exported.obj.match(/^f /gm) || []).length, 6);
  assert.equal(annotatedFaces, result.lodFaces.high);
  assert.match(exported.obj, /vertex colors \+ AO/);
});

// RED: task 2.2
test('buildIndexedMesh selects the requested medium LOD and disables AO', () => {
  const { VoxIO } = loadRuntime();
  const result = makeLodExportResult();
  let annotateCalls = 0;
  const mesh = VoxIO.buildIndexedMesh(result, {
    lod: 'medium',
    useAO: true,
    annotateAO() { annotateCalls++; },
  });
  assert.equal(mesh.vertexCount, 8);
  assert.equal(mesh.indices.length, 12);
  assert.equal(annotateCalls, 0);
});

function expectedFaceVertexColors(rgb, ao) {
  const values = [];
  for (const factor of ao) {
    values.push((rgb[0] / 255) * factor, (rgb[1] / 255) * factor, (rgb[2] / 255) * factor);
  }
  return Array.from(new Float32Array(values));
}

// RED: Work Unit 2 gate remediation, AO is high-only
test('buildIndexedMesh ignores inherited AO in medium and low LOD vertex colors', () => {
  const { VoxIO } = loadRuntime();
  const rgb = [200, 120, 80];
  const inheritedAO = [0.1, 0.25, 0.5, 0.75];

  const mediumResult = makeLodExportResult();
  mediumResult.lodFaces.medium = mediumResult.lodFaces.medium.map(face => ({ ...face, ao: inheritedAO.slice() }));
  const medium = VoxIO.buildIndexedMesh(mediumResult, { lod: 'medium', vertexColors: true });

  const lowResult = makeLodExportResult();
  lowResult.lodFaces.low = lowResult.lodFaces.low.map(face => ({ ...face, ao: inheritedAO.slice() }));
  const low = VoxIO.buildIndexedMesh(lowResult, { lod: 'low', vertexColors: true });

  const neutralFace = expectedFaceVertexColors(rgb, [1, 1, 1, 1]);
  assert.deepEqual(Array.from(medium.colors), [...neutralFace, ...neutralFace]);
  assert.deepEqual(Array.from(low.colors), neutralFace);
});

// Approval/triangulation: high LOD keeps inherited AO modulation
test('buildIndexedMesh preserves AO in high LOD vertex colors', () => {
  const { VoxIO } = loadRuntime();
  const rgb = [200, 120, 80];
  const inheritedAO = [0.1, 0.25, 0.5, 0.75];
  const result = makeLodExportResult();
  result.lodFaces.high[0].ao = inheritedAO.slice();

  const mesh = VoxIO.buildIndexedMesh(result, { lod: 'high', vertexColors: true });

  assert.deepEqual(Array.from(mesh.colors.slice(0, 12)), expectedFaceVertexColors(rgb, inheritedAO));
});

// RED: task 2.2 triangulation (GLB serialization)
test('exportGLB serializes only the requested low LOD', () => {
  const { VoxIO } = loadRuntime();
  const glb = VoxIO.exportGLB(makeLodExportResult(), { lod: 'low' });
  const parsed = parseGLB(glb);
  const totalIndices = parsed.json.meshes[0].primitives
    .map(primitive => parsed.json.accessors[primitive.indices].count)
    .reduce((sum, count) => sum + count, 0);
  assert.equal(totalIndices, 6);
});

// RED: task 2.2 empty selected LOD
test('buildIndexedMesh rejects an empty selected LOD', () => {
  const { VoxIO } = loadRuntime();
  const result = makeLodExportResult();
  result.lodFaces.low = [];
  assertLodSelectionError(() => VoxIO.buildIndexedMesh(result, { lod: 'low' }), 'LOD_FACES_EMPTY', /selected low LOD is empty/i);
});

test('exportGLB rejects an empty selected LOD', () => {
  const { VoxIO } = loadRuntime();
  const result = makeLodExportResult();
  result.lodFaces.low = [];
  assertLodSelectionError(() => VoxIO.exportGLB(result, { lod: 'low' }), 'LOD_FACES_EMPTY', /selected low LOD is empty/i);
});

// RED: task 2.3
test('exportFBX serializes only the requested low LOD', () => {
  const { VoxIO } = loadRuntime();
  const fbx = VoxIO.exportFBX(makeLodExportResult(), { lod: 'low' });
  const polygons = parseFBXArray(fbx, 'PolygonVertexIndex');
  assert.ok(polygons, 'PolygonVertexIndex array must exist');
  assert.equal(polygons.values.length, 6);
});

// RED: task 2.3 triangulation (empty selected LOD)
test('exportFBX rejects an empty selected LOD', () => {
  const { VoxIO } = loadRuntime();
  const result = makeLodExportResult();
  result.lodFaces.low = [];
  assertLodSelectionError(() => VoxIO.exportFBX(result, { lod: 'low' }), 'LOD_FACES_EMPTY', /selected low LOD is empty/i);
});

function assertLodSelectionError(call, code, message) {
  assert.throws(call, error => {
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  });
}

// RED: Work Unit 2 gate remediation, explicit invalid LOD
test('all mesh exporters reject an explicitly invalid LOD', () => {
  const { VoxIO } = loadRuntime();
  const result = makeLodExportResult();
  assertLodSelectionError(() => VoxIO.exportOBJ(result, { lod: 'ultra' }), 'LOD_INVALID', /ultra.*high.*medium.*low/i);
  assertLodSelectionError(() => VoxIO.buildIndexedMesh(result, { lod: 'ultra' }), 'LOD_INVALID', /ultra.*high.*medium.*low/i);
  assertLodSelectionError(() => VoxIO.exportGLB(result, { lod: 'ultra' }), 'LOD_INVALID', /ultra.*high.*medium.*low/i);
  assertLodSelectionError(() => VoxIO.exportFBX(result, { lod: 'ultra' }), 'LOD_INVALID', /ultra.*high.*medium.*low/i);
});

// RED: Work Unit 2 gate remediation, explicit valid key with invalid storage
test('all mesh exporters reject a missing or non-array explicitly selected LOD', () => {
  const { VoxIO } = loadRuntime();
  const missing = makeLodExportResult();
  delete missing.lodFaces.medium;
  assertLodSelectionError(() => VoxIO.exportOBJ(missing, { lod: 'medium' }), 'LOD_FACES_INVALID', /medium.*missing or invalid/i);
  assertLodSelectionError(() => VoxIO.buildIndexedMesh(missing, { lod: 'medium' }), 'LOD_FACES_INVALID', /medium.*missing or invalid/i);

  const nonArray = makeLodExportResult();
  nonArray.lodFaces.medium = {};
  assertLodSelectionError(() => VoxIO.exportGLB(nonArray, { lod: 'medium' }), 'LOD_FACES_INVALID', /medium.*missing or invalid/i);
  assertLodSelectionError(() => VoxIO.exportFBX(nonArray, { lod: 'medium' }), 'LOD_FACES_INVALID', /medium.*missing or invalid/i);
});

// Approval/triangulation: omitted lod preserves legacy fallback
test('all mesh exporters preserve greedyFacesList fallback when lod is omitted', () => {
  const { VoxIO } = loadRuntime();
  const result = makeCubeResult();
  result.selectedLod = 'medium';

  const obj = VoxIO.exportOBJ(result, {});
  assert.equal((obj.obj.match(/^f /gm) || []).length, 6);

  const mesh = VoxIO.buildIndexedMesh(result, {});
  assert.equal(mesh.indices.length, 36);

  const glb = parseGLB(VoxIO.exportGLB(result, {}));
  const glbIndices = glb.json.meshes[0].primitives
    .map(primitive => glb.json.accessors[primitive.indices].count)
    .reduce((sum, count) => sum + count, 0);
  assert.equal(glbIndices, 36);

  const fbx = parseFBXArray(VoxIO.exportFBX(result, {}), 'PolygonVertexIndex');
  assert.ok(fbx, 'PolygonVertexIndex array must exist');
  assert.equal(fbx.values.length, 36);
});

// RED: Work Unit 2 gate remediation, explicit empty OBJ selection
test('exportOBJ rejects an empty explicitly selected LOD', () => {
  const { VoxIO } = loadRuntime();
  const result = makeLodExportResult();
  result.lodFaces.low = [];
  assertLodSelectionError(() => VoxIO.exportOBJ(result, { lod: 'low' }), 'LOD_FACES_EMPTY', /selected low LOD is empty/i);
});

// RED: task 2.4
test('applyRemap remaps every LOD face list', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResult();
  result.lodFaces = {
    high: [{ ...result.greedyFacesList[0], color: 0 }],
    medium: [{ ...result.greedyFacesList[0], color: 1 }],
    low: [
      { ...result.greedyFacesList[0], color: 0 },
      { ...result.greedyFacesList[0], color: 1 },
    ],
  };
  const remapped = PaletteIO.applyRemap(result, [[0, 255, 0], [255, 0, 0]], [1, 0]);
  assert.deepEqual(Array.from(remapped.lodFaces.high, face => face.color), [1]);
  assert.deepEqual(Array.from(remapped.lodFaces.medium, face => face.color), [0]);
  assert.deepEqual(Array.from(remapped.lodFaces.low, face => face.color), [1, 0]);
});

// RED: task 2.4 triangulation (merged palette and immutable source)
test('applyRemap merges LOD face colors without mutating the source LODs', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResult();
  result.lodFaces = {
    high: [{ ...result.greedyFacesList[0], color: 0 }],
    medium: [{ ...result.greedyFacesList[0], color: 1 }],
    low: [{ ...result.greedyFacesList[0], color: 1 }],
  };
  const remapped = PaletteIO.applyRemap(result, [[255, 255, 0]], [0, 0]);
  assert.deepEqual(Array.from(remapped.lodFaces.high, face => face.color), [0]);
  assert.deepEqual(Array.from(remapped.lodFaces.medium, face => face.color), [0]);
  assert.deepEqual(Array.from(remapped.lodFaces.low, face => face.color), [0]);
  assert.equal(result.lodFaces.medium[0].color, 1);
  assert.notEqual(remapped.lodFaces, result.lodFaces);
});

// RED: Work Unit 2 gate remediation, high/legacy reference identity
test('applyRemap preserves remapped high and greedyFacesList reference identity', () => {
  const PaletteIO = loadPaletteIORuntime();
  const result = makeRemapResult();
  result.greedyFacesList = [
    { ...result.greedyFacesList[0], color: 0 },
    { ...result.greedyFacesList[0], color: 1 },
  ];
  result.lodFaces = {
    high: result.greedyFacesList,
    medium: [{ ...result.greedyFacesList[0], color: 1 }],
    low: [{ ...result.greedyFacesList[0], color: 0 }],
  };
  const originalHigh = result.greedyFacesList;
  const originalMedium = result.lodFaces.medium;
  const originalLow = result.lodFaces.low;

  const remapped = PaletteIO.applyRemap(result, [[0, 255, 0], [255, 0, 0]], [1, 0]);

  assert.equal(remapped.greedyFacesList, remapped.lodFaces.high);
  assert.notEqual(remapped.greedyFacesList, originalHigh);
  assert.deepEqual(Array.from(remapped.greedyFacesList, face => face.color), [1, 0]);
  assert.deepEqual(Array.from(remapped.lodFaces.medium, face => face.color), [0]);
  assert.deepEqual(Array.from(remapped.lodFaces.low, face => face.color), [1]);
  assert.equal(result.greedyFacesList, result.lodFaces.high);
  assert.deepEqual(Array.from(originalHigh, face => face.color), [0, 1]);
  assert.deepEqual(Array.from(originalMedium, face => face.color), [1]);
  assert.deepEqual(Array.from(originalLow, face => face.color), [0]);
});

// ---------- Work Unit 3: LOD preview and export selector ----------

// RED: task 3.1
test('index.html exposes one accessible segmented LOD selector in the Mesh group', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'voxelizer', 'index.html'), 'utf8');
  const meshGroup = html.match(/<div class="grp">\s*<div class="sec-h"><span>Malla<\/span>[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(meshGroup, 'Mesh group must exist');
  const selectors = [...meshGroup[0].matchAll(/<div class="seg" id="lodSeg"([^>]*)>([\s\S]*?)<\/div>/g)];
  assert.equal(selectors.length, 1, 'Mesh group must contain exactly one LOD selector');
  assert.match(selectors[0][1], /role="group"/);
  assert.match(selectors[0][1], /aria-label="[^"]+"/);
  const buttons = [...selectors[0][2].matchAll(/<button([^>]*)data-lod="(high|medium|low)"([^>]*)>([^<]+)<\/button>/g)];
  assert.deepEqual(buttons.map(button => button[2]), ['high', 'medium', 'low']);
  for (const button of buttons) {
    const attrs = `${button[1]} ${button[3]}`;
    assert.match(attrs, /type="button"/);
    assert.match(attrs, /aria-pressed="(?:true|false)"/);
  }
});

// RED: task 3.2 default state
test('LOD selector initializes preview state and accessibility at high', () => {
  const win = loadLodAppRuntime();
  const buttons = win.document.getElementById('lodSeg').children;
  assert.equal(win.__dbg.state.previewLod, 'high');
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].classList.contains('on'), true);
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
  assert.equal(buttons[1].classList.contains('on'), false);
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'false');
});

// RED: task 3.2 listener and state reflection
test('LOD selector listener reflects medium and low in preview and export state', () => {
  const win = loadLodAppRuntime();
  const dbg = win.__dbg;
  const buttons = win.document.getElementById('lodSeg').children;
  dbg.state.last = makeLodExportResult();

  buttons[1].dispatchEvent({ type: 'click' });
  assert.equal(dbg.state.previewLod, 'medium');
  assert.equal(dbg.state.opts.lod, 'medium');
  assert.equal(buttons[1].classList.contains('on'), true);
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'false');

  buttons[2].dispatchEvent({ type: 'click' });
  assert.equal(dbg.state.previewLod, 'low');
  assert.equal(dbg.state.opts.lod, 'low');
  assert.equal(buttons[2].classList.contains('on'), true);
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'false');
});

// RED: task 3.3 selected preview geometry
test('buildModel rebuilds geometry from the selected medium and low LOD faces', () => {
  const win = loadLodAppRuntime();
  const dbg = win.__dbg;
  const result = makeLodExportResult();

  dbg.state.previewLod = 'medium';
  dbg.buildModel(result);
  assert.equal(dbg.mesh.geometry.index.length, 12);

  dbg.state.previewLod = 'low';
  dbg.buildModel(result);
  assert.equal(dbg.mesh.geometry.index.length, 6);
});

// RED: task 3.3 legacy fallback and unavailable lower LOD
test('buildModel falls back to legacy faces only for high preview LOD', () => {
  const win = loadLodAppRuntime();
  const dbg = win.__dbg;
  const legacy = makeCubeResult();

  dbg.state.previewLod = 'high';
  dbg.buildModel(legacy);
  assert.equal(dbg.mesh.geometry.index.length, 36);

  dbg.state.previewLod = 'medium';
  assert.throws(() => dbg.buildModel(legacy), /medium.*unavailable/i);
});

// RED: task 3.4 interactive export wiring
test('collectResultFiles passes the selected preview LOD to OBJ GLB and FBX', () => {
  const win = loadLodAppRuntime();
  const dbg = win.__dbg;
  const seen = {};
  win.VoxIO.exportOBJ = (result, options) => { seen.obj = options.lod; return { obj: '', mtl: '' }; };
  win.VoxIO.exportGLB = (result, options) => { seen.glb = options.lod; return new Uint8Array([1]); };
  win.VoxIO.exportFBX = (result, options) => { seen.fbx = options.lod; return 'fbx'; };
  dbg.state.previewLod = 'low';
  dbg.state.opts.lod = 'high';

  dbg.collectResultFiles('hero', makeLodExportResult(), true, false, true, true);

  assert.deepEqual(seen, { obj: 'low', glb: 'low', fbx: 'low' });
});

// RED: task 3.4 batch snapshot triangulation
test('collectResultFiles preserves an explicit batch LOD instead of preview state', () => {
  const win = loadLodAppRuntime();
  const dbg = win.__dbg;
  const seen = {};
  win.VoxIO.exportOBJ = (result, options) => { seen.obj = options.lod; return { obj: '', mtl: '' }; };
  win.VoxIO.exportGLB = (result, options) => { seen.glb = options.lod; return new Uint8Array([1]); };
  win.VoxIO.exportFBX = (result, options) => { seen.fbx = options.lod; return 'fbx'; };
  dbg.state.previewLod = 'low';

  dbg.collectResultFiles('hero', makeLodExportResult(), true, false, true, true, { ...dbg.state.opts, lod: 'medium' });

  assert.deepEqual(seen, { obj: 'medium', glb: 'medium', fbx: 'medium' });
});

// RED: task 3.5 mesh-default reset
test('resetMesh restores the default high preview and export LOD', () => {
  const win = loadLodAppRuntime();
  const dbg = win.__dbg;
  const buttons = win.document.getElementById('lodSeg').children;
  dbg.state.last = makeLodExportResult();
  dbg.buildModel(dbg.state.last);
  buttons[2].dispatchEvent({ type: 'click' });
  assert.equal(dbg.state.previewLod, 'low');

  win.document.getElementById('resetMesh').dispatchEvent({ type: 'click' });

  assert.equal(dbg.state.previewLod, 'high');
  assert.equal(dbg.state.opts.lod, 'high');
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
  assert.equal(buttons[2].getAttribute('aria-pressed'), 'false');
});

// RED: task 3.6 preview-only rebuild
test('LOD selector rebuilds the selected preview without scheduling voxelization', () => {
  const win = loadLodAppRuntime();
  const dbg = win.__dbg;
  const result = makeLodExportResult();
  const buttons = win.document.getElementById('lodSeg').children;
  dbg.state.last = result;
  dbg.buildModel(result);
  const rafCalls = win.__rafCalls;
  assert.equal(dbg.mesh.geometry.index.length, 36);

  buttons[1].dispatchEvent({ type: 'click' });

  assert.equal(dbg.state.previewLod, 'medium');
  assert.equal(dbg.state.last, result);
  assert.equal(dbg.mesh.geometry.index.length, 12);
  assert.equal(win.__rafCalls, rafCalls);
});

// RED: task 3.6 unavailable lower LOD policy
test('LOD selector disables unavailable lower previews without substituting high', () => {
  const win = loadLodAppRuntime();
  const dbg = win.__dbg;
  const legacy = makeCubeResult();
  const buttons = win.document.getElementById('lodSeg').children;
  dbg.state.last = legacy;
  dbg.buildModel(legacy);
  const rafCalls = win.__rafCalls;

  assert.equal(buttons[0].disabled, false);
  assert.equal(buttons[1].disabled, true);
  assert.equal(buttons[2].disabled, true);
  buttons[1].dispatchEvent({ type: 'click' });
  assert.equal(dbg.state.previewLod, 'high');
  assert.equal(dbg.mesh.geometry.index.length, 36);
  assert.equal(win.__rafCalls, rafCalls);
});

test('staff at edge survives strict mode with mirrored back view', () => {
  // Simulates user's case: staff at x=8 in front, mirrored to x=1 in back
  // Only front+back views, strict mode (default)
  const { Voxel } = loadRuntime();
  const W = 10, H = 10;
  const front = makePixels(W, H, (x, y) => {
    const body = x >= 2 && x <= 7 && y >= 2 && y <= 7;
    const staff = x === 8 && y >= 2 && y <= 7;
    return (body || staff) ? [200, 100, 50, 255] : [0, 0, 0, 0];
  });
  // Back is horizontally mirrored: staff at x=1 (mirrored from x=8), body mirrored too
  const back = makePixels(W, H, (x, y) => {
    const mirrorX = (W - 1) - x;
    const body = mirrorX >= 2 && mirrorX <= 7 && y >= 2 && y <= 7;
    const staff = mirrorX === 8 && y >= 2 && y <= 7;
    return (body || staff) ? [150, 80, 40, 255] : [0, 0, 0, 0];
  });
  const config = Voxel.createDefaultConfig();
  config.material.enabled = false;
  config.depth.layers = 2;
  config.reconstruction.mode = 'strict';
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back, inferred: true }] });
  // Front: body x=2..7 (6 cols) × y=2..7 (6 rows) = 36, staff x=8 × 6 rows = 6 => 42 pixels × 2 layers = 84
  const bodyOnly = 6 * 6 * 2; // 72
  assert.ok(result.voxels > bodyOnly, `should include staff voxels, got ${result.voxels} > ${bodyOnly}`);
  // Verify staff column has voxels at middle y
  const midY = H - 1 - 5; // y=5 in screen coords
  const staffIndex = 8 + W * (midY + H * 1); // x=8, z=1
  assert.ok(result.grid[staffIndex] >= 0, `staff voxel should exist at x=8, y=5, z=1`);
});

test('staff disappears when back image is not a true mirror (asymmetric alpha)', () => {
  // Regression: back image may not perfectly mirror front's alpha for thin features
  const { Voxel } = loadRuntime();
  const W = 10, H = 10;
  const front = makePixels(W, H, (x, y) => {
    const body = x >= 2 && x <= 7 && y >= 2 && y <= 7;
    const staff = x === 8 && y >= 2 && y <= 7;
    return (body || staff) ? [200, 100, 50, 255] : [0, 0, 0, 0];
  });
  // Back has body but staff column is missing (simulates wrong mirroring or low alpha)
  const back = makePixels(W, H, (x, y) => {
    const mirrorX = (W - 1) - x;
    const body = mirrorX >= 2 && mirrorX <= 7 && y >= 2 && y <= 7;
    return body ? [150, 80, 40, 255] : [0, 0, 0, 0];
  });
  const config = Voxel.createDefaultConfig();
  config.material.enabled = false;
  config.depth.layers = 2;
  config.reconstruction.mode = 'strict';
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back, inferred: true }] });
  // Staff should be killed by strict mode because back has no alpha at x=1
  const bodyOnly = 6 * 6 * 2; // 72
  assert.ok(result.voxels <= bodyOnly, `staff should be filtered out, got ${result.voxels}`);
});

test('staff survives at realistic 64x64 scale with mirrored back', () => {
  // Mimics user's actual scenario: 64x64 front with staff at x=60, back with staff at x=3
  const { Voxel } = loadRuntime();
  const W = 64, H = 64;
  const front = makePixels(W, H, (x, y) => {
    const body = x >= 10 && x <= 55 && y >= 10 && y <= 55;
    const staff = x === 60 && y >= 15 && y <= 50;
    return (body || staff) ? [200, 100, 50, 255] : [0, 0, 0, 0];
  });
  // Back is horizontally mirrored
  const back = makePixels(W, H, (x, y) => {
    const mirrorX = (W - 1) - x;
    const body = mirrorX >= 10 && mirrorX <= 55 && y >= 10 && y <= 55;
    const staff = mirrorX === 60 && y >= 15 && y <= 50;
    return (body || staff) ? [150, 80, 40, 255] : [0, 0, 0, 0];
  });
  const config = Voxel.createDefaultConfig();
  config.material.enabled = false;
  config.depth.layers = 2;
  config.reconstruction.mode = 'strict';
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back, inferred: true }] });
  // Body: 46 cols × 46 rows = 2116 pixels × 2 layers = 4232 voxels
  // Staff: 1 col × 36 rows = 36 pixels × 2 layers = 72 voxels
  // Total: 4232 + 72 = 4304 voxels
  const bodyOnly = 46 * 46 * 2; // 4232
  assert.ok(result.voxels > bodyOnly, `should include staff voxels, got ${result.voxels} > ${bodyOnly}`);
  // Verify staff column has voxels at middle y
  const midY = H - 1 - 30; // y=30 in screen coords
  const staffIndex = 60 + W * (midY + H * 1); // x=60, z=1
  assert.ok(result.grid[staffIndex] >= 0, `staff voxel should exist at x=60, y=30, z=1`);
});

test('staff lost when back image is off by 1 pixel (misaligned mirror)', () => {
  // Regression: if back image is not perfectly mirrored, staff can be lost
  const { Voxel } = loadRuntime();
  const W = 64, H = 64;
  const front = makePixels(W, H, (x, y) => {
    const body = x >= 10 && x <= 55 && y >= 10 && y <= 55;
    const staff = x === 60 && y >= 15 && y <= 50;
    return (body || staff) ? [200, 100, 50, 255] : [0, 0, 0, 0];
  });
  // Back is mirrored but staff is at x=2 instead of x=3 (off by 1 pixel)
  const back = makePixels(W, H, (x, y) => {
    const mirrorX = (W - 1) - x;
    const body = mirrorX >= 10 && mirrorX <= 55 && y >= 10 && y <= 55;
    const staff = mirrorX === 61 && y >= 15 && y <= 50; // off by 1 pixel
    return (body || staff) ? [150, 80, 40, 255] : [0, 0, 0, 0];
  });
  const config = Voxel.createDefaultConfig();
  config.material.enabled = false;
  config.depth.layers = 2;
  config.reconstruction.mode = 'strict';
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back, inferred: true }] });
  // Staff should be lost because back has no alpha at x=3 (it's at x=2)
  const bodyOnly = 46 * 46 * 2; // 4232
  assert.ok(result.voxels <= bodyOnly + 10, `staff should be filtered out due to misalignment, got ${result.voxels}`);
});

test('edgeTolerance > 0 recovers staff from misaligned back mirror', () => {
  // Solution: edgeTolerance allows fuzzy matching near edges
  const { Voxel } = loadRuntime();
  const W = 64, H = 64;
  const front = makePixels(W, H, (x, y) => {
    const body = x >= 10 && x <= 55 && y >= 10 && y <= 55;
    const staff = x === 60 && y >= 15 && y <= 50;
    return (body || staff) ? [200, 100, 50, 255] : [0, 0, 0, 0];
  });
  // Back is mirrored but staff is at x=2 instead of x=3 (off by 1 pixel)
  const back = makePixels(W, H, (x, y) => {
    const mirrorX = (W - 1) - x;
    const body = mirrorX >= 10 && mirrorX <= 55 && y >= 10 && y <= 55;
    const staff = mirrorX === 61 && y >= 15 && y <= 50; // off by 1 pixel
    return (body || staff) ? [150, 80, 40, 255] : [0, 0, 0, 0];
  });
  const config = Voxel.createDefaultConfig();
  config.material.enabled = false;
  config.depth.layers = 2;
  config.reconstruction.mode = 'strict';
  config.reconstruction.edgeTolerance = 0.02; // 2% tolerance = ~1.3 pixels on 64px
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back, inferred: true }] });
  // With edgeTolerance, staff should survive even with 1-pixel misalignment
  const bodyOnly = 46 * 46 * 2; // 4232
  assert.ok(result.voxels > bodyOnly, `edgeTolerance should recover staff, got ${result.voxels} > ${bodyOnly}`);
  // Verify staff column has voxels at middle y
  const midY = H - 1 - 30; // y=30 in screen coords
  const staffIndex = 60 + W * (midY + H * 1); // x=60, z=1
  assert.ok(result.grid[staffIndex] >= 0, `staff voxel should exist with edgeTolerance`);
});

test('staff survives with inferred back view (mirrored)', () => {
  // Regression: inferred back views should be mirrored correctly
  const { Voxel } = loadRuntime();
  const W = 10, H = 10;
  const front = makePixels(W, H, (x, y) => {
    const body = x >= 2 && x <= 7 && y >= 2 && y <= 7;
    const staff = x === 8 && y >= 2 && y <= 7;
    return (body || staff) ? [200, 100, 50, 255] : [0, 0, 0, 0];
  });
  // Back is horizontally mirrored (inferred)
  const back = makePixels(W, H, (x, y) => {
    const mirrorX = (W - 1) - x;
    const body = mirrorX >= 2 && mirrorX <= 7 && y >= 2 && y <= 7;
    const staff = mirrorX === 8 && y >= 2 && y <= 7;
    return (body || staff) ? [150, 80, 40, 255] : [0, 0, 0, 0];
  });
  const config = Voxel.createDefaultConfig();
  config.material.enabled = false;
  config.depth.layers = 2;
  config.reconstruction.mode = 'strict';
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back }] });
  // Body: 6 cols × 6 rows = 36 pixels × 2 layers = 72 voxels
  // Staff: 1 col × 6 rows = 6 pixels × 2 layers = 12 voxels
  // Total: 72 + 12 = 84 voxels
  const bodyOnly = 6 * 6 * 2; // 72
  assert.ok(result.voxels > bodyOnly, `staff should survive with inferred back view, got ${result.voxels} > ${bodyOnly}`);
  // Verify staff column has voxels at middle y
  const midY = H - 1 - 5; // y=5 in screen coords
  const staffIndex = 8 + W * (midY + H * 1); // x=8, z=1
  assert.ok(result.grid[staffIndex] >= 0, `staff voxel should exist at x=8, y=5, z=1`);
});

test('preserve-front mode keeps thin components even with mismatched back view', () => {
  const { Voxel } = loadRuntime();
  const W = 10, H = 10;
  const front = makePixels(W, H, (x, y) => {
    const body = x >= 2 && x <= 7 && y >= 2 && y <= 7;
    const staff = x === 8 && y >= 2 && y <= 7;
    return (body || staff) ? [200, 100, 50, 255] : [0, 0, 0, 0];
  });
  const back = makePixels(W, H, (x, y) => {
    const mirrorX = (W - 1) - x;
    const body = mirrorX >= 2 && mirrorX <= 7 && y >= 2 && y <= 7;
    return body ? [150, 80, 40, 255] : [0, 0, 0, 0];
  });
  const config = Voxel.createDefaultConfig();
  config.material.enabled = false;
  config.depth.layers = 2;
  config.reconstruction.mode = 'preserve-front';
  const result = Voxel.voxelize(front, config, { views: [{ id: 'rear', role: 'back', pixels: back, inferred: true }] });
  const midY = H - 1 - 5;
  const staffIndex = 8 + W * (midY + H * 1);
  assert.ok(result.grid[staffIndex] >= 0, 'preserve-front keeps staff without back support');
  assert.ok(result.voxels >= 84, `should have all front voxels, got ${result.voxels}`);
});
