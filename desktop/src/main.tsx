import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Plus, Send, Square, FolderOpen, Users, ArrowRight, Pencil, X, Network, BookOpen} from 'lucide-react';
import {engineNames, portraits, type Agent, type Engine, type Project, type Memory, type Message, type RelayApi, type Snapshot} from '../main/contracts';
import './style.css';
import {AgentDetails} from './AgentDetails';
import {LocalEngines} from './LocalEngines';
import {Modal} from './Modal';
import {handoffPacket,HANDOFF_EVIDENCE_LIMIT} from '../main/handoff';
import {sendWithDraftGuard} from './composer-draft';

declare global {interface Window {relay:RelayApi}}
const api = window.relay;
const empty:Snapshot = {agents:[],projects:[],messages:[],memories:[],runs:[],approvals:[]};
const label = (agent?:Agent) => agent ? agent.name + '（' + engineNames[agent.engine] + '）' : '队友';
function Avatar({agent}:{agent?:Agent}) {
  return agent ? <img className="avatar" src={'./portraits/'+agent.portrait+'.svg'} alt=""/> : <span className="avatar group"><Users size={21}/></span>;
}
function ApprovalBadge({count}:{count:number}) {
  return count > 0 ? <span className="approval-badge" role="img" aria-label={count+' 项待审批'} title={count+' 项待审批'}>{count}</span> : null;
}
function App() {
  const [data,setData] = useState(empty);
  const [active,setActive] = useState(() => localStorage.getItem('relay-active') ?? '');
  const [paths,setPaths] = useState<Record<string,string>>(() => {
    try {return JSON.parse(localStorage.getItem('relay-paths') ?? '{}');} catch {return {};}
  });
  const [drafts,setDrafts] = useState<Record<string,string>>({});
  const draft = drafts[active] ?? '';
  const draftRevisions = useRef(new Map<string,number>());
  function updateDraft(chat:string,text:string) {
    draftRevisions.current.set(chat,(draftRevisions.current.get(chat) ?? 0)+1);
    setDrafts(current => {
      const next = {...current};
      if (text) next[chat] = text;
      else delete next[chat];
      return next;
    });
  }
  const [target,setTarget] = useState('');
  const [error,setError] = useState('');
  const [modal,setModal] = useState<React.ReactNode>();
  const [sending,setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const project = data.projects.find(item => item.id === active);
  const dm = data.agents.find(agent => 'dm:'+agent.id === active);
  const members = project ? data.agents.filter(agent => project.members.includes(agent.id)) : dm ? [dm] : [];
  const messages = data.messages.filter(message => message.chat === active);
  const approvalCounts = new Map<string,number>();
  for (const approval of data.approvals) approvalCounts.set(approval.chat,(approvalCounts.get(approval.chat) ?? 0)+1);
  const run = data.runs.filter(item => item.chat === active).at(-1);
  const busy = run?.status === 'running';
  const cwd = project?.cwd ?? paths[active];
  const agentById = (id?:string) => data.agents.find(agent => agent.id === id);
  async function act<T,>(work:() => Promise<T>):Promise<T|undefined> {
    setError('');
    try {return await work();} catch (error) {setError(error instanceof Error ? error.message : String(error));}
  }
  useEffect(() => {
    if (!api) {setError('请通过 npm start 启动 Relay 桌面应用。');return;}
    const unsubscribe = api.subscribe(setData);
    void act(async () => setData(await api.snapshot()));
    return unsubscribe;
  },[]);
  useEffect(() => {bottom.current?.scrollIntoView({block:'end'});},[active,messages.length,messages.at(-1)?.text]);
  function select(id:string) {
    setActive(id);localStorage.setItem('relay-active',id);setTarget('');
  }
  async function chooseDirectory() {
    await act(async () => {
      const path = await api.pickDirectory();
      if (path) {const next={...paths,[active]:path};setPaths(next);localStorage.setItem('relay-paths',JSON.stringify(next));}
    });
  }
  function editAgent(existing?:Agent) {
    setModal(<AgentForm key={existing?.id ?? 'new'} existing={existing} onSave={async input => {
      const saved=await api.saveAgent(input);setModal(undefined);select('dm:'+saved.id);
    }} />);
  }
  function editProject(existing?:Project) {
    setModal(<ProjectForm key={existing?.id ?? 'new'} agents={data.agents} existing={existing} onSave={async input => {
      const saved=await api.saveProject(input);setModal(undefined);select(saved.id);
    }}/>);
  }
  function editMemory(existing?:Memory, detail='') {
    if (!project) return;
    setModal(<Editor title={existing ? '编辑项目记忆':'保存到项目'} initialTitle={existing?.title ?? ''}
      initialText={existing?.detail ?? detail} onSave={async (title,detail) => {
        await api.saveMemory({id:existing?.id,project:project.id,title,detail});setModal(undefined);
      }}/>);
  }
  function handoff(message:Message) {
    const sourceRun = data.runs.find(item => item.id === message.run);
    if (!sourceRun || sourceRun.status !== 'completed') return;
    setModal(<Handoff request={sourceRun.request} reply={message.text} previousEvidence={sourceRun.handoffEvidence} members={members.filter(agent => agent.id !== message.from)} onSave={async (target,text,evidence) => {
      await api.handoff({chat:active,source:message.id,target,text,evidence});setModal(undefined);
    }}/>);
  }
  function inspect(agent:Agent) {
    setModal(<AgentDetails key={JSON.stringify([agent.id, active, cwd])}
      agent={agent} chat={active} cwd={cwd} onClose={() => setModal(undefined)}/>);
  }
  async function send(event:React.FormEvent) {
    event.preventDefault();if (sending || busy) return;
    setSending(true);
    await act(() => sendWithDraftGuard(
      () => api.send({chat:active,text:draft,target:target || undefined,cwd}),
      () => draftRevisions.current.get(active) ?? 0,
      () => updateDraft(active,''),
    ));
    setSending(false);
  }
  return <div className="app">
    <aside className="sidebar">
      <div className="brand"><Network size={27}/><strong>Relay</strong><span>团队工作台</span></div>
      <button className="primary wide" onClick={() => editAgent()}><Plus size={17}/>新队友</button>
      <div className="sidebar-nav">
      <div className="section-head"><span>项目群</span><button aria-label="新建项目群" onClick={() => editProject()}><Plus size={16}/></button></div>
      {data.projects.map(item => <button key={item.id} className={'nav '+(active===item.id?'selected':'')} onClick={() => select(item.id)}><Avatar/><span>{item.name}<small>{item.members.length} 位队友</small></span><ApprovalBadge count={approvalCounts.get(item.id) ?? 0}/></button>)}
      <div className="section-head"><span>队友</span></div>
      {data.agents.map(agent => <button key={agent.id} className={'nav '+(active==='dm:'+agent.id?'selected':'')} onClick={() => select('dm:'+agent.id)}><Avatar agent={agent}/><span>{agent.name}<small>{engineNames[agent.engine]}</small></span><ApprovalBadge count={approvalCounts.get('dm:'+agent.id) ?? 0}/></button>)}
      </div>
      <LocalEngines api={api}/>
    </aside>
    <main>
      <header><Avatar agent={dm}/><div><h1>{project?.name ?? dm?.name ?? '你的 AI 团队'}</h1><p>{project ? '协调者 · '+label(agentById(project.leader)) : dm?.role ?? '让队友在同一个项目中协作'}</p></div>
        {(project || dm) && <button aria-label="编辑资料" onClick={() => project ? editProject(project) : editAgent(dm)}><Pencil size={17}/></button>}
      </header>
      {error && <div role="alert" className="error">{error}<button aria-label="关闭错误" onClick={() => setError('')}><X size={16}/></button></div>}
      <section className="thread">
        {!active && <div className="welcome"><Network size={48}/><h2>组建你的项目团队</h2><p>创建长期合作的队友，选择本机引擎，开始一段对话。</p><button className="primary" onClick={() => editAgent()}><Plus size={16}/>创建第一位队友</button></div>}
        {active && !messages.length && <div className="welcome"><Avatar agent={dm}/><h2>{project ? '一起开始这个项目':'和'+(dm?.name ?? '队友')+'聊聊'}</h2><p>{project ? '消息默认交给协调者，也可以指定一位群成员。':'选择工作目录后，发送你的第一条任务。'}</p></div>}
        {messages.map(message => {
          const owner=agentById(message.from);
          const messageRun=data.runs.find(item => item.id === message.run);
          if (message.kind==='handoff') return <div className="handoff" key={message.id}><ArrowRight size={15}/>{label(owner)} → {label(agentById(message.to))}<p>{message.text}</p>{messageRun?.handoffEvidence && <p><b>关键证据：</b>{messageRun.handoffEvidence}</p>}</div>;
          return <article className={'message message-'+message.kind} key={message.id}>
            {message.kind==='user' ? <span className="avatar user">我</span> : <Avatar agent={owner}/>}
            <div className="message-body"><div className="author">{message.kind==='user'?'你':label(owner)}<time>{new Date(message.time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time></div>
              <div className="message-text">{message.text || (messageRun?.status==='running'?'正在连接引擎…':'本次任务未返回文本。')}</div>
              {message.kind==='agent' && messageRun?.status==='running' && <small className="progress">{messageRun.progress ?? '正在处理…'}</small>}
              {message.kind==='agent' && messageRun?.error && <p className="failure">{messageRun.error}</p>}
              {message.kind==='agent' && ['cancelled','interrupted'].includes(messageRun?.status ?? '') && <small>任务已中断，可发送新消息继续。</small>}
              {project && message.kind==='agent' && message.text && <div className="message-actions">
                <button onClick={() => editMemory(undefined,message.text)}><BookOpen size={13}/>保存到项目</button>
                {messageRun?.status==='completed' && members.length>1 && <button disabled={busy} onClick={() => handoff(message)}><ArrowRight size={13}/>交接给队友</button>}
              </div>}
            </div>
          </article>;
        })}
        {data.approvals.filter(item => item.chat===active).map(approval => <div className="approval" key={approval.id}>
          <b>{label(agentById(approval.agent))} · {approval.title}</b><pre>{approval.detail}</pre>
          {approval.options.map(option => <button key={option.id} className={option.reject?'':'primary'} onClick={() => void act(() => api.decide(approval.id,option.id))}>{option.label}</button>)}
        </div>)}
        <div ref={bottom}/>
      </section>
      {(project || dm) && <div className="composer-wrap">
        <button className="directory" title={cwd} onClick={() => project ? editProject(project) : void chooseDirectory()}><FolderOpen size={15}/>{cwd ?? '选择工作目录'}</button>
        <form className="composer" onSubmit={send}>
          <textarea aria-label="输入消息" placeholder="给队友发消息…" value={draft} maxLength={12000} onChange={event => updateDraft(active,event.target.value)}
            onKeyDown={event => {if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();if(draft.trim()&&cwd) void send(event);}}}/>
          <div className="composer-bottom"><select aria-label="选择收件人" value={target} onChange={event => setTarget(event.target.value)}>
            <option value="">{project?'由协调者接手':label(dm)}</option>
            {project && members.map(agent => <option value={agent.id} key={agent.id}>@{label(agent)}</option>)}
          </select>
          {busy ? <button type="button" className="primary" onClick={() => void act(() => api.cancel(active))}><Square size={15}/>停止</button> :
            <button className="primary" disabled={sending||!draft.trim()||!cwd}><Send size={16}/>{sending ? '发送中…' : '发送'}</button>}
          </div>
        </form><small className="hint">本机引擎 · Enter 发送 · Shift + Enter 换行</small>
      </div>}
    </main>
    <aside className="panel"><h2><BookOpen size={17}/>{project?'项目':'队友'}空间</h2>
      <div className="section-head"><span>成员</span>{project && <button aria-label="编辑成员" onClick={() => editProject(project)}><Plus size={15}/></button>}</div>
      {members.map(agent => <button className="nav" key={agent.id} onClick={() => void inspect(agent)}><Avatar agent={agent}/><span>{agent.name}<small>{engineNames[agent.engine]}{project?.leader===agent.id?' · Leader':''}</small></span></button>)}
      {run && <><h3>当前任务</h3><p className="task">{run.request}</p><small>{{running:'进行中',completed:'已完成',failed:'失败',cancelled:'已取消',interrupted:'已中断'}[run.status]}</small></>}
      {project && <><div className="section-head"><span>项目记忆</span><button aria-label="添加记忆" onClick={() => editMemory()}><Plus size={15}/></button></div>
        {data.memories.filter(memory => memory.project===project.id).map(memory => <button className="memory" key={memory.id} onClick={() => editMemory(memory)}><b>{memory.title}</b><p>{memory.detail}</p></button>)}
        {!data.memories.some(memory => memory.project===project.id) && <p className="muted">保存共同约定，让群内队友在下次任务中读取。</p>}
      </>}
    </aside>
    {modal && <Modal onClose={() => setModal(undefined)}>{modal}</Modal>}
  </div>;
}
function Form({children,onSubmit}:{children:React.ReactNode;onSubmit:() => Promise<void>}) {
  const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  return <form onSubmit={async event => {event.preventDefault();setBusy(true);setError('');try{await onSubmit();}catch(error){setError(String(error));}finally{setBusy(false);}}}>
    {children}{error&&<p role="alert" className="failure">{error}</p>}<button className="primary" disabled={busy}>{busy?'保存中…':'确认'}</button>
  </form>;
}
function AgentForm({existing,onSave}:{existing?:Agent;onSave:(input:Omit<Agent,'id'>&{id?:string})=>Promise<void>}) {
  const [name,setName]=useState(existing?.name??'');const [role,setRole]=useState(existing?.role??'');
  const [engine,setEngine]=useState<Engine>(existing?.engine??'codex');
  const [portrait,setPortrait]=useState(existing?.portrait??'sage');
  return <Form onSubmit={() => onSave({id:existing?.id,name,role,engine,portrait})}><h2>{existing?'编辑队友':'新队友'}</h2>
    <div className="portraits">{portraits.map(face => <button type="button" key={face} aria-label={face} className={portrait===face?'chosen':''} onClick={() => setPortrait(face)}><img src={'./portraits/'+face+'.svg'} alt=""/></button>)}</div>
    <label>名称<input required maxLength={36} value={name} onChange={event=>setName(event.target.value)}/></label>
    <label>职责<textarea required maxLength={280} value={role} onChange={event=>setRole(event.target.value)}/></label>
    <label>执行引擎<select disabled={!!existing} value={engine} onChange={event=>setEngine(event.target.value as Engine)}>{Object.entries(engineNames).map(([id,name]) => <option key={id} value={id}>{name}</option>)}</select></label>
  </Form>;
}
function ProjectForm({existing,agents,onSave}:{existing?:Project;agents:Agent[];onSave:(input:Omit<Project,'id'>&{id?:string})=>Promise<void>}) {
  const [name,setName]=useState(existing?.name??'');const [cwd,setCwd]=useState(existing?.cwd??'');
  const [members,setMembers]=useState(existing?.members??[]);const [leader,setLeader]=useState(existing?.leader??'');
  return <Form onSubmit={()=>onSave({id:existing?.id,name,cwd,members,leader})}><h2>{existing?'编辑项目群':'新项目群'}</h2>
    <label>项目名称<input required maxLength={60} value={name} onChange={event=>setName(event.target.value)}/></label>
    <label>工作目录<input required value={cwd} onChange={event=>setCwd(event.target.value)}/></label>
    <button type="button" onClick={async()=>{const path=await api.pickDirectory();if(path)setCwd(path);}}><FolderOpen size={15}/>选择目录</button>
    <h3>群成员</h3>{agents.map(agent=><label className="check" key={agent.id}><input type="checkbox" checked={members.includes(agent.id)} onChange={event=>{
      setMembers(event.target.checked?[...members,agent.id]:members.filter(id=>id!==agent.id));
      if(!leader&&event.target.checked)setLeader(agent.id);
      if(leader===agent.id&&!event.target.checked)setLeader('');
    }}/>{label(agent)}</label>)}
    <label>协调者<select required value={leader} onChange={event=>setLeader(event.target.value)}><option value="">选择 Leader</option>{agents.filter(agent=>members.includes(agent.id)).map(agent=><option key={agent.id} value={agent.id}>{label(agent)}</option>)}</select></label>
  </Form>;
}
function Editor({title,initialTitle,initialText,onSave}:{title:string;initialTitle:string;initialText:string;onSave:(title:string,detail:string)=>Promise<void>}) {
  const [name,setName]=useState(initialTitle);const [detail,setDetail]=useState(initialText.slice(0,4000));
  return <Form onSubmit={()=>onSave(name,detail)}><h2>{title}</h2><label>标题<input required maxLength={120} value={name} onChange={event=>setName(event.target.value)}/></label><label>内容<textarea required rows={8} maxLength={4000} value={detail} onChange={event=>setDetail(event.target.value)}/></label></Form>;
}
function Handoff({members,request,reply,previousEvidence,onSave}:{members:Agent[];request:string;reply:string;previousEvidence?:string;onSave:(target:string,text:string,evidence:string)=>Promise<void>}) {
  const [target,setTarget]=useState(members[0]?.id??'');const [text,setText]=useState('');
  const [evidence,setEvidence]=useState('');
  const packet = handoffPacket(request,reply,text,evidence);
  return <Form onSubmit={()=>onSave(target,text,evidence)}><h2>交接给队友</h2><p className="muted">确认后发送交接内容；队友还可能读取项目记忆和近期群聊。</p><label>收件人<select value={target} onChange={event=>setTarget(event.target.value)}>{members.map(agent=><option key={agent.id} value={agent.id}>{label(agent)}</option>)}</select></label><label>交接任务<textarea required maxLength={12000} value={text} onChange={event=>setText(event.target.value)}/></label>
    <label>关键证据（可选）<textarea maxLength={HANDOFF_EVIDENCE_LIMIT} rows={3} value={evidence} onChange={event=>setEvidence(event.target.value)} placeholder="测试范围、已验证事实、文件路径等"/></label>
    {previousEvidence && <details><summary>上一轮关键证据（不会自动发送）</summary><pre className="handoff-preview">{previousEvidence}</pre><button type="button" disabled={!!evidence} onClick={()=>setEvidence(previousEvidence)}>使用上一轮证据</button></details>}
    {packet.truncated && <p role="status" className="failure">上一条回复过长，前文已省略；请在交接任务中补充关键证据。</p>}<details><summary>预览实际交接内容</summary><pre className="handoff-preview">{packet.text}</pre></details></Form>;
}
createRoot(document.getElementById('root')!).render(<App/>);
