"use strict";

// Keep all labels as text. A message can open a web address only after a tap.
function linkMessage(node,text) {
  const links = /(?:^|[^\p{L}\p{N}_@./:+-])((?:https?:\/\/|www\.)[^\s<>"\x60]+|(?:[a-z0-9][a-z0-9-]{0,62}\.)+(?:com|org|net|edu|gov|io|app|dev|co|me|ai|ng|uk|us|info|xyz|tv|ly|be|africa|online|site)\b(?:[/?#][^\s<>"\x60]*)?)/giu;
  let end = 0;
  for (const match of text.matchAll(links)) {
    const start = match.index + match[0].length - match[1].length;
    let label = match[1].replace(/[.,!?;:'’”\]}…]+$/gu,"");
    const opens = label.split("(").length, closes = label.split(")").length;
    if (closes > opens) label = label.replace(/\)+$/,s=>s.slice(0,Math.max(0,s.length-closes+opens)));
    if (/[\u0000-\u001f\u007f\\\u202a-\u202e\u2066-\u2069]/.test(label)) continue;
    let url;
    try { url = new URL(/^https?:/i.test(label) ? label : "https://"+label); } catch { continue; }
    if (!["https:","http:"].includes(url.protocol) || url.username || url.password || !url.hostname) continue;
    const link = document.createElement("a");
    link.textContent = label;
    link.href = url.href;
    link.rel = "noopener noreferrer nofollow";
    link.target = window.LoveDevice && window.LoveDevice.platform !== "windows" ? "_self" : "_blank";
    link.dir = "ltr";
    node.append(text.slice(end,start),link);
    end = start + label.length;
  }
  node.append(text.slice(end));
}

// Stickers are sent as short encrypted text, so an older client can still
// show the caption. Only these local symbols can be rendered as artwork.
function createExpressions(input,chooseSticker,openStudio) {
  const packs = [
    ["Everyday",["😂","That’s funny"],["🥹","Aww"],["🙈","Can’t look"],["👀","Go on…"],["🤗","Big hug"],["🫶","Got you"],["🤭","Oops!"],["😴","Goodnight"],["👏","Love that"],["😎","Too cool"],["🙄","Really?"],["🥳","Yay!"]],
    ["Sweet",["🥰","My fave"],["💌","For you"],["😘","Mwah!"],["💖","Love you"],["🌹","Be mine"],["😍","So pretty"],["💞","Us two"],["🧸","Miss you"],["🫂","Hold me"],["💐","Just because"],["💘","You got me"],["✨","Dreamy"]],
    ["Flirty",["😉","Hey, you"],["💋","Kiss me"],["😏","Oh really?"],["🫦","Come closer"],["🔥","So hot"],["🥵","Is it warm?"],["🤫","Our secret"],["😜","Tease"],["❤️‍🔥","On fire"],["😇","Who, me?"],["🫠","I’m melting"],["🧲","Drawn to you"]],
    ["After dark",["😈","Behave…"],["🍑","Peachy"],["🍆","You up?"],["💦","Thirsty"],["👅","Just a taste"],["🍒","Sweet thing"],["🌶️","Spicy"],["🛏️","Room for two"],["🍯","Sticky sweet"],["🍓","Bite me"],["🧊","Cool me down"],["🚿","Join me?"]],
    ["Kisses",["💋","Kiss me slowly","slowly.webp"],["❤️‍🔥","All night","midnight.jpg"],["🫦","Closer","closer.jpg"],
      ["🖤","One more","coffee.jpg"],["💛","Hold me tight","gold.jpg"],["🌙","Stay over","goodnight.jpg"],
      ["💫","Just us","starlight.jpg"],["💞","Don’t let go","always.jpg"],["🌃","After hours","window.jpg"]]
  ];
  const emoji = [
    "😀😃😄😁😆😅😂🤣😊☺️🥰😍🤩😘😗😚😙🥲😋😛😜🤪😝🤗🤭🫢🫣🤫🤔🫡🤐🤨😐😑😶😏😒🙄😬🤥🤥😌😔😪🤤😴😷🤒🤕🤢🥵🥶🥴😵🤯😎🥳🥹🥺😳😥😢😭😱😖😩😤😡😈👿👻💀🙈🙉🙊",
    "❤️🩷🧡💛💚💙💜🤎🖤🩶🤍💔❤️‍🔥❤️‍🩹❣️💕💞💓💗💖💘💝💋💌💍🌹🥀💐🌷🌺🌸🪷🌼🌻🦋🧸✨🌟⭐🌙☀️🌈💫🎁🎉🎂🥂🍷🍹",
    "👋🤚🖐️✋🖖👌🤌🤏✌️🤞🫰🤟🤘🤙🫵👈👉👆👇👍👎✊👊👏🙌🫶🤝🙏💪🫂👀🫦👄👅🫠😻😽🔥💦🍑🍒🍆🍓🍯🍌🥭🍉🍫🌶️🧊🛏️🚿🌃🎶"
  ];
  const catalog = new Map();
  const choices = packs.map(([pack,...items],i) => items.map(([symbol,caption,file],j) => {
    const text = symbol + " · " + caption + " [sticker]";
    catalog.set(text,{id:"s"+i+"-"+j,caption,symbol,file});
    return text;
  }));
  const $ = selector => document.querySelector(selector);
  const picker = $("#expressions");
  const toggle = $("#open-expressions");
  const grid = $("#expressions-grid");
  const tabs = $("#expressions-tabs");
  const ns = "http://www.w3.org/2000/svg";
  const names = ["Emoji",...packs.map(p=>p[0])];
  let start, end, selected = 0;
  function render(text) {
    const item = catalog.get(text);
    if (!item) {
      const p = document.createElement("p");
      p.dir = "auto";
      linkMessage(p,text);
      return p;
    }
    const box = document.createElement("span");
    box.className = "love-sticker";
    if (item.file) {
      const picture = document.createElement("img");
      picture.alt = "";
      picture.src = "vendor/kisses/" + item.file;
      picture.onerror = () => picture.replaceWith(item.symbol);
      box.append(picture);
    } else {
      const svg = document.createElementNS(ns,"svg");
      svg.setAttribute("aria-hidden","true");
      const icon = document.createElementNS(ns,"use");
      icon.setAttribute("href","stickers.svg#" + item.id);
      svg.append(icon);
      box.append(svg);
    }
    const caption = document.createElement("span");
    caption.textContent = item.caption;
    box.append(caption);
    return box;
  }
  function select(index) {
    selected = index;
    [...tabs.querySelectorAll("[data-pack]")].forEach((btn,i)=>btn.setAttribute("aria-pressed",String(index===i)));
    grid.classList.toggle("emoji-grid",index===0);
    grid.replaceChildren();
    const symbols = index ? choices[index-1] : [...new Set(emoji.join("").match(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu))];
    for (const item of symbols) {
      const button = document.createElement("button");
      button.type = "button";
      if (index) button.append(render(item));
      else button.textContent = item;
      button.onclick = () => {
        if (index) {
          close();
          chooseSticker(item,render(item));
        } else {
          if (input.value.length - (end-start) + item.length > input.maxLength) {
            $("#expressions-hint").textContent = "Your message is full. Remove some text to add an emoji.";
            return;
          }
          input.setRangeText(item,start,end,"end");
          start = end = input.selectionEnd;
          input.dispatchEvent(new Event("input",{bubbles:true}));
          if (end === input.value.length) input.scrollTop = input.scrollHeight;
        }
      };
      grid.append(button);
    }
    grid.scrollTop = 0;
    $("#expressions-hint").textContent = "";
  }
  names.forEach((title,i) => {
    const tab = document.createElement("button");
    tab.dataset.pack = i;
    tab.type = "button";
    tab.textContent = title;
    tab.onclick = () => {
      select(i);
      tab.scrollIntoView({inline:"nearest",block:"nearest"});
    };
    tabs.append(tab);
  });
  for (const label of ["GIFs","My stickers"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = () => { close(); openStudio(label==="GIFs"); };
    tabs.children[0].after(button);
  }
  function close() {
    picker.hidden = true;
    toggle.setAttribute("aria-expanded","false");
    $("#expressions-hint").textContent = "";
  }
  toggle.onclick = () => {
    if (!picker.hidden) return close();
    const stream = $("#stream");
    const atBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 24;
    start = input.selectionStart;
    end = input.selectionEnd;
    input.blur();
    select(selected);
    picker.hidden = false;
    toggle.setAttribute("aria-expanded","true");
    if (atBottom) stream.scrollTop = stream.scrollHeight;
  };
  $("#expressions .close").onclick = close;
  $("#send").addEventListener("submit",close);
  input.addEventListener("focus",close);
  document.addEventListener("click",event => {
    if (!picker.hidden && !picker.contains(event.target) && !toggle.contains(event.target)) close();
  });
  document.addEventListener("keydown",event => {
    if (event.key === "Escape" && !picker.hidden) { close(); toggle.focus(); }
  });
  return {render,isSticker:text=>catalog.has(text),close};
}
