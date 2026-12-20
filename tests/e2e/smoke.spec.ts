import { test, expect } from '@playwright/test';

test('boot -> home -> tutorial -> match -> results, no runtime errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // a shader that fails to compile only logs to the console: treat it as a failure too
  page.on('console', (m) => { if (m.type() === 'error' && /THREE\.WebGLProgram|Shader Error/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  await page.goto('/?skipintro');
  await page.waitForFunction(() => !!(window as any).__rift);
  await expect(page.locator('.play-btn')).toBeVisible();

  // Cover direct rendering as well as the HDR path exercised by the Atoll test.
  await page.evaluate(() => (window as any).__rift.c.renderer.applyQuality('LOW'));

  // first PLAY starts the tutorial
  await page.click('.play-btn');
  await page.waitForSelector('.tut');
  // The hero spawns at y = 975. Standing still after kickoff must not count as a move.
  await page.evaluate(() => {
    const session = (window as any).__rift.c.session;
    session.match.phase = 'play';
    session.onFrame(1 / 60);
  });
  await expect(page.locator('.tut .st')).toContainText('1/8');
  await page.keyboard.down('s');
  await page.waitForFunction(() => document.querySelector('.tut .st')?.textContent?.includes('2/8'));
  await page.keyboard.up('s');

  // skip the rest of the tutorial and run a ranked match to the end
  await page.getByRole('button', { name: /PASSER/ }).click();
  await page.waitForSelector('.home', { timeout: 30_000 });
  // dismiss the one-time "what's new" popup
  const news = page.locator('.modal-wrap button:has-text("JOUER !")');
  await news.click();
  await page.click('.play-btn');
  await page.waitForSelector('#hud');
  await page.evaluate(() => { const m = (window as any).__rift.c.session.match; m.time = 120; m.score[0] = 3; m.clock = 0.1; m.phase = 'play'; });
  await page.waitForSelector('.results');
  await expect(page.locator('.results .head')).toContainText('VICTOIRE');
  await expect(page.locator('.reward-row')).toBeVisible();
  const trophies = await page.evaluate(() => (window as any).__rift.app.data.trophies);
  expect(trophies).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
