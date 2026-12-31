"use strict";

function createStudio({profile,wrap,unwrap,send,android,device,encode}) {
  const $ = id => document.getElementById(id);
  const dialog=$("studio"), home=$("studio-home"), editor=$("studio-edit"), grid=$("my-stickers");
  const status=$("studio-status"), tip=$("studio-tip"), pick=$("sticker-file"), manage=$("manage-stickers");
  const canvas=$("sticker-canvas"), ctx=canvas.getContext("2d"), shape=$("cutout"), zoom=$("zoom-sticker");
  const text=$("sticker-text"), offset=$("clip-start"), duration=$("clip-duration"), save=$("save-sticker");
  let owner, source, gifs, managing, x, y, drag, generation=0, playing=0, rendering, busy=false;
  const chosen=new Set(), urls=[];
  const stillLimit=100000, animationLimit=500000;
  const current = gen => dialog.open && generation===gen && owner===profile();
  const clean = () => {
    generation++;
    clearTimeout(playing);
    source?.close();
    source=null;
    chosen.clear();
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    grid.replaceChildren();
    ctx.clearRect(0,0,512,512);
    text.value=pick.value=status.textContent="";
    drag=null;
  };
  dialog.querySelector(".close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{ if (!dialog.open) { clean(); owner=null; $("pack-name").value="Love in a Pop"; } });
  function store(mode,operation) {
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open("love-in-a-pop.stickers",1);
      open.onupgradeneeded=()=>open.result.createObjectStore("library");
      open.onerror=open.onblocked=()=>reject(Error("Sticker storage is unavailable."));
      open.onsuccess=()=>{
        const db=open.result;
        try {
          const tx=db.transaction("library",mode);
          const req=operation(tx.objectStore("library"));
          tx.oncomplete=()=>resolve(req?.result);
          tx.onabort=()=>reject(Error("Couldn’t update stickers. Check your free space."));
        } catch (error) { reject(error); }
        finally { db.close(); }
      };
    });
  }
  async function keep(blob,animated,who=profile()) {
    if (!who || blob.type!=="image/webp" || blob.size>(animated?animationLimit:stillLimit)) throw Error("Can’t save this sticker.");
    const raw=await blob.arrayBuffer();
    const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",raw));
    const id=who.id+"/"+encode(digest);
    const box=await wrap(who,id,raw);
    if (who!==profile()) return;
    await store("readwrite",s=>s.put({id,box,animated,at:Date.now()},id));
  }
  function clearSelection() {
    chosen.clear();
    $("pack-tools").hidden=!managing;
    $("pack-name").hidden=$("wa-pack").hidden=!android;
    $("webp-save").hidden=android;
    manage.textContent=managing?"Back":"Manage";
    $("new-sticker").textContent=gifs?"＋ GIF or video":"＋ Make sticker";
    for (const el of grid.children) el.setAttribute("aria-pressed","false");
    selection();
  }
  function selection() {
    const count=chosen.size;
    $("delete-sticker").disabled=!count;
    $("webp-save").disabled=count!==1;
    $("wa-pack").disabled=count<3 || count>30;
    tip.textContent=managing?(android ? count+" selected · Pick 3–30 still stickers or 3–30 moving ones." :
      "Select one to download. To add a pack directly to WhatsApp, use the Android app.") :
      gifs?"Tap to preview in chat. Add a GIF or turn a video into a silent loop." :
      "Make stickers from photos, GIFs or videos. Saved on this device for your account.";
  }
  function showItem(item) {
    const button=document.createElement("button"), img=new Image();
    button.type="button";
    button.setAttribute("aria-pressed","false");
    img.src=URL.createObjectURL(item.blob);
    urls.push(img.src);
    img.alt=item.title || (item.animated?"Animated sticker":"Sticker");
    button.append(img);
    if (item.animated) {
      const label=document.createElement("span");
      label.textContent="▶";
      button.append(label);
    }
    button.onclick=()=>{
      status.textContent="";
      if (!managing) {
        dialog.close();
        send(item.blob,item.animated);
      } else {
        if (chosen.has(item)) chosen.delete(item);
        else if (android && chosen.size && [...chosen][0].animated!==item.animated) {
          status.textContent="WhatsApp keeps animated and still stickers in separate packs.";
          return;
        } else chosen.add(item);
        button.setAttribute("aria-pressed",String(chosen.has(item)));
        selection();
      }
    };
    grid.append(button);
  }
  function label(c,words,baseline) {
    if (!words.trim()) return;
    c.font="bold 60px Fredoka, sans-serif";
    c.textAlign="center";
    c.lineJoin="round";
    c.lineWidth=17;
    c.strokeStyle="white";
    c.fillStyle="#ce154b";
    c.strokeText(words,256,baseline,458);
    c.fillText(words,256,baseline,458);
  }
  const reactions=[["💗","Love you"],["😘","Mwah!"],["🥺","Miss you"],["🫶","Us two"],["🤭","Oops!"],["😉","Hey you"]];
  const loops=new Map();
  async function reaction(symbol,title) {
    if (!loops.has(symbol)) {
      const surface=document.createElement("canvas");
      surface.width=surface.height=512;
      const c=surface.getContext("2d");
      const blob=await StickerCodec.make(surface,t=>{
        const phase=Math.sin(2*Math.PI*t);
        c.clearRect(0,0,512,512);
        c.save();
        c.translate(256,216+phase*18);
        c.rotate(phase*.13);
        c.font=(300+phase*18)+"px sans-serif";
        c.textAlign="center";
        c.textBaseline="middle";
        c.fillText(symbol,0,0);
        c.restore();
        label(c,title,462);
      },1000);
      loops.set(symbol,blob);
    }
    return loops.get(symbol);
  }
  async function open(animated=false) {
    clean();
    owner=profile();
    if (!owner) return;
    if (!dialog.open) dialog.showModal();
    const gen=generation, who=owner;
    gifs=animated;
    managing=busy=false;
    home.hidden=false;
    editor.hidden=true;
    $("studio-title").textContent=gifs?"GIFs & loops":"My stickers";
    manage.hidden=gifs;
    manage.disabled=true;
    clearSelection();
    status.textContent="Loading…";
    try {
      const range=IDBKeyRange.bound(who.id+"/",who.id+"/\uffff");
      const entries=await store("readonly",s=>s.getAll(range));
      for (const row of entries.sort((a,b)=>b.at-a.at)) {
        if (gifs&&!row.animated) continue;
        const raw=await unwrap(who,row.id,row.box);
        if (!current(gen)) return;
        showItem({id:row.id,blob:new Blob([raw],{type:"image/webp"}),animated:row.animated});
      }
      if (!current(gen)) return;
      manage.disabled=!entries.length;
      if (gifs) for (const [symbol,title] of reactions) {
        const blob=await reaction(symbol,title);
        if (!current(gen)) return;
        showItem({blob,title,animated:true});
      }
      if (current(gen)) status.textContent="";
    } catch (err) { if (current(gen)) status.textContent=err.message; }
  }
  manage.onclick=()=>{ managing=!managing; status.textContent=""; clearSelection(); };
  $("webp-save").onclick=()=>{
    if (chosen.size!==1) return;
    const link=document.createElement("a");
    link.href=URL.createObjectURL([...chosen][0].blob);
    link.download="Love-in-a-Pop-"+Date.now()+".webp";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  $("delete-sticker").onclick=async()=>{
    if (!chosen.size || !confirm("Remove "+chosen.size+" selected from this device? Sent messages will stay.")) return;
    const items=[...chosen],gen=generation;
    try {
      await store("readwrite",s=>{for(const item of items) s.delete(item.id);});
      if (current(gen)) await open();
    } catch (err) { if (current(gen)) status.textContent=err.message; }
  };
  $("wa-pack").onclick=async()=>{
    if (!android || chosen.size<3 || chosen.size>30 || busy) return;
    const name=$("pack-name").value.trim(), list=[...chosen], gen=generation;
    if (!name) { status.textContent="Name your pack first."; return; }
    if (!confirm("Share these "+list.length+" stickers with WhatsApp? An exported pack stays available to WhatsApp even when this chat is locked.")) return;
    busy=true;
    try {
      const key=crypto.randomUUID().replaceAll("-","");
      for (let i=0;i<list.length;i++) {
        const data=encode(new Uint8Array(await list[i].blob.arrayBuffer()));
        if (!current(gen)) return;
        status.textContent="Preparing "+(i+1)+" of "+list.length+"…";
        const result=await device("pack-item",{key,index:i,data,animated:list[i].animated},12000);
        if (!result.ok) throw Error("Update Love in a Pop to 1.2.6 or later and check your device storage.");
      }
      if (!current(gen)) return;
      const result=await device("pack-open",{key,name,count:list.length,animated:list[0].animated});
      if (!result.ok) throw Error("Install or update WhatsApp, then try again.");
      status.textContent="Confirm the pack in WhatsApp.";
    } catch (err) { if (current(gen)) status.textContent=err.message; }
    finally { busy=false; }
  };
  function paint(img,w,h) {
    ctx.clearRect(0,0,512,512);
    ctx.save();
    const mask=shape.value;
    const scale=480/(mask==="fit"?Math.max(w,h):Math.min(w,h))*Number(zoom.value);
    const dx=Math.min(Math.max(0,(w*scale-480)/2),Math.abs(x))*Math.sign(x);
    const dy=Math.min(Math.max(0,(h*scale-480)/2),Math.abs(y))*Math.sign(y);
    ctx.beginPath();
    if (mask==="heart") {
      ctx.moveTo(256,478);
      ctx.bezierCurveTo(-168,196,68,-87,256,116);
      ctx.bezierCurveTo(444,-87,680,196,256,478);
    } else if (mask==="circle") ctx.arc(256,256,239,0,2*Math.PI);
    else if (ctx.roundRect && mask==="round") ctx.roundRect(16,16,480,480,74);
    else ctx.rect(16,16,480,480);
    ctx.save();
    ctx.clip();
    ctx.drawImage(img,256-w*scale/2+dx,256-h*scale/2+dy,w*scale,h*scale);
    ctx.restore();
    if (mask!=="fit") { ctx.lineWidth=11; ctx.strokeStyle="white"; ctx.stroke(); }
    ctx.restore();
    label(ctx,text.value,459);
  }
  function updateTimes() {
    duration.max=Math.min(3,source.duration-Number(offset.value)).toFixed(2);
    $("clip-time").value=Number(offset.value).toFixed(1)+"s";
    $("clip-length").value=Number(duration.value).toFixed(1)+"s";
  }
  let previewId=0;
  function preview() {
    if (!source || busy) return;
    clearTimeout(playing);
    updateTimes();
    const id=++previewId, currentSource=source, gen=generation, start=performance.now();
    async function next() {
      const valid=()=>current(gen)&&source===currentSource&&id===previewId&&!busy;
      if (!valid()) return;
      try {
        const t=Number(offset.value)+(performance.now()-start)/1000%Number(duration.value);
        rendering=Promise.resolve(currentSource.paint(t,(...args)=>{if(valid())paint(...args);}));
        await rendering;
        if (valid() && currentSource.duration) playing=setTimeout(next,95);
      } catch (err) { if (valid()) status.textContent=err.message; }
    }
    next();
  }
  canvas.onpointerdown=e=>{
    if (busy) return;
    canvas.setPointerCapture(e.pointerId);
    drag={px:e.clientX,py:e.clientY,x,y};
  };
  canvas.onpointermove=e=>{
    if (!drag || busy) return;
    x=drag.x+(e.clientX-drag.px)*512/canvas.clientWidth;
    y=drag.y+(e.clientY-drag.py)*512/canvas.clientHeight;
    preview();
  };
  canvas.onlostpointercapture=()=>drag=null;
  for (const field of [shape,zoom,text,offset,duration]) field.oninput=preview;
  $("new-sticker").onclick=()=>pick.click();
  $("cancel-sticker").onclick=()=>open(gifs);
  async function begin(file) {
    if (!dialog.open) {
      owner=profile();
      if (!owner) return;
      gifs=false;
      dialog.showModal();
    }
    clean();
    const gen=generation;
    status.textContent="Opening…";
    try {
      const loaded=await StickerCodec.source(file);
      if (!current(gen)) return loaded.close();
      source=loaded;
      x=y=0;
      offset.max=String(Math.max(0,source.duration-.1));
      offset.value="0";
      duration.max=String(Math.max(.1,Math.min(3,source.duration)));
      duration.value=duration.max;
      zoom.value="1";
      shape.value=file.type==="image/webp"?"fit":"round";
      busy=false;
      $("clip-range").hidden=!source.duration;
      home.hidden=true;
      editor.hidden=false;
      $("studio-title").textContent=source.duration?"Make a loop":"Make a sticker";
      status.textContent="";
      preview();
    } catch (err) {
      if (!current(gen)) return;
      home.hidden=false;
      editor.hidden=true;
      status.textContent=err.message;
    }
  }
  pick.onchange=()=>{ if (pick.files[0]) begin(pick.files[0]); };
  save.onclick=async()=>{
    if (busy || !source) return;
    busy=true;
    const gen=generation, who=owner, clip=source, animated=!!source.duration;
    const controls=editor.querySelectorAll("button,input,select");
    controls.forEach(el=>el.disabled=true);
    clearTimeout(playing);
    try {
      await rendering;
      const blob=await StickerCodec.make(canvas,async t=>{
        if (!current(gen)) throw Error("Canceled");
        await clip.paint(Number(offset.value)+t*Number(duration.value),(...args)=>{ if(current(gen)) paint(...args); });
      },animated?Math.round(Number(duration.value)*1000):0,p=>{status.textContent="Making loop · "+Math.round(p*100)+"%";});
      if (!current(gen)) return;
      await keep(blob,animated,who);
      if (current(gen)) await open(false);
    } catch (err) { if (current(gen)) status.textContent=err.message; }
    finally {
      controls.forEach(el=>el.disabled=false);
      busy=false;
      if (current(gen)) preview();
    }
  };
  return {open,begin,keep,close:()=>{ if (dialog.open) dialog.close(); clean(); owner=null; }};
}
