'use strict';

const F = id => document.getElementById(id);
const form = F('frm');
const requiredFields = Array.from(form.querySelectorAll('[required]'));
const timeZone = 'Asia/Bangkok';
const bangkokParts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).formatToParts(new Date()).map(part => [part.type, part.value]));
const { year, month, day, hour, minute } = bangkokParts;
const today = `${year}-${month}-${day}`;
const REF = `INC-${year}${month}${day}-${hour}${minute}`;
F('refShow').textContent = REF;
F('dt').value = `${today}T${hour}:${minute}`;
F('sdate').value = today;
let submissionKey;

function validate() {
  let firstInvalid;
  for (const element of requiredFields) {
    const invalid = !element.value.trim();
    element.classList.toggle('err', invalid);
    if (invalid) {
      element.setAttribute('aria-invalid', 'true');
      firstInvalid ??= element;
    } else {
      element.removeAttribute('aria-invalid');
    }
  }
  if (firstInvalid) {
    note('กรุณากรอกช่องที่มีเครื่องหมาย * ให้ครบก่อนส่ง', 'error', false);
    firstInvalid.focus();
  }
  return !firstInvalid;
}

function formatDate(value, withTime = false) {
  if (!value) return '—';
  const date = new Date(`${withTime ? value : `${value}T00:00`}+07:00`);
  if (Number.isNaN(date.getTime())) return value;
  const options = { timeZone, day: '2-digit', month: 'short', year: 'numeric' };
  if (withTime) Object.assign(options, { hour: '2-digit', minute: '2-digit' });
  return new Intl.DateTimeFormat('en-GB', options).format(date);
}

function buildBody() {
  return `TIF INCIDENT REPORT — ${REF}
แบบฟอร์มรายงานอุบัติเหตุ/เหตุการณ์ผิดปกติ (Appendix A)

วันที่/เวลาเกิดเหตุ (Date-Time): ${formatDate(F('dt').value, true)}
สถานที่ (Location): ${F('loc').value || '—'}
ผู้พบเหตุ/ผู้รายงาน (Reported by): ${F('rep').value || '—'}
ตำแหน่ง (Position): ${F('pos').value || '—'}
ติดต่อกลับ (Contact): ${F('contact').value || '—'}

รายละเอียดเหตุการณ์ (Details):
${F('det').value || '—'}

การดำเนินการเบื้องต้น (Initial Action):
${F('act').value || '—'}

ผู้รายงานลงนาม (Rep. Signature): ${F('sig').value || '—'}
วันที่ลงนาม (Date): ${formatDate(F('sdate').value)}

— ส่งจากแบบฟอร์มออนไลน์ TIF Incident Report —`;
}

async function sendToSM() {
  const button = F('btnSubmit');
  if (button.disabled || !validate()) return;
  const pages = globalThis.tifPagesReports;
  if (!pages && (location.protocol === 'file:' || !globalThis.crypto?.randomUUID)) {
    note('กรุณาเปิดแบบฟอร์มผ่านเว็บไซต์ HTTPS ขององค์กร หรือผ่าน localhost สำหรับทดสอบ', 'error');
    return;
  }
  if (location.hostname === 'thaiinterflying.github.io' && !pages) {
    note('ระบบส่งรายงานยังไม่ได้เชื่อมกับเว็บไซต์นี้ กรุณาติดต่อ IT โดยไม่ปิดแบบฟอร์ม', 'error');
    return;
  }
  const label = F('submitLabel');
  const originalLabel = label.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  label.textContent = 'กำลังส่งรายงาน…';
  note('กำลังส่งรายงาน กรุณารอสักครู่…', 'info');
  try {
    const report = {
      ref: REF, datetime: F('dt').value, location: F('loc').value, reporter: F('rep').value,
      position: F('pos').value, contact: F('contact').value, details: F('det').value,
      initial_action: F('act').value, signature: F('sig').value, signature_date: F('sdate').value,
    };
    if (pages) {
      const result = await pages.submit(report);
      if (result === 'activation') {
        note('ยังส่งรายงานไม่ได้ ผู้รับหลักต้องกด Activate Form ในอีเมลจาก FormSubmit ก่อน แล้วจึงกดส่งอีกครั้ง', 'error');
        return;
      }
      if (result === 'rejected') {
        note(`FormSubmit ไม่รับรายงาน (${REF}) ข้อมูลที่กรอกยังอยู่ กรุณาติดต่อ IT หากลองแล้วไม่สำเร็จ`, 'error');
        return;
      }
      if (result !== 'accepted') throw new Error('Unconfirmed FormSubmit response');
    } else {
      // The local API can deduplicate retries; FormSubmit does not use this key.
      submissionKey ??= crypto.randomUUID();
      const response = await fetch('/api/reports', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(35_000),
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': submissionKey },
        body: JSON.stringify(report),
      });
      const data = await response.json().catch(() => null);
      if (response.status !== 202 || data?.status !== 'accepted' || data.ref !== REF) {
        note(typeof data?.message === 'string' ? `${data.message} (${REF})` :
          `ระบบไม่สามารถยืนยันผลการส่งรายงานได้ (${REF}) กรุณาติดต่อ IT หากยังพบปัญหา`, 'error');
        return;
      }
    }
    button.dataset.state = 'sent';
    label.textContent = 'ระบบรับคำขอแล้ว';
    note(`ระบบรับคำขอส่งรายงานแล้ว (${REF}) แต่ยังไม่ได้ยืนยันว่าอีเมลถึงกล่องปลายทาง`, 'success');
  } catch {
    const advice = pages ? 'กรุณาตรวจสอบกับผู้รับก่อนกดส่งซ้ำ' : 'หากต้องตรวจสอบอีกครั้ง ให้กดส่งจากหน้านี้โดยไม่เปิดฟอร์มใหม่';
    note(`ยังยืนยันผลการส่งไม่ได้ (${REF}) ${advice}`, 'error');
  } finally {
    button.removeAttribute('aria-busy');
    if (button.dataset.state !== 'sent') {
      button.disabled = false;
      label.textContent = originalLabel;
    }
  }
}

async function copyText() {
  const text = buildBody();
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    try {
      if (!document.execCommand('copy')) throw new Error('Copy was rejected');
    } catch {
      note('คัดลอกไม่สำเร็จ — กรุณาลองใหม่', 'error');
      return;
    } finally {
      textarea.remove();
    }
  }
  const recipient = F('smShow').textContent.trim();
  note(`คัดลอกเนื้อหารายงานแล้ว${recipient ? ` สามารถนำไปวางในอีเมลถึง ${recipient}` : ''}`, 'success');
}

function note(message, state, scroll = true) {
  const element = F('note');
  element.dataset.state = state;
  element.textContent = message;
  if (scroll) element.scrollIntoView({ block: 'nearest' });
}

form.addEventListener('submit', event => event.preventDefault());
F('btnSubmit').addEventListener('click', sendToSM);
F('btnCopy').addEventListener('click', copyText);
F('btnPrint').addEventListener('click', () => window.print());
