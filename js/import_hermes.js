/* KwikTiles — importer for HermesLvl (.hlvl) projects.
 *
 * Hermes is a different editor for the same job, and its model differs in the
 * one way that matters: it stores walls as CELLS (a WALL tile type) on a dense
 * tile array. KwikTiles stores walls on the EDGES between cells and derives
 * them from floor/void boundaries.
 *
 * That difference makes the conversion mostly free, which is the nice part:
 * a Hermes wall ring around a room is a ring of WALL cells, so dropping those
 * cells entirely leaves a room of floor surrounded by nothing — and the edge
 * derivation puts a wall on exactly that perimeter. A one-tile-thick wall
 * becomes a zero-thickness wall on the grid line, which is where a modular
 * Unreal kit wants it anyway. The room gets one cell wider in each direction;
 * nothing else moves.
 *
 * What does NOT survive is reported rather than silently dropped — see the
 * `warnings` array on the result.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model, T = root.LVL.Themes;

  // Hermes semantic tile ids (stable across its themes).
  var TILE = { EMPTY: 0, FLOOR: 1, WALL: 2, LIQUID: 3, HAZARD: 4, VOID: 5, ROAD: 6, PROP: 7 };

  // Which of our material roles each Hermes tile becomes. WALL and EMPTY
  // become nothing at all — that is the whole trick.
  var TILE_ROLE = {};
  TILE_ROLE[TILE.FLOOR]  = 'ground';
  TILE_ROLE[TILE.LIQUID] = 'liquid';
  TILE_ROLE[TILE.HAZARD] = 'hazard';
  TILE_ROLE[TILE.VOID]   = 'pit';
  TILE_ROLE[TILE.ROAD]   = 'road';
  TILE_ROLE[TILE.PROP]   = 'ground';

  var THEME_MAP = {
    castle: 'castle', dungeon: 'dungeon', cave: 'cave', crypt: 'crypt',
    ruins: 'ruins', forest: 'forest', town: 'town', ship: 'ship',
    cyberpunk: 'tech', sewer: 'sewer'
  };

  // Hermes edge features (it calls them structural objects) -> our edge kinds.
  var EDGE_OBJECTS = {
    door: 'door', secret_door: 'door_secret', portcullis: 'portcullis',
    gate: 'gate', arch: 'arch', window: 'window'
  };

  var ENTITY_MAP = {
    stairs_up: 'stairs_up', stairs_down: 'stairs_down', ladder: 'ladder',
    ramp: 'ramp', pit: 'pit',
    spawn: 'spawn_player', player_start: 'spawn_player',
    enemy: 'spawn_enemy', boss: 'spawn_boss',
    chest: 'chest', loot: 'loot', item: 'loot',
    light: 'torch', torch: 'torch', brazier: 'brazier',
    npc: 'marker', trigger: 'marker', zone: 'marker', marker: 'marker',
    lever: 'lever', trap: 'trap', objective: 'objective',
    pillar: 'pillar', statue: 'statue', altar: 'altar',
    table: 'table', barrel: 'barrel'
  };

  var DIR_YAW = { N: 0, E: 90, S: 180, W: 270 };

  function detect(data) {
    return !!(data && (data.format === 'hermeslvl' ||
      (data.grid && typeof data.grid.w === 'number' && Array.isArray(data.floors) &&
       data.floors[0] && Array.isArray(data.floors[0].tiles))));
  }

  /* Pick a material in the target theme whose declared role matches. Falls
   * back to the theme's first ground material so an unusual theme can never
   * produce an unpaintable cell. */
  function materialFor(themeId, role) {
    var theme = T.get(themeId);
    for (var i = 0; i < theme.materials.length; i++)
      if ((theme.materials[i].role || 'ground') === role) return theme.materials[i].id;
    return theme.materials[0].id;
  }

  function convert(data) {
    if (!detect(data)) throw new Error('Not a HermesLvl project.');

    var warnings = [];
    var w = data.grid.w, h = data.grid.h;
    var themeId = THEME_MAP[data.theme] || 'castle';
    if (data.theme && !THEME_MAP[data.theme])
      warnings.push('Unknown theme "' + data.theme + '" — imported as Castle.');

    var cellSize = data.tileSizeCm || 200;
    var wallHeight = data.wallHeightCm || 300;

    var lvl = M.makeLevel({
      name: data.name || 'Imported from Hermes',
      theme: themeId, cellSize: cellSize, width: w, height: h
    });
    lvl.wallHeight = wallHeight;
    lvl.floors = [];

    // Cache one material id per role so we are not re-scanning per cell.
    var matByRole = {};
    ['ground', 'liquid', 'hazard', 'pit', 'road'].forEach(function (r) {
      matByRole[r] = materialFor(themeId, r);
    });
    var missingRoles = {};

    var srcFloors = data.floors || [];
    for (var fi = 0; fi < srcFloors.length; fi++) {
      var sf = srcFloors[fi];
      var floor = M.makeFloor({
        name: sf.name || ('Floor ' + fi),
        // Hermes stores z as a floor INDEX, not a distance. Ours is absolute cm.
        elevation: (typeof sf.z === 'number' ? sf.z : fi) * wallHeight
      });
      if (sf.visible === false) floor.visible = false;

      var tiles = sf.tiles || [];
      var x, y, t;

      // ---- cells: everything walkable becomes floor; WALL and EMPTY vanish
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          t = tiles[y * w + x];
          if (t === TILE.WALL || t === TILE.EMPTY || t == null) continue;
          var role = TILE_ROLE[t];
          if (!role) { missingRoles[t] = 1; role = 'ground'; }
          floor.cells[M.cellKey(x, y)] = { m: matByRole[role] };
        }
      }

      /* ---- interior partitions.
       * A wall between two Hermes rooms that share a wall line is handled by
       * derivation. But a wall cell is one tile THICK, so two rooms separated
       * by a single wall row end up two cells apart with a gap — and after we
       * drop the wall cells the gap is void, which still derives walls on both
       * sides. Geometry is preserved; the only visible change is that the void
       * strip is now unpainted rather than a wall tile. Nothing to do. */

      // ---- objects
      var objs = sf.objects || [];
      for (var oi = 0; oi < objs.length; oi++) {
        var o = objs[oi];
        var ox = o.x, oy = o.y;
        if (typeof ox !== 'number' || typeof oy !== 'number') continue;

        var edgeKind = EDGE_OBJECTS[o.type];
        if (edgeKind) {
          placeEdgeFeature(floor, tiles, w, h, ox, oy, o, edgeKind, matByRole, warnings);
          continue;
        }

        var kind = ENTITY_MAP[o.type];
        if (!kind) {
          kind = 'marker';
          warnings.push('Unknown object type "' + o.type + '" at (' + ox + ',' + oy +
                        ') imported as a Marker.');
        }
        var ent = {
          id: M.uid('ent'), kind: kind, x: ox, y: oy,
          rot: DIR_YAW[o.dir] || 0, props: {}
        };
        if (o.name) ent.name = o.name;
        // Hermes carries a Blueprint path per OBJECT; ours normally lives on
        // the kind. Keep it per-entity so nothing is lost, and let the
        // exporter prefer it over the kind's default.
        if (o.bp) ent.props.blueprint = o.bp;
        if (o.tag) ent.props.tag = o.tag;
        if (o.params) for (var pk in o.params) ent.props[pk] = o.params[pk];

        if (typeof o.targetFloor === 'number') ent.link = { floorIndexPending: o.targetFloor,
                                                            x: ox, y: oy };
        else if (o.link) ent.props.link = o.link;

        // An object standing where we deleted a wall cell would float in the
        // void; give it ground so the level validates.
        if (!floor.cells[M.cellKey(ox, oy)])
          floor.cells[M.cellKey(ox, oy)] = { m: matByRole.ground };

        floor.entities.push(ent);
      }

      // ---- spaces -> room tags, as bounding boxes of each space id
      var spaces = sf.spaces || [], regions = sf.regions || [];
      if (spaces.length && regions.length) {
        var boxes = {};
        for (y = 0; y < h; y++) {
          for (x = 0; x < w; x++) {
            var sid = regions[y * w + x];
            if (!sid) continue;
            var b = boxes[sid];
            if (!b) boxes[sid] = { x0: x, y0: y, x1: x, y1: y };
            else {
              if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x;
              if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
            }
          }
        }
        for (var si = 0; si < spaces.length; si++) {
          var sp = spaces[si], bb = boxes[sp.id];
          if (!bb) continue;
          floor.regions.push({
            id: M.uid('rgn'), name: sp.name || ('Space ' + sp.id),
            x: bb.x0, y: bb.y0, w: bb.x1 - bb.x0 + 1, h: bb.y1 - bb.y0 + 1,
            tags: sp.kind ? [sp.kind] : []
          });
        }
      }

      // ---- data we have nowhere to put
      if (sf.height && sf.height.some(function (v) { return v !== 0; }))
        warnings.push('Floor "' + floor.name + '": per-cell height offsets are not supported ' +
                      'and were dropped. Use separate floors for elevation changes.');
      if (sf.accents && sf.accents.some(function (v) { return v !== 0; }))
        warnings.push('Floor "' + floor.name + '": auto-tiling accents were dropped ' +
                      '(cosmetic only — they do not affect the export).');

      lvl.floors.push(floor);
    }

    // ---- resolve stair links now that every floor has a real id
    for (var li = 0; li < lvl.floors.length; li++) {
      var ents = lvl.floors[li].entities;
      for (var ei = 0; ei < ents.length; ei++) {
        var e = ents[ei];
        if (!e.link || e.link.floorIndexPending == null) continue;
        var wanted = e.link.floorIndexPending;
        var target = lvl.floors[wanted];
        if (target) e.link = { floorId: target.id, x: e.link.x, y: e.link.y };
        else {
          delete e.link;
          warnings.push('Stairs at (' + e.x + ',' + e.y + ') pointed at floor ' + wanted +
                        ', which does not exist. Re-link it in the inspector.');
        }
      }
    }

    var unknownTiles = Object.keys(missingRoles);
    if (unknownTiles.length)
      warnings.push('Unrecognised tile id(s) ' + unknownTiles.join(', ') +
                    ' imported as plain ground.');

    if (!lvl.floors.length) throw new Error('That Hermes project has no floors.');
    lvl.activeFloor = 0;
    lvl.notes = (data.notes || '') +
      (data.notes ? '\n\n' : '') + 'Imported from HermesLvl (' + (data.format || 'hlvl') +
      ' v' + (data.version || 1) + ').';

    return { level: lvl, warnings: warnings };
  }

  /* Place a door/portcullis/etc. on an EDGE.
   *
   * Hermes puts these on a cell. Two cases, and both occur in real files:
   *   - the cell is a WALL: it is a doorway punched through a wall run, so we
   *     turn it into floor and read the run's axis from which opposite
   *     neighbours are walkable.
   *   - the cell is FLOOR: there is no wall to read, so the object's own `dir`
   *     decides which side of the cell the opening sits on.
   */
  function placeEdgeFeature(floor, tiles, w, h, x, y, o, kind, matByRole, warnings) {
    function tileAt(cx, cy) {
      if (cx < 0 || cy < 0 || cx >= w || cy >= h) return TILE.EMPTY;
      var v = tiles[cy * w + cx];
      return v == null ? TILE.EMPTY : v;
    }
    function walkable(cx, cy) {
      var t = tileAt(cx, cy);
      return t !== TILE.WALL && t !== TILE.EMPTY;
    }

    var wasWall = tileAt(x, y) === TILE.WALL;
    if (wasWall) {
      // the doorway itself becomes passable
      floor.cells[M.cellKey(x, y)] = { m: matByRole.ground };
    }

    var edge = null;
    if (wasWall) {
      /* The doorway cell has just become floor, so the meaningful place for
       * the door is the edge between it and the space it opens onto — NOT the
       * cell's outward face, which would leave a door staring at empty ground
       * while the real passage stayed wide open. Prefer an opposite pair (a
       * wall pierced straight through); otherwise take whichever single
       * neighbour is walkable. */
      var n = walkable(x, y - 1), s = walkable(x, y + 1);
      var e = walkable(x + 1, y), wst = walkable(x - 1, y);
      if (n && s)      edge = { o: 'H', x: x, y: y };          // toward the north neighbour
      else if (e && wst) edge = { o: 'V', x: x, y: y };        // toward the west neighbour
      else if (n)      edge = { o: 'H', x: x, y: y };
      else if (s)      edge = { o: 'H', x: x, y: y + 1 };
      else if (wst)    edge = { o: 'V', x: x, y: y };
      else if (e)      edge = { o: 'V', x: x + 1, y: y };
    }
    if (!edge) {
      var d = o.dir || 'N';
      if (d === 'N')      edge = { o: 'H', x: x, y: y };
      else if (d === 'S') edge = { o: 'H', x: x, y: y + 1 };
      else if (d === 'W') edge = { o: 'V', x: x, y: y };
      else                edge = { o: 'V', x: x + 1, y: y };
    }

    // An opening needs floor on at least one side or it means nothing.
    var n = M.edgeNeighbors(edge.o, edge.x, edge.y);
    if (!floor.cells[M.cellKey(n[0].x, n[0].y)] && !floor.cells[M.cellKey(n[1].x, n[1].y)]) {
      warnings.push((o.type || 'opening') + ' at (' + x + ',' + y +
                    ') had no floor beside it and was skipped.');
      return;
    }
    floor.edges[M.edgeKey(edge.o, edge.x, edge.y)] = { k: kind };
  }

  root.LVL = root.LVL || {};
  root.LVL.ImportHermes = {
    detect: detect, convert: convert,
    TILE: TILE, THEME_MAP: THEME_MAP, ENTITY_MAP: ENTITY_MAP, EDGE_OBJECTS: EDGE_OBJECTS
  };
})(this);
