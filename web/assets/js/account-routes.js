export const supplierTab="#nha-cung-cap";
export const adminHome="/admin.html#tong-quan";

// A shared login can resume an allowed admin tab only for a verified admin.
export function loginDestination(isAdmin,shopHome="/",requestedTab="") {
  if (!isAdmin) return shopHome;
  if (["#don-hang","#san-pham","#gia-goi","#tong-quan","#thanh-vien","#kho","#cai-dat","#nhat-ky","#vi-xu"].includes(requestedTab)) return "/admin.html"+requestedTab;
  return "/admin.html"+supplierTab;
}
