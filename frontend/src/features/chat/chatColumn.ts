/** Shared reading column: messages and composer must use the same box. */
export const CHAT_COL = {
  width: '100%',
  // Wider on big screens: tables and code need the room (messages, composer and the rails share it).
  maxWidth: 'var(--bt-column, 768px)',
  '@media (prefers-reduced-motion: no-preference)': { transition: 'max-width 220ms ease-out' },
  mx: 'auto',
  px: { xs: 1.5, sm: 3 },
  boxSizing: 'border-box',
} as const;

/** Top padding so the first line is not hidden under floating chrome. */
export const HEADER_SCROLL_PAD = {
  xs: 'calc(56px + max(4px, env(safe-area-inset-top)))',
  md: 'calc(5.75rem + var(--bt-workspace-switch-offset, 0px))',
} as const;

/** Bottom padding so the last reply sits just above the floating composer. */
export const COMPOSER_SCROLL_PAD = { xs: '9.25rem', md: '9.5rem' } as const;

/** Extra room when the clarify card is docked above the composer. */
export const CLARIFY_SCROLL_PAD = { xs: '24rem', md: '23rem' } as const;
