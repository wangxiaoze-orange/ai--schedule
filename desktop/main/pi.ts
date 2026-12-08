import {Rpc} from './rpc.ts';
import {launchCommand} from './engines.ts';
import type {Adapter, RunContext} from './contracts.ts';

function connect(cwd: string, resume?: string) {
  const launch = launchCommand('pi');
  if (!launch) throw new Error('未检测到 Pi CLI，请安装并完成模型配置。');
  const args = [...launch.args];
  if (resume) args.push('--session', resume);
  return new Rpc(launch.path, args, cwd, 'pi');
}

type State = {sessionFile?: string; sessionId?: string; model?: unknown};
type CommandList = {commands: Array<{name: string; source?: string}>};

export function piAdapter(): Adapter {
  return {
    async inspect(cwd) {
      const rpc = connect(cwd);
      try {
        const state = await rpc.request<State>('get_state', {});
        const commands = await rpc.request<CommandList>('get_commands', {});
        return {
          account: 'unknown',
          capabilities: commands.commands.filter(command => command.source === 'skill')
            .map(command => ({group:'Skill' as const, name:command.name, status:'当前目录可用'})),
          notes: [
            state.model ? '已加载 Pi 的本机模型配置，凭据有效性在任务中验证。' : 'Pi 尚未选定模型，请先在 CLI 中配置。',
            '工具执行遵循 Pi 自身和扩展的权限策略。扩展发出的确认与选项请求会显示在聊天中。',
          ],
        };
      } finally {rpc.close();}
    },
    async run(context: RunContext) {
      const rpc = connect(context.cwd, context.resume);
      let text = '';
      let current = '';
      let failure: string | undefined;
      let finish!: (status: 'completed' | 'cancelled') => void;
      let reject!: (error: Error) => void;
      const completion = new Promise<'completed'|'cancelled'>((resolve, fail) => {finish=resolve; reject=fail;});
      void completion.catch(() => {});
      const approvals = new AbortController();
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      const cancel = () => {
        void rpc.request('abort', {}).catch(() => {});
        killTimer ??= setTimeout(() => rpc.close(), 1500);
      };
      context.signal.addEventListener('abort', cancel, {once:true});
      const publish = () => context.text(text + current);
      const settle = (aborted: boolean) => {
        if (aborted || context.signal.aborted) finish('cancelled');
        else if (failure) reject(new Error(failure));
        else finish('completed');
      };
      rpc.onNotification = ({method, params}) => {
        const event = params as Record<string, any>;
        if (method === 'message_start' && event.message?.role === 'assistant') {
          current = '';
          failure = undefined;
        }
        if (method === 'message_update' && event.assistantMessageEvent?.type === 'text_delta') {
          current += event.assistantMessageEvent.delta;
          publish();
        }
        if (method === 'message_end' && event.message?.role === 'assistant') {
          current = event.message.content.filter((block: any) => block.type === 'text')
            .map((block: any) => block.text).join('\n');
          publish();
          text += current ? current + '\n\n' : '';
          current = '';
          if (event.message.stopReason === 'error') failure = event.message.errorMessage ?? 'Pi 模型调用失败';
        }
        if (method === 'tool_execution_start') context.progress(event.toolName ?? '正在执行工具');
        if (method === 'agent_settled') settle(event.aborted);
        // Older Pi releases only emitted agent_end, without retry metadata.
        if (method === 'agent_end' && event.willRetry === undefined) settle(false);
        if (method === 'extension_ui_request') {
          void respondToExtension(rpc, event, context, approvals.signal).catch(error => reject(error));
        }
      };
      try {
        context.signal.throwIfAborted();
        const initial = await rpc.request<State>('get_state', {});
        if (initial.sessionFile) context.session(initial.sessionFile);
        context.signal.throwIfAborted();
        const response = await rpc.request<{disposition?: string}>('prompt', {message: context.prompt}, 0);
        if (response?.disposition === 'handled') finish('completed');
        const status = await rpc.untilExit(completion);
        const final = await rpc.request<State>('get_state', {});
        if (final.sessionFile) context.session(final.sessionFile);
        return status;
      } finally {
        approvals.abort();
        clearTimeout(killTimer);
        context.signal.removeEventListener('abort', cancel);
        rpc.close();
      }
    },
  };
}

async function respondToExtension(rpc: Rpc, event: Record<string, any>, context: RunContext, lifetime: AbortSignal) {
  if (event.method === 'notify' || event.method === 'setStatus') {
    context.progress(String(event.message ?? event.text ?? ''));
    return;
  }
  if (['input', 'editor'].includes(event.method)) {
    rpc.notify('extension_ui_response', {id:event.id, cancelled:true});
    context.progress('此 Pi 扩展需要文本输入，请在 Pi CLI 中处理。');
    return;
  }
  if (!['confirm', 'select'].includes(event.method)) return;
  const options = event.method === 'confirm' ?
    [{id:'yes',label:'允许'},{id:'no',label:'拒绝',reject:true}] :
    event.options.map((label: string, index: number) => ({id:String(index),label}));
  const timeout = typeof event.timeout === 'number' && event.timeout >= 0 ?
    AbortSignal.timeout(event.timeout) : lifetime;
  const signal = AbortSignal.any([context.signal, lifetime, timeout]);
  const answer = await context.approve({
    title:event.title ?? 'Pi 扩展请求', detail:event.message ?? '', options,
  }, signal);
  if (answer === undefined) rpc.notify('extension_ui_response', {id:event.id,cancelled:true});
  else if (event.method === 'confirm') rpc.notify('extension_ui_response', {id:event.id,confirmed:answer === 'yes'});
  else rpc.notify('extension_ui_response', {id:event.id,value:event.options[Number(answer)]});
}
