import { alpha } from '@mui/material/styles';

function colors(bg: string, sidebar: string, paper: string, surface: string, elevated: string,
  ink: string, secondary: string, muted: string, accent: string, hover: string) {
  return { bg, sidebar, paper, surface, elevated, ink, secondary, muted, accent, hover };
}

export const palettes = {
  classic: {
    label: 'Классика',
    light: colors('#f3f7f8','#eef4f5','#ffffff','#e7eef0','#ffffff','#122024','#3d5157','#50646a','#076a8a','#075773'),
    dark: colors('#0c1012','#10161a','#161c1e','#12181a','#1c2427','#f2f4f5','#c5cbce','#b0b8bb','#51bde6','#36a7d2'),
  },
  iris: {
    label: 'Ирис',
    light: colors('#f8f6ff','#eeeafb','#fefeff','#eae5fa','#ffffff','#241c3d','#534770','#635581','#6036ad','#502593'),
    dark: colors('#141120','#1b172b','#211d33','#1d192f','#2b2541','#f5f1ff','#d6cdec','#bdb2d9','#c0a3ff','#ab89f3'),
  },
  pine: {
    label: 'Хвоя',
    light: colors('#f3f8f3','#e5f1e9','#fdfffc','#e1ede5','#ffffff','#102c23','#37574b','#496657','#086348','#095339'),
    dark: colors('#0d1916','#11221e','#172b25','#142620','#1e342d','#ecfaf1','#bdddcf','#a6c8ba','#68d9ac','#4ac499'),
  },
  sand: {
    label: 'Песок',
    light: colors('#fbf6eb','#f3e9d8','#fffdf7','#f2e7d4','#fffef9','#30251c','#614e38','#705e49','#92431b','#783510'),
    dark: colors('#1b1612','#231d16','#2b231b','#261f18','#362c22','#fff5e3','#e4d1b6','#cdb89d','#f4bd76','#e4a654'),
  },
  tide: {
    label: 'Прилив',
    light: colors('#f3f7ff','#e6eefa','#ffffff','#e2ebfb','#fcfdff','#132545','#354d71','#485f82','#224fae','#193f91'),
    dark: colors('#0a1325','#101d34','#15233c','#122038','#1d3050','#f1f6ff','#c6d9f4','#abbeda','#8ebaff','#72a4f6'),
  },
  berry: {
    label: 'Вишня',
    light: colors('#fff6f7','#f8e9ed','#fffdfd','#f8e5eb','#ffffff','#371c2a','#674455','#795267','#a02255','#841644'),
    dark: colors('#1c1018','#26151f','#2f1d27','#291922','#3b2330','#fff0f5','#edcbd8','#d6aebe','#ff99bb','#ed80a6'),
  },
  liquid: {
    label: 'Liquid Glass',
    light: colors('#e7f0fb','#dde8f6','#f7fbff','#dce7f5','#ffffff','#0e1b2a','#354b63','#526a85','#0a7aff','#0062d6'),
    dark: colors('#070d19','#0b1426','#101d35','#0d182d','#162642','#f2f7ff','#bdd0e8','#8ea8c7','#54b8ff','#2ea3ff'),
  },
};
export type PaletteId = keyof typeof palettes;
export const paletteIds = Object.keys(palettes) as PaletteId[];

export function colorTokens(c: ReturnType<typeof colors>, dark: boolean) {
  const tint = (amount: number) => alpha(c.accent, amount);
  return {
    '--bt-bg': c.bg, '--bt-sidebar': c.sidebar, '--bt-paper': c.paper,
    '--bt-surface': c.surface, '--bt-panel': dark ? c.surface : c.paper,
    '--bt-elevated': c.elevated, '--bt-ink': c.ink, '--bt-ink-2': c.secondary,
    '--bt-ink-muted': c.muted, '--bt-accent': c.accent, '--bt-answer-info': c.accent,
    '--bt-answer-info-bg': tint(.08), '--bt-nav': alpha(c.bg,.92),
    '--bt-fade-solid': c.bg, '--bt-fade': alpha(c.bg,dark ? .55 : .78),
    '--bt-fade-mid': alpha(c.bg,dark ? .18 : .28),
    '--bt-glow': tint(.1), '--bt-glow-strong': tint(.17), '--bt-line': tint(.32),
    '--bt-wash-1': tint(.12), '--bt-wash-2': tint(.06), '--bt-wash-3': tint(.04),
    '--bt-halo': dark ? '0 0 22px '+tint(.22) : 'none',
    '--bt-halo-strong': dark ? '0 0 28px '+tint(.32) : 'none',
    '--bt-composer-shadow-focus': '0 0 0 1px '+tint(.65)+', 0 0 0 5px '+tint(.12)+', var(--bt-composer-shadow)',
  };
}
