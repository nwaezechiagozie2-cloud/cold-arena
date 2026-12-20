import { useState } from 'react';
import { History, Play, ShieldCheck, Wallet } from 'lucide-react';
import { shortenWallet } from '../game/rng';
import type { SavedTournamentRecord } from '../game/storage';
import { PHASE1_GAMES, type GameId } from '../game/types';
import { ArenaEmblem } from './Icons';

interface TitleLobbyOverlayProps {
  walletConnected: boolean;
  walletAddress: string;
  onToggleWallet: () => void;
  cohortSize: number;
  onChangeCohort: (n: number) => void;
  entryFeeSol: number;
  onChangeEntryFee: (sol: number) => void;
  selectedPlaylist: GameId[];
  onToggleGame: (id: GameId) => void;
  previewGameId: GameId;
  onPreviewGame: (id: GameId) => void;
  onStartTournament: () => void;
  onStartSingleArena: (id: GameId) => void;
  history: SavedTournamentRecord[];
}

export function TitleLobbyOverlay({
  walletConnected,
  walletAddress,
  onToggleWallet,
  cohortSize,
  onChangeCohort,
  entryFeeSol,
  onChangeEntryFee,
  selectedPlaylist,
  onToggleGame,
  previewGameId,
  onPreviewGame,
  onStartTournament,
  onStartSingleArena,
  history,
}: TitleLobbyOverlayProps) {
  const [showHistory, setShowHistory] = useState(false);

  const paddedSeats = Math.max(4, Math.ceil(cohortSize / 4) * 4);
  const botFill = paddedSeats - 1;
  const potSol = Number((paddedSeats * entryFeeSol).toFixed(2));
  const tableCount = paddedSeats / 4;

  return (
    <div className="fixed inset-0 z-20 flex flex-col lg:flex-row pointer-events-none">
      {/* Left Matte Control Console (opaque #0C0E12, zero backdrop-blur) */}
      <aside className="pointer-events-auto w-full lg:w-[460px] xl:w-[490px] h-full overflow-y-auto bg-[#0C0E12] border-r border-[#232834] flex flex-col justify-between p-5 lg:p-6">
        <div className="space-y-5">
          {/* Emblem & Title Lockup */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <ArenaEmblem className="w-9 h-9 shrink-0" />
              <div>
                <h1 className="font-display text-3xl font-bold tracking-wide leading-none text-[#ECEFF4]">
                  COLD-ROOM ARBITRATION
                </h1>
                <p className="mt-1 text-xs text-[#7E8796]">
                  2.5D Aerial Swiss Tournament · Solana Treasury · Zero RNG
                </p>
              </div>
            </div>
          </div>

          {/* Wallet / Treasury Bar */}
          <div className="cold-plate p-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] text-[#7E8796] tracking-wide">
                {walletConnected ? 'Devnet Wallet Ready' : 'Guest Practice Wallet'}
              </div>
              <div className="font-mono-tab text-xs text-[#ECEFF4] truncate mt-0.5">
                {shortenWallet(walletAddress)}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleWallet}
              className="px-3 py-1.5 text-xs font-medium bg-[#07080A] border border-[#2C3342] text-[#ECEFF4] hover:border-[#38BDF8] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5 text-[#38BDF8]" />
              {walletConnected ? 'Connected' : 'Connect'}
            </button>
          </div>

          {/* Cohort & Entry Fee Controls */}
          <div className="grid grid-cols-2 gap-3">
            <div className="cold-plate p-3">
              <div className="text-[11px] text-[#7E8796] mb-2">Cohort Size</div>
              <div className="grid grid-cols-4 gap-1">
                {[4, 8, 12, 16].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onChangeCohort(n)}
                    className={`py-1.5 font-mono-tab text-xs font-semibold border transition-colors cursor-pointer ${
                      cohortSize === n
                        ? 'bg-[#38BDF8] border-[#38BDF8] text-[#07080A]'
                        : 'bg-[#07080A] border-[#252A36] text-[#ECEFF4] hover:border-[#7E8796]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div className="mt-2 font-mono-tab text-[11px] text-[#7E8796]">
                {tableCount} {tableCount === 1 ? 'Table' : 'Tables'} · {botFill} Bots
              </div>
            </div>

            <div className="cold-plate p-3">
              <div className="text-[11px] text-[#7E8796] mb-2">Entry Fee (SOL)</div>
              <div className="grid grid-cols-3 gap-1">
                {[0.25, 0.5, 1.0].map((fee) => (
                  <button
                    key={fee}
                    type="button"
                    onClick={() => onChangeEntryFee(fee)}
                    className={`py-1.5 font-mono-tab text-xs font-semibold border transition-colors cursor-pointer ${
                      entryFeeSol === fee
                        ? 'bg-[#EAB308] border-[#EAB308] text-[#07080A]'
                        : 'bg-[#07080A] border-[#252A36] text-[#ECEFF4] hover:border-[#7E8796]'
                    }`}
                  >
                    {fee}
                  </button>
                ))}
              </div>
              <div className="mt-2 font-mono-tab text-[11px] text-[#EAB308]">
                Pot {potSol} SOL · 60/30/10
              </div>
            </div>
          </div>

          {/* Playlist Selector */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xs font-semibold text-[#ECEFF4] tracking-wide">
                Arena Playlist ({selectedPlaylist.length}/5)
              </h2>
              <span className="text-[11px] text-[#7E8796]">30s per round · View to preview</span>
            </div>
            <div className="space-y-1.5">
              {PHASE1_GAMES.map((g) => {
                const included = selectedPlaylist.includes(g.id);
                const isPreview = previewGameId === g.id;
                return (
                  <div
                    key={g.id}
                    className={`border px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                      isPreview
                        ? 'bg-[#181D27] border-[#38BDF8]'
                        : 'bg-[#15181F] border-[#232834] hover:border-[#394152]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleGame(g.id)}
                      className="flex items-center gap-2.5 min-w-0 text-left flex-1 cursor-pointer"
                      aria-label={`Toggle ${g.title} in playlist`}
                      aria-pressed={included}
                    >
                      <span
                        className={`w-4 h-4 shrink-0 border flex items-center justify-center text-[10px] font-bold ${
                          included
                            ? 'bg-[#38BDF8] border-[#38BDF8] text-[#07080A]'
                            : 'bg-[#07080A] border-[#3B4354] text-transparent'
                        }`}
                      >
                        ✓
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-tab text-[11px] text-[#7E8796]">
                            0{g.index}
                          </span>
                          <span className="text-sm font-semibold text-[#ECEFF4] truncate">
                            {g.title}
                          </span>
                          <span className="font-mono-tab text-[11px] text-[#EAB308] shrink-0">
                            {g.weightLabel}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#7E8796] truncate">{g.arenaName}</div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onPreviewGame(g.id)}
                        className="px-2 py-1 text-[11px] bg-[#07080A] border border-[#252A36] text-[#ECEFF4] hover:border-[#38BDF8] cursor-pointer whitespace-nowrap"
                      >
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartSingleArena(g.id)}
                        className="px-2 py-1 text-[11px] bg-[#07080A] border border-[#252A36] text-[#38BDF8] hover:bg-[#38BDF8] hover:text-[#07080A] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Play
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Past Settlements Toggle */}
          {history.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setShowHistory((s) => !s)}
                className="w-full py-2 px-3 bg-[#15181F] border border-[#232834] text-xs text-[#7E8796] hover:text-[#ECEFF4] flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <History className="w-3.5 h-3.5" />
                  Saved Treasury Settlements ({history.length})
                </span>
                <span>{showHistory ? 'Hide' : 'Show'}</span>
              </button>
              {showHistory && (
                <div className="mt-1.5 border border-[#232834] bg-[#07080A] divide-y divide-[#1A1F29] max-h-40 overflow-y-auto">
                  {history.map((h) => (
                    <div
                      key={h.id}
                      className="px-3 py-2 flex items-center justify-between text-[11px] font-mono-tab"
                    >
                      <span className="text-[#ECEFF4]">{h.id}</span>
                      <span className="text-[#7E8796]">#{h.humanRank}/{h.cohortSize}</span>
                      <span className="text-[#EAB308]">{h.humanWeightedScore} pts</span>
                      <span className="text-[#4ADE80]">{h.potTotalSol} SOL</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Primary CTA */}
        <div className="pt-4 mt-4 border-t border-[#1F2430] space-y-2.5">
          <button
            type="button"
            data-start="true"
            disabled={selectedPlaylist.length === 0}
            onClick={onStartTournament}
            className="w-full py-3 px-4 bg-[#38BDF8] hover:bg-[#56C8FA] disabled:opacity-40 text-[#07080A] font-display text-xl font-bold tracking-wider uppercase flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Play className="w-5 h-5 fill-current" />
            Start Tournament ({selectedPlaylist.length} {selectedPlaylist.length === 1 ? 'Round' : 'Rounds'})
          </button>
          <div className="flex items-center justify-between text-[11px] text-[#7E8796]">
            <span>WASD / Arrows Move · Space Action · P Pause</span>
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" />
              Deterministic
            </span>
          </div>
        </div>
      </aside>

      {/* Right side stays completely open so the live 3D aerial graybox arena shines! */}
      <div className="hidden lg:flex flex-1 flex-col justify-between p-6">
        <div className="self-end bg-[#07080A]/90 border border-[#252A36] px-4 py-2 text-right">
          <div className="text-[11px] text-[#7E8796]">Live 90° Aerial Preview</div>
          <div className="font-display text-lg font-semibold text-[#ECEFF4] tracking-wide">
            {PHASE1_GAMES.find((g) => g.id === previewGameId)?.title}
          </div>
          <div className="text-[11px] text-[#EAB308]">
            {PHASE1_GAMES.find((g) => g.id === previewGameId)?.arenaName}
          </div>
        </div>

        <div className="self-end bg-[#07080A]/90 border border-[#252A36] px-4 py-2.5 max-w-sm text-right">
          <div className="text-[11px] text-[#ECEFF4] leading-relaxed">
            {PHASE1_GAMES.find((g) => g.id === previewGameId)?.ruleSummary}
          </div>
        </div>
      </div>
    </div>
  );
}
