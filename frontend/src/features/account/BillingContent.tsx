import type { ReactNode } from 'react';
import { Alert, Box, Button, Skeleton, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarBlank, ChatText, Gear, Image, Lightning } from '@phosphor-icons/react';
import { apiFetch } from '@/api/client';
import { formatResetIn, orderedUsageWindows, WINDOW_LABELS, type Plan, type Subscription, type UsageWindow } from '@/api/billing';
import { UsageMeter } from '@/components/UsageMeter';
import { TIER_LABELS, formatRub, formatUsd } from '@/constants/tiers';
import { AccountSection } from '@/features/account/AccountChrome';
import { HOVER_FINE } from '@/theme/effects';

function windowCaption(win?: UsageWindow, idle?: string): string | undefined {
  if (!win?.limit) return idle;
  if (win.active && win.resets_at) return `обновится через ${formatResetIn(win.resets_at)}`;
  if (!win.active) return idle;
  return undefined;
}

function WindowMeters({
  family,
}: {
  family?: { session?: UsageWindow; week?: UsageWindow; month?: UsageWindow };
}) {
  return (
    <Stack spacing={1.75}>
      {orderedUsageWindows(family).map(({ key, window }) => (
        <UsageMeter
          key={key}
          label={WINDOW_LABELS[key]}
          used={window?.used || 0}
          limit={window?.limit || 0}
          remaining={window?.remaining}
          caption={windowCaption(window, key === 'session' ? 'начнётся с первого сообщения' : undefined)}
        />
      ))}
    </Stack>
  );
}

function PoolBlock({
  icon,
  title,
  hint,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: hint ? 0.5 : 1.5 }}>
        <Box sx={{ color: 'primary.light', display: 'grid', placeItems: 'center' }}>{icon}</Box>
        <Typography sx={{ fontWeight: 600, fontSize: '0.9375rem', letterSpacing: '-0.02em' }}>{title}</Typography>
      </Stack>
      {hint ? (
        <Typography sx={{ color: 'text.secondary', fontSize: '0.8125rem', mb: 1.5, lineHeight: 1.45 }}>{hint}</Typography>
      ) : null}
      {children}
    </Box>
  );
}

export function billingLede(sub?: Subscription): string | undefined {
  if (!sub) return undefined;
  if (sub.unlimited) return 'Лимитов нет. Ниже оценка расхода по ценам API за сегодня и за месяц.';
  if ((sub.tier || 'free') === 'free') return '30 ответов в день, из них до 15 с поиском. Дневной лимит обновляется по Москве.';
  return 'У чата, Оркестратора и холста общий лимит.';
}

export function BillingContent({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const { data: sub, isPending, error, refetch } = useQuery<Subscription>({
    queryKey: ['subscription'],
    queryFn: () => apiFetch('/billing/subscription'),
  });
  const { data: plans, error: plansError, refetch: reloadPlans } = useQuery<{ plans: Plan[] }>({
    queryKey: ['plans'],
    queryFn: () => apiFetch('/billing/plans'),
  });

  if (!sub) {
    return isPending ? (
      <Stack role="status" aria-label="Загружаем тариф" spacing={1.5}>
        <Skeleton variant="rounded" height={112} sx={{ borderRadius: '16px', bgcolor: 'var(--bt-overlay-faint)' }} />
        <Skeleton variant="rounded" height={220} sx={{ borderRadius: '16px', bgcolor: 'var(--bt-overlay-faint)' }} />
      </Stack>
    ) : (
      <Alert severity="error" action={<Button color="inherit" onClick={() => void refetch()}>Повторить</Button>}>
        Не удалось загрузить тариф и остаток. Попробуйте ещё раз.
      </Alert>
    );
  }

  const tier = sub.tier || 'free';
  const tierLabel = sub.name || TIER_LABELS[tier] || tier;
  const expires = sub.expires_at
    ? new Date(sub.expires_at * 1000).toLocaleDateString('ru-RU')
    : tier === 'free'
      ? 'без срока'
      : 'бессрочно';
  const isFree = tier === 'free';
  const isPaid = !isFree && !sub.unlimited;

  const settingsBtnSx = {
    flexShrink: 0,
    minHeight: 36,
    px: 1.5,
    borderRadius: '999px',
    border: '1px solid var(--bt-hairline)',
    bgcolor: 'var(--bt-panel)',
    color: 'text.primary',
    fontSize: '0.8125rem',
    fontWeight: 500,
    [HOVER_FINE]: {
      '&:hover': { borderColor: 'var(--bt-line)', bgcolor: 'var(--bt-overlay-faint)' },
    },
  } as const;

  return (
    <Stack spacing={1.5}>
      {error && (
        <Alert severity="warning" action={<Button color="inherit" onClick={() => void refetch()}>Обновить</Button>}>
          Не удалось обновить остаток. Показаны последние загруженные данные.
        </Alert>
      )}
      {plansError && (
        <Alert severity="error" action={<Button color="inherit" onClick={() => void reloadPlans()}>Повторить</Button>}>
          Не удалось загрузить список тарифов.
        </Alert>
      )}
      <AccountSection featured>
        <Stack spacing={1.25}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={{ xs: 1, sm: 1.5 }}
            alignItems={{ xs: 'flex-start', sm: 'center' }}
            justifyContent="space-between"
          >
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontWeight: 600, color: 'primary.light', fontSize: { xs: '1.5rem', sm: '1.75rem' }, letterSpacing: '-0.035em', lineHeight: 1.15 }}>
                  {tierLabel}
                </Typography>
                <Box
                  component="span"
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.65,
                    px: 1,
                    py: 0.25,
                    borderRadius: '999px',
                    bgcolor: 'var(--bt-answer-success-bg)',
                    border: '1px solid var(--bt-hairline)',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    color: 'var(--bt-success)',
                  }}
                >
                  <Box component="span" sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'var(--bt-success)' }} />
                  Активен
                </Box>
                <Box
                  component="span"
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.55,
                    px: 1,
                    py: 0.25,
                    borderRadius: '999px',
                    bgcolor: 'var(--bt-overlay-faint)',
                    border: '1px solid var(--bt-hairline)',
                    fontSize: '0.75rem',
                    fontWeight: 500,
                    color: 'text.secondary',
                  }}
                >
                  <CalendarBlank size={13} weight="bold" aria-hidden />
                  до {expires}
                </Box>
              </Stack>
            </Box>
            {onOpenSettings ? (
              <Button size="small" onClick={onOpenSettings} startIcon={<Gear size={15} weight="bold" />} sx={settingsBtnSx}>
                Настройки
              </Button>
            ) : (
              <Button component={RouterLink} to="/settings" size="small" startIcon={<Gear size={15} weight="bold" />} sx={settingsBtnSx}>
                Настройки
              </Button>
            )}
          </Stack>
          <Typography sx={{ color: 'text.secondary', fontSize: '0.8125rem', maxWidth: '50ch', lineHeight: 1.45 }}>
            Оплата на сайте появится отдельно. Сейчас тариф выдаёт администратор.
          </Typography>
        </Stack>
      </AccountSection>

      {sub.unlimited ? (
        <AccountSection title="Расход" hint="Оценка по ценам API, не чек провайдера. День и месяц считаются по Москве.">
          <Stack spacing={2}>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.25 }}>
              {[
                { label: 'Сегодня', value: formatUsd(sub.spend?.day?.usd) },
                { label: 'Этот месяц', value: formatUsd(sub.spend?.month?.usd) },
              ].map((item) => (
                <Box
                  key={item.label}
                  sx={{
                    p: 1.5,
                    borderRadius: '12px',
                    bgcolor: 'var(--bt-overlay-faint)',
                    border: '1px solid var(--bt-hairline)',
                    minWidth: 0,
                  }}
                >
                  <Typography sx={{ color: 'text.secondary', fontSize: '0.75rem', fontWeight: 600, mb: 0.4 }}>
                    {item.label}
                  </Typography>
                  <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', fontSize: '1.35rem', letterSpacing: '-0.03em', color: 'primary.light', lineHeight: 1.15 }}>
                    {item.value}
                  </Typography>
                </Box>
              ))}
            </Box>
            {(sub.spend?.day?.models || []).length > 0 && (
              <Box sx={{ borderRadius: '12px', border: '1px solid var(--bt-hairline)', overflow: 'hidden' }}>
                {sub.spend?.day?.models?.slice(0, 6).map((row, index) => (
                  <Stack
                    key={row.model}
                    direction="row"
                    justifyContent="space-between"
                    alignItems="center"
                    spacing={2}
                    sx={{
                      px: 1.5,
                      py: 0.85,
                      borderTop: index ? '1px solid var(--bt-hairline)' : 'none',
                    }}
                  >
                    <Typography sx={{ color: 'text.secondary', fontSize: '0.875rem' }} noWrap>
                      {row.model}
                    </Typography>
                    <Typography sx={{ color: 'text.primary', fontSize: '0.875rem', fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>
                      {formatUsd(row.usd)}
                    </Typography>
                  </Stack>
                ))}
              </Box>
            )}
          </Stack>
        </AccountSection>
      ) : isFree ? (
        <AccountSection title="Что осталось сегодня" hint="Оркестратор и Исследование открываются на Pro и выше.">
          <Stack spacing={2}>
            <UsageMeter
              icon={<ChatText size={16} />}
              label="Ответы"
              used={sub.free_daily?.replies || 0}
              limit={sub.free_daily?.replies_limit || 30}
              caption={sub.free_daily?.resets_at ? `обновится через ${formatResetIn(sub.free_daily.resets_at)}` : undefined}
              count
            />
            <UsageMeter
              icon={<Lightning size={16} />}
              label="Ответы с поиском"
              caption="Входят в общие 30 ответов в день"
              used={sub.free_daily?.searches || 0}
              limit={sub.free_daily?.searches_limit || 15}
              count
            />
            <UsageMeter
              icon={<Image size={16} />}
              label="Картинки в этом месяце"
              used={sub.images?.used || 0}
              limit={sub.images?.limit || 3}
              count
            />
          </Stack>
        </AccountSection>
      ) : (
        <AccountSection title="Что осталось" hint="Работу ограничивает тот период, в котором запас закончится первым.">
          <Stack spacing={3}>
            <PoolBlock icon={<ChatText size={18} weight="bold" />} title="Общий запас" hint="Чат, Оркестратор и холст расходуют один бюджет.">
              <WindowMeters family={sub.windows?.shared || sub.windows?.chat} />
            </PoolBlock>
            <PoolBlock icon={<Image size={18} weight="bold" />} title="Картинки">
              <UsageMeter
                label="В этом месяце"
                used={sub.images?.used || 0}
                limit={sub.images?.limit || 0}
                remaining={sub.images?.remaining}
                count
              />
            </PoolBlock>
            {isPaid && (sub.nano_cushion?.limit || 0) > 0 && (sub.chat?.remaining || 0) <= 0 && (
              <Typography sx={{ color: 'text.secondary', fontSize: '0.875rem', lineHeight: 1.5 }}>
                Общий запас на месяц закончился. Сегодня ещё {Math.max(0, (sub.nano_cushion?.limit || 0) - (sub.nano_cushion?.used || 0))} быстрых ответов.
              </Typography>
            )}
          </Stack>
        </AccountSection>
      )}

      <AccountSection title="Тарифы" hint="Выберите тариф под свои задачи.">
        <Stack spacing={1}>
          {(plans?.plans || []).map((plan) => {
            const current =
              plan.id === tier || (tier === 'start' && plan.id === 'pro') || (tier === 'max' && plan.id === 'ultra');
            return (
              <Box
                key={plan.id}
                sx={{
                  p: 1.5,
                  borderRadius: '12px',
                  border: '1px solid',
                  borderColor: current ? 'var(--bt-line)' : 'var(--bt-hairline)',
                  bgcolor: current ? 'var(--bt-glow)' : 'transparent',
                  display: 'flex',
                  flexDirection: { xs: 'column', sm: 'row' },
                  gap: { xs: 1, sm: 2 },
                  alignItems: { sm: 'center' },
                  justifyContent: 'space-between',
                  transition: 'background-color 150ms ease-out, border-color 150ms ease-out',
                  ...(!current && {
                    [HOVER_FINE]: {
                      '&:hover': { bgcolor: 'var(--bt-overlay-faint)' },
                    },
                  }),
                }}
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography sx={{ fontWeight: 600, color: current ? 'primary.light' : 'text.primary', letterSpacing: '-0.02em' }}>
                      {plan.name}
                    </Typography>
                    {current && (
                      <Box
                        sx={{
                          px: 0.85,
                          py: 0.2,
                          borderRadius: '999px',
                          bgcolor: 'var(--bt-panel)',
                          border: '1px solid var(--bt-line)',
                          color: 'primary.light',
                          fontSize: '0.6875rem',
                          fontWeight: 600,
                        }}
                      >
                        ваш
                      </Box>
                    )}
                    <Box
                      component="span"
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0.5,
                        px: 0.8,
                        py: 0.15,
                        borderRadius: '999px',
                        bgcolor: 'var(--bt-overlay-faint)',
                        color: 'text.secondary',
                        fontSize: '0.75rem',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <Image size={13} aria-hidden />
                      {plan.images} картинок / мес
                    </Box>
                  </Stack>
                  <Typography sx={{ color: 'text.secondary', mt: 0.5, fontSize: '0.8125rem', lineHeight: 1.45 }}>
                    {plan.description}
                  </Typography>
                </Box>
                <Typography
                  sx={{
                    fontWeight: 600,
                    fontVariantNumeric: 'tabular-nums',
                    whiteSpace: 'nowrap',
                    fontSize: '1.0625rem',
                    letterSpacing: '-0.02em',
                    color: current ? 'primary.light' : 'text.primary',
                  }}
                >
                  {formatRub(plan.price_rub)}
                  <Box component="span" sx={{ ml: 0.5, fontSize: '0.75rem', fontWeight: 500, color: 'text.secondary' }}>
                    / мес
                  </Box>
                </Typography>
              </Box>
            );
          })}
        </Stack>
      </AccountSection>
    </Stack>
  );
}
