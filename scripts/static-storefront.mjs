// Build the existing read-only HTML preview at the repository root. Only retail
// titles, categories, illustrations and prices leave the private export directory.
import {readFile,writeFile} from "node:fs/promises";
import {latestListings} from "./preview-catalog.mjs";
import {imageFor,artKey} from "../web/assets/js/product-art.js";
import {money} from "../web/assets/js/orders.js";
import {knownCategories} from "../web/assets/js/catalog-categories.js";

const listings=await latestListings();
if (!listings.length) throw Error("No saved catalog");
const h=s=>String(s).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const groups=Array.from(Map.groupBy(listings.filter(p=>p.visible),p=>p.groupId).values());
const categories=[...new Set(groups.map(g=>g[0].category))];
const key=c=>["ai","thiet-ke","luu-tru","bao-mat","hoc-tap","giai-tri","lien-lac","van-phong","khac"][knownCategories.indexOf(c)]||c;
function card(plans,i,home) {
  const {category,name}=plans[0];
  const id=artKey(name)||"item-"+i;
  const price=Math.min(...plans.map(p=>p.price));
  const art=`<img src="${imageFor(name)}" width="306" height="306" loading="${i<4?"eager":"lazy"}" alt="Minh họa ${h(name)}"/>`;
  const media=home?`<a class="tile-art" href="shop.html#${id}">${art}</a>`:`<div class="tile-art">${art}</div>`;
  const options=plans.map(p=>`<option value="${p.price}">${h(p.planName)} · ${money(p.price)}</option>`).join("");
  return `<article class="product-tile" data-category="${h(key(category))}" id="${id}">
          ${media}
          <div class="tile-info">
            <div class="tile-heading"><h3>${h(name)}</h3><small>${plans.length} gói</small></div>
            <strong class="tile-price">Từ ${money(price)}</strong>
            ${home?"":`<div class="tile-actions"><select class="tile-plan" aria-label="Xem giá gói ${h(name)}"><option value="">Xem giá từng gói</option>${options}</select></div>`}
          </div>
        </article>`;
}
for(const file of ["index.html","shop.html"]){
  const home=file==="index.html";
  const tiles=(home?groups.slice(0,4):groups).map((plans,i)=>card(plans,i,home)).join("\n        ");
  const html=(await readFile("web/"+file,"utf8"))
    .replace(/<a class="cart-trigger"[\s\S]*?<\/a>/,"")
    .replace(/<script type="module" src="assets\/js\/account.js"><\/script>/,"")
    .replace(/<p class="shelf-loading".*?<\/p>/,()=>tiles)
    .replace('aria-busy="true"','aria-busy="false"')
    .replace(/<div class="browse-layout">[\s\S]*?<div class="shelf" data-products>/,()=>`<section>
      <div class="section-title"><h2>Giá tham khảo</h2>
        <select id="preview-category" aria-label="Danh mục"><option value="">Tất cả sản phẩm</option>${categories.map(c=>`<option value="${h(key(c))}">${h(c)}</option>`).join("")}</select>
      </div>
      <p hidden data-no-match>Không tìm thấy sản phẩm phù hợp.</p>
      <div class="shelf" data-products>`)
    .replace(/<\/section>\s*<\/div>\s*<aside class="zalo-support-bar"/,'</section>\n  <aside class="zalo-support-bar"')
    .replace(/<div class="help-sections">[\s\S]*?<\/main>/,`<div class="help-sections">
      <section id="huong-dan"><h2>Cách xem giá</h2><p>Vào <a href="shop.html">cửa hàng</a> và chọn ứng dụng để xem giá từng gói.</p></section>
      <section id="hoi-dap"><h2>Có thể đặt mua tại đây không?</h2><p>Đây là bản xem trước tĩnh. Vui lòng <a href="https://zalo.me/0936080611" target="_blank" rel="noopener noreferrer" aria-label="Chat Zalo qua số 0936080611">chat Zalo</a> để kiểm tra tồn kho và giá.</p></section>
    </div>\n</main>`)
    .replaceAll("xem số lượng còn lại và nhận tư vấn","nhận tư vấn")
    .replaceAll("Lọc sản phẩm còn hàng, so sánh giá từng gói và thêm tài khoản vào giỏ","Xem danh mục và so sánh giá từng gói")
    .replaceAll('"assets/','"web/assets/').replace('"/assets/images/','"web/assets/images/')
    .replace("</head>",'<script defer src="assets/js/account-preview.js"></script>\n<script defer src="assets/js/store-preview.js"></script>\n</head>');
  await writeFile(file,html.replace(/[ \t]+$/gm,""));
}
