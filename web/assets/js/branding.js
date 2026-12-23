import {api,node} from "./orders.js";

async function applyShop(){
  const config=await api("/appearance");
  if(!config.name) return;
  document.title=document.title.replaceAll("Thằng Bán Xẻng",()=>config.name);
  for(const link of document.querySelectorAll(".brand-link")){
    link.setAttribute("aria-label",config.name+" – Trang chủ");
    if(config.logo){
      const image=node("img",undefined,"shop-custom-logo");
      image.referrerPolicy="no-referrer";
      image.alt=config.name;
      image.src=config.logo;
      image.addEventListener("error",()=>link.replaceChildren(node("span",config.name,"shop-wordmark")),{once:true});
      link.replaceChildren(image);
    } else if(config.name!=="Thằng Bán Xẻng"){
      link.replaceChildren(node("span",config.name,"shop-wordmark"));
    }
  }
  const copyright=document.querySelector(".footer-note span");
  if(copyright) copyright.textContent="© "+config.name;
  const help=document.querySelector('.site-footer nav[aria-label="Hỗ trợ"]');
  if(help){
    const normalize=u=>u.replace(/\/+$/,"").toLowerCase();
    const existing=[...document.querySelectorAll(".site-footer a[href], .page-actions a[href]")].map(el=>normalize(el.href));
    for(const key of ["Zalo","Telegram","Facebook"]){
      const url=config[key.toLowerCase()];
      if(!url)continue;
      if(key==="Zalo"&&existing.includes(normalize(url)))continue;
      const a=node("a",key);a.href=url;a.target="_blank";a.rel="noopener noreferrer";help.append(a);
    }
  }
  const header=document.querySelector("header");
  if(config.marquee&&header){
    const strip=node("div",undefined,"shop-notice");
    strip.append(node("span",config.marquee));header.before(strip);
  }
  if(!/^\/(index(\.html)?)?$/.test(location.pathname)) return;
  if(config.banner&&header){
    const banner=node("img",undefined,"shop-banner");
    banner.referrerPolicy="no-referrer";banner.alt=config.name;banner.src=config.banner;
    header.after(banner);
  }
  if(!config.popup||!config.notice||location.hash==="#gio-hang") return;
  try{if(sessionStorage.getItem("shop-notice")===config.notice)return;}catch{}
  const dialog=node("dialog",undefined,"shop-popup");
  const close=node("button","Đã hiểu");
  close.type="button";close.onclick=()=>dialog.close();
  dialog.setAttribute("aria-label","Thông báo từ "+config.name);
  dialog.append(node("h2",config.name),node("p",config.notice),close);
  document.body.append(dialog);
  dialog.onclose=()=>{dialog.remove();try{sessionStorage.setItem("shop-notice",config.notice);}catch{}};
  dialog.showModal();
}
applyShop().catch(()=>{});
