import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyWeightedScore,
  assignSwissTables,
  buildRoster,
  computeTop3Payouts,
  createTournament,
  settleTournamentRound,
} from './swiss';
import {
  BOMB_TAG_COOLDOWN_MS,
  canTransferBomb,
  clampToArena,
  generateBottleWave,
  generateCircuitTick,
  generateEbbCue,
  generateTrapdoorWave,
  makeCrateAabb,
  resolveCircleAabb,
  scoreBottleMatch,
  scoreCircuitTick,
  seededInitialCarrier,
} from './physics';

test('buildRoster pads uneven cohorts to multiples of 4 deterministically', () => {
  const r1 = buildRoster(1, 1337, 'DemoWallet1111111111111111111111111111111111');
  assert.equal(r1.length, 4);
  assert.equal(r1.filter((p) => p.isBot).length, 3);

  const r5 = buildRoster(5, 1337, 'DemoWallet1111111111111111111111111111111111');
  assert.equal(r5.length, 8);
  assert.equal(r5.filter((p) => p.isBot).length, 7);

  const r12 = buildRoster(12, 9999, 'DemoWallet1111111111111111111111111111111111');
  assert.equal(r12.length, 12);
});

test('applyWeightedScore scales raw scores by weight_bps', () => {
  assert.equal(applyWeightedScore(100, 10000), 100);
  assert.equal(applyWeightedScore(40, 12500), 50);
  assert.equal(applyWeightedScore(100, 15000), 150);
  assert.equal(applyWeightedScore(-15, 10000), -15);
});

test('assignSwissTables sorts by weighted score DESC then earliest submit ASC', () => {
  const roster = buildRoster(8, 42, 'HumanWallet11111111111111111111111111111111');
  roster[0].totalWeightedScore = 100;
  roster[0].earliestFinalSubmitMs = 20000;
  roster[1].totalWeightedScore = 100;
  roster[1].earliestFinalSubmitMs = 15000; // wins tie-breaker!
  roster[2].totalWeightedScore = 250;
  roster[2].earliestFinalSubmitMs = 25000;
  roster[3].totalWeightedScore = 180;
  roster[3].earliestFinalSubmitMs = 21000;
  roster[4].totalWeightedScore = 140;
  roster[4].earliestFinalSubmitMs = 19000;

  const sorted = assignSwissTables(roster, true);
  assert.equal(sorted[0].totalWeightedScore, 250);
  assert.equal(sorted[0].currentTableId, 1);
  assert.equal(sorted[1].totalWeightedScore, 180);
  assert.equal(sorted[2].totalWeightedScore, 140);
  assert.equal(sorted[3].id, roster[1].id); // earlier submit takes seat 4 of Table 1
  assert.equal(sorted[3].currentTableId, 1);
  assert.equal(sorted[4].id, roster[0].id); // later submit moves to Table 2
  assert.equal(sorted[4].currentTableId, 2);
});

test('computeTop3Payouts splits 60/30/10 and splits ties equally', () => {
  const roster = buildRoster(4, 7, 'Wallet1');
  roster[0].totalWeightedScore = 300;
  roster[0].earliestFinalSubmitMs = 12000;
  roster[1].totalWeightedScore = 200;
  roster[1].earliestFinalSubmitMs = 14000;
  roster[2].totalWeightedScore = 100;
  roster[2].earliestFinalSubmitMs = 15000;
  roster[3].totalWeightedScore = 50;
  roster[3].earliestFinalSubmitMs = 16000;

  const clean = computeTop3Payouts(roster, 10);
  assert.equal(clean.length, 3);
  assert.equal(clean[0].amountSol, 6);
  assert.equal(clean[1].amountSol, 3);
  assert.equal(clean[2].amountSol, 1);

  // Tie for 1st & 2nd splits 60% + 30% = 90% => 45% each
  roster[1].totalWeightedScore = 300;
  roster[1].earliestFinalSubmitMs = 12000;
  const tied = computeTop3Payouts(roster, 10);
  assert.equal(tied[0].amountSol, 4.5);
  assert.equal(tied[1].amountSol, 4.5);
  assert.equal(tied[2].amountSol, 1);
});

test('resolveCircleAabb keeps runners outside crate footprint', () => {
  const crate = makeCrateAabb(0, 0, 1.0);
  const pos = { x: 0.6, z: 0.0 };
  const hit = resolveCircleAabb(pos, 0.35, crate);
  assert.equal(hit, true);
  assert.ok(pos.x >= 0.849);
  clampToArena(pos, 5, 5, 0.35);
  assert.ok(pos.x <= 4.65);
});

test('Circuit Breaker, Bottle Chime, Ebb & Flow, Trapdoor Memory, and Hot Potato are deterministic', () => {
  const cb1 = generateCircuitTick(500, 0, 0);
  const cb2 = generateCircuitTick(500, 0, 0);
  assert.deepEqual(cb1, cb2);
  assert.equal(cb1.durationMs, 3200);
  const cbLate = generateCircuitTick(500, 12, 42000);
  assert.equal(cbLate.durationMs, 1750);
  const fastOk = scoreCircuitTick(cb1, cb1.validPadIndex, false, 100, 0, false);
  assert.ok(fastOk.delta >= 40);
  assert.equal(fastOk.nextStreak, 1);
  assert.equal(scoreCircuitTick(cb1, (cb1.validPadIndex + 1) % 4, false, 500, 3, false).delta, -20);
  assert.equal(scoreCircuitTick(cb1, (cb1.validPadIndex + 1) % 4, false, 500, 3, false).nextStreak, 0);
  assert.equal(scoreCircuitTick({ ...cb1, mode: 'FREEZE', validPadIndex: -1 }, 0, true, 200, 2, false).delta, -25);
  assert.equal(scoreCircuitTick({ ...cb1, mode: 'FREEZE', validPadIndex: -1 }, -1, false, 0, 2, false).delta, 35);

  const bc = generateBottleWave(777, 1);
  assert.equal(bc.bottlesHz[bc.correctIndex], bc.targetHz);
  assert.equal(scoreBottleMatch(true, 0).delta, 40);
  assert.equal(scoreBottleMatch(true, 1000).delta, 30);
  assert.equal(scoreBottleMatch(true, 9000).delta, 10);
  assert.equal(scoreBottleMatch(false, 100).delta, 0);

  const ef = generateEbbCue(888, 0, 0);
  assert.equal(ef.intervalMs, 3800);
  const efLate = generateEbbCue(888, 5, 56000);
  assert.equal(efLate.intervalMs, 1800);

  // Trapdoor Memory scales 3 -> 4 -> 5 -> 6 -> 7 -> 8 and reshuffles positions each round!
  const tm0 = generateTrapdoorWave(999, 0);
  assert.equal(tm0.icons.length, 16);
  assert.equal(tm0.safeSlots.length, 4);
  assert.equal(tm0.revealBatches.length, 4);
  assert.equal(tm0.flashCount, 3);
  assert.equal(tm0.revealBatches[0].length, 3);
  const revealedFlat = new Set(tm0.revealBatches.flat());
  assert.ok(tm0.safeSlots.filter((s) => revealedFlat.has(s)).length >= 2);
  for (const s of tm0.safeSlots) {
    assert.equal(tm0.icons[s], tm0.targetIcon);
  }

  let prev = tm0.icons;
  for (let w = 1; w <= 5; w++) {
    const tmW = generateTrapdoorWave(999, w, prev);
    assert.equal(tmW.flashCount, 3 + w);
    assert.equal(tmW.revealBatches[0].length, 3 + w);
    const sameCount = tmW.icons.filter((ic, idx) => ic === prev[idx]).length;
    assert.ok(sameCount <= 6, `Wave ${w} should move objects (sameCount=${sameCount})`);
    prev = tmW.icons;
  }

  assert.equal(seededInitialCarrier(123, 0), seededInitialCarrier(123, 0));
  assert.equal(canTransferBomb({ x: 0, z: 0 }, { x: 0.5, z: 0 }, 0), true);
  assert.equal(canTransferBomb({ x: 0, z: 0 }, { x: 0.5, z: 0 }, BOMB_TAG_COOLDOWN_MS), false);
  assert.equal(canTransferBomb({ x: 0, z: 0 }, { x: 1.5, z: 0 }, 0), false);
});

test('full tournament settlement writes IN and OUT treasury ledger entries', () => {
  const t0 = createTournament({
    playlist: ['circuit_breaker', 'hot_potato'],
    cohortSize: 8,
    entryFeeSol: 0.5,
    humanWallet: 'HumanWallet11111111111111111111111111111111',
    seed: 2026,
    nowMs: 1000,
  });
  assert.equal(t0.participants.length, 8);
  assert.equal(t0.potTotalSol, 4);
  assert.equal(t0.ledger.filter((e) => e.direction === 'IN').length, 8);

  const t1 = settleTournamentRound(
    t0,
    new Map([['player-human', { rawDelta: 150, submittedAtMs: 18000, ruling: '7/8 LOCK' }]]),
    31000,
  );
  assert.equal(t1.status, 'active');

  const t2 = settleTournamentRound(
    { ...t1, roundIdx: 1, activeGameId: 'hot_potato' },
    new Map([['player-human', { rawDelta: 120, submittedAtMs: 29000, ruling: '2/2 SURVIVED' }]]),
    62000,
  );
  assert.equal(t2.status, 'settled');
  const outs = t2.ledger.filter((e) => e.direction === 'OUT');
  assert.ok(outs.length >= 3);
  const totalPaid = outs.reduce((s, e) => s + e.amountSol, 0);
  assert.ok(Math.abs(totalPaid - 4) < 0.01);
});
