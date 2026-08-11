/* KwikTiles — core document model
 *
 * COORDINATE / EDGE CONVENTION (the whole app depends on this):
 *
 *   Cells are addressed (x, y).  x = column, increases to the RIGHT on screen.
 *                                y = row,    increases DOWNWARD on screen.
 *
 *   Walls do NOT live in cells. They live on the EDGES between cells:
 *
 *     H(x, y)  horizontal segment along the TOP of cell (x, y)
 *              separates cell (x, y-1)  [above]  from cell (x, y)  [below]
 *
 *     V(x, y)  vertical segment along the LEFT of cell (x, y)
 *              separates cell (x-1, y)  [left]   from cell (x, y)  [right]
 *
 *   So cell (x,y) is bounded by  top H(x,y)   bottom H(x,y+1)
 *                                left V(x,y)  right  V(x+1,y)
 *
 * Storage is sparse (plain objects keyed by string) so a 4000x4000 grid costs
 * nothing until you actually paint in it.
 *
 * Plain walls are DERIVED, never stored: any edge with floor on exactly one
 * side is a wall. `edges` only holds explicit overrides — a forced interior
 * partition, a knocked-through opening, a door, a window. That is what makes
 * "drag a rectangle, get a walled room for free" work.
 */
(function (root) {
  'use strict';

  var SCHEMA = 'kwiktiles.level/1';

  // ---------------------------------------------------------------- keys
  function cellKey(x, y) { return x + ',' + y; }
  function edgeKey(o, x, y) { return o + ':' + x + ',' + y; }
  function parseCellKey(k) { var p = k.split(','); return { x: +p[0], y: +p[1] }; }
  function parseEdgeKey(k) {
    var o = k.charAt(0), p = k.slice(2).split(',');
    return { o: o, x: +p[0], y: +p[1] };
  }

  // ------------------------------------------------------- edge kinds
  // `solid`   — blocks movement, exports as a wall piece
  // `portal`  — a hole in the wall (door/arch/window); exports its own piece
  // `force`   — 'wall' forces a wall even between two floors (interior partition)
  //             'open' forces NO wall even on a floor/void boundary
  var EDGE_KINDS = {
    wall:        { id: 'wall',        label: 'Wall',            solid: true,  portal: false, glyph: null },
    open:        { id: 'open',        label: 'Opening (no wall)', solid: false, portal: false, glyph: null },
    door:        { id: 'door',        label: 'Door',            solid: true,  portal: true,  glyph: 'door' },
    door_double: { id: 'door_double', label: 'Double Door',     solid: true,  portal: true,  glyph: 'door2' },
    door_locked: { id: 'door_locked', label: 'Locked Door',     solid: true,  portal: true,  glyph: 'lock' },
    door_secret: { id: 'door_secret', label: 'Secret Door',     solid: true,  portal: true,  glyph: 'secret' },
    portcullis:  { id: 'portcullis',  label: 'Portcullis',      solid: true,  portal: true,  glyph: 'bars' },
    gate:        { id: 'gate',        label: 'Gate',            solid: true,  portal: true,  glyph: 'gate' },
    arch:        { id: 'arch',        label: 'Archway',         solid: false, portal: true,  glyph: 'arch' },
    window:      { id: 'window',      label: 'Window',          solid: true,  portal: true,  glyph: 'window' },
    bars:        { id: 'bars',        label: 'Iron Bars',       solid: true,  portal: true,  glyph: 'bars' },
    rubble:      { id: 'rubble',      label: 'Collapsed Gap',   solid: false, portal: true,  glyph: 'rubble' }
  };
  // kinds that are meaningful to place with the Door tool
  var DOOR_KINDS = ['door', 'door_double', 'door_locked', 'door_secret',
                    'portcullis', 'gate', 'arch', 'window', 'bars', 'rubble'];

  // ----------------------------------------------------- entity kinds
  // Entities occupy a CELL (unlike edge features). `link` is used by stairs.
  var ENTITY_KINDS = {
    stairs_up:    { id: 'stairs_up',    label: 'Stairs Up',     cat: 'traversal', glyph: 'stairs', dir: 'up' },
    stairs_down:  { id: 'stairs_down',  label: 'Stairs Down',   cat: 'traversal', glyph: 'stairs', dir: 'down' },
    stairs_spiral:{ id: 'stairs_spiral',label: 'Spiral Stairs', cat: 'traversal', glyph: 'spiral', dir: 'both' },
    ramp:         { id: 'ramp',         label: 'Ramp',          cat: 'traversal', glyph: 'ramp',  dir: 'up' },
    ladder:       { id: 'ladder',       label: 'Ladder',        cat: 'traversal', glyph: 'ladder',dir: 'both' },
    pit:          { id: 'pit',          label: 'Pit / Shaft',   cat: 'traversal', glyph: 'pit',   dir: 'down' },
    spawn_player: { id: 'spawn_player', label: 'Player Start',  cat: 'gameplay',  glyph: 'player' },
    spawn_enemy:  { id: 'spawn_enemy',  label: 'Enemy Spawn',   cat: 'gameplay',  glyph: 'enemy' },
    spawn_boss:   { id: 'spawn_boss',   label: 'Boss Spawn',    cat: 'gameplay',  glyph: 'boss' },
    chest:        { id: 'chest',        label: 'Chest',         cat: 'gameplay',  glyph: 'chest' },
    loot:         { id: 'loot',         label: 'Loot / Pickup', cat: 'gameplay',  glyph: 'loot' },
    lever:        { id: 'lever',        label: 'Lever / Switch',cat: 'gameplay',  glyph: 'lever' },
    trap:         { id: 'trap',         label: 'Trap',          cat: 'gameplay',  glyph: 'trap' },
    objective:    { id: 'objective',    label: 'Objective',     cat: 'gameplay',  glyph: 'objective' },
    torch:        { id: 'torch',        label: 'Torch',         cat: 'dressing',  glyph: 'torch' },
    brazier:      { id: 'brazier',      label: 'Brazier',       cat: 'dressing',  glyph: 'brazier' },
    pillar:       { id: 'pillar',       label: 'Pillar',        cat: 'dressing',  glyph: 'pillar' },
    statue:       { id: 'statue',       label: 'Statue',        cat: 'dressing',  glyph: 'statue' },
    altar:        { id: 'altar',        label: 'Altar',         cat: 'dressing',  glyph: 'altar' },
    table:        { id: 'table',        label: 'Table',         cat: 'dressing',  glyph: 'table' },
    barrel:       { id: 'barrel',       label: 'Barrel / Crate',cat: 'dressing',  glyph: 'barrel' },
    rubble_prop:  { id: 'rubble_prop',  label: 'Rubble',        cat: 'dressing',  glyph: 'rubble' },
    marker:       { id: 'marker',       label: 'Note / Marker', cat: 'meta',      glyph: 'marker' }
  };

  var ENTITY_CATS = [
    { id: 'traversal', label: 'Traversal' },
    { id: 'gameplay',  label: 'Gameplay' },
    { id: 'dressing',  label: 'Dressing' },
    { id: 'meta',      label: 'Meta' },
    { id: 'custom',    label: 'Custom' }
  ];

  /* Typed parameters per entity kind.
   *
   * The point is that a chest is not just a mesh — it has a loot table, and a
   * spawner has a faction. Declaring those as a schema means the inspector can
   * render proper inputs (and validate them) instead of asking you to type
   * free-form key=value pairs, and the export carries them as structured data
   * your Blueprint can read directly.
   *
   * `bp` is an Unreal Blueprint path. When present the importer spawns that
   * class rather than a static mesh, which is what you want for anything with
   * behaviour. Blank means "a mesh or a plain marker".
   */
  function param(key, label, type, def, options) {
    return { key: key, label: label, type: type, 'default': def, options: options };
  }

  var BUILTIN_PARAMS = {
    spawn_player: { bp: '', params: [] },
    spawn_enemy: {
      bp: '', params: [
        param('archetype', 'Archetype', 'text', ''),
        param('level', 'Level', 'number', 1),
        param('count', 'Count', 'number', 1),
        param('faction', 'Faction', 'choice', 'enemy', ['enemy', 'neutral', 'ally']),
        param('patrols', 'Patrols', 'bool', false)
      ]
    },
    spawn_boss: {
      bp: '', params: [
        param('archetype', 'Archetype', 'text', ''),
        param('phases', 'Phases', 'number', 2),
        param('music', 'Music cue', 'text', '')
      ]
    },
    chest: {
      bp: '', params: [
        param('loot', 'Loot table', 'text', 'common'),
        param('locked', 'Locked', 'bool', false),
        param('key', 'Key id', 'text', '')
      ]
    },
    loot: { bp: '', params: [param('item', 'Item id', 'text', '')] },
    lever: {
      bp: '', params: [
        param('target', 'Target id', 'text', ''),
        param('once', 'Fire once', 'bool', true)
      ]
    },
    trap: {
      bp: '', params: [
        param('kind', 'Trap kind', 'choice', 'spike', ['spike', 'dart', 'flame', 'pit', 'alarm']),
        param('damage', 'Damage', 'number', 10),
        param('armed', 'Armed', 'bool', true)
      ]
    },
    objective: {
      bp: '', params: [
        param('id', 'Objective id', 'text', ''),
        param('optional', 'Optional', 'bool', false)
      ]
    },
    torch:   { bp: '', params: [param('intensity', 'Intensity', 'number', 5),
                                param('radius', 'Radius (m)', 'number', 8)] },
    brazier: { bp: '', params: [param('intensity', 'Intensity', 'number', 8),
                                param('radius', 'Radius (m)', 'number', 12)] },
    marker:  { bp: '', params: [param('note', 'Note', 'text', '')] }
  };

  for (var pk in BUILTIN_PARAMS) {
    if (ENTITY_KINDS[pk]) {
      ENTITY_KINDS[pk].bp = BUILTIN_PARAMS[pk].bp;
      ENTITY_KINDS[pk].params = BUILTIN_PARAMS[pk].params;
    }
  }

  /* Merge user-supplied entity definitions over the built-ins.
   *
   * Loaded from entities.json at boot. A project can point every kind at its
   * own Blueprints, add project-specific kinds (a quest giver, a resource
   * node), or override just the labels — without touching this file, so the
   * editor stays generic and your game's vocabulary lives with your game.
   */
  function registerEntityKinds(defs) {
    if (!defs || typeof defs !== 'object') return 0;
    var n = 0;
    for (var id in defs) {
      if (id.charAt(0) === '_') continue;          // allow _comment keys
      var d = defs[id];
      if (!d || typeof d !== 'object') continue;
      var existing = ENTITY_KINDS[id] || {};
      ENTITY_KINDS[id] = {
        id: id,
        label: d.label || d.name || existing.label || id,
        cat: d.cat || existing.cat || 'custom',
        glyph: d.glyph || existing.glyph || 'marker',
        dir: d.dir || existing.dir,
        bp: d.bp != null ? d.bp : (existing.bp || ''),
        color: d.color || existing.color,
        params: d.params || existing.params || [],
        custom: true
      };
      n++;
    }
    return n;
  }

  /* Fill in declared defaults for any parameter the entity has not set, so
   * the export never has holes the importer must guess at. */
  function entityProps(ent) {
    var def = ENTITY_KINDS[ent.kind];
    var out = {};
    if (def && def.params) {
      for (var i = 0; i < def.params.length; i++) {
        var p = def.params[i];
        out[p.key] = p['default'];
      }
    }
    for (var k in (ent.props || {})) out[k] = ent.props[k];
    return out;
  }

  // ------------------------------------------------------------- ids
  var _idc = 0;
  function uid(prefix) {
    _idc++;
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + _idc.toString(36);
  }

  // ---------------------------------------------------------- Floor
  function makeFloor(opts) {
    opts = opts || {};
    return {
      id: opts.id || uid('flr'),
      name: opts.name || 'Floor',
      elevation: opts.elevation == null ? 0 : opts.elevation, // world units (cm), absolute Z
      visible: true,
      locked: false,
      cells: {},     // "x,y"   -> { m: materialId }
      edges: {},     // "H:x,y" -> { k: edgeKind, props?:{} }
      entities: [],  // { id, kind, x, y, rot, props, link }
      regions: []    // { id, name, x, y, w, h, tags[], color }
    };
  }

  // ---------------------------------------------------------- Level
  function makeLevel(opts) {
    opts = opts || {};
    var f = makeFloor({ name: 'Ground', elevation: 0 });
    return {
      schema: SCHEMA,
      id: opts.id || uid('lvl'),
      name: opts.name || 'Untitled Level',
      theme: opts.theme || 'castle',
      grid: {
        cellSize: opts.cellSize || 400,   // world units (cm) per cell — 400cm = 4m, common modular size
        width: opts.width || 128,          // authoring bounds (soft; sparse storage)
        height: opts.height || 128
      },
      wallHeight: opts.wallHeight || 400,
      floorThickness: 20,
      floors: [f],
      activeFloor: 0,
      notes: '',
      created: new Date().toISOString(),
      modified: new Date().toISOString()
    };
  }

  // ------------------------------------------------------ accessors
  function getCell(floor, x, y) { return floor.cells[cellKey(x, y)] || null; }
  function isFloorCell(floor, x, y) { return !!floor.cells[cellKey(x, y)]; }
  function getEdge(floor, o, x, y) { return floor.edges[edgeKey(o, x, y)] || null; }

  function entityAt(floor, x, y) {
    for (var i = 0; i < floor.entities.length; i++) {
      if (floor.entities[i].x === x && floor.entities[i].y === y) return floor.entities[i];
    }
    return null;
  }

  /* The two cells an edge separates. Returns [aSide, bSide] where for an
   * H edge a = above (y-1) and b = below (y); for a V edge a = left (x-1),
   * b = right (x). Export and wall-facing math both rely on this order. */
  function edgeNeighbors(o, x, y) {
    if (o === 'H') return [{ x: x, y: y - 1 }, { x: x, y: y }];
    return [{ x: x - 1, y: y }, { x: x, y: y }];
  }

  /* THE core rule. Resolve what actually exists on an edge, combining the
   * derived floor/void boundary with any explicit override.
   * Returns null (nothing there) or { kind, derived, solid, portal }. */
  function resolveEdge(floor, o, x, y) {
    var ov = floor.edges[edgeKey(o, x, y)];
    var n = edgeNeighbors(o, x, y);
    var a = isFloorCell(floor, n[0].x, n[0].y);
    var b = isFloorCell(floor, n[1].x, n[1].y);

    if (ov) {
      if (ov.k === 'open') return null;                 // explicitly knocked through
      // An override on an edge with no floor at all is meaningless — drop it.
      if (!a && !b) return null;
      var kd = EDGE_KINDS[ov.k] || EDGE_KINDS.wall;
      return { kind: ov.k, derived: false, solid: kd.solid, portal: kd.portal, props: ov.props || null };
    }
    // No override: a wall exists exactly where floor meets not-floor.
    if (a !== b) return { kind: 'wall', derived: true, solid: true, portal: false, props: null };
    return null;
  }

  /* Iterate every resolved edge touching any painted cell. Deduplicated —
   * each edge is visited once even though two cells share it. */
  function forEachResolvedEdge(floor, fn) {
    var seen = Object.create(null);
    function visit(o, x, y) {
      var k = edgeKey(o, x, y);
      if (seen[k]) return;
      seen[k] = 1;
      var r = resolveEdge(floor, o, x, y);
      if (r) fn(o, x, y, r);
    }
    for (var ck in floor.cells) {
      var c = parseCellKey(ck);
      visit('H', c.x, c.y); visit('H', c.x, c.y + 1);
      visit('V', c.x, c.y); visit('V', c.x + 1, c.y);
    }
    // Overrides can sit on edges whose cells were erased; visit them too.
    for (var ek in floor.edges) {
      var e = parseEdgeKey(ek);
      visit(e.o, e.x, e.y);
    }
  }

  /* Bounding box of everything painted on a floor, or null if empty. */
  function floorBounds(floor) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, any = false;
    function acc(x, y) {
      any = true;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    for (var k in floor.cells) { var c = parseCellKey(k); acc(c.x, c.y); }
    for (var i = 0; i < floor.entities.length; i++) acc(floor.entities[i].x, floor.entities[i].y);
    return any ? { minX: minX, minY: minY, maxX: maxX, maxY: maxY,
                   w: maxX - minX + 1, h: maxY - minY + 1 } : null;
  }

  function levelBounds(level) {
    var b = null;
    for (var i = 0; i < level.floors.length; i++) {
      var fb = floorBounds(level.floors[i]);
      if (!fb) continue;
      if (!b) { b = { minX: fb.minX, minY: fb.minY, maxX: fb.maxX, maxY: fb.maxY }; }
      else {
        b.minX = Math.min(b.minX, fb.minX); b.minY = Math.min(b.minY, fb.minY);
        b.maxX = Math.max(b.maxX, fb.maxX); b.maxY = Math.max(b.maxY, fb.maxY);
      }
    }
    if (b) { b.w = b.maxX - b.minX + 1; b.h = b.maxY - b.minY + 1; }
    return b;
  }

  /* Flood-fill the connected floor area containing (x,y), stopping at solid
   * edges. Used by the room-tagging tool and by connectivity validation. */
  function floodRoom(floor, x, y, limit) {
    limit = limit || 20000;
    if (!isFloorCell(floor, x, y)) return [];
    var out = [], seen = Object.create(null), stack = [[x, y]];
    seen[cellKey(x, y)] = 1;
    while (stack.length && out.length < limit) {
      var p = stack.pop(); out.push({ x: p[0], y: p[1] });
      var cx = p[0], cy = p[1];
      var steps = [
        ['H', cx, cy,     cx,     cy - 1],  // up    crosses top edge
        ['H', cx, cy + 1, cx,     cy + 1],  // down  crosses bottom edge
        ['V', cx, cy,     cx - 1, cy],      // left  crosses left edge
        ['V', cx + 1, cy, cx + 1, cy]       // right crosses right edge
      ];
      for (var i = 0; i < steps.length; i++) {
        var s = steps[i], nx = s[3], ny = s[4];
        var nk = cellKey(nx, ny);
        if (seen[nk] || !isFloorCell(floor, nx, ny)) continue;
        var e = resolveEdge(floor, s[0], s[1], s[2]);
        if (e && e.solid) continue;   // blocked (a closed door still blocks a room)
        seen[nk] = 1; stack.push([nx, ny]);
      }
    }
    return out;
  }

  function cloneFloor(f) { return JSON.parse(JSON.stringify(f)); }

  root.LVL = root.LVL || {};
  root.LVL.Model = {
    SCHEMA: SCHEMA,
    EDGE_KINDS: EDGE_KINDS,
    DOOR_KINDS: DOOR_KINDS,
    ENTITY_KINDS: ENTITY_KINDS,
    ENTITY_CATS: ENTITY_CATS,
    uid: uid, param: param,
    registerEntityKinds: registerEntityKinds, entityProps: entityProps,
    cellKey: cellKey, edgeKey: edgeKey,
    parseCellKey: parseCellKey, parseEdgeKey: parseEdgeKey,
    makeLevel: makeLevel, makeFloor: makeFloor, cloneFloor: cloneFloor,
    getCell: getCell, isFloorCell: isFloorCell, getEdge: getEdge, entityAt: entityAt,
    edgeNeighbors: edgeNeighbors, resolveEdge: resolveEdge,
    forEachResolvedEdge: forEachResolvedEdge,
    floorBounds: floorBounds, levelBounds: levelBounds, floodRoom: floodRoom
  };
})(this);
