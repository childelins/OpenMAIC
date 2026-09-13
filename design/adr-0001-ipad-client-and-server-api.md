# ADR-0001 · iPad 客户端形态与服务端 API 化

- 状态：**已决定（Accepted）**
- 日期：2026-09-13
- 决定者：产品负责人
- 依据：M0 尖刺实测，见 [`ipad-spike-findings.md`](./ipad-spike-findings.md)；课堂外壳原型，见 [`ipad-prototype.md`](./ipad-prototype.md)

---

## 背景

以 OpenMAIC 为底座，做一个**优先支持 iPad 的交互式教育软件**，需要账号系统；学生**不仅能看，还要能自己一句话生成课堂**（对齐网页端体验）。

底座现状（已核实）：

- Next.js 16 + React 19 单体应用，69 个 route handler，客户端与服务端耦合
- 存储层 `@openmaic/storage` 已是可插拔后端设计，HTTP 契约齐全
- 认证是 development-only 占位（`lib/persistence/server-auth.ts`），上游注释明确要求生产替换
- 前端桌面优先：无 manifest / service worker，`max-md:` / `max-sm:` 出现 0 次
- 官方文档与开源实现存在系统性落差（实测确认三处，见下）

---

## 决定

### D1 · iPad 客户端形态 = PWA，复用服务端渲染的现有前端

**服务端 API 化的目的是解耦与安全边界，不是为了更换客户端实现。**

理由：播放引擎（`lib/playback` 1,651 行 + `lib/action` 902 行）与课堂渲染组件（`components/scene-renderers` 10,215 行等）**没有发布为 npm 包**，只有 `dsl` / `renderer` / `storage` / `generation` / `editor` / `importer` 六个包已发布。自建瘦客户端需要抽取约 **20k LOC**（最小课堂）到 **45k LOC**（含 PBL/对话），而这个投入换来的客户端形态收益尚未被验证。

因此当前**不抽包**。待服务端 API 契约稳定后，客户端形态成为一个随时可换的决策，而不是现在必须赌对的方向。

### D2 · 学生可自主生成，因此配额与服务端驱动生成是前置条件

学生在 iPad 上输入一句话即生成课堂。这带来两项硬要求：

1. **配额与限流必须实现** —— 否则这是一个无上限消耗 LLM 的开放端点
2. **生成必须服务端驱动** —— iPadOS 会挂起/丢弃后台标签页，而现有生成链路由浏览器驱动

### D3 · 服务端持 provider key；生产环境下忽略客户端凭据

不能要求初中生填写 OpenAI key。服务端配置 provider 是唯一可行形态。

**注（事后核实）**：“忽略客户端凭据”这件事**已经实现了** —— 服务端托管的 provider 的 key/baseUrl 早已是权威的（`lib/server/provider-config.ts:603`、`resolve-model.ts:104,108`）。因此这条决定不产生改造工作，实际工作落在 D2/M1-2 的另一半：**服务端必须能自己选模型**（`DEFAULT_MODEL` / `MODEL_ROUTES`），否则遵守文档契约的客户端会 100% 失败。

**遗留待决**：是否允许 unmanaged/BYOK provider（客户端指定服务端未配置的 provider 并自带 key）。这不是漏洞也不是成本风险（学生自己付钱），是产品策略。

### D4 · 优先自托管，不以 Vercel 为默认目标

生成路径依赖文件系统与长任务（见实测 Q4），serverless 无法托管。`docker-compose.yml` 已有 Postgres profile。

### D5 · 账号身份走既有接缝，不新增身份体系

`lib/server/agent-runtime/owner.ts:44` 的第三个参数就是账号接入点：

```ts
export function resolveRequestOwnerId(req, responseHeaders, authenticatedOwnerId?): string {
  if (authenticatedOwnerId) return authenticatedOwnerId;
  // 否则 anon:<uuid>，写 HttpOnly cookie
}
```

当前身份 `anon:<uuid>` 已经分区了课程所有权（`stage_meta.owner_id`，带索引）、课程文档、上传材料、agent session、个人历史。账号系统只需传入 `user:<id>`，下游自动按账号隔离。

### D6 · iPad 课堂外壳采用「双栏 + 垂直翻转」；白板可见性由学生自主

课堂外壳采用原型变体 **D**（详见 [`ipad-prototype.md`](./ipad-prototype.md)）：横屏双栏（课件 + 常驻上下文栏）、竖屏折叠为底部标签栏、常驻播放坞带进度条，舞台窗格多一根「课件 ↔ 白板」的垂直轴（可见分段控件 + 上滑/下滑手势）。

**白板可见性：学生自主，老师翻只是推荐。**

这条看似只是 UI 措辞，实际改变了状态模型。现状是一个**单值**状态：

```ts
// lib/chat/pi/whiteboard-visibility.ts
WhiteboardVisibility = 'open' | 'closed' | 'unknown'
```

而老师翻白板的动作（`lib/playback/engine.ts` 的 `isWhiteboardPlaybackAction`）**直接就是**学生看到的值 —— 即当前是老师驱动模型。学生自主之后需要拆成两态：

| 态           | 含义                                     | 出处                |
| ------------ | ---------------------------------------- | ------------------- |
| 老师的推荐   | 播放引擎推着走，随播放进度变化           | 现有 playback action |
| 学生的实际视图 | 学生自己的选择，**不被推荐覆盖**       | 新增                |

落地时必须同时定下三件事，否则会变成隐式行为：

1. 学生的覆盖是否**跨场景保持**，还是每场景重置为跟随推荐
2. 「推荐」在 UI 上如何表达（至少能告知「老师翻到白板了」而不抢走屏幕）
3. 学生未做选择时的默认态 —— 建议**跟随推荐**，这是「推荐」而非「强制」的自然读法，也让默认体验与现状一致

**否决的方案**：老师强制控制白板（学生只能跟着翻）。否决理由：课堂不是广播，学生需要能停在课件上多想一会儿。

### D7 · 保留 C 的竖轴、否决 C 的横轴

原型变体 C 的两个手势轴不同命运，理由是代码库的实际约束而非审美：

**横轴（横滑翻场景）不采纳：**

1. 交互式场景跑在 iframe 里（`components/scene-renderers/InteractiveIframeHost.tsx`），自带平移/缩放/绘制，会吞掉手势或与内容抢手势
2. 交互式场景是真实存在的：`lib/types/widgets.ts` 的 widget 类型含 `simulation`，diagram type 含 `flowchart` / `mindmap` / `hierarchy` / `system`
3. 横滑不可发现，而场景列表还回答了「一共几节、我在哪」

**竖轴（上滑翻白板）采纳：**

白板在代码里就是一等独立状态（`WhiteboardVisibility` 按 learnerKey 查询），「课件 ↔ 白板」是同一内容的不同模式而非一次导航。

**对 C 的改进**：C 的竖轴是纯手势（不可发现）；D 补上了可见的分段控件，**手势保留、可供性补上**。

---

## M1 执行顺序（顺序本身是决定）

| 序 | 项 | 依赖关系 |
|---|---|---|
| 1 | **补服务端模型选择**（`DEFAULT_MODEL` / `MODEL_ROUTES`）+ 定下 BYOK 策略 | — |
| 2 | 配额与限流 | 依赖 1（要按调用者计数） |
| 3 | Bearer 认证 | 依赖 2（身份载体目前只有 cookie） |
| 4 | 生成服务端化 | 独立，iPad 长任务体验的前提 |
| 5 | usage 落库 | 依赖 2（否则配额重启即清零） |
| 6 | 账号身份 | 依赖 3 |

**1 → 2 → 3 是一条链，必须同批做。** 拆开做会得到"按 cookie 计数、非浏览器客户端全部 401"的半成品。

具体到第 1 项的第一小步（已实测可通、零代码改动）见 [`ipad-handoff.md`](./ipad-handoff.md)。

---

## 实测依据（摘要）

完整数据见 [`ipad-spike-findings.md`](./ipad-spike-findings.md)。

| 项 | 结果 | 缺口 |
|---|---|---|
| Bearer 认证 | ❌ 未实现。三臂对照：Bearer 与匿名均返回 401，逐字相同 | M1-1 |
| 服务端模型选择 | ❌ `DEFAULT_MODEL` 为空时 **100% 失败**；补上后零代码改动即跑通 | M1-2 |
| 服务端凭据权威性 | ✅ **已实现**（早先误报为缺口，已更正） | — |
| 能力清单准确性 | ⚠️ 会虚报：只过滤 `disabled`，不检查 key 是否存在 | 待办 |
| 配额 | ❌ 完全不存在（无任何限流头、无 403 分支） | M1-3 |
| 生成产物 | ❌ 落文件系统，**且 Postgres 明明可达** —— 是设计选择而非依赖缺失 | M1-4 |

**三处文档—实现矛盾**（`skills/openmaic/references/live-demo.md` / `generate-flow.md` 承诺但开源仓库未实现）：Bearer 认证、每日配额、服务端模型回退。其中第三处最严重 —— **严格遵守文档的客户端也会 100% 失败**。

### 被实测推翻的假设

最初判断"本机无 Postgres，所以生成路径写文件系统是环境限制"。实测发现 **5432 在监听且可达**，`/api/stages` 带 cookie 返回 `200 {"stages":[]}`。因此 fs 存储是**刻意的设计选择**，修它不会撞环境问题 —— 这让 M1-4 的可执行性显著提高。

---

## 已否决的方案

| 方案 | 否决理由 |
|---|---|
| **P2 自建瘦客户端**（`@openmaic/renderer` + 自写外壳） | 需先抽 `lib/playback` + `lib/action`（约 2.5k LOC，依赖干净可行），但 C 层契约化成为硬前置，多花 2–3 周；收益未验证前不值得 |
| **P3 原生客户端**（SwiftUI / RN） | `@openmaic/renderer` 是 React 组件库，课堂渲染要重做；成本最高 |
| **BYOK（学生自带 key）** | 用户群是学生，不可行 |
| **离线优先（离线为数据源）** | 与服务端 API 结合的诉求冲突。修正为：**离线是服务端 API 响应的缓存层，不是数据源** |
| **以 Vercel 为默认部署** | 生成路径依赖 fs 与长任务，需先完成 M1-4 队列化 |

---

## 后果

**正面**

- 复用全部核心资产（生成管线、LangGraph 编排、回放引擎、动作引擎、DSL/渲染器），不做重写
- 账号系统工作量小：一个参数 + 五个授权函数 + per-asset owner
- 服务端 API 化完成后，未来加原生客户端、第三方接入、agent 集成共用同一批契约

**代价与未决项**

- 生成从"浏览器驱动"翻转为"服务端驱动 + 订阅"是 M1 的主要改造面
- iPad 触屏缺口需在 M3 处理：编辑器用 HTML5 DnD（触屏不触发，但**学生路径有按钮兜底**）、`h-screen` 布局、无 safe-area、无 manifest、iOS 音频自动播放限制
- **待真机验证**：`navigator.storage.persist()` 在 A2HS 下的返回值（决定离线缓存是否成立）、切后台的标签页挂起窗口（决定 M1-4 是硬前置还是可延后）

---

## 相关

- [`ipad-handoff.md`](./ipad-handoff.md) — **会话交接，新会话从这里开始**
- [`ipad-spike-findings.md`](./ipad-spike-findings.md) — M0 尖刺完整实测数据
- [`ipad-prototype.md`](./ipad-prototype.md) — iPad 课堂外壳原型（变体 D 已选定；含结论记录与实现后果）
- `app/prototype/ipad-classroom/` — 原型（一次性；保留至 D 落地，作为 M3 的设计参照）
- `scripts/spike-api-contract.mjs` — 契约探针（一次性）
