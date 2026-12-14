# Kerkis (`κερκίς`)

**Live Demo:** https://dmytro-kopylov-personal.github.io/kerkis/

An interactive browser instrument and 3-stage study monograph for learning **Forth** and the computational paradigms that emerge from a restrictive dual-stack + SIMT GPU virtual machine.

- **Story Monograph (Default Landing):** 3-part developer-friendly narrative (Ch. 00–13 + Epilogue) starting from zero Forth/GPU assumptions with 10 embedded interactive plates, a live per-step symbolic-execution narrator, `LINT-64` hardware architecture datasheet, and diagrams.
- **Stage 1 — Stack & Pixels:** Typed symbolic Forth → SSA WGSL compute compiler, 512×512 120 fps WebGPU ping-pong compute + blit canvas (with Canvas2D fallback), clickable Pixel Probe crosshair, live visual stack cards, source-mapped WGSL inspector, `? Words` cheat-sheet drawer, and 7 progressive lessons.
- **Stage 2 — RAM & Metaprogramming (`LINT-64`):** Authentic 32-bit 64 KB `ArrayBuffer` Indirect Threaded Code (ITC) Forth VM (`NEXT`/`DOCOL`/`DODOES`, `CREATE ... DOES>`, bootstrapped `prelude.fs`), live register ribbon, 64 KB RAM bar, clickable Dictionary byte decoder, `ram.slice()` time-travel snapshots, and `KERNEL: ... ;KERNEL` multi-pass WebGPU staging.
- **Stage 3 — Warp-as-a-Stack:** Dual-backend Warp-Forth compiler emitting both native `enable subgroups;` WGSL and portable `var<workgroup>` + `workgroupBarrier()` fallback WGSL, 32-lane horizontal warp visualizer with SVG butterfly communication arcs, live 65k-lane GPU benchmark with CPU parity checks, and 4 parallel-algorithm labs (Butterfly Sum Reduction, Hillis-Steele Prefix Scan, Complete 15-Stage 32-Lane Bitonic Sort, and 1D Haar Wavelet).

## Quickstart

```bash
npm install
npm run dev
```

## Verification

```bash
npm test      # 32 Vitest unit tests across Stages 1–3
npm run build # Strict tsc --noEmit + Vite static bundle
```

## GitHub Pages Deployment

The repo ships with `.github/workflows/deploy.yml` (runs `npm test` + `npm run build` and deploys `dist/` via `actions/deploy-pages@v4`) and relative `base: './'` so it works at both `https://dmytro-kopylov-personal.github.io/kerkis/` and any future custom subdomain.

To enable on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions** *(note: GitHub Pages requires a public repo on GitHub Free, or works on private repos with GitHub Pro)*.
