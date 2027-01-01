"use strict";

// Clipboard data is only available synchronously during the paste event.
// Keep files locally until Send. Never insert HTML or fetch a pasted URL.
const ChatPaste = (() => {
  function read(data) {
    const files = Array.from(data.files || []);
    if (!files.length) for (const item of data.items || []) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length) return {files};
    const text = data.getData("text/plain");
    if (text) return {text,plain:true};
    const urls = data.getData("text/uri-list").split(/\r?\n/).filter(s=>s && !s.startsWith("#"));
    const html = data.getData("text/html");
    if (!html) return {text:urls.join("\n")};
    // Some editors offer only an HTML fragment. A template's document is
    // inert. Take text and embedded bitmap bytes, never the markup itself.
    const template = document.createElement("template");
    template.innerHTML = html;
    const fragment = template.content;
    fragment.querySelectorAll("script,style,template,noscript").forEach(el=>el.remove());
    fragment.querySelectorAll("br").forEach(el=>el.replaceWith("\n"));
    fragment.querySelectorAll("p,div,li,tr").forEach(el=>el.append("\n"));
    for (const img of fragment.querySelectorAll("img")) {
      const src = img.getAttribute("src") || "";
      const bitmap = /^data:(image\/(?:png|jpeg|webp|gif|avif));base64,/i.exec(src);
      if (bitmap) {
        if (src.length > 40_000_100) throw Error("Pasted files can be up to 30 MB.");
        const bytes = Uint8Array.from(atob(src.slice(bitmap[0].length)),c=>c.charCodeAt(0));
        files.push(new File([bytes],"clipboard."+bitmap[1].split("/")[1],{type:bitmap[1]}));
      } else if (/^https?:\/\//i.test(src) && !urls.length) urls.push(src);
    }
    return files.length ? {files} : {text:fragment.textContent.trim() || urls.join("\n")};
  }

  function name(value) {
    const text = String(value || "").split(/[\\/]/).pop()
      .replace(/[\x00-\x1f\x7f-\x9f<>:"|?*\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,"_")
      .trim().replace(/^[. ]+|[. ]+$/g,"");
    // Bound UTF-8 metadata while keeping the extension visible.
    const encoder = new TextEncoder();
    let result = "", size = 0;
    for (const ch of [...text.slice(-181)].reverse()) {
      size += encoder.encode(ch).length;
      if (size > 180) break;
      result = ch + result;
    }
    return result.replace(/^[. ]+/,"") || "Attachment";
  }

  function downloadName(value) {
    const safe = name(value);
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe)) return "_"+safe+".download";
    // Never hand active web content or programs to a viewer automatically.
    return /\.(pdf|txt|csv|rtf|docx?|xlsx?|pptx?|od[stp]|epub|zip|7z|rar|gz|tar|mp3|m4a|wav|ogg|opus|flac|aac|mp4|mov|webm|mkv|png|jpe?g|gif|avif|webp|heic|heif|bmp)$/i.test(safe)
      ? safe : safe+".download";
  }

  function insert(field,text) {
    field.focus({preventScroll:true});
    field.setRangeText(text,field.selectionStart,field.selectionEnd,"end");
    field.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertFromPaste"}));
  }

  function typedFile(file) {
    const ext = file.name.split(".").pop().toLowerCase();
    const type = file.type === "image/jpg" ? "image/jpeg" :
      file.type && file.type!=="application/octet-stream" ? file.type :
      ({jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",bmp:"image/bmp",
        webp:"image/webp",heic:"image/heic",avif:"image/avif",heif:"image/heif",
        mp4:"video/mp4",mov:"video/quicktime",webm:"video/webm",m4v:"video/mp4"})[ext];
    return !type || type===file.type ? file : new File([file],file.name,{type});
  }

  return {read,name,downloadName,insert,typedFile};
})();
