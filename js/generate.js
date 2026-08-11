/* KwikTiles — seeded layout generation, corridor auto-routing and smart
 * object placement.
 *
 * The purpose of all three is the same: stop you starting from a blank grid,
 * and stop you hand-placing the obvious things.
 *
 * These are all written against the EDGE wall model. Nothing here paints a
 * wall as a cell — rooms are floor areas that get walled off from each other
 * by explicit edge overrides, exactly as the Room tool does, so a generated
 * layout is indistinguishable from a hand-drawn one and can be edited the
 * same way.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model, G = root.LVL.Geom;

  // ------------------------------------------------------------------ RNG
  /* Mulberry32 — small, fast, and deterministic, so the same seed always
   * gives the same dungeon. That reproducibility is the whole point: you can
   * note a seed you liked and get it back. */
  function makeRng(seed) {
    var a = 0, s = String(seed);
    for (var i = 0; i < s.length; i++) a = (a + s.charCodeAt(i) * (i + 1)) >>> 0;
    if (a === 0) a = 0x9e3779b9;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomSeed() {
    return Math.random().toString(36).slice(2, 8).toUpperCase();
  }

  // ----------------------------------------------------- wall helpers
  /* Wall a set of cells off from any floor that is not part of the set.
   * Same rule the Room tool uses. */
  function encloseAgainstExisting(store, cells) {
    var f = store.floor(), inShape = Object.create(null), i;
    for (i = 0; i < cells.length; i++) inShape[M.cellKey(cells[i].x, cells[i].y)] = 1;
    for (i = 0; i < cells.length; i++) {
      var c = cells[i];
      var sides = [
        ['H', c.x, c.y,     c.x,     c.y - 1],
        ['H', c.x, c.y + 1, c.x,     c.y + 1],
        ['V', c.x, c.y,     c.x - 1, c.y],
        ['V', c.x + 1, c.y, c.x + 1, c.y]
      ];
      for (var k = 0; k < sides.length; k++) {
        var sd = sides[k];
        if (inShape[M.cellKey(sd[3], sd[4])]) continue;
        if (!M.isFloorCell(f, sd[3], sd[4])) continue;
        store.setEdge(sd[0], sd[1], sd[2], { k: 'wall' });
      }
    }
  }

  /* Clear wall overrides strictly inside a set of cells, so a corridor joining
   * two rooms does not leave a wall stub across its own middle. */
  function clearInterior(store, cells) {
    var inShape = Object.create(null), i;
    for (i = 0; i < cells.length; i++) inShape[M.cellKey(cells[i].x, cells[i].y)] = 1;
    for (i = 0; i < cells.length; i++) {
      var c = cells[i];
      var sides = [
        ['H', c.x, c.y,     c.x,     c.y - 1],
        ['H', c.x, c.y + 1, c.x,     c.y + 1],
        ['V', c.x, c.y,     c.x - 1, c.y],
        ['V', c.x + 1, c.y, c.x + 1, c.y]
      ];
      for (var k = 0; k < sides.length; k++) {
        var sd = sides[k];
        if (inShape[M.cellKey(sd[3], sd[4])]) store.setEdge(sd[0], sd[1], sd[2], null);
      }
    }
  }

  // ------------------------------------------------------- A* routing
  /* Route a corridor between two cells.
   *
   * Existing rooms are AVOIDED (so a new hallway does not drive straight
   * through the throne room), but empty space is free and walls are no
   * obstacle — the corridor tunnels, and a door gets cut where it arrives.
   * Cost is biased so the path prefers empty ground and prefers going
   * straight, which is what stops it producing a staircase of single cells.
   */
  function routeCorridor(floor, from, to, opts) {
    opts = opts || {};
    var avoid = opts.avoid || Object.create(null);
    var maxNodes = opts.maxNodes || 40000;
    var startKey = M.cellKey(from.x, from.y), goalKey = M.cellKey(to.x, to.y);

    var open = [{ x: from.x, y: from.y, g: 0, f: 0, dir: null }];
    var came = Object.create(null);
    var best = Object.create(null);
    best[startKey] = 0;
    var visited = 0;

    function h(x, y) { return Math.abs(x - to.x) + Math.abs(y - to.y); }

    while (open.length && visited < maxNodes) {
      // small frontier, linear scan is cheaper than a heap here
      var bi = 0;
      for (var i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      var cur = open.splice(bi, 1)[0];
      visited++;
      var curKey = M.cellKey(cur.x, cur.y);

      if (curKey === goalKey) {
        var path = [{ x: cur.x, y: cur.y }], ck = curKey;
        while (came[ck]) {
          var p = came[ck];
          path.push({ x: p.x, y: p.y });
          ck = M.cellKey(p.x, p.y);
        }
        path.reverse();
        return path;
      }

      var steps = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var s = 0; s < steps.length; s++) {
        var nx = cur.x + steps[s][0], ny = cur.y + steps[s][1];
        var nKey = M.cellKey(nx, ny);
        if (avoid[nKey] && nKey !== goalKey) continue;

        // prefer empty ground; reusing existing floor is allowed but pricier,
        // and turning costs a little so runs stay straight
        var cost = M.isFloorCell(floor, nx, ny) ? 3 : 1;
        var dir = steps[s][0] + ',' + steps[s][1];
        if (cur.dir && cur.dir !== dir) cost += 2;

        var g = cur.g + cost;
        if (best[nKey] != null && g >= best[nKey]) continue;
        best[nKey] = g;
        came[nKey] = { x: cur.x, y: cur.y };
        open.push({ x: nx, y: ny, g: g, f: g + h(nx, ny), dir: dir });
      }
    }
    return null;
  }

  /* Carve a routed path as floor, wall it off from what it passes, and cut a
   * door where it CROSSES INTO a room.
   *
   * The door placement walks the path in order and fires only on a transition
   * between distinct spaces. Cutting a door at every edge that happens to
   * touch older floor looks equivalent but is not: where two corridors run
   * alongside or across each other, every shared cell qualifies and you get a
   * wall riddled with doors instead of one doorway per room entered.
   */
  function carveRoute(store, path, material, width, doorKind) {
    if (!path || !path.length) return { cells: [], doors: 0 };
    var floor = store.floor();
    var i;

    // Which space each cell belonged to BEFORE carving. Cells with no floor
    // map to nothing, so open ground reads as a single implicit space.
    var roomOf = Object.create(null);
    var priorRooms = root.LVL.Export.detectRooms(floor);
    for (i = 0; i < priorRooms.length; i++)
      for (var rc = 0; rc < priorRooms[i].cells.length; rc++)
        roomOf[M.cellKey(priorRooms[i].cells[rc].x, priorRooms[i].cells[rc].y)] =
          priorRooms[i].id;

    // Find the transitions along the path before anything is modified.
    var crossings = [];
    for (i = 1; i < path.length; i++) {
      var prev = path[i - 1], cur = path[i];
      var rPrev = roomOf[M.cellKey(prev.x, prev.y)] || null;
      var rCur = roomOf[M.cellKey(cur.x, cur.y)] || null;
      if (rPrev === rCur) continue;                       // same space, no door
      if (!rPrev && !rCur) continue;                      // open ground to open ground
      // the edge between prev and cur
      if (cur.y === prev.y + 1)      crossings.push({ o: 'H', x: cur.x, y: cur.y });
      else if (cur.y === prev.y - 1) crossings.push({ o: 'H', x: prev.x, y: prev.y });
      else if (cur.x === prev.x + 1) crossings.push({ o: 'V', x: cur.x, y: cur.y });
      else if (cur.x === prev.x - 1) crossings.push({ o: 'V', x: prev.x, y: prev.y });
    }

    /* A corridor only ever creates NEW floor. Path cells that already belong
     * to a room are left untouched — the route runs between room centres so
     * A* can find a way out, but carving those cells would eat the room's
     * interior, re-material it, and swallow the very boundary the door needs
     * to sit on. */
    var cells = [], seen = Object.create(null);
    var w = Math.max(1, width || 1);
    var half = Math.floor((w - 1) / 2), extra = (w - 1) - half;
    for (i = 0; i < path.length; i++) {
      for (var y = path[i].y - half; y <= path[i].y + extra; y++) {
        for (var x = path[i].x - half; x <= path[i].x + extra; x++) {
          var ck = M.cellKey(x, y);
          if (seen[ck] || roomOf[ck]) continue;
          seen[ck] = 1;
          cells.push({ x: x, y: y });
        }
      }
    }
    if (!cells.length) return { cells: [], doors: 0 };

    encloseAgainstExisting(store, cells);
    for (i = 0; i < cells.length; i++)
      store.setCell(cells[i].x, cells[i].y, { m: material });
    clearInterior(store, cells);

    // Open each room boundary the route crossed. Both sides are floor by now
    // — one room cell, one corridor cell — with a wall between them from the
    // enclose pass, so this turns exactly that wall into a doorway.
    var doors = 0, placed = Object.create(null);
    for (i = 0; i < crossings.length; i++) {
      var cr = crossings[i], ek = M.edgeKey(cr.o, cr.x, cr.y);
      if (placed[ek]) continue;
      var n = M.edgeNeighbors(cr.o, cr.x, cr.y);
      if (!M.isFloorCell(floor, n[0].x, n[0].y) || !M.isFloorCell(floor, n[1].x, n[1].y))
        continue;                                   // route stopped short here
      placed[ek] = 1;
      store.setEdge(cr.o, cr.x, cr.y, { k: doorKind || 'door' });
      doors++;
    }
    return { cells: cells, doors: doors };
  }

  /* Cells belonging to rooms other than the two being joined — the A* "avoid"
   * set. Room interiors are protected; their walls are not, so the route can
   * still arrive at a door. */
  function roomCellsExcept(floor, keepA, keepB) {
    var avoid = Object.create(null);
    var rooms = root.LVL.Export.detectRooms(floor);
    for (var i = 0; i < rooms.length; i++) {
      var r = rooms[i], has = false;
      for (var c = 0; c < r.cells.length; c++) {
        var k = M.cellKey(r.cells[c].x, r.cells[c].y);
        if (k === keepA || k === keepB) { has = true; break; }
      }
      if (has) continue;
      for (var j = 0; j < r.cells.length; j++)
        avoid[M.cellKey(r.cells[j].x, r.cells[j].y)] = 1;
    }
    return avoid;
  }

  // --------------------------------------------------- smart placement
  /* After a room exists, place the things you were always going to place: a
   * door on its longest unbroken wall run, a light at its centre, and a spawn
   * point just inside the door.
   *
   * Works on wall RUNS along edges rather than wall tiles, so the door lands
   * mid-run on the longest straight stretch, which is where a door belongs. */
  function smartFurnish(store, cells, opts) {
    opts = opts || {};
    var floor = store.floor();
    var inRoom = Object.create(null), i;
    for (i = 0; i < cells.length; i++) inRoom[M.cellKey(cells[i].x, cells[i].y)] = 1;

    // collect every solid boundary edge of the room, grouped into straight runs
    var hEdges = [], vEdges = [];
    for (i = 0; i < cells.length; i++) {
      var c = cells[i];
      var sides = [
        ['H', c.x, c.y,     c.x,     c.y - 1],
        ['H', c.x, c.y + 1, c.x,     c.y + 1],
        ['V', c.x, c.y,     c.x - 1, c.y],
        ['V', c.x + 1, c.y, c.x + 1, c.y]
      ];
      for (var k = 0; k < sides.length; k++) {
        var sd = sides[k];
        if (inRoom[M.cellKey(sd[3], sd[4])]) continue;
        var e = M.resolveEdge(floor, sd[0], sd[1], sd[2]);
        if (!e || !e.solid || e.portal) continue;
        (sd[0] === 'H' ? hEdges : vEdges).push({ o: sd[0], x: sd[1], y: sd[2] });
      }
    }

    var runs = groupRuns(hEdges, 'H').concat(groupRuns(vEdges, 'V'));
    if (!runs.length) return { door: null, light: null, spawn: null };
    runs.sort(function (a, b) { return b.length - a.length; });

    var result = { door: null, light: null, spawn: null };

    if (opts.door !== false) {
      var run = runs[0];
      var mid = run[Math.floor((run.length - 1) / 2)];
      store.setEdge(mid.o, mid.x, mid.y, { k: opts.doorKind || 'door' });
      result.door = mid;
    }

    // centre of mass, snapped to a cell that is actually in the room
    if (opts.light !== false) {
      var sx = 0, sy = 0;
      for (i = 0; i < cells.length; i++) { sx += cells[i].x; sy += cells[i].y; }
      var cx = Math.round(sx / cells.length), cy = Math.round(sy / cells.length);
      if (!inRoom[M.cellKey(cx, cy)]) { cx = cells[0].x; cy = cells[0].y; }
      store.addEntity({ kind: opts.lightKind || 'torch', x: cx, y: cy, rot: 0, props: {} });
      result.light = { x: cx, y: cy };
    }

    if (opts.spawn && result.door) {
      var d = result.door, inx, iny;
      // step from the door edge into the room
      if (d.o === 'H') {
        inx = d.x; iny = inRoom[M.cellKey(d.x, d.y)] ? d.y + 1 : d.y - 2;
      } else {
        iny = d.y; inx = inRoom[M.cellKey(d.x, d.y)] ? d.x + 1 : d.x - 2;
      }
      if (inRoom[M.cellKey(inx, iny)]) {
        store.addEntity({ kind: opts.spawn, x: inx, y: iny, rot: 0, props: {} });
        result.spawn = { x: inx, y: iny };
      }
    }
    return result;
  }

  /* Group edges into maximal straight runs. H edges run along x at a fixed y;
   * V edges run along y at a fixed x. */
  function groupRuns(edges, o) {
    if (!edges.length) return [];
    var byLine = Object.create(null);
    for (var i = 0; i < edges.length; i++) {
      var e = edges[i];
      var line = (o === 'H') ? e.y : e.x;
      (byLine[line] || (byLine[line] = [])).push(e);
    }
    var runs = [];
    for (var lk in byLine) {
      var list = byLine[lk];
      list.sort(function (a, b) { return (o === 'H') ? a.x - b.x : a.y - b.y; });
      var run = [list[0]];
      for (var j = 1; j < list.length; j++) {
        var prev = run[run.length - 1], cur = list[j];
        var contiguous = (o === 'H') ? (cur.x === prev.x + 1) : (cur.y === prev.y + 1);
        if (contiguous) run.push(cur);
        else { runs.push(run); run = [cur]; }
      }
      runs.push(run);
    }
    return runs;
  }

  // ------------------------------------------------------- generator
  /* Generate a whole floor: scattered non-overlapping rooms, joined in a
   * chain by routed corridors, with doors cut where corridors meet rooms.
   * Replaces the active floor's contents. */
  function generateFloor(store, cfg) {
    cfg = cfg || {};
    var seed = cfg.seed || randomSeed();
    var rng = makeRng(seed);
    var w = cfg.width || 48, h = cfg.height || 36;
    var want = cfg.rooms || (4 + Math.floor(rng() * 5));
    var minSize = cfg.minSize || 4, maxSize = cfg.maxSize || 11;
    var material = cfg.material;
    var corridorWidth = cfg.corridorWidth || 1;

    var rooms = [], attempts = 0;
    while (rooms.length < want && attempts < want * 40) {
      attempts++;
      var rw = minSize + Math.floor(rng() * (maxSize - minSize + 1));
      var rh = minSize + Math.floor(rng() * (maxSize - minSize + 1));
      var rx = 1 + Math.floor(rng() * Math.max(1, w - rw - 2));
      var ry = 1 + Math.floor(rng() * Math.max(1, h - rh - 2));
      var cand = { x0: rx, y0: ry, x1: rx + rw - 1, y1: ry + rh - 1 };
      // keep a 2-cell gap so corridors have somewhere to run
      var clash = false;
      for (var i = 0; i < rooms.length; i++) {
        var r = rooms[i];
        if (cand.x0 <= r.x1 + 2 && cand.x1 >= r.x0 - 2 &&
            cand.y0 <= r.y1 + 2 && cand.y1 >= r.y0 - 2) { clash = true; break; }
      }
      if (!clash) rooms.push(cand);
    }
    if (!rooms.length) return { seed: seed, rooms: 0, corridors: 0 };

    store.begin('Generate Layout');

    // wipe the active floor
    var floor = store.floor(), key;
    var oldCells = Object.keys(floor.cells);
    for (var oc = 0; oc < oldCells.length; oc++) {
      var pc = M.parseCellKey(oldCells[oc]);
      store.setCell(pc.x, pc.y, null);
    }
    var oldEdges = Object.keys(floor.edges);
    for (var oe = 0; oe < oldEdges.length; oe++) {
      var pe = M.parseEdgeKey(oldEdges[oe]);
      store.setEdge(pe.o, pe.x, pe.y, null);
    }
    while (floor.entities.length)
      store.removeEntityAt(floor.entities[0].x, floor.entities[0].y);

    // paint the rooms
    for (var ri = 0; ri < rooms.length; ri++) {
      var rm = rooms[ri];
      var cells = G.rect({ x: rm.x0, y: rm.y0 }, { x: rm.x1, y: rm.y1 });
      encloseAgainstExisting(store, cells);
      for (var ci = 0; ci < cells.length; ci++)
        store.setCell(cells[ci].x, cells[ci].y, { m: material });
      rm.cells = cells;
      rm.cx = Math.floor((rm.x0 + rm.x1) / 2);
      rm.cy = Math.floor((rm.y0 + rm.y1) / 2);
    }

    // join them in a chain, then add one or two extra links for loops
    var pairs = [];
    for (var pi = 1; pi < rooms.length; pi++) pairs.push([pi - 1, pi]);
    var extra = Math.floor(rng() * 2) + (rooms.length > 4 ? 1 : 0);
    for (var xi = 0; xi < extra; xi++) {
      var a = Math.floor(rng() * rooms.length), b = Math.floor(rng() * rooms.length);
      if (a !== b) pairs.push([a, b]);
    }

    var corridors = 0, unreachable = 0;
    for (var qi = 0; qi < pairs.length; qi++) {
      var A = rooms[pairs[qi][0]], B = rooms[pairs[qi][1]];

      /* Avoid the OTHER generated rooms, taken from the rectangles we placed
       * rather than from detectRooms. Corridors carved earlier are themselves
       * detected as rooms, and treating them as obstacles boxes later routes
       * in and leaves rooms sealed. Hallways are meant to cross and form
       * junctions, so only real rooms are off limits. */
      var avoid = Object.create(null);
      for (var ai = 0; ai < rooms.length; ai++) {
        if (rooms[ai] === A || rooms[ai] === B) continue;
        for (var ac = 0; ac < rooms[ai].cells.length; ac++)
          avoid[M.cellKey(rooms[ai].cells[ac].x, rooms[ai].cells[ac].y)] = 1;
      }

      var path = routeCorridor(store.floor(),
        { x: A.cx, y: A.cy }, { x: B.cx, y: B.cy }, { avoid: avoid });
      // Connectivity beats tidiness: if the polite route is blocked, take the
      // direct one rather than leaving a room with no way in.
      if (!path) path = routeCorridor(store.floor(),
        { x: A.cx, y: A.cy }, { x: B.cx, y: B.cy }, {});
      if (!path) { unreachable++; continue; }
      var res = carveRoute(store, path, material, corridorWidth, 'door');
      if (res.cells.length) corridors++;
    }

    store.commit();
    return { seed: seed, rooms: rooms.length, corridors: corridors,
             unreachable: unreachable, roomRects: rooms };
  }

  root.LVL = root.LVL || {};
  root.LVL.Generate = {
    makeRng: makeRng, randomSeed: randomSeed,
    routeCorridor: routeCorridor, carveRoute: carveRoute,
    roomCellsExcept: roomCellsExcept,
    smartFurnish: smartFurnish, groupRuns: groupRuns,
    generateFloor: generateFloor,
    encloseAgainstExisting: encloseAgainstExisting, clearInterior: clearInterior
  };
})(this);
