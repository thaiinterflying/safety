'use strict';

const http = require('node:http');
const fs = require('node:fs');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { createHash, timingSafeEqual } = require('node:crypto');
const { REPORT_RECIPIENTS, ReportError, createGraphMailer, escapeHtml, uncertainSubmission, validateReport } = require('./reports');
const { createPagesAuthorizer, pagesOrigin } = require('./pages-auth');

const page = () => readFile(path.join(__dirname, 'index.html'), 'utf8');
const publicFiles = new Map([
  ['/', ['text/html; charset=utf-8', page]],
  ['/index.html', ['text/html; charset=utf-8', page]],
  ['/styles.css', ['text/css; charset=utf-8', () => readFile(path.join(__dirname, 'styles.css'))]],
  ['/report-form.js', ['text/javascript; charset=utf-8', () => readFile(path.join(__dirname, 'report-form.js'))]],
  ['/img/LOGO_TIF.png', ['image/png', () => readFile(path.join(__dirname, 'img', 'LOGO_TIF.png'))]],
]);

const maxBodyBytes = 128 * 1024;
const rateWindowMs = 15 * 60 * 1000;
const dedupWindowMs = 24 * 60 * 60 * 1000;
const pendingWindowMs = 60 * 1000;
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const email = /^[A-Za-z0-9._+%-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');

class ConfigError extends Error {}

function loadConfig(env = process.env) {
  const config = {
    production: env.NODE_ENV === 'production',
    port: Number(env.PORT ?? 3000),
    host: env.HOST || '127.0.0.1',
    tenantId: env.M365_TENANT_ID?.trim(),
    clientId: env.M365_CLIENT_ID?.trim(),
    clientSecret: env.M365_CLIENT_SECRET,
    sender: (env.M365_SENDER || 'safety.report@tif.ac.th').trim(),
    pages: env.REPORTS_PAGES_ENABLED === 'true' ? {
      clientId: env.PAGES_AUTH_CLIENT_ID?.trim().toLowerCase(),
      apiId: env.PAGES_AUTH_API_ID?.trim().toLowerCase(),
    } : null,
    origin: env.REPORTS_ORIGIN,
    proxySecret: env.REPORTS_PROXY_SECRET,
    dataDir: env.REPORTS_DATA_DIR || path.join(__dirname, '.data'),
  };
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new ConfigError('PORT must be 1–65535.');
  if (!email.test(config.sender)) throw new ConfigError('M365_SENDER must be one email address.');
  if (config.pages && !config.production) throw new ConfigError('GitHub Pages reporting requires NODE_ENV=production.');
  config.mailConfigured = guid.test(config.tenantId ?? '') && guid.test(config.clientId ?? '') && Boolean(config.clientSecret?.trim());
  if (config.production) {
    let origin;
    try { origin = new URL(config.origin); } catch { /* Report the configuration name, not its value. */ }
    if (origin?.protocol !== 'https:' || origin.origin !== config.origin) throw new ConfigError('Production requires an HTTPS REPORTS_ORIGIN without a path or trailing slash.');
    if (config.pages) {
      const { clientId, apiId } = config.pages;
      if (!guid.test(clientId ?? '') || !guid.test(apiId ?? '') || clientId === apiId ||
          [clientId, apiId].includes(config.clientId?.toLowerCase())) {
        throw new ConfigError('GitHub Pages requires separate PAGES_AUTH_CLIENT_ID, PAGES_AUTH_API_ID and M365_CLIENT_ID registrations.');
      }
      if (origin.origin === pagesOrigin) throw new ConfigError('REPORTS_ORIGIN must be the HTTPS backend URL, not the GitHub Pages origin.');
    } else if (!config.proxySecret || config.proxySecret.length < 32) {
      throw new ConfigError('Production requires a separate REPORTS_PROXY_SECRET (at least 32 characters).');
    }
    if (!env.REPORTS_DATA_DIR || !path.isAbsolute(config.dataDir)) throw new ConfigError('Production requires a persistent absolute REPORTS_DATA_DIR.');
    if (!config.mailConfigured) throw new ConfigError('Microsoft 365 tenant ID, client ID and client secret are required in production.');
  } else if (!['127.0.0.1', '::1', 'localhost'].includes(config.host)) {
    throw new ConfigError('Development must listen on a loopback address. Configure authenticated production before exposing the server.');
  }
  return config;
}

function authorize(req, config) {
  const origin = req.headers.origin;
  if (config.production) {
    const proof = req.headers['x-tif-proxy-secret'];
    const id = req.headers['x-tif-reporter-id'];
    const validProof = typeof proof === 'string' && timingSafeEqual(
      createHash('sha256').update(proof).digest(), createHash('sha256').update(config.proxySecret).digest(),
    );
    if (!validProof || typeof id !== 'string' || !guid.test(id)) {
      throw new ReportError(401, 'AUTH_REQUIRED', 'กรุณาเข้าสู่ระบบด้วยบัญชีองค์กรก่อนส่งรายงาน');
    }
    if (origin !== config.origin) throw new ReportError(403, 'ORIGIN_DENIED', 'ไม่สามารถส่งรายงานจากเว็บไซต์นี้ได้');
    return id.toLowerCase();
  }
  if (origin !== undefined && !['localhost', '127.0.0.1', '[::1]'].some(host => origin === `http://${host}:${req.socket.localPort}`)) {
    throw new ReportError(403, 'ORIGIN_DENIED', 'เปิดแบบฟอร์มผ่านเว็บเซิร์ฟเวอร์ของระบบก่อนส่งรายงาน');
  }
  return req.socket.remoteAddress;
}

function createRateLimiter(now) {
  const counters = new Map();
  let pruneAt = 0;
  return key => {
    const time = now();
    if (time >= pruneAt) {
      for (const [id, entry] of counters) if (entry.until <= time) counters.delete(id);
      pruneAt = time + 60_000;
    }
    let entry = counters.get(key);
    if (!entry || entry.until <= time) {
      if (!entry && counters.size >= 10_000) throw new ReportError(503, 'BUSY', 'ระบบกำลังรับคำขอจำนวนมาก กรุณาลองใหม่ภายหลัง');
      entry = { count: 0, until: time + rateWindowMs };
      counters.set(key, entry);
    }
    if (++entry.count > 10) throw new ReportError(429, 'RATE_LIMIT', 'ส่งคำขอบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่', {
      retryAfter: Math.ceil((entry.until - time) / 1000),
    });
  };
}

function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')) {
    throw new ReportError(415, 'UNSUPPORTED_MEDIA', 'ระบบรับข้อมูลรายงานเป็น JSON เท่านั้น');
  }
  const tooLarge = () => new ReportError(413, 'BODY_TOO_LARGE', 'ข้อมูลรายงานมีขนาดเกินขีดจำกัด');
  if (Number(req.headers['content-length']) > maxBodyBytes) throw tooLarge();
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        chunks.length = 0;
        reject(tooLarge());
      } else chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      if (size > maxBodyBytes) return;
      try { resolve(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))); }
      catch { reject(new ReportError(400, 'INVALID_JSON', 'อ่านข้อมูลรายงานไม่ได้ กรุณาลองส่งใหม่')); }
    });
  });
}

function createReportServer({ config = loadConfig(), fetchImpl, pagesKeys, now = Date.now, dbPath, logger = console } = {}) {
  const { DatabaseSync } = require('node:sqlite');
  if (!dbPath) {
    fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
    dbPath = path.join(config.dataDir, 'submissions.sqlite');
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS submissions (
      id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE,
      state TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'uncertain')),
      updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS submissions_updated_at ON submissions(updated_at);`);
  const reserve = db.prepare("INSERT INTO submissions (id, digest, state, updated_at) VALUES (?, ?, 'pending', ?) ON CONFLICT DO NOTHING");
  const byId = db.prepare('SELECT digest, state, updated_at FROM submissions WHERE id = ?');
  const byDigest = db.prepare('SELECT digest, state, updated_at FROM submissions WHERE digest = ?');
  const update = db.prepare('UPDATE submissions SET state = ?, updated_at = ? WHERE id = ?');
  const release = db.prepare('DELETE FROM submissions WHERE id = ?');
  const prune = db.prepare('DELETE FROM submissions WHERE updated_at < ?');
  const limit = createRateLimiter(now);
  const sendReport = createGraphMailer(config, fetchImpl, now);
  const identifyReporter = config.pages ? createPagesAuthorizer(config, pagesKeys) : req => authorize(req, config);

  async function receiveReport(req, res) {
    const reporterId = await identifyReporter(req);
    limit(reporterId);
    if (!config.mailConfigured) throw new ReportError(503, 'M365_NOT_CONFIGURED', 'ระบบส่งอีเมลยังไม่ได้ตั้งค่า กรุณาติดต่อ IT');
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !guid.test(key)) throw new ReportError(400, 'INVALID_SUBMISSION_KEY', 'ไม่พบรหัสคำขอที่ถูกต้อง กรุณาเปิดแบบฟอร์มจากเว็บไซต์');
    const report = validateReport(await readJson(req));
    const id = sha256(JSON.stringify([reporterId, key.toLowerCase()]));
    const digest = sha256(JSON.stringify([reporterId, report]));
    const receivedAt = now();
    prune.run(receivedAt - dedupWindowMs);
    if (!reserve.run(id, digest, receivedAt).changes) {
      const existing = byId.get(id) ?? byDigest.get(digest);
      if (!existing) throw uncertainSubmission();
      if (existing.digest !== digest) throw new ReportError(409, 'SUBMISSION_CONFLICT', 'ข้อมูลในคำขอก่อนหน้าเปลี่ยนไป กรุณาตรวจสอบสถานะกับทีม Safety & Compliance พร้อมเลขรายงาน');
      if (existing.state === 'accepted') return json(res, 202, { status: 'accepted', ref: report.ref, duplicate: true });
      if (existing.state === 'pending' && receivedAt - existing.updated_at < pendingWindowMs) {
        throw new ReportError(409, 'SUBMISSION_PENDING', 'ระบบกำลังประมวลผลรายงานนี้ กรุณารอสักครู่ก่อนตรวจสอบอีกครั้ง');
      }
      throw uncertainSubmission();
    }
    try {
      await sendReport(report, new Date(receivedAt));
      if (!update.run('accepted', now(), id).changes) throw uncertainSubmission();
    } catch (error) {
      if (error instanceof ReportError && !error.uncertain) {
        release.run(id);
        throw error;
      }
      update.run('uncertain', now(), id);
      throw uncertainSubmission();
    }
    return json(res, 202, { status: 'accepted', ref: report.ref });
  }

  const handle = createRequestHandler({ receiveReport, pages: Boolean(config.pages), logger });
  const server = http.createServer({ headersTimeout: 10_000, requestTimeout: 20_000 }, handle);
  server.on('close', () => db.close());
  return server;
}

function json(res, status, data, headers) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(data));
}

function createRequestHandler({ receiveReport, pages = false, logger = console } = {}) {
  return async function handleRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    const route = req.url.split('?')[0];
    try {
      if (route === '/api/reports') {
        if (pages) {
          const allowedOrigin = req.headers.origin === pagesOrigin;
          res.setHeader('Vary', 'Origin');
          if (allowedOrigin) res.setHeader('Access-Control-Allow-Origin', pagesOrigin);
          if (req.method === 'OPTIONS') {
            if (!allowedOrigin || req.headers['access-control-request-method'] !== 'POST') {
              return json(res, 403, { code: 'ORIGIN_DENIED', message: 'ไม่อนุญาตคำขอนี้' });
            }
            res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST',
              'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key', 'Access-Control-Max-Age': '600' });
            return res.end();
          }
        }
        if (req.method !== 'POST') {
          return json(res, 405, { code: 'METHOD_NOT_ALLOWED', message: 'ใช้ POST สำหรับส่งรายงาน' }, { Allow: 'POST' });
        }
        if (!receiveReport) return json(res, 503, { code: 'PREVIEW_ONLY', message: 'ระบบส่งรายงานไม่พร้อมใช้งาน' });
        return await receiveReport(req, res);
      }
      const asset = publicFiles.get(route);
      if (!asset || (req.method !== 'GET' && req.method !== 'HEAD')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('404 Not Found');
      }
      const [type, readAsset] = asset;
      let content = await readAsset();
      if (readAsset === page) {
        content = content.replace('<!--REPORT_RECIPIENT-->', escapeHtml(REPORT_RECIPIENTS.join(', ')));
        if (!receiveReport) {
          content = content.replace('id="btnSubmit"', 'id="btnSubmit" disabled');
        }
      }
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(content) });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      const safe = error instanceof ReportError ? error : new ReportError(500, 'INTERNAL_ERROR', 'ระบบไม่สามารถยืนยันผลการส่งได้ กรุณาติดต่อ IT หากยังพบปัญหา');
      if (safe.status >= 500 || safe.uncertain) logger.warn(`Report service: ${safe.code}`);
      const headers = {};
      if (safe.retryAfter) headers['Retry-After'] = safe.retryAfter;
      if (safe.status === 413) headers.Connection = 'close';
      if (res.headersSent) return res.end();
      json(res, safe.status, { code: safe.code, message: safe.message }, headers);
    }
  };
}

if (require.main === module) {
  try {
    const envFile = path.join(__dirname, '.env');
    if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
    const config = loadConfig();
    const server = createReportServer({ config });
    server.once('error', () => {
      console.error('TIF Safety Reporting could not bind to the configured HOST and PORT.');
      process.exitCode = 1;
    });
    server.listen(config.port, config.host, () => {
      console.log(`TIF Safety Reporting: ${config.origin || `http://${config.host.includes(':') ? `[${config.host}]` : config.host}:${config.port}`}`);
      if (!config.mailConfigured) console.warn('Microsoft 365 is not configured. Report submission is disabled.');
    });
  } catch (error) {
    console.error(error instanceof ConfigError ? error.message : 'TIF Safety Reporting could not start. Check .env and the storage directory.');
    process.exitCode = 1;
  }
}

// Importing the handler never enables email. npm start owns the persistent submission store.
module.exports = createRequestHandler();
module.exports.createReportServer = createReportServer;
module.exports.loadConfig = loadConfig;
