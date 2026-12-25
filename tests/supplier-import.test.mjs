import assert from "node:assert/strict";
import { test } from "node:test";
import { localStore } from "../scripts/local-store.mjs";
import { localEnvironment } from "../scripts/local-objects.mjs";
import { catalog } from "../web/assets/js/catalog.js";
import { inventory } from "../worker/inventory.js";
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
    { nonce: challenge.data.nonce, credential: input + "." + Buffer.from(sig).toString("base64url") },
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

test("Product groups can be hidden or safely archived and restored without deleting listing history", async t => {
  const { api, owner, buyer } = await setupEnv(t);
  const products = [{ id: "p-hide", title: "Canva Pro" }];
  const details = {
    "p-hide": {
      id: "p-hide", title: "Canva Pro", description: "", in_stock: true,
      variants: [
        { id: "v1", title: "Cá nhân", prices: { vnd: 50000 }, available_quantity: 3, in_stock: true },
        { id: "v2", title: "Nhóm", prices: { vnd: 80000 }, available_quantity: 0, in_stock: false }
      ]
    }
  };
  mockRoboticCatalog(t, { products, details });
  const imported = await api("/admin/supplier/import", { markup: 10, visible: true }, owner);
  assert.equal(imported.status, 200);
  const first = (await api("/admin/products", undefined, owner)).data;
  const groupId = first.items[0].groupId;
  const hidden = await api("/admin/products", {
    action: "visibility", groupId, visible: false, version: first.version
  }, owner);
  assert.equal(hidden.status, 200);
  assert.ok((await api("/catalog", undefined, buyer)).data.items.every(item => item.groupId !== groupId));
  const hiddenRows = (await api("/admin/products", undefined, owner)).data.items.filter(item => item.groupId === groupId);
  assert.ok(hiddenRows.every(item => item.visible === false && item.deleted === false));

  const shown = await api("/admin/products", {
    action: "visibility", groupId, visible: true, version: hidden.data.version
  }, owner);
  assert.equal(shown.status, 200);
  assert.ok((await api("/catalog", undefined, buyer)).data.items.some(item => item.groupId === groupId));

  const archived = await api("/admin/products", {
    action: "archive", groupId, version: shown.data.version
  }, owner);
  assert.equal(archived.status, 200);
  const archivedRows = (await api("/admin/products", undefined, owner)).data.items.filter(item => item.groupId === groupId);
  assert.ok(archivedRows.every(item => item.deleted === true && item.visible === false));
  assert.ok((await api("/catalog", undefined, buyer)).data.items.every(item => item.groupId !== groupId));

  const restored = await api("/admin/products", {
    action: "restore", groupId, version: archived.data.version
  }, owner);
  assert.equal(restored.status, 200);
  const restoredRows = (await api("/admin/products", undefined, owner)).data.items.filter(item => item.groupId === groupId);
  assert.ok(restoredRows.every(item => item.deleted === false && item.visible === true));
  assert.ok((await api("/catalog", undefined, buyer)).data.items.some(item => item.groupId === groupId));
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

test("Single-page 65-product catalog imported in batches of 15 reaches 15, 30, 45, 60, 65 on both initial run and re-run", async t => {
  const { api, db, owner } = await setupEnv(t);
  const products = Array.from({ length: 65 }, (_, i) => ({
    id: "item" + String(i + 1).padStart(2, "0"),
    title: "ChatGPT Gói " + (i + 1)
  }));
  const details = Object.fromEntries(
    products.map(p => [
      p.id,
      {
        id: p.id,
        title: p.title,
        in_stock: true,
        variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 100000 }, available_quantity: 4, in_stock: true }]
      }
    ])
  );
  mockRoboticCatalog(t, { products, details, pageSize: 100 });

  async function runAllBatches() {
    const history = [];
    let offset = 0;
    let done = false;
    while (!done) {
      assert.ok(history.length < 10, "Import loop should finish in 5 batches");
      const res = await api("/admin/supplier/import", { offset, batchSize: 15, markup: 10, visible: true }, owner);
      assert.equal(res.status, 200, res.data.error);
      history.push({
        nextOffset: res.data.nextOffset,
        done: res.data.done,
        processed: res.data.processed,
        total: res.data.total,
        createdProducts: res.data.createdProducts,
        createdPlans: res.data.createdPlans,
        skippedExisting: res.data.skippedExisting
      });
      done = res.data.done;
      offset = res.data.nextOffset;
    }
    return history;
  }

  const firstRun = await runAllBatches();
  assert.deepEqual(
    firstRun.map(b => [b.nextOffset, b.done, b.processed, b.createdProducts]),
    [
      [15, false, 15, 15],
      [30, false, 15, 15],
      [45, false, 15, 15],
      [60, false, 15, 15],
      [65, true, 5, 5]
    ]
  );

  const afterFirst = (await api("/admin/products", undefined, owner)).data;
  const imported = afterFirst.items.filter(p => !p.builtin);
  assert.equal(imported.length, 65);
  const versionAfterFirst = afterFirst.version;

  // Reset rolling budget before full re-run (65 items * 2 runs exceeds 110/61s).
  await db.prepare("DELETE FROM shop_supplier_requests").bind().run();

  const secondRun = await runAllBatches();
  assert.deepEqual(
    secondRun.map(b => [b.nextOffset, b.done, b.processed, b.createdProducts, b.skippedExisting]),
    [
      [15, false, 15, 0, 15],
      [30, false, 15, 0, 15],
      [45, false, 15, 0, 15],
      [60, false, 15, 0, 15],
      [65, true, 5, 0, 5]
    ]
  );

  const afterSecond = (await api("/admin/products", undefined, owner)).data;
  assert.equal(afterSecond.items.filter(p => !p.builtin).length, 65);
  assert.equal(afterSecond.version, versionAfterFirst);
});

test("Empty catalog and pages with missing or invalid IDs complete cleanly without ReferenceError", async t => {
  const { api, owner } = await setupEnv(t);

  // Case 1: Empty catalog (data=[], meta.count=0)
  mockRoboticCatalog(t, { products: [], details: {} });
  const empty = await api("/admin/supplier/import", { offset: 0, batchSize: 15 }, owner);
  assert.equal(empty.status, 200, empty.data.error);
  assert.equal(empty.data.done, true);
  assert.equal(empty.data.total, 0);
  assert.equal(empty.data.processed, 0);
  assert.equal(empty.data.nextOffset, 0);
  assert.equal(empty.data.createdProducts, 0);
  assert.equal(empty.data.createdPlans, 0);
  assert.deepEqual(empty.data.errors, []);
  t.mock.restoreAll();

  // Case 2: Page containing only missing/invalid IDs
  mockRoboticCatalog(t, {
    products: [{ title: "Thiếu ID" }, { id: "", title: "ID rỗng" }, { id: "../evil", title: "ID không hợp lệ" }],
    details: {}
  });
  const onlyInvalid = await api("/admin/supplier/import", { offset: 0, batchSize: 15 }, owner);
  assert.equal(onlyInvalid.status, 200, onlyInvalid.data.error);
  assert.equal(onlyInvalid.data.done, true);
  assert.equal(onlyInvalid.data.total, 3);
  assert.equal(onlyInvalid.data.processed, 0);
  assert.equal(onlyInvalid.data.nextOffset, 3);
  assert.equal(onlyInvalid.data.createdProducts, 0);
  assert.equal(onlyInvalid.data.createdPlans, 0);
  assert.deepEqual(onlyInvalid.data.errors, []);
  t.mock.restoreAll();

  // Case 3: Multi-page where page 1 has only invalid IDs and page 2 mixes invalid and valid IDs
  mockRoboticCatalog(t, {
    products: [
      { title: "Thiếu ID 1" },
      { id: null, title: "Thiếu ID 2" },
      { id: "valid1", title: "ChatGPT Plus" },
      { id: "bad/id", title: "Sai định dạng ID" }
    ],
    details: {
      valid1: {
        id: "valid1",
        title: "ChatGPT Plus",
        in_stock: true,
        variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 100000 }, available_quantity: 2, in_stock: true }]
      }
    },
    pageSize: 2
  });
  const mixed = await api("/admin/supplier/import", { offset: 0, batchSize: 15 }, owner);
  assert.equal(mixed.status, 200, mixed.data.error);
  assert.equal(mixed.data.done, true);
  assert.equal(mixed.data.total, 4);
  assert.equal(mixed.data.processed, 1);
  assert.equal(mixed.data.nextOffset, 4);
  assert.equal(mixed.data.createdProducts, 1);
  assert.equal(mixed.data.createdPlans, 1);
});

test("Forced cartState and checkout reject unverified cached stock on rate limit, time budget, and batch cap while allowing valid manual local stock", async t => {
  const { api, db, env, owner, buyer, buyerScope } = await setupEnv(t);
  const products = Array.from({ length: 26 }, (_, i) => ({
    id: "sup" + String(i + 1).padStart(2, "0"),
    title: "Canva Pro " + (i + 1)
  }));
  const details = Object.fromEntries(
    products.map(p => [
      p.id,
      {
        id: p.id,
        title: p.title,
        in_stock: true,
        variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 100000 }, available_quantity: 2, in_stock: true }]
      }
    ])
  );

  // Import first 2 products via API (sup01 supplier-only, sup02 will be converted to hybrid with 2 local accounts).
  const stub = mockRoboticCatalog(t, { products, details });
  const imported = await api("/admin/supplier/import", { offset: 0, batchSize: 2, markup: 10, visible: true }, owner);
  assert.equal(imported.status, 200);
  assert.equal(imported.data.createdPlans, 2);

  const list1 = (await api("/admin/products", undefined, owner)).data;
  const supOnlyPlan = list1.items.find(i => i.source?.productId === "sup01");
  const hybridPlan = list1.items.find(i => i.source?.productId === "sup02");
  assert.ok(supOnlyPlan && hybridPlan);

  // Switch hybridPlan to supplierOnly=false and add 2 local manual accounts.
  const editHybrid = await api(
    "/admin/products",
    {
      action: "plan",
      productId: hybridPlan.productId,
      months: hybridPlan.months,
      groupId: hybridPlan.groupId,
      planName: hybridPlan.planName,
      price: hybridPlan.price,
      visible: true,
      supplierOnly: false,
      source: { productId: "sup02", variantId: "v1" },
      revision: hybridPlan.revision,
      version: list1.version
    },
    owner
  );
  assert.equal(editHybrid.status, 200);

  const invPage = (await api("/admin/inventory", undefined, owner)).data;
  const addLocal = await api(
    "/admin/inventory",
    {
      action: "import",
      version: invPage.version,
      sku: hybridPlan.productId + "|1",
      lines: "local1@example.com|pass1\nlocal2@example.com|pass2"
    },
    owner
  );
  assert.equal(addLocal.status, 200);

  // Also add 2 local accounts to supOnlyPlan to prove supplierOnly=true still blocks when supplier is unverified.
  const invPage2 = (await api("/admin/inventory", undefined, owner)).data;
  const addLocalSupOnly = await api(
    "/admin/inventory",
    {
      action: "import",
      version: invPage2.version,
      sku: supOnlyPlan.productId + "|1",
      lines: "sup-local1@example.com|pass1\nsup-local2@example.com|pass2"
    },
    owner
  );
  assert.equal(addLocalSupOnly.status, 200);

  // Add 1 unit of supOnlyPlan to buyer's cart while cache is fresh (quantity=2).
  const addCart1 = await api(
    "/cart",
    { action: "add", scope: buyerScope, productId: supOnlyPlan.productId, months: 1 },
    buyer
  );
  assert.equal(addCart1.status, 200);
  assert.equal(addCart1.data.canCheckout, true);

  // Exhaust all 110 rolling rate-limit slots while shop_stock_cache still reports quantity=2 & fresh timestamp.
  const nowSec = Math.floor(Date.now() / 1000);
  await db.prepare("DELETE FROM shop_supplier_requests").bind().run();
  for (let i = 0; i < 110; i++) {
    await db.prepare("INSERT INTO shop_supplier_requests(requested) VALUES(?)").bind(nowSec).run();
  }

  // End-to-end checkout (force=true) for supplierOnly plan must fail with 409 stock_changed and 0 upstream calls.
  const callsBeforeOrder = stub.calls.length;
  const blockedOrder = await api(
    "/orders",
    {
      scope: buyerScope,
      requestId: crypto.randomUUID(),
      recipient: "buyer@example.com",
      quote: JSON.stringify(addCart1.data.items),
      total: addCart1.data.subtotal
    },
    buyer
  );
  assert.equal(blockedOrder.status, 409);
  assert.equal(blockedOrder.data.error, "stock_changed");
  assert.equal(stub.calls.length, callsBeforeOrder);

  // Remove supplierOnly item and add 2 units of hybridPlan (covered by 2 valid manual local accounts).
  await api("/cart", { action: "remove", scope: buyerScope, productId: supOnlyPlan.productId, months: 1 }, buyer);
  await api("/cart", { action: "add", scope: buyerScope, productId: hybridPlan.productId, months: 1 }, buyer);
  const hybridCart2 = await api(
    "/cart",
    { action: "add", scope: buyerScope, productId: hybridPlan.productId, months: 1 },
    buyer
  );
  assert.equal(hybridCart2.status, 200);

  // Direct cartState(entries, true) check under exhausted rate limit:
  // - supplierOnly plan (qty 1): allowed=false, remote=null, 0 upstream calls
  // - hybrid plan (qty 2 <= local 2): allowed=true, remote=null
  // - hybrid plan (qty 3 > local 2): allowed=false
  const sql = (query, ...params) => db.prepare(query).bind(...params);
  const directStock = inventory({
    env,
    sql,
    now: () => Math.floor(Date.now() / 1000),
    fail: (code, status = 400) => {
      const err = new Error(code);
      err.status = status;
      throw err;
    },
    catalog,
    currentPrices: async () => ({ version: 0, prices: {} }),
    localStock: async () =>
      new Map([
        [supOnlyPlan.productId + "|1", 2],
        [hybridPlan.productId + "|1", 2]
      ]),
    readShop: async () => ({
      listings: [
        {
          product_id: supOnlyPlan.productId,
          months: 1,
          groupId: supOnlyPlan.groupId,
          name: supOnlyPlan.name,
          planName: supOnlyPlan.planName,
          price: supOnlyPlan.price,
          visible: 1,
          revision: 1,
          supplier_id: "sup01",
          variant_id: "v1",
          supplierOnly: true
        },
        {
          product_id: hybridPlan.productId,
          months: 1,
          groupId: hybridPlan.groupId,
          name: hybridPlan.name,
          planName: hybridPlan.planName,
          price: hybridPlan.price,
          visible: 1,
          revision: 1,
          supplier_id: "sup02",
          variant_id: "v1",
          supplierOnly: false
        }
      ]
    })
  });

  const callsBeforeDirect = stub.calls.length;
  const rateLimitedState = await directStock.cartState(
    [
      { product_id: supOnlyPlan.productId, months: 1, quantity: 1 },
      { product_id: hybridPlan.productId, months: 1, quantity: 2 }
    ],
    true
  );
  assert.equal(stub.calls.length, callsBeforeDirect);
  const resSupOnly = rateLimitedState.resolve(supOnlyPlan.productId, 1);
  assert.equal(resSupOnly.allowed, false);
  assert.equal(resSupOnly.info.remote, null);
  assert.equal(resSupOnly.info.quantity, null);

  const resHybrid2 = rateLimitedState.resolve(hybridPlan.productId, 1);
  assert.equal(resHybrid2.allowed, true);
  assert.equal(resHybrid2.canAdd, false);
  assert.equal(resHybrid2.info.local, 2);
  assert.equal(resHybrid2.info.remote, null);

  const rateLimitedHybrid3 = await directStock.cartState(
    [{ product_id: hybridPlan.productId, months: 1, quantity: 3 }],
    true
  );
  assert.equal(rateLimitedHybrid3.resolve(hybridPlan.productId, 1).allowed, false);

  // End-to-end checkout for hybridPlan qty 2 succeeds using valid local stock even while rate-limited!
  const allowedHybridOrder = await api(
    "/orders",
    {
      scope: buyerScope,
      requestId: crypto.randomUUID(),
      recipient: "buyer@example.com",
      quote: JSON.stringify(hybridCart2.data.items),
      total: hybridCart2.data.subtotal
    },
    buyer
  );
  assert.equal(allowedHybridOrder.status, 200, allowedHybridOrder.data.error);

  // Now test time-budget and batch-cap (maxItems=25) skips under cartState(entries, true):
  // Seed fresh stock cache (quantity=2) for all 26 supplier products and clear rate-limit slots.
  await db.prepare("DELETE FROM shop_supplier_requests").bind().run();
  for (let i = 0; i < 26; i++) {
    const sid = products[i].id;
    await db
      .prepare(
        `INSERT INTO shop_stock_cache(supplier_id,amounts,updated) VALUES(?,?,?)
         ON CONFLICT(supplier_id) DO UPDATE SET amounts=excluded.amounts,updated=excluded.updated`
      )
      .bind(sid, JSON.stringify({ v1: { quantity: 2, available: true, costVnd: 100000, title: "1 tháng" } }), nowSec - (26 - i))
      .run();
  }
  const listings26 = products.map((p, idx) => ({
    product_id: `account-00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
    months: 1,
    groupId: "g" + idx,
    name: p.title,
    planName: "1 tháng",
    price: 110000,
    visible: 1,
    revision: 1,
    supplier_id: p.id,
    variant_id: "v1",
    supplierOnly: true
  }));
  const stock26 = inventory({
    env,
    sql,
    now: () => Math.floor(Date.now() / 1000),
    fail: (code, status = 400) => {
      const err = new Error(code);
      err.status = status;
      throw err;
    },
    catalog,
    currentPrices: async () => ({ version: 0, prices: {} }),
    localStock: async () => new Map(),
    readShop: async () => ({ listings: listings26 })
  });

  // Batch cap (maxItems=25): 26th supplier item (newest cache timestamp) is skipped -> allowed=false.
  const entries26 = listings26.map(l => ({ product_id: l.product_id, months: 1, quantity: 1 }));
  const batchCapState = await stock26.cartState(entries26, true);
  for (let i = 0; i < 25; i++) {
    assert.equal(batchCapState.resolve(listings26[i].product_id, 1).allowed, true);
  }
  const skippedByCap = batchCapState.resolve(listings26[25].product_id, 1);
  assert.equal(skippedByCap.allowed, false);
  assert.equal(skippedByCap.info.remote, null);

  // Time budget skip: advance wall clock past 8.5s after first wave of 4 items out of 6.
  await db.prepare("DELETE FROM shop_supplier_requests").bind().run();
  const realDateNow = Date.now;
  let virtualNow = realDateNow();
  let hits = 0;
  t.mock.restoreAll();
  mockRoboticCatalog(t, {
    products,
    details,
    onFetch: parsed => {
      if (parsed.pathname.startsWith("/api/v2/products/sup")) {
        hits++;
        if (hits === 4) virtualNow += 9000;
      }
      return null;
    }
  });
  const clockMock = t.mock.method(Date, "now", () => virtualNow);
  const timeBudgetState = await stock26.cartState(entries26.slice(0, 6), true);
  clockMock.mock.mockImplementation(() => realDateNow());

  for (let i = 0; i < 4; i++) {
    assert.equal(timeBudgetState.resolve(listings26[i].product_id, 1).allowed, true);
  }
  for (let i = 4; i < 6; i++) {
    const skipped = timeBudgetState.resolve(listings26[i].product_id, 1);
    assert.equal(skipped.allowed, false);
    assert.equal(skipped.info.remote, null);
  }
});

test("Listing-only category is preserved on initial import, supplier detail lookup, failed-item error payload, and retry", async t => {
  const { api, owner } = await setupEnv(t);
  let failOnce = true;
  const products = [
    { id: "listcat1", title: "Gói nội bộ alpha", category: "Nhóm từ danh mục" },
    { id: "listcat2", title: "Gói nội bộ beta", category_name: "Nhóm danh mục lỗi tạm" },
    { id: "bothcat", title: "Gói nội bộ gamma", category: "Nhóm danh mục cũ" }
  ];
  const details = {
    listcat1: {
      id: "listcat1",
      title: "Gói nội bộ alpha",
      in_stock: true,
      variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 100000 }, available_quantity: 5, in_stock: true }]
    },
    listcat2: () =>
      failOnce
        ? new Response("upstream timeout", { status: 503 })
        : Response.json({
            data: {
              id: "listcat2",
              title: "Gói nội bộ beta",
              in_stock: true,
              variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 120000 }, available_quantity: 3, in_stock: true }]
            }
          }),
    bothcat: {
      id: "bothcat",
      title: "Gói nội bộ gamma",
      category: "Nhóm từ chi tiết",
      in_stock: true,
      variants: [{ id: "v1", title: "1 tháng", prices: { vnd: 150000 }, available_quantity: 4, in_stock: true }]
    }
  };
  mockRoboticCatalog(t, { products, details });

  const first = await api("/admin/supplier/import", { offset: 0, batchSize: 15, markup: 10, visible: true }, owner);
  assert.equal(first.status, 200);
  assert.equal(first.data.done, true);
  assert.equal(first.data.createdProducts, 2);
  assert.equal(first.data.errors.length, 1);
  assert.deepEqual(first.data.errors[0], {
    productId: "listcat2",
    title: "Gói nội bộ beta",
    error: "supplier_offline",
    category: "Nhóm danh mục lỗi tạm"
  });

  // Retry failed item passing the listing category preserved in the error entry.
  failOnce = false;
  const retry = await api(
    "/admin/supplier/import",
    {
      ids: [first.data.errors[0].productId],
      categories: { [first.data.errors[0].productId]: first.data.errors[0].category },
      markup: 10,
      visible: true
    },
    owner
  );
  assert.equal(retry.status, 200);
  assert.equal(retry.data.done, true);
  assert.equal(retry.data.createdProducts, 1);
  assert.equal(retry.data.errors.length, 0);
  assert.equal(retry.data.categorySources.supplier, 1);

  const items = (await api("/admin/products", undefined, owner)).data.items.filter(p => !p.builtin);
  assert.equal(items.find(p => p.source?.productId === "listcat1")?.category, "Nhóm từ danh mục");
  assert.equal(items.find(p => p.source?.productId === "listcat2")?.category, "Nhóm danh mục lỗi tạm");
  assert.equal(items.find(p => p.source?.productId === "bothcat")?.category, "Nhóm từ chi tiết");

  // Supplier detail endpoint preserves listing category hint when detail lacks one, and prefers detail category when present.
  const detailOnlyList = await api(
    "/admin/supplier?id=listcat1&category=" + encodeURIComponent("Nhóm từ danh mục"),
    undefined,
    owner
  );
  assert.equal(detailOnlyList.status, 200);
  assert.equal(detailOnlyList.data.category, "Nhóm từ danh mục");
  assert.equal(detailOnlyList.data.categorySource, "supplier");

  const detailHasOwn = await api(
    "/admin/supplier?id=bothcat&category=" + encodeURIComponent("Nhóm danh mục cũ"),
    undefined,
    owner
  );
  assert.equal(detailHasOwn.status, 200);
  assert.equal(detailHasOwn.data.category, "Nhóm từ chi tiết");
  assert.equal(detailHasOwn.data.categorySource, "supplier");
});

test("Malformed supplier cache is ignored and catalog reads one shop snapshot", async t => {
  const db = localStore();
  t.after(() => db.close());
  const timestamp = Math.floor(Date.now() / 1000);
  const sql = (query, ...params) => db.prepare(query).bind(...params);
  const listing = {
    product_id: "account-cache-test",
    months: 1,
    groupId: "account-cache-test",
    name: "Gói kiểm tra",
    description: "",
    category: "Khác",
    planName: "Tiêu chuẩn",
    price: 100000,
    visible: 1,
    revision: 1,
    supplier_id: "provider-1",
    variant_id: "variant-1",
    supplier_title: "Nhà cung cấp",
    variant_title: "Gói tiêu chuẩn",
    supplierOnly: true
  };
  await sql(
    "INSERT INTO shop_stock_cache(supplier_id,amounts,updated) VALUES(?,?,?)",
    listing.supplier_id,
    "{malformed",
    timestamp
  ).run();
  let reads = 0;
  const fail = (code, status) => { throw Object.assign(new Error(code), { status }); };
  const stock = inventory({
    env: { ROBOTICVN_API_KEY: "" },
    sql,
    now: () => timestamp,
    fail,
    catalog,
    currentPrices: async () => ({ version: 0, prices: {} }),
    localStock: async () => new Map(),
    readShop: async () => { reads++; return { catalogVersion: 7, listings: [listing] }; }
  });
  const result = await stock.products();
  assert.equal(reads, 1);
  assert.equal(result.version, 7);
  assert.equal(result.items[0].quantity, null);
  assert.equal(result.items[0].issue, "supplier_config");
});
