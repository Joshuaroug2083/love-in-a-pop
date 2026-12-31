// Drive the same profile SQL with a fake clock and a temporary SQLite DB.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import test from "node:test";

test("expiry, purpose binding, attempts, resend limit and removal",()=>{
  const db=new DatabaseSync(":memory:");
  let now=1000000;
  const code=readFileSync(new URL("../worker.mjs",import.meta.url),"utf8");
  const Profile=runInNewContext("("+code.slice(code.indexOf("class Profile extends DurableObject"),code.indexOf("  async dropEmpty("))+"})",
    {DurableObject:class {}, Date:{now:()=>now},crypto});
  const sql={exec(stmt,...params) {
    const rows=db.prepare(stmt).all(...params);
    return {toArray:()=>rows,one:()=>rows[0]};
  }};
  const account=new Profile({storage:{sql}});
  assert.equal(account.authenticate("member",true,false),200);
  const issue=()=>account.issueEmail("member","address","link","proof");
  const verify=()=>account.checkEmail("member","address","link","proof","verified");
  assert.equal(issue(),true);
  assert.equal(issue(),false);
  assert.equal(account.checkEmail(null,"address","reset","proof","verified"),null);
  now+=600001;
  assert.equal(verify(),null);
  assert.equal(issue(),true);
  for (let n=0;n<5;n++) assert.equal(account.checkEmail("member","address","link","bad","token"),null);
  assert.equal(verify(),null);
  now+=60001;
  assert.equal(issue(),true);
  assert.ok(verify());
  assert.equal(verify(),null);
  now+=120001;
  const finish=()=>account.finishEmail("member","address","link","verified","backup");
  assert.equal(finish(),false);
  assert.equal(issue(),true);
  assert.ok(verify());
  assert.equal(finish(),true);
  assert.equal(finish(),false);
  assert.equal(account.issueEmail(null,"wrong","reset","proof"),false);
  assert.equal(account.issueEmail(null,"address","reset","proof"),true);
  assert.equal(account.unlinkEmail("member"),true);
  assert.equal(account.checkEmail(null,"address","reset","proof","verified"),null);
  db.close();
});
