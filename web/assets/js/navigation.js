(() => {
  const header = document.querySelector(".site-header");
  const backToTop=document.querySelector(".storefront .progress-wrap");
  if (backToTop) {
    const update=()=>{ backToTop.hidden=window.scrollY<450; };
    window.addEventListener("scroll",update,{passive:true});
    backToTop.addEventListener("click",()=>window.scrollTo({top:0}));
    update();
  }
  for (const actions of document.querySelectorAll(".page-actions")) {
    actions.setAttribute("role", "region");
    actions.setAttribute("aria-label", "Hỗ trợ nhanh");
  }
  const menu = header.querySelector(".site-nav");
  const toggle = header.querySelector(".menu-toggle");
  const help = menu.querySelector(".help-menu");
  const page = (location.pathname.split("/").pop() || "index").replace(/\.html$/, "") + ".html";

  function setMenu(open) {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Đóng menu" : "Mở menu");
    if (!open) help.open = false;
  }

  function markCurrent() {
    const section = page === "index.html" && ["#huong-dan", "#hoi-dap"].includes(location.hash);
    const target = section ? page + location.hash : page === "shop-details.html" ? "shop.html" : page;
    for (const link of menu.querySelectorAll("a")) {
      if (link.getAttribute("href") === target) link.setAttribute("aria-current", section ? "location" : "page");
      else link.removeAttribute("aria-current");
    }
  }

  header.classList.add("has-menu");
  toggle.addEventListener("click", () => setMenu(toggle.getAttribute("aria-expanded") !== "true"));
  document.addEventListener("click", event => {
    if (toggle.contains(event.target)) return;
    if (!menu.contains(event.target) || event.target.closest("a")) setMenu(false);
    else if (!help.contains(event.target)) help.open = false;
  });
  document.addEventListener("focusin", event => {
    if (!help.contains(event.target)) help.open = false;
    if (!header.contains(event.target)) setMenu(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (help.open) {
      help.open = false;
      help.querySelector("summary").focus();
    } else if (toggle.getAttribute("aria-expanded") === "true") {
      setMenu(false);
      toggle.focus();
    }
  });
  window.matchMedia("(max-width: 799px)").addEventListener("change", () => setMenu(false));
  window.addEventListener("hashchange", markCurrent);
  window.addEventListener("pageshow", () => {
    setMenu(false);
    markCurrent();
  });
  markCurrent();
})();
