// Standalone catalog export. Read supplier metadata only, using the shop's normal
// parser, request budget and price calculation. Never query any customer account.
import {mkdir, writeFile} from "node:fs/promises";
import {localStore} from "./local-store.mjs";
import {previewConfig} from "./preview-config.mjs";
import {inventory} from "../worker/inventory.js";
import {catalog} from "../web/assets/js/catalog.js";
import {imageFor} from "../web/assets/js/product-art.js";

const config=previewConfig();
const env={ROBOTICVN_API_KEY:config.supplierKey()};
if (!env.ROBOTICVN_API_KEY) throw Error("Missing ROBOTICVN_API_KEY");
const db=localStore();
const markup=Number(process.argv[2]??30);
const stock=inventory({env,catalog,now:()=>Math.floor(Date.now()/1000),
  sql:(query,...args)=>db.prepare(query).bind(...args),fail:code=>{throw Error(code);},importTimeBudgetMs:35000});
try {
  const fetched=[];
  let offset=0;
  for (;;) {
    const batch=await stock.fetchSupplierImportBatch({markup,offset,batchSize:25});
    if (batch.fatalError || batch.rateLimited || batch.errors.length || !batch.processed) {
      throw Error(batch.fatalError?.message || batch.errors[0]?.error || "Incomplete supplier response");
    }
    fetched.push(...batch.fetched);
    console.log(`${fetched.length}/${batch.total} products`);
    if (batch.done) {
      if (new Set(fetched.map(f=>f.detail.id)).size!==batch.total) throw Error("Catalog changed during export");
      break;
    }
    if (batch.nextOffset<=offset) throw Error("No progress");
    offset=batch.nextOffset;
  }
  const {records,skippedMissingPrice}=stock.mergeSupplierImport([],fetched,{markup});
  const variants=new Map(records.map(row=>[row.supplier_id+"|"+row.variant_id,row]));
  const products=fetched.map(({detail:product})=>{
    const {id,title,description,category,updated}=product;
    const plans=product.variants.map(v=>{
      const row=variants.get(id+"|"+v.id);
      return {id:row?.product_id??null,sourceVariant:v.id,sourceTitle:v.title,
        name:row?.planName??v.title,months:row?.months??null,price:row?.price??null,
        quantity:v.available_quantity,inStock:v.in_stock};
    });
    const group=records.find(row=>row.supplier_id===id);
    return {id:group?.groupId??null,sourceId:id,name:title,description:group?.description??description.slice(0,600),
      category,image:imageFor(title),stockCheckedAt:updated,plans};
  });
  // No API keys, costs, delivery instructions, private notes, or account credentials.
  const snapshot={source:"ROBOTICVN",savedAt:new Date().toISOString(),currency:"VND",markup,products};
  const path=".local-shop/catalog/roboticvn-"+snapshot.savedAt.replace(/[:.]/g,"-")+".json";
  await mkdir(".local-shop/catalog",{recursive:true});
  await writeFile(path,JSON.stringify(snapshot,null,2)+"\n",{flag:"wx",mode:0o600});
  console.log({path,products:products.length,plans:records.length,skippedMissingPrice});
} finally {
  db.close();
}
