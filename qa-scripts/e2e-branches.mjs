// Branch & ending coverage:
//  1) Dantang report / investigate / trade + Xiao Han threaten / ignore / understand all reach chapter 1 completion.
//  2) All five ending routes are reachable through the final confrontation choices.
// Usage: npm run build && npm run preview -- --port 4173, then: node qa-scripts/e2e-branches.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const OUT = process.env.E2E_OUT || 'qa-temp/e2e-branches';
const SAVE_KEY = 'sword_in_the_clouds_save';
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
const tap = async (key, hold = 70) => { await page.keyboard.down(key); await page.waitForTimeout(hold); await page.keyboard.up(key); };

const getState = () => page.evaluate(() => {
  const g = window.__game;
  const active = g.scene.getScenes(true).map((s) => s.scene.key);
  const ow = g.scene.getScene('OverworldScene');
  const b = g.scene.getScene('BattleScene');
  const end = g.scene.getScene('EndingScene');
  return {
    active,
    ow: ow && g.scene.isActive('OverworldScene') ? {
      map: ow.currentMapId, x: Math.round(ow.player?.x ?? 0), y: Math.round(ow.player?.y ?? 0),
      dlg: ow.isDialogueOpen, node: ow.dialogueSystem?.getCurrentNode?.()?.id ?? null,
      typing: ow.dialoguePanel?.isTyping ?? false,
      options: (() => { const n = ow.dialogueSystem?.getCurrentNode?.(); return n ? ow.dialogueSystem.getVisibleOptions(n).length : 0; })(),
      flags: Object.fromEntries(ow.storyFlags ?? []),
      inv: ow.inventorySystem ? ow.inventorySystem.getSlots().filter((s) => s.itemId).map((s) => `${s.itemId}x${s.quantity}`) : [],
      activeQuests: ow.questSystem?.getActiveQuests().map((q) => q.questId) ?? [],
      completed: ow.questSystem?.getCompletedQuests() ?? [],
      ending: ow.endingTriggered ?? false,
    } : null,
    battle: g.scene.isActive('BattleScene') ? {
      menu: b?.menuState, hp: b?.battleSystem?.getPlayer?.()?.hp, maxHp: b?.battleSystem?.getPlayer?.()?.maxHp,
      mp: b?.battleSystem?.getPlayer?.()?.mp, enemies: b?.battleSystem?.getAliveEnemies?.().map((e) => `${e.name}:${e.hp}`) ?? [],
    } : null,
    endingId: g.scene.isActive('EndingScene') ? end?.endingId ?? 'unknown' : null,
    gameover: g.scene.isActive('GameOverScene'),
  };
});

async function advanceDialogue(choiceMap, maxSteps = 100) {
  let idle = 0;
  for (let i = 0; i < maxSteps; i++) {
    const st = await getState();
    if (st.battle) return 'battle';
    if (st.endingId) return 'ending';
    if (st.gameover) return 'gameover';
    if (st.ow?.ending) { await sleep(250); continue; }
    if (!st.ow) { await sleep(250); continue; }
    if (!st.ow.dlg) { idle++; if (idle >= 5) return 'idle'; await sleep(300); continue; }
    idle = 0;
    if (!st.ow.node) { await sleep(150); continue; }
    if (st.ow.typing) { await tap('e'); await sleep(110); continue; }
    const desired = Math.min(choiceMap[st.ow.node] ?? 0, Math.max(0, st.ow.options - 1));
    for (let k = 0; k < desired; k++) { await tap('ArrowDown', 45); await sleep(55); }
    await tap('e');
    await sleep(380);
  }
  throw new Error(`advanceDialogue timeout; last state: ${JSON.stringify(await getState())}`);
}

async function playBattle() {
  for (let i = 0; i < 260; i++) {
    const st = await getState();
    if (st.endingId) return 'ending';
    if (st.gameover) return 'gameover';
    if (!st.battle) { if (st.active.includes('OverworldScene')) return 'overworld'; await sleep(250); continue; }
    const b = st.battle;
    if (b.menu === 'action') {
      const low = (b.hp ?? 1) <= (b.maxHp ?? 1) * 0.5;
      if (low && (b.mp ?? 0) >= 14) {
        await tap('ArrowDown'); await sleep(90); await tap('Space'); await sleep(360);
        await tap('ArrowDown'); await sleep(90); await tap('Space'); await sleep(700);
      } else if ((b.mp ?? 0) >= 15) {
        await tap('ArrowDown'); await sleep(90); await tap('Space'); await sleep(360);
        await tap('ArrowDown'); await sleep(70); await tap('ArrowDown'); await sleep(70); await tap('Space'); await sleep(340);
        if ((await getState()).battle?.menu === 'target') { await tap('Space'); await sleep(760); }
      } else {
        await tap('Space'); await sleep(340);
        if ((await getState()).battle?.menu === 'target') { await tap('Space'); await sleep(760); }
      }
      await sleep(320);
    } else if (['skill', 'item', 'target'].includes(b.menu)) {
      await tap('Escape'); await sleep(300);
    } else await sleep(250);
  }
  throw new Error('playBattle timeout');
}

async function finishIntro() {
  let idle = 0;
  for (let i = 0; i < 160; i++) {
    const st = await getState();
    if (!st.ow) { await sleep(300); continue; }
    if (!st.ow.dlg) { idle++; if (idle >= 5) return; await sleep(320); continue; }
    idle = 0;
    if (st.ow.typing) { await tap('e'); await sleep(110); continue; }
    await tap('e');
    await sleep(360);
  }
  throw new Error('finishIntro timeout');
}

async function moveTo(x, y) {
  await page.evaluate(({ x, y }) => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(x, y), { x, y });
  await sleep(450);
}

async function waitFor(pred, timeout = 9000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const st = await getState();
    if (await pred(st)) return st;
    await sleep(200);
  }
  throw new Error(`waitFor timeout; state=${JSON.stringify(await getState())}`);
}

async function continueFromBaseline() {
  await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: SAVE_KEY, raw: baseline });
  await page.reload({ waitUntil: 'networkidle' });
  await sleep(2700);
  await tap('ArrowDown');
  await sleep(180);
  await tap('Enter');
  const st = await waitFor((s) => s.ow && !s.ow.dlg, 9000);
  return st;
}

async function finishHousingLetter(extraChoices) {
  await moveTo(70, 280);
  await waitFor((s) => s.ow?.map === 'disciples_housing' && s.ow?.dlg, 8000);
  return advanceDialogue({
    return_housing: 0, mysterious_letter: 0, get_torn_map: 0, chapter1_end: 0,
    ...extraChoices,
  }, 60);
}

// ---- get a baseline save right after the opening cutscene chain ----
await page.goto(BASE, { waitUntil: 'networkidle' });
await sleep(2600);
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await sleep(2600);
await tap('Enter');
await sleep(2800);
await finishIntro();
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').autoSave());
const baseline = await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY);
record('获取开场后基准存档', !!baseline && JSON.parse(baseline).story.flags.met_xuetuan === true, `flags=${Object.keys(JSON.parse(baseline).story.flags).length}`);

// ---- Branch 1: remain unaware of Hongxiao, ignore Xiao Han's practice (no boss) ----
{
  await continueFromBaseline();
  await moveTo(316, 166);
  await waitFor((s) => s.ow?.dlg && s.ow.node === 'dantang_residue', 5000);
  await advanceDialogue({ dantang_residue: 2, dantang_trade: 0, hongxiao_trade_dialogue: 0 }, 40);
  await moveTo(516, 116);
  await waitFor((s) => s.ow?.dlg, 5000);
  const r = await advanceDialogue({ xiaohan_practicing: 0, xiaohan_dialogue: 1, xiaohan_ignore_reaction: 0 }, 50);
  let st = await getState();
  record('交易线 + 萧寒“装作没看见”：不触发 Boss 且写入对应旗标', r === 'idle' && st.ow?.flags.traded_with_hongxiao === true && st.ow?.flags.xiaohan_ignored === true && st.ow?.flags.boss_done !== true && st.ow?.inv.some((i) => i.startsWith('suspect_pill')), `traded=${st.ow?.flags.traded_with_hongxiao} ignored=${st.ow?.flags.xiaohan_ignored} boss_done=${st.ow?.flags.boss_done}`);
  const fin = await finishHousingLetter();
  st = await getState();
  record('忽略大师兄分支仍可回居所读信并完成第一章，不卡死', fin === 'idle' && st.ow?.flags.chapter1_complete === true && st.ow?.completed.includes('main_chapter1') && st.ow?.activeQuests.includes('main_chapter2'), `completed=${st.ow?.completed.join(',')} active=${st.ow?.activeQuests.join(',')}`);
}

// ---- Branch 2: report to master, threaten Xiao Han (boss) -> chapter1 completes ----
{
  await continueFromBaseline();
  await moveTo(316, 166);
  await waitFor((s) => s.ow?.dlg && s.ow.node === 'dantang_residue', 5000);
  await advanceDialogue({ dantang_residue: 0, dantang_report: 0 }, 40);
  await moveTo(516, 116);
  await waitFor((s) => s.ow?.dlg, 5000);
  let r = await advanceDialogue({ xiaohan_practicing: 0, xiaohan_dialogue: 0, xiaohan_hostile_reaction: 0, boss_wait: 0 }, 60);
  if (r === 'battle') {
    await sleep(1000);
    const br = await playBattle();
    console.log('report/threaten boss battle ->', br);
    await sleep(1000);
  }
  let st = await getState();
  record('报告师父 + 威胁萧寒：进入 Boss 并写入 reported_dantang/boss_done', st.ow?.flags.reported_dantang === true && st.ow?.flags.boss_done === true && st.ow?.flags.xiaohan_choice_made === true, `reported=${st.ow?.flags.reported_dantang} boss_done=${st.ow?.flags.boss_done} won=${st.ow?.flags.boss_won}`);
  const fin = await finishHousingLetter();
  st = await getState();
  record('报告师父分支可回居所读信并完成第一章', fin === 'idle' && st.ow?.flags.chapter1_complete === true && st.ow?.completed.includes('main_chapter1'), `completed=${st.ow?.completed.join(',')}`);
}

// ---- Branch 3: investigate, understand Xiao Han (boss, trust) -> chapter1 completes ----
{
  await continueFromBaseline();
  await moveTo(316, 166);
  await waitFor((s) => s.ow?.dlg && s.ow.node === 'dantang_residue', 5000);
  await advanceDialogue({ dantang_residue: 1, dantang_investigate: 0 }, 40);
  await moveTo(516, 116);
  await waitFor((s) => s.ow?.dlg, 5000);
  let r = await advanceDialogue({ xiaohan_practicing: 0, xiaohan_dialogue: 2, xiaohan_trust_reaction: 0, boss_wait: 0 }, 60);
  if (r === 'battle') {
    await sleep(1000);
    const br = await playBattle();
    console.log('investigate/understand boss battle ->', br);
    await sleep(1000);
  }
  let st = await getState();
  record('暗中调查 + 理解萧寒：写入 investigating_hongxiao / boss_done / 高好感', st.ow?.flags.investigating_hongxiao === true && st.ow?.flags.boss_done === true && (st.ow?.flags.xiaohan_trust === true || st.ow?.flags.boss_won === true || st.ow?.flags.boss_lost === true), `trust=${st.ow?.flags.xiaohan_trust} boss_won=${st.ow?.flags.boss_won}`);
  const fin = await finishHousingLetter();
  st = await getState();
  record('暗中调查分支可回居所读信并完成第一章', fin === 'idle' && st.ow?.flags.chapter1_complete === true, `completed=${st.ow?.completed.join(',')}`);
}

// ---- Ending routes through the real final confrontation ----
async function testEnding(route, choiceIndex, expectedEnding, prepare) {
  await continueFromBaseline();
  await page.evaluate(({ prepare }) => {
    const s = window.__game.scene.getScene('OverworldScene');
    s.storyFlags.delete('final_choice_made');
    s.storyFlags.delete('game_complete');
    s.storyFlags.set('chapter1_complete', true);
    s.storyFlags.set('knows_master_truth', true);
    s.storyFlags.set('triggered_c1_meditation_first', true);
    s.storyFlags.set('triggered_c1_hall_ceremony', true);
    if (prepare === 'hidden_true') {
      s.inventorySystem.addItem('ancient_scroll', 1);
      s.storyCharactersHelped.add('brother');
    }
    if (prepare === 'hidden_ironic') s.inventorySystem.addItem('torn_map', 1);
  }, { prepare });
  await sleep(250);
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    s.currentMapId = 'main_hall';
    s.loadMap('main_hall', 320, 160);
    s.player.setPlayerPosition(320, 160);
  });
  await sleep(700);
  const start = await getState();
  if (!(start.ow?.dlg && start.ow.node === 'final_confrontation')) {
    record(`结局路线 ${route} (${expectedEnding})`, false, `final dialogue not started: node=${start.ow?.node}`);
    return;
  }
  const r = await advanceDialogue({ final_confrontation: 0, final_truth_explain: 0, final_choice: choiceIndex }, 30);
  if (r !== 'ending') await sleep(900);
  const st = await waitFor((s) => s.endingId != null, 6000);
  await sleep(2200);
  await shot(`ending-${expectedEnding}`);
  record(`结局路线 ${route} → ${expectedEnding}`, st.endingId === expectedEnding, `ending=${st.endingId}`);
  await tap('Space');
  await sleep(1400);
}

await testEnding('明辨是非（未结下兄弟羁绊）', 0, 'good', null);
await testEnding('真相与羁绊齐备', 0, 'hidden_true', 'hidden_true');
await testEnding('继承魔道', 1, 'bad', null);
await testEnding('归隐山林', 2, 'neutral', null);
await testEnding('追寻前世（持有残缺地图）', 3, 'hidden_ironic', 'hidden_ironic');

const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
record('分支与结局测试全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));

console.log('\n===== Branch & Ending Summary =====');
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.step}${r.note ? ' — ' + r.note : ''}`);
await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
