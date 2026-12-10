'use strict';

const { createRemoteJWKSet, jwtVerify } = require('jose');
const { ReportError } = require('./reports');

const pagesUrl = 'https://thaiinterflying.github.io/safety/';
const pagesOrigin = new URL(pagesUrl).origin;
const delegatedScope = 'Reports.Submit';
const reporterRole = 'Safety.Reporter';
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function createPagesAuthorizer(config, resolveKey) {
  const tenant = config.tenantId.toLowerCase();
  const authority = `https://login.microsoftonline.com/${tenant}`;
  const jwks = resolveKey ?? createRemoteJWKSet(new URL(`${authority}/discovery/v2.0/keys`), { timeoutDuration: 5000 });
  return async req => {
    if (req.headers.origin !== pagesOrigin) {
      throw new ReportError(403, 'ORIGIN_DENIED', 'กรุณาส่งรายงานจากเว็บไซต์ TIF Safety');
    }
    const unauthorized = () => new ReportError(401, 'AUTH_REQUIRED', 'กรุณาลงชื่อเข้าใช้บัญชี TIF แล้วลองส่งใหม่');
    const bearer = /^Bearer ([A-Za-z0-9_.-]{1,8192})$/i.exec(req.headers.authorization ?? '');
    if (!bearer) throw unauthorized();
    let payload;
    try {
      ({ payload } = await jwtVerify(bearer[1], jwks, {
        algorithms: ['RS256'], issuer: `${authority}/v2.0`, audience: config.pages.apiId,
        requiredClaims: ['exp', 'nbf', 'iat'], clockTolerance: 10,
      }));
    } catch {
      throw unauthorized();
    }
    if (payload.ver !== '2.0' || payload.tid !== tenant || payload.azp !== config.pages.clientId ||
        typeof payload.oid !== 'string' || !guid.test(payload.oid)) throw unauthorized();
    if (typeof payload.scp !== 'string' || !payload.scp.split(' ').includes(delegatedScope) ||
        !Array.isArray(payload.roles) || !payload.roles.includes(reporterRole)) {
      throw new ReportError(403, 'REPORT_ROLE_REQUIRED', 'บัญชีนี้ไม่มีสิทธิ์ส่งรายงาน กรุณาติดต่อ IT');
    }
    return payload.oid.toLowerCase();
  };
}

module.exports = { createPagesAuthorizer, pagesOrigin, pagesUrl, delegatedScope };
