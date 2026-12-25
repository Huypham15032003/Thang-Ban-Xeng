import {api,node,money} from "./orders.js";
import {openImport} from "./operations.js";
import {imageFor} from "./product-art.js";
import {comparePrice,defaultMarkup,readPrice,suggestPlan} from "./plan-suggestions.js";
import {classifySupplierProduct,defaultCategory,knownCategories} from "./catalog-categories.js";

const get=id=>document.getElementById(id);
const editor=get("product-editor"),form=get("product-form"),target=get("target-product");
const source=get("supplier-product"),variant=get("supplier-variant"),visible=get("account-visible");
const supplierOnly=get("supplier-only");
const message=get("product-message"),saveButton=get("product-save");
const productCategoryFilter=get("product-category"),providerCategoryFilter=get("provider-category");
const accountCategory=get("account-category"),categoryOptions=get("category-options");
const importDialog=get("provider-import-dialog"),importForm=get("provider-import-form");
const importOpen=get("provider-import-open"),importReport=get("provider-import-report");
const importMarkup=get("import-markup"),importVisible=get("import-visible");
const issues={
  forbidden:"Hãy đăng nhập lại bằng tài khoản Google quản trị.",
  supplier_config:["localhost","127.0.0.1","[::1]"].includes(location.hostname)
    ? "Thiếu khóa RoboticVN. Điền ROBOTICVN_API_KEY vào .env.local, bỏ dấu # ở đầu dòng rồi bấm “Làm mới dữ liệu”."
    : "Máy chủ chưa có khóa ROBOTICVN_API_KEY. Hãy kiểm tra cấu hình RoboticVN.",
  supplier_access:"RoboticVN từ chối truy cập. Kiểm tra quyền của khóa API.",
  supplier_limit:"Đã chạm giới hạn 110 lượt/61 giây của RoboticVN. Hãy đợi ít phút rồi tiếp tục.",
  supplier_offline:"Chưa kết nối được RoboticVN. Hãy thử lại.",
  supplier_format:"Dữ liệu kho không hợp lệ. Chưa thể xác nhận số lượng.",
  supplier_missing:"Mặt hàng không còn trong danh mục nhà cung cấp.",
  product_conflict:"Sản phẩm đã thay đổi ở phiên khác. Hãy đóng và cập nhật kho trước khi sửa.",
  product_invalid:"Kiểm tra lại tên, phân loại và giá bán sản phẩm.",
  invalid_source:"Biến thể không còn khả dụng. Hãy chọn lại.",
  plan_duplicate:"Tên gói đã có trong sản phẩm này. Hãy chọn tên khác.",
  write_conflict:"Dữ liệu đã thay đổi. Hãy đóng biểu mẫu và cập nhật kho.",
  store_busy:"Kho đang bận. Vui lòng kiểm tra lại sau vài giây.",
  store_unavailable:"Kho vận hành chưa sẵn sàng để nhập danh mục."
};
const categorySourceLabels={
  supplier:"từ nhà cung cấp",
  inferred:"phân loại theo tên",
  fallback:"mặc định"
};
const errorText=err=>issues[err?.message||err]||"Chưa tải được dữ liệu. Vui lòng thử lại.";
const matches=(s,q)=>s.toLocaleLowerCase("vi").includes(q.trim().toLocaleLowerCase("vi"));
const displayName=p=>p.name+" · "+p.planName;
const identifier=p=>p.productId+"|"+p.months;
const prices=obj=>Object.entries(obj).map(([currency,value])=>
  new Intl.NumberFormat("vi-VN",{maximumFractionDigits:6}).format(value)+" "+currency.toUpperCase()).join(" · ")||"Chưa có giá";
const stock=p=>p.quantity==null?"Chưa rõ tồn kho":p.quantity===0?"Hết hàng":p.quantity+" tài khoản"+(p.available?"":" · Tạm dừng");
const stockTag=p=>node("span",stock(p),"order-state "+(p.available?"state-completed":"state-pending"));
const variantStock=v=>({quantity:v.available_quantity,available:v.in_stock && v.available_quantity>0});
const option=(select,value,label)=>select.add(new Option(label,value));
const inputPrice=new Intl.NumberFormat("vi-VN");
const percent=new Intl.NumberFormat("vi-VN",{maximumFractionDigits:2,signDisplay:"exceptZero"});
const signedMoney=n=>(n>0?"+":"")+money(n);
function difference({delta,percent:value}){
  if(!delta)return "Bằng giá nhập";
  const magnitude=Math.abs(value)<0.005?"dưới 0,01":percent.format(value);
  return signedMoney(delta)+" ("+magnitude+"%)";
}
const differenceTone=diff=>diff.delta<0?"below-cost":diff.delta>0?"above-cost":"";
function sortCategories(values){
  const unique=[...new Set([...values].filter(Boolean))];
  const rank=name=>name===defaultCategory?2:knownCategories.includes(name)?0:1;
  return unique.sort((a,b)=>{
    const diff=rank(a)-rank(b);
    if(diff) return diff;
    if(rank(a)===0) return knownCategories.indexOf(a)-knownCategories.indexOf(b);
    return a.localeCompare(b,"vi");
  });
}
function fillCategorySelect(select,values){
  const current=select.value;
  select.replaceChildren();
  option(select,"","Tất cả phân loại");
  for(const name of sortCategories(values)) option(select,name,name);
  select.value=values.includes(current)?current:"";
}
function fillCategoryDatalist(){
  const values=sortCategories([...knownCategories,...products.map(p=>p.category||defaultCategory)]);
  const frag=document.createDocumentFragment();
  for(const name of values){
    const opt=document.createElement("option");
    opt.value=name;
    frag.append(opt);
  }
  categoryOptions.replaceChildren(frag);
}
function broadcastCatalogChange(){
  if(typeof BroadcastChannel==="function"){
    const channel=new BroadcastChannel("diemanh-cart");
    channel.postMessage("prices");
    channel.close();
  }
}

let products=[],catalog=[],total=0,selected=null,editing=null,chosen=null,loadingCatalog,detailRequest=0,editorRequest=0,productRequest=0;
let success="";
function notice(text) {
  message.textContent=text;
  message.hidden=!text;
}
let version=0;
const parents=()=>new Map(products.map(p=>[p.groupId,p]));
function action(label,run,extra=""){
  const el=node("button",label,"btn "+extra);
  el.type="button";el.onclick=run;
  return el;
}
async function changeProductState(product,actionName,visible){
  const label=actionName==="archive"?"xóa khỏi cửa hàng":actionName==="restore"?"khôi phục":visible?"hiện lại":"ẩn";
  if(actionName==="archive" && !window.confirm(`Xóa sản phẩm “${product.name}” khỏi cửa hàng? Dữ liệu sẽ được lưu trữ để không ảnh hưởng đơn hàng cũ.`)) return;
  try{
    const body={version,action:actionName,groupId:product.groupId};
    if(actionName==="visibility")body.visible=visible;
    await api("/admin/products",body);
    success=`Đã ${label} sản phẩm ${product.name}.`;
    await loadProducts();
  }catch(err){ notice(errorText(err)); }
}
function cell(label,value,cls=""){
  const td=node("td",undefined,cls);td.dataset.label=label;
  td.append(value);return td;
}
function planTable(plans){
  const table=node("table",undefined,"plan-table");
  const header=table.createTHead().insertRow();
  const columns=["Gói","Giá bán","Nhà cung cấp","Nhập tay","Tổng tồn","Thao tác"];
  for(const title of columns)header.append(node("th",title));
  const body=table.createTBody();
  for(const plan of plans){
    const tr=body.insertRow();
    const title=node("div",undefined,"plan-title");
    title.append(node("strong",plan.planName));
    if(!plan.visible)title.append(node("small","Đang ẩn","plan-paused"));
    const sale=node("div",undefined,"plan-sale");
    sale.append(node("strong",money(plan.price)));
    const supplier=node("div");
    if(plan.source){
      supplier.append(node("b",plan.remote??"Chưa rõ"),node("small",plan.source.title+" · "+plan.source.variantTitle));
      if(plan.issue) supplier.append(node("small",issues[plan.issue]||"Chưa đồng bộ","text-danger"));
      const diff=comparePrice(plan.price,{cost:plan.source.costVnd});
      if(diff){
        sale.append(node("small","NCC "+money(plan.source.costVnd)),node("small",difference(diff),differenceTone(diff)));
      }else sale.append(node("small","Chưa có giá NCC"));
    }else supplier.append(node("span","Chưa gắn","text-secondary"));
    const available=node("div",undefined,"plan-stock");
    const label=plan.quantity===null?"Chưa rõ":plan.quantity===0?"Hết hàng":String(plan.quantity);
    available.append(node("strong",label,plan.quantity?"in-stock":"out-stock"));
    if(plan.supplierOnly)available.append(node("small","Theo RoboticVN"));
    else if(plan.remote===null&&plan.local)available.append(node("small","Chỉ kho tay"));
    const buttons=node("div",undefined,"plan-actions");
    const importButton=action("Nhập tay",()=>openImport(identifier(plan)),"btn-sm");
    const edit=action("Sửa gói",()=>openEditor({plan}),"btn-sm");
    buttons.append(importButton,edit);
    tr.append(cell(columns[0],title),cell(columns[1],sale),cell(columns[2],supplier),
      cell(columns[3],String(plan.local||0)),cell(columns[4],available),cell(columns[5],buttons));
  }
  return table;
}
const expandedProducts=new Set();
function showProducts(){
  const list=get("product-list"),groups=new Map();
  const visibleGroups=new Set(products.filter(plan=>plan.visible&&!plan.deleted).map(plan=>plan.groupId));
  const filter=get("product-filter").value;
  const category=productCategoryFilter.value;
  const query=get("product-search").value;
  let count=0;
  for(const p of products){
    const itemCategory=p.category||defaultCategory;
    if(category && itemCategory!==category) continue;
    if(query && !matches([displayName(p),itemCategory,p.source?.title,p.source?.variantTitle].join(" "),query)) continue;
    if(filter==="deleted"?!p.deleted:p.deleted) continue;
    if(filter==="unchecked"&&(!p.visible||p.quantity!==null))continue;
    if(filter==="hidden"&&p.visible||filter==="live"&&(!p.visible||!p.available)||filter==="empty"&&(!p.visible||p.quantity!==0)) continue;
    if(!groups.has(p.groupId))groups.set(p.groupId,[]);
    groups.get(p.groupId).push(p);count++;
  }
  get("product-count").textContent=groups.size+" sản phẩm · "+count+" gói";
  const frag=document.createDocumentFragment();
  for(const plans of groups.values()){
    const p=plans[0], group=node("section",undefined,"card plan-group");
    const head=node("div",undefined,"plan-head"), heading=node("div",undefined,"group-heading");
    const img=node("img");
    img.src=imageFor(p.name,p.groupId);
    img.loading="lazy";img.width=48;img.height=48;img.alt="";
    const text=node("div");
    const titleRow=node("div",undefined,"group-title-row");
    const h=node("h2",p.name,"card-title");
    h.id="product-"+p.groupId;group.setAttribute("aria-labelledby",h.id);
    titleRow.append(h,node("span",p.category||defaultCategory,"category-badge"));
    if(plans.every(plan=>plan.deleted)) titleRow.append(node("span","Đã lưu trữ","plan-paused"));
    text.append(titleRow);
    const selling=plans.filter(plan=>plan.visible);
    const unknown=selling.filter(plan=>plan.quantity==null).length;
    const total=selling.reduce((sum,plan)=>sum+(plan.quantity||0),0);
    const minimum=Math.min(...plans.map(plan=>plan.price));
    const availability=!selling.length?"Đang ẩn":unknown?"Chưa rõ tồn của "+unknown+" gói":total?"Còn "+total:"Hết hàng";
    text.append(node("p",plans.length+" gói · Từ "+money(minimum)+" · "+availability,"group-meta"));
    heading.append(img,text);
    const tools=node("div",undefined,"plan-actions");
    const deleted=plans.every(plan=>plan.deleted);
    const hidden=!deleted && !visibleGroups.has(p.groupId);
    const details=node("div",undefined,"product-plans");
    details.id="plans-"+p.groupId;
    function expand(open){
      details.hidden=!open;
      toggle.textContent=open?"Thu gọn":"Xem gói";
      toggle.setAttribute("aria-expanded",String(open));
      if(open&&!details.childElementCount){
        if(p.description)details.append(node("p",p.description,"group-description"));
        if(!deleted)details.append(planTable(plans));
      }
    }
    const toggle=action("Xem gói",()=>{
      if(details.hidden)expandedProducts.add(p.groupId);
      else expandedProducts.delete(p.groupId);
      expand(details.hidden);
    },"btn-sm view-plans");
    toggle.setAttribute("aria-controls",details.id);
    toggle.setAttribute("aria-describedby",h.id);
    expand(!deleted&&(expandedProducts.has(p.groupId)||groups.size===1));
    if(!deleted)tools.append(toggle,action("Thêm gói",()=>openEditor({parent:p}),"btn-sm"),action("Sửa",()=>openEditor({rename:p}),"btn-sm"));
    if(deleted)tools.append(action("Khôi phục",()=>changeProductState(p,"restore")));
    else{
      tools.append(action(hidden?"Hiện":"Ẩn",()=>changeProductState(p,"visibility",hidden),"btn-sm"));
      tools.append(action("Xóa",()=>changeProductState(p,"archive"),"btn-outline-danger btn-sm"));
    }
    head.append(heading,tools);
    group.append(head,details);
    frag.append(group);
  }
  if(!count) frag.append(node("p","Không có gói nào phù hợp.","card p-4 text-secondary"));
  list.replaceChildren(frag);
}
async function readProducts(refresh=false){
  return api("/admin/products"+(refresh?"?refresh=1":""));
}
export async function loadProducts(refresh=false) {
  const own=++productRequest;
  get("sync-stock").disabled=true;
  notice("Đang tải sản phẩm, giá NCC và tồn kho…");
  try {
    const rows=await readProducts(refresh);
    if (own!==productRequest) return;
    products=rows.items;version=rows.version;
    fillCategorySelect(productCategoryFilter,products.map(p=>p.category||defaultCategory));
    fillCategoryDatalist();
    showProducts();
    let refreshNote="";
    if(refresh){
      refreshNote=rows.rateLimited
        ?"Đã cập nhật một phần vì chạm hạn mức API RoboticVN. Giá bán vẫn giữ nguyên."
        :rows.refreshPending
          ?"Đã cập nhật lô nguồn NCC cũ nhất (còn "+rows.refreshPending+" nguồn chờ lượt sau để tôn trọng hạn mức API). Giá bán vẫn giữ nguyên."
          :"Đã kiểm tra giá NCC và tồn kho. Giá bán vẫn giữ nguyên.";
    }
    notice(success || refreshNote);
    success="";
  } catch (err) { notice(errorText(err)); }
  finally { if (own===productRequest) get("sync-stock").disabled=false; }
}
get("new-product").onclick=()=>openEditor();
get("product-filter").onchange=showProducts;
productCategoryFilter.onchange=showProducts;
get("sync-stock").onclick=()=>loadProducts(true);
get("product-search").oninput=showProducts;

function classifyCatalogItem(item){
  const classified=classifySupplierProduct(item);
  return {...item,_category:classified.category,_categorySource:classified.source};
}
async function readCatalog(more=false) {
  if (loadingCatalog) return loadingCatalog;
  loadingCatalog=(async()=>{
    const data=await api("/admin/supplier?offset="+(more?catalog.length:0));
    const batch=data.items.map(classifyCatalogItem);
    catalog=more?[...catalog,...batch]:batch;
    total=data.count;
    fillCategorySelect(providerCategoryFilter,catalog.map(p=>p._category));
  })();
  try { await loadingCatalog; } finally { loadingCatalog=null; }
}
function showCatalog() {
  const list=get("provider-catalog");
  const query=get("provider-query").value;
  const selectedCategory=providerCategoryFilter.value;
  const frag=document.createDocumentFragment();
  let visibleCount=0;
  for (const product of catalog) {
    if (selectedCategory && product._category!==selectedCategory) continue;
    if (query && !matches(product.title+" "+product.id+" "+product._category,query)) continue;
    const pick=node("button",undefined,"catalog-choice");
    pick.type="button";
    pick.setAttribute("aria-pressed",String(product.id===selected?.id));
    pick.append(node("span",product.title,"catalog-choice-title"),node("small",product._category,"catalog-choice-category"));
    pick.onclick=()=>inspectProduct(product);
    frag.append(pick);
    visibleCount++;
  }
  get("provider-count").textContent="Danh mục · "+total+" sản phẩm"+(selectedCategory||query.trim()?" ("+visibleCount+" khớp)":"");
  get("load-more").hidden=catalog.length>=total;
  if (!visibleCount) frag.append(node("p","Không tìm thấy sản phẩm.","px-3 py-2"));
  list.replaceChildren(frag);
}
async function loadProfile() {
  const box=get("provider-profile");
  box.textContent="Đang kiểm tra kết nối…";
  try {
    const data=await api("/admin/supplier?profile=1");
    const account=node("div"),balance=node("div");
    account.append(node("div","Tài khoản RoboticVN","text-secondary"),node("strong",data.name||"Chưa có tên"));
    balance.append(node("div","Số dư ví","text-secondary"),node("strong",data.balance?prices(data.balance):"Chưa tải được"));
    box.replaceChildren(node("span","Đã kết nối","order-state state-completed"),account,balance);
  } catch (err) { box.textContent=errorText(err); }
}
export async function loadProvider() {
  detailRequest++;
  selected=null;
  get("provider-reload").disabled=true;
  get("provider-catalog").textContent="Đang tải danh mục…";
  get("provider-details").replaceChildren(node("p","Chọn một sản phẩm trong danh mục để xem giá nhập, số lượng và các biến thể.","p-4 m-0 text-secondary"));
  const info=loadProfile();
  try { await readCatalog(); showCatalog(); }
  catch (err) {
    catalog=[];
    total=0;
    get("provider-count").textContent="Danh mục";
    get("load-more").hidden=true;
    get("provider-catalog").textContent=errorText(err);
  }
  await info;
  get("provider-reload").disabled=importState.running;
}
get("provider-reload").onclick=()=>loadProvider();
get("load-more").onclick=async()=>{
  try { await readCatalog(true); showCatalog(); } catch(err) { get("provider-catalog").textContent=errorText(err); }
};
get("provider-query").oninput=showCatalog;
providerCategoryFilter.onchange=showCatalog;
get("provider-filter").onsubmit=e=>e.preventDefault();
const detailsOf=(id,category)=>api("/admin/supplier?id="+encodeURIComponent(id)+(category?"&category="+encodeURIComponent(category):""));
async function inspectProduct(product) {
  const request=++detailRequest;
  selected=product;
  const panel=get("provider-details");
  showCatalog();
  panel.replaceChildren(node("p","Đang tải biến thể…","p-4"));
  if (matchMedia("(max-width: 800px)").matches) panel.focus();
  try {
    const listCategory=product._categorySource==="supplier"?product._category:"";
    const data=await detailsOf(product.id,listCategory);
    if (request!==detailRequest) return;
    const useListCategory=data.categorySource!=="supplier" && !!listCategory;
    const category=useListCategory?listCategory:(data.category||product._category||defaultCategory);
    const categorySource=useListCategory?"supplier":(data.categorySource||product._categorySource||"fallback");
    const resolvedData=useListCategory?{...data,category,categorySource}:data;
    const sourceLabel=categorySourceLabels[categorySource]||categorySourceLabels.fallback;
    const header=node("div",undefined,"card-body");
    const titleRow=node("div",undefined,"group-title-row");
    titleRow.append(node("h2",resolvedData.title,"card-title"),node("span",category,"category-badge"));
    header.append(titleRow,node("div","Mã "+resolvedData.id+" · "+(resolvedData.in_stock?"Còn hàng":"Hết hàng")+" · Phân loại "+sourceLabel,"text-secondary my-2"));
    if (resolvedData.description) header.append(node("div",resolvedData.description,"provider-text"));
    if (resolvedData.thumbnail) {
      const thumbnail=node("a","Xem ảnh từ nhà cung cấp ↗","d-inline-block mt-2");
      thumbnail.href=resolvedData.thumbnail;
      thumbnail.target="_blank";
      thumbnail.rel="noopener noreferrer";
      header.append(thumbnail);
    }
    panel.replaceChildren(header);
    if (!resolvedData.variants.length) header.append(node("p","Chưa có biến thể.","mt-3"));
    const frag=document.createDocumentFragment();
    for (const v of resolvedData.variants) {
      const row=node("article",undefined,"supplier-variant");
      const pair=node("div",undefined,"order-pair");
      pair.append(node("h3",v.title,"mb-0"),stockTag(variantStock(v)));
      const map=action("Chọn sản phẩm để gắn",async()=>{
        map.disabled=true;
        try {
          const listing=await readProducts();products=listing.items;version=listing.version;
          if(request!==detailRequest)return;
          openEditor({from:{data:resolvedData,v}});
        } catch(err) { row.append(node("p",errorText(err),"text-danger")); }
        finally { map.disabled=false; }
      },"btn-dark");
      const notes=node("details");
      notes.append(node("summary","Thông tin biến thể"));
      for (const [label,value] of [["Mã biến thể",v.id],["Mô tả",v.description],["Hướng dẫn",v.delivery_instructions],["Ghi chú đại lý",v.reseller_notes]]) {
        if (value) notes.append(node("strong",label,"d-block mt-2"),node("div",value,"provider-text"));
      }
      const suggested=suggestPlan(v).price;
      row.append(pair,node("p","Giá nhập · "+prices(v.prices),"fw-bold mb-1"));
      if(suggested)row.append(node("p","Gợi ý bán (+"+defaultMarkup+"%) · "+money(suggested),"above-cost mb-2"));
      else row.append(node("p","Chưa có giá VND hợp lệ để gợi ý tự động","text-secondary mb-2"));
      row.append(
        node("p",v.manual_upgrade?"Nâng cấp thủ công trên tài khoản của khách":"Không yêu cầu nâng cấp thủ công","text-secondary"),notes,map);
      frag.append(row);
    }
    panel.append(frag);
  } catch (err) { if (request===detailRequest) panel.replaceChildren(node("p",errorText(err),"p-4 text-danger")); }
}

const importState={
  running:false,stopRequested:false,markup:defaultMarkup,visible:true,
  nextOffset:0,total:0,processed:0,createdProducts:0,createdPlans:0,
  skippedExisting:0,skippedMissingPrice:0,skippedEmpty:0,
  categoryCounts:new Map(),categorySources:{supplier:0,inferred:0,fallback:0},
  missingPrices:[],errors:new Map(),rateLimited:false,retryAfter:0,
  pausedByStop:false,done:false,fatalError:""
};
function resetImportState({markup,visible}){
  Object.assign(importState,{
    running:false,stopRequested:false,markup,visible,
    nextOffset:0,total:0,processed:0,createdProducts:0,createdPlans:0,
    skippedExisting:0,skippedMissingPrice:0,skippedEmpty:0,
    categoryCounts:new Map(),categorySources:{supplier:0,inferred:0,fallback:0},
    missingPrices:[],errors:new Map(),rateLimited:false,retryAfter:0,
    pausedByStop:false,done:false,fatalError:""
  });
}
function mergeBatchIntoState(res,isRetry){
  if(!isRetry){
    importState.total=Math.max(importState.total,res.total||0);
    importState.processed+=res.processed||0;
    if(typeof res.nextOffset==="number") importState.nextOffset=res.nextOffset;
  }
  importState.createdProducts+=res.createdProducts||0;
  importState.createdPlans+=res.createdPlans||0;
  importState.skippedExisting+=res.skippedExisting||0;
  importState.skippedMissingPrice+=res.skippedMissingPrice||0;
  importState.skippedEmpty+=res.skippedEmpty||0;
  for(const [cat,count] of Object.entries(res.categoryCounts||{})){
    importState.categoryCounts.set(cat,(importState.categoryCounts.get(cat)||0)+count);
  }
  for(const key of ["supplier","inferred","fallback"]){
    importState.categorySources[key]+=(res.categorySources?.[key]||0);
  }
  const seenMissing=new Set(importState.missingPrices.map(m=>m.productId+"|"+m.variantId));
  for(const m of res.missingPrices||[]){
    const k=m.productId+"|"+m.variantId;
    if(!seenMissing.has(k)){ seenMissing.add(k); importState.missingPrices.push(m); }
  }
  for(const err of res.errors||[]){
    const prev=importState.errors.get(err.productId);
    importState.errors.set(err.productId,{
      ...err,
      title:err.title && err.title!==err.productId ? err.title : (prev?.title || err.title || err.productId),
      ...((err.category || prev?.category) && {category:err.category || prev.category})
    });
  }
  importState.rateLimited=!!res.rateLimited;
  importState.retryAfter=res.retryAfter||0;
  if(res.fatalError) importState.fatalError=errorText(res.fatalError);
}
function renderImportReport(){
  importReport.hidden=false;
  const wrap=node("div",undefined,"card-body");
  const head=node("div",undefined,"import-report-head");
  const statusText=importState.running
    ? "Đang nhập danh mục RoboticVN…"
    : importState.fatalError
      ? "Quá trình nhập đã dừng do lỗi kết nối/quyền"
      : importState.rateLimited
        ? "Tạm dừng do hạn mức 110 lượt/61 giây của RoboticVN"
        : importState.pausedByStop
          ? "Đã tạm dừng theo yêu cầu"
          : importState.done
            ? "Đã hoàn tất nhập danh mục RoboticVN"
            : "Kết quả nhập danh mục RoboticVN";
  const badgeCls=importState.running?"state-pending":importState.fatalError||importState.rateLimited?"state-pending":"state-completed";
  head.append(node("span",statusText,"order-state "+badgeCls));
  const controls=node("div",undefined,"plan-actions");
  if(importState.running){
    const stopBtn=action(importState.stopRequested?"Đang dừng sau lô hiện tại…":"Dừng sau lô hiện tại",()=>{
      importState.stopRequested=true;
      renderImportReport();
    });
    stopBtn.disabled=importState.stopRequested;
    controls.append(stopBtn);
  }else{
    if(!importState.done && !importState.fatalError){
      controls.append(action("Tiếp tục nhập",()=>runCatalogImport({resume:true}),"btn-dark"));
    }
    if(importState.errors.size){
      controls.append(action("Thử lại "+importState.errors.size+" mục lỗi",()=>retryFailedImports()));
    }
    if(importState.createdPlans>0){
      controls.append(action("Xem trang Sản phẩm",()=>{location.hash="#san-pham";},"btn-dark"));
    }
    controls.append(action("Ẩn báo cáo",()=>{importReport.hidden=true;}));
  }
  head.append(controls);
  wrap.append(head);

  const progressLine=importState.total
    ? `Đã xử lý ${Math.min(importState.processed,importState.total)}/${importState.total} sản phẩm RoboticVN · Giá gợi ý +${importState.markup}% · ${importState.visible?"Hiển thị ngay":"Tạo ở trạng thái ẩn"}`
    : !importState.running && importState.done
      ? `Danh mục RoboticVN hiện có 0 sản phẩm · Giá gợi ý +${importState.markup}% · ${importState.visible?"Hiển thị ngay":"Tạo ở trạng thái ẩn"}`
      : "Đang đọc danh sách sản phẩm từ RoboticVN…";
  wrap.append(node("p",progressLine,"text-secondary mt-2 mb-3"));

  if(importState.fatalError) wrap.append(node("p",importState.fatalError,"text-danger fw-bold mb-2"));
  if(importState.rateLimited){
    const waitNote=importState.retryAfter?` Hãy chờ khoảng ${importState.retryAfter} giây rồi bấm "Tiếp tục nhập".`:" Hãy đợi một phút rồi bấm \"Tiếp tục nhập\".";
    wrap.append(node("p","Đã lưu các sản phẩm đã xử lý trước đó."+waitNote,"text-danger mb-2"));
  }

  const stats=node("div",undefined,"import-stats");
  for(const [label,val] of [
    ["Sản phẩm mới",importState.createdProducts],
    ["Gói mới",importState.createdPlans],
    ["Bỏ qua (đã liên kết)",importState.skippedExisting],
    ["Thiếu giá VND",importState.skippedMissingPrice],
    ["Chưa có biến thể",importState.skippedEmpty],
    ["Lỗi đọc mục",importState.errors.size]
  ]){
    const card=node("div",undefined,"import-stat");
    card.append(node("span",label,"text-secondary"),node("strong",String(val)));
    stats.append(card);
  }
  wrap.append(stats);

  if(importState.categoryCounts.size){
    const cats=sortCategories([...importState.categoryCounts.keys()])
      .map(cat=>`${cat} (${importState.categoryCounts.get(cat)})`).join(" · ");
    const src=importState.categorySources;
    const srcNote=`Nguồn phân loại: ${src.supplier} từ NCC · ${src.inferred} theo tên · ${src.fallback} mặc định (${defaultCategory}).`;
    wrap.append(node("p","Phân loại: "+cats,"mt-3 mb-1"),node("p",srcNote,"text-secondary mb-0"));
  }

  if(importState.missingPrices.length){
    const details=node("details",undefined,"mt-3");
    details.append(node("summary",`Biến thể bỏ qua do thiếu giá VND (${importState.missingPrices.length})`));
    const ul=node("ul",undefined,"import-detail-list");
    for(const item of importState.missingPrices){
      ul.append(node("li",`${item.title} · ${item.variantTitle} (mã ${item.productId}/${item.variantId})`));
    }
    details.append(ul);
    wrap.append(details);
  }

  if(importState.errors.size){
    const details=node("details",undefined,"mt-3");
    details.open=true;
    details.append(node("summary",`Sản phẩm đọc lỗi (${importState.errors.size})`));
    const ul=node("ul",undefined,"import-detail-list");
    for(const item of importState.errors.values()){
      ul.append(node("li",`${item.title} (${item.productId}): ${errorText(item.error)}`));
    }
    details.append(ul);
    wrap.append(details);
  }

  importReport.replaceChildren(wrap);
}

async function runCatalogImport({resume=false,markup=defaultMarkup,visible=true}={}){
  if(importState.running) return;
  if(!resume) resetImportState({markup,visible});
  else {
    importState.stopRequested=false;
    importState.pausedByStop=false;
    importState.rateLimited=false;
    importState.fatalError="";
  }
  importState.running=true;
  importOpen.disabled=true;
  get("provider-reload").disabled=true;
  renderImportReport();
  let createdAny=false;
  try{
    while(!importState.done && !importState.stopRequested){
      const prevOffset=importState.nextOffset;
      const res=await api("/admin/supplier/import",{
        offset:prevOffset,
        batchSize:15,
        markup:importState.markup,
        visible:importState.visible
      });
      if(res.createdPlans>0) createdAny=true;
      mergeBatchIntoState(res,false);
      importState.done=!!res.done;
      renderImportReport();
      if(res.rateLimited || res.fatalError) break;
      if(!res.done && (typeof res.nextOffset!=="number" || res.nextOffset<=prevOffset)){
        importState.pausedByStop=true;
        break;
      }
    }
    if(importState.stopRequested && !importState.done) importState.pausedByStop=true;
  }catch(err){
    if(err?.message==="supplier_limit"){
      importState.rateLimited=true;
      importState.retryAfter=61;
    }else{
      importState.fatalError=errorText(err);
    }
  }finally{
    importState.running=false;
    importOpen.disabled=false;
    get("provider-reload").disabled=false;
    if(createdAny) broadcastCatalogChange();
    renderImportReport();
  }
}

async function retryFailedImports(){
  if(importState.running || !importState.errors.size) return;
  importState.running=true;
  importState.stopRequested=false;
  importState.pausedByStop=false;
  importState.rateLimited=false;
  importState.fatalError="";
  importOpen.disabled=true;
  get("provider-reload").disabled=true;
  renderImportReport();
  const queue=[...importState.errors.keys()];
  let createdAny=false;
  try{
    while(queue.length && !importState.stopRequested){
      const chunk=queue.splice(0,15);
      const categories={};
      for(const id of chunk){
        const cat=importState.errors.get(id)?.category || catalog.find(p=>p.id===id)?.category;
        if(cat) categories[id]=cat;
      }
      const res=await api("/admin/supplier/import",{
        ids:chunk,
        ...(Object.keys(categories).length && {categories}),
        markup:importState.markup,
        visible:importState.visible
      });
      if(res.createdPlans>0) createdAny=true;
      const failedInChunk=new Set((res.errors||[]).map(e=>e.productId));
      const remainingInChunk=new Set(res.remainingIds||[]);
      for(const id of chunk){
        if(!failedInChunk.has(id) && !remainingInChunk.has(id)) importState.errors.delete(id);
      }
      mergeBatchIntoState(res,true);
      renderImportReport();
      if(res.rateLimited || res.fatalError) break;
      if(remainingInChunk.size){
        if(remainingInChunk.size>=chunk.length){
          importState.pausedByStop=true;
          break;
        }
        queue.unshift(...res.remainingIds);
      }
    }
    if(importState.stopRequested && queue.length) importState.pausedByStop=true;
  }catch(err){
    if(err?.message==="supplier_limit"){
      importState.rateLimited=true;
      importState.retryAfter=61;
    }else{
      importState.fatalError=errorText(err);
    }
  }finally{
    importState.running=false;
    importOpen.disabled=false;
    get("provider-reload").disabled=false;
    if(createdAny) broadcastCatalogChange();
    renderImportReport();
  }
}

importOpen.onclick=()=>{
  if(importState.running) return;
  importMarkup.value=String(importState.markup||defaultMarkup);
  importVisible.checked=importState.visible;
  importDialog.showModal();
};
get("import-cancel").onclick=get("import-close").onclick=()=>importDialog.close();
importForm.onsubmit=event=>{
  event.preventDefault();
  const markup=Number(importMarkup.value)||defaultMarkup;
  const isVisible=importVisible.checked;
  importDialog.close();
  runCatalogImport({resume:false,markup,visible:isVisible});
};

const parentChoice=get("parent-product"), planName=get("plan-name"),price=get("account-price");
const productName=get("account-name"),description=get("account-description"),issue=get("product-error");
const suggestion=get("plan-suggestion"),rate=get("proposal-rate");
const useName=get("apply-plan-name"),usePrice=get("apply-plan-price");
let rename=null,lockedSource=null,editVersion=0;
let proposal=null,autoName=false,autoPrice=false;

function renderComparison(){
  if(!proposal)return;
  const sale=readPrice(price.value);
  const {name,cost,price:recommended}=proposal;
  useName.disabled=planName.value.trim()===name;
  useName.textContent=useName.disabled?"Đã dùng":"Dùng tên";
  usePrice.disabled=!recommended || sale===recommended;
  usePrice.textContent=usePrice.disabled?"Đã dùng":"Dùng giá";
  const panel=get("price-comparison");
  if(!cost || !recommended){
    panel.textContent=cost?"Giá gợi ý vượt giới hạn của cửa hàng. Hãy nhập giá bán thủ công.":"NCC chưa có giá VND hợp lệ. Hãy nhập giá bán thủ công.";
    return;
  }
  const diff=comparePrice(sale,proposal);
  if(!diff){
    panel.textContent="Nhập giá bán bằng đồng Việt Nam để so sánh.";
    return;
  }
  const result=node("strong",difference(diff),differenceTone(diff));
  const summary=node("div",undefined,"price-difference");
  summary.append(node("span",diff.delta<0?"Dưới giá nhập NCC":"So với giá NCC"),result);
  const gap=diff.vsSuggestion;
  const note=gap?(gap<0?"Thấp hơn":"Cao hơn")+" gợi ý "+money(Math.abs(gap)):"Bằng giá gợi ý";
  panel.replaceChildren(summary,node("span",note,"price-vs-suggestion"));
}

// Follow new selections for untouched fields only. Editing a saved plan never reprices it.
function updateProposal(picked){
  proposal=picked?suggestPlan(picked,chosen.title,Number(rate.value)):null;
  suggestion.hidden=!proposal;
  if(autoName)planName.value=proposal?.name||"";
  if(autoPrice)price.value=proposal?.price?inputPrice.format(proposal.price):"";
  if(!proposal)return;
  get("name-proposal").hidden=!proposal.name;
  get("proposal-name-label").textContent=proposal.shortened?"Tên NCC đã rút gọn":"Tên gợi ý từ NCC";
  get("suggested-name").textContent=proposal.name;
  get("price-proposal").hidden=!proposal.cost;
  get("cost-price").textContent=proposal.cost?money(proposal.cost):"";
  get("suggested-price").textContent=proposal.price?money(proposal.price):"—";
  usePrice.hidden=!proposal.price;
  renderComparison();
}
planName.oninput=()=>{autoName=false;renderComparison();};
price.oninput=()=>{autoPrice=false;renderComparison();};
useName.onclick=()=>{
  planName.value=proposal.name;
  renderComparison();
};
usePrice.onclick=()=>{
  price.value=inputPrice.format(proposal.price);
  renderComparison();
};
rate.onchange=()=>updateProposal(chosen?.variants.find(v=>v.id===variant.value));
function summarize(){
  const picked=chosen?.variants.find(v=>v.id===variant.value);
  updateProposal(picked);
  const manual=editing?.local||0;
  get("variant-group").hidden=!source.value;
  get("supplier-stock-mode").hidden=!source.value;
  supplierOnly.disabled=!source.value;
  variant.required=!!source.value;
  let summary="Kho nhập tay còn "+manual+" tài khoản.";
  if(!source.value) summary+=" Chọn Nhập tay sau khi lưu để thêm tài khoản.";
  else if(picked){
    const remote=picked.in_stock?picked.available_quantity:0;
    summary=supplierOnly.checked
      ? "Tồn bán theo RoboticVN: "+remote+" tài khoản. Kho nhập tay để giao: "+manual+"."
      : manual+" nhập tay + "+remote+" từ NCC = "+(manual+remote)+" tài khoản.";
  }else if(variant.value)summary+=" Giữ nguồn đã liên kết.";
  else summary+=" Chọn gói của NCC để xem gợi ý tên và giá bán.";
  get("link-summary").textContent=summary;
}
function fillSources(existing){
  source.replaceChildren();
  option(source,"","Chỉ dùng kho nhập tay");
  const list=new Map(catalog.map(p=>[p.id,p.title]));
  if(existing)list.set(existing.productId,existing.title);
  for(const [id,name] of list)option(source,id,name);
  source.value=existing?.productId||"";
}
function variants(data,selectedId){
  chosen=data;variant.replaceChildren();
  option(variant,"","Chọn gói NCC");
  for(const v of data.variants) option(variant,v.id,(v.title||data.title)+" · "+(v.costVnd?money(v.costVnd)+" · ":"")+stock(variantStock(v)));
  variant.value=data.variants.some(v=>v.id===selectedId)?selectedId:"";
  summarize();
}
async function loadVariants(){
  const own=++editorRequest;
  const id=source.value;
  chosen=null;variant.replaceChildren();issue.textContent="";
  summarize();
  if(!id)return;
  get("link-summary").textContent="Đang tải các gói và giá nhập…";
  const keep=editing?.source?.productId===id?editing.source:null;
  try{
    const catalogItem=catalog.find(p=>p.id===id);
    const listCategory=catalogItem?._categorySource==="supplier"?catalogItem._category:"";
    const data=await detailsOf(id,listCategory);
    if(own===editorRequest)variants(data,keep?.variantId);
  }catch(err){
    if(own!==editorRequest)return;
    if(keep)option(variant,keep.variantId,keep.variantTitle);
    summarize();
    get("link-summary").textContent+=" "+errorText(err);
  }
}
function selectProduct(plan,parent){
  editing=plan||null;
  const existing=!!(plan||parent);
  get("custom-inputs").hidden=existing&&!rename;
  productName.required=!get("custom-inputs").hidden;
  get("parent-choice").hidden=!existing||!!rename;
  parentChoice.disabled=!!plan?.builtin||!!lockedSource;
  parentChoice.value=plan?.groupId||parent?.groupId||"";
  productName.value=rename?.name||lockedSource?.data.title.slice(0,120)||"";
  accountCategory.value=rename?.category||lockedSource?.data.category||(lockedSource?classifySupplierProduct(lockedSource.data).category:"");
  description.value=rename?.description||"";
  autoName=autoPrice=!plan&&!rename;
  planName.value=plan?.planName||"";
  price.value=plan?.price?inputPrice.format(plan.price):"";
  visible.checked=plan?.visible??true;
  supplierOnly.checked=!!lockedSource || (plan?.source ? plan.supplierOnly : true);
  issue.textContent="";
  if(lockedSource){
    if(plan?.source)issue.textContent="Lưu thay đổi sẽ thay thế nguồn "+plan.source.variantTitle+" của gói này.";
    summarize();
  }
}
async function openEditor({plan,parent,rename:product,from}={}){
  const own=++editorRequest;
  form.reset();
  fillCategoryDatalist();
  rename=product;lockedSource=from;chosen=null;editVersion=version;
  get("editor-title").textContent=from?"Gắn nguồn vào gói":product?"Sửa sản phẩm":plan?"Sửa gói":parent?"Thêm gói":"Tạo sản phẩm tài khoản";
  saveButton.textContent=from?"Gắn nguồn":product?"Lưu thay đổi":plan||parent?"Lưu gói":"Lưu sản phẩm";
  get("target-group").hidden=!from;target.required=!!from;
  get("plan-fields").hidden=!!product;planName.required=price.required=!product;
  price.disabled=planName.disabled=!!product;
  source.disabled=variant.disabled=!!from||!!product;
  variant.required=false;
  target.replaceChildren();parentChoice.replaceChildren();
  if(from){
    option(target,"","Chọn sản phẩm hoặc gói");
    option(target,"create","＋ Tạo sản phẩm mới");
  }
  const byGroup=new Map();
  for(const row of products){
    let bucket=byGroup.get(row.groupId);
    if(!bucket){ bucket=[]; byGroup.set(row.groupId,bucket); }
    bucket.push(row);
  }
  for(const [id,rows] of byGroup){
    const p=rows[0];
    option(parentChoice,id,p.name);
    if(from){
      const group=node("optgroup");group.label=p.name;
      group.append(new Option("Thêm gói cho "+p.name,"add:"+id));
      for(const row of rows) group.append(new Option(displayName(row),identifier(row)));
      target.append(group);
    }
  }
  const existing=from?{productId:from.data.id,title:from.data.title}:plan?.source;
  fillSources(existing);
  variant.replaceChildren();
  if(plan?.source)option(variant,plan.source.variantId,plan.source.variantTitle);
  selectProduct(plan,parent);
  if(from)variants(from.data,from.v.id);
  else summarize();
  saveButton.disabled=false;
  editor.showModal();
  if(from||product)return;
  if(!catalog.length){
    try{
      await readCatalog();
      if(own!==editorRequest)return;
      fillSources(existing);
    }catch(err){
      if(own===editorRequest)get("link-summary").textContent+=" "+errorText(err);
    }
  }
  if(existing&&own===editorRequest)await loadVariants();
}
target.onchange=()=>selectProduct(products.find(p=>identifier(p)===target.value),target.value.startsWith("add:")?parents().get(target.value.slice(4)):null);
source.onchange=()=>{
  supplierOnly.checked=source.value!==editing?.source?.productId || !!editing?.supplierOnly;
  loadVariants();
};
variant.onchange=summarize;
supplierOnly.onchange=summarize;
get("product-cancel").onclick=get("product-close").onclick=()=>editor.close();
editor.oncancel=e=>{if(saveButton.disabled)e.preventDefault();};
editor.onclose=()=>{editorRequest++;};
form.onsubmit=async event=>{
  event.preventDefault();
  if(saveButton.disabled)return;
  const body={version:editVersion,name:productName.value.trim(),description:description.value.trim(),category:accountCategory.value.trim()};
  if(rename){
    body.action="rename";body.groupId=rename.groupId;
  }else{
    const amount=readPrice(price.value);
    if(!amount){
      issue.textContent="Nhập giá bán từ 1 đến 9.999.999.999 ₫, không có phần thập phân.";return;
    }
    if(source.value&&!variant.value){issue.textContent="Chọn biến thể kho.";return;}
    Object.assign(body,{action:"plan",groupId:parentChoice.value||undefined,
      productId:editing?.productId,months:editing?.months,revision:editing?.revision||0,
      planName:planName.value.trim(),price:amount,visible:visible.checked,
      source:source.value?{productId:source.value,variantId:variant.value}:null,
      supplierOnly:!!source.value&&supplierOnly.checked});
  }
  issue.textContent="";
  saveButton.disabled=get("product-close").disabled=get("product-cancel").disabled=true;
  try{
    await api("/admin/products",body);
    success=rename?"Đã cập nhật sản phẩm và các gói con.":"Đã lưu gói "+body.planName+".";
    editor.close();
    broadcastCatalogChange();
    get("product-search").value=get("product-filter").value=productCategoryFilter.value="";
    if(location.hash==="#san-pham")loadProducts();
    else location.hash="#san-pham";
  }catch(err){issue.textContent=errorText(err);}
  finally{saveButton.disabled=get("product-close").disabled=get("product-cancel").disabled=false;}
};
