from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import sys,time
base='http://127.0.0.1:8799/'
plain=base
with sync_playwright() as engine:
    b=engine.chromium.launch()
    p=b.new_page(viewport={'width':390,'height':844},reduced_motion="reduce")
    p.on('pageerror',lambda e: print(e))
    p.goto(plain+'#create')
    p.click('#skip')
    p.fill('#recipient','Test')
    p.fill('#message','A test love letter.')
    p.click('#compose [type=submit]')
    expect(p.locator('#ready')).to_be_visible()
    original=p.locator('#link').input_value()
    p.click('#edit')
    p.fill('#sender','Jamie')
    p.click('#compose [type=submit]')
    signed=p.locator('#link').input_value()
    for idx,url in enumerate([original,signed]):
        preview=b.new_page(reduced_motion='reduce')
        preview.goto(url)
        preview.click('.unseal')
        expect(preview.locator('.letter')).to_be_visible()
        assert preview.locator('.signature').is_visible()==bool(idx)
        preview.close()
    print('Anonymous, backward-compatible and signed letters OK',flush=True)
    p.click('#edit')
    p.click('[data-mode=once]')
    expect(p.locator('[data-mode=once]')).to_have_attribute('aria-pressed','true',timeout=15000)
    if p.locator('#guide').is_visible(): p.click('#skip')
    assert p.locator('#sender').input_value()=='Jamie'
    p.click('#compose [type=submit]')
    expect(p.locator('#ready')).to_be_visible(timeout=15000)
    url=p.locator('#link').input_value()
    assert '#once=' in url
    p.click('#preview')
    p.click('.unseal')
    expect(p.locator('.letter')).to_be_visible()
    p.click('#back')
    readers=[b.new_page(reduced_motion='reduce') for i in range(2)]
    for r in readers:r.goto(url)
    for r in readers:r.evaluate("document.querySelector('.unseal').click()")
    for r in readers:expect(r.locator('.letter:visible,.invalid:visible')).to_have_count(1,timeout=18000)
    assert sum(r.locator('.letter').is_visible() for r in readers)==1
    for r in readers:
        if r.locator('.letter').is_visible():
            assert r.locator('#signed').text_content()=='Jamie'
            r.click('.unseal')
            assert 'A test love letter' not in r.locator('body').text_content()
    print("Open-once race: exactly one successful read after preview, cleared on close",flush=True)
    b.close()
