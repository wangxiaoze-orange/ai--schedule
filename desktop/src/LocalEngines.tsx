import {useEffect, useState} from 'react';
import {ChevronRight, Cpu, ExternalLink, RefreshCw} from 'lucide-react';
import {engineNames, type Engine, type EngineStatus, type RelayApi} from '../main/contracts';
import {Modal} from './Modal';

export function LocalEngines({api}:{api:RelayApi}) {
  const [open,setOpen] = useState(false);
  const [rows,setRows] = useState<EngineStatus[]>();
  const [scanning,setScanning] = useState(false);
  const [scanError,setScanError] = useState('');
  const [guideError,setGuideError] = useState('');
  async function refresh() {
    setScanning(true); setScanError('');
    try { setRows(await api.engines()); }
    catch (error) { setScanError(String(error)); }
    finally { setScanning(false); }
  }
  useEffect(() => { if (api) void refresh(); },[api]);
  async function guide(engine:Engine) {
    setGuideError('');
    try { await api.openGuide(engine); } catch (error) { setGuideError(String(error)); }
  }
  const found = rows?.filter(row=>row.path) ?? [];
  const missing = rows?.filter(row=>!row.path) ?? [];
  const summary = scanning ? '检测中…' : scanError ? '检测失败' : rows ? `已检测到 ${found.length} 个` : '未检测';
  return <div className="engine-footer">
    <button className="engine-entry" aria-haspopup="dialog" onClick={()=>{setGuideError('');setOpen(true);}}>
      <Cpu size={15}/>本机引擎<small>{summary}</small><ChevronRight size={13}/>
    </button>
    {open && <Modal label="本机引擎" onClose={()=>setOpen(false)}><section className="engine-manager">
      <h2>本机引擎</h2>
      <p className="engine-caption">检测本机安装的 CLI，不代表账号已登录。</p>
      <div className="engine-heading"><h3>已检测到{rows && ` · ${found.length}`}</h3>
        <button aria-label="刷新引擎" disabled={scanning} onClick={()=>void refresh()}><RefreshCw size={13} className={scanning?'spinning':''}/>{scanning?'检测中…':'刷新'}</button></div>
      {scanError && <p role="alert" className="detail-error">检测失败：{scanError}{rows && '（保留上次结果）'}</p>}
      {guideError && <p role="alert" className="detail-error">打开说明失败：{guideError}</p>}
      {found.map(row=><div className="engine-row" key={row.engine}>
        <i aria-hidden="true" className={row.error?'engine-dot warning':'engine-dot'}/>
        <div title={row.path}><strong>{engineNames[row.engine]}</strong>{row.version && <small>{row.version}</small>}
        {row.error && <p className="engine-warning">{row.error}</p>}</div>
        <button aria-label={`${engineNames[row.engine]} 使用说明`} title="使用说明" onClick={()=>void guide(row.engine)}><ExternalLink size={14}/></button>
      </div>)}
      {rows && !found.length && <p className="engine-empty">未检测到本机引擎。安装 CLI 后，点击刷新。</p>}
      {missing.length>0 && <details className="engine-more"><summary><ChevronRight size={15}/>其他可接入引擎 <small>{missing.length}</small></summary>
        {missing.map(({engine})=><div className="engine-row" key={engine}><div>{engineNames[engine]}</div>
          <button aria-label={`${engineNames[engine]} 安装说明`} onClick={()=>void guide(engine)}>安装说明<ExternalLink size={12}/></button></div>)}
      </details>}
    </section></Modal>}
  </div>;
}
