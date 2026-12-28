import { Box, LinearProgress, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

type Props = {
  label: string;
  used: number;
  limit: number;
  remaining?: number | null;
  caption?: string;
  icon?: ReactNode;
  count?: boolean;
};

export function UsageMeter({ label, used, limit, remaining, caption, icon, count }: Props) {
  const left = remaining ?? Math.max(0, limit - used);
  const ratio = limit > 0 ? Math.min(1, used / limit) : 0;
  const leftLabel = count
    ? `${left} из ${limit}`
    : limit > 0 ? `${Math.min(100, Math.ceil(100 * left / limit))}% осталось` : '—';
  const tight = ratio >= 0.9;
  const warn = ratio >= 0.75 && !tight;
  const barColor = tight ? 'error.main' : warn ? 'var(--bt-answer-warning)' : 'primary.main';
  const textColor = tight ? 'error.main' : warn ? 'var(--bt-answer-warning)' : 'text.primary';

  return (
    <Box sx={{ minWidth: 0 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 0.75 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0, color: 'text.secondary' }}>
          {icon}
          <Typography variant="body2" sx={{ fontWeight: 600, color: 'text.primary', letterSpacing: '-0.015em' }}>
            {label}
          </Typography>
        </Stack>
        <Box
          component="span"
          sx={{
            px: 0.9,
            py: 0.2,
            borderRadius: '999px',
            bgcolor: tight ? 'var(--bt-danger-soft)' : warn ? 'var(--bt-answer-warning-bg)' : 'var(--bt-overlay-faint)',
            border: '1px solid var(--bt-hairline)',
            fontSize: '0.75rem',
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
            color: textColor,
          }}
        >
          {leftLabel}
        </Box>
      </Stack>
      <LinearProgress
        variant="determinate"
        value={ratio * 100}
        aria-label={`Использовано: ${label}`}
        sx={{
          height: 8,
          borderRadius: 99,
          bgcolor: 'var(--bt-overlay)',
          '& .MuiLinearProgress-bar': {
            borderRadius: 99,
            bgcolor: barColor,
            transition: 'transform 450ms cubic-bezier(0.22, 1, 0.36, 1), background-color 200ms ease-out',
            '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
          },
        }}
      />
      {caption ? (
        <Typography sx={{ color: 'text.secondary', display: 'block', mt: 0.6, fontSize: '0.75rem', lineHeight: 1.4 }}>
          {caption}
        </Typography>
      ) : null}
    </Box>
  );
}
