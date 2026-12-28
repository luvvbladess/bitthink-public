import { useState, type CSSProperties } from 'react';
import {
  ArrowCounterClockwise,
  Calculator as CalcIcon,
  ChartBar,
  ChartPieSlice,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  FlowArrow,
  MapPin,
  Minus,
  Question,
  Scales,
  SortAscending,
  TrendDown,
  TrendUp,
  X,
  XCircle,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';

const PALETTE = [
  'var(--bt-accent, #0ea5e9)',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#14b8a6',
  '#6366f1',
  '#f97316',
];

const shell: CSSProperties = {
  margin: '14px 0',
  border: '1px solid var(--bt-hairline, rgba(135,151,165,0.28))',
  borderRadius: 16,
  background: 'var(--bt-panel, rgba(135,151,165,0.06))',
  color: 'var(--bt-ink, inherit)',
  overflow: 'hidden',
  lineHeight: 1.5,
  overflowWrap: 'anywhere',
  boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
};

const headerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 10,
  padding: '12px 16px',
  borderBottom: '1px solid var(--bt-hairline, rgba(135,151,165,0.2))',
  background: 'var(--bt-overlay-faint, rgba(135,151,165,0.05))',
  flexWrap: 'wrap',
};

const bodyStyle: CSSProperties = {
  padding: '14px 16px',
};

const pillBtn = (active = false): CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  border: `1px solid ${active ? 'var(--bt-accent, #0ea5e9)' : 'var(--bt-hairline, rgba(135,151,165,0.35))'}`,
  background: active ? 'color-mix(in srgb, var(--bt-accent, #0ea5e9) 14%, transparent)' : 'transparent',
  color: active ? 'var(--bt-accent, #0ea5e9)' : 'var(--bt-ink, inherit)',
  borderRadius: 9,
  padding: '5px 10px',
  fontSize: '0.8125rem',
  fontWeight: active ? 600 : 500,
  cursor: 'pointer',
  transition: 'background 140ms ease, border-color 140ms ease, color 140ms ease',
  lineHeight: 1.3,
});

const badgeStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '2px 8px',
  borderRadius: 999,
  fontSize: '0.72rem',
  fontWeight: 600,
  background: 'var(--bt-overlay-faint, rgba(135,151,165,0.12))',
  color: 'var(--bt-ink-muted, #64748b)',
  whiteSpace: 'nowrap',
};

const row: CSSProperties = {
  display: 'flex',
  gap: 8,
  flexWrap: 'wrap',
  alignItems: 'center',
};

const label = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= 500;
const optStr = (s: unknown, max = 500): string | undefined =>
  typeof s === 'string' && s.trim() ? s.trim().slice(0, max) : undefined;
const num = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumSignificantDigits: 10 });
const strList = (v: unknown, max = 8): string[] =>
  Array.isArray(v) ? v.filter(label).slice(0, max).map((s) => s.trim()) : [];

type Item = {
  label?: string;
  value?: number | string;
  detail?: string;
  lat?: number;
  lon?: number;
  delta?: string;
  trend?: 'up' | 'down' | 'neutral';
  date?: string;
  tag?: string;
  badge?: string;
  score?: number;
  summary?: string;
  pros?: string[];
  cons?: string[];
  question?: string;
  options?: string[];
  answer?: number;
  explanation?: string;
};

const WIDGET_META: Record<string, { icon: PhosphorIcon; tag: string }> = {
  chart: { icon: ChartBar, tag: 'Диаграмма' },
  metrics: { icon: TrendUp, tag: 'Показатели' },
  timeline: { icon: ClockCounterClockwise, tag: 'Таймлайн' },
  compare: { icon: Scales, tag: 'Сравнение' },
  diagram: { icon: FlowArrow, tag: 'Процесс' },
  calculator: { icon: CalcIcon, tag: 'Калькулятор' },
  quiz: { icon: Question, tag: 'Самопроверка' },
  map: { icon: MapPin, tag: 'Карта' },
};

export function Widget({ text, open }: { text: string; open?: (url: string) => void }) {
  if (text.length > 28000) return <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</pre>;
  try {
    const d = JSON.parse(text);
    if (!d || typeof d !== 'object' || !label(d.title)) throw Error('bad widget');
    const items: Item[] = Array.isArray(d.items) ? d.items : [];
    const unit = optStr(d.unit, 40);
    const subtitle = optStr(d.subtitle, 200);
    let body = null;
    let mode: string = String(d.type || '');

    if (d.type === 'calculator' && ['+', '-', '*', '/', '%'].includes(d.op) && num(d.a) && num(d.b) && label(d.left) && label(d.right)) {
      body = <Calc key={text} left={d.left} right={d.right} a={d.a} b={d.b} op={d.op} unit={unit} />;
    } else if (items.length > 0 && items.length <= 20) {
      if (d.type === 'chart' && items.every((i) => label(i.label) && num(i.value))) {
        body = <Chart items={items as Array<{ label: string; value: number; detail?: string }>} unit={unit} />;
      } else if (d.type === 'diagram' && items.every((i) => label(i.label) && label(i.detail))) {
        body = <Flow items={items as Array<{ label: string; detail: string }>} />;
      } else if (d.type === 'map' && items.every((i) => label(i.label) && num(i.lat) && num(i.lon) && Math.abs(i.lat) <= 85 && Math.abs(i.lon) <= 180)) {
        body = <Places items={items as Array<{ label: string; lat: number; lon: number }>} open={open} />;
      } else if (d.type === 'metrics' && items.length <= 8 && items.every((i) => label(i.label) && (num(i.value) || label(i.value)))) {
        body = <Metrics items={items} />;
      } else if (d.type === 'timeline' && items.length >= 2 && items.length <= 12 && items.every((i) => label(i.date) && label(i.label) && label(i.detail))) {
        body = <Timeline items={items as Array<{ date: string; label: string; detail: string; tag?: string }>} />;
      } else if (d.type === 'compare' && items.length >= 2 && items.length <= 4 && items.every((i) => label(i.label))) {
        body = <Compare items={items} />;
      } else if (
        d.type === 'quiz' &&
        items.length <= 8 &&
        items.every(
          (i) =>
            label(i.question) &&
            Array.isArray(i.options) &&
            i.options.length >= 2 &&
            i.options.length <= 6 &&
            i.options.every(label) &&
            num(i.answer) &&
            Number.isInteger(i.answer) &&
            i.answer >= 0 &&
            i.answer < i.options.length,
        )
      ) {
        body = <Quiz key={text} items={items as Array<{ question: string; options: string[]; answer: number; explanation?: string }>} />;
      }
    }

    if (body) {
      const meta = WIDGET_META[mode] || { icon: ChartBar, tag: 'Интерактив' };
      const Icon = meta.icon;
      return (
        <section style={shell} data-bitthink-widget={mode}>
          <div style={headerStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: '1 1 200px' }}>
              <span
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 8,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  background: 'color-mix(in srgb, var(--bt-accent, #0ea5e9) 14%, transparent)',
                  color: 'var(--bt-accent, #0ea5e9)',
                }}
                aria-hidden
              >
                <Icon size={16} weight="duotone" />
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 650, fontSize: '0.9375rem', lineHeight: 1.3 }}>{d.title}</div>
                {subtitle && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--bt-ink-muted, #64748b)', marginTop: 1 }}>{subtitle}</div>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              {unit && <span style={badgeStyle}>{unit}</span>}
              <span style={badgeStyle}>{meta.tag}</span>
            </div>
          </div>
          <div style={bodyStyle}>{body}</div>
        </section>
      );
    }
  } catch {
    /* Preserve malformed output as inert text. */
  }
  return <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</pre>;
}

function Calc({ left, right, a, b, op, unit }: { left: string; right: string; a: number; b: number; op: string; unit?: string }) {
  const [values, set] = useState([String(a), String(b)]);
  const [x, y] = values.map((s) => (s.trim() ? Number(s.replace(',', '.')) : NaN));
  const result = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : (x * y) / 100;
  const dirty = values[0] !== String(a) || values[1] !== String(b);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={row}>
        {[left, right].map((name, i) => (
          <label key={i} style={{ flex: '1 1 130px', minWidth: 0, fontSize: '0.8125rem', color: 'var(--bt-ink-muted, #64748b)' }}>
            <span style={{ display: 'block', marginBottom: 4, fontWeight: 500 }}>{name}</span>
            <input
              style={{
                width: '100%',
                display: 'block',
                boxSizing: 'border-box',
                padding: '9px 12px',
                borderRadius: 10,
                border: '1px solid var(--bt-hairline, rgba(135,151,165,0.35))',
                background: 'var(--bt-canvas, transparent)',
                color: 'var(--bt-ink, inherit)',
                fontSize: '0.9375rem',
                fontVariantNumeric: 'tabular-nums',
              }}
              inputMode="decimal"
              value={values[i]}
              onChange={(e) => set(values.map((v, j) => (i === j ? e.target.value : v)))}
            />
          </label>
        ))}
      </div>
      <div
        style={{
          ...row,
          justifyContent: 'space-between',
          padding: '10px 14px',
          borderRadius: 12,
          background: 'var(--bt-overlay-faint, rgba(135,151,165,0.08))',
        }}
      >
        <output style={{ fontSize: '0.875rem', color: 'var(--bt-ink-muted, #64748b)' }}>
          {op === '%' ? 'Доля от суммы' : `${left} ${op} ${right}`} ={' '}
          <strong style={{ fontSize: '1.15rem', color: 'var(--bt-ink, inherit)', fontVariantNumeric: 'tabular-nums' }}>
            {num(result) ? `${fmt(result)}${unit ? ' ' + unit : ''}` : op === '/' && y === 0 ? 'Деление на ноль' : 'Проверьте значения'}
          </strong>
        </output>
        {dirty && (
          <button type="button" style={pillBtn(false)} onClick={() => set([String(a), String(b)])}>
            <ArrowCounterClockwise size={13} /> Сброс
          </button>
        )}
      </div>
    </div>
  );
}

function Chart({ items, unit }: { items: Array<{ label: string; value: number; detail?: string }>; unit?: string }) {
  const [view, setView] = useState<'bar' | 'donut'>('bar');
  const [sorted, setSorted] = useState(false);
  const [active, setActive] = useState(-1);

  const canDonut = items.length >= 2 && items.every((i) => i.value > 0);
  const display = sorted ? [...items].sort((a, b) => b.value - a.value) : items;
  const max = Math.max(...display.map((i) => Math.abs(i.value))) || 1;
  const totalPos = display.reduce((sum, i) => sum + (i.value > 0 ? i.value : 0), 0);
  const mixed = display.some((i) => i.value < 0);

  const r = 56;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ ...row, justifyContent: 'space-between' }}>
        <div style={row}>
          <button type="button" style={pillBtn(view === 'bar')} onClick={() => setView('bar')}>
            <ChartBar size={14} weight="duotone" /> Столбцы
          </button>
          {canDonut && (
            <button type="button" style={pillBtn(view === 'donut')} onClick={() => setView('donut')}>
              <ChartPieSlice size={14} weight="duotone" /> Доли
            </button>
          )}
        </div>
        {display.length >= 3 && (
          <button type="button" style={pillBtn(sorted)} onClick={() => { setSorted((s) => !s); setActive(-1); }}>
            <SortAscending size={14} /> По убыванию
          </button>
        )}
      </div>

      {view === 'donut' && canDonut ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 18, paddingTop: 4 }}>
          <div style={{ position: 'relative', width: 148, height: 148, flexShrink: 0, margin: '0 auto' }}>
            <svg viewBox="0 0 148 148" width={148} height={148} role="img" aria-label="Круговая диаграмма">
              <circle cx={74} cy={74} r={r} fill="none" stroke="var(--bt-overlay-faint, rgba(135,151,165,0.18))" strokeWidth={20} />
              {display.map((item, idx) => {
                const frac = item.value / (totalPos || 1);
                const dash = frac * circ;
                const currentOffset = offset;
                offset += dash;
                const isAct = active === idx;
                return (
                  <circle
                    key={idx}
                    cx={74}
                    cy={74}
                    r={r}
                    fill="none"
                    stroke={PALETTE[idx % PALETTE.length]}
                    strokeWidth={isAct ? 25 : 20}
                    strokeDasharray={`${dash} ${circ - dash}`}
                    strokeDashoffset={-currentOffset}
                    transform="rotate(-90 74 74)"
                    style={{
                      opacity: active < 0 || isAct ? 1 : 0.42,
                      cursor: 'pointer',
                      transition: 'stroke-width 150ms ease, opacity 150ms ease',
                    }}
                    onMouseEnter={() => setActive(idx)}
                    onMouseLeave={() => setActive(-1)}
                    onClick={() => setActive(active === idx ? -1 : idx)}
                  />
                );
              })}
            </svg>
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
                textAlign: 'center',
                padding: 18,
              }}
            >
              <strong style={{ fontSize: '0.95rem', fontVariantNumeric: 'tabular-nums', lineHeight: 1.15 }}>
                {active >= 0 ? `${Math.round((display[active].value / (totalPos || 1)) * 100)}%` : fmt(totalPos)}
              </strong>
              <span style={{ fontSize: '0.7rem', color: 'var(--bt-ink-muted, #64748b)', marginTop: 2 }}>
                {active >= 0 ? display[active].label.slice(0, 16) : unit || 'Всего'}
              </span>
            </div>
          </div>
          <div style={{ flex: '1 1 200px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {display.map((item, idx) => {
              const pct = Math.round((item.value / (totalPos || 1)) * 100);
              const isAct = active === idx;
              return (
                <div
                  key={idx}
                  onMouseEnter={() => setActive(idx)}
                  onMouseLeave={() => setActive(-1)}
                  onClick={() => setActive(isAct ? -1 : idx)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 10,
                    cursor: 'pointer',
                    background: isAct ? 'var(--bt-overlay-faint, rgba(135,151,165,0.12))' : 'transparent',
                    transition: 'background 140ms ease',
                  }}
                >
                  <div style={{ ...row, justifyContent: 'space-between', fontSize: '0.85rem' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <span style={{ width: 9, height: 9, borderRadius: 99, background: PALETTE[idx % PALETTE.length], flexShrink: 0 }} />
                      {item.label}
                    </span>
                    <b style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(item.value)}{unit ? ` ${unit}` : ''} <span style={{ color: 'var(--bt-ink-muted, #64748b)', fontWeight: 500 }}>({pct}%)</span>
                    </b>
                  </div>
                  {isAct && label(item.detail) && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--bt-ink-muted, #64748b)', marginTop: 3, paddingLeft: 16 }}>
                      {item.detail}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div onMouseLeave={() => setActive(-1)} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {display.map((i, n) => {
            const pct = canDonut ? Math.round((i.value / (totalPos || 1)) * 100) : null;
            const isAct = active === n;
            return (
              <div
                tabIndex={0}
                key={n}
                title={`${i.label} · ${fmt(i.value)}`}
                onMouseEnter={() => setActive(n)}
                onFocus={() => setActive(n)}
                onBlur={() => setActive(-1)}
                onClick={() => setActive(isAct ? -1 : n)}
                style={{
                  padding: '7px 10px',
                  borderRadius: 10,
                  cursor: 'pointer',
                  background: isAct ? 'var(--bt-overlay-faint, rgba(135,151,165,0.12))' : 'transparent',
                  transition: 'background 140ms ease',
                }}
              >
                <div style={{ ...row, justifyContent: 'space-between', marginBottom: 4, fontSize: '0.86rem' }}>
                  <span>{i.label}</span>
                  <b style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {fmt(i.value)}{unit ? ` ${unit}` : ''}
                    {pct !== null && (
                      <span style={{ color: 'var(--bt-ink-muted, #64748b)', fontWeight: 500, fontSize: '0.78rem' }}> · {pct}%</span>
                    )}
                  </b>
                </div>
                <div style={{ background: 'var(--bt-overlay-faint, rgba(135,151,165,0.15))', borderRadius: 6, overflow: 'hidden', height: 9 }}>
                  <div
                    style={{
                      background: i.value < 0 ? '#e07a5f' : PALETTE[n % PALETTE.length],
                      height: '100%',
                      borderRadius: 6,
                      opacity: active < 0 || isAct ? 1 : 0.55,
                      width: `${(Math.abs(i.value) / max) * (mixed ? 50 : 100)}%`,
                      marginLeft: mixed ? `${50 + (Math.min(i.value / max, 0) * 50)}%` : 0,
                      transition: 'width 260ms ease, opacity 150ms ease',
                    }}
                  />
                </div>
                {isAct && label(i.detail) && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--bt-ink-muted, #64748b)', marginTop: 4 }}>{i.detail}</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Metrics({ items }: { items: Item[] }) {
  const [selected, setSelected] = useState(-1);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(148px, 1fr))', gap: 10 }}>
      {items.map((item, idx) => {
        const trend = item.trend || (typeof item.delta === 'string' && item.delta.trim().startsWith('+') ? 'up' : typeof item.delta === 'string' && item.delta.trim().startsWith('-') ? 'down' : 'neutral');
        const trendColor = trend === 'up' ? 'var(--bt-success, #10b981)' : trend === 'down' ? '#e05a4f' : 'var(--bt-ink-muted, #64748b)';
        const TrendIcon = trend === 'up' ? TrendUp : trend === 'down' ? TrendDown : Minus;
        const isSel = selected === idx;
        return (
          <button
            type="button"
            key={idx}
            onClick={() => setSelected(isSel ? -1 : idx)}
            style={{
              textAlign: 'left',
              padding: '12px 13px',
              borderRadius: 12,
              border: `1px solid ${isSel ? 'var(--bt-accent, #0ea5e9)' : 'var(--bt-hairline, rgba(135,151,165,0.22))'}`,
              background: isSel ? 'color-mix(in srgb, var(--bt-accent, #0ea5e9) 8%, transparent)' : 'var(--bt-canvas, transparent)',
              color: 'inherit',
              cursor: label(item.detail) ? 'pointer' : 'default',
              transition: 'border-color 140ms ease, background 140ms ease',
            }}
          >
            <div style={{ fontSize: '0.77rem', color: 'var(--bt-ink-muted, #64748b)', fontWeight: 500, marginBottom: 4 }}>
              {item.label}
            </div>
            <div style={{ fontSize: '1.25rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}>
              {typeof item.value === 'number' ? fmt(item.value) : item.value}
            </div>
            {label(item.delta) && (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  marginTop: 6,
                  padding: '2px 7px',
                  borderRadius: 999,
                  fontSize: '0.73rem',
                  fontWeight: 600,
                  color: trendColor,
                  background: `color-mix(in srgb, ${trendColor} 12%, transparent)`,
                }}
              >
                <TrendIcon size={12} weight="bold" />
                {item.delta}
              </div>
            )}
            {label(item.detail) && (
              <div style={{ fontSize: '0.76rem', color: 'var(--bt-ink-muted, #64748b)', marginTop: 6, lineHeight: 1.4 }}>
                {item.detail}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Timeline({ items }: { items: Array<{ date: string; label: string; detail: string; tag?: string }> }) {
  const [openIdx, setOpenIdx] = useState(0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        const isOpen = openIdx === idx;
        return (
          <div key={idx} style={{ display: 'flex', gap: 12, alignItems: 'stretch' }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 18, flexShrink: 0 }}>
              <span
                style={{
                  width: 11,
                  height: 11,
                  marginTop: 7,
                  borderRadius: 99,
                  background: isOpen ? 'var(--bt-accent, #0ea5e9)' : 'var(--bt-hairline, rgba(135,151,165,0.55))',
                  boxShadow: isOpen ? '0 0 0 4px color-mix(in srgb, var(--bt-accent, #0ea5e9) 18%, transparent)' : 'none',
                  transition: 'all 160ms ease',
                  flexShrink: 0,
                }}
              />
              {!isLast && (
                <span style={{ flex: 1, width: 2, background: 'var(--bt-hairline, rgba(135,151,165,0.28))', marginTop: 4 }} />
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpenIdx(isOpen ? -1 : idx)}
              style={{
                flex: 1,
                minWidth: 0,
                textAlign: 'left',
                marginBottom: isLast ? 0 : 10,
                padding: '8px 12px',
                borderRadius: 11,
                border: `1px solid ${isOpen ? 'var(--bt-accent, #0ea5e9)' : 'var(--bt-hairline, rgba(135,151,165,0.2))'}`,
                background: isOpen ? 'color-mix(in srgb, var(--bt-accent, #0ea5e9) 6%, transparent)' : 'var(--bt-canvas, transparent)',
                color: 'inherit',
                cursor: 'pointer',
                transition: 'border-color 140ms ease, background 140ms ease',
              }}
            >
              <div style={{ ...row, justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontWeight: 600, fontSize: '0.89rem' }}>{item.label}</span>
                <span style={row}>
                  {label(item.tag) && <span style={badgeStyle}>{item.tag}</span>}
                  <span style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--bt-accent, #0ea5e9)', fontVariantNumeric: 'tabular-nums' }}>
                    {item.date}
                  </span>
                </span>
              </div>
              {isOpen && (
                <div style={{ fontSize: '0.84rem', color: 'var(--bt-ink-muted, #64748b)', marginTop: 6, lineHeight: 1.55 }}>
                  {item.detail}
                </div>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Compare({ items }: { items: Item[] }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
      {items.map((item, idx) => {
        const pros = strList(item.pros, 6);
        const cons = strList(item.cons, 6);
        const score = num(item.score) ? Math.max(0, Math.min(100, item.score)) : null;
        return (
          <div
            key={idx}
            style={{
              padding: '13px 14px',
              borderRadius: 12,
              border: `1px solid ${label(item.badge) ? 'var(--bt-accent, #0ea5e9)' : 'var(--bt-hairline, rgba(135,151,165,0.24))'}`,
              background: 'var(--bt-canvas, transparent)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ ...row, justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <strong style={{ fontSize: '0.94rem', lineHeight: 1.3 }}>{item.label}</strong>
              {label(item.badge) && (
                <span
                  style={{
                    ...badgeStyle,
                    background: 'color-mix(in srgb, var(--bt-accent, #0ea5e9) 14%, transparent)',
                    color: 'var(--bt-accent, #0ea5e9)',
                  }}
                >
                  {item.badge}
                </span>
              )}
            </div>
            {score !== null && (
              <div>
                <div style={{ ...row, justifyContent: 'space-between', fontSize: '0.75rem', color: 'var(--bt-ink-muted, #64748b)', marginBottom: 3 }}>
                  <span>Оценка</span>
                  <strong style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--bt-ink, inherit)' }}>{score}/100</strong>
                </div>
                <div style={{ height: 6, borderRadius: 99, background: 'var(--bt-overlay-faint, rgba(135,151,165,0.16))', overflow: 'hidden' }}>
                  <div style={{ width: `${score}%`, height: '100%', borderRadius: 99, background: PALETTE[idx % PALETTE.length], transition: 'width 260ms ease' }} />
                </div>
              </div>
            )}
            {label(item.summary) && (
              <div style={{ fontSize: '0.82rem', color: 'var(--bt-ink-muted, #64748b)', lineHeight: 1.45 }}>{item.summary}</div>
            )}
            {pros.length > 0 && (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {pros.map((p, i) => (
                  <li key={i} style={{ display: 'flex', gap: 6, fontSize: '0.81rem', alignItems: 'flex-start' }}>
                    <Check size={14} weight="bold" style={{ color: 'var(--bt-success, #10b981)', flexShrink: 0, marginTop: 3 }} />
                    <span>{p}</span>
                  </li>
                ))}
              </ul>
            )}
            {cons.length > 0 && (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {cons.map((c, i) => (
                  <li key={i} style={{ display: 'flex', gap: 6, fontSize: '0.81rem', alignItems: 'flex-start', color: 'var(--bt-ink-muted, #64748b)' }}>
                    <X size={14} weight="bold" style={{ color: '#e07a5f', flexShrink: 0, marginTop: 3 }} />
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Flow({ items }: { items: Array<{ label: string; detail: string }> }) {
  const [n, set] = useState(0);
  const progressPct = ((n + 1) / items.length) * 100;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ height: 4, borderRadius: 99, background: 'var(--bt-overlay-faint, rgba(135,151,165,0.18))', overflow: 'hidden' }}>
        <div style={{ width: `${progressPct}%`, height: '100%', background: 'var(--bt-accent, #0ea5e9)', transition: 'width 200ms ease' }} />
      </div>
      <div style={row}>
        {items.map((i, j) => (
          <div key={j} style={row}>
            {j > 0 && <span style={{ color: 'var(--bt-ink-muted, #64748b)', fontSize: '0.85rem' }}>→</span>}
            <button type="button" aria-pressed={n === j} style={pillBtn(n === j)} onClick={() => set(j)}>
              <span style={{ opacity: 0.7, fontVariantNumeric: 'tabular-nums' }}>{j + 1}.</span> {i.label}
            </button>
          </div>
        ))}
      </div>
      <div
        aria-live="polite"
        style={{
          padding: '12px 14px',
          borderRadius: 12,
          border: '1px solid var(--bt-hairline, rgba(135,151,165,0.22))',
          background: 'var(--bt-canvas, transparent)',
          fontSize: '0.89rem',
          lineHeight: 1.55,
        }}
      >
        <div style={{ fontWeight: 600, marginBottom: 4 }}>
          Шаг {n + 1} из {items.length}: {items[n]?.label}
        </div>
        <div style={{ color: 'var(--bt-ink-muted, #64748b)' }}>{items[n]?.detail}</div>
      </div>
      <div style={{ ...row, justifyContent: 'space-between' }}>
        <button type="button" disabled={n === 0} style={{ ...pillBtn(false), opacity: n === 0 ? 0.45 : 1 }} onClick={() => set(Math.max(0, n - 1))}>
          ← Назад
        </button>
        <button type="button" disabled={n === items.length - 1} style={{ ...pillBtn(false), opacity: n === items.length - 1 ? 0.45 : 1 }} onClick={() => set(Math.min(items.length - 1, n + 1))}>
          Далее →
        </button>
      </div>
    </div>
  );
}

function Quiz({ items }: { items: Array<{ question: string; options: string[]; answer: number; explanation?: string }> }) {
  const [picked, setPicked] = useState<Record<number, number>>({});
  const answered = Object.keys(picked).length;
  const correct = items.filter((q, idx) => picked[idx] === q.answer).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {items.map((q, qi) => {
        const choice = picked[qi];
        const done = choice !== undefined;
        return (
          <div
            key={qi}
            style={{
              padding: '12px 13px',
              borderRadius: 12,
              border: '1px solid var(--bt-hairline, rgba(135,151,165,0.22))',
              background: 'var(--bt-canvas, transparent)',
            }}
          >
            <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 8 }}>
              {qi + 1}. {q.question}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {q.options.map((opt, oi) => {
                const isRight = done && oi === q.answer;
                const isWrong = done && oi === choice && oi !== q.answer;
                const borderColor = isRight
                  ? 'var(--bt-success, #10b981)'
                  : isWrong
                    ? '#e05a4f'
                    : 'var(--bt-hairline, rgba(135,151,165,0.3))';
                const bg = isRight
                  ? 'color-mix(in srgb, var(--bt-success, #10b981) 12%, transparent)'
                  : isWrong
                    ? 'color-mix(in srgb, #e05a4f 12%, transparent)'
                    : 'transparent';
                return (
                  <button
                    type="button"
                    key={oi}
                    disabled={done}
                    onClick={() => setPicked((p) => ({ ...p, [qi]: oi }))}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      textAlign: 'left',
                      padding: '8px 11px',
                      borderRadius: 9,
                      border: `1px solid ${borderColor}`,
                      background: bg,
                      color: 'inherit',
                      fontSize: '0.86rem',
                      cursor: done ? 'default' : 'pointer',
                    }}
                  >
                    <span>{opt}</span>
                    {isRight && <CheckCircle size={16} weight="fill" style={{ color: 'var(--bt-success, #10b981)', flexShrink: 0 }} />}
                    {isWrong && <XCircle size={16} weight="fill" style={{ color: '#e05a4f', flexShrink: 0 }} />}
                  </button>
                );
              })}
            </div>
            {done && label(q.explanation) && (
              <div style={{ fontSize: '0.8rem', color: 'var(--bt-ink-muted, #64748b)', marginTop: 8, lineHeight: 1.45 }}>
                {q.explanation}
              </div>
            )}
          </div>
        );
      })}
      {answered > 0 && (
        <div style={{ ...row, justifyContent: 'space-between', fontSize: '0.86rem' }}>
          <span>
            Результат: <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{correct} / {items.length}</strong>
            {answered < items.length && <span style={{ color: 'var(--bt-ink-muted, #64748b)' }}> (отвечено {answered})</span>}
          </span>
          <button type="button" style={pillBtn(false)} onClick={() => setPicked({})}>
            <ArrowCounterClockwise size={13} /> Пройти заново
          </button>
        </div>
      )}
    </div>
  );
}

function Places({ items, open }: { items: Array<{ label: string; lat: number; lon: number }>; open?: (url: string) => void }) {
  const [enabled, show] = useState(false);
  const [selected, select] = useState(-1);
  const [failed, fail] = useState(false);
  const points = items.map((p) => ({ x: (p.lon + 180) / 360, y: (1 - Math.asinh(Math.tan((p.lat * Math.PI) / 180)) / Math.PI) / 2 }));
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
  const span = (v: number[]) => Math.max(...v) - Math.min(...v);
  const z = selected >= 0 ? 14 : Math.min(14, Math.max(0, Math.floor(Math.log2(0.82 / Math.max(span(xs), span(ys), 0.00001)))));
  const count = 2 ** z;
  const center = points[selected] || { x: mid(xs), y: mid(ys) };
  const x = center.x * count;
  const y = center.y * count;
  const link = (url: string, name: string) => (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      style={{ color: 'var(--bt-accent, #0ea5e9)', fontSize: '0.82rem', fontWeight: 500 }}
      onClick={(e) => {
        if (open) {
          e.preventDefault();
          open(url);
        }
      }}
    >
      {name}
    </a>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {!enabled ? (
        <button type="button" style={pillBtn(true)} onClick={() => show(true)}>
          <MapPin size={14} weight="duotone" /> Загрузить карту OpenStreetMap
        </button>
      ) : (
        <>
          <div style={{ position: 'relative', overflow: 'hidden', height: 256, borderRadius: 12, background: 'var(--bt-overlay-faint, rgba(135,151,165,0.18))' }}>
            {Array.from({ length: 15 }, (_, j) => {
              const a = Math.floor(x) + (j % 5) - 2;
              const b = Math.floor(y) + Math.floor(j / 5) - 1;
              if (b < 0 || b >= count) return null;
              return (
                <img
                  key={j}
                  alt=""
                  onError={() => fail(true)}
                  style={{ position: 'absolute', top: 128 + (b - y) * 256, left: `calc(50% + ${(a - x) * 256}px)`, width: 256, height: 256, maxWidth: 'none', margin: 0, borderRadius: 0 }}
                  src={`https://tile.openstreetmap.org/${z}/${((a % count) + count) % count}/${b}.png`}
                />
              );
            })}
            {points.map((p, j) => (
              <button
                type="button"
                key={j}
                title={items[j].label}
                onClick={() => select(j)}
                style={{
                  position: 'absolute',
                  left: `calc(50% + ${(p.x * count - x) * 256}px)`,
                  top: 128 + (p.y * count - y) * 256,
                  transform: 'translate(-50%,-50%)',
                  borderRadius: 20,
                  background: '#006d91',
                  color: 'white',
                  border: '2px solid white',
                  padding: '3px 8px',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {j + 1}
              </button>
            ))}
          </div>
          <div style={{ ...row, justifyContent: 'space-between', fontSize: '0.76rem', color: 'var(--bt-ink-muted, #64748b)' }}>
            <span>
              {link('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors')} {failed && '· Часть карты недоступна'}
            </span>
            {selected >= 0 && (
              <button type="button" style={pillBtn(false)} onClick={() => select(-1)}>
                Все места
              </button>
            )}
          </div>
        </>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {items.map((p, j) => (
          <div style={{ ...row, justifyContent: 'space-between' }} key={j}>
            <button type="button" style={pillBtn(selected === j)} onClick={() => { select(j); show(true); }}>
              {j + 1}. {p.label}
            </button>
            {link(`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=16/${p.lat}/${p.lon}`, 'Открыть ↗')}
          </div>
        ))}
      </div>
    </div>
  );
}

export function GalleryNav({ count, index, change }: { count: number; index: number; change: (n: number) => void }) {
  if (count < 2) return null;
  return (
    <div style={{ ...row, justifyContent: 'flex-end', marginBottom: 8 }}>
      <button type="button" style={pillBtn(false)} aria-label="Предыдущее изображение" onClick={() => change(index < 1 ? count - 1 : index - 1)}>
        ←
      </button>
      <button type="button" style={pillBtn(index >= 0)} onClick={() => change(index < 0 ? 0 : -1)}>
        {index < 0 ? 'Карусель' : `${index + 1} / ${count} · Все`}
      </button>
      <button type="button" style={pillBtn(false)} aria-label="Следующее изображение" onClick={() => change((index + 1) % count)}>
        →
      </button>
    </div>
  );
}
