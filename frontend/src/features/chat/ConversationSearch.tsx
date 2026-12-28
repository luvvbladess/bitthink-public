import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, IconButton, List, ListItemButton, TextField, Typography } from '@mui/material';
import { ArrowElbowDownLeft, ChatCircle, MagnifyingGlass, PushPin, X } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/api/client';

import { compareConversations, type ConversationItem } from './ChatSidebar';

type Hit = { id: string; title: string; snippet?: string; message_id?: number };
export type SearchContext = {
  chats: readonly ConversationItem[];
  pins: readonly string[];
  projects: readonly { name: string; chat_ids?: readonly string[] | null }[];
  active?: string | null;
};

function highlight(text: string, query: string) {
  const pos = text.toLowerCase().indexOf(query.toLowerCase());
  if (!query || pos < 0) return text;
  return <>{text.slice(0,pos)}<Box component="mark" sx={{ bgcolor: 'var(--bt-glow)', color: 'primary.main', fontWeight: 700 }}>{text.slice(pos,pos+query.length)}</Box>{text.slice(pos+query.length)}</>;
}

export function ConversationSearch({ context, initial, open }: {
  context: SearchContext; initial: string; open: (id: string, message?: number) => void;
}) {
  const [text, setText] = useState(initial);
  const [query, setQuery] = useState(initial.trim());
  const [offset, setOffset] = useState(0);
  const [selected, select] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const buttons = useRef<Array<HTMLDivElement | null>>([]);
  const term = text.trim();
  useEffect(() => {
    if (term === query) return;
    const timer = window.setTimeout(() => { setOffset(0); setQuery(term); }, term ? 240 : 0);
    return () => clearTimeout(timer);
  }, [term, query]);
  useEffect(() => { if (list.current) list.current.scrollTop = 0; select(-1); }, [term, offset]);
  const search = useQuery<Hit[]>({
    queryKey: ['conversation-search',query,offset],
    queryFn: () => apiFetch('/conversations/search?q='+encodeURIComponent(query)+'&offset='+offset),
    enabled: !!query && query === term,
  });
  const pending = term !== query || (!!term && search.isPending);
  const pinned = new Set(context.pins);
  const byId = new Map(context.chats.map(c => [c.id,c]));
  const favorites = context.pins.flatMap(id => byId.get(id) || []);
  const recent = [...byId.values()].filter(c => !pinned.has(c.id)).sort(compareConversations).slice(0,12);
  const rows: Hit[] = pending ? [] : term ? search.data || [] : [...favorites, ...recent];
  const projects = new Map(context.projects.flatMap(p => (p.chat_ids || []).map(id => [id,p.name] as const)));
  const changePage = (next: number) => { setOffset(next); input.current?.focus(); };
  return <Box sx={{ display:'flex', flexDirection:'column', minHeight:0, flex:1 }}>
    <Box sx={{ px:2, pt:2, pb:1.5, borderBottom:'1px solid var(--bt-hairline)' }}>
      <TextField autoFocus inputRef={input} fullWidth value={text}
        placeholder="Беседы, сообщения, файлы" onChange={e => setText(e.target.value)}
        inputProps={{ maxLength:200, 'aria-label':'В переписке и названиях файлов', autoComplete:'off',
          'aria-controls':'conversation-results', 'aria-activedescendant':rows[selected] ? 'conversation-hit-'+selected : undefined }}
        InputProps={{
          startAdornment:<Box sx={{ display:'flex', mr:1, color:'text.secondary' }}><MagnifyingGlass size={19}/></Box>,
          endAdornment:text ? <IconButton aria-label="Очистить запрос" size="small" onClick={() => {setText('');input.current?.focus();}}><X size={17}/></IconButton> : undefined,
        }}
        sx={{ '& .MuiOutlinedInput-root':{ borderRadius:'14px', bgcolor:'var(--bt-overlay-faint)' }, '& input':{ py:1.5,fontSize:16 } }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !rows.length) return;
          if (e.key==='Enter') {
            const row = rows[selected] || (!term && rows.find(hit => hit.id !== context.active)) || rows[0];
            e.preventDefault(); open(row.id,row.message_id);
          } else if (e.key==='ArrowDown' || e.key==='ArrowUp') {
            e.preventDefault();
            const next = e.key==='ArrowDown' ? (selected+1)%rows.length : selected<=0 ? rows.length-1 : selected-1;
            select(next); buttons.current[next]?.scrollIntoView({block:'nearest'});
          }
        }}/>
    </Box>
    <Box ref={list} sx={{ overflowY:'auto', overscrollBehavior:'contain', minHeight:0, flex:1, px:1.25, pb:2 }}>
      {pending ? <Typography role="status" sx={{p:2}}>Ищу…</Typography> :
        term && search.error ? <Alert severity="error">Не удалось загрузить беседы. <Button onClick={() => void search.refetch()}>Повторить</Button></Alert> :
        !rows.length && <Typography role="status" sx={{p:2,color:'text.secondary'}}>{term ? 'Ничего не найдено. Попробуйте другую фразу.' : 'Здесь появятся ваши недавние беседы.'}</Typography>}
      <List id="conversation-results" disablePadding>
        {rows.map((row,i) => {
          const pin = pinned.has(row.id);
          const title = row.title || 'Без названия';
          const group = term ? (i===0 ? 'Результаты поиска' : '') : i===0 && pin ? 'Закреплённые' : i===favorites.length ? 'Недавние' : '';
          const label = [projects.get(row.id), context.active===row.id && 'Текущая беседа'].filter(Boolean).join(' · ');
          return <Box component="li" key={row.id+'-'+(row.message_id??i)}>
            {group && <Typography component="h3" sx={{px:1.25,pt:2,pb:.75,fontSize:13,fontWeight:600,color:'text.secondary'}}>{group}</Typography>}
            <ListItemButton ref={el => {buttons.current[i]=el;}} id={'conversation-hit-'+i}
              selected={selected===i} onClick={() => open(row.id,row.message_id)}
              sx={{ gap:1.25, px:1.25, py:1.25, minHeight:48, borderRadius:'12px', '&.Mui-selected':{bgcolor:'var(--bt-glow)'},
                '@media (prefers-reduced-motion: no-preference)':{transition:'background-color 140ms ease'} }}>
              <Box sx={{display:'flex', color:pin || selected===i ? 'primary.main':'text.secondary'}}>{pin ? <PushPin size={18}/> : <ChatCircle size={18}/>}</Box>
              <Box sx={{minWidth:0,flex:1,overflowWrap:'anywhere'}}>
                <Typography sx={{fontSize:15,fontWeight:550,lineHeight:1.4}}>{highlight(title,term)}</Typography>
                {row.snippet && <Typography sx={{fontSize:14,color:'text.secondary',mt:.5,display:'-webkit-box',WebkitLineClamp:3,WebkitBoxOrient:'vertical',overflow:'hidden'}}>{highlight(row.snippet,term)}</Typography>}
                {label && <Typography noWrap sx={{mt:.25,fontSize:12,color:'text.secondary'}}>{label}</Typography>}
              </Box>
              {selected===i && <ArrowElbowDownLeft size={16}/>}
            </ListItemButton>
          </Box>;
        })}
      </List>
      {!pending && term && <Box sx={{display:'flex',gap:1,mt:1}}>
        {offset>0 && <Button onClick={() => changePage(offset-30)}>Назад</Button>}
        {rows.length===30 && <Button onClick={() => changePage(offset+30)}>Далее</Button>}
      </Box>}
    </Box>
    <Box sx={{display:{xs:'none',sm:'flex'},gap:2.5,py:1.5,px:2.5,borderTop:'1px solid var(--bt-hairline)',fontSize:12,color:'text.secondary'}}>
      <span>↑ ↓ Выбрать</span><span>Enter Открыть</span><span>Esc Закрыть</span>
    </Box>
  </Box>;
}
