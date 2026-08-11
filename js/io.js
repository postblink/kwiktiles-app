/* KwikTiles — file I/O.
 *
 * Runs in two environments and picks at runtime:
 *   - Tauri: real native save/open dialogs and direct filesystem writes.
 *   - Plain browser: File System Access API where available, otherwise a
 *     download + <input type=file>. Same call sites either way.
 */
(function (root) {
  'use strict';
  var M = root.LVL.Model;

  function hasTauri() {
    return !!(root.__TAURI__ && root.__TAURI__.dialog && root.__TAURI__.fs);
  }

  /* ------------------------------------------------------ project server
   * When launched through kwiktiles.py the editor gets a real project
   * folder on disk: named projects, a picker to open them, and saves that
   * land in a predictable place rather than the downloads directory. When
   * opened as a bare file:// page none of this exists and everything falls
   * back to browser pickers, so the app works either way.
   */
  var server = { available: false, projects: null, exports: null };

  function probeServer() {
    if (!root.fetch || root.location.protocol === 'file:') return Promise.resolve(false);
    return fetch('api/ping', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (info) {
        if (!info || !info.ok) return false;
        server.available = true;
        server.projects = info.projects;
        server.exports = info.exports;
        return true;
      })
      .catch(function () { return false; });
  }

  /* Optional per-project entity definitions. Drop an entities.json next to
   * index.html to point every kind at your own Blueprints or add your own.
   * A missing file is the normal case, not an error. */
  function loadEntityDefs() {
    if (!root.fetch) return Promise.resolve(0);
    return fetch('entities.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (defs) {
        return defs ? M.registerEntityKinds(defs) : 0;
      })
      .catch(function () { return 0; });
  }

  function listProjects() {
    return fetch('api/list', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { return d.projects || []; });
  }

  function loadProject(name) {
    return fetch('api/load?name=' + encodeURIComponent(name), { cache: 'no-store' })
      .then(function (r) {
        return r.json().then(function (d) {
          if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
          return d;
        });
      });
  }

  /* `overwrite` exists because every extension a project can be opened under
   * saves to the same native filename, so a document that merely shares a base
   * name can land on top of a different one. The server refuses that with a
   * 409 and the caller has to ask a human. The refusal carries `needsOverwrite`
   * so a caller can tell "this would destroy something" apart from an ordinary
   * failure, which is the distinction that matters at the call site. */
  function saveToServer(endpoint, name, text, overwrite) {
    return fetch('api/' + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, json: text, overwrite: !!overwrite })
    }).then(function (r) {
      return r.json().then(function (d) {
        if (!r.ok || d.error) {
          var e = new Error(d.error || ('HTTP ' + r.status));
          e.needsOverwrite = !!d.needsOverwrite;
          throw e;
        }
        return d;
      });
    });
  }

  // ------------------------------------------------------- serialisation
  /* Drop overrides that no longer border any floor, so saved files do not
   * accumulate invisible junk from erased rooms. */
  function compact(level) {
    for (var i = 0; i < level.floors.length; i++) {
      var f = level.floors[i], dead = [];
      for (var k in f.edges) {
        var e = M.parseEdgeKey(k);
        var n = M.edgeNeighbors(e.o, e.x, e.y);
        if (!M.isFloorCell(f, n[0].x, n[0].y) && !M.isFloorCell(f, n[1].x, n[1].y)) dead.push(k);
      }
      for (var d = 0; d < dead.length; d++) delete f.edges[dead[d]];
    }
    return level;
  }

  function serialize(level) {
    compact(level);
    level.modified = new Date().toISOString();
    return JSON.stringify(level, null, 2);
  }

  /* Last import produced these notes; the caller surfaces them so a lossy
   * conversion is never silent. Reset on every deserialize. */
  var lastImportWarnings = [];

  /* Content identity for a source document, so a stale export is detectable.
   *
   * cyrb53: fast, synchronous, no dependencies, ~53 bits. This is a DRIFT
   * check, not a security boundary — the question is "is this still the file
   * that produced that export", and an accidental collision on two hand-edited
   * level files is not a risk worth an async crypto.subtle call for.
   *
   * Hashing the TEXT rather than the parsed object is deliberate: key order and
   * number formatting are part of what changed if someone edited the file.
   */
  function contentHash(text) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57, i, ch;
    for (i = 0; i < text.length; i++) {
      ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
    return 'cyrb53:' + n.toString(16);
  }

  function deserialize(text, sourceName) {
    var data = JSON.parse(text);
    lastImportWarnings = [];
    if (!data || typeof data !== 'object') throw new Error('Not a valid level file.');
    /* Reject an EXPORT being opened as a project. Asks engines.js rather than
     * carrying its own list of names — that list is exactly what goes stale on
     * a rename, and an export from an older build is the file most likely to be
     * mixed up in the first place. */
    if (root.LVL.Engines && root.LVL.Engines.isKnownSchema(data.schema))
      throw new Error('That is an EXPORTED ' + (data.engine || 'engine') +
        ' file, not an editable project. Open the .lvl.json instead.');

    /* Stamp provenance BEFORE any conversion, so it describes the document the
     * user actually opened rather than whatever it was turned into. */
    var provenance = {
      kind: (root.LVL.ImportHermes && root.LVL.ImportHermes.detect(data))
        ? 'hermeslvl' : 'kwiktiles',
      name: sourceName || null,
      contentHash: contentHash(text),
      bytes: text.length,
      importedAt: new Date().toISOString()
    };

    // A HermesLvl project is converted on the way in rather than rejected.
    if (root.LVL.ImportHermes && root.LVL.ImportHermes.detect(data)) {
      var res = root.LVL.ImportHermes.convert(data);
      lastImportWarnings = res.warnings;
      var converted = migrate(res.level);
      converted.source = provenance;
      return converted;
    }

    if (!data.floors || !data.floors.length) throw new Error('File has no floors.');
    var lvl = migrate(data);
    /* A native project carries its own provenance forward if it has one: the
     * upstream document is still the thing an export can drift from, and
     * re-saving in KwikTiles does not change that. */
    if (!lvl.source) lvl.source = provenance;
    return lvl;
  }

  function takeImportWarnings() {
    var w = lastImportWarnings;
    lastImportWarnings = [];
    return w;
  }

  /* Forward-compatible loader: fills in anything a newer field expects so an
   * older file still opens cleanly rather than throwing somewhere deep in the
   * renderer. */
  function migrate(data) {
    data.schema = M.SCHEMA;
    data.grid = data.grid || {};
    if (!data.grid.cellSize) data.grid.cellSize = 400;
    if (!data.grid.width) data.grid.width = 128;
    if (!data.grid.height) data.grid.height = 128;
    if (data.wallHeight == null) data.wallHeight = 400;
    if (data.floorThickness == null) data.floorThickness = 20;
    if (data.activeFloor == null) data.activeFloor = 0;
    if (!data.theme) data.theme = 'castle';
    if (data.notes == null) data.notes = '';
    for (var i = 0; i < data.floors.length; i++) {
      var f = data.floors[i];
      f.id = f.id || M.uid('flr');
      f.name = f.name || ('Floor ' + i);
      if (f.elevation == null) f.elevation = i * (data.wallHeight || 400);
      f.cells = f.cells || {};
      f.edges = f.edges || {};
      f.entities = f.entities || [];
      f.regions = f.regions || [];
      if (f.visible == null) f.visible = true;
      for (var e = 0; e < f.entities.length; e++) {
        f.entities[e].id = f.entities[e].id || M.uid('ent');
        f.entities[e].rot = f.entities[e].rot || 0;
        f.entities[e].props = f.entities[e].props || {};
      }
      for (var r = 0; r < f.regions.length; r++) {
        f.regions[r].id = f.regions[r].id || M.uid('rgn');
        f.regions[r].tags = f.regions[r].tags || [];
      }
    }
    if (data.activeFloor >= data.floors.length) data.activeFloor = 0;
    return data;
  }

  // -------------------------------------------------------------- save
  function saveDialog(defaultName, content, filters) {
    if (hasTauri()) {
      var d = root.__TAURI__.dialog, fs = root.__TAURI__.fs;
      return d.save({ defaultPath: defaultName, filters: filters }).then(function (path) {
        if (!path) return null;
        return fs.writeTextFile(path, content).then(function () { return path; });
      });
    }
    if (root.showSaveFilePicker) {
      var accept = {};
      var exts = ['.json'];
      if (filters && filters[0] && filters[0].extensions) {
        exts = filters[0].extensions.map(function(e) { return '.' + e; });
      }
      accept['application/json'] = exts;
      return root.showSaveFilePicker({
        suggestedName: defaultName,
        types: [{ description: filters && filters[0] ? filters[0].name : 'JSON', accept: accept }]
      }).then(function (handle) {
        return handle.createWritable().then(function (w) {
          return w.write(content).then(function () {
            return w.close().then(function () { return handle.name; });
          });
        });
      }).catch(function (err) {
        if (err && err.name === 'AbortError') return null;
        download(defaultName, content);
        return defaultName;
      });
    }
    download(defaultName, content);
    return Promise.resolve(defaultName);
  }

  function download(name, content) {
    var blob = new Blob([content], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  // -------------------------------------------------------------- open
  function openDialog(filters) {
    if (hasTauri()) {
      var d = root.__TAURI__.dialog, fs = root.__TAURI__.fs;
      return d.open({ multiple: false, filters: filters }).then(function (path) {
        if (!path) return null;
        var p = Array.isArray(path) ? path[0] : path;
        return fs.readTextFile(p).then(function (txt) { return { name: p, text: txt }; });
      });
    }
    return new Promise(function (resolve) {
      var inp = document.createElement('input');
      inp.type = 'file';
      var acceptStr = '.json,application/json';
      if (filters && filters[0] && filters[0].extensions) {
        acceptStr = filters[0].extensions.map(function(e) { return '.' + e; }).join(',');
      }
      inp.accept = acceptStr;
      inp.onchange = function () {
        var file = inp.files && inp.files[0];
        if (!file) { resolve(null); return; }
        var fr = new FileReader();
        fr.onload = function () { resolve({ name: file.name, text: String(fr.result) }); };
        fr.onerror = function () { resolve(null); };
        fr.readAsText(file);
      };
      // a cancelled picker fires nothing, so resolve(null) on window refocus
      var settled = false;
      inp.addEventListener('change', function () { settled = true; });
      root.addEventListener('focus', function once() {
        root.removeEventListener('focus', once);
        setTimeout(function () { if (!settled) resolve(null); }, 500);
      });
      inp.click();
    });
  }

  // ------------------------------------------------------- autosave
  var AUTOSAVE_KEY = 'kwiktiles.autosave.v1';
  var LEGACY_AUTOSAVE_KEY = 'lclaudelvl.autosave.v1';   // pre-rename
  function autosave(level) {
    try {
      root.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({
        at: Date.now(), level: level
      }));
      return true;
    } catch (e) { return false; }   // quota or private mode — non-fatal
  }
  function loadAutosave() {
    try {
      var raw = root.localStorage.getItem(AUTOSAVE_KEY);
      // Carry a pre-rename autosave over rather than silently losing the
      // session someone had open when they updated.
      if (!raw) {
        var legacy = root.localStorage.getItem(LEGACY_AUTOSAVE_KEY);
        if (legacy) {
          root.localStorage.setItem(AUTOSAVE_KEY, legacy);
          root.localStorage.removeItem(LEGACY_AUTOSAVE_KEY);
          raw = legacy;
        }
      }
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || !d.level) return null;
      return { at: d.at, level: migrate(d.level) };
    } catch (e) { return null; }
  }
  function clearAutosave() {
    try {
      root.localStorage.removeItem(AUTOSAVE_KEY);
      root.localStorage.removeItem(LEGACY_AUTOSAVE_KEY);
    } catch (e) {}
  }

  function safeName(s, ext) {
    var base = String(s || 'level').replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '');
    return (base || 'level') + ext;
  }

  // ------------------------------------------------------- share strings
  /* Gzip-compress a level into a portable base64 string. Two people can pass a
   * level back and forth by pasting this string — no file system, no backend,
   * no account. The same string doubles as a URL hash for one-click sharing. */

  function bytesToBase64(bytes) {
    var bin = '', chunk = 8192;
    for (var i = 0; i < bytes.length; i += chunk)
      bin += String.fromCharCode.apply(null, bytes.slice(i, Math.min(i + chunk, bytes.length)));
    return btoa(bin);
  }
  function base64ToBytes(b64) {
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function encodeShare(level) {
    if (typeof CompressionStream === 'undefined')
      throw new Error('This browser does not support shared strings. Use Chrome or Edge.');
    var json = JSON.stringify(level);            // compact — the pipe eats whitespace anyway
    var enc = new TextEncoder().encode(json);
    var cs = new CompressionStream('gzip');
    var writer = cs.writable.getWriter();
    writer.write(enc);
    writer.close();
    var reader = cs.readable.getReader(), chunks = [];
    while (true) {
      var r = await reader.read();
      if (r.done) break;
      chunks.push(r.value);
    }
    var total = 0;
    for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Uint8Array(total);
    var off = 0;
    for (var j = 0; j < chunks.length; j++) { out.set(chunks[j], off); off += chunks[j].length; }
    return 'v1:' + bytesToBase64(out);
  }

  async function decodeShare(str) {
    if (!str) throw new Error('Nothing to import.');
    str = str.trim();
    if (str.indexOf('v1:') === 0) str = str.substring(3);
    var bytes = base64ToBytes(str);
    var ds = new DecompressionStream('gzip');
    var writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    var reader = ds.readable.getReader(), chunks = [];
    while (true) {
      var r = await reader.read();
      if (r.done) break;
      chunks.push(r.value);
    }
    var total = 0;
    for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Uint8Array(total);
    var off = 0;
    for (var j = 0; j < chunks.length; j++) { out.set(chunks[j], off); off += chunks[j].length; }
    return new TextDecoder().decode(out);
  }

  function detectShareString(str) {
    if (!str) return false;
    return str.trim().indexOf('v1:') === 0;
  }

  root.LVL = root.LVL || {};
  root.LVL.IO = {
    hasTauri: hasTauri,
    server: server, probeServer: probeServer, loadEntityDefs: loadEntityDefs,
    listProjects: listProjects, loadProject: loadProject, saveToServer: saveToServer,
    serialize: serialize, deserialize: deserialize, migrate: migrate, compact: compact,
    takeImportWarnings: takeImportWarnings,
    saveDialog: saveDialog, openDialog: openDialog, download: download,
    autosave: autosave, loadAutosave: loadAutosave, clearAutosave: clearAutosave,
    safeName: safeName,
    encodeShare: encodeShare, decodeShare: decodeShare, detectShareString: detectShareString
  };
})(this);
