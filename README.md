<div align="center">
  <img src="build/icon.png" alt="DeskPet" width="76" />
  <h1>DeskPet</h1>
  <p>开源、本地优先的桌面宠物与 AI 个人助理 —— 支持 DIY 透明视频/绿幕皮肤、每日记录、待办专注、本地模型（Ollama / LM Studio）与浏览器控制。</p>
  <p>
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-0078D6?style=flat-square" alt="Platform" />
    <img src="https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/License-MIT-22a06b?style=flat-square" alt="License" />
  </p>
</div>

<p align="center">
  <img src="docs/screenshots/demo.gif" alt="DeskPet 动态演示：桌宠互动、换肤与 DIY 工坊、专注模式、AI 对话与网页监控" width="100%" />
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/main.jpg" alt="每日记录与桌宠陪伴" width="100%" />
      <sub>每日记录 · 月历统计与 Markdown 笔记</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/ai-chat.jpg" alt="AI 对话与本地记忆" width="100%" />
      <sub>AI 对话 · 多模型切换与本地数据联动</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/skins.jpg" alt="桌宠皮肤与缩放设置" width="100%" />
      <sub>内置多套矢量/动画皮肤 · 一键切换与自由缩放</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/diy-studio.jpg" alt="DIY 桌宠工坊" width="100%" />
      <sub>DIY 桌宠工坊 · 支持图片/动图/透明与绿幕视频</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/focus.jpg" alt="专注模式与桌宠悬浮倒计时" width="100%" />
      <sub>专注模式 · 桌宠切思考态并显示悬浮倒计时</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/reminders.jpg" alt="定时提醒与浏览器网页监控" width="100%" />
      <sub>定时提醒与网页监控 · 内置浏览器扩展桥接</sub>
    </td>
  </tr>
</table>

## 为什么选择 DeskPet？

- **数据完全本地优先**：所有记录、待办、记忆与皮肤均保存在本机 SQLite 与本地目录，不绑定云账号、不强制联网，私密条目在服务层自动拦截不外发。
- **零门槛 DIY 桌宠工坊**：不仅内置矢量与透明动画形象，还支持直接拖入静态图（自带吸色去背）、GIF / APNG、透明 WebM 与绿幕 MP4 制作专属桌宠，并支持 `.zip` 皮肤包（含人设）一键导入导出。
- **自由接入本地与云端大模型**：支持 OpenAI 兼容 / Anthropic / Gemini 协议，内置 **Ollama / LM Studio（自动探测本地模型、免填 Key）**、DeepSeek、硅基流动、OpenRouter 等一键预设，不绑定任何厂商生态。
- **陪伴与效率一体化**：把桌宠互动、每日记录、随手记、待办清单、番茄钟专注、定时提醒与 Chrome/Edge 浏览器控制整合在一个轻量桌面端里。

## 主要功能

- **界面外观**
  - 支持浅色、深色、跟随系统主题切换，内置 5 套强调色（默认蓝、樱花粉、薰衣草紫、薄荷绿、暖橘橙），主窗口与桌宠小窗实时同步。
  - 支持全局飘雪特效开关、静默开机自启、系统托盘左键单击直开主窗口。
- **桌面宠物与 DIY 皮肤工坊**
  - 内置 3 套矢量形象（软萌团子、像素小橘、光灵精灵）与 1 套透明动画形象（蓝发小女仆）。
  - 支持导入 PNG / WebP / GIF / APNG、透明 WebM 和绿幕 MP4 制作自己的皮肤；自带静态图吸色去背与容差调节、透明视频自动裁切缩放、4 种动作气质、自定义摸头台词和自定义随机动作。
  - 支持 50%~160% 自由缩放、屏幕左右贴边自动半隐藏、鼠标穿透（配合修饰键临时呼出右键菜单）、自主小动作、皮肤绑定人设，以及 `.zip` 皮肤包（连同绑定人设）导入导出。
- **每日记录与随手记**
  - 每日记录提供月历视图（农历/节假日标注、记录天数与连续记录统计）、自定义分类与模板、Markdown 渲染、剪贴板粘贴截图、双击正文编辑、当日待办与随手记素材一键插入、Markdown 导出及 AI 月度总结。
  - 随手记支持 `#标签` 自动归类、置顶、粘贴截图、标记私密，以及一键转为待办或追加到当日记录。
- **待办清单**
  - 支持子任务、优先级、每日/每周/每月重复规则、截止提前提醒与推迟，以及 AI 拆解子任务。
- **定时与监控**
  - 支持每天、工作日、每周、单次或固定间隔的定时任务（固定文案或 AI 结合当日记录与待办生成），支持定时与手动免打扰。
  - 配合内置浏览器扩展，可定时监控指定网页的关键词出现、内容变化或由 AI 按自定义条件判断，触发时在桌宠气泡提醒。
- **专注模式**
  - 内置番茄钟倒计时，提供 30 分钟 / 1 小时预设与 1~180 分钟自定义时长（可设为默认），支持填写主题或关联待办。
  - 专注期间桌宠切至思考动作并在底部显示悬浮倒计时，期间暂缓闲聊打扰；结束后可一键进入 5 分钟休息、再来一轮、勾选关联待办或记入今日记录。
- **AI 对话、人设与长期记忆**
  - 内置 **Ollama / LM Studio 本地模型一键探测预设（免填 API Key）** 及 DeepSeek、硅基流动、OpenRouter、OpenAI、Anthropic、Gemini 快捷预设；支持保存多组模型配置并在对话顶栏一键切换，支持自定义快捷提示词与收起历史对话侧栏。
  - 内置多套人设与场景提示词，可自由新建编辑；AI 可在对话中查阅本地记录、创建待办/定时任务或启动番茄钟。
  - 支持从对话中自动提炼长期记忆档案（`MEMORY.md`），也可随时手动编辑或清空。
- **Chrome / Edge 浏览器控制**
  - 通过内置扩展（`browser-extension/`），支持 AI 读取当前标签页，或协助执行打开网址、点击、输入、按键、关闭标签页等操作；监听端口可自定义，也支持关闭主动操作或开启操作前确认。
- **回收站与数据迁移**
  - 删除的记录、随手记与待办暂存回收站，可随时恢复或彻底清理。
  - 支持将全部本地数据、附件与自定义皮肤打包为 `.zip` 在新设备导入合并，同时内置每日自动本地备份。

## 下载与使用

普通用户可直接前往本仓库的 **Releases** 页面下载对应版本的安装包或免安装压缩包，双击运行即可：

- **Windows**：下载 `DeskPet Setup x.x.x.exe` 安装，或解压免安装版直接运行 `DeskPet.exe`。
- **macOS**：下载对应架构的 `.dmg` 安装包（Apple Silicon 选 `arm64`，Intel 选 `x64`），也可自行从源码构建。如首次打开提示“已损坏”或无法验证开发者（开源未签名），在终端执行 `xattr -cr /Applications/DeskPet.app` 即可正常打开。

> 不配置 AI 模型也可以离线使用桌宠、每日记录、随手记、待办清单、固定文案定时提醒和专注模式；如需 AI 对话与总结，在「设置 → AI 模型」中填入自己的接口地址和 API Key 即可。

## 快捷键

全部全局快捷键均可在 **设置 → 通用 → 快捷键** 中点击按键重新录制，按退格键清空：

| 功能 | 默认快捷键 |
| --- | --- |
| 呼出桌宠小窗 | `Ctrl + Shift + Space`（macOS：`⌘ + Shift + Space`） |
| 切换鼠标穿透 | `Alt + Shift + P` |
| 穿透态临时呼出右键菜单 | 按住 `Alt` + 右键桌宠（可改为 `Ctrl` / `Shift`） |
| 主窗口全局搜索 | `Ctrl + K`（macOS：`⌘ + K`） |
| 快速随手记 / 显示隐藏桌宠 / 开始暂停专注 | 默认未设置，可在设置中自行录制 |

## 浏览器扩展安装（可选）

浏览器扩展源码位于仓库的 `browser-extension/` 目录，**Release 安装包与免安装版也均已内置该扩展，无需额外下载**。如果需要使用浏览器控制或网页监控功能：

1. 运行 DeskPet，打开 **设置 → 浏览器控制**，点击 **「打开扩展目录」** 获取扩展文件夹路径（源码运行可直接选择项目根目录下的 `browser-extension`）。
2. 在 Chrome 打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`。
3. 开启页面右上角的 **「开发者模式」**，点击 **「加载已解压的扩展程序」**，选择上一步的扩展目录即可。

## 隐私与数据存储

- 所有数据默认保存在本机系统应用数据目录（Windows 为 `%APPDATA%\DeskPet`，macOS 为 `~/Library/Application Support/DeskPet`）。
- API Key 通过 Electron `safeStorage` 加密保存在本机，`.zip` 数据迁移包不会导出 API Key。
- 标记为「私密」的每日记录、随手记与待办会在本地服务层拦截，不会发送给任何模型接口。
- AI 对本地数据的修改与删除操作默认需要用户二次确认，新建操作支持撤销。

## 本地开发与打包

环境要求：Node.js 22+（使用内置 `node:sqlite`）和 pnpm。

```bash
# 安装依赖
pnpm install

# 开发模式启动
pnpm dev

# 类型检查与单元测试
pnpm typecheck
pnpm test

# 打包构建
pnpm dist:win   # Windows (dist/win-unpacked 与 NSIS 安装包)
pnpm dist:mac   # macOS (需在 macOS 下执行)
```

### 目录结构

```text
├── src/
│   ├── main/          # Electron 主进程、SQLite 数据层、服务、定时调度、AI 与浏览器桥接
│   ├── preload/       # ContextBridge 预加载脚本
│   ├── renderer/
│   │   ├── main/      # 主窗口页面（每日记录 / 随手记 / 待办 / 定时与监控 / 专注 / 对话 / 设置）
│   │   ├── pet/       # 透明悬浮桌宠窗口与小窗交互
│   │   └── shared/    # 通用组件（Markdown 渲染、桌宠渲染器、飘雪特效、下拉框等）
│   └── shared/        # 共享类型定义、IPC 契约与日期工具
├── browser-extension/ # Chrome / Edge 本地桥接扩展 (Manifest V3)
├── resources/         # 默认内置动画皮肤资源
├── build/             # 应用图标与托盘图标
└── tests/             # Vitest 单元测试
```

## 皮肤分享与社区交流

- 如果你用 DIY 桌宠工坊制作了好玩的 `.zip` 皮肤包，欢迎通过 [Issues（DIY 皮肤包分享模板）](https://github.com/clockw1se0v0/DeskPet/issues/new/choose) 分享给更多小伙伴。
- 遇到问题或有新想法，也欢迎提交 Issue 或 Pull Request；如果觉得 DeskPet 有趣实用，欢迎点一个 **Star** 支持！

## 致谢与开源协议

- 内置「蓝发小女仆」透明动画皮肤素材源自 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)（MIT License）。
- 本项目基于 [MIT License](./LICENSE) 开源。
