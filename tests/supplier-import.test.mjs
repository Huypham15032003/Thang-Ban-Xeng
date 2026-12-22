import assert from "node:assert/strict";
import { test } from "node:test";
import { localStore } from "../scripts/local-store.mjs";
import { localEnvironment } from "../scripts/local-objects.mjs";
import worker from "../worker/index.js";

const origin = "https://shop.example";
const clientId = "1000-test.apps.googleusercontent.com";
const ownerEnv = {
  SHOP_ADMIN_SITE_USER: "visitor-a",
  SHOP_ADMIN_EMAIL: "customer@example.com",
  SHOP_ADMIN_GOOGLE_EMAIL: "owner@example.com",
  ROBOTICVN_API_KEY: "unit-test-secret-key"
};

const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const { privateKey, publicKey } = await crypto.subtle.generateKey(
  { ...alg, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
  false,
  ["sign", "verify"]
);
const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "import-test", alg: "RS256", use: "sig" };

async function setupEnv(t) {
  const db = localStore();
  t.after(() => db.close());
  const env = { ...ownerEnv, ...localEnvironment(), DB: db, GOOGLE_CLIENT_ID: clientId };

  async function api(path = "", body, opts = {}) {
    const headers = new Headers({
      origin,
      "content-type": "application/json",
      "oai-authenticated-user-id": "visitor-a",
      "oai-authenticated-user-email": "customer@example.com",
      "oai-authenticated-user-full-name": encodeURIComponent("Quản trị thử"),
      "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8",
      cookie: opts.cookie || "",
      ...opts.headers
    });
    const method = opts.method || (body !== undefined ? "POST" : "GET");
    const request = new Request(origin + "/api/account" + path, {
      headers,
      method,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const response = await worker.fetch(request, { ...env, ...opts.env });
    const cookies = response.headers.getSetCookie();
    return {
      status: response.status,
      data: await response.json(),
      cookie: cookies.map(s => s.split(";")[0]).join("; ")
    };
  }

  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "https://www.googleapis.com/oauth2/v3/certs");
    return Response.json({ keys: [jwk] });
  });

  const challenge = await api("/challenge", {});
  const now = Math.floor(Date.now() / 1000);
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const payload = {
    iss: "https://accounts.google.com",
    aud: clientId,
    sub: "owner-sub",
    name: "Owner",
    email: ownerEnv.SHOP_ADMIN_GOOGLE_EMAIL,
    email_verified: true,
    iat: now,
    exp: now + 300,
    nonce: challenge.data.nonce
  };
  const input = encode({ alg: "RS256", kid: "import-test" }) + "." + encode(payload);
  const sig = await crypto.subtle.sign(alg, privateKey, Buffer.from(input));
  const owner = await api(
    "/google",
    { nonce: challenge.data.nonce, credential: input + "." + Buffer.from(sig).toString("base64url"), admin: true },
    challenge
  );
  assert.equal(owner.status, 200);
  t.mock.restoreAll();

  const buyer = await api("/password", {
    mode: "register",
    email: "buyer@example.com",
    password: crypto.randomUUID()
  });
  assert.equal(buyer.status, 200);
  const buyerScope = (await api("", undefined, buyer)).data.cart.scope;
  return { api, db, env, owner, buyer, buyerScope };
}

function mockRoboticCatalog(t, { products, details, pageSize = 100, onFetch }) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers["x-api-key"], ownerEnv.ROBOTICVN_API_KEY);
    const parsed = new URL(url);
    assert.equal(parsed.origin, "https://api.roboticvn.com");
    calls.push(parsed.pathname + parsed.search);
    if (onFetch) {
      const override = await onFetch(parsed, calls.length);
      if (override) return override;
    }
    if (parsed.pathname === "/api/v2/products") {
      const offset = Number(parsed.searchParams.get("offset") || 0);
      const limit = Math.min(Number(parsed.searchParams.get("limit") || 100), pageSize);
      const slice = products.slice(offset, offset + limit);
      return Response.json({
        data: slice,
        meta: { count: products.length, limit, offset }
      });
    }
    const match = parsed.pathname.match(/^\/api\/v2\/products\/([^/]+)$/);
    assert.ok(match, "Unexpected RoboticVN endpoint: " + parsed.pathname);
    const id = match[1];
    const entry = details[id];
    if (typeof entry === "function") return entry();
    if (!entry) return new Response("not found", { status: 404 });
    return Response.json({ data: entry });
  });
  return { calls };
}

test("Supplier import is admin-only, validates input, requires explicit POST, and rejects bad origins", async t => {
  const { api, owner, buyer } = await setupEnv(t);
  const stub = mockRoboticCatalog(t, { products: [], details: {} });

  assert.equal((await api("/admin/supplier/import", {})).status, 403);
  assert.equal((await api("/admin/supplier/import", {}, buyer)).status, 403);
  assert.equal((await api("/admin/supplier/import", undefined, owner)).status, 405);
  assert.equal(
    (await api("/admin/supplier/import", {}, { ...owner, headers: { origin: "https://evil.example" } })).status,
    403
  );
  // Viewing admin products does not trigger any automatic import.
  assert.equal((await api("/admin/products", undefined, owner)).status, 200);
  assert.equal(stub.calls.length, 0);

  for (const invalid of [
    { markup: -1 },
    { markup: 201 },
    { visible: "yes" },
    { batchSize: 0 },
    { batchSize: 26 },
    { offset: -1 },
    { ids: [] },
    { ids: ["../me"] }
  ]) {
    const res = await api("/admin/supplier/import", invalid, owner);
    assert.equal(res.status, 400);
  }
});

test("Full catalog import paginates all pages, classifies products, handles missing prices, syncs stock, and hides private supplier fields", async t => {
  const { api, owner, buyer, buyerScope } = await setupEnv(t);
  const products = [
    { id: "p1", title: "ChatGPT Plus" },
    { id: "p2", title: "Adobe Suite Special" },
    { id: "p3", title: "Gói tiện ích nội bộ" },
    { id: "p4", title: "Chỉ có giá USD" },
    { id: "p5", title: "Sản phẩm chưa có biến thể" },
    { id: "p6", title: "NordVPN Toàn Cầu", category: "Bảo mật nâng cao" }
  ];
  const details = {
    p1: {
      id: "p1",
      title: "ChatGPT Plus",
      description: "Tài khoản hỗ trợ AI nhanh",
      thumbnail: "https://cdn.example/gpt.png",
      in_stock: true,
      variants: [
        {
          id: "v1",
          title: "1 tháng chính chủ",
          prices: { vnd: 100000, usd: 4 },
          available_quantity: 5,
          in_stock: true,
          manual_upgrade: true,
          reseller_notes: "SECRET_RESELLER_NOTE",
          delivery_instructions: "PRIVATE_DELIVERY_STEPS"
        },
        {
          id: "v2",
          title: "3 tháng hết hàng",
          prices: { vnd: 250000 },
          available_quantity: 0,
          in_stock: false
        }
      ]
    },
    p2: {
      id: "p2",
      title: "Adobe Suite Special",
      description: "Bộ công cụ sáng tạo",
      category: { name: "Đồ họa chuyên sâu" },
      in_stock: true,
      variants: [
        { id: "v1", title: "Gói chuẩn", prices: { vnd: 120000 }, available_quantity: 3, in_stock: true },
        { id: "v2", title: "Gói chuẩn", prices: { vnd: 200000 }, available_quantity: 2, in_stock: true }
      ]
    },
    p3: {
      id: "p3",
      title: "Gói tiện ích nội bộ",
      description: "Công cụ mở rộng",
      in_stock: true,
      variants: [
        { id: "v1", title: "Thiếu VND", prices: { usd: 9 }, available_quantity: 10, in_stock: true },
        { id: "v2", title: "Có VND", prices: { VND: 150000 }, available_quantity: 4, in_stock: true }
      ]
    },
    p4: {
      id: "p4",
      title: "Chỉ có giá USD",
      in_stock: true,
      variants: [{ id: "v1", title: "USD Only", prices: { usd: 15 }, available_quantity: 7, in_stock: true }]
    },
    p5: {
      id: "p5",
      title: "Sản phẩm chưa có biến thể",
      in_stock: false,
      variants: []
    },
    p6: {
      id: "p6",
      title: "NordVPN Toàn Cầu",
      in_stock: true,
      variants: [{ id: "v1", title: "1 năm", prices: { vnd: 80000 }, available_quantity: 9, in_stock: true }]
    }
  };

  // Force 2-item pages so pagination spans multiple /products requests.
  const stub = mockRoboticCatalog(t, { products, details, pageSize: 2 });

  const batch1 = await api("/admin/supplier/import", { offset: 0, batchSize: 4, markup: 10, visible: true }, owner);
  assert.equal(batch1.status, 200, batch1.data.error);
  assert.equal(batch1.data.done, false);
  assert.equal(batch1.data.nextOffset, 4);
  assert.equal(batch1.data.createdProducts, 3); // p1, p2, p3 (p4 missing price)
  assert.equal(batch1.data.createdPlans, 5); // p1(2) + p2(2) + p3(1)
  assert.equal(batch1.data.skippedMissingPrice, 2); // p3/v1 + p4/v1
  assert.equal(batch1.data.missingPrices.length, 2);

  const batch2 = await api(
    "/admin/supplier/import",
    { offset: batch1.data.nextOffset, batchSize: 4, markup: 10, visible: true },
    owner
  );
  assert.equal(batch2.status, 200, batch2.data.error);
  assert.equal(batch2.data.done, true);
  assert.equal(batch2.data.createdProducts, 1); // p6 (p5 empty)
  assert.equal(batch2.data.createdPlans, 1);
  assert.equal(batch2.data.skippedEmpty, 1);

  assert.ok(stub.calls.some(c => c.includes("offset=0")));
  assert.ok(stub.calls.some(c => c.includes("offset=2")));
  assert.ok(stub.calls.some(c => c.includes("offset=4")));

  const adminProducts = (await api("/admin/products", undefined, owner)).data.items;
  const imported = adminProducts.filter(p => !p.builtin);
  assert.equal(imported.length, 6);

  const gpt1 = imported.find(p => p.source?.productId === "p1" && p.source?.variantId === "v1");
  const gpt2 = imported.find(p => p.source?.productId === "p1" && p.source?.variantId === "v2");
  assert.equal(gpt1.groupId, gpt2.groupId);
  assert.equal(gpt1.category, "AI & Công cụ");
  assert.equal(gpt1.price, 110000);
  assert.equal(gpt1.quantity, 5);
  assert.equal(gpt1.available, true);
  assert.equal(gpt1.supplierOnly, true);
  assert.equal(gpt2.price, 275000);
  assert.equal(gpt2.quantity, 0);
  assert.equal(gpt2.available, false);

  const p2Plans = imported.filter(p => p.source?.productId === "p2");
  assert.equal(p2Plans.every(p => p.category === "Đồ họa chuyên sâu"), true);
  assert.deepEqual(p2Plans.map(p => p.planName).sort(), ["Gói chuẩn", "Gói chuẩn (2)"]);

  const p3Plan = imported.find(p => p.source?.productId === "p3");
  assert.equal(p3Plan.category, "Khác");
  assert.equal(p3Plan.price, 165000);

  const p6Plan = imported.find(p => p.source?.productId === "p6");
  assert.equal(p6Plan.category, "Bảo mật nâng cao");
  assert.equal(p6Plan.price, 88000);

  // Public catalog exposes category and synced stock, never leaks key, costs, or reseller notes.
  const publicCatalog = (await api("/catalog", undefined, buyer)).data;
  const serialized = JSON.stringify(publicCatalog);
  assert.doesNotMatch(
    serialized,
    /unit-test-secret-key|SECRET_RESELLER_NOTE|PRIVATE_DELIVERY_STEPS|costVnd|supplierGroupId|100000|120000|150000|80000/
  );
  const publicGpt = publicCatalog.items.find(p => p.productId === gpt1.productId);
  assert.equal(publicGpt.category, "AI & Công cụ");
  assert.equal(publicGpt.quantity, 5);
  assert.equal(publicGpt.available, true);

  // Imported plans work end-to-end with cart & stock limits.
  const add = await api(
    "/cart",
    { action: "add", scope: buyerScope, productId: gpt1.productId, months: gpt1.months },
    buyer
  );
  assert.equal(add.status, 200);
  assert.equal(add.data.subtotal, 110000);
  const addOutOfStock = await api(
    "/cart",
    { action: "add", scope: buyerScope, productId: gpt2.productId, months: gpt2.months },
    buyer
  );
  assert.equal(addOutOfStock.data.error, "stock_limit");

  const logs = (await api("/admin/logs", undefined, owner)).data.rows;
  assert.ok(logs.some(l => l.action === "supplier_import"));
});

test("Re-running import never creates duplicates and preserves admin edits and existing links", async t => {
  const { api, owner } = await setupEnv(t);
  const products = [
    { id: "p1", title: "ChatGPT Plus" },
    { id: "p2", title: "Spotify Premium" }
  ];
  const details = {
    p1: {
      id: "p1",
      title: "ChatGPT Plus",
      description: "Mô tả NCC 1",
      in_stock: true,
      variants: [
        { id: "v1", title: "1 tháng", prices: { vnd: 100000 }, available_quantity: 4, in_stock: true },
        { id: "v2", title: "3 tháng", prices: { vnd: 280000 }, available_quantity: 2, in_stock: true }
      ]
    },
    p2: {
      id: "p2",
      title: "Spotify Premium",
      description: "Mô tả NCC 2",
      in_stock: true,
      variants: [
        { id: "v1", title: "Cá nhân", prices: { vnd: 50000 }, available_quantity: 8, in_stock: true }
      ]
    }
  };
  mockRoboticCatalog(t, { products, details });

  // Admin manually links p1/v1 to built-in creative-cloud|3 before any bulk import.
  const manual = await api(
    "/admin/products",
    {
      action: "plan",
      productId: "creative-cloud",
      months: 3,
      planName: "Gói liên kết tay",
      price: 500000,
      visible: true,
      revision: 0,
      version: 0,
      source: { productId: "p1", variantId: "v1" },
      supplierOnly: false
    },
    owner
  );
  assert.equal(manual.status, 200);

  const first = await api("/admin/supplier/import", { markup: 10, visible: true }, owner);
  assert.equal(first.status, 200);
  assert.equal(first.data.createdProducts, 2); // new group for p1/v2 + new group for p2/v1
  assert.equal(first.data.createdPlans, 2);
  assert.equal(first.data.skippedExisting, 1); // p1/v1 already linked to creative-cloud|3

  const list1 = (await api("/admin/products", undefined, owner)).data;
  const builtinLinked = list1.items.find(i => i.productId === "creative-cloud" && i.months === 3);
  assert.equal(builtinLinked.planName, "Gói liên kết tay");
  assert.equal(builtinLinked.price, 500000);
  assert.equal(builtinLinked.supplierOnly, false);

  const p2Plan = list1.items.find(i => i.source?.productId === "p2" && i.source?.variantId === "v1");
  // Admin customizes p2's name, description, category, plan name, price, visibility, and stock mode.
  const renamed = await api(
    "/admin/products",
    {
      action: "rename",
      groupId: p2Plan.groupId,
      name: "Spotify Gia Đình VIP",
      description: "Mô tả riêng của shop",
      category: "Ưu đãi nổi bật",
      version: list1.version
    },
    owner
  );
  assert.equal(renamed.status, 200);

  const list2 = (await api("/admin/products", undefined, owner)).data;
  const p2AfterRename = list2.items.find(i => i.productId === p2Plan.productId);
  const edited = await api(
    "/admin/products",
    {
      action: "plan",
      productId: p2AfterRename.productId,
      months: p2AfterRename.months,
      groupId: p2AfterRename.groupId,
      planName: "Gói chỉnh tay",
      price: 99000,
      visible: false,
      supplierOnly: false,
      source: { productId: "p2", variantId: "v1" },
      revision: p2AfterRename.revision,
      version: list2.version
    },
    owner
  );
  assert.equal(edited.status, 200);

  // Supplier adds a brand-new variant v2 to p2; re-run full import!
  details.p2.variants.push({ id: "v2", title: "Duo 6 tháng", prices: { vnd: 200000 }, available_quantity: 5, in_stock: true });
  const rerun = await api("/admin/supplier/import", { markup: 15, visible: true }, owner);
  assert.equal(rerun.status, 200);
  assert.equal(rerun.data.createdProducts, 0);
  assert.equal(rerun.data.createdPlans, 1); // only p2/v2
  assert.equal(rerun.data.skippedExisting, 3); // p1/v1, p1/v2, p2/v1

  const list3 = (await api("/admin/products", undefined, owner)).data;
  const p2GroupPlans = list3.items.filter(i => i.groupId === p2Plan.groupId);
  assert.equal(p2GroupPlans.length, 2);

  const preserved = p2GroupPlans.find(i => i.source?.variantId === "v1");
  assert.equal(preserved.name, "Spotify Gia Đình VIP");
  assert.equal(preserved.description, "Mô tả riêng của shop");
  assert.equal(preserved.category, "Ưu đãi nổi bật");
  assert.equal(preserved.planName, "Gói chỉnh tay");
  assert.equal(preserved.price, 99000);
  assert.equal(preserved.visible, false);
  assert.equal(preserved.supplierOnly, false);

  const added = p2GroupPlans.find(i => i.source?.variantId === "v2");
  assert.equal(added.name, "Spotify Gia Đình VIP");
  assert.equal(added.description, "Mô tả riêng của shop");
  assert.equal(added.category, "Ưu đãi nổi bật");
  assert.equal(added.price, 230000); // 200000 * 1.15
  assert.equal(added.supplierOnly, true);

  // Third run creates nothing and does not increment catalogVersion.
  const versionBefore = list3.version;
  const noop = await api("/admin/supplier/import", { markup: 10, visible: true }, owner);
  assert.equal(noop.status, 200);
  assert.equal(noop.data.createdPlans, 0);
  assert.equal(noop.data.skippedExisting, 4);
  assert.equal(noop.data.version, versionBefore);
});

test("Partial failures are isolated and reported cleanly without leaking raw upstream errors; retry succeeds safely", async t => {
  const { api, owner } = await setupEnv(t);
  let failBroken = true;
  const products = [
    { id: "p1", title: "Canva Pro" },
    { id: "p2", title: "Lỗi tạm thời" },
    { id: "p3", title: "Sai định dạng" },
    { id: "p4", title: "Figma Pro" }
  ];
  const details = {
    p1: {
      id: "p1",
      title: "Canva Pro",
      in_stock: true,
      variants: [{ id: "v1", title: "1 năm", prices: { vnd: 100000 }, available_quantity: 5, in_stock: true }]
    },
    p2: () =>
      failBroken
        ? new Response("INTERNAL_UPSTREAM_STACK_TRACE", { status: 503 })
        : Response.json({
            data: {
              id: "p2",
              title: "Đã khôi phục",
              in_stock: true,
              variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 60000 }, available_quantity: 2, in_stock: true }]
            }
          }),
    p3: () =>
      failBroken
        ? Response.json({ data: { id: "p3", variants: [{ id: "v1", in_stock: true, available_quantity: -5 }] } })
        : Response.json({
            data: {
              id: "p3",
              title: "Định dạng hợp lệ",
              in_stock: true,
              variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 70000 }, available_quantity: 3, in_stock: true }]
            }
          }),
    p4: {
      id: "p4",
      title: "Figma Pro",
      in_stock: true,
      variants: [{ id: "v1", title: "1 năm", prices: { vnd: 300000 }, available_quantity: 4, in_stock: true }]
    }
  };
  mockRoboticCatalog(t, { products, details });

  const first = await api("/admin/supplier/import", { markup: 10 }, owner);
  assert.equal(first.status, 200);
  assert.equal(first.data.done, true);
  assert.equal(first.data.createdProducts, 2);
  assert.equal(first.data.errors.length, 2);
  assert.equal(JSON.stringify(first.data).includes("INTERNAL_UPSTREAM_STACK_TRACE"), false);
  assert.deepEqual(
    first.data.errors.map(e => [e.productId, e.error]).sort(),
    [
      ["p2", "supplier_offline"],
      ["p3", "supplier_format"]
    ]
  );

  failBroken = false;
  const retried = await api("/admin/supplier/import", { ids: ["p2", "p3"], markup: 10 }, owner);
  assert.equal(retried.status, 200);
  assert.equal(retried.data.done, true);
  assert.equal(retried.data.createdProducts, 2);
  assert.equal(retried.data.errors.length, 0);

  const imported = (await api("/admin/products", undefined, owner)).data.items.filter(p => !p.builtin);
  assert.equal(imported.length, 4);
});

test("Import honors the shared 110/61s rate-limit budget, saves partial progress, and resumes cleanly", async t => {
  const { api, db, owner } = await setupEnv(t);
  const products = Array.from({ length: 5 }, (_, i) => ({ id: "p" + (i + 1), title: "ChatGPT " + (i + 1) }));
  const details = Object.fromEntries(
    products.map(p => [
      p.id,
      {
        id: p.id,
        title: p.title,
        in_stock: true,
        variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 100000 }, available_quantity: 3, in_stock: true }]
      }
    ])
  );
  const stub = mockRoboticCatalog(t, { products, details });

  // Leave exactly 3 slots in the rolling 110/61s budget: 1 list call + 2 detail calls.
  const nowSec = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 107; i++) {
    await db.prepare("INSERT INTO shop_supplier_requests(requested) VALUES(?)").bind(nowSec).run();
  }

  const partial = await api("/admin/supplier/import", { offset: 0, batchSize: 10 }, owner);
  assert.equal(partial.status, 200);
  assert.equal(partial.data.createdProducts, 2);
  assert.equal(partial.data.rateLimited, true);
  assert.equal(partial.data.done, false);
  assert.equal(partial.data.nextOffset, 2);
  assert.ok(partial.data.retryAfter >= 1);

  // With 0 remaining slots, another call fails fast with 429 and zero upstream requests.
  const callsBeforeBlocked = stub.calls.length;
  const blocked = await api("/admin/supplier/import", { offset: partial.data.nextOffset }, owner);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.data.error, "supplier_limit");
  assert.equal(stub.calls.length, callsBeforeBlocked);

  // Expire old slots and resume from nextOffset.
  await db.prepare("UPDATE shop_supplier_requests SET requested=?").bind(nowSec - 62).run();
  const resumed = await api("/admin/supplier/import", { offset: partial.data.nextOffset, batchSize: 10 }, owner);
  assert.equal(resumed.status, 200);
  assert.equal(resumed.data.done, true);
  assert.equal(resumed.data.rateLimited, false);
  assert.equal(resumed.data.createdProducts, 3);

  const imported = (await api("/admin/products", undefined, owner)).data.items.filter(p => !p.builtin);
  assert.equal(imported.length, 5);
});

test("Import respects per-request time budget and rendering large imported catalogs avoids bulk upstream bursts", async t => {
  const { api, db, owner, buyer } = await setupEnv(t);
  const products = Array.from({ length: 16 }, (_, i) => ({
    id: "bulk" + (i + 1),
    title: "Canva Pro " + (i + 1)
  }));
  const details = Object.fromEntries(
    products.map(p => [
      p.id,
      {
        id: p.id,
        title: p.title,
        in_stock: true,
        variants: [{ id: "v1", title: "1 năm", prices: { vnd: 90000 }, available_quantity: 6, in_stock: true }]
      }
    ])
  );

  // Simulate wall clock advancing past the 8.5s request budget after the first wave of 4 items.
  let virtualNow = Date.now();
  const realDateNow = Date.now;
  let detailHits = 0;
  const stub = mockRoboticCatalog(t, {
    products,
    details,
    onFetch: parsed => {
      if (parsed.pathname.startsWith("/api/v2/products/bulk")) {
        detailHits++;
        if (detailHits === 4) virtualNow += 9000;
      }
      return null;
    }
  });
  const clockMock = t.mock.method(Date, "now", () => virtualNow);

  const timedBatch = await api("/admin/supplier/import", { offset: 0, batchSize: 16 }, owner);
  assert.equal(timedBatch.status, 200);
  assert.equal(timedBatch.data.createdProducts, 4);
  assert.equal(timedBatch.data.pausedByTime, true);
  assert.equal(timedBatch.data.done, false);
  assert.equal(timedBatch.data.nextOffset, 4);

  // Restore normal clock and import the rest.
  clockMock.mock.mockImplementation(() => realDateNow());
  detailHits = 999;
  const rest = await api("/admin/supplier/import", { offset: timedBatch.data.nextOffset, batchSize: 16 }, owner);
  assert.equal(rest.status, 200);
  assert.equal(rest.data.done, true);
  assert.equal(rest.data.createdProducts, 12);

  // Rendering admin products & public catalog right after import triggers ZERO upstream calls.
  const callsAfterImport = stub.calls.length;
  const adminView = await api("/admin/products", undefined, owner);
  assert.equal(adminView.status, 200);
  assert.equal(adminView.data.items.filter(p => !p.builtin).length, 16);
  const publicView = await api("/catalog", undefined, buyer);
  assert.equal(publicView.status, 200);
  assert.equal(stub.calls.length, callsAfterImport);

  // Even if all 16 cached items expire simultaneously, passive catalog render caps refresh (<= 8), never bursting all 16.
  await db.prepare("UPDATE shop_stock_cache SET updated=0").bind().run();
  const beforeRender = stub.calls.length;
  const rendered = await api("/catalog", undefined, buyer);
  assert.equal(rendered.status, 200);
  const renderCalls = stub.calls.length - beforeRender;
  assert.ok(renderCalls > 0 && renderCalls <= 8, "Expected bounded refresh <= 8, got " + renderCalls);
});
