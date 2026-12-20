/**
 * Map catalogue: identity, art direction (comic palette) and gameplay metadata.
 * Level geometry itself lives in level.js.
 */
export const MAPS = {
  reactor: {
    id: 'reactor',
    name: 'REACTOR YARD',
    issue: 'ISSUE 01',
    blurb: 'A sun-bleached containment yard. Wide sightlines, heavy cover, one very angry reactor.',
    size: 96,
    palette: {
      skyTop: 0x2f7fc4,
      skyHorizon: 0xffd28a,
      groundColor: 0xc99f63,
      fog: 0xf0c489,
      fogDensity: 0.0042,
      sunColor: 0xfff0c0,
      sunIntensity: 2.2,
      sunElevation: 34,
      sunAzimuth: 62,
      hemiSky: 0xbfe0ff,
      hemiGround: 0xb08a5e,
      hemiIntensity: 0.75,
      far: 0x8d6f52,
      paper: 0xfff6e2,
    },
    tints: {
      concrete: 0xfff0d8,
      wall: 0xffe9cc,
      floor: 0xf5e3c6,
      sand: 0xffe2ae,
      containerTeal: 0x9fe8ff,
      containerRed: 0xffb0a0,
    },
  },

  dockside: {
    id: 'dockside',
    name: 'DOCKSIDE',
    issue: 'ISSUE 02',
    blurb: 'Container canyons, cold floodlights and a fog you could cut with a knife.',
    size: 96,
    palette: {
      skyTop: 0x0b2740,
      skyHorizon: 0x2d6f7a,
      groundColor: 0x24343a,
      fog: 0x2c5a63,
      fogDensity: 0.0072,
      sunColor: 0xbfe4ff,
      sunIntensity: 1.5,
      sunElevation: 42,
      sunAzimuth: 228,
      hemiSky: 0x9fd6ff,
      hemiGround: 0x1c3038,
      hemiIntensity: 0.62,
      far: 0x16303a,
      paper: 0xe8f4f6,
    },
    tints: {
      concrete: 0xa8c8d0,
      wall: 0x9dbac4,
      floor: 0x8fb0ba,
      metal: 0xb8d4dc,
      containerTeal: 0x7fe0d0,
      containerRed: 0xd06a5a,
      rust: 0xd08a60,
    },
  },

  crossing: {
    id: 'crossing',
    name: 'THE CROSSING',
    issue: 'ISSUE 03',
    blurb: 'An overpass over nowhere. Fight on the deck, or risk the dust below.',
    size: 96,
    palette: {
      skyTop: 0x2a1b4e,
      skyHorizon: 0xff8a6a,
      groundColor: 0x8c6a58,
      fog: 0xe08a72,
      fogDensity: 0.006,
      sunColor: 0xffc2a0,
      sunIntensity: 1.8,
      sunElevation: 22,
      sunAzimuth: 196,
      hemiSky: 0xd8a8ff,
      hemiGround: 0x6a3a3a,
      hemiIntensity: 0.66,
      far: 0x4a2f4a,
      paper: 0xffe8f0,
    },
    tints: {
      concrete: 0xf0d8e0,
      wall: 0xe8ccd8,
      floor: 0xdcc0c8,
      sand: 0xf0c49a,
      containerTeal: 0x9fd8ff,
      containerRed: 0xffa8a0,
    },
  },
};

export const MAP_IDS = Object.keys(MAPS);

export function getMap(id) {
  return MAPS[id] || MAPS.reactor;
}
