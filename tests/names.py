"""Check both sides of My chats with isolated accounts on the local Worker."""
import secrets
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = "http://127.0.0.1:8799/"
prefix = "label" + secrets.token_hex(5)
password = secrets.token_urlsafe(18)
code = secrets.token_urlsafe(14)
sender = "Jamie 💕"
recipient = "Amara"
greeting = "A one-time greeting for you."
errors = []
expect.set_options(timeout=15000)


def visit(url, suffix, signup=False):
    p = browser.new_page(viewport={"width":360, "height":740}, is_mobile=True,
                         has_touch=True, reduced_motion="reduce")
    p.on("pageerror",lambda e: errors.append(str(e)))
    p.add_init_script("localStorage.setItem('love-in-a-pop.guide.v1','yes')")
    p.goto(url)
    p.click("#signup" if signup else "#signin")
    p.fill("#alias",prefix+suffix)
    p.fill("#password",password)
    if signup:
        p.fill("#again",password)
    p.click("#credentials button")
    expect(p.locator("#account")).to_be_hidden()
    return p


def unlock(p):
    p.fill("#secret",code)
    p.click("#unlock button")


def verify_label(response):
    assert response.status == 200
    body = response.request.post_data_json
    assert list(body) == ["box"]
    assert not any(word in body["box"] for word in
                   [prefix, sender, recipient, greeting, code, password, "Anonymous"])


with sync_playwright() as engine:
    browser = engine.chromium.launch()
    creator = visit(base+"#chats","a",True)
    expect(creator.locator("#remove-profile")).to_be_visible()
    for nickname in [sender, ""]:
        link = creator.evaluate("""([name,from,text,code]) =>
            Rooms.create({name,from,text},true,code).then(result=>result.url)
        """,[recipient,nickname,greeting,code])
        guest = visit(link,"b",bool(nickname))
        if nickname:
            # Simulate a pre-upgrade chat with only the original invitation.
            guest.route("**/shelf-name",lambda route:route.abort())
            unlock(guest)
        else:
            with guest.expect_response("**/shelf-name") as saved:
                unlock(guest)
            verify_label(saved.value)
        expect(guest.locator(".greeting")).to_have_text(greeting)
        guest.close()

    owner = visit(base+"#chats","a")
    expect(owner.locator("#shelf strong")).to_have_text([recipient,recipient])
    expect(owner.locator("#shelf button",has_text="Copy invite")).to_have_count(2)
    owner.close()
    creator.close()

    guest = visit(base+"#chats","b")
    expect(guest.locator("#shelf strong")).to_have_text(["Anonymous","Private invitation"])
    guest.locator("#shelf strong").last.click()
    with guest.expect_response("**/shelf-name") as saved:
        unlock(guest)
    verify_label(saved.value)
    expect(guest.locator("#thread-title")).to_have_text(sender)
    expect(guest.locator("body")).not_to_contain_text(greeting)
    guest.close()

    # New browser contexts have no local names or credentials from earlier visits.
    for label in [sender, "Anonymous"]:
        p = visit(base+"#chats","b")
        expect(p.locator("#shelf strong")).to_have_text(
            ["Anonymous",sender] if label == sender else ["Anonymous"])
        expect(p.locator("#shelf")).not_to_contain_text(prefix)
        if label == sender:
            out = Path(__file__).parent / "screenshots"
            out.mkdir(exist_ok=True)
            p.screenshot(path=out / "chat-names.png")
        p.get_by_text(label,exact=True).click()
        unlock(p)
        expect(p.locator("#thread-title")).to_have_text(label)
        p.click("#chat-more")
        p.click("#end")
        p.click("#delete-room")
        expect(p.locator(".invalid")).to_be_visible()
        p.close()

    for suffix in ["a","b"]:
        p = visit(base+"#chats",suffix)
        expect(p.locator("#remove-profile")).to_be_visible()
        p.on("dialog",lambda d:d.accept())
        with p.expect_navigation():
            p.click("#remove-profile")
        p.close()
    browser.close()
assert not errors,errors
print("Named and anonymous chats, legacy refresh, one-time greeting, both accounts and cleanup passed.")
