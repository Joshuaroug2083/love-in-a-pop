"""Two members, separate account lists and a browser tab on the local Worker."""
from playwright.sync_api import sync_playwright, expect
from pathlib import Path
from features import check_composer
import secrets, sys
base="http://127.0.0.1:8799/"
prefix="prefs"+secrets.token_hex(4)
password=secrets.token_urlsafe(16)
code=secrets.token_urlsafe(12)
out=Path("tests/screenshots")
out.mkdir(exist_ok=True)
errors=[]
expect.set_options(timeout=18000)

def visit(suffix,signup=False,invite=None):
    p=browser.new_page(viewport={"width":390,"height":844},reduced_motion="reduce")
    p.on("pageerror",lambda exc:errors.append(str(exc)))
    p.add_init_script("""localStorage.setItem('love-in-a-pop.guide.v1','yes');
        window.taps=0;window.effects=[];const start=AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start=function(...args){
            effects.push(this.buffer.duration);
            if(this.buffer.duration<.1) taps++;
            return start.apply(this,args)
        }""")
    p.goto(invite or base+'#app')
    if not invite: p.click('#choose-chat')
    p.click('#signup' if signup else '#signin')
    p.fill('#alias',prefix+suffix)
    p.fill('#password',password)
    if signup:p.fill('#again',password)
    p.click('#credentials button')
    expect(p.locator('#account')).to_be_hidden()
    return p

def unlock(p):
    p.fill('#secret',code)
    p.click('#unlock button')

def rename(p,mine,nick):
    p.click('#chat-more')
    p.click('#chat-settings')
    if mine:
        p.uncheck('#hide-name')
        p.fill('#shared-name',mine)
    else: p.check('#hide-name')
    p.fill('#private-name',nick)
    with p.expect_response("**/chat-labels") as r:
        p.click('#name-settings button')
    expect(p.locator('#chat-preferences')).to_be_hidden()
    assert r.value.status==200
    for name in [mine,nick]:
        if name: assert name not in r.value.request.post_data and name not in r.value.text()
    return r.value.json()['labels']

def stable(p):
    p.wait_for_timeout(250)
    n=p.evaluate('taps')
    p.wait_for_timeout(650)
    assert p.evaluate('taps')==n

with sync_playwright() as engine:
    browser=engine.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    a=visit("a",True)
    link=a.evaluate("""code=>Rooms.create({name:"Robin",from:"Sam",text:"Hello"},true,code).then(x=>x.url)""",code)
    a.click('#shelf strong')
    unlock(a)
    b=visit('b',True,link)
    unlock(b)
    expect(b.locator('.greeting')).to_have_text("Hello")
    b.click('.unseal')
    expect(a.locator('#connection')).to_have_text('Online')
    a.fill('#say','Hello')
    expect(b.locator('#connection')).to_have_text('Typing…')
    b.wait_for_timeout(750)
    assert b.evaluate("window.taps")>1
    a.click('#send-now')
    expect(b.locator('.bubble p')).to_have_text('Hello')
    stable(b)
    b.click('#chat-more')
    b.click('#chat-settings')
    for w,h in [(320,568),(390,844),(640,780),(1280,800)]:
        b.set_viewport_size({"width":w,"height":h})
        assert b.locator('#chat-preferences').evaluate("e=>e.scrollWidth<=e.clientWidth")
        if w==390:b.screenshot(path=out/'settings.png')
    expect(b.locator('#typing-style')).to_have_value('soft')
    lengths=set()
    for choice in ['click_001','switch_001','drop_002','glass_005','pluck_001','tick_002']:
        b.evaluate("effects.length=0")
        b.select_option('#typing-style',choice)
        for _ in range(70):
            b.wait_for_timeout(70)
            if b.evaluate("effects.length>=4"):break
        assert b.evaluate("effects.length>=4"),choice
        lengths.add(b.evaluate("effects.at(-1)"))
    assert len(lengths)==6
    b.uncheck('#typing-sound')
    b.evaluate("effects.length=0")
    b.click("#preview-typing")
    b.wait_for_timeout(500)
    assert b.evaluate("effects.length>=2")
    print("All six CC0 clips decoded and previewed separately, explicit preview while disabled passed",flush=True)
    b.click('#chat-preferences .close')
    a.fill('#say','New draft')
    expect(b.locator('#connection')).to_have_text('Typing…')
    stable(b)
    a.fill('#say','')
    print("Typing sounds, pause on send, independent mute and responsive settings passed",flush=True)
    la,lb=visit("a"),visit("b")
    labels=rename(a,'Sunny','My star')
    expect(la.locator('#shelf strong')).to_have_text('My star')
    expect(lb.locator('#shelf strong')).to_have_text('Sunny')
    expect(b.locator('#thread-title')).to_have_text('Sunny')
    expect(b.locator('.bubble .sender-name')).to_have_text('Sunny')
    b.click('.reply')
    expect(b.locator('#reply-text')).to_contain_text('Sunny')
    b.click('#cancel-reply')
    peer=rename(b,'River','My person')
    assert labels['nick'] not in str(peer)
    expect(lb.locator('#shelf strong')).to_have_text('My person')
    expect(a.locator('#thread-title')).to_have_text('My star')
    rename(a,'','')
    expect(la.locator('#shelf strong')).to_have_text('River')
    expect(b.locator('#thread-title')).to_have_text('My person')
    rename(b,'River','')
    expect(lb.locator('#shelf strong')).to_have_text('Anonymous')
    expect(b.locator('#thread-title')).to_have_text('Anonymous')
    rename(b,'River','Private title')
    b.reload()
    unlock(b)
    expect(b.locator('#thread-title')).to_have_text('Private title')
    expect(b.locator('#typing-style')).to_have_value('tick_002')
    expect(b.locator('#typing-sound')).not_to_be_checked()
    expect(b.locator('#stream')).to_contain_text('Hello')
    print('Both directions, private names, list updates, anonymity, reset and browser reload passed',flush=True)
    check_composer(a,b,out)
    a.click('#chat-more')
    a.click('#end')
    a.click('#delete-room')
    for p in [la,lb]:
        expect(p.locator('#remove-profile')).to_be_visible()
        p.on('dialog',lambda d:d.accept())
        with p.expect_navigation(): p.click('#remove-profile')
    browser.close()
    assert not errors,errors
