// Copied from apps/desktop/src/renderer/brand/logo3d.ts by scripts/brand-loader.mjs: edit that file, then run the script.
/*
 * The MobPilot 3D logo: the designer's hexagon-M (mark-paths.ts, unchanged) extruded into glossy
 * magenta-purple metal with a rounded bevel and an engraved M, lit by a neon studio and turning on
 * its vertical axis (one turn every 4 s, the front moving right to left, constant speed).
 *
 * Framework-free, so one file serves the desktop app, the Next.js site (a copy) and the static site
 * (a bundle); scripts/brand-loader.mjs makes the copies. It upgrades a CSS loader (.mp-loader, see
 * mp-loader.css) in place: the CSS mark shows first and stays if WebGL is unavailable, so a loader
 * never ends up blank.
 */
import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { MARK_M, MARK_WHITE } from './mark-paths';

const W = 242; // the mark's box, in the designer's units
const H = 264;
const DEPTH = 48; // slab thickness
const BEVEL = 9; // rounded bevel, taken from inside the outline so the silhouette stays exact
const TURN_MS = 4000;
const ELEVATION = 10; // degrees: the camera looks down at it slightly

// The brand palette, pushed toward the reference render's hot magenta for the face and sides.
const DARK = '#180B35';
const FACE = ['#ee86ff', '#d23bfc', '#b417fa', '#9008f2', '#5c02cf'];
const SIDE = { top: '#f4b0ff', mid: '#c62cf8', low: '#5606c4' };

type Poly = [number, number][];

/** Shapes from a path, with y flipped to point up (Three's convention). */
function shapes(d: string, evenodd: boolean): THREE.Shape[] {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><path transform="matrix(1 0 0 -1 0 ${H})" ${evenodd ? 'fill-rule="evenodd"' : ''} d="${d}"/></svg>`;
  return new SVGLoader().parse(svg).paths.flatMap((p) => p.toShapes());
}

/** Point in polygon (tells the M channel's walls from the outer walls). */
function inside(poly: Poly, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

let geometryCache: { body: THREE.ExtrudeGeometry; floor: THREE.ShapeGeometry } | null = null;

/** The slab and the engraved M's floor; built once and shared by every loader on the page. */
function geometries() {
  if (geometryCache) return geometryCache;
  const body = new THREE.ExtrudeGeometry(shapes(MARK_WHITE, true), {
    depth: DEPTH - 2 * BEVEL, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL, bevelOffset: -BEVEL, bevelSegments: 10, curveSegments: 28,
  });
  body.translate(-W / 2, -H / 2, -(DEPTH - 2 * BEVEL) / 2);

  // Side walls (group 1): a metallic gradient by height, and the M channel's walls darkening with
  // depth (ambient occlusion), so the engraved M reads deep from any angle.
  const pos = body.getAttribute('position');
  const colors = new Float32Array(pos.count * 3).fill(1);
  const side = body.groups.find((g) => g.materialIndex === 1)!;
  const mPoly: Poly = shapes(MARK_M, false)[0]!.getPoints(4).map((p) => [p.x - W / 2, p.y - H / 2]);
  const xs = mPoly.map((q) => q[0]), ys = mPoly.map((q) => q[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const mWide: Poly = mPoly.map(([x, y]) => [cx + (x - cx) * 1.06, cy + (y - cy) * 1.06]);
  const top = new THREE.Color(SIDE.top), mid = new THREE.Color(SIDE.mid), low = new THREE.Color(SIDE.low);
  const half = DEPTH / 2;
  for (let i = side.start; i < side.start + side.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const h = (y + H / 2) / H; // 0 bottom … 1 top
    const c = h > 0.5 ? mid.clone().lerp(top, (h - 0.5) * 1.3) : low.clone().lerp(mid, h * 2);
    if (inside(mWide, x, y)) c.multiplyScalar(0.85 - 0.7 * (1 - Math.min(1, Math.abs(z) / half))); // deeper is darker
    colors.set([c.r, c.g, c.b], i * 3);
  }
  body.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  // The engraved M's floor, halfway through (seen from either side).
  const floor = new THREE.ShapeGeometry(shapes(MARK_M, false), 24);
  floor.translate(-W / 2, -H / 2, 0);
  geometryCache = { body, floor };
  return geometryCache;
}

/** A vertical or diagonal gradient on a small canvas, as a texture. Stops are evenly spaced colours or [offset, colour] pairs. */
function gradientTexture(w: number, h: number, stops: (string | [number, string])[], diagonal: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  const grad = diagonal ? g.createLinearGradient(0, 0, w, h) : g.createLinearGradient(0, 0, 0, h);
  stops.forEach((s, i) => (typeof s === 'string' ? grad.addColorStop(i / (stops.length - 1), s) : grad.addColorStop(s[0], s[1])));
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A neon studio for the metal to reflect: the reflections move naturally as the logo turns. */
function studio(renderer: THREE.WebGLRenderer): THREE.Texture {
  const env = new THREE.Scene();
  // The surround: lit violet above, deep below, so the metal reads purple everywhere, not black.
  const sky = gradientTexture(4, 256, [[0, '#f8b8ff'], [0.32, '#c83cf6'], [0.62, '#5a10b0'], [1, DARK]], false);
  env.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial({ map: sky, side: THREE.BackSide })));
  const panel = (color: string, k: number, w: number, h: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide, toneMapped: false }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  panel('#ffd2ff', 7, 7, 4.5, -6, 6, 7); // key softbox, upper left
  panel('#ffffff', 14, 12, 0.35, 0, 9, 3); // a thin white strip above: sharp lines on the bevels
  panel('#ffffff', 10, 0.35, 9, -9, 2, 2); // and one to the left
  panel('#b62cff', 8, 1.4, 12, 9, 0.5, -1); // magenta-purple rim, right
  panel('#D946EF', 4, 1.2, 10, -8, -1, -5); // magenta kicker, back left
  panel('#7a5cff', 1.2, 12, 1.6, 0, -8, 4); // a touch of blue-violet from below
  panel('#A020F0', 5, 10, 6, 0, 2, -10); // back rim
  panel('#c83cf0', 2.6, 9, 6, 0, 1.5, 9); // soft magenta front fill behind the camera: the face reads violet head-on
  const pmrem = new THREE.PMREMGenerator(renderer);
  const map = pmrem.fromScene(env, 0.03).texture;
  pmrem.dispose();
  env.traverse((o) => {
    if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.MeshBasicMaterial).map?.dispose(); (o.material as THREE.Material).dispose(); }
  });
  return map;
}

let areaLightsReady = false;

export interface Logo3D {
  /** Size of the canvas in CSS px; the pixel ratio is capped at 2. */
  resize(width: number, height: number, dpr?: number): void;
  /** Draws the frame at `ms` into the turn. */
  renderAt(ms: number): void;
  start(): void;
  stop(): void;
  dispose(): void;
}

/** Renders the 3D logo into `canvas` (transparent background). Throws if WebGL is unavailable. */
export function createLogo3D(canvas: HTMLCanvasElement, { preserveDrawingBuffer = false } = {}): Logo3D {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer, powerPreference: 'low-power' });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Neutral keeps saturated purples purple (ACES shifts them toward blue).
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const envMap = studio(renderer);
  scene.environment = envMap;

  const { body, floor } = geometries();
  const faceMap = gradientTexture(256, 256, FACE, true);
  faceMap.repeat.set(1 / W, 1 / H); // cap UVs are the shape's own coordinates (0–242, 0–264)
  const metal = { metalness: 0.88, roughness: 0.22, clearcoat: 0.85, clearcoatRoughness: 0.1 };
  // A faint glow from the face's own gradient keeps it from ever going near black.
  const faceMat = new THREE.MeshPhysicalMaterial({ ...metal, map: faceMap, emissiveMap: faceMap, emissive: '#ffffff', emissiveIntensity: 0.12, envMapIntensity: 1.25 });
  const sideMat = new THREE.MeshPhysicalMaterial({ ...metal, roughness: 0.18, vertexColors: true, envMapIntensity: 1.4, side: THREE.DoubleSide });
  const floorMat = new THREE.MeshPhysicalMaterial({ color: '#2a0660', metalness: 0.7, roughness: 0.42, side: THREE.DoubleSide, envMapIntensity: 0.35 });

  const mark = new THREE.Group();
  mark.add(new THREE.Mesh(body, [faceMat, sideMat]));
  mark.add(new THREE.Mesh(floor, floorMat));
  mark.scale.setScalar(2 / H); // the mark is 2 units tall
  const pivot = new THREE.Group();
  pivot.add(mark);
  scene.add(pivot);

  // Softboxes close to the logo: their reflections slide across the faces as it turns (a flat face
  // reflects the distant studio evenly, so that alone cannot make a moving shine).
  if (!areaLightsReady) { RectAreaLightUniformsLib.init(); areaLightsReady = true; }
  const softbox = (color: string, intensity: number, w: number, h: number, x: number, y: number, z: number) => {
    const l = new THREE.RectAreaLight(color, intensity, w, h);
    l.position.set(x, y, z);
    l.lookAt(0, 0, 0);
    scene.add(l);
  };
  softbox('#ffc6ff', 9, 2.8, 1.6, -2.2, 2.3, 3.4); // key: lavender-pink, upper left
  softbox('#ffffff', 9, 3.2, 0.12, 0.4, 2.8, 2.6); // thin white strip: sharp lines on the bevels
  softbox('#e889ff', 6, 0.8, 3.2, 2.9, 0.3, 1.6); // bright lilac rim on the right edge

  // Crisp highlights the environment alone would blur.
  const light = (color: string, intensity: number, x: number, y: number, z: number) => {
    const l = new THREE.DirectionalLight(color, intensity);
    l.position.set(x, y, z);
    scene.add(l);
  };
  light('#f6c8ff', 2.4, -3, 4, 5); // key
  light('#b62cff', 2.2, 4, 1.5, -3); // rim
  light('#6a5cff', 0.5, 0, -4, 2); // under

  // Framing: the mark fills 1/1.6 of the canvas height, seen from slightly above.
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  const dist = 3.2 / (2 * Math.tan(THREE.MathUtils.degToRad(13)));
  const el = THREE.MathUtils.degToRad(ELEVATION);
  camera.position.set(0, dist * Math.sin(el), dist * Math.cos(el));
  camera.lookAt(0, 0, 0);

  let frame = 0, startedAt = 0, elapsed = 0, running = false;
  const renderAt = (ms: number) => {
    pivot.rotation.y = -((ms % TURN_MS) / TURN_MS) * Math.PI * 2; // front moves right to left
    renderer.render(scene, camera);
  };
  const tick = (now: number) => {
    if (!running) return;
    elapsed = now - startedAt;
    renderAt(elapsed);
    frame = requestAnimationFrame(tick);
  };
  return {
    resize(width, height, dpr = Math.min(window.devicePixelRatio || 1, 2)) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    renderAt,
    // Resumes where it stopped, so pausing off screen never makes the logo jump.
    start() { if (running) return; running = true; startedAt = performance.now() - elapsed; frame = requestAnimationFrame(tick); },
    stop() { running = false; cancelAnimationFrame(frame); },
    dispose() {
      running = false;
      cancelAnimationFrame(frame);
      [faceMat, sideMat, floorMat].forEach((m) => m.dispose());
      faceMap.dispose();
      envMap.dispose();
      renderer.dispose();
    },
  };
}

/** True when the browser can render the 3D logo at all (jsdom, old browsers and blocked GPUs cannot). */
export function canRender3D(): boolean {
  try {
    if (typeof WebGLRenderingContext === 'undefined') return false;
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

/**
 * Upgrades a CSS loader (.mp-loader) to the 3D logo: adds the canvas and the light pool, and once the
 * first frame is drawn sets data-mp3d="ready" (mp-loader.css then swaps the CSS mark for the canvas).
 * It renders only while the loader is on screen and the tab is visible, creates the WebGL context
 * the first time the loader shows, and draws one still frame when the user prefers reduced motion.
 * Returns a cleanup that puts the CSS loader back.
 */
export function enhanceLoader(root: HTMLElement): () => void {
  const view = root.querySelector<HTMLElement>('.mp-loader-view');
  if (!view || root.dataset.mp3d || !canRender3D()) return () => {};
  root.dataset.mp3d = 'pending';
  const pool = document.createElement('i');
  pool.className = 'mp-loader-pool';
  const canvas = document.createElement('canvas');
  canvas.className = 'mp-loader-3d';
  canvas.setAttribute('aria-hidden', 'true');
  view.append(pool, canvas);

  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let logo: Logo3D | null = null;
  let onScreen = false;
  let failed = false;

  const fallBack = () => { failed = true; logo?.dispose(); logo = null; delete root.dataset.mp3d; };
  const fit = () => {
    const r = canvas.getBoundingClientRect();
    if (r.width && r.height) logo?.resize(r.width, r.height);
  };
  const update = () => {
    const show = onScreen && document.visibilityState === 'visible' && !failed;
    if (show && !logo) {
      try {
        logo = createLogo3D(canvas);
      } catch {
        fallBack();
        return;
      }
      fit();
      logo.renderAt(still ? TURN_MS * 0.07 : 0); // reduced motion: one still three-quarter view
      root.dataset.mp3d = 'ready';
    }
    if (!logo || still) return;
    if (show) logo.start();
    else logo.stop();
  };

  const io = new IntersectionObserver((entries) => { onScreen = entries.some((e) => e.isIntersecting); update(); });
  io.observe(root);
  const ro = new ResizeObserver(() => { fit(); if (still && logo) logo.renderAt(TURN_MS * 0.07); });
  ro.observe(canvas);
  document.addEventListener('visibilitychange', update);
  canvas.addEventListener('webglcontextlost', fallBack);

  return () => {
    io.disconnect();
    ro.disconnect();
    document.removeEventListener('visibilitychange', update);
    canvas.removeEventListener('webglcontextlost', fallBack);
    logo?.dispose();
    pool.remove();
    canvas.remove();
    delete root.dataset.mp3d;
  };
}
