# iPad 项目 · 会话交接

**这是新会话要读的第一份文件。** 读完它，再按下面「阅读顺序」看另外三份。

---

## TL;DR

| | |
|---|---|
| 底座 | OpenMAIC fork（Next.js 16 + React 19 单体应用） |
| 客户端形态 | **iPad = PWA 复用现有前端**；服务端 API 化是为了解耦与安全边界，**不是为了换客户端**（ADR D1） |
| 已决定 | 课堂外壳用原型变体 **D**（双栏 + 垂直翻转）；白板可见性**学生自主**，老师翻只是推荐（ADR D6/D7） |
| 已实测 | M1-1/M1-3/M1-5 已实现，只剩 M1-4（生成落本地磁盘）与 M1-6（账号身份） | 见 findings |
| **下一步** | 两条线：① **M1-4** 生成服务端化（job 状态搬进 DB + 复用 agent-runtime 的 lease）—— **结构性硬缺口**，也是 iPad 长任务体验的前提；② **M3-PWA 的尾巴**：竖屏缺的 5 个控件 + QA-5（推荐提示强度）。详见下方「M3-PWA」 |
| **M3 已完成** | **M3-1 可安装性 ✅ · M3-2 白板两态 ✅ · M3-3 竖屏外壳 ✅**。计划、侦察结论与「本机无法在浏览器验证」这一未决项见下方「M3」一节 |
| **M3-PWA 已完成** | **入口/课堂库拆分 ✅ · 竖屏播放坞 ✅ · 分段控件跨方向 ✅ · 翻面手势 ✅ · 课堂库触屏可达性 ✅**（4 个提交，2026-09-13）。计划与实测见 `design/ipad-pwa-page-spec.md`，**发现的一个会卡死播放的坑见下方「M3-PWA」一节** |
| 已完成 | **M1-2a ✅** 服务端选模型；**M1-2b ✅** BYOK 定为**允许**（决策，不改码） |
| 已完成 | **M1-1 ✅** `proxy.ts` Bearer 分支；**M1-3 ✅** 每日配额 + `403 Daily quota exhausted` + `RateLimit-*` 头 |
| 已完成 | **M1-5 ✅** usage 账本与配额计数器落 Postgres（`DATABASE_URL` 有则用库，无则保留文件） |
| git | 工作区见文末「工作区状态」。`.env.local` 不入库（gitignored） |

---

## 阅读顺序

| 文件 | 读它来回答什么 |
|---|---|
| `design/ipad-handoff.md`（本文） | 现在在哪、下一步做什么、环境怎么跑 |
| `design/ipad-pwa-page-spec.md` | **两块页面的实现 spec**：课堂页（原型 D）+ 入口与课堂库。含已实现状态、实测数据、**竖屏丢失的 5 个控件** |
| `design/mockups/` | 可交互的界面草图（单文件 HTML + 12 张 PNG + 可复现的导出脚本）。**看不到版式时先看这个** |
| `design/adr-0001-ipad-client-and-server-api.md` | 定了哪些事、为什么、否决了什么（D1–D7） |
| `design/ipad-spike-findings.md` | M0 实测数据、M1 工作清单、已知的坑 |
| `design/ipad-prototype.md` | 四个原型变体、为什么选 D、白板决定的实现后果 |

---

## 下一步动作

### M1-4 · 生成服务端化 ← 从这里开始

**为什么是它**：M1-1/M1-2/M1-3/M1-5 都做完了，线上一共只剩两个缺口，M1-4 是其中唯一的结构性那个（另一个是 M1-6 账号）。findings Q4 实测：

- **job 状态就是 `data/classroom-jobs/<id>.json` 这个文件本身**，不是任何数据库行的缓存；`classroom-job-runner.ts:11` 用**进程内 `Map`** 去重
- 后果：容器重启进行中的 job 全丢；两个副本会把同一个 job 跑两遍；serverless 完全无法托管；学生换设备继续不可能
- **但 Postgres 明明可达** —— 所以这是设计选择而不是依赖缺失，修它不会撞环境问题

**复用而不是新设计**：`lib/server/agent-runtime/` 已经有一套做对了的实现（lease 代际、心跳、`maxConcurrent`、`maxAttempts`），全部 Postgres 支撑。另外 M1-5 刚把 schema 安装点放在 `getServerPersistenceProvider`，`usage_records` / `generation_quota_counter` 就是可照抄的形状。

**⚠️ 工期取决于一项还没做的真机测量**：切后台后心跳的最大间隔。

- 秒级挂起 → M1-4 是**硬前置**，iPad 长任务必须靠服务端撑
- 分钟级 → MVP 可以先靠浏览器撑住，**省约两周**

这项测量只能你在真 iPad 上跑 `/spike/ipad`（见下方「待你完成」）。**在拿到数据前，M1-4 可以先当普通重构做**（它本身就把多副本与重启问题修了），但别为了“撑住 iPad 长任务”而过度设计。

---

### ✅ M1-5 · usage 账本与配额计数器落库（**已完成**，2026-09-13）

两个新的 Postgres 后端 + 一处后端选择点：

| 新增 | 作用 |
|---|---|
| `lib/persistence/usage-records.ts` | `usage_records` 表、schema 常量、插入/按月读取 |
| `lib/persistence/generation-quota-counter.ts` | `generation_quota_counter` 表 + 原子准入 |
| `lib/persistence/server-provider.ts` 的 `getOptionalServerQueryable()` | **唯一**决定“用库还是用文件”的地方 |

**关键改进：配额准入变成一条语句**

```sql
INSERT INTO generation_quota_counter (subject, day, used) VALUES ($1,$2,1)
ON CONFLICT (subject, day) DO UPDATE SET used = generation_quota_counter.used + 1
WHERE generation_quota_counter.used < $3
RETURNING used
```

冲突行已到上限时 `WHERE` 拒绝更新、**不返回行**、也不写入 —— 于是“被拒的请求不消耗配额”这个性质从“写入顺序刚好对”变成了数据库保证，**且 N 副本不再各算各的**。（文件后端仍保留 `N × limit` 这条限制，已在 `generation-quota.ts` 头部以表格形式写清楚哪些是库路径的性质、哪些是文件路径的。）

**无库仍然能用**：`DATABASE_URL` 未设 → 两个模块都走原来的文件路径（jsonl）。反方向**不回落**：设了库但查询失败就是错误，不会静默改回文件——账一半在库一半在盘，比一个看得见的失败更难发现。

**实测**（真实 Postgres 16 + 真实服务端，非 PGlite）：

```
启动后表自动出现：generation_quota_counter, usage_records（含 2 个索引）
把 PG 里的计数预置到上限 10（data/quota/ 保持空）→ Bearer POST
  → 403 QUOTA_EXHAUSTED + ratelimit-*/retry-after  ← 403 只可能来自库
  → 用完后计数仍为 10（拒绝不写入）
一次真实生成跑完后 → usage_records 0→3 行（model_string 均为 qwen:qwen3.7-plus）
GET /api/usage → requests: 3（只数库里的）
  而 data/usage/2026-09.jsonl 有 260 行，一行都没出现在响应里 → 读路径确实切到库了
```

> **迁移注意（会咬人）**：切到库以后，**`data/usage/*.jsonl` 的历史行不会出现在 `/api/usage` 里**，本机那份有 260 行。没有做回填——回填是一个单独的、慢决定（写个脚本把 jsonl 读进表即可）。若你要保留历史，这就是下一步的小任务；不要就删掉那些文件。
>
> 另：**设了 `DATABASE_URL` 但数据库连不上时，生成会 500**（fail loud，与 `resolve-model` 的取舍一致）。这是刻意的：换成“回落到文件”会让上限静默失效。

### 新增测试（都用 **PGlite** 真跑，不依赖 `PG_CONTRACT_URL`）

| 文件 | 用例 | 覆盖 |
|---|---|---|
| `tests/persistence/usage-records.pg.test.ts` | 10 | schema 幂等、CHECK 拦非法 kind、字段往返、重复 id 不报错、按月过滤不跨月 |
| `tests/persistence/generation-quota-counter.pg.test.ts` | 9 | 上限、拒绝不写入、**10 个并发抢 5 个槽恰好放 5 个**、主题/日独立 |
| `tests/server/accounting-dispatch.pg.test.ts` | 9 | 给了连接就写库且**不落文件**、`baseDir` 优先、无 `DATABASE_URL` 返回 `undefined` |

> 为什么是 PGlite：本机 **`PG_CONTRACT_URL` 未设**，仓库里既有的 `*.pg.test.ts` 全部 `describe.skipIf` 静默跳过（“跳过”证明不了任何事）。PGlite 是根 devDependency，真 Postgres 语义、无库可跑。

---

### ✅ M1-1 · Bearer 认证（**已完成**，2026-09-13）

`proxy.ts` 增加 Bearer 分支，兑现 `live-demo.md` 的承诺（"Include header `Authorization: Bearer <access-code>` on all API requests"）。

- 比较走**摘要**（SHA-256 后 XOR 循环）：直接比字符串会泄长度，早退 `===` 会泄前缀匹配数
- 只收原始 access code，**不收 cookie 那种 `timestamp.signature` 签名令牌**（契约说的是 code），有测试钉住
- cookie 臂先判（浏览器热路径），页面请求放行不变

**实测**（重启后的真实服务）：Bearer + `GET /api/stages` → `200`；错码 → `401`；无凭据 → `401`；cookie 臂 → `200`。**M0 时 Bearer 与匿名臂逐字相同的 401 已经消失。**

### ✅ M1-3 · 每日配额（**已完成**，2026-09-13）

新模块 `lib/server/generation-quota.ts`，在 `POST /api/generate-classroom` 建 job **之前**消费配额。

- 默认 **10 次/UTC 日**（`live-demo.md` 的契约），`GENERATION_DAILY_QUOTA` 可配，`0` = 关闭
- 超限：`403` + `errorCode: QUOTA_EXHAUSTED` + `error: "Daily quota exhausted"` + `Retry-After`
- 每个响应都带 `RateLimit-Limit` / `-Remaining` / `-Reset`（M0 探针当时找不到任何限流头）
- 只计**准入**不计成功：失败的生成通常已经花掉 token，这是成本闸不是成功计数器
- 落 `data/quota/<date>.jsonl`（UTC 日界，与 usage 账本同形），重启不清零；进程内按主题串行

**⚠️ 但主题是 access code，所以限制是「每部署」而不是「每学生」** —— 详见 `lib/server/generation-quota.ts` 头部。理由：**唯一不可伪造的东西是调用者用于认证的凭据**；`anonymous_id` cookie 是客户端可自造的，用它当主题就是「被限制者自己控制配额」。要给一个 30 人的班用，先调高 `GENERATION_DAILY_QUOTA`；真正的按学生切分要等账号（M1-6）。

**实测**（预置 1 条准入 + `GENERATION_DAILY_QUOTA=1`，**零 LLM 花费**）：

```
Bearer POST → 403 QUOTA_EXHAUSTED
  ratelimit-limit: 1 / ratelimit-remaining: 0 / ratelimit-reset: 73981 / retry-after: 73981
  {"errorCode":"QUOTA_EXHAUSTED","error":"Daily quota exhausted", ...}
配额文件行数仍为 1 → 被拒的请求不消耗配额（不会抢走别人的额度）
```

**为什么这个组合是一箭双雕**：能拿到 403 而不是 401，本身就证明 Bearer 穿过了闸门。

> **注意**：`errorCode: QUOTA_EXHAUSTED` 是**新增**的（`api-response.ts`）。没有复用 `RATE_LIMITED`：那个目前是上游 429（"稍后重试"）的语义，而这个是本部署的日上限（"明天再来"）。混用会让客户端在重试无用时让用户重试。

---

### ✅ M1-2b · BYOK 策略：**允许**（2026-09-13 决定，不改码）

如果客户端指定一个服务端**没有**配置的 provider（例如 `x-model: openai:gpt-5` 而服务端无 openai 条目），会落到 unmanaged 分支、用客户端自己的 key。

**已决定：允许。** 学生产品里自带 key 的不是攻击者，是重度用户；也不是成本风险（他自己付钱）。**该决定不产生任何代码改动**，探针的 `byok-headers` 已改为按「已决定的行为」报告，不再列成 M1-2 待办。

若以后要改为拒绝，需在 `resolveModel` 里加一条显式拒绝（形如现有那条 bedrock 门禁，`resolve-model.ts:106`）。

定了这条，剩下的 M1 顺序就单纯是执行：**M1-4 生成服务端化 → M1-6 账号身份**。**M1-1/M1-3/M1-5 已同批做完**（原始理由是「配额要按调用者计数 → 需要 Bearer → Bearer 不存在」，拆开做会得到「按 cookie 计数、非浏览器客户端全部 401」的半成品）。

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

### 四个可运行的产物

```bash
pnpm dev                    # 起服务（默认 3000）
node scripts/spike-api-contract.mjs              # 服务端 API 契约探针（免费检查）
node scripts/spike-api-contract.mjs --generate   # + 一次真实生成（花钱）
pnpm prototype:ipad         # iPad 课堂外壳原型，四个变体

# 界面草图（单文件 HTML，零依赖，不参与构建）—— 想看版式时用这个
cd design/mockups && python3 -m http.server 4173 --bind 0.0.0.0
#   电脑 http://localhost:4173/ipad-pwa-screens.html
#   iPad http://<局域网 IP>:4173/ipad-pwa-screens.html
node design/mockups/export-screens.mjs           # 改完 HTML 重新导出那 12 张 PNG
```

- 探针会在 <http://127.0.0.1:3000> 已就绪时自动读取 `.env.local` 的 access code（**只打印长度，从不打印值**）
- 原型页面：`/prototype/ipad-classroom?variant=A|B|C|D`
- 真机自检页：`/spike/ipad`（**待你在 iPad 上跑**）
- 两个入口页面：`/`（入口/课堂库）与 `/classroom/[id]`（课堂）

---

## ✅ 已核实：iPadOS 26 起，A2HS 不再需要任何声明（2026-09-13）

M3 的「可安装性」工作量比预想小得多，理由是 WebKit 自己改了规则。原文（[WebKit Features in Safari 26.0][safari26]）：

> Now, we are revising the behavior on iOS 26 and iPadOS 26. By default, every website added to the Home Screen opens as a web app. […] **there are now zero requirements for “installability” in Safari.**

> It's similar to how Home Screen web apps on iOS and iPadOS never required Service Workers.

由此得到四条可执行结论：

| 结论 | 说明 |
|---|---|
| **不需要 `apple-mobile-web-app-capable`** | 该 legacy meta 只对 iOS < 26 有意义，而 manifest 的 `display: standalone` 自 iOS 11.4 起就被采纳 —— 两条路径都覆盖了，不必双写 |
| **不需要 service worker 才能安装** | 与 findings 的「离线是缓存层不是数据源」一致；A2HS 的存储豁免与 SW 无关 |
| **manifest 仍然值得有** | 「If you include a Web Application Manifest with your site, the benefits it provides will be part of the user's experience. If you define your icons in the manifest, they're used.」—— 图标与名称来自 manifest，而 iOS < 26 仍靠 `display` |
| **真机待测项不变** | `navigator.storage.persist()` 在 A2HS 下的返回值仍只能在真 iPad 上测 |

**M0 文档里「无 manifest」这一缺口已修**（`app/manifest.ts` + `public/icons/`）。ADR 中「无 manifest / 无 safe-area」的表述里，**manifest 一半已不成立**；safe-area 一半仍成立。

[safari26]: https://webkit.org/blog/17333/webkit-features-in-safari-26-0/

### 同时被审计推翻的一条 ADR 断言

`adr-0001:173` 说「编辑器用 HTML5 DnD（触屏不触发，但**学生路径有按钮兜底**）」。**学生路径确实有兜底**（`components/classroom/` 与 `components/scene-renderers/` 里 `draggable|onDragStart|onDrop` 命中数为 0，学生会话没有任何拖拽依赖）。

但**生成/编辑路径没有**：`components/generation/outlines-editor.tsx:541-570` 的场景重排是 `<button draggable>`，唯一的非拖拽途径是 `Ctrl/Cmd + ArrowUp/Down` —— 在 iPad 上不可达。`onMoveUp` / `onMoveDown` 已在 `:316-317,439-441` 定义，只是从未渲染成按钮。其余三处（时间轴 `ActionsBar.tsx:224`、测验 `QuestionCard.tsx:273`、成员 `AgentRosterPanel.tsx:410`）都有真按钮。

**所以那条 ADR 断言对了一半**：学生路径成立，编辑器路径不成立。修它是在 one file 里接两个按钮，但不属 M3 页面外壳。

---

## M3 · iPad 页面实现 · 计划（**已完成**，2026-09-13）

目标：把原型变体 D 折进真实页面，按生产标准重写（`design/ipad-prototype.md` 的「时序」）。

### 已完成的底座（本会话）

| 改动 | 文件 |
|---|---|
| Web app manifest（图标 192/512 + maskable、`display: standalone`、`theme_color`） | `app/manifest.ts`（新）、`public/icons/*`（新） |
| `viewport-fit=cover` + light/dark `themeColor` + `appleWebApp` | `app/layout.tsx` |
| `h-screen` → `h-[100dvh]`（两个学生会话入口） | `app/classroom/[id]/page.tsx`、`components/classroom/ClassroomSurface.tsx` |

验证：`/manifest.webmanifest` 200、四份图标 200、head 里 viewport/theme-color/manifest 三件齐；`tsc` / `eslint` / `prettier` 净；`tests/classroom` + `tests/components` 197 通过。

### 侦察结论：两处决定了计划形状的事实

**1 · `PlaybackChromeRoot` 同时拥有布局与播放状态，且状态是私有的。**

`components/edit/PlaybackChromeRoot.tsx` 既拥有三栏 flex 布局（`SceneSidebar` | `Header`+`CanvasArea`+`Roundtable` | `ChatArea`），也拥有 `engineMode`、`currentPlaybackActionIndex`、`handlePlayPause` / `handleNextScene` / `handlePreviousScene` —— **全是组件内 `useState`，没有任何 store 选择器**。导出的 ref 句柄只有 `teardown` / `acceptInteractivePick` / `cancelElementPick`。

→ **所以 D 的常驻播放坞（带进度条）不能从外部接**。进度条数据（`currentPlaybackActionIndex` / `totalActions`）今天只传给了 `Roundtable`（`PlaybackChromeRoot.tsx:1831`），而全仓**没有任何进度条**。

选定做法：**外壳作为新模块收 props，`PlaybackChromeRoot` 增加一个分支来渲染它** —— 而不是把状态抽到 store（那是对核心的重构，`AGENTS.md` 明确不要）。可照抄的既有形状是 `components/edit/EditShell/EditShell.tsx`：它已经是 `leftRail` / `bottomRail` / `commandTrailing` 的插槽式外壳。

**2 · 白板的两态模型已经有一半了。**

`lib/store/canvas.ts` 里 `whiteboardOpen` 是单一布尔，但旁边已经有一个 `whiteboardManualVisibilityRevision`：

- **Pi agent 路径已按 revision 门控**（`use-chat-sessions.ts:532-534`：revision 不匹配就丢掉那条 open/close）
- **手动切换是唯一递增 revision 的写者**（`setWhiteboardOpenManually`，`canvas.ts:378-382`）
- **播放引擎路径完全没有门控**：`lib/action/engine.ts:452` / `:854` 直接 `setWhiteboardOpen(...)`

→ 缺的不是「新的冲突解决器」，而是让**播放引擎也走推荐态**。这与 ADR D6 的「学生自主、老师翻只是推荐」正好对上，且 `wb_read` 问浏览器要的是**学生实际视图**（`native-whiteboard.ts:679`），语义已经分好了。

### 三个阶段

| 序 | 阶段 | 内容 | 为什么在这个位置 |
|---|---|---|---|
| **M3-1** | **可安装性底座** ✅ | 上表三行 | 已完。A2HS 是硬性产品要求（存储豁免），且真机自检页 `/spike/ipad` 要它 |
| **M3-2** | **白板两态** ✅ | 见下方「M3-2 已落地」 | 已完。外壳的分段控件就是这两态的渲染面；先把状态做对，UI 才不是假的 |
| **M3-3** | **iPad 外壳** ✅ | 见下方「M3-3 · iPad 竖屏外壳」 | 已完。竖屏：舞台 + 标签栏 + 可翻转的课件/白板 |

**范围提示**：横屏双栏实际上**已经存在** —— 今天的布局就是 `SceneSidebar(220px) | 主区 | ChatArea(340px)`。真正缺的是**竖屏**：768px 宽下 220+340 = 560px 的 chrome 只给舞台留 208px。所以 M3-3 只做了竖屏重排，横屏未动。

### ✅ M3-2 · 白板两态（已完成，2026-09-13）

**三条待定项已按建议定下**（产品负责人确认）：学生的覆盖**跨场景保持**（会话内）、推荐表现为**提示点且不自动切换**、未做选择时**默认跟随推荐**。

状态模型（`lib/store/canvas.ts`）：

| 字段 | 含义 | 谁写 |
|---|---|---|
| `whiteboardRecommendedOpen` | 课程的意图 | 播放引擎、教学 agent |
| `whiteboardOpen` | 学生的实际视图 | **只有学生** |
| `whiteboardFollowsRecommendation` | 铰链；首次手动切换后永久为 false | 只有学生 |

`setWhiteboardOpen` 被**删除**而不是改语义：每个写者现在必须说清自己写的是哪一个。全仓只 6 处调用，均由 `tsc` 找出并逐一定性。

**一个反直觉的连带后果**：原来 `use-chat-sessions.ts:533` 那道 `whiteboardManualVisibilityRevision` 门控被**删掉**了，而不是保留。它存在的唯一目的是拦住一个过期的 in-flight `open` 覆盖学生的手动选择 —— 而视图写入没了之后，它没有任何东西可保护。手动意图现在在结构上获胜，而且更强（不会在下一次请求时失效）。保留它反而只会静默吞掉推荐，也就是**压掉学生最需要看到提示点的那种情况**。

**顺带修了一个既有的计时缺陷**：`ensureWhiteboardOpen` 原来以 `whiteboardOpen`（视图）为门槛，于是**一个场景的播放时长取决于学生的 UI 选择**。现在以推荐态为门槛，同一节课对每个人时长一致。

新增测试 17 个（全绿）：`tests/store/canvas-whiteboard-visibility.test.ts`(7)、`tests/action/whiteboard-recommendation.test.ts`(5)、`tests/components/canvas/canvas-toolbar-whiteboard-hint.test.ts`(5)，并扩写了 `tests/lib/chat/use-chat-sessions.test.ts` 的 agent 路径。两个 mock 因 `setWhiteboardOpen` 消失而需补桩（`engine-latex-fallback`、`playback-chrome-root-element-reference-owner`）—— 属于「改对了」的更新。

**提示点暂时挂在既有工具栏按钮上**（`components/canvas/canvas-toolbar.tsx`），因为它与那枚「白板有内容但你不在看」的内容点**争同一个位置**，必须一起决定优先级：推荐点优先（它是两个里可点击的那个）。M3-3 的分段控件会接管它，状态不用再改。

### ✅ M3-3 · iPad 竖屏外壳（已完成，2026-09-13）

新增模块 `components/classroom/ipad/`（三个）：`portrait-tab-bar.tsx`、`agent-roster-pane.tsx`、`whiteboard-surface-switch.tsx`；新增 `lib/hooks/use-media-query.ts`；`SceneSidebar` 与 `ChatArea` 各加一个 `variant: 'column' | 'pane'`。

**一个偏离交接文档的设计决定（重要）**：本文档原先建议「外壳作为新模块收 props，`PlaybackChromeRoot` 增加一个分支来渲染它」。**没有那样做**，因为那会把三列在两个树位置之间搬迁，而 React 会在**每次旋转时卸载并重挂**整棵子树 —— `ChatArea` 自己拥有 chat session 与流式缓冲区，**旋转 iPad 会把正在讲的课打断**。

改为：三列**留在原树位置不动**，竖屏只是加在它们上面的 CSS —— 外层变 `flex-col`、标签栏加入、按 pane 隐藏（`hidden`，**永不卸载**）。于是旋转不重挂任何东西。代价是 `PlaybackChromeRoot` 多了几处 `portrait &&` 条件，收益是旋转不断课。

**为什么「永不卸载」是硬约束而不是优化**：`ChatAreaRef` 是 `startLecture` / `startDiscussion` / 缓冲区 pause·resume 的唯一入口，**ref 为 null 时这些调用全部静默失效**。同一条理由 `WorkspaceShell` 已经用过（`display:none` 而非卸载）。

**成员面板是新写的，不是复用**：全仓唯一的名单是 `AgentRosterPanel`，而它按构造就是编辑器（contentEditable 姓名、persona textarea、排序、增删），且数据来自 `stage.generatedAgentConfigs` 而非播放选角。`Roundtable` 的头像行是最接近的渲染，但它是页脚里的横向 hover 卡片条，不是列表。

**`[课件|白板]` 分段控件不是第二份状态**：它就是 `whiteboardOpen` 的一个视图，所以它与工具栏那枚铅笔按钮**不可能不一致**。M3-2 的提示点在这里落在 `白板` 一侧（工具栏那枚仍在，横屏时它是唯一入口）。

**新增测试 20 个**：`tests/components/classroom/ipad-shell-components.test.ts`(11)、`tests/hooks/use-media-query.test.ts`(5)，以及扩写 `playback-chrome-root-element-reference-owner.test.ts` 的 4 个竖屏/横屏排列用例（复用该文件已有的全部 mock，而不是另抄 250 行）。

`tests/setup-env.ts` 增加了一个 `matchMedia` polyfill：jsdom 不实现它，而组件合法地会问方向与宽度，缺了它**只是渲染就会抛异常**。

#### ⚠️ 本机无法在浏览器里验证版式（已确认是既有问题，不是本次改动引入）

`/classroom/<id>` 在浏览器里**永远停在 “Loading classroom...”**，且**不发任何 `/api/` 请求**、**无任何 console 错误**。用 `git stash` 回到 `b775f8b` 复现完全相同 —— **基线也挂**。

连带结论：**本仓 e2e 在本机完全跑不了** —— `chromium_headless_shell` 未安装（`~/.cache/ms-playwright` 只有 `chromium-1208` 与 `ffmpeg-1011`），而且即使装上浏览器，课堂页面本身也加载不出来。

因此 M3-3 的验证落在 jsdom 上：排列逻辑（`data-portrait-pane` 的 hidden 切换、`variant` 传参、旋转、标签栏）全部有测试钉住，**但真机/真浏览器的视觉效果未经验证**。这是 M3 目前最大的未知。

（跑 e2e 时另需注意：本机残留的 dev server 会让 Playwright 自己的 `webServer` 起不来，报 "Another next dev server is already running"；先 `pkill -f next-server`。另外本机 shell 的 `http_proxy` 会拦 curl 到局域网 IP，用 `curl --noproxy '*'`。）

### 不在 M3 范围内（已单独记录）

- **service worker / 离线缓存** —— 与可安装性解耦（见上方 Safari 26 一节），且「离线是缓存层不是数据源」需要单独设计
- **iOS 音频被拦截后的恢复路径** —— 今天 `lib/playback/engine.ts:650-655` 静默退化为纯文字旁白；这是独立工作流（需要 UI 状态 + i18n）
- **`outlines-editor.tsx` 的场景重排按钮** —— 见上方 ADR 断言更正

---

## ✅ M3-PWA · 两块页面（已完成，2026-09-13）

用户拍板后按 `design/ipad-pwa-page-spec.md` 实现，拆为 4 个提交（分支 `feat/ipad-pwa-pages`）：

| 提交 | 内容 |
|---|---|
| `4d2f7f8` | 竖屏播放坞 `TransportDock`（旁白 + 只读进度条 + 40/44px 控件） |
| `75535a2` | 分段控件跨方向 + 竖轴手势 `useSurfaceGesture` |
| `e0b3588` | 入口与课堂库拆分（`lib/classroom/entry-view.ts`） |
| `e722404` | 课堂库触屏可达性（重命名/删除不再只靠 hover） |

### ⚠️ 最重要的一个发现：竖屏不挂 `Roundtable` 会**卡死播放**

spec 原文写「代价只是主动讨论卡在竖屏没落点，标签栏的 `badges` 已有」——**那是错的**。

- `lib/playback/engine.ts:714`：讨论触发时引擎**就停在那里**，等 `confirmDiscussion()` 或 `skipDiscussion()`
- 自动跳过是 **`ProactiveCard` 自己的计时器**（`components/chat/proactive-card.tsx:96-118`），而全仓只有 `Roundtable` 渲染那张卡
- 标签栏的 badge 只画个点，**不会调 `skipDiscussion`**

→ 如果照 spec 原文去掉 `Roundtable` 而不管那张卡，**学生没有渠道回答，引擎永远不继续**。
已修：竖屏由 `TransportDock` 托管 `ProactiveCard`（`anchorRef` 锚在 dock 上方），
并有集成测试驱动一次触发并断言 `skip` 真的到达引擎。

**任何以后再动「某个方向不渲染某个组件」的改动，先查它是否是某一引擎状态的唯一出口。**

### 竖屏目前缺的 5 个控件（未解决，见 spec QA-3）

音量/静音、播放倍速、自动播放、演示切换、课件元素拾取 —— 这五项住在 `Roundtable` 的工具栏里，
而那个工具栏是一个整体（没有 `hideToolbar` 这种粒度），所以竖屏 + playback 下它们**不可达**。
下一步可选：dock 上加一个 `⋯` 溢出入口（小 sheet），或者给 `Roundtable` 加 `compact` 变体。

### 两条实测数据（避免了错误的争论）

1. **竖屏课件尺寸与是否保留 `Roundtable` 无关**：两种情况都是 **704×396**（768×1024）。
   课件是被**宽度**卡住的，不是高度。所以那个取舍不关乎空间，只关乎「要不要一个讨论输入口」。
2. **`sceneViewerHeight` 那个内联 `height` 是失效的**：canvas 盒同时有 `flex-1`（`flex-basis: 0%`），
   在列向 flex 容器里 **basis 覆盖 height**。无头 Chromium 实测：600px 容器 → 80+40+288+192，零溢出。
   （这意味着横屏加一行控件不会挤出布局，但也意味着以后别信那个算式。）

### 一次性产物

`design/mockups/` 是设计评审产物，详情见文末「一次性产物」表；在 iPad 上看的方法见上方「四个可运行的产物」。

### 剩下的未决问题（在 spec 的 Part C）

QA-1（横屏分段控件）与 QA-3 的选型（B）已按推荐实现；**未定的是**：
QA-2（白板 16:9 框 vs 占满窗格，现按 16:9）、QA-4（手势仅触控，已按此实现）、
**QA-5（推荐提示：圆点还是加文字胶囊 —— 当前只有圆点，768px 下可能等于没提示）**、
QB-1（单路由 vs `/` + `/new`，现为单路由）、QB-2（竖屏 3 栏，已按 3 栏实现）、
QB-3（文件夹→课程→加号顺序，已按此）、QC-1（“生成过”的判定信号）。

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
| **BYOK 是否允许** | **已定：允许**（M1-2b，2026-09-13） |
| **学生覆盖白板是否跨场景保持** | **已定：跨场景保持**（M3-2） |
| **「老师推荐白板」在 UI 上怎么表现** | **部分已定**：分段控件 `[白板]` 侧一个小圆点，不自动切屏（M3-3/M3-PWA）。**未定的是强度**：768px 下圆点可能等于没提示 —— spec QA-5，建议圆点常驻 + 首次推荐时一次性文字胶囊 |
| **usage 落库的表设计** | M1-5。现在写 `data/usage/*.jsonl` |
| **生成服务端化的队列方案** | M1-4。建议复用 `lib/server/agent-runtime/` 的 lease 模型，而不是引入 pg-boss 之类 |
| **竖屏丢掉的那 5 个控件怎么办** | 音量/倍速/自动播放/演示/元素拾取。dock 加 `⋯` 溢出入口，还是给 `Roundtable` 加 `compact` 变体。见 spec QA-3 |
| **白板占 16:9 框还是占满窗格** | 现按 16:9（今天的做法）。spec QA-2：原型 D 的「占满」只是占位方框，改真实白板坐标系风险高于收益 |
| **入口是单路由还是 `/` + `/new`** | 现为单路由 view 状态（QB-1）。代价：待生成页没有可分享地址，且浏览器返回键会离开应用 |
| **「生成过课堂」用哪个信号判定** | 现为 `listStages()` 非空（QC-1）。若按「点过生成」算，需要额外的本地标记 |

---

## 不要做的事

这些**已经刻意否决过**。全仓通用那两条（`/docs` 用 `git add -f`、把原型当生产代码提升）见 [`AGENTS.md`](../AGENTS.md)；下面是 iPad 工作专有的：

| 别做 | 原因 |
|---|---|
| **不要抽包做瘦客户端** | P2/P3 已否决。播放引擎（`lib/playback` + `lib/action`，约 2.5k LOC）与课堂渲染组件（`components/scene-renderers` 等，约 10k LOC）**没有发布为 npm 包**，自建瘦客户端需抽 20k–45k LOC |
| **不要把离线当数据源** | 已修正为：离线是**服务端 API 响应的缓存层**，不是数据源 |
| **不要以 Vercel 为默认部署目标** | 生成路径依赖 fs 与长任务（M1-4 之前无法托管） |
| **不要给 `DEFAULT_MODEL` 加代码回落** | 注释说明了刻意的取舍：宁可真失败，不静默选供应商默认 |
| **不要让竖屏不挂某个组件，而它是唯一能解卡引擎的出口** | M3-PWA 踩过：去掉 `Roundtable` 就没人能回答主动讨论卡，而引擎在触发点**无限等待**（`engine.ts:714`）。以后再动「某方向不渲染 X」之前，先查 X 是否持有一引擎状态 |
| **不要相信 `PlaybackChromeRoot` 里 `sceneViewerHeight` 那个算式** | 它旁边就是 `flex-1`（`flex-basis: 0%`），实测 **basis 覆盖内联 height** —— 真正决定布局的是 flex，算式只影响可读性 |

---

## 一次性产物（用完即删）

| 路径 | 何时删 |
|---|---|
| `app/prototype/ipad-classroom/` | **M3-PWA 已把 D 落地，现在就可以删** —— 但删前按 `design/ipad-prototype.md` 的「时序」先把四个变体整体提交到一次性分支 |
| `components/prototype/PrototypeSwitcher.tsx` | 同上 |
| `app/spike/ipad/page.tsx` | 真机四项测量记录完成后 |
| `scripts/spike-api-contract.mjs` | M1 完成后（或保留为回归探针，由你定） |
| `package.json` 的 `prototype:ipad` 脚本 | 同原型 |
| `design/mockups/`（HTML + 12 PNG + 导出脚本） | M3-PWA 的页面定稿后 |

删除前按 `design/ipad-prototype.md` 的「时序」一节操作：先把四个变体整体提交到一次性分支（它们是**一手资料** —— 值钱的是"另外三个长什么样"），再从主干删除。

---

## 工作区状态

**当前分支 `feat/ipad-pwa-pages`**（从 `docs/ipad-m0-plan` 的 `b98b070` 开出来的）。
M0/M1/M3 的历史提交还在 `docs/ipad-m0-plan` 上；两个分支没有分叉冲突，但**新会话请先确认自己在哪个分支上**。

```
e722404 fix(home): make every course action reachable without a cursor        ← PR-4
e0b3588 feat(home): land on the composer or the library, first read decides   ← PR-3
75535a2 feat(classroom): flip control and gesture on both sides of the glass  ← PR-2
4d2f7f8 feat(classroom): portrait lesson gets a transport a finger can use    ← PR-1
49a2634 docs(ipad): spec the iPad PWA pages, with a reviewable mockup
b98b070 feat(classroom): lay the classroom out for a portrait iPad            ← M3-3
```

`.env.local` **不入库**（gitignored，已确认）。所以 **M1-2a 的 `DEFAULT_MODEL` 只存在于本机**，任何新部署都必须重新设——这也是为什么它被标成**部署前置条件**。

### M3-PWA 改了什么（新增文件）

| 文件 | 改动 |
|---|---|
| `components/classroom/ipad/transport-dock.tsx` | **新**：竖屏播放坞（字幕 + 只读进度条 + 40/44px 控件 + 讨论卡锚点） |
| `lib/hooks/use-surface-gesture.ts` | **新**：竖轴翻面手势 + 三道闸（豁免区/单指非鼠标/主轴判定） |
| `lib/classroom/entry-view.ts` | **新**：`resolveEntryView` —— `null`（读不到）≠ `[]`（没课） |
| `app/page.tsx` | 入口/课堂库拆为两屏（`hidden` 切，不卸载）；3 栏网格；加号卡；错误态；安全区 |
| `components/edit/PlaybackChromeRoot.tsx` | 竖屏不挂 `Roundtable`（改由 dock 托管讨论卡）；分段控件跨方向；手势接入 |
| `components/whiteboard/index.tsx`、`components/scene-renderers/InteractiveIframeHost.tsx` | 各加一个 `data-gesture-exempt` |
| `components/discovery/move-to-folder-menu.tsx` | 尺寸/位置跟其他两个卡内按钮对齐 |
| `tests/setup-env.ts` | 新增 `ResizeObserver` 桩（同 `matchMedia` 的理由：jsdom 没有，而课程卡要量尺寸） |

新增测试 31 个：`tests/classroom/entry-view.test.ts`(4)、`tests/classroom/entry-screens.test.ts`(8，**挂载真的 `app/page.tsx`**)、
`tests/hooks/use-surface-gesture.test.ts`(10)、`ipad-shell-components.test.ts` 的 `TransportDock` 段(9)。
还扩写了 `playback-chrome-root-element-reference-owner.test.ts` 的竖屏 describe（新增 4 个）。

### 一个测试怎么写「不依赖 hover」

jsdom **不做布局**，所以 `getBoundingClientRect` 永远是 0 —— 触摸目标尺寸没法真的量。
现做法是钉住 utility 类名（`size-9`、`pointer-coarse:opacity-100`）并在注释里写明这是意图而非实测。
若要真量，得用无头 Chromium（见 `design/mockups/export-screens.mjs` 的做法）。

### M1-1/M1-3 改了什么

| 文件 | 改动 |
|---|---|
| `proxy.ts` | Bearer 分支（摘要比较） |
| `lib/server/generation-quota.ts` | **新**：每日配额（双后端：库 / 文件） |
| `app/api/generate-classroom/route.ts` | 建 job 前消费配额 + 403 + `RateLimit-*` |
| `lib/server/api-response.ts` | 新增 `QUOTA_EXHAUSTED` |
| `.env.example` | 新增 `GENERATION_DAILY_QUOTA`（CONTRIBUTING 要求同步） |
| `tests/server/generation-quota.test.ts` 等 3 个 | **新**：40 个测试 |

### M1-5 改了什么

| 文件 | 改动 |
|---|---|
| `lib/persistence/usage-records.ts` | **新**：`usage_records` 表 + 插入 / 按月读取 |
| `lib/persistence/generation-quota-counter.ts` | **新**：`generation_quota_counter` + 单语句原子准入 |
| `lib/persistence/server-provider.ts` | 装两个新 schema；新增 `getOptionalServerQueryable()`（**唯一**的后端选择点） |
| `lib/server/usage-storage.ts` | `recordUsage` / `readUsageRecords` 接双后端；测试守卫扩到“给了 queryable 也算明确指定” |
| `lib/server/generation-quota.ts` | 接双后端；头部改成后端能力对照表 |
| `tests/persistence/route.test.ts` | 补上两个新模块的 mock（bootstrap 现在会触及它们，不补就挂；这是**改对了**，已隔离验证） |
| `tests/persistence/*.pg.test.ts`、`tests/server/accounting-dispatch.pg.test.ts` | **新**：28 个 PGlite 测试 |

### 全量测试套件的已知红色（**先别追，除非你要动它们**）

`pnpm test` 在本机**不是全绿的**，而且**同一个文件集合每次跑的结果不一样**：

| 跑法 | 结果 |
|---|---|
| 全量（M1-5 前） | 63 failed / 11 个文件 |
| 全量（M1-5 后） | 59–66 failed / 10–14 个文件（两次跑） |
| 上面那 14 个文件单独一组、**改动前** | 53 failed / 6 个文件 |
| 同一组、**改动后** | 55 failed / 7 个文件 |
| 相关套件一组（M3-PWA，`tests/classroom tests/components tests/i18n`） | **321 passed / 27 files，全绿** |
| `tests/components tests/hooks tests/i18n`（M3-PWA） | 每次都有 2–3 条红，均为 `server-backed-tts` / `use-scene-generator-retry`，**单独跑全绿** |

**结论**：这些文件一起跑就会挂（每个动辄 7–20s，`chat-storage` 一组 209s），**单个跑大多能过**——是这台机器的资源竞争，不是某个确定性 bug。集合里既有 M0 时代就红的（`chat-storage`、`quiz/runtime`、`workspace-rail-session-rename`、`classroom-generation-retry`、`asset-byte-store`…），也有随内存压力飘进飘出的。

**M3-PWA 时的经验**：跑大杂烩前先把范围收窄。`tests/classroom tests/components tests/i18n` 这三组稳定全绿，可以当作回归门；
一旦把 `tests/hooks` 拉进来就开始飘。**红的那两个文件先单独重跑一遍再下结论。**

**本仓 CI 是否红未知** —— 如果 CI 是绿的，那就是纯本地环境问题；如果也是红的，这是一个独立的待办（不属 M1）。

#### ⚠️ 一条值得记住的教训：不要静态 import 持久层

M1-5 第一版在 `lib/server/usage-storage.ts` 里**静态** import 了 `lib/persistence/server-provider`。后果不是功能坏了，而是：

```
同一组 14 个文件：eager 静态 import → 13 个文件红 / 63 条
                lazy 动态 import →  7 个文件红 / 55 条（≈ 基线 6 / 53）
```

`usage-storage` 被 `lib/ai/llm.ts` 在**每一次 LLM 调用**上触及，静态 import 把 `pg` 驱动 + storage 包 + 文档校验器拖进了每一个消费者（含所有测试进程）。现已全改为**函数内 `await import()`**（与 `llm.ts` 本来就懒加载 `usage-storage` 同一个理由）。**下次往这条路径上加东西时别退回静态 import。**

#### 一个容易被踩到的守卫

`tests/providers/provider-neutrality-guard.test.ts` 按**厂商 token 出现次数**给文件记账（`lib/persistence/server-provider.ts` 是 `['pg', 13]`）。在那些文件里多写一个含 `pg` 的 import 就会把它记成“新增厂商知识”而变红。M1-5 因此把 `getOptionalServerQueryable()` 的返回类型改成已有的 `ConnectableQueryable`（该 import 路径不含 token），而**不是**去改 allowlist。

### `data/` 下的产物（被 gitignore）

```
data/classrooms/-8ELN332vl.json    ← M0 真实生成的课堂；也是原型 fixture 的来源，别删
data/classrooms/KPJx89lgT9.json    ← M1-2a 复测的第一轮（被误判为失败，实为成功）
data/classrooms/yPLJNVIoHE.json    ← M1-2a 复测的最终产物（succeeded）
data/classroom-jobs/F9D-ioK7JA.json (failed — 缺 DEFAULT_MODEL，正是 M1-2a 的证据，**保留**)
data/classroom-jobs/*.json          (其余 succeeded)
data/usage/2026-09.jsonl            ← **260 行历史，M1-5 后不再被 /api/usage 读取**（见迁移注意）
data/quota/                          ← M1-3 的文件后端目录；现在有库时不再写入，空着
```

> `F9D-ioK7JA.json` 是缺口存在的**唯一**运行时证据 —— 修好后就再也复现不出来了，别清理。

Postgres 里的账本（`DATABASE_URL` 指向的本机 openmaic 库）：

```
usage_records              3 行（M1-5 实测那次生成；旧 jsonl 的 260 行未回填）
generation_quota_counter   0 行（实测后已清空，今天没被锁住）
```

## 本机会话遗留

`next-server` 仍在 3000 上跑着（本项目目录），且它继承了 shell 里的 `ANTHROPIC_API_KEY`。下次开工先确认状态：

```bash
ss -ltnp | grep -E ":300[0-9]"    # 有没有残留 dev server
ps -eo pid,etime,cmd | grep next-server | grep -v grep
```
