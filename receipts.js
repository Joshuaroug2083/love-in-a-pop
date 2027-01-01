"use strict";

// State 0 = accepted by the server, 1 = received in the other chat,
// 2 = seen in its visible viewport. Only IDs and state travel in receipts.
function createReceipts(stream,ack) {
  const pending = new Map();
  const states = new Map();
  const visible = new Set(), ordinary = new Set();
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
    if (state === 2) ordinary.delete(id);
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
      if (!stopped) flushTimer = setTimeout(flush,error.retryAt ? Math.max(1000,error.retryAt-Date.now()) :
        error.status === 429 ? 60000 : 5000);
    } finally {
      busy = false;
      schedule();
    }
  }

  function readOpenChat() {
    readTimer = null;
    if (stopped || document.hidden || !document.hasFocus() || !stream.clientHeight ||
        document.querySelector("dialog[open]")) return;
    const bounds = stream.getBoundingClientRect();
    // Opening the latest messages catches up the previous ordinary history.
    // While scrolled back, new messages below the reader stay unread.
    const atEnd = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 12;
    if (atEnd) for (const id of ordinary) queue(id,2);
    for (const node of visible) {
      if (!node.isConnected) { visible.delete(node); continue; }
      const rect = node.getBoundingClientRect();
      const height = Math.min(bounds.bottom,rect.bottom) - Math.max(bounds.top,rect.top);
      if (!atEnd && height < Math.min(rect.height,bounds.height) * .45) continue;
      queue(Number(node.dataset.post),2);
      observer.unobserve(node);
      visible.delete(node);
    }
  }
  function checkVisible() {
    if (stopped || readTimer || !ordinary.size || document.hidden) return;
    readTimer = setTimeout(readOpenChat,100);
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
    checkVisible,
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
        if (!post.duration) {
          ordinary.add(post.id);
          observer.observe(bubble);
        }
      }
    },
    mark,
    forget(id) {
      for (const node of visible) {
        if (Number(node.dataset.post) === id) { visible.delete(node); observer.unobserve(node); }
      }
      pending.delete(id);
      ordinary.delete(id);
      states.delete(id);
    },
    stop() {
      if (stopped) return;
      clearTimeout(readTimer);
      readOpenChat();
      stopped = true;
      observer.disconnect();
      clearTimeout(flushTimer);
      // A quick Back or Lock can beat the normal debounce. Flush even if an
      // earlier delivery batch is still in flight. Server updates are monotonic.
      const final = Array.from(pending);
      for (let i=0;i<final.length;i+=100) ack(final.slice(i,i+100)).catch(()=>{});
      pending.clear();
      ordinary.clear();
      document.removeEventListener("visibilitychange",checkVisible);
      document.removeEventListener("close",checkVisible,true);
      window.removeEventListener("focus",checkVisible);
      stream.removeEventListener("scroll",checkVisible);
    }
  };
}
