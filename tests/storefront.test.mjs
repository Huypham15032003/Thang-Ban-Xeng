import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {productGroups,visibleGroups,stockLabel} from "../web/assets/js/storefront.js";
import {artwork,imageFor} from "../web/assets/js/product-art.js";
import {previewListings} from "../scripts/preview-catalog.mjs";
import {inventory} from "../worker/inventory.js";

const plan={productId:"a",groupId:"chat",name:"ChatGPT",planName:"Gói một tháng",category:"AI & Công cụ",
  available:true,price:80000,quantity:5};
const other={...plan,productId:"b",groupId:"office",name:"Office 365",category:"Văn phòng & Năng suất",price:20000};

test("Only visible sellable prices count toward the starting price and plan selection",()=>{
  const items=[{...plan,price:10,available:false,quantity:0},plan,other,
    {...plan,price:40000,quantity:2,productId:"c"},{...plan,visible:false},{...plan,deleted:true},null,{...plan,price:NaN}];
  const result=productGroups(items);
  assert.equal(result.length,2);
  assert.equal(result[0].price,40000);
  assert.equal(result[0].plans.length,3);
  assert.equal(result[0].plans[0].productId,"c");
  assert.equal(stockLabel(result[0].plans),"Còn 7 tài khoản");
  assert.equal(items[0].price,10);
  assert.equal(visibleGroups(result,{query:"  van phong "})[0].name,"Office 365");
  assert.equal(visibleGroups(result,{query:"office365"})[0].name,"Office 365");
  assert.equal(visibleGroups(result,{query:"goi mot thang",category:"AI & Công cụ"}).length,1);
  assert.deepEqual(visibleGroups(result,{order:"asc"}).map(g=>g.price),[20000,40000]);
  assert.equal(visibleGroups(result,{query:"missing"}).length,0);
});

test("Out of stock, unverified and partially known groups stay distinct",()=>{
  const sold={...other,available:false,quantity:0};
  const pending={...plan,available:false,quantity:null};
  assert.equal(stockLabel([sold]),"Hết hàng");
  assert.equal(stockLabel([pending,sold]),"Chưa rõ tồn kho");
  assert.equal(stockLabel([pending,plan]),"Còn 5+ tài khoản");
  assert.equal(visibleGroups(productGroups([pending,sold]),{stock:true}).length,0);
});

test("All known products have distinct local WebP files and safe paths",async()=>{
  const hashes=new Set();
  for(const slug of artwork){
    const file=await readFile(new URL("../web/"+imageFor(slug),import.meta.url));
    assert.equal(file.subarray(8,12).toString(),"WEBP");
    hashes.add(createHash("sha256").update(file).digest("hex"));
  }
  assert.equal(hashes.size,artwork.length);
  assert.equal(imageFor("Cousera"),imageFor("Coursera"));
  assert.equal(imageFor("https://example.org/../x"),"assets/images/products/product-spectrum.webp");
  assert.equal(imageFor("Renamed","creative-cloud"),"assets/images/products/creative-cloud.webp");
});

test("Home page targets accounts and has a distinct search title on both previews",async()=>{
  for(const root of ["../web/","../"]){
    const home=await readFile(new URL(root+"index.html",import.meta.url),"utf8");
    const shop=await readFile(new URL(root+"shop.html",import.meta.url),"utf8");
    assert.doesNotMatch(home,/adobe|creative cloud/i);
    assert.match(home,/<title>Mua tài khoản AI/);
    for(const page of [home,shop]){
      assert.equal((page.match(/<h1\b/g)||[]).length,1);
      assert.match(page,/name="description"/);
      assert.match(page,/property="og:image"/);
      assert.doesNotMatch(page,/supplier_id|sourceVariant|costVnd|ROBOTICVN_API_KEY|reseller_notes/);
    }
    assert.notEqual(shop.match(/<title>.*?<\/title>/)[0],home.match(/<title>.*?<\/title>/)[0]);
  }
});

test("Private export restores the original SKU but never restores stale stock as available",()=>{
  const id="account-"+crypto.randomUUID();
  const entry={id,sourceId:"P1",name:"TEST API",category:"Thử nghiệm",description:"",plans:[
    {id,sourceVariant:"V1",sourceTitle:"1M",name:"1M",months:1,price:100,quantity:25,inStock:true}
  ]};
  const saved={source:"ROBOTICVN",currency:"VND",products:[entry]};
  const [row]=previewListings(saved);
  assert.equal(row.product_id,id);
  assert.equal(row.visible,0);
  assert.equal(row.supplierOnly,true);
  assert.equal(row.quantity,undefined);
  assert.equal(row.amounts,undefined);
  assert.throws(()=>previewListings({...saved,products:[entry,entry]}));
  assert.throws(()=>previewListings({...saved,products:[{...entry,sourceId:"../bad"}]}));
});

test("Group stock reads preserve saved shop data and exclude hidden and deleted plans",async()=>{
  const row={product_id:"a",groupId:"a",months:1,visible:1,price:90000,name:"Account"};
  const rows=[row,{...row,product_id:"a2",visible:0},{...row,product_id:"a3",deleted:true},
    {...row,product_id:"b",groupId:"b"}];
  const stock=inventory({env:{previewListings:[{...row,product_id:"preview"}]},catalog:{},
    readShop:async()=>({listings:rows}),now:()=>0,localStock:async()=>new Map()});
  assert.deepEqual((await stock.publicCatalog(["a"])).items.map(p=>p.productId),["a"]);
  assert.deepEqual((await stock.publicCatalog(["b","a"])).items.map(p=>p.productId),["a","b"]);
  assert.deepEqual((await stock.publicCatalog(["absent"])).items,[]);
  assert.equal((await stock.publicCatalog()).items.length,2);
});
