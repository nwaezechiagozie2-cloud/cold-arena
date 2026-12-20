import { deriveSeed, deterministicBase58, mulberry32 } from './rng';
import {
  GAME_SPEC_MAP,
  type GameId,
  type Participant,
  type PayoutAllocation,
  type TableRoundAudit,
  type TournamentState,
  type TreasuryLedgerEntry,
} from './types';

const BOT_HANDLES = [
  'KESTREL-04',
  'VECTRA-09',
  'SABLE-12',
  'IRON-07',
  'QUARRY-21',
  'TUNDRA-16',
  'ORBIT-33',
  'SLATE-02',
  'MERIDIAN-8',
  'VALVE-19',
  'COBALT-14',
  'FLINT-27',
  'ANVIL-05',
  'CALDERA-11',
  'BEACON-31',
  'HELIOS-06',
  'RIVET-22',
  'BASALT-18',
  'SPAR-03',
  'PYLON-15',
];

export function applyWeightedScore(rawScore: number, weightBps: number): number {
  return Math.round((rawScore * weightBps) / 10000);
}

/**
 * Pads uneven entrant counts (N % 4 !== 0) up to the next multiple of 4
 * with deterministic AI bots. Supports 4 to 100+ entrants.
 */
export function buildRoster(
  requestedHumans: number,
  seed: number,
  humanWallet: string,
  humanHandle = 'YOU',
): Participant[] {
  const safeCount = Math.max(1, requestedHumans);
  const targetSize = Math.max(4, Math.ceil(safeCount / 4) * 4);
  const rng = mulberry32(deriveSeed(seed, 'roster'));

  const participants: Participant[] = [];

  // Human seat always included first
  participants.push({
    id: 'player-human',
    handle: humanHandle,
    walletAddress: humanWallet,
    isHuman: true,
    isBot: false,
    skillRating: 0.72,
    totalWeightedScore: 0,
    rawScoreTotal: 0,
    earliestFinalSubmitMs: 0,
    globalRank: 1,
    previousRank: 1,
    currentTableId: 1,
    previousTableId: 1,
    seatIndex: 0,
    roundScores: [],
    lastRoundRaw: 0,
    lastRoundWeighted: 0,
    lastRoundRuling: 'READY',
  });

  // Deterministic bots fill every remaining slot
  const botCount = targetSize - 1;
  for (let i = 0; i < botCount; i++) {
    const botNum = i + 1;
    const handle = BOT_HANDLES[i % BOT_HANDLES.length] + (i >= BOT_HANDLES.length ? `-${botNum}` : '');
    const wallet = deterministicBase58(deriveSeed(seed, 'wallet', botNum), 44);
    const skill = Number((0.46 + rng() * 0.44).toFixed(3));
    participants.push({
      id: `bot-${String(botNum).padStart(2, '0')}`,
      handle,
      walletAddress: wallet,
      isHuman: false,
      isBot: true,
      skillRating: skill,
      totalWeightedScore: 0,
      rawScoreTotal: 0,
      earliestFinalSubmitMs: 0,
      globalRank: botNum + 1,
      previousRank: botNum + 1,
      currentTableId: Math.floor(botNum / 4) + 1,
      previousTableId: Math.floor(botNum / 4) + 1,
      seatIndex: botNum % 4,
      roundScores: [],
      lastRoundRaw: 0,
      lastRoundWeighted: 0,
      lastRoundRuling: 'READY',
    });
  }

  return assignSwissTables(participants, false);
}

/**
 * FR-03: Sort globally by (total_weighted_score DESC, earliest_final_submit_ms ASC, id ASC)
 * and slice into 4-player tables (Ranks 1-4 -> Table 01, Ranks 5-8 -> Table 02, ...).
 */
export function assignSwissTables(
  participants: readonly Participant[],
  recordPrevious = true,
): Participant[] {
  const sorted = participants
    .map((p) => ({
      ...p,
      previousRank: recordPrevious ? p.globalRank : p.previousRank,
      previousTableId: recordPrevious ? p.currentTableId : p.previousTableId,
    }))
    .sort((a, b) => {
      if (b.totalWeightedScore !== a.totalWeightedScore) {
        return b.totalWeightedScore - a.totalWeightedScore;
      }
      if (a.earliestFinalSubmitMs !== b.earliestFinalSubmitMs) {
        return a.earliestFinalSubmitMs - b.earliestFinalSubmitMs;
      }
      return a.id.localeCompare(b.id);
    });

  return sorted.map((p, idx) => ({
    ...p,
    globalRank: idx + 1,
    currentTableId: Math.floor(idx / 4) + 1,
    seatIndex: idx % 4,
  }));
}

export function getTableParticipants(
  participants: readonly Participant[],
  tableId: number,
): Participant[] {
  return participants
    .filter((p) => p.currentTableId === tableId)
    .sort((a, b) => a.seatIndex - b.seatIndex);
}

export function getHumanTable(participants: readonly Participant[]): {
  tableId: number;
  seats: Participant[];
} {
  const human = participants.find((p) => p.isHuman) ?? participants[0];
  const tableId = human ? human.currentTableId : 1;
  return {
    tableId,
    seats: getTableParticipants(participants, tableId),
  };
}

/**
 * Simulates an off-screen table deterministically for Swiss re-grouping.
 */
export function simulateOffscreenRoundScore(
  participant: Participant,
  gameId: GameId,
  roundSeed: number,
): { rawDelta: number; submittedAtMs: number; ruling: string } {
  const rng = mulberry32(deriveSeed(roundSeed, gameId, participant.id));
  const skill = participant.skillRating;

  switch (gameId) {
    case 'circuit_breaker': {
      // 8 ticks: +25 valid, -15 breach
      let score = 0;
      let ok = 0;
      for (let t = 0; t < 8; t++) {
        if (rng() < 0.42 + skill * 0.46) {
          score += 25;
          ok++;
        } else {
          score -= 15;
        }
      }
      return {
        rawDelta: score,
        submittedAtMs: Math.round(24000 + rng() * 5600),
        ruling: `${ok}/8 LOCK`,
      };
    }
    case 'bottle_chime': {
      // 4 waves: +10..40 valid, 0 VOID
      let score = 0;
      let hits = 0;
      for (let w = 0; w < 4; w++) {
        if (rng() < 0.35 + skill * 0.5) {
          const delayMs = Math.round((1.0 - skill * 0.65) * 1400 + rng() * 900);
          score += Math.max(10, 40 - Math.floor(delayMs / 100));
          hits++;
        }
      }
      return {
        rawDelta: score,
        submittedAtMs: Math.round(18000 + rng() * 9500),
        ruling: `${hits}/4 MATCH`,
      };
    }
    case 'ebb_flow': {
      // ~12 cues: +20 each
      let score = 0;
      let ok = 0;
      for (let c = 0; c < 11; c++) {
        if (rng() < 0.4 + skill * 0.48) {
          score += 20;
          ok++;
        }
      }
      return {
        rawDelta: score,
        submittedAtMs: Math.round(25000 + rng() * 4800),
        ruling: `${ok}/11 LANE`,
      };
    }
    case 'trapdoor_memory': {
      // 3 waves: +50 survived
      let score = 0;
      let survived = 0;
      for (let w = 0; w < 3; w++) {
        if (rng() < 0.25 + skill * 0.62) {
          score += 50;
          survived++;
        }
      }
      return {
        rawDelta: score,
        submittedAtMs: Math.round(21000 + rng() * 8200),
        ruling: `${survived}/3 SAFE`,
      };
    }
    case 'hot_potato': {
      // 2 fuses: +60 survivor, 0 detonated
      let score = 0;
      let booms = 0;
      for (let f = 0; f < 2; f++) {
        const surviveProb = 0.62 + skill * 0.25;
        if (rng() < surviveProb) {
          score += 60;
        } else {
          booms++;
        }
      }
      return {
        rawDelta: score,
        submittedAtMs: Math.round(29000 + rng() * 900),
        ruling: booms === 0 ? '2/2 SURVIVED' : `${booms} DETONATED`,
      };
    }
  }
}

/**
 * FR-06: Top 3 Treasury Payout (60% / 30% / 10%).
 * Exact ties across rank boundaries split the combined rank shares equally!
 */
export function computeTop3Payouts(
  participants: readonly Participant[],
  potTotalSol: number,
): PayoutAllocation[] {
  const rankShares = [0.6, 0.3, 0.1];
  const sorted = [...participants].sort((a, b) => {
    if (b.totalWeightedScore !== a.totalWeightedScore) {
      return b.totalWeightedScore - a.totalWeightedScore;
    }
    if (a.earliestFinalSubmitMs !== b.earliestFinalSubmitMs) {
      return a.earliestFinalSubmitMs - b.earliestFinalSubmitMs;
    }
    return a.id.localeCompare(b.id);
  });

  if (sorted.length === 0 || potTotalSol <= 0) return [];

  const allocations: PayoutAllocation[] = [];
  let cursor = 0;
  while (cursor < sorted.length && cursor < 3) {
    const score = sorted[cursor].totalWeightedScore;
    const submit = sorted[cursor].earliestFinalSubmitMs;
    let end = cursor + 1;
    // Exact tie requires BOTH weighted score and earliest submit ms to match
    while (
      end < sorted.length &&
      sorted[end].totalWeightedScore === score &&
      sorted[end].earliestFinalSubmitMs === submit
    ) {
      end++;
    }

    let combinedShare = 0;
    for (let r = cursor; r < Math.min(end, 3); r++) {
      combinedShare += rankShares[r];
    }
    if (combinedShare > 0) {
      const groupSize = end - cursor;
      const eachShare = combinedShare / groupSize;
      for (let i = cursor; i < end; i++) {
        allocations.push({
          playerId: sorted[i].id,
          handle: sorted[i].handle,
          walletAddress: sorted[i].walletAddress,
          rank: cursor + 1,
          sharePct: Number((eachShare * 100).toFixed(2)),
          amountSol: Number((potTotalSol * eachShare).toFixed(4)),
        });
      }
    }
    cursor = end;
  }

  return allocations;
}

export function createTournament(params: {
  playlist: GameId[];
  cohortSize: number;
  entryFeeSol: number;
  humanWallet: string;
  humanHandle?: string;
  seed?: number;
  nowMs?: number;
}): TournamentState {
  const nowMs = params.nowMs ?? Date.now();
  const seed = params.seed ?? deriveSeed(nowMs, params.cohortSize, params.playlist.join(','));
  const id = `CRA-${deterministicBase58(seed, 6).toUpperCase()}`;
  const participants = buildRoster(
    params.cohortSize,
    seed,
    params.humanWallet,
    params.humanHandle ?? 'YOU',
  );
  const potTotalSol = Number((participants.length * params.entryFeeSol).toFixed(4));

  const ledger: TreasuryLedgerEntry[] = participants.map((p, idx) => ({
    id: `dep-${id}-${idx}`,
    tournamentId: id,
    playerId: p.id,
    playerHandle: p.handle,
    walletAddress: p.walletAddress,
    direction: 'IN',
    rank: null,
    amountSol: params.entryFeeSol,
    txSignature: deterministicBase58(deriveSeed(seed, 'dep', p.id), 64),
    timestampMs: nowMs + idx * 120,
    note: p.isBot ? 'Entry fee escrowed (bot seat)' : 'Entry fee deposited to TreasuryVault PDA',
  }));

  return {
    id,
    seed,
    status: 'active',
    playlist: [...params.playlist],
    roundIdx: 0,
    activeGameId: params.playlist[0],
    deadlineMs: nowMs + 30_000,
    entryFeeSol: params.entryFeeSol,
    potTotalSol,
    cohortSize: participants.length,
    participants,
    audits: [],
    ledger,
    createdAtMs: nowMs,
  };
}

export function settleTournamentRound(
  tournament: TournamentState,
  humanTableResults: Map<string, { rawDelta: number; submittedAtMs: number; ruling: string; payloadSummary?: string }>,
  nowMs = Date.now(),
): TournamentState {
  const gameId = tournament.activeGameId;
  const spec = GAME_SPEC_MAP[gameId];
  const roundSeed = deriveSeed(tournament.seed, 'round', tournament.roundIdx, gameId);
  const newAudits: TableRoundAudit[] = [];

  const updated = tournament.participants.map((p) => {
    const tableResult = humanTableResults.get(p.id);
    const result = tableResult ?? simulateOffscreenRoundScore(p, gameId, roundSeed);
    const weightedDelta = applyWeightedScore(result.rawDelta, spec.weightBps);

    newAudits.push({
      tournamentId: tournament.id,
      roundIdx: tournament.roundIdx,
      gameId,
      tableId: p.currentTableId,
      playerId: p.id,
      playerHandle: p.handle,
      rawDelta: result.rawDelta,
      weightBps: spec.weightBps,
      weightedDelta,
      submittedAtMs: result.submittedAtMs,
      ruling: result.ruling,
      payloadSummary: tableResult?.payloadSummary ?? `er-commit:${p.currentTableId}`,
    });

    return {
      ...p,
      rawScoreTotal: p.rawScoreTotal + result.rawDelta,
      totalWeightedScore: p.totalWeightedScore + weightedDelta,
      earliestFinalSubmitMs:
        p.earliestFinalSubmitMs === 0
          ? result.submittedAtMs
          : Math.min(p.earliestFinalSubmitMs, result.submittedAtMs),
      roundScores: [...p.roundScores, weightedDelta],
      lastRoundRaw: result.rawDelta,
      lastRoundWeighted: weightedDelta,
      lastRoundRuling: result.ruling,
    };
  });

  const sorted = assignSwissTables(updated, true);
  const isFinalRound = tournament.roundIdx + 1 >= tournament.playlist.length;

  let nextLedger = tournament.ledger;
  let nextStatus = tournament.status;
  if (isFinalRound) {
    nextStatus = 'settled';
    const payouts = computeTop3Payouts(sorted, tournament.potTotalSol);
    const payoutEntries: TreasuryLedgerEntry[] = payouts.map((pay, idx) => ({
      id: `pay-${tournament.id}-${idx}`,
      tournamentId: tournament.id,
      playerId: pay.playerId,
      playerHandle: pay.handle,
      walletAddress: pay.walletAddress,
      direction: 'OUT',
      rank: pay.rank,
      amountSol: pay.amountSol,
      txSignature: deterministicBase58(deriveSeed(tournament.seed, 'payout', pay.playerId), 64),
      timestampMs: nowMs + idx * 90,
      note: `Rank #${pay.rank} payout (${pay.sharePct}% of pot)`,
    }));
    nextLedger = [...tournament.ledger, ...payoutEntries];
  }

  return {
    ...tournament,
    status: nextStatus,
    participants: sorted,
    audits: [...tournament.audits, ...newAudits],
    ledger: nextLedger,
  };
}

export function advanceToNextRound(
  tournament: TournamentState,
  nowMs = Date.now(),
): TournamentState {
  const nextRoundIdx = tournament.roundIdx + 1;
  if (nextRoundIdx >= tournament.playlist.length) {
    return { ...tournament, status: 'settled' };
  }
  return {
    ...tournament,
    roundIdx: nextRoundIdx,
    activeGameId: tournament.playlist[nextRoundIdx],
    deadlineMs: nowMs + 30_000,
  };
}
