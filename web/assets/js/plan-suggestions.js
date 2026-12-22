const maxPrice=9_999_999_999;
export const defaultMarkup=10;

export function readPrice(raw){
  const value=raw.trim();
  if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(value))return null;
  const amount=Number(value.replaceAll(".",""));
  return amount>0 && amount<=maxPrice ? amount : null;
}

export function suggestPlan(variant,productTitle="",markup=defaultMarkup){
  const title=(variant.title?.trim() || productTitle.trim()).replace(/\s+/gu," ");
  // Keep whole words when possible within the form's 80 UTF-16 unit limit.
  const boundary=title.lastIndexOf(" ",80);
  const end=title.length>80 && boundary>=48 ? boundary : 80;
  const name=title.slice(0,end).replace(/[\uD800-\uDBFF]$/,"").trim();
  const cost=Number.isSafeInteger(variant.costVnd)&&variant.costVnd>0?variant.costVnd:null;
  // Calculate in integer đồng. Multiplying by 1.1 can round exact prices up an extra đồng.
  const amount=cost && cost<=maxPrice ? Math.ceil(cost*(100+markup)/100) : null;
  return {name,shortened:name!==title,cost,price:amount && amount<=maxPrice ? amount : null};
}

export function comparePrice(price,{cost,price:recommended}){
  if(!price || !cost)return null;
  const delta=price-cost;
  return {delta,percent:delta*100/cost,vsSuggestion:recommended ? price-recommended : null};
}
