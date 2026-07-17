/** 最小复现：开场剧情 E 推进过程中的 pageerror 堆栈与 404 资源 */
import { chromium } from '@playwright/test';

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on('pageerror', (err) => console.log('PAGEERROR:', err.stack ?? String(err)));
page.on('response', (res) => { if (res.status() >= 400) console.log('HTTP', res.status(), res.url()); });
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE-ERR:', m.text(), m.location()?.url); });

await page.goto('http://localhost:5173', { waitUntil: 'load' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await page.keyboard.press('Enter');
await page.waitForTimeout(1500);

for (let i = 0; i < 16; i++) {
  const st = await page.evaluate(() => {
    const g = window.__game;
    const active = g?.scene.getScenes(true).map((s) => s.scene.key) ?? [];
    const ow = g?.scene.getScene('OverworldScene');
    return {
      active,
      map: ow?.currentMapId,
      dlg: ow ? { vis: !!ow.dialoguePanel?.isVisible?.(), open: ow.isDialogueOpen } : null,
      transitioning: ow?.isTransitioning,
    };
  });
  console.log(`poll${i}`, JSON.stringify(st));
  if (st.dlg && (st.dlg.vis || st.dlg.open)) {
    await page.keyboard.press('KeyE');
    console.log(`  -> pressed E (#${i})`);
  }
  await page.waitForTimeout(500);
}
await page.screenshot({ path: 'qa-temp/e2e-final/repro-final.png' });
await browser.close();
