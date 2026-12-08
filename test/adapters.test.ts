import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync, mkdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {adapter} from '../desktop/main/adapters.ts';
import {launches, launchCommand, detectEngines} from '../desktop/main/engines.ts';
import type {Engine, RunContext} from '../desktop/main/contracts.ts';
import {claudeAdapter, claudeOptions} from '../desktop/main/claude.ts';

async function fixture(work:(directory:string, log:string)=>Promise<void>) {
  const directory=mkdtempSync(join(tmpdir(),'relay-adapters-'));
  const log=join(directory,'calls.jsonl');
  const originalPath=process.env.PATH;
  const originalLog=process.env.RELAY_TEST_LOG;
  for(const launch of Object.values(launches).flat()) {
    writeFileSync(join(directory,launch.command),
      '#!'+process.execPath+'\nrequire('+JSON.stringify(resolve('test/fixtures/agent.cjs'))+');\n',{mode:0o755});
  }
  process.env.PATH=directory+':'+originalPath;
  process.env.RELAY_TEST_LOG=log;
  try {await work(directory,log);}
  finally {
    process.env.PATH=originalPath;
    if(originalLog===undefined)delete process.env.RELAY_TEST_LOG;
    else process.env.RELAY_TEST_LOG=originalLog;
    rmSync(directory,{recursive:true,force:true});
  }
}
function context(engine:Engine,cwd:string):RunContext {
  return {engine,cwd,prompt:'hello',signal:new AbortController().signal,
    session:()=>{},text:()=>{},progress:()=>{},approve:async()=>'allow'};
}
test('ACP engines inherit configuration and support permissions, filtered output and resume',async()=>{
  await fixture(async(directory,log)=>{
    for(const engine of ['antigravity','deepseek','cursor','grok','opencode','gemini','copilot','hermes','qwen','kimi'] as Engine[]) {
      const ctx=context(engine,directory);
      let session='';let text='';let approvals=0;
      ctx.session=value=>{session=value;};
      ctx.text=value=>{text=value;};
      ctx.approve=async()=>{approvals++;return 'allow';};
      assert.equal(await adapter(engine).run(ctx),'completed');
      assert.equal(session,'acp-session');
      assert.equal(text,'done');
      ctx.resume=session;
      assert.equal(await adapter(engine).run(ctx),'completed');
      assert.equal(approvals,2);
    }
    const records=readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line));
    assert.ok(records.some(record=>record.method==='session/resume'));
    assert.equal(records.some(record=>record.method==='session/set_config_option'),false);
    for(const record of records.filter(record=>record.args)) {
      assert.equal(record.args.includes('--model'),false);
    }
  });
});
test('Pi preserves unicode, waits for settled and restores its session file',async()=>{
  await fixture(async(directory,log)=>{
    const ctx=context('pi',directory);
    let session='';let text='';
    ctx.session=value=>{session=value;};ctx.text=value=>{text=value;};
    const start=Date.now();
    assert.equal(await adapter('pi').run(ctx),'completed');
    assert.ok(Date.now()-start>=120);
    assert.equal(text,'hello\u2028world');
    assert.equal(session,'/tmp/pi-test-session.jsonl');
    ctx.resume=session;
    assert.equal(await adapter('pi').run(ctx),'completed');
    const records=readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line));
    assert.ok(records.some(record=>record.args?.includes(session)));
  });
});
test('Claude uses local settings and CLI, forwards approval and avoids duplicate stream text',async()=>{
  await fixture(async(directory)=>{
    const options=claudeOptions(directory);
    assert.deepEqual(options.settingSources,['user','project','local']);
    assert.equal(options.model,undefined);
    assert.equal(options.env,undefined);
    let captured:any;
    let approved=false;
    const fakeQuery:any=(input:any)=>{
      captured=input.options;
      return {
        close(){},
        async *[Symbol.asyncIterator]() {
          const response=await input.options.canUseTool('Bash',{command:'pwd'},{signal:new AbortController().signal});
          approved=response.behavior==='allow';
          yield {type:'stream_event',session_id:'claude-session',event:{type:'message_start',message:{id:'message'}}};
          yield {type:'stream_event',session_id:'claude-session',event:{type:'content_block_delta',delta:{type:'text_delta',text:'hello'}}};
          yield {type:'assistant',session_id:'claude-session',message:{id:'message',content:[{type:'text',text:'hello'}]}};
          yield {type:'result',subtype:'success',is_error:false,session_id:'claude-session',result:'hello'};
        },
      };
    };
    const ctx=context('claude',directory);
    ctx.resume='claude-session';
    let text='';
    ctx.text=value=>{text=value;};
    assert.equal(await claudeAdapter(fakeQuery).run(ctx),'completed');
    assert.equal(captured.resume,'claude-session');
    assert.equal(approved,true);
    assert.equal(text,'hello');
  });
});

// Search an isolated directory so real installations cannot mask a missing/unsafe alias.
test('launch discovery uses official args and rejects an unrelated agent binary', async () => {
  await fixture(async directory => {
    const find = (engine: Engine) => launchCommand(engine, [directory]);
    for (const [engine, command, ...args] of [
      ['hermes','hermes','acp'], ['kimi','kimi','acp'], ['qwen','qwen','--acp'],
      ['cursor','cursor-agent','acp'], ['grok','grok','agent','stdio'],
    ]) assert.deepEqual(find(engine as Engine), {path:join(directory,command), args});
    rmSync(join(directory,'grok'));
    assert.deepEqual(find('grok'), {path:join(directory,'grok-build'),args:['-p']});
    rmSync(join(directory,'hermes'));
    assert.deepEqual(find('hermes'), {path:join(directory,'hermes-acp'),args:[]});
    rmSync(join(directory,'cursor-agent'));
    assert.equal(find('cursor'), undefined);
    rmSync(join(directory,'agent'));
    const vendor = join(directory,'cursor-agent','versions','test');
    mkdirSync(vendor,{recursive:true});
    const target = join(vendor,'agent');
    writeFileSync(target,'#!/bin/sh\nexit 0\n',{mode:0o755});
    symlinkSync(target,join(directory,'agent'));
    assert.deepEqual(find('cursor'), {path:join(directory,'agent'),args:['acp']});
  });
});
test('Hermes present with failing ACP check is not reported healthy', async () => {
  await fixture(async directory => {
    writeFileSync(join(directory,'hermes'), '#!/bin/sh\nif [ "$2" = "--check" ]; then exit 1; fi\necho Hermes\n',{mode:0o755});
    const status = (await detectEngines()).find(s => s.engine === 'hermes');
    assert.equal(status?.path,join(directory,'hermes'));
    assert.match(status?.error ?? '', /ACP/);
  });
});
test('Grok inspection rejects an invalid ACP handshake',async()=>{
  await fixture(async directory=>{
    writeFileSync(join(directory,'grok'),'#!'+process.execPath+'\nprocess.stdin.once("data",()=>console.log(JSON.stringify({jsonrpc:"2.0",id:1,result:{}})));\n',{mode:0o755});
    await assert.rejects(adapter('grok').inspect(directory),/Grok Build.*ACP/);
  });
});
test('Pi can cancel an active prompt and reopen its saved session',async()=>{
  await fixture(async(directory,log)=>{
    const ctx=context('pi',directory);
    const controller=new AbortController();
    ctx.signal=controller.signal;ctx.prompt='wait';
    let session='';ctx.session=id=>{session=id;};
    const running=adapter('pi').run(ctx);
    const {setTimeout:delay}=await import('node:timers/promises');
    try {
      for(let i=0; i<150; i++) {
        if(session && readFileSync(log,'utf8').includes('"type":"prompt"')) break;
        await delay(20);
      }
      assert.ok(session && readFileSync(log,'utf8').includes('"type":"prompt"')); 
    } finally {controller.abort();}
    assert.equal(await running,'cancelled');
    const next=context('pi',directory);next.resume=session;
    assert.equal(await adapter('pi').run(next),'completed');
    assert.ok(readFileSync(log,'utf8').includes('"type":"abort"'));
  });
});
