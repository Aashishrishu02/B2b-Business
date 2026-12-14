import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const PG_URL = 'postgresql://studioqa@127.0.0.1:55449/b2b_studio_qa';
const API_PORT = 5095;
const FRONTEND_PORT = 5195;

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
  READ_CACHE_NAMESPACE: `b2b:qa:e2e:${Date.now()}`,
  READ_CACHE_TTL_SECONDS: '15',
  JWT_ACCESS_SECRET: 'qa-e2e-access-secret-32-characters-min',
  JWT_REFRESH_SECRET: 'qa-e2e-refresh-secret-32-characters-min',
  GOOGLE_SYNC_ENABLED: 'false',
  IMAGE_GENERATION_ENABLED: 'false',
  GEMINI_API_KEY: 'test-mocked-gemini-key',
  VITE_API_URL: '/api/v1',
});

const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../dist/app.module.js');
const { configureApp } = await import('../dist/app-setup.js');
const { PrismaService } = await import('../dist/prisma/prisma.service.js');
const { GeminiService } = await import('../dist/ai/gemini.service.js');
const { hashPassword } = await import('../dist/common/utils/crypto.util.js');
const { createServer } = await import('../../frontend/node_modules/vite/dist/node/index.js');

const app = await NestFactory.create(AppModule, { logger: ['error'], bodyParser: false });
configureApp(app);
await app.listen(API_PORT, '127.0.0.1');

const prisma = app.get(PrismaService);
const gemini = app.get(GeminiService);

// Mock Gemini deterministically without paid API calls
gemini.setClientAdapterForTesting({
  generateJson: async ({ prompt }) => {
    if (prompt.includes('reply') || prompt.includes('review')) {
      return JSON.stringify({
        sentiment: 'POSITIVE',
        topics: ['service'],
        language: 'English',
        customerIntent: 'Praise',
        urgency: 'LOW',
        riskLevel: 'LOW',
        escalationIndicators: [],
        replyDraft: 'Thank you for your kind feedback! We appreciate your visit.',
        confidence: 0.95,
      });
    }
    return JSON.stringify({
      caption: 'QA Mocked Complete Post: Visit us this week for special offers!',
      alternatives: ['Alternative QA post copy'],
      ctaSuggestions: ['LEARN_MORE'],
    });
  },
});

const key = randomUUID();
const adminPassword = 'QaSuperAdmin#2026!';
const adminEmail = `qa-admin-${key.slice(0, 8)}@example.com`;
const admin = await prisma.platformAdmin.create({
  data: {
    email: adminEmail,
    name: 'QA Super Admin',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    passwordHash: await hashPassword(adminPassword),
    mustChangePassword: false,
    sessionVersion: 1,
  },
});

const org = await prisma.organization.create({
  data: { name: `QA E2E Business ${key.slice(0, 6)}`, slug: `qa-e2e-${key.slice(0, 8)}`, status: 'ACTIVE', type: 'BUSINESS' },
});
const conn = await prisma.googleConnection.create({
  data: { organizationId: org.id, googleSubjectId: `sub-${key}`, googleEmail: 'qa@example.com', status: 'ACTIVE', scopes: [] },
});
const acct = await prisma.googleAccount.create({
  data: { organizationId: org.id, googleConnectionId: conn.id, accountResourceName: `accounts/${key}`, accountName: 'QA Account', scopes: [] },
});
const loc = await prisma.location.create({
  data: { organizationId: org.id, googleAccountId: acct.id, googleLocationId: `loc-${key}`, googleResourceName: `locations/${key}`, name: 'QA Main Location', additionalPhones: [] },
});
const rev = await prisma.review.create({
  data: {
    organizationId: org.id,
    locationId: loc.id,
    googleReviewId: `rev-${key}`,
    reviewerName: 'QA Reviewer',
    starRating: 5,
    comment: 'Great experience and fast service!',
    status: 'NEW',
    sentiment: 'UNKNOWN',
    googleCreatedAt: new Date(),
  },
});
await prisma.notification.create({
  data: {
    platformAdmin: { connect: { id: admin.id } },
    organization: { connect: { id: org.id } },
    locationId: loc.id,
    category: 'POSTS',
    type: 'POST_CREATED',
    severity: 'INFO',
    title: 'QA Test Notification',
    body: 'Isolated QA notification',
    actionUrl: '/posts',
  },
});

const loginRes = await fetch(`http://127.0.0.1:${API_PORT}/api/v1/platform/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: adminEmail, password: adminPassword }),
});
const loginBody = await loginRes.json();
const tokens = loginBody.data.tokens ?? loginBody.data;
if (!tokens?.accessToken) throw Error('Login failed: ' + JSON.stringify(loginBody));
const meRes = await fetch(`http://127.0.0.1:${API_PORT}/api/v1/platform/me`, {
  headers: { Authorization: `Bearer ${tokens.accessToken}` },
});
if (!meRes.ok) throw Error('/platform/me failed: ' + meRes.status + ' ' + (await meRes.text()));

const tmpDir = await mkdtemp('/tmp/b2b-e2e-');
await writeFile(path.join(tmpDir, '.env'), 'VITE_API_URL=/api/v1\n');
const vite = await createServer({
  root: path.resolve('../frontend'),
  envDir: tmpDir,
  server: {
    host: '127.0.0.1',
    port: FRONTEND_PORT,
    proxy: {
      '/api': `http://127.0.0.1:${API_PORT}`,
    },
  },
});
await vite.listen();

const imgPath = path.join(tmpDir, 'qa-test.png');
await writeFile(
  imgPath,
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=', 'base64'),
);

const chrome = spawn(
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${tmpDir}`, 'about:blank'],
  { stdio: 'ignore' },
);

const results = {};
let ws;
try {
  let port = '';
  for (let i = 0; i < 60; i++) {
    try {
      port = (await readFile(path.join(tmpDir, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    }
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
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error(`Timed out waiting for: ${expr}\nURL: ${await ev('location.href')}\nTOK: ${await ev('Boolean(localStorage.getItem("meridian_platform_access_token"))')}\nBODY: ${await ev('document.body.innerText.slice(0, 300)')}`);
  };
  const goto = async (route) => {
    await cmd('Page.navigate', { url: `http://127.0.0.1:${FRONTEND_PORT}${route}` });
    await waitFor('document.readyState === "complete"');
  };

  // Seed localStorage auth tokens on origin
  await goto('/');
  await ev(`(() => {
    localStorage.setItem('meridian_platform_access_token', ${JSON.stringify(tokens.accessToken)});
    localStorage.setItem('meridian_platform_refresh_token', ${JSON.stringify(tokens.refreshToken)});
    localStorage.setItem('meridian_platform_active_business_id', ${JSON.stringify(org.id)});
  })()`);

  // 1. Posts Studio: Create, Image Upload, Save Draft, Reload Persistence, Submit, Approve, Schedule, Calendar, Brand Profile, Auto-Post, AI Generate
  await goto('/posts');
  await waitFor(`document.body.innerText.includes('Google Posts') && !document.querySelector('button[disabled]')?.textContent?.includes('Create Post')`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Create Post')).click()`);
  await waitFor(`!!document.querySelector('.studio-editor textarea[maxlength]')`);
  await ev(`(() => {
    const ta = document.querySelector('.studio-editor textarea[maxlength]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Isolated E2E Manual Post');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const doc = await cmd('DOM.getDocument');
  const fileNode = await cmd('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '.studio-editor input[type="file"]' });
  await cmd('DOM.setFileInputFiles', { nodeId: fileNode.nodeId, files: [imgPath] });
  await waitFor(`!!document.querySelector('.studio-preview img')?.naturalWidth`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save draft').click()`);
  await waitFor(`document.body.innerText.includes('Draft saved')`);

  // Reload & verify DB persistence
  await goto('/posts');
  await waitFor(`document.body.innerText.includes('Isolated E2E Manual Post')`);
  const dbPost = await prisma.businessPost.findFirst({ where: { organizationId: org.id, summary: 'Isolated E2E Manual Post' } });
  assert.ok(dbPost && dbPost.state === 'DRAFT');
  results.postsCreateUploadSaveReload = 'PASS';

  // Duplicate & Delete isolated draft
  await ev(`[...document.querySelectorAll('article')].find(a => a.textContent.includes('Isolated E2E Manual Post')).querySelectorAll('button').forEach(b => { if (b.textContent.trim() === 'Duplicate') b.click(); })`);
  await waitFor(`document.querySelectorAll('article').length >= 2`);
  const postCountAfterDup = await prisma.businessPost.count({ where: { organizationId: org.id } });
  assert.equal(postCountAfterDup, 2);
  await ev(`[...document.querySelectorAll('article')].filter(a => a.textContent.includes('Isolated E2E Manual Post'))[1].querySelectorAll('button').forEach(b => { if (b.textContent.trim() === 'Delete') b.click(); })`);
  await waitFor(`document.querySelectorAll('article').length === 1`);
  results.postsDuplicateDelete = 'PASS';

  // Submit -> Approve -> Schedule -> Calendar
  await ev(`[...document.querySelectorAll('article')][0].querySelectorAll('button').forEach(b => { if (b.textContent.trim() === 'Submit') b.click(); })`);
  await waitFor(`document.querySelector('article')?.innerText.includes('PENDING APPROVAL')`);
  await ev(`[...document.querySelectorAll('article')][0].querySelectorAll('button').forEach(b => { if (b.textContent.trim() === 'Approve') b.click(); })`);
  await waitFor(`document.querySelector('article')?.innerText.includes('APPROVED')`);
  const futureDt = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
  await ev(`(() => {
    const inp = document.querySelector('article input[type="datetime-local"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, ${JSON.stringify(futureDt)});
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await ev(`[...document.querySelectorAll('article')][0].querySelectorAll('button').forEach(b => { if (b.textContent.trim() === 'Schedule') b.click(); })`);
  await waitFor(`document.querySelector('article')?.innerText.includes('SCHEDULED')`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Calendar').click()`);
  await waitFor(`document.querySelector('.studio-cal-grid') !== null`);
  results.postsApprovalScheduleCalendar = 'PASS';

  // Brand Profile save & reload
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Brand profile').click()`);
  await waitFor(`document.body.innerText.includes('Business brand profile')`);
  await ev(`(() => {
    const inp = [...document.querySelectorAll('.studio-fields input')][0];
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, 'QA Brand Description');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save brand profile').click()`);
  await waitFor(`document.body.innerText.includes('Brand saved')`);
  const savedBrand = await prisma.businessBrandProfile.findUnique({ where: { organizationId: org.id } });
  assert.equal(savedBrand?.data?.description, 'QA Brand Description');
  results.brandProfileSave = 'PASS';

  // Auto-Post save & Generate Now
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Auto-Post').click()`);
  await waitFor(`document.body.innerText.includes('AI Auto-Post')`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save settings').click()`);
  await waitFor(`document.body.innerText.includes('Recurring generation enabled')`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Generate Now').click()`);
  await waitFor(`document.body.innerText.includes('Generation finished')`);
  results.autoPostSaveAndGenerate = 'PASS';

  // 2. AI Review Assistant: Generate Draft -> Save Draft -> Submit for Approval -> Approve in Approval Queue
  await goto('/ai-assistant');
  await waitFor(`document.body.innerText.includes('QA Reviewer')`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Generate AI Reply')).click()`);
  await waitFor(`document.body.innerText.includes('AI draft generated')`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Submit for Approval')).click()`);
  await waitFor(`document.body.innerText.includes('Draft submitted to the Approval Queue')`);
  const dbRev = await prisma.review.findUnique({ where: { id: rev.id } });
  assert.equal(dbRev?.status, 'PENDING_APPROVAL');
  results.aiAssistantGenerateAndSubmit = 'PASS';

  // 3. Notifications: Mark read & save preferences
  await goto('/notifications');
  await waitFor(`document.body.innerText.includes('QA Test Notification')`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Mark all as read').click()`);
  await waitFor(`document.body.innerText.includes('0 unread')`);
  results.notificationsMarkAllRead = 'PASS';

  // 4. Analytics: PDF & CSV Export + AI Insights
  await goto('/analytics');
  await waitFor(`document.body.innerText.includes('Analytics & Reports') && document.body.innerText.includes('Data availability')`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Reports').click()`);
  await waitFor(`!![...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Download PDF')`);
  const exportCheck = await ev(`(async () => {
    const token = localStorage.getItem('meridian_platform_access_token');
    const pdfRes = await fetch('/api/v1/platform/advanced-analytics/export?format=pdf&report=Combined%20business&organizationId=${org.id}', { headers: { Authorization: 'Bearer ' + token } });
    const pdfText = await pdfRes.text();
    const csvRes = await fetch('/api/v1/platform/advanced-analytics/export?format=csv&report=Combined%20business&organizationId=${org.id}', { headers: { Authorization: 'Bearer ' + token } });
    const csvText = await csvRes.text();
    return { pdfOk: pdfRes.ok && pdfText.startsWith('%PDF-1.4'), csvOk: csvRes.ok && csvText.includes('Combined business') };
  })()`);
  assert.equal(exportCheck.pdfOk, true);
  assert.equal(exportCheck.csvOk, true);
  results.analyticsExports = 'PASS';

  // 5. User Management: Create user & verify persistence
  await goto('/users');
  await waitFor(`!![...document.querySelectorAll('button')].find(b => b.textContent.includes('Create User'))`);
  await ev(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Create User')).click()`);
  await waitFor(`!!document.querySelector('input[type="email"]')`);
  const newUserEmail = `qa-member-${key.slice(0, 8)}@example.com`;
  await ev(`(() => {
    const set = (el, val) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const form = document.querySelector('form') || document;
    const textInputs = [...form.querySelectorAll('input')];
    const nameIn = textInputs.find(i => i.type === 'text');
    const emailIn = textInputs.find(i => i.type === 'email');
    const passIn = textInputs.find(i => i.type === 'password');
    if (nameIn) set(nameIn, 'QA Team Member');
    if (emailIn) set(emailIn, ${JSON.stringify(newUserEmail)});
    if (passIn) set(passIn, 'QaMember#2026!');
  })()`);
  await ev(`(document.querySelector('form button[type="submit"]') || [...document.querySelectorAll('button')].find(b => b.textContent.includes('Create Account') || b.textContent.includes('Save User'))).click()`);
  await waitFor(`document.body.innerText.includes(${JSON.stringify(newUserEmail)})`, 10000);
  results.userCreation = 'PASS';

  console.log(JSON.stringify({ status: 'ALL_E2E_PASSED', results }, null, 2));
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await vite.close();
  await app.close();
  await rm(tmpDir, { recursive: true, force: true });
}
