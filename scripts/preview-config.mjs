import {readFileSync} from "node:fs";
import {parseEnv} from "node:util";
import {dirname,join} from "node:path";

export function previewConfig(path=".env.local",shell=process.env) {
  function read(file) {
    try {
      return parseEnv(readFileSync(file,"utf8"));
    } catch (err) {
      if (err.code==="ENOENT") return {};
      throw err;
    }
  }
  const settings=()=>({...read(join(dirname(path),".env")),...read(path)});
  // Login settings stay fixed for existing sessions. Read the supplier key
  // on demand so editing it doesn't require restarting the in-memory shop.
  const initial=settings();
  const paymentKeys=["VIETQR_ENABLED","VIETQR_BANK_ID","VIETQR_ACCOUNT_NO","VIETQR_ACCOUNT_NAME",
    "SEPAY_GATEWAY","SEPAY_WEBHOOK_SECRET"];
  return {
    payment:Object.fromEntries(paymentKeys.map(key=>[key,shell[key]??initial[key]])),
    PORT:shell.PORT ?? initial.PORT,
    GOOGLE_CLIENT_ID:shell.GOOGLE_CLIENT_ID ?? initial.GOOGLE_CLIENT_ID,
    SHOP_ADMIN_GOOGLE_EMAIL:shell.SHOP_ADMIN_GOOGLE_EMAIL ?? initial.SHOP_ADMIN_GOOGLE_EMAIL,
    supplierKey:()=>shell.ROBOTICVN_API_KEY?.trim() || settings().ROBOTICVN_API_KEY?.trim()
  };
}
