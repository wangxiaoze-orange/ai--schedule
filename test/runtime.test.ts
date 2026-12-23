import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Adapter, Engine } from '../desktop/main/contracts.ts';
import { Store } from '../desktop/main/store.ts';
import { Runtime } from '../desktop/main/runtime.ts';
import { handoffPacket } from '../desktop/main/handoff.ts';

test('a project handoff uses the same directory and resumes the recipient after reopening SQLite', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'relay-test-'));
  const filename = join(directory, 'relay.sqlite');
  const calls: Array<{engine: Engine; cwd: string; resume?: string; prompt: string}> = [];
  const adapter: Adapter = {
    async run(context) {
      calls.push({engine: context.engine, cwd: context.cwd, resume: context.resume, prompt: context.prompt});
      context.session('session-' + context.engine);
      context.text('result');
      return 'completed';
    },
    async inspect() { return { account: 'ready', capabilities: [] }; },
  };
  let store = new Store(filename);
  try {
    let runtime = new Runtime(store, () => {}, () => adapter);
    const lead = runtime.saveAgent({name:'Leader', role:'Plan', engine:'codex', portrait:'sage'});
    const review = runtime.saveAgent({name:'Review', role:'Review', engine:'antigravity', portrait:'iris'});
    const chat = runtime.saveProject({name:'Project', cwd:directory, members:[lead.id, review.id], leader:lead.id});
    const first = runtime.send({chat:chat.id, text:'Inspect requirements'});
    await first.done;
    const answer = store.snapshot().messages.find(message => message.kind === 'agent')!;
    await runtime.handoff({chat:chat.id, source:answer.id, target:review.id, text:'Check the analysis'}).done;
    assert.deepEqual(calls.map(({engine, cwd}) => [engine, cwd]), [['codex', chat.cwd], ['antigravity', chat.cwd]]);
    assert.match(calls[1].prompt, /Inspect requirements/);
    assert.match(calls[1].prompt, /result/);
    store.close();
    store = new Store(filename);
    runtime = new Runtime(store, () => {}, () => adapter);
    await runtime.send({chat:chat.id, target:review.id, text:'Continue'}).done;
    assert.equal(calls[2].resume, 'session-antigravity');
    assert.ok(store.snapshot().messages.some(message => message.kind === 'handoff'));
  } finally {
    store.close();
    rmSync(directory, {recursive:true, force:true});
  }
});

test('cancelling a project turn persists its partial reply and releases the chat', async () => {
  const adapter: Adapter = {
    async run(context) {
      context.text('partial');
      await new Promise<void>(resolve => context.signal.addEventListener('abort', () => resolve(), {once:true}));
      return 'cancelled';
    },
    async inspect() { return {account:'ready', capabilities:[]}; },
  };
  const store = new Store(':memory:');
  try {
    const runtime = new Runtime(store, () => {}, () => adapter);
    const lead = runtime.saveAgent({name:'Leader', role:'Plan', engine:'codex', portrait:'sage'});
    const chat = runtime.saveProject({name:'Project', cwd:tmpdir(), members:[lead.id], leader:lead.id});
    const run = runtime.send({chat:chat.id, text:'Inspect'});
    assert.throws(() => runtime.send({chat:chat.id, text:'Parallel'}), /运行/);
    await Promise.resolve();

    runtime.cancel(chat.id);
    await run.done;
    assert.equal(store.snapshot().runs[0].status, 'cancelled');
    assert.ok(store.snapshot().messages.some(message => message.text === 'partial'));
    assert.equal(runtime.pending().length, 0);
  } finally {
    store.close();
  }
});

test('cancelling removes pending approval and resolves the waiting adapter', async () => {
  const store = new Store(':memory:');
  let entered!: () => void;
  const waiting = new Promise<void>(resolve => {entered=resolve;});
  let selected: string | undefined;
  const adapter: Adapter = {
    async inspect() {return {account:'ready',capabilities:[]};},
    async run(context) {
      const decision = context.approve({title:'Command',detail:'pwd',options:[{id:'allow',label:'Allow'}]},context.signal);
      entered();
      selected = await decision;
      return context.signal.aborted ? 'cancelled':'completed';
    },
  };
  try {
    const runtime = new Runtime(store,()=>{},()=>adapter);
    const agent = runtime.saveAgent({name:'Dev',role:'Implement',engine:'codex',portrait:'sage'});
    const project = runtime.saveProject({name:'Test',cwd:tmpdir(),members:[agent.id],leader:agent.id});
    const execution = runtime.send({chat:project.id,text:'Work'});
    await waiting;
    assert.equal(runtime.pending().length,1);
    runtime.cancel(project.id);
    await execution.done;
    assert.equal(selected,undefined);
    assert.equal(runtime.pending().length,0);
    assert.equal(store.snapshot().runs[0].status,'cancelled');
  } finally {store.close();}
});

test('typed mentions route to the named member and project memory enters the prompt', async () => {
  const store = new Store(':memory:');
  let received = '';
  const adapter:Adapter = {
    async inspect() {return {account:'ready',capabilities:[]};},
    async run(context) {received=context.prompt;context.text('done');return 'completed';},
  };
  try {
    const runtime = new Runtime(store,()=>{},()=>adapter);
    const lead=runtime.saveAgent({name:'Lead',role:'Coordinate',engine:'codex',portrait:'sage'});
    const review=runtime.saveAgent({name:'Review',role:'Review',engine:'antigravity',portrait:'iris'});
    const project=runtime.saveProject({name:'Test',cwd:tmpdir(),members:[lead.id,review.id],leader:lead.id});
    runtime.saveMemory({project:project.id,title:'Database',detail:'Preserve existing volumes'});
    await runtime.send({chat:project.id,text:'@Review（Antigravity） Check this'}).done;
    assert.equal(store.snapshot().runs[0].agent,review.id);
    assert.match(received,/Preserve existing volumes/);
    assert.match(received,/Check this/);
    assert.throws(()=>runtime.handoff({chat:project.id,source:'missing',target:lead.id,text:'Review'}),/已完成回复/);
  } finally {store.close();}
});

test('a late completed reply keeps an already cancelled run cancelled', async () => {
  const store = new Store(':memory:');
  let finish!: () => void;
  const reply = new Promise<void>(resolve => {finish = resolve;});
  const adapter: Adapter = {
    async inspect() {return {account:'ready',capabilities:[]};},
    async run(context) {
      context.text('partial output');
      await reply;
      return 'completed';
    },
  };
  try {
    const runtime = new Runtime(store, () => {}, () => adapter);
    const agent = runtime.saveAgent({name:'Dev',role:'Implement',engine:'codex',portrait:'sage'});
    const chat = 'dm:' + agent.id;
    const run = runtime.send({chat,cwd:tmpdir(),text:'Work'});
    await Promise.resolve();
    runtime.cancel(chat);
    finish();
    await run.done;
    assert.equal(store.snapshot().runs[0].status, 'cancelled');
    assert.ok(store.snapshot().messages.some(message => message.text === 'partial output'));
  } finally {store.close();}
});

test('handoff explicitly marks omitted reply text and preserves the Unicode boundary', async () => {
  const store = new Store(':memory:');
  const prompts: string[] = [];
  const results = ['evidence at start\n😀' + 'x'.repeat(11999), 'done'];
  const adapter: Adapter = {
    async inspect() {return {account:'ready',capabilities:[]};},
    async run(context) {prompts.push(context.prompt); context.text(results[prompts.length-1]); return 'completed';},
  };
  try {
    const runtime = new Runtime(store,()=>{},()=>adapter);
    const lead = runtime.saveAgent({name:'Lead',role:'Plan',engine:'codex',portrait:'sage'});
    const reviewer = runtime.saveAgent({name:'Review',role:'Review',engine:'antigravity',portrait:'iris'});
    const project = runtime.saveProject({name:'Test',cwd:tmpdir(),members:[lead.id,reviewer.id],leader:lead.id});
    await runtime.send({chat:project.id,text:'Original request'}).done;
    const answer = store.snapshot().messages.find(message=>message.kind==='agent')!;
    await runtime.handoff({chat:project.id,source:answer.id,target:reviewer.id,text:'Verify the evidence'}).done;
    const packet = prompts[1].split('当前任务：\n').at(-1)!;
    assert.ok(packet.includes('前文已省略'));
    assert.ok(packet.includes('Original request'));
    assert.ok(packet.includes('Verify the evidence'));
    assert.ok(!packet.includes('evidence at start'));
    assert.ok(!packet.includes('\ude00'));
  } finally {store.close();}
});

test('handoff packet preserves short and exact-limit replies and trims the instruction', () => {
  for (const reply of ['short result', 'x'.repeat(12000)]) {
    const packet = handoffPacket('request', reply, '  check  ');
    assert.equal(packet.truncated, false);
    assert.equal(packet.text, `原始任务：\nrequest\n\n上一位队友的结果：\n${reply}\n\n用户确认的交接任务：\ncheck`);
  }
  const packet = handoffPacket('request', '😀' + 'x'.repeat(11999), 'check');
  assert.equal(packet.truncated, true);
  assert.ok(packet.text.includes('前文已省略'));
  assert.ok(!packet.text.includes('\ude00'));
});

test('explicit handoff evidence survives reopening and is only carried when selected', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'relay-evidence-'));
  const filename = join(directory, 'relay.sqlite');
  const prompts: string[] = [];
  const adapter: Adapter = {
    async inspect() {return {account:'ready',capabilities:[]};},
    async run(context) {prompts.push(context.prompt);context.text('Done. Tests ran.');return 'completed';},
  };
  let store = new Store(filename);
  try {
    let runtime = new Runtime(store,()=>{},()=>adapter);
    const a = runtime.saveAgent({name:'A',role:'Plan',engine:'codex',portrait:'sage'});
    const b = runtime.saveAgent({name:'B',role:'Implement',engine:'antigravity',portrait:'iris'});
    const c = runtime.saveAgent({name:'C',role:'Review',engine:'codex',portrait:'sage'});
    const chat = runtime.saveProject({name:'Test',cwd:directory,members:[a.id,b.id,c.id],leader:a.id});
    await runtime.send({chat:chat.id,text:'Original task'}).done;
    const aReply = store.snapshot().messages.find(m=>m.kind==='agent')!;
    const fact = 'Windows verified; macOS untested';
    await runtime.handoff({chat:chat.id,source:aReply.id,target:b.id,text:'Implement A',evidence:fact}).done;
    assert.ok(prompts[1].includes('关键证据：\n'+fact));
    const bReply = store.snapshot().messages.find(m=>m.from===b.id && m.kind==='agent')!;
    store.close();
    store = new Store(filename);
    runtime = new Runtime(store,()=>{},()=>adapter);
    assert.equal(store.get('runs', bReply.run!)?.handoffEvidence, fact);
    await runtime.handoff({chat:chat.id,source:bReply.id,target:c.id,text:'Review B',evidence:fact}).done;
    const packet = prompts[2].split('当前任务：\n').at(-1)!;
    assert.ok(packet.includes('关键证据：\n'+fact));
    assert.match(packet,/Original task/);
    assert.match(packet,/Review B/);
    assert.ok(!packet.includes('Implement A'));
    await runtime.handoff({chat:chat.id,source:bReply.id,target:c.id,text:'Independent check'}).done;
    assert.ok(!prompts[3].split('当前任务：\n').at(-1)!.includes(fact));
    assert.throws(()=>runtime.handoff({chat:chat.id,source:bReply.id,target:c.id,text:'Check',evidence:'x'.repeat(4001)}),/4000/);
  } finally {store.close();rmSync(directory,{recursive:true,force:true});}
});
