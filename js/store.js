/* KwikTiles — document store + undo/redo.
 *
 * Every mutation goes through a transaction:
 *
 *     store.begin('Paint');
 *     store.setCell(x, y, {m:'floor_stone'});
 *     store.commit();
 *
 * The transaction records only the BEFORE value of each key it touches, so a
 * 5000-cell rectangle fill costs one small delta rather than a full snapshot
 * of the level. Undo replays the deltas backwards. A commit with no actual
 * change is discarded, so dragging a brush over already-painted cells does not
 * spam the undo stack with no-ops.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model;

  function Store(level) {
    this.level = level || M.makeLevel();
    this.undoStack = [];
    this.redoStack = [];
    this.limit = 200;
    this.tx = null;
    this.listeners = [];
    this.dirty = false;
  }

  Store.prototype.on = function (fn) { this.listeners.push(fn); };
  Store.prototype.emit = function (what) {
    this.dirty = true;
    for (var i = 0; i < this.listeners.length; i++) this.listeners[i](what, this);
  };

  Store.prototype.floor = function (i) {
    return this.level.floors[i == null ? this.level.activeFloor : i];
  };
  Store.prototype.floorById = function (id) {
    for (var i = 0; i < this.level.floors.length; i++)
      if (this.level.floors[i].id === id) return this.level.floors[i];
    return null;
  };

  // ------------------------------------------------------ transactions
  Store.prototype.begin = function (label, floorIdx) {
    if (this.tx) this.commit();  // defensive: never nest
    this.tx = {
      label: label || 'Edit',
      floorIdx: floorIdx == null ? this.level.activeFloor : floorIdx,
      cells: {},        // key -> before (undefined marks "did not exist")
      edges: {},
      entities: null,   // whole-array before-snapshot, taken lazily
      regions: null,
      meta: null,
      touched: false
    };
    return this.tx;
  };

  Store.prototype.abort = function () {
    if (this.tx) { this.rollback(this.tx); this.tx = null; }
  };

  Store.prototype.commit = function () {
    var tx = this.tx;
    this.tx = null;
    if (!tx || !tx.touched) return false;
    this.undoStack.push(tx);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.level.modified = new Date().toISOString();
    this.emit('edit');
    return true;
  };

  function ensureTx(store, label) {
    if (!store.tx) { store.begin(label); store._auto = true; }
    return store.tx;
  }
  function autoCommit(store) {
    if (store._auto) { store._auto = false; store.commit(); }
  }

  // ---------------------------------------------------------- mutators
  Store.prototype.setCell = function (x, y, val) {
    var tx = ensureTx(this, 'Paint'), f = this.level.floors[tx.floorIdx];
    var k = M.cellKey(x, y), cur = f.cells[k];
    // no-op guard: same material means nothing to record
    if (!val && !cur) return false;
    if (val && cur && cur.m === val.m) return false;
    if (!(k in tx.cells)) tx.cells[k] = cur ? { m: cur.m } : undefined;
    if (val) f.cells[k] = { m: val.m }; else delete f.cells[k];
    tx.touched = true;
    autoCommit(this);
    return true;
  };

  Store.prototype.setEdge = function (o, x, y, val) {
    var tx = ensureTx(this, 'Edge'), f = this.level.floors[tx.floorIdx];
    var k = M.edgeKey(o, x, y), cur = f.edges[k];
    if (!val && !cur) return false;
    if (val && cur && cur.k === val.k && JSON.stringify(cur.props || null) === JSON.stringify(val.props || null)) return false;
    if (!(k in tx.edges)) tx.edges[k] = cur ? JSON.parse(JSON.stringify(cur)) : undefined;
    if (val) f.edges[k] = { k: val.k, props: val.props || undefined }; else delete f.edges[k];
    tx.touched = true;
    autoCommit(this);
    return true;
  };

  function snapEntities(tx, f) {
    if (tx.entities === null) tx.entities = JSON.parse(JSON.stringify(f.entities));
  }
  function snapRegions(tx, f) {
    if (tx.regions === null) tx.regions = JSON.parse(JSON.stringify(f.regions));
  }

  Store.prototype.addEntity = function (ent) {
    var tx = ensureTx(this, 'Place'), f = this.level.floors[tx.floorIdx];
    snapEntities(tx, f);
    // one entity per cell keeps placement predictable and export unambiguous
    for (var i = f.entities.length - 1; i >= 0; i--)
      if (f.entities[i].x === ent.x && f.entities[i].y === ent.y) f.entities.splice(i, 1);
    ent.id = ent.id || M.uid('ent');
    f.entities.push(ent);
    tx.touched = true;
    autoCommit(this);
    return ent;
  };

  Store.prototype.removeEntityAt = function (x, y) {
    var tx = ensureTx(this, 'Erase'), f = this.level.floors[tx.floorIdx], hit = false;
    for (var i = f.entities.length - 1; i >= 0; i--) {
      if (f.entities[i].x === x && f.entities[i].y === y) {
        if (!hit) snapEntities(tx, f);
        f.entities.splice(i, 1); hit = true;
      }
    }
    if (hit) { tx.touched = true; }
    autoCommit(this);
    return hit;
  };

  Store.prototype.updateEntity = function (id, patch) {
    var tx = ensureTx(this, 'Edit Entity'), f = this.level.floors[tx.floorIdx];
    for (var i = 0; i < f.entities.length; i++) {
      if (f.entities[i].id === id) {
        snapEntities(tx, f);
        for (var k in patch) f.entities[i][k] = patch[k];
        tx.touched = true; autoCommit(this); return f.entities[i];
      }
    }
    autoCommit(this);
    return null;
  };

  Store.prototype.addRegion = function (r) {
    var tx = ensureTx(this, 'Add Room'), f = this.level.floors[tx.floorIdx];
    snapRegions(tx, f);
    r.id = r.id || M.uid('rgn');
    f.regions.push(r);
    tx.touched = true; autoCommit(this);
    return r;
  };
  Store.prototype.updateRegion = function (id, patch) {
    var tx = ensureTx(this, 'Edit Room'), f = this.level.floors[tx.floorIdx];
    for (var i = 0; i < f.regions.length; i++) {
      if (f.regions[i].id === id) {
        snapRegions(tx, f);
        for (var k in patch) f.regions[i][k] = patch[k];
        tx.touched = true; autoCommit(this); return f.regions[i];
      }
    }
    autoCommit(this); return null;
  };
  Store.prototype.removeRegion = function (id) {
    var tx = ensureTx(this, 'Delete Room'), f = this.level.floors[tx.floorIdx];
    for (var i = 0; i < f.regions.length; i++) {
      if (f.regions[i].id === id) {
        snapRegions(tx, f); f.regions.splice(i, 1);
        tx.touched = true; autoCommit(this); return true;
      }
    }
    autoCommit(this); return false;
  };

  /* Structural changes (add/remove/reorder floors, rename the level, change
   * cell size) are rarer and interact with everything, so they snapshot the
   * level shell rather than trying to delta it. */
  Store.prototype.mutateMeta = function (label, fn) {
    var tx = this.begin(label);
    tx.meta = JSON.parse(JSON.stringify({
      floors: this.level.floors, activeFloor: this.level.activeFloor,
      name: this.level.name, theme: this.level.theme,
      grid: this.level.grid, wallHeight: this.level.wallHeight, notes: this.level.notes
    }));
    tx.touched = true;
    fn(this.level);
    this.commit();
  };

  // ------------------------------------------------------ undo / redo
  function applyInverse(store, tx) {
    var f = store.level.floors[tx.floorIdx];
    var redo = {
      label: tx.label, floorIdx: tx.floorIdx,
      cells: {}, edges: {}, entities: null, regions: null, meta: null, touched: true
    };
    if (tx.meta) {
      redo.meta = JSON.parse(JSON.stringify({
        floors: store.level.floors, activeFloor: store.level.activeFloor,
        name: store.level.name, theme: store.level.theme,
        grid: store.level.grid, wallHeight: store.level.wallHeight, notes: store.level.notes
      }));
      var m = tx.meta;
      store.level.floors = m.floors; store.level.activeFloor = m.activeFloor;
      store.level.name = m.name; store.level.theme = m.theme;
      store.level.grid = m.grid; store.level.wallHeight = m.wallHeight;
      store.level.notes = m.notes;
      return redo;
    }
    var k;
    for (k in tx.cells) {
      redo.cells[k] = f.cells[k] ? { m: f.cells[k].m } : undefined;
      if (tx.cells[k] === undefined) delete f.cells[k]; else f.cells[k] = tx.cells[k];
    }
    for (k in tx.edges) {
      redo.edges[k] = f.edges[k] ? JSON.parse(JSON.stringify(f.edges[k])) : undefined;
      if (tx.edges[k] === undefined) delete f.edges[k]; else f.edges[k] = tx.edges[k];
    }
    if (tx.entities !== null) { redo.entities = f.entities; f.entities = tx.entities; }
    if (tx.regions !== null)  { redo.regions  = f.regions;  f.regions  = tx.regions; }
    return redo;
  }

  Store.prototype.undo = function () {
    if (this.tx) this.commit();
    var tx = this.undoStack.pop();
    if (!tx) return false;
    this.redoStack.push(applyInverse(this, tx));
    if (this.level.activeFloor >= this.level.floors.length) this.level.activeFloor = 0;
    this.emit('undo');
    return true;
  };

  Store.prototype.redo = function () {
    var tx = this.redoStack.pop();
    if (!tx) return false;
    this.undoStack.push(applyInverse(this, tx));
    if (this.level.activeFloor >= this.level.floors.length) this.level.activeFloor = 0;
    this.emit('redo');
    return true;
  };

  Store.prototype.canUndo = function () { return this.undoStack.length > 0; };
  Store.prototype.canRedo = function () { return this.redoStack.length > 0; };
  Store.prototype.undoLabel = function () {
    return this.undoStack.length ? this.undoStack[this.undoStack.length - 1].label : '';
  };

  Store.prototype.load = function (level) {
    this.level = level;
    this.undoStack.length = 0; this.redoStack.length = 0;
    this.tx = null; this.dirty = false;
    this.emit('load');
  };

  root.LVL = root.LVL || {};
  root.LVL.Store = Store;
})(this);
