"""Two isolated users on local Wrangler. Reuse the chat and video fixtures."""
from pathlib import Path
import base64
for src, start, end in [("multiple.py", "", "with sync_playwright() as engine:"),
                         ("chat.py", "def make_clip", "def choose_media")]:
    test=Path(__file__).with_name(src).read_text(encoding="utf8")
    exec(test[test.index(start):test.index(end)])
def show(p,label="My stickers"):
    p.click("#open-expressions")
    p.get_by_role("button",name=label,exact=True).click()
    expect(p.locator("#studio")).to_be_visible()
def valid(img):
    img.evaluate("e=>e.decode()")
    assert img.evaluate("e=>e.naturalWidth===512 && e.naturalHeight===512")
with sync_playwright() as engine:
    browser=engine.chromium.launch()
    a,b=page(),page()
    a.goto(base+"#app")
    a.click("#app-create")
    login(a,"a",True)
    link=create(a,"River",first)
    a.click("#visit-mine")
    unlock(a,first)
    join(b,link,"b",first)
    a.set_viewport_size({"width":320,"height":620})
    show(a)
    a.set_input_files("#sticker-file","preview.png")
    expect(a.locator("#studio-edit")).to_be_visible()
    a.select_option("#cutout","heart")
    a.fill("#sticker-text","Hello")
    a.screenshot(path=out/"maker.png")
    a.click("#save-sticker")
    valid(a.locator("#my-stickers img").first)
    a.click("#my-stickers button")
    a.click("#send-now")
    valid(b.locator(".custom-sticker").first)
    b.click(".message-menu")
    b.click("#post-save-sticker")
    expect(b.locator("#chat-status")).to_contain_text("Saved")
    show(b)
    b.click("#manage-stickers")
    b.click("#my-stickers button")
    with b.expect_download() as download:
        b.click("#webp-save")
    assert download.value.path().stat().st_size<=100000
    b.click("#studio .close")
    print("Still sticker created, sent, saved by recipient and exported",flush=True)
    show(a,"GIFs")
    expect(a.locator("#my-stickers button")).to_have_count(6,timeout=30000)
    a.screenshot(path=out/"loops.png")
    a.set_input_files("#sticker-file",{"name":"clip.webm","mimeType":"video/webm","buffer":make_clip(a)})
    expect(a.locator("#clip-range")).to_be_visible()
    a.fill("#sticker-text","Us")
    a.click("#save-sticker")
    expect(a.locator("#my-stickers button")).to_have_count(2,timeout=30000)
    img=a.locator("#my-stickers img").first
    valid(img)
    a.click("#manage-stickers")
    img.click()
    with a.expect_download() as loop:
        a.click("#webp-save")
    assert a.evaluate("""async bytes=>{
      const buf=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)).buffer;
      const d=new ImageDecoder({type:"image/webp",data:buf});
      await d.tracks.ready;
      const n=d.tracks.selectedTrack.frameCount;
      await d.decode({frameIndex:n-1});
      return n>1 && buf.byteLength<=500000;
    }""",base64.b64encode(loop.value.path().read_bytes()).decode())
    a.click("#manage-stickers")
    a.locator("#my-stickers button").first.click()
    a.click("#send-now")
    expect(b.locator(".custom-sticker")).to_have_count(2)
    valid(b.locator(".custom-sticker").last)
    assert not errors,errors
    print("GIF reactions and animated video sticker playback passed",flush=True)
    # Two one-pixel test frames. The photo action must preserve the exact GIF.
    gif=bytes.fromhex("47494638396101000100800000000000ffffff"
                      "21f904000a0000002c0000000001000100000202440100"
                      "21f904000a0000002c00000000010001000002024c01003b")
    media={"name":"fixture.gif","mimeType":"image/gif","buffer":gif}
    a.set_input_files("#photo",media)
    a.click("#send-now")
    b.get_by_role('button',name='View photo').last.click()
    image=b.locator('.bubble img:not(.custom-sticker)').last
    image.evaluate('e=>e.decode()')
    show(a)
    a.set_input_files("#sticker-file",media)
    expect(a.locator('#clip-range')).to_be_visible()
    a.click("#save-sticker")
    expect(a.locator("#my-stickers button")).to_have_count(3)
    a.click("#studio .close")
    print("GIF upload and import passed",flush=True)
    mobile=page(True)
    mobile.goto(base+"#chats")
    login(mobile,'a')
    select(mobile,'River',first)
    mobile.evaluate("""()=>{
      const original=LoveDevice.postMessage.bind(LoveDevice);
      window.packs=[];
      LoveDevice.postMessage=payload=>{
        const msg=JSON.parse(payload);
        if(msg.op.startsWith("pack-")) packs.push(msg);
        original(payload);
      };
    }""")
    show(mobile)
    for n in range(3):
        mobile.set_input_files("#sticker-file","preview.png")
        mobile.fill("#sticker-text","Test "+str(n))
        mobile.click("#save-sticker")
        expect(mobile.locator("#my-stickers button")).to_have_count(n+1)
    mobile.click("#manage-stickers")
    for n in range(3):
        expect(mobile.locator("#wa-pack")).to_be_disabled()
        mobile.locator("#my-stickers button").nth(n).click()
    mobile.once("dialog",lambda d:d.accept())
    mobile.click("#wa-pack")
    expect(mobile.locator("#studio-status")).to_contain_text("Confirm the pack")
    assert mobile.evaluate("""()=>packs.length===4 && packs[3].op==="pack-open" && packs[3].count===3 &&
      packs.slice(0,3).every((p,i)=>p.op==="pack-item" && p.index===i && p.key===packs[3].key && p.data.length<133335)""")
    print("Simulated Android export, minimum count and three pack items passed",flush=True)
    mobile.close()
    assert not errors,errors
    a.click("#chat-more")
    a.click("#end")
    a.click("#delete-room")
    expect(a.locator(".invalid")).to_be_visible()
    browser.close()
