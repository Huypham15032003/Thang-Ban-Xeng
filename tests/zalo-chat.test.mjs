import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const ZALO_URL = "https://zalo.me/0936080611";
const WEB_SALES_PAGES = [
  "web/index.html",
  "web/shop.html",
  "web/shop-details.html",
  "web/checkout.html",
  "web/account.html",
];
const STATIC_SALES_PAGES = [
  "index.html",
  "shop.html",
  "shop-details.html",
  "account.html",
];

function extractZaloAnchors(html) {
  const matches = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  return matches
    .map(([, attrs, inner]) => ({
      attrs,
      text: inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    }))
    .filter(({ attrs }) => /zalo\.me|zalo-link/i.test(attrs));
}

function readAttr(attrs, name) {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i"));
  return match ? match[1] : null;
}

test("All customer-facing sales pages in web/ and root static pages expose safe, accessible Zalo links", async () => {
  for (const file of [...WEB_SALES_PAGES, ...STATIC_SALES_PAGES]) {
    const html = await readFile(file, "utf8");
    const links = extractZaloAnchors(html);
    assert.ok(links.length >= 1, `${file} must include at least one Zalo chat link`);

    for (const { attrs, text } of links) {
      assert.equal(readAttr(attrs, "href"), ZALO_URL, `${file} must point strictly to ${ZALO_URL}`);
      assert.equal(readAttr(attrs, "target"), "_blank", `${file} must open Zalo in a new tab`);
      const relTokens = (readAttr(attrs, "rel") || "").split(/\s+/).filter(Boolean);
      assert.ok(
        relTokens.includes("noopener") && relTokens.includes("noreferrer"),
        `${file} must set rel="noopener noreferrer"`,
      );
      const ariaLabel = readAttr(attrs, "aria-label") || "";
      assert.ok(ariaLabel.includes("0936080611"), `${file} aria-label must mention 0936080611`);
      assert.ok(text.length > 0, `${file} Zalo link must have visible label text`);
      assert.ok(
        ariaLabel.toLowerCase().includes(text.toLowerCase()),
        `${file} aria-label ("${ariaLabel}") must include visible text ("${text}")`,
      );
      assert.equal(readAttr(attrs, "onclick"), null, `${file} must not attach inline onclick handlers`);
    }
  }
});

test("Product list and product detail pages include dedicated in-flow Zalo CTA buttons", async () => {
  const shopHtml = await readFile("web/shop.html", "utf8");
  assert.ok(shopHtml.includes("zalo-link--product"), "web/shop.html must include product Zalo button");
  assert.ok(shopHtml.includes("zalo-support-bar"), "web/shop.html must include catalog Zalo support bar");

  const detailsHtml = await readFile("web/shop-details.html", "utf8");
  assert.ok(detailsHtml.includes("zalo-link--product"), "web/shop-details.html must include product Zalo button");

  const adminHtml = await readFile("web/admin.html", "utf8");
  assert.ok(!/zalo\.me|zalo-link/i.test(adminHtml), "web/admin.html must remain unchanged without Zalo links");
});

test("A single fixed Zalo shortcut shares the back-to-top controls on each sales page", async () => {
  for (const file of [...WEB_SALES_PAGES, ...STATIC_SALES_PAGES]) {
    const html = await readFile(file, "utf8");
    const actions = html.match(/<div class="page-actions">([\s\S]*?)<\/div>/)?.[1];
    assert.ok(actions, file);
    assert.equal(html.match(/zalo-link--floating/g)?.length, 1, file);
    assert.doesNotMatch(html, /footer-zalo-actions|<div class="footer-brand">(?:(?!<\/div>)[\s\S])*zalo-link/);
    assert.equal(extractZaloAnchors(actions).length, 1, file);
    assert.match(actions, /zalo-link--floating/);
    if (file !== "web/checkout.html") assert.match(actions, /<button class="progress-wrap"/);
  }
  for (const cssFile of ["web/assets/css/navigation.css", "assets/css/typography-vi.css"]) {
    const css = await readFile(cssFile, "utf8");
    const zaloSection = css.slice(css.indexOf(".zalo-link"));
    assert.ok(zaloSection.includes("min-height: 44px"), `${cssFile} must set >=44px touch target`);
    assert.ok(zaloSection.includes(":focus-visible"), `${cssFile} must style keyboard focus`);
    assert.match(css, /\.page-actions\s*\{[^}]*position:\s*fixed/);
    assert.match(css, /\.page-actions \.progress-wrap\s*\{[^}]*position:\s*relative/);
    assert.doesNotMatch(css, /\.zalo-link\s*\{[^}]*position:\s*fixed/);
  }
});

test("branding.js skips footer Zalo links matching the floating shortcut", async () => {
  const brandingJs = await readFile("web/assets/js/branding.js", "utf8");
  assert.ok(
    brandingJs.includes('key==="Zalo"') && brandingJs.includes("existing.includes") && brandingJs.includes(".page-actions a[href]"),
    "branding.js must skip duplicating the Zalo shortcut in the footer",
  );
});
