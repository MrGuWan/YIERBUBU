import {
  drawBearScene, drawSceneChair, drawWorkstation,
  type Character, type HeadHitArea, type HeadRubMotion, type PawMotion, type Workstation,
} from './bearScene';
import { drawCheekPinchFrame, type CheekPinchMotion } from './cheekPinch';
import { characterSwitchMs, drawCharacterSwitch } from './characterSwitch';
import { smoothStep } from './drawUtils';
import { drawEntrance, entranceMs } from './entrance';
import { drawExit, exitMs } from './exit';
import { drawFishingFrame, fishingEntryFrame, fishingFrameMs } from './fishing';
import { fishingChairMotion, fishingEnterMs, fishingHandoff } from './fishingChairMotion';
import {
  deskIdleEnterMs, deskIdleExitPoseAt, deskIdlePoseAt,
  type DeskIdlePose, type IdleKind,
} from './idleActions';
import { keyForCode, keyPoint, keyPosition, type Facing, type KeyPlacement } from './keyboard';
import { drawMakeupFrame } from './makeup';
import { mouseGripPoint, mouseHome, type MousePosition } from './mouse';
import type { RemoteAction } from './remote';
import { drawStretchFrame } from './stretch';
import { stretchChairMotion, stretchPoseAt } from './stretchMotion';

type DeskIdleKind = DeskIdlePose['kind'];

const rapidKeyGapMs = 300;
const sweatDelayMs = 3_000;
const sweatFadeMs = 240;
const mouseIdleDelayMs = 350;
const keyDecayMs = 220;
const idleExitMs = 900;
const fishingEntryOffsetMs = 62;
const fishingCycleStartMs = fishingEnterMs * fishingHandoff;
const miniScale = 0.38;
const miniMargin = 12;

interface KeyHold {
  down: boolean;
  at: number;
  until?: number;
}

export interface RemotePetSnapshot {
  role: Character;
  connected: boolean;
  character: Character;
  devicesFacePet: boolean;
  reducedMotion: boolean;
  keys: Array<[string, { down: boolean; atAgo: number; untilAgo?: number }]>;
  mouse: MousePosition;
  mouseAgo: number | null;
  gazeCode: string | null;
  headRub: HeadRubMotion;
  cheekPinch: CheekPinchMotion;
  sweat: { startedAgo: number; lastPressAgo: number } | null;
  idle: { kind: IdleKind; startedAgo: number } | null;
  idleExit: {
    kind: IdleKind;
    atAgo: number;
    from: DeskIdlePose | null;
    elapsedMs: number;
  } | null;
  characterSwitch: { to: Character; startedAgo: number } | null;
  entranceAgo: number | null;
  exitAgo: number | null;
}

export interface RemotePetState {
  role: Character;
  connected: boolean;
  character: Character;
  devicesFacePet: boolean;
  reducedMotion: boolean;
  keys: Map<string, KeyHold>;
  mouse: MousePosition;
  mouseAt: number;
  gazeCode: string | null;
  headRub: HeadRubMotion;
  cheekPinch: CheekPinchMotion;
  sweat: { startedAt: number; lastPressAt: number } | null;
  idle: { kind: IdleKind; startedAt: number } | null;
  idleExit: { kind: IdleKind; at: number; from: DeskIdlePose | null; elapsedMs: number } | null;
  characterSwitch: { to: Character; startedAt: number } | null;
  entranceAt: number | null;
  exitAt: number | null;
}

export function createRemotePetState(
  role: Character, devicesFacePet: boolean, reducedMotion: boolean,
): RemotePetState {
  return {
    role,
    connected: false,
    character: role,
    devicesFacePet,
    reducedMotion,
    keys: new Map(),
    mouse: { ...mouseHome },
    mouseAt: -Infinity,
    gazeCode: null,
    headRub: { x: 0, y: 0, amount: 0 },
    cheekPinch: { x: 0, y: 0, amount: 0, returning: false },
    sweat: null,
    idle: null,
    idleExit: null,
    characterSwitch: null,
    entranceAt: reducedMotion ? null : performance.now(),
    exitAt: null,
  };
}

export function snapshotRemotePet(state: RemotePetState): RemotePetSnapshot {
  const now = performance.now();
  const ago = (at: number): number | null => (Number.isFinite(at) ? Math.max(0, now - at) : null);
  return {
    role: state.role,
    connected: state.connected,
    character: state.character,
    devicesFacePet: state.devicesFacePet,
    reducedMotion: state.reducedMotion,
    keys: Array.from(state.keys, ([code, hold]) => [
      code,
      {
        down: hold.down,
        atAgo: ago(hold.at) ?? 0,
        ...(hold.until === undefined ? {} : { untilAgo: Math.max(0, hold.until - now) }),
      },
    ]),
    mouse: { ...state.mouse },
    mouseAgo: ago(state.mouseAt),
    gazeCode: state.gazeCode,
    headRub: { ...state.headRub },
    cheekPinch: { ...state.cheekPinch },
    sweat: state.sweat
      ? {
        startedAgo: Math.max(0, now - state.sweat.startedAt),
        lastPressAgo: Math.max(0, now - state.sweat.lastPressAt),
      }
      : null,
    idle: state.idle
      ? { kind: state.idle.kind, startedAgo: Math.max(0, now - state.idle.startedAt) }
      : null,
    idleExit: state.idleExit
      ? {
        kind: state.idleExit.kind,
        atAgo: Math.max(0, now - state.idleExit.at),
        from: state.idleExit.from,
        elapsedMs: state.idleExit.elapsedMs,
      }
      : null,
    characterSwitch: state.characterSwitch
      ? {
        to: state.characterSwitch.to,
        startedAgo: Math.max(0, now - state.characterSwitch.startedAt),
      }
      : null,
    entranceAgo: ago(state.entranceAt ?? -Infinity),
    exitAgo: ago(state.exitAt ?? -Infinity),
  };
}

export function restoreRemotePet(state: RemotePetState, snapshot: RemotePetSnapshot): void {
  const now = performance.now();
  const at = (ago: number | null | undefined): number => (
    ago === null || ago === undefined || !Number.isFinite(ago) ? -Infinity : now - ago
  );
  state.role = snapshot.role;
  state.connected = snapshot.connected;
  state.character = snapshot.character;
  state.devicesFacePet = snapshot.devicesFacePet;
  state.reducedMotion = snapshot.reducedMotion;
  state.keys = new Map(snapshot.keys.map(([code, hold]) => [
    code,
    {
      down: hold.down,
      at: at(hold.atAgo),
      ...(hold.untilAgo === undefined ? {} : { until: now + hold.untilAgo }),
    },
  ]));
  state.mouse = { ...snapshot.mouse };
  state.mouseAt = at(snapshot.mouseAgo);
  state.gazeCode = snapshot.gazeCode;
  state.headRub = { ...snapshot.headRub };
  state.cheekPinch = { ...snapshot.cheekPinch };
  state.sweat = snapshot.sweat
    ? {
      startedAt: now - snapshot.sweat.startedAgo,
      lastPressAt: now - snapshot.sweat.lastPressAgo,
    }
    : null;
  state.idle = snapshot.idle
    ? { kind: snapshot.idle.kind, startedAt: now - snapshot.idle.startedAgo }
    : null;
  state.idleExit = snapshot.idleExit
    ? {
      kind: snapshot.idleExit.kind,
      at: now - snapshot.idleExit.atAgo,
      from: snapshot.idleExit.from,
      elapsedMs: snapshot.idleExit.elapsedMs,
    }
    : null;
  state.characterSwitch = snapshot.characterSwitch
    ? { to: snapshot.characterSwitch.to, startedAt: now - snapshot.characterSwitch.startedAgo }
    : null;
  state.entranceAt = snapshot.entranceAgo === null ? null : now - snapshot.entranceAgo;
  state.exitAt = snapshot.exitAgo === null ? null : now - snapshot.exitAgo;
}

export function resetRemotePet(state: RemotePetState): void {
  state.keys.clear();
  state.mouse = { ...mouseHome };
  state.mouseAt = -Infinity;
  state.gazeCode = null;
  state.headRub = { x: 0, y: 0, amount: 0 };
  state.cheekPinch = { x: 0, y: 0, amount: 0, returning: false };
  state.sweat = null;
  state.idle = null;
  state.idleExit = null;
  state.characterSwitch = null;
  state.entranceAt = null;
  state.exitAt = null;
  state.character = state.role;
}

function recordRemoteKeyPress(state: RemotePetState, now: number): void {
  if (state.sweat && now - state.sweat.lastPressAt > rapidKeyGapMs + sweatFadeMs) {
    state.sweat = null;
  }
  if (!state.sweat || now - state.sweat.lastPressAt > rapidKeyGapMs) {
    state.sweat = { startedAt: now, lastPressAt: now };
    return;
  }
  const sweat = state.sweat;
  sweat.lastPressAt = now;
  if (now - sweat.startedAt > sweatDelayMs) sweat.startedAt = now;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function applyRemoteAction(
  state: RemotePetState, action: RemoteAction, now = performance.now(),
): void {
  switch (action.t) {
    case 'key': {
      state.keys.set(action.code, { down: action.down, at: now });
      if (action.down) {
        state.gazeCode = action.code;
        recordRemoteKeyPress(state, now);
      }
      clearRemoteIdle(state, now);
      break;
    }
    case 'keyTap': {
      state.keys.set(action.code, { down: true, at: now, until: now + 140 });
      state.gazeCode = action.code;
      recordRemoteKeyPress(state, now);
      clearRemoteIdle(state, now);
      break;
    }
    case 'mouse': {
      state.mouse.x = clamp(state.mouse.x + action.dx * 0.18, mouseHome.x - 10, mouseHome.x + 10);
      state.mouse.y = clamp(state.mouse.y + action.dy * 0.18, mouseHome.y - 12, mouseHome.y + 12);
      state.mouseAt = now;
      clearRemoteIdle(state, now);
      break;
    }
    case 'activity':
      clearRemoteIdle(state, now);
      break;
    case 'reset':
      resetRemotePet(state);
      break;
    case 'gesture': {
      const target = action.kind === 'headRub' ? state.headRub : state.cheekPinch;
      target.x = clamp(action.x, -78, 78);
      target.y = clamp(action.y, -78, 78);
      target.amount = action.active ? 1 : 0;
      if ('returning' in target) target.returning = !action.active;
      clearRemoteIdle(state, now);
      break;
    }
    case 'idle':
      state.idle = { kind: action.kind as IdleKind, startedAt: now };
      state.idleExit = null;
      break;
    case 'idleEnd':
      clearRemoteIdle(state, now);
      break;
    case 'character':
      state.characterSwitch = { to: action.to, startedAt: now };
      break;
    case 'entrance':
      state.entranceAt = now;
      state.exitAt = null;
      break;
    case 'exit':
      state.exitAt = now;
      break;
    default:
      break;
  }
}

function clearRemoteIdle(state: RemotePetState, now: number): void {
  if (!state.idle) return;
  const kind = state.idle.kind;
  const elapsedMs = now - state.idle.startedAt;
  const pose = kind === 'fishing' || kind === 'sleep'
    ? null
    : deskIdlePoseAt(kind as DeskIdleKind, elapsedMs, state.reducedMotion, state.character);
  state.idleExit = { kind, at: now, from: pose, elapsedMs };
  state.idle = null;
}

export function updateRemotePet(state: RemotePetState, now: number): boolean {
  if (state.characterSwitch && now - state.characterSwitch.startedAt >= characterSwitchMs) {
    state.character = state.characterSwitch.to;
    state.characterSwitch = null;
  }
  if (state.idleExit && now - state.idleExit.at >= idleExitMs) {
    state.idleExit = null;
  }
  if (state.entranceAt !== null && now - state.entranceAt >= entranceMs) state.entranceAt = null;
  if (state.sweat && now - state.sweat.lastPressAt > rapidKeyGapMs + sweatFadeMs) {
    state.sweat = null;
  }
  for (const [code, hold] of state.keys) {
    if (hold.until !== undefined && now >= hold.until) state.keys.delete(code);
  }
  return remotePetBusy(state, now);
}

export function remotePetBusy(state: RemotePetState, now: number): boolean {
  if (state.cheekPinch.amount > 0 || state.headRub.amount > 0) return true;
  if (state.sweat || state.idle || state.idleExit || state.characterSwitch) return true;
  // 出入场动画必须在时限内结束，否则动画帧会无限自调度，占满 WebView 主线程。
  if (state.entranceAt !== null && now - state.entranceAt < entranceMs) return true;
  if (state.exitAt !== null && now - state.exitAt < exitMs) return true;
  if (now - state.mouseAt < mouseIdleDelayMs) return true;
  for (const [code, hold] of state.keys) {
    if (!keyForCode(code)) continue;
    if (hold.down || (hold.until !== undefined && now < hold.until) || now - hold.at < keyDecayMs) {
      return true;
    }
  }
  return false;
}

function keyDepth(hold: KeyHold, now: number): number {
  if (hold.until !== undefined) return now < hold.until ? 1 : 0;
  return hold.down ? 1 : Math.max(0, 1 - (now - hold.at) / keyDecayMs);
}

function buildWorkstation(state: RemotePetState, now: number): Workstation {
  const pressDepths = new Map<KeyPlacement, number>();
  for (const [code, hold] of state.keys) {
    const key = keyForCode(code);
    if (!key) continue;
    const depth = keyDepth(hold, now);
    if (depth > 0) pressDepths.set(key, depth);
  }
  return { pressDepths, mouse: state.mouse, devicesFacePet: state.devicesFacePet };
}

function pawForKey(
  state: RemotePetState, now: number, hand: 'left' | 'right',
): PawMotion | null {
  for (const [code, hold] of state.keys) {
    const key = keyForCode(code);
    if (!key || keyPosition(key, state.devicesFacePet).hand !== hand) continue;
    const depth = keyDepth(hold, now);
    if (depth <= 0) continue;
    return {
      aim: keyPoint(key, depth, state.devicesFacePet),
      swing: depth,
      pressDepth: depth,
    };
  }
  return null;
}

function pawsFor(state: RemotePetState, now: number): { left: PawMotion | null; right: PawMotion | null } {
  const left = pawForKey(state, now, 'left');
  const right = pawForKey(state, now, 'right');
  if (!left && now - state.mouseAt < mouseIdleDelayMs) {
    return {
      left: { aim: mouseGripPoint(state.mouse), swing: 0.72, pressDepth: 0, mouseGrip: 1 },
      right,
    };
  }
  return { left, right };
}

function gazeFacing(state: RemotePetState): Facing {
  if (!state.gazeCode) return 'left';
  const key = keyForCode(state.gazeCode);
  return key ? keyPosition(key, state.devicesFacePet).facing : 'left';
}

function sweatMotion(state: RemotePetState, now: number) {
  if (!state.sweat) return null;
  return {
    elapsedMs: state.reducedMotion ? 750 : now - state.sweat.startedAt,
    opacity: state.reducedMotion ? 1
      : 1 - clamp((now - state.sweat.lastPressAt - rapidKeyGapMs) / sweatFadeMs, 0, 1),
  };
}

function drawDeskIdle(
  ctx: CanvasRenderingContext2D, state: RemotePetState, now: number,
  workstation: Workstation, kind: IdleKind, startedAt: number,
): HeadHitArea | null {
  const elapsedMs = now - startedAt;
  const left = pawForKey(state, now, 'left');
  const right = pawForKey(state, now, 'right');
  const rub = state.headRub;
  const sweat = sweatMotion(state, now);
  const facing = gazeFacing(state);
  if (kind === 'fishing') {
    const amount = elapsedMs < fishingEnterMs ? smoothStep(elapsedMs / fishingEnterMs) : 1;
    drawSceneChair(ctx, state.character, { swivel: 1 });
    const elapsed = state.reducedMotion ? 0
      : fishingEntryFrame * fishingFrameMs + fishingEntryOffsetMs
        + Math.max(0, elapsedMs - fishingCycleStartMs);
    drawFishingFrame(ctx, state.character, elapsed, 1);
    if (amount < 1) {
      return drawBearScene(ctx, left, right, workstation, state.character, facing, rub, sweat,
        fishingChairMotion(amount));
    }
    return null;
  }
  if (kind === 'stretch') {
    const pose = stretchPoseAt(state.character, elapsedMs, state.reducedMotion);
    if (pose.artwork) {
      drawStretchFrame(ctx, workstation, state.character, pose.artwork,
        stretchChairMotion(pose.chairMs));
      return null;
    }
    return drawBearScene(ctx, left, right, workstation, state.character, facing, rub, sweat,
      stretchChairMotion(pose.chairMs));
  }
  const pose = deskIdlePoseAt(kind as DeskIdleKind, elapsedMs, state.reducedMotion, state.character);
  if (!pose) {
    return drawBearScene(ctx, left, right, workstation, state.character, facing, rub, sweat);
  }
  if (pose.kind === 'makeup') {
    drawMakeupFrame(ctx, workstation, pose.pose);
    return null;
  }
  if (pose.kind === 'stretch') {
    if (pose.pose.artwork) {
      drawStretchFrame(ctx, workstation, state.character, pose.pose.artwork,
        stretchChairMotion(pose.pose.chairMs));
      return null;
    }
    return drawBearScene(ctx, left, right, workstation, state.character, facing, rub, sweat,
      stretchChairMotion(pose.pose.chairMs));
  }
  return drawBearScene(ctx, left, right, workstation, state.character, facing, rub, sweat,
    undefined, 1, pose);
}

function drawRemoteScene(
  ctx: CanvasRenderingContext2D, state: RemotePetState, now: number, workstation: Workstation,
): HeadHitArea | null {
  if (state.exitAt !== null) {
    drawExit(ctx, Math.min(now - state.exitAt, exitMs), state.character, workstation);
    return null;
  }
  if (state.entranceAt !== null) {
    drawEntrance(ctx, Math.min(now - state.entranceAt, entranceMs), state.character, workstation);
    return null;
  }
  const facing = gazeFacing(state);
  if (state.characterSwitch) {
    drawCharacterSwitch(ctx, now - state.characterSwitch.startedAt, state.character,
      state.characterSwitch.to, facing, workstation);
    return null;
  }
  const { left, right } = pawsFor(state, now);
  const rub = state.headRub;
  const sweat = sweatMotion(state, now);
  if (state.cheekPinch.amount > 0) {
    return drawCheekPinchFrame(ctx, workstation, state.character, state.cheekPinch, state.reducedMotion);
  }
  if (state.idle) {
    return drawDeskIdle(ctx, state, now, workstation, state.idle.kind as DeskIdleKind, state.idle.startedAt);
  }
  if (state.idleExit) {
    const kind = state.idleExit.kind;
    if (kind === 'fishing') {
      drawSceneChair(ctx, state.character, { swivel: 1 });
      drawFishingFrame(ctx, state.character, fishingEntryFrame * fishingFrameMs, 1);
      return null;
    }
    if (kind === 'stretch') {
      return drawBearScene(ctx, left, right, workstation, state.character, facing, rub, sweat,
        stretchChairMotion(state.idleExit.elapsedMs));
    }
    const exitPose = state.idleExit.from
      ? deskIdleExitPoseAt(state.idleExit.from, now - state.idleExit.at)
      : null;
    const pose = exitPose && exitPose.kind !== 'stretch' && exitPose.kind !== 'makeup'
      ? exitPose : null;
    return drawBearScene(ctx, left, right, workstation, state.character, facing, rub, sweat,
      undefined, 1, pose);
  }
  return drawBearScene(ctx, left, right, workstation, state.character, facing, rub, sweat);
}

export function drawRemotePetWindow(
  ctx: CanvasRenderingContext2D, state: RemotePetState, now: number,
): HeadHitArea | null {
  if (!state.connected) return null;
  return drawRemoteScene(ctx, state, now, buildWorkstation(state, now));
}

export function drawRemotePet(
  ctx: CanvasRenderingContext2D, state: RemotePetState, now: number,
): void {
  if (!state.connected) return;
  const width = 600 * miniScale;
  const height = 500 * miniScale;
  const x = 600 - width - miniMargin;
  const y = miniMargin;

  ctx.save();
  ctx.fillStyle = 'rgba(255, 253, 246, 0.72)';
  ctx.strokeStyle = 'rgba(88, 58, 46, 0.28)';
  ctx.lineWidth = 1 / miniScale;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 14);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#58342c';
  ctx.font = '500 13px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`${state.character} · 对方`, x + 4, y - 4);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.translate(x, y);
  ctx.scale(miniScale, miniScale);
  drawRemoteScene(ctx, state, now, buildWorkstation(state, now));
  ctx.restore();
}
