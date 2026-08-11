/* KwikTiles — target engine profiles.
 *
 * The level data is engine-neutral. Exactly three things differ between
 * targets, and they all live here:
 *
 *   1. UNITS        Unreal works in centimetres; Unity and Godot in metres.
 *   2. AXES         Unreal is Z-up left-handed. Unity is Y-up left-handed.
 *                   Godot is Y-up RIGHT-handed. So "which way is screen-down"
 *                   has a different answer in each.
 *   3. ROTATION     which direction a zero rotation faces, and which way
 *                   positive angles turn.
 *
 * Everything upstream works in a single neutral quantity — `screenAngle`,
 * degrees CLOCKWISE FROM SCREEN-UP as you look at the 2D map. Walls get it
 * from which side their floor is on; props get it from the rotation you set.
 * Each profile then converts that once. Nothing else in the codebase has to
 * think about handedness, which is the only way this stays correct.
 */
(function (root) {
  'use strict';

  /* Position transform.
   *
   * `u, v` are continuous grid coordinates (a cell centre is x+0.5, y+0.5).
   * `elevCm` is the floor's elevation in centimetres.
   *
   * 'bounds' mode anchors to the level's bounding box so every coordinate is
   * positive; 'grid' mode pins cell (0,0) to the world origin so coordinates
   * never move when the map grows. See docs/EXPORT_SCHEMA.md.
   */

  /* SCHEMA IDENTITY IS NOT THE PRODUCT NAME.
   *
   * These strings read 'lclaudelvl.*' until the app was renamed, and every
   * consumer pinned to that name broke on the rename — Dew's importer rejected
   * a perfectly valid export outright, because the only thing that had changed
   * was branding. The format family is what consumers key on; the product that
   * happened to write the file belongs in `generator`, where it can change as
   * often as it likes.
   *
   * Old prefixes stay READABLE for ever (see LEGACY_SCHEMA_PREFIXES) so exports
   * already on disk keep opening. They are simply never written again.
   */
  var SCHEMA_FAMILY = 'gridlevel';
  var SCHEMA_VERSION = 1;
  var LEGACY_SCHEMA_PREFIXES = ['kwiktiles', 'lclaudelvl'];

  function schemaFor(engineId) {
    return SCHEMA_FAMILY + '.' + engineId + '/' + SCHEMA_VERSION;
  }

  /* True for any export this family has ever written, current or legacy. */
  function isKnownSchema(schema) {
    var s = String(schema || '');
    var families = [SCHEMA_FAMILY].concat(LEGACY_SCHEMA_PREFIXES);
    for (var i = 0; i < families.length; i++) {
      if (new RegExp('^' + families[i] + '\\.(unreal|unity|godot)/').test(s)) return true;
    }
    return false;
  }

  var ENGINES = {
    unreal: {
      id: 'unreal',
      name: 'Unreal Engine',
      schema: schemaFor('unreal'),
      ext: '.unreal.json',
      unit: 'cm',
      scaleFromCm: 1,
      upAxis: 'Z',
      handedness: 'left',
      axisNote: 'Z-up, left-handed. Screen-right is +Y, screen-down is -X.',
      meshNote: 'Wall panels span local Y (width = cellSize) and face local +X. ' +
                'The exported yaw points that face at the enclosed floor.',
      rotationField: 'yaw',
      // yaw 0 = +X = screen-up, and +90 turns toward +Y = screen-right.
      rotation: function (screenAngle) { return norm360(screenAngle); },
      position: function (u, v, elevCm, ctx) {
        return {
          x: round((ctx.originRow - (v - ctx.minY)) * ctx.cell),
          y: round((u - ctx.minX) * ctx.cell),
          z: round(elevCm)
        };
      }
    },

    unity: {
      id: 'unity',
      name: 'Unity',
      schema: schemaFor('unity'),
      ext: '.unity.json',
      unit: 'm',
      scaleFromCm: 0.01,
      upAxis: 'Y',
      handedness: 'left',
      axisNote: 'Y-up, left-handed. Screen-right is +X, screen-up is +Z, Y is elevation.',
      meshNote: 'Wall panels span local X (width = cellSize) and face local +Z (the prefab\'s ' +
                'forward). The exported rotation points that face at the enclosed floor.',
      rotationField: 'rotationY',
      // Unity's Y rotation is clockwise viewed from above: 0 faces +Z
      // (screen-up), 90 faces +X (screen-right). Same sense as screenAngle.
      rotation: function (screenAngle) { return norm360(screenAngle); },
      position: function (u, v, elevCm, ctx) {
        var m = ctx.cell * 0.01;
        return {
          x: round((u - ctx.minX) * m),
          y: round(elevCm * 0.01),
          z: round((ctx.originRow - (v - ctx.minY)) * m)
        };
      }
    },

    godot: {
      id: 'godot',
      name: 'Godot 4',
      schema: schemaFor('godot'),
      ext: '.godot.json',
      unit: 'm',
      scaleFromCm: 0.01,
      upAxis: 'Y',
      handedness: 'right',
      axisNote: 'Y-up, right-handed. Screen-right is +X, screen-down is +Z, Y is elevation.',
      meshNote: 'Wall panels span local X (width = cellSize) and face local -Z (a Node3D\'s ' +
                'forward). The exported rotation points that face at the enclosed floor.',
      rotationField: 'rotationY',
      /* Godot is right-handed, so a positive Y rotation turns the opposite way
       * from Unity, and a Node3D's forward is -Z rather than +Z. Those two
       * differences do NOT cancel: forward -Z already points screen-up here
       * (since screen-down is +Z), so only the turn direction needs negating. */
      rotation: function (screenAngle) { return norm360(-screenAngle); },
      position: function (u, v, elevCm, ctx) {
        var m = ctx.cell * 0.01;
        return {
          x: round((u - ctx.minX) * m),
          y: round(elevCm * 0.01),
          z: round((v - ctx.minY) * m)
        };
      },
      // Godot's script API takes radians; ship both so neither side converts.
      extraRotation: function (deg) {
        return { rotationYRad: round(deg * Math.PI / 180, 6) };
      }
    }
  };

  var ORDER = ['unreal', 'unity', 'godot'];

  function norm360(a) {
    var r = a % 360;
    if (r < 0) r += 360;
    return r === 0 ? 0 : r;      // collapse -0, which reads as a bug in output
  }
  function round(n, dp) {
    var f = Math.pow(10, dp == null ? 3 : dp);
    return Math.round(n * f) / f;
  }

  /* Build the per-export context the position functions close over.
   * 'grid' mode zeroes the anchor so cell (0,0) lands on the world origin —
   * for Unreal and Unity that means the row axis simply runs negative. */
  function makeContext(engineId, mode, bounds, cell) {
    if (mode === 'grid') return { originRow: 0, minX: 0, minY: 0, cell: cell };
    return { originRow: bounds.rows, minX: bounds.minX, minY: bounds.minY, cell: cell };
  }

  function get(id) { return ENGINES[id] || ENGINES.unreal; }

  root.LVL = root.LVL || {};
  root.LVL.Engines = {
    all: ENGINES, order: ORDER, get: get,
    makeContext: makeContext, norm360: norm360, round: round,
    schemaFor: schemaFor, isKnownSchema: isKnownSchema,
    SCHEMA_FAMILY: SCHEMA_FAMILY, SCHEMA_VERSION: SCHEMA_VERSION,
    LEGACY_SCHEMA_PREFIXES: LEGACY_SCHEMA_PREFIXES
  };
})(this);
