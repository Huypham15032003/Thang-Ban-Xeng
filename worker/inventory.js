// Only metadata is read. No generic proxy, wallet writes, order or delivery calls.
export function inventory({env,sql,now,fail,catalog,currentPrices,localStock,readShop}) {
  const validId=id=>typeof id==="string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
  const string=(value,max=5000)=>typeof value==="string"?value.trim().slice(0,max):"";
  const currencies=data=>Object.fromEntries(Object.entries(data || {}).filter(([currency,amount])=>
    /^[a-z]{3,8}$/i.test(currency) && typeof amount==="number" && Number.isFinite(amount)));
  // Cost shares the stock snapshot and its expiry. Never put it in the public catalog or cart.
  const cacheVariant=v=>({quantity:v.available_quantity,available:v.in_stock,costVnd:v.costVnd,title:v.title});
  async function get(path) {
    if (!env.ROBOTICVN_API_KEY) fail("supplier_config",503);
    // Shared rolling budget across isolates and users. Keep headroom below 120/min.
    const time=now();
    await sql("DELETE FROM shop_supplier_requests WHERE requested<=?",time-61).run();
    const reserved=await sql("INSERT INTO shop_supplier_requests(requested) SELECT ? WHERE (SELECT COUNT(*) FROM shop_supplier_requests)<110",time).run();
    if (!reserved.meta.changes) fail("supplier_limit",429);
    let response;
    try {
      response=await fetch("https://api.roboticvn.com/api/v2"+path,{
        method:"GET",redirect:"manual",signal:AbortSignal.timeout(9500),
        headers:{"Accept":"application/json","Accept-Language":"vi-VN","Cache-Control":"no-store","x-api-key":env.ROBOTICVN_API_KEY}
      });
    } catch { fail("supplier_offline",502); }
    if (response.status===429) fail("supplier_limit",429);
    if ([401,403].includes(response.status)) fail("supplier_access",502);
    if (response.status===404) fail("supplier_missing",404);
    if (response.status!==200 || !response.headers.get("Content-Type")?.includes("application/json")) fail("supplier_offline",502);
    let result;
    try { result=await response.json(); } catch { fail("supplier_format",502); }
    if (!result?.data || typeof result.data!=="object") fail("supplier_format",502);
    return result;
  }
  async function detail(id) {
    if (!validId(id)) fail("supplier_id");
    const {data}=await get("/products/"+id);
    if (data.id!==id || !Array.isArray(data.variants)) fail("supplier_format",502);
    const variants=data.variants.map(v=>{
      if (!validId(v.id) || typeof v.in_stock!=="boolean" ||
          !Number.isSafeInteger(v.available_quantity) || v.available_quantity<0) fail("supplier_format",502);
      const prices=currencies(v.prices);
      const cost=Object.entries(prices).find(([code])=>code.toLowerCase()==="vnd")?.[1];
      return {id:v.id,title:string(v.title,300),description:string(v.description),
        delivery_instructions:string(v.delivery_instructions),reseller_notes:string(v.reseller_notes),
        manual_upgrade:v.manual_upgrade===true,prices,costVnd:Number.isSafeInteger(cost)&&cost>0?cost:null,
        in_stock:v.in_stock,available_quantity:v.available_quantity};
    });
    const amounts=Object.fromEntries(variants.map(v=>[v.id,cacheVariant(v)]));
    const updated=now();
    await sql(`INSERT INTO shop_stock_cache(supplier_id,amounts,updated) VALUES(?,?,?)
      ON CONFLICT(supplier_id) DO UPDATE SET amounts=excluded.amounts,updated=excluded.updated`,
      id,JSON.stringify(amounts),updated).run();
    return {id,title:string(data.title,300),description:string(data.description),in_stock:data.in_stock===true,
      thumbnail:/^https:\/\//i.test(data.thumbnail || "")?string(data.thumbnail,2048):"",variants,updated};
  }
  async function supplier(params) {
    if (params.has("id")) return detail(params.get("id"));
    if (params.has("profile")) {
      const [me,wallet]=await Promise.allSettled([get("/me"),get("/wallet/balance")]);
      if (me.status==="rejected" && wallet.status==="rejected") throw me.reason;
      const customer=me.value?.data;
      return {name:customer?[string(customer.first_name,100),string(customer.last_name,100)].filter(Boolean).join(" "):null,
        balance:wallet.value ? currencies(wallet.value.data):null};
    }
    const offset=Number(params.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset<0 || offset>1000000) fail("page");
    const query=new URLSearchParams({limit:100,offset});
    if (params.get("q")?.trim()) query.set("search",string(params.get("q"),120));
    const {data,meta}=await get("/products?"+query);
    if (!Array.isArray(data) || !Number.isSafeInteger(meta?.count)) fail("supplier_format",502);
    return {items:data.filter(p=>validId(p.id)).map(p=>({id:p.id,title:string(p.title,300)})),count:meta.count,offset};
  }
  const localKey=(id,months)=>id+"|"+months;
  // Keep the original product/term pair as the permanent stock key. A plan
  // can be regrouped or renamed without changing existing orders or carts.
  async function listingRows(){
    const snapshot=await readShop?.();
    if(snapshot?.listings) return snapshot.listings.map(row=>({...row}));
    const {results}=await sql("SELECT * FROM shop_products ORDER BY rowid DESC").all();
    if(!readShop) return results;
    const book=await currentPrices(sql);
    const stored=new Map(results.map(row=>[localKey(row.product_id,row.months),row]));
    const plans=[];
    for(const [id,product] of Object.entries(catalog)) for(const months of product.terms){
      const old=stored.get(localKey(id,months));
      plans.push({revision:0,visible:1,description:"",...old,product_id:id,months,
        name:product.name,price:book.prices[id][months],groupId:id,planName:months+" tháng"});
    }
    for(const row of results) if(!Object.hasOwn(catalog,row.product_id))
      plans.push({...row,groupId:row.product_id,planName:"Tiêu chuẩn"});
    return plans;
  }
  async function rows(){
    const records=await listingRows();
    if(records.some(r=>r.supplier_id)){
      const cached=(await sql("SELECT supplier_id,amounts,updated FROM shop_stock_cache").all()).results;
      const lookup=new Map(cached.map(row=>[row.supplier_id,row]));
      for(const row of records) Object.assign(row,lookup.get(row.supplier_id));
    }
    return records;
  }
  function currentVariant(row) {
    if(!row?.supplier_id || row.stale || !(row.updated>now()-30)) return null;
    const raw=JSON.parse(row.amounts||"{}");
    return Object.hasOwn(raw,row.variant_id)?raw[row.variant_id]:null;
  }
  function stockOf(row,counts,entry=currentVariant(row)) {
    const linked=!!row?.supplier_id;
    const remote=entry?(entry.available?entry.quantity:0):linked?null:0;
    if(!counts) return !linked?{}:{quantity:remote,available:remote>0,updated:row.updated};
    const local=counts.get(localKey(row.product_id,row.months))||0;
    if(row.supplierOnly) return {quantity:remote,local,remote,available:remote>0,updated:row.updated};
    // An unavailable supplier does not affect verified, locally held accounts.
    const quantity=remote===null && !local?null:local+(remote||0);
    return {quantity,local,remote,available:quantity>0,updated:row.updated};
  }
  // Refresh on demand, once per distinct provider product, never poll in the background.
  async function refresh(records,force=false) {
    const ids=[...new Set(records.filter(r=>r.supplier_id && (force || !r.updated || r.updated<=now()-30)).map(r=>r.supplier_id))];
    if (!ids.length) return;
    const checks=await Promise.allSettled(ids.map(detail));
    const synced=new Map(ids.map((id,i)=>[id,checks[i]]));
    for (const row of records) {
      const check=synced.get(row.supplier_id);
      if (!check) continue;
      if (check.status==="rejected") {
        row.stale=true;
        row.issue=check.reason.message;
      } else {
        const v=check.value.variants.find(item=>item.id===row.variant_id);
        row.updated=check.value.updated;
        row.amounts=JSON.stringify(v?{[v.id]:cacheVariant(v)}:{});
      }
    }
  }
  async function products(force=false,publicOnly=false) {
    const records=await rows();
    const counts=await localStock?.();
    if(!readShop){
      const book=await currentPrices(sql);
      for (const [id,p] of Object.entries(catalog)) for(const m of p.terms){
        let row=records.find(r=>r.product_id===id&&r.months===m);
        if(!row){ row={product_id:id,months:m,revision:0,visible:1};records.push(row); }
        row.price=book.prices[id][m]; row.name=p.name;
      }
      records.sort((a,b)=>Number(Object.hasOwn(catalog,b.product_id))-Number(Object.hasOwn(catalog,a.product_id)));
    }
    const shown=records.filter(row=>!publicOnly || row.visible);
    await refresh(shown,force);
    const items=shown.map(row=>{
      const {product_id:productId,months,name,price,planName,groupId}=row;
      const variant=currentVariant(row);
      const {quantity,local,remote,available,updated}=stockOf(row,counts,variant);
      const item={productId,months,name,price,planName,groupId,builtin:Object.hasOwn(catalog,productId),
        description:row.description||"",visible:!!row.visible,quantity,available};
      if(!publicOnly) Object.assign(item,{revision:row.revision,local,remote,updated,supplierOnly:!!row.supplierOnly,source:row.supplier_id ? {
        productId:row.supplier_id,variantId:row.variant_id,title:row.supplier_title,
        variantTitle:variant?.title||row.variant_title,costVnd:variant?.costVnd??null
      }:null,issue:row.issue});
      return item;
    });
    return publicOnly?{items}:{items,version:(await readShop?.())?.catalogVersion||0};
  }
  async function editPlans(body){
    const records=await listingRows();
    const field=(v,limit,required=true)=>{
      if(typeof v!=="string" || v.trim().length>limit || (required&&!v.trim())) fail("product_invalid");
      return v.trim();
    };
    const same=(a,b)=>a.toLocaleLowerCase("vi")===b.toLocaleLowerCase("vi");
    if(body.action==="rename"){
      const group=records.filter(r=>r.groupId===body.groupId);
      if(!group.length) fail("invalid_plan");
      const name=field(body.name,120),description=field(body.description??group[0].description,600,false);
      const previous=group[0].name;
      for(const row of group) Object.assign(row,{name,description,revision:row.revision+1});
      return {records,target:name,note:"Sửa sản phẩm "+previous,groupId:body.groupId};
    }
    if(body.action && body.action!=="plan") fail("invalid_action");
    const creating=body.productId===undefined;
    const productId=creating?"account-"+crypto.randomUUID():body.productId;
    const months=creating?1:body.months??1;
    const old=records.find(r=>r.product_id===productId && r.months===months);
    if(!creating&&!old) fail("invalid_plan");
    if((old?.revision||0)!==body.revision) fail("product_conflict",409);
    const groupId=body.groupId??old?.groupId??productId;
    const parent=records.find(r=>r.groupId===groupId);
    if(!parent&&(!creating||groupId!==productId)) fail("invalid_plan");
    if(old&&Object.hasOwn(catalog,productId)&&groupId!==old.groupId) fail("invalid_plan");
    const name=parent?.name??field(body.name,120);
    const description=parent?.description??field(body.description??"",600,false);
    const planName=field(body.planName??old?.planName??"Tiêu chuẩn",80);
    if(records.some(r=>r!==old&&r.groupId===groupId&&same(r.planName,planName))) fail("plan_duplicate",409);
    const price=body.price??old?.price,visible=body.visible??!!old?.visible;
    if(!Number.isSafeInteger(price)||price<1||price>9999999999||typeof visible!=="boolean") fail("product_invalid");
    const row={product_id:productId,months,groupId,name,description,planName,price,visible:Number(visible),revision:(old?.revision||0)+1};
    const link=body.source===undefined && old?.supplier_id?{productId:old.supplier_id,variantId:old.variant_id}:body.source;
    if(link!=null){
      if(!validId(link.productId)||!validId(link.variantId)) fail("invalid_source");
      const supplierOnly=body.supplierOnly===undefined?!!old?.supplierOnly:body.supplierOnly;
      if(typeof supplierOnly!=="boolean") fail("product_invalid");
      const reuse=old?.supplier_id===link.productId&&old.variant_id===link.variantId;
      const remote=reuse?null:await detail(link.productId);
      const variant=remote?.variants.find(v=>v.id===link.variantId);
      if(!reuse&&!variant) fail("invalid_source");
      Object.assign(row,{supplier_id:link.productId,variant_id:link.variantId,supplierOnly,
        supplier_title:reuse?old.supplier_title:remote.title,variant_title:reuse?old.variant_title:variant.title});
    }
    if(old) records[records.indexOf(old)]=row;
    else records.push(row);
    return {records,productId,months,groupId,revision:row.revision,target:name+" · "+planName,
      note:(old?"Sửa gói":"Thêm gói")+" · "+price+" ₫ · "+(visible?"Hiển thị":"Ẩn")+" · "+(row.variant_title||"Kho nhập tay")+(row.supplierOnly?" · Tồn theo RoboticVN":"")};
  }
  async function save(body) {
    const creating=body.productId===undefined;
    const id=creating?"account-"+crypto.randomUUID():body.productId;
    const builtin=Object.hasOwn(catalog,id);
    const months=builtin ? body.months : 1;
    if (!validId(id) || (builtin && !catalog[id].terms.includes(months))) fail("invalid_plan");
    const old=await sql("SELECT * FROM shop_products WHERE product_id=? AND months=?",id,months).first();
    if (!creating && !builtin && !old) fail("invalid_plan");
    if (body.revision!==(old?.revision||0)) fail("product_conflict",409);
    const name=builtin?catalog[id].name:string(body.name,121);
    const description=builtin?"":string(body.description,601);
    const price=builtin?(await currentPrices(sql)).prices[id][months]:body.price;
    if (!name || name.length>120 || description.length>600 || !Number.isSafeInteger(price) ||
        price<1 || price>9999999999 || (!builtin && typeof body.visible!=="boolean")) fail("product_invalid");
    const visible=builtin || body.visible;
    const link=body.source;
    if (!link && !builtin && visible) fail("source_required");
    let remote=null,variant=null;
    if (link!==null) {
      if (!validId(link?.productId) || !validId(link?.variantId)) fail("invalid_source");
      if (old?.supplier_id===link.productId && old.variant_id===link.variantId && !visible) {
        remote={id:old.supplier_id,title:old.supplier_title};
        variant={id:old.variant_id,title:old.variant_title};
      } else {
        remote=await detail(link.productId);
        variant=remote.variants.find(v=>v.id===link.variantId);
        if (!variant) fail("invalid_source");
      }
    }
    const args=[name,description,price,Number(visible),remote?.id??null,variant?.id??null,remote?.title??null,variant?.title??null];
    const result=old ? await sql(`UPDATE shop_products SET name=?,description=?,price=?,visible=?,supplier_id=?,
      variant_id=?,supplier_title=?,variant_title=?,revision=revision+1 WHERE product_id=? AND months=? AND revision=?`,
      ...args,id,months,body.revision).run() :
      await sql(`INSERT INTO shop_products(product_id,months,name,description,price,visible,supplier_id,variant_id,
        supplier_title,variant_title,revision) VALUES(?,?,?,?,?,?,?,?,?,?,1) ON CONFLICT(product_id,months) DO NOTHING`,
        id,months,...args).run();
    if (!result.meta.changes) fail("product_conflict",409);
    return {productId:id,months,revision:body.revision+1};
  }
  async function cartState(entries,force=false) {
    const records=await rows();
    const counts=await localStock?.();
    const relevant=records.filter(row=>entries.some(e=>e.product_id===row.product_id && e.months===row.months));
    await refresh(relevant,force);
    const byKey=new Map(relevant.map(row=>[localKey(row.product_id,row.months),row]));
    const used=new Map(), quantities=new Map();
    const sourceKey=row=>localKey(row.supplier_id,row.variant_id);
    const sellableLocal=row=>row?.supplierOnly?0:counts?.get(localKey(row?.product_id,row?.months))||0;
    for(const e of entries){
      const key=localKey(e.product_id,e.months);
      const row=byKey.get(key);
      quantities.set(key,(quantities.get(key)||0)+e.quantity);
      if(row?.supplier_id){
        const required=Math.max(0,e.quantity-sellableLocal(row));
        used.set(sourceKey(row),(used.get(sourceKey(row))||0)+required);
      }
    }
    function resolve(id,months) {
      const key=localKey(id,months), row=byKey.get(key);
      const builtin=Object.hasOwn(catalog,id) && catalog[id].terms.includes(months);
      if (!row && (!builtin||counts)) fail("invalid_plan");
      const info=stockOf(row,counts),linked=!!row?.supplier_id;
      const local=sellableLocal(row), quantity=quantities.get(key)||0;
      const demand=linked?used.get(sourceKey(row))||0:0;
      const remote=linked?(counts?info.remote||0:info.quantity||0):0;
      const active=counts?!!row.visible:builtin||!!(row.visible&&linked);
      const unlimited=!counts&&builtin&&!linked;
      return {row,builtin,active,linked,info,
        canAdd:active&&(unlimited || quantity<local || demand<remote),
        allowed:active&&(unlimited || quantity<=local || (linked && demand<=remote))};
    }
    return {resolve,version:records.reduce((total,r)=>total+r.revision,0)};
  }
  return {products,editPlans,listingRows,publicCatalog:()=>products(false,true),supplier,save,cartState};
}
