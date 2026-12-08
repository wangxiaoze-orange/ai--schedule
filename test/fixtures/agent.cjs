const {createInterface} = require('node:readline');
const {appendFileSync} = require('node:fs');
const args = process.argv.slice(2);
const pi = args.includes('rpc');
const send = value => process.stdout.write(JSON.stringify(value)+'\n');
const log = value => {if(process.env.RELAY_TEST_LOG)appendFileSync(process.env.RELAY_TEST_LOG, JSON.stringify(value)+'\n');};
log({args});
if (args.includes('--version') || args.includes('--check')) { console.log('fixture'); process.exit(0); }
let prompt;
let permission;
createInterface({input:process.stdin}).on('line', line => {
  const frame=JSON.parse(line);
  log(frame);
  const result = value => send(pi ? {type:'response',id:frame.id,success:true,data:value} : {jsonrpc:'2.0',id:frame.id,result:value});
  if (pi) {
    if(frame.type==='get_state') return result({sessionFile:'/tmp/pi-test-session.jsonl',model:{id:'inherited'}});
    if(frame.type==='get_commands') return result({commands:[{name:'deploy',source:'skill'}]});
    if(frame.type==='abort') {
      result({});
      send({type:'agent_settled',aborted:true});
      if(prompt)send({type:'response',id:prompt,success:true,data:{}});
      return;
    }
    if(frame.type==='prompt') {
      prompt=frame.id;
      result({disposition:'started'});
      if(frame.message==='wait') return;
      send({type:'message_start',message:{role:'assistant'}});
      send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'hello\u2028world'}});
      send({type:'message_end',message:{role:'assistant',content:[{type:'text',text:'hello\u2028world'}]}});
      send({type:'agent_end',willRetry:false});
      setTimeout(()=>send({type:'agent_settled',aborted:false}),120);
    }
    return;
  }
  if(frame.method==='initialize') return result({protocolVersion:1,agentCapabilities:{sessionCapabilities:{resume:{}}}});
  if(frame.method==='session/new') return result({sessionId:'acp-session'});
  if(frame.method==='session/resume') return result({});
  if(frame.method==='session/prompt') {
    prompt=frame.id;
    if(frame.params.prompt[0].text==='wait')return;
    permission='permission';
    return send({jsonrpc:'2.0',id:permission,method:'session/request_permission',
      params:{sessionId:'acp-session',toolCall:{title:'Test tool'},options:[{optionId:'allow',name:'Allow',kind:'allow_once'}]}});
  }
  if(frame.id===permission) {
    send({jsonrpc:'2.0',method:'session/update',params:{sessionId:'unrelated',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'WRONG'}}}});
    send({jsonrpc:'2.0',method:'session/update',params:{sessionId:'acp-session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'done'}}}});
    send({jsonrpc:'2.0',id:prompt,result:{stopReason:'end_turn'}});
  }
  if(frame.method==='session/cancel')send({jsonrpc:'2.0',id:prompt,result:{stopReason:'cancelled'}});
});
