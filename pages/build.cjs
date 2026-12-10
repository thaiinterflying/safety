'use strict';

const { cp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { build } = require('esbuild');
const { pagesUrl, delegatedScope } = require('../pages-auth');
const { REPORT_RECIPIENTS, escapeHtml } = require('../reports');

const root = resolve(__dirname, '..');
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function publicConfig(env) {
  const value = env.REPORTS_API_ORIGIN?.trim();
  let api;
  try { api = new URL(value); } catch { /* Don't log configuration values. */ }
  if (!api || api.protocol !== 'https:' || api.origin !== value || api.origin === new URL(pagesUrl).origin) {
    throw new Error('Set REPORTS_API_ORIGIN to the HTTPS Node.js backend origin (no path or trailing slash).');
  }
  const ids = ['M365_TENANT_ID', 'PAGES_AUTH_CLIENT_ID', 'PAGES_AUTH_API_ID'].map(key => {
    const id = env[key]?.trim();
    if (!guid.test(id ?? '')) throw new Error(`Set ${key} to its Entra application or tenant ID.`);
    return id.toLowerCase();
  });
  if (ids[1] === ids[2]) throw new Error('Use separate SPA client and backend API application IDs.');
  return { apiOrigin: api.origin, tenantId: ids[0], clientId: ids[1], apiId: ids[2], pagesUrl, scope: delegatedScope };
}

async function buildPages(env = process.env, outdir = join(root, 'dist')) {
  const config = publicConfig(env);
  const source = await readFile(join(root, 'index.html'), 'utf8');
  const head = `<head>\n<meta name="referrer" content="no-referrer">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self' ${escapeHtml(config.apiOrigin)} https://login.microsoftonline.com; frame-src 'self' https://login.microsoftonline.com; base-uri 'none'; form-action 'none'">`;
  const html = source.replace('<head>', head)
    .replace('<!--REPORT_RECIPIENT-->', escapeHtml(REPORT_RECIPIENTS.join(', ')))
    .replace('<script src="report-form.js" defer></script>', '<script src="pages-transport.js" defer></script>\n<script src="report-form.js" defer></script>');
  if (!html.includes('src="pages-transport.js"')) throw new Error('Cannot locate the form script in index.html.');

  await rm(outdir, { recursive: true, force: true });
  await mkdir(join(outdir, 'img'), { recursive: true });
  await Promise.all([
    writeFile(join(outdir, 'index.html'), html),
    writeFile(join(outdir, '.nojekyll'), ''),
    writeFile(join(outdir, 'auth-callback.html'), '<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; base-uri \'none\'"><title>TIF Safety Sign-in</title></head><body><p id="authStatus">กำลังตรวจสอบการเข้าสู่ระบบ…</p><script src="auth-bridge.js" defer></script></body></html>'),
    ...['styles.css', 'report-form.js', 'img/LOGO_TIF.png'].map(file => cp(join(root, file), join(outdir, file))),
    build({ absWorkingDir: root, entryPoints: { 'pages-transport': 'pages/transport.mjs', 'auth-bridge': 'pages/callback.mjs' },
      outdir, bundle: true, minify: true, target: 'es2022', define: { __TIF_PAGES_CONFIG__: JSON.stringify(config) } }),
  ]);
}

if (require.main === module) {
  buildPages().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { buildPages };
