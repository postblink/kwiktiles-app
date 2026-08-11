/* KwikTiles — level themes.
 *
 * A theme does two independent jobs:
 *   1. How the map LOOKS in this editor (colors, hatching). Purely cosmetic,
 *      matters only to you.
 *   2. Which semantic material + piece names get written into the export.
 *      Unreal never sees a color — it sees strings like "castle/floor_flagstone"
 *      and "castle/wall_straight", which the importer's mapping table turns
 *      into real meshes. Swap the theme, get a different piece set, same layout.
 */
(function (root) {
  'use strict';

  /* A material carries a semantic ROLE as well as a look. The role is what
   * Unreal acts on: 'liquid' becomes a water volume, 'hazard' a damage volume,
   * 'pit' a hole in the floor with no tile under it, 'road' a nav hint. The
   * colour is only for you. Declaring it here means the editor needs no extra
   * tool for it and the export can never disagree with the palette. */
  function mat(id, name, color, pattern, role) {
    return { id: id, name: name, color: color,
             pattern: pattern || 'none', role: role || 'ground' };
  }

  var THEMES = {
    castle: {
      id: 'castle', name: 'Castle / Keep',
      palette: {
        bg: '#12151c', void: '#0d1017', grid: '#1e2430', gridMajor: '#2b3444',
        wall: '#b9a488', wallEdge: '#6d5f4b', accent: '#d8b45f', region: '#d8b45f'
      },
      materials: [
        mat('floor_flagstone', 'Flagstone', '#4b5566', 'stone'),
        mat('floor_stone',     'Cut Stone', '#586376', 'brick'),
        mat('floor_wood',      'Wood Floor', '#6b4f33', 'plank'),
        mat('floor_carpet',    'Carpet',    '#7a2f38', 'none'),
        mat('floor_dirt',      'Packed Dirt', '#4d4136', 'noise'),
        mat('floor_grass',     'Courtyard Grass', '#3d5638', 'noise'),
        mat('floor_water',     'Water',     '#2a4b6b', 'water', 'liquid'),
        mat('floor_rubble',    'Rubble',    '#3f434b', 'noise')
      ],
      pieces: { wall: 'wall_castle', floorPrefix: '' }
    },
    dungeon: {
      id: 'dungeon', name: 'Dungeon',
      palette: {
        bg: '#0f1116', void: '#090b10', grid: '#1a1f28', gridMajor: '#262e3a',
        wall: '#8e8b83', wallEdge: '#514f4a', accent: '#7fb069', region: '#7fb069'
      },
      materials: [
        mat('floor_stone',   'Dungeon Stone', '#42474f', 'stone'),
        mat('floor_brick',   'Brick',         '#4a4247', 'brick'),
        mat('floor_dirt',    'Dirt',          '#413830', 'noise'),
        mat('floor_blood',   'Stained',       '#4a2f30', 'noise'),
        mat('floor_water',   'Fetid Water',   '#26433f', 'water', 'liquid'),
        mat('floor_grate',   'Iron Grate',    '#37393d', 'grate', 'road'),
        mat('floor_rubble',  'Rubble',        '#383b40', 'noise')
      ],
      pieces: { wall: 'wall_dungeon', floorPrefix: '' }
    },
    cave: {
      id: 'cave', name: 'Cave / Underworld',
      palette: {
        bg: '#0d0f13', void: '#07090c', grid: '#171b21', gridMajor: '#222831',
        wall: '#6f6558', wallEdge: '#3d382f', accent: '#5fb0d8', region: '#5fb0d8'
      },
      materials: [
        mat('floor_cave',    'Cave Floor',  '#3b3630', 'noise'),
        mat('floor_gravel',  'Gravel',      '#464038', 'noise'),
        mat('floor_crystal', 'Crystal',     '#33526b', 'crystal'),
        mat('floor_water',   'Underground Pool', '#1e3d52', 'water', 'liquid'),
        mat('floor_lava',    'Lava',        '#6b2f1e', 'lava', 'hazard'),
        mat('floor_mud',     'Mud',         '#332b22', 'noise'),
        mat('floor_ice',     'Ice',         '#3c5a6b', 'water', 'liquid')
      ],
      pieces: { wall: 'wall_cave', floorPrefix: '' }
    },
    crypt: {
      id: 'crypt', name: 'Crypt / Catacomb',
      palette: {
        bg: '#101018', void: '#0a0a11', grid: '#1b1b26', gridMajor: '#272733',
        wall: '#9a94a8', wallEdge: '#54506080', accent: '#9b7fd8', region: '#9b7fd8'
      },
      materials: [
        mat('floor_marble',  'Marble',      '#4d4a58', 'stone'),
        mat('floor_stone',   'Cold Stone',  '#414050', 'brick'),
        mat('floor_bone',    'Bone Litter', '#4f4a41', 'noise'),
        mat('floor_dust',    'Dust',        '#443f45', 'noise'),
        mat('floor_water',   'Still Water', '#26364d', 'water', 'liquid')
      ],
      pieces: { wall: 'wall_crypt', floorPrefix: '' }
    },
    sewer: {
      id: 'sewer', name: 'Sewer',
      palette: {
        bg: '#0e1210', void: '#080b0a', grid: '#181e1b', gridMajor: '#232b27',
        wall: '#7d8479', wallEdge: '#464b43', accent: '#8fb04f', region: '#8fb04f'
      },
      materials: [
        mat('floor_brick',   'Wet Brick',   '#3c443f', 'brick'),
        mat('floor_walkway', 'Walkway',     '#464e48', 'stone'),
        mat('floor_sludge',  'Sludge',      '#2e3a2a', 'water', 'liquid'),
        mat('floor_water',   'Runoff',      '#24403c', 'water', 'liquid'),
        mat('floor_grate',   'Grate',       '#33383a', 'grate', 'road')
      ],
      pieces: { wall: 'wall_sewer', floorPrefix: '' }
    },
    ruins: {
      id: 'ruins', name: 'Overgrown Ruins',
      palette: {
        bg: '#101410', void: '#0a0d0a', grid: '#1a2019', gridMajor: '#252d23',
        wall: '#9aa08c', wallEdge: '#555a4b', accent: '#7fc46b', region: '#7fc46b'
      },
      materials: [
        mat('floor_stone',   'Broken Stone', '#474e46', 'stone'),
        mat('floor_moss',    'Mossy Stone',  '#3d4a37', 'noise'),
        mat('floor_grass',   'Grass',        '#3a5233', 'noise'),
        mat('floor_dirt',    'Earth',        '#413628', 'noise'),
        mat('floor_water',   'Pool',         '#2a4550', 'water', 'liquid'),
        mat('floor_rubble',  'Rubble',       '#3c403c', 'noise')
      ],
      pieces: { wall: 'wall_ruins', floorPrefix: '' }
    },
    manor: {
      id: 'manor', name: 'Manor / Interior',
      palette: {
        bg: '#14110f', void: '#0d0b09', grid: '#201c18', gridMajor: '#2c2620',
        wall: '#c4ab8c', wallEdge: '#6f6047', accent: '#d89a5f', region: '#d89a5f'
      },
      materials: [
        mat('floor_parquet', 'Parquet',    '#6b4c30', 'plank'),
        mat('floor_wood',    'Floorboards','#5e4530', 'plank'),
        mat('floor_carpet',  'Rug',        '#6b2f3a', 'none'),
        mat('floor_tile',    'Tile',       '#4f4a44', 'brick'),
        mat('floor_marble',  'Marble',     '#585460', 'stone'),
        mat('floor_stone',   'Kitchen Stone', '#4a4640', 'stone')
      ],
      pieces: { wall: 'wall_manor', floorPrefix: '' }
    },
    ice: {
      id: 'ice', name: 'Frozen / Glacier',
      palette: {
        bg: '#0d1319', void: '#080d12', grid: '#16202a', gridMajor: '#213040',
        wall: '#a8c4d8', wallEdge: '#4f6b80', accent: '#7fd8e8', region: '#7fd8e8'
      },
      materials: [
        mat('floor_ice',     'Ice',        '#33546b', 'water', 'liquid'),
        mat('floor_snow',    'Snow',       '#4a5f70', 'noise'),
        mat('floor_stone',   'Frozen Stone', '#3d4854', 'stone'),
        mat('floor_water',   'Meltwater',  '#22455e', 'water', 'liquid'),
        mat('floor_crack',   'Crevasse',   '#16232e', 'noise', 'pit')
      ],
      pieces: { wall: 'wall_ice', floorPrefix: '' }
    },
    volcanic: {
      id: 'volcanic', name: 'Volcanic / Infernal',
      palette: {
        bg: '#150f0e', void: '#0d0908', grid: '#231715', gridMajor: '#31201d',
        wall: '#8a6a5c', wallEdge: '#4f3830', accent: '#e8703f', region: '#e8703f'
      },
      materials: [
        mat('floor_basalt',  'Basalt',     '#332b2a', 'stone'),
        mat('floor_ash',     'Ash',        '#3d3634', 'noise'),
        mat('floor_obsidian','Obsidian',   '#241f22', 'stone'),
        mat('floor_lava',    'Lava',       '#7a3218', 'lava', 'hazard'),
        mat('floor_ember',   'Ember Cracks', '#4a2b20', 'lava', 'hazard')
      ],
      pieces: { wall: 'wall_volcanic', floorPrefix: '' }
    },
    forest: {
      id: 'forest', name: 'Forest / Outdoor',
      palette: {
        bg: '#0d130d', void: '#070b07', grid: '#161e16', gridMajor: '#212c21',
        wall: '#7a8a6a', wallEdge: '#3f4a35', accent: '#8fd86b', region: '#8fd86b'
      },
      materials: [
        mat('floor_grass',   'Grass',        '#3d5a35', 'noise'),
        mat('floor_dirt',    'Dirt Track',   '#4a3d2c', 'noise', 'road'),
        mat('floor_leaf',    'Leaf Litter',  '#453d26', 'noise'),
        mat('floor_stone',   'Rocky Ground', '#454a44', 'stone'),
        mat('floor_water',   'River',        '#25506b', 'water', 'liquid'),
        mat('floor_bog',     'Bog',          '#3a3d28', 'water', 'hazard'),
        mat('floor_ravine',  'Ravine',       '#12180f', 'noise', 'pit')
      ],
      pieces: { wall: 'wall_forest', floorPrefix: '' }
    },
    town: {
      id: 'town', name: 'Town / Village',
      palette: {
        bg: '#13120f', void: '#0c0b09', grid: '#1e1c17', gridMajor: '#2a2721',
        wall: '#c2a882', wallEdge: '#6b5b45', accent: '#e8c05f', region: '#e8c05f'
      },
      materials: [
        mat('floor_cobble',  'Cobblestone',  '#4d4a45', 'stone', 'road'),
        mat('floor_dirt',    'Dirt Street',  '#4a3f30', 'noise', 'road'),
        mat('floor_wood',    'Shop Floor',   '#5e4530', 'plank'),
        mat('floor_stone',   'Flagstone',    '#4a4d52', 'brick'),
        mat('floor_grass',   'Green',        '#3d5638', 'noise'),
        mat('floor_water',   'Well / Pond',  '#2a5070', 'water', 'liquid'),
        mat('floor_market',  'Market Square','#57503f', 'stone', 'road')
      ],
      pieces: { wall: 'wall_town', floorPrefix: '' }
    },
    ship: {
      id: 'ship', name: 'Ship / Vessel',
      palette: {
        bg: '#12100e', void: '#0b0908', grid: '#1c1815', gridMajor: '#28221d',
        wall: '#a8845c', wallEdge: '#5e4830', accent: '#d8964f', region: '#d8964f'
      },
      materials: [
        mat('floor_deck',    'Deck Planks',  '#6b5030', 'plank'),
        mat('floor_hold',    'Cargo Hold',   '#4a3a28', 'plank'),
        mat('floor_grate',   'Deck Grating', '#3a342c', 'grate', 'road'),
        mat('floor_stone',   'Ballast',      '#454240', 'stone'),
        mat('floor_bilge',   'Bilge Water',  '#26383a', 'water', 'liquid'),
        mat('floor_hatch',   'Open Hatch',   '#141210', 'noise', 'pit')
      ],
      pieces: { wall: 'wall_ship', floorPrefix: '' }
    },
    tech: {
      id: 'tech', name: 'Facility / Sci-Fi',
      palette: {
        bg: '#0b0f12', void: '#070a0d', grid: '#141c22', gridMajor: '#1e2a33',
        wall: '#8fa3ad', wallEdge: '#495962', accent: '#4fd0e8', region: '#4fd0e8'
      },
      materials: [
        mat('floor_panel',   'Deck Panel', '#38434a', 'panel'),
        mat('floor_grate',   'Grating',    '#333c42', 'grate', 'road'),
        mat('floor_concrete','Concrete',   '#42464a', 'noise'),
        mat('floor_hazard',  'Hazard Zone','#5a4a25', 'hazard'),
        mat('floor_clean',   'Clean Room', '#4a5560', 'panel')
      ],
      pieces: { wall: 'wall_tech', floorPrefix: '' }
    }
  };

  var ORDER = ['castle', 'dungeon', 'cave', 'crypt', 'sewer', 'ruins',
               'manor', 'town', 'forest', 'ship', 'ice', 'volcanic', 'tech'];

  function get(id) { return THEMES[id] || THEMES.castle; }
  function defaultMaterial(id) { return get(id).materials[0].id; }
  function materialColor(themeId, matId) {
    var t = get(themeId);
    for (var i = 0; i < t.materials.length; i++) if (t.materials[i].id === matId) return t.materials[i];
    return t.materials[0];
  }
  /* Semantic role of a material — what Unreal should build there. Unknown
   * materials fall back to plain ground rather than throwing, so a level saved
   * under one theme still exports if the theme is later renamed. */
  function materialRole(themeId, matId) {
    var t = get(themeId);
    for (var i = 0; i < t.materials.length; i++)
      if (t.materials[i].id === matId) return t.materials[i].role || 'ground';
    return 'ground';
  }

  root.LVL = root.LVL || {};
  root.LVL.Themes = {
    all: THEMES, order: ORDER, get: get,
    defaultMaterial: defaultMaterial, materialColor: materialColor,
    materialRole: materialRole
  };
})(this);
