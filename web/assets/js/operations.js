import {api,money,when,statuses} from "./orders.js";

const root=document.getElementById("ops"),modal=document.getElementById("ops-dialog"),toast=document.getElementById("ops-toast");
const esc=x=>String(x??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const fmt=n=>new Intl.NumberFormat("vi-VN").format(n);
const xu=n=>fmt(n)+" xu";
const labels={archive:"Xóa mềm",restore:"Khôi phục",product:"Cập nhật sản phẩm",deposit:"Nạp tiền",credit:"Cộng xu",debit:"Trừ xu",ban:"Khóa thành viên",unban:"Mở khóa",role:"Phân quyền & chiết khấu",
  purchase:"Mua hàng",payment:"Lưu thanh toán",appearance:"Cập nhật giao diện",secret:"Xem khóa webhook",reveal:"Xem thông tin giao",
  voucher:"Lưu mã giảm giá",deleteVoucher:"Xóa voucher",import:"Nhập kho",deliver:"Giao tài khoản",paid:"Xác nhận thanh toán thử",
  completed:"Hoàn tất dịch vụ",cancelled:"Hủy đơn",warranty:"Tiếp nhận bảo hành",exchange:"Đổi tài khoản",refund:"Hoàn tiền"};
const errors={stock_changed:"Tài khoản đã thay đổi hoặc thuộc một đơn hàng. Kiểm tra lại kho.",input:"Cần nhập đủ các trường và lý do hợp lệ.",amount:"Kiểm tra số tiền, tỷ lệ hoặc giới hạn lượt dùng.",
  stock_input:"Mỗi dòng cần tên đăng nhập và mật khẩu, ngăn cách bằng dấu |. Tối đa 100 dòng.",
  duplicate_stock:"Tài khoản đã có trong kho hoặc trong mục Đã xóa. Chưa nhập dòng nào.",empty_stock:"Không đủ tài khoản Live cùng loại. Đơn và kho được giữ nguyên.",
  order_changed:"Trạng thái đơn đã thay đổi. Tải lại để kiểm tra.",protected:"Không thể thay đổi quyền hay khóa tài khoản này.",
  forbidden:"Bạn không có quyền thực hiện thao tác này.",insufficient_balance:"Số dư không đủ để trừ.",
  write_conflict:"Dữ liệu vừa thay đổi. Hãy tải lại và kiểm tra trước khi thao tác tiếp.",
  store_busy:"Kho đang bận. Hãy tải lại dữ liệu sau vài giây rồi kiểm tra trước khi thử lại.",
  payment_input:"Kiểm tra mã ngân hàng, số tài khoản, tên chủ, tiền tố và khóa có ít nhất 16 ký tự.",
  https:"Chỉ chấp nhận liên kết https hợp lệ.",voucher_duplicate:"Mã này đã tồn tại.",voucher_input:"Kiểm tra mã, ngày hết hạn và loại giảm.",
  store_full:"Kho tạm đã đầy. Hãy chuyển dữ liệu trước khi ghi thêm.",store_unavailable:"Không mở được kho dữ liệu tạm."};
const message=e=>errors[e.message]||"Không xác nhận được kết quả. Tải lại để kiểm tra trước khi thử tiếp.";
const sub=s=>`<small>${esc(s)}</small>`;
const btn=(key,label,id="",style="")=>`<button type="button" class="btn ${style}" data-do="${key}" data-id="${esc(id)}">${esc(label)}</button>`;
const badge=(status,label=statuses[status]||status)=>`<span class="order-state state-${esc(status)}">${esc(label)}</span>`;
const options=(obj,value)=>Object.entries(obj).map(([v,label])=>`<option value="${esc(v)}" ${value===v?"selected":""}>${esc(label)}</option>`).join("");
const input=(label,name,value="",extra="")=>`<label>${label}<input class="form-control" name="${name}" value="${esc(value)}" ${extra}></label>`;
const area=(label,name,value,extra="")=>`<label>${label}<textarea class="form-control" name="${name}" rows="3" ${extra}>${esc(value)}</textarea></label>`;
const select=(label,name,obj,value)=>`<label>${label}<select class="form-select" name="${name}">${options(obj,value)}</select></label>`;
const check=(name,label,value)=>`<label class="op-check"><input type="checkbox" name="${name}" ${value?"checked":""}>${label}</label>`;
const grid=content=>`<div class="op-grid">${content}</div>`;
const reason=()=>area("Lý do","reason","","required maxlength=300");
const required='required maxlength="120"',positive='type="number" required min="1" step="1"';
const table=(headers,rows,empty="Chưa có dữ liệu.")=>rows.length?`<div class="op-scroll"><table class="op-table"><thead><tr>${headers.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((cell,i)=>`<td data-label="${headers[i]}">${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`:`<p class="op-empty">${esc(empty)}</p>`;
const panel=(title,content,side="")=>`<section class="card"><div class="op-head"><h2>${title}</h2>${side}</div>${content}</section>`;
const actions=content=>`<div class="op-actions">${content}</div>`;
const submit=label=>`<button class="btn btn-dark" type="submit">${esc(label)}</button>`;
const pager=data=>data.page>1||data.more?`<div class="op-pager">${data.page>1?btn("prev","Trước"):""} Trang ${data.page} ${data.more?btn("next","Sau"):""}</div>`:"";
const filters=content=>`<form data-form="filter" class="op-filter">${content}${submit("Lọc")}${btn("clear","Đặt lại")}</form>`;
const roles={User:"User",CTV:"CTV",Admin:"Admin"};
let view,title,query={},result,section="payment",serial=0,toastTimer,noticeTimer,modalSubmit,stockFocus="",busy=false;
function inform(text,warning=false){
  clearTimeout(toastTimer);toast.textContent=text;toast.hidden=false;
  toast.classList.toggle("bad",warning);toastTimer=setTimeout(()=>toast.hidden=true,warning?6500:3200);
}
function dialog(label,content,apply,save="Xác nhận"){
  modalSubmit=apply;
  modal.innerHTML=`<div class="op-head"><h2 id="ops-title">${esc(label)}</h2><button type="button" class="btn-close" data-do="close" aria-label="Đóng"></button></div>
  <form class="op-form" data-form="dialog">${content}<p class="op-error" role="alert" hidden></p>${apply?actions(btn("close","Hủy")+submit(save)):""}</form>`;
  if(!modal.open) modal.showModal();
  modal.scrollTop=0;
}
modal.addEventListener("close",()=>{modal.replaceChildren();modalSubmit=null;});
modal.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
function header(caption,tools=""){
  return `<div class="ops-heading"><div><h1 class="page-title">${title}</h1><p>${caption}</p></div>${actions(tools+btn("reload","Làm mới"))}</div>`;
}
function rangeButtons(){
  return `<div class="op-range">${[7,30].map(n=>`<button type="button" aria-pressed="${n===result.series.length}" data-do="range" data-id="${n}">${n} ngày</button>`).join("")}</div>`;
}
function graph(series){
  const high=Math.max(1000,...series.flatMap(d=>[d.sales,d.deposit]));
  const interval=10**Math.floor(Math.log10(high/4)),step=Math.ceil(high/4/interval)*interval;
  const axis=new Intl.NumberFormat("vi-VN",{notation:"compact",maximumFractionDigits:1});
  const bars=series.map((d,i)=>{
    const date=d.day.slice(5).split("-").reverse().join("/");
    const label=date+" · Nạp "+money(d.deposit)+" · Bán "+money(d.sales);
    return `<button type="button" class="op-day" aria-label="${esc(label)}" title="${esc(label)}">
    <span style="height:${d.deposit/step*25}%"></span><span style="height:${d.sales/step*25}%"></span>
    <small>${series.length===7||i%6===0||i===29?date:""}</small></button>`;
  }).join("");
  return `<div class="op-chart"><div class="op-legend"><span>Nạp tiền</span><span>Bán tài khoản</span></div>
    <div class="op-plot">${[4,3,2,1,0].map((x,i)=>`<div class="op-guide" style="top:${25*i}%"><span>${axis.format(step*x)}</span></div>`).join("")}
    <div class="op-bars">${bars}</div>${series.some(d=>d.sales||d.deposit)?"":'<span class="op-zero">Chưa có giao dịch trong kỳ</span>'}</div>
    <div class="op-caption" aria-live="polite">${series.at(-1).day.split("-").reverse().join("/")} · Nạp ${money(series.at(-1).deposit)} · Bán ${money(series.at(-1).sales)}</div></div>`;
}
function overview(){
  const {kpi:k,series,recent,low}=result;
  const cards=[["Tiền nạp",money(k.deposit),money(k.monthDeposit),"M3 6h18v14H3zM3 6l14-3v3M21 11h-6v4h6"],
    ["Doanh thu bán",money(k.sales),money(k.monthSales),"M4 19V5M4 19h16M7 14l5-5 3 3 5-7"],
    ["Đơn hàng",fmt(k.orders),fmt(k.monthOrders),"M5 3h14v18l-3-2-4 2-4-2-3 2zM9 8h6M9 12h4"],
    ["Thành viên mới",fmt(k.newUsers),fmt(k.monthUsers),"M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 21a7 7 0 0 1 14 0M20 9v6M17 12h6"]];
  return header("Hôm nay, "+new Date().toLocaleDateString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"})+" · Giờ Việt Nam · Số liệu thử nghiệm",'<a href="#nhat-ky" class="btn">Nhật ký quản trị</a>')+
    `<div class="op-kpis">${cards.map(([label,value,total,d])=>`<article class="card"><div>${label}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></div><strong>${value}</strong><small>Tháng này <b>${total}</b></small></article>`).join("")}</div>`+
    `<div class="op-split">${panel("Doanh thu",graph(series),rangeButtons())}
    ${panel("Sắp hết hàng",`<div class="op-low">${low.map(t=>`<div><div><b>${esc(t.title)}</b>${sub("Tổng "+(t.quantity??"chưa rõ")+" · Nhập tay "+t.live+(t.remote!==undefined?" · NCC "+(t.remote??"chưa rõ"):""))}</div>${btn("stock","Nhập kho",t.id,"btn-sm")}</div>`).join("")||'<p class="op-empty">Các loại đều còn ít nhất 5 tài khoản.</p>'}</div>`,badge("pending",low.length+" loại"))}</div>`+
    panel("Giao dịch gần nhất",table(["Giao dịch","Thành viên","Số tiền","Thời gian","Trạng thái"],recent.map(r=>[esc(r.event)+sub(r.event==="Nạp tiền"?r.id.slice(0,8):r.id),esc(r.subject),money(r.amount),when(r.created_at),badge(r.status)]),"Chưa có giao dịch nạp hoặc mua tài khoản."),'<a href="#don-hang">Xem đơn hàng</a>');
}
function delivery(o,a,details=false){
  return `<div class="op-delivery" data-order="${esc(o.id)}"><b>${esc(a.login)}</b>${details?sub(a.title):""}
    <div class="op-password"><code>••••••••</code>${btn("peek","Xem",a.id,"btn-sm") + btn("copy","Sao chép",a.id,"btn-sm")}</div>
    ${details?btn("exchange","Đổi tài khoản",a.id,"btn-sm"):""}</div>`;
}
function orders(){
  const search=filters(input("Tìm đơn","q",query.q,'type="search" autocomplete="off" placeholder="Mã đơn, khách hoặc tài khoản" maxlength="700"')+
    select("Trạng thái","status",{"":"Tất cả",...statuses},query.status)+input("Từ ngày","from",query.from,'type="date"')+input("Đến ngày","to",query.to,'type="date"'));
  return header("Quản lý bàn giao, thay tài khoản và hoàn xu cho đơn thử nghiệm.")+
    panel("Đơn hàng · "+result.count,search+table(["Mã đơn","Khách mua","Loại tài khoản","Đã giao","Số tiền","Ngày mua","Trạng thái","Thao tác"],
      result.orders.map(o=>[btn("order",o.id,o.id,"op-link"),esc(o.username)+sub(o.customer),o.items.map(i=>esc(i.name)+sub((i.planName||(i.kind==="account"?"Tài khoản":i.months+" tháng"))+" × "+i.quantity)).join(""),
        o.delivery.length?o.delivery.map(a=>delivery(o,a)).join(""):"—",money(o.total),when(o.created_at),badge(o.status),btn("order","Chi tiết",o.id,"btn-sm")]),
      "Không có đơn hàng phù hợp.")+pager(result));
}
function detail(o){
  let buttons="";
  if(o.status==="pending") buttons=btn("cancelled","Hủy đơn",o.id)+btn("paid","Xác nhận thanh toán thử",o.id,"btn-dark");
  if(o.status==="paid"&&o.items.every(i=>i.kind!=="account"&&!i.held)) buttons+=btn("completed","Hoàn tất dịch vụ",o.id);
  if(["paid","completed"].includes(o.status)&&!o.delivery.length) buttons+=btn("deliver","Giao từ kho",o.id,"btn-dark");
  if(o.delivery.length&&["completed","exchanged"].includes(o.status)) buttons+=btn("warranty","Tiếp nhận bảo hành",o.id);
  if(["completed","paid","exchanged","warranty"].includes(o.status)) buttons+=btn("refund","Hoàn tiền",o.id,"btn-outline-danger");
  dialog("Đơn "+o.id,`<div>${badge(o.status)} ${when(o.created_at)}</div><div><b>${esc(o.customer)}</b>${sub("Gửi đến "+o.recipient)}</div>`+
    o.items.map(i=>`<div class="order-pair"><b>${esc(i.name)}${i.planName?" · "+esc(i.planName):i.kind==="account"?"":" · "+i.months+" tháng"} × ${i.quantity}</b>${money(i.total)}</div>`).join("")+
    (o.discount?sub("Đã giảm "+money(o.discount)+" "+(o.code||"")):"")+
    `<div class="order-pair"><strong>Tổng cộng</strong><strong>${money(o.total)}</strong></div>`+
    o.delivery.map(a=>delivery(o,a,true)).join("")+actions(buttons));
}
function confirmOrder(key,id,button){
  const orderId=key==="exchange"?button.closest("[data-order]").dataset.order:id;
  const o=result.orders.find(row=>row.id===orderId);
  const copy={paid:"Chỉ mô phỏng thanh toán. Không thu tiền từ khách.",
    cancelled:"Hủy đơn này và trả lại lượt dùng voucher nếu có.",completed:"Hoàn tất dịch vụ phần mềm mà không lấy tài khoản từ kho.",
    deliver:"Giao các tài khoản đã giữ cho đơn và lấy tài khoản Live cho các gói còn lại. Thao tác này không mua từ RoboticVN.",
    warranty:"Đánh dấu đơn đang được hỗ trợ bảo hành.",
    exchange:"Đánh dấu "+(o.delivery.find(a=>a.id===id)?.login||"")+" là Die và giao một tài khoản Live cùng loại.",
    refund:"Hoàn "+xu(o.total)+" vào ví "+o.customer+". Tài khoản đã giao sẽ bị đánh dấu Die và ẩn khỏi đơn."};
  dialog(labels[key],`<b>${o.id} · ${money(o.total)}</b><p>${esc(copy[key])}</p>`+(["warranty","refund","exchange"].includes(key)?reason():""),
    data=>save("orders",{...data,id:o.id,deliveryId:key==="exchange"?id:undefined,from:o.status,action:key}),labels[key]);
}
function members(){
  const search=filters(input("Tìm thành viên","q",query.q,'type="search" placeholder="Tên hoặc email"')+
    select("Vai trò","role",{"":"Tất cả",...roles},query.role)+select("Trạng thái","state",{"":"Tất cả",active:"Hoạt động",blocked:"Bị khóa"},query.state));
  return header("Quản lý quyền truy cập, chiết khấu và ví thử nghiệm. Mỗi xu tương ứng 1 ₫.")+
    panel("Thành viên · "+result.count,search+table(["Thành viên","Số dư","Đã nạp","Vai trò","Trạng thái","Ngày đăng ký","Thao tác"],
      result.rows.map(u=>{
        const protect=u.id===result.self||u.root||(!result.root&&u.role==="Admin");
        return [btn("member",u.name,u.id,"op-link")+sub(u.email)+sub(u.provider==="google"?"Google":"Mật khẩu"),
        xu(u.balance),money(u.deposit),badge(u.role==="Admin"?"paid":"cancelled",u.role)+sub("Giảm "+u.discount+"%"),
        u.banned?badge("refunded","Bị khóa"):badge("completed","Hoạt động"),when(u.created_at),
        actions(btn("member","Chi tiết",u.id,"btn-sm")+(u.role==="Admin"&&!result.root?"":btn("balance","Điều chỉnh ví",u.id,"btn-sm"))+
          (protect?"":btn("role","Phân quyền",u.id,"btn-sm")+btn(u.banned?"unban":"ban",u.banned?"Mở khóa":"Khóa",u.id,"btn-sm")))];
      }),"Không tìm thấy thành viên.")+pager(result));
}
async function memberAction(key,id){
  const u=result.rows.find(u=>u.id===id);
  if(key==="member"){
    const d=await api("/admin/members?id="+encodeURIComponent(id));
    if(view!=="#thanh-vien") return;
    dialog(u.name,`<div>${esc(u.email)}${sub(u.role+" · "+xu(d.user.balance)+" · Đã nạp "+money(d.user.deposit))}</div>
      <h3>Biến động số dư</h3>${table(["Thời gian","Loại","Thay đổi","Số dư"],d.wallet.map(r=>[when(r.created_at),labels[r.kind]+sub(r.reason),xu(r.delta),xu(r.balance)]))}
      <h3>Lịch sử mua</h3>${table(["Đơn","Sản phẩm","Số tiền","Trạng thái"],d.orders.map(o=>[esc(o.id)+sub(when(o.created_at)),esc(o.items.map(i=>[i.name,i.planName].filter(Boolean).join(" · ")).join(", ")),money(o.total),badge(o.status)]))}`);
    return;
  }
  let fields="";
  if(key==="balance") fields=grid(select("Thao tác","action",{credit:"Cộng xu",debit:"Trừ xu",deposit:"Ghi nhận nạp tiền"},"credit")+input("Số xu","amount","",positive))+
    sub("Chỉ mục Ghi nhận nạp tiền được tính vào tổng tiền nạp.");
  if(key==="role") fields=grid(select("Vai trò","role",result.root?roles:{User:"User",CTV:"CTV"},u.role)+input("Giảm giá (%)","discount",u.discount,'type="number" min="0" max="100" required'))+
    sub("Admin có thể xem dữ liệu giao hàng và cài đặt thanh toán. Chỉ chủ cửa hàng có thể cấp quyền này.");
  if(key==="ban") fields="<p>Thành viên sẽ không thể đăng nhập hoặc mua hàng, kể cả khi đã mở giỏ.</p>";
  dialog(labels[key]||"Điều chỉnh ví",`<div><b>${esc(u.email)}</b>${sub("Số dư "+xu(u.balance))}</div>`+fields+reason(),
    data=>save("members",{...data,id,action:data.action||key,amount:data.amount?Number(data.amount):undefined,discount:Number(data.discount||0)}));
}
const typeOptions=()=>Object.fromEntries(result.types.map(t=>[t.id,t.title+" · "+t.live+" Live"]));
export function openImport(id){
  stockFocus=id;
  location.hash="#kho";
}
function inventory(){
  const deleted=query.status==="Deleted";
  const act=r=>r.status==="Deleted"?btn("restore","Khôi phục",r.id,"btn-sm"):
    ["Live","Die"].includes(r.status)?btn("archive","Xóa mềm",r.id,"btn-sm btn-outline-danger"):"—";
  return header("Tổng tồn gồm tài khoản Live nhập tay và số có thể bán từ RoboticVN. Đơn thử nghiệm ưu tiên giữ hàng nhập tay.",
    btn("trash",deleted?"Về kho":"Đã xóa")+btn("import","＋ Nhập kho","","btn-dark"))+
    panel("Tồn kho theo gói",table(["Sản phẩm và gói","Nhập tay","NCC","Tổng tồn","Đang giữ","Đã giao","Die","Thao tác"],result.types.map(t=>[
      esc(t.title),t.live,t.remote===undefined?"—":t.remote??"Chưa rõ",badge(t.quantity<5?"pending":"completed",t.quantity??"Chưa rõ"),
      t.reserved,t.delivered,t.die,btn("import","Nhập kho",t.id,"btn-sm")])))+
    panel((deleted?"Đã xóa":"Danh sách")+" · "+result.count,filters(select("Sản phẩm và gói","sku",{"":"Tất cả",...typeOptions()},query.sku)+
      select("Trạng thái","status",{"":"Tất cả",Live:"Live",Reserved:"Đang giữ",Delivered:"Đã giao",Die:"Die",Deleted:"Đã xóa"},query.status))+
      table(["Tài khoản","Gói","Trạng thái","Mã đơn",deleted?"Ngày xóa":"Ngày nhập","Thao tác"],result.rows.map(r=>[esc(r.login),esc(r.title),
        badge(({Live:"completed",Reserved:"pending",Die:"refunded",Delivered:"paid",Deleted:"cancelled"})[r.status],
          ({Reserved:"Đang giữ",Delivered:"Đã giao",Deleted:"Đã xóa"})[r.status]||r.status),
          esc(r.order||"—"),when(r.deletedAt||r.created_at),act(r)]))+pager(result));
}
function changeStock(key,id){
  const r=result.rows.find(x=>x.id===id);
  const note=key==="archive"?"Tài khoản sẽ ngừng được cấp cho đơn hàng. Bạn có thể khôi phục từ mục Đã xóa.":
    "Tài khoản sẽ trở về trạng thái "+r.previousStatus+".";
  dialog(labels[key]+" tài khoản","<div><b>"+esc(r.login)+"</b>"+sub(r.title)+"</div><p>"+esc(note)+"</p>"+reason(),
    data=>save("inventory",{...data,action:key,id}),labels[key]);
}
function importDialog(id){
  dialog("Nhập kho tài khoản",select("Loại tài khoản","sku",typeOptions(),id||query.sku)+area("Mỗi dòng một tài khoản","lines","","required autocomplete=off spellcheck=false maxlength=12000 placeholder='Tên đăng nhập|Mật khẩu'")+
    sub("Tối đa 100 dòng. Chỉ nhập tài khoản bạn có quyền phân phối. Dữ liệu thử nghiệm được mã hóa trên máy chủ."),
    data=>save("inventory",{...data,action:"import"}),"Nhập kho");
}
function settings(){
  const tabs={payment:"Thanh toán",appearance:"Giao diện & thông báo",vouchers:"Mã giảm giá"};
  const nav=`<div class="op-settings">${Object.entries(tabs).map(([key,label])=>btn("section",label,key,section===key?"btn-dark":"")).join("")}<a class="btn" href="#nhat-ky">Nhật ký quản trị</a></div>`;
  let content;
  if(section==="payment"){
    const p=result.payment;
    content=panel("VietQR & Webhook",`<form data-form="payment" class="op-form" autocomplete="off">
      <p class="op-note">Lưu thông tin cấu hình để dùng sau. Cửa hàng đang chạy thử, chưa nhận chuyển khoản hoặc webhook thật.</p>
      ${grid(input("Mã ngân hàng","bank",p.bank,'required maxlength=24 placeholder="VCB"')+
        input("Số tài khoản","number",p.number,'required inputmode="numeric" maxlength=32')+
        input("Tên chủ tài khoản","holder",p.holder,required)+input("Tiền tố chuyển khoản","prefix",p.prefix||"NAP","required maxlength=18"))}
      <div class="op-secret">${input("Webhook Secret Key","secret","","type=password autocomplete=new-password minlength=16 maxlength=256 "+(result.hasSecret?'placeholder="••••••••••••••••"':"required"))}
        ${btn("show-secret","Hiện")+btn("generate","Tạo khóa ngẫu nhiên")}</div>
      ${sub("Khóa đã lưu chỉ hiển thị khi bạn yêu cầu. Để trống để giữ nguyên khóa cũ.")}
      ${reason()}${actions(submit("Lưu cấu hình"))}</form>`);
  } else if(section==="appearance"){
    const a=result.appearance;
    const url=(title,key)=>input(title,key,a[key],'type="url" placeholder="https://" maxlength=800');
    content=panel("Thông tin cửa hàng",`<form class="op-form" data-form="appearance">
      ${grid(input("Tên shop","name",a.name,"required maxlength=60")+input("Chữ chạy đầu trang","marquee",a.marquee,"maxlength=240")+url("Logo","logo")+url("Banner trang chủ","banner"))}
      ${check("popup","Hiện thông báo khi khách vào trang chủ",a.popup)}
      ${area("Nội dung thông báo","notice",a.notice,"maxlength=1200")}
      <h3>Liên kết hỗ trợ</h3>${grid(url("Zalo","zalo")+url("Telegram","telegram")+url("Facebook","facebook"))}
      ${actions(submit("Lưu thay đổi"))}</form>`);
  } else {
    const today=new Date(Date.now()+25200000).toISOString().slice(0,10);
    content=panel("Mã giảm giá",table(["Mã","Mức giảm","Đơn tối thiểu","Đã dùng","Hết hạn","Trạng thái","Thao tác"],result.vouchers.map(v=>[
      `<strong>${esc(v.code)}</strong>`,v.kind==="fixed"?money(v.value):v.value+"%",money(v.minimum),v.used+" / "+v.limit,v.expiry.split("-").reverse().join("/"),
      !v.enabled?badge("cancelled","Đã tắt"):v.expiry<today?badge("pending","Hết hạn"):v.used>=v.limit?badge("pending","Hết lượt"):badge("completed","Đang bật"),
      actions(btn("voucher","Sửa",v.id,"btn-sm")+btn("deleteVoucher","Xóa",v.id,"btn-sm btn-outline-danger"))]),"Chưa có voucher. Tạo mã đầu tiên để áp dụng khi thanh toán."),btn("voucher","＋ Thêm voucher","","btn-dark"));
  }
  return header("Thiết lập cửa hàng và quản lý ưu đãi.")+nav+content;
}
function voucherDialog(key,id){
  const v=result.vouchers.find(v=>v.id===id)||{kind:"percent",minimum:0,limit:100,enabled:true};
  if(key==="deleteVoucher") return dialog("Xóa mã "+v.code,reason(),data=>save("settings",{...data,action:key,id}),"Xóa voucher");
  dialog(id?"Chỉnh sửa voucher":"Tạo voucher",grid(input("Mã giảm giá","code",v.code,'required minlength=2 maxlength=40 placeholder="DIEMANH10"')+
    select("Loại giảm","kind",{percent:"Phần trăm",fixed:"Số tiền cố định"},v.kind)+input("Giá trị giảm","value",v.value,positive)+input("Đơn tối thiểu (₫)","minimum",v.minimum,"type=number min=0 required")+
    input("Giới hạn lượt dùng","limit",v.limit,positive)+input("Hạn dùng (giờ Việt Nam)","expiry",v.expiry,"type=date required"))+check("enabled","Bật mã giảm giá",v.enabled)+
    sub("Chiết khấu thành viên được trừ trước. Voucher được tính trên phần còn lại."),
    data=>save("settings",{...data,id,action:key,value:Number(data.value),minimum:Number(data.minimum),limit:Number(data.limit),enabled:!!data.enabled}),"Lưu voucher");
}
function logs(){
  return header("Hoạt động nhạy cảm được ghi cùng lần lưu với thay đổi.",'<a href="#cai-dat" class="btn">Cài đặt</a>')+
    panel("Nhật ký · "+result.count,table(["Thời gian","Quản trị viên","Thao tác","Đối tượng","Lý do"],result.rows.map(l=>[
      when(l.created_at),esc(l.actor),esc(labels[l.action]||l.action),esc(l.target),esc(l.reason)]))+pager(result));
}
const views={"#tong-quan":["dashboard",overview],"#don-hang":["search",orders],"#thanh-vien":["members",members],
  "#kho":["inventory",inventory],"#cai-dat":["settings",settings],"#nhat-ky":["logs",logs]};
async function load(){
  const own=++serial;
  const [path,render]=views[view];
  root.setAttribute("aria-busy","true");
  if(!root.children.length) root.innerHTML=header("Đang tải dữ liệu…");
  try{
    const info=await (path==="search"?api("/admin/search",query):api("/admin/"+path+"?"+new URLSearchParams(query)));
    if(own!==serial) return;
    result=info;
    root.innerHTML=render();
    if(view==="#kho"&&stockFocus){importDialog(stockFocus);stockFocus="";}
  }catch(e){
    if(own!==serial) return;
    root.innerHTML=header(message(e));
  }finally{if(own===serial)root.removeAttribute("aria-busy");}
}
async function save(path,data){
  const own=serial;
  await api("/admin/"+path,{...data,version:result.version});
  if(own!==serial) return;
  if(modal.open) modal.close();
  inform("Đã lưu thay đổi.");
  if(path==="settings"||path==="orders"||path==="members"||path==="inventory"){
    const updates=typeof BroadcastChannel==="function"?new BroadcastChannel("diemanh-cart"):null;
    updates?.postMessage(path==="inventory"||path==="orders"?"prices":"items");updates?.close();
  }
  if(path==="inventory"&&data.action==="import")query={sku:data.sku};
  await load();
}
async function reveal(button,copy){
  const code=button.parentNode.querySelector("code"),id=button.closest("[data-order]").dataset.order;
  const hide=()=>{code.textContent="••••••••";const toggle=code.parentNode?.querySelector('[data-do="peek"]');if(toggle)toggle.textContent="Xem";};
  if(!copy&&button.textContent==="Ẩn"){hide();return;}
  const data=await api("/admin/reveal",{id,deliveryId:button.dataset.id});
  if(!button.isConnected)return;
  if(copy){
    await navigator.clipboard.writeText(data.login+"|"+data.password);
    inform("Đã sao chép thông tin tài khoản.");
  }else{
    code.textContent=data.password;button.textContent="Ẩn";setTimeout(hide,15000);
  }
}
async function click(event){
  const button=event.target.closest("[data-do]");
  if(!button||busy)return;
  const {do:key,id}=button.dataset;
  try{
    if(key==="close")return modal.close();
    if(key==="prev"||key==="next"){query.page=result.page+(key==="prev"?-1:1);return load();}
    if(key==="clear"){query={};return load();}
    if(key==="reload")return load();
    if(key==="range"){query={days:id};return load();}
    if(key==="stock")return openImport(id);
    if(key==="trash"){query=query.status==="Deleted"?{}:{status:"Deleted"};return load();}
    if(key==="archive"||key==="restore")return changeStock(key,id);
    if(key==="import")return importDialog(id);
    if(key==="order")return detail(result.orders.find(o=>o.id===id));
    if(key==="peek"||key==="copy")return await reveal(button,key==="copy");
    if(["member","balance","role","ban","unban"].includes(key))return await memberAction(key,id);
    if(key==="section"){section=id;root.innerHTML=settings();return;}
    if(key==="voucher"||key==="deleteVoucher")return voucherDialog(key,id);
    if(key==="show-secret"||key==="generate"){
      const field=button.form.elements.namedItem("secret");
      const toggle=button.form.querySelector('[data-do="show-secret"]');
      if(key==="generate"){
        field.value=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");
        field.type="password";toggle.textContent="Hiện";field.dataset.generated="yes";return;
      }
      if(field.type==="text"){
        field.type="password";toggle.textContent="Hiện";if(field.dataset.loaded&&!field.dataset.generated)field.value="";
      }else{
        if(!field.value&&result.hasSecret){
          const loaded=await api("/admin/reveal",{kind:"secret"});
          field.value=loaded.secret;field.dataset.loaded="yes";
          field.oninput=()=>{delete field.dataset.loaded;};
        }
        field.type="text";toggle.textContent="Ẩn";
        clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{if(field.isConnected&&field.type==="text")toggle.click();},30000);
      }
      return;
    }
    confirmOrder(key,id,button);
  }catch(e){inform(message(e),true);}
}
async function submitForm(event){
  event.preventDefault();
  if(busy)return;
  const form=event.target, type=form.dataset.form;
  const data=Object.fromEntries(new FormData(form));
  if(type==="filter"){
    if(data.from&&data.to&&data.from>data.to) return inform("Ngày bắt đầu cần trước ngày kết thúc.",true);
    if(view==="#don-hang") data.q=data.q.split("|")[0].trim();
    query=data;return load();
  }
  const buttons=form.querySelectorAll("button");
  busy=true;buttons.forEach(b=>b.disabled=true);
  try{
    if(type==="dialog") await modalSubmit(data);
    else await save("settings",{...data,action:type,popup:!!data.popup});
  }catch(e){
    const field=form.querySelector(".op-error");
    if(field){field.textContent=message(e);field.hidden=false;}
    else inform(message(e),true);
  }finally{busy=false;buttons.forEach(b=>b.disabled=false);}
}
for(const host of [modal,root]){
  host.addEventListener("click",click);host.addEventListener("submit",submitForm);
}
for(const event of ["pointerover","focusin","click"])root.addEventListener(event,e=>{
  const bar=e.target.closest(".op-day");if(bar)root.querySelector(".op-caption").textContent=bar.getAttribute("aria-label");
});
export function closeView(){
  serial++;root.replaceChildren();toast.hidden=true;
  if(modal.open)modal.close();
}
export function openView(hash,label){
  view=hash;title=label;query={};section="payment";load();
}
