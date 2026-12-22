import "./branding.js";
import {loadProducts,loadProvider} from "./inventory.js";
import {supplierTab} from "./account-routes.js";
import {openView, closeView} from "./operations.js";

const views={
  "#tong-quan":["ops","Tổng quan"],
  "#don-hang":["ops","Đơn hàng & bảo hành"],
  "#thanh-vien":["ops","Thành viên"],
  "#kho":["ops","Kho tài khoản"],
  "#cai-dat":["ops","Cài đặt"],
  "#nhat-ky":["ops","Nhật ký quản trị"],
  "#san-pham":["products-panel","Sản phẩm",loadProducts],
  [supplierTab]:["provider-panel","Nhà cung cấp",loadProvider]
};
function navigate(){
  if(location.hash==="#gia-goi") history.replaceState(null,"","#san-pham");
  const hash=Object.hasOwn(views,location.hash)?location.hash:supplierTab;
  const [id,title,load]=views[hash];
  closeView();
  for(const panel of document.querySelectorAll("main")) panel.hidden=panel.id!==id;
  for(const tab of document.querySelectorAll(".admin-nav a")){
    if(tab.hash===(hash==="#nhat-ky"?"#cai-dat":hash)) tab.setAttribute("aria-current","page");
    else tab.removeAttribute("aria-current");
  }
  document.title=title+" — Thằng Bán Xẻng";
  if(load) load();
  else openView(hash,title);
  window.scrollTo(0,0);
}
if(typeof BroadcastChannel==="function"){
  const changes=new BroadcastChannel("diemanh-cart");
  changes.onmessage=({data})=>{ if(data==="session") location.reload(); };
}
window.addEventListener("hashchange",navigate);
window.addEventListener("pageshow",event=>{if(event.persisted) location.reload();});
navigate();
