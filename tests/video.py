"""Local Worker checks for the encrypted video transport. Run with Wrangler on port 8799."""
from hashlib import sha256
import json
from secrets import token_hex
from urllib.error import HTTPError
from urllib.request import Request, urlopen

origin = "http://127.0.0.1:8799"
room = ""
owner, guest = token_hex(32), token_hex(32)
profiles = {side: (token_hex(32), token_hex(32)) for side in (owner, guest)}
bookmark = token_hex(32)


def call(side, action, data, status=200, **headers):
    user, login = profiles[side]
    path = action
    if action not in ("register", "create", "remove-profile"):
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
        assert response.status == status, (action, response.status, status)
        if response.headers.get_content_type() == "application/octet-stream":
            return response.read()
        return json.load(response)


def put(side, uid, index, data, status=200):
    call(side, "video-put", data, status, **{"X-Video": uid, "X-Part": str(index)})


for client in profiles:
    call(client, "register", {})
try:
    room = call(owner, "create", {
        "owner": sha256(owner.encode()).hexdigest(), "guest": sha256(guest.encode()).hexdigest(),
        "once": False, "intro": token_hex(32), "bookmark": bookmark,
    })["id"]
    call(guest, "open", {"bookmark": bookmark})
    call(owner, "video-start", {"size": 30_000_001}, 413)
    call(owner, "video-start", {"size": 0}, 400)
    first = call(owner, "video-start", {"size": 30_000_000})
    call(owner, "video-cancel", {"uid": first["uid"]})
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
    print("Video limit, partial uploads, role checks and one-time removal passed")
finally:
    if room:
        call(owner, "end", {})
    for client in profiles:
        call(client, "remove-profile", {})
