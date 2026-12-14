import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const PG_URL = 'postgresql://studioqa@127.0.0.1:55449/b2b_studio_qa';
const API_PORT = 5096;
const FRONTEND_PORT = 5196;

Object.assign(process.env, {
  NODE_ENV: 'test',
  PORT: String(API_PORT),
  FRONTEND_URL: `http://127.0.0.1:${FRONTEND_PORT}`,
  DATABASE_URL: PG_URL,
  DIRECT_URL: PG_URL,
  REDIS_HOST: '127.0.0.1',
  REDIS_PORT: '6379',
  REDIS_DB: '13',
  READ_CACHE_ENABLED: 'true',
  READ_CACHE_NAMESPACE: `b2b:qa:perf:${Date.now()}`,
  READ_CACHE_TTL_SECONDS: '15',
  JWT_ACCESS_SECRET: 'qa-perf-access-secret-32-characters-min',
  JWT_REFRESH_SECRET: 'qa-perf-refresh-secret-32-characters-min',
  GOOGLE_SYNC_ENABLED: 'false',
  IMAGE_GENERATION_ENABLED: 'false',
  VITE_API_URL: '/api/v1',
});

// Count SQL queries executed by pg per HTTP request
const als = new AsyncLocalStorage();
const origQuery = pg.Client.prototype.query;
pg.Client.prototype.query = function (...args) {
  const store = als.getStore();
  if (store) store.sqlCount += 1;
  return origQuery.apply(this, args);
};

const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../dist/app.module.js');
const { configureApp } = await import('../dist/app-setup.js');
const { PrismaService } = await import('../dist/prisma/prisma.service.js');
const { hashPassword } = await import('../dist/common/utils/crypto.util.js');
const { createServer } = await import('../../frontend/node_modules/vite/dist/node/index.js');

const app = await NestFactory.create(AppModule, { logger: false, bodyParser: false });
let currentReqSql = 0;
app.use((req, res, next) => {
  const store = { sqlCount: 0 };
  als.run(store, () => {
    res.on('finish', () => {
      currentReqSql += store.sqlCount;
    });
    next();
  });
});
configureApp(app);
await app.listen(API_PORT, '127.0.0.1');

const prisma = app.get(PrismaService);
const key = randomUUID();
const adminEmail = `qa-perf-${key.slice(0, 8)}@example.com`;
const adminPassword = 'QaPerfPassword#2026!';
const admin = await prisma.platformAdmin.create({
  data: {
    email: adminEmail,
    name: 'QA Perf Admin',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    passwordHash: await hashPassword(adminPassword),
    mustChangePassword: false,
    sessionVersion: 1,
  },
});
const org = await prisma.organization.findFirstOrThrow();
const loc = await prisma.location.findFirstOrThrow({ where: { organizationId: org.id } });

const loginRes = await fetch(`http://127.0.0.1:${API_PORT}/api/v1/platform/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: adminEmail, password: adminPassword }),
});
const loginBody = await loginRes.json();
const tokens = loginBody.data.tokens ?? loginBody.data;
if (!tokens?.accessToken) throw Error('Login failed: ' + JSON.stringify(loginBody));

const tmpDir = await mkdtemp('/tmp/b2b-perf-');
await writeFile(path.join(tmpDir, '.env'), 'VITE_API_URL=/api/v1\n');
const vite = await createServer({
  root: path.resolve('../frontend'),
  envDir: tmpDir,
  server: { host: '127.0.0.1', port: FRONTEND_PORT, proxy: { '/api': `http://127.0.0.1:${API_PORT}` } },
});
await vite.listen();

const chrome = spawn(
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${tmpDir}`, 'about:blank'],
  { stdio: 'ignore' },
);

const routes = [
  ['Dashboard', '/dashboard'],
  ['Businesses', '/businesses'],
  ['Google Accounts', '/google-accounts'],
  ['Locations', '/locations'],
  ['Reviews', '/reviews'],
  ['AI Assistant', '/ai-assistant'],
  ['Approval Queue', '/approval-queue'],
  ['Publishing History', '/publishing-history'],
  ['Automation Overview', '/automation-overview'],
  ['Automation', '/automation'],
  ['Posts', '/posts'],
  ['Media', '/media'],
  ['Analytics', '/analytics'],
  ['User Management', '/users'],
  ['Roles and Permissions', '/roles'],
  ['Notifications', '/notifications'],
  ['Activity Logs', '/activity'],
  ['Settings', '/settings'],
];

let ws;
try {
  let port = '';
  for (let i = 0; i < 60; i++) {
    try { port = (await readFile(path.join(tmpDir, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
  };
  const cmd = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++seq, (m) => (m.error ? reject(Error(JSON.stringify(m.error))) : resolve(m.result)));
      ws.send(JSON.stringify({ id: seq, method, params }));
    });
  const ev = async (expression) => {
    const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const waitFor = async (expr, ms = 10000) => {
    const start = Date.now();
    while (Date.now() - start < ms) {
      if (await ev(expr)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  await cmd('Page.navigate', { url: `http://127.0.0.1:${FRONTEND_PORT}/` });
  await waitFor('document.readyState === "complete"');
  await ev(`(() => {
    localStorage.setItem('meridian_platform_access_token', ${JSON.stringify(tokens.accessToken)});
    localStorage.setItem('meridian_platform_refresh_token', ${JSON.stringify(tokens.refreshToken)});
    localStorage.setItem('meridian_platform_active_business_id', ${JSON.stringify(org.id)});
  })()`);

  const report = [];
  for (const [name, route] of routes) {
    // First visit (cold)
    currentReqSql = 0;
    const t0 = performance.now();
    await cmd('Page.navigate', { url: `http://127.0.0.1:${FRONTEND_PORT}${route}` });
    await waitFor(`document.readyState === 'complete' && document.body.innerText.includes('Sign out') && !document.body.innerText.includes('Loading page') && !document.body.innerText.includes('Loading central') && !document.body.innerText.includes('Loading business') && !document.body.innerText.includes('Loading analytics') && !document.body.innerText.includes('Verifying workspace')`);
    await new Promise((r) => setTimeout(r, 150));
    const firstMs = Math.round(performance.now() - t0) - 150;
    const firstSql = currentReqSql;
    const firstApi = await ev(`performance.getEntriesByType('resource').filter(r => r.name.includes('/api/v1/')).map(r => ({ url: r.name.split('/api/v1/')[1].split('?')[0], ms: Math.round(r.duration) }))`);

    // Repeated visit (warm / cached)
    currentReqSql = 0;
    const t1 = performance.now();
    await cmd('Page.navigate', { url: `http://127.0.0.1:${FRONTEND_PORT}${route}` });
    await waitFor(`document.readyState === 'complete' && document.body.innerText.includes('Sign out') && !document.body.innerText.includes('Loading page') && !document.body.innerText.includes('Loading central') && !document.body.innerText.includes('Loading business') && !document.body.innerText.includes('Loading analytics') && !document.body.innerText.includes('Verifying workspace')`);
    await new Promise((r) => setTimeout(r, 150));
    const warmMs = Math.round(performance.now() - t1) - 150;
    const warmSql = currentReqSql;
    const warmApi = await ev(`performance.getEntriesByType('resource').filter(r => r.name.includes('/api/v1/')).map(r => ({ url: r.name.split('/api/v1/')[1].split('?')[0], ms: Math.round(r.duration) }))`);

    const slowestFirst = firstApi.sort((a, b) => b.ms - a.ms)[0] || { url: '-', ms: 0 };
    const slowestWarm = warmApi.sort((a, b) => b.ms - a.ms)[0] || { url: '-', ms: 0 };
    report.push({
      page: name,
      route,
      firstMs,
      warmMs,
      apiCount: warmApi.length,
      firstSql,
      warmSql,
      slowestFirst: `${slowestFirst.url} (${slowestFirst.ms}ms)`,
      slowestWarm: `${slowestWarm.url} (${slowestWarm.ms}ms)`,
    });
  }

  console.log(JSON.stringify(report, null, 2));
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await vite.close();
  await app.close();
  await rm(tmpDir, { recursive: true, force: true });
}
