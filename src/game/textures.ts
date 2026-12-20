import * as THREE from 'three';
import type { Direction, TrapdoorIcon } from './types';

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return { canvas, ctx };
}

function finalizeTexture(canvas: HTMLCanvasElement, anisotropy: number, isColor = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.needsUpdate = true;
  return tex;
}

/** Soft radial contact shadow disc for bottom-center grounding */
export function createContactShadowTexture(anisotropy: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.62)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return finalizeTexture(canvas, anisotropy, true);
}

/** High-voltage substation dark slate floor with recessed copper busbars */
export function createSubstationFloorTexture(anisotropy: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = '#181C24';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle tile panel grid
  ctx.strokeStyle = '#252B37';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 4; i++) {
    const p = i * 128;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  // Fine industrial speckle noise
  for (let i = 0; i < 1800; i++) {
    const x = (i * 73) % 512;
    const y = (i * 151) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Copper busbar conduits running to center hub
  ctx.strokeStyle = '#6C4A2B';
  ctx.lineWidth = 10;
  ctx.strokeRect(20, 20, 472, 472);

  ctx.strokeStyle = '#A86E34';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(256, 20);
  ctx.lineTo(256, 492);
  ctx.moveTo(20, 256);
  ctx.lineTo(492, 256);
  ctx.stroke();

  // Center junction ring
  ctx.fillStyle = '#11141A';
  ctx.beginPath();
  ctx.arc(256, 256, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Corner bolts
  ctx.fillStyle = '#3A4252';
  for (let gx = 0; gx < 4; gx++) {
    for (let gy = 0; gy < 4; gy++) {
      const bx = gx * 128 + 12;
      const by = gy * 128 + 12;
      ctx.beginPath();
      ctx.arc(bx, by, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(bx + 104, by + 104, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return finalizeTexture(canvas, anisotropy, true);
}

/** Acoustic Broadcast Stage matte panel floor with brass inlay */
export function createAcousticStageTexture(anisotropy: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = '#141316';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle dark wood/composite slats
  for (let y = 0; y < 512; y += 16) {
    ctx.fillStyle = (y / 16) % 2 === 0 ? '#18161B' : '#121115';
    ctx.fillRect(0, y, 512, 15);
    ctx.fillStyle = '#0B0A0D';
    ctx.fillRect(0, y + 15, 512, 1);
  }

  // Brass broadcast arc markers
  ctx.strokeStyle = 'rgba(234, 179, 8, 0.32)';
  ctx.lineWidth = 3;
  [120, 190, 260].forEach((r) => {
    ctx.beginPath();
    ctx.arc(256, 128, r, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  });

  // Outer brass frame
  ctx.strokeStyle = '#735822';
  ctx.lineWidth = 8;
  ctx.strokeRect(18, 18, 476, 476);

  return finalizeTexture(canvas, anisotropy, true);
}

/** Automated Sorting Concourse brushed concrete deck with lane chevrons */
export function createConcourseFloorTexture(anisotropy: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = '#252A33';
  ctx.fillRect(0, 0, 512, 512);

  // Brushed horizontal grain
  for (let y = 0; y < 512; y += 2) {
    const shade = (y * 17) % 14;
    ctx.fillStyle = shade > 7 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.035)';
    ctx.fillRect(0, y, 512, 1);
  }

  // Concrete expansion joints
  ctx.strokeStyle = '#181C22';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 496, 496);
  ctx.beginPath();
  ctx.moveTo(170, 0);
  ctx.lineTo(170, 512);
  ctx.moveTo(342, 0);
  ctx.lineTo(342, 512);
  ctx.moveTo(0, 170);
  ctx.lineTo(512, 170);
  ctx.moveTo(0, 342);
  ctx.lineTo(512, 342);
  ctx.stroke();

  // Center sorting bay square
  ctx.fillStyle = '#1B2028';
  ctx.fillRect(178, 178, 156, 156);
  ctx.strokeStyle = '#4E5A6E';
  ctx.lineWidth = 3;
  ctx.strokeRect(182, 182, 148, 148);

  // Safety hazard corners
  ctx.fillStyle = 'rgba(234, 179, 8, 0.25)';
  ctx.fillRect(170, 170, 20, 4);
  ctx.fillRect(322, 170, 20, 4);
  ctx.fillRect(170, 338, 20, 4);
  ctx.fillRect(322, 338, 20, 4);

  return finalizeTexture(canvas, anisotropy, true);
}

/** Molten foundry magma pit canvas texture */
export function createMagmaTexture(anisotropy: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = '#3B1106';
  ctx.fillRect(0, 0, 512, 512);

  // Bright magma veins
  for (let i = 0; i < 48; i++) {
    const x = (i * 97) % 512;
    const y = (i * 193) % 512;
    const r = 42 + (i % 5) * 18;
    const g = ctx.createRadialGradient(x, y, 4, x, y, r);
    g.addColorStop(0, '#FFD166');
    g.addColorStop(0.38, '#F97316');
    g.addColorStop(0.75, '#B91C1C');
    g.addColorStop(1, 'rgba(59,17,6,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dark cooled slag crusts
  ctx.fillStyle = 'rgba(20, 12, 10, 0.65)';
  for (let i = 0; i < 24; i++) {
    const x = (i * 131 + 40) % 512;
    const y = (i * 89 + 20) % 512;
    ctx.beginPath();
    ctx.ellipse(x, y, 22 + (i % 4) * 8, 12 + (i % 3) * 6, (i * 0.7) % Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = finalizeTexture(canvas, anisotropy, true);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** High-Altitude Rooftop Helipad weathered concrete with bold H circle */
export function createHelipadTexture(anisotropy: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(1024, 1024);
  ctx.fillStyle = '#333944';
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle weathered concrete slabs
  for (let gx = 0; gx < 8; gx++) {
    for (let gy = 0; gy < 8; gy++) {
      const lum = (gx * 7 + gy * 13) % 3;
      ctx.fillStyle = lum === 0 ? 'rgba(255,255,255,0.025)' : lum === 1 ? 'rgba(0,0,0,0.04)' : 'transparent';
      ctx.fillRect(gx * 128, gy * 128, 128, 128);
    }
  }
  ctx.strokeStyle = 'rgba(18, 22, 28, 0.55)';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 128, 0);
    ctx.lineTo(i * 128, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * 128);
    ctx.lineTo(1024, i * 128);
    ctx.stroke();
  }

  // Yellow dashed perimeter box
  ctx.strokeStyle = '#EAB308';
  ctx.lineWidth = 14;
  ctx.setLineDash([42, 26]);
  ctx.strokeRect(54, 54, 916, 916);
  ctx.setLineDash([]);

  // Helipad outer white ring
  ctx.strokeStyle = '#ECEFF4';
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.arc(512, 512, 285, 0, Math.PI * 2);
  ctx.stroke();

  // Inner subtle yellow ring
  ctx.strokeStyle = 'rgba(234, 179, 8, 0.72)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(512, 512, 245, 0, Math.PI * 2);
  ctx.stroke();

  // Bold "H" emblem
  ctx.fillStyle = '#ECEFF4';
  ctx.fillRect(390, 352, 56, 320);
  ctx.fillRect(578, 352, 56, 320);
  ctx.fillRect(390, 484, 244, 56);

  return finalizeTexture(canvas, anisotropy, true);
}

/** Shared industrial crate side canvas texture with diagonal bracing */
export function createCrateTexture(anisotropy: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(256, 256);
  ctx.fillStyle = '#4B5260';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#2B303A';
  ctx.lineWidth = 20;
  ctx.strokeRect(10, 10, 236, 236);

  ctx.strokeStyle = '#383E4A';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(26, 26);
  ctx.lineTo(230, 230);
  ctx.moveTo(230, 26);
  ctx.lineTo(26, 230);
  ctx.stroke();

  ctx.strokeStyle = '#EAB308';
  ctx.lineWidth = 8;
  ctx.strokeRect(30, 30, 196, 196);

  ctx.fillStyle = '#242830';
  ctx.fillRect(72, 114, 112, 28);
  ctx.fillStyle = '#EAB308';
  ctx.font = '700 18px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('UNIT-01', 128, 128);

  return finalizeTexture(canvas, anisotropy, true);
}

/** Draws the 5 Trapdoor Memory flat icons (star, gear, padlock, gem, skull) onto a 256x256 tile face */
export function drawTrapdoorIconCanvas(
  ctx: CanvasRenderingContext2D,
  icon: TrapdoorIcon | 'hidden' | 'safe',
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (icon === 'hidden') {
    ctx.fillStyle = '#232834';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3D4659';
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    // Steel cross-hatch shutter seam
    ctx.strokeStyle = '#181C24';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(w / 2, 18);
    ctx.lineTo(w / 2, h - 18);
    ctx.stroke();
    ctx.fillStyle = '#4B5568';
    ctx.beginPath();
    ctx.arc(w / 2 - 22, h / 2, 6, 0, Math.PI * 2);
    ctx.arc(w / 2 + 22, h / 2, 6, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  const palette: Record<TrapdoorIcon | 'safe', { bg: string; fg: string; border: string }> = {
    star: { bg: '#2B2412', fg: '#FACC15', border: '#EAB308' },
    gear: { bg: '#132433', fg: '#38BDF8', border: '#0EA5E9' },
    padlock: { bg: '#13291D', fg: '#4ADE80', border: '#22C55E' },
    gem: { bg: '#2A192E', fg: '#E879F9', border: '#C026D3' },
    skull: { bg: '#301416', fg: '#F87171', border: '#EF4444' },
    safe: { bg: '#122B1E', fg: '#4ADE80', border: '#22C55E' },
  };
  const col = palette[icon];

  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = col.border;
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.fillStyle = col.fg;
  ctx.strokeStyle = col.fg;
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (icon === 'star' || icon === 'safe') {
    const spikes = 5;
    const outer = 72;
    const inner = 32;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = (i * Math.PI) / spikes - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (icon === 'gear') {
    const teeth = 8;
    ctx.beginPath();
    for (let i = 0; i < teeth * 2; i++) {
      const r = i % 2 === 0 ? 74 : 54;
      const a = (i * Math.PI) / teeth;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = col.bg;
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.fill();
  } else if (icon === 'padlock') {
    ctx.beginPath();
    ctx.arc(0, -18, 34, Math.PI, 0, false);
    ctx.stroke();
    ctx.fillRect(-52, -16, 104, 78);
    ctx.fillStyle = col.bg;
    ctx.beginPath();
    ctx.arc(0, 18, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-5, 20, 10, 22);
  } else if (icon === 'gem') {
    ctx.beginPath();
    ctx.moveTo(0, -76);
    ctx.lineTo(66, -12);
    ctx.lineTo(0, 76);
    ctx.lineTo(-66, -12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.moveTo(0, -64);
    ctx.lineTo(36, -12);
    ctx.lineTo(0, -12);
    ctx.closePath();
    ctx.fill();
  } else if (icon === 'skull') {
    ctx.beginPath();
    ctx.arc(0, -12, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-32, 22, 64, 38);
    ctx.fillStyle = col.bg;
    ctx.beginPath();
    ctx.arc(-20, -10, 14, 0, Math.PI * 2);
    ctx.arc(20, -10, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-14, 40, 8, 18);
    ctx.fillRect(6, 40, 8, 18);
  }

  ctx.restore();
}

export function drawCircuitPadCanvas(
  ctx: CanvasRenderingContext2D,
  mode: 'HIGHEST' | 'LOWEST' | 'INK' | 'WORD' | 'FREEZE',
  value: number,
  word: string,
  inkHex: string,
  highlight: 'none' | 'active' | 'ok' | 'bad',
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle =
    highlight === 'ok'
      ? '#112E22'
      : highlight === 'bad'
        ? '#331416'
        : mode === 'FREEZE'
          ? '#241013'
          : '#151921';
  ctx.fillRect(0, 0, w, h);

  const borderCol =
    highlight === 'ok'
      ? '#4ADE80'
      : highlight === 'bad'
        ? '#EF4444'
        : mode === 'FREEZE'
          ? '#EF4444'
          : mode === 'LOWEST'
            ? '#A78BFA'
            : mode === 'WORD'
              ? '#EAB308'
              : '#38BDF8';
  ctx.strokeStyle = borderCol;
  ctx.lineWidth = highlight === 'none' ? 12 : 20;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (mode === 'HIGHEST' || mode === 'LOWEST') {
    ctx.fillStyle = mode === 'LOWEST' ? '#A78BFA' : '#7E8796';
    ctx.font = '700 26px "JetBrains Mono", monospace';
    ctx.fillText(mode === 'LOWEST' ? 'LOWEST' : 'VOLTS', w / 2, 58);
    ctx.fillStyle = '#ECEFF4';
    ctx.font = '700 104px "JetBrains Mono", monospace';
    ctx.fillText(String(value), w / 2, 148);
  } else if (mode === 'INK' || mode === 'WORD') {
    ctx.fillStyle = mode === 'WORD' ? '#EAB308' : '#7E8796';
    ctx.font = '700 24px "JetBrains Mono", monospace';
    ctx.fillText(mode === 'WORD' ? 'WORD TEXT' : 'INK COLOR', w / 2, 54);
    ctx.fillStyle = inkHex;
    ctx.font = '700 60px "Barlow Condensed", sans-serif';
    ctx.fillText(word, w / 2, 144);
    ctx.fillStyle = inkHex;
    ctx.fillRect(68, 198, w - 136, 12);
  } else {
    ctx.fillStyle = '#EF4444';
    ctx.font = '700 44px "Barlow Condensed", sans-serif';
    ctx.fillText('FREEZE', w / 2, 108);
    ctx.fillStyle = '#ECEFF4';
    ctx.font = '600 24px "JetBrains Mono", monospace';
    ctx.fillText('DO NOT TAP', w / 2, 158);
  }
}

export function drawBottlePadCanvas(
  ctx: CanvasRenderingContext2D,
  label: string,
  accentHex: string,
  highlight: 'none' | 'active' | 'ok' | 'bad',
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = highlight === 'ok' ? '#132D20' : highlight === 'bad' ? '#331416' : '#18171C';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = highlight === 'ok' ? '#4ADE80' : highlight === 'bad' ? '#EF4444' : accentHex;
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ECEFF4';
  ctx.font = '700 108px "JetBrains Mono", monospace';
  ctx.fillText(label, w / 2, h / 2 + 4);
}

export function drawLaneSignTexture(dir: Direction, anisotropy: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(256, 128);
  ctx.fillStyle = '#141820';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#3D4659';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 244, 116);
  ctx.fillStyle = '#ECEFF4';
  ctx.font = '700 54px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(dir, 128, 66);
  return finalizeTexture(canvas, anisotropy, true);
}
