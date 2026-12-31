"use strict";

(() => {
  const select = selector => document.querySelector(selector);
  const composer = select("#composer");
  const form = select("#compose");
  const recipient = select("#recipient");
  const sender = select("#sender");
  const message = select("#message");
  const result = select("#ready");
  const link = select("#link");
  const copy = select("#copy");
  const share = select("#share");
  const feedback = select("#feedback");
  const address = select("#address");
  const greeting = select(".greeting");
  const defaultMessage = greeting.textContent;
  const heading = select("#compose-title");
  const prefix = "#note=";

  // Keep the note in the URL fragment so the hosting server never needs its text.
  // URL-safe base64 keeps emoji, punctuation and line breaks intact. It isn't encryption.
  function makeLink(name, text, from) {
    const bytes = new TextEncoder().encode(JSON.stringify(from ? [name, text, from] : [name, text]));
    const payload = btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    return (Rooms.hosted && !Rooms.local ? Rooms.plain : location.href.split(/[?#]/)[0]) + prefix + payload;
  }

  function unpack(hash) {
    if (!hash) return {name: "", text: defaultMessage};
    if (!hash.startsWith(prefix) || hash.length > 3000) return null;
    const payload = hash.slice(prefix.length);
    if (!/^[A-Za-z0-9_-]+$/.test(payload)) return null;
    try {
      const raw = atob(payload.replaceAll("-", "+").replaceAll("_", "/"));
      const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
      const data = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
      if (!Array.isArray(data) || ![2, 3].includes(data.length)) return null;
      const [name, text, from = ""] = data;
      if (typeof from !== "string" || from.length > sender.maxLength || /[\r\n]/.test(from)) return null;
      if (typeof name !== "string" || typeof text !== "string" ||
          !name.trim() || !text.trim() || /[\n\r]/.test(name) ||
          name.length > recipient.maxLength || text.length > message.maxLength) return null;
      return {name, text, from};
    } catch {
      return null;
    }
  }

  function fitAddress(name) {
    // A long full name still appears in full on the open letter.
    const first = name.split(/\s+/)[0];
    for (const candidate of new Set([name, first, "you"])) {
      address.textContent = "For " + candidate;
      address.setAttribute("font-size", "49");
      const size = Math.min(49, Math.floor(49 * 204 / address.getComputedTextLength()));
      if (size >= 28) {
        address.setAttribute("font-size", size);
        address.setAttribute("y", 303 - (49 - size) * 0.38);
        return;
      }
    }
  }

  const pass = select("#pass");
  const vanish = select("#vanish");
  const formStatus = select("#form-status");
  const privacy = select(".privacy");
  const initialPrivacy = privacy.textContent;
  let myChat = "";
  let mode = "letter";
  let previewNote;
  let previewing = false;
  let creatingLink = false;
  let composingInvite = false;

  function changeMode(type) {
    if (type !== "letter" && !Rooms.hosted) {
      // Change to the dedicated origin before asking for a passphrase. A partial
      // draft travels only in the fragment and is removed as the editor opens.
      const fields = [recipient.value,sender.value,message.value];
      const draft = fields.some(Boolean) ? "=" + encodeURIComponent(JSON.stringify(fields)) : "";
      location.assign(Rooms.service + "/#create-" + type + (Guide.seen() ? "-guided" : "") + draft);
      return;
    }
    mode = type;
    for (const control of form.querySelectorAll("[data-mode]"))
      control.setAttribute("aria-pressed",String(control.dataset.mode === mode));
    select("#chat-options").hidden = mode !== "chat";
    pass.disabled = mode !== "chat";
    pass.required = mode === "chat";
    pass.setCustomValidity("");
    if (mode !== "chat") pass.value = "";
    formStatus.textContent = "";
    privacy.textContent = mode === "letter" ? initialPrivacy :
      mode === "once" ? "The first person to open it can read it once. Unopened letters expire in 30 days." :
      "Only one other account can join through your link. Either person can end the chat. It expires after 30 days without a new message.";
  }
  form.querySelectorAll("[data-mode]").forEach(control => {
    control.onclick = () => changeMode(control.dataset.mode);
  });
  pass.addEventListener("input",() => pass.setCustomValidity(""));

  function display(note) {
    card.hidden = false;
    card.classList.remove("open");
    select("#title").textContent = "For " + (note.name || "you");
    card.classList.toggle("gift", !!note.name);
    button.querySelector(".label").textContent = "Click me";
    button.setAttribute("aria-label", note.name ? "Click me — a letter for " + note.name : "Click me");
    select(".dedication").hidden = !note.name;
    select("#name").textContent = note.name;
    select(".signature").hidden = !note.from;
    select("#signed").textContent = note.from || "";
    greeting.textContent = note.text;
    greeting.classList.toggle("short", note.text.length <= 72);
    letter.classList.toggle("long", note.text.length > 120 || note.text.split("\n").length > 5);
    fitAddress(note.name || "you");
  }

  function showLetter() {
    const hash = location.hash;
    const setup = /^#create(?:-(chat|once)(-guided)?(?:=(.+))?)?$/.exec(hash);
    if (setup) {
      if (setup[2]) Guide.mark();
      if (setup[3] && setup[3].length < 7000) {
        try {
          const draft = JSON.parse(decodeURIComponent(setup[3]));
          if (Array.isArray(draft) && draft.length === 3 && draft.every(x => typeof x === "string")) {
            [recipient,sender,message].forEach((field,i) => {
              field.value = draft[i].slice(0,field.maxLength);
            });
            message.dispatchEvent(new Event("input"));
          }
        } catch { /* Ignore a malformed draft and show a blank form. */ }
      }
      history.replaceState(null,"",location.pathname + "#create");
      changeMode(setup[1] || "letter");
    }
    if (!setup && Rooms.setup(display)) return Rooms.enterInvitation();
    const note = unpack(setup || hash === "#chats" ? "" : hash);
    if (!note) {
      card.hidden = true;
      select(".invalid").hidden = false;
      select("#title").textContent = "Incomplete link";
      return;
    }
    display(note);
    if (setup) openComposer();
  }

  button.addEventListener("click",() => {
    if (previewing || !Rooms.handleClick()) celebrate();
  });
  window.addEventListener("hashchange",() => location.reload());
  document.fonts.ready.then(() => {
    if (!card.hidden) fitAddress(select("#name").textContent || "you");
  });

  function editNote() {
    changeMode(mode);
    heading.textContent = composingInvite ? "New chat" : "Make it yours";
    result.hidden = true;
    form.hidden = false;
    composer.scrollTop = 0;
    recipient.focus({preventScroll: true});
  }

  function openComposer() {
    stopConfetti();
    composer.showModal();
    if (result.hidden) editNote();
    else copy.focus({preventScroll: true});
    Guide.welcome(0);
  }
  select(".make").addEventListener("click", () => {
    if (/^#(once|chat|mine)=/.test(location.hash) || card.hidden) {
      location.assign(location.pathname + "#create");
    } else openComposer();
  });
  composer.addEventListener("close", () => {
    if (!composer.open) pass.value = "";
    if (!composer.open && composingInvite && !previewing) {
      composingInvite = false;
      select("#invite-profile").hidden = true;
      if (location.hash === "#app" && !select("#library-dialog").open && !select("#gate").open)
        select("#library").click();
    }
    if (!composer.open && location.hash === "#create") history.replaceState(null, "", location.pathname + location.search);
  });
  select(".close").addEventListener("click", () => composer.close());
  composer.addEventListener("click", event => {
    if (event.target === composer) composer.close();
  });
  select("#edit").addEventListener("click", editNote);

  for (const field of [recipient, message]) {
    field.addEventListener("input", () => field.setCustomValidity(""));
  }
  message.addEventListener("input", () => {
    select("#counter").textContent = message.value.length + " / " + message.maxLength;
  });

  form.addEventListener("submit",async event => {
    event.preventDefault();
    if (creatingLink) return;
    if (mode === "chat" && !Rooms.signedIn()) {
      Rooms.requireAccount(() => form.requestSubmit());
      return;
    }
    const name = recipient.value.trim();
    const text = message.value.trim();
    const from = sender.value.trim();
    const code = mode === "chat" ? pass.value.trim() : "";
    recipient.setCustomValidity(name ? "" : "Add a name or nickname.");
    message.setCustomValidity(text ? "" : "Write a message for them.");
    pass.setCustomValidity(mode === "chat" && code.length < 8 ? "Choose at least 8 characters." : "");
    if (!form.reportValidity()) return;
    const note = {name,text,from};
    const fields = [...form.elements].filter(el => !el.disabled);
    creatingLink = true;
    fields.forEach(el => el.disabled = true);
    formStatus.textContent = mode === "letter" ? "" : "Sealing your letter…";
    try {
      const secured = mode !== "letter";
      const links = secured ? await Rooms.create(note,mode === "once" || vanish.checked,code)
        : {url:makeLink(name,text,from)};
      pass.value = "";
      previewNote = note;
      link.value = links.url;
      select("#return-link").hidden = !links.mine;
      myChat = links.mine || "";
      select("#visit-mine").onclick = () => Rooms.goToChat(new URL(myChat).hash,true,false,name,name);
      select("#preview").href = secured ? "#preview" : link.value;
      select("#recipient-name").textContent = name;
      heading.textContent = "Ready to send!";
      feedback.textContent = "";
      copy.querySelector("span").textContent = "Copy link";
      share.hidden = !navigator.share || (navigator.canShare && !navigator.canShare({url: link.value}));
      privacy.textContent = links.mine ? "Only the first other account with the link and code can join." :
        secured ? "Previewing here won’t use up their one opening." : initialPrivacy;
      form.hidden = true;
      result.hidden = false;
      composer.scrollTop = 0;
      copy.focus({preventScroll:true});
      formStatus.textContent = "";
    } catch (err) {
      formStatus.textContent = err.message || "Couldn’t create a link. Please try again.";
    } finally {
      fields.forEach(el => el.disabled = false);
      creatingLink = false;
    }
  });

  select("#preview").addEventListener("click",event => {
    if (mode === "letter") return;
    event.preventDefault();
    previewing = true;
    composer.close();
    select(".utilities").hidden = true;
    select("#back").hidden = false;
    select(".invalid").hidden = true;
    display(previewNote);
    button.focus();
  });
  select("#back").onclick = () => {
    stopConfetti();
    previewing = false;
    select("#back").hidden = true;
    select(".utilities").hidden = false;
    select("#announcement").textContent = "";
    display({name:"",text:defaultMessage});
    openComposer();
  };
  link.addEventListener("click", () => link.select());
  copy.addEventListener("click", async () => {
    const url = link.value;
    try {
      await navigator.clipboard.writeText(url);
      if (url !== link.value) return;
      copy.querySelector("span").textContent = "Copied!";
      feedback.textContent = "Your link is ready to paste.";
    } catch {
      link.focus();
      link.select();
      link.setSelectionRange(0, link.value.length);
      feedback.textContent = "The full link is selected. Use Copy on your device.";
    }
  });
  share.addEventListener("click", async () => {
    try {
      await navigator.share({title: "For you 💌", url: link.value});
    } catch (error) {
      if (error.name !== "AbortError") feedback.textContent = "Use Copy link to share your letter.";
    }
  });

  async function start() {
    await Rooms.restoreMobile();
    button.disabled = false;
    Rooms.connect(display,username => {
      composingInvite = true;
      form.reset();
      for (const field of [recipient,sender,message,pass]) field.setCustomValidity("");
      message.dispatchEvent(new Event("input"));
      link.value = myChat = "";
      previewing = false;
      previewNote = null;
      select("#invite-profile").hidden = false;
      select("#invite-profile").textContent = "Creating an invitation as " + username;
      changeMode("chat");
      result.hidden = true;
      openComposer();
    });
    if (Rooms.startOnPhone) Rooms.startApp();
    else showLetter();
  }
  start();
})();
