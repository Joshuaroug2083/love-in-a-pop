"""End-to-end messaging, capacity notice, preserved draft and automatic recovery."""
import sys
import time
from pathlib import Path

test=Path(__file__).with_name("multiple.py").read_text(encoding="utf8")
exec(test[:test.index("with sync_playwright() as engine:")])
test=Path(__file__).with_name("paste.py").read_text(encoding="utf8")
exec(test[test.index("def close_accounts"):test.index("image=['pasted")])
live = "--live" in sys.argv
if live:
    base = "https://love-in-a-pop.joshuaredeem.workers.dev/"

def delivered(sender,receiver,text):
    receiver.bring_to_front()
    expect(receiver.locator(".bubble:not(.sent) p").last).to_have_text(text)
    expect(sender.locator(".sent .receipt").last).to_have_attribute("aria-label","Read")

def pause(route):
    route.fulfill(status=503,headers={"Retry-After":"2"},
                  json={"error":"daily_capacity","resetAt":int(time.time()*1000)+2000})

def inbox(p,body=None):
    return p.evaluate("""async ([headers,body])=>{
        const response = await fetch('/api/inbox',{method:'POST',credentials:'omit',
            headers,body:JSON.stringify({offset:0,...body})});
        if(!response.ok) throw Error('Inbox '+response.status);
        const data=await response.json();
        return {hit:response.headers.get('server-timing')?.includes('cache hit') || false,
                unread:data.items.reduce((sum,item)=>sum+item.count,0)};
    }""",[auth,body or {}])

with sync_playwright() as engine:
    browser=engine.chromium.launch()
    a,b=page(),page()
    auth={}
    def capture_test_login(req):
        if req.url.endswith("/api/register"):
            auth.update({key:value for key,value in req.headers.items()
                         if key in {"x-user","x-login","content-type"}})
    b.on("request",capture_test_login)
    a.goto(base+"#app")
    a.click("#app-create")
    login(a,"a",True)
    link=create(a,"River",first)
    a.click("#visit-mine")
    unlock(a,first)
    join(b,link,"b",first)
    try:
        text="First message"
        if "--cache" in sys.argv:
            for _ in range(5):
                check=inbox(b)
                assert check["unread"]==0
                if check["hit"]: break
                b.wait_for_timeout(650)
            assert check["hit"],"Cache did not return a confirmed hit"
            print("Confirmed Redis hit for the authenticated empty inbox.",flush=True)
            back(b)
        if not live:
            a.bring_to_front()
            a.route("**/send",pause,times=1)
            a.fill("#say",text)
            a.click("#send-now")
            expect(a.locator("#capacity-notice")).to_contain_text("free limit")
            expect(a.locator("#chat-status")).to_contain_text("Tap Send again")
            expect(a.locator("#say")).to_have_value(text)
            expect(a.locator("#capacity-notice")).to_have_text("",timeout=7500)
            expect(a.locator("#chat-status")).to_contain_text("Chats are back")
            expect(a.locator("#say")).to_have_value(text)
            expect(a.locator(".sent")).to_have_count(0)
            print("Paused send preserved the draft. Sync resumed automatically without replay.",flush=True)
        send(a,text)
        if "--cache" in sys.argv:
            expect(b.locator("#shelf strong").first).to_be_visible()
            for _ in range(10):
                if inbox(b)=={"hit":False,"unread":1}: break
                b.wait_for_timeout(250)
            else: raise AssertionError("Fresh message missing from inbox")
            print("New message invalidated the cached empty inbox.",flush=True)
            switch(b,"Jules")
        delivered(a,b,text)
        send(b,"Reply")
        delivered(b,a,"Reply")
        expect(a.locator(".bubble.sent")).to_have_count(1)
        expect(b.locator(".bubble.sent")).to_have_count(1)
        assert not errors,errors
        print("Both users received exactly one message and both read receipts arrived.",flush=True)
    finally:
        close_accounts()
        print("Test conversation and both temporary accounts removed.",flush=True)
        browser.close()
