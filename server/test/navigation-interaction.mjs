// Focused navigation & click-interaction test (local only).
// Boots the compiled API against an isolated, throwaway Postgres + Redis, seeds a
// deterministic fixture, serves a frontend build, and drives headless Chrome with real
// CDP mouse/keyboard input. Every check asserts the resulting URL (or that the URL did
// NOT change) and that no access-denied / not-found page or runtime error appears.
//
// Usage (from server/, after `npm run build`; the frontend build must target this API):
//   (cd ../frontend && VITE_API_URL=http://localhost:5091/api/v1 npx vite build --outDir <dist>)
//   QA_PG_URL=postgresql://qa@127.0.0.1:55471/meridian_nav_qa QA_REDIS_URL=redis://127.0.0.1:56471/0 \
//   QA_API_PORT=5091 node test/navigation-interaction.mjs <dist>
// No external network: DNS for non-local hosts is refused inside this process.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const PG_URL = process.env.QA_PG_URL;
const REDIS_URL = process.env.QA_REDIS_URL;
if (!PG_URL || !/127\.0\.0\.1:5\d{4}\//.test(PG_URL)) throw Error('QA_PG_URL must be an isolated local 127.0.0.1:5xxxx database');
if (!REDIS_URL || !/127\.0\.0\.1:5\d{4}/.test(REDIS_URL)) throw Error('QA_REDIS_URL must be an isolated local Redis');
const DIST = process.argv[2];
if (!DIST) throw Error('usage: node test/navigation-interaction.mjs <frontend dist dir>');
const API_PORT = Number(process.env.QA_API_PORT || 5091);
const WEB_PORT = Number(process.env.QA_WEB_PORT || 7492);
const ORIGIN = `http://localhost:${WEB_PORT}`;

Object.assign(process.env, {
  NODE_ENV: 'test',
  PORT: String(API_PORT),
  DATABASE_URL: PG_URL,
  DIRECT_URL: PG_URL,
  REDIS_URL,
  READ_CACHE_ENABLED: 'true',
  READ_CACHE_NAMESPACE: `meridian:qa:nav:${Date.now()}`,
  JWT_ACCESS_SECRET: 'qa-navigation-access-secret-32-characters',
  JWT_REFRESH_SECRET: 'qa-navigation-refresh-secret-32-characters',
  FRONTEND_URL: ORIGIN,
  CORS_ORIGINS: ORIGIN,
  GOOGLE_SYNC_ENABLED: 'false',
  GBP_AUTO_SYNC_ENABLED: 'false',
  IMAGE_GENERATION_ENABLED: 'false',
  GEMINI_API_KEY: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  RAZORPAY_KEY_ID: '',
  RAZORPAY_KEY_SECRET: '',
  RAZORPAY_WEBHOOK_SECRET: '',
  LIVE_GBP_PUBLISH_ENABLED: 'false',
  BILLING_LIFECYCLE_ENABLED: 'false',
});
const dns = await import('node:dns');
const origLookup = dns.default.lookup;
dns.default.lookup = (host, options, callback) => {
  const cb = typeof options === 'function' ? options : callback;
  if (['localhost', '127.0.0.1', '::1'].includes(host)) return origLookup(host, options, callback);
  cb(new Error('External DNS disabled in navigation test'));
};

const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../dist/app.module.js');
const { configureApp } = await import('../dist/app-setup.js');
const { PrismaService } = await import('../dist/prisma/prisma.service.js');
const { hashPassword } = await import('../dist/common/utils/crypto.util.js');

const app = await NestFactory.create(AppModule, { logger: ['error'], abortOnError: false });
const mutations = [];
app.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) mutations.push(`${req.method} ${req.url}`);
  next();
});
configureApp(app);
await app.listen(API_PORT, '127.0.0.1');
const db = app.get(PrismaService);

// ---------- deterministic seed ----------
const password = 'QaNavigation#2026!';
const hash = await hashPassword(password);
const ids = {};
{
  await db.platformAdmin.create({ data: { email: 'admin@example.test', name: 'QA Admin', role: 'SUPER_ADMIN', status: 'ACTIVE', passwordHash: hash, mustChangePassword: false } });
  await db.platformAdmin.create({ data: { email: 'manager@example.test', name: 'QA Platform Manager', role: 'PLATFORM_MANAGER', status: 'ACTIVE', passwordHash: hash, mustChangePassword: false } });
  const owner = await db.user.create({ data: { email: 'owner@example.test', name: 'Olivia Owner', passwordHash: hash, mustChangePassword: false } });
  const staff = await db.user.create({ data: { email: 'staff@example.test', name: 'Sam Staff', passwordHash: hash, mustChangePassword: false } });
  ids.owner = owner.id;
  ids.orgs = [];
  for (const [oi, name] of ['Alpha Dental Studio', 'Beta Foods Kitchen', 'Gamma Fitness'].entries()) {
    const org = await db.organization.create({ data: { name, slug: `qa-nav-org-${oi}` } });
    ids.orgs.push(org.id);
    await db.organizationMembership.create({ data: { organizationId: org.id, userId: owner.id, role: 'OWNER', status: 'ACTIVE' } });
    if (oi === 0) await db.organizationMembership.create({ data: { organizationId: org.id, userId: staff.id, role: 'STAFF', status: 'ACTIVE' } });
    const conn = await db.googleConnection.create({ data: { organizationId: org.id, googleSubjectId: `nav-sub-${oi}`, googleEmail: `owner${oi}@example.test`, status: 'ACTIVE' } });
    const acct = await db.googleAccount.create({ data: { organizationId: org.id, googleConnectionId: conn.id, accountResourceName: `accounts/${2000 + oi}`, accountName: `${name} Account`, verificationState: 'VERIFIED' } });
    for (let li = 0; li < 2; li++) {
      const loc = await db.location.create({ data: { organizationId: org.id, googleAccountId: acct.id, googleLocationId: `n${oi}${li}`, googleResourceName: `locations/n${oi}${li}`, name: `${name} — ${['Downtown', 'Harbour'][li]}`, primaryCategory: 'Dentist', isActive: true } });
      const reviews = [];
      for (let ri = 0; ri < 8; ri++) {
        const d = new Date(Date.now() - (ri + li) * 86400000);
        reviews.push({ organizationId: org.id, locationId: loc.id, googleReviewId: `nav-r-${oi}-${li}-${ri}`, reviewerName: `Reviewer ${ri}`, starRating: 1 + (ri % 5), comment: 'Seeded review for navigation tests.', publishedReply: ri % 2 ? 'Thanks!' : null, googleCreatedAt: d, googleUpdatedAt: d });
      }
      await db.review.createMany({ data: reviews });
    }
  }
  await db.plan.create({ data: { code: 'qa-nav-plan', name: 'QA Starter', amountPaise: 0, isActive: true } });
  // In-app notifications for the owner in org 0, one per category whose destination differs by workspace.
  for (const category of ['GOOGLE', 'TEAM', 'REPORTS', 'REVIEWS']) {
    await db.notification.create({ data: { organizationId: ids.orgs[0], userId: owner.id, category, type: `QA_${category}`, title: `QA ${category} notice`, body: 'Navigation test notification', status: 'SENT', channel: 'IN_APP' } });
  }
}

async function login(kind, email) {
  const url = kind === 'platform' ? '/platform/auth/login' : '/auth/login';
  const r = await fetch(`http://127.0.0.1:${API_PORT}/api/v1${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ email, password }) });
  const b = await r.json();
  const t = b.data?.tokens ?? b.data;
  if (!t?.accessToken) throw Error(`${kind} login failed for ${email}: ${r.status} ${JSON.stringify(b).slice(0, 200)}`);
  return t;
}

// ---------- static server for the frontend build ----------
const web = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, ORIGIN).pathname);
  const file = p.startsWith('/assets/') && !p.includes('..') ? p : '/index.html';
  try {
    const body = await readFile(DIST + file);
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
    res.writeHead(200, { 'Content-Type': type });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => web.listen(WEB_PORT, '127.0.0.1', r));

// ---------- Chrome ----------
const profile = await mkdtemp(path.join(os.tmpdir(), 'meridian-nav-chrome-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--host-resolver-rules=MAP fonts.googleapis.com 127.0.0.1:9, MAP fonts.gstatic.com 127.0.0.1:9', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });
let port = '';
for (let i = 0; i < 100 && !port; i++) {
  try { port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { await new Promise((r) => setTimeout(r, 100)); }
}
const tabInfo = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(tabInfo.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map();
const pageErrors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails.exception?.description?.split('\n')[0]);
};
const cmd = (method, params = {}) => new Promise((resolve, reject) => {
  pending.set(++seq, (m) => (m.error ? reject(Error(method + ' ' + JSON.stringify(m.error))) : resolve(m.result)));
  ws.send(JSON.stringify({ id: seq, method, params }));
});
const ev = async (expression) => (await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
await cmd('Page.enable'); await cmd('Runtime.enable');
await cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- helpers ----------
const results = [];
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const here = () => ev('location.pathname + location.search');
const DENIED = /Access Required|Access Restricted|Page not found|Something went wrong|Unexpected Application Error/i;
async function settle(ms = 8000) {
  const s = Date.now();
  while (Date.now() - s < ms) {
    const ok = await ev(`(() => { const m = document.querySelector('main'); if (!m) return false; const t = m.innerText; return t.length > 30 && !/Loading|Verifying|Checking/i.test(t) && !m.querySelector('[aria-busy="true"], .animate-pulse'); })()`);
    if (ok) return true;
    await sleep(40);
  }
  return false;
}
async function pageDenied() { return ev(`(${DENIED}).test(document.querySelector('main')?.innerText || document.body.innerText)`); }

// Real mouse click on the element found by `finder` (a JS expression returning an Element).
// Fails if another element (an overlay) would receive the click at the target's centre.
async function click(finder) {
  const r = await ev(`(() => { const el = (${finder}); if (!el) return { missing: true };
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const b = el.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, intercepted: hit && hit !== el && !el.contains(hit) ? (hit.tagName + ' ' + (hit.innerText || '').slice(0, 30)) : null }; })()`);
  if (!r || r.missing) return { error: 'element not found' };
  if (r.intercepted) return { error: 'click intercepted by ' + r.intercepted };
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await cmd('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  }
  await sleep(120);
  return {};
}
async function key(keyName, modifiers = 0, code = keyName) {
  const k = { key: keyName, code, modifiers, windowsVirtualKeyCode: keyName === 'Escape' ? 27 : keyName.length === 1 ? keyName.toUpperCase().charCodeAt(0) : 0 };
  await cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k });
  await cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  await sleep(150);
}
async function waitFor(pred, ms = 6000) {
  const s = Date.now();
  while (Date.now() - s < ms) { if (await ev(pred)) return true; await sleep(40); }
  return false;
}
async function waitPath(expected, ms = 8000) {
  const s = Date.now();
  let cur = '';
  while (Date.now() - s < ms) {
    cur = await here();
    if (typeof expected === 'function' ? expected(cur) : cur === expected) return cur;
    await sleep(40);
  }
  return cur;
}
async function startSession(kind, tokens, orgId) {
  await cmd('Page.navigate', { url: ORIGIN + '/team-login' });
  await sleep(500);
  await ev(`(() => { localStorage.clear();
    localStorage.setItem('meridian_${kind}_access_token', ${JSON.stringify(tokens.accessToken)});
    localStorage.setItem('meridian_${kind}_refresh_token', ${JSON.stringify(tokens.refreshToken)});
    ${orgId ? `localStorage.setItem('meridian_active_organization_id', ${JSON.stringify(orgId)}); localStorage.setItem('meridian_platform_active_business_id', ${JSON.stringify(orgId)});` : ''} })()`);
}
async function open(route) {
  await cmd('Page.navigate', { url: ORIGIN + route });
  await settle();
}
const byText = (sel, text, root = 'document') => `[...${root}.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.offsetParent !== null && e.innerText.trim().replace(/\\s+/g, ' ').includes(${JSON.stringify(text)}))`;

// Click every sidebar link, asserting the URL and that the module renders (not denied).
async function sidebarSweep(label) {
  await open('/dashboard');
  const links = await ev(`[...document.querySelectorAll('nav[aria-label="Sidebar navigation"] a[href]')].map((a) => new URL(a.href).pathname)`);
  record(`${label}: sidebar renders links`, links.length > 5, `${links.length} links`);
  for (const href of links) {
    const c = await click(`document.querySelector('nav[aria-label="Sidebar navigation"] a[href="${href}"]')`);
    const cur = await waitPath((p) => p.split('?')[0] === href);
    await settle();
    const denied = await pageDenied();
    record(`${label}: sidebar → ${href}`, !c.error && cur.split('?')[0] === href && !denied, c.error || (denied ? 'access denied / error page' : cur));
  }
}

// Every link inside <main> on a page must land on a page the viewer may open.
async function noDeniedLinks(label, route) {
  await open(route);
  const hrefs = await ev(`[...new Set([...document.querySelectorAll('main a[href]')].filter((a) => a.offsetParent !== null && new URL(a.href).origin === location.origin).map((a) => new URL(a.href).pathname + new URL(a.href).search))]`);
  let bad = [];
  for (const href of hrefs) {
    await open(route);
    const c = await click(`[...document.querySelectorAll('main a[href]')].find((a) => a.offsetParent !== null && (new URL(a.href).pathname + new URL(a.href).search) === ${JSON.stringify(href)})`);
    const cur = await waitPath((p) => p === href || p.split('?')[0] === href.split('?')[0]);
    await settle();
    if (c.error || cur.split('?')[0] !== href.split('?')[0] || (await pageDenied())) bad.push(`${href}${c.error ? ' (' + c.error + ')' : ''}`);
  }
  record(`${label}: every link on ${route} opens a permitted page`, bad.length === 0, bad.length ? 'denied/misrouted: ' + bad.join(', ') : `${hrefs.length} links`);
}

// A click that must NOT navigate (and must not POST/PATCH/DELETE anything).
async function noNavigation(label, finder, { allowMutations = false } = {}) {
  const before = await here();
  const m0 = mutations.length;
  const c = await click(finder);
  await sleep(400);
  const after = await here();
  const muts = mutations.slice(m0);
  record(label, !c.error && after.split('?')[0] === before.split('?')[0] && (allowMutations || muts.length === 0), c.error || (after !== before ? `${before} → ${after}` : '') + (muts.length && !allowMutations ? ' mutations: ' + muts.join(', ') : ''));
}

try {
  // ===================== TENANT OWNER =====================
  await startSession('tenant', await login('tenant', 'owner@example.test'), ids.orgs[0]);
  await sidebarSweep('tenant owner');

  await open('/dashboard');
  let c = await click(byText('main a', 'Needs Reply'));
  record('tenant: KPI "Needs Reply" → /reviews?unansweredOnly=true', !c.error && (await waitPath('/reviews?unansweredOnly=true')) === '/reviews?unansweredOnly=true', c.error || (await here()));
  await open('/dashboard');
  c = await click(byText('main a', 'Average Rating'));
  record('tenant: KPI "Average Rating" → /analytics (Reviews tab)', !c.error && /^\/analytics\?.*tab=Reviews/.test(await waitPath((p) => p.startsWith('/analytics'))), c.error || (await here()));
  await open('/dashboard');
  await noNavigation('tenant: dashboard date preset "7 days" does not navigate', byText('main button', '7'));
  await noDeniedLinks('tenant owner', '/dashboard');

  await open('/reviews');
  await noNavigation('tenant: Reviews filter chip does not navigate', `document.querySelector('main section[aria-label="Review filters"] button[aria-pressed]')`);
  // Cmd/Ctrl+K on Reviews opens the palette (and is not swallowed as the "k" review shortcut).
  await key('k', 2 /* ctrl */);
  const paletteOpen = await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Command palette"]')`, 2000);
  await key('Escape', 0, 'Escape');
  const paletteClosed = await waitFor(`!document.querySelector('[role="dialog"][aria-label="Command palette"]')`, 2000);
  record('tenant: Ctrl+K on Reviews opens command palette; Esc closes it in place', paletteOpen && paletteClosed && (await here()).startsWith('/reviews'), `${paletteOpen}/${paletteClosed} ${await here()}`);

  await open('/analytics');
  await waitFor(`!!document.querySelector('main') && !/Loading/.test(document.querySelector('main').innerText)`, 8000);
  record('tenant: Analytics loads without the database-update notice', !(await ev(`/needs a database update|pending migrations/i.test(document.body.innerText)`)), (await ev(`document.querySelector('main')?.innerText.slice(0, 160)`)) || '');
  await noNavigation('tenant: Analytics tab switch stays on /analytics', `[...document.querySelectorAll('main button')].find((b) => b.innerText.trim() === 'Reviews' && !b.disabled && !b.classList.contains('selected'))`);

  // Command palette navigation.
  await open('/dashboard');
  await key('k', 2);
  await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Command palette"]')`, 2000);
  c = await click(byText('[role="dialog"][aria-label="Command palette"] button', 'Reports'));
  record('tenant: command palette "Reports" → /reports', !c.error && (await waitPath('/reports')) === '/reports', c.error || (await here()));

  // Notification bell: each item opens a route this workspace renders.
  for (const cat of ['GOOGLE', 'TEAM', 'REPORTS', 'REVIEWS']) {
    await open('/dashboard');
    await click(`document.querySelector('button[aria-label^="Notifications,"]')`);
    await waitFor(`!!document.querySelector('[aria-label="Recent notifications"]')`, 3000);
    await waitFor(`${byText('[aria-label="Recent notifications"] button', `QA ${cat} notice`)} != null`, 4000);
    c = await click(byText('[aria-label="Recent notifications"] button', `QA ${cat} notice`));
    const expected = { GOOGLE: '/locations', TEAM: '/settings', REPORTS: '/reports', REVIEWS: '/reviews' }[cat];
    const cur = await waitPath((p) => p.split('?')[0] === expected);
    await settle();
    record(`tenant: ${cat} notification → ${expected}`, !c.error && cur.split('?')[0] === expected && !(await pageDenied()), c.error || cur);
  }

  // Tenant business switcher keeps the current module.
  await open('/reports');
  await click(`document.querySelector('button[aria-label="Business Switcher"]')`);
  await waitFor(`!!document.querySelector('input[aria-label="Search assigned businesses"]')`, 2000);
  c = await click(byText('button', 'Beta Foods Kitchen'));
  await sleep(600);
  record('tenant: switching business on /reports stays on /reports', !c.error && (await here()) === '/reports' && (await ev(`localStorage.getItem('meridian_active_organization_id')`)) === ids.orgs[1], c.error || (await here()));

  // ===================== TENANT STAFF (restricted role) =====================
  await startSession('tenant', await login('tenant', 'staff@example.test'), ids.orgs[0]);
  await sidebarSweep('tenant staff');
  await noDeniedLinks('tenant staff', '/dashboard');

  // ===================== PLATFORM SUPER ADMIN =====================
  await startSession('platform', await login('platform', 'admin@example.test'), ids.orgs[0]);
  await sidebarSweep('platform admin');
  await noDeniedLinks('platform admin', '/dashboard');

  const switchTo = async (name) => {
    await click(`document.querySelector('button[aria-label="Business and Location Switcher"]')`);
    await waitFor(`!!document.querySelector('input[aria-label="Search businesses"]')`, 2000);
    return click(byText('button', name));
  };
  for (const route of ['/reports', '/ranking', '/website-analytics', '/search-console', '/instagram', '/google-accounts', '/reviews', '/users', '/analytics']) {
    await open(route);
    c = await switchTo('Beta Foods Kitchen');
    await sleep(500);
    const cur = await here();
    record(`platform: switching business on ${route} keeps the module`, !c.error && cur.split('?')[0] === route && (await ev(`localStorage.getItem('meridian_platform_active_business_id')`)) === ids.orgs[1], c.error || cur);
  }
  await open('/dashboard');
  c = await switchTo('Gamma Fitness');
  record('platform: choosing a business on the portfolio dashboard opens it', !c.error && (await waitPath(`/businesses/${ids.orgs[2]}?tab=overview`)) === `/businesses/${ids.orgs[2]}?tab=overview`, c.error || (await here()));
  await open(`/businesses/${ids.orgs[0]}?tab=analytics`);
  c = await switchTo('Beta Foods Kitchen');
  record('platform: switching on a business page keeps the same tab', !c.error && (await waitPath(`/businesses/${ids.orgs[1]}?tab=analytics`)) === `/businesses/${ids.orgs[1]}?tab=analytics`, c.error || (await here()));

  // Modal Cancel inside a form must close the modal without submitting.
  await open('/plans');
  c = await click(byText('main button', 'Edit'));
  const modalOpen = await waitFor(`!!document.querySelector('[role="dialog"] form')`, 3000);
  const m0 = mutations.length;
  const c2 = await click(byText('[role="dialog"] form button', 'Cancel'));
  const closed = await waitFor(`!document.querySelector('[role="dialog"] form')`, 3000);
  record('platform: Plans edit modal Cancel closes without saving', !c.error && !c2.error && modalOpen && closed && mutations.length === m0 && (await here()) === '/plans', [c.error, c2.error, !modalOpen && 'modal did not open', !closed && 'modal stayed open', mutations.length !== m0 && 'submitted: ' + mutations.slice(m0).join(', ')].filter(Boolean).join('; '));

  // Create Plan field grid: 2 columns on tablets, 5 only on wide screens, never overflowing.
  for (const [width, cols] of [[768, 2], [1024, 2], [1440, 5]]) {
    await cmd('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    const layout = await ev(`(() => { const grid = document.getElementById('plan-code')?.closest('.grid'); if (!grid) return null; const cells = [...grid.children]; const top = cells[0].getBoundingClientRect().top; return { cols: cells.filter((c) => Math.abs(c.getBoundingClientRect().top - top) < 2).length, minWidth: Math.round(Math.min(...cells.map((c) => c.getBoundingClientRect().width))), overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
    record(`platform: Create Plan form at ${width}px uses ${cols} columns without overflow`, !!layout && layout.cols === cols && layout.minWidth >= 120 && !layout.overflow, JSON.stringify(layout));
  }
  await cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await open('/analytics');
  await waitFor(`!!document.querySelector('main') && !/Loading/.test(document.querySelector('main').innerText)`, 8000);
  record('platform: Analytics loads without the database-update notice', !(await ev(`/needs a database update|pending migrations/i.test(document.body.innerText)`)), (await ev(`document.querySelector('main')?.innerText.slice(0, 160)`)) || '');

  // ===================== PLATFORM MANAGER (restricted role) =====================
  await startSession('platform', await login('platform', 'manager@example.test'), null);
  await sidebarSweep('platform manager');
  await noDeniedLinks('platform manager', '/dashboard');
} catch (err) {
  record('harness', false, String(err?.stack || err));
} finally {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed; ${pageErrors.length} uncaught page errors${pageErrors.length ? ': ' + [...new Set(pageErrors)].slice(0, 5).join(' | ') : ''}`);
  ws.close();
  const exited = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await exited;
  web.close();
  await app.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exitCode = failed.length || pageErrors.length ? 1 : 0;
}
