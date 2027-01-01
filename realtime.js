"use strict";

// One account socket invalidates a visible chat list. It carries no chat data
// and never opens a room, announces presence or sends delivery/read receipts.
function watchLibrary({ticket,load,render,failed}) {
  let socket, timeout, timer, due = 0, busy = false, again = false, stopped = false;
  const visible = () => !stopped && !document.hidden && navigator.onLine;

  function schedule(delay) {
    // Group rapid changes without letting a continuous stream postpone
    // the refresh indefinitely.
    if (timer && due <= Date.now()+delay) return;
    clearTimeout(timer);
    due = Date.now()+delay;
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
      if (socket) delay = 180000;
    } catch (error) {
      if (error.retryAt) delay = Math.max(1000,error.retryAt-Date.now());
      else if (error.status === 429) delay = 60000;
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
    else { clearTimeout(timer); timer = null; disconnect(); }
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
  let pending, probe, deadline;
  function beginSync() {
    clearTimeout(pending);
    pending = null;
  }
  function queueSync() {
    if (!pending) pending = setTimeout(() => {
      pending = null;
      if (!stopped) changed();
    },100);
  }
  // Cloudflare answers these probes without waking a hibernating room or
  // reading the database. If a socket silently stalls, reconnect and catch up.
  function stopProbe() {
    clearTimeout(probe);
    clearTimeout(deadline);
  }
  function armProbe() {
    stopProbe();
    const ws = socket;
    if (stopped || document.hidden || !room.heartbeat || ws?.readyState !== 1) return;
    probe = setTimeout(() => {
      if (socket !== ws || ws.readyState !== 1 || document.hidden) return;
      ws.send("ping");
      deadline = setTimeout(() => { if (socket === ws) ws.close(); },12000);
    },45000);
  }
  function schedule(retryAt = 0) {
    if (stopped) return;
    clearTimeout(retry);
    const wait = Math.min(30000,1000 * 2 ** Math.min(5,attempts++)) + Math.random() * 500;
    retry = setTimeout(connect,retryAt ? Math.max(1000,retryAt-Date.now()) : wait);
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
        armProbe();
        attempts = 0;
        if (!stopped) changed();
      };
      ws.onmessage = event => {
        if (stopped) return;
        const data = event.data;
        if (data === "pong") return armProbe();
        if (["online","away","typing","recording"].includes(data)) {
          clearTimeout(peerExpiry);
          if (data === "typing" || data === "recording") {
            peerExpiry = setTimeout(() => { if (!stopped && socket === ws) presence("online"); },6600);
          }
          return presence(data);
        }
        if (data.startsWith("message:")) incoming(Number(data.slice(8)));
        queueSync();
      };
      ws.onclose = event => {
        stopProbe();
        beginSync();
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
      schedule(err.retryAt);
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
  const visibility = () => { visible(); armProbe(); };
  window.addEventListener("offline",offline);
  document.addEventListener("visibilitychange",visibility);
  connect();
  return {
    get live() { return socket?.readyState === 1; },
    resume:connect,signal,beginSync,
    stop() {
      stopped = true;
      stopProbe();
      beginSync();
      clearTimeout(expiry);
      clearTimeout(peerExpiry);
      clearInterval(heartbeat);
      window.removeEventListener("offline",offline);
      document.removeEventListener("visibilitychange",visibility);
      clearTimeout(retry);
      clearTimeout(timeout);
      socket?.close();
    }
  };
}

// Prime Web Audio during the deliberate unlock gesture. Only the sound preference
// persists. Message alerts are separate from voice notes and device volume.
function createMessageSound(button,saveNative) {
  const key = "love-in-a-pop.sound";
  let muted = false, context, playing, last = 0, playId = 0;
  const messageKey = "love-in-a-pop.message-style";
  const messageStyle = document.querySelector("#message-style");
  const messagePreview = document.querySelector("#preview-message");
  const messageFeedback = document.querySelector("#message-sound-status");
  const messageFiles = new Set(Array.from(messageStyle.options,o=>o.value));
  const clips = new Map();
  try {
    const previous = localStorage.getItem(messageKey);
    if (messageFiles.has(previous)) messageStyle.value = previous;
  } catch {}
  let typeTimer, keyPress, typing = false, quietKeys = false;
  const keysButton = document.querySelector("#typing-sound");
  const typingKey = "love-in-a-pop.typing-sound";
  const styles = document.querySelector("#typing-style");
  const previewButton = document.querySelector("#preview-typing");
  const feedback = document.querySelector("#typing-status");
  const styleKey = "love-in-a-pop.typing-style";
  const files = new Set(Array.from(styles.options,o=>o.value).filter(name=>name !== "soft"));
  const buffers = new Map();
  let previewId = 0, previewTimer, sample;
  try {
    const saved = localStorage.getItem(styleKey);
    if (files.has(saved)) styles.value = saved;
  } catch {}
  try { quietKeys = localStorage.getItem(typingKey) === "off"; } catch {}
  keysButton.checked = !quietKeys;
  keysButton.onchange = () => {
    stopPreview();
    quietKeys = !keysButton.checked;
    try { localStorage.setItem(typingKey,quietKeys ? "off" : "on"); } catch {}
    window.LoveDevice?.preference?.(typingKey,quietKeys ? "off" : "on");
    if (!quietKeys) prime();
    updateKeys();
  };
  try { muted = localStorage.getItem(key) === "off"; } catch {}
  function label() {
    button.setAttribute("aria-pressed",String(!muted));
    button.title = muted ? "Turn sounds on and preview" : "Mute messages and typing";
    button.querySelector("span").textContent = muted ? "Muted" : "Sound";
    messagePreview.disabled = messageStyle.value === "silent";
    messageFeedback.textContent = muted ? "All chat sounds are muted. Preview still works." :
      messagePreview.disabled ? "Messages arrive without a sound." : "";
  }
  function saveAlert() {
    saveNative?.(muted ? "silent" : messageStyle.value);
  }
  function loadMessage(name) {
    if (!context || !messageFiles.has(name) || name === "silent") return;
    if (!clips.has(name)) {
      const request = fetch("alerts/raw/message_"+name+".wav")
        .then(r=>{ if (!r.ok) throw Error(); return r.arrayBuffer(); })
        .then(bytes=>context.decodeAudioData(bytes))
        .catch(()=>{ clips.delete(name); });
      clips.set(name,request);
    }
    return clips.get(name);
  }
  function loadStyle(name) {
    if (!context || !files.has(name) || buffers.has(name)) return;
    const request = fetch("vendor/typing/"+name+".ogg")
      .then(r => { if (!r.ok) throw Error(); return r.arrayBuffer(); })
      .then(bytes=>context.decodeAudioData(bytes))
      .then(buffer=>buffers.set(name,buffer))
      .catch(()=>{ buffers.delete(name); });
    buffers.set(name,request);
  }
  function prime(preview = false) {
    if (muted && !preview) return;
    try {
      const Engine = window.AudioContext || window.webkitAudioContext;
      context ??= new Engine();
      if (context.state !== "running") context.resume().catch(() => {});
      if (preview || !quietKeys) loadStyle(styles.value);
      loadMessage(messageStyle.value);
    } catch { /* Visual updates still work if audio is unavailable. */ }
  }
  async function play(preview = false) {
    if (messageStyle.value === "silent" || (!preview && (muted || Date.now()-last < 550))) return;
    if (!preview) last = Date.now();
    stopPreview();
    const id = playId;
    prime(preview);
    const buffer = await loadMessage(messageStyle.value);
    if (id !== playId || (!preview && muted)) return;
    if (!buffer || !context || context.state === "closed") {
      if (preview) messageFeedback.textContent = "Couldn’t load that sound. Try again.";
      return;
    }
    playing = context.createBufferSource();
    playing.buffer = buffer;
    playing.connect(context.destination);
    playing.start();
  }
  messageStyle.onchange = () => {
    stopPreview();
    try { localStorage.setItem(messageKey,messageStyle.value); } catch {}
    window.LoveDevice?.preference?.(messageKey,messageStyle.value);
    label();
    saveAlert();
    if (!muted) play(true);
  };
  messagePreview.onclick = () => play(true);
  // A short, damped tap followed by the quieter key release. Timing is
  // invented here on the listener's device, independent of actual keystrokes.
  function press() {
    if (context?.state !== "running") return;
    const source = context.createBufferSource();
    const effect = buffers.get(styles.value);
    if (effect?.duration) {
      const gain = context.createGain();
      gain.gain.value = styles.value === "switch_001" ? .28 : .19;
      source.buffer = effect;
      source.playbackRate.value = .96 + Math.random()*.08;
      source.connect(gain);
      gain.connect(context.destination);
    } else {
      const rate = context.sampleRate;
      const buffer = context.createBuffer(1,Math.ceil(rate*.072),rate);
      const samples = buffer.getChannelData(0);
      const release = .032 + Math.random()*.014;
      const variation = .85 + Math.random()*.3;
      let previous = 0;
      for (let i=0; i<samples.length; i++) {
        const t = i/rate;
        const up = t > release;
        const age = up ? t-release : t;
        previous = previous*.48 + Math.random()-.5;
        const impact = previous*.38 + Math.sin(age*variation*(up ? 5600 : 3100))*.12;
        samples[i] = (up ? .42 : 1)*impact*Math.min(1,age*2600)*Math.exp(-age*190);
      }
      source.buffer = buffer;
      source.connect(context.destination);
    }
    source.start();
    return source;
  }
  function stopPreview() {
    playId++;
    playing?.stop();
    playing = null;
    previewId++;
    clearTimeout(previewTimer);
    sample?.stop();
    sample = null;
    feedback.textContent = "";
  }
  async function previewStyle() {
    stopPreview();
    const id = previewId;
    prime(true);
    const name = styles.value;
    await buffers.get(name);
    if (previewId !== id || !document.querySelector("#chat-preferences").open || document.hidden) return;
    if (!context || context.state === "closed" || (name !== "soft" && !buffers.has(name))) {
      feedback.textContent = "Couldn’t load this sound. Try again.";
      return;
    }
    const sequence = [140,105,280,125];
    function next() {
      sample?.stop();
      sample = press();
      if (sequence.length) previewTimer = setTimeout(next,sequence.shift());
    }
    next();
  }
  styles.onchange = () => {
    stopPreview();
    try { localStorage.setItem(styleKey,styles.value); } catch {}
    window.LoveDevice?.preference?.(styleKey,styles.value);
    if (!muted && !quietKeys) previewStyle();
  };
  previewButton.onclick = previewStyle;
  document.querySelector("#chat-preferences").addEventListener("close",stopPreview);
  function tap() {
    keyPress?.stop();
    keyPress = press();
    typeTimer = setTimeout(tap,105 + Math.random()*130 + (Math.random()<.18 ? 230 : 0));
  }
  function updateKeys() {
    if (typing && !muted && !quietKeys && !document.hidden && !document.querySelector("dialog[open]")) {
      if (!typeTimer) tap();
    } else {
      clearTimeout(typeTimer);
      typeTimer = null;
      keyPress?.stop();
      keyPress = null;
    }
  }
  function setTyping(value) {
    typing = value;
    updateKeys();
  }
  document.addEventListener("visibilitychange",() => {
    if (document.hidden) stopPreview();
    updateKeys();
  });
  new MutationObserver(updateKeys).observe(document.body,{attributes:true,subtree:true,attributeFilter:["open"]});
  button.onclick = () => {
    muted = !muted;
    try { localStorage.setItem(key,muted ? "off" : "on"); } catch {}
    window.LoveDevice?.preference?.(key,muted ? "off" : "on");
    label();
    saveAlert();
    if (muted) stopPreview();
    else { prime(); play(true); }
    updateKeys();
  };
  label();
  return {prime,play,setTyping,saveAlert,stop() { setTyping(false); stopPreview(); }};
}
