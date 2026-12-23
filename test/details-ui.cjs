const {app, BrowserWindow, ipcMain} = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const tempDir = os.tmpdir();
const profile = fs.mkdtempSync(path.join(tempDir, 'relay-details-'));
app.setPath('userData', profile);
const agents = [
  {id:'lead',name:'项目协调',role:'拆解任务，协调项目进度',engine:'codex',portrait:'sage'},
  {id:'review',name:'方案审阅',role:'检查边界与实现方案',engine:'antigravity',portrait:'iris'},
];
const project = {id:'project',name:'Relay 工作台',cwd:profile,members:['lead','review'],leader:'lead'};
const snapshot = {
  agents, projects:[project], messages:[], memories:[
    {id:'memory',project:'project',title:'共同的项目约定',detail:'关键结论经确认后保存，后续任务共享。'},
  ], runs:[], approvals:[],
};
const requests = [];
let window;

async function evaluate(code) {
  return window.webContents.executeJavaScript(code);
}
async function until(code) {
  const end = Date.now() + 2000;
  while (Date.now() < end) {
    if (await evaluate(code)) return;
    await new Promise(resolve => setTimeout(resolve,20));
  }
  throw new Error('UI condition timed out: '+code);
}
async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
}

app.whenReady().then(async () => {
  ipcMain.handle('relay:snapshot', () => snapshot);
  let inventory = [{engine:'codex',path:'/bin/codex',version:'1.2.3'},
    {engine:'hermes',path:'/bin/hermes',error:'ACP 自检未通过'}, {engine:'pi'}];
  let guide;
  ipcMain.handle('relay:engines', () => inventory);
  ipcMain.handle('relay:openGuide', (_event,id) => {guide=id;});
  ipcMain.handle('relay:inspect', (_event,agent,chat,cwd) => new Promise((resolve,reject) => {
    requests.push({agent,chat,cwd,resolve,reject});
  }));
  window = new BrowserWindow({
    width:1280,height:840,show:false,
    webPreferences:{preload:path.resolve('dist/main/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true},
  });
  await window.loadFile(path.resolve('dist/renderer/index.html'));
  await until("document.querySelectorAll('.sidebar .nav').length === 3");
  await click('.sidebar .nav');
  await until("document.querySelector('.engine-entry')?.textContent.includes('已检测到 2 个')");
  assert.equal(await evaluate("document.querySelector('.sidebar').textContent.includes('ACP 自检未通过')"),false);
  await new Promise(resolve=>setTimeout(resolve,150));
  fs.writeFileSync(path.join(tempDir, 'relay-engine-sidebar.png'),(await window.webContents.capturePage()).toPNG());
  await click('.engine-entry');
  await until("document.querySelector('dialog').textContent.includes('ACP 自检未通过')");
  assert.ok(await evaluate("document.querySelector('dialog').textContent.includes('1.2.3')"));
  assert.equal(await evaluate("document.querySelector('dialog details').open"),false);
  await new Promise(resolve=>setTimeout(resolve,150));
  fs.writeFileSync(path.join(tempDir, 'relay-engine-dialog.png'),(await window.webContents.capturePage()).toPNG());
  await click('dialog summary');
  await click('[aria-label="Pi 安装说明"]');
  assert.equal(guide,'pi');
  inventory=[{engine:'pi'}];
  await click('[aria-label="刷新引擎"]');
  await until("document.querySelector('dialog').textContent.includes('未检测到本机引擎')");
  await click('[aria-label="关闭对话框"]');
  await until("document.querySelector('.engine-entry').textContent.includes('已检测到 0 个')");
  await click('.sidebar .nav');
  await until("document.querySelectorAll('.panel .nav').length === 2");
  const started = Date.now();
  await click('.panel .nav');
  await new Promise(resolve => setTimeout(resolve,100));
  assert.ok(await evaluate("!!document.querySelector('dialog')"), 'Details must open before engine inspection resolves');
  const openMs = Date.now() - started;
  await until("!!document.querySelector('[role=status]')");
  await click('[aria-label="关闭对话框"]');
  requests[0].resolve({account:'ready',capabilities:[{group:'Skill',name:'部署检查',status:'可用 · project'}]});
  await new Promise(resolve => setTimeout(resolve,100));
  assert.equal(await evaluate("!!document.querySelector('dialog')"),false,'Late response must not reopen details');
  await click('.panel .nav');
  await until("document.querySelector('dialog').textContent.includes('部署检查')");
  assert.equal(requests.length,1,'Reopening recent details must reuse the result');
  await click('[aria-label="刷新能力"]');
  await until("document.querySelector('[aria-label=刷新能力]').disabled");
  assert.equal(requests.length,2);
  await click('[aria-label="关闭对话框"]');
  await click('.panel .nav');
  await new Promise(resolve => setTimeout(resolve,100));
  assert.equal(requests.length,2,'Reopening during refresh must share the in-flight request');
  requests[1].reject(new Error('测试连接失败'));
  await until("document.querySelector('dialog').textContent.includes('测试连接失败')");
  await click('[aria-label="刷新能力"]');
  await new Promise(resolve => setTimeout(resolve,100));
  requests[2].resolve({account:'ready',capabilities:[{group:'Skill',name:'最新能力',status:'可用 · project'}]});
  await until("document.querySelector('dialog').textContent.includes('最新能力')");
  fs.writeFileSync(path.join(tempDir, 'relay-details-after.png'),(await window.webContents.capturePage()).toPNG());
  await click('[aria-label="关闭对话框"]');
  await click('.panel .nav:nth-of-type(2)');
  await new Promise(resolve => setTimeout(resolve,100));
  assert.equal(requests[3].agent,'review','Another agent must have separate inspection state');
  await click('[aria-label="关闭对话框"]');
  await click('[aria-label="新建项目群"]');
  requests[3].resolve({account:'unknown',capabilities:[]});
  await new Promise(resolve => setTimeout(resolve,100));
  assert.ok(await evaluate("document.querySelector('dialog').textContent.includes('新项目群')"),'Late details must not replace another dialog');
  await click('[aria-label="关闭对话框"]');
  window.setSize(880,680);
  await new Promise(resolve => setTimeout(resolve,100));
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Minimum width must fit');
  fs.writeFileSync(path.join(tempDir, 'relay-layout-after.png'),(await window.webContents.capturePage()).toPNG());
  console.log(JSON.stringify({openMs,checks:'engine count, grouped inventory, install guide, refresh to empty, immediate open, cache, refresh, coalescing, error retry, stale response, minimum width'}));
  // Opening and dismissing a handoff must never launch a teammate.
  let handoffs = 0, handoffPayload;
  ipcMain.handle('relay:handoff', (_event,input) => {handoffs++;handoffPayload=input;});
  snapshot.runs.push({id:'completed-run',chat:project.id,agent:'lead',status:'completed',request:'原始验证任务',handoffEvidence:'Windows 已验证；macOS 未测试'});
  snapshot.messages.push({id:'long-reply',chat:project.id,kind:'agent',from:'lead',run:'completed-run',time:Date.now(),text:'被省略的证据'+ 'x'.repeat(12000)});
  window.webContents.send('relay:changed',snapshot);
  await until("Array.from(document.querySelectorAll('.message-actions button')).some(b=>b.textContent.includes('交接给队友'))");
  await evaluate("Array.from(document.querySelectorAll('.message-actions button')).find(b=>b.textContent.includes('交接给队友')).click()");
  await until("document.querySelector('dialog').textContent.includes('前文已省略')");
  await click('dialog details:last-of-type summary');
  const preview = () => evaluate("document.querySelector('dialog details:last-of-type .handoff-preview').textContent");
  assert.ok((await preview()).includes('原始验证任务'));
  assert.equal((await preview()).includes('被省略的证据'),false);
  assert.equal((await preview()).includes('Windows 已验证；macOS 未测试'),false);
  await click('dialog details:first-of-type summary');
  await click('dialog details:first-of-type button');
  await until("document.querySelector('dialog details:last-of-type .handoff-preview').textContent.includes('Windows 已验证；macOS 未测试')");

  await click('[aria-label="关闭对话框"]');
  assert.equal(handoffs,0);
  await evaluate("Array.from(document.querySelectorAll('.message-actions button')).find(b=>b.textContent.includes('交接给队友')).click()");
  await click('dialog details:first-of-type summary');
  await click('dialog details:first-of-type button');
  await evaluate("(() => {const e=document.querySelector('dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'继续验证');e.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await click('dialog button.primary');
  await until("!document.querySelector('dialog')");
  assert.equal(handoffs,1);
  assert.equal(handoffPayload.evidence,'Windows 已验证；macOS 未测试');
  assert.equal(handoffPayload.text,'继续验证');
  console.log('handoff preview, explicit evidence and cancel passed');
  // Pending approval visibility must survive switching to another conversation.
  const makeApproval = (id,chat) => ({id,chat,agent:'lead',title:'Permission',detail:'Check',options:[{id:'allow',label:'Allow'}]});
  snapshot.approvals.push(makeApproval('a1',project.id),makeApproval('a2',project.id),makeApproval('a3','dm:review'));
  window.webContents.send('relay:changed',snapshot);
  await click('.sidebar .nav:nth-of-type(2)');
  await until("document.querySelectorAll('.sidebar .approval-badge').length === 2");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.sidebar .nav')).map(b=>b.querySelector('.approval-badge')?.textContent||'')"),['2','','1']);
  assert.ok(await evaluate("document.querySelector('.sidebar .approval-badge').getAttribute('aria-label').includes('2')"));
  snapshot.approvals.splice(0);
  window.webContents.send('relay:changed',snapshot);
  await until("document.querySelectorAll('.sidebar .approval-badge').length === 0");
  console.log('approval badges and clearance passed');
  async function typeDraft(value) {
    await evaluate(`(() => {const element = document.querySelector('textarea[aria-label="输入消息"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(element,${JSON.stringify(value)}); element.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  }
  const draftValue = () => evaluate(`document.querySelector('textarea[aria-label="输入消息"]').value`);
  await click('.sidebar .nav');
  await typeDraft('project unsent');
  await click('.sidebar .nav:nth-of-type(2)');
  await typeDraft('private unsent');
  await click('.sidebar .nav');
  assert.equal(await draftValue(),'project unsent');
  await click('.sidebar .nav');
  assert.equal(await draftValue(),'project unsent','Reselecting the same conversation retains the draft');
  let finishSend;
  ipcMain.handle('relay:send',()=>new Promise(resolve=>{finishSend=resolve;}));
  await click('.composer button.primary');
  await until("document.querySelector('.composer button.primary').textContent.includes('发送中')");
  await click('.sidebar .nav:nth-of-type(2)');
  assert.equal(await draftValue(),'private unsent');
  await typeDraft('new private text');
  finishSend();
  await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(await draftValue(),'new private text');
  await click('.sidebar .nav');
  assert.equal(await draftValue(),'');
  console.log('conversation drafts and asynchronous send passed');
  app.quit();
}).catch(error => {console.error(error);app.exit(1);});
app.on('will-quit',() => fs.rmSync(profile,{recursive:true,force:true}));
