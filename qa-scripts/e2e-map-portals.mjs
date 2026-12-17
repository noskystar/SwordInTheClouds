// Real keyboard-walk verification of every portal in the 7 maps (no teleport shortcuts).
// Usage: npm run build && npm run preview -- --port 4173, then: node qa-scripts/e2e-map-portals.mjs
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const OUT = process.env.E2E_OUT || 'qa-temp/e2e-map-portals';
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

const getMap = () => page.evaluate(() => {
  const g = window.__game;
  if (!g.scene.isActive('OverworldScene')) return { active: g.scene.getScenes(true).map((s) => s.scene.key), map: null };
  const s = g.scene.getScene('OverworldScene');
  return { active: ['OverworldScene'], map: s.currentMapId, x: Math.round(s.player.x), y: Math.round(s.player.y), dlg: s.isDialogueOpen, node: s.dialogueSystem?.getCurrentNode?.()?.id ?? null };
});

async function finishIntro() {
  let idle = 0;
  for (let i = 0; i < 160; i++) {
    const st = await getMap();
    if (!st.map) { await sleep(300); continue; }
    if (!st.dlg) { idle++; if (idle >= 5) return st; await sleep(320); continue; }
    idle = 0;
    const typing = await page.evaluate(() => window.__game.scene.getScene('OverworldScene').dialoguePanel?.isTyping ?? false);
    if (typing) { await tap('e'); await sleep(120); continue; }
    await tap('e');
    await sleep(380);
  }
  throw new Error('finishIntro timeout');
}

async function loadAt(map, x, y) {
  await page.evaluate(({ map, x, y }) => {
    const s = window.__game.scene.getScene('OverworldScene');
    s.storyFlags.set('triggered_c1_meditation_first', true);
    s.currentMapId = map;
    s.loadMap(map, x, y);
    s.player.setPlayerPosition(x, y);
    s.isTransitioning = false;
    s.autoSave();
  }, { map, x, y });
  await sleep(650);
  const st = await getMap();
  if (st.dlg) {
    // Defensive: close any accidental dialogue by selecting the first option until idle.
    for (let i = 0; i < 30; i++) {
      const s = await getMap();
      if (!s.dlg) break;
      const typing = await page.evaluate(() => window.__game.scene.getScene('OverworldScene').dialoguePanel?.isTyping ?? false);
      if (!typing) {
        const opts = await page.evaluate(() => {
          const ow = window.__game.scene.getScene('OverworldScene');
          const node = ow.dialogueSystem?.getCurrentNode?.();
          return node ? ow.dialogueSystem.getVisibleOptions(node).length : 0;
        });
        if (!opts) { await tap('e'); await sleep(150); continue; }
      }
      await tap('e');
      await sleep(200);
    }
  }
  return getMap();
}

async function walkPortal({ from, sx, sy, key, hold, target, name }) {
  const start = await loadAt(from, sx, sy);
  if (start.map !== from) {
    record(`传送 ${name}`, false, `loadAt failed: expected ${from}, got ${start.map}`);
    return;
  }
  await page.keyboard.down(key);
  await page.waitForTimeout(hold);
  await page.keyboard.up(key);
  let arrived = null;
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const st = await getMap();
    if (st.map === target) { arrived = st; break; }
    await sleep(180);
  }
  if (!arrived) {
    const after = await getMap();
    record(`传送 ${name}`, false, `expected ${target}, stayed at ${after.map} (${after.x},${after.y})`);
    await shot(`FAIL-${name}`);
    return;
  }
  await sleep(700);
  const settled = await getMap();
  record(`传送 ${name}`, settled.map === target, `arrived ${target} at (${arrived.x},${arrived.y}) settled=(${settled.x},${settled.y})`);
  await shot(`${name}`);
}

await page.goto(BASE, { waitUntil: 'networkidle' });
await sleep(2600);
await tap('Enter');
await sleep(2800);
const intro = await finishIntro();
record('开场剧情自动链完成并停在后山', intro.map === 'back_mountain' && !intro.dlg, `map=${intro.map} pos=${intro.x},${intro.y}`);
const debugDefault = await page.evaluate(() => {
  const s = window.__game.scene.getScene('OverworldScene');
  return s.children.list.filter((c) => c.name === 'collision-debug').length;
});
record('未带 ?collision=1 时不会生成碰撞调试层（默认零额外对象）', debugDefault === 0, `debugObjects=${debugDefault}`);
await page.evaluate(() => window.__game.scene.getScene('OverworldScene').autoSave());

const cases = [
  { from: 'gate', sx: 288, sy: 164, key: 'ArrowRight', hold: 500, target: 'main_hall', name: 'gate-main_hall' },
  { from: 'gate', sx: 540, sy: 128, key: 'ArrowRight', hold: 500, target: 'yunlai_town', name: 'gate-yunlai' },
  { from: 'main_hall', sx: 52, sy: 120, key: 'ArrowLeft', hold: 400, target: 'gate', name: 'main_hall-gate' },
  { from: 'main_hall', sx: 584, sy: 120, key: 'ArrowRight', hold: 450, target: 'disciples_housing', name: 'main_hall-housing' },
  { from: 'disciples_housing', sx: 60, sy: 144, key: 'ArrowLeft', hold: 400, target: 'main_hall', name: 'housing-main_hall' },
  { from: 'disciples_housing', sx: 104, sy: 60, key: 'ArrowUp', hold: 400, target: 'yunlai_town', name: 'housing-yunlai' },
  { from: 'disciples_housing', sx: 200, sy: 60, key: 'ArrowUp', hold: 400, target: 'back_mountain', name: 'housing-back_mountain' },
  { from: 'disciples_housing', sx: 392, sy: 128, key: 'ArrowRight', hold: 450, target: 'meditation_room', name: 'housing-meditation' },
  { from: 'meditation_room', sx: 56, sy: 128, key: 'ArrowLeft', hold: 400, target: 'disciples_housing', name: 'meditation-housing' },
  { from: 'back_mountain', sx: 72, sy: 252, key: 'ArrowDown', hold: 400, target: 'disciples_housing', name: 'back_mountain-housing' },
  { from: 'yunlai_town', sx: 240, sy: 112, key: 'ArrowUp', hold: 400, target: 'gate', name: 'yunlai-gate' },
  { from: 'yunlai_town', sx: 96, sy: 120, key: 'ArrowUp', hold: 420, target: 'library', name: 'yunlai-library' },
  { from: 'library', sx: 160, sy: 54, key: 'ArrowUp', hold: 400, target: 'yunlai_town', name: 'library-yunlai' },
];

for (const c of cases) await walkPortal(c);

// ---------- 新碰撞数据核对：?collision=1 高亮层几何 + 真实按键“可见障碍会挡、旧隐形边界不挡” ----------
{
  const gateData = JSON.parse(readFileSync('src/data/maps/gate.json', 'utf8'));
  const expectedBoxes = gateData.layers.collision.rects.map((r) => ({
    x: Math.round((r.x * 16 + (r.w * 16) / 2) * 10) / 10,
    y: Math.round((r.y * 16 + (r.h * 16) / 2) * 10) / 10,
    w: Math.round(r.w * 16 * 10) / 10,
    h: Math.round(r.h * 16 * 10) / 10,
  }));
  const stateDbg = () => page.evaluate(() => {
    const g = window.__game;
    const s = g.scene.getScene('OverworldScene');
    const active = g.scene.getScenes(true).map((x) => x.scene.key);
    if (!g.scene.isActive('OverworldScene') || !s) return { active, map: null, debug: [] };
    return {
      active, map: s.currentMapId, x: Math.round(s.player?.x ?? -1), y: Math.round(s.player?.y ?? -1), dlg: s.isDialogueOpen === true,
      debug: s.children.list.filter((c) => c.name === 'collision-debug').map((c) => ({
        x: Math.round(c.x * 10) / 10, y: Math.round(c.y * 10) / 10, w: Math.round(c.width * 10) / 10, h: Math.round(c.height * 10) / 10,
      })),
    };
  });
  const waitDbg = async (pred, ms, label) => { const t = Date.now(); let last = null; while (Date.now() - t < ms) { last = await stateDbg(); if (pred(last)) return last; await sleep(150); } throw new Error(`dbg wait ${label} timeout: ${JSON.stringify(last)}`); };
  await page.goto(`${BASE}/?collision=1`, { waitUntil: 'networkidle' });
  await sleep(2600);
  // 已有存档：标题默认第一项是「开始游戏」，按 ↓ 选「继续游戏」再 Enter（与 e2e-playthrough 读档路径一致）。
  await tap('ArrowDown');
  await sleep(180);
  await tap('Enter');
  await sleep(3500);
  await waitDbg((s) => s.map !== null, 12000, 'overworld');
  // 通过真实场景切换（scene.start → create → loadMap + setupCollisions）进入山门：
  // 这样玩家的障碍物碰撞器会随新场景重建；直接手动 loadMap 不会重新挂 collider，无法验证实际挡路效果。
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    if (s?.isDialogueOpen) s.endDialogue?.();
    s.storyFlags.set('chapter1_complete', true);
    s.autoSave?.();
    s.transitionToScene('OverworldScene', 80, 176, 'gate');
  });
  await sleep(2200);
  let ds = await waitDbg((s) => s.map === 'gate', 12000, 'gate after real transition');
  if (ds.dlg) {
    await page.evaluate(() => { const s = window.__game.scene.getScene('OverworldScene'); if (s?.isDialogueOpen) s.endDialogue?.(); });
    await sleep(400);
    ds = await stateDbg();
  }
  await shot('collision-debug-gate');
  const sorted = (arr) => [...arr].sort((a, b) => (a.x - b.x) || (a.y - b.y));
  const got = sorted(ds.debug); const want = sorted(expectedBoxes);
  const sameGeo = got.length === want.length && got.every((b, i) => {
    const e = want[i]; return Math.abs(b.x - e.x) < 0.3 && Math.abs(b.y - e.y) < 0.3 && Math.abs(b.w - e.w) < 0.3 && Math.abs(b.h - e.h) < 0.3;
  });
  record('?collision=1 会生成碰撞高亮层：山门 6 个碰撞框与 collision.rects 的实际世界几何一致', sameGeo && got.length === expectedBoxes.length && !ds.dlg, `got=${JSON.stringify(got).slice(0, 300)} map=${ds.map} dlg=${ds.dlg}`);

  // 真实按键 1：山门左侧石碑（真实可见的障碍，碰撞 [10.3,10.0,1.6,5.8] 世界 x164.8..190.4 / y160..252.8）
  // 从石碑下方 (180, 276) 按住 ArrowUp 1000ms：若没有碰撞会走到 y≈196 钻进石碑；有碰撞应停在石碑下沿之外（y≈257.8）。
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    s.player.setPlayerPosition(180, 276);
    s.isTransitioning = false;
  });
  await sleep(300);
  await tap('ArrowUp', 1000);
  await sleep(250);
  const afterStele = await stateDbg();
  record('真实按键：山门石碑挡住去路（停在可见石碑下沿，不再穿过或撞上隐形墙）', afterStele.map === 'gate' && afterStele.y >= 250 && afterStele.y <= 270 && afterStele.x === 180, `from=(180,276) → (${afterStele.x},${afterStele.y}) 期望停在 y≈258`);

  // 真实按键 2：旧版 1 tile 顶部隐形边界已移除（改由物理世界边界约束），从山门廊内 (320, 100) 向上应能走到世界顶沿 y=5 附近。
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('OverworldScene');
    s.currentMapId = 'gate';
    s.player.setPlayerPosition(320, 100);
    s.isTransitioning = false;
  });
  await sleep(300);
  await tap('ArrowUp', 1200);
  await sleep(250);
  const afterTop = await stateDbg();
  record('真实按键：山门旧版顶部隐形边界不再挡路（可走到世界顶沿 y≈5；原版会停在 y≈21）', afterTop.map === 'gate' && afterTop.y <= 14 && afterTop.x === 320, `from=(320,100) → (${afterTop.x},${afterTop.y})`);
}

const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
record('地图传送测试全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));

console.log('\n===== Portal Summary =====');
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.step}${r.note ? ' — ' + r.note : ''}`);
await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
