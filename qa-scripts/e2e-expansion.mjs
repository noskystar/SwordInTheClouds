// Expansion content verification: visiting the alchemy hall/secret room, both side quests,
// chapter 3 maps/boss/endings, roaming enemies, pause-menu bonds/sword-heart pages and save persistence.
// Usage: npm run build && npm run preview -- --port 4173, then: node qa-scripts/e2e-expansion.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const OUT = process.env.E2E_OUT || 'qa-temp/e2e-expansion';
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

const getState = () => page.evaluate(() => {
  const g = window.__game;
  if (!g) return { ow: null, battle: null, endingId: null, active: [] };
  const active = g.scene.getScenes(true).map((s) => s.scene.key);
  const ow = g.scene.getScene('OverworldScene');
  const b = g.scene.getScene('BattleScene');
  const end = g.scene.getScene('EndingScene');
  const save = (() => { try { return JSON.parse(localStorage.getItem('sword_in_the_clouds_save') ?? 'null'); } catch { return null; } })();
  return {
    active,
    save,
    ow: g.scene.isActive('OverworldScene') && ow ? {
      map: ow.currentMapId,
      x: Math.round(ow.player?.x ?? -1),
      y: Math.round(ow.player?.y ?? -1),
      dlg: ow.isDialogueOpen === true,
      node: ow.dialogueSystem?.getCurrentNode?.()?.id ?? null,
      dialogueId: ow.dialogueSystem?.getDialogueId?.() ?? null,
      flags: Object.fromEntries(ow.storyFlags ?? []),
      inv: ow.inventorySystem ? ow.inventorySystem.getSlots().filter((s) => s.itemId).map((s) => `${s.itemId}x${s.quantity}`) : [],
      completed: ow.questSystem?.getCompletedQuests() ?? [],
      activeQuests: ow.questSystem?.getActiveQuests().map((q) => q.questId) ?? [],
      skills: ow.profile?.skills ?? [],
      swordHeart: ow.storySwordHeart,
      roaming: (ow.roamingEnemies ?? []).map((e) => ({ key: e.key, groupId: e.groupId, active: e.sprite?.active === true, tex: e.sprite?.texture?.key ?? null })),
      culture: ow.affectionSystem ? Object.fromEntries((ow.affectionSystem.getAllCharacters?.() ?? []).map((c) => [c.id, ow.affectionSystem.getAffectionValue(c.id)])) : {},
    } : null,
    battle: g.scene.isActive('BattleScene') && b ? { group: b.currentBattleGroupId ?? null } : null,
    endingId: g.scene.isActive('EndingScene') && end ? end.endingId ?? 'unknown' : null,
  };
});

async function waitFor(predicate, timeoutMs = 8000, label = '') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await getState();
    if (await predicate(st)) return st;
    await sleep(150);
  }
  throw new Error(`waitFor(${label}) timeout: ${JSON.stringify(await getState())}`);
}

const pick = (opt) => page.evaluate((opt) => {
  const s = window.__game.scene.getScene('OverworldScene');
  if (!s?.dialogueSystem) return false;
  const node = s.dialogueSystem.getCurrentNode();
  if (!node) return false;
  const opts = s.dialogueSystem.getVisibleOptions(node);
  let idx = 0;
  if (typeof opt === 'number') idx = opt;
  else if (typeof opt === 'string') {
    const found = opts.findIndex((o) => o.id === opt);
    if (found >= 0) idx = found;
  }
  s.dialogueSystem.selectOption(idx);
  return true;
}, opt ?? 0);

async function advanceDialogue(optionMap = {}, maxSteps = 80) {
  for (let i = 0; i < maxSteps; i++) {
    const st = await getState();
    if (st.battle) return 'battle';
    if (st.endingId) return 'ending';
    if (!st.ow) { await sleep(200); continue; }
    if (!st.ow.dlg) return 'closed';
    if (!st.ow.node) { await sleep(80); continue; }
    const choice = optionMap[st.ow.node] ?? 0;
    await pick(choice);
    await sleep(120);
  }
  throw new Error(`advanceDialogue timeout: ${JSON.stringify((await getState()).ow)}`);
}

async function loadAt(map, x = 100, y = 100, { quiet = false } = {}) {
  await page.evaluate(({ map, x, y, quiet }) => {
    const s = window.__game.scene.getScene('OverworldScene');
    // 屏蔽第一章旧触发器干扰，专注验证新内容；同时保留真实任务/好感系统。
    s.storyFlags.set('chapter1_complete', true);
    if (quiet) s.storyFlags.set('triggered_c1_meditation_first', true);
    s.currentMapId = map;
    s.loadMap(map, x, y);
    s.player.setPlayerPosition(x, y);
    s.isTransitioning = false;
    s.autoSave();
  }, { map, x, y, quiet });
  await sleep(650);
}

async function winCurrentBattle() {
  const before = await waitFor((s) => s.battle !== null, 7000, 'battle active');
  const group = before.battle.group;
  await sleep(200);
  await page.evaluate(() => {
    const b = window.__game.scene.getScene('BattleScene');
    b.handleBattleEnd('victory', { exp: 80, drops: [] });
  });
  await sleep(2900);
  await waitFor((s) => s.ow !== null && s.battle === null, 8000, 'return overworld');
  return group;
}

// ---------- boot & skip opening chain ----------
await page.goto(BASE, { waitUntil: 'networkidle' });
await sleep(2600);
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await sleep(2600);
await tap('Enter');
await sleep(2800);
// 开场剧情链已由 e2e-playthrough / e2e-branches 覆盖；此处直接关闭开场对话进入新内容验证。
await page.evaluate(() => {
  const s = window.__game.scene.getScene('OverworldScene');
  if (s?.isDialogueOpen) s.endDialogue?.();
  s.storyFlags?.set('chapter1_complete', true);
});

// ---------- 明雷遇敌 ----------
await loadAt('back_mountain', 60, 250);
let st = await getState();
record('后山生成 2 只可见明雷（使用敌人纹理 Image）', st.ow?.roaming.length === 2 && st.ow.roaming.every((e) => e.active && e.tex?.startsWith('enemy_')), JSON.stringify(st.ow?.roaming));
const enemy = st.ow.roaming[0];
await page.evaluate(({ x, y }) => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(x, y), { x: enemy ? 120 : 120, y: 120 });
await sleep(700);
st = await waitFor((s) => s.battle !== null, 6000, 'roaming battle');
record('接触明雷触发战斗', st.battle?.group === 'ch1_woods', `group=${st.battle?.group}`);
await winCurrentBattle();
await sleep(400);
st = await getState();
record('明雷战后消失且剩余 1 只', st.ow?.roaming.length === 1, `roaming=${JSON.stringify(st.ow?.roaming)}`);

// ---------- 暂停菜单：羁绊 / 剑心 ----------
await tap('Escape');
await sleep(350);
await tap('0');
await sleep(250);
let menuAfter = await page.evaluate(() => {
  const m = window.__game.scene.getScene('OverworldScene').pauseMenu;
  return { open: m?.isOpen, tab: m?.selectedTab };
});
record('数字键 0 打开羁绊页', menuAfter.open === true && menuAfter.tab === 9, JSON.stringify(menuAfter));
await shot('01-bonds');
await tap('ArrowRight');
await sleep(250);
menuAfter = await page.evaluate(() => {
  const m = window.__game.scene.getScene('OverworldScene').pauseMenu;
  return { open: m?.isOpen, tab: m?.selectedTab };
});
record('方向键切到剑心页', menuAfter.tab === 10, JSON.stringify(menuAfter));
await shot('02-sword-heart');
await tap('ArrowRight');
await sleep(250);
menuAfter = await page.evaluate(() => {
  const m = window.__game.scene.getScene('OverworldScene').pauseMenu;
  return { open: m?.isOpen, tab: m?.selectedTab };
});
record('方向键切到成就页', menuAfter.tab === 11, JSON.stringify(menuAfter));
await shot('03-achievements');
await tap('Escape');
await sleep(300);

// ---------- 剑心技能解锁 + 持久化 ----------
await page.evaluate(() => {
  const s = window.__game.scene.getScene('OverworldScene');
  s.storySwordHeart = 60;
  s.syncSwordHeartProgression(true);
  s.autoSave();
});
st = await getState();
record(
  '剑心值 60 自动领悟剑气化形并写入存档',
  st.ow?.skills.includes('remote_sword_qi') && (st.save?.player?.skills ?? []).includes('remote_sword_qi'),
  `skills=${(st.ow?.skills ?? []).join(',')}`
);
record('存档包含好感/剑心字段', typeof st.save?.story?.affection === 'object' && typeof st.save?.story?.swordHeart === 'number', `affection=${JSON.stringify(st.save?.story?.affection)} swordHeart=${st.save?.story?.swordHeart}`);

// ---------- 支线：寻找灵猫 ----------
await loadAt('disciples_housing', 400, 156);
await tap('e');
await sleep(350);
st = await getState();
record('陈师妹可给予支线「寻找灵猫」', st.ow?.dlg === true && st.ow?.node === 'sq_cat_offer', `node=${st.ow?.node}`);
await advanceDialogue({ sq_cat_offer: 'accept', sq_cat_accept: 'go' });
await sleep(200);
st = await getState();
record('接受寻找灵猫任务', st.ow?.flags.side_missing_cat_accepted === true && (st.ow?.activeQuests ?? []).includes('side_missing_cat'), `active=${st.ow?.activeQuests}`);
await loadAt('main_hall', 440, 250);
st = await getState();
record('进入大殿触发发现灵猫', st.ow?.dlg === true && st.ow?.node === 'sq_cat_found', `node=${st.ow?.node} map=${st.ow?.map}`);
await advanceDialogue({ sq_cat_found: 'pick', sq_cat_found_pick: 'back' });
await sleep(300);
st = await getState();
record(
  '灵猫任务完成并发放 cat_hair 奖励',
  (st.ow?.completed ?? []).includes('side_missing_cat') && (st.ow?.inv ?? []).some((i) => i.startsWith('cat_hair')),
  `completed=${st.ow?.completed} inv=${st.ow?.inv}`
);
await loadAt('disciples_housing', 400, 156);
await tap('e');
await sleep(350);
st = await getState();
record('交付灵猫对话可达', st.ow?.node === 'sq_cat_return', `node=${st.ow?.node}`);
await advanceDialogue({ sq_cat_return: 'deliver', sq_cat_reward: 'promise' });
st = await getState();
record('交付后写入 side_missing_cat_delivered', st.ow?.flags.side_missing_cat_delivered === true, `flags ok`);

// ---------- 支线：大师兄的秘密 ----------
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').storyFlags.set('checked_missing_disciple', true));
await loadAt('disciples_housing', 80, 166);
await tap('e');
await sleep(350);
st = await getState();
record('李师兄可给予支线「大师兄的秘密」', st.ow?.dlg === true && st.ow?.node === 'sq_brother_offer', `node=${st.ow?.node}`);
await advanceDialogue({ sq_brother_offer: 'accept', sq_brother_accept: 'go' });
st = await getState();
record('接受大师兄的秘密任务', st.ow?.flags.side_brother_secret_accepted === true && (st.ow?.activeQuests ?? []).includes('side_brother_secret'), `active=${st.ow?.activeQuests}`);
await loadAt('back_mountain', 72, 248);
st = await getState();
record('后山触发萧寒支线对话', st.ow?.dlg === true && st.ow?.node === 'sq_brother_find', `node=${st.ow?.node}`);
let flow = await advanceDialogue({ sq_brother_find: 'stand', sq_brother_ambush_intro: 'fight' });
const ambushGroup = await winCurrentBattle();
await sleep(400);
st = await getState();
record(
  '击败伏击完成支线：brother_token / knows_brother_secret',
  ambushGroup === 'side_brother_ambush' &&
    (st.ow?.completed ?? []).includes('side_brother_secret') &&
    st.ow?.flags.knows_brother_secret === true &&
    (st.ow?.inv ?? []).some((i) => i.startsWith('brother_token')),
  `group=${ambushGroup} completed=${st.ow?.completed} inv=${st.ow?.inv}`
);

// ---------- 灵丹殿与密室 ----------
await loadAt('alchemy_hall', 104, 128);
await tap('e');
await sleep(350);
st = await getState();
record('灵丹殿红绡可对话', st.ow?.node === 'al_hongxiao_first', `node=${st.ow?.node}`);
await advanceDialogue({ al_hongxiao_first: 'leave' });
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(240, 70));
await sleep(200);
await page.keyboard.down('ArrowUp');
await page.waitForTimeout(520);
await page.keyboard.up('ArrowUp');
await sleep(500);
st = await getState();
record('无线索时密室石门不可进入', st.ow?.map === 'alchemy_hall', `map=${st.ow?.map} pos=${st.ow?.x},${st.ow?.y}`);
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').storyFlags.set('alchemy_clue', true));
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(240, 50));
await sleep(1600);
st = await waitFor((s) => s.ow?.map === 'alchemy_secret_room', 6000, 'secret room');
record('持线索可进入密室并触发取证对话', st.ow?.dlg === true && st.ow?.node === 'al_secret_discovery', `map=${st.ow?.map} node=${st.ow?.node}`);
flow = await advanceDialogue({ al_secret_discovery: 'take', al_secret_after: 'leave' });
st = await getState();
record(
  '密室取得人丹证物 human_pill_evidence',
  flow === 'closed' && st.ow?.flags.human_pill_evidence_found === true && (st.ow?.inv ?? []).some((i) => i.startsWith('human_pill_evidence')),
  `inv=${st.ow?.inv}`
);

// ---------- 第三章：白城 → 剑冢 → 封印之地 → 记忆空间 → 结局 ----------
await loadAt('white_city', 240, 272);
st = await getState();
record('白城抵达触发第三章开场', st.ow?.dlg === true && st.ow?.node === 'ch3_white_city_arrival', `node=${st.ow?.node}`);
await advanceDialogue({});
st = await getState();
record('自动接取 main_chapter3', (st.ow?.activeQuests ?? []).includes('main_chapter3') && st.ow?.flags.ch3_white_city_arrived === true, `active=${st.ow?.activeQuests}`);
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(240, 206));
await sleep(250);
await tap('e');
await sleep(350);
st = await getState();
record('守碑人对话可达', st.ow?.node === 'ch3_guide_talk', `node=${st.ow?.node}`);
await advanceDialogue({ ch3_guide_talk: 'ask_tomb', ch3_guide_direction: 'thanks' });
st = await getState();
record('守碑人写入 ch3_guide_met', st.ow?.flags.ch3_guide_met === true, `flag ok`);

await loadAt('sword_tomb', 256, 304);
st = await getState();
record('剑冢抵达触发开场', st.ow?.node === 'ch3_sword_tomb_arrival', `node=${st.ow?.node}`);
await advanceDialogue({});
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(256, 154));
await sleep(250);
await tap('e');
await sleep(350);
st = await getState();
record('剑冢守灵可交互', st.ow?.node === 'ch3_tomb_spirit_intro', `node=${st.ow?.node}`);
await advanceDialogue({ ch3_tomb_spirit_intro: 'accept' });
const tombGroup = await winCurrentBattle();
await sleep(300);
st = await getState();
record('剑冢试炼胜利写入 ch3_tomb_trial_passed', tombGroup === 'ch3_tomb_guardian' && st.ow?.flags.ch3_tomb_trial_passed === true, `group=${tombGroup}`);

await loadAt('seal_grounds', 240, 264);
st = await getState();
record('封印之地抵达触发开场', st.ow?.node === 'ch3_seal_arrival', `node=${st.ow?.node}`);
await advanceDialogue({});
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(240, 150));
await sleep(250);
await tap('e');
await sleep(350);
st = await getState();
record('云深子 Boss 对话可达', st.ow?.node === 'ch3_boss_intro', `node=${st.ow?.node}`);
await advanceDialogue({ ch3_boss_intro: 'fight' });
const bossGroup = await winCurrentBattle();
st = await getState();
record('封印之战胜利写入 ch3_boss_defeated', bossGroup === 'ch3_boss_yunshen' && st.ow?.flags.ch3_boss_defeated === true, `group=${bossGroup}`);
await sleep(300);
if (st.ow?.dlg) await advanceDialogue({}, 30);
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(240, 150));
await sleep(250);
await tap('e');
await sleep(350);
st = await getState();
record('Boss 战后可进入战后对话', st.ow?.node === 'ch3_boss_after', `node=${st.ow?.node}`);
await advanceDialogue({ ch3_boss_after: 'promise', ch3_boss_after_2: 'ok' });

await loadAt('memory_space', 192, 232);
st = await getState();
record('记忆空间抵达触发开场', st.ow?.node === 'ch3_memory_arrival', `node=${st.ow?.node}`);
await advanceDialogue({});
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').player.setPlayerPosition(192, 176));
await sleep(250);
await tap('e');
await sleep(350);
st = await getState();
record('心象对话可达（最终抉择）', st.ow?.node === 'ch3_memory_final', `node=${st.ow?.node}`);
await advanceDialogue({ ch3_memory_final: 'guard' });
const ending = await waitFor((s) => s.endingId !== null, 8000, 'ending scene');
record('第三章最终抉择衔接结局系统（good）', ending.endingId === 'good', `ending=${ending.endingId}`);
const savedAfter = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('sword_in_the_clouds_save') ?? 'null'); } catch { return null; } });
record(
  '第三章通关存档写入 main_chapter3 / chapter3_complete',
  (savedAfter?.quests?.completed ?? []).includes('main_chapter3') && savedAfter?.story?.flags?.chapter3_complete === true,
  `completed=${JSON.stringify(savedAfter?.quests?.completed)}`
);
record(
  '成就随存档持久化（章节/支线/剑心/结局等）',
  Array.isArray(savedAfter?.story?.achievements) &&
    savedAfter.story.achievements.includes('chapter3_clear') &&
    savedAfter.story.achievements.includes('five_paths') &&
    savedAfter.story.achievements.includes('cat_home'),
  `achievements=${JSON.stringify(savedAfter?.story?.achievements)}`
);

// ---------- NG+：结局后返回标题出现「新游戏+」入口 ----------
await tap('Space', 120);
await sleep(1600);
let titleState = await page.evaluate(() => {
  const t = window.__game.scene.getScene('TitleScene');
  return {
    active: window.__game.scene.isActive('TitleScene'),
    meta: localStorage.getItem('sitc_ng_plus_unlocked'),
    items: t?.menuData?.map((i) => i.label) ?? [],
  };
});
record('抵达结局后解锁新游戏+入口', titleState.active && titleState.meta === 'good' && titleState.items.some((l) => l.includes('新游戏+')), JSON.stringify(titleState));
await page.evaluate(() => {
  const t = window.__game.scene.getScene('TitleScene');
  const item = t.menuData.find((i) => i.label.includes('新游戏+'));
  item?.action();
});
await sleep(1800);
st = await waitFor((s) => s.ow !== null, 6000, 'ng+ overworld');
const ngSave = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('sword_in_the_clouds_save') ?? 'null'); } catch { return null; } });
record(
  '新游戏+ 继承成长并重置任务/剧情',
  st.ow?.flags.ng_plus === true &&
    st.ow?.flags.ch3_boss_defeated !== true &&
    (ngSave?.quests?.completed ?? []).length === 0 &&
    (ngSave?.story?.achievements ?? []).length > 0 &&
    (ngSave?.player?.level ?? 0) >= 1,
  `owFlags=${JSON.stringify(st.ow?.flags)} saveFlags=${JSON.stringify(ngSave?.story?.flags)} completed=${JSON.stringify(ngSave?.quests?.completed)} level=${ngSave?.player?.level} achievements=${(ngSave?.story?.achievements ?? []).length}`
);

const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
record('扩展内容测试全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));

console.log('\n===== Expansion Summary =====');
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.step}${r.note ? ' — ' + r.note : ''}`);
await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
