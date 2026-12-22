import { CATALOG, CATEGORIES, LIGHT_THEMES, MUSIC_GENRES, SCREEN_MODES, getItemsByCategory } from './catalog.js';
import { FestivalAudio } from './audio.js';
import { FestivalWorld } from './world.js';
import { FestivalSimulation } from './simulation.js';
import { IsometricRenderer } from './renderer.js';

const world = new FestivalWorld();
const audio = new FestivalAudio();
const sim = new FestivalSimulation(world, audio);
const renderer = new IsometricRenderer(document.getElementById('pixi-mount'), world, sim, audio);

// UI State
let activeCategory = 'stages';
let activeTool = 'select';
let activeRot = 0;
let inspectedStageId = null;

// Camera & Mouse Input State
const keys = new Set();
let isPanning = false;
let panStart = { x: 0, y: 0, camX: 0, camY: 0 };
let isDraggingBuild = false;
let dragStartTile = null;

// DOM refs
const catTabsEl = document.getElementById('cat-tabs');
const itemPaletteEl = document.getElementById('item-palette');
const hintIconEl = document.getElementById('hint-icon');
const hintTextEl = document.getElementById('hint-text');
const festNameEl = document.getElementById('festival-name-label');
const statGuestsEl = document.getElementById('stat-guests');
const statHappyEl = document.getElementById('stat-happy');
const statCleanEl = document.getElementById('stat-clean');
const statPowerEl = document.getElementById('stat-power');
const welcomeModal = document.getElementById('welcome-modal');
const stageModal = document.getElementById('stage-modal');
const saveModal = document.getElementById('save-modal');

// =============================================================================
// 1. TOOL & CATEGORY UI
// =============================================================================
function setHint(icon, text) {
  hintIconEl.textContent = icon;
  hintTextEl.textContent = text;
}

function selectTool(toolId) {
  activeTool = toolId;
  renderer.activeTool = toolId;
  renderer.previewLine = [];

  document.getElementById('tool-select').classList.toggle('active', toolId === 'select');
  document.getElementById('tool-bulldoze').classList.toggle('active', toolId === 'bulldoze');

  if (toolId === 'select') {
    setHint('👆', 'Klik på en scene for at åbne Tekniker-panelet — eller klik på kran, pariserhjul eller fyrværkeri!');
  } else if (toolId === 'bulldoze') {
    setHint('🚜', 'Bulldozer: Klik eller træk over ting du vil fjerne!');
  } else if (CATALOG[toolId]) {
    const def = CATALOG[toolId];
    setHint(def.icon, `${def.name}: ${def.desc}${def.rotatable ? ' (Tryk R for at dreje)' : ''}`);
  }
  renderPalette();
}

function renderCategories() {
  catTabsEl.innerHTML = '';
  for (const cat of CATEGORIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cat-tab ${activeCategory === cat.id ? 'active' : ''}`;
    btn.innerHTML = `<span>${cat.icon}</span><span>${cat.label}</span>`;
    btn.addEventListener('click', () => {
      activeCategory = cat.id;
      renderCategories();
      renderPalette();
    });
    catTabsEl.appendChild(btn);
  }
}

function renderPalette() {
  itemPaletteEl.innerHTML = '';
  const items = getItemsByCategory(activeCategory);
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `build-card ${activeTool === item.id ? 'active' : ''}`;
    btn.title = item.desc;
    btn.innerHTML = `<span class="ico">${item.icon}</span><span class="lbl">${item.name}</span>`;
    btn.addEventListener('click', () => {
      audio.ensureContext();
      selectTool(item.id);
    });
    itemPaletteEl.appendChild(btn);
  }
}

// =============================================================================
// 2. LINE-BUILDING HELPER (Classic SimCity Axis-Snapped Strips!)
// =============================================================================
function computeLineTiles(a, b) {
  if (!a || !b) return [];
  const dx = b.gx - a.gx;
  const dy = b.gy - a.gy;
  const tiles = [];
  if (Math.abs(dx) >= Math.abs(dy)) {
    const step = dx >= 0 ? 1 : -1;
    for (let x = a.gx; x !== b.gx + step; x += step) {
      if (world.inBounds(x, a.gy)) tiles.push({ gx: x, gy: a.gy });
    }
  } else {
    const step = dy >= 0 ? 1 : -1;
    for (let y = a.gy; y !== b.gy + step; y += step) {
      if (world.inBounds(a.gx, y)) tiles.push({ gx: a.gx, gy: y });
    }
  }
  return tiles;
}

function applyToolAt(gx, gy, isDragBatch = false) {
  if (!world.inBounds(gx, gy)) return;

  if (activeTool === 'bulldoze') {
    const res = world.bulldoze(gx, gy);
    if (res.removed) {
      audio.playBulldoze();
      sim.spawnBurstAt(gx + 0.5, gy + 0.5, 10, [0x94a3b8, 0xfef08a, 0xd6d3d1]);
    }
    return;
  }

  if (activeTool === 'select') {
    const b = world.getBuildingAt(gx, gy);
    if (!b) {
      renderer.selectedBuildingId = null;
      return;
    }
    renderer.selectedBuildingId = b.id;
    const def = CATALOG[b.type];
    if (def.isStage) {
      openStageWorkshop(b);
    } else if (b.type === 'fireworks') {
      sim.spawnFireworkRocket(b.gx + 0.5, b.gy + 0.5, 0);
      sim.spawnFireworkRocket(b.gx + 0.5, b.gy + 0.5, 0.22);
      sim.addFloatingText(b.gx + 0.5, b.gy + 0.5, '🎆 BOOM!', 0xf472b6);
    } else if (b.type === 'crane') {
      b.craneTarget = ((b.craneTarget || 0) === 0) ? -32 : 0;
      audio.playCraneWinch(65);
      sim.addFloatingText(b.gx + 1, b.gy + 0.5, '🏗️ Kran svinger!', 0xfacc15);
    } else if (b.type === 'ferris') {
      b.ferrisBoost = 1.6;
      audio.playFanfare();
      sim.addFloatingText(b.gx + 1.5, b.gy + 1.5, '🎡 Ekstra fart!', 0x38bdf8);
    } else if (b.type === 'checkpoint') {
      audio.playScannerBeep();
      sim.addFloatingText(b.gx + 1, b.gy + 0.5, '🎟️ Bip-bip! Armbånd OK!', 0x4ade80);
    } else if (b.type === 'generator') {
      audio.playCableZap();
      sim.addFloatingText(b.gx + 1, b.gy + 0.5, '⚡ Fuld strøm!', 0xfacc15);
    } else {
      audio.playPlace(false);
      sim.addFloatingText(b.gx + b.w / 2, b.gy + b.h / 2, `${def.icon} ${def.name}`, 0xffffff);
    }
    return;
  }

  const def = CATALOG[activeTool];
  if (!def) return;

  const res = world.placeItem(activeTool, gx, gy, activeRot);
  if (!res.placed) return;

  if (res.kind === 'cable') {
    audio.playCableZap();
  } else {
    audio.playPlace(def.w > 1 || def.h > 1);
  }

  const cx = gx + (res.building ? res.building.w / 2 : 0.5);
  const cy = gy + (res.building ? res.building.h / 2 : 0.5);
  sim.spawnBurstAt(cx, cy, def.w > 1 ? 20 : 8);

  // Dispatch yellow Technician Truck / Forklift for bigger buildings!
  if (res.kind === 'building' && (def.isStage || def.w >= 2 || def.id === 'speakers' || def.id === 'light_tower')) {
    sim.dispatchTechTruck(gx, gy);
  }

  // Celebrate newly powered buildings!
  if (res.newlyPowered && res.newlyPowered.length > 0) {
    audio.playPowerUp();
    for (const pb of res.newlyPowered) {
      sim.spawnBurstAt(pb.gx + pb.w / 2, pb.gy + pb.h / 2, 18, [0xfacc15, 0x4ade80, 0xffffff]);
      sim.addFloatingText(pb.gx + pb.w / 2, pb.gy + pb.h / 2, '⚡ STRØM TIL!', 0xfacc15);
    }
    if (!isDragBatch) audio.playVoice('power_on');
  } else if (res.newlySignaled && res.newlySignaled.length > 0) {
    audio.playPowerUp();
    if (!isDragBatch) audio.playVoice('signal_on');
  } else if (!isDragBatch && def.voice) {
    audio.playVoice(def.voice);
  }
}

// =============================================================================
// 3. STAGE WORKSHOP MODAL (Kombi Stage Customization + 3-Stem Soundcheck!)
// =============================================================================
let hoistHoldTimer = null;

function openStageWorkshop(stage) {
  inspectedStageId = stage.id;
  const def = CATALOG[stage.type];
  document.getElementById('ws-stage-title').textContent = `${def.icon} ${def.name.toUpperCase()} — TEKNIKER-PANEL`;
  stageModal.classList.remove('hidden');
  renderStageWorkshop();
}

function closeStageWorkshop() {
  stopHoistHold();
  audio.stopSoundcheck();
  document.getElementById('ws-stem-grid').classList.add('hidden');
  document.getElementById('btn-ws-soundcheck').textContent = '▶️ START LYDPRØVE';
  stageModal.classList.add('hidden');
  inspectedStageId = null;
}

function getInspectedStage() {
  return inspectedStageId ? world.getBuildingById(inspectedStageId) : null;
}

function renderStageWorkshop() {
  const st = getInspectedStage();
  if (!st || !st.stageConfig) return;
  const cfg = st.stageConfig;

  // Status Pills
  const statusEl = document.getElementById('ws-status-row');
  statusEl.innerHTML = `
    <span class="ws-pill ${st.powered ? 'ok' : 'warn'}">${st.powered ? '⚡ STRØM OK' : '⚡ MANGLER GENERATOR-KABEL'}</span>
    <span class="ws-pill ${st.signaled ? 'ok' : ''}">${st.signaled ? '🔊 FOH-SIGNAL OK' : '🎛️ VALGFRI: FOH-KABEL'}</span>
    <span class="ws-pill ${st.hasBarrierFront ? 'ok' : 'warn'}">${st.hasBarrierFront ? '🚧 BARRIERE OK' : '🚧 TIP: SÆT BARRIERE FORAN'}</span>
  `;

  // Hoist meter
  const pct = Math.round(cfg.trussHoist * 100);
  document.getElementById('ws-hoist-pct').textContent = `${pct}%`;
  document.getElementById('ws-hoist-fill').style.width = `${pct}%`;

  // Gear toggles
  const gearEl = document.getElementById('ws-gear-grid');
  const gears = [
    { key: 'hasSpeakers', icon: '🔊', label: 'Højttalere' },
    { key: 'hasLights', icon: '💡', label: 'Scenelys' },
    { key: 'hasScreen', icon: '📺', label: 'LED-Skærm' },
    { key: 'hasFx', icon: '🎊', label: 'Røg & Konfetti' }
  ];
  gearEl.innerHTML = '';
  for (const g of gears) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ws-toggle ${cfg[g.key] ? 'on' : ''}`;
    btn.innerHTML = `<span style="font-size:22px;">${g.icon}</span><span>${g.label} ${cfg[g.key] ? '✓' : ''}</span>`;
    btn.onclick = () => {
      cfg[g.key] = !cfg[g.key];
      audio.playPlace(false);
      renderStageWorkshop();
    };
    gearEl.appendChild(btn);
  }

  // Genre buttons
  const genreEl = document.getElementById('ws-genre-grid');
  genreEl.innerHTML = '';
  for (const gr of MUSIC_GENRES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ws-toggle ${cfg.genre === gr.id ? 'active-choice' : ''}`;
    btn.innerHTML = `<span style="font-size:22px;">${gr.icon}</span><span>${gr.name}</span>`;
    btn.onclick = () => {
      cfg.genre = gr.id;
      audio.playCableZap();
      if (audio.soundcheckActive) {
        audio.startSoundcheck(cfg.genre, cfg.soundcheckLevels);
      }
      renderStageWorkshop();
    };
    genreEl.appendChild(btn);
  }

  // Light theme buttons
  const lightEl = document.getElementById('ws-light-grid');
  lightEl.innerHTML = '';
  LIGHT_THEMES.forEach((lt, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ws-toggle ${cfg.lightTheme === idx ? 'active-choice' : ''}`;
    btn.innerHTML = `<span>💡 ${lt.name}</span>`;
    btn.onclick = () => {
      cfg.lightTheme = idx;
      audio.playRotate();
      renderStageWorkshop();
    };
    lightEl.appendChild(btn);
  });

  // Screen mode buttons
  const scrEl = document.getElementById('ws-screen-grid');
  scrEl.innerHTML = '';
  SCREEN_MODES.forEach((sm, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ws-toggle ${cfg.screenMode === idx ? 'active-choice' : ''}`;
    btn.innerHTML = `<span>${sm.icon} ${sm.name}</span>`;
    btn.onclick = () => {
      cfg.screenMode = idx;
      audio.playRotate();
      renderStageWorkshop();
    };
    scrEl.appendChild(btn);
  });

  // Sync Soundcheck slider values
  document.getElementById('stem-drums').value = Math.round(cfg.soundcheckLevels.drums * 100);
  document.getElementById('stem-bass').value = Math.round(cfg.soundcheckLevels.bass * 100);
  document.getElementById('stem-melody').value = Math.round(cfg.soundcheckLevels.melody * 100);
}

function stepStageHoist(delta) {
  const st = getInspectedStage();
  if (!st || !st.stageConfig) return;
  const prev = st.stageConfig.trussHoist;
  st.stageConfig.trussHoist = Math.max(0, Math.min(1, prev + delta));
  audio.playCraneWinch(st.stageConfig.trussHoist * 100);
  if (prev < 1 && st.stageConfig.trussHoist >= 1) {
    audio.playFanfare();
    sim.spawnBurstAt(st.gx + st.w / 2, st.gy + st.h / 2, 24);
  }
  renderStageWorkshop();
}

function stopHoistHold() {
  if (hoistHoldTimer) { clearInterval(hoistHoldTimer); hoistHoldTimer = null; }
}

document.getElementById('btn-ws-hoist').addEventListener('pointerdown', () => {
  stepStageHoist(0.1);
  stopHoistHold();
  hoistHoldTimer = setInterval(() => stepStageHoist(0.06), 85);
});
document.getElementById('btn-ws-lower').addEventListener('pointerdown', () => {
  stepStageHoist(-0.1);
  stopHoistHold();
  hoistHoldTimer = setInterval(() => stepStageHoist(-0.06), 85);
});
window.addEventListener('pointerup', stopHoistHold);

document.getElementById('btn-ws-soundcheck').addEventListener('click', (e) => {
  const st = getInspectedStage();
  if (!st) return;
  const grid = document.getElementById('ws-stem-grid');
  if (audio.soundcheckActive) {
    audio.stopSoundcheck();
    grid.classList.add('hidden');
    e.currentTarget.textContent = '▶️ START LYDPRØVE';
    audio.playVoice('soundcheck_ok');
  } else {
    grid.classList.remove('hidden');
    e.currentTarget.textContent = '✅ AFSLUT LYDPRØVE';
    audio.startSoundcheck(st.stageConfig.genre, st.stageConfig.soundcheckLevels);
  }
});

['drums', 'bass', 'melody'].forEach(stem => {
  document.getElementById(`stem-${stem}`).addEventListener('input', (e) => {
    const st = getInspectedStage();
    if (!st) return;
    const val = Number(e.target.value) / 100;
    st.stageConfig.soundcheckLevels[stem] = val;
    audio.setSoundcheckLevel(stem, val);
  });
});

document.getElementById('btn-ws-confetti').addEventListener('click', () => {
  const st = getInspectedStage();
  if (st) sim.spawnConfettiAt(st.gx + st.w / 2, st.gy + st.h / 2, 55);
});
document.getElementById('btn-ws-smoke').addEventListener('click', () => {
  const st = getInspectedStage();
  if (st) sim.spawnSmokeAt(st.gx + st.w / 2, st.gy + st.h / 2, true);
});
document.getElementById('btn-ws-firework').addEventListener('click', () => {
  const st = getInspectedStage();
  if (st) {
    sim.spawnFireworkRocket(st.gx + st.w / 2, st.gy + st.h / 2, 0);
    sim.spawnFireworkRocket(st.gx + st.w / 2 + 1, st.gy + st.h / 2, 0.25);
  }
});
document.getElementById('btn-close-stage').addEventListener('click', closeStageWorkshop);

// =============================================================================
// 4. SAVE / LOAD SYSTEM (Native Electron IPC + Browser localStorage Fallback)
// =============================================================================
const LS_KEY = 'festival_bygger_saves_v1';

async function listAllSaves() {
  if (window.festivalAPI?.listSaves) return await window.festivalAPI.listSaves();
  try {
    const map = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    return Object.entries(map).map(([id, data]) => ({
      id, name: data.name || id, updatedAt: data.updatedAt, buildingCount: data.buildings?.length || 0
    })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch { return []; }
}

async function saveCurrentFestival(name) {
  world.festivalName = name.trim() || 'Min Sommerfestival';
  festNameEl.textContent = `${world.festivalName} • Fri Byg`;
  const id = world.festivalName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'min_festival';
  const payload = world.serialize();

  if (window.festivalAPI?.saveFestival) {
    await window.festivalAPI.saveFestival(id, payload);
  } else {
    const map = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    map[id] = payload;
    localStorage.setItem(LS_KEY, JSON.stringify(map));
  }
  audio.playFanfare();
  audio.playVoice('saved', true);
  await renderSaveList();
}

async function loadSavedFestival(id) {
  let data = null;
  if (window.festivalAPI?.loadFestival) {
    data = await window.festivalAPI.loadFestival(id);
  } else {
    const map = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    data = map[id] || null;
  }
  if (data && world.deserialize(data)) {
    sim.resetEntities();
    sim.spawnGuestBatch(14, 5, 14.3);
    festNameEl.textContent = `${world.festivalName} • Fri Byg`;
    renderer.centerCamera();
    saveModal.classList.add('hidden');
    audio.playFanfare();
    audio.playVoice('loaded', true);
  }
}

async function deleteSavedFestival(id) {
  if (window.festivalAPI?.deleteSave) {
    await window.festivalAPI.deleteSave(id);
  } else {
    const map = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    delete map[id];
    localStorage.setItem(LS_KEY, JSON.stringify(map));
  }
  audio.playBulldoze();
  await renderSaveList();
}

async function renderSaveList() {
  const listEl = document.getElementById('save-list');
  const saves = await listAllSaves();
  if (saves.length === 0) {
    listEl.innerHTML = `<div style="color:#94a3b8; font-size:13px; text-align:center; padding:14px;">Ingen gemte festivaler endnu — tryk "GEM NU" ovenfor!</div>`;
    return;
  }
  listEl.innerHTML = '';
  for (const s of saves) {
    const row = document.createElement('div');
    row.className = 'save-row';
    row.innerHTML = `
      <div>
        <div style="font-weight:900; font-size:15px;">🎪 ${s.name}</div>
        <div style="font-size:11px; color:#94a3b8;">${s.buildingCount} ting bygget</div>
      </div>
      <div style="display:flex; gap:6px;">
        <button class="btn btn-sky" type="button" data-load="${s.id}">ÅBN</button>
        <button class="btn btn-red" type="button" data-del="${s.id}">🗑️</button>
      </div>
    `;
    row.querySelector('[data-load]').onclick = () => loadSavedFestival(s.id);
    row.querySelector('[data-del]').onclick = () => deleteSavedFestival(s.id);
    listEl.appendChild(row);
  }
}

// =============================================================================
// 5. POINTER, MOUSE-WHEEL & KEYBOARD CONTROLS
// =============================================================================
function setupInput() {
  const mount = document.getElementById('pixi-mount');

  mount.addEventListener('contextmenu', e => e.preventDefault());

  mount.addEventListener('pointerdown', (e) => {
    audio.ensureContext();
    const rect = mount.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // Right click or middle click = smooth SimCity camera pan!
    if (e.button === 2 || e.button === 1) {
      isPanning = true;
      panStart = { x: e.clientX, y: e.clientY, camX: renderer.cam.x, camY: renderer.cam.y };
      mount.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button === 0) {
      const g = renderer.screenToGrid(sx, sy);
      if (!world.inBounds(g.gx, g.gy)) return;
      const def = CATALOG[activeTool];
      if (activeTool === 'bulldoze' || (def && def.lineDrag)) {
        isDraggingBuild = true;
        dragStartTile = { gx: g.gx, gy: g.gy };
        renderer.previewLine = [dragStartTile];
      } else {
        applyToolAt(g.gx, g.gy, false);
      }
    }
  });

  window.addEventListener('pointermove', (e) => {
    const rect = mount.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (isPanning) {
      renderer.cam.x = panStart.camX + (e.clientX - panStart.x);
      renderer.cam.y = panStart.camY + (e.clientY - panStart.y);
      return;
    }

    const g = renderer.screenToGrid(sx, sy);
    renderer.hoverTile = world.inBounds(g.gx, g.gy) ? { gx: g.gx, gy: g.gy } : null;

    if (isDraggingBuild && dragStartTile && renderer.hoverTile) {
      renderer.previewLine = computeLineTiles(dragStartTile, renderer.hoverTile);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (isPanning && (e.button === 2 || e.button === 1)) {
      isPanning = false;
      return;
    }
    if (isDraggingBuild && e.button === 0) {
      const line = renderer.previewLine.slice();
      isDraggingBuild = false;
      dragStartTile = null;
      renderer.previewLine = [];
      line.forEach((pt, idx) => applyToolAt(pt.gx, pt.gy, idx > 0));
    }
  });

  // Zoom centered on mouse cursor!
  mount.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = mount.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const oldZoom = renderer.cam.zoom;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const newZoom = Math.max(0.42, Math.min(2.1, oldZoom * factor));

    renderer.cam.x = mx - ((mx - renderer.cam.x) / oldZoom) * newZoom;
    renderer.cam.y = my - ((my - renderer.cam.y) / oldZoom) * newZoom;
    renderer.cam.zoom = newZoom;
  }, { passive: false });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    keys.add(k);

    if (k === 'r') {
      activeRot = (activeRot + 1) % 4;
      renderer.activeRot = activeRot;
      audio.playRotate();
    } else if (k === 'escape') {
      if (!stageModal.classList.contains('hidden')) closeStageWorkshop();
      else if (!saveModal.classList.contains('hidden')) saveModal.classList.add('hidden');
      else selectTool('select');
    } else if (k === 'b' || k === 'delete') {
      selectTool('bulldoze');
    } else if (k === '1' || k === '2' || k === '3' || k === '4') {
      activeCategory = CATEGORIES[Number(k) - 1].id;
      renderCategories();
      renderPalette();
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
}

// =============================================================================
// 6. TOP BAR & BUTTON WIRING
// =============================================================================
document.getElementById('tool-select').onclick = () => selectTool('select');
document.getElementById('tool-bulldoze').onclick = () => selectTool('bulldoze');
document.getElementById('tool-rotate').onclick = () => {
  activeRot = (activeRot + 1) % 4;
  renderer.activeRot = activeRot;
  audio.playRotate();
};
document.getElementById('cam-zoom-in').onclick = () => { renderer.cam.zoom = Math.min(2.1, renderer.cam.zoom * 1.18); };
document.getElementById('cam-zoom-out').onclick = () => { renderer.cam.zoom = Math.max(0.42, renderer.cam.zoom * 0.85); };
document.getElementById('cam-center').onclick = () => renderer.centerCamera();

document.getElementById('btn-daynight').onclick = (e) => {
  audio.ensureContext();
  sim.nightMode = !sim.nightMode;
  e.currentTarget.textContent = sim.nightMode ? '🌙 AFTEN' : '☀️ DAG';
  audio.playVoice(sim.nightMode ? 'night_mode' : 'day_mode');
};

document.getElementById('btn-fireworks').onclick = () => {
  audio.ensureContext();
  sim.launchAllFireworks();
};

document.getElementById('btn-sweeper').onclick = () => {
  audio.ensureContext();
  sim.dispatchSweeper();
};

document.getElementById('btn-save-menu').onclick = async () => {
  document.getElementById('save-name-input').value = world.festivalName;
  saveModal.classList.remove('hidden');
  await renderSaveList();
};
document.getElementById('btn-close-save').onclick = () => saveModal.classList.add('hidden');
document.getElementById('btn-do-save').onclick = () => saveCurrentFestival(document.getElementById('save-name-input').value);
document.getElementById('btn-new-empty').onclick = () => {
  world.resetEmpty();
  world.festivalName = 'Min Sommerfestival';
  festNameEl.textContent = `${world.festivalName} • Fri Byg`;
  sim.resetEntities();
  renderer.centerCamera();
  saveModal.classList.add('hidden');
  audio.playVoice('welcome', true);
};
document.getElementById('btn-load-sample').onclick = () => {
  world.loadSampleFestival();
  festNameEl.textContent = `${world.festivalName} • Fri Byg`;
  sim.resetEntities();
  sim.spawnGuestBatch(26, 6, 14.3);
  renderer.centerCamera();
  saveModal.classList.add('hidden');
  audio.playFanfare();
  audio.playVoice('template_loaded', true);
};
document.getElementById('btn-open-voices').onclick = () => {
  if (window.festivalAPI?.openVoiceFolder) {
    window.festivalAPI.openVoiceFolder();
  } else {
    alert('I Windows-udgaven åbner denne knap mappen "egne-stemmer", hvor du kan lægge dine egne danske lydklip (.mp3/.wav)!');
  }
};

document.getElementById('btn-voice').onclick = (e) => {
  audio.voiceEnabled = !audio.voiceEnabled;
  e.currentTarget.classList.toggle('btn-muted', !audio.voiceEnabled);
  if (audio.voiceEnabled) audio.repeatVoice();
};
document.getElementById('btn-music').onclick = (e) => {
  audio.musicEnabled = !audio.musicEnabled;
  e.currentTarget.classList.toggle('btn-muted', !audio.musicEnabled);
};
document.getElementById('btn-sound').onclick = (e) => {
  audio.setSoundEnabled(!audio.soundEnabled);
  e.currentTarget.textContent = audio.soundEnabled ? '🔊' : '🔇';
  e.currentTarget.classList.toggle('btn-muted', !audio.soundEnabled);
};
document.getElementById('btn-fullscreen').onclick = () => {
  if (window.festivalAPI?.toggleFullscreen) {
    window.festivalAPI.toggleFullscreen();
  } else if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
};

// Welcome Splash Choices
document.getElementById('btn-start-empty').onclick = () => {
  audio.ensureContext();
  audio.playFanfare();
  welcomeModal.classList.add('hidden');
  sim.spawnGuestBatch(6, 3, 14.3);
  audio.playVoice('welcome', true);
};

document.getElementById('btn-start-sample').onclick = () => {
  audio.ensureContext();
  world.loadSampleFestival();
  festNameEl.textContent = `${world.festivalName} • Fri Byg`;
  sim.resetEntities();
  sim.spawnGuestBatch(28, 7, 14.3);
  renderer.centerCamera();
  audio.playFanfare();
  welcomeModal.classList.add('hidden');
  audio.playVoice('template_loaded', true);
};

// =============================================================================
// 7. MAIN LOOP (60 FPS Camera, Simulation, Spatial Audio & PixiJS Render)
// =============================================================================
let lastFrame = performance.now();
let uiTimer = 0;

function tick(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  // Smooth WASD / Arrow keyboard panning
  const panSpd = 540 * dt;
  if (keys.has('w') || keys.has('arrowup')) renderer.cam.y += panSpd;
  if (keys.has('s') || keys.has('arrowdown')) renderer.cam.y -= panSpd;
  if (keys.has('a') || keys.has('arrowleft')) renderer.cam.x += panSpd;
  if (keys.has('d') || keys.has('arrowright')) renderer.cam.x -= panSpd;

  sim.update(dt);

  // Update 2D Spatial Stage Music relative to camera center!
  const camG = renderer.getCameraCenterGrid();
  const stageSources = [];
  const speakerTowers = world.buildings.filter(b => b.type === 'speakers' && b.powered);

  for (const b of world.buildings) {
    const def = CATALOG[b.type];
    if (!def.isStage || !b.powered || !b.stageConfig?.hasSpeakers) continue;
    const cx = b.gx + b.w / 2;
    const cy = b.gy + b.h / 2;
    const dist = Math.hypot(cx - camG.fx, cy - camG.fy);
    const isoStage = renderer.gridToIso(cx, cy);
    const isoCam = renderer.gridToIso(camG.fx, camG.fy);
    const pan = (isoStage.x - isoCam.x) / 520;
    const extraSpeakers = speakerTowers.filter(s => Math.hypot(s.gx - cx, s.gy - cy) < 10).length;
    stageSources.push({
      genre: b.stageConfig.genre,
      distTiles: dist,
      coverage: def.coverageRadius + extraSpeakers * 2.2,
      boost: (b.signaled ? 1.15 : 0.95) * Math.min(1.15, 0.75 + renderer.cam.zoom * 0.35),
      pan
    });
  }
  audio.updateSpatialMusic(stageSources, sim.time);

  renderer.render();

  // Refresh HUD stats 4x per second
  uiTimer += dt;
  if (uiTimer >= 0.25) {
    uiTimer = 0;
    statGuestsEl.textContent = sim.guests.length;
    statHappyEl.textContent = `${sim.happiness}%`;
    statCleanEl.textContent = `${sim.cleanliness}%`;
    statPowerEl.textContent = world.buildings.filter(b => CATALOG[b.type].isStage && b.powered).length;
  }

  requestAnimationFrame(tick);
}

async function boot() {
  renderCategories();
  renderPalette();
  await renderer.init();
  setupInput();
  requestAnimationFrame(tick);
}

boot();
