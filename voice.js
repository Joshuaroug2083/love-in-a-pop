"use strict";

// A small peak envelope travels in the encrypted message. The actual recording
// is downloaded only on play, even in a long thread of voice notes.
const Voice = (() => {
  const clock = seconds => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2,"0");
  const label = (button,text) => {
    button.title = text;
    button.setAttribute("aria-label",text);
  };
  function draw(canvas,peaks,progress = 0) {
    const ctx = canvas.getContext("2d");
    const {width,height} = canvas;
    ctx.clearRect(0,0,width,height);
    const count = Math.max(16,Math.min(60,Math.floor(canvas.clientWidth / 4)));
    const step = width / count;
    ctx.lineCap = "round";
    ctx.lineWidth = step * .56;
    for (let i=0;i<count;i++) {
      const x = (i+.5)*step;
      const peak = peaks[Math.floor(i*peaks.length/count)] || 0;
      const h = Math.min(height*.39,Math.max(0,peak / 100) * height*.39);
      ctx.strokeStyle = i/count < progress ? "#c91953" : "#bb8399";
      ctx.beginPath();
      ctx.moveTo(x,height/2-h);
      ctx.lineTo(x,height/2+h+.5);
      ctx.stroke();
    }
  }

  function player(detail,source,failed) {
    const node = document.querySelector("#voice-controls").content.firstElementChild.cloneNode(true);
    const wave = node.querySelector("canvas"), seek = node.querySelector("input");
    const play = node.querySelector(".voice-play"), speed = node.querySelector(".voice-speed");
    const time = node.querySelector(".voice-time");
    const peaks = Array.isArray(detail?.peaks) ? detail.peaks.slice(0,60).map(Number) : [];
    const duration = Math.max(0,Math.min(61,Number(detail?.seconds) || 0));
    let audio, rate = 1, position = 0;
    function update() {
      const length = Number.isFinite(audio?.duration) ? audio.duration : duration;
      const at = audio?.ended ? 0 : audio?.currentTime || 0;
      const fraction = audio ? (length ? at/length : 0) : position;
      const playing = audio && !audio.paused;
      node.classList.toggle("playing",!!playing);
      label(play,playing ? "Pause voice note" : "Play voice note");
      seek.disabled = !length;
      seek.value = Math.round(fraction*1000);
      time.textContent = length ? clock(fraction ? length*fraction : Math.ceil(length)) : "Voice note";
      seek.setAttribute("aria-valuetext",clock(fraction*length)+" of "+clock(Math.ceil(length)));
      draw(wave,peaks,fraction);
    }
    function attach(media) {
      audio = media;
      audio.hidden = true;
      audio.controls = false;
      audio.playbackRate = rate;
      for (const event of ["timeupdate","durationchange","pause","play","ended","seeked"])
        audio.addEventListener(event,update);
      audio.onloadedmetadata = () => {
        if (position && duration) audio.currentTime = position*duration;
        update();
      };
      audio.onplay = () => {
        for (const other of document.querySelectorAll("audio,video")) if (other !== audio) other.pause();
      };
      node.append(audio);
    }
    if (typeof source !== "function") attach(source);
    play.onclick = async () => {
      if (audio && !audio.paused) return audio.pause();
      play.disabled = true;
      try {
        if (!audio) {
          time.textContent = "Loading…";
          const media = await source();
          if (!media) return;
          attach(media);
        }
        if (audio.ended) { position = 0; audio.currentTime = 0; }
        await audio.play();
      } catch (err) {
        if (node.isConnected && err.name !== "AbortError") failed(err);
      } finally { play.disabled = false; update(); }
    };
    seek.oninput = () => {
      position = Number(seek.value)/1000;
      if (audio) audio.currentTime = position*(Number.isFinite(audio.duration) ? audio.duration : duration);
      update();
    };
    speed.onclick = () => {
      rate = rate === 2 ? 1 : rate+.5;
      if (audio) audio.playbackRate = rate;
      speed.textContent = rate+"×";
      label(speed,"Playback speed "+rate+"×");
    };
    requestAnimationFrame(update);
    return node;
  }

  function setup({button,status,change,ready,discard,signal}) {
    const meter = document.querySelector("#voice-meter");
    const wave = meter.querySelector("canvas"), counter = meter.querySelector("#voice-clock");
    const pause = document.querySelector("#pause-voice");
    let current, press, ignoreClick = false;
    function stopTracks(job) {
      clearInterval(job.timer);
      job.stream?.getTracks().forEach(track=>track.stop());
      job.context?.close().catch(()=>{});
      signal("");
    }
    function release() {
      clearTimeout(press?.timer);
      press = null;
    }
    function reset() {
      release();
      const job = current;
      current = null;
      meter.hidden = true;
      if (!job) return;
      const capture = job.capture;
      if (capture) {
        capture.onstop = capture.onerror = null;
        if (capture.state !== "inactive") capture.stop();
      }
      stopTracks(job);
    }
    function elapsed(job) {
      return job.elapsed + (job.capture.state === "recording" ? performance.now()-job.start : 0);
    }
    function stop(send = false) {
      const job = current;
      release();
      if (!job) return;
      if (!job.capture) {
        // The first hold may end while Android asks for permission.
        status.textContent = "Allow the microphone, then tap the arrow when you’re done.";
        return;
      }
      if (job.capture.state === "inactive") return;
      job.elapsed = elapsed(job);
      job.send = send && job.elapsed >= 350;
      try { job.capture.stop(); }
      catch (err) { fail(job,err); }
    }
    function fail(job,err) {
      if (job !== current) return;
      discard();
      status.textContent = err.name === "NotAllowedError" ? (document.body.classList.contains("phone")
        ? "Allow Microphone in Android Settings → Apps → Love in a Pop → Permissions. Then tap the mic again."
        : "Allow microphone access in this site’s permissions and try again.") :
        err.name === "NotReadableError" ? "The microphone is busy. Close any call or other recorder and try again." :
        err.message || "Couldn’t record. Try again.";
    }
    function hint() {
      status.textContent = press?.held ? "← Slide to cancel · ↑ Lock · Release to send" :
        current.capture.state === "paused" ? "Paused · Resume or tap the square to preview" :
        "Recording · Tap the square to preview";
    }
    function tick(job) {
      if (current !== job || job.capture.state !== "recording") return;
      const ms = elapsed(job);
      counter.textContent = clock(ms/1000);
      if (job.analyser) {
        job.analyser.getByteTimeDomainData(job.samples);
        let peak = 0;
        for (const value of job.samples) peak = Math.max(peak,Math.abs(value-128));
        job.peaks.push(Math.round(Math.sqrt(peak/128)*100));
        draw(wave,job.peaks.slice(-52),1);
      }
      if (ms >= 60000) stop();
    }
    async function start() {
      if (current || button.disabled) return;
      const job = current = {elapsed:0,peaks:[],chunks:[]};
      change(true);
      status.textContent = "Opening microphone…";
      try {
        if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia)
          throw Error("This device can’t record voice notes.");
        for (const media of document.querySelectorAll("audio,video")) media.pause();
        const stream = await navigator.mediaDevices.getUserMedia({audio:true});
        if (current !== job) return stream.getTracks().forEach(track=>track.stop());
        if (document.hidden) { stream.getTracks().forEach(track=>track.stop()); return discard(); }
        job.stream = stream;
        // Some WebViews reject the preferred bitrate or codec at start.
        let capture, mimeType;
        for (const options of [{mimeType:"audio/webm;codecs=opus",audioBitsPerSecond:32000},
            {mimeType:"audio/webm"},{mimeType:"audio/mp4"},{mimeType:"audio/ogg;codecs=opus"},{}]) {
          try {
            capture = new MediaRecorder(stream,options);
            capture.start();
            mimeType = capture.mimeType || options.mimeType;
            break;
          } catch { capture = null; }
        }
        if (!capture) throw Error("Couldn’t start recording. Update Android System WebView or try another browser.");
        job.capture = capture;
        try {
          const ctx = job.context = new AudioContext();
          ctx.resume().catch(()=>{});
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          ctx.createMediaStreamSource(stream).connect(analyser);
          job.samples = new Uint8Array(analyser.fftSize);
          job.analyser = analyser;
        } catch { /* Recording still works without a Web Audio meter. */ }
        capture.ondataavailable = e => { if (e.data.size) job.chunks.push(e.data); };
        capture.onerror = () => fail(job,Error("Recording stopped. Please try again."));
        capture.onstop = () => {
          if (job !== current) return;
          const seconds = Math.min(60,Math.max(.1,job.elapsed/1000));
          const peaks = [];
          for (let i=0;i<52 && job.peaks.length;i++) {
            const from = Math.floor(i*job.peaks.length/52);
            const to = Math.ceil((i+1)*job.peaks.length/52);
            peaks.push(Math.max(...job.peaks.slice(from,to)));
          }
          const type = (job.chunks[0]?.type || mimeType || "").split(";")[0].toLowerCase();
          if (!job.chunks.length) return fail(job,Error("Nothing was recorded. Wait for the timer, then speak and tap Send."));
          if (!["audio/webm","audio/mp4","audio/ogg"].includes(type)) return fail(job,Error("This recording format isn’t supported. Try updating your browser."));
          const blob = new Blob(job.chunks,{type});
          reset();
          ready(blob,{seconds,peaks},job.send);
        };
        meter.hidden = false;
        meter.classList.remove("paused");
        pause.disabled = typeof capture.pause !== "function";
        label(pause,"Pause recording");
        job.start = performance.now();
        signal("recording");
        hint();
        tick(job);
        job.timer = setInterval(()=>tick(job),64);
      } catch (err) { fail(job,err); }
    }
    pause.onclick = () => {
      const job = current;
      if (!job?.capture || job.capture.state === "inactive") return;
      const pausing = job.capture.state === "recording";
      try {
        if (pausing) {
          job.elapsed = elapsed(job);
          job.capture.pause();
        } else {
          job.start = performance.now();
          job.capture.resume();
        }
        for (const track of job.stream.getAudioTracks()) track.enabled = !pausing;
        signal(pausing ? "" : "recording");
        meter.classList.toggle("paused",pausing);
        label(pause,pausing ? "Resume recording" : "Pause recording");
        hint();
      } catch (err) { fail(job,err); }
    };
    button.oncontextmenu = e=>e.preventDefault();
    button.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      ignoreClick = false;
      if (current || button.disabled) return;
      try { button.setPointerCapture(e.pointerId); } catch { return; }
      press = {id:e.pointerId,x:e.clientX,y:e.clientY};
      press.timer = setTimeout(()=>{
        if (!press) return;
        press.held = ignoreClick = true;
        start();
      },260);
    };
    button.onpointermove = e => {
      if (press?.id !== e.pointerId) return;
      if (press.x-e.clientX > 62) {
        ignoreClick = true;
        discard();
        status.textContent = "Recording cancelled.";
      } else if (press.held && press.y-e.clientY > 60) {
        release();
        if (current?.capture) hint();
      }
    };
    button.onpointerup = e => {
      if (press?.id !== e.pointerId) return;
      if (press.held && press.x-e.clientX > 62) discard();
      else if (press.held) stop(true);
      else release();
    };
    button.onpointercancel = button.onlostpointercapture = e => {
      if (press?.id === e.pointerId) {
        ignoreClick = true;
        release();
        if (current?.capture) hint();
      }
    };
    button.onclick = e => {
      if (ignoreClick && e.detail) return;
      if (current) stop();
      else start();
    };
    document.addEventListener("visibilitychange",()=>{
      if (document.hidden && current?.capture) stop();
    });
    return {reset,stop};
  }
  return {setup,player};
})();
