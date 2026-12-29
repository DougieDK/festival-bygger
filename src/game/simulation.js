import { CATALOG } from './catalog.js';

const SHIRTS = [0xef4444, 0x38bdf8, 0xfacc15, 0x4ade80, 0xec4899, 0xfb923c, 0xa855f7, 0x2dd4bf];
const HATS = [0xfde047, 0xffffff, 0xfb7185, 0x34d399, 0x60a5fa, null, null];

export class FestivalSimulation {
  constructor(world, audio) {
    this.world = world;
    this.audio = audio;

    this.time = 0;
    this.nightMode = false;
    this.skyBlend = 0; // 0 = sunny Danish summer, 1 = festival twilight
    this.gatesOpen = true;

    this.buses = [];
    this.busSpawnTimer = 1.5;

    this.techTrucks = [];
    this.sweepers = [];
    this.guests = [];
    this.litter = [];
    this.particles = [];
    this.smokePuffs = [];
    this.rockets = [];
    this.floatingTexts = [];

    this.happiness = 95;
    this.cleanliness = 100;
  }

  resetEntities() {
    this.buses = [];
    this.techTrucks = [];
    this.sweepers = [];
    this.guests = [];
    this.litter = [];
    this.particles = [];
    this.smokePuffs = [];
    this.rockets = [];
    this.floatingTexts = [];
    this.busSpawnTimer = 1.0;
  }

  spawnGuestBatch(count, x = 2.6, y = 14.3) {
    const maxGuests = 95;
    for (let i = 0; i < count && this.guests.length < maxGuests; i++) {
      this.guests.push({
        x: x + (Math.random() - 0.5) * 0.9,
        y: y + (Math.random() - 0.5) * 1.4,
        tx: x + 2.5,
        ty: y,
        state: 'entering', // entering -> roaming -> dancing
        speed: 1.5 + Math.random() * 0.75,
        shirt: SHIRTS[Math.floor(Math.random() * SHIRTS.length)],
        hat: HATS[Math.floor(Math.random() * HATS.length)],
        phase: Math.random() * Math.PI * 2,
        timer: 0.4 + Math.random() * 1.2,
        scanned: false,
        bubble: null,
        bubbleTimer: 0,
        targetBuildingId: null
      });
    }
  }

  dispatchTechTruck(targetGx, targetGy) {
    // Spawn from nearest backstage or from arrival highway!
    const backstages = this.world.buildings.filter(b => b.type === 'backstage');
    let startX = 1.6;
    let startY = 14.4;
    if (backstages.length > 0) {
      const bs = backstages[Math.floor(Math.random() * backstages.length)];
      startX = bs.gx + bs.w * 0.5;
      startY = bs.gy + bs.h + 0.3;
    }

    if (this.techTrucks.length > 6) this.techTrucks.shift();
    this.techTrucks.push({
      x: startX,
      y: startY,
      homeX: startX,
      homeY: startY,
      tx: targetGx + 0.5,
      ty: targetGy + 0.5,
      returning: false,
      waitTimer: 0,
      speed: 4.2,
      kind: Math.random() < 0.5 ? 'forklift' : 'truck'
    });
  }

  dispatchSweeper() {
    this.audio.playTruckHorn();
    this.audio.playVoice('sweeper');
    if (this.sweepers.length >= 2) return;
    this.sweepers.push({
      x: 2.2,
      y: 14.4,
      tx: 10,
      ty: 14,
      speed: 3.6,
      life: 24,
      brushAngle: 0
    });
    this.addFloatingText(4, 14, '🧹 Fejebil på vej!', 0x4ade80);
  }

  launchAllFireworks() {
    const ramps = this.world.buildings.filter(b => b.type === 'fireworks');
    if (ramps.length === 0) {
      // Launch celebratory sky fireworks over center stage or center meadow anyway!
      const stages = this.world.buildings.filter(b => CATALOG[b.type].isStage);
      const origin = stages[0] ? { x: stages[0].gx + stages[0].w / 2, y: stages[0].gy + stages[0].h / 2 } : { x: 15, y: 12 };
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
      vz: 210 + Math.random() * 85,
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

    // First stop: pass through a checkpoint if not yet scanned!
    if (!g.scanned && checkpoints.length > 0) {
      const cp = checkpoints[Math.floor(Math.random() * checkpoints.length)];
      g.tx = cp.gx + cp.w * 0.5;
      g.ty = cp.gy + cp.h * 0.5;
      g.targetBuildingId = cp.id;
      g.state = 'entering';
      return;
    }

    const r = Math.random();
    if (stages.length > 0 && r < 0.58) {
      const st = stages[Math.floor(Math.random() * stages.length)];
      // Stand in front of stage (y + h + 0.8..2.6)
      g.tx = Math.max(2.5, Math.min(28, st.gx + Math.random() * (st.w + 1.4) - 0.7));
      g.ty = Math.max(2.5, Math.min(28, st.gy + st.h + 0.7 + Math.random() * 2.2));
      g.targetBuildingId = st.id;
      g.state = 'to_stage';
      if (Math.random() < 0.25) { g.bubble = '🎵'; g.bubbleTimer = 2.6; }
      return;
    }
    if (foods.length > 0 && r < 0.74) {
      const fd = foods[Math.floor(Math.random() * foods.length)];
      g.tx = fd.gx + fd.w * 0.5 + (Math.random() - 0.5) * 1.2;
      g.ty = fd.gy + fd.h + 0.5;
      g.targetBuildingId = fd.id;
      g.state = 'roaming';
      g.bubble = '🍦'; g.bubbleTimer = 2.6;
      return;
    }
    if (ferrises.length > 0 && r < 0.86) {
      const fe = ferrises[Math.floor(Math.random() * ferrises.length)];
      g.tx = fe.gx + fe.w * 0.5 + (Math.random() - 0.5) * 1.5;
      g.ty = fe.gy + fe.h + 0.6;
      g.targetBuildingId = fe.id;
      g.state = 'roaming';
      g.bubble = '🎡'; g.bubbleTimer = 2.6;
      return;
    }
    if (toilets.length > 0 && r < 0.94) {
      const tl = toilets[Math.floor(Math.random() * toilets.length)];
      g.tx = tl.gx + tl.w * 0.5;
      g.ty = tl.gy + tl.h + 0.5;
      g.targetBuildingId = tl.id;
      g.state = 'roaming';
      g.bubble = '🚽'; g.bubbleTimer = 2.4;
      return;
    }
    if (wastes.length > 0 && r < 0.98) {
      const ws = wastes[Math.floor(Math.random() * wastes.length)];
      g.tx = ws.gx + 0.5 + (Math.random() - 0.5) * 0.6;
      g.ty = ws.gy + 1.1;
      g.targetBuildingId = ws.id;
      g.state = 'roaming';
      return;
    }

    // Wander along paths or around center meadow
    const paths = this.world.tiles.filter(t => t.ground === 'path' && t.gx >= 3);
    if (paths.length > 0) {
      const pt = paths[Math.floor(Math.random() * paths.length)];
      g.tx = pt.gx + 0.5;
      g.ty = pt.gy + 0.5;
    } else {
      g.tx = 5 + Math.random() * 18;
      g.ty = 5 + Math.random() * 18;
    }
    g.state = 'roaming';
  }

  update(dt) {
    this.time += dt;
    const targetSky = this.nightMode ? 1 : 0;
    this.skyBlend += (targetSky - this.skyBlend) * Math.min(1, dt * 2.2);

    // Animate Ferris wheel boost decay & subtle diesel exhaust puffs on generators
    for (const b of this.world.buildings) {
      if (b.ferrisBoost > 0) b.ferrisBoost = Math.max(0, b.ferrisBoost - dt * 0.45);
      if (b.type === 'generator' && Math.random() < dt * 1.4 && this.smokePuffs.length < 40) {
        this.smokePuffs.push({
          gx: b.gx + 0.3, gy: b.gy + 0.25, z: 32,
          vz: 18 + Math.random() * 10, r: 3.5,
          life: 0.9, maxLife: 0.9, flame: false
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
        speed: 4.4,
        color: busColors[Math.floor(Math.random() * busColors.length)]
      });
      this.busSpawnTimer = hasAttraction ? 9.5 : 15;
    }

    for (let i = this.buses.length - 1; i >= 0; i--) {
      const bus = this.buses[i];
      if (!bus.stopped && !bus.dropped && bus.y >= bus.stopY) {
        bus.stopped = true;
        bus.y = bus.stopY;
        const dropCount = hasAttraction ? 6 : 2;
        this.spawnGuestBatch(dropCount, 2.5, 13.3);
        bus.dropped = true;
      } else if (bus.stopped) {
        bus.stopTimer -= dt;
        if (bus.stopTimer <= 0) bus.stopped = false;
      } else {
        bus.y += bus.speed * dt;
      }
      if (bus.y > this.world.size + 4) {
        this.buses.splice(i, 1);
      }
    }

    // ---- 2. TECHNICIAN TRUCKS / FORKLIFTS ----
    for (let i = this.techTrucks.length - 1; i >= 0; i--) {
      const tr = this.techTrucks[i];
      if (tr.waitTimer > 0) {
        tr.waitTimer -= dt;
        continue;
      }
      const destX = tr.returning ? tr.homeX : tr.tx;
      const destY = tr.returning ? tr.homeY : tr.ty;
      const dx = destX - tr.x;
      const dy = destY - tr.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.35) {
        if (!tr.returning) {
          tr.returning = true;
          tr.waitTimer = 1.4;
          this.spawnBurstAt(tr.tx, tr.ty, 10, [0xfacc15, 0xf97316, 0xffffff]);
        } else {
          this.techTrucks.splice(i, 1);
        }
      } else {
        tr.x += (dx / dist) * tr.speed * dt;
        tr.y += (dy / dist) * tr.speed * dt;
      }
    }

    // ---- 3. STREET SWEEPER ----
    for (let i = this.sweepers.length - 1; i >= 0; i--) {
      const sw = this.sweepers[i];
      sw.life -= dt;
      sw.brushAngle += dt * 16;

      if (this.litter.length > 0) {
        // Target nearest litter!
        let nearest = this.litter[0];
        let bestD = Infinity;
        for (const l of this.litter) {
          const d = Math.hypot(l.x - sw.x, l.y - sw.y);
          if (d < bestD) { bestD = d; nearest = l; }
        }
        sw.tx = nearest.x;
        sw.ty = nearest.y;
      } else {
        sw.tx = 2.0;
        sw.ty = 14.4;
      }

      const dx = sw.tx - sw.x;
      const dy = sw.ty - sw.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.2) {
        sw.x += (dx / dist) * sw.speed * dt;
        sw.y += (dy / dist) * sw.speed * dt;
      }

      // Sweep nearby litter
      for (let li = this.litter.length - 1; li >= 0; li--) {
        if (Math.hypot(this.litter[li].x - sw.x, this.litter[li].y - sw.y) < 1.1) {
          this.spawnBurstAt(this.litter[li].x, this.litter[li].y, 6, [0x4ade80, 0x38bdf8]);
          this.litter.splice(li, 1);
        }
      }

      if (sw.life <= 0 || (this.litter.length === 0 && Math.hypot(sw.x - 2.0, sw.y - 14.4) < 0.7)) {
        this.sweepers.splice(i, 1);
      }
    }

    // ---- 4. GUESTS AI & LITTER ----
    const wastes = this.world.buildings.filter(b => b.type === 'waste');
    const foods = this.world.buildings.filter(b => b.type === 'food' && b.powered);
    const toilets = this.world.buildings.filter(b => b.type === 'toilet');

    for (const g of this.guests) {
      if (g.bubbleTimer > 0) {
        g.bubbleTimer -= dt;
        if (g.bubbleTimer <= 0) g.bubble = null;
      }

      if (g.state === 'dancing') {
        g.timer -= dt;
        if (g.timer <= 0) {
          this.pickGuestDestination(g);
        }
        continue;
      }

      const dx = g.tx - g.x;
      const dy = g.ty - g.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.35) {
        if (g.state === 'entering') {
          g.scanned = true;
          this.spawnBurstAt(g.x, g.y, 4, [0x4ade80, 0xfacc15]);
          this.pickGuestDestination(g);
        } else if (g.state === 'to_stage') {
          g.state = 'dancing';
          g.timer = 6 + Math.random() * 8;
        } else {
          // Occasional friendly thought bubble or litter if no waste station nearby
          const nearWaste = wastes.some(w => Math.hypot(w.gx + 0.5 - g.x, w.gy + 0.5 - g.y) <= 7.0);
          if (!nearWaste && this.litter.length < 22 && Math.random() < 0.22) {
            this.litter.push({
              x: g.x, y: g.y,
              color: [0xef4444, 0x38bdf8, 0xfacc15, 0xffffff][Math.floor(Math.random() * 4)]
            });
            g.bubble = '♻️'; g.bubbleTimer = 2.5;
          } else if (foods.length === 0 && Math.random() < 0.14) {
            g.bubble = '🍦'; g.bubbleTimer = 2.4;
          } else if (toilets.length === 0 && Math.random() < 0.12) {
            g.bubble = '🚽'; g.bubbleTimer = 2.4;
          }
          g.timer = 1.2 + Math.random() * 2.2;
          g.state = 'dancing';
        }
      } else {
        const curTile = this.world.getTile(Math.floor(g.x), Math.floor(g.y));
        const speedMult = curTile && curTile.ground === 'path' ? 1.35 : 1.0;
        g.x += (dx / dist) * g.speed * speedMult * dt;
        g.y += (dy / dist) * g.speed * speedMult * dt;
      }
    }

    // Auto-clean litter if user places a waste station right near it!
    for (let li = this.litter.length - 1; li >= 0; li--) {
      const l = this.litter[li];
      if (wastes.some(w => Math.hypot(w.gx + 0.5 - l.x, w.gy + 0.5 - l.y) <= 4.2)) {
        this.spawnBurstAt(l.x, l.y, 5, [0x4ade80]);
        this.litter.splice(li, 1);
      }
    }

    // ---- 5. FIREWORKS ROCKETS ----
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      if (r.delay > 0) {
        r.delay -= dt;
        continue;
      }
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

    // ---- 6. PARTICLES, SMOKE & FLOATING TEXT ----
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

    // ---- 7. FESTIVAL HAPPINESS & CLEANLINESS METERS ----
    this.cleanliness = Math.max(35, Math.round(100 - this.litter.length * 3.5));
    const poweredStages = this.world.buildings.filter(b => CATALOG[b.type].isStage && b.powered).length;
    const bonus = (poweredStages > 0 ? 15 : 0) + (foods.length > 0 ? 8 : 0) + (toilets.length > 0 ? 5 : 0);
    this.happiness = Math.min(100, Math.round(68 + bonus + (this.cleanliness - 70) * 0.25));
  }
}
