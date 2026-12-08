<div align="center">
  <img src="src-tauri/icons/icon.png" alt="YIERBUBU 一二和布布" width="88" height="88" />
  <h1>YIERBUBU · 一二和布布</h1>
  <p>
    <strong>轻量透明置顶的「一二和布布」桌面敲键盘宠物</strong><br />
    <sub>Rust + Tauri v2 + TypeScript Canvas 2D 打造 · 双角色交接换班 · 3D 透视按键投影 · 揉头爆汗互动 · 9 种生态待机彩蛋</sub>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Version-v0.1.0-f28ba6?style=flat-square" alt="Version v0.1.0" />
    <img src="https://img.shields.io/badge/Tauri-v2%20%2B%20Rust-c98660?style=flat-square&logo=tauri&logoColor=fff" alt="Tauri v2 + Rust" />
    <img src="https://img.shields.io/badge/Frontend-TypeScript%20%2B%20Canvas%202D-583a2e?style=flat-square&logo=typescript&logoColor=fff" alt="TypeScript + Canvas 2D" />
    <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%2010%2F11%20%7C%20Ubuntu%20Xorg%20%7C%20Web%20%E9%A2%84%E8%A7%88-818cf8?style=flat-square" alt="Platform macOS, Windows, Ubuntu Xorg & Web" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#demos"><strong>🎬 实机动态演示</strong></a> &nbsp;·&nbsp;
    <a href="#features"><strong>✨ 特色动画与彩蛋</strong></a> &nbsp;·&nbsp;
    <a href="#interactions"><strong>🎮 交互与待机机制</strong></a> &nbsp;·&nbsp;
    <a href="#settings"><strong>⚙️ 设置与系统托盘</strong></a> &nbsp;·&nbsp;
    <a href="#quickstart"><strong>🛠️ 运行与打包安装</strong></a>
  </p>
</div>

<br />

Ubuntu 22.04 / 24.04 移植已加入 Linux 输入监听、托盘菜单和 `.deb` 打包配置，仍待 Ubuntu 实机验收。发布包以 **Ubuntu 22.04 amd64** 为构建基线，CI 会检查同一安装包在 22.04 / 24.04 上的安装和动态库依赖。完整键鼠同步以 **Ubuntu on Xorg（X11）** 会话为目标；Wayland 下仅响应桌宠窗口内的键鼠，窗口置顶和位置恢复可能受限。安装、构建和验收步骤见 [Ubuntu 22.04 指南](docs/ubuntu-22.04.md)和[完整 Ubuntu 指南](docs/ubuntu-24.04.md)。

<a id="demos"></a>

## 🎬 实机动态演示

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/hero-yier-typing.webp" alt="一二实时敲键、粉光透视按键投影、连击爆汗与揉头互动演示" width="100%" />
      <br />
      <strong>🐼 一二 · 实时敲键 × 粉光投影 × 爆汗 &amp; 揉头</strong>
      <br />
      <sub>全局键鼠实时同步 · 连续速打 3 秒触发努力爆汗 · 左键按头软弹揉头</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/hero-character-switch.webp" alt="一二与布布双角色 4.7 秒专属交接换班及布布白光按键投影演示" width="100%" />
      <br />
      <strong>🔄 一二 ↔ 布布 · 4.7s 专属交接换班动画</strong>
      <br />
      <sub>跳下转椅跑动击掌交接 · 一二粉白键帽粉光 / 布布经典灰键帽白光</sub>
    </td>
  </tr>
</table>

---

<a id="features"></a>

## ✨ 核心特性与动态彩蛋

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-entrance-exit.webp" alt="开机从键盘后粗现出场与托盘退出一脚蹬桌下班动画演示" width="100%" />
      <br />
      <strong>✨ 开机「粗现」出场 × 🚪 托盘「蹬桌下班」退场</strong>
      <br />
      <sub>启动时从键盘后探头粗现就座 · 托盘退出时皱眉一脚蹬飞键盘，手写「下班」潇洒离场</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-idle-fishing-phone.webp" alt="长待机自动轮换：一二转椅摸鱼与布布左右放风偷偷玩手机演示" width="100%" />
      <br />
      <strong>🐟 长待机轮换：转椅摸鱼 × 📱 偷偷玩手机</strong>
      <br />
      <sub>无操作满 2 分钟自动轮换：滑离工位翘脚拍大鱼「摸鱼中…」，或左右放风偷偷低头刷手机</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-idle-drinks.webp" alt="短待机随机小憩：一二喝热茶与布布吸珍珠奶茶演示" width="100%" />
      <br />
      <strong>☕ 短待机小憩：喝热茶 × 🧋 吸珍珠奶茶</strong>
      <br />
      <sub>闲置 25–45 秒随机触发：端起热茶吹气啜饮露笑颜，或举起珍珠奶茶猛吸「滋~」</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/demos/demo-sleep-settings.webp" alt="深夜或深度挂机趴桌打瞌睡惊醒以及独立设置窗与系统托盘预览" width="100%" />
      <br />
      <strong>💤 深夜趴睡惊醒 × ⚙️ 独立设置窗 &amp; 托盘控制</strong>
      <br />
      <sub>深夜或久坐不动自动趴桌飘 Zzz，键鼠一动立即惊醒回工位；从桌宠右键菜单进入设置</sub>
    </td>
  </tr>
</table>

- **🐼🐻 一二 & 布布双角色 + 交接换班**：依据标准三视图精细绘制，两只角色拥有专属配色键帽、小鼠与办公转椅；切换角色时完整播放 4.7 秒跳椅击掌换班动画。
- **⌨️ 全局键鼠同步 + 视线追踪 + 疾速爆汗**：即使焦点在其他应用，桌宠依然实时跟敲按键、滑动鼠标并随键位方向转动视线；连续快速敲击超过 3 秒还会努力冒汗。
- **✨ 3D 透视按键投影（默认关闭）**：开启后敲击键帽会沿原透视向上放大并伴随立体光柱淡出——**一二**为键帽同款粉光，**布布**为清爽白光。
- **🫶 治愈揉头、捏脸 & 自由拖拽**：左键按住头顶移动即可揉头（脑袋随方向软弹摇摆并眯眼享受），按住左侧脸颊可触发对方伸爪捏脸互动，拖动身体或键盘自由摆放窗口位置，轻点键帽也能直接敲键。
- **🐟 9 种生态待机彩蛋 + 仪式感出入场**：覆盖喝热茶、喝珍珠奶茶、伸懒腰、吹口哨、一二补妆、布布抠鼻屎、转椅摸鱼、放风玩手机、深夜趴桌打瞌睡，以及开机「粗现」与退出「蹬桌下班」专属演出。
- **🪶 轻量原生体验 & 无障碍适配**：透明无边框、不占任务栏、多屏位置记忆、防越界缩放，并自动尊重系统 `prefers-reduced-motion` 减弱动态效果设置。

---

<a id="interactions"></a>

## 🎮 交互操作与生态待机机制

### 桌面交互一览

| 操作方式 | 触发效果 |
| --- | --- |
| **左键按住头顶拖动** | 揉一二 / 布布的头，脑袋随拖动方向软弹摇摆 |
| **左键按住左侧脸颊拖动** | 捏一二 / 布布的脸，脸颊随鼠标拖动方向与距离拉扯，松手后软弹回正 |
| **左键拖动身体或键盘** | 自由移动透明桌宠窗口，自动记住跨屏位置 |
| **轻点桌宠键帽** | 直接触发对应键帽敲击与按键投影 |
| **全局敲键盘 / 移鼠标 / 滚轮** | 后台应用正常接收输入，桌宠实时同步敲键、握鼠与唤醒待机 |
| **右键点击角色（Windows / macOS / Linux）** | 打开快捷菜单，可进入设置、隐藏桌宠、暂停键鼠响应、开启鼠标穿透、重置位置或退出 |
| **右键点击 macOS 程序坞中的桌宠图标** | 打开设置、显示已隐藏的桌宠、关闭鼠标穿透或重置位置 |
| **桌宠已隐藏或开启穿透时点按 macOS 程序坞图标** | 重新显示桌宠并恢复鼠标点击 |
| **右键点击 Windows 托盘图标 / 点击 macOS 菜单栏或 Linux 托盘图标** | 呼出托盘快捷菜单（设置、显示/隐藏、暂停、穿透、重置、退出） |

> macOS 开启「在全屏应用上方显示」后，程序坞图标会隐藏，以上程序坞操作请改用菜单栏图标。

### 生态待机时间轴

| 待机阶段 | 触发条件 | 演出动作 |
| --- | --- | --- |
| **短待机小憩** | 闲置 25–45 秒（35% 概率，3 分钟冷却） | 随机播放 **☕ 喝热茶**、**🧋 喝珍珠奶茶**、**🙌 伸懒腰**、**🎵 吹口哨**、**🎀 补妆** 或 **抠鼻屎**。补妆仅一二可触发，抠鼻屎仅布布可触发，吹口哨的抽选权重是其他单个短待机动作的一半 |
| **长待机摸鱼** | 常规时段连续无操作满 2 分钟 | 自动轮换 **🐟 转椅摸鱼** 与 **📱 偷偷玩手机** |
| **深夜 / 深度打盹** | 深夜 `23:00–05:00` 满 2 分钟，或任意时段满 8 分钟 | 进入 **💤 趴桌打瞌睡**（飘 Zzz），任意键鼠输入即刻惊醒回工位 |

---

<a id="settings"></a>

## ⚙️ 独立设置与系统托盘

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🎛️ 独立设置窗口（右键角色后选择「设置…」）</strong>
      <ul>
        <li><strong>角色切换</strong>：在「一二」与「布布」间实时交接切换</li>
        <li><strong>无级缩放</strong>：<code>25%</code> – <code>150%</code> 实时调整窗口尺寸，自动夹紧防止越出屏幕</li>
        <li><strong>始终置顶</strong>：一键开关窗口置顶层级</li>
        <li><strong>在全屏应用上方显示</strong>（仅 macOS，默认关闭）：其他应用进入全屏时桌宠仍然可见；受系统限制，开启后会隐藏程序坞图标与 ⌘Tab 入口</li>
        <li><strong>按键投影</strong>：一键开关立体光柱与浮起键帽投影（默认关闭）</li>
        <li><strong>键鼠方向</strong>：默认「正向」，选择「反向」可将键盘和鼠标转向一二或布布</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <strong>📌 系统托盘 / macOS 菜单栏菜单（一二头像）</strong>
      <ul>
        <li><strong>设置</strong>：快速唤起独立设置窗口</li>
        <li><strong>隐藏 / 显示桌宠</strong>：随时收起或恢复桌宠画面</li>
        <li><strong>暂停 / 恢复键鼠响应</strong>：临时停止监听键鼠动作</li>
        <li><strong>开启 / 关闭鼠标穿透</strong>：穿透点击下方窗口，办公游戏零遮挡</li>
        <li><strong>重置位置 / 退出</strong>：一键归位主屏右下角，或播放「蹬桌下班」动画后退出</li>
      </ul>
    </td>
  </tr>
</table>

> [!NOTE]
> **本地隐私与配置持久化**：其他窗口获得焦点时，所有键盘与鼠标输入仍由前台应用正常接收，桌宠仅在本机内存中使用动作事件驱动画面动画，不记录也不上传任何输入内容。所有偏好设置与窗口坐标自动保存在 Windows `%APPDATA%\local.yierbubu.app\desktop.json` 或 macOS `~/Library/Application Support/local.yierbubu.desktop/desktop.json`，或 Linux `~/.config/local.yierbubu.app/desktop.json`。

---

<a id="quickstart"></a>

## 🛠️ 本地运行与打包安装

前置环境：**Node.js 18+**、**Rust (`cargo`)**（仅桌面端构建需要；纯浏览器预览只需 Node.js）。

Ubuntu 22.04 / 24.04 推荐 Node.js 22，并需先安装 WebKitGTK 4.1 等系统依赖；22.04 请启用 Universe 软件源并更新软件包索引。完整命令见 [Ubuntu 指南](docs/ubuntu-24.04.md)。

```bash
# 1. 安装依赖
npm install

# 2. 启动桌面透明桌宠（Tauri v2 开发模式，默认占用 1420 端口）
npm run tauri:dev

# 或：仅在浏览器中快速预览（与桌面开发模式共用 1420 端口）
npm run dev
```

### 打包 macOS 应用与 DMG 安装镜像

在 macOS 上执行：

```bash
npm run tauri:build
```

构建完成后，会在以下路径生成 macOS 应用包与 DMG 安装镜像：

```text
src-tauri/target/release/bundle/macos/YIERBUBU.app
src-tauri/target/release/bundle/dmg/YIERBUBU_<版本>_<架构>.dmg
```

其中 `<架构>` 在 Apple Silicon 上为 `aarch64`，在 Intel Mac 上为 `x64`。

- 将 `YIERBUBU.app` 拖入「应用程序」文件夹即可使用。
- 首次开启后台全局键鼠同步时，请从菜单栏或右键桌宠打开「设置…」，在「全局键鼠同步」中点击「请求授权」，并在系统设置的 **隐私与安全性 → 输入监控** 中允许 `YIERBUBU`（如系统提示请重新打开应用）。
- 本地构建使用临时（ad-hoc）签名且未经 Apple 公证，适合在本机使用；直接分发给其他 Mac 会被 Gatekeeper 拦截。
- 临时签名下，每次重新构建或升级后「输入监控」授权都会失效：请在系统设置中移除旧的 `YIERBUBU` 条目后重新授权，或执行 `tccutil reset ListenEvent local.yierbubu.desktop`。

### 打包 Windows 标准安装程序

```bash
npm run tauri:build
```

构建完成后，会在以下路径生成标准 **NSIS 安装包**：

```text
src-tauri/target/release/bundle/nsis/YIERBUBU_<版本>_x64-setup.exe
```

<details>
<summary>📦 <b>安装、卸载与跨版本覆盖升级说明</b></summary>

<br />

- 安装包会将程序安装至独立目录，自动创建快捷方式，并在 Windows「已安装的应用」中注册标准卸载项。
- 后续版本升级只需更新版本号并重新执行 `npm run tauri:build`，直接运行新版安装程序即可**覆盖升级并完整保留用户配置**（`%APPDATA%\local.yierbubu.app\desktop.json`）。
- 如需校验前端 TypeScript 与 Vite 产物，可单独执行 `npm run build`。

</details>

### 打包 Ubuntu 22.04 / 24.04 安装包

需要兼容两个版本时，在 Ubuntu 22.04 中执行；在 24.04 上构建的包不保证能在 22.04 运行。Windows 生成的 `.exe` 不能用于 Ubuntu。

```bash
npm ci
npm run tauri:build -- --bundles deb -- --locked
sudo apt install ./src-tauri/target/release/bundle/deb/*.deb
```

安装后从应用列表启动 **YIERBUBU**，或执行 `yierbubu`。Linux 配置默认保存在 `~/.config/local.yierbubu.app/desktop.json`（可由 `XDG_CONFIG_HOME` 改变）。Ubuntu 构建工作流会在 22.04 上运行输入解码测试、Xvfb 原始按键事件测试并生成 `.deb`，随后分别在 22.04 / 24.04 上安装该包并检查动态库。两个版本的检查通过后，标签构建才会发布安装包；该流程需推送到 GitHub 后运行。

---

## 👥 双人同步（实验性）

项目新增 `src-back/` 独立 Rust 中继后端，基于 axum + WebSocket。每个客户端仍只由前端收发网络消息，Rust 桌面端保持原有的全局键鼠监听与窗口管理职责。

客户端无需自行启动后端，桌面端固定连接中继服务器（默认 `http://127.0.0.1:3030`）。「设置 → 双人同步 → 后端地址」只显示掩码 `********`，不可修改；部署时需在 `src/remote.ts` 中把 `defaultServerUrl` 改为中继服务器地址后重新打包。

如需自行部署中继服务器：

```bash
# 在服务器上构建（默认监听 0.0.0.0:3030，可用 YIERBUBU_BACK_ADDR 覆盖）
cargo build --release --manifest-path src-back/Cargo.toml
YIERBUBU_BACK_ADDR=0.0.0.0:3030 ./src-back/target/release/yierbubu-back

# 本机开发时也可临时启动本地后端
npm run back:dev
```

后端已内置 CORS 响应头，桌面端可跨域访问；Nginx 反代需透传 `Upgrade` / `Connection` 头以支持 WebSocket。

在任一客户端打开「设置 → 双人同步」。角色决定操作权限：选择布布时只能点「创建房间」，房间码由后端自动生成且输入框只读；选择一二时只能点「加入房间」，房间码输入框可编辑，需填入对方发来的 6 位码。切换角色会断开当前会话，重新创建或加入即可。建房者是布布，加入者是一二；本机控制自己的角色，对方桌宠显示在独立的透明置顶窗口中，按住窗口并拖动即可单独移动，位置会被记住。仅用 `npm run dev` 在浏览器预览时，对方桌宠会降级为主画布右上角的缩略场景，浏览器内没有独立窗口。按键、鼠标位移、点键帽、待机动作、角色切换与出入场都会经后端转发。揉头和捏脸只作用于**对方桌宠**：联机时按住独立窗口里对方桌宠的头或脸，本机窗口中的对方桌宠立刻做出反应，动作同时经后端转发，让对方那端本机桌宠也做出同样反应。以布布端为例，按住布布电脑上的一二揉头，一二电脑上的一二（本机桌宠）也会被揉头；布布自己的桌宠在联机时不再接受揉头/捏脸，只响应对方从那一端发来的手势。未联机的单机模式下仍保留原项目行为，可揉捏自己的桌宠。

### 单机自测（无需第二台电脑）

桌面端启用了单实例锁，同一台机器无法同时运行两个桌宠客户端。`scripts/` 下提供两个 Node 脚本模拟第二个客户端，连进房间后打印所有收帧，用来验证联机链路；Node 18+ 内置 WebSocket，无需额外依赖。

```bash
# 交互式模拟端：打印所有收帧，并可手动发动作（输入 help 查看命令）
npm run test:peer -- <房间码>

# 自动模拟端：每秒发一个动作，循环覆盖按键、鼠标、揉头、捏脸、待机、换角色、出入场
npm run test:auto -- <房间码>

# 第二个参数为后端地址（默认 http://127.0.0.1:3030），第三个参数可调整间隔毫秒数
npm run test:auto -- <房间码> http://127.0.0.1:3030 800
```

测试时先启动后端，再让 Tauri 端创建房间（建房者是布布），接着运行脚本后加入（脚本是一二）。在 Tauri 里操作，脚本终端应打印出对应 `action` 帧；在脚本端发动作，Tauri 里的对方桌宠应同步显示。

---

## 📄 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
