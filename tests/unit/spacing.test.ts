import { expect, it } from 'vitest';
import { ARENAS } from '../../src/data/arenas';
import { createMatch } from '../../src/gamemodes/MatchFactory';

// Reproducible pressure test. The human heads straight for the Rift and never casts.
// On v1.6.0 these openings had 16,834 crowded frames out of 90,560 and 876 bursts.
it('keeps 3v3 kickoffs playable across ten maps and four difficulties', async () => {
  let frames = 0, crowded = 0, bursts = 0, casts = 0, captures = 0;
  for (const botLevel of ['EASY', 'NORMAL', 'HARD', 'EXPERT'] as const) {
    for (const arena of ARENAS) for (let i = 0; i < 4; i++) {
      const m = createMatch({ mode: 'RIFTBALL', arenaId: arena.id, seed: 1445 + 71 * i,
        player: { heroId: 'magnet', name: 'P1' }, botLevel });
      let lastCast = -Infinity;
      for (let f = 0; f < 60 * 13; f++) {
        const h = m.human!, r = m.mainRift()!;
        const dx = r.x - h.x, dy = r.y - h.y, n = Math.max(1, Math.hypot(dx, dy));
        h.cmd.mx = h.carrying ? 1 : dx / n;
        h.cmd.my = h.carrying ? 0 : dy / n;
        m.step(1 / 60);
        if (m.phase === 'play') {
          const near = m.heroes.filter(a => a.alive && !a.pve && Math.hypot(a.x - r.x, a.y - r.y) < 300);
          if (near.length >= 4) crowded++;
          frames++;
          for (const e of m.events) {
            if (e.t === 'capture') captures++;
            if (e.t === 'ability' || e.t === 'gadget') {
              if (f - lastCast < 36) bursts++;
              lastCast = f;
              casts++;
            }
          }
        }
        m.events.length = 0;
      }
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }
  // Leave headroom for balance changes, but also catch bots that simply stop playing.
  expect(crowded / frames).toBeLessThan(0.13);
  expect(bursts / casts).toBeLessThan(0.35);
  expect(captures).toBeGreaterThan(200);
  expect(casts).toBeGreaterThan(600);
}, 180000);
