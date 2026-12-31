"""Live list order and read status with two rooms, two accounts and separate devices."""
import secrets
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = "http://127.0.0.1:8799/"
alias = "shelf" + secrets.token_hex(5)
password = secrets.token_urlsafe(18)
code = secrets.token_urlsafe(13)
errors, events = [], []
out = Path(__file__).parent / "screenshots"
out.mkdir(exist_ok=True)
expect.set_options(timeout=15000)


def visit(path, suffix, signup=False):
    p = browser.new_page(viewport={"width":360, "height":740}, is_mobile=True,
                         has_touch=True, reduced_motion="reduce")
    p.on("pageerror",lambda e: errors.append(str(e)))
    p.add_init_script("localStorage.setItem('love-in-a-pop.guide.v1','yes')")
    if path == "#chats":
        def observe(ws):
            if ws.url.endswith("/shelf-live"):
                ws.on("framereceived",lambda data:events.append(data))
        p.on("websocket",observe)
    p.goto(base+path if path.startswith("#") else path)
    p.click("#signup" if signup else "#signin")
    p.fill("#alias",alias+suffix)
    p.fill("#password",password)
    if signup:
        p.fill("#again",password)
    p.click("#credentials button")
    expect(p.locator("#account")).to_be_hidden()
    if path != "#chats":
        p.fill("#secret",code)
        p.click("#unlock button")
        if "#chat=" in path:
            expect(p.locator(".greeting")).to_have_text("One little letter")
            p.click(".unseal")
        expect(p.locator("#thread")).to_be_visible()
    return p


def send(p,text):
    p.fill("#say",text)
    with p.expect_response("**/send") as sent:
        p.click("#send-now")
    assert sent.value.ok


def assert_rows(p,names,counts):
    expect(p.locator("#shelf strong")).to_have_text(names)
    expect(p.locator("#shelf .unread-count")).to_have_text([str(i) if i else "" for i in counts])
    for i,n in enumerate(counts):
        badge=p.locator("#shelf .unread-count").nth(i)
        if n:
            expect(badge).to_be_visible()
            expect(badge).to_have_attribute("aria-label",str(n)+(" unread message" if n==1 else " unread messages"))
        else:
            expect(badge).to_be_hidden()


with sync_playwright() as engine:
    browser=engine.chromium.launch()
    shelf=visit("#chats","a",True)
    expect(shelf.locator("#remove-profile")).to_be_visible()
    links=[]
    for name in ["Amara","Jamie"]:
        links.append(shelf.evaluate("""([name,pass]) =>
            Rooms.create({name,from:"Morgan",text:"One little letter"},true,pass)
        """,[name,code]))
    assert_rows(shelf,["Jamie","Amara"],[0,0])
    earlier=visit(links[0]["url"],"b",True)
    later=visit(links[1]["url"],"b")
    send(earlier,"First message")
    send(earlier,"Second message")
    assert_rows(shelf,["Amara","Jamie"],[2,0])
    shelf.click('[data-filter="unread"]')
    expect(shelf.locator('#shelf .chat-row:visible strong')).to_have_text(['Amara'])
    expect(earlier.locator(".receipt").last).to_have_attribute("aria-label","Sent")
    send(later,"Latest message")
    assert_rows(shelf,["Jamie","Amara"],[1,2])
    expect(shelf.locator('#shelf .chat-row:visible strong')).to_have_text(['Jamie','Amara'])
    shelf.click('[data-filter="all"]')
    expect(shelf.locator('#shelf')).not_to_contain_text('Latest message')
    assert events and set(events)=={"refresh"}
    print("Live arrival, position and counts passed without marking the list read")
    for width,height in [(320,600),(390,844),(768,1024),(1280,800)]:
        shelf.set_viewport_size({"width":width,"height":height})
        assert shelf.locator("#library-dialog").evaluate("e=>e.scrollWidth <= e.clientWidth")
        if width==390:
            shelf.screenshot(path=out / "chat-unread.png")
    shelf.context.set_offline(True)
    owner=visit(links[0]["mine"],"a")
    expect(earlier.locator(".receipt").last).to_have_attribute("aria-label","Read")
    shelf.context.set_offline(False)
    assert_rows(shelf,["Jamie","Amara"],[1,0])
    send(owner,"From the other device")
    assert_rows(shelf,["Amara","Jamie"],[0,1])
    print("Other-device read, reconnect, outgoing latest and no self count passed")
    later.select_option("#lifetime","5")
    send(later,"Secret once")
    assert_rows(shelf,["Jamie","Amara"],[2,0])
    reader=visit(links[1]["mine"],"a")
    assert_rows(shelf,["Jamie","Amara"],[1,0])
    reader.locator(".bubble:not(.sent) button:not(.reply):not(.quote):not(.message-menu):not(.voice-speed)").click()
    expect(reader.locator("#single")).to_have_text("Secret once")
    assert_rows(shelf,["Amara","Jamie"],[0,0])
    print("View-once stayed unread until opened and removed from sort order")
    for p in [earlier,later]:
        p.click("#chat-more")
        p.click("#end")
        p.click("#delete-room")
        expect(p.locator(".invalid")).to_be_visible()
    expect(shelf.locator("#shelf strong")).to_have_count(0)
    for p in [shelf,visit("#chats","b")]:
        expect(p.locator("#remove-profile")).to_be_visible()
        p.on("dialog",lambda d:d.accept())
        with p.expect_navigation():
            p.click("#remove-profile")
    assert not errors,errors
    browser.close()
print("Ending both chats removed their badges. Temporary profiles deleted.")
