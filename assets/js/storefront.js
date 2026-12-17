(() => {
  const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
  fetch("/api/store-settings",{cache:"no-store",headers:{Accept:"application/json"}}).then(r=>r.ok?r.json():null).then(data=>{
    if(!data)return;const s=data.settings;
    const contact=document.querySelector("#product-contact");
    if(contact&&(s.email||s.zalo)){contact.hidden=false;contact.textContent=s.email||"Hỗ trợ qua Zalo";contact.href=s.email?"mailto:"+s.email:s.zalo;}
    document.querySelectorAll('img[src*="/adobe/logo-"]').forEach(img=>{const light=img.src.includes("logo-light");img.src=s.logo==="/assets/images/adobe/logo-dark.png"&&light?"/assets/images/adobe/logo-light.png":s.logo;img.alt=s.brand;});
    const icon=document.querySelector('link[rel="icon"]');if(icon)icon.href=s.favicon;
    document.querySelectorAll(".rts-hero-banner").forEach(b=>{b.style.backgroundImage='url("'+s.banner+'")';b.dataset.bgSrc=s.banner;});
    if(s.banner_title&&s.banner_title!=="Phần mềm cho công việc của bạn"){const h=document.querySelector(".banner-title");if(h){h.textContent=s.banner_title;h.setAttribute("aria-label",s.banner_title);}}
    const footer=document.querySelector("#rts-footer");if(!footer)return;
    const copyright=footer.querySelector(".copyright-area-inner > p");if(copyright)copyright.textContent="© "+s.brand+" · Cửa hàng phần mềm";
    const touch=footer.querySelector(".get-touch");if(touch){touch.replaceChildren();for(const [key,label] of [["email","Email hỗ trợ"],["zalo","Zalo"],["facebook","Facebook"]])if(s[key]){const li=node("li",""),a=node("a",label+": "+s[key]);a.href=key==="email"?"mailto:"+s[key]:s[key];li.append(a);touch.append(li);}if(!touch.childElementCount)touch.append(node("li","Thông tin hỗ trợ đang được cập nhật."));}
    const container=footer.querySelector(".container"),policies=node("div","");policies.className="store-policies";
    for(const [key,title] of [["warranty","Chính sách bảo hành"],["refund","Chính sách hoàn tiền"],["terms","Điều khoản mua hàng"],["privacy","Chính sách riêng tư"]])if(s[key]){const d=node("details","");d.id="chinh-sach-"+key;d.append(node("summary",title),node("p",s[key]));policies.append(d);}
    container.append(policies);
    footer.querySelectorAll(".footer-social").forEach(n=>n.hidden=true);
  }).catch(()=>{});
})();
