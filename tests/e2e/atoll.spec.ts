import { expect, test } from '@playwright/test';

test.use({ hasTouch: true });

test('Atoll training supports touch cancellation, pause and rotation', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error' && /WebGL|shader/i.test(m.text())) errors.push(m.text());
  });
  await page.goto('/?skipintro');
  await page.waitForFunction(() => !!(window as any).__rift);
  await page.locator('.atoll-ticket').tap();
  await page.locator('#hud').waitFor();
  expect(await page.evaluate(() => {
    const { cfg, match } = (window as any).__rift.c.session;
    return [cfg.training, match.arena.data.id, match.heroes.length];
  })).toEqual([true, 'sun_atoll', 6]);
  const finger = (pointerId: number, x: number, y: number) => ({
    pointerType: 'touch', pointerId, clientX: x, clientY: y, bubbles: true,
  });
  const hud = page.locator('#hud');
  const attack = page.locator('[data-slot=attack]');
  await attack.dispatchEvent('pointerdown', finger(12, 750, 315));
  await hud.dispatchEvent('pointermove', finger(12, 630, 260));
  await expect(attack).toHaveClass(/pressed/);
  await hud.dispatchEvent('pointercancel', finger(12, 630, 260));
  await expect(attack).not.toHaveClass(/pressed/);
  expect(await page.evaluate(() => (window as any).__rift.c.session.input.aiming)).toBeNull();
  await page.getByText('⏸', { exact: true }).tap();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate')).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#rotate')).toBeHidden();
  expect(await page.evaluate(() => (window as any).__rift.c.session.paused)).toBe(true);
  await page.getByText('REPRENDRE', { exact: true }).tap();
  expect(await page.evaluate(() => (window as any).__rift.c.session.paused)).toBe(false);
  expect(errors).toEqual([]);
});
