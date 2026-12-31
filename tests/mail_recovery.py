"""Prepare a disposable local Worker with fake Brevo transport, or test it."""
from pathlib import Path
import sys, secrets, json

if '--prepare' in sys.argv:
    folder=Path('.wrangler')
    folder.mkdir(exist_ok=True)
    test=json.loads(Path('wrangler.jsonc').read_text(encoding='utf8'))
    test['main']='mail-worker.mjs'
    test['assets']['directory']='../.web'
    test['vars']={'BREVO_KEY':'fake-test-only','RECOVERY_FROM':'robot@example.test',
                  'RECOVERY_SECRET':secrets.token_urlsafe(33)}
    for group in test['ratelimits']:
        group['simple']['limit']*=10
    (folder/'mail-test.json').write_text(json.dumps(test),encoding="utf8")
    (folder/'mail-worker.mjs').write_text(Path("worker.mjs").read_text(encoding="utf8")
        .replace('"./push.mjs"','"../push.mjs"').replace('"./email.mjs"','"./test-delivery.mjs"'),encoding="utf8")
    code=Path("email.mjs").read_text(encoding="utf8")
    assert 'https://api.brevo.com/v3/smtp/email' in code
    (folder/'test-delivery.mjs').write_text(code.replace('https://api.brevo.com/v3/smtp/email',
        'http://127.0.0.1:8813/local'),encoding="utf8")
    sys.exit()

import re,threading,queue
from http.server import BaseHTTPRequestHandler,HTTPServer
from playwright.sync_api import expect,sync_playwright
source=Path(__file__).with_name("account.py").read_text(encoding="utf8")
exec(source[:source.index("with sync_playwright() as engine:")])
base="http://127.0.0.1:8798/"
address="member@example.test"
deliveries=queue.Queue()
class Mailbox(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_POST(self):
        assert self.headers["api-key"]=="fake-test-only"
        body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert body["to"]==[{"email":address}]
        assert body["sender"]==body["replyTo"]=={"name":"Love in a Pop","email":"robot@example.test"}
        assert not any(word in str(body) for word in [password,new,code,name])
        deliveries.put(re.search(r"\d{6}",body["textContent"]).group())
        self.send_response(201)
        self.end_headers()
        self.wfile.write(b'{}')
server=HTTPServer(("127.0.0.1",8813),Mailbox)
threading.Thread(target=server.serve_forever,daemon=True).start()

with sync_playwright() as engine:
    browser=engine.chromium.launch()
    p=visit("#chats")
    auth(p,name,password,True)
    expect(p.locator("#manage-key")).to_have_text("Password recovery")
    p.click("#manage-key")
    p.fill("#email-address",address)
    p.click("#send-email-code")
    expect(p.locator("#email-code")).to_be_visible()
    pin=deliveries.get(timeout=10)
    p.fill("#email-code",str((int(pin)+1)%1000000).zfill(6))
    p.click("#send-email-code")
    expect(p.locator("#recovery-status")).to_contain_text("Check the code")
    p.fill("#email-code",pin)
    p.click("#send-email-code")
    expect(p.locator("#recovery-status")).to_contain_text("Email verified")
    expect(p.locator("#remove-email")).to_be_visible()
    p.click("#recovery .close")
    p.evaluate("code=>Rooms.create({name:'Taylor',from:'Sky',text:'Greeting'},false,code).then(x=>x.url)",code)
    p.click("#shelf strong")
    unlock(p)
    send(p,"Message before recovery")
    print("Address verification, incorrect code and private sender passed",flush=True)
    q=visit("#chats")
    q.click("#signin")
    q.click("#forgot-password")
    q.fill("#email-name",name)
    q.fill("#email-address","wrong@example.test")
    q.click("#send-email-code")
    expect(q.locator("#email-code")).to_be_visible()
    q.click("#restart-email")
    q.fill("#email-address",address)
    q.click("#send-email-code")
    expect(q.locator("#email-code")).to_be_visible()
    token=deliveries.get(timeout=12)
    q.fill("#email-code",token)
    q.fill("#email-password",new)
    q.fill("#email-repeat",new)
    q.screenshot(path=out/"mail-reset.png")
    q.click("#send-email-code")
    expect(q.locator("#login-error")).to_contain_text("Password reset")
    q.click("#forgot-password")
    q.fill("#email-name",name)
    q.fill("#email-address",address)
    q.click("#send-email-code")
    q.fill("#email-code",token)
    q.fill("#email-password",new+"x")
    q.fill("#email-repeat",new+"x")
    q.click("#send-email-code")
    expect(q.locator("#recovery-status")).to_contain_text("Check the code")
    q.click("#recovery .close")
    auth(q,name,new)
    expect(q.locator("#shelf strong")).to_have_text("Taylor")
    q.click("#shelf strong")
    unlock(q)
    expect(q.locator("#stream")).to_contain_text("Message before recovery")
    print("Email reset without a saved key, old-code rejection and original chat restored",flush=True)
    q.click("#back-chats")
    q.click("#manage-key")
    q.once('dialog',lambda d:d.accept())
    q.click("#remove-email")
    expect(q.locator("#recovery-status")).to_contain_text("removed")
    assert not errors,errors
    browser.close()
server.shutdown()
