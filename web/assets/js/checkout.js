import {api,badge,lines,money,node,deliveries} from "./orders.js";
import "./branding.js";
import {showTransfer,watchPayment} from "./vietqr.js";

const byId=id=>document.getElementById(id);
const form=byId("checkout");
const notice=byId("notice");
const submit=byId("submit");
const email=byId("recipient");
const voucher=byId("voucher"), apply=byId("apply"), wallet=byId("wallet");
const updates=typeof BroadcastChannel==="function" ? new BroadcastChannel("diemanh-cart") : null;
let draft,balance=0;

function showBalance(value){
  balance=value;
  byId("balance").textContent=value.toLocaleString("vi-VN")+" xu";
  const missing=(draft?.total||0)-value;
  byId("wallet-shortfall").textContent=wallet.checked&&missing>0?"Còn thiếu "+missing.toLocaleString("vi-VN")+" xu":"";
}
async function refreshBalance(){
  if(!draft||form.hidden||document.hidden)return;
  try{
    const current=await api();
    if(current.cart?.scope!==draft.scope)return location.reload();
    showBalance(current.account.balance||0);
  }catch{byId("balance").textContent="Chưa cập nhật";byId("wallet-shortfall").textContent="";}
}
function showMethod(){
  const live=draft.transferMode==="vietqr", unavailable=draft.transferMode==="unavailable";
  byId("transfer-label").textContent=live?"VietQR":unavailable?"Tạm đóng":"Thử nghiệm";
  const demo=wallet.checked||(!live&&!unavailable);
  byId("method-hint").textContent=!draft.total?"Bạn không cần chuyển tiền cho đơn này.":
    wallet.checked?"Ví thử nghiệm · 1 xu = 1 ₫. Không chuyển tiền thật.":
    unavailable?"Chuyển khoản tạm ngưng. Vui lòng liên hệ cửa hàng.":live?
      "Quét VietQR trong ứng dụng ngân hàng. Đơn sẽ tự cập nhật khi cửa hàng nhận được tiền.":
      "Đây là đơn thử nghiệm. Không chuyển tiền thật.";
  byId("payment-note").textContent=!draft.total?"Đơn đã được giảm toàn bộ.":demo?"Chưa thu tiền thật.":
    unavailable?"Giỏ hàng của bạn được giữ nguyên.":"Kiểm tra số tiền và tên người nhận trước khi chuyển.";
  submit.firstChild.textContent=!draft.total?"Xác nhận đơn ":demo?"Tạo đơn thử nghiệm ":unavailable?"Tạm ngưng chuyển khoản ":"Thanh toán bằng VietQR ";
  submit.disabled=!!draft.total&&unavailable&&!wallet.checked;
}
form.addEventListener("change",()=>{if(draft){showBalance(balance);showMethod();}});

function showNotice(title,description,action,url) {
  form.hidden=byId("receipt").hidden=true;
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
      return showReceipt(order);
    }
    const [session,cart]=await Promise.all([api(),api("/cart")]);
    if (session.cart?.scope!==cart.scope) throw new Error("account_changed");
    if (!cart.canCheckout) throw new Error("stock_changed");
    if (!cart.count) return showNotice("Giỏ hàng đang trống","Hãy thêm sản phẩm vào giỏ trước khi thanh toán.","Xem cửa hàng","shop.html#danh-muc");
    email.value=session.account.email;
    byId("items").replaceChildren(lines(cart.items));
    balance=session.account.balance||0;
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
  if(!value&&draft&&!form.hidden) showMethod();
}
async function reprice(code){
  const price=await api("/quote",{scope:draft.scope,quote:draft.quote,code});
  draft.code=voucher.value=price.code;
  draft.total=price.total;
  draft.transferMode=price.transferMode;
  showMethod();
  showBalance(balance);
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
    showNotice("Kiểm tra tài khoản","Đăng nhập để thanh toán giỏ hàng của bạn.","Đăng nhập","account.html#tai-khoan");
  } else if (error.message==="order_missing") {
    showNotice("Không tìm thấy đơn hàng","Hãy kiểm tra mã đơn và tài khoản đang đăng nhập.","Đơn hàng của tôi","account.html#don-hang");
  } else if (error.message==="stock_changed") {
    showNotice("Cần kiểm tra lại tồn kho","Một sản phẩm tạm ngừng bán hoặc không còn đủ số lượng. Giỏ hàng vẫn được giữ nguyên.","Xem lại giỏ hàng","cart.html");
  } else if (error.message==="cart_changed") {
    showNotice("Giỏ hàng hoặc giá đã thay đổi","Chưa tạo đơn. Vui lòng kiểm tra lại sản phẩm, số lượng và tổng tiền.","Xem lại giỏ hàng","cart.html");
  } else if (error.message==="email") {
    email.setCustomValidity("Nhập địa chỉ email hợp lệ.");
    email.reportValidity();
  } else if (draft) {
    byId("error").hidden=false;
    byId("error").textContent=({
      voucher_minimum:"Giá trị đơn chưa đạt mức tối thiểu của mã.",
      voucher_invalid:"Mã không hợp lệ, đã hết hạn hoặc hết lượt dùng.",
      insufficient_balance:"Ví không đủ xu. Chọn phương thức khác hoặc nạp thêm xu.",
      payment_unavailable:"Chuyển khoản chưa sẵn sàng. Tải lại trang hoặc liên hệ cửa hàng.",
      write_conflict:"Dữ liệu vừa thay đổi. Tải lại để kiểm tra trước khi đặt đơn."
    })[error.message]||"Chưa xác nhận được kết quả. Thử lại hoặc kiểm tra Đơn hàng của tôi.";
  } else showNotice("Chưa tải được dữ liệu","Hãy kiểm tra kết nối và thử lại.","Tải lại",location.href);
}

function showReceipt(order) {
  draft=null;
  form.hidden=notice.hidden=true;
  const bankOrder=order.mode==="vietqr", waiting=bankOrder&&order.status==="pending";
  const paid=order.paymentStatus==="PAID"||order.mode==="voucher";
  const ready=waiting&&order.canTransfer;
  byId("receipt-icon").toggleAttribute("hidden",waiting||order.status==="cancelled"||order.status==="refunded");
  byId("success").textContent=ready?"Chuyển khoản VietQR":waiting?"Tạm ngưng thanh toán":
    paid?"Thanh toán thành công":bankOrder?"Đơn hàng đã hủy":"Đơn hàng thử nghiệm";
  byId("receipt-note").textContent=ready?"Quét mã hoặc sao chép thông tin bên dưới. Giữ nguyên nội dung chuyển khoản.":
    waiting?"Vui lòng liên hệ cửa hàng trước khi chuyển tiền.":order.mode==="voucher"?"Đơn đã được giảm toàn bộ. Bạn không cần chuyển tiền.":
    paid?"Cửa hàng đã nhận được tiền. Bạn có thể theo dõi việc giao hàng trong tài khoản.":
    bankOrder?"Vui lòng không chuyển tiền cho đơn này.":"Đơn đã lưu trong tài khoản. Không chuyển tiền thật.";
  byId("code").textContent=order.id;
  byId("receipt-head").replaceChildren(byId("code"),badge(order.status));
  byId("receipt").classList.toggle("with-qr",ready);
  byId("transfer").hidden=!ready;
  if(ready){
    showTransfer(order);
    watchPayment(order.id,showReceipt,report);
  } else {
    byId("vietqr").removeAttribute("src");
    byId("bank-lines").replaceChildren();
  }
  byId("receipt-items").replaceChildren(lines(order.items),deliveries(order));
  byId("receipt-total").textContent=money(order.total);
  byId("destination").textContent="Email nhận sản phẩm · "+order.recipient;
  byId("receipt").hidden=false;
  document.title="Đơn "+order.id+" — Thằng Bán Xẻng";
  byId("success").focus();
  byId("receipt").scrollIntoView({block:"start"});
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
    if(wallet.checked)updates?.postMessage("wallet");
  } catch (error) {
    report(error);
  } finally { if(draft) freeze(false); }
});
if (updates) updates.onmessage=({data})=>{
  if(data==="session")location.reload();
  if(data==="wallet")refreshBalance();
};
document.addEventListener("visibilitychange",refreshBalance);
window.addEventListener("pageshow",event=>{ if (event.persisted) location.reload(); });
load();
