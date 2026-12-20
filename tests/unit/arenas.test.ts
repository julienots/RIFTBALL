import { describe, it, expect } from 'vitest';
import { ARENAS } from '../../src/data/arenas';
import { Arena, overlaps } from '../../src/arenas/Arena';

import { NavGrid } from '../../src/bots/NavGrid';
import { floorDensity } from '../../src/game/render/ArenaArt';

describe('Arenas', () => {
  for (const data of ARENAS) it(`${data.id}: Rift spawn, hero spawns and portal mouths are free`, () => {
    const a = new Arena(data);
    expect(a.pointBlocked(a.center.x, a.center.y, 40), 'center (Rift spawn)').toBe(false);
    for (const team of a.spawns) for (const s of team) expect(a.pointBlocked(s.x, s.y, 34), `spawn ${s.x},${s.y}`).toBe(false);
    for (const p of a.portals) expect(a.pointBlocked(p.team === 0 ? p.x + p.w + 40 : p.x - 40, p.y + p.h / 2, 30), 'portal mouth').toBe(false);
  });
});

describe('Atoll solaire', () => {
  const a = new Arena(ARENAS.find(data => data.id === 'sun_atoll')!);
  it('keeps all six routes to the Rift and both goals open with crates intact', () => {
    const nav = new NavGrid(a, 36);
    for (const s of a.spawns.flat()) {
      expect(nav.findPath(s.x, s.y, a.center.x, a.center.y, false).length).toBeGreaterThan(0);
    }
    for (const goal of a.portals) {
      expect(nav.findPath(a.center.x, a.center.y, goal.x + goal.w / 2, a.center.y, false).length).toBeGreaterThan(0);
    }
  });
  it('pairs each jump with exactly one clear landing and keeps boosts unobstructed', () => {
    for (const hz of a.hazards) {
      expect(a.walls.some(w => overlaps(hz, w))).toBe(false);
      if (hz.kind === 'jump') {
        expect(a.hazards.filter(other => other.pair === hz.pair)).toHaveLength(2);
        expect(a.pointBlocked(hz.x + hz.w / 2, hz.y + hz.h / 2, 42)).toBe(false);
      }
    }
  });
  it.each([2048, 3072, 4096])('fits both ends of the field into a %i px texture', limit => {
    const u = floorDensity(a.w, a.h, limit);
    expect(a.w * u).toBeCloseTo(limit);
    expect(a.h * u).toBeLessThan(limit);
    expect((a.portals[1].x + a.portals[1].w) * u).toBeCloseTo(limit);
  });
});
