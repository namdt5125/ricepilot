// RicePilot: deterministic objective allocation and precomputed ground navigation.
// API: https://api.battle.training/docs/controller-api.md
// Each objective gets a four-connected distance field; impassability comes from rules.
const F = 65536, TAU = Math.PI * 2;
let R, M, S, fields, goals, open;
const angle = (x, y) => Math.round(Math.atan2(y, x) * 4096 / TAU) & 4095;
const diff = (a, b) => ((b - a + 6144) & 4095) - 2048;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const tile = (x, y) => Math.max(0, Math.min(M.height - 1, Math.floor(y / F))) * M.width + Math.max(0, Math.min(M.width - 1, Math.floor(x / F)));
function field(g) {
  const d = new Int32Array(open.length); d.fill(1000000);
  const q = new Int32Array(open.length); let head = 0, tail = 0;
  let start = tile(g.x, g.y);
  if (!open[start]) {
    let best = Infinity;
    for (let i = 0; i < open.length; i++) if (open[i]) {
      const n = Math.hypot(i % M.width - g.x / F, Math.floor(i / M.width) - g.y / F);
      if (n < best) { best = n; start = i; }
    }
  }
  d[start] = 0; q[tail++] = start;
  while (head < tail) {
    const i = q[head++], x = i % M.width, y = Math.floor(i / M.width);
    for (const j of [x > 0 ? i - 1 : -1, x + 1 < M.width ? i + 1 : -1, y > 0 ? i - M.width : -1, y + 1 < M.height ? i + M.width : -1]) {
      if (j >= 0 && open[j] && d[j] > d[i] + 1) { d[j] = d[i] + 1; q[tail++] = j; }
    }
  }
  return d;
}
function clear(x, y) {
  const tx = Math.floor(x / F), ty = Math.floor(y / F);
  return tx >= 0 && ty >= 0 && tx < M.width && ty < M.height && open[ty * M.width + tx];
}
globalThis.controller = {
  draft(h) { return h.draft ? ['mbt', 'mbt', 'mbt'] : undefined; },
  hello(h) {
    R = h.rules; M = h.map; S = h.side;
    open = M.terrain.map(t => (R.terrainSpeed[t] || 0) > 0);
    goals = h.objectives.length ? h.objectives : [{ x: M.width * F / 2, y: M.height * F / 2, radius: F * 3, weight: 1 }];
    fields = goals.map(field);
  },
  tick(o) {
    const live = o.units.filter(u => u.alive), assigned = goals.map(() => 0);
    const plans = new Map();
    // Lock each hull onto the best marginal scoring objective, with one defender first.
    for (const u of live) {
      let best = 0, score = -Infinity;
      for (let k = 0; k < goals.length; k++) {
        const g = (o.objectives || [])[k] || goals[k], d = fields[k][tile(u.x, u.y)];
        const inside = distance(u, g) < g.radius * 0.8;
        let v = g.weight * 70 / (12 + d) / (1 + assigned[k] * 2.8);
        if (inside) v *= 1.5;
        if (g.owner === S && g.state === 'held' && !inside) v *= 0.75;
        if (d >= 1000000) v = -1000;
        if (v > score) { score = v; best = k; }
      }
      assigned[best]++; plans.set(u.id, best);
    }
    const orders = [];
    for (const u of live) {
      const spec = R.units[u.kind], k = plans.get(u.id), g = goals[k], order = { id: u.id };
      let enemy = null, utility = -Infinity;
      for (const c of o.contacts) {
        if (c.kind === 'drone' && spec.gun.antiAir === false) continue;
        const d = distance(u, c);
        if (c.seenBy && !c.seenBy.includes(u.id)) continue;
        if (d > spec.gun.maxRange) continue;
        const value = (c.kind === 'drone' ? 3 : 1) / (0.3 + c.hpFrac / F) / (2 + d / F);
        if (value > utility) { utility = value; enemy = c; }
      }
      if (enemy && u.ammo !== 0) {
        const travel = distance(u, enemy) / Math.max(1, spec.gun.shellSpeed || F * 2);
        const leadX = enemy.x + Math.cos(enemy.heading * TAU / 4096) * enemy.speed * travel;
        const leadY = enemy.y + Math.sin(enemy.heading * TAU / 4096) * enemy.speed * travel;
        const aim = [Math.round(leadX), Math.round(leadY)];
        order.aimAt = aim;
        const shotX = aim[0] - u.x, shotY = aim[1] - u.y;
        const shotLength2 = shotX * shotX + shotY * shotY;
        const blockedShot = live.some(friend => {
          if (friend.id === u.id || R.units[friend.kind].air) return false;
          const t = ((friend.x - u.x) * shotX + (friend.y - u.y) * shotY) / shotLength2;
          return t > 0 && t < 1 && Math.hypot(friend.x - u.x - t * shotX, friend.y - u.y - t * shotY) < R.units[friend.kind].radius + F * 0.2;
        });
        if (!blockedShot && u.reload === 0 && Math.abs(diff(u.turret, angle(aim[0] - u.x, aim[1] - u.y))) <= spec.gun.aimTolerance) order.fire = aim;
      }
      if (o.canMove && distance(u, g) > Math.max(F, g.radius * 0.55)) {
        // Sample short safe routes against the distance field and friendly congestion.
        let heading = u.heading, best = Infinity;
        for (let a = 0; a < 4096; a += 256) {
          const dx = Math.cos(a * TAU / 4096), dy = Math.sin(a * TAU / 4096);
          let safe = true;
          for (const step of [0.6, 1.2, 1.8]) if (!clear(u.x + dx * F * step, u.y + dy * F * step)) { safe = false; break; }
          if (!safe) continue;
          const x = u.x + dx * F * 1.8, y = u.y + dy * F * 1.8;
          let value = fields[k][tile(x, y)] + Math.hypot(g.x - x, g.y - y) / F * 0.03 + Math.abs(diff(u.heading, a)) / 4096 * 0.45;
          for (const friend of live) if (friend.id !== u.id) {
            const gap = Math.hypot(friend.x - x, friend.y - y) / F;
            if (gap < 2.2) value += (2.2 - gap) * 3;
          }
          if (value < best) { best = value; heading = a; }
        }
        const turn = diff(u.heading, heading);
        order.steer = Math.max(-F, Math.min(F, Math.round(turn * F / spec.turnRate)));
        order.throttle = Math.abs(turn) > 700 ? 0 : Math.abs(turn) > 350 ? Math.round(F * 0.35) : F;
        if (u.blocked) { order.throttle = -Math.round(F * 0.65); order.steer = (u.id % 2 ? 1 : -1) * F; }
      }
      orders.push(order);
    }
    return { units: orders };
  }
};
