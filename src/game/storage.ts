import type { GameId, PayoutAllocation, TreasuryLedgerEntry } from './types';

const STORAGE_KEY = 'cold_room_arbitration_history_v1';

export interface SavedTournamentRecord {
  id: string;
  completedAtMs: number;
  cohortSize: number;
  playlist: GameId[];
  entryFeeSol: number;
  potTotalSol: number;
  humanRank: number;
  humanWeightedScore: number;
  payouts: PayoutAllocation[];
  ledgerCount: number;
  sampleLedger: TreasuryLedgerEntry[];
}

export function loadSavedHistory(): SavedTournamentRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function saveTournamentRecord(record: SavedTournamentRecord): SavedTournamentRecord[] {
  try {
    const existing = loadSavedHistory().filter((r) => r.id !== record.id);
    const next = [record, ...existing].slice(0, 12);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [record];
  }
}
