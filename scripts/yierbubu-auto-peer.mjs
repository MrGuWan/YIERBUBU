#!/usr/bin/env node
// YIERBUBU 自动动作模拟脚本
// 连上房间后，每隔一段时间（默认 1 秒）模拟对方发出一个动作，循环执行。
// 用法：node scripts/yierbubu-auto-peer.mjs <房间码> [后端地址] [间隔毫秒]
//   例：node scripts/yierbubu-auto-peer.mjs ABC234
//       node scripts/yierbubu-auto-peer.mjs ABC234 http://127.0.0.1:3030 800
// 建议让 Tauri 端先创建房间（建房者是布布），本脚本后加入（本脚本是一二）。

import readline from 'node:readline';

const args = process.argv.slice(2);
const room = (args[0] || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
const serverBase = (args[1] || 'http://127.0.0.1:3030').trim().replace(/\/+$/, '');
const intervalMs = Number.isFinite(Number(args[2])) && Number(args[2]) > 0 ? Number(args[2]) : 1000;
const peerId = `cli-auto-${process.pid}`;

if (room.length !== 6) {
  console.error('用法: node yierbubu-auto-peer.mjs <6位房间码> [后端地址] [间隔毫秒]');
  console.error('例:   node yierbubu-auto-peer.mjs ABC234');
  process.exit(1);
}

function wsUrl(base) {
  if (/^wss?:\/\//i.test(base)) return `${base}/ws`;
  const scheme = base.startsWith('https://') ? 'wss://' : 'ws://';
  return `${scheme}${base.replace(/^https?:\/\//i, '')}/ws`;
}

const url = `${wsUrl(serverBase)}?room=${encodeURIComponent(room)}&peer=${encodeURIComponent(peerId)}`;
console.log(`[连接] ${url}`);
console.log(`[房间] ${room}  [本机 peer] ${peerId}  [间隔] ${intervalMs}ms`);

// 动作序列：成对出现（按下/松开、开始/结束），末尾退场后回到入场，循环友好。
const ACTIONS = [
  { label: '入场',       action: { t: 'entrance' } },
  { label: '按 A',       action: { t: 'key', code: 'KeyA', down: true } },
  { label: '松 A',       action: { t: 'key', code: 'KeyA', down: false } },
  { label: '鼠标移动',   action: { t: 'mouse', dx: 36, dy: -18 } },
  { label: '鼠标移动',   action: { t: 'mouse', dx: -22, dy: 14 } },
  { label: '活动唤醒',   action: { t: 'activity' } },
  { label: '揉头开始',   action: { t: 'gesture', kind: 'headRub', active: true, x: 4, y: 2 } },
  { label: '揉头结束',   action: { t: 'gesture', kind: 'headRub', active: false, x: 0, y: 0 } },
  { label: '捏脸开始',   action: { t: 'gesture', kind: 'cheekPinch', active: true, x: -5, y: 3 } },
  { label: '捏脸结束',   action: { t: 'gesture', kind: 'cheekPinch', active: false, x: 0, y: 0 } },
  { label: '喝茶',       action: { t: 'idle', kind: 'tea' } },
  { label: '结束喝茶',   action: { t: 'idleEnd', kind: 'tea' } },
  { label: '伸懒腰',     action: { t: 'idle', kind: 'stretch' } },
  { label: '结束伸懒腰', action: { t: 'idleEnd', kind: 'stretch' } },
  { label: '钓鱼',       action: { t: 'idle', kind: 'fishing' } },
  { label: '结束钓鱼',   action: { t: 'idleEnd', kind: 'fishing' } },
  { label: '按 Z',       action: { t: 'key', code: 'KeyZ', down: true } },
  { label: '松 Z',       action: { t: 'key', code: 'KeyZ', down: false } },
  { label: '点键帽 M',   action: { t: 'keyTap', code: 'KeyM' } },
  { label: '重置',       action: { t: 'reset' } },
  { label: '切换角色',   action: { t: 'character', from: '一二', to: '布布' } },
  { label: '切回角色',   action: { t: 'character', from: '布布', to: '一二' } },
  { label: '退场',       action: { t: 'exit' } },
];

function stamp() {
  return new Date().toISOString().slice(11, 23);
}

const socket = new WebSocket(url);
let running = false;
let index = 0;
let timer = null;

socket.addEventListener('open', () => {
  console.log(`[${stamp()}] >>> WebSocket 已连接，开始每 ${intervalMs}ms 发一个动作`);
  running = true;
  loop();
});

socket.addEventListener('message', (event) => {
  const raw = typeof event.data === 'string' ? event.data : String(event.data);
  console.log(`[${stamp()}] <<< ${raw}`);
});

socket.addEventListener('error', () => {
  console.error(`[${stamp()}] >>> 连接错误，请确认后端已启动（npm run back:dev）`);
});

socket.addEventListener('close', (event) => {
  console.log(`[${stamp()}] >>> 连接关闭 code=${event.code}`);
  running = false;
  if (timer) clearTimeout(timer);
  rl.close();
  process.exit(0);
});

function loop() {
  if (!running || socket.readyState !== WebSocket.OPEN) return;
  const item = ACTIONS[index];
  index = (index + 1) % ACTIONS.length;
  const raw = JSON.stringify({ t: 'action', action: item.action });
  socket.send(raw);
  console.log(`[${stamp()}] >>> [${item.label}] ${raw}`);
  timer = setTimeout(loop, intervalMs);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '自动端> ' });
rl.on('line', (line) => {
  if (line.trim().toLowerCase() === 'quit') socket.close(1000, 'cli quit');
});
rl.prompt();
