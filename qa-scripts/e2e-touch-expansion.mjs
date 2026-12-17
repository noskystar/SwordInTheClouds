// 移动端触控冒烟 E2E（新增内容）：hasTouch + isMobile 上下文 + 真实触摸事件。
// 覆盖：TouchControls 创建；摇杆拖动移动（CDP 真实 touchStart/touchMove/touchEnd）；触摸 E 按钮与陈师妹交互；
// 触摸推进对话（跳过打字/继续）并点击选项（含非首项 ask_hint）；暂停菜单新页签「羁绊/剑心/成就」触摸点击；
// 核心「状态」页签触摸点击仍可命中；再次触摸 M 按钮关闭菜单。不改动游戏代码，可与 e2e-systems（桌面键鼠）并存。
// Usage: npm run build && npm run preview -- --port 4173, then:
//   E2E_BASE=http://127.0.0.1:4173 node qa-scripts/e2e-touch-expansion.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const OUT = process.env.E2E_OUT || 'qa-temp/e2e-touch-expansion';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
function record(step, ok, note = '') {
  results.push({ step, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${note ? ' — ' + note : ''}`);
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({
  viewport: { width: 844, height: 390 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
});
const page = await context.newPage();
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
const cdp = await context.newCDPSession(page);
// 逻辑屏 640×360：TouchControls 屏幕位置（touch-controls.ts createControls）
const JOY = { x: 76.8, y: 309.6 };
// 注：createControls 的 btnGap=42 加在“世界坐标”上（世界→屏幕比例为 zoom/RENDER_SCALE=2），
// 所以 E/B/M 在逻辑屏幕上的中心分别是 440 / 524 / 608（用 Phaser hitTestPointer 实测确认）。
const BTN = { E: { x: 440, y: 309.6 }, B: { x: 524, y: 309.6 }, M: { x: 608, y: 309.6 } };
const ADV_ZONE = { x: 400, y: 180 }; // 右侧 60% × 全高 的对话推进区（避开面板下部的选项）
const TABS = { status: { x: 51.5, y: 46 }, bonds: { x: 236, y: 16 }, swordHeart: { x: 302, y: 16 }, achievements: { x: 368, y: 16 } };

const getRect = () => page.evaluate(() => {
  const c = document.querySelector('canvas');
  if (!c) return null;
  const r = c.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height, vw: window.innerWidth, vh: window.innerHeight };
});
async function logicalToPage(lx, ly) {
  const r = await getRect();
  return { x: r.left + (lx / 640) * r.width, y: r.top + (ly / 360) * r.height, r };
}
async function tapLogical(lx, ly) {
  const p = await logicalToPage(lx, ly);
  await page.touchscreen.tap(p.x, p.y);
}
// 真实触摸拖拽（摇杆）：touchStart → touchMove 偏移 → 保持 → 采样 → touchEnd
async function touchDrag(dx, dy, holdMs) {
  const p = await logicalToPage(JOY.x, JOY.y);
  const px = (dx / 640) * p.r.width;
  const py = (dy / 360) * p.r.height;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
  await sleep(90);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x + px, y: p.y + py, id: 1 }] });
  await sleep(holdMs);
  const during = await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    return { dir: s.touchControls?.getDirection?.() ?? null, x: Math.round(s.player?.x ?? -1), y: Math.round(s.player?.y ?? -1) };
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(260);
  return during;
}

const getState = () => page.evaluate(() => {
  const g = window.__game;
  if (!g) return { active: [], map: null };
  const ow = g.scene.getScene('OverworldScene');
  const active = g.scene.getScenes(true).map((s) => s.scene.key);
  const owActive = g.scene.isActive('OverworldScene') && !!ow;
  const n = owActive ? ow.dialogueSystem?.getCurrentNode?.() : null;
  const panel = owActive ? ow.dialoguePanel : null;
  const m = owActive ? ow.pauseMenu : null;
  return {
    active,
    map: owActive ? ow.currentMapId : null,
    x: owActive ? Math.round(ow.player?.x ?? -1) : -1,
    y: owActive ? Math.round(ow.player?.y ?? -1) : -1,
    touchPoints: navigator.maxTouchPoints ?? 0,
    hasOntouch: 'ontouchstart' in window,
    tc: !!ow?.touchControls,
    tcActive: ow?.touchControls?.isActive?.() ?? false,
    dir: ow?.touchControls?.getDirection?.() ?? null,
    dlg: owActive ? ow.isDialogueOpen === true : false,
    node: n?.id ?? null,
    typing: panel?.isTyping === true,
    options: n && owActive ? ow.dialogueSystem.getVisibleOptions(n).map((o) => o.id) : [],
    layout: panel?.layout ? { bodyX: panel.layout.bodyX, optionStartY: panel.layout.optionStartY, panelX: panel.layout.panelX, panelW: panel.layout.panelW } : null,
    menu: m?.isOpen === true,
    tab: m?.selectedTab ?? -1,
    flags: owActive ? Object.fromEntries(ow.storyFlags ?? []) : {},
    activeQuests: owActive ? ow.questSystem?.getActiveQuests?.().map((q) => q.questId) ?? [] : [],
  };
});
async function waitState(pred, timeoutMs = 8000, label = '') {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    last = await getState();
    if (pred(last)) return last;
    await sleep(140);
  }
  throw new Error(`waitState(${label}) 超时; state=${JSON.stringify({ active: last?.active, map: last?.map, dlg: last?.dlg, node: last?.node, typing: last?.typing, menu: last?.menu, tab: last?.tab })}`);
}
async function skipTypingByTouch(label = '') {
  for (let i = 0; i < 20; i++) {
    const s = await getState();
    if (!s.dlg || !s.typing) return s;
    await tapLogical(ADV_ZONE.x, ADV_ZONE.y);
    await sleep(260);
  }
  throw new Error(`skipTypingByTouch 超时 ${label}`);
}
async function tapOption(index) {
  const s = await getState();
  const L = s.layout;
  if (!L) throw new Error('dialogue layout 不可用');
  await tapLogical(L.bodyX + 16 + 40, L.optionStartY + index * 26 + 9);
  await sleep(380);
}

try {
  // ---------- 启动（移动端上下文） ----------
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await sleep(2600);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('sword_in_the_clouds_settings', JSON.stringify({ masterVolume: 0.1, musicVolume: 0.05, sfxVolume: 0.05, textSpeed: 0, battleSpeed: 2 }));
  });
  await page.reload({ waitUntil: 'networkidle' });
  await sleep(2600);
  // 标题界面用键盘 Enter 进入游戏（本次冒烟聚焦局内触控）
  await page.keyboard.press('Enter');
  await sleep(2800);
  await waitState((s) => s.map !== null, 15000, 'overworld after title');
  const rect = await getRect();
  record('移动端上下文生效：844×390 / hasTouch / isMobile，画布按比例适配视口', rect !== null && rect.width > 0 && rect.height > 0, `canvas=${Math.round(rect?.width ?? 0)}x${Math.round(rect?.height ?? 0)} viewport=${rect?.vw}x${rect?.vh} touchPoints=${(await getState()).touchPoints}`);

  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    if (s?.isDialogueOpen) s.endDialogue?.();
    s.storyFlags.set('chapter1_complete', true);
    s.storyFlags.set('triggered_c1_meditation_first', true);
    s.autoSave?.();
  });
  await sleep(700);
  let st = await waitState((s) => s.map !== null && !s.dlg, 8000, 'overworld ready');
  record('触控设备下创建 TouchControls 并处于激活状态', st.tc === true && st.tcActive === true, `tc=${st.tc} active=${st.tcActive} map=${st.map}`);

  // ---------- 摇杆拖动移动（真实 touch 事件） ----------
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    s.currentMapId = 'back_mountain';
    s.loadMap('back_mountain', 60, 250);
    s.player.setPlayerPosition(60, 250);
    s.isTransitioning = false;
  });
  await sleep(800);
  const a = await getState();
  const right = await touchDrag(26, 0, 850);
  const b = await getState();
  const left = await touchDrag(-26, 0, 550);
  const c = await getState();
  record(
    '触控摇杆拖动：角色随手指向右再向左移动，过程中摇杆方向正确',
    b.x > a.x + 10 && c.x < b.x - 5 && right.dir && right.dir.x > 0.5 && Math.abs(right.dir.y) < 0.2,
    `start=(${a.x},${a.y}) afterRight=(${b.x},${b.y}) dirDuring=${JSON.stringify(right.dir)} afterLeft=(${c.x},${c.y})`
  );
  record('触控松开后摇杆方向归零、移动停止', JSON.stringify(c.dir) === JSON.stringify({ x: 0, y: 0 }) && c.touchPoints > 0, `dirAfter=${JSON.stringify(c.dir)} touchPoints=${c.touchPoints}`);
  await shot('01-joystick-moved');

  // ---------- 触摸 E 按钮交互 → 打开支线对话 ----------
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    s.currentMapId = 'disciples_housing';
    s.loadMap('disciples_housing', 400, 156);
    s.player.setPlayerPosition(400, 156);
    s.isTransitioning = false;
  });
  await sleep(800);
  const beforeInteract = await getState();
  await tapLogical(BTN.E.x, BTN.E.y);
  const opened = await waitState((s) => s.dlg === true && s.node === 'sq_cat_offer', 6000, 'touch E → sq_cat_offer');
  record('触摸 E 按钮与陈师妹交互，打开「寻找灵猫」对话（sq_cat_offer）', opened.node === 'sq_cat_offer', `map=${beforeInteract.map} pos=(${beforeInteract.x},${beforeInteract.y}) node=${opened.node}`);

  // ---------- 触摸推进对话（跳过打字）→ 点击第 2 个选项（非首项） ----------
  let t = await skipTypingByTouch('sq_cat_offer');
  record('触摸推进区跳过打字，选项出现（3 个选项）', t.dlg === true && t.typing === false && t.options.length === 3, `options=${t.options.join(',')} typing=${t.typing}`);
  await tapOption(1);
  const hint = await waitState((s) => s.node === 'sq_cat_hint', 5000, 'sq_cat_hint');
  record('触摸点击第 2 个选项 ask_hint → 进入 sq_cat_hint（验证非首项可命中）', hint.node === 'sq_cat_hint', `node=${hint.node} options=${hint.options.join(',')}`);
  await skipTypingByTouch('sq_cat_hint');
  await tapOption(0);
  const accept = await waitState((s) => s.node === 'sq_cat_accept', 5000, 'sq_cat_accept');
  record('触摸点击选项 accept → 进入 sq_cat_accept', accept.node === 'sq_cat_accept', `node=${accept.node}`);
  await skipTypingByTouch('sq_cat_accept');
  await tapOption(0);
  const closed = await waitState((s) => s.dlg === false, 5000, 'dialogue closed');
  record(
    '触摸点击选项 go 后对话关闭，支线「寻找灵猫」接取成功写入旗标与任务',
    closed.dlg === false && closed.flags.side_missing_cat_accepted === true && closed.activeQuests.includes('side_missing_cat'),
    `flag=${closed.flags.side_missing_cat_accepted} active=${closed.activeQuests.join(',')}`
  );
  await shot('02-dialogue-touch-accepted');

  // ---------- 暂停菜单：触摸 M 打开 → 新页签触摸点击 ----------
  await tapLogical(BTN.M.x, BTN.M.y);
  let m = await waitState((s) => s.menu === true, 4000, 'pause menu open');
  record('触摸 M 按钮打开暂停菜单', m.menu === true, `tab=${m.tab}`);
  await shot('03-pause-open');

  await tapLogical(TABS.bonds.x, TABS.bonds.y);
  await sleep(400);
  m = await getState();
  record('触摸「羁绊」新页签 → selectedTab=9', m.menu === true && m.tab === 9, `tab=${m.tab}`);
  await shot('04-tab-bonds');

  await tapLogical(TABS.swordHeart.x, TABS.swordHeart.y);
  await sleep(400);
  m = await getState();
  record('触摸「剑心」新页签 → selectedTab=10', m.menu === true && m.tab === 10, `tab=${m.tab}`);
  await shot('05-tab-sword-heart');

  await tapLogical(TABS.achievements.x, TABS.achievements.y);
  await sleep(400);
  m = await getState();
  record('触摸「成就」新页签 → selectedTab=11', m.menu === true && m.tab === 11, `tab=${m.tab} active=${m.active.join(',')}`);
  await shot('06-tab-achievements');

  await tapLogical(TABS.status.x, TABS.status.y);
  await sleep(400);
  m = await getState();
  record('触摸核心「状态」页签仍可命中（selectedTab=0，核心 9 页坐标不变）', m.menu === true && m.tab === 0, `tab=${m.tab}`);

  // 再次触摸 M 关闭菜单（TouchControls onMenu → pauseMenu.toggle）
  await tapLogical(BTN.M.x, BTN.M.y);
  await sleep(450);
  m = await getState();
  if (m.menu === true) {
    // 若触摸 M 在菜单打开时不可用，如实记录并回退键盘关闭，避免影响后续断言
    record('再次触摸 M 按钮关闭暂停菜单', false, `menu 仍为打开（tab=${m.tab}），回退 Esc 关闭`);
    await page.keyboard.press('Escape');
    await sleep(400);
    m = await getState();
  } else {
    record('再次触摸 M 按钮关闭暂停菜单', m.menu === false, 'menu closed by touch');
  }
  await shot('07-after-menu-close');

  const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
  record('触控冒烟全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));
} catch (e) {
  console.error('触控脚本中断：', e);
  try { await shot('FAIL-touch'); } catch { /* ignore */ }
  try { console.error('中断时状态：', JSON.stringify(await getState()).slice(0, 1500)); } catch { /* ignore */ }
  record('触控脚本完整执行未中断', false, String(e).slice(0, 600));
  const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
  record('触控冒烟全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));
}

console.log('\n===== Touch Summary =====');
for (const x of results) console.log(`${x.ok ? '✅' : '❌'} ${x.step}${x.note ? ' — ' + x.note : ''}`);
await browser.close();
process.exit(results.every((x) => x.ok) ? 0 : 1);
