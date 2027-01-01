// Optional Upstash cache for quiet background inbox pages. Only opaque
// revision keys and "0" leave Cloudflare. Authorization always happens first.
// A miss, a timeout, a malformed reply or an absent secret means a normal
// inbox check. A cache hit can never deliver, mark read or expose a message.
const ttl = 120;
let bypassUntil = 0;

export function inboxCache(env,body,kind) {
  if (kind !== "inbox" || !env.LOVE_REDIS || body.delivered || body.receivedAt ||
      body.watch || bypassUntil > Date.now()) return null;
  let settings;
  try { settings = JSON.parse(env.LOVE_REDIS); } catch { return null; }
  if (!/^https:\/\/[a-z0-9-]+\.upstash\.io$/.test(settings?.url) ||
      typeof settings.token !== "string" || !settings.token) return null;

  async function command(parts) {
    if (bypassUntil > Date.now()) return undefined;
    try {
      const response = await fetch(settings.url,{
        method:"POST",redirect:"manual",signal:AbortSignal.timeout(1800),
        headers:{Authorization:"Bearer "+settings.token,"Content-Type":"application/json"},
        body:JSON.stringify(parts)
      });
      if (!response.ok) throw Error("unavailable");
      const data = await response.json();
      if (data.error || !Object.hasOwn(data,"result")) throw Error("unavailable");
      return data.result;
    } catch {
      bypassUntil = Date.now()+60000;
      return undefined;
    }
  }
  return {
    async empty(version) {
      return (await command(["GET","inbox:v1:"+version])) === "0";
    },
    async saveEmpty(version) {
      await command(["SET","inbox:v1:"+version,"0","EX",ttl]);
    }
  };
}

export async function readInboxPage({cache,version,rows,load,context,onHit}) {
  if (cache && version && await cache.empty(version)) {
    onHit?.();
    return [];
  }
  const result = (await Promise.all(rows.slice(0,12).map(load))).filter(Boolean);
  if (!result.length && cache && version) context.waitUntil(cache.saveEmpty(version));
  return result;
}
