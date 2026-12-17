(() => {
  if (window.diemanhReloadingAfterLogin) return;
  const view = document.querySelector("#account-page")?.dataset.accountView;
  if(view==="cart"){document.body.classList.add("cart-page-body","product-detail-page");window.StoreCart?.prepare();}
  const login = document.querySelector("#account-login");
  const panel = document.querySelector("#account-private");
  const content = document.querySelector("#private-content");
  const privateMessage = document.querySelector("#private-message");
  const currency = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });
  let channel;
  try { if ("BroadcastChannel" in window) channel = new BroadcastChannel("diemanh-auth"); } catch {}
  function notifySessionChange() {
    // A tab notification must never block login, logout or saving the profile.
    try { channel?.postMessage("session-changed"); } catch {}
  }
  const paths = { profile: "/account/profile", orders: "/account/orders", cart: "/account/cart", admin: "/admin/" };
  const viewNames = { profile: "Thông tin cá nhân", orders: "Đơn hàng của tôi", cart: "Giỏ hàng của tôi", admin: "Quản trị cửa hàng" };
  const orderStates = { pending: "Chờ xử lý", processing: "Chờ kích hoạt", completed: "Hoàn thành", cancelled: "Đã hủy" };
  const paymentStates = { unpaid: "Chờ thanh toán", pending: "Chờ thanh toán", paid: "Đã thanh toán", expired: "Hết hạn", cancelled: "Đã hủy", refunded: "Đã hoàn tiền" };
  let user = null;
  let authenticating = false;
  let refreshId = 0;
  let suspended = false;
  let expiryTimer, cartUI;
  let paymentTimer, paymentGeneration = 0;
  function stopPaymentPolling() { clearTimeout(paymentTimer); paymentGeneration++; }
  const cartChoiceKey="diemanh-cart-choice";
  function cartChoice() {
    try {
      const choice=JSON.parse(sessionStorage.getItem(cartChoiceKey));
      if(choice&&typeof choice.sku==="string"&&/^[A-Z0-9][A-Z0-9-]{0,63}$/.test(choice.sku)&&Number.isSafeInteger(choice.plan_id)&&choice.plan_id>0&&Number.isFinite(choice.at)&&Date.now()-choice.at>=0&&Date.now()-choice.at<1800000&&typeof choice.pending==="boolean")return choice;
    } catch {}
    return null;
  }
  function rememberChoice(sku,plan_id,pending=false) {
    // This preference contains only the product and plan, never credentials or customer data.
    try{sessionStorage.setItem(cartChoiceKey,JSON.stringify({sku,plan_id,pending,at:Date.now()}));}catch{}
  }

  function el(tag, text, attrs = {}) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  }

  async function api(path, data) {
    let response;
    try {
      response = await fetch(path, {
        credentials: "include",
        cache: "no-store",
        headers: data === undefined ? { Accept: "application/json" } : { "Content-Type": "application/json", Accept: "application/json" },
        ...(data === undefined ? {} : { method: "POST", body: JSON.stringify(data) }),
      });
    } catch {
      throw new Error("Không kết nối được. Vui lòng thử lại.");
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || "Chức năng tài khoản hiện chưa khả dụng.");
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function nextPage(currentUser) {
    if (currentUser.role === "admin") return paths.admin;
    const next = new URLSearchParams(location.search).get("next");
    if (next !== "admin" && Object.hasOwn(paths, next)) return paths[next];
    if (location.hash === "#don-hang") return paths.orders;
    return "/";
  }

  function privateLogin() {
    stopPaymentPolling();
    cartUI?.destroy();cartUI=null;
    content?.replaceChildren();
    if (panel) panel.hidden = true;
    location.replace("/account.html?next=" + encodeURIComponent(view) + "&expired=1");
  }

  async function logout(button) {
    button.disabled = true;
    try {
      await api("/api/auth/logout", {});
      stopPaymentPolling();
      window.StoreCart?.clear();cartUI?.destroy();cartUI=null;
      try{sessionStorage.removeItem(cartChoiceKey);}catch{}
      content?.replaceChildren();
      user = null;
      refreshId++;
      renderHeader();
      notifySessionChange();
      location.replace("/");
    } catch (error) {
      button.disabled = false;
      const status = el("p", error.message, { role: "alert" });
      button.parentElement.append(status);
    }
  }

  function renderHeader() {
    document.querySelectorAll("[data-account-link]").forEach(link => {
      if (user && link.closest("header")) {
        link.hidden = true;
      } else {
        link.hidden = false;
        const label = user ? "Tài khoản của tôi" : "Đăng nhập";
        link.href = user ? paths.profile : "/account.html";
        link.setAttribute("aria-label", label);
        if (link.classList.contains("main")) link.textContent = label;
        else if (link.classList.contains("account-icon")) link.title = label;
      }
    });
    const position = document.querySelector("header .bottom-right");
    position?.querySelector(".account-nav")?.remove();
    if (!position || !user) return;
    const details = el("details", undefined, { class: "account-nav" });
    const summary = el("summary", undefined, { "aria-label": "Tài khoản " + user.display_name });
    if (typeof user.avatar_url === "string" && /^\/assets\/[A-Za-z0-9/_-]+\.(?:png|jpe?g|webp)$/i.test(user.avatar_url)) {
      summary.append(el("img", undefined, { src: user.avatar_url, alt: "" }));
    }
    summary.append(el("span", user.display_name), el("span", "▾", { "aria-hidden": "true" }));
    const menu = el("div", undefined, { class: "account-nav-menu" });
    for (const page of ["profile", "orders", "cart", ...(user.role === "admin" ? ["admin"] : [])]) {
      menu.append(el("a", viewNames[page], { href: paths[page] }));
    }
    const button = el("button", "Đăng xuất", { type: "button" });
    button.onclick = () => logout(button);
    menu.append(button);
    details.append(summary, menu);
    position.prepend(details);
  }

  function formAction(form, action, done, after) {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      const label = button.textContent;
      button.disabled = true;
      form.dataset.submitting="true";
      button.textContent = "Đang xử lý…";
      privateMessage.textContent = "";
      try {
        await action();
        if (done) await done();
        privateMessage.textContent = "Đã lưu thay đổi.";
      } catch (error) {
        if (error.status === 401) return privateLogin();
        privateMessage.textContent = error.message;
      } finally {
        button.disabled = false;
        button.textContent = label;
        delete form.dataset.submitting;
        after?.();
      }
    });
  }

  function renderProfile(account) {
    content.append(el("p", "Tên tài khoản: " + account.username), el("p", "Email: " + account.email));
    const form = el("form", undefined, { class: "account-controls" });
    const name = el("input", undefined, { id: "display-name", maxlength: 100, required: "" });
    name.value = account.display_name;
    form.append(el("label", "Tên hiển thị", { for: "display-name" }), name,
      el("button", "Lưu thông tin", { type: "submit", class: "account-secondary" }));
    formAction(form, () => api("/api/account/profile", { display_name: name.value }), async () => {
      notifySessionChange();
      const session = await api("/api/auth/session");
      user = session.user;
      if (!user) return privateLogin();
      renderHeader();
    });
    content.append(form);
  }

  function orderCard(order) {
    const card = el("article", undefined, { class: "account-order" });
    const meta = el("div", undefined, { class: "account-order-meta" });
    meta.append(el("strong", order.code), el("span", orderStates[order.status], { class: "account-order-status" }));
    card.append(meta, el("p", new Date(order.created_at.endsWith("Z") ? order.created_at : order.created_at+"Z").toLocaleString("vi-VN") + " · " + currency.format(order.total_vnd)),
      el("p", paymentStates[order.payment_state || order.payment_status]));
    for (const product of order.items) {
      card.append(el("p", product.name + " × " + (product.quantity||1) + " · " + product.duration_months + " tháng · " + currency.format(product.price_vnd)));
    }
    return card;
  }

  function renderCart(items, products) {
    if(!window.StoreCart)throw new Error("Chưa tải được giao diện giỏ hàng. Vui lòng tải lại trang.");
    cartUI?.destroy();
    cartUI=window.StoreCart.mount(content,{items,products,api,owner:user.id,preference:cartChoice(),onExpired:privateLogin});
  }

  function renderPayment(order) {
    document.body.classList.add("payment-page-body");
    const state = order.payment_state || (order.payment_status === "paid" ? "paid" : order.status === "cancelled" ? "cancelled" : "pending");
    const box = el("section", undefined, {class:"payment-panel", "aria-labelledby":"payment-title"});
    const heading = el("div", undefined, {class:"payment-heading"});
    heading.append(el("h3", "Thanh toán chuyển khoản", {id:"payment-title"}),
      el("span", paymentStates[state], {class:"payment-status " + state, role:"status"}));
    box.append(heading);
    const feedback = el("p", "", {class:"payment-feedback", role:"status", "aria-live":"polite"});
    const action = (label, callback, className="") => {
      const button = el("button", label, {type:"button", class:"payment-button " + className});
      button.onclick = async () => {
        button.disabled = true;
        try { await callback(); }
        catch (error) { if(error.status===401)return privateLogin(); feedback.textContent=error.message || "Chưa thực hiện được. Vui lòng thử lại."; }
        finally { button.disabled = false; }
      };
      return button;
    };
    const copy = (label, value) => action(label, async () => {
      try { await navigator.clipboard.writeText(value); feedback.textContent="Đã sao chép. Kiểm tra lại thông tin trong ứng dụng ngân hàng."; }
      catch { feedback.textContent="Chưa sao chép được. Bạn có thể chọn và sao chép thông tin bên dưới."; }
    });
    if(state === "pending") {
      if(order.qr) {
        box.append(el("p", "Quét VietQR bằng ứng dụng ngân hàng để điền sẵn thông tin chuyển khoản.", {class:"payment-intro"}));
        const grid = el("div", undefined, {class:"payment-grid"}), visual=el("div",undefined,{class:"payment-visual"});
        const image=el("img",undefined,{src:order.qr,alt:"VietQR đơn "+order.code,width:540,height:640,class:"payment-qr",referrerpolicy:"no-referrer"});
        const imageError=el("p","Chưa tải được ảnh QR. Thử lại hoặc chuyển khoản theo thông tin bên cạnh.",{class:"payment-image-error",role:"alert"});imageError.hidden=true;
        const retry=action("Tải lại ảnh QR",()=>{imageError.hidden=true;retry.hidden=true;image.src=order.qr;});retry.hidden=true;
        image.onerror=()=>{imageError.hidden=false;retry.hidden=false;};image.onload=()=>{imageError.hidden=true;retry.hidden=true;};
        const download=action("Tải mã QR",async()=>{
          download.textContent="Đang tải mã QR…";
          try {
            const response=await fetch("/api/account/payment-qr?id="+order.id,{credentials:"include",cache:"no-store"});
            if(!response.ok){const data=await response.json().catch(()=>({}));const error=new Error(data.error||"Chưa tải được mã QR. Vui lòng thử lại.");error.status=response.status;throw error;}
            let blob=await response.blob();
            // VietQR may redirect Quick Link PNGs to SVG; save a gallery-friendly PNG.
            if(blob.type.includes("image/svg+xml")){
              const source=URL.createObjectURL(blob),image=new Image();
              try {
                await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error("Chưa chuyển được QR sang ảnh PNG. Vui lòng thử lại."));image.src=source;});
                if(image.naturalWidth>4096||image.naturalHeight>4096)throw new Error("Kích thước ảnh QR không hợp lệ.");
                const canvas=document.createElement("canvas");canvas.width=image.naturalWidth||540;canvas.height=image.naturalHeight||640;
                const context=canvas.getContext("2d");context.fillStyle="#fff";context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0);
                blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));if(!blob)throw new Error("Chưa lưu được ảnh QR. Vui lòng thử lại.");
              } finally {URL.revokeObjectURL(source);}
            }
            const url=URL.createObjectURL(blob),link=el("a",undefined,{href:url,download:"VietQR-"+order.code+".png"});
            document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
            feedback.textContent="Đã tải mã QR. Kiểm tra số tiền và nội dung trước khi chuyển khoản.";
          } finally {download.textContent="Tải mã QR";}
        });
        visual.append(image,imageError,retry,download);
        const details=el("dl",undefined,{class:"payment-details"});
        for(const [label,value,button] of [
          ["Ngân hàng",order.bank.bank_label||order.bank.bank_id],
          ["Chủ tài khoản",order.bank.bank_name],
          ["Số tài khoản",order.bank.bank_account,copy("Sao chép số tài khoản",order.bank.bank_account)],
          ["Tổng thanh toán",currency.format(order.total_vnd)],
          ["Nội dung chuyển khoản",order.code,copy("Sao chép nội dung",order.code)]
        ]) {
          const row=el("div",undefined,{class:"payment-detail"}),valueNode=el("dd",value,{class:label==="Tổng thanh toán"?"payment-amount":""});
          row.append(el("dt",label),valueNode);if(button)row.append(button);details.append(row);
        }
        grid.append(visual,details);box.append(grid,
          el("p","Giữ nguyên nội dung chuyển khoản và chuyển đúng số tiền để nhận diện chính xác đơn hàng.",{class:"payment-notice"}));
      } else {
        box.append(el("p","Cửa hàng chưa cấu hình đủ thông tin ngân hàng cho đơn này. Hãy liên hệ hỗ trợ và cung cấp mã đơn trước khi thanh toán.",{class:"payment-notice"}));
      }
      if(order.reserve_until) box.append(el("p","Giữ tài khoản đến "+new Date(order.reserve_until.endsWith("Z")?order.reserve_until:order.reserve_until+"Z").toLocaleString("vi-VN")+". Hết hạn, tài khoản sẽ được trả về kho.",{class:"payment-expiry"}));
      box.append(el("p","Trạng thái tự cập nhật khi giao dịch được xác nhận. Việc quét hoặc tải QR không xác nhận thanh toán.",{id:"payment-sync",class:"payment-sync",role:"status"}));
      const controls=el("div",undefined,{class:"payment-actions"});
      controls.append(action("Kiểm tra trạng thái",loadPrivate),action("Hủy đơn hàng",async()=>{
        if(!confirm("Hủy đơn chưa thanh toán và trả tài khoản về kho?"))return;
        stopPaymentPolling();
        try {await api("/api/account/order-cancel",{id:order.id});await loadPrivate();}
        catch(error){watchPayment(order);throw error;}
      },"payment-cancel"));box.append(controls);
    } else {
      const messages={paid:order.delivery_status==="DELIVERED"?"Đã nhận thanh toán và bàn giao tài khoản bên dưới.":"Đã nhận thanh toán. Cửa hàng đang chuẩn bị tài khoản.",expired:"Đơn đã hết thời gian thanh toán. Tài khoản giữ chỗ đã được trả về kho. Vui lòng tạo đơn mới; không chuyển tiền theo QR cũ.",cancelled:"Đơn đã được hủy. Không chuyển tiền theo mã đơn này.",refunded:"Đơn đã được ghi nhận hoàn tiền. Liên hệ hỗ trợ nếu bạn cần kiểm tra thêm."};
      box.append(el("p",messages[state]));
      if(state==="expired"||state==="cancelled")box.append(el("a","Quay lại cửa hàng",{href:"/shop.html",class:"account-return-link"}));
    }
    box.append(feedback);content.append(box);
  }

  function watchPayment(order) {
    stopPaymentPolling();
    if(["expired","cancelled","refunded"].includes(order.payment_state)||order.status==="cancelled"||order.delivery_status==="DELIVERED")return;
    const generation=paymentGeneration,owner=user?.id;
    const signature=value=>JSON.stringify([value.payment_state,value.status,value.delivery_status,value.qr,value.bank,value.credentials.map(x=>x.allocation_id)]);
    const previous=signature(order);
    const current=()=>generation===paymentGeneration&&!suspended&&user?.id===owner;
    const poll=async()=>{
      if(!current()||document.hidden)return;
      try {
        const latest=await api("/api/account/order-detail?id="+order.id);
        if(!current())return;
        if(signature(latest)!==previous){content.replaceChildren();renderOrderDetail(latest);watchPayment(latest);return;}
        const status=document.querySelector("#payment-sync");
        if(status)status.textContent="Đang chờ xác nhận thanh toán. Trang tự kiểm tra mỗi 4 giây.";
      } catch(error) {
        if(!current())return;
        if(error.status===401)return privateLogin();
        const status=document.querySelector("#payment-sync");
        if(status)status.textContent="Chưa kiểm tra được trạng thái. Đang tự thử lại; bạn không cần chuyển khoản lần nữa.";
        if(order.reserve_until&&Date.parse(order.reserve_until.endsWith("Z")?order.reserve_until:order.reserve_until+"Z")<=Date.now()){
          const grid=document.querySelector(".payment-grid");if(grid)grid.hidden=true;
          if(status)status.textContent="Đã qua thời hạn giữ kho. Không chuyển khoản lúc này; đang kết nối lại để xác nhận trạng thái đơn.";
        }
      } finally {if(current())paymentTimer=setTimeout(poll,4000);}
    };
    paymentTimer=setTimeout(poll,4000);
  }

  function renderOrderDetail(order) {
    content.append(el("a","← Tất cả đơn hàng",{href:"/account/orders"}),orderCard(order));
    renderPayment(order);
    for(const account of order.credentials){
      const box=el("article",undefined,{class:"account-order"}),details=el("details"),summary=el("summary","Thông tin tài khoản · nhấn để hiện"),secret=el("pre","Tài khoản: "+account.username+"\nMật khẩu: "+account.password+"\n"+account.extra);
      details.append(summary,secret);
      const copy=el("button","Sao chép tài khoản",{type:"button",class:"account-secondary"});
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(account.username+"\n"+account.password+"\n"+account.extra);copy.textContent="Đã sao chép";}catch{copy.textContent="Chọn văn bản để sao chép";}};
      box.append(details,copy);if(account.expires_on)box.append(el("p","Hết hạn: "+account.expires_on));content.append(box);
    }
    const support=el("section",undefined,{class:"account-order"});support.append(el("h3","Hướng dẫn & hỗ trợ"));
    for(const item of order.items)if(item.instructions)support.append(el("p",item.instructions));
    if(order.support.warranty)support.append(el("p","Bảo hành: "+order.support.warranty));
    if(order.support.refund)support.append(el("p","Hoàn tiền: "+order.support.refund));
    for(const [key,label] of [["zalo","Zalo"],["facebook","Facebook"],["email","Email hỗ trợ"]])if(order.support[key])support.append(el("a",label,{href:key==="email"?"mailto:"+order.support[key]:order.support[key],class:"account-return-link"})," ");
    content.append(support);
  }

  async function loadPrivate() {
    stopPaymentPolling();
    const id = refreshId;
    const endpoint = { profile: "/api/account/profile", orders: "/api/account/orders", cart: "/api/cart", admin: "/api/admin/overview" }[view];
    privateMessage.textContent = "Đang tải…";
    try {
      const products = view==="cart" ? (await api("/api/products")).products : null;
      let cartWarning="";
      if(view==="cart"){
        const choice=cartChoice();
        if(choice?.pending){
          const selected=products.find(p=>p.sku===choice.sku)?.plans.find(p=>p.id===choice.plan_id);
          if(id!==refreshId||suspended)return;
          if(selected?.stock)await api("/api/cart",{sku:choice.sku,selected:true});
          else cartWarning="Gói bạn vừa chọn hiện không còn tài khoản. Vui lòng quay lại cửa hàng để kiểm tra.";
          rememberChoice(choice.sku,choice.plan_id);
        }
      }
      const data = await api(endpoint);
      const selected = view==="orders" ? new URLSearchParams(location.search).get("order") : null;
      const detail = selected ? await api("/api/account/order-detail?id="+encodeURIComponent(selected)) : null;
      if (id !== refreshId || suspended) return;
      if(view!=="cart")content.replaceChildren();
      if (view === "profile") renderProfile(data.user);
      else if (view === "orders") {
        if (!data.orders.length) content.append(el("p", "Bạn chưa có đơn hàng nào."));
        if(selected) {renderOrderDetail(detail);watchPayment(detail);}
        else for (const order of data.orders) {const card=orderCard(order);card.append(el("a","Xem thanh toán & tài khoản",{href:"/account/orders?order="+order.id,class:"account-return-link"}));content.append(card);}
      } else if (view === "cart") renderCart(data.items, products);
      privateMessage.textContent = cartWarning;
    } catch (error) {
      if (id !== refreshId || suspended) return;
      if(view!=="cart"||!cartUI)content.replaceChildren();
      if (error.status === 401) return privateLogin();
      privateMessage.textContent = error.message;
      if(view==="cart"&&!cartUI){const retry=el("button","Thử tải lại giỏ hàng",{type:"button",class:"account-secondary"});retry.onclick=()=>window.StoreCart?loadPrivate():location.reload();content.replaceChildren(retry);}
    }
  }

  async function refresh() {
    if (authenticating) return;
    stopPaymentPolling();
    const id = ++refreshId;
    try {
      const session = await api("/api/auth/session");
      if (id !== refreshId || suspended) return;
      clearTimeout(expiryTimer);
      const previousUser = user?.id;
      user = session.user;
      if (user?.expires_at) {
        const delay = Math.max(1000, user.expires_at * 1000 - Date.now() + 1000);
        expiryTimer = setTimeout(refresh, Math.min(delay, 2147483647));
      }
      renderHeader();
      if (!view) return;
      if (view === "login") {
        if (user) return location.replace(nextPage(user));
        document.querySelector("#tai-khoan").hidden = false;
      } else {
        if (!user) return privateLogin();
        if (view === "admin" && user.role !== "admin") return location.replace(paths.profile);
        if (previousUser !== user.id) {cartUI?.destroy();cartUI=null;content.replaceChildren();}
        panel.hidden = false;
        document.querySelector("#private-title").textContent = viewNames[view];
        await loadPrivate();
      }
    } catch (error) {
      if (id !== refreshId || suspended) return;
      if(view==="cart"&&cartUI&&error.status!==401){privateMessage.textContent="Chưa cập nhật được giỏ hàng. "+error.message;return;}
      cartUI?.destroy();cartUI=null;
      user = null;
      renderHeader();
      content?.replaceChildren();
      if (view === "login") {
        document.querySelector("#tai-khoan").hidden = false;
        showLoginError(error.message);
      } else if (panel) {
        panel.hidden = false;
        privateMessage.textContent = error.message;
      }
    }
  }

  function showLoginError(message) {
    const error = document.querySelector("#login-error");
    error.textContent = message;
    error.hidden = !message;
  }

  function clearAuthErrors() {
    for (const id of ["login-error", "register-error", "google-signin-error"]) {
      const error = document.getElementById(id);
      error.textContent = "";
      error.hidden = true;
    }
  }

  async function finishAuthentication() {
    refreshId++;
    let session;
    // A bounded fresh read avoids mistaking a stale response for a lost cookie.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, attempt * 250));
      session = await api("/api/auth/session?verify=" + Date.now() + "-" + attempt);
      if (session.user) break;
    }
    if (!session.user) throw new Error("Chưa đọc được phiên đăng nhập. Vui lòng thử lại hoặc mở trang bằng trình duyệt khác.");
    refreshId++;
    user = session.user;
    renderHeader();
    notifySessionChange();
    location.replace(nextPage(session.user) + "?reload-after-login=1");
  }

  function setPasswordVisibility(button, visible = false) {
    const input = document.getElementById(button.dataset.passwordToggle);
    input.type = visible ? "text" : "password";
    const label = visible ? "Ẩn mật khẩu" : "Hiện mật khẩu";
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(visible));
    button.title = label;
    button.querySelector("i").className = visible ? "fa-light fa-eye-slash" : "fa-light fa-eye";
  }

  function setAuthMode(mode, focus = true) {
    const register = mode === "register";
    document.querySelector("#login-panel").hidden = register;
    document.querySelector("#register-panel").hidden = !register;
    document.querySelector("#account-login").reset();
    document.querySelector("#account-register").reset();
    document.querySelector("#register-password").shown = false;
    document.querySelectorAll("[data-password-toggle]").forEach(button => setPasswordVisibility(button));
    clearAuthErrors();
    history.replaceState(null, "", location.pathname + location.search + (register ? "#dang-ky" : "#dang-nhap"));
    if (focus) document.querySelector(register ? "#register-title" : "#login-title").focus({ preventScroll: true });
  }

  async function initGoogle() {
    const status = document.querySelector("#google-signin-status");
    const target = document.querySelector("#google-signin-button");
    try {
      const options = await api("/api/auth/options");
      if (!options.google_client_id) {
        status.textContent = "Đăng nhập Google chưa được bật. Bạn có thể dùng email.";
        return;
      }
      if (!window.google?.accounts?.id) {
        await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://accounts.google.com/gsi/client?hl=vi";
          script.async = true;
          script.onload = resolve;
          script.onerror = reject;
          document.head.append(script);
        });
      }
      if (!window.google?.accounts?.id) throw new Error("Google chưa tải được.");
      window.google.accounts.id.initialize({
        client_id: options.google_client_id,
        nonce: options.nonce,
        auto_select: false,
        callback: async result => {
          if (authenticating || user) return;
          authenticating = true;
          clearAuthErrors();
          const error = document.querySelector("#google-signin-error");
          status.textContent = "Đang xác minh với Google…";
          error.hidden = true;
          const payload = {
              credential: result.credential,
              remember: !document.querySelector("#login-panel").hidden && document.querySelector("#account-remember").checked,
          };
          try {
            await api("/api/auth/google", payload);
            await finishAuthentication();
          } catch (failure) {
            error.textContent = failure.status === 409
              ? "Chưa thể liên kết tài khoản Google này. Hãy dùng đúng tài khoản Google đã liên kết hoặc liên hệ hỗ trợ."
              : failure.message;
            error.hidden = false;
            await initGoogle();
          } finally {
            authenticating = false;
          }
        },
      });
      target.replaceChildren();
      window.google.accounts.id.renderButton(target, {
        type: "standard", theme: "outline", size: "large", text: "continue_with", locale: "vi",
        width: Math.floor(Math.min(400, target.getBoundingClientRect().width)),
      });
      status.textContent = "Lần đầu dùng Google sẽ tạo tài khoản Điểm Ảnh.";
    } catch (error) {
      status.textContent = "Chưa thể tải đăng nhập Google. Bạn có thể dùng email hoặc tải lại trang.";
    }
  }

  if (view === "login" && login) {
    document.querySelectorAll("[data-auth-mode]").forEach(button => {
      button.onclick = () => setAuthMode(button.dataset.authMode);
    });
    document.querySelectorAll("[data-password-toggle]").forEach(button => {
      const input = document.getElementById(button.dataset.passwordToggle);
      button.onclick = () => {
        setPasswordVisibility(button, input.type === "password");
      };
    });
    if (location.hash === "#dang-ky") setAuthMode("register", false);
    initGoogle();
    const registration = document.querySelector("#account-register");
    registration.addEventListener("submit", async event => {
      event.preventDefault();
      if (authenticating || user) return;
        clearAuthErrors();
      const error = document.querySelector("#register-error");
      const name = document.querySelector("#register-name").value.trim();
      const email = document.querySelector("#register-email").value.trim();
      const password = document.querySelector("#register-password");
      const confirmation = document.querySelector("#register-confirmation");
      error.hidden = true;
      if (typeof password.value !== "string") {
        error.textContent = "Không tải được trường mật khẩu. Vui lòng tải lại trang.";
        error.hidden = false;
        return;
      }
      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
          || password.value.length < 12 || password.value !== confirmation.value) {
        error.textContent = "Hãy kiểm tra email, họ tên và hai mật khẩu trùng nhau, tối thiểu 12 ký tự.";
        error.hidden = false;
        return;
      }
      const button = registration.querySelector('button[type="submit"]');
      authenticating = true;
      button.disabled = true;
      button.textContent = "Đang tạo tài khoản…";
      try {
        await api("/api/auth/register", {
          display_name: name, email, password: password.value, password_confirmation: confirmation.value,
        });
        registration.reset();
        await finishAuthentication();
      } catch (failure) {
        error.textContent = failure.message;
        error.hidden = false;
      } finally {
        authenticating = false;
        password.shown = false;
        registration.querySelectorAll("[data-password-toggle]").forEach(item => setPasswordVisibility(item));
        button.disabled = false;
        button.textContent = "Đăng ký";
      }
    });

    const password = document.querySelector("#account-password");
    const toggle = document.querySelector("#account-password-toggle");
    if (new URLSearchParams(location.search).has("expired")) showLoginError("Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.");
    login.addEventListener("submit", async event => {
      event.preventDefault();
      if (authenticating || user) return;
        clearAuthErrors();
      const identifier = document.querySelector("#account-identifier").value.trim();
      if (!/^(?:[a-z0-9][a-z0-9_.-]{2,39}|[^\s@]+@[^\s@]+\.[^\s@]+)$/i.test(identifier)) {
        return showLoginError("Hãy nhập email hoặc tên tài khoản hợp lệ.");
      }
      const button = login.querySelector('button[type="submit"]');
      authenticating = true;
      button.disabled = true;
      button.textContent = "Đang đăng nhập…";
      showLoginError("");
      try {
        await api("/api/auth/login", { identifier, password: password.value, remember: document.querySelector("#account-remember").checked });
        password.value = "";
        await finishAuthentication();
      } catch (error) {
        showLoginError(error.message);
      } finally {
        authenticating = false;
        setPasswordVisibility(toggle);
        button.disabled = false;
        button.textContent = "Đăng nhập";
      }
    });
  }

  const add = document.querySelector("#add-full-app");
  const buy = document.querySelector("#buy-now");
  const purchaseButtons=[add,buy].filter(Boolean);
  let purchaseKey, purchasePlan;
  for(const button of purchaseButtons)button.onclick = async () => {
    const plan_id=Number(button.dataset.planId),sku=new URLSearchParams(location.search).get("sku")||"ADOBE-CC-FULL";
    if(button.dataset.available!=="true"||!Number.isSafeInteger(plan_id)||plan_id<1)return;
    const label=button.textContent,status=document.querySelector("#cart-message"),plans=document.querySelector("#product-plans");
    purchaseButtons.forEach(b=>{b.disabled=true;});plans.disabled=true;status.hidden=true;
    button.textContent=button===buy?"Đang tạo đơn…":"Đang thêm…";
    rememberChoice(sku,plan_id,true);
    if(purchasePlan!==plan_id){purchasePlan=plan_id;purchaseKey=crypto.randomUUID();}
    try {
      if(button===buy){
        const result=await api("/api/account/checkout",{plan_id,quantity:1,request_key:purchaseKey});
        rememberChoice(sku,plan_id);purchaseKey=crypto.randomUUID();
        location.assign(paths.orders+"?order="+result.id);
      }else{
        await api("/api/cart", { sku, selected: true });
        rememberChoice(sku,plan_id);location.assign(paths.cart);
      }
    } catch (error) {
      if (error.status === 401) return location.assign("/account.html?next=cart");
      status.textContent = error.message;
      status.hidden = false;
      if(error.status===409)document.dispatchEvent(new Event("product:refresh"));
    } finally {
      const checking=document.querySelector("#creative-cloud").getAttribute("aria-busy")==="true";
      button.textContent=label;plans.disabled=checking;
      purchaseButtons.forEach(b=>{b.disabled=checking||b.dataset.available!=="true";});
    }
  };

  channel?.addEventListener("message", () => {
    stopPaymentPolling();
    cartUI?.destroy();cartUI=null;
    content?.replaceChildren();
    refresh();
  });
  window.addEventListener("pagehide", () => {
    stopPaymentPolling();
    suspended = true;
    cartUI?.destroy();cartUI=null;
    clearTimeout(expiryTimer);
    refreshId++;
    content?.replaceChildren();
    if (panel) panel.hidden = true;
    if (login) login.reset();
    document.querySelector("#account-register")?.reset();
    const newPassword = document.querySelector("#register-password");
    if (newPassword) newPassword.shown = false;
    user = null;
    renderHeader();
  });
  window.addEventListener("pageshow", event => {
    suspended = false;
    if (event.persisted) refresh();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !suspended) refresh();
  });
  refresh();
})();

