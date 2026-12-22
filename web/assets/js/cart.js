import {catalog, maxQuantity} from "./catalog.js";
import {defaultCategory, knownCategories} from "./catalog-categories.js";
import {node} from "./orders.js";

const format = new Intl.NumberFormat("vi-VN");
const money = value => format.format(value) + " ₫";
const icon = path => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const minus = icon("M5 12h14");
const plus = icon("M5 12h14M12 5v14");
const trash = icon("M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7");

const escapeText=value=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const stockText=p=>p.quantity===null?"Chưa xác nhận được tồn kho":!p.quantity?"Hết hàng":
  "Còn "+p.quantity+" tài khoản"+(p.available?"":" · Tạm dừng");
const planKey=item=>item.productId+"|"+item.months;
function setupPicker(picker,cartIcon,add,plans,selection){
  const group=picker.dataset.product;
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
    <button type="button" class="cart-action cart-add" aria-haspopup="dialog">${cartIcon}Thêm vào giỏ</button>`;
  const current=()=>plans.find(p=>planKey(p)===picker.querySelector("input:checked")?.value);
  const links=picker.closest("article")?.querySelectorAll('a[href^="shop-details.html"]')||[];
  const update=()=>{
    const item=current();
    picker.querySelector(".account-stock").textContent=stockText(item);
    picker.querySelector("button").disabled=!item.available;
    picker.querySelector("output").textContent=money(item.price);
    picker.querySelector(".plan-price span").textContent=termsOnly&&item.months>1?
      "≈ "+money(Math.round(item.price/item.months))+"/tháng":"Giá minh họa";
    for(const link of links)link.search=item.builtin?"?thang="+item.months:"?goi="+encodeURIComponent(planKey(item));
  };
  picker.onchange=update;
  picker.querySelector("button").onclick=()=>{
    const {productId,months,name,planName}=current();
    add({productId,months,name,planName,action:"add"});
  };
  update();
}

function lineItem({productId,months,quantity,price,total,name,kind,planName},limit) {
  const product=catalog[productId]||{name,image:"assets/images/icon/account-product.svg"};
  const title=escapeText(name||product.name);
  const term=escapeText(planName||(kind==="account"?"Tài khoản":months+" tháng"));
  const label=title+" "+term;
  return `<li class="cart-line" data-product="${productId}" data-months="${months}">
    <div class="cart-details">
      <img src="${product.image}" width="56" height="56" alt=""/>
      <div><h3>${title}</h3><p>${term} · ${money(price)}</p>
        ${limit.allowed?"":'<p class="cart-stock-error">Không đủ hàng hoặc sản phẩm đang tạm dừng.</p>'}</div>
    </div>
    <div class="cart-controls">
      <div class="cart-stepper" role="group" aria-label="Số lượng ${label}">
        <button type="button" data-action="decrease" aria-label="Giảm số lượng ${label}" ${quantity===1?"disabled":""}>${minus}</button>
        <span>${quantity}</span>
        <button type="button" data-action="add" aria-label="Tăng số lượng ${label}" ${quantity>=maxQuantity || !limit.canAdd?"disabled":""}>${plus}</button>
      </div>
      <button type="button" class="cart-remove" data-action="remove" aria-label="Xóa ${label}">${trash}Xóa</button>
      <strong>${money(total)}</strong>
    </div>
  </li>`;
}

export function setupCart(api) {
  const trigger=document.querySelector(".cart-trigger");
  const badge=trigger.querySelector(".cart-badge");
  const cartIcon=trigger.querySelector("svg").outerHTML;
  const dialog=document.createElement("dialog");
  dialog.id="shop-cart";
  dialog.className="cart-drawer";
  dialog.setAttribute("aria-labelledby","cart-title");
  dialog.innerHTML=`
    <div class="cart-heading">
      <h2 id="cart-title">Giỏ hàng</h2>
      <button type="button" class="cart-close" aria-label="Đóng giỏ hàng" autofocus>${icon("M5 5l14 14M5 19 19 5")}</button>
    </div>
    <div class="cart-body"></div>
    <p class="cart-feedback" role="status" aria-live="polite"></p>
    <div class="cart-summary" hidden>
      <div><span>Tạm tính</span><strong></strong></div>
      <p>Giá minh họa. Cửa hàng chưa thu tiền thật.</p>
      <a class="cart-action" href="checkout.html">Thanh toán ${icon("M4 12h16m-6-6 6 6-6 6")}</a>
      <button type="button" class="cart-continue">Tiếp tục xem sản phẩm</button>
    </div>`;
  document.body.append(dialog);
  const body=dialog.querySelector(".cart-body");
  const feedback=dialog.querySelector(".cart-feedback");
  const summary=dialog.querySelector(".cart-summary");
  const closeButton=dialog.querySelector(".cart-close");
  const updates=typeof BroadcastChannel==="function" ? new BroadcastChannel("diemanh-cart") : null;
  let scope=null;
  let busy=false;
  let resolveSession;
  const sessionReady=new Promise(resolve=>{resolveSession=resolve;});

  function updateBadge(cart) {
    scope=cart?.scope;
    const count=cart?.count || 0;
    badge.hidden=!count;
    badge.textContent=count>99?"99+":String(count);
    trigger.setAttribute("aria-label",count ? "Giỏ hàng, "+count+" sản phẩm" : "Giỏ hàng");
  }
  function showGuest(plan) {
    updateBadge(null);
    summary.hidden=true;
    const description=plan ? escapeText([plan.name||catalog[plan.productId]?.name||"Tài khoản phần mềm",plan.planName].filter(Boolean).join(" · "))
      : "Sản phẩm đã chọn sẽ được lưu trong tài khoản của bạn.";
    body.innerHTML=`<div class="cart-message">${cartIcon}
      <h3>${plan?"Đăng nhập để thêm sản phẩm":"Đăng nhập để xem giỏ hàng"}</h3>
      <p>${description}</p>
      <a class="cart-action" href="account.html?gio#tai-khoan">Đăng nhập</a>
      <a class="cart-register" href="account.html?gio#dang-ky">Tạo tài khoản</a>
    </div>`;
    // Only carry the chosen term through this tab's sign-in. Cart data lives on the server.
    for (const link of body.querySelectorAll("a")) {
      link.addEventListener("click",event=>{
        if (!plan || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        try {
          const key=crypto.randomUUID();
          sessionStorage.setItem("plan-"+key,JSON.stringify({...plan,expires:Date.now()+900000}));
          link.search="?gio="+key;
        } catch { /* Storage may be disabled. Sign-in still works. */ }
      });
    }
  }
  function render(cart,change) {
    updateBadge(cart);
    summary.hidden=!cart.items.length;
    if (!cart.items.length) {
      body.innerHTML=`<div class="cart-message">${cartIcon}
        <h3>Giỏ hàng đang trống</h3>
        <p>Chọn gói phần mềm hoặc tài khoản để thêm vào giỏ.</p>
        <a class="cart-action" href="shop.html#danh-muc">Xem cửa hàng</a>
      </div>`;
      return;
    }
    body.innerHTML=`<ul class="cart-items">${cart.items.map((item,i)=>lineItem(item,cart.limits[i])).join("")}</ul>`;
    summary.querySelector("a").hidden=!cart.canCheckout;
    summary.querySelector("p").textContent=cart.canCheckout?"Giá minh họa. Cửa hàng chưa thu tiền thật.":"Hãy giảm số lượng hoặc xóa sản phẩm đang thiếu hàng.";
    summary.querySelector("span").textContent=`Tạm tính (${cart.count} sản phẩm)`;
    summary.querySelector("strong").textContent=money(cart.subtotal);
    if (change) {
      const label=change.action==="remove"?"Đã xóa":change.action==="add"?"Đã thêm":"Đã giảm số lượng";
      feedback.textContent=label+" "+(change.planName?"gói "+change.planName:"sản phẩm")+(change.action==="add"?" vào giỏ.":".");
    }
  }

  async function load(change) {
    if (busy) return;
    busy=true;
    const wasOpen=dialog.open;
    const focus=document.activeElement || document.body;
    const position=[...body.querySelectorAll("li")].indexOf(focus.closest("li"));
    const action=focus.dataset.action;
    if (!wasOpen) {
      summary.hidden=true;
      body.innerHTML='<div class="cart-loading" role="status">Đang tải giỏ hàng…</div>';
      dialog.showModal();
    }
    feedback.textContent="";
    body.setAttribute("aria-busy","true");
    try {
      await sessionReady;
      if (change && !scope) return showGuest(change);
      const cart=await api("/cart",change ? {...change,scope} : undefined);
      render(cart,change);
      if (change) updates?.postMessage("items");
    } catch (error) {
      if (error.message==="login_required") return showGuest(wasOpen ? null : change);
      if (error.message==="account_changed") {
        location.reload();
        return;
      }
      const message=error.message==="banned"?"Tài khoản đang bị khóa. Vui lòng liên hệ cửa hàng.":
        error.message==="write_conflict"?"Giỏ hàng vừa thay đổi ở tab khác. Hãy tải lại giỏ.":
        error.message==="stock_limit"?"Số lượng đã vượt tồn kho hoặc sản phẩm đang tạm dừng.":
        error.message==="stock_unavailable"?"Chưa thể xác nhận số lượng với nhà cung cấp. Hãy thử lại sau.":
        error.message==="cart_limit" ? `Giới hạn mỗi loại là ${maxQuantity} sản phẩm.`
        : "Chưa xác nhận được giỏ hàng. Hãy tải lại để kiểm tra.";
      summary.hidden=true;
      body.innerHTML=`<div class="cart-message"><h3>Chưa cập nhật được giỏ</h3>
        <p role="alert">${message}</p><button type="button" class="cart-action" data-reload>Tải lại giỏ</button></div>`;
    } finally {
      busy=false;
      body.setAttribute("aria-busy","false");
      if (dialog.open && position!==-1) {
        const rows=body.querySelectorAll("li");
        const row=rows[Math.min(position,rows.length-1)];
        const next=row?.querySelector(`[data-action="${action}"]:enabled`) || row?.querySelector("button:enabled");
        (next || body.querySelector("a,button") || closeButton).focus({preventScroll:true});
      }
    }
  }

  for (const button of document.querySelectorAll(".cart-trigger,[data-open-cart]"))
    button.addEventListener("click",()=>load());
  const pickers=document.querySelectorAll(".plan-picker");
  const monthly=document.querySelectorAll("[data-catalog-price]");
  let accountCategoryFilter="", accountSearchQuery="";
  function showAccounts(items) {
    const area=document.getElementById("account-products");
    if (!area) return;
    const grid=area.querySelector(".account-products-grid");
    const selected=new Map([...grid.querySelectorAll(".plan-picker")].map(el=>[el.dataset.product,el.querySelector("input:checked")?.value]));
    const allGroups=new Map();
    const categorySet=new Set();
    for(const item of items){
      const cat=item.category||defaultCategory;
      categorySet.add(cat);
      if(!allGroups.has(item.groupId))allGroups.set(item.groupId,[]);
      allGroups.get(item.groupId).push(item);
    }
    area.hidden=allGroups.size===0;
    const rank=name=>name===defaultCategory?2:knownCategories.includes(name)?0:1;
    const categories=[...categorySet].sort((a,b)=>{
      const diff=rank(a)-rank(b);
      if(diff)return diff;
      if(rank(a)===0)return knownCategories.indexOf(a)-knownCategories.indexOf(b);
      return a.localeCompare(b,"vi");
    });
    if(accountCategoryFilter && !categorySet.has(accountCategoryFilter)) accountCategoryFilter="";
    let tools=area.querySelector(".account-filter-tools");
    if(categories.length>1 || allGroups.size>=4){
      if(!tools){
        tools=node("div",undefined,"account-filter-tools");
        const search=document.createElement("input");
        search.type="search";search.className="account-filter-search";
        search.placeholder="Tìm tài khoản hoặc phân loại";
        search.setAttribute("aria-label","Tìm tài khoản hoặc phân loại");
        search.maxLength=120;
        const select=document.createElement("select");
        select.className="account-filter-select";
        select.setAttribute("aria-label","Lọc theo phân loại");
        search.oninput=()=>{accountSearchQuery=search.value;renderAccountCards();};
        select.onchange=()=>{accountCategoryFilter=select.value;renderAccountCards();};
        tools.append(search,select);
        grid.before(tools);
      }
      const [search,select]=tools.children;
      if(search.value!==accountSearchQuery) search.value=accountSearchQuery;
      select.replaceChildren(new Option("Tất cả phân loại",""));
      for(const cat of categories) select.add(new Option(cat,cat));
      select.value=accountCategoryFilter;
    }else if(tools){
      tools.remove();
      accountCategoryFilter="";
      accountSearchQuery="";
    }
    function renderAccountCards(){
      const q=accountSearchQuery.trim().toLocaleLowerCase("vi");
      const frag=document.createDocumentFragment();
      let shown=0;
      for(const [id,plans] of allGroups){
        const item=plans[0];
        const cat=item.category||defaultCategory;
        if(accountCategoryFilter && cat!==accountCategoryFilter) continue;
        if(q && ![item.name,item.description,cat,...plans.map(p=>p.planName)].join(" ").toLocaleLowerCase("vi").includes(q)) continue;
        const row=node("article",undefined,"account-product");
        const img=node("img");
        img.src="assets/images/icon/account-product.svg";img.width=img.height=48;img.alt="";
        const picker=node("div",undefined,"plan-picker");
        picker.dataset.product=id;
        row.append(img,node("span",cat,"account-category"),node("h3",item.name),node("p",item.description),picker);
        frag.append(row);
        setupPicker(picker,cartIcon,load,plans,selected.get(id));
        shown++;
      }
      if(!shown && allGroups.size) frag.append(node("p","Không tìm thấy sản phẩm phù hợp với bộ lọc.","account-empty"));
      grid.replaceChildren(frag);
    }
    renderAccountCards();
  }
  let renderRequest=0;
  async function showPrices(){
    if(!pickers.length&&!monthly.length)return;
    const own=++renderRequest;
    try {
      const {items}=await api("/catalog");
      if(own!==renderRequest)return;
      const featured=items.filter(p=>p.groupId==="creative-cloud");
      const first=featured.find(p=>p.builtin&&p.months===1)||featured[0];
      const defaultName=catalog["creative-cloud"].name;
      const name=first?.name||defaultName;
      const card=document.querySelector(".catalog-product#creative-cloud");
      if(card)card.hidden=!first;
      for(const el of document.querySelectorAll("#product-title a,.ms-single-product_title,.title a[href^='shop.html#creative-cloud']")){
        el.textContent=name;
      }
      for(const el of document.querySelectorAll(".catalog-cover,a[aria-label][href^='shop.html#creative-cloud']"))
        el.setAttribute("aria-label","Xem "+name);
      const offer=document.getElementById("offer-title");
      if(offer&&name!==defaultName){offer.setAttribute("aria-label",name);offer.textContent=name;}
      for(const el of document.querySelectorAll(".catalog-info>p,.woocommerce-product-details__short-description p")){
        el.dataset.fallback??=el.textContent;
        el.textContent=first?.description||el.dataset.fallback;
      }
      if(document.querySelector(".ms-single-product_title"))document.title=name+" — Thằng Bán Xẻng";
      for(const label of monthly){
        label.textContent=first?format.format(first.price):"—";
        const tag=label.parentElement.querySelector(".price-tag")||document.querySelector("[data-offer-term]");
        if(tag)tag.textContent=first?" / "+(first.planName==="1 tháng"?"tháng":first.planName):"";
      }
      showAccounts(items.filter(p=>p.groupId!=="creative-cloud"));
      for(const picker of pickers)setupPicker(picker,cartIcon,load,featured);
    } catch {
      if(own!==renderRequest)return;
      for(const label of monthly)label.textContent="—";
      for(const picker of pickers){
        picker.innerHTML='<p role="alert">Chưa tải được các gói.</p><button type="button" class="cart-action">Thử lại</button>';
        picker.querySelector("button").onclick=showPrices;
      }
    }
  }
  showPrices();
  closeButton.addEventListener("click",()=>dialog.close());
  dialog.addEventListener("click",event=>{
    if (event.target===dialog && event.clientX<dialog.getBoundingClientRect().left) dialog.close();
  });
  summary.querySelector("button").addEventListener("click",()=>dialog.close());
  body.addEventListener("click",event=>{
    if (event.target.closest("a")) {
      dialog.close();
      return;
    }
    const button=event.target.closest("button");
    if (!button || busy) return;
    if (button.hasAttribute("data-reload")) return load();
    const {product,months}=button.closest("li").dataset;
    load({productId:product,months:Number(months),action:button.dataset.action});
  });
  if (updates) updates.onmessage=async({data})=>{
    if (data==="session") return location.reload();
    if (data==="prices"||data==="items") showPrices();
    if (dialog.open) return load();
    try { updateBadge((await api()).cart); } catch { updateBadge(null); }
  };
  const query=new URLSearchParams(location.search);
  return {
    ready(cart) {
      updateBadge(cart);
      resolveSession();
      if (location.hash!=="#gio-hang") return;
      const key="plan-"+query.get("gio");
      let plan;
      try {
        plan=JSON.parse(sessionStorage.getItem(key));
        sessionStorage.removeItem(key);
      } catch { /* No pending selection. */ }
      history.replaceState(null,"",location.pathname);
      if (cart && plan?.expires>Date.now() && (catalog[plan.productId]?.terms.includes(plan.months) ||
          (/^account-[0-9a-f-]{36}$/.test(plan.productId) && plan.months===1))) {
        load({productId:plan.productId,months:plan.months,action:"add"});
      } else load();
    },
    homeAfterLogin() {
      updates?.postMessage("session");
      return query.has("gio") ? "/?gio="+encodeURIComponent(query.get("gio"))+"#gio-hang" : "/";
    },
    signedOut() {
      updateBadge(null);
      dialog.close();
      body.replaceChildren();
      updates?.postMessage("session");
    }
  };
}
