import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';

interface TouchPadProps {
  onMove: (dx: number, dz: number) => void;
  onAction: () => void;
}

export function TouchPad({ onMove, onAction }: TouchPadProps) {
  const stop = () => onMove(0, 0);

  return (
    <div className="md:hidden fixed bottom-[88px] inset-x-3 z-20 flex items-end justify-between pointer-events-none">
      <div className="pointer-events-auto grid grid-cols-3 gap-1 w-32 h-32">
        <div />
        <button
          type="button"
          aria-label="Move North"
          onPointerDown={() => onMove(0, -1)}
          onPointerUp={stop}
          onPointerLeave={stop}
          onPointerCancel={stop}
          className="bg-[#0C0E12]/90 border border-[#38BDF8]/50 text-[#ECEFF4] flex items-center justify-center active:bg-[#38BDF8] active:text-[#07080A]"
        >
          <ArrowUp className="w-5 h-5" />
        </button>
        <div />
        <button
          type="button"
          aria-label="Move West"
          onPointerDown={() => onMove(-1, 0)}
          onPointerUp={stop}
          onPointerLeave={stop}
          onPointerCancel={stop}
          className="bg-[#0C0E12]/90 border border-[#38BDF8]/50 text-[#ECEFF4] flex items-center justify-center active:bg-[#38BDF8] active:text-[#07080A]"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div />
        <button
          type="button"
          aria-label="Move East"
          onPointerDown={() => onMove(1, 0)}
          onPointerUp={stop}
          onPointerLeave={stop}
          onPointerCancel={stop}
          className="bg-[#0C0E12]/90 border border-[#38BDF8]/50 text-[#ECEFF4] flex items-center justify-center active:bg-[#38BDF8] active:text-[#07080A]"
        >
          <ArrowRight className="w-5 h-5" />
        </button>
        <div />
        <button
          type="button"
          aria-label="Move South"
          onPointerDown={() => onMove(0, 1)}
          onPointerUp={stop}
          onPointerLeave={stop}
          onPointerCancel={stop}
          className="bg-[#0C0E12]/90 border border-[#38BDF8]/50 text-[#ECEFF4] flex items-center justify-center active:bg-[#38BDF8] active:text-[#07080A]"
        >
          <ArrowDown className="w-5 h-5" />
        </button>
        <div />
      </div>

      <button
        type="button"
        aria-label="Action Lock"
        onPointerDown={onAction}
        className="pointer-events-auto w-16 h-16 bg-[#38BDF8] text-[#07080A] font-display text-sm font-bold tracking-wider uppercase border border-[#ECEFF4]/40 active:bg-[#ECEFF4]"
      >
        LOCK
      </button>
    </div>
  );
}
