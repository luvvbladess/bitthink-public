import { useEffect, useId, useRef, useState } from 'react';
import { Box, Collapse, keyframes } from '@mui/material';
import { CaretDown } from '@phosphor-icons/react';

type Kind = 'search' | 'browse' | 'mail' | 'ssh' | 'api' | 'chart' | 'think' | 'plan' | 'file' | 'check' | 'work' | 'prepare';

interface Step {
  kind: Kind;
  text: string;
}

const KINDS = new Set<Kind>(['search', 'browse', 'mail', 'ssh', 'api', 'chart', 'think', 'plan', 'file', 'check', 'work', 'prepare']);

const spin = keyframes`to { transform: rotate(360deg); }`;
const siteEnter = keyframes`
  from { opacity: 0; transform: translateX(5px) scale(.65); }
  70% { opacity: 1; transform: translateX(0) scale(1.06); }
  to { opacity: 1; transform: scale(1); }
`;

function SiteBadge({ domain, index }: { domain: string; index: number }) {
  const [loaded, setLoaded] = useState(false);
  return <Box component="span" title={domain} data-active-site={domain} sx={{
    position: 'absolute', top: 0, left: 0, width: 21, height: 21,
    transform: `translateX(${index * 15}px)`, transition: 'transform 220ms ease-out',
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  }}>
    <Box component="span" sx={{
      display: 'grid', placeItems: 'center', width: '100%', height: '100%', borderRadius: '50%',
      backgroundColor: '#f8fafc', color: '#175269', boxShadow: '0 0 0 1.5px var(--bt-bg, #888)',
      font: '700 11px/1 sans-serif', animation: `${siteEnter} 280ms ease-out ${index * 45}ms both`,
      '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
    }}>
      {!loaded && domain.charAt(0).toUpperCase()}
      <img alt="" width="14" height="14" referrerPolicy="no-referrer"
        src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`}
        onLoad={() => setLoaded(true)} onError={() => setLoaded(false)}
        style={{ position: 'absolute', opacity: loaded ? 1 : 0, borderRadius: 3 }} />
    </Box>
  </Box>;
}

function parseActiveSites(status: string): string[] {
  // Only tagged page opens. Never send a search phrase, URL path or query string.
  const sites = new Set<string>();
  for (const line of status.split('\n')) {
    const host = line.trim().match(/^\[browse\]\s+([a-z0-9.-]{3,253})$/i)?.[1].toLowerCase().replace(/^www\./, '');
    if (!host || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)
      || /\.(?:internal|local|localhost|lan|home|test|invalid|corp|onion)$/.test(host)) continue;
    sites.delete(host);
    sites.add(host);
  }
  return [...sites];
}

function ActiveSites({ status }: { status: string }) {
  const visible = parseActiveSites(status).slice(-4);
  if (!visible.length) return null;
  return <Box component="span" aria-hidden="true" sx={{
    position: 'relative', height: 21, width: visible.length * 15 + 6, flexShrink: 0,
    transition: 'width 220ms ease-out', '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  }}>
    {visible.map((domain, index) => <SiteBadge key={domain} domain={domain} index={index} />)}
  </Box>;
}
const appear = keyframes`from { opacity: 0.45; } to { opacity: 1; }`;
const shimmer = keyframes`
  0% { background-position: 160% 0; }
  100% { background-position: -60% 0; }
`;
const pulseDot = keyframes`
  0%, 100% { transform: scale(1); opacity: 0.9; }
  50% { transform: scale(1.3); opacity: 1; }
`;
const controlSx = {
  color: 'text.secondary',
  bgcolor: 'transparent',
  border: '1px solid transparent',
  borderRadius: '999px',
  font: 'inherit',
  cursor: 'pointer',
  transition: 'color 150ms ease-out, background-color 150ms ease-out, border-color 150ms ease-out',
  '&:hover, &[aria-expanded="true"]': { color: 'text.primary', bgcolor: 'var(--bt-overlay-faint)', borderColor: 'var(--bt-hairline)' },
  '&:focus-visible': { outline: '2px solid var(--bt-focus, currentColor)', outlineOffset: 2 },
  '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
};

function inferKind(line: string): Kind {
  const t = line.toLowerCase();
  if (/^📄/.test(line.trim())) return 'think';
  if (/ищу|поиск|search/.test(t)) return 'search';
  if (/открываю|читаю|сайт|http|\.\w{2,}/.test(t)) return 'browse';
  if (/почт|письм|gmail/.test(t)) return 'mail';
  if (/сервер|ssh|команд/.test(t)) return 'ssh';
  if (/\b(get|post|put|patch|delete)\b|api/.test(t)) return 'api';
  if (/график|chart/.test(t)) return 'chart';
  return 'think';
}

function capitalize(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return 'Думаю';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function latestActivityLabel(statusText?: string): string {
  const steps = parseActivitySteps(statusText || '');
  const last = steps[steps.length - 1];
  if (!last) return 'Собираю макет';
  return describe(last).title;
}

/** Also used by background tasks, so tagged protocol text never reaches their UI. */
export function activitySummary(statusText?: string): { title: string; detail?: string } | null {
  const steps = parseActivitySteps(statusText || '');
  return steps.length ? describe(steps[steps.length - 1]) : null;
}

function legacyActivity(text: string): string {
  const tools: Record<string, string> = {
    swarm_read: 'Сверяю промежуточные результаты',
    swarm_publish: 'Передаю результаты для дальнейшей работы',
    swarm_send: 'Согласовываю детали выполнения задачи',
    workspace_read: 'Читаю материалы задачи',
    workspace_write: 'Сохраняю рабочий файл',
    workspace_edit: 'Вношу изменения в файл',
    workspace_ls: 'Смотрю доступные файлы задачи',
    workspace_glob: 'Ищу файлы по заданию',
    workspace_grep: 'Ищу нужные сведения в файлах',
    python_run: 'Обрабатываю данные для задачи',
    pip_install: 'Подготавливаю инструменты для задачи',
    web_search: 'Ищу информацию в интернете',
    browse_page: 'Читаю страницу',
    load_skill: 'Изучаю инструкции по выполнению задачи',
    mcp_call: 'Выполняю действие в подключённом сервисе',
    product_lifecycle: 'Работаю над проектом',
  };
  const toolName = text.match(/\b(?:swarm|workspace|python|pip|web|browse|load|mcp|product)_[a-z_]+\b/i)?.[0].toLowerCase();
  if (toolName) return tools[toolName] || 'Выполняю действие по задаче';
  if (/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?=\s|\(|:|$)/i.test(text)) return 'Выполняю действие по задаче';
  if (/^Запускаю \d+ сотрудников/i.test(text)) return 'Работаю над несколькими частями задачи параллельно';
  if (/^Делаю:/i.test(text)) return 'Работаю над частью задачи';
  if (/^Python\b/i.test(text)) return 'Обрабатываю данные для задачи';
  if (/^pip\b|^Ставлю пакеты/i.test(text)) return 'Подготавливаю инструменты для задачи';
  if (/^Смотрю скилы|^Скил\b|^Загружаю скил/i.test(text)) return 'Изучаю инструкции по выполнению задачи';
  if (/песочниц/i.test(text)) return 'Работаю с файлами задачи';
  return text;
}

export function parseActivitySteps(statusText: string): Step[] {
  const lines = (statusText || '')
    .split('\n')
    .map((line) => line.replace(/^(Computer|Оркестратор|Пилот|Дирижёр):\s*/i, '').trim())
    .filter(Boolean);
  const steps: Step[] = [];
  for (const line of lines) {
    const chunks = line.split(/(?=\[\w+\])/).map((item) => item.trim()).filter(Boolean);
    const pieces = chunks.length ? chunks : [line];
    for (const piece of pieces) {
      const tagged = piece.match(/^\[([a-z]+)\]\s*(.*)$/i);
      if (tagged) {
        const kind = tagged[1].toLowerCase() as Kind;
        const text = legacyActivity(tagged[2].trim());
        if (!text) continue;
        steps.push({ kind: KINDS.has(kind) ? kind : inferKind(text), text });
        continue;
      }
      if (/^Раунд\s+\d+/i.test(piece) || piece === 'Computer' || piece === 'Оркестратор' || piece === 'Пилот') continue;
      const text = legacyActivity(piece.replace(/^[✅❌⏳🔄▶⚡]\s*/, ''));
      steps.push({ kind: inferKind(text), text });
    }
  }
  return steps.slice(-12);
}

interface Row {
  kind: Kind;
  title: string;
  /** The object of the action (query, site, command), shown quieter under the title. */
  detail?: string;
}

/** A short plain-language action plus, when there is one, what it is aimed at. */
function describe(step: Step): Row {
  const { kind } = step;
  const raw = step.text.trim();
  if (['plan', 'file', 'check', 'work', 'prepare'].includes(kind)) {
    const [title, ...detail] = raw.split(' — ');
    return { kind, title: capitalize(title), detail: detail.join(' — ') || undefined };
  }
  if (kind === 'search') {
    return /^ищу/i.test(raw) ? { kind, title: capitalize(raw) } : { kind, title: 'Поиск в интернете', detail: raw };
  }
  if (kind === 'browse') {
    return /^(читаю|открываю)/i.test(raw) ? { kind, title: capitalize(raw) } : { kind, title: 'Читаю страницу', detail: raw };
  }
  if (kind === 'ssh') return { kind, title: 'Выполняю действие на подключённом сервере' };
  if (kind === 'api') return { kind, title: 'Обращаюсь к подключённому сервису' };
  if (kind === 'chart') return { kind, title: /^строю/i.test(raw) ? capitalize(raw) : 'Строю график' };
  return { kind, title: capitalize(raw) };
}

export function ActivityFeed({ statusText, reasoning, cloud = false, chatOnly = false }: {
  statusText?: string; reasoning?: string; cloud?: boolean; chatOnly?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const historyId = useId();
  const activeSites = parseActiveSites(statusText || '');
  const rows = parseActivitySteps(statusText || '')
    .filter(({ kind, text }) => chatOnly
      ? kind === 'search' || kind === 'browse'
      : !/^выбрана оптимальная модель(?:\s*·|\s*$)/i.test(text))
    .map(describe);
  const current = rows.at(-1);
  const title = current?.title && !/^думаю[.…]*$/i.test(current.title) ? current.title : 'Думаю…';
  const canExpand = Boolean(reasoning || cloud || current?.detail || rows.length > 1 || activeSites.length > 0);
  useEffect(() => {
    if (!expanded) return;
    const timer = window.setTimeout(() => {
      detailsRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [expanded]);
  const indicator = (
    <>
      <Box component="svg" viewBox="0 0 16 16" aria-hidden="true" data-activity-spinner
        sx={{
          width: 16, height: 16, flex: '0 0 16px', color: 'primary.light',
          animation: `${spin} 1.65s linear infinite`,
          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
        }}>
        <circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor" strokeOpacity=".38" strokeWidth="1.5" strokeLinecap="round" strokeDasharray=".6 3.04" />
        <path d="M8 2.2a5.8 5.8 0 0 1 4.7 2.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </Box>
      <Box component="span" key={title} sx={{
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontWeight: 500,
        backgroundImage: 'linear-gradient(90deg, var(--bt-ink-2) 0%, var(--bt-ink-2) 32%, var(--bt-ink) 50%, var(--bt-ink-2) 68%, var(--bt-ink-2) 100%)',
        backgroundSize: '220% 100%',
        WebkitBackgroundClip: 'text',
        backgroundClip: 'text',
        color: 'transparent',
        animation: `${appear} 150ms ease-out both, ${shimmer} 2.2s linear infinite`,
        '@media (prefers-reduced-motion: reduce)': {
          animation: 'none',
          backgroundImage: 'none',
          color: 'var(--bt-ink-2)',
        },
      }}>{title}</Box>
      <ActiveSites status={statusText || ''} />
    </>
  );
  const rowSx = { display: 'inline-flex', alignItems: 'center', gap: 0.85, minHeight: { xs: 44, sm: 34 }, minWidth: 0, px: 0.75, fontSize: '.875rem', color: 'text.secondary' };

  return (
    <Box data-chat-activity sx={{ maxWidth: '100%', minWidth: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        {canExpand ? (
          <Box component="button" type="button" aria-expanded={expanded} aria-controls={expanded ? historyId : undefined}
            onClick={(event) => { event.stopPropagation(); setExpanded(open => !open); }}
            title="Ход работы" sx={{ ...controlSx, ...rowSx, position: 'relative', zIndex: 1 }}>
            {indicator}
            <Box component="span" aria-hidden="true" sx={{
              display: 'grid', flexShrink: 0, transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 150ms ease-out',
              '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
            }}><CaretDown size={12} /></Box>
          </Box>
        ) : <Box role="status" sx={rowSx}>{indicator}</Box>}
        {canExpand && <Box role="status" sx={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)' }}>{title}</Box>}
      </Box>
      {canExpand && (
        <Collapse in={expanded} timeout="auto" unmountOnExit
          sx={{ '@media (prefers-reduced-motion: reduce)': { transition: 'none !important' } }}>
          <Box ref={detailsRef} id={historyId} sx={{ maxWidth: 584, ml: 1.6, my: 0.5, pl: 1.5, pr: 1, borderLeft: '1px solid var(--bt-hairline)', fontSize: '.8125rem', color: 'text.secondary', overflowWrap: 'anywhere' }}>
            {rows.length > 0 && (
              <Box component="ol" aria-label="История действий" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.75 }}>
                {rows.map(({ title, detail }, index) => {
                  const isActive = index === rows.length - 1;
                  return (
                    <Box component="li" key={index} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                      <Box component="span" aria-hidden="true" sx={{
                        width: 6,
                        height: 6,
                        mt: '0.45em',
                        borderRadius: '50%',
                        flexShrink: 0,
                        bgcolor: isActive ? 'primary.light' : 'var(--bt-overlay-strong)',
                        boxShadow: isActive ? '0 0 0 3px var(--bt-glow)' : 'none',
                        animation: isActive ? `${pulseDot} 1.8s ease-in-out infinite` : 'none',
                        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
                      }} />
                      <Box component="span" sx={{ minWidth: 0, flex: 1 }}>
                        <Box component="span" sx={{ color: isActive ? 'text.primary' : 'text.secondary', fontWeight: isActive ? 500 : 400 }}>{title}</Box>
                        {detail && <Box component="div" sx={{ color: 'text.muted', mt: 0.15 }}>{detail}</Box>}
                      </Box>
                    </Box>
                  );
                })}
              </Box>
            )}
            {rows.length === 0 && activeSites.length > 0 && (
              <Box component="ul" aria-label="Открытые сайты" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                {activeSites.map((site) => (
                  <Box component="li" key={site} sx={{ px: 0.9, py: 0.25, borderRadius: '999px', bgcolor: 'var(--bt-overlay-faint)', border: '1px solid var(--bt-hairline)', fontSize: '.75rem', color: 'text.primary' }}>{site}</Box>
                ))}
              </Box>
            )}
            {reasoning && <Box sx={{ mt: rows.length ? 1 : 0, whiteSpace: 'pre-wrap', maxHeight: 220, overflowY: 'auto', overscrollBehavior: 'contain' }}>{reasoning}</Box>}
            {cloud && <Box sx={{ mt: 1, color: 'text.muted' }}>Задача продолжится в облаке, даже если закрыть вкладку.</Box>}
          </Box>
        </Collapse>
      )}
    </Box>
  );
}
