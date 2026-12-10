'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { buildPages } = require('./pages/build.cjs');

const sample = {
  ref: 'INC-20261202-1425', datetime: '2026-12-02T14:25', location: 'TEST location', reporter: 'TEST reporter',
  position: 'TEST position', contact: 'TEST contact', details: 'TEST details', initial_action: 'TEST action',
  signature: 'TEST signature', signature_date: '2026-12-02',
};

async function loadAdapter(fetch, globals = {}) {
  const recipient = {};
  const window = {};
  const script = await fs.readFile(join(__dirname, 'pages', 'formsubmit.js'), 'utf8');
  runInNewContext(script, { fetch, AbortSignal, AbortController, setTimeout, clearTimeout,
    window, document: { getElementById: () => recipient }, ...globals });
  return { ...window.tifPagesReports, recipient };
}

test('GitHub Pages build uses no configuration and publishes only explicit static files', async t => {
  const dest = await fs.mkdtemp(join(tmpdir(), 'tif-pages-build-'));
  t.after(() => fs.rm(dest, { recursive: true, force: true }));
  await fs.writeFile(join(dest, 'auth-callback.html'), 'stale build file');
  await buildPages(dest);
  assert.deepEqual((await fs.readdir(dest)).sort(), ['.nojekyll', 'formsubmit.js', 'img', 'index.html', 'report-form.js', 'styles.css']);
  assert.deepEqual(await fs.readdir(join(dest, 'img')), ['LOGO_TIF.png']);
  const html = await fs.readFile(join(dest, 'index.html'), 'utf8');
  const transport = await fs.readFile(join(dest, 'formsubmit.js'), 'utf8');
  assert.match(html, /connect-src https:\/\/formsubmit\.co;/);
  assert.match(html, /บริการภายนอก/);
  assert.match(html, /<script src="formsubmit\.js" defer><\/script>\s*<script src="report-form\.js" defer>/);
  assert.doesNotMatch(html + transport, /client.secret|login\.microsoftonline\.com|mailto:|REPORTS_API_ORIGIN/i);
});

test('FormSubmit sends the complete report to the fixed To and CC without credentials', async () => {
  const calls = [];
  const adapter = await loadAdapter(async (...args) => {
    calls.push(args);
    return Response.json({ success: 'true', message: 'The form was submitted successfully.' });
  });
  assert.equal(await adapter.submit({ ...sample, _cc: 'override@example.test', _bcc: 'other@example.test' }), 'accepted');
  assert.equal(adapter.recipient.textContent, 'aaksarapak.han@tif.ac.th (To), suvicha.boo@tif.ac.th (CC)');
  assert.equal(calls.length, 1);
  const [url, options] = calls[0];
  assert.equal(url, 'https://formsubmit.co/ajax/aaksarapak.han@tif.ac.th');
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, undefined);
  const body = JSON.parse(options.body);
  assert.equal(body._cc, 'suvicha.boo@tif.ac.th');
  assert.equal(body._bcc, undefined);
  assert.equal(body._subject, `[TIF SAFETY REPORTING] ${sample.ref}`);
  assert.deepEqual(Object.values(body).slice(4), Object.values(sample));
});

test('FormSubmit can send from a browser without AbortSignal.timeout', async () => {
  const adapter = await loadAdapter(async (_url, { signal }) => {
    assert.equal(signal.aborted, false);
    return Response.json({ success: true });
  }, { AbortSignal: {} });
  assert.equal(await adapter.submit(sample), 'accepted');
});

test('FormSubmit timeout aborts the request without retrying it', async () => {
  const timer = {};
  let expire;
  let cleared = false;
  let calls = 0;
  const adapter = await loadAdapter(async (_url, { signal }) => {
    calls++;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      expire();
    });
  }, {
    setTimeout(callback, delay) { assert.equal(delay, 35_000); expire = callback; return timer; },
    clearTimeout(id) { assert.equal(id, timer); cleared = true; },
  });
  await assert.rejects(adapter.submit(sample), { name: 'AbortError' });
  assert.equal(calls, 1);
  assert.equal(cleared, true);
});

test('FormSubmit activation, rejection and ambiguous responses are not delivery successes', async () => {
  for (const [response, expected] of [
    [Response.json({ success: true, message: 'This form needs Activation.' }), 'activation'],
    [Response.json({ success: false, message: 'Request rejected.' }), 'rejected'],
    [new Response('<html>Error</html>', { status: 502 }), 'unknown'],
    [Response.json({ success: true }, { status: 502 }), 'unknown'],
    [Response.json({}), 'unknown'],
  ]) {
    const adapter = await loadAdapter(async () => response);
    assert.equal(await adapter.submit(sample), expected);
  }
});
