// levels.js — the twelve depths of Emberdeep: size, generator, biome palette,
// gimmicks and par times. Difficulty comes from structure, not just scale:
// each biome introduces a rule that changes how you route through the maze.

/** Biome palettes: dark stone, one vivid accent, readable walls vs. floor. */
export const BIOMES = {
  ember: {
    name: 'Ember Halls',
    floorA: '#1c1410', floorB: '#241a13', wall: '#e8873a', wallDark: '#8a4a1c',
    accent: '#ffb347', glow: 'rgba(255,150,60,0.55)', fog: '#0a0605',
    blurb: 'Warm stone, honest corridors. Learn the lantern.',
  },
  verdigris: {
    name: 'Verdigris Vaults',
    floorA: '#0d1a18', floorB: '#12241f', wall: '#2fd4b6', wallDark: '#14705f',
    accent: '#7dffd9', glow: 'rgba(60,255,205,0.5)', fog: '#04100d',
    blurb: 'Copper-green vaults. Portals hum in the dark.',
  },
  violet: {
    name: 'Violet Deep',
    floorA: '#170f24', floorB: '#1f1533', wall: '#b06ee8', wallDark: '#5f2f96',
    accent: '#e0aaff', glow: 'rgba(190,110,255,0.5)', fog: '#08040f',
    blurb: 'Something down here is hunting by sound.',
  },
  crimson: {
    name: 'Crimson Furnace',
    floorA: '#200d10', floorB: '#2b1116', wall: '#f04e6a', wallDark: '#8c2238',
    accent: '#ff8fa3', glow: 'rgba(255,80,110,0.5)', fog: '#0f0407',
    blurb: 'The furnace heart. Your lantern barely reaches.',
  },
};

/**
 * Level table. Features switch on gradually:
 * coins/traps from the start, then portals, one-way doors, switch gates,
 * lantern fog and finally the Warden (BFS chaser).
 */
export const LEVELS = [
  { size: 13, algorithm: 'backtracker', biome: 'ember',     coins: 6,  traps: 0, portals: 0, oneWays: 0, gates: 0, fog: 0,   chaser: false, hints: 3, par: 45,  braid: 0.35 },
  { size: 15, algorithm: 'prim',        biome: 'ember',     coins: 8,  traps: 3, portals: 0, oneWays: 0, gates: 0, fog: 0,   chaser: false, hints: 3, par: 60,  braid: 0.3 },
  { size: 15, algorithm: 'kruskal',     biome: 'ember',     coins: 9,  traps: 4, portals: 1, oneWays: 0, gates: 0, fog: 0,   chaser: false, hints: 3, par: 70,  braid: 0.3 },
  { size: 17, algorithm: 'wilson',      biome: 'verdigris', coins: 10, traps: 4, portals: 1, oneWays: 2, gates: 0, fog: 0,   chaser: false, hints: 3, par: 85,  braid: 0.28 },
  { size: 19, algorithm: 'backtracker', biome: 'verdigris', coins: 11, traps: 5, portals: 1, oneWays: 2, gates: 1, fog: 0,   chaser: false, hints: 3, par: 100, braid: 0.26 },
  { size: 19, algorithm: 'prim',        biome: 'verdigris', coins: 12, traps: 6, portals: 2, oneWays: 3, gates: 1, fog: 0,   chaser: true,  hints: 3, par: 115, braid: 0.3 },
  { size: 21, algorithm: 'kruskal',     biome: 'violet',    coins: 13, traps: 7, portals: 2, oneWays: 3, gates: 1, fog: 5.5, chaser: false, hints: 3, par: 130, braid: 0.26 },
  { size: 23, algorithm: 'wilson',      biome: 'violet',    coins: 14, traps: 8, portals: 2, oneWays: 4, gates: 1, fog: 5,   chaser: true,  hints: 2, par: 150, braid: 0.28 },
  { size: 25, algorithm: 'backtracker', biome: 'violet',    coins: 15, traps: 9, portals: 2, oneWays: 4, gates: 2, fog: 4.6, chaser: true,  hints: 2, par: 170, braid: 0.25 },
  { size: 27, algorithm: 'prim',        biome: 'crimson',   coins: 16, traps: 10, portals: 2, oneWays: 5, gates: 2, fog: 4.2, chaser: true,  hints: 2, par: 195, braid: 0.27 },
  { size: 29, algorithm: 'kruskal',     biome: 'crimson',   coins: 18, traps: 11, portals: 3, oneWays: 5, gates: 2, fog: 3.9, chaser: true,  hints: 2, par: 220, braid: 0.24 },
  { size: 31, algorithm: 'wilson',      biome: 'crimson',   coins: 20, traps: 12, portals: 3, oneWays: 6, gates: 2, fog: 3.6, chaser: true,  hints: 1, par: 250, braid: 0.26 },
];

/** Star rating: 3 stars at par, 2 within 1.6x par, otherwise 1 for escaping. */
export function starsForTime(seconds, par) {
  if (seconds <= par) return 3;
  if (seconds <= par * 1.6) return 2;
  return 1;
}

/** Daily challenge: one shared seed per calendar day, mid-depth rules. */
export function dailyLevel(date = new Date()) {
  const stamp = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  return {
    ...LEVELS[7],
    daily: true,
    seed: `emberdeep-daily-${stamp}`,
    label: `Daily · ${stamp}`,
  };
}

/** Endless descent past level 12: keeps growing, capped for sanity. */
export function endlessLevel(depth) {
  const base = LEVELS[LEVELS.length - 1];
  const extra = Math.min(depth - LEVELS.length, 8);
  return {
    ...base,
    size: base.size + extra * 2,
    coins: base.coins + extra,
    traps: base.traps + extra,
    par: base.par + extra * 30,
    label: `Depth ${depth}`,
  };
}
