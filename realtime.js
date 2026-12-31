"use strict";

// One account socket invalidates a visible chat list. It carries no chat data
// and never opens a room, announces presence or sends delivery/read receipts.
function watchLibrary({ticket,load,render,failed}) {
  let socket, timeout, timer, busy = false, again = false, stopped = false;
  const visible = () => !stopped && !document.hidden && navigator.onLine;

  function schedule(delay) {
    clearTimeout(timer);
    timer = visible() ? setTimeout(() => { timer = null; refresh(); },delay) : null;
  }

  function disconnect() {
    clearTimeout(timeout);
    const previous = socket;
    socket = null;
    previous?.close();
  }

  function subscribe(id,key) {
    const url = new URL("/api/" + id + "/shelf-live",location.origin);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = socket = new WebSocket(url,["shelf",key]);
    timeout = setTimeout(() => ws.close(),12000);
    ws.onopen = () => {
      if (socket !== ws) return;
      clearTimeout(timeout);
      schedule(100); // Catch changes during the initial request and handshake.
    };
    ws.onmessage = e => {
      if (socket === ws && e.data === "refresh") schedule(200);
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      clearTimeout(timeout);
      socket = null;
      schedule(6000);
    };
  }

  async function refresh() {
    if (!visible()) return;
    if (busy) { again = true; return; }
    busy = true;
    let delay = 8000;
    try {
      const key = !socket && window.WebSocket ? ticket() : null;
      const rows = new Map();
      for (let offset=0; ; offset+=12) {
        const page = await load(offset,offset === 0 ? key : null);
        if (!visible()) return;
        for (const chat of page.chats) rows.set(chat.room,chat);
        if (!offset && key && page.live) {
          try { subscribe(page.live,key); } catch { disconnect(); }
        }
        if (!page.more) break;
      }
      const chats = Array.from(rows.values()).sort((a,b) =>
        (b.lastAt || 0) - (a.lastAt || 0) || b.added - a.added);
      await render(chats);
      if (socket) delay = 90000;
    } catch (error) {
      if (error.status === 429) delay = 60000;
      if (visible()) failed(error);
    } finally {
      busy = false;
      if (again) schedule(100);
      else if (!timer) schedule(delay);
      again = false;
    }
  }

  function resume() {
    if (visible()) schedule(0);
    else { clearTimeout(timer); disconnect(); }
  }
  window.addEventListener("online",resume);
  window.addEventListener("offline",resume);
  document.addEventListener("visibilitychange",resume);
  refresh();
  return () => {
    stopped = true;
    clearTimeout(timer);
    disconnect();
    window.removeEventListener("online",resume);
    window.removeEventListener("offline",resume);
    document.removeEventListener("visibilitychange",resume);
  };
}

// An authenticated one-use ticket opens the presence and notification channel.
// Fetch fresh state on every connection so changes during an outage aren't missed.
function watchChat({room,ticket,changed,ended,relock,presence,incoming}) {
  let activity = "", heartbeat, expiry, peerExpiry;
  let socket, retry, timeout, stopped = false, connecting = false, attempts = 0;
  function schedule() {
    if (stopped) return;
    clearTimeout(retry);
    const wait = Math.min(30000,1000 * 2 ** Math.min(5,attempts++)) + Math.random() * 500;
    retry = setTimeout(connect,wait);
  }
  async function connect() {
    if (stopped || socket || connecting || document.hidden || !navigator.onLine || !window.WebSocket) return;
    clearTimeout(retry);
    connecting = true;
    try {
      const oneUse = await ticket();
      if (stopped) return;
      const url = new URL("/api/" + room.id + "/live",location.origin);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = socket = new WebSocket(url,["updates",oneUse]);
      timeout = setTimeout(() => ws.close(),12000);
      ws.onopen = () => {
        clearTimeout(timeout);
        visible();
        attempts = 0;
        if (!stopped) changed();
      };
      ws.onmessage = event => {
        if (stopped) return;
        const data = event.data;
        if (["online","away","typing","recording"].includes(data)) {
          clearTimeout(peerExpiry);
          if (data === "typing" || data === "recording") {
            peerExpiry = setTimeout(() => { if (!stopped && socket === ws) presence("online"); },6600);
          }
          return presence(data);
        }
        if (data.startsWith("message:")) incoming(Number(data.slice(8)));
        changed();
      };
      ws.onclose = event => {
        clearTimeout(timeout);
        socket = null;
        clearTimeout(peerExpiry);
        if (stopped) return;
        presence(null);
        if (event.code === 4002) return relock();
        if (event.code === 4001) return ended();
        changed();
        schedule();
      };
    } catch (err) {
      if (stopped) return;
      if (err.status === 410) return ended();
      schedule();
    } finally {
      connecting = false;
    }
  }
  function visible() {
    if (socket?.readyState === 1) socket.send(document.hidden ? "hidden" : activity || "visible");
  }
  // A short lease prevents a lost connection from leaving a stale indicator.
  function signal(value) {
    if (stopped) return;
    clearTimeout(expiry);
    if (value === "typing") expiry = setTimeout(() => signal(""),3200);
    if (value === activity) return;
    activity = value;
    clearInterval(heartbeat);
    visible();
    if (activity) heartbeat = setInterval(visible,3000);
  }
  const offline = () => socket?.close();
  window.addEventListener("offline",offline);
  document.addEventListener("visibilitychange",visible);
  connect();
  return {
    get live() { return socket?.readyState === 1; },
    resume:connect,signal,
    stop() {
      stopped = true;
      clearTimeout(expiry);
      clearTimeout(peerExpiry);
      clearInterval(heartbeat);
      window.removeEventListener("offline",offline);
      document.removeEventListener("visibilitychange",visible);
      clearTimeout(retry);
      clearTimeout(timeout);
      socket?.close();
    }
  };
}

// Prime Web Audio during the deliberate unlock gesture. Only the sound preference
// persists. Message alerts are separate from voice notes and device volume.
function createMessageSound(button) {
  const key = "love-in-a-pop.sound";
  let muted = false, context, clip, playing, last = 0;
  try { muted = localStorage.getItem(key) === "off"; } catch {}
  function label() {
    button.setAttribute("aria-pressed",String(!muted));
    button.title = muted ? "Enable and preview message sound" : "Mute message sound";
    button.querySelector("span").textContent = muted ? "Muted" : "Sound";
  }
  function prime() {
    if (muted) return;
    try {
      const Engine = window.AudioContext || window.webkitAudioContext;
      context ??= new Engine();
      if (context.state !== "running") context.resume().catch(() => {});
      clip ??= fetch("message.mp3").then(r => r.arrayBuffer())
        .then(bytes => context.decodeAudioData(bytes))
        .catch(() => { clip = null; });
    } catch { /* Visual updates still work if audio is unavailable. */ }
  }
  async function play(preview = false) {
    if (muted || (!preview && Date.now()-last < 550)) return;
    last = Date.now();
    const buffer = await clip;
    if (!buffer || muted || context.state !== "running") return;
    playing?.stop();
    playing = context.createBufferSource();
    playing.buffer = buffer;
    playing.connect(context.destination);
    playing.start();
  }
  button.onclick = () => {
    muted = !muted;
    try { localStorage.setItem(key,muted ? "off" : "on"); } catch {}
    label();
    if (muted) playing?.stop();
    else { prime(); play(true); }
  };
  label();
  return {prime,play,stop() { playing?.stop(); }};
}
