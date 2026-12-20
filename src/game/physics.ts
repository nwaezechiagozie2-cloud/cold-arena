import { deriveSeed, mulberry32, shuffleDeterministic } from './rng';
import type { CircuitRuleMode, Direction, TrapdoorIcon } from './types';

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
  mode: CircuitRuleMode;
  targetLabel: string;
  targetColorHex: string;
  validPadIndex: number; // -1 for FREEZE
  durationMs: number;
  flipAtFraction: number | null; // e.g., 0.44 => mid-tick rule flip!
  flippedMode?: CircuitRuleMode;
  flippedTargetLabel?: string;
  flippedTargetColorHex?: string;
  flippedValidPadIndex?: number;
  pads: {
    value: number;
    word: string;
    inkHex: string;
    inkName: string;
  }[];
}

export function generateCircuitTick(
  seed: number,
  tickIndex: number,
  elapsedMs = 0,
): CircuitTickSpec {
  const rng = mulberry32(deriveSeed(seed, 'cb', tickIndex));
  const modes: CircuitRuleMode[] = ['HIGHEST', 'LOWEST', 'INK', 'WORD', 'FREEZE'];
  const mode: CircuitRuleMode =
    tickIndex === 0 ? 'HIGHEST' : modes[Math.floor(rng() * modes.length)];

  const values = shuffleDeterministic([14, 23, 37, 48, 59, 68, 77, 86, 94], rng).slice(0, 4);
  const inkOrder = shuffleDeterministic([0, 1, 2, 3], rng);
  // Ensure Stroop conflict: rotate words so word != ink whenever possible
  const wordOrder = [inkOrder[1], inkOrder[2], inkOrder[3], inkOrder[0]];

  const pads = [0, 1, 2, 3].map((i) => ({
    value: values[i],
    word: CIRCUIT_COLORS[wordOrder[i]].name,
    inkHex: CIRCUIT_COLORS[inkOrder[i]].hex,
    inkName: CIRCUIT_COLORS[inkOrder[i]].name,
  }));

  // Aggressive escalation across 45s gauntlet: 3200ms -> 1750ms
  const progress = Math.max(0, Math.min(1, elapsedMs / 42000));
  const durationMs = Math.round(3200 - progress * 1450);

  const computeRule = (
    m: CircuitRuleMode,
    targetColorIdx: number,
  ): { label: string; colorHex: string; validPadIndex: number } => {
    if (m === 'HIGHEST') {
      let bestIdx = 0;
      for (let i = 1; i < 4; i++) {
        if (pads[i].value > pads[bestIdx].value) bestIdx = i;
      }
      return { label: 'HIGHEST VALUE', colorHex: '#38BDF8', validPadIndex: bestIdx };
    }
    if (m === 'LOWEST') {
      let minIdx = 0;
      for (let i = 1; i < 4; i++) {
        if (pads[i].value < pads[minIdx].value) minIdx = i;
      }
      return { label: 'LOWEST VALUE', colorHex: '#A78BFA', validPadIndex: minIdx };
    }
    if (m === 'INK') {
      const tc = CIRCUIT_COLORS[targetColorIdx];
      return {
        label: `INK COLOR: ${tc.name}`,
        colorHex: tc.hex,
        validPadIndex: pads.findIndex((p) => p.inkName === tc.name),
      };
    }
    if (m === 'WORD') {
      const tc = CIRCUIT_COLORS[targetColorIdx];
      return {
        label: `WORD TEXT: ${tc.name}`,
        colorHex: '#EAB308',
        validPadIndex: pads.findIndex((p) => p.word === tc.name),
      };
    }
    return { label: 'FREEZE — DO NOT TAP!', colorHex: '#EF4444', validPadIndex: -1 };
  };

  const tcIdx = Math.floor(rng() * 4);
  const primary = computeRule(mode, tcIdx);

  // Mid-round inversion (~38% of non-FREEZE ticks after tick 1) to punish autopilot!
  let flipAtFraction: number | null = null;
  let flippedMode: CircuitRuleMode | undefined;
  let flippedTargetLabel: string | undefined;
  let flippedTargetColorHex: string | undefined;
  let flippedValidPadIndex: number | undefined;

  if (tickIndex >= 2 && mode !== 'FREEZE' && rng() < 0.38) {
    flipAtFraction = 0.44;
    if (mode === 'HIGHEST') flippedMode = 'LOWEST';
    else if (mode === 'LOWEST') flippedMode = 'HIGHEST';
    else if (mode === 'INK') flippedMode = 'WORD';
    else if (mode === 'WORD') flippedMode = 'INK';
    if (flippedMode) {
      const inv = computeRule(flippedMode, tcIdx);
      flippedTargetLabel = inv.label;
      flippedTargetColorHex = inv.colorHex;
      flippedValidPadIndex = inv.validPadIndex;
    }
  }

  return {
    mode,
    targetLabel: primary.label,
    targetColorHex: primary.colorHex,
    validPadIndex: primary.validPadIndex,
    durationMs,
    flipAtFraction,
    flippedMode,
    flippedTargetLabel,
    flippedTargetColorHex,
    flippedValidPadIndex,
    pads,
  };
}

export function scoreCircuitTick(
  spec: CircuitTickSpec,
  padIndex: number,
  tappedDuringFreeze: boolean,
  reactionMs = 1500,
  streak = 0,
  isFlipped = false,
): { delta: number; ruling: string; nextStreak: number } {
  const mode = isFlipped && spec.flippedMode ? spec.flippedMode : spec.mode;
  const validIdx =
    isFlipped && spec.flippedValidPadIndex !== undefined
      ? spec.flippedValidPadIndex
      : spec.validPadIndex;

  if (mode === 'FREEZE') {
    if (tappedDuringFreeze || padIndex !== -1) {
      return { delta: -25, ruling: 'BREACH', nextStreak: 0 };
    }
    const streakBonus = Math.min(20, streak * 5);
    return { delta: 25 + streakBonus, ruling: 'HELD', nextStreak: streak + 1 };
  }

  if (padIndex === -1) {
    return { delta: -15, ruling: 'TIMEOUT', nextStreak: 0 };
  }
  if (padIndex === validIdx) {
    const speedRatio = Math.max(0, Math.min(1, 1 - reactionMs / Math.max(1, spec.durationMs)));
    const speedBonus = Math.round(speedRatio * 20); // +0..+20 speed bonus!
    const streakBonus = Math.min(20, streak * 5); // +0..+20 streak bonus!
    return { delta: 25 + speedBonus + streakBonus, ruling: 'LOCKED', nextStreak: streak + 1 };
  }
  return { delta: -20, ruling: 'WRONG', nextStreak: 0 };
}

// ============================================================
// [02] BOTTLE CHIME RULES
// ============================================================
export const CHIME_FREQUENCIES = [330.0, 415.3, 493.88, 587.33, 698.46, 830.61] as const;

export const BOTTLE_COLORS = [
  { name: 'Cyan', hex: '#38BDF8', num: 0x38bdf8 },
  { name: 'Amber', hex: '#EAB308', num: 0xeab308 },
  { name: 'Emerald', hex: '#4ADE80', num: 0x4ade80 },
] as const;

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
  // Smooth escalation across the full 60s round (3.8s -> 1.8s)
  const progress = Math.max(0, Math.min(1, elapsedMs / 56000));
  const intervalMs = Math.round(3800 - progress * 2000);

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
// [04] TRAPDOOR MEMORY RULES (4 random reveal flashes, NO swaps)
// ============================================================
export const TRAPDOOR_ICONS: readonly TrapdoorIcon[] = ['star', 'gear', 'padlock', 'gem', 'skull'];

export interface TrapdoorWaveSpec {
  targetIcon: TrapdoorIcon;
  icons: TrapdoorIcon[]; // fixed 16-slot 4x4 grid, reshuffled every wave!
  flashCount: number; // escalates 3 -> 4 -> 5 -> 6 -> 7 -> 8 across rounds!
  revealBatches: number[][]; // 4 sequential flashes of `flashCount` random squares
  safeSlots: number[];
}

export function generateTrapdoorWave(
  seed: number,
  waveIndex: number,
  prevIcons?: readonly TrapdoorIcon[],
): TrapdoorWaveSpec {
  const targetPool: TrapdoorIcon[] = ['star', 'gear', 'padlock', 'gem'];
  const flashCount = Math.min(8, 3 + waveIndex);

  let icons: TrapdoorIcon[] = [];
  let targetIcon: TrapdoorIcon = 'star';
  let rng = mulberry32(deriveSeed(seed, 'tm', waveIndex, 0));

  // Guarantee the layout & target positions move every single round!
  for (let attempt = 0; attempt < 8; attempt++) {
    rng = mulberry32(deriveSeed(seed, 'tm', waveIndex, attempt));
    targetIcon = targetPool[Math.floor(rng() * targetPool.length)];
    const others = targetPool.filter((i) => i !== targetIcon);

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
    icons = shuffleDeterministic(deck, rng);

    if (!prevIcons || prevIcons.length !== 16) break;
    // Count how many slots stayed identical (or kept the target icon)
    let sameTargetPos = 0;
    let totalSame = 0;
    for (let i = 0; i < 16; i++) {
      if (icons[i] === prevIcons[i]) totalSame++;
      if (icons[i] === targetIcon && prevIcons[i] === targetIcon) sameTargetPos++;
    }
    if (sameTargetPos <= 1 && totalSame <= 6) break;
  }

  const safeSlots: number[] = [];
  for (let i = 0; i < 16; i++) {
    if (icons[i] === targetIcon) safeSlots.push(i);
  }

  // Build 4 sequential reveal flashes, each flashing `flashCount` random unique tiles
  // (round 1 = 3, round 2 = 4, round 3 = 5, round 4 = 6, round 5 = 7, round 6 = 8).
  const revealBatches: number[][] = [];
  let cursor = 0;
  const cycleOrder = shuffleDeterministic(
    Array.from({ length: 16 }, (_, i) => i),
    rng,
  );
  for (let b = 0; b < 4; b++) {
    const batch: number[] = [];
    for (let k = 0; k < flashCount; k++) {
      batch.push(cycleOrder[(cursor + k) % 16]);
    }
    cursor = (cursor + Math.max(2, flashCount - 1)) % 16;
    revealBatches.push(batch);
  }

  // Guarantee at least 2 safe target tiles appear across the 4 flashes so play is always fair!
  const flat = new Set(revealBatches.flat());
  let revealedTargets = safeSlots.filter((s) => flat.has(s)).length;
  for (const s of safeSlots) {
    if (revealedTargets >= 2) break;
    if (!flat.has(s)) {
      const batch = revealBatches[revealedTargets % 4];
      const replaceIdx = batch.findIndex((id) => icons[id] !== targetIcon);
      if (replaceIdx !== -1) {
        flat.delete(batch[replaceIdx]);
        batch[replaceIdx] = s;
        flat.add(s);
        revealedTargets++;
      }
    }
  }

  return {
    targetIcon,
    icons,
    flashCount,
    revealBatches,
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
