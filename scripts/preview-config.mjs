import {readFileSync} from "node:fs";
import {parseEnv} from "node:util";

export function previewConfig(path=".env.local",shell=process.env) {
  function settings() {
    try {
      return parseEnv(readFileSync(path,"utf8"));
    } catch (err) {
      if (err.code==="ENOENT") return {};
      throw err;
    }
  }
  // Login settings stay fixed for existing sessions. Read the supplier key
  // on demand so editing it doesn't require restarting the in-memory shop.
  const initial=settings();
  return {
    PORT:shell.PORT ?? initial.PORT,
    GOOGLE_CLIENT_ID:shell.GOOGLE_CLIENT_ID ?? initial.GOOGLE_CLIENT_ID,
    SHOP_ADMIN_GOOGLE_EMAIL:shell.SHOP_ADMIN_GOOGLE_EMAIL ?? initial.SHOP_ADMIN_GOOGLE_EMAIL,
    supplierKey:()=>shell.ROBOTICVN_API_KEY?.trim() || settings().ROBOTICVN_API_KEY?.trim()
  };
}
