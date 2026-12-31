import {mkdir,copyFile,writeFile} from "node:fs/promises";

await mkdir(".web/fonts",{recursive:true});
await mkdir(".web/narration",{recursive:true});
for (const file of [...[1,3,5,7].map(id => "narration/"+id+".mp3"), "index.html","heart.svg","love.css","love.js","notes.js","private.js","storage.js","realtime.js","replies.js","message.mp3","thread.css","guide.js",
  "preview.png","fonts/fredoka.woff2","fonts/pacifico.woff2","fonts/fredoka-LICENSE.txt","fonts/pacifico-LICENSE.txt"]) {
  await copyFile(file, ".web/" + file);
}
await writeFile(".web/_headers", `/*
  Cache-Control: no-store
  Referrer-Policy: no-referrer
  Permissions-Policy: microphone=(self), camera=(), geolocation=()
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; connect-src 'self' wss://love-in-a-pop.joshuaredeem.workers.dev; img-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'
`);
