import { broadcastResponseToMainFrame } from '@azure/msal-browser/redirect-bridge';

broadcastResponseToMainFrame().catch(() => {
  document.getElementById('authStatus').textContent = 'เข้าสู่ระบบไม่สำเร็จ กรุณาปิดหน้าต่างนี้และลองอีกครั้งจากหน้าฟอร์ม';
});
