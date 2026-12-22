import { CATALOG, GRID_SIZE } from './catalog.js';

export class FestivalWorld {
  constructor() {
    this.size = GRID_SIZE;
    this.nextId = 1;
    this.tiles = [];
    this.buildings = [];
    this.festivalName = 'Min Sommerfestival';
    this.resetEmpty();
  }

  inBounds(gx, gy) {
    return gx >= 0 && gy >= 0 && gx < this.size && gy < this.size;
  }

  getTile(gx, gy) {
    if (!this.inBounds(gx, gy)) return null;
    return this.tiles[gy * this.size + gx];
  }

  resetEmpty() {
    this.nextId = 1;
    this.buildings = [];
    this.tiles = [];
    for (let gy = 0; gy < this.size; gy++) {
      for (let gx = 0; gx < this.size; gx++) {
        let ground = 'grass';
        // Arrival highway along left edge (gx = 0..1)
        if (gx === 0 || gx === 1) ground = 'highway';
        // Welcoming arrival drop-off path at gx = 2..4, gy = 13..15
        if (gx >= 2 && gx <= 4 && gy >= 13 && gy <= 15) ground = 'path';
        // Scenic Danish summer pond in back-right corner
        const pdx = gx - 25.5;
        const pdy = gy - 3.5;
        if ((pdx * pdx) / 9 + (pdy * pdy) / 4.2 <= 1.0) {
          ground = 'water';
        }
        this.tiles.push({
          gx, gy, ground,
          powerCable: false,
          signalCable: false,
          cableBridge: false,
          buildingId: null,
          powered: false,
          signaled: false,
          grassShade: ((gx * 37 + gy * 73) % 5) / 5
        });
      }
    }

    // Add a handful of scenic edge trees along the far top/right border (can be bulldozed!)
    const edgeTrees = [
      [5, 0], [8, 0], [12, 0], [16, 0], [19, 0], [21, 1],
      [28, 8], [29, 11], [28, 16], [29, 20], [27, 26], [29, 28],
      [4, 28], [10, 29], [18, 28]
    ];
    for (const [tx, ty] of edgeTrees) {
      this.placeItem('tree', tx, ty, 0, true);
    }
    this.recomputeNetworks();
  }

  getFootprint(typeId, rot = 0) {
    const def = CATALOG[typeId];
    if (!def) return { w: 1, h: 1 };
    if (def.rotatable && (rot % 2 === 1)) {
      return { w: def.h, h: def.w };
    }
    return { w: def.w, h: def.h };
  }

  canPlace(typeId, gx, gy, rot = 0) {
    const def = CATALOG[typeId];
    if (!def) return false;
    const { w, h } = this.getFootprint(typeId, rot);

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const t = this.getTile(gx + dx, gy + dy);
        if (!t) return false;
        if (t.ground === 'highway' || t.ground === 'water') return false;

        if (def.kind === 'tile') {
          // Path can be placed under cables/bridges, or empty grass (not under solid buildings except checkpoints/chutes)
          if (t.buildingId !== null) {
            const b = this.getBuildingById(t.buildingId);
            if (b && b.type !== 'checkpoint' && b.type !== 'chute') return false;
          }
        } else if (def.kind === 'cable') {
          // Cables can go on grass, paths, or under buildings!
          return true;
        } else {
          // Building cannot overlap another building
          if (t.buildingId !== null) return false;
        }
      }
    }
    return true;
  }

  placeItem(typeId, gx, gy, rot = 0, silent = false) {
    const def = CATALOG[typeId];
    if (!def || !this.canPlace(typeId, gx, gy, rot)) return { placed: false };

    if (def.kind === 'tile') {
      const t = this.getTile(gx, gy);
      if (t.ground === def.tileType) return { placed: false };
      t.ground = def.tileType;
      return { placed: true, kind: 'tile', gx, gy };
    }

    if (def.kind === 'cable') {
      const t = this.getTile(gx, gy);
      let changed = false;
      if (def.cableType === 'power' && !t.powerCable) { t.powerCable = true; changed = true; }
      if (def.cableType === 'signal' && !t.signalCable) { t.signalCable = true; changed = true; }
      if (def.cableType === 'bridge' && (!t.cableBridge || !t.powerCable || !t.signalCable)) {
        t.cableBridge = true;
        t.powerCable = true;
        t.signalCable = true;
        changed = true;
      }
      if (!changed) return { placed: false };
      const net = this.recomputeNetworks();
      return { placed: true, kind: 'cable', gx, gy, ...net };
    }

    const { w, h } = this.getFootprint(typeId, rot);
    const id = this.nextId++;
    const building = {
      id,
      type: typeId,
      gx, gy, w, h, rot: rot % 4,
      powered: !def.needsPower,
      signaled: false,
      hasBarrierFront: false,
      animPhase: Math.random() * Math.PI * 2,
      craneAngle: 0,
      ferrisBoost: 0,
      stageConfig: def.isStage ? {
        genre: typeId === 'stage_main' ? 'rock' : typeId === 'stage_tent' ? 'electro' : 'pop',
        lightTheme: typeId === 'stage_main' ? 0 : typeId === 'stage_tent' ? 3 : 1,
        screenMode: 0,
        trussHoist: typeId === 'stage_main' ? 0.25 : 1.0,
        hasSpeakers: true,
        hasLights: true,
        hasScreen: typeId !== 'stage_small',
        hasFx: true,
        soundchecked: false,
        soundcheckLevels: { drums: 0.72, bass: 0.72, melody: 0.72 }
      } : null
    };

    this.buildings.push(building);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const t = this.getTile(gx + dx, gy + dy);
        t.buildingId = id;
        // Checkpoints & chutes auto-pave gravel underneath for tidy visuals
        if (typeId === 'checkpoint' || typeId === 'chute') {
          t.ground = 'path';
        }
      }
    }

    const net = this.recomputeNetworks();
    return { placed: true, kind: 'building', building, silent, ...net };
  }

  bulldoze(gx, gy) {
    const t = this.getTile(gx, gy);
    if (!t || t.ground === 'highway' || t.ground === 'water') return { removed: false };

    if (t.buildingId !== null) {
      const b = this.getBuildingById(t.buildingId);
      if (b) {
        for (let dy = 0; dy < b.h; dy++) {
          for (let dx = 0; dx < b.w; dx++) {
            const bt = this.getTile(b.gx + dx, b.gy + dy);
            if (bt) bt.buildingId = null;
          }
        }
        this.buildings = this.buildings.filter(x => x.id !== b.id);
        this.recomputeNetworks();
        return { removed: true, kind: 'building', building: b };
      }
    }

    if (t.cableBridge || t.powerCable || t.signalCable) {
      t.cableBridge = false;
      t.powerCable = false;
      t.signalCable = false;
      this.recomputeNetworks();
      return { removed: true, kind: 'cable' };
    }

    if (t.ground === 'path' && !(gx >= 2 && gx <= 4 && gy >= 13 && gy <= 15)) {
      t.ground = 'grass';
      return { removed: true, kind: 'tile' };
    }

    return { removed: false };
  }

  getBuildingById(id) {
    return this.buildings.find(b => b.id === id) || null;
  }

  getBuildingAt(gx, gy) {
    const t = this.getTile(gx, gy);
    if (!t || t.buildingId === null) return null;
    return this.getBuildingById(t.buildingId);
  }

  /**
   * SimCity-style BFS power and audio/light signal propagation!
   */
  recomputeNetworks() {
    const prevPowered = new Set(this.buildings.filter(b => b.powered).map(b => b.id));
    const prevSignaled = new Set(this.buildings.filter(b => b.signaled).map(b => b.id));

    for (const t of this.tiles) {
      t.powered = false;
      t.signaled = false;
    }

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    // ---- 1. POWER BFS ----
    const powerQ = [];
    const enqueuePower = (gx, gy) => {
      const t = this.getTile(gx, gy);
      if (!t || t.powered) return;
      t.powered = true;
      powerQ.push(t);
    };

    for (const b of this.buildings) {
      const def = CATALOG[b.type];
      if (def.providesPower) {
        // Generator energizes its own tiles + immediate 2-tile radius directly!
        for (let dy = -2; dy < b.h + 2; dy++) {
          for (let dx = -2; dx < b.w + 2; dx++) {
            const nt = this.getTile(b.gx + dx, b.gy + dy);
            if (!nt) continue;
            if (dx >= 0 && dx < b.w && dy >= 0 && dy < b.h) {
              enqueuePower(nt.gx, nt.gy);
            } else if (nt.powerCable || nt.cableBridge || nt.buildingId !== null) {
              enqueuePower(nt.gx, nt.gy);
            }
          }
        }
      }
    }

    while (powerQ.length > 0) {
      const cur = powerQ.shift();
      // If inside a building, energize the entire building footprint so power passes cleanly through
      if (cur.buildingId !== null) {
        const b = this.getBuildingById(cur.buildingId);
        if (b) {
          for (let dy = 0; dy < b.h; dy++) {
            for (let dx = 0; dx < b.w; dx++) {
              enqueuePower(b.gx + dx, b.gy + dy);
            }
          }
        }
      }

      for (const [dx, dy] of dirs) {
        const nt = this.getTile(cur.gx + dx, cur.gy + dy);
        if (!nt || nt.powered) continue;
        // Power conducts along cables, bridges, and from a cable into an adjacent building
        if (nt.powerCable || nt.cableBridge) {
          enqueuePower(nt.gx, nt.gy);
        } else if ((cur.powerCable || cur.cableBridge) && nt.buildingId !== null) {
          enqueuePower(nt.gx, nt.gy);
        }
      }
    }

    // Update building powered status
    const newlyPowered = [];
    for (const b of this.buildings) {
      const def = CATALOG[b.type];
      if (!def.needsPower) {
        b.powered = true;
        continue;
      }
      let hasPower = false;
      for (let dy = 0; dy < b.h && !hasPower; dy++) {
        for (let dx = 0; dx < b.w && !hasPower; dx++) {
          const t = this.getTile(b.gx + dx, b.gy + dy);
          if (t && t.powered) hasPower = true;
        }
      }
      b.powered = hasPower;
      if (hasPower && !prevPowered.has(b.id)) {
        newlyPowered.push(b);
      }
    }

    // ---- 2. SIGNAL BFS (from powered FOH towers) ----
    const sigQ = [];
    const enqueueSig = (gx, gy) => {
      const t = this.getTile(gx, gy);
      if (!t || t.signaled) return;
      t.signaled = true;
      sigQ.push(t);
    };

    for (const b of this.buildings) {
      const def = CATALOG[b.type];
      if (def.providesSignal && b.powered) {
        for (let dy = -1; dy < b.h + 1; dy++) {
          for (let dx = -1; dx < b.w + 1; dx++) {
            const nt = this.getTile(b.gx + dx, b.gy + dy);
            if (!nt) continue;
            if ((dx >= 0 && dx < b.w && dy >= 0 && dy < b.h) || nt.signalCable || nt.cableBridge) {
              enqueueSig(nt.gx, nt.gy);
            }
          }
        }
      }
    }

    while (sigQ.length > 0) {
      const cur = sigQ.shift();
      if (cur.buildingId !== null) {
        const b = this.getBuildingById(cur.buildingId);
        if (b) {
          for (let dy = 0; dy < b.h; dy++) {
            for (let dx = 0; dx < b.w; dx++) {
              enqueueSig(b.gx + dx, b.gy + dy);
            }
          }
        }
      }
      for (const [dx, dy] of dirs) {
        const nt = this.getTile(cur.gx + dx, cur.gy + dy);
        if (!nt || nt.signaled) continue;
        if (nt.signalCable || nt.cableBridge) {
          enqueueSig(nt.gx, nt.gy);
        } else if ((cur.signalCable || cur.cableBridge) && nt.buildingId !== null) {
          enqueueSig(nt.gx, nt.gy);
        }
      }
    }

    const newlySignaled = [];
    for (const b of this.buildings) {
      let hasSig = false;
      for (let dy = 0; dy < b.h && !hasSig; dy++) {
        for (let dx = 0; dx < b.w && !hasSig; dx++) {
          const t = this.getTile(b.gx + dx, b.gy + dy);
          if (t && t.signaled) hasSig = true;
        }
      }
      b.signaled = hasSig;
      if (hasSig && !prevSignaled.has(b.id) && CATALOG[b.type].isStage) {
        newlySignaled.push(b);
      }
    }

    // ---- 3. CHECK MOJO BARRIERS NEAR STAGES ----
    const barriers = this.buildings.filter(b => b.type === 'barrier');
    for (const b of this.buildings) {
      if (!CATALOG[b.type].isStage) continue;
      const cx = b.gx + b.w / 2;
      const cy = b.gy + b.h / 2;
      b.hasBarrierFront = barriers.some(bar => Math.hypot(bar.gx + 0.5 - cx, bar.gy + 0.5 - cy) <= Math.max(b.w, b.h) + 2.2);
    }

    return { newlyPowered, newlySignaled };
  }

  /**
   * One-click pre-built showcase Danish Summer Festival so father & son can also explore & customize right away!
   */
  loadSampleFestival() {
    this.resetEmpty();
    this.festivalName = 'Kæmpe Sommerfestival';

    // Main gravel boulevard & plaza paths
    for (let x = 2; x <= 23; x++) this.placeItem('path', x, 14, 0, true);
    for (let x = 2; x <= 23; x++) this.placeItem('path', x, 15, 0, true);
    for (let y = 7; y <= 23; y++) {
      this.placeItem('path', 12, y, 0, true);
      this.placeItem('path', 13, y, 0, true);
    }

    // Entrance Checkpoint & Crowd Chutes (Sluser)
    this.placeItem('checkpoint', 5, 14, 1, true);
    for (let x = 7; x <= 10; x++) {
      this.placeItem('chute', x, 13, 0, true);
      this.placeItem('chute', x, 16, 0, true);
    }

    // Perimeter fence along front-left arrival border
    for (let y = 5; y <= 24; y++) {
      if (y < 13 || y > 16) this.placeItem('fence', 5, y, 0, true);
    }

    // Main Arena Stage (top center) + Mojo Barriers + Side Screens + Delay Speakers
    const mainRes = this.placeItem('stage_main', 14, 4, 0, true);
    if (mainRes.building) {
      mainRes.building.stageConfig.trussHoist = 1.0;
      mainRes.building.stageConfig.genre = 'pop';
      mainRes.building.stageConfig.soundchecked = true;
    }
    for (let x = 13; x <= 18; x++) this.placeItem('barrier', x, 8, 0, true);
    this.placeItem('screen', 11, 5, 0, true);
    this.placeItem('screen', 19, 5, 0, true);
    this.placeItem('speakers', 12, 10, 0, true);
    this.placeItem('speakers', 19, 10, 0, true);
    this.placeItem('light_tower', 11, 9, 0, true);
    this.placeItem('light_tower', 20, 9, 0, true);

    // Second Tent Stage (bottom right) — Rock!
    const tentRes = this.placeItem('stage_tent', 20, 19, 0, true);
    if (tentRes.building) {
      tentRes.building.stageConfig.genre = 'rock';
      tentRes.building.stageConfig.lightTheme = 2;
      tentRes.building.stageConfig.soundchecked = true;
    }
    for (let x = 20; x <= 22; x++) this.placeItem('barrier', x, 22, 0, true);

    // Backstage + Power Generators + Crane
    this.placeItem('backstage', 7, 3, 0, true);
    this.placeItem('generator', 10, 4, 0, true);
    this.placeItem('generator', 18, 17, 0, true);
    this.placeItem('crane', 7, 6, 0, true);

    // FOH Sound & Light Tower in center
    this.placeItem('foh', 15, 12, 0, true);

    // Power & Signal cables (including cable bridges over the gravel paths!)
    for (let x = 10; x <= 20; x++) this.placeItem('power_cable', x, 6, 0, true);
    for (let y = 6; y <= 14; y++) {
      this.placeItem(y === 14 ? 'cable_bridge' : 'power_cable', 15, y, 0, true);
      this.placeItem(y === 14 ? 'cable_bridge' : 'signal_cable', 16, y, 0, true);
    }
    for (let x = 5; x <= 15; x++) this.placeItem('power_cable', x, 13, 0, true);
    this.placeItem('cable_bridge', 5, 14, 0, true);
    for (let x = 11; x <= 20; x++) this.placeItem('power_cable', x, 10, 0, true);
    for (let y = 14; y <= 20; y++) {
      this.placeItem(y === 14 || y === 15 ? 'cable_bridge' : 'power_cable', 19, y, 0, true);
    }
    for (let x = 15; x <= 21; x++) this.placeItem('signal_cable', x, 19, 0, true);
    for (let x = 9; x <= 19; x++) this.placeItem(x === 12 || x === 13 ? 'cable_bridge' : 'power_cable', x, 20, 0, true);
    for (let y = 17; y <= 20; y++) this.placeItem('power_cable', 14, y, 0, true);

    // Ferris Wheel, Food, Toilets, Waste & Pant, Camping, Fireworks!
    this.placeItem('ferris', 7, 19, 0, true);
    this.placeItem('food', 14, 17, 0, true);
    this.placeItem('food', 14, 19, 0, true);
    this.placeItem('toilet', 7, 10, 0, true);
    this.placeItem('waste', 11, 13, 0, true);
    this.placeItem('waste', 17, 16, 0, true);
    this.placeItem('waste', 19, 22, 0, true);
    this.placeItem('camping', 24, 10, 0, true);
    this.placeItem('camping', 24, 13, 0, true);
    this.placeItem('fireworks', 21, 5, 0, true);
    this.placeItem('fireworks', 10, 23, 0, true);

    this.recomputeNetworks();
  }

  serialize() {
    return {
      version: 1,
      name: this.festivalName,
      updatedAt: Date.now(),
      size: this.size,
      tiles: this.tiles.map(t => ({
        g: t.ground,
        p: t.powerCable ? 1 : 0,
        s: t.signalCable ? 1 : 0,
        b: t.cableBridge ? 1 : 0
      })),
      buildings: this.buildings.map(b => ({
        type: b.type, gx: b.gx, gy: b.gy, rot: b.rot,
        stageConfig: b.stageConfig ? { ...b.stageConfig } : null
      }))
    };
  }

  deserialize(data) {
    if (!data || !Array.isArray(data.tiles) || !Array.isArray(data.buildings)) return false;
    this.resetEmpty();
    this.festivalName = data.name || 'Min Festival';
    this.buildings = [];
    this.nextId = 1;

    for (let i = 0; i < this.tiles.length && i < data.tiles.length; i++) {
      const src = data.tiles[i];
      const dst = this.tiles[i];
      dst.ground = src.g || 'grass';
      dst.powerCable = !!src.p;
      dst.signalCable = !!src.s;
      dst.cableBridge = !!src.b;
      dst.buildingId = null;
    }

    for (const sb of data.buildings) {
      const res = this.placeItem(sb.type, sb.gx, sb.gy, sb.rot || 0, true);
      if (res.placed && res.building && sb.stageConfig) {
        res.building.stageConfig = { ...res.building.stageConfig, ...sb.stageConfig };
      }
    }
    this.recomputeNetworks();
    return true;
  }
}
