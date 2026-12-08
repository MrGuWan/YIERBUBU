import './style.css';
import './remoteWindow.css';
import type { Character, HeadHitArea } from './bearScene';
import { tauri, type PetPreferences, type PetSettings } from './desktopApi';
import { redrawWhenExitLoads } from './exit';
import type { MousePosition } from './mouse';
import type { RemoteAction } from './remote';
import {
  applyRemoteAction, createRemotePetState, drawRemotePetWindow, remotePetBusy,
  resetRemotePet, restoreRemotePet, updateRemotePet,
  type RemotePetSnapshot, type RemotePetState,
} from './remotePet';

type RemoteWindowEvent =
  | { t: 'welcome'; role: Character }
  | { t: 'action'; action: RemoteAction }
  | { t: 'presence'; event: 'join' | 'leave'; role?: Character }
  | { t: 'reset' };

type GestureKind = 'headRub' | 'cheekPinch';

interface LocalGesture {
  pointerId: number;
  kind: GestureKind;
  start: MousePosition;
}

const headRubRadius = 78;

const canvas = document.querySelector<HTMLCanvasElement>('#remote-scene');
const ctx = canvas?.getContext('2d');
const label = document.querySelector<HTMLParagraphElement>('#remote-pet-label');
if (!canvas || !ctx || !label) {
  throw new Error('对方桌宠窗口需要 Canvas 2D。');
}

const petWindow = tauri?.window.getCurrentWindow();
if (petWindow) document.documentElement.classList.add('desktop-pet');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let state: RemotePetState = createRemotePetState('一二', false, reducedMotion.matches);
let frame = 0;
let opacity = 100;
let headHitArea: HeadHitArea | null = null;
let localGesture: LocalGesture | null = null;

function setOpacity(percentage: number): void {
  opacity = Math.max(10, Math.min(100, percentage));
  const stage = canvas!.closest<HTMLElement>('.scene-stage');
  if (stage) stage.style.opacity = String(opacity / 100);
  label!.style.opacity = String(opacity / 100);
}

function clearCanvas(): void {
  ctx!.setTransform(1, 0, 0, 1, 0, 0);
  ctx!.clearRect(0, 0, canvas!.width, canvas!.height);
}

function scheduleRender(): void {
  if (frame || !state.connected) return;
  frame = requestAnimationFrame(render);
}

function render(now: number): void {
  frame = 0;
  if (!state.connected) return;
  updateRemotePet(state, now);
  clearCanvas();
  ctx!.setTransform(canvas!.width / 600, 0, 0, canvas!.height / 500, 0, 0);
  headHitArea = drawRemotePetWindow(ctx!, state, now);
  if (remotePetBusy(state, now)) scheduleRender();
}

function showLabel(role: Character): void {
  label!.textContent = `${role} · 对方`;
  label!.hidden = false;
  label!.style.opacity = String(opacity / 100);
}

function scenePoint(event: PointerEvent): MousePosition {
  const box = canvas!.getBoundingClientRect();
  return {
    x: (event.clientX - box.left) * 600 / box.width,
    y: (event.clientY - box.top) * 500 / box.height,
  };
}

function hitTest(path: Path2D | undefined, point: MousePosition): boolean {
  if (!headHitArea || !path) return false;
  ctx!.save();
  ctx!.setTransform(headHitArea.transform);
  const hit = ctx!.isPointInPath(path, point.x * canvas!.width / 600, point.y * canvas!.height / 500);
  ctx!.restore();
  return hit;
}

function gestureKindAt(point: MousePosition): GestureKind | null {
  if (hitTest(headHitArea?.cheek, point)) return 'cheekPinch';
  if (hitTest(headHitArea?.path, point)) return 'headRub';
  return null;
}

// 手势直接作用在窗口里显示的对方桌宠上，并经主窗口发给真正的对方。
function applyGesture(kind: GestureKind, active: boolean, x: number, y: number): void {
  const action: RemoteAction = { t: 'gesture', kind, active, x, y };
  applyRemoteAction(state, action);
  updateRemotePet(state, performance.now());
  scheduleRender();
  if (tauri) {
    void tauri.core.invoke('forward_remote_gesture', { action }).catch((error: unknown) => {
      console.error('上报对方桌宠手势失败', error);
    });
  }
}

function stopLocalGesture(): void {
  if (!localGesture) return;
  const { pointerId: id, kind } = localGesture;
  localGesture = null;
  if (canvas!.hasPointerCapture(id)) canvas!.releasePointerCapture(id);
  applyGesture(kind, false, 0, 0);
}

function handleEvent(event: RemoteWindowEvent): void {
  switch (event.t) {
    case 'welcome':
      stopLocalGesture();
      // 首次开窗时已通过快照恢复状态，后到的 welcome 不应把刚同步的动作清掉。
      if (!state.connected || state.role !== event.role) {
        state = createRemotePetState(event.role, state.devicesFacePet, reducedMotion.matches);
        state.connected = true;
      }
      showLabel(event.role);
      scheduleRender();
      break;
    case 'action':
      applyRemoteAction(state, event.action);
      scheduleRender();
      break;
    case 'presence':
      if (event.event === 'join') {
        state.connected = true;
        scheduleRender();
      } else {
        stopLocalGesture();
        resetRemotePet(state);
        state.connected = false;
        label!.hidden = true;
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        headHitArea = null;
        clearCanvas();
      }
      break;
    case 'reset':
      stopLocalGesture();
      resetRemotePet(state);
      scheduleRender();
      break;
    default:
      break;
  }
}

let pointerId: number | null = null;
let dragStart = { x: 0, y: 0 };
let dragging = false;

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const point = scenePoint(event);
  const kind = state.connected && event.isPrimary && event.pointerType === 'mouse'
    ? gestureKindAt(point) : null;
  if (kind) {
    canvas!.setPointerCapture(event.pointerId);
    localGesture = { pointerId: event.pointerId, kind, start: point };
    applyGesture(kind, true, 0, 0);
    return;
  }
  pointerId = event.pointerId;
  dragStart = { x: event.clientX, y: event.clientY };
  dragging = false;
  canvas!.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  if (localGesture?.pointerId === event.pointerId) {
    if ((event.buttons & 1) === 0) {
      stopLocalGesture();
      return;
    }
    const point = scenePoint(event);
    const dx = point.x - localGesture.start.x;
    const dy = point.y - localGesture.start.y;
    // 与本机桌宠一致：保留拖动方向，限制拖出头部后的摆幅。
    const scale = Math.max(1, Math.hypot(dx, dy) / headRubRadius);
    applyGesture(localGesture.kind, true, dx / scale, dy / scale);
    return;
  }
  if (event.pointerId !== pointerId || dragging || !petWindow) return;
  if (Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) < 4) return;
  if (canvas!.hasPointerCapture(event.pointerId)) canvas!.releasePointerCapture(event.pointerId);
  dragging = true;
  void petWindow.startDragging();
});

function endPointer(event: PointerEvent): void {
  if (localGesture?.pointerId === event.pointerId) {
    stopLocalGesture();
    return;
  }
  if (event.pointerId !== pointerId) return;
  pointerId = null;
  dragging = false;
  if (canvas!.hasPointerCapture(event.pointerId)) canvas!.releasePointerCapture(event.pointerId);
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('lostpointercapture', (event) => {
  if (localGesture?.pointerId === event.pointerId) {
    stopLocalGesture();
  } else if (event.pointerId === pointerId) {
    pointerId = null;
    dragging = false;
  }
});
window.addEventListener('mouseup', (event) => {
  if (event.button === 0 && localGesture) stopLocalGesture();
});

reducedMotion.addEventListener('change', () => {
  state.reducedMotion = reducedMotion.matches;
  scheduleRender();
});

async function start(): Promise<void> {
  if (!tauri) return;
  try {
    const settings = await tauri.core.invoke<PetSettings>('get_pet_settings');
    state.devicesFacePet = settings.preferences.devicesFacePet;
    setOpacity(settings.preferences.opacity);
    const snapshot = await tauri.core.invoke<RemotePetSnapshot | null>('get_remote_pet_state');
    if (snapshot?.connected) {
      restoreRemotePet(state, snapshot);
      showLabel(snapshot.role);
      scheduleRender();
    }
  } catch (error) {
    console.error('读取对方桌宠设置失败', error);
  }

  await petWindow!.listen<RemoteWindowEvent>('pet-remote-event', ({ payload }) => handleEvent(payload));
  await petWindow!.listen<PetPreferences>('pet-preferences', ({ payload }) => {
    setOpacity(payload.opacity);
    if (state.devicesFacePet !== payload.devicesFacePet) {
      state.devicesFacePet = payload.devicesFacePet;
      scheduleRender();
    }
  });
  await petWindow!.listen('pet-exit', () => {
    applyRemoteAction(state, { t: 'exit' });
    scheduleRender();
  });
}

redrawWhenExitLoads(scheduleRender);

void start();
