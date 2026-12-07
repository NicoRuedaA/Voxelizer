# Voxelizer — 2D Pixel Art to 3D Voxel Generator

[![Open Live Demo](https://img.shields.io/badge/▶_Open_Live_Demo-Browser-2ea44f?style=for-the-badge)](https://nicorueda.dev/voxelizer/)

[![License: MPL-2.0](https://img.shields.io/badge/License-MPL%202.0-orange.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-253%2F253%20passing-brightgreen)](tests/voxelizer.test.js)
[![Version](https://img.shields.io/badge/version-0.6.0-blue.svg)](CHANGELOG.md)

A deterministic, browser-based tool for converting 2D pixel art into optimized 3D voxel models — designed for and by game developers.

[![Voxelizer](assets/image.gif)](https://nicorueda.dev/voxelizer/)

> **Live App:** [nicorueda.dev/voxelizer](https://nicorueda.dev/voxelizer/) — zero install, runs 100% locally in your browser.

## What is Voxelizer?

Voxelizer takes your 2D sprites and reconstructs them into 3D voxel models ready for MagicaVoxel, Blender, Unity, Godot, or any 3D engine.

It goes beyond simple extrusion: Voxelizer combines multi-view silhouette reconstruction, greedy mesh optimization, palette/material editing, and orthographic/perspective inspection in a self-contained web app.

No generative AI. No hallucinations. Only deterministic geometry and algorithms.

## Features

- Single-image and multi-view voxel reconstruction (front, back, side, and top views)
- Auto-alignment between reference views and preservation of thin features/accessories
- Greedy mesh optimization for drastically reduced polygon counts
- Palette editing and per-palette PBR material configuration
- Perspective and orthographic camera previews (`Front`, `Profile`, `Top`)
- Export to **VOX**, **OBJ/MTL**, **GLB**, and **FBX** (plus batch ZIP export)
- Web Worker processing with bounded memory budgets
- Automated regression test suite (**253/253 tests passing**)

## How It Works

1. **Alpha Thresholding:** The 2D sprite is converted into a binary silhouette mask based on pixel alpha values.
2. **Volume Extrusion & Multi-View Hull:** The mask is extruded along the Z-axis and optionally intersected with auxiliary views (`back`, `side`, `top`), keeping geometry and color assignment cleanly separated.
3. **Greedy Meshing:** Adjacent coplanar faces sharing the same material are merged into larger quads, dramatically reducing triangle count.
4. **Camera Projection:** The 3D model is rendered in Three.js with both perspective and mathematically clipped orthographic views.
5. **Quality Assured:** The core engine is backed by **253 automated regression tests** (`node --test`), covering reconstruction, alignment, exporters, camera projection, and memory budgets.

## Quick Start

**Option A — Use in your browser (no install):**

- Open **[nicorueda.dev/voxelizer](https://nicorueda.dev/voxelizer/)**

**Option B — Run locally:**

```bash
git clone https://github.com/NicoRuedaA/Voxelizer.git
cd Voxelizer
npm run dev
```

Then open `http://localhost:8080/voxelizer/` in your browser.

## Development

This project is developed using **Spec-Driven Development (SDD)** and TDD to keep every feature documented and regression-tested.

- Run the full test suite (requires Node.js 18+):
  ```bash
  npm test
  # or with detailed spec output:
  npm run test:spec
  ```
- Run syntax checks on all scripts:
  ```bash
  npm run check
  ```

---

## Changelog

For a detailed breakdown of features, architectural changes, and patch notes, see [CHANGELOG.md](CHANGELOG.md) or the [GitHub Releases](https://github.com/NicoRuedaA/Voxelizer/releases) page.

**Current Release: v0.6.0** — Predictable multi-view reconstruction, automatic view alignment, preservation of thin accessories, separated geometry/color pipeline, and 253 passing tests.

## License

This project is licensed under the [Mozilla Public License 2.0 (MPL-2.0)](LICENSE).
