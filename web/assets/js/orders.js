import {catalog} from "./catalog.js";

export async function api(path="",data) {
  const response=await fetch("/api/account"+path,{
    credentials:"same-origin", cache:"no-store", redirect:"error", signal:AbortSignal.timeout(15000),
    ...(data && {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)})
  });
  const result=await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

const vnd=new Intl.NumberFormat("vi-VN");
const date=new Intl.DateTimeFormat("vi-VN",{day:"2-digit",month:"2-digit",year:"numeric",
  hour:"2-digit",minute:"2-digit",timeZone:"Asia/Ho_Chi_Minh"});
export const money=value=>vnd.format(value)+" ₫";
export const when=seconds=>date.format(seconds*1000);
export const statuses={pending:"Chờ thanh toán",paid:"Đã thanh toán",completed:"Thành công",cancelled:"Đã hủy",warranty:"Đang bảo hành",exchanged:"Đã đổi acc",refunded:"Đã hoàn tiền"};

export function node(tag,text,className) {
  const el=document.createElement(tag);
  if (text!==undefined) el.textContent=text;
  if (className) el.className=className;
  return el;
}
export const badge=status=>node("span",statuses[status],"order-state state-"+status);

export function lines(items) {
  const list=node("ul",undefined,"order-lines");
  for (const item of items) {
    const product=catalog[item.productId];
    const row=node("li",undefined,"order-line");
    const img=node("img");
    img.alt="";
    img.src=product?.image||"assets/images/icon/account-product.svg";
    const info=node("div");
    info.append(node("strong",item.name || product.name),
      node("span",`${item.planName||(item.kind==="account"?"Tài khoản":item.months+" tháng")} · Số lượng ${item.quantity}`));
    row.append(img,info,node("strong",money(item.total)));
    list.append(row);
  }
  return list;
}

export function orderCard(order) {
  const details=node("details");
  const summary=node("summary");
  const title=node("div",undefined,"order-pair");
  title.append(node("strong",order.id),badge(order.status));
  const amount=node("div",undefined,"order-pair");
  amount.append(node("span",when(order.created_at)),node("strong",money(order.total)));
  summary.append(title,amount);
  const receipt=node("a",order.canTransfer?"Tiếp tục thanh toán VietQR →":"Xem phiếu đặt hàng →");
  receipt.href="checkout.html?order="+encodeURIComponent(order.id);
  details.append(summary,lines(order.items),deliveries(order),node("p","Email nhận sản phẩm · "+order.recipient),receipt);
  return details;
}

export function renderPager(pager,{page,more},go) {
  pager.hidden=page===1 && !more;
  const [prev,label,next]=pager.children;
  prev.disabled=page===1;
  next.disabled=!more;
  prev.onclick=()=>go(page-1);
  next.onclick=()=>go(page+1);
  label.textContent="Trang "+page;
}

export function deliveries(order){
  const wrap=node("div");
  if(order.discount) wrap.append(node("p","Đã giảm "+money(order.discount)+(order.code?" · "+order.code:"")));
  for(const entry of order.delivery||[]){
    const item=node("div",undefined,"issued-item");
    const code=node("code","••••••••");
    const view=node("button","Xem mật khẩu");
    view.type="button";
    const hide=()=>{code.textContent="••••••••";view.textContent="Xem mật khẩu";};
    view.onclick=async()=>{
      if(view.textContent==="Ẩn mật khẩu"){hide();return;}
      view.disabled=true;
      try{
        const data=await api("/delivery",{id:order.id,deliveryId:entry.id});
        code.textContent=data.password;view.textContent="Ẩn mật khẩu";setTimeout(hide,15000);
      }catch{code.textContent="Tải lại đơn hàng để xem thông tin mới.";}
      finally{view.disabled=false;}
    };
    item.append(node("strong",entry.title),node("span",entry.login),code,view);
    wrap.append(item);
  }
  return wrap;
}
