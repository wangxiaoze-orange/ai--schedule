import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

type Id = number | string;
type Notification = { method: string; params: unknown };
type RpcRequest = Notification & { id: Id };
type RpcFrame = Partial<RpcRequest> & { result?: unknown; error?: { code: number; message: string } };

export class RpcError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export class Rpc {
  onNotification: (message: Notification) => void = () => {};
  onRequest: (message: RpcRequest) => Promise<unknown> = async () => {
    throw new RpcError(-32601, 'This client does not support the requested operation');
  };
  private child: ChildProcessWithoutNullStreams;
  private acp: boolean | 'pi';
  private id = 0;
  private pending = new Map<Id, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private failure?: Error;
  private rejectExit!: (error: Error) => void;
  private exited = new Promise<never>((_, reject) => { this.rejectExit = reject; });

  constructor(executable: string, args: string[], cwd: string, acp: boolean | 'pi') {
    this.acp = acp;
    this.child = spawn(executable, args, { cwd, shell: false, detached: process.platform !== 'win32' });
    this.child.stderr.resume();
    this.child.on('error', error => this.fail(error));
    this.child.stdin.on('error', error => this.fail(error));
    this.child.on('close', (code, signal) => {
      this.fail(new Error(`引擎进程已结束（${signal ?? code ?? '未知状态'}）。`));
    });
    void this.exited.catch(() => {});
    let buffer = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let boundary: number;
      while ((boundary = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, boundary).replace(/\r$/, '');
        buffer = buffer.slice(boundary + 1);
        this.read(line);
      }
    });
  }

  request<T>(method: string, params: unknown, timeout = 20000): Promise<T> {
    if (this.failure) return Promise.reject(this.failure);
    const id = this.acp === 'pi' ? String(++this.id) : ++this.id;
    return new Promise<T>((resolve, reject) => {
      const timer = timeout > 0 ? setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`引擎请求超时（${method}）。`));
      }, timeout) : undefined;
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value as T); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params?: unknown) {
    this.write({ method, params });
  }

  untilExit<T>(result: Promise<T>) {
    return Promise.race([result, this.exited]);
  }

  close() {
    this.fail(new Error('引擎连接已关闭。'));
    if (!this.child.pid || this.child.exitCode !== null || this.child.signalCode !== null) return;
    try {
      if (process.platform === 'win32') this.child.kill();
      else process.kill(-this.child.pid, 'SIGTERM');
    } catch {}
    const killTimer = setTimeout(() => {
      if (this.child.exitCode !== null || this.child.signalCode !== null) return;
      try {
        if (process.platform === 'win32') this.child.kill('SIGKILL');
        else process.kill(-this.child.pid!, 'SIGKILL');
      } catch {}
    }, 1500);
    killTimer.unref();
  }

  private write(frame: RpcFrame) {
    if (this.failure) return;
    const wire = this.acp === 'pi' ?
      {id: frame.id, type: frame.method, ...frame.params as object} :
      this.acp ? {jsonrpc: '2.0', ...frame} : frame;
    this.child.stdin.write(JSON.stringify(wire) + '\n');
  }

  private read(line: string) {
    if (this.failure) return;
    let frame: RpcFrame;
    try { frame = JSON.parse(line); } catch { return; }
    if (!frame || typeof frame !== 'object') return;
    if (this.acp === 'pi') {
      const record = frame as RpcFrame & {type: string; success?: boolean; data?: unknown; error?: any};
      if (record.type !== 'response') {
        this.onNotification({method: record.type, params: record});
        return;
      }
      frame = {id: record.id, result: record.data};
      if (!record.success) frame.error = {code: -32000, message: String(record.error)};
    }
    if (typeof frame.method === 'string') {
      const event = { method: frame.method, params: frame.params };
      if (frame.id === undefined) this.onNotification(event);
      else void this.reply({ ...event, id: frame.id });
      return;
    }
    if (frame.id === undefined) return;
    const callback = this.pending.get(frame.id);
    if (!callback) return;
    this.pending.delete(frame.id);
    if (frame.error) callback.reject(new RpcError(frame.error.code, frame.error.message));
    else callback.resolve(frame.result);
  }

  private async reply(request: RpcRequest) {
    try {
      const result = await this.onRequest(request);
      this.write({ id: request.id, result });
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32603;
      const message = error instanceof Error ? error.message : 'Client request failed';
      this.write({ id: request.id, error: {code, message} });
    }
  }

  private fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    this.rejectExit(error);
    for (const callback of this.pending.values()) callback.reject(error);
    this.pending.clear();
  }
}
