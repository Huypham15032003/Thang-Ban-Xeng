import {catalog, maxQuantity} from "./catalog.js";
import {defaultCategory} from "./catalog-categories.js";
import {storefront, stockLabel} from "./storefront.js";
import {imageFor,artKey} from "./product-art.js";
import {node} from "./orders.js";

const format = new Intl.NumberFormat("vi-VN");
const money = value => format.format(value) + " ₫";
const icon = path => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const minus = icon("M5 12h14");
const plus = icon("M5 12h14M12 5v14");
const trash = icon("M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7");

const escapeText=value=>String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const stockText=p=>p.quantity===null?"Chưa xác nhận được tồn kho":!p.quantity?"Hết hàng":
  "Còn "+p.quantity+" tài khoản"+(p.available?"":" · Tạm dừng");
function cartStock(limit) {
  const stock=limit?.quantity;
  if (stock==null) return '<p class="cart-stock is-unknown">Chưa xác nhận tồn kho</p>';
  if (!stock) return '<p class="cart-stock is-empty">Hết hàng</p>';
  const remaining=`Còn ${format.format(stock)} tài khoản`;
  return limit.allowed ? `<p class="cart-stock">${remaining}</p>`
    : `<p class="cart-stock is-empty">${remaining} · Không đủ hàng hoặc đang tạm dừng bán</p>`;
}
const planKey=item=>item.productId+"|"+item.months;
const planTerm=plan=>plan.builtin||plan.months>1?plan.months+" tháng":"Gói tài khoản";
function brandInitials(name){
  const words=String(name||"").replace(/[^\p{L}\p{N}]+/gu," ").trim().split(/\s+/u).filter(Boolean);
  if(!words.length)return "TB";
  return (words.length>1?words.slice(0,2).map(word=>word[0]):[words[0].slice(0,2)]).join("").toLocaleUpperCase("vi");
}
function brandTone(name){
  let hash=0;
  for(const char of String(name||""))hash=(hash*31+char.codePointAt(0))%6;
  return hash;
}
function brandVisual(groupId,name){
  if(artKey(name,groupId))return `<img class="product-brand-image" src="${imageFor(name,groupId)}" alt="" width="52" height="52"/>`;
  return `<span class="product-brand-mark product-brand-mark--${brandTone(name)}" aria-hidden="true"><span>${escapeText(brandInitials(name))}</span></span>`;
}
function setupPicker(picker,cartIcon,add,plans,selection){
  const group=picker.dataset.product;
  const accountCard=picker.closest(".account-product");
  const addLabel=accountCard?"Thêm gói vào giỏ":"Thêm vào giỏ";
  const params=new URLSearchParams(location.search);
  const requested=selection||picker.querySelector("input:checked")?.value||params.get("goi")||
    (params.has("thang")?group+"|"+params.get("thang"):"");
  if(!plans.length){
    picker.replaceChildren(node("p","Hiện chưa có gói đang bán.","account-stock"));
    return;
  }
  const selected=plans.find(p=>planKey(p)===requested)||plans.find(p=>p.available)||plans[0];
  const termsOnly=plans.every(p=>p.builtin&&p.planName===p.months+" tháng");
  picker.innerHTML=`
    <fieldset>
      <legend>${termsOnly?"Chọn thời hạn":"Chọn gói"}</legend>
      <div class="plan-terms">${plans.map(plan=>`
        <label><input type="radio" name="term-${group}" value="${planKey(plan)}" ${plan===selected?"checked":""}/>
          <span>${escapeText(plan.planName)}</span>
        </label>`).join("")}
      </div>
    </fieldset>
    <div class="plan-price"><output aria-live="polite"></output><span></span></div>
    <p class="account-stock" role="status"></p>
    <button type="button" class="cart-action cart-add">${cartIcon}${addLabel}</button>`;
  const current=()=>plans.find(p=>planKey(p)===picker.querySelector("input:checked")?.value);
  const links=picker.closest("article")?.querySelectorAll('a[href^="shop-details.html"]')||[];
  const update=()=>{
    const item=current();
    picker.querySelector(".account-stock").textContent=stockText(item);
    picker.querySelector("button").disabled=!item.available;
    picker.querySelector("button").setAttribute("aria-label",`Thêm ${item.name} · ${item.planName} vào giỏ`);
    picker.querySelector("output").textContent=money(item.price);
    picker.querySelector(".plan-price span").textContent=termsOnly&&item.months>1?
      "≈ "+money(Math.round(item.price/item.months))+"/tháng":"Giá gói";
    for(const link of links)link.search=item.builtin?"?thang="+item.months:"?goi="+encodeURIComponent(planKey(item));
  };
  picker.onchange=update;
  picker.querySelector("button").onclick=()=>{
    const {productId,months,name,planName}=current();
    add({productId,months,name,planName,action:"add"});
  };
  update();
}

function lineItem({productId,groupId,months,quantity,price,total,name,kind,planName},limit) {
  const title=name||catalog[productId]?.name||"Tài khoản phần mềm";
  const term=escapeText(planName||(kind==="account"?"Tài khoản":months+" tháng"));
  const label=escapeText(title)+" "+term;
  return `<li class="cart-line" data-product="${escapeText(productId)}" data-months="${months}">
    <div class="cart-details">
      ${brandVisual(groupId||productId,title)}
      <div class="cart-product-copy">
        <h2>${escapeText(title)}</h2>
        <p class="cart-line-plan">${term}</p>
        ${cartStock(limit)}
      </div>
    </div>
    <span class="cart-unit" ${quantity===1?"data-single":""}>
      <span class="visually-hidden">Đơn giá </span><span class="cart-multiplier" aria-hidden="true">${quantity} × </span>${money(price)}
    </span>
    <div class="cart-stepper" role="group" aria-label="Số lượng ${label}">
      <button type="button" data-action="decrease" aria-label="Giảm số lượng ${label}" ${quantity===1?"disabled":""}>${minus}</button>
      <span>${quantity}</span>
      <button type="button" data-action="add" aria-label="Tăng số lượng ${label}" ${quantity>=maxQuantity || !limit?.canAdd?"disabled":""}>${plus}</button>
    </div>
    <strong class="cart-line-total"><span class="visually-hidden">Thành tiền </span>${money(total)}</strong>
    <button type="button" class="cart-remove" data-action="remove" title="Xóa khỏi giỏ" aria-label="Xóa ${label}">${trash}</button>
  </li>`;
}

function cartError(code) {
  switch (code) {
    case "banned": return "Tài khoản đang bị khóa. Vui lòng liên hệ cửa hàng.";
    case "write_conflict": return "Giỏ hàng vừa thay đổi ở tab khác. Hãy tải lại giỏ.";
    case "stock_limit": return "Số lượng đã vượt tồn kho hoặc sản phẩm đang tạm dừng bán.";
    case "stock_unavailable": return "Chưa thể xác nhận tồn kho. Hãy thử lại sau.";
    case "cart_limit": return `Giới hạn mỗi loại là ${maxQuantity} sản phẩm.`;
    default: return "Chưa cập nhật được giỏ hàng. Hãy tải lại để kiểm tra.";
  }
}

export function setupCart(api,walletChanged) {
  const cartPage=document.getElementById("cart-page");
  const trigger=document.querySelector(".cart-trigger");
  const badge=trigger?.querySelector(".cart-badge");
  const cartIcon=trigger?.querySelector("svg")?.outerHTML||icon("M2 3h2.7l2.5 12a1.5 1.5 0 0 0 1.5 1.2H19m-13.5-10H22l-2.4 7H7");
  const productDialog=document.createElement("dialog");
  productDialog.id="product-detail-dialog";
  productDialog.className="product-detail-modal";
  productDialog.setAttribute("aria-labelledby","product-detail-title");
  productDialog.innerHTML=`
    <div class="product-detail-shell">
      <header class="product-detail-heading">
        <div><span class="product-detail-category" data-product-category></span><h2 id="product-detail-title" data-product-title></h2></div>
        <button type="button" class="product-detail-close" aria-label="Đóng chi tiết sản phẩm">${icon("M5 5l14 14M5 19 19 5")}</button>
      </header>
      <div class="product-detail-layout">
        <section class="product-detail-overview" aria-label="Thông tin sản phẩm">
          <div class="product-detail-brand" data-product-brand></div>
          <h3 class="product-detail-overview-name" data-product-overview-name></h3>
          <p class="product-detail-description" data-product-description></p>
          <div class="product-detail-facts" data-product-facts></div>
          <div class="product-detail-help">
            <a href="index.html#huong-dan">Cách mua hàng</a>
            <a href="https://zalo.me/0936080611" target="_blank" rel="noopener noreferrer">Chat Zalo</a>
          </div>
        </section>
        <section class="product-detail-options" aria-label="Lựa chọn gói">
          <div class="product-detail-options-head">
            <div><h3>Lựa chọn gói</h3><p>Chọn một gói phù hợp với nhu cầu của bạn.</p></div>
            <span class="product-detail-option-count" data-product-option-count></span>
          </div>
          <div class="product-plan-list" data-product-plan-list role="radiogroup" aria-label="Các gói sản phẩm" tabindex="0"></div>
          <footer class="product-detail-footer">
            <div class="product-detail-total"><span>Tổng giá</span><strong><output data-product-price aria-live="polite"></output></strong><p data-product-stock role="status"></p></div>
            <button type="button" class="cart-action product-detail-add">${cartIcon}Thêm vào giỏ hàng</button>
          </footer>
        </section>
      </div>
    </div>`;
  document.body.append(productDialog);
  const productTitle=productDialog.querySelector("[data-product-title]");
  const productCategory=productDialog.querySelector("[data-product-category]");
  const productBrand=productDialog.querySelector("[data-product-brand]");
  const productOverviewName=productDialog.querySelector("[data-product-overview-name]");
  const productDescription=productDialog.querySelector("[data-product-description]");
  const productFacts=productDialog.querySelector("[data-product-facts]");
  const productOptionCount=productDialog.querySelector("[data-product-option-count]");
  const productPlanList=productDialog.querySelector("[data-product-plan-list]");
  const productPrice=productDialog.querySelector("[data-product-price]");
  const productStock=productDialog.querySelector("[data-product-stock]");
  const productClose=productDialog.querySelector(".product-detail-close");
  const productAdd=productDialog.querySelector(".product-detail-add");
  let activeProduct=null;
  let activePlans=[];
  let activeTrigger=null;
  let syncCard;
  let activeScrollY=0;
  const selectedPlans=new Map();
  const currentProductPlan=()=>activePlans.find(plan=>planKey(plan)===productPlanList.querySelector("input:checked")?.value);
  const updateProductDialog=event=>{
    const item=currentProductPlan();
    if(!item)return;
    productPrice.textContent=money(item.price);
    productStock.textContent=stockText(item);
    productStock.className="";
    productStock.classList.add(item.available?"is-available":"is-unavailable");
    productAdd.disabled=!item.available;
    productAdd.setAttribute("aria-label",`Thêm ${item.name} · ${item.planName} vào giỏ hàng`);
    if (event?.type==="change"){
      selectedPlans.set(activeProduct,planKey(item));
      syncCard?.();
    }
  };
  const closeProductDialog=({restore=true}={})=>{
    if(!productDialog.open)return;
    productDialog.close();
    if(restore)window.scrollTo(0,activeScrollY);
    activeTrigger?.focus({preventScroll:true});
  };
  const renderProductPlans=plans=>{
    const requested=selectedPlans.get(activeProduct);
    const selected=plans.find(plan=>planKey(plan)===requested&&plan.available)||plans[0];
    productPlanList.innerHTML=plans.map(plan=>{
      const unavailable=!plan.available;
      return `<label class="product-plan-option${unavailable?" is-unavailable":""}">
        <input type="radio" name="product-plan" value="${escapeText(planKey(plan))}" ${plan===selected?"checked":""} ${unavailable?"disabled":""}/>
        <span class="product-plan-copy"><strong>${escapeText(plan.planName||"Gói tiêu chuẩn")}</strong><small>${escapeText(planTerm(plan))}</small></span>
        <span class="product-plan-side"><strong>${money(plan.price)}</strong><small>${escapeText(stockText(plan))}</small></span>
        <span class="product-plan-check" aria-hidden="true">${icon("M5 12.5 9.5 17 19 6.5")}</span>
      </label>`;
    }).join("");
    updateProductDialog();
  };
  function openProductDetails(groupId,plans,trigger,onChange){
    syncCard=onChange;
    if(!plans?.length)return;
    const first=plans[0];
    activeProduct=groupId;
    activePlans=plans;
    activeTrigger=trigger||document.activeElement;
    activeScrollY=window.scrollY;
    productTitle.textContent=first.name;
    productCategory.textContent=first.category||defaultCategory;
    const pic=node("img");
    pic.src=imageFor(first.name,groupId);
    pic.alt="Minh họa "+first.name;
    pic.width=pic.height=306;
    productBrand.replaceChildren(pic);
    productOverviewName.textContent=first.name;
    productDescription.textContent=first.description?.trim()||"";
    productDescription.hidden=!productDescription.textContent;
    productFacts.textContent=stockLabel(plans);
    productOptionCount.textContent=plans.length+" gói";
    renderProductPlans(plans);
    productDialog.showModal();
    productPlanList.scrollTop=0;
    productPlanList.querySelector("input:checked")?.closest("label")?.scrollIntoView({block:"nearest"});
    productDescription.parentElement.scrollTop=0;
    productClose.focus({preventScroll:true});
  }
  productPlanList.addEventListener("change",updateProductDialog);
  productAdd.addEventListener("click",()=>{
    const item=currentProductPlan();
    if(!item?.available)return;
    closeProductDialog({restore:false});
    load({productId:item.productId,months:item.months,name:item.name,planName:item.planName,action:"add"});
  });
  productClose.addEventListener("click",()=>closeProductDialog());
  productDialog.addEventListener("cancel",event=>{event.preventDefault();closeProductDialog();});
  productDialog.addEventListener("click",event=>{if(event.target===productDialog)closeProductDialog();});
  const body=cartPage?.querySelector(".cart-body");
  const feedback=cartPage?.querySelector(".cart-feedback");
  const summary=cartPage?.querySelector(".cart-summary");
  const checkout=summary?.querySelector("[data-checkout]");
  const retry=summary?.querySelector("[data-reload]");
  const notice=summary?.querySelector(".cart-notice");
  const priceNote=notice?.textContent;
  const summaryCount=summary?.querySelector("[data-summary-count]");
  const summaryTotal=summary?.querySelector("[data-summary-total]");
  const updates=typeof BroadcastChannel==="function" ? new BroadcastChannel("diemanh-cart") : null;
  let scope=null;
  let busy=false;
  let refreshPending=false;
  let resolveSession;
  const sessionReady=new Promise(resolve=>{resolveSession=resolve;});

  function updateBadge(cart) {
    scope=cart?.scope;
    const count=cart?.count || 0;
    if (!badge) return;
    badge.hidden=!count;
    badge.textContent=count>99?"99+":String(count);
    trigger.setAttribute("aria-label",count ? "Giỏ hàng, "+count+" sản phẩm" : "Giỏ hàng");
  }
  function savePendingPlan(plan) {
    if (!plan) return "";
    try {
      const key=crypto.randomUUID();
      sessionStorage.setItem("plan-"+key,JSON.stringify({...plan,expires:Date.now()+900000}));
      return key;
    } catch { return ""; }
  }
  function showGuest(plan) {
    updateBadge(null);
    const pendingKey=savePendingPlan(plan);
    const accountUrl="account.html"+(pendingKey?"?gio="+encodeURIComponent(pendingKey):"?from=cart");
    if (!cartPage) {
      location.assign(accountUrl+"#tai-khoan");
      return;
    }
    summary.hidden=true;
    feedback.textContent="";
    const login=document.querySelector(".site-account[data-account-link]");
    if (login) login.href=accountUrl+"#tai-khoan";
    const description=plan ? escapeText([plan.name||catalog[plan.productId]?.name||"Tài khoản phần mềm",plan.planName].filter(Boolean).join(" · "))
      : "Sản phẩm đã chọn sẽ được lưu trong tài khoản của bạn.";
    body.innerHTML=`<div class="cart-message">${cartIcon}
      <h2>${plan?"Đăng nhập để thêm sản phẩm":"Đăng nhập để xem giỏ hàng"}</h2>
      <p>${description}</p>
      <a class="cart-action" href="${accountUrl}#tai-khoan">Đăng nhập</a>
      <a class="cart-register" href="${accountUrl}#dang-ky">Tạo tài khoản</a>
    </div>`;
  }
  function showCheckout(warning="") {
    checkout.hidden=!!warning;
    retry.hidden=!warning;
    notice.textContent=warning||priceNote;
    notice.classList.toggle("is-warning",!!warning);
  }

  function render(cart) {
    updateBadge(cart);
    if (!cartPage) return;
    summary.hidden=!cart.items.length;
    // Keep the post-add confirmation in place so the first quantity edit stays under the pointer.
    if (feedback.textContent) {
      feedback.classList.remove("is-warning");
      feedback.textContent=cart.items.length?"Đã cập nhật giỏ hàng.":"";
    }
    if (!cart.items.length) {
      body.innerHTML=`<div class="cart-message cart-empty">${cartIcon}
        <h2>Giỏ hàng đang trống</h2>
        <p>Chọn một gói trong cửa hàng để thêm vào giỏ.</p>
        <a class="cart-action" href="shop.html#danh-muc">Xem cửa hàng</a>
      </div>`;
      return;
    }
    const limits=cart.limits||[];
    body.innerHTML=`<div class="cart-table">
      <div class="cart-columns" aria-hidden="true">
        <span>Sản phẩm</span><span>Đơn giá</span><span>Số lượng</span><span>Thành tiền</span>
      </div>
      <ul class="cart-items">${cart.items.map((item,i)=>lineItem(item,limits[i])).join("")}</ul>
    </div>`;
    summaryCount.textContent=`(${cart.count} sản phẩm)`;
    summaryTotal.textContent=money(cart.subtotal);
    const unknown=cart.items.some((_,i)=>!limits[i]?.allowed && limits[i]?.quantity==null);
    if (unknown) showCheckout("Chưa xác nhận được tồn kho. Vui lòng thử lại.");
    else if (!cart.canCheckout) showCheckout("Giảm số lượng hoặc xóa gói không đủ hàng để thanh toán.");
    else showCheckout();
  }

  async function load(change) {
    if (busy) {
      if (!change) refreshPending=true;
      return;
    }
    busy=true;
    const focus=document.activeElement;
    const row=focus?.closest(".cart-line");
    const position=row ? [...row.parentElement.children].indexOf(row) : -1;
    const action=focus?.dataset.action;
    const reloading=focus?.hasAttribute("data-reload");
    if (cartPage) {
      // Keep the last confirmed prices on screen while the server updates the cart.
      body.setAttribute("aria-busy","true");
      checkout.inert=true;
      retry.disabled=true;
    }
    try {
      await sessionReady;
      if (change && !scope) return showGuest(change);
      const cart=await api("/cart",change ? {...change,scope} : undefined);
      render(cart);
      if (change) updates?.postMessage("items");
      if (!cartPage && change?.action==="add") {
        const target=new URL("cart.html",location.href);
        target.searchParams.set("added","1");
        location.assign(target.href);
      }
      return cart;
    } catch (error) {
      if (error.message==="login_required") return showGuest(cartPage ? null : change);
      if (error.message==="account_changed") {
        location.reload();
        return;
      }
      if (!cartPage) {
        const target=new URL("cart.html",location.href);
        target.searchParams.set("error",error.message||"cart");
        location.assign(target.href);
        return;
      }
      const message=cartError(error.message);
      feedback.textContent="";
      if (!summary.hidden && error.message!=="banned") {
        // A failed response can leave the outcome of a write unknown. Read before retrying it.
        for (const button of body.querySelectorAll("button[data-action]")) button.disabled=true;
        showCheckout(message);
        return;
      }
      summary.hidden=true;
      body.innerHTML=`<div class="cart-message">${cartIcon}<h2>Chưa tải được giỏ hàng</h2>
        <p role="alert">${message}</p><button type="button" class="cart-action" data-reload>Tải lại giỏ hàng</button></div>`;
    } finally {
      busy=false;
      if (cartPage) {
        checkout.inert=false;
        retry.disabled=false;
        body.setAttribute("aria-busy","false");
        if (position!==-1 && !focus.isConnected && document.activeElement===document.body) {
          const rows=body.querySelectorAll(".cart-line");
          const nextRow=rows[Math.min(position,rows.length-1)];
          const next=nextRow?.querySelector(`[data-action="${action}"]:enabled`) || nextRow?.querySelector("button:enabled");
          (next || body.querySelector("a,button"))?.focus({preventScroll:true});
        } else if (reloading) {
          (summary.hidden ? body.querySelector("a,button") : checkout.hidden ? retry : checkout)?.focus({preventScroll:true});
        }
        if (refreshPending) {
          refreshPending=false;
          load();
        }
      }
    }
  }
  const pickers=document.querySelectorAll(".plan-picker");
  const monthly=document.querySelectorAll("[data-catalog-price]");
  const store=storefront({
    openDetails:openProductDetails,cartIcon,planKey,selected:selectedPlans,
    checkGroups:ids=>api("/catalog?"+new URLSearchParams(ids.map(id=>["group",id]))),
    add:({productId,months,name,planName})=>load({productId,months,name,planName,action:"add"})
  });
  let renderRequest=0;
  async function showPrices(){
    if(!pickers.length&&!monthly.length&&!store)return;
    const own=++renderRequest;
    try {
      const {items}=await api("/catalog");
      if(own!==renderRequest)return;
      if (store) {
        store.display(items,showPrices);
        return;
      }
      const featured=items.filter(p=>p.groupId==="creative-cloud");
      const first=featured.find(p=>p.builtin&&p.months===1)||featured[0];
      const name=first?.name||catalog["creative-cloud"].name;
      const title=document.querySelector(".ms-single-product_title");
      if(title) {
        title.textContent=name;
        document.title=name+" — Thằng Bán Xẻng";
      }
      for(const el of document.querySelectorAll(".woocommerce-product-details__short-description p")){
        el.dataset.fallback??=el.textContent;
        el.textContent=first?.description||el.dataset.fallback;
      }
      for(const label of monthly)label.textContent=first?format.format(first.price):"—";
      for(const picker of pickers)setupPicker(picker,cartIcon,load,featured);
    } catch {
      if(own!==renderRequest)return;
      for(const label of monthly)label.textContent="—";
      store?.error(showPrices);
      for(const picker of pickers){
        picker.innerHTML='<p role="alert">Chưa tải được các gói.</p><button type="button" class="cart-action">Thử lại</button>';
        picker.querySelector("button").onclick=showPrices;
      }
    }
  }
  showPrices();
  if (cartPage) window.addEventListener("pageshow",event=>{
    if (event.persisted) load();
  });
  retry?.addEventListener("click",()=>load());
  body?.addEventListener("click",event=>{
    if (event.target.closest("a")) return;
    const button=event.target.closest("button");
    if (!button || busy) return;
    if (button.hasAttribute("data-reload")) return load();
    const row=button.closest("li");
    if (!row) return;
    const {product,months}=row.dataset;
    load({productId:product,months:Number(months),action:button.dataset.action});
  });
  if (updates) updates.onmessage=async({data})=>{
    if (data==="session") return location.reload();
    if (data==="wallet") return walletChanged?.();
    if (data==="prices") return cartPage ? load() : showPrices();
    if (data==="items") {
      if (cartPage) return load();
      try { updateBadge((await api()).cart); } catch { updateBadge(null); }
    }
  };
  const query=new URLSearchParams(location.search);
  return {
    ready(cart) {
      updateBadge(cart);
      resolveSession();
      if (!cartPage && location.hash!=="#gio-hang") return;
      const key=query.get("gio") ? "plan-"+query.get("gio") : "";
      let plan;
      try {
        if (!key) throw new Error("missing");
        plan=JSON.parse(sessionStorage.getItem(key));
        sessionStorage.removeItem(key);
      } catch { /* No pending selection. */ }
      if (cartPage) {
        const target=new URL(location.href);
        target.searchParams.delete("gio");
        target.searchParams.delete("added");
        target.searchParams.delete("error");
        history.replaceState(null,"",target.pathname+target.search+target.hash);
      } else history.replaceState(null,"",location.pathname);
      if (cart && plan?.expires>Date.now() && (catalog[plan.productId]?.terms.includes(plan.months) ||
          (/^account-[0-9a-f-]{36}$/.test(plan.productId) && plan.months===1))) {
        load({productId:plan.productId,months:plan.months,name:plan.name,planName:plan.planName,action:"add"});
      } else {
        load().then(current=>{
          if (!cartPage || !current) return;
          if (query.has("error")) {
            feedback.classList.add("is-warning");
            feedback.textContent=cartError(query.get("error"));
          } else if (query.has("added") && current.count) {
            feedback.textContent="Đã thêm sản phẩm vào giỏ.";
          }
        });
      }
    },
    homeAfterLogin() {
      updates?.postMessage("session");
      if (query.has("gio")) return "/cart.html?gio="+encodeURIComponent(query.get("gio"));
      return query.get("from")==="cart" ? "/cart.html" : "/";
    },
    signedOut() {
      updateBadge(null);
      body?.replaceChildren();
      updates?.postMessage("session");
    }
  };
}
