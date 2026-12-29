import { CATALOG } from './catalog.js';

const SHIRTS = [0xef4444, 0x38bdf8, 0xfacc15, 0x4ade80, 0xec4899, 0xfb923c, 0xa855f7, 0x2dd4bf];
const HATS = [0xfde047, 0xffffff, 0xfb7185, 0x34d399, 0x60a5fa, null, null];

export class FestivalSimulation {
  constructor(world, audio) {
    this.world = world;
    this.audio = audio;

    this.time = 0;
    this.nightMode = false;
    this.skyBlend = 0;
    this.gatesOpen = true;

    this.buses = [];
    this.busSpawnTimer = 1.4;

    this.techTrucks = [];
    this.guests = [];
    this.particles = [];
    this.smokePuffs = [];
    this.rockets = [];
    this.floatingTexts = [];

    this.happiness = 98;
  }

  resetEntities() {
    this.buses = [];
    this.techTrucks = [];
    this.guests = [];
    this.particles = [];
    this.smokePuffs = [];
    this.rockets = [];
    this.floatingTexts = [];
    this.busSpawnTimer = 1.0;
  }

  /**
   * Lightweight tile-grid BFS pathfinder so guests walk smoothly AROUND buildings,
   * fences, stages, and Mojo barriers — NEVER through buildings or into the stage pit!
   */
  findWalkPath(startX, startY, goalX, goalY) {
    const S = this.world.size;
    const sx = Math.max(0, Math.min(S - 1, Math.floor(startX)));
    const sy = Math.max(0, Math.min(S - 1, Math.floor(startY)));
    let gx = Math.max(0, Math.min(S - 1, Math.floor(goalX)));
    let gy = Math.max(0, Math.min(S - 1, Math.floor(goalY)));

    // If goal tile isn't walkable, pick nearest walkable neighbor
    if (!this.world.isWalkableForGuest(gx, gy)) {
      const alt = this.findNearestWalkable(gx, gy, 3);
      if (!alt) return [];
      gx = alt.gx;
      gy = alt.gy;
    }

    if (sx === gx && sy === gy) return [{ x: gx + 0.5, y: gy + 0.5 }];

    const startKey = sy * S + sx;
    const goalKey = gy * S + gx;
    const cameFrom = new Int32Array(S * S).fill(-1);
    const visited = new Uint8Array(S * S);
    const queue = [startKey];
    visited[startKey] = 1;

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let found = false;
    let head = 0;

    while (head < queue.length && head < 480) {
      const cur = queue[head++];
      if (cur === goalKey) { found = true; break; }
      const cx = cur % S;
      const cy = (cur - cx) / S;

      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
        const nk = ny * S + nx;
        if (visited[nk]) continue;
        if (!this.world.isWalkableForGuest(nx, ny)) continue;
        visited[nk] = 1;
        cameFrom[nk] = cur;
        queue.push(nk);
      }
    }

    if (!found) return [];

    // Reconstruct path with subtle organic sub-tile jitter so guests don't march like robots
    const path = [];
    let cur = goalKey;
    while (cur !== startKey && cur !== -1) {
      const cx = cur % S;
      const cy = (cur - cx) / S;
      path.push({
        x: cx + 0.25 + Math.random() * 0.5,
        y: cy + 0.25 + Math.random() * 0.5
      });
      cur = cameFrom[cur];
    }
    path.reverse();
    return path;
  }

  findNearestWalkable(gx, gy, maxR = 4) {
    for (let r = 0; r <= maxR; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          if (this.world.isWalkableForGuest(gx + dx, gy + dy)) {
            return { gx: gx + dx, gy: gy + dy };
          }
        }
      }
    }
    return null;
  }

  /**
   * Called after player places a new building/barrier: gently ejects any guest standing inside it!
   */
  ejectGuestsFromBlockedTiles() {
    for (const g of this.guests) {
      const gx = Math.floor(g.x);
      const gy = Math.floor(g.y);
      if (!this.world.isWalkableForGuest(gx, gy)) {
        const safe = this.findNearestWalkable(gx, gy, 5);
        if (safe) {
          g.x = safe.gx + 0.5;
          g.y = safe.gy + 0.5;
          g.path = [];
          this.pickGuestDestination(g);
        }
      }
    }
  }

  spawnGuestBatch(count, x = 2.6, y = 13.3) {
    const maxGuests = 85;
    for (let i = 0; i < count && this.guests.length < maxGuests; i++) {
      const sx = x + (Math.random() - 0.5) * 0.6;
      const sy = y + (Math.random() - 0.5) * 1.1;
      const safe = this.findNearestWalkable(Math.floor(sx), Math.floor(sy), 3);
      const gx = safe ? safe.gx + 0.3 + Math.random() * 0.4 : 2.5;
      const gy = safe ? safe.gy + 0.3 + Math.random() * 0.4 : 13.3;

      const guest = {
        x: gx,
        y: gy,
        path: [],
        state: 'entering',
        speed: 1.5 + Math.random() * 0.7,
        shirt: SHIRTS[Math.floor(Math.random() * SHIRTS.length)],
        hat: HATS[Math.floor(Math.random() * HATS.length)],
        phase: Math.random() * Math.PI * 2,
        timer: 0.3 + Math.random() * 0.8,
        scanned: false,
        bubble: null,
        bubbleTimer: 0
      };
      this.pickGuestDestination(guest);
      this.guests.push(guest);
    }
  }

  dispatchTechTruck(targetGx, targetGy) {
    const backstages = this.world.buildings.filter(b => b.type === 'backstage');
    let startX = 2.2;
    let startY = 13.4;
    if (backstages.length > 0) {
      const bs = backstages[Math.floor(Math.random() * backstages.length)];
      startX = bs.gx + bs.w * 0.5;
      startY = bs.gy + bs.h + 0.4;
    }

    if (this.techTrucks.length > 5) this.techTrucks.shift();
    this.techTrucks.push({
      x: startX,
      y: startY,
      homeX: startX,
      homeY: startY,
      tx: targetGx + 0.5,
      ty: targetGy + 0.5,
      returning: false,
      waitTimer: 0,
      speed: 4.1
    });
  }

  launchAllFireworks() {
    const ramps = this.world.buildings.filter(b => b.type === 'fireworks');
    if (ramps.length === 0) {
      const stages = this.world.buildings.filter(b => CATALOG[b.type].isStage);
      const origin = stages[0] ? { x: stages[0].gx + stages[0].w / 2, y: stages[0].gy + stages[0].h / 2 } : { x: 14, y: 12 };
      for (let i = 0; i < 4; i++) {
        this.spawnFireworkRocket(origin.x + (Math.random() - 0.5) * 4, origin.y + (Math.random() - 0.5) * 3, i * 0.18);
      }
      return;
    }
    ramps.forEach((r, idx) => {
      for (let k = 0; k < 2; k++) {
        this.spawnFireworkRocket(r.gx + 0.5, r.gy + 0.5, idx * 0.14 + k * 0.25);
      }
    });
  }

  spawnFireworkRocket(gx, gy, delay = 0) {
    const colors = [0xfacc15, 0xf472b6, 0x38bdf8, 0x4ade80, 0xfb923c, 0xc084fc, 0xef4444];
    this.rockets.push({
      gx, gy,
      z: 10,
      vz: 215 + Math.random() * 80,
      targetZ: 155 + Math.random() * 75,
      delay,
      launched: false,
      color: colors[Math.floor(Math.random() * colors.length)]
    });
  }

  spawnConfettiAt(gx, gy, count = 45) {
    this.audio.playConfetti();
    const colors = [0xfacc15, 0xef4444, 0x38bdf8, 0x4ade80, 0xec4899, 0xa855f7];
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 25 + Math.random() * 85;
      this.particles.push({
        gx, gy,
        z: 36 + Math.random() * 14,
        vx: Math.cos(ang) * spd * 0.018,
        vy: Math.sin(ang) * spd * 0.018,
        vz: 75 + Math.random() * 110,
        size: 4 + Math.random() * 4,
        color: colors[i % colors.length],
        life: 1.5 + Math.random() * 1.1,
        maxLife: 2.5
      });
    }
  }

  spawnSmokeAt(gx, gy, withFire = true) {
    this.audio.playSmoke();
    for (let i = 0; i < 18; i++) {
      this.smokePuffs.push({
        gx: gx + (Math.random() - 0.5) * 1.6,
        gy: gy + (Math.random() - 0.5) * 1.0,
        z: 20,
        vz: 48 + Math.random() * 60,
        r: 8 + Math.random() * 10,
        life: 0.9 + Math.random() * 0.65,
        maxLife: 1.5,
        flame: withFire && i < 6
      });
    }
  }

  spawnBurstAt(gx, gy, count = 18, colors = [0xfacc15, 0x38bdf8, 0x4ade80, 0xf472b6]) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 20 + Math.random() * 65;
      this.particles.push({
        gx, gy,
        z: 18,
        vx: Math.cos(ang) * spd * 0.018,
        vy: Math.sin(ang) * spd * 0.018,
        vz: 55 + Math.random() * 75,
        size: 3.5 + Math.random() * 3.5,
        color: colors[i % colors.length],
        life: 0.7 + Math.random() * 0.6,
        maxLife: 1.3
      });
    }
  }

  addFloatingText(gx, gy, text, color = 0xfde047) {
    this.floatingTexts.push({ gx, gy, z: 48, text, color, life: 1.5, maxLife: 1.5 });
  }

  pickGuestDestination(g) {
    const stages = this.world.buildings.filter(b => CATALOG[b.type].isStage && b.powered);
    const foods = this.world.buildings.filter(b => b.type === 'food' && b.powered);
    const toilets = this.world.buildings.filter(b => b.type === 'toilet');
    const ferrises = this.world.buildings.filter(b => b.type === 'ferris' && b.powered);
    const wastes = this.world.buildings.filter(b => b.type === 'waste');
    const checkpoints = this.world.buildings.filter(b => b.type === 'checkpoint');

    let goalX = null;
    let goalY = null;
    let nextState = 'roaming';

    if (!g.scanned && checkpoints.length > 0) {
      const cp = checkpoints[Math.floor(Math.random() * checkpoints.length)];
      goalX = cp.gx + Math.floor(cp.w / 2);
      goalY = cp.gy + Math.floor(cp.h / 2);
      nextState = 'entering';
    } else {
      const r = Math.random();
      if (stages.length > 0 && r < 0.56) {
        const st = stages[Math.floor(Math.random() * stages.length)];
        // ALWAYS stand BEHIND the Mojo barriers (audience side), NEVER in the security pit!
        const minAudienceY = st.barrierLineY != null ? st.barrierLineY + 1 : st.gy + st.h + 1;
        const candidates = [];
        for (let y = minAudienceY; y <= Math.min(this.world.size - 2, minAudienceY + 2); y++) {
          for (let x = Math.max(2, st.gx - 1); x <= Math.min(this.world.size - 2, st.gx + st.w); x++) {
            if (this.world.isWalkableForGuest(x, y)) candidates.push({ x, y });
          }
        }
        if (candidates.length > 0) {
          const pick = candidates[Math.floor(Math.random() * candidates.length)];
          goalX = pick.x;
          goalY = pick.y;
          nextState = 'to_stage';
          if (Math.random() < 0.22) { g.bubble = '🎵'; g.bubbleTimer = 2.4; }
        }
      } else if (foods.length > 0 && r < 0.72) {
        const fd = foods[Math.floor(Math.random() * foods.length)];
        goalX = fd.gx;
        goalY = fd.gy + fd.h;
        g.bubble = '🍦'; g.bubbleTimer = 2.4;
      } else if (ferrises.length > 0 && r < 0.84) {
        const fe = ferrises[Math.floor(Math.random() * ferrises.length)];
        goalX = fe.gx + 1;
        goalY = fe.gy + fe.h;
        g.bubble = '🎡'; g.bubbleTimer = 2.4;
      } else if (toilets.length > 0 && r < 0.92) {
        const tl = toilets[Math.floor(Math.random() * toilets.length)];
        goalX = tl.gx;
        goalY = tl.gy + tl.h;
        g.bubble = '🚽'; g.bubbleTimer = 2.2;
      } else if (wastes.length > 0 && r < 0.98) {
        const ws = wastes[Math.floor(Math.random() * wastes.length)];
        goalX = ws.gx;
        goalY = ws.gy + 1;
        nextState = 'to_waste';
      }
    }

    if (goalX === null) {
      const walkablePaths = this.world.tiles.filter(t => t.ground === 'path' && t.gx >= 3 && this.world.isWalkableForGuest(t.gx, t.gy));
      if (walkablePaths.length > 0) {
        const pt = walkablePaths[Math.floor(Math.random() * walkablePaths.length)];
        goalX = pt.gx;
        goalY = pt.gy;
      } else {
        const safe = this.findNearestWalkable(4 + Math.floor(Math.random() * 18), 4 + Math.floor(Math.random() * 18), 4);
        if (safe) { goalX = safe.gx; goalY = safe.gy; }
      }
    }

    if (goalX !== null && goalY !== null) {
      const route = this.findWalkPath(g.x, g.y, goalX, goalY);
      if (route.length > 0) {
        g.path = route;
        g.state = nextState;
        return;
      }
    }

    g.path = [];
    g.state = 'dancing';
    g.timer = 1.5 + Math.random() * 2.0;
  }

  update(dt) {
    this.time += dt;
    const targetSky = this.nightMode ? 1 : 0;
    this.skyBlend += (targetSky - this.skyBlend) * Math.min(1, dt * 2.2);

    // Animate Ferris wheel boost & gentle diesel exhaust puffs on generators
    for (const b of this.world.buildings) {
      if (b.ferrisBoost > 0) b.ferrisBoost = Math.max(0, b.ferrisBoost - dt * 0.45);
      if (b.type === 'generator' && Math.random() < dt * 1.4 && this.smokePuffs.length < 36) {
        this.smokePuffs.push({
          gx: b.gx + 0.3, gy: b.gy + 0.25, z: 33,
          vz: 18 + Math.random() * 10, r: 3.2,
          life: 0.85, maxLife: 0.85, flame: false
        });
      }
    }

    // ---- 1. FESTIVAL BUSES ON HIGHWAY ----
    const hasAttraction = this.world.buildings.some(b => CATALOG[b.type].isStage || b.type === 'ferris' || b.type === 'food' || b.type === 'checkpoint');
    this.busSpawnTimer -= dt;
    if (this.gatesOpen && this.busSpawnTimer <= 0 && this.buses.length < 2) {
      const busColors = [0xf59e0b, 0x0284c7, 0x10b981, 0xef4444];
      this.buses.push({
        x: 0.92,
        y: -3.5,
        stopY: 13.2,
        stopped: false,
        stopTimer: 2.2,
        dropped: false,
        speed: 4.3,
        color: busColors[Math.floor(Math.random() * busColors.length)]
      });
      this.busSpawnTimer = hasAttraction ? 9.5 : 15;
    }

    for (let i = this.buses.length - 1; i >= 0; i--) {
      const bus = this.buses[i];
      if (!bus.stopped && !bus.dropped && bus.y >= bus.stopY) {
        bus.stopped = true;
        bus.y = bus.stopY;
        this.spawnGuestBatch(hasAttraction ? 6 : 2, 2.5, 13.3);
        bus.dropped = true;
      } else if (bus.stopped) {
        bus.stopTimer -= dt;
        if (bus.stopTimer <= 0) bus.stopped = false;
      } else {
        bus.y += bus.speed * dt;
      }
      if (bus.y > this.world.size + 4) this.buses.splice(i, 1);
    }

    // ---- 2. TECHNICIAN TRUCKS / FORKLIFTS ----
    for (let i = this.techTrucks.length - 1; i >= 0; i--) {
      const tr = this.techTrucks[i];
      if (tr.waitTimer > 0) { tr.waitTimer -= dt; continue; }
      const destX = tr.returning ? tr.homeX : tr.tx;
      const destY = tr.returning ? tr.homeY : tr.ty;
      const dx = destX - tr.x;
      const dy = destY - tr.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.35) {
        if (!tr.returning) {
          tr.returning = true;
          tr.waitTimer = 1.3;
          this.spawnBurstAt(tr.tx, tr.ty, 10, [0xfacc15, 0xf97316, 0xffffff]);
        } else {
          this.techTrucks.splice(i, 1);
        }
      } else {
        tr.x += (dx / dist) * tr.speed * dt;
        tr.y += (dy / dist) * tr.speed * dt;
      }
    }

    // ---- 3. GUESTS FOLLOWING COLLISION-SAFE BFS ROUTES ----
    for (const g of this.guests) {
      if (g.bubbleTimer > 0) {
        g.bubbleTimer -= dt;
        if (g.bubbleTimer <= 0) g.bubble = null;
      }

      if (g.state === 'dancing' || g.path.length === 0) {
        g.timer -= dt;
        if (g.timer <= 0) this.pickGuestDestination(g);
        continue;
      }

      const wp = g.path[0];
      const dx = wp.x - g.x;
      const dy = wp.y - g.y;
      const dist = Math.hypot(dx, dy);

      if (dist < 0.14) {
        g.x = wp.x;
        g.y = wp.y;
        g.path.shift();

        // Arrived at final destination!
        if (g.path.length === 0) {
          if (g.state === 'entering') {
            g.scanned = true;
            this.spawnBurstAt(g.x, g.y, 4, [0x4ade80, 0xfacc15]);
            this.pickGuestDestination(g);
          } else if (g.state === 'to_stage') {
            g.state = 'dancing';
            g.timer = 7 + Math.random() * 9;
          } else if (g.state === 'to_waste') {
            this.spawnBurstAt(g.x, g.y, 5, [0x4ade80, 0x38bdf8]);
            g.bubble = '♻️'; g.bubbleTimer = 1.6;
            g.state = 'dancing';
            g.timer = 1.5;
          } else {
            g.state = 'dancing';
            g.timer = 1.6 + Math.random() * 2.5;
          }
        }
      } else {
        const curTile = this.world.getTile(Math.floor(g.x), Math.floor(g.y));
        const speedMult = curTile && curTile.ground === 'path' ? 1.35 : 1.0;
        const step = Math.min(dist, g.speed * speedMult * dt);
        const nx = g.x + (dx / dist) * step;
        const ny = g.y + (dy / dist) * step;

        // Hard collision check: if a building/barrier was placed onto the path, immediately replan!
        if (this.world.isWalkableForGuest(Math.floor(nx), Math.floor(ny))) {
          g.x = nx;
          g.y = ny;
        } else {
          g.path = [];
          this.pickGuestDestination(g);
        }
      }
    }

    // ---- 4. FIREWORKS ROCKETS ----
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      if (r.delay > 0) { r.delay -= dt; continue; }
      if (!r.launched) {
        r.launched = true;
        this.audio.playFireworkLaunch();
      }
      r.z += r.vz * dt;
      if (Math.random() < 0.5) {
        this.particles.push({
          gx: r.gx, gy: r.gy, z: r.z,
          vx: (Math.random() - 0.5) * 0.25,
          vy: (Math.random() - 0.5) * 0.25,
          vz: -15,
          size: 3, color: 0xfef08a, life: 0.28, maxLife: 0.28
        });
      }
      if (r.z >= r.targetZ) {
        this.audio.playFireworkBoom();
        const cols = [r.color, 0xffffff, 0xfde047];
        for (let p = 0; p < 34; p++) {
          const ang = (p / 34) * Math.PI * 2;
          const elev = (Math.random() - 0.5) * 140;
          const spd = 45 + Math.random() * 85;
          this.particles.push({
            gx: r.gx, gy: r.gy, z: r.z,
            vx: Math.cos(ang) * spd * 0.028,
            vy: Math.sin(ang) * spd * 0.028,
            vz: elev,
            size: 4.5 + Math.random() * 3,
            color: cols[p % cols.length],
            life: 1.0 + Math.random() * 0.65,
            maxLife: 1.65
          });
        }
        this.rockets.splice(i, 1);
      }
    }

    // ---- 5. PARTICLES, SMOKE & FLOATING TEXT ----
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.gx += p.vx * dt;
      p.gy += p.vy * dt;
      p.z += p.vz * dt;
      p.vz -= 160 * dt;
      if (p.z < 0) { p.z = 0; p.vx *= 0.5; p.vy *= 0.5; p.vz = 0; }
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const s = this.smokePuffs[i];
      s.z += s.vz * dt;
      s.r += 14 * dt;
      s.life -= dt;
      if (s.life <= 0) this.smokePuffs.splice(i, 1);
    }
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.z += 28 * dt;
      ft.life -= dt;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }

    // ---- 6. FESTIVAL HAPPINESS ----
    const poweredStages = this.world.buildings.filter(b => CATALOG[b.type].isStage && b.powered).length;
    const foods = this.world.buildings.filter(b => b.type === 'food' && b.powered).length;
    const toilets = this.world.buildings.filter(b => b.type === 'toilet').length;
    const wastes = this.world.buildings.filter(b => b.type === 'waste').length;
    this.happiness = Math.min(100, 74 + (poweredStages > 0 ? 14 : 0) + (foods > 0 ? 6 : 0) + (toilets > 0 ? 3 : 0) + (wastes > 0 ? 3 : 0));
  }
}
