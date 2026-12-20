import { Pause, Volume2, VolumeX } from 'lucide-react';
import { GAME_SPEC_MAP, type ArenaHudSnapshot } from '../game/types';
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
  onQuickPad: (idx: number) => void;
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
  onQuickPad,
}: ActiveHudProps) {
  const spec = GAME_SPEC_MAP[snapshot.gameId];
  const isUrgent = snapshot.timeRemainingMs <= 5000;
  const seconds = (snapshot.timeRemainingMs / 1000).toFixed(2);

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between">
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
            {snapshot.trapdoorCue && (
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
        <div className="bg-[#0C0E12]/95 border border-[#252A36] px-3 py-1 flex items-center gap-2">
          {snapshot.trapdoorCue && (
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
      <div className="flex-1 flex flex-col items-center justify-start pt-6 px-4">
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

      {/* Game-Specific Quick Strip (Bottle Chime pads 1/2/3 or Hot Potato Fuse Clock) */}
      <div className="flex flex-col items-center gap-2 pb-1">
        {snapshot.pitchBar && (
          <div className="pointer-events-auto bg-[#0C0E12] border border-[#252A36] px-2.5 py-1.5 flex items-center gap-2">
            <span className="font-mono-tab text-[11px] text-[#EAB308] mr-1">
              REF {Math.round(snapshot.pitchBar.targetHz)} Hz
            </span>
            {[0, 1, 2].map((i) => (
              <button
                key={i}
                type="button"
                tabIndex={-1}
                onClick={() => onQuickPad(i)}
                className={`px-3 py-1 font-mono-tab text-xs font-bold border cursor-pointer transition-colors ${
                  snapshot.pitchBar!.activeIndex === i
                    ? 'bg-[#EAB308] border-[#EAB308] text-[#07080A]'
                    : 'bg-[#15181F] border-[#2D3545] text-[#ECEFF4] hover:border-[#EAB308]'
                }`}
              >
                Pad {i + 1} · {Math.round(snapshot.pitchBar!.bottlesHz[i])} Hz
              </button>
            ))}
          </div>
        )}

        {snapshot.fuseBar && (
          <div className="bg-[#0C0E12] border border-[#252A36] px-3 py-1 flex items-center gap-3">
            <span className="font-mono-tab text-[11px] text-[#7E8796]">
              FUSE {snapshot.fuseBar.fuseNumber}/2
            </span>
            <span
              className={`font-mono-tab text-sm font-bold ${
                snapshot.fuseBar.fuseRemainingMs <= 5000 ? 'text-[#EF4444]' : 'text-[#FB923C]'
              }`}
            >
              {(snapshot.fuseBar.fuseRemainingMs / 1000).toFixed(1)}s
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
                seat.hasBomb
                  ? 'bg-[#291214] border-[#EF4444]'
                  : seat.isHuman
                    ? 'bg-[#161C26] border-[#38BDF8]'
                    : 'bg-[#15181F] border-[#232834]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-6 shrink-0"
                  style={{ backgroundColor: seat.tintHex }}
                  aria-hidden="true"
                />
                <div className="min-w-0 leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-[#ECEFF4] truncate">
                      {seat.handle}
                    </span>
                    <span className="font-mono-tab text-[10px] text-[#7E8796]">
                      #{seat.globalRank}
                    </span>
                  </div>
                  <div className="font-mono-tab text-[10px] text-[#7E8796] truncate">
                    {seat.statusTag}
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
