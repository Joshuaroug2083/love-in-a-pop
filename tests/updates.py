"""The old Android builds supply an account bridge without a version number."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8799/"
download = "https://joshuaroug2083.github.io/love-in-a-pop/android/?from=app"
out = Path(__file__).parent / "screenshots"
out.mkdir(exist_ok=True)
errors = []

def launch(width, height, version=None, route="#app", marked=False):
    p = browser.new_page(viewport={"width":width,"height":height},
                         is_mobile=width<600,has_touch=True,reduced_motion="reduce")
    p.on("pageerror",lambda e: errors.append(str(e)))
    if version is not None:
        if marked:
            p.add_init_script("Object.defineProperty(navigator,'userAgent',{value:navigator.userAgent+' LoveInAPop/5'})")
        if version == 0:
            p.add_init_script("document.hasFocus=()=>false")
        p.add_init_script("""
          window.LoveDevice = {postMessage(text) {
            const {op,seq}=JSON.parse(text);
            if (op !== "read") throw Error("Unexpected bridge operation");
            const data={seq,ok:true,profile:{}};
            if (VERSION > 0) data.versionCode=VERSION;
            if (VERSION < 0 || window.localStorage.slowBridge) return;
            queueMicrotask(()=>this.onmessage({data:JSON.stringify(data)}));
          }};
        """.replace("VERSION",str(version)))
    p.goto(base+route)
    return p

with sync_playwright() as engine:
    browser = engine.chromium.launch()
    for w,h in [(320,520),(390,844),(768,1024),(1280,800)]:
        p = launch(w,h,0)
        prompt = p.locator("#app-upgrade")
        expect(prompt).to_be_visible()
        p.evaluate("window.dispatchEvent(new Event('blur'))")
        expect(prompt).to_be_visible()
        expect(p.locator("#upgrade-now")).to_have_attribute("href",download)
        expect(p.locator("#upgrade-now")).to_be_focused()
        p.evaluate('document.fonts.ready')
        assert prompt.evaluate('e=>e.scrollWidth<=e.clientWidth && e.scrollHeight<=e.clientHeight')
        for selector in ["#upgrade-now","#upgrade-later"]:
            assert p.locator(selector).bounding_box()["height"] >= 44
        if w in (320,390):
            p.screenshot(path=out/f"update-{w}.png")
        if w==320:
            p.keyboard.press("Tab")
            expect(p.locator("#upgrade-later")).to_be_focused()
            p.keyboard.press("Escape")
        elif w==768:
            assert p.evaluate("Rooms.back()")
        else:
            p.locator("#upgrade-later").tap()
        expect(p.locator("#gate")).to_be_visible()
        expect(prompt).to_be_hidden()
        p.reload()
        expect(p.locator("#gate")).to_be_visible()
        expect(prompt).to_be_hidden()
        p.evaluate("localStorage.setItem('love-in-a-pop.upgrade-reminder','1')")
        p.reload()
        expect(prompt).to_be_visible()
        p.route(download,lambda route: route.fulfill(body="Official download"))
        with p.expect_request(download):
            p.locator("#upgrade-now").tap()
        p.close()
    for version,route in [(4,"#app"),(5,"#app-alert"),(None,"#app")]:
        p=launch(390,844,version,route)
        expect(p.locator("#gate")).to_be_visible()
        expect(p.locator("#app-upgrade")).to_be_hidden()
        expect(p.locator("#gate .app-updates")).to_have_count(1)
        assert p.locator("#gate .app-updates").is_visible() == (version is not None)
        p.close()
    p=launch(390,844,0,"#app-alert")
    expect(p.locator("#app-upgrade")).to_be_visible()
    p.close()
    p=launch(390,844,-1)
    expect(p.locator("#app-upgrade")).to_be_visible(timeout=15000)
    p.close()
    p=launch(390,844,-1,marked=True)
    expect(p.locator("#gate")).to_be_visible(timeout=15000)
    expect(p.locator("#app-upgrade")).to_be_hidden()
    p.close()
    p=launch(390,844,4)
    expect(p.locator("#gate")).to_be_visible()
    p.evaluate("localStorage.slowBridge='1'")
    p.reload()
    expect(p.locator("#gate")).to_be_visible(timeout=15000)
    expect(p.locator("#app-upgrade")).to_be_hidden()
    p.close()
    browser.close()
assert not errors, errors
print("Legacy prompts, reminder, update destination, current app, web, Back and notification entry passed.")
