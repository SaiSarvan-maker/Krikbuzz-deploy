import type { WebSocket } from 'ws';
import type { BallRecord } from './engine.js';

export type LiveSocket = {
  ws: WebSocket;
  matchId: string;
  lastSent: number;
  replaying: boolean;
  queue: BallRecord[];
  sourceQueue?: Array<{type:'source-ball';seq:number}>;
};

type Gap = (matchId: string, afterSeq: number, beforeSeq: number) => Promise<BallRecord[]>;

export class Hub {
  private rooms = new Map<string, Set<LiveSocket>>();
  constructor(private readonly gap: Gap, private readonly publishRemote: (message: unknown) => void,
    private readonly observe?: (id:string,message:unknown)=>void) {}

  add(socket: LiveSocket) {
    let room = this.rooms.get(socket.matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(socket.matchId, room);
    }
    room.add(socket);
  }

  remove(socket: LiveSocket) {
    this.rooms.get(socket.matchId)?.delete(socket);
  }

  /** Local listeners first, then the megaphone. Remote copies are marked so we do not echo them. */
  emit(matchId: string, message: unknown, remote = true) {
    this.fanout(matchId, message);
    if(remote)this.observe?.(matchId,message);
    if (remote) this.publishRemote({ origin: process.env.KRIKBUZZ_ORIGIN, matchId, message });
  }

  fromRemote(payload: string) {
    try {
      const wrapped = JSON.parse(payload) as { origin?: string; matchId?: string; message?: unknown };
      if (!wrapped.matchId || wrapped.origin === process.env.KRIKBUZZ_ORIGIN) return;
      this.fanout(wrapped.matchId, wrapped.message);
    } catch {
      /* ignore a bad megaphone frame */
    }
  }

  private fanout(matchId: string, message: unknown) {
    const room = this.rooms.get(matchId);
    if (!room) return;
    for (const socket of room) {
      if (isSourceBall(message)) {
        if (socket.replaying) (socket.sourceQueue??=[]).push(message);
        else this.writeSource(socket,message);
      }
      else if (isBall(message)) this.deliverBall(socket, message);
      else sendRaw(socket.ws, message);
    }
  }

  deliverBall(socket: LiveSocket, ball: BallRecord) {
    if (socket.replaying) {
      socket.queue.push(ball);
      return;
    }
    this.writeBall(socket, ball);
  }

  finishReplay(socket: LiveSocket) {
    socket.replaying = false;
    const pending = socket.queue.splice(0);
    for (const ball of pending.sort((a, b) => a.seq - b.seq)) this.writeBall(socket, ball);
    for (const ball of (socket.sourceQueue??[]).sort((a,b)=>a.seq-b.seq)) this.writeSource(socket,ball);
    socket.sourceQueue=[];
  }
  private writeSource(socket:LiveSocket, ball:{type:'source-ball';seq:number}) {
    if (ball.seq<=socket.lastSent) return;
    if (ball.seq!==socket.lastSent+1) { socket.ws.close(4001,'catch-up'); return; }
    sendRaw(socket.ws,ball);
    socket.lastSent=ball.seq;
  }

  /**
   * A ball is written only after every earlier seq for this socket has gone out.
   * The hole is filled from the scorebook, never from memory, so a missed write
   * still arrives in order.
   */
  private writeBall(socket: LiveSocket, ball: BallRecord) {
    if (ball.seq <= socket.lastSent) return;
    if (ball.seq > socket.lastSent + 1) {
      socket.replaying = true;
      void this.recover(socket,ball);
      return;
    }
    sendRaw(socket.ws, ball);
    socket.lastSent = ball.seq;
  }
  private async recover(socket: LiveSocket, ball: BallRecord) {
    try {
      for (const missed of await this.gap(socket.matchId, socket.lastSent, ball.seq)) {
        if (missed.seq > socket.lastSent && missed.seq < ball.seq) {
          sendRaw(socket.ws, missed);
          socket.lastSent = missed.seq;
        }
      }
      if (ball.seq > socket.lastSent) {
        sendRaw(socket.ws, ball);
        socket.lastSent = ball.seq;
      }
      this.finishReplay(socket);
    } catch { socket.ws.close(4001,'catch-up'); }
  }
}

function isBall(message: unknown): message is BallRecord {
  return Boolean(message && typeof message === 'object' && (message as { type?: string }).type === 'ball');
}
function isSourceBall(message:unknown): message is {type:'source-ball';seq:number} {
  return Boolean(message && typeof message==='object' && (message as {type?:string}).type==='source-ball');
}

export function sendRaw(ws: WebSocket, message: unknown) {
  if (ws.readyState !== ws.OPEN) return;
  if (ws.bufferedAmount > 1_000_000) {
    ws.close(4001, 'catch-up');
    return;
  }
  ws.send(JSON.stringify(isSourceBall(message) ? wireSourceBall(message) : message));
}

export function wireSourceBall<T extends {type:'source-ball'}>(ball:T) {
  return {...ball,type:'ball' as const,source:'live' as const};
}
