/* KwikTiles — Unreal export.
 *
 * The whole point of this file: the EDITOR solves the geometry, so the Unreal
 * side is a dumb spawner. Every emitted piece already carries a final world
 * transform in centimetres and a yaw in degrees. The importer never has to
 * reason about corners, facing, or grid math — it looks up a mesh by name and
 * spawns it at the given transform.
 *
 * ---------------------------------------------------------------- AXES
 * Editor grid:  x = column, increases RIGHT on screen
 *               y = row,    increases DOWN  on screen
 *
 * Unreal (Z-up, left-handed, top-down view looking along -Z):
 *               +X is UP the screen, +Y is RIGHT, yaw 0 = +X, yaw 90 = +Y.
 *
 * Screen-right maps to +Y, and screen-down maps to -X. To keep every exported
 * coordinate positive we anchor to the level's bounding box, so for a
 * continuous grid position (u, v):
 *
 *     X = (rows - (v - minY)) * cellSize
 *     Y = (u - minX) * cellSize
 *
 * A cell (x, y) has its CENTRE at u = x+0.5, v = y+0.5.
 *
 * ------------------------------------------------------- MESH CONVENTION
 * Wall/door pieces are assumed to be authored so that the panel SPANS its own
 * local Y axis (width == cellSize) and FACES its local +X. The exported yaw
 * then points each piece's face toward the floor side it encloses. If your kit
 * is authored the other way round, set `wall_yaw_offset` in the importer's
 * mapping table rather than re-exporting.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model, T = root.LVL.Themes, ENG = root.LVL.Engines;

  /* Derived, never spelled out — see the schema note in engines.js for why a
   * literal here is exactly what broke Dew's importer on the last rename. */
  var EXPORT_SCHEMA = ENG.schemaFor('unreal');

  /* The PRODUCT version, which is free to move independently of the schema
   * version. Consumers key on `schema`; this is for humans reading a file and
   * asking "which build wrote this". */
  var APP_NAME = 'KwikTiles';
  var APP_VERSION = '1.1.0';

  /* Two origin modes, and the choice matters more than it looks:
   *
   *   'bounds' — anchored to the level's bounding box. Every coordinate comes
   *              out positive and the level sits neatly at the world origin.
   *              BUT the anchor moves when you extend the map, so a re-export
   *              after adding a room shifts everything already placed.
   *
   *   'grid'   — cell (0,0) is world (0,0), always. The row axis runs negative
   *              on Unreal and Unity, but nothing ever moves. Use this once you
   *              are iterating against a level that already exists in-engine.
   *
   * The actual axis maths lives in engines.js, once per target.
   */
  function makeTransform(engine, mode, bounds, cell) {
    var ctx = ENG.makeContext(engine.id, mode, bounds, cell);
    return function (u, v, elevCm) {
      return engine.position(u, v, elevCm || 0, ctx);
    };
  }

  /* Which way this wall faces, as degrees CLOCKWISE FROM SCREEN-UP on the 2D
   * map. Engine-neutral on purpose — each engine profile converts it once.
   * `aFloor`/`bFloor` follow Model.edgeNeighbors order:
   *   H -> a = above (y-1), b = below (y)
   *   V -> a = left  (x-1), b = right (x) */
  function edgeFacingAngle(o, aFloor, bFloor) {
    if (o === 'H') {
      if (aFloor && !bFloor) return 0;     // floor above -> face screen-up
      if (!aFloor && bFloor) return 180;   // floor below -> face screen-down
      return 0;                            // partition between two rooms
    }
    if (bFloor && !aFloor) return 90;      // floor right -> face screen-right
    if (aFloor && !bFloor) return 270;     // floor left  -> face screen-left
    return 90;
  }

  /* Attach the engine's rotation fields to a piece from the neutral angle. */
  function setRotation(rec, engine, screenAngle) {
    var deg = engine.rotation(screenAngle);
    rec[engine.rotationField] = deg;
    if (engine.extraRotation) {
      var extra = engine.extraRotation(deg);
      for (var k in extra) rec[k] = extra[k];
    }
    return rec;
  }

  function pieceName(theme, kind, detail) {
    return theme + '/' + kind + (detail ? '_' + detail : '');
  }

  /* Corner posts: emitted wherever a run of wall changes axis at a grid
   * intersection. Modular kits usually want a distinct corner mesh here, and
   * computing it in the editor saves the importer from re-deriving topology. */
  function collectPosts(floor, edgeSet) {
    var corners = Object.create(null);
    function note(x, y, axis) {
      var k = x + ',' + y;
      var c = corners[k] || (corners[k] = { x: x, y: y, h: 0, v: 0 });
      c[axis]++;
    }
    for (var key in edgeSet) {
      var e = M.parseEdgeKey(key);
      if (e.o === 'H') { note(e.x, e.y, 'h'); note(e.x + 1, e.y, 'h'); }
      else             { note(e.x, e.y, 'v'); note(e.x, e.y + 1, 'v'); }
    }
    var out = [];
    for (var ck in corners) {
      var c = corners[ck];
      if (c.h > 0 && c.v > 0) out.push({ x: c.x, y: c.y });   // walls meet on both axes
    }
    return out;
  }

  /* Rooms = connected floor areas separated by solid edges. Doors therefore
   * split rooms, which is exactly the granularity a designer wants for
   * encounter volumes and streaming bounds. */
  function detectRooms(floor) {
    var visited = Object.create(null), rooms = [];
    for (var key in floor.cells) {
      if (visited[key]) continue;
      var c = M.parseCellKey(key);
      var cells = M.floodRoom(floor, c.x, c.y);
      if (!cells.length) { visited[key] = 1; continue; }
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (var i = 0; i < cells.length; i++) {
        visited[M.cellKey(cells[i].x, cells[i].y)] = 1;
        if (cells[i].x < minX) minX = cells[i].x;
        if (cells[i].x > maxX) maxX = cells[i].x;
        if (cells[i].y < minY) minY = cells[i].y;
        if (cells[i].y > maxY) maxY = cells[i].y;
      }
      rooms.push({
        id: 'room_' + rooms.length, cells: cells,
        minX: minX, minY: minY, maxX: maxX, maxY: maxY, area: cells.length
      });
    }
    return rooms;
  }

  function roomIndexMap(rooms) {
    var m = Object.create(null);
    for (var i = 0; i < rooms.length; i++)
      for (var j = 0; j < rooms[i].cells.length; j++)
        m[M.cellKey(rooms[i].cells[j].x, rooms[i].cells[j].y)] = rooms[i].id;
    return m;
  }

  /* Compact ASCII picture of a floor. Cheap to produce, invaluable when
   * debugging an import or diffing two exports in git. */
  function asciiPreview(floor, bounds) {
    var lines = [];
    for (var y = bounds.minY; y <= bounds.maxY; y++) {
      var top = '', mid = '';
      for (var x = bounds.minX; x <= bounds.maxX; x++) {
        var h = M.resolveEdge(floor, 'H', x, y);
        top += '+' + (h ? (h.portal ? '.' : '-') : ' ');
        var v = M.resolveEdge(floor, 'V', x, y);
        mid += (v ? (v.portal ? ':' : '|') : ' ');
        var ent = M.entityAt(floor, x, y);
        mid += ent ? entGlyph(ent.kind) : (M.isFloorCell(floor, x, y) ? '.' : ' ');
      }
      lines.push(top + '+');
      lines.push(mid + (M.resolveEdge(floor, 'V', bounds.maxX + 1, y) ? '|' : ' '));
    }
    var bot = '';
    for (var bx = bounds.minX; bx <= bounds.maxX; bx++) {
      var hb = M.resolveEdge(floor, 'H', bx, bounds.maxY + 1);
      bot += '+' + (hb ? (hb.portal ? '.' : '-') : ' ');
    }
    lines.push(bot + '+');
    return lines;
  }
  function entGlyph(kind) {
    if (kind === 'stairs_up') return '<';
    if (kind === 'stairs_down') return '>';
    if (kind === 'stairs_spiral' || kind === 'ladder') return 'x';
    if (kind === 'spawn_player') return '@';
    if (kind === 'chest') return '$';
    if (kind === 'spawn_enemy' || kind === 'spawn_boss') return 'e';
    return '*';
  }

  // ------------------------------------------------------------ main
  /* Build the export for any supported engine. `opts.engine` is 'unreal',
   * 'unity' or 'godot'; everything else is shared. */
  function build(level, opts) {
    opts = opts || {};
    var engine = ENG.get(opts.engine || 'unreal');
    var cell = level.grid.cellSize;
    var theme = level.theme;
    var themeDef = T.get(theme);
    var bounds = M.levelBounds(level);
    if (!bounds) bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0, w: 1, h: 1 };
    bounds.cols = bounds.w; bounds.rows = bounds.h;

    /* GRID IS THE DEFAULT, and 'bounds' is now the opt-in.
     *
     * It was the other way round, and the cost is written into bounds mode's
     * own originNote: the anchor MOVES if the map grows. Add one room at the
     * edge and every coordinate in the file shifts — which makes export diffs
     * meaningless, and silently invalidates anything downstream that remembered
     * a world position (in Dew: -DewWarp targets and spawn overrides).
     *
     * Negative coordinates are a much smaller price than a level that quietly
     * moves under you. Pass origin:'bounds' explicitly if you want the old
     * behaviour for a one-off drop into a fresh scene.
     */
    var originMode = opts.origin === 'bounds' ? 'bounds' : 'grid';
    var tf = makeTransform(engine, originMode, bounds, cell);
    var out = {
      schema: engine.schema,
      /* An OBJECT, not a bare string. The product name lives here precisely so
       * that renaming it never again changes `schema` and breaks consumers. */
      generator: { name: APP_NAME, version: APP_VERSION },
      engine: engine.id,
      exported: new Date().toISOString(),
      level: {
        id: level.id, name: level.name, theme: theme,
        // Sizes in the engine's own unit, so nothing downstream converts.
        cellSize: ENG.round(cell * engine.scaleFromCm),
        wallHeight: ENG.round((level.wallHeight || 400) * engine.scaleFromCm),
        floorThickness: ENG.round((level.floorThickness || 20) * engine.scaleFromCm),
        cellSizeCm: cell, wallHeightCm: level.wallHeight || 400,
        notes: level.notes || ''
      },
      /* WHERE THIS CAME FROM, so a stale export stops being invisible.
       *
       * An export is a SNAPSHOT. Edit the source document, forget to re-export,
       * and the design and the built level disagree while both look fine — you
       * find out by walking into it. Dew's checker wants to compare the two and
       * could not, because prose in `level.notes` is not something a script can
       * diff.
       *
       * The hash is of the source TEXT, not a file path, deliberately: paths
       * differ per machine and per checkout, while content identity does not.
       * `null` here is honest — it means this level was authored in KwikTiles
       * and has no upstream document to drift from.
       */
      source: level.source ? {
        kind: level.source.kind || 'unknown',
        name: level.source.name || null,
        contentHash: level.source.contentHash || null,
        bytes: level.source.bytes == null ? null : level.source.bytes,
        importedAt: level.source.importedAt || null
      } : null,
      axes: {
        engine: engine.id,
        origin: originMode,
        originNote: originMode === 'grid'
          ? 'Cell (0,0) is the world origin. Stable across re-exports; some coordinates go negative.'
          : 'Anchored to the level bounds so all coordinates are positive. The anchor MOVES if the map grows.',
        unit: engine.unit,
        upAxis: engine.upAxis,
        handedness: engine.handedness,
        description: engine.axisNote,
        rotationField: engine.rotationField,
        rotationNote: 'Rotation is degrees about the up axis, already converted for this engine.',
        wallMeshConvention: engine.meshNote,
        /* TWO ADDRESSING MODES IN ONE PIECE LIST, and a consumer that assumes
         * one crashes on the other. In the Cinder Cellar 238 of 527 pieces have
         * no `cell` key at all. Spelled out here because `pieces` is a flat
         * list and nothing about its shape announces this. */
        addressing:
          'Pieces are addressed THREE different ways and the key you want depends on `kind`. ' +
          'CELL ("floor", "prop", "traversal"): `cell: [col, row]`, the tile it sits on. ' +
          'EDGE ("wall", "portal"): `edge: {col, row, orientation}`, the boundary BETWEEN two ' +
          'cells — these have no `cell`. CORNER ("post"): `corner: [col, row]`, the lattice ' +
          'point where cells meet — no `cell` and no `edge`. Read `kind` first; a consumer that ' +
          'assumes every piece has a `cell` crashes on roughly half of them.',
        edgeKeyNote:
          'Edges and corners are both keyed by the higher-numbered side. The vertical edge ' +
          'between (c-1,r) and (c,r) is {col: c, row: r, orientation: "V"}; the horizontal edge ' +
          'between (c,r-1) and (c,r) is {col: c, row: r, orientation: "H"}. A corner [c, r] is ' +
          'the point shared by cells (c-1,r-1), (c,r-1), (c-1,r) and (c,r). Off-by-one on the ' +
          'edge rule makes every wall porous, which reads as a level that validates and leaks.'
      },
      bounds: {
        minCol: bounds.minX, minRow: bounds.minY,
        cols: bounds.cols, rows: bounds.rows,
        // Extent along each world axis, in the engine's unit.
        worldSizeAcross: ENG.round(bounds.cols * cell * engine.scaleFromCm),
        worldSizeAlong: ENG.round(bounds.rows * cell * engine.scaleFromCm)
      },
      pieceTypes: [],   // filled below: every distinct piece name used
      entityDefs: {},   // filled below: schema for every entity kind in use
      floors: []
    };

    var usedPieces = Object.create(null);
    function usePiece(n) { usedPieces[n] = (usedPieces[n] || 0) + 1; return n; }

    for (var fi = 0; fi < level.floors.length; fi++) {
      var floor = level.floors[fi];
      var z = floor.elevation || 0;
      var pieces = [];
      var rooms = detectRooms(floor);
      var rmap = roomIndexMap(rooms);
      var connections = [];

      // ---- floor tiles
      for (var ck in floor.cells) {
        var c = M.parseCellKey(ck);
        var matId = floor.cells[ck].m;
        var p = tf(c.x + 0.5, c.y + 0.5, z);
        var role = T.materialRole(theme, matId);
        pieces.push(setRotation({
          kind: 'floor',
          piece: usePiece(pieceName(theme, 'floor', matId.replace(/^floor_/, ''))),
          material: matId,
          // 'ground' | 'liquid' | 'hazard' | 'pit' | 'road' — drives volumes and
          // nav on the Unreal side, independent of which mesh gets placed.
          role: role,
          x: p.x, y: p.y, z: p.z,
          cell: [c.x, c.y],
          room: rmap[ck] || null
        }, engine, 0));
      }

      // ---- walls, doors and other edge features
      var edgeSet = Object.create(null);
      M.forEachResolvedEdge(floor, function (o, x, y, r) {
        var n = M.edgeNeighbors(o, x, y);
        var aF = M.isFloorCell(floor, n[0].x, n[0].y);
        var bF = M.isFloorCell(floor, n[1].x, n[1].y);
        var facing = edgeFacingAngle(o, aF, bF);
        var u = (o === 'H') ? x + 0.5 : x;
        var v = (o === 'H') ? y : y + 0.5;
        var pt = tf(u, v, z);
        var kd = M.EDGE_KINDS[r.kind] || M.EDGE_KINDS.wall;

        if (r.solid && !r.portal) edgeSet[M.edgeKey(o, x, y)] = 1;   // for post detection

        var rec = setRotation({
          kind: r.portal ? 'portal' : 'wall',
          feature: r.kind,
          piece: usePiece(pieceName(theme, r.portal ? r.kind : 'wall', r.portal ? null : 'straight')),
          x: pt.x, y: pt.y, z: pt.z,
          edge: { axis: o === 'H' ? 'row' : 'col', col: x, row: y, orientation: o },
          blocking: !!r.solid,
          derived: !!r.derived
        }, engine, facing);
        if (r.props) rec.props = r.props;

        // A portal between two distinct rooms is a connection worth exporting:
        // it is the graph a spawner, AI, or streaming system actually wants.
        if (r.portal && aF && bF) {
          var ra = rmap[M.cellKey(n[0].x, n[0].y)];
          var rb = rmap[M.cellKey(n[1].x, n[1].y)];
          if (ra && rb && ra !== rb) {
            rec.connects = [ra, rb];
            connections.push({
              type: r.kind, from: ra, to: rb,
              at: { col: x, row: y, orientation: o },
              world: { x: pt.x, y: pt.y, z: pt.z }
            });
          }
        }
        pieces.push(rec);
      });

      // ---- corner posts
      var posts = collectPosts(floor, edgeSet);
      for (var pi = 0; pi < posts.length; pi++) {
        var pp = tf(posts[pi].x, posts[pi].y, z);
        pieces.push(setRotation({
          kind: 'post',
          piece: usePiece(pieceName(theme, 'wall', 'corner')),
          x: pp.x, y: pp.y, z: pp.z,
          corner: [posts[pi].x, posts[pi].y]
        }, engine, 0));
      }

      // ---- entities (props, spawns, stairs)
      for (var ei = 0; ei < floor.entities.length; ei++) {
        var ent = floor.entities[ei];
        var ep = tf(ent.x + 0.5, ent.y + 0.5, z);
        var def = M.ENTITY_KINDS[ent.kind] || {};
        // ent.rot is the same neutral quantity: degrees clockwise from screen-up.
        var rec2 = setRotation({
          kind: def.cat === 'traversal' ? 'traversal' : 'prop',
          feature: ent.kind,
          piece: usePiece(pieceName(theme, ent.kind, null)),
          x: ep.x, y: ep.y, z: ep.z,
          cell: [ent.x, ent.y],
          room: rmap[M.cellKey(ent.x, ent.y)] || null
        }, engine, ent.rot || 0);
        if (ent.name) rec2.name = ent.name;
        // Blueprint path wins over a mesh: anything with behaviour should be
        // spawned as its class, not as decoration. A per-entity 'blueprint'
        // property beats the kind's default — imported projects carry the path
        // on the object rather than on the type.
        var props = M.entityProps(ent);          // declared defaults + overrides
        if (props.blueprint) {
          rec2.blueprint = props.blueprint;
          delete props.blueprint;
        } else if (def.bp) {
          rec2.blueprint = def.bp;
        }
        if (Object.keys(props).length) rec2.props = props;
        if (def.dir) rec2.direction = def.dir;
        // Stairs carry the floor they lead to, resolved to a real index + Z.
        if (ent.link && ent.link.floorId) {
          var tgtIdx = -1, tgt = null;
          for (var k = 0; k < level.floors.length; k++)
            if (level.floors[k].id === ent.link.floorId) { tgtIdx = k; tgt = level.floors[k]; }
          if (tgt) {
            var tp = tf((ent.link.x || 0) + 0.5, (ent.link.y || 0) + 0.5, tgt.elevation || 0);
            rec2.link = {
              floorIndex: tgtIdx, floorName: tgt.name,
              cell: [ent.link.x, ent.link.y],
              world: { x: tp.x, y: tp.y, z: tp.z },
              deltaUp: ENG.round(((tgt.elevation || 0) - z) * engine.scaleFromCm)
            };
          }
        }
        pieces.push(rec2);
      }

      // ---- rooms as volumes, merged with any user-authored region tags
      var roomOut = [];
      for (var ri = 0; ri < rooms.length; ri++) {
        var r2 = rooms[ri];
        var c0 = tf(r2.minX, r2.minY, z), c1 = tf(r2.maxX + 1, r2.maxY + 1, z);
        var named = null;
        for (var gi = 0; gi < floor.regions.length; gi++) {
          var g = floor.regions[gi];
          // a tag claims a room if the tag rectangle covers the room's centre
          var mcx = (r2.minX + r2.maxX) / 2, mcy = (r2.minY + r2.maxY) / 2;
          if (mcx >= g.x && mcx < g.x + g.w && mcy >= g.y && mcy < g.y + g.h) named = g;
        }
        roomOut.push({
          id: r2.id,
          name: named ? named.name : null,
          tags: named ? (named.tags || []) : [],
          area: r2.area,
          areaWorld: ENG.round(r2.area * cell * cell * engine.scaleFromCm * engine.scaleFromCm),
          gridBounds: { minCol: r2.minX, minRow: r2.minY, maxCol: r2.maxX, maxRow: r2.maxY },
          worldBounds: {
            minX: Math.min(c0.x, c1.x), maxX: Math.max(c0.x, c1.x),
            minY: Math.min(c0.y, c1.y), maxY: Math.max(c0.y, c1.y),
            minZ: Math.min(c0.z, c1.z), maxZ: Math.max(c0.z, c1.z)
          },
          center: {
            x: ENG.round((c0.x + c1.x) / 2),
            y: ENG.round((c0.y + c1.y) / 2),
            z: ENG.round((c0.z + c1.z) / 2)
          }
        });
      }

      out.floors.push({
        index: fi,
        id: floor.id,
        name: floor.name,
        elevation: ENG.round(z * engine.scaleFromCm),
        elevationCm: z,
        pieceCount: pieces.length,
        pieces: pieces,
        rooms: roomOut,
        connections: connections,
        ascii: opts.ascii === false ? undefined : asciiPreview(floor, bounds)
      });
    }

    // ---- stair graph across floors: the thing that makes multi-floor usable
    out.verticalLinks = [];
    for (var f2 = 0; f2 < level.floors.length; f2++) {
      var fl = level.floors[f2];
      for (var e2 = 0; e2 < fl.entities.length; e2++) {
        var en = fl.entities[e2];
        var d = M.ENTITY_KINDS[en.kind];
        if (!d || d.cat !== 'traversal' || !en.link || !en.link.floorId) continue;
        var ti = -1;
        for (var q = 0; q < level.floors.length; q++)
          if (level.floors[q].id === en.link.floorId) ti = q;
        if (ti < 0) continue;
        out.verticalLinks.push({
          type: en.kind,
          fromFloor: f2, fromCell: [en.x, en.y],
          toFloor: ti, toCell: [en.link.x, en.link.y],
          deltaUp: ENG.round(((level.floors[ti].elevation || 0) - (fl.elevation || 0)) * engine.scaleFromCm),
          deltaCm: (level.floors[ti].elevation || 0) - (fl.elevation || 0)
        });
      }
    }

    var names = Object.keys(usedPieces).sort();
    for (var ni = 0; ni < names.length; ni++)
      out.pieceTypes.push({ piece: names[ni], count: usedPieces[names[ni]] });

    /* Ship the schema for every entity kind the level actually uses, so the
     * importer is self-describing: it can build the right actor, read the
     * right parameters, and report a mismatch instead of silently dropping
     * data when a project's entities.json has moved on. */
    var usedKinds = Object.create(null);
    for (var fk = 0; fk < level.floors.length; fk++) {
      var fl2 = level.floors[fk];
      for (var ek2 = 0; ek2 < fl2.entities.length; ek2++)
        usedKinds[fl2.entities[ek2].kind] = 1;
    }
    for (var kind in usedKinds) {
      var kd = M.ENTITY_KINDS[kind];
      if (!kd) continue;
      out.entityDefs[kind] = {
        label: kd.label, category: kd.cat,
        blueprint: kd.bp || '',
        params: kd.params || []
      };
    }

    return out;
  }

  /* Validation surfaces the mistakes that only bite you after import: rooms
   * with no way in, stairs that lead nowhere, floors that overlap in Z. */
  function validate(level) {
    var issues = [];
    var i, fi;
    for (fi = 0; fi < level.floors.length; fi++) {
      var floor = level.floors[fi];
      var rooms = detectRooms(floor);
      for (i = 0; i < rooms.length; i++) {
        var r = rooms[i], hasPortal = false;
        for (var ci = 0; ci < r.cells.length && !hasPortal; ci++) {
          var c = r.cells[ci];
          var sides = [['H', c.x, c.y], ['H', c.x, c.y + 1], ['V', c.x, c.y], ['V', c.x + 1, c.y]];
          for (var si = 0; si < sides.length; si++) {
            var e = M.resolveEdge(floor, sides[si][0], sides[si][1], sides[si][2]);
            if (e && e.portal) { hasPortal = true; break; }
          }
        }
        var hasStairs = false;
        for (var ei = 0; ei < floor.entities.length; ei++) {
          var en = floor.entities[ei];
          var d = M.ENTITY_KINDS[en.kind];
          if (d && d.cat === 'traversal') {
            for (var cj = 0; cj < r.cells.length; cj++)
              if (r.cells[cj].x === en.x && r.cells[cj].y === en.y) { hasStairs = true; break; }
          }
          if (hasStairs) break;
        }
        if (!hasPortal && !hasStairs && rooms.length > 1) {
          issues.push({
            severity: 'warn', floor: fi, floorName: floor.name,
            message: 'Room at (' + r.minX + ',' + r.minY + ') has no door and no stairs — it is sealed.',
            cell: [r.minX, r.minY]
          });
        }
      }
      for (var ei2 = 0; ei2 < floor.entities.length; ei2++) {
        var ent = floor.entities[ei2];
        var def = M.ENTITY_KINDS[ent.kind];
        if (def && def.cat === 'traversal' && ent.kind !== 'pit') {
          if (!ent.link || !ent.link.floorId) {
            issues.push({
              severity: 'warn', floor: fi, floorName: floor.name,
              message: def.label + ' at (' + ent.x + ',' + ent.y + ') is not linked to another floor.',
              cell: [ent.x, ent.y]
            });
          }
        }
        if (!M.isFloorCell(floor, ent.x, ent.y)) {
          issues.push({
            severity: 'warn', floor: fi, floorName: floor.name,
            message: (def ? def.label : ent.kind) + ' at (' + ent.x + ',' + ent.y + ') sits on empty space.',
            cell: [ent.x, ent.y]
          });
        }
      }
      if (!Object.keys(floor.cells).length && level.floors.length > 1) {
        issues.push({ severity: 'info', floor: fi, floorName: floor.name,
                      message: 'Floor "' + floor.name + '" is empty.' });
      }
    }
    // overlapping elevations
    var seenZ = {};
    for (fi = 0; fi < level.floors.length; fi++) {
      var zz = level.floors[fi].elevation || 0;
      if (seenZ[zz] != null && Object.keys(level.floors[fi].cells).length) {
        issues.push({ severity: 'warn', floor: fi, floorName: level.floors[fi].name,
                      message: 'Shares elevation ' + zz + 'cm with "' + seenZ[zz] + '" — they will intersect in Unreal.' });
      }
      seenZ[zz] = level.floors[fi].name;
    }
    return issues;
  }

  function stats(level) {
    var s = { cells: 0, walls: 0, doors: 0, entities: 0, rooms: 0, floors: level.floors.length };
    for (var i = 0; i < level.floors.length; i++) {
      var f = level.floors[i];
      s.cells += Object.keys(f.cells).length;
      s.entities += f.entities.length;
      M.forEachResolvedEdge(f, function (o, x, y, r) {
        if (r.portal) s.doors++; else if (r.solid) s.walls++;
      });
      s.rooms += detectRooms(f).length;
    }
    return s;
  }

  root.LVL = root.LVL || {};
  /* Kept so existing callers and tests keep working. */
  function buildUnreal(level, opts) {
    var o = {};
    for (var k in (opts || {})) o[k] = opts[k];
    o.engine = 'unreal';
    return build(level, o);
  }

  root.LVL.Export = {
    SCHEMA: EXPORT_SCHEMA,
    build: build,
    buildUnreal: buildUnreal,
    validate: validate,
    stats: stats,
    detectRooms: detectRooms,
    asciiPreview: asciiPreview
  };
})(this);
