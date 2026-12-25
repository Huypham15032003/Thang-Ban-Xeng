// Local asset names stay independent of temporary catalog UUIDs and plan renames.
export const artwork = [
  "chatgpt","capcut","grok","netflix","elevenlabs","zoom","office-365","veo-4",
  "muse-ai","gemini","duolingo","adobe","canva","claude","suno","meitu",
  "kling","wink","hma","youtube","heygen","gamma-ai","key-windows","surfshark",
  "express-vpn","proton","spotify","dreamina","runway","figma","kimi","icloud",
  "qwen","scribd","turnitin","quizlet","elsa-speak","krea-ai","notion","wordwall",
  "vidiq","nord-vpn","coursera","grammarly","autodesk","artcraft","pippit","hanzii",
  "discord-nitro","pollo-ai","manus","akool","galaxy-play","cursor","trading-view","perplexity",
  "leonardo-ai","higgsfield","kiro","open-art","artlist","pixverse","test-api","creative-cloud"
];
const normalized = value => String(value||"").toLowerCase().replace(/[^a-z0-9]/g,"");
const byName = new Map(artwork.map(key=>[normalized(key),key]));
byName.set("cousera","coursera");
byName.set("adobecreativecloudfullapp","creative-cloud");

export function artKey(name,groupId) {
  return groupId==="creative-cloud" ? groupId : byName.get(normalized(name));
}

export function imageFor(name,groupId) {
  const key=artKey(name,groupId);
  return key ? "assets/images/products/"+key+".webp" : "assets/images/products/product-spectrum.webp";
}
