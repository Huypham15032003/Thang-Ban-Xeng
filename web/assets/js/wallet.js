import {api,money,node,when} from "./orders.js";

const xu=value=>value.toLocaleString("vi-VN")+" xu";
const types={deposit:"Nạp xu",credit:"Cộng xu",debit:"Trừ xu",purchase:"Thanh toán",refund:"Hoàn xu"};
const states={pending:"Chờ duyệt",approved:"Đã cộng xu",rejected:"Đã từ chối",cancelled:"Đã hủy"};
const messages={
  topup_pending:"Bạn có một yêu cầu đang chờ duyệt. Hãy làm mới ví.",
  topup_changed:"Trạng thái đã thay đổi. Hãy làm mới để xem kết quả.",
  too_many:"Bạn đã gửi nhiều yêu cầu liên tiếp. Vui lòng đợi 10 phút.",
  amount:"Nhập số tiền nguyên dương, tối đa 12 chữ số.",
  write_conflict:"Dữ liệu vừa thay đổi. Hãy làm mới ví trước khi thử lại.",
  banned:"Tài khoản đã bị khóa. Vui lòng liên hệ cửa hàng."
};
const byId=id=>document.getElementById(id);
const presets=()=>document.querySelectorAll("[data-amount]");

export function createWallet(scope,updateBalance){
  const host=byId("vi-xu"),form=byId("topup-form"),input=byId("topup-amount");
  const notice=byId("wallet-status"),cancel=byId("cancel-request"),more=byId("wallet-more");
  const tabs=host.querySelectorAll("[data-wallet-tab]");
  const updates=typeof BroadcastChannel==="function"?new BroadcastChannel("diemanh-cart"):null;
  let data,pending,busy=false,tab="history",limit=6,request,timer;

  function list(){
    const records=data?.[tab]||[],fragment=document.createDocumentFragment();
    const requests=tab==="topups";
    for(const record of records.slice(0,limit)){
      const row=node("li"),left=node("div"),right=node("div");
      if(requests){
        left.append(node("strong",record.id),node("small",when(record.created_at)));
        if(record.reason)left.append(node("small",record.reason));
        right.append(node("strong",money(record.amount)),node("small",states[record.status],"xu-"+record.status));
      }else{
        left.append(node("strong",types[record.kind]||"Giao dịch"),node("small",when(record.created_at)));
        if(record.reason)left.append(node("small",record.reason));
        right.append(node("strong",(record.delta>0?"+":"")+xu(record.delta),record.delta>0?"xu-approved":""),
          node("small","Số dư "+xu(record.balance)));
      }
      row.append(left,right);
      fragment.append(row);
    }
    if(!records.length)fragment.append(node("li",requests?"Bạn chưa gửi yêu cầu nạp xu.":"Bạn chưa có giao dịch xu.","xu-empty"));
    byId("wallet-list").replaceChildren(fragment);
    more.hidden=records.length<=limit;
    for(const button of tabs)button.setAttribute("aria-pressed",String(button.dataset.walletTab===tab));
  }
  function showTab(value){tab=value;limit=6;list();}
  function updateInput(){
    input.setCustomValidity("");
    const value=input.value.trim();
    const amount=/^(?:[0-9]{1,12}|[0-9]{1,3}(?:\.[0-9]{3}){1,3})$/.test(value)?Number(value.replaceAll(".","")):0;
    for(const button of presets())button.setAttribute("aria-pressed",String(amount===Number(button.dataset.amount)));
    byId("topup-preview").textContent=amount?"Bạn sẽ nhận "+xu(amount)+" sau khi quản trị viên duyệt.":
      "Xu được cộng vào tài khoản này sau khi quản trị viên duyệt.";
    return amount;
  }
  function display(next){
    const old=pending;
    data=next;
    byId("wallet-balance").textContent=xu(data.balance);
    updateBalance(data.balance);
    byId("wallet-deposit").textContent=money(data.deposit);
    byId("wallet-balance").classList.toggle("wide-value",Math.max(data.balance,data.deposit)>=10000000);
    pending=data.topups.find(r=>r.status==="pending");
    form.hidden=!!pending;
    byId("topup-waiting").hidden=!pending;
    if(pending){
      byId("pending-label").textContent="Chờ duyệt · "+xu(pending.amount);
      byId("pending-receipt").textContent=pending.id+" · "+when(pending.created_at);
    }else if(old){
      const closed=data.topups.find(r=>r.id===old.id);
      if(closed)notice.textContent=states[closed.status]+" · "+closed.id+(closed.reason?" · "+closed.reason:"");
    }
    list();
  }
  function schedule(){
    clearTimeout(timer);
    if(pending&&!host.hidden&&!document.hidden)timer=setTimeout(()=>sync(),30000);
  }
  async function sync(body){
    if(busy||host.hidden)return;
    busy=true;
    host.setAttribute("aria-busy","true");
    for(const el of [cancel,byId("wallet-refresh"),...form.elements])el.disabled=true;
    notice.classList.remove("xu-error");
    notice.textContent=body?"Đang xử lý…":data?"":"Đang tải ví…";
    try{
      const next=await api("/wallet",body);
      if(next.scope!==scope)throw new Error("account_changed");
      notice.textContent="";
      display(next);
      if(body){
        request=null;
        form.reset();
        updateInput();
        showTab("topups");
        updates?.postMessage("wallet");
      }
    }catch(error){
      if(["account_changed","login_required","banned"].includes(error.message))return location.reload();
      notice.classList.add("xu-error");
      notice.textContent=messages[error.message]||"Chưa xác nhận được kết quả. Hãy làm mới ví để kiểm tra.";
    }finally{
      busy=false;
      host.removeAttribute("aria-busy");
      for(const el of [cancel,byId("wallet-refresh"),...form.elements])el.disabled=false;
      schedule();
    }
  }
  input.oninput=updateInput;
  for(const button of presets())button.onclick=()=>{
    input.value=Number(button.dataset.amount).toLocaleString("vi-VN");
    updateInput();
  };
  form.onsubmit=event=>{
    event.preventDefault();
    const amount=updateInput();
    if(!amount){input.setCustomValidity(messages.amount);input.reportValidity();return;}
    if(!request||request.amount!==amount)request={scope,amount,requestId:crypto.randomUUID(),action:"request"};
    sync(request);
  };
  cancel.onclick=()=>{
    if(pending&&window.confirm("Hủy yêu cầu nạp "+xu(pending.amount)+"?"))sync({scope,id:pending.id,action:"cancel"});
  };
  for(const button of tabs)button.onclick=()=>showTab(button.dataset.walletTab);
  more.onclick=()=>{limit+=10;list();};
  byId("wallet-refresh").onclick=()=>sync();
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden)clearTimeout(timer);
    else if(!host.hidden)sync();
  });
  if(updates)updates.onmessage=event=>{
    if(event.data==="wallet"&&!document.hidden)sync();
  };
  return {open:()=>sync(),close:()=>clearTimeout(timer)};
}
