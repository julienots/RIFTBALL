import { describe, expect, it } from 'vitest';
import { createMatch } from '../../src/gamemodes/MatchFactory';
import { ARENAS } from '../../src/data/arenas';
import { Particles } from '../../src/game/render/Particles';
import { Arena } from '../../src/arenas/Arena';
import { NavGrid } from '../../src/bots/NavGrid';

const match = () => createMatch({ mode: 'RIFTBALL', arenaId: 'sun_atoll', seed: 107, botLevel: 'EASY',
  player: { heroId: 'magnet', name: 'me' } });

describe('3v3 kickoffs', () => {
  it('leaves the middle to an advancing player and splits both wings after each goal', () => {
    const m = match();
    const me = m.human!;
    for (let round = 0; round < 2; round++) {
      me.cmd.mx = 1;
      for (let i = 0; i < 360 && m.phase !== 'play'; i++) m.step(1 / 60);
      expect(m.phase).toBe('play');
      expect(m.teamPlay!.lane(me)).toBe(0);
      for (const team of [0, 1]) {
        const players = m.heroes.filter(h => h.team === team);
        expect(players.map(h => m.teamPlay!.lane(h)).sort()).toEqual([-1, 0, 1]);
        expect(players.filter(h => m.brains.get(h.id)?.role === 'CHASER')).toHaveLength(team);
      }
      if (!round) m.scoreGoal(m.mainRift()!, 0, me.id, 1);
    }
    const other = m.heroes[1];
    other.x = m.arena.center.x - 100;
    other.y = m.arena.center.y;
    for (let i = 0; i < 16; i++) m.step(1 / 60);
    expect(m.teamPlay!.lane(other)).toBe(0);
  });

  it('spaces bot powers near contact but allows the human to cast immediately', () => {
    const m = match(), plan = m.teamPlay!, ball = m.mainRift()!;
    const [me, ally, , enemy] = m.heroes;
    m.phase = 'play';
    me.x = ball.x - 350;
    ally.x = ball.x - 400; ally.y = ball.y;
    enemy.x = ball.x + 400;
    me.cmd.ability = true;
    m.step(1 / 60);
    expect(me.stats.abilities).toBe(1);
    expect(plan.canCast(enemy, ball, m.time)).toBe(false);
    expect(plan.canCast(enemy, ball, m.time + 0.8)).toBe(true);
    plan.reserve(enemy, ball, m.time + 0.8);
    expect(plan.canCast(ally, ball, m.time + 1.3)).toBe(false);
    expect(plan.canCast(ally, ball, m.time + 1.5)).toBe(true);
    expect(plan.canCast(enemy, ball, m.time + 1.5)).toBe(false);
    expect(plan.canCast(enemy, ball, m.time + 2)).toBe(true);
  });

  it('clears lingering motion, old throws, time stops and rewind positions', () => {
    const m = match(), ball = m.mainRift()!, me = m.human!;
    me.history.push(1, 2, 3, 4);
    me.vx = 320; me.cmd.attack = true;
    ball.frozenUntil = ball.pickupLockUntil = 75;
    ball.lastThrower = me.id;
    m.resetPositions();
    expect([me.vx, me.history.length, me.cmd.attack, ball.frozenUntil, ball.pickupLockUntil, ball.lastThrower])
      .toEqual([0, 0, false, 0, 0, -1]);
  });

  it('keeps the navigation mask exact, including after destruction', () => {
    for (const data of ARENAS) {
      const arena = new Arena(data), nav = new NavGrid(arena);
      for (const pass of [0, 1]) {
        if (pass) for (const w of arena.walls) if (w.crate) w.hp = 0;
        arena.update(1);
        nav.rebuildIfNeeded();
        let mismatches = 0;
        for (let y = nav.cell / 2; y < arena.h; y += nav.cell) {
          for (let x = nav.cell / 2; x < arena.w; x += nav.cell) {
            if (nav.isBlockedAt(x, y) !== arena.pointBlocked(x, y, 30)) mismatches++;
          }
        }
        expect(mismatches, data.id).toBe(0);
      }
    }
  });
});

it('limits GPU uploads to the particle range and resets it between matches', () => {
  const p = new Particles(2200);
  p.burst(0, 0, 0, 7, '#fff', 1, 0.1, 1);
  p.update(0.01);
  expect(p.points.geometry.drawRange.count).toBe(7);
  p.clear();
  expect(p.points.geometry.drawRange.count).toBe(0);
  p.points.geometry.dispose();
});
