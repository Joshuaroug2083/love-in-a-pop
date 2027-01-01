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
    return materialKeys(material);
  }

  async function materialKeys(material) {
    const key = await crypto.subtle.importKey("raw",material.slice(0,32),"AES-GCM",false,["encrypt","decrypt"]);
    const auth = await crypto.subtle.importKey("raw",material.slice(32),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    return {key, material, proof:async secret => hex(await crypto.subtle.sign("HMAC",auth,decode(secret)))};
  }

  async function sealBytes(key, label, data) {
    const iv = randomBytes(12);
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    const ciphertext = await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(label)},key,bytes);
    const result = new Uint8Array(12+ciphertext.byteLength);
    result.set(iv);
    result.set(new Uint8Array(ciphertext),12);
    return result;
  }

  async function seal(key, label, data) {
    return encode(await sealBytes(key,label,data));
  }

  function read(key, label, box) {
    return readBytes(key,label,decode(box));
  }

  function readBytes(key, label, data) {
    return crypto.subtle.decrypt({
      name:"AES-GCM",iv:data.subarray(0,12),additionalData:encoder.encode(label)
    },key,data.subarray(12));
  }

  // A tab remembers only a revocable, room-specific grant. Never persist the
  // profile proof, account key, shared phrase, room proof or decrypted content.
  const tabKey = "love-in-a-pop.room.v1";
  function clearTab() {
    try { sessionStorage.removeItem(tabKey); } catch { /* Storage disabled */ }
  }
  function readTab(id,type) {
    if (phone || account || type === "once") return null;
    try {
      const item = JSON.parse(sessionStorage.getItem(tabKey));
      if (item?.id === id && item.type === type && item.until > Date.now() &&
          /^[0-9a-f]{64}$/.test(item.secret) && /^[0-9a-f]{64}$/.test(item.user)) return item;
    } catch { /* A new sign-in works without browser storage. */ }
    return null;
  }
  function saveTab(item) {
    try { sessionStorage.setItem(tabKey,JSON.stringify(item)); } catch { /* Storage disabled */ }
  }

  let account = null;
  // Only a live document can reuse an unlock. Keep the non-exportable key
  // and the two proofs needed for a fresh, server-checked open. Never keep
  // the phrase, raw key material, messages, media or a running chat here.
  const sessionChats = new Map();
  function sessionFor(context) {
    if (!account || !context.reopen || context.tab) return;
    const entry = sessionChats.get(context.id);
    if (entry && entry.user === account.id && entry.type === context.type &&
        entry.salt === context.salt && entry.link === context.secret) return entry;
  }
  function updateLocks() {
    $("#lock-inbox").hidden = $("#lock-gate").hidden = !sessionChats.size;
  }
  function forgetUnlock(room) {
    if (room && sessionChats.get(room.id)?.key === room.key) {
      sessionChats.delete(room.id);
      updateLocks();
    }
  }
  function clearUnlocks() {
    sessionChats.clear();
    updateLocks();
  }
  let pending = null;
  let registering = false;
  const accountDialog = $("#account");
  const library = $("#library-dialog");
  const credentials = $("#credentials");

  // The installed apps can remember an account. They accept a strict allowlist of
  // account fields. Chat codes and room credentials never go over this bridge.
  const phone = hosted && window.LoveDevice?.postMessage ? window.LoveDevice : null;
  const desktop = phone?.platform === "windows";
  const startOnPhone = hosted && ["#app","#app-alert"].includes(location.hash);
  const requests = new Map();
  let sequence = 0;
  let remembered = false;
  let restoreIssue = false;
  let androidVersion = 0;
  let lastRoom;
  let lookup = 0;
  const upgrade = $("#app-upgrade");
  const remindAt = "love-in-a-pop.upgrade-reminder";

  // The hosted page is refreshed on every desktop launch. Native releases
  // still need the user's confirmation in Windows Installer.
  function windowsUpdate(manual) {
    const latest = document.documentElement.dataset.windowsVersion;
    const available = phone.version && latest.localeCompare(phone.version,"en",{numeric:true}) > 0;
    if (!manual && !available) return;
    $("#upgrade-title").textContent = available ? "A Windows update" : "You’re up to date";
    $("#upgrade-copy").textContent = available
      ? "Get Love in a Pop " + latest + " for Windows. Right-click the heart by the clock, choose Quit, then run the new installer."
      : "Love in a Pop for Windows " + (phone.version || latest) + ". Chat features update when you reopen the app.";
    $("#upgrade-now").hidden = !available;
    $("#upgrade-now").href = plain + "#windows";
    $("#upgrade-now").textContent = "Get the Windows update";
    $("#upgrade-later").textContent = available ? "Later" : "Done";
    $("#upgrade-now").onclick = $("#upgrade-later").onclick = () => upgrade.close();
    return new Promise(resolve => {
      upgrade.onclose = resolve;
      upgrade.showModal();
    });
  }

  // APKs through 1.2.0 have no build number on the account bridge. The same
  // link opens the official install page on 1.0/1.1 and the native check on 1.2.
  function offerUpgrade() {
    if (!startOnPhone && !/^#(chat|mine)=/.test(location.hash)) return;
    try { if (Number(localStorage.getItem(remindAt)) > Date.now()) return; } catch {}
    const later = () => {
      try { localStorage.setItem(remindAt,String(Date.now() + 86400000)); } catch {}
      upgrade.close();
    };
    // An Android WebView can start without document focus, even when visible.
    // Only an explicit choice (including Back) should dismiss this reminder.
    return new Promise(resolve => {
      $("#upgrade-later").onclick = later;
      $("#upgrade-now").onclick = later;
      upgrade.oncancel = later;
      upgrade.onclose = resolve;
      upgrade.showModal();
    });
  }
  if (phone) {
    document.body.classList.add(desktop ? "windows" : "phone");
    if (desktop) {
      for (const link of document.querySelectorAll(".app-updates")) {
        link.href = plain + "#windows";
        link.onclick = e => { e.preventDefault(); windowsUpdate(true); };
      }
      $("#remember-option").lastChild.textContent = "Remember my sign-in on this PC";
      $(".phone-note").textContent = "On your own PC, remember your sign-in for private alerts. Closing the window locks your chats. Right-click the heart by the clock to quit.";
      if (phone.guideSeen) Guide.mark();
    }
    $("#remember-option").hidden = false;
    phone.onmessage = event => {
      const response = JSON.parse(event.data);
      requests.get(response.seq)?.(response);
    };
  }

  if (!phone && hosted) {
    $("#remember-option").hidden = false;
    $("#remember-option").lastChild.textContent = "Remember my sign-in on this browser";
    $("#browser-warning").hidden = false;
  }
  function device(op, fields = {}, limit = op === "read" ? 10000 : 5000) {
    if (!phone) return Promise.resolve({});
    return new Promise(resolve => {
      const seq = ++sequence;
      const finish = value => {
        clearTimeout(timeout);
        requests.delete(seq);
        resolve(value);
      };
      // Cold Android WebViews can take longer to deliver the first account reply.
      const timeout = setTimeout(() => finish({}),limit);
      requests.set(seq,finish);
      try { phone.postMessage(JSON.stringify({op,seq,...fields})); }
      catch { finish({}); }
    });
  }

  async function profileFor({id,nickname,login,bookmarkKey}) {
    const raw = decode(bookmarkKey);
    if (raw.length !== 32) throw Error("Couldn’t restore account.");
    const key = await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"]);
    return {id,nickname,login,key,bookmarkKey,nameSeed:await nameSeed(raw)};
  }
  async function restoreMobile() {
    if (!phone) {
      if (!hosted || /^#(?:once=|note=)/.test(location.hash)) return;
      try {
        const saved = await BrowserLogin.read();
        if (saved) {
          account = await profileFor(saved);
          remembered = true;
          clearTab();
        }
      } catch { /* Private browsing can disable storage. */ }
      return;
    }
    let response = await device("read");
    if (response.ok !== true && !response.profile) {
      response = await device("read",{},1800);
      restoreIssue = response.ok !== true && !response.profile;
    }
    const {profile,versionCode} = response;
    if (!desktop) androidVersion = versionCode || 0;
    if (androidVersion >= 7) sound.saveAlert();
    // Older bridges can also time out on a cold start. A successful version
    // signal survives delays on later launches. This flag holds no user data.
    let nativeUpdates = Number.isInteger(versionCode) || /\bLoveInAPop\/\d+\b/.test(navigator.userAgent);
    try {
      const key = "love-in-a-pop.versioned-updater";
      if (nativeUpdates) localStorage.setItem(key,"1");
      else nativeUpdates = localStorage.getItem(key) === "1";
    } catch {}
    if (desktop) await windowsUpdate(false);
    else if (!nativeUpdates) await offerUpgrade();
    if (!profile?.id) return;
    try {
      account = await profileFor(profile);
      lastRoom = location.hash === "#app-alert" && profile.inboxRoom || profile.last;
      remembered = true;
    } catch { restoreIssue = true; }
  }

  async function forgetAccount() {
    const clearBrowser = !phone && remembered;
    clearUnlocks();
    stopLibrary();
    lookup++;
    clearTab();
    account = null;
    remembered = false;
    lastRoom = null;
    if (clearBrowser) {
      try {
        await BrowserLogin.clear();
        try { localStorage.setItem("love-in-a-pop.signed-out",String(Date.now())); } catch {}
      } catch { window.alert("Couldn’t clear the saved sign-in. Clear site data before sharing this device."); }
    }
    if (phone && !(await device("clear")).ok) {
      window.alert(desktop ? "Couldn’t confirm sign-out. Try again before sharing this PC." :
        "Couldn’t confirm sign-out. Clear the app’s storage in Android Settings before sharing this phone.");
    }
  }

  function home(locked = false) {
    clearUnlocks();
    history.replaceState(locked ? {locked:true} : null,"",location.pathname + "#app");
    location.reload();
  }

  function startApp(findChats = true) {
    cancelUnlock();
    $("#gate-status").textContent = "";
    $("#gate-title").textContent = "Love in a Pop";
    $("#gate-account").textContent = account
      ? "Enter your shared code or paste a new invitation."
      : "Enter your code, then sign in. Joining a new chat? Paste your invitation below.";
    $("#switch-account").hidden = !account;
    $("#gate .close").hidden = true;
    $("#app-options").hidden = false;
    $("#choose-chat").hidden = false;
    unlock.querySelector("button").textContent = "Continue";
    gate.showModal();
    if (restoreIssue) $("#gate-status").textContent = "Couldn’t load your saved sign-in. Reopen the app to retry or sign in from My chats.";
    if (desktop) $("#secret").focus();
    gate.oncancel = e => { if (!invite) e.preventDefault(); };
    if (account && findChats) resumeLast(false,!history.state?.locked);
  }

  async function resumeLast(submitted = false,openInbox = false) {
    const attempt = ++lookup;
    const status = $("#gate-status");
    status.textContent = "Finding your chat…";
    const profile = account;
    $("#switch-account").hidden = false;
    $("#gate-account").textContent = "Signed in as " + profile.nickname + ". Enter your shared code.";
    const current = () => attempt === lookup && account === profile && !invite && gate.open && !library.open;
    try {
      const {chats} = await api("list");
      if (!current()) return;
      let roomId;
      if (location.hash === "#app-alert") {
        roomId = lastRoom;
        // A tap can beat the background job. Resolve the latest unread chat
        // here so the push payload never needs to identify either person.
        let latest;
        for (let offset=0; offset<chats.length; offset+=12) {
          const page = await api("inbox",{offset},null,profile);
          if (!current()) return;
          for (const item of page.items) if (!latest || latest.at < item.at) latest = item;
          if (!page.more) break;
        }
        if (latest) roomId = latest.room;
      }
      // A fresh sign-in or a removed last chat can leave a single valid bookmark.
      // Never try the shared code against an arbitrary selection of chats.
      const chat = chats.find(c => c.room === roomId) || (chats.length === 1 && chats[0]);
      if (chat) {
        const item = await readBookmark(profile,chat);
        if (current()) {
          goToChat("#" + item.type + "=" + [chat.room,item.salt,item.secret].join("."),true,submitted,item.originalPeer,item.peer);
        }
      } else if (chats.length) {
        status.textContent = "Tap My chats to pick a name, or enter your code and choose the chat.";
        if (submitted) showLibrary(true,chats);
        else if (openInbox && !$("#secret").value && !$("#app-options details").open) showLibrary(false,chats);
      } else {
        if (submitted) $("#secret").value = "";
        status.textContent = "No chats yet. Paste your invitation below or create an invite.";
      }
    } catch (err) {
      if (!current()) return;
      if (err.status === 401) {
        // A failed session check must not erase this device's saved account.
        status.textContent = "Couldn’t verify your account. Tap Continue to retry, or switch accounts to sign in again.";
        return;
      }
      status.textContent = err.retryAt || err.status >= 500 ? err.message : "Couldn’t find your last chat. Check your connection and tap My chats.";
    }
  }

  function back() {
    if (upgrade.open) { $("#upgrade-later").click(); return true; }
    const dialog = Array.from(document.querySelectorAll("dialog[open]")).at(-1);
    if (dialog === gate && library.open) { library.close(); return true; }
    if (dialog === gate && !invite) return false;
    if (dialog) {
      const cancel = dialog.querySelector(".close,#cancel-end,#dismiss");
      if (cancel) cancel.click();
      else dialog.close();
      return true;
    }
    if (!$("#expressions").hidden) { expressions.close(); return true; }
    if (active && !thread.hidden && account) { $("#back-chats").click(); return true; }
    if (active || invite || !startOnPhone) { home(); return true; }
    return false;
  }

  async function matchesPassword(code) {
    if (account?.check) return account.check === await hash(code);
    if (account) return account.login === await (await keys(account.id,code)).proof(account.id);
    return false;
  }

  // Existing letters and media stay encrypted under the same content key.
  // After a code change only the wrapped key and new proof verifier are stored.
  async function unlockKeys(context,code) {
    const base = await keys(context.salt,code);
    if (context.type === "once") return base;
    const codeToken = await base.proof(context.salt);
    const info = await api("key",{}, {id:context.id,tab:context.tab,token:codeToken});
    if (!info.wrapped) return {...base,codeToken};
    const wrapping = await keys(info.salt,code);
    const material = await read(wrapping.key,"room-key/" + context.id,info.wrapped);
    return {...await materialKeys(material),codeToken};
  }

  function switchForm(signup) {
    registering = signup;
    $("#signin").setAttribute("aria-pressed",String(!signup));
    $("#signup").setAttribute("aria-pressed",String(signup));
    $("#confirm-password").hidden = !signup;
    $("#again").required = signup;
    $("#password").autocomplete = signup ? "new-password" : "current-password";
    $("#login-error").textContent = "";
    $("#forgot-password").hidden = signup;
    $("#credentials button").textContent = signup ? "Create account" : "Sign in";
  }

  function requireAccount(next,existing = false) {
    if (account) return next();
    pending = next;
    const joining = !existing && invite?.type === "chat" && !invite.tab;
    let returning = existing || !!invite?.tab;
    try { returning ||= localStorage.getItem("love-in-a-pop.visited") === "yes"; } catch {}
    switchForm(joining && !returning);
    if (invite?.tab) $("#alias").value = invite.tab.nickname;
    $("#account-title").textContent = joining ? "A chat for two" : "Your little corner";
    $("#account .intro").textContent = existing || invite?.tab
      ? "Sign in with your existing account to use My chats and start another conversation."
      : joining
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
    if (!accountDialog.open) pending = null;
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
      const login = await derived.proof(id);
      const {wrapped} = await api(signup ? "register" : "login",{},null,{id,login});
      const raw = wrapped ? await read(derived.key,"account/"+id,wrapped) : derived.material.slice(0,32);
      const bookmarkKey = encode(new Uint8Array(raw));
      const profile = await profileFor({id,nickname,login,bookmarkKey});
      profile.check = await hash(password.trim());
      if (!accountDialog.open) return;
      clearTab();
      if (phone) {
        if ($("#remember").checked) {
          remembered = !!(await device("save",{id,nickname,login:profile.login,bookmarkKey})).ok;
          if (!remembered) window.alert("Signed in for this session. Couldn’t save your sign-in on this device.");
        } else await device("clear");
      } else if ($("#remember").checked) {
        try {
          await BrowserLogin.save({id,nickname,login,bookmarkKey});
          remembered = true;
        } catch { window.alert("Signed in for this tab. This browser couldn’t remember your sign-in."); }
      } else await BrowserLogin.clear().catch(()=>{});
      if (profile.id !== invite?.tab?.user) clearUnlocks();
      account = profile;
      // A reloaded browser tab can only unlock its original chat. Do not
      // carry that grant over if a different account signs in from the gate.
      if (invite?.tab && !active) {
        if (invite.tab.user !== profile.id) {
          gate.close();
          leaveThread();
        } else {
          invite.tab = null;
          invite.reopen = true;
        }
      }
      try { localStorage.setItem("love-in-a-pop.visited","yes"); } catch {}
      accountDialog.close();
      const next = pending;
      pending = null;
      next?.();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      controls.forEach(el => el.disabled = false);
    }
  };

  const recovery = $("#recovery"), recoveryStatus = $("#recovery-status");
  const resetForm = $("#reset-form");
  const emailForm=$("#email-form"), mailButton=$("#send-email-code"), emailAddress=$("#email-address");
  let emailEnabled=false, resetting=false, attemptId=0;
  if (hosted) api("email-ready",{},null,null).then(result=>{
    if (result.available) {
      emailEnabled=true;
      $("#manage-key").textContent="Password recovery";
      $("#signup-help").textContent="Use at least 10 characters. Add your recovery email in My chats after signing in.";
    }
  }).catch(()=>{});
  function emailStage(check) {
    $("#email-step").hidden=!check;
    $("#email-username").hidden=!resetting;
    $("#email-new-password").hidden=!resetting;
    $("#email-name").required=resetting;
    $("#email-name").readOnly=emailAddress.readOnly=check;
    $("#email-code").required=check;
    $("#email-repeat").required=$("#email-password").required=check && resetting;
    $("#restart-email").hidden=!check;
    $("#remove-email").hidden=true;
    mailButton.textContent=check?(resetting?"Reset password":"Verify email"):"Send code";
    if (check) {
      $("#email-description").textContent=resetting?"If the username and verified address match, your code is on its way. It lasts 10 minutes.":
        "Check your inbox for a code from Love in a Pop. It lasts 10 minutes.";
      $("#email-code").focus();
    }
  }
  function chooseRecovery(email) {
    const turn=++attemptId;
    emailForm.reset();
    mailButton.disabled=false;
    recoveryStatus.textContent="";
    $("#recovery-tabs").hidden=!emailEnabled;
    $("#use-email").setAttribute("aria-pressed",String(email));
    $("#use-key").setAttribute("aria-pressed",String(!email));
    emailForm.hidden=!email;
    $("#key-setup").hidden=resetting || email;
    resetForm.hidden=!resetting || email;
    $("#recovery-title").textContent=resetting?"Reset password":email?"Recovery email":"Recovery key";
    if (!email) return;
    emailStage(false);
    $("#email-name").value=$("#alias").value;
    $("#email-description").textContent=resetting?"Use the email address you verified in My chats. Your shared codes will stay the same.":
      "Use an inbox only you can access. We’ll send a code to verify it. People in your chats can’t see this address.";
    if (!resetting) api("email",{mode:"link",step:"status"}).then(({linked})=>{
      if (turn!==attemptId || !linked || !$("#email-step").hidden) return;
      $("#email-description").textContent="You have a verified email. To replace it, verify a new address below.";
      $("#remove-email").hidden=false;
    }).catch(()=>{});
  }
  $("#use-email").onclick=()=>chooseRecovery(true);
  $("#use-key").onclick=()=>chooseRecovery(false);
  $("#restart-email").onclick=()=>{
    const name=$("#email-name").value, address=emailAddress.value;
    chooseRecovery(true);
    $("#email-name").value=name;
    emailAddress.value=address;
    recoveryStatus.textContent="Wait a minute before requesting another code.";
  };
  $("#remove-email").onclick=async()=>{
    if (!account || !window.confirm("Remove email recovery? Keep a recovery key if you might forget your password.")) return;
    const turn=++attemptId;
    try {
      await api("email",{mode:"link",step:"unlink"});
      if (turn!==attemptId) return;
      chooseRecovery(true);
      recoveryStatus.textContent="Recovery email removed.";
    } catch (err) { recoveryStatus.textContent=err.message; }
  };
  function resetComplete(nickname,byEmail) {
    clearUnlocks();
    clearTab();
    recovery.close();
    switchForm(false);
    $("#alias").value=nickname;
    $("#password").value="";
    $("#login-error").textContent=byEmail?"Password reset. Sign in with your new password.":
      "Password reset. Sign in, then create a new recovery key in My chats.";
    $("#password").focus();
  }
  emailForm.onsubmit=async e=>{
    e.preventDefault();
    const reset=resetting, mode=reset?"reset":"link";
    const profile=account, turn=++attemptId;
    const activeForm=()=>turn===attemptId && recovery.open && profile===account;
    const nickname=(reset?$("#email-name").value:profile?.nickname||"").trim().toLowerCase();
    const email=emailAddress.value.trim(), code=$("#email-code").value;
    if (!/^[a-z0-9_.-]{3,24}$/.test(nickname)) {
      recoveryStatus.textContent="Check your username.";
      return;
    }
    mailButton.disabled=true;
    recoveryStatus.textContent="One moment…";
    try {
      const id=await hash("love-profile-v1/"+nickname);
      const submit=(step,data={})=>api("email",{mode,step,email,...data},null,reset?{id,login:""}:profile);
      if ($("#email-step").hidden) {
        await submit("send");
        if (activeForm()) {
          $("#email-name").value=nickname;
          emailAddress.value=email;
          recoveryStatus.textContent="";
          emailStage(true);
        }
        return;
      }
      const password=$("#email-password").value;
      if (reset && (password.trim().length<10 || password!==$("#email-repeat").value)) {
        recoveryStatus.textContent="Use at least 10 characters and enter the same password twice.";
        return;
      }
      const box=await submit("verify",{code});
      if (!activeForm()) return;
      const bytes=Uint8Array.from(box.key.match(/../g),part=>parseInt(part,16));
      const key=await crypto.subtle.importKey("raw",bytes,"AES-GCM",false,["encrypt","decrypt"]);
      const label="email-backup/"+id;
      if (reset) {
        const raw=await read(key,label,box.wrapped);
        const derived=await keys(id,password);
        const next=await derived.proof(id);
        const wrapped=await seal(derived.key,"account/"+id,new Uint8Array(raw));
        if (!activeForm()) return;
        await submit("finish",{token:box.token,next,wrapped});
        if (activeForm()) resetComplete(nickname,true);
      } else {
        const wrapped=await seal(key,label,decode(profile.bookmarkKey));
        if (!activeForm()) return;
        await submit("finish",{token:box.token,wrapped});
        if (!activeForm()) return;
        chooseRecovery(true);
        recoveryStatus.textContent="Email verified. You can now reset your password by email.";
      }
    } catch (err) {
      if (activeForm()) recoveryStatus.textContent=err.status===401?"Check the code and email. If the code expired or you reused your password, request a new code and choose a different password.":
        err.status===503?"Email is unavailable. Try again later or use a saved recovery key.":err.message;
    } finally { if (activeForm()) mailButton.disabled=false; }
  };
  function showRecovery(reset) {
    resetForm.reset();
    resetting=reset;
    chooseRecovery(emailEnabled);
    $("#reset-name").value = reset ? $("#alias").value : "";
    $("#new-key").hidden = true;
    $("#make-key").hidden = false;
    recoveryStatus.textContent = "";
    recovery.showModal();
  }
  $("#manage-key").onclick = () => showRecovery(false);
  $("#forgot-password").onclick = () => showRecovery(true);
  $("#recovery .close").onclick = () => recovery.close();
  recovery.onclose = () => {
    attemptId++;
    emailForm.reset();
    resetForm.reset();
    $("#recovery-output").value = "";
    recoveryStatus.textContent = "";
  };
  $("#make-key").onclick = async () => {
    if (!account || !window.confirm("Create a new recovery key? This will replace any previous key. Save the new one before closing.")) return;
    const profile = account;
    const value = hex(randomBytes(16));
    const button = $("#make-key");
    button.disabled = true;
    recoveryStatus.textContent = "Creating your key…";
    try {
      const backup = await keys(profile.id,"recovery-v1/"+value);
      const proof = await backup.proof(profile.id);
      const wrapped = await seal(backup.key,"recover/"+profile.id,decode(profile.bookmarkKey));
      if (!recovery.open || account !== profile) return;
      await api("save-recovery",{proof,wrapped},null,profile);
      if (!recovery.open || account !== profile) return;
      $("#recovery-output").value = value.match(/.{4}/g).join("-").toUpperCase();
      $("#new-key").hidden = false;
      button.hidden = true;
      recoveryStatus.textContent = "This key works once. Save it before closing.";
    } catch (err) { recoveryStatus.textContent = err.message; }
    finally { button.disabled = false; }
  };
  $("#copy-key").onclick = async () => {
    try { await copyText($("#recovery-output").value,recovery); recoveryStatus.textContent = "Copied. Store it privately."; }
    catch { $("#recovery-output").select(); recoveryStatus.textContent = "Select the key and copy it."; }
  };
  resetForm.onsubmit = async e => {
    e.preventDefault();
    const nickname = $("#reset-name").value.trim().toLowerCase();
    const value = $("#reset-key").value.replace(/[-\s]/g,"").toLowerCase();
    const password = $("#reset-pass").value;
    if (!/^[a-z0-9_.-]{3,24}$/.test(nickname) || !/^[a-f0-9]{32}$/.test(value)) {
      recoveryStatus.textContent = "Check the username and enter the full recovery key.";
      return;
    }
    if (password.trim().length < 10 || password !== $("#repeat-reset").value) {
      recoveryStatus.textContent = "Use at least 10 characters and enter the same password twice.";
      return;
    }
    const button = resetForm.querySelector("button");
    button.disabled = true;
    recoveryStatus.textContent = "Checking your recovery key…";
    try {
      const id = await hash("love-profile-v1/"+nickname);
      const backup = await keys(id,"recovery-v1/"+value);
      const proof = {id,login:await backup.proof(id)};
      const box = await api("recover",{},null,proof);
      const raw = await read(backup.key,"recover/"+id,box.wrapped);
      const derived = await keys(id,password);
      const next = await derived.proof(id);
      const wrapped = await seal(derived.key,"account/"+id,new Uint8Array(raw));
      if (!recovery.open) return;
      await api("reset-password",{next,wrapped},null,proof);
      resetComplete(nickname,false);
    } catch (err) {
      recoveryStatus.textContent = err.status === 401 ? "Check your username and recovery key. Use a different password and an unused key." : err.message;
    } finally { button.disabled = false; }
  };

  async function bookmark(salt,secret,type,title,invitation) {
    return seal(account.key,"bookmark",JSON.stringify({salt,secret,type,title,invitation}));
  }

  // Display names are readable from the encrypted bookmarks before opening
  // the chat. Nicknames use a separate key scoped to one account and room.
  const nameSeed = raw => crypto.subtle.importKey("raw",raw,"HKDF",false,["deriveBits"]).catch(()=>null);
  const nameBytes = (seed,id,purpose) => crypto.subtle.deriveBits({
    name:"HKDF",hash:"SHA-256",salt:encoder.encode(id),info:encoder.encode("love-label-v1/" + purpose)
  },seed,256);
  const nameKey = raw => crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"]);
  async function sharedNameKey(salt,id) {
    return nameKey(await nameBytes(await nameSeed(decode(salt)),id,"display"));
  }
  async function readName(key,label,box,fallback) {
    if (!box || !key) return fallback;
    try { return decoder.decode(await read(key,label,box)).trim().slice(0,32); }
    catch { return fallback; }
  }

  async function readBookmark(profile,chat) {
    const item = JSON.parse(decoder.decode(await read(profile.key,"bookmark",chat.entry)));
    if (item.type === "mine" && item.title?.startsWith("For ")) {
      item.peer = item.title.slice(4);
    } else if (item.type === "chat" && chat.nameBox) {
      try {
        item.peer = decoder.decode(await read(profile.key,"shelf-name/" + chat.room,chat.nameBox)).trim().slice(0,32);
      } catch { /* A missing or unreadable label is repaired on the next unlock. */ }
    }
    item.originalPeer = item.peer;
    if (profile.nameSeed && chat.labels?.other) {
      const key = await sharedNameKey(item.salt,chat.room);
      item.peer = await readName(key,"display/" + (item.type === "mine" ? "guest" : "owner"),chat.labels.other,"") || "Anonymous";
    }
    if (profile.nameSeed && chat.labels?.nick) {
      const key = await nameKey(await nameBytes(profile.nameSeed,chat.room,"private"));
      item.peer = await readName(key,"nickname",chat.labels.nick,"") || item.peer;
    }
    return item;
  }

  function goToChat(hash,reopen = false,submitted = true,savedName = "",displayName = "") {
    cancelUnlock();
    lookup++;
    const initial = !invite && gate.open ? $("#secret").value.trim() : "";
    if (gate.open) gate.close();
    if (library.open) library.close();
    if ($("#composer").open) $("#composer").close();
    if (active) leaveThread();
    unlocked = false;
    history.replaceState(null,"",location.pathname + hash);
    $("#title").textContent = "Just us two";
    $("#address").textContent = "For you";
    $(".invalid").hidden = true;
    card.hidden = false;
    card.classList.remove("open");
    if (!setup(showNote)) return;
    invite.reopen = reopen;
    invite.savedName = savedName;
    invite.displayName = displayName;
    handleClick();
    if (initial && account && gate.open && submitted) {
      $("#secret").value = "";
      enter(initial);
    }
  }

  let showNote;
  let stopLibrary = () => {};
  library.addEventListener("close",() => {
    if (library.open) return;
    stopLibrary();
    if (location.hash === "#app" && !invite && !gate.open && !$("#composer").open) startApp(false);
  });

  function chatRow(chat,item) {
    const row = document.createElement("div");
    row.className = "chat-row";
    const line = document.createElement("button");
    const avatar = document.createElement("span");
    avatar.className = "chat-avatar";
    avatar.setAttribute("aria-hidden","true");
    const name = document.createElement("strong");
    name.dir = "auto";
    name.textContent = item.peer || item.title || "Private invitation";
    const anonymous = !item.peer || item.peer === "Anonymous";
    avatar.textContent = anonymous ? "♡" : Array.from(item.peer.trim())[0]?.toLocaleUpperCase() || "♡";
    avatar.dataset.tint = parseInt(chat.room.slice(-2),16) % 5;
    const badge = document.createElement("span");
    badge.className = "unread-count";
    badge.setAttribute("role","img");
    const state = document.createElement("small");
    const date = document.createElement("time");
    line.append(avatar,name,date,state,badge);
    const hash = "#" + item.type + "=" + [chat.room,item.salt,item.secret].join(".");
    line.onclick = () => {
      if (line.hasAttribute("aria-busy")) return;
      const context = {id:chat.room,type:item.type,salt:item.salt,secret:item.secret,
        reopen:true,savedName:item.originalPeer,displayName:item.peer};
      const cached = sessionFor(context);
      if (!cached) return goToChat(hash,true,true,item.originalPeer,item.peer);
      // Keep the inbox interactive while checking this chat. Switching or
      // locking again cancels this selection, even if the reply arrives late.
      $("#secret").value = "";
      enter(null,{context,cached,hash,line});
    };
    row.append(line);
    let shareAgain;
    if (item.invitation) {
      shareAgain = document.createElement("button");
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
          row.append(field);
          field.select();
          shareAgain.textContent = "Select link";
          shareAgain.onclick = () => field.select();
        }
      };
      row.append(shareAgain);
    }
    function update({unread = 0,lastAt,added,joined}) {
      if (shareAgain) {
        shareAgain.hidden = joined === true;
        if (joined) row.querySelector("input")?.remove();
      }
      line.classList.toggle("has-unread",unread > 0);
      badge.hidden = !unread;
      if (unread) {
        badge.textContent = String(unread);
        badge.setAttribute("aria-label",unread + (unread === 1 ? " unread message" : " unread messages"));
      } else {
        badge.textContent = "";
        badge.removeAttribute("aria-label");
      }
      const waiting = !!item.invitation && joined === false;
      row.classList.toggle("waiting",waiting);
      row.classList.toggle("unread",!!unread);
      const joinedLabel = joined && item.invitation ? "Joined" : "";
      const activity = unread ? (unread === 1 ? "New message" : "New messages") :
        sessionChats.has(chat.room) ? "Unlocked" : lastAt ? "Private chat" : "Start chatting";
      state.textContent = waiting ? "Waiting to join" : [joinedLabel,activity].filter(Boolean).join(" · ");
      const time = new Date(lastAt || added);
      const today = new Date(), yesterday = new Date();
      yesterday.setDate(today.getDate()-1);
      date.dateTime = time.toISOString();
      date.textContent = time.toDateString() === today.toDateString()
        ? time.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})
        : time.toDateString() === yesterday.toDateString() ? "Yesterday"
        : time.toLocaleDateString([],{month:"short",day:"numeric"});
      date.title = (lastAt ? "Last message · " : "Invitation · ") + time.toLocaleString();
    }
    return {row,update,search:name.textContent.toLocaleLowerCase(),entry:chat.entry,nameBox:chat.nameBox,labels:chat.labels};
  }

  function showLibrary(choosing = false, available = null) {
    cancelUnlock();
    lookup++;
    if (!account) return requireAccount(() => showLibrary(),!!invite?.tab);
    stopLibrary();
    if (!library.open) library.showModal();
    $("#library-title").textContent = choosing ? "Choose a chat" : "My chats";
    $("#profile-name").textContent = choosing ? "Tap the chat that goes with your code." : "Signed in as " + account.nickname;
    const shelf = $("#shelf");
    const profile = account;
    let rows = new Map(), stopped = false, loaded = false;
    const filters = $("#chat-filters"), search = $("#chat-search"), empty = $("#empty-search");
    const tabs = $("#chat-tabs").querySelectorAll("button");
    let filter = "all";
    search.value = "";
    filters.hidden = empty.hidden = true;
    function filterChats() {
      const query = search.value.trim().toLocaleLowerCase();
      let matches = 0;
      for (const {row,search:name} of rows.values()) {
        row.hidden = !name.includes(query) || (filter !== "all" && !row.classList.contains(filter));
        if (!row.hidden) matches++;
      }
      for (const tab of tabs) tab.setAttribute("aria-pressed",String(tab.dataset.filter === filter));
      empty.hidden = matches > 0 || !rows.size;
      empty.textContent = empty.hidden ? "" : query ? "No matching chats." :
        filter === "unread" ? "You’re all caught up." : "No invitations waiting.";
    }
    for (const tab of tabs) tab.onclick = () => { filter = tab.dataset.filter; filterChats(); };
    search.oninput = filterChats;
    const current = () => !stopped && library.open && account === profile;
    $("#remove-profile").hidden = true;
    $("#profile-error").textContent = "";
    shelf.textContent = navigator.onLine ? "Loading…" : "Connect to the internet to see your chats.";

    async function render(chats) {
      const next = new Map();
      let total = 0;
      for (const chat of chats) {
        let view = rows.get(chat.room);
        if (!view || view.entry !== chat.entry || view.nameBox !== chat.nameBox ||
            view.labels?.other !== chat.labels?.other || view.labels?.nick !== chat.labels?.nick) {
          let item;
          try { item = await readBookmark(profile,chat); }
          catch { continue; }
          if (!current()) return;
          view = chatRow(chat,item);
        }
        next.set(chat.room,view);
        total += chat.unread || 0;
      }
      if (!current()) return;
      $("#profile-error").textContent = "";
      $("#remove-profile").hidden = !!chats.length;
      if (!loaded || !rows.size) shelf.textContent = "";
      if (!next.size) shelf.textContent = chats.length
        ? "Couldn’t load your chats. Try signing in again."
        : "Your chats will appear here after you create or accept an invitation.";

      // Keep existing buttons and focus intact while a conversation moves.
      const focus = shelf.contains(document.activeElement) ? document.activeElement : null;
      for (const [id,view] of rows) if (next.get(id) !== view) view.row.remove();
      let index = 0;
      for (const chat of chats) {
        const view = next.get(chat.room);
        if (!view) continue;
        view.update(chat);
        const position = shelf.children[index++];
        if (view.row !== position) shelf.insertBefore(view.row,position || null);
      }
      if (focus?.isConnected && focus !== document.activeElement) focus.focus({preventScroll:true});
      const status = $("#unread-status");
      const message = total + (total === 1 ? " unread message" : " unread messages");
      if (message !== status.textContent) status.textContent = message;
      rows = next;
      filters.hidden = rows.size < 2 && !search.value && filter === "all";
      filterChats();
      loaded = true;
    }

    const stop = watchLibrary({
      ticket:() => hex(randomBytes(32)),
      load:async (offset,key) => api("list",{activity:true,offset,watch:key ? await hash(key) : null},null,profile),
      render,
      failed:error => {
        if (!current()) return;
        if (error.retryAt) {
          if (loaded) $("#profile-error").textContent = error.message;
          else shelf.textContent = error.message;
        } else if (loaded) $("#profile-error").textContent = "Couldn’t refresh your chats. Retrying…";
        else if (available) render(available);
        else shelf.textContent = error.message;
      }
    });
    stopLibrary = () => {
      stopped = true;
      stop();
      search.oninput = null;
      search.value = "";
      for (const tab of tabs) tab.onclick = null;
      shelf.replaceChildren();
      $("#unread-status").textContent = "";
      stopLibrary = () => {};
    };
  }

  $("#remove-profile").onclick = async () => {
    if (!window.confirm("Permanently delete this empty account? You won’t be able to undo this.")) return;
    try {
      await api("remove-profile");
      await leaveAccount();
    } catch {
      $("#profile-error").textContent = "End all chats before deleting this account. Refresh and try again.";
    }
  };
  async function leaveAccount() {
    await forgetAccount();
    if (phone) return home();
    location.replace(location.pathname + "?signedout");
  }
  $("#logout").onclick = () => {
    if (!remembered || window.confirm("Sign out on this device? You’ll need your username and password next time.")) leaveAccount();
  };
  $("#library-dialog .close").onclick = () => library.close();
  $("#join-existing").onclick = () => {
    library.close();
    if (!gate.open) startApp(false);
    $("#secret").value = "";
    $("#app-options details").open = true;
    $("#paste-link").focus();
  };
  $("#library").onclick = e => {
    if (!hosted) return;
    e.preventDefault();
    showLibrary();
  };

  function leaveThread() {
    cancelUnlock();
    // Close the prior conversation without dropping the signed-in account.
    const tab = active?.tab || active?.saved;
    if (tab) api("forget",{},{...active,tab}).catch(()=>{});
    clearTab();
    if (active) {
      dispose();
      stopConfetti();
      $("#announcement").textContent = $(".greeting").textContent = $("#name").textContent = $("#signed").textContent = "";
      input.value = "";
      lifetime.value = "0";
      lifetime.onchange();
      controls();
    }
    invite = null;
    unlocked = false;
    main.hidden = false;
    thread.hidden = true;
    $("#secret").value = "";
    $("#paste-link").value = "";
    $(".invalid").hidden = true;
    card.hidden = false;
    card.classList.remove("open","gift");
    $(".utilities").hidden = false;
    say("");
    history.replaceState(null,"",location.pathname+"#app");
  }

  function connect(display, newChat) {
    showNote = display;
    function startAnother() {
      if (!account) return requireAccount(startAnother,!!invite?.tab);
      lookup++;
      if (library.open) library.close();
      if (gate.open) gate.close();
      leaveThread();
      newChat(account.nickname);
    }
    $("#app-create").onclick = $("#new-chat").onclick = $("#another-chat").onclick = startAnother;
    $("#ready-chats").onclick = () => {
      $("#composer").close();
      showLibrary();
    };
    $("#back-chats").onclick = () => {
      const backToList = () => {
        leaveThread();
        showLibrary();
      };
      if (!account) return requireAccount(backToList,true);
      backToList();
    };
    if (location.hash === "#chats" && hosted) showLibrary();
  }

  // Pause only for a confirmed daily limit. Keep the current chat and draft
  // in memory and never replay a send without a fresh tap.
  let capacityPause;
  function servicePaused(resetAt,retrySeconds) {
    const time = new Date(resetAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});
    const stagger = retrySeconds > 10 ? Math.random() * 3500 : 0;
    const retryAt = Date.now() + 1000 * Math.max(1,Math.min(86400,retrySeconds || 60)) + 1200 + stagger;
    capacityPause = Object.assign(
      Error("Chats reached today’s free limit. Try again after " + time + ". No need to sign out."),
      {status:503,retryAt,time});
    if (active && !thread.hidden) {
      sound.setTyping(false);
      connection.dataset.peer = "";
      connection.textContent = "Paused until " + time;
      $("#capacity-notice").textContent = capacityPause.message;
      // A send or receipt can hit the limit before the next scheduled sync.
      const room = active;
      clearTimeout(timer);
      timer = setTimeout(() => refresh(room),Math.max(1000,retryAt-Date.now()));
    }
    return capacityPause;
  }

  async function api(action, data = {}, room = null, profile = account) {
    if (capacityPause?.retryAt > Date.now()) throw capacityPause;
    const binary = action === "video-put";
    const headers = {"Content-Type":binary ? "application/octet-stream" : "application/json"};
    if (binary) {
      headers["X-Video"] = data.uid;
      headers["X-Part"] = String(data.index);
    }
    if (room?.tab) {
      headers["X-User"] = room.tab.user;
      headers["X-Tab"] = room.tab.secret;
    } else if (profile) {
      headers["X-User"] = profile.id;
      headers["X-Login"] = profile.login;
    }
    if (room?.codeToken) headers["X-Code"] = room.codeToken;
    if (room) headers.Authorization = "Bearer " + room.token;
    const path = room ? room.id + "/" + action : action;
    let response;
    try {
      response = await fetch("/api/" + path, {
        method:"POST",headers,body:binary ? data.part : JSON.stringify(data),cache:"no-store",
        credentials:"omit",redirect:"error",keepalive:action === "forget" || action === "shelf-name" || action === "ack",signal:AbortSignal.timeout(binary || action === "video-get" ? 120000 : 30000)
      });
    } catch {
      throw Error(navigator.onLine ? "Can’t reach the chat service right now. Try again shortly." :
        "You’re offline. Reconnect and try again.");
    }
    if (!response.ok) {
      if (response.status === 503) {
        const body = await response.json().catch(()=>null);
        if (body?.error === "daily_capacity" && Number.isSafeInteger(body.resetAt))
          throw servicePaused(body.resetAt,Number(response.headers.get("Retry-After")));
      }
      if (response.status === 401 && profile && profile === account && !room?.tab &&
          (await response.json().catch(()=>null))?.changed && profile === account) {
        // Only a confirmed reset can expire a remembered device. A transient
        // authentication failure or connection problem keeps its sign-in.
        cancelUnlock();
        dispose();
        await forgetAccount();
        home(true);
        throw Error("Password changed. Sign in with the new password.");
      }
      if (response.status === 428) relock(room);
      if (response.status === 507) {
        const {mediaLeft} = await response.json().catch(() => ({}));
        if (Number.isFinite(mediaLeft)) {
          const message = "This file won’t fit. " + mediaSpace(mediaLeft) + " Tap Storage to free up space.";
          throw Object.assign(Error(message),{status:507});
        }
      }
      const errors = {
        401:"Check your username and password or create an account.",
        409:"That username is taken. Choose another or sign in.",
        412:"This link belongs to a different account or has already been claimed. Use your own link.",
        403:"That code or link didn’t work. Check both and try again.",
        410:"This letter has already been opened or has expired.",
        413:"This file is too large. Choose a smaller file. Videos can be up to 30 MB.",
        422:"The original message is no longer available. Cancel the reply and send again.",
        428:"The shared code changed. Enter the new code.",
        429:"Too many attempts. Wait a minute, then try again.",
        507:"This chat is full. Tap Storage to remove files, or start a new chat."
      };
      const fallback = response.status >= 500 ? "The chat service is temporarily unavailable. Try again shortly." :
        "Couldn’t complete this request. Try again.";
      throw Object.assign(Error(errors[response.status] || fallback),{status:response.status});
    }
    return action === "video-get" ? new Uint8Array(await response.arrayBuffer()) : response.json();
  }

  async function create(note, once, code) {
    if (!hosted || !window.crypto?.subtle) throw Error("Open the secure editor to make this link.");
    if (code && await matchesPassword(code)) throw Error("Use a shared code that is different from your own password.");
    const salt = encode(randomBytes(32));
    const guest = encode(randomBytes(32));
    const owner = code ? encode(randomBytes(32)) : null;
    const k = await keys(salt,code);
    const {id} = await api("create",{
      guest:await hash(await k.proof(guest)),owner:owner ? await hash(await k.proof(owner)) : null,
      bookmark:owner ? await bookmark(salt,owner,"mine","For " + note.name,guest) : null,
      names:owner ? await seal(k.key,"chat-names",JSON.stringify({name:note.name,from:note.from || ""})) : null,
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
    forgetUnlock(active);
    cancelUnlock();
    if (text === ended) clearTab();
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
    invite = {type,id,salt,secret,tab:readTab(id,type)};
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

  async function saveSenderName(profile,room,name) {
    // The name only becomes available after the shared code has unlocked the chat.
    // Encrypt just the display label for My chats. Never copy the opening message.
    const box = await seal(profile.key,"shelf-name/" + room.id,name);
    await api("shelf-name",{box},room,profile);
  }

  async function peerName(room,names,note,savedName,profile) {
    const owner = room.side === "owner";
    const fallback = owner ? "Recipient" : "Anonymous";
    try {
      const labels = names ? JSON.parse(decoder.decode(await read(room.key,"chat-names",names))) : note;
      room.originalSelf = (owner ? labels?.from : labels?.name)?.trim().slice(0,32) || "";
      if (!owner && labels) {
        const sender = (typeof labels.from === "string" && labels.from.trim().slice(0,32)) || "Anonymous";
        if (!room.tab && profile && account === profile && sender !== savedName) {
          saveSenderName(profile,room,sender).catch(() => { /* Retry on the next unlock. */ });
        }
        return sender;
      }
      if (!labels && savedName) return savedName;
      let value = labels?.name;
      if (!labels && room.tab?.alias) {
        value = decoder.decode(await read(room.key,"peer-name",room.tab.alias));
      } else if (!labels && profile && !room.tab) {
        // A legacy single-use greeting may already be gone on a later visit.
        const {chats} = await api("list",{},null,profile);
        const saved = chats.find(item => item.room === room.id);
        if (saved) {
          value = (await readBookmark(profile,saved)).peer;
        }
      }
      if (typeof value === "string" && value.trim()) return value.trim().slice(0,32);
    } catch { /* Unavailable legacy labels must not prevent opening the chat. */ }
    return fallback;
  }

  let pendingUnlock = null;
  function cancelUnlock() {
    pendingUnlock?.line?.removeAttribute("aria-busy");
    pendingUnlock = null;
    button.disabled = unlock.querySelector("button").disabled = false;
  }

  async function enter(code, selection = null) {
    cancelUnlock();
    const status = $("#gate-status");
    const submit = unlock.querySelector("button");
    const context = selection?.context || invite;
    const cached = selection?.cached;
    const once = context.type === "once";
    const profile = account;
    const attempt = pendingUnlock = {line:selection?.line};
    const current = () => pendingUnlock === attempt && account === profile &&
      (selection ? library.open : invite === context && (once || gate.open));
    button.disabled = submit.disabled = true;
    if (selection) selection.line.setAttribute("aria-busy","true");
    else if (once) say("Opening…");
    else status.textContent = "Unlocking…";
    try {
      // The creator may follow the same link they sent. Only an exact match
      // in their own encrypted bookmarks can switch it to the sender side.
      if (profile && context.type === "chat" && !context.reopen && !context.checked) {
        const {chats} = await api("list",{},null,profile);
        const match = chats.find(entry=>entry.room === context.id);
        if (match) {
          const item = await readBookmark(profile,match);
          if (!current()) return;
          if (item.type === "mine" && item.salt === context.salt && item.invitation === context.secret) {
            context.type = "mine";
            context.secret = item.secret;
            context.savedName = item.originalPeer;
            context.displayName = item.peer;
            history.replaceState(null,"",location.pathname+"#mine="+[context.id,item.salt,item.secret].join("."));
            $("#gate-title").textContent = item.peer || "Your chat";
          } else if (item.type === "chat" && item.salt === context.salt && item.secret === context.secret) {
            context.reopen = true;
            context.savedName = item.originalPeer;
          }
        }
        context.checked = true;
      }
      if (!current()) return;
      const k = cached || await unlockKeys(context,code);
      if (!current()) return;
      const token = cached ? cached.token : await k.proof(context.secret);
      const room = {id:context.id,key:k.key,token,codeToken:k.codeToken,after:0,tab:context.tab};
      const entry = !cached && context.type === "chat" && !context.tab ?
        await bookmark(context.salt,context.secret,"chat","Private invitation") : null;
      const secret = !phone && !remembered && !once && !context.tab ? hex(randomBytes(32)) : null;
      const remember = secret ? await hash(secret) : null;
      if (!current()) return;
      // Validate membership, expiry and the current code on every switch.
      const data = await api("open",{bookmark:entry,remember},room,profile);
      if (!current()) return;
      room.side = data.side;
      room.notified = data.lastId ?? 0;
      room.once = data.once;
      const note = data.intro && (!cached || !data.names) ? JSON.parse(decoder.decode(await read(k.key,"letter",data.intro))) : null;
      let nicknameBox;
      if (data.chat) {
        room.originalPeer = await peerName(room,data.names,note,context.savedName,profile);
        room.displayKey = await sharedNameKey(context.salt,room.id).catch(()=>null);
        if (profile?.nameSeed) {
          const raw = await nameBytes(profile.nameSeed,room.id,"private");
          room.nickKey = await nameKey(raw);
          // A browser reload can reopen only this room, and only after unlock.
          if (secret) nicknameBox = await seal(k.key,"nickname-key/" + room.id,new Uint8Array(raw));
        } else if (context.tab?.nicknameBox) {
          try { room.nickKey = await nameKey(await read(k.key,"nickname-key/" + room.id,context.tab.nicknameBox)); }
          catch { /* Old grants still open the conversation. */ }
        }
        await applyNames(room,data.labels);
      }
      const alias = secret && data.chat && !data.names && data.once ? await seal(k.key,"peer-name",room.originalPeer) : null;
      if (!current()) return;
      $("#secret").value = "";
      if (selection) {
        invite = context;
        history.replaceState(null,"",location.pathname + selection.hash);
        library.close();
      }
      if (gate.open) gate.close();
      stopConfetti();
      if (secret && data.resumeUntil) {
        room.saved = {id:room.id,type:context.type,user:account.id,nickname:account.nickname,secret,alias,nicknameBox,until:data.resumeUntil};
        saveTab(room.saved);
      }
      active = room;
      unlocked = true;
      if (data.chat && !once) {
        sessionChats.set(room.id,{user:profile?.id || context.tab.user,type:context.type,
          salt:context.salt,link:context.secret,key:room.key,token:room.token,codeToken:room.codeToken});
        updateLocks();
      }
      if (data.chat && phone && remembered) {
        lastRoom = room.id;
        device("last",{id:account.id,room:room.id});
      }
      if (data.chat && (context.reopen || context.tab || room.side === "owner" || !note)) return openThread();
      if (!note) return closed("This letter has already been opened.");
      onOpen(note);
      celebrate();
      const next = data.chat ? "Open chat" : "Close letter";
      button.querySelector(".label").textContent = next;
      button.setAttribute("aria-label",next);
      button.querySelector(".repeat").setAttribute("hidden","");
      say(data.once ? "This letter won’t reopen. Read it before you leave." : "Keep your link to come back.");
    } catch (err) {
      if (!current()) return;
      if (selection) {
        if (![401,403,410,412,428].includes(err.status)) {
          $("#profile-error").textContent = err.status >= 500 ? err.message : "Couldn’t open this chat. Check your connection and tap the name to retry.";
          return;
        }
        forgetUnlock({id:context.id,key:cached.key});
        goToChat(selection.hash,true,false,context.savedName,context.displayName);
      }
      if (err.status === 401 && context.tab) return signOut();
      if (err.status === 410) return closed(once ? err.message : "This chat has ended or expired.");
      const error = err.name === "OperationError" ? "This link appears damaged." : err.message;
      if (once) say(error);
      else status.textContent = err.status === 428
        ? "The shared code changed. Enter the new code to continue."
        : err.status === 403
        ? "That code didn’t unlock this chat. Check the code or tap My chats to choose another person."
        : error;
    } finally {
      if (pendingUnlock === attempt) cancelUnlock();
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
      if (!account && !invite.tab) {
        requireAccount(handleClick);
        return true;
      }
      $("#gate-title").textContent = invite.displayName || "Just us two";
      $("#app-options").hidden = false;
      $("#app-options details").open = false;
      $("#choose-chat").hidden = false;
      $("#switch-account").hidden = false;
      $("#gate .close").hidden = !!phone;
      unlock.querySelector("button").textContent = "Unlock";
      $("#gate-account").textContent = "Signed in as " + (account || invite.tab).nickname + ". Enter the shared phrase for this chat.";
      $("#gate-status").textContent = "";
      gate.showModal();
      if (invite.type === "chat" && !invite.reopen && !Guide.seen()) Guide.welcome(3);
      else $("#secret").focus();
    }
    return true;
  }

  $("#gate .close").onclick = () => gate.close();
  $("#switch-account").onclick = () => {
    if (!remembered || window.confirm("Sign out on this device? You’ll need your username and password next time.")) signOut();
  };
  gate.addEventListener("close", () => { if (!gate.open) $("#secret").value = ""; });
  $("#choose-chat").onclick = () => {
    $("#secret").value = "";
    showLibrary();
  };
  $("#paste-link").onkeydown = e => {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("#paste-invite").click(); }
  };
  $("#paste-invite").onclick = () => {
    const field = $("#paste-link");
    let link;
    try { link = new URL(field.value.trim()); } catch {}
    if (!link || link.origin !== location.origin || link.pathname !== "/" ||
        !/^#(chat|mine)=[0-9a-f]{64}(\.[\w-]{43}){2}$/.test(link.hash)) {
      $("#gate-status").textContent = "Paste the complete chat invitation you received.";
      return;
    }
    field.value = "";
    $("#secret").value = "";
    goToChat(link.hash);
  };
  unlock.onsubmit = e => {
    e.preventDefault();
    const code = $("#secret").value.trim();
    if (!code) { $("#gate-status").textContent = "Please enter your shared code."; return; }
    sound.prime();
    if (!invite) return requireAccount(() => resumeLast(true));
    $("#secret").value = "";
    enter(code);
  };

  const settings = $("#chat-preferences");
  const settingsForm = $("#name-settings");
  const sharedName = $("#shared-name");
  const hiddenName = $("#hide-name");
  const privateName = $("#private-name");
  const settingsStatus = $("#settings-status");
  const alertButton = $("#manage-alerts");
  const alertStatus = $("#alert-status");
  const webAlerts = "love-in-a-pop.alerts";
  function alertsEnabled() {
    try { return Notification.permission === "granted" && localStorage.getItem(webAlerts) === "on"; }
    catch { return false; }
  }
  function describeAlerts() {
    alertButton.hidden = desktop || (phone && !remembered) || (!phone && !("Notification" in window));
    if (phone && !remembered) {
      alertStatus.textContent = "Sign in with Remember my sign-in checked for background alerts on this device.";
    } else if (desktop) {
      alertStatus.textContent = "Close or minimize the window for private alerts. Keep the heart running by the clock.";
    } else if (phone) {
      alertButton.textContent = androidVersion >= 6 ? "Check Android notifications" : "Update Android app";
      alertStatus.textContent = androidVersion >= 6
        ? "Refresh delivery and check notification permission. Your chat will lock when you leave."
        : "Install the latest app for background delivery.";
    } else {
      alertButton.textContent = alertsEnabled() ? "Turn off browser alerts" : "Turn on browser alerts";
      alertStatus.textContent = alertButton.hidden ? "Use the installed app for private alerts." :
        Notification.permission === "denied" ? "Allow notifications for this site in your browser settings." :
        "Keep this chat open in a tab for alerts. For alerts after closing, use the installed app.";
    }
  }
  alertButton.onclick = async () => {
    if (phone) {
      if (androidVersion < 6) { location.assign(plain + "android/?from=app"); return; }
      const result = await device("alerts");
      if (!result.ok) alertStatus.textContent = "Check notification permission in Android settings.";
      return;
    }
    try {
      if (alertsEnabled()) localStorage.removeItem(webAlerts);
      else if (await Notification.requestPermission() === "granted") localStorage.setItem(webAlerts,"on");
      describeAlerts();
    } catch { alertStatus.textContent = "Your browser couldn’t enable alerts. Try the installed app."; }
  };
  let editing;

  async function applyNames(room,labels = {}) {
    const version = labels.version || 0;
    if (room.labels && (version < room.labels.version ||
        (version === room.labels.version && labels.other === room.labels.other))) return;
    const attempt = room.labelAttempt = (room.labelAttempt || 0) + 1;
    const peer = room.side === "owner" ? "guest" : "owner";
    const [mine,other,nick] = await Promise.all([
      readName(room.displayKey,"display/" + room.side,labels.mine,labels.mine ? "" : room.originalSelf || ""),
      readName(room.displayKey,"display/" + peer,labels.other,labels.other ? "" : room.originalPeer),
      readName(room.nickKey,"nickname",labels.nick,"")
    ]);
    if (attempt !== room.labelAttempt) return;
    room.labels = {version,other:labels.other};
    room.myName = mine;
    room.theirName = other || "Anonymous";
    room.nickname = nick;
    room.peerName = nick || room.theirName;
    if (room !== active) return;
    $("#thread-title").title = $("#thread-title").textContent = room.peerName;
    for (const node of stream.querySelectorAll(".sender-name")) node.textContent = room.peerName;
    replies.rename(room.peerName);
    if (settings.open) privateName.placeholder = room.theirName;
  }

  $("#chat-settings").onclick = () => {
    if (!active) return;
    editing = {room:active,version:active.labels.version};
    describeAlerts();
    sharedName.value = active.myName;
    hiddenName.checked = sharedName.disabled = !active.myName;
    privateName.value = active.nickname;
    privateName.placeholder = active.theirName;
    privateName.disabled = !active.nickKey;
    settingsStatus.textContent = !active.displayKey ? "Update your browser to change names." :
      active.nickKey ? "" : "Sign in again from My chats to edit your private nickname.";
    settingsForm.querySelector("button").disabled = !active.displayKey;
    settings.showModal();
  };
  hiddenName.onchange = () => {
    sharedName.disabled = hiddenName.checked;
    if (!hiddenName.checked) sharedName.focus();
  };
  $("#chat-preferences .close").onclick = () => settings.close();
  settings.onclose = () => {
    if (settings.open) return;
    editing = null;
    settingsForm.reset();
    privateName.placeholder = settingsStatus.textContent = "";
  };
  settingsForm.onsubmit = async event => {
    event.preventDefault();
    const edit = editing;
    if (!edit || edit.room !== active) return;
    const {room,version} = edit;
    const mine = hiddenName.checked ? "" : sharedName.value.trim();
    const nick = privateName.value.trim();
    if (!hiddenName.checked && !mine) {
      settingsStatus.textContent = "Enter your name or choose Anonymous.";
      return sharedName.focus();
    }
    const save = settingsForm.querySelector("button");
    save.disabled = true;
    settingsStatus.textContent = "Saving…";
    try {
      if (version !== room.labels.version) throw Object.assign(Error(),{status:409});
      const changes = {version};
      if (mine !== room.myName) changes.mine = await seal(room.displayKey,"display/" + room.side,mine);
      if (nick !== room.nickname && room.nickKey) changes.nick = nick ? await seal(room.nickKey,"nickname",nick) : null;
      if (edit !== editing || active !== room || !settings.open) return;
      if (changes.mine !== undefined || changes.nick !== undefined) {
        const {labels} = await api("chat-labels",changes,room);
        if (active !== room) return;
        await applyNames(room,labels);
      }
      if (editing === edit) settings.close();
    } catch (err) {
      if (edit !== editing) return;
      settingsStatus.textContent = err.status === 409
        ? "Names changed on another device. Reopen Settings to see them." : err.message;
      if (err.status === 409) refresh(room);
    } finally { if (editing === edit) save.disabled = false; }
  };

  const changeDialog = $("#code-dialog");
  const changeForm = $("#change-form");
  $("#change-code").onclick = () => {
    $("#change-status").textContent = "";
    changeDialog.showModal();
  };
  $("#code-dialog .close").onclick = () => changeDialog.close();
  changeDialog.addEventListener("close",() => changeForm.reset());
  changeForm.onsubmit = async e => {
    e.preventDefault();
    const room = active;
    const before = $("#current-code").value.trim();
    const after = $("#new-code").value.trim();
    const status = $("#change-status");
    if (after.length < 8 || after !== $("#repeat-code").value.trim()) {
      status.textContent = "Use at least 8 characters and type the same new code twice.";
      return;
    }
    if (before === after) {
      status.textContent = "Choose a different code.";
      return;
    }
    const submit = changeForm.querySelector("button");
    submit.disabled = true;
    changeForm.reset();
    status.textContent = "Checking the current code…";
    try {
      const original = await unlockKeys(invite,before);
      if (await original.proof(invite.secret) !== room.token) throw Error("Check your current shared code.");
      if (await matchesPassword(after)) throw Error("Choose a different code from your account password.");
      const next = await hash(await (await keys(invite.salt,after)).proof(invite.salt));
      const salt = encode(randomBytes(32));
      const wrapped = await seal((await keys(salt,after)).key,"room-key/" + room.id,original.material);
      if (!changeDialog.open || room !== active) return;
      status.textContent = "Changing the shared code…";
      await api("change-code",{salt,wrapped,next},room);
      relock(room);
    } catch (err) {
      status.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  };

  function relock(room) {
    forgetUnlock(room);
    if (!room || active !== room) return;
    if ($("#confirm-end").open) $("#confirm-end").close();
    if ($("#guide").open) $("#skip").click();
    dispose();
    unlocked = false;
    invite.reopen = true;
    main.hidden = false;
    thread.hidden = true;
    card.classList.remove("open");
    $("#announcement").textContent = $(".greeting").textContent = $("#name").textContent = $("#signed").textContent = "";
    $("#address").textContent = "For you";
    $("#title").textContent = "Just us two";
    button.querySelector(".label").textContent = "Unlock";
    button.setAttribute("aria-label","Unlock");
    handleClick();
    $("#gate-status").textContent = "The shared code changed. Enter the new code to continue.";
  }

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
  const caption = $("#caption");
  let timer, recorder = false, attachment, preparing = false, sending = false;
  const pendingFiles = [];
  const pasteButton = $("#paste-clip");
  const clearPaste = $("#clear-paste");
  const ended = "This chat has ended or expired. Neither link can open it again.";
  const mimeTypes = ["image/jpeg","audio/webm","audio/mp4","audio/ogg","image/webp","image/gif"];
  const stickerMeta = "\u0000sticker/";
  const stickerFiles = new WeakMap();

  const sound = createMessageSound($("#sound"),choice => {
    if (androidVersion >= 7) device("sound",{choice});
  });
  const more = $("#chat-more"), menu = $("#chat-menu");
  function toggleMenu(open) {
    menu.hidden = !open;
    more.setAttribute("aria-expanded",String(open));
    if (open) $("#chat-settings").focus({preventScroll:true});
  }
  more.onclick = () => toggleMenu(menu.hidden);
  menu.addEventListener("click",e => {
    if (!e.target.closest("button")) return;
    toggleMenu(false);
    more.focus({preventScroll:true});
  },true);
  document.addEventListener("pointerdown",e => {
    if (!menu.hidden && !menu.contains(e.target) && !more.contains(e.target)) toggleMenu(false);
  });
  document.addEventListener("keydown",e => {
    if (e.key === "Escape" && !menu.hidden) {
      toggleMenu(false);
      more.focus();
      e.preventDefault();
    }
  });
  menu.addEventListener("focusout",e => {
    if (e.relatedTarget && e.relatedTarget !== more && !menu.contains(e.relatedTarget)) toggleMenu(false);
  });
  const replies = createReplies({stream,input,canReply:() => !sending && !preparing && !recorder});
  function incoming(room,id) {
    if (active !== room || !Number.isSafeInteger(id) || id <= room.notified) return;
    room.notified = id;
    sound.setTyping(false);
    if (!phone && (document.hidden || !document.hasFocus())) {
      // A live signal is sufficient for delivery. The receipt observer
      // still requires a visible, focused message for a read.
      if (document.hidden) api("ack",{items:[[id,1]]},room).catch(() => {});
      if (alertsEnabled()) {
        try {
          room.notice?.close();
          room.notice = new Notification("Love in a Pop",{body:"You have a new message.",tag:"love-message",icon:"heart.svg",silent:true});
          room.notice.onclick = () => { window.focus(); room.notice?.close(); };
        } catch { /* Some mobile browsers require an installed app. */ }
      }
    }
    if (!recorder) sound.play();
  }

  function showPresence(room,state) {
    if (room !== active) return;
    room.peer = state;
    if (capacityPause?.retryAt > Date.now()) return;
    sound.setTyping(state === "typing" && !recorder);
    connection.dataset.peer = state || "";
    connection.textContent = ({online:"Online",away:"Away",typing:"Typing…",recording:"Recording voice note…"})[state] || "Connected";
  }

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
    controls();
    $("#thread-title").textContent = active.peerName;
    $("#thread-title").title = active.peerName;
    connection.textContent = active.side === "owner" ? "Your sender link" : "Your invitation";
    const room = active;
    const profile = account;
    room.receipts = createReceipts(stream,items => api("ack",{items},room,profile));
    room.updates = watchChat({
      room,
      async ticket() {
        const key = hex(randomBytes(32));
        const watch = await api("watch",{ticket:await hash(key)},room);
        room.heartbeat = watch.heartbeat;
        return key;
      },
      changed:() => refresh(room),
      relock:() => relock(room),
      presence:state => showPresence(room,state),
      incoming:id => incoming(room,id),
      ended:() => { if (room === active) closed(ended); }
    });
    refresh(room);
    $("#lock").focus({preventScroll:true});
  }

  function mediaNode(blob) {
    const image = blob.type.startsWith("image/");
    const video = blob.type.startsWith("video/");
    const node = document.createElement(image ? "img" : video ? "video" : "audio");
    if (video) {
      node.playsInline = true;
      node.preload = "auto";
    }
    if (image) node.alt = "Shared photo";
    else node.controls = true;
    const url = URL.createObjectURL(blob);
    urls.add(url);
    node.src = url;
    return node;
  }

  function revoke(node) {
    if (node?.classList.contains("voice-player")) node = node.querySelector("audio");
    const url = node?.src;
    if (!url || !urls.delete(url)) return;
    if (node instanceof HTMLMediaElement) {
      node.pause();
      node.removeAttribute("src");
      node.load();
    }
    URL.revokeObjectURL(url);
  }

  const maxVideo = 30_000_000;
  const videoTypes = ["video/mp4","video/webm","video/quicktime","video/ogg"];
  const videoSize = size => size < 100000 ? Math.ceil(size / 1000) + " KB" : (Math.ceil(size / 100000) / 10) + " MB";
  const videoKey = bytes => crypto.subtle.importKey("raw",bytes,"AES-GCM",false,["encrypt","decrypt"]);
  const videoLabel = (label,info) => label + "/" + info.uid + "/" + info.size;
  const unsupportedVideo = "This device can’t play that video. Try an MP4 with H.264 video.";

  // Wait for a real video track before showing a preview or starting a view-once timer.
  function videoNode(blob) {
    const node = mediaNode(blob);
    return new Promise((resolve,reject) => {
      const timeout = setTimeout(() => finish(false),15000);
      function finish(ok) {
        clearTimeout(timeout);
        node.onloadedmetadata = node.onerror = null;
        if (ok) resolve(node);
        else {
          revoke(node);
          reject(Error(unsupportedVideo));
        }
      }
      node.onloadedmetadata = () => finish(node.videoWidth > 0 && node.videoHeight > 0);
      node.onerror = () => finish(false);
    });
  }

  function mediaSpace(bytes) {
    if (bytes <= 0) return "Media storage is full.";
    const amount = bytes < 1_000_000 ? "Less than 1" : "About " + Math.round(bytes / 1_000_000);
    return amount + " MB left for media.";
  }

  async function previewVideo(room,file) {
    if (file.size > maxVideo) throw Error("Videos can be up to 30 MB. Trim this one or choose a smaller video.");
    if (!file.size) throw Error("That video is empty. Choose another video.");
    const type = file.type === "video/x-m4v" ? "video/mp4" : file.type;
    if (!videoTypes.includes(type)) throw Error(unsupportedVideo);
    status.textContent = "Checking video…";
    const blob = type === file.type ? file : file.slice(0,file.size,type);
    const node = await videoNode(blob);
    if (room !== active) return revoke(node);
    attachment = {kind:"video",blob};
    sample.replaceChildren(node);
    const size = videoSize(blob.size);
    if (room.mediaLeft < blob.size) {
      status.textContent = "This " + size + " video may not fit. " + mediaSpace(room.mediaLeft);
    } else {
      const tip = room.mediaLeft <= maxVideo ? mediaSpace(room.mediaLeft) : "Tap the pink arrow to send.";
      status.textContent = "Video ready · " + size + ". " + tip;
    }
  }

  // Bound concurrent requests on mobile. Keep the original order even when
  // parts finish out of order. A failed transfer never publishes a partial post.
  async function transfer(room,info,work,progress) {
    const count = Math.ceil(info.size / info.partSize);
    const parts = new Array(count);
    let next = 0, done = 0, failed = false;
    async function run() {
      while (!failed && next < count) {
        if (room !== active) throw Error("Chat closed.");
        const index = next++;
        const offset = index * info.partSize;
        const length = Math.min(info.partSize, info.size - offset);
        try {
          parts[index] = await work(index,offset,length);
          done += length;
          if (!failed && room === active) progress(Math.floor(100 * done / info.size));
        } catch (err) {
          failed = true;
          throw err;
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(count,3)},run));
    return parts;
  }

  async function sendParts(room,kind,blob,label,duration,replyTo,detail) {
    sample.firstElementChild.pause?.();
    const size = blob.size;
    const raw = randomBytes(32);
    const key = await videoKey(raw);
    const info = await api("video-start",{size},room);
    const {uid} = info;
    try {
      const type = kind === "file" ? "application/octet-stream" : blob.type;
      const box = await seal(room.key,videoLabel(label,{uid,size}),JSON.stringify({type,key:encode(raw)}));
      await transfer(room,{...info,size},async (index,offset,length) => {
        const bytes = await blob.slice(offset,offset+length).arrayBuffer();
        const part = await sealBytes(key,uid + "/" + index,bytes);
        await api("video-put",{uid,index,part},room);
      },percent => status.textContent = "Sending " + kind + " · " + percent + "%");
      if (room !== active) throw Error("Chat closed.");
      await api("send",{kind,uid,box,duration,replyTo,detail},room);
    } catch (err) {
      // A disconnected browser may miss this cleanup. The room alarm also removes abandoned uploads.
      if (room === active) api("video-cancel",{uid},room).catch(() => {});
      throw err;
    }
  }

  async function loadParts(room,post,button,bubble,filename) {
    const {id,author,duration,kind} = post;
    const info = await api("media",{id},room);
    const parts = await transfer(room,info,async (index,offset,length) => {
      const part = await api("video-get",{id,index},room);
      if (part.length !== length + 28) throw Error("Download incomplete. Try again.");
      return part;
    },percent => button.textContent = "Loading " + kind + " · " + percent + "%");
    if (room !== active || (duration && document.hidden)) throw Error("Open this video when you’re ready.");
    // A unique key per video lets us finish the download before claiming a timed post.
    // The server releases the sealed key only once and deletes the chunks at claim.
    const {box,replyTo,detail} = duration ? await api("view",{id},room) : info;
    if (duration) bubble.remove();
    const label = author + "/" + kind + (duration ? "/" + duration : "");
    const meta = JSON.parse(decoder.decode(await read(room.key,videoLabel(label,info),box)));
    if (kind === "video" && !videoTypes.includes(meta.type)) throw Error(unsupportedVideo);
    const key = await videoKey(decode(meta.key));
    for (let i = 0; i < parts.length; i++) {
      parts[i] = await readBytes(key,info.uid + "/" + i,parts[i]);
    }
    if (kind === "file") {
      if (room !== active || !bubble.isConnected || document.hidden) return;
      const name = ChatPaste.downloadName(filename);
      if (phone && !desktop) {
        if (androidVersion < 10) throw Error("Update the Android app to save files.");
        const target = await device("save-file",{name,size:info.size},180000);
        if (target.cancelled) return;
        if (!target.ok) throw Error("Couldn’t create this file.");
        try {
          for (const part of parts) {
            for (let i=0; i<part.byteLength; i+=196608) {
              if (room !== active || !bubble.isConnected) throw Error("Chat closed.");
              const bytes = new Uint8Array(part,i,Math.min(196608,part.byteLength-i));
              const result = await device("save-part",{token:target.token,data:encode(bytes)},30000);
              if (!result.ok) throw Error("Couldn’t save this file.");
            }
          }
          status.textContent = "File saved.";
        } finally { device("save-close",{token:target.token}); }
      } else {
        if (desktop && phone.version && phone.version.localeCompare("1.0.5","en",{numeric:true}) < 0)
          throw Error("Update the Windows app to save files.");
        const link = document.createElement("a");
        const url = URL.createObjectURL(new Blob(parts,{type:"application/octet-stream"}));
        urls.add(url);
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(()=>{ if (urls.delete(url)) URL.revokeObjectURL(url); },30000);
      }
      return;
    }
    const description = await mediaDetail(room,post,detail);
    const node = await videoNode(new Blob(parts,{type:meta.type}));
    if (room !== active || (duration ? document.hidden : !bubble.isConnected)) return revoke(node);
    if (duration) {
      node.disablePictureInPicture = true;
      node.setAttribute("controlslist","nodownload noremoteplayback");
      openOnlyOnce(node,duration,replyTo,description);
    } else {
      button.replaceWith(node);
      node.scrollIntoView({block:"nearest"});
      node.play().catch(() => {});
    }
  }

  const lifetime = $("#lifetime");
  const single = $("#single");
  const onceDialog = $("#disappearing");
  let countdown, deadline, opening = false;
  lifetime.onchange = () => {
    $("#vanish-hint").hidden = lifetime.value === "0";
    lifetime.parentElement.classList.toggle("timed",lifetime.value !== "0");
    $("#vanish-hint").textContent = "Anonymous · View once for " + lifetime.value + " seconds after opening";
  };

  function hideView() {
    clearInterval(countdown);
    clearTimeout(deadline);
    revoke(single.firstElementChild);
    single.replaceChildren();
    replies.forViewer(null);
    if (onceDialog.open) onceDialog.close();
  }
  $("#dismiss").onclick = hideView;
  onceDialog.addEventListener("cancel",hideView);

  async function mediaDetail(room,post,detail) {
    if (!detail) return;
    try {
      const label = post.author + "/" + post.kind + (post.duration ? "/" + post.duration : "");
      const value = decoder.decode(await read(room.key,label+"/detail",detail));
      return post.kind === "voice" ? JSON.parse(value) : value;
    } catch { return undefined; }
  }

  function addCaption(parent,value) {
    if (!value || typeof value !== "string" || value.startsWith(stickerMeta)) return;
    const text = document.createElement("p");
    text.dir = "auto";
    text.className = "media-caption";
    linkMessage(text,value);
    parent.append(text);
  }

  function openOnlyOnce(node,seconds,replyTo,description) {
    replies.forViewer(replyTo);
    const until = Date.now() + seconds * 1000;
    single.replaceChildren(node);
    addCaption(single,description);
    const tick = () => {
      const remaining = Math.ceil((until - Date.now()) / 1000);
      $("#remaining").textContent = "Disappears in " + remaining + "s";
      if (remaining <= 0) hideView();
    };
    tick();
    onceDialog.showModal();
    if (node instanceof HTMLMediaElement) node.play().catch(() => {});
    else node.querySelector(".voice-play")?.click();
    deadline = setTimeout(hideView,seconds * 1000);
    countdown = setInterval(tick,200);
  }

  function viewButton(room,post,bubble,mine) {
    const open = document.createElement("button");
    const label = (mine ? "Sent · view once" : "Open once") + " · " + post.duration + "s" +
      (post.kind === "video" ? " · Video " + videoSize(post.size) : "");
    open.textContent = label;
    open.disabled = mine;
    bubble.append(open);
    open.onclick = async () => {
      if (opening || onceDialog.open) return;
      opening = true;
      open.disabled = true;
      try {
        if (post.kind === "video") return await loadParts(room,post,open,bubble);
        const data = await api("view",{id:post.id},room);
        bubble.remove();
        const decrypted = await read(room.key,post.author + "/" + post.kind + "/" + data.duration,data.box);
        const description = await mediaDetail(room,post,data.detail);
        if (room !== active || document.hidden) return;
        let node;
        if (data.kind === "text") {
          node = expressions.render(decoder.decode(decrypted));
        } else {
          const bytes = new Uint8Array(decrypted);
          const type = mimeTypes[bytes[0]];
          if (!type || type.startsWith("image/") !== (data.kind === "image")) throw Error("Unsupported file.");
          node = mediaNode(new Blob([bytes.subarray(1)],{type}));
          if (type==="image/webp") node.className="custom-sticker";
          if (data.kind === "voice") node = Voice.player(description,node,voiceError);
        }
        openOnlyOnce(node,data.duration,data.replyTo,data.kind === "image" ? description : undefined);
      } catch (err) {
        if (err.status === 410) return closed(ended);
        if (err.status === 404) bubble.remove();
        open.textContent = label;
        open.disabled = false;
        status.textContent = err.status === 404 ? "Already viewed." : err.message;
      } finally {
        opening = false;
      }
    };
  }

  const studio = createStudio({
    profile:()=>account, android:!!phone && !desktop, device, encode,
    wrap:(profile,id,raw)=>sealBytes(profile.key,"sticker/"+id,new Uint8Array(raw)),
    unwrap:(profile,id,box)=>readBytes(profile.key,"sticker/"+id,box),
    send(blob,animated) {
      if (sending || preparing || recorder || attachment || !active) return;
      preview("image",blob,stickerMeta+(animated?"animated":"still"));
      controls();
    }
  });
  const expressions = createExpressions(input,(sticker,node) => {
    if (sending || preparing || recorder || attachment || !active) return;
    attachment = {kind:"text",sticker};
    sample.replaceChildren(node);
    status.textContent = "Tap the pink arrow to send the sticker.";
    controls();
  },studio.open);
  const actions = $("#post-actions"), actionForm = $("#post-form"), actionMenu = $("#post-menu");
  const editText = $("#edit-message"), actionError = $("#action-error");
  let selectedPost;
  function messageOptions(bubble,post,mine) {
    const menu = document.createElement("button");
    menu.type = "button";
    menu.className = "message-menu";
    menu.setAttribute("aria-label","Message options");
    menu.setAttribute("aria-haspopup","dialog");
    menu.textContent = "•••";
    menu.onclick = () => {
      selectedPost = {room:active,bubble,id:post.id,version:Number(bubble.dataset.edit || 0)};
      $("#post-heading").textContent = "Message";
      $("#post-copy").hidden = !!post.duration || !bubble.querySelector(".post-text p,.media-caption");
      $("#post-save-sticker").hidden = !!post.duration || !stickerFiles.has(bubble);
      $("#post-edit").hidden = !mine || !!post.duration || post.kind !== "text" || !bubble.querySelector(".post-text p");
      $("#post-remove").hidden = !mine;
      $("#post-reply").hidden = !!post.duration;
      actionError.textContent = "";
      actionMenu.hidden = false;
      actionForm.hidden = true;
      actions.showModal();
    };
    bubble.oncontextmenu = e => {
      if (e.target.closest("audio,video,a") || window.getSelection()?.toString()) return;
      e.preventDefault();
      menu.click();
    };
    (bubble.querySelector("footer") || bubble).append(menu);
  }
  actions.querySelector(".close").onclick = $("#action-cancel").onclick = () => actions.close();
  actions.onclose = () => {
    if (actions.open) return;
    selectedPost = null;
    editText.value = "";
    actionError.textContent = "";
  };
  $("#post-reply").onclick = () => {
    const {id} = selectedPost;
    actions.close();
    replies.start(id);
  };
  $("#post-save-sticker").onclick = async () => {
    const selected=selectedPost, sticker=stickerFiles.get(selected?.bubble);
    if (!sticker || $("#post-save-sticker").hidden) return;
    try {
      await studio.keep(sticker.blob,sticker.animated);
      if (selected!==selectedPost) return;
      actions.close();
      status.textContent="Saved to My stickers on this device.";
    } catch (err) { actionError.textContent=err.message; }
  };
  $("#post-copy").onclick = async () => {
    const selected = selectedPost;
    const text = selected?.bubble.querySelector(".post-text p,.media-caption")?.textContent;
    if (!text || $("#post-copy").hidden) return;
    try {
      await copyText(text,actions);
      if (selected !== selectedPost) return;
      actions.close();
      status.textContent = "Copied";
      setTimeout(() => { if (status.textContent === "Copied") status.textContent = ""; },1600);
    } catch { actionError.textContent = "Couldn’t copy. Check clipboard permissions."; }
  };
  async function copyText(text,parent) {
    try { await navigator.clipboard.writeText(text); return; } catch {}
    const field = document.createElement("textarea");
    field.readOnly = true;
    field.value = text;
    parent.append(field);
    try {
      field.select();
      field.setSelectionRange(0,text.length);
      if (!document.execCommand("copy")) throw Error("Clipboard unavailable");
    } finally { field.remove(); }
  }
  for (const [button,mode,title,hint] of [
    ["#post-edit","edit","Edit message","Both of you will see the updated message and an Edited label."],
    ["#post-hide","me","Delete for me","This removes it from your chat on all your devices. The other person keeps their copy."],
    ["#post-remove","everyone","Delete for everyone","This removes it from both chats. They may have already seen or saved it."]
  ]) {
    $(button).onclick = () => {
      selectedPost.mode = mode;
      actionMenu.hidden = true;
      actionForm.hidden = false;
      $("#post-heading").textContent = title;
      $("#action-hint").textContent = hint;
      editText.hidden = mode !== "edit";
      const submit = actionForm.querySelector(".primary");
      submit.textContent = mode === "edit" ? "Save changes" : title;
      submit.disabled = false;
      if (mode === "edit") {
        editText.value = selectedPost.bubble.querySelector(".post-text").textContent;
        editText.focus();
      } else $("#action-cancel").focus();
    };
  }
  actionForm.onsubmit = async event => {
    event.preventDefault();
    const selected = selectedPost;
    if (!selected || selected.room !== active) return;
    const {room,id,mode,version} = selected;
    const submit = actionForm.querySelector(".primary");
    submit.disabled = true;
    try {
      if (mode === "edit") {
        const text = editText.value.trim();
        if (!text) throw Error("Type a message to save it.");
        const box = await seal(room.key,room.side+"/text",text);
        if (active !== room || selectedPost !== selected || !actions.open) return;
        await api("edit",{id,box,version},room);
      } else {
        await api("delete",{id,scope:mode},room);
        if (active === room) removeBubble(id);
      }
      if (selectedPost === selected) actions.close();
      if (active === room) refresh(room);
    } catch (err) {
      if (selected !== selectedPost) return;
      actionError.textContent = err.status === 409 ? "This message changed. Reopen it to edit the latest version." :
        err.status === 404 ? "This message is no longer available." : err.message;
    } finally { if (selected === selectedPost) submit.disabled = false; }
  };

  function setEdited(bubble,seq) {
    bubble.dataset.edit = seq;
    if (bubble.querySelector(".edited")) return;
    const tag = document.createElement("span");
    tag.className = "edited";
    tag.textContent = "Edited · ";
    bubble.querySelector("small").prepend(tag);
  }

  function voiceError(err) {
    if (err.status === 410) return closed(ended);
    status.textContent = "Couldn’t play this voice note. Tap play to try again.";
  }

  function addPost(room,post,text,detail) {
    const bubble = document.createElement("div");
    if (post.kind === "gone" || room.removed?.has(post.id)) return;
    bubble.dataset.post = post.id;
    const mine = post.author === room.side;
    bubble.className = "bubble" + (mine ? " sent" : "");
    if (post.duration) {
      viewButton(room,post,bubble,mine);
    } else if (post.kind === "text") {
      const body = document.createElement("div");
      body.className = "post-text";
      body.append(expressions.render(text));
      bubble.append(body);
    } else if (post.kind === "file") {
      const [name,...lines] = (detail || "").split("\n");
      const filename = ChatPaste.name(name);
      const download = document.createElement("button");
      download.type = "button";
      download.className = "file-card";
      const label = "Save " + filename + " · " + videoSize(post.size);
      download.textContent = label;
      download.onclick = async () => {
        download.disabled = true;
        try { await loadParts(room,post,download,bubble,filename); }
        catch (err) { if (room === active) status.textContent = err.message; }
        finally { download.textContent = label; download.disabled = false; }
      };
      bubble.append(download);
      addCaption(bubble,lines.join("\n"));
    } else if (post.kind === "voice") {
      bubble.append(Voice.player(detail,async () => {
        const {box} = await api("media",{id:post.id},room);
        const bytes = new Uint8Array(await read(room.key,post.author + "/voice",box));
        if (room !== active || !bubble.isConnected) return;
        const type = mimeTypes[bytes[0]];
        if (!type?.startsWith("audio/")) throw Error("Unsupported audio.");
        return mediaNode(new Blob([bytes.subarray(1)],{type}));
      },voiceError));
    } else {
      const load = document.createElement("button");
      const image = post.kind === "image";
      const sticker = image && detail?.startsWith(stickerMeta);
      const label = sticker ? "View sticker" : image ? "View photo" : "Play video · " + videoSize(post.size);
      load.textContent = label;
      load.onclick = async () => {
        load.disabled = true;
        load.textContent = "Loading…";
        try {
          if (post.kind === "video") return await loadParts(room,post,load,bubble);
          const {box} = await api("media",{id:post.id},room);
          const bytes = new Uint8Array(await read(room.key,post.author + "/" + post.kind,box));
          if (room !== active || !bubble.isConnected) return;
          const type = mimeTypes[bytes[0]];
          if (!type || image !== type.startsWith("image/")) throw Error("Unsupported file.");
          const blob = new Blob([bytes.subarray(1)],{type});
          const node = mediaNode(blob);
          if (sticker && type==="image/webp") {
            node.className="custom-sticker";
            node.alt="Sticker";
            stickerFiles.set(bubble,{blob,animated:detail===stickerMeta+"animated"});
          }
          load.replaceWith(node);
          if (!sticker) node.onload = () => node.scrollIntoView({block:"nearest"});
        } catch (err) {
          if (err.status === 410) return closed(ended);
          load.textContent = label;
          load.disabled = false;
          status.textContent = post.kind === "video" ? err.message : "Couldn’t open this attachment. Try again.";
        }
      };
      bubble.append(load);
      addCaption(bubble,detail);
      if (sticker) {
        // Load only the stickers near the viewport, just as they scroll into view.
        room.stickerObserver ??= new IntersectionObserver(entries=>{
          for (const item of entries) if (item.isIntersecting && item.target.isConnected) {
            room.stickerObserver.unobserve(item.target);
            item.target.click();
          }
        },{root:stream,rootMargin:"150px"});
        room.stickerObserver.observe(load);
      }
    }
    const time = document.createElement("small");
    const author = document.createElement("span");
    if (!post.duration && !mine) author.className = "sender-name";
    author.textContent = post.duration ? "Anonymous" : mine ? "You" : room.peerName;
    time.append(author," · " + new Date(post.at).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}));
    bubble.append(time);
    replies.decorate(bubble,post,mine,text,time,room.peerName);
    if (post.edited) setEdited(bubble,post.edited);
    messageOptions(bubble,post,mine);
    stream.append(bubble);
    room.receipts.add(bubble,time,post,mine);
  }

  function removeBubble(id) {
    if (selectedPost?.id === id && actions.open) actions.close();
    active?.receipts?.forget(id);
    replies.forget(id);
    const bubble = stream.querySelector('[data-post="' + id + '"]');
    if (!bubble) return;
    bubble.querySelectorAll("img,audio,video").forEach(revoke);
    bubble.remove();
  }

  const storagePanel = createStoragePanel({
    current:() => active, request:api, onEnded:() => closed(ended),
    onRemoved(room,ids,left) {
      if (room !== active) return;
      room.mediaLeft = left;
      for (const id of ids) {
        // An older sync may still be adding earlier posts while decryption runs.
        if (id > room.after) (room.removed ??= new Set()).add(id);
        removeBubble(id);
      }
      status.textContent = attachment ? "Your attachment is still here. Tap the arrow to try sending it." : "";
      refresh(room);
    }
  });

  const jump = $("#new-messages");
  const nearBottom = () => stream.scrollHeight - stream.scrollTop - stream.clientHeight < 80;
  const jumpToLatest = () => {
    jump.hidden = true;
    stream.scrollTop = stream.scrollHeight;
  };
  jump.onclick = jumpToLatest;
  stream.onscroll = () => { if (nearBottom()) jump.hidden = true; };

  async function refresh(room) {
    if (!room || room !== active || thread.hidden) return;
    if (room.busy) {
      room.again = true;
      return;
    }
    clearTimeout(timer);
    if (document.hidden) return;
    room.updates.beginSync();
    room.busy = true;
    let delay = 4000;
    try {
      const {posts,lastId,gone,revision,mediaLeft,receipts=[],receiptCursor=0,labels,edits=[],editCursor} =
        await api("sync",{after:room.after,revision:room.revision,cursor:room.cursor,editCursor:room.editCursor},room);
      if (room === active && labels) await applyNames(room,labels);
      if (room !== active) return;
      gone.forEach(removeBubble);
      for (const edit of edits) {
        const bubble = stream.querySelector('[data-post="' + edit.id + '"]');
        if (!bubble || Number(bubble.dataset.edit || 0) >= edit.seq) continue;
        let value;
        try { value = decoder.decode(await read(room.key,edit.author+"/text",edit.box)); }
        catch { continue; }
        if (active !== room) return;
        bubble.querySelector(".post-text")?.replaceChildren(expressions.render(value));
        replies.edit(edit.id,value);
        setEdited(bubble,edit.seq);
      }
      room.editCursor = editCursor;
      if (capacityPause && capacityPause.retryAt <= Date.now()) {
        capacityPause = null;
        $("#capacity-notice").textContent = "";
        if (status.textContent === pausedDraft) status.textContent = "Chats are back. Tap Send to try again.";
      }
      storagePanel.sync(mediaLeft,gone);
      room.revision = revision;
      room.mediaLeft = mediaLeft;
      if (room !== active) return;
      const stick = nearBottom();
      for (const post of posts) {
        let text = "";
        if (post.kind === "text" && !post.duration) {
          try { text = decoder.decode(await read(room.key,post.author + "/text",post.box)); }
          catch { text = "This message couldn’t be read."; }
        }
        const detail = await mediaDetail(room,post,post.detail);
        if (room !== active) return;
        if (post.kind !== "gone" && post.author !== room.side) incoming(room,post.id);
        addPost(room,post,text,detail);
        room.after = post.id;
        room.removed?.delete(post.id);
      }
      for (const {seq,post,state} of receipts) {
        room.receipts.mark(post,state);
        room.cursor = Math.max(seq,room.cursor || 0);
      }
      room.cursor = Math.max(receiptCursor,room.cursor || 0);
      if (stick || posts.some(p => p.author === room.side)) jumpToLatest();
      else if (posts.some(p => p.kind !== "gone")) jump.hidden = false;
      room.receipts.checkVisible();
      showPresence(room,room.updates.live ? room.peer : null);
      // Live sockets deliver changes immediately. Only do a periodic safety
      // check when lightweight heartbeats can detect a broken connection.
      delay = room.after < lastId || edits.length >= 25 ? 30 :
        room.updates.live ? (room.heartbeat ? 300000 : 90000) : 5000;
    } catch (err) {
      if (room !== active) return;
      if (err.status === 410) return closed(ended);
      if (err.status === 401 && room.tab) return signOut();
      connection.dataset.peer = "";
      connection.textContent = err.retryAt ? "Paused until " + err.time :
        err.status >= 500 ? "Service unavailable" : "Reconnecting…";
      delay = err.retryAt ? Math.max(1000,err.retryAt-Date.now()) : err.status === 429 ? 60000 : 8000;
    } finally {
      room.busy = false;
      if (room.again && delay < 60000 && !(capacityPause?.retryAt > Date.now())) delay = 40;
      room.again = false;
      if (room === active) {
        clearTimeout(timer);
        if (capacityPause?.retryAt > Date.now()) delay = Math.max(1000,capacityPause.retryAt-Date.now());
        timer = setTimeout(() => refresh(room),delay);
      }
    }
  }

  function controls() {
    const busy = preparing || sending;
    const file = attachment?.kind === "file";
    lifetime.disabled = busy || file;
    lifetime.parentElement.hidden = file;
    clearPaste.hidden = !pendingFiles.length;
    clearPaste.disabled = busy;
    $("#storage").disabled = busy || !!recorder;
    $("#attach").disabled = busy || !!recorder || !!attachment;
    $("#open-expressions").disabled = busy || !!recorder || !!attachment;
    record.disabled = busy || !!attachment;
    record.classList.toggle("recording",!!recorder);
    record.querySelector("span").textContent = recorder ? "Stop" : "Voice";
    record.setAttribute("aria-label",recorder ? "Stop recording" : "Record voice note");
    record.title = recorder ? "Stop and preview" : "Tap to record or hold to send on release";
    send.classList.toggle("composing",!!attachment || !!input.value.trim());
    send.classList.toggle("has-attachment",!!attachment);
    send.classList.toggle("capturing",recorder);
    sample.hidden = recorder;
    caption.hidden = !["image","video","file"].includes(attachment?.kind) || attachment?.blob?.type==="image/webp";
    caption.readOnly = sending;
    input.disabled = !!recorder || !!attachment || preparing;
    input.readOnly = sending;
    pasteButton.hidden = androidVersion < 10 || desktop || busy || input.disabled;
    $("#send-now").disabled = busy || !(recorder || attachment || input.value.trim());
    $("#discard").disabled = sending;
    $("#cancel-reply").disabled = sending;
    draft.hidden = !recorder && !attachment;
  }

  function discard() {
    active?.updates?.signal("");
    voice.reset();
    recorder = false;
    Writing.clear();
    caption.value = "";
    revoke(sample.firstElementChild);
    sample.replaceChildren();
    attachment = null;
    status.textContent = "";
    controls();
  }

  function preview(kind,blob,detail) {
    if (!blob.size || blob.size > 1280000) throw Error("Try a smaller photo or a shorter recording.");
    attachment = {kind,blob,detail};
    const node = mediaNode(blob);
    sample.replaceChildren(kind === "voice" ? Voice.player(detail,node,voiceError) : node);
    if (blob.type==="image/webp") {
      node.className="custom-sticker";
      status.textContent="Tap the pink arrow to send the sticker.";
      return;
    }
    status.textContent = kind === "image" ? "Photo ready. Tap the pink arrow to send." : "Listen before sending.";
  }

  $("#attach").onclick = () => photo.click();
  function nextDraft() {
    discard();
    if (pendingFiles.length) prepare(pendingFiles.shift(),true);
    else if (!matchMedia("(pointer:coarse)").matches) input.focus({preventScroll:true});
  }
  $("#discard").onclick = nextDraft;
  clearPaste.onclick = () => { pendingFiles.length = 0; nextDraft(); };
  photo.onchange = () => {
    const file = photo.files[0];
    photo.value = "";
    if (file) prepare(file,false);
  };

  function canPaste() {
    return active && !thread.hidden && !sending && !preparing && !recorder && !attachment &&
      !document.querySelector("dialog[open]");
  }

  function pastedFiles(files) {
    if (!canPaste() || !files.length) return;
    files = files.map(ChatPaste.typedFile);
    if (files.some(file=>file.size > maxVideo || !file.size)) {
      status.textContent = "Choose non-empty files up to 30 MB each.";
      return;
    }
    if (Number(lifetime.value) && files.some(asDocument)) {
      status.textContent = "Files can be saved. Choose Keep in chat before pasting a document.";
      return;
    }
    if (files.length>1 && files.some(f=>f.type==="image/gif" && f.size>1280000)) {
      status.textContent = "Paste large GIFs separately to edit them in the sticker maker.";
      return;
    }
    expressions.close();
    pendingFiles.push(...files.slice(1));
    prepare(files[0],true);
  }

  function pasteText(field,text,native = false) {
    if (!text) return false;
    text = text.replace(/\r\n?/g,"\n");
    const space = field.maxLength - field.value.length + field.selectionEnd - field.selectionStart;
    if (text.length > space) {
      if (field === input && text.length > input.maxLength) {
        pastedFiles([new File([text],"Message.txt",{type:"text/plain"})]);
      } else status.textContent = "Only " + space + " characters fit here. Paste a shorter selection.";
    } else if (native) return false; // Keep OS undo, caret and selection behavior for plain text.
    else ChatPaste.insert(field,text);
    return true;
  }

  for (const field of [input,caption]) field.addEventListener("paste",event=>{
    if (!event.clipboardData || field.disabled || field.readOnly || field.hidden || !active || thread.hidden) return;
    try {
      const {files,text,plain} = ChatPaste.read(event.clipboardData);
      if (!files) {
        if (pasteText(field,text,plain)) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (field === caption) {
        status.textContent = "Send or discard this attachment before pasting another.";
        return;
      }
      pastedFiles(files);
    } catch (err) {
      event.preventDefault();
      status.textContent = "Couldn’t read the clipboard. Copy the file and try again.";
    }
  });

  // Android keyboards can commit images as content URIs without a DOM paste.
  // Only an explicit Paste gesture or a keyboard insertion starts a read.
  async function androidPaste(token) {
    if (!canPaste() || androidVersion < 10 || desktop || (token && document.activeElement !== input)) return;
    const room = active, before = input.value;
    let id;
    try {
      const data = await device("paste",{token},15000);
      id = data.token;
      if (room !== active || !canPaste() || input.value !== before) return;
      if (data.text) return pasteText(input,data.text);
      if (!id) throw Error(data.large ? "Files can be up to 30 MB." : "Copy text or a file, then tap Paste.");
      const parts = [];
      let size = 0;
      while (room === active && canPaste() && before === input.value) {
        const next = await device("paste-part",{token:id},15000);
        if (!next.ok) throw Error(next.large ? "Files can be up to 30 MB." : "Can’t read that item. Copy it again.");
        if (!next.data) break;
        const bytes = decode(next.data);
        size += bytes.length;
        if (size > maxVideo) throw Error("Files can be up to 30 MB.");
        parts.push(bytes);
      }
      if (room === active && canPaste() && before === input.value)
        pastedFiles([new File(parts,ChatPaste.name(data.name),{type:data.type || ""})]);
    } catch (err) {
      if (room === active && canPaste()) status.textContent = err.message;
    } finally { if (id) device("paste-close",{token:id}); }
  }
  pasteButton.onpointerdown = e => e.preventDefault();
  pasteButton.onclick = e => { if (e.isTrusted) androidPaste(); };

  function isMedia(file) {
    return videoTypes.includes(file.type) || file.type === "video/x-m4v" ||
      /^image\/(png|jpeg|webp|gif|avif|heic|heif|bmp)$/i.test(file.type);
  }
  function asDocument(file) {
    return !isMedia(file) || (file.size > 15000000 && file.type.startsWith("image/") && file.type!=="image/gif");
  }

  async function prepare(file,pasted) {
    if (!canPaste()) return;
    const room = active;
    Writing.clear();
    preparing = true;
    controls();
    try {
      if (pasted && asDocument(file)) {
        if (Number(lifetime.value)) throw Error("Choose Keep in chat to paste files.");
        const name = ChatPaste.name(file.name);
        attachment = {kind:"file",blob:file,name};
        const card = document.createElement("div");
        card.className = "file-card";
        card.textContent = name + " · " + videoSize(file.size);
        sample.replaceChildren(card);
        status.textContent = "File ready. The recipient can save a copy.";
        return;
      }
      if (file.type.startsWith("video/")) return await previewVideo(room,file);
      if (file.type==="image/gif") {
        if (file.size>1280000) return await studio.begin(file);
        preview("image",file);
        status.textContent="GIF ready. Tap the pink arrow to send.";
        return;
      }
      if (file.size > 15000000) throw Error("Choose a photo under 15 MB.");
      if (!isMedia(file))
        throw Error("Choose a photo or a video up to 30 MB.");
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
      if (room === active) {
        status.textContent = err.message || "Choose a different photo.";
        if (pendingFiles.length) status.textContent += " Paste the remaining files separately.";
        pendingFiles.length = 0;
      }
    } finally {
      if (room === active) {
        preparing = false;
        if (pasted && attachment) {
          if (input.value.length <= caption.maxLength) {
            caption.value = input.value;
            attachment.usesDraft = true;
          } else status.textContent += " Your longer message will stay in the chat box.";
          if (pendingFiles.length) status.textContent += " Review " + pendingFiles.length + " more after this.";
        }
        controls();
        if (pasted && attachment && !matchMedia("(pointer:coarse)").matches) caption.focus({preventScroll:true});
      }
    }
  }

  const voice = Voice.setup({
    button:record,status,discard,
    signal:state => active?.updates?.signal(state),
    change() {
      recorder = true;
      sound.setTyping(false);
      Writing.clear();
      controls();
    },
    ready(blob,detail,autoSend) {
      recorder = false;
      try {
        preview("voice",blob,detail);
        controls();
        if (autoSend) {
          if (send.requestSubmit) send.requestSubmit();
          else $("#send-now").click();
        }
      } catch (err) { discard(); status.textContent = err.message; }
    }
  });

  input.oninput = () => {
    controls();
    active?.updates?.signal(input.value.trim() ? "typing" : "");
  };
  input.onblur = () => { if (!recorder) active?.updates?.signal(""); };
  input.onkeydown = caption.onkeydown = e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer:coarse)").matches) {
      e.preventDefault();
      send.requestSubmit();
    }
  };
  const pausedDraft = "Keep this chat open. Tap Send again when chats resume.";
  send.onsubmit = async e => {
    e.preventDefault();
    const room = active;
    if (recorder) return voice.stop(true);
    if (!room || sending || preparing || (!attachment && !input.value.trim())) return;
    sending = true;
    active?.updates?.signal("");
    status.textContent = "Sending…";
    const kind = attachment?.kind || "text";
    const duration = Number(lifetime.value);
    const replyTo = replies.id;
    controls();
    try {
      const label = room.side + "/" + kind + (duration ? "/" + duration : "");
      const meta = kind === "voice" ? JSON.stringify(attachment.detail) :
        kind === "file" ? attachment.name + "\n" + caption.value.trim() :
        attachment?.blob?.type==="image/webp" ? attachment.detail : !caption.hidden && caption.value.trim();
      const detail = meta ? await seal(room.key,label+"/detail",meta) : undefined;
      if (room !== active) return;
      if (kind === "video" || kind === "file") {
        await sendParts(room,kind,attachment.blob,label,duration,replyTo,detail);
      } else {
        let data = input.value.trim();
        if (attachment?.sticker) data = attachment.sticker;
        else if (attachment) {
          const blob = attachment.blob;
          data = new Uint8Array(blob.size+1);
          data[0] = mimeTypes.indexOf(blob.type);
          data.set(new Uint8Array(await blob.arrayBuffer()),1);
        }
        const box = await seal(room.key,label,data);
        if (room !== active) return;
        await api("send",{kind,box,duration,replyTo,detail},room);
      }
      if (room !== active) return;
      if (!attachment || attachment.usesDraft) input.value = "";
      replies.reset();
      if (!pendingFiles.length) lifetime.value = "0";
      lifetime.onchange();
      discard();
      refresh(room);
    } catch (err) {
      if (room !== active) return;
      if (err.status === 410) return closed(ended);
      status.textContent = err.retryAt ? pausedDraft : err.message;
    } finally {
      if (room === active) {
        sending = false;
        controls();
        if (!attachment && pendingFiles.length) prepare(pendingFiles.shift(),true);
        else if (!attachment && !matchMedia("(pointer:coarse)").matches) input.focus();
      }
    }
  };

  function dispose() {
    toggleMenu(false);
    active?.stickerObserver?.disconnect();
    studio.close();
    expressions.close();
    Writing.clear();
    if (actions.open) actions.close();
    if (settings.open) settings.close();
    active?.notice?.close();
    if (changeDialog.open) changeDialog.close();
    active?.updates?.stop();
    active?.receipts?.stop();
    replies.clear();
    $("#thread-title").textContent = "Just us two";
    $("#thread-title").removeAttribute("title");
    sound.stop();
    jump.hidden = true;
    storagePanel.close();
    clearTimeout(timer);
    hideView();
    pendingFiles.length = 0;
    $("#capacity-notice").textContent = "";
    preparing = sending = false;
    lifetime.value = "0";
    lifetime.onchange();
    discard();
    active = null;
    input.value = "";
    stream.querySelectorAll("audio,video").forEach(revoke);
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
  async function signOut() {
    clearTab();
    const tab = active?.tab || active?.saved;
    if (tab) api("forget",{},{...active,tab}).catch(() => {});
    dispose();
    await forgetAccount();
    if (phone || startOnPhone) return home();
    location.reload();
  }
  function lockAll() {
    clearUnlocks();
    cancelUnlock();
    if (phone && remembered) return home(true);
    if (!account) return signOut();
    if (library.open) library.close();
    if (gate.open) gate.close();
    leaveThread();
    startApp(false);
  }
  $("#lock").onclick = $("#lock-inbox").onclick = $("#lock-gate").onclick = lockAll;
  window.addEventListener("storage",e => {
    if (!phone && e.key === "love-in-a-pop.signed-out" && account) {
      clearUnlocks();
      clearTab();
      location.replace(location.pathname+"#app");
      location.reload();
    }
  });
  window.addEventListener("pagehide",() => {
    clearUnlocks();
    cancelUnlock();
    stopLibrary();
    if (invite) closed("Locked.");
    account = null;
  });
  window.addEventListener("pageshow",e => { if (hosted && e.persisted) location.reload(); });
  function resumeChat() {
    if (!active || thread.hidden || document.hidden) return;
    active.updates?.resume();
    refresh(active);
  }
  window.addEventListener("online",resumeChat);
  window.addEventListener("offline",() => {
    sound.setTyping(false);
    if (!active || thread.hidden) return;
    connection.dataset.peer = "";
    connection.textContent = "Reconnecting…";
  });
  document.addEventListener("visibilitychange",() => {
    if (document.hidden && onceDialog.open) hideView();
    resumeChat();
  });
  controls();
  return {restoreMobile,startApp,startOnPhone,back,create,setup,enterInvitation,handleClick,service,plain,hosted,local,connect,goToChat,requireAccount,androidPaste,signedIn:() => !!account};
})();
