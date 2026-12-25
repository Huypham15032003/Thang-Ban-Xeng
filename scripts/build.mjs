import { mkdir, readdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname } from "node:path";
import { gzipSync } from "node:zlib";
import { catalog, maxQuantity } from "../web/assets/js/catalog.js";

// Retain the HTML pages and their local assets in the single Worker artifact.
const types = { html:"text/html; charset=utf-8", js:"text/javascript; charset=utf-8",
  css:"text/css; charset=utf-8", txt:"text/plain; charset=utf-8", png:"image/png",
  webp:"image/webp", jpg:"image/jpeg", svg:"image/svg+xml", woff:"font/woff",
  woff2:"font/woff2", ttf:"font/ttf", eot:"application/vnd.ms-fontobject" };
import { existsSync } from "node:fs";
const files = {};
for (const path of (await readdir("web", {recursive:true})).sort()) {
  const ext = extname(path).slice(1);
  if (!ext || path.startsWith(".")) continue;
  // Modern browsers use the same fonts in WOFF2 format.
  if (["ttf","woff","eot","svg"].includes(ext) && existsSync("web/"+path.slice(0,-ext.length)+"woff2")) continue;
  if (!Object.hasOwn(types,ext)) throw new Error("Unknown asset: "+path);
  const content = await readFile("web/"+path);
  const tag = createHash("sha256").update(content).digest("hex").slice(0,24);
  files["/"+path.replaceAll("\\","/")] = [types[ext],tag,content.toString("base64")];
}
const source = await readFile("worker/index.js","utf8");
if (!source.includes("/*__FILES__*/{}")) throw Error("Missing asset map");
// The Worker accepts a single module. Inline the pinned bcryptjs ESM distribution
// with its browser mapping (Web Crypto, no Node fallback or runtime dependency).
const bcrypt = (await readFile("worker/vendor/bcryptjs-3.0.3.js","utf8"))
  .replace('import nodeCrypto from "crypto";','const nodeCrypto = {};')
  .replace(/^export function /gm, 'function ')
  .replace('export default {', 'return {');
const planSuggestionsSource=(await readFile("web/assets/js/plan-suggestions.js","utf8")).replace(/^export /gm,"");
const catalogCategoriesSource=(await readFile("web/assets/js/catalog-categories.js","utf8")).replace(/^export /gm,"");
const inventorySource=(await readFile("worker/inventory.js","utf8"))
  .replace(/^import .*from "\.\.\/web\/assets\/js\/(?:plan-suggestions|catalog-categories)\.js";\r?\n/gm,"")
  .replace("export function inventory", "function inventory");
const operationsSource=(await readFile("worker/operations.js","utf8")).replace("export function operations", "function operations");
const sepaySource=(await readFile("worker/sepay.js","utf8")).replace(/^export /gm,"");
const bundled = source
  .replace('import { transferConfig, verifySePay, sePayTransfer } from "./sepay.js";',()=>sepaySource)
  .replace('import { operations } from "./operations.js";',()=>operationsSource)
  .replace('import { inventory } from "./inventory.js";',()=>planSuggestionsSource+"\n"+catalogCategoriesSource+"\n"+inventorySource)
  .replace('import { catalog, maxQuantity } from "../web/assets/js/catalog.js";',
    () => `const catalog = ${JSON.stringify(catalog)}, maxQuantity = ${maxQuantity};`)
  .replace('import bcrypt from "./vendor/bcryptjs-3.0.3.js";', () => "const bcrypt = (() => {\n"+bcrypt+"\n})();")
  .replace("/*__FILES__*/{}", () => JSON.stringify(files));
await mkdir("dist/server",{recursive:true});
await mkdir("dist/.openai",{recursive:true});
await copyFile(".openai/hosting.json","dist/.openai/hosting.json");
await writeFile("dist/server/index.js",bundled);
console.log(Object.keys(files).length,"assets,",gzipSync(bundled).length,"compressed bytes");
