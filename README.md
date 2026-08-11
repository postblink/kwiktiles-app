# KwikTiles

A grid level editor that runs entirely in the browser. Draw rooms, walls, doors, stairs and
entities across multiple floors, then export for Unreal, Unity or Godot.

**Live: https://postblink.github.io/kwiktiles-app/**

## This repository is a published build

The source lives in a private repository; this holds only the static `app/` directory, which is
everything the editor needs — plain HTML, CSS and IIFE modules with no build step, no bundler and
no dependencies.

## Running it without a server

Everything works from a static host. There is no backend here, so:

- **Save** downloads a `.ktiles.json` file; **Open** reads one back.
- **Copy Share String** compresses the whole level into a portable `v1:` block of text you can
  paste into a message — or into a URL fragment, which the editor imports on load.
- Levels live in your browser and in the files you save. Nothing is uploaded anywhere.

Run it locally by serving this directory with anything static, e.g. `python3 -m http.server`.

## Entities

`entities.example.json` shows the schema for defining your own entity kinds. Copy it to
`entities.json` beside `index.html` and the editor will offer them. A missing `entities.json` is
the normal case, not an error.
