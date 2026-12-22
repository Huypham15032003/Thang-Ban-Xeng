import {api,badge,lines,money,node,deliveries} from "./orders.js";
import "./branding.js";

const byId=id=>document.getElementById(id);
const form=byId("checkout");
const notice=byId("notice");
const submit=byId("submit");
const email=byId("recipient");
const voucher=byId("voucher"), apply=byId("apply"), wallet=byId("wallet");
const updates=typeof BroadcastChannel==="function" ? new BroadcastChannel("diemanh-cart") : null;
let draft;

function showNotice(title,description,action,url) {
  form.hidden=true;
  const link=node("a",action,"primary");
  link.href=url;
  const heading=node("h1",title);
  heading.tabIndex=-1;
  notice.replaceChildren(heading,node("p",description),link);
  notice.hidden=false;
  heading.focus();
}

async function load() {
  try {
    const code=new URLSearchParams(location.search).get("order");
    if (code) {
      const {order}=await api("/orders?order="+encodeURIComponent(code));
      byId("success").textContent="Đơn hàng thử nghiệm";
      return showReceipt(order);
    }
    const [session,cart]=await Promise.all([api(),api("/cart")]);
    if (session.cart?.scope!==cart.scope) throw new Error("account_changed");
    if (!cart.canCheckout) throw new Error("stock_changed");
    if (!cart.count) return showNotice("Giỏ hàng đang trống","Hãy thêm sản phẩm vào giỏ trước khi thanh toán.","Xem cửa hàng","shop.html#danh-muc");
    email.value=session.account.email;
    byId("items").replaceChildren(lines(cart.items));
    byId("balance").textContent=(session.account.balance||0).toLocaleString("vi-VN")+" xu";
    draft={requestId:crypto.randomUUID(),scope:cart.scope,quote:JSON.stringify(cart.items)};
    await reprice("");
    notice.hidden=true;
    form.hidden=false;
  } catch (error) { draft=null;report(error); }
}

function freeze(value){
  submit.disabled=email.disabled=apply.disabled=voucher.disabled=value;
  for(const option of form.elements.method) option.disabled=value;
  form.setAttribute("aria-busy",String(value));
}
async function reprice(code){
  const price=await api("/quote",{scope:draft.scope,quote:draft.quote,code});
  draft.code=voucher.value=price.code;
  draft.total=price.total;
  byId("total").textContent=money(price.total);
  const savings=byId("savings");
  savings.replaceChildren();
  function add(label,value){
    const pair=node("div",undefined,"order-pair");
    pair.append(node("span",label),node("strong","−"+money(value)));savings.append(pair);
  }
  if(price.personal) add("Chiết khấu thành viên",price.personal);
  if(price.code) add("Mã "+price.code,price.discount-price.personal);
  apply.textContent=price.code?"Gỡ mã":"Áp dụng";
}
const typedCode=()=>voucher.value.trim().toUpperCase();
voucher.oninput=()=>{apply.textContent=draft.code&&typedCode()===draft.code?"Gỡ mã":"Áp dụng";};
voucher.onkeydown=event=>{if(event.key==="Enter"){event.preventDefault();if(typedCode()!==draft.code)apply.click();}};
apply.onclick=async()=>{
  freeze(true);
  byId("error").hidden=true;
  try{await reprice(typedCode()===draft.code?"":typedCode());}
  catch(error){report(error);}
  finally{freeze(false);}
};

function report(error) {
  if(error.message==="banned"){
    showNotice("Tài khoản bị khóa","Vui lòng liên hệ cửa hàng để được hỗ trợ.","Trang chủ","/");
  } else if (error.message==="login_required" || error.message==="account_changed") {
    showNotice("Kiểm tra tài khoản","Đăng nhập để thanh toán giỏ hàng của bạn.","Đăng nhập","account.html?gio#tai-khoan");
  } else if (error.message==="order_missing") {
    showNotice("Không tìm thấy đơn hàng","Hãy kiểm tra mã đơn và tài khoản đang đăng nhập.","Đơn hàng của tôi","account.html#don-hang");
  } else if (error.message==="stock_changed") {
    showNotice("Cần kiểm tra lại tồn kho","Một sản phẩm tạm ngừng bán hoặc không còn đủ số lượng. Giỏ hàng vẫn được giữ nguyên.","Xem lại giỏ hàng","shop.html#gio-hang");
  } else if (error.message==="cart_changed") {
    showNotice("Giỏ hàng hoặc giá đã thay đổi","Chưa tạo đơn. Vui lòng kiểm tra lại sản phẩm, số lượng và tổng tiền.","Xem lại giỏ hàng","shop.html#gio-hang");
  } else if (error.message==="email") {
    email.setCustomValidity("Nhập địa chỉ email hợp lệ.");
    email.reportValidity();
  } else if (draft) {
    byId("error").hidden=false;
    byId("error").textContent=({
      voucher_minimum:"Giá trị đơn chưa đạt mức tối thiểu của mã.",
      voucher_invalid:"Mã không hợp lệ, đã hết hạn hoặc hết lượt dùng.",
      insufficient_balance:"Ví không đủ xu. Chọn phương thức khác hoặc nạp thêm xu.",
      write_conflict:"Dữ liệu vừa thay đổi. Tải lại để kiểm tra trước khi đặt đơn."
    })[error.message]||"Chưa xác nhận được kết quả. Thử lại hoặc kiểm tra Đơn hàng của tôi.";
  } else showNotice("Chưa tải được dữ liệu","Hãy kiểm tra kết nối và thử lại.","Tải lại",location.href);
}

function showReceipt(order) {
  form.hidden=notice.hidden=true;
  byId("code").textContent=order.id;
  byId("receipt-head").append(badge(order.status));
  byId("receipt-items").replaceChildren(lines(order.items),deliveries(order));
  byId("receipt-total").textContent=money(order.total);
  byId("destination").textContent="Email nhận sản phẩm · "+order.recipient;
  byId("receipt").hidden=false;
  document.title="Đơn "+order.id+" — Thằng Bán Xẻng";
  byId("success").focus();
}

email.oninput=()=>email.setCustomValidity("");
form.addEventListener("submit",async event=>{
  event.preventDefault();
  if (submit.disabled || !draft) return;
  if(typedCode()!==draft.code) { await apply.onclick();return; }
  freeze(true);
  byId("error").hidden=true;
  try {
    const {order}=await api("/orders",{...draft,recipient:email.value.trim(),wallet:wallet.checked});
    history.replaceState(null,"","?order="+encodeURIComponent(order.id));
    showReceipt(order);
    updates?.postMessage("items");
  } catch (error) {
    report(error);
  } finally { freeze(false); }
});
if (updates) updates.onmessage=({data})=>{ if (data==="session") location.reload(); };
window.addEventListener("pageshow",event=>{ if (event.persisted) location.reload(); });
load();
