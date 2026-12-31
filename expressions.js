"use strict";

// Stickers are sent as short encrypted text, so an older client can still
// show the caption. Only these local symbols can be rendered as artwork.
function createExpressions(input,chooseSticker) {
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
      p.textContent = text;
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
    [...tabs.children].forEach((btn,i)=>btn.setAttribute("aria-pressed",String(index===i)));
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
          picker.close();
          chooseSticker(item,render(item));
        } else {
          if (input.value.length - (end-start) + item.length > input.maxLength) {
            $("#expressions-hint").textContent = "Your message is full. Remove some text to add an emoji.";
            return;
          }
          input.setRangeText(item,start,end,"end");
          start = end = input.selectionEnd;
          input.dispatchEvent(new Event("input",{bubbles:true}));
          $("#expressions-hint").textContent = input.value.slice(-52);
        }
      };
      grid.append(button);
    }
    grid.scrollTop = 0;
    $("#expressions-hint").textContent = index ? "Choose a sticker to preview before sending." : "Pick emojis, then choose Done.";
  }
  names.forEach((title,i) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.textContent = title;
    tab.onclick = () => select(i);
    tabs.append(tab);
  });
  $("#open-expressions").onclick = () => {
    start = input.selectionStart;
    end = input.selectionEnd;
    select(selected);
    picker.showModal();
  };
  $("#expressions .close").onclick = () => picker.close();
  $("#expressions-done").onclick = () => { picker.close(); if (!input.disabled) input.focus(); };
  return {render,isSticker:text=>catalog.has(text),close:()=>{if(picker.open) picker.close(); $("#expressions-hint").textContent="";}};
}
