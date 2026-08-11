/* KwikTiles — reusable prefab stamps.
 *
 * Capture any selection — cells, walls, doors and the objects standing on them
 * — as a named stamp, then drop copies of it anywhere, on any floor, in any
 * level. This is how a guard post, a stair well or a boss arena you have
 * already tuned stops being something you redraw.
 *
 * Stamps live in localStorage so they follow you between levels rather than
 * being trapped in one project file, and they carry their own theme so a
 * castle stamp dropped into a cave still tells you what it was built from.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model;
  var KEY = 'kwiktiles.stamps.v1';
  var LEGACY_KEY = 'lclaudelvl.stamps.v1';   // pre-rename

  function loadAll() {
    try {
      var raw = root.localStorage.getItem(KEY);
      // A stamp library built before the rename is still yours — move it over
      // once rather than stranding it under the old key.
      if (!raw) {
        var legacy = root.localStorage.getItem(LEGACY_KEY);
        if (legacy) {
          root.localStorage.setItem(KEY, legacy);
          root.localStorage.removeItem(LEGACY_KEY);
          raw = legacy;
        }
      }
      var list = raw ? JSON.parse(raw) : null;
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function persist(list) {
    try {
      root.localStorage.setItem(KEY, JSON.stringify(list));
      return true;
    } catch (e) { return false; }   // quota — caller reports it
  }

  /* Capture a selection rectangle into a stamp.
   * Coordinates are stored relative to the selection's top-left so a stamp can
   * be placed anywhere without any re-basing at paste time. */
  function capture(app, sel, name) {
    var snap = root.LVL.Tools._captureRegion(app, sel);
    if (!snap.cells.length && !snap.entities.length) return null;

    var stamp = {
      id: M.uid('stamp'),
      name: name || 'Stamp',
      theme: app.store.level.theme,
      w: sel.w, h: sel.h,
      created: new Date().toISOString(),
      cells: snap.cells.map(function (c) {
        return { x: c.x - sel.x, y: c.y - sel.y, m: c.m };
      }),
      edges: snap.edges.map(function (e) {
        return { o: e.o, x: e.x - sel.x, y: e.y - sel.y, k: e.k, props: e.props };
      }),
      entities: snap.entities.map(function (e) {
        var out = {
          kind: e.kind, x: e.x - sel.x, y: e.y - sel.y,
          rot: e.rot || 0, props: e.props || {}
        };
        if (e.name) out.name = e.name;
        // A stair's floor link is meaningless once the stamp moves to another
        // level, so it is deliberately dropped rather than left dangling.
        return out;
      })
    };
    var list = loadAll();
    list.unshift(stamp);
    if (list.length > 60) list.length = 60;
    return persist(list) ? stamp : null;
  }

  /* Paste a stamp with its top-left at (ox, oy) on the active floor. */
  function place(app, stamp, ox, oy, opts) {
    opts = opts || {};
    var store = app.store, i;
    store.begin('Place ' + stamp.name);

    // Wall the stamp off from anything already there, same rule as the Room
    // tool, so dropping a prefab next to a room does not merge the two.
    if (opts.enclose !== false && root.LVL.Generate) {
      var abs = stamp.cells.map(function (c) {
        return { x: c.x + ox, y: c.y + oy };
      });
      root.LVL.Generate.encloseAgainstExisting(store, abs);
    }

    for (i = 0; i < stamp.cells.length; i++) {
      var c = stamp.cells[i];
      store.setCell(c.x + ox, c.y + oy, { m: c.m });
    }
    for (i = 0; i < stamp.edges.length; i++) {
      var e = stamp.edges[i];
      store.setEdge(e.o, e.x + ox, e.y + oy, { k: e.k, props: e.props });
    }
    for (i = 0; i < stamp.entities.length; i++) {
      var en = stamp.entities[i];
      store.addEntity({
        kind: en.kind, x: en.x + ox, y: en.y + oy,
        rot: en.rot || 0, props: JSON.parse(JSON.stringify(en.props || {})),
        name: en.name
      });
    }
    store.commit();
    return stamp.cells.length;
  }

  function remove(id) {
    var list = loadAll().filter(function (s) { return s.id !== id; });
    return persist(list);
  }

  function get(id) {
    var list = loadAll();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /* Rotate a stamp 90 degrees clockwise. Cells and entities map
   * (x, y) -> (h-1-y, x); edges need care because an H edge becomes a V edge
   * and the reference corner changes with it. */
  function rotate(stamp) {
    var h = stamp.h;
    var out = {
      id: M.uid('stamp'), name: stamp.name, theme: stamp.theme,
      w: stamp.h, h: stamp.w, created: stamp.created,
      cells: stamp.cells.map(function (c) {
        return { x: h - 1 - c.y, y: c.x, m: c.m };
      }),
      entities: stamp.entities.map(function (e) {
        var r = JSON.parse(JSON.stringify(e));
        r.x = h - 1 - e.y; r.y = e.x;
        r.rot = ((e.rot || 0) + 90) % 360;
        return r;
      }),
      edges: stamp.edges.map(function (e) {
        // H(x,y) is the top of cell (x,y); after a clockwise turn that cell is
        // at (h-1-y, x) and its top edge has become its left edge.
        if (e.o === 'H') return { o: 'V', x: h - e.y, y: e.x, k: e.k, props: e.props };
        // V(x,y) is the left of cell (x,y); it becomes that cell's top edge.
        return { o: 'H', x: h - 1 - e.y, y: e.x, k: e.k, props: e.props };
      })
    };
    return out;
  }

  root.LVL = root.LVL || {};
  root.LVL.Stamps = {
    loadAll: loadAll, capture: capture, place: place,
    remove: remove, get: get, rotate: rotate
  };
})(this);
