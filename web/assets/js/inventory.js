import {api,node,money} from "./orders.js";
import {openImport} from "./operations.js";
import {comparePrice,defaultMarkup,readPrice,suggestPlan} from "./plan-suggestions.js";

const get=id=>document.getElementById(id);
const editor=get("product-editor"),form=get("product-form"),target=get("target-product");
const source=get("supplier-product"),variant=get("supplier-variant"),visible=get("account-visible");
const supplierOnly=get("supplier-only");
const message=get("product-message"),saveButton=get("product-save");
const issues={
  forbidden:"Hãy đăng nhập lại bằng tài khoản Google quản trị.",
  supplier_config:"Chưa cấu hình kết nối RoboticVN.",
  supplier_access:"RoboticVN từ chối truy cập. Kiểm tra quyền của khóa API.",
  supplier_limit:"Đã gần giới hạn API. Hãy thử lại sau một phút.",
  supplier_offline:"Chưa kết nối được RoboticVN. Hãy thử lại.",
  supplier_format:"Dữ liệu kho không hợp lệ. Chưa thể xác nhận số lượng.",
  supplier_missing:"Mặt hàng không còn trong danh mục nhà cung cấp.",
  product_conflict:"Sản phẩm đã thay đổi ở phiên khác. Hãy đóng và cập nhật kho trước khi sửa.",
  product_invalid:"Kiểm tra lại tên và giá bán sản phẩm.",
  invalid_source:"Biến thể không còn khả dụng. Hãy chọn lại.",
  plan_duplicate:"Tên gói đã có trong sản phẩm này. Hãy chọn tên khác.",
  write_conflict:"Dữ liệu đã thay đổi. Hãy đóng biểu mẫu và cập nhật kho.",
  store_busy:"Kho đang bận. Vui lòng kiểm tra lại sau vài giây."
};
const errorText=err=>issues[err.message]||"Chưa tải được dữ liệu. Vui lòng thử lại.";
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
function showProducts(){
  const list=get("product-list"),groups=new Map();
  const filter=get("product-filter").value;
  let count=0;
  for(const p of products){
    if(!matches([displayName(p),p.source?.title,p.source?.variantTitle].join(" "),get("product-search").value))continue;
    if(filter==="hidden"&&p.visible||filter==="live"&&(!p.visible||!p.available)||filter==="empty"&&(!p.visible||p.quantity!==0))continue;
    if(!groups.has(p.groupId))groups.set(p.groupId,[]);
    groups.get(p.groupId).push(p);count++;
  }
  get("product-count").textContent=groups.size+" sản phẩm · "+count+" gói";
  list.replaceChildren();
  for(const plans of groups.values()){
    const p=plans[0], group=node("section",undefined,"card plan-group");
    const head=node("div",undefined,"plan-head"), heading=node("div",undefined,"group-heading");
    const img=node("img");
    img.src=p.groupId==="creative-cloud"?"assets/images/adobe/creative-cloud-icon.webp":"assets/images/icon/account-product.svg";
    img.width=40;img.height=40;img.alt="";
    const text=node("div");
    const h=node("h2",p.name,"card-title");
    h.id="product-"+p.groupId;group.setAttribute("aria-labelledby",h.id);
    text.append(h);
    if(p.description)text.append(node("p",p.description,"group-description"));
    heading.append(img,text);
    const tools=node("div",undefined,"plan-actions");
    tools.append(action("Sửa sản phẩm",()=>openEditor({rename:p})),action("＋ Thêm gói",()=>openEditor({parent:p}),"btn-dark"));
    head.append(heading,tools);
    group.append(head,planTable(plans));
    list.append(group);
  }
  if(!count) list.append(node("p","Không có gói nào phù hợp.","card p-4 text-secondary"));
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
    showProducts();
    notice(success || (refresh?"Đã kiểm tra giá NCC và tồn kho. Giá bán vẫn giữ nguyên.":""));
    success="";
  } catch (err) { notice(errorText(err)); }
  finally { if (own===productRequest) get("sync-stock").disabled=false; }
}
get("new-product").onclick=()=>openEditor();
get("product-filter").onchange=showProducts;
get("sync-stock").onclick=()=>loadProducts(true);
get("product-search").oninput=showProducts;

async function readCatalog(more=false) {
  if (loadingCatalog) return loadingCatalog;
  loadingCatalog=(async()=>{
    const data=await api("/admin/supplier?offset="+(more?catalog.length:0));
    catalog=more?[...catalog,...data.items]:data.items;
    total=data.count;
  })();
  try { await loadingCatalog; } finally { loadingCatalog=null; }
}
function showCatalog() {
  const list=get("provider-catalog");
  list.replaceChildren();
  get("provider-count").textContent="Danh mục · "+total+" sản phẩm";
  get("load-more").hidden=catalog.length>=total;
  for (const product of catalog) {
    if (!matches(product.title+" "+product.id,get("provider-query").value)) continue;
    const pick=node("button",product.title,"catalog-choice");
    pick.setAttribute("aria-pressed",String(product.id===selected?.id));
    pick.onclick=()=>inspectProduct(product);
    list.append(pick);
  }
  if (!list.children.length) list.append(node("p","Không tìm thấy sản phẩm.","px-3 py-2"));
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
  catch (err) { get("provider-catalog").textContent=errorText(err); }
  await info;
  get("provider-reload").disabled=false;
}
get("provider-reload").onclick=()=>loadProvider();
get("load-more").onclick=async()=>{
  try { await readCatalog(true); showCatalog(); } catch(err) { get("provider-catalog").textContent=errorText(err); }
};
get("provider-query").oninput=showCatalog;
get("provider-filter").onsubmit=e=>e.preventDefault();
const detailsOf=id=>api("/admin/supplier?id="+encodeURIComponent(id));
async function inspectProduct(product) {
  const request=++detailRequest;
  selected=product;
  const panel=get("provider-details");
  showCatalog();
  panel.replaceChildren(node("p","Đang tải biến thể…","p-4"));
  if (matchMedia("(max-width: 800px)").matches) panel.focus();
  try {
    const data=await detailsOf(product.id);
    if (request!==detailRequest) return;
    const header=node("div",undefined,"card-body");
    header.append(node("h2",data.title,"card-title"),node("div","Mã "+data.id+" · "+(data.in_stock?"Còn hàng":"Hết hàng"),"text-secondary my-2"));
    if (data.description) header.append(node("div",data.description,"provider-text"));
    if (data.thumbnail) {
      const thumbnail=node("a","Xem ảnh từ nhà cung cấp ↗","d-inline-block mt-2");
      thumbnail.href=data.thumbnail;
      thumbnail.target="_blank";
      thumbnail.rel="noopener noreferrer";
      header.append(thumbnail);
    }
    panel.replaceChildren(header);
    if (!data.variants.length) header.append(node("p","Chưa có biến thể.","mt-3"));
    for (const v of data.variants) {
      const row=node("article",undefined,"supplier-variant");
      const pair=node("div",undefined,"order-pair");
      pair.append(node("h3",v.title,"mb-0"),stockTag(variantStock(v)));
      const map=action("Chọn sản phẩm để gắn",async()=>{
        map.disabled=true;
        try {
          const listing=await readProducts();products=listing.items;version=listing.version;
          if(request!==detailRequest)return;
          openEditor({from:{data,v}});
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
      row.append(
        node("p",v.manual_upgrade?"Nâng cấp thủ công trên tài khoản của khách":"Không yêu cầu nâng cấp thủ công","text-secondary"),notes,map);
      panel.append(row);
    }
  } catch (err) { if (request===detailRequest) panel.replaceChildren(node("p",errorText(err),"p-4 text-danger")); }
}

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
    const data=await detailsOf(id);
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
  for(const [id,p] of parents()){
    option(parentChoice,id,p.name);
    if(from){
      const group=node("optgroup");group.label=p.name;
      group.append(new Option("Thêm gói cho "+p.name,"add:"+id));
      for(const row of products.filter(item=>item.groupId===id)) group.append(new Option(displayName(row),identifier(row)));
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
  const body={version:editVersion,name:productName.value.trim(),description:description.value.trim()};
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
    if(typeof BroadcastChannel==="function"){
      const channel=new BroadcastChannel("diemanh-cart");
      channel.postMessage("prices");channel.close();
    }
    get("product-search").value=get("product-filter").value="";
    if(location.hash==="#san-pham")loadProducts();
    else location.hash="#san-pham";
  }catch(err){issue.textContent=errorText(err);}
  finally{saveButton.disabled=get("product-close").disabled=get("product-cancel").disabled=false;}
};
