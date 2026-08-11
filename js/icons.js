/* KwikTiles — procedural entity iconography.
 * Drawn with canvas paths rather than image assets so icons stay crisp at any
 * zoom and the app has zero binary dependencies.
 *
 * Stairs get real floorplan treatment: tread lines plus an arrow that points
 * the way you travel, and a U/D letter so up and down are unambiguous even
 * when zoomed out.
 */
(function (root) {
  'use strict';

  var COLORS = {
    traversal: '#7fd8c0',
    gameplay:  '#e8b04f',
    dressing:  '#98a4b4',
    meta:      '#c07fd8'
  };
  var SPECIAL = {
    spawn_player: '#5fd87f',
    spawn_boss:   '#e85f5f',
    spawn_enemy:  '#e8825f',
    chest:        '#e8c44f',
    objective:    '#4fd0e8',
    trap:         '#e85f8a'
  };

  function colorFor(kind) {
    if (SPECIAL[kind]) return SPECIAL[kind];
    var d = root.LVL.Model.ENTITY_KINDS[kind];
    return (d && COLORS[d.cat]) || '#c0c8d0';
  }

  function draw(ctx, ent, cx, cy, s, pal) {
    var kind = ent.kind;
    var def = root.LVL.Model.ENTITY_KINDS[kind] || {};
    var col = colorFor(kind);
    var r = s * 0.36;

    ctx.save();
    ctx.translate(cx, cy);
    if (ent.rot) ctx.rotate(ent.rot * Math.PI / 180);

    // soft plate behind every icon so it reads over any floor material
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath(); ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2); ctx.fill();

    ctx.strokeStyle = col; ctx.fillStyle = col;
    ctx.lineWidth = Math.max(1.2, s * 0.055);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    switch (kind) {
      case 'stairs_up':
      case 'stairs_down':
      case 'ramp':
        drawStairs(ctx, s, r, col, kind === 'stairs_down' ? 'down' : 'up', kind === 'ramp');
        break;
      case 'stairs_spiral':
        drawSpiral(ctx, s, r, col);
        break;
      case 'ladder':
        drawLadder(ctx, s, r);
        break;
      case 'pit':
        ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
        ctx.fillStyle = '#0a0c10'; ctx.fill();
        ctx.strokeStyle = col; ctx.stroke();
        ctx.setLineDash([r * 0.3, r * 0.25]);
        ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        break;
      case 'spawn_player':
        poly(ctx, [[0, -r], [r * 0.8, r * 0.7], [0, r * 0.35], [-r * 0.8, r * 0.7]], true);
        break;
      case 'spawn_enemy':
      case 'spawn_boss':
        poly(ctx, [[0, -r], [r * 0.9, r * 0.6], [-r * 0.9, r * 0.6]], true);
        if (kind === 'spawn_boss') {
          ctx.fillStyle = '#1a0d0d';
          ctx.font = 'bold ' + Math.round(s * 0.26) + 'px system-ui, sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('B', 0, r * 0.18);
        }
        break;
      case 'chest':
        ctx.fillRect(-r * 0.85, -r * 0.45, r * 1.7, r * 1.0);
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.moveTo(-r * 0.85, -r * 0.05); ctx.lineTo(r * 0.85, -r * 0.05);
        ctx.moveTo(0, -r * 0.05); ctx.lineTo(0, r * 0.3);
        ctx.stroke();
        break;
      case 'loot':
        poly(ctx, [[0, -r], [r * 0.62, -r * 0.3], [r * 0.4, r * 0.75],
                   [-r * 0.4, r * 0.75], [-r * 0.62, -r * 0.3]], true);
        break;
      case 'lever':
        ctx.beginPath(); ctx.moveTo(-r * 0.4, r * 0.7); ctx.lineTo(r * 0.5, -r * 0.7); ctx.stroke();
        ctx.beginPath(); ctx.arc(r * 0.5, -r * 0.7, r * 0.28, 0, Math.PI * 2); ctx.fill();
        ctx.fillRect(-r * 0.7, r * 0.65, r * 1.4, r * 0.25);
        break;
      case 'trap':
        ctx.beginPath();
        ctx.moveTo(-r, 0); ctx.lineTo(-r * 0.5, -r * 0.55); ctx.lineTo(0, 0);
        ctx.lineTo(r * 0.5, -r * 0.55); ctx.lineTo(r, 0);
        ctx.lineTo(r * 0.5, r * 0.55); ctx.lineTo(0, 0);
        ctx.lineTo(-r * 0.5, r * 0.55); ctx.closePath();
        ctx.stroke();
        break;
      case 'objective':
        ctx.beginPath(); ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2); ctx.fill();
        break;
      case 'torch':
        ctx.beginPath(); ctx.moveTo(0, r * 0.8); ctx.lineTo(0, -r * 0.1); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.9);
        ctx.quadraticCurveTo(r * 0.5, -r * 0.2, 0, r * 0.05);
        ctx.quadraticCurveTo(-r * 0.5, -r * 0.2, 0, -r * 0.9);
        ctx.fillStyle = '#e8a13f'; ctx.fill();
        break;
      case 'brazier':
        ctx.beginPath();
        ctx.moveTo(-r * 0.7, r * 0.1); ctx.lineTo(r * 0.7, r * 0.1);
        ctx.lineTo(r * 0.45, r * 0.8); ctx.lineTo(-r * 0.45, r * 0.8);
        ctx.closePath(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -r * 0.35, r * 0.4, 0, Math.PI * 2);
        ctx.fillStyle = '#e8763f'; ctx.fill();
        break;
      case 'pillar':
        ctx.beginPath(); ctx.arc(0, 0, r * 0.7, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 0.5;
        ctx.beginPath(); ctx.arc(0, 0, r * 0.4, 0, Math.PI * 2); ctx.fill();
        break;
      case 'statue':
        ctx.beginPath(); ctx.arc(0, -r * 0.4, r * 0.3, 0, Math.PI * 2); ctx.fill();
        poly(ctx, [[-r * 0.5, r * 0.75], [-r * 0.28, -r * 0.1],
                   [r * 0.28, -r * 0.1], [r * 0.5, r * 0.75]], true);
        break;
      case 'altar':
        ctx.strokeRect(-r * 0.8, -r * 0.45, r * 1.6, r * 0.9);
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.25); ctx.lineTo(0, r * 0.25);
        ctx.moveTo(-r * 0.22, 0); ctx.lineTo(r * 0.22, 0);
        ctx.stroke();
        break;
      case 'table':
        ctx.strokeRect(-r * 0.85, -r * 0.5, r * 1.7, r * 1.0);
        break;
      case 'barrel':
        ctx.beginPath(); ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2); ctx.stroke();
        break;
      case 'rubble_prop':
        ctx.beginPath();
        ctx.arc(-r * 0.35, r * 0.2, r * 0.3, 0, Math.PI * 2);
        ctx.arc(r * 0.3, r * 0.3, r * 0.25, 0, Math.PI * 2);
        ctx.arc(r * 0.05, -r * 0.3, r * 0.35, 0, Math.PI * 2);
        ctx.fill();
        break;
      default: // marker
        ctx.beginPath();
        ctx.moveTo(0, r * 0.85);
        ctx.bezierCurveTo(r * 0.9, -r * 0.1, r * 0.5, -r, 0, -r);
        ctx.bezierCurveTo(-r * 0.5, -r, -r * 0.9, -r * 0.1, 0, r * 0.85);
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.beginPath(); ctx.arc(0, -r * 0.4, r * 0.24, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // Labels sit outside the rotation so text is never upside-down.
    if (s >= 20 && ent.name) {
      ctx.save();
      ctx.font = '600 ' + Math.round(Math.min(13, s * 0.3)) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      var w = ctx.measureText(ent.name).width;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(cx - w / 2 - 3, cy + r * 1.2, w + 6, 15);
      ctx.fillStyle = '#dfe6ee';
      ctx.fillText(ent.name, cx, cy + r * 1.2 + 2);
      ctx.restore();
    }
    // Unlinked stairs are a common authoring mistake — flag them on the map.
    if (def.cat === 'traversal' && kind !== 'pit' && (!ent.link || !ent.link.floorId) && s >= 16) {
      ctx.save();
      ctx.fillStyle = '#e85f5f';
      ctx.beginPath(); ctx.arc(cx + r * 0.95, cy - r * 0.95, Math.max(3, s * 0.09), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function poly(ctx, pts, fill) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    if (fill) ctx.fill(); else ctx.stroke();
  }

  /* Floorplan stairs: parallel treads + a direction arrow. The arrow always
   * points in the direction of TRAVEL, which is what a level designer reads
   * for at a glance. */
  function drawStairs(ctx, s, r, col, dir, isRamp) {
    var n = isRamp ? 3 : 5;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1, s * 0.045);
    ctx.beginPath();
    for (var i = 0; i <= n; i++) {
      var y = -r * 0.9 + (i / n) * r * 1.8;
      var half = isRamp ? r * 0.85 * (0.4 + 0.6 * (i / n)) : r * 0.85;
      ctx.moveTo(-half, y); ctx.lineTo(half, y);
    }
    ctx.stroke();

    var up = dir === 'up';
    var tipY = up ? -r * 1.05 : r * 1.05;
    var baseY = up ? r * 0.25 : -r * 0.25;
    ctx.fillStyle = up ? '#7fd8c0' : '#e8a13f';
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = Math.max(1, s * 0.03);
    ctx.beginPath();
    ctx.moveTo(0, tipY);
    ctx.lineTo(r * 0.5, baseY);
    ctx.lineTo(r * 0.19, baseY);
    ctx.lineTo(r * 0.19, up ? r * 1.0 : -r * 1.0);
    ctx.lineTo(-r * 0.19, up ? r * 1.0 : -r * 1.0);
    ctx.lineTo(-r * 0.19, baseY);
    ctx.lineTo(-r * 0.5, baseY);
    ctx.closePath();
    ctx.fill(); ctx.stroke();

    if (s >= 26) {
      ctx.fillStyle = '#0d1015';
      ctx.font = 'bold ' + Math.round(s * 0.22) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(up ? 'U' : 'D', 0, up ? -r * 0.55 : r * 0.55);
    }
  }

  function drawSpiral(ctx, s, r, col) {
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1.2, s * 0.05);
    ctx.beginPath();
    for (var a = 0; a <= Math.PI * 3.4; a += 0.12) {
      var rad = r * 0.16 + (a / (Math.PI * 3.4)) * r * 0.82;
      var x = Math.cos(a) * rad, y = Math.sin(a) * rad;
      if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // both-directions marker
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.0); ctx.lineTo(r * 0.22, -r * 0.68); ctx.lineTo(-r * 0.22, -r * 0.68);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, r * 1.0); ctx.lineTo(r * 0.22, r * 0.68); ctx.lineTo(-r * 0.22, r * 0.68);
    ctx.closePath(); ctx.fill();
  }

  function drawLadder(ctx, s, r) {
    ctx.lineWidth = Math.max(1.2, s * 0.05);
    ctx.beginPath();
    ctx.moveTo(-r * 0.45, -r * 0.9); ctx.lineTo(-r * 0.45, r * 0.9);
    ctx.moveTo(r * 0.45, -r * 0.9); ctx.lineTo(r * 0.45, r * 0.9);
    for (var i = 0; i < 4; i++) {
      var y = -r * 0.6 + i * r * 0.4;
      ctx.moveTo(-r * 0.45, y); ctx.lineTo(r * 0.45, y);
    }
    ctx.stroke();
  }

  root.LVL = root.LVL || {};
  root.LVL.Icons = { draw: draw, colorFor: colorFor };
})(this);
