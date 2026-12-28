import { MarketDialog } from './MarketDialog'
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Box, Button, DialogContent, InputAdornment, Stack, TextField, Typography } from '@mui/material'
import { Check, MagnifyingGlass, Plus } from '@phosphor-icons/react'
import { apiFetch } from '@/api/client'
import { GoogleSection } from './GoogleSection'
import { MCPSection } from './MCPSection'

type Service = {id:string; name:string; info:string; color:string; tag?:string; key?:string; account?:string; site?:string}
type Link = {id:number;type:string;name:string;hint:string}
const groups: [string,Service[]][]=[
  ['Почта и документы',[
    {id:'google',name:'Google Workspace',info:'Gmail, Диск и события Календаря',color:'#3974df'},
    {id:'yadisk',name:'Яндекс Диск',info:'Папки, список файлов и последние загрузки',color:'#176de3',tag:'Я',key:'OAuth-токен Диска'},
    {id:'yamail',name:'Яндекс Почта',info:'Чтение писем и вложений через IMAP',color:'#d32c24',tag:'Я',account:'Адрес почты',key:'Пароль приложения'},
    {id:'microsoft',name:'Microsoft 365',info:'Outlook, календарь, OneDrive и список листов Excel',color:'#1765c2',tag:'M',key:'Токен доступа Microsoft Graph'},
  ]],
  ['Разработка и дизайн',[
    {id:'github',name:'GitHub',info:'Репозитории, исходный код, задачи и изменения PR',color:'#25272b',key:'Personal access token'},
    {id:'gitlab',name:'GitLab',info:'Проекты GitLab.com, код, задачи и запросы на слияние',color:'#c44814',key:'Personal access token'},
    {id:'figma',name:'Figma',info:'Структура макета, слои и комментарии',color:'#7633ce',key:'Personal access token'},
    {id:'notion',name:'Notion',info:'Страницы и блоки по ID',color:'#25272b',key:'Ключ интеграции Notion'},
  ]],
  ['Команда и задачи',[
    {id:'bitrix',name:'Битрикс24',info:'Задачи и сделки на портале bitrix24.ru',color:'#027aa4',tag:'24',site:'Поддомен перед .bitrix24.ru',account:'ID пользователя вебхука',key:'Ключ входящего вебхука'},
    {id:'jira',name:'Jira',info:'Проекты и поиск задач через JQL',color:'#1664d6',site:'Поддомен перед .atlassian.net',account:'Электронная почта Atlassian',key:'API-токен Atlassian'},
    {id:'trello',name:'Trello',info:'Доски, списки и карточки',color:'#176abc',account:'API-ключ',key:'Токен Trello'},
    {id:'telegram',name:'Telegram Bot',info:'Сведения о чате и число участников без чтения переписки',color:'#1782bc',key:'Токен бота'},
  ]],
  ['Медиа и другие сервисы',[
    {id:'youtube',name:'YouTube',info:'Поиск видео, данные каналов, плейлисты и статистика',color:'#db1628',key:'Ключ YouTube Data API'},
    {id:'mcp',name:'Сервер MCP',info:'Свой сервер, в том числе для 1С и Облака Mail.ru при наличии адаптера',color:'#387e69',tag:'MCP'},
  ]],
]
function linked(s:Service,row:Link){
  if(s.id==='yamail')return row.type==='gmail'&&row.hint==='Приложения · yamail'
  return s.id===row.type || (row.type==='http'&&row.hint==='Приложения · '+s.id)
}
function Logo({s}:{s:Service}){
  return <Box aria-hidden sx={{display:'grid',placeItems:'center',flexShrink:0,width:38,height:38,borderRadius:'11px',bgcolor:s.color,color:'white',fontSize:s.tag==='MCP'?12:19,fontWeight:700}}>
    {s.tag||<img width={22} height={22} alt="" src={'/app-icons/'+s.id+'.svg'}/>}
  </Box>
}
export default function AppMarket({onClose}:{onClose:()=>void}){
  const origin=useRef<HTMLButtonElement|null>(null)
  const [selected,select]=useState<Service|null>(null)
  const [filter,setFilter]=useState('')
  const [mine,setMine]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const client=useQueryClient()
  const query=useQuery<Link[]>({queryKey:['connectors'],queryFn:()=>apiFetch('/connectors')})
  const links=(s:Service)=>(query.data||[]).filter(r=>linked(s,r))
  const visible=groups.map(([group,items])=>({group,items:items.filter(s=>(!mine||links(s).length)&&
    (group+' '+s.name+' '+s.info).toLowerCase().includes(filter.toLowerCase().trim()))})).filter(g=>g.items.length)
  async function change(path:string,body?:FormData){
    setBusy(true);setError('')
    try{
      await apiFetch(path,{method:body?'POST':'DELETE',body:body?JSON.stringify(Object.fromEntries(body)):undefined,timeoutMs:25000})
      await client.invalidateQueries({queryKey:['connectors']})
    }catch(e){setError(e instanceof Error?e.message:'Ошибка подключения')}
    finally{setBusy(false)}
  }
  return <MarketDialog title={selected?.name||'Приложения'} id="apps-title" busy={busy} onClose={onClose}
    backLabel="Все приложения" onBack={selected?()=>{select(null);setError('');requestAnimationFrame(()=>origin.current?.focus({preventScroll:true}))}:undefined}>
    <DialogContent sx={{px:{xs:2,sm:3},pt:1,display:selected?'none':'block'}}>
      {query.isError&&<Alert severity="error">Не удалось загрузить подключения. <Button onClick={()=>query.refetch()}>Повторить</Button></Alert>}
      <>
        <Stack direction={{xs:'column',sm:'row'}} gap={1} justifyContent="space-between">
          <Stack direction="row" gap={1}>{['Каталог','Подключённые'].map((label,i)=><Button key={label} aria-pressed={mine===!!i} onClick={()=>setMine(!!i)} sx={{borderRadius:8,bgcolor:mine===!!i?'action.selected':'transparent'}} color="inherit">{label}</Button>)}</Stack>
          <TextField size="small" placeholder="Поиск приложений" value={filter} onChange={e=>setFilter(e.target.value)}
            inputProps={{'aria-label':'Поиск приложений'}} InputProps={{startAdornment:<InputAdornment position="start"><MagnifyingGlass/></InputAdornment>,sx:{borderRadius:8}}}/>
        </Stack>
        {visible.map(({group,items})=><Box key={group} sx={{mt:3}}>
          <Typography component="h3" sx={{fontSize:16,fontWeight:650,mb:1}}>{group}</Typography>
          <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'repeat(2,minmax(0,1fr))'},columnGap:3,rowGap:0.5}}>
            {items.map(s=><Box component="button" type="button" key={s.id} onClick={e=>{origin.current=e.currentTarget;select(s)}}
              sx={{display:'flex',gap:1.5,alignItems:'center',textAlign:'left',color:'inherit',cursor:'pointer',p:1,border:0,bgcolor:'transparent',borderRadius:'12px',minHeight:76,
              transition:'background-color .18s','&:hover':{bgcolor:'action.hover'},'&:focus-visible':{outline:'2px solid',outlineColor:'primary.main'}}}>
              <Logo s={s}/><Box component="span" sx={{flex:1}}><Typography component="span" display="block" fontWeight={600}>{s.name}</Typography>
              <Typography component="span" display="block" sx={{fontSize:13,lineHeight:1.4,color:'text.secondary'}}>{s.info}</Typography></Box>
              {links(s).length?<Check aria-label="Подключено" size={19} color="#17af86"/>:<Plus size={18}/>}
            </Box>)}
          </Box>
        </Box>)}
        {!visible.length&&<Typography sx={{mt:5,textAlign:'center'}}>{filter?'Ничего не найдено':query.isLoading?'Загрузка…':'Нет подключённых приложений'}</Typography>}
      </>
    </DialogContent>
    {selected&&<DialogContent sx={{px:{xs:2,sm:3},pt:1}}>
      <Stack gap={2} sx={{maxWidth:550,mx:'auto',mt:2}}>
        <Stack direction="row" alignItems="center" gap={2}><Logo s={selected}/><Typography>{selected.info}</Typography></Stack>
        {error&&<Alert severity="error">{error}</Alert>}
        {selected.id==='google'?<GoogleSection/>:selected.id==='mcp'?<MCPSection/>:links(selected).length?
          links(selected).map(row=><Stack key={row.id} gap={2}><Alert severity="success">Подключено. В Оркестраторе укажите {selected.name} и задачу. Доступ только для чтения.</Alert>
          <Button disabled={busy} onClick={()=>change('/connectors/'+row.id)}>Отключить</Button></Stack>):
          <Stack gap={2} component="form" onSubmit={e=>{e.preventDefault();void change('/connectors/apps/'+selected.id,new FormData(e.currentTarget))}}>
            <Typography variant="body2" color="text.secondary">Для Оркестратора достаточно прав на чтение. Введите ключ здесь. Не отправляйте его в чат. По истечении срока действия ключ потребуется заменить.</Typography>
            {selected.site&&<TextField label={selected.site} name="site" required/>}
            {selected.account&&<TextField label={selected.account} name="account" required/>}
            <TextField type="password" autoComplete="new-password" label={selected.key} name="token" required/>
            <Button type="submit" variant="contained" disabled={busy||query.isLoading}>{busy?'Проверяю доступ…':'Проверить и подключить'}</Button>
          </Stack>}
      </Stack>
    </DialogContent>}
  </MarketDialog>
}
