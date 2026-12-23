import test from "node:test";
import assert from "node:assert/strict";
import {
  classifySupplierProduct,
  defaultCategory,
  extractSupplierCategory,
  inferCategoryFromTitle,
  normalizeCategory,
  trimText
} from "../web/assets/js/catalog-categories.js";

test("Supplier category fields take priority over title inference and support string, object, and array shapes", () => {
  assert.deepEqual(
    classifySupplierProduct({ title: "Netflix Premium", category: "  Phim ảnh VIP  " }),
    { category: "Phim ảnh VIP", source: "supplier" }
  );
  assert.deepEqual(
    classifySupplierProduct({ title: "ChatGPT Plus", category: { name: "Trợ lý số" } }),
    { category: "Trợ lý số", source: "supplier" }
  );
  assert.deepEqual(
    classifySupplierProduct({ title: "Canva Pro", categories: [{ title: "Thiết kế nhanh" }] }),
    { category: "Thiết kế nhanh", source: "supplier" }
  );
  assert.deepEqual(
    classifySupplierProduct({ title: "NordVPN" }, { category_name: "Bảo mật riêng" }),
    { category: "Bảo mật riêng", source: "supplier" }
  );
  assert.equal(extractSupplierCategory({ collection: { label: "Cloud doanh nghiệp" } }), "Cloud doanh nghiệp");
});

test("Missing or generic supplier categories fall back to title inference and then Khác", () => {
  for (const [title, expected] of [
    ["ChatGPT Plus 1 tháng", "AI & Công cụ"],
    ["Claude Pro nâng cấp chính chủ", "AI & Công cụ"],
    ["Adobe Creative Cloud Full App", "Thiết kế & Đồ họa"],
    ["CapCut Pro chỉnh sửa video", "Thiết kế & Đồ họa"],
    ["Google One 2TB", "Lưu trữ & Cloud"],
    ["NordVPN 1 năm", "Bảo mật & VPN"],
    ["Duolingo Super học ngoại ngữ", "Học tập"],
    ["LinkedIn Learning 6 tháng", "Học tập"],
    ["YouTube Premium không quảng cáo", "Giải trí"],
    ["Telegram Premium 3 tháng", "Mạng xã hội & Liên lạc"],
    ["Microsoft 365 Family", "Văn phòng & Năng suất"],
    ["Notion Plus Workspace", "Văn phòng & Năng suất"]
  ]) {
    assert.equal(inferCategoryFromTitle(title), expected);
    assert.deepEqual(
      classifySupplierProduct({ title, category: "uncategorized" }),
      { category: expected, source: "inferred" }
    );
  }

  // Ensure Vietnamese words containing "ai" (e.g. "Tài khoản") do not falsely match AI.
  assert.deepEqual(
    classifySupplierProduct({ title: "Tài khoản nội bộ doanh nghiệp" }),
    { category: defaultCategory, source: "fallback" }
  );
  assert.deepEqual(
    classifySupplierProduct({ title: "Gói đặc biệt ABC", category: "N/A" }),
    { category: defaultCategory, source: "fallback" }
  );
});

test("RoboticVN product names without supplier categories map to the storefront filters", () => {
  const groups = {
    "AI & Công cụ": ["Muse AI", "🔥 Veo 4", "Kiro", "Pixverse", "Dreamina", "Open Art", "Higgsfield",
      "QWEN", "KREA AI", "ArtCraft", "Pippit", "Pollo AI", "Akool", "Seedance", "Invideo"],
    "Thiết kế & Đồ họa": ["Meitu", "Wink", "Artlist"],
    "Học tập": ["Wordwall", "Cousera", "Hanzii"],
    "Mạng xã hội & Liên lạc": ["vidIQ"],
    "Lưu trữ & Cloud": ["Supabase"],
    "Văn phòng & Năng suất": ["Trading View"],
    "Thử nghiệm": ["TEST API"]
  };
  for (const [category, titles] of Object.entries(groups)) {
    for (const title of titles) assert.equal(classifySupplierProduct({title}).category, category, title);
  }
});

test("Category normalization and text trimming keep length limits and avoid splitting surrogate pairs", () => {
  assert.equal(normalizeCategory("   "), "");
  assert.equal(normalizeCategory("Khác"), "");
  assert.equal(normalizeCategory("Other"), "");
  const longCategory = "Danh mục dài ".repeat(10);
  assert.ok(normalizeCategory(longCategory).length <= 60);
  assert.equal(trimText("a".repeat(59) + "🚀", 60), "a".repeat(59));
});
