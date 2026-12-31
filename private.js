"use strict";

const Rooms = (() => {
  const $ = selector => document.querySelector(selector);
  const service = "https://love-in-a-pop.joshuaredeem.workers.dev";
  const local = ["localhost","127.0.0.1"].includes(location.hostname);
  const hosted = location.origin === service || local;
  const plain = "https://joshuaroug2083.github.io/love-in-a-pop/";
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const randomBytes = n => crypto.getRandomValues(new Uint8Array(n));
  const hex = buf => Array.from(new Uint8Array(buf), x => x.toString(16).padStart(2, "0")).join("");
  const hash = async text => hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));

  function encode(bytes) {
    let raw = "";
    for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return btoa(raw).replaceAll("+","-").replaceAll("/","_").replace(/=+$/, "");
  }
  const decode = str => Uint8Array.from(atob(str.replaceAll("-","+").replaceAll("_","/")), c => c.charCodeAt(0));

  // The link supplies a random salt and one role's secret. A shared phrase is
  // required for chat. The content key is never sent with a request.
  async function keys(salt, code) {
    const base = await crypto.subtle.importKey("raw",encoder.encode(code || "single-view"),"PBKDF2",false,["deriveBits"]);
    const material = await crypto.subtle.deriveBits({
      name:"PBKDF2", salt:decode(salt), hash:"SHA-256", iterations:600000
    },base,512);
    const key = await crypto.subtle.importKey("raw",material.slice(0,32),"AES-GCM",false,["encrypt","decrypt"]);
    const auth = await crypto.subtle.importKey("raw",material.slice(32),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    return {key, proof:async secret => hex(await crypto.subtle.sign("HMAC",auth,decode(secret)))};
  }

  async function seal(key, label, data) {
    const iv = randomBytes(12);
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    const ciphertext = await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(label)},key,bytes);
    const result = new Uint8Array(12+ciphertext.byteLength);
    result.set(iv);
    result.set(new Uint8Array(ciphertext),12);
    return encode(result);
  }

  async function read(key, label, box) {
    const data = decode(box);
    return crypto.subtle.decrypt({
      name:"AES-GCM",iv:data.subarray(0,12),additionalData:encoder.encode(label)
    },key,data.subarray(12));
  }

  let account = null;
  let pending = null;
  let registering = false;
  const accountDialog = $("#account");
  const library = $("#library-dialog");
  const credentials = $("#credentials");

  function switchForm(signup) {
    registering = signup;
    $("#signin").setAttribute("aria-pressed",String(!signup));
    $("#signup").setAttribute("aria-pressed",String(signup));
    $("#confirm-password").hidden = !signup;
    $("#again").required = signup;
    $("#password").autocomplete = signup ? "new-password" : "current-password";
    $("#login-error").textContent = "";
    $("#credentials button").textContent = signup ? "Create account" : "Sign in";
  }

  function requireAccount(next) {
    if (account) return next();
    pending = next;
    const joining = invite?.type === "chat";
    switchForm(joining);
    $("#account-title").textContent = joining ? "A chat for two" : "Your little corner";
    $("#account .intro").textContent = joining
      ? "You need your own account and the shared code to open this invite. Already have an account? Tap Sign in."
      : "No public profiles. Only someone you invite with a link and code can join your chat.";
    accountDialog.showModal();
    if (!joining) Guide.welcome(2);
  }

  $("#signup").onclick = () => switchForm(true);
  $("#signin").onclick = () => switchForm(false);
  $("#account .close").onclick = () => accountDialog.close();
  accountDialog.addEventListener("close", () => {
    $("#password").value = $("#again").value = "";
  });

  credentials.onsubmit = async event => {
    event.preventDefault();
    const nickname = $("#alias").value.toLowerCase().trim();
    const password = $("#password").value;
    const signup = registering;
    const error = $("#login-error");
    if (!/^[a-z0-9_.-]{3,24}$/.test(nickname)) {
      error.textContent = "Use 3–24 letters, digits, dots, underscores or dashes.";
      return;
    }
    if (signup && (password.trim().length < 10 || password !== $("#again").value)) {
      error.textContent = "Both passwords must match and have at least 10 characters.";
      return;
    }
    const controls = accountDialog.querySelectorAll("form button,.modes button");
    controls.forEach(el => el.disabled = true);
    error.textContent = "One moment…";
    try {
      const id = await hash("love-profile-v1/" + nickname);
      const derived = await keys(id,password);
      const profile = {id,nickname,key:derived.key,login:await derived.proof(id),check:await hash(password.trim())};
      await api(signup ? "register" : "login",{},null,profile);
      if (!accountDialog.open) return;
      account = profile;
      accountDialog.close();
      pending?.();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      controls.forEach(el => el.disabled = false);
    }
  };

  async function bookmark(salt,secret,type,title,invitation) {
    return seal(account.key,"bookmark",JSON.stringify({salt,secret,type,title,invitation}));
  }

  function goToChat(hash) {
    if (library.open) library.close();
    if ($("#composer").open) $("#composer").close();
    history.replaceState(null,"",location.pathname + hash);
    $("#title").textContent = "Just us two";
    $("#address").textContent = "For you";
    $(".invalid").hidden = true;
    card.hidden = false;
    card.classList.remove("open");
    setup(showNote);
    handleClick();
  }

  let showNote;
  async function showLibrary() {
    if (!account) return requireAccount(showLibrary);
    if (!library.open) library.showModal();
    $("#profile-name").textContent = "Signed in as " + account.nickname;
    const shelf = $("#shelf");
    shelf.textContent = "Loading…";
    try {
      const {chats} = await api("list");
      $("#remove-profile").hidden = !!chats.length;
      shelf.textContent = chats.length ? "" : "Your chats will appear here after you create or accept an invitation.";
      for (const chat of chats) {
        let item;
        try { item = JSON.parse(decoder.decode(await read(account.key,"bookmark",chat.entry))); }
        catch { continue; }
        const line = document.createElement("button");
        const name = document.createElement("strong");
        const date = document.createElement("small");
        const label = item.title || "Invitation";
        name.textContent = label;
        date.textContent = new Date(chat.added).toLocaleString([], {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}) + "  ·  " + chat.room.slice(-5);
        line.append(name,date);
        line.onclick = () => goToChat("#" + item.type + "=" + [chat.room,item.salt,item.secret].join("."));
        const row = document.createElement("div");
        row.className = "chat-row";
        row.append(line);
        if (item.invitation) {
          const shareAgain = document.createElement("button");
          shareAgain.textContent = "Copy invite";
          shareAgain.onclick = async () => {
            const link = location.origin + "/#chat=" + [chat.room,item.salt,item.invitation].join(".");
            try {
              await navigator.clipboard.writeText(link);
              shareAgain.textContent = "Copied!";
            } catch {
              const field = document.createElement("input");
              field.readOnly = true;
              field.setAttribute("aria-label","Invitation link");
              field.value = link;
              row.after(field);
              field.select();
              shareAgain.textContent = "Select link";
              shareAgain.onclick = () => field.select();
            }
          };
          row.append(shareAgain);
        }
        shelf.append(row);
      }
    } catch (error) {
      shelf.textContent = error.message;
    }
  }

  $("#remove-profile").onclick = async () => {
    if (!window.confirm("Permanently delete this empty account? You won’t be able to undo this.")) return;
    try {
      await api("remove-profile");
      $("#logout").click();
    } catch {
      $("#profile-error").textContent = "End all chats before deleting this account. Refresh and try again.";
    }
  };
  $("#logout").onclick = () => { account = null; location.replace(location.pathname + "?signedout"); };
  $("#library-dialog .close").onclick = () => library.close();
  $("#library").onclick = e => {
    if (!hosted) return;
    e.preventDefault();
    showLibrary();
  };

  function connect(display, newChat) {
    showNote = display;
    $("#new-chat").onclick = () => {
      library.close();
      newChat();
    };
    if (location.hash === "#chats" && hosted) showLibrary();
  }

  async function api(action, data = {}, room = null, profile = account) {
    const headers = {"Content-Type":"application/json"};
    if (profile) {
      headers["X-User"] = profile.id;
      headers["X-Login"] = profile.login;
    }
    if (room) headers.Authorization = "Bearer " + room.token;
    const path = room ? room.id + "/" + action : action;
    let response;
    try {
      response = await fetch("/api/" + path, {
        method:"POST",headers,body:JSON.stringify(data),cache:"no-store",
        credentials:"omit",redirect:"error",signal:AbortSignal.timeout(30000)
      });
    } catch {
      throw Error("Couldn’t connect. Check your internet and try again.");
    }
    if (!response.ok) {
      const errors = {
        401:"Check your username and password or create an account.",
        409:"That username is taken. Choose another or sign in.",
        412:"This link belongs to a different account or has already been claimed. Use your own link.",
        403:"That code or link didn’t work. Check both and try again.",
        410:"This letter has already been opened or has expired.",
        413:"This file is too large. Try a smaller photo or a shorter recording.",
        429:"Too many attempts. Wait a minute, then try again.",
        507:"This chat is full. You can still read it or start a new chat."
      };
      throw Object.assign(Error(errors[response.status] || "Couldn’t complete this request. Try again."),{status:response.status});
    }
    return response.json();
  }

  async function create(note, once, code) {
    if (!hosted || !window.crypto?.subtle) throw Error("Open the secure editor to make this link.");
    if (code && account.check === await hash(code)) throw Error("Use a shared code that is different from your own password.");
    const salt = encode(randomBytes(32));
    const guest = encode(randomBytes(32));
    const owner = code ? encode(randomBytes(32)) : null;
    const k = await keys(salt,code);
    const {id} = await api("create",{
      guest:await hash(await k.proof(guest)),owner:owner ? await hash(await k.proof(owner)) : null,
      bookmark:owner ? await bookmark(salt,owner,"mine","For " + note.name,guest) : null,
      intro:await seal(k.key,"letter",JSON.stringify(note)),once
    });
    const link = (type,secret) => location.origin + "/#" + type + "=" + [id,salt,secret].join(".");
    return {url:link(owner ? "chat" : "once", guest),mine:owner ? link("mine",owner) : ""};
  }

  const gate = $("#gate");
  const unlock = $("#unlock");
  const notice = $(".notice");
  const main = $("main");
  const thread = $("#thread");
  let active = null;
  let invite = null;
  let unlocked = false;
  let onOpen;

  function say(text) {
    notice.textContent = text;
    notice.hidden = !text;
  }

  function closed(text) {
    dispose();
    if (gate.open) gate.close();
    if ($("#confirm-end").open) $("#confirm-end").close();
    main.hidden = false;
    thread.hidden = true;
    card.hidden = true;
    card.classList.remove("gift","open");
    $("#title").textContent = "Letter closed";
    say("");
    $(".invalid").textContent = text;
    $(".invalid").hidden = false;
    $("#announcement").textContent = "";
    $(".greeting").textContent = "";
    $("#name").textContent = "";
    $("#signed").textContent = "";
    $("#address").textContent = "For you";
    $(".utilities").hidden = false;
  }

  function setup(show) {
    const match = /^#(once|chat|mine)=([a-f0-9]{64})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(location.hash);
    if (!match || !hosted) return false;
    onOpen = show;
    const [,type,id,salt,secret] = match;
    invite = {type,id,salt,secret};
    card.classList.add("gift");
    $(".utilities").hidden = true;
    const once = type === "once";
    const label = once ? "Open once" : "Unlock";
    button.querySelector(".label").textContent = label;
    button.setAttribute("aria-label",label);
    say(once ? "You can read this letter once. It disappears when you close it." :
      "You’ll need the code you both agreed on.");
    return true;
  }

  async function enter(code) {
    const status = $("#gate-status");
    const submit = unlock.querySelector("button");
    const once = invite.type === "once";
    const context = invite;
    button.disabled = submit.disabled = true;
    if (once) say("Opening…");
    else status.textContent = "Unlocking…";
    try {
      const k = await keys(context.salt, code);
      const room = {id:context.id,key:k.key,token:await k.proof(context.secret),after:0,interaction:Date.now()};
      const entry = context.type === "chat" ? await bookmark(context.salt,context.secret,"chat","Private invitation") : null;
      const data = await api("open",{bookmark:entry},room);
      if (!once && !gate.open) return;
      room.side = data.side;
      room.once = data.once;
      const note = data.intro ? JSON.parse(decoder.decode(await read(k.key,"letter",data.intro))) : null;
      if (!once && !gate.open) return;
      $("#secret").value = "";
      if (gate.open) gate.close();
      stopConfetti();
      active = room;
      unlocked = true;
      if (data.chat && (room.side === "owner" || !note)) return openThread();
      if (!note) return closed("This letter has already been opened.");
      onOpen(note);
      celebrate();
      const next = data.chat ? "Open chat" : "Close letter";
      button.querySelector(".label").textContent = next;
      button.setAttribute("aria-label",next);
      button.querySelector(".repeat").setAttribute("hidden","");
      say(data.once ? "This letter won’t reopen. Read it before you leave." : "Keep your link to come back.");
    } catch (err) {
      if (err.status === 410) return closed(once ? err.message : "This chat has ended or expired.");
      const error = err.name === "OperationError" ? "This link appears damaged." : err.message;
      if (once) say(error);
      else status.textContent = error;
    } finally {
      button.disabled = submit.disabled = false;
    }
  }

  function enterInvitation() {
    if (invite?.type === "chat" || invite?.type === "mine") handleClick();
  }

  function handleClick() {
    if (!invite) return false;
    if (unlocked) {
      stopConfetti();
      if (invite.type === "once") closed("This one-time letter has been opened.");
      else openThread();
    } else if (invite.type === "once") enter("");
    else {
      if (!account) {
        requireAccount(handleClick);
        return true;
      }
      $("#gate-account").textContent = "Signed in as " + account.nickname + ". Enter the shared phrase for this chat.";
      $("#gate-status").textContent = "";
      gate.showModal();
      if (invite.type === "chat" && !Guide.seen()) Guide.welcome(3);
      else $("#secret").focus();
    }
    return true;
  }

  $("#gate .close").onclick = () => gate.close();
  gate.addEventListener("close", () => { $("#secret").value = ""; });
  unlock.onsubmit = e => {
    e.preventDefault();
    const code = $("#secret").value.trim();
    if (code) enter(code);
    else $("#gate-status").textContent = "Please enter your shared code.";
  };

  const stream = $("#stream");
  const send = $("#send");
  const input = $("#say");
  const photo = $("#photo");
  const record = $("#record");
  const sample = $("#sample");
  const draft = $("#draft");
  const status = $("#chat-status");
  const connection = $("#connection");
  const urls = new Set();
  let timer, clock, recorder, attachment, preparing = false, sending = false;
  const ended = "This chat has ended or expired. Neither link can open it again.";
  const mimeTypes = ["image/jpeg","audio/webm","audio/mp4","audio/ogg"];

  function openThread() {
    if (active.once) {
      $(".greeting").textContent = "";
      $("#signed").textContent = "";
      $("#name").textContent = "";
      $("#announcement").textContent = "";
      $("#address").textContent = "For you";
    }
    main.hidden = true;
    thread.hidden = false;
    $("#thread-title").textContent = "Just us two";
    connection.textContent = active.side === "owner" ? "Your sender link" : "Your invitation";
    refresh(active);
    $("#lock").focus({preventScroll:true});
  }

  function mediaNode(blob) {
    const image = blob.type === "image/jpeg";
    const node = document.createElement(image ? "img":"audio");
    if (image) node.alt = "Shared photo";
    else node.controls = true;
    const url = URL.createObjectURL(blob);
    urls.add(url);
    node.src = url;
    return node;
  }

  function revoke(node) {
    const url = node?.src;
    if (url && urls.delete(url)) URL.revokeObjectURL(url);
  }

  const lifetime = $("#lifetime");
  const single = $("#single");
  const onceDialog = $("#disappearing");
  let countdown, deadline;
  lifetime.onchange = () => { $("#vanish-hint").hidden = lifetime.value === "0"; };

  function hideView() {
    clearInterval(countdown);
    clearTimeout(deadline);
    revoke(single.firstElementChild);
    single.replaceChildren();
    if (onceDialog.open) onceDialog.close();
  }
  $("#dismiss").onclick = hideView;
  onceDialog.addEventListener("cancel",hideView);

  function openOnlyOnce(node,seconds) {
    const until = Date.now() + seconds * 1000;
    single.replaceChildren(node);
    const tick = () => {
      const remaining = Math.ceil((until - Date.now()) / 1000);
      $("#remaining").textContent = "Disappears in " + remaining + "s";
      if (remaining <= 0) hideView();
    };
    tick();
    onceDialog.showModal();
    if (node.tagName === "AUDIO") node.play().catch(() => {});
    deadline = setTimeout(hideView,seconds * 1000);
    countdown = setInterval(tick,200);
  }

  function viewButton(room,post,bubble,mine) {
    const open = document.createElement("button");
    open.textContent = (mine ? "Sent · view once" : "Open once") + " · " + post.duration + "s";
    open.disabled = mine;
    bubble.append(open);
    open.onclick = async () => {
      open.disabled = true;
      try {
        const data = await api("view",{id:post.id},room);
        bubble.remove();
        const decrypted = await read(room.key,post.author + "/" + post.kind + "/" + data.duration,data.box);
        if (room !== active || document.hidden) return;
        let node;
        if (data.kind === "text") {
          node = document.createElement("p");
          node.dir = "auto";
          node.textContent = decoder.decode(decrypted);
        } else {
          const bytes = new Uint8Array(decrypted);
          const type = mimeTypes[bytes[0]];
          if (!type || (type === "image/jpeg") !== (data.kind === "image")) throw Error("Unsupported file.");
          node = mediaNode(new Blob([bytes.subarray(1)],{type}));
        }
        openOnlyOnce(node,data.duration);
      } catch (err) {
        if (err.status === 410) return closed(ended);
        if (err.status === 404) bubble.remove();
        open.disabled = false;
        status.textContent = err.status === 404 ? "Already viewed." : err.message;
      }
    };
  }

  function addPost(room,post,text) {
    const bubble = document.createElement("div");
    if (post.kind === "gone") return;
    bubble.dataset.post = post.id;
    const mine = post.author === room.side;
    bubble.className = "bubble" + (mine ? " sent" : "");
    if (post.duration) {
      viewButton(room,post,bubble,mine);
    } else if (post.kind === "text") {
      const p = document.createElement("p");
      p.dir = "auto";
      p.textContent = text;
      bubble.append(p);
    } else {
      const load = document.createElement("button");
      const image = post.kind === "image";
      const label = image ? "View photo" : "Load voice note";
      load.textContent = label;
      load.onclick = async () => {
        load.disabled = true;
        load.textContent = "Loading…";
        try {
          const {box} = await api("media",{id:post.id},room);
          const bytes = new Uint8Array(await read(room.key,post.author + "/" + post.kind,box));
          if (room !== active) return;
          const type = mimeTypes[bytes[0]];
          if (!type || image !== (bytes[0] === 0)) throw Error("Unsupported file.");
          const node = mediaNode(new Blob([bytes.subarray(1)],{type}));
          load.replaceWith(node);
          if (image) node.onload = () => node.scrollIntoView({block:"nearest"});
          else node.play().catch(() => {});
        } catch (err) {
          if (err.status === 410) return closed(ended);
          load.textContent = label;
          load.disabled = false;
          status.textContent = "Couldn’t open this attachment. Try again.";
        }
      };
      bubble.append(load);
    }
    const time = document.createElement("small");
    time.textContent = (post.duration ? "Anonymous" : mine ? "You" : "Them") + " · " +
      new Date(post.at).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});
    bubble.append(time);
    stream.append(bubble);
  }

  async function refresh(room) {
    if (!room || room !== active || room.busy || thread.hidden) return;
    clearTimeout(timer);
    if (document.hidden) return;
    room.busy = true;
    let delay = 4000;
    try {
      const {posts,lastId,gone,revision} = await api("sync",{after:room.after,revision:room.revision},room);
      if (room !== active) return;
      for (const id of gone) stream.querySelector('[data-post="' + id + '"]')?.remove();
      room.revision = revision;
      if (room !== active) return;
      const stick = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 80;
      for (const post of posts) {
        let text = "";
        if (post.kind === "text" && !post.duration) {
          try { text = decoder.decode(await read(room.key,post.author + "/text",post.box)); }
          catch { text = "This message couldn’t be read."; }
        }
        if (room !== active) return;
        addPost(room,post,text);
        room.after = post.id;
      }
      if (stick || posts.some(p => p.author === room.side)) stream.scrollTop = stream.scrollHeight;
      connection.textContent = "Unlocked · " + (room.side === "owner" ? "Sender" : "Recipient");
      delay = room.after < lastId ? 30 : Date.now() - room.interaction > 60000 ? 12000 : 4000;
    } catch (err) {
      if (room !== active) return;
      if (err.status === 410) return closed(ended);
      connection.textContent = "Reconnecting…";
      delay = err.status === 429 ? 60000 : 8000;
    } finally {
      room.busy = false;
      if (room === active) timer = setTimeout(() => refresh(room),delay);
    }
  }

  function controls() {
    const busy = preparing || sending;
    lifetime.disabled = busy;
    $("#attach").disabled = busy || !!recorder || !!attachment;
    record.disabled = busy || !!attachment;
    record.classList.toggle("recording",!!recorder);
    record.querySelector("span").textContent = recorder ? "Stop" : "Voice";
    record.setAttribute("aria-label",recorder ? "Stop recording" : "Record voice note");
    input.disabled = !!recorder || !!attachment || preparing;
    input.readOnly = sending;
    $("#send-now").disabled = busy || !!recorder || !(attachment || input.value.trim());
    $("#discard").disabled = sending;
    draft.hidden = !recorder && !attachment;
  }

  function discard() {
    clearInterval(clock);
    if (recorder) {
      recorder.onstop = null;
      if (recorder.state === "recording") recorder.stop();
      recorder.stream.getTracks().forEach(t => t.stop());
      recorder = null;
    }
    revoke(sample.firstElementChild);
    sample.replaceChildren();
    attachment = null;
    status.textContent = "";
    controls();
  }

  function preview(kind,blob) {
    if (!blob.size || blob.size > 1280000) throw Error("Try a smaller photo or a shorter recording.");
    attachment = {kind,blob};
    sample.replaceChildren(mediaNode(blob));
    status.textContent = kind === "image" ? "Photo ready. Tap the pink arrow to send." : "Listen before sending.";
  }

  $("#attach").onclick = () => photo.click();
  $("#discard").onclick = discard;
  photo.onchange = async () => {
    const file = photo.files[0];
    photo.value = "";
    if (!file) return;
    const room = active;
    preparing = true;
    controls();
    try {
      if (file.size > 15000000) throw Error("Choose a photo under 15 MB.");
      if (!/^image\/(png|jpeg|webp|gif|avif|heic|heif)$/i.test(file.type))
        throw Error("Choose a photo such as a JPG, PNG or WebP.");
      let bitmap;
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        const pic = new Image();
        const source = URL.createObjectURL(file);
        try {
          pic.src = source;
          await pic.decode();
          bitmap = pic;
        } catch {
          throw Error("This device couldn’t read the photo. Try a JPG or PNG.");
        } finally {
          URL.revokeObjectURL(source);
        }
      }
      const scale = Math.min(1,1400 / Math.max(bitmap.width,bitmap.height));
      const surface = document.createElement("canvas");
      surface.width = Math.max(1,Math.round(bitmap.width * scale));
      surface.height = Math.max(1,Math.round(bitmap.height * scale));
      const ctx = surface.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0,0,surface.width,surface.height);
      ctx.drawImage(bitmap,0,0,surface.width,surface.height);
      bitmap.close?.();
      const blob = await new Promise(resolve => surface.toBlob(resolve,"image/jpeg",.78));
      if (!blob) throw Error("Couldn’t prepare this photo.");
      if (room === active) preview("image",blob);
    } catch (err) {
      status.textContent = err.message || "Choose a different photo.";
    } finally {
      preparing = false;
      controls();
    }
  };

  record.onclick = async () => {
    if (recorder) {
      if (recorder.state === "recording") recorder.stop();
      return;
    }
    const room = active;
    let mic;
    preparing = true;
    controls();
    try {
      if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia)
        throw Error("This browser can’t record voice notes.");
      const mimeType = ["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus","audio/webm"]
        .find(t => MediaRecorder.isTypeSupported(t));
      if (!mimeType) throw Error("This browser can’t record a supported audio format.");
      mic = await navigator.mediaDevices.getUserMedia({audio:true});
      if (room !== active) return mic.getTracks().forEach(t => t.stop());
      const pieces = [];
      const capture = new MediaRecorder(mic,{mimeType,audioBitsPerSecond:32000});
      recorder = capture;
      capture.ondataavailable = e => { if (e.data.size) pieces.push(e.data); };
      capture.onstop = () => {
        mic.getTracks().forEach(t => t.stop());
        if (room !== active || recorder !== capture) return;
        clearInterval(clock);
        recorder = null;
        try { preview("voice",new Blob(pieces,{type:mimeType.split(";")[0]})); }
        catch (err) { discard(); status.textContent = err.message; }
        controls();
      };
      capture.onerror = () => { discard(); status.textContent = "Recording stopped. Please try again."; };
      capture.start();
      const start = Date.now();
      const tick = () => {
        const seconds = Math.floor((Date.now()-start)/1000);
        sample.textContent = "Recording · " + seconds + "s / 60s";
        if (seconds >= 60 && capture.state === "recording") capture.stop();
      };
      status.textContent = "Tap the square to stop and listen.";
      tick();
      clock = setInterval(tick,250);
    } catch (err) {
      mic?.getTracks().forEach(t => t.stop());
      recorder = null;
      status.textContent = err.name === "NotAllowedError" ? "Allow microphone access to record a voice note." : err.message;
    } finally {
      preparing = false;
      controls();
    }
  };

  input.oninput = controls;
  input.onkeydown = e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer:coarse)").matches) {
      e.preventDefault();
      send.requestSubmit();
    }
  };
  send.onsubmit = async e => {
    e.preventDefault();
    const room = active;
    if (sending || recorder || preparing || (!attachment && !input.value.trim())) return;
    sending = true;
    status.textContent = "Sending…";
    const kind = attachment?.kind || "text";
    const duration = Number(lifetime.value);
    controls();
    try {
      let data = input.value.trim();
      if (attachment) {
        const blob = attachment.blob;
        data = new Uint8Array(blob.size+1);
        data[0] = mimeTypes.indexOf(blob.type);
        data.set(new Uint8Array(await blob.arrayBuffer()),1);
      }
      const label = room.side + "/" + kind + (duration ? "/" + duration : "");
      const box = await seal(room.key,label,data);
      if (room !== active) return;
      await api("send",{kind,box,duration},room);
      if (room !== active) return;
      if (!attachment) input.value = "";
      lifetime.value = "0";
      lifetime.onchange();
      discard();
      room.interaction = Date.now();
      refresh(room);
    } catch (err) {
      if (err.status === 410) return closed(ended);
      status.textContent = err.message;
    } finally {
      sending = false;
      controls();
      if (room === active && !attachment && !matchMedia("(pointer:coarse)").matches) input.focus();
    }
  };

  function dispose() {
    clearTimeout(timer);
    hideView();
    discard();
    active = null;
    input.value = "";
    urls.forEach(url => URL.revokeObjectURL(url));
    urls.clear();
    stream.querySelectorAll(".bubble").forEach(node => node.remove());
  }

  const confirm = $("#confirm-end");
  $("#end").onclick = () => confirm.showModal();
  $("#cancel-end").onclick = () => confirm.close();
  $("#delete-room").onclick = async () => {
    try {
      await api("end",{},active);
      closed(ended);
    } catch (err) {
      if (err.status === 410) closed(ended);
      else $("#end-status").textContent = err.message;
    }
  };
  $("#lock").onclick = () => {
    dispose();
    location.reload();
  };
  window.addEventListener("pagehide",() => {
    if (invite) closed("Locked.");
    account = null;
  });
  window.addEventListener("pageshow",e => { if (hosted && e.persisted) location.reload(); });
  document.addEventListener("visibilitychange",() => {
    if (document.hidden && onceDialog.open) hideView();
    if (!thread.hidden && !document.hidden) refresh(active);
  });
  controls();
  return {create,setup,enterInvitation,handleClick,service,plain,hosted,local,connect,goToChat,requireAccount,signedIn:() => !!account};
})();
