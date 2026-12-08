import { DatabaseSync } from 'node:sqlite';
import type { Agent, Memory, Message, Project, Run, Snapshot } from './contracts.ts';

type Rows = {agents: Agent; projects: Project; messages: Message; memories: Memory; runs: Run};
type Table = keyof Rows;

export class Store {
  private db: DatabaseSync;

  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS entities (
        sequence INTEGER PRIMARY KEY,
        kind TEXT NOT NULL,
        id TEXT NOT NULL,
        payload TEXT NOT NULL,
        UNIQUE (kind, id)
      );
      CREATE TABLE IF NOT EXISTS sessions (
        chat TEXT NOT NULL,
        agent TEXT NOT NULL,
        cwd TEXT NOT NULL,
        session_id TEXT NOT NULL,
        PRIMARY KEY (chat, agent, cwd)
      );
    `);
    for (const run of this.list('runs')) {
      if (run.status === 'running') this.put('runs', { ...run, status: 'interrupted', progress: undefined });
    }
  }

  list<K extends Table>(table: K): Rows[K][] {
    return this.db.prepare('SELECT payload FROM entities WHERE kind = ? ORDER BY sequence').all(table)
      .map(row => JSON.parse(String(row.payload)) as Rows[K]);
  }

  get<K extends Table>(table: K, id: string): Rows[K] | undefined {
    const row = this.db.prepare('SELECT payload FROM entities WHERE kind = ? AND id = ?').get(table, id);
    return row && JSON.parse(String(row.payload)) as Rows[K];
  }

  put<K extends Table>(table: K, item: Rows[K]) {
    this.db.prepare(`
      INSERT INTO entities (kind, id, payload) VALUES (?, ?, ?)
      ON CONFLICT (kind, id) DO UPDATE SET payload = excluded.payload
    `).run(table, item.id, JSON.stringify(item));
  }

  transaction(work: () => void) {
    this.db.exec('BEGIN');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  session(chat: string, agent: string, cwd: string) {
    return this.db.prepare('SELECT session_id FROM sessions WHERE chat = ? AND agent = ? AND cwd = ?')
      .get(chat, agent, cwd)?.session_id as string | undefined;
  }

  setSession(chat: string, agent: string, cwd: string, id: string) {
    this.db.prepare(`
      INSERT INTO sessions VALUES (?, ?, ?, ?)
      ON CONFLICT (chat, agent, cwd) DO UPDATE SET session_id = excluded.session_id
    `).run(chat, agent, cwd, id);
  }

  resetSession(chat: string, agent: string, cwd: string) {
    this.db.prepare('DELETE FROM sessions WHERE chat = ? AND agent = ? AND cwd = ?').run(chat, agent, cwd);
  }

  snapshot(): Snapshot {
    return {
      agents: this.list('agents'), projects: this.list('projects'), messages: this.list('messages'),
      memories: this.list('memories'), runs: this.list('runs'), approvals: [],
    };
  }

  close() { this.db.close(); }
}
