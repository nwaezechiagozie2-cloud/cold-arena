export type GameId =
  | 'circuit_breaker'
  | 'bottle_chime'
  | 'ebb_flow'
  | 'trapdoor_memory'
  | 'hot_potato';

export type ScreenState =
  | 'title'
  | 'playing'
  | 'paused'
  | 'settlement_freeze'
  | 'table_shift'
  | 'gameover';

export type Direction = 'NORTH' | 'SOUTH' | 'EAST' | 'WEST';

export type TrapdoorIcon = 'star' | 'gear' | 'padlock' | 'gem' | 'skull';

export type AssetId = 'runner' | 'bomb' | 'crate' | 'tile' | 'bottle';

export const ROUND_DURATION_MS = 30_000;
export const SETTLEMENT_FREEZE_MS = 1_500;
export const TABLE_SHIFT_MS = 2_000;
export const TICK_INTERVAL_MS = 1000 / 30; // 30 Hz MagicBlock ER target tick

export const SEAT_TINTS = [
  { name: 'Blue', hex: '#38BDF8', num: 0x38bdf8, short: 'S1' },
  { name: 'Orange', hex: '#FB923C', num: 0xfb923c, short: 'S2' },
  { name: 'Green', hex: '#4ADE80', num: 0x4ade80, short: 'S3' },
  { name: 'Red', hex: '#F87171', num: 0xf87171, short: 'S4' },
] as const;

export const PALETTE = {
  canvas: '#0C0E12',
  well: '#07080A',
  plate: '#15181F',
  ink: '#ECEFF4',
  muted: '#7E8796',
  lock: '#38BDF8',
  breach: '#EF4444',
  weight: '#EAB308',
} as const;

export interface GameSpec {
  id: GameId;
  index: number;
  title: string;
  arenaName: string;
  weightBps: number;
  weightLabel: string;
  ruleSummary: string;
  controlsHint: string;
  accentHex: string;
}

export const PHASE1_GAMES: readonly GameSpec[] = [
  {
    id: 'circuit_breaker',
    index: 1,
    title: 'Circuit Breaker',
    arenaName: 'High-Voltage Substation Floor',
    weightBps: 10000,
    weightLabel: '1.0x',
    ruleSummary:
      'Every 3.5s flips the rule plate: Highest Value, Ink Color Over Word, or Freeze. Stand on the valid pad at lock (+25) or hold still on Freeze.',
    controlsHint: 'WASD / Arrows Move · Space Lock',
    accentHex: '#38BDF8',
  },
  {
    id: 'bottle_chime',
    index: 2,
    title: 'Bottle Chime',
    arenaName: 'Dark Acoustic Broadcast Stage',
    weightBps: 12500,
    weightLabel: '1.25x',
    ruleSummary:
      'Match the reference chime pitch against the three struck glass bottles. Sprint onto pad 1, 2, or 3 fastest (+40 minus 1 per 100ms).',
    controlsHint: 'WASD / Arrows Move · 1/2/3 Quick Pad · Space Lock',
    accentHex: '#EAB308',
  },
  {
    id: 'ebb_flow',
    index: 3,
    title: 'Ebb & Flow',
    arenaName: 'Automated Sorting Concourse',
    weightBps: 12500,
    weightLabel: '1.25x',
    ruleSummary:
      'Cyan cue follows the arrow heading; Amber cue follows the swarm drift. Enter the matching lane bay before lock (+20). Speed accelerates from 3.0s to 1.4s.',
    controlsHint: 'WASD / Arrows Move to Lane',
    accentHex: '#4ADE80',
  },
  {
    id: 'trapdoor_memory',
    index: 4,
    title: 'Trapdoor Memory',
    arenaName: 'Molten Foundry Containment Pit',
    weightBps: 15000,
    weightLabel: '1.5x',
    ruleSummary:
      '3s Reveal target icon across 16 hatches, 3s Hide & visible kinetic tile swaps, then sprint to a safe target tile before non-targets hinge open (+50/wave).',
    controlsHint: 'WASD / Arrows Sprint to Target Tile',
    accentHex: '#FB923C',
  },
  {
    id: 'hot_potato',
    index: 5,
    title: 'Hot Potato',
    arenaName: 'High-Altitude Rooftop Helipad',
    weightBps: 12500,
    weightLabel: '1.25x',
    ruleSummary:
      'Seeded bomb carrier gets +10% speed. Collide (dist < 0.78) to pass the bomb (0.6s tag-back cooldown). Two 15s fuses: survivors +60, carrier 0.',
    controlsHint: 'WASD / Arrows Move · Space Burst Step',
    accentHex: '#F87171',
  },
] as const;

export const GAME_SPEC_MAP: Record<GameId, GameSpec> = PHASE1_GAMES.reduce(
  (acc, g) => {
    acc[g.id] = g;
    return acc;
  },
  {} as Record<GameId, GameSpec>,
);

export interface Participant {
  id: string;
  handle: string;
  walletAddress: string;
  isHuman: boolean;
  isBot: boolean;
  skillRating: number; // deterministic bot calibration 0.45..0.92
  totalWeightedScore: number;
  rawScoreTotal: number;
  earliestFinalSubmitMs: number;
  globalRank: number;
  previousRank: number;
  currentTableId: number; // 1-indexed
  previousTableId: number;
  seatIndex: number; // 0..3
  roundScores: number[];
  lastRoundRaw: number;
  lastRoundWeighted: number;
  lastRoundRuling: string;
}

export interface TableRoundAudit {
  tournamentId: string;
  roundIdx: number;
  gameId: GameId;
  tableId: number;
  playerId: string;
  playerHandle: string;
  rawDelta: number;
  weightBps: number;
  weightedDelta: number;
  submittedAtMs: number;
  ruling: string;
  payloadSummary: string;
}

export interface TreasuryLedgerEntry {
  id: string;
  tournamentId: string;
  playerId: string;
  playerHandle: string;
  walletAddress: string;
  direction: 'IN' | 'OUT';
  rank: number | null;
  amountSol: number;
  txSignature: string;
  timestampMs: number;
  note: string;
}

export interface TournamentState {
  id: string;
  seed: number;
  status: 'lobby' | 'active' | 'settled' | 'canceled';
  playlist: GameId[];
  roundIdx: number;
  activeGameId: GameId;
  deadlineMs: number;
  entryFeeSol: number;
  potTotalSol: number;
  cohortSize: number;
  participants: Participant[];
  audits: TableRoundAudit[];
  ledger: TreasuryLedgerEntry[];
  createdAtMs: number;
}

export interface PayoutAllocation {
  playerId: string;
  handle: string;
  walletAddress: string;
  rank: number;
  sharePct: number;
  amountSol: number;
}

export interface LiveSeatHud {
  id: string;
  handle: string;
  seatIndex: number;
  tintHex: string;
  isHuman: boolean;
  isBot: boolean;
  roundRaw: number;
  totalWeighted: number;
  globalRank: number;
  statusTag: string; // e.g., 'LOCKED', 'VOID', 'CARRIER', 'DROPPED', 'SAFE'
  hasBomb?: boolean;
  lockedPad?: number | null;
}

export interface ArenaHudSnapshot {
  gameId: GameId;
  timeRemainingMs: number;
  phaseLabel: string;
  cueTitle: string;
  cueDetail: string;
  cueAccentHex: string;
  waveIndex: number;
  waveTotal: number;
  waveProgress: number; // 0..1
  seats: LiveSeatHud[];
  bannerFlash: { text: string; tone: 'ok' | 'bad' | 'info' | 'warn'; id: number } | null;
  pitchBar?: {
    targetHz: number;
    bottlesHz: number[];
    activeIndex: number; // -1 ref, 0..2 bottle, -2 sprint
  };
  fuseBar?: {
    fuseNumber: number;
    fuseRemainingMs: number;
    carrierSeatIndex: number;
  };
  trapdoorCue?: {
    targetIcon: TrapdoorIcon;
    phase: 'reveal' | 'hide' | 'swap' | 'sprint' | 'drop';
  };
  circuitCue?: {
    mode: 'HIGHEST' | 'INK' | 'FREEZE';
    targetLabel: string;
    targetColorHex: string;
    tickRemainingMs: number;
  };
  ebbCue?: {
    mode: 'ARROWS' | 'DRIFT';
    arrowDir: Direction;
    driftDir: Direction;
    intervalMs: number;
  };
}
