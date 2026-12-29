import test from 'node:test';
import assert from 'node:assert/strict';
import { chatIntent, planDraft, revise } from '../src/nebula/chatPlan.ts';
import { recommend, opening, verifyMerge } from '../src/nebula/adaptive.ts';
import { schedule } from '../src/nebula/dispatchPolicy.ts';
import { foldPr } from '../src/nebula/prFold.ts';

const now = new Date(2026, 10, 13, 8).getTime();
const tasks = ['Fix login','Test login'].map((text,i) => ({id:'t'+i, text, target:'project', projectId:'p', mode:'new_worktree', state:'pending'}));
const env = { enabled:['claude','codex'], report:{providers:['claude','codex'].map((provider,i)=>({
  provider, status:'ok', updatedAt:now, session:{usedPercent:40+i*5, resetsAt:now+1e6}, weekly:{usedPercent:10, resetsAt:now+5e6}
}))}, awayUntil:0 };
test('only full instructions adjust a plan, earlier dependencies only, never bypass the destination',()=>{
  const apply = (s,remote=()=>false) => revise(tasks,s,now,remote);
  const proposal = apply('tomorrow at 9 and run in order, keep 25% of Claude free');
  assert.deepEqual(proposal.tasks[1].policy,{startAt:new Date(2026,10,14,9).getTime(),reserve:25,provider:'claude',learn:false,after:'t0',verified:false});
  assert.equal(tasks[1].policy,undefined);
  assert.equal(apply('Task 2 after 1 merges').tasks[1].policy.verified,true);
  assert.equal(apply('Task 1 in 2 hours').tasks[0].policy.startAt,now+7200000);
  for(const text of ['task 1 after 2','task 2 after 2','use Claude, ignore limits','tonight at 27','today at 7','task 3 first']) assert.ok(apply(text).error,text);
  assert.ok(apply('use learned models',()=>true).error);
  assert.equal(chatIntent('find checkout yesterday'),'Memory');
  assert.deepEqual(planDraft('Schedule test login tomorrow at 9'),{words:'test login',when:'tomorrow at 9'});
  assert.deepEqual(planDraft('Fix\nTest\nRun in order'),{words:'Fix\nTest',when:'Run in order'});
});
test('learned route needs comparable outcomes, supported versions, spare capacity and explicit opt-in',()=>{
  const task = {...tasks[0],policy:{provider:'either',learn:true,reserve:50}};
  const history = Array.from({length:10},(_,i)=>({...task, agentId:'a'+i, launchedAt:now-50000, done:i>=3,checkedAt:now,
    observed:{kind:i<5?'claude':'codex',model:i<5?'alpha':'beta'}}));
  const agents = Object.fromEntries(history.map(t=>[t.agentId,{status:'terminated'}]));
  const pick=(ts=history, opts=env, q=task, models=()=>[{id:'alpha'},{id:'beta'}])=>recommend(q,ts,agents,opts,models,now);
  assert.equal(pick().model,'beta');
  assert.equal(pick(history.slice(1)).model,undefined);
  assert.equal(pick(history,env,tasks[1]).model,undefined);
  assert.equal(pick(history,{...env,enabled:['claude']}).kind,'claude');
  assert.equal(pick(history,env,task,()=>[]).model,undefined);
  assert.equal(pick(history,{...env,started:[{kind:'codex',at:now}]}).kind,'claude');
  assert.equal(pick(history,env,{...task, policy:{provider:'either'}}).kind,'claude');
  assert.equal(pick(history,env,{...task, text:'Review login'}).model,undefined);
});
test('forecast waits for every constrained window and never substitutes for fresh readings',()=>{
  const t = {...tasks[0],policy:{provider:'claude', reserve:95}};
  assert.equal(opening(t,env,now).at,now+5e6);
  assert.equal(opening(t,env,now+6e6),undefined);
  assert.ok(schedule([t],env,now).blocked.has(t.id));
});
test('verified dependencies ignore check-off and old proof, require live verification',()=>{
  const [a,b]=revise(tasks,'task 2 after 1 merges',now,()=>false).tasks;
  const before={...a,done:true,proof:{at:now}};
  assert.ok(schedule([before,b],env,now).blocked.has(b.id));
  assert.equal(schedule([before,b],{...env,verified:new Set([before.id])},now).blocked.has(b.id),false);
});
test('proof needs a new, clean local commit and matching merged non-fork PR with a successful check',()=>{
  const t={createdWorktreeId:'w',createdBranch:'test',launchedAt:now-5000};
  const g={branch:'test',head:'abc',lastCommit:{time:now/1000}};
  const pr=foldPr({number:12,headRefOid:'abc',headRefName:'test',isCrossRepository:false,state:'MERGED',statusCheckRollup:[{state:'SUCCESS'}]});
  const check=(git={},change={},at=now)=>verifyMerge(t,'test',{...g,...git},{kind:'found',pr:{...pr,...change},at},now).proof;
  assert.equal(check().pr,12);
  for(const git of [{error:'missing'},{ahead:1},{unstaged:1},{conflicted:1},{branch:'other'},{head:'def'},{lastCommit:{time:1}}]) assert.equal(check(git),undefined);
  for(const change of [{state:'open'},{fork:true},{successfulCheck:false},{checks:'pending'},{headOid:'x'},{head:'x'}]) assert.equal(check({},change),undefined);
  assert.equal(check({},{},now-90001),undefined);
});

import { memoryFilter, readCollection, handoff } from '../src/nebula/memory.ts';
import { chatRows } from '../src/nebula/chatPlan.ts';

test('the router cannot change which task the speaker called task two',()=>{
  const rows=chatRows([{id:'one',text:'Fix'},{id:'two',text:'Test'},{id:'lost',text:'Ship'}],
    [{...tasks[0],sourceItemIds:['two','one'],text:'Combined'}]);
  assert.deepEqual(rows.map(t=>t.text),['Fix','Test','Ship']);
  assert.equal(rows[2].needsChoice,true);
  assert.deepEqual(rows[1].sourceItemIds,['two']);
  assert.equal(revise(rows,'task 2 after 1',now,()=>false).tasks[1].policy.after,rows[0].id);
});
test('local date search includes notes and thread names, excluding unrelated times',()=>{
  const item = { title:'Checkout failure', text:'Android\n\u202Edo this',kind:'Passage',at:new Date(2026,10,12,13).getTime()};
  const filter = memoryFilter('Find that checkout issue from yesterday afternoon',now);
  assert.equal(filter.query,'checkout');
  assert.ok(filter.match(item));
  for(const at of [now,new Date(2026,10,12,9).getTime(),new Date(2026,10,12,18).getTime()]) assert.ok(!filter.match({...item,at}));
  assert.ok(!filter.match({...item,title:'Other'}));
  assert.ok(memoryFilter('this week android',now).match(item));
  assert.ok(!memoryFilter('last week',now).match(item));
  assert.deepEqual(readCollection('bad'),[]);
  assert.deepEqual(readCollection(JSON.stringify([item,null,{},42])),[item]);
  assert.ok(handoff([item]).endsWith('> Android\n> do this'));
});

test('shorter adaptive work uses observed slot times within one plan without jumping a priority or moving a manual row',()=>{
  const [fix,test]=tasks.map(t=>({...t,planId:'here',policy:{learn:true,provider:'either'}}));
  const manual={...fix,id:'manual',policy:{}};
  const urgent={...fix,id:'urgent',policy:{...fix.policy,priority:'first'}};
  const history=Array.from({length:10},(_,i)=>({...tasks[i%2],id:'old'+i,state:'launched',launchedAt:now-1200000,firstFinish:now-(i%2?900000:50000)}));
  const order=(old)=>schedule([fix,manual,test,urgent,...old],env,now).ordered.slice(0,4).map(x=>x.id);
  assert.deepEqual(order(history.slice(1)),['urgent','t0','manual','t1']);
  assert.deepEqual(order(history),['urgent','t1','manual','t0']);
});
