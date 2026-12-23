import { execFile } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { engineNames, type Engine, type EngineStatus } from './contracts.ts';

const exec = promisify(execFile);
type Launch = { command: string; args: string[] };
export const launches: Record<Engine, Launch[]> = {
  codex: [{command:'codex',args:['app-server']}],
  claude: [{command:'claude',args:[]}],
  pi: [{command:'pi',args:['--mode','rpc']}],
  deepseek: [{command:'dsh',args:['--profile','acp']}],
  hermes: [{command:'hermes',args:['acp']}, {command:'hermes-acp',args:[]}],
  qwen: [{command:'qwen',args:['--acp']}],
  kimi: [{command:'kimi',args:['acp']}],
  cursor: [{command:'cursor-agent',args:['acp']}, {command:'agent',args:['acp']}],
  grok: [{command:'grok',args:['agent','stdio']}, {command:'grok-build',args:['-p']}],
  opencode: [{command:'opencode',args:['acp']}],
  gemini: [{command:'gemini',args:['--experimental-acp']}],
  copilot: [{command:'copilot',args:['--acp','--stdio']}],
  antigravity: [{command:'agy',args:['acp']}],
};
export const guides: Record<Engine, string> = {
  codex: 'https://learn.chatgpt.com/docs/codex/features/codex-cli',
  claude: 'https://code.claude.com/docs/en/setup',
  pi: 'https://github.com/earendil-works/pi',
  deepseek: 'https://github.com/deepseek-ai/deepseek-harness',
  hermes: 'https://hermes-agent.nousresearch.com/docs/user-guide/features/acp/',
  qwen: 'https://qwenlm.github.io/qwen-code-docs/en/users/configuration/settings/',
  kimi: 'https://moonshotai.github.io/kimi-code/zh/guides/ides.html',
  cursor: 'https://cursor.com/docs/cli/overview',
  grok: 'https://x.ai/cli',
  opencode: 'https://opencode.ai/docs/cli/acp/',
  gemini: 'https://geminicli.com/docs/cli/cli-reference/',
  copilot: 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server',
  antigravity: 'https://antigravity.google/docs/ide/extensions/acp/',
};

function searchDirectories() {
  const home = homedir();
  return [ ...(process.env.PATH ?? '').split(delimiter), join(home, '.local/bin'),
    join(home, 'bin'), join(home, '.bun/bin'), join(home, '.opencode/bin'),
    join(home, '.cursor/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin' ];
}

export function launchCommand(engine: Engine, dirs = searchDirectories()): {path: string; args: string[]} | undefined {
  for (const candidate of launches[engine]) {
    for (const dir of dirs.filter(path => isAbsolute(path))) {
      const names = process.platform === 'win32' ? [`${candidate.command}.exe`, candidate.command] : [candidate.command];
      for (const name of names) {
        const path = join(dir, name);
        try {
          accessSync(path, constants.X_OK);
          if (!statSync(path).isFile()) continue;
          // Never execute a generic PATH program called "agent" to discover its identity.
          if (engine === 'cursor' && candidate.command === 'agent' &&
              !/\/(?:cursor-agent|cursor-agent\/versions\/[^/]+\/(?:agent|cursor-agent))$/.test(realpathSync(path))) continue;
          return {path, args: candidate.args};
        } catch {}
      }
    }
  }
}

export function executable(engine: Engine) {
  return launchCommand(engine)?.path;
}

export async function detectEngines(): Promise<EngineStatus[]> {
  return Promise.all((Object.keys(engineNames) as Engine[]).map(async engine => {
    const launch = launchCommand(engine);
    if (!launch) return { engine };
    const {path, args} = launch;
    const probe = {timeout:5000, maxBuffer:65536};
    if (engine === 'hermes') {
      try { await exec(path, [...args, '--check'], probe); }
      catch { return {engine, path, error:'已找到 Hermes，但 ACP 自检未通过。请检查 ACP 组件和本机配置。'}; }
    }
    try {
      const { stdout } = await exec(path, engine === 'hermes' ? [...args, '--version'] : ['--version'], probe);
      return { engine, path, version: stdout.trim().split('\n')[0] };
    } catch {
      return { engine, path, error: 'CLI 存在，但无法读取版本。' };
    }
  }));
}
