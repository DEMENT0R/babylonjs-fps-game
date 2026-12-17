export type ChangeKind = "feat" | "fix" | "content" | "docs";

export interface ChangelogChange {
  kind: ChangeKind;
  text: string;
}

export interface ChangelogRelease {
  version: string;
  date: string;
  title: string;
  changes: ChangelogChange[];
}

/** In-game changelog. Keep in sync with CHANGELOG.md at the repository root. */
export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: "1.3.0",
    date: "2026-12-18",
    title: "Качество, доступность и мобильный UX",
    changes: [
      {
        kind: "feat",
        text: "Добавлены уровни сложности «Щадящий / Стандарт / Кошмар» (входящий урон −35% / 100% / +30%) с переключением в паузе.",
      },
      {
        kind: "feat",
        text: "Добавлена помощь прицеливанию для геймпада и тачскрина с переключателем в настройках; скорость обзора геймпада повышена.",
      },
      {
        kind: "fix",
        text: "Исправлена прокрутка главного меню в альбомной ориентации на низких экранах и наложение HUD/брифинга/субтитров на тач-управление в портрете.",
      },
      {
        kind: "fix",
        text: "Расширена стартовая подсказка по управлению; брифинг скрывается по реальному времени; фокус геймпада сохраняется в «Темах и скинах»; добавлены reduced-motion и aria-live для субтитров.",
      },
    ],
  },
  {
    version: "1.2.0",
    date: "2026-12-18",
    title: "Темы, скины и Blender-модели",
    changes: [
      {
        kind: "feat",
        text: "Добавлены темы и скины: палитра ролей перекрашивает существующие процедурные 3D-объекты, цветокоррекция меняет текстуры и небо, а выбор сохраняется в настройках.",
      },
      {
        kind: "feat",
        text: "Экран «Темы и скины» в главном меню и паузе, тема в настройках видео и активная тема в шапке меню.",
      },
      {
        kind: "content",
        text: "Тема «Перекованные» подключает авторские GLB из Blender: анимированного героя на подиуме, Импа, Рыцаря Ада, Какодемона и новое окружение. Тема «Криогенный разлом» показывает перекраску без новых моделей.",
      },
      {
        kind: "fix",
        text: "Добавлены следы попаданий на поверхностях, подпалины, пыль, искры и вылетающие гильзы с физикой.",
      },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-17",
    title: "Ченджлог и создатели",
    changes: [
      {
        kind: "feat",
        text: "В главное меню и паузу добавлены экраны «Ченджлог» и «Создатели» с управлением с клавиатуры, геймпада и тачскрина.",
      },
      {
        kind: "docs",
        text: "В проект добавлены CHANGELOG.md и CREDITS.md; README ссылается на историю обновлений и авторов.",
      },
    ],
  },
  {
    version: "1.0.1",
    date: "2026-12-17",
    title: "Паритет с DOOM Eternal",
    changes: [
      {
        kind: "fix",
        text: "Управление: E — единое контекстное действие, C — бензопила, R — огнемёт, Q/Tab — колесо оружия; геймпад: A/B/X/Y/RB/R3/RT/LT, LB не используется.",
      },
      {
        kind: "fix",
        text: "Blood Punch: два Glory Kill дают заряд, волна 360° состоит из внутреннего и внешнего круга; заряд тратится только при попадании, пустой удар переходит в слабый удар рукой.",
      },
      {
        kind: "fix",
        text: "Бензопила: имп и зомби стоят 1 топливо, тяжёлые демоны — 3; первая единица автоматически восстанавливается за 20 секунд; казнь не заряжает Blood Punch.",
      },
      {
        kind: "fix",
        text: "Мясной крюк только подтягивает без урона и поджога; рывок не даёт кадров неуязвимости; короткое нажатие колеса оружия возвращает предыдущий ствол.",
      },
      {
        kind: "content",
        text: "Кодекс, подсказки HUD, тач-кнопка контекста и документация обновлены под исправленные правила.",
      },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-12-17",
    title: "Первый релиз ETERNAL FRONTIER",
    changes: [
      {
        kind: "feat",
        text: "Кампания: 3 миссии, 6 арен, волны демонов, Горнило и финальный босс «Тиран Разрушения» с тремя фазами.",
      },
      {
        kind: "content",
        text: "6 типов демонов, 5 стволов с alt-fire, 6 улучшений Преторского арсенала, слабые точки, лут, комбо и сохранение прогресса.",
      },
      {
        kind: "feat",
        text: "Управление: клавиатура и мышь с Pointer Lock, геймпад с вибрацией, тачскрин с виртуальным стиком, обзором и кнопками действий.",
      },
      {
        kind: "feat",
        text: "Процедурная графика и звук: PBR-текстуры, модели, освещение, кровь и расчленёнка, Web Audio SFX, эмбиент и адаптивная музыка.",
      },
      {
        kind: "feat",
        text: "Интерфейс: HUD, радиальное колесо оружия, настройки, кодекс, арсенал, брифинги, субтитры, экраны поражения и победы.",
      },
      {
        kind: "docs",
        text: "Стек Vite + TypeScript + Babylon.js, статическая сборка для GitHub Pages и правило атомарных коммитов.",
      },
    ],
  },
];

export interface CreditLink {
  label: string;
  href: string;
}

export interface CreditTech {
  name: string;
  detail: string;
}

/** In-game credits. Keep in sync with CREDITS.md at the repository root. */
export const CREDITS = {
  creator: {
    name: "Maxim Bezrukavnikov",
    alias: "DEMENT0R",
    role: "Создатель, гейм-дизайн и разработка",
    bio: "Автор идеи и игрового цикла ETERNAL FRONTIER, процедурной графики, звука и интерфейса. Ведёт проект в открытом репозитории на GitHub.",
    links: [
      { label: "GitHub · DEMENT0R", href: "https://github.com/DEMENT0R" },
      { label: "Репозиторий проекта", href: "https://github.com/DEMENT0R/babylonjs-fps-game" },
    ] as CreditLink[],
  },
  technologies: [
    { name: "Babylon.js 8", detail: "WebGL2-рендер, PBR-материалы, GlowLayer, glTF-загрузчик и постобработка" },
    { name: "TypeScript + Vite", detail: "Типизация, сборка и статический деплой на GitHub Pages" },
    { name: "Blender 5.3 + Python", detail: "Авторские GLB-модели и анимации: герой, демоны, окружение" },
    { name: "Web Audio API", detail: "Процедурные SFX, эмбиент и адаптивная музыка" },
    { name: "Gamepad API · Pointer Lock · Touch Events", detail: "Клавиатура и мышь, геймпады, тачскрин" },
    { name: "Canvas 2D", detail: "Процедурные текстуры, normal/emissive-карты, иконки, декали и цветокоррекция" },
  ] as CreditTech[],
  inspiration: {
    title: "DOOM Eternal",
    owner: "id Software / Bethesda Softworks",
    note: "ETERNAL FRONTIER — некоммерческий фанатский проект по мотивам DOOM Eternal. Он не связан с id Software, Bethesda или ZeniMax и не одобрен ими. Все названия и товарные знаки принадлежат их владельцам.",
  },
  assets:
    "Текстуры, освещение, эффекты крови, звук и музыка генерируются кодом; GLB-модели тем собраны авторским скриптом для Blender. Сторонние ассеты и оригинальные файлы DOOM Eternal не используются.",
  thanks: [
    "id Software и Bethesda — за DOOM Eternal, вдохновивший этот проект.",
    "Команде Babylon.js — за открытый WebGL-движок и документацию.",
    "Всем игрокам и тестировщикам, которые проверяли арены, управление и баланс.",
  ],
};
