import { useRef } from 'react';
import { Box, Tooltip } from '@mui/material';
import { ChatCircle, Desktop } from '@phosphor-icons/react';
import { useModelsQuery, useModePreferencesBusy, useSelectModel } from './ModelSelector';
import { isOrchestratorProfile } from '@/features/chat/conversationMode';
import { useLiquidGlassLens } from '@/theme/LiquidGlassFilters';

export function WorkspaceModeSwitch({ disabled }: { disabled?: boolean }) {
  const { data } = useModelsQuery();
  const pending = useModePreferencesBusy();
  const select = useSelectModel();
  const switchRef = useRef<HTMLDivElement>(null);
  const { filterNode, lensStyle, pointerProps } = useLiquidGlassLens(switchRef, {
    radius: 16,
    bezel: 13,
    scale: 28,
    blur: 1.8,
  });
  const work = isOrchestratorProfile(data?.selected);
  const previewWork = select.isPending ? select.variables === 'director' : work;
  const locked = Boolean(data && !data.computerAvailable && !work);
  const choices = [
    { model: 'auto', label: 'Чат', icon: ChatCircle, active: !work },
    { model: 'director', label: 'Оркестратор', icon: Desktop, active: work },
  ];

  return (
    <>
    {filterNode}
    <Box
      ref={switchRef}
      role="group"
      data-liquid="pill"
      aria-label="Пространство ответа"
      aria-busy={pending}
      style={lensStyle}
      {...pointerProps}
      sx={{
      position: 'relative', display: 'inline-grid', gridTemplateColumns: 'repeat(2, 1fr)',
      p: .5, border: '1px solid var(--bt-hairline)', borderRadius: '14px',
      bgcolor: 'var(--bt-paper)', boxShadow: 'var(--bt-shadow-menu)', pointerEvents: 'auto', isolation: 'isolate',
    }}>
      <Box aria-hidden data-liquid-thumb="" sx={{
        position: 'absolute', top: 4, bottom: 4, left: 4,
        width: 'calc(50% - 4px)',
        transform: `translate3d(${previewWork ? '100%' : '0'}, 0, 0)`,
        bgcolor: 'var(--bt-glow)', border: '1px solid var(--bt-line)', borderRadius: '10px', boxSizing: 'border-box',
        opacity: select.isPending ? .72 : 1,
        transition: 'transform 300ms cubic-bezier(.22,1,.36,1), opacity 120ms ease-out',
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      }} />
      {choices.map(({ model, label, icon: Icon, active }) => (
        <Tooltip key={model} describeChild title={model === 'director' && locked ? 'Доступен с тарифа Pro' : ''}>
          <Box component="button" type="button" aria-pressed={active}
            aria-disabled={disabled || pending || !data || (model === 'director' && locked)}
            onClick={() => {
              if (!active && !disabled && !pending && data && (model === 'auto' || data.computerAvailable)) select.mutate(model);
            }}
            sx={{
              position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              gap: .6, border: 0, borderRadius: '9px', px: 1.1, minHeight: 34, whiteSpace: 'nowrap',
              color: active ? 'primary.light' : 'text.secondary', bgcolor: 'transparent', font: 'inherit',
              fontSize: '.8125rem', fontWeight: 650, cursor: 'pointer',
              transition: 'color 180ms ease-out, background-color 140ms ease-out',
              '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
              '&[aria-disabled=true]': { cursor: 'default' },
              '@media (pointer: coarse)': { minHeight: 44 },
              '@media (hover: hover)': { '&[aria-pressed=false]:not([aria-disabled=true]):hover': { bgcolor: 'var(--bt-overlay-faint)' } },
            }}>
            <Icon size={16} weight={active ? 'bold' : 'regular'} aria-hidden />
            {label}
          </Box>
        </Tooltip>
      ))}
    </Box>
    </>
  );
}
