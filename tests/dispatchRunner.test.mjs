// Dispatch's runner choosing an agent at launch: the real runner and store,
// with the machine's answers played (support/leadApp.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './support/leadApp.mjs';

const plan = (provider, usedPercent) => ({ provider, status: 'ok', updatedAt: Date.now(), session: null, weekly: { usedPercent, windowMinutes: 10_080, resetsAt: null } });

/** The app with Dispatch running, both plans read and Codex on while `on.codex`. */
async function app() {
  const on = { codex: true, asked: 0 };
  let made = 0;
  const c = await start({
    dispatch: true,
    machine: (cmd) => {
      if (cmd === 'plan_limits') return { providers: [plan('claude', 40), plan('codex', 41)] };
      if (cmd !== 'read_settings') return undefined;
      on.asked++;
      return { codex_enabled: on.codex };
    },
    daemon: (what) => (what === 'CreateWorktree' ? { Worktree: `w${10 + made++}` } : what === 'CreateAgent' ? { Agent: `t${made++}` } : null),
  });
  const queue = (text, policy) => {
    const b = c.m.queueNewTask({ text, projectId: 'p' }, c.m.allCards());
    c.m.updateTask(b.id, b.tasks[0].id, { policy });
    return () => c.m.allBatches().find((x) => x.id === b.id).tasks[0];
  };
  return { c, on, queue };
}

test('tasks started together from one reading are shared between two close plans', async () => {
  const { c, queue } = await app();
  const tasks = ['Fix the cart', 'Speed up search', 'Tidy the footer'].map((text) => queue(text, { provider: 'either', reserve: 10 }));
  for (let i = 0; i < 4; i++) await c.later(5_000);
  assert.deepEqual(tasks.map((t) => t().routedKind), ['claude', 'codex', 'claude']);
});

test('an agent turned off after the queue looked is caught at launch, and the task waits', async () => {
  const { c, on, queue } = await app();
  const task = queue('Fix the cart', { provider: 'codex', startAt: Date.now() + 20_000 });
  for (let i = 0; i < 2; i++) await c.later(5_000);
  on.codex = false;
  const before = on.asked;
  await c.later(15_000);
  assert.ok(on.asked > before, 'the settings were read again to launch it');
  assert.deepEqual([task().state, task().routedKind], ['pending', undefined]);
  assert.equal(c.asked('CreateWorktree').length, 0);
  on.codex = true;
  for (let i = 0; i < 15; i++) await c.later(5_000);
  assert.equal(task().routedKind, 'codex');
  assert.equal(c.asked('CreateWorktree').length, 1);
});

test('a merge chain checks the actual head twice, holds on failure, then releases only once', async () => {
  let success = false, dirty = false, reads = 0;
  const source = { id:'a', name:'Build', status:'finished', session_id:'work', worktree_id:'wt', kind:'codex', model:'beta', recent_prompts:[] };
  const startAt = new Date().getTime()-30000;
  const base = {projectId:'p', target:'project', mode:'new_worktree', sourceItemIds:[], context:[], lane:null};
  const tasks = [
    {...base, id:'a', text:'Build', state:'launched', done:true, createdWorktreeId:'wt', createdBranch:'feature', launchedAt:startAt, agentId:'a'},
    {...base, id:'b', text:'Review', state:'pending', policy:{after:'a', verified:true}},
  ];
  const c = await start({
    agents:{a:source}, worktrees:{wt:{id:'wt',project_id:'p',path:'/wt',branch:'feature',is_main:false}},
    storage:new Map([['observatory.dispatch.batches', JSON.stringify({batches:[{id:'batch',at:startAt,tasks}]})]]),
    dispatch:true,
    machine:cmd=>{
      if (cmd==='git_status') return {branch:'feature',head:'abcd',lastCommit:{time:Math.floor((startAt+5000)/1000)},unstaged:dirty?1:0};
      if (cmd==='gh_pr') {
        reads++;
        if(reads===3) dirty=true;
        return {kind:'found',pr:{number:7,state:'MERGED',headRefName:'feature',isCrossRepository:false,headRefOid:'abcd',
          statusCheckRollup:[{state:success?'SUCCESS':'FAILURE'}]}};
      }
    },
    daemon: what => what==='CreateWorktree'?{Worktree:'wt2'}:what==='CreateAgent'?{Agent:'started'}:null,
  });
  await c.later(5000);
  assert.match(c.m.allBatches()[0].tasks[0].checkIssue,/Failed checks/);
  assert.equal(c.asked('CreateAgent').length,0);
  success=true;
  await c.later(61000);
  await c.later(5000);
  assert.equal(c.asked('CreateAgent').length,0,'changed between initial proof and launch');
  assert.ok(reads>=3);
  dirty=false;
  for(let i=0;i<3;i++)await c.later(5000);
  assert.equal(c.m.allBatches()[0].tasks[0].proof.pr,7);
  assert.equal(c.asked('CreateAgent').length,1);
});

test('the runner passes the learned model to the CLI only after explicit opt-in', async () => {
  const at=new Date().getTime()-3600000;
  const agents={};
  const tasks=Array.from({length:10},(_,i)=>{
    const agentId='old'+i;
    const kind=i<5?'claude':'codex';
    const model=i<5?'opus':'gpt-6.3-astra';
    agents[agentId]={id:agentId,name:'Fix layout',worktree_id:'w0',status:'terminated',recent_prompts:[],kind,model,archived:false};
    return {id:'oldtask'+i,agentId,projectId:'p',text:'Fix layout',mode:'new_worktree',state:'launched',
      launchedAt:at,done:i>=3,checkedAt:at+60000,observed:{kind,model},sourceItemIds:[]};
  });
  const c=await start({
    agents,dispatch:true,storage:new Map([['observatory.dispatch.batches',JSON.stringify({batches:[{id:'old',at,tasks,dismissed:true}]})]]),
    machine:cmd=>{
      if(cmd==='read_settings') return {codex_enabled:true};
      if(cmd==='plan_limits') return {providers:[plan('claude',20),plan('codex',50)]};
      if(cmd==='claude_models') return [{id:'opus',name:'Opus',older:false,efforts:[]}];
      if(cmd==='codex_models') return [{slug:'gpt-6.3-astra',name:'GPT-6.3-Astra',efforts:['low']}];
    },
    daemon:what=>what==='CreateWorktree'?{Worktree:'new'}:what==='CreateAgent'?{Agent:'agent'}:null,
  });
  const b=c.m.queueNewTask({text:'Fix login',projectId:'p'},c.m.allCards());
  c.m.updateTask(b.id,b.tasks[0].id,{policy:{provider:'either',learn:true,startAt:Date.now()+12000}});
  for(let i=0;i<5;i++) await c.later(5000);
  assert.equal(c.asked('CreateAgent')[0].model,'gpt-6.3-astra');
  assert.match(c.m.allBatches().find(x=>x.id===b.id).tasks[0].routeReason,/5\/5/);
});
