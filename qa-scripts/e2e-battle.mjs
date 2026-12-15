// Battle verification: B-key training encounter, mouse click on menu, battle item use + persistence, attack/target, rewards.
// Usage: npm run build && npm run preview -- --port 4173, then: node qa-scripts/e2e-battle.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const OUT = process.env.E2E_OUT || 'qa-temp/e2e-battle';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
function record(step, ok, note = '') {
  results.push({ step, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${note ? ' — ' + note : ''}`);
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const tap = async (key, hold = 80) => { await page.keyboard.down(key); await page.waitForTimeout(hold); await page.keyboard.up(key); };
const clickLogical = async (x, y) => page.mouse.click(Math.round(x * 2), Math.round(y * 2));

const getState = () => page.evaluate(() => {
  const g = window.__game;
  const active = g.scene.getScenes(true).map((s) => s.scene.key);
  const ow = g.scene.getScene('OverworldScene');
  const b = g.scene.getScene('BattleScene');
  return {
    active,
    ow: ow && g.scene.isActive('OverworldScene') ? {
      map: ow.currentMapId, pos: `${Math.round(ow.player?.x ?? 0)},${Math.round(ow.player?.y ?? 0)}`,
      dlg: ow.isDialogueOpen, node: ow.dialogueSystem?.getCurrentNode?.()?.id ?? null,
      typing: ow.dialoguePanel?.isTyping ?? false,
      options: (() => { const n = ow.dialogueSystem?.getCurrentNode?.(); return n ? ow.dialogueSystem.getVisibleOptions(n).length : 0; })(),
      profile: ow.profile ? { level: ow.profile.level, exp: ow.profile.exp, hp: ow.profile.hp, maxHp: ow.profile.maxHp, mp: ow.profile.mp } : null,
      inv: ow.inventorySystem ? ow.inventorySystem.getSlots().filter((s) => s.itemId).map((s) => `${s.itemId}x${s.quantity}`) : [],
      flags: ow.storyFlags ? Object.fromEntries(ow.storyFlags) : {},
    } : null,
    battle: g.scene.isActive('BattleScene') ? {
      menu: b?.menuState,
      hp: b?.battleSystem?.getPlayer?.()?.hp, maxHp: b?.battleSystem?.getPlayer?.()?.maxHp, mp: b?.battleSystem?.getPlayer?.()?.mp,
      enemies: b?.battleSystem?.getAliveEnemies?.().map((e) => `${e.name}:${e.hp}`) ?? [],
      items: b?.availableItems?.map((i) => `${i.itemId}x${i.quantity}`) ?? [],
      log: b?.logEntries?.slice(-3).map((e) => e.text) ?? [],
      group: b?.currentBattleGroupId,
    } : null,
    endingId: g.scene.isActive('EndingScene') ? g.scene.getScene('EndingScene')?.endingId ?? 'unknown' : null,
    gameover: g.scene.isActive('GameOverScene'),
  };
});
async function waitFor(pred, timeout = 12000, label = '') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const st = await getState();
    if (await pred(st)) return st;
    await sleep(180);
  }
  throw new Error(`waitFor(${label}) timeout; state=${JSON.stringify(await getState())}`);
}
async function finishIntro() {
  let idle = 0;
  for (let i = 0; i < 160; i++) {
    const st = await getState();
    if (!st.ow) { await sleep(300); continue; }
    if (!st.ow.dlg) { idle++; if (idle >= 5) return; await sleep(300); continue; }
    idle = 0;
    if (st.ow.typing) { await tap('e'); await sleep(110); continue; }
    await tap('e');
    await sleep(360);
  }
  throw new Error('finishIntro timeout');
}

await page.goto(BASE, { waitUntil: 'networkidle' });
await sleep(2600);
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await sleep(2600);
await tap('Enter');
await sleep(2800);
await finishIntro();
let st = await getState();
record('开场完成，停在后山准备试炼', st.ow?.map === 'back_mountain' && !st.ow?.dlg, `map=${st.ow?.map} pos=${st.ow?.pos}`);

// Reduce HP before entering battle so the healing item has an observable effect.
await page.evaluate(() => { window.__game.scene.getScene('OverworldScene').profile.hp = 40; });
await sleep(200);
await tap('b', 130);
st = await waitFor((s) => s.battle != null, 5000, 'B battle');
await sleep(900);
await shot('01-action-menu');
record('B 键进入教学试炼演示战斗 demo_forest', st.battle?.group === 'demo_forest', `group=${st.battle?.group} enemies=${st.battle?.enemies.join(',')}`);
record('战斗按真实存档属性初始化：生命 40/120（装备+10上限）', st.battle?.hp === 40 && st.battle?.maxHp === 120, `hp=${st.battle?.hp}/${st.battle?.maxHp} mp=${st.battle?.mp}`);
record('战斗携带完整背包消耗品', (st.battle?.items ?? []).includes('hp_potion_smallx3') && (st.battle?.items ?? []).includes('mp_potion_smallx2'), `items=${st.battle?.items.join(',')}`);

// Hover / mouse click on the second action row ("道具") at logical (170, 251+40=291).
await clickLogical(172, 291);
await sleep(450);
st = await getState();
const mouseWorked = st.battle?.menu === 'item';
record('鼠标点击战斗菜单「道具」可进入道具子菜单', mouseWorked, `menu=${st.battle?.menu}`);
if (!mouseWorked) {
  // Fallback to keyboard so the remaining item-feature checks still run.
  await tap('ArrowDown'); await sleep(80);
  await tap('ArrowDown'); await sleep(80);
  await tap('Space'); await sleep(350);
}
await shot('02-item-menu');
st = await getState();

// Click the first item row ("小还丹 x3") at logical (180, 251).
await clickLogical(180, 251);
await sleep(900);
st = await getState();
const healed =
  (st.battle?.hp ?? 0) > 40 &&
  (st.battle?.log ?? []).some((line) => line.includes(' restoring') || line.includes('恢复 30 点生命') || line.includes('使用了 小还丹'));
const consumed = (st.battle?.items ?? []).includes('hp_potion_smallx2');
record('使用小还丹：恢复 30 生命并扣除战斗内数量', healed && consumed, `hp=${st.battle?.hp} items=${st.battle?.items.join(',')} log=${st.battle?.log.join(' | ')}`);
await shot('03-item-used');

// Finish the fight with normal attacks (Space on action -> Space on target).
let returned = false;
let lastBattleHp = null;
for (let turn = 0; turn < 24 && !returned; turn++) {
  const s = await getState();
  if (!s.battle) { returned = true; break; }
  lastBattleHp = s.battle.hp;
  if (s.battle.menu === 'action') {
    await clickLogical(172, 251); // click "攻击" row
    await sleep(400);
    if ((await getState()).battle?.menu === 'target') {
      await tap('Space');
      await sleep(1000);
    }
  } else if (s.battle.menu === 'target') {
    await tap('Space');
    await sleep(900);
  } else {
    await sleep(300);
  }
}
st = await waitFor((s) => s.ow != null && !s.battle, 8000, 'back to overworld');
await sleep(700);
await shot('04-after-battle');
record('战斗胜利后返回大地图', st.ow?.map === 'back_mountain', `map=${st.ow?.map} pos=${st.ow?.pos}`);
record('战斗消耗的物品在返回后从背包扣除', (st.ow?.inv ?? []).includes('hp_potion_smallx2'), `inv=${st.ow?.inv.join(',')}`);
record('战斗经验结算并写入角色等级/经验', (st.ow?.profile?.exp ?? 0) > 0, JSON.stringify(st.ow?.profile));
record('战斗剩余生命回写持久化角色', st.ow?.profile?.hp === lastBattleHp, `profileHp=${st.ow?.profile?.hp} battleHp=${lastBattleHp}`);
const raw = await page.evaluate(() => JSON.parse(localStorage.getItem('sword_in_the_clouds_save') ?? 'null'));
record('战后自动存档记录经验与消耗后的背包', raw?.player?.exp > 0 && raw?.inventory?.slots?.some((s) => s.itemId === 'hp_potion_small' && s.quantity === 2), `exp=${raw?.player?.exp} pot=${raw?.inventory?.slots?.find((s) => s.itemId === 'hp_potion_small')?.quantity}`);

const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
record('战斗测试全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));

console.log('\n===== Battle Summary =====');
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.step}${r.note ? ' — ' + r.note : ''}`);
await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
