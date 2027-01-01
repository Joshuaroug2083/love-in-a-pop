import { notifyDevices } from "./push.mjs";
import { inboxCache, readInboxPage } from "./inbox-cache.mjs";
import { emailReady, emailAction } from "./email.mjs";
import { DurableObject } from "cloudflare:workers";

const lifetime = 30 * 86400000;
const maxRoom = 512 * 1024 * 1024;
// Keep the last 16 MiB available for text, even in a thread full of videos.
const mediaCeiling = maxRoom - 16 * 1024 * 1024;
const mediaLeft = bytes => Math.max(0, mediaCeiling - bytes);
const maxPosts = 1500;
// Each retired message advances revision once. Never reuse its ID.
const full = room => room.lastId - room.revision >= maxPosts;
const maxVideo = 30_000_000;
// Files use the existing authenticated, bounded chunk store. Keep the old
// route and table names so videos in existing rooms still work.
const chunked = kind => kind === "video" || kind === "file";
const partSize = 2_000_000;
const overhead = 28; // AES-GCM IV and authentication tag per chunk
const storedBytes = size => size + Math.ceil(size / partSize) * overhead;
const validKey = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const reply = (data, status = 200) => Response.json(data, {
  status, headers: {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
});
const fail = status => reply({error: status}, status);
const mediaFull = bytes => reply({error:507,mediaLeft:mediaLeft(bytes)},507);

// Per-isolate circuit breaker for an account-wide daily limit. Legacy clients
// may keep retrying during the pause. No request or identity is cached here.
let capacityReset = 0;
function unavailable(now) {
  return Response.json({error:"daily_capacity",resetAt:capacityReset},{
    status:503, headers:{"Cache-Control":"no-store","Retry-After":String(Math.max(1,Math.ceil((capacityReset-now)/1000)))}
  });
}

export default {
  async fetch(req,env,context) {
    const start = Date.now();
    try {
      return await routes.fetch(req,env,context);
    } catch (err) {
      if (!/exceeded allowed rows read or written in Durable Objects free tier/i.test(err?.message || "")) throw err;
      // Allow for a delayed quota reset right after midnight UTC.
      capacityReset = start % 86400000 < 600000 ? start + 30000 :
        (Math.floor(start / 86400000) + 1) * 86400000;
      return unavailable(Date.now());
    }
  }
};

const routes = {
  async fetch(req, env, context) {
    const url = new URL(req.url);
    if (req.headers.get("Origin") !== url.origin) return fail(403);
    if (capacityReset > Date.now() && url.pathname !== "/api/email-ready") return unavailable(Date.now());
    const ip = req.headers.get("CF-Connecting-IP") || "local";
    if (req.method === "GET" && req.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const match = /^\/api\/([0-9a-f]{64})\/(live|shelf-live)$/.exec(url.pathname);
      if (!match) return fail(404);
      if (!(await env.TRANSFERS.limit({key:ip})).success) return fail(429);
      const space = match[2] === "live" ? env.ROOMS : env.PROFILES;
      let id;
      try { id = space.idFromString(match[1]); } catch { return fail(410); }
      return space.get(id).fetch(req);
    }
    if (req.method !== "POST") return fail(403);
    if (url.pathname==="/api/email-ready") return reply({available:emailReady(env)});
    if (url.pathname==="/api/email") {
      if (req.method!=="POST" || req.headers.get("Content-Type")!=="application/json" ||
          !(Number(req.headers.get("Content-Length"))>0 && Number(req.headers.get("Content-Length"))<=2048)) return fail(400);
      if (!(await env.NEW_ROOMS.limit({key:"email/"+ip})).success) return fail(429);
      const user=req.headers.get("X-User"), login=req.headers.get("X-Login");
      if (!validKey(user)) return fail(400);
      return emailAction(req,env,user,env.PROFILES.getByName(user),validKey(login)?await verifier(login):null,context);
    }
    const route = /^\/api\/(login|register|save-recovery|recover|reset-password|list|inbox|push-device|remove-profile|create|[0-9a-f]{64}\/(?:open|key|shelf-name|chat-labels|change-code|ack|sync|watch|forget|send|edit|delete|media|view|end|storage|remove-media|video-start|video-put|video-get|video-cancel))$/.exec(url.pathname);
    if (!route) return fail(404);
    const [room, action] = route[1].split("/");
    const binary = action === "video-put";
    if (req.headers.get("Content-Type") !== (binary ? "application/octet-stream" : "application/json")) return fail(403);
    const fresh = room === "create";
    const length = Number(req.headers.get("Content-Length"));
    if (!length || length > (binary ? partSize + overhead : action === "send" ? 1750000 : 16000)) return fail(413);
    const limiter = fresh || ["register","recover","reset-password","save-recovery"].includes(room) ? env.NEW_ROOMS : env.TRANSFERS;
    if (!(await limiter.limit({key: ip})).success) return fail(429);
    const user = req.headers.get("X-User");
    const tab = req.headers.get("X-Tab");
    if (tab !== null) {
      // The room verifies its own short-lived tab grant. It cannot be used
      // for account operations, new invitations or opening a different room.
      if (!action || !validKey(tab) || !validKey(user)) return fail(401);
      // Tab grants minted before a password reset no longer authorize access.
      const changed = await env.PROFILES.getByName(user).passwordChanged();
      const headers = new Headers(req.headers);
      headers.set("X-Password-Changed",String(changed));
      req = new Request(req,{headers});
    } else if (user !== null || (!fresh && !action)) {
      const login = req.headers.get("X-Login");
      if (!validKey(user) || !validKey(login)) return fail(401);
      const profile = env.PROFILES.getByName(user);
      const digest = await verifier(login);
      const validBox = value => typeof value === "string" && /^[A-Za-z0-9_-]{80}$/.test(value);
      if (room === "recover") {
        const wrapped = await profile.recover(digest);
        return wrapped ? reply({wrapped}) : fail(401);
      }
      if (room === "reset-password") {
        const body = await req.json().catch(()=>null);
        if (!validKey(body?.next) || !validBox(body?.wrapped)) return fail(400);
        return await profile.resetPassword(digest,await verifier(body.next),body.wrapped) ? reply({ok:true}) : fail(401);
      }
      // Authenticate and load the shelf in one Profile call, including any
      // socket ticket. No separate authentication or watch round trips.
      if (room === "inbox" || room === "list") {
        const body = await req.json().catch(() => null);
        const activity = room === "list" && body?.activity === true;
        const offset = room === "inbox" ? body?.offset : activity ? body.offset ?? 0 : null;
        if ((room === "inbox" || activity) &&
            (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 ||
             (body.watch != null && (!validKey(body.watch) || offset)))) return fail(400);
        const cache = inboxCache(env,body,room);
        const page = await profile.readPage(digest,room,offset,offset === 0 ? body.watch : null,!!cache);
        if (page.status === "revoked") return reply({error:401,changed:true},401);
        if (page.status !== 200) return fail(page.status);
        const {rows,live} = page;
        if (offset === null) return reply({chats:rows});
        const receivedAt = Number.isSafeInteger(body.receivedAt) && body.receivedAt > 0 ? body.receivedAt : 0;
        // Limit fan-out to one page. Each room handles its own operations.
        const version = page.epoch ? await verifier([page.epoch,offset,...rows].join("/")) : null;
        let hit = false;
        const items = await readInboxPage({cache,version,rows,context,onHit:()=>{hit=true;},load:async row => {
          const id = activity ? row.room : row;
          const thread = env.ROOMS.get(env.ROOMS.idFromString(id));
          const through = body.delivered?.[id];
          const info = await thread.inbox(user,Number.isSafeInteger(through) ? through : 0,activity,receivedAt);
          return info && {...(activity ? row : {room:id}),...info};
        }});
        const response = reply({[activity ? "chats" : "items"]:items,more:rows.length>12,live});
        if (hit) response.headers.set("Server-Timing",'inbox;desc="cache hit"');
        return response;
      }
      const status = await profile.authenticate(digest,room === "register",room === "login");
      if (status === "revoked") {
        return reply({error:401,changed:true},401);
      }
      if (status !== 200) return fail(status);
      if (room === "login") return reply({wrapped:await profile.passwordBox(digest)});
      if (room === "save-recovery") {
        const body = await req.json().catch(()=>null);
        if (!validKey(body?.proof) || !validBox(body?.wrapped)) return fail(400);
        return await profile.setRecovery(digest,await verifier(body.proof),body.wrapped) ? reply({ok:true}) : fail(401);
      }
      if (room === "push-device") {
        const body = await req.json().catch(() => null);
        if (body?.status === true) return reply(await profile.deviceStatus());
        if (!validKey(body?.binding)) return fail(400);
        if (body.remove === true) {
          await profile.unlinkDevice(body.binding);
          return reply({ok:true});
        }
        if (typeof body.token !== "string" || !/^[a-zA-Z0-9._~:-]{32,4096}$/.test(body.token)) return fail(400);
        if (!env.FCM_SENDER) return fail(503);
        await profile.linkDevice(body.binding,body.token);
        return reply({ok:true});
      }
      if (room === "remove-profile") return await profile.dropEmpty(await verifier(login)) ? reply({ok:true}) : fail(422);
      if (!fresh && !action) return reply({chats:await profile.list()});
    }
    let id;
    try {
      id = fresh ? env.ROOMS.newUniqueId() : env.ROOMS.idFromString(room);
    } catch {
      return fail(410);
    }
    return env.ROOMS.get(id).fetch(req);
  }
};

async function verifier(token) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export class LetterRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = ctx.storage.sql;
    this.counts = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping","pong"));
  }

  exists(name = "room") {
    // Schema only grows until the room ends. Cache its names for this
    // instance, never credentials, message data or authorization decisions.
    this.tables ??= new Set(this.db.exec("SELECT name FROM sqlite_master WHERE type='table'").toArray().map(r=>r.name));
    return this.tables.has(name);
  }

  createTable(name,sql) {
    if (this.tables?.has(name)) return;
    this.db.exec(sql);
    this.tables?.add(name);
  }

  // Tab credentials authorize only the account side of one room. A valid room
  // proof is still required. Socket tickets are single-use and last 30 seconds.
  grant(digest, kind, user, side, expires) {
    this.createTable("grants","CREATE TABLE IF NOT EXISTS grants (digest TEXT PRIMARY KEY, kind TEXT, user TEXT, side TEXT, expires INTEGER)");
    this.db.exec("DELETE FROM grants WHERE expires<=?",Date.now());
    this.db.exec("INSERT OR IGNORE INTO grants VALUES(?,?,?,?,?)",digest,kind,user,side,expires);
  }

  async listen(req) {
    const [protocol,ticket] = (req.headers.get("Sec-WebSocket-Protocol") || "").split(/,\s*/);
    if (protocol !== "updates" || !validKey(ticket)) return fail(403);
    const digest = await verifier(ticket);
    if (!this.exists() || !this.exists("grants")) return fail(403);
    const now = Date.now();
    if (!this.db.exec("SELECT 1 FROM room WHERE expires>?",now).toArray().length) return fail(410);
    const grant = this.db.exec("DELETE FROM grants WHERE digest=? AND kind='socket' AND expires>? RETURNING side",digest,now).toArray()[0];
    if (!grant) return fail(403);
    const [client,server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server,[grant.side]);
    server.serializeAttachment({side:grant.side,visible:false});
    return new Response(null,{status:101,webSocket:client,headers:{"Sec-WebSocket-Protocol":"updates"}});
  }

  // Updates carry no keys, message bodies or account details. All data still
  // travels through the authenticated sync endpoint.
  notify(ending = false, sender = null, id = 0) {
    // A post can be removed or hidden on either side. Invalidate both
    // summaries on mutations other than appends. Never cache authorizations.
    if (!sender) this.counts.clear();
    for (const socket of this.ctx.getWebSockets()) {
      try {
        if (ending) socket.close(4001,"Ended");
        else if (sender && socket.deserializeAttachment()?.side !== sender) socket.send("message:" + id);
        else socket.send("update");
      } catch { /* The client will catch up when it reconnects. */ }
    }
  }

  // A list refresh is best effort and never part of committing a message.
  refreshLists(...users) {
    for (const user of users) if (user) {
      this.ctx.waitUntil(this.env.PROFILES.getByName(user).listChanged().catch(() => {}));
    }
  }

  presence(exclude) {
    const clients = this.ctx.getWebSockets()
      .filter(s => s !== exclude && s.readyState === 1)
      .map(s => ({socket:s,...s.deserializeAttachment()}));
    const now = Date.now();
    for (const {socket,side} of clients) {
      const others = clients.filter(c => c.side !== side && c.visible);
      const active = others.filter(c => c.until > now);
      const status = active.some(c => c.activity === "recording") ? "recording" :
        active.some(c => c.activity === "typing") ? "typing" : others.length ? "online" : "away";
      try { socket.send(status); }
      catch { /* Closing connection */ }
    }
  }

  webSocketMessage(socket, message) {
    if (!["visible","hidden","typing","recording"].includes(message)) return socket.close(1008,"Invalid event");
    const {side,activity,until} = socket.deserializeAttachment();
    if (message === activity && until > Date.now()+5000) return;
    socket.serializeAttachment({side,visible:message !== "hidden",activity:message,until:Date.now()+6500});
    this.presence();
  }
  webSocketClose(socket) { this.presence(socket); socket.close(); }
  webSocketError(socket) { this.presence(socket); socket.close(); }

  async clear(room) {
    this.notify(true);
    const id = this.ctx.id.toString();
    await Promise.all([room.creator,room.partner].filter(Boolean).map(user =>
      this.env.PROFILES.getByName(user).remove(id)
    ));
    this.tables = null;
    await this.ctx.storage.deleteAll();
  }

  // Old threads gain these tables only when someone first sends a video.
  // Reserve the encrypted payload up front. Only a complete upload can become a post.
  async startVideo(size, side, room, now) {
    if (!Number.isSafeInteger(size) || size < 1) return fail(400);
    if (size > maxVideo) return fail(413);
    if (full(room)) return fail(507);
    this.createTable("videos","CREATE TABLE IF NOT EXISTS videos (uid TEXT PRIMARY KEY, author TEXT, size INTEGER, post INTEGER UNIQUE, deadline INTEGER)");
    this.createTable("parts","CREATE TABLE IF NOT EXISTS parts (uid TEXT, idx INTEGER, data BLOB, PRIMARY KEY(uid,idx))");
    // A new attempt from this participant supersedes their unfinished upload.
    const abandoned = this.db.exec("SELECT * FROM videos WHERE author=? AND post IS NULL",side).toArray();
    for (const item of abandoned) this.removeVideo(item);
    const {bytes,expires} = this.db.exec("SELECT bytes,expires FROM room").one();
    if (storedBytes(size) + 512 + 2400 > mediaLeft(bytes)) return mediaFull(bytes);
    const uid = crypto.randomUUID();
    this.db.exec("INSERT INTO videos VALUES(?,?,?,NULL,?)",uid,side,size,now + 30 * 60000);
    this.db.exec("UPDATE room SET bytes=bytes+?",storedBytes(size));
    await this.scheduleCleanup(expires);
    return reply({uid,partSize});
  }

  removeVideo({uid,size}) {
    this.db.exec("DELETE FROM parts WHERE uid=?",uid);
    this.db.exec("DELETE FROM videos WHERE uid=?",uid);
    this.db.exec("UPDATE room SET bytes=bytes-?",storedBytes(size));
  }

  scheduleCleanup(expires) {
    const {deadline} = this.db.exec("SELECT MIN(deadline) AS deadline FROM videos").one();
    return this.ctx.storage.setAlarm(Math.min(expires,deadline ?? expires));
  }

  pendingVideo(uid, side, now) {
    if (typeof uid !== "string" || !this.exists("videos")) return null;
    return this.db.exec("SELECT * FROM videos WHERE uid=? AND post IS NULL AND author=? AND deadline>?",uid,side,now).toArray()[0];
  }

  savePart(uid, index, data, side, now) {
    const video = this.pendingVideo(uid,side,now);
    if (!video) return fail(404);
    if (!Number.isSafeInteger(index) || index < 0 || index >= Math.ceil(video.size / partSize)) return fail(400);
    const length = Math.min(partSize, video.size - index * partSize);
    if (data.byteLength !== length + overhead) return fail(400);
    this.db.exec("INSERT OR REPLACE INTO parts VALUES(?,?,?)",uid,index,data);
    return reply({ok:true});
  }

  // A timed video's encrypted chunks can be fetched before opening. Its unique
  // decryption key is inside the sealed post, released only by the one-time claim.
  getPart({id,index}, side) {
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(index) || index < 0) return fail(400);
    if (!this.exists("videos")) return fail(404);
    const row = this.db.exec(
      "SELECT data FROM videos v JOIN posts p ON p.id=v.post JOIN parts c ON c.uid=v.uid WHERE p.id=? AND c.idx=? AND (p.duration=0 OR p.author!=?)",
      id,index,side
    ).toArray()[0];
    if (!row) return fail(404);
    return new Response(row.data,{headers:{
      "Content-Type":"application/octet-stream","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"
    }});
  }

  // List only accessible file metadata. No encrypted payload, key or timed
  // sender is needed to decide what to remove. Pre-video rooms have no videos table.
  attachments() {
    const videos = this.exists("videos");
    const extras = this.exists("media_details");
    const rows = this.db.exec(`
      SELECT p.id,p.kind,p.at,CASE WHEN p.duration=0 THEN p.author END AS author,
             length(CAST(p.box AS BLOB)) + ${extras ? "COALESCE(length(d.box),0)" : "0"} AS bytes,${videos ? "v.size" : "NULL"} AS size
      FROM posts p ${videos ? "LEFT JOIN videos v ON v.post=p.id" : ""}
      ${extras ? "LEFT JOIN media_details d ON d.post=p.id" : ""}
      WHERE p.kind IN ('image','video','voice','file')
    `).toArray();
    for (const file of rows) {
      if (file.size) file.bytes += storedBytes(file.size);
    }
    return rows.sort((a,b) => b.bytes - a.bytes || b.id - a.id);
  }

  removeMedia(room, ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > maxPosts ||
        ids.some(id => !Number.isSafeInteger(id) || id <= 0)) return fail(400);
    const selected = new Set(ids);
    const files = this.attachments();
    const matches = files.filter(file => selected.has(file.id));
    const removed = matches.map(file => file.id);
    const freed = matches.reduce((total,file) => total + file.bytes,0);
    // Use only IDs that are still attachments in this room. Concurrent removals
    // or a view-once claim cannot debit the same file twice.
    if (removed.length) {
      const keys = JSON.stringify(removed);
      this.ctx.storage.transactionSync(() => {
        if (matches.some(file => chunked(file.kind))) {
          this.db.exec("DELETE FROM parts WHERE uid IN (SELECT uid FROM videos WHERE post IN (SELECT value FROM json_each(?)))",keys);
          this.db.exec("DELETE FROM videos WHERE post IN (SELECT value FROM json_each(?))",keys);
        }
        if (this.exists("media_details")) this.db.exec("DELETE FROM media_details WHERE post IN (SELECT value FROM json_each(?))",keys);
        if (this.exists("receipts")) this.db.exec("DELETE FROM receipts WHERE post IN (SELECT value FROM json_each(?))",keys);
        if (this.exists("unread")) this.db.exec("DELETE FROM unread WHERE post IN (SELECT value FROM json_each(?))",keys);
        if (this.exists("replies")) this.db.exec("DELETE FROM replies WHERE post IN (SELECT value FROM json_each(?))",keys);
        this.db.exec("UPDATE posts SET box=NULL,kind='gone',author=NULL,duration=0 WHERE id IN (SELECT value FROM json_each(?))",keys);
        this.db.exec("UPDATE room SET bytes=bytes-?,revision=revision+?",freed,removed.length);
      });
      this.notify();
      this.refreshLists(room.creator,room.partner);
    }
    return reply({removed,freed,mediaLeft:mediaLeft(room.bytes-freed),
      files:files.filter(file => !selected.has(file.id))});
  }

  async alarm() {
    if (!this.exists()) return;
    const row = this.db.exec("SELECT expires,creator,partner FROM room").toArray()[0];
    if (!row) { this.tables = null; await this.ctx.storage.deleteAll(); }
    else if (row.expires <= Date.now()) await this.clear(row);
    else if (this.exists("videos")) {
      const stale = this.db.exec("SELECT * FROM videos WHERE deadline<=?",Date.now()).toArray();
      for (const item of stale) this.removeVideo(item);
      await this.scheduleCleanup(row.expires);
    } else await this.ctx.storage.setAlarm(row.expires);
  }

  // A participant can read the two shared labels and only their own nickname.
  labelsFor(side) {
    if (!this.exists("chat_labels")) return undefined;
    const self = this.db.exec("SELECT display,nick,version FROM chat_labels WHERE side=?",side).toArray()[0];
    const peer = this.db.exec("SELECT display FROM chat_labels WHERE side!=?",side).toArray()[0];
    return {mine:self?.display, nick:self?.nick, version:self?.version || 0, other:peer?.display};
  }

  // Materialize only outstanding messages. Backfill old rooms once,
  // atomically, without changing their history, grants or encryption.
  ensureUnread() {
    if (this.exists("unread")) return;
    const receipts = this.exists("receipts"), hidden = this.exists("hidden_posts");
    this.ctx.storage.transactionSync(() => {
      this.db.exec("CREATE TABLE unread (post INTEGER PRIMARY KEY,author TEXT,at INTEGER)");
      this.db.exec(`
        INSERT INTO unread(post,author,at)
        SELECT p.id,p.author,p.at FROM posts p
        WHERE p.kind!='gone'
          ${receipts ? "AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.post=p.id AND r.state=2)" : ""}
          ${hidden ? "AND NOT EXISTS (SELECT 1 FROM hidden_posts h WHERE h.side=CASE p.author WHEN 'owner' THEN 'guest' ELSE 'owner' END AND h.post=p.id)" : ""}`);
    });
    this.tables.add("unread");
  }

  // A notification can confirm delivery, but never mark a message read.
  inbox(user,through,activity = false,receivedAt = 0) {
    if (!this.exists()) return null;
    const room = this.db.exec("SELECT creator,partner,lastId,expires FROM room").toArray()[0];
    if (!room || !user || room.expires <= Date.now()) return null;
    const side = user === room.creator ? "owner" : user === room.partner ? "guest" : null;
    if (!side) return null;
    this.ensureUnread();
    const sender = side === "owner" ? "guest" : "owner";
    // At most two summaries per warm room. Rebuild from the durable pending
    // rows on wakeup, then serve bursts without recounting a large backlog.
    let summary = this.counts.get(sender);
    if (!summary) {
      summary = this.db.exec("SELECT COUNT(*) AS count,MAX(post) AS latest,MAX(at) AS at FROM unread WHERE author=?",sender).one();
      this.counts.set(sender,summary);
    }
    if (activity) {
      const hidden = this.exists("hidden_posts");
      const visible = hidden ? " AND NOT EXISTS (SELECT 1 FROM hidden_posts h WHERE h.side=? AND h.post=p.id)" : "";
      const newest = this.db.exec("SELECT p.at FROM posts p WHERE p.kind!='gone'"+visible+" ORDER BY p.id DESC LIMIT 1",
        ...(hidden ? [side] : [])).toArray()[0];
      return {unread:summary.count,lastAt:newest?.at ?? null,joined:!!room.partner,labels:this.labelsFor(side)};
    }
    if (!summary.count) return null;
    if (receivedAt || (through > 0 && through <= room.lastId)) {
      this.ensureReceipts();
      const changed = this.db.exec(`
        INSERT INTO receipts (post,state)
        SELECT u.post,1 FROM unread u
        WHERE u.author=? AND ${receivedAt ? "u.at<=?" : "u.post<=?"}
          AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.post=u.post)`,sender,receivedAt || through);
      if (changed.rowsWritten) this.notify();
    }
    return summary;
  }

  ensureReceipts() {
    this.createTable("receipts","CREATE TABLE IF NOT EXISTS receipts (seq INTEGER PRIMARY KEY AUTOINCREMENT, post INTEGER UNIQUE, state INTEGER)");
  }

  async fetch(req) {
    const action = new URL(req.url).pathname.split("/").pop();
    if (action === "live") return this.listen(req);
    const body = await (action === "video-put" ? req.arrayBuffer() : req.json()).catch(() => null);
    if (!body || typeof body !== "object") return fail(400);
    const user = req.headers.get("X-User");
    const hasEntry = typeof body.bookmark === "string" && /^[A-Za-z0-9_-]{40,2400}$/.test(body.bookmark);
    if (action === "create") {
      const {owner, guest, intro, once, names} = body;
      if (names != null && (!owner || typeof names !== "string" || !/^[A-Za-z0-9_-]{40,1024}$/.test(names))) return fail(400);
      if (owner && (!user || !hasEntry)) return fail(401);
      if (!validKey(guest) || (owner !== null && (!validKey(owner) || owner === guest)) ||
          typeof once !== "boolean" || (!owner && !once) ||
          typeof intro !== "string" || !/^[A-Za-z0-9_-]{40,10000}$/.test(intro)) return fail(400);
      const expires = Date.now() + lifetime;
      this.db.exec("CREATE TABLE room (owner TEXT, guest TEXT, intro TEXT, onceOnly INTEGER, expires INTEGER, bytes INTEGER, lastId INTEGER, failures INTEGER, reset INTEGER, creator TEXT, partner TEXT, revision INTEGER)");
      this.db.exec("INSERT INTO room VALUES(?,?,?,?,?,0,0,0,0,?,NULL,0)",owner, guest, intro, Number(once), expires, owner ? user : null);
      if (owner) this.db.exec("CREATE TABLE posts (id INTEGER PRIMARY KEY, author TEXT, kind TEXT, at INTEGER, box TEXT, duration INTEGER)");
      // The chat's encrypted display names survive a one-time opening letter.
      if (names) {
        this.db.exec("CREATE TABLE names (box TEXT)");
        this.db.exec("INSERT INTO names VALUES(?)",names);
      }
      await this.ctx.storage.setAlarm(expires);
      if (owner) await this.env.PROFILES.getByName(user).store(this.ctx.id.toString(),body.bookmark);
      return reply({id: this.ctx.id.toString()});
    }

    const token = req.headers.get("Authorization")?.replace(/^Bearer /, "");
    if (!validKey(token)) return fail(403);
    const auth = await verifier(token);
    const codeToken = req.headers.get("X-Code");
    const codeProof = validKey(codeToken) ? await verifier(codeToken) : null;
    const tab = req.headers.get("X-Tab");
    const digest = tab ? await verifier(tab) : null;
    const now = Date.now();
    if (!this.exists()) return fail(410);
    // All checks and the read-and-delete below are synchronous in the same object.
    // No other request can interleave between claiming a letter and removing it.
    const room = this.db.exec("SELECT * FROM room").toArray()[0];
    if (!room || room.expires <= now) return fail(410);
    let grant;
    if (digest) {
      if (!room.owner || !this.exists("grants")) return fail(401);
      const cutoff = Number(req.headers.get("X-Password-Changed")) || 0;
      grant = this.db.exec("SELECT side FROM grants WHERE kind='tab' AND digest=? AND user=? AND expires>?",digest,user,Math.max(now,cutoff + 86400000)).toArray()[0];
      if (!grant) return fail(401);
    }
    if (room.reset > now && room.failures >= 8) return fail(429);
    const access = room.owner && this.exists("access_key") ? this.db.exec("SELECT * FROM access_key").one() : null;
    // A rotated room requires both the current code proof and the original
    // participant's link proof. Only the browser can unwrap the content key.
    if (action === "key") {
      if (!user || !room.owner) return fail(401);
      if (room.partner && user !== room.partner && user !== room.creator) return fail(412);
      if (!access) return reply({wrapped:null});
      if (auth === access.digest) return reply({wrapped:access.wrapped,salt:access.salt});
    } else if (access && access.digest !== codeProof) return fail(428);
    const side = action === "key" ? null : auth === room.guest ? "guest" : auth === room.owner ? "owner" : null;
    if (!side) {
      if (room.reset <= now) this.db.exec("UPDATE room SET failures=1, reset=?", now + 60000);
      else this.db.exec("UPDATE room SET failures=failures+1");
      return fail(403);
    }
    if (grant && grant.side !== side) return fail(401);
    let joining = false;
    if (room.owner) {
      if (!user) return fail(401);
      if (side === "owner" && room.creator !== user) return fail(412);
      if (side === "guest") {
        if (room.creator === user || (room.partner && room.partner !== user)) return fail(412);
        if (!room.partner) {
          if (action !== "open" || !hasEntry) return fail(403);
          this.db.exec("UPDATE room SET partner=?",user);
          joining = true;
        }
      }
    }
    if (action === "open") {
      const names = room.owner && this.exists("names") ? this.db.exec("SELECT box FROM names").one().box : null;
      const intro = room.onceOnly && side === "owner" ? null : room.intro;
      if (room.onceOnly && side === "guest" && intro) {
        if (room.owner) this.db.exec("UPDATE room SET intro=NULL");
        else {
          this.db.exec("DELETE FROM room");
          this.tables = null;
          await this.ctx.storage.deleteAll();
        }
      }
      const resumeUntil = room.owner && !grant && validKey(body.remember) ? now + 86400000 : null;
      if (resumeUntil) this.grant(body.remember,"tab",user,side,resumeUntil);
      if (joining) {
        await this.env.PROFILES.getByName(user).store(this.ctx.id.toString(),body.bookmark);
        this.refreshLists(room.creator);
      }
      return reply({intro, names, side, labels:room.owner ? this.labelsFor(side) : undefined,
        chat: !!room.owner, once: !!room.onceOnly,resumeUntil,lastId:room.lastId});
    }
    if (!room.owner) return fail(403);

    if (action === "shelf-name") {
      // Only the signed-in recipient can save a label for their own existing chat.
      if (grant || side !== "guest" || room.partner !== user) return fail(403);
      if (typeof body.box !== "string" || !/^[A-Za-z0-9_-]{39,256}$/.test(body.box)) return fail(400);
      await this.env.PROFILES.getByName(user).saveName(this.ctx.id.toString(),body.box);
      return reply({ok:true});
    }

    if (action === "chat-labels") {
      const {mine,nick,version} = body;
      const valid = value => typeof value === "string" && /^[A-Za-z0-9_-]{38,256}$/.test(value);
      if ((mine === undefined && nick === undefined) || (mine !== undefined && !valid(mine)) ||
          (nick !== undefined && nick !== null && !valid(nick)) || !Number.isSafeInteger(version)) return fail(400);
      const old = this.labelsFor(side);
      if ((old?.version || 0) !== version) return fail(409);
      this.createTable("chat_labels","CREATE TABLE IF NOT EXISTS chat_labels (side TEXT PRIMARY KEY,display TEXT,nick TEXT,version INTEGER)");
      this.db.exec("INSERT OR REPLACE INTO chat_labels VALUES(?,?,?,?)", side, mine ?? old?.mine ?? null,
        nick === undefined ? old?.nick ?? null : nick, version+1);
      this.notify();
      this.refreshLists(user,mine ? (side === "owner" ? room.partner : room.creator) : null);
      return reply({labels:this.labelsFor(side)});
    }

    if (action === "change-code") {
      const {wrapped,salt,next} = body;
      if (!validKey(next) || next === access?.digest ||
          typeof salt !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(salt) ||
          typeof wrapped !== "string" || !/^[A-Za-z0-9_-]{123}$/.test(wrapped)) return fail(400);
      this.createTable("access_key","CREATE TABLE IF NOT EXISTS access_key (id INTEGER PRIMARY KEY,digest TEXT,salt TEXT,wrapped TEXT)");
      this.db.exec("INSERT OR REPLACE INTO access_key VALUES(1,?,?,?)",next,salt,wrapped);
      this.db.exec("UPDATE room SET failures=0,reset=0");
      if (this.exists("grants")) this.db.exec("DELETE FROM grants WHERE kind='socket'");
      for (const socket of this.ctx.getWebSockets()) {
        try { socket.close(4002,"Code changed"); } catch { /* Already disconnected */ }
      }
      return reply({ok:true});
    }
    if (action === "watch") {
      if (!validKey(body.ticket)) return fail(400);
      this.grant(body.ticket,"socket",user,side,now + 30000);
      return reply({ok:true,heartbeat:true});
    }
    if (action === "forget") {
      if (!grant) return fail(401);
      this.db.exec("DELETE FROM grants WHERE digest=?",digest);
      return reply({ok:true});
    }
    if (action === "end") {
      this.db.exec("DELETE FROM room");
      await this.clear(room);
      return reply({ok: true});
    }
    if (action === "storage") return reply({files:this.attachments(),mediaLeft:mediaLeft(room.bytes),mediaCapacity:mediaCeiling});
    if (action === "remove-media") return this.removeMedia(room,body.ids);
    if (action === "ack") {
      // Only the receiving side can acknowledge a post. Older devices and
      // late deliveries must never downgrade an existing read receipt.
      const {items} = body;
      if (!Array.isArray(items) || !items.length || items.length > 100 ||
          items.some(i => !Array.isArray(i) || i.length !== 2 || !Number.isSafeInteger(i[0]) || i[0] < 1 ||
            ![1,2].includes(i[1]))) return fail(400);
      this.ensureReceipts();
      const change = this.db.exec(`
        INSERT OR REPLACE INTO receipts (post,state)
        SELECT p.id, MAX(j.value ->> 1)
        FROM json_each(?) j JOIN posts p ON p.id=(j.value ->> 0)
        LEFT JOIN receipts r ON r.post=p.id
        WHERE p.author!=? AND p.kind!='gone' AND (p.duration=0 OR (j.value ->> 1)=1)
          AND COALESCE(r.state,0)<(j.value ->> 1)
        GROUP BY p.id`,JSON.stringify(items),side);
      if (change.rowsWritten) {
        this.notify();
        if (items.some(([,state]) => state === 2)) {
          // Only the IDs actually marked read can leave the recipient's list.
          if (this.exists("unread")) this.db.exec(`
            DELETE FROM unread WHERE post IN (
              SELECT r.post FROM json_each(?) j JOIN receipts r ON r.post=(j.value ->> 0)
              WHERE r.state=2)`,JSON.stringify(items));
          this.refreshLists(user);
        }
      }
      return reply({ok:true});
    }
    if (action === "edit" || action === "delete") {
      if (!Number.isSafeInteger(body.id) || body.id < 1) return fail(400);
      const post = this.db.exec("SELECT id,kind,duration,author,length(box) AS size FROM posts WHERE id=? AND kind!='gone'",body.id).toArray()[0];
      if (!post) return fail(404);
      if (action === "delete" && body.scope === "me") {
        this.createTable("hidden_posts","CREATE TABLE IF NOT EXISTS hidden_posts (side TEXT,post INTEGER,PRIMARY KEY(side,post))");
        this.db.exec("INSERT OR IGNORE INTO hidden_posts VALUES(?,?)",side,post.id);
        if (post.author !== side && this.exists("unread")) this.db.exec("DELETE FROM unread WHERE post=?",post.id);
        this.notify();
        this.refreshLists(user);
        return reply({ok:true});
      }
      if (post.author !== side) return fail(403);
      if (action === "edit") {
        if (post.kind !== "text" || post.duration) return fail(403);
        if (typeof body.box !== "string" || !/^[A-Za-z0-9_-]{39,14000}$/.test(body.box)) return fail(400);
        const difference = body.box.length - post.size;
        if (room.bytes + difference > maxRoom) return fail(507);
        this.createTable("edits","CREATE TABLE IF NOT EXISTS edits (seq INTEGER PRIMARY KEY AUTOINCREMENT,post INTEGER UNIQUE)");
        const prior = this.db.exec("SELECT seq FROM edits WHERE post=?",post.id).toArray()[0]?.seq || 0;
        if (body.version !== prior) return fail(409);
        this.ctx.storage.transactionSync(() => {
          this.db.exec("UPDATE posts SET box=? WHERE id=?",body.box,post.id);
          this.db.exec("INSERT OR REPLACE INTO edits(post) VALUES(?)",post.id);
          this.db.exec("UPDATE room SET bytes=bytes+?",difference);
        });
      } else {
        if (body.scope !== "everyone") return fail(400);
        if (post.kind !== "text") return this.removeMedia(room,[post.id]);
        this.ctx.storage.transactionSync(() => {
          this.db.exec("UPDATE posts SET box=NULL,kind='gone',author=NULL,duration=0 WHERE id=?",post.id);
          for (const table of ["receipts","replies","edits","hidden_posts","unread"]) if (this.exists(table))
            this.db.exec("DELETE FROM "+table+" WHERE post=?",post.id);
          this.db.exec("UPDATE room SET bytes=bytes-?,revision=revision+1",post.size);
        });
        this.refreshLists(room.creator,room.partner);
      }
      this.notify();
      return reply({ok:true});
    }
    if (action === "sync") {
      const {after} = body;
      if (!Number.isSafeInteger(after) || after < 0) return fail(400);
      const posts = this.db.exec(
        "SELECT id,author,kind,at,duration,CASE WHEN kind='text' AND duration=0 THEN box END AS box FROM posts WHERE id>? ORDER BY id LIMIT 50",
        after
      ).toArray();
      for (const post of posts) {
        if (chunked(post.kind)) post.size = this.db.exec("SELECT size FROM videos WHERE post=?",post.id).one().size;
      }
      // A timed attachment never exposes its caption or waveform until claimed.
      if (posts.length && this.exists("media_details")) {
        const rows = this.db.exec("SELECT d.post,d.box FROM media_details d JOIN posts p ON p.id=d.post WHERE d.post>? AND d.post<=? AND p.duration=0",after,posts.at(-1).id).toArray();
        const details = new Map(rows.map(row=>[row.post,row.box]));
        for (const post of posts) if (details.has(post.id)) post.detail = details.get(post.id);
      }
      if (posts.length && this.exists("replies")) {
        const parents = this.db.exec("SELECT post,parent FROM replies WHERE post>? AND post<=?",after,posts.at(-1).id).toArray();
        const refs = new Map(parents.map(row => [row.post,row.parent]));
        for (const post of posts) {
          if (post.kind !== "gone" && !post.duration && refs.has(post.id)) post.replyTo = refs.get(post.id);
        }
      }
      const gone = !after || body.revision === room.revision ? [] :
        this.db.exec("SELECT id FROM posts WHERE kind='gone' AND id<=?",after).toArray().map(p => p.id);
      const hidden = this.exists("hidden_posts") ? new Set(this.db.exec(
        "SELECT post FROM hidden_posts WHERE side=?",side).toArray().map(row=>row.post)) : null;
      if (hidden) {
        for (const id of hidden) if (id<=after) gone.push(id);
        for (let i=0; i<posts.length; i++) if (hidden.has(posts[i].id)) posts[i] = {kind:"gone",id:posts[i].id};
      }
      let edits = [], editCursor = Number.isSafeInteger(body.editCursor) ? body.editCursor : 0;
      if (this.exists("edits")) {
        const changes = this.db.exec("SELECT e.seq,p.id,p.author,p.box FROM edits e JOIN posts p ON p.id=e.post WHERE e.seq>? AND p.id<=? ORDER BY e.seq LIMIT 25",editCursor,after).toArray();
        editCursor = changes.at(-1)?.seq || editCursor;
        edits = changes.filter(change=>!hidden?.has(change.id));
        const versions = new Map(this.db.exec("SELECT post,seq FROM edits WHERE post>? AND post<=?",after,posts.at(-1)?.id || after).toArray().map(e=>[e.post,e.seq]));
        for (const post of posts) if (versions.has(post.id)) post.edited = versions.get(post.id);
      }
      // Include prior posts whose receipt changed since the last sync, plus
      // the current page. This also restores ticks after unlocking again.
      const cursor = Number.isSafeInteger(body.cursor) && body.cursor > 0 ? body.cursor : 0;
      // Separate the two index ranges. An OR across a posts join made
      // SQLite visit every historical receipt even on an idle poll.
      const receipts = [];
      let receiptCursor = cursor;
      if (this.exists("receipts")) {
        if (after) receipts.push(...this.db.exec(
          "SELECT seq,post,state FROM receipts NOT INDEXED WHERE seq>? AND post<=?",cursor,after).toArray());
        if (posts.length) receipts.push(...this.db.exec(
          "SELECT seq,post,state FROM receipts WHERE post>? AND post<=?",after,posts.at(-1).id).toArray());
        receipts.sort((a,b)=>a.seq-b.seq);
        // Later pages always fetch receipts by post ID. Skip those rows in
        // the change feed until they actually change during pagination.
        receiptCursor = Math.max(cursor,receipts.at(-1)?.seq || 0);
        if (posts.length && posts.at(-1).id < room.lastId) {
          const newest = this.db.exec("SELECT seq FROM receipts ORDER BY seq DESC LIMIT 1").toArray()[0];
          if (newest) receiptCursor = Math.max(receiptCursor,newest.seq);
        }
      }
      return reply({posts,receipts,receiptCursor,labels:this.labelsFor(side),edits,editCursor,lastId:room.lastId, revision:room.revision, gone, mediaLeft:mediaLeft(room.bytes)});
    }
    if (action === "video-start") return this.startVideo(body.size,side,room,now);
    if (action === "video-put") {
      const index = req.headers.get("X-Part");
      if (!index) return fail(400);
      return this.savePart(req.headers.get("X-Video"),Number(index),body,side,now);
    }
    if (action === "video-cancel") {
      const video = this.pendingVideo(body.uid,side,now);
      if (video) this.removeVideo(video);
      return reply({ok:true});
    }
    if (action === "video-get") return this.getPart(body,side);
    if (action === "view") {
      if (!Number.isSafeInteger(body.id)) return fail(400);
      const post = this.db.exec("SELECT * FROM posts WHERE id=? AND duration>0",body.id).toArray()[0];
      if (!post || post.kind === "gone") return fail(404);
      if (post.author === side) return fail(403);
      if (this.exists("receipts")) this.db.exec("DELETE FROM receipts WHERE post=?",post.id);
      if (this.exists("unread")) this.db.exec("DELETE FROM unread WHERE post=?",post.id);
      if (this.exists("replies")) {
        post.replyTo = this.db.exec("SELECT parent FROM replies WHERE post=?",post.id).toArray()[0]?.parent;
        this.db.exec("DELETE FROM replies WHERE post=?",post.id);
      }
      if (post.kind === "video") this.removeVideo(this.db.exec("SELECT * FROM videos WHERE post=?",body.id).one());
      if (this.exists("media_details")) {
        post.detail = this.db.exec("SELECT box FROM media_details WHERE post=?",post.id).toArray()[0]?.box;
        if (post.detail) this.db.exec("DELETE FROM media_details WHERE post=?",post.id);
      }
      this.db.exec("UPDATE posts SET box=NULL, kind='gone', author=NULL, duration=0 WHERE id=?",body.id);
      this.db.exec("UPDATE room SET revision=revision+1, bytes=bytes-?",post.box.length + (post.detail?.length || 0));
      this.notify();
      this.refreshLists(room.creator,room.partner);
      return reply(post);
    }
    if (action === "media") {
      if (!Number.isSafeInteger(body.id)) return fail(400);
      const post = this.db.exec("SELECT kind,author,duration,CASE WHEN duration=0 THEN box END AS box FROM posts WHERE id=?",body.id).toArray()[0];
      if (!post || (post.duration && post.author === side)) return fail(404);
      if (chunked(post.kind)) {
        const video = this.db.exec("SELECT uid,size FROM videos WHERE post=?",body.id).one();
        return reply({...video,partSize,box:post.box});
      }
      return !post.duration && ["voice","image"].includes(post.kind) ? reply({box:post.box}) : fail(404);
    }
    if (action !== "send") return fail(400);
    const {kind, box, duration, detail} = body;
    if (detail != null && (kind === "text" || typeof detail !== "string" ||
        detail.length < 39 || detail.length > 2400 || /[^a-zA-Z0-9_-]/.test(detail))) return fail(400);
    if (![0,5,10,30,60].includes(duration)) return fail(400);
    if (kind === "file" && duration) return fail(400);
    if (!["text","image","voice","video","file"].includes(kind) || typeof box !== "string" ||
        box.length < 40 || box.length > (chunked(kind) ? 512 : kind === "text" ? 14000 : 1740000) ||
        /[^a-zA-Z0-9_-]/.test(box)) return fail(400);
    if (full(room)) return fail(507);
    const bytes = box.length + (detail?.length || 0);
    if (kind !== "text" && bytes > mediaLeft(room.bytes)) return mediaFull(room.bytes);
    if (room.bytes + bytes > maxRoom) return fail(507);
    const parent = body.replyTo;
    if (parent != null && (!Number.isSafeInteger(parent) ||
        !this.db.exec("SELECT 1 FROM posts WHERE id=? AND kind!='gone' AND duration=0",parent).toArray().length)) return fail(422);
    const id = room.lastId + 1;
    if (chunked(kind)) {
      const video = this.pendingVideo(body.uid,side,now);
      if (!video) return fail(404);
      const {count} = this.db.exec("SELECT COUNT(*) AS count FROM parts WHERE uid=?",video.uid).one();
      if (count !== Math.ceil(video.size / partSize)) return fail(400);
      this.db.exec("UPDATE videos SET post=?,deadline=NULL WHERE uid=?",id,video.uid);
    }
    // Store the reference only. The browser reads the quote from the original message.
    if (parent != null) {
      this.createTable("replies","CREATE TABLE IF NOT EXISTS replies (post INTEGER PRIMARY KEY, parent INTEGER)");
      this.db.exec("INSERT INTO replies VALUES(?,?)",id,parent);
    }
    if (detail) {
      this.createTable("media_details","CREATE TABLE IF NOT EXISTS media_details (post INTEGER PRIMARY KEY, box TEXT)");
      this.db.exec("INSERT INTO media_details VALUES(?,?)",id,detail);
    }
    this.db.exec("INSERT INTO posts VALUES(?,?,?,?,?,?)",id, side, kind, now, box, duration);
    if (this.exists("unread")) {
      this.db.exec("INSERT INTO unread(post,author,at) VALUES(?,?,?)",id,side,now);
      const summary = this.counts.get(side);
      if (summary) this.counts.set(side,{count:summary.count+1,latest:id,at:Math.max(summary.at || 0,now)});
    }
    this.db.exec("UPDATE room SET expires=?, bytes=bytes+?, lastId=?",now + lifetime,bytes,id);
    this.notify(false,side,id);
    const receiver = side === "owner" ? room.partner : room.creator;
    this.refreshLists(user);
    // Closing a phone can leave a stale "visible" socket. Never let that
    // silence another device. Wake tray/list subscribers independently of FCM.
    this.refreshLists(receiver);
    if (receiver && this.env.FCM_SENDER) {
      const visible = this.ctx.getWebSockets(side === "owner" ? "guest" : "owner")
        .some(s => s.readyState === 1 && s.deserializeAttachment()?.visible);
      this.ctx.waitUntil(this.alertIfUnseen(receiver,id,now,visible).catch(() => {}));
    }
    // The original alarm checks the updated expiry before removing anything.
    return reply({id});
  }

  async alertIfUnseen(receiver,id,at,visible) {
    // Give an open conversation time to acknowledge the message. Only a
    // real read, removal or room closure suppresses a pending notification.
    if (visible) await new Promise(resolve => setTimeout(resolve,1800));
    if (!this.exists("room") || !this.db.exec("SELECT 1 FROM room WHERE expires>?",Date.now()).toArray().length ||
        !this.db.exec("SELECT 1 FROM posts WHERE id=? AND kind!='gone'",id).toArray().length ||
        (this.exists("receipts") && this.db.exec("SELECT 1 FROM receipts WHERE post=? AND state=2",id).toArray().length)) return;
    await this.env.PROFILES.getByName(receiver).alert(this.ctx.id.toString(),at);
  }
}

// Profiles contain a password verifier and encrypted bookmarks. There is no
// directory, user search or API for adding someone to another account's list.
export class Profile extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = ctx.storage.sql;
  }

  authenticate(digest, signup, signingIn) {
    const exists = this.db.exec("SELECT 1 FROM sqlite_master WHERE name='login'").toArray().length;
    if (!exists) {
      if (!signup) return 401;
      this.db.exec("CREATE TABLE login (digest TEXT, failures INTEGER, reset INTEGER)");
      this.db.exec("INSERT INTO login VALUES(?,0,0)",digest);
      this.db.exec("CREATE TABLE shelf (room TEXT PRIMARY KEY, entry TEXT, added INTEGER)");
      return 200;
    }
    if (signup) return 409;
    const {digest:saved,failures,reset} = this.db.exec("SELECT * FROM login").one();
    const now = Date.now();
    if (reset > now && failures >= 8) return 429;
    if (digest === saved) return 200;
    // A device still polling with its revoked credential must not lock the
    // owner out of their new password. Explicit login attempts stay limited.
    if (!signingIn && this.recoveryState()?.revoked === digest) return "revoked";
    if (reset <= now) this.db.exec("UPDATE login SET reset=?,failures=1",now+60000);
    else this.db.exec("UPDATE login SET failures=failures+1");
    return 401;
  }

  recoveryState() {
    if (!this.db.exec("SELECT 1 FROM sqlite_master WHERE name='recovery'").toArray().length) return null;
    return this.db.exec("SELECT * FROM recovery WHERE id=1").toArray()[0];
  }

  passwordChanged() { return this.recoveryState()?.changed || 0; }

  passwordBox(login) {
    if (!this.db.exec("SELECT 1 FROM login WHERE digest=?",login).toArray().length) throw Error("Account changed");
    return this.recoveryState()?.passwordBox || null;
  }

  setRecovery(login,proof,wrapped) {
    if (!this.db.exec("SELECT 1 FROM login WHERE digest=?",login).toArray().length) return false;
    this.ensureRecovery();
    this.db.exec("INSERT INTO recovery(id,proof,backup) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET proof=excluded.proof,backup=excluded.backup",proof,wrapped);
    return true;
  }

  recover(proof) {
    const record = this.recoveryState();
    return record?.proof === proof ? record.backup : null;
  }

  ensureRecovery() {
    this.db.exec("CREATE TABLE IF NOT EXISTS recovery (id INTEGER PRIMARY KEY, proof TEXT, backup TEXT, passwordBox TEXT, changed INTEGER, revoked TEXT)");
    this.db.exec("INSERT OR IGNORE INTO recovery(id) VALUES(1)");
  }
  emailProfile(digest) {
    if (!this.db.exec("SELECT 1 FROM sqlite_master WHERE name='login'").toArray().length) return false;
    return !digest || !!this.db.exec("SELECT 1 FROM login WHERE digest=?",digest).toArray().length;
  }
  emailInfo() {
    if (!this.db.exec("SELECT 1 FROM sqlite_master WHERE name='email_recovery'").toArray().length) return null;
    return this.db.exec("SELECT * FROM email_recovery WHERE id=1").toArray()[0];
  }
  linkedEmail(digest) { return !!(digest && this.emailProfile(digest) && this.emailInfo()?.address); }
  unlinkEmail(digest) {
    if (!digest || !this.emailProfile(digest)) return false;
    if (this.emailInfo()) this.db.exec("DELETE FROM email_recovery");
    return true;
  }
  issueEmail(digest,address,mode,proof) {
    const now=Date.now(), info=this.emailInfo();
    if (!this.emailProfile(digest) || (mode==="link"?!digest:info?.address!==address) || info?.sent>now-60000) return false;
    this.db.exec("CREATE TABLE IF NOT EXISTS email_recovery(id INTEGER PRIMARY KEY,address TEXT,salt TEXT,backup TEXT,pending TEXT,mode TEXT,code TEXT,expires INTEGER,attempts INTEGER,sent INTEGER,token TEXT,pendingSalt TEXT)");
    this.db.exec("INSERT OR IGNORE INTO email_recovery(id) VALUES(1)");
    this.db.exec("UPDATE email_recovery SET pending=?,mode=?,code=?,expires=?,attempts=5,sent=?,token=NULL,pendingSalt=? WHERE id=1",
      address,mode,proof,now+600000,now,mode==="link"?crypto.randomUUID():info.salt);
    return true;
  }
  cancelEmail(proof) {
    if (this.emailInfo()) this.db.exec("UPDATE email_recovery SET code=NULL,sent=NULL WHERE code=?",proof);
  }
  checkEmail(digest,address,mode,proof,token) {
    const info=this.emailInfo();
    if (!info?.code || info.expires<=Date.now() || info.attempts<=0 || mode!==info.mode || address!==info.pending ||
        (mode==="link" && !(digest && this.emailProfile(digest)))) return null;
    if (info.code!==proof) {
      this.db.exec("UPDATE email_recovery SET attempts=attempts-1 WHERE id=1");
      return null;
    }
    this.db.exec("UPDATE email_recovery SET code=NULL,token=?,expires=? WHERE id=1",token,Date.now()+120000);
    return {salt:info.pendingSalt,wrapped:mode==="reset"?info.backup:null};
  }
  finishEmail(digest,address,mode,token,wrapped,next) {
    const info=this.emailInfo();
    if (!info?.token || info.token!==token || info.mode!==mode || info.pending!==address || info.expires<=Date.now()) return false;
    if (mode==="link") {
      if (!digest || !this.emailProfile(digest)) return false;
      this.db.exec("UPDATE email_recovery SET address=pending,salt=pendingSalt,backup=?,code=NULL,token=NULL,sent=NULL WHERE id=1",wrapped);
      return true;
    }
    if (mode!=="reset" || info.address!==address || !next) return false;
    return this.resetPassword(null,next,wrapped,token);
  }

  resetPassword(proof,next,wrapped,emailToken=null) {
    // Atomically consume the one-use recovery proof and preserve the encrypted
    // bookmarks. Only the client can unwrap their key with the new password.
    const ok = this.ctx.storage.transactionSync(() => {
      if (emailToken) {
        const info=this.emailInfo();
        if (info?.mode!=="reset" || info.token!==emailToken || info.expires<=Date.now()) return false;
      } else if (!proof || !this.recover(proof)) return false;
      if (this.db.exec("SELECT 1 FROM login WHERE digest=?",next).toArray().length) return false;
      this.ensureRecovery();
      if (this.emailInfo()) this.db.exec("UPDATE email_recovery SET token=NULL,code=NULL,sent=NULL WHERE id=1");
      // Keep just the last revoked verifier to distinguish stale signed-in
      // devices from wrong guesses. Do not reveal reset status to guesses.
      this.db.exec("UPDATE recovery SET proof=NULL,backup=NULL,passwordBox=?,changed=?,revoked=(SELECT digest FROM login) WHERE id=1",wrapped,Date.now());
      this.db.exec("UPDATE login SET digest=?,failures=0,reset=0",next);
      if (this.hasDevices()) this.db.exec("DELETE FROM devices");
      if (this.db.exec("SELECT 1 FROM sqlite_master WHERE name='list_tickets'").toArray().length) this.db.exec("DELETE FROM list_tickets");
      return true;
    });
    if (ok) for (const socket of this.ctx.getWebSockets()) socket.close(4001,"Password changed");
    return ok;
  }

  async dropEmpty(digest) {
    if (!this.db.exec("SELECT 1 FROM login WHERE digest=?",digest).toArray().length ||
        this.db.exec("SELECT 1 FROM shelf LIMIT 1").toArray().length) return false;
    for (const socket of this.ctx.getWebSockets()) socket.close(4001,"Signed out");
    await this.ctx.storage.deleteAll();
    return true;
  }

  // A one-use ticket subscribes only to a signal that the list changed.
  // The authenticated list endpoint is still required to obtain any data.
  watchList(digest) {
    const now = Date.now();
    this.db.exec("CREATE TABLE IF NOT EXISTS list_tickets (digest TEXT PRIMARY KEY, expires INTEGER)");
    this.db.exec("DELETE FROM list_tickets WHERE expires<=?",now);
    this.db.exec("INSERT OR IGNORE INTO list_tickets VALUES(?,?)",digest,now+30000);
    return this.ctx.id.toString();
  }

  async fetch(req) {
    const [protocol,ticket] = (req.headers.get("Sec-WebSocket-Protocol") || "").split(/,\s*/);
    if (protocol !== "shelf" || !validKey(ticket)) return fail(403);
    const digest = await verifier(ticket);
    if (!this.db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='list_tickets'").toArray().length ||
        !this.db.exec("DELETE FROM list_tickets WHERE digest=? AND expires>? RETURNING digest",digest,Date.now()).toArray().length) return fail(403);
    const [client,server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null,{status:101,webSocket:client,headers:{"Sec-WebSocket-Protocol":"shelf"}});
  }

  webSocketMessage(socket) { socket.close(1008,"Read only"); }
  webSocketClose(socket) { socket.close(); }
  webSocketError(socket) { socket.close(); }

  listChanged() {
    // Retire the old key before waking any clients. A slow cache write for
    // an earlier check cannot hide a new message after this notification.
    if (this.env.LOVE_REDIS && this.ctx.storage.kv.get("inbox-epoch")) {
      this.ctx.storage.kv.delete("inbox-epoch");
    }
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send("refresh"); } catch { /* Refetch on reconnect. */ }
    }
  }

  linkDevice(binding,token) {
    this.db.exec("CREATE TABLE IF NOT EXISTS devices (binding TEXT PRIMARY KEY, token TEXT UNIQUE, touched INTEGER)");
    this.db.exec("INSERT OR REPLACE INTO devices VALUES(?,?,?)",binding,token,Date.now());
    this.db.exec("DELETE FROM devices WHERE binding NOT IN (SELECT binding FROM devices ORDER BY touched DESC LIMIT 6)");
  }

  hasDevices() {
    return this.db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='devices'").toArray().length > 0;
  }

  unlinkDevice(binding) {
    if (this.hasDevices()) this.db.exec("DELETE FROM devices WHERE binding=?",binding);
  }

  deviceStatus() {
    const count = this.hasDevices() ? this.db.exec("SELECT COUNT(*) AS n FROM devices").one().n : 0;
    return {count,state:this.lastPush || "idle"};
  }

  async alert(room,at) {
    if (!this.hasDevices() || !this.db.exec("SELECT 1 FROM shelf WHERE room=?",room).toArray().length) return;
    const devices = this.db.exec("SELECT binding,token FROM devices").toArray();
    if (!devices.length) return;
    this.lastPush = "sending";
    try {
      this.lastPush = await notifyDevices(this.env.FCM_SENDER,devices,at,(binding,token) => {
        if (this.hasDevices()) this.db.exec("DELETE FROM devices WHERE binding=? AND token=?",binding,token);
      });
    } catch (error) {
      this.lastPush = /^FCM authorization \d+$/.test(error.message) ? error.message :
        ["SyntaxError","DataError","TypeError","InvalidCharacterError","OperationError","TimeoutError"].includes(error.name)
          ? error.name : "configuration-error";
    }
  }

  readPage(digest,kind,offset,ticket,cacheable) {
    const status = this.authenticate(digest,false,false);
    if (status !== 200) return {status};
    const live = ticket ? this.watchList(ticket) : undefined;
    // Background callers get IDs only, never encrypted bookmarks or names.
    const rows = kind === "inbox"
      ? this.db.exec("SELECT room FROM shelf ORDER BY added DESC,room LIMIT 13 OFFSET ?",offset).toArray().map(i => i.room)
      : this.list(offset);
    let epoch;
    if (cacheable && kind === "inbox" && rows.length) {
      epoch = this.ctx.storage.kv.get("inbox-epoch");
      if (!epoch) {
        epoch = crypto.randomUUID();
        this.ctx.storage.kv.put("inbox-epoch",epoch);
      }
    }
    return {status,rows,live,epoch};
  }

  hasNames() {
    return this.db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shelf_names'").toArray().length > 0;
  }

  saveName(room,box) {
    // Preserve the encrypted invitation and its original date, even for older profiles.
    this.db.exec("CREATE TABLE IF NOT EXISTS shelf_names (room TEXT PRIMARY KEY, box TEXT NOT NULL)");
    this.db.exec("INSERT OR REPLACE INTO shelf_names SELECT room,? FROM shelf WHERE room=?",box,room);
    this.listChanged();
  }

  list(offset = null) {
    // The final live refresh can arrive while an empty profile is being deleted.
    if (!this.db.exec("SELECT 1 FROM sqlite_master WHERE name='shelf'").toArray().length) return [];
    const query = this.hasNames()
      ? "SELECT shelf.room,entry,added,box AS nameBox FROM shelf LEFT JOIN shelf_names USING(room)"
      : "SELECT room,entry,added FROM shelf";
    const ordered = query + " ORDER BY added DESC,shelf.room";
    return (offset === null ? this.db.exec(ordered) : this.db.exec(ordered + " LIMIT 13 OFFSET ?",offset)).toArray();
  }

  store(room,entry) {
    this.db.exec("INSERT OR IGNORE INTO shelf VALUES(?,?,?)",room,entry,Date.now());
    this.listChanged();
  }

  remove(room) {
    if (this.hasNames()) this.db.exec("DELETE FROM shelf_names WHERE room=?",room);
    this.db.exec("DELETE FROM shelf WHERE room=?",room);
    this.listChanged();
  }
}
