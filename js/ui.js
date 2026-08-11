/* KwikTiles — UI construction and modals.
 * Kept apart from main.js so the wiring (main) and the widgets (here) can be
 * read independently. Everything here takes the `app` object and mutates DOM.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model, T = root.LVL.Themes;

  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // -------------------------------------------------------- tool icons
  var ICONS = {
    cursor:       '<path d="M4 2l7 16 2.2-6.4L20 9.4z"/>',
    brush:        '<path d="M3 17c3 1 5-1 5-3M9.5 13.5l7-7a2 2 0 013 3l-7 7-4 1z"/>',
    eraser:       '<path d="M4 15l6-6 6 6-3 3H7zM10 21h9"/>',
    fill:         '<path d="M6 4l8 8-6 6-6-6zM18 13c1.5 2 2.5 3 2.5 4a2.5 2.5 0 01-5 0c0-1 1-2 2.5-4z"/>',
    picker:       '<path d="M18 3l3 3-9 9-4 1 1-4zM4 20l3-3"/>',
    rect:         '<rect x="3.5" y="5.5" width="17" height="13" rx="1"/>',
    rectOutline:  '<rect x="3.5" y="5.5" width="17" height="13" rx="1"/><rect x="7.5" y="9" width="9" height="6"/>',
    ellipse:      '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>',
    ellipseOutline:'<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/><ellipse cx="12" cy="12" rx="4.5" ry="3"/>',
    corridor:     '<path d="M4 4v9a3 3 0 003 3h13M4 20h3"/>',
    polygon:      '<path d="M12 3l8 6-3 10H7L4 9z"/>',
    wall:         '<path d="M3 7h18M3 12h18M3 17h18M9 7v5M15 12v5M9 17v0"/>',
    door:         '<path d="M6 20V5l9-2v18zM13 12h.01M6 20h12"/>',
    entity:       '<circle cx="12" cy="10" r="3"/><path d="M12 13v8M8 21h8"/>',
    stamp:        '<path d="M8 3h8v5l2 3v3H6v-3l2-3zM4 17h16v4H4z"/>'
  };

  function svgIcon(name) {
    return '<svg viewBox="0 0 24 24">' + (ICONS[name] || ICONS.cursor) + '</svg>';
  }

  // -------------------------------------------------------- tooltips & tips
  var TOOL_TIPS = {
    brush:"Pencil — paint tiles with the selected type (drag to fill a stroke).",
    pencil:"Pencil — paint tiles with the selected type (drag to fill a stroke).",
    eraser:"Eraser — clear tiles back to empty.",
    room:"Room — drag a rectangle: wall ring + floor interior.",
    ellipse:"Round Room — drag an ellipse room.",
    corridor:"Corridor — drag an L-shaped hallway; its flanks auto-wall.",
    wall:"Wall Line — drag a straight wall line between two points.",
    fill:"Fill — click to flood-fill the contiguous same-tile area.",
    entity:"Object — place the selected actor or structural item.",
    object:"Object — place the selected actor or structural item.",
    select:"Select — click an object; drag box to select; Del to clear.",
    stamp:"Stamp — drop the selected saved region at the cursor.",
    autocorridor:"Auto-Corr — click two points to route a corridor around walls/rooms.",
    region:"Note / Region — drag a region to tag or annotate.",
    note:"Note — click a tile to add an annotation.",
    raise_terrain:"Raise Terrain — click a tile to raise its elevation.",
    lower_terrain:"Lower Terrain — click a tile to lower its elevation.",
    pan:"Pan — click and drag to pan canvas view."
  };

  function initTips() {
    var tipEl = null;
    function ensure() {
      if (!tipEl) { tipEl = el('div', 'tip'); document.body.appendChild(tipEl); }
      return tipEl;
    }
    function place(target) {
      var txt = target.getAttribute('data-tip');
      if (!txt) return;
      var t = ensure();
      t.textContent = txt;
      t.classList.add('show');
      var r = target.getBoundingClientRect();
      var tr = t.getBoundingClientRect();
      var x = r.left + r.width / 2 - tr.width / 2;
      var y = r.top - tr.height - 8;
      if (y < 6) y = r.bottom + 8;
      x = Math.max(6, Math.min(window.innerWidth - tr.width - 6, x));
      y = Math.max(6, Math.min(window.innerHeight - tr.height - 6, y));
      t.style.left = x + 'px';
      t.style.top = y + 'px';
    }
    function hide() { if (tipEl) tipEl.classList.remove('show'); }
    document.addEventListener('mouseover', function (e) {
      var target = e.target.closest && e.target.closest('[data-tip]');
      if (target) place(target); else hide();
    });
    document.addEventListener('mouseout', function (e) {
      var target = e.target.closest && e.target.closest('[data-tip]');
      if (target) {
        var to = e.relatedTarget;
        if (!to || !(to.closest && to.closest('[data-tip]') === target)) hide();
      }
    });
  }

  /* Draw order for the palette. Related tools sit adjacent so the two-column
   * grid clusters them: pointer/paint, then shapes, then structure, then
   * placement. Read against LVL.Tools rather than duplicating tool data — a
   * hand-kept copy of this list is what silently hid Ring, Polygon and Door. */
  var TOOL_ORDER = [
    'select', 'brush', 'eraser', 'fill', 'picker',
    'room', 'roomOutline', 'ellipse', 'ellipseOutline', 'corridor', 'polygon',
    'wall', 'door',
    'entity', 'region', 'stamp'
  ];

  function buildToolbar(app) {
    var tl = $('toolList');
    if (!tl) return;
    tl.innerHTML = '';
    TOOL_ORDER.forEach(function (id) {
      var t = root.LVL.Tools[id];
      if (!t) return;
      var b = el('button', 'tool');
      b.innerHTML = '<span class="ic">' + svgIcon(t.icon) + '</span>' +
                    '<span class="nm">' + t.label + '</span>';
      b.setAttribute('data-tip', TOOL_TIPS[id] || t.hint || t.label);
      b.title = t.label + (t.key ? '  (' + t.key + ')' : '') + (t.hint ? '\n' + t.hint : '');
      b.dataset.tool = id;
      b.addEventListener('click', function () { app.setTool(id); });
      tl.appendChild(b);
    });
  }

  function syncToolbar(app) {
    var sidebarBtns = $('toolList') ? $('toolList').querySelectorAll('.tool') : [];
    for (var i = 0; i < sidebarBtns.length; i++) {
      var toolId = sidebarBtns[i].dataset.tool;
      var active = app.toolId === toolId || (app.toolId === 'brush' && toolId === 'pencil') ||
                   (app.toolId === 'entity' && toolId === 'object') ||
                   (app.toolId === 'region' && toolId === 'note');
      sidebarBtns[i].classList.toggle('sel', active);
      sidebarBtns[i].classList.toggle('active', active);
      sidebarBtns[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    var t = root.LVL.Tools[app.toolId];
    if ($('toolHint')) $('toolHint').textContent = t ? t.hint : '';
    if ($('canvas')) $('canvas').classList.toggle('edge-tool', !!(t && t.edgeMode));

    if ($('panelMaterial')) {
      var showMat = ['brush', 'fill', 'room', 'roomOutline', 'ellipse',
                     'ellipseOutline', 'corridor', 'polygon', 'picker'].indexOf(app.toolId) >= 0;
      $('panelMaterial').classList.toggle('hidden', !showMat);
      $('panelBrush').classList.toggle('hidden',
        ['brush', 'eraser', 'roomOutline', 'ellipseOutline', 'corridor',
         'room', 'ellipse', 'polygon'].indexOf(app.toolId) < 0);
      $('panelDoors').classList.toggle('hidden', app.toolId !== 'door');
      $('panelEntities').classList.toggle('hidden', app.toolId !== 'entity');
      $('panelStamps').classList.toggle('hidden', app.toolId !== 'stamp');
    }
    if (app.toolId === 'stamp' && typeof buildStamps === 'function') buildStamps(app);
  }

  // ---------------------------------------------------------- mobile bar
  var _mobileActive = false;
  function isMobile() { return window.innerWidth <= 767; }

  function bindMobileUI(app) {
    var mb = document.getElementById('mobileBar');
    var ov = document.getElementById('mobileOverlay');
    if (!mb || !ov) return;

    function closePanels() {
      document.getElementById('left').classList.remove('open');
      document.getElementById('inspector').classList.remove('open');
      ov.classList.remove('show');
    }

    // Panel toggle buttons
    var leftBtn = document.getElementById('mobLeftBtn');
    var rightBtn = document.getElementById('mobRightBtn');
    leftBtn.addEventListener('click', function () {
      document.getElementById('left').classList.toggle('open');
      ov.classList.toggle('show', document.getElementById('left').classList.contains('open') || document.getElementById('inspector').classList.contains('open'));
    });
    rightBtn.addEventListener('click', function () {
      document.getElementById('inspector').classList.toggle('open');
      ov.classList.toggle('show', document.getElementById('left').classList.contains('open') || document.getElementById('inspector').classList.contains('open'));
    });
    ov.addEventListener('click', closePanels);

    // Undo/redo
    document.getElementById('mobUndoBtn').addEventListener('click', function () { if (root.LVL.actions) root.LVL.actions.undo(); });
    document.getElementById('mobRedoBtn').addEventListener('click', function () { if (root.LVL.actions) root.LVL.actions.redo(); });

    // Close panels when tapping the canvas
    var stage = document.getElementById('stage');
    if (stage) {
      stage.addEventListener('pointerdown', function () {
        if (isMobile()) closePanels();
      });
    }

    // Resize handler: close panels when crossing the breakpoint
    window.addEventListener('resize', function () {
      if (!isMobile()) {
        closePanels();
      }
    });
  }

  function syncMobileUI(app) {
    if (!isMobile()) return;
    var nameEl = document.getElementById('mobToolName');
    if (!nameEl) return;
    var id = app.toolId;
    var t = root.LVL.Tools[id];
    nameEl.textContent = t ? t.label : (id || '');
  }


  // ---------------------------------------------------------- theme UI
  function buildThemeSelect(app) {
    var sel = $('themeSelect');
    sel.innerHTML = '';
    T.order.forEach(function (id) {
      var o = el('option', null, T.get(id).name);
      o.value = id;
      sel.appendChild(o);
    });
    sel.value = app.store.level.theme;
    sel.addEventListener('change', function () { app.setTheme(sel.value); });
  }

  function buildMaterials(app) {
    var wraps = [$('materialList'), $('paintList')].filter(Boolean);
    var theme = T.get(app.store.level.theme);
    wraps.forEach(function (wrap) {
      wrap.innerHTML = '';
      theme.materials.forEach(function (m) {
        var b = el('div', 'tool' + (m.id === app.material ? ' sel active' : ''));
        b.setAttribute('data-tip', 'Paint as ' + m.name + '.');
        var sw = el('span', 'sw'); sw.style.background = m.color;
        b.appendChild(sw);
        b.appendChild(el('span', null, m.name));
        b.addEventListener('click', function () {
          app.setMaterial(m.id);
          if (app.toolId === 'select' || app.toolId === 'entity' || app.toolId === 'object') app.setTool('brush');
          buildMaterials(app);
        });
        wrap.appendChild(b);
      });
    });
  }

  function buildDoors(app) {
    var wrap = $('doorList');
    if (!wrap) return;
    wrap.innerHTML = '';
    M.DOOR_KINDS.forEach(function (k) {
      var d = M.EDGE_KINDS[k];
      var b = el('button', 'chip' + (k === app.doorKind ? ' active' : ''), d.label);
      b.title = d.label + (d.solid ? ' — blocks movement' : ' — passable') +
                '\nExports as "' + app.store.level.theme + '/' + k + '"';
      b.addEventListener('click', function () { app.doorKind = k; buildDoors(app); });
      wrap.appendChild(b);
    });
  }

  /* Entity buttons render their own icon into a mini canvas — same draw code
   * as the map, so the palette can never drift from what gets placed. */
  function buildEntities(app) {
    var wrap = $('entityList');
    if (wrap) {
      wrap.innerHTML = '';
      M.ENTITY_CATS.forEach(function (cat) {
        var kinds = Object.keys(M.ENTITY_KINDS).filter(function (k) {
          return M.ENTITY_KINDS[k].cat === cat.id;
        });
        if (!kinds.length) return;
        var box = el('div', 'ecat');
        box.appendChild(el('h4', null, cat.label));
        var grid = el('div', 'egrid');
        kinds.forEach(function (k) {
          var def = M.ENTITY_KINDS[k];
          var b = el('button', 'ebtn' + (k === app.entityKind ? ' active' : ''));
          b.title = def.label;
          var cv = document.createElement('canvas');
          var px = 44;
          cv.width = px; cv.height = px;
          var ctx = cv.getContext('2d');
          root.LVL.Icons.draw(ctx, { kind: k, x: 0, y: 0, rot: 0 },
                              px / 2, px / 2, px * 0.86, T.get(app.store.level.theme).palette);
          b.appendChild(cv);
          b.addEventListener('click', function () {
            app.entityKind = k;
            app.setTool('entity');
            buildEntities(app);
          });
          grid.appendChild(b);
        });
        box.appendChild(grid);
        wrap.appendChild(box);
      });
    }

    var ol = $('objList');
    if (ol) {
      ol.innerHTML = '';
      var groups = [
        { title: 'Structural', kinds: ['door', 'secret_door', 'portcullis', 'stairs_up', 'stairs_down', 'ladder'] },
        { title: 'Actors', kinds: ['spawn_player', 'spawn_enemy', 'chest', 'light', 'npc', 'trigger', 'zone', 'marker'] }
      ];
      groups.forEach(function (g) {
        var hd = el('div', 'grp', g.title); ol.appendChild(hd);
        var tbl = el('div', 'objtbl');
        g.kinds.forEach(function (k) {
          var def = M.ENTITY_KINDS[k] || { label: k, cat: 'meta' };
          var item = el('div', 'tool' + (app.entityKind === k && (app.toolId === 'entity' || app.toolId === 'object') ? ' sel active' : ''));
          item.setAttribute('data-tip', (def.label || k) + ' — click to place.');
          item.innerHTML = '<span class="ic">⚑</span><span>' + (def.label || k) + '</span>';
          item.onclick = function () {
            app.entityKind = k;
            app.setTool('entity');
            buildEntities(app);
          };
          tbl.appendChild(item);
        });
        ol.appendChild(tbl);
      });
    }
  }

  // --------------------------------------------------------- floor tabs
  function buildFloorTabs(app) {
    var wrap = $('floorTabs') || $('floorList');
    if (!wrap) return;
    wrap.innerHTML = '';
    var lvl = app.store.level;
    lvl.floors.forEach(function (f, i) {
      var b = el('button', 'ftab' + (i === lvl.activeFloor ? ' active' : ''));
      b.appendChild(el('span', null, f.name));
      b.appendChild(el('span', 'elev', (f.elevation / 100).toFixed(1) + 'm'));
      b.title = f.name + ' — elevation ' + f.elevation + 'cm\nDouble-click to rename or set elevation.';
      b.addEventListener('click', function () { app.setFloor(i); });
      b.addEventListener('dblclick', function () { floorDialog(app, i); });
      wrap.appendChild(b);
    });
    var add = el('button', 'ftab-add', '+');
    add.title = 'Add a floor above';
    add.addEventListener('click', function () { app.addFloor(); });
    wrap.appendChild(add);
  }

  // -------------------------------------------------------------- stats
  function updateStats(app) {
    var s = root.LVL.Export.stats(app.store.level);
    var lvl = app.store.level;
    var b = M.levelBounds(lvl);
    var body = $('statsBody') || $('stats');
    if (!body) return;
    body.innerHTML = '';
    function row(k, v) {
      body.appendChild(el('dt', null, k));
      body.appendChild(el('dd', null, v));
    }
    row('Floors', s.floors);
    row('Tiles', s.cells.toLocaleString());
    row('Rooms', s.rooms);
    row('Wall pieces', s.walls.toLocaleString());
    row('Openings', s.doors);
    row('Objects', s.entities);
    if (b) {
      row('Grid extent', b.w + ' × ' + b.h);
      row('World size', ((b.h * lvl.grid.cellSize) / 100).toFixed(1) + ' × ' +
                        ((b.w * lvl.grid.cellSize) / 100).toFixed(1) + ' m');
    }
  }

  // ---------------------------------------------------------- inspector
  function showInspector(app, target) {
    var body = $('inspectBody') || $('inspector');
    if (!body) return;
    body.innerHTML = '';
    body.className = '';
    if (!target) {
      body.className = 'empty';
      body.textContent = 'Nothing selected. Shift-click an object with the Place tool, or use Tag Room.';
      return;
    }
    if (target.type === 'entity') entityInspector(app, body, target.entity);
    else if (target.type === 'region') regionInspector(app, body, target.region);
  }

  function field(parent, label, node) {
    var f = el('div', 'field');
    f.appendChild(el('label', null, label));
    f.appendChild(node);
    parent.appendChild(f);
    return node;
  }

  function entityInspector(app, body, ent) {
    var def = M.ENTITY_KINDS[ent.kind] || { label: ent.kind, cat: 'meta' };
    body.appendChild(el('h4', null, def.label));
    body.lastChild.style.cssText = 'margin:0 0 9px;font-size:12.5px;color:var(--accent);';

    var name = field(body, 'Name (optional)', el('input'));
    name.type = 'text'; name.value = ent.name || '';
    name.placeholder = 'e.g. "Throne Room Entry"';
    name.addEventListener('change', function () {
      app.store.updateEntity(ent.id, { name: name.value || undefined });
      app.refresh();
    });

    var rot = field(body, 'Rotation', el('select'));
    [0, 90, 180, 270].forEach(function (r) {
      var o = el('option', null, r + '°'); o.value = r; rot.appendChild(o);
    });
    rot.value = ent.rot || 0;
    rot.addEventListener('change', function () {
      app.store.updateEntity(ent.id, { rot: +rot.value }); app.refresh();
    });

    // Stairs need a destination floor, and it is the single most forgotten step.
    if (def.cat === 'traversal' && ent.kind !== 'pit') {
      var sel = field(body, 'Leads to floor', el('select'));
      var none = el('option', null, '— not linked —'); none.value = '';
      sel.appendChild(none);
      app.store.level.floors.forEach(function (f, i) {
        if (f.id === app.store.floor().id) return;
        var o = el('option', null, f.name + '  (' + (f.elevation / 100).toFixed(1) + 'm)');
        o.value = f.id;
        sel.appendChild(o);
      });
      sel.value = (ent.link && ent.link.floorId) || '';
      sel.addEventListener('change', function () {
        if (!sel.value) { app.store.updateEntity(ent.id, { link: undefined }); }
        else {
          var cur = ent.link || {};
          app.store.updateEntity(ent.id, {
            link: { floorId: sel.value, x: cur.x == null ? ent.x : cur.x,
                    y: cur.y == null ? ent.y : cur.y }
          });
        }
        app.refresh();
      });

      var lx = el('div');
      lx.style.cssText = 'display:flex;gap:6px;';
      var ix = el('input'), iy = el('input');
      ix.type = 'number'; iy.type = 'number';
      ix.value = (ent.link && ent.link.x != null) ? ent.link.x : ent.x;
      iy.value = (ent.link && ent.link.y != null) ? ent.link.y : ent.y;
      ix.title = 'Arrival column on the destination floor';
      iy.title = 'Arrival row on the destination floor';
      function updLink() {
        if (!ent.link || !ent.link.floorId) return;
        app.store.updateEntity(ent.id, {
          link: { floorId: ent.link.floorId, x: +ix.value, y: +iy.value }
        });
        app.refresh();
      }
      ix.addEventListener('change', updLink);
      iy.addEventListener('change', updLink);
      lx.appendChild(ix); lx.appendChild(iy);
      field(body, 'Arrival cell (x, y)', lx);
    }

    // Declared parameters get real typed inputs; anything else the entity
    // carries falls through to the free-form editor below.
    if (def.params && def.params.length) {
      var hdr = el('div', null, 'Parameters');
      hdr.style.cssText = 'font-size:10px;letter-spacing:.08em;text-transform:uppercase;' +
        'color:var(--text-mute);margin:14px 0 7px;';
      body.appendChild(hdr);
      def.params.forEach(function (p) {
        var cur = (ent.props && ent.props[p.key] != null) ? ent.props[p.key] : p['default'];
        var input;
        if (p.type === 'bool') {
          var line = el('label', 'checkline');
          input = el('input'); input.type = 'checkbox'; input.checked = !!cur;
          line.appendChild(input);
          line.appendChild(el('span', null, p.label));
          line.style.marginBottom = '8px';
          body.appendChild(line);
        } else if (p.type === 'choice') {
          input = el('select');
          (p.options || []).forEach(function (o) {
            var op = el('option', null, String(o)); op.value = o; input.appendChild(op);
          });
          input.value = cur;
          field(body, p.label, input);
        } else {
          input = el('input');
          input.type = p.type === 'number' ? 'number' : 'text';
          input.value = cur == null ? '' : cur;
          field(body, p.label, input);
        }
        input.addEventListener('change', function () {
          var props = {};
          for (var k in (ent.props || {})) props[k] = ent.props[k];
          props[p.key] = p.type === 'bool' ? input.checked
                       : p.type === 'number' ? (+input.value || 0)
                       : input.value;
          app.store.updateEntity(ent.id, { props: props });
          app.refresh();
        });
      });
    }
    if (def.bp) {
      var bpNote = el('p', 'hint', 'Spawns Blueprint: ' + def.bp);
      bpNote.style.wordBreak = 'break-all';
      body.appendChild(bpNote);
    }

    var extraKeys = Object.keys(ent.props || {}).filter(function (k) {
      return !(def.params || []).some(function (p) { return p.key === k; });
    });
    var notes = field(body, 'Extra data (key=value per line)', el('textarea'));
    notes.rows = 2;
    notes.style.cssText = 'width:100%;background:var(--bg);border:1px solid var(--line);' +
      'border-radius:5px;color:var(--text);padding:6px 8px;font:12px ui-monospace,Menlo,monospace;resize:vertical;';
    notes.placeholder = 'difficulty=hard';
    notes.value = extraKeys.map(function (k) { return k + '=' + ent.props[k]; }).join('\n');
    notes.addEventListener('change', function () {
      var p = {};
      // keep the declared params, replace only the free-form extras
      (def.params || []).forEach(function (d) {
        if (ent.props && ent.props[d.key] != null) p[d.key] = ent.props[d.key];
      });
      notes.value.split('\n').forEach(function (line) {
        var i = line.indexOf('=');
        if (i > 0) p[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      });
      app.store.updateEntity(ent.id, { props: p });
      app.refresh();
    });

    var rowb = el('div', 'btnrow');
    var goto = el('button', null, 'Centre View');
    goto.addEventListener('click', function () {
      app.renderer.centerOn({ minX: ent.x - 6, minY: ent.y - 6, w: 13, h: 13 });
      app.requestDraw();
    });
    var del = el('button', 'danger', 'Delete');
    del.addEventListener('click', function () {
      app.store.removeEntityAt(ent.x, ent.y);
      app.inspectTarget = null;
      app.refresh();
    });
    rowb.appendChild(goto); rowb.appendChild(del);
    body.appendChild(rowb);
  }

  function regionInspector(app, body, region) {
    body.appendChild(el('h4', null, 'Room Tag'));
    body.lastChild.style.cssText = 'margin:0 0 9px;font-size:12.5px;color:var(--accent);';

    var name = field(body, 'Room name', el('input'));
    name.type = 'text'; name.value = region.name || '';
    name.addEventListener('change', function () {
      app.store.updateRegion(region.id, { name: name.value }); app.refresh();
    });

    var tags = field(body, 'Tags (comma separated)', el('input'));
    tags.type = 'text';
    tags.value = (region.tags || []).join(', ');
    tags.placeholder = 'boss, lit, no-spawn';
    tags.addEventListener('change', function () {
      var t = tags.value.split(',').map(function (s) { return s.trim(); })
                        .filter(function (s) { return s; });
      app.store.updateRegion(region.id, { tags: t }); app.refresh();
    });

    var info = el('p', 'hint', 'Covers ' + region.w + ' × ' + region.h +
      ' cells at (' + region.x + ', ' + region.y + '). Name and tags are written into the export.');
    body.appendChild(info);

    var rowb = el('div', 'btnrow');
    var del = el('button', 'danger', 'Delete Tag');
    del.addEventListener('click', function () {
      app.store.removeRegion(region.id);
      app.inspectTarget = null;
      app.refresh();
    });
    rowb.appendChild(del);
    body.appendChild(rowb);
  }

  // ------------------------------------------------------------- modal
  function modal(title, bodyNode, buttons) {
    var rootEl = $('modalRoot');
    $('modalTitle').textContent = title;
    var body = $('modalBody');
    body.innerHTML = '';
    if (typeof bodyNode === 'string') body.innerHTML = bodyNode;
    else body.appendChild(bodyNode);
    var foot = $('modalFooter');
    foot.innerHTML = '';
    (buttons || [{ label: 'Close' }]).forEach(function (b) {
      var btn = el('button', b.primary ? 'primary' : null, b.label);
      btn.addEventListener('click', function () {
        if (!b.onClick || b.onClick() !== false) close();
      });
      foot.appendChild(btn);
    });
    rootEl.classList.remove('hidden');
    function close() { rootEl.classList.add('hidden'); }
    $('modalClose').onclick = close;
    rootEl.querySelector('.modal-backdrop').onclick = close;
    var first = body.querySelector('input, select, textarea');
    if (first) setTimeout(function () { first.focus(); first.select && first.select(); }, 30);
    return close;
  }

  function closeModal() { $('modalRoot').classList.add('hidden'); }

  // ------------------------------------------------------ floor dialog
  function floorDialog(app, index) {
    var f = app.store.level.floors[index];
    var box = el('div');
    var name = field(box, 'Floor name', el('input'));
    name.type = 'text'; name.value = f.name;
    var elev = field(box, 'Elevation (cm above origin)', el('input'));
    elev.type = 'number'; elev.step = 10; elev.value = f.elevation;
    box.appendChild(el('p', 'hint',
      'Elevation becomes the Z of every piece on this floor in Unreal. ' +
      'Keep floors at least one wall height apart (' + app.store.level.wallHeight + 'cm) so they do not intersect.'));

    var btns = [
      { label: 'Cancel' },
      { label: 'Save', primary: true, onClick: function () {
          app.store.mutateMeta('Edit Floor', function (lvl) {
            lvl.floors[index].name = name.value || f.name;
            lvl.floors[index].elevation = +elev.value || 0;
          });
          app.refresh();
        } }
    ];
    if (app.store.level.floors.length > 1) {
      btns.unshift({ label: 'Delete Floor', onClick: function () {
        if (!confirm('Delete "' + f.name + '" and everything on it?')) return false;
        app.store.mutateMeta('Delete Floor', function (lvl) {
          lvl.floors.splice(index, 1);
          if (lvl.activeFloor >= lvl.floors.length) lvl.activeFloor = lvl.floors.length - 1;
        });
        app.refresh();
      } });
    }
    modal('Floor: ' + f.name, box, btns);
  }

  // ----------------------------------------------------- region prompt
  function regionPrompt(app, rect) {
    var box = el('div');
    var name = field(box, 'Room name', el('input'));
    name.type = 'text'; name.placeholder = 'e.g. Great Hall';
    var tags = field(box, 'Tags (comma separated)', el('input'));
    tags.type = 'text'; tags.placeholder = 'boss, lit, ambush';
    box.appendChild(el('p', 'hint',
      'Covers ' + rect.w + ' × ' + rect.h + ' cells. The export attaches this name and these tags ' +
      'to whichever room sits under the box, so Unreal can build encounter volumes from it.'));
    modal('Tag Room', box, [
      { label: 'Cancel' },
      { label: 'Add Tag', primary: true, onClick: function () {
          if (!name.value.trim()) return false;
          app.store.addRegion({
            name: name.value.trim(), x: rect.x, y: rect.y, w: rect.w, h: rect.h,
            tags: tags.value.split(',').map(function (s) { return s.trim(); })
                             .filter(function (s) { return s; })
          });
          app.refresh();
        } }
    ]);
  }

  /* Stamp palette. Each entry draws its own thumbnail from the stamp's cells,
   * so what you see in the list is the shape you are about to drop. */
  function buildStamps(app) {
    var wrap = $('stampList');
    if (!wrap) return;
    wrap.innerHTML = '';
    var stamps = root.LVL.Stamps.loadAll();
    if (!stamps.length) {
      wrap.appendChild(el('p', 'hint', 'No stamps yet.'));
      return;
    }
    stamps.forEach(function (st) {
      var row = el('button');
      row.style.cssText = 'display:flex;align-items:center;gap:9px;width:100%;padding:5px 7px;' +
        'border-radius:5px;border:1px solid ' +
        (st.id === app.activeStamp ? 'var(--accent)' : 'transparent') +
        ';margin-bottom:4px;text-align:left;color:var(--text-dim);';

      var cv = document.createElement('canvas');
      cv.width = 40; cv.height = 40;
      cv.style.cssText = 'flex:0 0 40px;border-radius:3px;background:var(--bg);';
      var ctx = cv.getContext('2d');
      var s = Math.max(1, Math.min(40 / Math.max(1, st.w), 40 / Math.max(1, st.h)));
      var offX = (40 - st.w * s) / 2, offY = (40 - st.h * s) / 2;
      st.cells.forEach(function (c) {
        ctx.fillStyle = T.materialColor(st.theme, c.m).color;
        ctx.fillRect(offX + c.x * s, offY + c.y * s, Math.ceil(s), Math.ceil(s));
      });
      row.appendChild(cv);

      var info = el('div');
      info.style.cssText = 'flex:1;min-width:0;';
      var nm = el('div', null, st.name);
      nm.style.cssText = 'color:var(--text);font-size:12px;overflow:hidden;' +
        'text-overflow:ellipsis;white-space:nowrap;';
      info.appendChild(nm);
      var sub = el('div', null, st.w + '×' + st.h + ' · ' + st.theme +
        (st.entities.length ? ' · ' + st.entities.length + ' obj' : ''));
      sub.style.cssText = 'font-size:10.5px;color:var(--text-mute);';
      info.appendChild(sub);
      row.appendChild(info);

      var del = el('span', null, '×');
      del.style.cssText = 'color:var(--text-mute);padding:0 4px;font-size:15px;';
      del.title = 'Delete this stamp';
      del.addEventListener('click', function (ev) {
        ev.stopPropagation();
        root.LVL.Stamps.remove(st.id);
        if (app.activeStamp === st.id) app.activeStamp = null;
        buildStamps(app);
      });
      row.appendChild(del);

      row.addEventListener('click', function () {
        app.activeStamp = st.id;
        app.stampRot = 0;
        app.setTool('stamp');
        buildStamps(app);
      });
      wrap.appendChild(row);
    });
  }

  // ---------------------------------------------------- project picker
  /* Shown instead of a file dialog when the launcher is running. Lists what
   * is actually in projects/ with enough detail to tell two levels apart. */
  function projectPicker(app, onOpen) {
    var IO = root.LVL.IO;
    var box = el('div');
    box.appendChild(el('p', 'hint', 'Projects folder: ' + (IO.server.projects || '')));
    var list = el('div');
    list.style.cssText = 'margin-top:10px;max-height:46vh;overflow-y:auto;';
    box.appendChild(list);
    list.appendChild(el('p', 'hint', 'Loading…'));

    var close = modal('Open Project', box, [
      { label: 'Cancel' },
      { label: 'Browse…', onClick: function () {
          root.LVL.actions.openFile();
        } }
    ]);

    IO.listProjects().then(function (items) {
      list.innerHTML = '';
      if (!items.length) {
        list.appendChild(el('p', 'hint',
          'No saved projects yet. Ctrl+S writes one here.'));
        return;
      }
      items.forEach(function (p) {
        var row = el('button');
        row.style.cssText = 'display:flex;align-items:center;gap:10px;width:100%;' +
          'padding:9px 11px;border-radius:6px;border:1px solid var(--line);' +
          'margin-bottom:5px;text-align:left;color:var(--text-dim);';
        row.onmouseenter = function () { row.style.background = 'var(--bg-hover)'; };
        row.onmouseleave = function () { row.style.background = 'none'; };

        var main = el('div');
        main.style.cssText = 'flex:1;min-width:0;';
        var title = el('div', null, p.title || p.name);
        title.style.cssText = 'color:var(--text);font-weight:550;';
        main.appendChild(title);
        var meta = p.broken
          ? 'unreadable file'
          : [p.theme, p.floors + ' floor' + (p.floors === 1 ? '' : 's'),
             (p.tiles || 0).toLocaleString() + ' tiles'].filter(Boolean).join(' · ');
        var sub = el('div', null, meta);
        sub.style.cssText = 'font-size:11px;color:var(--text-mute);';
        main.appendChild(sub);
        row.appendChild(main);

        var when = el('div', null, new Date(p.modified * 1000).toLocaleDateString());
        when.style.cssText = 'font-size:11px;color:var(--text-mute);white-space:nowrap;';
        row.appendChild(when);

        row.addEventListener('click', function () {
          IO.loadProject(p.name).then(function (res) {
            try {
              onOpen(IO.deserialize(res.json, p.name), p.name);
              close();
            } catch (err) {
              root.LVL.app.toast('Could not open: ' + err.message, 'err');
            }
          }).catch(function (err) {
            root.LVL.app.toast('Load failed: ' + err.message, 'err');
          });
        });
        list.appendChild(row);
      });
    }).catch(function (err) {
      list.innerHTML = '';
      list.appendChild(el('p', 'hint', 'Could not list projects: ' + err.message));
    });
  }

  root.LVL = root.LVL || {};
  root.LVL.UI = {
    $: $, el: el, field: field, projectPicker: projectPicker, buildStamps: buildStamps,
    buildToolbar: buildToolbar, syncToolbar: syncToolbar, initTips: initTips,
    buildThemeSelect: buildThemeSelect, buildMaterials: buildMaterials,
    buildDoors: buildDoors, buildEntities: buildEntities,
    buildFloorTabs: buildFloorTabs, updateStats: updateStats,
    showInspector: showInspector, modal: modal, closeModal: closeModal,
    bindMobileUI: bindMobileUI, syncMobileUI: syncMobileUI,
    floorDialog: floorDialog, regionPrompt: regionPrompt
  };
})(this);

