# iPad 项目 · 会话交接

**这是新会话要读的第一份文件。** 读完它，再按下面「阅读顺序」看另外三份。

---

## TL;DR

| | |
|---|---|
| 底座 | OpenMAIC fork（Next.js 16 + React 19 单体应用） |
| 客户端形态 | **iPad = PWA 复用现有前端**；服务端 API 化是为了解耦与安全边界，**不是为了换客户端**（ADR D1） |
| 已决定 | 课堂外壳用原型变体 **D**（双栏 + 垂直翻转）；白板可见性**学生自主**，老师翻只是推荐（ADR D6/D7） |
| 已实测 | 服务端 API 有三个硬缺口：Bearer 未实现、无配额、生成落本地磁盘（见 findings） |
| **下一步** | **M1-2b**：决定是否允许 BYOK/unmanaged provider（是决策，不是改码）。之后 **M1-3 配额**（与 M1-1 同批） |
| 已完成 | **M1-2a ✅**：`DEFAULT_MODEL=qwen:qwen3.7-plus`，零代码改动，已端到端复测通过（findings §3） |
| git | M0 产物**已提交**（`f9b4867`、`32d29a6`），工作区干净。`.env.local` 不入库（gitignored）|

---

## 阅读顺序

| 文件 | 读它来回答什么 |
|---|---|
| `design/ipad-handoff.md`（本文） | 现在在哪、下一步做什么、环境怎么跑 |
| `design/adr-0001-ipad-client-and-server-api.md` | 定了哪些事、为什么、否决了什么（D1–D7） |
| `design/ipad-spike-findings.md` | M0 实测数据、M1 工作清单、已知的坑 |
| `design/ipad-prototype.md` | 四个原型变体、为什么选 D、白板决定的实现后果 |

---

## 下一步动作

### M1-2b · 确认 BYOK 策略（决策，不是改码）← 从这里开始

如果客户端指定一个服务端**没有**配置的 provider（例如 `x-model: openai:gpt-5` 而服务端无 openai 条目），会落到 unmanaged 分支、用客户端自己的 key。这**不是漏洞也不是成本风险**（学生自己付钱），但它是产品策略：

- 允许 → 高级用户可以自带 key，什么都不用做
- 不允许 → 需要在 `resolveModel` 里加一条显式拒绝（形如现有那条 bedrock 门禁，`resolve-model.ts:106`）

**建议先允许，观察。** 学生产品里自带 key 的不是攻击者，是重度用户。

定了这条，剩下的 M1 顺序就单纯是执行：**M1-3 配额 → M1-1 Bearer → M1-4 生成服务端化 → M1-5 usage 落库 → M1-6 账号身份**。注意 **1→2→3 是一条链**（配额要按调用者计数 → 需要 Bearer → Bearer 不存在），拆开做会得到"按 cookie 计数、非浏览器客户端全部 401"的半成品。

---

### ✅ M1-2a · 让服务端自己选模型（**已完成**，2026-09-13）

**问题**：`lib/server/resolve-model.ts:65`，`stageModel`（仅 `maic-agent-driver` 有路由）、`params.modelString`（客户端 x-model）、`DEFAULT_MODEL`（空）三者皆空 ⇒ 服务端**必须**让客户端告诉它用哪个模型。但 `skills/openmaic/references/generate-flow.md` 明令：

> Do not rely on request-time model or provider override parameters.

**所以严格遵守文档的客户端会 100% 失败。**

**改动**（已实测：补上即可端到端跑通，零代码改动）

```diff
# .env.local:429
-DEFAULT_MODEL=
+DEFAULT_MODEL=qwen:qwen3.7-plus
```

**已落地并复测通过**：`status=succeeded`、`scenesGenerated=2/2`、`classroomId=yPLJNVIoHE`，调用方只带 auth cookie。证据与用时（9m16s）见 findings §3 Q2c。

**为什么先只改这一行**：`LLM_STAGES` 有 **21 个 stage**，只有 `maic-agent-driver` 有路由，其余 20 个全靠 `DEFAULT_MODEL` 兜底。先立个"地板"，之后要按成本/质量做分阶段路由是独立的一步（`MODEL_ROUTES` 支持 `{model, api, thinking}` 形状）。

**不要**把 `DEFAULT_MODEL` 直接写死进代码。`resolve-model.ts:60` 的注释说明了刻意的取舍：

> There is intentionally no hardcoded model fallback — if nothing resolves we fail loud rather than silently pick a vendor default.

这个取舍是对的，要保留。缺的是**部署配置**，不是代码回落。

**副产品**：本次复测把探针自己的两个缺陷也测出来了（轮询预算把成功报成 ❌；拿探针环境冒充服务端环境）—— 两者均已修，见 findings §6.1。

---

### M1-2 的真实范围比我早先说的**小得多**（这是上一步的结论，保留在此）

我在早先的会话和文档里把 M1-2 描述成「剥离客户端 BYOK 凭据」。**核对代码后确认那是错的**：

```ts
// lib/server/provider-config.ts:603
function resolveSectionApiKey(section, providerId, clientKey?) {
  const entry = getConfig()[section][providerId];
  if (entry) return entry.apiKey || '';   // managed: server key is authoritative
  return clientKey || '';                  // unmanaged: client-supplied key only
}
```

**服务端托管 provider 的凭据已经是权威的**，客户端传的 `apiKey` / `baseUrl` 早已被忽略（`resolve-model.ts:104,108` 与 `resolveSectionBaseUrl:613` 都做了 managed 判断）。

所以 M1-2 拆成两件小事：

1. **M1-2a**（上面 ✅）：补服务端模型选择 —— 唯一会让客户端**失败**的缺口
2. **M1-2b**（开头）：决定**是否允许 unmanaged/BYOK provider** —— 纯策略，已无剩余机制工作

---

## ✅ 已复核：「能力清单虚报」这条**也是错的**（两轮都错在同一处）

findings §3 先写「服务端持有可用凭据：anthropic、qwen」，然后我改成「只有 `qwen` 有 key，listing **虚报**」。**修正后的结论：listing 是准确的，两个都有凭据。**

机理（比结论值钱）：

```
/proc/47804/environ   (47804 = next-server，用 ss 定位，不是 lsof)
  ANTHROPIC_API_KEY: set (length 67)   ← 来自 shell 环境
  QWEN_API_KEY:      UNSET             ← 来自 .env.local（Next 在进程内加载，不进 exec env）
```

`@next/env` 加载 `.env.local` 时**不覆盖** `process.env` 里已存在的变量。所以生效的 key = **进程环境 ∪ `.env.local`，冲突时进程环境赢**；`.env.local:29` 那个空值永远不参与。

**由此得到一条通用规则**：判断「服务端有没有 X」必须打到**进程**上。`.env.local:29` 是空的这个事实，与「服务端有没有 anthropic key」**无关**。

其余待办已处理（findings §3、§6.1）：

- ✅ 探针增加了 key 存在性交叉校验，且**读服务端进程的环境**而不是探针自己的（拿不到就报 `unverified`）
- ✅ 探针的 8 分钟轮询预算已提到 20 分钟，且超时不再报 ❌ 而是报 `info`（旧行为把一次**成功**的 9m16s 生成报成了失败）
- ⬜ （仍开放）是否让 `enabledProviderIds` 把「有条目但无凭据」也算作不可用 —— 会改动全局语义，需先确认没有调用方依赖当前行为。**优先级低**：本机不存在这种 provider，且它对 iPad 客户端的影响是“UI 能选、点了报错”，不是安全或成本问题

---

## 环境事实（新会话不用重新发现）

| 事实 | 说明 |
|---|---|
| **PostgreSQL 在跑** | 127.0.0.1:5432 原生实例（**不是** docker）。`/api/stages` 带 cookie 返回 `200 {"stages":[]}` |
| **docker 没跑** | `Cannot connect to the Docker daemon`。所以 `docker-compose.yml` 的 postgres profile 用不了，但原生 PG 可用 |
| `ACCESS_CODE` 已设置 | 10 字符（不在此记录）。所有 `/api/*` 需要 `openmaic_access` cookie；页面请求放行、前端弹模态 |
| `NEXT_PUBLIC_PERSISTENCE=1` | 浏览器走 HTTP 持久化 |
| `OPENMAIC_AGENT_RUNTIME_ENABLED=true` | runner 正常启动（`scan=1000ms, heartbeat=2000ms, leaseTtl=10000ms`） |
| `NEXT_PUBLIC_PRO_WORKBENCH_ENABLED=true` | `/workspace` 可达 |
| `DEFAULT_MODEL` | `qwen:qwen3.7-plus`（**M1-2a 已修**，2026-09-13） |
| `MODEL_ROUTES` | 只有 `maic-agent-driver` 一条 |
| `server-providers.yml` **不存在** | 见下方「坑 4」 |
| `.env.local` 里的 key | `QWEN_API_KEY`、`TTS_QWEN_API_KEY`、`ASR_QWEN_API_KEY`、`IMAGE_QWEN_IMAGE_API_KEY`、`VIDEO_HAPPYHORSE_API_KEY`、`TAVILY_API_KEY` |
| shell 环境里的 key | **`ANTHROPIC_API_KEY`（67 字符）**。它不在 `.env.local` 里（那里是空的），但**进程环境赢**，所以服务端确实持有 anthropic 凭据 |
| 凭据的权威来源 | **服务端进程环境 ∪ `.env.local`**，冲突时进程环境赢。`.env.local` 里的空值**没有**否决权 |
| 查端口用 `ss -ltnp` | **别用 `lsof`**，见下方「坑 3」 |

### 三个可运行的产物

```bash
pnpm dev                    # 起服务（默认 3000）
node scripts/spike-api-contract.mjs              # 服务端 API 契约探针（免费检查）
node scripts/spike-api-contract.mjs --generate   # + 一次真实生成（花钱）
pnpm prototype:ipad         # iPad 课堂外壳原型，四个变体
```

- 探针会在 <http://127.0.0.1:3000> 已就绪时自动读取 `.env.local` 的 access code（**只打印长度，从不打印值**）
- 原型页面：`/prototype/ipad-classroom?variant=A|B|C|D`
- 真机自检页：`/spike/ipad`（**待你在 iPad 上跑**）

---

## 已知的坑

全仓通用的两个坑（陈旧 Turbopack 缓存伪造 404、throwaway 产物不得提升为生产代码）已移到 [`AGENTS.md`](../AGENTS.md)—— 它们每轮都该被看到，不属于 iPad 工作专有。

下面是只在配置服务端 provider、或在本机跑长任务时才会碰到的两个。

### 坑 3：`lsof -i :3000` 在本机静默返回空 → 会误判「端口空闲」

实测：`next-server` 明明在 3000 上 LISTEN（`ss` 看得到），而 `lsof -i :3000` **什么都不输出**，退出码还是 0。

后果很具体：我据此判走“端口空闲”，又起了一个 `pnpm dev`，而它其实只是没抢到端口（Next 的提示是 `⚠ Port 3000 is in use by an unknown process`，随后 `Another next dev server is already running` 退出），两个进程的日志还写进了**同一个** `/tmp/*.log`，前半截是第二个进程的启动信息，后半截是第一个进程的请求日志 —— 一度让时间线看起来自相矛盾。

更坑的是，同一时刻我的探针客户端被中断、而**服务端根本没事**，于是“我把服务端杀了”这个错误前提把我推向了“重启后 job 会被恢复吗”的错误问题。

```bash
ss -ltnp | grep -E ":300[0-9]"     # ✅ 用这个
lsof -i :3000                      # ❌ 本机不可靠
```

另外，起 dev server 用 `setsid nohup … &` 并**每次换一个日志文件名**，否则后一个进程会截断前一个的日志。

### 坑 4：`server-providers.yml` 不存在，但启动日志说 "Loaded (server-providers.yml)"

```ts
// lib/server/provider-config.ts:207
const filePath = path.join(process.cwd(), filename);   // 仓库根目录
if (!fs.existsSync(filePath)) return {};               // 不存在则空
```

`logConfig` 无论如何都把来源标成文件名。所以那句日志里的文件名**只是标签**，配置全部来自环境变量。

**含义**：想用 YAML 配置服务端 provider，需在**仓库根目录**新建 `server-providers.yml`。目前没有这个文件 —— 启动日志里报的「2 LLM」全部来自 `.env.local`。

---

## 待你完成（只能在真 iPad 上做）

打开 `/spike/ipad`，普通标签页跑一轮 → 添加到主屏后再跑一轮。四项测量各决定一个方案分支：

| 测量 | 决定什么 |
|---|---|
| `navigator.storage.persist()` 在 A2HS 下的返回值 | `true` → 离线缓存是真缓存；`false` → ITP 的 7 天规则生效，学生放假回来离线数据全没 |
| 切后台后心跳的最大间隔 | 秒级 → 生成必须服务端化（M1-4 升为硬前置）；分钟级 → MVP 可以先靠浏览器撑住，省约 2 周 |
| `speechSynthesis` 中文语音与「调用→出声」延迟 | < 1s → 浏览器 TTS 可用；否则旁白走服务端 TTS（成本上升） |
| 分屏 / Stage Manager 下 `visualViewport` 读数 | 固定 16:9 课堂舞台的缩放策略 |

背景（已查证 WebKit 官方文档）：A2HS 独立窗口与浏览器**同配额**（60% 磁盘）；persistent 模式的 origin **被排除在驱逐之外**；`persist()` 的授予启发式之一正是「以主屏 Web App 方式打开」。但 ITP 明确会删「7 天无用户交互」的所有 script-writable storage（IndexedDB / localStorage / ServiceWorker / Cache）—— 所以 A2HS 是硬性产品要求，不是锦上添花。

---

## 尚未决定的事

| 项 | 为什么还没定 |
|---|---|
| **BYOK 是否允许** | M1-2b，见上。建议先允许 |
| **学生覆盖白板是否跨场景保持** | 每场景重置为跟随推荐，还是全程保持学生选择。见 ADR D6 |
| **「老师推荐白板」在 UI 上怎么表现** | 至少能告知而不抢屏幕。建议：D 的分段控件上出现提示点，不自动切换 |
| **usage 落库的表设计** | M1-5。现在写 `data/usage/*.jsonl` |
| **生成服务端化的队列方案** | M1-4。建议复用 `lib/server/agent-runtime/` 的 lease 模型，而不是引入 pg-boss 之类 |

---

## 不要做的事

这些**已经刻意否决过**。全仓通用那两条（`/docs` 用 `git add -f`、把原型当生产代码提升）见 [`AGENTS.md`](../AGENTS.md)；下面是 iPad 工作专有的：

| 别做 | 原因 |
|---|---|
| **不要抽包做瘦客户端** | P2/P3 已否决。播放引擎（`lib/playback` + `lib/action`，约 2.5k LOC）与课堂渲染组件（`components/scene-renderers` 等，约 10k LOC）**没有发布为 npm 包**，自建瘦客户端需抽 20k–45k LOC |
| **不要把离线当数据源** | 已修正为：离线是**服务端 API 响应的缓存层**，不是数据源 |
| **不要以 Vercel 为默认部署目标** | 生成路径依赖 fs 与长任务（M1-4 之前无法托管） |
| **不要给 `DEFAULT_MODEL` 加代码回落** | 注释说明了刻意的取舍：宁可真失败，不静默选供应商默认 |

---

## 一次性产物（用完即删）

| 路径 | 何时删 |
|---|---|
| `app/prototype/ipad-classroom/` | M3 把 D 落地后 |
| `components/prototype/PrototypeSwitcher.tsx` | 同上 |
| `app/spike/ipad/page.tsx` | 真机四项测量记录完成后 |
| `scripts/spike-api-contract.mjs` | M1 完成后（或保留为回归探针，由你定） |
| `package.json` 的 `prototype:ipad` 脚本 | 同原型 |

删除前按 `design/ipad-prototype.md` 的「时序」一节操作：先把四个变体整体提交到一次性分支（它们是**一手资料** —— 值钱的是"另外三个长什么样"），再从主干删除。

---

## 工作区状态

**工作区干净。** M0 的全部产物已提交：

```
f9b4867 docs: add AGENTS.md pointing at the fork's design docs
32d29a6 docs(ipad): record the iPad client decisions and the M0 spike findings
```

分支 `docs/ipad-m0-plan`。已入库：`design/`（四份文档）、`app/prototype/`、`app/spike/`、`components/prototype/`、`scripts/spike-api-contract.mjs`。

`.env.local` **不入库**（gitignored，已确认）。所以 **M1-2a 的 `DEFAULT_MODEL` 只存在于本机**，任何新部署都必须重新设。这也是为什么上面把它标成**部署前置条件**。

`data/` 下的生成产物（被 gitignore，不影响提交）：

```
data/classrooms/-8ELN332vl.json    ← M0 真实生成的课堂；也是原型 fixture 的来源，别删
data/classrooms/KPJx89lgT9.json    ← M1-2a 复测的第一轮（被误判为失败，实为成功）
data/classrooms/yPLJNVIoHE.json    ← M1-2a 复测的最终产物（succeeded）
data/classroom-jobs/F9D-ioK7JA.json (failed — 缺 DEFAULT_MODEL，正是 M1-2a 的证据，**保留**)
data/classroom-jobs/*.json          (其余 succeeded)
data/usage/2026-09.jsonl            (6 次 llm 调用，均 qwen:qwen3.7-plus)
```

> `F9D-ioK7JA.json` 是缺口存在的**唯一**运行时证据 —— 修好后就再也复现不出来了，别清理。

## 本机会话遗留

`next-server` 仍在 3000 上跑着（本项目目录），且它继承了 shell 里的 `ANTHROPIC_API_KEY`。下次开工先确认状态：

```bash
ss -ltnp | grep -E ":300[0-9]"    # 有没有残留 dev server
ps -eo pid,etime,cmd | grep next-server | grep -v grep
```
