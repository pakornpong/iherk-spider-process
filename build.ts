// Bundles src/app/main.ts and inlines it into src/index.html → public/index.html.
//
// The page stays ONE self-contained file on purpose: that is what makes it
// publishable as a claude.ai artifact and openable straight off the disk.

import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = join(ROOT, "src", "index.html");
const ENTRY = join(ROOT, "src", "app", "main.ts");
const OUT = join(ROOT, "public", "index.html");
const MARKER = "<!--APP_SCRIPT-->";

const result = await build({
  entryPoints: [ENTRY],
  bundle: true,
  format: "iife",
  target: ["es2022"],
  charset: "utf8",      // keep Thai as Thai, not \u escapes
  legalComments: "none",
  write: false,
});

const first = result.outputFiles[0];
if (!first) throw new Error("esbuild produced no output");

// A literal </script> inside the bundle would close the tag early.
const js = first.text.replace(/<\/script/gi, "<\\/script");

const tpl = await readFile(TEMPLATE, "utf8");
if (!tpl.includes(MARKER)) throw new Error(`${TEMPLATE} is missing ${MARKER}`);

// Function replacement: the bundle is full of $ characters, which would
// otherwise be read as replacement patterns.
const html = tpl.replace(MARKER, () => `<script>\n${js}</script>`);

await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, html, "utf8");

console.log(`built public/index.html — ${(html.length / 1024).toFixed(1)} KB (script ${(js.length / 1024).toFixed(1)} KB)`);
