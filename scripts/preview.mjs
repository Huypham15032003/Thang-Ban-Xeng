// Local preview only. Set GOOGLE_CLIENT_ID and SHOP_ADMIN_GOOGLE_EMAIL to test admin sign-in.
import {createServer} from "node:http";
import {localStore} from "./local-store.mjs";
import {localEnvironment} from "./local-objects.mjs";
import {previewConfig} from "./preview-config.mjs";
import {latestListings} from "./preview-catalog.mjs";
import "./build.mjs";
const {default:worker}=await import("../dist/server/index.js");
const db=localStore();
const local=localEnvironment();
local.previewListings=await latestListings();
if (local.previewListings.length) console.log("Local catalog",local.previewListings.length,"plans");
const config=previewConfig();
if (!config.supplierKey()) console.warn("RoboticVN: missing ROBOTICVN_API_KEY. Set it in .env.local and refresh the supplier page.");
const opt=flag=>process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag)+1] : undefined;
const port=Number(opt("--port") || config.PORT || 8001);
const publicOrigin=opt("--public-origin");
const publicUrl=publicOrigin ? new URL(publicOrigin) : null;
const webhookOnly=process.argv.includes("--webhook-only");
if(webhookOnly&&!publicUrl) throw new Error("--webhook-only requires --public-origin");
if (publicUrl && (publicUrl.protocol!=="https:" || publicUrl.origin!==publicOrigin))
  throw new Error("--public-origin must be an HTTPS origin without a path");
createServer(async(req,res)=>{
  try {
    const host=req.headers.host;
    const localOrigin="http://127.0.0.1:"+port;
    const origin=host===publicUrl?.host ? publicOrigin :
      host==="localhost:"+port ? "http://localhost:"+port :
      host==="127.0.0.1:"+port ? localOrigin : null;
    if(publicUrl && !origin){res.writeHead(421);res.end();return;}
    if(!req.url?.startsWith("/") || req.url.startsWith("//")){res.writeHead(400);res.end();return;}
    if(webhookOnly && origin===publicOrigin && (req.method!=="POST" || req.url!=="/api/webhooks/sepay")){
      res.writeHead(404);res.end();return;
    }
    const headers = new Headers(req.headers);
    for (const key of [...headers.keys()]) if (key.startsWith("oai-authenticated-user-")) headers.delete(key);
    headers.set("oai-authenticated-user-id","local-preview");
    headers.set("oai-authenticated-user-email","seedy@sites.test");
    headers.set("oai-authenticated-user-full-name",encodeURIComponent("Khách thử nghiệm"));
    headers.set("oai-authenticated-user-full-name-encoding","percent-encoded-utf-8");
    const method=req.method;
    const request=new Request((origin || "http://"+host)+req.url,{method,headers,duplex:"half",
      body:["POST","PUT","PATCH"].includes(method)?req:undefined});
    let supplierKey;
    const result=await worker.fetch(request,{...local,...config.payment,DB:db,GOOGLE_CLIENT_ID:config.GOOGLE_CLIENT_ID,
      SHOP_ADMIN_GOOGLE_EMAIL:config.SHOP_ADMIN_GOOGLE_EMAIL,
      get ROBOTICVN_API_KEY(){return supplierKey??=config.supplierKey()||"";},
      SHOP_ADMIN_SITE_USER:"local-preview",SHOP_ADMIN_EMAIL:"seedy@sites.test"});
    res.statusCode=result.status;
    for (const [key,value] of result.headers) if (key!=="set-cookie") res.setHeader(key,value);
    if (result.headers.getSetCookie().length) res.setHeader("set-cookie",result.headers.getSetCookie());
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch {res.writeHead(500);res.end();}
}).listen(port,opt("--host") || "127.0.0.1",()=>console.log("Preview listening on "+port));
