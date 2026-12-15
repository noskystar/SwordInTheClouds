// Functional verification of the pause menu: tabs, inventory, equipment, crafting, settings, save/export/import.
// Usage: npm run build && npm run preview -- --port 4173, then: node qa-scripts/e2e-systems.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:4173';
const OUT = process.env.E2E_OUT || 'qa-temp/e2e-systems';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
function record(step, ok, note = '') {
  results.push({ step, ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${note ? ' — ' + note : ''}`);
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const tap = async (key, hold = 80) => { await page.keyboard.down(key); await page.waitForTimeout(hold); await page.keyboard.up(key); };
// Logical game coordinates are 640x360; physical canvas is 1280x720.
const clickLocal = async (x, y) => page.mouse.click(Math.round(x * 2), Math.round(y * 2));
const tabCenter = (i) => ({ x: 20 + i * 66 + 31.5, y: 46 });
const getState = () => page.evaluate(() => {
  const g = window.__game;
  const s = g.scene.getScene('OverworldScene');
  const m = s?.pauseMenu;
  return {
    active: g.scene.getScenes(true).map((x) => x.scene.key),
    map: s?.currentMapId,
    menu: m?.isOpen,
    tab: m?.selectedTab,
    message: m?.message,
    profile: s?.profile ? { level: s.profile.level, hp: s.profile.hp, maxHp: s.profile.maxHp, mp: s.profile.mp, maxMp: s.profile.maxMp } : null,
    inv: s?.inventorySystem ? s.inventorySystem.getSlots().filter((x) => x.itemId).map((x) => `${x.itemId}x${x.quantity}`) : [],
    eq: s?.equipmentSystem?.getAllEquipped() ?? {},
    settings: (() => { try { return JSON.parse(localStorage.getItem('sword_in_the_clouds_settings') ?? 'null'); } catch { return null; } })(),
    save: (() => { try { return JSON.parse(localStorage.getItem('sword_in_the_clouds_save') ?? 'null'); } catch { return null; } })(),
  };
});

await page.goto(BASE, { waitUntil: 'networkidle' });
await sleep(2600);
await page.evaluate(() => { localStorage.clear(); });
await page.reload({ waitUntil: 'networkidle' });
await sleep(2600);
await tap('Enter');
await sleep(2800);

// Open pause menu from within the opening conversation (tests layering too).
await tap('Escape');
await sleep(500);
let st = await getState();
record('ESC 打开菜单且覆盖在对话之上', st.menu === true && st.tab === 0, `menu=${st.menu} tab=${st.tab}`);
await shot('01-status');

// Tabs by mouse: inventory, equipment, skills, quests, causality, crafting, settings, save
for (let i = 1; i < 9; i++) {
  const c = tabCenter(i);
  await clickLocal(c.x, c.y);
  await sleep(320);
  st = await getState();
  record(`鼠标点击页签 ${i} 生效`, st.menu === true && st.tab === i, `tab=${st.tab}`);
  const names = ['status', 'inventory', 'equipment', 'skills', 'quests', 'causality', 'crafting', 'settings', 'save'];
  await shot(`0${i + 1}-${names[i]}`);
}

// Keyboard Tab cycles back to inventory
await tap('Tab');
await sleep(100);
await tap('Tab');
await sleep(250);
st = await getState();
record('Tab 键可循环切换页签', st.tab === 1, `tab=${st.tab}`);
await shot('10-inventory');

// Start: use one HP potion at reduced HP
await page.evaluate(() => {
  const s = window.__game.scene.getScene('OverworldScene');
  s.profile.hp = 40;
});
await sleep(150);
// Ensure slot 0 (hp_potion_small) selected
await clickLocal(32 + 15, 95 + 15);
await sleep(200);
await clickLocal(398, 290); // 使用 button
await sleep(350);
st = await getState();
record('背包可使用小还丹并恢复生命', st.profile.hp === 70 && st.inv.includes('hp_potion_smallx2') && (st.message ?? '').includes('恢复'), `hp=${st.profile.hp} inv=${st.inv.join(',')} msg=${st.message}`);
await shot('11-potion-used');

// Equipment: click inventory slot with iron_sword (index 6) and use action, or equipment tab rows
const eqTab = tabCenter(2);
await clickLocal(eqTab.x, eqTab.y);
await sleep(350);
await shot('12-equipment-before');
// Row 0 on right ("铁剑") is at logical x=318..600,y=94..122
await clickLocal(450, 108);
await sleep(400);
st = await getState();
record('装备页点击可卸下铁剑', st.eq.weapon === null && (st.message ?? '').includes('卸下'), `eq=${JSON.stringify(st.eq)} msg=${st.message}`);
await clickLocal(450, 108);
await sleep(400);
st = await getState();
record('再次点击可重新装备铁剑', st.eq.weapon === 'iron_sword', `eq=${JSON.stringify(st.eq)} msg=${st.message}`);

// Crafting: select recipe 0 and craft
const craftTab = tabCenter(6);
await clickLocal(craftTab.x, craftTab.y);
await sleep(350);
await shot('13-crafting');
const beforeCraft = await getState();
await clickLocal(300, 114); // recipe row 0
await sleep(200);
await clickLocal(536, 305); // 炼制 button
await sleep(450);
st = await getState();
const potBefore = Number((beforeCraft.inv.find((i) => i.startsWith('hp_potion_small')) ?? 'hp_potion_smallx0').split('x')[1]);
const potAfter = Number((st.inv.find((i) => i.startsWith('hp_potion_small')) ?? 'hp_potion_smallx0').split('x')[1]);
const herbAfter = Number((st.inv.find((i) => i.startsWith('herb')) ?? 'herbx0').split('x')[1]);
record('合成页炼制小还丹：消耗灵草、产出丹药并保存', potAfter === potBefore + 1 && herbAfter === 2 && (st.message ?? '').includes('成功'), `pot=${potBefore}->${potAfter} herb=${herbAfter} msg=${st.message}`);
await shot('14-crafted');

// Settings: change text speed to fast, master volume down, then reset
const settingsTab = tabCenter(7);
await clickLocal(settingsTab.x, settingsTab.y);
await sleep(350);
await clickLocal(282, 224); // 文字速度 快
await sleep(250);
await clickLocal(153, 114); // 主音量 −
await sleep(250);
st = await getState();
record('设置页修改文字速度与主音量并持久化', st.settings?.textSpeed === 2 && st.settings?.masterVolume === 0.7, JSON.stringify(st.settings));
await shot('15-settings-changed');
await clickLocal(100, 301); // 恢复默认
await sleep(300);
st = await getState();
record('设置页恢复默认', st.settings?.textSpeed === 1 && st.settings?.masterVolume === 0.8, JSON.stringify(st.settings));

// Save tab: manual save and export
const saveTab = tabCenter(8);
await clickLocal(saveTab.x, saveTab.y);
await sleep(350);
await clickLocal(119, 207); // 立即存档
await sleep(300);
st = await getState();
record('立即存档写入 localStorage', st.save !== null && (st.message ?? '').includes('已手动存档'), `msg=${st.message} level=${st.save?.player?.level}`);

const downloadPromise = page.waitForEvent('download', { timeout: 8000 });
await clickLocal(305, 207); // 导出 JSON
const download = await downloadPromise;
const downloadPath = await download.path();
await sleep(400);
st = await getState();
record('导出 JSON 触发文件下载', !!downloadPath && download.suggestedFilename().endsWith('.json') && (st.message ?? '').includes('导出'), `file=${download.suggestedFilename()} msg=${st.message}`);

// Import the exported JSON via the native file chooser.
const beforeImport = await getState();
const chooserPromise = page.waitForEvent('filechooser', { timeout: 8000 });
await clickLocal(502, 207); // 导入 JSON 存档
const chooser = await chooserPromise;
await chooser.setFiles(downloadPath);
await sleep(2600);
st = await getState();
record('导入 JSON 后重启当前场景并恢复进度', st.active.includes('OverworldScene') && st.menu === false && st.profile?.hp === beforeImport.profile.hp && st.inv.includes('hp_potion_smallx3'), `active=${st.active.join(',')} inv=${st.inv.join(',')} hp=${st.profile?.hp}`);

await tap('Escape');
await sleep(250);
await tap('Escape');
await sleep(300);
st = await getState();
record('导入后 Esc 可正常打开并关闭菜单', st.menu === false, `menu=${st.menu}`);

const fatal = errors.filter((e) => !/favicon|net::ERR_ABORTED|AudioContext|user gesture/i.test(e));
record('系统测试全程无 fatal console/page 错误', fatal.length === 0, fatal.slice(0, 4).join(' | '));

console.log('\n===== Systems Summary =====');
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.step}${r.note ? ' — ' + r.note : ''}`);
await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
