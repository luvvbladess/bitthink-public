import { Box, IconButton, Tooltip } from '@mui/material';
import { palettes, paletteIds } from '@/theme/palettes';
import { Check, Desktop, Moon, Sun } from '@phosphor-icons/react';
import { useColorMode } from '@/theme/ColorMode';
import { headerIconBtnSx } from '@/theme/effects';

export function ColorModeToggle() {
  const { mode, toggle } = useColorMode();
  const next = mode === 'dark' ? 'светлую' : 'тёмную';
  const label = `Включить ${next} тему`;

  return (
    <Tooltip title={label}>
      <IconButton onClick={toggle} sx={headerIconBtnSx} aria-label={label}>
        {mode === 'dark' ? <Sun size={22} weight="bold" /> : <Moon size={22} weight="bold" />}
      </IconButton>
    </Tooltip>
  );
}

export function ColorModeSwitch() {
  const { preference, setPreference, mode, palette, setPalette } = useColorMode();
  const options: { id: typeof preference; label: string; icon: typeof Desktop }[] = [
    { id: 'system', label: 'Система', icon: Desktop },
    { id: 'light', label: 'Светлая', icon: Sun },
    { id: 'dark', label: 'Тёмная', icon: Moon },
  ];
  const activeIndex = Math.max(0, options.findIndex((o) => o.id === preference));

  return (
    <>
    <Box
      role="radiogroup"
      aria-label="Тема оформления"
      sx={{
        position: 'relative',
        isolation: 'isolate',
        display: 'grid',
        gridTemplateColumns: 'repeat(3, 1fr)',
        gap: 0,
        p: 0.5,
        borderRadius: '14px',
        bgcolor: 'var(--bt-overlay-faint)',
        border: '1px solid var(--bt-hairline)',
      }}
    >
      <Box
        aria-hidden
        sx={{
          position: 'absolute',
          top: 4,
          bottom: 4,
          left: 4,
          width: 'calc((100% - 8px) / 3)',
          transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
          borderRadius: '10px',
          bgcolor: 'primary.main',
          transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
        }}
      />
      {options.map((option) => {
        const selected = preference === option.id;
        const Icon = option.icon;
        return (
          <Box
            key={option.id}
            component="button"
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onKeyDown={event => {
              if (!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(event.key)) return;
              event.preventDefault();
              const delta = ['ArrowLeft','ArrowUp'].includes(event.key) ? -1 : 1;
              const index = (options.indexOf(option) + delta + options.length) % options.length;
              event.currentTarget.parentElement?.querySelectorAll('button')[index]?.focus();
              setPreference(options[index].id);
            }}
            onClick={() => setPreference(option.id)}
            sx={{
              position: 'relative',
              zIndex: 1,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.65,
              minHeight: 44,
              px: 0.75,
              minWidth: 0,
              border: 0,
              cursor: 'pointer',
              font: 'inherit',
              fontSize: '0.875rem',
              fontWeight: selected ? 600 : 500,
              borderRadius: '10px',
              color: selected ? 'primary.contrastText' : 'text.secondary',
              bgcolor: 'transparent',
              WebkitTapHighlightColor: 'transparent',
              transition:
                'color 180ms cubic-bezier(0.23, 1, 0.32, 1), transform 140ms cubic-bezier(0.23, 1, 0.32, 1)',
              '@media (hover: hover) and (pointer: fine)': {
                '&:hover': {
                  color: selected ? 'primary.contrastText' : 'text.primary',
                },
              },
              '&:active': {
                transform: 'scale(0.98)',
              },
            }}
          >
            <Icon size={15} weight={selected ? 'bold' : 'regular'} aria-hidden />
            {option.label}
          </Box>
        );
      })}
    </Box>
    <Box role="radiogroup" aria-label="Палитра" sx={{
      mt: 2, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 126px), 1fr))',
      gap: 1.25, '@media (min-width: 600px)': { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' },
    }}>
      {paletteIds.map(id => {
        const c = palettes[id][mode];
        const selected = id === palette;
        const isLiquid = id === 'liquid';
        return (
          <Box component="label" key={id} sx={{
            cursor: 'pointer', position: 'relative', borderRadius: '13px', p: '4px',
            border: '1px solid', borderColor: selected ? 'primary.main' : 'var(--bt-hairline)',
            boxShadow: selected ? '0 0 0 1px var(--bt-accent)' : 'none',
            '&:has(input:focus-visible)': { outline: '2px solid var(--bt-accent)', outlineOffset: 3 },
            '@media (prefers-reduced-motion: no-preference)': {
              transition: 'transform .18s ease, border-color .18s ease',
              '@media (hover: hover)': { '&:hover': { transform: 'translateY(-2px)', borderColor: 'primary.main' } },
              '&:active': { transform: 'scale(.98)' },
            },
          }}>
            <input type="radio" name="bit-think-palette" value={id} checked={selected}
              onChange={() => setPalette(id)} style={{ position:'absolute', opacity:0, width:1, height:1 }} />
            <Box aria-hidden sx={{
              display:'flex', height:76, borderRadius:'9px', overflow:'hidden', bgcolor:c.bg,
              ...(isLiquid && {
                backgroundImage: mode === 'dark'
                  ? 'linear-gradient(135deg, #06132d 0%, #0b224f 48%, #07142b 100%), radial-gradient(circle at 18% 20%, rgba(56,189,248,.62), transparent 50%), radial-gradient(circle at 82% 76%, rgba(139,92,246,.52), transparent 52%)'
                  : 'linear-gradient(135deg, #cbe6ff 0%, #dff0ff 48%, #ede8ff 100%), radial-gradient(circle at 18% 20%, rgba(56,189,248,.52), transparent 52%), radial-gradient(circle at 82% 76%, rgba(167,139,250,.42), transparent 54%)',
                backgroundBlendMode: 'screen, normal, normal',
              }),
            }}>
              <Box sx={{
                width:'23%', p:'9px 5%', display:'grid', alignContent:'start', gap:'5px',
                bgcolor: isLiquid ? (mode === 'dark' ? 'rgba(14,28,56,.34)' : 'rgba(255,255,255,.32)') : c.sidebar,
                ...(isLiquid && { backdropFilter: 'blur(10px)', borderRight: mode === 'dark' ? '1px solid rgba(255,255,255,.26)' : '1px solid rgba(255,255,255,.85)' }),
              }}>
                <Box sx={{ bgcolor:c.accent, width:9, height:9, borderRadius:'3px', mb:.5 }} />
                {[100,75,90].map(w => <Box key={w} sx={{ height:3, borderRadius:2, width:w+'%', bgcolor:c.muted, opacity:.58 }} />)}
              </Box>
              <Box sx={{ flex:1, px:'7%', py:'9px', display:'grid', gap:'5px' }}>
                <Box sx={{
                  justifySelf:'end', width:'55%', height:12, borderRadius:2,
                  bgcolor: isLiquid ? (mode === 'dark' ? 'rgba(64,148,255,.34)' : 'rgba(255,255,255,.58)') : c.accent,
                  ...(isLiquid && { border: mode === 'dark' ? '1px solid rgba(255,255,255,.32)' : '1px solid rgba(255,255,255,.94)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.7)' }),
                }} />
                <Box sx={{ height:4, width:'84%', bgcolor:c.ink, borderRadius:1, mt:.4 }} />
                <Box sx={{ height:3, width:'61%', bgcolor:c.secondary, borderRadius:1 }} />
                <Box sx={{
                  mt:.4,
                  bgcolor: isLiquid ? (mode === 'dark' ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.36)') : c.paper,
                  border: isLiquid
                    ? (mode === 'dark' ? '1px solid rgba(255,255,255,.32)' : '1px solid rgba(255,255,255,.95)')
                    : '1px solid '+c.muted+'55',
                  boxShadow: isLiquid ? 'inset 0 1px 0 rgba(255,255,255,.8), 0 4px 10px rgba(8,24,56,.18)' : 'none',
                  borderRadius:4, p:'3px', display:'flex', justifyContent:'end',
                }}>
                  <Box sx={{ width:8, height:8, borderRadius:'50%', bgcolor:c.accent }} />
                </Box>
              </Box>
            </Box>
            <Box sx={{ px:1, pt:1, pb:.5, display:'flex', alignItems:'center', justifyContent:'space-between', fontSize:14, fontWeight:550 }}>
              {palettes[id].label}
              {selected && <Check size={17} color={c.accent} weight="bold" aria-hidden />}
            </Box>
          </Box>
        );
      })}
    </Box>
    </>
  );
}
