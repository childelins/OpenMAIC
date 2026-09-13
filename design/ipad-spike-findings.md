# M0 尖刺结论 · iPad 交互式教育软件（OpenMAIC 为底座）

状态：**服务端部分已实测完成**（本机 dev server，2026-09-13）；**iPad 真机部分待你执行**。

形态决策：**P1** —— iPad 端是 PWA，共用服务端渲染的前端；服务端 API 化的目的是解耦与安全边界，不是更换客户端实现。

---

## 0. 怎么复现

```bash
# 服务端 API 契约探针（便宜检查，不消耗 LLM）
pnpm dev
node scripts/spike-api-contract.mjs

# 含一次真实端到端生成（消耗一次 LLM 调用）
node scripts/spike-api-contract.mjs --generate

# iPad 真机自检
#   iPad Safari 打开 http://<你的局域网 IP>:3000/spike/ipad
#   记录第一轮结果 → 添加到主屏幕 → 从主屏打开 → 再记录一轮
```

两个产物都是为了**被删掉**而写的：一个探针脚本、一个自检页。结论落地后即可移除。

---

## 1. 实测结果一览

| # | 问题 | 结论 | 依据 |
|---|---|---|---|
| Q1 | `Authorization: Bearer <access-code>` 是否被接受？ | **❌ 完全没有实现** | 三臂对照实测 |
| Q2a | 服务端是否持有自己的 provider 凭据？ | **⚠️ 部分**：列出 2 个 LLM，但**只有 `qwen` 真的有 key** | `/api/server-providers` + key 存在性交叉校验 |
| Q2b | 解析是否仍接受客户端传入的凭据？ | **✅ 服务端托管的已忽略**（不是缺口） | `provider-config.ts:603` `resolveSectionApiKey` |
| Q2c | 服务端能否在**零客户端模型参数**下生成？ | **❌ 默认不能；补 `DEFAULT_MODEL` 后可以** | 两次实测对照 |
| Q3 | 外部调用者是否有配额 / 限流信号？ | **❌ 完全没有** | 无任何 quota 响应头；无 403 分支 |
| Q4 | 生成产物落在数据库还是本地磁盘？ | **❌ 本地磁盘**（且 DB 明明可用） | `data/` 目录 + 代码定位 |
| Q5 | iPad 的 `persist()` / 挂起窗口 / TTS 延迟 | **待真机实测** | `/spike/ipad` |

---

## 2. Q1 — Bearer 认证：文档承诺了，仓库里不存在

这是本次最有价值的一条，因为它**从推测变成了实测**。

同一个受保护端点 `/api/stages`，三种凭据：

```
无凭据                                          → HTTP 401
Authorization: Bearer <access-code>，无 cookie  → HTTP 401   ← 与匿名完全相同
session cookie，无 Authorization                → HTTP 200
```

Bearer 臂与匿名臂返回**完全相同的状态码**，说明该 header 根本没有被读取。

`proxy.ts` 的访问闸门只做一件事：

```ts
const cookie = request.cookies.get('openmaic_access');
```

但 `skills/openmaic/references/live-demo.md` 明确写着：

> **Authorization**: Include header `Authorization: Bearer <access-code>` on all API requests

**这意味着：今天任何非浏览器客户端（iPad 原生壳、命令行、第三方集成）都拿不到访问权。** 文档描述的是托管版（open.maic.chat）的私有实现。

→ **M1-1**：在 `proxy.ts` 增加 Bearer 分支，让已写下的契约成真。

---

## 3. Q2 — 服务端持 key 这条路是通的

`GET /api/server-providers` 实测返回两个服务端配置的 LLM：`anthropic`、`qwen`。

这一条很重要：它说明**客户端可以完全不发 `x-api-key` / `x-provider-type` 而仍被服务**。这正是学生端唯一可行的形态——你不能让初中生填 OpenAI key。

### ⚠️ 但“两个都可用”是我早先的过度断言，已更正

事后核实：`ANTHROPIC_API_KEY=`（`.env.local:29`）是**空的**，但 `/api/server-providers` 仍把 `anthropic` 列为可用。

原因：

```ts
// lib/server/provider-config.ts:597
export function enabledProviderIds(listing) {
  return Object.keys(listing).filter((id) => !listing[id]?.disabled);
}
```

只过滤 `disabled`，**从不检查 key 是否存在**。所以能力清单会**虚报**。

**准确说法**：2 个 LLM provider 被*列出*，但只有 `qwen` 有 key。

**影响**：任何依赖 `/api/server-providers` 或 `/api/health` 的 `capabilities` 去选模型的地方，都可能选到没有 key 的 provider，直到发起请求才失败 —— 对 iPad 客户端意味着“UI 上能选，点了报错”。

**待办**：探针的 `checkServerHeldKeys` 应加一次 key 存在性交叉校验，而不是只数 `!disabled` 的条目。

配置入口是环境变量（不是 YAML —— 根目录并没有 `server-providers.yml`，启动日志里的文件名只是标签，见「坑」一节）。

→ **M1-2a**：补 `MODEL_ROUTES` / `DEFAULT_MODEL`，让服务端能自己选模型。

> **⚠️ 此处曾有误述，已更正。** 本节早先写的是“生产模式下显式忽略客户端的 `x-api-key` / `x-provider-type`”。核对代码后确认**这件事已经做了**：
>
> ```ts
> // lib/server/provider-config.ts:603
> function resolveSectionApiKey(section, providerId, clientKey?) {
>   const entry = getConfig()[section][providerId];
>   if (entry) return entry.apiKey || '';   // managed: server key is authoritative
>   return clientKey || '';                  // unmanaged: client-supplied key only
> }
> ```
>
> 服务端托管 provider 的 key/baseUrl 早已是权威的（`resolve-model.ts:104,108`）。所以 M1-2 的真实范围是：**①补服务端模型选择（唯一会让客户端失败的缺口）+ ②决定是否允许 unmanaged/BYOK provider**。不是凭据剥离重构。

### Q2c — 服务端能不能自己生成？默认不能，这是一个硬缺口

这一条是本次最关键的实测。两次对照运行：

**第一次**（`DEFAULT_MODEL=` 为空，`MODEL_ROUTES` 只配了 `maic-agent-driver`）：

```
status: failed, scenes: 0, progress: 5
error: "No model could be resolved. Configure DEFAULT_MODEL (and/or a MODEL_ROUTES
        entry for this stage), or send a model via x-model."
```

失败发生在 8 毫秒内 —— 还没碰到任何 provider。根因是 `lib/server/resolve-model.ts:65`：

```ts
const modelString = stageModel || params.modelString || process.env.DEFAULT_MODEL;
if (!modelString) throw new Error('...or send a model via x-model.');
```

- `stageModel` ← `MODEL_ROUTES`，只覆盖 `maic-agent-driver`
- `params.modelString` ← **客户端**的 `x-model` header
- `DEFAULT_MODEL` ← 空

三者皆空，于是服务端**必须**让客户端告诉它用哪个模型。

**但文档明令禁止这么做。** `skills/openmaic/references/generate-flow.md`：

> Do not rely on request-time model or provider override parameters.

**所以：一个严格遵守文档契约的外部调用者，会 100% 失败。** 这是本次发现的第三个、也是最硬的一个文档—实现矛盾 —— 前两个（Bearer、配额）会让客户端被拒，这一个连正确实现的客户端也救不了。

**第二次**（重启时仅注入 `DEFAULT_MODEL=qwen:qwen3.7-plus`，**未改动任何代码**）：

```
[1]  running | generating_scenes | scenes: 0 | Generating scene 1/2: What is a Prime Number?
...
[11] running | generating_scenes | scenes: 1 | Generating scene 2/2: Key Rules and Examples
```

管线**完全正常运转**，且调用者只带了 auth cookie —— 没有 `x-api-key`、没有 `x-model`。

**最终态（stop 前已跑完）**：

```json
{
  "status": "succeeded",
  "scenesGenerated": 2,
  "result": { "classroomId": "-8ELN332vl", "url": "http://127.0.0.1:3000/classroom/-8ELN332vl", "scenesCount": 2 }
}
```

产物落盘：`data/classrooms/-8ELN332vl.json`（26 KB， 场景 1 有 27 个元素 / 7 段旁白，场景 2 有 14 个 / 7 段）。

**因此 Q2 的完整答案是：机制已具备，缺一项配置；补上后一个外部调用者仅凭 auth cookie 就能端到端生成一堂课。** 这也给了 iPad 原型一个真实数据源 —— `app/prototype/ipad-classroom/fixture.ts` 就是从这个产物里逐字抽取的。

**这条对照实验同时证明了缺口和修法**：

1. 生成管线本身没问题，缺的是服务端默认模型配置
2. **「忽略客户端凭据」的逻辑已经实现了**，就在紧邻的 78-82 行：

```ts
// A routed model resolves purely from server config, as if no x-model was sent.
const routed = Boolean(stageModel);
const clientApiKey = routed ? undefined : params.apiKey;
const clientProviderType = routed ? undefined : params.providerType;
const clientBaseUrlParam = routed ? undefined : params.baseUrl;
```

也就是说：**`routed` 这条路径的行为，正是生产部署想要的全局行为。** M1-2 不是要发明新机制，而是把这个已验证的语义从「仅 routed stage」提升为「整个部署」。

→ **M1-2 具体化**：

a. 为生成类 stage 补 `MODEL_ROUTES` 条目或非空 `DEFAULT_MODEL`（否则外部客户端必败）。
   注意 `LLM_STAGES` 有 **21 个 stage**，目前只有 `maic-agent-driver` 有路由，其余 20 个全靠 `DEFAULT_MODEL` 兜底 —— 先立「地板」即可。
b. 决定是否允许 unmanaged/BYOK provider。若不允许，需加一条显式拒绝（形如 `resolve-model.ts:106` 那条 bedrock 门禁）。这不是漏洞也不是成本风险（学生自己付钱），是产品策略。

---

## 4. Q3 — 配额：文档有，代码无

对 `/api/generate-classroom` 的响应做头部扫描：

- 无 `RateLimit-*`
- 无 `Retry-After`
- 无 `X-*-Remaining`
- 空 body 提交返回 `400 MISSING_REQUIRED_FIELD`，**不存在 403 分支**

而 `live-demo.md` 写着：

> **Quota**: 10 generations per day, independent of web UI quota
> If generation returns **403 with `Daily quota exhausted`** …

全仓 grep 结果：**没有任何限流实现**（`rateLimit` / 日计数 / 配额检查均无；只有 TTS 上游 429 的透传）。

**这是"学生能自己一句话生成课堂"这件事上最大的未设防开销口。** 好消息是契约形状已经写死了，M1-3 是照着实现，不是设计。

→ **M1-3**：实现文档已定义的配额语义（日计数 + 并发上限 + 403），并让 usage 落库以便按账号计费。

---

## 5. Q4 — 生成产物在磁盘上，而数据库就在旁边闲着

`data/` 目录实况：

```
job records          absent（尚未写入）   ← lib/server/classroom-job-store.ts
finished classrooms  absent（尚未写入）   ← lib/server/classroom-storage.ts:92
usage ledger         1 个文件            ← lib/server/usage-storage.ts
database reachable?  YES                ← 5432 在监听
```

关键观察：**Postgres 是可达的**（`/api/stages` 带 cookie 返回 `200 {"stages":[]}`，说明 DB 支撑的路由工作正常）。但经典生成路径**仍然**写文件系统：

- `lib/server/classroom-generation.ts:711` → `persistClassroom()` → 写 JSON 到 `data/classrooms`（`classroom-storage.ts:92`）
- Job 状态同样是文件，且 `lib/server/classroom-job-runner.ts:11` 用**进程内 `Map`** 去重

所以这不是"依赖缺失"，而是**设计选择**——这让结论更强：修它是刻意的改造工作，不会撞上环境问题。

具体后果：

| 场景 | 后果 |
|---|---|
| 容器重启 | 进行中的 job 全丢 |
| 水平扩容到 2 个副本 | 同一个 job 被跑两遍 |
| Serverless / Vercel | **完全无法托管** |
| 学生换设备继续 | 不可能（产物在本机磁盘） |

对照物：`lib/server/agent-runtime/` 已经有一套**做对了**的实现——lease 代际、心跳、`maxConcurrent`、`maxAttempts`（启动日志：`runner f4a48adb:9766 started (scan=1000ms, heartbeat=2000ms, leaseTtl=10000ms, maxConcurrent=2, maxAttempts=5)`），全部 Postgres 支撑。**M1-4 是复用已有模式，不是从零设计。**

→ **M1-4**：把 job 状态搬进 DB 表，用 agent-runtime 已验证的 lease 模型认领。

---

## 6. 额外发现（探针顺带测到的）

**`app/layout.tsx` 没有 viewport 声明。** 没有 `viewport-fit=cover`、没有 safe-area 处理、没有 manifest。这是"iPad 上只是能打开的桌面站"的直接证据之一。

**`data/classroom-jobs/*.json` 在实测中被直接读到。** 探针在提交 job 后立刻检查到 `data/classroom-jobs/g8L8nbYbzG.json` 存在，且**该文件就是 job 状态本身**——进度、场景计数、错误信息都只存在于这个文件里，它不是某个数据库行的缓存。M1-4 从代码推断升级为运行时实证。

**服务端没有硬编码模型回落，这是刻意的。** `resolve-model.ts:60` 注释：

> There is intentionally no hardcoded model fallback — if nothing resolves we fail loud rather than silently pick a vendor default.

这个取舍本身是合理的（避免静默选错供应商），但它把"必须配置 `DEFAULT_MODEL`"变成了一项**部署前置条件**，而这一点在 skill 文档里没有写。建议补进部署文档：外部 API 调用者需要它。

**官方文档与开源仓库存在系统性落差。** Bearer 认证、每日配额两项都是托管版特性却被写成通用契约。**任何基于"读文档"的集成方案都会在第一次真实调用时失败。** 建议：把文档中的能力标注为 `hosted-only`，或在开源版补齐。

---

## 7. iPad 真机待测（`/spike/ipad`）

服务端能证明 API 做什么，但证明不了 iPadOS 对标签页做什么。以下四项各自决定一个方案分支，需要你在真机上跑：

| 测量 | 决策影响 |
|---|---|
| `navigator.storage.persist()` 在 A2HS 下的返回值 | `true` → 离线缓存是真缓存；`false` → ITP 的 7 天规则生效，学生放假回来离线课堂全没 |
| 切后台后的心跳最大间隔 | 秒级 → 生成必须服务端化（M1-4 升为硬前置）；分钟级 → MVP 可以先靠浏览器撑住，省 2 周 |
| `speechSynthesis` 中文语音与"调用→出声"延迟 | < 1s → 浏览器 TTS 可用；否则旁白走服务端 TTS（成本上升） |
| 分屏 / Stage Manager 下 `visualViewport` 读数 | 决定固定 16:9 课堂舞台的缩放策略 |

**建议的实测流程**：普通标签页打开一轮 → 添加主屏后再打开一轮。两轮差异本身就是 A2HS 价值的答案。

---

## 8. M1 工作清单（按依赖顺序）

| 序 | 项 | 为什么是这个顺序 |
|---|---|---|
| 1 | **M1-2 补服务端模型选择** | 安全与成本底线，必须最先。**含**：补 `DEFAULT_MODEL`/`MODEL_ROUTES`（否则客户端必败，这是唯一会让客户端失败的缺口）；BYOK 策略定为产品决策 |
| 2 | **M1-3 配额与限流** | 与 1 同批。这是"学生能自己一句话生成"的最大未设防开销口 |
| 3 | **M1-1 Bearer 认证** | 配额要按调用者计数，而当前调用者身份只能来自 cookie，非浏览器客户端根本进不来 |
| 4 | **M1-4 生成服务端化** | 复用 `lib/server/agent-runtime/` 的 lease 模型；iPad 长任务体验的前提，也解除 serverless 封锁 |
| 5 | **M1-5 usage 落库** | 不做这个，M1-3 的配额只能靠进程内存计数，重启即清零 |
| 6 | **M1-6 账号身份** | `resolveRequestOwnerId(req, headers, authenticatedOwnerId?)` 第三个参数（`lib/server/agent-runtime/owner.ts:44`）就是接入点 |

**1→2→3 是一条链，必须同批做**：配额要按调用者计数 → 调用者身份需要 Bearer → Bearer 目前不存在。拆开做会得到一个"按 cookie 计数、非浏览器客户端全部 401"的半成品。

**实测已确认的最小修复面**：只补 `DEFAULT_MODEL` 一项配置，零代码改动，外部调用者就已经能走通。这说明 M1-2 看起来吓人，实际上大部分机制已经在了。

---

## 9. 一个值得记录的坑：Turbopack 持久缓存会伪造 404

开发期间遇到一次"新增路由 404"：`/prototype/ipad-classroom` 编译日志显示成功（`○ Compiling /prototype/ipad-classroom`），但返回 Next 内置的 `404: This page could not be found`。

关键隔离步骤：**验证一个之前已经跑通过的路由**。发现 `/spike/ipad`（早先实测返回 200）现在也 404，而 `/` 正常 —— 于是确认不是新路由的问题，是全局路由清单陈旧。

修复：

```bash
rm -rf .next/dev && pnpm dev
```

清掉后三条路由全部 200。

**给后续开发者的提醒**：新增 `app/` 下的目录后如果遇到 404 而编译日志显示成功，先清 `.next/dev`，不要改代码。**所有返回 404 的排查都应该先拿一个已知可用的路由做对照** —— 否则很容易去改一个根本没坏的页面。

---

## 10. 待删清单

结论落地后移除，避免尖刺代码进入主干：

- `scripts/spike-api-contract.mjs`
- `app/spike/ipad/page.tsx`
- 本机 dev server 产生的 `data/classroom-jobs/`、`data/classrooms/`（如有）

---

## 附：本机实测环境

```
Next.js 16.2.11 (Turbopack) · Node v24.13.0 · pnpm 10.28.0
ACCESS_CODE          已设置（10 字符，已在报告中脱敏）
DATABASE_URL         已设置，Postgres 在 127.0.0.1:5432 监听且可达
server-providers.yml 已加载：2 LLM / 1 TTS / 1 ASR / 0 PDF / 1 Image / 1 Video / 1 WebSearch
OPENMAIC_AGENT_RUNTIME_ENABLED=true（runner 正常启动）
NEXT_PUBLIC_PRO_WORKBENCH_ENABLED=true
NEXT_PUBLIC_PERSISTENCE=1
DEFAULT_MODEL        在 .env.local 中为空（M1-2 待修项）；端到端测试时通过环境变量注入覆盖
```
