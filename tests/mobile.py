from playwright.sync_api import sync_playwright,expect
import sys,secrets,base64,tempfile
from pathlib import Path
out=Path(__file__).parent / "screenshots"
out.mkdir(exist_ok=True)
base="http://127.0.0.1:8799/"
expect.set_options(timeout=14000)
plain=base
prefix="try"+secrets.token_hex(5)
phrase,second,third=[secrets.token_urlsafe(12) for _ in range(3)]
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
    if any(t.encode() in payload or t in req.url for t in (password,phrase,second,third,prefix,expected,"Jamie","Amara","First test note","second reply","full.webm","clip.webm")):
        exposures.append('plain payload')
def trace(p):
    p.add_init_script("""window.alertsPlayed=0;
        const play=AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start=function(...args){if(this.buffer.duration>.1)window.alertsPlayed++;return play.apply(this,args)};
    """)
    p.on("pageerror",lambda e: errors.append(str(e)))
    p.on("request",privacy)
    p.on('response',lambda r:print('status',r.status,r.url.split('?')[0].split('/')[-1][:12],flush=True) if r.status>=400 else None)
    p.set_default_timeout(30000)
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
def open_code(p,code):
    expect(p.locator('#gate')).to_be_visible()
    p.fill('#secret',code)
    clicked(p,'#unlock button')
    waitFor(p,'#thread')
    waitFor(p,'.bubble p')

def rotate(p,other,current,new):
    clicked(p,'#change-code')
    p.fill('#current-code',current)
    p.fill('#new-code',new)
    p.fill('#repeat-code',new)
    snap(p,'change-code')
    clicked(p,'#change-form button')
    for tab in (p,other):
        expect(tab.locator('#gate')).to_be_visible(timeout=25000)
        expect(tab.locator('#thread')).to_be_hidden()
        expect(tab.locator('.bubble')).to_have_count(0)
        expect(tab.locator('#secret')).to_be_empty()
        expect(tab.locator('#current-code')).to_be_empty()
    other.fill('#secret',current)
    clicked(other,'#unlock button')
    expect(other.locator('#gate-status')).to_contain_text('didn’t')
    for tab in (p,other):
        open_code(tab,new)
        expect(tab.locator('.bubble p').first).to_have_text('First test note')
    print('Changed code, locked both, rejected old code and recovered history',flush=True)

# A test double for the Android account store, scoped to this test browser.
def native(p):
    p.add_init_script("""window.LoveDevice={postMessage(text){
        const {op,seq,...fields}=JSON.parse(text);
        if (op==='clear') localStorage.removeItem('mock');
        if (op==='save') localStorage.mock=JSON.stringify(fields);
        if (op==='last') localStorage.mock=JSON.stringify({...JSON.parse(localStorage.mock),last:fields.room});
        if(op==='read' && localStorage.retryRead) {
            delete localStorage.retryRead;
            queueMicrotask(()=>LoveDevice.onmessage({data:JSON.stringify({seq,ok:false})}));
            return;
        }
        queueMicrotask(()=>LoveDevice.onmessage({data:JSON.stringify({seq,ok:true,versionCode:Number(localStorage.build||5),profile:JSON.parse(localStorage.mock||'{}')})}));
    }}""")

with sync_playwright() as engine:
    b=engine.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    pages=[]
    try:
        a=page()
        pages.append(a)
        goto(a,plain+'#create')
        assert a.locator("#sound").count()==1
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
        native(g)
        goto(g,base+'#app')
        waitFor(g,'#app-options')
        snap(g,'app-first')
        clicked(g,'#app-options summary')
        g.fill('#paste-link',url)
        clicked(g,'#paste-invite')
        unlock(g,"b",True,True)
        waitFor(g,'.signature')
        expect(g.locator('.greeting')).to_have_text(expected)
        clicked(g,'.unseal')
        waitFor(g,'#thread')
        assert expected not in g.locator('body').text_content()
        print('Guest signed up, incorrect code rejected, then opened greeting',flush=True)
        expect(g.locator('#connection')).to_have_text('Online')
        a.fill('#say','private draft')
        expect(g.locator('#connection')).to_have_text('Typing…')
        expect(g.locator('body')).not_to_contain_text('private draft')
        expect(g.locator('#connection')).to_have_text('Online',timeout=8500)
        a.fill('#say','')
        clicked(a,'#record')
        waitFor(a,'#record.recording')
        expect(g.locator('#connection')).to_have_text('Recording voice note…')
        a.wait_for_timeout(650)
        clicked(a,'#record')
        expect(g.locator('#connection')).to_have_text('Online')
        waitFor(a,'#sample .voice-player')
        clicked(a,'#discard')
        print('Typing expiry and voice activity passed',flush=True)
        # Hold the receiving chat behind a modal, and disconnect it first.
        clicked(g,'#change-code')
        g.context.set_offline(True)
        post(a,'First test note')
        tick=a.locator('.sent .receipt').first
        expect(tick).to_have_attribute('aria-label','Sent')
        account=g.evaluate("JSON.parse(localStorage.mock)")
        def inbox(delivered=None,received=None):
            response=g.request.post(base+'api/inbox',headers={'Origin':base.rstrip('/'),'X-User':account['id'],'X-Login':account['login'],'Content-Type':'application/json'},data={'offset':0,'delivered':delivered,'receivedAt':received})
            assert response.status==200,response.status
            return response.json()['items']
        items=inbox()
        assert len(items)==1 and set(items[0])=={'room','count','at','latest'} and items[0]['count']==1
        inbox(received=items[0]['at']-1)
        expect(tick).to_have_attribute('aria-label','Sent')
        inbox(received=items[0]['at'])
        expect(tick).to_have_attribute('aria-label','Delivered')
        inbox({items[0]['room']:items[0]['latest']})
        expect(tick).to_have_attribute('aria-label','Delivered')
        print('Background check returned metadata only and confirmed delivery',flush=True)
        g.context.set_offline(False)
        expect(tick).to_have_attribute('aria-label','Delivered')
        g.wait_for_timeout(700)
        expect(tick).to_have_attribute('aria-label','Delivered')
        clicked(g,'#code-dialog .close')
        expect(tick).to_have_attribute('aria-label','Read')
        assert not inbox()
        assert tick.evaluate("e=>getComputedStyle(e).color")=='rgb(224, 0, 105)'
        snap(a,'read-receipt')
        print('Sent, delivered behind a dialog and visible read passed',flush=True)
        waitFor(g,'.bubble p')
        expect(g.locator('#connection')).to_have_text('Online')
        snap(g,'app-thread')
        a.reload()
        open_code(a,phrase)
        expect(tick).to_have_attribute('aria-label','Read')
        saved=g.evaluate("JSON.parse(localStorage.mock)")
        assert set(saved)=={'id','nickname','login','bookmarkKey','last'}
        assert all(value not in str(saved) for value in [password,phrase,url])
        # Simulate an in-place Android upgrade, one failed profile read, then
        # a transient account check failure. Neither should erase the profile.
        g.evaluate("localStorage.build='6';localStorage.retryRead='yes';history.replaceState(null,'','/#app')")
        g.route('**/api/list',lambda route:route.fulfill(status=401,json={"error":401}),times=1)
        g.reload()
        expect(g.locator('#gate-status')).to_contain_text('verify your account')
        expect(g.locator('#account')).to_be_hidden()
        assert g.evaluate("JSON.parse(localStorage.mock)")==saved
        open_code(g,phrase)
        expect(g.locator('#thread')).to_be_visible()
        print("Simulated in-place update, failed first profile read and retry without signing in passed",flush=True)
        # A remembered account from an earlier installation may have no last room.
        g.evaluate("()=>{const m=JSON.parse(localStorage.mock);delete m.last;localStorage.mock=JSON.stringify(m)}")
        with g.expect_navigation():
            clicked(g,'#lock')
        expect(g.locator('#app-options')).to_be_visible()
        expect(g.locator('#account')).to_be_hidden()
        expect(g.locator('#secret')).to_be_empty()
        waitFor(g,'#secret')
        expect(g.locator('#gate-status')).to_be_empty()
        snap(g,'app-return')
        expect(g.locator('#library-dialog')).to_be_hidden()
        g.fill('#secret','wrong-shared-phrase')
        clicked(g,'#unlock button')
        expect(g.locator('#gate-status')).to_contain_text('didn’t')
        expect(g.locator('#thread')).to_be_hidden()
        open_code(g,phrase)
        expect(g.locator('#secret')).to_be_empty()
        assert g.evaluate("JSON.parse(localStorage.mock).last")==saved['last']
        # Asking to see the full list must still work with a single chat.
        with g.expect_navigation():
            clicked(g,'#lock')
        waitFor(g,'#secret')
        clicked(g,'#choose-chat')
        waitFor(g,'#shelf button')
        expect(g.locator('#shelf strong')).to_have_text('Jamie')
        clicked(g,'#shelf button')
        open_code(g,phrase)
        # A stale selection with the newest message on page two. Only the
        # explicitly selected, real room should receive a request to unlock.
        g.evaluate("()=>{const m=JSON.parse(localStorage.mock);m.last='0'.repeat(64);localStorage.mock=JSON.stringify(m)}")
        def two_pages(route):
            request=route.request.post_data_json
            response=route.fetch(post_data='{}')
            items=response.json()['chats']
            assert len(items)==1
            others=[{**items[0],'room':format(i,'064x'),'lastAt':1000+i,'unread':1} for i in range(1,13)]
            recent={**items[0],'lastAt':3000,'unread':1500}
            if not request.get('activity'):
                route.fulfill(response=response,json={'chats':others+items})
            elif request['offset']==0:
                route.fulfill(response=response,json={'chats':others,'more':True})
            else:
                assert request['offset']==12
                route.fulfill(response=response,json={'chats':[recent],'more':False})
        g.route('**/api/list',two_pages)
        requested=[]
        def log_key(request):
            if request.url.endswith('/key'): requested.append(request.url.split('/')[-2])
        g.on('request',log_key)
        with g.expect_navigation():
            clicked(g,'#lock')
        expect(g.locator('#gate-status')).to_contain_text('choose the chat')
        g.fill('#secret',phrase)
        clicked(g,'#unlock button')
        expect(g.locator('#library-title')).to_have_text('Choose a chat')
        expect(g.locator('#shelf strong')).to_have_count(13)
        expect(g.locator('#shelf strong').first).to_have_text('Jamie')
        expect(g.locator('#shelf .unread-count').first).to_have_text('1500')
        assert not requested
        g.locator('#shelf button').first.click()
        waitFor(g,'#thread')
        assert requested==[saved['last']]
        g.unroute('**/api/list',two_pages)
        g.remove_listener('request',log_key)
        print('Multiple chats required selection and only the chosen chat received an unlock',flush=True)
        print('Android account restore and web tab re-entry passed',flush=True)
        rotate(a,g,phrase,second)
        rotate(g,a,second,third)
        post(g,'second reply')
        expect(a.locator('.bubble p').last).to_have_text('second reply')
        with g.expect_navigation():
            clicked(g,'#lock')
        waitFor(g,'#secret')
        g.once('dialog',lambda d:d.accept())
        clicked(g,'#switch-account')
        waitFor(g,'#app-options')
        assert g.evaluate('!localStorage.mock')
        g.fill('#secret',third)
        clicked(g,'#unlock button')
        skip(g)
        g.uncheck('#remember')
        login(g,"b",False)
        waitFor(g,'#thread')
        expect(g.locator('#library-dialog')).to_be_hidden()
        expect(g.locator('#secret')).to_be_empty()
        assert g.evaluate('!localStorage.mock')
        print('Sign out, optional remember and code-first login passed',flush=True)
        clicked(a,'#end')
        clicked(a,'#delete-room')
        waitFor(a,'.invalid')
        for suffix in ('a','b'):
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
        print('Live smoke test encountered an issue',errors,flush=True)
        for p in pages:
            if p.is_closed(): continue
            try:
                describe(p)
                if p.locator('#thread').is_visible():
                    for dialog in ['#confirm-removal','#storage-dialog']:
                        if p.locator(dialog).is_visible(): p.keyboard.press('Escape')
                    clicked(p,'#end')
                    clicked(p,'#delete-room')
                    waitFor(p,'.invalid')
                    print('Closed QA chat',flush=True)
                    break
            except Exception: pass
        for suffix in ('a','b'):
            clean=page()
            try:
                goto(clean,base+'#chats')
                login(clean,suffix,False)
                waitFor(clean,'#remove-profile')
                clean.on("dialog",lambda dialog: dialog.accept())
                with clean.expect_navigation():
                    clicked(clean,'#remove-profile')
                print('Removed QA profile',suffix,flush=True)
            except Exception:
                print('Could not verify QA profile',suffix,flush=True)
            clean.close()
        raise
    finally:
        b.close()
