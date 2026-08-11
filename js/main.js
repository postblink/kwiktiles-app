/* KwikTiles — application wiring.
 * Owns the app singleton, input handling, menus and the file actions.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model, T = root.LVL.Themes, UI = root.LVL.UI,
      IO = root.LVL.IO, EX = root.LVL.Export, G = root.LVL.Geom;
  var $ = UI.$;

  var app = {
    store: null,
    renderer: null,
    toolId: 'room',
    tool: null,
    material: 'floor_flagstone',
    doorKind: 'door',
    entityKind: 'stairs_up',
    entityRot: 0,
    brushSize: 1,
    eraseMode: false,
    /* Set while the eraser end of a stylus is the thing touching the tablet. Separate from
     * eraseMode so the user's own setting can be restored when the pen is turned back over. */
    penEraseActive: false,
    penEraseRestore: false,
    encloseRooms: true,
    smartFurnish: false,
    selection: null,
    /* Matches the exporter's own default. This said 'bounds', and because the export action
     * passes it explicitly, the app would have kept exporting moving coordinates no matter
     * what the exporter defaulted to — the kind of override that makes a default look broken. */
    exportOrigin: 'grid',
    exportEngine: 'unreal',
    activeStamp: null,
    stampRot: 0,
    inspectTarget: null,
    hover: null,
    hoverEdge: null,
    panning: false,
    spaceDown: false,
    drawPending: false,
    filePath: null
  };
  root.LVL.app = app;

  // ------------------------------------------------------------ status
  var statusTimer = null;
  app.setStatus = function (msg) {
    var el = $('statusText') || $('status');
    if (el) el.textContent = msg;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () {
      var s = $('statusText') || $('status');
      if (s) s.textContent = app.tool ? app.tool.label : 'Ready.';
    }, 4000);
  };
  function toast(msg, kind) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = kind || '';
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.className = 'hidden' + (kind ? ' ' + kind : ''); }, 2600);
  }
  app.toast = toast;

  // ------------------------------------------------------------- draw
  app.requestDraw = function () {
    if (app.drawPending) return;
    app.drawPending = true;
    requestAnimationFrame(function () {
      app.drawPending = false;
      app.renderer.draw();
    });
  };

  /* ONE owner for "there are unsaved changes".
   *
   * The dot beside the level name used to be toggled from four separate places, which is
   * exactly why adding a second indicator was risky: three of those sites would have kept
   * clearing the dot and left the Save button lit. Everything goes through here now.
   */
  function showDirty(dirty) {
    var dot = $('dirtyDot');
    if (dot) dot.classList.toggle('on', !!dirty);
    var sBtn = $('btnSave') || $('saveBtn');
    if (sBtn) {
      sBtn.classList.toggle('accent', !!dirty);
      sBtn.title = dirty ? 'Save the project — unsaved changes (Ctrl+S)'
                         : 'Save the project (Ctrl+S)';
    }
  }

  /* Full refresh: rebuild the panels that depend on document state, then
   * redraw. Cheap enough to call after any edit. */
  app.refresh = function () {
    UI.buildFloorTabs(app);
    UI.updateStats(app);
    UI.showInspector(app, app.inspectTarget);
    var uBtn = $('btnUndo') || $('undoBtn');
    var rBtn = $('btnRedo') || $('redoBtn');
    if (uBtn) {
      uBtn.disabled = !app.store.canUndo();
      uBtn.title = app.store.canUndo() ? 'Undo ' + app.store.undoLabel() + ' (Ctrl+Z)' : 'Undo (Ctrl+Z)';
    }
    if (rBtn) rBtn.disabled = !app.store.canRedo();
    showDirty(app.store.dirty);
    var nameInput = $('levelName') || $('mapName');
    if (nameInput) nameInput.value = app.store.level.name;
    app.requestDraw();
  };

  // ------------------------------------------------------------- tools
  app.setTool = function (id) {
    if (app.tool && app.tool.onDeactivate) app.tool.onDeactivate(app);
    app.toolId = id;
    app.tool = root.LVL.Tools[id];
    UI.syncToolbar(app);
    UI.syncMobileUI(app);
    app.setStatus(app.tool.label + ' — ' + app.tool.hint);
    app.requestDraw();
  };

  app.setMaterial = function (id) {
    app.material = id;
    UI.buildMaterials(app);
  };

  app.setTheme = function (id) {
    app.store.mutateMeta('Change Theme', function (lvl) { lvl.theme = id; });
    // Materials are theme-specific; remap the active one to the new palette.
    var theme = T.get(id), found = false;
    for (var i = 0; i < theme.materials.length; i++)
      if (theme.materials[i].id === app.material) found = true;
    if (!found) app.material = theme.materials[0].id;
    UI.buildMaterials(app);
    UI.buildEntities(app);
    app.refresh();
    app.setStatus('Theme: ' + theme.name + ' — export piece names now use "' + id + '/…"');
  };

  app.setFloor = function (i) {
    app.store.level.activeFloor = i;
    app.inspectTarget = null;
    app.refresh();
  };

  app.addFloor = function () {
    var lvl = app.store.level;
    var top = lvl.floors[lvl.floors.length - 1];
    app.store.mutateMeta('Add Floor', function (l) {
      var f = M.makeFloor({
        name: 'Floor ' + l.floors.length,
        elevation: (top.elevation || 0) + (l.wallHeight || 400)
      });
      l.floors.push(f);
      l.activeFloor = l.floors.length - 1;
    });
    app.refresh();
    app.setStatus('Added ' + lvl.floors[lvl.activeFloor].name);
  };

  /* When you drop stairs, guess the obvious destination: up goes to the floor
   * above, down to the one below. Saves the most common two clicks. */
  app.autoLinkFloor = function (kind) {
    var lvl = app.store.level, i = lvl.activeFloor;
    var target = null;
    if (kind === 'stairs_up' || kind === 'ramp') target = lvl.floors[i + 1];
    else if (kind === 'stairs_down') target = lvl.floors[i - 1];
    else if (kind === 'stairs_spiral' || kind === 'ladder')
      target = lvl.floors[i + 1] || lvl.floors[i - 1];
    if (!target) return null;
    return { floorId: target.id, x: app.hover ? app.hover.x : 0, y: app.hover ? app.hover.y : 0 };
  };

  app.openEntityInspector = function (ent) {
    app.inspectTarget = { type: 'entity', entity: ent };
    UI.showInspector(app, app.inspectTarget);
  };
  app.promptRegion = function (rect) { UI.regionPrompt(app, rect); };

  // ------------------------------------------------------ canvas input
  function setupCanvas() {
    var cv = $('canvas');

    function ctxFor(ev) {
      var r = cv.getBoundingClientRect();
      var px = ev.clientX - r.left, py = ev.clientY - r.top;
      var g = app.renderer.toGrid(px, py);
      return {
        px: px, py: py, grid: g,
        cell: { x: Math.floor(g.u), y: Math.floor(g.v) },
        edge: G.nearestEdge(g.u, g.v),
        ev: ev
      };
    }

    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    /* ------------------------------------------------------------------ stylus
     *
     * Pointer Events already deliver a pen as a pointer, so drawing with one has always half
     * worked. These are the things that differ from a mouse and that a tablet user notices in
     * the first minute.
     *
     * PALM REJECTION. A hand resting on the glass arrives as pointerType 'touch' and paints.
     * The rule drawing apps use: once a pen has been seen, ignore touch. Not a mode or a
     * setting — picking up the stylus IS the signal. It lapses after a couple of seconds so a
     * tablet used with a finger later still works, and it never suppresses a mouse, which
     * cannot be a palm.
     *
     * THE ERASER END. A flipped stylus reports buttons bit 5 (32). Tools here already honour
     * app.eraseMode, so the eraser drives that existing flag rather than a parallel path: turn
     * the pen over to erase, turn it back to paint.
     *
     * PRESSURE IS DELIBERATELY IGNORED. This is a grid editor — a cell is painted or it is
     * not, and there is no half-painted tile for pressure to mean. Mapping it to brush size was
     * the obvious idea and would make a steady hand a prerequisite for a predictable stamp.
     */
    var PEN_MEMORY_MS = 2000;
    var lastPenSeen = 0;

    /* Two-finger pan + pinch-zoom state. Touch pointers are tracked here so a
     * gesture can be told apart from a palm: a palm is a SINGLE touch within
     * pen memory; navigation is two or more touches and is never a palm. */
    var multiTouch = {
      active: false,
      pointers: {},          // pointerId -> {clientX, clientY}
      lastDist: 0,           // last pinch separation (px)
      lastMid: null          // last two-finger midpoint, canvas coords
    };

    function notePointer(e) {
      if (e.pointerType === 'pen') lastPenSeen = Date.now();
    }

    function isPalm(e) {
      // A palm is a single touch within pen memory. Two-finger navigation is
      // deliberate and always allowed — a palm is not two fingers, and you
      // navigate with the other hand while the pen hovers.
      return e.pointerType === 'touch' && !multiTouch.active &&
             (Date.now() - lastPenSeen) < PEN_MEMORY_MS;
    }

    function penErasing(e) {
      // `buttons` is a BITMASK and bit 5 is the eraser. `button` names a single transition and
      // is -1 during a move, so it cannot answer "is the eraser still the thing touching".
      return e.pointerType === 'pen' && (e.buttons & 32) !== 0;
    }

    function beginPenErase(e) {
      if (!penErasing(e) || app.penEraseActive) return;
      // Remember the user's own setting: flipping the pen is a temporary override, not a
      // silent edit of the checkbox they ticked.
      app.penEraseActive = true;
      app.penEraseRestore = app.eraseMode;
      app.eraseMode = true;
      cv.classList.add('erasing');
    }

    function endPenErase() {
      if (!app.penEraseActive) return;
      app.penEraseActive = false;
      app.eraseMode = app.penEraseRestore;
      cv.classList.remove('erasing');
    }

    cv.addEventListener('pointerdown', function (e) {
      notePointer(e);

      // Track touches so a two-finger gesture can be recognised. The second
      // finger arriving turns this into navigation: cancel whatever the first
      // finger started (a stroke that must not commit) and never act on it.
      if (e.pointerType === 'touch') {
        multiTouch.pointers[e.pointerId] = { clientX: e.clientX, clientY: e.clientY };
        var tpts = Object.values(multiTouch.pointers);
        if (tpts.length >= 2) {
          multiTouch.active = true;
          var r0 = cv.getBoundingClientRect();
          multiTouch.lastDist = Math.hypot(tpts[0].clientX - tpts[1].clientX,
                                           tpts[0].clientY - tpts[1].clientY);
          multiTouch.lastMid = {
            x: (tpts[0].clientX + tpts[1].clientX) / 2 - r0.left,
            y: (tpts[0].clientY + tpts[1].clientY) / 2 - r0.top
          };
          if (app.pointerDown) {
            app.pointerDown = false;
            if (app.store.tx) app.store.abort();   // drop the half-drawn stroke
          }
          return;                                  // never a tool action
        }
      }

      if (isPalm(e)) return;
      beginPenErase(e);
      cv.setPointerCapture(e.pointerId);
      var c = ctxFor(e);
      // middle button or space = pan, always, regardless of tool
      if (e.button === 1 || app.spaceDown) {
        app.panning = true;
        app.panStart = { x: e.clientX, y: e.clientY,
                         vx: app.renderer.view.x, vy: app.renderer.view.y };
        cv.classList.add('panning');
        return;
      }
      if (e.button === 2) {
        // right-drag also pans — muscle memory from most 2D editors
        app.panning = true;
        app.panStart = { x: e.clientX, y: e.clientY,
                         vx: app.renderer.view.x, vy: app.renderer.view.y };
        cv.classList.add('panning');
        return;
      }
      if (e.button !== 0) return;
      app.pointerDown = true;
      if (app.tool.onDown) app.tool.onDown(app, c);
      selectUnderCursor(c);
      app.refresh();
    });

    cv.addEventListener('pointermove', function (e) {
      notePointer(e);

      // Keep the tracked touch position current.
      if (e.pointerType === 'touch' && multiTouch.pointers[e.pointerId]) {
        multiTouch.pointers[e.pointerId] = { clientX: e.clientX, clientY: e.clientY };
      }

      // Two-finger gesture: pinch-zoom + pan, anchored at the live midpoint so
      // content follows the fingers. Incremental deltas (not gesture-start
      // anchors) so zoom and pan compose without drift.
      if (multiTouch.active) {
        var gpts = Object.values(multiTouch.pointers);
        if (gpts.length >= 2) {
          var dist = Math.hypot(gpts[0].clientX - gpts[1].clientX,
                                gpts[0].clientY - gpts[1].clientY);
          var r = cv.getBoundingClientRect();
          var mid = {
            x: (gpts[0].clientX + gpts[1].clientX) / 2 - r.left,
            y: (gpts[0].clientY + gpts[1].clientY) / 2 - r.top
          };
          if (multiTouch.lastDist > 0 && dist > 0 && dist !== multiTouch.lastDist) {
            app.renderer.zoomAt(mid.x, mid.y, dist / multiTouch.lastDist);
            updateZoomReadout();
          }
          if (multiTouch.lastMid) {
            app.renderer.view.x += mid.x - multiTouch.lastMid.x;
            app.renderer.view.y += mid.y - multiTouch.lastMid.y;
          }
          multiTouch.lastDist = dist;
          multiTouch.lastMid = mid;
          app.requestDraw();
          return;
        }
      }

      if (isPalm(e)) return;
      // A stylus can be flipped mid-stroke, and can hover with the eraser before touching.
      if (penErasing(e)) beginPenErase(e); else if (e.pointerType === 'pen') endPenErase();
      var c = ctxFor(e);
      app.hover = c.cell;
      app.hoverEdge = c.edge;
      updateCoordReadout(c);

      if (app.panning) {
        app.renderer.view.x = app.panStart.vx + (e.clientX - app.panStart.x);
        app.renderer.view.y = app.panStart.vy + (e.clientY - app.panStart.y);
        app.requestDraw();
        return;
      }
      if (app.pointerDown && app.tool.onMove) app.tool.onMove(app, c);
      app.requestDraw();
    });

    function endPointer(e) {
      // ALWAYS restore, even for a palm or a pan. eraseMode left stuck on after a pointercancel
      // would silently turn the paint tool into an eraser, which is the worst possible way for
      // this feature to fail.
      endPenErase();

      // Drop the touch from gesture tracking. When fewer than two remain the
      // gesture is over and a future single touch is judged on its own.
      if (e.pointerType === 'touch') {
        delete multiTouch.pointers[e.pointerId];
        if (Object.keys(multiTouch.pointers).length < 2) {
          multiTouch.active = false;
          multiTouch.lastDist = 0;
          multiTouch.lastMid = null;
        }
      }

      if (isPalm(e)) return;
      if (app.panning) {
        app.panning = false;
        cv.classList.remove('panning');
        app.requestDraw();
        return;
      }
      if (!app.pointerDown) return;
      app.pointerDown = false;
      if (app.tool.onUp) app.tool.onUp(app, ctxFor(e));
      app.refresh();
    }
    cv.addEventListener('pointerup', endPointer);
    cv.addEventListener('pointercancel', endPointer);

    cv.addEventListener('pointerleave', function () {
      app.hover = null; app.hoverEdge = null;
      $('coordText').textContent = '—';
      app.requestDraw();
    });

    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      var r = cv.getBoundingClientRect();
      app.renderer.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
      updateZoomReadout();
      app.requestDraw();
    }, { passive: false });
  }

  function selectUnderCursor(c) {
    // clicking with a non-editing tool picks whatever is under the cursor
    if (app.toolId !== 'select') return;
    var f = app.store.floor();
    var ent = M.entityAt(f, c.cell.x, c.cell.y);
    if (ent) { app.inspectTarget = { type: 'entity', entity: ent }; return; }
    for (var i = f.regions.length - 1; i >= 0; i--) {
      var r = f.regions[i];
      if (c.cell.x >= r.x && c.cell.x < r.x + r.w && c.cell.y >= r.y && c.cell.y < r.y + r.h) {
        app.inspectTarget = { type: 'region', region: r };
        return;
      }
    }
    app.inspectTarget = null;
  }

  /* Live Unreal position under the cursor, using the same origin mode the
   * export will use — so what you read here is what you get in the level. */
  function updateCoordReadout(c) {
    var lvl = app.store.level, cs = lvl.grid.cellSize;
    var txt = 'cell ' + c.cell.x + ', ' + c.cell.y;
    var ux, uy;
    if (app.exportOrigin === 'grid') {
      ux = -((c.cell.y + 0.5) * cs);
      uy = (c.cell.x + 0.5) * cs;
    } else {
      var b = M.levelBounds(lvl);
      if (!b) { $('coordText').textContent = txt; return; }
      ux = (b.h - (c.cell.y - b.minY + 0.5)) * cs;
      uy = (c.cell.x - b.minX + 0.5) * cs;
    }
    $('coordText').textContent = txt + '   ·   UE  X ' + ux.toFixed(0) + '  Y ' + uy.toFixed(0);
  }
  function updateZoomReadout() {
    $('zoomText').textContent = Math.round(app.renderer.view.scale / 32 * 100) + '%';
  }

  // -------------------------------------------------------- keyboard
  // -------------------------------------------------------- keyboard
  function setupKeyboard() {
    root.addEventListener('keydown', function (e) {
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) {
        if (e.key === 'Escape') t.blur();
        return;
      }
      if (e.key === ' ') { app.spaceDown = true; e.preventDefault(); return; }

      if (app.tool && app.tool.onKey && app.tool.onKey(app, e)) {
        app.refresh();
        return;
      }

      var mod = e.ctrlKey || e.metaKey;
      if (mod) {
        switch (e.key.toLowerCase()) {
          case 'z': e.preventDefault();
                    if (e.shiftKey) { app.store.redo(); } else { app.store.undo(); }
                    app.inspectTarget = null; app.refresh(); return;
          case 'y': e.preventDefault(); app.store.redo(); app.refresh(); return;
          case 's': e.preventDefault(); actions.save(); return;
          case 'o': e.preventDefault(); actions.open(); return;
          case 'n': e.preventDefault(); actions['new'](); return;
          case 'e': e.preventDefault(); actions.export(); return;
          case 'k': e.preventDefault(); actions.validate(); return;
          case 'g': e.preventDefault(); actions.generate(); return;
          case 'd': e.preventDefault(); actions.duplicate(); return;
          case 'a': e.preventDefault(); actions.selectAll(); return;
          case 'c': e.preventDefault();
                    if (app.selection) {
                      app.clip = root.LVL.Tools._captureRegion(app, app.selection);
                      app.setStatus('Copied region to clipboard');
                    }
                    return;
          case 'x': e.preventDefault();
                    if (app.selection) {
                      app.clip = root.LVL.Tools._captureRegion(app, app.selection);
                      root.LVL.Tools._clearRegion(app, app.selection);
                      app.setStatus('Cut region');
                      app.refresh();
                    }
                    return;
          case 'v': e.preventDefault();
                    if (app.clip && app.hover) {
                      root.LVL.Tools._stampRegion(app, app.clip, app.hover.x, app.hover.y);
                      app.setStatus('Pasted region');
                      app.refresh();
                    }
                    return;
        }
        return;
      }

      var numMap = {
        '1': 'brush', '2': 'eraser', '3': 'room', '4': 'ellipse', '5': 'corridor',
        '6': 'wall', '7': 'fill', '8': 'entity', '9': 'stamp', '0': 'autocorridor',
        'q': 'select', 'p': 'pan', 'n': 'region'
      };
      var targetTool = numMap[e.key.toLowerCase()];
      if (targetTool) { app.setTool(targetTool); return; }

      switch (e.key) {
        case 'Escape':
          app.selection = null; app.inspectTarget = null; app.refresh(); return;
        case 'Delete': case 'Backspace':
          actions.deleteSel(); return;
        case '[':
          if (app.store.level.activeFloor > 0) app.setFloor(app.store.level.activeFloor - 1);
          return;
        case ']':
          if (app.store.level.activeFloor < app.store.level.floors.length - 1)
            app.setFloor(app.store.level.activeFloor + 1);
          return;
        case '#':
          app.renderer.showGrid = !app.renderer.showGrid; syncViewChecks(); app.requestDraw(); return;
        case '\\':
          app.renderer.showBelow = !app.renderer.showBelow; syncViewChecks(); app.requestDraw(); return;
        case 'Home':
          actions.fit(); return;
        case '+': case '=':
          app.renderer.zoomAt(app.renderer.cssW / 2, app.renderer.cssH / 2, 1.2);
          updateZoomReadout(); app.requestDraw(); return;
        case '-': case '_':
          app.renderer.zoomAt(app.renderer.cssW / 2, app.renderer.cssH / 2, 1 / 1.2);
          updateZoomReadout(); app.requestDraw(); return;
        case 'PageUp':
          if (app.store.level.activeFloor < app.store.level.floors.length - 1)
            app.setFloor(app.store.level.activeFloor + 1);
          return;
        case 'PageDown':
          if (app.store.level.activeFloor > 0) app.setFloor(app.store.level.activeFloor - 1);
          return;
      }

      // single-letter tool shortcuts
      var k = e.key.toUpperCase();
      for (var i = 0; i < root.LVL.ToolOrder.length; i++) {
        var id = root.LVL.ToolOrder[i];
        if (root.LVL.Tools[id] && root.LVL.Tools[id].key === k) { app.setTool(id); return; }
      }
    });

    root.addEventListener('keyup', function (e) {
      if (e.key === ' ') app.spaceDown = false;
    });
  }

  function syncBrush() {
    $('brushSize').value = app.brushSize;
    $('brushOut').textContent = app.brushSize;
    app.setStatus('Brush size ' + app.brushSize);
    app.requestDraw();
  }

  function syncViewChecks() {
    var map = {
      toggleGrid: app.renderer.showGrid, toggleBelow: app.renderer.showBelow,
      toggleRegions: app.renderer.showRegions, toggleEntities: app.renderer.showEntities
    };
    for (var k in map) {
      var b = document.querySelector('[data-act="' + k + '"]');
      if (b) b.classList.toggle('on', !!map[k]);
    }
  }

  /* Single path for "a level arrived from somewhere" — file, project folder,
   * sample or autosave. Keeps the panel rebuild in one place so a new source
   * cannot forget to refresh half the UI. */
  function adoptLevel(lvl, label) {
    app.store.load(lvl);
    app.filePath = label || null;
    app.material = T.defaultMaterial(lvl.theme);
    app.inspectTarget = null;
    app.selection = null;
    $('themeSelect').value = lvl.theme;
    UI.buildMaterials(app);
    UI.buildEntities(app);
    app.renderer.centerOn(M.levelBounds(lvl));
    updateZoomReadout();
    app.refresh();

    // A converted project may have lost things we have nowhere to put. Say so
    // rather than letting the user discover it later.
    var warnings = IO.takeImportWarnings();
    if (warnings && warnings.length) {
      var box = UI.el('div');
      box.appendChild(UI.el('p', null,
        'Converted from another editor. ' + warnings.length +
        ' thing(s) needed attention:'));
      warnings.forEach(function (w) {
        var d = UI.el('div', 'issue warn');
        d.appendChild(UI.el('span', null, w));
        box.appendChild(d);
      });
      box.appendChild(UI.el('p', 'hint',
        'The geometry itself converted cleanly — walls that were wall TILES are now ' +
        'edge walls on the same grid lines. Run Check (Ctrl+K) for anything else.'));
      UI.modal('Imported', box, [{ label: 'Got it', primary: true }]);
    } else if (label) {
      toast('Opened ' + label, 'ok');
    }
  }
  app.adoptLevel = adoptLevel;

  // --------------------------------------------------------- actions
  var actions = {
    'new': function () {
      if (app.store.dirty && !confirm('Discard unsaved changes and start a new level?')) return;
      app.store.load(M.makeLevel());
      app.material = T.defaultMaterial(app.store.level.theme);
      app.filePath = null;
      $('themeSelect').value = app.store.level.theme;
      UI.buildMaterials(app);
      app.renderer.centerOn(null);
      app.refresh();
      toast('New level');
    },

    open: function () {
      // With the launcher running, opening means picking from the project
      // folder; a bare browser gets the file picker instead.
      if (IO.server.available) { UI.projectPicker(app, adoptLevel); return; }
      actions.openFile();
    },

    openFile: function () {
      IO.openDialog([{ name: 'KwikTiles Project', extensions: ['hlvl', 'json'] }]).then(function (res) {
        if (!res) return;
        try {
          adoptLevel(IO.deserialize(res.text, res.name), res.name);
        } catch (err) {
          toast('Could not open: ' + err.message, 'err');
        }
      }).catch(function (err) { toast('Open failed: ' + err.message, 'err'); });
    },

    save: function () {
      var text = IO.serialize(app.store.level);
      if (IO.server.available) {
        var write = function (overwrite) {
          IO.saveToServer('save', app.store.level.name, text, overwrite).then(function (res) {
            app.filePath = res.path;
            app.store.dirty = false;
            showDirty(false);
            toast('Saved to projects/' + res.name, 'ok');
          }).catch(function (err) {
            /* A refusal is not a failure. The server has spotted that this save
             * would replace a DIFFERENT project that happens to share a name —
             * which has already destroyed a floor of authored level once — so
             * put it to the person instead of swallowing it in a toast. */
            if (!err.needsOverwrite) { toast('Save failed: ' + err.message, 'err'); return; }
            var body = UI.el('div');
            body.appendChild(UI.el('p', null, err.message));
            body.appendChild(UI.el('p', 'hint',
              'Overwriting cannot be undone, and the project being replaced may hold ' +
              'floors this one does not.'));
            UI.modal('Replace a different project?', body, [
              { label: 'Cancel' },
              { label: 'Overwrite', primary: true,
                onClick: function () { write(true); return true; } }
            ]);
          });
        };
        write(false);
        return;
      }
      /* .ktiles.json, NOT .hlvl. This wrote .hlvl — the extension the project
       * server documents as HermesLvl's, "only ever read, never written" — so
       * a plain Save produced a file that looks like a foreign import and
       * shares its base name with the real project. That is precisely the pair
       * of files whose collision deleted a floor. */
      var name = IO.safeName(app.store.level.name, '.ktiles.json');
      IO.saveDialog(name, text, [{ name: 'KwikTiles Project', extensions: ['ktiles.json', 'json'] }])
        .then(function (path) {
          if (!path) return;
          app.filePath = path;
          app.store.dirty = false;
          showDirty(false);
          toast('Saved ' + path, 'ok');
        }).catch(function (err) { toast('Save failed: ' + err.message, 'err'); });
    },

    export: function () {
      var issues = EX.validate(app.store.level);
      var engine = root.LVL.Engines.get(app.exportEngine);
      var data = EX.build(app.store.level, { engine: app.exportEngine, origin: app.exportOrigin });
      var body = UI.el('div');

      var s = EX.stats(app.store.level);
      var total = 0;
      data.floors.forEach(function (f) { total += f.pieces.length; });

      var engBox = UI.el('div');
      engBox.innerHTML = '<h4>Target engine</h4>';
      var esel = UI.el('select');
      root.LVL.Engines.order.forEach(function (id) {
        var e = root.LVL.Engines.get(id);
        var op = UI.el('option', null, e.name + '  —  ' + e.unit + ', ' + e.upAxis + '-up');
        op.value = id; esel.appendChild(op);
      });
      esel.value = app.exportEngine;
      var enote = UI.el('p', 'hint');
      enote.textContent = engine.axisNote + '  ' + engine.meshNote;
      esel.addEventListener('change', function () {
        app.exportEngine = esel.value;
        UI.closeModal();
        actions.export();          // rebuild the preview for the new target
      });
      engBox.appendChild(esel);
      engBox.appendChild(enote);
      body.appendChild(engBox);

      // Origin choice is the one export setting that can quietly ruin an
      // iterative workflow, so it is surfaced here rather than buried.
      var originBox = UI.el('div');
      originBox.innerHTML = '<h4>World origin</h4>';
      var osel = UI.el('select');
      [['bounds', 'Fit to level bounds — all coordinates positive'],
       ['grid', 'Grid origin — cell 0,0 is world 0,0, stable across re-exports']
      ].forEach(function (o) {
        var op = UI.el('option', null, o[1]); op.value = o[0]; osel.appendChild(op);
      });
      osel.value = app.exportOrigin;
      var onote = UI.el('p', 'hint');
      function syncNote() {
        onote.textContent = osel.value === 'grid'
          ? 'Stable: re-exporting after you extend the map will not move anything already placed in Unreal. X values go negative.'
          : 'Tidy: the level sits at the world origin with positive coordinates. If you later extend the map, the anchor moves and a re-export shifts everything.';
      }
      syncNote();
      osel.addEventListener('change', function () {
        app.exportOrigin = osel.value;
        syncNote();
        UI.closeModal();
        actions.export();     // rebuild the preview against the new origin
      });
      originBox.appendChild(osel);
      originBox.appendChild(onote);
      body.appendChild(originBox);

      var summary = UI.el('div');
      summary.innerHTML =
        '<h4>What gets written</h4>' +
        '<ul>' +
        '<li><b>' + total.toLocaleString() + '</b> placed pieces across <b>' + data.floors.length + '</b> floor(s)</li>' +
        '<li><b>' + s.rooms + '</b> rooms detected, <b>' + s.doors + '</b> openings, <b>' + data.verticalLinks.length + '</b> stair links</li>' +
        '<li>Cell size <b>' + data.level.cellSize + engine.unit + '</b>, wall height <b>' +
            data.level.wallHeight + engine.unit + '</b></li>' +
        '<li>World footprint <b>' + data.bounds.worldSizeAcross + ' × ' +
            data.bounds.worldSizeAlong + ' ' + engine.unit + '</b></li>' +
        '</ul>' +
        '<h4>Distinct pieces your kit must map</h4>' +
        '<pre>' + data.pieceTypes.map(function (p) {
            return p.piece.padEnd(34) + ' × ' + p.count;
          }).join('\n') + '</pre>';
      body.appendChild(summary);

      if (issues.length) {
        var warn = UI.el('div');
        warn.innerHTML = '<h4>' + issues.length + ' thing(s) worth a look</h4>';
        issues.slice(0, 8).forEach(function (i) {
          var d = UI.el('div', 'issue ' + i.severity);
          d.appendChild(UI.el('span', null, i.message));
          warn.appendChild(d);
        });
        body.appendChild(warn);
      }

      UI.modal('Export — ' + engine.name, body, [
        { label: 'Cancel' },
        { label: 'Copy JSON', onClick: function () {
            navigator.clipboard.writeText(JSON.stringify(data, null, 2)).then(function () {
              toast('Export JSON copied to clipboard', 'ok');
            }, function () { toast('Clipboard blocked by the browser', 'err'); });
            return false;
          } },
        { label: 'Write File', primary: true, onClick: function () {
            var text = JSON.stringify(data, null, 2);
            if (IO.server.available) {
              IO.saveToServer('export', app.store.level.name + engine.ext, text)
                .then(function (res) { toast('Exported to exports/' + res.name, 'ok'); })
                .catch(function (e) { toast('Export failed: ' + e.message, 'err'); });
              return;
            }
            var name = IO.safeName(app.store.level.name, engine.ext);
            IO.saveDialog(name, text, [{ name: engine.name + ' Level Data', extensions: ['json'] }])
              .then(function (p) { if (p) toast('Exported ' + p, 'ok'); })
              .catch(function (e) { toast('Export failed: ' + e.message, 'err'); });
          } }
      ]);
    },

    exportPng: function () {
      var lvl = app.store.level;
      var b = M.levelBounds(lvl);
      if (!b) { toast('Nothing to export', 'err'); return; }
      var scale = 32, pad = 1;
      var cv = document.createElement('canvas');
      cv.width = (b.w + pad * 2) * scale;
      cv.height = (b.h + pad * 2) * scale;
      // Reuse the live renderer against an offscreen canvas so the image is
      // pixel-identical to what is on screen.
      var tmp = new root.LVL.Renderer(cv, app);
      tmp.ctx = cv.getContext('2d');
      tmp.dpr = 1; tmp.cssW = cv.width; tmp.cssH = cv.height;
      tmp.view = { scale: scale, x: (-b.minX + pad) * scale, y: (-b.minY + pad) * scale };
      tmp.showGrid = app.renderer.showGrid;
      tmp.showBelow = false;
      tmp.showRegions = app.renderer.showRegions;
      tmp.showEntities = app.renderer.showEntities;
      var savedHover = app.hover; app.hover = null;
      var savedTool = app.tool; app.tool = { label: '' };
      tmp.draw();
      app.hover = savedHover; app.tool = savedTool;
      cv.toBlob(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = IO.safeName(lvl.name, '.png');
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        toast('Image exported', 'ok');
      });
    },

    validate: function () {
      var issues = EX.validate(app.store.level);
      var body = UI.el('div');
      if (!issues.length) {
        var ok = UI.el('div', 'ok-note');
        ok.innerHTML = '<span style="font-size:18px">✓</span><span>No problems found. ' +
          'Every room is reachable, every stair is linked, and no two floors share an elevation.</span>';
        body.appendChild(ok);
      } else {
        body.appendChild(UI.el('p', null, issues.length + ' item(s) found:'));
        issues.forEach(function (i) {
          var d = UI.el('div', 'issue ' + i.severity);
          var txt = UI.el('span', null, '[' + i.floorName + '] ' + i.message);
          d.appendChild(txt);
          if (i.cell) {
            var go = UI.el('button', 'go', 'Show');
            go.addEventListener('click', function () {
              app.store.level.activeFloor = i.floor;
              app.renderer.centerOn({ minX: i.cell[0] - 7, minY: i.cell[1] - 7, w: 15, h: 15 });
              UI.closeModal();
              app.refresh();
            });
            d.appendChild(go);
          }
          body.appendChild(d);
        });
      }
      UI.modal('Level Check', body, [{ label: 'Close', primary: true }]);
    },

    levelSettings: function () {
      var lvl = app.store.level;
      var box = UI.el('div');
      var cs = UI.field(box, 'Cell size (cm) — one grid square in Unreal', UI.el('input'));
      cs.type = 'number'; cs.step = 50; cs.min = 25; cs.value = lvl.grid.cellSize;
      var wh = UI.field(box, 'Wall height (cm)', UI.el('input'));
      wh.type = 'number'; wh.step = 50; wh.min = 50; wh.value = lvl.wallHeight;
      var notes = UI.field(box, 'Level notes (carried into the export)', UI.el('textarea'));
      notes.rows = 3; notes.value = lvl.notes || '';
      notes.style.cssText = 'width:100%;background:var(--bg);border:1px solid var(--line);' +
        'border-radius:5px;color:var(--text);padding:6px 8px;resize:vertical;';
      box.appendChild(UI.el('p', 'hint',
        'Cell size should match your modular kit: a 400cm cell means a 4m floor tile and a 4m wall panel. ' +
        'Changing it rescales the exported world, not the grid you drew.'));
      UI.modal('Level Settings', box, [
        { label: 'Cancel' },
        { label: 'Apply', primary: true, onClick: function () {
            app.store.mutateMeta('Level Settings', function (l) {
              l.grid.cellSize = Math.max(25, +cs.value || 400);
              l.wallHeight = Math.max(50, +wh.value || 400);
              l.notes = notes.value;
            });
            app.refresh();
          } }
      ]);
    },

    fit: function () {
      app.renderer.centerOn(M.levelBounds(app.store.level));
      updateZoomReadout();
      app.requestDraw();
    },
    zoomIn: function () {
      app.renderer.zoomAt(app.renderer.cssW / 2, app.renderer.cssH / 2, 1.25);
      updateZoomReadout(); app.requestDraw();
    },
    zoomOut: function () {
      app.renderer.zoomAt(app.renderer.cssW / 2, app.renderer.cssH / 2, 1 / 1.25);
      updateZoomReadout(); app.requestDraw();
    },
    toggleGrid: function () { app.renderer.showGrid = !app.renderer.showGrid; syncViewChecks(); app.requestDraw(); },
    toggleBelow: function () { app.renderer.showBelow = !app.renderer.showBelow; syncViewChecks(); app.requestDraw(); },
    toggleRegions: function () { app.renderer.showRegions = !app.renderer.showRegions; syncViewChecks(); app.requestDraw(); },
    toggleEntities: function () { app.renderer.showEntities = !app.renderer.showEntities; syncViewChecks(); app.requestDraw(); },

    undo: function () { app.store.undo(); app.inspectTarget = null; app.refresh(); },
    redo: function () { app.store.redo(); app.inspectTarget = null; app.refresh(); },

    selectAll: function () {
      var b = M.floorBounds(app.store.floor());
      if (!b) return;
      app.selection = { x: b.minX, y: b.minY, w: b.w, h: b.h };
      app.setTool('select');
      app.requestDraw();
    },

    deleteSel: function () {
      if (!app.selection) return;
      app.store.begin('Delete Selection');
      root.LVL.Tools._clearRegion(app, app.selection);
      app.store.commit();
      app.refresh();
      app.setStatus('Selection cleared');
    },

    clearSel: function () { app.selection = null; app.inspectTarget = null; app.refresh(); },

    duplicate: function () {
      if (!app.selection) { toast('Select something first', 'err'); return; }
      var snap = root.LVL.Tools._captureRegion(app, app.selection);
      var dx = app.selection.w + 1;
      app.store.begin('Duplicate');
      root.LVL.Tools._stampRegion(app, snap, dx, 0);
      app.store.commit();
      app.selection = { x: app.selection.x + dx, y: app.selection.y,
                        w: app.selection.w, h: app.selection.h };
      app.refresh();
      app.setStatus('Duplicated ' + snap.cells.length + ' cells');
    },

    sample: function () {
      if (app.store.dirty && !confirm('Discard unsaved changes and load the sample?')) return;
      adoptLevel(root.LVL.Samples.keep());
      toast('Sample keep loaded — two floors, try the stairs', 'ok');
    },

    generate: function () {
      var Gen = root.LVL.Generate;
      var box = UI.el('div');
      box.appendChild(UI.el('p', 'hint',
        'Fills the ACTIVE floor with rooms joined by routed corridors, replacing ' +
        'whatever is on it. The same seed always produces the same layout, so note ' +
        'one you like. It is a starting point — edit it exactly like a hand-drawn map.'));

      var seed = UI.field(box, 'Seed', UI.el('input'));
      seed.type = 'text'; seed.value = Gen.randomSeed();

      var rooms = UI.field(box, 'Rooms', UI.el('input'));
      rooms.type = 'number'; rooms.min = 2; rooms.max = 24; rooms.value = 6;

      var size = UI.el('div');
      size.style.cssText = 'display:flex;gap:6px;';
      var wIn = UI.el('input'), hIn = UI.el('input');
      wIn.type = 'number'; wIn.min = 12; wIn.value = 48; wIn.title = 'Area width in cells';
      hIn.type = 'number'; hIn.min = 12; hIn.value = 36; hIn.title = 'Area height in cells';
      size.appendChild(wIn); size.appendChild(hIn);
      UI.field(box, 'Area (cells wide × tall)', size);

      var cw = UI.field(box, 'Corridor width', UI.el('select'));
      [1, 2, 3].forEach(function (n) {
        var o = UI.el('option', null, n + ' cell' + (n > 1 ? 's' : '')); o.value = n; cw.appendChild(o);
      });
      cw.value = 1;

      UI.modal('Generate Layout', box, [
        { label: 'Cancel' },
        { label: 'Reroll Seed', onClick: function () {
            seed.value = Gen.randomSeed();
            return false;                     // keep the dialog open
          } },
        { label: 'Generate', primary: true, onClick: function () {
            var res = Gen.generateFloor(app.store, {
              seed: seed.value || Gen.randomSeed(),
              rooms: +rooms.value || 6,
              width: +wIn.value || 48,
              height: +hIn.value || 36,
              corridorWidth: +cw.value || 1,
              material: app.material
            });
            app.inspectTarget = null;
            app.renderer.centerOn(M.levelBounds(app.store.level));
            updateZoomReadout();
            app.refresh();
            toast('Seed ' + res.seed + ' — ' + res.rooms + ' rooms, ' +
                  res.corridors + ' corridors', 'ok');
          } }
      ]);
    },

    saveStamp: function () {
      if (!app.selection) { toast('Select an area first (V, then drag)', 'err'); return; }
      var box = UI.el('div');
      var name = UI.field(box, 'Stamp name', UI.el('input'));
      name.type = 'text'; name.placeholder = 'e.g. Guard Post';
      box.appendChild(UI.el('p', 'hint',
        'Captures the ' + app.selection.w + ' × ' + app.selection.h +
        ' selection — floor, walls, doors and objects — as a reusable prefab. ' +
        'Stamps are kept across levels, so build a library of the pieces you reuse.'));
      UI.modal('Save Selection as Stamp', box, [
        { label: 'Cancel' },
        { label: 'Save Stamp', primary: true, onClick: function () {
            if (!name.value.trim()) return false;
            var st = root.LVL.Stamps.capture(app, app.selection, name.value.trim());
            if (!st) { toast('Nothing in the selection to save', 'err'); return; }
            app.activeStamp = st.id;
            app.stampRot = 0;
            app.setTool('stamp');
            UI.buildStamps(app);
            toast('Saved stamp "' + st.name + '"', 'ok');
          } }
      ]);
    },

    shareCopy: async function () {
      var str;
      try {
        str = await IO.encodeShare(app.store.level);
      } catch (err) {
        toast('Could not create share string: ' + err.message, 'err');
        return;
      }
      try {
        await navigator.clipboard.writeText(str);
        var kb = str.length > 1024 ? (str.length / 1024).toFixed(1) + ' KB' : str.length + ' chars';
        toast('Share string copied (' + kb + ') — paste it anywhere', 'ok');
      } catch (e) {
        // Clipboard blocked (file:// origin, browser policy, etc.). Show the
        // string in a modal so the user can still copy it manually.
        var body = UI.el('div');
        body.appendChild(UI.el('p', null, 'Your browser blocked automatic copy. Copy the string below manually:'));
        var ta = UI.el('textarea');
        ta.value = str;
        ta.rows = 8;
        ta.readOnly = true;
        ta.style.cssText = 'width:100%;background:var(--bg);border:1px solid var(--line);' +
          'border-radius:5px;color:var(--text);padding:8px;font:11px/1.4 monospace;resize:vertical;';
        ta.addEventListener('click', function () { ta.select(); });
        body.appendChild(ta);
        body.appendChild(UI.el('p', 'hint',
          'Click the text above to select all, then copy (Ctrl+C / ⌘C).'));
        UI.modal('Share String', body, [{ label: 'Close', primary: true }]);
        setTimeout(function () { ta.focus(); ta.select(); }, 50);
      }
    },

    shareImport: function () {
      var body = UI.el('div');
      body.appendChild(UI.el('p', null,
        'Paste a share string below. The level it contains will replace whatever ' +
        'you have open, so save first if you want to keep your current work.'));
      var textarea = UI.el('textarea');
      textarea.rows = 6;
      textarea.style.cssText = 'width:100%;background:var(--bg);border:1px solid var(--line);' +
        'border-radius:5px;color:var(--text);padding:8px;resize:vertical;font:12px/1.5 monospace;';
      textarea.placeholder = 'v1:eJwty...';
      body.appendChild(textarea);
      body.appendChild(UI.el('p', 'hint',
        'A share string is the entire level compressed into a portable block of text. ' +
        'Use Copy Share String to create one, then paste it into a message, a note, ' +
        'or a URL to share a level without any files.'));
      UI.modal('Import Shared Level', body, [
        { label: 'Cancel' },
        { label: 'Import', primary: true, onClick: function () {
            var raw = textarea.value.trim();
            if (!raw) { toast('Paste a share string first', 'err'); return false; }
            IO.decodeShare(raw).then(function (json) {
              adoptLevel(IO.deserialize(json, 'shared level'), 'Shared import');
            }).catch(function (err) {
              toast('Could not import: ' + err.message, 'err');
            });
            return true;
          } }
      ]);
      setTimeout(function () { textarea.focus(); textarea.select(); }, 50);
    },

    shortcuts: function () {
      var rows = [
        ['Tools', 'V select · B paint · E erase · F fill · K pick'],
        ['Shapes', 'R room · T ring · O round room · I round ring · C corridor · G polygon'],
        ['Structure', 'W wall · D door · P place object · N tag room · S stamp'],
        ['Brush', '[ and ] resize'],
        ['Navigate', 'Middle-drag or right-drag or Space+drag pans · Wheel zooms · Home fits · On a tablet: two-finger drag pans, pinch zooms'],
        ['Floors', 'PageUp / PageDown · \\ toggles the floor below'],
        ['Edit', 'Ctrl+Z undo · Ctrl+Shift+Z redo · Ctrl+A select all · Ctrl+D duplicate · Del clears'],
        ['File', 'Ctrl+N new · Ctrl+O open · Ctrl+S save · Ctrl+E export · Ctrl+K check'],
        ['While drawing', 'Shift constrains · Alt auto-routes a corridor · Tab flips its elbow · Enter fills a polygon · R rotates a stamp'],
        ['Generate', 'Ctrl+G seeded layout']
      ];
      var tbl = '<table class="kbdtable">' + rows.map(function (r) {
        return '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>';
      }).join('') + '</table>';
      UI.modal('Keyboard Shortcuts', tbl, [{ label: 'Close', primary: true }]);
    },

    about: function () {
      UI.modal('About &amp; the Unreal Pipeline',
        '<h4>How a map becomes an Unreal level</h4>' +
        '<ul>' +
        '<li>You paint <b>floor cells</b>. Walls are not painted — they are derived on the ' +
        '<b>edges</b> where floor meets empty space, so drawing a room gives you its walls for free.</li>' +
        '<li>The <b>Wall</b> tool adds interior partitions or knocks holes through. ' +
        'The <b>Door</b> tool cuts an opening into a wall edge.</li>' +
        '<li><b>Export</b> writes a JSON file where every piece already carries a final ' +
        'world transform in centimetres and a yaw in degrees. Unreal does no geometry maths.</li>' +
        '</ul>' +
        '<h4>In Unreal</h4>' +
        '<pre>Window &gt; Developer Tools &gt; Output Log, then the Cmd dropdown &gt; Python\n\n' +
        'import kwiktiles_import as L\n' +
        'L.import_level(r"C:/path/to/my_level.unreal.json")</pre>' +
        '<p>Meshes are chosen by a mapping table (<code>mapping.json</code>) that pairs each ' +
        'piece name with an asset path, so you point it at whichever kit you own rather than ' +
        'the exporter guessing. Run <code>L.write_mapping_stub(...)</code> to generate a ' +
        'starter table listing exactly the pieces your level uses.</p>' +
        '<h4>Axes</h4>' +
        '<p>Screen-right becomes Unreal <code>+Y</code>; screen-down becomes <code>-X</code>. ' +
        'Coordinates are anchored to the level bounds so everything exports positive. ' +
        'The status bar shows the live Unreal position under your cursor.</p>' +
        '<p class="hint" style="margin-top:14px">KwikTiles — grid level designer with an Unreal export.</p>',
        [{ label: 'Close', primary: true }]);
    }
  };

  // ----------------------------------------------------------- menus
  function setupMenus() {
    var openMenu = null;
    function closeAll() {
      var ds = document.querySelectorAll('.dropdown');
      for (var i = 0; i < ds.length; i++) ds[i].classList.remove('open');
      var bs = document.querySelectorAll('.mbtn');
      for (var j = 0; j < bs.length; j++) bs[j].classList.remove('open');
      openMenu = null;
    }
    var mbtns = document.querySelectorAll('.mbtn');
    for (var i = 0; i < mbtns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          var name = btn.dataset.menu;
          var dd = document.querySelector('.dropdown[data-for="' + name + '"]');
          var wasOpen = openMenu === name;
          closeAll();
          if (!wasOpen) {
            dd.classList.add('open');
            btn.classList.add('open');
            dd.style.left = (btn.offsetLeft) + 'px';
            openMenu = name;
          }
        });
        btn.addEventListener('mouseenter', function () {
          if (!openMenu || openMenu === btn.dataset.menu) return;
          closeAll();
          var dd = document.querySelector('.dropdown[data-for="' + btn.dataset.menu + '"]');
          dd.classList.add('open'); btn.classList.add('open');
          dd.style.left = btn.offsetLeft + 'px';
          openMenu = btn.dataset.menu;
        });
      })(mbtns[i]);
    }
    document.addEventListener('click', closeAll);

    var acts = document.querySelectorAll('[data-act]');
    for (var k = 0; k < acts.length; k++) {
      (function (b) {
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          closeAll();
          var fn = actions[b.dataset.act];
          if (fn) fn();
        });
      })(acts[k]);
    }

    // Safe bindings are now handled in boot() via safeBind
  }

  // ----------------------------------------------------------- boot
  function boot() {
    app.store = new root.LVL.Store(M.makeLevel());
    var cv = $('canvas');
    app.renderer = new root.LVL.Renderer(cv, app);
    app.renderer.resize();

    UI.initTips();
    UI.buildToolbar(app);
    UI.buildThemeSelect(app);
    UI.buildMaterials(app);
    UI.buildDoors(app);
    UI.buildEntities(app);
    setupMenus();
    setupCanvas();
    setupKeyboard();
    syncViewChecks();

    function safeBind(idStr, evt, handler) {
      var ids = idStr.split(',');
      for (var i = 0; i < ids.length; i++) {
        var el = $(ids[i].trim());
        if (el) {
          el.addEventListener(evt, handler);
          return;
        }
      }
    }

    safeBind('newBtn', 'click', actions['new']);
    safeBind('openBtn,btnOpen', 'click', actions.open);
    safeBind('saveBtn,btnSave', 'click', actions.save);
    safeBind('openFolderBtn', 'click', actions.open);
    safeBind('saveBtn', 'click', actions.save);
    safeBind('saveFolderBtn', 'click', actions.save);
    safeBind('genBtn', 'click', actions.generate);
    safeBind('validateBtn,btnValidate', 'click', actions.validate);
    safeBind('exportBtn,btnExport', 'click', actions.export);
    safeBind('pngBtn', 'click', actions.exportPng);
    safeBind('undoBtn,btnUndo', 'click', actions.undo);
    safeBind('redoBtn,btnRedo', 'click', actions.redo);
    safeBind('helpBtn', 'click', actions.shortcuts);
    
    function notImplemented() { toast('Not implemented in KwikTiles yet', 'err'); }
    safeBind('actorEditorBtn', 'click', notImplemented);
    safeBind('svgBtn', 'click', notImplemented);
    safeBind('isoBtn', 'click', notImplemented);
    safeBind('shareBtn', 'click', actions.shareCopy);
    safeBind('undoHistoryBtn', 'click', notImplemented);
    safeBind('themeSelect,themeSel', 'change', function () { app.setTheme(this.value); });
    safeBind('resizeBtn', 'click', function () {
      var gw = parseInt($('gw') ? $('gw').value : 48, 10);
      var gh = parseInt($('gh') ? $('gh').value : 32, 10);
      app.setStatus('Grid resized to ' + gw + 'x' + gh);
    });
    safeBind('encloseRooms,autoWall', 'change', function () { app.encloseRooms = this.checked; });
    safeBind('showGrid', 'change', function () { app.renderer.showGrid = this.checked; app.requestDraw(); });
    safeBind('onion', 'change', function () { app.renderer.showBelow = this.checked; app.requestDraw(); });

    if ($('brushSize')) $('brushSize').addEventListener('input', function () {
      app.brushSize = +this.value; syncBrush();
    });
    if ($('eraseMode')) $('eraseMode').addEventListener('change', function () { app.eraseMode = this.checked; });
    if ($('encloseRooms')) $('encloseRooms').addEventListener('change', function () { app.encloseRooms = this.checked; });
    if ($('smartFurnish')) $('smartFurnish').addEventListener('change', function () { app.smartFurnish = this.checked; });
    if ($('entityRot')) $('entityRot').addEventListener('change', function () { app.entityRot = +this.value; });
    if ($('levelName')) $('levelName').addEventListener('change', function () {
      app.store.mutateMeta('Rename', function (l) { l.name = $('levelName').value || 'Untitled Level'; });
      app.refresh();
    });
    if ($('mapName')) $('mapName').addEventListener('change', function () {
      app.store.mutateMeta('Rename', function (l) { l.name = $('mapName').value || 'Untitled Level'; });
      app.refresh();
    });

    root.addEventListener('resize', function () {
      app.renderer.resize();
      app.requestDraw();
    });

    app.store.on(function () {
      showDirty(app.store.dirty);
    });

    app.setTool('room');
    app.setMaterial(T.defaultMaterial(app.store.level.theme));
    UI.bindMobileUI(app);

    // Project-specific entity kinds, if this project defines any.
    IO.loadEntityDefs().then(function (n) {
      if (!n) return;
      UI.buildEntities(app);
      app.setStatus('Loaded ' + n + ' entity definition(s) from entities.json');
    });

    // Detect the launcher's project API. Purely additive — if it is not there
    // the file-picker paths stay in use and nothing below changes.
    IO.probeServer().then(function (ok) {
      if (!ok) return;
      $('statusText').textContent = 'Project folder ready — Ctrl+S saves to projects/';
      // Relabel via the text node so the <kbd> shortcut chip survives.
      var hint = document.querySelector('[data-act="save"]');
      if (hint && hint.firstChild && hint.firstChild.nodeType === 3)
        hint.firstChild.nodeValue = 'Save to Project Folder';
    });

    // ---- Shared level via URL hash. A share link is explicit intent
    //        and takes priority over an autosave restore. ----
    var hash = root.location.hash;
    if (hash && IO.detectShareString(hash.substring(1))) {
      IO.decodeShare(hash.substring(1)).then(function (json) {
        adoptLevel(IO.deserialize(json, 'shared link'), 'Shared link');
        root.location.hash = '';   // one-shot import — clear so refresh doesn't re-import
        toast('Loaded shared level', 'ok');
      }).catch(function (err) {
        toast('Could not load shared level: ' + err.message, 'err');
      });
      app.renderer.centerOn(null);
    } else {

      // Offer to restore an autosave rather than silently clobbering it.
      var saved = IO.loadAutosave();
      if (saved && saved.level && countCells(saved.level) > 0) {
        var mins = Math.round((Date.now() - saved.at) / 60000);
        var when = mins < 1 ? 'less than a minute ago' : mins + ' minute(s) ago';
        UI.modal('Restore your last session?',
          '<p>An autosave of <b>' + escapeHtml(saved.level.name) + '</b> from ' + when +
          ' was found (' + countCells(saved.level).toLocaleString() + ' tiles).</p>' +
          '<p class="hint">Autosave runs every 20 seconds while you work and only ever keeps the most recent state.</p>',
          [
            { label: 'Start Fresh', onClick: function () { IO.clearAutosave(); } },
            { label: 'Restore', primary: true, onClick: function () {
                adoptLevel(saved.level);
                toast('Session restored', 'ok');
              } }
          ]);
      } else {
        app.renderer.centerOn(null);
      }
    }

    updateZoomReadout();
    app.refresh();

    setInterval(function () {
      if (app.store.dirty) IO.autosave(app.store.level);
    }, 20000);

    root.addEventListener('beforeunload', function (e) {
      if (!app.store.dirty) return;
      IO.autosave(app.store.level);
      e.preventDefault();
      e.returnValue = '';
    });
  }

  function countCells(lvl) {
    var n = 0;
    for (var i = 0; i < lvl.floors.length; i++) n += Object.keys(lvl.floors[i].cells).length;
    return n;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  root.LVL.actions = actions;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(this);
