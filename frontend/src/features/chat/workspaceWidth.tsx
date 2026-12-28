import { useState } from 'react';
import { Box, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';

const settings = {
  compact: { label: 'Компактная', chat: 832, work: 900 },
  standard: { label: 'Стандартная', chat: 960, work: 1100 },
  wide: { label: 'Широкая', chat: 1100, work: 1260 },
};
type Width = keyof typeof settings;
const key = 'bt.workspace.width';
function readWidth(): Width {
  try {
    const value = localStorage.getItem(key);
    if (value === 'compact' || value === 'wide') return value;
  } catch { /* Storage unavailable */ }
  return 'standard';
}

export function useWorkspaceWidth(work: boolean) {
  const [width] = useState(readWidth);
  const preset = settings[width];
  return {
    '--bt-column': { xs: '768px', md: (work ? preset.work : preset.chat) + 48 + 'px' },
  };
}

export function WidthSetting() {
  const [width, setWidth] = useState(readWidth);
  return <Box sx={{ display: { xs: 'none', md: 'block' }, mt: 3 }}>
    <Typography sx={{ mb: 1, fontWeight: 600 }}>Ширина рабочей области</Typography>
    <ToggleButtonGroup exclusive value={width} aria-label="Ширина рабочей области" onChange={(_, value: Width | null) => {
      if (!value) return;
      setWidth(value);
      try { localStorage.setItem(key, value); } catch { /* Private browsing */ }
    }}>
      {Object.entries(settings).map(([id, item]) => <ToggleButton key={id} value={id} sx={{ px: 2, textTransform: 'none' }}>{item.label}</ToggleButton>)}
    </ToggleButtonGroup>
    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Чат до {settings[width].chat} пикселей, Оркестратор до {settings[width].work}.</Typography>
  </Box>;
}
