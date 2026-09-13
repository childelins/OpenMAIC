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
| **下一步** | **M1-2a**：补 `DEFAULT_MODEL` / `MODEL_ROUTES`。**一行配置**，已实测可通 |
| git | **没有任何提交。** 全部改动还是未跟踪/未暂存状态 |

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

### M1-2a · 让服务端能自己选模型 ← 从这里开始

**问题**：`lib/server/resolve-model.ts:65`

```ts
const modelString = stageModel || params.modelString || process.env.DEFAULT_MODEL;
if (!modelString) throw new Error('...or send a model via x-model.');
```

- `stageModel` ← `MODEL_ROUTES`，目前**只配了 `maic-agent-driver`**（`.env.local:565`）
- `params.modelString` ← **客户端**的 `x-model`
- `DEFAULT_MODEL` ← **空**（`.env.local:429`）

三者皆空 ⇒ 服务端**必须**让客户端告诉它用哪个模型。但 `skills/openmaic/references/generate-flow.md` 明令：

> Do not rely on request-time model or provider override parameters.

**所以严格遵守文档的客户端会 100% 失败。** 实测证据见 findings §3 Q2c（8 毫秒内失败，报的正是这个错）。

**改动**（已实测验证：补上即可端到端跑通，零代码改动）

```diff
# .env.local:429
-DEFAULT_MODEL=
+DEFAULT_MODEL=qwen:qwen3.7-plus
```

**为什么先只改这一行**：`LLM_STAGES` 有 **21 个 stage**，只有 `maic-agent-driver` 有路由，其余 20 个全靠 `DEFAULT_MODEL` 兜底。先立个"地板"，之后要按成本/质量做分阶段路由是独立的一步（`MODEL_ROUTES` 支持 `{model, api, thinking}` 形状）。

**验证**

```bash
pnpm dev
node scripts/spike-api-contract.mjs --generate    # 应看到 status=succeeded, scenesCount ≥ 1
```

**注意**：探针没有花钱的顾虑，但 `--generate` 会真实消耗一次 LLM 调用（用你配置的 provider）。不带 `--generate` 的检查是免费的。

**不要**把 `DEFAULT_MODEL` 直接写死进代码。`resolve-model.ts:60` 的注释说明了刻意的取舍：

> There is intentionally no hardcoded model fallback — if nothing resolves we fail loud rather than silently pick a vendor default.

这个取舍是对的，要保留。缺的是**部署配置**，不是代码回落。

---

### M1-2b · 确认 BYOK 策略（这是决策，不是改码）

### ⚠️ 先看这条：M1-2 的真实范围比我早先说的**小得多**

我在早先的会话和文档里把 M1-2 描述成「剥离客户端 BYOK 凭据」。**核对代码后确认那是错的**：

```ts
// lib/server/provider-config.ts:603
function resolveSectionApiKey(section, providerId, clientKey?) {
  const entry = getConfig()[section][providerId];
  if (entry) return entry.apiKey || '';   // managed: server key is authoritative
  return clientKey || '';                  // unmanaged: client-supplied key only
}
```

**服务端托管 provider 的凭据已经是权威的**，客户端传的 `apiKey` / `baseUrl` 早已被忽略（`resolve-model.ts:104,108` 与 `resolveSectionBaseUrl:613` 都做了managed 判断）。

所以 M1-2 拆成两件小事：

1. **M1-2a**（上面）：补服务端模型选择 —— 唯一会让客户端**失败**的缺口
2. **M1-2b**（本条）：决定**是否允许 unmanaged/BYOK provider**

关于 2：如果客户端指定一个服务端**没有**配置的 provider（例如 `x-model: openai:gpt-5` 而服务端无 openai 条目），会落到 unmanaged 分支、用客户端自己的 key。这**不是漏洞也不是成本风险**（学生自己付钱），但它是产品策略：

- 允许 → 高级用户可以自带 key，什么都不用做
- 不允许 → 需要在 `resolveModel` 里加一条显式拒绝（形如现有那条 bedrock 门禁，`resolve-model.ts:106`）

**建议先允许，观察。** 学生产品里自带 key 的不是攻击者，是重度用户。

---

### 之后：M1-3 → M1-1 → M1-4 → M1-5 → M1-6

顺序与理由见 ADR「M1 执行顺序」。要点：**1→2→3 是一条链**（配额要按调用者计数 → 需要 Bearer → Bearer 不存在），拆开做会得到"按 cookie 计数、非浏览器客户端全部 401"的半成品。

---

## ⚠️ 需要你复核：我在实测报告里有一处过度断言

findings §3 我写了「服务端持有可用凭据：anthropic、qwen」。**核实后这个说法不准确。**

事实：`ANTHROPIC_API_KEY=`（`.env.local:29`）是**空的**，但 `/api/server-providers` 仍把 `anthropic` 列为可用 provider。

原因：

```ts
// lib/server/provider-config.ts:597
export function enabledProviderIds(listing) {
  return Object.keys(listing).filter((id) => !listing[id]?.disabled);
}
```

**只过滤 `disabled`，从不检查 key 是否存在。** 于是能力清单会**虚报**：一个有条目但没 key 的 provider 会被算作可用。

**准确说法**：2 个 LLM provider 被*列出*，但只有 `qwen` 有 key。

**影响**：任何依赖 `/api/server-providers` 或 `/api/health` 的 `capabilities` 去选模型的地方，都可能选到没有 key 的 provider，直到发起请求才失败。对 iPad 客户端意味着"UI 上能选，点了报错"。

**待办**（不在 M1 清单里，但值得加）：

- `scripts/spike-api-contract.mjs` 的 `checkServerHeldKeys` 应加一次 **key 存在性交叉校验**，而不是只数 `!disabled` 的条目
- 或考虑让 `enabledProviderIds` 把"有条目但无凭据"也算作不可用 —— 但这会改动全局语义，需要先确认没有调用方依赖当前行为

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
| `DEFAULT_MODEL=` **空** | 这正是 M1-2a 要修的 |
| `MODEL_ROUTES` | 只有 `maic-agent-driver` 一条 |
| `server-providers.yml` **不存在** | 见下方「坑 3」 |
| 有值的 key | `QWEN_API_KEY`、`TTS_QWEN_API_KEY`、`ASR_QWEN_API_KEY`、`IMAGE_QWEN_IMAGE_API_KEY`、`VIDEO_HAPPYHORSE_API_KEY`、`TAVILY_API_KEY` |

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

### 1. `.next/dev` 陈旧缓存会伪造 404

新增 `app/` 下的目录后，编译日志显示成功（`○ Compiling /…`）但返回 Next 内置 `404: This page could not be found`。

**隔离手段（关键）**：拿一个**已知可用**的路由做对照。当时发现早先返回 200 的 `/spike/ipad` 也 404 了，而 `/` 正常 —— 于是确认不是新代码的问题，是全局路由清单陈旧。

```bash
rm -rf .next/dev && pnpm dev
```

**所有 404 排查都先做这个对照**，否则很容易去改一个根本没坏的页面。

### 2. `pkill -f "next dev"` 会杀掉自己

`pkill -f` 匹配完整命令行，而发起 pkill 的那个 shell 自己的命令行里就含字符串 `next dev`，于是自杀。

```bash
pkill -f "[n]ext dev"      # ✅ 方括号让模式不自匹配
```

### 3. `server-providers.yml` 不存在，但启动日志说 "Loaded (server-providers.yml)"

```ts
// lib/server/provider-config.ts:207
const filePath = path.join(process.cwd(), filename);   // 仓库根目录
if (!fs.existsSync(filePath)) return {};               // 不存在则空
```

`logConfig` 无论如何都把来源标成文件名。所以那句日志里的文件名**只是标签**，配置全部来自环境变量。

**含义**：想用 YAML 配置服务端 provider，需在**仓库根目录**新建 `server-providers.yml`。目前没有这个文件。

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

这些**已经刻意否决过**。别"顺手修"：

| 别做 | 原因 |
|---|---|
| **不要 `git add -f docs/`** | `/docs` 在 `.gitignore:76` 被**故意**忽略（归在 "generated data" 段）。文档已放在被跟踪的 `design/` |
| **不要把原型当生产代码提升** | 原型代码是无测试、最小错误处理写的。D 落地要按生产标准重写。这是原型技能自己列的禁忌 |
| **不要抽包做瘦客户端** | P2/P3 已否决。播放引擎（`lib/playback` + `lib/action`，约 2.5k LOC）与课堂渲染组件（`components/scene-renderers` 等，约 10k LOC）**没有发布为 npm 包**，自建瘦客户端需抽 20k–45k LOC |
| **不要把离线当数据源** | 已修正为：离线是**服务端 API 响应的缓存层**，不是数据源 |
| **不要以 Vercel 为默认部署目标** | 生成路径依赖 fs 与长任务（M1-4 之前无法托管） |
| **不要给 `DEFAULT_MODEL` 加代码回落** | 注释说明了刻意的取舍：宁可真失败，不静默选供应商默认 |
| **不要现在删原型** | 它是 M3 实现 D 的设计参照。删了实现者只能靠文档重建 UI |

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

## 当前未提交的改动

```
 M package.json                  ← 加了 prototype:ipad 脚本
?? app/prototype/                ← 原型（4 个变体，保留作 M3 参照）
?? app/spike/                    ← iPad 真机自检页
?? components/prototype/         ← 变体切换器
?? design/                       ← 本次四份文档
?? scripts/spike-api-contract.mjs
```

`data/` 下的生成产物（被 gitignore，不影响提交）：

```
data/classrooms/-8ELN332vl.json    ← M0 真实生成的课堂；也是原型 fixture 的来源，别删
data/classroom-jobs/g8L8nbYbzG.json (succeeded)
data/classroom-jobs/F9D-ioK7JA.json (failed — 缺 DEFAULT_MODEL，正是 M1-2a 的证据)
data/usage/2026-09.jsonl
```

**建议**：开始 M1 之前，先为上述改动做一次提交或存到分支，避免会话切换期间丢失。
