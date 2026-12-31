import { DurableObject } from "cloudflare:workers";

const lifetime = 30 * 86400000;
const validKey = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const reply = (data, status = 200) => Response.json(data, {
  status, headers: {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
});
const fail = status => reply({error: status}, status);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method !== "POST" || req.headers.get("Origin") !== url.origin ||
        req.headers.get("Content-Type") !== "application/json") return fail(403);
    const route = /^\/api\/(login|register|list|remove-profile|create|[0-9a-f]{64}\/(?:open|sync|send|media|view|end))$/.exec(url.pathname);
    if (!route) return fail(404);
    const [room, action] = route[1].split("/");
    const fresh = room === "create";
    const length = Number(req.headers.get("Content-Length"));
    if (!length || length > (action === "send" ? 1750000 : 16000)) return fail(413);
    const ip = req.headers.get("CF-Connecting-IP") || "local";
    const limiter = fresh || room === "register" ? env.NEW_ROOMS : env.TRANSFERS;
    if (!(await limiter.limit({key: ip})).success) return fail(429);
    const user = req.headers.get("X-User");
    if (user !== null || (!fresh && !action)) {
      const login = req.headers.get("X-Login");
      if (!validKey(user) || !validKey(login)) return fail(401);
      const profile = env.PROFILES.getByName(user);
      const status = await profile.authenticate(await verifier(login),room === "register");
      if (status !== 200) return fail(status);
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
  }

  exists() {
    return !!this.db.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='room'").toArray().length;
  }

  async clear(room) {
    const id = this.ctx.id.toString();
    await Promise.all([room.creator,room.partner].filter(Boolean).map(user =>
      this.env.PROFILES.getByName(user).remove(id)
    ));
    await this.ctx.storage.deleteAll();
  }

  async alarm() {
    if (!this.exists()) return;
    const row = this.db.exec("SELECT expires,creator,partner FROM room").toArray()[0];
    if (!row) await this.ctx.storage.deleteAll();
    else if (row.expires <= Date.now()) await this.clear(row);
    else await this.ctx.storage.setAlarm(row.expires);
  }

  async fetch(req) {
    const action = new URL(req.url).pathname.split("/").pop();
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return fail(400);
    const user = req.headers.get("X-User");
    const hasEntry = typeof body.bookmark === "string" && /^[A-Za-z0-9_-]{40,2400}$/.test(body.bookmark);
    if (action === "create") {
      const {owner, guest, intro, once} = body;
      if (owner && (!user || !hasEntry)) return fail(401);
      if (!validKey(guest) || (owner !== null && (!validKey(owner) || owner === guest)) ||
          typeof once !== "boolean" || (!owner && !once) ||
          typeof intro !== "string" || !/^[A-Za-z0-9_-]{40,10000}$/.test(intro)) return fail(400);
      const expires = Date.now() + lifetime;
      this.db.exec("CREATE TABLE room (owner TEXT, guest TEXT, intro TEXT, onceOnly INTEGER, expires INTEGER, bytes INTEGER, lastId INTEGER, failures INTEGER, reset INTEGER, creator TEXT, partner TEXT, revision INTEGER)");
      this.db.exec("INSERT INTO room VALUES(?,?,?,?,?,0,0,0,0,?,NULL,0)",owner, guest, intro, Number(once), expires, owner ? user : null);
      if (owner) this.db.exec("CREATE TABLE posts (id INTEGER PRIMARY KEY, author TEXT, kind TEXT, at INTEGER, box TEXT, duration INTEGER)");
      await this.ctx.storage.setAlarm(expires);
      if (owner) await this.env.PROFILES.getByName(user).store(this.ctx.id.toString(),body.bookmark);
      return reply({id: this.ctx.id.toString()});
    }

    const token = req.headers.get("Authorization")?.replace(/^Bearer /, "");
    if (!validKey(token)) return fail(403);
    const auth = await verifier(token);
    const now = Date.now();
    if (!this.exists()) return fail(410);
    // All checks and the read-and-delete below are synchronous in the same object.
    // No other request can interleave between claiming a letter and removing it.
    const room = this.db.exec("SELECT * FROM room").toArray()[0];
    if (!room || room.expires <= now) return fail(410);
    if (room.reset > now && room.failures >= 8) return fail(429);
    const side = auth === room.guest ? "guest" : auth === room.owner ? "owner" : null;
    if (!side) {
      if (room.reset <= now) this.db.exec("UPDATE room SET failures=1, reset=?", now + 60000);
      else this.db.exec("UPDATE room SET failures=failures+1");
      return fail(403);
    }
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
      const intro = room.onceOnly && side === "owner" ? null : room.intro;
      if (room.onceOnly && side === "guest" && intro) {
        if (room.owner) this.db.exec("UPDATE room SET intro=NULL");
        else {
          this.db.exec("DELETE FROM room");
          await this.ctx.storage.deleteAll();
        }
      }
      if (joining) await this.env.PROFILES.getByName(user).store(this.ctx.id.toString(),body.bookmark);
      return reply({intro, side, chat: !!room.owner, once: !!room.onceOnly});
    }
    if (!room.owner) return fail(403);

    if (action === "end") {
      this.db.exec("DELETE FROM room");
      await this.clear(room);
      return reply({ok: true});
    }
    if (action === "sync") {
      const {after} = body;
      if (!Number.isSafeInteger(after) || after < 0) return fail(400);
      const posts = this.db.exec(
        "SELECT id,author,kind,at,duration,CASE WHEN kind='text' AND duration=0 THEN box END AS box FROM posts WHERE id>? ORDER BY id LIMIT 50",
        after
      ).toArray();
      const gone = body.revision === room.revision ? [] :
        this.db.exec("SELECT id FROM posts WHERE kind='gone'").toArray().map(p => p.id);
      return reply({posts, lastId: room.lastId, revision:room.revision, gone});
    }
    if (action === "view") {
      if (!Number.isSafeInteger(body.id)) return fail(400);
      const post = this.db.exec("SELECT * FROM posts WHERE id=? AND duration>0",body.id).toArray()[0];
      if (!post || post.kind === "gone") return fail(404);
      if (post.author === side) return fail(403);
      this.db.exec("UPDATE posts SET box=NULL, kind='gone', author=NULL, duration=0 WHERE id=?",body.id);
      this.db.exec("UPDATE room SET revision=revision+1, bytes=bytes-?",post.box.length);
      return reply(post);
    }
    if (action === "media") {
      if (!Number.isSafeInteger(body.id)) return fail(400);
      const post = this.db.exec("SELECT box FROM posts WHERE id=? AND kind IN ('voice','image') AND duration=0",body.id).toArray()[0];
      return post ? reply(post) : fail(404);
    }
    if (action !== "send") return fail(400);
    const {kind, box, duration} = body;
    if (![0,5,10,30,60].includes(duration)) return fail(400);
    if (!["text","image","voice"].includes(kind) || typeof box !== "string" ||
        box.length < 40 || box.length > (kind === "text" ? 14000 : 1740000) ||
        /[^a-zA-Z0-9_-]/.test(box)) return fail(400);
    if (room.bytes + box.length > 16 * 1024 * 1024 || room.lastId >= 1500) return fail(507);
    const id = room.lastId + 1;
    this.db.exec("INSERT INTO posts VALUES(?,?,?,?,?,?)",id, side, kind, now, box, duration);
    this.db.exec("UPDATE room SET expires=?, bytes=bytes+?, lastId=?",now + lifetime,box.length,id);
    // The original alarm checks the updated expiry before removing anything.
    return reply({id});
  }
}

// Profiles contain a password verifier and encrypted bookmarks. There is no
// directory, user search or API for adding someone to another account's list.
export class Profile extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = ctx.storage.sql;
  }

  authenticate(digest, signup) {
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
    if (reset <= now) this.db.exec("UPDATE login SET reset=?,failures=1",now+60000);
    else this.db.exec("UPDATE login SET failures=failures+1");
    return 401;
  }

  async dropEmpty(digest) {
    if (!this.db.exec("SELECT 1 FROM login WHERE digest=?",digest).toArray().length ||
        this.db.exec("SELECT 1 FROM shelf LIMIT 1").toArray().length) return false;
    await this.ctx.storage.deleteAll();
    return true;
  }

  list() {
    return this.db.exec("SELECT room,entry,added FROM shelf ORDER BY added DESC").toArray();
  }

  store(room,entry) {
    this.db.exec("INSERT OR IGNORE INTO shelf VALUES(?,?,?)",room,entry,Date.now());
  }

  remove(room) {
    this.db.exec("DELETE FROM shelf WHERE room=?",room);
  }
}
