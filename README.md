<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo-light.svg" width="88" alt="Spider Process">
</picture>

# Spider Process

**ผังกระบวนการทำงาน A → B → C ที่แตกกิ่งออกเป็นใยได้**<br>
คนลากแก้เองได้ · สั่ง AI ให้เพิ่มหรือแก้จุดได้ · หลายคนแก้ผังเดียวกันพร้อมกันได้

<p>
  <img alt="Node 22.6+" src="https://img.shields.io/badge/node-%E2%89%A522.6-111?logo=nodedotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-100%25-111?logo=typescript&logoColor=white">
  <img alt="Claude CLI" src="https://img.shields.io/badge/AI-claude%20CLI-111?logo=anthropic&logoColor=white">
  <img alt="PostgreSQL optional" src="https://img.shields.io/badge/PostgreSQL-optional-111?logo=postgresql&logoColor=white">
  <img alt="Runtime deps" src="https://img.shields.io/badge/runtime%20deps-pg%20only-111">
</p>

<a href="#-เริ่มใช้งาน">เริ่มใช้งาน</a> ·
<a href="#-แอป-mac">แอป Mac</a> ·
<a href="#-ai-ทำงานยังไง">AI ทำงานยังไง</a> ·
<a href="#-แก้พร้อมกันหลายคน">แก้พร้อมกันหลายคน</a> ·
<a href="#-ให้-ai-ตัวอื่นใช้ผัง-skill">Skill</a> ·
<a href="#-ตั้งค่า">ตั้งค่า</a>

<br><br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="หน้าจอ Spider Process: แผงสั่งงาน AI ทางซ้าย ผังกระบวนการตรงกลาง รายละเอียดจุดทางขวา" width="100%">
</picture>

</div>

<br>

## ✨ ทำอะไรได้บ้าง

<table>
<tr>
<td width="50%" valign="top">

### 🕸️ ผังที่แตกกิ่งได้
งานเดินจากซ้ายไปขวา แยกทาง รวมทาง มีจุดตัดสินใจ "ผ่าน / ไม่ผ่าน"
ซ้อนผังย่อยในกล่องแล้วเจาะลงไปดูได้ ทุกจุดมีสถานะ ผู้รับผิดชอบ และบันทึก

</td>
<td width="50%" valign="top">

### 🤖 สั่ง AI เป็นภาษาไทย
"แตกขั้นตอน Backend ออกเป็น 3 ขั้นย่อย" แล้ว Claude แก้ผังให้ตรงนั้นเลย
ทุกการแก้ของ AI กด **เลิกทำ** ย้อนได้ทั้งชุด

</td>
</tr>
<tr>
<td valign="top">

### 👥 แก้พร้อมกันหลายคน
เห็นว่าใครเปิดอยู่ ใครเลือกจุดไหน รวมงานระดับฟิลด์อัตโนมัติ
คนหนึ่งย้ายจุด อีกคนเปลี่ยนชื่อ ได้ทั้งคู่ ไม่มีใครทับใคร

</td>
<td valign="top">

### 📦 ไฟล์เดียว เปิดได้ทุกที่
หน้าเว็บ build ออกมาเป็น HTML ไฟล์เดียว ใช้ได้ทั้งผ่านเซิร์ฟเวอร์,
เป็น artifact บน claude.ai, เปิดตรง ๆ ด้วย `file://`
หรือเป็นแอป Mac ที่แยกโปรไฟล์ งาน / ส่วนตัว ได้

</td>
</tr>
<tr>
<td valign="top">

### 🗄️ เก็บที่ไหนก็ได้
มี `DATABASE_URL` ก็เก็บใน PostgreSQL ไม่มีก็เป็นไฟล์ JSON
ต่อฐานข้อมูลไม่ได้ก็ไม่ล้ม แค่เตือนแล้วใช้ไฟล์ต่อ

</td>
<td valign="top">

### 🧩 ให้ AI ตัวอื่นแก้ผังได้
มี skill + CLI ให้ agent อื่นอ่านและแก้ผังผ่าน API
ด้วยกติกาเดียวกับหน้าเว็บ

</td>
</tr>
</table>

<br>

## 🚀 เริ่มใช้งาน

> [!NOTE]
> ต้องใช้ **Node 22.6 ขึ้นไป** (รัน TypeScript ได้ตรง ๆ) และถ้าอยากใช้ AI ต้องมี [`claude` CLI](https://claude.com/claude-code) ที่ล็อกอินไว้แล้ว

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run dev
```

แล้วเปิด **<http://localhost:4300>**

`.env` ไม่มีก็รันได้ ถ้าไม่มีจะเก็บข้อมูลเป็นไฟล์ JSON แทนฐานข้อมูล
ส่วนพอร์ต 4300 จองไว้ในทะเบียนของ `iherk-hub` แล้ว (`content/ports.json`)

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run dev` | build หน้าเว็บแล้วรันเซิร์ฟเวอร์ |
| `npm start` | รันเซิร์ฟเวอร์อย่างเดียว (ใช้ `public/index.html` ที่ build ไว้) |
| `npm run build` | build หน้าเว็บอย่างเดียว |
| `npm run typecheck` | `tsc --noEmit` |

### รันค้างไว้ด้วย PM2

```bash
pm2 start ecosystem.config.cjs
```

- log อยู่ที่ `logs/` ดูด้วย `pm2 logs spider-process`
- แก้หน้าเว็บ → `npm run build` อย่างเดียวพอ เซิร์ฟเวอร์อ่าน `public/index.html` ใหม่ทุกครั้ง
- แก้ฝั่งเซิร์ฟเวอร์หรือ `.env` → `pm2 restart spider-process`

> [!WARNING]
> ถ้ารันด้วย PM2 อยู่ อย่าเปิด `npm run dev` ซ้อน เพราะจะชนพอร์ต 4300

<br>

## 🍎 แอป Mac

```bash
macos/build-app.sh --install
```

ได้ **`dist/Spider Process.app`** และก๊อปไปไว้ที่ `~/Applications` ด้วย เปิดจาก Launchpad หรือ Spotlight ได้เลย
(ไม่ใส่ `--install` จะ build ไว้ที่ `dist/` อย่างเดียว)

- ตัวแอปเป็นหน้าต่าง WebKit ธรรมดา เขียนด้วย Swift ไฟล์เดียว **ไม่ใช้ Electron** และชี้มายังเซิร์ฟเวอร์ตัวเดิม
- แอปจำ path ของโฟลเดอร์นี้และ `node` ที่ใช้ตอน build ไว้ ย้ายโฟลเดอร์หรือเปลี่ยน node ต้อง build ใหม่

### โปรไฟล์

เมนู **โปรไฟล์** (<kbd>⌘1</kbd> … <kbd>⌘9</kbd>) หนึ่งโปรไฟล์ต่อหนึ่งฐานข้อมูล เช่น ส่วนตัว / ที่ทำงาน

| โปรไฟล์ | port | ค่าตั้ง | เซิร์ฟเวอร์ |
|---|---|---|---|
| **ค่าเริ่มต้น** (.env) | `4300` | `.env` ของโฟลเดอร์นี้ | ใช้ตัว PM2 ถ้ารันอยู่ ถ้าไม่มีแอปเปิดเอง (log: `logs/app.log`) |
| **ที่เพิ่มเอง** | `4130`–`4139` (ต่อโปรไฟล์) | ชื่อ + `DATABASE_URL` ที่กรอกในแอป ไม่อ่าน `.env` | แอปเปิดเองตอนเลือก ปิดเมื่อสลับหรือออก |

- ตั้งค่าเก็บที่ `~/Library/Application Support/Spider Process/profiles.json`
- `DATABASE_URL` ว่าง = เก็บเป็นไฟล์ใน `…/profiles/<id>/data/boards/` แยกกันต่อโปรไฟล์
- ฐานข้อมูลใหม่ของโปรไฟล์ **ไม่ถูก seed** ด้วยผังใน `data/` ของโปรเจค ผังงานกับผังส่วนตัวจึงไม่ปนกัน
- ชื่อผู้ใช้ ธีม และโปรเจคล่าสุดจำแยกต่อโปรไฟล์ (คนละ port = คนละ localStorage)

> [!CAUTION]
> `profiles.json` มีรหัสผ่านฐานข้อมูลอยู่ใน `DATABASE_URL` แอปจึงตั้งสิทธิ์ไฟล์เป็น `600` อย่าแชร์ไฟล์นี้ให้ใคร

<br>

## 🏗️ ภาพรวมระบบ

```mermaid
flowchart LR
    subgraph Browser["🖥️ เบราว์เซอร์ (public/index.html)"]
        UI["canvas · inspector · undo"]
    end

    subgraph Server["⚙️ src/server.ts"]
        API["/api/graph<br>/api/graph/patch"]
        SSE["/api/events<br>(SSE)"]
        AI["/api/ai"]
    end

    subgraph Store["🗄️ src/db.ts"]
        PG[("PostgreSQL<br>ตาราง boards")]
        FS[("data/boards/*.json")]
    end

    CLI["🤖 claude CLI"]
    Agent["🧩 AI agent อื่น<br>(skill)"]

    UI -- "patch ระดับฟิลด์" --> API
    SSE -- "ผังเปลี่ยน · ใครเปิดอยู่" --> UI
    UI -- "คำสั่งภาษาไทย + ผัง" --> AI
    AI -- "claude -p" --> CLI
    CLI -- "{ message, ops }" --> AI
    API --> PG
    API -. "ไม่มี DATABASE_URL" .-> FS
    Agent -- "spider.mjs" --> API
```

### โครงไฟล์

```
src/
├── shared/
│   ├── types.ts        โมเดลข้อมูลกลาง เซิร์ฟเวอร์กับหน้าเว็บใช้ type ชุดเดียวกัน
│   └── merge.ts        diff / patch ระดับฟิลด์ ใช้รวมงานของหลายคน (ใช้ทั้งสองฝั่ง)
├── server.ts           เสิร์ฟไฟล์ + /api/ai + /api/graph + /api/boards + /api/events
├── db.ts               ชั้นเก็บข้อมูล: PostgreSQL หรือไฟล์ JSON หลังหน้าตาเดียวกัน
├── app/main.ts         ตัวแอปทั้งหมด (canvas, inspector, undo, ที่เก็บข้อมูล)
└── index.html          เทมเพลต markup + CSS พร้อมช่อง <!--APP_SCRIPT-->
macos/                  แอป Mac: SpiderProcess.swift, make-icon.swift, build-app.sh
build.ts                bundle main.ts ด้วย esbuild แล้ว inline กลับเข้าเทมเพลต
public/index.html       ผลลัพธ์จาก build (ไฟล์เดียวจบ ไม่ต้องแก้มือ)
data/boards/<id>.json   หนึ่งไฟล์ต่อหนึ่งโปรเจค สลับได้จากแถบเครื่องมือ
data/graph.json         ผังเดิมสมัยมีผังเดียว ถูกย้ายเข้า data/boards/ อัตโนมัติ (เก็บไว้เป็นสำรอง)
skills/spider-process/  skill ให้ AI agent อื่นอ่านและแก้ผัง
```

| | ต้อง build ไหม | เพราะ |
|---|---|---|
| **เซิร์ฟเวอร์** | ❌ ไม่ต้อง | Node 22.6+ ตัด type ออกให้เอง `node src/server.ts` รันได้เลย และตอนรันจริงใช้ dependency แค่ `pg` |
| **หน้าเว็บ** | ✅ ต้อง | ตั้งใจให้ออกมาเป็น HTML ไฟล์เดียว ซึ่งเป็นเงื่อนไขของการเผยแพร่เป็น artifact บน claude.ai และของการเปิดด้วย `file://` |

<br>

## 🤖 AI ทำงานยังไง

```mermaid
sequenceDiagram
    autonumber
    actor U as คุณ
    participant W as หน้าเว็บ
    participant S as server.ts
    participant C as claude CLI

    U->>W: "แตกขั้นตอน Backend เป็น 3 ขั้นย่อย"
    W->>S: POST /api/ai (คำสั่ง + ผังปัจจุบัน)
    S->>C: claude -p (prompt) --output-format json
    C-->>S: { message, ops: [...] }
    S-->>W: ส่งต่อ
    W->>W: applyOps() ตรวจทุกฟิลด์แล้วแก้ผัง
    W-->>U: ผังใหม่ + ปุ่ม "เลิกทำ" ย้อนได้ทั้งชุด
```

เซิร์ฟเวอร์เรียก `claude` CLI แบบ non-interactive และปิดเครื่องมือที่แก้ไฟล์หรือรันคำสั่งทั้งหมด

```bash
claude -p "<prompt>" --output-format json --disallowed-tools "Bash Edit Write ..."
```

- **ไม่ต้องมี `ANTHROPIC_API_KEY`** ใช้สิทธิ์ที่ CLI ล็อกอินไว้
- `ops` คือรายการคำสั่งแก้ผัง ดู type `Op` ใน [`src/shared/types.ts`](src/shared/types.ts)

  | op | ทำอะไร |
  |---|---|
  | `add_node` | เพิ่มจุด |
  | `update_node` | แก้จุด |
  | `delete_node` | ลบจุด |
  | `connect` / `disconnect` | ต่อ / ตัดเส้น |
  | `set_goal` | ตั้งเป้าหมายของผัง |

- **ทุกฟิลด์ที่ได้จาก Claude ถือว่าเชื่อไม่ได้** `applyOps` จึงตัดความยาว ใส่ค่า default และข้าม op ที่อ้าง id ไม่เจอ

> [!TIP]
> เจอ `Failed to authenticate: OAuth session expired and could not be refreshed`?
> แปลว่า `claude` ล็อกอินค้างไว้นานจนหมดอายุ รัน `claude` แล้วสั่ง `/login` ใหม่

<br>

## 👥 แก้พร้อมกันหลายคน

ใช้ได้เมื่อเปิดผ่านเซิร์ฟเวอร์ (`npm run dev` หรือ PM2) ทุกคนเปิด URL เดียวกัน เช่น
`http://<IP เครื่องเซิร์ฟเวอร์>:4300`

> [!IMPORTANT]
> ต้องตั้ง `SPIDER_HOST=0.0.0.0` ใน `.env` คนในวงแลนถึงจะเข้าได้

| | |
|---|---|
| 💾 **บันทึกเฉพาะที่เปลี่ยน** | ส่ง patch ระดับฟิลด์ (`POST /api/graph/patch`) เทียบกับฉบับล่าสุดจากเซิร์ฟเวอร์ เซิร์ฟเวอร์ซ้อนบนฉบับใหม่สุดทีละคำขอ (lock ต่อโปรเจค) แล้วตอบผังที่รวมแล้วกลับมา ชนกันจริงเฉพาะเมื่อแก้ *ฟิลด์เดียวกันของจุดเดียวกัน* ซึ่งคนที่บันทึกทีหลังชนะ |
| 🗑️ **ลบชนะแก้** | จุดที่ถูกลบแล้ว การแก้ที่มาทีหลังถูกทิ้ง เส้นที่ปลายหายก็ถูกลบตาม ส่วนจุดที่มีคนเพิ่มเข้าไปในกล่องที่อีกคนลบ จะถูกยกขึ้นชั้นบนสุดแทนที่จะหาย |
| ⚡ **เห็นทันที** | `GET /api/events` (Server-Sent Events) บอก "ผังเปลี่ยนแล้ว" กับ "ใครเปิดอยู่บ้าง" ถ้าหลุดจะ poll ทุก 3 วินาทีจนต่อได้ใหม่ |
| ✍️ **งานที่พิมพ์ค้างไม่หาย** | การแก้ของคนอื่นที่เข้ามาระหว่างที่เรายังไม่บันทึก ถูกรวมโดยเอางานของเราซ้อนทับกลับไป ช่องที่กำลังพิมพ์จะไม่ถูกรีเฟรชทับ |
| ↩️ **เลิกทำเฉพาะของตัวเอง** | "เลิกทำ" ย้อนแค่สิ่งที่เราทำ ไม่ย้อนงานคนอื่น |
| 👀 **เห็นกันและกัน** | วงกลมชื่อบนแถบบนคือคนที่เปิดผังนี้อยู่ (คลิกวงของตัวเองเพื่อเปลี่ยนชื่อ) จุดที่คนอื่นเลือกอยู่มีกรอบเส้นประสีของคนนั้นพร้อมชื่อ |

<details>
<summary><b>รายละเอียดเชิงเทคนิค: <code>rev</code>, <code>base</code> และข้อจำกัด</b></summary>

<br>

- ทุกการเขียนเพิ่มเลข `rev` ของโปรเจค (คอลัมน์ `rev` ในตาราง `boards` ถูกเพิ่มให้เองตอนเปิดเซิร์ฟเวอร์)
- `PUT /api/graph` แบบส่งทั้งผังยังใช้ได้ ถ้าใส่ `base` (rev ที่อ่านมา) เซิร์ฟเวอร์จะรวมให้แบบเดียวกัน ซึ่ง skill ใช้วิธีนี้
- ถ้า `base` เก่าจนเซิร์ฟเวอร์จำไม่ได้แล้ว (เก็บย้อนหลัง 30 ฉบับในหน่วยความจำ) จะได้ `409`
- lock อยู่ในหน่วยความจำของโปรเซส จึงต้องรัน **เซิร์ฟเวอร์ตัวเดียวต่อฐานข้อมูล** (PM2 แบบ fork ตัวเดียวตามที่ตั้งไว้) ห้ามเปิด PM2 cluster หลาย instance ชี้ฐานข้อมูลเดียวกัน
- โหมด artifact บน claude.ai และโหมด `file://` ยังเป็นแบบเดิม คือบันทึกทั้งผัง คนบันทึกทีหลังชนะ

</details>

<br>

## 🗄️ เก็บผังไว้ที่ไหน

หน้าเว็บเช็ค `GET /api/health` ตอนเปิด แล้วเลือกที่เก็บเอง `public/index.html` ไฟล์เดียวใช้ได้ทั้งสามแบบ

| เปิดแบบไหน | เก็บที่ | AI | แก้พร้อมกัน |
|---|---|---|---|
| 🖥️ **ผ่านเซิร์ฟเวอร์** | `/api/graph` → Postgres หรือไฟล์ | `claude` CLI | ✅ |
| ☁️ **artifact บน claude.ai** | capability `db` ของ artifact | `sample` | ❌ คนบันทึกทีหลังชนะ |
| 📄 **เปิดไฟล์ด้วย `file://`** | localStorage ของเบราว์เซอร์นั้น | — | ❌ |
| 🍎 **แอป Mac** | เหมือนผ่านเซิร์ฟเวอร์ แยกต่อโปรไฟล์ | `claude` CLI | ✅ |

### PostgreSQL

ใส่ `DATABASE_URL` ใน `.env` แล้วทุกโปรเจคจะเก็บในตารางเดียวชื่อ `boards`
ตัวผังเก็บเป็น `jsonb` ทั้งก้อน ซึ่งเหมาะกับการบันทึกทั้งผังในครั้งเดียวแบบที่แอปนี้ทำ

```sql
create table boards (
  id         text primary key,
  name       text not null,
  data       jsonb not null,          -- { goal, nodes, edges, activity }
  updated_at timestamptz not null default now()
);
```

- ตารางถูกสร้างให้เองตอนต่อครั้งแรก
- ถ้าฐานข้อมูลยังว่าง โปรเจคใน `data/boards/` ถูกนำเข้าให้อัตโนมัติ ไฟล์เดิมไม่ถูกลบ เก็บไว้เป็นสำรอง
- ถ้าไม่ใส่ `DATABASE_URL` หรือต่อไม่ได้ เซิร์ฟเวอร์จะเตือนแล้วใช้ไฟล์ JSON ต่อ ไม่ล้มทั้งแอป

<br>

## 🧩 ให้ AI ตัวอื่นใช้ผัง (skill)

[`skills/spider-process/`](skills/spider-process/) เป็น skill ที่สอน AI agent ตัวอื่นให้อ่านและแก้ผังผ่าน API ของเซิร์ฟเวอร์นี้

- [`SKILL.md`](skills/spider-process/SKILL.md) วิธีทำงาน โมเดลข้อมูล รูปแบบ op และแนวทางวาดผังที่ดี
- [`scripts/spider.mjs`](skills/spider-process/scripts/spider.mjs) CLI ที่ใช้กติกาเดียวกับหน้าเว็บ (`applyOps`) และกันไม่ให้บันทึกทับงานที่คนอื่นเพิ่งบันทึก

```bash
node skills/spider-process/scripts/spider.mjs help
```

ติดตั้งให้ Claude Code ทุกโปรเจคบนเครื่องเห็น skill นี้ด้วย symlink

```bash
ln -s "$PWD/skills/spider-process" ~/.claude/skills/spider-process
```

<br>

## 🔧 ตั้งค่า

ตั้งใน `.env` (ดูตัวอย่างที่ [`.env.example`](.env.example))

| ตัวแปร | ค่าเริ่มต้น | ทำอะไร |
|---|---|---|
| `SPIDER_PORT` | `4300` | พอร์ต |
| `SPIDER_HOST` | `127.0.0.1` | interface ที่ฟัง (`0.0.0.0` ให้คนในวงแลนเข้าได้) |
| `SPIDER_CLAUDE_BIN` | `claude` | path ของ CLI |
| `SPIDER_MODEL` | ว่าง | ส่งต่อให้ `--model` ถ้าเว้นไว้ใช้ค่าเริ่มต้นของ CLI |
| `SPIDER_AI_TIMEOUT_MS` | `240000` | รอ CLI นานสุดกี่มิลลิวินาที |
| `DATABASE_URL` | ว่าง | ต่อ PostgreSQL ถ้าเว้นไว้เก็บเป็นไฟล์ JSON |
| `SPIDER_DATA_DIR` | `data/` | โฟลเดอร์ data (ผัง JSON และต้นทางที่ใช้ seed ฐานข้อมูลใหม่) |
| `SPIDER_NO_ENV_FILE` | ว่าง | ตั้งเป็น `1` แล้วไม่อ่าน `.env` (แอป Mac ใช้กับโปรไฟล์ที่เพิ่มเอง) |

<br>

<div align="center">
<sub>เขียนด้วย TypeScript ทั้งหมด · ทำงานร่วมกับ <a href="https://claude.com/claude-code">Claude</a></sub>
</div>
