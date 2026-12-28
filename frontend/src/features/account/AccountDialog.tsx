import type { ReactNode } from 'react';
import { Box, DialogContent, Divider, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Brain, CreditCard, GoogleLogo, Palette, SlidersHorizontal, SquaresFour, User } from '@phosphor-icons/react';
import { apiFetch } from '@/api/client';
import type { Subscription } from '@/api/billing';
import { TIER_LABELS } from '@/constants/tiers';
import { useAuthStore } from '@/stores/authStore';
import { useAccountDialogStore, type AccountDialogTab } from '@/stores/accountDialogStore';
import { MarketDialog } from '@/features/settings/MarketDialog';
import { MemorySection } from '@/features/settings/MemorySection';
import { SkillsSection } from '@/features/settings/SkillsSection';
import { GoogleSection } from '@/features/settings/GoogleSection';
import { AppearancePanel, InstructionsPanel, ProfilePanel } from '@/features/settings/SettingsPanels';
import { BillingContent, billingLede } from '@/features/account/BillingContent';
import { HOVER_FINE } from '@/theme/effects';

interface TabMeta {
  id: AccountDialogTab;
  label: string;
  title: string;
  hint?: string;
  icon: ReactNode;
}

const SETTINGS_TABS: TabMeta[] = [
  {
    id: 'profile',
    label: 'Профиль',
    title: 'Профиль',
    hint: 'Имя, фотография профиля и переход к тарифу.',
    icon: <User size={17} weight="bold" />,
  },
  {
    id: 'appearance',
    label: 'Оформление',
    title: 'Оформление',
    hint: 'В режиме «Система» яркость меняется вместе с темой устройства. Палитра сохраняется.',
    icon: <Palette size={17} weight="bold" />,
  },
  {
    id: 'memory',
    label: 'Память',
    title: 'Память',
    hint: 'Сюда попадают устойчивые предпочтения: тон, формат, язык. Не текущие задачи и не прошлые файлы.',
    icon: <Brain size={17} weight="bold" />,
  },
  {
    id: 'skills',
    label: 'Скилы',
    title: 'Скилы',
    hint: 'Свои действуют в любом чате. Из общих: часть везде, остальные только в Оркестраторе.',
    icon: <SquaresFour size={17} weight="bold" />,
  },
  {
    id: 'google',
    label: 'Google',
    title: 'Google',
    hint: 'Оркестратор читает вашу почту Gmail и файлы Диска, смотрит календарь и по вашей просьбе добавляет в него встречи.',
    icon: <GoogleLogo size={17} weight="bold" />,
  },
  {
    id: 'instructions',
    label: 'Как отвечать',
    title: 'Как отвечать',
    hint: 'Эти правила добавляются ко всем новым ответам. Модель и глубину размышлений выбираете в чате.',
    icon: <SlidersHorizontal size={17} weight="bold" />,
  },
];

const BILLING_TAB: TabMeta = {
  id: 'billing',
  label: 'Кабинет',
  title: 'Тариф и лимиты',
  icon: <CreditCard size={17} weight="bold" />,
};

const ALL_TABS: TabMeta[] = [...SETTINGS_TABS, BILLING_TAB];

export default function AccountDialog() {
  const tab = useAccountDialogStore((s) => s.tab);
  const setTab = useAccountDialogStore((s) => s.setTab);
  const close = useAccountDialogStore((s) => s.close);
  const user = useAuthStore((s) => s.user);

  const { data: sub } = useQuery<Subscription>({
    queryKey: ['subscription'],
    queryFn: () => apiFetch('/billing/subscription'),
    staleTime: 30_000,
    enabled: Boolean(tab),
  });

  if (!tab) return null;

  const activeTab = ALL_TABS.find((item) => item.id === tab) || SETTINGS_TABS[0];
  const tierKey = sub?.tier || user?.subscription_tier;
  const tierLabel = tierKey ? sub?.name || TIER_LABELS[tierKey] || tierKey : null;
  const isBilling = tab === 'billing';
  const dialogId = isBilling ? 'billing-dialog-title' : 'settings-dialog-title';
  const dialogTitle = isBilling ? 'Кабинет' : 'Настройки';

  const renderDesktopItem = (item: TabMeta, badge?: string | null) => {
    const selected = tab === item.id;
    return (
      <Box
        key={item.id}
        component="button"
        type="button"
        onClick={() => setTab(item.id)}
        aria-current={selected ? 'page' : undefined}
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          width: '100%',
          minHeight: 40,
          px: 1.25,
          py: 0.75,
          borderRadius: '10px',
          border: '1px solid',
          borderColor: selected ? 'var(--bt-line)' : 'transparent',
          bgcolor: selected ? 'var(--bt-glow)' : 'transparent',
          color: selected ? 'primary.light' : 'text.secondary',
          font: 'inherit',
          fontSize: '0.875rem',
          fontWeight: selected ? 600 : 500,
          textAlign: 'left',
          cursor: 'pointer',
          transition: 'color 150ms ease-out, background-color 150ms ease-out, border-color 150ms ease-out',
          [HOVER_FINE]: {
            '&:hover': {
              color: selected ? 'primary.light' : 'text.primary',
              bgcolor: selected ? 'var(--bt-glow)' : 'var(--bt-overlay-faint)',
            },
          },
          '&:focus-visible': { outline: '2px solid var(--bt-accent)', outlineOffset: 2 },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
          <Box component="span" sx={{ display: 'grid', placeItems: 'center', opacity: selected ? 1 : 0.78, flexShrink: 0 }}>
            {item.icon}
          </Box>
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {item.label}
          </Box>
        </Box>
        {badge ? (
          <Box
            component="span"
            sx={{
              flexShrink: 0,
              px: 0.75,
              py: 0.15,
              borderRadius: '999px',
              bgcolor: selected ? 'var(--bt-panel)' : 'var(--bt-overlay-faint)',
              border: '1px solid var(--bt-hairline)',
              fontSize: '0.6875rem',
              fontWeight: 600,
              color: selected ? 'primary.light' : 'text.muted',
            }}
          >
            {badge}
          </Box>
        ) : null}
      </Box>
    );
  };

  return (
    <MarketDialog
      open={Boolean(tab)}
      title={dialogTitle}
      id={dialogId}
      maxWidth={980}
      onClose={close}
    >
      <Box
        sx={{
          display: 'flex',
          flexDirection: { xs: 'column', md: 'row' },
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
          borderTop: '1px solid var(--bt-hairline)',
        }}
      >
        <Box
          component="nav"
          aria-label="Разделы настроек и кабинета"
          sx={{
            display: { xs: 'flex', md: 'none' },
            gap: 0.75,
            px: 2,
            py: 1.25,
            overflowX: 'auto',
            flexShrink: 0,
            borderBottom: '1px solid var(--bt-hairline)',
            bgcolor: 'var(--bt-sidebar)',
            scrollbarWidth: 'none',
            '&::-webkit-scrollbar': { display: 'none' },
          }}
        >
          {ALL_TABS.map((item) => {
            const selected = tab === item.id;
            return (
              <Box
                key={item.id}
                component="button"
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={selected ? 'page' : undefined}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.65,
                  flexShrink: 0,
                  minHeight: 36,
                  px: 1.35,
                  py: 0.65,
                  borderRadius: '999px',
                  border: '1px solid',
                  borderColor: selected ? 'var(--bt-line)' : 'var(--bt-hairline)',
                  bgcolor: selected ? 'var(--bt-glow)' : 'var(--bt-panel)',
                  color: selected ? 'primary.light' : 'text.secondary',
                  font: 'inherit',
                  fontSize: '0.8125rem',
                  fontWeight: selected ? 600 : 500,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                }}
              >
                {item.icon}
                {item.label}
              </Box>
            );
          })}
        </Box>

        <Box
          component="nav"
          aria-label="Разделы настроек и кабинета"
          sx={{
            display: { xs: 'none', md: 'flex' },
            flexDirection: 'column',
            width: 224,
            flexShrink: 0,
            bgcolor: 'var(--bt-sidebar)',
            borderRight: '1px solid var(--bt-hairline)',
            p: 1.5,
            overflowY: 'auto',
          }}
        >
          <Typography sx={{ px: 1.25, pb: 0.65, fontSize: '0.75rem', fontWeight: 600, color: 'text.muted' }}>
            Настройки
          </Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.35 }}>
            {SETTINGS_TABS.map((item) => renderDesktopItem(item))}
          </Box>
          <Divider sx={{ my: 1.5, borderColor: 'var(--bt-hairline)' }} />
          <Typography sx={{ px: 1.25, pb: 0.65, fontSize: '0.75rem', fontWeight: 600, color: 'text.muted' }}>
            Аккаунт
          </Typography>
          {renderDesktopItem(BILLING_TAB, tierLabel)}
        </Box>

        <DialogContent
          key={tab}
          sx={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            overflowY: 'auto',
            px: { xs: 2, sm: 3.5 },
            py: { xs: 2, sm: 3 },
          }}
        >
          <Box sx={{ maxWidth: 660, mx: 'auto' }}>
            <Box sx={{ mb: 2.25 }}>
              <Typography component="h3" sx={{ fontSize: '1.125rem', fontWeight: 600, letterSpacing: '-0.02em' }}>
                {activeTab.title}
              </Typography>
              {(isBilling ? billingLede(sub) : activeTab.hint) ? (
                <Typography sx={{ color: 'text.secondary', mt: 0.4, fontSize: '0.875rem', lineHeight: 1.5, maxWidth: '52ch' }}>
                  {isBilling ? billingLede(sub) : activeTab.hint}
                </Typography>
              ) : null}
            </Box>

            {tab === 'profile' && <ProfilePanel onOpenBilling={() => setTab('billing')} />}
            {tab === 'appearance' && <AppearancePanel />}
            {tab === 'memory' && <MemorySection />}
            {tab === 'skills' && <SkillsSection />}
            {tab === 'google' && <GoogleSection />}
            {tab === 'instructions' && <InstructionsPanel />}
            {tab === 'billing' && <BillingContent onOpenSettings={() => setTab('profile')} />}
          </Box>
        </DialogContent>
      </Box>
    </MarketDialog>
  );
}
