"use strict";

// State 0 = accepted by the server, 1 = received in the other chat,
// 2 = seen in its visible viewport. Only IDs and state travel in receipts.
function createReceipts(stream,ack) {
  const pending = new Map();
  const states = new Map();
  const visible = new Set();
  let flushTimer, readTimer, busy = false, stopped = false;

  function schedule() {
    if (!busy && !stopped && pending.size && !flushTimer) flushTimer = setTimeout(flush,130);
  }
  function queue(id,state) {
    if (state <= (states.get(id) || 0) || state <= (pending.get(id) || 0)) return;
    pending.set(id,state);
    schedule();
  }
  function mark(id,state) {
    if (state <= (states.get(id) ?? -1)) return;
    states.set(id,state);
    if (pending.get(id) <= state) pending.delete(id);
    const tick = stream.querySelector('[data-post="' + id + '"] .receipt');
    if (!tick) return;
    const label = ["Sent","Delivered","Read"][state];
    tick.dataset.state = label;
    tick.setAttribute("aria-label",label);
    tick.parentElement.title = label;
  }
  async function flush() {
    flushTimer = null;
    if (stopped || busy || !pending.size) return;
    busy = true;
    const items = Array.from(pending).slice(0,100);
    try {
      await ack(items);
      if (!stopped) for (const [id,state] of items) mark(id,state);
    } catch (error) {
      if (!stopped) flushTimer = setTimeout(flush,error.status === 429 ? 60000 : 5000);
    } finally {
      busy = false;
      schedule();
    }
  }

  function checkVisible() {
    clearTimeout(readTimer);
    if (stopped || document.hidden || !document.hasFocus() || !visible.size) return;
    readTimer = setTimeout(() => {
      if (stopped || document.hidden || !document.hasFocus() || document.querySelector("dialog[open]")) return;
      const bounds = stream.getBoundingClientRect();
      for (const node of visible) {
        if (!node.isConnected) { visible.delete(node); continue; }
        const rect = node.getBoundingClientRect();
        const height = Math.min(bounds.bottom,rect.bottom) - Math.max(bounds.top,rect.top);
        if (height < Math.min(rect.height,bounds.height) * .45) continue;
        queue(Number(node.dataset.post),2);
        observer.unobserve(node);
        visible.delete(node);
      }
    },300);
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    checkVisible();
  },{root:stream,threshold:[0,.45]});
  document.addEventListener("visibilitychange",checkVisible);
  document.addEventListener("close",checkVisible,true);
  window.addEventListener("focus",checkVisible);
  stream.addEventListener("scroll",checkVisible);
  return {
    add(bubble,time,post,mine) {
      if (mine) {
        const tick = document.createElementNS("http://www.w3.org/2000/svg","svg");
        tick.setAttribute("viewBox","0 0 23 14");
        tick.setAttribute("class","receipt");
        tick.setAttribute("role","img");
        for (const line of ["M2 7l4 4 9-9","M10 9l2 2 9-9"]) {
          const path = document.createElementNS(tick.namespaceURI,"path");
          path.setAttribute("d",line);
          tick.append(path);
        }
        time.append(tick);
        mark(post.id,0);
      } else {
        queue(post.id,1);
        if (!post.duration) observer.observe(bubble);
      }
    },
    mark,
    forget(id) {
      for (const node of visible) {
        if (Number(node.dataset.post) === id) { visible.delete(node); observer.unobserve(node); }
      }
      pending.delete(id);
      states.delete(id);
    },
    stop() {
      stopped = true;
      observer.disconnect();
      clearTimeout(flushTimer);
      clearTimeout(readTimer);
      document.removeEventListener("visibilitychange",checkVisible);
      document.removeEventListener("close",checkVisible,true);
      window.removeEventListener("focus",checkVisible);
      stream.removeEventListener("scroll",checkVisible);
    }
  };
}
