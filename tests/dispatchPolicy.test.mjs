import test from "node:test";
import assert from "node:assert/strict";
import { schedule, remaining, providerPick } from "../src/nebula/dispatchPolicy.ts";
import { trackRecord, trackHint, medianMinutes } from "../src/nebula/dispatchHistory.ts";
import { launchPlan } from "../src/nebula/launchOrder.ts";
import { makeBatch } from "../src/nebula/batch.ts";
import { parsePlan } from "../src/nebula/router.ts";
const now = 1_800_000_000_000;
const provider = (provider, usedPercent) => ({ provider, updatedAt: now, status: "ok",
  session: {usedPercent, resetsAt: now + 120000}, weekly: {usedPercent: 20, resetsAt: now + 360000} });
const env = { enabled: ["claude","codex"], awayUntil: 0, report: { providers:[provider("claude",91),provider("codex",40)] } };
const task = (id, policy) => ({ id, policy, target:"project", projectId:"p", mode:"new_worktree", state:"pending", text:id, sourceItemIds:[] });
const limits = { conditions:env, globalCap:1, laneCap:()=>1 };
const start = (tasks, extra={}) => launchPlan(tasks, {}, {...limits,...extra}, now).launch.map(t=>t.id);

test("a router cannot opt the user into a new agent",()=>{
  const result = parsePlan(JSON.stringify({tasks:[task("x",{provider:"either"})]}));
  assert.equal(result.plan.tasks[0].policy,undefined);
});
test("capacity uses the tighter window, rejects stale, invalid and pre-reset data",()=>{
  assert.equal(remaining(env.report,"codex",now).left,60);
  for(const patch of [{updatedAt:now-1800000},{status:"error"},{weekly:{usedPercent:NaN}},{session:{usedPercent:0,resetsAt:now}}])
    assert.equal(remaining({providers:[{...provider("claude",55),...patch}]},"claude",now),null);
});
test("only the chosen providers can run, a reserve holds without blocking unrelated work",()=>{
  assert.equal(providerPick({provider:"either"},env,now).kind,"codex");
  assert.equal(providerPick({provider:"either"},{...env,enabled:["claude"]},now).kind,"claude");
  assert.equal(providerPick({provider:"claude",reserve:10},env,now).kind,undefined);
  assert.deepEqual(start([task("low",{provider:"claude",reserve:10}),task("default")]),["default"]);
  assert.deepEqual(start([task("full",{provider:"either",reserve:60})]),[]);
});
test("an existing chat and a pinned task never switch provider",()=>{
  const closed = {...env,enabled:[]};
  for(const patch of [{mode:"existing_chat"},{kind:"pi"},{launch:{model:"x"}},{origin:{}}])
    assert.deepEqual(start([{...task("a",{provider:"either"}),...patch}],{conditions:closed}),["a"]);
});
test("check-off is explicit, namespaced per batch and prioritized over equal peers",()=>{
  const tasks = makeBatch({tasks:[task("other"),task("base"),task("child",{after:"base"})],at:now},[],{},"batch").tasks;
  assert.equal(tasks[2].policy.after,"batch-base");
  assert.deepEqual(start(tasks),["batch-base"]);
  tasks[1].state="failed";
  assert.deepEqual(start(tasks,{globalCap:3}),["batch-other"]);
  tasks[1].state="launched";
  tasks[1].done=true;
  assert.deepEqual(start(tasks,{globalCap:3}),["batch-other","batch-child"]);
  assert.deepEqual(start([tasks[2]]),[]);
});
test("priority never overrides a budget, and equal tasks keep their order",()=>{
  const tasks=[task("a"),task("b"),task("c",{priority:"first"}),task("d",{priority:"background"})];
  assert.deepEqual(start(tasks),["c"]);
  assert.deepEqual(start(tasks,{held:t=>t.id==="c"}),["a"]);
  assert.deepEqual(start(tasks,{globalCap:5}),["c","a","b","d"]);
});
test("away holds scheduled interactive work and releases at the boundary",()=>{
  const tasks=[task("a",{}),task("b",{independent:true}),task("c"),task("d",{startAt:now+1})];
  assert.deepEqual(start(tasks,{globalCap:4,conditions:{...env,awayUntil:now+1}}),["b","c"]);
  assert.deepEqual([...schedule(tasks,{...env,awayUntil:now+1},now+1).blocked],[]);
});
test("GPU and heavy launches take turns per machine",()=>{
  const room={ofTask:t=>t.projectId,ofAgent:()=>null,limit:()=>9,short:()=>null};
  const tasks=[task("a",{gpuGB:8}),task("b",{heavy:true}),{...task("c",{gpuGB:4}),projectId:"other"},task("d")];
  assert.deepEqual(start(tasks,{room}),["a","c","d"]);
  tasks[0].state="launching";
  assert.deepEqual(start(tasks,{room}),["c","d"]);
});
test("only tracked completions and failures inform a project hint",()=>{
  const tasks=Array.from({length:10},(_,i)=>({...task(String(i)),state:i<5?"launched":"failed",kind:i<5?"codex":"claude",done:i<5,launchedAt:now,checkedAt:now}));
  const records=trackRecord([{at:now-60000,tasks}],{},now);
  assert.equal(trackHint(records,"p"),"codex");
  assert.equal(trackHint(records,"other"),null);
  assert.equal(medianMinutes(records.get("codex").turnaround),1);
  assert.equal(medianMinutes([]),null);
  assert.equal(trackRecord([{at:now-31*86400000,tasks}],{},now).size,0);
});

import { balancePlan } from "../src/nebula/balancePlan.ts";
import { GB } from "../src/nebula/machineLoad.ts";
test("balancing requires a verified copy and respects existing choices and checkouts",()=>{
  const load={memory:{total:16*GB,available:10*GB},cpu:{used:0.2},heavy:{waiting:[]},disks:[]};
  const local={id:"p",machine:null,repo:"team/code",load,path:"/home/code",slots:1};
  const pc={...local,id:"pc",machine:"pc",slots:4};
  const a=task("build"), chat={...a,mode:"existing_chat"}, fixed=task("fixed",{priority:"first"});
  const plan=balancePlan([a,chat,fixed],[local,pc]);
  assert.equal(plan[0].projectId,"pc");
  assert.equal(plan[0].policy.provider,undefined);
  assert.equal(plan[1],chat);
  assert.equal(plan[2],fixed);
  assert.equal(a.projectId,"p");
  for(const dest of [{...pc,slots:0},{...pc,repo:undefined},{...pc,repo:"other/code"}]){
    const [choice]=balancePlan([a],[local,dest]);
    assert.equal(choice.projectId,"p");
    assert.equal(choice.policy.provider,"either");
    assert.equal(choice.policy.reserve,10);
  }
});
test("configured harnesses need explicit selection and must be enabled",()=>{
  const onlyPi = { ...env, enabled:["pi"], report:null };
  assert.equal(providerPick({provider:"pi"},onlyPi,now).kind,"pi");
  assert.equal(providerPick({provider:"either"},onlyPi,now).kind,undefined);
  assert.equal(providerPick({provider:"open_code"},onlyPi,now).kind,undefined);
});
