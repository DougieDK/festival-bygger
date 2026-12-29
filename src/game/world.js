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
        if (gx === 0 || gx === 1) ground = 'highway';
        if (gx >= 2 && gx <= 4 && gy >= 12 && gy <= 14) ground = 'path';
        const pdx = gx - 23.5;
        const pdy = gy - 3.5;
        if ((pdx * pdx) / 8.5 + (pdy * pdy) / 4.0 <= 1.0) {
          ground = 'water';
        }
        this.tiles.push({
          gx, gy, ground,
          powerCable: false,
          signalCable: false,
          buildingId: null,
          powered: false,
          signaled: false,
          grassShade: ((gx * 37 + gy * 73) % 5) / 5
        });
      }
    }

    const edgeTrees = [
      [5, 0], [9, 0], [13, 0], [17, 0], [20, 1],
      [26, 8], [27, 12], [26, 17], [27, 22], [25, 25],
      [4, 26], [10, 27], [17, 26]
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
          if (t.buildingId !== null) {
            const b = this.getBuildingById(t.buildingId);
            if (b && b.type !== 'checkpoint') return false;
          }
        } else if (def.kind === 'cable') {
          return true;
        } else {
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
      ferrisBoost: 0,
      stageConfig: def.isStage ? {
        genre: typeId === 'stage_main' ? 'rock' : typeId === 'stage_tent' ? 'electro' : 'pop',
        lightTheme: typeId === 'stage_main' ? 0 : typeId === 'stage_tent' ? 3 : 1,
        screenMode: 0,
        trussHoist: typeId === 'stage_main' ? 0.35 : 1.0,
        hasSpeakers: true,
        hasLights: true,
        hasScreen: typeId !== 'stage_small',
        hasFx: true,
        soundcheckLevels: { drums: 0.85, bass: 0.8, melody: 0.85 }
      } : null
    };

    this.buildings.push(building);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const t = this.getTile(gx + dx, gy + dy);
        t.buildingId = id;
        if (typeId === 'checkpoint') t.ground = 'path';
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

    if (t.powerCable || t.signalCable) {
      t.powerCable = false;
      t.signalCable = false;
      this.recomputeNetworks();
      return { removed: true, kind: 'cable' };
    }

    if (t.ground === 'path' && !(gx >= 2 && gx <= 4 && gy >= 12 && gy <= 14)) {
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
   * Returns true if a festival guest is allowed to walk on tile (gx, gy).
   * Blocks water, highway, all solid buildings (stages, barriers, fences, tents, etc.),
   * AND the sterile security pit between a stage and its front Mojo barriers!
   */
  isWalkableForGuest(gx, gy) {
    const t = this.getTile(gx, gy);
    if (!t) return false;
    if (t.ground === 'highway' || t.ground === 'water') return false;
    if (t.pitBlocked) return false;
    if (t.buildingId !== null) {
      const b = this.getBuildingById(t.buildingId);
      // Only the walk-through entrance checkpoint archway is walkable!
      return b && b.type === 'checkpoint';
    }
    return true;
  }

  recomputeSecurityPits() {
    for (const t of this.tiles) t.pitBlocked = false;
    const barriers = this.buildings.filter(b => b.type === 'barrier');
    if (barriers.length === 0) return;

    for (const st of this.buildings) {
      if (!CATALOG[st.type].isStage) continue;
      // Find barriers positioned in front of this stage (below gy+h within 3 tiles, overlapping stage X range ±1)
      const frontBars = barriers.filter(bar =>
        bar.gx >= st.gx - 1 && bar.gx <= st.gx + st.w &&
        bar.gy >= st.gy + st.h && bar.gy <= st.gy + st.h + 3
      );
      if (frontBars.length > 0) {
        const maxBarY = Math.max(...frontBars.map(b => b.gy));
        const minBarX = Math.min(...frontBars.map(b => b.gx));
        const maxBarX = Math.max(...frontBars.map(b => b.gx));
        // Mark every tile between the stage front edge and the barrier row as sterile security pit!
        for (let py = st.gy + st.h; py <= maxBarY; py++) {
          for (let px = Math.max(st.gx, minBarX); px <= Math.min(st.gx + st.w - 1, maxBarX); px++) {
            const pt = this.getTile(px, py);
            if (pt) pt.pitBlocked = true;
          }
        }
        st.barrierLineY = maxBarY;
      } else {
        st.barrierLineY = null;
      }
    }
  }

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
        for (let dy = -2; dy < b.h + 2; dy++) {
          for (let dx = -2; dx < b.w + 2; dx++) {
            const nt = this.getTile(b.gx + dx, b.gy + dy);
            if (!nt) continue;
            if ((dx >= 0 && dx < b.w && dy >= 0 && dy < b.h) || nt.powerCable || nt.buildingId !== null) {
              enqueuePower(nt.gx, nt.gy);
            }
          }
        }
      }
    }

    while (powerQ.length > 0) {
      const cur = powerQ.shift();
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
        if (nt.powerCable || (cur.powerCable && nt.buildingId !== null)) {
          enqueuePower(nt.gx, nt.gy);
        }
      }
    }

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
      if (hasPower && !prevPowered.has(b.id)) newlyPowered.push(b);
    }

    // ---- 2. SIGNAL BFS (FOH & Powered Stages -> Blue Lydkabler -> Speakers, Screens, Light Towers & Stage FOH-Boost!) ----
    for (const b of this.buildings) {
      b.signaled = false;
      b.linkedStageId = null;
      b.hasFohSignal = false;
    }

    const isSignalNodeBuilding = (b) => {
      if (!b) return false;
      const d = CATALOG[b.type];
      return !!(d.providesSignal || d.isStage || d.needsSignal || b.type === 'light_tower');
    };

    const S = this.size;
    const visited = new Uint8Array(S * S);

    // Find connected components of signal_cable tiles and signal-capable buildings
    for (let sy = 0; sy < S; sy++) {
      for (let sx = 0; sx < S; sx++) {
        const startIdx = sy * S + sx;
        if (visited[startIdx]) continue;
        const startTile = this.tiles[startIdx];
        const startBld = startTile.buildingId !== null ? this.getBuildingById(startTile.buildingId) : null;
        if (!startTile.signalCable && !isSignalNodeBuilding(startBld)) continue;

        const compTiles = [];
        const compBuildings = new Map();
        const q = [startTile];
        visited[startIdx] = 1;

        while (q.length > 0) {
          const cur = q.shift();
          compTiles.push(cur);

          if (cur.buildingId !== null) {
            const b = this.getBuildingById(cur.buildingId);
            if (isSignalNodeBuilding(b) && !compBuildings.has(b.id)) {
              compBuildings.set(b.id, b);
              // Include all footprint tiles of this building
              for (let dy = 0; dy < b.h; dy++) {
                for (let dx = 0; dx < b.w; dx++) {
                  const ft = this.getTile(b.gx + dx, b.gy + dy);
                  if (ft && !visited[ft.gy * S + ft.gx]) {
                    visited[ft.gy * S + ft.gx] = 1;
                    q.push(ft);
                  }
                }
              }
            }
          }

          for (const [dx, dy] of dirs) {
            const nt = this.getTile(cur.gx + dx, cur.gy + dy);
            if (!nt || visited[nt.gy * S + nt.gx]) continue;
            const nb = nt.buildingId !== null ? this.getBuildingById(nt.buildingId) : null;
            const curHasBld = cur.buildingId !== null && isSignalNodeBuilding(this.getBuildingById(cur.buildingId));
            // Connect cable <-> cable, cable <-> signal building, or adjacent FOH/stage <-> signal building
            if (
              nt.signalCable ||
              (cur.signalCable && isSignalNodeBuilding(nb)) ||
              (curHasBld && nt.signalCable)
            ) {
              visited[nt.gy * S + nt.gx] = 1;
              q.push(nt);
            }
          }
        }

        // Check what powered signal sources exist inside this blue-cable component
        const poweredStages = [];
        let hasPoweredFoh = false;
        for (const b of compBuildings.values()) {
          const d = CATALOG[b.type];
          if (d.providesSignal && b.powered) hasPoweredFoh = true;
          if (d.isStage && b.powered) poweredStages.push(b);
        }

        const activeSignal = hasPoweredFoh || poweredStages.length > 0;
        if (!activeSignal) continue;

        for (const t of compTiles) {
          if (t.signalCable) t.signaled = true;
        }

        for (const b of compBuildings.values()) {
          const d = CATALOG[b.type];
          b.hasFohSignal = hasPoweredFoh;

          if (poweredStages.length > 0) {
            // Link to nearest powered stage inside this exact blue-cable network!
            const bcx = b.gx + b.w * 0.5;
            const bcy = b.gy + b.h * 0.5;
            let best = poweredStages[0], bestD = Infinity;
            for (const st of poweredStages) {
              const dist = Math.hypot((st.gx + st.w * 0.5) - bcx, (st.gy + st.h * 0.5) - bcy);
              if (dist < bestD) { bestD = dist; best = st; }
            }
            b.linkedStageId = best.id;
          }

          if (d.isStage) {
            // Stages get FOH PRO LYD-BOOST when connected to a powered FOH tower!
            b.signaled = hasPoweredFoh;
          } else if (d.providesSignal) {
            b.signaled = b.powered;
          } else if (d.needsSignal || b.type === 'light_tower') {
            b.signaled = true;
          }
        }
      }
    }

    const newlySignaled = [];
    for (const b of this.buildings) {
      const d = CATALOG[b.type];
      if (b.signaled && !prevSignaled.has(b.id) && (d.isStage || d.needsSignal)) {
        newlySignaled.push(b);
      }
    }

    // ---- 3. MOJO BARRIER CHECK & STERILE PIT EXCLUSION ----
    const barriers = this.buildings.filter(b => b.type === 'barrier');
    for (const b of this.buildings) {
      if (!CATALOG[b.type].isStage) continue;
      const cx = b.gx + b.w / 2;
      const cy = b.gy + b.h / 2;
      b.hasBarrierFront = barriers.some(bar => Math.hypot(bar.gx + 0.5 - cx, bar.gy + 0.5 - cy) <= Math.max(b.w, b.h) + 2.3);
    }
    this.recomputeSecurityPits();

    return { newlyPowered, newlySignaled };
  }

  /**
   * Two crystal-clear visual examples (mini starter festival & giant summer festival)
   * so a 6-year-old immediately sees how Generator -> Power -> Stage -> Blue Signal -> Speakers/Screens work!
   */
  loadSampleFestival(variant = 'big') {
    this.resetEmpty();

    if (variant === 'mini') {
      this.festivalName = 'Lille Hygge-Festival';
      for (let x = 2; x <= 17; x++) this.placeItem('path', x, 13, 0, true);
      for (let y = 9; y <= 17; y++) this.placeItem('path', 12, y, 0, true);
      this.placeItem('checkpoint', 5, 13, 1, true);
      const st = this.placeItem('stage_tent', 13, 6, 0, true);
      if (st.building) st.building.stageConfig.genre = 'pop';
      for (let x = 13; x <= 15; x++) this.placeItem('barrier', x, 9, 0, true);
      this.placeItem('speakers', 16, 8, 0, true);
      this.placeItem('backstage', 8, 5, 0, true);
      this.placeItem('generator', 11, 6, 0, true);
      for (let x = 5; x <= 16; x++) this.placeItem('power_cable', x, 12, 0, true);
      for (let y = 6; y <= 13; y++) this.placeItem('power_cable', 11, y, 0, true);
      for (let y = 8; y <= 12; y++) this.placeItem('power_cable', 16, y, 0, true);
      this.placeItem('power_cable', 5, 13, 0, true);
      // Blue audio cable connecting Stage -> Line-Array Speaker Tower!
      this.placeItem('signal_cable', 15, 7, 0, true);
      this.placeItem('signal_cable', 16, 7, 0, true);
      this.placeItem('waste', 10, 14, 0, true);
      this.placeItem('food', 14, 15, 0, true);
      for (let y = 12; y <= 15; y++) this.placeItem('power_cable', 14, y, 0, true);
      this.placeItem('fireworks', 17, 7, 0, true);
      this.recomputeNetworks();
      return;
    }

    // Giant showcase festival — 100% powered AND signal-wired!
    this.festivalName = 'Kæmpe Sommerfestival';
    for (let x = 2; x <= 22; x++) {
      this.placeItem('path', x, 13, 0, true);
      this.placeItem('path', x, 14, 0, true);
    }
    for (let y = 7; y <= 22; y++) {
      this.placeItem('path', 11, y, 0, true);
      this.placeItem('path', 12, y, 0, true);
    }

    this.placeItem('checkpoint', 5, 13, 1, true);
    for (let y = 5; y <= 23; y++) {
      if (y < 12 || y > 15) this.placeItem('fence', 5, y, 0, true);
    }

    const mainRes = this.placeItem('stage_main', 13, 4, 0, true);
    if (mainRes.building) {
      mainRes.building.stageConfig.trussHoist = 1.0;
      mainRes.building.stageConfig.genre = 'pop';
    }
    for (let x = 12; x <= 17; x++) this.placeItem('barrier', x, 8, 0, true);
    this.placeItem('screen', 10, 5, 0, true);
    this.placeItem('screen', 18, 5, 0, true);
    this.placeItem('speakers', 11, 10, 0, true);
    this.placeItem('speakers', 18, 10, 0, true);
    this.placeItem('light_tower', 10, 9, 0, true);
    this.placeItem('light_tower', 19, 9, 0, true);

    const tentRes = this.placeItem('stage_tent', 19, 18, 0, true);
    if (tentRes.building) {
      tentRes.building.stageConfig.genre = 'rock';
      tentRes.building.stageConfig.lightTheme = 2;
    }
    for (let x = 19; x <= 21; x++) this.placeItem('barrier', x, 21, 0, true);

    this.placeItem('backstage', 6, 3, 0, true);
    this.placeItem('generator', 9, 4, 0, true);
    this.placeItem('generator', 17, 16, 0, true);
    this.placeItem('foh', 14, 11, 0, true);

    // Complete connected POWER (yellow) network
    for (let x = 9; x <= 19; x++) this.placeItem('power_cable', x, 6, 0, true);
    for (let y = 6; y <= 14; y++) this.placeItem('power_cable', 14, y, 0, true);
    for (let x = 5; x <= 14; x++) this.placeItem('power_cable', x, 12, 0, true);
    this.placeItem('power_cable', 5, 13, 0, true);
    for (let x = 10; x <= 19; x++) this.placeItem('power_cable', x, 10, 0, true);
    for (let y = 13; y <= 19; y++) this.placeItem('power_cable', 18, y, 0, true);
    for (let x = 8; x <= 18; x++) this.placeItem('power_cable', x, 19, 0, true);
    for (let y = 16; y <= 19; y++) this.placeItem('power_cable', 13, y, 0, true);

    // Complete connected SIGNAL (blue Lydkabel) network: FOH <-> Main Stage <-> Screens <-> Line-Arrays <-> Light Towers <-> Tent Stage!
    for (let y = 6; y <= 18; y++) this.placeItem('signal_cable', 15, y, 0, true);
    for (let x = 11; x <= 18; x++) this.placeItem('signal_cable', x, 6, 0, true); // Stage <-> both side Storskærme!
    for (let x = 10; x <= 19; x++) this.placeItem('signal_cable', x, 10, 0, true); // FOH <-> both Line-Arrays & Light Towers!
    for (let x = 15; x <= 20; x++) this.placeItem('signal_cable', x, 18, 0, true); // FOH <-> Tent Stage!

    this.placeItem('ferris', 6, 18, 0, true);
    this.placeItem('food', 13, 16, 0, true);
    this.placeItem('food', 13, 18, 0, true);
    this.placeItem('toilet', 6, 9, 0, true);
    this.placeItem('waste', 10, 12, 0, true);
    this.placeItem('waste', 16, 15, 0, true);
    this.placeItem('waste', 18, 21, 0, true);
    this.placeItem('camping', 23, 10, 0, true);
    this.placeItem('camping', 23, 13, 0, true);
    this.placeItem('fireworks', 20, 5, 0, true);
    this.placeItem('fireworks', 9, 22, 0, true);

    this.recomputeNetworks();
  }

  serialize() {
    return {
      version: 2,
      name: this.festivalName,
      updatedAt: Date.now(),
      size: this.size,
      tiles: this.tiles.map(t => ({
        g: t.ground,
        p: t.powerCable ? 1 : 0,
        s: t.signalCable ? 1 : 0
      })),
      buildings: this.buildings.map(b => ({
        type: b.type, gx: b.gx, gy: b.gy, rot: b.rot,
        stageConfig: b.stageConfig ? { ...b.stageConfig, soundcheckLevels: { ...b.stageConfig.soundcheckLevels } } : null
      }))
    };
  }

  deserialize(data) {
    if (!data || !Array.isArray(data.tiles) || !Array.isArray(data.buildings)) return false;
    this.resetEmpty();
    this.festivalName = data.name || 'Min Festival';
    this.buildings = [];
    this.nextId = 1;

    const srcSize = data.size || this.size;
    for (let gy = 0; gy < Math.min(this.size, srcSize); gy++) {
      for (let gx = 0; gx < Math.min(this.size, srcSize); gx++) {
        const src = data.tiles[gy * srcSize + gx];
        const dst = this.getTile(gx, gy);
        if (!src || !dst) continue;
        dst.ground = src.g || 'grass';
        dst.powerCable = !!(src.p || src.b);
        dst.signalCable = !!(src.s || src.b);
        dst.buildingId = null;
      }
    }

    for (const sb of data.buildings) {
      if (!CATALOG[sb.type]) continue; // Skip removed items gracefully
      const res = this.placeItem(sb.type, sb.gx, sb.gy, sb.rot || 0, true);
      if (res.placed && res.building && sb.stageConfig) {
        res.building.stageConfig = {
          ...res.building.stageConfig,
          ...sb.stageConfig,
          soundcheckLevels: {
            ...res.building.stageConfig.soundcheckLevels,
            ...(sb.stageConfig.soundcheckLevels || {})
          }
        };
      }
    }
    this.recomputeNetworks();
    return true;
  }
}
