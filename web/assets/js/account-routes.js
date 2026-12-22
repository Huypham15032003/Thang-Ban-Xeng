export const supplierTab="#nha-cung-cap";
export const adminHome="/admin.html"+supplierTab;

// Use the role from the authenticated session. Only an explicit admin
// sign-in can carry a different admin tab through Google verification.
export function loginDestination(isAdmin,shopHome="/",requestedTab="") {
  if (!isAdmin) return shopHome;
  if (["#don-hang","#san-pham","#gia-goi","#tong-quan","#thanh-vien","#kho","#cai-dat","#nhat-ky"].includes(requestedTab)) return "/admin.html"+requestedTab;
  return adminHome;
}
