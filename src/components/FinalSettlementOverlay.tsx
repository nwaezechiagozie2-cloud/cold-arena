import { useState } from 'react';
import { Award, Play, RotateCcw } from 'lucide-react';
import { shortenWallet } from '../game/rng';
import { computeTop3Payouts } from '../game/swiss';
import { GAME_SPEC_MAP, type TournamentState } from '../game/types';

interface FinalSettlementOverlayProps {
  tournament: TournamentState;
  onPlayAgain: () => void;
  onReturnLobby: () => void;
}

export function FinalSettlementOverlay({
  tournament,
  onPlayAgain,
  onReturnLobby,
}: FinalSettlementOverlayProps) {
  const [tab, setTab] = useState<'standings' | 'ledger' | 'audit'>('standings');
  const payouts = computeTop3Payouts(tournament.participants, tournament.potTotalSol);
  const human = tournament.participants.find((p) => p.isHuman);
  const humanPayout = payouts.find((p) => p.playerId === human?.id);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#07080A]/92 p-3 sm:p-6 overflow-y-auto">
      <div className="w-full max-w-4xl bg-[#0C0E12] border border-[#2C3342] my-auto flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-5 border-b border-[#232834] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="font-mono-tab text-[11px] text-[#EAB308]">
              {tournament.id} · Simulated Local Settlement · 60/30/10 Ledger
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#ECEFF4] tracking-wide mt-0.5">
              {human && human.globalRank <= 3
                ? `Top 3 Finish — Rank #${human.globalRank}`
                : `Tournament Complete — Rank #${human?.globalRank ?? '-'}`}
            </h2>
          </div>
          <div className="cold-well px-4 py-2 text-right">
            <div className="text-[10px] text-[#7E8796]">
              {humanPayout ? 'YOUR PAYOUT' : 'TOTAL POT'}
            </div>
            <div className="font-mono-tab text-2xl font-bold text-[#EAB308]">
              {(humanPayout ? humanPayout.amountSol : tournament.potTotalSol).toFixed(3)} SOL
            </div>
          </div>
        </div>

        {/* Top 3 Payout Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-4 border-b border-[#232834] bg-[#101319]">
          {payouts.slice(0, 3).map((pay) => (
            <div
              key={pay.playerId}
              className="cold-plate px-3.5 py-2.5 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Award
                    className={`w-4 h-4 shrink-0 ${
                      pay.rank === 1
                        ? 'text-[#EAB308]'
                        : pay.rank === 2
                          ? 'text-[#CBD5E1]'
                          : 'text-[#FB923C]'
                    }`}
                  />
                  <span className="font-mono-tab text-xs text-[#7E8796]">
                    #{pay.rank} · {pay.sharePct}%
                  </span>
                </div>
                <div className="text-sm font-bold text-[#ECEFF4] truncate mt-0.5">
                  {pay.handle}
                </div>
              </div>
              <div className="font-mono-tab text-base font-bold text-[#4ADE80] shrink-0">
                {pay.amountSol.toFixed(3)} SOL
              </div>
            </div>
          ))}
        </div>

        {/* Tab Bar */}
        <div className="px-4 pt-3 flex items-center gap-2 border-b border-[#232834]">
          {(
            [
              ['standings', `Global Standings (${tournament.participants.length})`],
              ['ledger', `Treasury Ledger (${tournament.ledger.length})`],
              ['audit', `Round Audit (${tournament.audits.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                tab === id
                  ? 'border-[#38BDF8] text-[#ECEFF4]'
                  : 'border-transparent text-[#7E8796] hover:text-[#ECEFF4]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 min-h-[200px]">
          {tab === 'standings' && (
            <table className="w-full text-left border-collapse font-mono-tab text-xs">
              <thead>
                <tr className="text-[#7E8796] border-b border-[#232834]">
                  <th className="py-2 pr-2">Rank</th>
                  <th className="py-2 px-2">Player</th>
                  <th className="py-2 px-2">Table</th>
                  <th className="py-2 px-2 text-right">Raw</th>
                  <th className="py-2 px-2 text-right">Weighted</th>
                  <th className="py-2 pl-2 text-right">Fastest Submit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A1E28]">
                {tournament.participants.map((p) => (
                  <tr key={p.id} className={p.isHuman ? 'bg-[#13202E]' : ''}>
                    <td className="py-2 pr-2 text-[#EAB308] font-bold">#{p.globalRank}</td>
                    <td className="py-2 px-2 text-[#ECEFF4] font-semibold">
                      {p.handle}{' '}
                      <span className="text-[#7E8796] font-normal">
                        {p.isBot ? '(bot)' : '(you)'}
                      </span>
                    </td>
                    <td className="py-2 px-2 text-[#7E8796]">
                      T{String(p.currentTableId).padStart(2, '0')}
                    </td>
                    <td className="py-2 px-2 text-right text-[#7E8796]">{p.rawScoreTotal}</td>
                    <td className="py-2 px-2 text-right text-[#ECEFF4] font-bold">
                      {p.totalWeightedScore}
                    </td>
                    <td className="py-2 pl-2 text-right text-[#7E8796]">
                      {(p.earliestFinalSubmitMs / 1000).toFixed(2)}s
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'ledger' && (
            <table className="w-full text-left border-collapse font-mono-tab text-xs">
              <thead>
                <tr className="text-[#7E8796] border-b border-[#232834]">
                  <th className="py-2 pr-2">Dir</th>
                  <th className="py-2 px-2">Handle</th>
                  <th className="py-2 px-2">Wallet</th>
                  <th className="py-2 px-2 text-right">Amount</th>
                  <th className="py-2 pl-2 text-right">Signature</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A1E28]">
                {tournament.ledger.map((e) => (
                  <tr key={e.id}>
                    <td
                      className={`py-2 pr-2 font-bold ${
                        e.direction === 'OUT' ? 'text-[#4ADE80]' : 'text-[#38BDF8]'
                      }`}
                    >
                      {e.direction}
                    </td>
                    <td className="py-2 px-2 text-[#ECEFF4]">{e.playerHandle}</td>
                    <td className="py-2 px-2 text-[#7E8796]">{shortenWallet(e.walletAddress)}</td>
                    <td className="py-2 px-2 text-right text-[#EAB308]">
                      {e.amountSol.toFixed(3)} SOL
                    </td>
                    <td className="py-2 pl-2 text-right text-[#7E8796]">
                      {shortenWallet(e.txSignature)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'audit' && (
            <table className="w-full text-left border-collapse font-mono-tab text-xs">
              <thead>
                <tr className="text-[#7E8796] border-b border-[#232834]">
                  <th className="py-2 pr-2">Round</th>
                  <th className="py-2 px-2">Arena</th>
                  <th className="py-2 px-2">Player</th>
                  <th className="py-2 px-2">Ruling</th>
                  <th className="py-2 pl-2 text-right">Weighted Δ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A1E28]">
                {tournament.audits.map((a, idx) => (
                  <tr key={`${a.roundIdx}-${a.playerId}-${idx}`}>
                    <td className="py-2 pr-2 text-[#7E8796]">R{a.roundIdx + 1}</td>
                    <td className="py-2 px-2 text-[#ECEFF4]">{GAME_SPEC_MAP[a.gameId].title}</td>
                    <td className="py-2 px-2 text-[#7E8796]">{a.playerHandle}</td>
                    <td className="py-2 px-2 text-[#38BDF8]">{a.ruling}</td>
                    <td
                      className={`py-2 pl-2 text-right font-bold ${
                        a.weightedDelta > 0
                          ? 'text-[#4ADE80]'
                          : a.weightedDelta < 0
                            ? 'text-[#F87171]'
                            : 'text-[#7E8796]'
                      }`}
                    >
                      {a.weightedDelta >= 0 ? `+${a.weightedDelta}` : a.weightedDelta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-[#232834] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onReturnLobby}
            className="px-4 py-2.5 bg-[#15181F] border border-[#2C3342] text-sm font-medium text-[#ECEFF4] hover:border-[#7E8796] flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Return to Lobby
          </button>
          <button
            type="button"
            data-start="true"
            onClick={onPlayAgain}
            className="px-5 py-2.5 bg-[#38BDF8] hover:bg-[#56C8FA] text-[#07080A] font-display text-lg font-bold tracking-wider uppercase flex items-center gap-2 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            New Tournament
          </button>
        </div>
      </div>
    </div>
  );
}
