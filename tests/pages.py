import sys,base64,json,threading
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
class Static(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
if len(sys.argv)>1:
    site=sys.argv[1]
else:
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Static,directory=str(Path.cwd())))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    site='http://127.0.0.1:'+str(server.server_port)+'/'
with sync_playwright() as pw:
    b=pw.chromium.launch()
    for w,h in [(320,640),(390,844),(768,1024),(1280,800)]:
        p=b.new_page(viewport={'width':w,'height':h},is_mobile=w<600)
        p.goto(site)
        p.evaluate('document.fonts.ready')
        assert p.url==site
        expect(p.locator('.primary')).to_contain_text('Download Android APK')
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth && document.querySelector("header").offsetHeight < 120')
        if w==390: p.screenshot(path='tests/screenshots/pages-root.png')
        p.close()
    p=b.new_page()
    p.goto(site)
    p.locator('.write').click()
    expect(p.locator('#composer')).to_be_visible()
    p.goto(site+'#create')
    expect(p.locator('#composer')).to_be_visible()
    p.goto(site)
    params=base64.urlsafe_b64encode(json.dumps(['Jasmine','Remember this letter','Alex']).encode()).decode().rstrip('=')
    p.goto(site+'#note='+params)
    expect(p.locator('#address')).to_contain_text('Jasmine')
    assert p.url.endswith('#note='+params)
    p.locator('.unseal').click()
    expect(p.locator('.greeting')).to_contain_text('Remember this letter')
    b.close()
    print("Root landing, editor, old #create and old #note links passed")
