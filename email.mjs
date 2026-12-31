// Brevo only receives the destination and a single-use code. Names, chat
// codes and password material never appear in the email.
const utf8=new TextEncoder();
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,"0")).join("");
const emailOK=s=>typeof s==="string" && s.length<=254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i.test(s);
export function emailReady(env) {
  return !!(env.BREVO_KEY && emailOK(env.RECOVERY_FROM) && env.RECOVERY_SECRET?.length>=43);
}
export async function emailAction(req,env,user,profile,digest,context) {
  const answer=(status,data={error:status})=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
  if (!emailReady(env)) return answer(503);
  const input=await req.json().catch(()=>null);
  if (!input || !["link","reset"].includes(input.mode)) return answer(400);
  const mode=input.mode;
  if (mode==="link") {
    if (!digest) return answer(401);
    const status=await profile.authenticate(digest,false,false);
    if (status!==200) return answer(status===429?429:401);
    if (input.step==="status") return answer(200,{linked:await profile.linkedEmail(digest)});
    if (input.step==="unlink") return await profile.unlinkEmail(digest)?answer(200,{ok:true}):answer(401);
  }
  const email=typeof input.email==="string" ? input.email.trim().toLowerCase() : "";
  if (!emailOK(email)) return answer(400);
  const master=await crypto.subtle.importKey("raw",utf8.encode(env.RECOVERY_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const tag=async value=>hex(new Uint8Array(await crypto.subtle.sign("HMAC",master,utf8.encode(JSON.stringify([user,...value])))));
  const address=await tag(["address",email]);
  const account=mode==="link"?digest:null;
  if (input.step==="send") {
    if (!(await env.NEW_ROOMS.limit({key:"mail/"+email})).success ||
        !(await env.NEW_ROOMS.limit({key:"user/"+user})).success) return answer(429);
    let n;
    do { n=crypto.getRandomValues(new Uint32Array(1))[0]; } while(n>=4294000000);
    const code=String(n%1000000).padStart(6,"0");
    const proof=await tag(["code",address,mode,code]);
    const deliver=async()=>{
      if (!await profile.issueEmail(account,address,mode,proof)) return false;
      try {
        const result=await fetch("https://api.brevo.com/v3/smtp/email",{
          method:"POST",redirect:"manual",signal:AbortSignal.timeout(12000),
          headers:{"api-key":env.BREVO_KEY,"Content-Type":"application/json","Accept":"application/json"},
          body:JSON.stringify({
            sender:{name:"Love in a Pop",email:env.RECOVERY_FROM},
            replyTo:{name:"Love in a Pop",email:env.RECOVERY_FROM},
            to:[{email}],subject:mode==="link"?"Verify your recovery email":"Reset your Love in a Pop password",
            textContent:"Your Love in a Pop code is "+code+".\n\nEnter it in the app to "+
              (mode==="link"?"verify this email address":"reset your account password")+
              ". It expires in 10 minutes. Don’t share this code with anyone.\n\nIf you didn’t request this, ignore this message."
          })
        });
        if (result.ok) return true;
      } catch {}
      await profile.cancelEmail(proof);
      return null;
    };
    // Don't expose whether an address belongs to a username by timing or status.
    if (mode==="reset") context.waitUntil(deliver().catch(()=>{}));
    else {
      const ok=await deliver();
      if (!ok) return answer(ok===false?429:503);
    }
    return answer(200,{ok:true});
  }
  if (input.step==="verify" && typeof input.code==="string" && /^\d{6}$/.test(input.code)) {
    const proof=await tag(["code",address,mode,input.code]);
    const token=hex(crypto.getRandomValues(new Uint8Array(32)));
    const result=await profile.checkEmail(account,address,mode,proof,await tag(["confirm",token]));
    if (!result) return answer(401);
    return answer(200,{token,key:await tag(["email-backup",address,result.salt]),wrapped:result.wrapped});
  }
  if (input.step==="finish" && typeof input.token==="string" && /^[a-f0-9]{64}$/.test(input.token) &&
      typeof input.wrapped==="string" && /^[A-Za-z0-9_-]{80}$/.test(input.wrapped)) {
    if (mode==="reset" && (typeof input.next!=="string" || !/^[a-f0-9]{64}$/.test(input.next))) return answer(400);
    const next=mode==="reset"?hex(new Uint8Array(await crypto.subtle.digest("SHA-256",utf8.encode(input.next)))):null;
    const ok=await profile.finishEmail(account,address,mode,await tag(["confirm",input.token]),input.wrapped,next);
    return ok?answer(200,{ok:true}):answer(401);
  }
  return answer(400);
}
