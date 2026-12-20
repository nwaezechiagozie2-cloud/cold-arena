import { Pause, Volume2, VolumeX } from 'lucide-react';
import { GAME_SPEC_MAP, SEAT_TINTS, type ArenaHudSnapshot } from '../game/types';
import { TrapdoorSvgIcon } from './Icons';

interface ActiveHudProps {
  snapshot: ArenaHudSnapshot;
  roundIdx: number;
  totalRounds: number;
  tableId: number;
  potSol: number;
  muted: boolean;
  onToggleMute: () => void;
  onPause: () => void;
  onCycleBottle: () => void;
  onTapCircuitPad: (idx: number) => void;
}

const PAD_KEY_HINTS = ['1 / Q', '2 / W', '3 / A', '4 / S'] as const;

function BottleGlyph({ colorHex }: { colorHex: string }) {
  return (
    <svg viewBox="0 0 40 60" className="w-9 h-12 shrink-0" aria-hidden="true">
      <rect x="14" y="3" width="12" height="5" rx="1" fill="#ECEFF4" />
      <path
        d="M15 8 H25 V19 L33 28 V52 C33 54.5 31 56 28.5 56 H11.5 C9 56 7 54.5 7 52 V28 L15 19 Z"
        fill={colorHex}
        fillOpacity="0.28"
        stroke={colorHex}
        strokeWidth="2.4"
      />
      <rect x="10" y="34" width="20" height="19" rx="2" fill={colorHex} />
      <line x1="14" y1="29" x2="14" y2="50" stroke="#ECEFF4" strokeOpacity="0.55" strokeWidth="1.6" />
    </svg>
  );
}

export function ActiveHud({
  snapshot,
  roundIdx,
  totalRounds,
  tableId,
  potSol,
  muted,
  onToggleMute,
  onPause,
  onCycleBottle,
  onTapCircuitPad,
}: ActiveHudProps) {
  const spec = GAME_SPEC_MAP[snapshot.gameId];
  const isUrgent = snapshot.timeRemainingMs <= 5000;
  const seconds = (snapshot.timeRemainingMs / 1000).toFixed(2);
  const flash = snapshot.intensityFlash;

  const perimeterClass =
    flash === 'breach'
      ? 'shadow-[inset_0_0_0_4px_#EF4444,inset_0_0_64px_rgba(239,68,68,0.58)]'
      : flash === 'freeze'
        ? 'shadow-[inset_0_0_0_3px_#EF4444,inset_0_0_44px_rgba(239,68,68,0.38)]'
        : flash === 'flip'
          ? 'shadow-[inset_0_0_0_4px_#EAB308,inset_0_0_50px_rgba(234,179,8,0.45)]'
          : flash === 'urgent'
            ? 'shadow-[inset_0_0_0_2px_#EF4444,inset_0_0_30px_rgba(239,68,68,0.28)]'
            : '';

  return (
    <div
      className={`fixed inset-0 z-10 pointer-events-none flex flex-col justify-between transition-shadow duration-75 ${perimeterClass}`}
    >
      {/* TOP PERIMETER TELEMETRY STRIP (opaque matte charcoal, zero backdrop-blur) */}
      <header className="pointer-events-auto bg-[#0C0E12] border-b border-[#232834] px-3 sm:px-5 py-2 flex items-center justify-between gap-3">
        {/* Left: Game & Table Info */}
        <div className="min-w-0 flex items-center gap-3">
          <div className="hidden sm:block text-center bg-[#07080A] border border-[#232834] px-2.5 py-1 shrink-0">
            <div className="text-[10px] text-[#7E8796] leading-none">WT</div>
            <div className="font-mono-tab text-xs font-bold text-[#EAB308] leading-tight mt-0.5">
              {spec.weightLabel}
            </div>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-lg sm:text-xl font-bold tracking-wide text-[#ECEFF4] truncate leading-none">
                {spec.title}
              </span>
              <span className="hidden md:inline font-mono-tab text-[11px] text-[#7E8796] whitespace-nowrap">
                · R{roundIdx + 1}/{totalRounds} · T{String(tableId).padStart(2, '0')}
              </span>
            </div>
            <div className="hidden sm:block text-[11px] text-[#7E8796] truncate">
              {spec.arenaName}
            </div>
          </div>
        </div>

        {/* Center: Live Rule Cue + Recessed Clock Well */}
        <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
          <div className="hidden lg:flex items-center gap-2.5 bg-[#15181F] border border-[#262C38] px-3 py-1.5">
            {snapshot.trapdoorCue?.targetIcon && (
              <TrapdoorSvgIcon icon={snapshot.trapdoorCue.targetIcon} className="w-5 h-5 shrink-0" />
            )}
            <div className="leading-tight">
              <div
                className="font-display text-base font-bold tracking-wider leading-none"
                style={{ color: snapshot.cueAccentHex }}
              >
                {snapshot.cueTitle}
              </div>
              <div className="text-[10px] text-[#7E8796] mt-0.5">{snapshot.cueDetail}</div>
            </div>
          </div>

          <div
            className={`cold-well px-3.5 py-1 text-center min-w-[96px] ${
              isUrgent ? 'border-[#EF4444]' : ''
            }`}
          >
            <div className="text-[9px] text-[#7E8796] tracking-wider leading-none">
              {snapshot.phaseLabel}
            </div>
            <div
              data-testid="round-clock"
              className={`font-mono-tab text-xl sm:text-2xl font-bold leading-tight ${
                isUrgent ? 'text-[#EF4444]' : 'text-[#ECEFF4]'
              }`}
            >
              {seconds}
            </div>
          </div>
        </div>

        {/* Right: Pot + Mute/Pause */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:block text-right mr-1">
            <div className="text-[10px] text-[#7E8796] leading-none">POT</div>
            <div className="font-mono-tab text-xs font-semibold text-[#EAB308] leading-tight mt-0.5">
              {potSol.toFixed(2)} SOL
            </div>
          </div>
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="w-9 h-9 bg-[#15181F] border border-[#262C38] hover:border-[#38BDF8] flex items-center justify-center text-[#ECEFF4] cursor-pointer"
          >
            {muted ? <VolumeX className="w-4 h-4 text-[#7E8796]" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            aria-label="Pause round"
            className="w-9 h-9 bg-[#15181F] border border-[#262C38] hover:border-[#38BDF8] flex items-center justify-center text-[#ECEFF4] cursor-pointer"
          >
            <Pause className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Mobile / Tablet compact rule bar directly beneath top strip */}
      <div className="lg:hidden px-3 pt-1.5 flex justify-center">
        <div className="bg-[#0C0E12] border border-[#252A36] px-3 py-1 flex items-center gap-2">
          {snapshot.trapdoorCue?.targetIcon && (
            <TrapdoorSvgIcon icon={snapshot.trapdoorCue.targetIcon} className="w-4 h-4 shrink-0" />
          )}
          <span
            className="font-display text-sm font-bold tracking-wider"
            style={{ color: snapshot.cueAccentHex }}
          >
            {snapshot.cueTitle}
          </span>
        </div>
      </div>

      {/* Wave / Fuse thin progress bar along top edge of playfield */}
      <div className="w-full h-1 bg-[#07080A] fixed top-[57px] sm:top-[61px] left-0 z-10">
        <div
          className="h-full transition-transform duration-75 origin-left"
          style={{
            backgroundColor: snapshot.cueAccentHex,
            transform: `scaleX(${Math.max(0.01, Math.min(1, snapshot.waveProgress))})`,
          }}
        />
      </div>

      {/* Center Transient Callout Banner (only flashes briefly on rulings!) */}
      <div className="flex-1 flex flex-col items-center justify-start pt-5 px-4">
        {snapshot.bannerFlash && (
          <div
            key={snapshot.bannerFlash.id}
            className={`px-4 py-1.5 font-display text-lg font-bold tracking-wider border ${
              snapshot.bannerFlash.tone === 'ok'
                ? 'bg-[#0D231A] border-[#4ADE80] text-[#4ADE80]'
                : snapshot.bannerFlash.tone === 'bad'
                  ? 'bg-[#2A1113] border-[#EF4444] text-[#F87171]'
                  : snapshot.bannerFlash.tone === 'warn'
                    ? 'bg-[#291F0C] border-[#EAB308] text-[#FACC15]'
                    : 'bg-[#10202E] border-[#38BDF8] text-[#38BDF8]'
            }`}
          >
            {snapshot.bannerFlash.text}
          </div>
        )}
      </div>

      {/* Game-Specific Interactive Widgets */}
      <div className="flex flex-col items-center gap-2 pb-2 px-3">
        {/* [01] CIRCUIT BREAKER — Intense 2x2 Reverse-Rule Tapping Gauntlet */}
        {snapshot.circuitCue && (
          <div
            data-testid="circuit-tap-grid"
            className={`pointer-events-auto w-full max-w-[880px] bg-[#0C0E12] border-2 px-3 py-2 transition-colors ${
              snapshot.circuitCue.mode === 'FREEZE'
                ? 'border-[#EF4444]'
                : snapshot.circuitCue.flipped
                  ? 'border-[#EAB308]'
                  : 'border-[#2E3545]'
            }`}
          >
            {/* Directive Header */}
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  data-testid="circuit-rule-label"
                  className="font-display text-xl sm:text-2xl font-bold tracking-wider uppercase leading-none truncate"
                  style={{ color: snapshot.circuitCue.targetColorHex }}
                >
                  {snapshot.circuitCue.targetLabel}
                </span>
                {snapshot.circuitCue.flipped && (
                  <span
                    data-testid="circuit-flip-badge"
                    className="px-1.5 py-0.5 bg-[#EAB308] text-[#07080A] font-mono-tab text-[10px] font-bold tracking-wider shrink-0"
                  >
                    RULE FLIP!
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 font-mono-tab text-[11px] shrink-0">
                {snapshot.circuitCue.lastReactionMs !== null && (
                  <span className="text-[#38BDF8]" data-testid="circuit-reaction-ms">
                    {snapshot.circuitCue.lastReactionMs}ms
                  </span>
                )}
                <span
                  data-testid="circuit-streak"
                  className={`font-bold ${
                    snapshot.circuitCue.streak > 0 ? 'text-[#4ADE80]' : 'text-[#7E8796]'
                  }`}
                >
                  STREAK ×{snapshot.circuitCue.streak}
                </span>
              </div>
            </div>

            {/* Micro-tick countdown bar */}
            <div className="w-full h-1.5 bg-[#07080A] border border-[#232834] mb-2.5 overflow-hidden">
              <div
                className="h-full origin-left transition-transform duration-75"
                style={{
                  backgroundColor:
                    snapshot.circuitCue.mode === 'FREEZE'
                      ? '#EF4444'
                      : snapshot.circuitCue.flipped
                        ? '#EAB308'
                        : snapshot.circuitCue.targetColorHex,
                  transform: `scaleX(${Math.max(
                    0,
                    Math.min(
                      1,
                      snapshot.circuitCue.tickRemainingMs /
                        Math.max(1, snapshot.circuitCue.tickDurationMs),
                    ),
                  )})`,
                }}
              />
            </div>

            {/* Compact 4-column tactile reflex dock on desktop, 2x2 on narrow mobile */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {snapshot.circuitCue.pads.map((pad) => {
                const cue = snapshot.circuitCue!;
                const isChosen = cue.humanChoice === pad.index;
                const resolved = cue.humanResult !== 'pending';
                const isCorrectHighlight =
                  resolved && cue.mode !== 'FREEZE' && cue.validPadIndex === pad.index;

                let borderClass = 'border-[#2E3545] hover:border-[#38BDF8] bg-[#15181F]';
                if (cue.mode === 'FREEZE' && !resolved) {
                  borderClass = 'border-[#7F1D1D] hover:border-[#EF4444] bg-[#1B1113]';
                }
                if (isChosen) {
                  borderClass =
                    cue.humanResult === 'ok'
                      ? 'border-[#4ADE80] bg-[#0D231A]'
                      : 'border-[#EF4444] bg-[#2A1113]';
                } else if (isCorrectHighlight) {
                  borderClass = 'border-[#4ADE80] bg-[#102119]';
                }

                return (
                  <button
                    key={pad.index}
                    type="button"
                    data-testid={`circuit-pad-${pad.index}`}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onTapCircuitPad(pad.index);
                    }}
                    className={`border-2 px-2.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer active:scale-[0.98] transition-transform ${borderClass}`}
                  >
                    <div className="min-w-0">
                      <div className="font-mono-tab text-[10px] text-[#7E8796] leading-none">
                        [{PAD_KEY_HINTS[pad.index]}]
                      </div>
                      <div
                        className="font-display text-xl sm:text-2xl font-bold tracking-wider uppercase leading-tight mt-0.5"
                        style={{ color: pad.inkHex }}
                      >
                        {pad.word}
                      </div>
                    </div>
                    <div className="font-mono-tab text-2xl sm:text-3xl font-bold text-[#ECEFF4] leading-none shrink-0">
                      {pad.value}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-2 flex items-center justify-between text-[10px] font-mono-tab text-[#7E8796]">
              <span>
                {snapshot.circuitCue.mode === 'FREEZE'
                  ? 'DO NOT TAP — HOLDING STILL EARNS BONUS'
                  : snapshot.circuitCue.mode === 'INK'
                    ? 'TAP THE INK COLOR (IGNORE WORD TEXT)'
                    : snapshot.circuitCue.mode === 'WORD'
                      ? 'TAP THE WORD TEXT (IGNORE INK COLOR)'
                      : snapshot.circuitCue.mode === 'LOWEST'
                        ? 'REVERSE RULE — TAP LOWEST NUMBER'
                        : 'TAP HIGHEST NUMBER FAST'}
              </span>
              <span>
                {(snapshot.circuitCue.tickRemainingMs / 1000).toFixed(1)}s
              </span>
            </div>
          </div>
        )}

        {/* [02] BOTTLE CHIME — No Confirm Button (bottle in box is your choice) */}
        {snapshot.bottleSelection && (
          <div
            data-testid="bottle-selection-box"
            className="pointer-events-auto bg-[#0C0E12] border border-[#2E3545] px-4 py-3 flex flex-col gap-2.5 max-w-xl w-full sm:w-auto"
          >
            <div className="flex flex-col sm:flex-row items-center gap-4">
              {/* Bottle Slot (empty initially during selecting!) */}
              <div className="flex items-center gap-3">
                {snapshot.bottleSelection.phase === 'reveal' &&
                snapshot.bottleSelection.revealCorrectIndex !== null ? (
                  <div
                    className="w-16 h-16 border-2 flex items-center justify-center bg-[#15181F] shrink-0"
                    style={{
                      borderColor:
                        snapshot.bottleSelection.bottlesColors[
                          snapshot.bottleSelection.revealCorrectIndex
                        ],
                    }}
                  >
                    <BottleGlyph
                      colorHex={
                        snapshot.bottleSelection.bottlesColors[
                          snapshot.bottleSelection.revealCorrectIndex
                        ]
                      }
                    />
                  </div>
                ) : snapshot.bottleSelection.phase === 'selecting' &&
                  snapshot.bottleSelection.selectedIndex !== null ? (
                  <div
                    data-testid="selected-bottle-preview"
                    className="w-16 h-16 border-2 flex items-center justify-center bg-[#15181F] shrink-0"
                    style={{
                      borderColor:
                        snapshot.bottleSelection.bottlesColors[
                          snapshot.bottleSelection.selectedIndex
                        ],
                    }}
                  >
                    <BottleGlyph
                      colorHex={
                        snapshot.bottleSelection.bottlesColors[
                          snapshot.bottleSelection.selectedIndex
                        ]
                      }
                    />
                  </div>
                ) : (
                  <div
                    data-testid="empty-bottle-slot"
                    className="w-16 h-16 border-2 border-dashed border-[#434C5E] bg-[#07080A] flex items-center justify-center text-[10px] font-mono-tab text-[#7E8796] text-center leading-tight px-1 shrink-0"
                  >
                    {snapshot.bottleSelection.phase === 'selecting' ? 'EMPTY' : 'HIDDEN'}
                  </div>
                )}

                <div className="min-w-[175px] leading-tight">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tab text-[10px] text-[#EAB308] tracking-wider">
                      ROUND {snapshot.bottleSelection.roundNumber}/{snapshot.bottleSelection.totalRounds}
                    </span>
                    {snapshot.bottleSelection.phase === 'selecting' && (
                      <span
                        data-testid="bottle-select-timer"
                        className={`font-mono-tab text-[11px] font-bold ${
                          snapshot.bottleSelection.selectRemainingMs <= 2500
                            ? 'text-[#EF4444]'
                            : 'text-[#38BDF8]'
                        }`}
                      >
                        {(snapshot.bottleSelection.selectRemainingMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </div>
                  <div className="font-display text-lg font-bold text-[#ECEFF4] tracking-wide">
                    {snapshot.bottleSelection.phase === 'playing_bottles'
                      ? 'Bottles playing…'
                      : snapshot.bottleSelection.phase === 'covering'
                        ? 'Covering bottles…'
                        : snapshot.bottleSelection.phase === 'playing_target'
                          ? 'Target note playing…'
                          : snapshot.bottleSelection.phase === 'reveal'
                            ? snapshot.bottleSelection.winnerHandle
                              ? `${snapshot.bottleSelection.winnerHandle} won +1 pt`
                              : 'No winner this round'
                            : snapshot.bottleSelection.selectedIndex === null
                              ? 'Empty box'
                              : `Bottle ${snapshot.bottleSelection.selectedIndex + 1} · ${
                                  snapshot.bottleSelection.bottlesNames[
                                    snapshot.bottleSelection.selectedIndex
                                  ]
                                }`}
                  </div>
                  <div className="text-[11px] text-[#7E8796] mt-0.5">
                    {snapshot.bottleSelection.phase === 'selecting'
                      ? 'Current bottle in box is your choice'
                      : snapshot.bottleSelection.phase === 'reveal' &&
                          snapshot.bottleSelection.revealCorrectIndex !== null
                        ? `Correct: ${
                            snapshot.bottleSelection.bottlesNames[
                              snapshot.bottleSelection.revealCorrectIndex
                            ]
                          } (${Math.round(snapshot.bottleSelection.targetHz)} Hz)`
                        : 'Remember colors before the covers drop'}
                  </div>
                </div>
              </div>

              {/* Single Change Bottle action — NO Confirm button! */}
              {snapshot.bottleSelection.phase === 'selecting' && (
                <button
                  type="button"
                  data-testid="change-bottle-btn"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onCycleBottle();
                  }}
                  className="px-4 py-2.5 font-display text-sm font-bold tracking-wider uppercase border-2 border-[#38BDF8] bg-[#15181F] text-[#ECEFF4] hover:bg-[#1E293B] cursor-pointer transition-colors shrink-0"
                >
                  Change Bottle
                </button>
              )}
            </div>

            {/* Countdown bar & 4-seat picked status strip during selecting */}
            {snapshot.bottleSelection.phase === 'selecting' && (
              <div className="space-y-1.5">
                <div className="w-full h-1 bg-[#07080A] border border-[#232834] overflow-hidden">
                  <div
                    className="h-full origin-left bg-[#EAB308] transition-transform duration-75"
                    style={{
                      transform: `scaleX(${Math.max(
                        0,
                        Math.min(
                          1,
                          snapshot.bottleSelection.selectRemainingMs /
                            Math.max(1, snapshot.bottleSelection.selectWindowMs),
                        ),
                      )})`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tab">
                  <span className="text-[#7E8796]">SPACE / CLICK TO CYCLE</span>
                  <div className="flex items-center gap-2">
                    {snapshot.bottleSelection.seatPicked.map((picked, idx) => (
                      <span key={idx} className="flex items-center gap-1">
                        <span
                          className="w-2 h-2 inline-block"
                          style={{
                            backgroundColor: picked ? SEAT_TINTS[idx].hex : '#2E3545',
                          }}
                        />
                        <span className={picked ? 'text-[#ECEFF4]' : 'text-[#5C6575]'}>
                          {picked ? 'IN' : '--'}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* [04] TRAPDOOR MEMORY — Scaling flash count badge */}
        {snapshot.trapdoorCue && (
          <div className="bg-[#0C0E12] border border-[#252A36] px-3 py-1 flex items-center gap-3 font-mono-tab text-[11px]">
            <span data-testid="trapdoor-wave-badge" className="text-[#FB923C] font-bold">
              R{snapshot.trapdoorCue.waveNumber} · {snapshot.trapdoorCue.flashCount} TILES/FLASH
            </span>
            <span className="text-[#7E8796] border-l border-[#252A36] pl-3">
              {snapshot.trapdoorCue.phase === 'reveal'
                ? `FLASH ${Math.max(1, snapshot.trapdoorCue.revealBeat)}/4`
                : snapshot.trapdoorCue.phase === 'sprint'
                  ? 'SPRINT!'
                  : 'DROP'}
            </span>
          </div>
        )}

        {snapshot.ebbCue && (
          <div className="bg-[#0C0E12] border border-[#252A36] px-3 py-1 flex items-center gap-3">
            <span className="font-mono-tab text-[11px] text-[#7E8796]">SURVIVORS</span>
            <span
              data-testid="ebb-survivors"
              className="font-mono-tab text-sm font-bold text-[#4ADE80]"
            >
              {snapshot.ebbCue.survivorsLeft}/4
            </span>
          </div>
        )}

        {snapshot.fuseBar && (
          <div className="bg-[#0C0E12] border border-[#252A36] px-3 py-1 flex items-center gap-3">
            <span className="font-mono-tab text-[11px] text-[#7E8796]">
              FUSE {snapshot.fuseBar.fuseNumber}
            </span>
            <span
              className={`font-mono-tab text-sm font-bold ${
                snapshot.fuseBar.fuseRemainingMs <= 5000 ? 'text-[#EF4444]' : 'text-[#FB923C]'
              }`}
            >
              {(snapshot.fuseBar.fuseRemainingMs / 1000).toFixed(1)}s
            </span>
            <span className="font-mono-tab text-[11px] text-[#7E8796] border-l border-[#252A36] pl-3">
              SURVIVORS <strong className="text-[#ECEFF4]">{snapshot.fuseBar.survivorsLeft}/4</strong>
            </span>
          </div>
        )}
      </div>

      {/* BOTTOM 4-PLAYER TABLE SCOREBOARD */}
      <footer className="pointer-events-auto bg-[#0C0E12] border-t border-[#232834] px-2 sm:px-4 py-2">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 max-w-[1280px] mx-auto">
          {snapshot.seats.map((seat) => (
            <div
              key={seat.id}
              data-testid={`seat-row-${seat.seatIndex}`}
              className={`px-2.5 py-1.5 flex items-center justify-between gap-2 border ${
                seat.eliminated
                  ? 'bg-[#261316] border-[#7F1D1D] opacity-70'
                  : seat.hasBomb
                    ? 'bg-[#291214] border-[#EF4444]'
                    : seat.isHuman
                      ? 'bg-[#161C26] border-[#38BDF8]'
                      : 'bg-[#15181F] border-[#232834]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-6 shrink-0"
                  style={{
                    backgroundColor: seat.eliminated ? '#7F1D1D' : seat.tintHex,
                  }}
                  aria-hidden="true"
                />
                <div className="min-w-0 leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-xs font-semibold truncate ${
                        seat.eliminated ? 'text-[#9CA3AF] line-through' : 'text-[#ECEFF4]'
                      }`}
                    >
                      {seat.handle}
                    </span>
                    <span className="font-mono-tab text-[10px] text-[#7E8796]">
                      #{seat.globalRank}
                    </span>
                  </div>
                  <div
                    className={`font-mono-tab text-[10px] truncate ${
                      seat.eliminated ? 'text-[#F87171]' : 'text-[#7E8796]'
                    }`}
                  >
                    {seat.eliminated ? 'OUT' : seat.statusTag}
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0 leading-tight">
                <div
                  className={`font-mono-tab text-sm font-bold ${
                    seat.roundRaw > 0
                      ? 'text-[#4ADE80]'
                      : seat.roundRaw < 0
                        ? 'text-[#F87171]'
                        : 'text-[#ECEFF4]'
                  }`}
                >
                  {seat.roundRaw >= 0 ? `+${seat.roundRaw}` : seat.roundRaw}
                </div>
                <div className="font-mono-tab text-[10px] text-[#7E8796]">
                  Σ {seat.totalWeighted}
                </div>
              </div>
            </div>
          ))}
        </div>
      </footer>
    </div>
  );
}
