import "./style.css";
import { createStage2View } from "./stage2/stage2-view.ts";
import { createStage3View } from "./stage3/stage3-view.ts";
import { createStoryView } from "./story/story-view.ts";
import { createWorkbenchView } from "./workbench/workbench-view.ts";

export type AppMode = "story" | "stage1" | "stage2" | "stage3";

async function boot() {
  const root = document.getElementById("app")!;
  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <span class="brand-title">KERKIS</span>
        <span class="brand-greek">κερκίς</span>
        <nav class="mode-switch" aria-label="Workspace mode">
          <button data-mode="story" class="mode-btn active" aria-current="page">Story</button>
          <button data-mode="stage1" class="mode-btn">1 · Pixels</button>
          <button data-mode="stage2" class="mode-btn">2 · RAM VM</button>
          <button data-mode="stage3" class="mode-btn">3 · Warp</button>
        </nav>
      </div>
      <div id="storyToolbar" class="story-toolbar">
        <a href="#ch-00" class="ch-link">Part I · 00–07</a>
        <a href="#ch-03" class="ch-link">03 Juggling</a>
        <a href="#ch-06" class="ch-link">06 Ping-Pong</a>
        <a href="#ch-08" class="ch-link ch-part">Part II · 08 RAM</a>
        <a href="#ch-09" class="ch-link">09 DOES&gt;</a>
        <a href="#ch-10" class="ch-link">10 Staging</a>
        <a href="#ch-11" class="ch-link ch-part">Part III · 11 Warp</a>
        <a href="#ch-12" class="ch-link">12 Scan &amp; Sort</a>
        <a href="#ch-13" class="ch-link">13 Silicon</a>
        <a
          href="https://github.com/Dmytro-Kopylov-personal/kerkis"
          target="_blank"
          rel="noopener noreferrer"
          class="ch-link ch-gh"
          aria-label="Kerkis source code on GitHub"
          >GitHub ↗</a
        >
      </div>
      <div id="s1Toolbar" class="topbar-controls" hidden></div>
      <div id="s2Toolbar" class="topbar-controls" hidden></div>
      <div id="s3Toolbar" class="topbar-controls" hidden></div>
    </header>

    <div id="storyHost" class="story-host"></div>
    <div id="s1Host" class="wb-host" hidden></div>
    <div id="s2Host" class="wb-host" hidden></div>
    <div id="s3Host" class="wb-host" hidden></div>
  `;

  const storyToolbar = document.getElementById("storyToolbar")!;
  const s1Toolbar = document.getElementById("s1Toolbar")!;
  const s2Toolbar = document.getElementById("s2Toolbar")!;
  const s3Toolbar = document.getElementById("s3Toolbar")!;
  const storyHost = document.getElementById("storyHost")!;
  const s1Host = document.getElementById("s1Host")!;
  const s2Host = document.getElementById("s2Host")!;
  const s3Host = document.getElementById("s3Host")!;

  const stage1 = createWorkbenchView(s1Host, s1Toolbar);
  const stage2 = createStage2View(s2Host, s2Toolbar);
  const stage3 = createStage3View(s3Host, s3Toolbar);

  let currentMode: AppMode = "story";
  let modeSeq = 0;

  const syncHash = (mode: AppMode) => {
    const cur = window.location.hash;
    if (mode === "story") {
      if (cur === "#stage1" || cur === "#stage2" || cur === "#stage3") {
        history.replaceState(null, "", "#story");
      }
    } else if (cur !== `#${mode}`) {
      history.replaceState(null, "", `#${mode}`);
    }
  };

  const setMode = async (mode: AppMode, lessonId?: string, customCode?: string, updateHash = true) => {
    const req = ++modeSeq;
    currentMode = mode;
    root.querySelectorAll<HTMLElement>("[data-mode]").forEach((btn) => {
      const isActive = btn.dataset.mode === mode;
      btn.classList.toggle("active", isActive);
      if (isActive) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    });

    root.querySelectorAll<HTMLElement>("[data-drawer], .ref-drawer").forEach((drawer) => {
      drawer.hidden = true;
    });

    storyToolbar.hidden = mode !== "story";
    story.setActive(mode === "story");
    stage1.setActive(false);
    stage2.setActive(false);
    stage3.setActive(false);

    if (mode === "stage1") {
      await stage1.mount();
      if (req !== modeSeq) return;
      if (lessonId) {
        await stage1.loadLesson(lessonId, customCode);
        if (req !== modeSeq) return;
      }
      stage1.setActive(true);
    } else if (mode === "stage2") {
      await stage2.mount();
      if (req !== modeSeq) return;
      if (lessonId) {
        await stage2.loadPreset(lessonId);
        if (req !== modeSeq) return;
      }
      stage2.setActive(true);
    } else if (mode === "stage3") {
      await stage3.mount();
      if (req !== modeSeq) return;
      if (lessonId) {
        await stage3.loadLab(lessonId);
        if (req !== modeSeq) return;
      }
      stage3.setActive(true);
    }

    if (updateHash) syncHash(mode);
  };

  const story = createStoryView(
    storyHost,
    (lessonId, customCode) => void setMode("stage1", lessonId, customCode),
    (target, itemId) => void setMode(target, itemId),
  );

  story.mount();

  const applyHashRoute = async () => {
    const h = window.location.hash.replace(/^#/, "");
    if (h === "stage1" || h === "stage2" || h === "stage3") {
      await setMode(h, undefined, undefined, false);
    } else {
      if (currentMode !== "story") {
        await setMode("story", undefined, undefined, false);
      } else {
        story.setActive(true);
      }
      if (h && h !== "story") {
        const targetEl = document.getElementById(h);
        targetEl?.scrollIntoView({ behavior: "smooth" });
      }
    }
  };

  await applyHashRoute();

  window.addEventListener("hashchange", () => void applyHashRoute());

  root.querySelectorAll<HTMLElement>("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => void setMode(btn.dataset.mode as AppMode));
  });
}

void boot();
