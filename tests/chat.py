from playwright.sync_api import sync_playwright,expect
import sys,secrets,base64,tempfile,time
from pathlib import Path
out=Path(__file__).parent / "screenshots"
out.mkdir(exist_ok=True)
base="http://127.0.0.1:8799/"
plain=base
prefix="try"+secrets.token_hex(5)
phrase=secrets.token_urlsafe(12)
password=secrets.token_urlsafe(18)
expected="You’re my favorite person to do nothing with. 💖"
errors=[]
exposures=[]
def clicked(p,key):
    if key in ('#sound','#storage','#end','#change-code','#chat-settings'): p.click('#chat-more')
    p.locator(key).click()
def privacy(req):
    if '/api/' not in req.url:return
    payload=req.post_data_buffer or b''
    if any(t.encode() in payload or t in req.url for t in (password,phrase,prefix,expected,"Amara","Jamie","First test note","second reply","full.webm","clip.webm")):
        exposures.append('plain payload')
def trace(p):
    p.add_init_script("""window.alertsPlayed=0;
        const play=AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start=function(...args){if(this.buffer.duration>.1)window.alertsPlayed++;return play.apply(this,args)};
    """)
    p.on("pageerror",lambda e: errors.append(str(e)))
    p.on("request",privacy)
    p.on('response',lambda r:print('status',r.status,r.url.split('?')[0].split('/')[-1][:12],flush=True) if r.status>=400 else None)
    p.set_default_timeout(12000)
    return p
def page(w=390,h=844):
    return trace(b.new_page(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,permissions=['microphone','clipboard-write','clipboard-read'],reduced_motion='reduce'))
def windows_page():
    # Browser double for the Windows bridge. The real account store and tray
    # are exercised separately in Windows.cs. Only disposable local credentials.
    p=trace(b.new_page(viewport={'width':628,'height':781},permissions=['microphone','clipboard-write','clipboard-read'],reduced_motion='reduce'))
    p.add_init_script("""window.LoveDevice={platform:"windows",postMessage(text){
        const {op,seq,...fields}=JSON.parse(text);
        if(op==="guide") return;
        if(op==="save") sessionStorage.testProfile=JSON.stringify(fields);
        if(op==="last") sessionStorage.testProfile=JSON.stringify({...JSON.parse(sessionStorage.testProfile),last:fields.room});
        if(op==="clear") sessionStorage.removeItem("testProfile");
        queueMicrotask(()=>this.onmessage({data:JSON.stringify({seq,ok:true,profile:JSON.parse(sessionStorage.testProfile||'{}')})}));
    }}""")
    return p
def snap(p,name):
    if "screenshots" not in sys.argv:return
    p.screenshot(path=out/(name+'.png'))
def skip(p):
    if p.locator('#guide').is_visible():
        clicked(p,'#skip')
def login(p,n,signup):
    skip(p)
    expect(p.locator('#account')).to_be_visible()
    if not signup: clicked(p,'#signin')
    if signup:
        clicked(p,'#signup')
        snap(p,"register")
        p.fill('#again',password)
    p.fill('#alias',prefix+n)
    p.fill('#password',password)
    clicked(p,'#credentials button')
    expect(p.locator('#account')).to_be_hidden()
def goto(p,url):
    r=p.goto(url,timeout=25000)
    if r is not None and r.status!=200:
        print('Navigation issue:',r.status,r.url.split('#')[0],r.headers.get("cf-ray"),p.title(),flush=True)
        raise Exception("Site returned error")
    p.evaluate('document.fonts.ready')
def unlock(p,n,signup,wrong=False):
    expect(p.locator('#account')).to_be_visible()
    expect(p.locator('#thread')).to_be_hidden()
    expect(p.locator('#signup')).to_have_attribute('aria-pressed','true')
    login(p,n,signup)
    expect(p.locator('#gate')).to_be_visible()
    skip(p)
    if wrong:
        p.fill('#secret','nope-test')
        clicked(p,'#unlock button')
        expect(p.locator('#gate-status')).to_contain_text('didn’t')
    p.fill('#secret',phrase)
    clicked(p,'#unlock button')
def post(p,text):
    p.fill('#say',text)
    clicked(p,'#send-now')
def waitFor(p,key):
    expect(p.locator(key).first).to_be_visible(timeout=20000)
def describe(p):
    print(p.evaluate("""()=>Array.from(document.querySelectorAll('dialog[open] [role=status],#chat-status,#form-status,.invalid')).filter(e=>e.clientWidth>0).map(e=>e.textContent)"""),flush=True)
def make_clip(p):
    # Chromium records a silent, unbounded WebM segment. A trailing EBML Void
    # element lets us exercise the exact file size limit without storing media in Git.
    return base64.b64decode(p.evaluate("""async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const ctx = canvas.getContext('2d');
        const stream = canvas.captureStream(15);
        const rec = new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
        const parts = [];
        rec.ondataavailable = e => parts.push(e.data);
        const done = new Promise(resolve => rec.onstop = resolve);
        rec.start();
        for (let i = 0; i < 25; i++) {
            ctx.fillStyle = '#ffd9e6';
            ctx.fillRect(0,0,320,180);
            ctx.fillStyle = '#b30044';
            ctx.font = '45px sans-serif';
            ctx.fillText('♥', 10 + i * 10, 105);
            await new Promise(resolve => setTimeout(resolve,65));
        }
        rec.stop();
        await done;
        stream.getTracks().forEach(t => t.stop());
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
        return btoa(String.fromCharCode(...bytes));
    }"""))

def choose_media(p,path):
    with p.expect_file_chooser() as choose:
        clicked(p,'#attach')
    assert 'image/*' in choose.value.element.get_attribute('accept')
    assert 'video/*' in choose.value.element.get_attribute('accept')
    choose.value.set_files(path)

def playing(p,selector):
    expect(p.locator(selector)).to_be_visible(timeout=120000)
    p.wait_for_function("""selector => {
        const el = document.querySelector(selector);
        return el && el.videoWidth===320 && el.currentTime>0 && !el.error;
    }""",arg=selector,timeout=4500)

def video_tests(a,g,folder):
    clip=make_clip(a)
    small=folder/'clip.webm'
    full=folder/'full.webm'
    small.write_bytes(clip)
    padding=30_000_000-len(clip)-5
    full.write_bytes(clip+b'\xec'+(0x10000000+padding).to_bytes(4,'big')+bytes(padding))
    assert full.stat().st_size==30_000_000
    large=folder/'large.mp4'
    with large.open("wb") as f:
        f.truncate(30_000_001)
    choose_media(a,large)
    expect(a.locator('#chat-status')).to_contain_text("30 MB")
    expect(a.locator('#send-now')).to_be_disabled()
    expect(a.locator('#sample video')).to_have_count(0)
    choose_media(a,small)
    waitFor(a,'#sample video')
    clicked(a,'#discard')
    expect(a.locator('#sample video')).to_have_count(0)
    choose_media(a,full)
    waitFor(a,'#sample video')
    snap(a,'video-preview')
    expect(a.locator('#chat-status')).to_contain_text("30 MB")
    # The other participant can use the last of the media space during preview.
    a.route('**/video-start',lambda route:route.fulfill(status=507,json={"error":507,"mediaLeft":10_100_000}),times=1)
    clicked(a,'#send-now')
    expect(a.locator('#chat-status')).to_contain_text("10 MB left for media")
    expect(a.locator('#discard')).to_be_enabled()
    clicked(a,'#discard')
    expect(a.locator('#say')).to_be_enabled()
    choose_media(a,full)
    waitFor(a,'#sample video')
    a.fill('#caption','Our big clip 💖')
    clicked(a,'#send-now')
    expect(a.locator('#sample video')).to_have_count(0,timeout=120000)
    play=g.locator('.bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)',has_text='Play video')
    expect(play).to_be_visible(timeout=22000)
    expect(play).to_contain_text('30 MB')
    expect(g.locator('.bubble .media-caption').last).to_have_text('Our big clip 💖')
    expect(g.locator('.bubble video')).to_have_count(0)
    play.click()
    playing(g,'.bubble video')
    assert g.locator('.bubble video').evaluate('v=>v.playsInline && v.controls')
    snap(g,'video-playback')
    print('Shared picker, oversize rejection, discard and 30 MB playback passed',flush=True)
    g.select_option('#lifetime','5')
    choose_media(g,small)
    waitFor(g,'#sample video')
    g.fill('#caption','Secret clip 💌')
    clicked(g,'#send-now')
    once=a.locator('.bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)',has_text='Open once')
    expect(once).to_be_visible(timeout=22000)
    expect(once).to_contain_text('Video')
    expect(a.locator('body')).not_to_contain_text('Secret clip 💌')
    once.click()
    playing(a,'#single video')
    expect(a.locator('#single .media-caption')).to_have_text('Secret clip 💌')
    snap(a,'once-video')
    expect(a.locator('#disappearing')).to_be_hidden(timeout=8500)
    expect(a.locator('#single video')).to_have_count(0)
    expect(g.locator('.bubble.sent button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)',has_text='Sent · view once')).to_have_count(0,timeout=16000)
    print('Timed video played and disappeared on both sides',flush=True)

def live_tests(a,g):
    for p,peer in ((a,"Amara"),(g,"Jamie")):
        expect(p.locator('#thread-title')).to_have_text(peer)
        expect(p.locator('#connection')).to_have_text('Online',timeout=12000)
    for p,other in ((g,a),(a,g)):
        saved=p.evaluate("async()=>window.LoveDevice ? sessionStorage.testProfile : JSON.stringify(await BrowserLogin.read())")
        assert saved and password not in saved and phrase not in saved
        p.reload()
        expect(p.locator('#account')).to_be_hidden()
        expect(p.locator('#thread')).to_be_hidden()
        expect(p.locator('#gate')).to_be_visible()
        expect(p.locator('#secret')).to_be_empty()
        expect(other.locator('#connection')).to_have_text('Away',timeout=12000)
        p.fill('#secret',phrase)
        clicked(p,'#unlock button')
        expect(p.locator('#connection')).to_have_text('Online',timeout=12000)
        expect(other.locator('#connection')).to_have_text('Online',timeout=12000)
        expect(p.locator('#thread-title')).to_have_text("Amara" if p == a else "Jamie")
        snap(p,"online")
        assert p.evaluate("alertsPlayed===0")
    post(a,'Live delivery')
    expect(g.locator('.bubble p',has_text='Live delivery')).to_be_visible(timeout=2400)
    g.wait_for_function("alertsPlayed===1",timeout=2500)
    assert a.evaluate('alertsPlayed===0')
    first=g.locator('.bubble',has_text='Live delivery').last
    expect(first.locator('footer small')).to_contain_text('Jamie')
    first.locator('.reply').click()
    expect(g.locator('#reply-text strong')).to_have_text('Replying to Jamie')
    expect(g.locator('#reply-text')).to_contain_text('Live delivery')
    clicked(g,'#cancel-reply')
    expect(g.locator('#reply-preview')).to_be_hidden()
    first.evaluate("""el => {
        for (const [event,x] of [['pointerdown',20],['pointermove',60],['pointerup',96]])
            el.dispatchEvent(new PointerEvent(event,{pointerType:'touch',isPrimary:true,clientX:x,clientY:22,bubbles:true}));
    }""")
    expect(g.locator('#reply-text')).to_contain_text('Live delivery')
    snap(g,"replying")
    post(g,'Back online')
    reply=a.locator('.bubble',has_text="Back online").last
    expect(reply.locator('.quote')).to_contain_text('Live delivery',timeout=2500)
    a.wait_for_function("alertsPlayed===1",timeout=2500)
    expect(reply.locator('footer small')).to_contain_text("Amara")
    expect(reply.locator('.quote strong')).to_have_text('You')
    reply.locator('.quote').click()
    expect(a.locator('.referenced p')).to_have_text('Live delivery')
    snap(a,"quoted")
    clicked(g,'#sound')
    expect(g.locator('#sound')).to_have_attribute("aria-pressed","false")
    post(a,"Quiet message")
    expect(g.locator('.bubble p',has_text='Quiet message')).to_be_visible(timeout=2500)
    assert g.evaluate("alertsPlayed===1")
    clicked(g,'#sound')
    g.wait_for_function("alertsPlayed===2",timeout=2500)
    print('Live push, presence, sound, mute, tap/swipe replies, quote jumps and code-only reload passed',flush=True)

def storage_tests(a,g):
    clicked(g,'.bubble:has(video) .reply')
    post(g,"That clip")
    expect(a.locator('.bubble .quote')).to_contain_text('Video',timeout=8000)
    for p in [g,a]:
        clicked(p,'#storage')
        expect(p.locator('#space-files input')).to_have_count(3,timeout=15000)
        expect(p.locator('#review-remove')).to_be_disabled()
        expect(p.locator('#space-files label').first).to_contain_text('Video')
        expect(p.locator('#space-files')).to_contain_text('Amara' if p == a else 'Jamie')
    g.locator('#space-files label').first.click()
    for width,height in [(320,568),(768,1024),(1440,960),(430,840)]:
        g.set_viewport_size({"width":width,"height":height})
        assert g.evaluate("""() => {
            const modal=document.querySelector('#storage-dialog');
            const cta=document.querySelector('#review-remove');
            return modal.scrollWidth<=modal.clientWidth && cta.getBoundingClientRect().bottom<=innerHeight &&
                [...document.querySelectorAll('#thread header>button,#space-files label,#review-remove,#toggle-files')]
                    .every(el=>el.getBoundingClientRect().height>=44 && el.getBoundingClientRect().right<=innerWidth);
        }""")
        snap(g,'storage-'+str(width))
    clicked(g,'#review-remove')
    expect(g.locator('#keep-files')).to_be_focused()
    snap(g,'storage-confirm')
    clicked(g,'#keep-files')
    expect(g.locator('#space-files input:checked')).to_have_count(1)
    expect(a.locator('#space-files input')).to_have_count(3)
    clicked(g,'#review-remove')
    clicked(g,'#remove-files')
    expect(g.locator('#space-status')).to_contain_text('Freed 30 MB',timeout=15000)
    expect(g.locator('.bubble video')).to_have_count(0)
    expect(a.locator('#space-files input')).to_have_count(2,timeout=20000)
    expect(a.locator('.bubble button',has_text='Play video')).to_have_count(0)
    clicked(a,'#toggle-files')
    expect(a.locator('#space-files input:checked')).to_have_count(2)
    clicked(a,'#review-remove')
    clicked(a,'#remove-files')
    expect(a.locator('#space-status')).to_contain_text('Freed',timeout=15000)
    expect(a.locator('#space-files input')).to_have_count(0)
    expect(g.locator('#space-files input')).to_have_count(0,timeout=20000)
    for p in [a,g]:
        p.keyboard.press('Escape')
        expect(p.locator('#storage-dialog')).to_be_hidden()
        expect(p.locator('#chat-more')).to_be_focused()
        messages=['First test note','second reply']
        if 'windows' in sys.argv: messages.append('From the phone')
        messages.append('That clip')
        expect(p.locator('.bubble')).to_have_count(len(messages))
        expect(p.locator('.bubble .quote')).to_have_text('Original message removed')
        expect(p.locator('.bubble .quote')).to_be_disabled()
        expect(p.locator('.bubble p')).to_have_text(messages)
    clicked(a,'#storage')
    expect(a.locator('#space-status')).to_contain_text('No photos')
    snap(a,'storage-empty')
    clicked(a,'#storage-dialog .close')
    post(g,'Still here')
    expect(a.locator('.bubble p',has_text='Still here')).to_be_visible(timeout=20000)
    print('Storage list, cancel, removal from either side, sync and continued chat passed',flush=True)

def accountClean(p):
    if p.is_closed():return
    p.close()
with sync_playwright() as engine:
    def next_window(start):
        if 'windows' in sys.argv:
            a.wait_for_timeout(max(0, int((61 - (time.monotonic()-start))*1000)))
        return time.monotonic()
    batch=time.monotonic()
    b=engine.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    pages=[]
    try:
        a=windows_page() if 'windows' in sys.argv else page()
        pages.append(a)
        goto(a,plain+'#create')
        skip(a)
        a.fill('#recipient','Amara')
        a.fill('#sender','Jamie')
        a.fill('#message',expected)
        clicked(a,'[data-mode=chat]')
        waitFor(a,'#pass')
        skip(a)
        assert a.locator('#message').input_value()==expected
        a.fill('#pass',phrase)
        a.check('#vanish')
        clicked(a,'#compose [type=submit]')
        login(a,"a",True)
        waitFor(a,'#ready')
        url=a.locator('#link').input_value()
        assert '#chat=' in url and phrase not in url
        snap(a,'invite')
        print('created',flush=True)
        clicked(a,'#preview')
        clicked(a,'.unseal')
        expect(a.locator('#signed')).to_have_text('Jamie')
        clicked(a,'#back')
        clicked(a,'#visit-mine')
        a.fill('#secret',phrase)
        clicked(a,'#unlock button')
        waitFor(a,'#thread')
        print('Sender opened chat',flush=True)
        g=page(430,840)
        pages.append(g)
        goto(g,url)
        unlock(g,"b",True,True)
        waitFor(g,'.signature')
        expect(g.locator('.greeting')).to_have_text(expected)
        clicked(g,'.unseal')
        waitFor(g,'#thread')
        assert expected not in g.locator('body').text_content()
        print('Guest signed up, incorrect code rejected, then opened greeting',flush=True)
        c=page()
        pages.append(c)
        goto(c,url)
        unlock(c,"c",True)
        expect(c.locator('#gate-status')).to_contain_text('already been claimed')
        print('Third account denied',flush=True)
        post(a,'First test note')
        waitFor(g,'.bubble:not(.sent) p')
        post(g,'second reply')
        waitFor(a,'.bubble:not(.sent) p')
        if 'windows' in sys.argv:
            same=page()
            goto(same,base+'#chats')
            login(same,"a",False)
            expect(same.locator('#shelf strong')).to_have_text('Amara')
            clicked(same,'#shelf strong')
            same.fill('#secret',phrase)
            clicked(same,'#unlock button')
            expect(same.locator('#stream')).to_contain_text('First test note')
            expect(same.locator('#stream')).to_contain_text('second reply')
            post(same,'From the phone')
            expect(a.locator('.bubble.sent p').last).to_have_text('From the phone')
            same.close()
            print('Same account and sent history on PC and mobile passed',flush=True)
        a.select_option('#lifetime','5')
        post(a,'Open me only once')
        waitFor(g,'.bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)')
        expect(g.locator('.bubble:not(.sent) small').last).to_contain_text("Anonymous")
        snap(g,'chat-screen')
        assert 'Open me only once' not in g.locator('body').text_content()
        clicked(g,'.bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)')
        expect(g.locator('#single')).to_have_text('Open me only once')
        snap(g,'disappear')
        expect(g.locator('#disappearing')).to_be_hidden(timeout=8500)
        expect(a.locator('.bubble.sent button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)')).to_have_count(0,timeout=16000)
        print('Two-way text and disappearing message passed',flush=True)
        with g.expect_file_chooser() as choose:
            clicked(g,'#attach')
        choose.value.set_files('preview.png')
        waitFor(g,'#sample img')
        clicked(g,'#discard')
        expect(g.locator('#sample img')).to_have_count(0)
        with g.expect_file_chooser() as choose:
            clicked(g,'#attach')
        choose.value.set_files('preview.png')
        waitFor(g,'#sample img')
        g.fill('#caption','A special photo 🌹')
        clicked(g,'#send-now')
        waitFor(a,'.bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)')
        clicked(a,'.bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)')
        waitFor(a,'.bubble img')
        expect(a.locator('.media-caption')).to_have_text('A special photo 🌹')
        expect(a.locator('.bubble img')).to_have_js_property('complete',True)
        assert a.locator('.bubble img').evaluate("el=>el.naturalWidth")>0
        print('Regular photo picker, discard and resend passed',flush=True)
        a.select_option('#lifetime','5')
        with a.expect_file_chooser() as choose:
            clicked(a,'#attach')
        choose.value.set_files('preview.png')
        waitFor(a,'#sample img')
        a.fill('#caption','A private caption')
        snap(a,'once-photo-preview')
        clicked(a,'#send-now')
        waitFor(g,'.bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)')
        expect(g.locator('.bubble:not(.sent) img')).to_have_count(0)
        expect(g.locator('body')).not_to_contain_text('A private caption')
        clicked(g,'.bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)')
        waitFor(g,'#single img')
        expect(g.locator('#single .media-caption')).to_have_text('A private caption')
        expect(g.locator('#single img')).to_have_js_property('complete',True)
        assert g.locator('#single img').evaluate("img=>img.naturalWidth===1200")
        snap(g,'once-photo')
        expect(g.locator('#disappearing')).to_be_hidden(timeout=8500)
        expect(g.locator('#single img')).to_have_count(0)
        expect(g.locator('body')).not_to_contain_text('A private caption')
        expect(a.locator('.bubble.sent button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)')).to_have_count(0,timeout=16000)
        print('View-once photo opened and disappeared on both sides',flush=True)
        clicked(a,'#record')
        waitFor(a,'#record.recording')
        a.wait_for_timeout(1600)
        clicked(a,'#record')
        waitFor(a,'#sample .voice-player')
        clicked(a,'#send-now')
        clicked(g,'.bubble:not(.sent) .voice-play')
        g.locator('.bubble .voice-player audio').wait_for(state='attached')
        g.wait_for_timeout(1300)
        assert g.locator('.bubble audio').evaluate("el=>el.readyState >= 2 && !el.error")
        snap(g,'chat-media')
        print('Photo and simulated microphone note exchanged',flush=True)
        # Three clients on one IP plus the full 30 MB upload and download can
        # hit the Worker's 150-request minute. Keep the real limits in place.
        batch=next_window(batch)
        with tempfile.TemporaryDirectory() as folder:
            video_tests(a,g,Path(folder))
        next_window(batch)
        storage_tests(a,g)
        live_tests(a,g)
        clicked(g,'#lock')
        expect(g.locator('#gate')).to_be_visible()
        expect(g.locator('#account')).to_be_hidden()
        expect(g.locator('#secret')).to_have_value('')
        expect(a.locator('#connection')).to_have_text('Away',timeout=10000)
        assert g.evaluate("sessionStorage.getItem('love-in-a-pop.room.v1')===null")
        expect(g.locator('#thread')).to_be_hidden()
        g.close()
        g=page(360,720)
        pages[1]=g
        goto(g,base+'#chats')
        login(g,"b",False)
        waitFor(g,'#shelf button')
        expect(g.locator('#shelf strong')).to_have_text('Jamie')
        snap(g,'chats')
        clicked(g,'#shelf button')
        g.fill('#secret',phrase)
        clicked(g,'#unlock button')
        waitFor(g,'#thread')
        waitFor(g,'.bubble p')
        expect(g.locator('#thread-title')).to_have_text("Jamie")
        expect(g.locator('.bubble .quote').last.locator('strong')).to_have_text("Jamie")
        assert expected not in g.locator("body").text_content()
        print('Sign in and resume, no recovery of one-time greeting',flush=True)
        final,other=(a,g) if 'sender' in sys.argv else (g,a)
        clicked(final,'#end')
        clicked(final,'#delete-room')
        waitFor(final,'.invalid')
        expect(other.locator('.invalid')).to_be_visible(timeout=22000)
        print('Closed for both',flush=True)
        for suffix in ('a','b','c'):
            clean=page()
            goto(clean,base+'#chats')
            login(clean,suffix,False)
            waitFor(clean,'#remove-profile')
            clean.on("dialog",lambda dialog: dialog.accept())
            with clean.expect_navigation():
                clicked(clean,'#remove-profile')
            clean.close()
        print('Empty profiles removed',flush=True)
        assert not exposures and not errors,(errors,exposures)
    except:
        print(errors,flush=True)
        for i,p in enumerate(pages):
            describe(p)
            snap(p,'fail'+str(i))
        raise
    finally:
        b.close()
