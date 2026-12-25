import {setupCart} from "./cart.js";
import {api, node, orderCard, renderPager} from "./orders.js";
import "./branding.js";
import {adminHome, loginDestination} from "./account-routes.js";

(() => {
  const byId = id => document.getElementById(id);
  const page = byId("account-page");
  const auth = byId("tai-khoan");
  const orders = byId("don-hang");
  const form = byId("password-form");
  const email = byId("auth-email");
  const password = byId("auth-password");
  const keep = byId("keep-password");
  const confirm = byId("auth-confirm");
  let register = location.hash === "#dang-ky";
  let signedIn = false;
  let adminSession = false;
  let walletPanel, accountScope, loadedOrders=false;
  const updateBalance=value=>{
    const label=value.toLocaleString("vi-VN")+" xu";
    const shortcut=document.querySelector(".wallet-shortcut");
    if(shortcut){
      shortcut.querySelector("span").textContent=label;
      shortcut.title="Ví xu · "+label;
      shortcut.setAttribute("aria-label",shortcut.title);
    }
    if(page)byId("wallet-preview").textContent=label;
  };
  let returnToWallet=location.hash==="#vi-xu";
  let busy = false;
  let provider;
  let rendering = 0;
  const sage=page?.querySelector("sage-status");
  const Sage=customElements.get("sage-status");
  const motion=byId("motion");
  if (sage && Sage) {
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
    const pause=value=>{
      Sage.paused=value;
      motion.classList.toggle("paused",value);
      motion.setAttribute("aria-label",value ? "Phát hoạt ảnh" : "Tạm dừng hoạt ảnh");
      if (value) sage.advance(.55);
      else sage.parentElement.append(sage);
    };
    motion.hidden=false;
    motion.addEventListener("click",()=>pause(!Sage.paused));
    reduced.addEventListener("change",e=>pause(e.matches));
    if (reduced.matches) pause(true);
  }
  function scene(state) {
    if (!sage || !Sage || sage.state===state) return;
    sage.set(state,"Thằng Bán Xẻng");
    if (Sage.paused) sage.advance(.55);
  }

  const messages = {
    banned:"Tài khoản bị khóa. Hãy liên hệ cửa hàng để được hỗ trợ.",
    site_auth: "Phiên truy cập đã hết hạn. Hãy tải lại trang để tiếp tục.",
    unavailable: "Tài khoản Google này đã gắn với một tài khoản truy cập khác.",
    invalid_google: "Không xác minh được tài khoản Google. Vui lòng chọn lại tài khoản.",
    challenge: "Lượt xác minh đã hết hạn. Vui lòng thử lại.",
    google_disabled: "Đăng nhập bằng Google chưa được bật.",
    google_unavailable: "Máy chủ Thằng Bán Xẻng chưa lấy được khóa xác minh từ Google. Hãy thử lại sau ít phút.",
    google_script: "Trình duyệt chưa tải được nút Google. Hãy kiểm tra kết nối hoặc trình chặn nội dung.",
    credentials: "Email hoặc mật khẩu chưa đúng. Hãy thử lại.",
    registered: "Email này đã có tài khoản dùng mật khẩu. Hãy chọn Đăng nhập.",
    email: "Nhập địa chỉ email hợp lệ.",
    password_length: "Mật khẩu cần ít nhất 8 ký tự và không được chỉ gồm dấu cách.",
    password_bytes: "Mật khẩu quá dài. Hãy dùng tối đa 72 byte, chữ có dấu có thể chiếm nhiều byte.",
    too_many: "Bạn đã thử quá nhiều lần. Vui lòng chờ 10 phút rồi thử lại.",
    cookies: "Hãy cho phép cookie của trang để duy trì đăng nhập."
  };

  async function walletChanged(){
    if(!accountScope||page&&!byId("vi-xu").hidden)return;
    try{
      const next=await api();
      if(next.cart?.scope!==accountScope)return location.reload();
      updateBalance(next.account.balance||0);
    }catch{ /* A subsequent visit revalidates the balance. */ }
  }
  const cart = setupCart(api,walletChanged);
  function message(text="") {
    if (!page) return;
    byId("account-message").textContent = text;
    byId("account-message").hidden = !text;
  }
  function passwordError(text="",field) {
    const notice=byId("password-error");
    notice.hidden=!text;
    notice.textContent=text;
    for (const input of [email,password,keep,confirm]) {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
    if (field) {
      field.setAttribute("aria-invalid","true");
      field.setAttribute("aria-describedby",notice.id);
      if (field===keep) field.shadowRoot.querySelector("input").focus();
      else field.focus();
    }
  }
  function visibility(button,reveal) {
    const field=byId(button.getAttribute("aria-controls"));
    field.type=reveal ? "text" : "password";
    button.setAttribute("aria-label",(reveal ? "Ẩn" : "Hiện")+(field===confirm ? " mật khẩu xác nhận" : " mật khẩu"));
  }
  function clearPasswords() {
    password.value="";
    keep.value="";
    confirm.value="";
    for (const button of form.querySelectorAll(".password-toggle")) visibility(button,false);
    passwordError();
  }
  function submitPassword(event) {
    event.preventDefault();
    if (busy) return;
    message();
    email.value=email.value.trim();
    if (!email.validity.valid || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value))
      return passwordError(messages.email,email);
    const typedPassword=register ? keep.value : password.value;
    const field=register ? keep : password;
    if (!typedPassword) return passwordError("Hãy nhập mật khẩu.",field);
    if ([...typedPassword].length<8 || !typedPassword.trim())
      return passwordError(messages.password_length,field);
    if (new TextEncoder().encode(typedPassword).length>72)
      return passwordError(messages.password_bytes,field);
    if (register && typedPassword!==confirm.value)
      return passwordError("Mật khẩu xác nhận chưa khớp.",confirm);
    passwordError();
    complete("/password",{mode:register?"register":"login",email:email.value,password:typedPassword});
  }
  function links(account,isAdmin=false) {
    signedIn=!!account;
    adminSession=signedIn && isAdmin;
    const tools=document.querySelector(".shop-tools");
    if(account && tools && !tools.querySelector(".wallet-shortcut")){
      const link=node("a",undefined,"wallet-shortcut");
      link.href="account.html#vi-xu";
      link.innerHTML='<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M20 8V5H5a2 2 0 0 0 0 4h16v11H5a2 2 0 0 1-2-2V7m18 6h-5v3h5"/></svg><span>Ví xu</span>';
      tools.prepend(link);
    }
    if(!account)tools?.querySelector(".wallet-shortcut")?.remove();
    else updateBalance(account.balance||0);
    for (const link of document.querySelectorAll("[data-account-link]")) {
      const manage=adminSession && link.classList.contains("site-account");
      const label=manage ? "Quản trị" : signedIn ? (link.dataset.signedLabel || "Đơn hàng")
        : link.dataset.signedLabel ? "Đăng nhập để xem đơn hàng" : "Đăng nhập";
      link.href=manage ? adminHome : signedIn ? "account.html#don-hang" : "account.html#tai-khoan";
      if (manage) link.removeAttribute("aria-current");
      link.setAttribute("aria-label",label);
      (link.querySelector("span") || link).textContent=label;
    }
  }
  function switchMode() {
    scene(register ? "waiting" : "reading");
    const active=byId(register ? "mode-register" : "mode-login");
    const inactive=byId(register ? "mode-login" : "mode-register");
    active.setAttribute("aria-current","page");
    inactive.removeAttribute("aria-current");
    document.title=active.textContent+" — Thằng Bán Xẻng";
    clearPasswords();
    byId("login-password-field").hidden=register;
    byId("new-password-field").hidden=!register;
    password.disabled=register;
    if (register) keep.setAttribute("name","password");
    else keep.removeAttribute("name");
    byId("confirm-field").hidden=!register;
    confirm.disabled=!register;
    confirm.required=register;
    byId("password-submit").textContent=register ? "Đăng ký" : "Đăng nhập";
    if (provider) drawGoogle();
  }
  let googleWidth=0;
  function drawGoogle() {
    const host=byId("google-button");
    googleWidth=Math.min(400,Math.floor(host.getBoundingClientRect().width));
    if (!googleWidth) return;
    host.replaceChildren();
    byId("google-note").textContent="";
    provider.renderButton(host, {
      type:"standard", theme:"outline", size:"large", shape:"pill", locale:"vi",
      text:register ? "signup_with" : "signin_with",
      width:googleWidth
    });
  }
  function loadGoogle() {
    if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
    return new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      const failed=()=>{ script.remove(); reject(new Error("google_script")); };
      const timer=setTimeout(failed,12000);
      script.async=true;
      script.src="https://accounts.google.com/gsi/client?hl=vi";
      script.onload=()=>{
        clearTimeout(timer);
        if (window.google?.accounts?.id) resolve(window.google.accounts.id);
        else failed();
      };
      script.onerror=()=>{ clearTimeout(timer); failed(); };
      document.head.appendChild(script);
    });
  }
  async function setupGoogle() {
    const current=++rendering;
    provider=null;
    byId("google-button").replaceChildren();
    byId("google-note").textContent="Đang kết nối với Google…";
    byId("google-retry").hidden=true;
    try {
      const [gis,challenge]=await Promise.all([loadGoogle(),api("/challenge",{})]);
      if (current!==rendering || signedIn) return;
      provider=gis;
      provider.initialize({
        client_id:challenge.clientId, nonce:challenge.nonce, ux_mode:"popup", auto_select:false,
        callback:({credential})=>{
          if (current===rendering && !signedIn)
            complete("/google",{credential,nonce:challenge.nonce});
        }
      });
      drawGoogle();
    } catch (error) {
      if (current!==rendering) return;
      byId("google-note").textContent=messages[error.message] || "Chưa khởi tạo được đăng nhập Google. Hãy thử lại.";
      byId("google-retry").hidden=false;
    }
  }
  async function loadHistory(number=1) {
    const list=byId("history");
    const pager=byId("history-pages");
    pager.hidden=true;
    list.textContent="Đang tải đơn hàng…";
    try {
      const result=await api("/orders?page="+number);
      if (!result.orders.length) list.textContent="Bạn chưa có đơn hàng.";
      else list.replaceChildren(...result.orders.map(orderCard));
      renderPager(pager,result,loadHistory);
    } catch (error) {
      list.textContent=error.message==="login_required" ? "Vui lòng đăng nhập lại." : "Chưa tải được đơn hàng.";
      byId("account-retry").hidden=false;
    }
  }
  async function accountTab(){
    const wallet=location.hash==="#vi-xu";
    document.title=(wallet?"Ví xu của tôi":"Đơn hàng của tôi")+" — Thằng Bán Xẻng";
    for(const link of byId("my-tabs").querySelectorAll("a")){
      if(link.hash===location.hash)link.setAttribute("aria-current","page");
      else link.removeAttribute("aria-current");
    }
    orders.hidden=wallet;
    byId("vi-xu").hidden=!wallet;
    if(wallet){
      try{
        walletPanel??=(await import("./wallet.js")).createWallet(accountScope,updateBalance);
        if(!byId("vi-xu").hidden)walletPanel.open();
      }catch{ message("Chưa tải được ví xu. Hãy thử lại."); byId("account-retry").hidden=false; }
    }else{
      walletPanel?.close();
      if(!loadedOrders){loadedOrders=true;loadHistory();}
    }
  }
  function showAccount(account,scope) {
    accountScope=scope;
    const shortcuts=document.querySelector(".page-actions");
    if(shortcuts)page.after(shortcuts);
    scene("done");
    auth.hidden=true;
    byId("my-tabs").hidden=false;
    byId("customer").hidden=false;
    byId("customer-name").textContent=account.name;
    byId("customer-email").textContent=account.email;
    const methods={password:"email và mật khẩu",google:"Google"};
    const method=methods[account.provider];
    byId("account-provider").hidden=!method;
    if (method) byId("account-provider").textContent="Đăng nhập bằng "+method;
    accountTab();
  }
  function setBusy(value) {
    busy=value;
    page.setAttribute("aria-busy",String(value));
    for (const id of ["account-logout","password-submit"]) byId(id).disabled=value;
    for (const input of [email,password,confirm]) input.readOnly=value;
    keep.inert=value;
    byId("google-area").inert=value;
    auth.querySelector(".auth-modes").inert=value;
  }
  async function complete(path,data) {
    if (busy) return;
    setBusy(true);
    passwordError();
    message("");
    if (path==="/password") byId("password-submit").textContent=register ? "Đang tạo tài khoản…" : "Đang đăng nhập…";
    else byId("google-note").textContent="Đang xác minh với Google…";
    scene(register ? "writing" : "searching");
    try {
      await api(path,data);
      const {account,isAdmin}=await api();
      if (!account) throw new Error("cookies");
      ++rendering;
      signedIn=true;
      clearPasswords();
      const home=cart.homeAfterLogin();
      if(returnToWallet&&!isAdmin){
        if(location.hash==="#vi-xu")location.reload();
        else location.replace("account.html#vi-xu");
      }else location.replace(loginDestination(isAdmin,home,location.hash));
    } catch (error) {
      scene("failed");
      const detail=messages[error.message] || "Thằng Bán Xẻng chưa xử lý được yêu cầu. Vui lòng thử lại.";
      if (path==="/password") {
        const field=["email","registered"].includes(error.message) ? email : register ? keep : password;
        if (error.message==="credentials") clearPasswords();
        passwordError(detail,field);
      } else {
        ++rendering;
        provider=null;
        byId("google-button").replaceChildren();
        byId("google-note").textContent=detail;
        byId("google-retry").hidden=false;
      }
    } finally {
      byId("password-submit").textContent=register ? "Đăng ký" : "Đăng nhập";
      setBusy(false);
    }
  }
  async function refresh() {
    try {
      const {account,isAdmin,googleEnabled,banned,cart:summary}=await api();
      accountScope=summary?.scope;
      links(account,isAdmin);
      cart.ready(summary);
      if (!page) return;
      byId("admin-link").hidden=!adminSession;
      if(banned)message(messages.banned);
      byId("checking").hidden=true;
      if (account) {
        if (["#don-hang","#vi-xu"].includes(location.hash)) showAccount(account,summary?.scope);
        else location.replace(loginDestination(isAdmin,"/",location.hash));
        return;
      }
      auth.hidden=false;
      orders.hidden=true;
      byId("google-area").hidden=!googleEnabled;
      switchMode();
      if (googleEnabled) setupGoogle();
    } catch (error) {
      links(null);
      cart.ready(null);
      if (!page) return;
      byId("checking").hidden=true;
      orders.hidden=true;
      auth.hidden=true;
      message(messages[error.message] || "Chưa tải được tài khoản. Hãy kiểm tra kết nối và thử lại.");
      byId("account-retry").hidden=false;
    }
  }
  if (page) {
    form.addEventListener("submit",submitPassword);
    keep.addEventListener("keep:change",()=>{ if (!byId("password-error").hidden) passwordError(); });
    form.addEventListener("input",()=>{
      if (!byId("password-error").hidden) passwordError();
    });
    for (const button of form.querySelectorAll(".password-toggle")) {
      button.addEventListener("click",()=>{
        const field=byId(button.getAttribute("aria-controls"));
        visibility(button,field.type==="password");
      });
    }
    const googleHost=byId("google-button");
    new ResizeObserver(([entry])=>{
      const width=Math.min(400, Math.floor(entry.contentRect.width));
      if (provider && !busy && width && width!==googleWidth) drawGoogle();
    }).observe(googleHost);
    const prepare=()=>{ if (register && !busy) scene("writing"); };
    const restore=()=>{ if (register && !busy && !signedIn) scene("waiting"); };
    for (const id of ["google-button","password-submit"]) {
      const area=byId(id);
      area.addEventListener("pointerenter",prepare);
      area.addEventListener("pointerleave",restore);
      area.addEventListener("focusin",prepare);
      area.addEventListener("focusout",restore);
    }
    function selectMode(wantsRegister) {
      if (busy || signedIn || register===wantsRegister) return;
      register=wantsRegister;
      message();
      switchMode();
    }
    for (const link of auth.querySelectorAll(".auth-modes a")) {
      link.addEventListener("click",event=>{
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (busy || signedIn) return;
        history.replaceState(null,"",link.hash);
        selectMode(link.hash==="#dang-ky");
      });
    }
    window.addEventListener("hashchange",()=>{
      if(signedIn && ["#don-hang","#vi-xu"].includes(location.hash)){
        if(!accountScope)return location.reload();
        accountTab();
        return;
      }
      if(location.hash==="#vi-xu")returnToWallet=true;
      if (signedIn && location.hash!=="#don-hang") {
        location.replace(loginDestination(adminSession,"/",location.hash));
        return;
      }
      selectMode(location.hash==="#dang-ky");
    });
    byId("account-retry").addEventListener("click",()=>location.reload());
    byId("google-retry").addEventListener("click",()=>{
      message();
      scene(register ? "waiting" : "reading");
      setupGoogle();
    });
    byId("account-logout").addEventListener("click",async()=>{
      setBusy(true);
      try {
        await api("/logout",{});
        cart.signedOut();
        window.google?.accounts?.id?.disableAutoSelect();
        links(null);
        history.replaceState(null,"","/account#tai-khoan");
        location.reload();
      } catch {
        message("Chưa đăng xuất được. Hãy thử lại.");
        setBusy(false);
      }
    });
  }
  window.addEventListener("pageshow", e=>{ if (e.persisted) location.reload(); });
  refresh();
})();
