"use strict";

(() => {
  const select = selector => document.querySelector(selector);
  const composer = select("#composer");
  const form = select("#compose");
  const recipient = select("#recipient");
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
  function makeLink(name, text) {
    const bytes = new TextEncoder().encode(JSON.stringify([name, text]));
    const payload = btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    return location.href.split(/[?#]/)[0] + prefix + payload;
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
      if (!Array.isArray(data) || data.length !== 2) return null;
      const [name, text] = data;
      if (typeof name !== "string" || typeof text !== "string" ||
          !name.trim() || !text.trim() || /[\n\r]/.test(name) ||
          name.length > recipient.maxLength || text.length > message.maxLength) return null;
      return {name, text};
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

  function showLetter() {
    const creating = location.hash === "#create";
    const note = unpack(creating ? "" : location.hash);
    stopConfetti();
    if (composer.open) composer.close();
    card.classList.remove("open", "gift");
    card.hidden = !note;
    select(".invalid").hidden = !!note;
    select("#announcement").textContent = "";
    select("#title").textContent = !note ? "Incomplete link" : "For " + (note.name || "you");
    if (!note) return;
    card.classList.toggle("gift", !!note.name);
    button.querySelector(".label").textContent = "Click me";
    button.setAttribute("aria-label", note.name ? "Click me — a letter for " + note.name : "Click me");
    select(".dedication").hidden = !note.name;
    select("#name").textContent = note.name;
    greeting.textContent = note.text;
    greeting.classList.toggle("short", note.text.length <= 72);
    letter.classList.toggle("long", note.text.length > 120 || note.text.split("\n").length > 5);
    fitAddress(note.name || "you");
    if (creating) openComposer();
  }

  document.fonts.ready.then(() => {
    if (!card.hidden) fitAddress(select("#name").textContent || "you");
  });
  window.addEventListener("hashchange", showLetter);

  function editNote() {
    heading.textContent = "Make it yours";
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
  }
  select(".make").addEventListener("click", openComposer);
  composer.addEventListener("close", () => {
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

  form.addEventListener("submit", event => {
    event.preventDefault();
    const name = recipient.value.trim();
    const text = message.value.trim();
    recipient.setCustomValidity(name ? "" : "Add a name or nickname.");
    message.setCustomValidity(text ? "" : "Write a message for them.");
    if (!form.reportValidity()) return;

    link.value = makeLink(name, text);
    select("#preview").href = link.value;
    select("#recipient-name").textContent = name;
    heading.textContent = "Ready to send!";
    feedback.textContent = "";
    copy.querySelector("span").textContent = "Copy link";
    share.hidden = !navigator.share || (navigator.canShare && !navigator.canShare({url: link.value}));
    form.hidden = true;
    result.hidden = false;
    composer.scrollTop = 0;
    copy.focus({preventScroll: true});
  });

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

  showLetter();
})();