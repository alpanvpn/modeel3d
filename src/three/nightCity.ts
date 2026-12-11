import * as THREE from 'three';
import {
  createBuildingFacadeTextures,
  createGlowSpriteTexture,
  createNeonSignTexture,
  createRoadStreakTexture,
  createSidewalkTexture,
  createWetAsphaltMaps,
} from './textures';

export interface NightCityBuild {
  group: THREE.Group;
  glowTexture: THREE.CanvasTexture;
  setWeather: (isRain: boolean) => void;
  dispose: () => void;
}

function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(250, 20, 12);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      // Neutral dark night sky with subtle warm urban sodium horizon haze (zero blue cast)
      uZenith: { value: new THREE.Color('#020305') },
      uMid: { value: new THREE.Color('#050609') },
      uHorizon: { value: new THREE.Color('#0c0c10') },
      uCityGlow: { value: new THREE.Color('#1c150e') },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uCityGlow;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      void main() {
        float h = clamp(vWorldDir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
        col = mix(col, uZenith, smoothstep(0.2, 0.72, h));

        float forwardGlow = pow(max(0.0, -vWorldDir.z), 3.0) * exp(-h * 9.0);
        col += uCityGlow * forwardGlow * 0.9;

        if (h > 0.16) {
          vec2 grid = floor(vWorldDir.xz / (h + 0.16) * 145.0);
          float s = hash(grid);
          if (s > 0.9964) {
            float twinkle = (s - 0.9964) / 0.0036;
            col += vec3(0.92, 0.93, 0.96) * twinkle * smoothstep(0.16, 0.44, h) * 0.62;
          }
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  return sky;
}

interface TowerSpec {
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  shop: boolean;
  crown: boolean;
  variant: 0 | 1;
}

function buildInstancedBoxes(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  transforms: { x: number; y: number; z: number; sx?: number; sy?: number; sz?: number; ry?: number; rz?: number }[],
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, transforms.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.ry ?? 0, t.rz ?? 0);
    dummy.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/**
 * Mobile-optimized open night boulevard fading straight into dark fog (-Z).
 * Streetlamps, skyscrapers, wet reflection streaks, crosswalk stripes, lane dashes,
 * and bollards are aggressively batched with THREE.InstancedMesh and zero PointLights.
 */
export function buildNightCity(anisotropy: number): NightCityBuild {
  const group = new THREE.Group();
  group.name = 'NightCityEnvironment';

  const texturesToDispose: THREE.Texture[] = [];
  const streakEntries: { mat: THREE.MeshBasicMaterial; wetOpacity: number; dryOpacity: number }[] = [];

  group.add(createSkyDome());

  const asphalt = createWetAsphaltMaps(anisotropy);
  asphalt.map.repeat.set(4, 46);
  asphalt.bumpMap.repeat.set(4, 46);
  const sidewalkTex = createSidewalkTexture(anisotropy);
  sidewalkTex.repeat.set(2, 60);
  const allFacades = createBuildingFacadeTextures(anisotropy);
  // Keep 2 distinct detailed midnight skyscraper atlases to cut GPU texture memory & draw calls on mobile
  const facadeSets = [allFacades[0], allFacades[1]];
  allFacades.slice(2).forEach((unused) => {
    unused.map.dispose();
    unused.emissiveMap.dispose();
    unused.roughnessMap.dispose();
  });
  const glowTexture = createGlowSpriteTexture();
  const streakTexture = createRoadStreakTexture();

  texturesToDispose.push(
    asphalt.map,
    asphalt.roughnessMap,
    asphalt.bumpMap,
    sidewalkTex,
    glowTexture,
    streakTexture,
  );
  facadeSets.forEach((s) => texturesToDispose.push(s.map, s.emissiveMap, s.roughnessMap));

  // Extended dark charcoal horizon floor seamlessly matched to fog color 0x050609
  const outerGround = new THREE.Mesh(
    new THREE.PlaneGeometry(440, 440),
    new THREE.MeshBasicMaterial({ color: 0x050609 }),
  );
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.set(0, -0.05, -80);
  group.add(outerGround);

  // Neutral dark asphalt stretching openly into the fog (zero Reflector, zero shadowMap)
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0x16171a,
    map: asphalt.map,
    bumpMap: asphalt.bumpMap,
    bumpScale: 0.011,
    roughness: 0.22,
    metalness: 0.14,
    envMapIntensity: 0.72,
  });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(14.4, 290), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, -106);
  group.add(road);

  const paintWhiteMat = new THREE.MeshStandardMaterial({
    color: 0x93979f,
    roughness: 0.3,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const paintAmberMat = new THREE.MeshStandardMaterial({
    color: 0xb68a40,
    roughness: 0.32,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  const unitPlane = new THREE.PlaneGeometry(1, 1);
  unitPlane.rotateX(-Math.PI / 2);

  group.add(
    buildInstancedBoxes(unitPlane, paintAmberMat, [
      { x: -2.42, y: 0.01, z: -96, sx: 0.11, sz: 270 },
      { x: -2.18, y: 0.01, z: -96, sx: 0.11, sz: 270 },
    ]),
  );

  // Batch outer edge stripes, lane dashes, stop bar, and crosswalk stripes into one single InstancedMesh
  const whiteMarks: { x: number; y: number; z: number; sx: number; sz: number }[] = [
    { x: -6.45, y: 0.01, z: -96, sx: 0.12, sz: 270 },
    { x: 6.45, y: 0.01, z: -96, sx: 0.12, sz: 270 },
    { x: 2.05, y: 0.012, z: -7.2, sx: 8.2, sz: 0.36 },
  ];
  for (let i = 0; i < 28; i++) {
    whiteMarks.push({ x: 2.15, y: 0.01, z: 20 - i * 8.4, sx: 0.12, sz: 3.2 });
  }
  for (let sx = -5.4; sx <= 5.4; sx += 1.08) {
    whiteMarks.push({ x: sx, y: 0.012, z: -10.4, sx: 0.5, sz: 3.0 });
  }
  group.add(buildInstancedBoxes(unitPlane, paintWhiteMat, whiteMarks));

  // Neutral dark curbs & sidewalks (instanced pairs)
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0x191a1f,
    roughness: 0.6,
    metalness: 0.06,
    envMapIntensity: 0.32,
  });
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0x15161a,
    map: sidewalkTex,
    roughness: 0.36,
    metalness: 0.1,
    envMapIntensity: 0.38,
  });
  group.add(
    buildInstancedBoxes(unitBox, curbMat, [
      { x: -7.34, y: 0.09, z: -106, sx: 0.28, sy: 0.18, sz: 290 },
      { x: 7.34, y: 0.09, z: -106, sx: 0.28, sy: 0.18, sz: 290 },
    ]),
  );
  group.add(
    buildInstancedBoxes(unitBox, sidewalkMat, [
      { x: -11.08, y: 0.08, z: -106, sx: 7.2, sy: 0.16, sz: 290 },
      { x: 11.08, y: 0.08, z: -106, sx: 7.2, sy: 0.16, sz: 290 },
    ]),
  );

  // =========================================================================
  // INSTANCED STREETLAMPS & WET ROAD SHIMMER STREAKS (6 draw calls total)
  // =========================================================================
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x121318,
    roughness: 0.42,
    metalness: 0.7,
    envMapIntensity: 0.42,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x0a0b0e,
    roughness: 0.72,
    metalness: 0.22,
    envMapIntensity: 0.22,
  });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe4b3 });
  const warmHaloMat = new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xffc066,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const warmStreakMat = new THREE.MeshBasicMaterial({
    map: streakTexture,
    color: 0xffb756,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  streakEntries.push({ mat: warmStreakMat, wetOpacity: 0.24, dryOpacity: 0.04 });

  const lampZs = [12, -3, -18, -33, -48, -63, -78, -93, -108, -123, -138, -153];
  const plinthTf: { x: number; y: number; z: number }[] = [];
  const shaftTf: { x: number; y: number; z: number }[] = [];
  const armTf: { x: number; y: number; z: number; rz: number }[] = [];
  const hoodTf: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
  const lensTf: { x: number; y: number; z: number; sx: number; sz: number }[] = [];
  const streakTf: { x: number; y: number; z: number; sx: number; sz: number }[] = [];

  for (const lz of lampZs) {
    for (const side of [-1, 1] as const) {
      const baseX = side * 8.1;
      const dir = -side;
      plinthTf.push({ x: baseX, y: 0.585, z: lz });
      shaftTf.push({ x: baseX, y: 3.71, z: lz });
      armTf.push({ x: baseX + dir * 1.12, y: 6.58, z: lz, rz: Math.PI / 2 - dir * 0.16 });
      hoodTf.push({ x: baseX + dir * 2.28, y: 6.78, z: lz, sx: 0.62, sy: 0.1, sz: 0.25 });
      lensTf.push({ x: baseX + dir * 2.28, y: 6.725, z: lz, sx: 0.54, sz: 0.19 });
      streakTf.push({ x: side * 5.45, y: 0.018, z: lz + 2.0, sx: 2.45, sz: 12.0 });

      // Additive glow sprites strictly for nearer/mid visible fixtures to limit mobile overdraw
      if (lz >= -108) {
        const halo = new THREE.Sprite(warmHaloMat);
        halo.position.set(baseX + dir * 2.28, 6.62, lz);
        halo.scale.set(4.6, 4.6, 1);
        group.add(halo);
      }
    }
  }

  group.add(buildInstancedBoxes(new THREE.CylinderGeometry(0.13, 0.19, 0.85, 6), darkTrimMat, plinthTf));
  group.add(buildInstancedBoxes(new THREE.CylinderGeometry(0.055, 0.09, 5.4, 6), poleMat, shaftTf));
  group.add(buildInstancedBoxes(new THREE.CylinderGeometry(0.036, 0.044, 2.35, 5), poleMat, armTf));
  group.add(buildInstancedBoxes(unitBox, darkTrimMat, hoodTf));
  const lensGeo = new THREE.PlaneGeometry(1, 1);
  lensGeo.rotateX(Math.PI / 2);
  group.add(buildInstancedBoxes(lensGeo, bulbMat, lensTf));
  group.add(buildInstancedBoxes(unitPlane, warmStreakMat, streakTf));

  // Sidewalk bollards via InstancedMesh
  const bollardTf: { x: number; y: number; z: number }[] = [];
  for (let z = 10; z >= -98; z -= 7.2) {
    if (z < -7 && z > -13) continue;
    bollardTf.push({ x: -7.7, y: 0.55, z }, { x: 7.7, y: 0.55, z });
  }
  group.add(buildInstancedBoxes(new THREE.CylinderGeometry(0.05, 0.06, 0.78, 5), poleMat, bollardTf));

  // Ahead-right crosswalk traffic signal
  const traffic = new THREE.Group();
  traffic.position.set(7.9, 0.16, -13.2);
  const tPole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 4.8, 6), poleMat);
  tPole.position.y = 2.4;
  traffic.add(tPole);
  const tArm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 2.7, 5), poleMat);
  tArm.rotation.z = Math.PI / 2;
  tArm.position.set(-1.3, 4.72, 0);
  traffic.add(tArm);
  const tHead = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.94, 0.26), darkTrimMat);
  tHead.position.set(-2.35, 4.4, 0);
  traffic.add(tHead);
  const redDot = new THREE.Mesh(
    new THREE.CircleGeometry(0.105, 10),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
  );
  redDot.position.set(-2.35, 4.68, 0.135);
  traffic.add(redDot);
  const redSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture,
      color: 0xff3028,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  redSprite.position.set(-2.35, 4.68, 0.22);
  redSprite.scale.set(2.2, 2.2, 1);
  traffic.add(redSprite);
  group.add(traffic);

  const redStreakMat = new THREE.MeshBasicMaterial({
    map: streakTexture,
    color: 0xff2c24,
    transparent: true,
    opacity: 0.15,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  streakEntries.push({ mat: redStreakMat, wetOpacity: 0.15, dryOpacity: 0.02 });
  const redStreak = new THREE.Mesh(unitPlane, redStreakMat);
  redStreak.scale.set(1.7, 1, 8.2);
  redStreak.position.set(5.45, 0.02, -10.2);
  group.add(redStreak);

  // =========================================================================
  // INSTANCED FLANKING NIGHT SKYSCRAPERS (open corridor along x in [-13, +13])
  // =========================================================================
  const facadeMats = facadeSets.map(
    (s) =>
      new THREE.MeshStandardMaterial({
        color: 0x16181e,
        map: s.map,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: s.emissiveMap,
        emissiveIntensity: 1.4,
        roughness: 0.72,
        metalness: 0.16,
        envMapIntensity: 0.14,
      }),
  );
  const podiumMat = new THREE.MeshStandardMaterial({
    color: 0x0b0c10,
    roughness: 0.74,
    metalness: 0.12,
    envMapIntensity: 0.14,
  });
  const storefrontWarmMat = new THREE.MeshBasicMaterial({ color: 0x805a30 });
  const storefrontIvoryMat = new THREE.MeshBasicMaterial({ color: 0x5c5b58 });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2b2b });

  const towers: TowerSpec[] = [
    // Left avenue edge
    { x: -19.2, z: 16, w: 11, h: 24, d: 14, shop: true, crown: true, variant: 0 },
    { x: -19.0, z: 0, w: 11, h: 30, d: 15, shop: true, crown: false, variant: 1 },
    { x: -19.4, z: -17, w: 11.5, h: 36, d: 14, shop: true, crown: true, variant: 0 },
    { x: -19.0, z: -34, w: 11, h: 28, d: 15, shop: true, crown: false, variant: 1 },
    { x: -19.4, z: -52, w: 12, h: 42, d: 16, shop: true, crown: true, variant: 0 },
    { x: -19.6, z: -71, w: 12, h: 34, d: 16, shop: false, crown: false, variant: 1 },
    { x: -19.8, z: -91, w: 12.5, h: 48, d: 17, shop: false, crown: true, variant: 0 },
    { x: -20.0, z: -112, w: 13, h: 38, d: 18, shop: false, crown: false, variant: 1 },
    { x: -20.2, z: -134, w: 13.5, h: 52, d: 19, shop: false, crown: true, variant: 0 },
    { x: -20.4, z: -158, w: 14, h: 44, d: 20, shop: false, crown: false, variant: 1 },
    // Right avenue edge
    { x: 19.2, z: 15, w: 11, h: 22, d: 14, shop: true, crown: false, variant: 1 },
    { x: 19.2, z: -1, w: 11.5, h: 32, d: 15, shop: true, crown: true, variant: 0 },
    { x: 19.4, z: -18, w: 11, h: 29, d: 14, shop: true, crown: false, variant: 1 },
    { x: 19.0, z: -36, w: 12, h: 40, d: 16, shop: true, crown: true, variant: 0 },
    { x: 19.6, z: -54, w: 11.5, h: 33, d: 15, shop: true, crown: false, variant: 1 },
    { x: 19.8, z: -73, w: 12.5, h: 46, d: 17, shop: false, crown: true, variant: 0 },
    { x: 20.0, z: -93, w: 13, h: 36, d: 18, shop: false, crown: false, variant: 1 },
    { x: 20.2, z: -114, w: 13, h: 50, d: 18, shop: false, crown: true, variant: 0 },
    { x: 20.4, z: -136, w: 14, h: 40, d: 19, shop: false, crown: false, variant: 1 },
    { x: 20.6, z: -160, w: 14, h: 48, d: 20, shop: false, crown: true, variant: 0 },
    // Outer-flank background high-rises strictly clear of the open center vista
    { x: -33, z: -62, w: 15, h: 52, d: 16, shop: false, crown: true, variant: 1 },
    { x: -35, z: -98, w: 16, h: 64, d: 18, shop: false, crown: true, variant: 0 },
    { x: 33, z: -64, w: 15, h: 50, d: 16, shop: false, crown: true, variant: 0 },
    { x: 35, z: -100, w: 16, h: 62, d: 18, shop: false, crown: true, variant: 1 },
  ];

  const podiumTf: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
  const parapetTf: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
  const penthouseTf: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
  const towerTfA: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
  const towerTfB: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];
  const shopWarmTf: { x: number; y: number; z: number; sx: number; sy: number; ry: number }[] = [];
  const shopIvoryTf: { x: number; y: number; z: number; sx: number; sy: number; ry: number }[] = [];
  const beaconTf: { x: number; y: number; z: number }[] = [];

  towers.forEach((t, i) => {
    const baseH = Math.min(3.3, t.h * 0.2);
    const upperH = t.h - baseH;
    podiumTf.push({ x: t.x, y: baseH * 0.5, z: t.z, sx: t.w + 0.22, sy: baseH, sz: t.d + 0.22 });
    parapetTf.push({ x: t.x, y: t.h + 0.21, z: t.z, sx: t.w + 0.36, sy: 0.42, sz: t.d + 0.36 });
    (t.variant === 0 ? towerTfA : towerTfB).push({
      x: t.x,
      y: baseH + upperH * 0.5,
      z: t.z,
      sx: t.w,
      sy: upperH,
      sz: t.d,
    });
    if (t.crown) {
      const phH = Math.max(2.8, t.h * 0.15);
      penthouseTf.push({
        x: t.x,
        y: t.h + 0.42 + phH * 0.5,
        z: t.z,
        sx: t.w * 0.58,
        sy: phH,
        sz: t.d * 0.58,
      });
      if (t.h >= 30) {
        beaconTf.push({ x: t.x, y: t.h + 0.42 + phH + 0.5, z: t.z });
      }
    }
    if (t.shop) {
      const target = i % 2 === 0 ? shopWarmTf : shopIvoryTf;
      const roadSide = t.x < 0 ? 1 : -1;
      target.push({
        x: t.x + roadSide * (t.w * 0.5 + 0.14),
        y: baseH * 0.44,
        z: t.z,
        sx: t.d * 0.8,
        sy: baseH * 0.45,
        ry: roadSide > 0 ? Math.PI / 2 : -Math.PI / 2,
      });
    }
  });

  const shopPlane = new THREE.PlaneGeometry(1, 1);
  group.add(buildInstancedBoxes(unitBox, podiumMat, [...podiumTf, ...parapetTf, ...penthouseTf]));
  group.add(buildInstancedBoxes(unitBox, facadeMats[0], towerTfA));
  group.add(buildInstancedBoxes(unitBox, facadeMats[1], towerTfB));
  if (shopWarmTf.length > 0) group.add(buildInstancedBoxes(shopPlane, storefrontWarmMat, shopWarmTf));
  if (shopIvoryTf.length > 0) group.add(buildInstancedBoxes(shopPlane, storefrontIvoryMat, shopIvoryTf));
  if (beaconTf.length > 0) {
    group.add(buildInstancedBoxes(new THREE.SphereGeometry(0.18, 5, 5), beaconMat, beaconTf));
  }

  // Restrained side-wall neon signs (strictly warm/amber/red; no dead-end center block)
  const signs: {
    text: string;
    color: string;
    x: number;
    y: number;
    z: number;
    ry: number;
    vertical: boolean;
    w: number;
    h: number;
    streakX?: number;
  }[] = [
    { text: 'HOTEL', color: '#f5b95b', x: -13.1, y: 10.2, z: -15.5, ry: Math.PI / 2, vertical: true, w: 1.05, h: 4.1, streakX: -5.4 },
    { text: 'CAFE', color: '#f4c77b', x: 13.3, y: 5.0, z: -18.5, ry: -Math.PI / 2, vertical: false, w: 3.1, h: 1.0, streakX: 5.2 },
    { text: '24H', color: '#ff5263', x: -13.1, y: 4.8, z: -33.0, ry: Math.PI / 2, vertical: false, w: 2.3, h: 0.9 },
    { text: 'PLAZA', color: '#e8c474', x: 12.9, y: 11.4, z: -38.5, ry: -Math.PI / 2, vertical: true, w: 1.0, h: 4.0 },
  ];

  for (const s of signs) {
    const tex = createNeonSignTexture(s.text, s.color, anisotropy, s.vertical);
    texturesToDispose.push(tex);
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(s.w, s.h),
      new THREE.MeshBasicMaterial({ map: tex }),
    );
    panel.position.set(s.x, s.y, s.z);
    panel.rotation.y = s.ry;
    group.add(panel);

    if (s.streakX !== undefined) {
      const stMat = new THREE.MeshBasicMaterial({
        map: streakTexture,
        color: s.color,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      streakEntries.push({ mat: stMat, wetOpacity: 0.12, dryOpacity: 0.02 });
      const st = new THREE.Mesh(unitPlane, stMat);
      st.scale.set(2.0, 1, 8.6);
      st.position.set(s.streakX, 0.019, s.z + 2.5);
      group.add(st);
    }
  }

  const setWeather = (isRain: boolean) => {
    roadMat.roughness = isRain ? 0.22 : 0.62;
    roadMat.metalness = isRain ? 0.14 : 0.04;
    roadMat.envMapIntensity = isRain ? 0.72 : 0.34;
    sidewalkMat.roughness = isRain ? 0.36 : 0.72;
    for (const entry of streakEntries) {
      entry.mat.opacity = isRain ? entry.wetOpacity : entry.dryOpacity;
    }
  };

  const dispose = () => {
    const mats = new Set<THREE.Material>();
    const geos = new Set<THREE.BufferGeometry>();
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        geos.add(obj.geometry);
        if (Array.isArray(obj.material)) obj.material.forEach((m) => mats.add(m));
        else mats.add(obj.material);
      } else if (obj instanceof THREE.Sprite) {
        mats.add(obj.material);
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    texturesToDispose.forEach((t) => t.dispose());
  };

  return { group, glowTexture, setWeather, dispose };
}
