import {setupCart} from "./cart.js";
import {api, node, when, orderCard, renderPager} from "./orders.js";
import "./branding.js";
import {adminHome, loginDestination} from "./account-routes.js";

(() => {
  const byId = id => document.getElementById(id);
  const page = byId("account-page");
  const adminMode=page && new URLSearchParams(location.search).has("admin");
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
    admin_google:"Tài khoản Google này chưa có quyền quản trị. Hãy chọn tài khoản quản trị của cửa hàng.",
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

  const cart = setupCart(api);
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
      if (current!==rendering || (signedIn && !adminMode)) return;
      provider=gis;
      provider.initialize({
        client_id:challenge.clientId, nonce:challenge.nonce, ux_mode:"popup", auto_select:false,
        callback:({credential})=>{
          if (current===rendering && (!signedIn || adminMode))
            complete("/google",{credential,nonce:challenge.nonce,admin:!!adminMode});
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
  function showOrders(account) {
    scene("done");
    auth.hidden=true;
    orders.hidden=false;
    byId("customer").hidden=false;
    document.title="Đơn hàng của tôi — Thằng Bán Xẻng";
    byId("customer-name").textContent=account.name;
    byId("customer-email").textContent=account.email;
    const wallet=node("details",undefined,"wallet-history");
    wallet.append(node("summary","Ví thử nghiệm · "+(account.balance||0).toLocaleString("vi-VN")+" xu"));
    byId("history").before(wallet);
    wallet.ontoggle=async()=>{
      if(!wallet.open)return;
      try{
        const data=await api("/wallet");
        wallet.replaceChildren(node("summary","Ví thử nghiệm · "+data.balance.toLocaleString("vi-VN")+" xu"));
        const labels={deposit:"Nạp tiền",refund:"Hoàn tiền",credit:"Cộng xu",debit:"Trừ xu",purchase:"Mua hàng"};
        if(!data.history.length)wallet.append(node("p","Chưa có biến động số dư."));
        for(const event of data.history)wallet.append(node("p",when(event.created_at)+" · "+labels[event.kind]+" · "+event.delta.toLocaleString("vi-VN")+" xu · "+event.reason));
      }catch{wallet.append(node("p","Chưa tải được lịch sử ví."));}
    };
    const methods={password:"email và mật khẩu",google:"Google"};
    const method=methods[account.provider];
    byId("account-provider").hidden=!method;
    if (method) byId("account-provider").textContent="Đăng nhập bằng "+method;
    loadHistory();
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
      if (!account || (adminMode && !isAdmin)) throw new Error("cookies");
      ++rendering;
      signedIn=true;
      clearPasswords();
      location.replace(loginDestination(isAdmin,cart.homeAfterLogin(),adminMode ? location.hash : ""));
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
      const {account,isAdmin,isOwner,googleEnabled,banned,cart:summary}=await api();
      links(account,isAdmin);
      cart.ready(summary);
      if (!page) return;
      byId("admin-link").hidden=!isOwner&&!isAdmin;
      if(banned)message(messages.banned);
      byId("admin-link").href="/admin.html#tong-quan";
      byId("admin-link").textContent=isAdmin?"Tổng quan quản trị ↗":"Đăng nhập quản trị";
      byId("checking").hidden=true;
      if (adminMode) {
        if (isAdmin) return location.replace(loginDestination(isAdmin,"/",location.hash));
        auth.hidden=false;
        register=false;
        document.title="Đăng nhập quản trị — Thằng Bán Xẻng";
        byId("login-title").textContent="Đăng nhập quản trị";
        auth.querySelector(".auth-modes").hidden=true;
        form.hidden=true;
        auth.querySelector(".auth-divider").hidden=true;
        byId("admin-help").hidden=false;
        byId("google-area").hidden=!googleEnabled;
        if (googleEnabled) setupGoogle();
        else message(messages.google_disabled);
        return;
      }
      if (account) {
        if (location.hash==="#don-hang") showOrders(account);
        else location.replace(loginDestination(isAdmin));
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
      if (adminMode) return;
      if (signedIn && location.hash!=="#don-hang") {
        location.replace(loginDestination(adminSession));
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
