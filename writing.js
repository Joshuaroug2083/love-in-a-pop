"use strict";

const Writing = (() => {
  const $ = selector => document.querySelector(selector);
  const fixes = new Map(Object.entries({
    teh:"the",tehse:"these",thsi:"this",hte:"the",thta:"that",adn:"and",wiht:"with",woudl:"would",
    coudl:"could",shoudl:"should",becuase:"because",becasue:"because",bcos:"because",alot:"a lot",
    dont:"don't",wont:"won't",didnt:"didn't",doesnt:"doesn't",cant:"can't",couldnt:"couldn't",
    shouldnt:"shouldn't",wouldnt:"wouldn't",isnt:"isn't",wasnt:"wasn't",youre:"you're",youve:"you've",
    theyre:"they're",thier:"their",freind:"friend",frend:"friend",recieve:"receive",recieved:"received",
    tommorow:"tomorrow",tommorrow:"tomorrow",tomorow:"tomorrow",definately:"definitely",realy:"really",
    beautifull:"beautiful",beatiful:"beautiful",beutiful:"beautiful",gorgous:"gorgeous",hapy:"happy",
    lvoe:"love",loev:"love",lveo:"love",mssing:"missing",misyou:"miss you",
    yuo:"you",oyu:"you",yuor:"your",yoru:"your",alwasy:"always",hvae:"have",
    abotu:"about",whne:"when",whta:"what",jsut:"just",pleae:"please",plese:"please",
    tihnk:"think",tahnk:"thank",thnaks:"thanks",tonite:"tonight",tongiht:"tonight",nigth:"night",
    moring:"morning",togther:"together",togeher:"together",mesage:"message",messsage:"message",
    doign:"doing",goign:"going",somthing:"something",somehting:"something",agian:"again",agianst:"against"
  }));
  let worker, timer, serial = 0, current;
  const auto = $("#auto-correct"), suggest = $("#spell-check");
  function clear() {
    clearTimeout(timer);
    serial++;
    if (current) { current.hidden = true; current.replaceChildren(); current = null; }
  }
  for (const control of [auto,suggest]) {
    try { control.checked = localStorage.getItem(control.id) !== "off"; } catch {}
    control.onchange = () => {
      clear();
      try { localStorage.setItem(control.id,control.checked ? "on" : "off"); } catch {}
      window.LoveDevice?.preference?.(control.id,control.checked ? "on" : "off");
    };
  }
  for (const id of ["say","message","edit-message","caption"]) {
    const field = $("#"+id);
    field.setAttribute("autocorrect","off");
    field.spellcheck = false;
    const bar = document.createElement("div");
    bar.className = "spell-options";
    bar.hidden = true;
    bar.setAttribute("aria-label","Spelling suggestions");
    if (id === "say") $("#send").before(bar);
    else field.after(bar);
    function replace(start,before,after) {
      if (field.value.slice(start,start+before.length) !== before || field.disabled || field.readOnly ||
          field.value.length-before.length+after.length > field.maxLength) return false;
      const caret = field.selectionEnd + after.length-before.length;
      field.setRangeText(after,start,start+before.length,"end");
      field.setSelectionRange(caret,caret);
      field.dispatchEvent(new Event("input",{bubbles:true}));
      return true;
    }
    function option(label,apply) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.onpointerdown = e=>e.preventDefault();
      button.onclick = () => { apply(); clear(); field.focus(); };
      current = bar;
      bar.append(button);
      bar.hidden = false;
    }
    function inspect(e) {
      clear();
      if (e.isComposing || e.inputType !== "insertText" || field.selectionStart !== field.selectionEnd) return;
      const caret = field.selectionStart;
      const match = field.value.slice(0,caret).match(/(?:^|\s)([A-Za-z]{3,20})([ .,!?;:]?)$/);
      if (!match || /[\p{L}\p{N}@'’/_-]/u.test(field.value[caret] || "")) return;
      const [,original,separator] = match;
      const word = original.toLowerCase();
      const start = caret-original.length-separator.length;
      if (original.slice(1) !== word.slice(1)) return;
      const casing = value => original[0] === word[0] ? value : value[0].toUpperCase()+value.slice(1);
      if (auto.checked && separator && fixes.has(word)) {
        const fixed = casing(fixes.get(word));
        if (replace(start,original,fixed)) option("Undo “"+fixed+"”",()=>replace(start,fixed,original));
        return;
      }
      if (!suggest.checked || original !== word) return;
      const id = serial, value = field.value;
      timer = setTimeout(() => {
        try {
          worker ??= new Worker("spelling-worker.js");
          worker.onmessage = ({data}) => {
            if (id !== serial || id !== data.id || field.value !== value || field.selectionEnd !== caret) return;
            for (const name of data.suggestions) option(name,()=>replace(start,original,name));
          };
          worker.postMessage({id,word});
        } catch { /* The small correction table still works offline. */ }
      },420);
    }
    field.addEventListener("input",inspect);
    field.addEventListener("pointerdown",clear);
    field.closest("form")?.addEventListener("submit",clear,true);
    field.closest("dialog")?.addEventListener("close",clear);
  }
  return {clear};
})();
