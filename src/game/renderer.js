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
    this.camRot = 0; // 0 = N, 1 = Ø, 2 = S, 3 = V
    this.hoverTile = null;
    this.previewLine = [];
    this.activeTool = 'select';
    this.activeRot = 0;
    this.selectedBuildingId = null;

    this.labelPool = [];
    this.usedLabels = 0;

    // Seed organic meadow wildflowers, grass tufts & pond lily pads
    this.wildflowers = Array.from({ length: 58 }, (_, i) => ({
      gx: 2.4 + ((i * 17.37) % 24.8),
      gy: 1.2 + ((i * 11.73) % 25.4),
      col: [0xfef08a, 0xf9a8d4, 0xffffff, 0xbae6fd, 0xfde047][i % 5],
      kind: i % 3 === 0 ? 'tuft' : 'flower'
    }));

    this.pebbles = Array.from({ length: 75 }, (_, i) => ({
      ox: 0.14 + ((i * 37) % 72) / 100,
      oy: 0.14 + ((i * 53) % 72) / 100,
      r: 1.1 + (i % 3) * 0.45,
      col: [0xc2a87e, 0xe7d6b5, 0xa8916b][i % 3]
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

  viewBoundsRect(gx, gy, w, h) {
    const c0 = this.toViewGrid(gx, gy);
    const c1 = this.toViewGrid(gx + w, gy);
    const c2 = this.toViewGrid(gx + w, gy + h);
    const c3 = this.toViewGrid(gx, gy + h);
    return {
      vx0: Math.min(c0.vx, c1.vx, c2.vx, c3.vx),
      vx1: Math.max(c0.vx, c1.vx, c2.vx, c3.vx),
      vy0: Math.min(c0.vy, c1.vy, c2.vy, c3.vy),
      vy1: Math.max(c0.vy, c1.vy, c2.vy, c3.vy)
    };
  }

  vIso(vx, vy) {
    return {
      x: (vx - vy) * (TILE_W / 2),
      y: (vx + vy) * (TILE_H / 2)
    };
  }

  rotateMap(delta = 1) {
    const w = this.mountEl.clientWidth || 1280;
    const h = this.mountEl.clientHeight || 760;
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

  /**
   * Frame a selected stage cleanly in the visible left/center area so the right-side drawer never covers it!
   */
  focusStageForDrawer(stage) {
    const w = this.mountEl.clientWidth || 1280;
    const h = this.mountEl.clientHeight || 760;
    const p = this.gridToIso(stage.gx + stage.w * 0.5, stage.gy + stage.h * 0.5);
    this.cam.zoom = Math.max(this.cam.zoom, 1.05);
    const targetScreenX = Math.max(200, (w - 336) * 0.5);
    const targetScreenY = h * 0.55;
    this.cam.x = targetScreenX - p.x * this.cam.zoom;
    this.cam.y = targetScreenY - p.y * this.cam.zoom;
  }

  /**
   * Sort an array of multi-part building sub-objects back-to-front in current rotated view-space!
   * Each entry needs { gx, gy, w, h, draw }.
   */
  sortSubParts(parts) {
    const enriched = parts.map(p => {
      const r = this.viewBoundsRect(p.gx, p.gy, p.w, p.h);
      return { ...p, ...r, depth: (r.vx0 + r.vx1 + r.vy0 + r.vy1) * 0.5 };
    });
    enriched.sort((a, b) => a.depth - b.depth);
    return enriched;
  }

  gridToIso(gx, gy) {
    const { vx, vy } = this.toViewGrid(gx, gy);
    return this.vIso(vx, vy);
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

  drawContactShadow(g, gx, gy, w, h, offsetX = 5, offsetY = 4, alpha = 0.24) {
    const { vx0, vx1, vy0, vy1 } = this.viewBoundsRect(gx, gy, w, h);
    const b0 = this.vIso(vx0, vy0);
    const b1 = this.vIso(vx1, vy0);
    const b2 = this.vIso(vx1, vy1);
    const b3 = this.vIso(vx0, vy1);
    g.poly([
      b0.x + offsetX, b0.y + offsetY,
      b1.x + offsetX, b1.y + offsetY,
      b2.x + offsetX, b2.y + offsetY,
      b3.x + offsetX, b3.y + offsetY
    ]).fill({ color: 0x050b14, alpha });
  }

  isoBox(g, gx, gy, w, h, elev, topCol, leftCol, rightCol, z0 = 0, outline = 0x0f172a) {
    const { vx0, vx1, vy0, vy1 } = this.viewBoundsRect(gx, gy, w, h);
    const b0 = this.vIso(vx0, vy0);
    const b1 = this.vIso(vx1, vy0);
    const b2 = this.vIso(vx1, vy1);
    const b3 = this.vIso(vx0, vy1);
    const z1 = z0 + elev;

    // Front-left face (b3 -> b2)
    g.poly([b3.x, b3.y - z0, b2.x, b2.y - z0, b2.x, b2.y - z1, b3.x, b3.y - z1]);
    g.fill(leftCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.05, alpha: 0.4 });

    // Front-right face (b2 -> b1)
    g.poly([b2.x, b2.y - z0, b1.x, b1.y - z0, b1.x, b1.y - z1, b2.x, b2.y - z1]);
    g.fill(rightCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.05, alpha: 0.4 });

    // Top face
    g.poly([b0.x, b0.y - z1, b1.x, b1.y - z1, b2.x, b2.y - z1, b3.x, b3.y - z1]);
    g.fill(topCol);
    if (outline !== null) g.stroke({ color: outline, width: 1.0, alpha: 0.32 });

    return { b0, b1, b2, b3, vx0, vx1, vy0, vy1 };
  }

  isoPyramid(g, gx, gy, w, h, zBase, peakH, colLeft, colRight, colBackL, colBackR, strokeCol = 0xffffff) {
    const { vx0, vx1, vy0, vy1 } = this.viewBoundsRect(gx, gy, w, h);
    const b0 = this.vIso(vx0, vy0);
    const b1 = this.vIso(vx1, vy0);
    const b2 = this.vIso(vx1, vy1);
    const b3 = this.vIso(vx0, vy1);
    const pc = this.vIso((vx0 + vx1) / 2, (vy0 + vy1) / 2);
    const peakY = pc.y - zBase - peakH;

    g.poly([b0.x, b0.y - zBase, b1.x, b1.y - zBase, pc.x, peakY]).fill(colBackR);
    g.poly([b0.x, b0.y - zBase, b3.x, b3.y - zBase, pc.x, peakY]).fill(colBackL);
    g.poly([b3.x, b3.y - zBase, b2.x, b2.y - zBase, pc.x, peakY]).fill(colLeft);
    if (strokeCol !== null) g.stroke({ color: strokeCol, width: 1.2, alpha: 0.7 });
    g.poly([b2.x, b2.y - zBase, b1.x, b1.y - zBase, pc.x, peakY]).fill(colRight);
    if (strokeCol !== null) g.stroke({ color: strokeCol, width: 1.2, alpha: 0.7 });
    return { x: pc.x, y: peakY };
  }

  drawTrussColumn(g, gx, gy, z0, height, halfW = 4.2) {
    const p = this.gridToIso(gx, gy);
    const x = p.x;
    const y0 = p.y - z0;
    const y1 = y0 - height;
    // Steel baseplate foot
    g.ellipse(x, y0 + 1, halfW + 2.2, 2.6).fill(0x475569).stroke({ color: 0x1e293b, width: 0.9 });
    // Main aluminum chords
    g.moveTo(x - halfW, y0).lineTo(x - halfW, y1).stroke({ color: 0xf1f5f9, width: 2.2 });
    g.moveTo(x + halfW, y0).lineTo(x + halfW, y1).stroke({ color: 0x94a3b8, width: 2.2 });
    g.moveTo(x, y0 - 2).lineTo(x, y1 - 2).stroke({ color: 0x64748b, width: 1.2, alpha: 0.7 });
    const segs = Math.max(3, Math.floor(height / 11));
    const step = height / segs;
    for (let i = 0; i < segs; i++) {
      const sy0 = y0 - i * step;
      const sy1 = sy0 - step;
      g.moveTo(x - halfW, sy0).lineTo(x + halfW, sy1).stroke({ color: 0xdbeafe, width: 1.2, alpha: 0.85 });
      g.moveTo(x + halfW, sy0).lineTo(x - halfW, sy1).stroke({ color: 0x94a3b8, width: 1.1 });
    }
  }

  drawTrussBeam(g, gx1, gy1, gx2, gy2, z, beamH = 7) {
    const a = this.gridToIso(gx1, gy1);
    const b = this.gridToIso(gx2, gy2);
    g.moveTo(a.x, a.y - z).lineTo(b.x, b.y - z).stroke({ color: 0xe2e8f0, width: 2.2 });
    g.moveTo(a.x, a.y - z - beamH).lineTo(b.x, b.y - z - beamH).stroke({ color: 0xf8fafc, width: 2.3 });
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

  /**
   * Find the stage a standalone LED Screen or Light Tower is linked to via blue Lydkabel!
   */
  findSyncedStage(b) {
    if (b.linkedStageId) {
      const linked = this.world.getBuildingById(b.linkedStageId);
      if (linked && CATALOG[linked.type]?.isStage && linked.stageConfig) return linked;
    }
    if (!b.signaled) return null;
    const cx = b.gx + b.w * 0.5;
    const cy = b.gy + b.h * 0.5;
    let bestPowered = null, bestPDist = Infinity;
    for (const s of this.world.buildings) {
      if (!CATALOG[s.type]?.isStage || !s.stageConfig || !s.powered) continue;
      const d = Math.hypot((s.gx + s.w * 0.5) - cx, (s.gy + s.h * 0.5) - cy);
      if (d < bestPDist) { bestPDist = d; bestPowered = s; }
    }
    return bestPowered;
  }

  /**
   * True perspective-projected isometric LED wall renderer!
   * Draws bezel + live animated vector graphics STRICTLY INSIDE the quad [pA..pB] x [zBot..zTop]
   * at ANY map rotation and ANY zoom level. Shows SMPTE color test bars when powered without signal!
   */
  drawLedQuad(g, pA, pB, zBot, zTop, powered, screenMode, palette, t, beat, night, hasSignal = true) {
    // Always orient left-to-right on screen so graphics never mirror or invert on rotation
    const L = pA.x <= pB.x ? pA : pB;
    const R = pA.x <= pB.x ? pB : pA;

    const pt = (u, v) => ({
      x: lerp(L.x, R.x, u),
      y: lerp(L.y, R.y, u) - lerp(zBot, zTop, v)
    });

    // Helper: draw filled polygon from list of [u, v] coords clamped inside screen [0.05..0.95]
    const drawPolyUV = (uvs, fillCol, alpha = 1, strokeCol = null, strokeW = 1) => {
      const flat = [];
      for (const [u, v] of uvs) {
        const cu = Math.max(0.05, Math.min(0.95, u));
        const cv = Math.max(0.07, Math.min(0.93, v));
        const p = pt(cu, cv);
        flat.push(p.x, p.y);
      }
      g.poly(flat).fill({ color: fillCol, alpha });
      if (strokeCol !== null) g.stroke({ color: strokeCol, width: strokeW, alpha });
    };

    // 1. Rugged matte-black aluminum LED cabinet frame
    const f0 = pt(0, 0), f1 = pt(1, 0), f2 = pt(1, 1), f3 = pt(0, 1);
    g.poly([f0.x, f0.y, f1.x, f1.y, f2.x, f2.y, f3.x, f3.y])
      .fill(0x0b1120).stroke({ color: 0x64748b, width: 2.2 });

    // 2. Inner active LED display panel
    const i0 = pt(0.045, 0.065), i1 = pt(0.955, 0.065), i2 = pt(0.955, 0.935), i3 = pt(0.045, 0.935);
    const mode = ((screenMode || 0) % 4 + 4) % 4;

    if (!powered) {
      g.poly([i0.x, i0.y, i1.x, i1.y, i2.x, i2.y, i3.x, i3.y]).fill(0x111827);
      for (const u of [0.34, 0.66]) {
        const a = pt(u, 0.07), b = pt(u, 0.93);
        g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: 0x1f2937, width: 1 });
      }
      const mL = pt(0.05, 0.5), mR = pt(0.95, 0.5);
      g.moveTo(mL.x, mL.y).lineTo(mR.x, mR.y).stroke({ color: 0x1f2937, width: 1 });
      return;
    }

    // Powered, but waiting for blue Lydkabel signal -> TV SMPTE Color Test Bars!
    if (!hasSignal) {
      const testCols = [0xe2e8f0, 0xfacc15, 0x22d3ee, 0x4ade80, 0xe879f9, 0xef4444, 0x2563eb];
      const nBars = testCols.length;
      for (let i = 0; i < nBars; i++) {
        const u0 = 0.05 + (i / nBars) * 0.9;
        const u1 = 0.05 + ((i + 1) / nBars) * 0.9;
        drawPolyUV([[u0, 0.24], [u1, 0.24], [u1, 0.92], [u0, 0.92]], testCols[i], 0.88);
      }
      drawPolyUV([[0.05, 0.08], [0.95, 0.08], [0.95, 0.24], [0.05, 0.24]], 0x0f172a, 0.95);
      // Blinking blue waiting-for-signal dot
      const blink = 0.4 + 0.6 * Math.abs(Math.sin(t * 4));
      const dot = pt(0.5, 0.16);
      g.circle(dot.x, dot.y, 2.5).fill({ color: 0x38bdf8, alpha: blink });
      return;
    }

    const bgCols = [0x091124, 0x0f1d45, 0x3b0764, 0x042f2e];
    g.poly([i0.x, i0.y, i1.x, i1.y, i2.x, i2.y, i3.x, i3.y]).fill(bgCols[mode]);

    const pal = palette && palette.length >= 3 ? palette : [0x38bdf8, 0xfacc15, 0xf472b6, 0x4ade80];

    if (mode === 0) {
      // 📊 EQUALIZER: 8 vibrant perspective-skewed spectrum bars + white peak caps!
      const barCount = 8;
      const barCols = [0xef4444, 0xf97316, 0xfacc15, 0x4ade80, 0x2dd4bf, 0x38bdf8, 0x818cf8, 0xf472b6];
      for (let i = 0; i < barCount; i++) {
        const u0 = 0.08 + i * (0.84 / barCount);
        const u1 = u0 + (0.84 / barCount) * 0.72;
        const amp = 0.22 + 0.58 * Math.abs(Math.sin(t * 5.8 + i * 0.95 + beat * 2.2));
        const vTop = 0.1 + amp * 0.76;
        drawPolyUV([[u0, 0.1], [u1, 0.1], [u1, vTop], [u0, vTop]], barCols[i % barCols.length], 0.96);
        // Peak hold bright bar cap
        const peakV = Math.min(0.89, vTop + 0.06);
        drawPolyUV([[u0, vTop + 0.02], [u1, vTop + 0.02], [u1, peakV], [u0, peakV]], 0xffffff, 0.92);
      }
    } else if (mode === 1) {
      // ⭐ STJERNER: Rotating golden 5-point center star + twinkling side stars!
      const drawStar = (cu, cv, ru, rv, rot, col, coreCol) => {
        const pts = [];
        for (let i = 0; i < 10; i++) {
          const ang = rot + (i * Math.PI) / 5;
          const rad = i % 2 === 0 ? 1.0 : 0.44;
          pts.push([cu + Math.cos(ang) * ru * rad, cv + Math.sin(ang) * rv * rad]);
        }
        drawPolyUV(pts, col, 0.98, 0xffffff, 0.9);
        if (coreCol) {
          const inner = pts.map(([u, v]) => [lerp(cu, u, 0.45), lerp(cv, v, 0.45)]);
          drawPolyUV(inner, coreCol, 0.9);
        }
      };
      // Subtle glow stripes behind stars
      drawPolyUV([[0.06, 0.1], [0.94, 0.1], [0.94, 0.3], [0.06, 0.3]], pal[0], 0.16);
      const pulse = 1 + beat * 0.18 + Math.sin(t * 4) * 0.06;
      drawStar(0.5, 0.52, 0.21 * pulse, 0.31 * pulse, t * 1.4, 0xfacc15, 0xfef9c3);
      const p2 = 0.8 + 0.25 * Math.sin(t * 6.5 + 1.2);
      drawStar(0.2, 0.72, 0.095 * p2, 0.145 * p2, -t * 2.1, 0x38bdf8, 0xffffff);
      const p3 = 0.8 + 0.25 * Math.sin(t * 6.5 + 3.1);
      drawStar(0.81, 0.32, 0.095 * p3, 0.145 * p3, -t * 1.8, 0xf472b6, 0xffffff);
      // Twinkling sparkles
      const sp = pt(0.24, 0.26);
      g.circle(sp.x, sp.y, 1.8).fill(0xffffff);
      const sp2 = pt(0.78, 0.74);
      g.circle(sp2.x, sp2.y, 1.8).fill(0xfef08a);
    } else if (mode === 2) {
      // 💖 HJERTER: Pulsing vector heart + concentric beat wave rings!
      const beatScale = 0.86 + beat * 0.22 + Math.abs(Math.sin(t * 4.2)) * 0.12;
      // Expanding wave ring in UV space
      const ringPhase = (t * 0.9) % 1;
      const ringPts = [];
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        ringPts.push(pt(
          Math.max(0.06, Math.min(0.94, 0.5 + Math.cos(a) * (0.14 + ringPhase * 0.32))),
          Math.max(0.08, Math.min(0.92, 0.52 + Math.sin(a) * (0.18 + ringPhase * 0.36)))
        ));
      }
      const rFlat = [];
      ringPts.forEach(p => rFlat.push(p.x, p.y));
      g.poly(rFlat).stroke({ color: 0xf472b6, width: 1.5, alpha: (1 - ringPhase) * 0.75 });

      // Smooth parametric heart curve mapped inside the LED quad
      const heartUV = [];
      const steps = 20;
      for (let i = 0; i < steps; i++) {
        const th = (i / steps) * Math.PI * 2;
        const hx = 16 * Math.pow(Math.sin(th), 3);
        const hy = 13 * Math.cos(th) - 5 * Math.cos(2 * th) - 2 * Math.cos(3 * th) - Math.cos(4 * th);
        heartUV.push([0.5 + (hx / 18) * 0.22 * beatScale, 0.53 + (hy / 16) * 0.28 * beatScale]);
      }
      drawPolyUV(heartUV, 0xec4899, 0.98, 0xfbcfe8, 1.3);
      // Inner highlight heart
      const innerHeart = heartUV.map(([u, v]) => [lerp(0.5, u, 0.52), lerp(0.56, v, 0.52)]);
      drawPolyUV(innerHeart, 0xf9a8d4, 0.85);
    } else {
      // 🚀 RAKET & LASER: Sweeping neon laser rays + animated flying vector rocket!
      const sweep = Math.sin(t * 2.8) * 0.28;
      // Neon laser beams from bottom corners
      const bl = pt(0.1, 0.1), br = pt(0.9, 0.1);
      const t1 = pt(0.35 + sweep, 0.9), t2 = pt(0.65 - sweep, 0.9);
      const t3 = pt(0.5 + sweep * 0.7, 0.9);
      g.moveTo(bl.x, bl.y).lineTo(t1.x, t1.y).stroke({ color: pal[0], width: 2.2, alpha: 0.78 });
      g.moveTo(bl.x, bl.y).lineTo(t2.x, t2.y).stroke({ color: pal[1], width: 1.8, alpha: 0.65 });
      g.moveTo(br.x, br.y).lineTo(t2.x, t2.y).stroke({ color: pal[2], width: 2.2, alpha: 0.78 });
      g.moveTo(br.x, br.y).lineTo(t3.x, t3.y).stroke({ color: 0x4ade80, width: 1.8, alpha: 0.65 });

      // Animated rocket rising smoothly inside the LED panel
      const prog = (t * 0.45) % 1;
      const rx = 0.25 + prog * 0.48;
      const ry = 0.25 + prog * 0.5;
      // Exhaust flame
      const flLen = 0.1 + 0.05 * Math.sin(t * 24);
      drawPolyUV([
        [rx - 0.03, ry - 0.04],
        [rx - 0.03 - flLen, ry - 0.04 - flLen * 1.1],
        [rx + 0.02, ry - 0.07]
      ], 0xf97316, 0.95);
      drawPolyUV([
        [rx - 0.02, ry - 0.04],
        [rx - 0.02 - flLen * 0.6, ry - 0.04 - flLen * 0.65],
        [rx + 0.01, ry - 0.06]
      ], 0xfef08a, 0.95);
      // Rocket body & nosecone
      drawPolyUV([
        [rx - 0.05, ry - 0.03],
        [rx + 0.04, ry + 0.09],
        [rx + 0.1, ry + 0.14],
        [rx + 0.08, ry + 0.04],
        [rx + 0.01, ry - 0.07]
      ], 0xf8fafc, 0.98, 0x38bdf8, 1.0);
      // Red nose tip
      drawPolyUV([
        [rx + 0.04, ry + 0.09],
        [rx + 0.1, ry + 0.14],
        [rx + 0.08, ry + 0.04]
      ], 0xef4444, 0.98);
      // Blue cockpit porthole
      const win = pt(Math.min(0.9, rx + 0.025), Math.min(0.88, ry + 0.025));
      g.circle(win.x, win.y, 2.2).fill(0x38bdf8);
    }

    // Subtle LED scanlines & top glass specular rim
    for (const v of [0.33, 0.66]) {
      const sl = pt(0.05, v), sr = pt(0.95, v);
      g.moveTo(sl.x, sl.y).lineTo(sr.x, sr.y).stroke({ color: 0x000000, width: 0.7, alpha: 0.2 });
    }
    const gl0 = pt(0.06, 0.92), gl1 = pt(0.94, 0.92);
    g.moveTo(gl0.x, gl0.y).lineTo(gl1.x, gl1.y).stroke({ color: 0xffffff, width: 1.0, alpha: 0.25 });

    // Soft additive night glow on the screen
    if (night > 0.25) {
      const mid = pt(0.5, 0.5);
      const glowCol = [0x38bdf8, 0xfacc15, 0xf472b6, 0x4ade80][mode];
      this.lightGfx.circle(mid.x, mid.y, Math.max(18, Math.hypot(R.x - L.x, R.y - L.y) * 0.45))
        .fill({ color: glowCol, alpha: 0.16 * night });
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

    this.app.renderer.background.color = lerpHex(0x4ea8de, 0x0a142c, night);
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

    // Rotation-invariant earth island cutaway pedestal with grass overhang rim
    const pLeft = this.vIso(0, S);
    const pBottom = this.vIso(S, S);
    const pRight = this.vIso(S, 0);
    g.poly([pLeft.x, pLeft.y, pBottom.x, pBottom.y, pBottom.x, pBottom.y + 26, pLeft.x, pLeft.y + 26])
      .fill(lerpHex(0x745438, 0x261c15, night));
    g.poly([pBottom.x, pBottom.y, pRight.x, pRight.y, pRight.x, pRight.y + 26, pBottom.x, pBottom.y + 26])
      .fill(lerpHex(0x523924, 0x18120d, night));
    // Subsoil rock band for realism
    g.poly([pLeft.x, pLeft.y + 18, pBottom.x, pBottom.y + 18, pBottom.x, pBottom.y + 26, pLeft.x, pLeft.y + 26])
      .fill(lerpHex(0x5b4636, 0x1c1612, night));
    g.poly([pBottom.x, pBottom.y + 18, pRight.x, pRight.y + 18, pRight.x, pRight.y + 26, pBottom.x, pBottom.y + 26])
      .fill(lerpHex(0x423226, 0x120e0b, night));

    const showGrid = this.activeTool !== 'select';

    for (let gy = 0; gy < S; gy++) {
      for (let gx = 0; gx < S; gx++) {
        const tile = this.world.getTile(gx, gy);
        let col;
        if (tile.ground === 'highway') {
          col = lerpHex(gx === 0 ? 0x3b4759 : 0x424f63, 0x182233, night);
        } else if (tile.ground === 'path') {
          const gravelTone = (gx + gy) % 2 === 0 ? 0xd9c298 : 0xd0b78b;
          col = lerpHex(gravelTone, 0x5c5347, night);
        } else if (tile.ground === 'water') {
          const shimmer = 0.5 + 0.5 * Math.sin(t * 2.4 + gx * 0.85 + gy * 0.7);
          const deep = Math.hypot(gx - 23.5, gy - 3.5) < 1.8;
          const baseWater = deep ? 0x187bb8 : 0x2598db;
          col = lerpHex(lerpHex(baseWater, 0x67d5fa, shimmer * 0.38), 0x0f2f52, night);
        } else {
          // Subtle mown festival lawn stripes + natural variation!
          const stripe = (gx % 2 === 0) ? 0.14 : 0;
          const dayGrass = lerpHex(tile.grassShade > 0.45 ? 0x5eb853 : 0x53ac49, 0x72cc61, stripe);
          const nightGrass = lerpHex(tile.grassShade > 0.45 ? 0x1f4c36 : 0x1a422f, 0x275a40, stripe);
          col = lerpHex(dayGrass, nightGrass, night);
        }

        const stroke = showGrid && tile.ground !== 'highway' && tile.ground !== 'water'
          ? (night > 0.5 ? 0x3a6a4f : 0x46993d)
          : null;
        this.drawDiamond(g, gx, gy, 1, 1, col, 1, stroke, 0.7);

        // Subtle security pit mat markings between stage & Mojo barriers!
        if (tile.pitBlocked && tile.buildingId === null) {
          this.drawDiamond(g, gx + 0.06, gy + 0.06, 0.88, 0.88, lerpHex(0x334155, 0x0f172a, night), 0.32, 0x94a3b8, 0.6);
        }

        // Natural pebbles on gravel festival walkways
        if (tile.ground === 'path' && tile.buildingId === null) {
          const idx = (gx * 13 + gy * 29) % this.pebbles.length;
          const pb = this.pebbles[idx];
          const pp = this.gridToIso(gx + pb.ox, gy + pb.oy);
          g.circle(pp.x, pp.y, pb.r).fill({ color: lerpHex(pb.col, 0x3d362d, night), alpha: 0.65 });
        }

        // Pond shoreline sand/reed accent when water borders grass
        if (tile.ground === 'water') {
          const wave = this.gridToIso(gx + 0.5, gy + 0.5);
          const ripple = Math.sin(t * 2.8 + gx * 1.4 + gy) * 2.5;
          g.moveTo(wave.x - 6, wave.y + ripple * 0.25).lineTo(wave.x + 6, wave.y + ripple * 0.25)
            .stroke({ color: 0xbae6fd, width: 1.1, alpha: 0.35 - night * 0.15 });
        }

        // Highway realistic markings: yellow center dashes, solid white curb, metal guardrail!
        if (tile.ground === 'highway' && gx === 1) {
          if (gy % 2 === 0) {
            const a = this.gridToIso(1, gy + 0.16);
            const b = this.gridToIso(1, gy + 0.84);
            g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: 0xfef08a, width: 2.4, alpha: 0.85 });
          }
          const cA = this.gridToIso(1.94, gy);
          const cB = this.gridToIso(1.94, gy + 1);
          g.moveTo(cA.x, cA.y).lineTo(cB.x, cB.y).stroke({ color: 0xe2e8f0, width: 1.8, alpha: 0.65 });

          // Metal roadside crash guardrail outside the bus drop-off gap (gy 11..15)
          if (gy < 11 || gy > 15) {
            const rA = this.gridToIso(2.04, gy);
            const rB = this.gridToIso(2.04, gy + 1);
            g.moveTo(rA.x, rA.y - 5).lineTo(rB.x, rB.y - 5).stroke({ color: 0xcbd5e1, width: 2.2 });
            g.moveTo(rA.x, rA.y).lineTo(rA.x, rA.y - 6).stroke({ color: 0x64748b, width: 1.8 });
          }
        }
      }
    }

    // Meadow wildflowers, grass tufts & pond lily pads
    for (const fl of this.wildflowers) {
      const tile = this.world.getTile(Math.floor(fl.gx), Math.floor(fl.gy));
      if (!tile || tile.buildingId !== null || tile.pitBlocked) continue;
      if (tile.ground === 'grass') {
        const p = this.gridToIso(fl.gx, fl.gy);
        if (fl.kind === 'tuft') {
          const tuftCol = lerpHex(0x3f8f37, 0x163826, night);
          g.moveTo(p.x - 2, p.y).lineTo(p.x - 4, p.y - 4).stroke({ color: tuftCol, width: 1.2 });
          g.moveTo(p.x, p.y).lineTo(p.x + 1, p.y - 5).stroke({ color: tuftCol, width: 1.2 });
          g.moveTo(p.x + 2, p.y).lineTo(p.x + 4, p.y - 3.5).stroke({ color: tuftCol, width: 1.2 });
        } else {
          g.circle(p.x, p.y, 1.9).fill({ color: fl.col, alpha: 0.85 - night * 0.48 });
        }
      } else if (tile.ground === 'water') {
        const p = this.gridToIso(fl.gx, fl.gy);
        g.ellipse(p.x, p.y, 5.2, 2.8).fill({ color: lerpHex(0x22c55e, 0x14532d, night), alpha: 0.82 });
        if (fl.kind === 'tuft') g.circle(p.x + 1, p.y - 1, 1.6).fill(0xf9a8d4);
      }
    }

    // Realistic Bus Stop bay markings + small blue bus sign post at arrival entrance
    const bayA = this.gridToIso(2.15, 12.1);
    const bayB = this.gridToIso(2.15, 14.5);
    g.moveTo(bayA.x, bayA.y).lineTo(bayB.x, bayB.y).stroke({ color: 0xfacc15, width: 3.2, alpha: 0.85 });
    const signP = this.gridToIso(2.35, 11.75);
    g.moveTo(signP.x, signP.y).lineTo(signP.x, signP.y - 19).stroke({ color: 0xcbd5e1, width: 2.2 });
    g.roundRect(signP.x - 5.5, signP.y - 26, 11, 9, 2).fill(0x0284c7).stroke({ color: 0xffffff, width: 1.2 });
    g.rect(signP.x - 3, signP.y - 23.5, 6, 3.5).fill(0xfef08a);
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

        // Automatic yellow/black heavy rubber cable ramp mat across walkways
        if (tile.ground === 'path') {
          this.drawDiamond(g, gx + 0.16, gy + 0.16, 0.68, 0.68, 0x1e293b, 0.92, 0xfacc15, 1.6, 1);
        }

        if (tile.powerCable) {
          const col = tile.powered ? 0xfacc15 : 0x92400e;
          let hasNbr = false;
          for (const [dx, dy] of dirs) {
            const nt = this.world.getTile(gx + dx, gy + dy);
            if (nt && (nt.powerCable || nt.buildingId !== null)) {
              const nc = this.gridToIso(gx + 0.5 + dx * 0.5, gy + 0.5 + dy * 0.5);
              g.moveTo(c.x, c.y - 2).lineTo(nc.x, nc.y - 2).stroke({ color: 0x0f172a, width: 5.5, cap: 'round' });
              g.moveTo(c.x, c.y - 2).lineTo(nc.x, nc.y - 2).stroke({ color: col, width: 3.1, cap: 'round' });
              hasNbr = true;
            }
          }
          if (!hasNbr) g.circle(c.x, c.y - 2, 3.8).fill(col);
          if (tile.powered && ((gx + gy + Math.floor(t * 5)) % 4 === 0)) {
            g.circle(c.x, c.y - 2, 2.8).fill(0xffffff);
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
              g.moveTo(c.x + 3, c.y + 1).lineTo(nc.x + 3, nc.y + 1).stroke({ color: col, width: 2.5, cap: 'round' });
              hasNbr = true;
            }
          }
          if (!hasNbr) g.circle(c.x + 3, c.y + 1, 3.2).fill(col);
          if (tile.signaled && ((gx + gy + Math.floor(t * 7)) % 4 === 0)) {
            g.circle(c.x + 3, c.y + 1, 2.7).fill(0xe0f2fe);
          }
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
        this.drawDiamond(g, sb.gx, sb.gy, sb.w, sb.h, 0xfacc15, 0.24, 0xfacc15, 3);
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

  /**
   * EXACT 2D VIEW-SPACE BOUNDING-BOX TOPOLOGICAL SORT (Kahn's Algorithm)!
   * Guarantees:
   * - People NEVER draw underneath buildings (even in front of huge 4x3 Main Stages!)
   * - Rotating the map 90° (N / Ø / S / V) NEVER puts one building underneath another!
   */
  renderEntitiesSorted(night, t) {
    const items = [];

    for (const b of this.world.buildings) {
      const r = this.viewBoundsRect(b.gx, b.gy, b.w, b.h);
      items.push({
        kind: 'building',
        obj: b,
        vx0: r.vx0, vx1: r.vx1, vy0: r.vy0, vy1: r.vy1,
        centerDepth: (r.vx0 + r.vx1 + r.vy0 + r.vy1) * 0.5
      });
    }

    for (const guest of this.sim.guests) {
      const v = this.toViewGrid(guest.x, guest.y);
      const rad = 0.2;
      items.push({
        kind: 'guest',
        obj: guest,
        vx0: v.vx - rad, vx1: v.vx + rad, vy0: v.vy - rad, vy1: v.vy + rad,
        centerDepth: v.vx + v.vy
      });
    }

    for (const bus of this.sim.buses) {
      const r = this.viewBoundsRect(bus.x - 0.41, bus.y - 1.05, 0.82, 2.1);
      items.push({
        kind: 'bus',
        obj: bus,
        vx0: r.vx0, vx1: r.vx1, vy0: r.vy0, vy1: r.vy1,
        centerDepth: (r.vx0 + r.vx1 + r.vy0 + r.vy1) * 0.5
      });
    }

    for (const tr of this.sim.techTrucks) {
      const v = this.toViewGrid(tr.x, tr.y);
      const rad = 0.34;
      items.push({
        kind: 'truck',
        obj: tr,
        vx0: v.vx - rad, vx1: v.vx + rad, vy0: v.vy - rad, vy1: v.vy + rad,
        centerDepth: v.vx + v.vy
      });
    }

    const n = items.length;
    if (n === 0) return;

    // Build exact isometric occlusion DAG: edge i -> j means item i MUST draw BEFORE item j
    const adj = Array.from({ length: n }, () => []);
    const inDeg = new Int32Array(n);
    const EPS = 0.04;

    for (let i = 0; i < n; i++) {
      const A = items[i];
      for (let j = i + 1; j < n; j++) {
        const B = items[j];
        // Quick skip if screen-X projections are very far apart? No, check full isometric partial order:
        const aBehindB =
          (A.vx1 <= B.vx0 + EPS && A.vy0 < B.vy1 - EPS) ||
          (A.vy1 <= B.vy0 + EPS && A.vx0 < B.vx1 - EPS);
        const bBehindA =
          (B.vx1 <= A.vx0 + EPS && B.vy0 < A.vy1 - EPS) ||
          (B.vy1 <= A.vy0 + EPS && B.vx0 < A.vx1 - EPS);

        if (aBehindB && !bBehindA) {
          adj[i].push(j);
          inDeg[j]++;
        } else if (bBehindA && !aBehindB) {
          adj[j].push(i);
          inDeg[i]++;
        }
      }
    }

    // Kahn's topological sort breaking ready ties by smallest centerDepth
    const drawn = new Uint8Array(n);
    const ready = [];
    for (let i = 0; i < n; i++) {
      if (inDeg[i] === 0) ready.push(i);
    }

    const order = [];
    while (order.length < n) {
      let pickIdx = -1;
      if (ready.length > 0) {
        let bestPos = 0;
        let bestD = items[ready[0]].centerDepth;
        for (let k = 1; k < ready.length; k++) {
          const d = items[ready[k]].centerDepth;
          if (d < bestD) { bestD = d; bestPos = k; }
        }
        pickIdx = ready[bestPos];
        ready[bestPos] = ready[ready.length - 1];
        ready.pop();
      } else {
        // Fallback only if two moving entities overlap identically
        let bestD = Infinity;
        for (let i = 0; i < n; i++) {
          if (!drawn[i] && items[i].centerDepth < bestD) {
            bestD = items[i].centerDepth;
            pickIdx = i;
          }
        }
      }

      drawn[pickIdx] = 1;
      order.push(pickIdx);
      for (const nxt of adj[pickIdx]) {
        inDeg[nxt]--;
        if (inDeg[nxt] === 0 && !drawn[nxt]) ready.push(nxt);
      }
    }

    for (const idx of order) {
      const it = items[idx];
      if (it.kind === 'building') this.drawBuilding(it.obj, night, t);
      else if (it.kind === 'guest') this.drawGuest(it.obj, t);
      else if (it.kind === 'bus') this.drawCoachBus(it.obj.x, it.obj.y, it.obj.color, night, true);
      else if (it.kind === 'truck') this.drawTechForklift(it.obj, t);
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
        this.drawSpeakerTower(b, night, t);
        break;
      case 'screen':
        this.drawScreenTower(b, night, t);
        break;
      case 'light_tower':
        this.drawLightTower(b, night, t);
        break;
      case 'checkpoint':
        this.drawCheckpoint(b, night, t);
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
        this.drawFoodStall(b, night, t);
        break;
      case 'toilet':
        this.drawToilet(b);
        break;
      case 'camping':
        this.drawCamping(b, night, t);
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
      const topZ = def.isStage ? 98 : b.type === 'ferris' ? 120 : 62;
      g.circle(center.x, center.y - topZ + bob, 14).fill(0x0f172a).stroke({ color: 0xfacc15, width: 2.5 });
      this.getLabel('⚡', center.x, center.y - topZ + bob, 0xfacc15, 16);
    } else if (def.needsSignal && b.powered && !b.signaled) {
      const bob = Math.sin(t * 5 + b.id) * 4.5;
      const topZ = b.type === 'screen' ? 68 : 66;
      g.circle(center.x, center.y - topZ + bob, 13.5).fill(0x0f172a).stroke({ color: 0x38bdf8, width: 2.5 });
      this.getLabel('🔵', center.x, center.y - topZ + bob, 0x38bdf8, 14);
    } else if (def.isStage && b.powered && !b.hasBarrierFront) {
      const bob = Math.sin(t * 4 + b.id) * 4;
      g.circle(center.x + 28, center.y - 90 + bob, 12).fill(0x0f172a).stroke({ color: 0xf97316, width: 2 });
      this.getLabel('🚧', center.x + 28, center.y - 90 + bob, 0xffffff, 13);
    }
  }

  /**
   * Highway coach bus wrapper
   */
  drawCoachBus(cx, cy, bodyCol, night, verticalHighway = true) {
    const w = verticalHighway ? 0.84 : 1.72;
    const h = verticalHighway ? 2.12 : 0.84;
    this.drawCoachBusRect(cx - w / 2, cy - h / 2, w, h, bodyCol, night, verticalHighway, true);
  }

  /**
   * Rotation-safe Authentic Festival Coach Bus (exact rect [gx..gx+w] x [gy..gy+h])!
   * Draws camera-facing wheels, panoramic windows, and distinguishes true Front (windshield + headlights)
   * from true Rear (engine vents + red taillights) across all 4 map rotations!
   */
  drawCoachBusRect(gx, gy, w, h, bodyCol, night, vertical = true, isHighway = false) {
    const g = this.worldGfx;
    const cx = gx + w * 0.5;
    const cy = gy + h * 0.5;

    // Grounded contact shadow
    this.drawContactShadow(g, gx - 0.03, gy - 0.03, w + 0.06, h + 0.06, 4, 4, 0.28);

    // Lower bumper skirt + painted main body + crisp festival racing stripe
    const lightTop = lerpHex(bodyCol, 0xffffff, 0.2);
    const darkSide = lerpHex(bodyCol, 0x0f172a, 0.22);
    const darkerSide = lerpHex(bodyCol, 0x0f172a, 0.38);
    this.isoBox(g, gx, gy, w, h, 3.8, 0x1e293b, 0x0f172a, 0x1e293b, 3, null);
    const box = this.isoBox(g, gx, gy, w, h, 14.5, lightTop, bodyCol, darkSide, 6.8, 0x0f172a);
    this.isoBox(g, gx - 0.01, gy - 0.01, w + 0.02, h + 0.02, 2.3, 0xffffff, 0xfef08a, 0xfacc15, 10.8, null);

    // Beveled white fiberglass roof + twin rooftop HVAC pods
    this.isoBox(g, gx + 0.07, gy + 0.07, w - 0.14, h - 0.14, 2.8, 0xf8fafc, 0xe2e8f0, 0xcbd5e1, 21.3, 0x64748b);
    if (vertical) {
      this.isoBox(g, gx + w * 0.24, gy + h * 0.2, w * 0.52, h * 0.2, 2.6, 0xffffff, 0xcbd5e1, 0x94a3b8, 24.1, 0x64748b);
      this.isoBox(g, gx + w * 0.24, gy + h * 0.58, w * 0.52, h * 0.2, 2.6, 0xffffff, 0xcbd5e1, 0x94a3b8, 24.1, 0x64748b);
    } else {
      this.isoBox(g, gx + w * 0.2, gy + h * 0.24, w * 0.2, h * 0.52, 2.6, 0xffffff, 0xcbd5e1, 0x94a3b8, 24.1, 0x64748b);
      this.isoBox(g, gx + w * 0.58, gy + h * 0.24, w * 0.2, h * 0.52, 2.6, 0xffffff, 0xcbd5e1, 0x94a3b8, 24.1, 0x64748b);
    }

    // Camera-facing long side and short end
    const longIsLeft = (box.vx1 - box.vx0) >= (box.vy1 - box.vy0);
    const sideA = longIsLeft ? box.b3 : box.b2;
    const sideB = longIsLeft ? box.b2 : box.b1;
    const endA = longIsLeft ? box.b2 : box.b3;
    const endB = longIsLeft ? box.b1 : box.b2;

    // Draw visible wheels cleanly in wheel-arches along the camera-facing long side!
    for (const wu of [0.22, 0.78]) {
      const wx = lerp(sideA.x, sideB.x, wu);
      const wy = lerp(sideA.y, sideB.y, wu);
      g.circle(wx, wy - 3.6, 5.2).fill(0x090d16).stroke({ color: 0x334155, width: 1.2 });
      g.circle(wx, wy - 3.6, 2.3).fill(0xe2e8f0);
      g.circle(wx, wy - 3.6, 0.9).fill(0x475569);
    }

    // 5 flush tinted panoramic passenger windows along the visible long side
    const winCol = night > 0.35 ? 0xfef08a : 0x0f2942;
    const winCount = 5;
    for (let i = 0; i < winCount; i++) {
      const u0 = 0.08 + i * 0.172;
      const u1 = u0 + 0.135;
      const ax = lerp(sideA.x, sideB.x, u0), ay = lerp(sideA.y, sideB.y, u0);
      const bx = lerp(sideA.x, sideB.x, u1), by = lerp(sideA.y, sideB.y, u1);
      g.poly([ax, ay - 14.2, bx, by - 14.2, bx, by - 20.4, ax, ay - 20.4])
        .fill(winCol).stroke({ color: darkerSide, width: 1 });
      g.moveTo(ax + 1, ay - 19.5).lineTo(ax + 3.5, ay - 15.5).stroke({ color: 0xffffff, width: 0.9, alpha: 0.42 });
      if (i > 0 && i < 4) {
        g.moveTo(ax, ay - 7.5).lineTo(ax, ay - 12.2).stroke({ color: 0x0f172a, width: 0.8, alpha: 0.45 });
      }
    }

    // Check if the camera-facing short end is the bus's TRUE front (+y if vertical, +x if horizontal) or TRUE rear!
    const trueFrontIso = vertical ? this.gridToIso(cx, gy + h) : this.gridToIso(gx + w, cy);
    const trueRearIso = vertical ? this.gridToIso(cx, gy) : this.gridToIso(gx, cy);
    const endMidX = (endA.x + endB.x) * 0.5;
    const endMidY = (endA.y + endB.y) * 0.5;
    const showingFront = Math.hypot(endMidX - trueFrontIso.x, endMidY - trueFrontIso.y) <= Math.hypot(endMidX - trueRearIso.x, endMidY - trueRearIso.y);

    const ex0 = lerp(endA.x, endB.x, 0.1), ey0 = lerp(endA.y, endB.y, 0.1);
    const ex1 = lerp(endA.x, endB.x, 0.9), ey1 = lerp(endA.y, endB.y, 0.9);

    if (showingFront) {
      // Panoramic front windshield + wipers + warm headlights!
      g.poly([ex0, ey0 - 13.2, ex1, ey1 - 13.2, ex1, ey1 - 20.4, ex0, ey0 - 20.4])
        .fill(0x1e3a5f).stroke({ color: 0x0f172a, width: 1.2 });
      g.moveTo(lerp(ex0, ex1, 0.3), lerp(ey0, ey1, 0.3) - 13.6).lineTo(lerp(ex0, ex1, 0.45), lerp(ey0, ey1, 0.45) - 17.5)
        .stroke({ color: 0x0f172a, width: 1 });
      const hl1 = { x: lerp(ex0, ex1, 0.18), y: lerp(ey0, ey1, 0.18) - 8.8 };
      const hl2 = { x: lerp(ex0, ex1, 0.82), y: lerp(ey0, ey1, 0.82) - 8.8 };
      g.circle(hl1.x, hl1.y, 2.4).fill(0xfef9c3).stroke({ color: 0xca8a04, width: 0.8 });
      g.circle(hl2.x, hl2.y, 2.4).fill(0xfef9c3).stroke({ color: 0xca8a04, width: 0.8 });

      if (night > 0.3 && isHighway) {
        const ahead = this.gridToIso(cx, cy + 2.3);
        this.lightGfx.poly([hl1.x, hl1.y, hl2.x, hl2.y, ahead.x + 15, ahead.y, ahead.x - 15, ahead.y])
          .fill({ color: 0xfef08a, alpha: 0.22 });
      }
    } else {
      // Realistic rear engine cooling grill + upper rear window + twin RED taillights!
      g.poly([ex0, ey0 - 16, ex1, ey1 - 16, ex1, ey1 - 20, ex0, ey0 - 20])
        .fill(0x0f2942).stroke({ color: 0x0f172a, width: 1 });
      for (let r = 0; r < 3; r++) {
        const z = 8.5 + r * 2.0;
        g.moveTo(lerp(ex0, ex1, 0.22), lerp(ey0, ey1, 0.22) - z)
          .lineTo(lerp(ex0, ex1, 0.78), lerp(ey0, ey1, 0.78) - z)
          .stroke({ color: 0x1e293b, width: 1.1 });
      }
      const tl1 = { x: lerp(ex0, ex1, 0.14), y: lerp(ey0, ey1, 0.14) - 9.2 };
      const tl2 = { x: lerp(ex0, ex1, 0.86), y: lerp(ey0, ey1, 0.86) - 9.2 };
      g.circle(tl1.x, tl1.y, 2.2).fill(0xef4444).stroke({ color: 0x7f1d1d, width: 0.8 });
      g.circle(tl2.x, tl2.y, 2.2).fill(0xef4444).stroke({ color: 0x7f1d1d, width: 0.8 });
    }
  }

  /**
   * Authentic Industrial Diesel Generator
   */
  drawGenerator(b, t) {
    const g = this.worldGfx;
    this.drawContactShadow(g, b.gx + 0.04, b.gy + 0.06, b.w - 0.08, b.h - 0.12, 6, 5, 0.28);

    // Heavy dark-steel bunded fuel tank skid base
    const base = this.isoBox(g, b.gx + 0.05, b.gy + 0.08, b.w - 0.1, b.h - 0.16, 5.5, 0x334155, 0x1e293b, 0x0f172a, 0);
    // Pick the wider front face of the skid & enclosure (rotation-safe!)
    const wideIsLeft = (base.vx1 - base.vx0) >= (base.vy1 - base.vy0);
    const fA = wideIsLeft ? base.b3 : base.b2;
    const fB = wideIsLeft ? base.b2 : base.b1;
    const sA = wideIsLeft ? base.b2 : base.b3;
    const sB = wideIsLeft ? base.b1 : base.b2;

    // Yellow/black industrial hazard stripe along skid + forklift slots
    for (let i = 0; i < 6; i++) {
      const u0 = 0.05 + i * 0.15, u1 = u0 + 0.08;
      g.moveTo(lerp(fA.x, fB.x, u0), lerp(fA.y, fB.y, u0) - 2.5)
        .lineTo(lerp(fA.x, fB.x, u1), lerp(fA.y, fB.y, u1) - 2.5)
        .stroke({ color: 0xfacc15, width: 2.8 });
    }

    // Soundproof yellow steel body + dark rainproof top cowling
    this.isoBox(g, b.gx + 0.09, b.gy + 0.12, b.w - 0.18, b.h - 0.24, 18.5, 0xfde047, 0xf59e0b, 0xd97706, 5.5);
    this.isoBox(g, b.gx + 0.15, b.gy + 0.18, b.w - 0.3, b.h - 0.36, 3.2, 0x334155, 0x1e293b, 0x0f172a, 24);

    // Recessed louvered radiator cooling grill on long visible side
    const v0x = lerp(fA.x, fB.x, 0.14), v0y = lerp(fA.y, fB.y, 0.14);
    const v1x = lerp(fA.x, fB.x, 0.56), v1y = lerp(fA.y, fB.y, 0.56);
    g.poly([v0x, v0y - 8, v1x, v1y - 8, v1x, v1y - 21, v0x, v0y - 21])
      .fill(0x1e293b).stroke({ color: 0x0f172a, width: 1 });
    for (let r = 0; r < 5; r++) {
      const z = 10 + r * 2.4;
      g.moveTo(lerp(v0x, v1x, 0.06), lerp(v0y, v1y, 0.06) - z)
        .lineTo(lerp(v0x, v1x, 0.94), lerp(v0y, v1y, 0.94) - z)
        .stroke({ color: 0x64748b, width: 1.2 });
    }

    // Recessed digital control panel + glowing green run LED + red E-stop
    const c0x = lerp(fA.x, fB.x, 0.64), c0y = lerp(fA.y, fB.y, 0.64);
    const c1x = lerp(fA.x, fB.x, 0.89), c1y = lerp(fA.y, fB.y, 0.89);
    g.poly([c0x, c0y - 8.5, c1x, c1y - 8.5, c1x, c1y - 21, c0x, c0y - 21])
      .fill(0x0f172a).stroke({ color: 0x94a3b8, width: 1.1 });
    const mx = (c0x + c1x) * 0.5, my = (c0y + c1y) * 0.5;
    const pulse = 0.65 + 0.35 * Math.sin(t * 7);
    g.rect(mx - 5, my - 19, 10, 4.5).fill({ color: 0x38bdf8, alpha: 0.85 });
    g.circle(mx - 3, my - 12, 2.2).fill({ color: 0x4ade80, alpha: pulse });
    g.circle(mx + 3.5, my - 12, 2.4).fill(0xef4444).stroke({ color: 0xfacc15, width: 0.8 });

    // Industrial CEE 3-phase power sockets (red + blue) on short side!
    const sx = (sA.x + sB.x) * 0.5, sy = (sA.y + sB.y) * 0.5;
    g.circle(sx - 3.5, sy - 13, 2.2).fill(0xef4444).stroke({ color: 0x0f172a, width: 0.8 });
    g.circle(sx + 2.5, sy - 13, 2.2).fill(0x3b82f6).stroke({ color: 0x0f172a, width: 0.8 });

    // Twin stainless vertical exhaust stacks + roof lifting hook
    const c = this.gridToIso(b.gx + b.w * 0.5, b.gy + b.h * 0.5);
    const ex1 = this.gridToIso(b.gx + 0.32, b.gy + 0.32);
    const ex2 = this.gridToIso(b.gx + 0.54, b.gy + 0.32);
    g.moveTo(ex1.x, ex1.y - 25).lineTo(ex1.x, ex1.y - 36).stroke({ color: 0xcbd5e1, width: 3.6, cap: 'round' });
    g.moveTo(ex2.x, ex2.y - 25).lineTo(ex2.x, ex2.y - 34).stroke({ color: 0x94a3b8, width: 3.0, cap: 'round' });
    g.circle(c.x, c.y - 29, 3.6).stroke({ color: 0xfacc15, width: 2.1 });
  }

  /**
   * Authentic Steel Mojo Front-of-Stage Crowd Barrier
   */
  drawMojoBarrier(b) {
    const g = this.worldGfx;
    // Anti-slip galvanized steel treadplate deck
    this.drawDiamond(g, b.gx + 0.03, b.gy + 0.12, 0.94, 0.76, 0x475569, 0.96, 0x1e293b, 1.2, 1);

    const hasH = this.world.getBuildingAt(b.gx - 1, b.gy)?.type === 'barrier' || this.world.getBuildingAt(b.gx + 1, b.gy)?.type === 'barrier';
    const hasV = this.world.getBuildingAt(b.gx, b.gy - 1)?.type === 'barrier' || this.world.getBuildingAt(b.gx, b.gy + 1)?.type === 'barrier';
    const vertical = hasV && !hasH;

    const p1 = vertical ? this.gridToIso(b.gx + 0.5, b.gy + 0.02) : this.gridToIso(b.gx + 0.02, b.gy + 0.5);
    const p2 = vertical ? this.gridToIso(b.gx + 0.5, b.gy + 0.98) : this.gridToIso(b.gx + 0.98, b.gy + 0.5);
    const wallH = 16;

    // Angled rear A-frame steel braces + security guard step on stage side
    for (const u of [0.22, 0.78]) {
      const bx = lerp(p1.x, p2.x, u), by = lerp(p1.y, p2.y, u);
      const back = vertical ? this.gridToIso(b.gx + 0.16, b.gy + u) : this.gridToIso(b.gx + u, b.gy + 0.16);
      g.moveTo(back.x, back.y - 2).lineTo(bx, by - wallH + 2).stroke({ color: 0x334155, width: 2.4 });
    }
    const stepA = vertical ? this.gridToIso(b.gx + 0.25, b.gy + 0.12) : this.gridToIso(b.gx + 0.12, b.gy + 0.25);
    const stepB = vertical ? this.gridToIso(b.gx + 0.25, b.gy + 0.88) : this.gridToIso(b.gx + 0.88, b.gy + 0.25);
    g.moveTo(stepA.x, stepA.y - 5).lineTo(stepB.x, stepB.y - 5).stroke({ color: 0x64748b, width: 3.0 });

    // Solid perforated brushed-aluminum front wall
    g.poly([p1.x, p1.y - 2, p2.x, p2.y - 2, p2.x, p2.y - wallH, p1.x, p1.y - wallH])
      .fill(0xcbd5e1).stroke({ color: 0x334155, width: 1.5 });

    // Vertical structural ribs + perforation texture
    for (let i = 1; i <= 5; i++) {
      const u = i / 6;
      const rx = lerp(p1.x, p2.x, u), ry = lerp(p1.y, p2.y, u);
      g.moveTo(rx, ry - 3).lineTo(rx, ry - wallH + 2).stroke({ color: 0x64748b, width: 1.0 });
    }

    // Iconic rounded anti-crush top roll-bar rail
    g.moveTo(p1.x, p1.y - wallH).lineTo(p2.x, p2.y - wallH).stroke({ color: 0x1e293b, width: 4.8, cap: 'round' });
    g.moveTo(p1.x, p1.y - wallH - 0.6).lineTo(p2.x, p2.y - wallH - 0.6).stroke({ color: 0xf8fafc, width: 2.6, cap: 'round' });
  }

  /**
   * Authentic Heras Wire-Mesh Festival Fence
   */
  drawHerasFence(b) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    this.isoBox(g, b.gx + 0.34, b.gy + 0.34, 0.32, 0.32, 4, 0x94a3b8, 0x64748b, 0x475569, 0, 0x334155);
    g.moveTo(c.x, c.y - 4).lineTo(c.x, c.y - 23).stroke({ color: 0xe2e8f0, width: 2.5 });

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of dirs) {
      const nb = this.world.getBuildingAt(b.gx + dx, b.gy + dy);
      if (nb && (nb.type === 'fence' || nb.type === 'checkpoint')) {
        const nc = this.gridToIso(b.gx + 0.5 + dx * 0.5, b.gy + 0.5 + dy * 0.5);
        g.poly([c.x, c.y - 4, nc.x, nc.y - 4, nc.x, nc.y - 22, c.x, c.y - 22])
          .fill({ color: 0xcbd5e1, alpha: 0.24 });
        g.moveTo(c.x, c.y - 22).lineTo(nc.x, nc.y - 22).stroke({ color: 0xf1f5f9, width: 2.2 });
        g.moveTo(c.x, c.y - 5).lineTo(nc.x, nc.y - 5).stroke({ color: 0x94a3b8, width: 2 });
        g.moveTo(c.x, c.y - 5).lineTo(nc.x, nc.y - 22).stroke({ color: 0xe2e8f0, width: 1, alpha: 0.65 });
        g.moveTo(c.x, c.y - 22).lineTo(nc.x, nc.y - 5).stroke({ color: 0xe2e8f0, width: 1, alpha: 0.65 });
      }
    }
  }

  /**
   * Authentic Pro Concert J-Curved ("Banana") Line-Array Speaker Hang!
   * Draws steel hoist slings, black rigging fly-bar bumper, progressive J-curved trapezoidal enclosures,
   * aluminum side rigging link pins, front waveguide grills, and curved polyline soundwave arcs when active!
   */
  drawLineArrayHang(g, anchorX, anchorY, facingDir, count, boxW, boxH, active, beat, t) {
    // Twin steel rigging slings up to the truss/jib hook
    g.moveTo(anchorX, anchorY - 5).lineTo(anchorX - boxW * 0.35, anchorY + 1).stroke({ color: 0xcbd5e1, width: 1.5 });
    g.moveTo(anchorX, anchorY - 5).lineTo(anchorX + boxW * 0.35, anchorY + 1).stroke({ color: 0x94a3b8, width: 1.5 });

    // Heavy black steel fly-bar / bumper rigging frame
    const fbW = boxW + 5;
    g.roundRect(anchorX - fbW * 0.5, anchorY, fbW, 3.6, 1).fill(0x1e293b).stroke({ color: 0x94a3b8, width: 1.1 });

    // Progressive J-curve ("banana" hang): top boxes aim flat out, lower boxes curl backward & steeply down!
    let curX = anchorX;
    let curY = anchorY + 4.4;
    let prevLinkX = curX - facingDir * (boxW * 0.36);
    let prevLinkY = curY;

    for (let k = 0; k < count; k++) {
      const frac = count > 1 ? k / (count - 1) : 0;
      const curveAngle = (0.04 + frac * frac * 0.58) * facingDir;
      const stepDx = -Math.sin(curveAngle) * (boxH + 1.3);
      const stepDy = Math.cos(curveAngle) * (boxH + 1.25);

      const cosA = Math.cos(curveAngle);
      const sinA = Math.sin(curveAngle);
      const hw = (boxW * (1 - frac * 0.14)) * 0.5;
      const hh = boxH * 0.5;

      // Rotated trapezoid cabinet vertices (slightly narrower rear, proud acoustic front face)
      const corners = [
        [-hw, -hh],
        [hw, -hh * 0.92],
        [hw * 0.96, hh * 0.92],
        [-hw * 0.88, hh]
      ].map(([lx, ly]) => [
        curX + lx * cosA - ly * sinA,
        curY + lx * sinA + ly * cosA
      ]);

      // Dark matte touring cabinet
      g.poly([
        corners[0][0], corners[0][1],
        corners[1][0], corners[1][1],
        corners[2][0], corners[2][1],
        corners[3][0], corners[3][1]
      ]).fill(0x0b1120).stroke({ color: 0x475569, width: 0.95 });

      // Front metallic acoustic waveguide / mesh grille strip on the facing edge
      const frontTop = facingDir >= 0 ? corners[1] : corners[0];
      const frontBot = facingDir >= 0 ? corners[2] : corners[3];
      g.moveTo(frontTop[0], frontTop[1]).lineTo(frontBot[0], frontBot[1])
        .stroke({ color: active ? 0x38bdf8 : 0x64748b, width: 1.7 });

      // Crisp horizontal dual-driver grill line across cabinet face
      const midL = [(corners[0][0] + corners[3][0]) * 0.5, (corners[0][1] + corners[3][1]) * 0.5];
      const midR = [(corners[1][0] + corners[2][0]) * 0.5, (corners[1][1] + corners[2][1]) * 0.5];
      g.moveTo(midL[0], midL[1]).lineTo(midR[0], midR[1]).stroke({ color: 0x334155, width: 0.8 });

      // Aluminum side rigging link pins connecting each box to the one above
      const linkX = curX - facingDir * (hw * 0.72);
      const linkY = curY;
      if (k > 0) {
        g.moveTo(prevLinkX, prevLinkY).lineTo(linkX, linkY).stroke({ color: 0xe2e8f0, width: 1.4 });
      }
      g.circle(linkX, linkY, 1.1).fill(0xf8fafc);
      prevLinkX = linkX;
      prevLinkY = linkY;

      curX += stepDx;
      curY += stepDy;
    }

    // Animated directional curved polyline soundwave arcs when powered & connected!
    if (active) {
      const waveOriginX = anchorX + facingDir * (boxW * 0.55);
      const waveOriginY = anchorY + (count * boxH) * 0.52;
      const baseAngle = facingDir >= 0 ? 0.25 : Math.PI - 0.25;
      const pulse = (t * 2.6) % 1;
      for (let w = 0; w < 2; w++) {
        const phase = (pulse + w * 0.5) % 1;
        const rad = 7 + phase * (17 + beat * 12);
        const alpha = (1 - phase) * (0.45 + beat * 0.45);
        const segs = 8;
        for (let s = 0; s < segs; s++) {
          const a0 = baseAngle - 0.55 + (s / segs) * 1.1;
          const a1 = baseAngle - 0.55 + ((s + 1) / segs) * 1.1;
          const x0 = waveOriginX + Math.cos(a0) * rad;
          const y0 = waveOriginY + Math.sin(a0) * rad * 0.72;
          const x1 = waveOriginX + Math.cos(a1) * rad;
          const y1 = waveOriginY + Math.sin(a1) * rad * 0.72;
          this.fxGfx.moveTo(x0, y0).lineTo(x1, y1).stroke({ color: 0x38bdf8, width: 2.0, alpha });
        }
      }
    }
  }

  /**
   * Authentic Detailed Festival Stages with In-Frame Isometric LED Backdrop,
   * Pro J-Curved Line-Array Hangs, and Back-View Rotation Occlusion!
   */
  drawStage(b, night, t) {
    const g = this.worldGfx;
    const cfg = b.stageConfig;
    const beat = b.powered ? this.audio.beatEnergy : 0;
    const isMain = b.type === 'stage_main';
    const isTent = b.type === 'stage_tent';

    this.drawContactShadow(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, 10, 8, 0.26);

    // 1. Stage Deck with textured planking, safety yellow lip, steel stairs & monitors
    const deckH = isMain ? 23 : 16;
    this.isoBox(g, b.gx + 0.06, b.gy + 0.06, b.w - 0.12, b.h - 0.12, deckH, 0x333c4d, 0x1e293b, 0x0f172a, 0);
    for (let p = 1; p < 4; p++) {
      const fy = b.gy + 0.06 + ((b.h - 0.12) * p) / 4;
      const la = this.gridToIso(b.gx + 0.1, fy);
      const lb = this.gridToIso(b.gx + b.w - 0.1, fy);
      g.moveTo(la.x, la.y - deckH).lineTo(lb.x, lb.y - deckH).stroke({ color: 0x475569, width: 1, alpha: 0.4 });
    }
    this.isoBox(g, b.gx + 0.06, b.gy + 0.06, b.w - 0.12, b.h - 0.12, 2.5, 0xfacc15, 0xeab308, 0xca8a04, deckH - 2.5, null);

    // Steel stage crew access stairs
    for (let st = 0; st < 3; st++) {
      this.isoBox(g, b.gx - 0.06 - st * 0.08, b.gy + b.h - 0.72, 0.22, 0.54, deckH - st * 5.5, 0x64748b, 0x334155, 0x1e293b, 0, 0x0f172a);
    }

    // Front floor wedge monitors
    const monCount = isMain ? 4 : 2;
    for (let m = 0; m < monCount; m++) {
      const mx = b.gx + 0.48 + (m + 0.5) * ((b.w - 0.96) / monCount);
      this.isoBox(g, mx - 0.14, b.gy + b.h - 0.34, 0.28, 0.18, 4.5, 0x1e293b, 0x0f172a, 0x334155, deckH);
    }

    const maxRoofH = isMain ? 72 : isTent ? 58 : 48;
    const roofZ = deckH + lerp(16, maxRoofH, cfg.trussHoist);

    // Detect if we are viewing the stage from the front or from behind (e.g. camRot === 2 S view!)
    const backV = this.toViewGrid(b.gx + b.w * 0.5, b.gy + 0.2);
    const frontV = this.toViewGrid(b.gx + b.w * 0.5, b.gy + b.h - 0.2);
    const viewingFromFront = (backV.vx + backV.vy) <= (frontV.vx + frontV.vy);

    const drawBackWallAndScreen = () => {
      this.drawTrussColumn(g, b.gx + 0.18, b.gy + 0.18, deckH, maxRoofH);
      this.drawTrussColumn(g, b.gx + b.w - 0.18, b.gy + 0.18, deckH, maxRoofH);
      const bw1 = this.gridToIso(b.gx + 0.22, b.gy + 0.2);
      const bw2 = this.gridToIso(b.gx + b.w - 0.22, b.gy + 0.2);
      g.poly([bw1.x, bw1.y - deckH, bw2.x, bw2.y - deckH, bw2.x, bw2.y - roofZ + 2, bw1.x, bw1.y - roofZ + 2])
        .fill({ color: 0x0f172a, alpha: viewingFromFront ? 0.8 : 0.94 })
        .stroke({ color: 0x334155, width: 1.2 });

      // Only show LED face when viewing from front/side; from behind show matte rear truss framing!
      if (cfg.hasScreen && viewingFromFront) {
        const sc1 = this.gridToIso(b.gx + 0.36, b.gy + 0.24);
        const sc2 = this.gridToIso(b.gx + b.w - 0.36, b.gy + 0.24);
        const scBot = deckH + 7;
        const scTop = Math.min(roofZ - 6, scBot + (isMain ? 46 : 31));
        const palette = LIGHT_THEMES[cfg.lightTheme % LIGHT_THEMES.length].colors;
        if (scTop > scBot + 12) {
          this.drawLedQuad(g, sc1, sc2, scBot, scTop, b.powered, cfg.screenMode, palette, t, beat, night, true);
        }
      }
    };

    const drawBand = () => {
      if (!b.powered) return;
      this.isoBox(g, b.gx + b.w * 0.37, b.gy + b.h * 0.28, b.w * 0.26, 0.45, 4, 0x1e293b, 0x0f172a, 0x0f172a, deckH);
      const dm = this.gridToIso(b.gx + b.w * 0.5, b.gy + b.h * 0.4);
      g.circle(dm.x, dm.y - deckH - 9, 7.2).fill(0xdc2626).stroke({ color: 0xf8fafc, width: 1.5 });
      g.circle(dm.x, dm.y - deckH - 9, 3.2).fill(0xfef3c7);
      g.circle(dm.x - 10, dm.y - deckH - 16, 3.8).fill(0xfde047);
      g.circle(dm.x + 10, dm.y - deckH - 16, 3.8).fill(0xfde047);

      const band = isMain
        ? [[0.5, 0.35, 0xfacc15, 'drums'], [0.27, 0.58, 0x38bdf8, 'guitar'], [0.5, 0.64, 0xf472b6, 'mic'], [0.73, 0.58, 0x4ade80, 'guitar']]
        : [[0.34, 0.56, 0x38bdf8, 'guitar'], [0.64, 0.6, 0xf472b6, 'mic']];
      band.forEach(([fx, fy, col, role], idx) => {
        const bp = this.gridToIso(b.gx + b.w * fx, b.gy + b.h * fy);
        const hop = Math.abs(Math.sin(t * 7 + idx * 1.1)) * (2.5 + beat * 5.5);
        g.moveTo(bp.x - 2, bp.y - deckH).lineTo(bp.x - 2, bp.y - deckH - 5 - hop).stroke({ color: 0x0f172a, width: 2 });
        g.moveTo(bp.x + 2, bp.y - deckH).lineTo(bp.x + 2, bp.y - deckH - 5 - hop).stroke({ color: 0x0f172a, width: 2 });
        g.roundRect(bp.x - 4.2, bp.y - deckH - 14 - hop, 8.4, 9.5, 2.5).fill(col);
        g.circle(bp.x, bp.y - deckH - 18 - hop, 4.1).fill(0xfed7aa);
        if (role === 'guitar') {
          g.moveTo(bp.x - 5, bp.y - deckH - 8 - hop).lineTo(bp.x + 10, bp.y - deckH - 13 - hop).stroke({ color: 0xef4444, width: 2.6 });
        } else if (role === 'mic') {
          g.moveTo(bp.x + 5, bp.y - deckH).lineTo(bp.x + 5, bp.y - deckH - 16).stroke({ color: 0xcbd5e1, width: 1.4 });
          g.circle(bp.x + 4, bp.y - deckH - 17, 1.8).fill(0x1e293b);
        }
      });
    };

    const drawFrontTrussAndPA = () => {
      this.drawTrussColumn(g, b.gx + 0.18, b.gy + b.h - 0.18, deckH, maxRoofH);
      this.drawTrussColumn(g, b.gx + b.w - 0.18, b.gy + b.h - 0.18, deckH, maxRoofH);

      if (cfg.hasSpeakers) {
        const spPulse = beat * 2.5;
        const leftRight = [
          { sx: b.gx + 0.04, dir: -1 },
          { sx: b.gx + b.w - 0.46, dir: 1 }
        ];
        for (const { sx, dir } of leftRight) {
          // Ground sub-bass stack on stage deck
          this.isoBox(g, sx, b.gy + b.h - 0.52, 0.42, 0.42, 14, 0x1e293b, 0x0f172a, 0x1e293b, deckH);
          const sp = this.gridToIso(sx + 0.21, b.gy + b.h - 0.1);
          g.circle(sp.x, sp.y - deckH - 7, 4.2 + spPulse * 0.35).fill(0x1e293b).stroke({ color: b.powered ? 0x38bdf8 : 0x475569, width: 1.4 });
          // Authentic J-curved banana Line-Array hanging under the front rigging wing!
          const hangCount = isMain ? 6 : 4;
          const hangX = sp.x + dir * 3;
          const hangY = sp.y - roofZ + 7;
          this.drawLineArrayHang(g, hangX, hangY, dir, hangCount, isMain ? 15 : 12, 4.2, b.powered, beat, t);
        }
      }
    };

    // Draw stage interior in proper back-to-front order regardless of map rotation!
    if (viewingFromFront) {
      drawBackWallAndScreen();
      drawBand();
      drawFrontTrussAndPA();
    } else {
      drawFrontTrussAndPA();
      drawBand();
      drawBackWallAndScreen();
    }

    // Overhead Lattice Truss Beams + Weatherproof Canopy Roof
    this.drawTrussBeam(g, b.gx + 0.18, b.gy + b.h - 0.18, b.gx + b.w - 0.18, b.gy + b.h - 0.18, roofZ - 2, 7);
    this.drawTrussBeam(g, b.gx + 0.18, b.gy + 0.18, b.gx + 0.18, b.gy + b.h - 0.18, roofZ - 2, 7);
    this.drawTrussBeam(g, b.gx + b.w - 0.18, b.gy + 0.18, b.gx + b.w - 0.18, b.gy + b.h - 0.18, roofZ - 2, 7);

    if (isTent) {
      const peak = this.isoPyramid(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, roofZ + 6, 32, 0xfacc15, 0xef4444, 0xe11d48, 0x38bdf8, 0xffffff);
      g.moveTo(peak.x, peak.y).lineTo(peak.x, peak.y - 13).stroke({ color: 0xffffff, width: 2 });
      g.poly([peak.x, peak.y - 13, peak.x + 12, peak.y - 10, peak.x, peak.y - 7]).fill(0xfacc15);
    } else if (isMain) {
      this.isoBox(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, 7, 0x1e293b, 0xf97316, 0xea580c, roofZ + 4);
      const peak = this.isoPyramid(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, roofZ + 11, 22, 0xf97316, 0xea580c, 0xc2410c, 0x9a3412, 0xfef08a);
      g.moveTo(peak.x, peak.y).lineTo(peak.x, peak.y - 10).stroke({ color: 0xfacc15, width: 2.2 });
    } else {
      this.isoBox(g, b.gx + 0.05, b.gy + 0.05, b.w - 0.1, b.h - 0.1, 6, 0x0284c7, 0x0369a1, 0x075985, roofZ + 4);
      this.isoPyramid(g, b.gx + 0.05, b.gy + 0.05, b.w - 0.1, b.h - 0.1, roofZ + 10, 14, 0x38bdf8, 0x0284c7, 0x0369a1, 0x075985, 0xffffff);
    }

    // Volumetric Moving-Head Stage Spotlights!
    if (cfg.hasLights && b.powered) {
      const palette = LIGHT_THEMES[cfg.lightTheme % LIGHT_THEMES.length].colors;
      const beamCount = isMain ? 5 : 3;
      const beamAlpha = night > 0.3 ? 0.36 : 0.14;
      for (let i = 0; i < beamCount; i++) {
        const u = (i + 0.5) / beamCount;
        const origin = this.gridToIso(b.gx + b.w * u, b.gy + b.h - 0.18);
        const sweep = Math.sin(t * (2.1 + i * 0.3) + i * 1.3 + b.id) * 62;
        const col = palette[i % palette.length];
        g.circle(origin.x, origin.y - roofZ, 4).fill(col).stroke({ color: 0xffffff, width: 1 });
        this.lightGfx.poly([
          origin.x - 3, origin.y - roofZ,
          origin.x + 3, origin.y - roofZ,
          origin.x + sweep + 30, origin.y + 46,
          origin.x + sweep - 30, origin.y + 46
        ]).fill({ color: col, alpha: beamAlpha });
      }
    }
  }

  /**
   * 100% Rotation-Safe Backstage Production Compound!
   * Grounded asphalt yard + painted yellow tour-bus bay + strictly non-overlapping sub-objects
   * (VIP Artist Tent, Flight Cases, Crew Patio Umbrella, Rock Tour Coach Bus) sorted back-to-front in view-space!
   */
  drawBackstage(b, night) {
    const g = this.worldGfx;
    const wide = b.w >= b.h; // 3x2 vs 2x3

    // 1. Grounded backstage compound pad strictly inside footprint
    const padCol = lerpHex(0x475569, 0x1e293b, night);
    this.drawDiamond(g, b.gx + 0.03, b.gy + 0.03, b.w - 0.06, b.h - 0.06, padCol, 0.94, 0x94a3b8, 1.2, 1);

    // Painted yellow tour-bus parking bay lines strictly inside compound
    const bay = wide
      ? { gx: b.gx + 1.92, gy: b.gy + 0.1, w: 0.98, h: 1.8 }
      : { gx: b.gx + 0.1, gy: b.gy + 1.92, w: 1.8, h: 0.98 };
    this.drawDiamond(g, bay.gx, bay.gy, bay.w, bay.h, lerpHex(0x334155, 0x0f172a, night), 0.75, 0xfacc15, 1.4, 1.2);

    // 2. Define all 5 non-overlapping sub-objects strictly inside [b.gx..b.gx+b.w] x [b.gy..b.gy+b.h]
    const tent = wide
      ? { gx: b.gx + 0.1, gy: b.gy + 0.12, w: 1.26, h: 1.22 }
      : { gx: b.gx + 0.12, gy: b.gy + 0.1, w: 1.22, h: 1.26 };

    const fc1 = wide
      ? { gx: b.gx + 0.16, gy: b.gy + 1.48, w: 0.46, h: 0.36 }
      : { gx: b.gx + 1.48, gy: b.gy + 0.16, w: 0.36, h: 0.46 };

    const fc2 = wide
      ? { gx: b.gx + 0.74, gy: b.gy + 1.5, w: 0.44, h: 0.34 }
      : { gx: b.gx + 1.5, gy: b.gy + 0.74, w: 0.34, h: 0.44 };

    const patio = wide
      ? { gx: b.gx + 1.44, gy: b.gy + 0.3, w: 0.38, h: 0.38 }
      : { gx: b.gx + 0.3, gy: b.gy + 1.44, w: 0.38, h: 0.38 };

    const bus = wide
      ? { gx: b.gx + 1.98, gy: b.gy + 0.14, w: 0.86, h: 1.72, vertical: true }
      : { gx: b.gx + 0.14, gy: b.gy + 1.98, w: 1.72, h: 0.86, vertical: false };

    const parts = [
      {
        ...tent,
        draw: () => {
          this.drawContactShadow(g, tent.gx, tent.gy, tent.w, tent.h, 5, 4, 0.24);
          this.isoBox(g, tent.gx, tent.gy, tent.w, tent.h, 17, 0xf8fafc, 0xe2e8f0, 0xcbd5e1, 1);
          this.isoPyramid(g, tent.gx - 0.02, tent.gy - 0.02, tent.w + 0.04, tent.h + 0.04, 18, 22, 0x0284c7, 0x0369a1, 0x38bdf8, 0x075985, 0xffffff);
          // VIP star emblem on roof peak
          const pc = this.gridToIso(tent.gx + tent.w * 0.5, tent.gy + tent.h * 0.5);
          g.circle(pc.x, pc.y - 40, 3.2).fill(0xfacc15).stroke({ color: 0xffffff, width: 1 });
          if (night > 0.35) {
            this.lightGfx.circle(pc.x, pc.y - 12, 22).fill({ color: 0xfef08a, alpha: 0.2 * night });
          }
        }
      },
      {
        ...fc1,
        draw: () => {
          this.isoBox(g, fc1.gx, fc1.gy, fc1.w, fc1.h, 8.5, 0x334155, 0x1e293b, 0x0f172a, 1, 0xe2e8f0);
        }
      },
      {
        ...fc2,
        draw: () => {
          this.isoBox(g, fc2.gx, fc2.gy, fc2.w, fc2.h, 6.5, 0x475569, 0x1e293b, 0x0f172a, 1, 0xfacc15);
        }
      },
      {
        ...patio,
        draw: () => {
          const c = this.gridToIso(patio.gx + patio.w * 0.5, patio.gy + patio.h * 0.5);
          g.ellipse(c.x, c.y, 7, 3.5).fill(0xf8fafc).stroke({ color: 0x64748b, width: 1 });
          g.moveTo(c.x, c.y).lineTo(c.x, c.y - 15).stroke({ color: 0xcbd5e1, width: 2 });
          g.poly([c.x - 10, c.y - 13, c.x + 10, c.y - 13, c.x, c.y - 20]).fill(0xf97316).stroke({ color: 0xffffff, width: 1 });
        }
      },
      {
        ...bus,
        draw: () => {
          this.drawCoachBusRect(bus.gx, bus.gy, bus.w, bus.h, 0x0284c7, night, bus.vertical, false);
        }
      }
    ];

    // 3. Draw strictly back-to-front in CURRENT rotated view-space so ZERO overlap bugs ever occur!
    for (const part of this.sortSubParts(parts)) {
      part.draw();
    }
  }

  drawFOH(b, night, t) {
    const g = this.worldGfx;
    this.drawContactShadow(g, b.gx + 0.08, b.gy + 0.08, b.w - 0.16, b.h - 0.16, 6, 5, 0.24);
    this.isoBox(g, b.gx + 0.1, b.gy + 0.1, 1.8, 1.8, 4.5, 0x475569, 0x334155, 0x1e293b, 0);
    this.drawTrussColumn(g, b.gx + 0.18, b.gy + 0.18, 4.5, 36, 3);
    this.drawTrussColumn(g, b.gx + 1.82, b.gy + 0.18, 4.5, 36, 3);
    this.drawTrussColumn(g, b.gx + 0.18, b.gy + 1.82, 4.5, 36, 3);
    this.drawTrussColumn(g, b.gx + 1.82, b.gy + 1.82, 4.5, 36, 3);

    // Elevated mixing deck + front safety railing
    this.isoBox(g, b.gx + 0.14, b.gy + 0.14, 1.72, 1.72, 4, 0x334155, 0x1e293b, 0x0f172a, 15);
    const rL = this.gridToIso(b.gx + 0.2, b.gy + 1.8);
    const rR = this.gridToIso(b.gx + 1.8, b.gy + 1.8);
    g.moveTo(rL.x, rL.y - 26).lineTo(rR.x, rR.y - 26).stroke({ color: 0x94a3b8, width: 2 });

    // Large digital sound & lighting console desk
    this.isoBox(g, b.gx + 0.42, b.gy + 0.48, 1.16, 0.88, 8, 0x0f172a, 0x1e293b, 0x334155, 19);

    // Sound engineer at the console wearing headphones!
    const eng = this.gridToIso(b.gx + 1.0, b.gy + 1.38);
    g.roundRect(eng.x - 4, eng.y - 28, 8, 9, 2).fill(0x0284c7);
    g.circle(eng.x, eng.y - 32, 3.6).fill(0xfed7aa);
    g.moveTo(eng.x - 4, eng.y - 32).lineTo(eng.x - 3, eng.y - 36).lineTo(eng.x + 3, eng.y - 36).lineTo(eng.x + 4, eng.y - 32)
      .stroke({ color: 0xfacc15, width: 1.6 });
    g.circle(eng.x - 4, eng.y - 32, 1.5).fill(0xfacc15);
    g.circle(eng.x + 4, eng.y - 32, 1.5).fill(0xfacc15);

    if (b.powered) {
      const c = this.gridToIso(b.gx + 1.0, b.gy + 0.92);
      const cols = [0x4ade80, 0x38bdf8, 0xfacc15, 0xf472b6, 0x4ade80];
      cols.forEach((col, i) => {
        const a = 0.55 + 0.45 * Math.sin(t * 7.5 + i);
        g.circle(c.x - 12 + i * 6, c.y - 27, 2.2).fill({ color: col, alpha: a });
      });
      if (night > 0.3) this.lightGfx.circle(c.x, c.y - 27, 28).fill({ color: 0x38bdf8, alpha: 0.24 });
    }

    this.isoPyramid(g, b.gx + 0.06, b.gy + 0.06, 1.88, 1.88, 40, 19, 0xf97316, 0xea580c, 0xfb923c, 0xc2410c, 0xffffff);
  }

  /**
   * Authentic Pro Festival Line-Array Delay / PA Tower!
   * Steel X-outrigger ballast frame + twin stacked floor subwoofers + offset truss mast +
   * horizontal cantilevered jib boom + 6-cabinet J-curved banana line-array!
   */
  drawSpeakerTower(b, night, t) {
    const g = this.worldGfx;
    const active = b.powered && b.signaled;
    const beat = active ? this.audio.beatEnergy : 0;

    this.drawContactShadow(g, b.gx + 0.06, b.gy + 0.06, 0.88, 0.88, 6, 5, 0.26);

    // Steel X-outrigger ballast base + concrete blocks
    this.drawDiamond(g, b.gx + 0.08, b.gy + 0.08, 0.84, 0.84, 0x334155, 0.95, 0x0f172a, 1.3, 1);
    this.isoBox(g, b.gx + 0.14, b.gy + 0.14, 0.72, 0.72, 4.5, 0x94a3b8, 0x64748b, 0x475569, 1);

    // Twin stacked floor subwoofers at the base with pulsing circular woofer grilles
    this.isoBox(g, b.gx + 0.26, b.gy + 0.42, 0.48, 0.42, 11, 0x1e293b, 0x0f172a, 0x1e293b, 5.5, 0x475569);
    const subP = this.gridToIso(b.gx + 0.5, b.gy + 0.82);
    g.circle(subP.x - 4, subP.y - 10, 3.2 + beat * 0.9).fill(0x1e293b).stroke({ color: active ? 0x38bdf8 : 0x64748b, width: 1.2 });
    g.circle(subP.x + 4, subP.y - 10, 3.2 + beat * 0.9).fill(0x1e293b).stroke({ color: active ? 0x38bdf8 : 0x64748b, width: 1.2 });

    // Tall aluminum lattice PA mast slightly behind center so the J-array hangs cleanly forward
    const mastX = b.gx + 0.32;
    const mastY = b.gy + 0.32;
    const mastH = 56;
    this.drawTrussColumn(g, mastX, mastY, 5.5, mastH, 3.8);

    const mastTop = this.gridToIso(mastX, mastY);
    const topY = mastTop.y - 5.5 - mastH;

    // Facing direction reacts cleanly to building rotation + map rotation!
    const effRot = (b.rot + this.camRot) % 4;
    const dirX = (effRot === 1 || effRot === 2) ? -1 : 1;

    // Cantilevered horizontal rigging jib boom + diagonal strut + black chain hoist motor
    const jibEndX = mastTop.x + dirX * 16;
    const jibY = topY + 2;
    g.moveTo(mastTop.x - dirX * 4, jibY).lineTo(jibEndX, jibY).stroke({ color: 0xe2e8f0, width: 3.4, cap: 'round' });
    g.moveTo(mastTop.x, jibY + 13).lineTo(mastTop.x + dirX * 11, jibY).stroke({ color: 0x94a3b8, width: 2.0 });
    g.roundRect(mastTop.x + dirX * 2 - 3, jibY - 3, 6, 5, 1).fill(0x1e293b).stroke({ color: 0xfacc15, width: 0.9 });

    // Suspended 6-box J-curved banana Line-Array hanging cleanly clear of the mast!
    this.drawLineArrayHang(g, jibEndX - dirX * 2, jibY + 6, dirX, 6, 15.5, 4.1, active, beat, t);

    if (active && night > 0.3) {
      this.lightGfx.circle(jibEndX, jibY + 18, 22).fill({ color: 0x38bdf8, alpha: 0.16 * night });
    }
  }

  /**
   * Standalone LED Storskærm Tower — SYNCS via blue Lydkabel with its connected stage!
   * Without a blue Lydkabel, displays TV SMPTE Color Test Bars until connected!
   */
  drawScreenTower(b, night, t) {
    const g = this.worldGfx;
    this.drawContactShadow(g, b.gx + 0.08, b.gy + 0.18, b.w - 0.16, b.h - 0.36, 6, 5, 0.25);

    this.isoBox(g, b.gx + 0.08, b.gy + 0.2, b.w - 0.16, b.h - 0.4, 6, 0x94a3b8, 0x64748b, 0x475569, 0);
    if (b.w >= b.h) {
      this.drawTrussColumn(g, b.gx + b.w * 0.26, b.gy + b.h * 0.5, 6, 22, 3.2);
      this.drawTrussColumn(g, b.gx + b.w * 0.74, b.gy + b.h * 0.5, 6, 22, 3.2);
    } else {
      this.drawTrussColumn(g, b.gx + b.w * 0.5, b.gy + b.h * 0.26, 6, 22, 3.2);
      this.drawTrussColumn(g, b.gx + b.w * 0.5, b.gy + b.h * 0.74, 6, 22, 3.2);
    }

    const cabX = b.gx + (b.w >= b.h ? 0.05 : 0.22);
    const cabY = b.gy + (b.w >= b.h ? 0.22 : 0.05);
    const cabW = b.w - (b.w >= b.h ? 0.1 : 0.44);
    const cabH = b.h - (b.w >= b.h ? 0.44 : 0.1);
    const zBot = 24;
    const scrH = 36;
    const box = this.isoBox(g, cabX, cabY, cabW, cabH, scrH, 0x1e293b, 0x0f172a, 0x090d16, zBot, 0x64748b);

    const syncedStage = this.findSyncedStage(b);
    const hasLiveSignal = !!(b.signaled && syncedStage);
    const screenMode = syncedStage?.stageConfig ? syncedStage.stageConfig.screenMode : 0;
    const lightIdx = syncedStage?.stageConfig ? syncedStage.stageConfig.lightTheme : 0;
    const palette = LIGHT_THEMES[lightIdx % LIGHT_THEMES.length].colors;
    const beat = (b.powered && hasLiveSignal) ? this.audio.beatEnergy : 0;

    const faceIsLeft = (box.vx1 - box.vx0) >= (box.vy1 - box.vy0);
    const pA = faceIsLeft ? box.b3 : box.b2;
    const pB = faceIsLeft ? box.b2 : box.b1;

    this.drawLedQuad(g, pA, pB, zBot + 1.5, zBot + scrH - 1.5, b.powered, screenMode, palette, t, beat, night, hasLiveSignal);
  }

  drawLightTower(b, night, t) {
    const g = this.worldGfx;
    this.drawContactShadow(g, b.gx + 0.14, b.gy + 0.14, 0.72, 0.72, 5, 4, 0.24);
    this.isoBox(g, b.gx + 0.16, b.gy + 0.16, 0.68, 0.68, 6.5, 0x94a3b8, 0x64748b, 0x475569, 0);
    this.drawTrussColumn(g, b.gx + 0.5, b.gy + 0.5, 6.5, 54, 3.8);
    const top = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    g.moveTo(top.x - 15, top.y - 60).lineTo(top.x + 15, top.y - 60).stroke({ color: 0xe2e8f0, width: 3.6 });

    const syncedStage = this.findSyncedStage(b);
    // Blue Lydkabel unlocks synchronized colorful concert show beams; power-only gives warm-white floodlights!
    const cols = (b.signaled && syncedStage?.stageConfig)
      ? LIGHT_THEMES[syncedStage.stageConfig.lightTheme % LIGHT_THEMES.length].colors
      : [0xfef9c3, 0xfef08a, 0xffffff, 0xfef9c3];

    for (let i = 0; i < 4; i++) {
      const fx = top.x - 10.5 + i * 7;
      g.circle(fx, top.y - 58, 3.2).fill(b.powered ? cols[i % cols.length] : 0x334155);
    }
    if (b.powered) {
      const sweep = b.signaled ? Math.sin(t * 2.4 + b.id) * 65 : Math.sin(t * 0.7 + b.id) * 16;
      const col = cols[b.id % cols.length];
      this.lightGfx.poly([
        top.x - 6, top.y - 58, top.x + 6, top.y - 58,
        top.x + sweep + 36, top.y + 34, top.x + sweep - 36, top.y + 34
      ]).fill({ color: col, alpha: night > 0.3 ? (b.signaled ? 0.38 : 0.22) : 0.13 });
    }
  }

  /**
   * Upgraded Festival Main Entrance Portal (rotation-safe at every angle!)
   * Features non-slip entrance carpet with yellow lane arrows, twin aluminum box-truss towers,
   * 3 RFID wristband scanner turnstiles, high-vis crew ticket guard, overhead truss bridge,
   * beveled blue & gold Festival Arch Banner with twinkling marquee bulbs & colorful bunting!
   */
  drawCheckpoint(b, night, t) {
    const g = this.worldGfx;
    const horiz = b.w >= b.h; // 2x1 vs 1x2

    // 1. Dark non-slip entrance mat + painted yellow directional entry chevron arrows
    this.drawDiamond(g, b.gx + 0.04, b.gy + 0.04, b.w - 0.08, b.h - 0.08, lerpHex(0x334155, 0x111827, night), 0.9, 0x64748b, 1.1, 0.8);
    const arrowSteps = [0.32, 0.68];
    for (const u of arrowSteps) {
      const a0 = horiz ? this.gridToIso(b.gx + b.w * u, b.gy + 0.22) : this.gridToIso(b.gx + 0.22, b.gy + b.h * u);
      const a1 = horiz ? this.gridToIso(b.gx + b.w * u, b.gy + 0.78) : this.gridToIso(b.gx + 0.78, b.gy + b.h * u);
      g.moveTo(a0.x, a0.y - 1).lineTo(a1.x, a1.y - 1).stroke({ color: 0xfacc15, width: 2.0, alpha: 0.75 });
    }

    // 2. Sub-parts (twin truss towers + 3 RFID turnstiles + high-vis crew guard) sorted back-to-front in view-space!
    const towerA = horiz ? { gx: b.gx + 0.06, gy: b.gy + 0.34, w: 0.24, h: 0.32 } : { gx: b.gx + 0.34, gy: b.gy + 0.06, w: 0.32, h: 0.24 };
    const towerB = horiz ? { gx: b.gx + b.w - 0.3, gy: b.gy + 0.34, w: 0.24, h: 0.32 } : { gx: b.gx + 0.34, gy: b.gy + b.h - 0.3, w: 0.32, h: 0.24 };

    const parts = [
      {
        ...towerA,
        draw: () => {
          this.isoBox(g, towerA.gx, towerA.gy, towerA.w, towerA.h, 5, 0x94a3b8, 0x64748b, 0x475569, 0.8);
          this.drawTrussColumn(g, towerA.gx + towerA.w * 0.5, towerA.gy + towerA.h * 0.5, 5.5, 36, 3.8);
        }
      },
      {
        ...towerB,
        draw: () => {
          this.isoBox(g, towerB.gx, towerB.gy, towerB.w, towerB.h, 5, 0x94a3b8, 0x64748b, 0x475569, 0.8);
          this.drawTrussColumn(g, towerB.gx + towerB.w * 0.5, towerB.gy + towerB.h * 0.5, 5.5, 36, 3.8);
        }
      }
    ];

    // 3 yellow RFID wristband scanner kiosks across the entrance lane
    for (const u of [0.28, 0.5, 0.72]) {
      const kx = horiz ? b.gx + b.w * u - 0.11 : b.gx + 0.39;
      const ky = horiz ? b.gy + 0.39 : b.gy + b.h * u - 0.11;
      parts.push({
        gx: kx, gy: ky, w: 0.22, h: 0.22,
        draw: () => {
          this.isoBox(g, kx, ky, 0.22, 0.22, 12.5, 0xfacc15, 0xf59e0b, 0xd97706, 1);
          const kp = this.gridToIso(kx + 0.11, ky + 0.11);
          // Brushed steel turnstile tripod bar + glowing green RFID check LED
          g.moveTo(kp.x - 5, kp.y - 9).lineTo(kp.x + 5, kp.y - 9).stroke({ color: 0xe2e8f0, width: 1.6 });
          const ledCol = b.powered ? (Math.sin(t * 5 + u * 8) > -0.3 ? 0x4ade80 : 0x16a34a) : 0x475569;
          g.circle(kp.x, kp.y - 14, 2.2).fill(ledCol).stroke({ color: 0x0f172a, width: 0.7 });
        }
      });
    }

    // Friendly festival ticket crew volunteer wearing high-vis neon vest beside towerA!
    const guardPos = horiz ? { gx: b.gx + 0.26, gy: b.gy + 0.74 } : { gx: b.gx + 0.74, gy: b.gy + 0.26 };
    parts.push({
      gx: guardPos.gx - 0.1, gy: guardPos.gy - 0.1, w: 0.2, h: 0.2,
      draw: () => {
        const gp = this.gridToIso(guardPos.gx, guardPos.gy);
        g.ellipse(gp.x, gp.y + 1, 4, 2).fill({ color: 0x000000, alpha: 0.25 });
        g.roundRect(gp.x - 3.6, gp.y - 10, 7.2, 8.5, 2).fill(0xa3e635).stroke({ color: 0x0f172a, width: 0.7 });
        g.moveTo(gp.x - 3, gp.y - 6.5).lineTo(gp.x + 3, gp.y - 6.5).stroke({ color: 0xffffff, width: 1.3 });
        g.circle(gp.x, gp.y - 13, 3.2).fill(0xfed7aa);
        g.ellipse(gp.x, gp.y - 15.2, 3.8, 1.7).fill(0x0284c7);
      }
    });

    for (const part of this.sortSubParts(parts)) {
      part.draw();
    }

    // 3. Overhead Horizontal Lattice Truss Bridge + Festival Portal Arch Banner
    const pA = this.gridToIso(towerA.gx + towerA.w * 0.5, towerA.gy + towerA.h * 0.5);
    const pB = this.gridToIso(towerB.gx + towerB.w * 0.5, towerB.gy + towerB.h * 0.5);
    this.drawTrussBeam(
      g,
      towerA.gx + towerA.w * 0.5, towerA.gy + towerA.h * 0.5,
      towerB.gx + towerB.w * 0.5, towerB.gy + towerB.h * 0.5,
      36, 6
    );

    // Sleek beveled blue & gold Festival Entrance Gantry Banner
    const banX = horiz ? b.gx + 0.04 : b.gx + 0.26;
    const banY = horiz ? b.gy + 0.26 : b.gy + 0.04;
    const banW = horiz ? b.w - 0.08 : 0.48;
    const banH = horiz ? 0.48 : b.h - 0.08;
    this.isoBox(g, banX, banY, banW, banH, 10, 0x38bdf8, 0x0284c7, 0x0369a1, 41, 0xfacc15);
    this.isoBox(g, banX - 0.02, banY - 0.02, banW + 0.04, banH + 0.04, 2.2, 0xfef08a, 0xfacc15, 0xeab308, 51, null);

    // Colorful hanging triangular festival bunting pennants beneath the gantry!
    const flagCols = [0xfacc15, 0xef4444, 0x4ade80, 0xf472b6, 0x38bdf8, 0xf97316];
    for (let i = 0; i < 6; i++) {
      const u0 = 0.08 + i * 0.145, u1 = u0 + 0.125;
      const ax = lerp(pA.x, pB.x, u0), ay = lerp(pA.y, pB.y, u0) - 36;
      const bx = lerp(pA.x, pB.x, u1), by = lerp(pA.y, pB.y, u1) - 36;
      g.poly([ax, ay, bx, by, (ax + bx) * 0.5, (ay + by) * 0.5 + 7.5]).fill(flagCols[i]);
    }

    // Warm twinkling marquee fairground bulbs along top rim + night entrance glow!
    if (b.powered) {
      for (let i = 0; i < 6; i++) {
        const u = 0.08 + (i / 5) * 0.84;
        const bx = lerp(pA.x, pB.x, u);
        const by = lerp(pA.y, pB.y, u) - 53.5;
        const tw = 0.55 + 0.45 * Math.sin(t * 6.5 + i * 1.1);
        g.circle(bx, by, 2.2).fill({ color: 0xfef08a, alpha: tw });
      }
      if (night > 0.25) {
        const midX = (pA.x + pB.x) * 0.5, midY = (pA.y + pB.y) * 0.5;
        this.lightGfx.circle(midX, midY - 30, 34).fill({ color: 0x38bdf8, alpha: 0.22 * night });
      }
    }
  }

  drawWasteStation(b) {
    const g = this.worldGfx;
    this.drawContactShadow(g, b.gx + 0.06, b.gy + 0.08, 0.88, 0.84, 4, 3, 0.22);
    this.isoBox(g, b.gx + 0.06, b.gy + 0.08, 0.88, 0.84, 3, 0x64748b, 0x475569, 0x334155, 0);
    const bins = [
      { gx: b.gx + 0.1, gy: b.gy + 0.2, w: 0.24, h: 0.55, topC: 0x22c55e, sideC: 0x15803d },
      { gx: b.gx + 0.38, gy: b.gy + 0.2, w: 0.24, h: 0.55, topC: 0x38bdf8, sideC: 0x0369a1 },
      { gx: b.gx + 0.66, gy: b.gy + 0.2, w: 0.24, h: 0.55, topC: 0xf59e0b, sideC: 0xb45309 }
    ];
    for (const bin of this.sortSubParts(bins)) {
      this.isoBox(g, bin.gx, bin.gy, bin.w, bin.h, 13, bin.topC, bin.sideC, bin.sideC, 3);
      this.isoBox(g, bin.gx, bin.gy, bin.w, 0.28, 4, 0x0f172a, bin.topC, bin.sideC, 16);
    }
    this.isoBox(g, b.gx + 0.08, b.gy + 0.12, 0.84, 0.72, 3, 0x16a34a, 0x15803d, 0x166534, 24, 0xffffff);
  }

  drawFoodStall(b, night, t) {
    const g = this.worldGfx;
    this.drawContactShadow(g, b.gx + 0.06, b.gy + 0.08, b.w - 0.12, b.h - 0.16, 6, 5, 0.24);
    this.isoBox(g, b.gx + 0.08, b.gy + 0.12, b.w - 0.16, b.h - 0.24, 11, 0xfef3c7, 0xd97706, 0xb45309, 0);
    this.isoBox(g, b.gx + 0.16, b.gy + 0.18, b.w - 0.32, b.h - 0.36, 10, 0x1e293b, 0x0f172a, 0x1e293b, 11);

    const stripes = 5;
    const stripeParts = [];
    for (let i = 0; i < stripes; i++) {
      const col = i % 2 === 0 ? 0xef4444 : 0xffffff;
      const sx = b.w >= b.h ? b.gx + 0.04 + (i / stripes) * (b.w - 0.08) : b.gx + 0.04;
      const sy = b.w >= b.h ? b.gy + 0.04 : b.gy + 0.04 + (i / stripes) * (b.h - 0.08);
      const sw = b.w >= b.h ? (b.w - 0.08) / stripes : b.w - 0.08;
      const sh = b.w >= b.h ? b.h - 0.08 : (b.h - 0.08) / stripes;
      stripeParts.push({ gx: sx, gy: sy, w: sw, h: sh, col });
    }
    for (const sp of this.sortSubParts(stripeParts)) {
      this.isoBox(g, sp.gx, sp.gy, sp.w, sp.h, 6, sp.col, sp.col, lerpHex(sp.col, 0x0f172a, 0.15), 21, null);
    }

    const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
    g.poly([c.x - 5.5, c.y - 34, c.x + 5.5, c.y - 34, c.x, c.y - 25]).fill(0xf59e0b);
    g.circle(c.x, c.y - 37.5, 5.8).fill(0xf9a8d4).stroke({ color: 0xffffff, width: 1 });

    if (b.powered) {
      const glow = 0.7 + 0.3 * Math.sin(t * 4 + b.id);
      for (let i = 0; i < 4; i++) {
        const bx = c.x - 15 + i * 10;
        g.circle(bx, c.y - 21, 2.0).fill({ color: 0xfef08a, alpha: glow });
      }
      if (night > 0.25) {
        this.lightGfx.circle(c.x, c.y - 16, 34).fill({ color: 0xfde047, alpha: 0.28 * night });
      }
    }
  }

  drawToilet(b) {
    const g = this.worldGfx;
    this.drawContactShadow(g, b.gx + 0.06, b.gy + 0.08, b.w - 0.12, b.h - 0.16, 5, 4, 0.22);
    const cols = [0x38bdf8, 0x2dd4bf, 0xfacc15];
    const stalls = [];
    for (let i = 0; i < 3; i++) {
      const ox = b.w > b.h ? i * 0.62 + 0.08 : 0.15;
      const oy = b.w > b.h ? 0.15 : i * 0.62 + 0.08;
      stalls.push({ gx: b.gx + ox, gy: b.gy + oy, w: 0.5, h: 0.5, col: cols[i] });
    }
    for (const st of this.sortSubParts(stalls)) {
      this.isoBox(g, st.gx, st.gy, st.w, st.h, 20, st.col, st.col, lerpHex(st.col, 0x0f172a, 0.22), 0);
      this.isoBox(g, st.gx - 0.02, st.gy - 0.02, 0.54, 0.54, 3, 0xffffff, 0xe2e8f0, 0xcbd5e1, 20, 0x64748b);
    }
  }

  drawCamping(b, night, t) {
    const g = this.worldGfx;
    const tents = [
      { gx: b.gx + 0.18, gy: b.gy + 0.18, w: 0.74, h: 0.74, col: 0xf97316 },
      { gx: b.gx + 1.08, gy: b.gy + 0.24, w: 0.74, h: 0.74, col: 0x38bdf8 },
      { gx: b.gx + 0.54, gy: b.gy + 1.08, w: 0.74, h: 0.74, col: 0x4ade80 }
    ];
    for (const tn of this.sortSubParts(tents)) {
      this.drawContactShadow(g, tn.gx, tn.gy, tn.w, tn.h, 4, 3, 0.2);
      const dark = lerpHex(tn.col, 0x0f172a, 0.28);
      const mid = lerpHex(tn.col, 0x0f172a, 0.14);
      this.isoPyramid(g, tn.gx, tn.gy, tn.w, tn.h, 0, 22, tn.col, dark, mid, dark, 0x0f172a);
      if (night > 0.35) {
        const c = this.gridToIso(tn.gx + 0.37, tn.gy + 0.37);
        const flicker = 0.2 + 0.06 * Math.sin(t * 6 + tn.gx * 5);
        this.lightGfx.circle(c.x, c.y - 7, 14).fill({ color: 0xfef08a, alpha: flicker * night });
      }
    }
  }

  drawFerrisWheel(b, night, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
    const hubY = c.y - 74;
    const R = 52;

    this.drawContactShadow(g, b.gx + 0.2, b.gy + 0.2, b.w - 0.4, b.h - 0.4, 8, 6, 0.25);
    this.isoBox(g, b.gx + 0.22, b.gy + 0.22, b.w - 0.44, b.h - 0.44, 6.5, 0x475569, 0x334155, 0x1e293b, 0);
    // Steel A-frame support towers
    g.moveTo(c.x - 36, c.y - 4).lineTo(c.x, hubY).lineTo(c.x + 36, c.y - 4).stroke({ color: 0xe2e8f0, width: 5.5 });
    g.moveTo(c.x - 24, c.y - 18).lineTo(c.x + 24, c.y - 18).stroke({ color: 0x94a3b8, width: 2.5 });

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
      g.roundRect(gx - 6.8, gy, 13.6, 10.5, 3).fill(cabinCols[i]).stroke({ color: 0xffffff, width: 1.2 });
      g.rect(gx - 4.5, gy + 2, 9, 4.2).fill(night > 0.35 && b.powered ? 0xfef9c3 : 0x0f172a);
      // Fairground rim light bulb
      if (b.powered) {
        const bulbA = 0.6 + 0.4 * Math.sin(t * 8 + i);
        g.circle(gx, gy - 1, 2.2).fill({ color: 0xfef08a, alpha: bulbA });
      }
    }
    g.circle(c.x, hubY, 9.5).fill(0xef4444).stroke({ color: 0xfacc15, width: 2.5 });
    if (b.powered && night > 0.25) {
      this.lightGfx.circle(c.x, hubY, R + 20).fill({ color: 0xfacc15, alpha: 0.2 * night });
    }
  }

  drawFireworksRamp(b) {
    const g = this.worldGfx;
    this.drawContactShadow(g, b.gx + 0.14, b.gy + 0.14, 0.72, 0.72, 4, 3, 0.22);
    this.isoBox(g, b.gx + 0.14, b.gy + 0.14, 0.72, 0.72, 9, 0x334155, 0xef4444, 0xb91c1c, 0);
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    const cols = [0xfacc15, 0x38bdf8, 0xf472b6, 0x4ade80];
    for (let i = 0; i < 4; i++) {
      const ox = -9 + i * 6;
      g.rect(c.x + ox - 2, c.y - 22, 4, 13).fill(0xe2e8f0).stroke({ color: 0x0f172a, width: 0.8 });
      g.poly([c.x + ox - 3.5, c.y - 22, c.x + ox + 3.5, c.y - 22, c.x + ox, c.y - 29]).fill(cols[i]);
    }
  }

  drawTree(b, night, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(b.gx + 0.5, b.gy + 0.5);
    const sway = Math.sin(t * 1.9 + b.gx * 0.7 + b.gy * 0.5) * 1.5;
    g.ellipse(c.x + 4, c.y + 3, 15, 7).fill({ color: 0x050b14, alpha: 0.24 });
    // Bark trunk with subtle highlight
    g.roundRect(c.x - 3.6, c.y - 19, 7.2, 19, 2).fill(lerpHex(0x6b3a19, 0x2b180b, night));
    g.rect(c.x - 2.4, c.y - 18, 2, 16).fill({ color: lerpHex(0x92552b, 0x3b2210, night), alpha: 0.7 });

    const leafDeep = lerpHex(0x166534, 0x0d301e, night);
    const leafDark = lerpHex(0x1f8545, 0x13422b, night);
    const leafMid = lerpHex(0x2fb35a, 0x1b5e3c, night);
    const leafHi = lerpHex(0x52d677, 0x29784e, night);
    g.circle(c.x - 9 + sway, c.y - 19, 10).fill(leafDeep);
    g.circle(c.x + 9 + sway, c.y - 19, 10).fill(leafDeep);
    g.circle(c.x + sway, c.y - 24, 14.5).fill(leafDark);
    g.circle(c.x - 3 + sway, c.y - 28, 11.5).fill(leafMid);
    g.circle(c.x - 5 + sway, c.y - 32, 7.2).fill(leafHi);
  }

  // ---- DETAILED VEHICLES & CROWD ----
  drawTechForklift(tr, t) {
    const g = this.worldGfx;
    const c = this.gridToIso(tr.x, tr.y);
    g.ellipse(c.x + 2, c.y + 3, 14, 7).fill({ color: 0x000000, alpha: 0.26 });
    g.circle(c.x - 6, c.y - 1, 3.6).fill(0x0f172a);
    g.circle(c.x + 6, c.y - 1, 3.6).fill(0x0f172a);
    this.isoBox(g, tr.x - 0.3, tr.y - 0.3, 0.6, 0.6, 8, 0xfacc15, 0xf59e0b, 0xd97706, 3);
    this.isoBox(g, tr.x - 0.22, tr.y - 0.22, 0.44, 0.44, 9, 0x334155, 0xbae6fd, 0x0f172a, 11);
    this.isoBox(g, tr.x + 0.22, tr.y - 0.16, 0.32, 0.32, 6, 0x334155, 0x0f172a, 0x1e293b, 5, 0xe2e8f0);
    const flash = Math.sin(t * 14) > 0;
    g.circle(c.x, c.y - 22, 3.2).fill(flash ? 0xf97316 : 0xfef08a);
  }

  drawGuest(guest, t) {
    const g = this.worldGfx;
    const p = this.gridToIso(guest.x, guest.y);
    const isDancing = guest.state === 'dancing';
    const jump = isDancing
      ? Math.abs(Math.sin(t * 7.5 + guest.phase)) * (3.5 + this.audio.beatEnergy * 4.5)
      : Math.abs(Math.sin(t * 10 + guest.phase)) * 1.8;
    const stride = isDancing ? 0 : Math.sin(t * 11 + guest.phase) * 1.8;
    const y = p.y - jump;

    // Ground shadow
    g.ellipse(p.x, p.y + 1, 4.0, 2.0).fill({ color: 0x000000, alpha: 0.26 });
    // Little dark trousers/legs
    g.moveTo(p.x - 1.6, y - 3).lineTo(p.x - 1.8 - stride, y).stroke({ color: 0x1e293b, width: 2.0 });
    g.moveTo(p.x + 1.6, y - 3).lineTo(p.x + 1.8 + stride, y).stroke({ color: 0x1e293b, width: 2.0 });
    // Shirt torso
    g.roundRect(p.x - 3.6, y - 10.5, 7.2, 8.2, 2.2).fill(guest.shirt).stroke({ color: 0x0f172a, width: 0.6, alpha: 0.45 });
    // Raised cheering hands when dancing at a stage!
    if (isDancing) {
      const wave = Math.sin(t * 12 + guest.phase) * 1.6;
      g.moveTo(p.x - 3.4, y - 8).lineTo(p.x - 5.5, y - 13.5 + wave).stroke({ color: 0xfed7aa, width: 1.6 });
      g.moveTo(p.x + 3.4, y - 8).lineTo(p.x + 5.5, y - 13.5 - wave).stroke({ color: 0xfed7aa, width: 1.6 });
    }
    // Head + festival bucket hat / hair
    g.circle(p.x, y - 13.2, 3.3).fill(0xfed7aa);
    if (guest.hat) {
      g.ellipse(p.x, y - 15.6, 3.8, 1.8).fill(guest.hat);
    } else {
      g.ellipse(p.x, y - 15.2, 3.1, 1.7).fill(0x3b2314);
    }
    if (guest.bubble) this.getLabel(guest.bubble, p.x, y - 25, 0xffffff, 13);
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
