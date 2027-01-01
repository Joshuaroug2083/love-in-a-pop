"""Clipboard to encrypted chat, using two isolated accounts on local Wrangler."""
from pathlib import Path
import base64

for src, start, end in [("multiple.py", "", "with sync_playwright() as engine:"),
                        ("chat.py", "def make_clip", "def choose_media")]:
    test=Path(__file__).with_name(src).read_text(encoding="utf8")
    exec(test[test.index(start):test.index(end)])

def paste(p, items=None, text=None, html=None, field="#say"):
    return p.locator(field).evaluate("""(el,{items,text,html})=>{
        const data=new DataTransfer();
        if (text) data.setData('text/plain',text);
        if (html) data.setData('text/html',html);
        for (const [name,type,base] of items || []) {
            const dataBytes=typeof base==='number'?new Uint8Array(base):Uint8Array.from(atob(base),c=>c.charCodeAt(0));
            data.items.add(new File([dataBytes],name,{type}));
        }
        return !el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    }""",{"items":items,"text":text,"html":html})

def b64(data):
    return base64.b64encode(data).decode()

def close_accounts():
    a.click('#chat-more')
    a.click('#end')
    a.click('#delete-room')
    expect(a.locator('.invalid')).to_be_visible()
    for who in 'ab':
        p=page()
        p.goto(base+'#chats')
        login(p,who)
        expect(p.locator('#remove-profile')).to_be_visible()
        p.on('dialog',lambda d:d.accept())
        with p.expect_response('**/remove-profile') as res:
            p.click('#remove-profile')
        assert res.value.ok
        p.close()

image=['pasted.png','image/png',b64(Path('preview.png').read_bytes())]
gif=['pasted.gif','image/gif',b64(bytes.fromhex("47494638396101000100800000000000ffffff21f904000a0000002c00000000010001000002024401003b"))]
pdf=b"%PDF-1.4\nprivate clipboard fixture\n"+bytes(2012345)+b"\n%%EOF"
doc=["Card-secret.pdf","application/pdf",b64(pdf)]
exposures=[]
def inspect_request(r):
    if '/api/' in r.url and any(v in (r.post_data_buffer or b'') for v in
            (b'Card-secret.pdf',b'private clipboard fixture',b'caption example')):
        exposures.append("plaintext")

with sync_playwright() as engine:
    browser=engine.chromium.launch()
    a,b=page(),page()
    a.on("request",inspect_request)
    a.goto(base+"#app")
    a.click("#app-create")
    login(a,"a",True)
    link=create(a,"River",first)
    a.click("#visit-mine")
    unlock(a,first)
    join(b,link,"b",first)
    a.set_viewport_size({"width":320,"height":630})
    field=a.locator("#say")
    field.fill('For you')
    assert not paste(a,text="real text",html="<strong>real text</strong>")
    assert paste(a,html="<i>!</i><script>window.bad=true</script>")
    expect(field).to_have_value("For you!")
    assert not a.evaluate("window.bad")
    assert paste(a,[image],text='https://example.org/image.png')
    expect(a.locator('#sample img')).to_be_visible()
    expect(a.locator('#caption')).to_have_value("For you!")
    assert paste(a,[doc],field='#caption')
    expect(a.locator('#sample img')).to_be_visible()
    a.click('#discard')
    expect(field).to_have_value('For you!')
    expect(b.locator('.bubble')).to_have_count(0)
    print("Text, HTML fallback, mixed clipboard formats and discard passed",flush=True)

    # Headless Chromium provides an isolated virtual clipboard for an actual Ctrl+V.
    a.bring_to_front()
    a.context.grant_permissions(["clipboard-read","clipboard-write"])
    field.focus()
    a.evaluate("""async()=> {
        const png=await (await fetch('/preview.png')).blob();
        await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
    }""")
    a.keyboard.press("Control+v")
    expect(a.locator('#sample img')).to_be_visible()
    expect(a.locator('#caption')).to_be_focused()
    a.fill('#caption','caption example')
    a.screenshot(path=out/'clipboard-photo.png')
    a.keyboard.press('Enter')
    expect(b.locator('.media-caption')).to_have_text('caption example')
    expect(field).to_have_value("")
    b.get_by_role('button',name="View photo").click()
    assert b.locator('.bubble img').evaluate('async e=>{await e.decode();return e.naturalWidth===1200}')
    a.evaluate("navigator.clipboard.writeText('two\\nlines 💖')")
    field.focus()
    a.keyboard.press("Control+v")
    expect(field).to_have_value('two\nlines 💖')
    print('Ctrl+V photo, caption, Enter, delivery and native multiline paste passed',flush=True)
    field.fill("")
    a.select_option('#lifetime','5')
    paste(a,[doc])
    expect(a.locator('#chat-status')).to_contain_text("Keep in chat")
    expect(a.locator('#lifetime')).to_have_value("5")
    paste(a,[gif])
    expect(a.locator('#sample img')).to_be_visible()
    a.click('#send-now')
    b.get_by_role("button",name="Open once",exact=False).click()
    expect(b.locator('#single img')).to_be_visible()
    b.click('#dismiss')
    paste(a,[image,gif])
    expect(a.locator('#clear-paste')).to_be_visible()
    a.click('#discard')
    expect(a.locator('#chat-status')).to_contain_text("GIF ready")
    a.click('#discard')
    paste(a,[["big.mp4","video/mp4",30000001]])
    expect(a.locator('#chat-status')).to_contain_text('30 MB')
    paste(a,[['clip.webm','video/webm',b64(make_clip(a))]])
    expect(a.locator('#sample video')).to_be_visible()
    a.click('#discard')
    print('View-once GIF, multiple attachments, 30 MB limit and video preview passed',flush=True)
    paste(a,[doc])
    expect(a.locator('#sample')).to_contain_text(doc[0])
    expect(a.locator('#lifetime')).to_be_hidden()
    a.fill('#caption','For your eyes')
    a.screenshot(path=out/'clipboard-file.png')
    a.click('#send-now')
    expect(b.locator('.file-card')).to_contain_text(doc[0])
    with b.expect_download() as saved:
        b.click('.file-card')
    assert saved.value.suggested_filename==doc[0] and saved.value.path().read_bytes()==pdf
    assert not exposures,exposures
    b.click('#chat-more')
    b.click('#storage')
    b.locator('#space-files label',has_text="File ·").click()
    b.click('#review-remove')
    b.click('#remove-files')
    expect(a.locator('.bubble .file-card')).to_have_count(0)
    b.click('#storage-dialog .close')
    paste(a,text="x"*2010)
    expect(a.locator('#sample')).to_contain_text("Message.txt")
    a.click('#discard')
    assert a.evaluate("ChatPaste.downloadName('../x.exe')")== "x.exe.download"
    print("Encrypted file round trip, storage removal, long text and safe download names passed",flush=True)

    # Android keyboard insertion and tap-to-paste on a simulated bridge.
    mobile=page(True)
    mobile.add_init_script("""{
      const original=LoveDevice.postMessage.bind(LoveDevice);
      const send=data=>queueMicrotask(()=>LoveDevice.onmessage({data:JSON.stringify(data)}));
      LoveDevice.postMessage=payload=>{
        const {seq,op,token}=JSON.parse(payload);
        if(op==='read')return send({seq,ok:true,versionCode:10,profile:{}});
        if(op==='paste') {
          window.didPaste=true;
          window.hasPart=true;
          return send({seq,token:"session",type:"image/gif",name:"hi.gif"});
        }
        if(op==='paste-part') {
          let data=window.hasPart?'R0lGODlhAQABAIAAAAAAAP___yH5BAAKAAAALAAAAAABAAEAAAICRAEAOw':'';
          window.hasPart=false;
          return send({seq,ok:true,data});
        }
        original(payload);
      };
    }""")
    mobile.goto(base+"#chats")
    login(mobile,'a')
    select(mobile,'River',first)
    mobile.set_viewport_size({"width":320,"height":630})
    expect(mobile.locator("#paste-clip")).to_be_visible()
    assert mobile.evaluate("!window.didPaste && document.querySelector('#send').scrollWidth<=innerWidth")
    mobile.screenshot(path=out/'clipboard-android.png')
    mobile.click('#paste-clip')
    expect(mobile.locator('#sample img')).to_be_visible()
    mobile.click('#discard')
    mobile.focus('#say')
    mobile.evaluate("Rooms.androidPaste('keyboard')")
    expect(mobile.locator('#sample img')).to_be_visible()
    back(mobile)
    switch(mobile,'River')
    expect(mobile.locator('#draft')).to_be_hidden()
    print("Android bridge paste, keyboard insertion and clearing on exit passed",flush=True)
    mobile.close()
    assert not errors,errors
    close_accounts()
    browser.close()
