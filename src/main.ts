import './style.css';
import { keyAtPoint, keyForCode, keyPoint, keyPosition, type KeyPlacement } from './keyboard';
import { mouseGripPoint, mouseHome, type MousePosition } from './mouse';
import { drawBearScene, drawSceneChair, scene, type Character, type HeadHitArea, type HeadRubMotion, type PawMotion } from './bearScene';
import { drawFishingFrame, fishingEntryFrame, fishingFrameMs } from './fishing';
import { fishingChairMotion, fishingEnterMs, fishingHandoff } from './fishingChairMotion';
import { smoothStep } from './drawUtils';
import {
  bobaDurationMs, deepSleepIdleMs, deskIdleEnterMs, deskIdleExitPoseAt, deskIdleFrameMs, deskIdlePoseAt, idleDelayMs,
  isLateNight, shortIdleCooldownMs, teaDurationMs, shortIdleMaxMs, shortIdleMinMs, shortIdleTriggerChance, type DeskIdlePose,
  type IdleKind,
} from './idleActions';
import { characterSwitchMs, drawCharacterSwitch, switchSpritesReady } from './characterSwitch';
import { drawEntrance, entranceMs } from './entrance';
import { drawExit, exitMs, redrawWhenExitLoads } from './exit';
import { drawStretchFrame } from './stretch';
import { stretchChairMotion, stretchDurationMs } from './stretchMotion';
import { whistleDurationMs } from './whistle';
import { drawMakeupFrame } from './makeup';
import { makeupDurationMs, makeupNextFrameIn } from './makeupMotion';
import { nosePickDurationMs, nosePickNextFrameIn } from './nosePick';
import { drawCheekPinchFrame, type CheekPinchMotion } from './cheekPinch';
import {
  addCanvasKeyProjection, drawCanvasKeyProjections, showKeyProjection, type CanvasKeyProjection,
} from './keyProjection';
import { tauri, type PetPreferences, type PetSettings } from './desktopApi';
import { loadRemoteConfig, RemoteSession, type RemoteAction } from './remote';
import {
  applyRemoteAction, createRemotePetState, drawRemotePet, remotePetBusy, resetRemotePet,
  snapshotRemotePet, updateRemotePet,
} from './remotePet';

const contactProgress = 0.75;
const minTapProgress = 0.94;
const changeKeySeconds = 0.06;
const mouseIdleDelayMs = 350;
const keyReleaseForMouse = 0.38;
const headRubRadius = 78;
const windowDragThreshold = 4;
const rapidKeyGapMs = 300;
const sweatDelayMs = 3_000;
const sweatFadeMs = 240;
const fishingExitMs = 1_340;
const fishingCycleStartMs = fishingEnterMs * fishingHandoff;
const fishingEntryOffsetMs = 62;

type PetAction =
  | { kind: 'key' | 'backgroundKey'; code: string; down: boolean }
  | { kind: 'mouse'; dx: number; dy: number }
  | { kind: 'activity' }
  | { kind: 'reset' };

const petWindow = tauri?.window.getCurrentWindow();
if (petWindow) document.documentElement.classList.add('desktop-pet');

interface KeyMotion {
  key: KeyPlacement;
  holds: number;
  progress: number;
  completingTap: boolean;
}

interface HandTarget {
  id: KeyPlacement | 'mouse';
  pose: PawMotion;
}

interface HandMotion {
  target: HandTarget['id'] | null;
  pose: PawMotion | null;
  from: PawMotion | null;
  travel: number;
}

interface HeadRubGesture {
  pointerId: number;
  start: MousePosition;
  offset: MousePosition;
}

interface PendingKeyTap {
  pointerId: number;
  start: MousePosition;
  key: KeyPlacement;
}

interface FishingMotion {
  amount: number;
  elapsedMs: number;
}

type LongIdleKind = 'fishing' | 'phone';

const shortIdleActions = {
  tea: { durationMs: teaDurationMs, weight: 2 },
  boba: { durationMs: bobaDurationMs, weight: 2 },
  stretch: { durationMs: stretchDurationMs, weight: 2 },
  whistle: { durationMs: whistleDurationMs, weight: 1 },
  makeup: {
    durationMs: makeupDurationMs, weight: 2, nextFrameIn: makeupNextFrameIn,
    ready: (character: Character) => character === '一二',
  },
  nosePick: {
    durationMs: nosePickDurationMs, weight: 2, nextFrameIn: (elapsedMs: number) => nosePickNextFrameIn(elapsedMs, deskIdleFrameMs),
    ready: (character: Character) => character === '布布',
  },
};
type ShortIdleKind = keyof typeof shortIdleActions;
const shortIdleKinds = Object.keys(shortIdleActions) as ShortIdleKind[];

function isShortIdle(kind: IdleKind): kind is ShortIdleKind {
  return Object.hasOwn(shortIdleActions, kind);
}

function pickShortIdle(character: Character): ShortIdleKind {
  const available = shortIdleKinds.filter(kind => {
    const action = shortIdleActions[kind];
    return !('ready' in action) || action.ready(character);
  });
  let draw = Math.random() * available.reduce((total, kind) => total + shortIdleActions[kind].weight, 0);
  for (const kind of available) {
    draw -= shortIdleActions[kind].weight;
    if (draw < 0) return kind;
  }
  return available[available.length - 1];
}

function randomShortIdleDelay(): number {
  return shortIdleMinMs + Math.random() * (shortIdleMaxMs - shortIdleMinMs);
}

type IdleExit =
  | { kind: 'fishing'; at: number; elapsedMs: number }
  | { kind: 'desk'; at: number; from: DeskIdlePose };

const idleDescriptions: Record<IdleKind, string> = {
  fishing: '正在摸鱼',
  phone: '正在偷偷玩手机',
  tea: '正在喝热茶',
  boba: '正在喝珍珠奶茶',
  stretch: '正在伸懒腰',
  whistle: '正在吹口哨',
  makeup: '正在补妆',
  nosePick: '正在抠鼻屎',
  sleep: '正在打瞌睡',
};

function idleEnterDuration(kind: IdleKind): number {
  return kind === 'fishing' ? fishingEnterMs : deskIdleEnterMs[kind];
}

const canvas = document.querySelector<HTMLCanvasElement>('#bear-scene');
const status = document.querySelector<HTMLParagraphElement>('#press-status');
const characters = document.querySelector<HTMLFieldSetElement>('#characters');
const context = canvas?.getContext('2d');

if (!canvas || !status || !context || !characters) {
  throw new Error('一二和布布的画面需要 Canvas 2D、角色选择和按键状态提示。');
}

void startBearScene(canvas, context, status, characters);

function pressDepthAt(progress: number): number {
  return Math.max(0, (progress - contactProgress) / (1 - contactProgress));
}

function keyTarget(motion: KeyMotion | null, devicesFacePet: boolean): HandTarget | null {
  if (!motion) return null;
  const depth = pressDepthAt(motion.progress);
  return {
    id: motion.key,
    pose: { aim: keyPoint(motion.key, depth, devicesFacePet), swing: Math.min(1, motion.progress / contactProgress), pressDepth: depth },
  };
}

function updateHand(hand: HandMotion, target: HandTarget | null, seconds: number): boolean {
  if (!target) {
    hand.target = null;
    hand.pose = null;
    hand.from = null;
    return false;
  }

  const next = target.pose;
  if (hand.target !== target.id) {
    hand.target = target.id;
    hand.from = hand.pose;
    hand.travel = 0;
  }

  // 同一只爪换键或在键盘和鼠标之间切换时，从当前画面接着走。
  hand.travel = Math.min(1, hand.travel + seconds / changeKeySeconds);
  if (hand.from && hand.travel < 1) {
    const mix = hand.travel * hand.travel * (3 - 2 * hand.travel);
    const from = hand.from;
    hand.pose = {
      aim: { x: from.aim.x + (next.aim.x - from.aim.x) * mix, y: from.aim.y + (next.aim.y - from.aim.y) * mix },
      swing: Math.max(0, from.swing + (next.swing - from.swing) * mix - 0.26 * Math.sin(Math.PI * mix)),
      pressDepth: from.pressDepth + (next.pressDepth - from.pressDepth) * mix,
      mouseGrip: (from.mouseGrip ?? 0) * (1 - mix) + (next.mouseGrip ?? 0) * mix,
    };
    return true;
  }

  hand.pose = next;
  hand.from = null;
  return false;
}

function approach(value: number, target: number, blend: number, tolerance: number): number {
  const next = value + (target - value) * blend;
  return Math.abs(next - target) < tolerance ? target : next;
}

async function startBearScene(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  status: HTMLParagraphElement,
  characters: HTMLFieldSetElement,
): Promise<void> {
  const header = characters.closest('header')!;
  const stage = canvas.closest<HTMLDivElement>('.scene-stage')!;
  const projectionControl = document.querySelector<HTMLInputElement>('#pet-key-projection')!;
  const projectionLayer = document.querySelector<HTMLDivElement>('#key-projections')!;
  const canvasProjections: CanvasKeyProjection[] = [];
  let inputEnabled = true;
  const displayContext = ctx;
  let frameBuffer: HTMLCanvasElement | undefined;
  let sceneOpacity = 100;
  let nativeFrameEnabled = true;
  let nativeFrameVisible = false;
  let nativeFrameTimer: number | undefined;
  let nativeFramePending = false;
  let nativeFrameDirty = false;
  let projectionEnabled = projectionControl.checked;
  const depths = new Map<KeyPlacement, number>();
  const mouse = { ...mouseHome };
  const workstation = { pressDepths: depths, mouse, devicesFacePet: false };
  let character = syncCharacter();

  function setSceneOpacity(percentage: number): void {
    sceneOpacity = percentage;
    queueNativeFrame();
    const opacity = String(percentage / 100);
    if (stage.style.opacity !== opacity) stage.style.opacity = opacity;
  }

  if (tauri) {
    const { core } = tauri;
    try {
      const settings = await core.invoke<PetSettings>('get_pet_settings');
      inputEnabled = settings.inputEnabled;
      if (settings.linuxInput !== undefined && settings.linuxInput !== 'wayland') {
        const buffer = document.createElement('canvas');
        const drawingContext = buffer.getContext('2d');
        if (drawingContext) {
          frameBuffer = buffer;
          ctx = drawingContext;
          displayContext.globalCompositeOperation = 'copy';
        }
      }
      character = settings.preferences.character;
      projectionEnabled = settings.preferences.keyProjection;
      workstation.devicesFacePet = settings.preferences.devicesFacePet;
      setSceneOpacity(settings.preferences.opacity);
    } catch (error) {
      console.error('读取桌宠设置失败', error);
    }
    canvas.tabIndex = 0;
    canvas.title = '按住头顶揉一揉，按住左脸颊捏一捏，拖动身体或键盘移动桌宠，右键打开桌宠菜单';
    canvas.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      void core.invoke('open_pet_menu', { x: event.clientX, y: event.clientY }).catch((error: unknown) => {
        console.error('打开桌宠菜单失败', error);
        status.textContent = '打开桌宠菜单失败';
      });
    });
  } else {
    projectionControl.addEventListener('change', () => setProjectionEnabled(projectionControl.checked));
    characters.addEventListener('change', () => selectCharacter(syncCharacter()));
  }

  let selectedCharacter = character;
  let characterSwitch: { to: Character; startedAt: number } | null = null;
  let gazeKey: KeyPlacement | undefined;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const remote = new RemoteSession(loadRemoteConfig());
  let remoteState = createRemotePetState('一二', false, reducedMotion.matches);
  let applyingRemote = false;
  let remoteWindowActive = false;

  function sendRemote(action: RemoteAction): void {
    if (!applyingRemote) remote.send(action);
  }

  // 未进入任何房间时保持原项目的单机行为；一旦联机，捏脸/摸头就交给对方桌宠窗口处理。
  function isStandalone(): boolean {
    return remote.currentStatus === 'idle';
  }

  function drivenHeadRubGesture(): HeadRubGesture | null {
    return isStandalone() ? headRubGesture : peerHeadRubGesture;
  }

  function drivenCheekPinchGesture(): HeadRubGesture | null {
    return isStandalone() ? cheekPinchGesture : peerCheekPinchGesture;
  }

  function clearPeerGestures(): void {
    peerHeadRubGesture = null;
    peerCheekPinchGesture = null;
  }

  type RemoteWindowMessage =
    | { t: 'welcome'; role: Character }
    | { t: 'action'; action: RemoteAction }
    | { t: 'presence'; event: 'join' | 'leave'; role?: Character }
    | { t: 'reset' };

  async function setRemoteWindow(visible: boolean): Promise<void> {
    if (!tauri) return;
    try {
      await tauri.core.invoke('sync_remote_pet_state', { state: snapshotRemotePet(remoteState) });
      await tauri.core.invoke('set_remote_pet_visible', { visible });
      remoteWindowActive = visible;
    } catch (error) {
      console.error('切换对方桌宠窗口失败', error);
      remoteWindowActive = false;
    }
  }

  function sendRemoteWindow(message: RemoteWindowMessage): void {
    if (!remoteWindowActive || !tauri) return;
    void tauri.core.invoke('emit_remote_pet_event', { event: message }).catch((error: unknown) => {
      console.error('转发对方桌宠动作失败', error);
    });
  }

  function publishRemoteStatus(error?: string): void {
    try {
      localStorage.setItem('yierbubu.remote.result', JSON.stringify({
        room: remote.config.room,
        role: remote.currentRole,
        status: remote.statusDetail,
        error,
      }));
    } catch {
      // 设置窗可能处于隐私模式，忽略写入失败。
    }
  }

  remote.onAction = (action) => {
    applyingRemote = true;
    try {
      if (action.t === 'gesture') {
        // 捏脸/摸头是对方施加给本机桌宠的互动动作，不再画到镜像桌宠窗口。
        const gesture: HeadRubGesture = {
          pointerId: -1,
          start: { x: 0, y: 0 },
          offset: { x: action.x, y: action.y },
        };
        if (action.kind === 'headRub') {
          peerHeadRubGesture = action.active ? gesture : null;
        } else {
          peerCheekPinchGesture = action.active ? gesture : null;
        }
        updateSceneLabel();
      } else {
        applyRemoteAction(remoteState, action);
        updateRemotePet(remoteState, performance.now());
        sendRemoteWindow({ t: 'action', action });
      }
      scheduleMotion();
    } finally {
      applyingRemote = false;
    }
  };

  remote.onWelcome = () => {
    const role = remote.currentPeerRole ?? '一二';
    remoteState = createRemotePetState(role, workstation.devicesFacePet, reducedMotion.matches);
    remoteState.connected = true;
    void setRemoteWindow(true).then(() => sendRemoteWindow({ t: 'welcome', role }));
    publishRemoteStatus();
    scheduleMotion();
  };

  remote.onPresence = (event, role) => {
    if (event === 'join') {
      remoteState.connected = true;
      void setRemoteWindow(true).then(() => {
        if (role) sendRemoteWindow({ t: 'welcome', role });
      });
    } else {
      resetRemotePet(remoteState);
      remoteState.connected = false;
      clearPeerGestures();
      sendRemoteWindow({ t: 'presence', event, role });
      void setRemoteWindow(false);
    }
    publishRemoteStatus();
    scheduleMotion();
  };

  remote.onStatus = (status) => {
    publishRemoteStatus();
    if (status === 'idle' && remoteState.connected) {
      remoteState.connected = false;
      clearPeerGestures();
      void setRemoteWindow(false);
      scheduleMotion();
    }
  };

  type RemoteIntent = {
    action: 'create' | 'join' | 'connect' | 'leave';
    mode?: 'create' | 'join';
    room?: string;
    nonce?: string;
  };

  function currentIntentNonce(): string {
    try {
      const raw = localStorage.getItem('yierbubu.remote.intent');
      return raw ? (JSON.parse(raw) as RemoteIntent).nonce ?? '' : '';
    } catch {
      return '';
    }
  }

  // 跳过启动前残留的指令，避免重复执行上一次的创建/加入。
  let lastIntentNonce = currentIntentNonce();

  function handleRemoteIntent(intent: RemoteIntent): void {
    const config = loadRemoteConfig();
    remote.config.serverUrl = config.serverUrl;
    remote.config.room = config.room;
    remote.config.peerId = config.peerId;
    const mode = intent.mode ?? intent.action;
    if (mode === 'create' && selectedCharacter !== '布布') {
      publishRemoteStatus('当前角色是一二，只能加入房间');
      return;
    }
    if (mode === 'join' && selectedCharacter !== '一二') {
      publishRemoteStatus('当前角色是布布，只能创建房间');
      return;
    }
    if (intent.action === 'create') {
      void remote.createRoom().then((room) => {
        remote.connect(room);
        publishRemoteStatus();
      }).catch((error: unknown) => {
        publishRemoteStatus(error instanceof Error ? error.message : '创建房间失败');
      });
      return;
    }
    if (intent.action === 'leave') {
      remote.disconnect();
      publishRemoteStatus();
      return;
    }
    remote.connect(intent.room || config.room);
  }

  function checkRemoteIntent(): void {
    let raw: string | null;
    try {
      raw = localStorage.getItem('yierbubu.remote.intent');
    } catch {
      return;
    }
    if (!raw) return;
    let intent: RemoteIntent;
    try {
      intent = JSON.parse(raw) as RemoteIntent;
    } catch {
      return;
    }
    const nonce = intent.nonce ?? '';
    if (!nonce || nonce === lastIntentNonce) return;
    lastIntentNonce = nonce;
    handleRemoteIntent(intent);
  }

  window.addEventListener('storage', (event) => {
    if (event.key === 'yierbubu.remote') {
      const config = loadRemoteConfig();
      remote.config.serverUrl = config.serverUrl;
      remote.config.room = config.room;
      remote.config.peerId = config.peerId;
    }
    if (event.key === 'yierbubu.remote.intent') checkRemoteIntent();
  });

  // 跨 WebView 的 storage 事件在部分平台上不可靠，用轮询兜底指令传递。
  window.setInterval(checkRemoteIntent, 350);

  if (remote.config.room.length === 6) remote.connect();
  let entranceStartedAt: number | null = reducedMotion.matches || document.hidden ? null : performance.now();
  let exitStartedAt: number | null = null;
  const inputs = new Map<string, KeyMotion>();
  const motions = new Map<KeyPlacement, KeyMotion>();
  const left: HandMotion = { target: null, pose: null, from: null, travel: 1 };
  const right: HandMotion = { ...left };
  const headRub: HeadRubMotion = { x: 0, y: 0, amount: 0 };
  const cheekPinch: CheekPinchMotion = { x: 0, y: 0, amount: 0, returning: false };
  let headHitArea: HeadHitArea | null = null;
  let headRubGesture: HeadRubGesture | null = null;
  let cheekPinchGesture: HeadRubGesture | null = null;
  // 捏脸/摸头是施加给对方的互动动作：本机桌宠的这两个动画只由对方发来的手势驱动。
  // 本机手势仅负责采集位移并发送，不直接驱动本机桌宠，避免"自己捏自己"。
  let peerHeadRubGesture: HeadRubGesture | null = null;
  let peerCheekPinchGesture: HeadRubGesture | null = null;
  let pendingKeyTap: PendingKeyTap | null = null;
  let pointer: MousePosition | null = null;
  let nativeMouse = false;
  let mouseIdleTimer: number | undefined;
  let frameId: number | null = null;
  let previousTime = 0;
  let typingStartedAt = -Infinity;
  let lastKeyPressAt = -Infinity;
  let sweat: { startedAt: number; lastPressAt: number } | null = null;
  let sweatIdleTimer: number | undefined;
  let lastActivityAt = performance.now();
  let activeIdle: { kind: IdleKind; startedAt: number } | null = null;
  let idleExit: IdleExit | null = null;
  let pendingSleep = false;
  let lastLongIdle: LongIdleKind | null = null;
  let lastShortIdleEndedAt = -Infinity;
  let shortIdleAttemptedForAt = -1;
  let shortIdleDelayMs = randomShortIdleDelay();
  let idleTimer: number | undefined;
  let idleTimerAt = Infinity;
  let fishingFrameVisible = false;

  function clearKeyProjections(): void {
    if (canvasProjections.length) {
      canvasProjections.length = 0;
      queueMicrotask(render);
    }
    projectionLayer.replaceChildren();
  }

  function setProjectionEnabled(enabled: boolean): void {
    projectionEnabled = enabled;
    if (!enabled) clearKeyProjections();
  }

  function fishingMotionAt(now: number): FishingMotion | null {
    if (reducedMotion.matches) {
      if (idleExit?.kind === 'fishing') idleExit = null;
      return activeIdle?.kind === 'fishing' ? { elapsedMs: fishingEnterMs, amount: 1 } : null;
    }
    if (activeIdle?.kind === 'fishing') {
      const elapsedMs = now - activeIdle.startedAt;
      return { elapsedMs, amount: Math.min(1, elapsedMs / fishingEnterMs) };
    }
    if (idleExit?.kind !== 'fishing') return null;
    const remaining = 1 - (now - idleExit.at) / fishingExitMs;
    if (remaining <= 0) {
      idleExit = null;
      return null;
    }
    const { elapsedMs } = idleExit;
    return { elapsedMs, amount: Math.min(1, elapsedMs / fishingEnterMs) * remaining };
  }

  function isFishingVisible(fishing: FishingMotion | null): fishing is FishingMotion {
    return fishing !== null && fishing.amount > 0;
  }

  function currentDeskIdleAt(now: number): DeskIdlePose | null {
    if (reducedMotion.matches) {
      if (idleExit?.kind === 'desk') idleExit = null;
      return activeIdle && activeIdle.kind !== 'fishing'
        ? deskIdlePoseAt(activeIdle.kind, deskIdleEnterMs[activeIdle.kind], true, character)
        : null;
    }
    if (activeIdle && activeIdle.kind !== 'fishing') {
      return deskIdlePoseAt(activeIdle.kind, now - activeIdle.startedAt, false, character);
    }
    if (idleExit?.kind === 'desk') {
      const pose = deskIdleExitPoseAt(idleExit.from, now - idleExit.at);
      if (!pose) idleExit = null;
      return pose;
    }
    return null;
  }

  function pickLongIdle(now: number): IdleKind {
    // 深夜（23:00–05:00）满 2 分钟或持续无操作满 8 分钟直接趴睡；常规时段在摸鱼与偷偷玩手机间轮换。
    if (isLateNight() || now - lastActivityAt >= deepSleepIdleMs) return 'sleep';
    const next: LongIdleKind = lastLongIdle
      ? (lastLongIdle === 'fishing' ? 'phone' : 'fishing')
      : (Math.random() < 0.5 ? 'fishing' : 'phone');
    lastLongIdle = next;
    return next;
  }

  function nextShortIdleAt(): number {
    if (shortIdleAttemptedForAt === lastActivityAt) return Infinity;
    return Math.max(lastActivityAt + shortIdleDelayMs, lastShortIdleEndedAt + shortIdleCooldownMs);
  }

  function nextIdleWaitMs(now: number): number {
    return Math.min(lastActivityAt + idleDelayMs, nextShortIdleAt()) - now;
  }

  function startIdle(kind: IdleKind, now: number): void {
    activeIdle = { kind, startedAt: now };
    sendRemote({ t: 'idle', kind });
    pendingSleep = false;
    clearKeyProjections();
    updateSceneLabel();
    status.textContent = `${character}${idleDescriptions[kind]}`;
  }

  function beginIdleExit(now: number, queueSleep = false): void {
    if (!activeIdle) return;
    sendRemote({ t: 'idleEnd', kind: activeIdle.kind });
    const elapsedMs = now - activeIdle.startedAt;
    if (isShortIdle(activeIdle.kind)) lastShortIdleEndedAt = now;
    if (reducedMotion.matches) {
      idleExit = null;
    } else if (activeIdle.kind === 'fishing') {
      idleExit = { kind: 'fishing', at: now, elapsedMs };
    } else {
      const from = deskIdlePoseAt(activeIdle.kind, elapsedMs, false, character);
      idleExit = from ? { kind: 'desk', at: now, from } : null;
    }
    const previousText = `${character}${idleDescriptions[activeIdle.kind]}`;
    activeIdle = null;
    pendingSleep = queueSleep;
    if (status.textContent === previousText) status.textContent = '';
    updateSceneLabel();
  }

  function armIdleTimer(now: number, waitMs: number): void {
    const delay = Math.max(1, Math.ceil(waitMs));
    idleTimerAt = now + delay;
    idleTimer = window.setTimeout(updateIdleScene, delay);
  }

  function scheduleIdleTick(now: number): void {
    window.clearTimeout(idleTimer);
    idleTimer = undefined;
    idleTimerAt = Infinity;
    if (document.hidden || entranceStartedAt !== null || exitStartedAt !== null) return;

    if (!activeIdle) {
      if (pendingSleep || idleExit) return;
      armIdleTimer(now, nextIdleWaitMs(now));
      return;
    }

    if (isShortIdle(activeIdle.kind)) {
      const action = shortIdleActions[activeIdle.kind];
      const elapsed = now - activeIdle.startedAt;
      const remaining = action.durationMs - elapsed;
      if (remaining <= 0) {
        beginIdleExit(now);
        scheduleMotion();
        if (reducedMotion.matches) scheduleIdleTick(now);
        return;
      }
      if (reducedMotion.matches) {
        armIdleTimer(now, remaining);
        return;
      }
      if ('nextFrameIn' in action) {
        armIdleTimer(now, action.nextFrameIn(elapsed));
        return;
      }
      const enterMs = deskIdleEnterMs[activeIdle.kind];
      if (elapsed < enterMs) scheduleMotion();
      const wait = elapsed < enterMs ? enterMs - elapsed : deskIdleFrameMs;
      armIdleTimer(now, Math.min(wait, remaining));
      return;
    }

    const deepSleepRemaining = activeIdle.kind !== 'sleep' ? lastActivityAt + deepSleepIdleMs - now : Infinity;
    if (deepSleepRemaining <= 0) {
      beginIdleExit(now, true);
      scheduleMotion();
      return;
    }

    if (reducedMotion.matches) {
      if (Number.isFinite(deepSleepRemaining)) armIdleTimer(now, deepSleepRemaining);
      return;
    }

    const elapsed = now - activeIdle.startedAt;
    const enterMs = idleEnterDuration(activeIdle.kind);
    if (elapsed < enterMs) scheduleMotion();
    const wait = elapsed < enterMs
      ? enterMs - elapsed
      : activeIdle.kind === 'fishing'
        ? fishingFrameMs - (elapsed - fishingCycleStartMs + fishingEntryOffsetMs) % fishingFrameMs
        : deskIdleFrameMs;
    armIdleTimer(now, Math.min(wait, deepSleepRemaining));
  }

  function render(): void {
    drawLocalScene();
    if (remoteState.connected && !remoteWindowActive) {
      updateRemotePet(remoteState, performance.now());
      drawRemotePet(ctx, remoteState, performance.now());
    }
    if (frameBuffer) {
      if (canvasProjections.length) {
        ctx.save();
        ctx.setTransform(canvas.width / scene.width, 0, 0, canvas.height / scene.height, 0, 0);
        drawCanvasKeyProjections(ctx, canvasProjections, performance.now(), reducedMotion.matches);
        ctx.restore();
      }
      displayContext.drawImage(frameBuffer, 0, 0);
      queueNativeFrame();
    }
  }

  function queueNativeFrame(): void {
    if (!tauri || !frameBuffer || !nativeFrameEnabled) return;
    nativeFrameDirty = true;
    if (nativeFrameTimer !== undefined || nativeFramePending) return;

    nativeFrameTimer = window.setTimeout(() => {
      nativeFrameTimer = undefined;
      void sendNativeFrame();
    }, 1000 / 30);
  }

  async function sendNativeFrame(): Promise<void> {
    if (!tauri || !frameBuffer || !nativeFrameDirty) return;
    nativeFrameDirty = false;
    nativeFramePending = true;
    try {
      const { width, height } = frameBuffer;
      const rgba = ctx.getImageData(0, 0, width, height).data;
      const packet = new Uint8Array(9 + rgba.length);
      const header = new DataView(packet.buffer);
      header.setUint32(0, width, true);
      header.setUint32(4, height, true);
      header.setUint8(8, sceneOpacity);
      packet.set(rgba, 9);
      await tauri.core.invoke('present_pet_frame', packet.buffer);
      nativeFrameVisible = true;
    } catch (error) {
      nativeFrameEnabled = false;
      console.error('呈现桌宠帧失败', error);
      if (nativeFrameVisible) {
        void tauri.core.invoke('present_pet_frame', new ArrayBuffer(0)).catch(console.error);
      }
    } finally {
      nativeFramePending = false;
      if (nativeFrameDirty) queueNativeFrame();
    }
  }

  function drawLocalScene(): void {
    const now = performance.now();
    if (frameBuffer) ctx.reset?.();
    ctx.setTransform(canvas.width / scene.width, 0, 0, canvas.height / scene.height, 0, 0);
    ctx.clearRect(0, 0, scene.width, scene.height);
    if (exitStartedAt !== null) {
      const elapsed = Math.min(now - exitStartedAt, exitMs);
      headHitArea = null;
      fishingFrameVisible = false;
      drawExit(ctx, elapsed, character, workstation);
      return;
    }
    if (entranceStartedAt !== null) {
      const elapsed = now - entranceStartedAt;
      if (elapsed < entranceMs) {
        headHitArea = null;
        fishingFrameVisible = false;
        drawEntrance(ctx, elapsed, character, workstation);
        return;
      }
      endEntrance(now);
    }
    updateCharacterSwitch(now);
    const sweatMotion = sweat && {
      elapsedMs: reducedMotion.matches ? 750 : now - sweat.startedAt,
      opacity: reducedMotion.matches ? 1
        : 1 - Math.min(1, Math.max(0, (now - sweat.lastPressAt - rapidKeyGapMs) / sweatFadeMs)),
    };
    const fishing = fishingMotionAt(now);
    let deskIdle = currentDeskIdleAt(now);
    if (!fishing && !deskIdle && !activeIdle && pendingSleep && !characterSwitch && !document.hidden) {
      startIdle('sleep', now);
      deskIdle = currentDeskIdleAt(now);
      scheduleIdleTick(now);
    }
    const amount = isFishingVisible(fishing) ? fishing.amount : 0;
    const facing = gazeKey ? keyPosition(gazeKey, workstation.devicesFacePet).facing : 'left';
    if (characterSwitch) {
      headHitArea = null;
      fishingFrameVisible = false;
      drawCharacterSwitch(ctx, now - characterSwitch.startedAt, character, characterSwitch.to, facing, workstation);
      return;
    }
    if (cheekPinch.amount > 0) {
      fishingFrameVisible = false;
      headHitArea = drawCheekPinchFrame(ctx, workstation, character, cheekPinch, reducedMotion.matches);
      return;
    }
    fishingFrameVisible = amount >= fishingHandoff;
    if (deskIdle?.kind === 'makeup') {
      headHitArea = drawMakeupFrame(ctx, workstation, deskIdle.pose);
      return;
    }
    if (deskIdle?.kind === 'stretch') {
      const { artwork, chairMs } = deskIdle.pose;
      const chair = stretchChairMotion(chairMs);
      headHitArea = artwork
        ? drawStretchFrame(ctx, workstation, character, artwork, chair)
        : drawBearScene(ctx, left.pose, right.pose, workstation, character, facing, headRub, sweatMotion, chair);
      return;
    }
    if (!fishing || amount === 0) {
      headHitArea = drawBearScene(ctx, left.pose, right.pose, workstation, character, facing, headRub, sweatMotion,
        undefined, 1, deskIdle);
      return;
    }

    if (fishingFrameVisible) {
      const entryTime = fishingEntryFrame * fishingFrameMs;
      const elapsed = reducedMotion.matches ? 0
        : entryTime + fishingEntryOffsetMs + Math.max(0, fishing.elapsedMs - fishingCycleStartMs);
      const titleOpacity = smoothStep((amount - 0.82) / 0.18);
      drawSceneChair(ctx, character, { swivel: 1 });
      headHitArea = drawFishingFrame(ctx, character, elapsed, titleOpacity);
      // 唤醒时先把当前拍鱼动作收回交接帧，再沿同一段坐姿动画返回。
      const exitFrom = Math.min(1, fishing.elapsedMs / fishingEnterMs);
      if (idleExit?.kind === 'fishing' && amount < exitFrom && exitFrom > fishingHandoff) {
        ctx.save();
        ctx.globalAlpha = smoothStep((exitFrom - amount) / (exitFrom - fishingHandoff));
        headHitArea = drawFishingFrame(ctx, character, entryTime, 0);
        ctx.restore();
      }
      return;
    }
    headHitArea = drawBearScene(ctx, left.pose, right.pose, workstation, character, facing,
      headRub, sweatMotion, fishingChairMotion(amount));
  }

  function syncCharacter(): Character {
    return characters.querySelector<HTMLInputElement>('input:checked')?.value === '布布' ? '布布' : '一二';
  }

  function updateSceneLabel(): void {
    const label = exitStartedAt !== null ? `${character}正在蹬桌下班`
      : entranceStartedAt !== null ? `${character}正在从键盘后粗现`
      : characterSwitch ? `${character}正在交接给${characterSwitch.to}`
      : drivenCheekPinchGesture() ? `${character}正在被捏脸`
      : activeIdle === null ? `${character}坐在键盘和鼠标前` : `${character}${idleDescriptions[activeIdle.kind]}`;
    canvas.setAttribute('aria-label', label);
  }

  // 出场动画只在这里结束：播完、切换角色、窗口隐藏或开启「减少动态效果」时。
  function endEntrance(now = performance.now()): void {
    if (entranceStartedAt === null) return;
    entranceStartedAt = null;
    lastActivityAt = now;
    updateSceneLabel();
  }

  function updateCharacterSwitch(now: number): void {
    if (!characterSwitch && selectedCharacter === character) return;

    const animateSwitch = !reducedMotion.matches && switchSpritesReady();
    if (!animateSwitch) {
      if (character !== selectedCharacter) {
        sendRemote({ t: 'character', from: character, to: selectedCharacter });
      }
      characterSwitch = null;
      idleExit = null;
      character = selectedCharacter;
      updateSceneLabel();
      status.textContent = `已选择${character}`;
      return;
    }

    if (characterSwitch && now - characterSwitch.startedAt >= characterSwitchMs) {
      character = characterSwitch.to;
      characterSwitch = null;
      updateSceneLabel();
      status.textContent = `已选择${character}`;
    }
    // 快速切回时先完成当前交接，再按最后一次选择继续。
    if (!characterSwitch && selectedCharacter !== character && !currentDeskIdleAt(now)
      && !isFishingVisible(fishingMotionAt(now))) {
      characterSwitch = { to: selectedCharacter, startedAt: now };
      sendRemote({ t: 'character', from: character, to: selectedCharacter });
      updateSceneLabel();
      status.textContent = `正在切换到${selectedCharacter}`;
    }
  }

  function updateIdleScene(): void {
    window.clearTimeout(idleTimer);
    idleTimer = undefined;
    idleTimerAt = Infinity;
    if (document.hidden || entranceStartedAt !== null || exitStartedAt !== null) return;

    const now = performance.now();
    if (activeIdle === null) {
      if (pendingSleep || idleExit) {
        scheduleMotion();
        return;
      }
      // 移动鼠标时只记录时间，等到原来的定时器到期再按最新活动时间计算下一步。
      if (now >= lastActivityAt + idleDelayMs) {
        startIdle(pickLongIdle(now), now);
      } else if (now >= nextShortIdleAt()) {
        shortIdleAttemptedForAt = lastActivityAt;
        shortIdleDelayMs = randomShortIdleDelay();
        if (Math.random() < shortIdleTriggerChance) {
          startIdle(pickShortIdle(character), now);
        } else {
          scheduleIdleTick(now);
          return;
        }
      } else {
        scheduleIdleTick(now);
        return;
      }
    }
    render();
    scheduleIdleTick(now);
  }

  function recordActivity(): void {
    if (inputEnabled) wakeFromIdle();
  }

  function wakeFromIdle(): void {
    const now = performance.now();
    lastActivityAt = now;
    pendingSleep = false;
    if (activeIdle !== null) {
      beginIdleExit(now);
      scheduleIdleTick(now);
      scheduleMotion();
      return;
    }
    if (!idleExit && idleTimer !== undefined && idleTimerAt > now + nextIdleWaitMs(now)) {
      scheduleIdleTick(now);
    }
  }

  function selectCharacter(next: Character): void {
    if (selectedCharacter === next) return;
    endEntrance();
    wakeFromIdle();
    if (stopHeadRub()) scheduleMotion();
    if (stopCheekPinch(true)) scheduleMotion();
    finishKeyTap(false);
    canvas.classList.remove('head-rub-hover');
    selectedCharacter = next;
    clearKeyProjections();
    render();
    if (characterSwitch) scheduleMotion();
  }

  function resizeCanvas(): void {
    const box = canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(box.width * scale));
    const height = Math.max(1, Math.round(box.height * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    if (frameBuffer) {
      if (frameBuffer.width !== width) frameBuffer.width = width;
      if (frameBuffer.height !== height) frameBuffer.height = height;
      // Assigning canvas width or height resets the display context state.
      displayContext.globalCompositeOperation = 'copy';
    }
    render();
  }

  function keyForMousePaw(mouseActive: boolean): KeyMotion | null {
    let target: KeyMotion | null = null;
    // 右爪在画面左侧。交给鼠标后，按键剩余的回弹不再抢回这只爪。
    for (const motion of motions.values()) {
      if (keyPosition(motion.key, workstation.devicesFacePet).hand !== 'left') continue;
      const finishingRelease = !mouseActive && left.target === motion.key;
      if (motion.holds > 0 || motion.completingTap || motion.progress > keyReleaseForMouse || finishingRelease) {
        target = motion;
      }
    }
    return target;
  }

  function updateScene(seconds: number, immediate = false): boolean {
    const { devicesFacePet } = workstation;
    const mouseActive = mouseIdleTimer !== undefined;
    let leftTarget = keyTarget(keyForMousePaw(mouseActive), devicesFacePet);
    let rightTarget: KeyMotion | null = null;
    let activeKey: KeyPlacement | undefined;
    depths.clear();
    for (const [key, motion] of motions) {
      // 顺序按最近一次按下更新。每只爪优先照顾自己这侧最后按的键。
      if (keyPosition(key, devicesFacePet).hand === 'right') rightTarget = motion;
      if (motion.holds > 0 || motion.completingTap) activeKey = key;
      const depth = pressDepthAt(motion.progress);
      if (depth > 0) depths.set(key, depth);
    }
    // 松键回弹时保持原朝向，避免在连续敲键之间闪回左侧。
    if (activeKey || motions.size === 0) gazeKey = activeKey;

    let mouseMoving = false;
    if (!leftTarget && (mouseActive || left.target === 'mouse')) {
      const goal = mouseActive ? 1 : 0;
      const swing = approach(left.pose?.swing ?? 0, goal, immediate ? 1 : 1 - Math.exp(-18 * seconds), 0.004);
      mouseMoving = swing !== goal;
      if (swing > 0) {
        leftTarget = { id: 'mouse', pose: { aim: mouseGripPoint(mouse), swing, pressDepth: 0, mouseGrip: 1 } };
      }
    }
    const leftMoving = updateHand(left, leftTarget, seconds);
    const rightMoving = updateHand(right, keyTarget(rightTarget, devicesFacePet), seconds);
    const rubGesture = drivenHeadRubGesture();
    const rubX = rubGesture?.offset.x ?? 0;
    const rubY = rubGesture?.offset.y ?? 0;
    const rubAmount = rubGesture ? 1 : 0;
    const rubBlend = immediate ? 1 : 1 - Math.exp(-(rubGesture ? 24 : 16) * seconds);
    headRub.x = approach(headRub.x, rubX, rubBlend, 0.1);
    headRub.y = approach(headRub.y, rubY, rubBlend, 0.1);
    headRub.amount = approach(headRub.amount, rubAmount, rubBlend, 0.006);
    const headMoving = headRub.x !== rubX || headRub.y !== rubY || headRub.amount !== rubAmount;
    const pinchGesture = drivenCheekPinchGesture();
    const pinchX = pinchGesture?.offset.x ?? 0;
    const pinchY = pinchGesture?.offset.y ?? 0;
    const pinchAmount = pinchGesture ? 1 : 0;
    if (pinchGesture) cheekPinch.returning = false;
    const pinchDragBlend = immediate ? 1 : 1 - Math.exp(-(pinchGesture ? 24 : 20) * seconds);
    cheekPinch.x = approach(cheekPinch.x, pinchX, pinchDragBlend, 0.1);
    cheekPinch.y = approach(cheekPinch.y, pinchY, pinchDragBlend, 0.1);
    // 松手时先让脸颊顺着回弹落回第 0 帧，再平滑收回待机姿态。
    const settledToRest = pinchGesture !== null || Math.hypot(cheekPinch.x, cheekPinch.y) < 10;
    const pinchAmountBlend = immediate ? 1 : 1 - Math.exp(-(pinchGesture ? 14 : 13) * seconds);
    if (settledToRest) cheekPinch.amount = approach(cheekPinch.amount, pinchAmount, pinchAmountBlend, 0.005);
    if (cheekPinch.amount === 0) cheekPinch.returning = false;
    const pinchMoving = cheekPinch.x !== pinchX || cheekPinch.y !== pinchY || cheekPinch.amount !== pinchAmount;
    render();
    return leftMoving || rightMoving || mouseMoving || headMoving || pinchMoving;
  }

  function animate(time: number): void {
    frameId = null;
    if (reducedMotion.matches) {
      render();
      if (canvasProjections.length) frameId = requestAnimationFrame(animate);
      return;
    }
    const seconds = previousTime === 0 ? 1 / 60 : Math.min((time - previousTime) / 1_000, 0.05);
    previousTime = time;
    let keysMoving = false;

    for (const [key, motion] of motions) {
      const held = motion.holds > 0 ? 1 : 0;
      // 即使在首帧前松手，短敲也会先碰一次键帽，再开始回弹。
      const target = motion.completingTap ? 1 : held;
      const speed = target > motion.progress ? 19 : 17;
      motion.progress += (target - motion.progress) * (1 - Math.exp(-speed * seconds));
      if (motion.completingTap && motion.progress >= minTapProgress) motion.completingTap = false;
      if (!motion.completingTap && Math.abs(held - motion.progress) < 0.005) motion.progress = held;
      if (motion.progress === 0 && !motion.completingTap && !held) motions.delete(key);
      keysMoving ||= motion.completingTap || motion.progress !== held;
    }

    const handsMoving = updateScene(seconds);
    const idleEntering = !document.hidden && activeIdle !== null
      && time - activeIdle.startedAt < idleEnterDuration(activeIdle.kind);
    if (canvasProjections.length || keysMoving || handsMoving || sweat || idleExit || idleEntering || pendingSleep || characterSwitch || entranceStartedAt !== null || (exitStartedAt !== null && performance.now() - exitStartedAt < exitMs) || (!remoteWindowActive && remoteState.connected && remotePetBusy(remoteState, performance.now()))) {
      frameId = requestAnimationFrame(animate);
    }
    else {
      previousTime = 0;
      if (!activeIdle && !idleExit && !pendingSleep) scheduleIdleTick(performance.now());
    }
  }

  function finishMotion(): void {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    previousTime = 0;
    if (reducedMotion.matches) endEntrance();
    for (const [key, motion] of motions) {
      motion.completingTap = false;
      motion.progress = motion.holds > 0 ? 1 : 0;
      if (motion.progress === 0) motions.delete(key);
    }
    updateScene(changeKeySeconds, true);
    if (reducedMotion.matches && canvasProjections.length) frameId = requestAnimationFrame(animate);
    if (!reducedMotion.matches && (sweat || idleExit || pendingSleep || characterSwitch || entranceStartedAt !== null || exitStartedAt !== null)) scheduleMotion();
  }

  function scheduleMotion(): void {
    if (reducedMotion.matches) finishMotion();
    else if (frameId === null) frameId = requestAnimationFrame(animate);
  }

  function updateInput(motion: KeyMotion): void {
    status.textContent = `${character}${motion.holds > 0 ? '按下' : '松开'} ${motion.key.label} 键`;
    scheduleMotion();
  }

  function clearSweat(): void {
    window.clearTimeout(sweatIdleTimer);
    sweatIdleTimer = undefined;
    sweat = null;
  }

  function recordKeyPress(): void {
    const now = performance.now();
    if (now - lastKeyPressAt > rapidKeyGapMs) typingStartedAt = now;
    lastKeyPressAt = now;
    if (now - typingStartedAt <= sweatDelayMs) return;

    sweat = { startedAt: sweat?.startedAt ?? now, lastPressAt: now };
    window.clearTimeout(sweatIdleTimer);
    sweatIdleTimer = window.setTimeout(() => {
      clearSweat();
      scheduleMotion();
    }, rapidKeyGapMs + sweatFadeMs);
  }

  function hold(source: string, key: KeyPlacement, fromKeyboard = false): void {
    if (inputs.has(source)) return;
    if (fromKeyboard) recordKeyPress();
    const motion = motions.get(key) ?? { key, holds: 0, progress: 0, completingTap: false };
    inputs.set(source, motion);
    if (motion.holds++ > 0) {
      if (fromKeyboard) scheduleMotion();
      return;
    }
    motion.completingTap = true;
    motions.delete(key);
    motions.set(key, motion);
    if (projectionEnabled && !fishingFrameVisible && !characterSwitch && entranceStartedAt === null) {
      if (frameBuffer && nativeFrameEnabled) {
        addCanvasKeyProjection(canvasProjections, key, character, workstation.devicesFacePet);
      } else {
        showKeyProjection(projectionLayer, key, character, workstation.devicesFacePet);
      }
    }
    updateInput(motion);
  }

  function release(source: string): void {
    const motion = inputs.get(source);
    if (!motion) return;
    inputs.delete(source);
    if (--motion.holds === 0) updateInput(motion);
  }

  function preserveBrowserShortcut(event: KeyboardEvent): boolean {
    return event.code === 'Tab' || event.code === 'Escape' || event.metaKey || event.ctrlKey || event.altKey;
  }

  window.addEventListener('keydown', (event) => {
    if (!inputEnabled || exitStartedAt !== null) return;
    recordActivity();
    if (event.target instanceof Element && header.contains(event.target)
      && (event.code === 'Space' || event.code === 'Enter' || event.code.startsWith('Arrow'))) return;
    const key = keyForCode(event.code);
    if (!key) return;
    if (!preserveBrowserShortcut(event)) event.preventDefault();
    if (!event.repeat) {
      hold(`key:${event.code}`, key, true);
      sendRemote({ t: 'key', code: event.code, down: true });
    }
  });

  window.addEventListener('keyup', (event) => {
    if (!inputEnabled || exitStartedAt !== null) return;
    recordActivity();
    const source = `key:${event.code}`;
    if (!inputs.has(source)) return;
    if (!preserveBrowserShortcut(event)) event.preventDefault();
    release(source);
    sendRemote({ t: 'key', code: event.code, down: false });
  });

  function resetPointer(): void {
    pointer = null;
    window.clearTimeout(mouseIdleTimer);
    mouseIdleTimer = undefined;
  }

  function moveMouse(deltaX: number, deltaY: number): void {
    if (headRubGesture || cheekPinchGesture) return;
    if (!keyForMousePaw(true)) {
      // 换算桌面上的相对位移，在键盘左侧给鼠标留一小块活动范围。
      const dx = deltaX * scene.width / Math.max(1, canvas.clientWidth) * 0.18;
      const dy = deltaY * scene.height / Math.max(1, canvas.clientHeight) * 0.18;
      mouse.x = Math.max(mouseHome.x - 10, Math.min(mouseHome.x + 10, mouse.x + dx));
      mouse.y = Math.max(mouseHome.y - 12, Math.min(mouseHome.y + 12, mouse.y + dy));
    }
    window.clearTimeout(mouseIdleTimer);
    mouseIdleTimer = window.setTimeout(() => {
      mouseIdleTimer = undefined;
      scheduleMotion();
    }, mouseIdleDelayMs);
    scheduleMotion();
  }

  window.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || !inputEnabled) return;
    recordActivity();
    if (cheekPinchGesture?.pointerId === event.pointerId) {
      if ((event.buttons & 1) === 0) {
        if (stopCheekPinch()) scheduleMotion();
        return;
      }
      if (!canvas.hasPointerCapture(event.pointerId)) canvas.setPointerCapture(event.pointerId);
      const point = scenePoint(event);
      const dx = point.x - cheekPinchGesture.start.x;
      const dy = point.y - cheekPinchGesture.start.y;
      const scale = Math.max(1, Math.hypot(dx, dy) / headRubRadius);
      cheekPinchGesture.offset = { x: dx / scale, y: dy / scale };
      sendRemote({ t: 'gesture', kind: 'cheekPinch', active: true,
        x: cheekPinchGesture.offset.x, y: cheekPinchGesture.offset.y });
      scheduleMotion();
      return;
    }
    if (headRubGesture?.pointerId === event.pointerId) {
      if ((event.buttons & 1) === 0) {
        if (stopHeadRub()) scheduleMotion();
        return;
      }
      if (!canvas.hasPointerCapture(event.pointerId)) canvas.setPointerCapture(event.pointerId);
      const point = scenePoint(event);
      const dx = point.x - headRubGesture.start.x;
      const dy = point.y - headRubGesture.start.y;
      // 保留鼠标移动方向，限制拖出头部后颈部的摆幅。
      const scale = Math.max(1, Math.hypot(dx, dy) / headRubRadius);
      headRubGesture.offset = { x: dx / scale, y: dy / scale };
      sendRemote({ t: 'gesture', kind: 'headRub', active: true,
        x: headRubGesture.offset.x, y: headRubGesture.offset.y });
      scheduleMotion();
      return;
    }
    if (pendingKeyTap?.pointerId === event.pointerId) {
      if ((event.buttons & 1) === 0) {
        finishKeyTap(false);
      } else if (movedPastTap(event, pendingKeyTap.start)) {
        finishKeyTap(false);
        void petWindow?.startDragging();
      }
      return;
    }
    if (!petWindow && event.target === canvas) {
      const hovered = scenePoint(event);
      canvas.classList.toggle('head-rub-hover', isOnHead(hovered) || isOnCheek(hovered));
    }
    if (nativeMouse) return;
    const next = { x: event.clientX, y: event.clientY };
    if (pointer && next.x === pointer.x && next.y === pointer.y) return;
    moveMouse(pointer ? next.x - pointer.x : 0, pointer ? next.y - pointer.y : 0);
    pointer = next;
  });

  document.documentElement.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'mouse') return;
    recordActivity();
    if (nativeMouse || !pointer) return;
    resetPointer();
    scheduleMotion();
  });

  function scenePoint(event: PointerEvent): MousePosition {
    const box = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) * scene.width / box.width,
      y: (event.clientY - box.top) * scene.height / box.height,
    };
  }

  function hitTestHead(path: Path2D | undefined, point: MousePosition): boolean {
    if (!headHitArea || !path) return false;
    ctx.save();
    ctx.setTransform(headHitArea.transform);
    const hit = ctx.isPointInPath(path, point.x * canvas.width / scene.width, point.y * canvas.height / scene.height);
    ctx.restore();
    return hit;
  }

  function isOnHead(point: MousePosition): boolean {
    return hitTestHead(headHitArea?.path, point);
  }

  function isOnCheek(point: MousePosition): boolean {
    return hitTestHead(headHitArea?.cheek, point);
  }

  function stopHeadRub(): boolean {
    if (!headRubGesture) return false;
    const { pointerId } = headRubGesture;
    sendRemote({ t: 'gesture', kind: 'headRub', active: false, x: 0, y: 0 });
    headRubGesture = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    canvas.classList.remove('head-rubbing');
    status.textContent = '';
    return true;
  }

  function stopCheekPinch(immediate = false): boolean {
    const hadGesture = cheekPinchGesture !== null;
    if (cheekPinchGesture) {
      const { pointerId } = cheekPinchGesture;
      sendRemote({ t: 'gesture', kind: 'cheekPinch', active: false, x: 0, y: 0 });
      cheekPinchGesture = null;
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      canvas.classList.remove('head-rubbing');
      if (status.textContent === `正在捏${character}的脸` || status.textContent === '正在捏对方的脸') status.textContent = '';
    }
    if (immediate) {
      const wasActive = cheekPinch.amount > 0;
      cheekPinch.x = 0;
      cheekPinch.y = 0;
      cheekPinch.amount = 0;
      cheekPinch.returning = false;
      if (wasActive || hadGesture) updateSceneLabel();
      return wasActive || hadGesture;
    }
    if (hadGesture) {
      cheekPinch.returning = true;
      updateSceneLabel();
    }
    return hadGesture;
  }

  function movedPastTap(event: MouseEvent, start: MousePosition): boolean {
    return Math.hypot(event.clientX - start.x, event.clientY - start.y) >= windowDragThreshold;
  }

  function finishKeyTap(tapped: boolean): void {
    if (!pendingKeyTap) return;
    const { pointerId, key } = pendingKeyTap;
    pendingKeyTap = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    if (tapped) {
      const source = `pointer:${pointerId}`;
      hold(source, key);
      release(source);
      sendRemote({ t: 'keyTap', code: key.code });
    }
  }

  if (!petWindow) canvas.addEventListener('pointerleave', () => canvas.classList.remove('head-rub-hover'));

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || (event.ctrlKey && navigator.platform.startsWith('Mac')) || exitStartedAt !== null) return;
    if (!inputEnabled) {
      if (event.isPrimary) void petWindow?.startDragging();
      return;
    }
    const point = scenePoint(event);
    const key = fishingFrameVisible || characterSwitch || entranceStartedAt !== null
      ? undefined : keyAtPoint(point.x, point.y, workstation.devicesFacePet);
    if (!key) {
      // 联机时本机桌宠不接受捏脸/摸头，互动入口在独立的对方桌宠窗口上。
      if (!isStandalone()) {
        if (petWindow && event.isPrimary) void petWindow.startDragging();
        return;
      }
      if (event.isPrimary && event.pointerType === 'mouse' && !activeIdle && !idleExit && isOnCheek(point)) {
        canvas.setPointerCapture(event.pointerId);
        cheekPinchGesture = { pointerId: event.pointerId, start: point, offset: { x: 0, y: 0 } };
        cheekPinch.returning = false;
        resetPointer();
        canvas.classList.remove('head-rub-hover');
        canvas.classList.add('head-rubbing');
        status.textContent = `正在捏${character}的脸`;
        sendRemote({ t: 'gesture', kind: 'cheekPinch', active: true, x: 0, y: 0 });
        updateSceneLabel();
        scheduleMotion();
      } else if (event.isPrimary && event.pointerType === 'mouse' && isOnHead(point)) {
        canvas.setPointerCapture(event.pointerId);
        headRubGesture = { pointerId: event.pointerId, start: point, offset: { x: 0, y: 0 } };
        resetPointer();
        canvas.classList.remove('head-rub-hover');
        canvas.classList.add('head-rubbing');
        status.textContent = `正在揉${character}的头`;
        sendRemote({ t: 'gesture', kind: 'headRub', active: true, x: 0, y: 0 });
        scheduleMotion();
      } else if (petWindow && event.isPrimary) void petWindow.startDragging();
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    if (petWindow && event.isPrimary && event.pointerType === 'mouse') {
      pendingKeyTap = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, key };
    } else {
      hold(`pointer:${event.pointerId}`, key);
    }
  });
  const endPointer = (event: PointerEvent) => {
    if (cheekPinchGesture?.pointerId === event.pointerId && stopCheekPinch()) scheduleMotion();
    if (headRubGesture?.pointerId === event.pointerId && stopHeadRub()) scheduleMotion();
    if (pendingKeyTap?.pointerId === event.pointerId) {
      finishKeyTap(event.type === 'pointerup' && event.button === 0 && !movedPastTap(event, pendingKeyTap.start));
    }
    release(`pointer:${event.pointerId}`);
  };
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  window.addEventListener('pointerdown', recordActivity);
  window.addEventListener('pointerup', recordActivity);
  window.addEventListener('wheel', recordActivity, { passive: true });
  canvas.addEventListener('lostpointercapture', (event) => {
    const isGesture = cheekPinchGesture?.pointerId === event.pointerId || headRubGesture?.pointerId === event.pointerId || pendingKeyTap?.pointerId === event.pointerId;
    if (!isGesture || (event.buttons & 1) === 0) endPointer(event);
  });
  window.addEventListener('mouseup', (event) => {
    if (event.button !== 0) return;
    if (stopCheekPinch()) scheduleMotion();
    if (stopHeadRub()) scheduleMotion();
    if (pendingKeyTap) finishKeyTap(!movedPastTap(event, pendingKeyTap.start));
  });

  function resetInput(cancelGestures = true): void {
    // 失焦清空所有输入来源，防止系统把 keyup 送给其他窗口时留下压住的键。
    inputs.clear();
    motions.clear();
    typingStartedAt = -Infinity;
    lastKeyPressAt = -Infinity;
    clearSweat();
    if (cancelGestures) {
      stopCheekPinch();
      stopHeadRub();
      finishKeyTap(false);
    }
    canvas.classList.remove('head-rub-hover');
    resetPointer();
    if (headRubGesture || cheekPinchGesture || cheekPinch.amount > 0) {
      scheduleMotion();
    } else {
      if (activeIdle === null) status.textContent = '';
      finishMotion();
    }
  }

  window.addEventListener('blur', () => resetInput());
  if (petWindow) {
    void petWindow.listen<boolean>('pet-input-enabled', ({ payload }) => {
      if (inputEnabled === payload) return;
      inputEnabled = payload;
      resetInput();
      clearKeyProjections();
    });
    void petWindow.listen<PetPreferences>('pet-preferences', ({ payload }) => {
      setSceneOpacity(payload.opacity);
      remoteState.devicesFacePet = payload.devicesFacePet;
      if (workstation.devicesFacePet !== payload.devicesFacePet) {
        workstation.devicesFacePet = payload.devicesFacePet;
        finishKeyTap(false);
        clearKeyProjections();
        if (left.target === 'mouse') left.from = null;
        else updateHand(left, null, 0);
        updateHand(right, null, 0);
        scheduleMotion();
      }
      setProjectionEnabled(payload.keyProjection);
      // 角色决定建房/加入权限，切换角色时结束旧会话，避免角色与房间身份不一致。
      if (payload.character !== selectedCharacter && remote.currentRole !== null) {
        remote.disconnect();
        publishRemoteStatus();
      }
      selectCharacter(payload.character);
    });
    void petWindow.listen<PetAction>('pet-input', ({ payload }) => {
      if (payload.kind === 'reset') {
        nativeMouse = false;
        sendRemote({ t: 'reset' });
      }
      if (!inputEnabled || document.hidden || exitStartedAt !== null) return;
      if (payload.kind !== 'reset') recordActivity();
      if (payload.kind === 'mouse') {
        sendRemote({ t: 'mouse', dx: payload.dx, dy: payload.dy });
        nativeMouse = true;
        moveMouse(payload.dx, payload.dy);
      } else if (payload.kind === 'reset') {
        resetInput();
      } else if (payload.kind === 'activity') {
        sendRemote({ t: 'activity' });
      } else if (payload.kind === 'key' || payload.kind === 'backgroundKey') {
        sendRemote({ t: 'key', code: payload.code, down: payload.down });
        const source = `background:${payload.code}`;
        if (!payload.down) {
          // 松开前可能已经把焦点切回桌宠。
          release(source);
        } else if (payload.kind === 'backgroundKey' || !document.hasFocus()) {
          const key = keyForCode(payload.code);
          if (key) hold(source, key, true);
        }
      }
    });
    void petWindow.listen<Extract<RemoteAction, { t: 'gesture' }>>('pet-remote-gesture', ({ payload }) => {
      // 手势发生在对方桌宠窗口：转发给对面，只更新主窗里的小窗预览，不驱动本机桌宠。
      sendRemote(payload);
      applyRemoteAction(remoteState, payload);
      updateRemotePet(remoteState, performance.now());
      scheduleMotion();
    });
    void petWindow.listen('pet-exit', () => {
      if (exitStartedAt !== null) return;
      endEntrance();
      wakeFromIdle();
      stopCheekPinch(true);
      resetInput();
      clearKeyProjections();
      clearPeerGestures();
      sendRemote({ t: 'exit' });
      projectionLayer.replaceChildren();
      exitStartedAt = performance.now();
      updateSceneLabel();
      scheduleMotion();
    });
    window.addEventListener('focus', () => resetInput(false));
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      endEntrance();
      stopCheekPinch(true);
      resetInput();
      clearKeyProjections();
    }
    updateIdleScene();
  });
  reducedMotion.addEventListener('change', () => {
    clearKeyProjections();
    remoteState.reducedMotion = reducedMotion.matches;
    projectionLayer.replaceChildren();
    finishMotion();
    if (activeIdle !== null || pendingSleep) updateIdleScene();
  });
  new ResizeObserver(resizeCanvas).observe(canvas);
  window.addEventListener('resize', resizeCanvas);
  redrawWhenExitLoads(render);
  updateSceneLabel();
  resizeCanvas();
  if (entranceStartedAt !== null) scheduleMotion();
  updateIdleScene();
}
