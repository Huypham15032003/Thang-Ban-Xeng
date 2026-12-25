import {knownCategories,defaultCategory} from "./catalog-categories.js";
import {imageFor,artKey} from "./product-art.js";
import {node,money} from "./orders.js";

const keys=["ai","thiet-ke","luu-tru","bao-mat","hoc-tap","giai-tri","lien-lac","van-phong","khac"];
const categoryIcons={
  all:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  ai:"M10 3Q11 11 19 12Q11 13 10 21Q9 13 1 12Q9 11 10 3ZM19 2v6m-3-3h6",
  "thiet-ke":"M3 21l4-13 10-4 4 4-4 10-14 3 7-7M16 5l4 4 M13 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  "luu-tru":"M7 18h11a4 4 0 0 0 0-8 7 7 0 0 0-13-1 4.6 4.6 0 0 0 2 9Z",
  "bao-mat":"M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM9 12l2 2 4-5",
  "hoc-tap":"M2 9 12 4l10 5-10 5zM6 11v6q6 4 12 0v-6M22 10v7",
  "giai-tri":"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM10 8l6 4-6 4z",
  "lien-lac":"M21 11a9 9 0 0 1-12 8l-6 2 1.5-6A9 9 0 1 1 21 11ZM8 10h8M8 14h5",
  "van-phong":"M2 7h20v13H2z M8 7V4h8v3 M2 12q10 4 20 0M12 13v3",
  khac:"M4 12h.1m7.9 0h.1m7.9 0h.1"
};
const fold=s=>String(s??"").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replaceAll("đ","d").trim();
const simplify=s=>fold(s).replace(/[^a-z0-9]+/g,"");
const pathIcon=d=>`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${d}"/></svg>`;

export function productGroups(items) {
  const groups=new Map();
  for(const item of items) {
    if(!item?.name || item.deleted || (item.visible!==undefined && !item.visible) ||
       !item.productId || !Number.isSafeInteger(item.price) || item.price<=0) continue;
    const id=item.groupId||item.productId;
    if(!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(item);
  }
  return Array.from(groups,([id,plans])=>{
    const {name,category=defaultCategory,description}=plans[0];
    plans.sort((a,b)=>Number(!!b.available)-Number(!!a.available)||a.price-b.price);
    const available=plans.filter(p=>p.available);
    const price=plans[0].price;
    const search=fold([name,artKey(name,id),category,description,...plans.map(p=>p.planName)].join(" "));
    return {id,name,category,plans,price,search,compact:simplify(search),inStock:!!available.length};
  });
}

export function visibleGroups(groups,{category="",query="",stock=false,order=""}={}) {
  const term=fold(query),key=simplify(query);
  const shown=groups.filter(g=>(!stock||g.inStock) && (!category||g.category===category) &&
    (!term||g.search.includes(term)||(key && g.compact.includes(key))));
  if(order==="az") return shown.sort((a,b)=>a.name.localeCompare(b.name,"vi"));
  if(order==="asc"||order==="desc") return shown.sort((a,b)=>(a.price-b.price)*(order==="asc"?1:-1));
  return shown.sort((a,b)=>Number(b.inStock)-Number(a.inStock));
}

export function stockLabel(plans) {
  const unknown=plans.some(p=>!Number.isSafeInteger(p.quantity)||p.quantity<0);
  const count=plans.reduce((n,p)=>n+(p.available && p.quantity>0?p.quantity:0),0);
  if(count>0) return `Còn ${count.toLocaleString("vi-VN")}${unknown?"+":""} tài khoản`;
  return unknown?"Chưa rõ tồn kho":"Hết hàng";
}

export function storefront({openDetails,add,checkGroups,selected,planKey,cartIcon}) {
  const area=document.getElementById("account-products");
  if(!area)return null;
  const grid=area.querySelector("[data-products]");
  const featured=area.hasAttribute("data-featured");
  const query=document.querySelector(".product-search input");
  const category=document.querySelector("[data-category-select]");
  const buttons=document.querySelector("[data-categories]");
  const stock=area.querySelector("[name=available]");
  const order=area.querySelector("[name=order]");
  const params=new URLSearchParams(location.search);
  let groups=[],version=0;
  const requested=new Set();
  const pending=new Set();
  const needsStock=g=>g.plans.some(p=>p.quantity==null);
  const progress=node("p",undefined,"stock-progress");
  progress.setAttribute("role","status");
  grid.before(progress);
  let checking=false;
  const watcher=typeof IntersectionObserver==="function" ? new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries) {
      const id=target.dataset.group;
      if(!target.isConnected)continue;
      if(isIntersecting && !requested.has(id)) pending.add(id);
      else pending.delete(id);
    }
    checkVisible();
  },{rootMargin:"120px"}) : null;
  // Only verify stale cards entering view, or matching an explicit availability filter.
  async function checkVisible(){
    if(checking || !pending.size)return;
    const ids=[...pending].slice(0,8);
    const stamp=version;
    checking=true;
    for(const id of ids){pending.delete(id);requested.add(id);}
    try {
      const fresh=productGroups((await checkGroups(ids)).items);
      if(stamp!==version)return;
      for(const product of fresh){
        const old=groups.find(g=>g.id===product.id);
        if(!old || !product.plans.some(p=>p.quantity!=null))continue;
        Object.assign(old,product);
        const tile=Array.from(grid.children).find(el=>el.dataset.group===old.id);
        if(tile && !tile.contains(document.activeElement))tile.replaceWith(card(old,4));
      }
      if(stock?.checked || order?.value==="asc" || order?.value==="desc")render();
    } catch {
      // Leave the retry on each card and avoid an empty loading state after a network failure.
      if(stamp===version && stock?.checked){
        stock.checked=false;
        render();
        progress.textContent="Chưa kiểm tra được tồn kho. Đang hiển thị tất cả trạng thái.";
      }
    }
    finally {
      checking=false;
      if(!pending.size && stock?.checked)progress.textContent="";
      checkVisible();
    }
  }
  let filter=knownCategories[keys.indexOf(params.get("nhom"))]||params.get("nhom")||"";
  if(query) query.value=(params.get("q")||"").slice(0,120);

  function card(group,index) {
    const {id,name}=group;
    const row=node("article",undefined,"product-tile");
    row.dataset.group=id;
    const titleId="product-"+id;
    row.setAttribute("aria-labelledby",titleId);
    const details=node("button",undefined,"tile-art");
    details.type="button";
    details.setAttribute("aria-label","Xem chi tiết "+name);
    details.setAttribute("aria-haspopup","dialog");
    const image=node("img");
    image.width=image.height=306;
    image.loading=index<4?"eager":"lazy";
    image.decoding="async";
    image.alt="Minh họa "+name;
    image.src=imageFor(name,id);
    details.append(image);
    const info=node("div",undefined,"tile-info");
    const title=node("h3",name);
    title.id=titleId;
    const heading=node("div",undefined,"tile-heading");
    const count=node("small",group.plans.length+" gói");
    heading.append(title,count);
    const price=node("strong",undefined,"tile-price");
    const quantity=node("span",undefined,"tile-stock");
    const actions=node("div",undefined,"tile-actions");
    info.append(heading,quantity,price,actions);
    row.append(details,info);
    const open=()=>openDetails(id,group.plans,details,update);
    details.onclick=open;
    const choice=node("select",undefined,"tile-plan");
    choice.setAttribute("aria-label","Chọn gói "+name);
    const buy=node("button",undefined,"tile-buy");
    buy.type="button";
    buy.innerHTML=cartIcon;
    const picked=()=>group.plans.find(p=>p.available && planKey(p)===selected.get(id));
    function update(){
      const item=picked();
      const current=item?[item]:group.plans;
      quantity.textContent=stockLabel(current);
      quantity.classList.toggle("in-stock-now",current.some(p=>p.available));
      price.replaceChildren();
      if(!item && group.plans.length>1)price.append(node("small","Từ "));
      price.append(money(item?.price??group.price));
      choice.value=item?planKey(item):"";
      choice.title=item?.planName||"Chọn gói "+name;
      buy.title=item?`Thêm ${name} · ${item.planName} vào giỏ`:`Chọn gói ${name} để thêm vào giỏ`;
      buy.setAttribute("aria-label",buy.title);
    }
    function controls(){
      const {plans}=group;
      if(plans.length===1 && plans[0].available) selected.set(id,planKey(plans[0]));
      if(group.inStock) {
        choice.replaceChildren(new Option("Chọn gói",""));
        for(const p of plans) {
          const option=new Option((p.planName||name)+" · "+(p.available?money(p.price):stockLabel([p])),planKey(p));
          option.disabled=!p.available;
          choice.add(option);
        }
        actions.replaceChildren(choice,buy);
      } else {
        const unknown=plans.some(p=>p.quantity==null);
        const inspect=node("button",unknown?"Kiểm tra tồn kho":`Xem ${plans.length} gói`,"tile-inspect");
        inspect.type="button";
        inspect.onclick=unknown?verify:open;
        actions.replaceChildren(inspect);
      }
      update();
    }
    async function verify(){
      const button=actions.querySelector("button");
      button.disabled=true;
      button.textContent="Đang kiểm tra…";
      const stamp=version;
      try {
        const fresh=productGroups((await checkGroups([id])).items).find(g=>g.id===id);
        if(version!==stamp || !row.isConnected)return;
        if(!fresh) return reload();
        Object.assign(group,fresh);
        controls();
        if(fresh.plans.some(p=>p.quantity!=null))open();
        else quantity.textContent="Chưa có dữ liệu mới";
      } catch {
        button.textContent="Thử lại";
        button.disabled=false;
      }
    }
    choice.onchange=()=>{
      if(choice.value) selected.set(id,choice.value);
      else selected.delete(id);
      update();
    };
    buy.onclick=async()=>{
      const item=picked();
      if(!item)return open();
      buy.disabled=true;
      try { await add(item); } finally { buy.disabled=false; }
    };
    controls();
    if(!requested.has(id) && needsStock(group))watcher?.observe(row);
    return row;
  }

  function empty(message,action,handler){
    const panel=node("div",undefined,"shelf-empty");
    panel.setAttribute("role","status");
    panel.append(node("p",message));
    if(handler) {
      const button=node("button",action,"tile-inspect");
      button.type="button";
      button.onclick=handler;
      panel.append(button);
    }
    grid.replaceChildren(panel);
  }

  function render(){
    watcher?.disconnect();
    pending.clear();
    progress.textContent="";
    let shown;
    if(featured) {
      shown=visibleGroups(groups,{stock:true}).filter(g=>g.id!=="creative-cloud").slice(0,4);
      area.hidden=!shown.length;
    } else {
      const matched=visibleGroups(groups,{category:filter,query:query.value,order:order.value});
      shown=stock.checked?matched.filter(g=>g.inStock):matched;
      if(stock.checked) {
        for(const g of matched) if(needsStock(g) && !requested.has(g.id))pending.add(g.id);
        if(pending.size){
          progress.textContent="Đang kiểm tra các gói còn lại…";
          checkVisible();
        }
      }
      area.querySelector("[data-category-title]").textContent=filter||"Tất cả sản phẩm";
      area.querySelector("[data-results]").textContent=`(${shown.length})`;
      category.value=filter;
      for(const button of buttons.children) button.setAttribute("aria-pressed",String(button.value===filter));
    }
    if(shown.length) grid.replaceChildren(...shown.map(card));
    else if(!groups.length) empty("Hiện chưa có sản phẩm để hiển thị.");
    else if(progress.textContent) grid.replaceChildren();
    else if(!featured) empty("Không tìm thấy sản phẩm phù hợp.","Xóa bộ lọc",()=>{
      query.value=order.value=filter="";
      stock.checked=false;
      render();
      query.focus();
    });
  }
  if(!featured) {
    query.oninput=render;
    stock.onchange=order.onchange=render;
    category.onchange=()=>{filter=category.value;render();};
    buttons.onclick=e=>{
      const button=e.target.closest("button");
      if(button){filter=button.value;render();}
    };
  }
  let reload;
  function display(items,onRetry) {
    reload=onRetry;
    version++;
    requested.clear();
    groups=productGroups(items);
    area.setAttribute("aria-busy","false");
    if(!featured) {
      const counts=new Map();
      for(const g of groups)counts.set(g.category,(counts.get(g.category)||0)+1);
      if(!counts.has(filter))filter="";
      buttons.replaceChildren();
      category.replaceChildren();
      const categories=[...new Set(["",...knownCategories.filter(c=>counts.has(c)),...counts.keys()])];
      for(const c of categories) {
        const label=c||"Tất cả sản phẩm";
        const button=node("button");
        button.type="button";
        button.value=c;
        button.innerHTML=pathIcon(categoryIcons[c?keys[knownCategories.indexOf(c)]||"khac":"all"]);
        button.append(node("span",label),node("small",String(c?counts.get(c):groups.length)));
        buttons.append(button);
        category.add(new Option(label,c));
      }
    }
    render();
    if(location.hash==="#creative-cloud") {
      const product=grid.querySelector("#product-creative-cloud");
      product?.closest("article")?.scrollIntoView({block:"center"});
    }
  }
  function error(again) {
    area.hidden=false;
    area.setAttribute("aria-busy","false");
    empty("Chưa tải được danh sách sản phẩm.","Thử lại",again);
  }
  return {display,error};
}
