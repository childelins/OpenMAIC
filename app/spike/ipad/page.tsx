'use client';

/**
 * iPad device self-check — the client half of the M0 spike.
 *
 * Everything here is measured *on the device*, because the server half
 * (`scripts/spike-api-contract.mjs`) can prove what the API does but cannot
 * prove what iPadOS does to a tab. The open questions this page answers each
 * gate a different piece of the plan:
 *
 *   1. Does `navigator.storage.persist()` return true when the app is on the
 *      Home Screen?  -> decides whether an offline cache is a real cache or a
 *      7-day time bomb. WebKit's own docs say eviction skips origins "in
 *      persistent mode" and that `persist()` is granted on heuristics "like
 *      whether the website is opened as a Home Screen Web App" — verify it.
 *   2. How long is the tab suspended when the student switches apps?
 *      -> decides whether server-driven generation is mandatory or merely
 *      desirable. A 5-minute suspension window is survivable; a 1-second one
 *      is not.
 *   3. Does `speechSynthesis` have a usable Chinese voice, and how long until
 *      audio starts?
 *      -> decides browser TTS vs. server TTS for narration.
 *   4. How does `visualViewport` behave in Split View / Stage Manager?
 *      -> decides the classroom layout strategy (see the fixed 16:9 stage).
 *
 * The page is intentionally dependency-free and never talks to the API, so it
 * works even behind the access-code modal and even with the server unreachable.
 * That is deliberate: a probe that needs the thing it is probing is not a probe.
 *
 * Reachable at /spike/ipad. Not linked from anywhere — this is a spike, not a
 * feature, and it should be deleted once the findings are recorded.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

// ------------------------------------------------------------------ types

interface EnvFacts {
  userAgent: string;
  screen: string;
  viewport: string;
  dpr: number;
  orientation: string;
  standaloneDisplayMode: boolean;
  navigatorStandalone: boolean;
  isHomeScreenApp: boolean;
  pointerCoarse: boolean;
  maxTouchPoints: number;
}

interface StorageFacts {
  supported: boolean;
  estimate?: { usageMb: number; quotaMb: number; percentOfQuota: number };
  persisted?: boolean;
  persistRequestResult?: boolean | 'threw';
  persistError?: string;
}

interface IdbFacts {
  status: 'untested' | 'ok' | 'failed';
  wroteBytes?: number;
  readBackBytes?: number;
  roundTripMs?: number;
  error?: string;
}

interface SuspensionFacts {
  ticks: number;
  maxGapMs: number;
  lastGapMs: number;
  events: string[];
}

interface TtsFacts {
  supported: boolean;
  voiceCount: number;
  chineseVoices: string[];
  status: 'idle' | 'speaking' | 'done' | 'failed';
  speakCallToStartMs?: number;
  error?: string;
}

// --------------------------------------------------------------- utilities

function mb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

function readEnvFacts(): EnvFacts {
  const standaloneDisplayMode =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(display-mode: standalone)').matches === true;
  // Safari predates the display-mode media query for Home Screen apps and still
  // exposes its own flag. Both are read: they disagree on older iPadOS, and the
  // stricter answer would understate the installed case.
  const navigatorStandalone =
    typeof navigator !== 'undefined' &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true;

  return {
    userAgent: navigator.userAgent,
    screen: `${screen.width}×${screen.height}`,
    viewport: `${window.innerWidth}×${window.innerHeight}`,
    dpr: window.devicePixelRatio,
    orientation: screen.orientation?.type ?? 'unknown',
    standaloneDisplayMode,
    navigatorStandalone,
    isHomeScreenApp: standaloneDisplayMode || navigatorStandalone,
    pointerCoarse: window.matchMedia?.('(pointer: coarse)').matches === true,
    maxTouchPoints: navigator.maxTouchPoints,
  };
}

/**
 * Write, read back, and delete a small IndexedDB value.
 *
 * Not a capacity test — a *liveness* test. If the app is going to cache
 * courseware locally, the failure that matters is "IndexedDB exists but throws
 * on open", which is what an evicted-partial-state origin looks like.
 */
async function exerciseIndexedDb(): Promise<Omit<IdbFacts, 'status'>> {
  const started = performance.now();
  const dbName = 'spike-ipad';
  const payload = new Uint8Array(64 * 1024); // 64 KiB
  crypto.getRandomValues(payload.subarray(0, 1024));

  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains('probe')) open.result.createObjectStore('probe');
    };
    open.onerror = () => reject(new Error(`open failed: ${open.error?.message ?? 'unknown'}`));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('probe', 'readwrite');
      tx.objectStore('probe').put(payload, 'blob');
      tx.onerror = () => reject(new Error(`write failed: ${tx.error?.message ?? 'unknown'}`));
      tx.oncomplete = () => {
        const readTx = db.transaction('probe', 'readonly');
        const get = readTx.objectStore('probe').get('blob');
        get.onerror = () => reject(new Error('read failed'));
        get.onsuccess = () => {
          const value = get.result as Uint8Array | undefined;
          const readBack = value?.byteLength ?? 0;
          const cleanup = db.transaction('probe', 'readwrite');
          cleanup.objectStore('probe').delete('blob');
          cleanup.oncomplete = () => {
            db.close();
            resolve({
              wroteBytes: payload.byteLength,
              readBackBytes: readBack,
              roundTripMs: Math.round(performance.now() - started),
            });
          };
        };
      };
    };
  });
}

// -------------------------------------------------------------- components

function Row({
  label,
  value,
  tone = 'normal',
}: {
  label: string;
  value: string;
  tone?: 'normal' | 'good' | 'bad' | 'warn';
}) {
  const toneClass = {
    normal: 'text-slate-900 dark:text-slate-100',
    good: 'text-emerald-700 dark:text-emerald-400 font-semibold',
    bad: 'text-red-700 dark:text-red-400 font-semibold',
    warn: 'text-amber-700 dark:text-amber-400 font-semibold',
  }[tone];
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-slate-200 py-2.5 last:border-0 dark:border-slate-700">
      <span className="shrink-0 text-sm text-slate-500 dark:text-slate-400">{label}</span>
      <span className={`text-right text-base break-all ${toneClass}`}>{value}</span>
    </div>
  );
}

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">{title}</h2>
      {subtitle && (
        <p className="mt-1 mb-3 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
      )}
      <div className={subtitle ? '' : 'mt-3'}>{children}</div>
    </section>
  );
}

/** ≥44pt touch target, per Apple's guidance — the page is its own first test. */
function ProbeButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-[52px] w-full rounded-xl bg-slate-900 px-5 text-base font-semibold text-white active:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:active:bg-slate-300"
    >
      {children}
    </button>
  );
}

// ------------------------------------------------------------------- page

export default function IpadSpikePage() {
  const [env, setEnv] = useState<EnvFacts | null>(null);
  const [storage, setStorage] = useState<StorageFacts>({ supported: false });
  const [idb, setIdb] = useState<IdbFacts>({ status: 'untested' });
  const [suspension, setSuspension] = useState<SuspensionFacts>({
    ticks: 0,
    maxGapMs: 0,
    lastGapMs: 0,
    events: [],
  });
  const [tts, setTts] = useState<TtsFacts>({
    supported: false,
    voiceCount: 0,
    chineseVoices: [],
    status: 'idle',
  });

  const lastTickRef = useRef<number>(0);
  const eventsRef = useRef<string[]>([]);

  const note = useCallback((message: string) => {
    const stamp = new Date().toLocaleTimeString();
    eventsRef.current = [`${stamp}  ${message}`, ...eventsRef.current].slice(0, 40);
  }, []);

  // ---- environment + storage + IndexedDB: run once on mount

  useEffect(() => {
    setEnv(readEnvFacts());

    // Storage capability. estimate() and persisted() need no gesture; persist()
    // may, so its result is recorded but never relied upon here.
    void (async () => {
      if (!navigator.storage) {
        setStorage({ supported: false });
        return;
      }
      const facts: StorageFacts = { supported: true };
      try {
        const estimate = await navigator.storage.estimate();
        if (estimate.usage !== undefined && estimate.quota !== undefined) {
          facts.estimate = {
            usageMb: mb(estimate.usage),
            quotaMb: mb(estimate.quota),
            percentOfQuota: Math.round((estimate.usage / estimate.quota) * 1000) / 10,
          };
        }
      } catch (error) {
        facts.persistError = `estimate() failed: ${(error as Error).message}`;
      }
      try {
        facts.persisted = (await navigator.storage.persisted?.()) ?? undefined;
      } catch {
        /* persisted() is optional; absence is itself a finding */
      }
      setStorage({ ...facts });
    })();

    void exerciseIndexedDb()
      .then((result) =>
        setIdb({ status: result.readBackBytes === result.wroteBytes ? 'ok' : 'failed', ...result }),
      )
      .catch((error: Error) => setIdb({ status: 'failed', error: error.message }));

    // TTS inventory can be read without a gesture; speaking cannot.
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const collect = () => {
        const voices = window.speechSynthesis.getVoices();
        setTts((previous) => ({
          ...previous,
          supported: true,
          voiceCount: voices.length,
          chineseVoices: voices
            .filter((voice) => /^zh|cmn|yue/i.test(voice.lang))
            .map((voice) => `${voice.name} (${voice.lang})${voice.localService ? '' : ' [net]'}`),
        }));
      };
      collect();
      window.speechSynthesis.addEventListener('voiceschanged', collect);
      return () => window.speechSynthesis.removeEventListener('voiceschanged', collect);
    }
    setTts((previous) => ({ ...previous, supported: false }));
  }, []);

  // ---- suspension heartbeat: the core measurement

  useEffect(() => {
    lastTickRef.current = Date.now();
    note('heartbeat started');

    const timer = window.setInterval(() => {
      const now = Date.now();
      const gap = now - lastTickRef.current;
      lastTickRef.current = now;
      setSuspension((previous) => ({
        ticks: previous.ticks + 1,
        // The scheduled interval is 1000ms. Anything meaningfully above that is
        // the browser having stopped running timers, which is exactly what
        // happens when iPadOS suspends a backgrounded tab. Recorded rather than
        // thresholded, so the shape of the stall is visible.
        maxGapMs: Math.max(previous.maxGapMs, Math.round(gap)),
        lastGapMs: Math.round(gap),
        events: eventsRef.current,
      }));
    }, 1000);

    const onVisibility = () => {
      note(`visibilitychange → ${document.visibilityState}`);
      setSuspension((previous) => ({ ...previous, events: eventsRef.current }));
    };
    // Page Lifecycle events. Safari's support is partial — if these never fire,
    // that is itself the answer to "can the page save state before suspension".
    const onFreeze = () => note('freeze');
    const onResume = () => note('resume');

    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('freeze', onFreeze);
    document.addEventListener('resume', onResume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', onFreeze);
      document.removeEventListener('resume', onResume);
    };
  }, [note]);

  // ---- visualViewport: live readings for Split View / Stage Manager

  const [viewport, setViewport] = useState<string>('—');
  useEffect(() => {
    const read = () => {
      const vv = window.visualViewport;
      const parts = [
        `window ${window.innerWidth}×${window.innerHeight}`,
        vv
          ? `visualViewport ${Math.round(vv.width)}×${Math.round(vv.height)} @${Math.round(vv.scale * 100)}%`
          : 'visualViewport unavailable',
        `offset ${Math.round(vv?.offsetTop ?? 0)},${Math.round(vv?.offsetLeft ?? 0)}`,
        `dvh ${window.innerHeight}px`,
        `safeArea inset ${getComputedStyle(document.documentElement).getPropertyValue('--spike-safe-bottom') || 'unset'}`,
      ];
      setViewport(parts.join('\n'));
    };
    read();
    window.addEventListener('resize', read);
    window.addEventListener('orientationchange', read);
    window.visualViewport?.addEventListener('resize', read);
    window.visualViewport?.addEventListener('scroll', read);
    return () => {
      window.removeEventListener('resize', read);
      window.removeEventListener('orientationchange', read);
      window.visualViewport?.removeEventListener('resize', read);
      window.visualViewport?.removeEventListener('scroll', read);
    };
  }, []);

  // ---- user-gesture actions

  const requestPersistence = async () => {
    if (!navigator.storage?.persist) {
      setStorage((previous) => ({
        ...previous,
        persistRequestResult: 'threw',
        persistError: 'persist() unavailable',
      }));
      return;
    }
    try {
      const granted = await navigator.storage.persist();
      const persisted = await navigator.storage.persisted?.();
      setStorage((previous) => ({ ...previous, persistRequestResult: granted, persisted }));
      note(`storage.persist() → ${granted}`);
    } catch (error) {
      setStorage((previous) => ({
        ...previous,
        persistRequestResult: 'threw',
        persistError: (error as Error).message,
      }));
    }
  };

  const speakChinese = () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      '这是一段中文语音测试，用于测量开始播放的延迟。',
    );
    utterance.lang = 'zh-CN';
    const chinese = window.speechSynthesis.getVoices().find((voice) => /^zh|cmn/i.test(voice.lang));
    if (chinese) utterance.voice = chinese;

    const calledAt = performance.now();
    utterance.onstart = () => {
      setTts((previous) => ({
        ...previous,
        status: 'speaking',
        speakCallToStartMs: Math.round(performance.now() - calledAt),
      }));
      note('TTS started');
    };
    utterance.onend = () => setTts((previous) => ({ ...previous, status: 'done' }));
    utterance.onerror = (event) =>
      setTts((previous) => ({ ...previous, status: 'failed', error: `${event.error}` }));

    setTts((previous) => ({
      ...previous,
      status: 'idle',
      speakCallToStartMs: undefined,
      error: undefined,
    }));
    window.speechSynthesis.speak(utterance);
  };

  const resetHeartbeat = () => {
    eventsRef.current = [];
    lastTickRef.current = Date.now();
    setSuspension({ ticks: 0, maxGapMs: 0, lastGapMs: 0, events: [] });
    note('heartbeat reset');
  };

  // ---- render

  const installedTone = env?.isHomeScreenApp ? 'good' : 'bad';

  return (
    <main
      className="min-h-[100dvh] w-full bg-slate-50 px-4 py-6 dark:bg-slate-950"
      // Mirrors the safe-area inset readout above, so the measurement and the
      // CSS that would consume it are demonstrably the same number.
      style={{ ['--spike-safe-bottom' as string]: 'env(safe-area-inset-bottom)' }}
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <header>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">
            iPad 自检 · M0 尖刺
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            四项测量，各自决定一个方案分支。在 iPad Safari
            打开一次，再「添加到主屏幕」后打开第二次，对比结果。
          </p>
        </header>

        <Card
          title="① 是否已安装到主屏"
          subtitle="决定离线缓存是不是真的缓存。WebKit 文档：处于 persistent 模式的 origin 会被排除在驱逐之外，而 persist() 的授予启发式之一正是「以主屏 Web App 方式打开」。"
        >
          <Row
            label="主屏 App"
            value={env ? (env.isHomeScreenApp ? '是 — 已安装' : '否 — 普通标签页') : '读取中…'}
            tone={env ? installedTone : 'normal'}
          />
          <Row
            label="display-mode: standalone"
            value={env ? String(env.standaloneDisplayMode) : '—'}
          />
          <Row label="navigator.standalone" value={env ? String(env.navigatorStandalone) : '—'} />
          <div className="mt-4">
            <ProbeButton onClick={requestPersistence}>请求持久化存储 persist()</ProbeButton>
          </div>
          <div className="mt-3">
            <Row
              label="persisted()"
              value={storage.persisted === undefined ? '—' : String(storage.persisted)}
              tone={storage.persisted ? 'good' : 'warn'}
            />
            <Row
              label="persist() 返回值"
              value={
                storage.persistRequestResult === undefined
                  ? '未请求'
                  : storage.persistRequestResult === 'threw'
                    ? `抛错: ${storage.persistError}`
                    : String(storage.persistRequestResult)
              }
              tone={
                storage.persistRequestResult === true
                  ? 'good'
                  : storage.persistRequestResult === undefined
                    ? 'normal'
                    : 'bad'
              }
            />
            <Row
              label="已用 / 配额"
              value={
                storage.estimate
                  ? `${storage.estimate.usageMb} MB / ${storage.estimate.quotaMb} MB (${storage.estimate.percentOfQuota}%)`
                  : '不可用'
              }
            />
          </div>
        </Card>

        <Card
          title="② 标签页挂起窗口"
          subtitle="切到别的 App 待 2 分钟再回来，看 maxGap 是否远超 1000ms。这决定生成必须服务端化，还是可以先靠浏览器撑住。"
        >
          <Row label="心跳次数" value={String(suspension.ticks)} />
          <Row
            label="最大间隔"
            value={`${suspension.maxGapMs} ms`}
            tone={
              suspension.maxGapMs > 3000 ? 'bad' : suspension.maxGapMs > 1500 ? 'warn' : 'normal'
            }
          />
          <Row label="上次间隔" value={`${suspension.lastGapMs} ms`} />
          <div className="mt-4">
            <ProbeButton onClick={resetHeartbeat}>重置计数</ProbeButton>
          </div>
          <pre className="mt-3 max-h-52 overflow-auto rounded-lg bg-slate-100 p-3 text-xs leading-relaxed text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {suspension.events.length > 0 ? suspension.events.join('\n') : '（暂无事件）'}
          </pre>
        </Card>

        <Card
          title="③ IndexedDB 可用性"
          subtitle="离线缓存的载体。这里只测「能开能读写」，不测容量。"
        >
          <Row
            label="状态"
            value={
              idb.status === 'untested' ? '测试中…' : idb.status === 'ok' ? '读写正常' : '失败'
            }
            tone={idb.status === 'ok' ? 'good' : idb.status === 'failed' ? 'bad' : 'normal'}
          />
          {idb.status === 'ok' && (
            <>
              <Row label="写入 / 读回" value={`${idb.wroteBytes} / ${idb.readBackBytes} 字节`} />
              <Row label="往返耗时" value={`${idb.roundTripMs} ms`} />
            </>
          )}
          {idb.error && <Row label="错误" value={idb.error} tone="bad" />}
        </Card>

        <Card
          title="④ 语音合成"
          subtitle="必须由手势触发（iOS 要求）。关注「调用到出声」的延迟——超过约 1 秒就说明旁白该走服务端 TTS。"
        >
          <Row
            label="speechSynthesis"
            value={tts.supported ? '可用' : '不可用'}
            tone={tts.supported ? 'good' : 'bad'}
          />
          <Row label="语音总数" value={String(tts.voiceCount)} />
          <Row
            label="中文语音"
            value={tts.chineseVoices.length > 0 ? String(tts.chineseVoices.length) : '无'}
            tone={tts.chineseVoices.length > 0 ? 'good' : 'bad'}
          />
          {tts.chineseVoices.length > 0 && (
            <pre className="mt-2 max-h-32 overflow-auto rounded-lg bg-slate-100 p-3 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {tts.chineseVoices.join('\n')}
            </pre>
          )}
          <div className="mt-4">
            <ProbeButton onClick={speakChinese}>播放中文测试语音</ProbeButton>
          </div>
          <div className="mt-3">
            <Row label="状态" value={tts.status} />
            <Row
              label="调用→出声"
              value={tts.speakCallToStartMs === undefined ? '—' : `${tts.speakCallToStartMs} ms`}
              tone={
                tts.speakCallToStartMs === undefined
                  ? 'normal'
                  : tts.speakCallToStartMs > 1000
                    ? 'warn'
                    : 'good'
              }
            />
            {tts.error && <Row label="错误" value={tts.error} tone="bad" />}
          </div>
        </Card>

        <Card
          title="⑤ 视口与环境"
          subtitle="分屏 / Stage Manager 下切一次窗口，看 visualViewport 是否跟着变。课堂舞台是固定 16:9，这是布局策略的依据。"
        >
          <pre className="rounded-lg bg-slate-100 p-3 text-xs leading-relaxed text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {viewport}
          </pre>
          {env && (
            <div className="mt-3">
              <Row label="屏幕" value={env.screen} />
              <Row label="初始视口" value={env.viewport} />
              <Row label="DPR" value={String(env.dpr)} />
              <Row label="方向" value={env.orientation} />
              <Row label="pointer: coarse" value={String(env.pointerCoarse)} />
              <Row label="maxTouchPoints" value={String(env.maxTouchPoints)} />
            </div>
          )}
        </Card>

        <Card title="原始 UA">
          <pre className="rounded-lg bg-slate-100 p-3 text-xs break-all text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {env?.userAgent ?? '—'}
          </pre>
        </Card>

        <footer className="pb-8 text-center text-xs text-slate-400">
          一次性尖刺页 · 记录完结论即可删除
        </footer>
      </div>
    </main>
  );
}
