import { deriveSeed, mulberry32, shuffleDeterministic } from './rng';
import type { Direction, TrapdoorIcon } from './types';

export interface Aabb {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Vec2XZ {
  x: number;
  z: number;
}

export const RUNNER_RADIUS = 0.35;
export const BOMB_TRANSFER_DIST = 0.78;
export const BOMB_TAG_COOLDOWN_MS = 600;
export const BASE_MOVE_SPEED = 5.4;
export const BOMB_SPEED_MULTIPLIER = 1.1;

export function makeCrateAabb(cx: number, cz: number, size = 1.0): Aabb {
  const h = size * 0.5;
  return {
    minX: cx - h,
    maxX: cx + h,
    minZ: cz - h,
    maxZ: cz + h,
  };
}

export function resolveCircleAabb(pos: Vec2XZ, radius: number, box: Aabb): boolean {
  const closestX = Math.max(box.minX, Math.min(pos.x, box.maxX));
  const closestZ = Math.max(box.minZ, Math.min(pos.z, box.maxZ));
  const dx = pos.x - closestX;
  const dz = pos.z - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= radius * radius) return false;

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const push = radius - dist;
    pos.x += (dx / dist) * push;
    pos.z += (dz / dist) * push;
  } else {
    // Inside box: push out via nearest face
    const left = Math.abs(pos.x - box.minX);
    const right = Math.abs(box.maxX - pos.x);
    const top = Math.abs(pos.z - box.minZ);
    const bottom = Math.abs(box.maxZ - pos.z);
    const m = Math.min(left, right, top, bottom);
    if (m === left) pos.x = box.minX - radius;
    else if (m === right) pos.x = box.maxX + radius;
    else if (m === top) pos.z = box.minZ - radius;
    else pos.z = box.maxZ + radius;
  }
  return true;
}

export function clampToArena(pos: Vec2XZ, halfW: number, halfH: number, radius = RUNNER_RADIUS): void {
  const limX = halfW - radius;
  const limZ = halfH - radius;
  if (pos.x < -limX) pos.x = -limX;
  if (pos.x > limX) pos.x = limX;
  if (pos.z < -limZ) pos.z = -limZ;
  if (pos.z > limZ) pos.z = limZ;
}

export function resolveRunnerSeparation(a: Vec2XZ, b: Vec2XZ, minDist = RUNNER_RADIUS * 2): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const distSq = dx * dx + dz * dz;
  if (distSq >= minDist * minDist) return false;
  const dist = Math.sqrt(Math.max(distSq, 1e-6));
  const overlap = (minDist - dist) * 0.5;
  const nx = distSq > 1e-6 ? dx / dist : 1;
  const nz = distSq > 1e-6 ? dz / dist : 0;
  a.x -= nx * overlap;
  a.z -= nz * overlap;
  b.x += nx * overlap;
  b.z += nz * overlap;
  return true;
}

// ============================================================
// [01] CIRCUIT BREAKER RULES
// ============================================================
export const CIRCUIT_COLORS = [
  { name: 'BLUE', hex: '#38BDF8' },
  { name: 'AMBER', hex: '#EAB308' },
  { name: 'GREEN', hex: '#4ADE80' },
  { name: 'RED', hex: '#EF4444' },
] as const;

export interface CircuitTickSpec {
  mode: 'HIGHEST' | 'INK' | 'FREEZE';
  targetLabel: string;
  targetColorHex: string;
  validPadIndex: number; // -1 for FREEZE
  pads: {
    value: number;
    word: string;
    inkHex: string;
    inkName: string;
  }[];
}

export function generateCircuitTick(seed: number, tickIndex: number): CircuitTickSpec {
  const rng = mulberry32(deriveSeed(seed, 'cb', tickIndex));
  const modes: ('HIGHEST' | 'INK' | 'FREEZE')[] = ['HIGHEST', 'INK', 'FREEZE'];
  const mode = tickIndex === 0 ? 'HIGHEST' : modes[Math.floor(rng() * modes.length)];

  const values = shuffleDeterministic([18, 29, 44, 57, 68, 76, 84, 93], rng).slice(0, 4);
  const inkOrder = shuffleDeterministic([0, 1, 2, 3], rng);
  const wordOrder = shuffleDeterministic([0, 1, 2, 3], rng);

  const pads = [0, 1, 2, 3].map((i) => ({
    value: values[i],
    word: CIRCUIT_COLORS[wordOrder[i]].name,
    inkHex: CIRCUIT_COLORS[inkOrder[i]].hex,
    inkName: CIRCUIT_COLORS[inkOrder[i]].name,
  }));

  if (mode === 'HIGHEST') {
    let bestIdx = 0;
    for (let i = 1; i < 4; i++) {
      if (pads[i].value > pads[bestIdx].value) bestIdx = i;
    }
    return {
      mode,
      targetLabel: 'HIGHEST VALUE',
      targetColorHex: '#38BDF8',
      validPadIndex: bestIdx,
      pads,
    };
  }

  if (mode === 'INK') {
    const targetColorIdx = Math.floor(rng() * 4);
    const targetColor = CIRCUIT_COLORS[targetColorIdx];
    const validPadIndex = pads.findIndex((p) => p.inkName === targetColor.name);
    return {
      mode,
      targetLabel: `${targetColor.name} INK`,
      targetColorHex: targetColor.hex,
      validPadIndex,
      pads,
    };
  }

  return {
    mode: 'FREEZE',
    targetLabel: 'FREEZE — DO NOT MOVE',
    targetColorHex: '#EF4444',
    validPadIndex: -1,
    pads,
  };
}

export function scoreCircuitTick(
  spec: CircuitTickSpec,
  padIndex: number,
  movedDuringFreeze: boolean,
): { delta: number; ruling: string } {
  if (spec.mode === 'FREEZE') {
    if (movedDuringFreeze) return { delta: -15, ruling: 'BREACH' };
    return { delta: 25, ruling: 'HELD' };
  }
  if (padIndex === spec.validPadIndex) {
    return { delta: 25, ruling: 'LOCKED' };
  }
  return { delta: -15, ruling: 'WRONG' };
}

// ============================================================
// [02] BOTTLE CHIME RULES
// ============================================================
export const CHIME_FREQUENCIES = [330.0, 415.3, 493.88, 587.33, 698.46, 830.61] as const;

export interface BottleWaveSpec {
  targetHz: number;
  bottlesHz: [number, number, number];
  correctIndex: 0 | 1 | 2;
}

export function generateBottleWave(seed: number, waveIndex: number): BottleWaveSpec {
  const rng = mulberry32(deriveSeed(seed, 'bc', waveIndex));
  const picks = shuffleDeterministic(CHIME_FREQUENCIES, rng).slice(0, 3) as [number, number, number];
  const correctIndex = Math.floor(rng() * 3) as 0 | 1 | 2;
  return {
    targetHz: picks[correctIndex],
    bottlesHz: picks,
    correctIndex,
  };
}

export function scoreBottleMatch(isCorrect: boolean, reactionMs: number): { delta: number; ruling: string } {
  if (!isCorrect) return { delta: 0, ruling: 'VOID' };
  const penalty = Math.floor(Math.max(0, reactionMs) / 100);
  const delta = Math.max(10, 40 - penalty);
  return { delta, ruling: `MATCH +${delta}` };
}

// ============================================================
// [03] EBB & FLOW RULES
// ============================================================
export const ALL_DIRECTIONS: readonly Direction[] = ['NORTH', 'SOUTH', 'EAST', 'WEST'];

export interface EbbCueSpec {
  mode: 'ARROWS' | 'DRIFT';
  arrowDir: Direction;
  driftDir: Direction;
  correctDir: Direction;
  intervalMs: number;
}

export function generateEbbCue(seed: number, cueIndex: number, elapsedMs: number): EbbCueSpec {
  const rng = mulberry32(deriveSeed(seed, 'ef', cueIndex));
  const mode: 'ARROWS' | 'DRIFT' = rng() < 0.5 ? 'ARROWS' : 'DRIFT';
  const dirs = shuffleDeterministic(ALL_DIRECTIONS, rng);
  const arrowDir = dirs[0];
  // 70% conflict so reading the cue genuinely matters
  const driftDir = rng() < 0.7 ? dirs[1] : dirs[0];
  const progress = Math.max(0, Math.min(1, elapsedMs / 28000));
  const intervalMs = Math.round(3000 - progress * 1600); // 3.0s -> 1.4s

  return {
    mode,
    arrowDir,
    driftDir,
    correctDir: mode === 'ARROWS' ? arrowDir : driftDir,
    intervalMs,
  };
}

export function directionVector(dir: Direction): Vec2XZ {
  switch (dir) {
    case 'NORTH':
      return { x: 0, z: -1 };
    case 'SOUTH':
      return { x: 0, z: 1 };
    case 'EAST':
      return { x: 1, z: 0 };
    case 'WEST':
      return { x: -1, z: 0 };
  }
}

export function laneFromPosition(pos: Vec2XZ, threshold = 1.6): Direction | null {
  const ax = Math.abs(pos.x);
  const az = Math.abs(pos.z);
  if (Math.max(ax, az) < threshold) return null;
  if (ax > az) return pos.x > 0 ? 'EAST' : 'WEST';
  return pos.z > 0 ? 'SOUTH' : 'NORTH';
}

// ============================================================
// [04] TRAPDOOR MEMORY RULES
// ============================================================
export const TRAPDOOR_ICONS: readonly TrapdoorIcon[] = ['star', 'gear', 'padlock', 'gem', 'skull'];

export interface TrapdoorWaveSpec {
  targetIcon: TrapdoorIcon;
  initialIcons: TrapdoorIcon[]; // length 16 (4x4 row-major)
  swaps: [number, number][]; // pairs of slot indices swapped during hide/swap phase
  finalIcons: TrapdoorIcon[];
  safeSlots: number[];
}

export function generateTrapdoorWave(seed: number, waveIndex: number): TrapdoorWaveSpec {
  const rng = mulberry32(deriveSeed(seed, 'tm', waveIndex));
  const targetPool: TrapdoorIcon[] = ['star', 'gear', 'padlock', 'gem'];
  const targetIcon = targetPool[Math.floor(rng() * targetPool.length)];
  const others = targetPool.filter((i) => i !== targetIcon);

  // Guaranteed 4 target tiles, 3 skulls, 9 decoys
  const deck: TrapdoorIcon[] = [
    targetIcon,
    targetIcon,
    targetIcon,
    targetIcon,
    'skull',
    'skull',
    'skull',
  ];
  for (let i = 0; i < 9; i++) {
    deck.push(others[i % others.length]);
  }
  const initialIcons = shuffleDeterministic(deck, rng);

  // 3..5 visible kinetic swaps per wave
  const swapCount = 3 + Math.min(2, waveIndex);
  const swaps: [number, number][] = [];
  const finalIcons = [...initialIcons];

  for (let s = 0; s < swapCount; s++) {
    const a = Math.floor(rng() * 16);
    let b = Math.floor(rng() * 16);
    if (b === a) b = (a + 1) % 16;
    swaps.push([a, b]);
    const tmp = finalIcons[a];
    finalIcons[a] = finalIcons[b];
    finalIcons[b] = tmp;
  }

  const safeSlots: number[] = [];
  for (let i = 0; i < 16; i++) {
    if (finalIcons[i] === targetIcon) safeSlots.push(i);
  }

  return {
    targetIcon,
    initialIcons,
    swaps,
    finalIcons,
    safeSlots,
  };
}

// ============================================================
// [05] HOT POTATO RULES
// ============================================================
export function canTransferBomb(
  carrierPos: Vec2XZ,
  targetPos: Vec2XZ,
  cooldownRemainingMs: number,
): boolean {
  if (cooldownRemainingMs > 0) return false;
  const dx = targetPos.x - carrierPos.x;
  const dz = targetPos.z - carrierPos.z;
  return dx * dx + dz * dz < BOMB_TRANSFER_DIST * BOMB_TRANSFER_DIST;
}

export function seededInitialCarrier(seed: number, fuseNumber: number): number {
  const rng = mulberry32(deriveSeed(seed, 'hp-carrier', fuseNumber));
  return Math.floor(rng() * 4);
}
