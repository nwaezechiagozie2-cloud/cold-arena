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
  roundDurationMs: number;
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
    roundDurationMs: 45_000,
    weightBps: 10000,
    weightLabel: '1.0x',
    ruleSummary:
      'Fast-paced reverse-rule tapping gauntlet (45s): rules flip mid-tick between HIGHEST, LOWEST, INK COLOR, WORD TEXT, and FREEZE (do NOT tap!). Streaks & speed win bonus points.',
    controlsHint: 'Click / Tap or Keys 1–4 · Hold Still on FREEZE',
    accentHex: '#38BDF8',
  },
  {
    id: 'bottle_chime',
    index: 2,
    title: 'Bottle Chime',
    arenaName: 'Dark Acoustic Broadcast Stage',
    roundDurationMs: 60_000,
    weightBps: 12500,
    weightLabel: '1.25x',
    ruleSummary:
      '3 colored bottles play first, then get covered before the target note rings out. Cycle your empty box — whichever bottle stays in your box when time locks is your choice! Fastest correct wins +1 pt (3 rounds).',
    controlsHint: 'Space / Change Bottle to Cycle (No Confirm Needed)',
    accentHex: '#EAB308',
  },
  {
    id: 'ebb_flow',
    index: 3,
    title: 'Ebb & Flow',
    arenaName: 'Automated Sorting Concourse',
    roundDurationMs: 60_000,
    weightBps: 12500,
    weightLabel: '1.25x',
    ruleSummary:
      'Elimination mode (60s): Cyan follows arrows, Amber follows drift. Miss the right lane before lock and you are eliminated! Last standing wins.',
    controlsHint: 'WASD / Arrows Move to Lane',
    accentHex: '#4ADE80',
  },
  {
    id: 'trapdoor_memory',
    index: 4,
    title: 'Trapdoor Memory',
    arenaName: 'Molten Foundry Containment Pit',
    roundDurationMs: 90_000,
    weightBps: 15000,
    weightLabel: '1.5x',
    ruleSummary:
      'Elimination mode: Every round reshuffles all objects and scales revealed tiles from 3 -> 4 -> 5 -> 6 -> 7 -> 8 across 4 flashes. Sprint to the target square or fall!',
    controlsHint: 'WASD / Arrows Sprint to Target Square',
    accentHex: '#FB923C',
  },
  {
    id: 'hot_potato',
    index: 5,
    title: 'Hot Potato',
    arenaName: 'High-Altitude Rooftop Helipad',
    roundDurationMs: 45_000,
    weightBps: 12500,
    weightLabel: '1.25x',
    ruleSummary:
      'Elimination mode: Seeded carrier gets +10% speed. Collide (dist < 0.78) to pass the bomb before detonation blows you out! Last survivor wins.',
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
  statusTag: string; // e.g., 'LOCKED', 'VOID', 'CARRIER', 'ELIMINATED', 'SAFE'
  hasBomb?: boolean;
  eliminated?: boolean;
  lockedPad?: number | null;
}

export type CircuitRuleMode = 'HIGHEST' | 'LOWEST' | 'INK' | 'WORD' | 'FREEZE';

export interface CircuitTapPadHud {
  index: number;
  value: number;
  word: string;
  inkHex: string;
  inkName: string;
}

export interface CircuitTapHud {
  mode: CircuitRuleMode;
  targetLabel: string;
  targetColorHex: string;
  tickRemainingMs: number;
  tickDurationMs: number;
  flipped: boolean;
  streak: number;
  lastReactionMs: number | null;
  humanChoice: number | null;
  humanResult: 'pending' | 'ok' | 'bad' | 'held' | 'breach';
  validPadIndex: number; // only revealed after human locks or tick resolves
  pads: CircuitTapPadHud[];
}

export interface BottleSelectionHud {
  phase: 'playing_bottles' | 'covering' | 'playing_target' | 'selecting' | 'reveal';
  roundNumber: number; // 1..3
  totalRounds: number; // 3
  bottlesColors: string[];
  bottlesNames: string[];
  selectedIndex: number | null; // null = empty box initially; whichever bottle sits here is your choice!
  selectRemainingMs: number;
  selectWindowMs: number;
  winnerHandle: string | null;
  revealCorrectIndex: number | null;
  targetHz: number;
  seatPicked: boolean[];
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
  intensityFlash?: 'freeze' | 'flip' | 'breach' | 'urgent' | null;
  bottleSelection?: BottleSelectionHud;
  pitchBar?: {
    targetHz: number;
    bottlesHz: number[];
    activeIndex: number; // -1 ref, 0..2 bottle, -2 sprint
  };
  fuseBar?: {
    fuseNumber: number;
    fuseRemainingMs: number;
    carrierSeatIndex: number;
    survivorsLeft: number;
  };
  trapdoorCue?: {
    targetIcon: TrapdoorIcon | null;
    phase: 'reveal' | 'sprint' | 'drop';
    revealBeat: number; // 1..4
    flashCount: number; // 3, 4, 5, 6, 7, 8
    waveNumber: number;
  };
  circuitCue?: CircuitTapHud;
  ebbCue?: {
    mode: 'ARROWS' | 'DRIFT';
    arrowDir: Direction;
    driftDir: Direction;
    intervalMs: number;
    survivorsLeft: number;
  };
}
