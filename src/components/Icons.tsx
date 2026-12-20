import type { TrapdoorIcon } from '../game/types';

export function ArenaEmblem({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" className={className} aria-hidden="true" fill="none">
      <rect x="2" y="2" width="32" height="32" stroke="#38BDF8" strokeWidth="2" fill="#07080A" />
      <line x1="18" y1="6" x2="18" y2="30" stroke="#252A36" strokeWidth="1.5" />
      <line x1="6" y1="18" x2="30" y2="18" stroke="#252A36" strokeWidth="1.5" />
      <circle cx="11" cy="11" r="3" fill="#38BDF8" />
      <circle cx="25" cy="11" r="3" fill="#FB923C" />
      <circle cx="11" cy="25" r="3" fill="#4ADE80" />
      <circle cx="25" cy="25" r="3" fill="#F87171" />
      <rect x="14.5" y="14.5" width="7" height="7" fill="#ECEFF4" />
    </svg>
  );
}

export function TrapdoorSvgIcon({
  icon,
  className = 'w-6 h-6',
}: {
  icon: TrapdoorIcon;
  className?: string;
}) {
  switch (icon) {
    case 'star':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="#FACC15" aria-hidden="true">
          <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5-4.8-4.6 6.6-.9L12 2.5z" />
        </svg>
      );
    case 'gear':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="#38BDF8" aria-hidden="true">
          <path d="M10.2 2h3.6l.6 2.5 2.1.9 2.2-1.4 2.5 2.5-1.4 2.2.9 2.1 2.5.6v3.6l-2.5.6-.9 2.1 1.4 2.2-2.5 2.5-2.2-1.4-2.1.9-.6 2.5h-3.6l-.6-2.5-2.1-.9-2.2 1.4-2.5-2.5 1.4-2.2-.9-2.1-2.5-.6v-3.6l2.5-.6.9-2.1-1.4-2.2 2.5-2.5 2.2 1.4 2.1-.9L10.2 2zm1.8 7a3 3 0 100 6 3 3 0 000-6z" />
        </svg>
      );
    case 'padlock':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="#4ADE80" aria-hidden="true">
          <path d="M7 10V7.5a5 5 0 0110 0V10h1.5A1.5 1.5 0 0120 11.5v8.5a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 20v-8.5A1.5 1.5 0 015.5 10H7zm2.2 0h5.6V7.5a2.8 2.8 0 00-5.6 0V10z" />
        </svg>
      );
    case 'gem':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="#E879F9" aria-hidden="true">
          <path d="M12 2L20 9.5 12 22 4 9.5 12 2z" />
        </svg>
      );
    case 'skull':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="#F87171" aria-hidden="true">
          <path d="M12 2.5a7.5 7.5 0 00-5 13.1V19a1.5 1.5 0 001.5 1.5h7A1.5 1.5 0 0017 19v-3.4a7.5 7.5 0 00-5-13.1zM9.2 13a1.6 1.6 0 110-3.2 1.6 1.6 0 010 3.2zm5.6 0a1.6 1.6 0 110-3.2 1.6 1.6 0 010 3.2z" />
        </svg>
      );
  }
}
