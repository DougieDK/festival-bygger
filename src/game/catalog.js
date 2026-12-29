export const GRID_SIZE = 28;

export const MUSIC_GENRES = [
  { id: 'pop', name: 'Pop', icon: '🎤', color: '#f59e0b', bpm: 120 },
  { id: 'rock', name: 'Rock', icon: '🎸', color: '#ef4444', bpm: 126 },
  { id: 'electro', name: 'DJ', icon: '🎧', color: '#a855f7', bpm: 128 },
  { id: 'acoustic', name: 'Sol', icon: '☀️', color: '#10b981', bpm: 108 }
];

export const LIGHT_THEMES = [
  { id: 'rainbow', name: 'Regnbue', colors: [0xf472b6, 0x38bdf8, 0xfacc15, 0x4ade80, 0xfb923c], swatch: ['#f472b6', '#38bdf8', '#facc15', '#4ade80'] },
  { id: 'ocean', name: 'Blå', colors: [0x38bdf8, 0x22d3ee, 0x818cf8, 0x0ea5e9, 0x67e8f9], swatch: ['#38bdf8', '#22d3ee', '#818cf8', '#0ea5e9'] },
  { id: 'fire', name: 'Ild', colors: [0xfacc15, 0xf97316, 0xef4444, 0xfde047, 0xfb7185], swatch: ['#facc15', '#f97316', '#ef4444', '#fde047'] },
  { id: 'party', name: 'Neon', colors: [0xe879f9, 0x4ade80, 0xfacc15, 0x38bdf8, 0xf43f5e], swatch: ['#e879f9', '#4ade80', '#facc15', '#f43f5e'] }
];

export const SCREEN_MODES = [
  { id: 'eq', name: 'Musik', icon: '📊' },
  { id: 'stars', name: 'Stjerner', icon: '⭐' },
  { id: 'hearts', name: 'Hjerter', icon: '💖' },
  { id: 'rocket', name: 'Raket', icon: '🚀' }
];

// Simplified into 3 clear, icon-first categories!
export const CATEGORIES = [
  { id: 'stages', label: 'Scener & Teknik', icon: '🏟️' },
  { id: 'infra', label: 'Strøm, Veje & Hegn', icon: '⚡' },
  { id: 'park', label: 'Fest & Hygge', icon: '🎡' }
];

// Simplified catalog: removed Sluse (chute), Kabelbro (cable_bridge), and Kranbil (crane).
// Cables now automatically cross paths cleanly with a built-in rubber mat!
export const CATALOG = {
  // ---- SCENER & TEKNIK ----
  stage_small: {
    id: 'stage_small', category: 'stages', kind: 'building', isStage: true,
    name: 'Lille Scene', icon: '🎤', w: 2, h: 2, rotatable: true,
    needsPower: true, coverageRadius: 6, voice: 'stage_small',
    hint: '🎤 ➔ ⚡ + 🟡 ➔ 🎵'
  },
  stage_tent: {
    id: 'stage_tent', category: 'stages', kind: 'building', isStage: true,
    name: 'Teltscene', icon: '🎪', w: 3, h: 2, rotatable: true,
    needsPower: true, coverageRadius: 7.5, voice: 'stage_tent',
    hint: '🎪 ➔ ⚡ + 🟡 ➔ 🎵💡'
  },
  stage_main: {
    id: 'stage_main', category: 'stages', kind: 'building', isStage: true,
    name: 'Hovedscene', icon: '🏟️', w: 4, h: 3, rotatable: true,
    needsPower: true, coverageRadius: 10, voice: 'stage_main',
    hint: '🏟️ ➔ ⚡ + 🟡 ➔ 👆 Klik for show!'
  },
  backstage: {
    id: 'backstage', category: 'stages', kind: 'building',
    name: 'Backstage', icon: '🚌', w: 3, h: 2, rotatable: true,
    needsPower: false, spawnsTrucks: true, voice: 'backstage',
    hint: '🚌 Backstage ➔ 🚜 Tekniker-bil!'
  },
  foh: {
    id: 'foh', category: 'stages', kind: 'building',
    name: 'Lyd-tårn', icon: '🎛️', w: 2, h: 2, rotatable: true,
    needsPower: true, providesSignal: true, coverageRadius: 8, voice: 'foh',
    hint: '🎛️ ➔ 🔵 Lydkabel ➔ 🏟️🔊📺 = PRO SHOW!'
  },
  speakers: {
    id: 'speakers', category: 'stages', kind: 'building',
    name: 'Højttaler', icon: '🔊', w: 1, h: 1, rotatable: true,
    needsPower: true, needsSignal: true, coverageRadius: 6.5, voice: 'speakers',
    hint: '🔊 Line-Array: ⚡ + 🔵 fra Scene/Lyd-tårn!'
  },
  screen: {
    id: 'screen', category: 'stages', kind: 'building',
    name: 'Storskærm', icon: '📺', w: 2, h: 1, rotatable: true,
    needsPower: true, needsSignal: true, coverageRadius: 5.5, voice: 'screen',
    hint: '📺 Storskærm: ⚡ + 🔵 fra Scene = Live video!'
  },
  light_tower: {
    id: 'light_tower', category: 'stages', kind: 'building',
    name: 'Lystårn', icon: '💡', w: 1, h: 1, rotatable: false,
    needsPower: true, coverageRadius: 5.5, voice: 'light_tower',
    hint: '💡 Spotlights (🔵 fra Scene = synkron lys-show!)'
  },

  // ---- STRØM, VEJE & HEGN ----
  generator: {
    id: 'generator', category: 'infra', kind: 'building',
    name: 'Generator', icon: '⚡', w: 2, h: 1, rotatable: true,
    providesPower: true, coverageRadius: 3.5, voice: 'generator',
    hint: '⚡ Generator ➔ 🟡 Kabel ➔ 🏟️'
  },
  power_cable: {
    id: 'power_cable', category: 'infra', kind: 'cable', cableType: 'power',
    name: 'Strømkabel', icon: '🟡', w: 1, h: 1, lineDrag: true,
    hint: '⚡ ➔ 🟡 Træk kabel til scener & lys!'
  },
  signal_cable: {
    id: 'signal_cable', category: 'infra', kind: 'cable', cableType: 'signal',
    name: 'Lydkabel', icon: '🔵', w: 1, h: 1, lineDrag: true,
    hint: '🏟️/🎛️ ➔ 🔵 Træk til Højttaler, Storskærm & Scene!'
  },
  path: {
    id: 'path', category: 'infra', kind: 'tile', tileType: 'path',
    name: 'Vej / Sti', icon: '🛣️', w: 1, h: 1, lineDrag: true,
    hint: '🛣️ Træk stier til gæsterne!'
  },
  fence: {
    id: 'fence', category: 'infra', kind: 'building',
    name: 'Hegn', icon: '🧱', w: 1, h: 1, lineDrag: true,
    hint: '🧱 Træk hegn rundt om pladsen!'
  },
  checkpoint: {
    id: 'checkpoint', category: 'infra', kind: 'building',
    name: 'Indgang', icon: '🎟️', w: 2, h: 1, rotatable: true,
    needsPower: true, voice: 'checkpoint',
    hint: '🎟️ Indgang med billet-scanner!'
  },
  barrier: {
    id: 'barrier', category: 'infra', kind: 'building',
    name: 'Barriere', icon: '🚧', w: 1, h: 1, lineDrag: true, voice: 'barriers',
    hint: '🚧 Sæt foran scenen!'
  },

  // ---- FEST & HYGGE ----
  waste: {
    id: 'waste', category: 'park', kind: 'building',
    name: 'Affald', icon: '♻️', w: 1, h: 1, rotatable: false,
    coverageRadius: 6.5, voice: 'waste',
    hint: '♻️ Holder græsset rent!'
  },
  food: {
    id: 'food', category: 'park', kind: 'building',
    name: 'Is & Mad', icon: '🍦', w: 2, h: 1, rotatable: true,
    needsPower: true, coverageRadius: 6, voice: 'food',
    hint: '🍦 Is & hotdogs til gæsterne!'
  },
  toilet: {
    id: 'toilet', category: 'park', kind: 'building',
    name: 'Toiletter', icon: '🚻', w: 2, h: 1, rotatable: true,
    coverageRadius: 6, voice: 'toilet',
    hint: '🚻 Toiletter til pladsen!'
  },
  camping: {
    id: 'camping', category: 'park', kind: 'building',
    name: 'Telte', icon: '⛺', w: 2, h: 2, rotatable: true,
    hint: '⛺ Hyggelig campingplads!'
  },
  ferris: {
    id: 'ferris', category: 'park', kind: 'building',
    name: 'Pariserhjul', icon: '🎡', w: 3, h: 3, rotatable: false,
    needsPower: true, coverageRadius: 7, voice: 'ferris',
    hint: '🎡 ➔ ⚡ + 🟡 ➔ 👆 Klik for ekstra fart!'
  },
  fireworks: {
    id: 'fireworks', category: 'park', kind: 'building',
    name: 'Fyrværkeri', icon: '🎆', w: 1, h: 1, rotatable: false,
    needsPower: false, voice: 'fireworks',
    hint: '🎆 Klik på den for kæmpe brag!'
  },
  tree: {
    id: 'tree', category: 'park', kind: 'building',
    name: 'Træ', icon: '🌳', w: 1, h: 1, lineDrag: true,
    hint: '🌳 Plant træer på pladsen!'
  }
};

export function getItemsByCategory(catId) {
  return Object.values(CATALOG).filter(item => item.category === catId);
}
