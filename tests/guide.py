from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import sys
out=Path(__file__).parent / "screenshots"
out.mkdir(exist_ok=True)
base="http://127.0.0.1:8799/"
with sync_playwright() as engine:
    b=engine.chromium.launch()
    errors=[]
    for w,h in [(390,844),(320,568),(1280,800)]:
        p=b.new_page(viewport={'width':w,'height':h},is_mobile=w<500,has_touch=w<500,reduced_motion='reduce')
        p.set_default_timeout(8000)
        p.on('pageerror',lambda e: errors.append(str(e)))
        p.add_init_script("""window.readAloud=[];const speak=speechSynthesis.speak.bind(speechSynthesis);speechSynthesis.speak=function(u){readAloud.push(u.text);speak(u)};""")
        p.goto(base+'#create',timeout=20000)
        expect(p.locator('#guide')).to_be_visible()
        p.evaluate('document.fonts.ready')
        if "screenshots" in sys.argv: p.screenshot(path=out/('intro'+str(w)+'.png'))
        p.click('#forward')
        expect(p.locator('#guide-title')).to_have_text("Send the link")
        if "screenshots" in sys.argv: p.screenshot(path=out/('help'+str(w)+'.png'))
        if w==390:
            print('voices',p.evaluate('speechSynthesis.getVoices().length'))
            p.click('#listen')
            p.wait_for_timeout(2700)
            print('narration',p.evaluate('[readAloud.length,speechSynthesis.speaking]'),p.locator('#voice-error').text_content(),flush=True)
            assert p.evaluate('readAloud.length>=1')
            p.click('#previous')
            p.wait_for_timeout(1300)
            assert p.evaluate('!speechSynthesis.speaking && document.querySelector("#listen").getAttribute("aria-pressed")==="true"')
        p.click('#finish')
        p.reload()
        expect(p.locator('#composer')).to_be_visible()
        expect(p.locator('#guide')).to_be_hidden()
        if "screenshots" in sys.argv: p.screenshot(path=out/('creator'+str(w)+'.png'))
        p.fill('#recipient','Sky')
        p.fill('#message','This is my letter')
        p.click('#compose [type=submit]')
        p.click('#explain-share')
        expect(p.locator('#guide-title')).to_have_text("Send the link")
        p.select_option('#topic','5')
        expect(p.locator('#guide-title')).to_have_text('Make it disappear')
        p.click('#skip')
        p.click('#composer .close')
        if "screenshots" in sys.argv: p.screenshot(path=out/('fresh'+str(w)+'.png'))
        p.click('.home-help')
        expect(p.locator('#guide')).to_be_visible()
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        print(w,'guide OK',flush=True)
        p.close()
    assert not errors,errors
    b.close()
