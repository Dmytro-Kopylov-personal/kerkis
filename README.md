# Kerkis (`κερκίς`)

An interactive browser instrument and 3-stage study workbook for learning **Forth** and the computational paradigms that emerge from a restrictive dual-stack + SIMT GPU virtual machine.

- **Stage 1 — Stack & Pixels** *(implemented)*: Typed symbolic Forth → SSA WGSL compute compiler, 120 fps WebGPU ping-pong compute + blit canvas (with Canvas2D fallback), clickable pixel probe crosshair, token-by-token live visual stack cards, source-mapped WGSL inspector, and 6 progressive micro-exercises.
- **Stage 2 — RAM & Metaprogramming** *(planned)*: 64 KB `ArrayBuffer` Indirect Threaded Code (ITC) host VM (`NEXT`/`DOCOL`/`DODOES`, `CREATE ... DOES>`), `KERNEL: ... ;KERNEL` staging, live RAM heatmap, and snapshot rewind.
- **Stage 3 — Lanes & Collectives** *(planned)*: Warp-as-a-Stack `subgroups` combinators (`SHFL-XOR`, `SHFL-UP`, `W-SUM`, `W-SCAN`) with automatic `var<workgroup>` fallback and a 32-lane butterfly visualizer.

## Quickstart

```bash
npm install
npm run dev
```

## Verification

```bash
npm test
npm run build
```
