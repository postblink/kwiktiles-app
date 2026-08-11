/* KwikTiles — canvas renderer.
 * Viewport-culled: cost tracks what is on screen, not how big the map is, so
 * a 500x500 level pans as smoothly as a 20x20 one.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model, T = root.LVL.Themes;

  function Renderer(canvas, app) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.app = app;
    this.view = { x: 0, y: 0, scale: 32 };   // world origin offset (px) + px per cell
    this.showGrid = true;
    this.showCoords = true;
    this.showBelow = true;      // onion-skin the floor underneath
    this.showRegions = true;
    this.showEntities = true;
    this.dpr = root.devicePixelRatio || 1;
  }

  Renderer.prototype.resize = function () {
    var r = this.canvas.getBoundingClientRect();
    this.dpr = root.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(r.height * this.dpr));
    this.cssW = r.width; this.cssH = r.height;
  };

  // ------------------------------------------------- coordinate helpers
  Renderer.prototype.toScreen = function (u, v) {
    return { x: u * this.view.scale + this.view.x, y: v * this.view.scale + this.view.y };
  };
  Renderer.prototype.toGrid = function (px, py) {
    return { u: (px - this.view.x) / this.view.scale, v: (py - this.view.y) / this.view.scale };
  };
  Renderer.prototype.cellAt = function (px, py) {
    var g = this.toGrid(px, py);
    return { x: Math.floor(g.u), y: Math.floor(g.v) };
  };

  Renderer.prototype.zoomAt = function (px, py, factor) {
    var before = this.toGrid(px, py);
    this.view.scale = Math.max(4, Math.min(160, this.view.scale * factor));
    var after = this.toGrid(px, py);
    this.view.x += (after.u - before.u) * this.view.scale;
    this.view.y += (after.v - before.v) * this.view.scale;
  };

  Renderer.prototype.centerOn = function (bounds) {
    if (!bounds) { this.view.x = this.cssW / 2; this.view.y = this.cssH / 2; return; }
    var pad = 2;
    var w = bounds.w + pad * 2, h = bounds.h + pad * 2;
    var s = Math.min(this.cssW / w, this.cssH / h);
    this.view.scale = Math.max(4, Math.min(120, s));
    this.view.x = this.cssW / 2 - (bounds.minX + bounds.w / 2) * this.view.scale;
    this.view.y = this.cssH / 2 - (bounds.minY + bounds.h / 2) * this.view.scale;
  };

  Renderer.prototype.visibleRange = function () {
    var a = this.toGrid(0, 0), b = this.toGrid(this.cssW, this.cssH);
    return {
      x0: Math.floor(a.u) - 1, y0: Math.floor(a.v) - 1,
      x1: Math.ceil(b.u) + 1,  y1: Math.ceil(b.v) + 1
    };
  };

  // ------------------------------------------------------------- draw
  Renderer.prototype.draw = function () {
    var ctx = this.ctx, app = this.app, level = app.store.level;
    var theme = T.get(level.theme), pal = theme.palette;
    var s = this.view.scale;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    var vis = this.visibleRange();

    if (this.showGrid) this.drawGrid(vis, pal);

    // onion-skin: the floor below, dimmed, so stairs can be aligned by eye
    var fi = level.activeFloor;
    if (this.showBelow && fi > 0) {
      ctx.globalAlpha = 0.22;
      this.drawCells(level.floors[fi - 1], theme, vis, true);
      this.drawEdges(level.floors[fi - 1], pal, vis, true);
      ctx.globalAlpha = 1;
    }

    var floor = level.floors[fi];
    this.drawCells(floor, theme, vis, false);
    if (this.showRegions) this.drawRegions(floor, pal);
    this.drawEdges(floor, pal, vis, false);
    if (this.showEntities) this.drawEntities(floor, pal, vis);

    if (app.tool && app.tool.drawOverlay) app.tool.drawOverlay(ctx, this);
    this.drawSelection();
    this.drawCursor(pal);

    ctx.restore();
  };

  Renderer.prototype.drawGrid = function (vis, pal) {
    var ctx = this.ctx, s = this.view.scale;
    if (s < 6) return;
    ctx.lineWidth = 1;
    var x, y, p;
    ctx.beginPath(); ctx.strokeStyle = pal.grid;
    for (x = vis.x0; x <= vis.x1; x++) {
      if (x % 8 === 0) continue;
      p = this.toScreen(x, 0).x + 0.5;
      ctx.moveTo(p, 0); ctx.lineTo(p, this.cssH);
    }
    for (y = vis.y0; y <= vis.y1; y++) {
      if (y % 8 === 0) continue;
      p = this.toScreen(0, y).y + 0.5;
      ctx.moveTo(0, p); ctx.lineTo(this.cssW, p);
    }
    ctx.stroke();
    // every 8th line is heavier — makes counting cells possible at a glance
    ctx.beginPath(); ctx.strokeStyle = pal.gridMajor;
    for (x = vis.x0; x <= vis.x1; x++) {
      if (x % 8 !== 0) continue;
      p = this.toScreen(x, 0).x + 0.5;
      ctx.moveTo(p, 0); ctx.lineTo(p, this.cssH);
    }
    for (y = vis.y0; y <= vis.y1; y++) {
      if (y % 8 !== 0) continue;
      p = this.toScreen(0, y).y + 0.5;
      ctx.moveTo(0, p); ctx.lineTo(this.cssW, p);
    }
    ctx.stroke();
  };

  Renderer.prototype.drawCells = function (floor, theme, vis, ghost) {
    var ctx = this.ctx, s = this.view.scale;
    for (var key in floor.cells) {
      var c = M.parseCellKey(key);
      if (c.x < vis.x0 || c.x > vis.x1 || c.y < vis.y0 || c.y > vis.y1) continue;
      var m = T.materialColor(theme.id, floor.cells[key].m);
      var p = this.toScreen(c.x, c.y);
      ctx.fillStyle = m.color;
      ctx.fillRect(p.x, p.y, s + 1, s + 1);
      if (!ghost && s >= 14 && m.pattern !== 'none') this.drawPattern(p.x, p.y, s, m);
    }
  };

  /* Lightweight procedural texture so materials are distinguishable at a
   * glance without shipping any image assets. */
  Renderer.prototype.drawPattern = function (px, py, s, m) {
    var ctx = this.ctx;
    ctx.save();
    ctx.beginPath(); ctx.rect(px, py, s, s); ctx.clip();
    ctx.globalAlpha = 0.30;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = Math.max(1, s / 32);
    var i;
    switch (m.pattern) {
      case 'brick':
        ctx.beginPath();
        for (i = 1; i < 3; i++) { ctx.moveTo(px, py + s * i / 3); ctx.lineTo(px + s, py + s * i / 3); }
        ctx.moveTo(px + s / 2, py); ctx.lineTo(px + s / 2, py + s / 3);
        ctx.moveTo(px + s / 4, py + s / 3); ctx.lineTo(px + s / 4, py + s * 2 / 3);
        ctx.moveTo(px + s * 3 / 4, py + s / 3); ctx.lineTo(px + s * 3 / 4, py + s * 2 / 3);
        ctx.moveTo(px + s / 2, py + s * 2 / 3); ctx.lineTo(px + s / 2, py + s);
        ctx.stroke();
        break;
      case 'stone':
        ctx.beginPath();
        ctx.moveTo(px + s * 0.5, py); ctx.lineTo(px + s * 0.5, py + s * 0.45);
        ctx.lineTo(px + s * 0.15, py + s * 0.45); ctx.moveTo(px + s * 0.5, py + s * 0.45);
        ctx.lineTo(px + s * 0.85, py + s * 0.55); ctx.lineTo(px + s * 0.85, py + s);
        ctx.moveTo(px, py + s * 0.72); ctx.lineTo(px + s * 0.4, py + s * 0.72);
        ctx.lineTo(px + s * 0.4, py + s);
        ctx.stroke();
        break;
      case 'plank':
        ctx.beginPath();
        for (i = 1; i < 4; i++) { ctx.moveTo(px, py + s * i / 4); ctx.lineTo(px + s, py + s * i / 4); }
        ctx.stroke();
        break;
      case 'grate':
        ctx.beginPath();
        for (i = 1; i < 4; i++) {
          ctx.moveTo(px + s * i / 4, py); ctx.lineTo(px + s * i / 4, py + s);
          ctx.moveTo(px, py + s * i / 4); ctx.lineTo(px + s, py + s * i / 4);
        }
        ctx.stroke();
        break;
      case 'panel':
        ctx.strokeRect(px + s * 0.12, py + s * 0.12, s * 0.76, s * 0.76);
        break;
      case 'water':
        ctx.beginPath();
        for (i = 1; i < 4; i++) {
          var yy = py + s * i / 4;
          ctx.moveTo(px, yy);
          ctx.bezierCurveTo(px + s * 0.25, yy - s * 0.08, px + s * 0.75, yy + s * 0.08, px + s, yy);
        }
        ctx.stroke();
        break;
      case 'lava':
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = 'rgba(255,150,60,0.9)';
        ctx.beginPath();
        ctx.moveTo(px + s * 0.1, py + s * 0.8); ctx.lineTo(px + s * 0.4, py + s * 0.45);
        ctx.lineTo(px + s * 0.55, py + s * 0.6); ctx.lineTo(px + s * 0.9, py + s * 0.2);
        ctx.stroke();
        break;
      case 'crystal':
        ctx.globalAlpha = 0.45;
        ctx.strokeStyle = 'rgba(180,230,255,0.9)';
        ctx.beginPath();
        ctx.moveTo(px + s * 0.5, py + s * 0.15); ctx.lineTo(px + s * 0.7, py + s * 0.5);
        ctx.lineTo(px + s * 0.5, py + s * 0.85); ctx.lineTo(px + s * 0.3, py + s * 0.5);
        ctx.closePath(); ctx.stroke();
        break;
      case 'hazard':
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = 'rgba(255,220,80,0.9)';
        ctx.lineWidth = Math.max(2, s / 10);
        ctx.beginPath();
        ctx.moveTo(px, py + s); ctx.lineTo(px + s, py);
        ctx.moveTo(px + s * 0.5, py + s); ctx.lineTo(px + s, py + s * 0.5);
        ctx.stroke();
        break;
      default: // 'noise'
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = 'rgba(0,0,0,0.9)';
        var seed = ((px * 73856093) ^ (py * 19349663)) >>> 0;
        for (i = 0; i < 5; i++) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          var rx = px + (seed % 1000) / 1000 * s;
          seed = (seed * 1664525 + 1013904223) >>> 0;
          var ry = py + (seed % 1000) / 1000 * s;
          ctx.fillRect(rx, ry, Math.max(1, s / 16), Math.max(1, s / 16));
        }
    }
    ctx.restore();
  };

  Renderer.prototype.drawEdges = function (floor, pal, vis, ghost) {
    var ctx = this.ctx, self = this, s = this.view.scale;
    var thick = Math.max(2, s * 0.16);
    var walls = [], portals = [];
    M.forEachResolvedEdge(floor, function (o, x, y, r) {
      if (x < vis.x0 - 1 || x > vis.x1 + 1 || y < vis.y0 - 1 || y > vis.y1 + 1) return;
      (r.portal ? portals : walls).push({ o: o, x: x, y: y, r: r });
    });

    // walls in one batched path — far cheaper than per-segment strokes
    ctx.lineCap = 'square';
    ctx.lineWidth = thick;
    ctx.strokeStyle = ghost ? pal.wallEdge : pal.wall;
    ctx.beginPath();
    for (var i = 0; i < walls.length; i++) {
      var w = walls[i], a, b;
      if (w.o === 'H') { a = this.toScreen(w.x, w.y); b = this.toScreen(w.x + 1, w.y); }
      else             { a = this.toScreen(w.x, w.y); b = this.toScreen(w.x, w.y + 1); }
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();

    if (ghost) return;
    for (var j = 0; j < portals.length; j++) this.drawPortal(portals[j], pal, thick);
  };

  Renderer.prototype.drawPortal = function (p, pal, thick) {
    var ctx = this.ctx, s = this.view.scale;
    var horiz = p.o === 'H';
    var a = this.toScreen(p.x, p.y);
    var b = horiz ? this.toScreen(p.x + 1, p.y) : this.toScreen(p.x, p.y + 1);
    var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    var kind = p.r.kind;
    var gap = s * 0.62;

    // stub walls either side, leaving the opening
    ctx.strokeStyle = pal.wall;
    ctx.lineWidth = thick;
    ctx.beginPath();
    if (horiz) {
      ctx.moveTo(a.x, a.y); ctx.lineTo(mx - gap / 2, my);
      ctx.moveTo(mx + gap / 2, my); ctx.lineTo(b.x, b.y);
    } else {
      ctx.moveTo(a.x, a.y); ctx.lineTo(mx, my - gap / 2);
      ctx.moveTo(mx, my + gap / 2); ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();

    if (s < 10) return;
    ctx.save();
    ctx.translate(mx, my);
    if (!horiz) ctx.rotate(Math.PI / 2);
    var g = gap / 2, t = Math.max(1.5, s * 0.09);

    if (kind === 'arch' || kind === 'rubble') {
      ctx.strokeStyle = kind === 'rubble' ? '#8a7f70' : pal.accent;
      ctx.lineWidth = t; ctx.setLineDash([t * 1.4, t * 1.2]);
      ctx.beginPath(); ctx.moveTo(-g, 0); ctx.lineTo(g, 0); ctx.stroke();
      ctx.setLineDash([]);
    } else if (kind === 'window') {
      ctx.strokeStyle = '#8fc8e8'; ctx.lineWidth = t;
      ctx.beginPath(); ctx.moveTo(-g, 0); ctx.lineTo(g, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -t * 1.2); ctx.lineTo(0, t * 1.2); ctx.stroke();
    } else if (kind === 'bars' || kind === 'portcullis') {
      ctx.strokeStyle = '#9aa4ae'; ctx.lineWidth = Math.max(1, t * 0.6);
      ctx.beginPath();
      for (var i = -2; i <= 2; i++) {
        ctx.moveTo(i * g / 2.6, -s * 0.16); ctx.lineTo(i * g / 2.6, s * 0.16);
      }
      ctx.moveTo(-g, 0); ctx.lineTo(g, 0);
      ctx.stroke();
    } else if (kind === 'door_secret') {
      ctx.strokeStyle = '#c07fd8'; ctx.lineWidth = t;
      ctx.setLineDash([t, t]);
      ctx.beginPath(); ctx.moveTo(-g, 0); ctx.lineTo(g, 0); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#c07fd8';
      ctx.font = 'bold ' + Math.round(s * 0.34) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('S', 0, -s * 0.02);
    } else {
      // a door: leaf drawn as a swing arc, the classic floorplan symbol
      var col = kind === 'door_locked' ? '#e8a13f'
              : kind === 'gate' ? '#b0b8c0' : pal.accent;
      ctx.strokeStyle = col; ctx.lineWidth = t;
      ctx.fillStyle = col;
      if (kind === 'door_double') {
        ctx.beginPath();
        ctx.moveTo(-g, 0); ctx.lineTo(-g, -g * 0.85);
        ctx.moveTo(g, 0);  ctx.lineTo(g, -g * 0.85);
        ctx.stroke();
        ctx.globalAlpha = 0.5; ctx.lineWidth = Math.max(1, t * 0.55);
        ctx.beginPath(); ctx.arc(-g, 0, g * 0.85, -Math.PI / 2, 0); ctx.stroke();
        ctx.beginPath(); ctx.arc(g, 0, g * 0.85, Math.PI, -Math.PI / 2); ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        ctx.beginPath(); ctx.moveTo(-g, 0); ctx.lineTo(-g, -g * 1.5); ctx.stroke();
        ctx.globalAlpha = 0.5; ctx.lineWidth = Math.max(1, t * 0.55);
        ctx.beginPath(); ctx.arc(-g, 0, g * 1.5, -Math.PI / 2, 0); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (kind === 'door_locked' && s >= 18) {
        ctx.font = 'bold ' + Math.round(s * 0.3) + 'px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('⚿', 0, s * 0.2);
      }
    }
    ctx.restore();
  };

  Renderer.prototype.drawRegions = function (floor, pal) {
    var ctx = this.ctx, s = this.view.scale;
    for (var i = 0; i < floor.regions.length; i++) {
      var r = floor.regions[i];
      var a = this.toScreen(r.x, r.y), b = this.toScreen(r.x + r.w, r.y + r.h);
      ctx.save();
      ctx.strokeStyle = r.color || pal.region;
      ctx.fillStyle = r.color || pal.region;
      ctx.globalAlpha = 0.07;
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.setLineDash([]);
      if (s >= 12 && r.name) {
        ctx.globalAlpha = 1;
        ctx.font = '600 ' + Math.min(15, Math.max(10, s * 0.38)) + 'px system-ui, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        var pad = 4;
        var tw = ctx.measureText(r.name).width;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(a.x + 2, a.y + 2, tw + pad * 2, 17);
        ctx.fillStyle = r.color || pal.region;
        ctx.fillText(r.name, a.x + 2 + pad, a.y + 5);
      }
      ctx.restore();
    }
  };

  Renderer.prototype.drawEntities = function (floor, pal, vis) {
    var ctx = this.ctx, s = this.view.scale;
    for (var i = 0; i < floor.entities.length; i++) {
      var e = floor.entities[i];
      if (e.x < vis.x0 || e.x > vis.x1 || e.y < vis.y0 || e.y > vis.y1) continue;
      var p = this.toScreen(e.x + 0.5, e.y + 0.5);
      root.LVL.Icons.draw(ctx, e, p.x, p.y, s, pal);
    }
  };

  Renderer.prototype.drawSelection = function () {
    var sel = this.app.selection;
    if (!sel) return;
    var ctx = this.ctx;
    var a = this.toScreen(sel.x, sel.y), b = this.toScreen(sel.x + sel.w, sel.y + sel.h);
    ctx.save();
    ctx.strokeStyle = '#4fd0e8'; ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(a.x + 0.5, a.y + 0.5, b.x - a.x, b.y - a.y);
    ctx.fillStyle = 'rgba(79,208,232,0.08)';
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.restore();
  };

  Renderer.prototype.drawCursor = function (pal) {
    var app = this.app;
    if (!app.hover || app.panning) return;
    var ctx = this.ctx, s = this.view.scale;
    // Edge tools highlight the edge under the pointer, cell tools the cell.
    if (app.tool && app.tool.edgeMode && app.hoverEdge) {
      var he = app.hoverEdge, a, b;
      if (he.o === 'H') { a = this.toScreen(he.x, he.y); b = this.toScreen(he.x + 1, he.y); }
      else              { a = this.toScreen(he.x, he.y); b = this.toScreen(he.x, he.y + 1); }
      ctx.save();
      ctx.strokeStyle = pal.accent; ctx.lineWidth = Math.max(3, s * 0.2);
      ctx.globalAlpha = 0.85; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.restore();
      return;
    }
    var p = this.toScreen(app.hover.x, app.hover.y);
    var n = app.brushSize || 1;
    var half = Math.floor((n - 1) / 2);
    var o = this.toScreen(app.hover.x - half, app.hover.y - half);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(o.x + 0.5, o.y + 0.5, s * n, s * n);
    ctx.restore();
  };

  /* Shared by the shape tools for their drag preview. */
  Renderer.prototype.ghostCells = function (ctx, cells, color, alpha) {
    var s = this.view.scale;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 0.45 : alpha;
    ctx.fillStyle = color || '#ffffff';
    for (var i = 0; i < cells.length; i++) {
      var p = this.toScreen(cells[i].x, cells[i].y);
      ctx.fillRect(p.x, p.y, s, s);
    }
    ctx.restore();
  };

  root.LVL = root.LVL || {};
  root.LVL.Renderer = Renderer;
})(this);
