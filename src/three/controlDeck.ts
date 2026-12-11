import * as THREE from 'three';
import {
  CockpitState,
  PnevmDirection,
  SGU_BOTTOM_ROW,
  SGU_TOP_ROW,
  SguButtonName,
} from '../types/sgu';
import {
  createAlpanFaceplateTexture,
  createBrushedMetalBump,
  createCrinkleMaps,
  createK13FaceplateTexture,
  createKeyLabelTexture,
  createPressureScreenTexture,
  PressureScreenHandle,
} from './textures';

export type DeckAction =
  | { type: 'sgu'; name: SguButtonName; label: string; momentary: boolean }
  | { type: 'pnevm'; dir: PnevmDirection; label: string }
  | { type: 'gas'; label: string };

interface AnimatedKey {
  mesh: THREE.Object3D;
  restZ: number;
  travel: number;
  currentDepth: number;
  ledMat?: THREE.MeshStandardMaterial;
  ledBaseColor?: THREE.Color;
  ledActiveColor?: THREE.Color;
  flashTimer: number;
}

export interface ControlDeckHandle {
  /** Single unified rigid bracket holding the hero K-13 SGU and ALPAN PREMIUM. air remote side by side. */
  root: THREE.Group;
  hitTargets: THREE.Object3D[];
  triggerPulse: (keyId: string) => void;
  update: (state: CockpitState, dt: number) => boolean;
  dispose: () => void;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(radius, hw, hh);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function createBeveledSlab(
  width: number,
  height: number,
  depth: number,
  radius: number,
  bevel = 0.0012,
): THREE.ExtrudeGeometry {
  const shape = createRoundedRectShape(width - bevel * 2, height - bevel * 2, radius);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.0008, depth - bevel * 2),
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geo.translate(0, 0, bevel);
  return geo;
}

function registerHit(mesh: THREE.Object3D, action: DeckAction, hitTargets: THREE.Object3D[]) {
  mesh.userData.deckAction = action;
  hitTargets.push(mesh);
}

/**
 * Builds a single tightly fitted brushed-obsidian aluminum dashboard mount combining:
 *  - Left (dominant hero): K-13 6-button tactile SGU remote (11.8 x 7.2 cm)
 *  - Right (matching height): ALPAN PREMIUM. air suspension remote (4.7 x 7.2 cm) with live bar OLED
 * Anchored behind both sides by unequal-depth solid vent-clamping brackets so neither edge floats
 * when angled toward the driver over the W212 central AC air vent grille.
 */
export function buildControlDeck(
  anisotropy: number,
  onTextureReady?: () => void,
): ControlDeckHandle {
  const root = new THREE.Group();
  root.name = 'Unified_K13_Alpan_Mount';

  const hitTargets: THREE.Object3D[] = [];
  const textures = new Set<THREE.Texture>();
  const keys = new Map<string, AnimatedKey>();

  const crinkle = createCrinkleMaps(anisotropy);
  const brushedBump = createBrushedMetalBump(anisotropy);
  textures.add(crinkle.bumpMap);
  textures.add(crinkle.roughnessMap);
  textures.add(brushedBump);

  const plateMat = new THREE.MeshStandardMaterial({
    color: 0x0c0e14,
    roughness: 0.42,
    metalness: 0.62,
    bumpMap: brushedBump,
    bumpScale: 0.00035,
    envMapIntensity: 0.78,
  });
  const bracketRubberMat = new THREE.MeshStandardMaterial({
    color: 0x07080b,
    roughness: 0.94,
    metalness: 0.05,
  });
  const hardwareMat = new THREE.MeshStandardMaterial({
    color: 0x101319,
    roughness: 0.54,
    metalness: 0.55,
  });
  const boltMat = new THREE.MeshStandardMaterial({
    color: 0x8d96a6,
    metalness: 0.9,
    roughness: 0.22,
  });

  // =========================================================================
  // SHARED SLIM BEVELED BACKING PLATE + DUAL RIGID AC-VENT REAR BRACKETS
  // =========================================================================
  const plateW = 0.184;
  const plateH = 0.08;
  const plateD = 0.0056;
  const plateCenterX = -0.004;

  const backingPlate = new THREE.Mesh(
    createBeveledSlab(plateW, plateH, plateD, 0.0052, 0.0011),
    plateMat,
  );
  backingPlate.position.set(plateCenterX, 0, -plateD);
  root.add(backingPlate);

  // Subtle metallic perimeter gasket lip behind plate
  const rearFrame = new THREE.Mesh(
    new THREE.BoxGeometry(plateW - 0.012, plateH - 0.012, 0.006),
    bracketRubberMat,
  );
  rearFrame.position.set(plateCenterX, 0, -plateD - 0.0028);
  root.add(rearFrame);

  // Four flush corner stainless fasteners
  const cornerBoltGeo = new THREE.CylinderGeometry(0.0016, 0.0016, 0.0012, 6);
  cornerBoltGeo.rotateX(Math.PI / 2);
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      const bolt = new THREE.Mesh(cornerBoltGeo, boltMat);
      bolt.position.set(
        plateCenterX + sx * (plateW * 0.5 - 0.0048),
        sy * (plateH * 0.5 - 0.0048),
        0.0005,
      );
      root.add(bolt);
    }
  }

  // Dual depth-matched rear vent clamping pedestals reaching squarely into the W212 central vents
  const addRearMountArm = (localX: number, depth: number, clampW: number) => {
    const flange = new THREE.Mesh(new THREE.BoxGeometry(clampW, 0.036, 0.008), hardwareMat);
    flange.position.set(localX, 0, -plateD - 0.004);
    root.add(flange);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(clampW * 0.62, 0.024, depth), bracketRubberMat);
    arm.position.set(localX, 0, -plateD - depth * 0.5);
    root.add(arm);

    const jaw = new THREE.Mesh(new THREE.BoxGeometry(clampW * 1.12, 0.016, 0.014), hardwareMat);
    jaw.position.set(localX, 0, -plateD - depth);
    root.add(jaw);
  };
  // Right arm extends slightly deeper to compensate for yawing the plate toward the driver (-0.26 rad)
  addRearMountArm(-0.038, 0.056, 0.044);
  addRearMountArm(0.052, 0.082, 0.034);

  // Rigid horizontal rear tie-rib connecting both clamping pedestals so it reads as one solid cradle
  const tieRib = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.018, 0.014), hardwareMat);
  tieRib.position.set(0.007, 0, -plateD - 0.016);
  root.add(tieRib);

  // =========================================================================
  // LEFT HERO MODULE: K-13 SGU REMOTE (11.8 cm x 7.2 cm x 1.24 cm)
  // =========================================================================
  const k13W = 0.118;
  const k13H = 0.072;
  const k13D = 0.0124;
  const k13Group = new THREE.Group();
  k13Group.name = 'K13_SGU_Remote';
  k13Group.position.set(-0.029, 0, 0);
  root.add(k13Group);

  const k13BodyMat = new THREE.MeshStandardMaterial({
    color: 0x141519,
    roughness: 0.88,
    metalness: 0.18,
    bumpMap: crinkle.bumpMap,
    bumpScale: 0.00075,
    roughnessMap: crinkle.roughnessMap,
    envMapIntensity: 0.72,
  });
  const k13Body = new THREE.Mesh(createBeveledSlab(k13W, k13H, k13D, 0.0042, 0.0013), k13BodyMat);
  k13Group.add(k13Body);

  // Compact side cylindrical knurled studs on outer left side + inner accent pins
  const studGeo = new THREE.CylinderGeometry(0.0029, 0.0029, 0.0034, 8);
  studGeo.rotateZ(Math.PI / 2);
  for (const sy of [0.018, -0.018]) {
    const leftStud = new THREE.Mesh(studGeo, hardwareMat);
    leftStud.position.set(-(k13W * 0.5 + 0.0012), sy, k13D * 0.48);
    k13Group.add(leftStud);
  }

  const k13FaceTex = createK13FaceplateTexture(anisotropy, onTextureReady);
  textures.add(k13FaceTex);
  const k13FaceMat = new THREE.MeshStandardMaterial({
    map: k13FaceTex,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: k13FaceTex,
    emissiveIntensity: 0.36,
    roughness: 0.82,
    metalness: 0.14,
    bumpMap: crinkle.bumpMap,
    bumpScale: 0.0004,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const k13Face = new THREE.Mesh(new THREE.PlaneGeometry(k13W - 0.0024, k13H - 0.0024), k13FaceMat);
  k13Face.position.z = k13D + 0.0003;
  k13Group.add(k13Face);

  // 6 large tactile square beveled 3D push-buttons + SMD micro-LED indicators
  const colUs = [0.132, 0.328, 0.524];
  const bezelGeo = createBeveledSlab(0.0216, 0.0222, 0.0035, 0.0015, 0.0008);
  const capGeo = createBeveledSlab(0.0154, 0.0162, 0.005, 0.0012, 0.0007);
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 0.52, metalness: 0.22 });
  const ledGeo = new THREE.BoxGeometry(0.0066, 0.0015, 0.0012);

  const ledColors: Record<SguButtonName, number> = {
    SHORT: 0xf59e0b,
    HORN: 0xfbbf24,
    PULSAR: 0x3b82f6,
    SIREN: 0xef4444,
    MANUAL: 0xf59e0b,
    MODE: 0x34d399,
  };
  const sguMomentary: Record<SguButtonName, boolean> = {
    SHORT: true,
    HORN: true,
    PULSAR: false,
    SIREN: false,
    MANUAL: true,
    MODE: true,
  };
  const sguTip: Record<SguButtonName, string> = {
    SHORT: 'СГУ · SHORT (удерж.)',
    HORN: 'СГУ · HORN (удерж.)',
    PULSAR: 'СГУ · PULSAR',
    SIREN: 'СГУ · SIREN',
    MANUAL: 'СГУ · MANUAL (удерж.)',
    MODE: 'СГУ · MODE (режим)',
  };

  const buildK13Row = (names: readonly SguButtonName[], vCanvas: number, ledOffsetY: number) => {
    const localY = (0.5 - vCanvas) * k13H;
    names.forEach((name, idx) => {
      const localX = (colUs[idx] - 0.5) * k13W;
      const bezel = new THREE.Mesh(bezelGeo, bezelMat);
      bezel.position.set(localX, localY, k13D);
      k13Group.add(bezel);

      const capMat = new THREE.MeshStandardMaterial({ color: 0x1b1d24, roughness: 0.58, metalness: 0.16 });
      const cap = new THREE.Mesh(capGeo, capMat);
      const restZ = k13D + 0.0011;
      cap.position.set(localX, localY, restZ);
      k13Group.add(cap);

      const ledBaseColor = new THREE.Color(0x282c36);
      const ledActiveColor = new THREE.Color(ledColors[name]);
      const ledMat = new THREE.MeshStandardMaterial({
        color: ledBaseColor.clone(),
        emissive: ledActiveColor.clone(),
        emissiveIntensity: 0.18,
        roughness: 0.2,
      });
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(0, ledOffsetY, 0.0049);
      cap.add(led);

      const hitPad = new THREE.Mesh(
        new THREE.BoxGeometry(0.023, 0.0235, 0.01),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitPad.position.set(localX, localY, k13D + 0.0042);
      k13Group.add(hitPad);
      registerHit(
        hitPad,
        { type: 'sgu', name, label: sguTip[name], momentary: sguMomentary[name] },
        hitTargets,
      );

      keys.set(`sgu:${name}`, {
        mesh: cap,
        restZ,
        travel: 0.0029,
        currentDepth: 0,
        ledMat,
        ledBaseColor,
        ledActiveColor,
        flashTimer: 0,
      });
    });
  };

  buildK13Row(SGU_TOP_ROW, 0.232, 0.0054);
  buildK13Row(SGU_BOTTOM_ROW, 0.768, -0.0054);

  // =========================================================================
  // RIGHT COMPANION MODULE: ALPAN PREMIUM. AIR SUSPENSION REMOTE (4.7 x 7.2 cm)
  // =========================================================================
  const alpW = 0.047;
  const alpH = 0.072;
  const alpD = 0.0102;
  const alpGroup = new THREE.Group();
  alpGroup.name = 'ALPAN_Pnevm_Remote';
  alpGroup.position.set(0.059, 0, 0);
  root.add(alpGroup);

  const alpBodyMat = new THREE.MeshStandardMaterial({
    color: 0x0b0d12,
    roughness: 0.24,
    metalness: 0.28,
    envMapIntensity: 0.85,
  });
  const alpBody = new THREE.Mesh(createBeveledSlab(alpW, alpH, alpD, 0.0034, 0.001), alpBodyMat);
  alpGroup.add(alpBody);

  const alpFaceTex = createAlpanFaceplateTexture(anisotropy);
  textures.add(alpFaceTex);
  const alpFaceMat = new THREE.MeshStandardMaterial({
    map: alpFaceTex,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: alpFaceTex,
    emissiveIntensity: 0.28,
    roughness: 0.28,
    metalness: 0.16,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const alpFace = new THREE.Mesh(new THREE.PlaneGeometry(alpW - 0.0016, alpH - 0.0016), alpFaceMat);
  alpFace.position.z = alpD + 0.00025;
  alpGroup.add(alpFace);

  const alpLedMat = new THREE.MeshStandardMaterial({
    color: 0x2b2d33,
    emissive: 0xe8ecff,
    emissiveIntensity: 0.55,
    roughness: 0.2,
  });
  const alpLed = new THREE.Mesh(new THREE.CircleGeometry(0.0008, 10), alpLedMat);
  alpLed.position.set(0, (0.5 - 110 / 820) * alpH, alpD + 0.0005);
  alpGroup.add(alpLed);

  // Live crisp bar pressure OLED readout
  const pressureScreen: PressureScreenHandle = createPressureScreenTexture(anisotropy);
  textures.add(pressureScreen.texture);
  const oledPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.0382, 0.0112),
    new THREE.MeshBasicMaterial({ map: pressureScreen.texture, toneMapped: false }),
  );
  oledPlane.position.set(0, (0.5 - 197 / 820) * alpH, alpD + 0.00055);
  alpGroup.add(oledPlane);

  const addAlpanButton = (
    id: string,
    dir: PnevmDirection,
    tooltip: string,
    x: number,
    y: number,
    w: number,
    h: number,
    tex: THREE.CanvasTexture,
  ) => {
    textures.add(tex);
    const holder = new THREE.Group();
    const restZ = alpD + 0.0015;
    holder.position.set(x, y, restZ);

    const sideMat = new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.65, metalness: 0.14 });
    const topMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: tex,
      emissiveIntensity: 0.34,
      roughness: 0.5,
      metalness: 0.1,
    });
    const btnMesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.0028), [
      sideMat,
      sideMat,
      sideMat,
      sideMat,
      topMat,
      sideMat,
    ]);
    holder.add(btnMesh);
    alpGroup.add(holder);

    registerHit(btnMesh, { type: 'pnevm', dir, label: tooltip }, hitTargets);
    keys.set(id, {
      mesh: holder,
      restZ,
      travel: 0.0018,
      currentDepth: 0,
      ledMat: topMat,
      flashTimer: 0,
    });
  };

  const topRowY = (0.5 - 366 / 820) * alpH;
  addAlpanButton(
    'pnevm:up',
    'up',
    'Пневма · Вверх (4 LIFT)',
    -0.0128,
    topRowY,
    0.0122,
    0.0114,
    createKeyLabelTexture('4 LIFT', {
      width: 196,
      height: 176,
      bg: '#161a24',
      fg: '#f1f5f9',
      border: 'rgba(232,236,255,0.52)',
      fontSize: 40,
      subLabel: 'ВВЕРХ',
      anisotropy,
    }),
  );
  addAlpanButton(
    'pnevm:fit',
    'fit',
    'Пневма · Уровень FIT',
    0,
    topRowY,
    0.0112,
    0.011,
    createKeyLabelTexture('FIT', {
      width: 176,
      height: 176,
      bg: '#1d2230',
      fg: '#eef0ff',
      border: 'rgba(232,236,255,0.78)',
      fontSize: 46,
      anisotropy,
    }),
  );
  addAlpanButton(
    'pnevm:down',
    'down',
    'Пневма · Вниз (4 DOWN)',
    0.0128,
    topRowY,
    0.0122,
    0.0114,
    createKeyLabelTexture('4 DOWN', {
      width: 212,
      height: 176,
      bg: '#161a24',
      fg: '#f1f5f9',
      border: 'rgba(232,236,255,0.52)',
      fontSize: 36,
      subLabel: 'ВНИЗ',
      anisotropy,
    }),
  );

  const podLeftX = -0.0102;
  const podRightX = 0.0102;
  const chevUpY = (0.5 - 552 / 820) * alpH;
  const chevDownY = (0.5 - 688 / 820) * alpH;
  const chevUpTex = createKeyLabelTexture('', {
    width: 128,
    height: 100,
    bg: '#181c26',
    fg: '#e4e8f4',
    border: 'rgba(255,255,255,0.2)',
    chevron: 'up',
    anisotropy,
  });
  const chevDownTex = createKeyLabelTexture('', {
    width: 128,
    height: 100,
    bg: '#181c26',
    fg: '#e4e8f4',
    border: 'rgba(255,255,255,0.2)',
    chevron: 'down',
    anisotropy,
  });
  addAlpanButton('pnevm:front_up', 'front_up', 'Пневма · Перед вверх', podLeftX, chevUpY, 0.0158, 0.0102, chevUpTex);
  addAlpanButton('pnevm:front_down', 'front_down', 'Пневма · Перед вниз', podLeftX, chevDownY, 0.0158, 0.0102, chevDownTex);
  addAlpanButton('pnevm:rear_up', 'rear_up', 'Пневма · Зад вверх', podRightX, chevUpY, 0.0158, 0.0102, chevUpTex);
  addAlpanButton('pnevm:rear_down', 'rear_down', 'Пневма · Зад вниз', podRightX, chevDownY, 0.0158, 0.0102, chevDownTex);

  let alpPulseTimer = 0;

  const triggerPulse = (keyId: string) => {
    const k = keys.get(keyId);
    if (k) k.flashTimer = 0.2;
    if (keyId.startsWith('pnevm:')) alpPulseTimer = 0.32;
  };

  const update = (state: CockpitState, dt: number): boolean => {
    let busy = false;
    const stepDt = Math.min(dt, 0.05);

    pressureScreen.update(state.frontBar, state.rearBar, state.frontLevel, state.rearLevel);

    const modeTints = [0x34d399, 0xfbbf24, 0x60a5fa];
    for (const name of [...SGU_TOP_ROW, ...SGU_BOTTOM_ROW]) {
      const entry = keys.get(`sgu:${name}`)!;
      const isPressed = state.pressedSgu[name];
      const isLatched =
        (name === 'PULSAR' && state.latchedSgu.PULSAR) ||
        (name === 'SIREN' && state.latchedSgu.SIREN);

      if (entry.flashTimer > 0) {
        entry.flashTimer = Math.max(0, entry.flashTimer - stepDt);
        busy = true;
      }

      const targetDepth =
        isPressed || entry.flashTimer > 0.05 ? entry.travel : isLatched ? entry.travel * 0.55 : 0;
      const nextDepth = THREE.MathUtils.damp(entry.currentDepth, targetDepth, 24, stepDt);
      if (Math.abs(nextDepth - entry.currentDepth) > 0.00004) busy = true;
      entry.currentDepth = nextDepth;
      entry.mesh.position.z = entry.restZ - nextDepth;

      if (entry.ledMat && entry.ledBaseColor && entry.ledActiveColor) {
        if (name === 'MODE') {
          entry.ledActiveColor.setHex(modeTints[(state.sguModeIndex - 1) % modeTints.length]);
        }
        const active = isPressed || isLatched || entry.flashTimer > 0;
        const targetGlow = active ? 2.8 : name === 'MODE' ? 0.6 : 0.14;
        entry.ledMat.emissive.copy(entry.ledActiveColor);
        entry.ledMat.emissiveIntensity = THREE.MathUtils.damp(
          entry.ledMat.emissiveIntensity,
          targetGlow,
          20,
          stepDt,
        );
        entry.ledMat.color.copy(active ? entry.ledActiveColor : entry.ledBaseColor);
      }
    }

    if (alpPulseTimer > 0) {
      alpPulseTimer = Math.max(0, alpPulseTimer - stepDt);
      busy = true;
    }
    alpLedMat.emissiveIntensity = alpPulseTimer > 0 ? 3.0 : 0.48;

    for (const id of [
      'pnevm:up',
      'pnevm:fit',
      'pnevm:down',
      'pnevm:front_up',
      'pnevm:front_down',
      'pnevm:rear_up',
      'pnevm:rear_down',
    ]) {
      const entry = keys.get(id)!;
      if (entry.flashTimer > 0) {
        entry.flashTimer = Math.max(0, entry.flashTimer - stepDt);
        busy = true;
      }
      const targetDepth = entry.flashTimer > 0.04 ? entry.travel : 0;
      const nextDepth = THREE.MathUtils.damp(entry.currentDepth, targetDepth, 24, stepDt);
      if (Math.abs(nextDepth - entry.currentDepth) > 0.00004) busy = true;
      entry.currentDepth = nextDepth;
      entry.mesh.position.z = entry.restZ - nextDepth;
      if (entry.ledMat) {
        entry.ledMat.emissiveIntensity = entry.flashTimer > 0 ? 0.72 : 0.34;
      }
    }

    return busy;
  };

  const dispose = () => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        geos.add(obj.geometry);
        if (Array.isArray(obj.material)) obj.material.forEach((m) => mats.add(m));
        else mats.add(obj.material);
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  };

  return { root, hitTargets, triggerPulse, update, dispose };
}
