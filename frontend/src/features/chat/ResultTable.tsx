import { Children, isValidElement, useMemo, useState, type ReactNode } from 'react';
import { Alert, Box, Button, IconButton, InputAdornment, TextField, Tooltip, useMediaQuery } from '@mui/material';
import { chartSeries } from './chartSeries';
import { ChartBarHorizontal, Table, ArrowDown, ArrowUp, ArrowsDownUp, Copy, DownloadSimple, MagnifyingGlass, PencilSimple, Sparkle, X } from '@phosphor-icons/react';
import { downloadBlob } from '@/api/client';
import { nextTableSort, tableDelimited, tableOrder, type TableSort } from './tableOperations';

export interface ResultTableRow { id: string; cells: ReactNode[]; text: string[] }
type ColumnAlignment = 'left' | 'center' | 'right';
export function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (isValidElement<{ children?: ReactNode; href?: string; alt?: string }>(node)) {
    const text = nodeText(node.props.children);
    return node.props.href ? `${text} (${node.props.href})` : text || node.props.alt || '';
  }
  return '';
}

export function ResultTable({ headers, rows, title = 'Таблица', onEditRow, onAiEditRow, editable = false, alignments }: {
  headers: ReactNode[]; rows: ResultTableRow[]; title?: string;
  alignments?: (ColumnAlignment | undefined)[];
  onEditRow?: (id: string) => void; editable?: boolean;
  onAiEditRow?: (id: string) => void;
}) {
  const compact = useMediaQuery('(max-width: 599px)');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<TableSort>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const text = useMemo(() => rows.map(row => row.text), [rows]);
  const columnWidths = useMemo(() => {
    return headers.map((_, col) => {
      let maxDataLen = 0;
      for (const row of text) {
        const val = (row[col] || '').trim();
        if (!val || val === '—' || val === '–' || val === '-') continue;
        if (val.length > maxDataLen) maxDataLen = val.length;
      }
      if (maxDataLen <= 8) return { minWidth: 60, maxWidth: 96 };
      if (maxDataLen <= 14) return { minWidth: 74, maxWidth: 128 };
      if (maxDataLen <= 24) return { minWidth: 92, maxWidth: 176 };
      return col === 0 ? { minWidth: 116, maxWidth: 220 } : { minWidth: 110, maxWidth: 280 };
    });
  }, [headers, text]);
  const order = useMemo(() => tableOrder(text, editable ? '' : query, editable ? null : sort), [text, query, sort, editable]);
  const [metric, setMetric] = useState<number | null>(null);
  const series = useMemo(() => editable || onEditRow ? [] : chartSeries(text, headers.map(nodeText)), [editable, onEditRow, text, headers]);
  const active = series.find(s => s.index === metric);
  const peak = active ? Math.max(...active.values) : 1;
  const values = () => [headers.map(nodeText), ...order.map(index => rows[index].text)];
  const copy = async () => {
    setError(''); setFeedback('');
    try { await navigator.clipboard.writeText(tableDelimited(values(), '\t')); setFeedback('Таблица скопирована'); }
    catch { setError('Не удалось скопировать. Скачайте CSV или разрешите доступ к буферу обмена.'); }
  };
  const showTableSearch = rows.length >= 6 || Boolean(query);
  return <Box sx={{ my: 1.5, minWidth: 0, maxWidth: '100%' }}>
    {!editable && <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: showTableSearch ? 1 : 0.5 }}>
      {showTableSearch && (
        <>
          <TextField size="small" value={query} onChange={e => { setQuery(e.target.value); setFeedback(''); }} placeholder={compact ? 'Поиск' : 'Найти в таблице'} inputProps={{ 'aria-label': 'Найти в таблице' }}
            sx={{ flex: compact ? '1 1 110px' : '1 1 180px', minWidth: 0, maxWidth: { sm: 300 } }}
            InputProps={{ startAdornment: <InputAdornment position="start"><MagnifyingGlass size={16} /></InputAdornment>, endAdornment: query ? <InputAdornment position="end"><IconButton size="small" aria-label="Очистить поиск в таблице" onClick={() => setQuery('')}><X size={16} /></IconButton></InputAdornment> : undefined }} />
          <Box component="span" sx={{ display: compact && !query ? 'none' : 'inline', fontSize: 12, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{order.length} / {rows.length}</Box>
        </>
      )}
      <Box sx={{ display: 'flex', ml: 'auto', gap: .5 }}>
        {!!series.length && <Tooltip title={active ? 'Показать таблицу' : 'Показать диаграмму'}>
          <IconButton aria-label={active ? 'Показать таблицу' : 'Показать диаграмму'} size="small"
            color={active ? 'primary' : 'default'} onClick={() => setMetric(active ? null : series[0].index)}>
            {active ? <Table size={18} /> : <ChartBarHorizontal size={18} />}
          </IconButton>
        </Tooltip>}
        <Tooltip title="Скопировать видимые строки для Excel"><IconButton aria-label="Скопировать таблицу" onClick={copy} size="small"><Copy size={17} /></IconButton></Tooltip>
        <Tooltip title="Скачать видимые строки CSV"><IconButton aria-label="Скачать таблицу CSV" size="small" onClick={() => { downloadBlob(new Blob(['\ufeff', tableDelimited(values(), ';')], { type: 'text/csv;charset=utf-8' }), `${title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100) || 'Таблица'}.csv`); }}><DownloadSimple size={17} /></IconButton></Tooltip>
      </Box>
    </Box>}
    {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 1 }}>{error}</Alert>}
    {feedback && <Box role="status" sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{feedback}</Box>}
    <Box role="region" aria-label={title} tabIndex={0} sx={{ overflowX: 'auto', maxWidth: '100%', bgcolor: 'var(--bt-panel)', border: '1px solid var(--bt-hairline)', borderRadius: '14px', boxShadow: '0 1px 2px rgba(0, 0, 0, 0.03)', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
      {active ? <Box sx={{ p: 2 }} role="group" aria-label="Диаграмма">
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: .75, mb: 2 }}>
          {series.map(item => <Button key={item.index} aria-pressed={active.index === item.index}
            size="small" variant={active.index === item.index ? 'contained' : 'text'}
            onClick={() => setMetric(item.index)} sx={{ borderRadius: '16px', px: 1.5, textTransform: 'none', overflowWrap: 'anywhere' }}>
            {item.header}
          </Button>)}
        </Box>
        {order.map(i => <Box key={rows[i].id} sx={{ mt: 1.5 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, fontSize: 14, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
            <span>{rows[i].cells[0]}</span><strong>{rows[i].text[active.index]}</strong>
          </Box>
          <Box aria-hidden sx={{ mt: .75, height: 8, bgcolor: 'var(--bt-overlay-faint)', borderRadius: 2 }}>
            <Box sx={{ width: (active.values[i] / peak * 100) + '%', height: '100%', bgcolor: 'primary.main', borderRadius: 2,
              '@media (prefers-reduced-motion: no-preference)': { transition: 'width .28s ease-out' } }} />
          </Box>
        </Box>)}
      </Box> : <Box component="table" sx={{ width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: { xs: '0.8125rem', sm: '0.875rem' }, fontVariantNumeric: 'tabular-nums', '& th, & td': { px: { xs: 1.1, sm: 1.4 }, py: { xs: 1, sm: 1.2 }, textAlign: 'left', verticalAlign: 'top', borderBottom: '1px solid var(--bt-hairline)', overflowWrap: 'break-word' }, '& th': { bgcolor: 'var(--bt-overlay-faint)', color: 'text.secondary', fontWeight: 600, fontSize: { xs: '0.73rem', sm: '0.76rem' }, letterSpacing: '0.015em', lineHeight: 1.3, py: 1.05, verticalAlign: 'bottom', whiteSpace: 'normal', hyphens: 'auto' }, '& tr:last-child td': { borderBottom: 0 }, '& tbody tr:hover': { bgcolor: 'var(--bt-overlay-faint)' } }}>
        <thead><tr>{headers.map((header, column) => {
          const align = alignments?.[column] || 'left';
          const bounds = columnWidths[column] || { minWidth: 74, maxWidth: 180 };
          const justify = align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start';
          return <th key={column} scope="col" style={{ textAlign: align, minWidth: bounds.minWidth, maxWidth: bounds.maxWidth }} aria-sort={sort?.column === column && !editable ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
            {editable ? header : <Box component="button" type="button" onClick={() => setSort(nextTableSort(sort, column))} aria-label={`Сортировать: ${nodeText(header)}`} sx={{ display: 'inline-flex', width: '100%', justifyContent: justify, gap: 0.4, alignItems: 'flex-end', minHeight: 32, p: 0, border: 0, bgcolor: 'transparent', color: 'inherit', font: 'inherit', fontWeight: 'inherit', lineHeight: 1.25, textAlign: align, whiteSpace: 'normal', cursor: 'pointer', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 3 } }}><Box component="span" sx={{ minWidth: 0, overflowWrap: 'break-word' }}>{header}</Box><Box component="span" sx={{ display: 'flex', flexShrink: 0, pb: '1px', color: sort?.column === column ? 'primary.light' : 'text.secondary' }}>{sort?.column === column ? sort.direction === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} /> : <ArrowsDownUp size={13} />}</Box></Box>}
          </th>;
        })}{onEditRow && !editable && <th scope="col"><Box component="span" sx={{ fontSize: 12, color: 'text.secondary' }}>Правка</Box></th>}</tr></thead>
        <tbody>{order.map(index => <tr key={rows[index].id}>{rows[index].cells.map((cell, column) => {
          const bounds = columnWidths[column] || { minWidth: 74, maxWidth: 240 };
          return <td key={column} style={{ textAlign: alignments?.[column], minWidth: bounds.minWidth, maxWidth: bounds.maxWidth }}>{cell}</td>;
        })}{onEditRow && !editable && <td><Tooltip title="Изменить только эту строку"><IconButton aria-label={`Изменить строку ${index + 1}`} size="small" onClick={() => onEditRow(rows[index].id)}><PencilSimple size={16} /></IconButton></Tooltip>{onAiEditRow && <Tooltip title="Предложить правку с ИИ"><Button aria-label={`Правка ИИ, строка ${index + 1}`} size="small" startIcon={<Sparkle size={16} />} sx={{ whiteSpace: 'nowrap' }} onClick={() => onAiEditRow(rows[index].id)}>Изменить с ИИ</Button></Tooltip>}</td>}</tr>)}</tbody>
      </Box>}
      {!order.length && <Box sx={{ p: 2, fontSize: 14, color: 'text.secondary' }}> {query ? 'Ничего не найдено. Попробуйте другой запрос.' : 'В таблице пока нет строк.'}{query && <Button size="small" onClick={() => setQuery('')}>Сбросить поиск</Button>}</Box>}
    </Box>
  </Box>;
}

/** Preserve ReactMarkdown's links and emphasis; only the surrounding table gets controls. */
export function MarkdownResultTable({ children }: { children?: ReactNode }) {
  const sections = Children.toArray(children).filter(isValidElement<{ children?: ReactNode }>);
  const rowCells = (row: ReactNode) => isValidElement<{ children?: ReactNode }>(row)
    ? Children.toArray(row.props.children).filter(isValidElement<{ children?: ReactNode; style?: { textAlign?: string } }>) : [];
  const head = sections.find(section => section.type === 'thead');
  const body = sections.find(section => section.type === 'tbody');
  if (!head || !body) return <Box sx={{ overflowX: 'auto' }}><table>{children}</table></Box>;
  const headerCells = rowCells(Children.toArray(head.props.children)[0]);
  const alignments = headerCells.map(cell => {
    const align = cell.props.style?.textAlign;
    return align === 'left' || align === 'center' || align === 'right' ? align : undefined;
  });
  const rows = Children.toArray(body.props.children).filter(isValidElement).map((row, index) => {
    const cells = rowCells(row).map(cell => cell.props.children);
    return { id: String(row.key ?? index), cells, text: cells.map(nodeText) };
  });
  return <ResultTable headers={headerCells.map(cell => cell.props.children)} rows={rows} alignments={alignments} />;
}
