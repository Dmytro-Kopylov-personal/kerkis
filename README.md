# Kerkis (`κερκίς`)

[![CI](https://github.com/Dmytro-Kopylov-personal/kerkis/actions/workflows/ci.yml/badge.svg)](https://github.com/Dmytro-Kopylov-personal/kerkis/actions/workflows/ci.yml)
[![Deploy](https://github.com/Dmytro-Kopylov-personal/kerkis/actions/workflows/deploy.yml/badge.svg)](https://github.com/Dmytro-Kopylov-personal/kerkis/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-4cc9c0.svg)](./LICENSE)

**Live Demo:** https://dmytro-kopylov-personal.github.io/kerkis/

[![Kerkis — Forth, LINT-64 & WebGPU Compute Study Instrument](./public/og-preview.png)](https://dmytro-kopylov-personal.github.io/kerkis/)

An interactive browser instrument and 3-stage study monograph for learning **Forth** and the computational paradigms that emerge from a restrictive dual-stack + SIMT GPU virtual machine — built with **zero runtime dependencies**.

*Named after the ancient Greek **κερκίς** (kerkis), the loom shuttle / pin-beater that weaves weft threads across warp threads.*

## What's Inside

- **Story Monograph (Default Landing):** 3-part developer-friendly narrative (Ch. 00–13 + Epilogue) starting from zero Forth/GPU assumptions with 10 embedded interactive plates, a live per-step symbolic-execution narrator, `LINT-64` hardware architecture datasheet, and diagrams.
- **Stage 1 — Stack & Pixels (`#stage1`):** Typed symbolic Forth → SSA WGSL compute compiler, 512×512 WebGPU ping-pong compute + blit canvas (with Canvas2D fallback), clickable Pixel Probe crosshair, live visual stack cards, source-mapped WGSL inspector, `? Words` cheat-sheet drawer, and 7 progressive lessons.
- **Stage 2 — RAM & Metaprogramming (`#stage2` · `LINT-64`):** Authentic 32-bit 64 KB `ArrayBuffer` Indirect Threaded Code (ITC) Forth VM (`NEXT`/`DOCOL`/`DODOES`, `CREATE ... DOES>`, bootstrapped `prelude.fs`), live register ribbon, 64 KB RAM bar, clickable Dictionary byte decoder, `ram.slice()` time-travel snapshots, and `KERNEL: ... ;KERNEL` multi-pass WebGPU staging.
- **Stage 3 — Warp-as-a-Stack (`#stage3`):** Dual-backend Warp-Forth compiler emitting both native `enable subgroups;` WGSL and portable `var<workgroup>` + `workgroupBarrier()` fallback WGSL, 32-lane horizontal warp visualizer with SVG butterfly communication arcs, live 65k-lane GPU benchmark with CPU parity checks, and 4 parallel-algorithm labs (Butterfly Sum Reduction, Hillis-Steele Prefix Scan, Complete 15-Stage 32-Lane Bitonic Sort, and 1D Haar Wavelet).

## Browser Support

| Environment | Story & Interactive Plates | Stage 1 & 2 GPU Canvas | Stage 3 65k GPU Bench |
| --- | --- | --- | --- |
| **Chrome / Edge 113+** | Full | Native WebGPU (`rgba16float` + timestamps) | Native `subgroups` (`134+`) + `workgroup` fallback |
| **Recent Safari** | Full | WebGPU (or Canvas2D fallback) | Native `subgroups` + `workgroup` fallback |
| **Firefox / Older Browsers** | Full | Automatic Canvas2D fallback | 32-lane CPU lockstep simulator |

## Architecture

```text
src/
├── core/
│   ├── kernel-compiler.ts   # Stage 1: Symbolic Forth → SSA WGSL compiler + source map
│   ├── cpu-probe.ts         # Single-pixel JS evaluator & Canvas2D fallback engine
│   ├── itc-vm.ts            # Stage 2: LINT-64 64 KB ArrayBuffer Indirect Threaded VM
│   ├── prelude.fs.ts        # Self-hosted Forth prelude compiled into LINT-64 RAM
│   ├── warp-compiler.ts     # Stage 3: Dual-backend Warp-Forth → subgroups/workgroup WGSL
│   ├── warp-sim.ts          # 32-lane lockstep warp simulator + butterfly arc recorder
│   └── html.ts              # Shared HTML-escaping helper
├── gpu/
│   ├── engine.ts            # WebGPU 512×512 ping-pong compute + blit + multi-pass engine
│   └── warp-engine.ts       # WebGPU 65,536-lane subgroup & workgroup benchmark runner
├── story/                   # 3-Part Interactive Monograph (Ch. 00–13 + 10 interactive plates)
├── workbench/               # Stage 1 4-pane interactive workbench
├── stage2/                  # Stage 2 LINT-64 RAM/Dictionary explorer & REPL
└── stage3/                  # Stage 3 32-lane warp visualizer & SVG arc workbench
```

## Quickstart

Requires **Node.js 20+** (tested on Node 22).

```bash
npm install
npm run dev
```

## Verification

```bash
npm test      # 50 Vitest unit tests across Stages 1–3
npm run build # Strict tsc --noEmit + Vite static bundle
```

## GitHub Pages Deployment

The repo ships with `.github/workflows/deploy.yml` (runs `npm test` + `npm run build` and deploys `dist/` via `actions/deploy-pages@v4`) and relative `base: './'` so it works at both `https://dmytro-kopylov-personal.github.io/kerkis/` and any custom domain.

To enable on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## License

[MIT](./LICENSE) © 2026 Dmytro Kopylov
