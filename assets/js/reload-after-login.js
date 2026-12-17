(() => {
  const url = new URL(location.href);
  if (url.searchParams.get("reload-after-login") !== "1") return;

  url.searchParams.delete("reload-after-login");
  window.diemanhReloadingAfterLogin = true;
  try {
    // Remove the marker before reloading so the next page load can initialize normally.
    history.replaceState(history.state, "", url.href);
  } catch {
    location.replace(url.href);
    return;
  }
  location.reload();
})();
