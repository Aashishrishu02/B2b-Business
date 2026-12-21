// Final optimization measurement harness (local only).
// Boots the compiled API against an isolated, throwaway Postgres + Redis, seeds a
// deterministic fixture, serves one or more frontend dist folders, and records for each:
// initial JS/CSS bytes, first and cached route navigation times, API request counts,
// SQL queries per page, LCP/CLS, and horizontal overflow at responsive widths.
//
// Usage (from server/, after `npm run build`):
//   QA_PG_URL=postgresql://qa@127.0.0.1:55471/meridian_opt_qa QA_REDIS_URL=redis://127.0.0.1:56471/0 \
//   node test/final-optimization-measure.mjs <label>=<distDir> [<label>=<distDir> ...]
// No external network: DNS for non-local hosts is refused inside this process.
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';

const PG_URL = process.env.QA_PG_URL;
const REDIS_URL = process.env.QA_REDIS_URL;
if (!PG_URL || !/127\.0\.0\.1:5\d{4}\//.test(PG_URL)) throw Error('QA_PG_URL must be an isolated local 127.0.0.1:5xxxx database');
if (!REDIS_URL || !/127\.0\.0\.1:5\d{4}/.test(REDIS_URL)) throw Error('QA_REDIS_URL must be an isolated local Redis');
const API_PORT = 5001; // matches VITE_API_URL baked into both builds
const WEB_PORT = 7491;
const ORIGIN = `http://localhost:${WEB_PORT}`;

Object.assign(process.env, {
  NODE_ENV: 'test',
  PORT: String(API_PORT),
  DATABASE_URL: PG_URL,
  DIRECT_URL: PG_URL,
  REDIS_URL,
  READ_CACHE_ENABLED: 'true',
  READ_CACHE_NAMESPACE: `meridian:qa:opt:${Date.now()}`,
  JWT_ACCESS_SECRET: 'qa-final-opt-access-secret-32-characters',
  JWT_REFRESH_SECRET: 'qa-final-opt-refresh-secret-32-characters',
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
  cb(new Error('External DNS disabled in measurement harness'));
};

const als = new AsyncLocalStorage();
const clientProto = pg.Client.prototype;
const origQuery = Reflect.get(clientProto, 'query');
clientProto.query = function (...args) {
  const s = als.getStore();
  if (s) s.sql++;
  return Reflect.apply(origQuery, this, args);
};

const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../dist/app.module.js');
const { configureApp } = await import('../dist/app-setup.js');
const { PrismaService } = await import('../dist/prisma/prisma.service.js');
const { hashPassword } = await import('../dist/common/utils/crypto.util.js');

const app = await NestFactory.create(AppModule, { logger: ['error'], abortOnError: false });
const reqLog = [];
app.use((req, res, next) => {
  const s = { sql: 0, url: req.url, method: req.method, t: performance.now() };
  res.on('finish', () => reqLog.push({ ...s, status: res.statusCode, ms: performance.now() - s.t }));
  als.run(s, next);
});
configureApp(app);
await app.listen(API_PORT, '127.0.0.1');
const db = app.get(PrismaService);

// ---------- deterministic seed ----------
const password = 'QaFinalOpt#2026!';
const hash = await hashPassword(password);
async function seed() {
  const existing = await db.user.findUnique({ where: { email: 'owner@example.test' } });
  if (existing) return;
  const admin = await db.platformAdmin.create({ data: { email: 'admin@example.test', name: 'QA Admin', role: 'SUPER_ADMIN', status: 'ACTIVE', passwordHash: hash, mustChangePassword: false } });
  const user = await db.user.create({ data: { email: 'owner@example.test', name: 'Olivia Owner', passwordHash: hash, mustChangePassword: false } });
  const names = ['Alpha Dental Studio & Orthodontics', 'Beta Foods Kitchen', 'Gamma Fitness'];
  const words = ['Great service and friendly staff.', 'Waited longer than expected but the result was excellent.', 'Clean, professional, would recommend to anyone in the neighbourhood.', 'Not happy with the billing process.', 'Amazing!'];
  for (const [oi, name] of names.entries()) {
    const org = await db.organization.create({ data: { name, slug: `qa-org-${oi}` } });
    await db.organizationMembership.create({ data: { organizationId: org.id, userId: user.id, role: 'OWNER', status: 'ACTIVE' } });
    const conn = await db.googleConnection.create({ data: { organizationId: org.id, googleSubjectId: `sub-${oi}`, googleEmail: `owner${oi}@example.test`, status: 'ACTIVE' } });
    const acct = await db.googleAccount.create({ data: { organizationId: org.id, googleConnectionId: conn.id, accountResourceName: `accounts/${1000 + oi}`, accountName: `${name} Account`, verificationState: 'VERIFIED' } });
    for (let li = 0; li < 6; li++) {
      const loc = await db.location.create({ data: { organizationId: org.id, googleAccountId: acct.id, googleLocationId: `${oi}${li}`, googleResourceName: `locations/${oi}${li}`, name: `${name} — ${['Downtown', 'Riverside Business Park North Wing', 'Airport', 'Old Town', 'Westfield Mall Level 2', 'Harbour'][li]}`, address: `${100 + li} Long Example Boulevard, Suite ${li}, Springfield 560001`, primaryCategory: 'Dentist', phoneNumber: '+91 80 0000 000' + li, websiteUri: 'https://example.test', isActive: true } });
      const reviews = [];
      for (let ri = 0; ri < 40; ri++) {
        const d = new Date(Date.now() - (ri * 2 + li) * 86400000);
        reviews.push({ organizationId: org.id, locationId: loc.id, googleReviewId: `r-${oi}-${li}-${ri}`, reviewerName: `Reviewer ${ri}`, starRating: 1 + ((ri * 7 + li) % 5), comment: words[ri % words.length], sentiment: ['POSITIVE', 'NEUTRAL', 'NEGATIVE'][ri % 3], publishedReply: ri % 3 === 0 ? 'Thank you for your feedback!' : null, googleCreatedAt: d, googleUpdatedAt: d });
      }
      await db.review.createMany({ data: reviews });
      const perf = [];
      for (let di = 0; di < 90; di++) {
        const day = new Date(Date.UTC(2026, 11, 20) - di * 86400000);
        for (const metricType of ['BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 'WEBSITE_CLICKS', 'CALL_CLICKS', 'BUSINESS_DIRECTION_REQUESTS'])
          perf.push({ organizationId: org.id, locationId: loc.id, metricType, metricDate: day, value: 5 + ((di * 13 + li * 7) % 40) });
      }
      await db.locationPerformance.createMany({ data: perf });
    }
  }
  return admin;
}
await seed();

async function login(kind) {
  const url = kind === 'platform' ? '/platform/auth/login' : '/auth/login';
  const email = kind === 'platform' ? 'admin@example.test' : 'owner@example.test';
  const r = await fetch(`http://127.0.0.1:${API_PORT}/api/v1${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ email, password }) });
  const b = await r.json();
  const t = b.data?.tokens ?? b.data;
  if (!t?.accessToken) throw Error(`${kind} login failed: ${r.status}`);
  return t;
}
const firstOrg = await db.organization.findFirstOrThrow({ where: { slug: 'qa-org-0' } });

// ---------- static server for the selected dist ----------
let currentDist = '';
const web = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, ORIGIN).pathname);
  const file = p.startsWith('/assets/') && !p.includes('..') ? p : '/index.html';
  try {
    const body = await readFile(currentDist + file);
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => web.listen(WEB_PORT, '127.0.0.1', r));

// ---------- Chrome ----------
const profile = await mkdtemp(path.join(os.tmpdir(), 'meridian-opt-chrome-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--host-resolver-rules=MAP fonts.googleapis.com 127.0.0.1:9, MAP fonts.gstatic.com 127.0.0.1:9', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let port = '';
for (let i = 0; i < 100 && !port; i++) {
  try { port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { await new Promise((r) => setTimeout(r, 100)); }
}

async function openTab() {
  const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let seq = 0;
  const pending = new Map();
  const net = [];
  const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
    if (m.method === 'Network.responseReceived') net.push({ id: m.params.requestId, url: m.params.response.url, type: m.params.type, fromCache: m.params.response.fromDiskCache });
    if (m.method === 'Network.loadingFinished') { const n = net.find((x) => x.id === m.params.requestId); if (n) n.bytes = m.params.encodedDataLength; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.split('\n')[0]);
  };
  const cmd = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++seq, (m) => (m.error ? reject(Error(method + ' ' + JSON.stringify(m.error))) : resolve(m.result)));
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  const ev = async (expression) => {
    const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return r.result?.value;
  };
  await cmd('Page.enable'); await cmd('Runtime.enable'); await cmd('Network.enable');
  return { cmd, ev, net, errors, close: async () => { ws.close(); await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`); } };
}

const READY = `(() => { const m = document.querySelector('main'); if (!m) return false; const t = m.innerText; return t.length > 40 && !/Loading|Verifying workspace|Checking/i.test(t) && !m.querySelector('[aria-busy="true"], .animate-pulse'); })()`;
async function waitReady(t, ms = 15000) {
  const s = performance.now();
  while (performance.now() - s < ms) { if (await t.ev(READY)) return performance.now() - s; await new Promise((r) => setTimeout(r, 20)); }
  return null;
}
const VITALS = `new Promise((res) => { let lcp = 0, cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); setTimeout(() => res({ lcp: Math.round(lcp), cls: Math.round(cls * 1000) / 1000 }), 300); })`;
const PROBE = `(() => {
  const vw = document.documentElement.clientWidth;
  const off = [];
  // Nearest ancestor that clips or scrolls horizontally. Scroll containers (tables, chip rows)
  // are intentional; content cut off by a hidden/clip ancestor is reported as clipped.
  const container = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (/(auto|scroll|hidden|clip)/.test(o)) return { p, scroll: /(auto|scroll)/.test(o) }; } return null; };
  const clippedOff = [];
  for (const el of document.querySelectorAll('main *, header *')) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || getComputedStyle(el).position === 'fixed' || el.closest('[aria-hidden="true"], .sr-only, [role="dialog"]')) continue;
    const c = container(el);
    if (!c || c.scroll) continue;
    const pr = c.p.getBoundingClientRect();
    if (r.right > pr.right + 2 && r.left < pr.right) { clippedOff.push(el.tagName.toLowerCase() + ' +' + Math.round(r.right - pr.right) + 'px "' + (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30).replace(/\\n/g, ' ') + '"'); if (clippedOff.length >= 4) break; }
  }
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    const c = container(el);
    if (!r.width || !r.height || r.right <= vw + 1 || getComputedStyle(el).position === 'fixed' || c) continue;
    off.push(el.tagName.toLowerCase() + '.' + String(el.className?.baseVal ?? el.className ?? '').trim().split(/\\s+/).slice(0, 5).join('.') + ' right=' + Math.round(r.right) + ' "' + (el.innerText || el.textContent || '').trim().slice(0, 30).replace(/\\n/g, ' ') + '"');
    if (off.length >= 5) break;
  }
  const small = [...document.querySelectorAll('main button, main a[href], header button, header a[href]')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.height && r.height < 24 && getComputedStyle(b).display !== 'inline'; }).map((b) => (b.getAttribute('aria-label') || b.innerText || '').trim().slice(0, 20));
  return { overflow: document.documentElement.scrollWidth - vw, off, clipped: clippedOff, small: small.slice(0, 6), smallCount: small.length, crashed: /Something went wrong|Unexpected Application Error/i.test(document.body.innerText) };
})()`;

const TENANT = ['/dashboard', '/locations', '/reviews', '/posts', '/media', '/website-analytics', '/search-console', '/instagram', '/reports', '/ranking', '/subscription', '/settings'];
const PLATFORM = ['/dashboard', '/businesses', '/users', '/plans', '/subscriptions', '/google-accounts', '/activity'];
const ROUTE_FILTER = process.env.ROUTES ? JSON.parse(process.env.ROUTES) : null;
const WIDTHS = (process.env.WIDTHS ? JSON.parse(process.env.WIDTHS) : [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]);
const SKIP_RESPONSIVE = process.env.SKIP_RESPONSIVE === '1';

async function setSession(t, kind, tokens) {
  await t.cmd('Page.navigate', { url: ORIGIN + '/team-login' });
  await new Promise((r) => setTimeout(r, 400));
  await t.ev(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('meridian_')) localStorage.removeItem(k);
    localStorage.setItem('meridian_${kind}_access_token', ${JSON.stringify(tokens.accessToken)});
    localStorage.setItem('meridian_${kind}_refresh_token', ${JSON.stringify(tokens.refreshToken)});
    localStorage.setItem('meridian_active_organization_id', ${JSON.stringify(firstOrg.id)});
    localStorage.setItem('meridian_platform_active_business_id', ${JSON.stringify(firstOrg.id)});
    localStorage.setItem('meridian_theme', ${JSON.stringify(process.env.THEME || 'light')}); })()`);
}

async function spaNavigate(t, route) {
  // Client-side navigation through React Router (same mechanism as clicking a sidebar link),
  // then wait until the URL has changed so readiness is measured for the new route.
  await t.ev(`(() => { window.__navMark = document.querySelector('main')?.innerText.slice(0, 200); history.pushState({}, '', ${JSON.stringify(route)}); dispatchEvent(new PopStateEvent('popstate')); })()`);
  for (let i = 0; i < 100; i++) {
    if (await t.ev(`location.pathname === ${JSON.stringify(route)}`)) break;
    await new Promise((r) => setTimeout(r, 10));
  }
}

const output = {};
for (const arg of process.argv.slice(2)) {
  const [label, dir] = arg.split('=');
  currentDist = path.resolve(dir);
  await stat(currentDist + '/index.html');
  const res = { label, pages: {}, responsive: [], errors: [] };

  {
    const t = await openTab();
    const homeRuns = [];
    for (let i = 0; i < 3; i++) {
      await t.cmd('Network.clearBrowserCache');
      t.net.length = 0;
      const t0 = performance.now();
      await t.cmd('Page.navigate', { url: ORIGIN + '/' });
      for (let k = 0; k < 500 && !(await t.ev(`document.body.innerText.length > 200`)); k++) await new Promise((r) => setTimeout(r, 20));
      const ms = Math.round(performance.now() - t0);
      await new Promise((r) => setTimeout(r, 300));
      const vitals = await t.ev(VITALS);
      const scripts = [...new Map(t.net.filter((n) => n.type === 'Script').map((n) => [n.url, n])).values()];
      homeRuns.push({ ms, ...vitals, js: scripts.reduce((a, n) => a + (n.bytes || 0), 0), files: scripts.length });
      await t.cmd('Page.navigate', { url: 'about:blank' });
    }
    const sorted = homeRuns.map((r) => r.ms).sort((a, b) => a - b);
    res.pages['public:/'] = { loadMs: sorted[1], samples: homeRuns.map((r) => r.ms), lcp: homeRuns.map((r) => r.lcp).sort((a, b) => a - b)[1], cls: homeRuns[2].cls, jsBytes: homeRuns[2].js, jsFiles: homeRuns[2].files };
    await t.close();
  }

  // Initial load: cold browser cache, then SPA navigation.
  for (const [kind, routes] of [['tenant', TENANT], ['platform', PLATFORM]].filter(([k]) => !process.env.ONLY_KIND || process.env.ONLY_KIND === k)) {
    const tokens = await login(kind);
    const t = await openTab();
    await setSession(t, kind, tokens);
    const median = (a) => { const v = a.filter((x) => x !== null).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
    const uniq = (type) => [...new Map(t.net.filter((n) => n.type === type).map((n) => [n.url, n])).values()];
    const runs = [];
    // Cold loads: cache cleared after the session is stored, median of 3.
    for (let i = 0; i < 3; i++) {
      await t.cmd('Page.navigate', { url: 'about:blank' });
      await new Promise((r) => setTimeout(r, 150));
      await t.cmd('Network.clearBrowserCache');
      t.net.length = 0; reqLog.length = 0;
      const t0 = performance.now();
      await t.cmd('Page.navigate', { url: ORIGIN + '/dashboard' });
      const ready = await waitReady(t);
      const loadMs = ready === null ? null : Math.round(performance.now() - t0);
      await new Promise((r) => setTimeout(r, 300));
      const vitals = await t.ev(VITALS);
      if (process.env.DEBUG_TIMING && i === 2) console.error(label, JSON.stringify(await t.ev(`performance.getEntriesByType('resource').map((e) => [e.name.replace(/^.*\\/(assets|api\\/v1)\\//, '').slice(0, 40), Math.round(e.startTime), Math.round(e.responseEnd)])`)));
      runs.push({ loadMs, ...vitals, js: uniq('Script').reduce((a, n) => a + (n.bytes || 0), 0), css: uniq('Stylesheet').reduce((a, n) => a + (n.bytes || 0), 0), files: uniq('Script').length, api: reqLog.filter((r) => r.method !== 'OPTIONS').length, sql: reqLog.reduce((a, r) => a + r.sql, 0) });
    }
    res.pages[String(kind) + ':initial'] = { loadMs: median(runs.map((r) => r.loadMs)), samples: runs.map((r) => r.loadMs), lcp: median(runs.map((r) => r.lcp)), cls: median(runs.map((r) => r.cls)), jsBytes: runs[2].js, cssBytes: runs[2].css, jsFiles: runs[2].files, api: runs[2].api, sql: runs[2].sql };

    // First and cached SPA navigation per route.
    for (const pass of process.env.ONLY_INITIAL ? [] : ['first', 'cached']) {
      for (const route of routes.slice(1).concat(routes[0])) {
        reqLog.length = 0;
        const s = performance.now();
        await spaNavigate(t, route);
        await new Promise((r) => setTimeout(r, 30));
        const ready2 = await waitReady(t);
        const ms = ready2 === null ? null : Math.round(performance.now() - s);
        await new Promise((r) => setTimeout(r, 250));
        const api = reqLog.filter((r) => r.method !== 'OPTIONS');
        const key = String(kind) + ':' + String(route);
        res.pages[key] = { ...res.pages[key], [pass + 'Ms']: ms, [pass + 'Api']: api.length, [pass + 'Sql']: api.reduce((a, r) => a + r.sql, 0), [pass + 'Slowest']: api.sort((a, b) => b.ms - a.ms)[0] ? `${api[0].url.split('?')[0].replace('/api/v1', '')} ${Math.round(api[0].ms)}ms` : '-', [pass + 'Status']: [...new Set(api.map((r) => r.status))].join(',') };
      }
    }

    if (!SKIP_RESPONSIVE) {
      for (const w of WIDTHS) {
        await t.cmd('Emulation.setDeviceMetricsOverride', { width: w, height: w < 768 ? 812 : 900, deviceScaleFactor: 1, mobile: w < 768 });
        for (const route of routes.filter((r) => !ROUTE_FILTER || ROUTE_FILTER.includes(r))) {
          await t.cmd('Page.navigate', { url: ORIGIN + route });
          await waitReady(t, 8000);
          await new Promise((r) => setTimeout(r, 200));
          const p = await t.ev(PROBE);
          if (process.env.PROBE_EVAL) console.error(route, w, JSON.stringify(await t.ev(process.env.PROBE_EVAL)));
          res.responsive.push({ kind, route, w, ...p });
          if (process.env.SHOTS && (process.env.SHOT_WIDTHS ? JSON.parse(process.env.SHOT_WIDTHS) : [375, 768, 1440]).includes(w)) {
            const { data } = await t.cmd('Page.captureScreenshot', { format: 'png' });
            await (await import('node:fs/promises')).writeFile([process.env.SHOTS, '/', label, '-', kind, route.replace(/\//g, '_'), '-', w, '.png'].join(''), Buffer.from(data, 'base64'));
          }
        }
      }
      await t.cmd('Emulation.clearDeviceMetricsOverride');
    }
    res.errors.push(...t.errors);
    await t.close();
  }
  output[label] = res;
}

console.log(JSON.stringify(output, null, 1));
chrome.kill('SIGTERM');
await new Promise((r) => chrome.once('exit', r));
web.close();
await app.close();
await rm(profile, { recursive: true, force: true }).catch(() => {});
process.exit(0);
