export const GRID_SIZE = 30;

export const MUSIC_GENRES = [
  { id: 'pop', name: 'Sommerpop', icon: '🎵', color: '#f59e0b', bpm: 120 },
  { id: 'rock', name: 'Stadion-Rock', icon: '🎸', color: '#ef4444', bpm: 126 },
  { id: 'electro', name: 'Festival-DJ', icon: '🪩', color: '#a855f7', bpm: 128 },
  { id: 'acoustic', name: 'Hygge & Sol', icon: '☀️', color: '#10b981', bpm: 108 }
];

export const LIGHT_THEMES = [
  { id: 'rainbow', name: 'Regnbue', colors: [0xf472b6, 0x38bdf8, 0xfacc15, 0x4ade80, 0xfb923c] },
  { id: 'ocean', name: 'Blå Laser', colors: [0x38bdf8, 0x22d3ee, 0x818cf8, 0x0ea5e9, 0x67e8f9] },
  { id: 'fire', name: 'Ild & Guld', colors: [0xfacc15, 0xf97316, 0xef4444, 0xfde047, 0xfb7185] },
  { id: 'party', name: 'Neon Fest', colors: [0xe879f9, 0x4ade80, 0xfacc15, 0x38bdf8, 0xf43f5e] }
];

export const SCREEN_MODES = [
  { id: 'eq', name: 'Equalizer', icon: '📊' },
  { id: 'stars', name: 'Stjerner', icon: '⭐' },
  { id: 'hearts', name: 'Hjerter', icon: '💖' },
  { id: 'rocket', name: 'Raket', icon: '🚀' }
];

export const CATEGORIES = [
  { id: 'stages', label: 'Scener & Teknik', icon: '🎪' },
  { id: 'infra', label: 'Kabler & Strøm', icon: '⚡' },
  { id: 'flow', label: 'Veje & Sikkerhed', icon: '🚧' },
  { id: 'park', label: 'Plads & Fest', icon: '🎡' }
];

/**
 * Tile overlays (paths, cables, fences) vs. placed buildings.
 * - kind: 'building' | 'tile' | 'cable'
 * - lineDrag: true allows SimCity-style click-and-drag strips
 * - needsPower: flashes a friendly ⚡ icon until connected to a generator
 * - providesPower / providesSignal: sources for the SimCity network graph
 */
export const CATALOG = {
  // ---- SCENER & TEKNIK ----
  stage_small: {
    id: 'stage_small', category: 'stages', kind: 'building', isStage: true,
    name: 'Lille Scene', icon: '🎤', w: 2, h: 2, rotatable: true,
    needsPower: true, coverageRadius: 5.5, voice: 'stage_small',
    desc: 'Hyggelig lille scene — klik på den for lys, lyd & musik!'
  },
  stage_tent: {
    id: 'stage_tent', category: 'stages', kind: 'building', isStage: true,
    name: 'Teltscene', icon: '🎪', w: 3, h: 2, rotatable: true,
    needsPower: true, coverageRadius: 7, voice: 'stage_tent',
    desc: 'Farverigt festivaltelt med stor plads til dans!'
  },
  stage_main: {
    id: 'stage_main', category: 'stages', kind: 'building', isStage: true,
    name: 'Hovedscene', icon: '🏟️', w: 4, h: 3, rotatable: true,
    needsPower: true, coverageRadius: 9.5, voice: 'stage_main',
    desc: 'Kæmpe hovedscene med truss-kran, skærme og lydprøve!'
  },
  backstage: {
    id: 'backstage', category: 'stages', kind: 'building',
    name: 'Backstage', icon: '🚐', w: 3, h: 2, rotatable: true,
    needsPower: false, spawnsTrucks: true, voice: 'backstage',
    desc: 'Kunstnertelt & tourbus — sender tekniker-trucks ud når du bygger!'
  },
  foh: {
    id: 'foh', category: 'stages', kind: 'building',
    name: 'Lyd/Lys-tårn', icon: '🎛️', w: 2, h: 2, rotatable: true,
    needsPower: true, providesSignal: true, coverageRadius: 8, voice: 'foh',
    desc: 'FOH mikser-tårn! Træk blåt kabel til scener & skærme.'
  },
  speakers: {
    id: 'speakers', category: 'stages', kind: 'building',
    name: 'Højttalertårn', icon: '🔊', w: 1, h: 1, rotatable: false,
    needsPower: true, coverageRadius: 5.5, voice: 'speakers',
    desc: 'Ekstra bas og lyd langt ud over festivalpladsen!'
  },
  screen: {
    id: 'screen', category: 'stages', kind: 'building',
    name: 'Storskærm', icon: '📺', w: 2, h: 1, rotatable: true,
    needsPower: true, coverageRadius: 5, voice: 'screen',
    desc: 'Kæmpe LED-storskærm så alle bagerst kan se showet!'
  },
  light_tower: {
    id: 'light_tower', category: 'stages', kind: 'building',
    name: 'Lystårn', icon: '💡', w: 1, h: 1, rotatable: false,
    needsPower: true, coverageRadius: 5, voice: 'light_tower',
    desc: 'Høj lysmast med bevægelige farve-spotlights!'
  },
  crane: {
    id: 'crane', category: 'stages', kind: 'building',
    name: 'Kranbil', icon: '🏗️', w: 2, h: 1, rotatable: true,
    needsPower: false, voice: 'crane',
    desc: 'Stor gul kranbil — klik på den for at svinge kranen!'
  },

  // ---- KABLER & STRØM (SimCity Network) ----
  generator: {
    id: 'generator', category: 'infra', kind: 'building',
    name: 'Generator', icon: '⚡', w: 2, h: 1, rotatable: true,
    providesPower: true, coverageRadius: 3.5, voice: 'generator',
    desc: 'Laver strøm! Træk gule strømkabler ud fra den.'
  },
  power_cable: {
    id: 'power_cable', category: 'infra', kind: 'cable', cableType: 'power',
    name: 'Strømkabel', icon: '🟡', w: 1, h: 1, lineDrag: true,
    desc: 'Træk med musen for at føre strøm fra generatoren!'
  },
  signal_cable: {
    id: 'signal_cable', category: 'infra', kind: 'cable', cableType: 'signal',
    name: 'Lyd/Lys-kabel', icon: '🔵', w: 1, h: 1, lineDrag: true,
    desc: 'Træk med musen fra Lyd/Lys-tårn til scener og skærme!'
  },
  cable_bridge: {
    id: 'cable_bridge', category: 'infra', kind: 'cable', cableType: 'bridge',
    name: 'Kabelbro', icon: '🟨', w: 1, h: 1, lineDrag: true,
    desc: 'Gul/sort kabelbro der fører strøm & lyd sikkert hen over stier!'
  },

  // ---- VEJE & SIKKERHED ----
  path: {
    id: 'path', category: 'flow', kind: 'tile', tileType: 'path',
    name: 'Grussti / Vej', icon: '🛣️', w: 1, h: 1, lineDrag: true,
    desc: 'Træk stier og veje så gæster og lastbiler kommer nemt rundt!'
  },
  fence: {
    id: 'fence', category: 'flow', kind: 'building',
    name: 'Festivalhegn', icon: '🪵', w: 1, h: 1, lineDrag: true,
    desc: 'Træk hegn rundt om din festivalplads!'
  },
  checkpoint: {
    id: 'checkpoint', category: 'flow', kind: 'building',
    name: 'Kontrolpunkt', icon: '🎟️', w: 2, h: 1, rotatable: true,
    needsPower: true, voice: 'checkpoint',
    desc: 'Indgangsportal med billet- og armbåndsscanner!'
  },
  chute: {
    id: 'chute', category: 'flow', kind: 'building',
    name: 'Sluse', icon: '🔀', w: 1, h: 1, lineDrag: true, voice: 'chute',
    desc: 'Kø-sluser så gæsterne kommer pænt og trygt ind!'
  },
  barrier: {
    id: 'barrier', category: 'flow', kind: 'building',
    name: 'Scene-barriere', icon: '🚧', w: 1, h: 1, lineDrag: true, voice: 'barriers',
    desc: 'Sikkerheds-barriere foran scenen til publikum!'
  },

  // ---- PLADS & FEST ----
  waste: {
    id: 'waste', category: 'park', kind: 'building',
    name: 'Affald & Pant', icon: '♻️', w: 1, h: 1, rotatable: false,
    coverageRadius: 6, voice: 'waste',
    desc: 'Holder pladsen ren! Gæsterne smider kopper og pant her.'
  },
  food: {
    id: 'food', category: 'park', kind: 'building',
    name: 'Is & Madbod', icon: '🍦', w: 2, h: 1, rotatable: true,
    needsPower: true, coverageRadius: 6, voice: 'food',
    desc: 'Sælger is, popcorn og hotdogs til sultne gæster!'
  },
  toilet: {
    id: 'toilet', category: 'park', kind: 'building',
    name: 'Toiletter', icon: '🚻', w: 2, h: 1, rotatable: true,
    coverageRadius: 6, voice: 'toilet',
    desc: 'Vigtigt til en stor festival!'
  },
  camping: {
    id: 'camping', category: 'park', kind: 'building',
    name: 'Campingtelte', icon: '⛺', w: 2, h: 2, rotatable: true,
    desc: 'Hyggelige farverige telte til festivalgæsterne!'
  },
  ferris: {
    id: 'ferris', category: 'park', kind: 'building',
    name: 'Pariserhjul', icon: '🎡', w: 3, h: 3, rotatable: false,
    needsPower: true, coverageRadius: 7, voice: 'ferris',
    desc: 'Kæmpe lysende pariserhjul! Klik på det for ekstra fart!'
  },
  fireworks: {
    id: 'fireworks', category: 'park', kind: 'building',
    name: 'Fyrværkeri', icon: '🎆', w: 1, h: 1, rotatable: false,
    needsPower: false, voice: 'fireworks',
    desc: 'Klik på rampen (eller knappen øverst) for kæmpe fyrværkeri!'
  },
  tree: {
    id: 'tree', category: 'park', kind: 'building',
    name: 'Træ & Flag', icon: '🌳', w: 1, h: 1, lineDrag: true,
    desc: 'Pynt pladsen med grønne træer og festivalflag!'
  }
};

export function getItemsByCategory(catId) {
  return Object.values(CATALOG).filter(item => item.category === catId);
}
