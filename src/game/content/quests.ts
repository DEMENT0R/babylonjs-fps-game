import type { QuestDef } from "../types";

export const QUESTS: QuestDef[] = [
  {
    id: "q_arena_foundry_yard",
    title: "Очистить литейный двор",
    description: "Уничтожьте все волны демонов, прорвавшихся на территорию завода ОАК.",
    type: "purge",
    arenaId: "arena_foundry_yard",
    rewardTokens: 2,
  },
  {
    id: "q_arena_smelter",
    title: "Разрушить демоническое гнездо",
    description: "Уничтожьте гнездо в плавильном цехе и добейте оставшихся демонов.",
    type: "goreNest",
    arenaId: "arena_smelter",
    rewardTokens: 3,
  },
  {
    id: "q_arena_hellgate",
    title: "Закрыть врата Преисподней",
    description: "Уничтожьте демонов, удерживающих разлом, и расчистите путь к цитадели.",
    type: "purge",
    arenaId: "arena_hellgate",
    rewardTokens: 3,
  },
  {
    id: "q_arena_slaughter",
    title: "Обезглавить арену Мясника",
    description: "Убейте Манкубусов и их свиту, чтобы лишить Преисподнюю осадных сил.",
    type: "purge",
    arenaId: "arena_slaughter",
    rewardTokens: 4,
  },
  {
    id: "q_arena_citadel",
    title: "Прорваться через Цитадель",
    description: "Сломите сопротивление элиты Преисподней на подступах к трону.",
    type: "purge",
    arenaId: "arena_citadel",
    rewardTokens: 4,
  },
  {
    id: "q_arena_tyrant",
    title: "Свергнуть Тирана Разрушения",
    description: "Убейте Тирана и его прислужников. Трон должен пасть.",
    type: "boss",
    arenaId: "arena_tyrant",
    rewardTokens: 6,
  },
];
