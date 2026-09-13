/**
 * 重新导出 design/mockups/screens/ 下的界面图。
 *
 * 一次性脚本，但留下来是为了可复现：改了 ipad-pwa-screens.html 之后跑它，
 * 图片就会跟上，而不是靠手工截图。
 *
 *   node design/mockups/export-screens.mjs
 *
 * 依赖仓库根已有的 @playwright/test 与 chromium-1208（`npx playwright install` 装过）。
 * 路径按本仓库的 pnpm 布局写死；换布局就改这一行 import。
 */
import { chromium } from '../../node_modules/@playwright/test/index.mjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const PAGE = `file://${path.join(here, 'ipad-pwa-screens.html')}`;
const OUT = path.join(here, 'screens') + path.sep;

/**
 * [屏, 要改的 dataset 语句, 输出文件名]
 *
 * 第三列是**语句字符串**，以 `s`（当前 `.screen` 元素）为作用域执行。
 * 不要图省事换成箭头函数：`new Function('s', 'x => ...')` 只会求值出一个函数
 * 而从不执行它，于是所有变体会静默地截成同一张图（这个坑踩过一次，
 * 当时是靠"两个文件大小一模一样"发现的）。
 */
const JOBS = [
  ['splash', '', '01-启动屏'],
  ['create', '', '02-待生成页'],
  ['library', '', '03-课堂库-横屏-正常'],
  ['library', "s.dataset.libstate='error'", '03b-课堂库-横屏-加载失败'],
  ['library-p', "s.dataset.qb2='3col'", '04-课堂库-竖屏-3栏'],
  ['library-p', "s.dataset.qb2='2col'", '04b-课堂库-竖屏-2栏'],
  [
    'classroom-p',
    "s.dataset.qa3='B';s.dataset.surface='slide';s.dataset.reco='dot';s.dataset.board='box';",
    '05-课堂页-竖屏-只播放坞',
  ],
  [
    'classroom-p',
    "s.dataset.qa3='A';s.dataset.surface='slide';s.dataset.reco='pill';",
    '05b-课堂页-竖屏-保留Roundtable',
  ],
  [
    'classroom-p',
    "s.dataset.qa3='B';s.dataset.surface='board';s.dataset.board='box';",
    '05c-课堂页-竖屏-白板16比9',
  ],
  [
    'classroom-p',
    "s.dataset.qa3='B';s.dataset.surface='board';s.dataset.board='fill';",
    '05d-课堂页-竖屏-白板占满窗格',
  ],
  ['classroom-l', "s.dataset.qa1='on'", '06-课堂页-横屏-有分段控件'],
  ['classroom-l', "s.dataset.qa1='off'", '06b-课堂页-横屏-无分段控件'],
];

const browser = await chromium.launch({ channel: 'chromium' });
const page = await browser.newPage({
  viewport: { width: 1400, height: 1200 },
  deviceScaleFactor: 2,
});
await page.goto(PAGE);
// 只要设备本身，不要外面的说明卡
await page.addStyleTag({
  content: '.notes,.screen-head,.variants,.device-cap{display:none!important}',
});

for (const [screen, code, name] of JOBS) {
  await page.evaluate((s) => {
    document
      .querySelectorAll('.screen')
      .forEach((x) => x.classList.toggle('is-active', x.dataset.screen === s));
  }, screen);
  if (code) {
    await page.evaluate(
      (c) => new Function('s', c)(document.querySelector('.screen.is-active')),
      code,
    );
  }
  await page.waitForTimeout(250);
  const device = await page.$('.screen.is-active .device');
  await device.screenshot({ path: OUT + name + '.png' });
}

await browser.close();
console.log(`导出 ${JOBS.length} 张到 ${OUT}`);
