// One encrypted document is the commit boundary for this small, private shop.
// An R2 conditional put publishes the entire new state or none of it.
export function operations({env,sql,now,fail,json,readJSON,catalog,maxQuantity,stock,cartView,isRoot}) {
  const file="private/shop-operations-v1.bin", enc=new TextEncoder();
  const sku=(id,months)=>id+"|"+months;
  const uid=()=>crypto.randomUUID();
  const uuid=v=>typeof v==="string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
  const day=t=>new Date((t+25200)*1000).toISOString().slice(0,10);
  const byTime=(a,b)=>b.created_at-a.created_at;
  const statuses=["pending","paid","completed","warranty","exchanged","refunded","cancelled"];
  const purchased=o=>["paid","completed","warranty","exchanged"].includes(o.status);
  const text=(v,n=160,required=false)=>{
    const s=typeof v==="string"?v.trim():"";
    if(s.length>n || required&&!s) fail("input");
    return s;
  };
  const amount=(v,min=0,max=999999999999)=>{
    if(!Number.isSafeInteger(v)||v<min||v>max) fail("amount");
    return v;
  };
  const reason=b=>text(b.reason,300,true);
  const pages=(rows,page,size=15)=>{
    const index=amount(Number(page||1),1,100000), start=(index-1)*size;
    return {rows:rows.slice(start,start+size),page:index,more:rows.length>start+size,count:rows.length};
  };
  const defaults={name:"Thằng Bán Xẻng",logo:"",banner:"",marquee:"",popup:false,notice:"",zalo:"",telegram:"",facebook:""};
  const member=(s,id)=>s.members[id]||{balance:0,deposit:0,role:"User",discount:0,banned:false};
  const current=(s,id)=>s.members[id]??={...member(s,id)};
  const active=(s,id)=>{if(member(s,id).banned) fail("banned",403);};
  // Only the configured Google owner can administer the store, including on
  // installations with older member records containing delegated Admin roles.
  const admin=(s,row)=>!!row && !member(s,row.id).banned && isRoot(row);
  const checkAdmin=(s,row)=>{if(!admin(s,row)) fail("forbidden",403);};
  const summary=(s,row)=>{
    const info=member(s,row.id);
    return {...info,role:isRoot(row)?"Admin":info.role==="CTV"?"CTV":"User"};
  };
  const decodeKey=async()=>{
    if(!env.BUCKET || !/^[0-9a-f]{64}$/.test(env.SHOP_OPERATIONS_KEY)) fail("store_unavailable",503);
    return crypto.subtle.importKey("raw",Uint8Array.from(env.SHOP_OPERATIONS_KEY.match(/../g),s=>parseInt(s,16)),
      "AES-GCM",false,["encrypt","decrypt"]);
  };
  // Existing users retain their IDs. Old carts and receipts are read once
  // for the first snapshot. Subsequent changes never write to those tables.
  async function initial(){
    const [orders,cart]=await Promise.all([
      sql("SELECT id,account_id,request_id,recipient,items,total,mode,status,created_at,updated_at FROM shop_orders ORDER BY created_at DESC").all(),
      sql("SELECT account_id,product_id,months,quantity FROM shop_cart_items ORDER BY product_id,months").all()
    ]);
    const s={schema:1,brandRevision:1,version:0,orders:orders.results.map(o=>({...o,items:JSON.parse(o.items),
      paidAt:purchased(o)?o.updated_at:null})),carts:{},members:{},wallet:[],inventory:[],logs:[],payment:{},appearance:defaults,vouchers:[]};
    for(const {account_id,...item} of cart.results) (s.carts[account_id]??=[]).push(item);
    return s;
  }
  let key,cache;
  const parameters=iv=>({name:"AES-GCM",iv,additionalData:enc.encode(file)});
  async function load(){
    key??=await decodeKey();
    const obj=await env.BUCKET.get(file);
    if(!obj) return {state:await initial(),etag:null};
    const bytes=new Uint8Array(await obj.arrayBuffer());
    const clear=await crypto.subtle.decrypt(parameters(bytes.slice(0,12)),key,bytes.slice(12));
    const state=JSON.parse(new TextDecoder().decode(clear));
    if(state.schema!==1) fail("store_unavailable",503);
    // Apply the requested shop rename once to existing snapshots. The next
    // normal conditional write persists it along with any other settings.
    if(!state.brandRevision){
      state.appearance={...defaults,...state.appearance,name:defaults.name};
      for(const field of ["marquee","notice"])
        state.appearance[field]=state.appearance[field].replaceAll("Điểm Ảnh",defaults.name);
      state.brandRevision=1;
    }
    return {state,etag:obj.etag};
  }
  const read=async()=> (await (cache??=load())).state;
  async function transaction(change){
    const {state,etag}=await (cache??=load());
    // Never rerun a financial action implicitly. Reject a lost race so the
    // operator can review the latest stock and balance before retrying.
    const result=await change(state);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const encrypted=await crypto.subtle.encrypt(parameters(iv),key,enc.encode(JSON.stringify(state)));
    if(encrypted.byteLength>16*1024*1024) fail("store_full",507);
    const bytes=new Uint8Array(12+encrypted.byteLength);
    bytes.set(iv);bytes.set(new Uint8Array(encrypted),12);
    const onlyIf=etag?{etagMatches:etag}:new Headers({"If-None-Match":"*"});
    let saved;
    try {
      saved=await env.BUCKET.put(file,bytes,{onlyIf});
    } catch(error){
      if(error.status===429||error.code===429) fail("store_busy",429);
      throw error;
    }
    if(!saved) fail("write_conflict",409);
    cache=null;
    return result;
  }
  function audit(s,actor,action,target,note){
    s.logs.unshift({id:uid(),actor:actor.email,actorId:actor.id,action,target,reason:note,created_at:now()});
  }
  function wallet(s,id,delta,kind,note,actor,order=""){
    const user=current(s,id);
    const balance=user.balance+delta;
    if(balance<0) fail("insufficient_balance",409);
    user.balance=amount(balance,0,Number.MAX_SAFE_INTEGER);
    if(kind==="deposit") user.deposit=amount(user.deposit+delta,0,Number.MAX_SAFE_INTEGER);
    s.wallet.unshift({id:uid(),userId:id,delta,kind,reason:note,actor:actor.email,order,balance,created_at:now()});
  }
  async function profiles(s) {
    const rows=await sql("SELECT id,email,display_name,created_at,site_user,CASE WHEN password_hash IS NOT NULL THEN 'password' ELSE provider END AS provider FROM shop_accounts ORDER BY created_at DESC").all();
    return rows.results.map(row=>({id:row.id,email:row.email,name:row.display_name,created_at:row.created_at,provider:row.provider,
      root:isRoot(row),...summary(s,row)}));
  }
  const delivered=(s,o)=>s.inventory.filter(a=>a.order===o.id&&a.status==="Delivered");
  async function stockCounts(){
    const counts=new Map();
    for(const a of (await read()).inventory) if(a.status==="Live") counts.set(a.sku,(counts.get(a.sku)||0)+1);
    return counts;
  }
  const orderInfo=(s,o)=>{
    const {request_id,account_id,...data}=o;
    return {...data,delivery:delivered(s,o).map(({id,login,sku,title})=>({id,login,sku,title}))};
  };
  const userOrders=(s,id)=>s.orders.filter(o=>o.account_id===id);
  function orderList(s,users,b){
    const q=text(b.q,700).split("|")[0].trim().toLowerCase(),status=b.status;
    if(status&&!statuses.includes(status)) fail("status");
    const stats=Object.fromEntries(statuses.map(k=>[k,0]));
    const found=[];
    const people=new Map(users.map(u=>[u.id,u]));
    for(const o of s.orders){
      stats[o.status]++;
      if(status&&o.status!==status || b.from&&day(o.created_at)<b.from || b.to&&day(o.created_at)>b.to) continue;
      const u=people.get(o.account_id);
      const row={...orderInfo(s,o),customer:u?.email||o.recipient,username:u?.name||o.recipient};
      if(!q||[o.id,row.customer,row.username,o.recipient,...o.items.flatMap(i=>[i.name,i.planName])].some(v=>v?.toLowerCase().includes(q))||
        s.inventory.some(a=>a.order===o.id && a.login.toLowerCase().includes(q))) found.push(row);
    }
    const {rows,...info}=pages(found,b.page);
    return {orders:rows,...info,stats:{...stats,total:s.orders.length}};
  }
  function quote(s,userId,total,code){
    const percent=member(s,userId).discount;
    const personal=Math.floor(total*percent/100);
    let reduction=0, voucher;
    if(code){
      voucher=s.vouchers.find(v=>v.code===text(code,40).toUpperCase());
      if(!voucher||!voucher.enabled||voucher.expiry<day(now())||voucher.used>=voucher.limit) fail("voucher_invalid",409);
      if(total<voucher.minimum) fail("voucher_minimum",409);
      reduction=voucher.kind==="percent"?Math.floor((total-personal)*voucher.value/100):voucher.value;
    }
    const discount=Math.min(total,personal+reduction);
    return {subtotal:total,personal,discount,total:total-discount,code:voucher?.code||"",voucherId:voucher?.id||null};
  }
  function reveal(s,orderId,deliveryId,owner){
    const o=s.orders.find(o=>o.id===orderId && (!owner||o.account_id===owner));
    const a=o&&delivered(s,o).find(a=>a.id===deliveryId);
    if(!a||!purchased(o)) fail("order_missing",404);
    return {login:a.login,password:a.password};
  }
  async function customer(req,path,row){
    const s=await read(),id=row.id;
    active(s,id);
    const cart=()=>s.carts[id]||[];
    const params=new URL(req.url).searchParams;
    if(req.method==="GET"){
      if(path==="cart") return json(await cartView(id,cart()));
      if(path==="wallet") return json({balance:member(s,id).balance,deposit:member(s,id).deposit,
        history:s.wallet.filter(x=>x.userId===id).map(({actor,userId,...record})=>record)});
      if(path!=="orders") fail("method",405);
      const code=params.get("order"), own=userOrders(s,id);
      if(code){
        const order=own.find(o=>o.id===code);
        if(!order) fail("order_missing",404);
        return json({order:orderInfo(s,order)});
      }
      const {rows,...info}=pages(own,params.get("page"),8);
      return json({...info,orders:rows.map(o=>orderInfo(s,o))});
    }
    if(req.method!=="POST") fail("method",405);
    const b=await readJSON(req);
    if(path==="delivery") return json(reveal(s,b.id,b.deliveryId,id));
    if(b.scope!==id) fail("account_changed",409);
    if(path==="cart"){
      const {productId,months,action}=b;
      if(typeof productId!=="string" || !Number.isSafeInteger(months) ||
        !(Object.hasOwn(catalog,productId)?catalog[productId].terms.includes(months):
          /^account-[0-9a-f-]{36}$/.test(productId)&&months===1)) fail("invalid_plan");
      const entries=cart(),i=entries.findIndex(c=>c.product_id===productId&&c.months===months);
      const item=entries[i];
      if(action==="add"){
        const state=await stock.cartState([...entries,{product_id:productId,months,quantity:0}]);
        const plan=state.resolve(productId,months);
        if(!plan.canAdd) fail(plan.info.quantity===null?"stock_unavailable":"stock_limit",409);
        if(item?.quantity>=maxQuantity) fail("cart_limit",409);
        if(item) item.quantity++;
        else entries.push({product_id:productId,months,quantity:1});
      } else if(action==="decrease"){ if(item?.quantity>1) item.quantity--; }
      else if(action==="remove"){ if(i>=0) entries.splice(i,1); }
      else fail("invalid_action");
      const view=await cartView(id,entries);
      await transaction(d=>{d.carts[id]=entries;});
      return json(view);
    }
    if(path==="orders"){
      if(!uuid(b.requestId)) fail("request_id");
      if(typeof b.recipient!=="string"||b.recipient.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.recipient)) fail("email");
      const existing=s.orders.find(o=>o.account_id===id&&o.request_id===b.requestId);
      if(existing) return json({order:orderInfo(s,existing)});
    } else if(path!=="quote") fail("method",405);
    const view=await cartView(id,cart(),path==="orders");
    if(!view.canCheckout) fail("stock_changed",409);
    if(!view.count||b.quote!==JSON.stringify(view.items)) fail("cart_changed",409);
    const prices=quote(s,id,view.subtotal,b.code);
    if(path==="quote") return json(prices);
    if(prices.total!==(b.total??view.subtotal)) fail("cart_changed",409);
    const time=now();
    const order={id:"DA-"+uid().replaceAll("-","").slice(0,12).toUpperCase(),account_id:id,
      request_id:b.requestId,recipient:b.recipient,mode:"demo",status:"pending",created_at:time,updated_at:time,
      items:view.items.map(i=>({...i,name:i.name||catalog[i.productId].name})),...prices};
    await transaction(d=>{
      // Local stock is held first. The remaining units are handled manually
      // by the seller. The supplier integration never places purchases.
      for(const line of order.items){
        const available=d.inventory.filter(a=>a.status==="Live"&&a.sku===sku(line.productId,line.months)).slice(0,line.quantity);
        line.held=available.length;
        for(const account of available) Object.assign(account,{status:"Reserved",order:order.id});
      }
      if(b.wallet===true){
        if(order.total) wallet(d,id,-order.total,"purchase","Mua hàng thử nghiệm · "+order.id,row,order.id);
        order.status="paid";order.paidAt=time;
      }
      if(prices.voucherId) d.vouchers.find(v=>v.id===prices.voucherId).used++;
      d.orders.unshift(order);
      d.carts[id]=[];
    });
    return json({order:orderInfo(s,order)});
  }
  function types(s,items){
    const map=new Map();
    for(const item of items){
      const id=sku(item.productId,item.months);
      map.set(id,{id,title:item.name+" · "+item.planName,visible:item.visible,
        remote:item.source?item.remote:undefined,quantity:item.quantity,live:0,reserved:0,delivered:0,die:0,deleted:0});
    }
    for(const a of s.inventory){
      const type=map.get(a.sku);
      if(type) type[a.status.toLowerCase()]++;
    }
    return [...map.values()];
  }
  function dashboard(s,people,inventory,range){
    const today=day(now()),month=today.slice(0,7);
    const series=Array.from({length:range},(_,i)=>({day:day(now()-(range-i-1)*86400),sales:0,deposit:0}));
    const kpi={sales:0,deposit:0,monthSales:0,monthDeposit:0,orders:0,newUsers:0,monthUsers:0,monthOrders:0};
    const recent=[];
    const users=new Map(people.map(u=>[u.id,u]));
    const collect=(field,ts,value)=>{
      const date=day(ts);
      if(date===today) kpi[field]+=value;
      if(date.startsWith(month)) kpi[field==="sales"?"monthSales":"monthDeposit"]+=value;
      const bucket=series.find(r=>r.day===date);
      if(bucket) bucket[field]+=value;
    };
    for(const u of people){
      if(day(u.created_at)===today) kpi.newUsers++;
      if(day(u.created_at).startsWith(month)) kpi.monthUsers++;
    }
    for(const x of s.wallet) if(x.kind==="deposit"){
      collect("deposit",x.created_at,x.delta);
      recent.push({id:x.id,subject:users.get(x.userId)?.email,amount:x.delta,created_at:x.created_at,event:"Nạp tiền",status:"completed"});
    }
    for(const o of s.orders){
      if(day(o.created_at)===today) kpi.orders++;
      if(day(o.created_at).startsWith(month)) kpi.monthOrders++;
      if(purchased(o)) collect("sales",o.paidAt||o.created_at,o.total);
      recent.push({id:o.id,subject:users.get(o.account_id)?.email,amount:o.total,created_at:o.created_at,event:"Mua tài khoản",status:o.status});
    }
    return {kpi,series,recent:recent.sort(byTime).slice(0,10),low:inventory.filter(t=>t.visible&&(t.quantity??0)<5)};
  }
  function fulfill(s,o){
    if(delivered(s,o).length) fail("order_changed",409);
    for(const line of o.items){
      const type=sku(line.productId,line.months);
      const same=s.inventory.filter(a=>a.sku===type);
      const held=same.filter(a=>a.status==="Reserved"&&a.order===o.id);
      const available=[...held,...same.filter(a=>a.status==="Live")].slice(0,line.quantity);
      if(available.length!==line.quantity) fail("empty_stock",409);
      for(const a of available) Object.assign(a,{order:o.id,status:"Delivered",assigned:now()});
    }
    o.status="completed";
  }
  function changeOrder(s,actor,b){
    const o=s.orders.find(o=>o.id===b.id);
    if(!o||o.status!==b.from||o.mode!=="demo") fail("order_changed",409);
    const action=b.action;
    let note=text(b.reason,300),target=o.id;
    if(action==="paid"&&o.status==="pending"){
      o.paidAt=now();o.status="paid";note="Xác nhận thanh toán thử nghiệm";
    } else if(action==="cancelled"&&o.status==="pending"){
      o.status="cancelled";note=note||"Hủy đơn chờ thanh toán";
      const v=s.vouchers.find(v=>v.id===o.voucherId);
      if(v) v.used=Math.max(0,v.used-1);
    } else if(action==="completed"&&o.status==="paid"&&o.items.every(i=>i.kind!=="account"&&!i.held)){
      o.status="completed";note="Hoàn tất dịch vụ phần mềm";
    } else if(action==="deliver"&&["paid","completed"].includes(o.status)){
      fulfill(s,o);note="Giao tài khoản từ kho";
    } else if(action==="warranty"&&["completed","exchanged"].includes(o.status)&&delivered(s,o).length){
      o.status="warranty";note=reason(b);
    } else if(action==="exchange"&&["warranty","completed","exchanged"].includes(o.status)){
      note=reason(b);
      const old=delivered(s,o).find(a=>a.id===b.deliveryId);
      if(!old) fail("order_changed",409);
      const next=s.inventory.find(a=>a.sku===old.sku&&a.status==="Live");
      if(!next) fail("empty_stock",409);
      old.status="Die";
      Object.assign(next,{order:o.id,status:"Delivered",assigned:now()});
      target+=" · "+old.login+" → "+next.login;
      o.status="exchanged";
    } else if(action==="refund"&&purchased(o)){
      note=reason(b);
      wallet(s,o.account_id,o.total,"refund",note,actor,o.id);
      for(const a of delivered(s,o)) a.status="Die";
      o.status="refunded";
    } else fail("order_changed",409);
    if(["refunded","cancelled"].includes(o.status)){
      for(const a of s.inventory) if(a.order===o.id && a.status==="Reserved"){
        a.status="Live";delete a.order;
      }
    }
    o.updated_at=now();
    audit(s,actor,action,target,note);
  }
  function editUser(s,actor,b,people){
    const u=people.find(person=>person.id===b.id);
    if(!u) fail("user_missing",404);
    const profile=current(s,u.id),note=reason(b);
    let target=u.email;
    if(["deposit","credit","debit"].includes(b.action)){
      const delta=amount(b.amount,1)*(b.action==="debit"?-1:1);
      wallet(s,u.id,delta,b.action,note,actor);
      target+=" · "+delta+" xu";
    } else {
      if(u.id===actor.id||u.root) fail("protected",403);
      if(b.action==="ban"||b.action==="unban"){
        profile.banned=b.action==="ban";
      } else if(b.action==="role"){
        if(b.role==="Admin") fail("forbidden",403);
        if(!["User","CTV"].includes(b.role)) fail("input");
        profile.role=b.role;
        profile.discount=amount(b.discount,0,100);
        target+=" · "+b.role+" · "+profile.discount+"%";
      } else fail("invalid_action");
    }
    audit(s,actor,b.action,target,note);
  }
  function settings(s,actor,b){
    const action=b.action;
    if(action==="payment"){
      const bank=text(b.bank,24).toUpperCase(),number=text(b.number,32),holder=text(b.holder,100),prefix=text(b.prefix,18).toUpperCase();
      const secret=text(b.secret,256)||s.payment.secret||"";
      if(!/^[A-Z0-9_-]{2,24}$/.test(bank)||!/^[0-9]{4,32}$/.test(number)||!holder||
        !/^[A-Z0-9]{1,18}$/.test(prefix)||secret.length<16) fail("payment_input");
      s.payment={bank,number,holder,prefix,secret};
      audit(s,actor,action,"VietQR · "+bank+" · ••••"+number.slice(-4),reason(b));
    } else if(action==="appearance"){
      const config={name:text(b.name,60,true),marquee:text(b.marquee,240),popup:b.popup===true,notice:text(b.notice,1200,b.popup===true)};
      for(const field of ["logo","banner","zalo","telegram","facebook"]){
        const url=text(b[field],800);
        if(url){
          let value;
          try{value=new URL(url);}catch{fail("https");}
          if(value.protocol!=="https:"||value.username||value.password) fail("https");
        }
        config[field]=url;
      }
      s.appearance=config;
      audit(s,actor,action,config.name,"Cập nhật giao diện và thông báo");
    } else if(["voucher","deleteVoucher"].includes(action)){
      const prior=s.vouchers.find(v=>v.id===b.id);
      if(b.id&&!prior) fail("voucher_invalid",409);
      if(action==="deleteVoucher"){
        if(!prior) fail("input");
        s.vouchers=s.vouchers.filter(v=>v!==prior);
        audit(s,actor,action,prior.code,reason(b));
        return;
      }
      const code=text(b.code,40,true).toUpperCase();
      if(!/^[A-Z0-9_-]{2,40}$/.test(code)||!["percent","fixed"].includes(b.kind)||
        !/^\d{4}-\d\d-\d\d$/.test(b.expiry)||!Number.isFinite(Date.parse(b.expiry))||
        new Date(b.expiry).toISOString().slice(0,10)!==b.expiry) fail("voucher_input");
      if(s.vouchers.some(v=>v.code===code&&v!==prior)) fail("voucher_duplicate",409);
      const item={id:prior?.id||uid(),code,kind:b.kind,value:amount(b.value,1,b.kind==="percent"?100:9999999999),
        minimum:amount(b.minimum),limit:amount(b.limit,Math.max(1,prior?.used||0),10000000),
        used:prior?.used||0,expiry:b.expiry,enabled:b.enabled===true};
      if(prior) Object.assign(prior,item);
      else s.vouchers.unshift(item);
      audit(s,actor,action,code,prior?"Chỉnh sửa mã giảm giá":"Tạo mã giảm giá");
    } else fail("invalid_action");
  }
  function importStock(s,actor,b,items){
    if(["archive","restore"].includes(b.action)){
      const account=s.inventory.find(a=>a.id===b.id);
      if(!account) fail("stock_changed",409);
      if(b.action==="archive"&&["Live","Die"].includes(account.status)){
        account.previousStatus=account.status;
        account.status="Deleted";
        account.deletedAt=now();
      }else if(b.action==="restore"&&account.status==="Deleted"&&["Live","Die"].includes(account.previousStatus)){
        account.status=account.previousStatus;
        delete account.previousStatus;
        delete account.deletedAt;
      }else fail("stock_changed",409);
      audit(s,actor,b.action,account.title+" · "+account.login,reason(b));
      return;
    }
    if(b.action&&b.action!=="import") fail("invalid_action");
    const type=types(s,items).find(t=>t.id===b.sku);
    if(!type) fail("invalid_plan");
    const list=text(b.lines,12000,true).split(/\r?\n/).filter(x=>x.trim());
    if(!list.length||list.length>100) fail("stock_input");
    for(const line of list){
      const cut=line.indexOf("|"), login=line.slice(0,cut).trim(), password=line.slice(cut+1);
      if(cut<=0||!login||login.length>254||!password.trim()||password.length>400) fail("stock_input");
      if(s.inventory.some(a=>a.login.toLowerCase()===login.toLowerCase())) fail("duplicate_stock",409);
      s.inventory.push({id:uid(),sku:type.id,title:type.title,login,password,status:"Live",created_at:now()});
    }
    audit(s,actor,"import",type.title,"Nhập "+list.length+" tài khoản");
  }
  async function management(req,route,actor){
    const s=await read();
    checkAdmin(s,actor);
    const params=Object.fromEntries(new URL(req.url).searchParams);
    const respond=data=>json({version:s.version,...data});
    if(req.method==="GET" || (req.method==="POST"&&route==="search")){
      if(route==="settings"){
        const {secret,...payment}=s.payment;
        return respond({payment,hasSecret:!!secret,appearance:s.appearance,vouchers:s.vouchers});
      }
      if(route==="logs") return respond(pages(s.logs,params.page,30));
      if(route==="inventory"){
        const items=(await stock.products()).items;
        return respond({types:types(s,items),...pages(s.inventory.slice().reverse()
          .filter(a=>(!params.sku||a.sku===params.sku)&&(params.status?a.status===params.status:a.status!=="Deleted"))
          .map(({password,...info})=>info),params.page)});
      }
      const users=await profiles(s);
      if(route==="dashboard"){
        const inventory=types(s,(await stock.products()).items);
        return respond(dashboard(s,users,inventory,params.days==="30"?30:7));
      }
      if(route==="orders"||route==="search") return respond(orderList(s,users,req.method==="POST"?await readJSON(req):params));
      if(route==="members"){
        const q=text(params.q,255).toLowerCase();
        if(params.id){
          const user=users.find(u=>u.id===params.id);
          if(!user) fail("user_missing",404);
          return respond({user,wallet:s.wallet.filter(r=>r.userId===user.id),
            orders:userOrders(s,user.id).map(o=>orderInfo(s,o))});
        }
        return respond({self:actor.id,root:isRoot(actor),...pages(users.filter(u=>
          (!q||[u.name,u.email].some(piece=>piece?.toLowerCase().includes(q)))&&
          (!params.role||u.role===params.role)&&(!params.state||(u.banned?"blocked":"active")===params.state)),params.page)});
      }
      fail("not_found",404);
    }
    if(req.method!=="POST") fail("method",405);
    const b=await readJSON(req);
    if(route==="supplier-import"){
      const batch=await stock.fetchSupplierImportBatch(b);
      let merged;
      if(batch.fetched.length){
        const apply=async()=>{
          cache=null;
          const {state}=await (cache??=load());
          checkAdmin(state,actor);
          const currentListings=state.listings?state.listings.map(r=>({...r})):await stock.listingRows();
          const outcome=stock.mergeSupplierImport(currentListings,batch.fetched,batch.options);
          if(!outcome.createdPlans) return outcome;
          return transaction(d=>{
            checkAdmin(d,actor);
            d.listings=outcome.records;
            d.catalogVersion=(d.catalogVersion||0)+1;
            d.version++;
            const note=`Tạo ${outcome.createdProducts} sản phẩm · ${outcome.createdPlans} gói · Bỏ qua ${outcome.skippedExisting} đã có`+
              (outcome.skippedMissingPrice?` · ${outcome.skippedMissingPrice} thiếu giá`:"")+
              (batch.errors.length?` · ${batch.errors.length} lỗi`:"");
            audit(d,actor,"supplier_import","RoboticVN",note);
            return outcome;
          });
        };
        try{
          merged=await apply();
        }catch(err){
          if(err.message==="write_conflict") merged=await apply();
          else throw err;
        }
      }else{
        merged={createdProducts:0,createdPlans:0,skippedExisting:0,skippedMissingPrice:0,skippedEmpty:0,
          missingPrices:[],categoryCounts:{},categorySources:{supplier:0,inferred:0,fallback:0}};
      }
      const {records:_records,...summary}=merged;
      const latest=await read();
      return json({
        ...summary,
        version:latest.catalogVersion||0,
        processed:batch.processed,
        total:batch.total,
        nextOffset:batch.nextOffset,
        remainingIds:batch.remainingIds,
        done:batch.done,
        rateLimited:batch.rateLimited,
        pausedByTime:batch.pausedByTime,
        retryAfter:batch.retryAfter,
        errors:batch.errors,
        ...(batch.fatalError&&{fatalError:batch.fatalError.message})
      });
    }
    if(route==="products"){
      if((b.version??0)!==(s.catalogVersion||0)) fail("product_conflict",409);
      const {records,target,note,...saved}=await stock.editPlans(b);
      await transaction(d=>{
        d.listings=records;
        d.catalogVersion=(d.catalogVersion||0)+1;
        d.version++;
        const names=new Map(records.map(r=>[sku(r.product_id,r.months),r.name+" · "+r.planName]));
        for(const a of d.inventory) if(names.has(a.sku)&&a.status!=="Delivered") a.title=names.get(a.sku);
        audit(d,actor,"product",target,note);
      });
      return json({...saved,version:s.catalogVersion});
    }
    if(route==="reveal"){
      const result=await transaction(d=>{
        const key=b.kind==="secret";
        const result=key?{secret:d.payment.secret||""}:reveal(d,b.id,b.deliveryId);
        audit(d,actor,key?"secret":"reveal",key?"Webhook":b.id,key?"Xem khóa webhook":"Xem thông tin bàn giao");
        return result;
      });
      return json(result);
    }
    const users=route==="members"?await profiles(s):null;
    const items=route==="inventory"?(await stock.products()).items:null;
    await transaction(d=>{
      checkAdmin(d,actor);
      if(d.version!==b.version) fail("write_conflict",409);
      switch(route){
        case "members":editUser(d,actor,b,users);break;
        case "orders":changeOrder(d,actor,b);break;
        case "settings":settings(d,actor,b);break;
        case "inventory":importStock(d,actor,b,items);break;
        default:fail("not_found",404);
      }
      d.version++;
    });
    return respond({saved:true});
  }
  return {read,active,summary,admin,checkAdmin,customer,management,stockCounts,
    count:(s,id)=>(s.carts[id]||[]).reduce((n,c)=>n+c.quantity,0)};
}
