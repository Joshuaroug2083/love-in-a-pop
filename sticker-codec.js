"use strict";

// All frames are independent full-canvas WebPs. Wrap the browser's VP8/VP8L
// output in a looping WebP container, preserving the alpha plane on each frame.
const StickerCodec = (() => {
  const tag = name => new TextEncoder().encode(name);
  const integer = (value,n) => Uint8Array.from({length:n},(_,i)=>value >>> (8*i));
  const part = (name,data) => new Blob([tag(name),integer(data.size,4),data,integer(0,data.size%2)]);
  function picture(canvas,quality) {
    return new Promise((resolve,reject) => canvas.toBlob(blob=>{
      if (blob?.type==="image/webp") resolve(blob);
      else reject(Error("Use a recent Chrome, Edge or Android WebView to create stickers."));
    },"image/webp",quality));
  }
  async function frame(blob,delay) {
    const data = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(data.buffer);
    const parts = [new Uint8Array(6),integer(511,3),integer(511,3),integer(delay,3),integer(2,1)];
    for (let i=12; i+8<=data.length;) {
      const type = String.fromCharCode(...data.subarray(i,i+4));
      const size = view.getUint32(i+4,true);
      const next = i+8+size+size%2;
      if (["ALPH","VP8 ","VP8L"].includes(type)) parts.push(data.subarray(i,next));
      i = next;
    }
    if (parts.length===5) throw Error("This frame couldn’t be encoded.");
    return part("ANMF",new Blob(parts));
  }
  function animation(frames) {
    const webp = new Blob([tag("WEBP"),part("VP8X",new Blob([integer(18,4),integer(511,3),integer(511,3)])),
      part("ANIM",new Blob([new Uint8Array(6)])),...frames]);
    return new Blob([tag("RIFF"),integer(webp.size,4),webp],{type:"image/webp"});
  }
  async function make(canvas,draw,ms,progress=()=>{}) {
    for (const [rate,quality] of [[10,.82],[8,.59],[6,.37],[4,.19],[3,.08]]) {
      if (!ms) {
        await draw(0);
        const still = await picture(canvas,quality);
        if (still.size<=100000) return still;
      } else {
        const count = Math.max(2,Math.round(ms*rate/1000));
        const frames = [];
        let bytes = 44;
        for (let i=0;i<count;i++) {
          progress(i/count);
          await draw(i/count);
          const item = await frame(await picture(canvas,quality),Math.max(10,Math.round(ms/count)));
          frames.push(item);
          bytes += item.size;
          if (bytes>500000) break;
        }
        if (frames.length===count && bytes<=500000) return animation(frames);
      }
    }
    throw Error("Too much detail to fit. Try a simpler image or shorter clip.");
  }
  async function source(file) {
    if (!file || file.size>30000000 || !file.size) throw Error("Choose a photo, GIF or video up to 30 MB.");
    const url = URL.createObjectURL(file);
    let video, decoder, image;
    const close = () => {
      decoder?.close();
      if (video) { video.removeAttribute("src"); video.load(); }
      URL.revokeObjectURL(url);
    };
    try {
      if (file.type.startsWith("video/")) {
        video = document.createElement("video");
        video.muted = video.playsInline = true;
        video.preload = "auto";
        await new Promise((ok,no)=>{
          video.onloadeddata=ok;
          video.onerror=()=>no(Error("Try an MP4 or a WebM clip."));
          video.src=url;
        });
        if (!isFinite(video.duration)) {
          // Some recordings omit duration. Seek to the end to read it.
          await seek(1e7);
        }
        if (!video.videoWidth || !isFinite(video.duration) || video.duration<.08) throw Error("Use a video with a known length.");
        function seek(time) {
          return new Promise((ok,no)=>{
            if (Math.abs(video.currentTime-time)<.0005 && video.readyState>=2) return ok();
            const timer=setTimeout(()=>no(Error("Couldn’t read this clip. Try another video.")),8000);
            video.onseeked=()=>{ clearTimeout(timer); ok(); };
            video.currentTime=time;
          });
        }
        return {close,duration:video.duration,async paint(t,draw) {
          await seek(Math.min(t,video.duration-.025));
          draw(video,video.videoWidth,video.videoHeight);
        }};
      }
      if (!/^image\/(webp|png|jpeg|gif|avif)$/i.test(file.type)) throw Error("Choose a JPG, PNG, WebP, GIF or video.");
      if (file.type==="image/gif" || file.type==="image/webp") {
        if (window.ImageDecoder && await ImageDecoder.isTypeSupported(file.type)) {
          decoder = new ImageDecoder({type:file.type,data:await file.arrayBuffer(),preferAnimation:true});
          await decoder.tracks.ready;
          const count = decoder.tracks.selectedTrack.frameCount;
          if (count>1) {
            let end=0;
            const times=[];
            for (let i=0;i<Math.min(count,180) && end<3;i++) {
              const {image:frame}=await decoder.decode({frameIndex:i});
              end+=Math.max(.02,(frame.duration||100000)/1e6);
              times.push(end);
              frame.close();
            }
            return {close,duration:end,async paint(t,draw) {
              const i=times.findIndex(stop=>stop>t);
              const {image:frame}=await decoder.decode({frameIndex:i<0?times.length-1:i});
              try { draw(frame,frame.displayWidth,frame.displayHeight); } finally { frame.close(); }
            }};
          }
        } else if (file.type==="image/gif") throw Error("This browser can send GIFs with the photo button. Use Chrome or Edge to edit them.");
      }
      image=new Image();
      image.src=url;
      await image.decode();
      return {close,duration:0,paint:(_,draw)=>draw(image,image.naturalWidth,image.naturalHeight)};
    } catch (err) { close(); throw err; }
  }
  return {make,source};
})();
