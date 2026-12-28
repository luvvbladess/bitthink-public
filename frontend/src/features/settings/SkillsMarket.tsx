import { useRef, useState } from 'react';
import { Alert, Box, Button, DialogContent, IconButton, InputAdornment, Menu, MenuItem, Skeleton, TextField, Typography } from '@mui/material';
import { ArrowSquareOut, CaretDown, Check, GitFork, MusicNote, ImageSquare, Layout, Cursor, PenNib, FileCode, Wrench, CirclesThree, Ruler, HardDrives, FunnelSimple, CaretRight, Bug, FilmStrip, Envelope, Chats, NotePencil, Lightbulb, TerminalWindow, Binoculars, Megaphone, Tag, GitBranch, BookOpen, Database, RocketLaunch, Palette, Stack, Star, CurrencyDollar, ChartLine, Code, Compass, Cube, FileText, Flask, Globe, ListChecks, MagnifyingGlass, PaintBrush, PencilLine, Plus, PresentationChart, PuzzlePiece, Table, X } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MarketDialog } from './MarketDialog';
import { apiFetch } from '@/api/client';
import { GlowSwitch } from '@/components/GlowSwitch';
import { SkillsSection, type SkillsPayload } from './SkillsSection';
import extras from './curated.json';
import './skillsMarket.css';

type Entry = {
  name: string; title: string; description: string; body?: string; source?: string;
  triggers?: string | string[]; scope?: string; enabled?: boolean; origin?: string;
};
type GitHubRepoEntry = {
  full_name: string;
  owner: string;
  repo: string;
  name: string;
  description: string;
  stars: number;
  forks: number;
  language: string;
  topics: string[];
  license: string;
  default_branch: string;
  html_url: string;
  updated_at: string;
  owner_avatar: string;
};
type GitHubCatalogPayload = {
  items: GitHubRepoEntry[];
  repo_stars: Record<string, number>;
  fetched_at: number;
  stale: boolean;
};
type GitHubSkillFile = {
  path: string;
  slug: string;
  title: string;
  raw_url: string;
  html_url: string;
};
type GitHubRepoItemsPayload = {
  repo: string;
  default_branch: string;
  items: GitHubSkillFile[];
};

const titles: Record<string, string> = {
  api:'Работа с API', brief:'Краткая выжимка', browser:'Чтение сайтов', canvas:'Холст', code:'Программирование',
  compare:'Сравнение вариантов', debug:'Отладка', deck:'Презентации', documents:'Документы Word', email:'Почта',
  eng_bom:'Спецификация деталей', eng_cad:'Модели CAD', eng_calc_check:'Проверка расчётов', eng_diff:'Сравнение версий',
  eng_drawing:'Чтение чертежей', eng_normcontrol:'Нормоконтроль', eng_report:'Технический отчёт', eng_reverse:'Обратное проектирование',
  eng_schematic:'Чтение схем', eng_standard:'Поиск стандартов', eng_tolerance:'Допуски и посадки', eng_trace:'Проверка требований',
  eng_tz:'Техническое задание', extract:'Извлечение данных', humanize:'Живой стиль', images:'Изображения', impeccable:'Дизайн интерфейсов',
  infographic:'Инфографика', legal:'Правовой анализ', marketplaces:'Маркетплейсы', minutes:'Протокол встречи',
  ops:'Администрирование', pdf:'Чтение PDF', prices:'Сравнение цен', privacy:'Конфиденциальность', research:'Исследования',
  rewrite:'Переработка текста', science:'Научный анализ', spreadsheet:'Электронные таблицы', sql:'Запросы SQL',
  ssh:'Подключение по SSH', studio_render:'Визуальная проверка', visual_system:'Визуальная система', workspace:'Работа с файлами',
};
const groups = [
  ['Дизайн', /slide|frontend_design|wf_design|emil_design|deck|canvas|image|impeccable|visual|infographic|render|video|media|ui_ux|website|music/, PaintBrush, '#b39bff'],
  ['Инженерия', /^eng_|gost|drawing|normcontrol/, Cube, '#ffb060'],
  ['Разработка', /accessibility|architecture|browser_qa|deployment|docker|testing|api_design|llm_pipeline|debug|code|test_driven|writing_plans|verification|^api$|^ssh$|^ops$|automation/, Code, '#64d4bc'],
  ['Исследования', /documentation_lookup|retrieval|competitive|research|compare|science|price|browser|search|seo|marketplaces/, Compass, '#46bce8'],
  ['Данные', /sql|spreadsheet|analytics|data|warehouse|finance|accounting|extract/, ChartLine, '#80abff'],
  ['Тексты', /brand_voice|article|copy|rewrite|humanize|email|document|pdf|office|brief|minutes|title|content/, PencilLine, '#f193b3'],
  ['Бизнес', /investor|marketing|sales|churn|support|product|customer|brand|competitive|seo/, Megaphone, '#f5ae70'],
  ['Работа', /.*/, ListChecks, '#64bed5'],
] as const;
const icons = {
  bt_api_design: FileCode, bt_browser_qa: Cursor, bt_accessibility: Layout, bt_cost_aware_llm_pipeline: CurrencyDollar,
  bt_copywriting: PenNib, bt_copy_editing: NotePencil, bt_seo_audit: Globe, bt_investor_outreach: Envelope,
  profile_music_prompt: MusicNote, images: ImageSquare, canvas: Layout, emil_design_eng: Cursor, infographic: ChartLine,
  visual_system: Palette, wf_media: FilmStrip, wf_websites: Globe, eng_tolerance: Ruler, eng_drawing: PenNib,
  eng_bom: Table, eng_schematic: CirclesThree, eng_report: FileText, eng_reverse: Wrench, ssh: TerminalWindow, ops: HardDrives,
  bt_video_editing: FilmStrip, bt_customer_research: Chats, bt_article_writing: NotePencil,
  bt_market_research: Binoculars, bt_investor_materials: CurrencyDollar, bt_cold_email: Envelope,
  bt_content_engine: Megaphone, bt_brand_voice: Tag, bt_brainstorming: Lightbulb,
  bt_database_migrations: Database, bt_deployment_patterns: RocketLaunch, bt_documentation_lookup: BookOpen,
  bt_writing_plans: Stack, bt_frontend_design_direction: Palette, bt_requesting_code_review: GitBranch,
  bt_python_testing: TerminalWindow, email: Envelope, sql: Database, research: Binoculars, brief: BookOpen, deck: PresentationChart, bt_frontend_slides: PresentationChart, bt_systematic_debugging: Bug,
  browser: Globe, science: Flask, spreadsheet: Table, pdf: FileText, wf_skill_authoring: PuzzlePiece };
function group(name: string) { return groups.find(([, match]) => match.test(name))!; }
function SkillIcon({ name }: { name: string }) {
  const [, , fallback, color] = group(name);
  const Icon = icons[name as keyof typeof icons] || fallback;
  return <span className="sm-icon" style={{ background: color + '29' }}><Icon size={23} weight="duotone" style={{ color }} /></span>;
}
function formatStars(n: number): string {
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}
function githubRepoFromUrl(url?: string): string | null {
  if (!url) return null;
  const match = url.match(/github\.com\/([^/]+\/[^/#?]+)/i);
  return match ? match[1].toLowerCase() : null;
}
const subtitles: Record<string,string> = {
  bt_frontend_slides:'Слайды с управлением с клавиатуры', bt_customer_research:'Разбор интервью и отзывов',
  bt_systematic_debugging:'Поиск первопричины сбоя', bt_article_writing:'Статьи в вашем стиле',
  bt_market_research:'Спрос, конкуренты и объём рынка', bt_investor_materials:'Проверка питча и финансовой модели',
  profile_music_prompt:'Описание жанра, звучания и вокала', deck:'История, иллюстрации и вёрстка',
  bt_frontend_design_direction:'Композиция, шрифты и анимация', bt_video_editing:'Монтажный план и проверка ролика',
  emil_design_eng:'Детали и анимация компонентов', impeccable:'Улучшение интерфейсов', infographic:'Графика и визуализация данных',
};
const blurbs: Record<string,string> = {
  deck:'Планирует историю, подбирает иллюстрации и собирает слайды', api:'Работает с HTTP-запросами и ответами JSON',
  browser:'Открывает веб-страницы и изучает содержимое', canvas:'Создаёт интерактивный макет на холсте',
  studio_render:'Проверяет макет после отрисовки', workspace:'Обрабатывает файлы в изолированной среде',
  visual_system:'Подбирает композицию, шрифты и палитру для проекта', spreadsheet:'Сводные таблицы, формулы, фильтры и объединение данных',
  ssh:'Работает с подключённым сервером', sql:'Пишет и проверяет запросы к базам данных',
  privacy:'Помогает защитить личные данные в переписке', science:'Проверяет гипотезы и воспроизводит расчёты',
  images:'Создаёт и редактирует изображения', documents:'Извлекает факты и оформляет документы',
};
const tabs = ['Каталог', 'Топ GitHub', 'Включены', 'Мои навыки'];
const key = ['skills'];
export default function SkillsMarket({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const lastSkill = useRef<HTMLButtonElement | null>(null);
  const lastRepo = useRef<HTMLButtonElement | null>(null);
  const [tab, setTab] = useState(0);
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<HTMLElement | null>(null);
  const [detail, setDetail] = useState<Entry>();
  const [ghDetail, setGhDetail] = useState<GitHubRepoEntry>();
  const load = (): Promise<SkillsPayload> => apiFetch('/skills');
  const account = useQuery({ queryKey: key, queryFn: load });
  const templates = useQuery<{items: Entry[]}>({ queryKey: ['skill-templates'], queryFn: () => apiFetch('/skills/templates') });
  const github = useQuery<GitHubCatalogPayload>({
    queryKey: ['github-skills'],
    queryFn: () => apiFetch('/skills/github'),
    staleTime: 10 * 60_000,
    retry: 1,
  });
  const repoSkills = useQuery<GitHubRepoItemsPayload>({
    queryKey: ['github-repo-skills', ghDetail?.full_name, ghDetail?.default_branch],
    queryFn: () =>
      apiFetch(
        `/skills/github/${encodeURIComponent(ghDetail!.owner)}/${encodeURIComponent(ghDetail!.repo)}/items?branch=${encodeURIComponent(ghDetail!.default_branch)}`,
      ),
    enabled: Boolean(ghDetail),
    staleTime: 10 * 60_000,
    retry: 1,
  });
  const change = useMutation({
    mutationFn: async (item: Entry) => {
      if (item.origin) return apiFetch('/skills/' + encodeURIComponent(item.name), { method: 'PATCH', body: JSON.stringify({ enabled: !item.enabled }) });
      const fresh = await load();
      if (fresh.items.some(s => s.name === item.name)) throw new Error('Навык с таким именем уже есть. Проверьте раздел «Мои навыки».');
      if (!item.source) return apiFetch('/skills/templates/' + encodeURIComponent(item.name), { method: 'POST' });
      const { name, title, description, body, triggers } = item;
      return apiFetch('/skills', { method: 'POST', body: JSON.stringify({ name, title, description, body, triggers }) });
    },
    onSettled: async () => { await client.invalidateQueries({ queryKey: key }); },
  });
  const installGithub = useMutation({
    mutationFn: ({ repo, file }: { repo: GitHubRepoEntry; file: GitHubSkillFile }) =>
      apiFetch('/skills/github/install', {
        method: 'POST',
        body: JSON.stringify({
          owner: repo.owner,
          repo: repo.repo,
          path: file.path,
          branch: repo.default_branch,
          description: repo.description,
        }),
      }),
    onSettled: async () => { await client.invalidateQueries({ queryKey: key }); },
  });

  const personal = account.data?.custom_count || 0;
  const full = personal >= (account.data?.custom_limit ?? 20);
  const items = account.data?.items || [];
  const installedNames = new Set(items.map(s => s.name));
  const catalog = new Map<string, Entry>([...extras, ...(templates.data?.items || [])].map(item => [item.name, item]));
  for (const item of items) catalog.set(item.name, { ...catalog.get(item.name), ...item });
  const all = [...catalog.values()];
  const section = (s: Entry) => group(s.name)[0];
  const normalizedQuery = query.trim().toLowerCase();
  const visible = all.filter(s => (tab === 0 || (tab === 2 && s.enabled)) && (!category || section(s) === category) &&
    [s.name, titles[s.name], subtitles[s.name], blurbs[s.name], s.title, s.description, s.triggers].join(' ').toLowerCase().includes(normalizedQuery));
  const ghItems = (github.data?.items || []).filter(repo =>
    !normalizedQuery || `${repo.full_name} ${repo.description} ${repo.topics.join(' ')}`.toLowerCase().includes(normalizedQuery));
  const repoStars = github.data?.repo_stars || {};
  const starsForEntry = (entry: Entry): number | undefined => {
    const slug = githubRepoFromUrl(entry.source);
    return slug ? repoStars[slug] : undefined;
  };
  const selected = all.find(s => s.name === detail?.name);
  const label = (item: Entry) => titles[item.name] || item.title;
  const action = (item: Entry) => item.origin
    ? <button className="sm-switch" type="button" role="switch" aria-label={label(item)} aria-checked={item.enabled} disabled={change.isPending} onClick={() => change.mutate(item)}><GlowSwitch checked={!!item.enabled} /></button>
    : <IconButton title={full ? 'Лимит личных навыков исчерпан' : 'Добавить'} aria-label={'Добавить ' + item.title} disabled={change.isPending || full} onClick={() => change.mutate(item)}><Plus size={19} /></IconButton>;
  const notice = change.isError && <Alert severity="error" onClose={() => change.reset()}>{change.error.message}</Alert>;
  const ghNotice = installGithub.isError && <Alert severity="error" onClose={() => installGithub.reset()} sx={{ mb: 1.5 }}>{installGithub.error.message}</Alert>;
  const back = () => {
    setDetail(undefined);
    requestAnimationFrame(() => lastSkill.current?.focus({ preventScroll: true }));
  };
  const backFromGh = () => {
    setGhDetail(undefined);
    installGithub.reset();
    requestAnimationFrame(() => lastRepo.current?.focus({ preventScroll: true }));
  };
  const picks = new Set(extras.slice(0,6).map(item => item.name));
  const grouped = !normalizedQuery && !category && tab === 0;
  const sections = grouped ? ['Выбор редакции', ...groups.map(([name]) => name)] : [category || (tab === 2 ? 'Включены' : 'Результаты поиска')];
  const list = (title: string) => grouped ? visible.filter(s => (picks.has(s.name) ? 'Выбор редакции' : section(s)) === title) : visible;
  const inDetail = Boolean(selected || ghDetail);
  return <MarketDialog title={ghDetail ? ghDetail.full_name : selected ? label(selected) : 'Навыки'} id="market-title" onClose={onClose}
    closeLabel="Закрыть навыки" backLabel="Назад к навыкам" onBack={ghDetail ? backFromGh : selected ? back : undefined}
    actions={!inDetail && <>
        {tab !== 3 && <button className="sm-add" disabled={full || !account.data} aria-haspopup="menu" aria-expanded={!!adding} onClick={e => setAdding(e.currentTarget)}>Добавить <CaretDown size={14}/></button>}
        <Menu anchorEl={adding} open={!!adding} onClose={() => setAdding(null)}>
          <MenuItem onClick={() => {setAdding(null);setTab(3);if (createRef.current?.getAttribute('aria-expanded') !== 'true') createRef.current?.click();}}>Создать навык</MenuItem>
          <MenuItem onClick={() => {setAdding(null);setTab(3);uploadRef.current?.click();}}>Импортировать SKILL.md или ZIP</MenuItem>
        </Menu>
    </>}>
    <div className="sm-header" hidden={inDetail}>
      <div className="sm-tabs">{tabs.map((text, i) => <button key={text} aria-pressed={tab === i} onClick={() => setTab(i)}>{text}{i === 3 && personal ? ' · ' + personal : ''}</button>)}
      </div>
      {tab !== 3 && <div className="sm-tools">
        <TextField className="sm-search" placeholder="Найти навык" size="small" value={query} onChange={e => setQuery(e.target.value)}
          inputProps={{ 'aria-label':'Найти навык' }} InputProps={{ startAdornment:<InputAdornment position="start"><MagnifyingGlass size={17}/></InputAdornment>,
            endAdornment: query && <IconButton size="small" aria-label="Сбросить поиск" onClick={() => setQuery('')}><X size={15}/></IconButton> }} />
        {tab !== 1 && <>
          <IconButton aria-label="Фильтр по теме" aria-expanded={!!filter} onClick={e => setFilter(e.currentTarget)} color={category ? 'primary' : 'default'}><FunnelSimple size={18}/></IconButton>
          <Menu open={!!filter} anchorEl={filter} onClose={() => setFilter(null)}>
            {['', ...groups.map(([name]) => name)].map(name => <MenuItem key={name} selected={category === name} onClick={() => {setCategory(name);setFilter(null);}}>{name || 'Все темы'}</MenuItem>)}
          </Menu>
        </>}
      </div>}
    </div>
    {!inDetail && notice}
    <div className="sm-scroll" key={tab + ':' + category} hidden={tab === 3 || tab === 1 || inDetail}>
      {account.isLoading ? <p role="status">Загружаю навыки…</p> : account.isError ? <Alert severity="error" action={<Button onClick={() => account.refetch()}>Повторить</Button>}>Не удалось загрузить каталог</Alert> : <>
        {templates.isError && <Alert severity="warning" action={<Button onClick={() => templates.refetch()}>Повторить</Button>}>Часть навыков не загрузилась</Alert>}
        {full && <p>Личные навыки заполнены. Чтобы добавить новый, удалите один из своих.</p>}
        {!visible.length && <Box sx={{ textAlign:'center', py:4 }}>Ничего не найдено<br/><Button onClick={() => {setTab(0);setCategory('');setQuery('');}}>Показать все</Button></Box>}
        {sections.map(title => {
          const rows = grouped ? list(title).slice(0,6) : list(title);
          if (!rows.length) return null;
          return <section key={title}>
            <h3>{grouped && title !== 'Выбор редакции' ? <button onClick={() => setCategory(title)}>{title}<CaretRight size={14}/></button> : title}
              {!grouped && <small>{visible.length}</small>}
              {category && <IconButton aria-label="Все темы" onClick={() => setCategory('')}><X size={15}/></IconButton>}</h3>
            <div className="sm-grid">{rows.map((s, i) => {
              const starCount = starsForEntry(s);
              return <div key={s.name} className="sm-card" style={{ animationDelay: Math.min(i, 6) * 24 + 'ms' }}>
                <button className="sm-info" onClick={e => {lastSkill.current = e.currentTarget; setDetail(s);}}>
                  <SkillIcon name={s.name}/>
                  <span className="sm-title-row">
                    <strong>{label(s)}</strong>
                    {starCount !== undefined && <span className="sm-stars" title={`★ ${starCount.toLocaleString('ru-RU')} на GitHub`}><Star size={12} weight="fill" />{formatStars(starCount)}</span>}
                  </span>
                  <span>{subtitles[s.name] || blurbs[s.name] || s.description}</span>
                </button>
                {action(s)}
              </div>;
            })}</div>
          </section>;
        })}
      </>}
    </div>
    <div className="sm-scroll" hidden={tab !== 1 || inDetail}>
      {github.isLoading ? (
        <div className="sm-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="sm-skeleton">
              <Skeleton variant="rounded" width={39} height={39} sx={{ borderRadius: '11px' }} />
              <Box sx={{ flex: 1 }}>
                <Skeleton width="65%" height={20} />
                <Skeleton width="90%" height={16} />
              </Box>
            </div>
          ))}
        </div>
      ) : github.isError ? (
        <Alert severity="error" action={<Button onClick={() => github.refetch()}>Повторить</Button>}>
          {(github.error as Error)?.message || 'Не удалось загрузить рейтинг GitHub'}
        </Alert>
      ) : (
        <section>
          <h3>По рейтингу GitHub<small>{ghItems.length}</small></h3>
          {github.data?.stale && <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 1.5 }}>Показан сохранённый рейтинг GitHub — свежее обновление скоро повторится автоматически.</Typography>}
          {full && <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1.5 }}>Личные навыки заполнены. Чтобы добавить новый, удалите один из своих.</Typography>}
          {!ghItems.length ? (
            <Box sx={{ textAlign: 'center', py: 4 }}>
              По запросу ничего не найдено<br/>
              <Button onClick={() => setQuery('')}>Сбросить поиск</Button>
            </Box>
          ) : (
            <div className="sm-grid">
              {ghItems.map((repo, i) => (
                <div key={repo.full_name} className="sm-card sm-gh-card" style={{ animationDelay: Math.min(i, 6) * 20 + 'ms' }}>
                  <button
                    className="sm-info"
                    onClick={e => {
                      lastRepo.current = e.currentTarget;
                      installGithub.reset();
                      setGhDetail(repo);
                    }}
                  >
                    <SkillIcon name={repo.repo} />
                    <span className="sm-title-row">
                      <strong>{repo.repo}</strong>
                      <span className="sm-stars" title={`★ ${repo.stars.toLocaleString('ru-RU')} звёзд на GitHub`}>
                        <Star size={12} weight="fill" />{formatStars(repo.stars)}
                      </span>
                    </span>
                    <span>{repo.description || repo.full_name}</span>
                  </button>
                  <IconButton
                    aria-label={`Открыть навыки из ${repo.full_name}`}
                    onClick={e => {
                      lastRepo.current = e.currentTarget.previousElementSibling as HTMLButtonElement | null;
                      installGithub.reset();
                      setGhDetail(repo);
                    }}
                  >
                    <CaretRight size={18} />
                  </IconButton>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
    <div className="sm-scroll" hidden={tab !== 3 || inDetail}><SkillsSection personalOnly createRef={createRef} uploadRef={uploadRef} /></div>
    {selected && <DialogContent sx={{px:{xs:2,sm:3},pt:1}}>
      <Box sx={{ maxWidth:550, mx:'auto', mt:2, overflowWrap:'anywhere' }}>
        <Box sx={{ mb:1.5 }}><SkillIcon name={selected.name}/></Box>
        <Typography sx={{ mb:1 }} color="text.secondary">{selected.scope === 'sandbox' ? 'Оркестратор' : 'Все чаты'}</Typography><Typography color="text.secondary">{blurbs[selected.name] || selected.description}</Typography>
        {selected.body && <Typography sx={{ my:2, whiteSpace:'pre-wrap', lineHeight:1.6 }}>{selected.body}</Typography>}
        {selected.triggers && <p>Когда применять — {[selected.triggers].flat().join(', ')}</p>}
        {selected.source && <><Button href={selected.source} target="_blank" rel="noopener noreferrer" endIcon={<ArrowSquareOut/>}>Исходный навык</Button><Button href="/skill-licenses.txt" target="_blank" rel="noopener">MIT</Button></>}
        {notice}
        <div className="sm-line"><small>{selected.origin ? selected.enabled ? 'Включён' : 'Выключен' : full ? 'Лимит личных навыков исчерпан' : 'Добавится в «Мои навыки»'}</small>{action(selected)}</div>
      </Box>
    </DialogContent>}
    {ghDetail && <DialogContent sx={{ px: { xs: 2, sm: 3 }, pt: 1 }}>
      <Box sx={{ maxWidth: 640, mx: 'auto', mt: 1.5, overflowWrap: 'anywhere' }}>
        <div className="sm-gh-meta">
          <span className="sm-stars"><Star size={13} weight="fill" />{ghDetail.stars.toLocaleString('ru-RU')}</span>
          {ghDetail.forks > 0 && <span className="sm-stars sm-stars-muted"><GitFork size={13} />{formatStars(ghDetail.forks)}</span>}
          {ghDetail.license && <span className="sm-gh-pill">{ghDetail.license}</span>}
          {ghDetail.language && <span className="sm-gh-pill">{ghDetail.language}</span>}
          <Button size="small" href={ghDetail.html_url} target="_blank" rel="noopener noreferrer" endIcon={<ArrowSquareOut size={15} />} sx={{ ml: 'auto' }}>
            Открыть на GitHub
          </Button>
        </div>
        {ghDetail.description && <Typography color="text.secondary" sx={{ mb: 1.5 }}>{ghDetail.description}</Typography>}
        {ghDetail.topics.length > 0 && (
          <div className="sm-gh-topics">
            {ghDetail.topics.map(topic => <span key={topic} className="sm-gh-pill">{topic}</span>)}
          </div>
        )}
        {ghNotice}
        {full && <Alert severity="info" sx={{ mb: 1.5 }}>Личные навыки заполнены ({personal}/{account.data?.custom_limit ?? 20}). Удалите лишний навык во вкладке «Мои навыки», чтобы добавить новый.</Alert>}
        <Typography sx={{ fontSize: 15, fontWeight: 600, mt: 2, mb: 1 }}>Файлы навыков в репозитории</Typography>
        {repoSkills.isLoading ? (
          <Box sx={{ display: 'grid', gap: 1 }}>
            <Skeleton height={52} />
            <Skeleton height={52} />
            <Skeleton height={52} />
          </Box>
        ) : repoSkills.isError ? (
          <Alert severity="error" action={<Button onClick={() => repoSkills.refetch()}>Повторить</Button>}>
            {(repoSkills.error as Error)?.message || 'Не удалось прочитать файлы репозитория'}
          </Alert>
        ) : !repoSkills.data?.items.length ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            В корне и папке skills этого репозитория не найдено отдельных файлов SKILL.md. Можно открыть его на GitHub и скопировать инструкции вручную.
          </Typography>
        ) : (
          <div className="sm-gh-list">
            {repoSkills.data.items.map(file => {
              const already = installedNames.has(file.slug);
              const pendingThis = installGithub.isPending && installGithub.variables?.file.path === file.path;
              return (
                <div key={file.path} className="sm-gh-file">
                  <div className="sm-gh-file-info">
                    <strong>{file.title}</strong>
                    <span>{file.path}</span>
                  </div>
                  <Button
                    size="small"
                    variant={already ? 'outlined' : 'contained'}
                    disabled={already || full || installGithub.isPending}
                    startIcon={already ? <Check size={15} weight="bold" /> : <Plus size={15} weight="bold" />}
                    onClick={() => installGithub.mutate({ repo: ghDetail, file })}
                  >
                    {already ? 'Добавлен' : pendingThis ? 'Добавляю…' : 'Добавить'}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </Box>
    </DialogContent>}
  </MarketDialog>;
}
