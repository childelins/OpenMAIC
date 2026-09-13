# iPad PWA 页面 · 实现 spec

| | |
|---|---|
| **状态** | **草案，待拍板** —— 第 C 节的问题定了才冻结 |
| **范围** | 两块页面：**A · 课堂页**（原型变体 D）+ **B · 入口与课堂库**（原型从未覆盖） |
| **依据** | `design/ipad-prototype.md`（变体 D 已选定）、`design/adr-0001-ipad-client-and-server-api.md`（D1「iPad = PWA 复用现有前端」、D6/D7 白板归属） |
| **可看的草图** | [`design/mockups/ipad-pwa-screens.html`](./mockups/ipad-pwa-screens.html) —— 单文件、无依赖，直接双击打开。六个屏 + 每个待拍板问题的可切换对照 |
| **落点** | A → `app/classroom/[id]` → `components/stage.tsx` → `components/edit/PlaybackChromeRoot.tsx`；B → `app/page.tsx`（PWA `start_url`，`app/manifest.ts`） |
| **本 spec 不做** | 不改 `lib/`（除一行手势豁免标记）、不抽包、不重排横屏三栏的树结构、不把原型当生产代码提升 |

> **关于「MPA」**：上一版写错了，已全部改为 **PWA**。本文的页面边界按 PWA 的两条路线写：入口 `/` 与课堂 `/classroom/[id]`。

---

## 0. 总览：这次要动的两块

```
        ┌─────────────────────────────┐
        │  /   入口（start_url）       │   ← Part B
        │                             │
        │  没有课堂 → 待生成页          │
        │  有课堂   → 课堂库（3 栏 + 加号）│
        └──────────────┬──────────────┘
                       │ 生成完成 / 点卡片
                       ▼
        ┌─────────────────────────────┐
        │  /classroom/[id]            │   ← Part A
        │  原型变体 D 的课堂外壳        │
        └─────────────────────────────┘
```

**Part A 的结论**：M3-1/M3-2/M3-3 已落地原型 D 的大半，剩下的是一份**差距清单**（A2.2）。
**Part B 的结论**：`app/page.tsx` 今天**已经有**输入区 + 课堂网格 + 文件夹 + 搜索 + 空态，用户的想法是**重新组织它**，不是从零做。

---

# Part A · 课堂页（原型 D）

## A1. 目标与非目标

### 目标

1. 学生在 iPad 上打开一节课，**竖屏也能把课件看清**（现状 768px 宽下只剩约 208px 给舞台）
2. 「课件 ↔ 白板」是**同一内容的不同模式**，用可见的分段控件 + 竖轴手势切换，而不是导航
3. 白板可见性**学生说了算**，老师翻只是提示（状态模型 M3-2 已落地）
4. 触摸目标、安全区、`100dvh`、暗色、旋转 —— 全部按生产标准

### 非目标

- 不重写 `PlaybackChromeRoot` 的状态机（它拥有播放引擎、SSE 会话、TTS；`AGENTS.md` 明令不要重构）
- 不把竖屏外壳抽成新的顶层 shell 组件（理由见 A3.1，`b98b070` 的 commit message 已论证）
- 不给横屏换布局（横屏三栏今天在工作）
- 不做离线/service worker、不做 iOS 音频恢复路径（`design/ipad-handoff.md` 已单列）

## A2. 现状盘点

M3-1（可安装性）、M3-2（白板两态）、M3-3（竖屏外壳）已落地。

### A2.1 已实现 —— 不要重做

| 原型 D 的东西 | 生产代码 | 位置 |
|---|---|---|
| `[课件 \| 白板]` 分段控件 | `WhiteboardSurfaceSwitch` | `components/classroom/ipad/whiteboard-surface-switch.tsx` |
| 竖屏底部标签栏（课堂/场景/成员/讨论） | `PortraitTabBar`，56px 触摸目标 + 安全区 | `components/classroom/ipad/portrait-tab-bar.tsx` |
| 竖屏「成员」整页 | `AgentRosterPane`（只读，新的） | `components/classroom/ipad/agent-roster-pane.tsx` |
| 竖屏「场景」整页 | `SceneSidebar variant="pane"` | `components/stage/scene-sidebar.tsx:38,116` |
| 竖屏「讨论」整页 | `ChatArea variant="pane"` | `components/chat/chat-area.tsx:48,279` |
| 横→竖排列切换 | `useIsPortrait()`（`useSyncExternalStore`，SSR 快照已声明） | `lib/hooks/use-media-query.ts` |
| 旋转不重挂子树 | 三列留在原树位置，竖屏只是 CSS（`hidden`，永不卸载） | `PlaybackChromeRoot.tsx:1624-1656,1944-1958` |
| 白板两态 + 推荐点 | `whiteboardRecommendedOpen` / `whiteboardOpen` / `whiteboardFollowsRecommendation` | `lib/store/canvas.ts:123-148,410-430` |
| 白板翻转本身 | `Whiteboard isOpen` 叠在舞台框内 | `components/canvas/canvas-area.tsx:124-131` |
| 可安装性 / 安全区 / `100dvh` | manifest、`viewportFit: 'cover'`、`h-[100dvh]` | `app/layout.tsx:47-56`、`app/manifest.ts`、`ClassroomSurface.tsx:403` |

### A2.2 还没有的 —— 这就是要做的

| 缺口 | 现状 | 原型 D 的样子 |
|---|---|---|
| **A-G1 · 分段控件只在竖屏** | `PlaybackChromeRoot.tsx:1679` 是 `{portrait && (<WhiteboardSurfaceSwitch …/>)}` | 横竖屏都有，位于舞台窗格顶部 |
| **A-G2 · 没有竖轴手势** | 全仓只有显式按钮 | `onPointerDown/Up` 位移 > 64px 且纵向占优 → 翻面 |
| **A-G3 · 没有常驻播放坞** | 横屏是 `Roundtable` 的 192px 页脚（`roundtable/index.tsx:1145`）内嵌 `CanvasToolbar`；工具按钮 24px 光标尺寸 | 常驻 bar：旁白字幕 + 进度条 + 上一页/播放/下一页 |
| **A-G4 · 旁白进度无处可见** | `totalActions`/`currentPlaybackActionIndex` 算了但只给了 `Roundtable`（`PlaybackChromeRoot.tsx:1430,1898`）；全仓**没有任何进度条** | 进度条 `(lineIndex+1)/speech.length`，带 `mm/nn` |
| **A-G5 · 触摸尺寸** | 课堂传输控件 `w-6 h-6`（24px），远低于 44pt | 上一页/下一页 40px、播放 44px |
| **A-G6 · 白板占舞台框还是窗格** | 现在是**舞台 16:9 框内的一层 overlay**（`canvas-area.tsx:124`），框外信箱留白 | 原型里占满整个舞台窗格（但那是**占位方框**，不是真实白板） |

### A2.3 原型里**不许**带进生产的

| 原型件 | 为什么不能带 |
|---|---|
| 「模拟交互式场景」开关（`variants.tsx: InteractiveStub`） | 原型专属评审道具，不是产品功能 |
| 「横滑翻场景已移除」提示条（`variants.tsx: setBlocked(true)`） | 对学生无意义；横滑在生产里就是"什么都不发生" |
| `BoardStub` / fixture 讨论 / 原生 `<img>` 头像 | 桩。生产接真实 `Whiteboard`、真实 chat、`AvatarDisplay` |

## A3. 目标结构

### A3.1 横屏（≥ 1024×768）—— 保持今天的树结构

```
┌──────────────┬────────────────────────────────────┬──────────────────┐
│ SceneSidebar │  Header (80px)                     │  ChatArea        │
│  220px       │ [课件 | 白板]  ● 推荐              │  340px           │
│  场景列表     │ ┌────────────────────────────────┐ │  讨论 / 笔记      │
│              │ │     舞台 16:9（或白板）          │ │                  │
│              │ └────────────────────────────────┘ │                  │
│              │  Roundtable 192px（含 CanvasToolbar）│                 │
└──────────────┴────────────────────────────────────┴──────────────────┘
```

**为什么不改成原型 D 的「左舞台 + 右 21rem 三合一栏」**：那要把 `SceneSidebar` 与 `ChatArea` 在三列之间搬迁，而 `ChatArea` 自己拥有 chat session 与流式缓冲区 —— 重排会卸载重挂它，把正在讲的课打断（`b98b070` 的 commit message 已把这条写成硬约束）。横屏今天能用，不在本次评审范围。

> **结果：横屏 ≠ 原型 D 的横屏。** 这是刻意偏离，写在这里以免实现者以为是漏了。

### A3.2 竖屏（768×1024）

```
┌──────────────────────────────────┐
│ Header (80px，可隐藏)             │
│ [课件 | 白板]  ●                 │   ← A-G1
├──────────────────────────────────┤
│        舞台（占满剩余宽度）        │
├──────────────────────────────────┤
│ 旁白字幕                          │   ← A-G3/A-G4
│ ◀  ▶  ▶  03/12 ──────●──────     │
├──────────────────────────────────┤
│ 课堂 │ 场景 │ 成员 │ 讨论          │   ← 已有 PortraitTabBar
└──────────────────────────────────┘
```

### A3.3 两个正交的枚举

```ts
type PortraitPane = 'stage' | 'scenes' | 'agents' | 'talk';   // 已有，不改
type ClassroomSurface = 'slide' | 'board';                     // 已有，不改
```

`portraitPane` 管"看哪一栏"，`classroomSurface` 管"舞台上看哪一面"。**混用它们是最容易犯的错** —— 例如"翻到白板就切到某个 tab"是错的。

### A3.4 DOM 约定（不可违反）

1. 四个 `data-portrait-pane` 包裹层**永远留在树里**，竖屏靠 `hidden` 切换 —— `chatAreaRef` 是 `startLecture`/`startDiscussion`/缓冲区 pause·resume 的唯一入口，ref 为 `null` 时这些调用**静默失效**（`PlaybackChromeRoot.tsx:1944-1949` 注释）
2. 分段控件与工具栏铅笔按钮**读写同一个 `whiteboardOpen`** —— 不允许引入第二个布尔
3. 新组件一律 `'use client'`，props 收**已翻译的 label**，不收 `t`（沿用 `PortraitTabBar` 的形状）

## A4. 状态模型

### A4.1 白板（已定，不改）

| 字段 | 含义 | 谁写 |
|---|---|---|
| `whiteboardRecommendedOpen` | 课程意图（播放引擎、教学 agent） | `lib/action/engine.ts`、`use-chat-sessions.ts` |
| `whiteboardOpen` | **学生的实际视图** | 只有 `setWhiteboardOpenManually` |
| `whiteboardFollowsRecommendation` | 铰链；首次手动切换后永久 false | 同上 |

不变式（已由 `lib/store/canvas.ts:410-430` 保证，spec 只要求别破坏）：

- **INV-1** 学生手动选择之后，任何推荐都不得改动 `whiteboardOpen`
- **INV-2** 推荐到达时，若学生没选过，`whiteboardOpen` 跟随（默认跟随推荐）
- **INV-3** 未读推荐在 UI 上表现为 `[白板]` 侧的小圆点，**不自动切屏**

### A4.2 本 spec 新增的本地状态

| 状态 | 类型 | 归属 | 生命周期 |
|---|---|---|---|
| `surface` 手势临时量 | `{x,y} \| null` | 新 hook 内部 `useRef` | 单次指针序列 |

**不需要新增 store。** 若发现想往 zustand 里加字段，先回到这一节 —— 大概率是把"视图"和"意图"又混了一次。

## A5. 交互规格

### A5.1 翻面（P0）

| 入口 | 行为 |
|---|---|
| 分段控件「课件」/「白板」点击 | `setWhiteboardOpenManually(next === 'board')`；同时 `setElementPickActive(false)`（沿用 `handleWhiteboardToggle`，`PlaybackChromeRoot.tsx:1461-1464`） |
| 竖轴上滑 / 下滑（舞台窗格内） | 翻到白板 / 翻回课件 |
| 工具栏铅笔（横屏） | 不变，**保留**：白板打开时它的语义是"最小化" |

### A5.2 手势（P0，有条件）

```
pointerdown 记录 (x, y)
pointerup   dy = y' - y, dx = x' - x
  |dy| > 64 && |dy| > |dx|   → dy < 0 ? 'board' : 'slide'
  否则                         → 忽略（横滑一律不做任何事，且不提示）
```

**必须带的三道闸**（原型没有，生产必须有）：

1. **互动内容豁免**：`event.target.closest('[data-gesture-exempt]')` 命中则不进入手势。打标位置：`InteractiveIframeHost` 的 iframe 容器、`Whiteboard` 绘制面、任何 `overflow-y-auto` 的可滚动面板
2. **多指/演示豁免**：已有活动指针时放弃；`isPresenting` 时不启用
3. **`touch-action`**：舞台**框**上设 `touch-action: none`，可滚动子树上放开

> 阈值 64px 与原型一致，但**建议只对 `touch`/`pen` 生效**：iPad 接妙控键盘时 `pointerType === 'mouse'`，鼠标拖 64px 是常规选区动作（见 QC-4）。

### A5.3 播放坞（P1，与 QC-3 绑定）

| 元素 | 数据来源 |
|---|---|
| 旁白字幕 | 现有 `lectureSpeech ?? liveSpeech`，回退 `playbackView` 当前文本；空则不占位 |
| 进度条 | `totalActions > 0 ? (currentPlaybackActionIndex + 1) / totalActions : 0`（`PlaybackChromeRoot.tsx:1430`），**只读** |
| `mm/nn` | 同上，左补零，`tabular-nums` |
| 上一页 / 播放·暂停 / 下一页 | 现有 `handlePreviousScene` / `handlePlayPause` / `handleNextScene` |
| 结束讨论 | 复用 `showStopDiscussion` 条件，讨论进行时替换播放键 |

**不许**做 scrub 拖动：跳转 action 要走 `canJumpWithinReconstructablePrefix` 与 `handleJumpToAction` 的既有安全判断。要可拖 → 另开 spec。

### A5.4 旋转

- `useIsPortrait()` 驱动，纯 CSS/条件渲染，**不重挂子树**
- 旋转后 `portraitPane` 与 `classroomSurface` 都保留
- 横 → 竖时若当前在「讨论」tab，`ChatArea` 必须是同一实例（靠 `hidden`，不靠条件卸载）

### A5.5 键盘与触摸目标

- 分段控件 `role="group"` + `aria-pressed`（已有），Tab 可聚焦，Enter/Space 触发
- 手势**不是**唯一入口（这正是 D 相对 C 的改进）

| 控件 | 最小尺寸 |
|---|---|
| 分段控件每一侧 | 高 36px |
| 播放坞 ◀ ▶ | 40×40 |
| 播放/暂停 | 44×44 |
| 标签栏每一项 | 56px（已有） |

## A6. 视觉规格

| 项 | 值 | 依据 |
|---|---|---|
| 色板 | 生产课堂用 `gray-*` + `purple-*`/`violet-*`；**不要**照抄原型的 `slate-*`/`blue-*` | `canvas-toolbar.tsx`、`portrait-tab-bar.tsx` |
| 暗色 | 每个新类都要有 `dark:` 对 | `@custom-variant dark`（`app/globals.css`） |
| 字号 | 字幕 13px/leading-snug，元信息 11px，进度数字 `tabular-nums` | 原型 D 的层级可直接沿用 |
| 安全区 | 底部 `pb-[max(0.75rem,env(safe-area-inset-bottom))]`；`viewportFit: 'cover'` 已在 `app/layout.tsx:55` | — |
| 高度 | 容器 `h-[100dvh]`，**禁止** `h-screen` | M3-1 已修，勿回退 |
| 动效 | 翻面 ≤200ms 或不做；**不要**给白板加 transform 动画（它是 canvas） | — |

## A7. 组件契约

### A7.1 新增 · `components/classroom/ipad/transport-dock.tsx`

```ts
export function TransportDock({
  subtitle,                     // string | null —— 空则字幕行不占位
  progress,                     // number 0..1
  progressLabel,                // string，形如 "03/12"
  playing, engineState,
  sceneIndex, sceneCount,
  showStopDiscussion, onStopDiscussion,
  onPrev, onPlayPause, onNext,
  labels,                       // { prev, next, play, pause, stopDiscussion, progress }
}: TransportDockProps)
```

纯展示，不收 store、不收 ref。`data-testid="transport-dock"`、进度条 `data-testid="transport-progress"`。

### A7.2 新增 · `lib/hooks/use-surface-gesture.ts`

```ts
export function useSurfaceGesture({
  enabled,                      // 竖屏 && !isPresenting
  onFlip,                       // (surface: ClassroomSurface) => void
  threshold = 64,
}): { onPointerDown, onPointerUp }
```

命中豁免时**不调用** `preventDefault`，让 iframe/滚动条正常工作。

### A7.3 改 · `components/edit/PlaybackChromeRoot.tsx`

| 行区 | 改动 |
|---|---|
| `:1679` | `{portrait && …}` → 按 QC-1 决定是否去掉 `portrait &&` |
| `:1649-1654`（舞台窗格） | 接 `onPointerDown/Up`；给 `Whiteboard`/`InteractiveIframeHost` 容器加 `data-gesture-exempt` |
| 舞台窗格内 | 竖屏渲染 `<TransportDock/>`（是否替换 `Roundtable` 见 QC-3） |

### A7.4 显式不改

`canvas-area.tsx`、`canvas-toolbar.tsx`、`roundtable/index.tsx`、`scene-sidebar.tsx`、`chat-area.tsx`、`lib/store/canvas.ts`。
**例外**：给 `InteractiveIframeHost` / `Whiteboard` 容器加一个 `data-gesture-exempt` 属性。若发现必须改它们的布局，**停下来回到 A3.4** —— 那说明树结构约束被破坏了。

---

# Part B · 入口与课堂库

> 原型从未覆盖这一块 —— 四个变体都在讲"进了课堂之后怎么排"，没人讲"怎么进课堂"。这一节补的是 PWA 的第一屏。

## B1. 要做的决定（用户已定）

| 情况 | 落地页 |
|---|---|
| **从没生成过课堂**（0 门课） | **待生成页** —— 直接是输入区，没有库的 chrome |
| **生成过课堂**（≥ 1 门） | **课堂库** —— 3 栏课程卡片列表，**末尾一格是加号**，点它去待生成页 |

两个页面今天**都在 `app/page.tsx` 里**，且**同时出现**（上方 hero 输入区 + 下方折叠的「最近学习」网格）。所以这一节的工作是**拆开它们**，不是新建。

## B2. 现状（`app/page.tsx`，1896 行，`'use client'`）

| 已有 | 位置 | 说明 |
|---|---|---|
| 生成输入区 | `:860-960` 附近 | `AgentBar` + `Textarea`（`min-h-[140px]`，`max-h-[300px]`）+ `GenerationToolbar` + 材料上传（zip / pptx / 图片） |
| 提交 | `:673` | `router.push('/generation-preview')` |
| 课堂网格 | `:1263` | `grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-8` |
| 课程卡 | `:1653` `ClassroomCard` + `:1706` | 16:9 缩略图（`SlideThumbnail`）+ 名称 + 页数 + 日期；菜单 `MoveToFolderMenu` 在 `overlay` 里 |
| 文件夹 | `:243,469,507` | 设备本地分组，`FolderCard` 与课程卡同格 |
| 搜索 / 重命名 / 删除 | `:1130-1230` | 内联展开的搜索框、`confirmingDelete` |
| 空态 | `:1208` | `classroom.emptyLibraryHint` = "还没有课程——在上方创建，或导入一个课程。" |
| 容器 | `:1437` 前的 return | `min-h-[100dvh]`，`p-4 pt-16 md:p-8 md:pt-16` |
| 右上角胶囊 | `:721` | `fixed top-4 right-4`：语言 / 主题 / 设置 |
| 列表数据 | `lib/utils/stage-storage.ts:801 listStages()` | **异步**：浏览器持久化开 → 服务端 owner-scoped 列表；关 → Dexie/IndexedDB + 旧库合并 |

### B2.1 今天在 iPad 上就是坏的（本 spec 必须顺带修）

| 缺陷 | 证据 | 后果 |
|---|---|---|
| **课程卡用 HTML5 DnD 移入文件夹** | `app/page.tsx:1710-1716` `draggable` + `onDragStart` | **触屏完全不触发** → 移入文件夹在 iPad 上不可达（唯一的替代是 `MoveToFolderMenu`，必须确认它在触屏可点且不用 hover） |
| **hover-only 可供性** | `group-hover:scale-[1.02]`、overlay 菜单 | iPad 没有 hover，"悬停才出现"的按钮等于不存在 |
| 右上角胶囊无安全区 | `:721` `fixed top-4 right-4` | 横屏刘海/圆角下被遮挡 |
| 网格最多 4 栏 | `:1263` `lg:grid-cols-4` | iPad 横屏 1024px 下 4 栏卡片偏小；用户要的是 **3 栏** |
| 上拉 hero 与列表同页 | 全页 | 回访用户每次都要先划过输入区才能看到课程 |

## B3. 目标结构

### B3.1 待生成页（0 门课，或点加号后）

```
┌──────────────────────────────────────────────┐
│                                    [语言|主题|设置] │  ← 安全区
│                                              │
│              OpenMAIC  问候语                 │
│   ┌────────────────────────────────────┐     │
│   │  说话就行：想学什么、学到什么程度…    │     │
│   │  （材料可拖入 / 点击上传）           │     │
│   │  [AgentBar]        [GenerationToolbar]│    │
│   └────────────────────────────────────┘     │
│                                              │
│   ┌ 从材料开始 ┐  ┌ 导入 PPTX ┐  ┌ 导入 zip ┐  │  ← 触摸友好，不靠拖拽
└──────────────────────────────────────────────┘
```

**要点**
- 输入区**垂直居中**（不是顶到 `pt-16`），键盘弹起时输入框与提交键必须仍在视口内
- 材料入口必须有**点击上传**通道，**拖拽只能作为增强**（`ImagePlus` / `Upload` 按钮已有，要确认在触屏可点、≥44px）
- 提交后不留在本页：`/generation-preview`（既有流程，不改）
- 若 `hasUsableLLMProvider()` 为假 → 显示"去设置模型"的引导（`app/page.tsx` 已 import 这个判断）

### B3.2 课堂库（≥ 1 门课）

```
┌──────────────────────────────────────────────┐
│ 我的课堂          [搜索] [新建文件夹]  [语言|主题] │  ← 吸顶，安全区
├──────────────────────────────────────────────┤
│ ┌─────────┐ ┌─────────┐ ┌─────────┐          │
│ │ 课程卡 1 │ │ 课程卡 2 │ │ 课程卡 3 │          │  ← 3 栏
│ └─────────┘ └─────────┘ └─────────┘          │
│ ┌─────────┐ ┌─────────┐ ┌─────────┐          │
│ │ 文件夹   │ │ 课程卡 4 │ │   ＋    │          │  ← 加号在末尾，同一网格
│ └─────────┘ └─────────┘ └─────────┘          │
└──────────────────────────────────────────────┘
```

**要点**
- 网格固定 **3 栏**（`grid-cols-3`），**删掉 `lg:grid-cols-4`**；竖屏是否降到 2 栏 → QB-2
- **加号是一格卡片**，与课程卡同尺寸同圆角，虚线边框 + 居中 `＋`，`aria-label` 见 B7；点它 → 待生成页
- 加号**永远排在最后**（folder 卡与课程卡之后），不参与排序、不进搜索、不可拖拽、不可删除
- 文件夹卡保留（它们是设备本地的真实功能），仍在课程卡之前
- 搜索 / 重命名 / 删除 / 移动文件夹**全部保留**，但：菜单入口改成**卡片上常显的 `⋯` 按钮**（≥44px），不依赖 hover；`draggable` 保留为桌面增强，不作为唯一通道
- 空态文案作废一半：库里不该再出现"还没有课程——在上方创建"（那时已经直接进待生成页了）。空文件夹的空态保留

### B3.3 路由形态（QB-1）

| 选项 | 做法 | 代价 |
|---|---|---|
| **A（推荐）** | 单路由 `/`，一个 `view: 'create' \| 'library'` 状态。首屏判定后渲染其中一种；加号把 `view` 切到 `create`（**不换路由**） | `start_url` 不用改；无路由跳转闪烁；但"待生成页"没有一个可分享的地址 |
| B | `/` = 库，`/new` = 待生成页，`/` 首屏按判定 `replace` | 可分享 `/new`；但会在 PWA 冷启动时多一次 `replace`，且首屏必须等异步列表才能决定去哪 |

**无论选哪个，加号与"0 门课"必须是同一个渲染面** —— 否则会得到两套输入区，且必然漂移。

## B4. 首屏判定（这是 Part B 唯一的技术难点）

`listStages()` 是**异步**的（`lib/utils/stage-storage.ts:801`，IndexedDB 或 HTTP）。所以"有没有课堂"不能在首帧知道。

要求：

1. **不许闪**：解析期间渲染**中性启动屏**（背景 + 品牌 + 骨架），而不是先画库再跳到待生成页（或反之）。跳过这一步会得到"回访用户看到输入框闪一下再变列表"的廉价感
2. **快路径**：把上次的结论写进 `localStorage`（例如 `openmaic.hasClassrooms`），首帧用它直接画对的那个面，异步结果回来再校正。**注意**：localStorage 是 ITP 7 天会删的 script-writable storage，所以它只能当**加速提示**，不能当真相
3. **失败不能装成空**：`listStages()` 抛错时（`stage-storage.ts` 是 `throw error`）**不能**当作 0 门课 → 否则一个网络故障会把回访用户丢进待生成页，看起来像"我的课全没了"。要渲染错误态 + 重试
4. 判定结果要与 `listStages()` 的**同一次结果**绑定（别调两次）

## B5. 视觉与触摸规格（Part B）

| 项 | 值 |
|---|---|
| 容器 | `min-h-[100dvh]`（已有），**不引入** `overflow-hidden` 固定高度 —— 库要能滚 |
| 页面内边距 | 竖屏 `px-4`，横屏 `px-8`；底部 `pb-[max(1rem,env(safe-area-inset-bottom))]` |
| 顶栏 | 吸顶需要 `pt-[max(0.75rem,env(safe-area-inset-top))]`；右上胶囊从 `fixed top-4` 改为安全区感知 |
| 课程卡 | 缩略图 `aspect-[16/9] rounded-2xl`（已有）；**卡内文字竖屏 ≥12px**；整卡可点区域 ≥ 88px 高 |
| 加号卡 | 与课程卡**同宽同高**，`border-2 border-dashed border-border/60 rounded-2xl`，`＋` 图标 28px，`hover/active` 有背景反馈 |
| 触摸目标 | 所有图标按钮 ≥ 44×44（今天 `⋯`/删除/重命名多为小图标 + hover） |
| 拖拽 | 保留 `draggable`，但**每个拖拽能做的事都必须另有一个点击入口** |
| 键盘弹起 | 待生成页提交键在 `visualViewport` 缩小时仍可达（真机待测 —— `design/ipad-handoff.md` 的「分屏 / Stage Manager」一项未测） |

## B6. 组件契约（Part B）

| 动作 | 文件 | 说明 |
|---|---|---|
| 新增 | `components/classroom/library/new-classroom-tile.tsx` | 加号卡。props：`{ label, onClick }`。`data-testid="new-classroom-tile"` |
| 新增 | `components/classroom/library/library-grid.tsx`（可选） | 只在 `app/page.tsx` 继续膨胀时才拆；**不强制** |
| 改 | `app/page.tsx` | 引入 `view` 状态与判定；网格改 3 栏；加号卡入列；`⋯` 常显；安全区 |
| 改 | `components/classroom/ClassroomCard`（在 `app/page.tsx:1653` 内联） | 加 `⋯` 按钮；hover-only 的 overlay 改为点击展开 |

> `app/page.tsx` 是上游核心文件。**能不动就少动**：优先"加一个 view 状态 + 加一格加号卡 + 改网格列数"，不要把 1896 行拆成新架构 —— 那是把 fork 变重写（`AGENTS.md`）。

## B7. i18n（Part B）

| key | zh-CN 建议 |
|---|---|
| `classroom.newClassroom` | 新建课堂 |
| `classroom.myClassrooms` | 我的课堂 |
| `classroom.libraryLoadFailed` | 课程列表加载失败 |
| `classroom.libraryRetry` | 重试 |
| `home.createTitle` | 想学点什么？ |
| `classroom.cardMenu` | 更多操作 |

已有的复用：`classroom.recentClassrooms`（若改文案为「我的课堂」需同步 12 locale）、`classroom.emptyLibraryHint`（**待生成页不再需要它**，保留给空文件夹场景时确认没有残留引用）。

**12 个 locale 全要**（`lib/i18n/locales.ts` 的 `supportedLocales`）。

## B8. 测试与验收（Part B）

| 层 | 钉住什么 |
|---|---|
| 单元 | 加号卡：渲染、点击回调、`aria-label`、不可拖拽 |
| 集成 | `app/page.tsx` 的判定：0 门课 → 只渲染待生成面（无网格）；≥1 门 → 只渲染库面（无输入区）；`listStages` 抛错 → 错误态 + 重试，**不是**待生成页 |
| 集成 | 点加号 → 切到待生成面且**不丢失**已加载的列表状态 |
| 视觉/可达 | 触摸目标尺寸断言（`getBoundingClientRect`）对 `⋯` / 加号 / 提交键 |

**验收**

- [ ] 全新设备（清空 IndexedDB）打开 `/` → **直接是待生成页**，看不到网格
- [ ] 有 1 门课 → **直接是课堂库**，看不到输入区；3 栏；末尾是加号
- [ ] 点加号 → 待生成页；返回（浏览器返回键）语义合理（QB-1 决定 A 还是 B）
- [ ] 首屏不闪：解析期间是中性启动屏，不是"库 → 待生成页"或反向
- [ ] `listStages()` 失败 → 错误态 + 重试，不显示"还没有课程"
- [ ] 课程卡的 `⋯`（重命名/删除/移动到文件夹）**在纯触屏上可完成全流程**
- [ ] 横竖屏切换，3 栏与安全区都不遮挡内容
- [ ] 暗色下加号卡、卡片菜单正常

---

# Part C · 需要拍板的问题

## Part A

### QA-1 · 横屏要不要也有 `[课件 | 白板]` 分段控件？

- **现状**：仅竖屏（`PlaybackChromeRoot.tsx:1679`）；横屏只有工具栏 24px 铅笔
- **原型 D**：横竖屏都有
- **建议**：**两种方向都显示**，并**保留**铅笔（白板打开时它的语义是"最小化"，不重复），两者共享同一状态
- **反方**：M3-3 的注释明确写过"横屏已有传输控件，第二个控件是同义噪声"

### QA-2 · 白板占舞台框还是占满窗格？

- **现状**：16:9 框内 overlay（`canvas-area.tsx:124-131`）
- **原型 D**：占满窗格 —— 但那是**占位方框**（见 `design/ipad-prototype.md` 桩清单），不是真实白板
- **建议**：**保持 16:9 框内**。改占满要动真实 `Whiteboard` 的坐标系语义，风险高于收益，且不改变"翻面"的可理解性

### QA-3 · 竖屏的 `Roundtable` 怎么办？（**已实测，比原先估计的小**）

今天竖屏舞台 tab 含 `Roundtable` 的 192px 页脚，它同时承担：传输控件、讨论输入框、实时气泡、**主动讨论卡（Join/Skip）**。

**先在草图里量了一遍（无头 Chromium，768×1024）**：

| | 课件尺寸 | 舞台区高度 |
|---|---|---|
| A · 保留 `Roundtable` | **704 × 396** | 552 |
| B · 只要播放坞 | **704 × 396** | 744 |

**课件尺寸完全相同。** 因为竖屏下课件是**被宽度卡住**的（768 − 内边距 → 16:9 只能到 396 高），不是被高度卡住。

→ 所以 QA-3 **不是空间取舍**，它其实只问一件事：**竖屏的「课堂」标签里要不要一个讨论输入口？**

- **A（保守）**：保留 `Roundtable`。代价只是**一块与「讨论」标签重复的面板**常驻在课件下方
- **B（推荐）**：竖屏舞台 tab 不渲染 `Roundtable`，改渲染 `TransportDock`。讨论走「讨论」tab。代价：**主动讨论卡（Join/Skip）在竖屏没有落点**（缓解：标签栏 `badges={{talk: chatIsStreaming}}` 已有）
- **C**：给 `Roundtable` 加 `compact` 变体 → 要动 2193 行的 `roundtable/index.tsx`，超出范围

**建议 B** —— **已实现，但 spec 原本的缓解措施是错的**，见下。

#### 实现时发现的真问题（原文写“标签栏 badge 已有”就够，是错的）

`lib/playback/engine.ts:714` 说得很清楚：**讨论触发时引擎就停在那里**，等 `confirmDiscussion()` 或 `skipDiscussion()`。
而自动跳过（`DISCUSSION_AUTO_SKIP_MS`）是 **`ProactiveCard` 自己的计时器**（`components/chat/proactive-card.tsx:96-118`），
全仓只有 `Roundtable` 渲染那张卡（`:1112 / :1270 / :2039`）。

→ **竖屏不渲染 `Roundtable` 而不管这张卡，课就会永远停住。** 标签栏的 `badges` 只画个点，不会调 `skipDiscussion`。

**所以 B 的正确形状是：dock 同时托管那张卡**（`TransportDock.anchorRef` 就是给它的挂载点，卡是 portal + fixed，
锚在 dock 上方）。`PlaybackChromeRoot` 在竖屏自己渲染 `ProactiveCard`，
`onSkip → engineRef.current.skipDiscussion()`、`onListen → confirmDiscussion()`。
有一条集成测试钉住“竖屏触发讨论后 skip 真的到达引擎”。

#### B 的剩余代价：这些控件在竖屏变成不可达

`Roundtable` 的工具栏是**一个整体**（`hideToolbar` 这样的粒度它没有），所以整个 24px 图标行在竖屏消失。
丢失清单（竖屏 + playback）：**音量/静音、播放倍速、自动播放、演示（全屏）切换、课件元素拾取**。
分段控件接替了白板开关，标签栏接替了侧栏/讨论开关，但上面那五项**没有接替者**。

→ **待定**：dock 上加一个 `⋯` 溢出入口（小 sheet 装这五项），或者给 `Roundtable` 加 `compact` 变体。
在定下来之前，竖屏是用不了这五项的。

### QA-5 · 「老师翻到白板了」用圆点还是文字胶囊？

spec 的 INV-3 只写了圆点。但草图上两种都画了 —— **圆点在 768px 宽的竖屏上很难被注意到**，
而「学生不知道老师翻到白板了」正是这个提示唯一要解决的问题。

- **圆点**（现状 spec）：不占横排空间，但可能等于没提示
- **文字胶囊**（草图上「老师翻到白板了」）：明确，代价是横排空间（分段控件旁边要放得下）

**建议**：两者并存 —— 圆点常驻，**首次**推荐时额外用一次性的文字提示（带 auto-dismiss），不常驻。需要你定。

### QA-4 · 手势是否对鼠标生效？

**建议只对 `touch`/`pen` 生效**。桌面指针拖 64px 是常规操作，误触翻面比"少一个入口"更糟。若 QA-1 定为两向都有控件，手势可进一步收敛为"仅竖屏 + 仅触控"。

## Part B

### QB-1 · 单路由 view 状态，还是 `/` + `/new` 两个路由？

见 B3.3。**建议 A（单路由）**：`start_url` 不用改、无跳转闪烁；代价是待生成页没有可分享地址。

### QB-2 · 竖屏也是 3 栏吗？（**已实测**）

| 竖屏栏数 | 每格 | 缩略图 |
|---|---|---|
| 2 栏 | **361 × 255** | 361 × 203 |
| 3 栏 | **236 × 184** | 236 × 133 |

实测比我原先估的乐观：**3 栏下课程名仍能一行放下，加号卡也可用** —— 所以 3 栏**不是不能做**。
真正的代价是**触摸密度**：40px 的 `⋯` 按钮会占掉 236px 卡宽的 17%。

- **建议**：横屏 3 栏（照你说的），竖屏也用 3 栏 —— 先做出来在真机上试；若嫌挤再降到 2 栏（一行 CSS）
- 不再建议"竖屏必须 2 栏"：草图上看不出必须的理由

### QB-3 · 文件夹（Folders）在这个 IA 里怎么放？

文件夹是设备本地的真实功能，且与课程卡同格。加号卡"永远排最后"与"文件夹在课程卡之前"这两条要一起确认顺序：

**建议顺序**：`文件夹卡 → 课程卡（按 updatedAt 降序）→ 加号卡`。

### QB-4 · 待生成页是"同一页的事"还是独立设计？

原型四个变体都没讲第一屏。本 spec 只要求**保持现有输入区能力不变**（`AgentBar` + 材料上传 + `GenerationToolbar`）并做 iPad 适配，**不重新设计视觉**。若你要的是重新设计，那是独立的一份 spec。

## 公共

### QC-1 · 「有没有课堂」用哪个信号？

- `listStages()`（本地 Dexie / 服务端 owner-scoped）—— 权威，但异步
- 你确定这门课"生成过"是指**已完成**还是**点过生成**？今天 `/generation-preview` 期间课程可能还没落库。若按"点过生成"判定，需要一个额外的本地标记

**建议**：按 `listStages()` 的**非空**判定（完成才出现），并把上次结论缓存进 localStorage 做首帧加速（B4.2）。

### QC-2 · 首屏判定与 owner 身份的关系

`listStages()` 按浏览器 owner cookie 分区（`withRequestOwnerId`）。**A2HS 独立窗口与 Safari 标签页是同一个 origin、同一个 owner**，所以身份一致；但**换设备/清站点数据后，列表会空**，用户会被丢回待生成页。这是今天的既有行为，spec 只要求它在 UI 上不吓人（错误态 ≠ 空态，B4.3）。

---

# Part D · 分期、变更面、验证

## D1. 分期（4 个 PR，每个可单独回滚）

| PR | 内容 | 文件 | 风险 |
|---|---|---|---|
| **PR-1** | 播放坞 + 触摸尺寸（A-G3/G4/G5） | `transport-dock.tsx`（新）、`PlaybackChromeRoot.tsx`、12 × locale、测试 | 低（无新交互） |
| **PR-2** | 跨方向分段控件 + 竖轴手势（A-G1/G2） | `use-surface-gesture.ts`（新）、`PlaybackChromeRoot.tsx`、两处 `data-gesture-exempt`、测试 | 中（手势） |
| **PR-3** | 入口与课堂库的拆分（Part B 结构） | `app/page.tsx`、`new-classroom-tile.tsx`（新）、12 × locale、测试 | **中高**（动上游核心页） |
| **PR-4** | 课堂库的触屏可达性（B2.1 五个缺陷） | `app/page.tsx`（卡片菜单、安全区、3 栏）、测试 | 低 |

**顺序理由**：PR-1 无新交互；PR-2 是 D 的竖轴，单独可回滚；PR-3 是 IA 变更，PR-4 是它上面的可用性修补 —— 分开是为了让"IA 变错了"和"iPad 上点不到"能各自回滚。

**收尾**（M3 完成后，与本 spec 分开）：按 `design/ipad-prototype.md` 的「时序」—— ① 四个变体提交到一次性分支 → ② 删 `app/prototype/`、`components/prototype/`、`package.json` 的 `prototype:ipad` → ③ 回填分支名。

## D2. 变更面总表

| 文件 | PR |
|---|---|
| `components/classroom/ipad/transport-dock.tsx` | 新 · PR-1 |
| `lib/hooks/use-surface-gesture.ts` | 新 · PR-2 |
| `components/classroom/library/new-classroom-tile.tsx` | 新 · PR-3 |
| `components/edit/PlaybackChromeRoot.tsx` | PR-1、PR-2 |
| `components/scene-renderers/InteractiveIframeHost.tsx` | PR-2（一个属性） |
| `components/whiteboard/index.tsx` | PR-2（一个属性） |
| `app/page.tsx` | PR-3、PR-4 |
| `lib/i18n/locales/*.json` ×12 | PR-1（dock）、PR-3（库） |
| `tests/**` | 见下 |
| **不改** | `lib/store/canvas.ts`、`canvas-area.tsx`、`canvas-toolbar.tsx`、`roundtable/index.tsx`、`scene-sidebar.tsx`、`chat-area.tsx`、`app/manifest.ts`（`start_url` 已是 `/`） |

## D3. 验证命令

```bash
pnpm format
pnpm lint --fix
npx tsc --noEmit

pnpm test tests/components/classroom tests/hooks/use-media-query.test.ts
pnpm test tests/components/edit/playback-chrome-root-element-reference-owner.test.ts
pnpm test tests/i18n
pnpm test tests/classroom tests/components      # M3-2/M3-3 的 197+ 用例不许红

# 对照
#   原型  http://localhost:3000/prototype/ipad-classroom?variant=D
#   课堂  http://localhost:3000/classroom/<id>
#   入口  http://localhost:3000/
```

> 起 dev server 前先 `ss -ltnp | grep -E ":300[0-9]"`（**别用 `lsof`**，本机不可靠）。课堂页在本机浏览器会停在 "Loading classroom…"（既有问题，`git stash` 到 `b775f8b` 同样复现），**别把"没渲染出来"当回归**。目视验收请用真机 iPad。

## D4. 待补的实现测试清单

| 文件 | 层 | PR |
|---|---|---|
| `tests/components/classroom/ipad-shell-components.test.ts`（扩写） | 单元 | PR-1 |
| `tests/hooks/use-surface-gesture.test.ts` | 单元 | PR-2 |
| `tests/components/edit/playback-chrome-root-element-reference-owner.test.ts`（扩写，复用已有全部 mock） | 集成 | PR-1/2 |
| `tests/i18n/ipad-dock-locales.test.ts` | i18n（12 locale） | PR-1 |
| `tests/classroom/library-entry.test.ts`（新） | 集成 | PR-3 |
| `tests/i18n/library-locales.test.ts` | i18n（12 locale） | PR-3 |
| `tests/classroom/library-touch-targets.test.ts`（新） | 可达性 | PR-4 |

---

## 相关

- [`mockups/ipad-pwa-screens.html`](./mockups/ipad-pwa-screens.html) — **可交互的界面草图**（单文件，无依赖）。每个待拍板的选项都在上面能切
- [`ipad-prototype.md`](./ipad-prototype.md) — 四个变体、为什么选 D、结论记录与桩清单
- [`adr-0001-ipad-client-and-server-api.md`](./adr-0001-ipad-client-and-server-api.md) — D1–D7，尤其 D1（为什么是 PWA）与 D6/D7（白板归属）
- [`ipad-handoff.md`](./ipad-handoff.md) — 里程碑状态、下一步、坑
- [`../AGENTS.md`](../AGENTS.md) — fork 的接缝规则；`../CONTRIBUTING.md` — 分支/提交/CI

---

# Part E · 实现记录

| PR | 内容 | 状态 |
|---|---|---|
| PR-1 | 播放坞 `TransportDock`（A-G3/G4/G5）+ 竖屏不再挂 `Roundtable`（QA-3=B） | ✅ |
| PR-2 | 分段控件跨方向（QA-1）+ 竖轴手势 `useSurfaceGesture`（A-G1/G2） | ✅ |
| PR-3 | 入口与课堂库拆分（Part B） | ⬜ |
| PR-4 | 课堂库触屏可达性 | ⬜ |

## 已落地时的三处判断（与原文不同或原文没写）

1. **QA-3 的缓解措施原文是错的**，见上方 QA-3：不托管 `ProactiveCard` 会让引擎永久停住。已由 dock 托管，并有集成测试钉住。
2. **QA-4 按「仅竖屏 + 仅触控」收敛**，比原文更窄。理由：横屏的 stage 窗格里有 `Roundtable` 可滚动的讨论列表，
   纵向 pan 比一个「分段控件已经提供了的动作」更重要。所以 `touch-none` 与手势都只加在竖屏。
3. **`sceneViewerHeight` 那个内联 `height` 是失效的。** canvas 盒同时有 `flex-1`（`flex-basis: 0%`），
   在列向 flex 容器里 **basis 覆盖 height** —— 已用无头 Chromium 实测（600px 容器：80+40+288+192，零溢出）。
   所以横屏加分段控件不会挤出布局。算式已补上分段控件的高度，注释写明了真正生效的是 flex。

## 竖屏仍然缺的（B 的代价，未解决）

音量/静音、播放倍速、自动播放、演示切换、课件元素拾取 —— 这五项在竖屏不可达，见 QA-3 末尾。
