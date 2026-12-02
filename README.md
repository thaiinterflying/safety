# TIF Workplace Safety & Incident Report Form

แบบฟอร์มรายงานอุบัติเหตุและเหตุการณ์ผิดปกติ (Appendix A) ของ Thai Inter Flying Co., Ltd. หน้าเว็บเรียก `POST /api/reports` บน Node.js และระบบหลังบ้านส่งอีเมลผ่าน Microsoft Graph ด้วย OAuth 2.0 Client Credentials ไม่มี FormSubmit หรือการเปิดโปรแกรมอีเมลอัตโนมัติ ฟอร์มเดิมไม่มีช่องแนบไฟล์ และ API นี้ไม่รับไฟล์แนบ

## เริ่มใช้งานบนเครื่อง

1. ใช้ **Node.js 24 ขึ้นไป** (`node --version`) โปรเจกต์ใช้โมดูลมาตรฐานรวมถึง `node:sqlite` และไม่มี npm dependencies จึงไม่ต้อง `npm install`
2. คัดลอก `.env.example` เป็น `.env` (`Copy-Item .env.example .env` ใน PowerShell) หรือตั้ง Environment Variables ให้โปรเซสโดยตรง ค่าที่ตั้งใน environment อยู่แล้วจะมีผลเหนือไฟล์ `.env`
3. กรอกค่าฝั่ง Microsoft 365:

   | ตัวแปร | ค่า |
   |---|---|
   | `M365_TENANT_ID` | Directory (tenant) ID จาก Entra |
   | `M365_CLIENT_ID` | Application (client) ID จาก Entra |
   | `M365_CLIENT_SECRET` | ค่า **Value** ของ secret ไม่ใช่ Secret ID |
   | `M365_SENDER` | `safety.report@tif.ac.th` — ต้องเป็น UPN ของกล่องส่งที่ Exchange RBAC อนุญาต |
   | `M365_RECIPIENT` | `SafetyCompliance@tif.ac.th` — ผู้รับเพียงรายเดียว ไม่มี CC/BCC |
   | `PORT` | `3000` โดยค่าเริ่มต้น |

   ไม่ต้องใส่ Enterprise Application Object ID ใน Node.js เพราะใช้เฉพาะตอนสร้างสิทธิ์ใน Exchange Online อย่าใส่ secret ใน Git, หน้าเว็บ, ภาพหน้าจอ หรือแชต จำกัดสิทธิ์อ่านไฟล์การตั้งค่าให้เฉพาะบัญชีที่รันระบบ
4. รัน `npm start` หรือ `node server.js` แล้วเปิด `http://127.0.0.1:3000/` (แก้พอร์ตตามที่ตั้งค่า) `start_server.bat` ใช้กับพอร์ตเริ่มต้น `3000` ได้เช่นเดิม อย่าเปิด `index.html` โดยตรงผ่าน `file://` เพราะจะไม่มี API

เมื่อไม่มีข้อมูลรับรองที่จำเป็น โหมดพัฒนายังเปิดหน้าเว็บได้ แต่ API จะปฏิเสธการส่ง ระบบฟังเฉพาะ loopback โดยค่าเริ่มต้น และโหมดพัฒนาไม่อนุญาตให้ bind ไปที่ IP สำหรับเข้าจากภายนอก

## Microsoft 365 และพฤติกรรมการส่ง

- ใช้ Exchange Online **Application RBAC** บทบาท `Application Mail.Send` ที่จำกัดขอบเขตให้กล่อง `safety.report@tif.ac.th` ไม่ต้องเพิ่มสิทธิ์ `Mail.Send` แบบ Application ครอบคลุมทั้ง tenant ใน Microsoft Entra เพราะสิทธิ์จากทั้งสองแหล่งรวมกัน
- Backend ขอ token ด้วย scope `https://graph.microsoft.com/.default` แล้วเรียก `POST /v1.0/users/{sender}/sendMail` โดยเปิด `saveToSentItems` ไม่รับ From, To, CC หรือ BCC จากเบราว์เซอร์
- อีเมล HTML แสดงเลขรายงาน ข้อมูลทุกช่องในฟอร์ม และเวลาที่เซิร์ฟเวอร์รับข้อมูลใน `Asia/Bangkok` ระบบ escape HTML และไม่ตัดข้อความที่ยาวเกินกำหนดเงียบ ๆ แต่แจ้งให้แก้ไข
- เฉพาะ Microsoft Graph `202 Accepted` (หรือการตรวจซ้ำของคำขอที่เคยได้รับ `202`) เท่านั้นที่จะแสดงว่า **ระบบรับคำขอส่งแล้ว** ไม่ได้แปลว่า Microsoft ส่งอีเมลถึงกล่องปลายทางแล้ว หากตรวจสอบการส่ง ให้ดู Sent Items และใช้ Message trace ของ Exchange Online ประกอบ
- หากได้รับ `M365_PERMISSION_DENIED` ให้ IT ตรวจ UPN ของกล่องส่งและสิทธิ์ `Application Mail.Send` ด้วย `Test-ServicePrincipalAuthorization` หากพบ `M365_SECRET_EXPIRED` ให้หมุน secret และรีสตาร์ตบริการตามขั้นตอนขององค์กร หากระบบยังยืนยันผลการส่งไม่ได้ ให้ตรวจเลขรายงานในกล่องก่อนส่งใหม่ ไม่ควรเปิดฟอร์มใหม่เพื่อข้ามสถานะนี้

## Deploy สำหรับพนักงาน

GitHub Pages เสิร์ฟได้เฉพาะหน้าเว็บและ **รัน `server.js` ไม่ได้** ให้โฮสต์ Node.js และหน้าเว็บจากบริการเดียวกัน หลัง reverse proxy ที่จัดการ HTTPS และบังคับลงชื่อเข้าใช้ด้วย Entra ID ของ TIF หรือระบบยืนยันตัวตนองค์กรที่อนุมัติ การลงชื่อเข้าขั้นนี้ปกป้องฟอร์มและ API ไม่ใช่การให้สิทธิ์ส่งเมลแทนผู้กรอก

1. ตั้ง `NODE_ENV=production` และ `REPORTS_ORIGIN` เป็น URL ภายนอกแบบ HTTPS **ไม่มี path หรือ `/` ปิดท้าย** เช่น `https://safety.example` ตั้ง `REPORTS_DATA_DIR` เป็น path แบบ absolute บนดิสก์ถาวรที่เฉพาะบัญชีบริการอ่าน/เขียนได้
2. สร้าง `REPORTS_PROXY_SECRET` แบบสุ่มอย่างน้อย 32 ตัวอักษรแยกจาก Client secret เก็บทั้งสองด้านไว้ในระบบจัดการความลับ อย่าเปิดพอร์ต Node.js ให้เบราว์เซอร์หรือเครือข่ายสาธารณะเข้าถึงตรง ๆ ให้ bind `127.0.0.1` เมื่อ proxy อยู่เครื่องเดียวกัน หรือใช้เครือข่ายส่วนตัวที่ไฟร์วอลล์อนุญาตเฉพาะ proxy
3. ตั้ง reverse proxy ให้บังคับยืนยันตัวตนกับ tenant ของ TIF และจำกัดคน/กลุ่มที่อนุญาต ให้ลบ `X-TIF-Proxy-Secret` และ `X-TIF-Reporter-ID` ที่มาจากผู้เรียก แล้วใส่ค่าใหม่ **หลังผ่านการยืนยันตัวตน**: `X-TIF-Proxy-Secret` คือ secret ที่ตั้งไว้ และ `X-TIF-Reporter-ID` คือ Entra Object ID (`oid`, รูปแบบ GUID) ของผู้กรอกที่ proxy ตรวจสอบแล้ว ส่งต่อ `Origin` เดิมโดยไม่แก้เป็นค่าอนุญาตเอง ให้บังคับ HTTPS ที่ proxy ค่านี้เป็นสัญญาระหว่าง proxy และ backend ไม่ใช่ header ที่ให้ frontend ส่งเอง การเปิด Azure App Service/Easy Auth อย่างเดียวไม่ได้ตั้ง header คู่นี้โดยอัตโนมัติ
4. รันแอปเป็นบริการที่เริ่มใหม่ได้และเก็บ secrets ในการตั้งค่าของบริการ ไม่ลง repo ถ้าต้องการใช้ managed identity หรือ certificate ให้เปลี่ยนส่วนขอ token และกำหนด Exchange RBAC ให้ service principal ที่ใช้จริงก่อน — เวอร์ชันนี้ใช้ client secret ตามข้อกำหนด

Backend ปฏิเสธการเริ่มโหมด production หากไม่มีการตั้งค่า HTTPS origin, proxy secret, storage หรือ M365 ที่จำเป็น และปฏิเสธ API หาก header ยืนยันตัวตนหรือ Origin ไม่ตรง ตั้ง proxy ไม่ให้บันทึก header ความลับ, request body หรือ response body ลง log จำกัด request body ไว้ไม่เกิน 128 KiB ที่ proxy ด้วย และตั้ง timeout ให้รองรับเวลาที่ backend รอ Microsoft (สูงสุดประมาณ 23 วินาทีสำหรับการขอ token และส่ง)

กติกาการป้องกันซ้ำและการจำกัดปริมาณ:

- API รับ JSON สูงสุด **128 KiB** ตรวจช่องข้อมูลบังคับ วันที่ ขนาดรายช่อง และปฏิเสธช่องที่ไม่รู้จัก จำกัด **10 คำขอต่อ 15 นาที** ต่อผู้ใช้ที่ผ่าน proxy (ต่อ IP แบบ loopback ในโหมดพัฒนา) ตัวนับนี้อยู่ในโปรเซส
- SQLite เก็บ hash ของรหัสคำขอและข้อมูลสำหรับตรวจซ้ำ สถานะ และเวลา **ไม่เก็บเนื้อหารายงานหรือ token** ใช้รหัสเดิมเมื่อกดลองใหม่ในหน้าเดิม และ deduplicate ข้อมูลเดียวกันของผู้ใช้เดียวกันภายใน 24 ชั่วโมง หากการเชื่อมต่อขาดหลังเริ่มเรียก `sendMail` จะเก็บสถานะไม่แน่ชัดและไม่ส่งซ้ำอัตโนมัติ ตรวจสอบปลายทางก่อนเริ่มคำขอใหม่
- แนะนำให้ deploy **หนึ่ง instance** พร้อมดิสก์ถาวร ถ้าจะเพิ่มหลาย instance ต้องออกแบบ rate limiting และ idempotency ที่ใช้ร่วมกันก่อน อย่าให้แต่ละ instance ใช้ฐาน SQLite คนละชุด

### ดูตัวอย่างหน้าเว็บบน Vercel

`server.js` export HTTP handler สำหรับ Vercel และเสิร์ฟเฉพาะไฟล์สาธารณะชุดเดียวกับเซิร์ฟเวอร์ Node.js โหมดนี้เปิดให้ **ดูตัวอย่างฟอร์มเท่านั้น** ปุ่มส่งจะถูกปิดและ `POST /api/reports` จะตอบ `503 PREVIEW_ONLY` โดยไม่เรียก Microsoft Graph ไม่ต้องตั้ง Client Secret สำหรับโหมดดูตัวอย่าง

สาเหตุที่ไม่เปิดส่งรายงานใน Vercel คือ Vercel Functions ไม่มีดิสก์ถาวรสำหรับ SQLite กันส่งซ้ำ หากต้องการให้ Vercel ส่งจริง ต้องย้ายสถานะกันส่งซ้ำและ rate limit ไปยังที่เก็บถาวรร่วมกัน และต่อ API เข้ากับการยืนยันตัวตนองค์กร อย่าชี้ SQLite ไปที่ `/tmp` เพื่อเปิดส่งจริง หรือปิดการยืนยันตัวตนเพื่อให้ Deploy ผ่าน การรัน `npm start` บนเครื่องหรือเซิร์ฟเวอร์องค์กรยังใช้ระบบส่งเดิมตามการตั้งค่าข้างต้น

## ทดสอบ

```powershell
npm test
```

ชุดทดสอบใช้ HTTP server ภายในเครื่องและจำลอง Microsoft Entra/Graph ทั้งหมด ไม่อ่าน `.env` จริงและไม่ส่งเมลออก ครอบคลุมการส่งที่กรอกครบ/ไม่ครบ, ข้อผิดพลาด auth และ secret หมดอายุ, permission denied, network error, duplicate ระหว่างส่งและหลัง restart, rate/body limits, production auth และการปิดไฟล์ภายในจากเว็บ

**การทดสอบปลายทางจริงทำเมื่อได้รับอนุญาตเท่านั้น:** ใช้ข้อมูลสมมติที่ระบุว่า `TEST` กดส่งครั้งเดียว ตรวจว่าเว็บตอบรับโดยไม่เปิด Outlook จากนั้นตรวจ Sent Items ของ `safety.report@tif.ac.th` และยืนยันว่าอีเมลเข้ากล่อง `SafetyCompliance@tif.ac.th` พร้อมตรวจหัวเรื่อง ฟิลด์ และเวลา Bangkok หากไม่ถึงให้ IT ตรวจ Message trace อย่าใช้รายงานเหตุการณ์หรือข้อมูลพนักงานจริงในการทดสอบ

`Google_Apps_Script_Code.js` เป็นโค้ดเดิมสำหรับอ้างอิง ไม่ถูกเรียกใช้หรือเสิร์ฟในเส้นทางปัจจุบัน

เอกสาร Microsoft: [Application RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac) · [Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0)
