import { chromium, webkit, expect as baseExpect } from '@playwright/test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';

const base = process.env.BITTHINK_UI_BASE || 'http://127.0.0.1:5187';
const expect = baseExpect.configure({ timeout: 15000 });
const output = process.env.BITTHINK_UI_OUTPUT || 'test-results/ux';
await mkdir(output, { recursive: true });
const useWebKit = process.env.PLAYWRIGHT_ENGINE === 'webkit';
const browser = await (useWebKit ? webkit.launch({ headless: true }) : chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true }));
let passed = 0;
const errors = [];

async function fixture(options = {}) {
  const context = await browser.newContext({ viewport: options.viewport || { width: 1440, height: 900 }, hasTouch: Boolean(options.touch), reducedMotion: options.reducedMotion, ...(useWebKit ? { isMobile: Boolean(options.touch) } : {}) });
  const page = await context.newPage();
  if (options.clock) await page.clock.install();
  if (options.observeWelcome) await page.addInitScript(() => {
    window.auditWelcomeMounts = [];
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.textContent?.includes('С чего начнём?')) window.auditWelcomeMounts.push(performance.now());
      }
    }).observe(document, { childList: true, subtree: true });
  });
  if (options.failSettingsChunk) {
    if (!options.allowAutoRecovery) await page.addInitScript(() => sessionStorage.setItem('bit-think-route-refresh', String(Date.now())));
    await page.route(/\/(?:assets\/SettingsPage-[^/]+\.js|src\/pages\/SettingsPage\.tsx)(?:\?.*)?$/, route => route.abort());
  }
  if (options.runtimeSettingsError) await page.route(/\/(?:assets\/SettingsPage-[^/]+\.js|src\/pages\/SettingsPage\.tsx)(?:\?.*)?$/, route => route.fulfill({ contentType: 'application/javascript', body: 'export default function BrokenSettings() { if (!window.auditRuntimeRecovered) throw new Error("UI_TEST_RUNTIME_FAILURE"); return "Раздел восстановлен"; }' }));
  if (options.failChatChunkOnce) {
    let failed = false;
    await page.route(/\/(?:assets\/ChatPage-[^/]+\.js|src\/pages\/ChatPage\.tsx)(?:\?.*)?$/, route => { if (!failed) { failed = true; return route.abort(); } return route.continue(); });
  }
  if (options.failChatChunkPersistent) await page.route(/\/(?:assets\/ChatPage-[^/]+\.js|src\/pages\/ChatPage\.tsx)(?:\?.*)?$/, route => { state.chatDownloadAttempts = (state.chatDownloadAttempts || 0) + 1; return route.abort(); });
  const state = { auth: options.auth || 'ok', historyError: false, delay: {}, sends: [], uploads: [], created: [], createRequests: 0, historyLoads: [], failFile: '', ...options };
  const profile = { id: 'audit-user', email: 'audit@example.com', first_name: 'Анна', role: options.admin ? 'admin' : 'user', subscription_tier: 'pro', selected_model: 'auto' };
  const conversations = [
    { id: 'chat-a', title: 'Первая беседа', is_active: true, message_count: 2 },
    { id: 'chat-b', title: 'Вторая беседа', is_active: false, message_count: 2 },
  ];
  const history = {
    'chat-a': [{ id: 'a1', role: 'user', content: 'Вопрос первой беседы' }, { id: 'a2', role: 'assistant', content: 'Ответ первой беседы. Здесь удобно читать и продолжать работу.' }],
    'chat-b': [{ id: 'b1', role: 'user', content: 'Вопрос второй беседы' }, { id: 'b2', role: 'assistant', content: 'Ответ второй беседы.' }],
  };
  if (options.paletteDemo) history['chat-a'][1].content = 'Сравнение вариантов. [Подробнее](https://example.org/details)\n\n| Вариант | Время |\n|---|---|\n| Первый | 15 мин |\n| Второй | 30 мин |';
  if (options.resultJourney) {
    history['chat-a'][0].message_id = 101;
    history['chat-a'][1].message_id = 102;
    history['chat-a'][1].attachment = { name: 'Отчёт.xlsx', type: 'generated', status: 'done', url: '/uploads/old.xlsx' };
  }
  if (options.productPreview) {
    const archive = { name: 'product-demo.zip', status: 'done', type: 'generated', url: '/uploads/demo.zip' };
    history['chat-a'][1].attachment = { ...archive, files: [archive, options.productPreview] };
  }
  if (options.answerCompletion) history['chat-a'][1].search = [
    { query: '__run_completion__', summary: options.answerCompletion },
  ];
  if (options.answerUsage) history['chat-a'][1].search = [
    { query: '__answer_usage__', summary: JSON.stringify(options.answerUsage) },
    { query: 'Проверенный источник', summary: 'https://example.com/reference\nПодтверждающий фрагмент.' },
  ];
  if (options.headerScroll) history['chat-a'][1].content = 'Текст за панелью при прокрутке. '.repeat(450);
  if (options.wideResults) history['chat-a'].push({id:'width-check', role:'assistant', content:'| Площадка | Товар | Цена | Рейтинг | Отзывы |\n|---|---|---|---|---|\n| Ozon | Vivo | 10 | 5 | 40 |\n| WB | Samsung | 20 | 4 | 15 |\n\n~~~bash\npython3 -m http.server 8000\n~~~\n\n~~~js\n// '+ 'long_code'.repeat(60) + '\n~~~'});
  if (options.imageHistory) history['chat-a'].push({ id: 'image-original', role: 'assistant', content: '![Эскиз](/uploads/audit-source.png)' });
  if (options.uploadedHtml) history['chat-a'].push({ id: 'source-html', role: 'user', content: 'Проанализируй этот файл', attachment: { name: 'source.html', url: '/uploads/source.html', type: 'document', mime_type: 'text/html' } });
  if (options.clarify) history['chat-a'].push({ id: 'clarify', role: 'assistant', content: 'Уточните задачу', search: [{ query: '__clarify__', summary: JSON.stringify({ questions: [{ prompt: 'Какой формат результата нужен?', options: ['Таблица', 'Отчёт'] }] }) }] });
  await page.route('**/uploads/**', route => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvXkAAAAASUVORK5CYII=', 'base64') }));
  if (options.productPreview) await page.route('**/uploads/previews/**', async route => {
    const root = resolve(process.env.BITTHINK_UI_PRODUCT_PREVIEW_DIR);
    const file = resolve(root, '.' + decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/uploads/, ''));
    assert.ok(file.startsWith(root + sep));
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
    await route.fulfill({ contentType: types[extname(file)] || 'application/octet-stream', body: await readFile(file), headers: { 'Access-Control-Allow-Origin': '*', 'Content-Security-Policy': 'sandbox allow-scripts allow-downloads' } });
  });
  page.on('pageerror', error => {
    if (options.failSettingsChunk && /Failed to fetch dynamically imported module: .*SettingsPage/.test(error.message)) return;
    if ((options.failChatChunkOnce || options.failChatChunkPersistent) && /Failed to fetch dynamically imported module: .*ChatPage/.test(error.message)) return;
    if (options.runtimeSettingsError && error.message === 'UI_TEST_RUNTIME_FAILURE') return;
    errors.push(error.message); console.error('BROWSER', error.message);
  });
  if (process.env.BITTHINK_TRACE_HTTP) page.on('response', r => {
    if (r.status() >= 400) console.warn('HTTP', r.status(), new URL(r.url()).pathname);
  });
  page.on('console', message => { if (message.type() === 'error') console.error('CONSOLE', message.text()); });
  await page.addInitScript(({ profile, theme }) => {
    if (window !== window.top) return; // Preview frames intentionally have an opaque origin.
    localStorage.setItem('bit-think-color-mode', theme);
    if (profile) localStorage.setItem('gpt-ultra-auth', JSON.stringify({ state: { accessToken: 'audit-access', refreshToken: 'audit-refresh', user: profile }, version: 0 }));
  }, { profile: options.signedOut ? null : profile, theme: options.theme || 'dark' });
  if (options.mockVoice) await page.addInitScript(() => {
    window.auditStoppedTracks = 0;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => ({ getTracks: () => [{ stop: () => window.auditStoppedTracks++ }] }) });
    window.MediaRecorder = class {
      state = 'inactive'; mimeType = 'audio/webm';
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    };
  });
  await page.route('**/api/**', async route => {
    if (!new URL(route.request().url()).pathname.startsWith('/api/')) return route.continue();
    const path = new URL(route.request().url()).pathname.slice(4);
    const method = route.request().method();
    if (options.handleRoute && await options.handleRoute({ path, method, route, state, profile, history })) return;
    let data = {};
    if (path === '/diagnostics/client-error') {
      (state.diagnostics ||= []).push(route.request().postDataJSON());
      data = { report_id: state.diagnostics.at(-1).report_id };
    } else if (path === '/diagnostics/performance') {
      if (method === 'POST') (state.performanceReports ||= []).push(route.request().postDataJSON());
      data = method === 'POST' ? { ok: true } : { days: 7, metrics: [] };
    } else if (path === '/auth/me') {
      if (state.auth === 'network') return route.abort('failed');
      if (state.auth === '500') return route.fulfill({ status: 500, json: { detail: 'Temporary outage' } });
      if (state.auth.startsWith('refresh')) return route.fulfill({ status: 401, json: {} });
      data = profile;
    } else if (path === '/auth/refresh') {
      if (state.auth === 'refresh-network') return route.abort('failed');
      return route.fulfill({ status: state.auth === 'refresh-invalid' ? 401 : 503, json: {} });
    } else if (path === '/models') {
      if (state.modelLoadFailure) return route.fulfill({ status: 503, json: { detail: 'Каталог временно недоступен' } });
      const selected = state.selectedModel || options.model || 'auto';
      data = {
        selected, selectedName: selected === 'gpt-6-luna' ? 'Быстрый' : undefined,
        reasoningEffort: state.modelEffort || 'medium', imageQuality: state.imageQuality || 'high',
        supportsReasoningEffort: ['auto', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6-astra'].includes(selected),
        computerAvailable: true, studioAvailable: true, canvasAvailable: true, searchAvailable: !state.searchLocked,
        docgenAvailable: Boolean(options.fullModes), astraAvailable: Boolean(options.fullModes), researchModel: options.fullModes ? 'gpt-6-sol' : null,
        models: [{ id: 'auto', name: 'Чат', available: true }, { id: 'gpt-6-luna', name: 'Быстрый', available: true }, { id: 'director', name: 'Оркестратор', available: true },
          { id: 'turbo-smart', name: 'Turbo Smart', available: Boolean(options.fullModes) },
          { id: 'scientist', name: 'Учёный', available: Boolean(options.fullModes) }],
      };
    } else if (path === '/models/select') {
      (state.modeSelections ||= []).push(route.request().postDataJSON().model);
      if (state.modeDelay) await new Promise(resolve => setTimeout(resolve, state.modeDelay));
      if (state.modeFailure) return route.fulfill({ status: 503, json: { detail: 'Временная ошибка сохранения' } });
      state.selectedModel = route.request().postDataJSON().model;
      data = { ok: true, model: state.selectedModel };
    } else if (path === '/models/reasoning' || path === '/models/image-quality') {
      if (state.preferenceDelay) await new Promise(resolve => setTimeout(resolve, state.preferenceDelay));
      if (state.preferenceFailure) return route.fulfill({ status: 503, json: { detail: 'Временная ошибка настроек' } });
      if (path.endsWith('reasoning')) { state.modelEffort = route.request().postDataJSON().effort; data = { ok: true, effort: state.modelEffort }; }
      else { state.imageQuality = route.request().postDataJSON().quality; data = { ok: true, quality: state.imageQuality }; }
    }
    else if (path === '/conversations' && method === 'POST') {
      state.createRequests = (state.createRequests || 0) + 1;
      if (state.failCreate) return route.fulfill({ status: 503, json: { detail: 'Temporary outage' } });
      if (state.createDelay) await new Promise(resolve => setTimeout(resolve, state.createDelay));
      const id = `chat-new-${state.created.length + 1}`;
      conversations.forEach(item => { item.is_active = false; });
      data = { id, title: 'Новый чат', is_active: true, message_count: 0 };
      history[id] = [];
      conversations.unshift(data);
      state.created.push(id);
      state.activeId = id;
    }
    else if (path === '/conversations') {
      if (state.listDelay) await new Promise(resolve => setTimeout(resolve, state.listDelay));
      const params = new URL(route.request().url()).searchParams;
      const offset = Number(params.get('offset') || 0);
      data = conversations.slice(offset, offset + Number(params.get('limit') || conversations.length));
    }
    else if (path.endsWith('/activate')) {
      const id = path.split('/')[2];
      if (state.delay[id]) await new Promise(resolve => setTimeout(resolve, state.delay[id]));
      conversations.forEach(item => { item.is_active = item.id === id; });
      state.activeId = id;
      (state.activations ||= []).push(id);
      data = { ok: true };
    } else if (path.endsWith('/messages') || path.endsWith('/history')) {
      state.historyLoads.push(path.split('/')[2]);
      if (state.historyDelay?.[path.split('/')[2]]) await new Promise(resolve => setTimeout(resolve, state.historyDelay[path.split('/')[2]]));
      if (state.historyError) return route.fulfill({ status: 503, json: { detail: 'Temporary outage' } });
      data = history[path.split('/')[2]] || [];
      if (path.endsWith('/history')) data = { items: data, has_more: false, before: null, has_newer: false };
    } else if (path === '/chat/jobs') data = { jobs: [] };
    else if (['/projects', '/computer/tasks', '/chat/activity', '/conversations/search', '/conversations/trash', '/conversations/library', '/connectors'].includes(path)) data = [];
    else if (path.startsWith('/projects/chat/')) data = { project_id: null };
    else if (path === '/billing/subscription') data = { tier: 'pro', name: 'Pro', chat: { used: 0, limit: 1000000 }, computer: { used: 0, limit: 1000000 }, windows: {} };
    else if (path === '/models/prompts') data = { prompts: [], active_index: null };
    else if (path === '/skills') data = { items: [], custom_count: 0, custom_limit: 20 };
    else if (path === '/memory') data = { notes: '', enabled: true, updated_at: 0 };
    else if (path === '/billing/plans') data = { plans: [] };
    else if (path === '/documents' && method === 'POST') {
      const body = route.request().postDataBuffer().toString();
      const name = /filename="([^"]+)"/.exec(body)?.[1] || 'file';
      state.uploads.push(name);
      if (state.uploadDelay) await new Promise(resolve => setTimeout(resolve, state.uploadDelay));
      if (name === state.failFile) return route.fulfill({ status: 503, json: { detail: 'Файл временно недоступен' } });
      data = { message: { id: 'file-' + name, role: 'user', content: '', attachment: { name, status: 'done', type: 'document' } } };
    }
    await route.fulfill({ json: data });
  });
  await page.routeWebSocket(/\/chat\/ws$/, socket => {
    state.emitReasoning = text => socket.send(JSON.stringify({ type: 'reasoning_delta', payload: { conversation_id: 'chat-a', text } }));
    state.emitActivity = text => socket.send(JSON.stringify({ type: 'status', payload: { conversation_id: 'chat-a', text } }));
    state.emitCanvas = (version = '') => socket.send(JSON.stringify({ type: 'file', payload: { conversation_id: 'chat-a', filename: `Свежий${version}.html`, canvas: true, data: Buffer.from(`<html><body><h1>Свежий результат${version ? ' ' + version : ''}</h1></body></html>`, 'utf8').toString('base64') } }));
    state.socketConnections = (state.socketConnections || 0) + 1;
    let silent = false;
    socket.onClose(() => { state.socketCloses = (state.socketCloses || 0) + 1; });
    socket.onMessage(async raw => {
      const event = JSON.parse(String(raw));
      if (event.type === 'auth') {
        state.socketAuths = (state.socketAuths || 0) + 1;
        silent = state.silentFirstSocket && state.socketAuths === 1;
        socket.send(JSON.stringify({ type: 'jobs', payload: { jobs: [] } }));
      }
      if (event.type === 'ping' && !silent) socket.send(JSON.stringify({ type: 'pong', payload: {} }));
      if (event.type === 'message') {
        if (state.dropFirstReceipt) {
          (state.deliveryAttempts ||= []).push(event.payload.request_id);
          if (!state.receiptDropped) {
            state.receiptDropped = true;
            state.sends.push(event.payload);
            history[event.payload.conversation_id].push({ id: 'receipt-user', role: 'user', content: event.payload.content }, { id: 'receipt-answer', role: 'assistant', content: 'Ответ сохранён до переподключения.' });
            socket.close();
          } else socket.send(JSON.stringify({ type: 'accepted', payload: { conversation_id: event.payload.conversation_id, request_id: event.payload.request_id, status: 'completed' } }));
          return;
        }
        if (state.receiptDelay) await new Promise(resolve => setTimeout(resolve, state.receiptDelay));
        if (event.payload.request_id) socket.send(JSON.stringify({ type: 'accepted', payload: { conversation_id: event.payload.conversation_id, request_id: event.payload.request_id } }));
        state.sends.push(event.payload);
        const id = event.payload.conversation_id;
        if (state.liveDocument) {
          socket.send(JSON.stringify({ type: 'file', payload: { conversation_id: id, filename: 'Свежий.docx', data: '' } }));
          return;
        }
        if (state.streamBurst) {
          history[id].push({ id: 'burst-user', role: 'user', content: event.payload.content });
          state.burstAnswer = 'Поток: ' + Array.from({ length: 100 }, (_, index) => `${index}, `).join('');
          socket.send(JSON.stringify({ type: 'chunk', payload: { conversation_id: id, text: 'Поток: ' } }));
          for (let index = 0; index < 100; index++) socket.send(JSON.stringify({ type: 'chunk', payload: { conversation_id: id, text: `${index}, ` } }));
          return;
        }
        if (state.holdAnswer && id === 'chat-a') {
          history[id].push({ id: 'pending-' + state.sends.length, role: 'user', content: event.payload.content });
          state.finishHeldAnswer = () => {
            history[id].push({ id: 'background-reply', role: 'assistant', content: 'Ответ завершён в другом разделе.' });
            socket.send(JSON.stringify({ type: 'chunk', payload: { conversation_id: id, text: 'Ответ завершён в другом разделе.' } }));
            socket.send(JSON.stringify({ type: 'done', payload: { conversation_id: id } }));
          };
          socket.send(JSON.stringify({ type: 'status', payload: { conversation_id: id, text: state.activityStatus || 'Готовлю ответ' } }));
          return;
        }
        if (state.usageOnSend) {
          const search = [{ query: '__answer_usage__', summary: JSON.stringify(state.usageOnSend) }];
          const text = 'Проверенный ответ.\n\n[1] Reference – https://example.com/reference';
          history[id].push({ id: 'sent-' + state.sends.length, role: 'user', content: event.payload.content }, { id: 'reply-' + state.sends.length, role: 'assistant', content: text, search });
          const extras = { type: 'extras', payload: { conversation_id: id, search } };
          if (state.usageFirst) socket.send(JSON.stringify(extras));
          socket.send(JSON.stringify({ type: 'chunk', payload: { conversation_id: id, text } }));
          if (!state.usageFirst) socket.send(JSON.stringify(extras));
          state.finishUsage = () => socket.send(JSON.stringify({ type: 'done', payload: { conversation_id: id } }));
          return;
        }
        history[id].push({ id: 'sent-' + state.sends.length, role: 'user', content: event.payload.content }, { id: 'reply-' + state.sends.length, role: 'assistant', content: 'Проверенный новый ответ.' });
        socket.send(JSON.stringify({ type: 'chunk', payload: { conversation_id: id, text: 'Проверенный новый ответ.' } }));
        socket.send(JSON.stringify({ type: 'done', payload: { conversation_id: id } }));
      }
    });
  });
  await page.goto(base + (options.startPath || '/chat?c=chat-a'));
  const input = page.getByRole('textbox', { name: 'Сообщение', exact: true });
  async function select(title) {
    const menu = page.getByRole('button', { name: 'Открыть список бесед', exact: true });
    if (await menu.isVisible()) await menu.click();
    await page.getByRole('button', { name: `Открыть беседу ${title}`, exact: true }).click();
  }
  return { context, page, state, input, select };
}

let reachedStart = !process.env.BITTHINK_UI_START_AT;
async function test(name, run) {
  if (!reachedStart) reachedStart = name === process.env.BITTHINK_UI_START_AT;
  if (!reachedStart) return;
  if (process.env.BITTHINK_UI_FILTER && !name.includes(process.env.BITTHINK_UI_FILTER)) return;
  try { await run(); passed++; console.log('PASS ' + name); }
  catch (error) { console.error('FAIL ' + name); throw error; }
}

async function reachable(locator, page, label) {
  await expect(locator).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  assert(box && box.x >= 0 && box.y >= 54 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1, `${label} must remain below the header and inside the viewport: ${JSON.stringify(box)}`);
  await expect.poll(() => locator.evaluate(element => {
    const r = element.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top === element || element.contains(top);
  }), { message: `${label} must receive pointer input after transitions` }).toBe(true);
}

async function projectFixture(options = {}) {
  const project = { id: 'demo', name: 'Презентация продукта', chat_ids: ['chat-a'] };
  const spec = { type: 'table', title: 'Сравнение поставщиков', columns: [{ id: 'name', label: 'Поставщик' }, { id: 'price', label: 'Цена' }], rows: [{ id: 'r1', cells: { name: 'Первый поставщик', price: '1500' }, state: 'pending' }] };
  const entry = { id: 'table', title: spec.title, kind: 'result', revision: 1, body: JSON.stringify(spec), current_revision: 1 };
  const f = await fixture({ ...options, handleRoute: async ({ path, method, route, state }) => {
    let data;
    if (path === '/projects') data = [project];
    else if (path === '/projects/chat/chat-a') data = { project_id: 'demo' };
    else if (path === '/projects/demo/workspace') data = { project, entries: [entry], chats: [{ id: 'chat-a', title: 'Первая беседа' }] };
    else if (path === '/projects/demo/suggestions') data = [];
    else if (path === '/projects/demo/entries/table/history') data = [{ revision: entry.revision, title: entry.title }];
    else if (path === '/projects/demo/entries/table') data = entry;
    else if (path === '/projects/demo/results/table' && method === 'PUT') {
      if (state.saveError) { await route.fulfill({ status: 409, json: { detail: 'Версия изменилась. Обновите результат.' } }); return true; }
      const body = route.request().postDataJSON();
      assert.equal(body.expected_revision, entry.revision);
      state.savedSpec = body.spec;
      entry.body = JSON.stringify(body.spec); entry.revision++; entry.current_revision++;
      data = entry;
    } else if (path === '/documents/upload') { state.wrongUpload = true; await route.fulfill({ status: 404, json: { detail: 'Not Found' } }); return true; }
    else if (path === '/documents' && method === 'POST') {
      state.projectUploads = (state.projectUploads || 0) + 1;
      if (state.uploadError) { await route.fulfill({ status: 400, json: { detail: 'Не удалось прочитать документ' } }); return true; }
      data = { ok: true, message: { id: 'file', role: 'user', content: '' } };
    } else if (path === '/projects/chat/chat-a/documents') { state.lookupFilename = new URL(route.request().url()).searchParams.get('filename'); state.documentReads = (state.documentReads || 0) + 1; data = [{ id: 42, filename: 'brief.txt' }]; }
    else if (path === '/projects/demo/documents') { state.boundDocument = route.request().postDataJSON().document_id; data = { id: 'file', title: 'brief.txt', kind: 'file', revision: 1 }; }
    else if (path === '/projects/demo/entries/file') data = { id: 'file', title: 'brief.txt', kind: 'file', revision: 1, body: 'Материалы для презентации' };
    else if (path === '/projects/demo/entries/file/history') data = [];
    else if (path === '/projects/chat/chat-a/context') data = { project_id: 'demo', web: true, include_memory: true, entry_ids: null, last_used: [] };
    else return false;
    await route.fulfill({ json: data }); return true;
  } });
  await expect(f.input).toBeEnabled();
  const menu = f.page.getByRole('button', { name: 'Открыть список бесед', exact: true });
  if (await menu.isVisible()) await menu.click();
  await f.page.getByRole('button', { name: /^Презентация продукта/ }).click();
  f.workspace = f.page.getByRole('region', { name: 'Рабочая область проекта', exact: true });
  await expect(f.workspace).toBeVisible();
  return f;
}

async function sidebarFixture(options = {}) {
  const conversations = [
    { id: 'chat-a', title: 'Первая беседа', message_count: 2, is_active: true, updated_at: new Date().toISOString() },
    { id: 'chat-b', title: 'Вторая беседа', message_count: 2, is_active: false, updated_at: new Date().toISOString() },
    { id: 'shared', title: 'Общий чат команды', message_count: 0, shared: true, role: 'member' },
  ];
  const project = { id: 'demo', name: 'Презентация продукта', chat_ids: ['chat-b'] };
  const f = await fixture({ ...options, handleRoute: async ({ path, method, route, state }) => {
    if (path === '/conversations' && method === 'GET') { await route.fulfill({ json: conversations }); return true; }
    if (path === '/projects') { await route.fulfill({ json: [project] }); return true; }
    if (path.startsWith('/projects/chat/') && path.endsWith('/context')) {
      await route.fulfill({ json: { project_id: 'demo', entry_ids: null, include_memory: true, web: true, last_used: [] } }); return true;
    }
    if (path.startsWith('/projects/chat/')) {
      const id = path.split('/').at(-1);
      if (method === 'PUT') {
        const pid = route.request().postDataJSON().project_id;
        project.chat_ids = project.chat_ids.filter(cid => cid !== id);
        if (pid) project.chat_ids.push(id);
        state.moves = [...(state.moves || []), { id, pid }];
      }
      await route.fulfill({ json: { project_id: project.chat_ids.includes(id) ? 'demo' : null } }); return true;
    }
    if (path === '/conversations/chat-a' && method === 'PATCH') {
      state.renameAttempts = (state.renameAttempts || 0) + 1;
      if (state.renameDelay) await new Promise(resolve => setTimeout(resolve, state.renameDelay));
      if (state.renameFailure) { await route.fulfill({ status: 503, json: { detail: 'Temporary outage' } }); return true; }
      conversations[0].title = route.request().postDataJSON().title;
      state.renames = [...(state.renames || []), conversations[0].title];
      await route.fulfill({ json: conversations[0] }); return true;
    }
  } });
  await expect(f.input).toBeEnabled();
  const opener = f.page.getByRole('button', { name: 'Открыть список бесед', exact: true });
  if (await opener.isVisible()) await opener.click();
  f.sidebar = f.page.getByRole('navigation', { name: 'Беседы и проекты', exact: true });
  await expect(f.sidebar).toBeVisible();
  return f;
}

function studioFixture({ width = 1440, empty = false, failCanvas = false, theme = 'dark', legacy = false } = {}) {
  const canvas = version => `<!doctype html><html><head><title>Макет ${version}</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:24px;background:#fff;color:#122024;font:16px Arial"><h1>${version === 1 ? 'Первый заголовок' : 'Новый заголовок'}</h1><button>Кнопка макета</button></body></html>`;
  return fixture({ model: legacy ? 'studio' : 'auto', theme, startPath: empty ? '/chat?new=1' : '/chat?c=chat-a', viewport: { width, height: 900 }, touch: width < 600,
    handleRoute: async ({ path, method, route, state }) => {
      if (empty && path === '/conversations' && method === 'GET') { await route.fulfill({ json: [] }); return true; }
      if (path === '/conversations/chat-a/history') {
        await route.fulfill({ json: { items: [1, 2].map(version => ({ id: 'canvas-' + version, role: 'assistant', content: 'Готов макет', attachment: { name: 'canvas-' + version + '.html', url: '/api/qa/canvas-' + version, mime_type: 'text/html', canvas: true } })), has_more: false, before: null, has_newer: false } }); return true;
      }
      if (path.startsWith('/qa/canvas-')) {
        state.canvasReads = (state.canvasReads || 0) + 1;
        if (failCanvas && state.canvasFail !== false) await route.fulfill({ status: 503, body: '' });
        else await route.fulfill({ contentType: 'text/html', body: canvas(Number(path.slice(-1))) });
        return true;
      }
    },
  });
}

try {
  for (const width of [320, 1280]) await test('answer-actions: keep draft ' + width, async () => {
    const f = await fixture({viewport:{width,height:720}, touch:width === 320});
    try {
      await f.input.fill('Для коллег');
      const row = f.page.locator('.chat-message-row').filter({hasText:'Ответ первой беседы'});
      if (width > 320) await row.hover();
      await row.getByRole('button',{name:'Меню ответа'}).click();
      await f.page.getByRole('menuitem',{name:'Показать таблицей'}).click();
      await expect(f.input).toHaveValue(/^Для коллег\n\nПредставь предыдущий ответ/);
      assert.equal(f.state.sends.length, 0);
      assert(await f.page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    } finally {await f.context.close();}
  });
  for (const [width,height] of [[390,844],[1280,768],[320,568],[768,1024],[844,390]]) await test('chat-spacing: start and conversation ' + width, async () => {
    const f = await fixture({viewport:{width,height}, touch:width < 900, theme:width===768?'light':'dark',
      reducedMotion:width===320?'reduce':'no-preference', fullModes:true, handleRoute:async ({ path,route,state }) => {
        if (path.endsWith('/history') && !state.sends.length) {
          await route.fulfill({ json:{items:[],has_more:false,before:null,has_newer:false} }); return true;
        }
        return false;
      }});
    try {
      await expect(f.input).toBeEnabled();
      const snap = async name => {
        await f.page.waitForTimeout(650);
        await f.page.screenshot({path:output+'/'+name+'-'+width+'.png'});
        assert(await f.page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
      };
      await snap('start');
      const targets = f.page.locator('#chat-start-title, [aria-label="С чего начать"] button');
      assert.equal(await targets.count(), 6);
      assert(await targets.evaluateAll(nodes => nodes.every(node => {
        const {left, top, width, height} = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      })), 'The header or composer overlaps a starter at ' + width);
      await f.input.fill('Помоги составить план на неделю');
      await f.page.getByRole('button',{name:'Отправить сообщение',exact:true}).click();
      await snap('chat');
    } finally {await f.context.close();}
  });
  for (const width of [390, 1440, 320, 768]) await test('skills-market: manage and filter ' + width, async () => {
    const [builtins, templates] = process.env.BITTHINK_SKILL_FIXTURE
      ? JSON.parse(await readFile(process.env.BITTHINK_SKILL_FIXTURE, 'utf8'))
      : [[{ name:'deck', title:'deck', description:'Слайды' }], []];
    const items = builtins.map(item => ({ ...item, origin:'builtin', enabled:true }));
    const f = await fixture({ viewport: {width, height:width === 320 ? 568 : 840}, touch:width < 800,
      reducedMotion:width === 320 ? 'reduce' : 'no-preference', theme:width === 768 ? 'light' : 'dark',
      handleRoute:async ({ path, method, route }) => {
        if (path === '/skills/templates') await route.fulfill({ json:{ items:templates } });
        else if (path === '/skills' && method === 'POST') {
          items.push({ ...route.request().postDataJSON(), enabled:true, origin:'custom' });
          await route.fulfill({ json:items.at(-1) });
        } else if (path === '/skills') await route.fulfill({ json:{ items, custom_count:items.length-builtins.length, custom_limit:20 } });
        else if (path.startsWith('/skills/') && method === 'PATCH') {
          const item = items.find(row => row.name === path.split('/').at(-1));
          Object.assign(item, route.request().postDataJSON());
          await route.fulfill({ json:item });
        } else return false;
        return true;
      } });
    const p=f.page;
    try {
      await f.input.waitFor();
      const byName = name => p.getByRole('button',{name,exact:true});
      if (!await byName('Навыки').isVisible()) await byName('Открыть список бесед').click();
      await byName('Приложения').click();
      const bounds = dialog => dialog.evaluate(el => [el.clientWidth, el.clientHeight, getComputedStyle(el).borderRadius]);
      const apps = p.getByRole('dialog',{name:'Приложения',exact:true});
      await expect(apps).toBeVisible();
      const dimensions = await bounds(apps);
      await apps.getByRole('button',{name:'Закрыть',exact:true}).click();
      await expect(apps).toHaveCount(0);
      await byName('Навыки').click();
      await expect(p.locator('.sm-card').first()).toBeVisible();
      assert.deepEqual(await bounds(p.getByRole('dialog',{name:'Навыки',exact:true})), dimensions);
      await p.waitForTimeout(600);
      await p.screenshot({path:output+'/skills-'+width+'.png'});
      assert(await p.locator('.sm-scroll:visible').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await byName('Фильтр по теме').click();
      await p.getByRole('menuitem',{name:'Разработка',exact:true}).click();
      await expect(p.getByText('Проектирование API',{exact:true})).toBeVisible();
      await byName('Все темы').click();
      await byName('Добавить').click();
      await p.getByRole('menuitem',{name:'Создать навык'}).click();
      await expect(p.getByLabel('Правила',{exact:true})).toBeVisible();
      await byName('Каталог').click();
      const input=p.getByPlaceholder('Найти навык');
      await input.fill('bt_');
      await expect(p.locator('.sm-card')).toHaveCount(40);
      await input.fill('диагностика ошибок');
      await p.locator('.sm-info').click();
      await byName('Добавить Диагностика ошибок').last().click();
      await expect(p.getByText('Включён',{exact:true})).toBeVisible();
      await byName('Назад к навыкам').click();
      await expect(byName('Назад к навыкам')).toHaveCount(0);
      const toggle=p.getByRole('switch',{name:'Диагностика ошибок'});
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked','false');
      await input.fill('deck');
      await p.getByRole('switch',{name:'Презентации',exact:true}).click();
      await expect(p.getByRole('switch',{name:'Презентации',exact:true})).toHaveAttribute('aria-checked','false');
      await p.getByRole('button',{name:/Мои навыки/}).click();
      await expect(p.getByText('Диагностика ошибок',{exact:true})).toBeVisible();
      await byName('Закрыть навыки').click();
      await expect(p.locator('#market-title')).toHaveCount(0);
    } finally { await f.context.close(); }
  });
  if (process.env.BITTHINK_UI_PRODUCT_PREVIEW_META) {
    const productPreview = JSON.parse(await readFile(process.env.BITTHINK_UI_PRODUCT_PREVIEW_META, 'utf8'));
    for (const width of [390, 1440]) for (const theme of ['dark', 'light']) await test(`product-preview: multi-file simulation opens in canvas ${width} ${theme}`, async () => {
      const f = await fixture({ productPreview, startPath: '/chat?c=chat-a', theme, viewport: { width, height: 1000 }, touch: width < 600 });
      try {
        const frame = f.page.frameLocator('iframe[title="Холст"]');
        await expect(frame.locator('#universe')).toBeVisible();
        await expect.poll(() => frame.locator('#universe').evaluate(canvas => Boolean(canvas.getContext('webgl2')))).toBe(true);
        await frame.locator('#mass').focus();
        await f.page.keyboard.press('ArrowRight');
        await expect(frame.locator('#mass')).toHaveValue('11');
        assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await f.page.screenshot({ path: `${output}/product-preview-${width}-${theme}.png`, animations: 'disabled', fullPage: true });
        await f.page.getByRole('button', { name: 'Закрыть холст', exact: true }).click();
        await f.page.reload();
        await expect(f.page.getByRole('button', { name: 'Открыть холст', exact: true })).toBeVisible();
        await expect(f.page.locator('iframe[title="Холст"]:visible')).toHaveCount(0);
      } finally { await f.context.close(); }
    });
  }
  for (const width of [390, 1440]) for (const theme of ['dark', 'light']) await test(`answer-usage: receipt is readable and persists ${width} ${theme}`, async () => {
    const answerUsage = { version: 1, models: [{ model: 'gpt-6-sol', calls: 2, input: 12500, output: 600, cached: 8000, cache_write: 1000, units: 142000, retained: 0, unknown_tokens: 0, unknown_units: 0 }] };
    const f = await fixture({ viewport: { width, height: 900 }, touch: width < 600, theme, answerUsage, startPath: '/chat?c=chat-a' });
    try {
      await expect(f.page.getByRole('dialog')).toHaveCount(0);
      await expect(f.page.getByText('gpt-6-sol', { exact: true })).toHaveCount(0);
      await expect(f.page.getByRole('menuitem', { name: 'О работе моделей', exact: true })).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Меню ответа', exact: true }).focus();
      await f.page.keyboard.press('Enter');
      await f.page.getByRole('menuitem', { name: 'О работе моделей', exact: true }).click();
      await expect(f.page.getByRole('dialog', { name: 'О работе моделей', exact: true })).toBeVisible();
      await expect(f.page.getByText('gpt-6-sol', { exact: true })).toBeVisible();
      await expect(f.page.getByRole('dialog')).not.toContainText(/ед\./);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await f.page.screenshot({ path: `${output}/answer-usage-${width}-${theme}.png`, animations: 'disabled', fullPage: true });
      await f.page.getByRole('button', { name: 'Закрыть', exact: true }).click();
      await expect(f.page.getByRole('dialog')).toHaveCount(0);
      await f.page.reload();
      await f.page.getByRole('button', { name: 'Меню ответа', exact: true }).focus();
      await f.page.keyboard.press('Enter');
      await f.page.getByRole('menuitem', { name: 'О работе моделей', exact: true }).click();
      await expect(f.page.getByRole('dialog', { name: 'О работе моделей', exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const usageFirst of [true, false]) await test(`answer-usage: inline sources survive metadata order ${usageFirst}`, async () => {
    const usageOnSend = { version: 1, models: [{ model: 'gpt-6-luna', calls: 1, input: 200, output: 30, cached: 0, cache_write: 0, units: 230, retained: 0, unknown_tokens: 0, unknown_units: 0 }] };
    const f = await fixture({ usageOnSend, usageFirst, startPath: '/chat?c=chat-a' });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Проверь источник');
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      await expect.poll(() => f.state.sends.length).toBe(1);
      await expect(f.page.getByRole('button', { name: '1 источник', exact: true }).last()).toBeVisible();
      f.state.finishUsage();
      await expect(f.page.getByRole('button', { name: 'Меню ответа', exact: true })).toHaveCount(1);
    } finally { await f.context.close(); }
  });
  for (const width of [390, 1440]) await test(`sources: preview cited evidence and filter pages actually read ${width}`, async () => {
    const f = await fixture({ startPath: '/chat?c=chat-a', viewport: { width, height: 820 }, touch: width < 600,
      handleRoute: async ({ path, route }) => {
        if (path !== '/conversations/chat-a/history') return false;
        await route.fulfill({ json: { items: [{
          id: 'source-answer', message_id: 104, role: 'assistant',
          content: 'Дата подтверждена [в релизе](https://docs.example.com/release?utm_source=feed). Ещё [каталог](https://catalog.example.org/). [Другая страница](https://docs.example.com/release?page=2).',
          search: [
            { query: 'Заметки к релизу', summary: 'https://docs.example.com/release\nОбщий текст страницы.', evidence_state: 'read', answer_excerpt: 'Релиз опубликован 7 октября.' },
            { query: 'Каталог релизов', summary: 'https://catalog.example.org/\nОписание из поиска.', evidence_state: 'retrieved' },
          ],
        }], has_more: false, before: null } });
        return true;
      },
    });
    try {
      const citation = f.page.getByRole('button', { name: 'Источник: Заметки к релизу' });
      await citation.click();
      const preview = f.page.getByRole('dialog', { name: 'Просмотр источника' });
      await expect(preview.getByText('Релиз опубликован 7 октября.', { exact: true })).toBeVisible();
      await expect(preview.getByRole('link', { name: 'Открыть оригинал' })).toHaveAttribute('href', 'https://docs.example.com/release?utm_source=feed');
      await f.page.keyboard.press('Escape');
      await expect(citation).toBeFocused();
      await f.page.getByRole('button', { name: 'Источник: Каталог релизов' }).click();
      await expect(preview.getByText('Фрагмент из поисковой выдачи')).toBeVisible();
      await f.page.keyboard.press('Escape');
      await expect(f.page.getByRole('link', { name: 'Другая страница' })).toBeVisible();
      await f.page.getByRole('button', { name: '2 источника', exact: true }).last().click();
      const filter = f.page.getByRole('group', { name: 'Фильтр источников' });
      await filter.getByRole('button', { name: 'Прочитанные · 1' }).click();
      await expect(f.page.getByRole('link', { name: 'Заметки к релизу' })).toBeVisible();
      await expect(f.page.getByRole('link', { name: 'Каталог релизов' })).toBeHidden();
      await filter.getByRole('button', { name: 'Все · 2' }).click();
      await expect(f.page.getByRole('link', { name: 'Каталог релизов' })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [320, 390, 913, 1440]) await test(`canvas-chat: first preview opens; closing survives updates ${width}`, async () => {
    const f = await fixture({ startPath: '/chat?c=chat-a', viewport: { width, height: 900 }, touch: width < 600, holdAnswer: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Создай сайт кофейни'); await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      await expect.poll(() => f.state.sends.length).toBe(1);
      await expect(f.page.locator('iframe[title="Холст"]')).toHaveCount(0);
      f.state.emitCanvas('1');
      const frame = f.page.frameLocator('iframe[title="Холст"]');
      await expect(frame.getByRole('heading', { name: 'Свежий результат 1' })).toBeVisible();
      await f.page.getByRole('button', { name: 'Закрыть холст', exact: true }).click();
      await expect(f.input).toBeVisible();
      f.state.emitCanvas('2');
      await expect(f.page.getByRole('button', { name: 'Открыть холст', exact: true })).toBeVisible();
      await expect(f.page.locator('iframe[title="Холст"]:visible')).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Открыть холст', exact: true }).click();
      await expect(frame.getByRole('heading', { name: 'Свежий результат 2' })).toBeVisible();
      assert.equal(f.state.modeSelections?.length || 0, 0);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    } finally { await f.context.close(); }
  });
  for (const width of [320, 1440]) await test(`canvas-chat: closed state survives navigation and reload; a card reopens its own version ${width}`, async () => {
    const f = await studioFixture({ width, legacy: true });
    try {
      const frame = f.page.frameLocator('iframe[title="Холст"]');
      await expect(frame.getByRole('heading', { name: 'Новый заголовок' })).toBeVisible();
      await f.page.getByRole('button', { name: 'Закрыть холст', exact: true }).click();
      await expect(f.page.getByRole('button', { name: 'Режим ответа: Чат', exact: true })).toBeVisible();
      await f.select('Вторая беседа'); await expect(f.page.getByText('Ответ второй беседы.', { exact: true })).toBeVisible();
      await expect(f.page.getByRole('button', { name: 'Открыть холст', exact: true })).toHaveCount(0);
      await f.select('Первая беседа');
      await expect(f.page.getByRole('button', { name: 'Открыть холст', exact: true })).toBeVisible();
      await expect(f.page.locator('iframe[title="Холст"]:visible')).toHaveCount(0);
      await f.page.reload();
      await expect(f.page.getByRole('button', { name: 'Открыть холст canvas-1.html', exact: true })).toBeVisible();
      await expect(f.page.locator('iframe[title="Холст"]:visible')).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Открыть холст canvas-1.html', exact: true }).click();
      await expect(frame.getByRole('heading', { name: 'Первый заголовок' })).toBeVisible();
      await f.page.getByRole('textbox', { name: 'Что изменить в макете?', exact: true }).fill('Тёмный фон');
      await f.page.getByRole('button', { name: 'Применить', exact: true }).click();
      await expect.poll(() => f.state.sends.length).toBe(1);
      assert.equal(f.state.sends[0].canvas_target, '/api/qa/canvas-1');
      assert.equal(f.state.sends[0].model, 'auto');
      assert.match(f.state.sends[0].content, /Измени текущий макет: Тёмный фон/);
    } finally { await f.context.close(); }
  });
  for (const width of [320, 1440]) await test(`canvas-chat: plain images and uploaded HTML do not open a canvas ${width}`, async () => {
    const f = await fixture({ startPath: '/chat?c=chat-a', viewport: { width, height: 900 }, touch: width < 600, imageHistory: true, uploadedHtml: true });
    try {
      await expect(f.input).toBeEnabled();
      await expect(f.page.getByRole('button', { name: 'Открыть изображение: Эскиз', exact: true })).toBeVisible();
      await expect(f.page.locator('iframe[title="Холст"]')).toHaveCount(0);
      await expect(f.page.getByRole('button', { name: 'Открыть холст', exact: true })).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Режим ответа: Чат', exact: true }).click();
      const menu = f.page.getByRole('dialog', { name: 'Выбор режима', exact: true });
      await expect(menu.getByRole('button', { name: /^Студия/ })).toHaveCount(0);
    } finally { await f.context.close(); }
  });
  for (const width of [320, 390, 768, 1440]) for (const theme of ['dark', 'light']) await test(`rich-answer: cards, statuses, copy and safe links ${width} ${theme}`, async () => {
    const title = 'Бюро Север — проект готов к знакомству';
    const card = { title: 'Инструмент для вашей задачи', description: 'Подходит для аккуратной обработки исходных материалов. Начните с пробного файла; окончательный результат зависит от качества исходника.', meta: 'Windows, macOS и Linux', url: 'https://example.com/tool', linkLabel: 'Официальный сайт', badge: 'Мой выбор', image: '/uploads/qa-tool.png' };
    const content = `## ${title}\n\nСобрал страницу инженерного бюро с проектами, рассказом о команде и контактами.\n\n> [!SUCCESS] Проверки проекта\n> Сборка и тесты текущей версии пройдены. Архив приложен ниже.\n\n### Что можно сделать дальше\n\n- [x] Открыть исходники\n- [ ] Добавить свои контакты\n\n> [!WARNING] Перед публикацией\n> В проекте пока демонстрационные контакты. Замените их на настоящие.\n\n\`\`\`bitthink-card\n${JSON.stringify(card)}\n\`\`\`\n\n\`\`\`bitthink-card\n${JSON.stringify({ title: 'Безопасная карточка', description: 'Текст <script>alert(1)</script> остаётся текстом.', url: 'javascript:alert(1)' })}\n\`\`\`\n\n> Обычная цитата сохраняет свой вид.`;
    const filename = 'product-4a28b1505fa545308b96396f.zip';
    const f = await fixture({ theme, model: 'director', startPath: '/chat?c=chat-a', viewport: { width, height: 1000 }, touch: width < 600, handleRoute: async ({ path, route }) => {
      if (path.endsWith('/history') || path.endsWith('/messages')) {
        const items = [{ id: 'rich-question', role: 'user', content: 'Создай страницу инженерного бюро' }, { id: 'rich-answer', role: 'assistant', content, attachment: { name: filename, type: 'generated', status: 'done', size: 575488, url: '/uploads/qa-project.zip' } }];
        await route.fulfill({ json: path.endsWith('/history') ? { items, has_more: false, before: null, has_newer: false } : items }); return true;
      }
    } });
    try {
      await expect(f.page.getByRole('heading', { name: title })).toBeVisible();
      await expect(f.page.locator('[data-answer-callout="success"]')).toContainText('Проверки проекта');
      await expect(f.page.locator('[data-answer-callout="warning"]')).toContainText('демонстрационные контакты');
      await expect(f.page.locator('[data-answer-card]')).toHaveCount(2);
      await expect(f.page.getByRole('checkbox', { name: 'Отметить пункт', checked: true })).toBeVisible();
      await expect(f.page.getByRole('checkbox', { name: 'Отметить пункт', checked: false })).toBeVisible();
      await expect(f.page.getByRole('link', { name: 'Официальный сайт' })).toHaveAttribute('href', card.url);
      assert.equal(await f.page.locator('a[href^="javascript:"]').count(), 0);
      assert.equal(await f.page.locator('script').filter({ hasText: 'alert(1)' }).count(), 0);
      await expect(f.page.locator('[data-attachment-card]')).toContainText('Исходники проекта');
      const download = f.page.getByRole('link', { name: `Скачать ${filename}`, exact: true });
      assert((await download.boundingBox()).height >= 43.9);
      await f.page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.richAnswerCopied = text; } } }));
      const replyRow = f.page.locator('.chat-message-row').filter({ has: f.page.getByRole('heading', { name: title }) });
      await replyRow.getByRole('button', { name: 'Скопировать сообщение', exact: true }).click({ force: true });
      const copied = await f.page.evaluate(() => window.richAnswerCopied);
      assert(copied.includes(card.title) && copied.includes(card.url) && !copied.includes('bitthink-card'));
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `No horizontal page overflow at ${width}`);
      const bounds = await f.page.locator('[data-answer-card], [data-answer-callout], [data-attachment-card]').evaluateAll(items => items.map(item => { const r = item.getBoundingClientRect(); return { x: r.x, right: r.right, scroll: item.scrollWidth, width: item.clientWidth }; }));
      assert(bounds.every(r => r.x >= 0 && r.right <= width + 1 && r.scroll <= r.width + 1), JSON.stringify(bounds));
      await f.page.evaluate(() => document.fonts.ready);
      await f.page.screenshot({ path: `${output}/rich-answer-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
      await f.page.getByRole('heading', { name: title }).scrollIntoViewIfNeeded();
      await f.page.screenshot({ path: `${output}/rich-answer-title-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
    } finally { await f.context.close(); }
  });

  for (const switchChat of [false,true]) await test('rich-answer: queue '+switchChat,async()=>{
    const f=await fixture({holdAnswer:true});
    try{
      await expect(f.input).toBeEnabled();
      await f.input.fill('Начни проверку');await f.input.press('Enter');
      await expect.poll(()=>!!f.state.finishHeldAnswer).toBe(true);
      for(const text of ['Второй вопрос','Третий вопрос']){
        await f.input.fill(text);
        await f.page.getByRole('button',{name:'В очередь',exact:true}).click();
        await expect(f.input).toHaveValue('');
      }
      assert.equal(f.state.sends.length,1);
      if(switchChat){
        await f.select('Вторая беседа');
        await expect(f.page.getByText('Ответ второй беседы.',{exact:true})).toBeVisible();
      }
      f.state.holdAnswer=false;
      f.state.finishHeldAnswer();
      if(switchChat){
        await expect(f.page.getByText('Ответ второй беседы.',{exact:true})).toBeVisible();
        assert.equal(f.state.sends.length,1);
        await f.select('Первая беседа');
      }
      await expect.poll(()=>f.state.sends.map(s=>s.content)).toEqual(['Начни проверку','Второй вопрос','Третий вопрос']);
      assert(f.state.sends.every(s=>s.conversation_id==='chat-a'));
    }finally{await f.context.close();}
  });

  for (const width of [320,1440]) await test('rich-answer: smart input and widgets '+width, async()=>{
    const fence=String.fromCharCode(96).repeat(3);
    const content=[
      {type:'calculator',title:'Расход',left:'Количество',right:'Цена',op:'*',a:3,b:5},
      {type:'diagram',title:'Этапы',items:[{label:'План',detail:'Подготовка'},{label:'Выпуск',detail:'Публикация'}]},
      {type:'chart',title:'Метрики',items:[{label:'Январь',value:8,detail:'Рост продаж'}]},
      {type:'map',title:'Город',items:[{label:'Москва',lat:55.75,lon:37.62}]}
    ].map(d=>fence+'bitthink-widget\n'+JSON.stringify(d)+'\n'+fence).join('\n\n');
    const f=await fixture({startPath:'/chat?c=chat-a',viewport:{width,height:900},handleRoute: async({path,route})=>{
      if(!/\/(history|messages)$/.test(path))return false;
      const items=[{id:'calc',role:'assistant',content}];
      await route.fulfill({json:path.endsWith('/history')?{items,has_more:false,before:null}:items});return true;
    }});
    try{
      const p=f.page;
      await p.getByLabel('Количество',{exact:true}).fill('4');
      await expect(p.locator('output')).toContainText('20');
      await p.getByRole('button',{name:'Выпуск',exact:true}).click();
      await expect(p.getByText('Публикация',{exact:true})).toBeVisible();
      await p.getByText('Январь',{exact:true}).hover();
      await expect(p.getByText('Рост продаж')).toBeVisible();
      await expect(p.locator('img[src*="tile.openstreetmap"]')).toHaveCount(0);
      await p.route('https://tile.openstreetmap.org/**',r=>r.abort());
      await p.getByText('Загрузить карту OpenStreetMap').click();
      await expect(p.getByTitle('Москва',{exact:true})).toBeVisible();
      await p.getByTitle('Москва',{exact:true}).click();
      await p.getByText('Все места',{exact:true}).click();
      await expect(p.getByText(/Часть карты недоступна/)).toBeVisible();
      const input=p.getByRole('textbox',{name:'Сообщение',exact:true});
      await input.fill('/сх');
      await input.press('Enter');
      await expect(input).toHaveValue(/интерактивную схему/);
      await input.fill('@');
      await expect(p.getByRole('group',{name:'Подсказки ввода'}).getByRole('button').first()).toBeVisible();
      await input.press('Escape');
      await input.fill('Сравни две модели');
      await p.getByText(/Сравни в таблице и объясни выбор/).click();
      await expect(input).toHaveValue(/объясни выбор/);
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    }finally{await f.context.close();}
  });

  for (const width of [320, 390, 1440]) await test(`rich-answer: dialogue controls ${width}`, async () => {
    const content = ['Сравнение маршрутов', '', '| Маршрут | Длина | Время |','| --- | ---: | ---: |',
      '| Парк | 5 км | 50 мин |', '| Лес | 7,5 км | 80 мин |','',
      '> [!DETAILS] Как считали', '>', '> По длине тропы.', '', '- [ ] Выбрать маршрут'].join('\n');
    const f = await fixture({ startPath: '/chat?c=chat-a', theme: width === 390 ? 'light' : 'dark',
      viewport: { width, height: 900 }, touch: width < 600,
      handleRoute: async ({ path, route }) => {
        if (!/\/(history|messages)$/.test(path)) return false;
        const items = [{ id: 'walk', role: 'assistant', content }];
        await route.fulfill({ json: path.endsWith('/history') ? { items, has_more: false, before: null } : items });
        return true;
      },
    });
    try {
      const page = f.page;
      await page.getByRole('button', { name: 'Показать диаграмму' }).click();
      const chart = page.getByRole('group', {name:'Диаграмма'});
      await expect(chart).toContainText('7,5 км');
      await chart.getByRole('button', {name:'Время'}).click();
      await expect(chart).toContainText('80 мин');
      await page.locator('summary').filter({hasText:'Как считали'}).click();
      await expect(page.getByText('По длине тропы.')).toBeVisible();
      const box = page.getByRole('checkbox', {name:'Отметить пункт'});
      await box.click();
      await expect(box).toBeChecked();
      await page.screenshot({path:output+'/dialogue-'+width+'.png', animations:'disabled'});
      await page.getByRole('button', { name: 'Показать таблицу' }).click();
      const menu = page.getByRole('button', {name:'Меню ответа'});
      await menu.focus();
      await menu.click();
      await page.getByRole('menuitem', {name:'Проверить в интернете'}).click();
      await expect(f.input).toHaveValue(/^Проверь в интернете/);
      await f.input.fill('');
      await menu.focus();
      await menu.click();
      await page.getByRole('menuitem', {name:'Новый чат с цитатой'}).click();
      await expect(page.getByRole('region', {name:'Выбранный фрагмент'})).toContainText('Сравнение маршрутов');
      await expect(page).toHaveURL(/new=1/);
      await page.getByRole('button',{name:'Убрать цитату'}).click();
      await expect(page.getByRole('region', {name:'Выбранный фрагмент'})).toHaveCount(0);
    } finally { await f.context.close(); }
  });

  for (const width of [320, 390, 1440]) await test(`rich-answer: gallery, summary and interactive choices ${width}`, async () => {
    const content = [
      'Отличный план! 🌿', '',
      '| Маршрут | Длина |', '| --- | ---: |', '| Круг вокруг парка | 5 км |', '',
      '> [!GALLERY] Виды маршрута', '>', '> ![Лесная тропа](/uploads/qa-forest.png)', '>',
      '> ![Горная тропа](/uploads/qa-mountain.png)', '',
      '> [!SUMMARY] Короткий маршрут', '>', '> | Параметр | Значение |', '> | --- | ---: |', '> | Длина | 5 км |', '',
      '> [!POLL] Подберём маршрут', '>', '> **Темп**', '>', '> - Спокойный', '> - Быстрый', '>',
      '> **Дополнительно**', '>', '> - [ ] Показать карту',
    ].join('\n');
    const f = await fixture({ startPath: '/chat?c=chat-a', theme: width === 390 ? 'light' : 'dark',
      viewport: { width, height: 900 }, touch: width < 600,
      handleRoute: async ({ path, route }) => {
        if (!/\/(history|messages)$/.test(path)) return false;
        const items = [{ id: 'rich-route', role: 'assistant', content }];
        await route.fulfill({ json: path.endsWith('/history') ? { items, has_more: false, before: null } : items });
        return true;
      },
    });
    try {
      const gallery = f.page.getByRole('region', { name: 'Виды маршрута' });
      await expect(gallery.locator('figure')).toHaveCount(2);
      await gallery.getByRole('button',{name:'Карусель'}).click();
      await expect(gallery.locator('figure')).toHaveCount(1);
      await gallery.getByRole('button',{name:'Следующее изображение'}).click();
      await gallery.getByRole('button',{name:/2 \/ 2 · Все/}).click();
      await expect(gallery.locator('figure')).toHaveCount(2);
      await expect(gallery.getByText('Лесная тропа', { exact: true })).toBeVisible();
      await expect(f.page.getByRole('columnheader', { name: 'Сортировать: Длина' })).toHaveCSS('text-align', 'right');
      const summary = f.page.locator('[data-answer-callout="summary"]');
      await expect(summary.getByRole('table')).toContainText('5 км');
      await expect(summary.getByRole('textbox', { name: 'Найти в таблице' })).toHaveCount(0);
      const poll = f.page.getByRole('region', { name: 'Подберём маршрут' });
      const apply = poll.getByRole('button', { name: 'Добавить в сообщение' });
      await expect(apply).toBeDisabled();
      const pace = poll.getByRole('radio', { name: 'Спокойный' });
      await pace.focus();
      await f.page.keyboard.press('Space');
      await expect(pace).toBeChecked();
      await poll.getByRole('switch', { name: 'Показать карту' }).check();
      await poll.screenshot({ path: `${output}/rich-answer-poll-${width}.png`, animations: 'disabled' });
      await f.input.fill('У меня есть два часа.');
      await apply.click();
      await expect(f.input).toHaveValue('У меня есть два часа.\n\nПодберём маршрут\nТемп: Спокойный\nПоказать карту: Да');
      assert.equal(f.state.sends.length, 0);
      await expect(poll.getByRole('button', { name: 'Добавлено в сообщение' })).toBeDisabled();
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    } finally { await f.context.close(); }
  });

  for (const width of [390, 1440]) for (const kind of ['audio', 'video']) await test(`media-files: ${kind} opens and plays ${width}`, async () => {
    const name = kind === 'audio' ? 'Оригинальная_звуковая_дорожка.wav' : 'Исходный_ролик_для_проекта.mp4';
    const bytes = await readFile(new URL(`../test-fixtures/${kind === 'audio' ? 'tone.wav' : 'clip.mp4'}`, import.meta.url));
    const f = await fixture({ startPath: '/chat?c=chat-a', viewport: { width, height: 900 }, touch: width < 900, handleRoute: async ({ path, route }) => {
      if (path === '/conversations/chat-a/history') { await route.fulfill({ json: { items: [{ id: 'asset', role: 'user', content: 'Используй этот файл в проекте', attachment: { name, status: 'done', type: kind, url: '/api/qa/media', size: bytes.length } }], has_more: false, has_newer: false, before: null } }); return true; }
      if (path === '/qa/media') { await route.fulfill({ contentType: kind === 'audio' ? 'audio/wav' : 'video/mp4', body: bytes }); return true; }
    } });
    try {
      await expect(f.input).toBeEnabled();
      await reachable(f.page.getByRole('button', { name: `Предпросмотр ${name}`, exact: true }), f.page, 'Open media');
      await f.page.getByRole('button', { name: `Предпросмотр ${name}`, exact: true }).click();
      const player = f.page.locator(kind);
      await expect(player).toBeVisible();
      await expect.poll(() => player.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(1);
      await player.evaluate(async element => { element.muted = true; await element.play(); });
      await expect.poll(() => player.evaluate(element => element.currentTime)).toBeGreaterThan(0);
      await expect.poll(() => player.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth + 1;
      })).toBe(true);
      assert(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const mediaSize = await player.evaluate(element => ({ width: element.getBoundingClientRect().width,
        parentWidth: element.parentElement.getBoundingClientRect().width, style: element.getAttribute('style'),
        cssWidth: getComputedStyle(element).width, flex: getComputedStyle(element).flex }));
      assert(mediaSize.width >= Math.min(280, width - 64), JSON.stringify(mediaSize));
      await f.page.screenshot({ path: `${output}/media-${kind}-${width}.png` });
      await f.page.getByRole('button', { name: 'Закрыть предпросмотр', exact: true }).click();
      await expect(player).toHaveCount(0);
    } finally { await f.context.close(); }
  });
  for (const width of [320, 1440]) await test(`file cards: PDF and DXF actions align ${width}`, async () => {
    const f = await fixture({ startPath: '/chat?c=chat-a', viewport: { width, height: 900 }, touch: width < 600, handleRoute: async ({ path, route }) => {
      if (path !== '/conversations/chat-a/history') return false;
      await route.fulfill({ json: { has_more: false, items: [
        { id: 'file-result', message_id: 12, role: 'assistant', content: 'Файлы готовы.', attachment: { files: [
          { name: 'UPND-1000-redraw.pdf', type: 'generated', url: '/uploads/sample.pdf', status: 'done', size: 148480 },
          { name: 'UPND-1000-redraw.dxf', type: 'generated', url: '/uploads/sample.dxf', status: 'done', size: 560128 },
        ] } },
      ] } });
      return true;
    } });
    try {
      const cards = f.page.locator('[data-attachment-card]');
      await expect(cards).toHaveCount(2);
      const layout = await cards.evaluateAll(elements => elements.map(card => {
        const title = card.querySelector('[title^="UPND-1000"]');
        const revise = [...card.querySelectorAll('button')].find(button => button.textContent === 'Попросить правку');
        const primary = card.querySelector('[aria-label^="Предпросмотр"], [aria-label="Скачать UPND-1000-redraw.dxf"]');
        const badge = [...card.querySelectorAll('span')].find(span => span.textContent === 'Готово' && span.querySelector('svg'));
        const x = node => node.getBoundingClientRect().x - card.getBoundingClientRect().x;
        return { title: x(title), revise: x(revise), primary: x(primary), badge: x(badge), width: card.clientWidth, scroll: card.scrollWidth };
      }));
      for (const card of layout) {
        assert(Math.abs(card.title - card.revise) < 1, JSON.stringify(card));
        assert(card.scroll <= card.width + 1, JSON.stringify(card));
      }
      assert(Math.abs(layout[0].primary - layout[1].primary) < 1, JSON.stringify(layout));
      assert(Math.abs(layout[0].badge - layout[1].badge) < 1, JSON.stringify(layout));
      await f.page.screenshot({ path: `${output}/chat-results-${width}.png` });
    } finally { await f.context.close(); }
  });
  for (const width of [320, 390, 1440]) await test(`mobile-open: orchestrator result has separate open/download actions for HTML and Excel ${width}`, async () => {
    const htmlName = 'Север_демонстрационный_кейс.html';
    const sheetName = 'Отчёт_кофейни_Север.xlsx';
    let binaryDownloads = 0;
    const downloadServer = createServer((request, response) => { binaryDownloads++; response.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename=Report.xlsx' }); response.end('test workbook'); });
    await new Promise(resolve => downloadServer.listen(0, '127.0.0.1', resolve));
    const downloadUrl = `http://127.0.0.1:${downloadServer.address().port}/report.xlsx`;
    const f = await fixture({ model: 'director', viewport: { width, height: 900 }, touch: width < 600, handleRoute: async ({ path, route, state }) => {
      if (path === '/conversations/chat-a/history') { await route.fulfill({ json: { items: [{ id: 'results', role: 'assistant', content: 'Результаты готовы.', attachment: { files: [{ name: htmlName, status: 'done', type: 'generated', url: '/api/qa/html' }, { name: sheetName, status: 'done', type: 'generated', size: 7000, url: downloadUrl }] } }], has_more: false } }); return true; }
      if (path === '/qa/html') { await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:18px/1.5 system-ui;color:#122024;background:#fff}main{padding:16px}h1{font-size:26px}button{min-height:48px;font:inherit;padding:8px 16px}</style></head><body><main><h1>Результат проекта</h1><p>Интерактивный результат открыт внутри чата.</p><button onclick="document.getElementById(\'details\').hidden=false">Показать детали</button><p id="details" hidden>Детали доступны</p></main></body></html>' }); return true; }
      if (path.endsWith('/files/preview')) {
        const filename = new URL(route.request().url()).searchParams.get('filename');
        assert.equal(filename, sheetName, 'HTML opens in the canvas without the office conversion endpoint');
        await route.fulfill({ json: { download_url: '/qa/xlsx', viewer: { server: '/api/qa-cell', config: { documentType: 'cell', editorConfig: { mode: 'view' } } } } }); return true;
      }
      if (path === '/qa-cell/web-apps/apps/api/documents/api.js') { await route.fulfill({ contentType: 'application/javascript', body: `window.DocsAPI={DocEditor:class{constructor(id,c){let f=document.createElement('iframe');f.title='Проверка Excel';f.style='width:100%;height:100%;border:0';f.srcdoc='<h1>Отчёт кофейни</h1>';document.getElementById(id).appendChild(f);this.f=f;setTimeout(()=>c.events.onDocumentReady(),10)}destroyEditor(){this.f.remove()}}}` }); return true; }
      if (path === '/qa/xlsx') { state.originalDownloads = (state.originalDownloads || 0) + 1; await route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', headers: { 'Content-Disposition': 'attachment; filename="Report.xlsx"' }, body: 'test workbook' }); return true; }
    } });
    try {
      await expect(f.page.frameLocator('iframe[title="Холст"]').getByRole('heading', { name: 'Результат проекта' })).toBeVisible();
      await f.page.getByRole('button', { name: 'Закрыть холст', exact: true }).click();
      await expect(f.input).toBeEnabled(); await f.input.fill('Продолжить работу');
      for (const name of [htmlName, sheetName]) {
        const open = f.page.getByRole('button', { name: `${name === htmlName ? 'Открыть холст' : 'Предпросмотр'} ${name}`, exact: true });
        const download = f.page.getByRole('link', { name: `Скачать ${name}`, exact: true });
        await expect(open).toHaveText(name === htmlName ? 'Открыть холст' : 'Открыть'); await expect(download).toHaveAttribute('aria-label', `Скачать ${name}`);
        const card = open.locator('xpath=ancestor::*[@data-attachment-card]');
        assert((await card.boundingBox()).height <= (width < 600 ? 120 : 82), 'Ready file cards must remain compact even with wrapped names');
        const a = await open.boundingBox(); const b = await download.boundingBox();
        assert(a.height >= 43.9 && b.height >= 43.9 && a.x + a.width <= b.x + 1 && b.x + b.width <= width + 1, JSON.stringify({ open: a, download: b }));
        if (width < 600) {
          const title = await card.locator('[title]').first().boundingBox();
          assert(title.y + title.height <= a.y + 1, 'File actions must not reduce title width on narrow screens');
        }
      }
      await f.page.screenshot({ path: `${output}/result-actions-${width}.png` });
      await f.page.getByRole('button', { name: `Открыть холст ${htmlName}`, exact: true }).click();
      await expect.poll(async () => { const r = await f.page.getByRole('region', { name: 'Холст', exact: true }).boundingBox(); return r.x + r.width; }).toBeLessThanOrEqual(width + 1);
      const canvas = f.page.frameLocator('iframe[title="Холст"]');
      await expect(canvas.getByRole('heading', { name: 'Результат проекта' })).toBeVisible();
      assert.equal(await f.page.locator('iframe[title="Холст"]').getAttribute('sandbox'), 'allow-scripts allow-downloads');
      await canvas.getByRole('button', { name: 'Показать детали' }).click();
      await expect(canvas.getByText('Детали доступны')).toBeVisible();
      await f.page.getByRole('button', { name: 'Закрыть холст' }).click();
      await expect(f.input).toHaveValue('Продолжить работу');
      await f.page.getByRole('button', { name: `Предпросмотр ${sheetName}`, exact: true }).click();
      await expect(f.page.frameLocator('iframe[title="Проверка Excel"]').getByRole('heading')).toBeVisible();
      assert.equal(binaryDownloads, 0, 'Opening the workbook never downloads its original');
      await f.page.getByRole('button', { name: 'Закрыть предпросмотр' }).click();
      const pending = f.page.waitForEvent('download');
      await f.page.getByRole('link', { name: `Скачать ${sheetName}`, exact: true }).click();
      const download = await pending; assert(download.suggestedFilename().endsWith('.xlsx')); await download.path();
      assert.equal(binaryDownloads, 1);
      if (width === 390) {
        f.state.emitCanvas();
        await f.page.getByRole('button', { name: 'Открыть холст Свежий.html', exact: true }).click();
        await expect(f.page.frameLocator('iframe[title="Холст"]').getByRole('heading', { name: 'Свежий результат' })).toBeVisible();
        await f.page.getByRole('button', { name: 'Закрыть холст' }).click();
      }
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    } finally { await f.context.close(); await new Promise(resolve => downloadServer.close(resolve)); }
  });
  for (const width of [320, 390, 1440]) for (const theme of ['dark', 'light']) await test(`docx-reader: mobile reading and desktop original, font, tables and return ${width} ${theme}`, async () => {
    const reader = { blocks: [
      { type: 'paragraph', heading: 1, content: [{ text: 'Условия сотрудничества' }] },
      { type: 'paragraph', content: [{ text: 'Документ удобно читать на телефоне. ' }, { text: 'Оплата 150 000 ₽', bold: true }, { text: ' — в течение 10 дней после подписания.' }] },
      { type: 'paragraph', list: { label: '1.', level: 0 }, content: [{ text: 'Согласуйте состав работ и сроки.' }] },
      { type: 'paragraph', list: { label: '2.', level: 0 }, content: [{ text: 'Подтвердите итоговые условия.' }] },
      { type: 'table', rows: [{ header: true, cells: ['Услуга', 'Срок', 'Стоимость'].map(text => ({ span: 1, blocks: [{ type: 'paragraph', content: [{ text }] }] })) }, { header: false, cells: ['Подготовка документов', '10 рабочих дней', '150 000 ₽'].map(text => ({ span: 1, blocks: [{ type: 'paragraph', content: [{ text }] }] })) }] },
      ...Array.from({ length: 30 }, (_, i) => ({ type: 'paragraph', content: [{ text: `Пункт ${i + 1}. Стороны согласовывают изменения в письменном виде. Документ сохраняет все условия сотрудничества и порядок приёмки результатов.` }] })),
    ], warnings: [] };
    const f = await fixture({ viewport: { width, height: width < 600 ? 667 : 900 }, touch: width < 600, theme, handleRoute: async ({ path, route, state }) => {
      if (path === '/conversations/chat-a/history') { await route.fulfill({ json: { items: [{ id: 'word', role: 'assistant', content: 'Документ готов', attachment: { name: 'Условия.docx', type: 'generated', status: 'done', url: '/api/qa/report' } }], has_more: false } }); return true; }
      if (path.endsWith('/files/preview')) {
        const reading = new URL(route.request().url()).searchParams.get('reading') === 'true';
        (state.wordModes ||= []).push(reading ? 'read' : 'original');
        await route.fulfill({ json: reading ? { reader, download_url: '/qa/report' } : { viewer: { server: '/api/qa-word', config: { documentType: 'word', document: { permissions: { edit: false } }, editorConfig: { mode: 'view' } } }, download_url: '/qa/report' } }); return true;
      }
      if (path === '/qa-word/web-apps/apps/api/documents/api.js') {
        await route.fulfill({ contentType: 'application/javascript', body: `window.DocsAPI={DocEditor:class {constructor(id,c){window.auditWordMode=c.editorConfig.mode; const f=document.createElement('iframe');f.title='Оригинал Word';f.style='width:100%;height:100%;border:0';f.srcdoc='<h1>Оригинал документа</h1>';document.getElementById(id).appendChild(f);this.f=f;setTimeout(()=>c.events.onDocumentReady(),20);}destroyEditor(){this.f.remove();}}};` }); return true;
      }
    } });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Продолжить после чтения');
      await f.page.getByRole('button', { name: 'Предпросмотр Условия.docx', exact: true }).click();
      assert.equal(f.state.wordModes[0], width < 900 ? 'read' : 'original');
      if (width >= 900) {
        await expect(f.page.getByRole('region', { name: 'Просмотр документа', exact: true })).toBeVisible();
        await expect(f.page.frameLocator('iframe[title="Оригинал Word"]').getByRole('heading')).toBeVisible();
        assert.equal(await f.page.evaluate(() => window.auditWordMode), 'view');
        await f.page.getByRole('button', { name: 'Чтение', exact: true }).click();
      }
      const reading = f.page.getByRole('region', { name: 'Чтение документа', exact: true });
      await expect(reading.getByRole('heading', { name: 'Условия сотрудничества' })).toBeVisible();
      await expect.poll(async () => { const r = await f.page.getByRole('region', { name: 'Предпросмотр документа', exact: true }).boundingBox(); return r.x + r.width; }).toBeLessThanOrEqual(width + 1);
      await f.page.screenshot({ path: `${output}/docx-reading-${width}-${theme}.png` });
      const article = reading.getByRole('article'); await expect(article).toHaveCSS('font-size', '18px');
      for (let i = 0; i < 3; i++) await reading.getByRole('button', { name: 'Увеличить текст' }).click();
      await expect(article).toHaveCSS('font-size', '24px');
      await expect(reading.getByRole('button', { name: 'Увеличить текст' })).toBeDisabled();
      const table = reading.getByRole('region', { name: 'Таблица документа — прокрутка по горизонтали' });
      if (width < 600) {
        assert(await table.evaluate(n => n.scrollWidth > n.clientWidth));
        await table.evaluate(n => { n.scrollLeft = 140; });
        assert(await table.evaluate(n => n.scrollLeft > 0));
      }
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await article.evaluate(n => { n.parentElement.scrollTop = 350; n.parentElement.dispatchEvent(new Event('scroll', { bubbles: true })); });
      await f.page.getByRole('button', { name: 'Оригинал', exact: true }).click();
      await expect(f.page.frameLocator('iframe[title="Оригинал Word"]').getByRole('heading')).toBeVisible();
      await f.page.getByRole('button', { name: 'Чтение', exact: true }).click();
      await expect(article).toHaveCSS('font-size', '24px');
      await expect.poll(() => article.evaluate(n => n.parentElement.scrollTop)).toBeGreaterThanOrEqual(340);
      await f.page.getByRole('button', { name: 'Закрыть предпросмотр' }).click();
      await expect(f.input).toHaveValue('Продолжить после чтения');
    } finally { await f.context.close(); }
  });
  for (const width of [320, 390, 1440]) await test(`spreadsheet: native read-only viewer, retry and close ${width}`, async () => {
    const f = await fixture({ viewport: { width, height: 900 }, touch: width < 600, officeFail: width === 390, handleRoute: async ({ path, route, state }) => {
      if (path === '/conversations/chat-a/history') { await route.fulfill({ json: { items: [{ id: 'sheet', role: 'assistant', content: 'Таблица готова', attachment: { name: 'Отчёт.xlsx', type: 'generated', status: 'done', url: '/api/qa/report' } }], has_more: false } }); return true; }
      if (path.endsWith('/files/preview')) {
        const params = new URL(route.request().url()).searchParams;
        assert.equal(params.get('native'), 'true');
        assert.equal(params.has('page'), false, 'Native workbook must not request printed pages');
        await route.fulfill({ json: { download_url: '/qa/report', viewer: { server: '/api/qa-office', config: { documentType: 'cell', type: width < 900 ? 'mobile' : 'desktop', document: { permissions: { edit: false } }, editorConfig: { mode: 'view' } } } } }); return true;
      }
      if (path === '/qa-office/web-apps/apps/api/documents/api.js') {
        if (state.officeFail) { state.officeFail = false; await route.abort(); return true; }
        await route.fulfill({ contentType: 'application/javascript', body: `window.DocsAPI={DocEditor:class { constructor(id,config) {window.auditOfficeConfig=config; const host=document.getElementById(id); const frame=document.createElement('iframe');frame.title='Книга Excel';frame.style='width:100%;height:100%;border:0';frame.srcdoc='<h1>Отчёт кофейни</h1><table><tr><th>Месяц</th><th>Выручка, ₽</th></tr><tr><td>Август</td><td>480000 ₽</td></tr></table>';host.appendChild(frame);this.frame=frame;setTimeout(()=>config.events.onDocumentReady(),20);}destroyEditor(){window.auditOfficeDestroyed=true;this.frame.remove();}}};` }); return true;
      }
    } });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Не потерять черновик');
      await f.page.getByRole('button', { name: 'Предпросмотр Отчёт.xlsx', exact: true }).click();
      const viewer = f.page.getByRole('region', { name: 'Просмотр таблицы', exact: true });
      if (width === 390) { await expect(viewer.getByText('Не удалось открыть таблицу.', { exact: false })).toBeVisible(); await viewer.getByRole('button', { name: 'Повторить', exact: true }).click(); }
      await expect(f.page.frameLocator('iframe[title="Книга Excel"]').getByRole('heading', { name: 'Отчёт кофейни' })).toBeVisible();
      await expect(viewer.getByRole('status')).toHaveCount(0);
      assert.equal(await f.page.evaluate(() => window.auditOfficeConfig.editorConfig.mode), 'view');
      assert.equal(await f.page.evaluate(() => window.auditOfficeConfig.document.permissions.edit), false);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await f.page.getByRole('button', { name: 'Закрыть предпросмотр' }).click();
      await expect(f.input).toHaveValue('Не потерять черновик');
      assert.equal(await f.page.evaluate(() => window.auditOfficeDestroyed), true);
    } finally { await f.context.close(); }
  });
  for (const width of [320, 390, 768, 1440]) for (const theme of ['dark', 'light']) await test(`library: layout, filters, images and pinned document ${width} ${theme}`, async () => {
    const long = 'Очень_длинное_название_договора_с_приложениями_'.repeat(5) + '.docx';
    const imageName = 'Эскиз_фасада_' + 'длинное_название_'.repeat(8) + '.png';
    const items = [
      { name: long, kind: 'generated', conversation_id: 'chat-b', conversation_title: 'Название беседы '.repeat(30) },
      { name: imageName, kind: 'image', download_url: '/qa/image' },
      { name: 'Повреждённая.png', kind: 'image', download_url: '/qa/broken' },
      { name: 'Бюджет.xlsx' }, { name: 'Презентация.pptx' }, { name: 'Архив.zip' },
      ...Array.from({ length: 25 }, (_, i) => ({ name: `Материалы ${i}.pdf` })),
    ].map(item => ({ kind: 'document', conversation_id: 'chat-a', uploaded_at: new Date().toISOString(), version: 1, editable: false, ...item }));
    const f = await fixture({ viewport: { width, height: width < 600 ? 667 : 900 }, touch: width < 600, theme, handleRoute: async ({ path, route, state }) => {
      if (path === '/conversations/library' || path === '/conversations/chat-a/files') {
        if (state.libraryError) await route.fulfill({ status: 503, json: { detail: 'Библиотека временно недоступна' } });
        else await route.fulfill({ json: state.empty ? [] : items });
        return true;
      }
      if (path === '/qa/image') { await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#b7d3db"/><text x="80" y="220" font-size="70">Эскиз фасада</text></svg>' }); return true; }
      if (path === '/qa/broken') { await route.fulfill({ status: 404, body: '' }); return true; }
      if (path.endsWith('/files/preview')) {
        (state.previewChats ||= []).push(path.split('/')[2]);
        const page = new URL(route.request().url()).searchParams.get('page');
        if (page) await route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1273"><rect width="900" height="1273" fill="white"/><text x="40" y="100" font-size="36">Страница ${page}</text></svg>` });
        else await route.fulfill({ json: { pages: state.manyPages ? 1000000 : 2, download_url: '/qa/download' } });
        return true;
      }
    } });
    try {
      await expect(f.input).toBeEnabled();
      if (!await f.page.getByRole('button', { name: 'Библиотека', exact: true }).isVisible()) await f.page.getByRole('button', { name: 'Открыть список бесед' }).click();
      await f.page.getByRole('button', { name: 'Библиотека', exact: true }).click();
      const library = f.page.getByRole('dialog',{name:'Библиотека',exact:true});
      await expect(library.getByRole('button', { name: new RegExp('^Очень_длинное') })).toBeVisible();
      await expect.poll(async () => { const r = await library.boundingBox(); return r.x + r.width; }).toBeLessThanOrEqual(width + 1);
      await library.evaluate(async el=>{await Promise.allSettled(el.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished))});
      await f.page.screenshot({ path: `${output}/library-${width}-${theme}.png` });
      const bounds = await library.boundingBox();
      assert(bounds.x >= -1 && bounds.x + bounds.width <= width + 1);
      const categories = library.getByRole('group', { name: 'Категории файлов' });
      const checkCategories = async () => {
        const layout = await categories.evaluate(group => {
          const container = group.getBoundingClientRect();
          return { left: container.left, right: container.right, top: container.top, bottom: container.bottom, width: group.clientWidth, contentWidth: group.scrollWidth,
            buttons: [...group.querySelectorAll('button')].map(button => { const r = button.getBoundingClientRect(); return { name: button.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: button.clientWidth, contentWidth: button.scrollWidth }; }) };
        });
        assert.equal(layout.buttons.length, 6);
        assert(layout.contentWidth <= layout.width, 'Categories must not require hidden horizontal scrolling');
        for (const button of layout.buttons) {
          assert(button.left >= layout.left + 3 && button.right <= layout.right - 3 && button.top >= layout.top + 3 && button.bottom <= layout.bottom - 3, `Category and focus ring must fit: ${JSON.stringify(button)}`);
          assert(button.contentWidth <= button.width, `Category label must fit: ${button.name}`);
        }
      };
      await checkCategories();
      await expect(library.getByRole('button', { name: /^Очень_длинное/ }).getByText('Предпросмотр', { exact: true })).toBeVisible();
      // Text may truncate; rows and independent action targets must never overlap.
      const row = library.getByRole('listitem').first();
      const boxes = await row.getByRole('button').evaluateAll(nodes => nodes.map(n => { const r = n.getBoundingClientRect(); return { x: r.x, right: r.right }; }));
      assert(boxes[0].right <= boxes[1].x + 1);
      const search = library.getByRole('textbox', { name: 'Поиск по файлам' });
      await search.fill('ничего-подобного');
      await expect(library.getByText('Ничего не нашлось')).toBeVisible();
      await library.getByRole('button',{name:'Сбросить фильтры'}).click();
      await expect(search).toHaveValue('');
      await library.getByRole('button', { name: 'Картинки', exact: true }).click();
      await library.getByRole('button', { name: 'Картинки', exact: true }).focus();
      await checkCategories();
      await expect(library.getByRole('listitem')).toHaveCount(2);
      await f.page.screenshot({ path: `${output}/library-images-${width}-${theme}.png` });
      await library.getByRole('button', { name: imageName, exact: true }).getByText('Предпросмотр', { exact: true }).click();
      const photo = f.page.getByRole('dialog');
      await expect(photo.getByRole('img', { name: imageName, exact: true })).toBeVisible();
      await expect.poll(() => photo.evaluate(n => { let opacity = 1; for (let el = n; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity); return opacity; })).toBe(1);
      await f.page.screenshot({ path: `${output}/library-photo-${width}-${theme}.png` });
      await photo.getByRole('button', { name: 'Закрыть картинку' }).click();
      await expect(library.getByRole('textbox', { name: 'Поиск по файлам' })).toBeVisible();
      await library.getByRole('button', { name: 'Повреждённая.png', exact: true }).click();
      await expect(photo.getByText('Не удалось загрузить картинку.', { exact: false })).toBeVisible();
      await photo.getByRole('button', { name: 'Повторить' }).click();
      await expect(photo.getByText('Не удалось загрузить картинку.', { exact: false })).toBeVisible();
      await photo.getByRole('button', { name: 'Закрыть картинку' }).click();
      await library.getByRole('button', { name: 'Все', exact: true }).click();
      await library.getByRole('button', { name: /^Действия с Очень_длинное/ }).click();
      f.state.manyPages = true;
      await f.page.getByRole('menuitem', { name: 'Предпросмотр', exact: true }).click();
      const preview = f.page.getByRole('region', { name: 'Предпросмотр документа' });
      await expect(preview.getByRole('img', { name: /^Страница/ })).toBeVisible();
      assert(f.state.previewChats.every(id => id === 'chat-b'), 'Library preview stays bound to the original conversation');
      await preview.getByRole('button', { name: 'Следующая страница' }).click();
      await expect(preview.getByRole('img', { name: /^Страница/ })).toHaveAttribute('alt', `Страница 2 документа ${long}`);
      for (let i = 0; i < 4; i++) await preview.getByRole('button', { name: 'Увеличить страницу', exact: true }).click();
      await expect(preview.getByRole('button', { name: 'Увеличить страницу', exact: true })).toBeDisabled();
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await preview.getByRole('button', { name: 'Подогнать страницу по ширине' }).click();
      await f.page.screenshot({ path: `${output}/library-preview-${width}-${theme}.png` });
      const controls = await preview.getByRole('button').evaluateAll(nodes => nodes.filter(n => !n.disabled).map(n => { const r = n.getBoundingClientRect(); return { label: n.getAttribute('aria-label'), left: r.left, right: r.right, bottom: r.bottom }; }));
      assert(controls.every(r => r.left >= -1 && r.right <= width + 1 && r.bottom <= (width < 600 ? 667 : 900) + 1), JSON.stringify(controls));
      await preview.getByRole('button', { name: 'Закрыть предпросмотр' }).click();
      await expect(f.input).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('results: exact edit target, preserved version, project search and return', async () => {
    const original = { message_id: 102, version: 1, name: 'Отчёт.xlsx', size: 200, uploaded_at: '2026-11-21', download_url: '/conversations/chat-a/files/result-download?message_id=102&name=old&t=fixture' };
    const revised = { ...original, message_id: 104, version: 2, name: 'Отчёт без суммы.xlsx', download_url: '/conversations/chat-a/files/result-download?message_id=104&name=new&t=fixture' };
    let acceptRevision;
    const revisionReceipt = new Promise(resolve => { acceptRevision = resolve; });
    const f = await fixture({ resultJourney: true, viewport: { width: 390, height: 844 }, touch: true, startPath: '/chat?c=chat-a',
      handleRoute: async ({ path, method, route, state, history }) => {
        if (path === '/conversations/chat-a/files/result-versions') await route.fulfill({ json: state.revised ? [revised, original] : [original] });
        else if (path === '/conversations/chat-a/files/result-download') {
          const id = new URL(route.request().url()).searchParams.get('message_id');
          (state.downloadedVersions ||= []).push(id);
          await route.fulfill({ contentType: 'application/octet-stream', body: 'fixture workbook version ' + id });
        } else if (path === '/computer/tasks' && method === 'POST') {
          state.revisionPrompt = route.request().postDataJSON().prompt;
          await revisionReceipt;
          state.revised = true;
          history['chat-a'].push({ id: 'new-table', message_id: 104, role: 'assistant', content: 'Колонка удалена.', attachment: {
            name: revised.name, status: 'done', type: 'generated', url: '/uploads/new.xlsx',
          } });
          await route.fulfill({ json: { id: 'task-done', status: 'completed', conversation_id: 'chat-a', prompt: state.revisionPrompt } });
        } else if (path === '/conversations/library') await route.fulfill({ json: [{
          ...revised, kind: 'generated', generated: true, conversation_id: 'chat-a', project_name: 'Проект Склад', request_id: 101,
        }] });
        else return false;
        return true;
      }
    });
    try {
      await f.page.getByRole('button', { name: 'Попросить правку', exact: true }).click();
      const edit = f.page.getByRole('dialog', { name: 'Попросить правку' });
      await edit.getByRole('textbox', { name: 'Что изменить?' }).fill('Убери последний столбец');
      await edit.getByRole('button', { name: 'Отправить правку' }).click();
      await expect.poll(() => f.state.revisionPrompt).toContain('Убери последний столбец');
      assert.match(f.state.revisionPrompt, /^Правка результата #102: "Отчёт.xlsx"/);
      assert.deepEqual(f.state.downloadedVersions, ['102']);
      assert.deepEqual(f.state.uploads, ['исходник-102-Отчёт.xlsx']);
      await edit.getByRole('button', { name: 'Закрыть', exact: true }).click();
      await expect(edit).toBeHidden();
      acceptRevision();
      await expect.poll(() => f.state.revised).toBe(true);
      await f.page.reload();
      await f.page.getByRole('button', { name: 'Версии', exact: true }).last().click();
      const versions = f.page.getByRole('dialog', { name: 'Версии результата' });
      await expect(versions.getByRole('link', { name: 'Скачать версию 1' })).toHaveAttribute('href', /message_id=102/);
      await expect(versions.getByRole('link', { name: 'Скачать версию 2' })).toHaveAttribute('href', /message_id=104/);
      await versions.getByRole('button', { name: 'Закрыть', exact: true }).click();
      await f.page.goto(base + '/chat?new=1');
      await expect(f.page.getByRole('region', { name: 'Продолжить работу' }).getByText(revised.name)).toBeVisible();
      await f.page.goto(base + '/chat?library=1');
      await f.page.getByRole('button', { name: 'Готовые результаты' }).click();
      await f.page.getByRole('textbox', { name: 'Поиск по файлам' }).fill('Проект Склад');
      const library = f.page.getByRole('dialog', { name: 'Библиотека', exact: true });
      await expect(library.getByText(revised.name, { exact: true })).toBeVisible();
      await library.getByRole('combobox', { name: 'Проект', exact: true }).click();
      await f.page.getByRole('option', { name: 'Проект Склад' }).click();
      await expect(library.getByText('Последняя версия · 2', { exact: true })).toBeVisible();
      await library.getByRole('button', { name: /Действия с Отчёт без суммы/ }).first().click();
      await f.page.getByRole('menuitem', { name: 'Перейти в беседу' }).click();
      await expect(f.page).toHaveURL(/m=104/);
      await f.page.goto(base + '/chat?library=1');
      await library.getByRole('button', { name: /Действия с Отчёт без суммы/ }).first().click();
      await f.page.getByRole('menuitem', { name: 'К исходному запросу' }).click();
      await expect(f.page).toHaveURL(/m=101/);
    } finally { acceptRevision(); await f.context.close(); }
  });
  await test('results: image revision dismisses the dialog while generation continues', async () => {
    let finishRevision;
    const generation = new Promise(resolve => { finishRevision = resolve; });
    const version = { message_id: 102, version: 1, name: 'Эскиз.png', size: 200, uploaded_at: '2026-11-21',
      download_url: '/conversations/chat-a/files/result-download?message_id=102', image_url: '/uploads/audit-source.png' };
    const f = await fixture({ resultJourney: true, handleRoute: async ({ path, route, state, history }) => {
      if (path === '/conversations/chat-a/history') {
        history['chat-a'][1].attachment = { name: version.name, type: 'image', status: 'done', url: version.image_url };
        return false;
      }
      if (path === '/conversations/chat-a/files/result-versions') await route.fulfill({ json: [version] });
      else if (path === '/media/images/generate') {
        state.imageRevision = route.request().postDataJSON();
        await generation;
        history['chat-a'].push({ id: 'revised-image', role: 'assistant', content: '![Исправленный эскиз](/uploads/audit-edited.png)' });
        await route.fulfill({ json: { kind: 'edit', url: '/uploads/audit-edited.png', message: { id: 'revised-image' } } });
      } else return false;
      return true;
    } });
    try {
      await f.page.getByRole('button', { name: 'Попросить правку', exact: true }).click();
      const edit = f.page.getByRole('dialog', { name: 'Попросить правку' });
      await edit.getByRole('textbox', { name: 'Что изменить?' }).fill('Убери оранжевые артефакты');
      await edit.getByRole('button', { name: 'Отправить правку' }).click();
      await expect.poll(() => f.state.imageRevision?.source_urls).toEqual([version.image_url]);
      await expect(edit).toBeHidden();
      await expect(f.page.getByRole('button', { name: 'Остановить генерацию', exact: true })).toBeVisible();
      finishRevision();
      await expect(f.page.getByRole('button', { name: /Открыть изображение: (?:Исправленный эскиз|Отредактированное изображение)/ })).toBeVisible();
    } finally { finishRevision(); await f.context.close(); }
  });
  await test('navigation-release: pinned chats persist and the account menu opens completed tasks', async () => {
    const f = await fixture({ handleRoute: async ({ path, method, route, state }) => {
      if (path === '/computer/tasks' && method === 'GET') await route.fulfill({ json: [
        { id: 'blocked', status: 'blocked', title: 'Проверь документы', error: 'Достигнут лимит', conversation_id: 'chat-a' },
        { id: 'finished', status: 'completed', title: 'Собери отчёт', conversation_id: 'chat-b' },
        { id: 'broken', status: 'failed', title: 'Сравни счета', conversation_id: 'chat-a' },
      ] });
      else if (path === '/computer/tasks/broken/resume') { state.retried = true; await route.fulfill({ json: { status: 'queued' } }); }
      else return false;
      return true;
    } });
    try {
      const sidebar = f.page.getByRole('navigation', { name: 'Беседы и проекты' });
      const row = sidebar.getByRole('button', { name: 'Действия с беседой Вторая беседа', exact: true });
      await sidebar.getByRole('button', { name: 'Открыть беседу Вторая беседа', exact: true }).hover();
      await row.click();
      await f.page.getByRole('menuitem', { name: 'Закрепить', exact: true }).click();
      const pinned = sidebar.getByRole('region', { name: 'Закреплённые беседы' });
      await expect(pinned.getByRole('button', { name: 'Открыть беседу Вторая беседа' })).toBeVisible();
      await f.page.reload();
      await expect(pinned.getByRole('button', { name: 'Открыть беседу Вторая беседа' })).toBeVisible();
      await expect(sidebar.getByRole('button', { name: /^Задачи(?:,|$)/ })).toHaveCount(0);
      await sidebar.getByRole('button', { name: 'Аккаунт', exact: true }).click();
      await f.page.getByRole('menuitem', { name: 'Поручения', exact: true }).click();
      await expect(f.page.getByText('Нужно проверить лимит', { exact: true })).toBeVisible();
      await f.page.screenshot({ path: `${output}/navigation-cloud-tasks.png`, animations: 'disabled' });
      await f.page.getByRole('button', { name: 'Повторить', exact: true }).click();
      await expect.poll(() => f.state.retried).toBe(true);
      await f.page.getByRole('button', { name: 'Открыть результат', exact: true }).click();
      await expect(f.page).toHaveURL(/c=chat-b/);
      await sidebar.getByRole('button', { name: 'Открыть беседу Вторая беседа', exact: true }).hover();
      await row.click();
      await f.page.getByRole('menuitem', { name: 'Открепить', exact: true }).click();
      await expect(pinned).toHaveCount(0);
    } finally { await f.context.close(); }
  });
  await test('navigation-release: a task with a visible clarification opens the question', async () => {
    const f = await fixture({ clarify: true, handleRoute: async ({ path, method, route }) => {
      if (path !== '/computer/tasks' || method !== 'GET') return false;
      await route.fulfill({ json: [{ id: 'question', status: 'completed', title: 'Собери отчёт', conversation_id: 'chat-a' }] });
      return true;
    } });
    try {
      await expect(f.page.getByText('Какой формат результата нужен?', { exact: true })).toBeVisible();
      await f.page.getByRole('navigation', { name: 'Беседы и проекты' }).getByRole('button', { name: 'Аккаунт', exact: true }).click();
      await f.page.getByRole('menuitem', { name: 'Поручения', exact: true }).click();
      await f.page.getByRole('button', { name: 'Ответить на вопрос', exact: true }).click();
      await expect(f.page.getByText('Какой формат результата нужен?', { exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('navigation-release: the mobile home opens completed tasks from the account menu', async () => {
    const f = await fixture({ startPath: '/chat', viewport: { width: 390, height: 844 }, touch: true,
      handleRoute: async ({ path, method, route }) => {
        if (path !== '/computer/tasks' || method !== 'GET') return false;
        await route.fulfill({ json: [{ id: 'finished', status: 'completed', title: 'Собери отчёт', conversation_id: 'chat-b' }] });
        return true;
      },
    });
    try {
      await expect(f.page.getByRole('button', { name: /^Задачи(?:,|$)/ })).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Аккаунт', exact: true }).click();
      await f.page.getByRole('menuitem', { name: 'Поручения', exact: true }).click();
      await f.page.getByRole('button', { name: 'Открыть результат', exact: true }).click();
      await expect(f.page).toHaveURL(/c=chat-b/);
    } finally { await f.context.close(); }
  });
  for (const width of [390, 1440]) await test(`navigation-release: long answer sections jump to the heading ${width}`, async () => {
    const f = await fixture({ viewport: { width, height: 844 }, touch: width < 600, reducedMotion: 'reduce', handleRoute: async ({ path, route }) => {
      if (path !== '/conversations/chat-a/history') return false;
      const content = ['Подготовка', 'Исходные данные', 'Контроль результата'].map(section => `## ${section}\n\n${'Абзац для проверки прокрутки длинного ответа.\n\n'.repeat(45)}`).join('\n');
      await route.fulfill({ json: { has_more: false, items: [{ id: 'long', role: 'assistant', content }] } });
      return true;
    } });
    try {
      await f.page.getByRole('button', { name: 'Разделы', exact: true }).click();
      const outline = f.page.getByRole('dialog', { name: 'Разделы ответа' });
      await outline.getByRole('button', { name: 'Контроль результата', exact: true }).click();
      const heading = f.page.getByRole('heading', { name: 'Контроль результата', exact: true });
      await expect(outline).toBeHidden();
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
    } finally { await f.context.close(); }
  });
  for (const model of ['auto','director']) await test('inline-prompt: alignment, expansion and file picker '+model, async () => {
    const f=await fixture({model,viewport:{width:1600,height:850}});
    try {
      const page=f.page;
      const plus=page.getByRole('button',{name:'Прикрепить файл',exact:true});
      const mode=page.getByRole('button',{name:/^Режим ответа:/});
      const send=page.getByRole('button',{name:'Отправить сообщение'});
      await expect(f.input).toBeEnabled();
      const bounds=()=>Promise.all([plus,f.input,mode,send].map(el=>el.boundingBox()));
      const [a,b,c,d]=await bounds();
      assert.ok(a.x+a.width<=b.x && b.x+b.width<=c.x && c.x+c.width<d.x);
      for(const r of [a,b,c]) assert.ok(Math.abs(r.y+r.height/2-d.y-d.height/2)<3,JSON.stringify([a,b,c,d]));
      await page.locator('form').filter({has:f.input}).screenshot({path:output+'/inline-'+model+'.png'});
      await f.input.fill('Абзац\n'.repeat(5));
      await expect.poll(async()=> (await f.input.boundingBox()).height).toBeGreaterThan(80);
      const [left,,,right]=await bounds();
      assert.ok(Math.abs(left.y-right.y)<3);
      const chooser=page.waitForEvent('filechooser');
      await plus.click();
      await (await chooser).setFiles({name:'demo.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
      await expect(page.getByText('demo.txt',{exact:true}).first()).toBeVisible();
      await expect(send).toBeEnabled();
    } finally {await f.context.close();}
  });
  for (const width of [320, 960, 1920]) await test('header-blur: shared mode persists '+width, async () => {
    const f = await fixture({viewport:{width,height:820}, touch:width===320, theme:width===1920?'light':'dark',
      headerScroll:true, handleRoute:async ({path,method,route}) => {
        if (path==='/conversations' && method==='GET') {
          await route.fulfill({json:[{id:'chat-a',title:'Общая беседа команды',is_active:true,shared:true,role:width===960?'owner':'member',message_count:2}]});
          return true;
        }
        if (path==='/conversations/chat-a/asides') { await route.fulfill({json:[]}); return true; }
      }});
    try {
      const group=f.page.getByRole('group',{name:'Пространство ответа'});
      const director=group.getByRole('button',{name:'Оркестратор',exact:true});
      const chat=group.getByRole('button',{name:'Чат',exact:true});
      const header=group.locator('../..');
      await expect(f.input).toBeEnabled();
      await expect(header).toHaveCSS('backdrop-filter','blur(14px)');
      await expect(chat).toHaveAttribute('aria-pressed','true');
      await director.click();
      await expect(director).toHaveAttribute('aria-pressed','true');
      await expect.poll(()=>f.state.selectedModel).toBe('director');
      await f.page.reload();
      await expect(director).toHaveAttribute('aria-pressed','true');
      await expect(header).toHaveCSS('backdrop-filter','blur(14px)');
      await expect(f.page.getByRole('button',{name:'Переписка между людьми',exact:true})).toBeInViewport();
      await expect(chat).toBeInViewport({ratio:1});
      await expect(director).toBeInViewport({ratio:1});
      await expect(header.locator('..')).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)');
      await header.screenshot({path:output+'/shared-'+width+'.png'});
      await chat.click();
      await expect.poll(()=>f.state.selectedModel).toBe('auto');
    } finally {await f.context.close();}
  });
  for (const theme of ['light','dark']) await test('header-blur: scrolling in '+theme, async () => {
    const f=await fixture({viewport:{width:1600,height:840},theme,headerScroll:true});
    try {
      await expect(f.input).toBeEnabled();
      const header=f.page.getByRole('group',{name:'Пространство ответа'}).locator('../..');
      await expect(header).toHaveCSS('backdrop-filter','blur(10px)');
      await f.page.locator('.chat-message-row').last().evaluate(el=>{
        let scroller=el.parentElement;
        while(scroller && getComputedStyle(scroller).overflowY!=='auto') scroller=scroller.parentElement;
        scroller.scrollTop=500;
      });
      await header.screenshot({path:output+'/header-'+theme+'.png'});
      await f.page.setViewportSize({width:390,height:844});
      await expect(header).toHaveCSS('backdrop-filter','none');
    } finally {await f.context.close();}
  });
  await test('workspace-width: modes, tables, code, preference and mobile', async () => {
    const f = await fixture({viewport:{width:1980,height:940},wideResults:true});
    const page=f.page;
    const size = async (target, width) => expect.poll(() => target.evaluate(el=>el.clientWidth)).toBe(width);
    const composer=page.locator('[data-workspace-composer]');
    try {
      await expect(f.input).toBeEnabled();
      await size(composer,1008);
      const table=page.locator('.chat-message-row [role="region"]:has(table)');
      const search=page.getByRole('textbox',{name:'Найти в таблице'});
      const checkTable=async()=>{
        await expect.poll(()=>table.evaluate(el=>{
          const rect=el.getBoundingClientRect();
          const row=el.closest('.chat-message-row').getBoundingClientRect();
          return Math.max(Math.abs(rect.left-row.left),Math.abs(rect.right-row.right));
        })).toBeLessThan(2);
        await expect(search).toBeVisible();
      };
      const code=page.locator('.chat-message-row pre');
      const checkCode = async () => {
        await expect(code).toHaveCount(2);
        for (const block of await code.all()) {
          await expect.poll(()=>block.evaluate(el=>{
            const box=el.parentElement.getBoundingClientRect();
            const row=el.closest('.chat-message-row').getBoundingClientRect();
            return Math.max(Math.abs(box.left-row.left),Math.abs(box.right-row.right));
          })).toBeLessThan(2);
        }
        await expect.poll(()=>code.last().evaluate(el=>{
          const scroller=[el,el.querySelector('code')].find(node=>node.scrollWidth>node.clientWidth);
          if (!scroller) return false;
          scroller.scrollLeft=40;
          return scroller.scrollLeft>0 && document.documentElement.scrollWidth<=innerWidth;
        })).toBe(true);
      };
      await checkTable();
      await checkCode();
      await page.getByRole('group',{name:'Пространство ответа'}).getByRole('button',{name:'Оркестратор',exact:true}).click();
      await size(composer,1148);
      await checkTable();
      await checkCode();
      await size(page.locator('[data-clarify-text="true"] p').first(),1100);
      await page.goto(base+'/settings');
      await page.getByRole('button',{name:'Компактная',exact:true}).click({timeout:5000});
      await page.goto(base+'/chat?c=chat-a');
      await expect(f.input).toBeEnabled();
      await checkTable();
      await checkCode();
      await page.setViewportSize({width:390,height:844});
      await checkTable();
      await checkCode();
      await expect.poll(()=>table.evaluate(el=>{
        el.scrollLeft=40;
        return el.scrollLeft>0 && el.getBoundingClientRect().right<=390 && document.documentElement.scrollWidth<=390;
      })).toBe(true);
      await search.fill('Vivo');
      await expect(table.locator('tbody tr')).toHaveCount(1);
    } finally { await f.context.close(); }
  });
  await test('catalog-reopen: escape, back and focus recovery', async () => {
    const f = await fixture({viewport:{width:1440,height:840}});
    try {
      const page=f.page;
      await page.emulateMedia({reducedMotion:'reduce'});
      await expect(f.input).toBeEnabled();
      for (const name of ['Библиотека','Приложения','Навыки','Библиотека']) {
        await page.getByRole('button',{name,exact:true}).click();
        const dialog=page.getByRole('dialog',{name,exact:true});
        await expect(dialog).toBeVisible();
        if(name==='Приложения'){
          await dialog.getByText('GitHub',{exact:true}).click();
          await expect(page.getByRole('dialog',{name:'GitHub'})).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(dialog).toBeVisible();
        }
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await f.input.click();
        await expect(f.input).toBeFocused();
      }
    } finally {await f.context.close();}
  });

  await test('library: loading failure, retry and empty state', async () => {
    const f = await fixture({ viewport: { width: 320, height: 568 }, touch: true, libraryFail: true, handleRoute: async ({ path, route, state }) => {
      if (path === '/conversations/chat-a/files') { await route.fulfill({ json: [] }); return true; }
      if (path !== '/conversations/library') return false;
      if (state.libraryFail) await route.fulfill({ status: 503, json: { detail: 'Temporary outage' } });
      else await route.fulfill({ json: [] });
      return true;
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.page.getByRole('button', { name: 'Открыть список бесед' }).click();
      await f.page.getByRole('button', { name: 'Библиотека', exact: true }).click();
      await expect(f.page.getByText('Не удалось обновить список файлов.', { exact: false })).toBeVisible();
      f.state.libraryFail = false;
      await f.page.getByRole('button', { name: 'Повторить', exact: true }).click();
      await expect(f.page.getByText('Библиотека пуста', { exact: true })).toBeVisible();
      await f.page.getByRole('tab', { name: 'Все файлы' }).press('ArrowRight');
      await expect(f.page.getByRole('tab', { name: 'Эта беседа' })).toHaveAttribute('aria-selected','true');
      await expect(f.page.getByText('В этой беседе нет файлов', { exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Закрыть библиотеку' }).click();
      await expect(f.input).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const [tool, label] of [
    ['swarm_read', 'Сверяю промежуточные результаты'],
    ['swarm_publish', 'Передаю результаты для дальнейшей работы'],
    ['swarm_send', 'Согласовываю детали выполнения задачи'],
    ['workspace_read', 'Читаю материалы задачи'],
    ['future_internal_tool', 'Выполняю действие по задаче'],
  ]) await test(`cloud-tools: internal name is hidden in background status ${tool}`, async () => {
    const f = await fixture({ model: 'director', startPath: '/chat?c=chat-a', handleRoute: async ({ path, route }) => {
      if (path === '/computer/tasks') { await route.fulfill({ json: [{ id: 'work', title: 'Отчёт', status: 'running', conversation_id: 'chat-a', prompt: 'Подготовь отчёт', enabled: true, progress: `[think] ${tool}` }] }); return true; }
    } });
    try {
      await expect(f.page.getByRole('region', { name: 'Фоновая задача', exact: true })).toHaveCount(0);
      await expect(f.page.getByText(label, { exact: true }).first()).toBeVisible();
      await expect(f.page.getByText(tool, { exact: false })).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора', exact: true }).click();
      await f.page.getByRole('button', { name: /^Задачи Активных задач/ }).click();
      const tools = f.page.getByRole('region', { name: 'Инструменты Оркестратора' });
      await expect(tools.getByText(label, { exact: true })).toBeVisible();
      await expect(tools.getByText(tool, { exact: false })).toHaveCount(0);
    } finally { await f.context.close(); }
  });
  for (const reducedMotion of ['reduce', 'no-preference']) await test(`motion: fast question navigation follows the last selection ${reducedMotion}`, async () => {
    const f = await fixture({ startPath: '/chat?c=chat-a', reducedMotion, handleRoute: async ({ path, route }) => {
      if (path !== '/conversations/chat-a/history') return false;
      const items = [1, 2, 3].flatMap(index => [
        { id: `question-${index}`, role: 'user', content: `Вопрос номер ${index}` },
        { id: `answer-${index}`, role: 'assistant', content: 'Это абзац для проверки прокрутки в длинной беседе.\n\n'.repeat(35) },
      ]);
      await route.fulfill({ json: { items, has_more: false } });
      return true;
    } });
    try {
      const first = f.page.getByRole('button', { name: 'Вопрос номер 1', exact: true });
      const second = f.page.getByRole('button', { name: 'Вопрос номер 2', exact: true });
      await expect(second).toBeVisible();
      await first.dispatchEvent('click');
      await second.dispatchEvent('click');
      await expect(second).toHaveAttribute('aria-current', 'true');
      await expect(f.page.locator('[data-dialogue-id="question-2"]')).toBeInViewport();
    } finally { await f.context.close(); }
  });
  await test('agent completion: partial result is visible after reload', async () => {
    const f = await fixture({ answerCompletion: 'validation', startPath: '/chat?c=chat-a' });
    try {
      await expect(f.page.getByText('Частичный результат', { exact: true })).toBeVisible();
      await expect(f.page.getByText('Проверка результата ещё не завершена.', { exact: true })).toBeVisible();
      await expect(f.page.getByText('__run_completion__')).toHaveCount(0);
      await f.page.reload();
      await expect(f.page.getByText('Частичный результат', { exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [390, 1440]) await test(`compact reasoning status ${width}`, async () => {
    const f = await fixture({ holdAnswer: true, activityStatus: '[think] Думаю\n[think] Выбираю быструю модель\n[think] Выбрана оптимальная модель · быстрый точный ответ', startPath: '/chat?c=chat-a',
      viewport: { width, height: 900 }, touch: width === 390, theme: width === 390 ? 'light' : 'dark' });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Сравни две схемы');
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      const activity = f.page.locator('[data-chat-activity]');
      await expect(activity.locator('[data-activity-spinner]')).toBeVisible();
      await expect(activity.getByText('Выбрана оптимальная модель', { exact: false })).toHaveCount(0);
      const reasoning = 'Проверяю различия между схемами.';
      f.state.emitReasoning(reasoning);
      const toggle = activity.getByRole('button', { name: 'Думаю…', exact: true });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(activity.getByText(reasoning)).toHaveCount(0);
      const rect = await toggle.boundingBox();
      assert(rect.height <= 44 && rect.width < 180);
      await f.page.screenshot({ path: `${output}/reasoning-compact-${width}.png`, animations: 'disabled' });
      await toggle.click();
      await expect(activity.getByText(reasoning)).toBeVisible();
      f.state.emitActivity('[think] Выбираю быструю модель\n[search] сравнение схем\n[browse] example.com\n[think] Оформляю ответ');
      await expect(activity.getByRole('button', { name: 'Читаю страницу' })).toBeVisible();
      const history = activity.getByRole('list', { name: 'История действий' });
      await expect(history.getByRole('listitem')).toHaveCount(2);
      await expect(history.getByText('Поиск в интернете', { exact: true })).toBeVisible();
      await expect(history.getByText('example.com', { exact: true })).toBeVisible();
      f.state.finishHeldAnswer();
      await expect(activity).toHaveCount(0);
      await expect(f.page.getByText('Ответ завершён в другом разделе.', { exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [320, 1440]) await test(`cloud30: cloud activity explains current action and history ${width}`, async () => {
    const activity = '[think] Python /private/script.py\n[prepare] Подготавливаю инструменты — Для обработки таблицы\n[file] Собираю документ — Отчёт по результатам сравнения предложений поставщиков.docx';
    const f = await fixture({ model: 'director', startPath: '/chat?c=chat-a', viewport: { width, height: 900 }, touch: width < 600, reducedMotion: width === 320 ? 'reduce' : 'no-preference', handleRoute: async ({ path, method, route, state }) => {
      if (path === '/computer/tasks' && method === 'POST') {
        await route.fulfill({ json: { id: 'work', status: 'running', conversation_id: 'chat-a', prompt: 'Сравни предложения', progress: '', enabled: true, run_number: 1 } });
        setTimeout(() => state.emitActivity(activity), 100);
        return true;
      }
    } });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Сравни предложения и подготовь отчёт');
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      const activityRow = f.page.locator('[data-chat-activity]');
      const toggle = activityRow.getByRole('button', { name: 'Собираю документ', exact: true });
      const detail = 'Отчёт по результатам сравнения предложений поставщиков.docx';
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(activityRow.getByText(detail, { exact: true })).toHaveCount(0);
      assert((await toggle.boundingBox()).height <= 44);
      const spinner = activityRow.locator('[data-activity-spinner]');
      assert.equal(await spinner.evaluate(el => getComputedStyle(el).animationName === 'none'), width === 320);
      await f.page.screenshot({ path: `${output}/cloud30-activity-${width}.png`, animations: 'disabled' });
      await toggle.press('Enter');
      await expect(activityRow.getByText(detail, { exact: true })).toBeVisible();
      await expect(activityRow.getByText(/Задача продолжится в облаке/)).toBeVisible();
      await expect(activityRow.getByText('Обрабатываю данные для задачи', { exact: true })).toBeVisible();
      await expect(activityRow.getByText('Подготавливаю инструменты', { exact: true })).toBeVisible();
      await expect(activityRow.getByText('/private/script.py', { exact: false })).toHaveCount(0);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await toggle.click();
      await expect(activityRow.getByText('Обрабатываю данные для задачи', { exact: true })).toBeHidden();
    } finally { await f.context.close(); }
  });
  await test('cloud30: background task shows its latest meaningful activity without protocol tags', async () => {
    const task = { id: 'cloud-task', title: 'Отчёт', status: 'running', conversation_id: 'chat-a', prompt: 'Подготовь отчёт', progress: '[plan] Разбираю задачу\n[file] Создаю таблицу — Сравнение.xlsx', enabled: true, run_number: 1 };
    const f = await fixture({ model: 'director', startPath: '/chat?c=chat-a', handleRoute: async ({ path, route }) => {
      if (path === '/computer/tasks') { await route.fulfill({ json: [task] }); return true; }
    } });
    try {
      await expect(f.page.getByRole('region', { name: 'Фоновая задача', exact: true })).toHaveCount(0);
      const toggle = f.page.locator('[data-chat-activity]').getByRole('button', { name: 'Создаю таблицу', exact: true });
      await expect(toggle).toBeVisible();
      await toggle.click();
      await expect(f.page.getByText('Сравнение.xlsx', { exact: true })).toBeVisible();
      await expect(f.page.getByText('[file]', { exact: false })).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора', exact: true }).click();
      await f.page.getByRole('button', { name: /^Задачи Активных задач/ }).click();
      await expect(f.page.getByRole('region', { name: 'Инструменты Оркестратора' }).getByText('Создаю таблицу', { exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [320, 390, 1440]) await test(`mobile30: attachment opens inline preview, paging, zoom and close ${width}`, async () => {
    const f = await fixture({ viewport: { width, height: 900 }, touch: width < 600, handleRoute: async ({ path, route, state }) => {
      if (path === '/conversations/chat-a/history') {
        await route.fulfill({ json: { items: [{ id: 'report', role: 'assistant', content: 'Документ готов', attachment: { name: 'Отчёт.docx', status: 'done', type: 'generated', url: '/api/qa/report' } }], has_more: false } }); return true;
      }
      if (path === '/conversations/library') {
        await route.fulfill({ json: [{ name: 'Отчёт.docx', kind: 'generated', uploaded_at: '2026-10-30', uploaded_by: 'Bit-Think', version: 1, conversation_id: 'chat-b', conversation_title: 'Вторая беседа', download_url: '/qa/report' }] }); return true;
      }
      if (path.endsWith('/files/preview')) {
        const params = new URL(route.request().url()).searchParams;
        if (params.has('page')) {
          if (state.previewFailure) { await route.fulfill({ status: 503, json: { detail: 'Страница временно недоступна' } }); return true; }
          (state.previewPages ||= []).push(params.get('page'));
          await route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1273" viewBox="0 0 900 1273"><rect width="900" height="1273" fill="white"/><g fill="#122024" font-family="Arial"><text x="70" y="100" font-size="36" font-weight="bold">Отчёт по проекту</text><text x="70" y="150" font-size="22">Предварительные результаты · страница ${params.get('page')}</text><text x="70" y="230" font-size="26" font-weight="bold">Выполненная работа</text><text x="70" y="280" font-size="21">Подготовлены документы и план следующего этапа.</text><text x="70" y="320" font-size="21">Материалы готовы к обсуждению с командой.</text><rect x="70" y="390" width="760" height="200" fill="#eef4f5"/><text x="95" y="440" font-size="22">Результат</text><text x="460" y="440" font-size="22">Статус</text><text x="95" y="505" font-size="21">Документация</text><text x="460" y="505" font-size="21">Готово</text><text x="95" y="555" font-size="21">Согласование</text><text x="460" y="555" font-size="21">Следующий этап</text><text x="70" y="1190" font-size="18">Образец для проверки интерфейса</text></g></svg>` });
        } else await route.fulfill({ json: { pages: 2, download_url: '/qa/report' } });
        return true;
      }
      if (path === '/qa/report') { state.downloads = (state.downloads || 0) + 1; await route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', body: 'document' }); return true; }
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Сохранённый черновик');
      await f.page.getByRole('button', { name: 'Предпросмотр Отчёт.docx', exact: true }).getByText('Открыть', { exact: true }).click();
      const panel = f.page.getByRole('region', { name: 'Предпросмотр документа', exact: true });
      await expect(panel.getByRole('img', { name: /^Страница/ })).toHaveAttribute('alt', 'Страница 1 документа Отчёт.docx');
      if (width < 600) {
        const dialog = f.page.getByRole('dialog', { name: 'Просмотр файла' });
        await expect(dialog).toBeVisible();
        await expect.poll(async () => Math.round((await dialog.boundingBox()).x)).toBe(0);
        assert.equal(Math.round((await dialog.boundingBox()).width), width);
      }
      assert.equal(f.state.downloads || 0, 0, 'preview never downloads the original');
      await panel.getByRole('button', { name: 'Следующая страница', exact: true }).click();
      await expect(panel.getByRole('img', { name: /^Страница/ })).toHaveAttribute('alt', 'Страница 2 документа Отчёт.docx');
      await panel.getByRole('button', { name: 'Увеличить страницу', exact: true }).click();
      await expect(panel.getByRole('button', { name: 'Подогнать страницу по ширине' })).toHaveText('125%');
      await panel.getByRole('button', { name: 'Подогнать страницу по ширине' }).click();
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await f.page.screenshot({ path: `${output}/mobile30-preview-${width}.png` });
      if (width === 390) {
        await f.page.evaluate(() => {
          Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
          Object.defineProperty(navigator, 'share', { configurable: true, value: async data => { window.auditSharedFiles = data.files.map(file => file.name); } });
        });
        await panel.getByRole('button', { name: 'Поделиться файлом', exact: true }).click();
        await expect.poll(() => f.state.downloads).toBe(1);
        // A slow file fetch can consume activation; the prepared second click must work.
        if (!await f.page.evaluate(() => window.auditSharedFiles?.length)) await panel.getByRole('button', { name: 'Поделиться файлом', exact: true }).click();
        assert.deepEqual(await f.page.evaluate(() => window.auditSharedFiles), ['Отчёт.docx']);
        f.state.previewFailure = true;
        await panel.getByRole('button', { name: 'Предыдущая страница' }).click();
        await expect(panel.getByText('Страница временно недоступна')).toBeVisible();
        f.state.previewFailure = false;
        await panel.getByRole('button', { name: 'Повторить', exact: true }).click();
        await expect(panel.getByRole('img', { name: /^Страница/ })).toBeVisible();
      }
      if (width === 1440) {
        const separator = f.page.getByRole('separator', { name: 'Ширина панели: Документ' });
        await separator.focus(); await separator.press('ArrowLeft');
        await expect(separator).toHaveAttribute('aria-valuenow', '62');
        const bounds = await separator.boundingBox();
        await f.page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 150);
        await f.page.mouse.down(); await f.page.mouse.move(bounds.x - 70, bounds.y + 150, { steps: 5 }); await f.page.mouse.up();
        await expect.poll(async () => Number(await separator.getAttribute('aria-valuenow'))).toBeGreaterThan(62);
        await f.page.getByRole('button', { name: 'Развернуть на всю ширину' }).click();
        await expect(f.input).toBeHidden();
        await f.page.getByRole('button', { name: 'Вернуть чат' }).click();
      }
      await panel.getByRole('button', { name: 'Закрыть предпросмотр' }).click();
      await expect(panel).toHaveCount(0);
      await expect(f.input).toHaveValue('Сохранённый черновик');
      await f.page.screenshot({ path: `${output}/mobile30-chat-${width}.png` });
      if (width < 600) {
        await f.input.press('Enter');
        await expect(f.input).toHaveValue('Сохранённый черновик\n');
        assert.equal(f.state.sends.length, 0);
        await f.page.getByRole('button', { name: 'Прикрепить файл', exact: true }).click();
        await expect(f.page.getByRole('button', { name: 'Снять фото', exact: true })).toBeVisible();
        await f.page.getByRole('button', { name: 'Закрыть выбор вложения' }).click();
        if (width === 390) {
          f.state.liveDocument = true;
          await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
          await f.page.getByRole('button', { name: 'Предпросмотр Свежий.docx', exact: true }).click();
          await expect(f.page.getByRole('img', { name: 'Страница 1 документа Свежий.docx', exact: true })).toBeVisible();
          await f.page.getByRole('button', { name: 'Закрыть предпросмотр' }).click();
        }
      } else {
        await f.page.getByRole('button', { name: 'Библиотека', exact: true }).click();
        await f.page.getByRole('button', { name: /^Отчёт\.docx/ }).click();
        await expect(panel.getByRole('img', { name: /^Страница/ })).toBeVisible();
        await panel.getByRole('button', { name: 'Закрыть предпросмотр' }).click();
      }
    } finally { await f.context.close(); }
  });
  await test('mobile30: Studio panel can resize and expand', async () => {
    const f = await studioFixture();
    try {
      const separator = f.page.getByRole('separator', { name: 'Ширина панели: Холст' });
      await expect(separator).toBeVisible();
      await separator.focus(); await separator.press('ArrowLeft');
      await expect(separator).toHaveAttribute('aria-valuenow', '62');
      await expect.poll(() => f.page.evaluate(() => localStorage.getItem('bt.panel.width.Холст'))).toBe('62');
      await f.page.reload();
      await expect(separator).toHaveAttribute('aria-valuenow', '62');
      await f.page.getByRole('button', { name: 'Развернуть на всю ширину' }).click();
      await expect(f.input).toBeHidden();
      await f.page.getByRole('button', { name: 'Вернуть чат' }).click();
      await expect(f.input).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [320, 913, 1440]) await test(`studio28: start is clear and a format prepares a draft ${width}`, async () => {
    const f = await studioFixture({ width, empty: true });
    try {
      await expect(f.page.getByText('С чего начнём?', { exact: true })).toBeVisible();
      await expect(f.page.locator('iframe[title="Холст"]')).toHaveCount(0);
      await f.page.getByRole('button', { name: 'Подготовить презентацию', exact: true }).click();
      await expect(f.input).toHaveValue('Создай презентацию. Тема: ');
      assert.equal(f.state.sends.length, 0);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await f.page.screenshot({ path: `${output}/studio-start-${width}.png`, fullPage: true });
    } finally { await f.context.close(); }
  });
  for (const width of [320, 913, 1440]) for (const theme of ['dark', 'light']) await test(`studio28: versions and selected-element edits work ${width} ${theme}`, async () => {
    const f = await studioFixture({ width, theme });
    try {
      const frame = f.page.frameLocator('iframe[title="Холст"]');
      await expect(frame.getByRole('heading', { name: 'Новый заголовок' })).toBeVisible();
      const versions = f.page.getByRole('combobox', { name: 'Версия макета' });
      await versions.click();
      const versionMenu = f.page.getByRole('listbox', { name: 'Версии макета' });
      await expect(versionMenu).toBeVisible();
      if (width === 1440 && theme === 'dark') {
        const surface = await versionMenu.evaluate(node => getComputedStyle(node.closest('.MuiPaper-root')).backgroundColor);
        assert.equal(surface, 'rgb(22, 28, 30)');
        assert.equal(await versionMenu.evaluate(node => getComputedStyle(node.closest('.MuiPaper-root')).opacity), '1');
        await f.page.screenshot({ path: `${output}/studio-version-menu-dark.png`, fullPage: true });
        await versionMenu.press('Home'); await f.page.keyboard.press('Enter');
      } else await f.page.getByRole('option', { name: /^Версия 1/ }).click();
      await expect(frame.getByRole('heading', { name: 'Первый заголовок' })).toBeVisible();
      await expect(f.page.getByText('Просмотр предыдущей версии')).toBeVisible();
      await f.page.getByRole('button', { name: 'К последней', exact: true }).click();
      await expect(frame.getByRole('heading', { name: 'Новый заголовок' })).toBeVisible();
      await f.page.getByRole('button', { name: 'Выбрать элемент', exact: true }).click();
      await frame.getByRole('heading', { name: 'Новый заголовок' }).click();
      await expect(f.page.getByPlaceholder('Что изменить в выбранном элементе?')).toBeVisible();
      await f.page.getByRole('textbox', { name: 'Что изменить в макете?', exact: true }).fill('Сделай текст короче');
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await expect(f.page.getByRole('button', { name: 'Применить', exact: true })).toBeEnabled();
      await f.page.screenshot({ path: `${output}/studio-canvas-${width}-${theme}.png`, fullPage: true });
      await f.page.getByRole('button', { name: 'Применить', exact: true }).click();
      await expect.poll(() => f.state.sends.length).toBe(1);
      assert.match(f.state.sends[0].content, /Новый заголовок/);
      assert.match(f.state.sends[0].content, /Сделай текст короче/);
      assert.equal(f.state.sends[0].model, 'auto');
      assert.equal(f.state.sends[0].canvas_target, '/api/qa/canvas-2');
    } finally { await f.context.close(); }
  });
  await test('studio28: a failed canvas shows retry and can recover', async () => {
    const f = await studioFixture({ failCanvas: true });
    try {
      await expect(f.page.getByRole('alert')).toContainText('Не удалось открыть макет');
      await expect(f.page.getByRole('button', { name: 'Скачать макет', exact: true })).toBeDisabled();
      f.state.canvasFail = false;
      await f.page.getByRole('button', { name: 'Повторить загрузку', exact: true }).click();
      await expect(f.page.frameLocator('iframe[title="Холст"]').getByRole('heading', { name: 'Новый заголовок' })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [390, 1440]) await test(`ux27: landing navigation scrolls between sections ${width}`, async () => {
    const f = await fixture({ signedOut: true, startPath: '/', viewport: { width, height: 844 }, touch: width < 600 });
    try {
      for (const [label, id] of [['Тарифы', 'pricing'], ['Вопросы', 'faq'], ['Возможности', 'features']]) {
        if (width < 600) await f.page.getByRole('button', { name: 'Меню', exact: true }).click();
        await f.page.getByRole('link', { name: label, exact: true }).filter({ visible: true }).click();
        await expect.poll(() => f.page.locator(`#${id}`).evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 55 && r.top < Math.max(90, innerHeight / 2); })).toBe(true);
      }
    } finally { await f.context.close(); }
  });
  for (const [width, mode] of [[320, 'register'], [390, 'login']]) await test(`launch: first question survives ${mode} on mobile ${width}`, async () => {
    const f = await fixture({ signedOut: true, startPath: '/', viewport: { width, height: 780 }, touch: true,
      handleRoute: async ({ path, route }) => {
        if (path === `/auth/${mode}`) {
          await route.fulfill({ json: { access_token: 'audit-access', refresh_token: 'audit-refresh' } }); return true;
        }
      },
    });
    try {
      const question = f.page.getByRole('textbox', { name: 'Ваш вопрос' });
      await expect(question).toBeVisible();
      await f.page.getByRole('button', { name: 'Подготовить ответ' }).click();
      await expect(question).toHaveValue(/сообщение соседу/);
      const draft = 'Помоги написать соседу без канцелярита.';
      await question.fill(draft);
      if (mode === 'login') await f.page.getByRole('link', { name: 'Уже есть аккаунт' }).click();
      else await f.page.getByRole('button', { name: 'Продолжить в чате' }).click();
      await expect(f.page).toHaveURL(new RegExp(`/${mode}\\?next=`));
      assert.ok(!decodeURIComponent(f.page.url()).includes(draft));
      await f.page.reload();
      if (mode === 'register') await f.page.getByLabel('Имя').fill('Анна');
      await f.page.getByLabel('Email').fill('audit@example.com');
      await f.page.locator('input[autocomplete$="password"]').fill('test-password');
      await f.page.getByRole('button', { name: mode === 'register' ? 'Зарегистрироваться' : 'Войти', exact: true }).click();
      await expect(f.input).toHaveValue(draft);
      await expect(f.page).toHaveURL(/\/chat\?start=1$/);
      assert.equal(f.state.createRequests, 0);
      assert.equal(f.state.sends.length, 0);
      await f.page.reload();
      await expect(f.input).toHaveValue(draft);
    } finally { await f.context.close(); }
  });
  await test('launch: mobile feedback submits only a reason', async () => {
    const f = await fixture({ startPath: '/chat?c=chat-a', viewport: { width: 390, height: 844 }, touch: true,
      handleRoute: async ({ path, route, state }) => {
        if (path === '/conversations/chat-a/history') {
          await route.fulfill({ json: { items: [{ id: 'answer', message_id: 42, role: 'assistant', content: 'Ответ для проверки.' }], has_more: false } }); return true;
        }
        if (path === '/conversations/chat-a/messages/42/feedback') {
          state.feedback = route.request().postDataJSON();
          await route.fulfill({ json: { ok: true } }); return true;
        }
      },
    });
    try {
      await f.page.getByRole('button', { name: 'Сообщить о проблеме' }).click();
      await f.page.getByRole('menuitem', { name: 'Не понял правку' }).click();
      await expect(f.page.getByRole('status').filter({ hasText: 'Спасибо, отзыв отправлен' })).toBeVisible();
      assert.deepEqual(f.state.feedback, { reason: 'missed_edit' });
    } finally { await f.context.close(); }
  });
  await test('ux27: first delivery clears its migrated draft and keeps it clear after reload', async () => {
    const f = await fixture({ receiptDelay: 500, handleRoute: async ({ path, method, route, state }) => {
      if (path === '/conversations' && method === 'GET' && !state.created.length) { await route.fulfill({ json: [] }); return true; }
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Первый вопрос нового пользователя');
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      await expect(f.page.getByText('Проверенный новый ответ.', { exact: true })).toBeVisible();
      await expect(f.input).toHaveValue('');
      await f.page.reload(); await expect(f.input).toBeEnabled();
      await expect(f.input).toHaveValue('');
      assert.equal(f.state.sends.length, 1);
    } finally { await f.context.close(); }
  });
  for (const [status, mode, expected] of [[401, 'login', 'Неверный email или пароль'], [409, 'register', 'Аккаунт с этим email уже существует'], [422, 'register', 'Проверьте email'], [429, 'login', 'Слишком много попыток'], [503, 'login', 'Не удалось подключиться']]) await test(`ux27: actionable ${mode} error ${status} preserves input`, async () => {
    const f = await fixture({ signedOut: true, startPath: mode === 'login' ? '/login' : '/register', handleRoute: async ({ path, route }) => {
      if (path === `/auth/${mode}`) { await route.fulfill({ status, json: { detail: status === 401 ? 'Invalid credentials' : 'User already exists' } }); return true; }
    } });
    try {
      if (mode === 'register') await f.page.getByRole('textbox', { name: 'Имя', exact: true }).fill('Анна');
      await f.page.getByRole('textbox', { name: 'Email', exact: true }).fill('audit@example.com');
      await f.page.getByRole('textbox', { name: 'Пароль', exact: true }).fill('test-password');
      await f.page.getByRole('button', { name: mode === 'login' ? 'Войти' : 'Зарегистрироваться', exact: true }).click();
      await expect(f.page.getByRole('alert')).toContainText(expected);
      await expect(f.page.getByRole('textbox', { name: 'Email', exact: true })).toHaveValue('audit@example.com');
      await expect(f.page.getByRole('textbox', { name: 'Пароль', exact: true })).toHaveValue('test-password');
      await expect(f.page.getByRole('heading', { level: 1 })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [320, 1440]) await test(`ux27: failed rename keeps its draft and retry saves once ${width}`, async () => {
    const f = await sidebarFixture({ viewport: { width, height: 844 }, touch: width < 600, renameFailure: true });
    try {
      await f.sidebar.getByRole('button', { name: 'Действия с беседой Первая беседа', exact: true }).click();
      await f.page.getByRole('menuitem', { name: 'Переименовать', exact: true }).click();
      const input = f.sidebar.getByRole('textbox', { name: 'Название беседы', exact: true });
      await input.fill('План показа продукта');
      await input.press('Enter');
      await expect(f.sidebar.getByRole('alert')).toContainText('Не удалось сохранить название');
      await expect(input).toHaveValue('План показа продукта');
      f.state.renameFailure = false; f.state.renameDelay = 350;
      await input.press('Enter'); await input.press('Enter');
      await expect(f.sidebar.getByRole('button', { name: 'Открыть беседу План показа продукта', exact: true })).toBeVisible();
      assert.equal(f.state.renameAttempts, 2);
      await expect(f.sidebar.getByRole('alert')).toHaveCount(0);
    } finally { await f.context.close(); }
  });
  await test('ux27: search survives tabs and a failed restore stays in trash', async () => {
    const f = await fixture({ handleRoute: async ({ path, route }) => {
      if (path === '/conversations/trash') { await route.fulfill({ json: [{ id: 'deleted', title: 'Удалённая беседа' }] }); return true; }
      if (path === '/conversations/deleted/restore') { await route.fulfill({ status: 503, json: { detail: 'Не удалось восстановить тестовую беседу' } }); return true; }
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.page.getByRole('button', { name: 'Ещё', exact: true }).click();
      await f.page.getByRole('menuitem', { name: 'Корзина', exact: true }).click();
      await f.page.getByRole('tab', { name: 'Поиск', exact: true }).click();
      const search = f.page.getByRole('textbox', { name: 'В переписке и названиях файлов', exact: true });
      await search.fill('план презентации');
      await f.page.getByRole('tab', { name: 'Задачи', exact: true }).click();
      await f.page.getByRole('tab', { name: 'Поиск', exact: true }).click();
      await expect(search).toHaveValue('план презентации');
      await f.page.getByRole('tab', { name: 'Корзина', exact: true }).click();
      await f.page.getByRole('button', { name: 'Восстановить', exact: true }).click();
      await expect(f.page.getByRole('alert')).toContainText('Не удалось восстановить');
      await f.page.getByRole('tab', { name: 'Задачи', exact: true }).click();
      await expect(f.page.getByRole('alert')).toHaveCount(0);
    } finally { await f.context.close(); }
  });
  await test('modes: failed initial catalog offers recovery while preserving typed text', async () => {
    const f = await fixture({ modelLoadFailure: true });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Черновик до загрузки режимов');
      await expect(f.page.getByRole('button', { name: 'Отправить сообщение', exact: true })).toBeDisabled();
      const retry = f.page.getByRole('button', { name: 'Повторить загрузку режимов', exact: true });
      await expect(retry).toBeVisible(); f.state.modelLoadFailure = false; await retry.click();
      await expect(f.page.getByRole('button', { name: 'Отправить сообщение', exact: true })).toBeEnabled();
      await expect(f.input).toHaveValue('Черновик до загрузки режимов');
      assert.equal(f.state.sends.length, 0);
    } finally { await f.context.close(); }
  });

  for (const width of [320, 1440]) await test(`modes: workspace switches and each profile keeps the draft ${width}`, async () => {
    const f = await fixture({ fullModes: true, viewport: { width, height: 900 } });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Черновик переживает смену профиля');
      const workspace = f.page.getByRole('group', { name: 'Пространство ответа' });
      await workspace.getByRole('button', { name: 'Оркестратор', exact: true }).click();
      await expect(workspace.getByRole('button', { name: 'Оркестратор', exact: true })).toHaveAttribute('aria-pressed', 'true');
      for (const [label, model] of [['Код', 'turbo-smart'], ['Наука', 'scientist'], ['Документы', 'docgen'], ['Общий', 'director']]) {
        await f.page.getByRole('button', { name: /^Режим ответа:/ }).click();
        const dialog = f.page.getByRole('dialog', { name: 'Выбор режима' });
        await expect(dialog.getByText('Исследование', { exact: true })).toHaveCount(0);
        await dialog.getByRole('button', { name: new RegExp('^' + label + ' ') }).click();
        await expect(f.page.getByRole('button', { name: 'Режим ответа: ' + label, exact: true })).toBeVisible();
        await expect(dialog).toBeHidden();
        await expect(f.input).toHaveValue('Черновик переживает смену профиля');
        assert.equal(f.state.selectedModel, model);
      }
      await workspace.getByRole('button', { name: 'Чат', exact: true }).click();
      await expect(workspace.getByRole('button', { name: 'Чат', exact: true })).toHaveAttribute('aria-pressed', 'true');
      assert.equal(f.state.sends.length, 0);
      await f.page.screenshot({ path: `${output}/workspace-mode-${width}.png`, fullPage: true });
    } finally { await f.context.close(); }
  });
  await test('modes: an existing direct model is never silently changed to Auto', async () => {
    const f = await fixture({ model: 'gpt-6-luna' });
    try {
      await expect(f.input).toBeEnabled();
      await expect(f.page.getByRole('button', { name: 'Режим ответа: Быстрый', exact: true })).toBeVisible();
      await f.input.fill('Проверка выбранной модели'); await f.input.press('Enter');
      await expect.poll(() => f.state.sends.length).toBe(1);
      assert.equal(f.state.sends[0].model, 'gpt-6-luna');
      assert.deepEqual(f.state.modeSelections || [], []);
    } finally { await f.context.close(); }
  });
  await test('modes: each chat restores its mode after navigation and reload', async () => {
    const f = await fixture({ fullModes: true });
    const button = (label) => f.page.getByRole('button', { name: `Режим ответа: ${label}`, exact: true });
    const choose = async (label) => {
      await f.page.getByRole('button', { name: /^Режим ответа:/ }).click();
      const dialog = f.page.getByRole('dialog', { name: 'Выбор режима', exact: true });
      const option = dialog.getByRole('button', { name: new RegExp('^' + label + ' ') });
      await option.click();
      await expect(button(label)).toBeEnabled();
    };
    try {
      await expect(f.input).toBeEnabled();
      await f.page.getByRole('group', { name: 'Пространство ответа' }).getByRole('button', { name: 'Оркестратор', exact: true }).click();
      await expect(button('Общий')).toBeEnabled();
      await choose('Код');
      await f.select('Вторая беседа');
      await expect(button('Чат')).toBeEnabled();
      await f.page.getByRole('group', { name: 'Пространство ответа' }).getByRole('button', { name: 'Оркестратор', exact: true }).click();
      await expect(button('Общий')).toBeEnabled();
      await choose('Наука');
      await f.page.goBack();
      await expect(button('Код')).toBeEnabled();
      await f.page.reload();
      await expect(button('Код')).toBeEnabled();
      await button('Код').click();
      await expect(f.page.getByRole('dialog', { name: 'Выбор режима' }).getByRole('button', { name: /^Код / })).toHaveAttribute('aria-pressed', 'true');
      await f.page.keyboard.press('Escape');
      await f.select('Вторая беседа');
      await expect(button('Наука')).toBeEnabled();
      assert.deepEqual(f.state.modeSelections, ['director', 'turbo-smart', 'director', 'scientist']);
      await f.page.goto(base + '/chat?new=1');
      await expect(button('Чат')).toBeEnabled();
      await f.page.getByRole('group', { name: 'Пространство ответа' }).getByRole('button', { name: 'Оркестратор', exact: true }).click();
      await expect(button('Общий')).toBeEnabled();
      await choose('Код');
      await f.input.fill('Проверка режима после первого сообщения');
      await f.input.press('Enter');
      await expect.poll(() => f.state.sends.length).toBe(1);
      assert.equal(f.state.sends[0].model, 'turbo-smart');
      await expect(f.page).toHaveURL(/c=chat-new-1/);
      await f.page.reload();
      await expect(button('Код')).toBeEnabled();
    } finally { await f.context.close(); }
  });
  await test('modes: failed selection stays open and retry commits only after acknowledgement', async () => {
    const f = await fixture({ modeFailure: true, model: 'director', fullModes: true });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Черновик переживёт ошибку');
      await f.page.getByRole('button', { name: 'Режим ответа: Общий', exact: true, includeHidden: true }).click();
      const dialog = f.page.getByRole('dialog', { name: 'Выбор режима', exact: true });
      await dialog.getByRole('button', { name: /^Код / }).click();
      await expect(dialog.getByRole('alert')).toContainText('Не удалось подтвердить выбор режима');
      await expect(f.page.getByRole('button', { name: 'Режим ответа: Общий', exact: true, includeHidden: true })).toHaveCount(1);
      f.state.modeFailure = false; await dialog.getByRole('button', { name: /^Код / }).click();
      await expect(dialog).toBeHidden();
      await expect(f.page.getByRole('button', { name: 'Режим ответа: Код', exact: true })).toBeVisible();
      await expect(f.input).toHaveValue('Черновик переживёт ошибку');
    } finally { await f.context.close(); }
  });
  await test('modes: pending preferences prevent sending in an unconfirmed mode', async () => {
    const f = await fixture({ modeDelay: 1200, fullModes: true, model: 'director' });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Подождать подтверждения');
      await f.page.getByRole('button', { name: /^Режим ответа:/ }).click();
      await f.page.getByRole('dialog', { name: 'Выбор режима', exact: true }).getByRole('button', { name: /^Наука / }).click();
      await expect(f.page.getByRole('button', { name: 'Отправить сообщение', exact: true, includeHidden: true })).toBeDisabled();
      assert.equal(f.state.sends.length, 0);
      await expect(f.page.getByRole('button', { name: 'Режим ответа: Наука', exact: true })).toBeEnabled();
      await f.input.press('Enter'); await expect.poll(() => f.state.sends.length).toBe(1);
      assert.equal(f.state.sends[0].model, 'scientist');
    } finally { await f.context.close(); }
  });
  await test('modes: upload locks settings and preserves the mode seen before another tab changed it', async () => {
    const f = await fixture({ uploadDelay: 1200 });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Разбери файл');
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles({ name: 'mode.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic file') });
      await f.input.press('Enter');
      await expect.poll(() => f.state.uploads.length).toBe(1);
      await expect(f.page.getByRole('button', { name: /^Режим ответа:/ })).toBeDisabled();
      f.state.selectedModel = 'studio';
      await expect.poll(() => f.state.sends.length).toBe(1);
      assert.equal(f.state.sends[0].model, 'auto');
    } finally { await f.context.close(); }
  });
  for (const width of [390, 1440]) await test(`modes: specialist profile access stays plan-gated ${width}`, async () => {
    const f = await fixture({ model: 'director', viewport: { width, height: 844 }, touch: width < 600 });
    try {
      await f.page.getByRole('button', { name: 'Режим ответа: Общий', exact: true }).click();
      const dialog = f.page.getByRole('dialog', { name: 'Выбор режима' });
      await expect(dialog.getByRole('button', { name: /^Код Нужен Pro[+]$/ })).toBeDisabled();
      await expect(dialog.getByRole('button', { name: /^Наука Нужен Pro[+]$/ })).toBeDisabled();
      await expect(dialog.getByText('Документы', { exact: true })).toHaveCount(0);
      assert.deepEqual(f.state.modeSelections || [], []);
    } finally { await f.context.close(); }
  });
  for (const theme of ['dark', 'light']) await test(`modes: mobile cards distinguish the selected mode ${theme}`, async () => {
    const f = await fixture({ theme, model: 'director', fullModes: true, viewport: { width: 390, height: 844 }, touch: true, reducedMotion: 'reduce' });
    try {
      await f.page.getByRole('button', { name: 'Режим ответа: Общий', exact: true }).tap();
      const dialog = f.page.getByRole('dialog', { name: 'Выбор режима' });
      await expect(dialog.locator('[data-mobile-featured]')).toHaveCount(1);
      const selected = dialog.getByRole('button', { name: /^Общий / });
      await expect(selected).toHaveAttribute('data-mobile-featured', 'true');
      assert.equal(await selected.evaluate(el => getComputedStyle(el.lastElementChild).backgroundColor),
        theme === 'dark' ? 'rgb(81, 189, 230)' : 'rgb(7, 106, 138)');
      await expect(dialog.getByRole('button', { name: /^Код / })).toContainText('Claude Fable может хранить данные');
      const overflow = await dialog.evaluate(el => el.scrollWidth > el.clientWidth + 1);
      assert.equal(overflow, false);
      await dialog.screenshot({ path: `${output}/mobile-mode-cards-${theme}.png`, animations: 'disabled' });
    } finally { await f.context.close(); }
  });
  await test('modes: unavailable Documents never resurfaces from a saved mode or suggestion', async () => {
    const f = await fixture({ model: 'docgen', handleRoute: async ({ path, route }) => {
      if (path !== '/conversations/chat-a/history') return false;
      await route.fulfill({ json: { items: [{ id: 'suggestion', role: 'assistant', content: 'Готов помочь с файлами.', search: [
        { query: '__mode_switch__', summary: JSON.stringify({ model: 'docgen', label: 'Документы', reason: 'Сборка по шаблону', accept: 'Перейти в Документы', done: 'Документы включены' }) },
      ] }], has_more: false } });
      return true;
    } });
    try {
      await expect(f.page.getByText('Готов помочь с файлами.', { exact: true })).toBeVisible();
      await expect(f.page.getByRole('button', { name: 'Режим ответа: Чат', exact: true })).toBeEnabled();
      await expect(f.page.getByRole('button', { name: 'Перейти в Документы', exact: true })).toHaveCount(0);
      await f.input.fill('Проверь файлы'); await f.input.press('Enter');
      await expect.poll(() => f.state.sends[0]?.model).toBe('auto');
    } finally { await f.context.close(); }
  });
  await test('modes: quality error preserves the last confirmed setting and recovers', async () => {
    const f = await fixture({ preferenceFailure: true });
    try {
      await expect(f.input).toBeEnabled(); await f.page.getByRole('button', { name: /^Режим ответа:/ }).click();
      const dialog = f.page.getByRole('dialog', { name: 'Выбор режима', exact: true });
      await expect(dialog.getByRole('radio', { name: 'Быстро', exact: true })).toBeVisible();

      await dialog.getByRole('radio', { name: 'Быстро', exact: true }).click();
      await expect(dialog.getByRole('alert')).toContainText('Не удалось подтвердить качество картинок');
      await expect(dialog.getByRole('radio', { name: 'Высокое', exact: true })).toHaveAttribute('aria-checked', 'true');
      f.state.preferenceFailure = false; await dialog.getByRole('radio', { name: 'Быстро', exact: true }).click();
      await expect(dialog.getByRole('radio', { name: 'Быстро', exact: true })).toHaveAttribute('aria-checked', 'true');
    } finally { await f.context.close(); }
  });
  for (const reducedMotion of ['reduce', 'no-preference']) await test(`modes: desktop settings keep the menu in place ${reducedMotion}`, async () => {
    const f = await fixture({ fullModes: true, model: 'director', viewport: { width: 1440, height: 800 }, reducedMotion });
    try {
      await f.page.getByRole('button', { name: /^Режим ответа:/ }).click();
      const dialog = f.page.getByRole('dialog', { name: 'Выбор режима' });
      const settings = dialog.getByRole('button', { name: 'Настройки ответа', exact: true });
      await expect(settings).toBeVisible();
      await expect.poll(async () => (await dialog.boundingBox()).y).toBeGreaterThan(24);
      await dialog.screenshot({ path: `${output}/desktop-modes-stable-${reducedMotion}.png`, animations: 'disabled' });
      const bounds = await dialog.boundingBox();
      expect(bounds.height).toBeLessThanOrEqual(401);
      await settings.click();
      await expect(dialog.getByRole('button', { name: 'К списку режимов', exact: true })).toBeVisible();
      await expect(dialog.getByRole('radio', { name: 'Высокое', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: /^Общий / })).toBeHidden();
      const selected = await dialog.boundingBox();
      assert(Math.abs(selected.y - bounds.y) < 1 && Math.abs(selected.height - bounds.height) < 1);
      const panel = dialog.locator('[id$="-desktop-settings"]');
      const duration = await panel.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration));
      assert.equal(duration < .05, reducedMotion === 'reduce');
      await dialog.screenshot({ path: `${output}/desktop-settings-stable-${reducedMotion}.png`, animations: 'disabled' });
      await dialog.getByRole('button', { name: 'К списку режимов', exact: true }).click();
      await expect(dialog.getByRole('button', { name: /^Общий / })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [390, 1024]) await test(`modes: work profiles remain reachable in a short window ${width}`, async () => {
    const f = await fixture({ fullModes: true, model: 'director', viewport: { width, height: 525 }, touch: width < 600, reducedMotion: 'reduce' });
    try {
      const workspace = f.page.getByRole('group', { name: 'Пространство ответа' });
      await expect(workspace.getByRole('button', { name: 'Оркестратор', exact: true })).toBeInViewport({ ratio: .99 });
      await f.page.getByRole('button', { name: 'Режим ответа: Общий', exact: true }).click();
      const dialog = f.page.getByRole('dialog', { name: 'Выбор режима' });
      const code = dialog.getByRole('button', { name: /^Код / });
      await code.scrollIntoViewIfNeeded();
      await expect(code).toBeInViewport({ ratio: .99 });
      await code.focus();
      await f.page.keyboard.press('Enter');
      await expect(f.page.getByRole('button', { name: 'Режим ответа: Код', exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('modes: reasoning failure is visible and does not change the switch', async () => {
    const f = await fixture({ preferenceFailure: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.page.getByRole('button', { name: /^Режим ответа:/ }).click();
      const modePanel = f.page.getByRole('dialog', { name: 'Выбор режима' });

      const toggle = modePanel.getByRole('switch', { name: 'Глубокие размышления', exact: true });
      await expect(toggle).toHaveAttribute('aria-checked', 'true'); await toggle.click();
      await expect(modePanel.getByRole('alert').filter({ hasText: 'Не удалось подтвердить настройку размышлений' })).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      f.state.preferenceFailure = false; await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
    } finally { await f.context.close(); }
  });
  await test('modes: a saved Research selection returns to Chat', async () => {
    const f = await fixture({ model: 'gpt-6-sol', fullModes: true });
    try {
      await expect(f.page.getByRole('button', { name: 'Режим ответа: Чат' })).toBeEnabled();
      await f.input.fill('Проверь источники и приведи ссылки');
      await f.input.press('Enter');
      await expect.poll(() => f.state.sends[0]?.model).toBe('auto');
    } finally { await f.context.close(); }
  });
  await test('modes: image edit can be cancelled without losing an attached document', async () => {
    const f = await fixture({ imageHistory: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.page.getByRole('button', { name: 'Изменить', exact: true }).click();
      await f.input.fill('Проанализируй документ');
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles({ name: 'proposal.pdf', mimeType: 'application/pdf', buffer: Buffer.from('Synthetic PDF') });
      await expect(f.page.getByRole('alert')).toContainText('подходят только изображения');
      await expect(f.page.getByRole('button', { name: 'Отправить сообщение', exact: true, includeHidden: true })).toBeDisabled();
      await f.page.getByRole('button', { name: 'Вернуться к чату', exact: true }).click();
      await expect(f.page.getByRole('button', { name: 'Отправить сообщение', exact: true, includeHidden: true })).toBeEnabled();
      await expect(f.page.getByText('proposal.pdf', { exact: true })).toBeVisible();
      await expect(f.input).toHaveValue('Проанализируй документ');
    } finally { await f.context.close(); }
  });

  await test('experience: files and draft survive refresh on this device', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Мой сохранённый черновик');
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles({ name: 'local-draft.txt', mimeType: 'text/plain', buffer: Buffer.from('Private local attachment') });
      await expect(f.page.getByText('local-draft.txt', { exact: true })).toBeVisible();
      await expect.poll(() => f.page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => { const request = indexedDB.open('bitthink-drafts', 1); request.onsuccess = () => resolve(request.result); request.onerror = reject; });
        return await new Promise(resolve => { const request = db.transaction('drafts').objectStore('drafts').get('audit-user:chat-a'); request.onsuccess = () => resolve(request.result?.files?.length || 0); });
      })).toBe(1);
      await f.page.reload();
      await expect(f.input).toHaveValue('Мой сохранённый черновик');
      await expect(f.page.getByText('local-draft.txt', { exact: true })).toBeVisible();
      assert.equal(f.state.uploads.length, 0);
    } finally { await f.context.close(); }
  });
  await test('experience: delivery recovers a lost receipt without duplicate execution', async () => {
    const f = await fixture({ dropFirstReceipt: true });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Проверка подтверждения'); await f.input.press('Enter');
      await expect(f.page.getByText('Ответ сохранён до переподключения.', { exact: true })).toBeVisible();
      await expect(f.input).toHaveValue('');
      assert.equal(f.state.sends.length, 1);
      assert(f.state.deliveryAttempts.length >= 2);
      assert.equal(new Set(f.state.deliveryAttempts).size, 1);
    } finally { await f.context.close(); }
  });
  await test('experience: search keyboard, reset and draft', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Черновик для первой беседы');
      await f.page.keyboard.press('Control+k');
      const field = f.page.getByRole('textbox',{name:'В переписке и названиях файлов'});
      await expect(field).toBeFocused();
      await field.fill('Несуществующая фраза');
      await field.press('Enter');
      await expect(f.page.getByText('Ничего не найдено. Попробуйте другую фразу.')).toBeVisible();
      await field.press('Escape');
      await expect(f.input).toHaveValue('Черновик для первой беседы');
      await f.page.keyboard.press('Control+k');
      await expect(field).toHaveValue('');
      await field.press('ArrowDown');
      await expect(field).toHaveAttribute('aria-activedescendant','conversation-hit-0');
      await expect.poll(() => field.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
      await f.page.screenshot({path:output+'/chat-switcher.png'});
      await field.press('Enter');
      await expect(f.page).toHaveURL(/c=chat-b/);
    } finally { await f.context.close(); }
  });
  for (const width of [320, 1440]) await test(`experience: search opens matching message and drawers fit ${width}`, async () => {
    const f = await fixture({ viewport: { width, height: 900 }, handleRoute: async ({ path, route }) => {
      if (path === '/conversations/search') { await route.fulfill({ json: [{ id: 'chat-b', title: 'Условия договора', snippet: 'Предоплата тридцать процентов.', message_id: 123 }] }); return true; }
      return false;
    } });
    try {
      await expect(f.input).toBeEnabled();
      const menu = f.page.getByRole('button', { name: 'Открыть список бесед', exact: true }); if (await menu.isVisible()) await menu.click();
      await f.page.getByRole('navigation', { name: 'Беседы и проекты', exact: true }).getByRole('button', { name: 'Поиск бесед', exact: true }).click();
      await f.page.getByRole('textbox', { name: 'Найти беседу', exact: true }).fill('Предоплата');
      await f.page.getByRole('button', { name: 'Искать в переписке и файлах', exact: true }).click();
      await expect(f.page.getByText('Предоплата тридцать процентов.', { exact: true })).toBeVisible();
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await expect.poll(() => f.page.getByRole('heading', { name: 'Мои беседы и задачи' }).evaluate(element => { const r = element.closest('.MuiDrawer-paper').getBoundingClientRect(); return r.x >= -1 && r.right <= innerWidth + 1; })).toBe(true);
      await f.page.screenshot({ path: `${output}/experience-search-${width}.png`, fullPage: true });
      await f.page.getByRole('button', { name: /Условия договора Предоплата/ }).click();
      await expect(f.page).toHaveURL(/c=chat-b&m=123/);
    } finally { await f.context.close(); }
  });
  await test('experience: trash restores a conversation and task controls reach the right job', async () => {
    const f = await fixture({ handleRoute: async ({ path, method, route, state }) => {
      if (path === '/conversations/trash') { await route.fulfill({ json: state.restored ? [] : [{ id: 'deleted', title: 'Удалённая беседа' }] }); return true; }
      if (path === '/conversations/deleted/restore') { state.restored = true; await route.fulfill({ json: { ok: true } }); return true; }
      if (path === '/chat/activity') { await route.fulfill({ json: [{ id: 'job-1', conversation_id: 'chat-a', prompt: 'Долгая проверка', status: 'running', progress: 'Проверяю источники', kind: 'chat' }] }); return true; }
      if (path === '/chat/activity/job-1/stop' && method === 'POST') { state.stopped = true; await route.fulfill({ json: { ok: true } }); return true; }
      return false;
    } });
    try {
      await expect(f.input).toBeEnabled(); await f.page.getByRole('button', { name: 'Ещё', exact: true }).click();
      await f.page.getByRole('menuitem', { name: 'Корзина', exact: true }).click();
      await expect(f.page.getByText('Удалённая беседа', { exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Восстановить', exact: true }).click(); await expect(f.page.getByText('Корзина пуста.', { exact: true })).toBeVisible();
      await f.page.getByRole('tab', { name: 'Задачи', exact: true }).click();
      await expect(f.page.getByText('Долгая проверка', { exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Остановить', exact: true }).click(); await expect.poll(() => f.state.stopped).toBe(true);
      await f.page.screenshot({ path: `${output}/experience-tasks.png`, fullPage: true });
    } finally { await f.context.close(); }
  });
  await test('experience: older history loads without losing the current conversation', async () => {
    const f = await fixture({ handleRoute: async ({ path, route, state }) => {
      if (path === '/conversations/chat-a/history') {
        (state.historyRequests ||= []).push(route.request().url());
        const before = new URL(route.request().url()).searchParams.has('before');
        await route.fulfill({ json: { items: before ? [{ id: 'chat-a_0', role: 'user', content: 'Самое раннее сообщение' }] : [{ id: 'chat-a_80', role: 'assistant', content: 'Последняя часть переписки' }], has_more: !before, before: before ? 1 : 81, has_newer: false } }); return true;
      } return false;
    } });
    try {
      await expect(f.page.getByText('Последняя часть переписки', { exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Предыдущие сообщения', exact: true }).click();
      await expect(f.page.locator('#main').getByText('Самое раннее сообщение', { exact: true })).toBeVisible();
      await expect(f.page.getByText('Последняя часть переписки', { exact: true })).toBeVisible();
      await expect(f.page).toHaveURL(/c=chat-a/);
    } finally { await writeFile(`${output}/history-debug.txt`, JSON.stringify({ requests: f.state.historyRequests, text: await f.page.locator('body').innerText() })); await f.page.screenshot({ path: `${output}/history-debug.png` }); await f.context.close(); }
  });
  for (const width of [320, 1440]) await test('experience: a guided scenario prepares a draft without sending it ' + width, async () => {
    const f = await fixture({ viewport: { width, height: 900 }, handleRoute: async ({ path, route, history }) => {
      if (path.endsWith('/history')) { await route.fulfill({ json: { items: [], has_more: false, before: null, has_newer: false } }); return true; } return false;
    } });
    try {
      await expect(f.input).toBeEnabled();
      const group = f.page.getByRole('group', { name: 'С чего начать', exact: true });
      await expect(group).toHaveCount(1);
      await expect(group.getByRole('button')).toHaveCount(5);
      for (const [label, prompt] of [
        ['Разобрать документ', /Разбери прикреплённый документ/],
        ['Сравнить предложения', /Сравни предложения/],
        ['Подготовить презентацию', /Создай презентацию\. Тема:/],
        ['Что нового в мире', /Что главное произошло сегодня/],
        ['Найти ошибку в коде', /Помоги найти ошибку/],
      ]) {
        await expect(f.page.getByRole('button', { name: label, exact: true })).toHaveCount(1);
        await group.getByRole('button', { name: label, exact: true }).click();
        await expect(f.input).toHaveValue(prompt);
        assert.equal(f.state.sends.length, 0);
      }
      assert.ok(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await f.input.fill('');
      await f.page.screenshot({ path: `${output}/unified-starters-${width}.png` });
    } finally { await f.context.close(); }
  });
  await test('switching: restoring an existing conversation never mounts the welcome screen', async () => {
    const f = await fixture({ observeWelcome: true, listDelay: 250, historyDelay: { 'chat-a': 250 } });
    try {
      await expect(f.page.getByText('Ответ первой беседы. Здесь удобно читать и продолжать работу.', { exact: true })).toBeVisible();
      assert.deepEqual(await f.page.evaluate(() => window.auditWelcomeMounts), [], 'restoring history must not render the new-chat welcome screen');
    } finally { await f.context.close(); }
  });
  for (const width of [1440, 390]) await test('switching: cold and cached conversations never mount the welcome screen ' + width, async () => {
    const f = await fixture({ observeWelcome: true, viewport: { width, height: 844 }, touch: width < 900, historyDelay: { 'chat-b': 450 } });
    try {
      await expect(f.page.getByText('Ответ первой беседы. Здесь удобно читать и продолжать работу.', { exact: true })).toBeVisible();
      await f.page.evaluate(() => { window.auditWelcomeMounts = []; });
      await f.select('Вторая беседа');
      await expect(f.page.getByText('Ответ второй беседы.', { exact: true })).toBeVisible();
      await f.select('Первая беседа');
      await expect(f.page.getByText('Ответ первой беседы. Здесь удобно читать и продолжать работу.', { exact: true })).toBeVisible();
      await f.select('Вторая беседа');
      await expect(f.page.getByText('Ответ второй беседы.', { exact: true })).toBeVisible();
      assert.deepEqual(await f.page.evaluate(() => window.auditWelcomeMounts), [], 'neither a slow history nor a cached history may show welcome content');
    } finally { await f.context.close(); }
  });
  await test('switching: a genuinely new conversation still shows the welcome screen', async () => {
    const f = await fixture();
    try {
      await expect(f.page.getByText('Ответ первой беседы. Здесь удобно читать и продолжать работу.', { exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Новый вопрос', exact: true }).click();
      await expect(f.page.getByText('С чего начнём?', { exact: true })).toBeVisible();
      await expect(f.input).toBeEnabled();
    } finally { await f.context.close(); }
  });
  await test('sidebar: desktop drag moves a chat into the project', async () => {
    const f = await sidebarFixture();
    try {
      const source = f.sidebar.getByRole('button', { name: 'Открыть беседу Первая беседа', exact: true });
      const target = f.sidebar.getByRole('button', { name: /^Презентация продукта/ });
      await source.dragTo(target);
      await expect.poll(() => f.state.moves?.length).toBe(1);
      assert.deepEqual(f.state.moves[0], { id: 'chat-a', pid: 'demo' });
      await expect(f.sidebar.getByRole('button', { name: 'Открыть беседу Первая беседа', exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('sidebar: compact rail restores focus, search and persisted width', async () => {
    const f = await sidebarFixture({ reducedMotion: 'reduce' });
    try {
      await expect(f.sidebar.getByRole('heading', { name: 'Недавние', exact: true })).toBeVisible();
      await expect(f.sidebar.getByRole('heading', { name: 'Проекты', exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Свернуть панель' }).click();
      const rail = f.page.getByRole('navigation', { name: 'Свернутая панель бесед' });
      await expect(f.page.getByRole('button', { name: 'Развернуть панель' })).toBeFocused();
      await f.page.keyboard.press('Control+k');
      await expect(f.page.getByRole('textbox', { name: 'Поиск бесед и команд', exact: true })).toBeVisible();
      await f.page.keyboard.press('Escape');
      await f.page.reload();
      await expect(rail).toBeVisible();
      await f.page.getByRole('button', { name: 'Развернуть панель' }).click();
      await expect(f.page.getByRole('button', { name: 'Свернуть панель' })).toBeFocused();
      await f.sidebar.getByRole('button', { name: 'Ещё разделы', exact: true }).click();
      await expect(f.page.getByRole('menuitem', { name: 'Корзина' })).toBeVisible();
      await expect(f.page.getByRole('menuitem', { name: 'Бит Клиент' })).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('sidebar: recent conversations have a compact preview', async () => {
    const f = await fixture({ handleRoute: async ({ path, method, route }) => {
      if (path !== '/conversations' || method !== 'GET') return false;
      await route.fulfill({ json: Array.from({ length: 10 }, (_, index) => ({
        id: index === 0 ? 'chat-a' : 'recent-' + index, title: 'Беседа ' + index, message_count: 2, is_active: index === 0,
        updated_at: new Date(Date.UTC(2026, 11, 11 - index)).toISOString(),
      })) });
      return true;
    } });
    try {
      const sidebar = f.page.getByRole('navigation', { name: 'Беседы и проекты', exact: true });
      await expect(sidebar.getByRole('button', { name: /^Открыть беседу Беседа / })).toHaveCount(7);
      await sidebar.getByRole('button', { name: 'Показать ещё беседы' }).click();
      await expect(sidebar.getByRole('button', { name: /^Открыть беседу Беседа / })).toHaveCount(10);
    } finally { await f.context.close(); }
  });
  await test('sidebar: focus a project and return to all projects', async () => {
    const f = await sidebarFixture({ startPath: '/chat?c=chat-b' });
    try {
      const back = f.sidebar.getByRole('button', { name: /Все проекты/ });
      await expect(back).toBeVisible();
      await expect(f.sidebar.getByRole('button', {name:'Открыть беседу Вторая беседа',exact:true})).toBeVisible();
      const unrelated = f.sidebar.getByRole('button', {name:'Открыть беседу Первая беседа',exact:true});
      await expect(unrelated).toBeHidden();
      await back.click();
      await expect(unrelated).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('sidebar: search includes project chats and restores the grouped list', async () => {
    const f = await sidebarFixture();
    try {
      await f.sidebar.getByRole('button', { name: 'Поиск бесед', exact: true }).click();
      const search = f.sidebar.getByRole('textbox', { name: 'Найти беседу', exact: true });
      await search.fill('Вторая');
      await expect(f.sidebar.getByRole('button', { name: 'Открыть беседу Вторая беседа', exact: true })).toBeVisible();
      await expect(f.sidebar.getByText('Презентация продукта', { exact: true })).toBeVisible();
      await expect(f.sidebar.getByRole('heading', { name: 'Проекты', exact: true })).toHaveCount(0);
      await search.fill('Нет такой беседы');
      await expect(f.sidebar.getByText('Беседа не найдена', { exact: true })).toBeVisible();
      await f.sidebar.getByRole('button', { name: 'Очистить поиск', exact: true }).click();
      await expect(f.sidebar.getByRole('heading', { name: 'Проекты', exact: true })).toBeVisible();
      await expect(f.sidebar.getByRole('button', { name: 'Открыть беседу Первая беседа', exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  for (const width of [1440, 320]) await test('sidebar: consistent actions, inline editing and move navigation ' + width, async () => {
    const f = await sidebarFixture({ viewport: { width, height: 900 }, touch: width < 900 });
    try {
      const actions = f.sidebar.getByRole('button', { name: 'Действия с беседой Первая беседа', exact: true });
      await actions.focus(); await actions.press('Enter');
      await f.page.getByRole('menuitem', { name: 'Переименовать', exact: true }).click();
      const name = f.sidebar.getByRole('textbox', { name: 'Название беседы', exact: true });
      await expect(name).toBeFocused();
      await name.fill('Несохранённое название'); await name.press('Escape');
      await expect(actions).toBeAttached();
      await actions.focus(); await actions.press('Enter');
      await f.page.getByRole('menuitem', { name: 'Переименовать', exact: true }).click();
      await name.fill('План презентации'); await name.press('Enter');
      await expect(f.sidebar.getByRole('button', { name: 'Открыть беседу План презентации', exact: true })).toBeVisible();
      assert.deepEqual(f.state.renames, ['План презентации']);
      const renamedActions = f.sidebar.getByRole('button', { name: 'Действия с беседой План презентации', exact: true });
      await renamedActions.focus(); await renamedActions.press('Enter');
      await f.page.getByRole('menuitem', { name: 'Переместить в проект…', exact: true }).click();
      await expect(f.page.getByRole('menuitem', { name: 'Переименовать', exact: true })).toHaveCount(0);
      await f.page.getByRole('menuitem', { name: 'Назад', exact: true }).click();
      await f.page.getByRole('menuitem', { name: 'Переместить в проект…', exact: true }).click();
      await f.page.getByRole('menuitem', { name: 'Презентация продукта', exact: true }).click();
      await expect.poll(() => f.state.moves?.length).toBe(1);
      const nested = f.sidebar.getByRole('button', { name: 'Открыть беседу План презентации', exact: true });
      await expect(nested).toBeVisible();
      const nestedActions = f.sidebar.getByRole('button', { name: 'Действия с беседой План презентации', exact: true });
      if (width < 900) {
        await expect.poll(async () => { const bounds = await nestedActions.boundingBox(); return Boolean(bounds && bounds.width >= 44 && bounds.height >= 44); }).toBe(true);
        assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      }
      await nestedActions.focus(); await nestedActions.press('Enter');
      await f.page.getByRole('menuitem', { name: 'Удалить', exact: true }).click();
      await f.page.getByRole('button', { name: 'Отмена', exact: true }).click();
      await expect(nested).toBeVisible();
      assert.equal(await f.sidebar.getByRole('button', { name: 'Действия с беседой Общий чат команды', exact: true }).count(), 0);
    } finally { await f.context.close(); }
  });
  await test('architecture: a burst of frames is consumed in order without a saved-answer fallback', async () => {
    const f = await fixture({ streamBurst: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Проверка потока'); await f.input.press('Enter');
      await expect.poll(() => Boolean(f.state.burstAnswer)).toBe(true);
      await expect(f.page.getByText(f.state.burstAnswer.trim(), { exact: true })).toBeVisible();
      assert.equal(f.state.sends.length, 1);
    } finally { await f.context.close(); }
  });
  await test('architecture: interrupted durable job is visible once after reconnect', async () => {
    const text = 'Выполнение было прервано перезапуском обработчика. Повторите запрос.';
    const f = await fixture({ handleRoute: async ({ path, route }) => {
      if (path !== '/chat/jobs') return false;
      await route.fulfill({ json: { jobs: [{ conversation_id: 'chat-a', thinking: false, error: text, text: '' }] } }); return true;
    } });
    try {
      await expect(f.input).toBeEnabled();
      await expect(f.page.getByText(text, { exact: true })).toHaveCount(1);
      await f.page.reload();
      await expect(f.page.getByText(text, { exact: true })).toHaveCount(1);
      await expect(f.input).toBeEnabled();
    } finally { await f.context.close(); }
  });
  await test('architecture: diagnostics exclude content, tokens and invitation URLs', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await f.page.evaluate(async () => {
        const { reportClientError } = await import('/src/api/diagnostics.ts');
        history.replaceState({}, '', '/join/PRIVATE_INVITE?token=PRIVATE_TOKEN');
        const error = new Error('PRIVATE_MESSAGE');
        error.stack = 'Error: PRIVATE_MESSAGE\n at f (https://bit-think.space/assets/ChatPage-fixture.js:2:3)';
        reportClientError(error, 'render');
        reportClientError(error, 'render');
      });
      await expect.poll(() => f.state.diagnostics?.length).toBe(1);
      const report = f.state.diagnostics[0];
      assert.equal(report.route, '/join/:token');
      assert.equal(report.frames[0].file, 'ChatPage-fixture.js');
      assert(!JSON.stringify(report).includes('PRIVATE_'));
      assert.deepEqual(Object.keys(report).sort(), ['build', 'category', 'frames', 'report_id', 'route']);
    } finally { await f.context.close(); }
  });
  await test('navigation: deep links keep the selected conversation in the address', async () => {
    const f = await fixture({ startPath: '/chat?c=chat-b', observeWelcome: true });
    try {
      await expect(f.page.getByText('Вопрос второй беседы', { exact: true }).first()).toBeVisible();
      assert.equal(new URL(f.page.url()).searchParams.get('c'), 'chat-b');
      assert.deepEqual(await f.page.evaluate(() => window.auditWelcomeMounts), []);
    } finally { await f.context.close(); }
  });
  await test('navigation: conversation opens before its slow selection is saved', async () => {
    const f = await fixture({ delay: { 'chat-b': 1600 } });
    try {
      await expect(f.input).toBeEnabled();
      await f.select('Вторая беседа');
      await baseExpect(f.page.getByText('Вопрос второй беседы', { exact: true }).first()).toBeVisible({ timeout: 800 });
      assert.equal(new URL(f.page.url()).searchParams.get('c'), 'chat-b');
      await expect.poll(() => f.state.activeId).toBe('chat-b');
    } finally { await f.context.close(); }
  });
  await test('navigation: Back and Forward restore conversation and draft', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Черновик первой беседы');
      await f.select('Вторая беседа');
      await expect(f.page.getByText('Вопрос второй беседы', { exact: true }).first()).toBeVisible();
      await f.input.fill('Черновик второй беседы');
      await f.page.goBack();
      await expect(f.page.getByText('Вопрос первой беседы', { exact: true }).first()).toBeVisible();
      await expect(f.input).toHaveValue('Черновик первой беседы');
      await f.page.goForward();
      await expect(f.page.getByText('Вопрос второй беседы', { exact: true }).first()).toBeVisible();
      await expect(f.input).toHaveValue('Черновик второй беседы');
      assert.equal(f.state.socketAuths, 1);
    } finally { await f.context.close(); }
  });
  await test('navigation: rapid selections persist in the same order as the screen', async () => {
    const f = await fixture({ delay: { 'chat-b': 900 } });
    try {
      await expect(f.input).toBeEnabled();
      await f.select('Вторая беседа');
      await f.select('Первая беседа');
      await expect(f.page.getByText('Вопрос первой беседы', { exact: true }).first()).toBeVisible();
      await expect.poll(() => f.state.activations?.slice(-2)).toEqual(['chat-b', 'chat-a']);
      assert.equal(f.state.activeId, 'chat-a');
      assert.equal(new URL(f.page.url()).searchParams.get('c'), 'chat-a');
    } finally { await f.context.close(); }
  });
  for (const width of [1440, 390]) await test('navigation: chat settings and billing preserve the last selection before it is saved ' + width, async () => {
    const f = await fixture({ delay: { 'chat-b': 3000 }, viewport: { width, height: 844 }, touch: width < 900 });
    try {
      await expect(f.input).toBeEnabled();
      await f.select('Вторая беседа');
      await expect(f.page.getByText('Вопрос второй беседы', { exact: true }).first()).toBeVisible();
      await f.input.fill('Черновик во второй беседе');
      for (const [menu, heading] of [['Настройки', 'Настройки'], ['Кабинет', 'Кабинет']]) {
        await f.page.getByRole('button', { name: 'Аккаунт', exact: true }).last().click();
        await f.page.getByRole('menuitem', { name: menu, exact: true }).click();
        await expect(f.page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
        assert.equal(await f.page.evaluate(() => window.scrollY), 0);
        if (width < 900) await f.page.getByRole('button', { name: 'Меню', exact: true }).click();
        await f.page.getByRole('link', { name: 'Чат', exact: true }).click();
        await expect(f.page.getByText('Вопрос второй беседы', { exact: true }).first()).toBeVisible();
        await expect(f.input).toHaveValue('Черновик во второй беседе');
        assert.equal(new URL(f.page.url()).searchParams.get('c'), 'chat-b');
      }
      assert.equal(f.state.socketAuths, 1);
    } finally { await f.context.close(); }
  });
  await test('navigation: failed conversation list offers retry instead of a new-chat screen', async () => {
    const f = await fixture({ listFailure: true, handleRoute: async ({ path, route, state }) => {
      if (path === '/conversations' && state.listFailure) { await route.fulfill({ status: 503, json: { detail: 'Temporary outage' } }); return true; }
    } });
    try {
      await expect(f.page.getByRole('alert')).toContainText('Не удалось загрузить список бесед');
      f.state.listFailure = false;
      await f.page.getByRole('button', { name: 'Повторить загрузку', exact: true }).click();
      await expect(f.page.getByText('Вопрос первой беседы', { exact: true }).first()).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('navigation: runtime error does not blame the connection and allows returning to chat', async () => {
    const f = await fixture({ runtimeSettingsError: true, startPath: '/settings' });
    try {
      await expect(f.page.getByRole('alert')).toContainText('В этом разделе произошла ошибка');
      await expect(f.page.getByRole('alert')).not.toContainText('соединение');
      await expect(f.page.getByRole('button', { name: 'Открыть заново', exact: true })).toBeVisible();
      await f.page.getByRole('link', { name: 'Вернуться в чат', exact: true }).click();
      await expect(f.input).toBeEnabled();
    } finally { await f.context.close(); }
  });
  await test('navigation: a transient chat download recovers with one bounded refresh', async () => {
    const f = await fixture({ failChatChunkOnce: true });
    try {
      await expect(f.input).toBeEnabled();
      await expect(f.page.getByText('Вопрос первой беседы', { exact: true }).first()).toBeVisible();
      assert(await f.page.evaluate(() => Boolean(sessionStorage.getItem('bit-think-route-refresh'))));
    } finally { await f.context.close(); }
  });
  await test('navigation: persistent chat download failure never loops document refreshes', async () => {
    const f = await fixture({ failChatChunkPersistent: true });
    try {
      await expect.poll(() => f.state.chatDownloadAttempts).toBe(2);
      await expect(f.page.getByRole('alert')).toContainText('Не удалось загрузить раздел');
      await expect(f.page.getByRole('button', { name: 'Повторить загрузку', exact: true })).toBeVisible();
      // Long enough for another automatic document navigation to be observed.
      await f.page.waitForTimeout(500);
      assert.equal(f.state.chatDownloadAttempts, 2);
    } finally { await f.context.close(); }
  });
  await test('navigation: a section failure preserves unsent attachments and the live connection', async () => {
    const f = await fixture({ failSettingsChunk: true, allowAutoRecovery: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Черновик с файлом');
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('draft') });
      await f.page.getByRole('button', { name: 'Аккаунт', exact: true }).last().click();
      await f.page.getByRole('menuitem', { name: 'Настройки', exact: true }).click();
      await expect(f.page.getByRole('alert')).toContainText('Не удалось загрузить раздел');
      await f.page.getByRole('link', { name: 'Вернуться в чат', exact: true }).click();
      await expect(f.input).toHaveValue('Черновик с файлом');
      await expect(f.page.getByRole('button', { name: 'Убрать draft.txt', exact: true })).toBeVisible();
      assert.equal(f.state.socketAuths, 1);
    } finally { await f.context.close(); }
  });
  for (const width of [1440, 320]) await test('navigation: error recovery controls fit and retry runtime failures ' + width, async () => {
    const f = await fixture({ runtimeSettingsError: true, startPath: '/settings', viewport: { width, height: 720 }, theme: width === 320 ? 'light' : 'dark' });
    try {
      await expect(f.page.getByRole('alert')).toContainText('В этом разделе произошла ошибка');
      const retry = f.page.getByRole('button', { name: 'Открыть заново', exact: true });
      await reachable(retry, f.page, 'Retry after runtime failure');
      await reachable(f.page.getByRole('link', { name: 'Вернуться в чат', exact: true }), f.page, 'Return from runtime failure');
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await f.page.screenshot({ path: `${output}/route-error-${width}.png`, animations: 'disabled' });
      await f.page.evaluate(() => { window.auditRuntimeRecovered = true; });
      await retry.click();
      await expect(f.page.getByText('Раздел восстановлен', { exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('connection: answer completed in settings is restored once on return', async () => {
    const f = await fixture({ holdAnswer: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Продолжить ответ в фоне'); await f.input.press('Enter');
      await expect.poll(() => Boolean(f.state.finishHeldAnswer)).toBe(true);
      await f.page.getByRole('button', { name: 'Аккаунт', exact: true }).last().click();
      await f.page.getByRole('menuitem', { name: 'Настройки', exact: true }).click();
      await expect(f.page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
      f.state.finishHeldAnswer();
      await f.page.getByRole('link', { name: 'Чат', exact: true }).click();
      await expect(f.page.getByText('Ответ завершён в другом разделе.', { exact: true })).toHaveCount(1);
      await expect(f.input).toBeEnabled();
      assert.equal(f.state.socketAuths, 1);
    } finally { await f.context.close(); }
  });
  await test('connection: failed section download offers recovery without losing chat access', async () => {
    const f = await fixture({ failSettingsChunk: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Черновик после сетевого сбоя');
      await f.page.getByRole('button', { name: 'Аккаунт', exact: true }).last().click();
      await f.page.getByRole('menuitem', { name: 'Настройки', exact: true }).click();
      await expect(f.page.getByRole('alert')).toContainText('Не удалось загрузить раздел');
      await expect(f.page.getByRole('button', { name: 'Повторить загрузку', exact: true })).toBeVisible();
      await f.page.getByRole('link', { name: 'Вернуться в чат', exact: true }).click();
      await expect(f.input).toHaveValue('Черновик после сетевого сбоя');
      assert.equal(f.state.socketAuths, 1);
    } finally { await f.context.close(); }
  });
  await test('connection: section navigation preserves socket and composer draft', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await expect.poll(() => f.state.socketAuths).toBe(1);
      const connections = f.state.socketConnections;
      const closes = f.state.socketCloses || 0;
      await f.input.fill('Вернуться к этому черновику');
      for (const [menu, heading] of [['Настройки', 'Настройки'], ['Кабинет', 'Кабинет']]) {
        await f.page.getByRole('button', { name: 'Аккаунт', exact: true }).last().click();
        await f.page.getByRole('menuitem', { name: menu, exact: true }).click();
        await expect(f.page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
        assert.equal(f.state.socketConnections, connections, 'navigation must reuse the authenticated connection');
        await f.page.getByRole('link', { name: 'Чат', exact: true }).click();
        await expect(f.input).toHaveValue('Вернуться к этому черновику');
        assert.equal(f.state.socketConnections, connections);
        assert.equal(f.state.socketCloses || 0, closes);
      }
    } finally { await f.context.close(); }
  });
  await test('connection: silent socket recovers without waiting for TCP close', async () => {
    const f = await fixture({ clock: true, silentFirstSocket: true });
    try {
      await expect(f.input).toBeEnabled();
      await expect.poll(() => f.state.socketAuths).toBe(1);
      await f.page.clock.runFor(26000);
      await expect.poll(() => f.state.socketAuths).toBe(2);
      await f.input.fill('Сообщение после восстановления');
      await f.input.press('Enter');
      await expect.poll(() => f.state.sends.length).toBe(1);
      assert.equal(f.state.sends[0].content, 'Сообщение после восстановления');
    } finally { await f.context.close(); }
  });
  await test('connection: returning to chat does not replay consumed reply chunks', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await expect.poll(() => f.state.socketAuths).toBe(1);
      const connections = f.state.socketConnections;
      await f.input.fill('Первое сообщение'); await f.input.press('Enter');
      await expect(f.page.getByText('Проверенный новый ответ.', { exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Аккаунт', exact: true }).last().click();
      await f.page.getByRole('menuitem', { name: 'Настройки', exact: true }).click();
      await expect(f.page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
      await f.page.getByRole('link', { name: 'Чат', exact: true }).click();
      await expect(f.page.getByText('Проверенный новый ответ.', { exact: true })).toHaveCount(1);
      assert.equal(f.state.sends.length, 1);
      assert.equal(f.state.socketConnections, connections);
    } finally { await f.context.close(); }
  });
  await test('journey: answer mode sheet stays above a simulated keyboard and can be closed', async () => {
    const f = await fixture({ model: 'director', viewport: { width: 390, height: 844 }, touch: true });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Сохранить запрос при выборе режима');
      await f.page.evaluate(() => {
        Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 360 });
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await f.page.getByRole('button', { name: 'Режим ответа: Общий', exact: true }).click();
      const heading = f.page.getByText('Профиль Оркестратора', { exact: true });
      await expect.poll(async () => { const b = await heading.boundingBox(); return b.y + b.height; }).toBeLessThanOrEqual(360);
      const settings = f.page.getByRole('tab', { name: 'Настройки ответа', exact: true });
      await settings.click();
      await expect(settings).toHaveAttribute('aria-selected', 'true');
      const quality = f.page.getByRole('radio', { name: 'Высокое', exact: true });
      await quality.scrollIntoViewIfNeeded();
      await expect(quality).toBeInViewport();
      await expect(heading).toBeInViewport();
      await f.page.getByRole('button', { name: 'Закрыть выбор режима', exact: true }).click();
      await expect(heading).toBeHidden();
      await expect(f.input).toHaveValue('Сохранить запрос при выборе режима');
    } finally { await f.context.close(); }
  });
  await test('journey: orchestrator skill import failure remains visible and Escape returns focus', async () => {
    const f = await fixture({ model: 'director', viewport: { width: 390, height: 844 }, touch: true, handleRoute: async ({ path, route }) => {
      if (path === '/skills') { await route.fulfill({ json: { items: [] } }); return true; }
      if (path === '/skills/import') { await route.fulfill({ status: 400, json: { detail: 'В архиве нет SKILL.md' } }); return true; }
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора', exact: true }).click();
      const panel = f.page.getByRole('region', { name: 'Инструменты Оркестратора', exact: true });
      await panel.getByRole('button', { name: /^Навыки/ }).click();
      await panel.locator('input[type=file]').setInputFiles({ name: 'skill.zip', mimeType: 'application/zip', buffer: Buffer.from('invalid') });
      await expect(panel.getByRole('alert')).toContainText('В архиве нет SKILL.md');
      await panel.getByRole('button', { name: 'Закрыть инструменты', exact: true }).focus();
      await f.page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора', exact: true })).toBeFocused();
    } finally { await f.context.close(); }
  });
  await test('journey: clarification shortcuts do not steal Enter from navigation buttons', async () => {
    const f = await fixture({ clarify: true, handleRoute: async ({ path, route }) => {
      if (path === '/conversations/chat-a/files') { await route.fulfill({ json: [] }); return true; }
    } });
    try {
      await expect(f.page.getByText('Какой формат результата нужен?', { exact: true }).first()).toBeVisible();
      const files = f.page.getByRole('button', { name: 'Файлы беседы', exact: true });
      await files.focus(); await files.press('Enter');
      await expect(f.page.getByRole('button', { name: 'Закрыть библиотеку', exact: true })).toBeVisible();
      assert.deepEqual(f.state.sends, [], 'Opening files must not skip and submit clarification');
      await f.page.getByRole('button', { name: 'Закрыть библиотеку', exact: true }).click();
      await expect(f.page.getByText('Какой формат результата нужен?', { exact: true }).first()).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('journey: visual viewport shrink keeps the composer above a simulated keyboard', async () => {
    const f = await fixture({ model: 'director', viewport: { width: 390, height: 844 }, touch: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Текст при открытой клавиатуре. '.repeat(30));
      await f.page.evaluate(() => {
        Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 360 });
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await expect.poll(async () => (await f.input.boundingBox())?.y).toBeGreaterThanOrEqual(54);
      await f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора', exact: true }).click();
      const send = f.page.getByRole('button', { name: 'Отправить сообщение', exact: true });
      await expect.poll(async () => { const b = await send.boundingBox(); return b.y + b.height; }).toBeLessThanOrEqual(360);
      const input = await f.input.boundingBox(); assert(input.y >= 54 && input.y + input.height <= 360);
      await f.page.getByRole('button', { name: 'Закрыть инструменты', exact: true }).click();
      await expect(f.input).toHaveValue('Текст при открытой клавиатуре. '.repeat(30));
    } finally { await f.context.close(); }
  });
  for (const [width, model, empty] of [[390, 'director', false], [390, 'director', true], [320, 'auto', false]]) await test(`journey: iPhone keyboard pan keeps header and composer in the visible viewport ${width} ${empty ? 'new' : 'existing'}`, async () => {
    const f = await fixture({ model, startPath: empty ? '/chat?new=1' : '/chat', viewport: { width, height: 844 }, touch: true });
    try {
      await expect(f.input).toBeEnabled();
      const draft = 'дрейн няшка это. ответь на это используя знания из интернета\n' + 'Ещё одна строка. '.repeat(30);
      await f.input.fill(draft);
      await f.input.focus();
      await f.page.evaluate(() => {
        window.auditKeyboard = { height: 360, offsetTop: 140 };
        for (const key of ['height', 'offsetTop']) Object.defineProperty(window.visualViewport, key, { configurable: true, get: () => window.auditKeyboard[key] });
        window.visualViewport.dispatchEvent(new Event('resize'));
        window.visualViewport.dispatchEvent(new Event('scroll'));
      });
      const header = f.page.getByRole('button', { name: 'Открыть список бесед', exact: true });
      const send = f.page.getByRole('button', { name: 'Отправить сообщение', exact: true });
      const check = async (top, height) => {
        await expect.poll(async () => (await header.boundingBox()).y).toBeGreaterThanOrEqual(top);
        await expect.poll(async () => (await header.boundingBox()).y).toBeLessThan(top + 54);
        await expect.poll(async () => { const b = await send.boundingBox(); return b.y + b.height; }).toBeLessThanOrEqual(top + height);
        await expect.poll(async () => { const b = await send.boundingBox(); return top + height - b.y - b.height; }, { message: 'Composer must stay near the keyboard, not jump to the top' }).toBeLessThan(110);
        const input = await f.input.boundingBox();
        assert(input.y >= top + 54 && input.y + input.height <= top + height);
        assert(await f.input.evaluate(el => parseFloat(getComputedStyle(el).fontSize)) >= 16, 'iOS focus must not trigger small-input zoom');
        assert.equal(await f.page.evaluate(() => document.scrollingElement.scrollHeight > innerHeight + 1), false, 'Chat must not introduce document-level scrolling');
      };
      await check(140, 360);
      // Safari can pan without a height change while moving the caret.
      await f.page.evaluate(() => { window.auditKeyboard.offsetTop = 220; window.visualViewport.dispatchEvent(new Event('scroll')); });
      await check(220, 360);
      await f.input.press('End'); await f.input.press('Shift+Enter'); await f.page.keyboard.insertText('й');
      await check(220, 360);
      await f.page.screenshot({ path: `${output}/iphone-keyboard-pan-${width}-${empty ? 'new' : 'existing'}.png`, clip: { x: 0, y: 220, width, height: 360 }, animations: 'disabled' });
      // Closing the keyboard must restore the full screen without losing the draft.
      await f.input.blur();
      await f.page.evaluate(() => {
        window.auditKeyboard = { height: 844, offsetTop: 0 };
        window.visualViewport.dispatchEvent(new Event('resize'));
        window.visualViewport.dispatchEvent(new Event('scroll'));
      });
      await check(0, 844);
      assert((await f.input.inputValue()).includes('дрейн няшка это.'));
      await f.page.evaluate(() => { window.auditKeyboard.height = 390; });
      await f.page.setViewportSize({ width: 844, height: 390 });
      await check(0, 390);
      await f.page.evaluate(() => { window.auditKeyboard.height = 844; });
      await f.page.setViewportSize({ width, height: 844 });
      await check(0, 844);
      await f.page.getByRole('button', { name: 'Аккаунт', exact: true }).last().click();
      await f.page.getByRole('menuitem', { name: 'Настройки', exact: true }).click();
      await expect(f.page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible();
      await expect.poll(() => f.page.evaluate(() => getComputedStyle(document.body).overflow)).toBe('visible');
    } finally { await f.context.close(); }
  });
  await test('journey: iPhone keyboard pan also fits people-only room', async () => {
    const f = await fixture({ viewport: { width: 390, height: 844 }, touch: true, handleRoute: async ({ path, method, route }) => {
      if (path === '/conversations' && method === 'GET') { await route.fulfill({ json: [{ id: 'chat-a', title: 'Общая беседа', is_active: true, shared: true, role: 'owner', message_count: 2 }] }); return true; }
      if (path === '/conversations/chat-a/asides') { await route.fulfill({ json: [] }); return true; }
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.page.getByRole('button', { name: 'Переписка между людьми', exact: true }).click();
      const room = f.page.getByRole('dialog', { name: 'Переписка между людьми', exact: true });
      await room.getByRole('textbox').fill('Сообщение людям\nВторая строка');
      await f.page.evaluate(() => {
        Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 360 });
        Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, get: () => 140 });
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await expect.poll(async () => Math.round((await room.boundingBox()).y)).toBe(140);
      await expect.poll(async () => Math.round((await room.boundingBox()).height)).toBe(360);
      const send = await room.getByRole('button', { name: 'Отправить людям', exact: true }).boundingBox();
      assert(send.y >= 140 && send.y + send.height <= 500);
      await room.getByRole('button', { name: 'Закрыть переписку', exact: true }).click();
      await expect(room).toBeHidden();
      assert.equal(f.state.sends.length, 0);
    } finally { await f.context.close(); }
  });
  await test('journey: quota notice, attachments and tools remain dismissible on a short phone', async () => {
    const f = await fixture({ model: 'director', viewport: { width: 390, height: 360 }, touch: true, handleRoute: async ({ path, route }) => {
      if (path !== '/billing/subscription') return false;
      await route.fulfill({ json: { tier: 'pro', shared_budget: true, windows: { shared: { session: { ratio: .95, limit: 1000, resets_at: Math.floor(Date.now() / 1000) + 3600 } } } } }); return true;
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Запрос с вложениями. '.repeat(25));
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles([{ name: 'brief.txt', mimeType: 'text/plain', buffer: Buffer.from('brief') }, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') }]);
      await f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора', exact: true }).click();
      await reachable(f.input, f.page, 'Input with quota and files');
      await reachable(f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }), f.page, 'Send with quota and files');
      await reachable(f.page.getByRole('button', { name: 'Закрыть инструменты', exact: true }), f.page, 'Close tools with files');
      await f.page.getByRole('button', { name: 'Закрыть инструменты', exact: true }).click();
      await f.page.getByRole('button', { name: 'Убрать brief.txt', exact: true }).click();
      await f.page.getByRole('button', { name: 'Убрать notes.txt', exact: true }).click();
      await reachable(f.page.getByRole('button', { name: 'Скрыть уведомление', exact: true }), f.page, 'Dismiss quota');
      await f.page.getByRole('button', { name: 'Скрыть уведомление', exact: true }).click();
      await expect(f.page.getByText(/Потрачено 95%/)).toBeHidden();
    } finally { await f.context.close(); }
  });
  await test('journey: share outage and denied clipboard have recovery and do not trap the user', async () => {
    const f = await fixture({ viewport: { width: 390, height: 844 }, touch: true, shareFail: true, handleRoute: async ({ path, route, state }) => {
      if (path !== '/conversations/chat-a/share') return false;
      if (state.shareFail) await route.fulfill({ status: 503, json: { detail: 'Temporary outage' } });
      else await route.fulfill({ json: { shared: true, token: 'demo-invite', role: 'owner', people: [] } });
      return true;
    } });
    try {
      await expect(f.input).toBeEnabled(); await f.input.fill('Сохранить мой черновик');
      await f.page.getByRole('button', { name: 'Ещё действия', exact: true }).tap();
      await f.page.getByRole('menuitem', { name: 'Поделиться диалогом', exact: true }).tap();
      const dialog = f.page.getByRole('dialog');
      await expect(dialog.getByRole('alert')).toContainText('Не удалось загрузить доступ');
      await expect(dialog.getByRole('button', { name: 'Создать ссылку', exact: true })).toBeHidden();
      f.state.shareFail = false;
      await dialog.getByRole('button', { name: 'Повторить', exact: true }).tap();
      await f.page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); } } }); });
      await dialog.getByRole('button', { name: 'Скопировать ссылку', exact: true }).tap();
      await expect(dialog.getByRole('alert')).toContainText('Не удалось скопировать');
      await expect(dialog.getByRole('textbox', { name: 'Ссылка на диалог', exact: true })).toHaveValue(base + '/join/demo-invite');
      await dialog.getByRole('button', { name: 'Закрыть', exact: true }).tap();
      await reachable(f.input, f.page, 'Input after sharing');
      await expect(f.input).toHaveValue('Сохранить мой черновик');
    } finally { await f.context.close(); }
  });
  await test('journey: task settings do not submit the main conversation on Enter', async () => {
    const f = await fixture({ model: 'director', viewport: { width: 390, height: 844 }, touch: true, handleRoute: async ({ path, method, route, state }) => {
      if (path === '/computer/tasks' && method === 'POST') { state.enrollments = (state.enrollments || 0) + 1; await route.fulfill({ json: { id: 'unexpected', status: 'paused', conversation_id: 'chat-a', enabled: false, prompt: '', progress: '', error: '', run_number: 1 } }); return true; }
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Этот запрос пока не отправлять');
      await f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора', exact: true }).click();
      const panel = f.page.getByRole('region', { name: 'Инструменты Оркестратора', exact: true });
      await panel.getByRole('button', { name: /^Задачи/ }).click();
      await panel.getByRole('button', { name: 'Новая задача', exact: true }).click();
      await panel.getByLabel('Начать', { exact: true }).fill('2026-11-01T12:00');
      await panel.getByLabel('Начать', { exact: true }).press('Enter');
      await f.page.waitForTimeout(250);
      assert.equal(f.state.enrollments, undefined, 'Changing a task date must not send the chat draft');
      assert.deepEqual(f.state.sends, []);
      await expect(f.input).toHaveValue('Этот запрос пока не отправлять');
    } finally { await f.context.close(); }
  });
  await test('journey: file drawer and mobile action menu release the composer after closing', async () => {
    const f = await fixture({ viewport: { width: 390, height: 844 }, touch: true, handleRoute: async ({ path, route }) => {
      if (path === '/conversations/chat-a/files' || path === '/conversations/library') { await route.fulfill({ json: [] }); return true; }
    } });
    try {
      await expect(f.input).toBeEnabled();
      const mode = f.page.getByRole('group', { name: 'Пространство ответа' });
      const header = f.page.locator('[data-liquid="bar"]').filter({ has: f.page.getByLabel('Ещё действия') });
      expect((await header.boundingBox()).height).toBeLessThan(64);
      await expect(mode).toBeHidden();
      await f.input.fill('Черновик не должен пропасть');
      await f.page.getByRole('button', { name: 'Ещё действия', exact: true }).tap();
      const actions = f.page.getByRole('dialog', { name: 'Действия с беседой' });
      await expect(mode).toBeVisible();
      await expect(actions).toBeVisible();
      await expect.poll(async () => {
        const bounds = await actions.boundingBox();
        return Math.round(bounds.y + bounds.height);
      }).toBe(844);
      await f.page.getByRole('menuitem', { name: 'Файлы беседы', exact: true }).tap();
      await f.page.getByRole('button', { name: 'Закрыть библиотеку', exact: true }).tap();
      await expect(f.page.getByRole('button', { name: 'Закрыть библиотеку', exact: true })).toBeHidden();
      await reachable(f.input, f.page, 'Input after file drawer');
      await reachable(f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }), f.page, 'Send after file drawer');
      await expect(f.input).toHaveValue('Черновик не должен пропасть');
    } finally { await f.context.close(); }
  });
  await test('journey: context controls remain reachable with a long mobile draft', async () => {
    const f = await projectFixture({ viewport: { width: 320, height: 568 }, touch: true });
    try {
      await f.workspace.getByRole('button', { name: 'Вернуться к беседе', exact: true }).tap();
      await f.input.fill('Подробный запрос. '.repeat(30));
      await f.page.getByRole('button', { name: /^Контекст проекта/ }).tap();
      await f.page.getByRole('checkbox', { name: 'Все материалы проекта', exact: true }).uncheck();
      await reachable(f.input, f.page, 'Input with project settings');
      await reachable(f.page.getByRole('button', { name: 'Сохранить', exact: true }), f.page, 'Save project settings');
      await f.page.getByRole('button', { name: 'Отмена', exact: true }).tap();
      await expect(f.page.getByRole('checkbox', { name: 'Все материалы проекта', exact: true })).toBeHidden();
      await expect(f.input).toHaveValue('Подробный запрос. '.repeat(30));
    } finally { await f.context.close(); }
  });
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 360 }, { width: 1440, height: 900 }]) await test(`journey: tools and long draft leave composer usable ${viewport.width}x${viewport.height}`, async () => {
    const f = await fixture({ model: 'director', viewport, touch: viewport.width < 600 });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Длинный запрос с требованиями к результату. '.repeat(20));
      await f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора', exact: true }).click();
      await expect(f.page.getByRole('region', { name: 'Инструменты Оркестратора', exact: true })).toBeVisible();
      await f.page.screenshot({ path: `${output}/journey-tools-${viewport.width}x${viewport.height}.png`, animations: 'disabled' });
      await reachable(f.input, f.page, 'Message input');
      await reachable(f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }), f.page, 'Send');
      await reachable(f.page.getByRole('button', { name: 'Закрыть инструменты', exact: true }), f.page, 'Close tools');
      await f.page.getByRole('button', { name: 'Закрыть инструменты', exact: true }).click();
      await expect(f.input).toHaveValue('Длинный запрос с требованиями к результату. '.repeat(20));
    } finally { await f.context.close(); }
  });
  for (const width of [320, 768]) await test(`presentation: project table at narrow and tablet width ${width}`, async () => {
    const f = await projectFixture({ viewport: { width, height: width === 320 ? 568 : 1024 }, touch: true });
    try {
      await f.workspace.getByRole('tab', { name: 'Результаты', exact: true }).tap();
      await f.workspace.getByRole('button', { name: /Сравнение поставщиков/ }).tap();
      await expect(f.workspace.getByRole('region', { name: 'Сравнение поставщиков', exact: true })).toBeVisible();
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await f.workspace.getByRole('button', { name: 'Редактировать', exact: true }).tap();
      await f.workspace.getByRole('textbox', { name: 'Цена, строка r1', exact: true }).fill('1800');
      await f.workspace.getByRole('button', { name: 'Сохранить', exact: true }).tap();
      await expect.poll(() => f.state.savedSpec?.rows[0].cells.price).toBe('1800');
      await f.page.screenshot({ path: `${output}/project-${width}-touch.png`, animations: 'disabled' });
    } finally { await f.context.close(); }
  });
  await test('presentation: nested admin routes navigate after router upgrade', async () => {
    const f = await fixture({ admin: true, startPath: '/admin', handleRoute: async ({ path, route }) => {
      if (path === '/admin/users') { await route.fulfill({ json: { total: 0, offset: 0, limit: 25, items: [] } }); return true; }
      if (path === '/admin/stats') { await route.fulfill({ json: { total_users: 12, total_conversations: 34, total_messages: 56 } }); return true; }
    } });
    try {
      await expect(f.page).toHaveURL(/\/admin\/users$/);
      await expect(f.page.getByText('Админ-панель', { exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Статистика', exact: true }).click();
      await expect(f.page).toHaveURL(/\/admin\/stats$/);
      await expect(f.page.getByText('56', { exact: true })).toBeVisible();
      await f.page.goBack();
      await expect(f.page).toHaveURL(/\/admin\/users$/);
    } finally { await f.context.close(); }
  });
  await test('presentation: non-admin cannot render nested admin pages', async () => {
    const f = await fixture({ startPath: '/admin/stats' });
    try { await expect(f.page.getByText('Доступ запрещён', { exact: true })).toBeVisible(); }
    finally { await f.context.close(); }
  });
  await test('pricing: simple plan descriptions and percentages', async () => {
    const labels = ['Для начинающих', 'На каждый день', 'Для энтузиастов'];
    const landing = await fixture({ signedOut: true, startPath: '/', viewport: { width: 390, height: 844 } });
    try {
      const pricing = landing.page.locator('#pricing');
      for (const label of labels) await expect(pricing.getByText(label, { exact: true })).toBeVisible();
      await expect(pricing).not.toContainText(/единиц|млн/);
    } finally { await landing.context.close(); }
    const f = await fixture({ startPath: '/billing', viewport: { width: 390, height: 844 }, handleRoute: async ({ path, route }) => {
      if (path === '/billing/subscription') {
        await route.fulfill({ json: { tier: 'pro', shared_budget: true, windows: { shared: {
          session: { used: 6000, limit: 10000, remaining: 4000 },
          week: { used: 1000, limit: 10000, remaining: 9000 },
          month: { used: 0, limit: 10000, remaining: 10000 },
        } } } });
      } else if (path === '/billing/plans') {
        await route.fulfill({ json: { plans: ['pro', 'proplus', 'ultra'].map((id, i) => ({
          id, name: id, description: labels[i], total_tokens: 75_000_000, images: 25, price_rub: 1990,
        })) } });
      } else return false;
      return true;
    } });
    try {
      for (const label of labels) await expect(f.page.getByText(label, { exact: true })).toBeVisible();
      await expect(f.page.getByText('40% осталось', { exact: true })).toBeVisible();
      await expect(f.page.getByText('100% осталось', { exact: true })).toBeVisible();
      await expect(f.page.locator('body')).not.toContainText(/единиц|75 млн/);
    } finally { await f.context.close(); }
  });
  await test('presentation: registration preserves protected destination', async () => {
    const f = await fixture({ signedOut: true, startPath: '/register?next=%2Fbilling', handleRoute: async ({ path, route }) => {
      if (path === '/auth/register') { await route.fulfill({ json: { access_token: 'registered-access', refresh_token: 'registered-refresh' } }); return true; }
      if (path === '/billing/plans') { await route.fulfill({ json: { plans: [] } }); return true; }
    } });
    try {
      await f.page.getByRole('textbox', { name: /^Имя/ }).fill('Анна');
      await f.page.getByRole('textbox', { name: /Email/ }).fill('new@example.com');
      await f.page.getByLabel(/^Пароль/).fill('password123');
      await f.page.locator('form').getByRole('button', { name: 'Зарегистрироваться', exact: true }).click();
      await expect(f.page).toHaveURL(/\/billing$/);
      await expect(f.page.getByText('Общий запас', { exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('presentation: settings memory outage blocks overwrite; skill import and prompt deletion failures stay visible', async () => {
    const f = await fixture({ startPath: '/settings', memoryFail: true, skillFail: true, promptFail: true, handleRoute: async ({ path, method, route, state }) => {
      let data;
      if (path === '/memory') {
        if (state.memoryFail) { await route.fulfill({ status: 503, json: { detail: 'Temporary outage' } }); return true; }
        data = { notes: 'Предпочитаю краткие ответы', enabled: true, updated_at: 1 };
      } else if (path === '/skills') data = { items: [], custom_count: 0, custom_limit: 20 };
      else if (path === '/skills/import') {
        state.skillImports = (state.skillImports || 0) + 1;
        if (state.skillFail) { await route.fulfill({ status: 400, json: { detail: 'В архиве нет SKILL.md' } }); return true; }
        data = { ok: true };
      } else if (path === '/models/prompts') data = { prompts: state.promptDeleted ? [] : ['Показывать итог первым'], active: null };
      else if (path === '/models/prompts/0' && method === 'DELETE') {
        if (state.promptFail) { await route.fulfill({ status: 503, json: { detail: 'Не удалось удалить правило' } }); return true; }
        state.promptDeleted = true; data = { ok: true };
      } else return false;
      await route.fulfill({ json: data }); return true;
    } });
    try {
      const memory = f.page.getByRole('region', { name: 'Память аккаунта', exact: true });
      await expect(memory.getByRole('alert')).toContainText('Не удалось загрузить память');
      await expect(memory.getByRole('button', { name: 'Изменить', exact: true })).toBeDisabled();
      await expect(memory.getByRole('switch')).toBeDisabled();
      f.state.memoryFail = false;
      await memory.getByRole('button', { name: 'Повторить', exact: true }).click();
      await expect(memory.getByText('Предпочитаю краткие ответы', { exact: true })).toBeVisible();
      const skills = f.page.getByRole('region', { name: 'Навыки аккаунта', exact: true });
      const upload = skills.locator('input[type=file]');
      const skill = { name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from('invalid') };
      await upload.setInputFiles(skill);
      await expect(skills.getByRole('alert')).toContainText('В архиве нет SKILL.md');
      f.state.skillFail = false;
      await upload.setInputFiles(skill);
      await expect(skills.getByRole('alert')).toBeHidden();
      assert.equal(f.state.skillImports, 2);
      await f.page.getByRole('button', { name: 'Удалить', exact: true }).click();
      await expect(f.page.getByRole('alert')).toContainText('Не удалось удалить правило');
      await expect(f.page.getByText('Показывать итог первым', { exact: true })).toBeVisible();
      f.state.promptFail = false;
      await f.page.getByRole('button', { name: 'Удалить', exact: true }).click();
      await expect(f.page.getByText('Показывать итог первым', { exact: true })).toBeHidden();
      await expect(f.page.getByRole('alert')).toBeHidden();
    } finally { await f.context.close(); }
  });
  await test('presentation: orchestrator enrollment retry preserves draft and idempotency; pause and resume work on mobile', async () => {
    const f = await fixture({ model: 'director', startPath: '/chat?c=chat-a', viewport: { width: 390, height: 844 }, touch: true, enrollmentFail: true, handleRoute: async ({ path, method, route, state }) => {
      if (path === '/computer/tasks') {
        if (method === 'POST') {
          const payload = route.request().postDataJSON();
          (state.taskRequests ||= []).push(payload);
          if (state.enrollmentFail) { await route.fulfill({ status: 503, json: { detail: 'Временно недоступно' } }); return true; }
          state.task = { id: 'task-demo', status: 'queued', enabled: true, conversation_id: payload.conversation_id, prompt: payload.prompt, progress: '', error: '', run_number: 1 };
          await route.fulfill({ json: state.task });
        } else await route.fulfill({ json: state.task ? [state.task] : [] });
        return true;
      }
      if (path === '/computer/tasks/task-demo/pause' || path === '/computer/tasks/task-demo/resume') {
        state.task.status = path.endsWith('/pause') ? 'paused' : 'running';
        await route.fulfill({ json: state.task }); return true;
      }
    } });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Подготовь отчёт из документов проекта');
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).tap();
      await expect(f.input).toHaveValue('Подготовь отчёт из документов проекта');
      await expect(f.page.getByText(/Не удалось отправить сообщение:/).first()).toBeVisible();
      f.state.enrollmentFail = false;
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).tap();
      await expect(f.page.getByRole('region', { name: 'Фоновая задача', exact: true })).toHaveCount(0);
      assert.equal(f.state.taskRequests[0].idempotency_key, f.state.taskRequests[1].idempotency_key);
      await f.page.getByRole('button', { name: 'Остановить генерацию', exact: true }).tap();
      await expect.poll(() => f.state.task.status).toBe('paused');
    } finally { await f.context.close(); }
  });
  await test('journey: two independent cloud tasks survive leaving each chat', async () => {
    const f = await fixture({ model: 'director', startPath: '/chat?c=chat-a', viewport: { width: 390, height: 844 }, touch: true, handleRoute: async ({ path, method, route, state }) => {
      if (path !== '/computer/tasks') return false;
      const tasks = state.tasks ||= [];
      if (method === 'POST') {
        const { conversation_id, prompt } = route.request().postDataJSON();
        const task = { id: 'task-' + conversation_id, status: 'running', enabled: true, conversation_id, prompt,
          progress: '[file] Разбираю файлы — ' + prompt, error: '', run_number: 1 };
        tasks.push(task);
        await route.fulfill({ json: task });
      } else await route.fulfill({ json: tasks });
      return true;
    } });
    try {
      const send = f.page.getByRole('button', { name: 'Отправить сообщение', exact: true });
      await expect(f.input).toBeEnabled();
      await f.input.fill('Первый отчёт');
      await send.tap();
      await expect.poll(() => f.state.tasks?.length).toBe(1);
      await f.select('Вторая беседа');
      await expect(f.input).toBeEnabled();
      await f.input.fill('Собери PDF со вторым отчётом');
      await f.page.getByRole('button', { name: 'Выбрать «Оркестратор»' }).tap();
      await expect(send).toBeEnabled();
      await send.tap();
      await expect.poll(() => f.state.tasks?.length).toBe(2);
      assert.deepEqual(f.state.tasks.map(t => t.conversation_id), ['chat-a', 'chat-b']);
      await f.select('Первая беседа');
      await expect(f.page.getByText(/Можно закрыть вкладку и вернуться/)).toBeVisible();
      await expect(f.page.getByText('Разбираю файлы', { exact: true }).last()).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('presentation: image edit failure preserves prompt and retries the original image', async () => {
    const f = await fixture({ imageHistory: true, imageFail: true, handleRoute: async ({ path, route, state, history }) => {
      if (path !== '/media/images/generate') return false;
      const payload = route.request().postDataJSON(); (state.imageRequests ||= []).push(payload);
      if (state.imageFail) await route.fulfill({ status: 503, json: { detail: 'Рисование временно недоступно' } });
      else {
        history['chat-a'].push({ id: 'image-edited', role: 'assistant', content: '![Отредактированное изображение](/uploads/audit-edited.png)' });
        await route.fulfill({ json: { kind: 'edit', url: '/uploads/audit-edited.png', message: { id: 'image-edited' } } });
      }
      return true;
    } });
    try {
      await f.page.getByRole('button', { name: 'Изменить', exact: true }).click();
      await f.input.fill('Сделай фон светлее');
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      await expect(f.page.getByText(/Рисование временно недоступно/).first()).toBeVisible();
      await expect(f.input).toHaveValue('Сделай фон светлее');
      f.state.imageFail = false;
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      await expect(f.page.getByRole('button', { name: 'Открыть изображение: Отредактированное изображение', exact: true })).toBeVisible();
      assert.deepEqual(f.state.imageRequests.map(r => r.source_urls), [['/uploads/audit-source.png'], ['/uploads/audit-source.png']]);
      assert(f.state.imageRequests.every(r => r.conversation_id === 'chat-a'));
    } finally { await f.context.close(); }
  });
  for (const uploadError of [false, true]) await test(`presentation: project upload ${uploadError ? 'failure blocks binding' : 'uses working API and binds document'}`, async () => {
    const f = await projectFixture({ uploadError });
    try {
      await f.workspace.locator('input[type=file]').setInputFiles({ name: 'brief.txt', mimeType: 'text/plain', buffer: Buffer.from('Материалы для презентации') });
      if (uploadError) {
        await expect(f.workspace.getByRole('alert')).toContainText('Не удалось прочитать документ');
        assert.equal(f.state.documentReads, undefined); assert.equal(f.state.boundDocument, undefined);
      } else {
        await expect.poll(() => f.state.boundDocument).toBe(42);
        assert.equal(f.state.lookupFilename, 'brief.txt');
        await expect(f.workspace.getByText('Материалы для презентации', { exact: true })).toBeVisible();
      }
      assert.equal(f.state.wrongUpload, undefined);
    } finally { await f.context.close(); }
  });
  await test('presentation: project table save conflict preserves edits and retry saves exact revision', async () => {
    const f = await projectFixture({ saveError: true });
    try {
      await f.workspace.getByRole('tab', { name: 'Результаты', exact: true }).click();
      await f.workspace.getByRole('button', { name: /Сравнение поставщиков/ }).click();
      await f.workspace.getByRole('button', { name: 'Редактировать', exact: true }).click();
      const price = f.workspace.getByRole('textbox', { name: 'Цена, строка r1', exact: true });
      await price.fill('1700');
      await f.workspace.getByRole('button', { name: 'Сохранить', exact: true }).click();
      await expect(f.workspace.getByRole('alert')).toContainText('Версия изменилась');
      await expect(price).toHaveValue('1700');
      f.state.saveError = false;
      await f.workspace.getByRole('button', { name: 'Сохранить', exact: true }).click();
      await expect.poll(() => f.state.savedSpec?.rows[0].cells.price).toBe('1700');
      await expect(price).toBeHidden();
    } finally { await f.context.close(); }
  });
  await test('presentation: billing outage has retry instead of invented free limits', async () => {
    const f = await fixture({ startPath: '/billing', handleRoute: async ({ path, route, state }) => {
      if (path !== '/billing/subscription') return false;
      if (!state.recovered) await route.fulfill({ status: 503, json: { detail: 'Temporary outage' } });
      else await route.fulfill({ json: { tier: 'pro', name: 'Профи', unlimited: true } });
      return true;
    } });
    try {
      await expect(f.page.getByRole('alert')).toContainText('Не удалось загрузить тариф');
      await expect(f.page.getByText('без срока', { exact: true })).toBeHidden();
      f.state.recovered = true;
      await f.page.getByRole('button', { name: 'Повторить', exact: true }).click();
      await expect(f.page.getByText('Профи', { exact: true })).toBeVisible();
      await expect(f.page.getByRole('alert')).toBeHidden();
    } finally { await f.context.close(); }
  });
  await test('presentation: login preserves invite destination while profile is loading', async () => {
    const f = await fixture({ signedOut: true, startPath: '/join/demo-invite', handleRoute: async ({ path, route, profile, state }) => {
      if (path === '/auth/login') { await route.fulfill({ json: { access_token: 'new-access', refresh_token: 'new-refresh' } }); return true; }
      if (path === '/auth/me') { await new Promise(resolve => setTimeout(resolve, 350)); await route.fulfill({ json: profile }); return true; }
      if (path === '/share/demo-invite/join') { state.joined = true; await route.fulfill({ json: { id: 'chat-b' } }); return true; }
    } });
    try {
      await f.page.getByRole('textbox', { name: /Email/ }).fill('audit@example.com');
      await f.page.getByLabel(/^Пароль/).fill('password123');
      await f.page.locator('form').getByRole('button', { name: 'Войти', exact: true }).click();
      await expect.poll(() => f.state.joined).toBe(true);
      await expect(f.page).toHaveURL(/\/chat(?:\?c=chat-b)?$/);
      await expect(f.page.getByText('Вопрос второй беседы', { exact: true }).first()).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('presentation: mobile public menu has a working login', async () => {
    const f = await fixture({ signedOut: true, startPath: '/', viewport: { width: 390, height: 844 }, touch: true });
    try {
      await f.page.getByRole('button', { name: 'Меню', exact: true }).tap();
      await f.page.getByRole('link', { name: 'Войти', exact: true }).tap();
      await expect(f.page.getByRole('textbox', { name: /Email/ })).toBeVisible();
      await expect(f.page.getByRole('button', { name: 'Закрыть меню', exact: true })).toBeHidden();
    } finally { await f.context.close(); }
  });
  await test('new conversation waits for first send across desktop and mobile reloads', async () => {
    for (const width of [1440, 390]) {
      const mobile = width < 600;
      const f = await fixture({ startPath: '/chat', viewport: { width, height: 844 }, touch: mobile });
      try {
        await expect(f.input).toBeEnabled();
        await f.page.reload();
        await expect(f.input).toBeEnabled();
        assert.equal(f.state.createRequests, 0);
        if (mobile) await f.page.getByRole('button', { name: 'Открыть список бесед', exact: true }).click();
        await f.page.getByRole('button', { name: 'Новый вопрос', exact: true }).click();
        await expect(f.page).toHaveURL(/new=1$/);
        await f.input.fill('Черновик до отправки');
        await f.page.reload();
        await expect(f.input).toHaveValue('Черновик до отправки');
        assert.equal(f.state.createRequests, 0);
        await f.input.press(mobile ? 'Control+Enter' : 'Enter');
        await expect.poll(() => f.state.sends.length).toBe(1);
        await expect(f.page).toHaveURL(/c=chat-new-1$/);
        assert.equal(f.state.createRequests, 1);
        assert.equal(f.state.sends[0].conversation_id, 'chat-new-1');
        await f.page.reload();
        await expect(f.input).toBeEnabled();
        assert.equal(f.state.createRequests, 1);
      } finally { await f.context.close(); }
    }
  });
  for (const width of [1440, 390]) await test('chat follow-up keeps the composer and both replies visible ' + width, async () => {
    const mobile = width < 600;
    const f = await fixture({ startPath: '/chat?new=1', viewport: { width, height: 844 }, touch: mobile });
    try {
      for (const [index, question] of ['Расскажи про домашние растения', 'А что поставить в тени?'].entries()) {
        await expect(f.input).toBeEnabled();
        await f.input.fill(question);
        await f.input.press(mobile ? 'Control+Enter' : 'Enter');
        await expect.poll(() => f.state.sends.length).toBe(index + 1);
        await expect(f.input).toBeEnabled();
        await expect(f.page.getByText('Проверенный новый ответ.', { exact: true })).toHaveCount(index + 1);
      }
      assert.equal(f.state.createRequests, 1);
      await f.page.reload();
      await expect(f.input).toBeEnabled();
      await expect(f.page.getByText('Проверенный новый ответ.', { exact: true })).toHaveCount(2);
    } finally { await f.context.close(); }
  });
  await test('new conversation works while another chat generates an answer', async () => {
    const f = await fixture({ holdAnswer: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Долгий вопрос в первой беседе');
      await f.input.press('Enter');
      await expect(f.page.getByRole('button', { name: 'Остановить генерацию', exact: true })).toBeVisible();
      await f.page.getByRole('button', { name: 'Новый вопрос', exact: true }).click();
      await expect(f.input).toBeEnabled();
      assert.equal(f.state.createRequests, 0);
      await f.input.fill('Независимый вопрос');
      await f.input.press('Enter');
      await expect.poll(() => f.state.sends.length).toBe(2);
      assert.deepEqual(f.state.sends.map(item => item.conversation_id), ['chat-a', f.state.created[0]]);
    } finally { await f.context.close(); }
  });
  await test('new conversation failure keeps the unsent draft for retry', async () => {
    const f = await fixture({ failCreate: true, startPath: '/chat' });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Сохранить текущий черновик');
      await f.input.press('Enter');
      await expect(f.page.getByText(/Не удалось отправить сообщение/)).toBeVisible();
      await expect(f.input).toHaveValue('Сохранить текущий черновик');
      f.state.failCreate = false;
      await f.input.press('Enter');
      await expect.poll(() => f.state.sends.length).toBe(1);
      assert.equal(f.state.created.length, 1);
    } finally { await f.context.close(); }
  });
  for (const width of [390, 1440]) for (const theme of ['light', 'dark']) await test(`chat redesign: composer is the primary action ${width} ${theme}`, async () => {
    const f = await fixture({ startPath: '/chat?new=1', viewport: { width, height: 844 }, touch: width < 600, theme, reducedMotion: 'reduce' });
    try {
      const heading = f.page.getByRole('heading', { name: 'С чего начнём?', exact: true });
      const starter = f.page.getByRole('group', { name: 'С чего начать' });
      await expect(f.input).toBeEnabled();
      await expect.poll(async () => {
        const title = await heading.boundingBox();
        const composer = await f.input.boundingBox();
        return composer.y - title.y - title.height;
      }).toBeLessThan(72);
      assert.ok((await starter.boundingBox()).y > (await f.input.boundingBox()).y);
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await f.page.screenshot({ path: `${output}/chat-start-${width}-${theme}.png` });
    } finally { await f.context.close(); }
  });
  await test('new conversation composer keeps its position when changing modes and reasoning', async () => {
    const f = await fixture({ startPath: '/chat?c=chat-a', modeDelay: 800, preferenceDelay: 800 });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Текст остаётся на месте');
      const composer = f.page.locator('textarea[aria-label="Сообщение"]');
      const bounds = await composer.boundingBox();
      await f.page.getByRole('button', { name: /^Режим ответа:/ }).click();

      await f.page.getByRole('switch', { name: 'Глубокие размышления' }).click();
      await expect(f.page.locator('form [role=status]').filter({ hasText: 'Сохраняем настройки режима' })).toHaveCount(1);
      assert.ok(Math.abs((await composer.boundingBox()).y - bounds.y) < 2);
      await expect(f.page.getByRole('switch', { name: 'Глубокие размышления' })).toHaveAttribute('aria-checked', 'false');
      assert.ok(Math.abs((await composer.boundingBox()).y - bounds.y) < 2);

      await f.page.keyboard.press('Escape');
      await f.page.getByRole('group', { name: 'Пространство ответа' }).getByRole('button', { name: 'Оркестратор', exact: true }).click();
      await expect(f.page.locator('form [role=status]').filter({ hasText: 'Сохраняем настройки режима' })).toHaveCount(1);
      assert.ok(Math.abs((await composer.boundingBox()).y - bounds.y) < 2);
      await expect(f.page.getByRole('button', { name: 'Задачи и инструменты Оркестратора' })).toBeVisible();
      await expect(f.input).toHaveValue('Текст остаётся на месте');
      assert.ok(Math.abs((await composer.boundingBox()).y - bounds.y) < 2);
    } finally { await f.context.close(); }
  });
  for (const auth of ['network', '500', 'refresh-network', 'refresh-500']) await test('temporary auth failure keeps session: ' + auth, async () => {
    const f = await fixture({ auth });
    try {
      try { await expect(f.input).toBeVisible(); }
      catch (error) { console.error('PAGE', f.page.url(), await f.page.locator('body').innerText()); throw error; }
      await expect(f.page).toHaveURL(/\/chat(?:\?[^#]*)?$/);
      assert.equal(await f.page.evaluate(() => JSON.parse(localStorage.getItem('gpt-ultra-auth')).state.accessToken), 'audit-access');
    } finally { await f.context.close(); }
  });
  await test('revoked refresh returns to login', async () => {
    const f = await fixture({ auth: 'refresh-invalid' });
    try { await expect(f.page.locator('form').getByRole('button', { name: 'Войти', exact: true })).toBeVisible(); }
    finally { await f.context.close(); }
  });
  await test('drafts and files belong to their chat; text survives reload', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Черновик первой беседы');
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles({ name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('draft attachment') });
      await f.select('Вторая беседа');
      await expect(f.input).toHaveValue('');
      await expect(f.page.getByRole('button', { name: 'Убрать draft.txt' })).toHaveCount(0);
      await f.input.fill('Черновик второй беседы');
      await f.select('Первая беседа');
      await expect(f.input).toHaveValue('Черновик первой беседы');
      await expect(f.page.getByRole('button', { name: 'Убрать draft.txt' })).toBeVisible();
      await f.page.reload();
      await expect(f.input).toHaveValue('Черновик первой беседы');
    } finally { await f.context.close(); }
  });
  await test('IME confirmation does not send; Enter sends once and clears accepted draft', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('日本語');
      await f.input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true });
      assert.equal(f.state.sends.length, 0);
      await expect(f.input).toHaveValue('日本語');
      await f.input.press('Enter');
      await expect.poll(() => f.state.sends.length).toBe(1);
      await expect(f.input).toHaveValue('');
    } finally { await f.context.close(); }
  });
  await test('history failure has explicit retry and preserves draft', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Не потерять этот текст');
      f.state.historyError = true;
      await f.page.reload();
      await expect(f.page.getByRole('button', { name: 'Повторить загрузку' })).toBeVisible();
      await expect(f.input).toHaveValue('Не потерять этот текст');
      f.state.historyError = false;
      await f.page.getByRole('button', { name: 'Повторить загрузку' }).click();
      await expect(f.input).toBeEnabled();
    } finally { await f.context.close(); }
  });
  await test('late chat activation cannot override latest selection', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      f.state.delay['chat-b'] = 900;
      await f.select('Вторая беседа');
      await f.select('Первая беседа');
      await f.page.waitForTimeout(1100);
      await expect(f.page.getByText('Вопрос первой беседы', { exact: true }).first()).toBeVisible();
      await expect(f.page.getByText('Вопрос второй беседы', { exact: true })).toHaveCount(0);
    } finally { await f.context.close(); }
  });
  for (const width of [320, 1440]) await test(`journey: draft suggests the right mode without sending ${width}`, async () => {
    const f = await fixture({ model: 'auto', fullModes: true, viewport: { width, height: 844 }, touch: width < 600 });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Создай текстовый промпт для генерации картинки');
      await expect(f.page.getByRole('button', { name: /Выбрать «/ })).toHaveCount(0);
      await f.input.fill('Сделай обзор по PDF');
      await expect(f.page.getByRole('button', { name: /Выбрать «/ })).toHaveCount(0);
      await f.input.fill('Собери рабочий сайт для кофейни');
      await expect(f.page.getByRole('button', { name: 'Выбрать «Оркестратор»' })).toBeVisible();
      await f.input.fill('Сохрани отчёт в PDF');
      await expect(f.page.getByRole('button', { name: 'Выбрать «Оркестратор»' })).toBeVisible();
      await f.input.fill('Проверь источники и приведи ссылки');
      await expect(f.page.getByRole('button', { name: 'Выбрать «Исследование»' })).toHaveCount(0);
      await f.input.fill('Разбери вложения');
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles({
        name: 'manual.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(1024 * 1024),
      });
      await f.page.getByRole('button', { name: 'Выбрать «Оркестратор»' }).click();
      await expect(f.input).toHaveValue('Разбери вложения');
      await expect(f.page.getByRole('button', { name: 'Убрать manual.pdf' })).toBeVisible();
      assert.equal(f.state.sends.length, 0);
      assert.deepEqual(f.state.uploads, []);
    } finally { await f.context.close(); }
  });
  await test('partial attachment failure blocks send; retry only uploads failed file', async () => {
    const f = await fixture({ failFile: 'failed.txt' });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Прочитай оба файла');
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles([
        { name: 'ready.txt', mimeType: 'text/plain', buffer: Buffer.from('ready') },
        { name: 'failed.txt', mimeType: 'text/plain', buffer: Buffer.from('failed') },
      ]);
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      await expect(f.input).toBeEnabled();
      await expect(f.page.getByText(/Не удалось загрузить «failed.txt»/).first()).toBeVisible();
      assert.equal(f.state.sends.length, 0);
      await expect(f.input).toHaveValue('Прочитай оба файла');
      f.state.failFile = '';
      await f.page.getByRole('button', { name: 'Повторить отправку', exact: true }).click();
      await expect.poll(() => f.state.sends.length).toBe(1);
      assert.deepEqual(f.state.uploads.sort(), ['failed.txt', 'failed.txt', 'ready.txt']);
    } finally { await f.context.close(); }
  });
  await test('microphone stops when conversation changes', async () => {
    const f = await fixture({ mockVoice: true });
    try {
      await expect(f.input).toBeEnabled();
      await f.page.getByRole('button', { name: 'Голосовой ввод', exact: true }).click();
      await expect(f.page.getByRole('button', { name: 'Остановить запись', exact: true })).toBeVisible();
      await f.select('Вторая беседа');
      await expect.poll(() => f.page.evaluate(() => window.auditStoppedTracks)).toBe(1);
      await expect(f.page.getByRole('button', { name: 'Голосовой ввод', exact: true })).toBeVisible();
    } finally { await f.context.close(); }
  });
  await test('late upload error stays in its original conversation', async () => {
    const f = await fixture({ failFile: 'failed.txt', uploadDelay: 700 });
    try {
      await expect(f.input).toBeEnabled();
      await f.input.fill('Черновик с неготовым файлом');
      await f.page.getByLabel('Файлы для сообщения', { exact: true }).setInputFiles({ name: 'failed.txt', mimeType: 'text/plain', buffer: Buffer.from('failed') });
      await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).click();
      await f.select('Вторая беседа');
      await expect(f.input).toBeEnabled();
      await expect(f.input).toHaveValue('');
      await expect(f.page.getByText(/Не удалось загрузить «failed.txt»/)).toHaveCount(0);
      await f.select('Первая беседа');
      await expect(f.input).toHaveValue('Черновик с неготовым файлом');
    } finally { await f.context.close(); }
  });
  await test('preview: blob requests support cancellation and bounded waiting', async () => {
    const f = await fixture({ handleRoute: async ({ path, route }) => {
      if (path !== '/qa/slow-blob') return false;
      await new Promise(resolve => setTimeout(resolve, 300));
      await route.fulfill({ contentType: 'image/png', body: 'delayed' }).catch(() => {});
      return true;
    } });
    try {
      await expect(f.input).toBeEnabled();
      const results = await f.page.evaluate(async () => {
        const { apiBlob } = await import('/src/api/client.ts');
        const controller = new AbortController(); controller.abort();
        const cancelled = await apiBlob('/qa/slow-blob', { signal: controller.signal }).then(() => 'unexpected success', error => error.name);
        const timedOut = await apiBlob('/qa/slow-blob', { timeoutMs: 30 }).then(() => 'unexpected success', error => error.message);
        return { cancelled, timedOut };
      });
      assert.equal(results.cancelled, 'AbortError');
      assert.match(results.timedOut, /Превышено время ожидания/);
    } finally { await f.context.close(); }
  });
  await test('pre-cancelled document upload rejects without uploading', async () => {
    const f = await fixture();
    try {
      await expect(f.input).toBeEnabled();
      const result = await f.page.evaluate(async () => {
        const { apiFormDataProgress } = await import('/src/api/client.ts');
        const controller = new AbortController(); controller.abort();
        try { await apiFormDataProgress('/documents', new FormData(), { signal: controller.signal }); return 'unexpected success'; }
        catch (error) { return error.name; }
      });
      assert.equal(result, 'AbortError');
      assert.deepEqual(f.state.uploads, []);
    } finally { await f.context.close(); }
  });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
    for (const theme of ['dark', 'light']) await test(`layout ${viewport.width}x${viewport.height} ${theme}`, async () => {
      const f = await fixture({ viewport, theme, touch: viewport.width < 600 });
      try {
        await expect(f.input).toBeEnabled();
        await f.input.fill('Длинный вопрос с подробностями. '.repeat(16));
        assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        const bounds = await f.input.boundingBox();
        assert(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1 && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height);
        const send = await f.page.getByRole('button', { name: 'Отправить сообщение', exact: true }).boundingBox();
        assert(send.x >= 0 && send.x + send.width <= viewport.width && send.y + send.height <= viewport.height);
        await f.page.screenshot({ path: `${output}/chat-${viewport.width}-${theme}.png`, animations: 'disabled' });
      } finally { await f.context.close(); }
    });
  }
  const accessibility = [];
  for (const width of [360, 1440]) await test('palette: contrast and persistence ' + width, async () => {
    const { page, context } = await fixture({ startPath: '/settings', paletteDemo:true, viewport: { width, height: 850 }, touch: width < 600, reducedMotion:'reduce' });
    try {
      const group = page.getByRole('radiogroup', { name: 'Палитра' });
      await expect(group.getByRole('radio')).toHaveCount(6);
      const backgrounds = new Set();
      for (const mode of ['Тёмная', 'Светлая']) {
        await page.getByRole('radio', { name: mode, exact:true }).click();
        for (const label of ['Классика','Ирис','Хвоя','Песок','Прилив','Вишня']) {
          await group.getByText(label, { exact:true }).click();
          await expect(group.getByRole('radio',{name:label})).toBeChecked();
          const result = await page.evaluate(() => {
            const css = getComputedStyle(document.documentElement);
            function lum(key) {
              const hex = css.getPropertyValue('--bt-'+key).trim();
              const [r,g,b] = hex.slice(1).match(/../g).map(v => parseInt(v,16)/255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
              return r*.2126 + g*.7152 + b*.0722;
            }
            const ratios = ['ink','ink-2','ink-muted','accent'].flatMap(fg =>
              ['bg','sidebar','paper','surface','elevated'].map(bg => (Math.max(lum(fg),lum(bg))+.05)/(Math.min(lum(fg),lum(bg))+.05)));
            return {bg:css.getPropertyValue('--bt-bg'), min:Math.min(...ratios), overflow:document.documentElement.scrollWidth>innerWidth};
          });
          assert(result.min >= 4.5, label + ' '+mode+' '+result.min);
          assert.equal(result.overflow,false);
          backgrounds.add(result.bg);
          if (label === 'Ирис') await group.screenshot({path:output+'/palette-'+width+'-'+mode+'.png'});
        }
      }
      assert.equal(backgrounds.size,12);
      await page.reload();
      await expect(group.getByRole('radio',{name:'Вишня'})).toBeChecked();
      await page.getByRole('radio',{name:'Система',exact:true}).click();
      await page.emulateMedia({colorScheme:'light'});
      await expect(page.locator('html')).toHaveAttribute('data-theme','light');
      await expect(group.getByRole('radio',{name:'Вишня'})).toBeChecked();
      await page.goto(base+'/chat?c=chat-a');
      await expect(page.locator('table').first()).toBeVisible();
      await expect(page.locator('a[href*="example.org/details"]').first()).toBeVisible();
      await expect(page.getByRole('textbox',{name:'Сообщение',exact:true})).toBeVisible();
      await page.screenshot({path:output+'/chat-palette-'+width+'.png'});
    } finally { await context.close(); }
  });
  for (const width of process.env.BITTHINK_UI_SKIP_SURFACES ? [] : [390, 1440]) for (const theme of ['light', 'dark']) for (const surface of ['login', 'landing', 'billing', 'settings', 'project']) {
    await test(`presentation: surface ${surface} ${width} ${theme}`, async () => {
      const options = { viewport: { width, height: width < 600 ? 844 : 900 }, touch: width < 600, theme };
      const f = surface === 'project' ? await projectFixture(options) : await fixture({ ...options, startPath: { login: '/login', landing: '/', billing: '/billing', settings: '/settings' }[surface], signedOut: surface === 'login' || surface === 'landing', handleRoute: async ({ path, route }) => {
        if (path === '/models/prompts') { await route.fulfill({ json: { prompts: [], active: null } }); return true; }
        if (path === '/billing/plans') { await route.fulfill({ json: { plans: [] } }); return true; }
      } });
      try {
        if (surface === 'project') {
          await f.workspace.getByRole('tab', { name: 'Результаты', exact: true }).click();
          await f.workspace.getByRole('button', { name: /Сравнение поставщиков/ }).click();
          await expect(f.workspace.getByRole('region', { name: 'Сравнение поставщиков', exact: true })).toBeVisible();
        } else await expect(f.page.locator('#main')).toContainText({ login: 'С возвращением', landing: 'Bit', billing: 'Общий запас', settings: 'Настройки' }[surface]);
        await f.page.evaluate(() => document.fonts.ready);
        assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${surface} overflows at ${width}`);
        await f.page.screenshot({ path: `${output}/${surface}-${width}-${theme}.png`, animations: 'disabled', fullPage: true });
        if (process.env.BITTHINK_AXE_PATH) {
          await f.page.addScriptTag({ path: process.env.BITTHINK_AXE_PATH });
          const violations = await f.page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(v => ({ id: v.id, impact: v.impact, description: v.description, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })));
          accessibility.push({ surface, width, theme, violations });
          console.log(`A11Y ${surface} ${width} ${theme}: ${violations.map(v => v.id + '(' + v.nodes.length + ')').join(', ') || 'no violations'}`);
        }
      } finally { await f.context.close(); }
    });
  }
  if (accessibility.length) await writeFile(`${output}/accessibility.json`, JSON.stringify(accessibility, null, 2));
  assert(reachedStart, 'Requested UX start case was not found');
  assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  console.log(`PASS ${passed} UX checks; no browser exceptions`);
} finally { await browser.close(); }
