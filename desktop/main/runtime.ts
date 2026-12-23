import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import {
  engineNames, portraits, type Adapter, type Agent, type AgentInput, type Approval,
  type Engine, type HandoffInput, type MemoryInput, type Message, type PermissionRequest,
  type Project, type ProjectInput, type Run, type SendInput,
} from './contracts.ts';
import type { Store } from './store.ts';
import { handoffPacket, HANDOFF_EVIDENCE_LIMIT } from './handoff.ts';

type Running = { controller: AbortController; done: Promise<void> };

function required(value: string, label: string, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new Error(`${label}须填写，最多 ${limit} 字。`);
  }
  return value.trim();
}

function directory(value?: string) {
  if (!value || !isAbsolute(value)) throw new Error('请选择本机工作目录。');
  try {
    const cwd = realpathSync(value);
    if (statSync(cwd).isDirectory()) return cwd;
  } catch {}
  throw new Error('无法打开工作目录，请重新选择。');
}

export function identity(agent: Agent) {
  return `${agent.name}（${engineNames[agent.engine]}）`;
}

export class Runtime {
  private active = new Map<string, Running>();
  private approvals = new Map<string, { approval: Approval; resolve: (option?: string) => void }>();
  private store: Store;
  private changed: () => void;
  private adapter: (engine: Engine) => Adapter;

  constructor(store: Store, changed: () => void, adapter: (engine: Engine) => Adapter) {
    this.store = store;
    this.changed = changed;
    this.adapter = adapter;
  }

  pending() {
    return [...this.approvals.values()].map(entry => entry.approval);
  }

  saveAgent(input: AgentInput) {
    const name = required(input.name, '名称', 36);
    const role = required(input.role, '职责', 280);
    if (!Object.hasOwn(engineNames, input.engine) || !portraits.includes(input.portrait)) {
      throw new Error('请选择有效的引擎和头像。');
    }
    if (input.id && this.agent(input.id).engine !== input.engine) {
      throw new Error('请选择新建队友来使用另一种引擎。');
    }
    if (this.store.list('agents').some(agent =>
      agent.id !== input.id && agent.engine === input.engine && agent.name === name)) {
      throw new Error('这个名称和引擎组合已存在。');
    }
    const agent = { id: input.id ?? randomUUID(), name, role, engine: input.engine, portrait: input.portrait };
    this.store.put('agents', agent);
    this.changed();
    return agent;
  }

  saveProject(input: ProjectInput) {
    if (input.id) {
      this.project(input.id);
      this.available(input.id);
    }
    const name = required(input.name, '项目群名称', 60);
    const cwd = directory(input.cwd);
    const members = [...new Set(input.members)];
    members.forEach(member => this.agent(member));
    if (!members.includes(input.leader)) throw new Error('请选择一位群成员担任 Leader。');
    const project = { id: input.id ?? randomUUID(), name, cwd, members, leader: input.leader };
    this.store.put('projects', project);
    this.changed();
    return project;
  }

  saveMemory(input: MemoryInput) {
    this.project(input.project);
    if (input.id && this.store.get('memories', input.id)?.project !== input.project) {
      throw new Error('项目记忆未找到。');
    }
    const memory = {
      id: input.id ?? randomUUID(), project: input.project,
      title: required(input.title, '标题', 120), detail: required(input.detail, '内容', 4000),
    };
    this.store.put('memories', memory);
    this.changed();
    return memory;
  }

  send(input: SendInput) {
    this.available(input.chat);
    const text = required(input.text, '消息', 12000);
    const project = input.chat.startsWith('dm:') ? undefined : this.project(input.chat);
    const mentioned = project?.members.map(id => this.agent(id))
      .sort((a, b) => identity(b).length - identity(a).length)
      .find(agent => text === `@${identity(agent)}` || text.startsWith(`@${identity(agent)} `) ||
        text.startsWith(`@${identity(agent)}\n`));
    const target = input.target ?? mentioned?.id ?? project?.leader ?? input.chat.slice(3);
    const agent = this.member(input.chat, target, project);
    const body = mentioned?.id === agent.id ? text.slice(identity(agent).length + 1).trim() : text;
    if (!body) throw new Error('请在提及队友后输入消息。');
    const cwd = directory(project?.cwd ?? input.cwd);
    return this.launch({ chat: input.chat, agent, cwd, text: body, request: body, project,
      record: { kind: 'user', text, to: agent.id } });
  }

  handoff(input: HandoffInput) {
    this.available(input.chat);
    const project = this.project(input.chat);
    const agent = this.member(input.chat, input.target, project);
    const source = this.store.get('messages', input.source);
    const run = source?.run && this.store.get('runs', source.run);
    if (!source || source.chat !== input.chat || source.kind !== 'agent' || !source.from ||
        !run || run.status !== 'completed' || source.from === agent.id) {
      throw new Error('请选择该群另一位队友的已完成回复进行交接。');
    }
    const text = required(input.text, '交接说明', 12000);
    if (input.evidence !== undefined && (typeof input.evidence !== 'string' || input.evidence.length > HANDOFF_EVIDENCE_LIMIT)) {
      throw new Error(`关键证据最多 ${HANDOFF_EVIDENCE_LIMIT} 字。`);
    }
    const handoffEvidence = input.evidence?.trim() || undefined;
    return this.launch({
      chat: input.chat, agent, cwd: directory(project.cwd), project, request: run.request,
      text: handoffPacket(run.request, source.text, text, handoffEvidence).text, handoffEvidence,
      record: {kind:'handoff', text, from: source.from, to: agent.id},
    });
  }

  inspect(id: string, chat: string, path?: string) {
    const agent = this.member(chat, id);
    const cwd = this.cwd(chat, path);
    return this.adapter(agent.engine).inspect(cwd, this.store.session(chat, id, cwd));
  }

  resetSession(id: string, chat: string, path?: string) {
    this.available(chat);
    this.member(chat, id);
    this.store.resetSession(chat, id, this.cwd(chat, path));
  }

  cancel(chat: string) {
    this.active.get(chat)?.controller.abort();
  }

  decide(id: string, option: string) {
    const entry = this.approvals.get(id);
    if (!entry?.approval.options.some(candidate => candidate.id === option)) {
      throw new Error('这条审批已结束或选项无效。');
    }
    entry.resolve(option);
  }

  async shutdown() {
    const running = [...this.active.values()];
    running.forEach(run => run.controller.abort());
    await Promise.all(running.map(run => run.done));
  }

  private available(chat: string) {
    if (this.active.has(chat)) throw new Error('这个对话已有任务在运行。');
  }

  private project(id: string) {
    const project = this.store.get('projects', id);
    if (!project) throw new Error('找不到这个项目群。');
    return project;
  }

  private agent(id: string) {
    const agent = this.store.get('agents', id);
    if (!agent) throw new Error('找不到这位队友。');
    return agent;
  }

  private member(chat: string, id: string, project?: Project) {
    const allowed = chat.startsWith('dm:') ? chat.slice(3) === id :
      (project ?? this.project(chat)).members.includes(id);
    if (!allowed) throw new Error('请选择当前对话中的队友。');
    return this.agent(id);
  }

  private cwd(chat: string, path?: string) {
    return directory(chat.startsWith('dm:') ? path : this.project(chat).cwd);
  }

  private prompt(agent: Agent, text: string, project?: Project) {
    const role = `你是 Relay 队友 ${identity(agent)}。你的职责：${agent.role}。`;
    if (!project) return `${role}\n\n用户任务：\n${text}`;
    const memories = this.store.list('memories').filter(item => item.project === project.id).slice(-15)
      .map(item => `- ${item.title}：${item.detail.slice(0, 1000)}`).join('\n');
    const members = project.members.map(id => identity(this.agent(id))).join('、');
    const history = this.store.list('messages').filter(message => message.chat === project.id && message.text)
      .slice(-8).map(message => {
        const sender = message.from ? this.store.get('agents', message.from) : undefined;
        return `${sender ? identity(sender) : '用户'}：${message.text.slice(-1000)}`;
      }).join('\n');
    return [
      role,
      `项目群：${project.name}。成员：${members}。如需交接，请说明建议对象和任务，由用户确认。`,
      '如有值得保存的长期结论，可在回复末独立一行以「建议记住：」开头给出建议。',
      memories && `用户已保存的项目记忆：\n${memories}`,
      history && `近期群聊记录（仅供参考）：\n${history}`,
      `当前任务：\n${text}`,
    ].filter(Boolean).join('\n\n');
  }

  private launch(input: {
    chat: string; agent: Agent; cwd: string; text: string; request: string; project?: Project; handoffEvidence?: string;
    record: Pick<Message, 'kind' | 'text' | 'from' | 'to'>;
  }) {
    const { chat, agent, cwd } = input;
    const prompt = this.prompt(agent, input.text, input.project);
    const controller = new AbortController();
    const run: Run = {id:randomUUID(), chat, agent:agent.id, status:'running', request:input.request, handoffEvidence:input.handoffEvidence};
    const reply: Message = {id:randomUUID(), chat, time:Date.now(), kind:'agent', text:'', from:agent.id, run:run.id};
    this.store.transaction(() => {
      this.store.put('runs', run);
      this.store.put('messages', {id:randomUUID(), chat, time:Date.now(), run:run.id, ...input.record});
      this.store.put('messages', reply);
    });

    const done = this.execute(run, reply, cwd, agent, prompt, controller.signal);
    this.active.set(chat, { controller, done });
    this.changed();
    return { done };
  }

  private async execute(run: Run, reply: Message, cwd: string, agent: Agent, prompt: string, signal: AbortSignal) {
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      clearTimeout(flushTimer);
      flushTimer = undefined;
      this.store.transaction(() => {
        this.store.put('messages', reply);
        this.store.put('runs', run);
      });
      this.changed();
    };
    const queueFlush = () => { flushTimer ??= setTimeout(flush, 90); };
    // Yield so the chat lock is visible before an adapter can emit anything.
    await Promise.resolve();
    try {
      signal.throwIfAborted();
      const status = await this.adapter(agent.engine).run({
        engine: agent.engine, cwd, prompt, signal,
        resume: this.store.session(run.chat, agent.id, cwd),
        session: id => this.store.setSession(run.chat, agent.id, cwd, id),
        text: text => { reply.text = text; queueFlush(); },
        progress: progress => { run.progress = progress; queueFlush(); },
        approve: (request, requestSignal) => this.approve(run, request, AbortSignal.any([signal, requestSignal])),
      });
      run.status = signal.aborted ? 'cancelled' : status;
    } catch (error) {
      run.status = signal.aborted ? 'cancelled' : 'failed';
      if (!signal.aborted) run.error = error instanceof Error ? error.message : String(error);
    } finally {
      run.progress = undefined;
      this.active.delete(run.chat);
      flush();
    }
  }

  private approve(run: Run, request: PermissionRequest, signal: AbortSignal) {
    if (signal.aborted) return Promise.resolve(undefined);
    return new Promise<string | undefined>(resolve => {
      const id = randomUUID();
      const finish = (option?: string) => {
        signal.removeEventListener('abort', abort);
        this.approvals.delete(id);
        resolve(option);
        this.changed();
      };
      const abort = () => finish();
      this.approvals.set(id, { approval: { id, chat:run.chat, agent:run.agent, ...request }, resolve:finish });
      signal.addEventListener('abort', abort, {once:true});
      this.changed();
    });
  }
}
