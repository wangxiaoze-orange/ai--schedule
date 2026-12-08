import {query, type Options, type SDKUserMessage} from '@anthropic-ai/claude-agent-sdk';
import {executable} from './engines.ts';
import type {Adapter, Capability} from './contracts.ts';

export function claudeOptions(cwd: string): Options {
  const path = executable('claude');
  if (!path) throw new Error('未检测到 Claude Code CLI，请安装并完成配置。');
  return {
    cwd,
    pathToClaudeCodeExecutable: path,
    settingSources: ['user', 'project', 'local'],
    systemPrompt: {type:'preset', preset:'claude_code'},
    includePartialMessages: true,
  };
}

export function claudeAdapter(queryFn: typeof query = query): Adapter {
  return {
    async inspect(cwd) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);
      async function* idle(): AsyncGenerator<SDKUserMessage> {
        await new Promise<void>(resolve => {
          if (controller.signal.aborted) resolve();
          else controller.signal.addEventListener('abort', () => resolve(), {once:true});
        });
      }
      const connection = queryFn({prompt:idle(),options:{...claudeOptions(cwd),abortController:controller}});
      try {
        await connection.initializationResult();
        const servers = await connection.mcpServerStatus();
        const capabilities: Capability[] = servers.map(server => ({
          group:'MCP',name:server.name,status:server.status,
        }));
        const notes = ['读取本机 Claude Code 的用户、项目及本地配置。模型与凭据有效性在实际任务中验证。'];
        try {
          const result = await connection.reloadSkills();
          capabilities.push(...result.skills.map(skill => ({
            group:'Skill' as const,name:skill.name,status:'当前目录已加载',
          })));
        } catch {
          notes.push('当前 Claude Code 版本未返回独立 Skill 清单。');
        }
        return {account:'unknown', capabilities, notes};
      } finally {
        clearTimeout(timeout);
        controller.abort();
        connection.close();
      }
    },
    async run(context) {
      context.signal.throwIfAborted();
      const controller = new AbortController();
      const cancel = () => controller.abort();
      context.signal.addEventListener('abort',cancel,{once:true});
      const lifetime = new AbortController();
      const chunks = new Map<string,string>();
      let currentId = '';
      const publish = () => context.text([...chunks.values()].filter(Boolean).join('\n\n'));
      const connection = queryFn({
        prompt:context.prompt,
        options:{
          ...claudeOptions(context.cwd),
          resume:context.resume,
          abortController:controller,
          canUseTool:async (tool,input,options) => {
            const answer = await context.approve({
              title:'Claude Code · '+tool,
              detail:JSON.stringify(input,null,2),
              options:[{id:'allow',label:'允许本次'},{id:'deny',label:'拒绝',reject:true}],
            },AbortSignal.any([options.signal,context.signal,lifetime.signal]));
            return answer === 'allow' ?
              {behavior:'allow',updatedInput:input} :
              {behavior:'deny',message:'用户拒绝或取消了本次操作。'};
          },
        },
      });
      try {
        for await (const message of connection) {
          if ('session_id' in message && message.session_id) context.session(message.session_id);
          if (message.type === 'stream_event' && !message.parent_tool_use_id) {
            const event = message.event;
            if (event.type === 'message_start') currentId = event.message.id;
            if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
              chunks.set(currentId,(chunks.get(currentId) ?? '') + event.delta.text);
              publish();
            }
            if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
              context.progress(event.content_block.name);
            }
          }
          if (message.type === 'assistant' && !message.parent_tool_use_id) {
            chunks.set(message.message.id,message.message.content
              .filter(block => block.type === 'text').map(block => block.text).join('\n'));
            publish();
          }
          if (message.type === 'result') {
            if (context.signal.aborted) return 'cancelled';
            if (message.is_error) {
              throw new Error(message.subtype === 'success' ? message.result : message.errors.join('\n'));
            }
            if (!chunks.size && message.subtype === 'success') context.text(message.result);
            return 'completed';
          }
        }
        if (context.signal.aborted) return 'cancelled';
        throw new Error('Claude Code 连接结束，但未收到任务完成事件。');
      } catch (error) {
        if (context.signal.aborted) return 'cancelled';
        throw error;
      } finally {
        lifetime.abort();
        context.signal.removeEventListener('abort',cancel);
        connection.close();
      }
    },
  };
}
