/* KwikTiles — editing tools.
 *
 * Every tool implements the same tiny contract:
 *   edgeMode?      operate on edges rather than cells (changes the hover cue)
 *   onDown/onMove/onUp(ctx)   ctx = { cell:{x,y}, edge:{o,x,y}, grid:{u,v}, ev }
 *   drawOverlay(c, renderer)  drag preview
 *   onKey(e)                  optional
 *
 * Shape tools compute their cells with LVL.Geom and preview with the SAME
 * call they commit with, so what you see under the cursor is exactly what you
 * get on release.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model, G = root.LVL.Geom, T = root.LVL.Themes;

  var Tools = {};

  function paintCells(app, cells, material) {
    var s = app.store;
    for (var i = 0; i < cells.length; i++) s.setCell(cells[i].x, cells[i].y, { m: material });
  }
  function eraseCells(app, cells) {
    var s = app.store;
    for (var i = 0; i < cells.length; i++) {
      s.setCell(cells[i].x, cells[i].y, null);
      s.removeEntityAt(cells[i].x, cells[i].y);
    }
  }
  function brushCells(cell, size) {
    var out = [], half = Math.floor((size - 1) / 2), extra = (size - 1) - half;
    for (var y = cell.y - half; y <= cell.y + extra; y++)
      for (var x = cell.x - half; x <= cell.x + extra; x++) out.push({ x: x, y: y });
    return out;
  }

  /* Wall a new shape off from floor that was already there.
   *
   * Without this, dragging a room against an existing one merges them into a
   * single open space — technically correct (floor meeting floor needs no
   * wall) but never what you meant. So shape tools stamp an explicit wall on
   * any perimeter edge where the new shape abuts PRE-EXISTING floor. Then you
   * cut a door through it, which is the whole point of drawing a room.
   *
   * Only edges against older floor are walled; edges inside the new shape stay
   * open, so the shape itself is one room. */
  function encloseShape(app, cells) {
    var s = app.store, f = s.floor();
    var inShape = Object.create(null), i;
    for (i = 0; i < cells.length; i++) inShape[M.cellKey(cells[i].x, cells[i].y)] = 1;
    for (i = 0; i < cells.length; i++) {
      var c = cells[i];
      var sides = [
        ['H', c.x, c.y,         c.x,     c.y - 1],
        ['H', c.x, c.y + 1,     c.x,     c.y + 1],
        ['V', c.x, c.y,         c.x - 1, c.y],
        ['V', c.x + 1, c.y,     c.x + 1, c.y]
      ];
      for (var k = 0; k < sides.length; k++) {
        var sd = sides[k], nx = sd[3], ny = sd[4];
        if (inShape[M.cellKey(nx, ny)]) continue;          // interior to the shape
        if (!M.isFloorCell(f, nx, ny)) continue;           // void: wall derives anyway
        s.setEdge(sd[0], sd[1], sd[2], { k: 'wall' });     // abuts an older room
      }
    }
  }

  // ------------------------------------------------------------ SELECT
  Tools.select = {
    id: 'select', label: 'Select', key: 'V', icon: 'cursor',
    hint: 'Drag a box to select. Drag inside a selection to move it. Del clears, Ctrl+D duplicates.',
    onDown: function (app, c) {
      var sel = app.selection;
      if (sel && c.cell.x >= sel.x && c.cell.x < sel.x + sel.w &&
                 c.cell.y >= sel.y && c.cell.y < sel.y + sel.h) {
        // begin moving the selected block
        this.moving = true;
        this.origin = { x: c.cell.x, y: c.cell.y };
        this.snapshot = captureRegion(app, sel);
        this.offset = { x: 0, y: 0 };
        app.store.begin('Move Selection');
        return;
      }
      this.moving = false;
      this.start = c.cell;
      app.selection = { x: c.cell.x, y: c.cell.y, w: 1, h: 1 };
    },
    onMove: function (app, c) {
      if (this.moving) {
        this.offset = { x: c.cell.x - this.origin.x, y: c.cell.y - this.origin.y };
        return;
      }
      if (!this.start) return;
      var r = G.norm(this.start, c.cell);
      app.selection = { x: r.x0, y: r.y0, w: r.x1 - r.x0 + 1, h: r.y1 - r.y0 + 1 };
    },
    onUp: function (app, c) {
      if (this.moving) {
        var d = this.offset;
        if (d.x || d.y) {
          clearRegion(app, app.selection);
          stampRegion(app, this.snapshot, d.x, d.y);
          app.selection = { x: app.selection.x + d.x, y: app.selection.y + d.y,
                            w: app.selection.w, h: app.selection.h };
        }
        app.store.commit();
        this.moving = false; this.snapshot = null;
        return;
      }
      this.start = null;
    },
    drawOverlay: function (ctx, rnd) {
      if (!this.moving || !this.snapshot || (!this.offset.x && !this.offset.y)) return;
      var app = rnd.app, s = rnd.view.scale;
      ctx.save(); ctx.globalAlpha = 0.5;
      var theme = T.get(app.store.level.theme);
      for (var i = 0; i < this.snapshot.cells.length; i++) {
        var cc = this.snapshot.cells[i];
        var p = rnd.toScreen(cc.x + this.offset.x, cc.y + this.offset.y);
        ctx.fillStyle = T.materialColor(theme.id, cc.m).color;
        ctx.fillRect(p.x, p.y, s, s);
      }
      ctx.restore();
    }
  };

  function captureRegion(app, sel) {
    var f = app.store.floor(), cells = [], edges = [], ents = [], x, y;
    for (y = sel.y; y < sel.y + sel.h; y++) {
      for (x = sel.x; x < sel.x + sel.w; x++) {
        var c = f.cells[M.cellKey(x, y)];
        if (c) cells.push({ x: x, y: y, m: c.m });
      }
    }
    // include edges on the selection's own boundary and interior
    for (y = sel.y; y <= sel.y + sel.h; y++) {
      for (x = sel.x; x <= sel.x + sel.w; x++) {
        var eh = f.edges[M.edgeKey('H', x, y)];
        if (eh && x < sel.x + sel.w) edges.push({ o: 'H', x: x, y: y, k: eh.k, props: eh.props });
        var ev = f.edges[M.edgeKey('V', x, y)];
        if (ev && y < sel.y + sel.h) edges.push({ o: 'V', x: x, y: y, k: ev.k, props: ev.props });
      }
    }
    for (var i = 0; i < f.entities.length; i++) {
      var e = f.entities[i];
      if (e.x >= sel.x && e.x < sel.x + sel.w && e.y >= sel.y && e.y < sel.y + sel.h)
        ents.push(JSON.parse(JSON.stringify(e)));
    }
    return { cells: cells, edges: edges, entities: ents };
  }

  function clearRegion(app, sel) {
    var s = app.store, x, y;
    for (y = sel.y; y < sel.y + sel.h; y++)
      for (x = sel.x; x < sel.x + sel.w; x++) {
        s.setCell(x, y, null);
        s.removeEntityAt(x, y);
      }
    for (y = sel.y; y <= sel.y + sel.h; y++)
      for (x = sel.x; x <= sel.x + sel.w; x++) {
        if (x < sel.x + sel.w) s.setEdge('H', x, y, null);
        if (y < sel.y + sel.h) s.setEdge('V', x, y, null);
      }
  }

  function stampRegion(app, snap, dx, dy) {
    var s = app.store, i;
    for (i = 0; i < snap.cells.length; i++)
      s.setCell(snap.cells[i].x + dx, snap.cells[i].y + dy, { m: snap.cells[i].m });
    for (i = 0; i < snap.edges.length; i++) {
      var e = snap.edges[i];
      s.setEdge(e.o, e.x + dx, e.y + dy, { k: e.k, props: e.props });
    }
    for (i = 0; i < snap.entities.length; i++) {
      var en = snap.entities[i];
      en = JSON.parse(JSON.stringify(en));
      en.id = M.uid('ent'); en.x += dx; en.y += dy;
      s.addEntity(en);
    }
  }
  Tools._captureRegion = captureRegion;
  Tools._clearRegion = clearRegion;
  Tools._stampRegion = stampRegion;

  // ------------------------------------------------------------- BRUSH
  Tools.brush = {
    id: 'brush', label: 'Paint', key: 'B', icon: 'brush',
    hint: 'Paint floor cells. [ and ] change brush size. Alt-click picks the material under the cursor.',
    onDown: function (app, c) {
      if (c.ev.altKey) { pickMaterial(app, c.cell); return; }
      app.store.begin('Paint');
      this.painting = true;
      this.last = c.cell;
      paintCells(app, brushCells(c.cell, app.brushSize), app.material);
    },
    onMove: function (app, c) {
      if (!this.painting) return;
      // interpolate so fast drags do not leave gaps
      var seg = this.last ? G.line(this.last, c.cell, 1) : [c.cell];
      for (var i = 0; i < seg.length; i++)
        paintCells(app, brushCells(seg[i], app.brushSize), app.material);
      this.last = c.cell;
    },
    onUp: function (app) { if (this.painting) { this.painting = false; this.last = null; app.store.commit(); } }
  };

  function pickMaterial(app, cell) {
    var c = app.store.floor().cells[M.cellKey(cell.x, cell.y)];
    if (c) { app.setMaterial(c.m); app.setStatus('Picked material: ' + c.m); }
  }

  // ------------------------------------------------------------ ERASER
  Tools.eraser = {
    id: 'eraser', label: 'Erase', key: 'E', icon: 'eraser',
    hint: 'Erase floor cells and anything standing on them.',
    onDown: function (app, c) {
      app.store.begin('Erase');
      this.painting = true; this.last = c.cell;
      eraseCells(app, brushCells(c.cell, app.brushSize));
    },
    onMove: function (app, c) {
      if (!this.painting) return;
      var seg = this.last ? G.line(this.last, c.cell, 1) : [c.cell];
      for (var i = 0; i < seg.length; i++) eraseCells(app, brushCells(seg[i], app.brushSize));
      this.last = c.cell;
    },
    onUp: function (app) { if (this.painting) { this.painting = false; this.last = null; app.store.commit(); } }
  };

  // ------------------------------------------------- SHAPE TOOL FACTORY
  function shapeTool(cfg) {
    return {
      id: cfg.id, label: cfg.label, key: cfg.key, icon: cfg.icon, hint: cfg.hint,
      onDown: function (app, c) { this.start = c.cell; this.cur = c.cell; },
      onMove: function (app, c) {
        if (!this.start) return;
        this.cur = c.cell;
        if (c.ev.shiftKey && cfg.constrain) this.cur = cfg.constrain(this.start, c.cell);
      },
      onUp: function (app, c) {
        if (!this.start) return;
        var cells = cfg.cells(this.start, this.cur, app);
        app.store.begin(cfg.label);
        if (app.eraseMode) eraseCells(app, cells);
        else {
          if (app.encloseRooms) encloseShape(app, cells);   // before painting: "existing" means older
          paintCells(app, cells, app.material);
          // Optional: drop in the door and light you were going to add anyway.
          if (app.smartFurnish && cfg.furnish !== false) {
            root.LVL.Generate.smartFurnish(app.store, cells, {
              doorKind: app.doorKind, lightKind: 'torch'
            });
          }
        }
        app.store.commit();
        app.setStatus(cfg.label + ': ' + cells.length + ' cells');
        this.start = null; this.cur = null;
      },
      drawOverlay: function (ctx, rnd) {
        if (!this.start || !this.cur) return;
        var app = rnd.app;
        var cells = cfg.cells(this.start, this.cur, app);
        var col = app.eraseMode ? '#e85f5f' : T.materialColor(app.store.level.theme, app.material).color;
        rnd.ghostCells(ctx, cells, col, app.eraseMode ? 0.35 : 0.55);
        // live dimensions readout — the thing you actually want while dragging
        var r = G.norm(this.start, this.cur);
        var p = rnd.toScreen(r.x0, r.y0);
        var txt = (r.x1 - r.x0 + 1) + ' × ' + (r.y1 - r.y0 + 1) + '  (' + cells.length + ')';
        ctx.save();
        ctx.font = '600 12px system-ui, sans-serif';
        var w = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(0,0,0,0.75)';
        ctx.fillRect(p.x, p.y - 20, w + 10, 18);
        ctx.fillStyle = '#e8eef5';
        ctx.textBaseline = 'top';
        ctx.fillText(txt, p.x + 5, p.y - 18);
        ctx.restore();
      }
    };
  }

  function squareConstrain(a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var n = Math.max(Math.abs(dx), Math.abs(dy));
    return { x: a.x + (dx < 0 ? -n : n), y: a.y + (dy < 0 ? -n : n) };
  }

  Tools.room = shapeTool({
    id: 'room', label: 'Room', key: 'R', icon: 'rect',
    hint: 'Drag a rectangular room. Walls appear automatically on its boundary. Shift = square.',
    cells: function (a, b) { return G.rect(a, b); },
    constrain: squareConstrain
  });

  Tools.roomOutline = shapeTool({
    id: 'roomOutline', label: 'Ring', key: 'T', icon: 'rectOutline',
    hint: 'Rectangular ring — a room with a hole, or a courtyard wall. Brush size sets thickness.',
    cells: function (a, b, app) { return G.rectOutline(a, b, app.brushSize); },
    constrain: squareConstrain
  });

  Tools.ellipse = shapeTool({
    id: 'ellipse', label: 'Round Room', key: 'O', icon: 'ellipse',
    hint: 'Drag an elliptical chamber. Shift = perfect circle.',
    cells: function (a, b) { return G.ellipse(a, b); },
    constrain: squareConstrain
  });

  Tools.ellipseOutline = shapeTool({
    id: 'ellipseOutline', label: 'Round Ring', key: 'I', icon: 'ellipseOutline',
    hint: 'Elliptical ring. Brush size sets thickness.',
    cells: function (a, b, app) { return G.ellipseOutline(a, b, app.brushSize); },
    constrain: squareConstrain
  });

  /* Corridor is the highest-traffic tool in dungeon work, so it gets its own
   * implementation: Tab flips which axis turns first, and Alt switches to
   * pathfound routing that steers around existing rooms and cuts its own
   * doors where it arrives. */
  Tools.corridor = {
    id: 'corridor', label: 'Corridor', key: 'C', icon: 'corridor',
    hint: 'Drag an L-shaped hallway. Hold Alt to auto-route around existing rooms and cut doors. Tab flips the elbow, Shift keeps it straight.',
    elbow: 'hv',
    onDown: function (app, c) { this.start = c.cell; this.cur = c.cell; this.auto = c.ev.altKey; },
    onMove: function (app, c) {
      if (!this.start) return;
      this.cur = c.cell;
      this.straight = c.ev.shiftKey;
      this.auto = c.ev.altKey;
    },
    onUp: function (app) {
      if (!this.start) return;
      var start = this.start, cur = this.cur, auto = this.auto;
      this.start = null; this.cur = null;

      if (auto && !app.eraseMode) {
        var Gen = root.LVL.Generate;
        var floor = app.store.floor();
        var avoid = Gen.roomCellsExcept(floor, M.cellKey(start.x, start.y),
                                        M.cellKey(cur.x, cur.y));
        var path = Gen.routeCorridor(floor, start, cur, { avoid: avoid });
        if (!path) { app.setStatus('No route found — try a different end point.'); return; }
        app.store.begin('Auto Corridor');
        var res = Gen.carveRoute(app.store, path, app.material, app.brushSize, app.doorKind);
        app.store.commit();
        app.setStatus('Routed ' + res.cells.length + ' cells, cut ' + res.doors + ' door(s)');
        return;
      }

      var cells = this.computeFrom(app, start, cur);
      app.store.begin('Corridor');
      if (app.eraseMode) eraseCells(app, cells);
      else {
        if (app.encloseRooms) encloseShape(app, cells);
        paintCells(app, cells, app.material);
      }
      app.store.commit();
      app.setStatus('Corridor: ' + cells.length + ' cells');
    },
    compute: function (app) { return this.computeFrom(app, this.start, this.cur); },
    computeFrom: function (app, start, cur) {
      var saveS = this.start, saveC = this.cur;
      this.start = start; this.cur = cur;
      var out = this._compute(app);
      this.start = saveS; this.cur = saveC;
      return out;
    },
    _compute: function (app) {
      if (!this.start || !this.cur) return [];
      if (this.straight) {
        // lock to whichever axis the drag favours
        var dx = Math.abs(this.cur.x - this.start.x), dy = Math.abs(this.cur.y - this.start.y);
        var end = dx >= dy ? { x: this.cur.x, y: this.start.y } : { x: this.start.x, y: this.cur.y };
        return G.line(this.start, end, app.brushSize);
      }
      return G.corridor(this.start, this.cur, app.brushSize, this.elbow);
    },
    onKey: function (app, e) {
      if (e.key === 'Tab' && this.start) {
        this.elbow = this.elbow === 'hv' ? 'vh' : 'hv';
        e.preventDefault();
        return true;
      }
      return false;
    },
    drawOverlay: function (ctx, rnd) {
      if (!this.start || !this.cur) return;
      var app = rnd.app;
      var col = app.eraseMode ? '#e85f5f'
              : T.materialColor(app.store.level.theme, app.material).color;

      if (this.auto && !app.eraseMode) {
        // Re-routing every frame would be wasteful, so cache on the endpoints.
        var key = this.start.x + ',' + this.start.y + '>' + this.cur.x + ',' + this.cur.y;
        if (this._routeKey !== key) {
          this._routeKey = key;
          var Gen = root.LVL.Generate, floor = app.store.floor();
          var avoid = Gen.roomCellsExcept(floor, M.cellKey(this.start.x, this.start.y),
                                          M.cellKey(this.cur.x, this.cur.y));
          this._route = Gen.routeCorridor(floor, this.start, this.cur, { avoid: avoid });
        }
        if (!this._route) {
          ctx.save();
          ctx.fillStyle = '#e85f5f';
          ctx.font = '600 12px system-ui, sans-serif';
          var p = rnd.toScreen(this.cur.x, this.cur.y);
          ctx.fillText('no route', p.x + 6, p.y - 6);
          ctx.restore();
          return;
        }
        var w = Math.max(1, app.brushSize), half = Math.floor((w - 1) / 2);
        var wide = [];
        for (var i = 0; i < this._route.length; i++)
          for (var y = this._route[i].y - half; y <= this._route[i].y + (w - 1 - half); y++)
            for (var x = this._route[i].x - half; x <= this._route[i].x + (w - 1 - half); x++)
              wide.push({ x: x, y: y });
        rnd.ghostCells(ctx, wide, col, 0.55);
        // trace the spine so the chosen route is legible
        ctx.save();
        ctx.strokeStyle = '#4fd0e8'; ctx.lineWidth = 2; ctx.globalAlpha = 0.85;
        ctx.beginPath();
        for (var j = 0; j < this._route.length; j++) {
          var q = rnd.toScreen(this._route[j].x + 0.5, this._route[j].y + 0.5);
          if (j === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
        }
        ctx.stroke(); ctx.restore();
        return;
      }
      rnd.ghostCells(ctx, this.compute(app), col, 0.55);
    }
  };

  /* Freeform polygon: click to drop vertices, Enter or double-click to close,
   * Backspace removes the last one, Esc abandons. */
  Tools.polygon = {
    id: 'polygon', label: 'Polygon', key: 'G', icon: 'polygon',
    hint: 'Click to place corners, Enter or double-click to fill, Backspace undoes a corner, Esc cancels.',
    pts: [],
    onDown: function (app, c) {
      if (c.ev.detail === 2 && this.pts.length >= 3) { this.finish(app); return; }
      this.pts.push({ x: c.cell.x, y: c.cell.y });
      app.setStatus('Polygon: ' + this.pts.length + ' corners — Enter to fill');
    },
    onMove: function (app, c) { this.preview = c.cell; },
    onUp: function () {},
    finish: function (app) {
      if (this.pts.length < 3) { this.pts = []; return; }
      var cells = G.polygon(this.pts);
      app.store.begin('Polygon');
      if (app.eraseMode) eraseCells(app, cells);
      else {
        if (app.encloseRooms) encloseShape(app, cells);
        paintCells(app, cells, app.material);
      }
      app.store.commit();
      app.setStatus('Polygon: ' + cells.length + ' cells');
      this.pts = [];
    },
    onKey: function (app, e) {
      if (e.key === 'Enter') { this.finish(app); return true; }
      if (e.key === 'Backspace') { this.pts.pop(); return true; }
      if (e.key === 'Escape') { this.pts = []; app.setStatus('Polygon cancelled'); return true; }
      return false;
    },
    onDeactivate: function () { this.pts = []; },
    drawOverlay: function (ctx, rnd) {
      if (!this.pts.length) return;
      var app = rnd.app;
      var live = this.pts.slice();
      if (this.preview) live.push(this.preview);
      if (live.length >= 3) {
        var cells = G.polygon(live);
        rnd.ghostCells(ctx, cells, T.materialColor(app.store.level.theme, app.material).color, 0.4);
      }
      ctx.save();
      ctx.strokeStyle = '#4fd0e8'; ctx.lineWidth = 2;
      ctx.beginPath();
      for (var i = 0; i < live.length; i++) {
        var p = rnd.toScreen(live[i].x + 0.5, live[i].y + 0.5);
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath(); ctx.stroke();
      ctx.fillStyle = '#4fd0e8';
      for (var j = 0; j < this.pts.length; j++) {
        var q = rnd.toScreen(this.pts[j].x + 0.5, this.pts[j].y + 0.5);
        ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
  };

  // -------------------------------------------------------------- FILL
  Tools.fill = {
    id: 'fill', label: 'Fill', key: 'F', icon: 'fill',
    hint: 'Flood-fill a connected area with the active material. Ignores walls; use it to re-material a region.',
    onDown: function (app, c) {
      var f = app.store.floor();
      var cells = G.floodFill(f, c.cell.x, c.cell.y);
      if (!cells.length) return;
      // filling empty space is almost always a mis-click — cap it hard
      if (!M.isFloorCell(f, c.cell.x, c.cell.y)) {
        app.setStatus('Fill needs an existing floor cell to start from.');
        return;
      }
      app.store.begin('Fill');
      paintCells(app, cells, app.material);
      app.store.commit();
      app.setStatus('Filled ' + cells.length + ' cells');
    },
    onMove: function () {}, onUp: function () {}
  };

  // ------------------------------------------------------------- WALLS
  Tools.wall = {
    id: 'wall', label: 'Wall', key: 'W', icon: 'wall', edgeMode: true,
    hint: 'Click an edge to add an interior wall. Alt-click knocks a wall out. Drag to paint a run.',
    onDown: function (app, c) {
      app.store.begin('Wall');
      this.painting = true;
      this.mode = c.ev.altKey ? 'open' : 'wall';
      this.apply(app, c);
    },
    onMove: function (app, c) { if (this.painting) this.apply(app, c); },
    onUp: function (app) { if (this.painting) { this.painting = false; app.store.commit(); } },
    apply: function (app, c) {
      if (!c.edge) return;
      var e = c.edge, f = app.store.floor();
      var cur = M.resolveEdge(f, e.o, e.x, e.y);
      if (this.mode === 'open') {
        // Only stamp an explicit 'open' where a wall would otherwise be derived;
        // otherwise just drop the override and let derivation take over again.
        var n = M.edgeNeighbors(e.o, e.x, e.y);
        var boundary = M.isFloorCell(f, n[0].x, n[0].y) !== M.isFloorCell(f, n[1].x, n[1].y);
        app.store.setEdge(e.o, e.x, e.y, boundary ? { k: 'open' } : null);
      } else {
        if (cur && cur.kind === 'wall' && cur.derived) app.store.setEdge(e.o, e.x, e.y, null);
        else app.store.setEdge(e.o, e.x, e.y, { k: 'wall' });
      }
    }
  };

  // -------------------------------------------------------------- DOOR
  Tools.door = {
    id: 'door', label: 'Door', key: 'D', icon: 'door', edgeMode: true,
    hint: 'Click a wall edge to cut in the selected opening. Alt-click removes it. Pick the type on the right.',
    onDown: function (app, c) {
      if (!c.edge) return;
      var e = c.edge, f = app.store.floor();
      if (c.ev.altKey) {
        app.store.setEdge(e.o, e.x, e.y, null);
        app.setStatus('Opening removed');
        return;
      }
      var n = M.edgeNeighbors(e.o, e.x, e.y);
      var aF = M.isFloorCell(f, n[0].x, n[0].y), bF = M.isFloorCell(f, n[1].x, n[1].y);
      if (!aF && !bF) { app.setStatus('That edge has no floor on either side.'); return; }
      app.store.setEdge(e.o, e.x, e.y, { k: app.doorKind });
      var kd = M.EDGE_KINDS[app.doorKind];
      app.setStatus((aF && bF)
        ? kd.label + ' placed between two rooms'
        : kd.label + ' placed on an exterior wall');
    },
    onMove: function () {}, onUp: function () {}
  };

  // ------------------------------------------------------------ ENTITY
  Tools.entity = {
    id: 'entity', label: 'Place', key: 'P', icon: 'entity',
    hint: 'Stamp the selected object. Alt-click removes. Shift-click opens its properties.',
    onDown: function (app, c) {
      if (c.ev.altKey) {
        if (app.store.removeEntityAt(c.cell.x, c.cell.y)) app.setStatus('Removed');
        return;
      }
      var existing = M.entityAt(app.store.floor(), c.cell.x, c.cell.y);
      if (c.ev.shiftKey && existing) { app.openEntityInspector(existing); return; }
      var kind = app.entityKind;
      var ent = { kind: kind, x: c.cell.x, y: c.cell.y, rot: app.entityRot || 0, props: {} };
      var def = M.ENTITY_KINDS[kind];
      // Stairs are useless unlinked, so offer the link straight away.
      if (def && def.cat === 'traversal' && kind !== 'pit') {
        var auto = app.autoLinkFloor(kind);
        if (auto) ent.link = auto;
      }
      app.store.addEntity(ent);
      app.setStatus((def ? def.label : kind) + ' placed at ' + c.cell.x + ',' + c.cell.y);
      if (def && def.cat === 'traversal' && kind !== 'pit' && !ent.link)
        app.setStatus((def.label) + ' placed — link it to a floor in the inspector');
    },
    onMove: function () {}, onUp: function () {}
  };

  // ------------------------------------------------------------ REGION
  Tools.region = {
    id: 'region', label: 'Tag Room', key: 'N', icon: 'region',
    hint: 'Drag a box over a room to name and tag it. The name and tags travel through to the export.',
    onDown: function (app, c) { this.start = c.cell; this.cur = c.cell; },
    onMove: function (app, c) { if (this.start) this.cur = c.cell; },
    onUp: function (app) {
      if (!this.start) return;
      var r = G.norm(this.start, this.cur);
      var rect = { x: r.x0, y: r.y0, w: r.x1 - r.x0 + 1, h: r.y1 - r.y0 + 1 };
      this.start = null; this.cur = null;
      app.promptRegion(rect);
    },
    drawOverlay: function (ctx, rnd) {
      if (!this.start || !this.cur) return;
      var r = G.norm(this.start, this.cur);
      var a = rnd.toScreen(r.x0, r.y0), b = rnd.toScreen(r.x1 + 1, r.y1 + 1);
      ctx.save();
      ctx.strokeStyle = '#d8b45f'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.fillStyle = 'rgba(216,180,95,0.12)';
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.restore();
    }
  };

  // -------------------------------------------------------------- STAMP
  Tools.stamp = {
    id: 'stamp', label: 'Stamp', key: 'S', icon: 'stamp',
    hint: 'Drop a saved prefab. Pick one on the right, R rotates it. Make new ones with Edit > Save Selection as Stamp.',
    onDown: function (app, c) {
      var st = app.activeStamp && root.LVL.Stamps.get(app.activeStamp);
      if (!st) { app.setStatus('No stamp selected — save a selection as a stamp first.'); return; }
      if (app.stampRot) for (var r = 0; r < app.stampRot / 90; r++) st = root.LVL.Stamps.rotate(st);
      // centre the stamp on the cursor: you aim at the middle, not a corner
      var ox = c.cell.x - Math.floor(st.w / 2), oy = c.cell.y - Math.floor(st.h / 2);
      var n = root.LVL.Stamps.place(app, st, ox, oy, { enclose: app.encloseRooms });
      app.setStatus(st.name + ': ' + n + ' cells placed');
    },
    onMove: function () {}, onUp: function () {},
    onKey: function (app, e) {
      if (e.key === 'r' || e.key === 'R') {
        app.stampRot = ((app.stampRot || 0) + 90) % 360;
        app.setStatus('Stamp rotation ' + app.stampRot + '°');
        return true;
      }
      return false;
    },
    drawOverlay: function (ctx, rnd) {
      var app = rnd.app;
      if (!app.hover) return;
      var st = app.activeStamp && root.LVL.Stamps.get(app.activeStamp);
      if (!st) return;
      if (app.stampRot) for (var r = 0; r < app.stampRot / 90; r++) st = root.LVL.Stamps.rotate(st);
      var ox = app.hover.x - Math.floor(st.w / 2), oy = app.hover.y - Math.floor(st.h / 2);
      var s = rnd.view.scale;
      ctx.save();
      ctx.globalAlpha = 0.55;
      for (var i = 0; i < st.cells.length; i++) {
        var c = st.cells[i];
        var p = rnd.toScreen(c.x + ox, c.y + oy);
        ctx.fillStyle = T.materialColor(st.theme, c.m).color;
        ctx.fillRect(p.x, p.y, s, s);
      }
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = '#4fd0e8'; ctx.lineWidth = 1.5;
      var a = rnd.toScreen(ox, oy);
      ctx.strokeRect(a.x + 0.5, a.y + 0.5, st.w * s, st.h * s);
      ctx.restore();
    }
  };

  // -------------------------------------------------------- EYEDROPPER
  Tools.picker = {
    id: 'picker', label: 'Pick', key: 'K', icon: 'picker',
    hint: 'Click a cell to make its material active.',
    onDown: function (app, c) { pickMaterial(app, c.cell); },
    onMove: function () {}, onUp: function () {}
  };

  // --------------------------------------------------------- PAN
  Tools.pan = {
    id: 'pan', label: 'Pan', key: 'P', icon: 'pan',
    hint: 'Pan — drag to move canvas view.',
    onDown: function (app, c) {
      app.panning = true;
      app.panStart = { x: c.ev.clientX, y: c.ev.clientY, vx: app.renderer.view.x, vy: app.renderer.view.y };
    },
    onMove: function () {}, onUp: function () { app.panning = false; }
  };

  // --------------------------------------------------- TERRAIN & AUTOCORR
  Tools.raise_terrain = {
    id: 'raise_terrain', label: 'Raise Terrain', key: '', icon: 'raise_terrain',
    hint: 'Raise Terrain — click a tile to raise its elevation.',
    onDown: function (app, c) {
      var f = app.store.floor();
      var cell = f.cells[M.cellKey(c.cell.x, c.cell.y)];
      if (cell) {
        app.store.begin('Raise Terrain');
        cell.elev = (cell.elev || 0) + 10;
        app.store.commit();
        app.setStatus('Raised elevation at ' + c.cell.x + ',' + c.cell.y);
      }
    },
    onMove: function () {}, onUp: function () {}
  };

  Tools.lower_terrain = {
    id: 'lower_terrain', label: 'Lower Terrain', key: '', icon: 'lower_terrain',
    hint: 'Lower Terrain — click a tile to lower its elevation.',
    onDown: function (app, c) {
      var f = app.store.floor();
      var cell = f.cells[M.cellKey(c.cell.x, c.cell.y)];
      if (cell) {
        app.store.begin('Lower Terrain');
        cell.elev = Math.max(0, (cell.elev || 0) - 10);
        app.store.commit();
        app.setStatus('Lowered elevation at ' + c.cell.x + ',' + c.cell.y);
      }
    },
    onMove: function () {}, onUp: function () {}
  };

  Tools.autocorridor = {
    id: 'autocorridor', label: 'Auto-Corr', key: '0', icon: 'autocorridor',
    hint: 'Auto-Corr — click two points to route a corridor around obstacles.',
    onDown: function (app, c) {
      if (!this.anchor) {
        this.anchor = c.cell;
        app.setStatus('Auto-Corr: first point set at ' + c.cell.x + ',' + c.cell.y + '. Click destination.');
      } else {
        var start = this.anchor, end = c.cell;
        this.anchor = null;
        var cells = G.corridorCells(start, end, app.brushSize);
        app.store.begin('Auto-Corr');
        paintCells(app, cells, app.material);
        if (app.encloseRooms) encloseShape(app, cells);
        app.store.commit();
        app.setStatus('Auto-Corr: corridor created');
      }
    },
    onMove: function () {}, onUp: function () {}
  };

  // Tool aliases matching HermesLvl naming conventions
  Tools.pencil = Tools.brush;
  Tools.rect_room = Tools.room;
  Tools.ellipse_room = Tools.ellipse;
  Tools.line = Tools.wall;
  Tools.object = Tools.entity;
  Tools.note = Tools.region;

  var ORDER = ['select', 'room', 'ellipse', 'corridor', 'wall', 'fill', 'brush', 'eraser',
               'raise_terrain', 'lower_terrain', 'entity', 'region', 'autocorridor', 'stamp', 'pan',
               'roomOutline', 'ellipseOutline', 'polygon', 'door', 'picker'];

  root.LVL = root.LVL || {};
  root.LVL.Tools = Tools;
  root.LVL.ToolOrder = ORDER;
})(this);

