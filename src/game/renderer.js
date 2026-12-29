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
    this.cam = { x: 0, y: 120, zoom: 0.94 };
    this.camRot = 0; // 0 = N, 1 = Ø, 2 = S, 3 = V (real 90° isometric map rotation!)
    this.hoverTile = null;
    this.previewLine = [];
    this.activeTool = 'select';
    this.activeRot = 0;
    this.selectedBuildingId = null;

    this.labelPool = [];
    this.usedLabels = 0;

    // Pre-seed charming meadow wildflowers & pond lily pads
    this.wildflowers = Array.from({ length: 42 }, (_, i) => ({
      gx: 3.2 + ((i * 17.3) % 23.5),
      gy: 1.5 + ((i * 11.7) % 24.5),
      col: [0xfef08a, 0xf9a8d4, 0xffffff, 0xbae6fd][i % 4]
    }));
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

  // ---- REAL 90° MAP ROTATION MATH ----
  toViewGrid(gx, gy) {
    const S = this.world.size;
    if (this.camRot === 1) return { vx: S - gy, vy: gx };
    if (this.camRot === 2) return { vx: S - gx, vy: S - gy };
    if (this.camRot === 3) return { vx: gy, vy: S - gx };
    return { vx: gx, vy: gy };
  }

  fromViewGrid(vx, vy) {
    const S = this.world.size;
    if (this.camRot === 1) return { gx: vy, gy: S - vx };
    if (this.camRot === 2) return { gx: S - vx, gy: S - vy };
    if (this.camRot === 3) return { gx: S - vy, gy: vx };
    return { gx: vx, gy: vy };
  }

  rotateMap(delta = 1) {
    const w = this.mountEl.clientWidth || 1280;
    const h = this.mountEl.clientHeight || 760;
    // Keep the current world center anchored at the screen center!
    const oldCenter = this.screenToGrid(w * 0.5, h * 0.5);
    this.camRot = (this.camRot + delta + 4) % 4;
    const newIso = this.gridToIso(oldCenter.fx, oldCenter.fy);
    this.cam.x = w * 0.5 - newIso.x * this.cam.zoom;
    this.cam.y = h * 0.5 - newIso.y * this.cam.zoom;
    return this.camRot;
  }

  centerCamera() {
    const w = this.mountEl.clientWidth || 1280;
    const h = this.mountEl.clientHeight || 760;
    const center = this.gridToIso(this.world.size * 0.5, this.world.size * 0.5);
    this.cam.zoom = 0.94;
    this.cam.x = w * 0.5 - center.x * this.cam.zoom;
    this.cam.y = h * 0.52 - center.y * this.cam.zoom;
  }

  gridToIso(gx, gy) {
    const { vx, vy } = this.toViewGrid(gx, gy);
    return {
      x: (vx - vy) * (TILE_W / 2),
      y: (vx + vy) * (TILE_H / 2)
    };
  }

  viewDepth(gx, gy) {
    const { vx, vy } = this.toViewGrid(gx, gy);
    return vx + vy;
  }

  screenToGrid(sx, sy) {
    const ix = (sx - this.cam.x) / this.cam.zoom;
    const iy = (sy - this.cam.y) / this.cam.zoom;
    const vx = (ix / (TILE_W / 2) + iy / (TILE_H / 2)) / 2;
    const vy = (iy / (TILE_H / 2) - ix / (TILE_W / 2)) / 2;
    const { gx, gy } = this.fromViewGrid(vx, vy);
    return { gx: Math.floor(gx), gy: Math.floor(gy), fx: gx, fy: gy };
  }

  getCameraCenterGrid() {
    const w = this.mountEl.clientWidth || 1280;
    const h = this.mountEl.clientHeight || 760;
    return this.screenToGrid(w * 0.5, h * 0.5);
  }

  // ---- ROTATION-SAFE ISOMETRIC PRIMITIVES ----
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
   * Rotation-safe 3D extruded isometric box: computes min/max in view-space so front faces never invert!
   */
  isoBox(g, gx, gy, w, h, elev, topCol, leftCol, rightCol, z0 = 0, outline = 0x0f172a) {
    const c0 = this.toViewGrid(gx, gy);
    const c1 = this.toViewGrid(gx + w, gy);
    const c2 = this.toViewGrid(gx + w, gy + h);
    const c3 = this.toViewGrid(gx, gy + h);
    const vx0 = Math.min(c0.vx, c1.vx, c2.vx, c3.vx);
    const vx1 = Math.max(c0.vx, c1.vx, c2.vx, c3.vx);
    const vy0 = Math.min(c0.vy, c1.vy, c2.vy, c3.vy);
    const vy1 = Math.max(c0.vy, c1.vy, c2.vy, c3.vy);

    const vIso = (vx, vy) => ({ x: (vx - vy) * (TILE_W / 2), y: (vx + vy) * (TILE_H / 2) });
    const b0 = vIso(vx0, vy0); // Back top
    const b1 = vIso(vx1, vy0); // Right
    const b2 = vIso(vx1, vy1); // Front bottom
    const b3 = vIso(vx0, vy1); // Left
    const z1 = z0 + elev;

    // Front-left face (b3 -> b2)
    g.poly([b3.x, b3.y - z0, b2.x, b2.y - z0, b2.x, b2.y - z1, b3.x, b3.y - z1]);
    g.fill(leftCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.1, alpha: 0.42 });

    // Front-right face (b2 -> b1)
    g.poly([b2.x, b2.y - z0, b1.x, b1.y - z0, b1.x, b1.y - z1, b2.x, b2.y - z1]);
    g.fill(rightCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.1, alpha: 0.42 });

    // Top face
    g.poly([b0.x, b0.y - z1, b1.x, b1.y - z1, b2.x, b2.y - z1, b3.x, b3.y - z1]);
    g.fill(topCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.1, alpha: 0.34 });
  }

  /**
   * Rotation-safe 3D isometric pyramid roof (always draws all 4 faces in proper back-to-front order at every camRot!)
   */
  isoPyramid(g, gx, gy, w, h, zBase, peakH, colLeft, colRight, colBackL, colBackR, strokeCol = 0xffffff) {
    const c0 = this.toViewGrid(gx, gy);
    const c1 = this.toViewGrid(gx + w, gy);
    const c2 = this.toViewGrid(gx + w, gy + h);
    const c3 = this.toViewGrid(gx, gy + h);
    const vx0 = Math.min(c0.vx, c1.vx, c2.vx, c3.vx);
    const vx1 = Math.max(c0.vx, c1.vx, c2.vx, c3.vx);
    const vy0 = Math.min(c0.vy, c1.vy, c2.vy, c3.vy);
    const vy1 = Math.max(c0.vy, c1.vy, c2.vy, c3.vy);

    const vIso = (vx, vy) => ({ x: (vx - vy) * (TILE_W / 2), y: (vx + vy) * (TILE_H / 2) });
    const b0 = vIso(vx0, vy0);
    const b1 = vIso(vx1, vy0);
    const b2 = vIso(vx1, vy1);
    const b3 = vIso(vx0, vy1);
    const pc = vIso((vx0 + vx1) / 2, (vy0 + vy1) / 2);
    const peakY = pc.y - zBase - peakH;

    // Back 2 faces first, then front 2 faces!
    g.poly([b0.x, b0.y - zBase, b1.x, b1.y - zBase, pc.x, peakY]).fill(colBackR);
    g.poly([b0.x, b0.y - zBase, b3.x, b3.y - zBase, pc.x, peakY]).fill(colBackL);
    g.poly([b3.x, b3.y - zBase, b2.x, b2.y - zBase, pc.x, peakY]).fill(colLeft);
    if (strokeCol !== null) g.stroke({ color: strokeCol, width: 1.3 });
    g.poly([b2.x, b2.y - zBase, b1.x, b1.y - zBase, pc.x, peakY]).fill(colRight);
    if (strokeCol !== null) g.stroke({ color: strokeCol, width: 1.3 });
    return { x: pc.x, y: peakY };
  }

  /**
   * Draw an authentic aluminum X-braced lattice truss column at (gx, gy).
   */
  drawTrussColumn(g, gx, gy, z0, height, halfW = 4.2) {
    const p = this.gridToIso(gx, gy);
    const x = p.x;
    const y0 = p.y - z0;
    const y1 = y0 - height;
    // Left & right main aluminum chords
    g.moveTo(x - halfW, y0).lineTo(x - halfW, y1).stroke({ color: 0xe2e8f0, width: 2.2 });
    g.moveTo(x + halfW, y0).lineTo(x + halfW, y1).stroke({ color: 0x94a3b8, width: 2.2 });
    // Center rear chord for 3D depth
    g.moveTo(x, y0 - 2).lineTo(x, y1 - 2).stroke({ color: 0x64748b, width: 1.2, alpha: 0.7 });
    // Diagonal X-bracing
    const segs = Math.max(3, Math.floor(height / 11));
    const step = height / segs;
    for (let i = 0; i < segs; i++) {
      const sy0 = y0 - i * step;
      const sy1 = sy0 - step;
      g.moveTo(x - halfW, sy0).lineTo(x + halfW, sy1).stroke({ color: 0xcbd5e1, width: 1.3 });
      g.moveTo(x + halfW, sy0).lineTo(x - halfW, sy1).stroke({ color: 0x94a3b8, width: 1.2 });
    }
  }

  /**
   * Draw an aluminum X-braced horizontal overhead truss beam between two world points.
   */
  drawTrussBeam(g, gx1, gy1, gx2, gy2, z, beamH = 7) {
    const a = this.gridToIso(gx1, gy1);
    const b = this.gridToIso(gx2, gy2);
    g.moveTo(a.x, a.y - z).lineTo(b.x, b.y - z).stroke({ color: 0xe2e8f0, width: 2.2 });
    g.moveTo(a.x, a.y - z - beamH).lineTo(b.x, b.y - z - beamH).stroke({ color: 0xf8fafc, width: 2.2 });
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const u0 = i / steps;
      const u1 = (i + 1) / steps;
      const x0 = lerp(a.x, b.x, u0), y0 = lerp(a.y, b.y, u0) - z;
      const x1 = lerp(a.x, b.x, u1), y1 = lerp(a.y, b.y, u1) - z;
      g.moveTo(x0, y0).lineTo(x1, y1 - beamH).stroke({ color: 0xcbd5e1, width: 1.3 });
      g.moveTo(x0, y0 - beamH).lineTo(x1, y1).stroke({ color: 0x94a3b8, width: 1.1 });
    }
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

    this.app.renderer.background.color = lerpHex(0x4ea8de, 0x0b1630, night);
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

    for (let i = this.usedLabels; i < this.labelPool.length; i++) {
      this.labelPool[i].visible = false;
    }
  }

  renderGround(night, t) {
    const g = this.groundGfx;
    const S = this.world.size;

    // Rotation-invariant earth island pedestal!
    const vIso = (vx, vy) => ({ x: (vx - vy) * (TILE_W / 2), y: (vx + vy) * (TILE_H / 2) });
    const pLeft = vIso(0, S);
    const pBottom = vIso(S, S);
    const pRight = vIso(S, 0);
    g.poly([pLeft.x, pLeft.y, pBottom.x, pBottom.y, pBottom.x, pBottom.y + 24, pLeft.x, pLeft.y + 24]);
    g.fill(lerpHex(0x705136, 0x261d17, night));
    g.poly([pBottom.x, pBottom.y, pRight.x, pRight.y, pRight.x, pRight.y + 24, pBottom.x, pBottom.y + 24]);
    g.fill(lerpHex(0x523924, 0x1a130f, night));

    const showGrid = this.activeTool !== 'select';

    for (let gy = 0; gy < S; gy++) {
      for (let gx = 0; gx < S; gx++) {
        const tile = this.world.getTile(gx, gy);
        let col;
        if (tile.ground === 'highway') {
          col = lerpHex(0x3f4c5e, 0x1a2436, night);
        } else if (tile.ground === 'path') {
          col = lerpHex(0xd9c297, 0x696052, night);
        } else if (tile.ground === 'water') {
          const shimmer = 0.5 + 0.5 * Math.sin(t * 2.5 + gx * 0.9 + gy * 0.7);
          col = lerpHex(lerpHex(0x1f92d6, 0x4cc2f7, shimmer * 0.45), 0x11365c, night);
        } else {
          const dayGrass = tile.grassShade > 0.5 ? 0x65c15b : 0x59b550;
          const nightGrass = tile.grassShade > 0.5 ? 0x23523b : 0x1e4733;
          col = lerpHex(dayGrass, nightGrass, night);
        }

        const stroke = showGrid && tile.ground !== 'highway' && tile.ground !== 'water'
          ? (night > 0.5 ? 0x3b6e52 : 0x4da344)
          : null;
        this.drawDiamond(g, gx, gy, 1, 1, col, 1, stroke, 0.75);

        // Highway dashed center line + white road shoulder curb
        if (tile.ground === 'highway' && gx === 1 && gy % 2 === 0) {
          const a = this.gridToIso(1, gy + 0.18);
          const b = this.gridToIso(1, gy + 0.82);
          g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: 0xfef08a, width: 2.2, alpha: 0.8 });
        }
        if (tile.ground === 'highway' && gx === 1) {
          const a = this.gridToIso(1.96, gy);
          const b = this.gridToIso(1.96, gy + 1);
          g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: 0xe2e8f0, width: 1.5, alpha: 0.5 });
        }
      }
    }

    // Little meadow wildflowers & pond lily pads for organic richness
    for (const fl of this.wildflowers) {
      const tile = this.world.getTile(Math.floor(fl.gx), Math.floor(fl.gy));
      if (!tile || tile.buildingId !== null) continue;
      if (tile.ground === 'grass') {
        const p = this.gridToIso(fl.gx, fl.gy);
        g.circle(p.x, p.y, 2.0).fill({ color: fl.col, alpha: 0.85 - night * 0.45 });
      } else if (tile.ground === 'water') {
        const p = this.gridToIso(fl.gx, fl.gy);
        g.ellipse(p.x, p.y, 5, 2.8).fill({ color: 0x22c55e, alpha: 0.75 });
      }
    }

    // Bus Stop painted bay marker on arrival drop-off
    const busStop = this.gridToIso(2.3, 13.3);
    g.ellipse(busStop.x, busStop.y, 12, 6).stroke({ color: 0xfacc15, width: 2, alpha: 0.75 });
  }

  renderCables(t) {
    const g = this.cableGfx;
    const S = this.world.size;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    for (let gy = 0; gy < S; gy++) {
      for (let gx = 0; gx < S; gx++) {
        const tile = this.world.getTile(gx, gy);
        if (!tile.powerCable && !tile.signalCable) continue;
        const c = this.gridToIso(gx + 0.5, gy + 0.5);

        // Automatic protective yellow/black rubber cable mat whenever a cable crosses a gravel path!
        if (tile.ground === 'path') {
          this.drawDiamond(g, gx + 0.18, gy + 0.18, 0.64, 0.64, 0x1e293b, 0.9, 0xfacc15, 1.5, 1);
        }

        if (tile.powerCable) {
          const col = tile.powered ? 0xfacc15 : 0x92400e;
          let hasNbr = false;
          for (const [dx, dy] of dirs) {
            const nt = this.world.getTile(gx + dx, gy + dy);
            if (nt && (nt.powerCable || nt.buildingId !== null)) {
              const nc = this.gridToIso(gx + 0.5 + dx * 0.5, gy + 0.5 + dy * 0.5);
              g.moveTo(c.x, c.y - 2).lineTo(nc.x, nc.y - 2).stroke({ color: 0x0f172a, width: 5.5, cap: 'round' });
              g.moveTo(c.x, c.y - 2).lineTo(nc.x, nc.y - 2).stroke({ color: col, width: 3.2, cap: 'round' });
              hasNbr = true;
            }
          }
          if (!hasNbr) g.circle(c.x, c.y - 2, 3.8).fill(col);
          if (tile.powered && ((gx + gy + Math.floor(t * 5)) % 4 === 0)) {
            g.circle(c.x, c.y - 2, 3.0).fill(0xffffff);
          }
        }

        if (tile.signalCable) {
          const col = tile.signaled ? 0x38bdf8 : 0x1e3a8a;
          let hasNbr = false;
          for (const [dx, dy] of dirs) {
            const nt = this.world.getTile(gx + dx, gy + dy);
            if (nt && (nt.signalCable || nt.buildingId !== null)) {
              const nc = this.gridToIso(gx + 0.5 + dx * 0.5, gy + 0.5 + dy * 0.5);
              g.moveTo(c.x + 3, c.y + 1).lineTo(nc.x + 3, nc.y + 1).stroke({ color: 0x0f172a, width: 4.8, cap: 'round' });
              g.moveTo(c.x + 3, c.y + 1).lineTo(nc.x + 3, nc.y + 1).stroke({ color: col, width: 2.6, cap: 'round' });
              hasNbr = true;
            }
          }
          if (!hasNbr) g.circle(c.x + 3, c.y + 1, 3.2).fill(col);
        }
      }
    }
  }

  renderPreviewAndCoverage(t) {
    const g = this.previewGfx;

    if (this.selectedBuildingId) {
      const sb = this.world.getBuildingById(this.selectedBuildingId);
      if (sb) {
        const def = CATALOG[sb.type];
        const center = this.gridToIso(sb.gx + sb.w / 2, sb.gy + sb.h / 2);
        this.drawDiamond(g, sb.gx, sb.gy, sb.w, sb.h, 0xfacc15, 0.25, 0xfacc15, 3);
        if (def.coverageRadius) {
          g.ellipse(center.x, center.y, def.coverageRadius * 32, def.coverageRadius * 16);
          g.fill({ color: 0x38bdf8, alpha: 0.1 });
          g.stroke({ color: 0x38bdf8, width: 2, alpha: 0.6 });
        }
      }
    }

    if (!this.hoverTile) return;
    const { gx, gy } = this.hoverTile;
    if (!this.world.inBounds(gx, gy)) return;

    if (this.activeTool === 'bulldoze') {
      const tiles = this.previewLine.length > 0 ? this.previewLine : [{ gx, gy }];
      for (const pt of tiles) this.drawDiamond(g, pt.gx, pt.gy, 1, 1, 0xef4444, 0.42, 0xffffff, 2);
      return;
    }

    if (this.activeTool === 'select') {
      const b = this.world.getBuildingAt(gx, gy);
      if (b) this.drawDiamond(g, b.gx, b.gy, b.w, b.h, 0xffffff, 0.18, 0xfacc15, 2.5);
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
      const d = Math.max(
        this.viewDepth(b.gx, b.gy),
        this.viewDepth(b.gx + b.w, b.gy),
        this.viewDepth(b.gx, b.gy + b.h),
        this.viewDepth(b.gx + b.w, b.gy + b.h)
      );
      items.push({ depth: d, kind: 'building', obj: b });
    }
    for (const l of this.sim.litter) items.push({ depth: this.viewDepth(l.x, l.y) - 0.2, kind: 'litter', obj: l });
    for (const g of this.sim.guests) items.push({ depth: this.viewDepth(g.x, g.y) + 0.15, kind: 'guest', obj: g });
    for (const bus of this.sim.buses) items.push({ depth: this.viewDepth(bus.x, bus.y) + 1.1, kind: 'bus', obj: bus });
    for (const tr of this.sim.techTrucks) items.push({ depth: this.viewDepth(tr.x, tr.y) + 0.5, kind: 'truck', obj: tr });
    for (const sw of this.sim.sweepers) items.push({ depth: this.viewDepth(sw.x, sw.y) + 0.5, kind: 'sweeper', obj: sw });

    items.sort((a, b) => a.depth - b.depth);

    for (const it of items) {
      if (it.kind === 'building') this.drawBuilding(it.obj, night, t);
      else if (it.kind === 'litter') this.drawLitter(it.obj);
      else if (it.kind === 'guest') this.drawGuest(it.obj, t);
      else if (it.kind === 'bus') this.drawCoachBus(it.obj.x, it.obj.y, it.obj.color, night, true);
      else if (it.kind === 'truck') this.drawTechForklift(it.obj, t);
      else if (it.kind === 'sweeper') this.drawSweeper(it.obj, t);
    }
  }

  // ===========================================================================
  // DETAILED AUTHENTIC 2.5D FESTIVAL MODELS
  // ===========================================================================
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
      case 'checkpoint':
        this.drawCheckpoint(b, t);
        break;
      case 'barrier':
        this.drawMojoBarrier(b);
        break;
      case 'fence':
        this.drawHerasFence(b);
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
        this.drawCamping(b, night);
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

    // Visual Icon Hints (zero reading required!)
    if (def.needsPower && !b.powered) {
      const bob = Math.sin(t * 5.5 + b.id) * 5;
      const topZ = def.isStage ? 94 : b.type === 'ferris' ? 118 : 56;
      g.circle(center.x, center.y - topZ + bob, 14).fill(0x0f172a).stroke({ color: 0xfacc15, width: 2.5 });
      this.getLabel('⚡', center.x, center.y - topZ + bob, 0xfacc15, 16);
    } else if (def.isStage && b.powered && !b.hasBarrierFront) {
      const bob = Math.sin(t * 4 + b.id) * 4;
      g.circle(center.x + 28, center.y - 88 + bob, 12).fill(0x0f172a).stroke({ color: 0xf97316, width: 2 });
      this.getLabel('🚧', center.x + 28, center.y - 88 + bob, 0xffffff, 13);
    }
  }

  /**
   * Authentic Detailed Festival Coach Bus (used on highway & parked at Backstage!)
   */
  drawCoachBus(cx, cy, bodyCol, night, verticalHighway = true) {
    const g = this.worldGfx;
    const w = verticalHighway ? 0.82 : 1.55;
    const h = verticalHighway ? 2.1 : 0.85;
    const gx = cx - w / 2;
    const gy = cy - h / 2;

    // Ground drop shadow
    const sc = this.gridToIso(cx, cy);
    g.ellipse(sc.x, sc.y + 4, verticalHighway ? 36 : 38, 16).fill({ color: 0x000000, alpha: 0.28 });

    // Tires underneath (front & rear axle!)
    const wheelOffsets = verticalHighway
      ? [[0.18, 0.38], [0.18, 1.65], [0.68, 0.38], [0.68, 1.65]]
      : [[0.35, 0.18], [1.22, 0.18], [0.35, 0.7], [1.22, 0.7]];
    for (const [wx, wy] of wheelOffsets) {
      const wp = this.gridToIso(gx + wx, gy + wy);
      g.circle(wp.x, wp.y - 3, 5.5).fill(0x0f172a).stroke({ color: 0x334155, width: 1.2 });
      g.circle(wp.x, wp.y - 3, 2.4).fill(0xcbd5e1);
    }

    // Lower bus body + dark undercarriage bumper
    const darkSide = lerpHex(bodyCol, 0x0f172a, 0.22);
    const darkerSide = lerpHex(bodyCol, 0x0f172a, 0.38);
    this.isoBox(g, gx, gy, w, h, 4, 0x1e293b, 0x0f172a, 0x1e293b, 3, null);
    this.isoBox(g, gx, gy, w, h, 14, lerpHex(bodyCol, 0xffffff, 0.18), bodyCol, darkSide, 7, 0x0f172a);
    // Crisp white/yellow festival racing stripe along the body
    this.isoBox(g, gx - 0.01, gy - 0.01, w + 0.02, h + 0.02, 2.5, 0xffffff, 0xfef08a, 0xfacc15, 11, null);

    // Beveled roof deck + 2 white rooftop AC pods
    this.isoBox(g, gx + 0.06, gy + 0.06, w - 0.12, h - 0.12, 3, 0xf8fafc, 0xe2e8f0, 0xcbd5e1, 21, 0x475569);
    if (verticalHighway) {
      this.isoBox(g, gx + 0.2, gy + 0.45, 0.42, 0.4, 3, 0xffffff, 0xcbd5e1, 0x94a3b8, 24, 0x64748b);
      this.isoBox(g, gx + 0.2, gy + 1.25, 0.42, 0.4, 3, 0xffffff, 0xcbd5e1, 0x94a3b8, 24, 0x64748b);
    } else {
      this.isoBox(g, gx + 0.35, gy + 0.2, 0.4, 0.42, 3, 0xffffff, 0xcbd5e1, 0x94a3b8, 24, 0x64748b);
      this.isoBox(g, gx + 0.92, gy + 0.2, 0.4, 0.42, 3, 0xffffff, 0xcbd5e1, 0x94a3b8, 24, 0x64748b);
    }

    // Row of 4 individual tinted passenger windows along the long side!
    const winCol = night > 0.35 ? 0xfef08a : 0x0f2942;
    const winCount = 4;
    for (let i = 0; i < winCount; i++) {
      const u0 = 0.12 + i * 0.2;
      const u1 = u0 + 0.15;
      const a = verticalHighway ? this.gridToIso(gx + w, gy + h * u0) : this.gridToIso(gx + w * u0, gy + h);
      const b = verticalHighway ? this.gridToIso(gx + w, gy + h * u1) : this.gridToIso(gx + w * u1, gy + h);
      g.poly([a.x, a.y - 14, b.x, b.y - 14, b.x, b.y - 20, a.x, a.y - 20])
        .fill(winCol).stroke({ color: darkerSide, width: 1 });
      // Subtle glass shine diagonal
      g.moveTo(a.x + 1, a.y - 19).lineTo(a.x + 4, a.y - 15).stroke({ color: 0xffffff, width: 1, alpha: 0.45 });
    }

    // Panoramic front windshield + twin headlights!
    const f1 = verticalHighway ? this.gridToIso(gx + 0.08, gy + h) : this.gridToIso(gx + w, gy + 0.08);
    const f2 = verticalHighway ? this.gridToIso(gx + w - 0.08, gy + h) : this.gridToIso(gx + w, gy + h - 0.08);
    g.poly([f1.x, f1.y - 13, f2.x, f2.y - 13, f2.x, f2.y - 20, f1.x, f1.y - 20])
      .fill(0x1e3a5f).stroke({ color: 0x0f172a, width: 1.2 });
    // Headlights
    const hl1 = { x: lerp(f1.x, f2.x, 0.2), y: lerp(f1.y, f2.y, 0.2) - 9 };
    const hl2 = { x: lerp(f1.x, f2.x, 0.8), y: lerp(f1.y, f2.y, 0.8) - 9 };
    g.circle(hl1.x, hl1.y, 2.6).fill(0xfef9c3);
    g.circle(hl2.x, hl2.y, 2.6).fill(0xfef9c3);

    // Night headlight cones on the highway!
    if (night > 0.3) {
      const ahead = verticalHighway ? this.gridToIso(cx, cy + 2.2) : this.gridToIso(cx + 1.9, cy);
      this.lightGfx.poly([hl1.x, hl1.y, hl2.x, hl2.y, ahead.x + 14, ahead.y, ahead.x - 14, ahead.y])
        .fill({ color: 0xfef08a, alpha: 0.22 });
    }
  }

  /**
   * Authentic Industrial Festival Diesel Generator (skid base, hazard stripe, cooling vents, twin exhaust, glowing control panel!)
   */
  drawGenerator(b, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + b.w * 0.5, b.gy + b.h * 0.5);
    g.ellipse(c.x, c.y + 4, 38, 16).fill({ color: 0x000000, alpha: 0.25 });

    // Heavy dark steel skid base with yellow/black hazard stripe
    this.isoBox(g, b.gx + 0.06, b.gy + 0.08, b.w - 0.12, b.h - 0.16, 5, 0x334155, 0x1e293b, 0x0f172a, 0);
    // Yellow/black hazard dashes along lower front skirt
    const sk1 = this.gridToIso(b.gx + 0.08, b.gy + b.h - 0.08);
    const sk2 = this.gridToIso(b.gx + b.w - 0.08, b.gy + b.h - 0.08);
    for (let i = 0; i < 6; i++) {
      const u0 = i / 6, u1 = (i + 0.55) / 6;
      const x0 = lerp(sk1.x, sk2.x, u0), y0 = lerp(sk1.y, sk2.y, u0) - 2;
      const x1 = lerp(sk1.x, sk2.x, u1), y1 = lerp(sk1.y, sk2.y, u1) - 2;
      g.moveTo(x0, y0).lineTo(x1, y1).stroke({ color: 0xfacc15, width: 3 });
    }

    // Yellow industrial soundproof enclosure + beveled dark top cap
    this.isoBox(g, b.gx + 0.1, b.gy + 0.12, b.w - 0.2, b.h - 0.24, 18, 0xfde047, 0xf59e0b, 0xd97706, 5);
    this.isoBox(g, b.gx + 0.16, b.gy + 0.18, b.w - 0.32, b.h - 0.36, 3, 0x334155, 0x1e293b, 0x0f172a, 23);

    // Ribbed horizontal cooling louver vents on the long front-left face!
    const v1 = this.gridToIso(b.gx + 0.22, b.gy + b.h - 0.12);
    const v2 = this.gridToIso(b.gx + b.w * 0.62, b.gy + b.h - 0.12);
    g.poly([v1.x, v1.y - 8, v2.x, v2.y - 8, v2.x, v2.y - 20, v1.x, v1.y - 20]).fill(0x1e293b);
    for (let r = 0; r < 4; r++) {
      const z = 10 + r * 2.8;
      g.moveTo(v1.x + 2, v1.y - z).lineTo(v2.x - 2, v2.y - z).stroke({ color: 0x64748b, width: 1.3 });
    }

    // Control panel door with glowing green status LED & red emergency stop button!
    const cp1 = this.gridToIso(b.gx + b.w * 0.68, b.gy + b.h - 0.12);
    const cp2 = this.gridToIso(b.gx + b.w - 0.16, b.gy + b.h - 0.12);
    g.poly([cp1.x, cp1.y - 8, cp2.x, cp2.y - 8, cp2.x, cp2.y - 20, cp1.x, cp1.y - 20])
      .fill(0x0f172a).stroke({ color: 0x94a3b8, width: 1 });
    const midX = (cp1.x + cp2.x) / 2, midY = (cp1.y + cp2.y) / 2;
    const pulse = 0.65 + 0.35 * Math.sin(t * 7);
    g.circle(midX - 2, midY - 16, 2.5).fill({ color: 0x4ade80, alpha: pulse });
    g.circle(midX + 4, midY - 12, 2.2).fill(0xef4444);

    // Twin vertical silver exhaust stacks on roof + center crane lifting eye
    const ex1 = this.gridToIso(b.gx + 0.32, b.gy + 0.32);
    const ex2 = this.gridToIso(b.gx + 0.52, b.gy + 0.32);
    g.moveTo(ex1.x, ex1.y - 24).lineTo(ex1.x, ex1.y - 34).stroke({ color: 0x94a3b8, width: 3.5, cap: 'round' });
    g.moveTo(ex2.x, ex2.y - 24).lineTo(ex2.x, ex2.y - 32).stroke({ color: 0x64748b, width: 3.0, cap: 'round' });
    g.circle(c.x, c.y - 28, 3.5).stroke({ color: 0xfacc15, width: 2 });
  }

  /**
   * Authentic Steel Mojo Front-of-Stage Crowd Barrier (treadplate deck, perforated steel face, rounded top handrail, angled rear struts!)
   */
  drawMojoBarrier(b) {
    const g = this.worldGfx;
    // Flat steel treadplate base pad on ground
    this.drawDiamond(g, b.gx + 0.04, b.gy + 0.14, 0.92, 0.72, 0x475569, 0.95, 0x1e293b, 1.2, 1);

    // Detect if connected vertically or horizontally to neighbor barriers
    const hasH = this.world.getBuildingAt(b.gx - 1, b.gy)?.type === 'barrier' || this.world.getBuildingAt(b.gx + 1, b.gy)?.type === 'barrier';
    const hasV = this.world.getBuildingAt(b.gx, b.gy - 1)?.type === 'barrier' || this.world.getBuildingAt(b.gx, b.gy + 1)?.type === 'barrier';
    const vertical = hasV && !hasH;

    const p1 = vertical ? this.gridToIso(b.gx + 0.5, b.gy + 0.05) : this.gridToIso(b.gx + 0.05, b.gy + 0.5);
    const p2 = vertical ? this.gridToIso(b.gx + 0.5, b.gy + 0.95) : this.gridToIso(b.gx + 0.95, b.gy + 0.5);
    const wallH = 15;

    // Angled rear A-frame steel braces (stage side)
    for (const u of [0.22, 0.78]) {
      const bx = lerp(p1.x, p2.x, u), by = lerp(p1.y, p2.y, u);
      const back = vertical ? this.gridToIso(b.gx + 0.18, b.gy + u) : this.gridToIso(b.gx + u, b.gy + 0.18);
      g.moveTo(back.x, back.y - 2).lineTo(bx, by - wallH + 2).stroke({ color: 0x64748b, width: 2.2 });
    }

    // Upright perforated brushed-steel front wall
    g.poly([p1.x, p1.y - 2, p2.x, p2.y - 2, p2.x, p2.y - wallH, p1.x, p1.y - wallH])
      .fill(0xcbd5e1).stroke({ color: 0x334155, width: 1.5 });

    // Vertical mesh ribs across steel face
    for (let i = 1; i <= 4; i++) {
      const u = i / 5;
      const rx = lerp(p1.x, p2.x, u), ry = lerp(p1.y, p2.y, u);
      g.moveTo(rx, ry - 3).lineTo(rx, ry - wallH + 1).stroke({ color: 0x64748b, width: 1.1 });
    }

    // Classic thick rounded metallic top handrail bar!
    g.moveTo(p1.x, p1.y - wallH).lineTo(p2.x, p2.y - wallH).stroke({ color: 0xf8fafc, width: 3.8, cap: 'round' });
    g.moveTo(p1.x, p1.y - wallH + 1.5).lineTo(p2.x, p2.y - wallH + 1.5).stroke({ color: 0x475569, width: 1.2 });
  }

  /**
   * Authentic Heras Wire-Mesh Festival Fence (concrete base feet + tubular frame + criss-cross mesh!)
   */
  drawHerasFence(b) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    // Concrete ballast block foot
    this.isoBox(g, b.gx + 0.34, b.gy + 0.34, 0.32, 0.32, 4, 0x94a3b8, 0x64748b, 0x475569, 0, 0x334155);
    // Steel post
    g.moveTo(c.x, c.y - 4).lineTo(c.x, c.y - 22).stroke({ color: 0xe2e8f0, width: 2.5 });

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) {
      const nb = this.world.getBuildingAt(b.gx + dx, b.gy + dy);
      if (nb && (nb.type === 'fence' || nb.type === 'checkpoint')) {
        const nc = this.gridToIso(b.gx + 0.5 + dx * 0.5, b.gy + 0.5 + dy * 0.5);
        // Translucent mesh panel fill
        g.poly([c.x, c.y - 4, nc.x, nc.y - 4, nc.x, nc.y - 21, c.x, c.y - 21])
          .fill({ color: 0xcbd5e1, alpha: 0.25 });
        // Top & bottom tubular steel rails
        g.moveTo(c.x, c.y - 21).lineTo(nc.x, nc.y - 21).stroke({ color: 0xf1f5f9, width: 2.2 });
        g.moveTo(c.x, c.y - 5).lineTo(nc.x, nc.y - 5).stroke({ color: 0x94a3b8, width: 2 });
        // Wire mesh diagonal cross-wires
        g.moveTo(c.x, c.y - 5).lineTo(nc.x, nc.y - 21).stroke({ color: 0xe2e8f0, width: 1, alpha: 0.65 });
        g.moveTo(c.x, c.y - 21).lineTo(nc.x, nc.y - 5).stroke({ color: 0xe2e8f0, width: 1, alpha: 0.65 });
      }
    }
  }

  /**
   * Authentic Detailed Festival Stages (X-braced aluminum lattice truss, curved line-arrays, floor monitors, band with instruments!)
   */
  drawStage(b, night, t) {
    const g = this.worldGfx;
    const cfg = b.stageConfig;
    const beat = b.powered ? this.audio.beatEnergy : 0;
    const isMain = b.type === 'stage_main';
    const isTent = b.type === 'stage_tent';

    // Ground shadow
    const sc = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
    g.ellipse(sc.x, sc.y + 8, b.w * 28, b.h * 15).fill({ color: 0x000000, alpha: 0.24 });

    // 1. Stage Deck with textured planking & side stairs
    const deckH = isMain ? 22 : 15;
    this.isoBox(g, b.gx + 0.08, b.gy + 0.08, b.w - 0.16, b.h - 0.16, deckH, 0x3b4252, 0x1e293b, 0x0f172a, 0);
    // Yellow safety hazard lip + stage stairs on left edge
    this.isoBox(g, b.gx + 0.08, b.gy + 0.08, b.w - 0.16, b.h - 0.16, 2.5, 0xfacc15, 0xeab308, 0xca8a04, deckH - 2.5, null);
    for (let st = 0; st < 3; st++) {
      this.isoBox(g, b.gx - 0.08 - st * 0.08, b.gy + b.h - 0.75, 0.22, 0.55, deckH - st * 5, 0x64748b, 0x334155, 0x1e293b, 0, 0x0f172a);
    }

    // Front floor wedge monitors along front edge
    const monCount = isMain ? 4 : 2;
    for (let m = 0; m < monCount; m++) {
      const mx = b.gx + 0.5 + (m + 0.5) * ((b.w - 1) / monCount);
      this.isoBox(g, mx - 0.14, b.gy + b.h - 0.34, 0.28, 0.18, 4.5, 0x1e293b, 0x0f172a, 0x334155, deckH);
    }

    // 2. Real X-Braced Aluminum Truss Towers (back 2 first!)
    const maxRoofH = isMain ? 70 : isTent ? 56 : 46;
    const roofZ = deckH + lerp(16, maxRoofH, cfg.trussHoist);
    this.drawTrussColumn(g, b.gx + 0.2, b.gy + 0.2, deckH, maxRoofH);
    this.drawTrussColumn(g, b.gx + b.w - 0.2, b.gy + 0.2, deckH, maxRoofH);

    // 3. LED Backdrop Screen in rugged dark truss bezel
    if (cfg.hasScreen) {
      const sc1 = this.gridToIso(b.gx + 0.35, b.gy + 0.25);
      const sc2 = this.gridToIso(b.gx + b.w - 0.35, b.gy + 0.25);
      const scH = isMain ? 42 : 28;
      g.poly([sc1.x, sc1.y - deckH - 5, sc2.x, sc2.y - deckH - 5, sc2.x, sc2.y - deckH - 5 - scH, sc1.x, sc1.y - deckH - 5 - scH])
        .fill(0x090d1f).stroke({ color: 0x64748b, width: 2.5 });

      if (b.powered) {
        const bgCol = [0x090d1f, 0x172554, 0x581c87, 0x064e3b][cfg.screenMode % 4];
        g.poly([sc1.x + 2, sc1.y - deckH - 7, sc2.x - 2, sc2.y - deckH - 7, sc2.x - 2, sc2.y - deckH - 3 - scH, sc1.x + 2, sc1.y - deckH - 3 - scH]).fill(bgCol);
        const midX = (sc1.x + sc2.x) / 2;
        const midY = (sc1.y + sc2.y) / 2 - deckH - 5 - scH / 2;
        if (cfg.screenMode === 0) {
          const cols = [0xef4444, 0xf97316, 0xfacc15, 0x4ade80, 0x38bdf8, 0xf472b6];
          for (let i = -2; i <= 3; i++) {
            const bh = 6 + Math.abs(Math.sin(t * 6.5 + i * 1.1 + beat * 2.5)) * (scH * 0.62);
            g.rect(midX + (i - 0.5) * 7 - 2.5, midY + scH * 0.36 - bh, 5, bh).fill(cols[(i + 2) % cols.length]);
          }
        } else {
          const icons = ['📊', '⭐', '💖', '🚀'];
          this.getLabel(icons[cfg.screenMode % 4], midX, midY, 0xfde047, isMain ? 24 : 17);
        }
      }
    }

    // 4. Band Performing on Stage (drum kit + singer at mic + guitarist!)
    if (b.powered) {
      const dm = this.gridToIso(b.gx + b.w * 0.5, b.gy + b.h * 0.36);
      // Red bass drum + golden cymbal stands
      g.circle(dm.x, dm.y - deckH - 6, 7).fill(0xdc2626).stroke({ color: 0xffffff, width: 1.5 });
      g.circle(dm.x - 9, dm.y - deckH - 13, 3.5).fill(0xfde047);
      g.circle(dm.x + 9, dm.y - deckH - 13, 3.5).fill(0xfde047);

      const band = isMain
        ? [[0.5, 0.34, 0xfacc15, false], [0.28, 0.58, 0x38bdf8, true], [0.5, 0.62, 0xf472b6, false], [0.72, 0.58, 0x4ade80, true]]
        : [[0.35, 0.56, 0x38bdf8, true], [0.62, 0.58, 0xf472b6, false]];
      band.forEach(([fx, fy, col, hasGuitar], idx) => {
        const bp = this.gridToIso(b.gx + b.w * fx, b.gy + b.h * fy);
        const hop = Math.abs(Math.sin(t * 7 + idx)) * (3 + beat * 6);
        g.roundRect(bp.x - 4, bp.y - deckH - 12 - hop, 8, 10, 3).fill(col);
        g.circle(bp.x, bp.y - deckH - 16 - hop, 4).fill(0xfed7aa);
        if (hasGuitar) {
          g.moveTo(bp.x - 5, bp.y - deckH - 6 - hop).lineTo(bp.x + 9, bp.y - deckH - 11 - hop).stroke({ color: 0xef4444, width: 2.5 });
        }
      });
    }

    // 5. Front X-Braced Truss Towers + Curved Line-Array Speaker Hangs
    this.drawTrussColumn(g, b.gx + 0.2, b.gy + b.h - 0.2, deckH, maxRoofH);
    this.drawTrussColumn(g, b.gx + b.w - 0.2, b.gy + b.h - 0.2, deckH, maxRoofH);

    if (cfg.hasSpeakers) {
      const spPulse = beat * 2.5;
      // Dual floor subwoofers with visible woofer cones
      for (const sx of [b.gx + 0.08, b.gx + b.w - 0.48]) {
        this.isoBox(g, sx, b.gy + b.h - 0.52, 0.4, 0.4, 14, 0x1e293b, 0x0f172a, 0x1e293b, deckH);
        const sp = this.gridToIso(sx + 0.2, b.gy + b.h - 0.12);
        g.circle(sp.x, sp.y - deckH - 7, 4 + spPulse * 0.4).fill(0x334155).stroke({ color: 0x38bdf8, width: b.powered ? 1.5 : 0.8 });
        // Hanging curved line-array boxes suspended under the overhead truss!
        for (let k = 0; k < 4; k++) {
          const hy = roofZ - 8 - k * 5.5;
          g.roundRect(sp.x - 7 + k * 0.8, sp.y - hy, 14, 4.5, 1.5).fill(0x0f172a).stroke({ color: 0x64748b, width: 1 });
        }
        if (b.powered && beat > 0.25) {
          this.fxGfx.circle(sp.x, sp.y - deckH - 12, 12 + beat * 16).stroke({ color: 0x38bdf8, width: 2, alpha: beat * 0.65 });
        }
      }
    }

    // 6. Overhead Horizontal Lattice Truss Beams + Weatherproof Canopy Roof
    this.drawTrussBeam(g, b.gx + 0.2, b.gy + b.h - 0.2, b.gx + b.w - 0.2, b.gy + b.h - 0.2, roofZ - 2, 7);
    this.drawTrussBeam(g, b.gx + 0.2, b.gy + 0.2, b.gx + 0.2, b.gy + b.h - 0.2, roofZ - 2, 7);
    this.drawTrussBeam(g, b.gx + b.w - 0.2, b.gy + 0.2, b.gx + b.w - 0.2, b.gy + b.h - 0.2, roofZ - 2, 7);

    if (isTent) {
      const peak = this.isoPyramid(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, roofZ + 6, 30, 0xfacc15, 0xef4444, 0xe11d48, 0x38bdf8, 0xffffff);
      g.moveTo(peak.x, peak.y).lineTo(peak.x, peak.y - 12).stroke({ color: 0xffffff, width: 2 });
      g.poly([peak.x, peak.y - 12, peak.x + 11, peak.y - 9, peak.x, peak.y - 6]).fill(0xfacc15);
    } else if (isMain) {
      this.isoBox(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, 7, 0x1e293b, 0xf59e0b, 0xd97706, roofZ + 4);
      this.isoPyramid(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, roofZ + 11, 18, 0xef4444, 0xdc2626, 0xb91c1c, 0x991b1b, 0xfacc15);
    } else {
      this.isoBox(g, b.gx + 0.05, b.gy + 0.05, b.w - 0.1, b.h - 0.1, 6, 0x0284c7, 0x0369a1, 0x075985, roofZ + 4);
      this.isoPyramid(g, b.gx + 0.05, b.gy + 0.05, b.w - 0.1, b.h - 0.1, roofZ + 10, 12, 0x38bdf8, 0x0284c7, 0x0369a1, 0x075985, 0xffffff);
    }

    // 7. Volumetric Moving-Head Stage Spotlights!
    if (cfg.hasLights && b.powered) {
      const palette = LIGHT_THEMES[cfg.lightTheme % LIGHT_THEMES.length].colors;
      const beamCount = isMain ? 5 : 3;
      const beamAlpha = night > 0.3 ? 0.35 : 0.14;
      for (let i = 0; i < beamCount; i++) {
        const u = (i + 0.5) / beamCount;
        const origin = this.gridToIso(b.gx + b.w * u, b.gy + b.h - 0.2);
        const sweep = Math.sin(t * (2.1 + i * 0.3) + i * 1.3 + b.id) * 60;
        const col = palette[i % palette.length];
        g.circle(origin.x, origin.y - roofZ, 4).fill(col).stroke({ color: 0xffffff, width: 1 });
        this.lightGfx.poly([
          origin.x - 3, origin.y - roofZ,
          origin.x + 3, origin.y - roofZ,
          origin.x + sweep + 28, origin.y + 44,
          origin.x + sweep - 28, origin.y + 44
        ]).fill({ color: col, alpha: beamAlpha });
      }
    }
  }

  drawBackstage(b, night) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.1, b.gy + 0.12, 1.3, 1.3, 18, 0xf8fafc, 0xe2e8f0, 0xcbd5e1, 0);
    this.isoPyramid(g, b.gx + 0.08, b.gy + 0.1, 1.34, 1.34, 18, 22, 0x0284c7, 0x0369a1, 0x38bdf8, 0x075985, 0xffffff);

    // Stacked aluminum-edged road flight cases
    this.isoBox(g, b.gx + 0.15, b.gy + 1.52, 0.45, 0.35, 8, 0x334155, 0x1e293b, 0x0f172a, 0, 0xe2e8f0);
    this.isoBox(g, b.gx + 0.68, b.gy + 1.55, 0.4, 0.32, 6, 0x334155, 0x1e293b, 0x0f172a, 0, 0xe2e8f0);

    // Real detailed Rock Tour Bus parked beside the tent!
    this.drawCoachBus(b.gx + b.w - 0.72, b.gy + b.h * 0.52, 0x0284c7, night, b.h >= b.w);
  }

  drawFOH(b, night, t) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.12, b.gy + 0.12, 1.76, 1.76, 4, 0x475569, 0x334155, 0x1e293b, 0);
    this.drawTrussColumn(g, b.gx + 0.2, b.gy + 0.2, 4, 34, 3);
    this.drawTrussColumn(g, b.gx + 1.8, b.gy + 0.2, 4, 34, 3);
    this.drawTrussColumn(g, b.gx + 0.2, b.gy + 1.8, 4, 34, 3);
    this.drawTrussColumn(g, b.gx + 1.8, b.gy + 1.8, 4, 34, 3);

    this.isoBox(g, b.gx + 0.15, b.gy + 0.15, 1.7, 1.7, 4, 0x334155, 0x1e293b, 0x0f172a, 14);
    this.isoBox(g, b.gx + 0.45, b.gy + 0.5, 1.1, 0.85, 8, 0x0f172a, 0x1e293b, 0x334155, 18);

    if (b.powered) {
      const c = this.gridToIso(b.gx + 1.0, b.gy + 1.0);
      const cols = [0x4ade80, 0x38bdf8, 0xfacc15, 0xf472b6];
      cols.forEach((col, i) => {
        const a = 0.5 + 0.5 * Math.sin(t * 7 + i);
        g.circle(c.x - 10 + i * 7, c.y - 26, 2.5).fill({ color: col, alpha: a });
      });
      if (night > 0.3) this.lightGfx.circle(c.x, c.y - 26, 26).fill({ color: 0x38bdf8, alpha: 0.22 });
    }

    // Rotation-safe pitched orange/white festival canopy roof
    this.isoPyramid(g, b.gx + 0.08, b.gy + 0.08, 1.84, 1.84, 38, 18, 0xf97316, 0xea580c, 0xfb923c, 0xc2410c, 0xffffff);
  }

  drawSpeakerTower(b, t) {
    const g = this.worldGfx;
    const beat = b.powered ? this.audio.beatEnergy : 0;
    // Concrete ballast blocks + floor subwoofers
    this.isoBox(g, b.gx + 0.14, b.gy + 0.14, 0.72, 0.72, 6, 0x94a3b8, 0x64748b, 0x475569, 0);
    this.drawTrussColumn(g, b.gx + 0.5, b.gy + 0.5, 6, 44, 4);
    // Curved 4-box hanging line array with glowing cyan speaker cones
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    for (let k = 0; k < 4; k++) {
      g.roundRect(c.x - 10 + k * 0.6, c.y - 48 + k * 6, 20, 5, 1.5)
        .fill(0x0f172a).stroke({ color: b.powered ? 0x38bdf8 : 0x475569, width: 1.2 });
    }
    if (b.powered && beat > 0.25) {
      this.fxGfx.circle(c.x, c.y - 38, 12 + beat * 18).stroke({ color: 0x38bdf8, width: 2, alpha: beat * 0.7 });
    }
  }

  drawScreenTower(b, t) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.1, b.gy + 0.25, b.w - 0.2, b.h - 0.5, 5, 0x64748b, 0x475569, 0x334155, 0);
    this.drawTrussColumn(g, b.gx + b.w * 0.28, b.gy + b.h * 0.5, 5, 22, 3);
    this.drawTrussColumn(g, b.gx + b.w * 0.72, b.gy + b.h * 0.5, 5, 22, 3);
    this.isoBox(g, b.gx + 0.06, b.gy + 0.22, b.w - 0.12, b.h - 0.44, 34, 0x0f172a, 0x1e293b, 0x0f172a, 24, 0x94a3b8);
    if (b.powered) {
      const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
      const colors = [0x38bdf8, 0xf472b6, 0xfacc15, 0x4ade80];
      for (let i = -2; i <= 2; i++) {
        const bh = 6 + Math.abs(Math.sin(t * 6 + i + b.id)) * 18;
        g.rect(c.x + i * 7 - 2, c.y - 30 - bh, 5, bh).fill(colors[(i + 2) % colors.length]);
      }
    }
  }

  drawLightTower(b, night, t) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.18, b.gy + 0.18, 0.64, 0.64, 6, 0x94a3b8, 0x64748b, 0x475569, 0);
    this.drawTrussColumn(g, b.gx + 0.5, b.gy + 0.5, 6, 52, 3.8);
    const top = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    // T-bar crossbar with 4 moving-head fixtures
    g.moveTo(top.x - 14, top.y - 58).lineTo(top.x + 14, top.y - 58).stroke({ color: 0xe2e8f0, width: 3.5 });
    const cols = [0x38bdf8, 0xfacc15, 0xf472b6, 0x4ade80];
    for (let i = 0; i < 4; i++) {
      const fx = top.x - 10 + i * 6.8;
      g.circle(fx, top.y - 56, 3).fill(b.powered ? cols[(i + b.id) % 4] : 0x334155);
    }
    if (b.powered) {
      const sweep = Math.sin(t * 2.4 + b.id) * 65;
      const col = cols[b.id % 4];
      this.lightGfx.poly([
        top.x - 6, top.y - 56, top.x + 6, top.y - 56,
        top.x + sweep + 36, top.y + 34, top.x + sweep - 36, top.y + 34
      ]).fill({ color: col, alpha: night > 0.3 ? 0.36 : 0.14 });
    }
  }

  drawCheckpoint(b, t) {
    const g = this.worldGfx;
    // Open steel entrance portal truss columns + twin scanner kiosks!
    this.drawTrussColumn(g, b.gx + 0.16, b.gy + 0.16, 0, 34, 3.5);
    this.drawTrussColumn(g, b.gx + b.w - 0.16, b.gy + b.h - 0.16, 0, 34, 3.5);
    // Yellow wristband scanner pedestals
    this.isoBox(g, b.gx + 0.25, b.gy + 0.25, 0.32, 0.32, 13, 0xfacc15, 0xf59e0b, 0xd97706, 0);
    this.isoBox(g, b.gx + b.w - 0.57, b.gy + b.h - 0.57, 0.32, 0.32, 13, 0xfacc15, 0xf59e0b, 0xd97706, 0);
    // Overhead blue festival entrance gantry banner
    this.isoBox(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, 10, 0x0284c7, 0x0369a1, 0x075985, 32, 0xffffff);
    if (b.powered) {
      const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
      const blink = Math.sin(t * 6) > 0 ? 0x4ade80 : 0x15803d;
      g.circle(c.x, c.y - 38, 4.5).fill(blink).stroke({ color: 0xffffff, width: 1.2 });
    }
  }

  drawWasteStation(b) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.06, b.gy + 0.08, 0.88, 0.84, 3, 0x64748b, 0x475569, 0x334155, 0);
    // 3 individual recycling bins with dark drop hoods
    const bins = [[0.1, 0x22c55e, 0x15803d], [0.38, 0x38bdf8, 0x0369a1], [0.66, 0xf59e0b, 0xb45309]];
    for (const [ox, topC, sideC] of bins) {
      this.isoBox(g, b.gx + ox, b.gy + 0.2, 0.24, 0.55, 13, topC, sideC, sideC, 3);
      this.isoBox(g, b.gx + ox, b.gy + 0.2, 0.24, 0.28, 4, 0x0f172a, topC, sideC, 16);
    }
    // Little wooden/green shelter canopy over the sorting island
    this.isoBox(g, b.gx + 0.08, b.gy + 0.12, 0.84, 0.72, 3, 0x16a34a, 0x15803d, 0x166534, 24, 0xffffff);
  }

  drawFoodStall(b, night) {
    const g = this.worldGfx;
    // Wooden serving counter & open booth
    this.isoBox(g, b.gx + 0.08, b.gy + 0.12, b.w - 0.16, b.h - 0.24, 11, 0xfef3c7, 0xd97706, 0xb45309, 0);
    this.isoBox(g, b.gx + 0.16, b.gy + 0.18, b.w - 0.32, b.h - 0.36, 10, 0x1e293b, 0x0f172a, 0x1e293b, 11);
    // Classic red & white striped awning stripes!
    const stripes = 5;
    for (let i = 0; i < stripes; i++) {
      const col = i % 2 === 0 ? 0xef4444 : 0xffffff;
      const sx = b.w >= b.h ? b.gx + 0.04 + (i / stripes) * (b.w - 0.08) : b.gx + 0.04;
      const sy = b.w >= b.h ? b.gy + 0.04 : b.gy + 0.04 + (i / stripes) * (b.h - 0.08);
      const sw = b.w >= b.h ? (b.w - 0.08) / stripes : b.w - 0.08;
      const sh = b.w >= b.h ? b.h - 0.08 : (b.h - 0.08) / stripes;
      this.isoBox(g, sx, sy, sw, sh, 6, col, col, lerpHex(col, 0x0f172a, 0.15), 21, null);
    }
    // Cute giant ice-cream cone roof topper!
    const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
    g.poly([c.x - 5, c.y - 34, c.x + 5, c.y - 34, c.x, c.y - 25]).fill(0xf59e0b);
    g.circle(c.x, c.y - 37, 5.5).fill(0xf9a8d4).stroke({ color: 0xffffff, width: 1 });
    if (b.powered && night > 0.3) {
      this.lightGfx.circle(c.x, c.y - 16, 30).fill({ color: 0xfde047, alpha: 0.25 });
    }
  }

  drawToilet(b) {
    const g = this.worldGfx;
    const cols = [0x38bdf8, 0x2dd4bf, 0xfacc15];
    for (let i = 0; i < 3; i++) {
      const ox = b.w > b.h ? i * 0.62 + 0.08 : 0.15;
      const oy = b.w > b.h ? 0.15 : i * 0.62 + 0.08;
      this.isoBox(g, b.gx + ox, b.gy + oy, 0.5, 0.5, 20, cols[i], cols[i], lerpHex(cols[i], 0x0f172a, 0.22), 0);
      // White pitched fiberglass toilet roof
      this.isoBox(g, b.gx + ox - 0.02, b.gy + oy - 0.02, 0.54, 0.54, 3, 0xffffff, 0xe2e8f0, 0xcbd5e1, 20, 0x64748b);
      const dp = this.gridToIso(b.gx + ox + 0.25, b.gy + oy + 0.5);
      g.rect(dp.x - 4, dp.y - 16, 8, 14).stroke({ color: 0x0f172a, width: 1.2, alpha: 0.55 });
    }
  }

  drawCamping(b, night) {
    const g = this.worldGfx;
    const tents = [[0.2, 0.2, 0xf97316], [1.1, 0.25, 0x38bdf8], [0.55, 1.1, 0x4ade80]];
    for (const [ox, oy, col] of tents) {
      const dark = lerpHex(col, 0x0f172a, 0.28);
      const mid = lerpHex(col, 0x0f172a, 0.14);
      this.isoPyramid(g, b.gx + ox, b.gy + oy, 0.72, 0.72, 0, 21, col, dark, mid, dark, 0x0f172a);
      if (night > 0.4) {
        const c = this.gridToIso(b.gx + ox + 0.36, b.gy + oy + 0.36);
        this.lightGfx.circle(c.x, c.y - 6, 12).fill({ color: 0xfef08a, alpha: 0.22 });
      }
    }
  }

  drawFerrisWheel(b, night, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
    const hubY = c.y - 72;
    const R = 50;

    this.isoBox(g, b.gx + 0.25, b.gy + 0.25, b.w - 0.5, b.h - 0.5, 6, 0x475569, 0x334155, 0x1e293b, 0);
    // Steel A-frame legs
    g.moveTo(c.x - 34, c.y - 4).lineTo(c.x, hubY).lineTo(c.x + 34, c.y - 4).stroke({ color: 0xe2e8f0, width: 5.5 });
    g.moveTo(c.x - 22, c.y - 18).lineTo(c.x + 22, c.y - 18).stroke({ color: 0x94a3b8, width: 2.5 });

    const spinRate = b.powered ? (0.55 + (b.ferrisBoost || 0) * 1.6) : 0;
    const angle0 = t * spinRate + b.id;
    const rimCol = b.powered ? 0xfacc15 : 0x94a3b8;
    g.circle(c.x, hubY, R).stroke({ color: rimCol, width: 4.5 });
    g.circle(c.x, hubY, R * 0.64).stroke({ color: 0xffffff, width: 2, alpha: 0.75 });

    const cabinCols = [0xef4444, 0x38bdf8, 0x4ade80, 0xf472b6, 0xfacc15, 0xa855f7, 0xfb923c, 0x2dd4bf, 0x60a5fa, 0xfb7185];
    for (let i = 0; i < 10; i++) {
      const a = angle0 + (i / 10) * Math.PI * 2;
      const gx = c.x + Math.cos(a) * R;
      const gy = hubY + Math.sin(a) * R;
      g.moveTo(c.x, hubY).lineTo(gx, gy).stroke({ color: 0xcbd5e1, width: 1.6 });
      // Roofed passenger gondola
      g.roundRect(gx - 6.5, gy, 13, 10, 3).fill(cabinCols[i]).stroke({ color: 0xffffff, width: 1.2 });
      g.rect(gx - 4.5, gy + 2, 9, 4).fill(night > 0.35 && b.powered ? 0xfef9c3 : 0x0f172a);
    }
    g.circle(c.x, hubY, 9).fill(0xef4444).stroke({ color: 0xfacc15, width: 2.5 });
    if (b.powered && night > 0.25) {
      this.lightGfx.circle(c.x, hubY, R + 18).fill({ color: 0xfacc15, alpha: 0.18 });
    }
  }

  drawFireworksRamp(b) {
    const g = this.worldGfx;
    this.isoBox(g, b.gx + 0.14, b.gy + 0.14, 0.72, 0.72, 9, 0x334155, 0xef4444, 0xb91c1c, 0);
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    const cols = [0xfacc15, 0x38bdf8, 0xf472b6, 0x4ade80];
    for (let i = 0; i < 4; i++) {
      const ox = -9 + i * 6;
      g.rect(c.x + ox - 2, c.y - 21, 4, 12).fill(0xe2e8f0).stroke({ color: 0x0f172a, width: 0.8 });
      g.poly([c.x + ox - 3.5, c.y - 21, c.x + ox + 3.5, c.y - 21, c.x + ox, c.y - 28]).fill(cols[i]);
    }
  }

  drawTree(b, night, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    const sway = Math.sin(t * 2 + b.gx) * 1.4;
    g.ellipse(c.x, c.y + 2, 13, 6).fill({ color: 0x000000, alpha: 0.22 });
    g.roundRect(c.x - 3.5, c.y - 17, 7, 17, 2).fill(0x78350f);
    const leafDark = lerpHex(0x1b7a3d, 0x113d27, night);
    const leafMid = lerpHex(0x27a352, 0x185738, night);
    const leafHi = lerpHex(0x42cc6c, 0x24734a, night);
    g.circle(c.x - 8 + sway, c.y - 18, 10).fill(leafDark);
    g.circle(c.x + 8 + sway, c.y - 18, 10).fill(leafDark);
    g.circle(c.x + sway, c.y - 25, 14).fill(leafMid);
    g.circle(c.x - 4 + sway, c.y - 29, 8.5).fill(leafHi);
  }

  // ---- DETAILED VEHICLES & CROWD ----
  drawTechForklift(tr, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(tr.x, tr.y);
    g.ellipse(c.x, c.y + 3, 14, 7).fill({ color: 0x000000, alpha: 0.25 });
    // Wheels
    g.circle(c.x - 6, c.y - 1, 3.5).fill(0x0f172a);
    g.circle(c.x + 6, c.y - 1, 3.5).fill(0x0f172a);
    // Yellow forklift chassis + rollcage cab
    this.isoBox(g, tr.x - 0.3, tr.y - 0.3, 0.6, 0.6, 8, 0xfacc15, 0xf59e0b, 0xd97706, 3);
    this.isoBox(g, tr.x - 0.22, tr.y - 0.22, 0.44, 0.44, 9, 0x334155, 0xbae6fd, 0x0f172a, 11);
    // Black road case carried on front forks!
    this.isoBox(g, tr.x + 0.22, tr.y - 0.16, 0.32, 0.32, 6, 0x334155, 0x0f172a, 0x1e293b, 5, 0xe2e8f0);
    // Flashing orange safety beacon
    const flash = Math.sin(t * 14) > 0;
    g.circle(c.x, c.y - 22, 3.2).fill(flash ? 0xf97316 : 0xfef08a);
  }

  drawSweeper(sw, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(sw.x, sw.y);
    g.ellipse(c.x, c.y + 3, 15, 7).fill({ color: 0x000000, alpha: 0.25 });
    g.circle(c.x - 6, c.y - 1, 3.5).fill(0x0f172a);
    g.circle(c.x + 6, c.y - 1, 3.5).fill(0x0f172a);
    this.isoBox(g, sw.x - 0.32, sw.y - 0.32, 0.64, 0.64, 12, 0xffffff, 0xf97316, 0xea580c, 3);
    this.isoBox(g, sw.x - 0.24, sw.y - 0.24, 0.48, 0.48, 5, 0x38bdf8, 0x0f172a, 0x0f172a, 10, null);
    const r = 6.5 + Math.sin(sw.brushAngle) * 1.6;
    g.circle(c.x - 7, c.y + 2, r).fill({ color: 0x4ade80, alpha: 0.88 }).stroke({ color: 0xffffff, width: 1 });
    g.circle(c.x + 7, c.y + 2, r).fill({ color: 0xfacc15, alpha: 0.88 }).stroke({ color: 0xffffff, width: 1 });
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

    g.circle(p.x, p.y + 1, 3.6).fill({ color: 0x000000, alpha: 0.24 });
    g.roundRect(p.x - 3.5, y - 9, 7, 9, 2).fill(guest.shirt);
    g.circle(p.x, y - 12, 3.4).fill(0xfed7aa);
    if (guest.hat) g.circle(p.x, y - 14.5, 3).fill(guest.hat);
    if (guest.bubble) this.getLabel(guest.bubble, p.x, y - 24, 0xffffff, 13);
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
