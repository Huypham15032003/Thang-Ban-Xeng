(() => {
  "use strict";
  const currency = value => new Intl.NumberFormat("vi-VN").format(value);
  function node(tag,text,attrs={}){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);return n;}
  const $ = selector => document.querySelector(selector);
  const add=$("#add-full-app"), buy=$("#buy-now"), actions=[add,buy].filter(Boolean);
  const catalogRow=$("#danh-muc > .row"),catalogTemplate=catalogRow?.firstElementChild?.cloneNode(true);
  let selectedPlan, request=0, hasProduct=false;
  function availability(plan) {
    selectedPlan=plan;
    actions.forEach(button=>{button.dataset.planId=plan?.id||"";button.dataset.available=String(Boolean(plan?.stock));button.disabled=!plan?.stock;});
    $("#product-price").textContent=plan?currency(plan.sale_vnd??plan.price_vnd)+" ₫":"Chưa có gói đang bán";
    $("#product-duration").textContent=plan?"/ "+plan.months+" tháng":"";
    const original=$("#product-original-price");
    original.hidden=!(plan&&plan.sale_vnd!==null&&plan.sale_vnd<plan.price_vnd);
    original.textContent=original.hidden?"":currency(plan.price_vnd)+" ₫";
    const stock=$("#product-stock");stock.dataset.available=String(Boolean(plan?.stock));
    stock.textContent=plan?.stock?"Còn "+plan.stock+" tài khoản · Giao trực tuyến":plan?"Tạm hết tài khoản":"Gói đang ngừng bán";
  }
  function details(product) {
    if(!product){
      hasProduct=false;$("#creative-cloud").dataset.unavailable="true";
      $("#product-title").textContent="Gói hiện không khả dụng";
      $("#product-description").textContent="Sản phẩm có thể đã ngừng bán. Bạn có thể xem các gói khác trong cửa hàng.";
      availability(null);$("#product-options").replaceChildren();$("#product-plans").hidden=true;
      $("#product-artwork").hidden=true;$(".pd-previews").hidden=true;$(".pd-art-caption").hidden=true;$(".pd-information").hidden=true;
      return;
    }
    hasProduct=true;$("#creative-cloud").dataset.unavailable="false";
    document.title=product.name+" — Điểm Ảnh";
    $("#product-title").textContent=product.name;$("#product-description").textContent=product.description;
    $("#product-category").textContent=product.category;
    const img=$("#product-artwork");img.src=product.image;img.alt=product.name;img.hidden=false;
    const previews=$(".pd-previews"), creative=product.sku==="ADOBE-CC-FULL";
    previews.hidden=!creative;$(".pd-art-caption").hidden=!creative;
    if(creative){
      const first=previews.querySelector("img");first.src=product.image;
      previews.querySelectorAll("button").forEach((button,index)=>{
        button.setAttribute("aria-pressed",String(index===0));
        button.onclick=()=>{const thumb=button.querySelector("img");img.src=thumb.src;img.alt=button.getAttribute("aria-label").replace("Xem ảnh ","");previews.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b===button)));};
      });
    }
    const options=$("#product-options"), fieldset=$("#product-plans");options.replaceChildren();fieldset.hidden=!product.plans.length;
    if(product.plans.length===1){
      fieldset.querySelector("legend").textContent="Thời hạn sử dụng";
      const plan=product.plans[0], option=node("div",undefined,{class:"pd-option pd-option-static"}), copy=node("div");
      copy.append(node("strong",plan.months+" tháng"),node("small",plan.stock?"Có sẵn":"Tạm hết tài khoản"));
      option.append(copy,node("span",currency(plan.sale_vnd??plan.price_vnd)+" ₫",{class:"pd-option-price"}));options.append(option);availability(plan);
    }else{
      fieldset.querySelector("legend").textContent="Chọn thời hạn sử dụng";
      const initial=product.plans.find(p=>p.id===selectedPlan?.id)||product.plans.find(p=>p.stock>0)||product.plans[0];
      for(const plan of product.plans){
        const label=node("label",undefined,{class:"pd-option"}), input=node("input",undefined,{type:"radio",name:"product-plan",value:plan.id}), copy=node("div");
        input.checked=plan===initial;input.onchange=()=>{if(input.checked){availability(plan);$("#cart-message").hidden=true;}};
        copy.append(node("strong",plan.months+" tháng"),node("small",plan.stock?"Còn "+plan.stock+" tài khoản":"Tạm hết tài khoản"));
        label.append(input,copy,node("span",currency(plan.sale_vnd??plan.price_vnd)+" ₫",{class:"pd-option-price"}));options.append(label);
      }
      availability(initial);
    }
    fieldset.disabled=false;
    const specs=$("#product-specifications");specs.replaceChildren();
    for(const [label,value]of [["Mã sản phẩm",product.sku],["Danh mục",product.category],["Hình thức","Tài khoản phần mềm"],["Bàn giao","Trong chi tiết đơn hàng sau khi xác nhận thanh toán"]])specs.append(node("dt",label),node("dd",value));
    const warranty=$("#product-warranty");warranty.replaceChildren();$("#product-warranty-note").hidden=!product.warranty;
    if(product.warranty)warranty.append(node("h3","Chính sách bảo hành"),node("p",product.warranty));
    $("#product-instructions").textContent=product.instructions||"Sau khi cửa hàng xác nhận thanh toán và giao tài khoản, mở Đơn hàng của tôi, chọn đơn đã mua và đọc thông tin bàn giao. Sử dụng tài khoản theo hướng dẫn trong đơn. Liên hệ Chat hỗ trợ kèm mã đơn nếu bạn cần trợ giúp.";
    const apps=$("#product-apps");apps.hidden=!creative;apps.replaceChildren();
    if(creative){
      apps.append(node("h3","Các ứng dụng tiêu biểu"));
      const list=node("div",undefined,{class:"pd-apps"});
      for(const [name,image]of [["Photoshop","photoshop"],["Illustrator","illustrator"],["Lightroom","lightroom"],["Premiere Pro","premiere-pro"],["After Effects","after-effects"]]){
        const item=node("span");item.append(node("img",undefined,{src:"/assets/images/adobe/"+image+"-icon.webp",width:32,height:32,alt:"",loading:"lazy"}),node("span",name));list.append(item);
      }
      apps.append(list);
    }
    $(".pd-information").hidden=false;
  }
  async function load(){
    const current=++request;
    const catalogStatus=$("#catalog-status"),catalogRetry=$("#store-catalog-retry");
    if(catalogStatus){catalogStatus.hidden=false;catalogStatus.textContent="Đang tải danh mục phần mềm…";catalogRetry.hidden=true;}
    if(add){actions.forEach(b=>{b.disabled=true;b.dataset.available="false";});$("#product-plans").disabled=true;$("#creative-cloud").setAttribute("aria-busy","true");$("#catalog-message").textContent="Đang tải thông tin gói…";$("#catalog-message").dataset.error="false";$("#catalog-retry").hidden=true;}
    try{
      const response=await fetch("/api/products",{cache:"no-store",headers:{Accept:"application/json"}});
      if(!response.ok)throw new Error("Chưa tải được giá và tồn kho. Vui lòng thử lại.");
      const products=(await response.json()).products;
      if(current!==request)return;
      const sku=new URLSearchParams(location.search).get("sku")||"ADOBE-CC-FULL",product=products.find(p=>p.sku===sku);
      document.querySelectorAll("[data-product-count]").forEach(n=>n.textContent=products.length);
      if(catalogRow&&catalogTemplate){
        catalogRow.replaceChildren();
        products.forEach(p=>{const card=catalogTemplate.cloneNode(true);card.querySelector(".shopr-wrapper").removeAttribute("id");card.querySelectorAll("a").forEach(a=>{a.href="/shop-details.html?sku="+encodeURIComponent(p.sku);a.setAttribute("aria-label","Xem "+p.name);});const img=card.querySelector("img");img.src=p.image;img.alt=p.name;card.querySelector(".title a").textContent=p.name;const captions=card.querySelectorAll(".content-area > p"),stock=p.plans.find(v=>v.months===p.duration_months)?.stock||0;captions[0].textContent=p.category;captions[1].textContent=currency(p.price_vnd)+" ₫ / "+p.duration_months+" tháng · "+(stock?"Còn "+stock+" tài khoản":"Tạm hết hàng");catalogRow.append(card);});
        if(!products.length)catalogRow.append(node("p","Chưa có phần mềm đang mở bán."));
        $(".shop-filter-area > p").textContent=products.length+" phần mềm";
        $("#danh-muc").hidden=false;catalogStatus.hidden=true;
      }
      if(add){details(product);$("#catalog-message").hidden=true;}
    }catch(error){
      if(current!==request)return;
      document.querySelectorAll("[data-product-count]").forEach(n=>n.textContent="—");
      if(catalogStatus){catalogStatus.textContent="Chưa tải được danh mục phần mềm. Vui lòng thử lại.";catalogStatus.hidden=false;catalogRetry.hidden=false;}
      if(add){actions.forEach(b=>{b.disabled=true;b.dataset.available="false";});if(!hasProduct)$("#product-title").textContent="Chưa tải được sản phẩm";$("#product-stock").textContent="Chưa xác minh được tồn kho";$("#product-price").textContent="—";$("#product-duration").textContent="";$("#product-original-price").hidden=true;const status=$("#catalog-message");status.textContent=error.message||"Không kết nối được. Vui lòng thử tải lại.";status.dataset.error="true";status.hidden=false;$("#catalog-retry").hidden=false;}
    }finally{if(add&&current===request)$("#creative-cloud").setAttribute("aria-busy","false");}
  }
  const catalogRetry=$("#store-catalog-retry");if(catalogRetry)catalogRetry.onclick=load;
  if(add){
    const tabs=[...document.querySelectorAll(".pd-tabs [role=tab]")];
    function tab(id,focus=false){
      const selected=tabs.find(b=>b.getAttribute("aria-controls")===id);if(!selected)return;
      for(const button of tabs){const active=button===selected;button.setAttribute("aria-selected",String(active));button.tabIndex=active?0:-1;$("#"+button.getAttribute("aria-controls")).hidden=!active;}
      if(focus)selected.focus();
    }
    for(const [index,button]of tabs.entries()){
      button.onclick=()=>tab(button.getAttribute("aria-controls"));
      button.onkeydown=event=>{
        let next;if(event.key==="ArrowRight")next=(index+1)%tabs.length;else if(event.key==="ArrowLeft")next=(index+tabs.length-1)%tabs.length;else if(event.key==="Home")next=0;else if(event.key==="End")next=tabs.length-1;else return;
        event.preventDefault();tab(tabs[next].getAttribute("aria-controls"),true);
      };
    }
    document.querySelectorAll("[data-product-tab]").forEach(link=>link.onclick=event=>{event.preventDefault();const id=link.dataset.productTab;tab(id,true);$(".pd-information").scrollIntoView({block:"start"});});
    document.querySelectorAll("[data-open-support]").forEach(button=>button.onclick=()=>document.querySelector(".sc-launcher")?.click());
    $("#catalog-retry").onclick=()=>{$("#catalog-message").hidden=false;load();};
    document.addEventListener("product:refresh",load);
  }
  load();
})();
