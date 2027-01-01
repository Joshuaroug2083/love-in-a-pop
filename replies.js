"use strict";

function createReplies({stream,input,canReply}) {
  const preview = document.querySelector("#reply-preview");
  const text = document.querySelector("#reply-text");
  const once = document.querySelector("#once-quote");
  const types = {image:"Photo",voice:"Voice note",video:"Video",file:"File"};
  const originals = new Map();
  let selected = null, highlighted;

  function fill(target,id,editing = false) {
    const original = originals.get(id);
    const name = document.createElement("strong");
    const line = document.createElement("span");
    line.dir = "auto";
    if (original) {
      name.textContent = editing ? (original.mine ? "Replying to yourself" : "Replying to " + original.peerName) :
        (original.mine ? "You" : original.peerName);
      line.textContent = original.summary;
    } else {
      name.textContent = "Original message removed";
    }
    target.replaceChildren(name,line);
    if (target.tagName === "BUTTON") target.disabled = !original;
  }

  function reset() {
    selected = null;
    preview.hidden = true;
    text.replaceChildren();
  }
  function start(id) {
    if (!canReply() || !originals.has(id)) return;
    selected = id;
    fill(text,id,true);
    preview.hidden = false;
    if (!input.disabled) input.focus({preventScroll:true});
  }
  document.querySelector("#cancel-reply").onclick = () => {
    reset();
    if (!input.disabled) input.focus({preventScroll:true});
  };

  function jump(id) {
    const item = originals.get(id);
    if (!item) return;
    const bubble = item.bubble;
    highlighted?.classList.remove("referenced");
    highlighted = bubble;
    bubble.scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
    bubble.querySelector(".reply").focus({preventScroll:true});
    bubble.classList.add("referenced");
    setTimeout(() => bubble.classList.remove("referenced"),1600);
  }

  function swipe(bubble,id) {
    let from;
    const finish = () => {
      from = null;
      bubble.style.removeProperty("translate");
      bubble.classList.remove("swiping");
    };
    bubble.onpointerdown = e => {
      if (!e.isPrimary || e.pointerType === "mouse" || e.target.closest("audio,video,a,.voice-player")) return;
      from = {x:e.clientX,y:e.clientY};
    };
    bubble.onpointermove = e => {
      if (!from) return;
      const dx = e.clientX - from.x;
      if (Math.abs(e.clientY-from.y) > 32 || dx < -10) return finish();
      if (dx > 8) {
        bubble.classList.add("swiping");
        bubble.style.translate = Math.min(dx * .6,40) + "px 0";
      }
    };
    bubble.onpointerup = e => {
      if (from && e.clientX - from.x >= 55 && Math.abs(e.clientY - from.y) < 32) {
        // Don't activate a media button underneath the swipe.
        const stop = event => { event.stopImmediatePropagation(); event.preventDefault(); };
        bubble.addEventListener("click",stop,{capture:true,once:true});
        setTimeout(() => bubble.removeEventListener("click",stop,true),350);
        start(id);
      }
      finish();
    };
    bubble.onpointercancel = finish;
  }

  return {
    get id() { return selected; },
    start,
    edit(id,body) {
      const item = originals.get(id);
      if (!item) return;
      item.summary = body.replace(/\s+/g," ").trim().slice(0,160);
      for (const node of stream.querySelectorAll('[data-ref="' + id + '"]')) fill(node,id);
      if (selected === id) fill(text,id,true);
      if (Number(once.dataset.ref) === id) fill(once,id);
    },
    rename(name) {
      for (const item of originals.values()) if (!item.mine) item.peerName = name;
      for (const node of stream.querySelectorAll("[data-ref]")) fill(node,Number(node.dataset.ref));
      if (selected) fill(text,selected,true);
      if (once.dataset.ref) fill(once,Number(once.dataset.ref));
    },
    reset,
    decorate(bubble,post,mine,body,time,peerName) {
      if (post.duration) return;
      if (post.replyTo) {
        const quote = document.createElement("button");
        quote.type = "button";
        quote.className = "quote";
        quote.dataset.ref = post.replyTo;
        fill(quote,post.replyTo);
        quote.onclick = () => jump(post.replyTo);
        bubble.prepend(quote);
      }
      const summary = types[post.kind] || body.replace(/\s+/g," ").trim().slice(0,160);
      originals.set(post.id,{bubble,mine,summary,peerName});
      const footer = document.createElement("footer");
      const button = document.createElement("button");
      button.className = "reply";
      button.type = "button";
      button.setAttribute("aria-label","Reply");
      const icon = document.createElementNS("http://www.w3.org/2000/svg","svg");
      icon.setAttribute("viewBox","0 0 24 24");
      icon.setAttribute("aria-hidden","true");
      const path = document.createElementNS(icon.namespaceURI,"path");
      path.setAttribute("d","m9 5-6 6 6 6M4 11h9q7 0 8 8");
      icon.append(path);
      button.append(icon);
      button.title = "Reply to this message";
      button.onclick = () => start(post.id);
      footer.append(button,time);
      bubble.append(footer);
      swipe(bubble,post.id);
    },
    forViewer(id) {
      once.hidden = !id;
      once.dataset.ref = id || "";
      if (id) fill(once,id);
      else once.replaceChildren();
    },
    forget(id) {
      if (selected === id) reset();
      if (!originals.delete(id)) return;
      for (const node of stream.querySelectorAll('[data-ref="' + id + '"]')) fill(node,id);
    },
    clear() {
      reset();
      highlighted = null;
      originals.clear();
    }
  };
}
