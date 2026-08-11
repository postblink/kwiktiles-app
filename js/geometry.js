/* KwikTiles — shape rasterization for the drawing tools.
 * Everything returns a plain array of {x,y} cells so tools stay dumb: preview
 * and commit run the exact same code, which is why the ghost overlay always
 * matches what you get on mouse-up.
 */
(function (root) {
  'use strict';

  function norm(a, b) {
    return {
      x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y),
      x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y)
    };
  }

  function rect(a, b) {
    var r = norm(a, b), out = [];
    for (var y = r.y0; y <= r.y1; y++)
      for (var x = r.x0; x <= r.x1; x++) out.push({ x: x, y: y });
    return out;
  }

  /* Hollow rectangle — the ring only. Useful for laying out a room outline you
   * intend to fill differently, or for carving a courtyard. */
  function rectOutline(a, b, thickness) {
    var t = Math.max(1, thickness || 1), r = norm(a, b), out = [];
    for (var y = r.y0; y <= r.y1; y++) {
      for (var x = r.x0; x <= r.x1; x++) {
        if (x < r.x0 + t || x > r.x1 - t || y < r.y0 + t || y > r.y1 - t) out.push({ x: x, y: y });
      }
    }
    return out;
  }

  /* Filled ellipse inscribed in the drag rectangle. Half-cell offsets keep it
   * symmetric for both odd and even spans (a naive test wobbles by a cell). */
  function ellipse(a, b) {
    var r = norm(a, b), out = [];
    var cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
    var rx = (r.x1 - r.x0) / 2 + 0.5, ry = (r.y1 - r.y0) / 2 + 0.5;
    if (rx <= 0 || ry <= 0) return rect(a, b);
    for (var y = r.y0; y <= r.y1; y++) {
      for (var x = r.x0; x <= r.x1; x++) {
        var dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) out.push({ x: x, y: y });
      }
    }
    return out;
  }

  function ellipseOutline(a, b, thickness) {
    var t = Math.max(1, thickness || 1);
    var outer = ellipse(a, b);
    var r = norm(a, b);
    var inner = ellipse({ x: r.x0 + t, y: r.y0 + t }, { x: r.x1 - t, y: r.y1 - t });
    var seen = Object.create(null), i;
    for (i = 0; i < inner.length; i++) seen[inner[i].x + ',' + inner[i].y] = 1;
    var out = [];
    for (i = 0; i < outer.length; i++)
      if (!seen[outer[i].x + ',' + outer[i].y]) out.push(outer[i]);
    return out;
  }

  /* Bresenham line, widened to `width` cells via a square brush. */
  function line(a, b, width) {
    var w = Math.max(1, width || 1), out = [], seen = Object.create(null);
    var x0 = a.x, y0 = a.y, x1 = b.x, y1 = b.y;
    var dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    var sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    var err = dx - dy;
    var guard = 0;
    for (;;) {
      stamp(out, seen, x0, y0, w);
      if ((x0 === x1 && y0 === y1) || ++guard > 100000) break;
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
    return out;
  }

  function stamp(out, seen, cx, cy, w) {
    var half = Math.floor((w - 1) / 2), extra = (w - 1) - half;
    for (var y = cy - half; y <= cy + extra; y++) {
      for (var x = cx - half; x <= cx + extra; x++) {
        var k = x + ',' + y;
        if (!seen[k]) { seen[k] = 1; out.push({ x: x, y: y }); }
      }
    }
  }

  /* L-shaped corridor between two points — the bread-and-butter dungeon tool.
   * `elbow` picks which axis runs first. */
  function corridor(a, b, width, elbow) {
    var w = Math.max(1, width || 1);
    var mid = elbow === 'vh' ? { x: a.x, y: b.y } : { x: b.x, y: a.y };
    var seg1 = line(a, mid, w), seg2 = line(mid, b, w);
    var seen = Object.create(null), out = [], i;
    for (i = 0; i < seg1.length; i++) { var k1 = seg1[i].x + ',' + seg1[i].y; if (!seen[k1]) { seen[k1] = 1; out.push(seg1[i]); } }
    for (i = 0; i < seg2.length; i++) { var k2 = seg2[i].x + ',' + seg2[i].y; if (!seen[k2]) { seen[k2] = 1; out.push(seg2[i]); } }
    return out;
  }

  /* Scanline polygon fill (even-odd), plus the outline so thin spurs survive.
   * pts is an array of {x,y} lattice points. */
  function polygon(pts) {
    if (!pts || pts.length === 0) return [];
    if (pts.length === 1) return [{ x: pts[0].x, y: pts[0].y }];
    if (pts.length === 2) return line(pts[0], pts[1], 1);

    var minY = Infinity, maxY = -Infinity, i;
    for (i = 0; i < pts.length; i++) {
      if (pts[i].y < minY) minY = pts[i].y;
      if (pts[i].y > maxY) maxY = pts[i].y;
    }
    var seen = Object.create(null), out = [];
    function add(x, y) { var k = x + ',' + y; if (!seen[k]) { seen[k] = 1; out.push({ x: x, y: y }); } }

    for (var y = minY; y <= maxY; y++) {
      var sy = y + 0.5, xs = [];
      for (i = 0; i < pts.length; i++) {
        var p1 = pts[i], p2 = pts[(i + 1) % pts.length];
        var ya = p1.y + 0.5, yb = p2.y + 0.5;
        if ((ya <= sy && yb > sy) || (yb <= sy && ya > sy)) {
          var t = (sy - ya) / (yb - ya);
          xs.push(p1.x + t * (p2.x - p1.x));
        }
      }
      xs.sort(function (m, n) { return m - n; });
      for (i = 0; i + 1 < xs.length; i += 2) {
        var from = Math.ceil(xs[i] - 0.5), to = Math.floor(xs[i + 1] - 0.5);
        for (var x = from; x <= to; x++) add(x, y);
      }
    }
    // include the border so 1-cell-wide parts of the polygon are not dropped
    for (i = 0; i < pts.length; i++) {
      var seg = line(pts[i], pts[(i + 1) % pts.length], 1);
      for (var j = 0; j < seg.length; j++) add(seg[j].x, seg[j].y);
    }
    return out;
  }

  /* Flood fill over raw cell occupancy (ignores walls) — the paint bucket.
   * `match` decides what counts as the same region. Bounded so a click on
   * empty space cannot lock the UI. */
  function floodFill(floor, sx, sy, match, limit) {
    limit = limit || 40000;
    var M = root.LVL.Model;
    var startCell = floor.cells[M.cellKey(sx, sy)] || null;
    var startId = startCell ? startCell.m : null;
    var seen = Object.create(null), out = [], stack = [[sx, sy]];
    seen[sx + ',' + sy] = 1;
    while (stack.length && out.length < limit) {
      var p = stack.pop(), x = p[0], y = p[1];
      var c = floor.cells[M.cellKey(x, y)] || null;
      var id = c ? c.m : null;
      if (id !== startId) continue;
      if (match && !match(x, y, c)) continue;
      out.push({ x: x, y: y });
      var nb = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
      for (var i = 0; i < nb.length; i++) {
        var k = nb[i][0] + ',' + nb[i][1];
        if (!seen[k]) { seen[k] = 1; stack.push(nb[i]); }
      }
    }
    return out;
  }

  /* Which edge of a cell is nearest to a fractional grid position — this is
   * what turns a mouse position into "the north wall of this cell" for the
   * door and wall tools. fx/fy are in cell units (e.g. 3.8, 5.2). */
  function nearestEdge(fx, fy) {
    var cx = Math.floor(fx), cy = Math.floor(fy);
    var ox = fx - cx, oy = fy - cy;
    var dTop = oy, dBottom = 1 - oy, dLeft = ox, dRight = 1 - ox;
    var m = Math.min(dTop, dBottom, dLeft, dRight);
    if (m === dTop)    return { o: 'H', x: cx, y: cy,     dist: m };
    if (m === dBottom) return { o: 'H', x: cx, y: cy + 1, dist: m };
    if (m === dLeft)   return { o: 'V', x: cx, y: cy,     dist: m };
    return { o: 'V', x: cx + 1, y: cy, dist: m };
  }

  root.LVL = root.LVL || {};
  root.LVL.Geom = {
    norm: norm, rect: rect, rectOutline: rectOutline,
    ellipse: ellipse, ellipseOutline: ellipseOutline,
    line: line, corridor: corridor, polygon: polygon,
    floodFill: floodFill, nearestEdge: nearestEdge
  };
})(this);
