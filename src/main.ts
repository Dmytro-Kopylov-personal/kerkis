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
          <button data-mode="story" class="mode-btn active">Story</button>
          <button data-mode="stage1" class="mode-btn">1 · Pixels</button>
          <button data-mode="stage2" class="mode-btn">2 · RAM VM</button>
          <button data-mode="stage3" class="mode-btn">3 · Warp</button>
        </nav>
      </div>
      <div id="storyToolbar" class="story-toolbar">
        <a href="#ch-00" class="ch-link">00 Basics</a>
        <a href="#ch-01" class="ch-link">01 Stack</a>
        <a href="#ch-02" class="ch-link">02 Pixels</a>
        <a href="#ch-03" class="ch-link">03 Juggling</a>
        <a href="#ch-04" class="ch-link">04 Factoring</a>
        <a href="#ch-05" class="ch-link">05 Branchless</a>
        <a href="#ch-06" class="ch-link">06 Ping-Pong</a>
        <a href="#ch-07" class="ch-link">07 Engine</a>
        <a href="#ch-08" class="ch-link">08 Stages 2–3</a>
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

  const setMode = async (mode: AppMode, lessonId?: string, customCode?: string) => {
    root.querySelectorAll<HTMLElement>("[data-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });

    storyToolbar.hidden = mode !== "story";
    story.setActive(mode === "story");
    stage1.setActive(false);
    stage2.setActive(false);
    stage3.setActive(false);

    if (mode === "stage1") {
      await stage1.mount();
      if (lessonId) await stage1.loadLesson(lessonId, customCode);
      stage1.setActive(true);
    } else if (mode === "stage2") {
      await stage2.mount();
      stage2.setActive(true);
    } else if (mode === "stage3") {
      await stage3.mount();
      stage3.setActive(true);
    }
  };

  const story = createStoryView(
    storyHost,
    (lessonId, customCode) => void setMode("stage1", lessonId, customCode),
    (target) => void setMode(target),
  );

  story.mount();
  story.setActive(true);

  root.querySelectorAll<HTMLElement>("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => void setMode(btn.dataset.mode as AppMode));
  });
}

void boot();
