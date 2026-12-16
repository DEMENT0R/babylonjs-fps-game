// Entry point scaffold; replaced by the game bootstrap in the core commit.
import "./style.css";

const status = document.querySelector<HTMLElement>("#boot-status");
if (status) status.textContent = "Каркас готов. Загрузка ядра…";
