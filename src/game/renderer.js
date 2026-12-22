import * as PIXI from '../vendor/pixi.min.mjs';
import { CATALOG, LIGHT_THEMES } from './catalog.js';

export const TILE_W = 64;
export const TILE_H = 32;

function lerp(a, b, t) { return a + (b - a) * t; }
function lerpHex(c1, c2, t) {
  const r = Math.round(lerp((c1 >> 16) & 255, (c2 >> 16) & 255, t));
  const g = Math.round(lerp((c1 >> 8) & 255, (c2 >> 8) & 255, t));
  const b = Math.round(lerp(c1 & 255, c2 & 255, t));
  return (r << 16) | (g << 8) | b;
}

export class IsometricRenderer {
  constructor(mountEl, world, sim, audio) {
    this.mountEl = mountEl;
    this.world = world;
    this.sim = sim;
    this.audio = audio;

    this.app = null;
    this.cam = { x: 0, y: 120, zoom: 0.92 };
    this.hoverTile = null;
    this.previewLine = [];
    this.activeTool = 'select';
    this.activeRot = 0;
    this.selectedBuildingId = null;

    // Pooled PIXI Text labels (floating texts, status badges, guest bubbles)
    this.labelPool = [];
    this.usedLabels = 0;
  }

  async init() {
    this.app = new PIXI.Application();
    await this.app.init({
      resizeTo: this.mountEl,
      background: 0x3b82c4,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true
    });
    this.mountEl.innerHTML = '';
    this.mountEl.appendChild(this.app.canvas);

    this.root = new PIXI.Container();
    this.app.stage.addChild(this.root);

    this.groundGfx = new PIXI.Graphics();
    this.cableGfx = new PIXI.Graphics();
    this.previewGfx = new PIXI.Graphics();
    this.worldGfx = new PIXI.Graphics();
    this.lightGfx = new PIXI.Graphics();
    this.lightGfx.blendMode = 'add';
    this.fxGfx = new PIXI.Graphics();
    this.labelLayer = new PIXI.Container();

    this.root.addChild(
      this.groundGfx,
      this.cableGfx,
      this.previewGfx,
      this.worldGfx,
      this.lightGfx,
      this.fxGfx,
      this.labelLayer
    );

    this.centerCamera();
  }

  centerCamera() {
    const w = this.mountEl.clientWidth || 1280;
    const h = this.mountEl.clientHeight || 760;
    const center = this.gridToIso(this.world.size * 0.48, this.world.size * 0.48);
    this.cam.zoom = 0.9;
    this.cam.x = w * 0.5 - center.x * this.cam.zoom;
    this.cam.y = h * 0.52 - center.y * this.cam.zoom;
  }

  gridToIso(gx, gy) {
    return {
      x: (gx - gy) * (TILE_W / 2),
      y: (gx + gy) * (TILE_H / 2)
    };
  }

  screenToGrid(sx, sy) {
    const ix = (sx - this.cam.x) / this.cam.zoom;
    const iy = (sy - this.cam.y) / this.cam.zoom;
    const gx = (ix / (TILE_W / 2) + iy / (TILE_H / 2)) / 2;
    const gy = (iy / (TILE_H / 2) - ix / (TILE_W / 2)) / 2;
    return { gx: Math.floor(gx), gy: Math.floor(gy), fx: gx, fy: gy };
  }

  getCameraCenterGrid() {
    const w = this.mountEl.clientWidth || 1280;
    const h = this.mountEl.clientHeight || 760;
    return this.screenToGrid(w * 0.5, h * 0.5);
  }

  // ---- ISOMETRIC PRIMITIVE HELPERS ----
  drawDiamond(g, gx, gy, w, h, fillCol, alpha = 1, strokeCol = null, strokeW = 1, z = 0) {
    const p0 = this.gridToIso(gx, gy);
    const p1 = this.gridToIso(gx + w, gy);
    const p2 = this.gridToIso(gx + w, gy + h);
    const p3 = this.gridToIso(gx, gy + h);
    g.poly([p0.x, p0.y - z, p1.x, p1.y - z, p2.x, p2.y - z, p3.x, p3.y - z]);
    g.fill({ color: fillCol, alpha });
    if (strokeCol !== null) {
      g.stroke({ color: strokeCol, width: strokeW, alpha: Math.min(1, alpha + 0.15) });
    }
  }

  /**
   * Draw a crisp 3D extruded isometric box on grid rect [gx..gx+w, gy..gy+h] from elevation z0 to z0+elev.
   */
  isoBox(g, gx, gy, w, h, elev, topCol, leftCol, rightCol, z0 = 0, outline = 0x0f172a) {
    const b0 = this.gridToIso(gx, gy);
    const b1 = this.gridToIso(gx + w, gy);
    const b2 = this.gridToIso(gx + w, gy + h);
    const b3 = this.gridToIso(gx, gy + h);
    const z1 = z0 + elev;

    // Left visible face (gy + h edge: b3 -> b2)
    g.poly([b3.x, b3.y - z0, b2.x, b2.y - z0, b2.x, b2.y - z1, b3.x, b3.y - z1]);
    g.fill(leftCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.2, alpha: 0.45 });

    // Right visible face (gx + w edge: b2 -> b1)
    g.poly([b2.x, b2.y - z0, b1.x, b1.y - z0, b1.x, b1.y - z1, b2.x, b2.y - z1]);
    g.fill(rightCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.2, alpha: 0.45 });

    // Top face
    g.poly([b0.x, b0.y - z1, b1.x, b1.y - z1, b2.x, b2.y - z1, b3.x, b3.y - z1]);
    g.fill(topCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.2, alpha: 0.35 });
  }

  getLabel(text, x, y, fill = 0xffffff, size = 14) {
    let lbl = this.labelPool[this.usedLabels];
    if (!lbl) {
      lbl = new PIXI.Text({
        text: '',
        style: {
          fontFamily: 'Segoe UI, system-ui, sans-serif',
          fontSize: 15,
          fontWeight: '900',
          fill: 0xffffff,
          stroke: { color: 0x0f172a, width: 4 }
        }
      });
      lbl.anchor.set(0.5);
      this.labelLayer.addChild(lbl);
      this.labelPool.push(lbl);
    }
    this.usedLabels++;
    lbl.visible = true;
    lbl.text = text;
    lbl.x = x;
    lbl.y = y;
    lbl.style.fill = fill;
    lbl.style.fontSize = size;
    return lbl;
  }

  // ---- MAIN RENDER TICK ----
  render() {
    if (!this.app) return;
    const night = this.sim.skyBlend;
    const t = this.sim.time;

    // Background sky color transitions smoothly from Danish summer blue to festival twilight
    this.app.renderer.background.color = lerpHex(0x4ea8de, 0x0d1b36, night);

    this.root.x = this.cam.x;
    this.root.y = this.cam.y;
    this.root.scale.set(this.cam.zoom);

    this.groundGfx.clear();
    this.cableGfx.clear();
    this.previewGfx.clear();
    this.worldGfx.clear();
    this.lightGfx.clear();
    this.fxGfx.clear();
    this.usedLabels = 0;

    this.renderGround(night, t);
    this.renderCables(t);
    this.renderPreviewAndCoverage(t);
    this.renderEntitiesSorted(night, t);
    this.renderParticlesAndFireworks();

    // Hide unused pooled labels
    for (let i = this.usedLabels; i < this.labelPool.length; i++) {
      this.labelPool[i].visible = false;
    }
  }

  renderGround(night, t) {
    const g = this.groundGfx;
    const S = this.world.size;

    // Thick 3D earth pedestal rim under the isometric island!
    const pBottom = this.gridToIso(S, S);
    const pLeft = this.gridToIso(0, S);
    const pRight = this.gridToIso(S, 0);
    g.poly([pLeft.x, pLeft.y, pBottom.x, pBottom.y, pBottom.x, pBottom.y + 22, pLeft.x, pLeft.y + 22]);
    g.fill(lerpHex(0x6b4f35, 0x261d17, night));
    g.poly([pBottom.x, pBottom.y, pRight.x, pRight.y, pRight.x, pRight.y + 22, pBottom.x, pBottom.y + 22]);
    g.fill(lerpHex(0x4e3824, 0x1a130f, night));

    const showGrid = this.activeTool !== 'select';

    for (let gy = 0; gy < S; gy++) {
      for (let gx = 0; gx < S; gx++) {
        const tile = this.world.getTile(gx, gy);
        let col;
        if (tile.ground === 'highway') {
          col = lerpHex(0x475569, 0x1e293b, night);
        } else if (tile.ground === 'path') {
          col = lerpHex(0xdcc79f, 0x6b6456, night);
        } else if (tile.ground === 'water') {
          const shimmer = 0.5 + 0.5 * Math.sin(t * 2.6 + gx * 0.8 + gy * 0.6);
          col = lerpHex(lerpHex(0x2299dd, 0x45b8f5, shimmer * 0.45), 0x12385e, night);
        } else {
          const dayGrass = tile.grassShade > 0.5 ? 0x68c45e : 0x5cb852;
          const nightGrass = tile.grassShade > 0.5 ? 0x23523b : 0x1e4733;
          col = lerpHex(dayGrass, nightGrass, night);
        }

        const stroke = showGrid && tile.ground !== 'highway' && tile.ground !== 'water'
          ? (night > 0.5 ? 0x3b6e52 : 0x4da344)
          : null;
        this.drawDiamond(g, gx, gy, 1, 1, col, 1, stroke, 0.8);

        // Highway dashed center line
        if (tile.ground === 'highway' && gx === 1 && gy % 2 === 0) {
          const a = this.gridToIso(1, gy + 0.2);
          const b = this.gridToIso(1, gy + 0.8);
          g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: 0xfef08a, width: 2.2, alpha: 0.75 });
        }
      }
    }

    // Bus Stop sign paint at arrival drop-off
    const busStop = this.gridToIso(2.5, 14.5);
    g.circle(busStop.x, busStop.y, 6).fill({ color: 0xfacc15, alpha: 0.35 });
  }

  renderCables(t) {
    const g = this.cableGfx;
    const S = this.world.size;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    for (let gy = 0; gy < S; gy++) {
      for (let gx = 0; gx < S; gx++) {
        const tile = this.world.getTile(gx, gy);
        if (!tile.powerCable && !tile.signalCable && !tile.cableBridge) continue;
        const c = this.gridToIso(gx + 0.5, gy + 0.5);

        if (tile.cableBridge) {
          // Protective yellow/black SimCity festival cable ramp over path!
          this.isoBox(g, gx + 0.15, gy + 0.15, 0.7, 0.7, 5, 0xfacc15, 0x1e293b, 0x0f172a, 0, 0x0f172a);
        }

        // Draw connected yellow power lines
        if (tile.powerCable) {
          const col = tile.powered ? 0xfacc15 : 0x92400e;
          let hasNbr = false;
          for (const [dx, dy] of dirs) {
            const nt = this.world.getTile(gx + dx, gy + dy);
            if (nt && (nt.powerCable || nt.cableBridge || nt.buildingId !== null)) {
              const nc = this.gridToIso(gx + 0.5 + dx * 0.5, gy + 0.5 + dy * 0.5);
              g.moveTo(c.x, c.y - 2).lineTo(nc.x, nc.y - 2).stroke({ color: 0x0f172a, width: 6, cap: 'round' });
              g.moveTo(c.x, c.y - 2).lineTo(nc.x, nc.y - 2).stroke({ color: col, width: 3.4, cap: 'round' });
              hasNbr = true;
            }
          }
          if (!hasNbr) g.circle(c.x, c.y - 2, 4).fill(col);
          if (tile.powered && ((gx + gy + Math.floor(t * 5)) % 4 === 0)) {
            g.circle(c.x, c.y - 2, 3.2).fill(0xffffff);
          }
        }

        // Draw connected blue audio/light signal cables
        if (tile.signalCable) {
          const col = tile.signaled ? 0x38bdf8 : 0x1e3a8a;
          let hasNbr = false;
          for (const [dx, dy] of dirs) {
            const nt = this.world.getTile(gx + dx, gy + dy);
            if (nt && (nt.signalCable || nt.cableBridge || nt.buildingId !== null)) {
              const nc = this.gridToIso(gx + 0.5 + dx * 0.5, gy + 0.5 + dy * 0.5);
              g.moveTo(c.x + 3, c.y + 1).lineTo(nc.x + 3, nc.y + 1).stroke({ color: 0x0f172a, width: 5, cap: 'round' });
              g.moveTo(c.x + 3, c.y + 1).lineTo(nc.x + 3, nc.y + 1).stroke({ color: col, width: 2.8, cap: 'round' });
              hasNbr = true;
            }
          }
          if (!hasNbr) g.circle(c.x + 3, c.y + 1, 3.5).fill(col);
        }
      }
    }
  }

  renderPreviewAndCoverage(t) {
    const g = this.previewGfx;

    // Coverage ring for selected building
    if (this.selectedBuildingId) {
      const sb = this.world.getBuildingById(this.selectedBuildingId);
      if (sb) {
        const def = CATALOG[sb.type];
        const center = this.gridToIso(sb.gx + sb.w / 2, sb.gy + sb.h / 2);
        this.drawDiamond(g, sb.gx, sb.gy, sb.w, sb.h, 0xfacc15, 0.25, 0xfacc15, 3);
        if (def.coverageRadius) {
          g.ellipse(center.x, center.y, def.coverageRadius * 32, def.coverageRadius * 16);
          g.fill({ color: 0x38bdf8, alpha: 0.12 });
          g.stroke({ color: 0x38bdf8, width: 2, alpha: 0.65 });
        }
      }
    }

    if (!this.hoverTile) return;
    const { gx, gy } = this.hoverTile;
    if (!this.world.inBounds(gx, gy)) return;

    if (this.activeTool === 'bulldoze') {
      const tiles = this.previewLine.length > 0 ? this.previewLine : [{ gx, gy }];
      for (const pt of tiles) {
        this.drawDiamond(g, pt.gx, pt.gy, 1, 1, 0xef4444, 0.42, 0xffffff, 2);
      }
      return;
    }

    if (this.activeTool === 'select') {
      const b = this.world.getBuildingAt(gx, gy);
      if (b) {
        this.drawDiamond(g, b.gx, b.gy, b.w, b.h, 0xffffff, 0.18, 0xfacc15, 2.5);
      }
      return;
    }

    const def = CATALOG[this.activeTool];
    if (!def) return;

    const tiles = this.previewLine.length > 0 ? this.previewLine : [{ gx, gy }];
    const fp = this.world.getFootprint(this.activeTool, this.activeRot);

    for (const pt of tiles) {
      const ok = this.world.canPlace(this.activeTool, pt.gx, pt.gy, this.activeRot);
      const col = ok ? 0x22c55e : 0xef4444;
      const pulse = 0.28 + 0.12 * Math.sin(t * 6);
      this.drawDiamond(g, pt.gx, pt.gy, fp.w, fp.h, col, pulse, 0xffffff, 2.5);

      if (ok && def.coverageRadius && tiles.length === 1) {
        const c = this.gridToIso(pt.gx + fp.w / 2, pt.gy + fp.h / 2);
        g.ellipse(c.x, c.y, def.coverageRadius * 32, def.coverageRadius * 16);
        g.fill({ color: def.providesPower ? 0xfacc15 : 0x38bdf8, alpha: 0.12 });
        g.stroke({ color: def.providesPower ? 0xfacc15 : 0x38bdf8, width: 2, alpha: 0.65 });
      }
    }
  }

  renderEntitiesSorted(night, t) {
    const items = [];

    for (const b of this.world.buildings) {
      items.push({ depth: b.gx + b.w + b.gy + b.h, kind: 'building', obj: b });
    }
    for (const l of this.sim.litter) {
      items.push({ depth: l.x + l.y - 0.2, kind: 'litter', obj: l });
    }
    for (const g of this.sim.guests) {
      items.push({ depth: g.x + g.y + 0.1, kind: 'guest', obj: g });
    }
    for (const bus of this.sim.buses) {
      items.push({ depth: bus.x + bus.y + 1.2, kind: 'bus', obj: bus });
    }
    for (const tr of this.sim.techTrucks) {
      items.push({ depth: tr.x + tr.y + 0.5, kind: 'truck', obj: tr });
    }
    for (const sw of this.sim.sweepers) {
      items.push({ depth: sw.x + sw.y + 0.5, kind: 'sweeper', obj: sw });
    }

    items.sort((a, b) => a.depth - b.depth);

    for (const it of items) {
      if (it.kind === 'building') this.drawBuilding(it.obj, night, t);
      else if (it.kind === 'litter') this.drawLitter(it.obj);
      else if (it.kind === 'guest') this.drawGuest(it.obj, t);
      else if (it.kind === 'bus') this.drawBus(it.obj, night);
      else if (it.kind === 'truck') this.drawTechTruck(it.obj, t);
      else if (it.kind === 'sweeper') this.drawSweeper(it.obj, t);
    }
  }

  // ---- BUILDING RENDERERS ----
  drawBuilding(b, night, t) {
    const g = this.worldGfx;
    const def = CATALOG[b.type];
    const center = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);

    switch (b.type) {
      case 'stage_small':
      case 'stage_tent':
      case 'stage_main':
        this.drawStage(b, night, t);
        break;
      case 'backstage':
        this.drawBackstage(b, night);
        break;
      case 'foh':
        this.drawFOH(b, night, t);
        break;
      case 'generator':
        this.drawGenerator(b, t);
        break;
      case 'speakers':
        this.drawSpeakerTower(b, t);
        break;
      case 'screen':
        this.drawScreenTower(b, t);
        break;
      case 'light_tower':
        this.drawLightTower(b, night, t);
        break;
      case 'crane':
        this.drawCraneTruck(b, t);
        break;
      case 'checkpoint':
        this.drawCheckpoint(b, t);
        break;
      case 'chute':
        this.drawChute(b);
        break;
      case 'barrier':
        this.drawBarrier(b);
        break;
      case 'fence':
        this.drawFence(b);
        break;
      case 'waste':
        this.drawWasteStation(b);
        break;
      case 'food':
        this.drawFoodStall(b, night);
        break;
      case 'toilet':
        this.drawToilet(b);
        break;
      case 'camping':
        this.drawCamping(b);
        break;
      case 'ferris':
        this.drawFerrisWheel(b, night, t);
        break;
      case 'fireworks':
        this.drawFireworksRamp(b);
        break;
      case 'tree':
        this.drawTree(b, night, t);
        break;
    }

    // SimCity Visual Status Badges (zero reading required!)
    if (def.needsPower && !b.powered) {
      const bob = Math.sin(t * 5.5 + b.id) * 5;
      const topZ = def.isStage ? 88 : b.type === 'ferris' ? 115 : 54;
      g.circle(center.x, center.y - topZ + bob, 14).fill(0x0f172a).stroke({ color: 0xfacc15, width: 2.5 });
      this.getLabel('⚡', center.x, center.y - topZ + bob, 0xfacc15, 16);
    } else if (def.isStage && b.powered && !b.hasBarrierFront) {
      const bob = Math.sin(t * 4 + b.id) * 4;
      g.circle(center.x + 26, center.y - 84 + bob, 12).fill(0x0f172a).stroke({ color: 0xf97316, width: 2 });
      this.getLabel('🚧', center.x + 26, center.y - 84 + bob, 0xffffff, 13);
    }
  }

  drawStage(b, night, t) {
    const g = this.worldGfx;
    const cfg = b.stageConfig;
    const beat = b.powered ? this.audio.beatEnergy : 0;
    const isMain = b.type === 'stage_main';
    const isTent = b.type === 'stage_tent';

    // 1. Stage Deck Platform
    const deckH = isMain ? 20 : 14;
    this.isoBox(g, b.gx + 0.08, b.gy + 0.08, b.w - 0.16, b.h - 0.16, deckH, 0x475569, 0x1e293b, 0x0f172a, 0);
    // Yellow safety lip on front edges
    this.isoBox(g, b.gx + 0.08, b.gy + 0.08, b.w - 0.16, b.h - 0.16, 3, 0xfacc15, 0xeab308, 0xca8a04, deckH - 3, null);

    // 2. Corner Truss Pillars
    const maxRoofH = isMain ? 68 : isTent ? 54 : 44;
    const roofZ = deckH + lerp(16, maxRoofH, cfg.trussHoist);
    const corners = [
      [b.gx + 0.15, b.gy + 0.15],
      [b.gx + b.w - 0.35, b.gy + 0.15],
      [b.gx + 0.15, b.gy + b.h - 0.35],
      [b.gx + b.w - 0.35, b.gy + b.h - 0.35]
    ];
    for (const [cx, cy] of corners) {
      this.isoBox(g, cx, cy, 0.2, 0.2, maxRoofH, 0xe2e8f0, 0xcbd5e1, 0x94a3b8, deckH, 0x334155);
    }

    // 3. LED Backdrop Screen (if enabled)
    if (cfg.hasScreen) {
      const sc1 = this.gridToIso(b.gx + 0.35, b.gy + 0.25);
      const sc2 = this.gridToIso(b.gx + b.w - 0.35, b.gy + 0.25);
      const scH = isMain ? 40 : 28;
      g.poly([sc1.x, sc1.y - deckH - 4, sc2.x, sc2.y - deckH - 4, sc2.x, sc2.y - deckH - 4 - scH, sc1.x, sc1.y - deckH - 4 - scH]);
      const screenBg = !b.powered ? 0x1e293b : [0x090d1f, 0x1e3a8a, 0x701a75, 0x065f46][cfg.screenMode % 4];
      g.fill(screenBg).stroke({ color: 0x64748b, width: 2 });

      if (b.powered) {
        const midX = (sc1.x + sc2.x) / 2;
        const midY = (sc1.y + sc2.y) / 2 - deckH - 4 - scH / 2;
        if (cfg.screenMode === 0) {
          const cols = [0xef4444, 0xfacc15, 0x4ade80, 0x38bdf8, 0xf472b6];
          for (let i = -2; i <= 2; i++) {
            const bh = 6 + Math.abs(Math.sin(t * 6 + i * 1.1 + beat * 2)) * (scH * 0.6);
            g.rect(midX + i * 8 - 3, midY + scH * 0.35 - bh, 6, bh).fill(cols[(i + 2) % cols.length]);
          }
        } else {
          const icons = ['📊', '⭐', '💖', '🚀'];
          this.getLabel(icons[cfg.screenMode % 4], midX, midY, 0xfde047, isMain ? 22 : 16);
        }
      }
    }

    // 4. Band Performing on Powered Stage!
    if (b.powered) {
      const bandSpots = isMain
        ? [[0.45, 0.52, 0xf472b6], [0.28, 0.58, 0x38bdf8], [0.68, 0.56, 0x4ade80], [0.5, 0.36, 0xfacc15]]
        : [[0.5, 0.55, 0xf472b6], [0.32, 0.55, 0x38bdf8]];
      bandSpots.forEach(([fx, fy, col], idx) => {
        const bp = this.gridToIso(b.gx + b.w * fx, b.gy + b.h * fy);
        const hop = Math.abs(Math.sin(t * 7 + idx)) * (4 + beat * 5);
        g.circle(bp.x, bp.y - deckH - 8 - hop, 4.5).fill(col);
        g.circle(bp.x, bp.y - deckH - 14 - hop, 3.5).fill(0xfed7aa);
      });
    }

    // 5. Line-Array Speakers on Stage Sides (if enabled)
    if (cfg.hasSpeakers) {
      const spPulse = beat * 3;
      this.isoBox(g, b.gx + 0.05, b.gy + b.h - 0.55, 0.38, 0.38, 18 + spPulse, 0x334155, 0x0f172a, 0x1e293b, deckH);
      this.isoBox(g, b.gx + b.w - 0.43, b.gy + b.h - 0.55, 0.38, 0.38, 18 + spPulse, 0x334155, 0x0f172a, 0x1e293b, deckH);
      if (b.powered && beat > 0.25) {
        const lp = this.gridToIso(b.gx + 0.25, b.gy + b.h - 0.25);
        const rp = this.gridToIso(b.gx + b.w - 0.25, b.gy + b.h - 0.25);
        this.fxGfx.circle(lp.x, lp.y - deckH - 10, 12 + beat * 16).stroke({ color: 0x38bdf8, width: 2, alpha: beat * 0.7 });
        this.fxGfx.circle(rp.x, rp.y - deckH - 10, 12 + beat * 16).stroke({ color: 0x38bdf8, width: 2, alpha: beat * 0.7 });
      }
    }

    // 6. Overhead Truss & Canopy Roof
    const roofTop = isTent ? 0xe11d48 : isMain ? 0x0f172a : 0x0284c7;
    const roofLeft = isTent ? 0xbe123c : isMain ? 0xf59e0b : 0x0369a1;
    const roofRight = isTent ? 0x9f1239 : isMain ? 0xd97706 : 0x075985;
    this.isoBox(g, b.gx + 0.05, b.gy + 0.05, b.w - 0.1, b.h - 0.1, 8, roofTop, roofLeft, roofRight, roofZ);

    // Pointed circus peak for Tent Stage or glowing crown stripe for Main Stage
    const rc = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
    if (isTent) {
      const p0 = this.gridToIso(b.gx + 0.05, b.gy + 0.05);
      const p1 = this.gridToIso(b.gx + b.w - 0.05, b.gy + 0.05);
      const p2 = this.gridToIso(b.gx + b.w - 0.05, b.gy + b.h - 0.05);
      const p3 = this.gridToIso(b.gx + 0.05, b.gy + b.h - 0.05);
      const peakY = rc.y - roofZ - 34;
      g.poly([p3.x, p3.y - roofZ - 8, p2.x, p2.y - roofZ - 8, rc.x, peakY]).fill(0xfacc15).stroke({ color: 0xffffff, width: 1.5 });
      g.poly([p2.x, p2.y - roofZ - 8, p1.x, p1.y - roofZ - 8, rc.x, peakY]).fill(0xef4444).stroke({ color: 0xffffff, width: 1.5 });
      g.poly([p0.x, p0.y - roofZ - 8, p3.x, p3.y - roofZ - 8, rc.x, peakY]).fill(0x38bdf8).stroke({ color: 0xffffff, width: 1.5 });
    } else if (isMain) {
      this.isoBox(g, b.gx + 0.35, b.gy + 0.25, b.w - 0.7, b.h - 0.5, 9, 0xef4444, 0xdc2626, 0xb91c1c, roofZ + 8);
    }

    // 7. Volumetric Moving-Head Stage Spotlights!
    if (cfg.hasLights && b.powered) {
      const palette = LIGHT_THEMES[cfg.lightTheme % LIGHT_THEMES.length].colors;
      const beamCount = isMain ? 5 : 3;
      const beamAlpha = night > 0.3 ? 0.34 : 0.14;
      for (let i = 0; i < beamCount; i++) {
        const u = (i + 0.5) / beamCount;
        const origin = this.gridToIso(b.gx + b.w * u, b.gy + b.h - 0.2);
        const sweep = Math.sin(t * (2.1 + i * 0.3) + i * 1.3 + b.id) * 58;
        const col = palette[i % palette.length];
        g.circle(origin.x, origin.y - roofZ, 4).fill(col);
        this.lightGfx.poly([
          origin.x - 3, origin.y - roofZ,
          origin.x + 3, origin.y - roofZ,
          origin.x + sweep + 26, origin.y + 42,
          origin.x + sweep - 26, origin.y + 42
        ]).fill({ color: col, alpha: beamAlpha });
      }
    }
  }

  drawBackstage(b, night) {
    const g = this.worldGfx;
    // White artist tent
    this.isoBox(g, b.gx + 0.1, b.gy + 0.15, 1.4, 1.4, 22, 0xf8fafc, 0xe2e8f0, 0xcbd5e1, 0);
    const tc = this.gridToIso(b.gx + 0.8, b.gy + 0.85);
    const p1 = this.gridToIso(b.gx + 1.5, b.gy + 0.15);
    const p2 = this.gridToIso(b.gx + 1.5, b.gy + 1.55);
    const p3 = this.gridToIso(b.gx + 0.1, b.gy + 1.55);
    g.poly([p3.x, p3.y - 22, p2.x, p2.y - 22, tc.x, tc.y - 44]).fill(0x0284c7);
    g.poly([p2.x, p2.y - 22, p1.x, p1.y - 22, tc.x, tc.y - 44]).fill(0x0369a1);

    // Silver/Blue Rock Tour Bus parked beside tent!
    this.isoBox(g, b.gx + 1.65, b.gy + 0.2, 1.2, 1.6, 18, 0x38bdf8, 0x0284c7, 0x0369a1, 2);
    this.isoBox(g, b.gx + 1.72, b.gy + 0.3, 1.05, 1.4, 5, night > 0.4 ? 0xfef08a : 0xbae6fd, 0x0f172a, 0x0f172a, 11, null);
  }

  drawFOH(b, night, t) {
    const g = this.worldGfx;
    // Steel 2-story FOH mixing tower
    this.isoBox(g, b.gx + 0.15, b.gy + 0.15, 1.7, 1.7, 14, 0x334155, 0x1e293b, 0x0f172a, 0);
    this.isoBox(g, b.gx + 0.3, b.gy + 0.3, 1.4, 1.4, 16, 0x0f172a, 0x1e293b, 0x334155, 14);
    // Orange roof canopy
    this.isoBox(g, b.gx + 0.1, b.gy + 0.1, 1.8, 1.8, 7, 0xf97316, 0xea580c, 0xc2410c, 34);
    // Glowing console lights when powered
    if (b.powered) {
      const c = this.gridToIso(b.gx + 1.0, b.gy + 1.0);
      const cols = [0x4ade80, 0x38bdf8, 0xfacc15, 0xf472b6];
      cols.forEach((col, i) => {
        const a = 0.5 + 0.5 * Math.sin(t * 7 + i);
        g.circle(c.x - 10 + i * 7, c.y - 24, 2.5).fill({ color: col, alpha: a });
      });
      if (night > 0.3) {
        this.lightGfx.circle(c.x, c.y - 24, 24).fill({ color: 0x38bdf8, alpha: 0.22 });
      }
    }
  }

  drawGenerator(b, t) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.1, b.gy + 0.1, b.w - 0.2, b.h - 0.2, 20, 0xfacc15, 0xf59e0b, 0xd97706, 0);
    // Exhaust pipe & vents
    this.isoBox(g, b.gx + 0.22, b.gy + 0.2, 0.25, 0.25, 10, 0x475569, 0x334155, 0x1e293b, 20);
    const c = this.gridToIso(b.gx + b.w * 0.5, b.gy + b.h * 0.5);
    const pulse = 0.6 + 0.4 * Math.sin(t * 8);
    g.circle(c.x, c.y - 23, 5).fill({ color: 0x4ade80, alpha: pulse });
    this.getLabel('⚡', c.x, c.y - 36, 0xfacc15, 14);
  }

  drawSpeakerTower(b, t) {
    const g = this.worldGfx;
    const beat = b.powered ? this.audio.beatEnergy : 0;
    this.isoBox(g, b.gx + 0.22, b.gy + 0.22, 0.56, 0.56, 12, 0x334155, 0x0f172a, 0x1e293b, 0);
    this.isoBox(g, b.gx + 0.35, b.gy + 0.35, 0.3, 0.3, 30, 0xcbd5e1, 0x94a3b8, 0x64748b, 12);
    this.isoBox(g, b.gx + 0.2, b.gy + 0.2, 0.6, 0.6, 14 + beat * 3, 0x1e293b, 0x0f172a, 0x334155, 36);
    if (b.powered && beat > 0.25) {
      const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
      this.fxGfx.circle(c.x, c.y - 42, 12 + beat * 18).stroke({ color: 0x38bdf8, width: 2, alpha: beat * 0.7 });
    }
  }

  drawScreenTower(b, t) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + b.w * 0.4, b.gy + b.h * 0.4, 0.25, 0.25, 22, 0x64748b, 0x475569, 0x334155, 0);
    this.isoBox(g, b.gx + 0.08, b.gy + 0.2, b.w - 0.16, b.h - 0.4, 34, 0x0f172a, 0x1e293b, 0x0f172a, 20);
    if (b.powered) {
      const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
      const colors = [0x38bdf8, 0xf472b6, 0xfacc15, 0x4ade80];
      for (let i = -2; i <= 2; i++) {
        const bh = 6 + Math.abs(Math.sin(t * 6 + i + b.id)) * 18;
        g.rect(c.x + i * 7 - 2, c.y - 26 - bh, 5, bh).fill(colors[(i + 2) % colors.length]);
      }
    }
  }

  drawLightTower(b, night, t) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.38, b.gy + 0.38, 0.24, 0.24, 52, 0xe2e8f0, 0x94a3b8, 0x64748b, 0);
    this.isoBox(g, b.gx + 0.2, b.gy + 0.2, 0.6, 0.6, 8, 0x0f172a, 0x1e293b, 0x0f172a, 50);
    if (b.powered) {
      const top = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
      const sweep = Math.sin(t * 2.4 + b.id) * 65;
      const col = [0x38bdf8, 0xfacc15, 0xf472b6, 0x4ade80][b.id % 4];
      g.circle(top.x, top.y - 54, 5).fill(col);
      this.lightGfx.poly([
        top.x - 4, top.y - 54,
        top.x + 4, top.y - 54,
        top.x + sweep + 34, top.y + 32,
        top.x + sweep - 34, top.y + 32
      ]).fill({ color: col, alpha: night > 0.3 ? 0.36 : 0.14 });
    }
  }

  drawCraneTruck(b, t) {
    const g = this.worldGfx;
    // Yellow truck base & cab
    this.isoBox(g, b.gx + 0.1, b.gy + 0.15, b.w - 0.2, b.h - 0.3, 14, 0xfacc15, 0xf59e0b, 0xd97706, 2);
    this.isoBox(g, b.gx + 0.15, b.gy + 0.2, 0.55, 0.6, 12, 0x38bdf8, 0xf59e0b, 0xb45309, 16);
    // Rotating tall crane boom!
    const pivot = this.gridToIso(b.gx + b.w * 0.6, b.gy + b.h * 0.5);
    const swing = Math.sin(t * 0.8 + b.id) * 14 + (b.craneAngle || 0);
    const tipX = pivot.x + 42 + swing;
    const tipY = pivot.y - 82;
    g.moveTo(pivot.x, pivot.y - 16).lineTo(tipX, tipY).stroke({ color: 0xfacc15, width: 6, cap: 'round' });
    g.moveTo(pivot.x, pivot.y - 16).lineTo(tipX, tipY).stroke({ color: 0x0f172a, width: 1.5 });
    // Hanging cable + hook
    g.moveTo(tipX, tipY).lineTo(tipX, tipY + 36).stroke({ color: 0xe2e8f0, width: 2 });
    g.circle(tipX, tipY + 38, 4).fill(0xef4444);
  }

  drawCheckpoint(b, t) {
    const g = this.worldGfx;
    // Twin scanner pillars + overhead blue entrance arch
    this.isoBox(g, b.gx + 0.08, b.gy + 0.08, 0.32, 0.32, 32, 0x334155, 0x1e293b, 0x0f172a, 0);
    this.isoBox(g, b.gx + b.w - 0.4, b.gy + b.h - 0.4, 0.32, 0.32, 32, 0x334155, 0x1e293b, 0x0f172a, 0);
    this.isoBox(g, b.gx + 0.05, b.gy + 0.05, b.w - 0.1, b.h - 0.1, 10, 0x0284c7, 0x0369a1, 0x075985, 30);
    if (b.powered) {
      const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
      const blink = Math.sin(t * 6) > 0 ? 0x4ade80 : 0x15803d;
      g.circle(c.x, c.y - 36, 4.5).fill(blink);
    }
  }

  drawChute(b) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.08, b.gy + 0.1, 0.84, 0.14, 11, 0xfacc15, 0x94a3b8, 0x64748b, 0);
    this.isoBox(g, b.gx + 0.08, b.gy + 0.76, 0.84, 0.14, 11, 0xfacc15, 0x94a3b8, 0x64748b, 0);
  }

  drawBarrier(b) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.06, b.gy + 0.32, 0.88, 0.36, 13, 0xe2e8f0, 0x94a3b8, 0x64748b, 0);
  }

  drawFence(b) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.4, b.gy + 0.4, 0.2, 0.2, 18, 0xd97706, 0xb45309, 0x92400e, 0);
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) {
      const nb = this.world.getBuildingAt(b.gx + dx, b.gy + dy);
      if (nb && (nb.type === 'fence' || nb.type === 'checkpoint')) {
        const nc = this.gridToIso(b.gx + 0.5 + dx * 0.5, b.gy + 0.5 + dy * 0.5);
        g.moveTo(c.x, c.y - 12).lineTo(nc.x, nc.y - 12).stroke({ color: 0xe2e8f0, width: 3 });
        g.moveTo(c.x, c.y - 6).lineTo(nc.x, nc.y - 6).stroke({ color: 0xcbd5e1, width: 2.5 });
      }
    }
  }

  drawWasteStation(b) {
    const g = this.worldGfx;
    // 3 colorful Pant / Plast / Mad recycling bins
    this.isoBox(g, b.gx + 0.1, b.gy + 0.15, 0.26, 0.55, 16, 0x22c55e, 0x16a34a, 0x15803d, 0);
    this.isoBox(g, b.gx + 0.38, b.gy + 0.15, 0.26, 0.55, 16, 0x38bdf8, 0x0284c7, 0x0369a1, 0);
    this.isoBox(g, b.gx + 0.66, b.gy + 0.15, 0.26, 0.55, 16, 0xf59e0b, 0xd97706, 0xb45309, 0);
  }

  drawFoodStall(b, night) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.1, b.gy + 0.12, b.w - 0.2, b.h - 0.24, 18, 0xf8fafc, 0xfef3c7, 0xfde68a, 0);
    this.isoBox(g, b.gx + 0.04, b.gy + 0.06, b.w - 0.08, b.h - 0.12, 8, 0xef4444, 0xdc2626, 0xffffff, 18);
    if (b.powered && night > 0.3) {
      const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
      this.lightGfx.circle(c.x, c.y - 14, 28).fill({ color: 0xfde047, alpha: 0.24 });
    }
  }

  drawToilet(b) {
    const g = this.worldGfx;
    const cols = [0x38bdf8, 0x2dd4bf, 0xfacc15];
    for (let i = 0; i < 3; i++) {
      const ox = b.w > b.h ? i * 0.62 + 0.08 : 0.15;
      const oy = b.w > b.h ? 0.15 : i * 0.62 + 0.08;
      this.isoBox(g, b.gx + ox, b.gy + oy, 0.5, 0.5, 22, 0xffffff, cols[i], cols[i], 0);
    }
  }

  drawCamping(b) {
    const g = this.worldGfx;
    const tents = [
      [0.2, 0.2, 0xf97316],
      [1.1, 0.25, 0x38bdf8],
      [0.55, 1.1, 0x4ade80]
    ];
    for (const [ox, oy, col] of tents) {
      const c = this.gridToIso(b.gx + ox + 0.35, b.gy + oy + 0.35);
      const p1 = this.gridToIso(b.gx + ox, b.gy + oy + 0.7);
      const p2 = this.gridToIso(b.gx + ox + 0.7, b.gy + oy + 0.7);
      const p3 = this.gridToIso(b.gx + ox + 0.7, b.gy + oy);
      g.poly([p1.x, p1.y, p2.x, p2.y, c.x, c.y - 20]).fill(col).stroke({ color: 0x0f172a, width: 1 });
      g.poly([p2.x, p2.y, p3.x, p3.y, c.x, c.y - 20]).fill(lerpHex(col, 0x0f172a, 0.25)).stroke({ color: 0x0f172a, width: 1 });
    }
  }

  drawFerrisWheel(b, night, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
    const hubY = c.y - 68;
    const R = 48;

    // Platform base + steel A-frame support legs
    this.isoBox(g, b.gx + 0.3, b.gy + 0.3, b.w - 0.6, b.h - 0.6, 6, 0x334155, 0x1e293b, 0x0f172a, 0);
    g.moveTo(c.x - 32, c.y - 4).lineTo(c.x, hubY).lineTo(c.x + 32, c.y - 4).stroke({ color: 0xe2e8f0, width: 5 });

    // Spinning wheel
    const spinRate = b.powered ? (0.55 + (b.ferrisBoost || 0) * 1.6) : 0;
    const angle0 = t * spinRate + b.id;
    const rimCol = b.powered ? 0xfacc15 : 0x94a3b8;
    g.circle(c.x, hubY, R).stroke({ color: rimCol, width: 4 });
    g.circle(c.x, hubY, R * 0.62).stroke({ color: 0xffffff, width: 2, alpha: 0.7 });

    const cabinCols = [0xef4444, 0x38bdf8, 0x4ade80, 0xf472b6, 0xfacc15, 0xa855f7, 0xfb923c, 0x2dd4bf];
    for (let i = 0; i < 8; i++) {
      const a = angle0 + (i / 8) * Math.PI * 2;
      const gx = c.x + Math.cos(a) * R;
      const gy = hubY + Math.sin(a) * R;
      g.moveTo(c.x, hubY).lineTo(gx, gy).stroke({ color: 0xcbd5e1, width: 1.8 });
      g.roundRect(gx - 6, gy - 2, 12, 11, 3).fill(cabinCols[i]).stroke({ color: 0xffffff, width: 1.2 });
    }
    g.circle(c.x, hubY, 8).fill(0xef4444).stroke({ color: 0xffffff, width: 2 });

    if (b.powered && night > 0.25) {
      this.lightGfx.circle(c.x, hubY, R + 16).fill({ color: 0xfacc15, alpha: 0.16 });
    }
  }

  drawFireworksRamp(b) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.15, b.gy + 0.15, 0.7, 0.7, 10, 0x1e293b, 0xef4444, 0xb91c1c, 0);
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    const cols = [0xfacc15, 0x38bdf8, 0xf472b6];
    for (let i = -1; i <= 1; i++) {
      g.rect(c.x + i * 7 - 2, c.y - 22, 4, 12).fill(0xe2e8f0);
      g.poly([c.x + i * 7 - 4, c.y - 22, c.x + i * 7 + 4, c.y - 22, c.x + i * 7, c.y - 29]).fill(cols[i + 1]);
    }
  }

  drawTree(b, night, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    const sway = Math.sin(t * 2 + b.gx) * 1.5;
    g.rect(c.x - 3, c.y - 16, 6, 16).fill(0x78350f);
    const leafCol = lerpHex(0x22994c, 0x164e32, night);
    const hiCol = lerpHex(0x34c759, 0x1f6b43, night);
    g.circle(c.x + sway, c.y - 24, 14).fill(leafCol);
    g.circle(c.x - 8 + sway, c.y - 18, 10).fill(leafCol);
    g.circle(c.x + 8 + sway, c.y - 18, 10).fill(leafCol);
    g.circle(c.x - 3 + sway, c.y - 28, 8).fill(hiCol);
  }

  // ---- VEHICLES & LIVING CROWD ----
  drawBus(bus, night) {
    const g = this.worldGfx;
    this.isoBox(g, bus.x - 0.35, bus.y - 0.9, 0.75, 1.9, 17, bus.color, lerpHex(bus.color, 0x0f172a, 0.25), lerpHex(bus.color, 0x0f172a, 0.4), 2);
    this.isoBox(g, bus.x - 0.3, bus.y - 0.78, 0.65, 1.65, 5, night > 0.4 ? 0xfef08a : 0xe0f2fe, 0x0f172a, 0x0f172a, 11, null);
    if (night > 0.3) {
      const front = this.gridToIso(bus.x, bus.y + 1.1);
      this.lightGfx.circle(front.x, front.y - 4, 24).fill({ color: 0xfef08a, alpha: 0.28 });
    }
  }

  drawTechTruck(tr, t) {
    const g = this.worldGfx;
    this.isoBox(g, tr.x - 0.3, tr.y - 0.3, 0.65, 0.65, 12, 0xfacc15, 0xf59e0b, 0xd97706, 2);
    const c = this.gridToIso(tr.x, tr.y);
    // Flashing orange safety beacon!
    const flash = Math.sin(t * 14) > 0;
    g.circle(c.x, c.y - 17, 3.5).fill(flash ? 0xf97316 : 0xfef08a);
  }

  drawSweeper(sw, t) {
    const g = this.worldGfx;
    this.isoBox(g, sw.x - 0.3, sw.y - 0.3, 0.65, 0.65, 13, 0xffffff, 0xf97316, 0xea580c, 2);
    const c = this.gridToIso(sw.x, sw.y);
    // Spinning green/yellow brushes in front
    const r = 6 + Math.sin(sw.brushAngle) * 1.5;
    g.circle(c.x - 6, c.y + 2, r).fill({ color: 0x4ade80, alpha: 0.85 });
    g.circle(c.x + 6, c.y + 2, r).fill({ color: 0xfacc15, alpha: 0.85 });
  }

  drawLitter(l) {
    const p = this.gridToIso(l.x, l.y);
    this.worldGfx.rect(p.x - 2, p.y - 4, 4, 5).fill(l.color).stroke({ color: 0x0f172a, width: 0.8 });
  }

  drawGuest(guest, t) {
    const g = this.worldGfx;
    const p = this.gridToIso(guest.x, guest.y);
    const jump = guest.state === 'dancing'
      ? Math.abs(Math.sin(t * 7.5 + guest.phase)) * (4 + this.audio.beatEnergy * 5)
      : Math.abs(Math.sin(t * 10 + guest.phase)) * 2;
    const y = p.y - jump;

    g.circle(p.x, p.y + 1, 3.5).fill({ color: 0x000000, alpha: 0.25 });
    g.roundRect(p.x - 3.5, y - 9, 7, 9, 2).fill(guest.shirt);
    g.circle(p.x, y - 12, 3.4).fill(0xfed7aa);
    if (guest.hat) {
      g.circle(p.x, y - 14.5, 3).fill(guest.hat);
    }
    if (guest.bubble) {
      this.getLabel(guest.bubble, p.x, y - 24, 0xffffff, 13);
    }
  }

  renderParticlesAndFireworks() {
    const fx = this.fxGfx;
    for (const s of this.sim.smokePuffs) {
      const p = this.gridToIso(s.gx, s.gy);
      const a = Math.max(0, s.life / s.maxLife);
      fx.circle(p.x, p.y - s.z, s.r).fill({ color: s.flame ? 0xfb923c : 0xf1f5f9, alpha: a * (s.flame ? 0.85 : 0.55) });
    }
    for (const r of this.sim.rockets) {
      if (!r.launched) continue;
      const p = this.gridToIso(r.gx, r.gy);
      fx.circle(p.x, p.y - r.z, 4).fill(0xffffff);
    }
    for (const pt of this.sim.particles) {
      const p = this.gridToIso(pt.gx, pt.gy);
      const a = Math.max(0, Math.min(1, pt.life / 0.45));
      fx.rect(p.x - pt.size / 2, p.y - pt.z - pt.size / 2, pt.size, pt.size * 0.75).fill({ color: pt.color, alpha: a });
    }
    for (const ft of this.sim.floatingTexts) {
      const p = this.gridToIso(ft.gx, ft.gy);
      this.getLabel(ft.text, p.x, p.y - ft.z, ft.color, 16);
    }
  }
}
