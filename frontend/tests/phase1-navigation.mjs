import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
// Use a dedicated temporary Chrome profile. Every page request is fulfilled here,
// including API errors, and the harness never forwards requests to an API server.
const port = Number(process.argv[2]);
assert.ok(
  Number.isInteger(port) && port > 0 && port < 65536,
  'Supply the Chrome debugging port',
);
const chrome = 'http://127.0.0.1:' + port;
const dist = process.argv[3] || 'frontend/dist';
const baseline = process.argv.includes('--baseline');
const quick = process.argv.includes('--quick');
const orgs = ['Alpha', 'Beta'].map((name) => ({
  name,
  id: name.toLowerCase(),
  type: 'BUSINESS',
  status: 'ACTIVE',
  slug: name.toLowerCase(),
}));
async function run(platform) {
  const tab = await (
    await fetch(chrome + '/json/new?about:blank', { method: 'PUT' })
  ).json();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (socket.onopen = r));
  let expired = false;
  let seq = 0,
    deny = false,
    transient = false;
  const replies = new Map(),
    calls = [],
    js = [],
    errors = [];
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      replies.set(id, (res) =>
        res.error ? reject(Error(res.error.message)) : resolve(res.result),
      );
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  socket.onmessage = async (e) => {
    const { id, method, params, ...r } = JSON.parse(e.data);
    if (id) {
      replies.get(id)?.(r);
      replies.delete(id);
      return;
    }
    if (method === 'Runtime.exceptionThrown')
      errors.push(params.exceptionDetails.exception?.description);
    if (method !== 'Fetch.requestPaused') return;
    const { requestId, request, resourceType } = params;
    const u = new URL(request.url),
      path = u.pathname;
    let body = '',
      code = 200,
      type = 'application/json';
    if (path.includes('/api/v1/')) {
      if (request.method !== 'OPTIONS') {
        calls.push(request.method + ' ' + path + u.search);
        let data = [];
        const renewal = path.endsWith('/auth/refresh') && expired;
        if (request.method !== 'GET' && !renewal)
          errors.push('Unexpected ' + request.method + ' request to ' + path);
        if (renewal)
          data = {
            tokens: { accessToken: 'renewed', refreshToken: 'renewed-refresh' },
          };
        else if (
          expired &&
          /google\/(accounts|locations|sync-jobs)$/.test(path) &&
          request.headers.Authorization !== 'Bearer renewed'
        )
          code = 401;
        else if (path.endsWith('/platform/me'))
          data = {
            id: 'p',
            role: 'SUPER_ADMIN',
            name: 'Admin',
            email: 'test@example.invalid',
          };
        else if (path.endsWith('/users/me'))
          data = { id: 't', name: 'User', email: 'test@example.invalid' };
        else if (path.endsWith('/platform/organizations')) data = orgs;
        else if (path.endsWith('/platform/locations') && !quick && !baseline) {
          const organizationId = u.searchParams.get('organizationId');
          data = [
            { id: organizationId + '-site', name: 'Test site', organizationId },
          ];
        } else if (path.endsWith('/organizations'))
          data = orgs.map((organization) => ({
            organization,
            membership: {
              id: organization.id,
              role: 'MANAGER',
              status: 'ACTIVE',
              effectivePermissions: [
                'dashboard.view',
                'locations.view',
                'notifications.view_own',
              ],
            },
          }));
        else if (path.endsWith('/notifications'))
          data = { items: [], unreadCount: 0 };
        else if (path.endsWith('/usage')) data = { metrics: [] };
        else if (
          path.endsWith('/google/status') ||
          path.endsWith('/google/dashboard')
        )
          data = { issues: [] };
        else if (path.endsWith('/controls'))
          data = {
            emergencyStop: { active: true, verified: true },
            gates: { reviewReplies: { effectiveEnabled: false } },
          };
        else if (path.endsWith('/permissions'))
          data = ['posts.view', 'media.view'];
        else if (
          path.endsWith('/publishing/status') ||
          path.endsWith('/publishing/live-status')
        )
          data = { effectiveEnabled: false, emergencyStopActive: true };
        else if (path.endsWith('/assets/list'))
          data = { assets: [], synced: [] };
        else if (path.includes('/media-studio/'))
          data = { items: [], categories: [], stats: {} };
        else if (
          path.endsWith('/approval-queue') ||
          path.endsWith('/publishing/history')
        )
          data = { items: [], pagination: { total: 0, totalPages: 1 } };
        else if (path.endsWith('/summary'))
          data = {
            pendingApproval: 0,
            escalated: 0,
            approved: 0,
            rejected: 0,
            failed: 0,
            aiProcessing: 0,
            autoPilotEligible: 0,
          };
        else if (path.endsWith('/automation/timeline')) data = { items: [] };
        else if (path.endsWith('/automation/overview'))
          data = {
            metrics: {
              responseRate: 0,
              totalReviews: 2,
              aiResponsesGenerated: null,
            },
            monitoring: [],
            analytics: {
              averageRating: 4,
              ratingDistribution: [],
              sentimentBreakdown: {},
              dailyTrends: [
                {
                  date: '2026-12-12',
                  reviews: 2,
                  published: 0,
                  publishFailures: 0,
                },
              ],
            },
            systemHealth: {
              googleOAuth: { status: 'NOT_CONNECTED' },
              gbpSync: { state: 'NO_REVIEWS' },
              queues: { reviewProcessing: {}, replyPublishing: {} },
              gemini: { configured: false },
              emergencyStop: { active: true },
              livePublishing: { effectiveEnabled: false },
            },
          };
        else if (path.match(/organizations\/(alpha|beta)\/locations/)) {
          data = [
            {
              id: 'l',
              name: path.includes('alpha') ? 'First Branch' : 'Second Branch',
              _count: { reviews: 0 },
              averageRating: null,
              isActive: true,
            },
          ];
          if (deny) code = 403;
          else if (transient) code = 503;
        }
        body = JSON.stringify({ success: code === 200, data });
        // One expired read finishes after the other two have renewed the token.
        await delay(code === 401 && path.endsWith('/sync-jobs') ? 460 : 180);
      }
    } else if (
      u.origin === 'http://localhost:7456' &&
      (resourceType === 'Document' || path.startsWith('/assets/')) &&
      !path.includes('..')
    ) {
      const file = resourceType === 'Document' ? '/index.html' : path;
      body = await fs.readFile(dist + file);
      type = file.endsWith('js')
        ? 'text/javascript'
        : file.endsWith('css')
          ? 'text/css'
          : 'text/html';
      if (type === 'text/javascript')
        js.push([file.split('/').at(-1), body.length]);
      await delay(30);
    } else code = 204;
    try {
      await send('Fetch.fulfillRequest', {
        requestId,
        responseCode: code,
        body: Buffer.from(body).toString('base64'),
        responseHeaders: Object.entries({
          'Content-Type': type,
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers':
            'authorization,content-type,x-organization-id',
          'Access-Control-Allow-Private-Network': 'true',
        }).map(([name, value]) => ({ name, value })),
      });
    } catch {}
  };
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails)
      throw Error(r.exceptionDetails.exception.description);
    return r.result.value;
  };
  const wait = async (expr) => {
    for (let i = 0; i < 140; i++) {
      if (await ev(expr)) return;
      await delay(20);
    }
    throw Error(
      expr +
        ' failed. ' +
        (await ev('document.body.innerText.slice(0,500)')) +
        ' ' +
        errors +
        ' ' +
        calls,
    );
  };
  const click = async (sel) =>
    ev("document.querySelector('" + sel + "').click()");
  const seen = (s) =>
    'document.querySelector("main")?.innerText.includes(' +
    JSON.stringify(s) +
    ')';
  const result = { platform };
  try {
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (location.origin === 'http://localhost:7456') {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('meridian_')) localStorage.removeItem(key);
        }
        localStorage.setItem('meridian_${platform ? 'platform' : 'tenant'}_access_token','test');
        localStorage.setItem('meridian_platform_active_business_id','alpha');
      }`,
    });
    await send('Page.navigate', {
      url: 'http://localhost:7456' + (platform ? '/locations' : '/dashboard'),
    });
    await wait(seen(platform ? 'First Branch' : 'Review Rating Distribution'));
    await delay(100);
    result.initialJS = js.reduce((s, j) => s + j[1], 0);
    result.charts = js.filter((j) => j[0].includes('BarChart'));
    await ev('window.originalShell=document.querySelector("header");true');
    const target = platform ? '/reviews' : '/locations';
    const link = 'a[href="' + target + '"]';
    let start = calls.length;
    await ev(
      `document.querySelector('${link}').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))`,
    );
    await delay(180);
    result.intentCalls = calls.length - start;
    result.intentChunk = js.some((j) =>
      j[0].startsWith(platform ? 'PlatformBusinessTabPage' : 'LocationsPage'),
    );
    let t = Date.now();
    await click(link);
    await wait(
      seen(platform ? 'No stored reviews' : 'Google Accounts & Locations'),
    );
    result.firstMs = Date.now() - t;
    result.firstRequests = calls.slice(start);
    await delay(50);
    if (platform)
      await ev(
        "Array.from(document.querySelectorAll('nav button')).find(e=>e.textContent==='Locations').click()",
      );
    else await click('a[href="/dashboard"]');
    await wait(seen(platform ? 'First Branch' : 'Review Rating Distribution'));
    await delay(100);
    start = calls.length;
    t = Date.now();
    await click(link);
    await wait(
      seen(platform ? 'No stored reviews' : 'Google Accounts & Locations'),
    );
    result.returnMs = Date.now() - t;
    await delay(280);
    result.returnRequests = calls.slice(start);
    result.sameShell = await ev(
      'window.originalShell===document.querySelector("header")',
    );
    if (platform) {
      await wait(seen('Global Emergency Stop'));
      await click('a[href="/locations"]');
      await wait(seen('First Branch'));
      await delay(80);
      await click('button[aria-label="Business and Location Switcher"]');
      await ev(
        "Array.from(document.querySelectorAll('header button')).find(e=>e.innerText.includes('Beta')).click()",
      );
      await delay(55);
      result.oldBranchVisible = await ev(seen('First Branch'));
      await wait(seen('Second Branch'));
      if (!baseline && !quick) {
        for (const [path, label] of [
          ['/posts', 'Google Posts'],
          ['/media', 'Your visual library'],
          ['/approval-queue', 'No matching queue reviews'],
          ['/publishing-history', 'No publishing attempts yet'],
          ['/automation-overview', 'Location Automation Monitoring'],
        ]) {
          start = calls.length;
          await click('a[href="' + path + '"]');
          await wait(seen(label));
          await delay(550);
          assert.ok(
            !calls.slice(start).some((url) => url.endsWith('/beta/locations')),
            'duplicate location fetch on ' + path,
          );
          if (path === '/media') {
            assert.equal(
              calls.slice(start).filter((url) => url.endsWith('/permissions'))
                .length,
              1,
            );
            start = calls.length;
            await ev(`const mediaSearch = document.querySelector('[placeholder="Search media"]');
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(mediaSearch,'cover');
              mediaSearch.dispatchEvent(new Event('input',{bubbles:true}));`);
            await delay(520);
            result.mediaFilterRequests = calls.slice(start);
            assert.equal(result.mediaFilterRequests.length, 1);
            assert.ok(result.mediaFilterRequests[0].includes('search=cover'));
          }
          if (path === '/automation-overview')
            await wait("!!document.querySelector('.recharts-wrapper')");
        }
        result.studioAndAutomation = true;
        await click('a[href="/locations"]');
        await wait(seen('Second Branch'));
        await ev(`const site = document.querySelector('[aria-label="Scope business workspace by location"]');
          site.value='beta-site';site.dispatchEvent(new Event('change',{bubbles:true}));`);
        await wait(
          "localStorage.getItem('meridian_platform_active_location_id')==='beta-site'",
        );
        start = calls.length;
        await ev(
          "history.pushState({},'', '/businesses/alpha?tab=reviews');window.dispatchEvent(new PopStateEvent('popstate'))",
        );
        await wait(seen('No stored reviews'));
        await delay(250);
        assert.ok(!calls.slice(start).some((url) => url.includes('beta-site')));
        await ev(
          "history.pushState({},'', '/businesses/beta?tab=locations');window.dispatchEvent(new PopStateEvent('popstate'))",
        );
        await wait(seen('Second Branch'));
        await delay(250);
        result.deepLinkIsolated = true;
        await ev(
          "const clock=Date.now; Date.now=()=>clock()+25000;document.dispatchEvent(new Event('visibilitychange'))",
        );
        await delay(70);
        assert.ok(await ev(seen('Second Branch')));
        await delay(250);
        assert.ok(
          calls.at(-1).includes('locations') ||
            calls.at(-2).includes('locations'),
        );
        transient = true;
        await ev(
          "Array.from(document.querySelectorAll('main button')).find(e=>e.textContent.trim()==='Refresh').click()",
        );
        await delay(350);
        assert.ok(await ev(seen('Second Branch')));
        result.retainedOn503 = true;
        transient = false;
        deny = true;
        await ev(
          "Array.from(document.querySelectorAll('main button')).find(e=>e.textContent.trim()==='Refresh').click()",
        );
        await delay(60);
        assert.ok(await ev(seen('Second Branch')));
        await wait(seen('Access could not be verified'));
        assert.ok(!(await ev(seen('Second Branch'))));
        result.denial = true;
      }
    } else {
      await send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await delay(100);
      result.overflow = await ev(
        'document.documentElement.scrollWidth>innerWidth',
      );
      if (!baseline && !quick) {
        expired = true;
        start = calls.length;
        await ev(`localStorage.setItem('meridian_tenant_refresh_token','fixture');
          const refresh = Array.from(document.querySelectorAll('main button')).find(e=>e.textContent.trim()==='Refresh');
          refresh.click();refresh.click();`);
        await wait(
          "localStorage.getItem('meridian_tenant_access_token')==='renewed'",
        );
        await delay(450);
        const retryCalls = calls.slice(start);
        assert.equal(
          retryCalls.filter((c) => c.endsWith('/auth/refresh')).length,
          1,
        );
        assert.equal(
          retryCalls.filter((c) => c.endsWith('google/accounts')).length,
          2,
        );
        assert.equal(
          retryCalls.filter((c) => c.endsWith('google/status')).length,
          1,
        );
        assert.equal(
          retryCalls.filter((c) => c.endsWith('google/sync-jobs')).length,
          2,
        );
        assert.ok(await ev(seen('Google Accounts & Locations')));
        result.singleRefresh = true;
        expired = false;
        start = calls.length;
        await ev(
          `const input=document.querySelector('[aria-label="Search locations"]'); for (const text of ['n','no','nor','north']){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,text);input.dispatchEvent(new Event('input',{bubbles:true}));}`,
        );
        await delay(530);
        result.searchRequests = calls.slice(start);
        assert.equal(result.searchRequests.length, 1);
        assert.ok(result.searchRequests[0].endsWith('search=north'));
        await ev(
          "history.pushState({},'', '/users');window.dispatchEvent(new PopStateEvent('popstate'))",
        );
        await wait(seen('Platform Administrator Access Required'));
        assert.ok(!calls.some((call) => call.includes('/platform/')));
        result.tenantDenied = true;
      }
    }
    assert.equal(errors.length, 0, errors.join('\n'));
    assert.ok(result.sameShell);
    assert.equal(result.intentCalls, 0);
    if (!baseline) {
      assert.ok(result.intentChunk);
      assert.equal(result.charts.length, 0);
      if (platform) {
        assert.equal(result.oldBranchVisible, false);
        assert.deepEqual(result.returnRequests, [
          'GET /api/v1/platform/publishing/controls',
        ]);
      } else {
        assert.equal(result.overflow, false);
        assert.equal(result.returnRequests.length, 0);
      }
    }
    result.errors = errors;
    result.totalRequests = calls.length;
    assert.ok(
      calls.every(
        (c) => c.startsWith('GET ') || c === 'POST /api/v1/auth/refresh',
      ),
    );
    console.log(JSON.stringify(result));
  } finally {
    socket.close();
    await fetch(chrome + '/json/close/' + tab.id);
  }
}
for (let i = 0; i < (quick ? 3 : 1); i++) {
  await run(false);
  await run(true);
}
