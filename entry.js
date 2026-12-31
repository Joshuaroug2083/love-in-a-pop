"use strict";

// The installed apps also use this exact root path, with a fragment.
(() => {
  function chatRoute() {
    return !!location.hash && location.hash !== "#windows";
  }
  if (!chatRoute()) {
    window.addEventListener("hashchange",() => { if (chatRoute()) location.reload(); });
    return;
  }
  const assets = document.querySelector("#chat-assets").content;
  document.querySelector('link[rel="stylesheet"]').remove();
  document.title = "Love in a Pop";
  document.body.replaceChildren(document.querySelector("#chat-content").content);
  document.querySelector(".unseal").disabled = true;
  for (const asset of [...assets.children]) {
    if (asset.tagName === "LINK") document.head.append(asset);
    else {
      const script = document.createElement("script");
      script.async = false;
      script.src = asset.getAttribute("src");
      document.head.append(script);
    }
  }
})();
