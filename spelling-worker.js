"use strict";
// The dictionary is read once in a dedicated worker. It receives single words
// from the two composers and edit box, never any account or shared-code fields.
importScripts("vendor/nspell.js");
const dictionary = Promise.all(["aff","dic"].map(ext =>
  fetch("vendor/index."+ext).then(r=>{ if (!r.ok) throw Error(); return r.text(); })
)).then(([aff,dic]) => NSpell(aff,dic));
let latest = 0;
self.onmessage = async ({data:{word,id}}) => {
  latest = id;
  try {
    const spell = await dictionary;
    if (latest !== id || !/^[a-z]{3,20}$/.test(word)) return;
    const suggestions = spell.correct(word) ? [] : spell.suggest(word).slice(0,3);
    if (latest === id) postMessage({id,suggestions});
  } catch { postMessage({id,suggestions:[]}); }
};
