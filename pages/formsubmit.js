'use strict';

(() => {
  const to = 'aaksarapak.han@tif.ac.th';
  const cc = 'suvicha.boo@tif.ac.th';
  document.getElementById('smShow').textContent = `${to} (To), ${cc} (CC)`;

  window.tifPagesReports = {
    async submit(report) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 35_000);
      try {
        const response = await fetch(`https://formsubmit.co/ajax/${to}`, {
          method: 'POST', redirect: 'error', credentials: 'omit', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            _subject: `[TIF SAFETY REPORTING] ${report.ref}`,
            _cc: cc,
            _template: 'table',
            _captcha: 'false',
            'เลขที่รายงาน (Report No)': report.ref,
            'วันเวลาเกิดเหตุ (Date-Time, Bangkok)': report.datetime,
            'สถานที่ (Location)': report.location,
            'ผู้พบเหตุ (Reported by)': report.reporter,
            'ตำแหน่ง (Position)': report.position,
            'ช่องทางติดต่อ (Contact)': report.contact,
            'รายละเอียดเหตุการณ์ (Details)': report.details,
            'การดำเนินการเบื้องต้น (Initial Action)': report.initial_action,
            'ผู้ลงนาม (Signature)': report.signature,
            'วันที่ลงนาม (Date)': report.signature_date,
          }),
        });
        const data = await response.json().catch(() => null);
        if (typeof data?.message === 'string' && /\bactivation\b|\bactivate\b|\bnot activated\b/i.test(data.message)) return 'activation';
        if (response.ok && (data?.success === true || data?.success === 'true')) return 'accepted';
        if (response.status < 500 && (data?.success === false || data?.success === 'false')) return 'rejected';
        return 'unknown';
      } finally {
        clearTimeout(timeout);
      }
    },
  };
})();
