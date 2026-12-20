import { ArrowRight } from 'lucide-react';
import { GAME_SPEC_MAP, type Participant, type ScreenState } from '../game/types';

interface RoundTransitionOverlayProps {
  phase: Extract<ScreenState, 'settlement_freeze' | 'table_shift'>;
  roundIdx: number;
  totalRounds: number;
  completedGameId: keyof typeof GAME_SPEC_MAP;
  nextGameId: keyof typeof GAME_SPEC_MAP | null;
  participants: Participant[];
}

export function RoundTransitionOverlay({
  phase,
  roundIdx,
  totalRounds,
  completedGameId,
  nextGameId,
  participants,
}: RoundTransitionOverlayProps) {
  const completedSpec = GAME_SPEC_MAP[completedGameId];
  const nextSpec = nextGameId ? GAME_SPEC_MAP[nextGameId] : null;
  const human = participants.find((p) => p.isHuman) ?? participants[0];
  const top4 = participants.slice(0, 4);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#07080A]/80 p-4">
      <div className="w-full max-w-xl bg-[#0C0E12] border border-[#2C3342] p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-[#232834] pb-3">
          <div>
            <div className="font-mono-tab text-[11px] text-[#EAB308]">
              {phase === 'settlement_freeze'
                ? `ROUND ${roundIdx + 1}/${totalRounds} SETTLEMENT FREEZE`
                : 'SWISS TABLE RE-GROUPING'}
            </div>
            <h2 className="font-display text-3xl font-bold text-[#ECEFF4] tracking-wide mt-0.5">
              {phase === 'settlement_freeze'
                ? `${completedSpec.title} Locked`
                : nextSpec
                  ? `Next: ${nextSpec.title}`
                  : 'Final Settlement'}
            </h2>
          </div>
          <div className="text-right font-mono-tab">
            <div className="text-[10px] text-[#7E8796]">MULTIPLIER</div>
            <div className="text-lg font-bold text-[#EAB308]">{completedSpec.weightLabel}</div>
          </div>
        </div>

        {/* Human delta & Swiss shift summary */}
        {human && (
          <div className="grid grid-cols-3 gap-3">
            <div className="cold-well p-3">
              <div className="text-[10px] text-[#7E8796]">ROUND WEIGHTED</div>
              <div className="font-mono-tab text-xl font-bold text-[#4ADE80] mt-1">
                {human.lastRoundWeighted >= 0 ? `+${human.lastRoundWeighted}` : human.lastRoundWeighted}
              </div>
              <div className="font-mono-tab text-[10px] text-[#7E8796]">
                Raw {human.lastRoundRaw}
              </div>
            </div>
            <div className="cold-well p-3">
              <div className="text-[10px] text-[#7E8796]">GLOBAL RANK</div>
              <div className="font-mono-tab text-xl font-bold text-[#ECEFF4] mt-1 flex items-center gap-1.5">
                <span className="text-[#7E8796] text-base">#{human.previousRank}</span>
                <ArrowRight className="w-4 h-4 text-[#38BDF8]" />
                <span>#{human.globalRank}</span>
              </div>
              <div className="font-mono-tab text-[10px] text-[#7E8796]">
                of {participants.length}
              </div>
            </div>
            <div className="cold-well p-3">
              <div className="text-[10px] text-[#7E8796]">ASSIGNED TABLE</div>
              <div className="font-mono-tab text-xl font-bold text-[#38BDF8] mt-1">
                T{String(human.currentTableId).padStart(2, '0')}
              </div>
              <div className="font-mono-tab text-[10px] text-[#7E8796]">
                Seat S{human.seatIndex + 1}
              </div>
            </div>
          </div>
        )}

        {/* Current Global Leaders */}
        <div>
          <div className="text-[11px] text-[#7E8796] mb-2">Table 01 Standings (Top 4)</div>
          <div className="divide-y divide-[#1D222D] border border-[#232834] bg-[#15181F]">
            {top4.map((p) => (
              <div
                key={p.id}
                className="px-3 py-2 flex items-center justify-between font-mono-tab text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-[#EAB308] w-6">#{p.globalRank}</span>
                  <span className={p.isHuman ? 'text-[#38BDF8] font-bold' : 'text-[#ECEFF4]'}>
                    {p.handle}
                  </span>
                </div>
                <span className="text-[#7E8796]">{p.lastRoundRuling}</span>
                <span className="text-[#ECEFF4] font-semibold">{p.totalWeightedScore} pts</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
