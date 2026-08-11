/* KwikTiles — built-in sample level.
 * Built programmatically rather than shipped as a blob so it stays readable
 * and doubles as a worked example of the data model.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model, G = root.LVL.Geom;

  function fill(floor, cells, mat) {
    for (var i = 0; i < cells.length; i++) floor.cells[M.cellKey(cells[i].x, cells[i].y)] = { m: mat };
  }

  /* Mirrors the Room tool's "wall new rooms off from existing ones" behaviour,
   * so the sample is built the same way you would build it by hand. */
  function enclose(floor, cells) {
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
        if (inShape[M.cellKey(sd[3], sd[4])]) continue;
        if (!M.isFloorCell(floor, sd[3], sd[4])) continue;
        floor.edges[M.edgeKey(sd[0], sd[1], sd[2])] = { k: 'wall' };
      }
    }
  }

  /* rect() extends an existing space (no partition); room() walls itself off. */
  function rect(floor, x0, y0, w, h, mat) {
    fill(floor, G.rect({ x: x0, y: y0 }, { x: x0 + w - 1, y: y0 + h - 1 }), mat);
  }
  function room(floor, x0, y0, w, h, mat) {
    var cells = G.rect({ x: x0, y: y0 }, { x: x0 + w - 1, y: y0 + h - 1 });
    enclose(floor, cells);
    fill(floor, cells, mat);
  }
  function door(floor, o, x, y, kind) {
    floor.edges[M.edgeKey(o, x, y)] = { k: kind || 'door' };
  }
  function wallRun(floor, o, x, y, n, dx, dy) {
    for (var i = 0; i < n; i++) floor.edges[M.edgeKey(o, x + dx * i, y + dy * i)] = { k: 'wall' };
  }
  function ent(floor, kind, x, y, extra) {
    var e = { id: M.uid('ent'), kind: kind, x: x, y: y, rot: 0, props: {} };
    if (extra) for (var k in extra) e[k] = extra[k];
    floor.entities.push(e);
    return e;
  }

  function keep() {
    var lvl = M.makeLevel({ name: 'Blackmoor Keep', theme: 'castle', cellSize: 400 });
    var g = lvl.floors[0];
    g.name = 'Ground';
    g.elevation = 0;

    // ---- great hall
    room(g, 4, 4, 12, 8, 'floor_flagstone');
    rect(g, 8, 5, 4, 2, 'floor_carpet');            // runner up to the dais (same room)

    // ---- entry corridor running south out of the hall down to the gate
    room(g, 9, 12, 2, 6, 'floor_stone');

    // ---- guard rooms flanking the entrance
    room(g, 4, 14, 5, 4, 'floor_stone');
    room(g, 11, 14, 5, 4, 'floor_stone');

    // ---- kitchen wing, reached from the hall's east wall
    room(g, 16, 6, 2, 2, 'floor_stone');            // short link corridor
    room(g, 18, 4, 6, 5, 'floor_wood');

    // ---- courtyard, open to the sky, south-east
    room(g, 16, 15, 2, 2, 'floor_stone');           // gate passage
    room(g, 18, 12, 8, 7, 'floor_grass');
    rect(g, 21, 15, 2, 2, 'floor_water');           // well (same room)

    // ---- doors and openings
    door(g, 'H', 9, 12, 'arch');                    // hall -> corridor
    door(g, 'H', 10, 12, 'arch');
    door(g, 'V', 9, 14, 'door');                    // corridor -> west guard room
    door(g, 'V', 11, 14, 'door');                   // corridor -> east guard room
    door(g, 'H', 9, 18, 'portcullis');              // main gate, south (two cells wide)
    door(g, 'H', 10, 18, 'portcullis');
    door(g, 'V', 16, 6, 'door');                    // hall -> link corridor
    door(g, 'V', 18, 6, 'door_double');             // link -> kitchen
    door(g, 'V', 16, 15, 'gate');                   // guard room -> gate passage
    door(g, 'V', 18, 15, 'gate');                   // gate passage -> courtyard
    door(g, 'H', 20, 12, 'window');                 // courtyard wall arrow-slit

    // ---- an interior partition that no floor boundary would produce
    wallRun(g, 'V', 12, 4, 4, 0, 1);                // screens the dais end of the hall
    door(g, 'V', 12, 6, 'arch');

    // ---- upper floor
    var up = M.makeFloor({ name: 'Upper', elevation: lvl.wallHeight });
    lvl.floors.push(up);

    room(up, 4, 4, 12, 8, 'floor_wood');            // solar over the great hall
    rect(up, 5, 5, 4, 3, 'floor_carpet');
    room(up, 16, 6, 2, 2, 'floor_stone');           // gallery link
    room(up, 18, 4, 6, 5, 'floor_wood');            // chambers over the kitchen
    door(up, 'V', 16, 6, 'door');
    door(up, 'V', 18, 6, 'door');
    wallRun(up, 'V', 10, 4, 8, 0, 1);               // splits the solar in two
    door(up, 'V', 10, 7, 'door');

    // ---- stairs linking the two floors, at the same cell on both
    ent(g, 'stairs_up', 14, 10, {
      name: 'Hall Stair', link: { floorId: up.id, x: 14, y: 10 }
    });
    ent(up, 'stairs_down', 14, 10, {
      name: 'Hall Stair', link: { floorId: g.id, x: 14, y: 10 }
    });
    ent(g, 'stairs_spiral', 23, 5, {
      name: 'Kitchen Turret', link: { floorId: up.id, x: 23, y: 5 }
    });
    ent(up, 'stairs_spiral', 23, 5, {
      name: 'Kitchen Turret', link: { floorId: g.id, x: 23, y: 5 }
    });

    // ---- gameplay dressing
    ent(g, 'spawn_player', 9, 17, { name: 'Entry' });
    ent(g, 'chest', 5, 5);
    ent(g, 'altar', 14, 5, { name: 'Throne' });
    ent(g, 'spawn_enemy', 6, 15);
    ent(g, 'spawn_enemy', 13, 15);
    ent(g, 'torch', 4, 7); ent(g, 'torch', 15, 7);
    ent(g, 'brazier', 20, 16);
    ent(g, 'pillar', 7, 8); ent(g, 'pillar', 12, 8);
    ent(g, 'barrel', 22, 7); ent(g, 'table', 20, 6);
    ent(up, 'spawn_boss', 6, 6, { name: 'The Steward' });
    ent(up, 'chest', 8, 10, { props: { loot: 'rare' } });
    ent(up, 'torch', 4, 6); ent(up, 'torch', 15, 6);

    // ---- room tags carried into the export
    g.regions.push({ id: M.uid('rgn'), name: 'Great Hall', x: 4, y: 4, w: 12, h: 8,
                     tags: ['hub', 'lit'] });
    g.regions.push({ id: M.uid('rgn'), name: 'Courtyard', x: 18, y: 12, w: 8, h: 7,
                     tags: ['outdoor', 'daylight'] });
    g.regions.push({ id: M.uid('rgn'), name: 'Kitchens', x: 18, y: 4, w: 6, h: 5,
                     tags: ['interior'] });
    up.regions.push({ id: M.uid('rgn'), name: "Steward's Solar", x: 4, y: 4, w: 6, h: 8,
                      tags: ['boss', 'lit'] });

    lvl.notes = 'Sample level shipped with KwikTiles. Ground floor plus an upper storey, ' +
                'joined by a hall stair and a turret spiral.';
    lvl.activeFloor = 0;
    return lvl;
  }

  root.LVL = root.LVL || {};
  root.LVL.Samples = { keep: keep };
})(this);
