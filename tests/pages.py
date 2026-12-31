import sys,base64,json,threading,hashlib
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
        expect(p.locator('.windows-download')).to_have_text('Download for Windows')
        for link in ['.nav','.how:not(.help-link)']:
            expect(p.locator(link)).to_have_attribute('href','https://love-in-a-pop.joshuaredeem.workers.dev/#app')
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth && document.querySelector("header").offsetHeight < 120')
        if w==390: p.screenshot(path='tests/screenshots/pages-root.png')
        if w==1280: p.screenshot(path='tests/screenshots/pages-windows.png')
        p.close()
    p=b.new_page()
    p.goto(site)
    msi = p.locator('.windows-download').evaluate('e=>e.href')
    installer=p.request.get(msi)
    assert installer.status==200
    expected=Path('downloads/Love-in-a-Pop.msi').read_bytes()
    assert expected.startswith(bytes.fromhex('D0CF11E0A1B11AE1')) and installer.body()==expected
    print("Windows download matches the built installer",flush=True)
    manifest=p.request.get(site+'downloads/latest.json')
    assert manifest.status==200
    release=manifest.json()
    assert release['package']=='com.loveinapop.app' and release['versionCode']>=3
    for suffix in ('','android/'):
        p.goto(site+suffix)
        link=p.locator('a.primary').get_attribute('href')
        assert link.endswith('/downloads/Love-in-a-Pop.apk?v='+release['versionName'])
        expect(p.locator('.fine')).to_contain_text(release['versionName'])
    response=p.request.get(site+'downloads/Love-in-a-Pop.apk?v='+release['versionName'])
    assert response.status==200
    apk=response.body()
    assert len(apk)==release['bytes'] and hashlib.sha256(apk).hexdigest()==release['sha256']
    print('Update feed and both landing pages match the published APK',flush=True)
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
