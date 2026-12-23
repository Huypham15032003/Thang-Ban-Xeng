import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {connectRoboticVN} from "../scripts/connect-roboticvn.mjs";
import {previewConfig} from "../scripts/preview-config.mjs";

function tempConfig(t) {
  const dir=mkdtempSync(join(tmpdir(),"shop-connect-"));
  const file=join(dir,".env.local");
  t.after(()=>{
    assert.deepEqual(readdirSync(dir),[".env.local"]);
    unlinkSync(file);
    rmdirSync(dir);
  });
  return file;
}

test("Local setup checks the catalog before replacing only the supplier key",async t=>{
  const file=tempConfig(t);
  const config=previewConfig(file,{});
  const provider=t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(new URL(url).origin,"https://api.roboticvn.com");
    assert.equal(new URL(url).pathname,"/api/v2/products");
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"manual");
    assert.equal(options.headers["x-api-key"],"test#key$&");
    return Response.json({data:[],meta:{count:0}});
  });
  assert.equal(await connectRoboticVN("test#key$&",file),0);
  assert.equal(config.supplierKey(),"test#key$&");
  const before="# local\r\nGOOGLE_CLIENT_ID=example\r\nROBOTICVN_API_KEY=old\r\nSHOP_ADMIN_GOOGLE_EMAIL=owner@example.test";
  writeFileSync(file,before);
  assert.equal(await connectRoboticVN(" test#key$& ",file),0);
  assert.equal(readFileSync(file,"utf8"),before.replace("=old",()=>"='test#key$&'"));
  assert.equal(provider.mock.calls.length,2);
});

test("Invalid input, refused keys and supplier outages keep the previous configuration",async t=>{
  const file=tempConfig(t);
  const before="ROBOTICVN_API_KEY=previous\n";
  writeFileSync(file,before);
  let status=401;
  const provider=t.mock.method(globalThis,"fetch",async()=>new Response("untrusted response",{status}));
  for (const key of ["", "a\nOTHER=b", "bad value"]) assert.equal(await connectRoboticVN(key,file),1);
  assert.equal(provider.mock.calls.length,0);
  for (const [code,expected] of [[401,2],[403,2],[429,3],[302,4],[503,4],[200,4]]) {
    status=code;
    assert.equal(await connectRoboticVN("test-key",file),expected);
    assert.equal(readFileSync(file,"utf8"),before);
  }
});
