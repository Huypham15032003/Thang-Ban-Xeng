// File-compatible search and plan preview. Checkout lives on the full site.
(() => {
  const category=document.getElementById("preview-category");
  if(!category)return;
  const search=document.querySelector(".product-search input");
  const rows=Array.from(document.querySelectorAll(".product-tile"));
  const fold=s=>s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replaceAll("đ","d").trim();
  function update(){
    let matches=0;
    const term=fold(search.value);
    for (const row of rows) {
      row.hidden=!!(category.value && row.dataset.category!==category.value)||!fold(row.textContent).includes(term);
      if(!row.hidden)matches++;
    }
    document.querySelector("[data-no-match]").hidden=matches>0;
  }
  for(const row of rows){
    const price=row.querySelector(".tile-price");
    const initial=price.textContent;
    row.querySelector("select").onchange=event=>{
      const value=Number(event.target.value);
      price.textContent=value?value.toLocaleString("vi-VN")+" ₫":initial;
    };
  }
  category.value=new URLSearchParams(location.search).get("nhom")||"";
  search.oninput=category.onchange=update;
  update();
})();
