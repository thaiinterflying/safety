# TIF Workplace Safety & Incident Report Form

แบบฟอร์ม Appendix A ของ Thai Inter Flying Co., Ltd. ส่งผ่าน Microsoft Graph จาก `safety.report@tif.ac.th` ไปยัง **`aaksarapak.han@tif.ac.th` และ `suvicha.boo@tif.ac.th`** ทั้งสองคนอยู่ใน To ไม่มี CC/BCC รายชื่อผู้รับกำหนดใน `reports.js` ไม่รับจากเบราว์เซอร์ และไม่ใช้ค่า `M365_RECIPIENT` เดิมแล้ว หาก `.env` หรือ `.env.example` ยังมีตัวแปรนี้ ไม่ต้องนำไปตั้งบนโฮสต์

## เปิดบนเครื่อง

ใช้ Node.js 24 ขึ้นไป แล้วรัน `npm ci` คัดลอก `.env.example` เป็น `.env` ถ้ายังไม่มี เก็บ `M365_TENANT_ID`, `M365_CLIENT_ID`, `M365_CLIENT_SECRET` (ค่า **Value**), `M365_SENDER=safety.report@tif.ac.th` และ `PORT=3000` ตามการตั้งค่าที่มี จากนั้นรัน `npm start` และเปิด `http://127.0.0.1:3000/` โหมดนี้ฟังบน loopback เท่านั้นและไม่ต้องตั้งค่าแอปล็อกอินสำหรับ GitHub Pages

ใช้แอปส่งเมลเดิมกับ Exchange Online **Application RBAC** ที่จำกัด `Application Mail.Send` ไว้ที่กล่องส่ง ไม่ต้องเพิ่มสิทธิ์ `Mail.Send` ทั้งองค์กรใน Entra `202` หมายถึง Graph รับคำขอแล้ว ไม่ใช่การยืนยันว่าทั้งสองกล่องได้รับอีเมล

## เปิดให้ส่งจาก GitHub Pages

ลิงก์หน้าเว็บคงเดิม: **https://thaiinterflying.github.io/safety/** GitHub Pages เสิร์ฟ HTML/CSS/JS เท่านั้น จึงต้องมี Node.js รัน API ที่ URL HTTPS แยกต่างหาก เช่น เซิร์ฟเวอร์ของ TIF หรือ Azure App Service แบบมีพื้นที่ดิสก์ถาวร ไม่ใช้ Vercel, FormSubmit หรือ `mailto:`

```text
GitHub Pages → ลงชื่อเข้าใช้ Entra ID → POST /api/reports บนโฮสต์ HTTPS → Microsoft Graph
```

การลงชื่อเข้ามีไว้ตรวจสิทธิ์ส่งแบบฟอร์ม ไม่ใช่ให้สิทธิ์ใช้กล่องเมลของผู้กรอก Microsoft Graph ยังส่งจากกล่องงานระบบเดิม

### 1. ตั้งสิทธิ์ใน Entra ID

ใช้ tenant เดียวกับแอปส่งเมล และสร้าง App Registration แบบ **Single tenant** แยกสองแอป ไม่ต้องเพิ่ม client secret หรือ `Mail.Send` ให้สองแอปนี้:

1. **TIF Safety Reporting API:** ใน **Expose an API** ตั้ง Application ID URI เป็น `api://<API application client ID>` แล้วเพิ่ม delegated scope `Reports.Submit` ตั้ง **Who can consent** เป็น **Admins only** ใน Manifest ตั้ง `api.requestedAccessTokenVersion` เป็น `2` เพื่อให้ API ได้ access token รุ่น v2 จด Client ID นี้เป็น `PAGES_AUTH_API_ID`
2. ที่ API app ไปที่ **App roles** สร้าง role **Value: `Safety.Reporter`**, **Allowed member types: Users/Groups** จากนั้นไปที่ **Enterprise applications → API app → Users and groups** มอบ role ให้บัญชี/กลุ่ม TIF ที่อนุญาต และตั้ง **Assignment required? → Yes** ที่ **Properties**
3. **TIF Safety Reporting Pages:** ใน **Authentication → Add a platform → Single-page application** ลงทะเบียน Redirect URI นี้แบบตรงตัว แล้วจด Client ID เป็น `PAGES_AUTH_CLIENT_ID`:

   ```text
   https://thaiinterflying.github.io/safety/auth-callback.html
   ```

4. ที่ Pages app ไปที่ **API permissions → Add a permission → My APIs → TIF Safety Reporting API → Delegated permissions** เลือก `Reports.Submit` และให้ IT กด Grant admin consent สำหรับ TIF ตามนโยบายองค์กร ไม่เปิด implicit grant แอปใช้ MSAL และ Authorization Code + PKCE

API ตรวจลายเซ็น, issuer, tenant, audience, client ID ของ SPA, scope และ role จาก Microsoft Entra access token ไม่เชื่ออีเมล ชื่อผู้กรอก หรือ header ยืนยันตัวตนที่เบราว์เซอร์อ้างขึ้นเอง

### 2. รัน Backend บน HTTPS

ใช้ Node.js 24, `npm ci --omit=dev`, แล้วรัน `npm start` เป็นบริการบนโฮสต์ที่ TIF อนุมัติ ตั้ง Environment Variables ฝั่งโฮสต์เท่านั้น:

| ตัวแปร | ค่า |
|---|---|
| `NODE_ENV` | `production` |
| `REPORTS_PAGES_ENABLED` | `true` |
| `REPORTS_ORIGIN` | URL **Backend** แบบ HTTPS เช่น `https://safety-api.example` ไม่มี path หรือ `/` ปิดท้าย |
| `REPORTS_DATA_DIR` | path แบบ absolute บนดิสก์ถาวรและจำกัดสิทธิ์ เช่น `/home/tif-safety-data` บนโฮสต์ Linux ที่ตั้งให้ persist |
| `M365_TENANT_ID`, `M365_CLIENT_ID`, `M365_CLIENT_SECRET`, `M365_SENDER` | จากแอป **ส่งเมลเดิม** Secret เก็บในระบบจัดการความลับของโฮสต์ |
| `PAGES_AUTH_CLIENT_ID` | Client ID ของ Pages SPA app |
| `PAGES_AUTH_API_ID` | Client ID ของ API app |

ใช้หนึ่ง instance พร้อมดิสก์ถาวรสำหรับ SQLite และเปิด HTTPS ที่ reverse proxy ของโฮสต์ ค่า `HOST` เริ่มต้นคือ `127.0.0.1`; ถ้าโฮสต์เป็น container ที่ต้องรับผ่าน interface อื่น ให้กำหนด `HOST=0.0.0.0` บนเครือข่ายภายในและอย่าเปิดพอร์ต Node.js ออกสาธารณะโดยตรง ใช้พอร์ตที่โฮสต์กำหนดหรือ `3000` ตามเดิม Proxy ต้องส่งต่อ `Authorization` และ `Origin` และอนุญาตให้ `OPTIONS /api/reports` ถึงแอปโดยไม่บังคับส่ง token ที่ preflight อย่าเก็บ request body หรือ authorization header ใน logs

โหมด Pages ไม่ต้องใช้ `REPORTS_PROXY_SECRET` API ให้สิทธิ์ CORS เฉพาะ origin `https://thaiinterflying.github.io` (มาตรฐาน Origin ไม่มี path `/safety/`) และใช้ bearer token ไม่ใช้ cookie ข้ามเว็บไซต์ ควรให้ IT ควบคุมผู้ที่เผยแพร่เว็บอื่นภายใต้ origin GitHub Pages เดียวกัน เนื่องจากหน้าเหล่านั้นอยู่ในขอบเขต origin เดียวกันของเบราว์เซอร์

### 3. Deploy หน้าเว็บจาก GitHub

1. ใน repo `thaiinterflying/safety` ไปที่ **Settings → Secrets and variables → Actions → Variables** เพิ่มตัวแปรสาธารณะสี่ตัวนี้ (ไม่ใช่ Client Secret):

   | Repository variable | ค่า |
   |---|---|
   | `REPORTS_API_ORIGIN` | ค่าเดียวกับ `REPORTS_ORIGIN` ของ Backend |
   | `M365_TENANT_ID` | Directory/tenant ID ของ TIF |
   | `PAGES_AUTH_CLIENT_ID` | Client ID ของ Pages SPA |
   | `PAGES_AUTH_API_ID` | Client ID ของ API |

2. ที่ **Settings → Pages → Build and deployment → Source** เลือก **GitHub Actions** เมื่อ push โค้ดนี้เข้า `main` หรือ Run workflow `Deploy safety form to GitHub Pages` ระบบจะรันเทสต์และ build `dist/` แล้วเผยแพร่เฉพาะไฟล์สาธารณะ ไม่เผยแพร่ `.env`, `server.js`, ชุดทดสอบ หรือ Node dependencies
3. ตรวจว่า workflow สำเร็จแล้วเปิด URL เดิม ลองลงชื่อเข้าใช้ด้วยบัญชี TIF ที่ได้รับ `Safety.Reporter` เบราว์เซอร์ต้องอนุญาต popup สำหรับเข้าสู่ระบบครั้งแรก หากระบบไม่อนุญาตบัญชีหรือปิด popup จะยังเก็บข้อมูลในฟอร์มและให้กดส่งใหม่ได้ ไม่มีการเปิด Outlook

อย่าใส่ Client Secret, token หรือ `.env` ใน GitHub Actions Variables หรือใน repository หากเลิกใช้ Vercel แล้ว สามารถยกเลิก Git integration ของโปรเจกต์ Vercel เดิมได้จาก Dashboard เพื่อไม่ให้มัน redeploy เมื่อ push ขึ้น GitHub

## ความปลอดภัยและทดสอบ

- API รับ JSON ไม่เกิน 128 KiB, ตรวจช่องบังคับและ escape HTML ก่อนส่ง รายงานกำหนดเวลา Bangkok และเก็บสำเนาใน Sent Items ไม่บันทึกเนื้อหาหรือ credential ใน Log
- SQLite เก็บ hash/สถานะ/เวลาเพื่อป้องกันส่งซ้ำภายใน 24 ชม. จำกัด 10 คำขอต่อบัญชีต่อ 15 นาทีบนหนึ่ง instance หาก `sendMail` อาจรับคำขอไปแล้ว ระบบจะไม่ส่งซ้ำเอง ให้ตรวจ Sent Items ก่อนเริ่มรายงานใหม่
- `npm test` ใช้ Graph จำลองและ JWT ที่เซ็นด้วยกุญแจทดสอบในเครื่อง ไม่อ่าน `.env` จริงหรือส่งอีเมล ทดสอบ To ทั้งสองคน, CORS, การตรวจสิทธิ์ และรายการไฟล์ที่ build เผยแพร่
- **ทดสอบส่งจริงเมื่อได้รับอนุญาตเท่านั้น** ใช้ข้อมูลสมมติระบุ `TEST` และตรวจ Sent Items กับกล่องของผู้รับทั้งสองคน หากไม่พบ ให้ IT ตรวจ Message trace และสิทธิ์ Application RBAC

`Google_Apps_Script_Code.js` เป็นโค้ดเดิมสำหรับอ้างอิง ไม่ถูกเรียกใช้ในระบบส่งปัจจุบัน

เอกสาร: [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) · [MSAL redirect bridge](https://learn.microsoft.com/en-us/entra/msal/javascript/browser/redirect-bridge) · [Microsoft Entra app roles](https://learn.microsoft.com/en-us/entra/identity-platform/howto-add-app-roles-in-apps) · [Exchange Application RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac)
