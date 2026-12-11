import * as THREE from 'three';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function configureTexture(
  tex: THREE.CanvasTexture,
  anisotropy: number,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  if (repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

export function createCrinkleMaps(anisotropy: number): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const rand = mulberry32(1337);

  for (let i = 0; i < size * size; i++) {
    const n1 = rand();
    const n2 = rand();
    const ridge = Math.abs(n1 - n2);
    const bumpVal = Math.floor(55 + ridge * 200);
    const roughVal = Math.floor(175 + n1 * 72);
    const idx = i * 4;
    bImg.data[idx] = bumpVal;
    bImg.data[idx + 1] = bumpVal;
    bImg.data[idx + 2] = bumpVal;
    bImg.data[idx + 3] = 255;

    rImg.data[idx] = roughVal;
    rImg.data[idx + 1] = roughVal;
    rImg.data[idx + 2] = roughVal;
    rImg.data[idx + 3] = 255;
  }

  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), anisotropy, false, 3, 2),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughCanvas), anisotropy, false, 3, 2),
  };
}

export function createBrushedMetalBump(anisotropy: number): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(4099);

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y++) {
    const v = Math.floor(105 + rand() * 48);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, w, 1);
  }
  for (let i = 0; i < 420; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 18 + rand() * 90;
    const v = rand() > 0.5 ? 168 : 88;
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    ctx.fillRect(x, y, len, 1);
  }

  return configureTexture(new THREE.CanvasTexture(canvas), anisotropy, false, 2, 2);
}

function drawFallbackGoldEmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.translate(cx, cy);

  const grad = ctx.createLinearGradient(-r, -r, r, r);
  grad.addColorStop(0, '#f0d894');
  grad.addColorStop(0.5, '#c9a24f');
  grad.addColorStop(1, '#e8ca7a');

  ctx.strokeStyle = grad;
  ctx.lineWidth = r * 0.065;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.94, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = r * 0.032;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();

  // Laurel ring ticks
  const leaves = 28;
  for (let i = 0; i < leaves; i++) {
    const ang = (i / leaves) * Math.PI * 2;
    ctx.save();
    ctx.rotate(ang);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.83, r * 0.032, r * 0.068, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Twin vertical stylized towers & center motif matching the K-13 emblem silhouette
  ctx.strokeStyle = grad;
  ctx.lineWidth = r * 0.045;
  ctx.strokeRect(-r * 0.34, -r * 0.28, r * 0.68, r * 0.58);
  ctx.fillStyle = grad;
  ctx.fillRect(-r * 0.28, -r * 0.32, r * 0.1, r * 0.58);
  ctx.fillRect(r * 0.18, -r * 0.32, r * 0.1, r * 0.58);
  ctx.beginPath();
  ctx.arc(0, -r * 0.48, r * 0.075, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = r * 0.042;
  ctx.beginPath();
  ctx.moveTo(-r * 0.11, -r * 0.14);
  ctx.lineTo(r * 0.11, r * 0.14);
  ctx.moveTo(r * 0.11, -r * 0.14);
  ctx.lineTo(-r * 0.11, r * 0.14);
  ctx.stroke();

  ctx.restore();
}

export function createK13FaceplateTexture(
  anisotropy: number,
  onLoaded?: () => void,
): THREE.CanvasTexture {
  const w = 1024;
  const h = 620;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(21213);

  // Textured matte powder-coat black background
  ctx.fillStyle = '#141518';
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 24000; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const shade = rand() > 0.5 ? 36 : 9;
    ctx.fillStyle = `rgba(${shade},${shade},${shade + 2},0.42)`;
    ctx.fillRect(x, y, 2.2, 2.2);
  }

  // Subtle top bevel sheen
  const sheen = ctx.createLinearGradient(0, 0, 0, h);
  sheen.addColorStop(0, 'rgba(255,255,255,0.06)');
  sheen.addColorStop(0.14, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.88, 'rgba(0,0,0,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  // Horizontal metallic gold stripe across middle (exact signature of K-13)
  const stripeGrad = ctx.createLinearGradient(0, h * 0.495, w, h * 0.495);
  stripeGrad.addColorStop(0, '#a98743');
  stripeGrad.addColorStop(0.25, '#e8cb7e');
  stripeGrad.addColorStop(0.55, '#c9a352');
  stripeGrad.addColorStop(0.85, '#edd188');
  stripeGrad.addColorStop(1, '#9d7c3c');
  ctx.fillStyle = stripeGrad;
  ctx.fillRect(0, Math.round(h * 0.494), w, 7);

  // Button column centers (normalized UV matching 3D keycap placement in controlDeck.ts)
  const colXs = [0.132, 0.328, 0.524].map((u) => u * w);
  const topLabels = ['SHORT', 'HORN', 'PULSAR'];
  const botLabels = ['SIREN', 'MANUAL', 'MODE'];

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2f3f5';
  ctx.font = '700 32px "Manrope", system-ui, sans-serif';

  for (let i = 0; i < 3; i++) {
    ctx.fillText(topLabels[i], colXs[i], h * 0.452);
    ctx.fillText(botLabels[i], colXs[i], h * 0.548);
  }

  // Bold K-13 wordmark upper-right
  ctx.fillStyle = '#f3f4f6';
  ctx.font = '700 108px "Manrope", system-ui, sans-serif';
  ctx.fillText('K-13', w * 0.822, h * 0.258);

  // Draw crisp emblem fallback immediately
  const emblemCx = w * 0.822;
  const emblemCy = h * 0.742;
  const emblemR = 96;
  drawFallbackGoldEmblem(ctx, emblemCx, emblemCy, emblemR);

  const texture = configureTexture(new THREE.CanvasTexture(canvas), anisotropy, true);

  // Overlay authentic circular gold emblem directly from user-attached K-13 studio image
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(emblemCx, emblemCy, emblemR, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    // Repaint dark crinkle circle behind cropped emblem
    ctx.fillStyle = '#141518';
    ctx.fillRect(emblemCx - emblemR, emblemCy - emblemR, emblemR * 2, emblemR * 2);

    // Source crop tightly framed on the circular gold seal in the lower-right of the 1:1 photo
    const sx = img.width * 0.686;
    const sy = img.height * 0.529;
    const sw = img.width * 0.141;
    const sh = img.height * 0.141;
    ctx.drawImage(img, sx, sy, sw, sh, emblemCx - emblemR, emblemCy - emblemR, emblemR * 2, emblemR * 2);

    // Subtle circular edge feather so matte tones unify seamlessly
    const edge = ctx.createRadialGradient(
      emblemCx,
      emblemCy,
      emblemR * 0.88,
      emblemCx,
      emblemCy,
      emblemR,
    );
    edge.addColorStop(0, 'rgba(20,21,24,0)');
    edge.addColorStop(1, 'rgba(20,21,24,0.88)');
    ctx.fillStyle = edge;
    ctx.fillRect(emblemCx - emblemR, emblemCy - emblemR, emblemR * 2, emblemR * 2);
    ctx.restore();

    texture.needsUpdate = true;
    onLoaded?.();
  };
  img.src = '/assets/aistudio/Requesting_studio_photo_of_remote_c508d456-Photoroom_c24ffa2a.png';

  return texture;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function createAlpanFaceplateTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 820;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#121316');
  bg.addColorStop(0.45, '#0b0c0e');
  bg.addColorStop(1, '#14161a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Fine perimeter inner hairline
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 3;
  roundRectPath(ctx, 14, 14, w - 28, h - 28, 28);
  ctx.stroke();

  // Brand title matching the attached ALPAN PREMIUM. remote
  ctx.fillStyle = '#e5e7eb';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 32px "Manrope", system-ui, sans-serif';
  ctx.fillText('ALPAN PREMIUM.', w * 0.5, 68);

  // Subtle recessed pinhole outline
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w * 0.5, 110, 7, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle frame surrounding the integrated mini OLED display bay
  ctx.fillStyle = '#050608';
  roundRectPath(ctx, 46, 134, w - 92, 126, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(212,178,106,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top 3-button recessed perimeter frame (4 LIFT | FIT | 4 DOWN)
  ctx.fillStyle = '#07080a';
  roundRectPath(ctx, 40, 290, w - 80, 152, 22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Lower twin rocker pod recessed bays (Front & Rear axes)
  roundRectPath(ctx, 40, 476, 206, 286, 26);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  roundRectPath(ctx, 266, 476, 206, 286, 26);
  ctx.fill();
  ctx.stroke();

  // Subtle axle axis labels underneath the two pods
  ctx.fillStyle = 'rgba(229,231,235,0.58)';
  ctx.font = '600 18px "Manrope", system-ui, sans-serif';
  ctx.fillText('ПЕРЕД', 143, 784);
  ctx.fillText('ЗАД', 369, 784);

  return configureTexture(new THREE.CanvasTexture(canvas), anisotropy, true);
}

export function createKeyLabelTexture(
  label: string,
  options: {
    width?: number;
    height?: number;
    bg?: string;
    fg?: string;
    border?: string;
    fontSize?: number;
    chevron?: 'up' | 'down';
    subLabel?: string;
    anisotropy: number;
  },
): THREE.CanvasTexture {
  const w = options.width ?? 256;
  const h = options.height ?? 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = options.bg ?? '#181a1f';
  ctx.fillRect(0, 0, w, h);

  if (options.border) {
    ctx.strokeStyle = options.border;
    ctx.lineWidth = 4;
    roundRectPath(ctx, 10, 10, w - 20, h - 20, 18);
    ctx.stroke();
  }

  ctx.fillStyle = options.fg ?? '#f1f3f5';
  ctx.strokeStyle = options.fg ?? '#f1f3f5';

  if (options.chevron) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const span = Math.min(w, h) * 0.24;
    const lift = span * 0.62;
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (options.chevron === 'up') {
      ctx.moveTo(cx - span, cy + lift * 0.55);
      ctx.lineTo(cx, cy - lift * 0.65);
      ctx.lineTo(cx + span, cy + lift * 0.55);
    } else {
      ctx.moveTo(cx - span, cy - lift * 0.55);
      ctx.lineTo(cx, cy + lift * 0.65);
      ctx.lineTo(cx + span, cy - lift * 0.55);
    }
    ctx.stroke();
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${options.fontSize ?? 38}px "Manrope", system-ui, sans-serif`;
    ctx.fillText(label, w * 0.5, options.subLabel ? h * 0.42 : h * 0.52);
    if (options.subLabel) {
      ctx.fillStyle = 'rgba(226,232,240,0.62)';
      ctx.font = '600 20px "Manrope", system-ui, sans-serif';
      ctx.fillText(options.subLabel, w * 0.5, h * 0.74);
    }
  }

  return configureTexture(new THREE.CanvasTexture(canvas), options.anisotropy, true);
}

export interface PressureScreenHandle {
  texture: THREE.CanvasTexture;
  update: (frontBar: number, rearBar: number, frontLevel: number, rearLevel: number) => void;
}

export function createPressureScreenTexture(anisotropy: number): PressureScreenHandle {
  const w = 420;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const texture = configureTexture(new THREE.CanvasTexture(canvas), anisotropy, true);
  let lastKey = '';

  const update = (frontBar: number, rearBar: number, frontLevel: number, rearLevel: number) => {
    const avg = ((frontBar + rearBar) * 0.5).toFixed(1);
    const fStr = frontBar.toFixed(1);
    const rStr = rearBar.toFixed(1);
    const avgLevel = (frontLevel + rearLevel) * 0.5;
    const tag = avgLevel < 0.2 ? 'LOW' : avgLevel > 0.8 ? 'HIGH' : 'FIT';
    const key = `${avg}|${fStr}|${rStr}|${tag}`;
    if (key === lastKey) return;
    lastKey = key;

    // Deep glossy OLED black
    ctx.fillStyle = '#06080c';
    ctx.fillRect(0, 0, w, h);

    // Subtle glass scanline tint gradient
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(212,178,106,0.09)');
    g.addColorStop(1, 'rgba(15,23,42,0.04)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Left main average pressure
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f6e7c1';
    ctx.font = '600 58px "JetBrains Mono", monospace';
    ctx.fillText(avg, 20, 60);

    ctx.fillStyle = '#d4b26a';
    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.fillText('BAR', 132, 46);
    ctx.fillStyle = 'rgba(241,245,249,0.78)';
    ctx.font = '600 16px "Manrope", sans-serif';
    ctx.fillText(tag, 132, 74);

    // Divider hairline
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(198, 20, 2, h - 40);

    // Right dual F / R axle gauges
    const drawAxle = (label: string, valStr: string, ratio: number, y: number) => {
      ctx.fillStyle = 'rgba(226,232,240,0.68)';
      ctx.font = '600 18px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(label, 218, y);

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'right';
      ctx.fillText(valStr, w - 20, y);

      const barX = 218;
      const barY = y + 14;
      const barW = w - 238;
      const barH = 9;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      roundRectPath(ctx, barX, barY, barW, barH, 4);
      ctx.fill();

      const clamped = Math.max(0.06, Math.min(1, ratio));
      ctx.fillStyle = clamped < 0.22 ? '#f59e0b' : '#d4b26a';
      roundRectPath(ctx, barX, barY, barW * clamped, barH, 4);
      ctx.fill();
    };

    drawAxle('F', fStr, frontLevel, 36);
    drawAxle('R', rStr, rearLevel, 86);

    texture.needsUpdate = true;
  };

  update(5.5, 5.5, 0.52, 0.52);
  return { texture, update };
}

export function createMultimediaScreenTexture(
  anisotropy: number,
  onLoaded?: () => void,
): THREE.CanvasTexture {
  const w = 512;
  const h = 304;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const cx = w * 0.5;
  const cy = h * 0.43;
  const r = 88;

  const paintBackdrop = () => {
    ctx.fillStyle = '#04060b';
    ctx.fillRect(0, 0, w, h);

    // Subtle red-left / blue-right ambient screen halo complementing the emblem
    const leftGlow = ctx.createRadialGradient(cx - 56, cy, 8, cx - 56, cy, 175);
    leftGlow.addColorStop(0, 'rgba(220, 38, 38, 0.34)');
    leftGlow.addColorStop(0.55, 'rgba(153, 27, 27, 0.1)');
    leftGlow.addColorStop(1, 'rgba(4, 6, 11, 0)');
    ctx.fillStyle = leftGlow;
    ctx.fillRect(0, 0, w, h);

    const rightGlow = ctx.createRadialGradient(cx + 56, cy, 8, cx + 56, cy, 175);
    rightGlow.addColorStop(0, 'rgba(37, 99, 235, 0.34)');
    rightGlow.addColorStop(0.55, 'rgba(29, 78, 216, 0.1)');
    rightGlow.addColorStop(1, 'rgba(4, 6, 11, 0)');
    ctx.fillStyle = rightGlow;
    ctx.fillRect(0, 0, w, h);
  };

  const paintLabelAndFrame = () => {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#eef2ff';
    ctx.font = '700 26px "Manrope", system-ui, sans-serif';
    ctx.fillText('Alpan Hazard 7007', cx, h * 0.855);

    ctx.strokeStyle = 'rgba(232, 236, 255, 0.16)';
    ctx.lineWidth = 2;
    ctx.strokeRect(5, 5, w - 10, h - 10);
  };

  // Crisp fallback graphic shown immediately before the attached PNG finishes decoding
  paintBackdrop();
  ctx.save();
  const ringGrad = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
  ringGrad.addColorStop(0, '#ef4444');
  ringGrad.addColorStop(0.5, '#ffffff');
  ringGrad.addColorStop(1, '#3b82f6');
  ctx.strokeStyle = ringGrad;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#facc15';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 84px "Manrope", system-ui, sans-serif';
  ctx.fillText('!', cx, cy + 4);
  ctx.restore();
  paintLabelAndFrame();

  const texture = configureTexture(new THREE.CanvasTexture(canvas), anisotropy, true);

  // Crop strictly onto the circular neon emblem (cx=272.5, cy=83.5, r=53.5 inside 547x407 PNG)
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    paintBackdrop();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    const sx = img.width * (219 / 547);
    const sy = img.height * (30 / 407);
    const sw = img.width * (107 / 547);
    const sh = img.height * (107 / 407);
    ctx.drawImage(img, sx, sy, sw, sh, cx - r, cy - r, r * 2, r * 2);

    const edge = ctx.createRadialGradient(cx, cy, r * 0.87, cx, cy, r);
    edge.addColorStop(0, 'rgba(4, 6, 11, 0)');
    edge.addColorStop(1, 'rgba(4, 6, 11, 0.92)');
    ctx.fillStyle = edge;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();

    paintLabelAndFrame();
    texture.needsUpdate = true;
    onLoaded?.();
  };
  img.src = '/assets/aistudio/image_4bed213f.png';

  return texture;
}

export function createWetAsphaltMaps(anisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  colCanvas.width = roughCanvas.width = bumpCanvas.width = size;
  colCanvas.height = roughCanvas.height = bumpCanvas.height = size;

  const cCtx = colCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;

  const rand = mulberry32(9901);

  cCtx.fillStyle = '#151618';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#909090'; // damp aggregate base roughness (~0.56)
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Fine neutral mineral grain (zero artificial blue tint when strobes are off)
  const cImg = cCtx.getImageData(0, 0, size, size);
  const bImg = bCtx.getImageData(0, 0, size, size);
  const rImg = rCtx.getImageData(0, 0, size, size);
  for (let i = 0; i < size * size; i++) {
    const g = rand();
    const base = 16 + g * 20;
    const idx = i * 4;
    cImg.data[idx] = base;
    cImg.data[idx + 1] = base;
    cImg.data[idx + 2] = base + 1;
    cImg.data[idx + 3] = 255;

    const bv = 75 + g * 115;
    bImg.data[idx] = bv;
    bImg.data[idx + 1] = bv;
    bImg.data[idx + 2] = bv;
    bImg.data[idx + 3] = 255;

    const rv = 115 + g * 65;
    rImg.data[idx] = rv;
    rImg.data[idx + 1] = rv;
    rImg.data[idx + 2] = rv;
    rImg.data[idx + 3] = 255;
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Glossy wet rain puddles painted seamlessly across tile bounds
  for (let i = 0; i < 34; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = 38 + rand() * 110;
    const ry = 55 + rand() * 155;
    const alpha = 0.55 + rand() * 0.4;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px + rx < 0 || px - rx > size || py + ry < 0 || py - ry > size) continue;

        rCtx.save();
        rCtx.translate(px, py);
        rCtx.scale(1, ry / rx);
        const rg = rCtx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
        rg.addColorStop(0, `rgba(18,18,18,${alpha})`);
        rg.addColorStop(0.6, `rgba(38,38,38,${alpha * 0.72})`);
        rg.addColorStop(1, 'rgba(130,130,130,0)');
        rCtx.fillStyle = rg;
        rCtx.beginPath();
        rCtx.arc(0, 0, rx, 0, Math.PI * 2);
        rCtx.fill();
        rCtx.restore();

        // Wet puddles are slightly darker in albedo and smoother in bump
        cCtx.save();
        cCtx.translate(px, py);
        cCtx.scale(1, ry / rx);
        const cg = cCtx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
        cg.addColorStop(0, 'rgba(6,8,12,0.52)');
        cg.addColorStop(1, 'rgba(6,8,12,0)');
        cCtx.fillStyle = cg;
        cCtx.beginPath();
        cCtx.arc(0, 0, rx, 0, Math.PI * 2);
        cCtx.fill();
        cCtx.restore();

        bCtx.save();
        bCtx.translate(px, py);
        bCtx.scale(1, ry / rx);
        const bg = bCtx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
        bg.addColorStop(0, 'rgba(128,128,128,0.85)');
        bg.addColorStop(1, 'rgba(128,128,128,0)');
        bCtx.fillStyle = bg;
        bCtx.beginPath();
        bCtx.arc(0, 0, rx, 0, Math.PI * 2);
        bCtx.fill();
        bCtx.restore();
      }
    }
  }

  return {
    map: configureTexture(new THREE.CanvasTexture(colCanvas), anisotropy, true, 4, 34),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughCanvas), anisotropy, false, 4, 34),
    bumpMap: configureTexture(new THREE.CanvasTexture(bumpCanvas), anisotropy, false, 4, 34),
  };
}

export function createSidewalkTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(771);

  ctx.fillStyle = '#1c212b';
  ctx.fillRect(0, 0, size, size);

  const step = 64;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const shade = Math.floor(30 + rand() * 14);
      ctx.fillStyle = `rgb(${shade},${shade + 3},${shade + 8})`;
      ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
    }
  }

  return configureTexture(new THREE.CanvasTexture(canvas), anisotropy, true, 2, 46);
}

export interface BuildingTextureSet {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export function createBuildingFacadeTextures(anisotropy: number): BuildingTextureSet[] {
  const variants = [
    { seed: 101, wall: '#060911', frame: '#03050a', cols: 16, rows: 30, density: 0.36, warmBias: 0.72, accent: '#e6a84c' },
    { seed: 207, wall: '#080d18', frame: '#04060d', cols: 22, rows: 38, density: 0.44, warmBias: 0.34, accent: '#3b82f6' },
    { seed: 389, wall: '#070a13', frame: '#030409', cols: 14, rows: 26, density: 0.3, warmBias: 0.82, accent: '#ef4444' },
    { seed: 523, wall: '#090e1a', frame: '#04070e', cols: 20, rows: 34, density: 0.4, warmBias: 0.52, accent: '#38bdf8' },
  ];

  return variants.map((v) => {
    const w = 512;
    const h = 512;
    const colC = document.createElement('canvas');
    const emiC = document.createElement('canvas');
    const rghC = document.createElement('canvas');
    colC.width = emiC.width = rghC.width = w;
    colC.height = emiC.height = rghC.height = h;

    const cc = colC.getContext('2d')!;
    const ec = emiC.getContext('2d')!;
    const rc = rghC.getContext('2d')!;
    const rand = mulberry32(v.seed);

    cc.fillStyle = v.wall;
    cc.fillRect(0, 0, w, h);
    ec.fillStyle = '#000000';
    ec.fillRect(0, 0, w, h);
    rc.fillStyle = '#d4d4d4';
    rc.fillRect(0, 0, w, h);

    const cellW = w / v.cols;
    const cellH = h / v.rows;
    const padX = Math.max(2, cellW * 0.22);
    const padY = Math.max(2, cellH * 0.28);

    // Subtle thin skyscraper horizontal spandrels
    cc.fillStyle = v.frame;
    for (let r = 0; r < v.rows; r++) {
      cc.fillRect(0, Math.floor(r * cellH), w, 2);
    }

    // Subtle illuminated roofline penthouse crown accent stripe
    ec.fillStyle = v.accent;
    ec.globalAlpha = 0.52;
    ec.fillRect(0, 3, w, 3);
    ec.globalAlpha = 1;

    for (let r = 1; r < v.rows; r++) {
      const floorRoll = rand();
      // Mechanical dark floor bands for skyscraper authenticity
      if (floorRoll < 0.1) continue;
      const floorActivity = floorRoll > 0.68 ? 1.55 : floorRoll > 0.3 ? 0.85 : 0.22;

      for (let c = 0; c < v.cols; c++) {
        const x = Math.round(c * cellW + padX);
        const y = Math.round(r * cellH + padY);
        const ww = Math.max(2, Math.round(cellW - padX * 2));
        const wh = Math.max(2, Math.round(cellH - padY * 2));

        rc.fillStyle = '#303030';
        rc.fillRect(x, y, ww, wh);

        if (rand() < v.density * floorActivity) {
          const temp = rand();
          const lum = 0.42 + rand() * 0.58;
          let color: string;
          if (temp < v.warmBias * 0.65) {
            // Warm tungsten apartment amber
            color = `rgb(${Math.floor(255 * lum)},${Math.floor((182 + rand() * 38) * lum)},${Math.floor((92 + rand() * 44) * lum)})`;
          } else if (temp < v.warmBias) {
            // Soft warm ivory
            color = `rgb(${Math.floor(245 * lum)},${Math.floor(230 * lum)},${Math.floor(198 * lum)})`;
          } else {
            // Crisp cool midnight office blue-white
            color = `rgb(${Math.floor((155 + rand() * 45) * lum)},${Math.floor((198 + rand() * 36) * lum)},${Math.floor(252 * lum)})`;
          }
          cc.fillStyle = color;
          cc.fillRect(x, y, ww, wh);
          ec.fillStyle = color;
          ec.fillRect(x, y, ww, wh);
        } else {
          cc.fillStyle = '#04070e';
          cc.fillRect(x, y, ww, wh);
        }
      }
    }

    return {
      map: configureTexture(new THREE.CanvasTexture(colC), anisotropy, true),
      emissiveMap: configureTexture(new THREE.CanvasTexture(emiC), anisotropy, true),
      roughnessMap: configureTexture(new THREE.CanvasTexture(rghC), anisotropy, false),
    };
  });
}

export function createNeonSignTexture(
  text: string,
  accentHex: string,
  anisotropy: number,
  vertical = false,
): THREE.CanvasTexture {
  const w = vertical ? 96 : 320;
  const h = vertical ? 360 : 88;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#050810';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  ctx.fillStyle = accentHex;
  ctx.shadowColor = accentHex;
  ctx.shadowBlur = 14;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (vertical) {
    const chars = text.split('');
    const step = (h - 48) / Math.max(1, chars.length);
    ctx.font = '700 38px "Manrope", system-ui, sans-serif';
    chars.forEach((ch, idx) => {
      ctx.fillText(ch, w * 0.5, 32 + step * (idx + 0.5));
    });
  } else {
    ctx.font = '700 42px "Manrope", system-ui, sans-serif';
    ctx.fillText(text, w * 0.5, h * 0.53);
  }

  return configureTexture(new THREE.CanvasTexture(canvas), anisotropy, true);
}

export function createRoadStreakTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.scale(1, h / w);
  const g = ctx.createRadialGradient(0, 0, 1, 0, 0, w * 0.48);
  g.addColorStop(0, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.24, 'rgba(255,255,255,0.45)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
