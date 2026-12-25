import "./branding.js";
import {loadProducts,loadProvider} from "./inventory.js";
import {supplierTab} from "./account-routes.js";
import {openView, closeView} from "./operations.js";

const views={
  "#tong-quan":["ops","Tổng quan"],
  "#don-hang":["ops","Đơn hàng & bảo hành"],
  "#vi-xu":["ops","Ví & xu"],
  "#thanh-vien":["ops","Thành viên"],
  "#kho":["ops","Kho tài khoản"],
  "#cai-dat":["ops","Cài đặt"],
  "#nhat-ky":["ops","Nhật ký quản trị"],
  "#san-pham":["products-panel","Sản phẩm",loadProducts],
  [supplierTab]:["provider-panel","Nhà cung cấp",loadProvider]
};
const rail=document.getElementById("admin-rail");
const menu=document.getElementById("menu-open");
const dismiss=document.getElementById("menu-close");
const shade=document.querySelector(".rail-shade");
const mobile=matchMedia("(max-width: 959px)");
for(const svg of document.querySelectorAll("#admin-rail svg,.mobile-console svg"))svg.setAttribute("aria-hidden","true");
function toggleRail(open=false){
  const expanded=open&&mobile.matches;
  const restore=mobile.matches&&!shade.hidden&&!expanded;
  document.body.classList.toggle("rail-open",expanded);
  menu.setAttribute("aria-expanded",String(expanded));
  shade.hidden=!expanded;
  rail.inert=mobile.matches&&!expanded;
  for(const node of document.querySelectorAll("main,.mobile-console"))node.inert=expanded;
  if(expanded)dismiss.focus();
  else if(restore)menu.focus();
}
mobile.onchange=()=>toggleRail();
menu.onclick=()=>toggleRail(true);
dismiss.onclick=shade.onclick=()=>toggleRail();
rail.addEventListener("click",e=>{if(e.target.closest("a"))toggleRail();});
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!shade.hidden){toggleRail();menu.focus();}
});
function navigate(){
  if(location.hash==="#gia-goi") history.replaceState(null,"","#san-pham");
  const [requested,options]=location.hash.split("?");
  const hash=Object.hasOwn(views,requested)?requested:"#tong-quan";
  const [id,title,load]=views[hash];
  toggleRail();
  closeView();
  for(const panel of document.querySelectorAll("main")) panel.hidden=panel.id!==id;
  for(const tab of document.querySelectorAll(".admin-nav a")){
    if(tab.hash===hash) tab.setAttribute("aria-current","page");
    else tab.removeAttribute("aria-current");
  }
  document.title=title+" — Thằng Bán Xẻng";
  if(load) load();
  else openView(hash,title,new URLSearchParams(options));
  window.scrollTo(0,0);
}
if(typeof BroadcastChannel==="function"){
  const changes=new BroadcastChannel("diemanh-cart");
  changes.onmessage=({data})=>{
    if(data==="session")location.reload();
    if(data==="wallet")window.dispatchEvent(new Event("wallet-updated"));
  };
}
window.addEventListener("hashchange",navigate);
window.addEventListener("pageshow",event=>{if(event.persisted) location.reload();});
navigate();
