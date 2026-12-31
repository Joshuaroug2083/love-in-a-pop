"""One account, two separate invitations, and local message sound preferences."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from secrets import token_hex

base = "http://127.0.0.1:8799/"
password = token_hex(10)
first, second = token_hex(7), token_hex(7)
prefix = 'many' + token_hex(4)
errors = []
out = Path('tests/screenshots')
out.mkdir(exist_ok=True)
expect.set_options(timeout=18000)


def page(native=False):
    p = browser.new_page(viewport={"width":390,"height":844},reduced_motion='reduce')
    p.set_default_timeout(18000)
    p.on("pageerror", lambda err:errors.append(str(err)))
    p.add_init_script("""localStorage.setItem('love-in-a-pop.guide.v1','yes');
        window.effects=[];
        const start=AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start=function(...args){
          effects.push(this.buffer.duration);return start.apply(this,args)
        };
    """)
    if native:
        p.add_init_script("""window.LoveDevice={postMessage(value){
          const {seq,op,...data}=JSON.parse(value);
          if(op==='save')localStorage.mock=JSON.stringify(data);
          if(op==='last')localStorage.mock=JSON.stringify({...JSON.parse(localStorage.mock),last:data.room});
          if(op==='sound')localStorage.choice=data.choice;
          if(op==='clear')localStorage.removeItem('mock');
          queueMicrotask(()=>this.onmessage({data:JSON.stringify({ok:true,seq,versionCode:7,profile:JSON.parse(localStorage.mock||'{}')})}));
        }}""")
    return p


def login(p, who, signup=False):
    p.click('#signup' if signup else '#signin')
    p.fill('#alias',prefix+who)
    p.fill('#password',password)
    if signup:p.fill('#again',password)
    p.click('#credentials button')
    expect(p.locator('#account')).to_be_hidden()


def create(p, name, code):
    expect(p.locator('#invite-profile')).to_contain_text(prefix+'a')
    expect(p.locator('#recipient')).to_have_value('')
    expect(p.locator('#message')).to_have_value('')
    expect(p.locator('#pass')).to_have_value('')
    p.fill('#recipient',name)
    p.fill('#sender','Jules')
    p.fill('#message','For '+name)
    p.fill('#pass',code)
    p.click('#compose .primary')
    expect(p.locator('#ready')).to_be_visible()
    return p.input_value('#link')


def unlock(p, code):
    p.fill('#secret',code)
    p.click('#unlock button')


def join(p, url, who, code):
    p.goto(url)
    login(p,who,True)
    unlock(p,code)
    expect(p.locator('.greeting')).to_be_visible()
    p.click('.unseal')
    expect(p.locator('#thread-title')).to_have_text('Jules')


def send(p,text):
    p.fill('#say',text)
    p.click('#send-now')
    expect(p.locator('.sent p').last).to_have_text(text)


def back(p):
    p.click('#back-chats')
    expect(p.locator('#shelf strong').first).to_be_visible()


def select(p, name, code):
    p.locator('#shelf strong',has_text=name).click()
    expect(p.locator('#gate-title')).to_have_text(name)
    expect(p.locator('#secret')).to_be_visible()
    expect(p.locator('#secret')).to_have_value('')
    unlock(p,code)
    expect(p.locator('#thread-title')).to_have_text(name)


def switch(p, name):
    # No code input, no repeated key derivation. Check access again before
    # showing the thread, even for a chat the user already opened.
    requests=[]
    def log(req):
        if req.url.endswith('/key'): requests.append(req.url)
    p.on('request',log)
    p.evaluate("""()=>{
        window.gates=0;
        const gate=document.querySelector('#gate');
        gate.showModal=()=>{window.gates++;HTMLDialogElement.prototype.showModal.call(gate)};
    }""")
    with p.expect_response("**/open") as response:
        p.locator('#shelf strong',has_text=name).click()
    assert response.value.ok and not requests
    p.remove_listener('request',log)
    expect(p.locator('#thread-title')).to_have_text(name)
    expect(p.locator('#gate')).to_be_hidden()
    assert p.evaluate("window.gates") == 0


def check_sounds(a,c):
    a.click('#chat-more')
    a.click('#chat-settings')
    a.uncheck('#typing-sound')
    durations=set()
    for style in ['bubbles','crystal','bounce','spark','pulse','doublepop']:
        a.select_option('#message-style',style)
        expect(a.locator('#preview-message')).to_be_enabled()
        a.wait_for_timeout(350)
        a.evaluate('effects.length=0')
        a.click('#preview-message')
        for _ in range(45):
            if a.evaluate('effects.length'):break
            a.wait_for_timeout(100)
        assert a.evaluate('effects.length'),style
        durations.add(a.evaluate('effects.at(-1)'))
        assert a.evaluate('localStorage.choice') == style
    assert len(durations)==6,durations
    a.select_option('#message-style','silent')
    expect(a.locator('#preview-message')).to_be_disabled()
    a.click('#chat-preferences .close')
    a.evaluate('effects.length=0')
    send(c,'Quiet hello')
    expect(a.locator('.bubble p').last).to_have_text('Quiet hello')
    a.wait_for_timeout(600)
    assert not a.evaluate('effects.length')
    a.click('#chat-more')
    a.click('#chat-settings')
    a.select_option('#message-style','crystal')
    a.wait_for_timeout(500)
    length=a.evaluate('effects.at(-1)')
    a.screenshot(path=out/'message-choice.png')
    a.click('#chat-preferences .close')
    a.evaluate('effects.length=0')
    send(c,'Another hello')
    expect(a.locator('.bubble p').last).to_have_text('Another hello')
    a.wait_for_timeout(600)
    assert a.evaluate('effects')==[length]
    print("Six distinct previews, silent mode, native preference and actual notification match passed",flush=True)


with sync_playwright() as engine:
    browser=engine.chromium.launch()
    a,b,c=page(True),page(),page()
    a.goto(base+'#app')
    a.click('#choose-chat')
    login(a,'a',True)
    a.click('#new-chat')
    one=create(a,'River',first)
    a.click('#visit-mine')
    unlock(a,first)
    expect(a.locator('#thread-title')).to_have_text('River')
    back(a)
    expect(a.locator('#shelf')).to_contain_text('Waiting to join')
    join(b,one,'b',first)
    expect(a.locator('#shelf')).to_contain_text('Joined')
    switch(a,'River')
    send(a,"Only for River")
    expect(b.locator('.bubble p')).to_have_text('Only for River')
    a.click('#chat-more')
    a.click('#another-chat')
    two=create(a,'Robin',second)
    a.click('#ready-chats')
    expect(a.locator('#shelf strong')).to_have_count(2)
    expect(a.locator('#shelf')).to_contain_text('Waiting to join')
    a.screenshot(path=out/'two-conversations.png')
    a.set_viewport_size({'width':320,'height':568})
    assert a.locator('#library-dialog').evaluate('e=>e.scrollWidth<=e.clientWidth')
    a.screenshot(path=out/'narrow-inbox.png')
    a.set_viewport_size({'width':390,'height':844})
    a.click('[data-filter="waiting"]')
    expect(a.locator('#shelf .chat-row:visible strong')).to_have_text(['Robin'])
    a.fill('#chat-search','river')
    expect(a.locator('#empty-search')).to_be_visible()
    a.click('[data-filter="all"]')
    expect(a.locator('#shelf .chat-row:visible strong')).to_have_text(['River'])
    a.fill('#chat-search','')
    a.click('#join-existing')
    expect(a.locator('#paste-link')).to_be_focused()
    a.click('#choose-chat')
    assert a.evaluate('Rooms.back()')
    expect(a.locator('#library-dialog')).to_be_hidden()
    a.click('#choose-chat')
    a.click('#library-dialog .close')
    a.click('#app-create')
    expect(a.locator('#invite-profile')).to_contain_text(prefix+'a')
    a.click('#composer .close')
    expect(a.locator('#shelf strong')).to_have_count(2)
    a.click('#library-dialog .close')
    a.click('#choose-chat')
    select(a,'Robin',second)
    expect(a.locator('#stream')).not_to_contain_text('Only for River')
    send(a,"Before you join")
    join(c,two,'c',second)
    expect(c.locator('.bubble p')).to_have_text('Before you join')
    print("New invitation from inside a conversation, joined state and separate histories passed",flush=True)
    check_sounds(a,c)
    back(a)
    expect(a.locator('#lock-inbox')).to_be_visible()
    switch(a,'River')
    expect(a.locator('#stream')).to_contain_text('Only for River')
    expect(a.locator('#stream')).not_to_contain_text('Another hello')
    back(a)
    switch(a,'Robin')
    expect(a.locator('#stream')).to_contain_text('Another hello')
    stored=a.evaluate("JSON.stringify([localStorage,sessionStorage])")
    assert not any(v in stored for v in (first,second,'Only for River','Another hello'))
    print("Both unlocked chats switched directly, independent of stored account and messages",flush=True)
    with a.expect_navigation():
        a.click('#lock')
    expect(a.locator('#gate-status')).to_contain_text('choose the chat')
    expect(a.locator('#message-style')).to_have_value('crystal')
    unlock(a,first)
    a.locator('#shelf strong',has_text='River').click()
    expect(a.locator('#thread-title')).to_have_text('River')
    back(a)
    a.locator('#shelf strong',has_text='Robin').click()
    unlock(a,first)
    expect(a.locator('#gate-status')).to_contain_text('My chats')
    a.screenshot(path=out/'switch-code.png')
    a.click('#choose-chat')
    select(a,'Robin',second)
    expect(a.locator('#stream')).not_to_contain_text('Only for River')
    back(a)
    with a.expect_navigation():
        a.click('#lock-inbox')
    expect(a.locator('#lock-gate')).to_be_hidden()
    a.click('#app-create')
    expect(a.locator('#pass')).to_be_visible()
    a.click('#composer .close')
    expect(a.locator('#shelf strong')).to_have_count(2)
    print("Remembered account, wrong code recovery, named selection, no repeat registration passed",flush=True)
    a.reload()
    expect(a.locator('#library-title')).to_have_text('My chats')
    expect(a.locator('#shelf strong')).to_have_count(2)
    expect(a.locator('#secret')).to_have_value('')
    select(a,'River',first)
    assert a.evaluate('Rooms.back()')
    expect(a.locator('#shelf strong')).to_have_count(2)
    print("Remembered multi-chat inbox, search, filters, join by link and Android Back passed",flush=True)
    # An existing signed-in creator follows the exact same link sent to the recipient.
    other=page()
    other.goto(two)
    other.uncheck('#remember')
    login(other,'a')
    unlock(other,second)
    expect(other.locator('#thread-title')).to_have_text("Robin")
    expect(other.locator('#stream')).to_contain_text("Before you join")
    other.reload()
    expect(other.locator('#choose-chat')).to_be_visible()
    other.click('#app-create')
    expect(other.locator('#signin')).to_have_attribute('aria-pressed','true')
    expect(other.locator('#alias')).to_have_value(prefix+'a')
    other.close()
    print("Sender reopens shared link, tab-only session offers existing sign-in for full access",flush=True)
    # The first recipient can also join a different person's chat on the
    # same signed-in device, without signing up or replacing the first one.
    third=token_hex(7)
    back(c)
    c.click('#new-chat')
    c.fill('#recipient','River')
    c.fill('#sender','Robin')
    c.fill('#message','Another conversation')
    c.fill('#pass',third)
    c.click('#compose .primary')
    expect(c.locator('#ready')).to_be_visible()
    invitation=c.input_value('#link')
    c.click('#ready-chats')
    back(b)
    b.click('#join-existing')
    b.fill('#paste-link',invitation)
    b.click('#paste-invite')
    expect(b.locator('#gate-account')).to_contain_text(prefix+'b')
    unlock(b,third)
    b.click('.unseal')
    expect(b.locator('#thread-title')).to_have_text('Robin')
    expect(b.locator('#stream')).not_to_contain_text('Only for River')
    back(b)
    expect(b.locator('#shelf strong')).to_have_count(2)
    switch(b,'Jules')
    expect(b.locator('#stream')).to_contain_text('Only for River')
    back(b)
    switch(b,'Robin')
    switch(c,'Jules')
    switch(a,'River')
    print("Same recipient accepted a second person's link, switched conversations and kept the first history",flush=True)
    replacement=token_hex(7)
    a.click('#chat-more')
    a.click('#change-code')
    a.fill('#current-code',first)
    a.fill('#new-code',replacement)
    a.fill('#repeat-code',replacement)
    a.click('#change-form button')
    expect(a.locator('#gate-status')).to_contain_text('code changed')
    unlock(a,replacement)
    expect(a.locator('#stream')).to_contain_text('Only for River')
    back(b)
    with b.expect_response('**/open') as attempt:
        b.locator('#shelf strong',has_text='Jules').click()
    assert attempt.value.status==428
    expect(b.locator('#gate-status')).to_contain_text('code changed')
    expect(b.locator('#secret')).to_be_visible()
    expect(b.locator('#thread')).to_be_hidden()
    expect(b.locator('#stream')).not_to_contain_text('Only for River')
    b.click('#choose-chat')
    switch(b,'Robin')
    back(b)
    select(b,'Jules',replacement)
    print("Changing the code while a chat is inactive invalidates just that unlock",flush=True)
    back(b)
    # Hold a real response until after Lock all. It must never reopen the chat.
    b.evaluate("""()=>{
        const original=window.fetch;
        const hold=new Promise(resolve=>window.releaseOpen=resolve);
        window.fetch=async(...args)=>{
            const response=await original(...args);
            if (String(args[0]).endsWith('/open')) {
                window.fetch=original;
                await hold;
            }
            return response;
        };
    }""")
    with b.expect_response('**/open'):
        b.locator('#shelf strong',has_text='Robin').click()
    expect(b.locator('#shelf button[aria-busy=true]')).to_be_visible()
    b.click('#lock-inbox')
    b.evaluate("window.releaseOpen()")
    b.wait_for_timeout(300)
    expect(b.locator('#thread')).to_be_hidden()
    expect(b.locator('#secret')).to_be_visible()
    b.click('#choose-chat')
    expect(b.locator('#lock-inbox')).to_be_hidden()
    select(b,'Jules',replacement)
    back(b)
    b.locator('#shelf strong',has_text='Robin').click()
    expect(b.locator('#secret')).to_be_visible()
    b.click('#lock-gate')
    b.click('#choose-chat')
    select(b,'Jules',replacement)
    back(b)
    select(b,'Robin',third)
    print("Lock all works from the browser inbox and code screen without signing out",flush=True)
    for p in [a,b,c]:
        p.click('#chat-more')
        p.click('#end')
        p.click('#delete-room')
        expect(p.locator('.invalid')).to_be_visible()
    for suffix in 'abc':
        p=page()
        p.goto(base+'#chats')
        login(p,suffix)
        expect(p.locator('#remove-profile')).to_be_visible()
        p.on('dialog',lambda d:d.accept())
        with p.expect_response('**/remove-profile') as res:
            p.click('#remove-profile')
        assert res.value.ok
        p.close()
    assert not errors,errors
    browser.close()
