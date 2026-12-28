import { GalleryNav } from './Widget';
import { useId, useState, type ReactNode } from 'react';
import { Box, Button, FormControlLabel, Radio, RadioGroup, Switch } from '@mui/material';
import { ArrowUpRight, Check, CheckCircle, CheckSquare, Info, Lightbulb, Square, WarningCircle, X } from '@phosphor-icons/react';
import { parseAnswerCard, type AnswerGalleryData, type AnswerPollData } from './richAnswerData';
import { ChatImage } from './ChatImage';

const CALLOUTS = {
  note: { icon: Info, label: 'Обратите внимание', color: 'var(--bt-answer-info)', background: 'var(--bt-answer-info-bg)' },
  tip: { icon: Lightbulb, label: 'Полезный совет', color: 'var(--bt-answer-info)', background: 'var(--bt-answer-info-bg)' },
  success: { icon: CheckCircle, label: 'Готово', color: 'var(--bt-success)', background: 'var(--bt-answer-success-bg)' },
  warning: { icon: WarningCircle, label: 'Важно учесть', color: 'var(--bt-answer-warning)', background: 'var(--bt-answer-warning-bg)' },
  caution: { icon: WarningCircle, label: 'Осторожно', color: 'var(--bt-danger)', background: 'var(--bt-danger-soft)' },
  important: { icon: Info, label: 'Важно', color: 'var(--bt-answer-info)', background: 'var(--bt-answer-info-bg)' },
  summary: { icon: null, label: 'Коротко', color: 'var(--bt-ink)', background: 'var(--bt-panel)' },
};

export function AnswerCallout({ children, node }: { children?: ReactNode; node?: { properties?: Record<string, unknown> } }) {
  const kind = node?.properties?.['data-callout'] as keyof typeof CALLOUTS;
  if (node?.properties?.['data-callout'] === 'details') {
    return <Box component="details" sx={{ my: 1.5, borderBlock: '1px solid var(--bt-hairline)', '&[open]': { pb: 1 },
      '& summary': { cursor: 'pointer', py: 1.25, fontWeight: 600, fontSize: 14, color: 'text.secondary' },
      '& summary::marker': { color: 'var(--bt-ink-muted)' }, '& summary:hover': { color: 'text.primary' },
      '& > p:empty': { display: 'none' }, '& > p:first-of-type': { mt: 0 } }}>
      <summary>{String(node.properties['data-callout-title'] || 'Подробнее')}</summary>
      {children}
    </Box>;
  }
  const style = CALLOUTS[kind];
  if (!style) return <blockquote>{children}</blockquote>;
  const Icon = style.icon;
  const title = String(node?.properties?.['data-callout-title'] || style.label);
  return <Box component="aside" data-answer-callout={kind} aria-label={title} sx={{ my: 2, p: { xs: 1.75, sm: 2.1 }, borderRadius: '14px', border: '1px solid var(--bt-hairline)', bgcolor: style.background, minWidth: 0 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.9, mb: .65, color: style.color, fontSize: '.9375rem', fontWeight: 600, lineHeight: 1.4 }}>{Icon && <Icon size={19} weight="duotone" style={{ flexShrink: 0 }} aria-hidden />}<span>{title}</span></Box>
    <Box sx={{ color: 'var(--bt-ink)', fontSize: '.9375rem', lineHeight: 1.62, '& > :first-child': { mt: 0 }, '& > :last-child': { mb: 0 }, '& p:empty': { display: 'none' } }}>{children}</Box>
  </Box>;
}

export function AnswerCard({ text }: { text: string }) {
  const card = parseAnswerCard(text);
  const [failedImage, setFailedImage] = useState(false);
  const [failedFavicon, setFailedFavicon] = useState(false);
  if (!card) return <Box component="details" sx={{ my: 2, color: 'text.secondary', fontSize: '.875rem' }}><summary>Карточка не отобразилась. Показать текст</summary><Box component="pre" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</Box></Box>;
  let domain = '';
  if (card.url) domain = new URL(card.url).hostname.replace(/^www\./, '');
  const metaChips = card.meta ? card.meta.split(/\s*[·•|]\s*/).map(s => s.trim()).filter(Boolean) : [];
  return <Box component="article" data-answer-card sx={{
    display: 'flex', alignItems: 'flex-start', gap: { xs: 1.5, sm: 2 },
    p: { xs: 1.75, sm: 2.1 }, my: 1.5, minWidth: 0, borderRadius: '16px',
    border: '1px solid var(--bt-hairline)', bgcolor: 'var(--bt-panel)',
    transition: 'border-color 180ms ease, box-shadow 180ms ease',
    '&:hover': {
      borderColor: 'color-mix(in srgb, var(--bt-accent) 28%, var(--bt-hairline))',
      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.045)',
    },
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  }}>
    {card.image && !failedImage && <Box component="img" src={card.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedImage(true)} sx={{ width: { xs: 76, sm: 108 }, height: { xs: 76, sm: 108 }, borderRadius: '12px', objectFit: 'cover', flexShrink: 0, border: '1px solid var(--bt-hairline)', bgcolor: 'var(--bt-overlay-faint)' }} />}
    <Box sx={{ minWidth: 0, flex: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1, rowGap: .75, mb: .75 }}>
        <Box component="h3" sx={{ m: '0 !important', fontSize: '1.05rem !important', fontWeight: 600, lineHeight: 1.35 }}>{card.title}</Box>
        {card.badge && <Box component="span" sx={{ display: 'inline-flex', gap: .5, alignItems: 'center', borderRadius: '999px', px: 1, py: .25, bgcolor: 'var(--bt-answer-success-bg)', color: 'var(--bt-success)', fontSize: '.75rem', fontWeight: 600, lineHeight: 1.5 }}><Check size={12} aria-hidden />{card.badge}</Box>}
        {card.price && <Box component="span" data-answer-card-price sx={{ display: 'inline-flex', alignItems: 'center', ml: { sm: 'auto' }, borderRadius: '999px', px: 1.25, py: .3, bgcolor: 'color-mix(in srgb, var(--bt-accent) 13%, transparent)', color: 'var(--bt-accent)', border: '1px solid color-mix(in srgb, var(--bt-accent) 26%, transparent)', fontSize: '.9rem', fontWeight: 700, lineHeight: 1.35, fontVariantNumeric: 'tabular-nums' }}>{card.price}</Box>}
      </Box>
      <Box sx={{ fontSize: '.9375rem', lineHeight: 1.6, whiteSpace: 'pre-line' }}>{card.description}</Box>
      {(card.pros?.length || card.cons?.length) && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: card.pros?.length && card.cons?.length ? '1fr 1fr' : '1fr' }, gap: 1.25, mt: 1.25 }}>
          {card.pros?.length ? (
            <Box data-answer-card-pros sx={{ p: 1.25, borderRadius: '10px', bgcolor: 'var(--bt-answer-success-bg)', minWidth: 0 }}>
              <Box sx={{ fontSize: '.75rem', fontWeight: 700, color: 'var(--bt-success)', mb: .5, lineHeight: 1.3 }}>Плюсы</Box>
              <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: .4 }}>
                {card.pros.map((item, idx) => (
                  <Box component="li" key={idx} sx={{ display: 'flex', alignItems: 'flex-start', gap: .6, fontSize: '.8375rem', lineHeight: 1.45, color: 'var(--bt-ink)' }}>
                    <Check size={14} weight="bold" style={{ color: 'var(--bt-success)', flexShrink: 0, marginTop: 3 }} aria-hidden />
                    <span>{item}</span>
                  </Box>
                ))}
              </Box>
            </Box>
          ) : null}
          {card.cons?.length ? (
            <Box data-answer-card-cons sx={{ p: 1.25, borderRadius: '10px', bgcolor: 'var(--bt-answer-warning-bg)', minWidth: 0 }}>
              <Box sx={{ fontSize: '.75rem', fontWeight: 700, color: 'var(--bt-answer-warning)', mb: .5, lineHeight: 1.3 }}>Минусы</Box>
              <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: .4 }}>
                {card.cons.map((item, idx) => (
                  <Box component="li" key={idx} sx={{ display: 'flex', alignItems: 'flex-start', gap: .6, fontSize: '.8375rem', lineHeight: 1.45, color: 'var(--bt-ink)' }}>
                    <X size={14} weight="bold" style={{ color: 'var(--bt-answer-warning)', flexShrink: 0, marginTop: 3 }} aria-hidden />
                    <span>{item}</span>
                  </Box>
                ))}
              </Box>
            </Box>
          ) : null}
        </Box>
      )}
      {metaChips.length > 1 ? (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.65, mt: 1.25 }}>
          {metaChips.map((chip, idx) => (
            <Box component="span" key={idx} sx={{
              px: 0.85, py: 0.25, borderRadius: '8px',
              bgcolor: 'var(--bt-overlay-faint)', border: '1px solid var(--bt-hairline)',
              fontSize: '.76rem', lineHeight: 1.4, color: 'text.secondary',
            }}>{chip}</Box>
          ))}
        </Box>
      ) : card.meta ? (
        <Box sx={{ mt: 1, fontSize: '.8125rem', lineHeight: 1.5, color: 'text.secondary' }}>{card.meta}</Box>
      ) : null}
      {card.url && <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, mt: 1.25 }}>
        <Box component="a" href={card.url} target="_blank" rel="noopener noreferrer" sx={{
          display: 'inline-flex', alignItems: 'center', gap: 0.6,
          px: 1.25, py: 0.45, minHeight: 34, borderRadius: '999px',
          bgcolor: 'var(--bt-overlay-faint)', border: '1px solid var(--bt-hairline)',
          fontSize: '.8125rem', fontWeight: 500, color: 'text.primary', textDecoration: 'none',
          transition: 'border-color 150ms ease, background-color 150ms ease, color 150ms ease',
          '&:hover': {
            borderColor: 'color-mix(in srgb, var(--bt-accent) 40%, var(--bt-hairline))',
            bgcolor: 'color-mix(in srgb, var(--bt-accent) 8%, var(--bt-overlay-faint))',
            color: 'var(--bt-accent)',
          },
          '&:focus-visible': { outline: '2px solid var(--bt-answer-info)', outlineOffset: 3 },
          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
        }}>
          {!failedFavicon && domain && (
            <Box component="img" src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`}
              alt="" width={14} height={14} referrerPolicy="no-referrer" onError={() => setFailedFavicon(true)}
              sx={{ borderRadius: '3px', flexShrink: 0 }} />
          )}
          <span>{card.linkLabel || domain}</span>
          <ArrowUpRight size={13} aria-hidden />
        </Box>
        {card.linkLabel && <Box component="span" sx={{ color: 'text.secondary', fontSize: '.75rem', overflowWrap: 'anywhere' }}>{domain}</Box>}
      </Box>}
    </Box>
  </Box>;
}

export function AnswerGallery({ gallery }: { gallery: AnswerGalleryData }) {
  const [slide,change]=useState(-1);
  return <Box component="section" aria-label={gallery.title || 'Галерея изображений'} data-answer-gallery sx={{ my: 2 }}>
    <GalleryNav count={gallery.items.length} index={slide} change={change}/>
    {gallery.title && <Box component="h3" sx={{ fontSize: '1rem', m: 0 }}>{gallery.title}</Box>}
    <Box sx={{ display: 'grid', gridTemplateColumns: slide>=0?'1fr':{ xs: 'repeat(2, minmax(0, 1fr))', sm: `repeat(${gallery.items.length}, minmax(0, 1fr))` }, gap: 1.25 }}>
      {gallery.items.map(({ src, caption }, index) => slide>=0 && index!==slide ? null : <Box component="figure" key={index} sx={{ m: 0, minWidth: 0, '& img[role="button"]': { aspectRatio: '1', objectFit: 'contain' } }}>
        <ChatImage src={src} alt={caption} />
        <Box component="figcaption" sx={{ fontSize: '.8125rem', lineHeight: 1.45, color: 'text.secondary' }}>{caption}</Box>
      </Box>)}
    </Box>
  </Box>;
}

export function AnswerPoll({ poll, onDraft }: { poll: AnswerPollData; onDraft?: (text: string) => void }) {
  const id = useId();
  const [answers, setAnswers] = useState<(string | boolean)[]>(() => poll.questions.map(question => 'checked' in question ? question.checked : ''));
  const [submitted, setSubmitted] = useState('');
  const reply = [poll.title, ...poll.questions.map(({ label }, index) => {
    const answer = answers[index];
    return `${label}: ${typeof answer === 'boolean' ? (answer ? 'Да' : 'Нет') : answer}`;
  })].join('\n');
  function select(index: number, value: string | boolean) {
    setAnswers(previous => previous.map((answer, i) => i === index ? value : answer));
  }
  return <Box component="section" aria-labelledby={id} data-answer-poll sx={{ my: 2, p: { xs: 1.5, sm: 2.25 }, border: '1px solid var(--bt-hairline)', borderRadius: '16px', bgcolor: 'var(--bt-panel)', minWidth: 0 }}>
    <Box component="h3" id={id} sx={{ fontSize: '1rem', m: 0 }}>{poll.title}</Box>
    {poll.questions.map((question, index) => 'options' in question ? (
      <Box key={index} component="fieldset" sx={{ border: 0, p: 0, m: 0, mt: 1.25, minWidth: 0 }}>
        <Box component="legend" id={`${id}-${index}`} sx={{ p: 0, fontWeight: 600, fontSize: '.875rem' }}>{question.label}</Box>
        <RadioGroup name={`${id}-${index}`} aria-labelledby={`${id}-${index}`} value={answers[index]} onChange={(_, value) => select(index, value)}>
          {question.options.map(option => <FormControlLabel key={option} value={option} disabled={!onDraft} control={<Radio size="small" />} label={option} sx={{ m: 0, minHeight: 44, gap: .25 }} />)}
        </RadioGroup>
      </Box>
    ) : <FormControlLabel key={index} disabled={!onDraft} control={<Switch slotProps={{ input: { role: 'switch' } }} checked={answers[index] === true} onChange={(_, value) => select(index, value)} />} label={question.label} sx={{ m: 0, mt: .75, minHeight: 44, display: 'flex', gap: .5 }} />)}
    {onDraft && <Button variant="contained" type="button" fullWidth disabled={answers.includes('') || submitted === reply}
      onClick={() => { onDraft(reply); setSubmitted(reply); }} sx={{ mt: 1.25, minHeight: 44, textTransform: 'none' }}>
      {submitted === reply ? 'Добавлено в сообщение' : 'Добавить в сообщение'}
    </Button>}
  </Box>;
}

export function AnswerCheckbox({ checked }: { checked?: boolean }) {
  const [override, setOverride] = useState<boolean>();
  const done = override ?? Boolean(checked);
  const Icon = done ? CheckSquare : Square;
  return <Box component="button" type="button" role="checkbox" aria-checked={done}
    aria-label="Отметить пункт" title="Отметка действует до закрытия беседы"
    onClick={() => setOverride(!done)}
    sx={{ display: 'inline-flex', verticalAlign: '-.3em', cursor: 'pointer', border: 0, background: 'none',
      p: .5, m: -.5, mr: .25, borderRadius: 1, color: done ? 'var(--bt-success)' : 'var(--bt-ink-muted)',
      '&:hover': { bgcolor: 'var(--bt-overlay-faint)' }, '&:focus-visible': { outline: '2px solid currentColor' } }}>
    <Icon size={20} weight={done ? 'fill' : 'regular'} aria-hidden />
  </Box>;
}
