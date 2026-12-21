import type { Match } from '../game/Match';
import type { Hero, RiftEntity } from '../game/entities';
import { dist2 } from '../core/math';

/** A single plan per side, shared by every bot and refreshed independently of difficulty. */
export class TeamPlay {
  private runner = [-1, -1];
  private upper = [-1, -1];
  private nextPlan = 0;
  private possession = -1;
  private powerAt = [0, 0];
  private contestAt = Infinity;
  private nextBurst = 0;

  reset() {
    this.runner.fill(-1);
    this.upper.fill(-1);
    this.powerAt.fill(0);
    this.nextPlan = this.nextBurst = 0;
    this.possession = -1;
    this.contestAt = Infinity;
  }

  update(m: Match) {
    const ball = m.mainRift();
    if (!ball) return;
    if (this.contestAt === Infinity) {
      for (const h of m.heroes) {
        if (h.alive && !h.pve && dist2(h.x, h.y, ball.x, ball.y) <= 460 ** 2) {
          this.contestAt = m.time;
          break;
        }
      }
    }
    if (this.possession === ball.carrier && m.time < this.nextPlan) return;
    this.nextPlan = m.time + 0.2;
    this.possession = ball.carrier;
    for (const team of [0, 1]) {
      let best = Infinity, runner = -1;
      for (const h of m.heroes) {
        if (h.team !== team || h.pve || !h.alive || !h.canCarry) continue;
        if (h.id === ball.carrier) { runner = h.id; break; }
        // Keep the current runner unless a teammate is clearly better placed.
        const dx = ball.x - h.x, dy = ball.y - h.y;
        const closing = h.cmd.mx * dx + h.cmd.my * dy > 0;
        const cost = Math.hypot(dx, dy) - (this.runner[team] === h.id ? 95 : 0)
          - (!h.isBot && closing ? 150 : 0) + (h.stunUntil > m.time ? 180 : 0);
        if (cost < best) { best = cost; runner = h.id; }
      }
      this.runner[team] = runner;
      let top = Infinity;
      this.upper[team] = -1;
      for (const h of m.heroes) {
        if (h.team !== team || h.pve || !h.alive || h.id === runner) continue;
        if (h.y < top) { top = h.y; this.upper[team] = h.id; }
      }
    }
  }

  lane(h: Hero) {
    return h.id === this.runner[h.team] ? 0 : h.id === this.upper[h.team] ? -1 : 1;
  }

  /** Reserve only bot powers in the scrum. Human actions and basic shots remain immediate. */
  canCast(h: Hero, ball: RiftEntity, time: number) {
    if (dist2(h.x, h.y, ball.x, ball.y) > 900 ** 2) return true;
    return time >= this.contestAt + 0.7 && time >= this.nextBurst && time >= this.powerAt[h.team];
  }

  reserve(h: Hero, ball: RiftEntity, time: number) {
    if (dist2(h.x, h.y, ball.x, ball.y) > 900 ** 2) return;
    const opening = time < this.contestAt + 3;
    this.nextBurst = time + (opening ? 0.62 : 0.32);
    this.powerAt[h.team] = time + (opening ? 1.15 : 0.78);
  }
}
