// Route MAX before any shop analytics or other SDK can observe launch data.
// This controls the view only. Both private apps check the signed start_param.
(function () {
  "use strict";
  var fragment = new URLSearchParams(location.hash.slice(1));
  var query = new URLSearchParams(location.search);
  var data = fragment.getAll("WebAppData").concat(query.getAll("WebAppData"));
  if (data.length !== 1 || !data[0] || data[0].length > 8192) return;
  var launch = new URLSearchParams(data[0]);
  var target = launch.get("start_param") || query.get("WebAppStartParam") || fragment.get("WebAppStartParam");
  var href = new URL(location.href);
  ["WebAppData", "WebAppVersion", "WebAppPlatform", "WebAppStartParam"].forEach(function (name) {
    href.searchParams.delete(name);
    if (!fragment.has(name) && query.has(name)) fragment.set(name, query.get(name));
  });
  history.replaceState(null, "", href.pathname + href.search);
  if (target === "connect" || target === "apps") {
    document.documentElement.hidden = true;
    location.replace("/max-mini.html#" + fragment.toString());
    return;
  }
  if (location.pathname !== "/magazin.html") {
    document.documentElement.hidden = true;
    location.replace("/magazin.html#mxshop");
    return;
  }
  window.IRON_MAX_SHOP = true;
})();
