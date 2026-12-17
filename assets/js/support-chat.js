(() => {
  "use strict";
  const node = (tag, text, className) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (className) n.className = className;
    return n;
  };
  const time = value => value ? new Date(value.endsWith("Z") ? value : value + "Z").toLocaleString("vi-VN", {day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}) : "";
  const btn = (label, action, cls = "sc-button") => {
    const b = node("button", label, cls); b.type = "button"; b.onclick = action; return b;
  };
  const notice = text => { const n = node("p", text, "sc-notice"); n.setAttribute("role", "status"); return n; };
  const icon = (kind = "chat") => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", kind === "close" ? "m6 6 12 12M18 6 6 18" : kind === "arrow" ? "M5 12h14m-6-6 6 6-6 6" : "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z");
    svg.append(path); return svg;
  };

  function conversation(host, api, admin, identity, options = {}) {
    let alive = true, busy = false, timer, thread, newest = 0, oldest = 0, readThrough = 0, reading = false, sending = false, attempt;
    const messages = new Map(), bubbles = new Map();
    const head = node("div", undefined, "sc-conversation-head"), title = node("strong", admin ? "Đang tải hội thoại…" : "Hỗ trợ Điểm Ảnh"), subtitle = node("small", "Tư vấn phần mềm và hỗ trợ đơn hàng"), heading = node("div");
    title.hidden = !admin;
    if (options.back) head.append(btn("←", options.back, "sc-icon sc-mobile-back"));
    heading.append(title, subtitle); head.append(heading);
    const statusButton = btn("", async () => {
      statusButton.disabled = true;
      try { await api("/api/admin/chat", {action:"status",thread_id:thread.id,status:thread.status === "open" ? "closed" : "open"}); if (alive) await refresh(); }
      catch (e) { if (alive) error.textContent = e.message; }
      finally { if (alive) statusButton.disabled = false; }
    });
    statusButton.hidden = true;
    if (admin) head.append(statusButton);
    const profile = node("a", "Hồ sơ khách hàng", "sc-profile-link"); profile.hidden = true;
    if (admin) heading.append(profile);
    const history = node("div", undefined, "sc-history"), older = btn("Xem tin nhắn trước", () => refresh("older"), "sc-older"), feed = node("div", undefined, "sc-messages"), empty = notice("Đang tải tin nhắn…");
    older.hidden = true; feed.setAttribute("role", "log"); feed.setAttribute("aria-label", "Nội dung hội thoại"); feed.setAttribute("aria-live", "polite"); history.append(older, feed, empty);
    const error = node("p", "", "sc-error"); error.setAttribute("role", "alert");
    const form = node("form", undefined, "sc-composer"), input = node("textarea"), send = node("button", "Gửi", "sc-send");
    input.rows = 2; input.maxLength = 2000; input.placeholder = "Nhập tin nhắn…"; input.required = true; input.setAttribute("aria-label", "Tin nhắn hỗ trợ"); send.type = "submit";
    const help = node("small", "Enter để gửi · Shift + Enter để xuống dòng. Không gửi mật khẩu hoặc thông tin thanh toán nhạy cảm.", "sc-help");
    form.append(input, send); host.append(head, history, error, form, help);
    const endpoint = admin ? "/api/admin/chat" : "/api/account/chat";
    function bottom() { return history.scrollHeight - history.scrollTop - history.clientHeight < 65; }
    async function markRead() {
      if (!alive || !thread || document.hidden || !bottom() || reading || newest <= readThrough) return;
      const through = newest; reading = true;
      try {
        await api(endpoint, {action:"read",thread_id:thread.id,through});
        if (alive) { readThrough = Math.max(readThrough, through); options.onRead?.(); }
      } catch (e) { if (alive) error.textContent = e.message; }
      finally { reading = false; }
    }
    function render(data, mode) {
      const stick = !newest || bottom(), oldHeight = history.scrollHeight, oldTop = history.scrollTop;
      thread = data.thread;
      if (thread) {
        identity = thread.id;
        const closed = thread.status === "closed";
        subtitle.textContent = closed ? "Hội thoại đã kết thúc. Gửi tin để mở lại." : admin ? thread.email + (thread.is_active ? "" : " · Tài khoản đã khóa") : "Tin nhắn được lưu trong tài khoản của bạn";
        if (admin) {
          title.textContent = thread.display_name;
          profile.href = "#customers/" + thread.user_id; profile.hidden = false;
          statusButton.textContent = closed ? "Mở lại" : "Kết thúc"; statusButton.hidden = false;
        }
        readThrough = Math.max(readThrough, thread[admin ? "admin_read_id" : "customer_read_id"]);
      }
      for (const message of data.messages) {
        if (messages.has(message.id)) continue;
        messages.set(message.id, message);
        const own = message.sender_role === (admin ? "admin" : "customer"), row = node("article", undefined, "sc-message" + (own ? " sc-own" : ""));
        const body = node("p", message.body), meta = node("small", (own ? "Bạn" : admin ? thread.display_name : "Hỗ trợ Điểm Ảnh") + " · " + time(message.created_at));
        row.append(body, meta); bubbles.set(message.id, row);
      }
      const sorted = [...messages.keys()].sort((a,b) => a-b);
      if (sorted.length) {
        oldest = sorted[0]; newest = sorted[sorted.length-1];
        // Insert only new nodes; polling must not reset a selection or screen reader position.
        for (let i=0; i<sorted.length; i++) { const b = bubbles.get(sorted[i]); if (feed.children[i] !== b) feed.insertBefore(b, feed.children[i] || null); }
      }
      if (mode !== "after") older.hidden = !data.has_more;
      empty.hidden = messages.size > 0; empty.textContent = "Bạn cần hỗ trợ gì? Gửi tin nhắn để bắt đầu cuộc trò chuyện.";
      if (mode === "older") history.scrollTop = oldTop + history.scrollHeight - oldHeight;
      else if (stick) history.scrollTop = history.scrollHeight;
      markRead();
    }
    async function refresh(mode) {
      if (!alive || busy || document.hidden) return;
      busy = true; older.disabled = true;
      try {
        const params = new URLSearchParams(); if (identity) params.set("thread_id", identity);
        const kind = mode === "older" ? "older" : newest ? "after" : "initial";
        if (kind === "older") params.set("before", oldest); else if (kind === "after") params.set("after", newest);
        const data = await api(endpoint + "?" + params);
        if (alive) { error.textContent = ""; render(data, kind); }
      } catch (e) { if (alive) { error.textContent = e.message; empty.textContent = "Chưa tải được hội thoại. Hệ thống sẽ thử lại."; } }
      finally { busy = false; older.disabled = false; }
    }
    form.onsubmit = async event => {
      event.preventDefault(); const body = input.value.trim();
      if (!body || sending || !alive) return;
      sending = true; send.disabled = true; send.textContent = "Đang gửi…"; error.textContent = "";
      if (!attempt || attempt.body !== body) attempt = {body,request_key:crypto.randomUUID()};
      try {
        const result = await api(endpoint, {action:"send",...attempt,...(identity ? {thread_id:identity} : {})});
        if (!alive) return;
        identity = result.thread_id; attempt = null;
        if (input.value.trim() === body) input.value = "";
        await refresh(); options.onSend?.(); input.focus();
      } catch (e) { if (alive) error.textContent = e.message + " Nội dung vẫn được giữ lại để gửi lại."; }
      finally { sending = false; if (alive) { send.disabled = false; send.textContent = "Gửi"; } }
    };
    input.onkeydown = event => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); } };
    history.addEventListener("scroll", markRead);
    async function poll() { await refresh(); if (alive) timer = setTimeout(poll, 5000); }
    poll();
    return {destroy() { alive = false; clearTimeout(timer); host.replaceChildren(); }, refresh};
  }

  function mountAdmin(host, api, identity) {
    let alive = true, timer, busy = false, page = 1, signature = "", chat;
    const root = node("section", undefined, "sc-admin" + (identity ? " sc-selected" : "")), aside = node("aside", undefined, "sc-inbox"), top = node("div", undefined, "sc-inbox-top"), count = node("small", "Đang tải…"), form = node("form", undefined, "sc-search"), search = node("input"), filter = node("select"), list = node("div", undefined, "sc-thread-list"), pager = node("div", undefined, "sc-pager"), detail = node("section", undefined, "sc-conversation"), error = notice("");
    root.setAttribute("aria-label", "Hộp thư hỗ trợ"); aside.setAttribute("aria-label", "Danh sách hội thoại");
    search.type = "search"; search.placeholder = "Tìm tên hoặc email…"; search.maxLength = 100; search.setAttribute("aria-label", "Tìm hội thoại");
    for (const [value,label] of [["","Tất cả hội thoại"],["unread","Chưa đọc"],["open","Đang mở"],["closed","Đã kết thúc"]]) { const o = node("option",label); o.value = value; filter.append(o); }
    filter.setAttribute("aria-label", "Lọc trạng thái hội thoại");
    form.append(search, node("button", "Tìm"), filter); top.append(node("h2", "Tin nhắn"), count, form); aside.append(top, error, list, pager); root.append(aside, detail); host.append(root);
    error.hidden = true;
    if (identity) chat = conversation(detail, api, true, identity, {back:() => {location.hash="#chat";},onRead:() => refresh(),onSend:() => refresh()});
    else detail.append(notice("Chọn một hội thoại để xem tin nhắn và trả lời khách hàng."));
    async function refresh() {
      if (!alive || busy || document.hidden) return;
      busy = true;
      try {
        const data = await api("/api/admin/chat?" + new URLSearchParams({q:search.value,status:filter.value,page}));
        if (!alive) return;
        error.hidden = true; count.textContent = data.total + " hội thoại · " + data.unread + " tin chưa đọc";
        const current = JSON.stringify([data.rows, data.total, data.page]);
        if (current === signature) return; signature = current;
        list.replaceChildren(); pager.replaceChildren();
        for (const t of data.rows) {
          const link = node("a", undefined, "sc-thread" + (t.id === Number(identity) ? " sc-active" : "")); link.href = "#chat/" + t.id;
          if (t.id === Number(identity)) link.setAttribute("aria-current", "true");
          const avatar = node("span", t.display_name.trim().slice(0,1).toLocaleUpperCase("vi"), "sc-avatar"), body = node("span", undefined, "sc-thread-copy"), name = node("strong",t.display_name), meta = node("span",undefined,"sc-thread-meta");
          body.append(name,node("small",t.preview || "Chưa có tin nhắn"),node("small",t.status === "closed" ? "Đã kết thúc" : "Đang mở"));
          meta.append(node("time",time(t.updated_at)));
          if(t.unread) { const unread = node("span",t.unread,"sc-unread"); unread.setAttribute("aria-label",t.unread+" tin chưa đọc"); meta.append(unread); }
          link.append(avatar,body,meta); list.append(link);
        }
        if (!data.rows.length) list.append(notice(search.value || filter.value ? "Không có hội thoại phù hợp." : "Chưa có hội thoại. Tin nhắn khách gửi từ cửa hàng sẽ xuất hiện tại đây."));
        const prev = btn("← Trước",() => {page--; refresh();}), next = btn("Sau →",() => {page++; refresh();});
        prev.disabled = page <= 1; next.disabled = page * 20 >= data.total;
        pager.append(prev,node("small","Trang "+page),next);
      } catch(e) { if(alive) { error.hidden = false; error.textContent = e.message + " Đang chờ kết nối lại…"; } }
      finally { busy = false; }
    }
    form.onsubmit = e => {e.preventDefault();page=1;signature="";refresh();}; filter.onchange = () => {page=1;signature="";refresh();};
    async function poll() {await refresh(); if(alive)timer=setTimeout(poll,5000);}
    poll();
    return {destroy() {alive=false;clearTimeout(timer);chat?.destroy();root.remove();}};
  }
  window.SupportChat = {mountAdmin};
  if (document.querySelector("#navigation")) return;

  const widget = node("aside",undefined,"sc-widget"), launcher = btn("",() => setOpen(box.hidden),"sc-launcher"), box = node("section",undefined,"sc-box"), top = node("div",undefined,"sc-widget-top"), body = node("div",undefined,"sc-widget-body"), unread = node("span","","sc-unread");
  widget.setAttribute("aria-label","Chat hỗ trợ khách hàng"); box.id="support-chat-box"; box.hidden=true; box.setAttribute("aria-label","Hội thoại với Điểm Ảnh");
  launcher.append(icon(),node("span","Chat hỗ trợ"),unread); unread.hidden=true; launcher.setAttribute("aria-controls",box.id); launcher.setAttribute("aria-expanded","false");
  const close=btn("",()=>setOpen(false),"sc-icon");close.append(icon("close"));close.setAttribute("aria-label","Đóng khung chat");
  const brand=node("div",undefined,"sc-widget-brand"), mark=node("img"), brandCopy=node("div");
  mark.src="/assets/images/store-icon.png";mark.alt="";mark.width=40;mark.height=40;
  brandCopy.append(node("strong","Điểm Ảnh"),node("small","Hỗ trợ khách hàng"));brand.append(mark,brandCopy);
  top.append(brand,close); box.append(top,body); widget.append(box,launcher); document.body.append(widget);
  let generation=0, chat, user, timer, pending=false, stopped=false;
  async function api(path,data) {
    const g=generation;
    const response=await fetch(path,{method:data===undefined?"GET":"POST",credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json",...(data===undefined?{}:{"Content-Type":"application/json"})},...(data===undefined?{}:{body:JSON.stringify(data)})}).catch(()=>{throw new Error("Chưa thể kết nối hỗ trợ. Kiểm tra mạng và thử lại.");});
    const result=await response.json();
    if(g!==generation)throw new Error("Phiên đăng nhập đã thay đổi.");
    if(response.status===401){reset();identify();throw new Error("Vui lòng đăng nhập lại để tiếp tục.");}
    if(!response.ok)throw new Error(result.error||"Không thể kết nối chat. Vui lòng thử lại.");
    return result;
  }
  function reset() {generation++;chat?.destroy();chat=null;user=null;body.replaceChildren();unread.hidden=true;}
  async function identify() {
    const g=generation;
    try {
      const data=await api("/api/auth/session"); if(g!==generation||stopped)return; user=data.user;
      if(box.hidden)return;
      const restoreFocus=body.contains(document.activeElement);
      body.replaceChildren();
      if(!user||user.role==="admin"){
        const welcome=node("div",undefined,"sc-welcome"), welcomeIcon=node("span",undefined,"sc-welcome-icon");welcomeIcon.append(icon());
        const title=node("h2",user?"Hộp thư hỗ trợ":"Bạn cần hỗ trợ gì?"), p=node("p",user?"Xem và trả lời tin nhắn của khách hàng trong trang quản trị.":"Đăng nhập để tư vấn phần mềm, hỗ trợ đơn hàng và xem lại cuộc trò chuyện."), a=node("a",user?"Mở hộp thư Admin":"Đăng nhập để trò chuyện","sc-login");
        a.href=user?"/admin/#chat":"/account.html";a.append(icon("arrow"));
        welcome.append(welcomeIcon,title,p,a,node("small","Lịch sử trò chuyện được lưu trong tài khoản."));body.append(welcome);
      }else chat=conversation(body,api,false,0,{onRead:()=>{unread.hidden=true;}});
      if(restoreFocus)close.focus();
    }catch(e){if(g===generation&&!stopped){body.replaceChildren(notice(e.message),btn("Thử lại",()=>identify()));}}
  }
  function setOpen(open) {
    box.hidden=!open;launcher.setAttribute("aria-expanded",String(open));
    reset();identify();
    if(open){body.replaceChildren(notice("Đang kết nối…"));close.focus();}else launcher.focus();
  }
  box.addEventListener("keydown",e=>{if(e.key==="Escape")setOpen(false);});
  async function poll() {
    if(stopped)return;
    if(!document.hidden&&!pending&&box.hidden&&user?.role==="customer"){
      pending=true;
      try{const data=await api("/api/account/chat?after=0");unread.textContent=String(data.unread);unread.hidden=!data.unread;}
      catch{}finally{pending=false;}
    }
    if(!stopped)timer=setTimeout(poll,10000);
  }
  let channel;
  try {if("BroadcastChannel"in window)channel=new BroadcastChannel("diemanh-auth");} catch {}
  channel?.addEventListener("message",()=>{reset();identify();});
  window.addEventListener("pagehide",()=>{stopped=true;clearTimeout(timer);reset();});
  window.addEventListener("pageshow",e=>{if(e.persisted){stopped=false;identify();poll();}});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){reset();identify();}});
  identify();poll();
})();
