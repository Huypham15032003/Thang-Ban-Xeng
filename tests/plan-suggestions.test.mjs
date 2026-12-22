import test from "node:test";
import assert from "node:assert/strict";
import {comparePrice,readPrice,suggestPlan} from "../web/assets/js/plan-suggestions.js";

test("Recommendations use the chosen variant title and round markup up to whole VND",()=>{
  assert.deepEqual(suggestPlan({title:"  Pro \n 3 tháng ",costVnd:100000},"Studio"),
    {name:"Pro 3 tháng",shortened:false,cost:100000,price:110000});
  assert.equal(suggestPlan({costVnd:123456}).price,135802);
  assert.equal(suggestPlan({costVnd:100},"",15).price,115);
  assert.equal(suggestPlan({costVnd:100},"",20).price,120);
  assert.equal(suggestPlan({title:"   "},"Bộ công cụ").name,"Bộ công cụ");
  assert.equal(suggestPlan({title:"a".repeat(79)+"🌞"}).name,"a".repeat(79));
  const long="Doanh nghiệp · Creative Cloud cho nhóm tối đa 20 người · 24 tháng · Bảo hành";
  const shortened=suggestPlan({title:long+" trong suốt thời hạn"});
  assert.equal(shortened.name,long);
  assert.equal(shortened.shortened,true);
});

test("Missing or unusable VND costs cannot suggest a price",()=>{
  for(const costVnd of [null,undefined,NaN,0,-1,"200",Infinity,9_999_999_999]){
    const result=suggestPlan({title:"Personal",costVnd});
    assert.equal(result.name,"Personal");
    assert.equal(result.price,null);
  }
  assert.equal(comparePrice(99000,suggestPlan({})),null);
});

test("A draft is compared with cost and the selected suggestion without changing its price",()=>{
  const suggested=suggestPlan({costVnd:100000});
  assert.deepEqual(comparePrice(readPrice(" 120.000 "),suggested),{delta:20000,percent:20,vsSuggestion:10000});
  assert.deepEqual(comparePrice(98750,suggested),{delta:-1250,percent:-1.25,vsSuggestion:-11250});
  assert.deepEqual(comparePrice(100000,suggested),{delta:0,percent:0,vsSuggestion:-10000});
  assert.equal(comparePrice(readPrice("110000"),suggested).vsSuggestion,0);
  assert.equal(readPrice("9.999.999.999"),9999999999);
  for(const invalid of ["","0","1,000","1.23","-5","1e5","10.000.000.000"]){
    assert.equal(readPrice(invalid),null);
    assert.equal(comparePrice(readPrice(invalid),suggested),null);
  }
});
