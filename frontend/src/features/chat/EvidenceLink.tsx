import { useState, type ReactNode } from 'react';
import { Box, Button, Popover, Tooltip, Typography } from '@mui/material';
import { ArrowSquareOut, BookOpenText } from '@phosphor-icons/react';
import { citedSource, sourceTitle, type ParsedSource } from './sources';

export type ProjectCitation = { projectId: string; entryId: string; revision: number; offset: number };
export function projectCitation(href?: string): ProjectCitation | null {
  const match = /^#project\/([a-f0-9]{32})\/([a-f0-9]{32})\/(\d+)\/(\d+)$/.exec(href || '');
  return match ? { projectId: match[1], entryId: match[2], revision: Number(match[3]), offset: Number(match[4]) } : null;
}

export function EvidenceLink({ href, children, sources, onProject }: { href?: string; children?: ReactNode; sources: ParsedSource[]; onProject?: (source: ProjectCitation) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const local = projectCitation(href);
  const source = citedSource(href, sources);
  if (local) return <Box component="button" type="button" onClick={() => onProject?.(local)} disabled={!onProject}
    sx={{ border: 0, p: 0, bgcolor: 'transparent', color: 'primary.light', font: 'inherit', textDecoration: 'underline', textUnderlineOffset: '3px', cursor: 'pointer' }}>{children}</Box>;
  if (!source) return <a title={href} href={href} target={href?.startsWith('http') ? '_blank' : undefined} rel="noreferrer">{children}</a>;
  const title = sourceTitle(source);
  const read = source.evidenceState === 'read';
  return <>
    <Tooltip describeChild enterDelay={300} disableTouchListener disableHoverListener={!!anchor} title={<Box sx={{py:.5,overflowWrap:'anywhere'}}>
      <strong>{title}</strong>
      <Box sx={{my:.5}}>{((read?source.answerExcerpt:'')||source.snippet||'').slice(0,320)}</Box>
      {source.domain}
    </Box>}>
    <Box component="button"  type="button" aria-label={`Источник: ${title}`} aria-haspopup="dialog"
      aria-expanded={Boolean(anchor)} onClick={event => setAnchor(event.currentTarget)} sx={{
        display: 'inline-flex', alignItems: 'center', gap: .5, maxWidth: '100%', minHeight: 28, px: .85,
        verticalAlign: 'middle', color: 'text.primary', bgcolor: 'var(--bt-overlay-faint)', border: '1px solid var(--bt-hairline)',
        borderRadius: '8px', font: 'inherit', fontSize: '.75rem', lineHeight: 1.3, cursor: 'pointer',
        '&:hover': { bgcolor: 'var(--bt-overlay)' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
        '@media (pointer: coarse)': { minHeight: 44 },
      }}>
      <BookOpenText size={13} aria-hidden />
      <Box component="span" sx={{ overflowWrap: 'anywhere', textAlign: 'left' }}>{children || source.domain}</Box>
    </Box>
    </Tooltip>
    <Popover open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      slotProps={{ paper: { role: 'dialog', 'aria-label': 'Просмотр источника', sx: { p: 2, width: 380, maxWidth: 'calc(100vw - 32px)', maxHeight: '65dvh', bgcolor: 'var(--bt-elevated)', backgroundImage: 'none' } } }}>
      <Typography sx={{ fontSize: 12, color: 'text.secondary', overflowWrap: 'anywhere' }}>{source.domain}</Typography>
      <Typography sx={{ fontSize: 15, mt: .5, fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</Typography>
      <Typography sx={{ fontSize: 12, mt: .75, color: read ? 'primary.light' : 'text.secondary' }}>
        {read ? (source.origin === 'archive' ? 'Прочитана архивная копия' : 'Прочитан фрагмент страницы')
          : source.evidenceState === 'retrieved' ? 'Фрагмент из поисковой выдачи' : 'Чтение страницы не подтверждено'}
      </Typography>
      {source.readAt && Number.isFinite(Date.parse(source.readAt)) && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Получено {new Date(source.readAt).toLocaleString('ru-RU')}</Typography>}
      {(read ? source.answerExcerpt || source.snippet : source.snippet) && (
        <Box component="blockquote" sx={{ mx: 0, my: 1.5, pl: 1.25, borderLeft: '2px solid var(--bt-hairline)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13 }}>
          {(read ? source.answerExcerpt || source.snippet : source.snippet).slice(0, 900)}
        </Box>
      )}
      <Button size="small" component="a" href={href} target="_blank" rel="noreferrer" startIcon={<ArrowSquareOut size={15} />} sx={{ mt: 1, minHeight: 44 }}>Открыть оригинал</Button>
    </Popover>
  </>;
}
