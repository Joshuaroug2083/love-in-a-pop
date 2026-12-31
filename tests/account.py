"""Local recovery, remembered sign-in, unread backlog, web links and slow Android mic."""
from pathlib import Path
from secrets import token_hex
from playwright.sync_api import sync_playwright,expect

base="http://127.0.0.1:8799/"
name="recover"+token_hex(5)
password,code,new=token_hex(12),token_hex(9),token_hex(12)
expect.set_options(timeout=18000)
errors=[]
out=Path("tests/screenshots")
out.mkdir(exist_ok=True)

def visit(route='',native=False):
    p=browser.new_page(viewport={'width':360,'height':740},is_mobile=True,has_touch=True,
        permissions=['clipboard-write','clipboard-read','microphone'],reduced_motion='reduce')
    p.set_default_timeout(18000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("localStorage.setItem('love-in-a-pop.guide.v1','yes')")
    if native:
        p.add_init_script("""window.LoveDevice={postMessage(value){
          const {seq,op,...data}=JSON.parse(value);
          if(op==='save')localStorage.mock=JSON.stringify(data);
          queueMicrotask(()=>this.onmessage({data:JSON.stringify({ok:true,seq,versionCode:8,profile:JSON.parse(localStorage.mock||'{}')})}));
        }};
        const real=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia=async req=>{await new Promise(r=>setTimeout(r,950));return real(req)};
        const Recorder=window.MediaRecorder;
        window.MediaRecorder=class extends Recorder{constructor(stream,opts){
          if(opts.audioBitsPerSecond)throw Error('Device rejected preferred rate');
          super(stream,opts);
        }};
        """)
    p.goto(route if route.startswith("http") else base+route)
    return p

def auth(p,user,pw,signup=False):
    p.click('#signup' if signup else '#signin')
    p.fill('#alias',user)
    p.fill('#password',pw)
    if signup:p.fill('#again',pw)
    p.click('#credentials button')
    expect(p.locator('#account')).to_be_hidden()

def unlock(p):
    expect(p.locator('#secret')).to_be_visible()
    p.fill('#secret',code)
    p.click('#unlock button')

def reset(p,secret,success):
    p.fill('#reset-name',name)
    p.fill('#reset-key',secret)
    p.fill('#reset-pass',new)
    p.fill('#repeat-reset',new)
    p.click('#reset-form button')
    if success:expect(p.locator('#login-error')).to_contain_text('Password reset')
    else:expect(p.locator('#recovery-status')).to_contain_text('Check your username')

def send(p,text):
    p.fill('#say',text)
    p.click('#send-now')
    expect(p.locator('.sent .post-text').last).to_have_text(text)

with sync_playwright() as engine:
    browser=engine.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    a=visit()
    expect(a.locator("h1")).to_have_text("Back to you.")
    a.screenshot(path=out/'service-landing.png')
    a.click(".nav")
    a.click('#choose-chat')
    auth(a,name,password,True)
    a.click('#manage-key')
    a.once("dialog",lambda d:d.accept())
    a.click('#make-key')
    expect(a.locator('#new-key')).to_be_visible()
    key=a.input_value('#recovery-output')
    assert len(key)==39
    a.click('#recovery .close')
    url=a.evaluate("code=>Rooms.create({name:'Taylor',from:'Sky',text:'Greeting'},true,code).then(x=>x.url)",code)
    a.click('#shelf strong')
    unlock(a)
    expect(a.locator('#thread')).to_be_visible()
    b=visit(url,True)
    auth(b,name+'b',password,True)
    unlock(b)
    b.click('.unseal')
    msg='Try https://example.org/path?q=1&x=2, www.example.com and (example.org). <b>Love</b> javascript:alert(1)'
    send(a,msg)
    expect(b.locator('.post-text a')).to_have_count(3)
    assert b.locator('.post-text a').evaluate_all("links=>links.map(a=>a.href)")==['https://example.org/path?q=1&x=2','https://www.example.com/','https://example.org/']
    expect(b.locator('.post-text b')).to_have_count(0)
    b.click('.message-menu')
    b.click('#post-copy')
    expect(b.locator('#chat-status')).to_have_text("Copied")
    assert b.evaluate('navigator.clipboard.readText()')==msg
    print("Root landing, preserved invite, safe links and exact recipient clipboard passed",flush=True)
    rec=b.locator("#record").bounding_box()
    b.mouse.move(rec["x"]+15,rec["y"]+15)
    b.mouse.down()
    b.wait_for_timeout(450)
    b.mouse.up()
    expect(b.locator('#voice-meter')).to_be_visible()
    b.wait_for_timeout(1050)
    b.tap('#send-now')
    expect(a.locator('.bubble .voice-player')).to_have_count(1)
    a.tap('.bubble .voice-play')
    expect(a.locator('.voice-player')).to_have_class('voice-player playing')
    print("Simulated Android permission delay, encoder fallback and voice delivery/playback passed",flush=True)
    a.click('#back-chats')
    for n in range(8):
        send(b,'Backlog '+str(n)+'\n'+'Long message '*14)
    expect(a.locator('#shelf .unread-count')).to_have_text("8")
    a.click('#shelf strong')
    expect(a.locator('.bubble')).to_have_count(10)
    a.click('#back-chats')
    expect(a.locator('#shelf strong')).to_have_text('Taylor')
    expect(a.locator('#shelf .unread-count')).to_be_hidden()
    expect(b.locator('.receipt[aria-label=Read]')).to_have_count(9)
    a.reload()
    expect(a.locator('#gate-title')).to_have_text('Taylor')
    expect(a.locator('#account')).to_be_hidden()
    unlock(a)
    expect(a.locator('#stream')).to_contain_text('Backlog 7')
    a.click('#lock')
    expect(a.locator('#secret')).to_be_visible()
    expect(a.locator('#account')).to_be_hidden()
    print("Unread backlog, quick back, sign-in restore and lock without logout passed",flush=True)
    a.once('dialog',lambda d:d.accept())
    with a.expect_navigation():
        a.click('#switch-account')
    a.click('#choose-chat')
    expect(a.locator('#account')).to_be_visible()
    a.click('#forgot-password')
    a.screenshot(path=out/'reset-form.png')
    reset(a,"0"*32,False)
    previous=visit('#chats')
    auth(previous,name,password)
    expect(previous.locator('#shelf strong')).to_have_text('Taylor')
    reset(a,key,True)
    assert a.evaluate("""async () => {
        const id = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
          new TextEncoder().encode("love-profile-v1/"+document.querySelector("#alias").value))),
          n=>n.toString(16).padStart(2,"0")).join("");
        const r = await fetch("/api/list",{method:"POST",body:"{}",
          headers:{"Content-Type":"application/json","X-User":id,"X-Login":"0".repeat(64)}});
        return r.status===401 && !(await r.json()).changed;
    }""")
    previous.reload()
    expect(previous.locator('#gate')).to_be_visible()
    expect(previous.locator('#switch-account')).to_be_hidden()
    assert previous.evaluate("async()=>!(await BrowserLogin.read())")
    previous.close()
    a.click('#forgot-password')
    reset(a,key,False)
    a.click('#recovery .close')
    a.fill('#password',password)
    a.click('#credentials button')
    expect(a.locator('#login-error')).to_contain_text("Check your username")
    auth(a,name,new)
    expect(a.locator('#shelf strong')).to_have_text('Taylor')
    a.click('#shelf strong')
    unlock(a)
    expect(a.locator('#stream')).to_contain_text('Backlog 7')
    print("Wrong recovery key, single use, previous password denial, chats and original shared code preserved",flush=True)
    a.click('#chat-more')
    a.click('#end')
    a.click('#delete-room')
    expect(a.locator('.invalid')).to_be_visible()
    for user,pw in [(name,new),(name+'b',password)]:
        p=visit('#chats')
        auth(p,user,pw)
        p.once('dialog',lambda d:d.accept())
        with p.expect_response('**/remove-profile') as r:p.click('#remove-profile')
        assert r.value.ok
    assert not errors,errors
    browser.close()
