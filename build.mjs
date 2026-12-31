import {mkdir,copyFile,writeFile,cp} from "node:fs/promises";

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
// The Worker stays on the chat origin, while Pages serves the public landing page.
await copyFile("letter.html", ".web/index.html");
await writeFile(".web/_headers", `/*
  Cache-Control: no-store
  Referrer-Policy: no-referrer
  Permissions-Policy: microphone=(self), camera=(), geolocation=()
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; connect-src 'self' wss://love-in-a-pop.joshuaredeem.workers.dev; img-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'
`);
