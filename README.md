# Spider Process

ผังกระบวนการทำงาน A → B → C ที่แตกกิ่งออกเป็นใยได้ คนลากแก้เองได้ และสั่ง AI ให้เพิ่มหรือแก้จุดบนผังเดียวกันได้

เขียนด้วย TypeScript ทั้งหมด

## รัน

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run dev
```

`.env` ไม่จำเป็นต้องมีก็รันได้ ถ้าไม่มีจะเก็บข้อมูลเป็นไฟล์ JSON แทนฐานข้อมูล

เปิด <http://localhost:4300> — พอร์ตนี้จองไว้ในทะเบียนของ `iherk-hub` แล้ว (`content/ports.json`)

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run dev` | build หน้าเว็บแล้วรันเซิร์ฟเวอร์ |
| `npm start` | รันเซิร์ฟเวอร์เฉย ๆ (ใช้ `public/index.html` ที่ build ไว้) |
| `npm run build` | build หน้าเว็บอย่างเดียว |
| `npm run typecheck` | `tsc --noEmit` |

## โครงไฟล์

```
src/shared/types.ts   โมเดลข้อมูลกลาง — เซิร์ฟเวอร์กับหน้าเว็บใช้ type ชุดเดียวกัน
src/server.ts         เสิร์ฟไฟล์ + /api/ai + /api/graph + /api/boards
src/db.ts             ชั้นเก็บข้อมูล: PostgreSQL หรือไฟล์ JSON หลังหน้าตาเดียวกัน
src/app/main.ts       ตัวแอปทั้งหมด (canvas, inspector, undo, ที่เก็บข้อมูล)
src/index.html        เทมเพลต — markup กับ CSS พร้อมช่อง <!--APP_SCRIPT-->
build.ts              bundle main.ts ด้วย esbuild แล้ว inline กลับเข้าเทมเพลต
public/index.html     ผลลัพธ์จาก build (ไฟล์เดียวจบ ไม่ต้องแก้มือ)
data/boards/<id>.json หนึ่งไฟล์ต่อหนึ่งโปรเจค สลับกันได้จากตัวเลือกบนแถบเครื่องมือ
data/graph.json       ผังเดิมสมัยยังมีผังเดียว ถูกย้ายเข้า data/boards/ อัตโนมัติ
                      ตอนเปิดเซิร์ฟเวอร์ครั้งแรก และเก็บไว้เป็นสำรองเฉย ๆ
```

**เซิร์ฟเวอร์ไม่ต้อง build** — Node 22.6+ ตัด type ออกให้เอง `node src/server.ts` รันได้เลย
และตอนรันจริงไม่มี dependency สักตัว (`esbuild` กับ `typescript` เป็น devDependency)

**หน้าเว็บต้อง build** เพราะตั้งใจให้ออกมาเป็น HTML ไฟล์เดียวจบ ซึ่งเป็นเงื่อนไขของการ
เผยแพร่เป็น artifact บน claude.ai และของการเปิดไฟล์ตรง ๆ ด้วย `file://`

## AI ทำงานยังไง

หน้าเว็บส่งคำสั่งภาษาไทย + ผังปัจจุบันไปที่ `POST /api/ai` เซิร์ฟเวอร์ประกอบ prompt
แล้วเรียก `claude` CLI แบบ non-interactive

```
claude -p "<prompt>" --output-format json --disallowed-tools "Bash Edit Write ..."
```

ใช้สิทธิ์ที่ CLI ล็อกอินไว้ ไม่ต้องมี `ANTHROPIC_API_KEY` คำตอบที่ได้เป็น JSON
`{"message": "...", "ops": [...]}` โดย `ops` คือรายการคำสั่งแก้ผัง (`add_node`,
`update_node`, `delete_node`, `connect`, `disconnect`, `set_goal` — ดู type `Op` ใน
`src/shared/types.ts`) ที่หน้าเว็บเอาไปลงมือแก้จริง แล้วกด "เลิกทำ" ย้อนได้ทั้งชุด

ทุกฟิลด์ที่ได้จาก Claude ถือว่าเชื่อไม่ได้ `applyOps` จึงตัดความยาว ใส่ค่า default
และข้าม op ที่อ้าง id ไม่เจอ

ถ้า `claude` ล็อกอินค้างไว้นานจนหมดอายุ จะเห็น
`Failed to authenticate: OAuth session expired and could not be refreshed`
แก้ด้วยการรัน `claude` แล้วสั่ง `/login` ใหม่

### ตั้งค่าได้ด้วย environment variable

| ตัวแปร | ค่าเริ่มต้น | ทำอะไร |
|---|---|---|
| `SPIDER_PORT` | `4300` | พอร์ต |
| `SPIDER_HOST` | `127.0.0.1` | interface ที่ฟัง |
| `SPIDER_CLAUDE_BIN` | `claude` | path ของ CLI |
| `SPIDER_MODEL` | ว่าง | ส่งต่อให้ `--model` ถ้าเว้นไว้จะใช้ค่าเริ่มต้นของ CLI |
| `SPIDER_AI_TIMEOUT_MS` | `240000` | รอ CLI นานสุดกี่มิลลิวินาที |

## ให้ AI ตัวอื่นใช้ผัง (skill)

`skills/spider-process/` เป็น skill ที่สอน AI agent ตัวอื่นให้อ่านและแก้ผังผ่าน API ของเซิร์ฟเวอร์นี้
ข้างในมี `SKILL.md` (วิธีทำงาน โมเดลข้อมูล รูปแบบ op และแนวทางวาดผังที่ดี) กับ
`scripts/spider.mjs` ซึ่งเป็น CLI ที่ใช้กติกาเดียวกับหน้าเว็บ (`applyOps`) และกันไม่ให้บันทึกทับงานที่คนอื่นเพิ่งบันทึก

```bash
node skills/spider-process/scripts/spider.mjs help
```

ติดตั้งให้ Claude Code ทุกโปรเจคบนเครื่องเห็น skill นี้ด้วย symlink:

```bash
ln -s "$PWD/skills/spider-process" ~/.claude/skills/spider-process
```

## ฐานข้อมูล

ใส่ `DATABASE_URL` ใน `.env` แล้วทุกโปรเจคจะถูกเก็บใน PostgreSQL ตารางเดียวชื่อ `boards`
โดยตัวผังเก็บเป็น `jsonb` ทั้งก้อน ซึ่งเหมาะกับการบันทึกทั้งผังในครั้งเดียวแบบที่แอปนี้ทำ

```sql
create table boards (
  id text primary key, name text not null,
  data jsonb not null,          -- { goal, nodes, edges, activity }
  updated_at timestamptz not null default now()
);
```

ตารางถูกสร้างให้เองตอนต่อครั้งแรก และถ้าฐานข้อมูลยังว่าง โปรเจคที่มีอยู่ใน `data/boards/`
จะถูกนำเข้าให้อัตโนมัติ ไฟล์เดิมไม่ถูกลบ เก็บไว้เป็นสำรอง

ถ้าไม่ใส่ `DATABASE_URL` หรือต่อฐานข้อมูลไม่ได้ เซิร์ฟเวอร์จะเตือนแล้วใช้ไฟล์ JSON ต่อ
ไม่ล้มทั้งแอป

## เก็บผังไว้ที่ไหน

หน้าเว็บเช็ค `GET /api/health` ตอนเปิด แล้วเลือกที่เก็บเอง

- **มีเซิร์ฟเวอร์** — อ่าน/เขียนผ่าน `/api/graph` (ปลายทางเป็น Postgres หรือไฟล์) และ poll
  ทุก 3 วินาที ทุกเบราว์เซอร์ที่เปิดเซิร์ฟเวอร์ตัวเดียวกันจึงเห็นผังเดียวกัน
- **เปิดเป็น artifact บน claude.ai** — ใช้ capability `db` ของ artifact และสั่ง AI ผ่าน `sample`
  แทน CLI
- **เปิดไฟล์ตรง ๆ ด้วย `file://`** — เก็บลง localStorage ของเบราว์เซอร์นั้น

`public/index.html` ไฟล์เดียวใช้ได้ทั้งสามแบบ ไม่ต้องแก้อะไร
