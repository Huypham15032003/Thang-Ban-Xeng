import bcrypt from "./vendor/bcryptjs-3.0.3.js";
import { catalog, maxQuantity } from "../web/assets/js/catalog.js";
import { inventory } from "./inventory.js";
import { operations } from "./operations.js";
import { transferConfig, verifySePay, sePayTransfer } from "./sepay.js";

// Sites authenticates the visitor before this Worker. A store grant cannot
// be used without that same platform identity, even on a shared computer.
const assets = /*__FILES__*/{};
const grants = "__Host-diemanh";
const challenges = "__Host-da-google";
const maxChallenges = 8;
const grantSeconds = 7 * 24 * 60 * 60;
const challengeSeconds = 600;
const encoder = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);

class Problem extends Error {
  constructor(code, status = 400) { super(code); this.status = status; }
}
function fail(code, status) { throw new Problem(code,status); }
function json(data, cookies = [], status = 200) {
  const headers = new Headers({
    "Cache-Control":"private, no-store",
    "Content-Type":"application/json; charset=utf-8",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"same-origin"
  });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(JSON.stringify(data), {status,headers});
}
function cookie(name, value="", ttl=0) {
  return name+"="+value+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+ttl;
}
function readCookie(request, name) {
  return (request.headers.get("Cookie") || "").split(";").map(s=>s.trim())
    .find(s=>s.startsWith(name+"="))?.slice(name.length+1) || "";
}
// Separate short-lived cookies keep simultaneous Google buttons from
// invalidating each other. Accept the original name until it expires.
const challengeName=binding=>challenges+"-"+binding.slice(0,16);
function pendingChallenges(request) {
  return (request.headers.get("Cookie") || "").split(";")
    .map(pair=>pair.trim().split("="))
    .filter(([name,value])=>/^[a-f0-9]{64}$/.test(value) && (name===challenges || name===challengeName(value)));
}
function randomKey() {
  return crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","");
}
async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
function clientID(env) {
  const id = env.GOOGLE_CLIENT_ID?.trim();
  return /^\d+(?:-[a-z0-9_-]+)?\.apps\.googleusercontent\.com$/i.test(id || "") ? id : null;
}
function visitor(req) {
  const id = req.headers.get("oai-authenticated-user-id");
  const email = req.headers.get("oai-authenticated-user-email");
  if (!id || !email) fail("site_auth",401);
  return {id};
}
function isOwner(req,env) {
  return !!env.SHOP_ADMIN_SITE_USER && !!env.SHOP_ADMIN_EMAIL?.trim() &&
    req.headers.get("oai-authenticated-user-id")===env.SHOP_ADMIN_SITE_USER &&
    req.headers.get("oai-authenticated-user-email")?.toLowerCase()===env.SHOP_ADMIN_EMAIL.trim().toLowerCase();
}
// The Sites owner and a verified Google shop session are both required.
function isAdmin(req,env,account) {
  return isOwner(req,env) && !!env.SHOP_ADMIN_GOOGLE_EMAIL?.trim() &&
    account?.provider==="google" &&
    account.email.trim().toLowerCase()===env.SHOP_ADMIN_GOOGLE_EMAIL.trim().toLowerCase();
}
async function session(sql,grant,userId) {
  return grant ? sql(
    "SELECT a.id,a.email,a.display_name,CASE WHEN a.password_hash IS NOT NULL THEN 'password' ELSE a.provider END AS provider, "+
    "(SELECT COALESCE(SUM(quantity),0) FROM shop_cart_items WHERE account_id=a.id) AS cart_count "+
    "FROM shop_access s JOIN shop_accounts a ON a.id=s.account_id WHERE s.digest=? AND a.site_user=? AND s.expires_at>?",
    grant,userId,now()
  ).first() : null;
}
function profile(row) {
  return row ? {name:row.display_name, email:row.email, provider:row.provider} : null;
}
async function readJSON(req) {
  if (req.headers.get("Origin")!==new URL(req.url).origin ||
      (req.headers.has("Sec-Fetch-Site") && req.headers.get("Sec-Fetch-Site")!=="same-origin"))
    fail("origin",403);
  return parseObject(await readBody(req));
}
async function readBody(req) {
  if (req.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") fail("json",415);
  if (!req.body || Number(req.headers.get("Content-Length"))>16384) fail("body");
  const reader=req.body.getReader();
  const bytes=new Uint8Array(16384);
  let length=0;
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    length+=value.length;
    if (length>16384) { await reader.cancel(); fail("body",413); }
    bytes.set(value,length-value.length);
  }
  return bytes.subarray(0,length);
}
function parseObject(bytes) {
  try {
    const obj=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if (obj && typeof obj==="object" && !Array.isArray(obj)) return obj;
  } catch { /* Invalid request */ }
  fail("body");
}

// Only accept Google's fixed JWKS endpoint and RS256. Never trust a key URL
// or algorithm supplied by the credential. Honor the provider's rotation TTL.
let certs;
async function googleKey(kid=null) {
  const lookup=()=>certs?.keys.find(k=>kid===null || k.kid===kid);
  if (!certs || certs.until<=now() || (!lookup() && now()-certs.fetched>60)) {
    let stage="fetch";
    try {
      // Older Workers reject redirect: "error" before issuing the request.
      // A manual request never follows redirects. Only accept a direct 200.
      const res=await fetch("https://www.googleapis.com/oauth2/v3/certs",{
        redirect:"manual",signal:AbortSignal.timeout(6500),headers:{Accept:"application/json"}
      });
      stage="http_"+res.status;
      if (res.status!==200) fail("google_unavailable",503);
      stage="parse";
      const jwks=await res.json();
      const keys=jwks.keys.filter(k=>typeof k.kid==="string" && k.kid && k.kty==="RSA" && k.alg==="RS256" && k.use==="sig" && k.n && k.e);
      if (!keys.length) fail("google_unavailable",503);
      const maxAge=Number(res.headers.get("cache-control")?.match(/max-age=(\d+)/i)?.[1] || 300);
      const ttl=Math.max(0,maxAge-Number(res.headers.get("Age")||0));
      certs={keys,fetched:now(),until:now()+Math.min(ttl,86400)};
    } catch {
      console.error("Google JWKS unavailable at "+stage);
      fail("google_unavailable",503);
    }
  }
  const key=lookup();
  if (!key) fail("invalid_google",401);
  try {
    return await crypto.subtle.importKey("jwk",key,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  } catch {
    console.error("Google JWKS import failed");
    fail("google_unavailable",503);
  }
}
function jwtBytes(s) {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) fail("invalid_google",401);
  return Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")), c=>c.charCodeAt(0));
}
async function verifyGoogle(jwt,id,nonce) {
  try {
    if (typeof jwt!=="string" || jwt.length>12288) fail("invalid_google",401);
    const parts=jwt.split(".");
    if (parts.length!==3) fail("invalid_google",401);
    const [head,body,sig]=parts;
    const decode=s=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(jwtBytes(s)));
    const meta=decode(head);
    if (meta.alg!=="RS256" || typeof meta.kid!=="string" || !meta.kid || meta.crit) fail("invalid_google",401);
    const ok=await crypto.subtle.verify("RSASSA-PKCS1-v1_5",await googleKey(meta.kid),jwtBytes(sig),encoder.encode(head+"."+body));
    if (!ok) fail("invalid_google",401);
    const claims=decode(body);
    const t=now();
    if (!["https://accounts.google.com","accounts.google.com"].includes(claims.iss) ||
        claims.aud!==id || (claims.azp!==undefined && claims.azp!==id) ||
        !Number.isSafeInteger(claims.exp) || claims.exp<=t ||
        !Number.isSafeInteger(claims.iat) || claims.iat>t+60 || claims.iat<t-challengeSeconds-60 ||
        (claims.nbf!==undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf>t)) ||
        claims.nonce!==nonce || claims.email_verified!==true ||
        typeof claims.email!=="string" || !claims.email.includes("@") || claims.email.length>320 ||
        typeof claims.sub!=="string" || !claims.sub || claims.sub.length>255) fail("invalid_google",401);
    const name=typeof claims.name==="string" ? claims.name.trim().slice(0,96) : "";
    return {subject:claims.sub, email:claims.email, name:name || claims.email.split("@")[0]};
  } catch (error) {
    if (error instanceof Problem) throw error;
    fail("invalid_google",401);
  }
}

// Local credentials are scoped to the trusted Site visitor. Neither a matching
// email nor a caller-provided ID can claim an existing Google or ChatGPT profile.
async function passwordProfile(sql,user,body) {
  const {mode,password}=body;
  if (!["register","login"].includes(mode)) fail("mode");
  const email=typeof body.email==="string" ? body.email.trim().toLowerCase() : "";
  if (email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("email");
  if (typeof password!=="string" || [...password].length<8 || !password.trim()) fail("password_length");
  if (bcrypt.truncates(password)) fail("password_bytes");

  // Reserve a slot atomically before bcrypt, including for unknown accounts.
  const slot=await sql(
    "INSERT INTO shop_password_attempts(site_user,window_start,attempts) VALUES(?,?,1) "+
    "ON CONFLICT(site_user) DO UPDATE SET "+
    "attempts=CASE WHEN window_start<=excluded.window_start-600 THEN 1 ELSE attempts+1 END, "+
    "window_start=CASE WHEN window_start<=excluded.window_start-600 THEN excluded.window_start ELSE window_start END "+
    "WHERE attempts<10 OR window_start<=excluded.window_start-600 RETURNING attempts",
    user.id,now()
  ).first();
  if (!slot) fail("too_many",429);
  const rounds=12;
  if (mode==="register") {
    const id=crypto.randomUUID();
    const name=email.split("@")[0].slice(0,96);
    const hash=await bcrypt.hash(password,rounds);
    const result=await sql(
      "INSERT INTO shop_accounts(id,site_user,provider,subject,email,display_name,created_at,password_hash) "+
      "VALUES(?,?,'site',?,?,?,?,?) ON CONFLICT DO NOTHING",
      id,user.id,"password:"+id,email,name,now(),hash
    ).run();
    if (result.meta.changes!==1) fail("registered",409);
    return {id,email,display_name:name,provider:"password"};
  }
  const row=await sql(
    "SELECT id,email,display_name,password_hash FROM shop_accounts WHERE site_user=? AND email=? COLLATE NOCASE AND provider='site' AND password_hash IS NOT NULL",
    user.id,email
  ).first();
  if (!row) {
    await bcrypt.hash(password,rounds);
    fail("credentials",401);
  }
  if (!await bcrypt.compare(password,row.password_hash)) fail("credentials",401);
  return {id:row.id,email:row.email,display_name:row.display_name,provider:"password"};
}

async function handleCart(req,sql,accountId,stock) {
  if (!accountId) fail("login_required",401);
  if (req.method==="POST") {
    const {scope,action,productId,months}=await readJSON(req);
    // An old tab must not change a different shopper's cart after a login switch.
    // The authenticated account, never the value in the request, owns every row.
    if (scope!==accountId) fail("account_changed",409);
    if (typeof productId!=="string" || !Number.isSafeInteger(months) ||
        !(Object.hasOwn(catalog,productId) ? catalog[productId].terms.includes(months) :
          /^account-[0-9a-f-]{36}$/.test(productId) && months===1)) fail("invalid_plan");
    const key=[accountId,productId,months];
    if (action==="add") {
      const entries=await cartEntries(sql,accountId);
      const state=await stock.cartState([...entries,{product_id:productId,months,quantity:0}]);
      const plan=state.resolve(productId,months);
      if (!plan.canAdd) fail(plan.info.quantity===null ? "stock_unavailable":"stock_limit",409);
      // Two tabs can add different listings backed by the same stock at once.
      // Check the shared quantity again inside the single atomic insert.
      const result=await sql(
        "INSERT INTO shop_cart_items(account_id,product_id,months,quantity) SELECT ?,?,?,1 "+
        "WHERE (SELECT COALESCE(SUM(revision),0) FROM shop_products)=? "+
        "AND (SELECT COALESCE(SUM(c.quantity),0) FROM shop_cart_items c "+
        "JOIN shop_products p USING(product_id,months) WHERE c.account_id=? "+
        "AND p.supplier_id=? AND p.variant_id=?)<? "+
        "ON CONFLICT(account_id,product_id,months) DO UPDATE SET quantity=quantity+1 WHERE quantity<?",
        ...key,state.version,accountId,plan.row?.supplier_id??null,plan.row?.variant_id??null,
        plan.info.quantity??maxQuantity,maxQuantity
      ).run();
      if (!result.meta.changes) fail(plan.linked && plan.info.quantity<=maxQuantity?"stock_limit":"cart_limit",409);
    } else if (action==="decrease") {
      await sql("UPDATE shop_cart_items SET quantity=quantity-1 WHERE account_id=? AND product_id=? AND months=? AND quantity>1",...key).run();
    } else if (action==="remove") {
      await sql("DELETE FROM shop_cart_items WHERE account_id=? AND product_id=? AND months=?",...key).run();
    } else fail("invalid_action");
  } else if (req.method!=="GET") fail("method",405);

  return json(await readCart(sql,accountId,stock));
}

const defaultPrices=Object.fromEntries(Object.entries(catalog).map(([id,product])=>
  [id,Object.fromEntries(product.terms.map(months=>[months,product.monthlyPrice*months]))]));
const initialPrices={version:0,created_at:null,prices:defaultPrices};
function decodePriceBook(raw) {
  let prices;
  try { prices=JSON.parse(raw); } catch { fail("store_unavailable",503); }
  if(!prices || typeof prices!=="object" || Array.isArray(prices)) fail("store_unavailable",503);
  for(const [id,product] of Object.entries(catalog)){
    const entry=prices[id];
    if(entry===undefined){
      prices[id]={...defaultPrices[id]};
      continue;
    }
    if(!entry || typeof entry!=="object" || Array.isArray(entry))
      fail("store_unavailable",503);
    prices[id]={...defaultPrices[id],...entry};
    if(product.terms.some(term=>!Number.isSafeInteger(prices[id][term]) ||
      prices[id][term]<1 || prices[id][term]>9999999999)) fail("store_unavailable",503);
  }
  return prices;
}
const priceVersion=row=>row ? {...row,prices:decodePriceBook(row.prices)} : initialPrices;

async function currentPrices(sql) {
  return priceVersion(await sql("SELECT * FROM shop_price_versions ORDER BY version DESC LIMIT 1").first());
}

async function handlePrices(req,sql) {
  if (req.method==="POST") {
    const {productId,version,prices}=await readJSON(req);
    if (typeof productId!=="string" || !Object.hasOwn(catalog,productId)) fail("invalid_plan");
    const {terms}=catalog[productId];
    if (!prices || typeof prices!=="object" || Array.isArray(prices) || Object.keys(prices).length!==terms.length ||
        !terms.every(term=>Number.isSafeInteger(prices[term]) && prices[term]>0 && prices[term]<=9999999999))
      fail("invalid_price");
    const current=await currentPrices(sql);
    if (current.version!==version) fail("price_conflict",409);
    if (terms.some(term=>current.prices[productId][term]!==prices[term])) {
      const book={...current.prices,[productId]:prices};
      // Compare and insert in a single statement so a stale admin tab cannot overwrite newer edits.
      const saved=await sql(`INSERT INTO shop_price_versions(prices,created_at)
        SELECT ?,? WHERE (SELECT COALESCE(MAX(version),0) FROM shop_price_versions)=?`,
        JSON.stringify(book),now(),version).run();
      if (!saved.meta.changes) fail("price_conflict",409);
    }
  } else if (req.method!=="GET") fail("method",405);
  const {results}=await sql("SELECT * FROM shop_price_versions ORDER BY version DESC LIMIT 6").all();
  const revisions=results.map(priceVersion);
  revisions.push(initialPrices);
  return json({current:revisions[0],history:revisions.slice(1)});
}

async function cartEntries(sql,accountId) {
  const {results}=await sql(
    "SELECT product_id,months,quantity FROM shop_cart_items WHERE account_id=? ORDER BY product_id,months",
    accountId
  ).all();
  return results;
}
async function readCart(sql,accountId,stock,force=false,entries) {
  const book=await currentPrices(sql);
  const results=entries??await cartEntries(sql,accountId);
  const state=await stock.cartState(results,force);
  const limits=[];
  const items=results.map(({product_id:productId,months,quantity})=>{
    const plan=state.resolve(productId,months);
    limits.push({canAdd:plan.canAdd,allowed:plan.allowed,quantity:plan.info.quantity});
    const price=plan.builtin&&!plan.row?.groupId ? book.prices[productId][months] : plan.row.price;
    return {productId,months,quantity,price,total:price*quantity,
      ...(plan.row && {revision:plan.row.revision}),
      ...(!plan.builtin && {name:plan.row.name,kind:"account"}),
      ...(plan.row?.groupId && {name:plan.row.name,planName:plan.row.planName,groupId:plan.row.groupId})};
  });
  return {scope:accountId,priceVersion:book.version,productVersion:state.version,limits,
    canCheckout:limits.every(limit=>limit.allowed),items,count:items.reduce((n,item)=>n+item.quantity,0),
    subtotal:items.reduce((n,item)=>n+item.total,0)};
}

const orderFields="o.id,o.recipient,o.items,o.total,o.mode,o.status,o.created_at,o.updated_at";
function decodeOrderItems(raw) {
  let items;
  try { items=JSON.parse(raw); } catch { fail("store_unavailable",503); }
  if(!Array.isArray(items) || items.some(item=>!item || typeof item!=="object" || Array.isArray(item)))
    fail("store_unavailable",503);
  return items;
}
const orderView=row=>({...row,items:decodeOrderItems(row.items)});
const transitions={pending:["paid","cancelled"],paid:["completed"],completed:[],cancelled:[]};

async function listOrders(req,sql,accountId) {
  const admin=accountId===null;
  const params=new URL(req.url).searchParams;
  const page=Number(params.get("page") || 1);
  if (!Number.isInteger(page) || page<1 || page>1000000) fail("page");
  const pageSize=admin?15:8;
  const filters=[], values=[];
  let stats;
  if (admin) {
    const status=params.get("status");
    const search=params.get("q")?.trim();
    if (status) {
      if (!Object.hasOwn(transitions,status)) fail("status");
      filters.push("o.status=?");
      values.push(status);
    }
    if (search) {
      if (search.length>254) fail("query");
      filters.push("(instr(lower(o.id),?) OR instr(lower(o.recipient),?) OR instr(lower(a.email),?))");
      values.push(...Array(3).fill(search.toLowerCase()));
    }
    const groups=await sql("SELECT status,COUNT(*) AS count FROM shop_orders GROUP BY status").all();
    stats={total:0,pending:0,paid:0,completed:0,cancelled:0};
    for (const row of groups.results) {
      stats[row.status]=row.count;
      stats.total+=row.count;
    }
  } else {
    filters.push("o.account_id=?");
    values.push(accountId);
  }
  const rows=await sql(
    "SELECT "+orderFields+(admin?",a.email AS customer":"")+" FROM shop_orders o "+
    (admin?"JOIN shop_accounts a ON a.id=o.account_id ":"")+
    (filters.length?"WHERE "+filters.join(" AND "):"")+
    " ORDER BY o.created_at DESC,o.id DESC LIMIT ? OFFSET ?",...values,pageSize+1,(page-1)*pageSize
  ).all();
  return json({orders:rows.results.slice(0,pageSize).map(orderView),page,more:rows.results.length>pageSize,stats});
}

async function handleOrders(req,db,sql,accountId,stock) {
  if (req.method==="GET") {
    const code=new URL(req.url).searchParams.get("order");
    if (!code) return listOrders(req,sql,accountId);
    const order=await sql("SELECT "+orderFields+" FROM shop_orders o WHERE o.id=? AND o.account_id=?",code,accountId).first();
    if (!order) fail("order_missing",404);
    return json({order:orderView(order)});
  }
  if (req.method!=="POST") fail("method",405);
  const {scope,requestId,recipient,quote}=await readJSON(req);
  if (scope!==accountId) fail("account_changed",409);
  if (typeof requestId!=="string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestId)) fail("request_id");
  if (typeof recipient!=="string" || recipient.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) fail("email");
  const findOrder=()=>sql("SELECT "+orderFields+" FROM shop_orders o WHERE o.account_id=? AND o.request_id=?",accountId,requestId).first();
  const previous=await findOrder();
  if (previous) return json({order:orderView(previous)});
  const cart=await readCart(sql,accountId,stock,true);
  if (!cart.canCheckout) fail("stock_changed",409);
  if (!cart.count || quote!==JSON.stringify(cart.items)) fail("cart_changed",409);

  // Freeze names and amounts from the server's own catalog. Guard the insert
  // against a concurrent cart change and clear only the winning order's items.
  const items=cart.items.map(item=>({...item,name:item.name||catalog[item.productId].name}));
  const keys=cart.items.map(item=>[item.productId,item.months,item.quantity]);
  const id="DA-"+crypto.randomUUID().replaceAll("-","").slice(0,12).toUpperCase();
  const time=now();
  await db.batch([
    sql(`INSERT INTO shop_orders(id,account_id,request_id,recipient,items,total,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?
        WHERE (SELECT json_group_array(json_array(product_id,months,quantity))
          FROM (SELECT product_id,months,quantity FROM shop_cart_items
                WHERE account_id=? ORDER BY product_id,months))=?
        AND (SELECT COALESCE(MAX(version),0) FROM shop_price_versions)=?
        AND (SELECT COALESCE(SUM(revision),0) FROM shop_products)=?
        ON CONFLICT(account_id,request_id) DO NOTHING`,
      id,accountId,requestId,recipient,JSON.stringify(items),cart.subtotal,time,time,accountId,JSON.stringify(keys),cart.priceVersion,cart.productVersion),
    sql(`DELETE FROM shop_cart_items WHERE account_id=?
        AND EXISTS(SELECT 1 FROM shop_orders WHERE id=? AND account_id=?)`,accountId,id,accountId)
  ]);
  const order=await findOrder();
  if (!order) fail("cart_changed",409);
  return json({order:orderView(order)});
}

async function handleAdmin(req,sql) {
  if (req.method==="GET") return listOrders(req,sql,null);
  if (req.method!=="POST") fail("method",405);
  const {id,from,status}=await readJSON(req);
  if (typeof id!=="string" || typeof from!=="string" || !Object.hasOwn(transitions,from) ||
      !transitions[from].includes(status)) fail("transition");
  // Demo transitions cannot affect a future real payment.
  const result=await sql("UPDATE shop_orders SET status=?,updated_at=? WHERE id=? AND status=? AND mode='demo'",
    status,now(),id,from).run();
  if (!result.meta.changes) fail("order_changed",409);
  return json({id,status});
}

function openShop(req,env,sql,stock){
  if(!env.BUCKET && !env.SHOP_OPERATIONS_KEY) return null;
  return operations({env,sql,now,fail,json,readJSON,catalog,maxQuantity,stock,transfer:transferConfig(env),
    isRoot:row=>row.site_user!==undefined
      ? row.site_user===env.SHOP_ADMIN_SITE_USER && row.provider==="google" &&
        row.email.toLowerCase()===env.SHOP_ADMIN_GOOGLE_EMAIL?.trim().toLowerCase()
      : isAdmin(req,env,row),
    cartView:(id,items,force)=>readCart(sql,id,stock,force,items)});
}
async function handleSePay(req,env){
  if(req.method!=="POST") fail("method",405);
  if(transferConfig(env).mode!=="vietqr" || !env.BUCKET || !env.SHOP_OPERATIONS_KEY)
    fail("payment_unavailable",503);
  const body=await readBody(req);
  if(!await verifySePay(req.headers,body,env.SEPAY_WEBHOOK_SECRET,now())) fail("signature",401);
  const transfer=sePayTransfer(parseObject(body));
  if(transfer){
    const shop=openShop(req,env,(query,...params)=>env.DB.prepare(query).bind(...params));
    await shop.settle(transfer);
  }
  // Acknowledgement of delivery, including unrelated deposits and previous deliveries.
  return json({success:true});
}
// The HTML entry and every admin endpoint resolve the same trusted session.
async function adminAccess(req,env,sql,shop,grant){
  const siteId=req.headers.get("oai-authenticated-user-id");
  if(!siteId||!req.headers.get("oai-authenticated-user-email")||!grant) return null;
  const row=await session(sql,grant,siteId);
  if(!row) return null;
  return (shop?shop.admin(await shop.read(),row):isAdmin(req,env,row))?row:null;
}
async function handleAccount(req,env,path) {
  const id=clientID(env);
  // A non-personal readiness check for the hosted verifier. Never issue a
  // challenge or a store grant to a caller without a platform identity.
  if (req.method==="GET" && path==="/api/account/google-status") {
    if (!id) fail("google_disabled",503);
    await googleKey();
    return json({available:true});
  }
  const user=visitor(req);
  const db=env.DB;
  const sql=(query,...params)=>db.prepare(query).bind(...params);
  const stock=inventory({env,sql,now,fail,catalog,currentPrices,
    localStock:env.BUCKET&&env.SHOP_OPERATIONS_KEY?()=>shop.stockCounts():null,
    readShop:env.BUCKET&&env.SHOP_OPERATIONS_KEY?()=>shop.read():null});
  const shop=openShop(req,env,sql,stock);
  if (path==="/api/account/prices" && req.method==="GET"){
    if(!shop) return json(await currentPrices(sql));
    const prices={};
    for(const row of await stock.listingRows()) if(row.visible && Object.hasOwn(catalog,row.product_id))
      (prices[row.product_id]??={})[row.months]=row.price;
    return json({version:(await shop.read()).catalogVersion||0,prices});
  }
  if(path==="/api/account/appearance"&&req.method==="GET") return json(shop?(await shop.read()).appearance:{});
  if (path==="/api/account/catalog" && req.method==="GET") {
    const groups=new URL(req.url).searchParams.getAll("group");
    if (groups.length>8 || groups.some(id=>!/^[a-zA-Z0-9_-]{1,128}$/.test(id))) fail("invalid_plan");
    return json(await stock.publicCatalog(groups));
  }
  const previous=readCookie(req,grants);
  const grant=previous ? await digest(previous) : "";
  if (path==="/api/account/admin" || path.startsWith("/api/account/admin/")) {
    const actor=await adminAccess(req,env,sql,shop,grant);
    if(!actor) fail("forbidden",403);
    if (path==="/api/account/admin/prices"){
      if(shop) fail("use_products",410);
      return handlePrices(req,sql);
    }
    if (path==="/api/account/admin/supplier") {
      if (req.method!=="GET") fail("method",405);
      return json(await stock.supplier(new URL(req.url).searchParams));
    }
    if (path==="/api/account/admin/supplier/import") {
      if (req.method!=="POST") fail("method",405);
      if (!shop) fail("store_unavailable",503);
      return shop.management(req,"supplier-import",actor);
    }
    if (path==="/api/account/admin/products") {
      if (req.method==="GET") return json(await stock.products(new URL(req.url).searchParams.has("refresh")));
      if (req.method==="POST") return shop?shop.management(req,"products",actor):json(await stock.save(await readJSON(req)));
      fail("method",405);
    }
    if(shop) return shop.management(req,path==="/api/account/admin"?"orders":path.slice("/api/account/admin/".length),actor);
    if (path!=="/api/account/admin") fail("not_found",404);
    return handleAdmin(req,sql);
  }
  const removeGrant=()=>sql("DELETE FROM shop_access WHERE digest = ? AND account_id IN (SELECT id FROM shop_accounts WHERE site_user = ?)",grant,user.id);

  if ((req.method==="GET" && path==="/api/account") || /^\/api\/account\/(cart|orders|wallet|delivery|quote)$/.test(path)) {
    const row=await session(sql,grant,user.id);
    if(shop&&path!=="/api/account"){
      if(!row) fail("login_required",401);
      return shop.customer(req,path.split("/").pop(),row);
    }
    if(shop&&row){
      const state=await shop.read();
      const info=shop.summary(state,row);
      if(info.banned) return json({account:null,banned:true,isAdmin:false,cart:null,googleEnabled:!!id});
      return json({account:{...profile(row),...info},isAdmin:shop.admin(state,row),
        googleEnabled:!!id,cart:{scope:row.id,count:shop.count(state,row.id)}});
    }
    if (path==="/api/account/cart") return handleCart(req,sql,row?.id,stock);
    if (path==="/api/account/wallet") fail("store_unavailable",503);
    if (path==="/api/account/orders") {
      if (!row) fail("login_required",401);
      if (req.method==="POST" && transferConfig(env).mode!=="demo") fail("payment_unavailable",503);
      return handleOrders(req,db,sql,row.id,stock);
    }
    return json({account:profile(row),isAdmin:isAdmin(req,env,row),
      googleEnabled:!!id,cart:row ? {scope:row.id,count:row.cart_count} : null});
  }
  if (req.method!=="POST") fail("method",405);
  const body=await readJSON(req);
  const pending=pendingChallenges(req);
  const clearCookies=(entries=pending)=>entries.map(([name])=>cookie(name));
  const removeChallenges=(entries=pending)=>sql(
    "DELETE FROM google_challenges WHERE site_user=? AND digest IN (SELECT value FROM json_each(?))",
    user.id,JSON.stringify(entries.map(([,binding])=>binding)));
  if (path==="/api/account/logout") {
    await db.batch([removeGrant(),removeChallenges()]);
    return json({account:null},[cookie(grants),...clearCookies()]);
  }
  if (path==="/api/account/challenge") {
    if (!id) fail("google_disabled",503);
    const nonce=randomKey();
    const binding=await digest(nonce);
    const expired=pending.slice(0,Math.max(0,pending.length+1-maxChallenges));
    await db.batch([
      ...(expired.length ? [removeChallenges(expired)] : []),
      sql("DELETE FROM google_challenges WHERE expires_at<=?",now()),
      sql("INSERT INTO google_challenges (digest,site_user,expires_at) VALUES (?,?,?)",binding,user.id,now()+challengeSeconds)
    ]);
    return json({clientId:id,nonce},[...clearCookies(expired),cookie(challengeName(binding),binding,challengeSeconds)]);
  }

  let account,created=false;
  if (path==="/api/account/google") {
    if (!id) fail("google_disabled",503);
    if (typeof body.nonce!=="string" || !/^[a-f0-9]{64}$/.test(body.nonce)) fail("challenge",401);
    const binding=await digest(body.nonce);
    if (!pending.some(([,value])=>value===binding)) fail("challenge",401);
    const valid=await sql("DELETE FROM google_challenges WHERE digest=? AND site_user=? AND expires_at>? RETURNING digest",binding,user.id,now()).first();
    if (!valid) fail("challenge",401);
    const ident=await verifyGoogle(body.credential,id,body.nonce);
    ({account,created}=await googleProfile(sql,user,ident));
  } else if (path==="/api/account/password") {
    account=await passwordProfile(sql,user,body);
    created=body.mode==="register";
  } else fail("not_found",404);

  if(shop) shop.active(await shop.read(),account.id);
  const key=randomKey();
  await db.batch([
    removeGrant(), removeChallenges(),
    ...(account.provider==="password" ? [sql("DELETE FROM shop_password_attempts WHERE site_user=?",user.id)] : []),
    sql("DELETE FROM shop_access WHERE expires_at<=?",now()),
    sql("INSERT INTO shop_access (digest,account_id,expires_at) VALUES (?,?,?)",await digest(key),account.id,now()+grantSeconds)
  ]);
  return json({account:profile(account),created},[cookie(grants,key,grantSeconds),...clearCookies()]);
}

async function googleProfile(sql,user,{subject,email,name}) {
  const result=await sql(
    "INSERT INTO shop_accounts (id,site_user,provider,subject,email,display_name,created_at) VALUES (?,?,'google',?,?,?,?) ON CONFLICT(provider,subject) DO NOTHING",
    crypto.randomUUID(),user.id,subject,email,name,now()
  ).run();
  const created=result.meta.changes===1;
  const account=await sql(
    "SELECT id,provider,email,display_name FROM shop_accounts WHERE provider='google' AND subject=? AND site_user=? AND password_hash IS NULL",
    subject,user.id
  ).first();
  if (!account) fail("unavailable",403);
  if (email!==account.email || name!==account.display_name)
    await sql("UPDATE shop_accounts SET email=?,display_name=? WHERE id=? AND site_user=?",email,name,account.id,user.id).run();
  return {account:{...account,email,display_name:name},created};
}

async function servePage(request,path,env) {
  if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405});
  const name=path==="/" ? "/index.html" : path.replace(/\/$/,"");
  const admin=name==="/admin" || name==="/admin.html";
  if (admin) {
    const token=readCookie(request,grants);
    const sql=(query,...values)=>env.DB.prepare(query).bind(...values);
    const actor=await adminAccess(request,env,sql,openShop(request,env,sql),token ? await digest(token) : "");
    if(!actor&&!isOwner(request,env)) return new Response("Trang dành cho quản trị viên.",{status:403,headers:{"Cache-Control":"private, no-store"}});
    if (!actor) return new Response(null,{status:302,headers:{
      "Cache-Control":"private, no-store","Location":"/account.html"
    }});
  }
  const file=assets[name] || assets[name+".html"];
  if (!Array.isArray(file)) return new Response("Không tìm thấy trang.",{status:404});
  const [type,tag,body]=file;
  const html=type.startsWith("text/html");
  const headers=new Headers({
    "Content-Type":type,
    "Cache-Control":html ? "private, no-cache" : "private, max-age=0, must-revalidate",
    "ETag":'"'+tag+'"',
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"strict-origin-when-cross-origin"
  });
  if (html) {
    if (admin || name==="/checkout" || name==="/checkout.html") headers.set("Cache-Control","private, no-store");
    headers.set("Cross-Origin-Opener-Policy","same-origin-allow-popups");
    headers.set("Content-Security-Policy",
      "default-src 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; "+
      "script-src 'self' https://accounts.google.com/gsi/client; "+
      "frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/; "+
      "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data:"+(admin?"":" https:")+"; font-src 'self' data:");
  }
  if (request.headers.get("If-None-Match")===headers.get("ETag")) return new Response(null,{status:304,headers});
  if (request.method==="HEAD") return new Response(null,{headers});
  const decoded=atob(body);
  const content=new Uint8Array(decoded.length);
  for (let i=0;i<decoded.length;i++) content[i]=decoded.charCodeAt(i);
  return new Response(content,{headers});
}

export default {
  async fetch(request,env) {
    const path=new URL(request.url).pathname;
    try {
      if (!path.startsWith("/api/")) return await servePage(request,path,env);
      if (path==="/api/webhooks/sepay") return await handleSePay(request,env);
      return await handleAccount(request,env,path);
    }
    catch (error) {
      if (error instanceof Problem) return json({error:error.message},[],error.status);
      // Never put credentials, cookies or personal fields in logs or errors.
      return json({error:"temporarily_unavailable"},[],503);
    }
  }
};
