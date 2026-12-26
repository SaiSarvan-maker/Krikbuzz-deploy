import net from 'node:net';
import tls from 'node:tls';

export function encodeCommand(args: string[]): Buffer {
  const chunks: Buffer[] = [Buffer.from(`*${args.length}\r\n`)];
  for (const arg of args) {
    const body = Buffer.from(arg);
    chunks.push(Buffer.from(`$${body.length}\r\n`), body, Buffer.from('\r\n'));
  }
  return Buffer.concat(chunks);
}

type Reply = string | number | null | Reply[];

export class RespParser {
  private buffer = Buffer.alloc(0);
  push(chunk: Buffer): Reply[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const out: Reply[] = [];
    while (this.buffer.length) {
      const parsed = parseAt(this.buffer, 0);
      if (!parsed) break;
      out.push(parsed.value);
      this.buffer = this.buffer.subarray(parsed.next);
    }
    return out;
  }
}

function parseAt(buffer: Buffer, offset: number): { value: Reply; next: number } | null {
  if (offset >= buffer.length) return null;
  const kind = String.fromCharCode(buffer[offset]);
  const lineEnd = buffer.indexOf('\r\n', offset);
  if (lineEnd < 0) return null;
  const line = buffer.subarray(offset + 1, lineEnd).toString();
  if (kind === '+' ) return { value: line, next: lineEnd + 2 };
  if (kind === '-') throw new Error(line);
  if (kind === ':') return { value: Number(line), next: lineEnd + 2 };
  if (kind === '$') {
    const length = Number(line);
    if (length < 0) return { value: null, next: lineEnd + 2 };
    const start = lineEnd + 2;
    if (buffer.length < start + length + 2) return null;
    return { value: buffer.subarray(start, start + length).toString(), next: start + length + 2 };
  }
  if (kind === '*') {
    const count = Number(line);
    if (count < 0) return { value: null, next: lineEnd + 2 };
    let cursor = lineEnd + 2;
    const items: Reply[] = [];
    for (let i = 0; i < count; i += 1) {
      const item = parseAt(buffer, cursor);
      if (!item) return null;
      items.push(item.value);
      cursor = item.next;
    }
    return { value: items, next: cursor };
  }
  throw new Error(`Unknown Redis reply ${kind}`);
}

export class RedisMegaphone {
  private commands: net.Socket | null = null;
  private sub: net.Socket | null = null;
  private queue: Array<(value: Reply) => void> = [];
  private failed = false;
  constructor(private readonly url: string, readonly origin: string,
    private readonly channel = 'krikbuzz:live') {}

  async start(onMessage: (payload: string) => void): Promise<boolean> {
    try {
      this.commands = await this.open(true);
      this.sub = await this.open(false);
      const parser = new RespParser();
      this.sub.on('data', (chunk) => {
        for (const reply of parser.push(chunk)) {
          if (Array.isArray(reply) && reply[0] === 'message' && typeof reply[2] === 'string') onMessage(reply[2]);
        }
      });
      this.sub.write(encodeCommand(['SUBSCRIBE', this.channel]));
      return true;
    } catch (error) {
      this.failed = true;
      console.error('Redis megaphone unavailable, staying on one scorebook process.', error instanceof Error ? error.message : error);
      this.quit();
      return false;
    }
  }

  publish(payload: string) {
    if (!this.commands || this.failed) return;
    void this.command(['PUBLISH', this.channel, payload]).catch(() => undefined);
  }

  async holdLeader(key: string): Promise<boolean> {
    if (!this.commands || this.failed) return true;
    try {
      const reply = await this.command(['SET', key, this.origin, 'PX', '4000', 'NX']);
      if (reply === 'OK') return true;
      const current = await this.command(['GET', key]);
      if (current === this.origin) {
        await this.command(['PEXPIRE', key, '4000']);
        return true;
      }
      return false;
    } catch {
      return true;
    }
  }

  private command(args: string[]): Promise<Reply> {
    return new Promise((resolve, reject) => {
      if (!this.commands) {
        reject(new Error('no redis'));
        return;
      }
      this.queue.push(resolve);
      this.commands.write(encodeCommand(args));
    });
  }

  private open(commands: boolean): Promise<net.Socket> {
    const parsed = new URL(this.url);
    if (!['redis:', 'rediss:'].includes(parsed.protocol)) return Promise.reject(new Error('Invalid Redis URL scheme'));
    return new Promise((resolve, reject) => {
      const options = { host: parsed.hostname, port: Number(parsed.port || 6379) };
      const socket = parsed.protocol === 'rediss:'
        ? tls.connect({ ...options, servername: parsed.hostname })
        : net.connect(options);
      const fail = (error: Error) => reject(error);
      socket.once('error', fail);
      socket.setTimeout(10000, () => socket.destroy(new Error('Redis connection timed out')));
      socket.once(parsed.protocol === 'rediss:' ? 'secureConnect' : 'connect', () => {
        socket.off('error', fail);
        const arm = () => {
          if (commands) {
            const parser = new RespParser();
            socket.on('data', (chunk) => {
              try {
                for (const reply of parser.push(chunk)) this.queue.shift()?.(reply);
              } catch (error) {
                console.error('Redis command error', error instanceof Error ? error.message : error);
              }
            });
          }
          socket.on('error', (error) => {
            this.failed = true;
            console.error('Redis dropped', error.message);
          });
          socket.setTimeout(0);
          resolve(socket);
        };
        const password = decodeURIComponent(parsed.password || '');
        if (!password) return arm();
        const parser = new RespParser();
        socket.write(encodeCommand(parsed.username ? ['AUTH', decodeURIComponent(parsed.username), password] : ['AUTH', password]));
        socket.on('data', (chunk) => {
          try {
            const replies = parser.push(chunk);
            if (replies.length) {
              socket.removeAllListeners('data');
              arm();
            }
          } catch (error) {
            socket.destroy();
            reject(error);
          }
        });
      });
    });
  }

  quit() {
    this.commands?.destroy();
    this.sub?.destroy();
    this.commands = null;
    this.sub = null;
  }
}
