import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,webcrypto} from "node:crypto";
import {notifyDevices} from "../push.mjs";
globalThis.crypto ??= webcrypto;

test("FCM high priority, minimal payload, token reuse and retirement",async t => {
  const {privateKey} = generateKeyPairSync("rsa",{modulusLength:2048});
  const secret = JSON.stringify({
    project_id:"test",client_email:"mock@example.invalid",private_key_id:"test",
    private_key:privateKey.export({type:"pkcs8",format:"pem"})
  });
  const devices = [{binding:"a".repeat(64),token:"phone1"},{binding:"b".repeat(64),token:"phone2"}];
  const sent=[],retired=[],auth=[];
  t.mock.method(globalThis,"fetch",async (url,options) => {
    if (url==="https://oauth2.googleapis.com/token") {
      auth.push(options.body.get("grant_type"));
      return Response.json({access_token:"fake",expires_in:3600});
    }
    const {message} = JSON.parse(options.body);
    sent.push({url,auth:options.headers.Authorization,...message});
    if (message.token==="phone2") return Response.json({error:{details:[{errorCode:"UNREGISTERED"}]}},{status:404});
    return Response.json({name:"mock"});
  });
  await notifyDevices(null,devices,10,()=>{});
  assert.equal(sent.length,0);
  await notifyDevices(secret,devices,30,(binding,token)=>retired.push([binding,token]));
  await notifyDevices(secret,devices.slice(0,1),32,()=>{});
  assert.equal(auth.length,1);
  assert.equal(sent.length,3);
  assert.equal(sent[0].url,"https://fcm.googleapis.com/v1/projects/test/messages:send");
  assert.equal(sent[0].auth,"Bearer fake");
  assert.equal(sent[0].android.priority,"HIGH");
  assert.equal(sent[0].android.ttl,"86400s");
  assert.equal(sent[0].android.restricted_package_name,"com.loveinapop.app");
  assert.deepEqual(sent[0].data,{event:"chat",binding:devices[0].binding,at:"30"});
  assert.deepEqual(retired,[[devices[1].binding,devices[1].token]]);
});
