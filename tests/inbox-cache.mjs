import {test} from "node:test";
import assert from "node:assert/strict";
import {inboxCache,readInboxPage} from "../inbox-cache.mjs";

const env = {LOVE_REDIS:JSON.stringify({url:"https://test.upstash.io",token:"dummy"})};
const version = "1".repeat(64);

test("bypass foreground, push and delivery traffic, missing or invalid credentials",()=>{
  for (const body of [{watch:"new"},{receivedAt:55},{delivered:{room:1}}])
    assert.equal(inboxCache(env,body,"inbox"),null);
  for (const kind of ["list","send","sync","ack"]) assert.equal(inboxCache(env,{},kind),null);
  for (const value of [undefined,"{","null",'{"url":"https://other.test","token":"dummy"}'])
    assert.equal(inboxCache({LOVE_REDIS:value},{},"inbox"),null);
});

test("only zero is cached, new epoch bypasses old misses and late replies, errors fall back",async t=>{
  const stored = new Map(), calls = [];
  let reads = 0, pending = [], offline = false;
  const cache = inboxCache(env,{},"inbox");
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    assert.equal(url,"https://test.upstash.io");
    assert.equal(options.redirect,"manual");
    const [op,key,value,ex,ttl] = JSON.parse(options.body);
    calls.push(op);
    if (offline) return new Response("",{status:503});
    assert.match(key,/^inbox:v1:[a-f0-9]{64}$/);
    if (op==="GET") return Response.json({result:stored.get(key) ?? null});
    assert.deepEqual([op,value,ex,ttl],["SET","0","EX",120]);
    stored.set(key,value);
    return Response.json({result:"OK"});
  });
  const rows = Array.from({length:13},(_,i)=>"private-room-"+i);
  const page = (v,unread=false) => readInboxPage({
    rows,version:v,cache,context:{waitUntil:task=>pending.push(task)},
    load:async id=>{reads++;return unread && id===rows[2]?{count:1}:null;}
  });
  assert.deepEqual(await page(version),[]);
  await Promise.all(pending);
  assert.equal(reads,12);
  assert.deepEqual(await page(version),[]);
  assert.equal(reads,12);
  const changed = "2".repeat(64);
  assert.deepEqual(await page(changed,true),[{count:1}]);
  assert.equal(stored.size,1);
  offline=true;
  assert.deepEqual(await page(version,true),[{count:1}]);
  assert.equal(inboxCache(env,{},"inbox"),null);
  assert.deepEqual(calls,["GET","SET","GET","GET","GET"]);
});
