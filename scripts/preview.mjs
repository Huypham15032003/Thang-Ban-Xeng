// Local preview only. Set GOOGLE_CLIENT_ID and SHOP_ADMIN_GOOGLE_EMAIL to test admin sign-in.
import {createServer} from "node:http";
import {localStore} from "./local-store.mjs";
import {localEnvironment} from "./local-objects.mjs";
import "./build.mjs";
const {default:worker}=await import("../dist/server/index.js");
const db=localStore();
const local=localEnvironment();
const opt=flag=>process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag)+1] : undefined;
const port=Number(opt("--port") || process.env.PORT || 8001);
createServer(async(req,res)=>{
  try {
    const headers = new Headers(req.headers);
    for (const key of [...headers.keys()]) if (key.startsWith("oai-authenticated-user-")) headers.delete(key);
    headers.set("oai-authenticated-user-id","local-preview");
    headers.set("oai-authenticated-user-email","seedy@sites.test");
    headers.set("oai-authenticated-user-full-name",encodeURIComponent("Khách thử nghiệm"));
    headers.set("oai-authenticated-user-full-name-encoding","percent-encoded-utf-8");
    const method=req.method;
    const request=new Request("http://"+req.headers.host+req.url,{method,headers,duplex:"half",
      body:["POST","PUT","PATCH"].includes(method)?req:undefined});
    const result=await worker.fetch(request,{...local,DB:db,GOOGLE_CLIENT_ID:process.env.GOOGLE_CLIENT_ID,
      SHOP_ADMIN_GOOGLE_EMAIL:process.env.SHOP_ADMIN_GOOGLE_EMAIL,
      ROBOTICVN_API_KEY:process.env.ROBOTICVN_API_KEY,
      SHOP_ADMIN_SITE_USER:"local-preview",SHOP_ADMIN_EMAIL:"seedy@sites.test"});
    res.statusCode=result.status;
    for (const [key,value] of result.headers) if (key!=="set-cookie") res.setHeader(key,value);
    if (result.headers.getSetCookie().length) res.setHeader("set-cookie",result.headers.getSetCookie());
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch {res.writeHead(500);res.end();}
}).listen(port,opt("--host") || "127.0.0.1",()=>console.log("Preview listening on "+port));
