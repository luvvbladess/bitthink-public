import { useContext, useId, useLayoutEffect, useState } from 'react';
import { Alert, Box, Drawer, Popover, Button, IconButton, Tab, Tabs, Typography, Tooltip, useMediaQuery } from '@mui/material';
import { ArrowLeft, CaretDown, Check, ChatCircle, Code, Desktop, FileText, Lock, Brain, Flask, SlidersHorizontal, X, Image as ImageIcon } from '@phosphor-icons/react';
import { useQuery, useMutation, useQueryClient, useIsMutating, useMutationState, type QueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/api/client';
import { composerChipSelectedSx, composerChipSx } from '@/theme/effects';
import { GlowSwitch } from '@/components/GlowSwitch';
import { CHAT_LABEL, DOCGEN_LABEL } from '@/constants/modes';
import { ConversationModeContext, isOrchestratorProfile, rememberConversationMode } from '@/features/chat/conversationMode';
import { useVisualViewportHeight } from '@/features/chat/useVisualViewportHeight';

interface Model {
  id: string;
  name: string;
  description: string;
  available: boolean;
  multiplier?: number;
}

interface ModelsCache {
  models: Model[];
  selected: string;
  selectedName?: string; selectedDescription?: string; searchAvailable?: boolean;
  modeRequirements?: Record<string, string>;
  reasoningEffort: string;
  reasoningEfforts?: string[];
  xhighCapable?: boolean;
  supportsReasoningEffort?: boolean;
  researchModel?: string | null;
  computerAvailable?: boolean;
  studioAvailable?: boolean;
  docgenAvailable?: boolean;
  astraAvailable?: boolean;
  multipliers?: Record<string, number>;
  imageQuality?: string;
  imageQualities?: string[];
}

const ANSWER_MODES = [
  { id: 'auto', label: CHAT_LABEL, description: 'Вопросы, идеи и поиск в интернете по необходимости', model: 'auto', icon: ChatCircle },
  { id: 'computer', label: 'Общий', description: 'Файлы, документы и задачи в несколько шагов', model: 'director', icon: Desktop },
  { id: 'scientist', label: 'Наука', description: 'Научные источники, инженерия и расчёты', model: 'scientist', icon: Flask },
  { id: 'turbo-smart', label: 'Код', description: 'Разработка, отладка и проверка кода', model: 'turbo-smart', icon: Code },
  { id: 'docgen', label: DOCGEN_LABEL, description: 'Сборка Word-документов по материалам', model: 'docgen', icon: FileText },
] as const;

interface ModeItem {
  id: string;
  label: string;
  description: string;
  model: string;
  icon: typeof ChatCircle;
}

const REASONING_CAPABLE = new Set([
  'auto',
  'gpt-5-nano',
  'gpt-6-luna',
  'gpt-6.1-terra',
  'gpt-6-sol',
]);
const XHIGH_CAPABLE = new Set(['gpt-6-sol', 'gpt-6.1-terra']);

export function useModelsQuery() {
  const scope = useContext(ConversationModeContext);
  const query = useQuery<ModelsCache>({ queryKey: ['models'], queryFn: async ({ signal }) => { const data = await apiFetch('/models', { signal, timeoutMs: 15000 }) as ModelsCache; const retired = new Set(['studio', 'search', 'gpt-6-astra', 'kimi-k2.6']); return { ...data, selected: retired.has(data.selected) ? 'auto' : data.selected }; }, staleTime: 10_000, retry: 1 });
  return scope && query.data ? { ...query, data: withSelectedMode(query.data, scope.selected) } : query;
}

export function withSelectedMode(data: ModelsCache, selected: string) {
  return { ...data, selected, supportsReasoningEffort: REASONING_CAPABLE.has(selected), xhighCapable: XHIGH_CAPABLE.has(selected) };
}

function patchModelsCache(queryClient: QueryClient, patch: Partial<ModelsCache>) {
  queryClient.setQueryData(['models'], (old: ModelsCache | undefined) => {
    if (!old) return old;
    const next = { ...old, ...patch };
    const selected = next.selected;
    return {
      ...next,
      supportsReasoningEffort: REASONING_CAPABLE.has(selected),
      xhighCapable: XHIGH_CAPABLE.has(selected),
    };
  });
}

export const MODE_PREFERENCES_KEY = ['mode-preferences'];
export function useModePreferencesBusy() { return useIsMutating({ mutationKey: MODE_PREFERENCES_KEY }) > 0; }
export function useModePreferenceError() {
  const { data } = useModelsQuery();
  const mutations = useMutationState({ filters: { mutationKey: MODE_PREFERENCES_KEY }, select: mutation => ({ status: mutation.state.status, submittedAt: mutation.state.submittedAt, setting: mutation.meta?.setting, value: mutation.state.variables }) });
  const latest = mutations.reduce<(typeof mutations)[number] | undefined>((last, current) => !last || current.submittedAt >= last.submittedAt ? current : last, undefined);
  if (latest?.status !== 'error') return '';
  const confirmed = latest.setting === 'selected' ? data?.selected : latest.setting === 'reasoningEffort' ? data?.reasoningEffort : data?.imageQuality;
  if (confirmed === latest.value) return '';
  return latest.setting === 'reasoningEffort' ? 'Не удалось подтвердить настройку размышлений. Проверьте переключатель и повторите действие.'
    : latest.setting === 'imageQuality' ? 'Не удалось подтвердить качество картинок. Проверьте выбранное качество и повторите действие.'
    : 'Не удалось подтвердить выбор режима. Проверьте текущий выбор и повторите действие.';
}

/** Commit only confirmed settings. All three controls share one ordered lane. */
function usePreferenceMutation(path: string, field: 'selected' | 'reasoningEffort' | 'imageQuality', bodyKey: string, resultKey: string) {
  const queryClient = useQueryClient();
  const scope = useContext(ConversationModeContext);
  return useMutation({
    meta: { setting: field },
    mutationKey: MODE_PREFERENCES_KEY, scope: { id: 'mode-preferences' },
    mutationFn: (value: string) => apiFetch(path, { method: 'POST', body: JSON.stringify({ [bodyKey]: value }), timeoutMs: 15000 }),
    onMutate: () => field === 'selected' ? scope?.key : undefined,
    onSuccess: (result, value, key) => {
      const confirmed = result[resultKey] || value;
      if (field === 'selected' && key) rememberConversationMode(key, confirmed);
      patchModelsCache(queryClient, { [field]: confirmed });
    },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ['models'] }); },
  });
}

export function useSelectModel() { return usePreferenceMutation('/models/select', 'selected', 'model', 'model'); }

export function useIsComputer() {
  const { data } = useModelsQuery();
  return isOrchestratorProfile(data?.selected) && data?.selected !== 'docgen';
}

export function useSelectedModel() {
  const { data } = useModelsQuery();
  return data?.selected || 'auto';
}

export function SearchModeSelector({ disabled = false }: { disabled?: boolean }) {
  const viewportHeight = useVisualViewportHeight();
  const [anchor, setAnchor] = useState<null | HTMLElement>(null);
  const [phoneTab, setPhoneTab] = useState<'modes' | 'settings'>('modes');
  const [desktopSettingsOpen, setDesktopSettingsOpen] = useState(false);
  const tabId = useId();
  const modelsQuery = useModelsQuery();
  const { data } = modelsQuery;
  const preferencesBusy = useModePreferencesBusy();
  const blocked = disabled || preferencesBusy || !data;
  const docgenAvailable = Boolean(data?.docgenAvailable);
  const selected = data?.selected === 'docgen' && !docgenAvailable ? 'auto' : data?.selected || 'auto';
  const computerAvailable = Boolean(data?.computerAvailable);
  const workProfile = isOrchestratorProfile(selected);
  const baseModes: ModeItem[] = ANSWER_MODES.filter(mode => mode.id !== 'docgen' || docgenAvailable);
  const currentInCatalog = data?.models?.find(model => model.id === selected);
  const isRepresented = baseModes.some(mode => mode.model === selected);
  const customMode: ModeItem | null = selected !== 'auto' && !isRepresented ? {
    id: 'selected-model', model: selected, label: currentInCatalog?.name || data?.selectedName || 'Выбранная модель',
    description: data?.selectedDescription || currentInCatalog?.description || 'Сохранённый выбор для следующих сообщений', icon: Brain,
  } : null;
  const modes = customMode ? [...baseModes, customMode] : baseModes;
  const matchedMode = modes.find(mode => mode.model === selected);
  const selectedMode = matchedMode || modes[0];
  const ActiveIcon = selectedMode.icon;
  const select = useSelectModel();

  const lit = selectedMode.id !== 'auto';
  const [menuPosition, setMenuPosition] = useState<{ above: boolean; edge: number; maxHeight: number } | null>(null);
  // Phones get a bottom sheet (thumb reach, no half-covered chat); larger screens keep the popover.
  const isPhone = useMediaQuery('(max-width:599.95px)');
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  // Prefer opening below the trigger when the compact panel fits there.
  useLayoutEffect(() => {
    if (!anchor || isPhone) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const top = window.visualViewport?.offsetTop || 0;
      const bottom = top + viewportHeight;
      const heightLimit = Math.min(400, Math.max(0, viewportHeight - 32));
      const gap = 8;
      const viewportMargin = 32;
      const aboveSpace = rect.top - top - gap - viewportMargin;
      const belowSpace = bottom - rect.bottom - gap - viewportMargin;
      const above = belowSpace < heightLimit && aboveSpace > belowSpace;
      const available = above ? aboveSpace : belowSpace;
      if (available < Math.min(320, heightLimit)) {
        setMenuPosition({ above: false, edge: top + (viewportHeight - heightLimit) / 2, maxHeight: heightLimit });
        return;
      }
      setMenuPosition({ above, edge: above ? window.innerHeight - rect.top + gap : rect.bottom + gap,
        maxHeight: Math.min(heightLimit, available) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    window.visualViewport?.addEventListener('scroll', place);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); window.visualViewport?.removeEventListener('scroll', place); };
  }, [anchor, isPhone, viewportHeight]);

  const canChoose = (mode: ModeItem) => Boolean(
              mode.id === 'auto' ||
              mode.id === 'selected-model' ||
              (['turbo-smart', 'scientist'].includes(mode.id) && data?.models?.some(item => item.id === mode.model && item.available)) ||
              (mode.id === 'docgen' && docgenAvailable) ||
              (mode.id === 'computer' && computerAvailable));
  const orderedModes = workProfile ? modes.filter(mode => isOrchestratorProfile(mode.model)) : [selectedMode];
  const renderMode = (mode: ModeItem) => {
            const Icon = mode.icon;
            const available = canChoose(mode);
            const isActive = selectedMode.id === mode.id;
            const featured = isPhone && available && isActive;
            const lockedHint = data?.modeRequirements?.[mode.id] ||
              (['turbo-smart', 'scientist'].includes(mode.id) ? 'Нужен Pro+' : 'Нужен Pro');
            return (
              <Box
                key={mode.id}
                component="button"
                type="button"
                disabled={!available || blocked}
                aria-pressed={isActive}
                data-mobile-featured={featured || undefined}
                onClick={() => {
                  if (mode.model === selected) setAnchor(null);
                  else select.mutate(mode.model, { onSuccess: () => setAnchor(null) });
                }}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.15,
                  width: '100%',
                  boxSizing: 'border-box',
                  p: isPhone && available ? 1.25 : .75,
                  minHeight: isPhone && available ? 56 : 44,
                  textAlign: 'left',
                  borderRadius: isPhone ? '13px' : '10px',
                  border: '1px solid',
                  borderColor: isActive ? 'primary.main' : isPhone && available ? 'var(--bt-hairline)' : 'transparent',
                  bgcolor: isActive ? 'var(--bt-glow)' : 'transparent',
                  ...(isPhone && available && {
                    minHeight: featured ? 72 : 54,
                    gap: 1.25,
                    borderRadius: featured ? '19px' : '14px',
                    borderColor: featured ? 'color-mix(in srgb, var(--bt-mark-mid) 65%, var(--bt-hairline))' : 'var(--bt-hairline)',
                    bgcolor: featured ? 'var(--bt-overlay-faint)' : 'transparent',
                    backgroundImage: featured ? 'repeating-linear-gradient(132deg, transparent 0 12px, var(--bt-wash-2) 12px 13px), linear-gradient(110deg, var(--bt-wash-1), transparent 86%)' : 'none',
                    '@media (prefers-reduced-motion: no-preference)': { '&:not(:disabled):active': { transform: 'scale(.985)' } },
                  }),
                  boxShadow: 'none',
                  // A locked row stays readable (opacity would push the hint below AA contrast).
                  color: available ? 'text.primary' : 'text.secondary',
                  font: 'inherit',
                  cursor: available ? 'pointer' : 'not-allowed',
                  transition: 'border-color 0.16s cubic-bezier(0.23, 1, 0.32, 1), background-color 0.16s cubic-bezier(0.23, 1, 0.32, 1)',
                  '@media (hover: hover) and (pointer: fine)': {
                    '&:not(:disabled):not([aria-pressed="true"]):hover': { bgcolor: 'var(--bt-overlay-faint)' },
                  },
                  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
                }}
              >
                <Box
                  sx={{
                    width: 32,
                    height: 32,
                    borderRadius: '10px',
                    flexShrink: 0,
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: isActive ? 'primary.main' : available ? 'var(--bt-overlay)' : 'transparent',
                    color: isActive ? 'primary.contrastText' : available ? 'primary.light' : 'text.secondary',
                    ...(isPhone && available && {
                      width: featured ? 43 : 32, height: featured ? 43 : 32,
                      borderRadius: featured ? '13px' : '9px',
                      bgcolor: featured ? 'var(--bt-wash-1)' : 'var(--bt-wash-2)',
                      color: 'primary.light',
                    }),
                  }}
                >
                  <Icon size={featured ? 23 : 16} weight={featured ? 'duotone' : 'regular'} />
                </Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontSize: featured ? '1.1875rem' : isPhone && available ? '0.9375rem' : '0.8125rem', fontWeight: 650, lineHeight: 1.2 }}>
                    {mode.label}
                  </Typography>
                  {available && <Typography sx={{ color: 'text.secondary', fontSize: '0.75rem', lineHeight: 1.35, mt: 0.2 }}>
                    {mode.description}
                  </Typography>}
                  {available && mode.id === 'turbo-smart' && (
                    <Typography sx={{ color: 'text.secondary', fontSize: '0.75rem', lineHeight: 1.35, mt: .5 }}>
                      Claude Fable может хранить данные для контроля безопасности.
                    </Typography>
                  )}
                </Box>
                {!available && <Box sx={{ display: 'flex', alignItems: 'center', gap: .5, maxWidth: '48%', color: 'text.secondary', fontSize: '.75rem', lineHeight: 1.35 }}>
                  <Lock size={13} aria-hidden style={{ flexShrink: 0 }} />{lockedHint}
                </Box>}
                {isActive && (featured
                  ? <Box sx={{ flexShrink: 0, display: 'grid', placeItems: 'center', width: 26, height: 26, borderRadius: '50%', bgcolor: 'primary.main', color: 'primary.contrastText' }}><Check size={14} weight="bold" aria-hidden /></Box>
                  : <Check size={16} weight="bold" aria-hidden />)}
              </Box>
            );
  };

  const settings = <>
    <ReasoningEffortSelector disabled={disabled} />
    <ImageQualityControl disabled={disabled} />
  </>;
  const modeRows = <>
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: isPhone ? .75 : .5 }}>
      {orderedModes.map(renderMode)}
    </Box>
    {select.error && selected !== select.variables && <Alert severity="error" sx={{ mt: 1 }}>Не удалось подтвердить выбор режима. Повторите действие. {select.error.message}</Alert>}
  </>;
  const desktopMenu = !workProfile ? <>
    <Typography sx={{ px: 1, pt: .5, pb: 1, color: 'text.secondary', fontSize: '.75rem', fontWeight: 600 }}>Настройки ответа</Typography>
    <Box sx={{ minHeight: 0, overflowY: 'auto', '& > :first-of-type': { mt: 0, pt: 0, borderTop: 0 } }}>{settings}</Box>
  </> : <>
    <Typography sx={{ flexShrink: 0, px: 1, pt: .5, pb: 1, color: 'text.secondary', fontSize: '.75rem', fontWeight: 600 }}>
      {desktopSettingsOpen ? 'Настройки ответа' : 'Профиль Оркестратора'}
    </Typography>
    <Box sx={{ position: 'relative', display: 'flex', flexDirection: 'column', flex: '0 1 auto', minHeight: 0, overflow: 'hidden' }}>
      <Box data-mode-scroll aria-hidden={desktopSettingsOpen || undefined} sx={{
        flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', pb: 1,
        scrollbarWidth: 'thin', scrollbarGutter: 'stable', visibility: desktopSettingsOpen ? 'hidden' : 'visible',
      }}>
        {modeRows}
      </Box>
      <Box id={tabId + '-desktop-settings'} aria-hidden={!desktopSettingsOpen || undefined} sx={{
        position: 'absolute', inset: 0, overflowY: 'auto', scrollbarWidth: 'thin',
        visibility: desktopSettingsOpen ? 'visible' : 'hidden', opacity: desktopSettingsOpen ? 1 : 0,
        transform: desktopSettingsOpen || reduceMotion ? 'none' : 'translateX(8px)',
        transition: reduceMotion ? 'none' : 'opacity 160ms ease-out, transform 180ms ease-out',
        '& > :first-of-type': { mt: 0, pt: 0, borderTop: 0 },
      }}>
        {settings}
      </Box>
    </Box>
    <Box sx={{ mt: .75, pt: .5, borderTop: '1px solid var(--bt-hairline)', flexShrink: 0 }}>
      <Button type="button" color="inherit" fullWidth aria-expanded={desktopSettingsOpen} aria-controls={tabId + '-desktop-settings'}
        startIcon={desktopSettingsOpen ? <ArrowLeft size={16} /> : <SlidersHorizontal size={16} />}
        onClick={() => setDesktopSettingsOpen(open => !open)}
        sx={{
          justifyContent: 'flex-start', minHeight: 40, borderRadius: '9px',
          bgcolor: desktopSettingsOpen ? 'var(--bt-glow)' : 'transparent',
          '@media (prefers-reduced-motion: no-preference)': {
            transition: 'background-color 140ms ease, transform 120ms ease',
            '&:active': { transform: 'scale(.98)' },
          },
        }}>
        {desktopSettingsOpen ? 'К списку режимов' : 'Настройки ответа'}
      </Button>
    </Box>
  </>;

  return (
    <>
      <Button
        type="button"
        variant="text"
        onClick={(event) => { setPhoneTab('modes'); setDesktopSettingsOpen(false); setAnchor(event.currentTarget); }}
        disabled={blocked}
        aria-busy={preferencesBusy}
        aria-label={`Режим ответа: ${selectedMode.label}`}
        aria-haspopup="dialog"
        aria-expanded={Boolean(anchor)}
        sx={{
          ...composerChipSx,
          '@container (min-width: 630px)': { height: 36, minHeight: 36, borderColor: 'transparent', bgcolor: 'transparent' },
          ...(lit ? composerChipSelectedSx : {}),
          minWidth: 44,
          maxWidth: { xs: 132, sm: 'none' },
          // On very narrow phones the chip may shrink to its icon so Send is never pushed off screen.
          flexShrink: 1,
          px: 1.1,
          overflow: 'hidden',
        }}
      >
        {workProfile ? <ActiveIcon size={18} weight="bold" /> : <SlidersHorizontal size={17} aria-hidden />}
        <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          ...(!workProfile && { '@media (max-width: 350px)': { display: 'none' } }),
        }}>{workProfile ? selectedMode.label : 'Настройки'}</Box>
        <Box component="span" sx={{ display: 'inline-flex', flexShrink: 0, lineHeight: 0 }}>
          <CaretDown size={14} weight="bold" />
        </Box>
      </Button>
      {modelsQuery.isError && !data && <Button size="small" onClick={() => void modelsQuery.refetch()}>Повторить загрузку режимов</Button>}
      {isPhone ? (
        <Drawer
          anchor="bottom"
          transitionDuration={reduceMotion ? 0 : undefined}
          open={Boolean(anchor)}
          onClose={() => setAnchor(null)}
          PaperProps={{
            role: 'dialog',
            'aria-label': 'Выбор режима',
            'aria-modal': true,
            sx: {
              p: 1.5,
              pb: 'max(16px, env(safe-area-inset-bottom))',
              maxHeight: Math.round(viewportHeight * .86),
              bottom: Math.max(0, window.innerHeight - viewportHeight - (window.visualViewport?.offsetTop || 0)),
              bgcolor: 'surface.elevated',
              backgroundImage: 'none',
              border: '1px solid var(--bt-hairline)',
              borderBottom: 'none',
              borderTopLeftRadius: '24px',
              borderTopRightRadius: '24px',
            },
          }}
          BackdropProps={{ sx: { bgcolor: 'var(--bt-scrim)' } }}
        >
          <Box sx={{ flexShrink: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: .75 }}>
              <Typography component="h2" sx={{ fontSize: '1.25rem', fontWeight: 650, letterSpacing: '-.025em' }}>{workProfile ? 'Профиль Оркестратора' : 'Настройки ответа'}</Typography>
              <IconButton aria-label="Закрыть выбор режима" onClick={() => setAnchor(null)} sx={{ width: 44, height: 44 }}><X size={18} /></IconButton>
            </Box>
            {workProfile && <Tabs value={phoneTab} onChange={(_, value) => setPhoneTab(value)} variant="fullWidth" aria-label="Выбор и настройки режима"
              sx={{
                minHeight: 44, p: .375, mb: 1.25, borderRadius: '13px', bgcolor: 'var(--bt-overlay-faint)',
                '& .MuiTabs-indicator': { display: 'none' },
                '& .MuiTab-root': { minHeight: 44, minWidth: 0, py: .5, px: 1, borderRadius: '10px', fontSize: '.8125rem' },
                '& .Mui-selected': { bgcolor: 'var(--bt-overlay)', color: 'text.primary' },
                '& .Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
              }}>
              <Tab icon={<Desktop size={16} aria-hidden />} iconPosition="start" label="Профили" value="modes" id={tabId + '-modes'} aria-controls={tabId + '-modes-panel'} disableRipple />
              <Tab icon={<SlidersHorizontal size={16} aria-hidden />} iconPosition="start" label="Настройки ответа" value="settings" id={tabId + '-settings'} aria-controls={tabId + '-settings-panel'} disableRipple />
            </Tabs>}
          </Box>
          <Box data-mode-scroll sx={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', pb: .25 }}>
            {workProfile && <Box role="tabpanel" id={tabId + '-modes-panel'} aria-labelledby={tabId + '-modes'} hidden={phoneTab !== 'modes'}>
              {modeRows}
            </Box>}
            <Box role={workProfile ? 'tabpanel' : undefined} id={tabId + '-settings-panel'} aria-labelledby={workProfile ? tabId + '-settings' : undefined} hidden={workProfile && phoneTab !== 'settings'}
              sx={{ '& > :first-of-type': { mt: 0, pt: 0, borderTop: 0 } }}>
              {settings}
            </Box>
          </Box>
        </Drawer>
      ) : (
        <Popover
          open={Boolean(anchor)}
          anchorEl={anchor}
          transitionDuration={reduceMotion ? 0 : undefined}
          onClose={() => setAnchor(null)}
          anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
          transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          slotProps={{
            paper: {
              role: 'dialog',
              'aria-label': 'Выбор режима',
              'aria-modal': true,
              sx: {
                ...(menuPosition && {
                  top: menuPosition.above ? 'auto !important' : `${menuPosition.edge}px !important`,
                  bottom: menuPosition.above ? `${menuPosition.edge}px` : 'auto',
                  maxHeight: menuPosition.maxHeight,
                  transformOrigin: menuPosition.above ? 'left bottom !important' : 'left top !important',
                }),
                p: 1,
                width: 336,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                maxWidth: 'calc(100vw - 24px)',
                bgcolor: 'surface.elevated',
                backgroundImage: 'none',
                border: '1px solid var(--bt-hairline)',
                borderRadius: '18px',
                boxShadow: 'var(--bt-shadow-menu)',
              },
            },
          }}
        >
          {desktopMenu}
        </Popover>
      )}
    </>
  );
}

const IMAGE_QUALITY_OPTIONS = [
  { id: 'low', label: 'Быстро', hint: 'Для простых эскизов и черновиков' },
  { id: 'medium', label: 'Стандарт', hint: 'Баланс скорости и деталей' },
  { id: 'high', label: 'Высокое', hint: 'Максимум деталей, генерация дольше' },
] as const;

/** One dial for every picture the assistant draws: in chat, in Studio, and when editing a picture. */
function ImageQualityControl({ disabled = false }: { disabled?: boolean }) {
  const { data } = useModelsQuery();
  const current = data?.imageQuality || 'high';
  const busy = useModePreferencesBusy();
  const select = usePreferenceMutation('/models/image-quality', 'imageQuality', 'quality', 'quality');
  const active = IMAGE_QUALITY_OPTIONS.find(option => option.id === current) || IMAGE_QUALITY_OPTIONS[2];
  return (
    <Box sx={{ mt: 1.25, pt: 1.25, px: 0.25, borderTop: '1px solid var(--bt-hairline)' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, px: 0.75, pb: 1, color: 'text.secondary' }}>
        <ImageIcon size={14} weight="bold" aria-hidden />
        <Typography id="image-quality-label" sx={{ fontSize: '0.75rem', fontWeight: 600 }}>
          Качество картинок
        </Typography>
      </Box>
      <Box
        role="radiogroup"
        aria-labelledby="image-quality-label"
        sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 0.5, p: 0.4, borderRadius: '12px', bgcolor: 'var(--bt-overlay-faint)', border: '1px solid var(--bt-hairline)' }}
      >
        {IMAGE_QUALITY_OPTIONS.map((option) => {
          const checked = option.id === current;
          return (
            <Box
              key={option.id}
              component="button"
              type="button"
              role="radio"
              disabled={disabled || busy}
              aria-checked={checked}
              onClick={() => {
                if (!checked) select.mutate(option.id);
              }}
              sx={{
                minHeight: { xs: 44, sm: 36 },
                border: '1px solid',
                borderColor: checked ? 'var(--bt-line)' : 'transparent',
                borderRadius: '9px',
                bgcolor: checked ? 'var(--bt-elevated)' : 'transparent',
                color: checked ? 'text.primary' : 'text.secondary',
                font: 'inherit',
                fontSize: '0.8125rem',
                fontWeight: checked ? 600 : 500,
                cursor: 'pointer',
                transition: 'background-color 0.16s cubic-bezier(0.23, 1, 0.32, 1), color 0.16s cubic-bezier(0.23, 1, 0.32, 1), border-color 0.16s cubic-bezier(0.23, 1, 0.32, 1)',
                '&:hover': { color: 'text.primary' },
                '&:active': { transform: 'scale(0.97)' },
                '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 },
              }}
            >
              {option.label}
            </Box>
          );
        })}
      </Box>
      {select.error && current !== select.variables && <Alert severity="error" sx={{ mt: 1 }}>Не удалось подтвердить качество картинок. {select.error.message}</Alert>}
      <Typography sx={{ px: 0.75, pt: 0.9, color: 'text.secondary', fontSize: '0.75rem', lineHeight: 1.4 }} aria-live="polite">
        {active.hint}
      </Typography>
    </Box>
  );
}

function ReasoningEffortSelector({ disabled = false }: { disabled?: boolean }) {
  const { data } = useModelsQuery();
  const busy = useModePreferencesBusy();
  const selectEffort = usePreferenceMutation('/models/reasoning', 'reasoningEffort', 'effort', 'effort');

  const selected = data?.selected || 'auto';
  const currentEffort = data?.reasoningEffort || 'none';
  const supportsEffort = !!data?.supportsReasoningEffort;
  const enabled = currentEffort !== 'none';

  if (!supportsEffort) return null;

  const tooltip = enabled
    ? 'Выключить глубокий многошаговый анализ и снизить расход'
    : 'Включить глубокий многошаговый анализ';

  return (
    <Box sx={{ mt: 1.25, pt: .75, borderTop: '1px solid var(--bt-hairline)' }}>
    <Tooltip title={tooltip} disableTouchListener enterDelay={500}>
      <Box
        component="button"
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Глубокие размышления"
        disabled={disabled || busy}
        aria-busy={busy}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() =>
          selectEffort.mutate(
            enabled
              ? 'none'
              : selected === 'gpt-6-sol' || selected === 'gpt-5.6-sol'
                ? 'high'
                : 'medium',
          )
        }
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          minHeight: 44,
          width: '100%',
          px: 1,
          border: 'none',
          bgcolor: 'transparent',
          color: enabled ? 'text.primary' : 'text.secondary',
          font: 'inherit',
          fontSize: '0.8125rem',
          fontWeight: 600,
          cursor: 'pointer',
          userSelect: 'none',
          WebkitTapHighlightColor: 'transparent',
          '&:focus': { outline: 'none' },
          '&:focus-visible': {
            outline: '2px solid',
            outlineColor: 'primary.main',
            outlineOffset: 2,
            borderRadius: '999px',
          },
          '&:hover .glow-switch-track': {
            bgcolor: enabled ? 'primary.light' : 'var(--bt-overlay-strong)',
          },
        }}
      >
        <Box component="span" aria-hidden sx={{ display: 'inline-flex', color: enabled ? 'primary.light' : 'inherit' }}>
          <Brain size={18} weight={enabled ? 'fill' : 'bold'} />
        </Box>
        <Box component="span">Глубокие размышления</Box>
        <Box component="span" sx={{ display: 'inline-flex', ml: 'auto' }}>
          <GlowSwitch checked={enabled} />
        </Box>
      </Box>
    </Tooltip>
    {selectEffort.error && currentEffort !== selectEffort.variables && <Alert severity="error" sx={{ mt: .5 }}>Не удалось подтвердить настройку размышлений. Повторите действие.</Alert>}
    </Box>
  );
}
