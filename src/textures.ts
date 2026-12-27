import * as THREE from 'three';
import { SignKind } from './types';

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  wrap = false,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  if (wrap || repeatX !== 1 || repeatY !== 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

function addNoise(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  count: number,
  alpha: number,
  light = 255,
  dark = 0,
) {
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rand() * width);
    const y = Math.floor(rand() * height);
    const s = 1 + Math.floor(rand() * 2);
    const v = rand() > 0.5 ? light : dark;
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    ctx.fillRect(x, y, s, s);
  }
}

export function createSkyGradientTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(64, 512);
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#1f64b5'); // Idaho mountain blue zenith
  grad.addColorStop(0.32, '#4f9ae0');
  grad.addColorStop(0.56, '#9ed0f5');
  grad.addColorStop(0.72, '#f5e6c8'); // warm daylight horizon
  grad.addColorStop(0.84, '#e6d3ad');
  grad.addColorStop(1.0, '#b5a07a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 512);
  return finalizeTexture(canvas);
}

export function createGrassTexture(rural: boolean): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = rural ? '#c4b175' : '#5e964b';
  ctx.fillRect(0, 0, 256, 256);

  // Broad warm patches
  let seed = rural ? 4242 : 8484;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 42; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 14 + rand() * 34;
    ctx.fillStyle = rural
      ? rand() > 0.45
        ? 'rgba(153,138,84,0.28)'
        : 'rgba(218,200,136,0.24)'
      : rand() > 0.5
        ? 'rgba(72,126,56,0.28)'
        : 'rgba(122,174,88,0.22)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  addNoise(ctx, 256, 256, 1800, 0.08, 240, 40);
  return finalizeTexture(canvas, rural ? 10 : 18, rural ? 18 : 18, true);
}

export function createStraightRoadTexture(repeatLength = 4): THREE.CanvasTexture {
  // UV: X across road width, Y along road length
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#36393f';
  ctx.fillRect(0, 0, 256, 256);
  addNoise(ctx, 256, 256, 3600, 0.075, 190, 20);

  // Slight shoulder wear strips
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  ctx.fillRect(58, 0, 24, 256);
  ctx.fillRect(174, 0, 24, 256);

  // Crisp solid white edge lines
  ctx.fillStyle = '#f4f6f8';
  ctx.fillRect(10, 0, 8, 256);
  ctx.fillRect(238, 0, 8, 256);

  // Bold dashed yellow centerline
  ctx.fillStyle = '#f7c92e';
  ctx.fillRect(123, 18, 10, 100);
  ctx.fillRect(123, 146, 10, 92);

  return finalizeTexture(canvas, 1, repeatLength, true);
}

export function createIntersectionTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#36393f';
  ctx.fillRect(0, 0, 256, 256);
  addNoise(ctx, 256, 256, 3000, 0.07, 190, 20);

  // Subtle corner edge ticks
  ctx.fillStyle = '#f4f6f8';
  ctx.fillRect(10, 0, 8, 18);
  ctx.fillRect(238, 0, 8, 18);
  ctx.fillRect(10, 238, 8, 18);
  ctx.fillRect(238, 238, 8, 18);
  ctx.fillRect(0, 10, 18, 8);
  ctx.fillRect(0, 238, 18, 8);
  ctx.fillRect(238, 10, 18, 8);
  ctx.fillRect(238, 238, 18, 8);

  // Bold white stop bars on all 4 approaches (right-hand side approaching center)
  ctx.fillStyle = '#ffffff';
  // North approach (coming south, right side = west half)
  ctx.fillRect(22, 16, 102, 10);
  // South approach (coming north, right side = east half)
  ctx.fillRect(132, 230, 102, 10);
  // West approach (coming east, right side = south half)
  ctx.fillRect(16, 132, 10, 102);
  // East approach (coming west, right side = north half)
  ctx.fillRect(230, 22, 10, 102);

  return finalizeTexture(canvas);
}

export function createCrosswalkTexture(): THREE.CanvasTexture {
  // Orient along E-W road (stripes run N-S across the road width, X along road length)
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#36393f';
  ctx.fillRect(0, 0, 256, 256);
  addNoise(ctx, 256, 256, 2800, 0.07, 190, 20);

  // Edge lines (top/bottom of E-W road)
  ctx.fillStyle = '#f4f6f8';
  ctx.fillRect(0, 10, 256, 8);
  ctx.fillRect(0, 238, 256, 8);

  // Zebra stripes across pavement
  ctx.fillStyle = '#ffffff';
  for (let y = 26; y < 228; y += 28) {
    ctx.fillRect(70, y, 116, 16);
  }

  // Stop bars before crosswalk
  ctx.fillRect(28, 132, 10, 100);
  ctx.fillRect(218, 24, 10, 100);

  return finalizeTexture(canvas);
}

export function createRoundaboutTexture(): THREE.CanvasTexture {
  // Mapped to a 48m x 48m horizontal plane (rotation.x = -PI/2)
  // Canvas top = North (-Z), bottom = South (+Z), left = West (-X), right = East (+X).
  // Strictly Counter-Clockwise: East -> North -> West -> South.
  const size = 1024;
  const [canvas, ctx] = makeCanvas(size, size);
  const c = size / 2;
  const outerPx = size * 0.5;
  const innerPx = size * 0.25; // 12 / 24 = 0.5 of radius

  ctx.clearRect(0, 0, size, size);

  // Asphalt ring
  ctx.fillStyle = '#35383e';
  ctx.beginPath();
  ctx.arc(c, c, outerPx, 0, Math.PI * 2);
  ctx.arc(c, c, innerPx, 0, Math.PI * 2, true);
  ctx.fill('evenodd');

  // Subtle asphalt grain clipped to ring
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, outerPx, 0, Math.PI * 2);
  ctx.arc(c, c, innerPx, 0, Math.PI * 2, true);
  ctx.clip('evenodd');
  addNoise(ctx, size, size, 9000, 0.08, 210, 20);
  ctx.restore();

  // Outer white line (with crisp visual break ring)
  ctx.strokeStyle = '#f5f7f9';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(c, c, outerPx - 14, 0, Math.PI * 2);
  ctx.stroke();

  // Inner yellow safety ring
  ctx.strokeStyle = '#f5c72e';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(c, c, innerPx + 14, 0, Math.PI * 2);
  ctx.stroke();

  // Dashed lane ring midway
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 6;
  ctx.setLineDash([28, 28]);
  ctx.beginPath();
  ctx.arc(c, c, (outerPx + innerPx) * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 4 large curved WHITE arrows pointing strictly COUNTER-CLOCKWISE
  // In canvas coords (+Y down), CCW means decreasing angle: anticlockwise = true!
  const arrowR = (outerPx + innerPx) * 0.5;
  const drawCCWArrow = (startAngle: number) => {
    const endAngle = startAngle - 0.62; // negative delta = CCW on screen!
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = 18;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(c, c, arrowR, startAngle, endAngle, true);
    ctx.stroke();

    // Arrowhead at endAngle pointing in CCW tangent direction: (sin(theta), -cos(theta))
    const tx = Math.sin(endAngle);
    const ty = -Math.cos(endAngle);
    const rx = Math.cos(endAngle);
    const ry = Math.sin(endAngle);
    const tipX = c + arrowR * rx + tx * 34;
    const tipY = c + arrowR * ry + ty * 34;
    const baseL_X = c + (arrowR + 30) * rx - tx * 12;
    const baseL_Y = c + (arrowR + 30) * ry - ty * 12;
    const baseR_X = c + (arrowR - 30) * rx - tx * 12;
    const baseR_Y = c + (arrowR - 30) * ry - ty * 12;

    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(baseL_X, baseL_Y);
    ctx.lineTo(baseR_X, baseR_Y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  drawCCWArrow(0.32); // East going North
  drawCCWArrow(-Math.PI * 0.5 + 0.32); // North going West
  drawCCWArrow(Math.PI + 0.32); // West going South
  drawCCWArrow(Math.PI * 0.5 + 0.32); // South going East

  return finalizeTexture(canvas);
}

export function createSignTexture(kind: SignKind): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);

  if (kind === 'STOP') {
    const drawOct = (r: number, fill: string) => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + (i * Math.PI) / 4;
        const x = 128 + Math.cos(a) * r;
        const y = 128 + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };
    drawOct(120, '#ffffff');
    drawOct(109, '#d62222');
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 64px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STOP', 128, 132);
  } else if (kind === 'YIELD') {
    ctx.beginPath();
    ctx.moveTo(16, 26);
    ctx.lineTo(240, 26);
    ctx.lineTo(128, 234);
    ctx.closePath();
    ctx.fillStyle = '#d62222';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(50, 48);
    ctx.lineTo(206, 48);
    ctx.lineTo(128, 194);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    ctx.fillStyle = '#c81c1c';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('YIELD', 128, 92);
  } else if (kind === 'SPEED_25' || kind === 'SPEED_35' || kind === 'SPEED_45') {
    const val = kind === 'SPEED_25' ? '25' : kind === 'SPEED_35' ? '35' : '45';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(28, 12, 200, 232);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 10;
    ctx.strokeRect(36, 20, 184, 216);

    ctx.fillStyle = '#111111';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.fillText('SPEED', 128, 60);
    ctx.fillText('LIMIT', 128, 94);
    ctx.font = 'bold 92px system-ui, sans-serif';
    ctx.fillText(val, 128, 162);
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('MPH', 128, 210);
  } else if (kind === 'OPEN_RANGE') {
    ctx.save();
    ctx.translate(128, 128);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#f8c81d';
    ctx.fillRect(-84, -84, 168, 168);
    ctx.strokeStyle = '#181818';
    ctx.lineWidth = 9;
    ctx.strokeRect(-76, -76, 152, 152);
    ctx.restore();

    // Simple bold cow silhouette
    ctx.fillStyle = '#181818';
    ctx.fillRect(92, 92, 64, 34); // body
    ctx.fillRect(148, 82, 26, 22); // head
    ctx.fillRect(96, 126, 9, 20);
    ctx.fillRect(114, 126, 9, 20);
    ctx.fillRect(136, 126, 9, 20);
    ctx.fillRect(148, 126, 9, 20);

    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('OPEN', 128, 166);
    ctx.fillText('RANGE', 128, 190);
  } else if (kind === 'RR_ADVANCE') {
    ctx.beginPath();
    ctx.arc(128, 128, 112, 0, Math.PI * 2);
    ctx.fillStyle = '#f8c81d';
    ctx.fill();
    ctx.strokeStyle = '#181818';
    ctx.lineWidth = 10;
    ctx.stroke();

    ctx.strokeStyle = '#181818';
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(56, 56);
    ctx.lineTo(200, 200);
    ctx.moveTo(200, 56);
    ctx.lineTo(56, 200);
    ctx.stroke();

    ctx.fillStyle = '#181818';
    ctx.font = 'bold 62px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('R', 72, 130);
    ctx.fillText('R', 184, 130);
  } else if (kind === 'RR_CROSSBUCK') {
    // Crisp crossbuck blade texture (used on crossed planks)
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 88, 256, 80);
    ctx.strokeStyle = '#181818';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 92, 248, 72);
    ctx.fillStyle = '#181818';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('RAILROAD', 128, 130);
  }

  return finalizeTexture(canvas);
}

export function createFacadeTexture(
  label: string,
  wallColor: string,
  trimColor: string,
  signBg: string,
  signText: string,
  isBarn = false,
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = wallColor;
  ctx.fillRect(0, 0, 512, 256);

  if (isBarn) {
    // Vertical wood plank lines
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    for (let x = 0; x < 512; x += 24) {
      ctx.fillRect(x, 0, 3, 256);
    }
    // White cross-braced barn doors
    ctx.fillStyle = '#731e1b';
    ctx.fillRect(190, 120, 132, 136);
    ctx.strokeStyle = '#f5f2eb';
    ctx.lineWidth = 10;
    ctx.strokeRect(194, 124, 124, 128);
    ctx.beginPath();
    ctx.moveTo(194, 124);
    ctx.lineTo(318, 252);
    ctx.moveTo(318, 124);
    ctx.lineTo(194, 252);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(256, 124);
    ctx.lineTo(256, 252);
    ctx.stroke();
  } else {
    // Base wainscot + cornice trim
    ctx.fillStyle = trimColor;
    ctx.fillRect(0, 0, 512, 22);
    ctx.fillRect(0, 228, 512, 28);

    // Windows across front
    for (let i = 0; i < 4; i++) {
      const wx = 34 + i * 116;
      if (i === 1) {
        // Double entry door
        ctx.fillStyle = '#2d3748';
        ctx.fillRect(wx, 148, 86, 108);
        ctx.fillStyle = '#89c4e1';
        ctx.fillRect(wx + 8, 158, 30, 62);
        ctx.fillRect(wx + 48, 158, 30, 62);
        ctx.fillStyle = '#f3d27a';
        ctx.fillRect(wx + 37, 200, 4, 14);
        ctx.fillRect(wx + 45, 200, 4, 14);
      } else {
        ctx.fillStyle = trimColor;
        ctx.fillRect(wx - 4, 128, 84, 72);
        ctx.fillStyle = '#6ba9d1';
        ctx.fillRect(wx, 132, 76, 64);
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.beginPath();
        ctx.moveTo(wx + 6, 132);
        ctx.lineTo(wx + 28, 132);
        ctx.lineTo(wx + 6, 168);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = trimColor;
        ctx.fillRect(wx + 36, 132, 4, 64);
        ctx.fillRect(wx, 162, 76, 4);
      }
    }
  }

  // Crisp readable overhead sign board
  ctx.fillStyle = signBg;
  ctx.fillRect(58, 34, 396, 64);
  ctx.strokeStyle = '#181818';
  ctx.lineWidth = 6;
  ctx.strokeRect(58, 34, 396, 64);
  ctx.fillStyle = signText;
  ctx.font = 'bold 42px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 67);

  return finalizeTexture(canvas);
}

export function createSimpleRoofTexture(color: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (let y = 0; y < 128; y += 16) {
    ctx.fillRect(0, y, 128, 3);
  }
  addNoise(ctx, 128, 128, 400, 0.06, 255, 0);
  return finalizeTexture(canvas, 2, 2, true);
}

export function createGateStripeTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 32);
  for (let x = 0; x < 256; x += 32) {
    ctx.fillStyle = (x / 32) % 2 === 0 ? '#e32626' : '#ffffff';
    ctx.fillRect(x, 0, 32, 32);
  }
  return finalizeTexture(canvas);
}
