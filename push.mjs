// FCM HTTP v1 uses short-lived OAuth tokens. The dedicated sender identity
// lives only in a Worker secret. Neither token is exposed through the API.
const TOKEN_URI = "https://oauth2.googleapis.com/token";
const encoder = new TextEncoder();
const base64url = bytes => btoa(String.fromCharCode(...bytes))
  .replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const jsonPart = value => base64url(encoder.encode(JSON.stringify(value)));
let cached, loading;

async function exchange(identity) {
  const now = Math.floor(Date.now()/1000);
  const pkcs8 = identity.private_key.replace(/-----[^-]+-----|\s/g,"");
  const key = await crypto.subtle.importKey("pkcs8",Uint8Array.from(atob(pkcs8),c=>c.charCodeAt(0)),
    {name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
  const unsigned = jsonPart({alg:"RS256",typ:"JWT",kid:identity.private_key_id}) + "." +
    jsonPart({iss:identity.client_email,scope:"https://www.googleapis.com/auth/firebase.messaging",
      aud:TOKEN_URI,iat:now,exp:now+3600});
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,encoder.encode(unsigned));
  const assertion = unsigned + "." + base64url(new Uint8Array(signature));
  const res = await fetch(TOKEN_URI,{
    method:"POST",redirect:"manual",signal:AbortSignal.timeout(6500),
    body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion})
  });
  if (!res.ok) throw Error("FCM authorization " + res.status);
  const data = await res.json();
  if (!data.access_token) throw Error("Missing access token");
  return {token:data.access_token,until:Date.now()+(data.expires_in-120)*1000,account:identity.client_email};
}

async function authorize(identity) {
  if (cached?.account === identity.client_email && cached.until > Date.now()) return cached.token;
  loading ??= exchange(identity).finally(() => { loading = null; });
  cached = await loading;
  return cached.token;
}

export async function notifyDevices(secret,devices,at,retire) {
  if (!devices.length || !secret) return;
  const identity = typeof secret === "string" ? JSON.parse(secret) : secret;
  if (!identity?.private_key || !identity?.client_email || !identity?.project_id) throw Error("identity missing");
  const access = await authorize(identity);
  const url = "https://fcm.googleapis.com/v1/projects/" + encodeURIComponent(identity.project_id) + "/messages:send";
  const results = await Promise.allSettled(devices.map(async ({binding,token}) => {
    // The per-installation binding is random and changes at sign-in. The
    // authenticated inbox request resolves the actual chat on the phone.
    const message = {token,data:{event:"chat",binding,at:String(at)},
      android:{priority:"HIGH",ttl:"86400s",collapse_key:"chat",restricted_package_name:"com.loveinapop.app"}};
    const res = await fetch(url,{method:"POST",headers:{Authorization:"Bearer " + access,
      "Content-Type":"application/json"},redirect:"manual",signal:AbortSignal.timeout(6500),
      body:JSON.stringify({message})});
    if (res.status === 401) cached = null;
    if (res.ok) return "accepted";
    if (res.status === 404) {
      const result = await res.json();
      if (result.error?.details?.some(d => d.errorCode === "UNREGISTERED")) retire(binding,token);
    }
    return "provider-" + res.status;
  }));
  return results.some(r => r.value === "accepted") ? "accepted" : results[0]?.value || "connection-error";
}
