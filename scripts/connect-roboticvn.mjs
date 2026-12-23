import {readFileSync, writeFileSync, renameSync, unlinkSync} from "node:fs";
import {parseEnv} from "node:util";
import {localStore} from "./local-store.mjs";
import {inventory} from "../worker/inventory.js";

// The Windows dialog passes the key over a private pipe. Never print the key
// or provider response, including on rejected requests.
export async function connectRoboticVN(input, path=".env.local") {
  const key=input.trim();
  if (!/^[!-~]{1,4096}$/.test(key)) return 1;
  const db=localStore();
  try {
    const stock=inventory({
      env:{ROBOTICVN_API_KEY:key},
      sql:(query,...args)=>db.prepare(query).bind(...args),
      now:()=>Math.floor(Date.now()/1000),
      fail:code=>{throw new Error(code);}
    });
    await stock.supplier(new URLSearchParams());
  } catch (err) {
    if (err.message==="supplier_access") return 2;
    if (err.message==="supplier_limit") return 3;
    return 4;
  } finally {
    db.close();
  }

  let original="";
  try {
    original=readFileSync(path,"utf8");
  } catch (err) {
    if (err.code!=="ENOENT") throw err;
  }
  const newline=original.includes("\r\n")?"\r\n":"\n";
  const quote=key.includes("'")?'"':"'";
  const line="ROBOTICVN_API_KEY="+quote+key+quote;
  const assignment=/^[ \t]*(?:export[ \t]+)?ROBOTICVN_API_KEY[ \t]*=[^\r\n]*/gm;
  const updated=assignment.test(original)
    ? original.replace(assignment,()=>line)
    : original+(original && !original.endsWith("\n")?newline:"")+line+newline;
  const parsed=parseEnv(updated);
  if (parsed.ROBOTICVN_API_KEY!==key) return 1;
  for (const [name,value] of Object.entries(parseEnv(original))) {
    if (name!=="ROBOTICVN_API_KEY" && parsed[name]!==value) return 5;
  }
  const temp=path+"."+crypto.randomUUID();
  writeFileSync(temp,updated,{flag:"wx",mode:0o600});
  try {
    renameSync(temp,path);
  } catch (err) {
    unlinkSync(temp);
    throw err;
  }
  return 0;
}

if (import.meta.main) {
  try {
    if (process.stdin.isTTY) throw new Error();
    process.stdin.setEncoding("utf8");
    let input="";
    for await (const chunk of process.stdin) input+=chunk;
    process.exitCode=await connectRoboticVN(input);
  } catch {
    process.exitCode=5;
  }
}
