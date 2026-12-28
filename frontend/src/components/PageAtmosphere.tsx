import { Box } from '@mui/material';
import { useLocation } from 'react-router-dom';
import { useColorMode } from '@/theme/ColorMode';

// The product itself (chat, settings, billing, admin) is a flat canvas: depth comes from tone and
// hairlines, like the assistants people compare it to. Only the public pages get one soft light,
// unless the user opts into the Liquid Glass theme where fluid silk ribbons drive real refraction.
const PUBLIC_PATHS = new Set(['/', '/login', '/register', '/privacy']);

export function PageAtmosphere() {
  const { pathname } = useLocation();
  const { palette } = useColorMode();

  if (palette === 'liquid') {
    return <Box aria-hidden className="bt-liquid-atmosphere" />;
  }

  if (!PUBLIC_PATHS.has(pathname)) return null;
  return (
    <Box
      aria-hidden
      sx={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        pointerEvents: 'none',
        background: 'radial-gradient(ellipse 70% 42% at 50% -8%, var(--bt-wash-1), transparent 62%)',
      }}
    />
  );
}
