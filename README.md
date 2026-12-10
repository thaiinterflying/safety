# TIF Workplace Safety & Incident Report Form

## GitHub Pages — ส่งรายงานผ่าน FormSubmit

หน้าแบบฟอร์ม: **https://thaiinterflying.github.io/safety/** กดส่งจากหน้าเดิมได้โดยไม่เปิด Outlook และไม่ต้องใช้ Vercel หรือโฮสต์ API แยก

- **To:** `aaksarapak.han@tif.ac.th`
- **CC:** `suvicha.boo@tif.ac.th`
- อีเมลส่งโดย FormSubmit ไม่ได้ส่งจาก `safety.report@tif.ac.th` ผ่าน Microsoft 365

รายงานถูกส่งผ่านบริการภายนอก ไม่ใช่ระบบที่จำกัดการส่งให้เฉพาะผู้ใช้ TIF ตาม [เอกสาร FormSubmit](https://formsubmit.co/documentation) บริการเก็บข้อมูลการส่ง 30 วัน ควรใช้เมื่อองค์กรอนุญาตให้ส่งข้อมูลรายงานไปยังบริการนี้เท่านั้น หลังได้รับสถานะรับคำขอแล้วยังต้องตรวจสอบว่าอีเมลถึงทั้งสองกล่องจริง หากเบราว์เซอร์แจ้งว่ายืนยันผลไม่ได้ ให้ตรวจสอบก่อนกดส่งซ้ำ เพราะ FormSubmit ไม่มีระบบป้องกันส่งซ้ำของแอปนี้

### เผยแพร่และเปิดใช้งาน

1. ใน repo `thaiinterflying/safety` ไปที่ **Settings → Pages → Build and deployment → Source** แล้วเลือก **GitHub Actions** ไม่ต้องสร้าง `REPORTS_API_ORIGIN` หรือค่าจาก Microsoft Entra ID
2. เมื่อ push เข้า `main` หรือเลือก **Actions → Deploy safety form to GitHub Pages → Run workflow** ระบบจะทดสอบและเผยแพร่เฉพาะไฟล์จาก `dist/` ไม่เผยแพร่ `.env`, `server.js`, หรือชุดทดสอบ
3. เมื่อได้รับอนุญาตให้ทดสอบการส่งจริง ให้เปิดลิงก์แล้วส่งรายงานด้วยข้อมูลสมมติที่ระบุ `TEST` เท่านั้น หาก FormSubmit ขอเปิดใช้งานครั้งแรก ผู้รับหลักต้องตรวจ Inbox หรือ Junk แล้วกด **Activate Form** ในอีเมลยืนยันจาก FormSubmit จากนั้นส่ง `TEST` ใหม่และตรวจว่าทั้ง To และ CC ได้รับ

ทดสอบในเครื่องด้วย Node.js 24 ขึ้นไป: `npm test` และ `npm run build:pages` ไม่ต้องตั้งตัวแปรและไม่ส่งอีเมลจริง ข้อมูลผู้รับของ GitHub Pages อยู่ใน `pages/formsubmit.js`

## โหมดแยกบน Node.js — Microsoft Graph

`npm start` เป็นคนละโหมดกับ GitHub Pages ไม่เรียก FormSubmit ส่งจาก `safety.report@tif.ac.th` ไปยังทั้งสองคนใน To โดยไม่ใช้ค่า `M365_RECIPIENT` เดิม โหมดปกติฟังเฉพาะ loopback ที่ `http://127.0.0.1:3000/` และใช้ `M365_TENANT_ID`, `M365_CLIENT_ID`, `M365_CLIENT_SECRET` และ `M365_SENDER` จาก `.env` ฝั่งเครื่องเท่านั้น ห้ามใส่ Secret ใน repository, GitHub Variables หรือไฟล์สาธารณะ

หากมีการรัน Node.js ใน production แยกต่างหาก ต้องวางหลัง proxy ที่ยืนยันตัวตนและตั้ง `NODE_ENV=production`, `REPORTS_ORIGIN` (HTTPS ไม่มี path หรือ `/` ปิดท้าย), `REPORTS_PROXY_SECRET` (อย่างน้อย 32 ตัวอักษร) และ `REPORTS_DATA_DIR` (absolute path บนดิสก์ถาวร) ดูรายละเอียดใน `server.js` ใช้แอปส่งเมลเดิมกับ Exchange Online [Application RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac) ที่จำกัด `Application Mail.Send` ไว้ที่กล่องส่ง

`Google_Apps_Script_Code.js` เป็นโค้ดเดิมสำหรับอ้างอิง ไม่ถูกเรียกใช้ในทั้งสองโหมด
