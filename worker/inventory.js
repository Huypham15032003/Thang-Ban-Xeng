import { defaultMarkup, suggestPlan } from "../web/assets/js/plan-suggestions.js";
import { classifySupplierProduct, defaultCategory, extractSupplierCategory, normalizeCategory, trimText } from "../web/assets/js/catalog-categories.js";

// Only metadata is read. No generic proxy, wallet writes, order or delivery calls.
export function inventory({env,sql,now,fail,catalog,currentPrices,localStock,readShop,importTimeBudgetMs=8500}) {
  const validId=id=>typeof id==="string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
  const string=(value,max=5000)=>typeof value==="string"?value.trim().slice(0,max):"";
  const currencies=data=>Object.fromEntries(Object.entries(data || {}).filter(([currency,amount])=>
    /^[a-z]{3,8}$/i.test(currency) && typeof amount==="number" && Number.isFinite(amount)));
  const defaultCategoryFor=row=>row?.groupId==="creative-cloud" || row?.product_id==="creative-cloud"
    ? "Thiết kế & Đồ họa"
    : defaultCategory;
  const rowCategory=row=>normalizeCategory(row?.category) || defaultCategoryFor(row);
  const displayCacheTtl=300;
  const cartCacheTtl=30;
  const refreshConcurrency=4;
  // Cost shares the stock snapshot and its expiry. Never put it in the public catalog or cart.
  const cacheVariant=v=>({quantity:v.available_quantity,available:v.in_stock,costVnd:v.costVnd,title:v.title});
  function stockCache(value) {
    if (typeof value!=="string" || !value.trim()) return null;
    try {
      const parsed=JSON.parse(value);
      return parsed && typeof parsed==="object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  function validStockCache(row) {
    const raw=stockCache(row?.amounts);
    if (!raw) return false;
    if (!row?.variant_id || !Object.hasOwn(raw,row.variant_id)) return true;
    const entry=raw[row.variant_id];
    return !!entry && typeof entry==="object" && !Array.isArray(entry) &&
      Number.isSafeInteger(entry.quantity) && entry.quantity>=0 && typeof entry.available==="boolean";
  }
  async function budgetStatus() {
    const time=now();
    await sql("DELETE FROM shop_supplier_requests WHERE requested<=?",time-61).run();
    const row=await sql("SELECT COUNT(*) AS used, MIN(requested) AS oldest FROM shop_supplier_requests").first();
    const used=row?.used||0;
    const remaining=Math.max(0,110-used);
    const retryAfter=remaining===0 && row?.oldest ? Math.max(1,row.oldest+61-time) : 0;
    return {used,limit:110,remaining,retryAfter};
  }
  async function get(path,timeoutMs=9500) {
    const apiKey=env.ROBOTICVN_API_KEY?.trim();
    if (!apiKey) fail("supplier_config",503);
    // Shared rolling budget across isolates and users. Keep headroom below 120/min.
    const time=now();
    await sql("DELETE FROM shop_supplier_requests WHERE requested<=?",time-61).run();
    const reserved=await sql("INSERT INTO shop_supplier_requests(requested) SELECT ? WHERE (SELECT COUNT(*) FROM shop_supplier_requests)<110",time).run();
    if (!reserved.meta.changes) fail("supplier_limit",429);
    const limitMs=Math.max(1000,Math.min(9500,Math.floor(timeoutMs)));
    let response;
    try {
      response=await fetch("https://api.roboticvn.com/api/v2"+path,{
        method:"GET",redirect:"manual",signal:AbortSignal.timeout(limitMs),
        headers:{"Accept":"application/json","Accept-Language":"vi-VN","Cache-Control":"no-store","x-api-key":apiKey}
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
  async function detail(id,{listItem,timeoutMs=9500}={}) {
    if (!validId(id)) fail("supplier_id");
    const {data}=await get("/products/"+id,timeoutMs);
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
    const classification=classifySupplierProduct(data,listItem);
    return {id,title:string(data.title,300),description:string(data.description),in_stock:data.in_stock===true,
      thumbnail:/^https:\/\//i.test(data.thumbnail || "")?string(data.thumbnail,2048):"",
      category:classification.category,categorySource:classification.source,variants,updated};
  }
  async function supplier(params) {
    if (params.has("id")) {
      const hint=normalizeCategory(params.get("category") || "");
      return detail(params.get("id"),hint?{listItem:{category:hint}}:{});
    }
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
    return {
      items:data.filter(p=>validId(p?.id)).map(p=>{
        const supplierCategory=extractSupplierCategory(p);
        return supplierCategory
          ? {id:p.id,title:string(p.title,300),category:supplierCategory}
          : {id:p.id,title:string(p.title,300)};
      }),
      count:meta.count,offset
    };
  }
  const localKey=(id,months)=>id+"|"+months;
  // Keep the original product/term pair as the permanent stock key. A plan
  // can be regrouped or renamed without changing existing orders or carts.
  async function listingRows(snapshot){
    if(snapshot===undefined && readShop) snapshot=await readShop();
    if(snapshot?.listings!==undefined){
      if(!Array.isArray(snapshot.listings)) fail("store_unavailable",503);
      return snapshot.listings.map(row=>({...row}));
    }
    const {results}=await sql("SELECT * FROM shop_products ORDER BY rowid DESC").all();
    if(!readShop) return results;
    const book=await currentPrices(sql);
    const stored=new Map(results.map(row=>[localKey(row.product_id,row.months),row]));
    const plans=[];
    for(const [id,product] of Object.entries(catalog)) for(const months of product.terms){
      const old=stored.get(localKey(id,months));
      plans.push({revision:0,visible:1,description:"",...old,product_id:id,months,
        name:product.name,price:book.prices[id][months],groupId:id,planName:months+" tháng",
        category:defaultCategoryFor({groupId:id})});
    }
    for(const row of results) if(!Object.hasOwn(catalog,row.product_id))
      plans.push({...row,groupId:row.product_id,planName:"Tiêu chuẩn",category:rowCategory(row)});
    // Optional local preview bootstrap. Saved shop listings always take priority.
    if (!results.length && Array.isArray(env.previewListings))
      plans.push(...env.previewListings.map(row=>({...row})));
    return plans;
  }
  async function rows(snapshot){
    const records=await listingRows(snapshot);
    if(records.some(r=>r.supplier_id)){
      const cached=(await sql("SELECT supplier_id,amounts,updated FROM shop_stock_cache").all()).results;
      const lookup=new Map(cached.map(row=>[row.supplier_id,row]));
      for(const row of records) Object.assign(row,lookup.get(row.supplier_id));
    }
    return records;
  }
  function currentVariant(row,ttl=cartCacheTtl) {
    if(!row?.supplier_id || row.stale || !(row.updated>now()-ttl)) return null;
    const raw=stockCache(row.amounts);
    if(!raw || !Object.hasOwn(raw,row.variant_id)) return null;
    const entry=raw[row.variant_id];
    if(!entry || typeof entry!=="object" || Array.isArray(entry) ||
       !Number.isSafeInteger(entry.quantity) || entry.quantity<0 || typeof entry.available!=="boolean") return null;
    return {quantity:entry.quantity,available:entry.available,
      costVnd:Number.isSafeInteger(entry.costVnd)&&entry.costVnd>0?entry.costVnd:null,
      title:typeof entry.title==="string"?entry.title:""};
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
  // Refresh on demand with bounded concurrency and caps so rendering large imported catalogs never bursts upstream.
  async function refresh(records,force=false,{ttl=cartCacheTtl,maxItems=Infinity,timeBudgetMs=8500,requireVerified=false,displayOrder=false}={}) {
    const cutoff=now()-ttl;
    const oldest=new Map();
    for (const r of records) {
      if (!r.supplier_id) continue;
      if (!force && r.updated && r.updated>cutoff && validStockCache(r)) continue;
      const ts=r.updated||0;
      if (!oldest.has(r.supplier_id) || ts<oldest.get(r.supplier_id)) oldest.set(r.supplier_id,ts);
    }
    const allIds=[...oldest.keys()];
    if(!displayOrder) allIds.sort((a,b)=>oldest.get(a)-oldest.get(b));
    if (!allIds.length) return {pending:0,rateLimited:false};
    const targetIds=allIds.slice(0,maxItems);
    const synced=new Map();
    const deadline=Date.now()+timeBudgetMs;
    let rateLimited=false, timedOut=false, cursor=0;
    while (cursor<targetIds.length && !rateLimited) {
      if (Date.now()>=deadline) { timedOut=true; break; }
      const budget=await budgetStatus();
      if (budget.remaining<=0) { rateLimited=true; break; }
      const waveSize=Math.min(refreshConcurrency,budget.remaining,targetIds.length-cursor);
      const wave=targetIds.slice(cursor,cursor+waveSize);
      cursor+=waveSize;
      const timeoutMs=Math.min(9500,Math.max(1500,deadline-Date.now()));
      const checks=await Promise.allSettled(wave.map(id=>detail(id,{timeoutMs})));
      for (let i=0;i<wave.length;i++) {
        synced.set(wave[i],checks[i]);
        if (checks[i].status==="rejected" && checks[i].reason?.message==="supplier_limit") rateLimited=true;
      }
    }
    for (const row of records) {
      if (!row.supplier_id) continue;
      const check=synced.get(row.supplier_id);
      if (!check) {
        if (requireVerified && oldest.has(row.supplier_id)) {
          row.stale=true;
          row.issue=rateLimited ? "supplier_limit" : timedOut ? "supplier_offline" : "supplier_limit";
        }
        continue;
      }
      if (check.status==="rejected") {
        row.stale=true;
        row.issue=check.reason.message;
      } else {
        const v=check.value.variants.find(item=>item.id===row.variant_id);
        row.stale=false;
        delete row.issue;
        row.updated=check.value.updated;
        row.amounts=JSON.stringify(v?{[v.id]:cacheVariant(v)}:{});
      }
    }
    return {pending:Math.max(0,allIds.length-synced.size),rateLimited};
  }
  async function products(force=false,publicOnly=false,groups=[],cachedOnly=false) {
    const snapshot=readShop?await readShop():undefined;
    const records=await rows(snapshot);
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
    const shown=records.filter(row=>!publicOnly || (row.visible && !row.deleted &&
      (!groups.length || groups.includes(row.groupId || row.product_id))));
    const syncInfo=cachedOnly?{pending:0,rateLimited:false}:await refresh(shown,force,{
      ttl:displayCacheTtl,
      displayOrder:publicOnly,
      maxItems:force?25:8,
      timeBudgetMs:force?8500:4000
    });
    const items=shown.map(row=>{
      const {product_id:productId,months,name,price,planName,groupId}=row;
      const variant=currentVariant(row,displayCacheTtl);
      const {quantity,local,remote,available,updated}=stockOf(row,counts,variant);
      const item={productId,months,name,price,planName,groupId,category:rowCategory(row),
        builtin:Object.hasOwn(catalog,productId),description:row.description||"",visible:!!row.visible,
        deleted:!!row.deleted,quantity,available};
      if(!publicOnly) Object.assign(item,{revision:row.revision,local,remote,updated,supplierOnly:!!row.supplierOnly,source:row.supplier_id ? {
        productId:row.supplier_id,variantId:row.variant_id,title:row.supplier_title,
        variantTitle:variant?.title||row.variant_title,costVnd:variant?.costVnd??null
      }:null,issue:row.issue});
      return item;
    });
    return publicOnly?{items}:{items,version:snapshot?.catalogVersion||0,
      refreshPending:syncInfo.pending,rateLimited:syncInfo.rateLimited};
  }
  async function fetchSupplierImportBatch(body={}) {
    const markup=body.markup===undefined?defaultMarkup:body.markup;
    if(!Number.isSafeInteger(markup)||markup<0||markup>200) fail("product_invalid");
    const visible=body.visible===undefined?true:body.visible;
    if(typeof visible!=="boolean") fail("product_invalid");
    const rawBatchSize=body.batchSize===undefined?15:body.batchSize;
    if(!Number.isSafeInteger(rawBatchSize)||rawBatchSize<1||rawBatchSize>25) fail("product_invalid");
    const batchSize=rawBatchSize;
    const useIds=Array.isArray(body.ids);
    let offset=0;
    if(!useIds){
      offset=body.offset===undefined?0:body.offset;
      if(!Number.isSafeInteger(offset)||offset<0||offset>1000000) fail("page");
    } else if(!body.ids.length || body.ids.length>25 || !body.ids.every(validId)) {
      fail("supplier_id");
    }
    const categoryHints=body.categories && typeof body.categories==="object" && !Array.isArray(body.categories) ? body.categories : null;
    const deadline=Date.now()+importTimeBudgetMs;
    const targets=[];
    let total=0, reachedEnd=false, pagesFetched=0, pausedByTime=false, rateLimited=false, retryAfter=0, fatalError=null;
    let scannedOffset=offset;

    if(useIds){
      const seen=new Set();
      for(const id of body.ids){
        if(seen.has(id)) continue;
        seen.add(id);
        const hint=typeof categoryHints?.[id]==="string"?normalizeCategory(categoryHints[id]):"";
        targets.push({id,title:"",listItem:hint?{category:hint}:null,cursorAfter:targets.length+1});
      }
      total=targets.length;
      reachedEnd=true;
    } else {
      const seen=new Set();
      while(targets.length<batchSize && pagesFetched<20){
        if(Date.now()>=deadline){ pausedByTime=true; break; }
        const budget=await budgetStatus();
        if(budget.remaining<=0){
          if(!targets.length) fail("supplier_limit",429);
          rateLimited=true;retryAfter=budget.retryAfter;break;
        }
        const timeoutMs=Math.min(6000,Math.max(1500,deadline-Date.now()));
        const pageStart=scannedOffset;
        const {data,meta}=await get("/products?"+new URLSearchParams({limit:100,offset:pageStart}),timeoutMs);
        if(!Array.isArray(data)||!Number.isSafeInteger(meta?.count)||meta.count<0) fail("supplier_format",502);
        total=data.length?Math.max(meta.count,pageStart+data.length):meta.count;
        pagesFetched++;
        if(!data.length){ reachedEnd=true; break; }
        let stoppedEarly=false;
        for(let i=0;i<data.length;i++){
          const item=data[i];
          const cursorAfter=pageStart+i+1;
          scannedOffset=cursorAfter;
          if(!validId(item?.id)||seen.has(item.id)) continue;
          seen.add(item.id);
          targets.push({id:item.id,title:string(item.title,300),listItem:item,cursorAfter});
          if(targets.length>=batchSize){
            stoppedEarly=i+1<data.length;
            break;
          }
        }
        if(!stoppedEarly && scannedOffset>=total){ reachedEnd=true; break; }
      }
    }

    const fetched=[], errors=[], remainingIds=[];
    let processed=0, nextOffset=useIds?0:(targets.length?offset:scannedOffset), cursor=0;

    while(cursor<targets.length && !rateLimited && !fatalError){
      if(Date.now()>=deadline){ pausedByTime=true; break; }
      const budget=await budgetStatus();
      if(budget.remaining<=0){
        rateLimited=true;
        retryAfter=Math.max(budget.retryAfter,1);
        break;
      }
      const waveSize=Math.min(refreshConcurrency,budget.remaining,targets.length-cursor);
      const wave=targets.slice(cursor,cursor+waveSize);
      cursor+=waveSize;
      const timeoutMs=Math.min(6000,Math.max(1500,deadline-Date.now()));
      const checks=await Promise.allSettled(wave.map(t=>detail(t.id,{listItem:t.listItem,timeoutMs})));
      for(let i=0;i<wave.length;i++){
        const item=wave[i], res=checks[i];
        if(res.status==="fulfilled"){
          fetched.push({detail:res.value,listItem:item.listItem});
          if(!rateLimited && !fatalError){
            processed++;
            nextOffset=item.cursorAfter;
          }
          continue;
        }
        const code=res.reason?.message||"supplier_offline";
        if(code==="supplier_limit"){
          if(!rateLimited){
            rateLimited=true;
            const latestBudget=await budgetStatus();
            retryAfter=latestBudget.remaining===0?Math.max(latestBudget.retryAfter,1):61;
          }
          remainingIds.push(item.id);
        } else if(code==="supplier_access"||code==="supplier_config"){
          if(!fatalError) fatalError=res.reason;
          remainingIds.push(item.id);
        } else {
          const listCategory=extractSupplierCategory(item.listItem);
          errors.push({
            productId:item.id,
            title:item.title||item.id,
            error:code,
            ...(listCategory&&{category:listCategory})
          });
          if(!rateLimited && !fatalError){
            processed++;
            nextOffset=item.cursorAfter;
          }
        }
      }
    }

    for(let i=cursor;i<targets.length;i++) remainingIds.push(targets[i].id);
    if(fatalError && !fetched.length && !errors.length) throw fatalError;
    if(rateLimited && !fetched.length && !errors.length) fail("supplier_limit",429);

    if(!useIds && !rateLimited && !pausedByTime && !fatalError && remainingIds.length===0){
      nextOffset=Math.max(nextOffset,scannedOffset);
    }

    const done=useIds
      ? remainingIds.length===0 && !rateLimited && !pausedByTime && !fatalError
      : !rateLimited && !pausedByTime && !fatalError && remainingIds.length===0 && (reachedEnd || nextOffset>=total);

    return {
      options:{markup,visible},
      fetched,errors,processed,total,
      nextOffset:useIds?null:nextOffset,
      remainingIds,done,rateLimited,pausedByTime,retryAfter,fatalError
    };
  }
  function mergeSupplierImport(records,fetched,{markup=defaultMarkup,visible=true}={}) {
    const existingLinks=new Set();
    const groupBySupplier=new Map();
    const groupSuppliers=new Map();
    const groupMeta=new Map();
    const groupPlanNames=new Map();
    for(const row of records){
      if(row.supplier_id && row.variant_id) existingLinks.add(row.supplier_id+"|"+row.variant_id);
      if(!groupMeta.has(row.groupId)){
        groupMeta.set(row.groupId,{name:row.name,description:row.description||"",category:rowCategory(row)});
      }
      let names=groupPlanNames.get(row.groupId);
      if(!names){ names=new Set(); groupPlanNames.set(row.groupId,names); }
      names.add((row.planName||"").toLocaleLowerCase("vi"));
      if(!Object.hasOwn(catalog,row.product_id) && !Object.hasOwn(catalog,row.groupId)){
        if(row.supplierGroupId && !groupBySupplier.has(row.supplierGroupId)) groupBySupplier.set(row.supplierGroupId,row.groupId);
        if(row.supplier_id){
          let set=groupSuppliers.get(row.groupId);
          if(!set){ set=new Set(); groupSuppliers.set(row.groupId,set); }
          set.add(row.supplier_id);
        }
      }
    }
    for(const [groupId,supplierSet] of groupSuppliers){
      if(supplierSet.size===1){
        const [onlySupplier]=supplierSet;
        if(!groupBySupplier.has(onlySupplier)) groupBySupplier.set(onlySupplier,groupId);
      }
    }
    function uniquePlanName(groupId,baseName){
      let used=groupPlanNames.get(groupId);
      if(!used){ used=new Set(); groupPlanNames.set(groupId,used); }
      const clean=trimText(baseName,80) || "Tiêu chuẩn";
      if(!used.has(clean.toLocaleLowerCase("vi"))){
        used.add(clean.toLocaleLowerCase("vi"));
        return clean;
      }
      for(let n=2;n<1000;n++){
        const suffix=" ("+n+")";
        const candidate=trimText(clean,80-suffix.length)+suffix;
        if(!used.has(candidate.toLocaleLowerCase("vi"))){
          used.add(candidate.toLocaleLowerCase("vi"));
          return candidate;
        }
      }
      return trimText(clean,72)+" "+crypto.randomUUID().slice(0,7);
    }

    let createdProducts=0, createdPlans=0, skippedExisting=0, skippedMissingPrice=0, skippedEmpty=0;
    const missingPrices=[];
    const categoryCounts={};
    const categorySources={supplier:0,inferred:0,fallback:0};

    for(const {detail:product} of fetched){
      const sourceKind=product.categorySource||"fallback";
      categorySources[sourceKind]=(categorySources[sourceKind]||0)+1;
      const productName=trimText(product.title,120) || ("Sản phẩm "+product.id);
      if(!product.variants.length){
        skippedEmpty++;
        continue;
      }
      let groupId=groupBySupplier.get(product.id)||null;
      const productDescription=trimText(product.description,600);
      const productCategory=normalizeCategory(product.category) || defaultCategory;
      let touchedProduct=false;
      for(const v of product.variants){
        const linkKey=product.id+"|"+v.id;
        if(existingLinks.has(linkKey)){
          skippedExisting++;
          continue;
        }
        const proposal=suggestPlan(v,productName,markup);
        if(!proposal.price){
          skippedMissingPrice++;
          missingPrices.push({productId:product.id,title:productName,variantId:v.id,variantTitle:v.title||v.id});
          continue;
        }
        const productId="account-"+crypto.randomUUID();
        if(!groupId){
          groupId=productId;
          groupBySupplier.set(product.id,groupId);
          groupMeta.set(groupId,{name:productName,description:productDescription,category:productCategory});
          createdProducts++;
        }
        const meta=groupMeta.get(groupId);
        const planName=uniquePlanName(groupId,proposal.name || v.title || productName);
        records.push({
          product_id:productId,months:1,groupId,name:meta.name,description:meta.description,
          category:meta.category,planName,price:proposal.price,visible:Number(visible),revision:1,
          supplier_id:product.id,variant_id:v.id,supplier_title:product.title,variant_title:v.title,
          supplierOnly:true,supplierGroupId:product.id
        });
        existingLinks.add(linkKey);
        createdPlans++;
        touchedProduct=true;
      }
      if(touchedProduct || groupId){
        const activeCategory=groupId ? groupMeta.get(groupId).category : productCategory;
        categoryCounts[activeCategory]=(categoryCounts[activeCategory]||0)+1;
      }
    }
    return {records,createdProducts,createdPlans,skippedExisting,skippedMissingPrice,skippedEmpty,missingPrices,categoryCounts,categorySources};
  }
  async function editPlans(body){
    const records=await listingRows();
    const field=(v,limit,required=true)=>{
      if(typeof v!=="string" || v.trim().length>limit || (required&&!v.trim())) fail("product_invalid");
      return v.trim();
    };
    const categoryField=(v,fallback)=>{
      if(v===undefined) return fallback;
      if(typeof v!=="string" || v.trim().length>60) fail("product_invalid");
      return normalizeCategory(v) || defaultCategory;
    };
    const same=(a,b)=>a.toLocaleLowerCase("vi")===b.toLocaleLowerCase("vi");
    const groupAction=body.action;
    if(["visibility","archive","restore"].includes(groupAction)){
      if(typeof body.groupId!=="string" || !body.groupId.trim()) fail("invalid_plan");
      const group=records.filter(row=>row.groupId===body.groupId);
      if(!group.length) fail("invalid_plan");
      const title=group[0].name;
      if(groupAction==="visibility"){
        if(typeof body.visible!=="boolean") fail("product_invalid");
        for(const row of group){
          if(body.visible){
            if(!row.deleted && row.visibilityBeforeHide!==undefined)
              row.visible=Number(row.visibilityBeforeHide)!==0;
            delete row.visibilityBeforeHide;
          }else{
            if(!row.deleted && row.visibilityBeforeHide===undefined)
              row.visibilityBeforeHide=Number(row.visible)!==0;
            row.visible=0;
          }
        }
        return {records,target:title,note:(body.visible?"Hiện lại":"Ẩn")+" sản phẩm "+title,groupId:body.groupId};
      }
      if(groupAction==="archive"){
        for(const row of group){
          if(!row.deleted && row.archiveVisible===undefined) row.archiveVisible=Number(row.visible)!==0;
          row.deleted=1;
          row.visible=0;
        }
        return {records,target:title,note:"Đã xóa khỏi cửa hàng "+title+" (lưu trữ an toàn)",groupId:body.groupId};
      }
      for(const row of group){
        const wasVisible=row.archiveVisible===undefined?true:!!row.archiveVisible;
        row.deleted=0;
        row.visible=Number(wasVisible);
        delete row.archiveVisible;
      }
      return {records,target:title,note:"Khôi phục sản phẩm "+title,groupId:body.groupId};
    }
    if(body.action==="rename"){
      const group=records.filter(r=>r.groupId===body.groupId);
      if(!group.length) fail("invalid_plan");
      const name=field(body.name,120),description=field(body.description??group[0].description,600,false);
      const category=categoryField(body.category,rowCategory(group[0]));
      const previous=group[0].name;
      for(const row of group) Object.assign(row,{name,description,category,revision:row.revision+1});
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
    const category=parent?rowCategory(parent):categoryField(body.category,old?rowCategory(old):defaultCategoryFor({groupId,product_id:productId}));
    const planName=field(body.planName??old?.planName??"Tiêu chuẩn",80);
    if(records.some(r=>r!==old&&r.groupId===groupId&&same(r.planName,planName))) fail("plan_duplicate",409);
    const price=body.price??old?.price,visible=body.visible??!!old?.visible;
    if(!Number.isSafeInteger(price)||price<1||price>9999999999||typeof visible!=="boolean") fail("product_invalid");
    const row={product_id:productId,months,groupId,name,description,category,planName,price,visible:Number(visible),
      revision:(old?.revision||0)+1,...(old?.supplierGroupId&&{supplierGroupId:old.supplierGroupId}),
      ...(old?.deleted&&{deleted:1}),...(old?.archiveVisible!==undefined&&{archiveVisible:old.archiveVisible}),
      ...(old?.visibilityBeforeHide!==undefined&&{visibilityBeforeHide:old.visibilityBeforeHide})};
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
    await refresh(relevant,force,{ttl:cartCacheTtl,maxItems:25,timeBudgetMs:8500,requireVerified:force});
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
  return {products,editPlans,fetchSupplierImportBatch,mergeSupplierImport,listingRows,
    cachedProducts:()=>products(false,false,[],true),publicCatalog:groups=>products(false,true,groups),supplier,save,cartState};
}
