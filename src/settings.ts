import './settings.css';
import type { Character } from './bearScene';
import { tauri, type LinuxInputStatus, type MacosInputStatus, type PetPreferences, type PetSettings, type PreferenceChange } from './desktopApi';
import {
  loadRemoteConfig, normalizeRoomCode, saveRemoteConfig,
} from './remote';

const form = document.querySelector<HTMLFormElement>('#settings')!;
const fields = document.querySelector<HTMLFieldSetElement>('#settings-fields')!;
const status = document.querySelector<HTMLParagraphElement>('#settings-status')!;
const ranges = (['scale', 'opacity'] as const).map((kind) => ({
  kind,
  input: document.querySelector<HTMLInputElement>(`#pet-${kind}`)!,
  output: document.querySelector<HTMLOutputElement>(`#${kind}-value`)!,
}));
const deviceDirection = document.querySelector<HTMLSelectElement>('#device-direction')!;
const gameMode = document.querySelector<HTMLElement>('#game-mode')!;
const gameModeAction = document.querySelector<HTMLButtonElement>('#game-mode-action')!;
const gameModeActive = document.querySelector<HTMLSpanElement>('#game-mode-active')!;
const gameModeStatus = document.querySelector<HTMLParagraphElement>('#game-mode-status')!;
const gameModeDialog = document.querySelector<HTMLDialogElement>('#game-mode-dialog')!;
const macosInput = document.querySelector<HTMLDivElement>('#macos-input')!;
const macosInputAction = document.querySelector<HTMLButtonElement>('#macos-input-action')!;
const macosInputStatus = document.querySelector<HTMLParagraphElement>('#macos-input-status')!;
const macosOverFullscreen = document.querySelector<HTMLDivElement>('#macos-over-fullscreen')!;
const linuxInputStatus = document.querySelector<HTMLParagraphElement>('#linux-input-status')!;
const linuxInputLabels: Record<LinuxInputStatus, string> = {
  running: 'X11 全局键鼠同步已就绪，可通过桌宠右键菜单暂停。',
  wayland: '当前为 Wayland 会话，仅响应桌宠窗口内的键鼠。要在其他应用输入时同步动作，请注销后在登录界面选择「Ubuntu on Xorg」。窗口置顶和位置恢复也可能受 Wayland 限制。',
  unavailable: '无法启动全局键鼠同步。请确认使用「Ubuntu on Xorg」会话，并已安装 libx11-6 和 libxi6，然后重新打开应用。',
};
const macosInputLabels: Record<MacosInputStatus, { action?: string; detail: string }> = {
  running: { action: '暂停', detail: '桌宠可在后台响应键鼠。' },
  paused: { action: '恢复', detail: '全局键鼠同步已暂停。' },
  needsPermission: {
    action: '请求授权',
    detail: '请在系统设置的「隐私与安全性 → 输入监控」中允许 YIERBUBU。若系统提示，请重新打开应用。',
  },
  unavailable: { action: '重试', detail: '暂时无法开启键鼠同步，请重试或重新打开应用。' },
  unsupported: { detail: '全局键鼠同步需要 macOS 10.15 或更高版本。' },
};
let macosInputState: MacosInputStatus | undefined;
let macosInputUpdating = false;
let macosInputRefreshPending = false;
let saving = Promise.resolve();
let localCharacter: Character = '一二';
const maskedServerUrl = '********';

function displayPercentage(input: HTMLInputElement, output: HTMLOutputElement): void {
  const label = `${input.value}%`;
  output.value = label;
  input.setAttribute('aria-valuetext', label);
}

function displayPreferences(preferences: PetPreferences, autostart: boolean, overFullscreen?: boolean): void {
  localCharacter = preferences.character;
  for (const { kind, input, output } of ranges) {
    input.value = String(preferences[kind]);
    displayPercentage(input, output);
  }
  deviceDirection.value = String(preferences.devicesFacePet);
  macosOverFullscreen.hidden = overFullscreen === undefined;
  for (const input of form.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]')) {
    if (input.name === 'autostart' || input.name === 'overFullscreen') {
      input.checked = (input.name === 'autostart' ? autostart : overFullscreen) === true;
      continue;
    }
    const value = preferences[input.name as keyof PetPreferences];
    input.checked = input.type === 'radio' ? input.value === String(value) : value === true;
  }
  updateRemoteAccess();
}

function showError(message: string, error?: unknown): void {
  if (error) console.error(message, error);
  status.textContent = message;
  status.hidden = false;
}

async function loadSettings(): Promise<void> {
  if (!tauri) {
    showError('请从桌宠打开设置。');
    return;
  }
  try {
    const { preferences, autostart, gameMode: gameModeEnabled, macosInput, overFullscreen, linuxInput } =
      await tauri.core.invoke<PetSettings>('get_pet_settings');
    displayPreferences(preferences, autostart, overFullscreen);
    displayMacosInput(macosInput);
    gameMode.hidden = gameModeEnabled === undefined;
    gameModeAction.hidden = gameModeEnabled === true;
    gameModeActive.hidden = gameModeEnabled !== true;
    linuxInputStatus.hidden = linuxInput === undefined;
    linuxInputStatus.textContent = linuxInput === undefined ? '' : linuxInputLabels[linuxInput];
    fields.disabled = false;
  } catch (error) {
    showError('读取设置失败。', error);
  }
}

gameModeAction.addEventListener('click', () => {
  gameModeStatus.textContent = '';
  gameModeDialog.showModal();
});

gameModeDialog.addEventListener('submit', async (event) => {
  if (!tauri || event.submitter?.getAttribute('value') !== 'restart') return;
  event.preventDefault();
  fields.disabled = true;
  gameModeDialog.close();
  gameModeStatus.textContent = '正在请求 Windows 管理员权限…';
  try {
    await saving;
    await tauri.core.invoke('restart_in_game_mode');
  } catch (error) {
    gameModeStatus.textContent = typeof error === 'string' ? error : '无法重启 YIERBUBU，请重试。';
    fields.disabled = false;
    gameModeAction.focus();
  }
});

function displayMacosInput(state: MacosInputStatus | undefined): void {
  macosInputState = state;
  macosInput.hidden = state === undefined;
  if (state === undefined) return;
  const { action, detail } = macosInputLabels[state];
  macosInputAction.hidden = action === undefined;
  macosInputAction.textContent = action ?? '';
  macosInputStatus.textContent = detail;
}

async function updateMacosInput(enabled?: boolean): Promise<void> {
  if (!tauri || macosInputState === undefined) return;
  const refreshing = enabled === undefined;
  if (macosInputUpdating) {
    if (refreshing) macosInputRefreshPending = true;
    return;
  }
  macosInputUpdating = true;
  macosInputAction.disabled = true;
  try {
    if (refreshing) {
      const settings = await tauri.core.invoke<PetSettings>('get_pet_settings');
      displayMacosInput(settings.macosInput);
    } else {
      displayMacosInput(await tauri.core.invoke<MacosInputStatus>('set_macos_input', { enabled }));
      status.hidden = true;
    }
  } catch (error) {
    showError(refreshing ? '读取键鼠同步状态失败。' : '更新键鼠同步状态失败。', error);
  } finally {
    macosInputUpdating = false;
    macosInputAction.disabled = false;
    if (macosInputRefreshPending) {
      macosInputRefreshPending = false;
      void updateMacosInput();
    }
  }
}

window.addEventListener('focus', () => {
  void updateMacosInput();
});

macosInputAction.addEventListener('click', () => {
  void updateMacosInput(macosInputState !== 'running');
});

function preferenceFor(input: EventTarget | null): PreferenceChange | undefined {
  if (input === deviceDirection) return { kind: 'devicesFacePet', value: deviceDirection.value === 'true' };
  if (!(input instanceof HTMLInputElement)) return;
  switch (input.name) {
    case 'character':
      return { kind: 'character', value: input.value === '布布' ? '布布' : '一二' };
    case 'alwaysOnTop':
      return { kind: 'alwaysOnTop', value: input.checked };
    case 'keyProjection':
      return { kind: 'keyProjection', value: input.checked };
    case 'autostart':
    case 'overFullscreen':
      return { kind: input.name, value: input.checked };
  }
}

async function savePreference(change: PreferenceChange): Promise<void> {
  try {
    await tauri?.core.invoke('set_pet_preference', { change });
    status.hidden = true;
  } catch (error) {
    showError('保存设置失败。', error);
  }
}

for (const { kind, input, output } of ranges) {
  let pending: number | undefined;
  let queued = false;
  input.addEventListener('input', () => {
    displayPercentage(input, output);
    pending = input.valueAsNumber;
    if (queued) return;
    queued = true;
    saving = saving.then(async () => {
      // 拖动快于设置更新时，跳过中间值，保留最后一次选择。
      while (pending !== undefined) {
        const value = pending;
        pending = undefined;
        await savePreference({ kind, value });
      }
      queued = false;
    });
  });
}

form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('change', (event) => {
  const change = preferenceFor(event.target);
  if (!change) return;
  if (change.kind === 'character') {
    localCharacter = change.value;
    updateRemoteAccess();
  }
  saving = saving.then(() => savePreference(change));
});

const remoteServer = document.querySelector<HTMLInputElement>('#remote-server')!;
const remoteRoom = document.querySelector<HTMLInputElement>('#remote-room')!;
const remoteCreate = document.querySelector<HTMLButtonElement>('#remote-create')!;
const remoteJoin = document.querySelector<HTMLButtonElement>('#remote-join')!;
const remoteLeave = document.querySelector<HTMLButtonElement>('#remote-leave')!;
const remoteRole = document.querySelector<HTMLParagraphElement>('#remote-role')!;
const remoteStatus = document.querySelector<HTMLParagraphElement>('#remote-status')!;

const intentKey = 'yierbubu.remote.intent';
const resultKey = 'yierbubu.remote.result';
const configKey = 'yierbubu.remote';

let remoteBusy = false;
let lastResultRaw = '';

function updateRemoteAccess(): void {
  const isBubu = localCharacter === '布布';
  remoteRoom.readOnly = isBubu;
  remoteCreate.disabled = isBubu ? remoteBusy : true;
  remoteJoin.disabled = !isBubu;
}

function showRemoteConfig(): void {
  const config = loadRemoteConfig();
  remoteServer.value = maskedServerUrl;
  remoteRoom.value = config.room;
  updateRemoteAccess();
}

function writeIntent(action: 'connect' | 'leave', room?: string, mode?: 'create' | 'join'): void {
  const config = loadRemoteConfig();
  if (room) config.room = room;
  saveRemoteConfig(config);
  localStorage.setItem(intentKey, JSON.stringify({
    action,
    mode,
    room: config.room,
    nonce: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  }));
}

async function createRoom(): Promise<void> {
  if (localCharacter !== '布布') {
    remoteStatus.textContent = '当前角色是一二，只能加入房间';
    return;
  }
  if (remoteBusy) return;
  remoteBusy = true;
  updateRemoteAccess();
  remoteStatus.textContent = '正在创建房间…';
  const base = loadRemoteConfig().serverUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${base}/rooms`, { method: 'POST', signal: controller.signal });
    if (!response.ok) throw new Error(`服务器返回 ${response.status}`);
    const data = await response.json() as { room?: string };
    if (!data.room) throw new Error('服务器未返回房间码');
    const room = normalizeRoomCode(data.room);
    remoteRoom.value = room;
    writeIntent('connect', room, 'create');
    remoteStatus.textContent = `房间 ${room} 已创建，等待对方加入…`;
  } catch (error) {
    const message = error instanceof DOMException && error.name === 'AbortError'
      ? '连接服务器超时，请确认后端已启动'
      : error instanceof TypeError
        ? '无法连接中继服务器，请检查地址和网络'
        : error instanceof Error ? error.message : '创建房间失败';
    remoteStatus.textContent = `创建房间失败：${message}`;
  } finally {
    window.clearTimeout(timer);
    remoteBusy = false;
    updateRemoteAccess();
  }
}

function joinRoom(): void {
  if (localCharacter !== '一二') {
    remoteStatus.textContent = '当前角色是布布，只能创建房间';
    return;
  }
  const room = normalizeRoomCode(remoteRoom.value);
  if (room.length !== 6) {
    remoteStatus.textContent = '请输入 6 位房间码';
    return;
  }
  remoteRoom.value = room;
  writeIntent('connect', room, 'join');
  remoteStatus.textContent = `正在加入房间 ${room}…`;
}

function leaveRoom(): void {
  writeIntent('leave');
  remoteStatus.textContent = '正在断开…';
}

function refreshRemoteStatus(): void {
  let raw: string | null;
  try {
    raw = localStorage.getItem(resultKey);
  } catch {
    return;
  }
  if (!raw || raw === lastResultRaw) return;
  lastResultRaw = raw;
  try {
    const result = JSON.parse(raw) as {
      room?: string;
      role?: string;
      status?: string;
      error?: string;
    };
    if (result.room) remoteRoom.value = result.room;
    remoteRole.textContent = result.role ? `本机角色：${result.role}` : '本机角色：未连接';
    remoteStatus.textContent = result.error ?? result.status ?? '';
  } catch {
    remoteStatus.textContent = '读取双人同步状态失败';
  }
}

remoteCreate.addEventListener('click', () => { void createRoom(); });
remoteJoin.addEventListener('click', joinRoom);
remoteLeave.addEventListener('click', leaveRoom);
showRemoteConfig();
refreshRemoteStatus();

// 跨 WebView 的 storage 事件在部分平台上不可靠，用轮询兜底状态回传。
window.setInterval(refreshRemoteStatus, 400);

window.addEventListener('storage', (event) => {
  if (event.key === configKey) showRemoteConfig();
  if (event.key === resultKey) refreshRemoteStatus();
});

// 主窗口也能切换角色，这里同步更新创建/加入权限与房间码可编辑状态。
const petWindow = tauri?.window.getCurrentWindow();
void petWindow?.listen<PetPreferences>('pet-preferences', ({ payload }) => {
  localCharacter = payload.character;
  updateRemoteAccess();
});

void loadSettings();
