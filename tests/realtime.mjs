import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {test} from "node:test";
import assert from "node:assert/strict";

const code = readFileSync(new URL("../realtime.js",import.meta.url),"utf8");

test("burst coalescing, heartbeat, stalled socket, reconnect and cleanup",async () => {
  const tasks = new Map(), wires = [], messages = [];
  function later(run,ms) {
    const id=Symbol();
    tasks.set(id,{run,ms});
    return id;
  }
  function runNext(ms) {
    const step = Array.from(tasks).find(([,t])=>t.ms===ms);
    assert.ok(step,"missing timer at "+ms);
    tasks.delete(step[0]);
    step[1].run();
  }
  class Socket {
    constructor() { wires.push(this); this.readyState=0; }
    open() { this.readyState=1; this.onopen(); }
    send(value) { this.sent=value; }
    receive(data) { this.onmessage({data}); }
    close() { this.readyState=3;this.onclose({code:1006}); }
  }
  const document=new EventTarget(),window=new EventTarget();
  window.WebSocket=Socket;
  const watch=runInNewContext(code+"\nwatchChat",{
    window,document,WebSocket:Socket,URL,navigator:{onLine:true},
    location:{origin:"https://example.test",protocol:"https:"},
    setTimeout:later,clearTimeout:id=>tasks.delete(id),setInterval,clearInterval
  });
  let syncs=0;
  const chat=watch({room:{id:"room",heartbeat:true},ticket:async()=>"ticket",
    changed:()=>syncs++,incoming:id=>messages.push(id),presence(){}});
  await new Promise(resolve=>setImmediate(resolve));
  const ws=wires[0];
  ws.open();
  assert.equal(syncs,1);
  for(let i=1;i<=100;i++) {
    ws.receive("message:"+i);
    ws.receive("update");
  }
  assert.equal(messages.length,100);
  assert.equal(syncs,1);
  assert.equal(Array.from(tasks.values()).filter(t=>t.ms===100).length,1);
  runNext(100);
  assert.equal(syncs,2);
  ws.receive("update");
  chat.beginSync();
  assert.ok(!Array.from(tasks.values()).some(t=>t.ms===100));
  runNext(45000);
  assert.equal(ws.sent,"ping");
  ws.receive("pong");
  assert.equal(syncs,2);
  assert.ok(!Array.from(tasks.values()).some(t=>t.ms===12000));
  runNext(45000);
  runNext(12000);
  assert.equal(chat.live,false);
  assert.equal(syncs,3);
  const retry=Array.from(tasks.values())[0].ms;
  assert.ok(retry>=1000 && retry<1500);
  runNext(retry);
  await new Promise(resolve=>setImmediate(resolve));
  wires[1].open();
  assert.equal(chat.live,true);
  assert.equal(syncs,4);
  chat.stop();
  assert.equal(tasks.size,0);
});
