"use strict";

// The read-aloud button only reads these instructions. It never takes words
// from a message, password, invitation or other user input.
const Guide = (() => {
  const topics = [
    ["Make a letter", "Write a little note", [
      "Tap Make your own. Choose Letter if they can read it again, or Open once for a single look.",
      "Type their name and your message. Leave your name blank for a surprise.",
      "Tap Create link. Preview letter lets you see it without using their turn."
    ]],
    ["Share a link", "Send the link", [
      "Tap Copy link. This saves the link so you can paste it. Nothing has been sent yet.",
      "Open WhatsApp or Messages. Pick the right person. Hold the typing box, tap Paste, then Send.",
      "For a chat, tell them the shared code separately. Always keep your account password to yourself."
    ]],
    ["Start a chat", "Invite one person", [
      "Choose Chat. Make up a secret phrase together, at least eight characters long.",
      "Tap Create link. Sign in, or tap Create account. Pick a username and a private password you can remember.",
      "Send them the link. Only one other account can join. You can return through My chats."
    ]],
    ["Join a chat", "Got an invite?", [
      "Open the link from your friend. You’ll need your own account and the code you both agreed on.",
      "Create your account, or tap Sign in if you have one. Keep your password to yourself.",
      "Type the shared code you agreed on. Read your letter and tap Open chat."
    ]],
    ["Media & voice", "Talk together", [
      "Tap the picture to pick a photo or a video up to 30 MB. Add a caption if you like. Tap the pink arrow to send.",
      "Hold the microphone to talk. Let go to send, slide left to cancel, or slide up to keep recording hands free.",
      "You can also tap the microphone once to start. Record for up to a minute. Tap pause to take a break, then resume.",
      "Tap the square to stop and listen. Tap the trash can to delete it or the arrow to send it. Tap the speed button to play a voice note faster."
    ]],
    ["View once", "Make it disappear", [
      "Tap the little timer beside your message. Pick View once and choose how many seconds.",
      "Send your message. Their timer starts when they open it. It then disappears for both of you.",
      "Your name stays hidden, but there are only two of you. They could still guess or take a screenshot."
    ]],
    ["Return or end", "Come back later", [
      "In My chats, tap a name and enter that person’s shared code once. You can switch back to any chat you’ve unlocked while the app is open.",
      "Tap the padlock in a chat or Lock all in My chats before you leave. Closing the app or refreshing the page also locks every chat.",
      "In My chats, set up password recovery. If Email is available, verify your address. You can also save a private recovery key. Tap Forgot password if you need to get back in.",
      "Tap the back arrow to see all your chats. Search for a name, or tap Unread to see who sent you a message.",
      "Want to talk to someone else? Tap New chat. Use the same account and send a fresh link. Share the new code separately. Got a link? Tap Join with a link and paste it.",
      "Waiting to join means they haven’t unlocked your invite yet. You can already send messages. Joined means they got in.",
      "Look for their name in My chats. If they left their name blank, choose Anonymous. Open an older Private invitation once to refresh its name.",
      "The chat with the newest message comes first. The pink number beside each name tells you how many messages you haven’t read.",
      "Tap the three dots at the top, then Chat settings. Change the name they see or choose Anonymous. Give them a nickname that only you can see. Tap Save changes.",
      "Remember your sign-in to start the app with just your shared code. To change it, agree on a new one, then tap the three dots at the top and choose Change code.",
      "Need space? Tap the three dots at the top and choose Storage. Pick the files, tap Remove selected, then confirm. They disappear for both of you.",
      "End chat closes it for both of you. Chats also close after thirty days without a new message."
    ]],
    ["Live chat", "Talk in real time", [
      "Online means the other person has this chat on screen. You can see when they type or record a voice note.",
      "One tick means sent. Two ticks mean delivered. Two pink ticks mean read. A view-once message disappears when opened.",
      "Swipe right or tap the curved arrow to reply. Tap the three dots to copy a message or caption. You can also edit or delete your own messages. Tap an underlined link to open it.",
      "Tap the smiley face for emojis and stickers. Pick emojis and tap the pink send arrow. Tap My stickers to make one from a photo or a video. Tap GIFs for moving pictures.",
      "Tap the three dots at the top, then Chat settings. Choose a message notification sound and tap Preview to hear it. Pick Silent for quiet messages.",
      "You’ll hear soft taps when they type. You can preview a different typing sound or turn it off in the same place.",
      "On your own device, keep Remember my sign-in checked to come back with just your shared code. Sign out on a shared device."
    ]]
  ];
  const dialog = document.querySelector("#guide");
  const pick = dialog.querySelector("#topic");
  const steps = dialog.querySelector("#steps");
  const listen = dialog.querySelector("#listen");
  const voiceError = dialog.querySelector("#voice-error");
  const next = dialog.querySelector("#forward");
  const prev = dialog.querySelector("#previous");
  const finish = dialog.querySelector("#finish");
  const key = "love-in-a-pop.guide.v1";
  const synth = window.speechSynthesis;
  let page = 0;
  let memory = false;
  let current = null;
  let playing = null;

  function seen() {
    try { return memory || localStorage.getItem(key) === "yes"; }
    catch { return memory; }
  }
  function mark() {
    memory = true;
    try { localStorage.setItem(key,"yes"); } catch { /* Private browsing */ }
    if (window.LoveDevice?.platform === "windows" && !window.LoveDevice.guideSeen) {
      window.LoveDevice.postMessage(JSON.stringify({op:"guide"}));
    }
  }

  function stopSpeaking() {
    const running = current;
    current = null;
    if (running) synth.cancel();
    if (playing) {
      playing.pause();
      playing.onended = playing.onerror = null;
      playing.removeAttribute("src");
      playing.load();
      playing = null;
    }
    listen.setAttribute("aria-pressed","false");
    listen.querySelector("span").textContent = "Listen";
  }

  function narrate() {
    voiceError.textContent = "";
    if (![0,2].includes(page)) return speak();
    const clip = new Audio("narration/" + (page + 1) + ".mp3");
    playing = clip;
    listen.setAttribute("aria-pressed","true");
    listen.querySelector("span").textContent = "Stop voice";
    clip.onended = () => {
      if (playing !== clip) return;
      stopSpeaking();
    };
    const unavailable = () => {
      if (playing !== clip) return;
      stopSpeaking();
      speak();
    };
    clip.onerror = unavailable;
    clip.play().catch(unavailable);
  }

  // Retain the local read-aloud option if a recording cannot load.
  function speak(extra) {
    voiceError.textContent = "";
    const unavailable = "There’s no voice available here. You can still read each step above.";
    if (!synth || !window.SpeechSynthesisUtterance) {
      voiceError.textContent = unavailable;
      return;
    }
    const [,heading,lines] = topics[page];
    const voices = synth.getVoices().filter(v => /^en[-_]/i.test(v.lang));
    const voice = voices.find(v => v.localService && v.default) || voices.find(v => v.localService) || voices[0];
    const queue = extra || [heading + ".", ...lines];
    function readLine() {
      if (!dialog.open || !queue.length) return stopSpeaking();
      const utterance = new SpeechSynthesisUtterance(queue.shift());
      current = utterance;
      utterance.rate = .93;
      utterance.lang = voice?.lang || "en-US";
      if (voice) utterance.voice = voice;
      utterance.onend = () => {
        if (utterance !== current) return;
        current = null;
        readLine();
      };
      utterance.onerror = () => {
        if (current !== utterance) return;
        stopSpeaking();
        voiceError.textContent = unavailable;
      };
      synth.speak(utterance);
    }
    listen.setAttribute("aria-pressed","true");
    listen.querySelector("span").textContent = "Stop voice";
    readLine();
  }

  function show(index) {
    const keepReading = !!(current || playing);
    stopSpeaking();
    voiceError.textContent = "";
    page = index;
    pick.selectedIndex = page;
    const [,heading,lines] = topics[page];
    dialog.querySelector("h2").textContent = heading;
    steps.replaceChildren(...lines.map(text => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
    prev.disabled = page === 0;
    next.textContent = page === topics.length - 1 ? "Done" : "Next";
    finish.textContent = "Close guide";
    dialog.scrollTop = 0;
    if (keepReading) narrate();
  }

  topics.forEach(([label],i) => pick.add(new Option((i+1) + ". " + label,String(i))));
  pick.onchange = () => show(pick.selectedIndex);
  next.onclick = () => page === topics.length - 1 ? dialog.close() : show(page + 1);
  prev.onclick = () => show(page - 1);
  listen.onclick = () => (current || playing) ? stopSpeaking() : narrate();
  finish.onclick = dialog.querySelector("#skip").onclick = () => dialog.close();
  dialog.addEventListener("close",stopSpeaking);
  window.addEventListener("pagehide",stopSpeaking);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopSpeaking(); });

  function open(index) {
    if (dialog.open) return;
    mark();
    show(index);
    dialog.showModal();
    pick.focus({preventScroll:true});
  }
  for (const button of document.querySelectorAll("[data-guide]")) {
    button.addEventListener("click",() => {
      const sharing = button.closest("#composer") && !document.querySelector("#ready").hidden;
      const timed = button.closest("#thread") && document.querySelector("#lifetime").value !== "0";
      open(sharing ? 1 : timed ? 5 : Number(button.dataset.guide));
    });
  }
  return {seen,mark,welcome(index) { if (!seen()) open(index); }};
})();
