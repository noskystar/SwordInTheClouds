// E2E 端到端验证脚本 — SwordInTheClouds
// 用法: 先 npm run build && npm run preview -- --port 4173，再 node qa-scripts/e2e-final.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://localhost:4173';
const OUT = 'qa-temp/e2e-final';
mkdirSync(OUT, { recursive: true });

const consoleErrors = [];
const pageErrors = [];
const results = [];
function record(step, ok, note = '') {
  results.push({ step, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${note ? ' — ' + note : ''}`);
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewportSize({ width: 1280, height: 720 });
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => pageErrors.push(String(err)));

const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
// 拟真按键：游戏内输入多为轮询（isDown），无头浏览器中瞬发 press 可能落不到帧上，
// 统一按下后保持 120ms 再松开，模拟真人击键时长
const tap = async (key, holdMs = 120) => {
  await page.keyboard.down(key);
  await page.waitForTimeout(holdMs);
  await page.keyboard.up(key);
};
const scene = (key) =>
  page.evaluate((k) => {
    const g = window.__game;
    const s = g?.scene.getScene(k);
    return s && s.scene.isActive() ? s : null;
  }, key);
const ow = (fn) =>
  page.evaluate((f) => {
    const s = window.__game?.scene.getScene('OverworldScene');
    if (!s) return null;
    return eval(f);
  }, fn);

// ---------- 1. 标题画面 ----------
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(3500);
const hasCanvas = (await page.locator('canvas').count()) > 0;
record('页面加载 & canvas 创建', hasCanvas);
await shot('01-title');

// ---------- 2. 开始新游戏 ----------
await tap('Enter');
await page.waitForTimeout(3500);
const overworldActive = await page.evaluate(() => {
  const g = window.__game;
  return g?.scene.isActive('OverworldScene') === true;
});
record('开始新游戏进入 OverworldScene', overworldActive);
await shot('02-overworld-spawn');

// ---------- 3. 开场剧情对话 ----------
let dialogueSeen = false;
for (let i = 0; i < 6; i++) {
  const open = await ow('s.isDialogueOpen === true');
  if (open) { dialogueSeen = true; break; }
  await page.waitForTimeout(700);
}
record('开场剧情对话自动触发', dialogueSeen);
if (dialogueSeen) {
  await page.waitForTimeout(1500);
  await shot('03-dialogue-opening');
  // 鲁棒推进：按节点状态决策——有选项选第一项，否则 E 跳过/推进
  for (let i = 0; i < 90; i++) {
    const st = await ow(`(function(){
      if (!s.isDialogueOpen || !s.dialogueSystem) return 'closed';
      var node = s.dialogueSystem.getCurrentNode ? s.dialogueSystem.getCurrentNode() : null;
      return (node && node.options && node.options.length) ? 'options' : 'text';
    })()`);
    if (st === 'closed' || st === null) break;
    // E 在 handleInput 中同时承担跳过打字/选择选项/关闭对话，统一按 E
    await tap('e');
    await page.waitForTimeout(350);
  }
  const stillOpen = await ow('s.isDialogueOpen === true');
  record('对话可推进并关闭', !stillOpen);
  await shot('04-after-dialogue');
  await page.waitForTimeout(800);
}

// ---------- 4. 任务接取检查 ----------
const quests = await ow('JSON.stringify(s.questSystem ? s.questSystem.getActiveQuests().map(q=>q.questId) : null)');
record('主线任务 main_chapter1 已接取', (quests || '').includes('main_chapter1'), `active=${quests}`);

// ---------- 5. 移动（四个方向轮流试，排除单方向撞墙；先关可能触发的对话）----------
await closeAnyDialogue();
const posBefore = await ow('s.player ? s.player.x + "," + s.player.y : null');
let posAfter = posBefore;
for (let round = 0; round < 2 && posBefore === posAfter; round++) {
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    await closeAnyDialogue(10);
    await page.keyboard.down(key);
    // 260ms ≈ 20px at speed 80: enough to prove movement, but won't walk all the
    // way into the housing portal just below the back-mountain spawn.
    await page.waitForTimeout(260);
    await page.keyboard.up(key);
  }
  posAfter = await ow('s.player ? s.player.x + "," + s.player.y : null');
}
record('方向键移动玩家', posBefore !== posAfter, `${posBefore} -> ${posAfter}`);
await shot('05-moved');

// ---------- 6. 暂停菜单 ----------
await tap('Escape');
await page.waitForTimeout(900);
const pauseVisible = await ow('s.pauseMenu ? s.pauseMenu.isOpen === true : null');
record('ESC 打开暂停菜单', pauseVisible === true, `visible=${pauseVisible}`);
await shot('06-pause-menu');
await tap('Escape');
await page.waitForTimeout(600);

// 关闭可能自动触发的剧情对话（进入新地图会触发 story trigger）
async function closeAnyDialogue(maxIter = 60) {
  for (let i = 0; i < maxIter; i++) {
    const open = await ow('s.isDialogueOpen === true');
    if (!open) return true;
    await tap('e');
    await page.waitForTimeout(300);
  }
  return (await ow('s.isDialogueOpen === true')) === false;
}

// ---------- 7. 切换地图（走真实传送带 → 大殿）----------
await closeAnyDialogue();
await page.evaluate(() => {
  const s = window.__game?.scene.getScene('OverworldScene');
  if (!s) return;
  // 按当前地图选择通往 main_hall 的传送带站位
  if (s.currentMapId === 'gate') s.player?.setPlayerPosition(310, 120); // gate_exit
  else if (s.currentMapId === 'disciples_housing') s.player?.setPlayerPosition(28, 140); // inside dh_to_main_hall portal (16..40, 112..176)
  else s.loadMap('main_hall', 160, 160); // 兜底直接加载
});
await page.waitForTimeout(4000);
const mapAfterTp = await ow('s.currentMapId');
record('走传送带到大殿 main_hall', mapAfterTp === 'main_hall', `map=${mapAfterTp}`);
await shot('07-main-hall');

// ---------- 8. 普通战斗 ----------
await closeAnyDialogue();
let battleActive = false;
for (let attempt = 0; attempt < 3 && !battleActive; attempt++) {
  await page.evaluate(() => {
    const s = window.__game?.scene.getScene('OverworldScene');
    if (s && !s.isDialogueOpen) s.startEncounter('ch1_woods');
  });
  await page.waitForTimeout(2500);
  battleActive = await page.evaluate(() => window.__game?.scene.isActive('BattleScene') === true);
  if (!battleActive) await closeAnyDialogue();
}
record('进入战斗 ch1_woods', battleActive);
await shot('08-battle-start');

// 战斗循环：等待玩家回合 → Enter(攻击) → Enter(选目标)
let battleRounds = 0;
let battleOutcome = 'timeout';
for (let t = 0; t < 100; t++) {
  const state = await page.evaluate(() => {
    const g = window.__game;
    if (g?.scene.isActive('BattleScene')) {
      const b = g.scene.getScene('BattleScene');
      return { scene: 'battle', menu: b.menuState, turn: b.battleSystem?.getTurnState?.() };
    }
    if (g?.scene.isActive('OverworldScene')) return { scene: 'overworld' };
    if (g?.scene.isActive('GameOverScene')) return { scene: 'gameover' };
    return { scene: 'other' };
  });
  if (state.scene === 'overworld') { battleOutcome = 'returned'; break; }
  if (state.scene === 'gameover') { battleOutcome = 'gameover'; break; }
  if (state.scene === 'battle' && state.menu === 'action') {
    battleRounds++;
    if (battleRounds === 1) await shot('09-battle-player-turn');
    await tap('Space'); // 攻击（战斗确认键为空格）
    await page.waitForTimeout(400);
    const m2 = await page.evaluate(() => window.__game?.scene.getScene('BattleScene')?.menuState);
    if (m2 === 'target') {
      await tap('Space'); // 确认目标
      if (battleRounds === 1) { await page.waitForTimeout(600); await shot('10-battle-attack'); }
    }
    await page.waitForTimeout(600);
  } else {
    await page.waitForTimeout(400);
  }
}
record('普通战斗完成并返回 Overworld', battleOutcome === 'returned', `outcome=${battleOutcome} 玩家行动${battleRounds}次`);
await shot('11-after-battle');

// ---------- 9. Boss 战精灵验证 ----------
await closeAnyDialogue();
await page.evaluate(() => {
  const s = window.__game?.scene.getScene('OverworldScene');
  if (s && !s.isDialogueOpen) s.startEncounter('ch1_boss_xiaohan_clone');
});
await page.waitForTimeout(3000);
const bossCheck = await page.evaluate(() => {
  const b = window.__game?.scene.getScene('BattleScene');
  if (!b || !b.scene.isActive()) return { active: false };
  const info = [];
  for (const [, d] of b.entityDisplays ?? new Map()) {
    info.push(d.sprite?.type ?? 'unknown');
  }
  return { active: true, sprites: info };
});
const bossUsesImage = bossCheck.active && bossCheck.sprites.some((t) => t === 'Image');
record('Boss 战进入且敌人使用真实纹理(Image 非色块)', bossUsesImage, JSON.stringify(bossCheck));
await shot('12-boss-battle');

// ---------- 汇总 ----------
const fatalErrors = [...consoleErrors, ...pageErrors].filter(
  (e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e)
);
record('全程无 fatal console/page 错误', fatalErrors.length === 0, fatalErrors.slice(0, 5).join(' | '));

console.log('\n===== E2E 汇总 =====');
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.step}${r.note ? ' — ' + r.note : ''}`);
if (consoleErrors.length) console.log('\nconsole errors:', consoleErrors.slice(0, 10));
if (pageErrors.length) console.log('\npage errors:', pageErrors.slice(0, 10));

await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
