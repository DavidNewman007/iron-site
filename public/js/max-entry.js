// Route MAX before any shop analytics or other SDK can observe launch data.
// This controls the view only. Both private apps check the signed start_param.
(function () {
  "use strict";
  var fragment = new URLSearchParams(location.hash.slice(1));
  var query = new URLSearchParams(location.search);
  var data = fragment.getAll("WebAppData").concat(query.getAll("WebAppData"));
  // Legacy Telegram web_app buttons used the bare shop URL. Ordinary site
  // links, product searches, payment returns and #tgopencart stay on the site.
  if (!data.length && location.pathname === "/magazin.html" && !location.search) {
    var telegram = fragment.getAll("tgWebAppData");
    var hasData = telegram.length === 1 && telegram[0] && telegram[0].length <= 8192;
    // Reply-keyboard launches may have a version and platform but no init data.
    var keyboard = !telegram.length && fragment.has("tgWebAppVersion") && fragment.has("tgWebAppPlatform");
    if ((hasData || keyboard) && !fragment.has("tgopencart")) {
      var launchHash = location.hash;
      history.replaceState(null, "", location.pathname);
      document.documentElement.hidden = true;
      location.replace("/mini.html?tab=shop" + launchHash);
      return;
    }
  }
  if (data.length !== 1 || !data[0] || data[0].length > 8192) return;
  var launch = new URLSearchParams(data[0]);
  var target = launch.get("start_param") || query.get("WebAppStartParam") || fragment.get("WebAppStartParam");
  var href = new URL(location.href);
  ["WebAppData", "WebAppVersion", "WebAppPlatform", "WebAppStartParam"].forEach(function (name) {
    href.searchParams.delete(name);
    if (!fragment.has(name) && query.has(name)) fragment.set(name, query.get(name));
  });
  history.replaceState(null, "", href.pathname + href.search);
  // Private pilot access remains scoped to its original signed launch.
  var page = target === "apps" ? "/max-mini.html" : "/mini.html";
  document.documentElement.hidden = true;
  location.replace(page + "#" + fragment.toString());
})();
