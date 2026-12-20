import { useState } from 'react';
import { History, Play, RefreshCw, ShieldCheck, Wallet, X } from 'lucide-react';
import { shortenWallet } from '../game/rng';
import {
  BLOCKCHAIN_STACK_STATUS,
  type ConnectedWalletState,
  type WalletProviderId,
  type WalletProviderInfo,
} from '../game/solanaWallet';
import type { SavedTournamentRecord } from '../game/storage';
import { PHASE1_GAMES, type GameId } from '../game/types';
import { ArenaEmblem } from './Icons';

interface TitleLobbyOverlayProps {
  wallet: ConnectedWalletState;
  walletProviders: WalletProviderInfo[];
  walletBusy: boolean;
  onConnectWallet: (id: WalletProviderId) => void;
  onUseDemoWallet: () => void;
  onDisconnectWallet: () => void;
  onRefreshBalance: () => void;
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
  wallet,
  walletProviders,
  walletBusy,
  onConnectWallet,
  onUseDemoWallet,
  onDisconnectWallet,
  onRefreshBalance,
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
  const [showWalletModal, setShowWalletModal] = useState(false);

  const paddedSeats = Math.max(4, Math.ceil(cohortSize / 4) * 4);
  const botFill = paddedSeats - 1;
  const potSol = Number((paddedSeats * entryFeeSol).toFixed(2));
  const tableCount = paddedSeats / 4;

  return (
    <div className="fixed inset-0 z-20 flex flex-col lg:flex-row pointer-events-none">
      {/* Left Matte Control Console (opaque #0C0E12, zero backdrop-blur) */}
      <aside className="pointer-events-auto w-full lg:w-[460px] xl:w-[480px] h-full overflow-y-auto bg-[#0C0E12] border-r border-[#232834] flex flex-col justify-between p-4 lg:p-5">
        <div className="space-y-3">
          {/* Emblem & Title Lockup */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ArenaEmblem className="w-8 h-8 shrink-0" />
              <div>
                <h1 className="font-display text-[26px] font-bold tracking-wide leading-none text-[#ECEFF4]">
                  COLD-ROOM ARBITRATION
                </h1>
                <p className="mt-0.5 text-[11px] text-[#7E8796]">
                  2.5D Aerial Swiss Tournament · Solana Devnet · Zero RNG
                </p>
              </div>
            </div>
          </div>

          {/* Wallet / Treasury Bar */}
          <div className="cold-plate px-3 py-2 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] tracking-wide">
                <span
                  className={`w-2 h-2 shrink-0 ${
                    wallet.connected
                      ? wallet.isDemo
                        ? 'bg-[#EAB308]'
                        : 'bg-[#4ADE80]'
                      : 'bg-[#5C6575]'
                  }`}
                />
                <span className="text-[#7E8796] truncate">
                  {wallet.connected
                    ? wallet.isDemo
                      ? 'Devnet Demo Wallet'
                      : `${wallet.providerName} · Devnet`
                    : 'No Solana Wallet Connected'}
                </span>
              </div>
              <div className="font-mono-tab text-xs text-[#ECEFF4] truncate mt-0.5 flex items-center gap-2">
                <span>{shortenWallet(wallet.address)}</span>
                {wallet.connected && wallet.balanceSol !== null && (
                  <span className="text-[#EAB308]">{wallet.balanceSol.toFixed(3)} SOL</span>
                )}
              </div>
            </div>
            <button
              type="button"
              data-testid="wallet-open-btn"
              onClick={() => setShowWalletModal(true)}
              className="px-3 py-1.5 text-xs font-medium bg-[#07080A] border border-[#2C3342] text-[#ECEFF4] hover:border-[#38BDF8] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5 text-[#38BDF8]" />
              {wallet.connected ? 'Wallet' : 'Connect'}
            </button>
          </div>

          {/* Cohort & Entry Fee Controls */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="cold-plate px-3 py-2">
              <div className="text-[11px] text-[#7E8796] mb-1.5">Cohort Size</div>
              <div className="grid grid-cols-4 gap-1">
                {[4, 8, 12, 16].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => onChangeCohort(n)}
                    className={`py-1 font-mono-tab text-xs font-semibold border transition-colors cursor-pointer ${
                      cohortSize === n
                        ? 'bg-[#38BDF8] border-[#38BDF8] text-[#07080A]'
                        : 'bg-[#07080A] border-[#252A36] text-[#ECEFF4] hover:border-[#7E8796]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 font-mono-tab text-[10px] text-[#7E8796]">
                {tableCount} {tableCount === 1 ? 'Table' : 'Tables'} · {botFill} Bots
              </div>
            </div>

            <div className="cold-plate px-3 py-2">
              <div className="text-[11px] text-[#7E8796] mb-1.5">Entry Fee (SOL)</div>
              <div className="grid grid-cols-3 gap-1">
                {[0.25, 0.5, 1.0].map((fee) => (
                  <button
                    key={fee}
                    type="button"
                    onClick={() => onChangeEntryFee(fee)}
                    className={`py-1 font-mono-tab text-xs font-semibold border transition-colors cursor-pointer ${
                      entryFeeSol === fee
                        ? 'bg-[#EAB308] border-[#EAB308] text-[#07080A]'
                        : 'bg-[#07080A] border-[#252A36] text-[#ECEFF4] hover:border-[#7E8796]'
                    }`}
                  >
                    {fee}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 font-mono-tab text-[10px] text-[#EAB308]">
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
              <span className="text-[11px] text-[#7E8796]">45–90s · Reflex & Elimination</span>
            </div>
            <div className="space-y-1.5">
              {PHASE1_GAMES.map((g) => {
                const included = selectedPlaylist.includes(g.id);
                const isPreview = previewGameId === g.id;
                return (
                  <div
                    key={g.id}
                    className={`border px-2.5 py-1.5 flex items-center justify-between gap-2 transition-colors ${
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
                  Saved Simulated Settlements ({history.length})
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

        {/* Bottom Primary CTA + Compact Stack Status */}
        <div className="pt-3 mt-3 border-t border-[#1F2430] space-y-2">
          <button
            type="button"
            data-start="true"
            disabled={selectedPlaylist.length === 0}
            onClick={onStartTournament}
            className="w-full py-2.5 px-4 bg-[#38BDF8] hover:bg-[#56C8FA] disabled:opacity-40 text-[#07080A] font-display text-xl font-bold tracking-wider uppercase flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Play className="w-5 h-5 fill-current" />
            Start Tournament ({selectedPlaylist.length}{' '}
            {selectedPlaylist.length === 1 ? 'Round' : 'Rounds'})
          </button>
          <div className="flex items-center justify-between text-[10px] text-[#7E8796]">
            <span>WASD Move · 1–4 Tap · Space Action</span>
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4ADE80]" />
              Deterministic
            </span>
          </div>
          <div
            className="text-[10px] text-[#7E8796] leading-snug bg-[#090B0F] border border-[#1E232E] px-2.5 py-1.5"
            title={`${BLOCKCHAIN_STACK_STATUS.wallet} | ${BLOCKCHAIN_STACK_STATUS.coordinator} | ${BLOCKCHAIN_STACK_STATUS.treasury}`}
          >
            <span className="text-[#4ADE80] font-semibold">LIVE</span> Wallet RPC ·{' '}
            <span className="text-[#EAB308] font-semibold">SIM</span> Local Swiss & 60/30/10 ledger
            (no real SOL moved).
          </div>
        </div>
      </aside>

      {/* Right side stays completely open so the live 3D aerial graybox arena shines! */}
      <div className="hidden lg:flex flex-1 flex-col justify-between p-6">
        <div className="self-end bg-[#07080A]/92 border border-[#252A36] px-4 py-2 text-right">
          <div className="text-[11px] text-[#7E8796]">Live 90° Aerial Preview</div>
          <div className="font-display text-lg font-semibold text-[#ECEFF4] tracking-wide">
            {PHASE1_GAMES.find((g) => g.id === previewGameId)?.title}
          </div>
          <div className="text-[11px] text-[#EAB308]">
            {PHASE1_GAMES.find((g) => g.id === previewGameId)?.arenaName}
          </div>
        </div>

        <div className="self-end bg-[#07080A]/92 border border-[#252A36] px-4 py-2.5 max-w-sm text-right">
          <div className="text-[11px] text-[#ECEFF4] leading-relaxed">
            {PHASE1_GAMES.find((g) => g.id === previewGameId)?.ruleSummary}
          </div>
        </div>
      </div>

      {/* Solana Wallet Connection Modal (opaque matte charcoal, zero backdrop-blur) */}
      {showWalletModal && (
        <div
          data-testid="wallet-modal"
          className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#07080A]/86 p-4"
        >
          <div className="w-full max-w-md bg-[#0C0E12] border border-[#2C3342] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#232834] pb-3">
              <div>
                <div className="font-mono-tab text-[10px] text-[#38BDF8] uppercase">
                  Solana Devnet RPC
                </div>
                <h2 className="font-display text-2xl font-bold text-[#ECEFF4] tracking-wide">
                  Connect Solana Wallet
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close wallet dialog"
                onClick={() => setShowWalletModal(false)}
                className="w-8 h-8 bg-[#15181F] border border-[#2C3342] flex items-center justify-center text-[#ECEFF4] hover:border-[#38BDF8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {wallet.connected && (
              <div className="bg-[#15181F] border border-[#2C3342] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#ECEFF4]">
                    {wallet.providerName} {wallet.isDemo ? '(Local Demo)' : '(Connected)'}
                  </span>
                  <span className="font-mono-tab text-xs text-[#EAB308]">
                    {wallet.balanceSol !== null
                      ? `${wallet.balanceSol.toFixed(4)} SOL`
                      : 'Balance unavailable'}
                  </span>
                </div>
                <div className="font-mono-tab text-[11px] text-[#7E8796] break-all">
                  {wallet.address}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  {!wallet.isDemo && (
                    <button
                      type="button"
                      disabled={walletBusy}
                      onClick={onRefreshBalance}
                      className="px-2.5 py-1.5 bg-[#07080A] border border-[#2C3342] text-[11px] text-[#ECEFF4] hover:border-[#38BDF8] flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Refresh Devnet Balance
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onDisconnectWallet();
                    }}
                    className="px-2.5 py-1.5 bg-[#2A1113] border border-[#7F1D1D] text-[11px] text-[#F87171] hover:border-[#EF4444] cursor-pointer ml-auto"
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[11px] text-[#7E8796]">
                Browser Extension Wallets (Phantom, Solflare, Backpack)
              </div>
              {walletProviders.map((prov) => (
                <button
                  key={prov.id}
                  type="button"
                  disabled={walletBusy}
                  data-testid={`wallet-provider-${prov.id}`}
                  onClick={() => onConnectWallet(prov.id)}
                  className="w-full px-3 py-2.5 bg-[#15181F] border border-[#262C38] hover:border-[#38BDF8] flex items-center justify-between text-left cursor-pointer disabled:opacity-50"
                >
                  <span className="text-sm font-semibold text-[#ECEFF4]">{prov.name}</span>
                  <span
                    className={`font-mono-tab text-[10px] ${
                      prov.installed ? 'text-[#4ADE80]' : 'text-[#7E8796]'
                    }`}
                  >
                    {prov.installed ? 'Installed' : 'Not detected'}
                  </span>
                </button>
              ))}
            </div>

            {wallet.error && (
              <div
                data-testid="wallet-error"
                className="bg-[#2A1113] border border-[#EF4444] px-3 py-2 text-[11px] text-[#FCA5A5]"
              >
                {wallet.error}
              </div>
            )}

            <div className="border-t border-[#232834] pt-3 space-y-2">
              <button
                type="button"
                data-testid="wallet-demo-btn"
                onClick={() => {
                  onUseDemoWallet();
                  setShowWalletModal(false);
                }}
                className="w-full py-2.5 bg-[#EAB308] hover:bg-[#FACC15] text-[#07080A] font-display text-base font-bold tracking-wider uppercase cursor-pointer"
              >
                Use Devnet Demo Wallet
              </button>
              <p className="text-[10px] leading-relaxed text-[#7E8796]">
                Real wallet connections read your live Solana Devnet SOL balance. Entry fees and
                60/30/10 payouts currently execute on a local deterministic ledger — Anchor
                treasury PDAs and MagicBlock Ephemeral Rollup validation are not yet deployed
                on-chain.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
