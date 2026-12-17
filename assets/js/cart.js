/* The cart stores choices, never credentials; checkout prices and reservations belong to MySQL. */
(() => {
  "use strict";
  const key="diemanh-cart-draft";
  const money=value=>new Intl.NumberFormat("vi-VN",{style:"currency",currency:"VND"}).format(value);
  const el=(tag,text,attrs={})=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);return n;};
  const button=(text,action,cls="cart-button")=>{const b=el("button",text,{type:"button",class:cls});b.onclick=action;return b;};
  const icon=name=>el("i",undefined,{class:"fa-light fa-"+name,"aria-hidden":"true"});
  function draft(owner){try{const d=JSON.parse(sessionStorage.getItem(key));if(d?.owner===owner&&Number.isFinite(d.at)&&Date.now()-d.at>=0&&Date.now()-d.at<86400000&&Array.isArray(d.rows))return d;}catch{}return {rows:[]};}
  function clear(){try{sessionStorage.removeItem(key);}catch{}}
  function prepare(){
    document.body.classList.add("cart-page-body","product-detail-page");
    const logo=document.querySelector(".pd-brand img"),footerLogo=document.querySelector("#rts-footer .logo img");
    if(logo&&footerLogo)footerLogo.src=logo.src;
  }
  function mount(host,{items,products,api,owner,preference,onExpired}){
    let alive=true,busy=false,checking=false,validationFailed=false,validation=0,timer,requestKey,signature="",confirmTargets=[];
    const saved=draft(owner),views=new Map();
    let rows=items.map(item=>{
      const p=products.find(p=>p.sku===item.sku),old=saved.rows.find(r=>r&&typeof r==="object"&&r.sku===item.sku);
      const newChoice=preference?.sku===item.sku&&preference.at>(saved.at||0),preferred=newChoice?preference.plan_id:old?.planId;
      const plan=p?.plans.find(v=>v.id===preferred)||p?.plans.find(v=>v.stock>0)||p?.plans[0];
      const quantity=Number.isInteger(old?.quantity)&&old.quantity>0?Math.min(old.quantity,20):1;
      const samePlan=plan?.id===old?.planId;
      return {sku:item.sku,name:p?.name||item.name,product:p,planId:plan?.id,quantity,selected:newChoice||old?.selected!==false,price:plan?(plan.sale_vnd??plan.price_vnd):0,review:samePlan&&old?.review===true,oldPrice:samePlan?(old?.oldPrice??old?.price):undefined};
    });
    if(typeof saved.requestKey==="string"&&/^[a-f0-9-]{36}$/.test(saved.requestKey)){requestKey=saved.requestKey;signature=saved.signature||"";}
    function plan(row){return row.product?.plans.find(v=>v.id===row.planId);}
    function valid(row){const p=plan(row);return !!p&&p.stock>0&&Number.isInteger(row.quantity)&&row.quantity>0&&row.quantity<=Math.min(20,p.stock);}
    for(const r of rows){const p=plan(r);if(!p?.stock)r.selected=false;if(p&&Number.isFinite(r.oldPrice)&&r.oldPrice!==r.price)r.review=true;if(p?.stock&&r.quantity>p.stock){r.quantity=p.stock;r.review=true;}}
    function persist(){try{sessionStorage.setItem(key,JSON.stringify({owner,at:Date.now(),requestKey,signature,rows:rows.map(({sku,planId,quantity,selected,price,review,oldPrice})=>({sku,planId,quantity,selected,price,review,oldPrice}))}));}catch{}}
    const root=el("div",undefined,{class:"shopping-cart"}),progress=el("ol",undefined,{class:"cart-progress","aria-label":"Tiến trình mua hàng"});
    ["Giỏ hàng","Thanh toán","Hoàn tất"].forEach((name,index)=>progress.append(el("li",name,index===0?{"aria-current":"step"}:{})));
    const heading=el("div",undefined,{class:"cart-heading"}),title=el("h1","Giỏ hàng"),count=el("span");heading.append(title,count);
    const message=el("p","",{class:"cart-message",role:"status","aria-live":"polite"});message.hidden=true;
    const retry=button("Thử cập nhật lại",()=>validate(),"cart-text");retry.hidden=true;
    const grid=el("div",undefined,{class:"cart-layout"}),left=el("section",undefined,{class:"cart-list","aria-label":"Sản phẩm trong giỏ"}),toolbar=el("div",undefined,{class:"cart-toolbar"}),allLabel=el("label",undefined,{class:"cart-check"}),all=el("input",undefined,{type:"checkbox","aria-label":"Chọn tất cả sản phẩm còn hàng"}),allText=el("span","Chọn tất cả");allLabel.append(all,allText);
    const removeSelected=button("Xóa mục đã chọn",()=>confirmRemoval(),"cart-text");toolbar.append(allLabel,removeSelected);
    const confirm=el("div",undefined,{class:"cart-confirm",role:"group","aria-label":"Xác nhận xóa sản phẩm"}),confirmText=el("p"),cancel=button("Giữ lại",()=>{confirm.hidden=true;confirmTargets=[];},"cart-text"),confirmDelete=button("Xóa sản phẩm",()=>remove(confirmTargets),"cart-button");confirm.append(confirmText,cancel,confirmDelete);confirm.hidden=true;
    const list=el("div");left.append(toolbar,confirm,list);
    const summary=el("aside",undefined,{class:"cart-summary","aria-label":"Tóm tắt đơn hàng"}),summaryTitle=el("h2","Tóm tắt đơn hàng"),selectedText=el("p","",{class:"cart-selected"}),details=el("dl"),subtotal=el("dd"),discount=el("dd"),discountLabel=el("dt","Giảm giá sản phẩm"),total=el("strong","",{class:"cart-total"});
    details.append(el("dt","Tạm tính"),subtotal,discountLabel,discount);
    const totalRow=el("div",undefined,{class:"cart-total-row"});totalRow.append(el("span","Tổng thanh toán"),total);
    const review=button("Xác nhận thay đổi",()=>{for(const r of selected()){r.review=false;r.oldPrice=r.price;}persist();update();},"cart-button cart-review");review.hidden=true;
    const checkout=button("Tiến hành thanh toán",()=>pay(),"cart-checkout"),back=el("a","Tiếp tục mua sắm",{href:"/shop.html",class:"cart-back"}),policy=el("p","Tài khoản được giữ trong 15 phút kể từ khi tạo đơn thanh toán.",{class:"cart-policy"}),delivery=el("p","Thông tin tài khoản được giao trong lịch sử đơn hàng sau khi xác nhận thanh toán.",{class:"cart-policy"});
    summary.append(summaryTitle,selectedText,details,totalRow,review,checkout,back,policy,delivery);grid.append(left,summary);
    const empty=el("section",undefined,{class:"cart-empty"});empty.append(icon("bag-shopping"),el("h2","Giỏ hàng của bạn đang trống"),el("p","Khám phá các phần mềm và lựa chọn gói phù hợp với bạn."),el("a","Khám phá phần mềm",{href:"/shop.html",class:"cart-checkout"}));
    root.append(progress,heading,message,retry,grid,empty);host.replaceChildren(root);
    function selected(){return rows.filter(r=>r.selected&&valid(r));}
    function say(text,error=false){if(!alive)return;message.textContent=text;message.hidden=!text;message.dataset.error=String(error);}
    function buildRows(){
      list.replaceChildren();views.clear();
      for(const row of rows){
        const article=el("article",undefined,{class:"cart-item"}),label=el("label",undefined,{class:"cart-check cart-item-check"}),check=el("input",undefined,{type:"checkbox","aria-label":"Chọn "+row.name});label.append(check);
        const thumb=el("a",undefined,{href:"/shop-details.html?sku="+encodeURIComponent(row.sku),class:"cart-thumb",tabindex:"-1","aria-hidden":"true"});
        if(row.product?.image)thumb.append(el("img",undefined,{src:row.product.image==="/assets/images/adobe/creative-cloud.webp"?"/assets/images/adobe/creative-cloud-icon.webp":row.product.image,width:64,height:64,alt:"",loading:"lazy"}));else thumb.append(icon("box"));
        const body=el("div",undefined,{class:"cart-item-body"}),name=el("h2"),nameLink=el("a",row.name,{href:"/shop-details.html?sku="+encodeURIComponent(row.sku)});name.append(nameLink);
        const type=el("p","Tài khoản phần mềm",{class:"cart-kind"}),availability=el("p","",{class:"cart-stock"}),controls=el("div",undefined,{class:"cart-item-controls"}),planLabel=el("label","Thời hạn sử dụng"),select=el("select",undefined,{"aria-label":"Thời hạn sử dụng của "+row.name});
        for(const p of row.product?.plans||[])select.append(el("option",p.months+" tháng · "+money(p.sale_vnd??p.price_vnd)+(p.stock?" · Còn "+p.stock:" · Hết hàng"),{value:p.id}));
        select.value=String(row.planId||"");planLabel.append(select);
        const qtyLabel=el("label","Số lượng"),stepper=el("div",undefined,{class:"cart-stepper"}),minus=button("",()=>changeQuantity(row,row.quantity-1),"cart-quantity-button"),plus=button("",()=>changeQuantity(row,row.quantity+1),"cart-quantity-button"),qty=el("input",undefined,{type:"number",min:1,max:20,value:row.quantity,inputmode:"numeric","aria-label":"Số lượng "+row.name});minus.append(icon("minus"));plus.append(icon("plus"));minus.setAttribute("aria-label","Giảm số lượng "+row.name);plus.setAttribute("aria-label","Tăng số lượng "+row.name);stepper.append(minus,qty,plus);qtyLabel.append(stepper);controls.append(planLabel,qtyLabel);
        const note=el("p","",{class:"cart-item-note"});body.append(name,type,availability,controls,note);
        const prices=el("div",undefined,{class:"cart-item-prices"}),unit=el("span"),old=el("del"),line=el("strong"),removeButton=button("",()=>remove([row.sku]),"cart-remove");removeButton.append(icon("trash-can"));removeButton.setAttribute("aria-label","Bỏ "+row.name+" khỏi giỏ");prices.append(unit,old,line,removeButton);article.append(label,thumb,body,prices);list.append(article);
        views.set(row.sku,{article,check,select,qty,minus,plus,unit,old,line,note,availability,removeButton});
        check.onchange=()=>{row.selected=check.checked;persist();update();};
        select.onchange=()=>{row.planId=Number(select.value);const p=plan(row);row.price=p?(p.sale_vnd??p.price_vnd):0;row.oldPrice=row.price;row.review=false;if(!p?.stock)row.selected=false;else if(row.quantity>p.stock)row.quantity=Math.min(20,p.stock);persist();update();scheduleValidation();};
        qty.oninput=()=>{row.quantity=Number(qty.value);persist();update(false);scheduleValidation();};
        qty.onchange=()=>changeQuantity(row,Number(qty.value));
      }
    }
    function changeQuantity(row,value){const cap=Math.min(20,plan(row)?.stock||1);row.quantity=Math.max(1,Math.min(cap,Number.isInteger(value)?value:1));persist();update();scheduleValidation();}
    function update(writeInputs=true){
      if(!alive)return;
      count.textContent=rows.length+" sản phẩm";empty.hidden=rows.length>0;grid.hidden=!rows.length;
      const chosen=selected(),available=rows.filter(valid),units=chosen.reduce((n,r)=>n+r.quantity,0),sum=chosen.reduce((n,r)=>n+plan(r).price_vnd*r.quantity,0),payable=chosen.reduce((n,r)=>n+r.price*r.quantity,0),needsReview=chosen.some(r=>r.review);
      all.checked=!!available.length&&available.every(r=>r.selected);all.indeterminate=chosen.length>0&&chosen.length<available.length;all.disabled=busy||!available.length;
      allText.textContent="Chọn tất cả ("+available.length+")";removeSelected.disabled=busy||!selected().length;confirmDelete.disabled=busy;cancel.disabled=busy;
      selectedText.textContent=chosen.length?chosen.length+" sản phẩm · "+units+" tài khoản được chọn":available.length?"Chưa chọn sản phẩm. Tích ô cạnh sản phẩm để tính tổng và thanh toán.":"Chọn gói còn hàng và số lượng hợp lệ để tính tổng.";subtotal.textContent=money(sum);discount.textContent="−"+money(sum-payable);discount.hidden=discountLabel.hidden=sum<=payable;total.textContent=money(payable);
      review.hidden=!needsReview;review.disabled=busy||checking;
      checkout.disabled=busy||checking||validationFailed||!chosen.length||needsReview;checkout.textContent=busy?"Đang tạo đơn…":checking?"Đang kiểm tra giỏ…":"Tiến hành thanh toán";root.setAttribute("aria-busy",String(busy||checking));
      for(const row of rows){
        const v=views.get(row.sku),p=plan(row),stock=p?.stock||0,ok=valid(row);if(!v)continue;
        v.article.dataset.unavailable=String(!stock);v.check.checked=row.selected&&ok;v.check.disabled=busy||!ok;v.select.disabled=busy||!row.product?.plans.length;
        v.qty.disabled=busy||!stock;v.qty.max=String(Math.min(20,stock));if(writeInputs)v.qty.value=row.quantity;
        v.minus.disabled=busy||!stock||row.quantity<=1;v.plus.disabled=busy||!stock||row.quantity>=Math.min(20,stock);v.removeButton.disabled=busy;
        v.availability.textContent=p?"Gói "+p.months+" tháng · "+(stock?"Còn "+stock+" tài khoản":"Tạm hết tài khoản"):"Gói ngừng bán";
        v.plus.title=stock?"Gói "+p.months+" tháng: tối đa "+Math.min(20,stock)+" tài khoản":"Gói hiện hết hàng";
        v.unit.textContent=p?money(row.price)+" / tài khoản":"Gói ngừng bán";v.old.hidden=!p||p.price_vnd<=row.price;v.old.textContent=p?money(p.price_vnd):"";
        v.line.textContent=money(row.price*(Number.isFinite(row.quantity)?row.quantity:0));
        v.note.textContent=row.review?(Number.isFinite(row.oldPrice)&&row.oldPrice!==row.price?"Giá đã đổi từ "+money(row.oldPrice)+" sang "+money(row.price)+". Kiểm tra và xác nhận giá mới.":"Số lượng được cập nhật theo tồn kho mới. Vui lòng xác nhận lại."):(!ok&&stock?"Nhập số lượng từ 1 đến "+Math.min(20,stock)+".":"");v.note.hidden=!v.note.textContent;
      }
    }
    all.onchange=()=>{for(const row of rows)row.selected=valid(row)&&all.checked;persist();update();};
    function confirmRemoval(){confirmTargets=selected().map(r=>r.sku);if(!confirmTargets.length)return;confirmText.textContent="Xóa "+confirmTargets.length+" sản phẩm đã chọn khỏi giỏ?";confirm.hidden=false;cancel.focus();}
    async function remove(targets){
      if(busy||!targets.length)return;busy=true;const selectedTargets=[...targets];update();say("Đang cập nhật giỏ hàng…");
      const removed=[];let failure;
      for(const sku of selectedTargets){try{await api("/api/cart",{sku,selected:false});if(!alive)return;removed.push(sku);}catch(e){if(!alive)return;failure=e;if(e.status===401){persist();onExpired();return;}}}
      if(!alive)return;rows=rows.filter(r=>!removed.includes(r.sku));busy=false;confirm.hidden=true;confirmTargets=[];persist();buildRows();update();say(failure?"Đã xóa "+removed.length+" sản phẩm; các mục chưa xác nhận vẫn được giữ lại. "+failure.message:"Đã xóa "+removed.length+" sản phẩm khỏi giỏ.",!!failure);
    }
    function scheduleValidation(){clearTimeout(timer);validation++;checking=true;update(false);timer=setTimeout(()=>validate(),250);}
    async function validate(){
      clearTimeout(timer);const current=++validation;checking=true;retry.hidden=true;update(false);
      const before=JSON.stringify(rows.map(r=>r.product));
      try{
        const result=await api("/api/products");if(!alive||current!==validation)return false;
        for(const row of rows){
          row.product=result.products.find(p=>p.sku===row.sku);row.name=row.product?.name||row.name;const p=plan(row);
          if(!p?.stock)row.selected=false;
          const price=p?(p.sale_vnd??p.price_vnd):0;
          if(price!==row.price){row.oldPrice=row.price;row.price=price;row.review=true;}
          if(p?.stock&&row.quantity>p.stock){row.quantity=Math.min(20,p.stock);row.review=true;}
        }
        validationFailed=false;persist();if(before!==JSON.stringify(rows.map(r=>r.product)))buildRows();say(rows.some(r=>r.review)?"Giá hoặc tồn kho vừa thay đổi. Vui lòng kiểm tra các mục được chọn.":"");return true;
      }catch(e){if(!alive||current!==validation)return false;validationFailed=true;if(e.status===401){persist();onExpired();}else{say("Chưa kiểm tra được giá và tồn kho. "+e.message,true);retry.hidden=false;}return false;}
      finally{if(alive&&current===validation){checking=false;update();}}
    }
    async function pay(){
      if(busy||checking||validationFailed||!selected().length||selected().some(r=>r.review))return;
      busy=true;update();
      try{
        if(!await validate())return;
        const chosen=selected();if(!chosen.length){say("Không có sản phẩm còn hàng được chọn.",true);return;}if(chosen.some(r=>r.review))return;
        const payload=chosen.map(r=>({plan_id:r.planId,quantity:r.quantity,expected_price_vnd:r.price})).sort((a,b)=>a.plan_id-b.plan_id);
        const next=JSON.stringify(payload);if(!requestKey||signature!==next){requestKey=crypto.randomUUID();signature=next;}persist();
        const result=await api("/api/account/checkout",{items:payload,request_key:requestKey});if(!alive)return;
        requestKey=undefined;signature="";persist();location.assign("/account/orders?order="+result.id);
      }catch(e){if(!alive)return;if(e.status===401){persist();onExpired();return;}if(e.status===409)await validate();say(e.message+" Giỏ hàng vẫn được giữ nguyên để bạn kiểm tra.",true);}
      finally{if(alive){busy=false;update();}}
    }
    buildRows();update();persist();
    return {destroy(){alive=false;validation++;clearTimeout(timer);host.replaceChildren();},refresh:validate};
  }
  window.StoreCart={mount,prepare,clear};
})();
