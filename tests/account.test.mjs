import assert from "node:assert/strict";
import {test} from "node:test";
import {createHmac} from "node:crypto";
import {mkdtempSync,unlinkSync,rmdirSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {previewConfig} from "../scripts/preview-config.mjs";
import {localStore} from "../scripts/local-store.mjs";
import worker from "../worker/index.js";
import {loginDestination} from "../web/assets/js/account-routes.js";

const origin="https://shop.example";
const clientId="1000-test.apps.googleusercontent.com";
function fixture(t,DB=localStore()) {
  t.after(()=>DB.close());
  return async(path="",body,opts={})=>{
    const headers=new Headers({
      origin, "content-type":"application/json",
      "oai-authenticated-user-id":"visitor-a",
      "oai-authenticated-user-email":"customer@example.com",
      "oai-authenticated-user-full-name":encodeURIComponent("Khách thử"),
      "oai-authenticated-user-full-name-encoding":"percent-encoded-utf-8",
      cookie:opts.cookie||"", ...opts.headers
    });
    const request=new Request(origin+"/api/account"+path,{headers,method:body?"POST":"GET",body:JSON.stringify(body)});
    const response=await worker.fetch(request,{DB,GOOGLE_CLIENT_ID:clientId,...opts.env});
    const cookies=response.headers.getSetCookie();
    assert.equal(response.headers.get("cache-control"),"private, no-store");
    for (const cookie of cookies) assert.match(cookie,/^__Host-[\w-]+=.*; Path=\/; HttpOnly; Secure; SameSite=Lax;/);
    return {status:response.status,data:await response.json(),cookie:cookies.map(s=>s.split(";")[0]).join("; ")};
  };
}
test("Only the platform visitor can access a store account. Reject foreign POSTs and unconfigured Google.",async t=>{
  const api=fixture(t);
  assert.equal((await api("",undefined,{headers:{"oai-authenticated-user-id":""}})).status,401);
  assert.equal((await api("/password",{mode:"register"},{headers:{origin:"https://other.example"}})).status,403);
  assert.equal((await api("/password",{mode:"register"},{headers:{"content-type":"text/plain"}})).status,415);
  assert.equal((await api("/challenge",{},{env:{GOOGLE_CLIENT_ID:""}})).data.error,"google_disabled");
});
test("A platform session alone cannot register or log in to the shop",async t=>{
  const api=fixture(t);
  for (const mode of ["register","login"]) {
    const res=await api("/site",{mode});
    assert.equal(res.status,404);
    assert.equal(res.cookie,"");
  }
  assert.equal((await api()).data.account,null);
});

// Issue credentials solely for these isolated tests. No Google network calls or real accounts.
const alg={name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"};
const {privateKey,publicKey}=await crypto.subtle.generateKey({...alg,modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},false,["sign","verify"]);
const jwk={...await crypto.subtle.exportKey("jwk",publicKey),kid:"test",alg:"RS256",use:"sig"};
test("The Google readiness check rejects redirects and network errors, then imports a valid key in Workers",async t=>{
  const api=fixture(t);
  t.mock.method(console,"error",()=>{});
  const fetchStub=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:302,headers:{Location:"https://invalid.example"}}));
  assert.equal((await api("/google-status")).status,503);
  assert.equal(fetchStub.mock.calls[0].arguments[1].redirect,"manual");
  fetchStub.mock.mockImplementation(async()=>{throw new TypeError("connection failed");});
  assert.equal((await api("/google-status")).data.error,"google_unavailable");
  fetchStub.mock.mockImplementation(async()=>Response.json({keys:[jwk]}));
  const res=await api("/google-status");
  assert.equal(res.status,200);
  assert.deepEqual(res.data,{available:true});
  assert.equal(res.cookie,"");
  assert.equal((await api("/google-status")).status,200);
  assert.equal(fetchStub.mock.calls.length,3);
});
function googleFixture(t,db) {
  const api=fixture(t,db);
  t.mock.method(globalThis,"fetch",async endpoint=>{
    assert.equal(endpoint,"https://www.googleapis.com/oauth2/v3/certs");
    return Response.json({keys:[jwk]});
  });
  async function challenge(overrides={},options={}) {
    const challenge=await api("/challenge",{},options);
    const {nonce}=challenge.data;
    assert.equal(challenge.data.clientId,clientId);
    const now=Math.floor(Date.now()/1000);
    const payload={iss:"https://accounts.google.com",aud:clientId,sub:"test-1",name:"Test Google",
      email:"customer@example.com",email_verified:true,iat:now,exp:now+300,nonce,...overrides};
    const encode=obj=>Buffer.from(JSON.stringify(obj)).toString("base64url");
    const input=encode({alg:"RS256",kid:"test"})+"."+encode(payload);
    const sig=await crypto.subtle.sign(alg,privateKey,Buffer.from(input));
    return {cookie:challenge.cookie,body:{nonce,credential:input+"."+Buffer.from(sig).toString("base64url")}};
  }
  return {api,challenge};
}
test("Login tabs keep separate Google challenges until sign-in or logout clears the pending set",async t=>{
  const {api,challenge}=googleFixture(t);
  const first=await challenge();
  const second=await challenge({},first);
  assert.notEqual(first.cookie.split("=")[0],second.cookie.split("=")[0]);
  assert.equal((await api("/google",first.body,second)).data.error,"challenge");
  const cookies={cookie:first.cookie+"; "+second.cookie};
  assert.equal((await api("/google",first.body,cookies)).status,200);
  assert.equal((await api("/google",second.body,cookies)).data.error,"challenge");
  const a=await challenge(), b=await challenge({},a);
  const both={cookie:a.cookie+"; "+b.cookie};
  await api("/logout",{},both);
  for(const proof of [a,b]) assert.equal((await api("/google",proof.body,both)).data.error,"challenge");
});
test("Verified Google identity is created once. Replays fail and a matching email never links providers or subjects",async t=>{
  const {api,challenge}=googleFixture(t);
  const initial=await challenge();
  const first=await api("/google",initial.body,initial);
  assert.equal(first.status,200);
  assert.equal(first.data.created,true);
  assert.equal(first.data.account.provider,"google");
  assert.equal((await api("",undefined,first)).data.account.name,"Test Google");
  assert.equal((await api("/google",initial.body,initial)).data.error,"challenge");
  await api("/logout",{},first);
  assert.equal((await api("",undefined,first)).data.account,null);
  const second=await challenge({name:"Test 2"});
  const next=await api("/google",second.body,second);
  assert.equal(next.data.created,false);
  assert.equal(next.data.account.name,"Test 2");
  const third=await challenge({sub:"test-2"});
  assert.equal((await api("/google",third.body,third)).data.created,true);
});
test("Invalid Google identity, expired claims, wrong audience, wrong nonce, or a missing browser binding cannot create a profile",async t=>{
  const {api,challenge}=googleFixture(t);
  for (const bad of [{iss:"https://other.example"},{aud:"other"},{azp:"other"},{exp:1},{iat:1},{email_verified:false},{nonce:"unrelated"}]) {
    const attempt=await challenge(bad);
    assert.equal((await api("/google",attempt.body,attempt)).data.error,"invalid_google");
  }
  const attempt=await challenge();
  assert.equal((await api("/google",attempt.body)).data.error,"challenge");
  assert.equal((await api("/google",attempt.body,{cookie:attempt.cookie,headers:{"oai-authenticated-user-id":"visitor-b"}})).data.error,"challenge");
  attempt.body.credential=attempt.body.credential.split(".").slice(0,2).join(".")+".AAAA";
  assert.equal((await api("/google",attempt.body,attempt)).data.error,"invalid_google");
  const valid=await challenge();
  assert.equal((await api("/google",valid.body,valid)).data.created,true);
});

test("Password signup, duplicates, bad credentials, session lifetime and platform scope",async t=>{
  const db=localStore();
  const api=fixture(t,db);
  const password=crypto.randomUUID();
  const body={mode:"register",email:" Customer@EXAMPLE.com ",password};
  const signup=await api("/password",body);
  assert.equal(signup.status,200);
  assert.deepEqual(signup.data,{created:true,account:{name:"customer",email:"customer@example.com",provider:"password"}});
  const stored=await db.prepare("SELECT password_hash FROM shop_accounts WHERE site_user=?").bind("visitor-a").first();
  assert.match(stored.password_hash,/^\$2b\$12\$/);
  assert.notEqual(stored.password_hash,password);
  const account=await api("",undefined,signup);
  assert.deepEqual(account.data.account,signup.data.account);
  assert.equal((await api("/password",{...body,email:"customer@example.com",password:crypto.randomUUID()})).data.error,"registered");
  assert.equal((await api("/logout",{},signup)).status,200);
  assert.equal((await api("",undefined,signup)).data.account,null);

  const login={...body,mode:"login",email:"customer@example.com"};
  const other={headers:{"oai-authenticated-user-id":"visitor-b"}};
  assert.equal((await api("/password",login,other)).data.error,"credentials");
  assert.equal((await api("/password",{...login,password:crypto.randomUUID()})).data.error,"credentials");
  const result=await api("/password",login);
  assert.equal(result.data.created,false);
  assert.deepEqual(result.data.account,signup.data.account);
  assert.notEqual(result.cookie,signup.cookie);
  assert.equal((await api("",undefined,{...other,cookie:result.cookie})).data.account,null);
  const next=await api("/password",login,result);
  assert.equal(next.status,200);
  assert.notEqual(next.cookie,result.cookie);
  assert.equal((await api("",undefined,result)).data.account,null);
});
test("Reject invalid input, untrusted requests and excessive attempts before hashing",async t=>{
  const db=localStore();
  const api=fixture(t,db);
  const body={mode:"register",email:"someone@example.com",password:crypto.randomUUID()};
  for (const [bad,error] of [
    [{email:"invalid"},"email"],[{password:"  "},"password_length"],[{password:"✈".repeat(25)},"password_bytes"],
    [{password:["invalid"]},"password_length"],[{mode:"reset"},"mode"]
  ]) assert.equal((await api("/password",{...body,...bad})).data.error,error);
  assert.equal((await api("/password",body,{headers:{origin:"https://untrusted.example"}})).status,403);
  assert.equal((await api("/password",body,{headers:{"oai-authenticated-user-id":""}})).status,401);
  const ts=Math.floor(Date.now()/1000);
  await db.prepare("INSERT INTO shop_password_attempts VALUES(?,?,?)").bind("visitor-a",ts,10).run();
  assert.equal((await api("/password",body)).status,429);
  await db.prepare("UPDATE shop_password_attempts SET window_start=?").bind(ts-601).run();
  assert.equal((await api("/password",body)).status,200);
  assert.equal(await db.prepare("SELECT attempts FROM shop_password_attempts WHERE site_user=?").bind("visitor-a").first(),null);
});
test("Identical emails with password and Google keep independent profiles",async t=>{
  const {api,challenge}=googleFixture(t);
  const local=await api("/password",{mode:"register",email:"customer@example.com",password:crypto.randomUUID()});
  const token=await challenge();
  const federated=await api("/google",token.body,{cookie:local.cookie.split(";")[0]+"; "+token.cookie});
  assert.equal(federated.data.created,true);
  assert.equal(federated.data.account.provider,"google");
  assert.equal((await api("",undefined,local)).data.account,null);
  assert.equal((await api("",undefined,federated)).data.account.provider,"google");
});

test("Each signed-in shopper keeps a separate cart across logout, even with the same email",async t=>{
  const {api,challenge}=googleFixture(t);
  const login={mode:"login",email:"customer@example.com",password:crypto.randomUUID()};
  const add={action:"add",productId:"creative-cloud",months:3};
  for (const body of [undefined,add]) assert.equal((await api("/cart",body)).status,401);
  const local=await api("/password",{...login,mode:"register"});
  const {scope}= (await api("",undefined,local)).data.cart;
  assert.equal((await api("/cart",{...add,scope},local)).data.subtotal,1047000);
  const wrongVisitor={cookie:local.cookie,headers:{"oai-authenticated-user-id":"someone-else"}};
  for (const body of [undefined,{...add,scope}]) assert.equal((await api("/cart",body,wrongVisitor)).status,401);
  assert.equal((await api("/cart",{...add,scope},{cookie:local.cookie,headers:{origin:"https://other.example"}})).status,403);
  await api("/logout",{},local);
  assert.equal((await api("/cart",undefined,local)).status,401);
  assert.equal((await api("",undefined,local)).data.cart,null);

  const token=await challenge();
  const google=await api("/google",token.body,token);
  const empty=(await api("/cart",undefined,google)).data;
  assert.deepEqual(empty.items,[]);
  assert.equal((await api("/cart",{...add,scope,action:"remove"},google)).data.error,"account_changed");
  assert.equal((await api("/cart",{...add,months:12,scope:empty.scope},google)).data.subtotal,4188000);
  const next=await api("/password",login);
  const saved=(await api("/cart",undefined,next)).data;
  assert.equal(saved.count,1);
  assert.equal(saved.items[0].months,3);
  assert.equal((await api("/cart",{...add,scope,action:"remove"},next)).data.count,0);
  assert.equal((await api("/cart",undefined,google)).data.count,1);
});

test("Cart validates terms, prices on the server, merges only equal terms and expires with the session",async t=>{
  const db=localStore();
  const api=fixture(t,db);
  const login=await api("/password",{mode:"register",email:"cart@example.com",password:crypto.randomUUID()});
  const {scope}= (await api("/cart",undefined,login)).data;
  const change=fields=>api("/cart",{productId:"creative-cloud",months:1,action:"add",scope,...fields},login);
  for (const bad of [{months:"3"},{months:2},{months:-1},{productId:"unknown"},{action:"invalid"}])
    assert.equal((await change(bad)).status,400);
  for (const months of [1,3,6,12,3]) {
    assert.equal((await change({months,quantity:999,price:1,total:1})).status,200);
  }
  const all=(await api("/cart",undefined,login)).data;
  assert.equal(all.subtotal,25*349000);
  assert.equal((await api("",undefined,login)).data.cart.count,5);
  assert.deepEqual(all.items.map(i=>[i.months,i.quantity]),[[1,1],[3,2],[6,1],[12,1]]);
  assert.equal((await change({months:3,action:"decrease"})).data.count,4);
  assert.equal((await change({months:3,action:"decrease"})).data.count,4);
  assert.equal((await change({months:3,action:"remove"})).data.subtotal,19*349000);
  await db.prepare("UPDATE shop_access SET expires_at=0").bind().run();
  assert.equal((await change({})).status,401);
  assert.equal((await api("/cart",undefined,login)).status,401);
});
const ownerEnv={SHOP_ADMIN_SITE_USER:"visitor-a",SHOP_ADMIN_EMAIL:"customer@example.com",
  SHOP_ADMIN_GOOGLE_EMAIL:"owner@example.com",ROBOTICVN_API_KEY:"unit-test-key"};
test("Normal Google sign-in opens the supplier tab for the verified owner, even without an admin request",async t=>{
  const {api,challenge}=googleFixture(t);
  const proof=await challenge({email:"OWNER@example.com"});
  const signed=await api("/google",proof.body,{...proof,env:ownerEnv});
  assert.equal(signed.status,200);
  const session={...signed,env:ownerEnv};
  const {isAdmin}= (await api("",undefined,session)).data;
  assert.equal(isAdmin,true);
  assert.equal(loginDestination(isAdmin),"/admin.html#nha-cung-cap");
  assert.equal(loginDestination(isAdmin,"/?gio=x#gio-hang"),"/admin.html#nha-cung-cap");
  assert.equal((await api("/admin/products",undefined,session)).status,200);
  for (const hash of ["#don-hang","#san-pham","#gia-goi","#nha-cung-cap"]) {
    assert.equal(loginDestination(isAdmin,"/",hash),"/admin.html"+hash);
  }
  assert.equal(loginDestination(isAdmin,"/","//other.example"),"/admin.html#nha-cung-cap");
});
test("Regular Google sign-in keeps the customer home and pending cart without granting supplier access",async t=>{
  const {api,challenge}=googleFixture(t);
  const proof=await challenge({email:"shopper@example.com"});
  const signed=await api("/google",proof.body,{...proof,env:ownerEnv});
  const session={...signed,env:ownerEnv};
  const {isAdmin}= (await api("",undefined,session)).data;
  assert.equal(isAdmin,false);
  assert.equal(loginDestination(isAdmin),"/");
  assert.equal(loginDestination(isAdmin,"/?gio=x#gio-hang","#nha-cung-cap"),"/?gio=x#gio-hang");
  assert.equal((await api("/admin/supplier",undefined,session)).status,403);
});
async function ownerFixture(t,db) {
  const {api,challenge}=googleFixture(t,db);
  const proof=await challenge({email:ownerEnv.SHOP_ADMIN_GOOGLE_EMAIL});
  const owner=await api("/google",proof.body,{...proof,env:ownerEnv});
  assert.equal(owner.status,200);
  owner.env=ownerEnv;
  t.mock.restoreAll();
  return {api,owner};
}
async function shopper(api,email="buyer@example.com") {
  const login=await api("/password",{mode:"register",email,password:crypto.randomUUID()});
  const {scope}=(await api("",undefined,login)).data.cart;
  const add=(months=3)=>api("/cart",{scope,action:"add",productId:"creative-cloud",months},login);
  const draft=async()=>({scope,requestId:crypto.randomUUID(),recipient:email,
    quote:JSON.stringify((await api("/cart",undefined,login)).data.items)});
  return {login,add,draft};
}

test("Checkout freezes the server quote, empties only the matching cart and is retry-safe",async t=>{
  const api=fixture(t);
  const {login,add,draft}=await shopper(api);
  for (const body of [undefined,{}]) assert.equal((await api("/orders",body)).status,401);
  assert.equal((await api("/orders",await draft(),login)).data.error,"cart_changed");
  await add();
  const stale=await draft();
  await add(12);
  await add(12);
  assert.equal((await api("/orders",stale,login)).status,409);
  const body=await draft();
  const place=extra=>api("/orders",{...body,...extra},login);
  assert.equal((await place({recipient:"bad-address"})).data.error,"email");
  assert.equal((await place({scope:"other"})).data.error,"account_changed");
  assert.equal((await place({quote:"[]"})).data.error,"cart_changed");
  assert.equal((await api("/orders",body,{...login,headers:{origin:"https://other.example"}})).status,403);
  const {order}=(await place({total:1,status:"paid",mode:"live"})).data;
  assert.equal(order.status,"pending");
  assert.equal(order.mode,"demo");
  assert.equal(order.total,9423000);
  assert.equal(order.items[1].months,12);
  assert.equal(order.items[1].quantity,2);
  const receipt="/orders?order="+order.id;
  assert.deepEqual((await api(receipt,undefined,login)).data.order,order);
  assert.equal((await api(receipt)).status,401);
  assert.equal((await api("/cart",undefined,login)).data.count,0);
  await add(6);
  assert.deepEqual((await place()).data.order,order);
  assert.equal((await api("/cart",undefined,login)).data.subtotal,2094000);
  const second=await shopper(api,"other@example.com");
  assert.equal((await api(receipt,undefined,second.login)).status,404);
  assert.deepEqual((await api("/orders",undefined,second.login)).data.orders,[]);
  assert.equal((await api("/orders",body,second.login)).status,409);
  assert.deepEqual((await api("/orders",undefined,login)).data.orders,[order]);
});

test("Only the verified site owner can list all orders or simulate allowed payment transitions",async t=>{
  const {api,owner}=await ownerFixture(t);
  const {login,add,draft}=await shopper(api,"customer@example.com");
  await add();
  const {order}=(await api("/orders",await draft(),login)).data;
  const change={id:order.id,from:"pending",status:"paid"};
  for (const options of [login,{...owner,headers:{"oai-authenticated-user-id":"visitor-b"}},
    {...owner,headers:{"oai-authenticated-user-email":"different@example.com"}}]) {
    assert.equal((await api("/admin",undefined,options)).status,403);
    assert.equal((await api("/admin",change,options)).status,403);
  }
  for (const path of ["/admin","/admin.html","/admin/","/admin.html/"]) {
    const response=await worker.fetch(new Request(origin+path),owner.env);
    assert.equal(response.status,403);
    assert.equal(response.headers.get("cache-control"),"private, no-store");
  }
  assert.equal((await api("",undefined,owner)).data.isAdmin,true);
  const list=async query=>(await api("/admin?"+query,undefined,owner)).data;
  assert.equal((await list("q=customer%40example")).orders[0].id,order.id);
  assert.equal((await list("q="+order.id.toLowerCase())).orders.length,1);
  assert.equal((await list("q=%25")).orders.length,0);
  assert.equal((await list("status=pending")).stats.pending,1);
  assert.equal((await list("page=2")).orders.length,0);
  assert.equal((await api("/admin",{...change,status:"completed"},owner)).status,400);
  assert.equal((await api("/admin",change,{...owner,headers:{origin:"https://other.example"}})).status,403);
  assert.equal((await api("/admin",change,owner)).status,200);
  assert.equal((await api("/admin",change,owner)).status,409);
  assert.equal((await list("status=pending")).orders.length,0);
  assert.equal((await api("/admin",{id:order.id,from:"paid",status:"completed"},owner)).status,200);
  assert.equal((await api("/orders",undefined,login)).data.orders[0].status,"completed");
  await add(1);
  const next=await api("/orders",await draft(),login);
  assert.equal((await api("/admin",{id:next.data.order.id,from:"pending",status:"cancelled"},owner)).status,200);
  assert.deepEqual((await list("")).stats,{total:2,pending:0,paid:0,cancelled:1,completed:1});
});

test("A cart modified between review and the database batch is never cleared or ordered",async t=>{
  const db=localStore();
  const api=fixture(t,db);
  const {login,add,draft}=await shopper(api);
  await add();
  const body=await draft();
  const batch=db.batch;
  db.batch=async stmts=>{
    await db.prepare("UPDATE shop_cart_items SET quantity=quantity+1 WHERE account_id=?").bind(body.scope).run();
    return batch(stmts);
  };
  assert.equal((await api("/orders",body,login)).data.error,"cart_changed");
  assert.equal((await api("/cart",undefined,login)).data.count,2);
  assert.deepEqual((await api("/orders",undefined,login)).data.orders,[]);
});
test("Owner prices apply to all open carts. Revisions protect stale edits, quotes and original receipts",async t=>{
  const {api,owner}=await ownerFixture(t);
  const {login,add,draft}=await shopper(api);
  const path="/admin/prices";
  const productId="creative-cloud";
  const initial=(await api("/prices")).data;
  const defaults=initial.prices[productId];
  assert.deepEqual(defaults,{1:349000,3:1047000,6:2094000,12:4188000});
  const prices={...defaults,3:999000,12:3500000};
  const update={version:initial.version,productId,prices};
  for (const body of [undefined,update]) assert.equal((await api(path,body,login)).status,403);
  assert.equal((await api(path,update,{...owner,headers:{origin:"https://other.example"}})).status,403);
  for (const wrong of [null,{},[],{...prices,2:1},...[1.2,-20,0,10000000000,"2000",null].map(value=>({...prices,3:value}))]) {
    assert.equal((await api(path,{...update,prices:wrong},owner)).data.error,"invalid_price");
  }
  assert.equal((await api(path,{...update,productId:"unknown"},owner)).data.error,"invalid_plan");
  assert.equal((await api(path,{...update,prices:defaults},owner)).data.current.version,0);
  await add(3);
  const receipt=(await api("/orders",await draft(),login)).data.order;
  await add(3);
  await add(12);
  const oldQuote=await draft();
  const {current,history}=(await api(path,update,owner)).data;
  assert.deepEqual(current.prices[productId],prices);
  assert.deepEqual(history,[initial]);
  assert.deepEqual((await api("/prices")).data,current);
  assert.equal((await api(path,{...update,prices:defaults},owner)).data.error,"price_conflict");
  assert.equal((await api("/orders",oldQuote,login)).data.error,"cart_changed");
  assert.equal((await api("/cart",undefined,login)).data.subtotal,4499000);
  const after=(await api("/orders",await draft(),login)).data.order;
  assert.equal(after.total,4499000);
  assert.equal((await api("/orders?order="+receipt.id,undefined,login)).data.order.total,1047000);
  const restored=(await api(path,{version:current.version,productId,prices:defaults},owner)).data;
  assert.deepEqual(restored.current.prices[productId],defaults);
  assert.equal(restored.history[0].version,current.version);
  assert.equal((await api("/orders?order="+after.id,undefined,login)).data.order.total,4499000);
});

test("Price changes during checkout abort the order without removing items",async t=>{
  const db=localStore();
  const {api,owner}=await ownerFixture(t,db);
  const {login,add,draft}=await shopper(api);
  await add(3);
  const body=await draft();
  const batch=db.batch;
  db.batch=async stmts=>{
    const productId="creative-cloud";
    const prices={...(await api("/prices")).data.prices[productId],3:912000};
    await api("/admin/prices",{version:0,productId,prices},owner);
    return batch(stmts);
  };
  assert.equal((await api("/orders",body,login)).data.error,"cart_changed");
  assert.equal((await api("/cart",undefined,login)).data.subtotal,912000);
  assert.deepEqual((await api("/orders",undefined,login)).data.orders,[]);
});
test("Owner identity alone, matching local email and unrelated Google sessions do not grant admin rights",async t=>{
  const {api,challenge}=googleFixture(t);
  const env=ownerEnv;
  const local=await api("/password",{mode:"register",email:env.SHOP_ADMIN_GOOGLE_EMAIL,password:crypto.randomUUID()},{env});
  const proof=await challenge({email:"visitor@example.com"});
  // Outdated clients can still sign in but cannot choose a role.
  const wrong=await api("/google",{...proof.body,admin:true},{...proof,env});
  assert.equal(wrong.status,200);
  for (const opts of [{env},{...local,env},{...wrong,env}]) {
    assert.equal((await api("",undefined,opts)).data.isAdmin,false);
    for (const path of ["/admin","/admin/prices","/admin/products","/admin/supplier"]) {
      assert.equal((await api(path,undefined,opts)).status,403);
      assert.equal((await api(path,{},opts)).status,403);
    }
  }
  const ok=await challenge({sub:"google-owner",email:"OWNER@example.com"});
  const signed=await api("/google",ok.body,{...ok,env});
  assert.equal((await api("",undefined,{...signed,env})).data.isAdmin,true);
  for(const override of [{SHOP_ADMIN_GOOGLE_EMAIL:""},{SHOP_ADMIN_SITE_USER:"visitor-b"},{SHOP_ADMIN_EMAIL:"other@example.com"}]){
    const opts={...signed,env:{...env,...override}};
    assert.equal((await api("",undefined,opts)).data.isAdmin,false);
    assert.equal((await api("/admin/products",undefined,opts)).status,403);
  }
  await api("/logout",{},{...signed,env});
  assert.equal((await api("/admin/products",undefined,{...signed,env})).status,403);
});

function roboticStub(t) {
  const stub={count:4,offline:false,calls:[],prices:{vnd:123456}};
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"manual");
    assert.equal(options.headers["x-api-key"],ownerEnv.ROBOTICVN_API_KEY);
    const u=new URL(url);
    assert.equal(u.origin,"https://api.roboticvn.com");
    const path=u.pathname;
    stub.calls.push(path);
    if (stub.offline) return new Response("secret-provider-message",{status:503});
    if (path==="/api/v2/me") return Response.json({data:{first_name:"Example",last_name:"Account",token:"private-data"}});
    if (path==="/api/v2/wallet/balance") return Response.json({data:{vnd:2100000,usd:5}});
    if (path==="/api/v2/products") return Response.json({data:[{id:"p1",title:"Provider title",token:"private-data"}],meta:{count:1}});
    assert.equal(path,"/api/v2/products/p1");
    return Response.json({data:{id:"p1",title:"Provider title",variants:[
      {id:"v1",title:"Standard",prices:stub.prices,reseller_notes:"private note",in_stock:stub.count>0,available_quantity:stub.count},
      {id:"v2",title:"Plus",prices:{vnd:321000},manual_upgrade:true,in_stock:true,available_quantity:19}
    ]}});
  });
  return stub;
}
test("Local preview reloads the supplier key without changing the Google session",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"shop-preview-"));
  const file=join(dir,".env.local");
  t.after(()=>{unlinkSync(file); rmdirSync(dir);});
  const config=previewConfig(file,{});
  assert.equal(config.supplierKey(),undefined);
  writeFileSync(file,"# ROBOTICVN_API_KEY=disabled\n");
  const {api,owner}=await ownerFixture(t);
  const session={...owner,env:{...owner.env,...localEnvironment(),get ROBOTICVN_API_KEY(){return config.supplierKey();}}};
  const request=()=>api("/admin/supplier",undefined,session);
  const provider=t.mock.method(globalThis,"fetch",async(url,options)=>{
    assert.equal(new URL(url).origin,"https://api.roboticvn.com");
    if(options.headers["x-api-key"]!=="valid-test-key") return new Response("private details",{status:401});
    return Response.json({data:[{id:"a",title:"Plan"}],meta:{count:1}});
  });
  assert.deepEqual((await request()).data,{error:"supplier_config"});
  assert.equal(provider.mock.calls.length,0);
  writeFileSync(file,"ROBOTICVN_API_KEY=old-test-key\n");
  assert.deepEqual((await request()).data,{error:"supplier_access"});
  writeFileSync(file,'ROBOTICVN_API_KEY=" valid-test-key "\n');
  assert.equal((await request()).data.count,1);
  assert.equal(previewConfig(file,{ROBOTICVN_API_KEY:"from-shell"}).supplierKey(),"from-shell");
  writeFileSync(file,"ROBOTICVN_API_KEY=\n");
  assert.deepEqual((await request()).data,{error:"supplier_config"});
  assert.equal(provider.mock.calls.length,2);
  assert.equal((await api("",undefined,session)).data.isAdmin,true);
});
test("Supplier reads are allowlisted. Mapping is manual, honors variant quantity and keeps costs private",async t=>{
  const {api,owner}=await ownerFixture(t);
  const provider=roboticStub(t);
  const get=path=>api(path,undefined,owner);
  const save=body=>api("/admin/products",body,owner);
  const draft={name:"Tài khoản A",description:"Gói cơ bản",visible:false,price:300000,source:null,revision:0};
  const created=await save(draft);
  assert.equal(created.status,200);
  assert.equal(provider.calls.length,0);
  assert.equal((await get("/catalog")).data.items.length,4);
  assert.equal((await get("/admin/supplier?id=..%2Fme")).status,400);
  const profile=(await get("/admin/supplier?profile=1")).data;
  assert.equal(profile.balance.vnd,2100000);
  assert.equal(profile.name,"Example Account");
  assert.equal(JSON.stringify(profile).includes("private-data"),false);
  assert.deepEqual((await get("/admin/supplier")).data.items,[{id:"p1",title:"Provider title"}]);
  assert.equal((await get("/admin/supplier?id=p1")).data.variants[1].available_quantity,19);
  const item={...draft,...created.data,visible:true};
  assert.equal((await save(item)).data.error,"source_required");
  assert.equal((await save({...item,source:{productId:"p1",variantId:"unknown"}})).data.error,"invalid_source");
  const link={...item,quantity:9999,source:{productId:"p1",variantId:"v1"}};
  assert.equal((await save(link)).data.revision,2);
  assert.equal((await save(link)).status,409);
  const catalog=(await get("/catalog")).data;
  const active=catalog.items.find(p=>p.productId===item.productId);
  assert.equal(active.quantity,4);
  assert.equal(active.price,300000);
  assert.doesNotMatch(JSON.stringify(catalog),/private note|123456|Provider title|unit-test-key|supplier_id|variantId/);
  const adobe={productId:"creative-cloud",months:6,revision:0,source:{productId:"p1",variantId:"v2"}};
  assert.equal((await save(adobe)).status,200);
  const plans=(await get("/catalog")).data.items;
  assert.equal(plans.find(p=>p.months===6).quantity,19);
  assert.equal(plans.find(p=>p.months===3).quantity,undefined);
  assert.equal((await save({...adobe,revision:1,source:null})).status,200);
  assert.equal((await get("/catalog")).data.items.find(p=>p.months===6).quantity,undefined);
  const before=provider.calls.length;
  const buyer=await shopper(api);
  const opts={...buyer.login,env:ownerEnv};
  const {scope}=(await get("/cart")).data;
  const customerScope=(await api("/cart",undefined,opts)).data.scope;
  const add={action:"add",scope:customerScope,productId:item.productId,months:1};
  assert.notEqual(scope,customerScope);
  for (let i=0;i<4;i++) assert.equal((await api("/cart",add,opts)).status,200);
  assert.equal((await api("/cart",add,opts)).data.error,"stock_limit");
  assert.equal(provider.calls.length,before);
  const quote=await buyer.draft();
  provider.count=0;
  assert.equal((await api("/orders",quote,opts)).data.error,"stock_changed");
  assert.equal((await api("/cart",undefined,opts)).data.count,4);
  assert.equal((await get("/catalog")).data.items.at(-1).quantity,0);
  provider.count=10;
  assert.equal((await get("/admin/products?refresh=1")).data.items.at(-1).quantity,10);
  const order=(await api("/orders",quote,opts)).data.order;
  assert.equal(order.items[0].name,draft.name);
  assert.equal(order.total,1200000);
  assert.equal((await save({...link,source:null,visible:false,revision:2})).status,200);
  assert.equal((await get("/catalog")).data.items.length,4);
  assert.equal((await api("/orders",undefined,opts)).data.orders[0].items[0].name,draft.name);
});
test("An unavailable provider never authorizes checkout or leaks its response. Requests share a rolling budget",async t=>{
  const db=localStore();
  const {api,owner}=await ownerFixture(t,db);
  const provider=roboticStub(t);
  const linked={name:"Sample",price:200000,visible:true,revision:0,source:{productId:"p1",variantId:"v1"}};
  const saved=await api("/admin/products",linked,owner);
  assert.equal(saved.status,200);
  const {scope}=(await api("/cart",undefined,owner)).data;
  const add={scope,action:"add",productId:saved.data.productId,months:1};
  const cart=(await api("/cart",add,owner)).data;
  provider.offline=true;
  const order=await api("/orders",{scope,recipient:"buyer@example.test",requestId:crypto.randomUUID(),quote:JSON.stringify(cart.items)},owner);
  assert.equal(order.data.error,"stock_changed");
  const failed=await api("/admin/supplier?id=p1",undefined,owner);
  assert.deepEqual(failed.data,{error:"supplier_offline"});
  await db.prepare("UPDATE shop_stock_cache SET updated=0").bind().run();
  assert.equal((await api("/cart",add,owner)).data.error,"stock_unavailable");
  assert.equal((await api("/catalog",undefined,owner)).data.items.at(-1).quantity,null);
  for(let i=0;i<110;i++) await db.prepare("INSERT INTO shop_supplier_requests(requested) VALUES(?)").bind(Math.floor(Date.now()/1000)).run();
  const calls=provider.calls.length;
  assert.equal((await api("/admin/supplier",undefined,owner)).status,429);
  assert.equal(provider.calls.length,calls);
});
test("Two listings using one supplier variant share the same limit, including simultaneous adds",async t=>{
  const {api,owner}=await ownerFixture(t);
  const provider=roboticStub(t);
  provider.count=1;
  const source={productId:"p1",variantId:"v1"};
  const linked={name:"Shared",visible:true,price:125000,revision:0,source};
  const a=await api("/admin/products",linked,owner);
  const b=await api("/admin/products",{productId:"creative-cloud",months:3,revision:0,source},owner);
  const {scope}=(await api("/cart",undefined,owner)).data;
  const changes=[a,b].map(({data})=>api("/cart",{scope,action:"add",productId:data.productId,months:data.months},owner));
  const results=await Promise.all(changes);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(results.find(r=>r.status===409).data.error,"stock_limit");
  const cart=(await api("/cart",undefined,owner)).data;
  assert.equal(cart.count,1);
  assert.equal(cart.canCheckout,true);
  const previous=provider.calls.length;
  const updated=await api("/admin/products?refresh=1",undefined,owner);
  assert.equal(provider.calls.length,previous+1);
  assert.equal(updated.data.items.filter(p=>p.quantity===1).length,2);
});
test("Redirects and invalid stock data never become usable catalog sources",async t=>{
  const {api,owner}=await ownerFixture(t);
  let redirect=true;
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(options.redirect,"manual");
    assert.equal(url,"https://api.roboticvn.com/api/v2/products/p1");
    if (redirect) return Response.redirect("https://example.invalid/redirect");
    return Response.json({data:{id:"p1",variants:[{id:"v1",in_stock:true,available_quantity:-1}]}});
  });
  const plan={productId:"creative-cloud",months:3,revision:0,source:{productId:"p1",variantId:"v1"}};
  assert.equal((await api("/admin/products",plan,owner)).data.error,"supplier_offline");
  redirect=false;
  assert.equal((await api("/admin/products",plan,owner)).data.error,"supplier_format");
  assert.ok((await api("/admin/products",undefined,owner)).data.items.every(p=>p.source===null));
});

import {localEnvironment} from "../scripts/local-objects.mjs";
async function operationFixture(t){
  const db=localStore();
  const {api,owner}=await ownerFixture(t,db);
  const env={...ownerEnv,...localEnvironment()};
  owner.env=env;
  const buyerAccount={mode:"register",email:"shopper@example.test",password:crypto.randomUUID()};
  const buyer={...await api("/password",buyerAccount,{env}),env};
  const id=(await api("",undefined,buyer)).data.cart.scope;
  const get=async(path,opts=owner)=>(await api(path,undefined,opts)).data;
  async function save(path,body,version){
    version??=(await get("/admin/settings")).version;
    return api("/admin/"+path,{version,...body},owner);
  }
  async function place(code="",total=349000){
    const cart=(await api("/cart",{action:"add",productId:"creative-cloud",months:1,scope:id},buyer)).data;
    const form={requestId:crypto.randomUUID(),recipient:buyerAccount.email,scope:id,quote:JSON.stringify(cart.items),code,total};
    const order=await api("/orders",form,buyer);
    assert.equal(order.status,200,order.data.error);
    assert.equal((await api("/orders",form,buyer)).data.order.id,order.data.order.id);
    return order.data.order.id;
  }
  return {api,db,owner,buyer,get,save,id,env,buyerAccount,place};
}

test("Preview merges .env below .env.local and shell variables without changing supplier reload",t=>{
  const dir=mkdtempSync(join(tmpdir(),"vietqr-")),file=join(dir,".env.local"),defaults=join(dir,".env");
  writeFileSync(defaults,"VIETQR_ACCOUNT_NO=00123\nVIETQR_BANK_ID=default\nSEPAY_GATEWAY=default");
  writeFileSync(file,"VIETQR_BANK_ID=local\nSEPAY_GATEWAY=local");
  t.after(()=>{unlinkSync(file);unlinkSync(defaults);rmdirSync(dir);});
  const config=previewConfig(file,{SEPAY_GATEWAY:"shell"});
  assert.equal(config.payment.VIETQR_ACCOUNT_NO,"00123");
  assert.equal(config.payment.VIETQR_BANK_ID,"local");
  assert.equal(config.payment.SEPAY_GATEWAY,"shell");
});

async function transferFixture(t){
  const setup=await operationFixture(t);
  const {save,env,db}=setup;
  const secret=crypto.randomUUID();
  Object.assign(env,{VIETQR_ENABLED:"true",VIETQR_BANK_ID:"VCB",VIETQR_ACCOUNT_NO:"00123456",
    VIETQR_ACCOUNT_NAME:"NGUYEN VAN A",SEPAY_GATEWAY:"Vietcombank",SEPAY_WEBHOOK_SECRET:secret});
  await save("inventory",{sku:"creative-cloud|1",lines:"qr-a|test\nqr-b|test\nqr-c|test"});
  await save("settings",{action:"voucher",code:"QRTEST",kind:"fixed",minimum:1,limit:3,expiry:"2099-10-10",value:346000,enabled:true});
  const send=(content,overrides={},options={})=>{
    const event={id:54001,transferType:"in",accountNumber:"00123456",gateway:"Vietcombank",transferAmount:3000,content,...overrides};
    const raw=JSON.stringify(event,null,2);
    const timestamp=Math.floor(Date.now()/1000)+(options.age||0);
    const signature=createHmac("sha256",options.key??secret).update(timestamp+"."+raw).digest("hex");
    const headers={"Content-Type":"application/json; charset=utf-8","X-SePay-Timestamp":String(timestamp)};
    if(!options.unsigned) headers["X-SePay-Signature"]="sha256="+signature;
    return worker.fetch(new Request(origin+"/api/webhooks/sepay",{method:"POST",headers,body:options.body??raw}),{...env,DB:db});
  };
  return {...setup,send};
}

test("SePay verifies the raw signed body, timestamp, unique memo, beneficiary and sufficient VND before settlement",async t=>{
  const {api,buyer,owner,get,save,env,place,send}=await transferFixture(t);
  const id=await place("QRTEST",3000);
  assert.match(id,/^DH\d{14}$/);
  const path="/orders?order="+id;
  const status=async()=>(await get(path+"&statusOnly=1",buyer)).order;
  assert.equal((await api(path+"&statusOnly=1",undefined,owner)).status,404);
  assert.equal((await api(path,undefined,{env})).status,401);
  const order=(await get(path,buyer)).order;
  assert.equal(order.bank.accountNo,"00123456");
  assert.equal(order.paymentStatus,"PENDING");
  assert.equal(order.total,3000);
  assert.equal((await status()).bank,undefined);
  assert.equal((await save("orders",{id,action:"paid",from:"pending"})).status,409);
  const before=(await get("/admin/settings")).version;
  for(const opt of [{key:"incorrect"},{unsigned:true},{age:-305},{age:305},{body:"{}"}])
    assert.equal((await send(id,{},opt)).status,401);
  assert.equal((await send(id,{},{body:"x".repeat(17000)})).status,413);
  for(const fields of [{id:null},{transferType:"out"},{accountNumber:"123456"},{gateway:"OtherBank"},
    {currency:"USD"},{transferAmount:2999},{transferAmount:"3000"},{transferAmount:3000.9},
    {code:"DH12345678998765"},{content:""},{content:"X"+id},{content:id+"9"},{content:id+" DH12345678998765"}])
    assert.deepEqual(await (await send(id,fields)).json(),{success:true});
  assert.equal((await status()).paymentStatus,"PENDING");
  assert.equal((await get("/admin/settings")).version,before);
  const memo="FT123. "+id.toLowerCase()+" - chuyen tien";
  const results=await Promise.all([send(memo,{code:id}),send(memo,{code:id})]);
  assert.ok(results.some(r=>r.status===200));
  assert.ok(results.every(r=>[200,409].includes(r.status)));
  assert.deepEqual(await (await send(memo)).json(),{success:true});
  assert.equal((await send(id,{id:54002})).status,200);
  assert.equal((await get("/admin/settings")).version,before+1);
  const paid=await status();
  assert.equal(paid.status,"paid");
  assert.equal(paid.paymentStatus,"PAID");
  assert.equal(paid.bank,undefined);
  assert.equal(paid.sepay,undefined);
  for(const response of [order,paid,await get("/admin/settings"),await get("/admin/logs"),await get("/admin/orders")])
    assert.ok(!JSON.stringify(response).includes(env.SEPAY_WEBHOOK_SECRET));
  assert.equal((await get("/admin/dashboard")).kpi.sales,3000);
  assert.equal((await save("orders",{id,action:"refund",from:"paid",reason:"test"})).status,409);
  assert.equal((await save("orders",{id,action:"deliver",from:"paid"})).status,200);
  assert.equal((await status()).paymentStatus,"PAID");
  assert.equal((await status()).status,"completed");
});

test("Reused SePay IDs, late transfers, disabled config and conflicting writes cannot falsely pay another order",async t=>{
  const {get,buyer,save,place,send,env}=await transferFixture(t);
  const first=await place("QRTEST",3000),second=await place("QRTEST",3000);
  assert.notEqual(first,second);
  const read=async id=>(await get("/orders?order="+id,buyer)).order;
  const put=env.BUCKET.put;
  env.BUCKET.put=async()=>null;
  assert.equal((await send(first)).status,409);
  env.BUCKET.put=put;
  assert.equal((await read(first)).status,"pending");
  assert.equal((await send(first,{transferAmount:5000,code:null})).status,200);
  assert.equal((await read(first)).status,"paid");
  await send(second);
  assert.equal((await read(second)).status,"pending");
  env.VIETQR_ACCOUNT_NO="99999999";
  assert.equal((await read(second)).canTransfer,false);
  await send(second,{accountNumber:"99999999",id:54005});
  assert.equal((await read(second)).status,"pending");
  await save("orders",{id:second,action:"cancelled",from:"pending"});
  await send(second,{id:54003});
  assert.equal((await read(second)).status,"cancelled");
  env.VIETQR_ENABLED="false";
  assert.equal((await send(second)).status,503);
});

test("Incomplete bank configuration preserves cart. Free orders bypass bank collection",async t=>{
  const {api,buyer,save,id,buyerAccount,env}=await transferFixture(t);
  const cart=(await api("/cart",{action:"add",productId:"creative-cloud",months:1,scope:id},buyer)).data;
  const form={requestId:crypto.randomUUID(),recipient:buyerAccount.email,scope:id,quote:JSON.stringify(cart.items),total:349000};
  env.SEPAY_WEBHOOK_SECRET="";
  assert.equal((await api("/quote",form,buyer)).data.transferMode,"unavailable");
  assert.equal((await api("/orders",form,buyer)).status,503);
  assert.equal((await api("/cart",undefined,buyer)).data.count,1);
  env.SEPAY_WEBHOOK_SECRET=crypto.randomUUID();
  assert.equal((await api("/orders",{...form,total:3000},buyer)).status,409);
  await save("settings",{action:"voucher",code:"FREE",kind:"percent",minimum:1,limit:1,expiry:"2099-10-10",value:100,enabled:true});
  const {order}=(await api("/orders",{...form,total:0,code:"FREE"},buyer)).data;
  assert.equal(order.status,"paid");
  assert.equal(order.mode,"voucher");
  assert.equal(order.bank,undefined);
});

test("Operations require admin on every endpoint. Ban blocks existing carts and sign-in, unban and role changes work",async t=>{
  const {api,get,save,id,buyer,env,buyerAccount}=await operationFixture(t);
  for(const path of ["dashboard","orders","inventory","members","settings","logs","search","reveal","wallet"]){
    for(const body of [undefined,{}]) assert.equal((await api("/admin/"+path,body,buyer)).status,403);
  }
  const me=(await get("/admin/members")).self;
  assert.equal((await save("members",{action:"ban",id:me,reason:"Lock"})).status,403);
  assert.equal((await save("members",{action:"ban",id,reason:"Thử khóa"})).status,200);
  for(const path of ["/cart","/orders","/wallet","/quote"]) assert.equal((await api(path,undefined,buyer)).data.error,"banned");
  assert.equal((await api("/password",{...buyerAccount,mode:"login"},{env})).data.error,"banned");
  assert.equal((await save("members",{action:"unban",id,reason:"Mở lại"})).status,200);
  assert.equal((await save("members",{action:"role",role:"Admin",discount:0,id,reason:"Giao quyền"})).status,403);
  assert.equal((await save("members",{action:"role",role:"CTV",discount:5,id,reason:"Cộng tác viên"})).status,200);
  assert.equal((await get("",buyer)).account.role,"CTV");
  assert.equal((await api("/admin/dashboard",undefined,buyer)).status,403);
  assert.deepEqual((await get("/admin/members?role=Admin")).rows.map(u=>u.id),[me]);
  assert.equal((await save("members",{action:"role",role:"User",discount:0,id,reason:"Thu hồi"})).status,200);
  assert.equal((await api("/admin/dashboard",undefined,buyer)).status,403);
});
test("Wallet conditional writes commit once, include their audit record, and never permit negative balances",async t=>{
  const {save,id,buyer,get,env}=await operationFixture(t);
  const mutation={id,action:"deposit",amount:120000,reason:"Nạp thử"};
  assert.equal((await save("members",{...mutation,reason:"  "})).status,400);
  const version=(await get("/admin/members")).version;
  const results=await Promise.all([save("members",mutation,version),save("members",mutation,version)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal((await save("members",{...mutation,action:"debit",amount:120001})).status,409);
  assert.equal((await save("members",{...mutation,action:"credit",amount:200})).status,200);
  const wallet=await get("/wallet",buyer);
  assert.equal(wallet.balance,120200);assert.equal(wallet.deposit,120000);
  assert.equal(wallet.history.length,2);
  assert.equal((await get("/admin/logs")).rows.length,2);
  const report=await get("/admin/dashboard?days=30");
  assert.equal(report.kpi.deposit,120000);assert.equal(report.series.length,30);
  assert.equal(report.series.at(-1).deposit,120000);
  assert.ok(!Buffer.from(await (await env.BUCKET.get()).arrayBuffer()).includes(Buffer.from("Nạp thử")));
});
test("A top-up follows the authenticated payer and can only be credited once by the admin",async t=>{
  const {api,id,buyer,get,save,env}=await operationFixture(t);
  const other={...await api("/password",{mode:"register",email:"second@example.test",password:crypto.randomUUID()},{env}),env};
  const second=(await get("",other)).cart.scope;
  const request={action:"request",scope:id,userId:second,amount:80000,requestId:crypto.randomUUID()};
  assert.equal((await api("/wallet",request,{env})).status,401);
  assert.equal((await api("/wallet",request,other)).data.error,"account_changed");
  assert.equal((await api("/wallet",{...request,action:"approve"},buyer)).data.error,"invalid_action");
  for(const amount of [0,-1,"50000",9.5,1e12,null])
    assert.equal((await api("/wallet",{...request,amount},buyer)).data.error,"amount");
  const first=(await api("/wallet",request,buyer)).data;
  assert.equal(first.balance,0);
  assert.equal(first.topups[0].status,"pending");
  assert.equal(first.topups[0].userId,undefined);
  const code=first.topups[0].id;
  assert.deepEqual((await api("/wallet",request,buyer)).data,first);
  assert.equal((await api("/wallet",{...request,requestId:crypto.randomUUID()},buyer)).data.error,"topup_pending");
  assert.equal((await api("/wallet",{scope:second,action:"cancel",id:code},other)).data.error,"topup_changed");
  assert.equal((await save("members",{action:"deposit",id,amount:80000,reason:"đã nạp"})).data.error,"topup_pending");
  const admin=await get("/admin/wallet?status=pending&q="+code);
  assert.equal(admin.count,1);
  assert.equal(admin.rows[0].userId,id);
  assert.equal(admin.totals.pendingAmount,80000);
  assert.equal((await get("/admin/dashboard")).queue.topups,1);
  const approval={action:"approve",id:code,userId:id,amount:80000};
  for(const changes of [{amount:80001},{userId:second}]){
    assert.equal((await save("wallet",{...approval,...changes})).data.error,"topup_changed");
  }
  const results=await Promise.all([save("wallet",approval,admin.version),save("wallet",approval,admin.version)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal((await save("wallet",approval)).status,409);
  assert.equal((await api("/wallet",request,buyer)).data.topups.length,1);
  const data=await get("/wallet",buyer);
  assert.equal(data.balance,80000);
  assert.equal(data.deposit,80000);
  assert.equal(data.history.length,1);
  assert.equal(data.history[0].reference,code);
  assert.equal(data.history[0].actor,undefined);
  assert.equal(data.topups[0].status,"approved");
  assert.equal((await get("/admin/wallet?section=history&status=deposit&q=shopper")).rows[0].balance,80000);
  assert.equal((await get("/admin/wallet?section=balances&q=shopper")).rows[0].balance,80000);
  assert.equal((await get("/admin/dashboard")).kpi.deposit,80000);
  assert.equal((await get("/admin/logs")).rows[0].action,"topup_approved");
  const isolated=await get("/wallet?scope="+id,other);
  assert.deepEqual([isolated.balance,isolated.topups.length,isolated.history.length],[0,0,0]);
});
test("A password account and Google account sharing an email keep distinct wallets",async t=>{
  const {api,owner,env,get,save}=await operationFixture(t);
  const credentials={mode:"register",email:ownerEnv.SHOP_ADMIN_GOOGLE_EMAIL,password:crypto.randomUUID()};
  const second={...await api("/password",credentials,{env}),env};
  const ownerScope=(await get("",owner)).cart.scope;
  const scope=(await get("",second)).cart.scope;
  assert.notEqual(scope,ownerScope);
  const request={action:"request",scope,amount:40000,requestId:crypto.randomUUID()};
  const entry=(await api("/wallet",request,second)).data.topups[0];
  assert.equal((await get("/admin/wallet")).rows[0].provider,"password");
  assert.equal((await api("/admin/wallet",{action:"approve",id:entry.id},second)).status,403);
  const approve={action:"approve",id:entry.id,amount:40000,userId:scope};
  assert.equal((await save("wallet",approve)).status,200);
  assert.equal((await get("/wallet",owner)).balance,0);
  assert.equal((await get("/wallet",second)).balance,40000);
  await api("/logout",{},second);
  assert.equal((await api("/wallet",undefined,second)).status,401);
  const loggedIn={...await api("/password",{...credentials,mode:"login"},{env}),env};
  assert.equal((await get("/wallet",loggedIn)).balance,40000);
  assert.equal((await get("/wallet",owner)).history.length,0);
});
test("Concurrent review and cancellation can only settle the same request once",async t=>{
  const {api,id,buyer,get,save}=await operationFixture(t);
  const request={action:"request",scope:id,amount:10000,requestId:crypto.randomUUID()};
  const entry=(await api("/wallet",request,buyer)).data.topups[0];
  const version=(await get("/admin/wallet")).version;
  const [approval,cancel]=await Promise.all([
    save("wallet",{action:"approve",id:entry.id,userId:id,amount:entry.amount},version),
    api("/wallet",{action:"cancel",scope:id,id:entry.id},buyer)
  ]);
  assert.deepEqual([approval.status,cancel.status].sort(),[200,409]);
  const after=await get("/wallet",buyer);
  const credited=approval.status===200;
  assert.equal(after.topups[0].status,credited?"approved":"cancelled");
  assert.equal(after.balance,credited?10000:0);
  assert.equal(after.deposit,after.balance);
  assert.equal(after.history.length,credited?1:0);
});
test("Cancelled, rejected and blocked deposits do not change the ledger",async t=>{
  const {api,id,buyer,get,save}=await operationFixture(t);
  const create=async()=>(await api("/wallet",{action:"request",scope:id,amount:123,requestId:crypto.randomUUID()},buyer)).data.topups[0];
  const first=await create();
  const version=(await get("/admin/wallet")).version;
  const approval={action:"approve",id:first.id,userId:id,amount:123};
  assert.equal((await api("/wallet",{action:"cancel",scope:id,id:first.id},buyer)).status,200);
  assert.equal((await save("wallet",approval,version)).data.error,"write_conflict");
  assert.equal((await save("wallet",approval)).data.error,"topup_changed");
  const next=await create();
  const reject={action:"reject",id:next.id,reason:"Sai thông tin"};
  assert.equal((await save("wallet",{...reject,reason:" "})).status,400);
  await save("members",{action:"ban",id,reason:"Kiểm tra"});
  assert.equal((await save("wallet",{...approval,id:next.id})).data.error,"banned");
  assert.equal((await save("wallet",reject)).status,200);
  await save("members",{action:"unban",id,reason:"Kiểm tra"});
  assert.equal((await save("wallet",{...approval,id:next.id})).status,409);
  const data=await get("/wallet",buyer);
  assert.deepEqual(data.topups.map(r=>r.status),["rejected","cancelled"]);
  assert.equal(data.topups[0].reason,reject.reason);
  assert.deepEqual([data.balance,data.deposit,data.history.length],[0,0,0]);
});
test("Atomic delivery, no replacement without stock, one live account per assignment and one refund per order",async t=>{
  const {save,place,get,api,owner,buyer}=await operationFixture(t);
  const add=lines=>save("inventory",{sku:"creative-cloud|1",lines});
  assert.equal((await add("first|private-key")).status,200);
  const id=await place(),reason="Yêu cầu bảo hành";
  const act=(action,from,extra={},version)=>save("orders",{id,action,from,reason,...extra},version);
  const receipt=async()=>(await get("/orders?order="+id,buyer)).order;
  assert.equal((await act("paid","pending")).status,200);
  assert.equal((await act("deliver","paid")).status,200);
  const order=await receipt(),deliveryId=order.delivery[0].id;
  assert.equal(order.delivery[0].login,"first");
  assert.ok(!JSON.stringify(order).includes("private-key"));
  assert.equal((await api("/delivery",{id,deliveryId},owner)).status,404);
  assert.equal((await api("/delivery",{id,deliveryId},buyer)).data.password,"private-key");
  assert.equal((await act("warranty","completed")).status,200);
  assert.equal((await act("exchange","warranty",{deliveryId})).data.error,"empty_stock");
  assert.equal((await receipt()).delivery[0].id,deliveryId);
  assert.equal((await add("second|test2\nfirst|dup")).status,409);
  assert.equal((await add("second|test2")).status,200);
  const v=(await get("/admin/settings")).version;
  const swaps=await Promise.all([1,2].map(()=>act("exchange","warranty",{deliveryId},v)));
  assert.deepEqual(swaps.map(r=>r.status).sort(),[200,409]);
  assert.equal((await receipt()).delivery[0].login,"second");
  assert.equal((await get("/admin/inventory?status=Die")).count,1);
  assert.equal((await api("/admin/search",{q:"second",status:"exchanged"},owner)).data.count,1);
  assert.equal((await get("/admin/dashboard")).kpi.sales,349000);
  assert.equal((await act("refund","exchanged",{reason:""})).status,400);
  assert.equal((await act("refund","exchanged")).status,200);
  assert.equal((await act("refund","exchanged")).status,409);
  assert.equal((await get("/wallet",buyer)).balance,349000);
  assert.equal((await receipt()).delivery.length,0);
  assert.equal((await get("/admin/dashboard")).kpi.sales,0);
});
test("Discounts and voucher reservations are checked server-side, payment secret is excluded from normal reads",async t=>{
  const {id,save,api,buyer,get,place,owner}=await operationFixture(t);
  await save("inventory",{sku:"creative-cloud|1",lines:"one|demo\ntwo|demo"});
  const voucher={action:"voucher",code:"SHOP20",kind:"percent",minimum:1000,limit:1,expiry:"2099-10-10",value:20,enabled:true};
  await save("members",{action:"role",id,discount:10,role:"CTV",reason:"Giá CTV"});
  assert.equal((await save("settings",voucher)).status,200);
  const orderId=await place("SHOP20",251280);
  assert.equal((await get("/admin/settings")).vouchers[0].used,1);
  const cart=(await api("/cart",{action:"add",productId:"creative-cloud",months:1,scope:id},buyer)).data;
  const form={scope:id,quote:JSON.stringify(cart.items),code:"SHOP20"};
  assert.equal((await api("/quote",form,buyer)).data.error,"voucher_invalid");
  await save("orders",{action:"cancelled",id:orderId,from:"pending"});
  assert.equal((await api("/quote",form,buyer)).data.total,251280);
  const secret=crypto.randomUUID();
  assert.equal((await save("settings",{action:"payment",bank:"VCB",number:"0000000000",holder:"DEMO",prefix:"NAP",secret,reason:"test"})).status,200);
  for(const path of ["/admin/settings","/admin/logs","/appearance"]) assert.ok(!JSON.stringify(await get(path)).includes(secret));
  assert.equal((await api("/admin/reveal",{kind:"secret"},owner)).data.secret,secret);
  assert.equal((await save("settings",{action:"appearance",name:"Demo",logo:"javascript:invalid"})).status,400);
  assert.equal((await save("settings",{action:"appearance",name:"Demo",popup:true,notice:"OK"})).status,200);
  assert.equal((await get("/appearance",buyer)).name,"Demo");
});

test("Wallet checkout, duplicate delivery of the request and refund keep amounts consistent",async t=>{
  const {id,save,api,buyer,get,buyerAccount}=await operationFixture(t);
  await save("inventory",{sku:"creative-cloud|1",lines:"wallet1|demo"});
  const cart=(await api("/cart",{action:"add",productId:"creative-cloud",months:1,scope:id},buyer)).data;
  const body={scope:id,quote:JSON.stringify(cart.items),requestId:crypto.randomUUID(),wallet:true,
    total:349000,recipient:buyerAccount.email};
  assert.equal((await api("/orders",body,buyer)).data.error,"insufficient_balance");
  assert.equal((await get("/cart",buyer)).count,1);
  await save("members",{action:"deposit",id,amount:500000,reason:"Kiểm thử"});
  const beforePurchase=(await get("/admin/wallet")).version;
  const first=await api("/orders",body,buyer);
  assert.equal(first.data.order.status,"paid");
  const stale=await save("members",{action:"debit",id,amount:10000,reason:"Số dư cũ"},beforePurchase);
  assert.equal(stale.data.error,"write_conflict");
  assert.equal((await api("/orders",body,buyer)).data.order.id,first.data.order.id);
  assert.equal((await get("/wallet",buyer)).balance,151000);
  const cmd={id:first.data.order.id,action:"refund",from:"paid",reason:"Trả đơn"};
  const current=(await get("/admin/settings")).version;
  const responses=await Promise.all([save("orders",cmd,current),save("orders",cmd,current)]);
  assert.deepEqual(responses.map(x=>x.status).sort(),[200,409]);
  const wallet=await get("/wallet",buyer);
  assert.equal(wallet.balance,500000);
  assert.deepEqual(wallet.history.map(h=>h.kind),["refund","purchase","deposit"]);
});

test("Manual listings reserve stock at order time, release on cancellation, and protect reservations during exchange",async t=>{
  const {api,get,buyer,buyerAccount,owner,id,save}=await operationFixture(t);
  const item=await api("/admin/products",{name:"Tài khoản mẫu",description:"",price:85000,
    revision:0,manual:true,source:null,visible:true},owner);
  assert.equal(item.status,200,item.data.error);
  const {productId}=item.data;
  const quantity=async()=>(await get("/catalog",buyer)).items.find(p=>p.productId===productId).quantity;
  const add=()=>api("/cart",{action:"add",productId,months:1,scope:id},buyer);
  assert.equal(await quantity(),0);
  assert.equal((await add()).status,409);
  const sku=productId+"|1";
  await save("inventory",{sku,lines:"qa-1|test1\nqa-2|test2"});
  assert.equal(await quantity(),2);
  async function reserve(){
    const view=await add();
    assert.equal(view.status,200,view.data.error);
    const data=await api("/orders",{scope:id,requestId:crypto.randomUUID(),recipient:buyerAccount.email,
      quote:JSON.stringify(view.data.items),total:85000},buyer);
    assert.equal(data.status,200,data.data.error);
    return data.data.order.id;
  }
  const first=await reserve();
  assert.equal(await quantity(),1);
  await save("orders",{id:first,from:"pending",action:"paid"});
  assert.equal((await save("orders",{id:first,from:"paid",action:"deliver"})).status,200);
  const delivery=(await get("/orders?order="+first,buyer)).order.delivery;
  assert.equal(delivery[0].login,"qa-1");
  const second=await reserve();
  assert.equal(await quantity(),0);
  const exchange={id:first,from:"completed",action:"exchange",deliveryId:delivery[0].id,reason:"Test"};
  assert.equal((await save("orders",exchange)).data.error,"empty_stock");
  assert.equal((await save("orders",{id:second,from:"pending",action:"cancelled"})).status,200);
  assert.equal(await quantity(),1);
  assert.equal((await save("orders",exchange)).status,200);
  assert.equal((await get("/orders?order="+first,buyer)).order.delivery[0].login,"qa-2");
  assert.equal(await quantity(),0);
});
test("Admin HTML and APIs use the same permissions. A missing encryption key fails closed",async t=>{
  const {db,api,buyer,owner,env,save,id}=await operationFixture(t);
  await import("../scripts/build.mjs");
  const built=(await import("../dist/server/index.js")).default;
  const page=async(user,path)=>built.fetch(new Request(origin+path,{headers:{
    "oai-authenticated-user-id":"visitor-a","oai-authenticated-user-email":"customer@example.com",cookie:user.cookie}}),{DB:db,...env});
  for(const path of ["/admin","/admin/","/admin.html","/admin.html#thanh-vien"]){
    for(const user of [{cookie:""},buyer]){
      const redirect=await page(user,path);
      assert.equal(redirect.status,302);
      assert.equal(redirect.headers.get("location"),"/account.html");
    }
    assert.equal((await page(owner,path)).status,200);
  }
  await save("members",{id,action:"role",role:"CTV",discount:0,reason:"Thử"});
  assert.notEqual((await page(buyer,"/admin.html")).status,200);
  await save("members",{id,action:"ban",reason:"Thử"});
  assert.notEqual((await page(buyer,"/admin.html")).status,200);
  assert.equal((await api("/admin/members",undefined,buyer)).status,403);
  assert.equal((await api("/admin/dashboard",undefined,{...owner,env:{...env,SHOP_OPERATIONS_KEY:""}})).status,503);
  const bad={...owner,env:{...env,SHOP_OPERATIONS_KEY:"0".repeat(64)}};
  assert.equal((await api("/admin/settings",undefined,bad)).status,503);
  assert.equal((await api("/admin/settings",{action:"voucher"},bad)).status,503);
  assert.equal((await api("/admin/logs",undefined,owner)).data.rows.length,2);
});

test("Initial cart and receipts are preserved. New balances, carts and orders survive restarts without SQL writes",async t=>{
  const {api,db,id,owner,buyer,get,save}=await operationFixture(t);
  const created=Math.floor(Date.now()/1000);
  const item={productId:"creative-cloud",name:"Gói đã mua",months:1,quantity:1,price:349000,total:349000};
  await db.prepare("INSERT INTO shop_orders (id,account_id,request_id,recipient,items,total,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind("DA-ARCHIVE",id,crypto.randomUUID(),"archive@example.test",JSON.stringify([item]),item.total,"completed",created,created).run();
  await db.prepare("INSERT INTO shop_cart_items (account_id,product_id,months,quantity) VALUES (?,?,?,?)")
    .bind(id,item.productId,1,1).run();
  await save("inventory",{sku:"creative-cloud|1",lines:"archive1|demo"});
  const current=await get("/cart",buyer);
  assert.equal(current.count,1);
  assert.equal((await get("/orders",buyer)).orders[0].id,"DA-ARCHIVE");
  const order=await api("/orders",{scope:id,requestId:crypto.randomUUID(),recipient:"archive@example.test",quote:JSON.stringify(current.items)},buyer);
  assert.equal(order.status,200);
  assert.equal((await get("/cart",buyer)).count,0);
  assert.equal((await get("/orders",buyer)).orders.length,2);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM shop_orders").bind().first()).n,1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM shop_cart_items").bind().first()).n,1);
  for(let i=1;i<=11;i++) await save("members",{action:"deposit",id,amount:1000,reason:"Nạp đợt "+i});
  const report=await get("/admin/dashboard?days=7",owner);
  assert.equal(report.series.length,7);
  assert.equal(report.kpi.monthSales,349000);
  assert.equal(report.kpi.orders,2);
  assert.equal(report.kpi.monthDeposit,11000);
  assert.equal(report.recent.length,10);
  assert.equal((await get("/admin/members?id="+id)).wallet.length,11);
  assert.equal((await get("/admin/orders?from=2099-10-10")).count,0);
  assert.equal((await get("/admin/orders?to=2020-01-01")).count,0);
  assert.equal((await get("/admin/orders?status=completed")).count,1);
});
test("A fixed voucher can be updated, disabled, removed and never makes a quote negative",async t=>{
  const {api,id,save,buyer,get}=await operationFixture(t);
  await save("inventory",{sku:"creative-cloud|1",lines:"voucher1|demo"});
  const cart=(await api("/cart",{scope:id,action:"add",productId:"creative-cloud",months:1},buyer)).data;
  const quote=()=>api("/quote",{scope:id,code:"TRU",quote:JSON.stringify(cart.items)},buyer);
  const voucher={action:"voucher",code:"TRU",kind:"fixed",minimum:500000,limit:2,expiry:"2099-01-31",value:500000,enabled:true};
  assert.equal((await save("settings",voucher)).status,200);
  assert.equal((await quote()).data.error,"voucher_minimum");
  voucher.id=(await get("/admin/settings")).vouchers[0].id;
  voucher.minimum=0;
  assert.equal((await save("settings",voucher)).status,200);
  assert.equal((await quote()).data.total,0);
  assert.equal((await save("settings",{...voucher,enabled:false})).status,200);
  assert.equal((await quote()).data.error,"voucher_invalid");
  assert.equal((await save("settings",{action:"deleteVoucher",id:voucher.id,reason:"Dừng mã"})).status,200);
  assert.equal((await get("/admin/settings")).vouchers.length,0);
});

test("Only admins see variant costs. Refresh and outages do not alter the saved plan or price",async t=>{
  const {api,get,owner,buyer,id}=await operationFixture(t);
  const provider=roboticStub(t);
  const save=body=>api("/admin/products",body,owner);
  const plan={productId:"creative-cloud",months:1,planName:"Tên riêng",price:159000,revision:0,source:{productId:"p1",variantId:"v1"}};
  const first=(await save(plan)).data;
  assert.ok(first.version);
  await save({...plan,months:3,planName:"Nhóm",version:first.version,source:{...plan.source,variantId:"v2"}});
  assert.equal((await api("/admin/products",undefined,buyer)).status,403);
  assert.equal((await api("/admin/supplier?id=p1",undefined,buyer)).status,403);
  const count=provider.calls.length;
  const stored=await get("/admin/products");
  assert.deepEqual(stored.items.slice(0,2).map(p=>p.source.costVnd),[123456,321000]);
  assert.equal(provider.calls.length,count);
  const cart=(await api("/cart",{action:"add",scope:id,productId:plan.productId,months:1},buyer)).data;
  assert.equal(cart.subtotal,159000);
  for(const data of [cart,await get("/catalog",buyer),await get("/prices",buyer)]){
    assert.doesNotMatch(JSON.stringify(data),/costVnd|123456|321000|Provider title|Standard|private note/);
  }
  const refreshed=async()=>(await get("/admin/products?refresh=1")).items.find(p=>p.months===1);
  provider.prices={VND:151111,usd:7};
  const current=await refreshed();
  assert.deepEqual([current.source.costVnd,current.price,current.planName,current.revision],[151111,159000,"Tên riêng",first.revision]);
  assert.equal((await get("/admin/supplier?id=p1")).variants[0].costVnd,151111);
  for(const invalid of [{usd:12},{vnd:0},{vnd:-5},{}]){
    provider.prices=invalid;
    assert.equal((await refreshed()).source.costVnd,null);
  }
  provider.prices={vnd:140000};
  assert.equal((await refreshed()).source.costVnd,140000);
  provider.offline=true;
  const offline=await refreshed();
  assert.equal(offline.source.costVnd,null);
  assert.equal(offline.price,159000);
});

test("Parent products, per-plan prices and regrouping keep SKUs fixed, old quotes expire and orders keep their labels",async t=>{
  const {api,get,owner,save,buyer,id,buyerAccount}=await operationFixture(t);
  const post=async body=>api("/admin/products",body,owner);
  const create={action:"plan",name:"Studio",planName:"Cá nhân",price:170000,visible:true,revision:0,version:0};
  assert.equal((await api("/admin/products",create,buyer)).status,403);
  const p=(await post(create)).data;
  assert.ok(p.groupId);
  const child={...create,groupId:p.groupId,planName:"Nhóm",price:230000,version:p.version};
  const q=(await post(child)).data;
  assert.equal(q.groupId,p.groupId);assert.notEqual(q.productId,p.productId);
  assert.equal((await post(child)).status,409);
  assert.equal((await post({...child,version:q.version})).data.error,"plan_duplicate");
  const rows=async()=>(await get("/catalog",buyer)).items.filter(r=>r.groupId===p.groupId);
  assert.deepEqual((await rows()).map(r=>r.price),[170000,230000]);
  const sku=q.productId+"|1";
  const add=()=>api("/cart",{action:"add",scope:id,productId:q.productId,months:1},buyer);
  assert.equal((await add()).data.error,"stock_limit");
  await save("inventory",{sku,lines:"member1|demo"});
  const old=(await add()).data;
  assert.equal(old.items[0].planName,"Nhóm");
  const rename=(await post({action:"rename",groupId:p.groupId,name:"Studio Pro",description:"Nhóm và cá nhân",version:q.version})).data;
  assert.equal((await rows()).every(r=>r.name==="Studio Pro"),true);
  const view=(await get("/admin/products")).items.find(i=>i.productId===q.productId);
  const edit=(await post({...view,action:"plan",price:225000,version:rename.version})).data;
  const form={requestId:crypto.randomUUID(),recipient:buyerAccount.email,scope:id,quote:JSON.stringify(old.items)};
  assert.equal((await api("/orders",form,buyer)).data.error,"cart_changed");
  const cart=await get("/cart",buyer);
  assert.equal(cart.subtotal,225000);assert.equal(cart.items[0].name,"Studio Pro");
  const placed=await api("/orders",{...form,quote:JSON.stringify(cart.items)},buyer);
  assert.equal(placed.status,200);
  assert.equal((await post({...edit,action:"plan",groupId:"creative-cloud",planName:"Studio",visible:false})).status,200);
  assert.equal((await rows()).length,1);
  const frozen=(await get("/orders",buyer)).orders[0].items[0];
  assert.equal(frozen.name,"Studio Pro");assert.equal(frozen.planName,"Nhóm");
  assert.equal((await get("/admin/inventory?status=Reserved")).rows[0].sku,sku);
});
test("Supplier + local stock, shared variant demand, mixed fulfillment, archive, restore and access checks",async t=>{
  const {api,get,save,owner,buyer,id,buyerAccount,db}=await operationFixture(t);
  const provider=roboticStub(t);provider.count=2;
  const post=body=>api("/admin/products",body,owner);
  const source={productId:"p1",variantId:"v1"};
  const a=(await post({productId:"creative-cloud",months:1,price:120000,planName:"Basic",revision:0,source})).data;
  const b=(await post({productId:"creative-cloud",months:3,revision:0,source,version:a.version})).data;
  const sku="creative-cloud|1";
  const put=lines=>save("inventory",{sku,lines});
  assert.equal((await put("q1|demo\nq2|demo")).status,200);
  const summary=async()=>(await get("/admin/products")).items.find(r=>r.months===1);
  const product=await summary();
  assert.deepEqual([product.remote,product.local,product.quantity],[2,2,4]);
  assert.equal((await get("/prices")).prices["creative-cloud"][1],120000);
  const customer=(await get("/catalog",buyer)).items.find(i=>i.months===1);
  assert.equal(customer.quantity,4);
  assert.ok(!("source" in customer)&&!("remote" in customer)&&!("local" in customer));
  const account=(await get("/admin/inventory")).rows[0];
  const cmd={action:"archive",reason:"Ngừng bán",id:account.id};
  assert.equal((await api("/admin/inventory",cmd,buyer)).status,403);
  assert.equal((await save("inventory",cmd)).status,200);
  assert.equal((await summary()).quantity,3);
  assert.equal((await get("/admin/inventory")).count,1);
  assert.equal((await get("/admin/inventory?status=Deleted")).rows[0].login,account.login);
  assert.equal((await save("inventory",{...cmd,action:"restore"})).status,200);
  assert.equal((await summary()).quantity,4);
  const add=months=>api("/cart",{scope:id,action:"add",productId:a.productId,months},buyer);
  for(const m of [1,1,3,1]) assert.equal((await add(m)).status,200);
  assert.equal((await add(3)).data.error,"stock_limit");
  assert.equal((await add(1)).data.error,"stock_limit");
  const cart=await get("/cart",buyer);
  const order=(await api("/orders",{scope:id,quote:JSON.stringify(cart.items),recipient:buyerAccount.email,requestId:crypto.randomUUID()},buyer)).data.order;
  assert.ok(b.version);assert.equal(order.items[0].held,2);
  assert.equal((await save("inventory",cmd)).status,409);
  const act=(action,from)=>save("orders",{id:order.id,action,from,reason:"Thử nghiệm"});
  await act("paid","pending");
  assert.equal((await act("deliver","paid")).data.error,"empty_stock");
  assert.equal((await get("/admin/inventory?status=Reserved")).count,2);
  await put("q3|demo");
  await save("inventory",{sku:"creative-cloud|3",lines:"other|test"});
  assert.equal((await act("deliver","paid")).status,200);
  assert.equal((await get("/admin/inventory?status=Delivered")).count,4);
  assert.equal((await save("inventory",cmd)).status,409);
  assert.equal((await summary()).quantity,2);
  await put("spare|demo");
  provider.offline=true;
  await db.prepare("UPDATE shop_stock_cache SET updated=0").bind().run();
  const offline=(await get("/admin/products?refresh=1")).items.find(i=>i.months===1);
  assert.deepEqual([offline.remote,offline.local,offline.quantity],[null,1,1]);
  assert.equal((await add(1)).status,200);
  assert.equal((await add(1)).data.error,"stock_limit");
  assert.equal((await get("/admin/logs")).rows.filter(r=>["archive","restore"].includes(r.action)).length,2);
  assert.ok(provider.calls.every(p=>p.startsWith("/api/v2/products")));
});

test("A supplier-only account plan mirrors remote stock and shares the same variant limit",async t=>{
  const {api,get,save,owner,buyer,id}=await operationFixture(t);
  const provider=roboticStub(t);
  provider.count=2;
  const source={productId:"p1",variantId:"v1"};
  const post=body=>api("/admin/products",body,owner);
  const created=await post({name:"Tài khoản NCC",planName:"Cá nhân",price:159000,visible:true,
    source,supplierOnly:true,revision:0,version:0});
  assert.equal(created.status,200);
  const {productId,months,version}=created.data;
  const mapped=await post({productId:"creative-cloud",months:3,source,supplierOnly:true,revision:0,version});
  assert.equal(mapped.status,200);
  assert.equal((await save("inventory",{sku:productId+"|"+months,lines:"held-for-delivery|demo"})).status,200);
  const view=async (path,session=owner)=>(await get(path,session)).items.find(p=>p.productId===productId);
  const plan=await view("/admin/products");
  assert.deepEqual([plan.remote,plan.local,plan.quantity,plan.supplierOnly],[2,1,2,true]);
  assert.equal((await view("/catalog",buyer)).quantity,2);
  const add=(p,m)=>api("/cart",{action:"add",scope:id,productId:p,months:m},buyer);
  assert.equal((await add(productId,months)).status,200);
  assert.equal((await add("creative-cloud",3)).status,200);
  assert.equal((await add(productId,months)).data.error,"stock_limit");
  provider.count=1;
  assert.equal((await view("/admin/products?refresh=1")).quantity,1);
  assert.equal((await view("/catalog",buyer)).quantity,1);
  assert.equal((await get("/cart",buyer)).canCheckout,false);
  provider.offline=true;
  const offline=await view("/admin/products?refresh=1");
  assert.deepEqual([offline.remote,offline.local,offline.quantity],[null,1,null]);
});

test("Existing plans and supplier links migrate on first edit. All product changes are audited and standalone pricing is disabled",async t=>{
  const {api,get,owner,buyer,env,save,db}=await operationFixture(t);
  roboticStub(t);
  const legacy={...owner,env:ownerEnv};
  const link={productId:"p1",variantId:"v1"};
  const old=(await api("/admin/products",{name:"Gói cũ",price:75000,visible:true,source:link,revision:0},legacy)).data;
  const prices=(await api("/prices",undefined,legacy)).data.prices["creative-cloud"];
  await api("/admin/prices",{productId:"creative-cloud",version:0,prices:{...prices,6:1450000}},legacy);
  const initial=(await get("/admin/products")).items;
  assert.equal(initial.find(p=>p.months===6).price,1450000);
  assert.equal((await api("/admin/prices",{},owner)).status,410);
  const edit={action:"rename",groupId:"creative-cloud",name:"Bộ công cụ",version:0};
  const results=await Promise.all([api("/admin/products",edit,owner),api("/admin/products",edit,owner)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const renamed=(await get("/admin/products")).items;
  assert.ok(renamed.filter(r=>r.groupId==="creative-cloud").every(p=>p.name==="Bộ công cụ"));
  assert.equal(renamed.find(r=>r.productId===old.productId).source.variantId,"v1");
  assert.equal((await get("/admin/logs")).rows.filter(l=>l.action==="product").length,1);
  assert.equal((await get("/catalog",buyer)).items.find(p=>p.months===6).price,1450000);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM shop_products").bind().first()).n,1);
  assert.equal((await save("inventory",{sku:old.productId+"|1",lines:"original|sample"})).status,200);
  assert.equal((await get("/catalog",buyer)).items.find(r=>r.productId===old.productId).quantity,5);
  assert.ok(!Buffer.from(await (await env.BUCKET.get()).arrayBuffer()).includes(Buffer.from("Bộ công cụ")));
});

test("Malformed price and order snapshots fail closed without replacing stored data", async t => {
  const db = localStore();
  const { api, owner } = await ownerFixture(t, db);
  const { login } = await shopper(api, "snapshot@example.com");
  const accountId = (await api("", undefined, login)).data.cart.scope;
  const requestId = crypto.randomUUID();
  await db.prepare(
    "INSERT INTO shop_orders(id,account_id,request_id,recipient,items,total,mode,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)"
  ).bind("DA-BADSNAPSHOT", accountId, requestId, "snapshot@example.com", "{malformed", 1000, "demo", "pending", 1, 1).run();
  const orderRead = await api("/orders", undefined, login);
  assert.equal(orderRead.status, 503);
  assert.deepEqual(orderRead.data, { error: "store_unavailable" });
  const storedOrder = await db.prepare("SELECT items FROM shop_orders WHERE id=?").bind("DA-BADSNAPSHOT").first();
  assert.equal(storedOrder.items, "{malformed");

  await db.prepare("INSERT INTO shop_price_versions(version,prices,created_at) VALUES(?,?,?)")
    .bind(1, "{malformed", 1).run();
  const priceRead = await api("/admin/prices", undefined, owner);
  assert.equal(priceRead.status, 503);
  assert.deepEqual(priceRead.data, { error: "store_unavailable" });
  const storedPrice = await db.prepare("SELECT prices FROM shop_price_versions WHERE version=1").bind().first();
  assert.equal(storedPrice.prices, "{malformed");
});

test("Older incomplete price snapshots keep their edited values and fill only missing defaults", async t => {
  const db = localStore();
  const { api, owner } = await ownerFixture(t, db);
  await db.prepare("INSERT INTO shop_price_versions(version,prices,created_at) VALUES(?,?,?)")
    .bind(1, JSON.stringify({ "creative-cloud": { 1: 123000 } }), 1).run();
  const current = (await api("/admin/prices", undefined, owner)).data.current;
  assert.equal(current.version, 1);
  assert.equal(current.prices["creative-cloud"][1], 123000);
  assert.equal(current.prices["creative-cloud"][3], 1047000);
  assert.equal(current.prices["creative-cloud"][12], 4188000);
});
