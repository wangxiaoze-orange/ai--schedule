export const engineNames = {
  codex: 'Codex',
  claude: 'Claude Code',
  pi: 'Pi',
  hermes: 'Hermes Agent',
  qwen: 'Qwen Code',
  kimi: 'Kimi Code CLI',
  deepseek: 'DeepSeek Harness',
  cursor: 'Cursor',
  grok: 'Grok Build',
  opencode: 'OpenCode',
  gemini: 'Gemini CLI',
  copilot: 'GitHub Copilot CLI',
  antigravity: 'Antigravity',
} as const;
export type Engine = keyof typeof engineNames;
export const portraits = ['sage', 'biscuit', 'iris', 'peach', 'sun', 'sky', 'moss', 'rose'] as const;
export type Portrait = typeof portraits[number];

export type Agent = { id: string; name: string; role: string; engine: Engine; portrait: Portrait };
export type Project = { id: string; name: string; cwd: string; members: string[]; leader: string };
export type Message = {
  id: string; chat: string; time: number; kind: 'user' | 'agent' | 'handoff';
  text: string; from?: string; to?: string; run?: string;
};
export type Memory = { id: string; project: string; title: string; detail: string };
export type AccountState = 'ready' | 'login' | 'unknown';
export type EngineStatus = { engine: Engine; path?: string; version?: string; error?: string };
export type Capability = { group: 'Skill' | '插件' | 'MCP'; name: string; status: string };
export type EngineInspection = { account: AccountState; capabilities: Capability[]; notes?: string[] };
export type RunStatus = 'running' | 'completed' | 'cancelled' | 'failed' | 'interrupted';
export type Run = {
  id: string; chat: string; agent: string; status: RunStatus; request: string; progress?: string; error?: string; handoffEvidence?: string;
};
export type Approval = {
  id: string; chat: string; agent: string; title: string; detail: string;
  options: Array<{ id: string; label: string; reject?: boolean }>;
};
export type Snapshot = {
  agents: Agent[]; projects: Project[]; messages: Message[]; memories: Memory[];
  runs: Run[]; approvals: Approval[];
};
export type AgentInput = Omit<Agent, 'id'> & { id?: string };
export type ProjectInput = Omit<Project, 'id'> & { id?: string };
export type MemoryInput = Omit<Memory, 'id'> & { id?: string };
export type SendInput = { chat: string; text: string; target?: string; cwd?: string };
export type HandoffInput = { chat: string; source: string; target: string; text: string; evidence?: string };
export type PermissionRequest = Pick<Approval, 'title' | 'detail' | 'options'>;
export type RunContext = {
  engine: Engine; cwd: string; resume?: string; prompt: string; signal: AbortSignal;
  session: (id: string) => void;
  text: (text: string) => void;
  progress: (detail: string) => void;
  approve: (input: PermissionRequest, signal: AbortSignal) => Promise<string | undefined>;
};
export interface Adapter {
  run(context: RunContext): Promise<'completed' | 'cancelled'>;
  inspect(cwd: string, resume?: string): Promise<EngineInspection>;
}
export interface RelayApi {
  snapshot(): Promise<Snapshot>;
  subscribe(listener: (snapshot: Snapshot) => void): () => void;
  engines(): Promise<EngineStatus[]>;
  pickDirectory(): Promise<string | undefined>;
  saveAgent(input: AgentInput): Promise<Agent>;
  saveProject(input: ProjectInput): Promise<Project>;
  saveMemory(input: MemoryInput): Promise<Memory>;
  inspect(agent: string, chat: string, cwd?: string): Promise<EngineInspection>;
  send(input: SendInput): Promise<void>;
  handoff(input: HandoffInput): Promise<void>;
  cancel(chat: string): Promise<void>;
  decide(id: string, option: string): Promise<void>;
  resetSession(agent: string, chat: string, cwd?: string): Promise<void>;
  openGuide(engine: Engine): Promise<void>;
}
