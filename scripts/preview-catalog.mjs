import {readdir,readFile} from "node:fs/promises";
import {join} from "node:path";

const uuid=/^account-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const supplierId=value=>typeof value==="string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const validText=(s,n)=>typeof s==="string" && s.length<=n;
function check(valid) {
  if(!valid) throw Error("Invalid catalog export");
}

// Build the existing listing format for a new, empty local preview. Quantities
// are deliberately omitted. Only the shop's normal stock cache can authorize sales.
export function previewListings(snapshot) {
  check(snapshot?.source==="ROBOTICVN" && snapshot.currency==="VND" && Array.isArray(snapshot.products));
  const ids=new Set(),links=new Set(),rows=[];
  for(const product of snapshot.products){
    const {id,sourceId,name,category,description,plans}=product;
    check(supplierId(sourceId) && validText(name,300) && name && validText(category,60) &&
      validText(description,600) && Array.isArray(plans));
    if(!id && plans.every(p=>p.price===null))continue;
    check(uuid.test(id) && plans.some(p=>p.id===id));
    for(const p of plans){
      if(p.price===null) continue;
      const link=sourceId+"|"+p.sourceVariant;
      check(uuid.test(p.id) && supplierId(p.sourceVariant) && !ids.has(p.id) && !links.has(link) &&
        p.months===1 && Number.isSafeInteger(p.price) && p.price>=1 && p.price<=9999999999 &&
        validText(p.name,80) && p.name && validText(p.sourceTitle,300));
      ids.add(p.id);
      links.add(link);
      rows.push({product_id:p.id,months:p.months,groupId:id,name,description,category,planName:p.name,
        price:p.price,visible:/^test\s+api$/i.test(name.trim())?0:1,revision:1,
        supplier_id:sourceId,variant_id:p.sourceVariant,supplier_title:name,variant_title:p.sourceTitle,
        supplierOnly:true,supplierGroupId:sourceId});
    }
  }
  check(rows.length>0);
  return rows;
}

export async function latestListings(dir=".local-shop/catalog") {
  let names;
  try { names=await readdir(dir); }
  catch (error) { if(error.code==="ENOENT") return []; throw error; }
  for(const name of names.filter(n=>/^roboticvn-[0-9TZ-]+\.json$/.test(n)).sort().reverse()){
    try { return previewListings(JSON.parse(await readFile(join(dir,name),"utf8"))); }
    catch { console.warn("Skipped invalid catalog export",name); }
  }
  return [];
}
