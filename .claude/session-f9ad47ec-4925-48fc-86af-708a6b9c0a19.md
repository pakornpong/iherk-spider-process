# Claude Session f9ad47ec-4925-48fc-86af-708a6b9c0a19
Date: Mon Nov 23 14:05:41 +07 2026

## Final Commands

_The minimal commands this session needed (failed attempts & inspection removed):_

```bash
sed -i '' 's/, .fullSizeContentView\]/]/' macos/SpiderProcess.swift && grep -n "styleMask" macos/SpiderProcess.swift
chmod +x macos/build-app.sh && echo "dist/" >> .gitignore && macos/build-app.sh 2>&1 | tail -20
python3 - <<'EOF'
p='src/server.ts'
s=open(p).read()
s=s.replace('''// .env sits next to package.json; without one everything falls back to defaults
try { process.loadEnvFile(); } catch { /* no .env, that is fine */ }
''','''// .env sits next to package.json; without one everything falls back to defaults.
// The Mac app's profiles set SPIDER_NO_ENV_FILE=1 and pass every setting
// themselves, so a "personal" profile never picks up the work DATABASE_URL.
if (!process.env.SPIDER_NO_ENV_FILE) {
  try { process.loadEnvFile(); } catch { /* no .env, that is fine */ }
}
''')
s=s.replace('const DATA = join(ROOT, "data");','// Per-profile data folder (JSON boards, and what a fresh database is seeded from).\nconst DATA = process.env.SPIDER_DATA_DIR ? resolvePath(process.env.SPIDER_DATA_DIR) : join(ROOT, "data");')
open(p,'w').write(s)
EOF
p='src/shared/types.ts'
s=s.replace('''  claude: boolean;
  model: string;
}''','''  claude: boolean;
  /** Where boards are kept: "postgres" or "files" (empty while still starting). */
  storage?: "postgres" | "files" | "";
}''',1)
s=s.replace('''        model: CLAUDE_MODEL || "(ค่าเริ่มต้นของ claude CLI)",
      } satisfies HealthResponse);''','''        model: CLAUDE_MODEL || "(ค่าเริ่มต้นของ claude CLI)",
        storage: !store ? "" : store.describe().startsWith("PostgreSQL") ? "postgres" : "files",
      } satisfies HealthResponse);''')
s=s.replace('''    console.error("    ใช้ไฟล์ใน data/boards/ แทนไปก่อน แก้ DATABASE_URL ใน .env แล้วรันใหม่");''','''    console.error(`    ใช้ไฟล์ใน ${DATA}/boards/ แทนไปก่อน แก้ DATABASE_URL แล้วรันใหม่`);''')
npm run -s typecheck && echo TYPES_OK
p='macos/SpiderProcess.swift'
s=s.replace('''    webView.loadHTMLString("", baseURL: nil)
''','''    webView.loadHTMLString("", baseURL: nil)
    menuNeedsUpdate(profileMenu) // so ⌘1…⌘9 work before the menu is first opened
macos/build-app.sh 2>&1 | tail -5
S="$HOME/Library/Application Support/Spider Process"; ls "$S" 2>/dev/null; mkdir -p "$S" && cat > "$S/profiles.json" <<'EOF'
{"last":"ptest","profiles":[{"id":"default","name":"ค่าเริ่มต้น (.env)","databaseUrl":"","port":4300},{"id":"ptest","name":"ทดสอบ","databaseUrl":"","port":4130}]}
rm -f /private/tmp/claude-501/-Users-dev3--claude-spares-spare-9CUzLt/f9ad47ec-4925-48fc-86af-708a6b9c0a19/scratchpad/*.png; osascript -e 'tell application "Spider Process" to quit'; sleep 2; echo "after quit 4130:"; lsof -nP -iTCP:4130 -sTCP:LISTEN || echo free; S="$HOME/Library/Application Support/Spider Process"; rm -rf "$S/profiles/ptest"; printf '{"last":"default","profiles":[]}' > "$S/profiles.json"; open "dist/Spider Process.app"; sleep 4; cat "$S/profiles.json"; echo; lsof -nP -iTCP:4300 -sTCP:LISTEN | tail -1; pgrep -fl "src/server.ts"; osascript -e 'tell application "Spider Process" to quit'; sleep 1; pm2 jlist | grep -o '"name":"spider-process"[^}]*' | head -c 0; pm2 describe spider-process | grep status
rm -rf "$HOME/Applications/Spider Process.app" && cp -R "dist/Spider Process.app" "$HOME/Applications/" && ls -d "$HOME/Applications/Spider Process.app" && python3 - <<'EOF'
import re,datetime
p='/Users/dev3/Documents/Github/MSV-Brain/memory/operations/port-registry.md'
row='| 4130–4139 | iherk-spider-process — โปรไฟล์เพิ่มเติมของแอป Mac `Spider Process.app` (`macos/`) แต่ละโปรไฟล์ (ฐานข้อมูลคนละลูก เช่น ส่วนตัว/ที่ทำงาน) รัน `node src/server.ts` ของตัวเองบน 127.0.0.1 port ละอัน แอปเริ่มเองตอนเปิดโปรไฟล์และปิดตอนสลับ/ออก; โปรไฟล์ค่าเริ่มต้นยังใช้ 4300 | เพิ่ม 2026-11-23 |\n'
anchor=s.index('| 4300 | iherk-spider-process')
s=s[:anchor]+row+s[anchor:]
s=s.replace('3100–3199, 4101–4199,','3100–3199, 4101–4129, 4140–4199,')
p='README.md'
sec='''### แอป Mac (`Spider Process.app`)
```bash
macos/build-app.sh --install
```
ได้แอปที่ `dist/Spider Process.app` และก๊อปไปไว้ที่ `~/Applications` ด้วย เปิดจาก Launchpad/Spotlight ได้เลย
ตัวแอปเป็นหน้าต่าง WebKit ธรรมดา (Swift ไฟล์เดียว ไม่ใช้ Electron) ที่ชี้มายังเซิร์ฟเวอร์ตัวเดิม
แอปจำ path ของโฟลเดอร์นี้และ `node` ที่ใช้ตอน build ไว้ ย้ายโฟลเดอร์หรือเปลี่ยน node ต้อง build ใหม่
**โปรไฟล์** (เมนู โปรไฟล์ ⌘1…⌘9) — หนึ่งโปรไฟล์ต่อหนึ่งฐานข้อมูล เช่น ส่วนตัว / ที่ทำงาน
| โปรไฟล์ | port | ค่าตั้ง | เซิร์ฟเวอร์ |
|---|---|---|---|
| ค่าเริ่มต้น (.env) | 4300 | `.env` ของโฟลเดอร์นี้ | ใช้ตัว PM2 ถ้ารันอยู่ ถ้าไม่มีแอปเปิดเอง (log: `logs/app.log`) |
| ที่เพิ่มเอง | 4130–4139 (ต่อโปรไฟล์) | ชื่อ + `DATABASE_URL` ที่กรอกในแอป ไม่อ่าน `.env` | แอปเปิดเองตอนเลือก ปิดเมื่อสลับหรือออก |
- ตั้งค่าเก็บที่ `~/Library/Application Support/Spider Process/profiles.json` (สิทธิ์ 600 เพราะมีรหัสผ่านใน URL)
- `DATABASE_URL` ว่าง = เก็บเป็นไฟล์ใน `…/profiles/<id>/data/boards/` แยกกันต่อโปรไฟล์
- ฐานข้อมูลใหม่ของโปรไฟล์จะไม่ถูก seed ด้วยผังใน `data/` ของโปรเจค ผังงานกับผังส่วนตัวจึงไม่ปนกัน
- ชื่อผู้ใช้ ธีม และโปรเจคล่าสุดจำแยกต่อโปรไฟล์ (คนละ port = คนละ localStorage)
- ฝั่งเซิร์ฟเวอร์รับ env `SPIDER_NO_ENV_FILE=1` (ไม่อ่าน `.env`) และ `SPIDER_DATA_DIR` (โฟลเดอร์ data) เพื่อรองรับเรื่องนี้
'''
anchor='## โครงไฟล์'
s=s.replace(anchor, sec+anchor,1)
s=s.replace('build.ts              bundle','macos/                แอป Mac: SpiderProcess.swift, make-icon.swift, build-app.sh\nbuild.ts              bundle',1)
git status --short
```


## USER

แปลงให้เป็นแอพที่เปิดใน mac ได้

## ASSISTANT

กำลังเขียนสคริปต์ build และไอคอนของแอปอยู่

## ASSISTANT

Now a README section.

## ASSISTANT

ตอนนี้ **Spider Process เป็นแอป Mac แล้ว** และติดตั้งไว้ที่ `~/Applications/Spider Process.app` เปิดจาก Spotlight หรือ Launchpad ได้เลย มีเมนู **โปรไฟล์** สำหรับแยกฐานข้อมูลส่วนตัวกับที่ทำงานตามที่ขอมาระหว่างทางด้วย

**ตัวแอป**
- ใช้ WebKit ของ macOS เอง ไม่ใช่ Electron โค้ดเป็น Swift ไฟล์เดียวที่ [macos/SpiderProcess.swift](macos/SpiderProcess.swift)
- build ใหม่ด้วยคำสั่งนี้ (แอปจำ path ของโฟลเดอร์โปรเจกต์และ node ไว้ ถ้าย้ายโฟลเดอร์ต้อง build ใหม่):
```bash
macos/build-app.sh --install
```
- ⌘C, ⌘V, ⌘Z, กล่อง prompt ตอนตั้งชื่อ และการเปิดลิงก์ออกไปที่ browser ใช้ได้ตามปกติ

**โปรไฟล์** (เมนู โปรไฟล์ แล้วเลือก "เพิ่มโปรไฟล์…" กรอกชื่อกับ `DATABASE_URL`)

| โปรไฟล์ | port | อ่านค่าจาก | เซิร์ฟเวอร์ |
|---|---|---|---|
| ค่าเริ่มต้น (.env) | 4300 | `.env` ของโปรเจกต์ | ใช้ตัว PM2 ที่รันอยู่ ถ้าไม่มีแอปจะเปิดเอง |
| ที่เพิ่มเอง เช่น ส่วนตัว | 4130–4139 | ค่าที่กรอกในแอป ไม่อ่าน `.env` | แอปเปิดเองตอนเลือก และปิดเมื่อสลับโปรไฟล์หรือออกจากแอป |

- สลับโปรไฟล์ได้ด้วย ⌘1…⌘9 ชื่อโปรไฟล์ที่เปิดอยู่จะขึ้นบน title bar
- ถ้าปล่อย `DATABASE_URL` ว่าง ข้อมูลจะเก็บเป็นไฟล์แยกโฟลเดอร์ต่อโปรไฟล์ ฐานข้อมูลใหม่จะเริ่มว่าง ไม่ดึงผังงานของที่ทำงานมาปน
- ค่าทั้งหมดเก็บที่ `~/Library/Application Support/Spider Process/profiles.json` ตั้งสิทธิ์ไฟล์เป็น 600 เพราะใน URL มีรหัสผ่าน
- ถ้าต่อฐานข้อมูลไม่ได้ แอปจะเตือน และใช้ไฟล์ในเครื่องแทนไปก่อน

**สิ่งที่แก้ในโปรเจกต์:** เซิร์ฟเวอร์รับ env ใหม่ 2 ตัวคือ `SPIDER_NO_ENV_FILE` และ `SPIDER_DATA_DIR` และ `/api/health` บอกด้วยว่าตอนนี้เก็บข้อมูลแบบไหน เพิ่มหัวข้อนี้ใน README แล้ว และจองช่วง port 4130–4139 ในทะเบียน port เรียบร้อย

**ทดสอบแล้ว:**
- โปรไฟล์แบบเก็บไฟล์เปิดได้ที่ port 4130 และมีผังว่าง แยกจากของเดิม
- ปิดแอปแล้วเซิร์ฟเวอร์ของโปรไฟล์นั้นหยุดตาม
- โปรไฟล์ค่าเริ่มต้นใช้เซิร์ฟเวอร์ PM2 ตัวเดิม และ PM2 ยังทำงานอยู่หลังปิดแอป

**ยังไม่ได้ทำ:**
- ยังไม่ได้ลองกับ Postgres ลูกที่สองจริง
- ยังไม่ได้ restart PM2 เลยยังไม่เห็นค่าใหม่ใน `/api/health` แต่ไม่กระทบการใช้งาน

ให้ commit และ push เลยไหม หรือรอก่อน?
