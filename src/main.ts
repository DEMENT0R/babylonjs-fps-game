import "./style.css";
import { Game } from "./core/Game";

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>("#game-canvas");
  const bootEl = document.querySelector<HTMLElement>("#boot");
  const bar = document.querySelector<HTMLElement>("#boot-progress");
  const status = document.querySelector<HTMLElement>("#boot-status");
  if (!canvas) throw new Error("Missing #game-canvas");

  const game = new Game(canvas);
  try {
    await game.init((progress, text) => {
      if (bar) bar.style.width = `${Math.max(4, Math.min(100, progress))}%`;
      if (status) status.textContent = text;
    });
    if (bootEl) {
      bootEl.classList.add("boot--hidden");
      window.setTimeout(() => bootEl.remove(), 700);
    }
  } catch (error) {
    console.error("ETERNAL FRONTIER boot failed", error);
    if (status) {
      status.textContent = "Не удалось запустить WebGL. Обновите браузер или включите аппаратное ускорение.";
    }
    if (bar) bar.style.background = "#e3321b";
  }
}

void boot();
