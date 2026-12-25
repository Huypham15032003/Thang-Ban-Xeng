// Only the receiving account is public. Never return the webhook secret in a quote or receipt.
export function transferConfig(env) {
  const value=key=>typeof env[key]==="string"?env[key].trim():"";
  const enabled=value("VIETQR_ENABLED").toLowerCase();
  if(!enabled || enabled==="false") return {mode:"demo"};
  const bankId=value("VIETQR_BANK_ID"), accountNo=value("VIETQR_ACCOUNT_NO");
  const accountName=value("VIETQR_ACCOUNT_NAME"), gateway=value("SEPAY_GATEWAY");
  if(enabled!=="true" || !/^[a-z0-9]{2,24}$/i.test(bankId) || !/^\d{1,19}$/.test(accountNo) ||
    !accountName || accountName.length>100 || /[\x00-\x1f]/.test(accountName) ||
    !gateway || gateway.length>80 || value("SEPAY_WEBHOOK_SECRET").length<32)
    return {mode:"unavailable"};
  return {mode:"vietqr",bank:{bankId,accountNo,accountName,gateway}};
}

// Signatures cover the original bytes, including all whitespace and the timestamp.
export async function verifySePay(headers,body,secret,now) {
  const timestamp=headers.get("X-SePay-Timestamp")||"";
  const signature=/^sha256=([a-f0-9]{64})$/i.exec(headers.get("X-SePay-Signature")||"");
  if(!signature || !/^\d{10}$/.test(timestamp) || Math.abs(now-Number(timestamp))>300) return false;
  const enc=new TextEncoder(), prefix=enc.encode(timestamp+".");
  const data=new Uint8Array(prefix.length+body.length);
  data.set(prefix);data.set(body,prefix.length);
  const key=await crypto.subtle.importKey("raw",enc.encode(secret.trim()),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const mac=Uint8Array.from(signature[1].match(/../g),s=>parseInt(s,16));
  return crypto.subtle.verify("HMAC",key,mac,data);
}

export function sePayTransfer(event) {
  const {id,transferType,transferAmount,accountNumber,gateway,content,code,currency}=event;
  if(!Number.isSafeInteger(id)||id<1 || transferType!=="in" ||
     !Number.isSafeInteger(transferAmount)||transferAmount<1 || (currency!=null&&currency!=="VND") ||
     typeof accountNumber!=="string" || typeof gateway!=="string" || typeof content!=="string") return null;
  // Banks sometimes decorate the memo. Reject partial matches and ambiguous instructions.
  const codes=content.toUpperCase().match(/\bDH\d+\b/g);
  if(codes?.length!==1 || codes[0].length!==16 ||
    (code!=null && code!=="" && (typeof code!=="string" || code.toUpperCase()!==codes[0]))) return null;
  return {id,amount:transferAmount,accountNo:accountNumber,gateway:gateway.trim(),orderId:codes[0]};
}
