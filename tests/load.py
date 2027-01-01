"""Concurrent, synthetic traffic. Isolated local Wrangler only. See README for limits."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from secrets import token_hex
from urllib.request import Request, urlopen

origin = "http://127.0.0.1:8799"
accounts = [(token_hex(32), token_hex(32)) for _ in range(2)]
rooms = {}
messages = 20


def call(user, action, data, room=None):
    name, login = accounts[user]
    headers = {"Origin": origin, "Content-Type": "application/json",
               "X-User": name, "X-Login": login}
    if room:
        headers["Authorization"] = "Bearer " + rooms[room][user]
        action = room + "/" + action
    req = Request(origin + "/api/" + action, json.dumps(data).encode(), headers)
    with urlopen(req,timeout=30) as resp:
        return json.load(resp)


def create():
    keys = [token_hex(32),token_hex(32)]
    room = call(0,"create",{"owner":sha256(keys[0].encode()).hexdigest(),
                            "guest":sha256(keys[1].encode()).hexdigest(),
                            "once":False,"intro":token_hex(32),"bookmark":token_hex(32)})["id"]
    rooms[room] = keys
    call(1,"open",{"bookmark":token_hex(32)},room)


def send(job):
    room, user, box = job
    result = call(user,"send",{"kind":"text","box":box,"duration":0},room)
    return room,result["id"],user,box


def summaries(user,background):
    items = {}
    for offset in range(0,len(rooms),12):
        result = call(user,"inbox" if background else "list",{"activity":True,"offset":offset})
        assert result["more"] == (offset+12 < len(rooms))
        for row in result["items" if background else "chats"]:
            if background:
                assert set(row)=={"room","at","latest","count"}
            assert row["room"] not in items
            items[row["room"]] = row["count" if background else "unread"]
    return items


def verify(job):
    room, user = job
    result = call(user,"sync",{"after":0},room)
    posts = result["posts"]
    assert [p["id"] for p in posts]==list(range(1,messages+1))
    assert [(p["author"],p["box"]) for p in posts] == [
        expected[room,index] for index in range(1,messages+1)]
    other = "owner" if user else "guest"
    items = [[p["id"],2] for p in posts if p["author"]==other]
    call(user,"ack",{"items":items},room)


for user in range(2):
    call(user,"register",{})
try:
    for _ in range(13):
        create()
    with ThreadPoolExecutor(max_workers=12) as pool:
        jobs = [(room,i%2,token_hex(32)) for i in range(messages) for room in rooms]
        expected = {(room,index):(("owner","guest")[user],box)
                    for room,index,user,box in pool.map(send,jobs)}
        assert len(expected)==len(jobs)
        for user in range(2):
            for background in [False,True]:
                assert summaries(user,background)==dict.fromkeys(rooms,messages//2)
        readers = [(room,user) for room in rooms for user in range(2)]
        list(pool.map(verify,readers))
        for user in range(2):
            assert summaries(user,True)=={}
            assert summaries(user,False)==dict.fromkeys(rooms,0)
        for room in rooms:
            result = call(0,"sync",{"after":messages,"revision":0,"cursor":0},room)
            assert len(result["receipts"])==messages
            assert all(r["state"]==2 for r in result["receipts"])
    print("13 rooms, 12 concurrent clients, 260 sends, both inbox pages and all read receipts verified")
finally:
    for room in rooms:
        call(0,"end",{},room)
    for user in range(2):
        call(user,"remove-profile",{})
