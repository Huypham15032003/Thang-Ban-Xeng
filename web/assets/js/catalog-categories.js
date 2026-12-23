export const defaultCategory = "Khác";

export const knownCategories = [
  "AI & Công cụ",
  "Thiết kế & Đồ họa",
  "Lưu trữ & Cloud",
  "Bảo mật & VPN",
  "Học tập",
  "Giải trí",
  "Mạng xã hội & Liên lạc",
  "Văn phòng & Năng suất",
  defaultCategory
];

const genericPlaceholders = new Set([
  "other",
  "others",
  "khac",
  "uncategorized",
  "chua phan loai",
  "none",
  "null",
  "n/a",
  "na",
  "unknown",
  "misc",
  "general",
  "default"
]);

function fold(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll("đ", "d")
    .replaceAll("Đ", "d")
    .toLowerCase();
}

export function trimText(raw, limit) {
  const clean = String(raw || "").replace(/\s+/gu, " ").trim();
  if (clean.length <= limit) return clean;
  const boundary = clean.lastIndexOf(" ", limit);
  const minBoundary = Math.floor(limit * 0.6);
  const end = boundary >= minBoundary ? boundary : limit;
  return clean.slice(0, end).replace(/[\uD800-\uDBFF]$/, "").trim();
}

export function normalizeCategory(raw) {
  if (typeof raw !== "string") return "";
  const clean = trimText(raw, 60);
  if (!clean) return "";
  const folded = fold(clean);
  if (genericPlaceholders.has(folded)) return "";
  return clean;
}

function readCategoryValue(value) {
  if (typeof value === "string") return normalizeCategory(value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = readCategoryValue(entry);
      if (found) return found;
    }
    return "";
  }
  if (value && typeof value === "object") {
    for (const key of ["name", "title", "label", "category", "category_name"]) {
      const found = readCategoryValue(value[key]);
      if (found) return found;
    }
  }
  return "";
}

export function extractSupplierCategory(item) {
  if (!item || typeof item !== "object") return "";
  for (const key of ["category", "category_name", "categoryName", "categories", "collection", "collection_name", "group_name", "group"]) {
    const found = readCategoryValue(item[key]);
    if (found) return found;
  }
  return "";
}

const titleRules = [
  ["Thử nghiệm", /^test\s+api$/i],
  [
    "AI & Công cụ",
    /\b(?:muse\s+ai|veo\s*\d+|kiro|pixverse|dreamina|open\s*art|higgsfield|qwen|krea|artcraft|pippit|pollo\s+ai|akool|seedance|invideo)\b/i
  ],
  ["Thiết kế & Đồ họa", /\b(?:meitu|wink|artlist)\b/i],
  ["Học tập", /\b(?:wordwall|cousera|hanzii)\b/i],
  ["Mạng xã hội & Liên lạc", /\bvidiq\b/i],
  ["Lưu trữ & Cloud", /\bsupabase\b/i],
  ["Văn phòng & Năng suất", /\btrading\s+view\b/i],
  [
    "AI & Công cụ",
    /\b(?:chatgpt|openai|claude|anthropic|gemini|copilot|cursor|perplexity|midjourney|grok|poe|suno|runway|elevenlabs|leonardo|heygen|windsurf|deepseek|kimi|gamma|quillbot|grammarly|deepl|kling|hailuo|manus|notebooklm|character\.ai|notion\s+ai|ai\s+pro|ai\s+ultra|chatgpt\s+plus|gpt-?\d)\b/i
  ],
  [
    "Bảo mật & VPN",
    /\b(?:vpn|nordvpn|expressvpn|surfshark|cyberghost|proton|mullvad|windscribe|adguard|1password|bitwarden|dashlane|lastpass|kaspersky|malwarebytes|eset|bitdefender|norton|mcafee|hma|hotspot\s+shield|proxy|antivirus|bao\s+mat)\b/i
  ],
  [
    "Lưu trữ & Cloud",
    /\b(?:google\s+one|google\s+drive|icloud|dropbox|onedrive|mega\.nz|mega\s+pro|pcloud|terabox|backblaze|cloud\s+storage|luu\s+tru|dung\s+luong)\b/i
  ],
  [
    "Thiết kế & Đồ họa",
    /\b(?:adobe|creative\s+cloud|photoshop|illustrator|premiere|after\s+effects|lightroom|indesign|canva|figma|capcut|freepik|envato|vecteezy|pikbest|lovepik|shutterstock|istock|affinity|corel|sketch|framer|picsart|remove\.bg|photoroom|autodesk|autocad|blender|davinci|filmora|veed|descript|thiet\s+ke|do\s+hoa)\b/i
  ],
  [
    "Học tập",
    /\b(?:duolingo|elsa|coursera|udemy|skillshare|quizlet|chegg|scribd|busuu|babbel|cambly|datacamp|codecademy|brilliant|masterclass|linkedin\s+learning|blinkist|kahoot|turnitin|memrise|hellotalk|preply|edx|pluralsight|oreilly|perlego|studocu|coursehero|hoc\s+tap|ngoai\s+ngu)\b/i
  ],
  [
    "Giải trí",
    /\b(?:netflix|spotify|youtube|disney\+?|apple\s+music|apple\s+tv|tidal|crunchyroll|hbo|prime\s+video|vieon|fpt\s+play|galaxy\s+play|tv360|soundcloud|twitch|steam|xbox|playstation|psn|nintendo|roblox|iqiyi|wetv|youku|bilibili|viki|paramount|hulu|deezer|qobuz|audible|kindle|giai\s+tri)\b/i
  ],
  [
    "Mạng xã hội & Liên lạc",
    /\b(?:telegram|discord|nitro|x\s+premium|twitter|linkedin|tinder|bumble|hinge|facebook|tiktok|instagram|snapchat|whatsapp|skype|viber|reddit)\b/i
  ],
  [
    "Văn phòng & Năng suất",
    /\b(?:microsoft\s+365|office\s+365|office\s+20\d\d|ms\s+office|windows|notion|zoom|google\s+workspace|slack|trello|asana|jira|linear|todoist|evernote|obsidian|camscanner|wps|acrobat|pdf|jetbrains|github|gitlab|replit|tradingview|miro|clickup|monday|airtable|typeform|loom|calendly|docusign|van\s+phong)\b/i
  ]
];

export function inferCategoryFromTitle(title) {
  const normalized = fold(title);
  if (!normalized) return "";
  for (const [category, pattern] of titleRules) {
    if (pattern.test(normalized)) return category;
  }
  return "";
}

export function classifySupplierProduct(detail, listItem) {
  const fromDetail = extractSupplierCategory(detail);
  if (fromDetail) return { category: fromDetail, source: "supplier" };
  const fromList = extractSupplierCategory(listItem);
  if (fromList) return { category: fromList, source: "supplier" };
  const inferred = inferCategoryFromTitle(detail?.title || listItem?.title || "");
  if (inferred) return { category: inferred, source: "inferred" };
  return { category: defaultCategory, source: "fallback" };
}
