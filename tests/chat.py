from playwright.sync_api import sync_playwright,expect
import sys,secrets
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
    p.locator(key).click()
def privacy(req):
    if '/api/' not in req.url:return
    if any(t in (req.post_data or '') or t in req.url for t in (password,phrase,prefix,expected,"First test note","second reply")):
        exposures.append('plain payload')
def trace(p):
    p.on("pageerror",lambda e: errors.append(str(e)))
    p.on("request",privacy)
    p.on('response',lambda r:print('status',r.status,r.url.split('?')[0].split('/')[-1][:12],flush=True) if r.status>=400 else None)
    p.set_default_timeout(12000)
    return p
def page(w=390,h=844):
    return trace(b.new_page(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,permissions=['microphone','clipboard-write','clipboard-read'],reduced_motion='reduce'))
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
def accountClean(p):
    if p.is_closed():return
    p.close()
with sync_playwright() as engine:
    b=engine.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    pages=[]
    try:
        a=page()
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
        a.select_option('#lifetime','5')
        post(a,'Open me only once')
        waitFor(g,'.bubble:not(.sent) button')
        snap(g,'chat-screen')
        assert 'Open me only once' not in g.locator('body').text_content()
        clicked(g,'.bubble:not(.sent) button')
        expect(g.locator('#single')).to_have_text('Open me only once')
        snap(g,'disappear')
        expect(g.locator('#disappearing')).to_be_hidden(timeout=8500)
        expect(a.locator('.bubble.sent button')).to_have_count(0,timeout=16000)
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
        clicked(g,'#send-now')
        waitFor(a,'.bubble:not(.sent) button')
        clicked(a,'.bubble:not(.sent) button')
        waitFor(a,'.bubble img')
        expect(a.locator('.bubble img')).to_have_js_property('complete',True)
        assert a.locator('.bubble img').evaluate("el=>el.naturalWidth")>0
        print('Regular photo picker, discard and resend passed',flush=True)
        a.select_option('#lifetime','5')
        with a.expect_file_chooser() as choose:
            clicked(a,'#attach')
        choose.value.set_files('preview.png')
        waitFor(a,'#sample img')
        snap(a,'once-photo-preview')
        clicked(a,'#send-now')
        waitFor(g,'.bubble:not(.sent) button')
        expect(g.locator('.bubble:not(.sent) img')).to_have_count(0)
        clicked(g,'.bubble:not(.sent) button')
        waitFor(g,'#single img')
        expect(g.locator('#single img')).to_have_js_property('complete',True)
        assert g.locator('#single img').evaluate("img=>img.naturalWidth===1200")
        snap(g,'once-photo')
        expect(g.locator('#disappearing')).to_be_hidden(timeout=8500)
        expect(g.locator('#single img')).to_have_count(0)
        expect(a.locator('.bubble.sent button')).to_have_count(0,timeout=16000)
        print('View-once photo opened and disappeared on both sides',flush=True)
        clicked(a,'#record')
        waitFor(a,'#record.recording')
        a.wait_for_timeout(1600)
        clicked(a,'#record')
        waitFor(a,'#sample audio')
        clicked(a,'#send-now')
        waitFor(g,'.bubble:not(.sent) button')
        clicked(g,'.bubble:not(.sent) button')
        waitFor(g,'.bubble audio')
        g.wait_for_timeout(1300)
        assert g.locator('.bubble audio').evaluate("el=>el.readyState >= 2 && !el.error")
        snap(g,'chat-media')
        print('Photo and simulated microphone note exchanged',flush=True)
        with g.expect_navigation():
            clicked(g,'#lock')
        expect(g.locator('.unseal')).to_be_visible()
        g.close()
        g=page(360,720)
        pages[1]=g
        goto(g,base+'#chats')
        login(g,"b",False)
        waitFor(g,'#shelf button')
        snap(g,'chats')
        clicked(g,'#shelf button')
        g.fill('#secret',phrase)
        clicked(g,'#unlock button')
        waitFor(g,'#thread')
        waitFor(g,'.bubble p')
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
