import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CockpitAudioEngine } from '../audio/cockpitAudio';
import {
  CameraPreset,
  CockpitState,
  getBridge,
  INITIAL_COCKPIT_STATE,
  levelToBar,
  PnevmDirection,
  SGU_BOTTOM_ROW,
  SGU_TOP_ROW,
  SguButtonName,
  StrobeMode,
  WeatherMode,
} from '../types/sgu';
import { buildControlDeck, ControlDeckHandle, DeckAction } from './controlDeck';
import { buildNightCity, NightCityBuild } from './nightCity';
import { createMultimediaScreenTexture } from './textures';

export const W212_MODEL_URL =
  'https://cdn.jsdelivr.net/gh/alpanvpn/3dmodd@main/mercedes_e_class_w212-v1.glb';

// Reusable scratch objects to keep the render tick strictly GC-free.
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _pointer = new THREE.Vector2();
const _gaugeOffColor = new THREE.Color(0x16181e);
const _gaugeOnColor = new THREE.Color(0xffffff);
const _redStrobeColor = new THREE.Color(0xff162c);
const _blueStrobeColor = new THREE.Color(0x186cff);

function detectSoftwareWebGL(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

/**
 * Generates a neutral charcoal nocturnal street environment map via PMREMGenerator
 * (dark slate sky, charcoal tarmac bounce, warm sodium streetlamp strips, neutral specular ribbons)
 * so chrome, leather, and lacquered wood reflect cleanly without tinting wet asphalt blue.
 */
function createNightEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x050507);

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const addPanel = (
    w: number,
    h: number,
    colorHex: number,
    intensity: number,
    pos: [number, number, number],
    rot: [number, number, number],
  ) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const col = new THREE.Color(colorHex).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    envScene.add(mesh);
    geos.push(geo);
    mats.push(mat);
  };

  // Neutral dark tarmac bounce & restrained neutral obsidian sky
  addPanel(30, 30, 0x0a0a0c, 0.9, [0, -6, 0], [-Math.PI / 2, 0, 0]);
  addPanel(30, 30, 0x1a1a1f, 0.55, [0, 9, 0], [Math.PI / 2, 0, 0]);

  // Warm sodium-amber streetlamp reflection ribbons along flanking avenue sides
  addPanel(24, 0.85, 0xffc270, 2.7, [-9, 4.8, 0], [0.42, Math.PI / 2, 0]);
  addPanel(24, 0.85, 0xffc270, 2.7, [9, 4.8, 0], [0.42, -Math.PI / 2, 0]);
  addPanel(2.4, 1.05, 0xffe2b2, 3.6, [-6, 5.5, -5], [0.5, 0.65, 0]);
  addPanel(2.4, 1.05, 0xffe2b2, 3.6, [6, 5.5, -5], [0.5, -0.65, 0]);

  // Subtle neutral ivory/graphite horizon highlights for chrome star & dashboard trim
  addPanel(22, 1.1, 0x7c7a76, 0.9, [0, 1.9, -11], [0, 0, 0]);
  addPanel(22, 1.0, 0x5c5b5e, 0.72, [0, 1.6, 11], [0, Math.PI, 0]);
  addPanel(14, 0.52, 0xeae7e1, 1.35, [0, 7.6, -2.2], [Math.PI / 2, 0, 0]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  geos.forEach((g) => g.dispose());
  mats.forEach((m) => m.dispose());
  return rt;
}

interface RainSystem {
  lines: THREE.LineSegments;
  positions: Float32Array;
  speeds: Float32Array;
  count: number;
  step: (dt: number) => void;
  dispose: () => void;
}

/**
 * Single-draw-call falling exterior rain streaks positioned strictly outside the front windshield.
 */
function createRainSystem(count: number): RainSystem {
  const positions = new Float32Array(count * 6);
  const speeds = new Float32Array(count);

  const resetDrop = (i: number, randomY: boolean) => {
    let x = (Math.random() - 0.5) * 12.6;
    let z = -1.45 - Math.random() * 14.5;
    // Keep rain outside the immediate windshield/cabin overhang corridor at low drop height
    if (z > -2.35 && Math.abs(x) < 1.02) {
      x = x < 0 ? -1.08 - Math.random() * 2.5 : 1.08 + Math.random() * 2.5;
    }
    const y = randomY ? 0.2 + Math.random() * 4.8 : 4.2 + Math.random() * 1.1;
    const len = 0.3 + Math.random() * 0.22;
    const base = i * 6;
    positions[base] = x;
    positions[base + 1] = y;
    positions[base + 2] = z;
    positions[base + 3] = x - 0.028;
    positions[base + 4] = y - len;
    positions[base + 5] = z + 0.032;
    speeds[i] = 10.5 + Math.random() * 4.8;
  };

  for (let i = 0; i < count; i++) {
    resetDrop(i, true);
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);

  const mat = new THREE.LineBasicMaterial({
    color: 0xd9dce2,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });

  const lines = new THREE.LineSegments(geo, mat);
  lines.name = 'ExteriorRainStreaks';
  lines.frustumCulled = false;

  const step = (dt: number) => {
    const safeDt = Math.min(dt, 0.06);
    for (let i = 0; i < count; i++) {
      const base = i * 6;
      const fall = speeds[i] * safeDt;
      const driftX = -0.35 * safeDt;
      positions[base] += driftX;
      positions[base + 1] -= fall;
      positions[base + 3] += driftX;
      positions[base + 4] -= fall;
      if (positions[base + 1] < 0.05) {
        resetDrop(i, false);
      }
    }
    posAttr.needsUpdate = true;
  };

  const dispose = () => {
    geo.dispose();
    mat.dispose();
  };

  return { lines, positions, speeds, count, step, dispose };
}

/**
 * Separates the sloped driver door window glass triangles (world X >= splitX) from the
 * outside wing-mirror glass triangles merged into mesh_DoorFL_mat_glass_0 so only the window rolls down.
 */
function splitDoorWindowFromMirror(
  sourceMesh: THREE.Mesh,
  splitWorldX: number,
): { mirrorGeo: THREE.BufferGeometry; windowGeo: THREE.BufferGeometry } | null {
  const src = sourceMesh.geometry;
  const posAttr = src.getAttribute('position');
  if (!posAttr) return null;

  sourceMesh.updateWorldMatrix(true, false);
  const worldMat = sourceMesh.matrixWorld;
  const nonIndexed = src.index ? src.toNonIndexed() : src.clone();
  const niPos = nonIndexed.getAttribute('position');
  const niNorm = nonIndexed.getAttribute('normal');
  const niUv = nonIndexed.getAttribute('uv');

  const mirrorVerts: number[] = [];
  const mirrorNorms: number[] = [];
  const mirrorUvs: number[] = [];
  const winVerts: number[] = [];
  const winNorms: number[] = [];
  const winUvs: number[] = [];

  const pushTri = (i: number, vOut: number[], nOut: number[], uOut: number[]) => {
    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      vOut.push(niPos.getX(idx), niPos.getY(idx), niPos.getZ(idx));
      if (niNorm) nOut.push(niNorm.getX(idx), niNorm.getY(idx), niNorm.getZ(idx));
      if (niUv) uOut.push(niUv.getX(idx), niUv.getY(idx));
    }
  };

  for (let i = 0; i < niPos.count; i += 3) {
    _v1.fromBufferAttribute(niPos, i).applyMatrix4(worldMat);
    _v2.fromBufferAttribute(niPos, i + 1).applyMatrix4(worldMat);
    _v3.fromBufferAttribute(niPos, i + 2).applyMatrix4(worldMat);
    const avgX = (_v1.x + _v2.x + _v3.x) / 3;
    if (avgX < splitWorldX) {
      pushTri(i, mirrorVerts, mirrorNorms, mirrorUvs);
    } else {
      pushTri(i, winVerts, winNorms, winUvs);
    }
  }

  nonIndexed.dispose();
  if (winVerts.length === 0) return null;

  const makeGeo = (v: number[], n: number[], u: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    if (n.length === v.length) {
      g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    } else {
      g.computeVertexNormals();
    }
    if (u.length === (v.length / 3) * 2) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    }
    return g;
  };

  return {
    mirrorGeo: makeGeo(mirrorVerts, mirrorNorms, mirrorUvs),
    windowGeo: makeGeo(winVerts, winNorms, winUvs),
  };
}

interface SpringAxis {
  pos: number;
  vel: number;
  target: number;
}

interface BoundNode {
  obj: THREE.Object3D;
  basePos: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  localUp: THREE.Vector3;
  localRight: THREE.Vector3;
  localForward: THREE.Vector3;
  worldZ: number;
}

export interface EngineCallbacks {
  onStateChange: (state: CockpitState) => void;
  onLoadProgress: (percent: number, stage: string) => void;
  onLoadReady: () => void;
  onLoadError: (message: string) => void;
}

function captureLocalAxes(obj: THREE.Object3D): BoundNode {
  obj.updateWorldMatrix(true, false);
  const parentQuat = new THREE.Quaternion();
  if (obj.parent) obj.parent.getWorldQuaternion(parentQuat);
  const invParent = parentQuat.clone().invert();
  const wp = new THREE.Vector3();
  obj.getWorldPosition(wp);
  return {
    obj,
    basePos: obj.position.clone(),
    baseQuat: obj.quaternion.clone(),
    localUp: new THREE.Vector3(0, 1, 0).applyQuaternion(invParent).normalize(),
    localRight: new THREE.Vector3(1, 0, 0).applyQuaternion(invParent).normalize(),
    localForward: new THREE.Vector3(0, 0, -1).applyQuaternion(invParent).normalize(),
    worldZ: wp.z,
  };
}

function evaluateStrobe(mode: StrobeMode, t: number): { red: number; blue: number } {
  if (mode === 'off') return { red: 0, blue: 0 };
  if (mode === 'patrol') {
    const phase = (t % 0.84) / 0.84;
    if (phase < 0.48) {
      const sub = phase / 0.48;
      const on = (sub > 0.0 && sub < 0.19) || (sub > 0.3 && sub < 0.49) || (sub > 0.6 && sub < 0.82);
      return { red: on ? 1 : 0, blue: 0 };
    }
    if (phase >= 0.5 && phase < 0.98) {
      const sub = (phase - 0.5) / 0.48;
      const on = (sub > 0.0 && sub < 0.19) || (sub > 0.3 && sub < 0.49) || (sub > 0.6 && sub < 0.82);
      return { red: 0, blue: on ? 1 : 0 };
    }
    return { red: 0, blue: 0 };
  }
  const phase = (t % 0.28) / 0.28;
  const red = (phase >= 0.0 && phase < 0.2) || (phase >= 0.28 && phase < 0.44) ? 1.0 : 0;
  const blue = (phase >= 0.5 && phase < 0.7) || (phase >= 0.78 && phase < 0.94) ? 1.0 : 0;
  return { red, blue };
}

export class W212CockpitEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private envRT: THREE.WebGLRenderTarget;
  private city: NightCityBuild;
  private rain: RainSystem;
  private deck: ControlDeckHandle;
  private cabinAttachedRig: THREE.Group;
  private rigAttachedToBody = false;
  private audio: CockpitAudioEngine;

  // Recessed W212 upper COMAND display splash ("Alpan Hazard 7007")
  private screenTexture: THREE.CanvasTexture;
  private screenBackingMesh: THREE.Mesh;
  private screenSplashMesh: THREE.Mesh;
  private screenSplashMat: THREE.MeshBasicMaterial;

  private raycaster = new THREE.Raycaster();
  private hitTargets: THREE.Object3D[] = [];
  private activePointerButton: { pointerId: number; action: DeckAction } | null = null;
  private lastHoverCheck = 0;

  // Cleanly separated headlights (neutral warm xenon white) and red/blue strobes
  // Strictly positioned ahead of the front bumper (minZ = -2.344 -> z = -2.54).
  // Strobe lights have visible = false & intensity = 0 whenever strobeMode === 'off'.
  private headlightL: THREE.SpotLight;
  private headlightR: THREE.SpotLight;
  private strobeSpotRed: THREE.SpotLight;
  private strobeSpotBlue: THREE.SpotLight;
  private windshieldBounce: THREE.PointLight;
  private bumperGlowL: THREE.Sprite;
  private bumperGlowR: THREE.Sprite;
  private cabinDome: THREE.PointLight;

  // Single beltline clip plane attached strictly to the driver door window glass material
  private windowClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.992);
  private windowSlideLocal = new THREE.Vector3();

  // Bound W212 hierarchy nodes once loaded
  private carRoot: THREE.Object3D | null = null;
  private bodyNode: BoundNode | null = null;
  private wheelNodes: BoundNode[] = [];
  private steeringNode: BoundNode | null = null;
  private rpmNode: BoundNode | null = null;
  private gasPedalNode: BoundNode | null = null;
  private driverWindowNode: BoundNode | null = null;
  private gaugeMaterial: THREE.MeshStandardMaterial | null = null;

  // Kinematics, ignition & spring state
  private state: CockpitState = structuredClone(INITIAL_COCKPIT_STATE);
  private frontSpring: SpringAxis = { pos: 0, vel: 0, target: 0 };
  private rearSpring: SpringAxis = { pos: 0, vel: 0, target: 0 };
  private squatSpring: SpringAxis = { pos: 0, vel: 0, target: 0 };
  private lastAppliedCamDeltaY = 0;
  private lastAppliedCamDeltaX = 0;
  private lastAppliedCamDeltaZ = 0;
  private ignitionBlend = 0;
  private ignitionStartAge = 99;
  private windowProgress = 0;
  private highBeamBlend = 0;
  private gasBlend = 0;
  private rpmNormalized = 0;

  private camGoalPos: THREE.Vector3 | null = null;
  private camGoalTarget: THREE.Vector3 | null = null;

  private disposed = false;
  private contextLost = false;
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private lastTimestamp = 0;
  private elapsed = 0;
  private lastReportedBarKey = '5.5|5.5';
  private resizeObserver: ResizeObserver;

  private dracoLoader: DRACOLoader;
  private gltfLoader: GLTFLoader;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.audio = new CockpitAudioEngine(undefined, () => {
      if (this.disposed) return;
      this.state.musicPlaying = false;
      this.emitState();
    });

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    // Strict smartphone-friendly DPR cap (<= 1.25) and zero shadow maps for steady 60 FPS
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.25));
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = false;
    this.renderer.localClippingEnabled = true;
    container.appendChild(this.renderer.domElement);

    const isCompactViewport = Math.min(width, height) < 720;
    const anisotropy = Math.min(isCompactViewport ? 2 : 4, this.renderer.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050609);
    this.scene.fog = new THREE.FogExp2(0x050609, 0.0145);

    this.envRT = createNightEnvironmentMap(this.renderer);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.88;

    this.camera = new THREE.PerspectiveCamera(
      this.computeFov(width / height),
      width / height,
      0.03,
      300,
    );

    // Constrained driver head-rotation OrbitControls inside the cockpit
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.09;
    this.controls.enablePan = false;
    this.controls.enableZoom = false;
    this.controls.rotateSpeed = -0.44;
    this.controls.minDistance = 0.04;
    this.controls.maxDistance = 0.16;
    this.controls.minAzimuthAngle = -Math.PI * 0.56;
    this.controls.maxAzimuthAngle = Math.PI * 0.52;
    this.controls.minPolarAngle = Math.PI * 0.16;
    this.controls.maxPolarAngle = Math.PI * 0.64;

    this.applyPresetImmediate('driver');

    this.controls.addEventListener('start', () => {
      this.camGoalPos = null;
      this.camGoalTarget = null;
    });
    this.controls.addEventListener('change', () => {
      this.requestRender();
    });

    // Neutral dark charcoal ambient fill — zero artificial blue wash across the road
    const hemi = new THREE.HemisphereLight(0x2a2a2e, 0x0b0a09, 0.44);
    this.scene.add(hemi);

    // Open receding night boulevard (zero city PointLights)
    this.city = buildNightCity(anisotropy);
    this.city.setWeather(this.state.weather === 'rain');
    this.scene.add(this.city.group);

    // Lean single-draw-call exterior rain streaks sized for low mobile GPU heat
    const rainCount = this.isSoftwareGl || isCompactViewport ? 80 : 130;
    this.rain = createRainSystem(rainCount);
    this.rain.lines.visible = this.state.weather === 'rain';
    this.scene.add(this.rain.lines);

    // Rigid interior/lighting rig — reparented directly inside the W212 Body node upon load
    // via bodyObj.attach() so screen splash and remotes track the dashboard with zero drift.
    this.cabinAttachedRig = new THREE.Group();
    this.cabinAttachedRig.name = 'SprungCabinRig';
    this.scene.add(this.cabinAttachedRig);

    // Soft warm courtesy interior illumination (subtle when ignition off, richer once running)
    this.cabinDome = new THREE.PointLight(0xffe6c7, 0.68, 1.55, 2.0);
    this.cabinDome.position.set(-0.1, 1.24, -0.06);
    this.cabinAttachedRig.add(this.cabinDome);

    // Dedicated white headlights ahead of front bumper (strictly OFF until ignition starts)
    this.headlightL = this.makeForwardSpot(0xfff7eb, -0.62, 0.72, -2.54, -1.1, -0.35, -36);
    this.headlightR = this.makeForwardSpot(0xfff7eb, 0.62, 0.72, -2.54, 1.1, -0.35, -36);
    this.headlightL.visible = false;
    this.headlightR.visible = false;

    // Dedicated red & blue patrol strobe cones (strictly visible=false & intensity=0 when OFF)
    this.strobeSpotRed = this.makeForwardSpot(0xff162c, -0.4, 0.72, -2.56, -0.9, -0.1, -46);
    this.strobeSpotBlue = this.makeForwardSpot(0x186cff, 0.4, 0.72, -2.56, 0.9, -0.1, -46);
    this.strobeSpotRed.visible = false;
    this.strobeSpotBlue.visible = false;

    // Lightweight additive glow sprites strictly outside the front grille/headlights
    this.bumperGlowL = this.makeGlowSprite(0xff162c, -0.52, 0.78, -2.52, 2.1);
    this.bumperGlowR = this.makeGlowSprite(0x186cff, 0.52, 0.78, -2.52, 2.1);

    // Subtle localized cowl/windshield-base bounce strictly during active strobe flashes
    this.windshieldBounce = new THREE.PointLight(0xff162c, 0, 1.4, 2.0);
    this.windshieldBounce.position.set(0, 1.04, -1.08);
    this.windshieldBounce.visible = false;
    this.cabinAttachedRig.add(this.windshieldBounce);

    // Recessed W212 upper center COMAND multimedia display (measured recess: x[-0.080,0.056], y[0.916,0.997], z=-0.641)
    this.screenBackingMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.138, 0.082),
      new THREE.MeshStandardMaterial({
        color: 0x030407,
        roughness: 0.16,
        metalness: 0.08,
        envMapIntensity: 0.32,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    this.screenBackingMesh.name = 'COMAND_Screen_OffBacking';
    this.screenBackingMesh.position.set(-0.012, 0.9565, -0.6378);
    this.cabinAttachedRig.add(this.screenBackingMesh);

    this.screenTexture = createMultimediaScreenTexture(anisotropy, () => this.requestRender());
    this.screenSplashMat = new THREE.MeshBasicMaterial({
      map: this.screenTexture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.screenSplashMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.134, 0.0795),
      this.screenSplashMat,
    );
    this.screenSplashMesh.name = 'COMAND_Screen_Splash';
    this.screenSplashMesh.position.set(-0.012, 0.9565, -0.6362);
    this.screenSplashMesh.renderOrder = 2;
    this.screenSplashMesh.visible = false;
    this.cabinAttachedRig.add(this.screenSplashMesh);

    // Single unified rigid dual mount (hero K-13 SGU + matching ALPAN PREMIUM. air remote) on central AC vents
    this.deck = buildControlDeck(anisotropy, () => this.requestRender());
    this.deck.root.position.set(-0.006, 0.859, -0.506);
    this.deck.root.rotation.order = 'YXZ';
    this.deck.root.rotation.set(-0.2, -0.26, 0);
    this.deck.root.scale.setScalar(1.12);
    this.cabinAttachedRig.add(this.deck.root);
    this.hitTargets.push(...this.deck.hitTargets);

    this.syncSuspensionTargets();
    this.frontSpring.pos = this.frontSpring.target;
    this.rearSpring.pos = this.rearSpring.target;

    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('/draco/');
    this.dracoLoader.preload();

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);

    this.bindDomEvents();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.requestRender();
    this.loadModel();
  }

  private makeForwardSpot(
    color: number,
    x: number,
    y: number,
    z: number,
    tx: number,
    ty: number,
    tz: number,
  ): THREE.SpotLight {
    const spot = new THREE.SpotLight(color, 0, 115, 0.45, 0.7, 1.32);
    spot.position.set(x, y, z);
    spot.target.position.set(tx, ty, tz);
    this.cabinAttachedRig.add(spot);
    this.cabinAttachedRig.add(spot.target);
    return spot;
  }

  private makeGlowSprite(
    color: number,
    x: number,
    y: number,
    z: number,
    scale: number,
  ): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({
      map: this.city.glowTexture,
      color,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(x, y, z);
    sp.scale.set(scale, scale, 1);
    sp.visible = false;
    this.cabinAttachedRig.add(sp);
    return sp;
  }

  private computeFov(aspect: number): number {
    if (aspect < 0.95) {
      // Generous portrait FOV scaled smoothly from 9:16 (~75 deg) to tall phones (~82 deg)
      // so the open road, gauges, steering rim, hero K-13, and ALPAN remote all frame together cleanly.
      return THREE.MathUtils.clamp(68 + (0.95 - aspect) * 28, 68, 82);
    }
    return THREE.MathUtils.clamp(60 - (aspect - 1.0) * 2.5, 56, 60);
  }

  private getPresetPose(preset: CameraPreset): { pos: THREE.Vector3; target: THREE.Vector3 } {
    const aspect =
      Math.max(1, this.container.clientWidth) / Math.max(1, this.container.clientHeight);
    const isPortrait = aspect < 0.9;
    const isTallPhone = aspect < 0.52;

    if (preset === 'console') {
      // Crisp close-up highlighting the unified hero K-13 + ALPAN PREMIUM. mount and upper screen
      if (isPortrait) {
        return isTallPhone
          ? {
              pos: new THREE.Vector3(-0.072, 0.955, -0.105),
              target: new THREE.Vector3(-0.055, 0.928, -0.197),
            }
          : {
              pos: new THREE.Vector3(-0.072, 0.955, -0.115),
              target: new THREE.Vector3(-0.055, 0.928, -0.207),
            };
      }
      return {
        pos: new THREE.Vector3(-0.088, 0.948, -0.16),
        target: new THREE.Vector3(-0.068, 0.921, -0.252),
      };
    }

    if (isPortrait) {
      return isTallPhone
        ? {
            pos: new THREE.Vector3(-0.24, 1.138, 0.315),
            target: new THREE.Vector3(-0.222, 1.114, 0.225),
          }
        : {
            pos: new THREE.Vector3(-0.245, 1.138, 0.31),
            target: new THREE.Vector3(-0.228, 1.114, 0.22),
          };
    }
    return {
      pos: new THREE.Vector3(-0.275, 1.136, 0.235),
      target: new THREE.Vector3(-0.254, 1.112, 0.145),
    };
  }

  private applyPresetImmediate(preset: CameraPreset) {
    const { pos, target } = this.getPresetPose(preset);
    this.camera.position.copy(pos);
    this.controls.target.copy(target);
    this.lastAppliedCamDeltaX = 0;
    this.lastAppliedCamDeltaY = 0;
    this.lastAppliedCamDeltaZ = 0;
    this.controls.update();
  }

  public retryLoad() {
    if (this.disposed) return;
    this.loadModel();
  }

  private loadModel() {
    this.callbacks.onLoadProgress(4, 'Загрузка 3D-модели W212…');
    this.gltfLoader.load(
      W212_MODEL_URL,
      (gltf) => {
        if (this.disposed) return;
        this.callbacks.onLoadProgress(94, 'Настройка салона и света…');
        this.attachCarModel(gltf.scene);
        this.callbacks.onLoadProgress(100, 'Готово');
        this.callbacks.onLoadReady();
        this.requestRender();
      },
      (progress) => {
        if (this.disposed) return;
        const total = progress.total > 0 ? progress.total : 19672484;
        const pct = Math.min(92, Math.max(5, Math.round((progress.loaded / total) * 90)));
        this.callbacks.onLoadProgress(pct, 'Загрузка 3D-модели W212…');
      },
      (err) => {
        if (this.disposed) return;
        console.error('W212 GLB load error:', err);
        this.callbacks.onLoadError(
          'Не удалось загрузить 3D-модель Mercedes-Benz W212. Проверьте подключение и попробуйте снова.',
        );
      },
    );
  }

  private attachCarModel(model: THREE.Object3D) {
    // Detach persistent interior/lighting rig back to world origin before swapping carRoot
    if (this.cabinAttachedRig.parent !== this.scene) {
      this.scene.add(this.cabinAttachedRig);
    }
    this.cabinAttachedRig.position.set(0, 0, 0);
    this.cabinAttachedRig.rotation.set(0, 0, 0);
    this.cabinAttachedRig.scale.set(1, 1, 1);
    this.cabinAttachedRig.updateMatrixWorld(true);
    this.rigAttachedToBody = false;

    if (this.carRoot) {
      this.scene.remove(this.carRoot);
    }
    this.hitTargets = [...this.deck.hitTargets];
    this.carRoot = model;
    this.carRoot.name = 'Mercedes_W212';
    this.scene.add(model);
    model.updateMatrixWorld(true);

    const seenMats = new Set<THREE.Material>();
    model.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.castShadow = false;
      child.receiveShadow = false;

      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat) => {
        if (!mat || seenMats.has(mat)) return;
        seenMats.add(mat);

        const name = mat.name || '';
        const std = mat as THREE.MeshPhysicalMaterial;

        if (name === 'mat_glass') {
          std.transmission = 0;
          std.transparent = true;
          std.opacity = 0.1;
          std.roughness = 0.06;
          std.metalness = 0.1;
          std.color.setHex(0xc8ccd2);
          std.depthWrite = false;
          std.envMapIntensity = 0.65;
          std.side = THREE.DoubleSide;
          std.needsUpdate = true;
        } else if (name === 'mat_lights_glass' || name === 'mat_lights_glass2') {
          std.transmission = 0;
          std.transparent = true;
          std.opacity = 0.3;
          std.depthWrite = false;
          std.needsUpdate = true;
        } else if (name === 'mat_inside_gauges') {
          // Starts authentically dark until the user starts the ignition
          std.transparent = false;
          std.opacity = 1;
          std.depthWrite = true;
          if (std.map) std.emissiveMap = std.map;
          std.color.copy(this.state.engineRunning ? _gaugeOnColor : _gaugeOffColor);
          std.emissive = new THREE.Color(0xf4f6fb);
          std.emissiveIntensity = this.state.engineRunning ? 1.28 : 0;
          std.roughness = 0.3;
          this.gaugeMaterial = std;
          std.needsUpdate = true;
        } else if (name === 'mat_body') {
          std.transparent = false;
          std.opacity = 1;
          std.depthWrite = true;
          std.color.setHex(0x131418);
          std.metalness = 0.72;
          std.roughness = 0.18;
          std.clearcoat = 0.85;
          std.clearcoatRoughness = 0.09;
          std.envMapIntensity = 1.05;
          std.needsUpdate = true;
        } else if (name === 'mat_chrome') {
          std.transparent = false;
          std.opacity = 1;
          std.depthWrite = true;
          std.metalness = 0.94;
          std.roughness = 0.15;
          std.envMapIntensity = 1.25;
          std.needsUpdate = true;
        } else if (
          name === 'mat_leather' ||
          name === 'mat_salon' ||
          name === 'mat_inside_panel' ||
          name === 'mat_plastic' ||
          name === 'mat_bottom'
        ) {
          std.transparent = false;
          std.opacity = 1;
          std.depthWrite = true;
          std.envMapIntensity = name === 'mat_inside_panel' ? 0.92 : 0.7;
          std.needsUpdate = true;
        }
      });
    });

    // Split left wing-mirror glass (world X < -0.87) from actual driver door window pane
    const doorGlass = model.getObjectByName('mesh_DoorFL_mat_glass_0');
    if (doorGlass instanceof THREE.Mesh && doorGlass.parent) {
      const split = splitDoorWindowFromMirror(doorGlass, -0.87);
      const winMat = (doorGlass.material as THREE.MeshPhysicalMaterial).clone();
      winMat.opacity = 0.21;
      winMat.color.setHex(0xc0c5cc);
      winMat.clippingPlanes = [this.windowClipPlane];

      if (split) {
        doorGlass.geometry.dispose();
        doorGlass.geometry = split.mirrorGeo;

        const windowPane = new THREE.Mesh(split.windowGeo, winMat);
        windowPane.name = 'DriverDoorWindowPane';
        windowPane.position.copy(doorGlass.position);
        windowPane.quaternion.copy(doorGlass.quaternion);
        windowPane.scale.copy(doorGlass.scale);
        windowPane.castShadow = false;
        windowPane.receiveShadow = false;
        doorGlass.parent.add(windowPane);
        this.driverWindowNode = captureLocalAxes(windowPane);
      } else {
        doorGlass.material = winMat;
        this.driverWindowNode = captureLocalAxes(doorGlass);
      }

      const parentQuat = new THREE.Quaternion();
      doorGlass.parent.getWorldQuaternion(parentQuat);
      this.windowSlideLocal.set(-0.145, -0.35, 0).applyQuaternion(parentQuat.invert());
    }

    const bodyObj = model.getObjectByName('Body');
    if (bodyObj) {
      this.bodyNode = captureLocalAxes(bodyObj);
      // Reparent the COMAND splash screen, unified K-13 + ALPAN mount, and bumper lights directly
      // under Body so suspension drop/lift and pitch move them strictly as one rigid dashboard assembly.
      bodyObj.updateWorldMatrix(true, true);
      bodyObj.attach(this.cabinAttachedRig);
      this.cabinAttachedRig.updateMatrixWorld(true);
      this.rigAttachedToBody = true;
    }

    this.wheelNodes = [];
    for (const wn of ['WheelFL', 'WheelFR', 'WheelRL', 'WheelRR']) {
      const wObj = model.getObjectByName(wn);
      if (wObj && wObj.parent === bodyObj) {
        this.wheelNodes.push(captureLocalAxes(wObj));
      }
    }

    const steerObj = model.getObjectByName('SteeringWheel');
    if (steerObj) this.steeringNode = captureLocalAxes(steerObj);

    const rpmObj = model.getObjectByName('Gauge_RPM');
    if (rpmObj) this.rpmNode = captureLocalAxes(rpmObj);

    const pedalObj = model.getObjectByName('Pedal001');
    if (pedalObj) {
      this.gasPedalNode = captureLocalAxes(pedalObj);
      pedalObj.traverse((c) => {
        if (c instanceof THREE.Mesh) {
          c.userData.deckAction = { type: 'gas', label: 'Педаль · Газ (удерж.)' } satisfies DeckAction;
          this.hitTargets.push(c);
        }
      });
    }
  }

  private emitState() {
    this.callbacks.onStateChange({
      ...this.state,
      pressedSgu: { ...this.state.pressedSgu },
      latchedSgu: { ...this.state.latchedSgu },
    });
  }

  private syncSuspensionTargets() {
    this.frontSpring.target = -0.098 + this.state.frontLevel * 0.186;
    this.rearSpring.target = -0.098 + this.state.rearLevel * 0.186;
  }

  public toggleIgnition() {
    const next = !this.state.engineRunning;
    this.state.engineRunning = next;
    if (next) {
      this.ignitionStartAge = 0;
    } else if (this.state.gasActive) {
      this.state.gasActive = false;
      this.squatSpring.target = 0;
      getBridge().onGas(false);
    }
    this.audio.setEngineRunning(next);
    getBridge().onIgnitionChange?.(next);
    this.emitState();
    this.requestRender();
  }

  public setWeather(weather: WeatherMode) {
    if (this.state.weather === weather) return;
    this.audio.unlock();
    this.state.weather = weather;
    const isRain = weather === 'rain';
    this.city.setWeather(isRain);
    this.rain.lines.visible = isRain;
    this.audio.setWeather(weather);
    getBridge().onWeatherChange?.(weather);
    this.emitState();
    this.requestRender();
  }

  public stopAll() {
    const bridge = getBridge();
    for (const name of [...SGU_TOP_ROW, ...SGU_BOTTOM_ROW]) {
      if (this.state.pressedSgu[name]) {
        this.state.pressedSgu[name] = false;
        bridge.onButtonRelease(name);
      }
    }
    if (this.state.latchedSgu.PULSAR) {
      this.state.latchedSgu.PULSAR = false;
      bridge.onButtonRelease('PULSAR');
    }
    if (this.state.latchedSgu.SIREN) {
      this.state.latchedSgu.SIREN = false;
      bridge.onButtonRelease('SIREN');
    }
    if (this.state.strobeMode !== 'off') {
      this.state.strobeMode = 'off';
      bridge.onStrobeChange('off');
    }
    if (this.state.highBeam) {
      this.state.highBeam = false;
      bridge.onHighBeamChange?.(false);
    }
    this.emitState();
    this.requestRender();
  }

  public async loadMusicFile(file: File) {
    const cleanName = file.name.replace(/\.[^/.]+$/, '');
    this.state.musicTrackName = cleanName || file.name;
    this.state.musicPlaying = await this.audio.loadMusicFile(file);
    this.emitState();
    this.requestRender();
  }

  public async toggleMusicPlay() {
    if (!this.state.musicTrackName) return;
    this.state.musicPlaying = await this.audio.toggleMusicPlay();
    this.emitState();
    this.requestRender();
  }

  public setMusicVolume(volume: number) {
    const clamped = Math.max(0, Math.min(1, volume));
    this.state.musicVolume = clamped;
    this.audio.setMusicVolume(clamped);
    this.emitState();
    if (this.state.musicPlaying) this.requestRender();
  }

  public clearMusic() {
    this.audio.clearMusic();
    this.state.musicTrackName = null;
    this.state.musicPlaying = false;
    this.emitState();
    this.requestRender();
  }

  public pressSgu(name: SguButtonName) {
    this.audio.unlock();
    const isLatch = name === 'PULSAR' || name === 'SIREN';
    const bridge = getBridge();

    if (isLatch) {
      const next = !this.state.latchedSgu[name];
      this.state.latchedSgu[name] = next;
      this.state.pressedSgu[name] = true;
      this.deck.triggerPulse(`sgu:${name}`);
      if (next) bridge.onButtonPress(name);
      else bridge.onButtonRelease(name);
    } else if (name === 'MODE') {
      this.state.sguModeIndex = (this.state.sguModeIndex % 3) + 1;
      this.state.pressedSgu.MODE = true;
      this.deck.triggerPulse('sgu:MODE');
      bridge.onButtonPress('MODE');
    } else {
      if (this.state.pressedSgu[name]) return;
      this.state.pressedSgu[name] = true;
      bridge.onButtonPress(name);
    }

    this.emitState();
    this.requestRender();
  }

  public releaseSgu(name: SguButtonName) {
    if (!this.state.pressedSgu[name]) return;
    this.state.pressedSgu[name] = false;
    if (name !== 'PULSAR' && name !== 'SIREN') {
      getBridge().onButtonRelease(name);
    }
    this.emitState();
    this.requestRender();
  }

  public triggerPnevm(dir: PnevmDirection) {
    const step = 0.24;
    if (dir === 'up') {
      this.state.frontLevel = 1;
      this.state.rearLevel = 1;
    } else if (dir === 'down') {
      this.state.frontLevel = 0;
      this.state.rearLevel = 0;
    } else if (dir === 'fit') {
      this.state.frontLevel = 0.52;
      this.state.rearLevel = 0.52;
    } else if (dir === 'front_up') {
      this.state.frontLevel = Math.min(1, this.state.frontLevel + step);
    } else if (dir === 'front_down') {
      this.state.frontLevel = Math.max(0, this.state.frontLevel - step);
    } else if (dir === 'rear_up') {
      this.state.rearLevel = Math.min(1, this.state.rearLevel + step);
    } else if (dir === 'rear_down') {
      this.state.rearLevel = Math.max(0, this.state.rearLevel - step);
    }

    this.syncSuspensionTargets();
    this.deck.triggerPulse(`pnevm:${dir}`);
    getBridge().onPnevm(dir);
    this.emitState();
    this.requestRender();
  }

  public setStrobeMode(mode: StrobeMode) {
    if (this.state.strobeMode === mode) {
      this.requestRender();
      return;
    }
    this.state.strobeMode = mode;
    getBridge().onStrobeChange(mode);
    this.emitState();
    this.requestRender();
  }

  public cycleStrobeMode() {
    const order: StrobeMode[] = ['off', 'patrol', 'fast'];
    const next = order[(order.indexOf(this.state.strobeMode) + 1) % order.length];
    this.setStrobeMode(next);
  }

  public toggleHighBeam() {
    this.state.highBeam = !this.state.highBeam;
    getBridge().onHighBeamChange?.(this.state.highBeam);
    this.emitState();
    this.requestRender();
  }

  public setGas(active: boolean) {
    const allowed = active && this.state.engineRunning;
    if (this.state.gasActive === allowed) return;
    if (allowed) this.audio.unlock();
    this.state.gasActive = allowed;
    this.squatSpring.target = allowed ? 1 : 0;
    this.audio.setGasActive(allowed);
    getBridge().onGas(allowed);
    this.emitState();
    this.requestRender();
  }

  public toggleWindow() {
    this.audio.unlock();
    this.state.windowOpen = !this.state.windowOpen;
    this.audio.setWindowOpen(this.state.windowOpen);
    getBridge().onWindowChange(this.state.windowOpen);
    this.emitState();
    this.requestRender();
  }

  public toggleSoundMuted() {
    this.state.soundMuted = !this.state.soundMuted;
    this.audio.setMuted(this.state.soundMuted);
    this.emitState();
    if (this.state.musicPlaying && !this.state.soundMuted) this.requestRender();
  }

  public setCameraPreset(preset: CameraPreset) {
    this.state.cameraPreset = preset;
    const pose = this.getPresetPose(preset);
    this.camGoalPos = pose.pos.add(
      new THREE.Vector3(
        this.lastAppliedCamDeltaX,
        this.lastAppliedCamDeltaY,
        this.lastAppliedCamDeltaZ,
      ),
    );
    this.camGoalTarget = pose.target.add(
      new THREE.Vector3(
        this.lastAppliedCamDeltaX,
        this.lastAppliedCamDeltaY,
        this.lastAppliedCamDeltaZ,
      ),
    );
    this.emitState();
    this.requestRender();
  }

  private pickAction(clientX: number, clientY: number): DeckAction | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    _pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(_pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitTargets, false);
    if (hits.length === 0) return null;
    return (hits[0].object.userData.deckAction as DeckAction | undefined) ?? null;
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const action = this.pickAction(e.clientX, e.clientY);
    if (!action) return;

    e.stopPropagation();
    this.controls.enabled = false;
    this.activePointerButton = { pointerId: e.pointerId, action };
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture error
    }

    if (action.type === 'sgu') this.pressSgu(action.name);
    else if (action.type === 'pnevm') this.triggerPnevm(action.dir);
    else if (action.type === 'gas') this.setGas(true);
  };

  private onPointerUpOrCancel = (e: PointerEvent) => {
    if (!this.activePointerButton || this.activePointerButton.pointerId !== e.pointerId) return;
    const { action } = this.activePointerButton;
    this.activePointerButton = null;
    this.controls.enabled = true;
    try {
      this.renderer.domElement.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore already released capture
    }

    if (action.type === 'sgu') this.releaseSgu(action.name);
    else if (action.type === 'gas') this.setGas(false);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || this.activePointerButton) return;
    const now = performance.now();
    if (now - this.lastHoverCheck < 65) return;
    this.lastHoverCheck = now;

    const action = this.pickAction(e.clientX, e.clientY);
    const label = action ? action.label : null;
    this.renderer.domElement.style.cursor = label ? 'pointer' : 'grab';
    if (label !== this.state.hoveredLabel) {
      this.state.hoveredLabel = label;
      this.emitState();
    }
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.callbacks.onLoadError('Контекст WebGL временно потерян. Восстанавливаем сцену…');
  };

  private onContextRestored = () => {
    this.contextLost = false;
    this.callbacks.onLoadReady();
    this.requestRender();
  };

  private bindDomEvents() {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    window.addEventListener('pointerup', this.onPointerUpOrCancel);
    window.addEventListener('pointercancel', this.onPointerUpOrCancel);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('webglcontextlost', this.onContextLost);
    dom.addEventListener('webglcontextrestored', this.onContextRestored);
    dom.style.cursor = 'grab';
  }

  private handleResize() {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.fov = this.computeFov(aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.requestRender();
  }

  private stepSpring(s: SpringAxis, stiffness: number, damping: number, dt: number): boolean {
    const force = (s.target - s.pos) * stiffness;
    s.vel += force * dt;
    s.vel *= Math.exp(-damping * dt);
    s.pos += s.vel * dt;
    if (Math.abs(s.target - s.pos) < 0.00025 && Math.abs(s.vel) < 0.0008) {
      s.pos = s.target;
      s.vel = 0;
      return false;
    }
    return true;
  }

  private updateSimulation(dt: number): boolean {
    let keepAnimating = false;
    this.elapsed += dt;

    // 1. Exterior visual rain particles (single LineSegments draw call)
    if (this.state.weather === 'rain') {
      this.rain.step(dt);
      keepAnimating = true;
    }

    // 2. Ignition transition (cluster illumination, headlights & Alpan Hazard 7007 display boot)
    if (this.state.engineRunning && this.ignitionStartAge < 2.2) {
      this.ignitionStartAge += dt;
      keepAnimating = true;
    }
    const targetIgn = this.state.engineRunning ? 1 : 0;
    const nextIgn = THREE.MathUtils.damp(this.ignitionBlend, targetIgn, this.state.engineRunning ? 4.2 : 6.5, dt);
    if (Math.abs(nextIgn - this.ignitionBlend) > 0.001) {
      keepAnimating = true;
      this.ignitionBlend = nextIgn;
    } else {
      this.ignitionBlend = targetIgn;
    }

    const screenOpacity = this.state.engineRunning
      ? THREE.MathUtils.clamp((this.ignitionStartAge - 0.16) / 0.55, 0, 1)
      : this.ignitionBlend;
    this.screenSplashMat.opacity = screenOpacity;
    this.screenSplashMesh.visible = screenOpacity > 0.004;

    this.cabinDome.intensity = THREE.MathUtils.lerp(0.66, 0.82, this.ignitionBlend);

    // 3. Air suspension spring physics
    const fBusy = this.stepSpring(this.frontSpring, 26, 4.1, dt);
    const rBusy = this.stepSpring(this.rearSpring, 24, 4.0, dt);
    const sBusy = this.stepSpring(this.squatSpring, 46, 6.2, dt);
    if (fBusy || rBusy || sBusy) keepAnimating = true;

    const liveFrontLevel = THREE.MathUtils.clamp((this.frontSpring.pos + 0.098) / 0.186, 0, 1);
    const liveRearLevel = THREE.MathUtils.clamp((this.rearSpring.pos + 0.098) / 0.186, 0, 1);
    this.state.frontBar = levelToBar(liveFrontLevel);
    this.state.rearBar = levelToBar(liveRearLevel);
    const barKey = `${this.state.frontBar.toFixed(1)}|${this.state.rearBar.toFixed(1)}`;
    if (barKey !== this.lastReportedBarKey) {
      this.lastReportedBarKey = barKey;
      this.emitState();
    }

    // 4. Engine crank shiver, throttle rev, and music bass-reactive cabin pressure shake
    const targetGas = this.state.gasActive && this.state.engineRunning ? 1 : 0;
    const nextGas = THREE.MathUtils.damp(this.gasBlend, targetGas, targetGas ? 10 : 4.8, dt);
    if (Math.abs(nextGas - this.gasBlend) > 0.001 || targetGas > 0) keepAnimating = true;
    this.gasBlend = nextGas;

    const cranking =
      this.state.engineRunning && this.ignitionStartAge >= 0.04 && this.ignitionStartAge < 0.62;
    const startupBlip =
      this.state.engineRunning && this.ignitionStartAge >= 0.48 && this.ignitionStartAge < 1.15;

    let revTarget = 0;
    if (this.state.engineRunning) {
      if (targetGas > 0) revTarget = 0.86 + Math.sin(this.elapsed * 34) * 0.045;
      else if (startupBlip) revTarget = 0.46;
      else if (cranking) revTarget = 0.09;
      else revTarget = 0.15;
    }
    const rpmSpeed = targetGas > 0 ? 9.0 : startupBlip ? 6.5 : 3.5;
    const nextRpm = THREE.MathUtils.damp(this.rpmNormalized, revTarget, rpmSpeed, dt);
    if (Math.abs(nextRpm - this.rpmNormalized) > 0.001) {
      keepAnimating = true;
      this.audio.syncRpm(nextRpm);
    }
    this.rpmNormalized = nextRpm;

    const crankAmp = cranking ? Math.sin((this.ignitionStartAge / 0.62) * Math.PI) * 0.65 : 0;
    const engineVib = this.gasBlend * this.gasBlend + crankAmp;

    const bass = this.audio.getBassEnergy();
    if (this.state.musicPlaying || bass > 0.006) keepAnimating = true;
    const cabinPressure = this.state.windowOpen ? 0.6 : 1.0;
    const bassAmp = bass * cabinPressure;

    const vibX =
      engineVib * (Math.sin(this.elapsed * 58) * 0.0017 + Math.sin(this.elapsed * 93) * 0.0008) +
      bassAmp * Math.sin(this.elapsed * 47) * 0.0038;
    const vibY =
      engineVib * (Math.cos(this.elapsed * 67) * 0.0015 + Math.sin(this.elapsed * 111) * 0.0007) +
      bassAmp * Math.cos(this.elapsed * 53) * 0.0046;
    const vibZ =
      engineVib * Math.sin(this.elapsed * 49) * 0.0008 +
      bassAmp * Math.sin(this.elapsed * 41) * 0.0024;

    const squatNoseUp = this.squatSpring.pos * 0.022;
    const avgHeight = (this.frontSpring.pos + this.rearSpring.pos) * 0.5 + this.squatSpring.pos * 0.004;
    const pitchRad = Math.atan2(this.frontSpring.pos - this.rearSpring.pos, 2.865) + squatNoseUp;

    if (this.bodyNode) {
      const b = this.bodyNode;
      b.obj.position
        .copy(b.basePos)
        .addScaledVector(b.localUp, avgHeight + vibY * 0.55)
        .addScaledVector(b.localRight, vibX * 0.55)
        .addScaledVector(b.localForward, vibZ * 0.55);

      _q1.setFromAxisAngle(b.localRight, pitchRad);
      b.obj.quaternion.copy(b.baseQuat).premultiply(_q1);

      for (const w of this.wheelNodes) {
        const bodyYAtWheel = avgHeight + vibY * 0.55 - w.worldZ * Math.sin(pitchRad);
        w.obj.position.copy(w.basePos).addScaledVector(w.localUp, -bodyYAtWheel);
      }
    }

    if (!this.rigAttachedToBody) {
      this.cabinAttachedRig.position.set(vibX * 0.72, avgHeight + vibY * 0.72, vibZ * 0.72);
      this.cabinAttachedRig.rotation.x = pitchRad;
    }

    const desiredCamY = avgHeight + vibY * 1.15 - 0.2 * Math.sin(pitchRad);
    const desiredCamX = vibX * 1.18;
    const desiredCamZ = vibZ * 1.1;
    const dX = desiredCamX - this.lastAppliedCamDeltaX;
    const dY = desiredCamY - this.lastAppliedCamDeltaY;
    const dZ = desiredCamZ - this.lastAppliedCamDeltaZ;
    if (Math.abs(dX) > 1e-6 || Math.abs(dY) > 1e-6 || Math.abs(dZ) > 1e-6) {
      this.camera.position.x += dX;
      this.camera.position.y += dY;
      this.camera.position.z += dZ;
      this.controls.target.x += dX;
      this.controls.target.y += dY;
      this.controls.target.z += dZ;
      if (this.camGoalPos && this.camGoalTarget) {
        this.camGoalPos.x += dX;
        this.camGoalPos.y += dY;
        this.camGoalPos.z += dZ;
        this.camGoalTarget.x += dX;
        this.camGoalTarget.y += dY;
        this.camGoalTarget.z += dZ;
      }
      this.lastAppliedCamDeltaX = desiredCamX;
      this.lastAppliedCamDeltaY = desiredCamY;
      this.lastAppliedCamDeltaZ = desiredCamZ;
    }

    // 5. Steering wheel buzz, live tach needle, gas pedal travel & ignition cluster illumination
    if (this.steeringNode) {
      const wheelBuzz = (engineVib * 0.015 + bassAmp * 0.014) * Math.sin(this.elapsed * 82);
      _q1.setFromAxisAngle(this.steeringNode.localForward, wheelBuzz);
      this.steeringNode.obj.quaternion.copy(this.steeringNode.baseQuat).premultiply(_q1);
    }
    if (this.rpmNode) {
      _q2.setFromAxisAngle(this.rpmNode.localForward, this.rpmNormalized * 2.55);
      this.rpmNode.obj.quaternion.copy(this.rpmNode.baseQuat).premultiply(_q2);
    }
    if (this.gasPedalNode) {
      _q2.setFromAxisAngle(this.gasPedalNode.localRight, -this.gasBlend * 0.24);
      this.gasPedalNode.obj.quaternion.copy(this.gasPedalNode.baseQuat).premultiply(_q2);
    }
    if (this.gaugeMaterial) {
      this.gaugeMaterial.color.lerpColors(_gaugeOffColor, _gaugeOnColor, this.ignitionBlend);
      this.gaugeMaterial.emissiveIntensity = this.ignitionBlend * (1.28 + this.gasBlend * 0.24);
    }

    // 6. Driver door window smooth travel along sloped glass run channel with beltline clip plane
    const targetWin = this.state.windowOpen ? 1 : 0;
    const nextWin = THREE.MathUtils.damp(this.windowProgress, targetWin, 4.6, dt);
    if (Math.abs(nextWin - this.windowProgress) > 0.0008) keepAnimating = true;
    this.windowProgress = nextWin;
    this.windowClipPlane.constant = -(0.992 + avgHeight);
    if (this.driverWindowNode) {
      this.driverWindowNode.obj.position
        .copy(this.driverWindowNode.basePos)
        .addScaledVector(this.windowSlideLocal, this.windowProgress);
      this.driverWindowNode.obj.visible = this.windowProgress < 0.97;
    }

    // 7. Separated white headlights & strictly gated red/blue strobe SpotLights
    const targetHigh = this.state.highBeam && this.state.engineRunning ? 1 : 0;
    const nextHigh = THREE.MathUtils.damp(this.highBeamBlend, targetHigh, 15, dt);
    if (Math.abs(nextHigh - this.highBeamBlend) > 0.002) keepAnimating = true;
    this.highBeamBlend = nextHigh;

    const beamY = THREE.MathUtils.lerp(-0.35, 1.9, this.highBeamBlend);
    const beamZ = THREE.MathUtils.lerp(-36, -78, this.highBeamBlend);
    const headIntensity = this.ignitionBlend * THREE.MathUtils.lerp(135, 360, this.highBeamBlend);
    const headOn = headIntensity > 0.5;
    this.headlightL.visible = headOn;
    this.headlightR.visible = headOn;
    this.headlightL.intensity = headOn ? headIntensity : 0;
    this.headlightR.intensity = headOn ? headIntensity : 0;
    if (headOn) {
      this.headlightL.target.position.set(-1.1, beamY, beamZ);
      this.headlightR.target.position.set(1.1, beamY, beamZ);
    }

    const strobesEnabled = this.state.strobeMode !== 'off';
    const { red, blue } = strobesEnabled
      ? evaluateStrobe(this.state.strobeMode, this.elapsed)
      : { red: 0, blue: 0 };
    if (strobesEnabled) keepAnimating = true;

    const redOn = strobesEnabled && red > 0.05;
    const blueOn = strobesEnabled && blue > 0.05;
    this.strobeSpotRed.visible = redOn;
    this.strobeSpotRed.intensity = redOn ? 580 : 0;
    this.strobeSpotBlue.visible = blueOn;
    this.strobeSpotBlue.intensity = blueOn ? 580 : 0;

    const glowLMat = this.bumperGlowL.material as THREE.SpriteMaterial;
    const glowRMat = this.bumperGlowR.material as THREE.SpriteMaterial;
    if (redOn) {
      glowLMat.color.copy(_redStrobeColor);
      glowLMat.opacity = 0.72;
      this.bumperGlowL.visible = true;
    } else if (headOn && this.highBeamBlend > 0.02) {
      glowLMat.color.setHex(0xfff7eb);
      glowLMat.opacity = this.highBeamBlend * 0.36;
      this.bumperGlowL.visible = true;
    } else {
      glowLMat.opacity = 0;
      this.bumperGlowL.visible = false;
    }

    if (blueOn) {
      glowRMat.color.copy(_blueStrobeColor);
      glowRMat.opacity = 0.74;
      this.bumperGlowR.visible = true;
    } else if (headOn && this.highBeamBlend > 0.02) {
      glowRMat.color.setHex(0xfff7eb);
      glowRMat.opacity = this.highBeamBlend * 0.36;
      this.bumperGlowR.visible = true;
    } else {
      glowRMat.opacity = 0;
      this.bumperGlowR.visible = false;
    }

    if (redOn && red >= blue) {
      this.windshieldBounce.color.copy(_redStrobeColor);
      this.windshieldBounce.intensity = 0.24;
      this.windshieldBounce.position.x = -0.32;
      this.windshieldBounce.visible = true;
    } else if (blueOn) {
      this.windshieldBounce.color.copy(_blueStrobeColor);
      this.windshieldBounce.intensity = 0.24;
      this.windshieldBounce.position.x = 0.32;
      this.windshieldBounce.visible = true;
    } else {
      this.windshieldBounce.intensity = 0;
      this.windshieldBounce.visible = false;
    }

    // 8. Damped camera preset transitions
    if (this.camGoalPos && this.camGoalTarget) {
      const k = 7.8;
      _v1.set(
        THREE.MathUtils.damp(this.camera.position.x, this.camGoalPos.x, k, dt),
        THREE.MathUtils.damp(this.camera.position.y, this.camGoalPos.y, k, dt),
        THREE.MathUtils.damp(this.camera.position.z, this.camGoalPos.z, k, dt),
      );
      _v2.set(
        THREE.MathUtils.damp(this.controls.target.x, this.camGoalTarget.x, k, dt),
        THREE.MathUtils.damp(this.controls.target.y, this.camGoalTarget.y, k, dt),
        THREE.MathUtils.damp(this.controls.target.z, this.camGoalTarget.z, k, dt),
      );
      this.camera.position.copy(_v1);
      this.controls.target.copy(_v2);
      if (
        this.camera.position.distanceToSquared(this.camGoalPos) < 1e-6 &&
        this.controls.target.distanceToSquared(this.camGoalTarget) < 1e-6
      ) {
        this.camera.position.copy(this.camGoalPos);
        this.controls.target.copy(this.camGoalTarget);
        this.camGoalPos = null;
        this.camGoalTarget = null;
      } else {
        keepAnimating = true;
      }
    }

    // 9. Unified K-13 & ALPAN PREMIUM. button feedback & live bar OLED readout
    if (this.deck.update(this.state, dt)) keepAnimating = true;

    const dampingMoved = this.controls.update();
    if (dampingMoved && !this.isSoftwareGl) keepAnimating = true;

    return keepAnimating;
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync =
      typeof gl.fenceSync === 'function'
        ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        : null;
    if (!sync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        gl.deleteSync(sync);
        return;
      }
      const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  public requestRender() {
    if (this.disposed || this.contextLost) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = requestAnimationFrame((now) => {
      if (this.disposed || this.contextLost) {
        this.renderBusy = false;
        return;
      }
      this.renderDirty = false;
      const dt =
        this.lastTimestamp > 0 ? Math.min(0.08, (now - this.lastTimestamp) / 1000) : 0.016;
      this.lastTimestamp = now;

      const keepAnimating = this.updateSimulation(dt);
      this.renderer.render(this.scene, this.camera);

      const finish = () => {
        this.renderBusy = false;
        if (this.disposed || this.contextLost) return;
        if (keepAnimating || this.renderDirty) {
          this.requestRender();
        } else {
          this.lastTimestamp = 0;
        }
      };

      if (this.isSoftwareGl) this.afterDraw(finish);
      else finish();
    });
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.audio.dispose();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown, { capture: true });
    window.removeEventListener('pointerup', this.onPointerUpOrCancel);
    window.removeEventListener('pointercancel', this.onPointerUpOrCancel);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('webglcontextlost', this.onContextLost);
    dom.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.controls.dispose();
    this.city.dispose();
    this.rain.dispose();
    this.deck.dispose();
    this.screenTexture.dispose();
    this.screenBackingMesh.geometry.dispose();
    (this.screenBackingMesh.material as THREE.Material).dispose();
    this.screenSplashMesh.geometry.dispose();
    this.screenSplashMat.dispose();
    this.envRT.dispose();
    this.dracoLoader.dispose();

    if (this.carRoot) {
      // Remove persistent cabinAttachedRig before disposing GLB meshes so cleanup handles each once
      if (this.cabinAttachedRig.parent !== this.scene) {
        this.scene.add(this.cabinAttachedRig);
      }
      const geos = new Set<THREE.BufferGeometry>();
      const mats = new Set<THREE.Material>();
      this.carRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          geos.add(obj.geometry);
          if (Array.isArray(obj.material)) obj.material.forEach((m) => mats.add(m));
          else mats.add(obj.material);
        }
      });
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => {
        const std = m as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        std.metalnessMap?.dispose();
        m.dispose();
      });
    }

    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
