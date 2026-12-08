#!/usr/bin/env node
// YIERBUBU 双桌宠联机测试脚本
// 作用：模拟第二个客户端连进房间，打印所有收到的帧，并可手动发送各类动作。
// 用法：node scripts/yierbubu-peer.mjs <房间码> [后端地址]
//   例：node scripts/yierbubu-peer.mjs ABC234
//       node scripts/yierbubu-peer.mjs ABC234 http://127.0.0.1:3030
// 建议让 Tauri 端先创建房间（建房者是布布），脚本后加入（脚本是一二）。

import readline from 'node:readline';

const args = process.argv.slice(2);
const room = (args[0] || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
const serverBase = (args[1] || 'http://127.0.0.1:3030').trim().replace(/\/+$/, '');
const peerId = `cli-test-${process.pid}`;

if (room.length !== 6) {
  console.error('用法: node yierbubu-peer.mjs <6位房间码> [后端地址]');
  console.error('例:   node yierbubu-peer.mjs ABC234');
  process.exit(1);
}

function wsUrl(base) {
  if (/^wss?:\/\//i.test(base)) return `${base}/ws`;
  const scheme = base.startsWith('https://') ? 'wss://' : 'ws://';
  return `${scheme}${base.replace(/^https?:\/\//i, '')}/ws`;
}

const url = `${wsUrl(serverBase)}?room=${encodeURIComponent(room)}&peer=${encodeURIComponent(peerId)}`;
console.log(`[连接] ${url}`);
console.log(`[房间] ${room}  [本机 peer] ${peerId}`);

const socket = new WebSocket(url);
let selfRole = '';

function stamp() {
  return new Date().toISOString().slice(11, 23);
}

socket.addEventListener('open', () => {
  console.log(`[${stamp()}] >>> WebSocket 已连接`);
});

socket.addEventListener('message', (event) => {
  const raw = typeof event.data === 'string' ? event.data : String(event.data);
  let msg;
  try { msg = JSON.parse(raw); } catch { msg = raw; }
  if (msg && msg.t === 'welcome') selfRole = msg.role;
  console.log(`[${stamp()}] <<< ${raw}`);
  if (msg && msg.t === 'welcome') {
    console.log(`           本机角色=${msg.role}，对方角色=${msg.peerRole}（对方=${room} 中先加入者）`);
  }
  if (msg && msg.t === 'action') {
    console.log(`           ↑ 这是对方桌宠发来的动作（${msg.role}），Tauri 端应已同步显示`);
  }
});

socket.addEventListener('error', () => {
  console.error(`[${stamp()}] >>> 连接错误，请确认后端已启动（npm run back:dev）`);
});

socket.addEventListener('close', (event) => {
  console.log(`[${stamp()}] >>> 连接关闭 code=${event.code}`);
  rl.close();
  process.exit(0);
});

function send(message) {
  if (socket.readyState !== WebSocket.OPEN) {
    console.log('[发送失败] 未连接');
    return;
  }
  const raw = JSON.stringify(message);
  socket.send(raw);
  console.log(`[${stamp()}] >>> ${raw}`);
}

function sendAction(action) {
  send({ t: 'action', action });
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: '测试端> ',
});

function help() {
  console.log(`命令（本机角色=${selfRole || '等待 welcome'}）：
  key <code> down|up    发按键，如 key KeyA down / key Space up
  tap <code>            发一次点击式按键（keyTap）
  mouse <dx> <dy>       发鼠标位移，如 mouse 30 -12
  activity              发活动唤醒
  reset                 发重置（清空对方按压状态）
  gesture <kind> <active:true|false> <x> <y>
                        揉头/捏脸，kind=headRub|cheekPinch，x/y 为位移像素
  idle <kind>           触发待机，kind=tea|boba|stretch|whistle|makeup|nosePick|fishing|phone|sleep
  idleEnd <kind>        结束待机
  character <from> <to> 角色切换，如 character 一二 布布
  entrance              入场动画
  exit                  退场动画
  ping                  心跳，应收到 pong
  help                  显示本帮助
  quit                  断开并退出
提示：脚本每收到一帧都会原样打印。Tauri 端敲键盘/揉头时，这里应出现 action 帧。`);
}

console.log('输入 help 查看可用命令。');
rl.prompt();

rl.on('line', (line) => {
  const parts = line.trim().split(/\s+/).filter(Boolean);
  const cmd = (parts[0] || '').toLowerCase();
  const num = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
  switch (cmd) {
    case 'key':
      if (parts[1] && ['down', 'up'].includes(parts[2])) {
        sendAction({ t: 'key', code: parts[1], down: parts[2] === 'down' });
      } else console.log('用法: key <code> down|up');
      break;
    case 'tap':
      if (parts[1]) sendAction({ t: 'keyTap', code: parts[1] });
      else console.log('用法: tap <code>');
      break;
    case 'mouse':
      if (parts.length >= 3) sendAction({ t: 'mouse', dx: num(parts[1]), dy: num(parts[2]) });
      else console.log('用法: mouse <dx> <dy>');
      break;
    case 'activity':
      sendAction({ t: 'activity' });
      break;
    case 'reset':
      sendAction({ t: 'reset' });
      break;
    case 'gesture':
      if (['headRub', 'cheekPinch'].includes(parts[1])) {
        sendAction({ t: 'gesture', kind: parts[1], active: parts[2] !== 'false', x: num(parts[3]), y: num(parts[4]) });
      } else console.log('用法: gesture <headRub|cheekPinch> <true|false> <x> <y>');
      break;
    case 'idle':
      if (parts[1]) sendAction({ t: 'idle', kind: parts[1] });
      else console.log('用法: idle <kind>');
      break;
    case 'idleend':
      if (parts[1]) sendAction({ t: 'idleEnd', kind: parts[1] });
      else console.log('用法: idleEnd <kind>');
      break;
    case 'character':
      if (['一二', '布布'].includes(parts[1]) && ['一二', '布布'].includes(parts[2])) {
        sendAction({ t: 'character', from: parts[1], to: parts[2] });
      } else console.log('用法: character <一二|布布> <一二|布布>');
      break;
    case 'entrance':
      sendAction({ t: 'entrance' });
      break;
    case 'exit':
      sendAction({ t: 'exit' });
      break;
    case 'ping':
      send({ t: 'ping' });
      break;
    case 'help':
      help();
      break;
    case 'quit':
      socket.close(1000, 'cli quit');
      break;
    default:
      if (line.trim()) console.log(`未知命令: ${cmd}（输入 help 查看）`);
  }
  rl.prompt();
});
