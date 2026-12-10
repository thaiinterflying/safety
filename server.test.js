'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vercelHandler = require('./server');
const { createReportServer, loadConfig } = vercelHandler;

const env = {
  M365_TENANT_ID: '00000000-0000-4000-8000-000000000001',
  M365_CLIENT_ID: '00000000-0000-4000-8000-000000000002',
  M365_CLIENT_SECRET: 'fake-secret-for-tests-only',
};
const sample = {
  ref: 'INC-20261202-1425', datetime: '2026-12-02T14:25', location: 'VTPP Apron',
  reporter: 'TEST Reporter', position: 'TEST instructor', contact: 'TEST contact',
  details: '<img src=x onerror="alert(1)">&\nTEST detail line 2', initial_action: 'TEST initial action',
  signature: 'TEST signature', signature_date: '2026-12-02',
};
const token = 'fake-token-for-tests-only';
const tokenOk = () => Response.json({ access_token: token, expires_in: 3600 });
const accepted = () => new Response(null, { status: 202 });

async function start(t, options = {}) {
  const calls = [], logs = [];
  const graph = async (url, init) => {
    const service = new URL(url);
    assert.ok(['login.microsoftonline.com', 'graph.microsoft.com'].includes(service.hostname));
    const action = service.hostname === 'login.microsoftonline.com' ? 'token' : 'send';
    calls.push({ action, url, init });
    return options.graph ? options.graph(action) : action === 'token' ? tokenOk() : accepted();
  };
  const config = loadConfig(options.env ?? env);
  const server = createReportServer({ config, fetchImpl: graph, dbPath: options.dbPath ?? ':memory:',
    now: options.now ?? (() => Date.parse('2026-12-02T19:25:00Z')),
    logger: { warn: message => logs.push(message) } });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  t.after(stop);
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (body = sample, key = randomUUID(), headers = {}) => fetch(`${url}/api/reports`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { url, calls, logs, post, stop };
}

async function expectError(response, status, code) {
  assert.equal(response.status, status);
  const body = await response.json();
  assert.equal(body.code, code);
  assert.ok(body.message);
  assert.doesNotMatch(JSON.stringify(body), /fake-secret|fake-token|sensitive-provider-detail/);
}

function assertNoSensitiveLogs(logs) {
  assert.doesNotMatch(logs.join('\n'), /fake-secret|fake-token|sensitive-provider-detail|TEST Reporter|VTPP Apron/);
}

test('valid report uses client credentials and sends sanitized HTML to the two configured recipients', async t => {
  const app = await start(t);
  const result = await app.post();
  assert.equal(result.status, 202);
  assert.deepEqual(await result.json(), { status: 'accepted', ref: sample.ref });
  const [auth, send] = app.calls;
  assert.deepEqual(app.calls.map(call => call.action), ['token', 'send']);
  assert.equal(auth.url, `https://login.microsoftonline.com/${env.M365_TENANT_ID}/oauth2/v2.0/token`);
  assert.equal(auth.init.method, 'POST');
  assert.deepEqual(Object.fromEntries(auth.init.body), {
    client_id: env.M365_CLIENT_ID, client_secret: env.M365_CLIENT_SECRET,
    scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
  });
  assert.equal(send.url, 'https://graph.microsoft.com/v1.0/users/safety.report%40tif.ac.th/sendMail');
  assert.equal(send.init.method, 'POST');
  assert.equal(send.init.headers.Authorization, `Bearer ${token}`);
  const { message, saveToSentItems } = JSON.parse(send.init.body);
  assert.equal(saveToSentItems, true);
  assert.deepEqual(message.toRecipients, [
    { emailAddress: { address: 'aaksarapak.han@tif.ac.th' } },
    { emailAddress: { address: 'suvicha.boo@tif.ac.th' } },
  ]);
  assert.equal(message.subject, `[TIF SAFETY REPORTING] ${sample.ref}`);
  for (const key of ['from', 'sender', 'ccRecipients', 'bccRecipients']) assert.ok(!Object.hasOwn(message, key));
  assert.equal(message.body.contentType, 'HTML');
  for (const key of ['ref', 'location', 'reporter', 'position', 'contact', 'initial_action', 'signature', 'signature_date']) {
    assert.ok(message.body.content.includes(sample[key]), key);
  }
  assert.match(message.body.content, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;&amp;<br>TEST detail line 2/);
  assert.doesNotMatch(message.body.content, /<img/);
  assert.match(message.body.content, /2026-12-02 14:25 \(Asia\/Bangkok\)/);
  assert.match(message.body.content, /3 Dec 2026, 02:25:00 \(Asia\/Bangkok\)/);
  assertNoSensitiveLogs(app.logs);
});

test('rejects missing, malformed, oversized, and routing override fields before contacting Graph', async t => {
  const app = await start(t);
  for (const report of [{ ...sample, reporter: '   ' }, { ...sample, datetime: '2026-02-30T14:25' },
    { ...sample, ref: 'INC-20261202-1425\r\nBcc: attacker@example.net' },
    { ...sample, recipient: 'someone@example.net' }, { ...sample, details: 'x'.repeat(10001) }]) {
    await expectError(await app.post(report), 400, 'INVALID_REPORT');
  }
  await expectError(await app.post('{'), 400, 'INVALID_JSON');
  await expectError(await app.post('x'.repeat(128 * 1024 + 1)), 413, 'BODY_TOO_LARGE');
  await expectError(await app.post(sample, 'invalid'), 400, 'INVALID_SUBMISSION_KEY');
  await expectError(await app.post('text', undefined, { 'Content-Type': 'text/plain' }), 415, 'UNSUPPORTED_MEDIA');
  assert.equal(app.calls.length, 0);
});

test('auth failure and expired secret are distinct and no mail is sent', async t => {
  for (const [errorCodes, code] of [[[7000215], 'M365_AUTH_FAILED'], [[7000222], 'M365_SECRET_EXPIRED']]) {
    const app = await start(t, { graph: () => Response.json({ error: 'invalid_client', error_codes: errorCodes,
      error_description: 'sensitive-provider-detail' }, { status: 401 }) });
    await expectError(await app.post(), 503, code);
    assert.deepEqual(app.calls.map(call => call.action), ['token']);
    assertNoSensitiveLogs(app.logs);
  }
});

test('Graph permission denial does not return success and a known rejection permits a retry', async t => {
  let denied = true;
  const app = await start(t, { graph: action => action === 'token' ? tokenOk() : denied ? new Response(null, { status: 403 }) : accepted() });
  const key = randomUUID();
  await expectError(await app.post(sample, key), 502, 'M365_PERMISSION_DENIED');
  denied = false;
  assert.equal((await app.post(sample, key)).status, 202);
  assert.deepEqual(app.calls.map(call => call.action), ['token', 'send', 'send']);
});

test('token network error can be retried without risking an earlier send', async t => {
  let offline = true;
  const app = await start(t, { graph: action => {
    if (offline) throw new TypeError('sensitive-provider-detail');
    return action === 'token' ? tokenOk() : accepted();
  } });
  const key = randomUUID();
  await expectError(await app.post(sample, key), 503, 'M365_AUTH_UNAVAILABLE');
  offline = false;
  assert.equal((await app.post(sample, key)).status, 202);
  assert.deepEqual(app.calls.map(call => call.action), ['token', 'token', 'send']);
  assertNoSensitiveLogs(app.logs);
});

test('ambiguous send network error is not reported as success or sent again', async t => {
  const app = await start(t, { graph: action => {
    if (action === 'token') return tokenOk();
    throw new TypeError('sensitive-provider-detail');
  } });
  const key = randomUUID();
  await expectError(await app.post(sample, key), 409, 'SUBMISSION_UNCERTAIN');
  await expectError(await app.post(sample, key), 409, 'SUBMISSION_UNCERTAIN');
  await expectError(await app.post(sample, randomUUID()), 409, 'SUBMISSION_UNCERTAIN');
  assert.deepEqual(app.calls.map(call => call.action), ['token', 'send']);
  assertNoSensitiveLogs(app.logs);
});

test('only Graph 202 is accepted; provider 429 includes retry hint', async t => {
  let status = 429;
  const app = await start(t, { graph: action => action === 'token' ? tokenOk() : new Response(null, { status, headers: { 'Retry-After': '20' } }) });
  const key = randomUUID();
  const limited = await app.post(sample, key);
  assert.equal(limited.headers.get('Retry-After'), '20');
  await expectError(limited, 503, 'M365_THROTTLED');
  status = 200;
  await expectError(await app.post(sample, key), 409, 'SUBMISSION_UNCERTAIN');
});

test('simultaneous submissions and later duplicate replays do not produce additional emails', async t => {
  let unblock, started;
  const gate = new Promise(resolve => { unblock = resolve; });
  const sending = new Promise(resolve => { started = resolve; });
  const app = await start(t, { graph: async action => {
    if (action === 'token') return tokenOk();
    started();
    await gate;
    return accepted();
  } });
  const key = randomUUID();
  const first = app.post(sample, key);
  await sending;
  try { await expectError(await app.post(sample, key), 409, 'SUBMISSION_PENDING'); }
  finally { unblock(); }
  assert.equal((await first).status, 202);
  const replay = await app.post(sample, key);
  assert.equal(replay.status, 202);
  assert.equal((await replay.json()).duplicate, true);
  const secondKey = await app.post(sample, randomUUID());
  assert.equal(secondKey.status, 202);
  assert.equal((await secondKey.json()).duplicate, true);
  await expectError(await app.post({ ...sample, details: 'changed' }, key), 409, 'SUBMISSION_CONFLICT');
  assert.deepEqual(app.calls.map(call => call.action), ['token', 'send']);
});

test('deduplication survives a server restart without storing the report body', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tif-report-test-'));
  const dbPath = path.join(dir, 'submissions.sqlite');
  const key = randomUUID();
  try {
    const first = await start(t, { dbPath });
    assert.equal((await first.post(sample, key)).status, 202);
    await first.stop();
    const next = await start(t, { dbPath });
    const duplicate = await next.post(sample, key);
    assert.equal(duplicate.status, 202);
    assert.equal((await duplicate.json()).duplicate, true);
    assert.equal(next.calls.length, 0);
    await next.stop();
    assert.doesNotMatch((await fs.readFile(dbPath)).toString(), /VTPP Apron|TEST Reporter|fake-secret|fake-token/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('rate limit blocks repeated requests and provides Retry-After', async t => {
  const app = await start(t);
  for (let index = 0; index < 10; index++) await expectError(await app.post({}), 400, 'INVALID_REPORT');
  const blocked = await app.post();
  assert.equal(blocked.headers.get('Retry-After'), '900');
  await expectError(blocked, 429, 'RATE_LIMIT');
  assert.equal(app.calls.length, 0);
});

test('only explicit public assets are served and frontend has no credential or legacy sending code', async t => {
  const app = await start(t);
  for (const file of ['.env', '.env.example', 'server.js', 'reports.js', 'server.test.js', 'package.json', '.git/HEAD',
    'Google_Apps_Script_Code.js', 'formsubmit.js', 'pages/formsubmit.js', '.data/submissions.sqlite', '%2eenv', 'img%2f..%2fserver.js']) {
    assert.equal((await fetch(`${app.url}/${file}`)).status, 404, file);
  }
  const page = await fetch(app.url);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  const html = await page.text();
  assert.match(html, /aaksarapak\.han@tif\.ac\.th, suvicha\.boo@tif\.ac\.th/);
  assert.match(html, /src="report-form\.js"/);
  assert.doesNotMatch(html, /id="btnSubmit" disabled/);
  const script = await (await fetch(`${app.url}/report-form.js`)).text();
  assert.doesNotMatch(html + script, /fake-secret|fake-token|M365_CLIENT_SECRET|safety\.report@tif\.ac\.th|formsubmit\.co|src="formsubmit\.js"|mailto:|GOOGLE_SCRIPT_URL|onclick=/i);
  assert.match(script, /fetch\('\/api\/reports'/);
  for (const asset of ['styles.css', 'img/LOGO_TIF.png']) assert.equal((await fetch(`${app.url}/${asset}`)).status, 200);
});

test('importing the request handler serves a preview without enabling email', async t => {
  assert.equal(typeof vercelHandler, 'function');
  const server = http.createServer(vercelHandler);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.doesNotMatch(html, /หน้านี้ใช้ดูตัวอย่างแบบฟอร์มเท่านั้น/);
  assert.match(html, /id="btnSubmit" disabled/);
  for (const asset of ['index.html', 'styles.css', 'report-form.js', 'img/LOGO_TIF.png']) {
    const response = await fetch(`${url}/${asset}`);
    assert.equal(response.status, 200, asset);
    await response.arrayBuffer();
  }
  for (const route of ['.env', 'server.js', 'favicon.ico']) {
    const response = await fetch(`${url}/${route}`);
    assert.equal(response.status, 404, route);
    await response.text();
  }
  await expectError(await fetch(`${url}/api/reports`, { method: 'POST' }), 503, 'PREVIEW_ONLY');
});

test('missing config, untrusted origins, and unauthorized production requests fail closed', async t => {
  const local = await start(t, { env: {} });
  await expectError(await local.post(), 503, 'M365_NOT_CONFIGURED');
  await expectError(await local.post(sample, randomUUID(), { Origin: 'https://untrusted.example' }), 403, 'ORIGIN_DENIED');
  assert.equal(local.calls.length, 0);
  assert.throws(() => loadConfig({ ...env, NODE_ENV: 'production' }), /REPORTS_ORIGIN/);
  const production = { ...env, NODE_ENV: 'production', REPORTS_ORIGIN: 'https://safety.example',
    REPORTS_PROXY_SECRET: 'fake-proxy-secret-with-more-than-32-characters', REPORTS_DATA_DIR: os.tmpdir() };
  const secured = await start(t, { env: production });
  await expectError(await secured.post(), 401, 'AUTH_REQUIRED');
  const proof = { 'X-TIF-Proxy-Secret': production.REPORTS_PROXY_SECRET, 'X-TIF-Reporter-ID': randomUUID() };
  await expectError(await secured.post(sample, randomUUID(), { ...proof, Origin: 'https://untrusted.example' }), 403, 'ORIGIN_DENIED');
  assert.equal(secured.calls.length, 0);
  const allowed = await secured.post(sample, randomUUID(), { ...proof, Origin: production.REPORTS_ORIGIN });
  assert.equal(allowed.status, 202);
});
