import {mkdir,copyFile,writeFile,readFile,cp} from "node:fs/promises";

await mkdir(".web/fonts",{recursive:true});
await mkdir(".web/narration",{recursive:true});
await cp("vendor",".web/vendor",{recursive:true});
await cp("alerts/raw",".web/alerts/raw",{recursive:true});
for (const file of ["expressions.js","stickers.svg","voice.js","writing.js","spelling-worker.js"]) await copyFile(file,".web/"+file);
for (const dir of ["android","help",".well-known"]) await mkdir(".web/" + dir,{recursive:true});
for (const file of [".well-known/assetlinks.json","android/index.html","help/index.html","landing.css",...[1,3,5,7].map(id => "narration/"+id+".mp3"), "heart.svg","love.css","love.js","notes.js","private.js","storage.js","realtime.js","replies.js","receipts.js","message.mp3","thread.css","guide.js",
  "preview.png","fonts/fredoka.woff2","fonts/pacifico.woff2","fonts/fredoka-LICENSE.txt","fonts/pacifico-LICENSE.txt"]) {
  await copyFile(file, ".web/" + file);
}
// A URL fragment never reaches the Worker. Serve the same landing content
// as Pages and let the browser activate the chat at its existing /# URLs.
const [home,chat] = await Promise.all(["index.html","letter.html"].map(f=>readFile(f,"utf8")));
const publicSite = "https://joshuaroug2083.github.io/love-in-a-pop/";
const landing = home.replace(/<script>[\s\S]*?<\/script>/,"")
  .replace('<html lang="en">',chat.match(/<html [^>]+>/)[0])
  .replace('initial-scale=1"', 'initial-scale=1, viewport-fit=cover"')
  .replace('href="./downloads/','href="'+publicSite+'downloads/')
  .replaceAll("./letter.html#create","#create")
  .replaceAll('href="https://love-in-a-pop.joshuaredeem.workers.dev/#app"','href="#app"');
const assets = chat.match(/<(?:link rel="stylesheet"|script defer)[^>]+>(?:<\/script>)?/g).join("\n");
const content = chat.split("<body>")[1].split("</body>")[0];
for (const file of ["entry.js","studio.css","studio.js","sticker-codec.js","paste.js"]) await copyFile(file,".web/"+file);
await copyFile("browser-login.js",".web/browser-login.js");
await writeFile(".web/index.html", landing.replace("</body>",()=>`<template id="chat-content">${content}</template>
<template id="chat-assets">${assets}</template>
<script src="entry.js?v=2"></script></body>`));
await writeFile(".web/_headers", `/*
  Cache-Control: no-store
  Referrer-Policy: no-referrer
  Permissions-Policy: microphone=(self), camera=(), geolocation=()
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; connect-src 'self' wss://love-in-a-pop.joshuaredeem.workers.dev; img-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'
`);
