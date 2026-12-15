// Real keyboard-walk verification of every portal in the 7 maps (no teleport shortcuts).
// Usage: npm run build && npm run preview -- --port 4173, then: node qa-scripts/e2e-map-portals.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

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

const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
record('地图传送测试全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));

console.log('\n===== Portal Summary =====');
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.step}${r.note ? ' — ' + r.note : ''}`);
await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
