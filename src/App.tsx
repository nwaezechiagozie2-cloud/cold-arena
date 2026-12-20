/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActiveHud } from './components/ActiveHud';
import { FinalSettlementOverlay } from './components/FinalSettlementOverlay';
import { RoundTransitionOverlay } from './components/RoundTransitionOverlay';
import { TitleLobbyOverlay } from './components/TitleLobbyOverlay';
import { TouchPad } from './components/TouchPad';
import { ArenaEngine, type RoundCompletionPayload } from './game/ArenaEngine';
import { deriveSeed, deterministicBase58 } from './game/rng';
import {
  connectInjectedWallet,
  detectInstalledWallets,
  disconnectInjectedWallet,
  fetchDevnetBalanceSol,
  type ConnectedWalletState,
  type WalletProviderId,
  type WalletProviderInfo,
} from './game/solanaWallet';
import { SoundEngine } from './game/SoundEngine';
import { loadSavedHistory, saveTournamentRecord, type SavedTournamentRecord } from './game/storage';
import {
  advanceToNextRound,
  computeTop3Payouts,
  createTournament,
  getHumanTable,
  settleTournamentRound,
} from './game/swiss';
import {
  PHASE1_GAMES,
  SETTLEMENT_FREEZE_MS,
  TABLE_SHIFT_MS,
  type ArenaHudSnapshot,
  type GameId,
  type ScreenState,
  type TournamentState,
} from './game/types';

const DEFAULT_PLAYLIST: GameId[] = PHASE1_GAMES.map((g) => g.id);
const DEMO_WALLET_ADDRESS = deterministicBase58(20261222, 44);

function parseInitialGameParam(): GameId | null {
  try {
    const g = new URLSearchParams(window.location.search).get('game');
    if (g && DEFAULT_PLAYLIST.includes(g as GameId)) return g as GameId;
  } catch {
    /* ignore */
  }
  return null;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ArenaEngine | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const transitionTimersRef = useRef<number[]>([]);

  const [screen, setScreen] = useState<ScreenState>('title');
  const [walletProviders, setWalletProviders] = useState<WalletProviderInfo[]>(() =>
    detectInstalledWallets(),
  );
  const [walletBusy, setWalletBusy] = useState(false);
  const [wallet, setWallet] = useState<ConnectedWalletState>({
    connected: false,
    address: DEMO_WALLET_ADDRESS,
    providerId: 'demo',
    providerName: 'Demo Wallet',
    isDemo: true,
    balanceSol: null,
    network: 'devnet',
    error: null,
  });

  const [cohortSize, setCohortSize] = useState(8);
  const [entryFeeSol, setEntryFeeSol] = useState(0.5);
  const [selectedPlaylist, setSelectedPlaylist] = useState<GameId[]>(DEFAULT_PLAYLIST);
  const [previewGameId, setPreviewGameId] = useState<GameId>('hot_potato');
  const [muted, setMuted] = useState(false);
  const [history, setHistory] = useState<SavedTournamentRecord[]>(() => loadSavedHistory());

  const [tournament, setTournament] = useState<TournamentState | null>(null);
  const [hud, setHud] = useState<ArenaHudSnapshot | null>(null);
  const [completedGameId, setCompletedGameId] = useState<GameId>('circuit_breaker');

  const tournamentRef = useRef<TournamentState | null>(null);
  const screenRef = useRef<ScreenState>('title');
  tournamentRef.current = tournament;
  screenRef.current = screen;

  // Re-detect injected browser wallets shortly after mount (extensions can inject async)
  useEffect(() => {
    const refresh = () => setWalletProviders(detectInstalledWallets());
    refresh();
    const timer = window.setTimeout(refresh, 400);
    return () => window.clearTimeout(timer);
  }, []);

  const handleConnectWallet = useCallback(async (id: WalletProviderId) => {
    setWalletBusy(true);
    setWallet((prev) => ({ ...prev, error: null }));
    const res = await connectInjectedWallet(id);
    setWalletBusy(false);
    if (!res.ok) {
      setWallet((prev) => ({ ...prev, error: res.error }));
      return;
    }
    setWallet({
      connected: true,
      address: res.address,
      providerId: id,
      providerName: res.name,
      isDemo: false,
      balanceSol: res.balanceSol,
      network: 'devnet',
      error: null,
    });
  }, []);

  const handleUseDemoWallet = useCallback(() => {
    setWallet({
      connected: true,
      address: DEMO_WALLET_ADDRESS,
      providerId: 'demo',
      providerName: 'Devnet Demo Wallet',
      isDemo: true,
      balanceSol: 12.5,
      network: 'devnet',
      error: null,
    });
  }, []);

  const handleDisconnectWallet = useCallback(async () => {
    if (!wallet.isDemo) {
      await disconnectInjectedWallet(wallet.providerId);
    }
    setWallet({
      connected: false,
      address: DEMO_WALLET_ADDRESS,
      providerId: 'demo',
      providerName: 'Demo Wallet',
      isDemo: true,
      balanceSol: null,
      network: 'devnet',
      error: null,
    });
  }, [wallet.isDemo, wallet.providerId]);

  const handleRefreshBalance = useCallback(async () => {
    if (!wallet.connected || wallet.isDemo) return;
    setWalletBusy(true);
    const bal = await fetchDevnetBalanceSol(wallet.address);
    setWalletBusy(false);
    setWallet((prev) => ({ ...prev, balanceSol: bal }));
  }, [wallet.address, wallet.connected, wallet.isDemo]);

  const clearTransitionTimers = () => {
    transitionTimersRef.current.forEach((id) => window.clearTimeout(id));
    transitionTimersRef.current = [];
  };

  // Sync body[data-state] for clean state mirroring
  useEffect(() => {
    const mapped =
      screen === 'title'
        ? 'title'
        : screen === 'paused'
          ? 'paused'
          : screen === 'gameover'
            ? 'gameover'
            : 'playing';
    document.body.dataset.state = mapped;
  }, [screen]);

  const handleRoundComplete = useCallback((payload: RoundCompletionPayload) => {
    const cur = tournamentRef.current;
    if (!cur) return;

    const settledGame = cur.activeGameId;
    setCompletedGameId(settledGame);
    const updated = settleTournamentRound(cur, payload.results, Date.now());
    tournamentRef.current = updated;
    setTournament(updated);
    setScreen('settlement_freeze');
    soundRef.current?.playRoundBell();

    clearTransitionTimers();

    const isFinal = updated.roundIdx + 1 >= updated.playlist.length;
    if (isFinal) {
      const payouts = computeTop3Payouts(updated.participants, updated.potTotalSol);
      const human = updated.participants.find((p) => p.isHuman);
      const saved = saveTournamentRecord({
        id: updated.id,
        completedAtMs: Date.now(),
        cohortSize: updated.cohortSize,
        playlist: updated.playlist,
        entryFeeSol: updated.entryFeeSol,
        potTotalSol: updated.potTotalSol,
        humanRank: human?.globalRank ?? 1,
        humanWeightedScore: human?.totalWeightedScore ?? 0,
        payouts,
        ledgerCount: updated.ledger.length,
        sampleLedger: updated.ledger.slice(-6),
      });
      setHistory(saved);

      const tFinal = window.setTimeout(() => {
        setScreen('gameover');
      }, SETTLEMENT_FREEZE_MS);
      transitionTimersRef.current.push(tFinal);
      return;
    }

    // 1.5s Settlement Freeze -> 2.0s Swiss Table Shift Banner -> next round
    const tShift = window.setTimeout(() => {
      setScreen('table_shift');
    }, SETTLEMENT_FREEZE_MS);

    const tNext = window.setTimeout(() => {
      const nextState = advanceToNextRound(updated, Date.now());
      tournamentRef.current = nextState;
      setTournament(nextState);
      const { seats } = getHumanTable(nextState.participants);
      const roundSeed = deriveSeed(nextState.seed, 'round', nextState.roundIdx, nextState.activeGameId);
      setScreen('playing');
      engineRef.current?.startRound(nextState.activeGameId, seats, roundSeed);
    }, SETTLEMENT_FREEZE_MS + TABLE_SHIFT_MS);

    transitionTimersRef.current.push(tShift, tNext);
  }, []);

  // Mount persistent Three.js engine once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const sound = new SoundEngine();
    soundRef.current = sound;

    const engine = new ArenaEngine(el, sound, {
      onHudUpdate: (snap) => setHud(snap),
      onRoundComplete: (payload) => handleRoundComplete(payload),
    });
    engineRef.current = engine;

    const params = new URLSearchParams(window.location.search);
    const paramGame = parseInitialGameParam();
    const initialGame = paramGame ?? 'hot_potato';
    setPreviewGameId(initialGame);

    if (params.get('autostart') === '1') {
      const playlist = paramGame
        ? [paramGame, ...DEFAULT_PLAYLIST.filter((g) => g !== paramGame)]
        : DEFAULT_PLAYLIST;
      const t = createTournament({
        playlist,
        cohortSize: 8,
        entryFeeSol: 0.5,
        humanWallet: DEMO_WALLET_ADDRESS,
      });
      tournamentRef.current = t;
      setTournament(t);
      const { seats } = getHumanTable(t.participants);
      const roundSeed = deriveSeed(t.seed, 'round', 0, t.activeGameId);
      setScreen('playing');
      engine.startRound(t.activeGameId, seats, roundSeed);
    } else {
      engine.loadPreview(initialGame);
    }

    const unlockOnce = () => {
      sound.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce);
    window.addEventListener('keydown', unlockOnce);

    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
      clearTransitionTimers();
      engine.dispose();
      sound.dispose();
      engineRef.current = null;
      soundRef.current = null;
    };
  }, [handleRoundComplete]);

  const startTournamentWithPlaylist = useCallback(
    (playlist: GameId[]) => {
      if (playlist.length === 0) return;
      clearTransitionTimers();
      soundRef.current?.unlock();
      (document.activeElement as HTMLElement | null)?.blur?.();

      const t = createTournament({
        playlist,
        cohortSize,
        entryFeeSol,
        humanWallet: wallet.address,
        humanHandle: 'YOU',
      });
      tournamentRef.current = t;
      setTournament(t);
      const { seats } = getHumanTable(t.participants);
      const roundSeed = deriveSeed(t.seed, 'round', 0, t.activeGameId);
      setScreen('playing');
      engineRef.current?.startRound(t.activeGameId, seats, roundSeed);
    },
    [cohortSize, entryFeeSol, wallet.address],
  );

  const handleToggleGame = (id: GameId) => {
    setSelectedPlaylist((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((g) => g !== id) : prev;
      }
      return DEFAULT_PLAYLIST.filter((g) => prev.includes(g) || g === id);
    });
  };

  const handlePreviewGame = (id: GameId) => {
    setPreviewGameId(id);
    if (screen === 'title') {
      engineRef.current?.loadPreview(id);
    }
  };

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleTogglePause = useCallback(() => {
    const s = screenRef.current;
    if (s === 'playing') {
      setScreen('paused');
      engineRef.current?.setMode('paused');
    } else if (s === 'paused') {
      setScreen('playing');
      engineRef.current?.setMode('playing');
    }
  }, []);

  const handleRestartRound = () => {
    const cur = tournamentRef.current;
    if (!cur) return;
    clearTransitionTimers();
    const { seats } = getHumanTable(cur.participants);
    const roundSeed = deriveSeed(cur.seed, 'round', cur.roundIdx, cur.activeGameId);
    setScreen('playing');
    engineRef.current?.startRound(cur.activeGameId, seats, roundSeed);
  };

  const handleSkipToNextRound = () => {
    const cur = tournamentRef.current;
    if (!cur) return;
    clearTransitionTimers();
    const fakeResults = new Map<
      string,
      { rawDelta: number; submittedAtMs: number; ruling: string; payloadSummary: string }
    >();
    if (hud) {
      for (const s of hud.seats) {
        fakeResults.set(s.id, {
          rawDelta: s.roundRaw,
          submittedAtMs: 28000,
          ruling: s.statusTag || 'SKIPPED',
          payloadSummary: 'skip',
        });
      }
    }
    handleRoundComplete({ results: fakeResults });
  };

  const handleReturnLobby = () => {
    clearTransitionTimers();
    setScreen('title');
    setTournament(null);
    tournamentRef.current = null;
    engineRef.current?.loadPreview(previewGameId);
  };

  // Global keyboard shortcuts (Enter/Space on Title, Esc/P Pause, M Mute)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (screenRef.current === 'title' && (k === 'enter' || k === ' ')) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON' || tag === 'INPUT') return;
        e.preventDefault();
        startTournamentWithPlaylist(selectedPlaylist);
        return;
      }
      if (k === 'escape' || k === 'p') {
        if (screenRef.current === 'playing' || screenRef.current === 'paused') {
          e.preventDefault();
          handleTogglePause();
        }
      } else if (k === 'm') {
        handleToggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleToggleMute, handleTogglePause, selectedPlaylist, startTournamentWithPlaylist]);

  const humanTable = tournament ? getHumanTable(tournament.participants) : null;
  const nextGameId =
    tournament && tournament.roundIdx + 1 < tournament.playlist.length
      ? tournament.playlist[tournament.roundIdx + 1]
      : null;

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#0C0E12]">
      {/* Dedicated isolated WebGL canvas container (mounted once, never torn down) */}
      <div
        ref={mountRef}
        data-testid="arena-canvas"
        className="absolute inset-0 w-full h-full"
      />

      {/* Title / Lobby Overlay */}
      {screen === 'title' && (
        <TitleLobbyOverlay
          wallet={wallet}
          walletProviders={walletProviders}
          walletBusy={walletBusy}
          onConnectWallet={handleConnectWallet}
          onUseDemoWallet={handleUseDemoWallet}
          onDisconnectWallet={handleDisconnectWallet}
          onRefreshBalance={handleRefreshBalance}
          cohortSize={cohortSize}
          onChangeCohort={setCohortSize}
          entryFeeSol={entryFeeSol}
          onChangeEntryFee={setEntryFeeSol}
          selectedPlaylist={selectedPlaylist}
          onToggleGame={handleToggleGame}
          previewGameId={previewGameId}
          onPreviewGame={handlePreviewGame}
          onStartTournament={() => startTournamentWithPlaylist(selectedPlaylist)}
          onStartSingleArena={(id) => startTournamentWithPlaylist([id])}
          history={history}
        />
      )}

      {/* Active Gameplay HUD */}
      {(screen === 'playing' || screen === 'paused') && hud && tournament && (
        <>
          <ActiveHud
            snapshot={hud}
            roundIdx={tournament.roundIdx}
            totalRounds={tournament.playlist.length}
            tableId={humanTable?.tableId ?? 1}
            potSol={tournament.potTotalSol}
            muted={muted}
            onToggleMute={handleToggleMute}
            onPause={handleTogglePause}
            onCycleBottle={() => engineRef.current?.cycleBottleSelection()}
            onTapCircuitPad={(i) => engineRef.current?.tapCircuitPad(i)}
          />
          {screen === 'playing' &&
            hud.gameId !== 'bottle_chime' &&
            hud.gameId !== 'circuit_breaker' && (
              <TouchPad
                onMove={(dx, dz) => engineRef.current?.setVirtualMove(dx, dz)}
                onAction={() => engineRef.current?.triggerActionLock()}
              />
            )}
        </>
      )}

      {/* Pause Modal */}
      {screen === 'paused' && tournament && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#07080A]/80 p-4">
          <div className="w-full max-w-sm bg-[#0C0E12] border border-[#2C3342] p-6 space-y-4">
            <div className="border-b border-[#232834] pb-3">
              <div className="font-mono-tab text-[11px] text-[#EAB308]">
                {tournament.id} · Round {tournament.roundIdx + 1}/{tournament.playlist.length}
              </div>
              <h2 className="font-display text-3xl font-bold text-[#ECEFF4] tracking-wide">
                Paused
              </h2>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleTogglePause}
                className="w-full py-2.5 bg-[#38BDF8] hover:bg-[#56C8FA] text-[#07080A] font-display text-lg font-bold tracking-wider uppercase cursor-pointer"
              >
                Resume Round
              </button>
              <button
                type="button"
                onClick={handleRestartRound}
                className="w-full py-2 bg-[#15181F] border border-[#2C3342] hover:border-[#38BDF8] text-sm text-[#ECEFF4] cursor-pointer"
              >
                Restart Round
              </button>
              <button
                type="button"
                onClick={handleSkipToNextRound}
                className="w-full py-2 bg-[#15181F] border border-[#2C3342] hover:border-[#EAB308] text-sm text-[#EAB308] cursor-pointer"
              >
                Settle & Advance Round
              </button>
              <button
                type="button"
                onClick={handleReturnLobby}
                className="w-full py-2 bg-[#15181F] border border-[#232834] hover:border-[#7E8796] text-sm text-[#7E8796] cursor-pointer"
              >
                Return to Lobby
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1.5s Settlement Freeze / 2.0s Table Shift Banner */}
      {(screen === 'settlement_freeze' || screen === 'table_shift') && tournament && (
        <RoundTransitionOverlay
          phase={screen}
          roundIdx={tournament.roundIdx}
          totalRounds={tournament.playlist.length}
          completedGameId={completedGameId}
          nextGameId={nextGameId}
          participants={tournament.participants}
        />
      )}

      {/* Final Tournament Settlement */}
      {screen === 'gameover' && tournament && (
        <FinalSettlementOverlay
          tournament={tournament}
          onPlayAgain={() => startTournamentWithPlaylist(selectedPlaylist)}
          onReturnLobby={handleReturnLobby}
        />
      )}
    </main>
  );
}
