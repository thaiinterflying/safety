'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } = require('jose');
const { createReportServer, loadConfig } = require('./server');
const { buildPages } = require('./pages/build.cjs');

const tenant = '00000000-0000-4000-8000-000000000001';
const spaId = '00000000-0000-4000-8000-000000000002';
const apiId = '00000000-0000-4000-8000-000000000003';
const origin = 'https://thaiinterflying.github.io';
const env = {
  NODE_ENV: 'production', REPORTS_PAGES_ENABLED: 'true',
  REPORTS_ORIGIN: 'https://safety-api.example', REPORTS_DATA_DIR: tmpdir(),
  M365_TENANT_ID: tenant, M365_CLIENT_ID: '00000000-0000-4000-8000-000000000004',
  M365_CLIENT_SECRET: 'mock-server-secret-not-for-publication', M365_RECIPIENT: 'old-recipient@example.test',
  PAGES_AUTH_CLIENT_ID: spaId, PAGES_AUTH_API_ID: apiId,
};
const sample = { ref: 'INC-20261202-1425', datetime: '2026-12-02T14:25', location: 'TEST', reporter: 'TEST', details: 'TEST only' };
const expectedRecipients = [{ emailAddress: { address: 'aaksarapak.han@tif.ac.th' } }, { emailAddress: { address: 'suvicha.boo@tif.ac.th' } }];

async function fixture(t) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const key = { ...await exportJWK(publicKey), kid: 'test-key', alg: 'RS256' };
  const pagesKeys = createLocalJWKSet({ keys: [key] });
  const calls = [];
  const server = createReportServer({ config: loadConfig(env), pagesKeys, dbPath: ':memory:',
    async fetchImpl(url, init) {
      if (new URL(url).hostname === 'login.microsoftonline.com') {
        assert.equal(init.body.get('grant_type'), 'client_credentials');
        return Response.json({ access_token: 'fake-graph-token', expires_in: 3600 });
      }
      assert.equal(url, 'https://graph.microsoft.com/v1.0/users/safety.report%40tif.ac.th/sendMail');
      calls.push(JSON.parse(init.body));
      return new Response(null, { status: 202 });
    },
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/api/reports`;
  return {
    url, calls,
    token: (overrides = {}, signingKey = privateKey) => {
      const time = Math.trunc(Date.now() / 1000);
      return new SignJWT({ iss: `https://login.microsoftonline.com/${tenant}/v2.0`, aud: apiId, tid: tenant,
        azp: spaId, ver: '2.0', iat: time, nbf: time - 1, exp: time + 300,
        oid: '00000000-0000-4000-8000-000000000005', scp: 'Reports.Submit', roles: ['Safety.Reporter'], ...overrides })
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).sign(signingKey);
    },
    post: (token, headers = {}, key = randomUUID(), body = sample) => fetch(url, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'Idempotency-Key': key,
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(body),
    }),
  };
}

async function expectError(response, status, code) {
  assert.equal(response.status, status);
  assert.equal((await response.json()).code, code);
}

test('GitHub Pages preflight permits only the intended origin and does not require cookies', async t => {
  const app = await fixture(t);
  const preflight = source => fetch(app.url, { method: 'OPTIONS', headers: {
    Origin: source, 'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'authorization,content-type,idempotency-key',
  } });
  const allowed = await preflight(origin);
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(allowed.headers.get('Access-Control-Allow-Credentials'), null);
  assert.match(allowed.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  const rejected = await preflight('https://different.example');
  assert.equal(rejected.headers.get('Access-Control-Allow-Origin'), null);
  await expectError(rejected, 403, 'ORIGIN_DENIED');
  await expectError(await app.post(null), 401, 'AUTH_REQUIRED');
  assert.equal(app.calls.length, 0);
});

test('standalone Pages API rejects invalid signatures, expired tokens and incorrect tenant/app/scope/role', async t => {
  const app = await fixture(t);
  const { privateKey: otherKey } = await generateKeyPair('RS256');
  await expectError(await app.post(await app.token({}, otherKey)), 401, 'AUTH_REQUIRED');
  for (const claims of [{ iss: 'https://different.example' }, { tid: randomUUID() }, { aud: spaId },
    { azp: randomUUID() }, { ver: '1.0' }, { exp: 0 }]) {
    await expectError(await app.post(await app.token(claims)), 401, 'AUTH_REQUIRED');
  }
  for (const claims of [{ roles: [] }, { scp: 'User.Read' }]) {
    await expectError(await app.post(await app.token(claims)), 403, 'REPORT_ROLE_REQUIRED');
  }
  await expectError(await app.post(await app.token(), { Origin: 'https://different.example' }), 403, 'ORIGIN_DENIED');
  assert.equal(app.calls.length, 0);
});

test('an authorized Pages report goes to exactly the two To recipients and does not resend on retry', async t => {
  const app = await fixture(t);
  const token = await app.token();
  const submissionId = randomUUID();
  const accepted = await app.post(token, {}, submissionId);
  assert.equal(accepted.status, 202);
  assert.equal(accepted.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await accepted.json(), { status: 'accepted', ref: sample.ref });
  const replay = await app.post(token, {}, submissionId);
  assert.equal(replay.status, 202);
  assert.equal((await replay.json()).duplicate, true);
  await expectError(await app.post(token, {}, randomUUID(), { ...sample, to: 'unapproved@example.test' }), 400, 'INVALID_REPORT');
  assert.equal(app.calls.length, 1);
  assert.deepEqual(app.calls[0].message.toRecipients, expectedRecipients);
  assert.equal(app.calls[0].message.ccRecipients, undefined);
  assert.equal(app.calls[0].message.bccRecipients, undefined);
  assert.equal(app.calls[0].saveToSentItems, true);
});

test('Pages mode cannot be enabled without the production configuration and separate Entra apps', () => {
  assert.throws(() => loadConfig({ ...env, NODE_ENV: 'development' }), /NODE_ENV=production/);
  assert.throws(() => loadConfig({ ...env, PAGES_AUTH_CLIENT_ID: apiId }), /separate/);
  assert.throws(() => loadConfig({ ...env, PAGES_AUTH_CLIENT_ID: env.M365_CLIENT_ID }), /separate/);
  assert.throws(() => loadConfig({ ...env, REPORTS_ORIGIN: origin }), /HTTPS backend URL/);
});

test('Pages build validates an HTTPS backend and publishes only explicit static files', async t => {
  const dest = await fs.mkdtemp(join(tmpdir(), 'tif-pages-build-'));
  t.after(() => fs.rm(dest, { recursive: true, force: true }));
  await assert.rejects(buildPages({}, dest), /REPORTS_API_ORIGIN/);
  await assert.rejects(buildPages({ ...env, REPORTS_API_ORIGIN: origin }, dest), /REPORTS_API_ORIGIN/);
  await buildPages({ ...env, REPORTS_API_ORIGIN: env.REPORTS_ORIGIN }, dest);
  assert.deepEqual((await fs.readdir(dest)).sort(), ['.nojekyll', 'auth-bridge.js', 'auth-callback.html', 'img', 'index.html', 'pages-transport.js', 'report-form.js', 'styles.css']);
  assert.deepEqual(await fs.readdir(join(dest, 'img')), ['LOGO_TIF.png']);
  const html = await fs.readFile(join(dest, 'index.html'), 'utf8');
  const bundle = await fs.readFile(join(dest, 'pages-transport.js'), 'utf8');
  assert.match(html, /aaksarapak\.han@tif\.ac\.th, suvicha\.boo@tif\.ac\.th/);
  assert.match(html, /src="pages-transport\.js"/);
  assert.match(bundle, /https:\/\/safety-api\.example/);
  assert.match(bundle, /https:\/\/thaiinterflying\.github\.io\/safety\//);
  assert.doesNotMatch(html + bundle, /mock-server-secret-not-for-publication|fake-graph-token|old-recipient@example\.test/);
});
