import type { Character } from './bearScene';

export type RemoteAction =
  | { t: 'key'; code: string; down: boolean }
  | { t: 'mouse'; dx: number; dy: number }
  | { t: 'activity' }
  | { t: 'reset' }
  | { t: 'keyTap'; code: string }
  | { t: 'gesture'; kind: 'headRub' | 'cheekPinch'; active: boolean; x: number; y: number }
  | { t: 'idle'; kind: string }
  | { t: 'idleEnd'; kind: string }
  | { t: 'character'; from: Character; to: Character }
  | { t: 'entrance' }
  | { t: 'exit' };

export type ConnectionStatus = 'idle' | 'connecting' | 'waiting' | 'connected' | 'reconnecting' | 'error';

export interface RemoteConfig {
  serverUrl: string;
  room: string;
  peerId: string;
}

// 后端地址固定为中继服务器，设置界面只显示掩码，不允许修改。
// 部署时在此处填写自建中继服务器地址后重新打包。
export const defaultServerUrl = 'http://127.0.0.1:3030';

const storageKey = 'yierbubu.remote';
const heartbeatMs = 20_000;
const pongTimeoutMs = 65_000;
const mouseFlushMs = 32;

function newPeerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `peer-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

export function normalizeRoomCode(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function loadRemoteConfig(): RemoteConfig {
  let stored: Partial<RemoteConfig> = {};
  try {
    stored = JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Partial<RemoteConfig>;
  } catch {
    stored = {};
  }
  return {
    serverUrl: defaultServerUrl,
    room: typeof stored.room === 'string' ? normalizeRoomCode(stored.room) : '',
    peerId: typeof stored.peerId === 'string' && stored.peerId ? stored.peerId : newPeerId(),
  };
}

export function saveRemoteConfig(config: RemoteConfig): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      ...config,
      serverUrl: defaultServerUrl,
    }));
  } catch {
    // 隐私模式下 localStorage 可能不可写，连接依然可以在本次会话中使用。
  }
}

function websocketUrl(base: string): string {
  const trimmed = base.trim().replace(/\/+$/, '');
  if (/^wss?:\/\//i.test(trimmed)) return `${trimmed}/ws`;
  const scheme = trimmed.startsWith('https://') ? 'wss://' : 'ws://';
  return `${scheme}${trimmed.replace(/^https?:\/\//i, '')}/ws`;
}

interface WelcomeMessage {
  t: 'welcome';
  room: string;
  peer: string;
  role: Character;
  peerRole: Character;
}

interface PresenceMessage {
  t: 'presence';
  event: 'join' | 'leave';
  peer: string;
  role: Character;
}

export class RemoteSession {
  readonly config: RemoteConfig;
  private socket: WebSocket | null = null;
  private status: ConnectionStatus = 'idle';
  private detail = '';
  private role: Character | null = null;
  private peerRole: Character | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: number | undefined;
  private heartbeatTimer: number | undefined;
  private lastPongAt = 0;
  private mouseTimer: number | undefined;
  private mouseDelta = { dx: 0, dy: 0 };
  private closedByUser = false;
  private pendingRoom: string | null = null;

  onAction?: (action: RemoteAction, role: Character) => void;
  onStatus?: (status: ConnectionStatus, detail: string) => void;
  onPresence?: (event: 'join' | 'leave', role: Character) => void;
  onWelcome?: (role: Character, peerRole: Character) => void;

  constructor(config = loadRemoteConfig()) {
    this.config = config;
  }

  get currentStatus(): ConnectionStatus {
    return this.status;
  }

  get currentRole(): Character | null {
    return this.role;
  }

  get currentPeerRole(): Character | null {
    return this.peerRole;
  }

  get statusDetail(): string {
    return this.detail;
  }

  async createRoom(): Promise<string> {
    const base = this.config.serverUrl.trim().replace(/\/+$/, '');
    const response = await fetch(`${base}/rooms`, { method: 'POST' });
    if (!response.ok) throw new Error(`创建房间失败（${response.status}）`);
    const data = await response.json() as { room?: string };
    if (!data.room) throw new Error('服务器未返回房间码');
    this.config.room = normalizeRoomCode(data.room);
    saveRemoteConfig(this.config);
    return this.config.room;
  }

  connect(room = this.config.room): void {
    const code = normalizeRoomCode(room);
    if (code.length !== 6) {
      this.setStatus('error', '请输入 6 位房间码');
      return;
    }
    this.config.room = code;
    saveRemoteConfig(this.config);
    this.pendingRoom = code;
    this.closedByUser = false;
    this.reconnectAttempt = 0;
    this.open();
  }

  disconnect(): void {
    this.closedByUser = true;
    this.pendingRoom = null;
    this.clearTimers();
    this.socket?.close(1000, 'user left');
    this.socket = null;
    this.role = null;
    this.peerRole = null;
    this.setStatus('idle', '');
  }

  send(action: RemoteAction): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    if (action.t === 'mouse') {
      this.mouseDelta.dx += action.dx;
      this.mouseDelta.dy += action.dy;
      if (this.mouseTimer === undefined) {
        this.mouseTimer = window.setTimeout(() => this.flushMouse(), mouseFlushMs);
      }
      return;
    }
    this.post({ t: 'action', action });
  }

  private flushMouse(): void {
    this.mouseTimer = undefined;
    const { dx, dy } = this.mouseDelta;
    this.mouseDelta = { dx: 0, dy: 0 };
    if (dx === 0 && dy === 0) return;
    this.post({ t: 'action', action: { t: 'mouse', dx, dy } });
  }

  private post(message: unknown): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(JSON.stringify(message));
    } catch {
      this.setStatus('error', '发送消息失败');
    }
  }

  private open(): void {
    const room = this.pendingRoom;
    if (!room) return;
    this.clearTimers();
    this.setStatus(this.reconnectAttempt === 0 ? 'connecting' : 'reconnecting',
      `房间 ${room}`);
    const url = `${websocketUrl(this.config.serverUrl)}?room=${encodeURIComponent(room)}&peer=${encodeURIComponent(this.config.peerId)}`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.setStatus('error', '后端地址无效');
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.addEventListener('open', () => {
      this.reconnectAttempt = 0;
      this.lastPongAt = Date.now();
      this.heartbeatTimer = window.setInterval(() => {
        if (Date.now() - this.lastPongAt > pongTimeoutMs) {
          socket.close(4000, 'heartbeat timeout');
          return;
        }
        this.post({ t: 'ping' });
      }, heartbeatMs);
    });
    socket.addEventListener('message', (event) => this.handleMessage(event.data));
    socket.addEventListener('error', () => {
      this.setStatus('error', '连接后端失败');
    });
    socket.addEventListener('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.clearTimers();
      this.role = null;
      this.peerRole = null;
      if (this.closedByUser) return;
      this.scheduleReconnect();
    });
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    switch (message.t) {
      case 'welcome': {
        const welcome = message as unknown as WelcomeMessage;
        this.role = welcome.role;
        this.peerRole = welcome.peerRole;
        this.setStatus('connected', `${welcome.role} · 房间 ${welcome.room}`);
        this.onWelcome?.(welcome.role, welcome.peerRole);
        break;
      }
      case 'presence': {
        const presence = message as unknown as PresenceMessage;
        if (presence.event === 'join') {
          this.setStatus('connected', `${this.role ?? '桌宠'} · 对方已加入`);
        } else {
          this.role = null;
          this.peerRole = null;
          this.setStatus('waiting', '对方已离开，等待加入');
        }
        this.onPresence?.(presence.event, presence.role);
        break;
      }
      case 'action': {
        const role = message.role;
        const action = message.action;
        if ((role === '一二' || role === '布布') && action && typeof action === 'object') {
          this.onAction?.(action as RemoteAction, role);
        }
        break;
      }
      case 'pong':
        this.lastPongAt = Date.now();
        break;
      case 'error':
        this.setStatus('error', typeof message.message === 'string' ? message.message : '后端错误');
        break;
      default:
        break;
    }
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || !this.pendingRoom) return;
    const delay = Math.min(10_000, 1_000 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.setStatus('reconnecting', `${delay / 1000} 秒后重连`);
    this.reconnectTimer = window.setTimeout(() => this.open(), delay);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== undefined) window.clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer !== undefined) window.clearInterval(this.heartbeatTimer);
    if (this.mouseTimer !== undefined) window.clearTimeout(this.mouseTimer);
    this.reconnectTimer = undefined;
    this.heartbeatTimer = undefined;
    this.mouseTimer = undefined;
    this.mouseDelta = { dx: 0, dy: 0 };
  }

  private setStatus(status: ConnectionStatus, detail: string): void {
    if (this.status === status && this.detail === detail) return;
    this.status = status;
    this.detail = detail;
    this.onStatus?.(status, detail);
  }
}
