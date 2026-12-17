// 真实键盘 + 逐回合战斗的扩展内容 E2E（与 e2e-expansion 的程序化快捷脚本互补）。
//
// 覆盖：灵丹殿石门无凭据不可入 → 与红绡/药童真实键盘对话取得 alchemy_clue → 真实走入石门并在密室取证；
// 两条支线（寻猫、大师兄的秘密含真实逐回合伏击战）；第三章（守碑人、剑冢守灵试炼、云深子 Boss 先残血
// 战败返回再重试真实逐回合击败、最终记忆抉择进入 good 结局）；新地图全部新增传送门的真实按键往返
// （主殿↔灵丹殿↔密室↔白城↔剑冢↔封印之地↔记忆空间）；胜利/战败返回、经验/道具奖励、自动存档持久化。
//
// 进入新内容前只做最小状态准备（前两章/开场链由 e2e-playthrough、e2e-branches 覆盖）：完成开场后设
// chapter1_complete、一段中段培养（默认 Lv.5，可用 E2E_START_LEVEL 覆盖；剑心 60；初始铁剑/布衣与
// 初始背包）以及师兄支线所需的 checked_missing_disciple；之后不再直接改任务旗标，所有对话选项、战斗
// 回合、传送门走入均由真实键盘事件驱动，不使用 selectOption / handleBattleEnd 捷径。
//
// Usage: npm run build && npm run preview -- --port 4173, then:
//   E2E_BASE=http://127.0.0.1:4173 node qa-scripts/e2e-real-flow.mjs
//   E2E_START_LEVEL=4 E2E_BASE=http://127.0.0.1:4173 node qa-scripts/e2e-real-flow.mjs  # 更低起点复测
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const OUT = process.env.E2E_OUT || 'qa-temp/e2e-real-flow';
const START_LEVEL = Math.min(9, Math.max(3, Number(process.env.E2E_START_LEVEL || 5)));
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
function record(step, ok, note = '') {
  results.push({ step, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${note ? ' — ' + note : ''}`);
}

// 对话节点 → 期望用键盘选中的选项 id。未知节点退回第 0 项并在 nodes 里体现，便于发现遗漏。
const POLICY = {
  // 灵丹殿
  al_hongxiao_first: 'look', al_hongxiao_look: 'smell', al_hongxiao_smell: 'door', al_hongxiao_door: 'ask_yaotong',
  al_yaotong_first: 'gentle', al_yaotong_clue: 'promise', al_yaotong_after: 'ok',
  al_secret_discovery: 'take', al_secret_after: 'leave',
  // 支线：寻找灵猫
  sq_cat_offer: 'accept', sq_cat_accept: 'go', sq_cat_found: 'pick', sq_cat_found_pick: 'back',
  sq_cat_return: 'deliver', sq_cat_reward: 'promise', sq_cat_done: 'ok',
  // 支线：大师兄的秘密
  sq_brother_offer: 'accept', sq_brother_accept: 'go', sq_brother_find: 'stand', sq_brother_ambush_intro: 'fight',
  sq_brother_retry: 'fight', sq_brother_done: 'promise', sq_battle_wait: 'continue',
  // 第三章
  ch3_white_city_arrival: 'enter', ch3_guide_talk: 'ask_tomb', ch3_guide_lore: 'ask_tomb', ch3_guide_direction: 'thanks', ch3_guide_repeat: 'ok',
  ch3_sword_tomb_arrival: 'enter', ch3_tomb_spirit_intro: 'accept', ch3_battle_wait: 'continue', ch3_tomb_spirit_after: 'thanks', ch3_tomb_lore: 'remember',
  ch3_seal_arrival: 'approach', ch3_boss_intro: 'fight', ch3_boss_truth: 'willing', ch3_boss_after: 'promise', ch3_boss_after_2: 'ok',
  ch3_memory_arrival: 'approach', ch3_memory_wait: 'back', ch3_memory_final: 'guard', ch3_memory_hidden: 'back',
};

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
const tap = async (key, hold = 60) => { await page.keyboard.down(key); await page.waitForTimeout(hold); await page.keyboard.up(key); };

const getState = () => page.evaluate(() => {
  const g = window.__game;
  if (!g) return { active: [], ow: null, battle: null, endingId: null, save: null };
  const active = g.scene.getScenes(true).map((s) => s.scene.key);
  const owRaw = g.scene.getScene('OverworldScene');
  const b = g.scene.getScene('BattleScene');
  const end = g.scene.getScene('EndingScene');
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem('sword_in_the_clouds_save') || 'null'); } catch { /* ignore */ }
  const ow = g.scene.isActive('OverworldScene') && owRaw ? {
    map: owRaw.currentMapId,
    x: Math.round(owRaw.player?.x ?? -1),
    y: Math.round(owRaw.player?.y ?? -1),
    dlg: owRaw.isDialogueOpen === true,
    node: owRaw.dialogueSystem?.getCurrentNode?.()?.id ?? null,
    typing: owRaw.dialoguePanel?.isTyping === true,
    selected: owRaw.dialoguePanel?.selectedIndex ?? 0,
    options: (() => {
      const n = owRaw.dialogueSystem?.getCurrentNode?.();
      return n ? owRaw.dialogueSystem.getVisibleOptions(n).map((o) => ({ id: o.id, text: o.text })) : [];
    })(),
    transitioning: owRaw.isTransitioning === true,
    flags: Object.fromEntries(owRaw.storyFlags ?? []),
    inv: owRaw.inventorySystem ? owRaw.inventorySystem.getSlots().filter((s) => s.itemId).map((s) => `${s.itemId}x${s.quantity}`) : [],
    completed: owRaw.questSystem?.getCompletedQuests?.() ?? [],
    activeQuests: owRaw.questSystem?.getActiveQuests?.().map((q) => q.questId) ?? [],
    level: owRaw.profile?.level ?? 0, exp: owRaw.profile?.exp ?? 0,
    hp: owRaw.profile?.hp ?? 0, maxHp: owRaw.profile?.maxHp ?? 0, mp: owRaw.profile?.mp ?? 0, maxMp: owRaw.profile?.maxMp ?? 0,
    skills: owRaw.profile?.skills ?? [], swordHeart: owRaw.storySwordHeart ?? 0,
  } : null;
  let battle = null;
  if (g.scene.isActive('BattleScene') && b) {
    const p = b.battleSystem?.getPlayer?.() ?? null;
    const enemies = b.battleSystem?.getAliveEnemies?.() ?? [];
    battle = {
      group: b.currentBattleGroupId ?? null, menu: b.menuState ?? 'unknown', index: b.selectedMenuIndex ?? 0, target: b.selectedTargetIndex ?? 0,
      hp: p?.hp ?? null, maxHp: p?.maxHp ?? null, mp: p?.mp ?? null, maxMp: p?.maxMp ?? null, attack: p?.attack ?? null, defense: p?.defense ?? null,
      items: (b.availableItems ?? []).map((i) => ({ id: i.itemId, name: i.name, q: i.quantity })),
      skills: (b.skillList ?? []).map((s) => ({ id: s.id, name: s.name, mp: s.mpCost, power: s.power, target: s.targetType, isUltimate: s.isUltimate === true })),
      skillDefs: (p?.skills ?? []).map((id) => {
        const s = b.battleSystem?.getSkillData?.(id);
        return s ? { id, mp: s.mpCost, power: s.power, target: s.targetType, isUltimate: s.isUltimate === true } : null;
      }).filter(Boolean),
      enemies: enemies.map((e) => ({ id: e.id, name: e.name, hp: e.hp, maxHp: e.maxHp })),
      logs: (b.logEntries ?? []).slice(-2).map((e) => e.text),
    };
  }
  return {
    active,
    endingId: g.scene.isActive('EndingScene') && end ? (end.endingId ?? 'unknown') : null,
    ow, battle,
    save: raw ? {
      level: raw.player?.level ?? 0, exp: raw.player?.exp ?? 0, hp: raw.player?.hp ?? 0, maxHp: raw.player?.maxHp ?? 0,
      skills: raw.player?.skills ?? [], flags: raw.story?.flags ?? {}, achievements: raw.story?.achievements ?? [],
      swordHeart: raw.story?.swordHeart ?? null, completed: raw.quests?.completed ?? [],
      inv: (raw.inventory?.slots ?? []).filter((s) => s.itemId).map((s) => `${s.itemId}x${s.quantity}`),
    } : null,
  };
});

function expTotalOf(p) {
  if (!p) return 0;
  let total = p.exp ?? 0;
  for (let l = 1; l < (p.level ?? 1); l++) total += Math.floor(80 * Math.pow(1.5, l - 1));
  return total;
}

async function waitFor(pred, timeoutMs = 10000, label = '') {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    last = await getState();
    if (await pred(last)) return last;
    await sleep(140);
  }
  throw new Error(`waitFor(${label}) timeout; state=${JSON.stringify({ active: last?.active, map: last?.ow?.map, dlg: last?.ow?.dlg, node: last?.ow?.node, battle: last?.battle?.menu, ending: last?.endingId })}`);
}

async function waitForSaved(pred, label, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const saved = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('sword_in_the_clouds_save') || 'null'); } catch { return null; } });
    if (saved && pred(saved)) return saved;
    await sleep(350);
  }
  return null;
}

// 用真实键盘走完当前对话：空格跳过打字/推进文本，方向键移动高亮，空格确认选项。
// 返回 kind: battle | ending | closed | none；nodes 为按出现顺序记录的节点 id。
async function driveDialogue(policy = {}, { label = 'dialogue', waitMs = 1400, maxMs = 150000 } = {}) {
  const started = Date.now();
  const nodes = [];
  let saw = false;
  let lastAdvance = Date.now();
  let lastSig = '';
  while (Date.now() - started < maxMs) {
    const st = await getState();
    if (st.endingId) return { kind: 'ending', endingId: st.endingId, nodes };
    if (st.battle) return { kind: 'battle', battle: st.battle, nodes };
    if (!st.ow) { await sleep(140); continue; }
    if (!st.ow.dlg) {
      if (!saw) {
        if (Date.now() - started >= waitMs) return { kind: 'none', nodes };
        await sleep(90);
        continue;
      }
      await sleep(260);
      const again = await getState();
      if (again.ow?.dlg || again.battle || again.endingId) continue;
      return { kind: 'closed', nodes };
    }
    saw = true;
    if (st.ow.transitioning) { await sleep(120); continue; }
    if (st.ow.typing) { await tap('Space', 45); await sleep(85); continue; }
    const node = st.ow.node;
    if (!node) { await sleep(80); continue; }
    if (nodes[nodes.length - 1] !== node) nodes.push(node);
    const opts = st.ow.options ?? [];
    if (opts.length > 0) {
      const want = typeof policy === 'function' ? policy(node, opts) : policy[node];
      let idx = 0;
      if (want !== undefined && want !== null) {
        idx = opts.findIndex((o) => o.id === want);
        if (idx < 0) throw new Error(`[${label}] 节点 ${node} 没有选项 "${want}"，可选项: ${opts.map((o) => `${o.id}=${o.text}`).join(' / ')}`);
      }
      if (st.ow.selected !== idx) {
        const len = opts.length;
        const down = (idx - st.ow.selected + len) % len;
        const up = (st.ow.selected - idx + len) % len;
        await tap(down <= up ? 'ArrowDown' : 'ArrowUp', 40);
        await sleep(90);
        continue;
      }
      const sig = `${node}:${idx}:${st.ow.selected}`;
      if (sig === lastSig && Date.now() - lastAdvance > 8000) throw new Error(`[${label}] 对话卡在 ${node} 的选项 ${opts[idx]?.id}`);
      lastSig = sig;
      lastAdvance = Date.now();
      await tap('Space', 45);
      await sleep(180);
      continue;
    }
    const sig = `${node}:text`;
    if (sig === lastSig && Date.now() - lastAdvance > 8000) throw new Error(`[${label}] 对话卡在 ${node}`);
    lastSig = sig;
    lastAdvance = Date.now();
    await tap('Space', 45);
    await sleep(170);
  }
  throw new Error(`[${label}] driveDialogue 超时，nodes=${nodes.join('>')}`);
}

// 直接定位到指定地图/坐标：仅用于传送门起点、NPC 门前与脚本初始定位；不用于验证传送本身。
async function place(map, x, y) {
  await page.evaluate(({ map, x, y }) => {
    const s = window.__game.scene.getScene('OverworldScene');
    if (s.currentMapId !== map) { s.currentMapId = map; s.loadMap(map, x, y); }
    s.player.setPlayerPosition(x, y);
    s.isTransitioning = false;
  }, { map, x, y });
  await sleep(700);
}

// 真实按住方向键走入传送门：把角色放到门前 → 按键 → 轮询直到目标地图出现 → 松开。
async function walkPortal({ from, sx, sy, key, target, label, policy = POLICY, expectStay = false }) {
  await place(from, sx, sy);
  let pre = await getState();
  if (pre.ow?.dlg) { await driveDialogue(policy, { label: `${label} 前置对话` }); pre = await getState(); }
  if (pre.ow?.map !== from) { record(label, false, `定位失败：期望 ${from}，实际 ${pre.ow?.map}`); return { ok: false, state: pre }; }
  await page.keyboard.down(key);
  const t0 = Date.now();
  let arrived = null;
  try {
    if (expectStay) { await sleep(800); }
    else {
      while (Date.now() - t0 < 6500) {
        await sleep(55);
        const st = await getState();
        if (st.ow?.map === target) { arrived = st; break; }
      }
    }
  } finally { await page.keyboard.up(key); }
  if (expectStay) {
    await sleep(450);
    const st = await getState();
    const ok = st.ow?.map === from && !st.ow?.dlg;
    record(label, ok, `石门未开时仍在 ${st.ow?.map}（${st.ow?.x},${st.ow?.y}）`);
    await shot('01-door-blocked');
    return { ok, state: st };
  }
  if (!arrived) {
    const after = await getState();
    record(label, false, `期望 ${target}，实际 ${after.ow?.map}（${after.ow?.x},${after.ow?.y}）`);
    await shot(`FAIL-walk-${from}-${target}`);
    return { ok: false, state: after };
  }
  await sleep(950);
  const mid = await getState();
  let dlgRes = { kind: 'none', nodes: [] };
  if (mid.ow?.dlg) dlgRes = await driveDialogue(policy, { label });
  else dlgRes = await driveDialogue(policy, { label, waitMs: 400 });
  const st = await getState();
  const ok = st.ow?.map === target && !st.ow?.dlg && !st.battle;
  record(label, ok, `→ ${target}（${st.ow?.x},${st.ow?.y}）${dlgRes.nodes.length ? ' 对话: ' + dlgRes.nodes.join('>') : ''}`);
  return { ok, state: st, dialogue: dlgRes };
}

// ---------- 战斗：真实回合键盘驱动 ----------
async function nudgeMenu(desired, length) {
  const st = await getState();
  if (!st.battle) return false;
  const cur = st.battle.index ?? 0;
  if (cur === desired) return true;
  const down = (desired - cur + length) % length;
  const up = (cur - desired + length) % length;
  await tap(down <= up ? 'ArrowDown' : 'ArrowUp', 40);
  await sleep(85);
  return false;
}

function healItemIndex(items = []) {
  return items.findIndex((it) => /^hp_potion/.test(it.id) && (it.q ?? 0) > 0);
}

function bestDamagingSkill(b) {
  const defs = b.skillDefs ?? [];
  const afford = defs.filter((s) => s.mp <= b.mp && s.target !== 'self' && s.power > 0 && s.id !== 'heal_spring');
  if (afford.length === 0) return null;
  return afford.reduce((a, c) => (c.power > a.power ? c : a));
}

// mode='win'：低血先吃 hp_potion，其次 heal_spring，再选最高威力可负担攻击剑诀，否则普通攻击；
// mode='lose'：只选「防御」等敌人打完。全部通过方向键 + 空格触达，不调用 BattleSystem 快捷方法。
async function fightByKeyboard({ label, mode = 'win', maxMs = 240000, potionAt = 0.45 } = {}) {
  const t0 = Date.now();
  const first = await waitFor((s) => s.battle !== null, 12000, `${label} 进入战斗`);
  const group = first.battle.group;
  const enemiesStart = first.battle.enemies.map((e) => `${e.name}:${e.maxHp}`);
  const stats = {
    label, group, mode, turns: 0, actions: { attack: 0, skill: 0, item: 0, defend: 0 },
    startHp: first.battle.hp, startMaxHp: first.battle.maxHp, startMp: first.battle.mp, startMaxMp: first.battle.maxMp,
    minHp: first.battle.hp, enemiesStart, potionUsed: 0,
  };
  while (Date.now() - t0 < maxMs) {
    const st = await getState();
    if (st.endingId) return { ...stats, result: 'ending', endingId: st.endingId, elapsedMs: Date.now() - t0 };
    if (st.battle) {
      const b = st.battle;
      if (typeof b.hp === 'number') stats.minHp = Math.min(stats.minHp, b.hp);
      if (mode === 'lose') {
        if (b.menu === 'action') {
          const ready = await nudgeMenu(3, 5);
          if (ready) { await tap('Space', 45); stats.turns++; stats.actions.defend++; await sleep(240); }
          continue;
        }
        await sleep(150);
        continue;
      }
      if (b.menu === 'action') {
        const ratio = (b.hp ?? 0) / Math.max(1, b.maxHp ?? 1);
        const potionIdx = healItemIndex(b.items);
        const healDef = (b.skillDefs ?? []).find((s) => s.id === 'heal_spring' && s.mp <= b.mp);
        let desired = 0; let why = 'attack';
        if (ratio <= potionAt && potionIdx >= 0) { desired = 2; why = 'item'; }
        else if (ratio <= 0.42 && healDef) { desired = 1; why = 'heal'; }
        else if (bestDamagingSkill(b)) { desired = 1; why = 'skill'; }
        const ready = await nudgeMenu(desired, 5);
        if (ready) {
          await tap('Space', 45);
          stats.turns++;
          if (why === 'attack') stats.actions.attack++;
          if (why === 'item') stats.actions.item++;
          await sleep(240);
        }
        continue;
      }
      if (b.menu === 'skill') {
        const list = b.skills ?? [];
        let idx = -1;
        if ((b.hp ?? 0) / Math.max(1, b.maxHp ?? 1) <= 0.45) idx = list.findIndex((s) => s.id === 'heal_spring');
        if (idx < 0) {
          const dmg = list.map((s, i) => ({ s, i })).filter((x) => x.s.target !== 'self' && x.s.power > 0);
          if (dmg.length > 0) idx = dmg.reduce((a, c) => (c.s.power > a.s.power ? c : a)).i;
        }
        if (idx < 0) { await tap('Escape', 45); await sleep(220); continue; }
        const ready = await nudgeMenu(idx, Math.max(1, list.length));
        if (ready) { await tap('Space', 45); stats.actions.skill++; await sleep(240); }
        continue;
      }
      if (b.menu === 'item') {
        const idx = healItemIndex(b.items);
        if (idx < 0) { await tap('Escape', 45); await sleep(220); continue; }
        const ready = await nudgeMenu(idx, Math.max(1, b.items.length));
        if (ready) { await tap('Space', 45); stats.potionUsed++; await sleep(280); }
        continue;
      }
      if (b.menu === 'target') { await tap('Space', 45); await sleep(240); continue; }
      await sleep(120);
      continue;
    }
    if (st.ow) {
      await sleep(260);
      const again = await getState();
      if (!again.battle && again.ow) {
        return {
          ...stats, result: 'returned', map: again.ow.map, hp: again.ow.hp, maxHp: again.ow.maxHp, mp: again.ow.mp,
          level: again.ow.level, exp: again.ow.exp, flags: again.ow.flags, node: again.ow.node, dlg: again.ow.dlg, elapsedMs: Date.now() - t0,
        };
      }
    }
    await sleep(140);
  }
  throw new Error(`[${label}] fightByKeyboard 超时，group=${group} turns=${stats.turns} state=${JSON.stringify((await getState()).battle)}`);
}

let r = { kind: 'none', nodes: [] };
let w;
let fight;
let st;

try {
  // ---------- 启动 & 最小状态准备 ----------
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await sleep(2400);
  await page.evaluate(() => {
    localStorage.clear();
    // 文字/战斗速度调至「快」，减少真实回合与逐字动画的等待（仍走真实输入与结算）。
    localStorage.setItem('sword_in_the_clouds_settings', JSON.stringify({ masterVolume: 0.15, musicVolume: 0.1, sfxVolume: 0.1, textSpeed: 2, battleSpeed: 2 }));
  });
  await page.reload({ waitUntil: 'networkidle' });
  await sleep(2500);
  await tap('Enter');
  await sleep(2800);
  await waitFor((s) => s.ow !== null, 12000, 'title → overworld');
  // 开场自动对话链由 e2e-playthrough / e2e-branches 覆盖；此处直接收束并设定前两章完成标记。
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    if (s?.isDialogueOpen) s.endDialogue?.();
    s.storyFlags.set('chapter1_complete', true);
    s.storyFlags.set('triggered_c1_meditation_first', true);
  });
  await sleep(500);
  r = await driveDialogue({}, { label: '开场残余对话', waitMs: 900, maxMs: 30000 });
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    if (s?.isDialogueOpen) s.endDialogue?.();
    s.storyFlags.set('chapter1_complete', true);
    s.storyFlags.set('checked_missing_disciple', true);
  });
  await sleep(300);

  const build = await page.evaluate((level) => {
    const s = window.__game.scene.getScene('OverworldScene');
    const p = s.profile;
    p.level = level;
    p.maxHp = 110 + 14 * (level - 1);
    p.maxMp = 60 + 6 * (level - 1);
    p.attack = 16 + 3 * (level - 1);
    p.defense = 8 + 2 * (level - 1);
    p.speed = 100 + (level - 1);
    p.expToNext = Math.floor(80 * Math.pow(1.5, level - 1));
    p.exp = 0;
    p.hp = p.maxHp;
    p.mp = p.maxMp;
    s.storySwordHeart = 60;
    s.syncSwordHeartProgression?.(true);
    s.autoSave();
    return { level: p.level, maxHp: p.maxHp, maxMp: p.maxMp, attack: p.attack, defense: p.defense, skills: [...p.skills], swordHeart: s.storySwordHeart };
  }, START_LEVEL);
  record(
    `进入新内容前的中段培养状态：Lv.${START_LEVEL} / 满状态 / 剑心 60 / 初始铁剑+布衣`,
    build.level === START_LEVEL && (build.skills ?? []).includes('remote_sword_qi'),
    `level=${build.level} maxHp=${build.maxHp} maxMp=${build.maxMp} attack=${build.attack} defense=${build.defense} skills=${(build.skills ?? []).join(',')} swordHeart=${build.swordHeart}`
  );

  // ---------- 支线一：寻找灵猫（真实键盘对话） ----------
  await place('disciples_housing', 400, 156);
  await tap('e', 80);
  const stCat0 = await getState();
  const catExpBefore = expTotalOf(stCat0.ow);
  r = await driveDialogue(POLICY, { label: '寻猫：接取' });
  record('真实键盘：与陈师妹对话接取「寻找灵猫」（accept→go）', r.nodes[0] === 'sq_cat_offer' && r.nodes.includes('sq_cat_accept'), r.nodes.join('>'));
  st = await getState();
  record('寻猫任务已接取并写入旗标', st.ow?.flags.side_missing_cat_accepted === true && (st.ow?.activeQuests ?? []).includes('side_missing_cat'), `active=${st.ow?.activeQuests}`);

  await place('main_hall', 440, 250);
  r = await driveDialogue(POLICY, { label: '寻猫：大殿发现' });
  record('真实键盘：大殿触发发现灵猫并选「抱起」（pick→back）', r.nodes.includes('sq_cat_found') && r.nodes.includes('sq_cat_found_pick'), r.nodes.join('>'));
  st = await getState();
  record(
    '灵猫任务完成并发放 cat_hair 奖励',
    (st.ow?.completed ?? []).includes('side_missing_cat') && (st.ow?.inv ?? []).some((i) => i.startsWith('cat_hair')),
    `completed=${st.ow?.completed} inv=${st.ow?.inv} expGain=${expTotalOf(st.ow) - catExpBefore}`
  );

  await place('disciples_housing', 400, 156);
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '寻猫：交付' });
  st = await getState();
  record(
    '真实键盘：向陈师妹交付灵猫（deliver→promise）并写入 delivered 旗标',
    r.nodes.includes('sq_cat_return') && r.nodes.includes('sq_cat_reward') && st.ow?.flags.side_missing_cat_delivered === true,
    r.nodes.join('>')
  );
  await shot('02-cat-delivered');

  // ---------- 支线二：大师兄的秘密（含真实逐回合伏击战） ----------
  await place('disciples_housing', 80, 166);
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '师兄：接取' });
  record('真实键盘：与李师兄对话接取「大师兄的秘密」（accept→go）', r.nodes[0] === 'sq_brother_offer' && r.nodes.includes('sq_brother_accept'), r.nodes.join('>'));
  st = await getState();
  record('师兄任务已接取', st.ow?.flags.side_brother_secret_accepted === true && (st.ow?.activeQuests ?? []).includes('side_brother_secret'), `active=${st.ow?.activeQuests}`);

  await place('back_mountain', 72, 248);
  st = await getState();
  const ambushExpBefore = expTotalOf(st.ow);
  if (st.ow?.dlg) r = await driveDialogue(POLICY, { label: '师兄：后山' });
  record('真实键盘：后山触发萧寒对话并选「拔剑迎敌」进入战斗', r.kind === 'battle' && r.nodes.includes('sq_brother_find') && r.nodes.includes('sq_brother_ambush_intro'), `kind=${r.kind} nodes=${r.nodes.join('>')}`);
  fight = await fightByKeyboard({ label: '后山伏击', mode: 'win' });
  await shot('03-ambush-after');
  record(
    '后山伏击：真实逐回合战斗胜利并返回后山',
    fight.result === 'returned' && fight.map === 'back_mountain' && fight.turns >= 2 && fight.group === 'side_brother_ambush',
    `turns=${fight.turns} actions=${JSON.stringify(fight.actions)} startHp=${fight.startHp}/${fight.startMaxHp} endHp=${fight.hp}/${fight.maxHp} minHp=${fight.minHp} group=${fight.group} lv=${fight.level}`
  );
  r = await driveDialogue(POLICY, { label: '师兄：战后', waitMs: 1600 });
  await sleep(500);
  st = await getState();
  record(
    '伏击战胜利：支线完成，发放 brother_token 与 knows_brother_secret，经验入档',
    (st.ow?.completed ?? []).includes('side_brother_secret') && st.ow?.flags.knows_brother_secret === true && (st.ow?.inv ?? []).some((i) => i.startsWith('brother_token')) && expTotalOf(st.ow) - ambushExpBefore >= 220,
    `nodes=${r.nodes.join('>') || 'none'} expGain=${expTotalOf(st.ow) - ambushExpBefore} lv=${st.ow?.level} inv=${st.ow?.inv}`
  );

  // ---------- 灵丹殿：主殿→灵丹殿（真实走入 mh_to_alchemy） ----------
  w = await walkPortal({ from: 'main_hall', sx: 500, sy: 120, key: 'ArrowRight', target: 'alchemy_hall', label: '真实走位传送 mh_to_alchemy：主殿→灵丹殿' });
  record('经主殿新传送门抵达灵丹殿', w.state?.ow?.map === 'alchemy_hall', `map=${w.state?.ow?.map} pos=${w.state?.ow?.x},${w.state?.ow?.y}`);
  w = await walkPortal({ from: 'alchemy_hall', sx: 240, sy: 70, key: 'ArrowUp', target: 'alchemy_secret_room', label: '石门无凭据时保持关闭（真实按键顶门）', expectStay: true });

  await place('alchemy_hall', 104, 128);
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '红绡' });
  record('真实键盘：红绡对话（look→smell→door→ask_yaotong）', r.nodes.includes('al_hongxiao_first') && r.nodes.includes('al_hongxiao_door'), r.nodes.join('>'));
  await shot('04-hongxiao');

  await place('alchemy_hall', 376, 132);
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '药童' });
  st = await getState();
  record('真实键盘：药童对话选「温和询问→承诺保密」取得 alchemy_clue', r.nodes.includes('al_yaotong_first') && r.nodes.includes('al_yaotong_clue') && st.ow?.flags.alchemy_clue === true, `${r.nodes.join('>')} clue=${st.ow?.flags.alchemy_clue}`);
  await shot('05-yaotong-clue');

  w = await walkPortal({ from: 'alchemy_hall', sx: 240, sy: 70, key: 'ArrowUp', target: 'alchemy_secret_room', label: '真实走位传送 ah_to_secret：得线索后灵丹殿→密室', policy: POLICY });
  st = await getState();
  record('密室取证：真实键盘选「取走证物→离开」，human_pill_evidence 入库且旗标写入', st.ow?.map === 'alchemy_secret_room' && st.ow?.flags.human_pill_evidence_found === true && (st.ow?.inv ?? []).some((i) => i.startsWith('human_pill_evidence')), `nodes=${w.dialogue?.nodes?.join('>')} inv=${st.ow?.inv}`);
  await shot('06-secret-evidence');

  w = await walkPortal({ from: 'alchemy_secret_room', sx: 160, sy: 180, key: 'ArrowDown', target: 'alchemy_hall', label: '真实走位传送 secret_to_hall：密室→灵丹殿' });
  w = await walkPortal({ from: 'alchemy_hall', sx: 240, sy: 70, key: 'ArrowUp', target: 'alchemy_secret_room', label: '真实走位传送 ah_to_secret：灵丹殿→密室（再次进入）' });
  w = await walkPortal({ from: 'alchemy_secret_room', sx: 70, sy: 104, key: 'ArrowLeft', target: 'white_city', label: '真实走位传送 secret_to_white_city：密室→白城', policy: POLICY });
  st = await getState();
  record('白城开场：真实键盘选「入城」，接取 main_chapter3 并写入 ch3_white_city_arrived', (st.ow?.activeQuests ?? []).includes('main_chapter3') && st.ow?.flags.ch3_white_city_arrived === true, `nodes=${w.dialogue?.nodes?.join('>')} active=${st.ow?.activeQuests}`);
  await shot('07-white-city');

  await place('white_city', 240, 218);
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '守碑人' });
  st = await getState();
  record('真实键盘：守碑人对话（ask_tomb→thanks）并写入 ch3_guide_met', r.nodes.includes('ch3_guide_talk') && st.ow?.flags.ch3_guide_met === true, r.nodes.join('>'));

  w = await walkPortal({ from: 'white_city', sx: 240, sy: 70, key: 'ArrowUp', target: 'sword_tomb', label: '真实走位传送 wc_to_sword_tomb：白城→剑冢', policy: POLICY });
  record('剑冢开场：抵达并走完 ch3_sword_tomb_arrival', w.dialogue?.nodes?.includes('ch3_sword_tomb_arrival') === true, `nodes=${w.dialogue?.nodes?.join('>')}`);

  await place('sword_tomb', 256, 156);
  await tap('e', 80);
  const beforeTomb = await getState();
  const tombExpBefore = expTotalOf(beforeTomb.ow);
  r = await driveDialogue(POLICY, { label: '剑冢守灵' });
  record('真实键盘：剑冢守灵对话选「接受试炼」进入战斗', r.kind === 'battle' && r.nodes.includes('ch3_tomb_spirit_intro'), `kind=${r.kind} nodes=${r.nodes.join('>')}`);
  fight = await fightByKeyboard({ label: '剑冢守灵·无涯', mode: 'win' });
  await shot('08-tomb-after');
  record('剑冢守灵·无涯：真实逐回合战斗胜利并返回剑冢', fight.result === 'returned' && fight.map === 'sword_tomb' && fight.turns >= 2 && fight.group === 'ch3_tomb_guardian', `turns=${fight.turns} actions=${JSON.stringify(fight.actions)} potions=${fight.potionUsed} startHp=${fight.startHp}/${fight.startMaxHp} endHp=${fight.hp}/${fight.maxHp} minHp=${fight.minHp} lv=${fight.level}`);
  r = await driveDialogue(POLICY, { label: '剑冢战后', waitMs: 1600 });
  await sleep(400);
  st = await getState();
  record('试炼胜利：写入 ch3_tomb_trial_passed，经验 +150 入档', st.ow?.flags.ch3_tomb_trial_passed === true && expTotalOf(st.ow) - tombExpBefore >= 150, `flag=${st.ow?.flags.ch3_tomb_trial_passed} expGain=${expTotalOf(st.ow) - tombExpBefore} lv=${st.ow?.level} hp=${st.ow?.hp}/${st.ow?.maxHp} nodes=${r.nodes.join('>') || 'none'}`);

  w = await walkPortal({ from: 'sword_tomb', sx: 440, sy: 176, key: 'ArrowRight', target: 'seal_grounds', label: '真实走位传送 st_to_seal：剑冢→封印之地', policy: POLICY });
  record('封印之地开场：抵达并走完 ch3_seal_arrival', w.dialogue?.nodes?.includes('ch3_seal_arrival') === true, `nodes=${w.dialogue?.nodes?.join('>')}`);

  w = await walkPortal({ from: 'seal_grounds', sx: 240, sy: 70, key: 'ArrowUp', target: 'memory_space', label: '真实走位传送 sg_to_memory：封印之地→记忆空间', policy: POLICY });
  record('记忆空间开场：抵达并走完 ch3_memory_arrival', w.dialogue?.nodes?.includes('ch3_memory_arrival') === true, `nodes=${w.dialogue?.nodes?.join('>')}`);

  await place('memory_space', 192, 188);
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '心象（未败 Boss）' });
  st = await getState();
  record('未击败云深子时心象只给 ch3_memory_wait（真实键盘选「暂退」），不触发结局', r.nodes.includes('ch3_memory_wait') && r.kind !== 'ending' && st.endingId === null, `nodes=${r.nodes.join('>')} kind=${r.kind} map=${st.ow?.map}`);

  w = await walkPortal({ from: 'memory_space', sx: 192, sy: 240, key: 'ArrowDown', target: 'seal_grounds', label: '真实走位传送 ms_to_seal：记忆空间→封印之地' });
  w = await walkPortal({ from: 'seal_grounds', sx: 240, sy: 270, key: 'ArrowDown', target: 'sword_tomb', label: '真实走位传送 sg_to_sword_tomb：封印之地→剑冢' });
  w = await walkPortal({ from: 'sword_tomb', sx: 256, sy: 304, key: 'ArrowDown', target: 'white_city', label: '真实走位传送 st_to_white_city：剑冢→白城' });
  w = await walkPortal({ from: 'white_city', sx: 90, sy: 280, key: 'ArrowLeft', target: 'alchemy_secret_room', label: '真实走位传送 wc_to_alchemy：白城→密室' });
  w = await walkPortal({ from: 'alchemy_secret_room', sx: 160, sy: 180, key: 'ArrowDown', target: 'alchemy_hall', label: '真实走位传送 secret_to_hall：密室→灵丹殿（返程）' });
  w = await walkPortal({ from: 'alchemy_hall', sx: 240, sy: 270, key: 'ArrowDown', target: 'main_hall', label: '真实走位传送 ah_to_main_hall：灵丹殿→主殿' });

  // ---------- 云深子：残血战败 → 休整重试 → 真实逐回合胜利 ----------
  await place('seal_grounds', 240, 158);
  await page.evaluate(() => { const s = window.__game.scene.getScene('OverworldScene'); s.profile.hp = 1; s.profile.mp = s.profile.maxMp; s.autoSave(); });
  await sleep(300);
  let beforeBoss = await getState();
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '云深子（首次）' });
  record('真实键盘：云深子对话选「今日只论剑」进入残血战斗', r.kind === 'battle' && r.nodes.includes('ch3_boss_intro'), `hp=${beforeBoss.ow?.hp}/${beforeBoss.ow?.maxHp} lv=${beforeBoss.ow?.level} nodes=${r.nodes.join('>')}`);
  fight = await fightByKeyboard({ label: '云深子（残血战败）', mode: 'lose', maxMs: 120000 });
  await shot('09-boss-defeat');
  r = await driveDialogue(POLICY, { label: 'Boss 战败后', waitMs: 1500 });
  await sleep(400);
  st = await getState();
  const loseHp = Math.round((st.ow?.maxHp ?? 0) * 0.35);
  record('战败返回：封印之地 / 未写 ch3_boss_defeated / 无经验 / HP 35%', fight.result === 'returned' && st.ow?.map === 'seal_grounds' && st.ow?.flags.ch3_boss_defeated !== true && st.ow?.hp === loseHp && expTotalOf(st.ow) === expTotalOf(beforeBoss.ow) && (st.ow?.activeQuests ?? []).includes('main_chapter3'), `turns=${fight.turns} hp=${st.ow?.hp}/${st.ow?.maxHp} expected=${loseHp} expGain=${expTotalOf(st.ow) - expTotalOf(beforeBoss.ow)} nodes=${r.nodes.join('>') || 'none'}`);
  // 存档结构：player.stats.hp / player.stats.maxHp（不是 player.hp）
  const saveLose = await waitForSaved((s) => s.player?.stats?.hp === loseHp && s.player?.stats?.maxHp === st.ow?.maxHp && s.story?.flags?.ch3_boss_defeated !== true, 'boss 战败存档', 12000);
  record('战败残血/未通关由自然自动存档持久化', !!saveLose, `saveHp=${saveLose?.player?.stats?.hp}/${saveLose?.player?.stats?.maxHp} saveLv=${saveLose?.player?.level}`);
  await page.evaluate(() => { const s = window.__game.scene.getScene('OverworldScene'); s.profile.hp = s.profile.maxHp; s.profile.mp = s.profile.maxMp; s.autoSave(); });
  await place('seal_grounds', 240, 158);
  await sleep(250);
  beforeBoss = await getState();
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '云深子（重试）' });
  record('战败后可重新对话并再战云深子', r.kind === 'battle' && r.nodes.includes('ch3_boss_intro'), `kind=${r.kind} lv=${beforeBoss.ow?.level}`);
  fight = await fightByKeyboard({ label: '云深子（真实回合）', mode: 'win', maxMs: 240000 });
  await shot('10-boss-victory-return');
  record('云深子：真实逐回合战斗胜利并返回封印之地', fight.result === 'returned' && fight.map === 'seal_grounds' && fight.turns >= 3 && fight.group === 'ch3_boss_yunshen', `turns=${fight.turns} actions=${JSON.stringify(fight.actions)} potions=${fight.potionUsed} startHp=${fight.startHp}/${fight.startMaxHp} endHp=${fight.hp}/${fight.maxHp} minHp=${fight.minHp} lvStart=${beforeBoss.ow?.level} lvAfter=${fight.level} ms=${fight.elapsedMs}`);
  r = await driveDialogue(POLICY, { label: 'Boss 战后', waitMs: 1600 });
  await place('seal_grounds', 240, 158);
  let postNodes = [...r.nodes];
  if (!(await getState()).ow?.dlg) { await tap('e', 80); await sleep(250); }
  r = await driveDialogue(POLICY, { label: 'Boss 战后交谈', waitMs: 700 });
  postNodes = postNodes.concat(r.nodes);
  await sleep(400);
  st = await getState();
  const bossGain = expTotalOf(st.ow) - expTotalOf(beforeBoss.ow);
  record('击败云深子：ch3_boss_defeated / 经验 +300 / 战后对话完成', st.ow?.flags.ch3_boss_defeated === true && bossGain >= 300 && st.ow?.map === 'seal_grounds', `expGain=${bossGain} lv=${st.ow?.level} hp=${st.ow?.hp}/${st.ow?.maxHp} postNodes=${postNodes.join('>') || 'none'}`);
  await shot('11-boss-after-dialogue');
  w = await walkPortal({ from: 'seal_grounds', sx: 240, sy: 70, key: 'ArrowUp', target: 'memory_space', label: '击败云深子后经 sg_to_memory 重返记忆空间' });
  await place('memory_space', 192, 188);
  await tap('e', 80);
  r = await driveDialogue(POLICY, { label: '最终抉择', maxMs: 60000 });
  const ending = await waitFor((s) => s.endingId !== null, 15000, 'ending scene');
  // 结局场景启动比对话关闭略晚：driveDialogue 可能先返回 closed，由 waitFor(endingId) 确认 good 结局。
  record('第三章最终抉择：真实键盘选「守护」后进入 good 结局', ending.endingId === 'good' && r.nodes.includes('ch3_memory_final'), `ending=${ending.endingId} kind=${r.kind} nodes=${r.nodes.join('>')}`);
  await shot('12-ending-good');
  const savedFinal = await waitForSaved((s) => (s.quests?.completed ?? []).includes('main_chapter3') && s.story?.flags?.chapter3_complete === true, 'final save', 15000);
  record('第三章通关存档：main_chapter3 / chapter3_complete / chapter3_clear 等成就持久化', !!savedFinal && (savedFinal.story?.achievements ?? []).includes('chapter3_clear') && (savedFinal.story?.achievements ?? []).includes('five_paths'), `completed=${JSON.stringify(savedFinal?.quests?.completed)} achievements=${JSON.stringify(savedFinal?.story?.achievements)} lv=${savedFinal?.player?.level}`);
} catch (e) {
  console.error('脚本中断：', e);
  try { await shot('FAIL-fatal'); } catch { /* ignore */ }
  try {
    const s = await getState();
    console.error('中断时状态：', JSON.stringify({ active: s.active, map: s.ow?.map, node: s.ow?.node, options: s.ow?.options, dlg: s.ow?.dlg, battle: s.battle && { menu: s.battle.menu, index: s.battle.index, hp: s.battle.hp, mp: s.battle.mp, enemies: s.battle.enemies, logs: s.battle.logs }, ending: s.endingId }, null, 2).slice(0, 2500));
  } catch { /* ignore */ }
  record('脚本完整执行未中断', false, String(e).slice(0, 600));
}
const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
record('真实流程测试全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));
console.log('\n===== Real Flow Summary =====');
for (const x of results) console.log(`${x.ok ? '✅' : '❌'} ${x.step}${x.note ? ' — ' + x.note : ''}`);
await browser.close();
process.exit(results.every((x) => x.ok) ? 0 : 1);
