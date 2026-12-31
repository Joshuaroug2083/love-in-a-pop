"""Local Worker checks for the encrypted video transport. Run with Wrangler on port 8799."""
from hashlib import sha256
import json
import sys
from time import sleep
from secrets import token_hex
from urllib.error import HTTPError
from urllib.request import Request, urlopen

origin = "http://127.0.0.1:8799"
room = ""
owner, guest = token_hex(32), token_hex(32)
profiles = {side: (token_hex(32), token_hex(32)) for side in (owner, guest)}
bookmark = token_hex(32)


def call(side, action, data, status=200, retry=True, **headers):
    user, login = profiles[side]
    path = action
    if action not in ("register", "create", "remove-profile", "list"):
        path = room + "/" + action
        headers["Authorization"] = "Bearer " + side
    binary = isinstance(data, bytes)
    headers.update({
        "Origin": origin, "X-User": user, "X-Login": login,
        "Content-Type": "application/octet-stream" if binary else "application/json",
    })
    req = Request(origin + "/api/" + path, data if binary else json.dumps(data).encode(), headers)
    try:
        response = urlopen(req, timeout=15)
    except HTTPError as error:
        response = error
    with response:
        if retry and response.status == 429 and "--capacity" in sys.argv:
            # The full-size local test can cross a minute's transfer allowance.
            response.close()
            sleep(61)
            return call(side, action, data, status, retry=False, **headers)
        assert response.status == status, (action, response.status, status)
        if response.headers.get_content_type() == "application/octet-stream":
            return response.read()
        return json.load(response)


def put(side, uid, index, data, status=200):
    call(side, "video-put", data, status, **{"X-Video": uid, "X-Part": str(index)})


def test_storage():
    assert call(owner, "storage", {})["files"] == []
    call(guest, "storage", {}, 403)
    call(guest, "remove-media", {"ids": [1]}, 403)
    box = token_hex(32)
    call(guest, "shelf-name", {"box": box}, 403)
    grant = token_hex(32)
    call(guest, "open", {"bookmark": bookmark, "remember": sha256(grant.encode()).hexdigest()})
    call(owner, "shelf-name", {"box": box}, 403)
    call(guest, "shelf-name", {"box": box}, 403, **{"X-Tab": grant})
    call(guest, "shelf-name", {"box": "short"}, 400)
    before = call(guest, "list", {})["chats"][0]
    call(guest, "shelf-name", {"box": box})
    assert call(guest, "list", {})["chats"] == [dict(before, nameBox=box)]
    assert not call(owner, "list", {})["chats"][0].get("nameBox")
    print("Only the signed-in guest can add a label, preserving their bookmark and date")
    for bad in ([], None, ["1"], [1.5], [-1], [0], [1, False]):
        call(owner, "remove-media", {"ids": bad}, 400)
    session = token_hex(32)
    remembered = call(owner, "open", {"remember": sha256(session.encode()).hexdigest()})
    assert remembered["resumeUntil"] > 0
    tab = {"X-Tab": session}
    assert call(owner, "open", {}, **tab)["side"] == "owner"
    call(guest, "sync", {"after": 0}, 401, **tab)
    call(owner, "list", {}, 401, **tab)
    call(owner, "list", {"activity": True, "watch": token_hex(32)}, 401, **tab)
    call(owner, "list", {"activity": True, "offset": -1}, 400)
    call(guest, "list", {"activity": True, "watch": "invalid"}, 400)
    call(owner, "forget", {}, **tab)
    call(owner, "sync", {"after": 0}, 401, **tab)
    print("Reload grant limited to one participant and revoked by Lock")
    text = call(owner, "send", {"kind": "text", "box": token_hex(32), "duration": 0})
    first = call(guest, "send", {"kind": "voice", "box": token_hex(50), "duration": 0})
    def activity(side):
        data = call(side, "list", {"activity": True})
        assert not data["more"] and len(data["chats"]) == 1
        item = data["chats"][0]
        assert set(item) <= {"entry","room","added","nameBox","lastAt","unread","joined","labels"}
        assert item["joined"]
        return item
    ours, theirs = activity(owner), activity(guest)
    assert ours["unread"] == theirs["unread"] == 1
    assert ours["lastAt"] == theirs["lastAt"]
    # Older rooms have no video tables. An attachment can be removed by its recipient.
    snapshot = call(owner, "storage", {})
    assert [f["id"] for f in snapshot["files"]] == [first["id"]]
    assert call(owner, "remove-media", {"ids": [first["id"], text["id"]]})["freed"] == 100
    assert activity(owner)["unread"] == 0
    assert activity(guest)["unread"] == 1
    assert activity(owner)["lastAt"] == call(owner,"sync",{"after":0})["posts"][0]["at"]
    call(guest, "ack", {"items":[[text["id"],1]]})
    assert activity(guest)["unread"] == 1
    call(guest, "ack", {"items":[[text["id"],2]]})
    assert activity(guest)["unread"] == 0
    print("Summary counts distinguish delivery, reading, own messages and removed media")
    block = call(owner, "video-start", {"size": 1024})
    put(owner, block["uid"], 0, bytes(1024 + 28))
    video = call(owner, "send", {"kind": "video", "uid": block["uid"], "duration": 0, "box": token_hex(64)})
    photo = call(guest, "send", {"kind": "image", "duration": 5, "box": token_hex(40)})
    poll = call(owner, "sync", {"after": 0})
    listing = call(guest, "storage", {})
    assert [f["id"] for f in listing["files"]] == [video["id"], photo["id"]]
    assert all("box" not in f and "uid" not in f for f in listing["files"])
    assert listing["files"][1]["author"] is None
    new = call(owner, "send", {"kind": "image", "duration": 0, "box": token_hex(40)})
    selection = {"ids": [video["id"], photo["id"], photo["id"], text["id"]]}
    result = call(guest, "remove-media", selection)
    assert set(result["removed"]) == {video["id"], photo["id"]}
    assert result["freed"] == 1024 + 28 + 128 + 80
    assert result["mediaLeft"] == capacity - 64 - 80
    assert call(owner, "remove-media", selection)["freed"] == 0
    sync = call(owner, "sync", {"after": poll["lastId"], "revision": poll["revision"]})
    assert set(result["removed"]).issubset(sync["gone"])
    assert sync["mediaLeft"] == result["mediaLeft"]
    assert [f["id"] for f in sync["posts"]] == [new["id"]]
    assert call(guest, "media", new)["box"]
    reply = {"kind": "text", "box": token_hex(32), "duration": 0, "replyTo": video["id"]}
    call(guest, "send", reply, 422)
    reply["replyTo"] = new["id"]
    ref = call(guest, "send", reply)
    assert call(owner, "sync", {"after": ref["id"]-1})["posts"][0]["replyTo"] == new["id"]
    reply["duration"] = 5
    timed = call(guest, "send", reply)
    assert "replyTo" not in call(owner, "sync", {"after": timed["id"]-1})["posts"][0]
    call(owner, "send", dict(reply, replyTo=timed["id"]), 422)
    assert call(owner, "view", timed)["replyTo"] == new["id"]
    print("Reply references and one-time restrictions passed")
    call(guest, "video-get", dict(video, index=0), 404)
    call(owner, "media", video, 404)
    call(owner, "view", photo, 404)
    assert call(owner, "sync", {"after": 0})["posts"][0]["box"]
    print("Both participants can free space without deleting text or newer files")


def test_capacity():
    # Exercise the real chunk and post paths with synthetic, correctly sized payloads.
    size = 30_000_000
    for i in range(17):
        sender = guest if i % 2 else owner
        upload = call(sender, "video-start", {"size": size})
        step = upload["partSize"]
        for index, offset in enumerate(range(0, size, step)):
            put(sender, upload["uid"], index, bytes(min(step, size - offset) + 28))
        ref = call(sender, "send", {
            "uid": upload["uid"], "kind": "video", "box": token_hex(64),
            "duration": 5 if i == 16 else 0,
        })
        if i in (3, 16):
            print(f"Stored {i + 1} full-size videos", flush=True)
    left = call(guest, "sync", {"after": 0})["mediaLeft"]
    assert 10_000_000 < left < size
    assert call(owner, "video-start", {"size": size}, 507)["mediaLeft"] == left
    while left > 2048:
        length = min(left - 2048, 1_700_000)
        call(owner, "send", {"kind": "image", "duration": 0, "box": "a" * length})
        left -= length
    for kind in ("image", "voice"):
        error = call(guest, "send", {"kind": kind, "duration": 0, "box": "a" * 4096}, 507)
        assert error["mediaLeft"] == 2048
    text = {"kind": "text", "duration": 0, "box": "b" * 4096}
    call(owner, "send", text)
    call(guest, "send", text)
    assert call(guest, "sync", {"after": 0})["mediaLeft"] == 0
    call(guest, "view", ref)
    assert call(owner, "sync", {"after": 0})["mediaLeft"] > 29_000_000
    pending = call(guest, "video-start", {"size": 29_000_000})
    files = call(owner, "storage", {})["files"]
    ids = [f["id"] for f in files]
    result = call(owner, "remove-media", {"ids": ids})
    assert result["removed"] == ids and result["files"] == []
    assert result["freed"] == sum(f["bytes"] for f in files)
    assert result["mediaLeft"] < capacity - 29_000_000
    call(guest, "video-cancel", {"uid": pending["uid"]})
    assert call(owner, "storage", {})["mediaLeft"] == capacity - 2 * len(text["box"])
    print("Bulk removal restored the media space and preserved pending uploads and texts")
    print("18th full video blocked, text still works and timed viewing releases space")


for client in profiles:
    call(client, "register", {})
try:
    room = call(owner, "create", {
        "owner": sha256(owner.encode()).hexdigest(), "guest": sha256(guest.encode()).hexdigest(),
        "once": False, "intro": token_hex(32), "bookmark": bookmark,
    })["id"]
    capacity = 496 * 1024 * 1024
    test_storage()
    call(owner, "end", {})
    assert not call(guest, "list", {})["chats"]
    room = call(owner, "create", {
        "owner": sha256(owner.encode()).hexdigest(), "guest": sha256(guest.encode()).hexdigest(),
        "once": False, "intro": token_hex(32), "bookmark": bookmark,
    })["id"]
    call(guest, "open", {"bookmark": bookmark})
    call(owner, "video-start", {"size": 30_000_001}, 413)
    call(owner, "video-start", {"size": 0}, 400)
    assert call(owner, "sync", {"after": 0})["mediaLeft"] == capacity
    first = call(owner, "video-start", {"size": 30_000_000})
    call(owner, "video-cancel", {"uid": first["uid"]})
    assert call(guest, "sync", {"after": 0})["mediaLeft"] == capacity
    put(owner, first["uid"], 0, b"x", 404)
    length = first["partSize"]
    uid = call(owner, "video-start", {"size": length + 1})["uid"]
    post = {"uid": uid, "kind": "video", "duration": 5, "box": token_hex(32)}
    put(owner, uid, 1, bytes(28), 400)
    put(owner, uid, 2, bytes(29), 400)
    put(guest, uid, 1, bytes(29), 404)
    put(owner, uid, 1, bytes(29))
    put(owner, uid, 1, bytes(29))
    call(owner, "send", post, 400)
    assert not call(guest, "sync", {"after": 0})["posts"]
    put(owner, uid, 0, bytes(length + 28))
    call(guest, "send", post, 404)
    ref = call(owner, "send", post)
    call(owner, "send", post, 404)
    put(owner, uid, 1, bytes(29), 404)
    part = dict(ref, index=1)
    call(owner, "video-get", part, 404)
    call(owner, "view", ref, 403)
    assert call(guest, "media", ref)["box"] is None
    assert call(guest, "video-get", part) == bytes(29)
    assert call(guest, "view", ref)["box"] == post["box"]
    call(guest, "view", ref, 404)
    call(guest, "video-get", part, 404)
    call(guest, "media", ref, 404)
    assert call(owner, "sync", {"after": 0})["mediaLeft"] == capacity
    print("Video limit, partial uploads, role checks and one-time removal passed")
    if "--capacity" in sys.argv:
        test_capacity()
finally:
    if room:
        call(owner, "end", {})
    for client in profiles:
        call(client, "remove-profile", {})
