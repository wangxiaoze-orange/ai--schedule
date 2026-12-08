import { Rpc, RpcError } from './rpc.ts';
import { launchCommand } from './engines.ts';
import { engineNames } from './contracts.ts';
import { claudeAdapter } from './claude.ts';
import { piAdapter } from './pi.ts';
import type { Adapter, Engine, EngineInspection, RunContext } from './contracts.ts';

type Initialization = {agentCapabilities?: {loadSession?:boolean; sessionCapabilities?:{resume?:Record<string,unknown>}}};

export function adapter(engine: Engine): Adapter {
  if (engine === 'claude') return claudeAdapter();
  if (engine === 'pi') return piAdapter();
  function connect(cwd: string) {
    const launch = launchCommand(engine);
    if (!launch) throw new Error(`未检测到 ${engineNames[engine]} CLI，请安装并完成登录。`);
    return new Rpc(launch.path, launch.args, cwd, engine !== 'codex');
  }
  async function initialize(rpc: Rpc): Promise<Initialization> {
    if (engine === 'codex') {
      await rpc.request('initialize', {clientInfo:{name:'relay', title:'Relay', version:'0.1.0'}});
      rpc.notify('initialized');
      return {agentCapabilities:{loadSession:true}};
    }
    try {
      const result = await rpc.request<Initialization & {protocolVersion:number}>('initialize', {
        protocolVersion:1, clientInfo:{name:'relay',version:'0.1.0'}, clientCapabilities:{},
      });
      if (result?.protocolVersion !== 1) throw new Error('未返回支持的协议版本 1。');
      return result;
    } catch (error) {
      throw new Error(`${engineNames[engine]} ACP 握手失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return {
    async inspect(cwd): Promise<EngineInspection> {
      const rpc = connect(cwd);
      try {
        await initialize(rpc);
        if (engine !== 'codex') return {account:'unknown',capabilities:[],notes:['登录状态会在首次发送任务时验证。ACP 当前未提供统一 Skill 和插件清单。']};
        const [account, skills] = await Promise.all([
          rpc.request<{account:unknown; requiresOpenaiAuth:boolean}>('account/read',{refreshToken:false}),
          rpc.request<{data:Array<{skills:Array<{name:string;enabled:boolean;scope:string;pluginId?:string}>}>}>('skills/list',{cwds:[cwd],forceReload:true}),
        ]);
        return {account: account.account || !account.requiresOpenaiAuth ? 'ready':'login',
          capabilities:skills.data.flatMap(row => row.skills.map(skill => ({
            group:'Skill' as const,name:skill.name,status:`${skill.enabled ? '可用' : '停用'} · ${skill.scope}`,
          }))),notes:['Skill 清单按当前目录查询。插件与 MCP 的会话状态将在后续版本补充。']};
      } finally {rpc.close();}
    },
    async run(context: RunContext) {
      const rpc = connect(context.cwd);
      let session = '';
      let turn = '';
      let text = '';
      let complete!: (status:'completed'|'cancelled') => void;
      let fail!: (error:Error) => void;
      const completion = new Promise<'completed'|'cancelled'>((resolve,reject) => {complete=resolve;fail=reject;});
      void completion.catch(() => {});
      const pendingApprovals = new Map<string,AbortController>();
      let cancelTimer: ReturnType<typeof setTimeout> | undefined;
      const cancel = () => {
        if (session) {
          if (engine === 'codex' && turn) void rpc.request('turn/interrupt',{threadId:session,turnId:turn}).catch(() => {});
          if (engine !== 'codex') rpc.notify('session/cancel',{sessionId:session});
        }
        cancelTimer = setTimeout(() => rpc.close(),1500);
      };
      context.signal.addEventListener('abort',cancel,{once:true});
      rpc.onRequest = async request => {
        const params = request.params as Record<string,any>;
        const controller = new AbortController();
        pendingApprovals.set(String(request.id),controller);
        try {
          if (request.method === 'session/request_permission') {
            const options = params.options.map((option:any) => ({
              id:option.optionId,label:option.name,reject:option.kind.startsWith('reject'),
            }));
            const answer = await context.approve({title:params.toolCall?.title ?? '工具操作审批',
              detail:JSON.stringify(params.toolCall?.rawInput ?? {},null,2),options},controller.signal);
            return {outcome:answer ? {outcome:'selected',optionId:answer} : {outcome:'cancelled'}};
          }
          if (['item/commandExecution/requestApproval','item/fileChange/requestApproval'].includes(request.method)) {
            const answer = await context.approve({title:'工具操作审批',
              detail:[params.command,params.reason,params.cwd,params.grantRoot].filter(Boolean).join('\n'),
              options:[{id:'accept',label:'允许本次'},{id:'decline',label:'拒绝',reject:true}]},controller.signal);
            return {decision:answer ?? 'cancel'};
          }
          if (request.method === 'item/permissions/requestApproval') return {permissions:{},scope:'turn'};
          throw new RpcError(-32601,'Relay 尚未支持此交互，请在 CLI 中处理后重试。');
        } finally {pendingApprovals.delete(String(request.id));}
      };
      const chunks = new Map<string,string>();
      rpc.onNotification = event => {
        const p = event.params as Record<string,any>;
        if (event.method === 'serverRequest/resolved') pendingApprovals.get(String(p.requestId))?.abort();
        if (event.method === 'turn/started') turn = p.turn.id;
        if (event.method === 'item/agentMessage/delta') {
          chunks.set(p.itemId,(chunks.get(p.itemId) ?? '') + p.delta);
          context.text([...chunks.values()].join('\n\n'));
        }
        if (event.method === 'item/completed' && p.item?.type === 'agentMessage') {
          chunks.set(p.item.id,p.item.text);
          context.text([...chunks.values()].join('\n\n'));
        }
        if (event.method === 'item/started') context.progress(p.item?.type ?? '正在处理');
        if (event.method === 'turn/completed') {
          pendingApprovals.forEach(controller => controller.abort());
          if (p.turn.status === 'failed') fail(new Error(p.turn.error?.message ?? '引擎任务失败'));
          else complete(p.turn.status === 'interrupted' ? 'cancelled':'completed');
        }
        if (event.method === 'session/update' && session && p.sessionId === session) {
          const update = p.update;
          if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
            text += update.content.text;
            context.text(text);
          }
          if (update.sessionUpdate === 'tool_call') context.progress(update.title);
        }
      };
      try {
        const initialized = await initialize(rpc);
        context.signal.throwIfAborted();
        if (engine === 'codex') {
          const settings = {cwd:context.cwd,approvalPolicy:'on-request',approvalsReviewer:'user',sandbox:'workspace-write'};
          const result = await rpc.request<{thread:{id:string}}>(context.resume ? 'thread/resume':'thread/start',
            context.resume ? {...settings,threadId:context.resume} : settings);
          session = result.thread.id;
          context.session(session);
          context.signal.throwIfAborted();
          const started = await rpc.request<{turn:{id:string}}>('turn/start',{
            threadId:session,input:[{type:'text',text:context.prompt,text_elements:[]}],
          });
          turn = started.turn.id;
          if (context.signal.aborted) cancel();
          return await rpc.untilExit(completion);
        }
        if (context.resume) {
          const capabilities = initialized.agentCapabilities;
          const resumeMethod = capabilities?.sessionCapabilities?.resume ? 'session/resume' :
            capabilities?.loadSession ? 'session/load' : undefined;
          if (!resumeMethod) throw new Error('此引擎不支持恢复旧会话，请点击重新开始会话。');
          await rpc.request(resumeMethod,{sessionId:context.resume,cwd:context.cwd,mcpServers:[]});
          session = context.resume;
        } else {
          const result = await rpc.request<{sessionId:string}>('session/new',{cwd:context.cwd,mcpServers:[]});
          session = result.sessionId;
        }
        context.session(session);
        context.signal.throwIfAborted();
        const result = await rpc.request<{stopReason:string}>('session/prompt',{
          sessionId:session,prompt:[{type:'text',text:context.prompt}],
        },0);
        return result.stopReason === 'cancelled' ? 'cancelled':'completed';
      } finally {
        clearTimeout(cancelTimer);
        context.signal.removeEventListener('abort',cancel);
        pendingApprovals.forEach(controller => controller.abort());
        rpc.close();
      }
    },
  };
}
