import {api,money,node} from "./orders.js";

const byId=id=>document.getElementById(id);
const checking="Tự động kiểm tra mỗi 4 giây. Nếu đã chuyển, bạn không cần chuyển lại.";

function bankLine(label,value,raw=value){
  const row=node("div"), field=node("dd",value);
  const button=node("button","Sao chép");
  button.type="button";
  button.setAttribute("aria-label","Sao chép "+label.toLowerCase());
  button.onclick=async()=>{
    const feedback=byId("copy-result");
    try {
      await navigator.clipboard.writeText(raw);
      feedback.textContent="Đã sao chép "+label.toLowerCase();
      button.textContent="Đã chép";
      setTimeout(()=>{button.textContent="Sao chép";},1800);
    } catch {
      const range=document.createRange(),selection=window.getSelection();
      range.selectNodeContents(field);
      selection.removeAllRanges();
      selection.addRange(range);
      feedback.classList.remove("visually-hidden");
      feedback.textContent="Trình duyệt chặn sao chép. Hãy sao chép phần đã chọn.";
    }
  };
  row.append(node("dt",label),field,button);
  return row;
}

export function showTransfer(order){
  const {bankId,accountNo,accountName}=order.bank;
  const qr=byId("vietqr"), fallback=byId("qr-error");
  const url=new URL("https://img.vietqr.io/image/"+bankId+"-"+accountNo+"-compact2.png");
  url.search=new URLSearchParams({amount:order.total,addInfo:order.id,accountName});
  qr.onerror=()=>{qr.hidden=true;fallback.hidden=false;};
  qr.hidden=false;
  fallback.hidden=true;
  qr.src=url.href;
  byId("bank-lines").replaceChildren(
    bankLine("Số tiền",money(order.total),String(order.total)),
    bankLine("Ngân hàng",order.bank.gateway),
    bankLine("Số tài khoản",accountNo),
    bankLine("Chủ tài khoản",accountName),
    bankLine("Nội dung chuyển khoản",order.id)
  );
  byId("payment-progress").textContent=checking;
}

// One in-flight request per open receipt. Resume immediately after returning from a banking app.
export function watchPayment(id,render,report){
  const path="/orders?order="+encodeURIComponent(id);
  const progress=byId("payment-progress");
  let timer,busy=false,stopped=false;
  function stop(){
    stopped=true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange",resume);
    window.removeEventListener("pagehide",stop);
  }
  function resume(){
    clearTimeout(timer);
    if(!document.hidden) check();
  }
  async function check(){
    if(stopped||busy||document.hidden) return;
    busy=true;
    try{
      const {order}=await api(path+"&statusOnly=1");
      if(stopped) return;
      if(order.status!=="pending" || !order.canTransfer){
        stop();
        render(order);
        return;
      }
      progress.textContent=checking;
    }catch(error){
      if(["login_required","account_changed","order_missing","banned","site_auth"].includes(error.message)){
        stop();
        report(error);
        return;
      }
      progress.textContent="Chưa kiểm tra được trạng thái. Đang thử lại, vui lòng không chuyển thêm tiền.";
    }finally{
      busy=false;
      if(!stopped&&!document.hidden) timer=setTimeout(check,4000);
    }
  }
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("pagehide",stop);
  if(!document.hidden) timer=setTimeout(check,4000);
}
