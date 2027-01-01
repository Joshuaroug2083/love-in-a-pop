// Local Wrangler fixture. Use tests/usage.mjs as main, with the same DO bindings.
// Seeding and operation counters exist only in this loopback test entry point.
import {LetterRoom as Room, Profile} from "../worker.mjs";
export {Profile};

const check = (value,message) => { if (!value) throw Error(message); };
const owner = "a".repeat(64), guest = "b".repeat(64);
const proof = "c".repeat(64);
async function digest(key) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key));
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,"0")).join("");
}

export class LetterRoom extends Room {
  async measure(n) {
    const db = this.db;
    const sql = (query,...args) => db.exec(query,...args);
    sql("CREATE TABLE room (owner TEXT, guest TEXT, intro TEXT, onceOnly INTEGER, expires INTEGER, bytes INTEGER, lastId INTEGER, failures INTEGER, reset INTEGER, creator TEXT, partner TEXT, revision INTEGER)");
    sql("INSERT INTO room VALUES(?,?,NULL,0,?,0,?,0,0,?,?,0)",await digest(proof),"d".repeat(64),Date.now()+600000,n,owner,guest);
    sql("CREATE TABLE posts (id INTEGER PRIMARY KEY, author TEXT, kind TEXT, at INTEGER, box TEXT, duration INTEGER)");
    sql("WITH RECURSIVE x(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM x WHERE i<?) INSERT INTO posts SELECT i,'guest','text',i,'encrypted',0 FROM x",n);
    sql("CREATE TABLE receipts (seq INTEGER PRIMARY KEY AUTOINCREMENT, post INTEGER UNIQUE, state INTEGER)");
    sql("INSERT INTO receipts(post,state) SELECT id,2 FROM posts WHERE id<?",n);
    const stats = {};
    // Old query shapes for the same idle room, before the upgrade.
    const oldSync = sql("SELECT r.seq,r.post,r.state FROM receipts r JOIN posts p ON p.id=r.post WHERE (r.seq>? AND p.id<=?) OR (p.id>? AND p.id<=?) ORDER BY r.seq",n-1,n,n,n);
    oldSync.toArray();
    const oldList = sql("SELECT COUNT(CASE WHEN p.author=? AND COALESCE(r.state,0)<2 THEN 1 END) AS unread,MAX(p.at) AS lastAt FROM posts p LEFT JOIN receipts r ON r.post=p.id WHERE p.kind!='gone'","guest");
    check(oldList.one().unread===1,"old list");
    stats.oldReceiptQuery=oldSync.rowsRead;
    stats.oldListQuery=oldList.rowsRead;
    let cursors = [];
    this.db = {exec:(s,...args)=>{
      const cursor = sql(s,...args);
      cursors.push(cursor);
      return cursor;
    }};
    function record(name) {
      stats[name] = cursors.reduce((sum,c)=>sum+c.rowsRead,0);
      cursors=[];
    }
    const request = async (action,body) => {
      const result = await this.fetch(new Request("http://localhost/api/"+action,{
        method:"POST",headers:{"X-User":owner,Authorization:"Bearer "+proof},body:JSON.stringify(body)
      }));
      check(result.ok,action+" "+result.status);
      return result.json();
    };
    const list = () => this.inbox(owner,0,true);
    check(!this.inbox("outsider",0,true),"nonparticipant");
    check(list().unread===1 && !this.inbox(guest,0),"backfill");
    record("firstUpgrade");
    check(list().unread===1,"warm list");
    record("list");
    check(this.inbox(owner,0).count===1,"background check");
    record("background");
    const idle = {after:n,revision:0,cursor:n-1};
    const delta = await request("sync",idle);
    check(!delta.posts.length && !delta.receipts.length,"idle");
    record("sync");
    const first = await request("sync",{after:0});
    check(first.receipts.length===50 && first.receiptCursor===n-1,"first page cursor");
    record("firstPage");
    const second = await request("sync",{after:50,revision:0,cursor:first.receiptCursor});
    check(second.receipts.length===50,"second page receipts");
    record("secondPage");
    check(this.inbox(owner,n).count===1 && list().unread===1,"delivered is unread");
    const delivered = await request("sync",idle);
    check(delivered.receipts.length===1 && delivered.receipts[0].state===1,"delivery receipt");
    record("delivery");
    await request("ack",{items:[[n,2]]});
    record("ack");
    const changed = await request("sync",{...idle,cursor:delivered.receiptCursor});
    check(changed.receipts.length===1 && changed.receipts[0].post===n && changed.receipts[0].state===2,"late read receipt");
    check(!list().unread && !this.inbox(owner,0),"read clears inbox");
    record("changedSyncAndBothLists");
    for (const key of ["sync","list","background","ack","changedSyncAndBothLists"]) {
      check(stats[key]<30,key+" still reads "+stats[key]+" rows");
    }
    check(stats.secondPage < 250,"repeated historical receipt scan");
    // A recipient is offline for the whole conversation. Prime the count
    // once, then simulate 100 overlapping chat-list and background checks.
    sql("DELETE FROM receipts");
    sql("INSERT INTO unread SELECT id,author,at FROM posts");
    this.notify();
    check(list().unread===n,"backlog count");
    record("firstBacklog");
    for (let i=0;i<100;i++) {
      check(list().unread===n && this.inbox(owner,0).latest===n,"burst");
    }
    record("hundredListAndInboxPairs");
    check(stats.hundredListAndInboxPairs<=500,"history scan during burst");
    await request("ack",{items:[[1,2],[n,2]]});
    check(list().unread===n-2 && this.inbox(owner,0).latest===n-1,"out-of-order reads");
    await request("delete",{id:n-1,scope:"me"});
    check(list().unread===n-3 && this.inbox(owner,0).latest===n-2,"private deletion");
    return stats;
  }
}

export default {
  async fetch(req,env) {
    if (new URL(req.url).hostname !== "127.0.0.1") return new Response(null,{status:404});
    const results = {};
    for (const n of [1000,1500]) {
      const room = env.ROOMS.get(env.ROOMS.newUniqueId());
      results[n] = await room.measure(n);
    }
    return Response.json(results);
  }
};
