import "./style.css";
import { createStoryView } from "./story/story-view.ts";
import { createWorkbenchView } from "./workbench/workbench-view.ts";

type Mode = "story" | "workbench";

async function boot() {
  const root = document.getElementById("app")!;
  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <span class="brand-title">KERKIS</span>
        <span class="brand-greek">κερκίς</span>
        <nav class="mode-switch" aria-label="Workspace mode">
          <button id="modeStoryBtn" class="mode-btn active">Story</button>
          <button id="modeWorkbenchBtn" class="mode-btn">Workbench</button>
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
        <a href="#ch-08" class="ch-link">08 Next</a>
      </div>
      <div id="wbToolbar" class="topbar-controls" hidden></div>
    </header>

    <div id="storyHost" class="story-host"></div>
    <div id="wbHost" class="wb-host" hidden></div>
  `;

  const modeStoryBtn = document.getElementById("modeStoryBtn") as HTMLButtonElement;
  const modeWorkbenchBtn = document.getElementById("modeWorkbenchBtn") as HTMLButtonElement;
  const storyToolbar = document.getElementById("storyToolbar")!;
  const wbToolbar = document.getElementById("wbToolbar")!;
  const storyHost = document.getElementById("storyHost")!;
  const wbHost = document.getElementById("wbHost")!;

  let currentMode: Mode = "story";

  const workbench = createWorkbenchView(wbHost, wbToolbar);

  const setMode = async (mode: Mode, lessonId?: string, customCode?: string) => {
    currentMode = mode;
    modeStoryBtn.classList.toggle("active", mode === "story");
    modeWorkbenchBtn.classList.toggle("active", mode === "workbench");
    storyToolbar.hidden = mode !== "story";
    story.setActive(mode === "story");

    if (mode === "workbench") {
      await workbench.mount();
      if (lessonId) {
        await workbench.loadLesson(lessonId, customCode);
      }
      workbench.setActive(true);
    } else {
      workbench.setActive(false);
    }
  };

  const story = createStoryView(storyHost, (lessonId, customCode) => {
    void setMode("workbench", lessonId, customCode);
  });

  story.mount();
  story.setActive(true);

  modeStoryBtn.addEventListener("click", () => {
    if (currentMode !== "story") void setMode("story");
  });
  modeWorkbenchBtn.addEventListener("click", () => {
    if (currentMode !== "workbench") void setMode("workbench");
  });
}

void boot();
