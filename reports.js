'use strict';

const REPORT_RECIPIENTS = Object.freeze(['aaksarapak.han@tif.ac.th', 'suvicha.boo@tif.ac.th']);

class ReportError extends Error {
  constructor(status, code, message, options = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.uncertain = options.uncertain ?? false;
    this.retryAfter = options.retryAfter;
  }
}

const fields = {
  ref: [17, true, 'เลขที่รายงาน'], datetime: [16, true, 'วันที่/เวลาเกิดเหตุ'],
  location: [500, true, 'สถานที่'], reporter: [500, true, 'ผู้รายงาน'],
  position: [500, false, 'ตำแหน่ง'], contact: [500, false, 'ช่องทางติดต่อกลับ'],
  details: [10000, true, 'รายละเอียดเหตุการณ์'], initial_action: [5000, false, 'การดำเนินการเบื้องต้น'],
  signature: [500, false, 'ผู้ลงนาม'], signature_date: [10, false, 'วันที่ลงนาม'],
};

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateReport(input) {
  const bad = message => new ReportError(400, 'INVALID_REPORT', message);
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !Object.hasOwn(fields, key))) {
    throw bad('ข้อมูลรายงานมีรูปแบบหรือช่องที่ระบบไม่รองรับ');
  }
  const report = {};
  for (const [key, [max, required, label]] of Object.entries(fields)) {
    const raw = Object.hasOwn(input, key) ? input[key] : '';
    if (typeof raw !== 'string' || raw.length > max) {
      throw bad(`${label}: กรุณากรอกเป็นข้อความไม่เกิน ${max} ตัวอักษร`);
    }
    const value = raw.replace(/\r\n?/g, '\n');
    const multiline = key === 'details' || key === 'initial_action';
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || (!multiline && /[\n\t]/.test(value))) {
      throw bad(`${label}: พบอักขระที่ไม่รองรับ`);
    }
    if (required && !value.trim()) throw bad(`กรุณากรอก${label}`);
    report[key] = value;
  }
  if (!/^INC-\d{8}-\d{4}$/.test(report.ref) ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(report.datetime) ||
      !isDate(report.datetime.slice(0, 10)) || (report.signature_date && !isDate(report.signature_date))) {
    throw bad('กรุณาตรวจสอบเลขที่รายงานและรูปแบบวันที่/เวลา');
  }
  return report;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

const bangkokTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'medium',
});

function reportEmail(report, submittedAt) {
  const cell = value => value.trim() ? escapeHtml(value).replace(/\n/g, '<br>') : '—';
  const group = (title, rows) => `<tr><th colspan="2" style="padding:13px 16px;background:#eef3f8;color:#102941;text-align:left;border-top:1px solid #dbe5ef">${title}</th></tr>${rows.map(([label, value]) =>
    `<tr><th scope="row" style="width:37%;padding:9px 16px;color:#53667a;font-weight:600;text-align:left;vertical-align:top">${label}</th><td style="padding:9px 16px;color:#162a40;white-space:pre-wrap;overflow-wrap:anywhere">${cell(value)}</td></tr>`).join('')}`;
  const sections = [
    group('Report Information', [['เลขที่รายงาน / Report No.', report.ref]]),
    group('Reporter Information', [
      ['ผู้พบเหตุ / Reported by', report.reporter], ['ตำแหน่ง / Position', report.position],
      ['ช่องทางติดต่อกลับ / Contact', report.contact],
    ]),
    group('Occurrence Information', [
      ['วันที่/เวลาเกิดเหตุ / Date–Time', `${report.datetime.replace('T', ' ')} (Asia/Bangkok)`],
      ['สถานที่ / Location', report.location],
    ]),
    group('Event Description', [['รายละเอียดเหตุการณ์ / Details', report.details]]),
    group('Additional Information', [
      ['การดำเนินการเบื้องต้น / Initial Action', report.initial_action],
      ['ผู้แทนนายจ้าง / ผู้รายงาน / Signature', report.signature],
      ['วันที่ลงนาม / Signature Date', report.signature_date],
    ]),
    group('Submission Date and Time', [['เวลารับรายงาน / Received at', `${bangkokTime.format(submittedAt)} (Asia/Bangkok)`]]),
  ];
  return `<!doctype html><html lang="th"><body style="margin:0;background:#f2f5f8;font:15px/1.5 'Segoe UI',Tahoma,Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:720px;margin:auto;background:#fff;border:1px solid #dbe5ef">
<tr><td style="padding:21px;background:#102941;color:#fff;border-bottom:3px solid #d9b477"><strong style="font-size:21px;letter-spacing:1px">TIF SAFETY REPORTING</strong><br>Thai Inter Flying Co., Ltd. · Workplace Safety &amp; Incident Report · Appendix A</td></tr>
<tr><td><table width="100%" cellspacing="0" cellpadding="0">${sections.join('')}</table></td></tr>
</table></body></html>`;
}

function createGraphMailer(config, fetchImpl = fetch, now = Date.now) {
  let token;
  let authentication;
  async function getToken() {
    if (token?.validUntil > now()) return token.value;
    if (authentication) return authentication;
    authentication = (async () => {
      let response, data;
      try {
        response = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
          body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret,
            scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
        });
        data = await response.json().catch(() => null);
      } catch {
        throw new ReportError(503, 'M365_AUTH_UNAVAILABLE', 'เชื่อมต่อระบบยืนยันตัวตนของ Microsoft ไม่ได้ กรุณาลองใหม่ภายหลัง');
      }
      if (!response.ok || typeof data?.access_token !== 'string' || !data.access_token) {
        if ((Array.isArray(data?.error_codes) && data.error_codes.includes(7000222)) ||
            (typeof data?.error_description === 'string' && data.error_description.includes('AADSTS7000222'))) {
          throw new ReportError(503, 'M365_SECRET_EXPIRED', 'ข้อมูลรับรอง Microsoft 365 หมดอายุ กรุณาติดต่อ IT');
        }
        throw new ReportError(503, 'M365_AUTH_FAILED', 'ระบบยืนยันตัวตน Microsoft 365 ไม่สำเร็จ กรุณาติดต่อ IT');
      }
      const ttl = Number(data.expires_in);
      token = { value: data.access_token, validUntil: now() + (Number.isFinite(ttl) ? Math.max(0, ttl - 60) * 1000 : 0) };
      return token.value;
    })();
    try { return await authentication; } finally { authentication = undefined; }
  }

  return async function sendReport(report, submittedAt) {
    const accessToken = await getToken();
    let response;
    try {
      response = await fetchImpl(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.sender)}/sendMail`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            subject: `[TIF SAFETY REPORTING] ${report.ref}`,
            body: { contentType: 'HTML', content: reportEmail(report, submittedAt) },
            toRecipients: REPORT_RECIPIENTS.map(address => ({ emailAddress: { address } })),
          },
          saveToSentItems: true,
        }),
      });
    } catch {
      throw uncertainSubmission();
    }
    if (response.status === 202) return;
    if (response.status === 403) {
      throw new ReportError(502, 'M365_PERMISSION_DENIED', 'Microsoft 365 ไม่อนุญาตให้ระบบส่งจากกล่องที่กำหนด กรุณาติดต่อ IT');
    }
    if (response.status === 401) {
      token = undefined;
      throw new ReportError(502, 'M365_AUTH_FAILED', 'Microsoft 365 ปฏิเสธการยืนยันตัวตน กรุณาติดต่อ IT หรือลองใหม่ภายหลัง');
    }
    if (response.status === 429) {
      const retry = response.headers.get('retry-after');
      throw new ReportError(503, 'M365_THROTTLED', 'Microsoft 365 จำกัดการส่งชั่วคราว กรุณาลองใหม่ภายหลัง', {
        retryAfter: /^\d{1,5}$/.test(retry ?? '') ? retry : undefined,
      });
    }
    if (response.status >= 500 || response.status < 400 || response.status === 408) throw uncertainSubmission();
    throw new ReportError(502, 'M365_SEND_REJECTED', 'Microsoft 365 ปฏิเสธคำขอส่งรายงาน กรุณาติดต่อ IT');
  };
}

function uncertainSubmission() {
  return new ReportError(409, 'SUBMISSION_UNCERTAIN', 'ยังยืนยันสถานะการส่งไม่ได้ กรุณาติดต่อทีม Safety & Compliance พร้อมเลขรายงานก่อนส่งซ้ำ', { uncertain: true });
}

module.exports = { REPORT_RECIPIENTS, ReportError, createGraphMailer, escapeHtml, uncertainSubmission, validateReport };
