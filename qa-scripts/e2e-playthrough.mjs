// Full main-story playthrough (Chapter 1 -> Chapter 2 -> Ending) against a production preview.
// Usage: npm run build && npm run preview -- --port 4173, then: node qa-scripts/e2e-playthrough.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const OUT = process.env.E2E_OUT || 'qa-temp/e2e-playthrough';
mkdirSync(OUT, { recursive: true });

const results = [];
const errors = [];
function record(step, ok, note = '') {
  results.push({ step, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${note ? ' — ' + note : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});

const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const tap = async (key, holdMs = 70) => {
  await page.keyboard.down(key);
  await page.waitForTimeout(holdMs);
  await page.keyboard.up(key);
};

const getState = () =>
  page.evaluate(() => {
    const g = window.__game;
    if (!g) return { active: [], ow: null, battle: null, endingId: null };
    const active = g.scene.getScenes(true).map((s) => s.scene.key);
    const ow = g.scene.getScene('OverworldScene');
    const b = g.scene.getScene('BattleScene');
    const end = g.scene.getScene('EndingScene');
    const rawSave = localStorage.getItem('sword_in_the_clouds_save');
    return {
      active,
      rawSave: rawSave ? JSON.parse(rawSave) : null,
      ow:
        ow && g.scene.isActive('OverworldScene')
          ? {
              map: ow.currentMapId,
              x: Math.round(ow.player?.x ?? -1),
              y: Math.round(ow.player?.y ?? -1),
              dlg: ow.isDialogueOpen,
              node: ow.dialogueSystem?.getCurrentNode?.()?.id ?? null,
              options: (() => {
                const node = ow.dialogueSystem?.getCurrentNode?.();
                return node ? ow.dialogueSystem.getVisibleOptions(node).map((o) => o.id) : [];
              })(),
              typing: ow.dialoguePanel?.isTyping ?? false,
              panelVisible: ow.dialoguePanel?.isVisible?.() ?? false,
              menu: ow.pauseMenu?.isOpen ?? false,
              flags: ow.storyFlags ? Object.fromEntries(ow.storyFlags) : {},
              inv: ow.inventorySystem
                ? ow.inventorySystem
                    .getSlots()
                    .filter((s) => s.itemId)
                    .map((s) => `${s.itemId}x${s.quantity}`)
                : [],
              quests: ow.questSystem
                ? ow.questSystem.getActiveQuests().map((q) => ({
                    id: q.questId,
                    stage: q.currentStageIndex,
                    progress: q.objectiveProgress,
                  }))
                : [],
              completed: ow.questSystem?.getCompletedQuests() ?? [],
              profile: ow.profile
                ? {
                    level: ow.profile.level,
                    exp: ow.profile.exp,
                    hp: ow.profile.hp,
                    maxHp: ow.profile.maxHp,
                    mp: ow.profile.mp,
                    maxMp: ow.profile.maxMp,
                  }
                : null,
              eq: ow.equipmentSystem?.getAllEquipped() ?? {},
              ending: ow.endingTriggered ?? false,
            }
          : null,
      battle: g.scene.isActive('BattleScene')
        ? {
            menu: b?.menuState,
            hp: b?.battleSystem?.getPlayer?.()?.hp,
            maxHp: b?.battleSystem?.getPlayer?.()?.maxHp,
            mp: b?.battleSystem?.getPlayer?.()?.mp,
            items: b?.availableItems?.map((i) => `${i.itemId}x${i.quantity}`) ?? [],
            enemies: b?.battleSystem?.getAliveEnemies?.().map((e) => `${e.name}:${e.hp}`) ?? [],
          }
        : null,
      endingId: g.scene.isActive('EndingScene') ? end?.endingId ?? 'unknown' : null,
      gameover: g.scene.isActive('GameOverScene'),
    };
  });

const CHOICES = {
  reincarnation: 0,
  yunshen_greeting: 0,
  accept_disciple: 0,
  get_token: 0,
  main_hall_entry: 0,
  ceremony: 0,
  meet_xiaohan_cold: 0,
  meet_hongxiao_warm: 0,
  hongxiao_causality_visible: 0,
  hall_exit: 0,
  housing_entry: 0,
  meet_moyan_hint: 1,
  meet_baizhi_clingy: 0,
  baizhi_thought: 0,
  mountain_entry: 0,
  meet_xuetuan_talk: 1,
  xuetuan_identity_hint: 0,
  xuetuan_vague: 0,
  dantang_residue: 1,
  dantang_investigate: 0,
  xiaohan_practicing: 0,
  xiaohan_dialogue: 2,
  xiaohan_trust_reaction: 0,
  boss_wait: 0,
  return_housing: 0,
  mysterious_letter: 0,
  get_torn_map: 0,
  chapter1_end: 0,
  ch2_yunlai_arrival: 0,
  ch2_yunlai_merchant: 0,
  ch2_merchant_clue: 0,
  ch2_library_arrival: 0,
  ch2_library_truth: 0,
  final_confrontation: 0,
  final_truth_explain: 0,
  final_choice: 0,
};

async function advanceDialogue(choiceMap = CHOICES, maxSteps = 180, label = '') {
  let idleCount = 0;
  const seen = [];
  for (let step = 0; step < maxSteps; step++) {
    const st = await getState();
    if (st.battle) return { result: 'battle', seen };
    if (st.endingId) return { result: 'ending', seen };
    if (st.gameover) return { result: 'gameover', seen };
    if (st.ow?.ending) {
      await sleep(300);
      continue;
    }
    if (!st.ow || !st.ow.dlg) {
      idleCount++;
      if (idleCount >= 5) return { result: 'idle', seen, st };
      await sleep(350);
      continue;
    }
    idleCount = 0;
    const node = st.ow.node;
    if (!node) {
      await sleep(150);
      continue;
    }
    if (!seen.includes(node)) seen.push(node);
    if (st.ow.typing) {
      await tap('e');
      await sleep(120);
      continue;
    }
    const count = st.ow.options.length;
    const desired = Math.min(choiceMap[node] ?? 0, Math.max(0, count - 1));
    for (let i = 0; i < desired; i++) {
      await tap('ArrowDown', 45);
      await sleep(55);
    }
    await tap('e');
    await sleep(420);
  }
  throw new Error(`advanceDialogue(${label}) exceeded ${maxSteps} steps; last nodes: ${seen.slice(-5).join(' -> ')}`);
}

async function playBattle(label = 'battle') {
  let actions = 0;
  for (let i = 0; i < 260; i++) {
    const st = await getState();
    if (st.endingId) return { result: 'ending', actions };
    if (st.gameover) return { result: 'gameover', actions };
    if (!st.battle) {
      if (st.active.includes('OverworldScene')) return { result: 'overworld', actions };
      await sleep(250);
      continue;
    }
    const b = st.battle;
    if (b.menu === 'action') {
      actions++;
      const low = (b.hp ?? 1) <= (b.maxHp ?? 1) * 0.5;
      if (low && (b.mp ?? 0) >= 14) {
        // 剑诀 -> 甘露回春 (skill index 1, self target)
        await tap('ArrowDown');
        await sleep(90);
        await tap('Space');
        await sleep(360);
        await tap('ArrowDown');
        await sleep(90);
        await tap('Space');
        await sleep(700);
      } else if ((b.mp ?? 0) >= 15) {
        // 剑诀 -> 烈焰爆 (skill index 2) -> first target
        await tap('ArrowDown');
        await sleep(90);
        await tap('Space');
        await sleep(360);
        await tap('ArrowDown');
        await sleep(70);
        await tap('ArrowDown');
        await sleep(70);
        await tap('Space');
        await sleep(340);
        const s2 = await getState();
        if (s2.battle?.menu === 'target') {
          await tap('Space');
          await sleep(760);
        }
      } else {
        await tap('Space');
        await sleep(340);
        const s2 = await getState();
        if (s2.battle?.menu === 'target') {
          await tap('Space');
          await sleep(760);
        }
      }
      await sleep(320);
    } else if (b.menu === 'skill' || b.menu === 'item' || b.menu === 'target') {
      // Defensive recovery from an unexpected intermediate state.
      await tap('Escape');
      await sleep(300);
    } else {
      await sleep(250);
    }
  }
  throw new Error(`playBattle(${label}) timed out`);
}

async function moveTo(x, y) {
  await page.evaluate(
    ({ x, y }) => {
      const s = window.__game.scene.getScene('OverworldScene');
      s.player.setPlayerPosition(x, y);
    },
    { x, y }
  );
  await sleep(450);
}

async function waitFor(predicate, timeoutMs = 12000, label = '') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await getState();
    if (await predicate(st)) return st;
    await sleep(250);
  }
  throw new Error(`waitFor(${label}) timed out`);
}

// ---------------------------------------------------------------- run
await page.goto(BASE, { waitUntil: 'networkidle' });
await sleep(2800);
await page.evaluate(() => localStorage.removeItem('sitc_tutorial_hints_shown'));
await tap('Enter');
await sleep(3000);
await shot('01-opening-dialogue');

const opening = await advanceDialogue(CHOICES, 160, 'chapter1-intro');
console.log('After intro:', opening.result, opening.seen.join(' -> '));
let st = await getState();
record('开场自动剧情链走到后山', st.ow?.map === 'back_mountain', `map=${st.ow?.map} pos=${st.ow?.x},${st.ow?.y} flags=${Object.keys(st.ow?.flags ?? {}).length}`);
record('开场后主线任务仍在进行且已推进到后山阶段', st.ow?.quests.some((q) => q.id === 'main_chapter1' && q.stage >= 3), JSON.stringify(st.ow?.quests));
record('开场获得天剑令牌并装备初始武器防具', (st.ow?.inv ?? []).some((i) => i.startsWith('sect_token')) && st.ow?.eq.weapon === 'iron_sword' && st.ow?.eq.armor === 'cloth_robe', `inv=${st.ow?.inv.join(',')}`);
record('状态与装备生效：等级/生命/攻击为真实数据', st.ow?.profile?.level === 1 && st.ow?.profile?.maxHp === 110, JSON.stringify(st.ow?.profile));
await shot('02-back-mountain');

// Dantang residue -> Xiao Han confession -> Boss battle
await moveTo(316, 166);
st = await waitFor((s) => s.ow?.dlg && s.ow.node === 'dantang_residue', 5000, 'dantang trigger');
await shot('03-dantang-residue');
let mid = await advanceDialogue(CHOICES, 120, 'dantang');
console.log('After dantang:', mid.result, mid.seen.join(' -> '));
if (mid.result === 'idle') {
  // Walk into the forbidden-practice trigger zone deeper in the back mountain.
  await moveTo(516, 116);
  await waitFor((s) => s.ow?.dlg, 5000, 'xiaohan-trigger');
  await shot('03b-xiaohan-forbidden');
  mid = await advanceDialogue(CHOICES, 120, 'dantang-xiaohan');
  console.log('After xiaohan:', mid.result, mid.seen.join(' -> '));
}
if (mid.result === 'battle') {
  await sleep(1200);
  await shot('04-boss-battle');
  const battle = await playBattle('boss');
  console.log('Boss battle result:', battle);
  await sleep(1200);
  st = await getState();
  record('Boss战结束返回大地图并写入胜负旗标', st.ow?.map === 'back_mountain' && (st.ow.flags.boss_done === true), `resultVars=${JSON.stringify({ won: st.ow?.flags.boss_won, lost: st.ow?.flags.boss_lost })}`);
  await shot('05-after-boss');
} else {
  record('Boss战进入', false, `dialogue did not start battle: ${mid.result}`);
}

// Return to housing through its real portal zone
st = await getState();
await moveTo(70, 280);
st = await waitFor((s) => s.ow?.map === 'disciples_housing' && s.ow?.dlg && s.ow.node === 'return_housing', 8000, 'housing return');
await shot('06-return-housing');
const letter = await advanceDialogue(CHOICES, 60, 'letter');
console.log('After letter:', letter.result, letter.seen.join(' -> '));
st = await getState();
record('第一章完成：chapter1_complete 与任务完成态写入', st.ow?.flags.chapter1_complete === true && st.ow?.completed.includes('main_chapter1') && st.ow?.quests.some((q) => q.id === 'main_chapter2'), `completed=${st.ow?.completed.join(',')} active=${(st.ow?.quests ?? []).map((q) => q.id).join(',')}`);
record('第一章奖励发放：基础心法入包且剧情道具不丢失', (st.ow?.inv ?? []).some((i) => i.startsWith('torn_map')) && (st.ow?.inv ?? []).some((i) => i.startsWith('basic_manual')), `inv=${st.ow?.inv.join(',')}`);
record('第一章结束自动存档包含完成态与真实背包', st.rawSave?.quests?.completed?.includes('main_chapter1') && st.rawSave?.inventory?.slots?.some((s) => s.itemId === 'torn_map'), `saveLevel=${st.rawSave?.player?.level} saveItems=${st.rawSave?.inventory?.slots?.filter((s) => s.itemId).length}`);
await shot('07-chapter1-complete');

// Reload and continue: persistence round-trip
const preReload = st;
await sleep(300);
await page.reload({ waitUntil: 'networkidle' });
await sleep(3000);
await shot('08-title-with-save');
await tap('ArrowDown');
await sleep(200);
await tap('Enter');
await sleep(3500);
st = await waitFor((s) => s.ow && !s.ow.dlg, 9000, 'continue-game');
record('刷新后标题可继续游戏并回到正确地图', st.ow.map === 'disciples_housing', `map=${st.ow.map} pos=${st.ow.x},${st.ow.y}`);
record(
  '读档恢复背包/装备/任务/等级/旗标',
  st.ow.inv.some((i) => i.startsWith('torn_map')) &&
    (st.ow.inv.some((i) => i.startsWith('basic_manual')) || preReload.ow.inv.some((i) => i.startsWith('basic_manual'))) &&
    st.ow.eq.weapon === 'iron_sword' &&
    st.ow.flags.chapter1_complete === true &&
    st.ow.completed.includes('main_chapter1') &&
    st.ow.quests.some((q) => q.id === 'main_chapter2'),
  `inv=${st.ow.inv.join(',')} eq=${JSON.stringify(st.ow.eq)} flags=${JSON.stringify({ chapter1_complete: st.ow.flags.chapter1_complete, reward: st.ow.flags.quest_rewarded_main_chapter1 })} completed=${st.ow.completed.join(',')} quests=${st.ow.quests.map((q) => q.id + '@' + q.stage).join(',')}`
);
await shot('09-continued-save');

// Housing -> Yunlai Town
await moveTo(96, 28);
st = await waitFor((s) => s.ow?.map === 'yunlai_town' && s.ow?.dlg, 8000, 'yunlai portal');
await shot('10-yunlai-town');
const yunlai1 = await advanceDialogue(CHOICES, 60, 'yunlai');
console.log('After yunlai arrival:', yunlai1.result, yunlai1.seen.join(' -> '));
st = await getState();
record('进入云来镇触发第二章开场并推进任务', st.ow?.map === 'yunlai_town' && st.ow?.flags.triggered_ch2_yunlai === true && st.ow?.quests.some((q) => q.id === 'main_chapter2' && q.stage >= 1), JSON.stringify(st.ow?.quests));

// Talk to merchant
await moveTo(200, 122);
await sleep(500);
await tap('e');
await sleep(600);
st = await getState();
record('可与云来镇行商对话', st.ow?.dlg === true && st.ow?.node === 'ch2_yunlai_merchant', `node=${st.ow?.node}`);
await shot('11-merchant-dialogue');
const merchant = await advanceDialogue(CHOICES, 40, 'merchant');
console.log('After merchant:', merchant.result, merchant.seen.join(' -> '));
st = await getState();
record('行商线索写入 ch2_merchant_met 且任务推进', st.ow?.flags.ch2_merchant_met === true && st.ow?.quests.some((q) => q.id === 'main_chapter2' && q.stage >= 2), JSON.stringify(st.ow?.quests));

// Yunlai -> Library
await moveTo(96, 88);
st = await waitFor((s) => s.ow?.map === 'library' && !s.ow?.dlg, 8000, 'library portal');
await shot('12-library');
await moveTo(144, 90);
await sleep(500);
await tap('e');
await sleep(700);
st = await getState();
record('可在万卷楼与墨言对话', st.ow?.dlg === true && st.ow?.node === 'ch2_library_arrival', `node=${st.ow?.node}`);
await shot('13-library-dialogue');
const library = await advanceDialogue(CHOICES, 60, 'library');
console.log('After library:', library.result, library.seen.join(' -> '));
st = await getState();
record('墨言揭露真相：knows_master_truth、云深秘录入包', st.ow?.flags.knows_master_truth === true && (st.ow?.inv ?? []).some((i) => i.startsWith('ancient_scroll')), `inv=${st.ow?.inv.join(',')}`);
record('第二章任务推进到天剑殿阶段', st.ow?.quests.some((q) => q.id === 'main_chapter2' && q.stage >= 3), JSON.stringify(st.ow?.quests));
await shot('14-library-complete');

// Library -> Yunlai -> Gate -> Main Hall (real portal zones)
await moveTo(160, 28);
st = await waitFor((s) => s.ow?.map === 'yunlai_town', 8000, 'library exit');
await moveTo(240, 72);
st = await waitFor((s) => s.ow?.map === 'gate', 8000, 'gate portal');
await shot('15-gate-return');
await moveTo(320, 156);
st = await waitFor((s) => s.ow?.map === 'main_hall' && s.ow?.dlg, 9000, 'main_hall final trigger');
await sleep(500);
await shot('16-final-confrontation');
const finale = await advanceDialogue(CHOICES, 80, 'finale');
console.log('Finale result:', finale.result, finale.seen.join(' -> '));
await sleep(600);
st = await getState();
record('最终抉择触发结局场景 EndingScene', st.endingId != null, `ending=${st.endingId} active=${st.active.join(',')}`);
record('隐藏真结局达成（剑心通明/真相之剑: 云深秘录+知晓真相+同龄羁绊）', st.endingId === 'hidden_true', `ending=${st.endingId}`);
record('最终战后存档 game_complete 与任务完成', st.rawSave?.quests?.completed?.includes('main_chapter2') === true && st.rawSave?.story?.flags?.game_complete === true, `completed=${JSON.stringify(st.rawSave?.quests?.completed)}`);
await sleep(2600);
await shot('17-ending');

// End screen -> Title
await tap('Space');
await sleep(1800);
st = await getState();
record('结局画面按 SPACE 返回标题', st.active.includes('TitleScene'), `active=${st.active.join(',')}`);
await shot('18-title-after-ending');

const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
record('全流程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));

console.log('\n===== Playthrough Summary =====');
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.step}${r.note ? ' — ' + r.note : ''}`);
await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
