import test from "node:test";
import assert from "node:assert/strict";
import { schedule, remaining, providerPick, startsOf, deadEnd } from "../src/nebula/dispatchPolicy.ts";
import { clearDependency, reschedule } from "../src/nebula/batchSchedule.ts";
import { trackRecord, trackHint, medianMinutes } from "../src/nebula/dispatchHistory.ts";
import { launchPlan } from "../src/nebula/launchOrder.ts";
import { addBatch, allBatches, makeBatch, updateTask } from "../src/nebula/batch.ts";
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
  const room={ofTask:t=>t.projectId,ofAgent:()=>null,limit:()=>9,short:()=>null,away:()=>null};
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
test("balancing alone never holds a task while away, a schedule of your own does",()=>{
  const load={memory:{total:16*GB,available:10*GB},cpu:{used:0.2},heavy:{waiting:[]},disks:[]};
  const here={id:"p",machine:null,repo:"team/code",load,path:"/home/code",slots:4};
  const plan=balancePlan([task("a"),task("b"),task("mine",{priority:"first"})],[here]);
  const {tasks}=makeBatch({tasks:plan,at:now},[],{},"x");
  assert.deepEqual(start(tasks,{globalCap:4,conditions:{...env,awayUntil:now+1}}),["x-a","x-b"]);
});
test("either shares a batch between close plans, and still follows a clear lead",()=>{
  const picks=(claude,codex)=>{
    const tasks=[], report={providers:[provider("claude",claude),provider("codex",codex)]};
    for(let i=0;i<6;i++){
      const {kind}=providerPick({provider:"either",reserve:5},{...env,report,started:startsOf(tasks)},now);
      tasks.push({...task(String(i)),state:"launching",launchingAt:now,routedKind:kind});
    }
    return tasks.map(t=>t.routedKind);
  };
  assert.deepEqual(picks(40,41),["claude","codex","claude","codex","claude","codex"]);
  assert.deepEqual(picks(90,40),Array(6).fill("codex"));
});
test("only recent launches count, and never against the reserve",()=>{
  const report={providers:[provider("claude",40),provider("codex",41)]};
  const pick=(started,policy={provider:"either"})=>providerPick(policy,{...env,report,started},now).kind;
  assert.equal(pick([{kind:"claude",at:now-60000}]),"codex");
  assert.equal(pick([{kind:"claude",at:now-20*60000}]),"claude");
  assert.equal(pick(Array(20).fill({kind:"claude",at:now}),{provider:"claude",reserve:50}),"claude");
  assert.deepEqual(startsOf([{...task("a"),state:"failed",routedKind:"claude",launchingAt:now},{...task("b"),state:"launched",kind:"claude",launchedAt:now}]),[]);
});
test("a heavy task waiting on you gives up its turn, one at work or cut off keeps it and is named",()=>{
  const room={ofTask:()=>null,ofAgent:()=>null,limit:()=>9,short:()=>null,away:()=>null};
  const tasks=[{...task("build",{heavy:true}),state:"launched",agentId:"x",launchedAt:now},task("next",{gpuGB:8})];
  const plan=(status)=>launchPlan(tasks,{x:{id:"x",status,archived:false}},{...limits,room},now);
  assert.deepEqual(plan("needs_feedback").launch.map(t=>t.id),["next"]);
  for(const status of ["running","disconnected"]){
    const {launch,waits}=plan(status);
    assert.deepEqual(launch,[]);
    assert.equal(waits.get("next").by,"x");
    assert.match(waits.get("next").why,/“build”/);
  }
});
test("a cancelled prerequisite says so, and isn't offered for check-off",()=>{
  for(const gone of [{state:"cancelled"},{state:"launched",cancelled:true}]){
    const tasks=[{...task("base"),...gone},task("child",{after:"base"})];
    const {blocked,unlocks}=schedule(tasks,env,now);
    assert.match(blocked.get("child"),/“base” was cancelled/);
    assert.equal(unlocks.size,0);
    assert.equal(deadEnd(tasks[1],tasks),true);
  }
  const waiting=[task("base"),task("child",{after:"base"})];
  assert.equal(deadEnd(waiting[1],waiting),false);
  assert.match(schedule(waiting,env,now).blocked.get("child"),/check off/);
});
test("clearing a cancelled dependency keeps the rest of the schedule and lets the task start",()=>{
  addBatch({id:"dep",at:now,tasks:[{...task("base"),state:"cancelled"},task("child",{after:"base",priority:"first"}),task("live"),task("waits",{after:"live"})]});
  const tasks=()=>allBatches().find(b=>b.id==="dep").tasks;
  assert.equal(clearDependency("dep","waits"),false);
  assert.equal(tasks()[3].policy.after,"live");
  assert.equal(clearDependency("dep","child"),true);
  assert.equal(tasks()[1].policy.priority,"first");
  assert.deepEqual(start(tasks()),["child"]);
});
test("a schedule applied once the runner has claimed the task is refused, not saved",()=>{
  addBatch({id:"late",at:now,tasks:[task("t",{priority:"first"})]});
  const t=()=>allBatches().find(b=>b.id==="late").tasks[0];
  assert.equal(reschedule("late","t",{priority:"background"}),true);
  for(const state of ["launching","launched","cancelled"]){
    updateTask("late","t",{state});
    assert.equal(reschedule("late","t",undefined),false);
    assert.deepEqual(t().policy,{priority:"background"});
  }
  assert.equal(reschedule("late","missing",{}),false);
});
test("configured harnesses need explicit selection and must be enabled",()=>{
  const onlyPi = { ...env, enabled:["pi"], report:null };
  assert.equal(providerPick({provider:"pi"},onlyPi,now).kind,"pi");
  assert.equal(providerPick({provider:"either"},onlyPi,now).kind,undefined);
  assert.equal(providerPick({provider:"open_code"},onlyPi,now).kind,undefined);
});
