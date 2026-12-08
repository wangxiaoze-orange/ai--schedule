import {useEffect, useState} from 'react';
import {ArrowUpRight, FolderOpen, RefreshCw, RotateCcw, Search, ShieldCheck} from 'lucide-react';
import {engineNames, type Agent, type EngineInspection} from '../main/contracts';

type Inspection = {result: EngineInspection; updated: number};
type CacheEntry = {value?: Inspection; request?: Promise<Inspection>};
const inspections = new Map<string, CacheEntry>();
const freshFor = 60_000;

function loadInspection(key: string, agent: Agent, chat: string, cwd: string, refresh: boolean) {
  let entry = inspections.get(key);
  if (!entry) {
    entry = {};
    inspections.set(key, entry);
  }
  if (entry.request) return entry.request;
  if (!refresh && entry.value && Date.now() - entry.value.updated < freshFor) {
    return Promise.resolve(entry.value);
  }
  const current = entry;
  current.request = window.relay.inspect(agent.id, chat, cwd)
    .then(result => {
      const value = {result, updated: Date.now()};
      current.value = value;
      return value;
    })
    .finally(() => { current.request = undefined; });
  return current.request;
}

export function AgentDetails({agent, chat, cwd, onClose}: {
  agent: Agent; chat: string; cwd?: string; onClose: () => void;
}) {
  const key = JSON.stringify([agent.id, agent.engine, chat, cwd]);
  const cached = inspections.get(key)?.value;
  const [inspection, setInspection] = useState(cached);
  const [loading, setLoading] = useState(!!cwd);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState('');
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (!cwd) return;
    let mounted = true;
    setLoading(true);
    setError('');
    void loadInspection(key, agent, chat, cwd, refresh > 0).then(
      value => { if (mounted) setInspection(value); },
      error => { if (mounted) setError(error instanceof Error ? error.message : String(error)); },
    ).finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [key, refresh]);

  async function resetSession() {
    setResetting(true);
    setError('');
    try {
      await window.relay.resetSession(agent.id, chat, cwd);
      inspections.delete(key);
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setResetting(false);
    }
  }

  const result = inspection?.result;
  const capabilities = result?.capabilities.filter(capability =>
    (capability.name + capability.group).toLocaleLowerCase().includes(query.toLocaleLowerCase())) ?? [];
  return <div className="agent-details">
    <div className="detail-profile">
      <img src={'./portraits/' + agent.portrait + '.svg'} alt=""/>
      <div><span className="engine-label">{engineNames[agent.engine]}</span><h2>{agent.name}</h2><p>{agent.role}</p></div>
    </div>
    <div className="context-card"><FolderOpen size={17}/><div><span>当前工作目录</span><p>{cwd ?? '请先在对话中选择工作目录'}</p></div></div>
    <div className="detail-heading"><h3><ShieldCheck size={16}/>账号与能力</h3>
      <button aria-label="刷新能力" className="subtle" disabled={loading || !cwd} onClick={() => setRefresh(value => value + 1)}>
        <RefreshCw size={14} className={loading ? 'spinning' : ''}/>{loading ? '加载中' : '刷新'}
      </button>
    </div>
    {loading && <div className="loading-status" role="status">
      <span className="loading-dot"/>{result ? '正在更新引擎信息…' : '正在连接引擎，读取当前目录的能力…'}
    </div>}
    {error && <p role="alert" className="detail-error">{error}</p>}
    {result && <>
      <div className="account-status"><span className={'dot ' + (result.account === 'ready' ? 'ready' : '')}/>
        {{ready:'账号已就绪',login:'需要登录',unknown:'账号状态待验证'}[result.account]}
        <time>{new Date(inspection.updated).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})} 更新</time>
      </div>
      {!!result.capabilities.length && <label className="cap-search"><Search size={15}/>
        <input aria-label="搜索能力" placeholder="搜索 Skill、插件或 MCP" value={query} onChange={event => setQuery(event.target.value)}/>
        <span>{capabilities.length}</span>
      </label>}
      <div className="capabilities">
        {capabilities.map((capability, index) => <div className="cap" key={index}>
          <div><b>{capability.name}</b><small>{capability.status}</small></div><span>{capability.group}</span>
        </div>)}
        {query && !capabilities.length && <p className="muted">没有找到匹配的能力。</p>}
      </div>
      {result.notes?.map(note => <p className="detail-note" key={note}>{note}</p>)}
    </>}
    {loading && !result && <div className="detail-skeleton" aria-hidden="true"><span/><span/><span/></div>}
    <div className="detail-footer">
      <button className="subtle" onClick={() => {
        void window.relay.openGuide(agent.engine).catch(error => setError(String(error)));
      }}>安装与登录说明<ArrowUpRight size={14}/></button>
      <button disabled={resetting || !cwd} onClick={() => void resetSession()}><RotateCcw size={14}/>{resetting ? '正在重置…' : '重新开始会话'}</button>
    </div>
  </div>;
}
