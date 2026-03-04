(() => {
  // === Конфигурация "сцены" (внутренние координаты) ===
  const W = 1920;
  const H = 1080;

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d", { alpha: false });
  const startScreen = document.getElementById("startScreen");
  const startBtn = document.getElementById("startBtn");
  const startText = document.getElementById("startText");
  // HUD элементы
  const scoreEl = document.getElementById("score");
  const comboEl = document.getElementById("combo");
  const livesEl = document.getElementById("lives");
  const pauseBtn = document.getElementById("pauseBtn");

  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlayTitle");
  const overlayText = document.getElementById("overlayText");
  const resumeBtn = document.getElementById("resumeBtn");
  const restartBtn = document.getElementById("restartBtn");
  const boilerImage = new Image();
  boilerImage.src = "assets/boiler.png";
  // === Утилиты ===
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const randi = (a, b) => Math.floor(rand(a, b + 1));
  const now = () => performance.now();
  const IDLE_TIMEOUT_MS = 60_000;
  const START_LIVES = 7; // <- поставь сколько нужно (или оставь 3)

  let lastActivityTs = performance.now();

  function markActivity() {
    lastActivityTs = performance.now();
  }

  function isStartScreenVisible() {
    return !startScreen.classList.contains("hidden");
  }

  function returnToMainScreen() {
    // Сброс к стартовым настройкам
    game.resetToStart();
    // Показ стартового экрана
    showStartScreen();
  }
  // Перевод координат pointer (в CSS-пикселях) -> внутренняя система 1920x1080
  function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    const y = ((clientY - rect.top) / rect.height) * H;
    return { x, y };
  }
  function hideStartScreen() {
    startScreen.classList.add("hidden");
  }
  startBtn.addEventListener("click", () => {
    markActivity();
    game.start();
  });
  function showStartScreen() {
    startScreen.classList.remove("hidden");
  }
  // Пересечение сегмента (p1->p2) с кругом (c,r):
  // используем расстояние от точки до отрезка.
  function segmentCircleHit(p1, p2, c, r) {
    const vx = p2.x - p1.x;
    const vy = p2.y - p1.y;
    const wx = c.x - p1.x;
    const wy = c.y - p1.y;

    const vv = vx * vx + vy * vy;
    if (vv < 1e-6) return false;

    let t = (wx * vx + wy * vy) / vv;
    t = clamp(t, 0, 1);

    const px = p1.x + vx * t;
    const py = p1.y + vy * t;

    const dx = c.x - px;
    const dy = c.y - py;
    return dx * dx + dy * dy <= r * r;
  }

  // === Игровые сущности ===
  const TYPE = {
    PIE: "pie",
    APPLE: "apple",
    CARROT: "carrot",
    POTATO: "potato",
    BERRY: "berry",
    BAD_MUSHROOM: "bad_mushroom", // поганка (не режь)
  };

  const typePool = [
    TYPE.PIE,
    TYPE.APPLE,
    TYPE.CARROT,
    TYPE.POTATO,
    TYPE.BERRY,
    TYPE.PIE,
    TYPE.APPLE,
    TYPE.CARROT,
    TYPE.POTATO,
    TYPE.BERRY,
    TYPE.BAD_MUSHROOM, // реже
  ];

  function pickType() {
    // немного подкрутим вероятность поганки
    const roll = Math.random();
    if (roll < 0.12) return TYPE.BAD_MUSHROOM;
    return typePool[randi(0, typePool.length - 2)];
  }

  class Ingredient {
    constructor(type) {
      this.type = type;

      this.r = rand(38, 62);
      if (type === TYPE.PIE) this.r = rand(55, 78);
      if (type === TYPE.BERRY) this.r = rand(30, 46);
      if (type === TYPE.BAD_MUSHROOM) this.r = rand(45, 65);

      // Спавним снизу, кидаем вверх
      this.x = rand(140, W - 140);
      this.y = H + this.r + rand(10, 80);

      const speed = rand(1200, 1400);
      this.vx = rand(-260, 260);
      this.vy = -speed;

      this.spin = rand(-3.2, 3.2);
      this.a = rand(0, Math.PI * 2);

      this.gravity = 1100;
      this.sliced = false;
      this.dead = false;

      // “сказочный” оттенок, чтобы всё выглядело как из одной вселенной
      this.magicHue = rand(0, 360);
    }

    update(dt) {
      if (this.dead) return;

      this.vy += this.gravity * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.a += this.spin * dt;

      // небольшие отбивки от стен (чтобы не улетали в космос)
      if (this.x < 90) {
        this.x = 90;
        this.vx = Math.abs(this.vx) * 0.9;
      }
      if (this.x > W - 90) {
        this.x = W - 90;
        this.vx = -Math.abs(this.vx) * 0.9;
      }

      // Если упал ниже — потеря жизни (кроме поганки: она “сама уходит”, жизнь не минусуем)
      if (this.y > H + this.r + 160) {
        this.dead = true;
        if (!this.sliced && this.type !== TYPE.BAD_MUSHROOM) {
          game.loseLife();
          game.spawnPoof(this.x, H - 40, 18, "miss");
        }
      }
    }

    draw(ctx) {
      if (this.dead) return;

      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.rotate(this.a);

      // магический “ореол”
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(0, 0, this.r + 18, 0, Math.PI * 2);
      ctx.fillStyle = `hsl(${this.magicHue} 90% 60%)`;
      ctx.fill();
      ctx.globalAlpha = 1;

      // тело ингредиента
      drawIngredientGlyph(ctx, this.type, this.r);

      ctx.restore();
    }
  }

  class Half {
    constructor(type, x, y, r, vx, vy, a, side) {
      this.type = type;
      this.x = x;
      this.y = y;
      this.r = r;
      this.vx = vx;
      this.vy = vy;
      this.a = a;
      this.spin = rand(-5.5, 5.5) + (side === "L" ? -2.5 : 2.5);
      this.gravity = 1700;
      this.dead = false;
      this.life = 1.2; // секунды до исчезновения
      this.side = side;
    }
    update(dt) {
      if (this.dead) return;
      this.vy += this.gravity * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.a += this.spin * dt;
      this.life -= dt;
      if (this.y > H + this.r + 240 || this.life <= 0) this.dead = true;
    }
    draw(ctx) {
      if (this.dead) return;
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.rotate(this.a);

      // “срез” подсветим
      ctx.globalAlpha = clamp(this.life / 1.2, 0, 1);

      drawIngredientHalf(ctx, this.type, this.r, this.side);

      ctx.restore();
      ctx.globalAlpha = 1;
    }
  }

  class Particle {
    constructor(x, y, kind = "spark") {
      this.x = x;
      this.y = y;
      this.vx = rand(-420, 420);
      this.vy = rand(-520, 220);
      this.g = 1600;
      this.life = rand(0.4, 0.9);
      this.kind = kind;
      this.size = rand(2, 6);
      this.hue = rand(0, 360);
    }
    update(dt) {
      this.vy += this.g * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.life -= dt;
    }
    draw(ctx) {
      if (this.life <= 0) return;
      ctx.save();
      ctx.globalAlpha = clamp(this.life, 0, 1);
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
      ctx.fillStyle =
        this.kind === "miss"
          ? "rgba(255,90,110,0.9)"
          : `hsla(${this.hue} 90% 60% / 0.95)`;
      ctx.fill();
      ctx.restore();
    }
  }

  // === Рисование “сказочных” ингредиентов (простая векторная стилизация) ===
  function drawIngredientGlyph(ctx, type, r) {
    // Тень
    ctx.globalAlpha = 0.18;
    ctx.beginPath();
    ctx.ellipse(10, 12, r * 0.9, r * 0.6, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#000";
    ctx.fill();
    ctx.globalAlpha = 1;

    switch (type) {
      case TYPE.PIE:
        return drawPie(ctx, r);
      case TYPE.APPLE:
        return drawApple(ctx, r);
      case TYPE.CARROT:
        return drawCarrot(ctx, r);
      case TYPE.POTATO:
        return drawPotato(ctx, r);
      case TYPE.BERRY:
        return drawBerry(ctx, r);
      case TYPE.BAD_MUSHROOM:
        return drawBadMushroom(ctx, r);
    }
  }

  function drawIngredientHalf(ctx, type, r, side) {
    // Рисуем “половинку”: клип по половине круга + линия среза
    ctx.save();
    ctx.beginPath();
    const clipX = side === "L" ? -r : 0;
    ctx.rect(clipX, -r, r, r * 2);
    ctx.clip();

    drawIngredientGlyph(ctx, type, r);

    ctx.restore();

    // линия среза
    ctx.save();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.shadowColor = "rgba(120,255,205,0.55)";
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.9);
    ctx.lineTo(0, r * 0.9);
    ctx.stroke();
    ctx.restore();
  }

  function drawPie(ctx, r) {
    // Пирожок: овальная булка + узор/надрез
    const body = `hsl(${rand(28, 45)} 55% ${rand(45, 55)}%)`;
    const crust = `hsl(${rand(28, 45)} 65% ${rand(32, 42)}%)`;

    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.05, r * 0.78, 0, 0, Math.PI * 2);
    ctx.fillStyle = body;
    ctx.fill();

    ctx.lineWidth = 6;
    ctx.strokeStyle = crust;
    ctx.stroke();

    // “магический” блеск
    ctx.globalAlpha = 0.24;
    ctx.beginPath();
    ctx.ellipse(-r * 0.22, -r * 0.18, r * 0.55, r * 0.28, -0.6, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.globalAlpha = 1;

    // надрезы
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(70,35,18,0.55)";
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(-r * 0.55, i * r * 0.18);
      ctx.lineTo(r * 0.55, i * r * 0.18);
      ctx.stroke();
    }
  }

  function drawApple(ctx, r) {
    ctx.beginPath();
    ctx.arc(-r * 0.18, 0, r * 0.72, 0, Math.PI * 2);
    ctx.arc(r * 0.22, 0, r * 0.76, 0, Math.PI * 2);
    ctx.fillStyle = "hsl(350 75% 52%)";
    ctx.fill();

    // листочек
    ctx.save();
    ctx.rotate(-0.6);
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.85, r * 0.28, r * 0.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = "hsl(120 55% 45%)";
    ctx.fill();
    ctx.restore();

    // черенок
    ctx.lineWidth = 10;
    ctx.strokeStyle = "hsl(30 45% 30%)";
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.55);
    ctx.lineTo(0, -r * 0.95);
    ctx.stroke();

    // блик
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    ctx.ellipse(-r * 0.45, -r * 0.2, r * 0.22, r * 0.42, 0.4, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawCarrot(ctx, r) {
    // морковь: треугольник + ботва
    ctx.beginPath();
    ctx.moveTo(-r * 0.35, -r * 0.55);
    ctx.lineTo(r * 0.35, -r * 0.55);
    ctx.lineTo(0, r * 1.1);
    ctx.closePath();
    ctx.fillStyle = "hsl(26 90% 55%)";
    ctx.fill();

    ctx.lineWidth = 6;
    ctx.strokeStyle = "rgba(120,60,20,0.55)";
    ctx.stroke();

    // полоски
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    for (let i = 0; i < 4; i++) {
      const t = i / 4;
      ctx.beginPath();
      ctx.moveTo(lerp(-r * 0.28, -r * 0.08, t), lerp(-r * 0.35, r * 0.85, t));
      ctx.lineTo(lerp(r * 0.28, r * 0.08, t), lerp(-r * 0.35, r * 0.85, t));
      ctx.stroke();
    }

    // ботва
    ctx.save();
    ctx.translate(0, -r * 0.62);
    ctx.strokeStyle = "hsl(115 55% 40%)";
    ctx.lineWidth = 9;
    for (let a of [-0.6, 0, 0.6]) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.sin(a) * r * 0.5, -r * 0.5);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPotato(ctx, r) {
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.95, r * 0.78, 0.2, 0, Math.PI * 2);
    ctx.fillStyle = "hsl(35 45% 52%)";
    ctx.fill();

    ctx.lineWidth = 6;
    ctx.strokeStyle = "rgba(80,50,25,0.35)";
    ctx.stroke();

    // “глазки”
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.arc(
        rand(-r * 0.4, r * 0.4),
        rand(-r * 0.25, r * 0.25),
        rand(4, 7),
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = "rgba(60,40,20,0.35)";
      ctx.fill();
    }

    // блик
    ctx.globalAlpha = 0.18;
    ctx.beginPath();
    ctx.ellipse(-r * 0.25, -r * 0.18, r * 0.45, r * 0.22, -0.4, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawBerry(ctx, r) {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
    ctx.fillStyle = "hsl(280 70% 55%)";
    ctx.fill();

    // точки-семечки
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.arc(
        rand(-r * 0.45, r * 0.45),
        rand(-r * 0.45, r * 0.45),
        rand(2, 4),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // маленький листик
    ctx.save();
    ctx.rotate(0.8);
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.95, r * 0.22, r * 0.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = "hsl(120 55% 45%)";
    ctx.fill();
    ctx.restore();
  }

  function drawBadMushroom(ctx, r) {
    // поганка: шляпка + ножка + “опасные” точки
    // шляпка
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.15, r * 1.05, r * 0.75, 0, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = "hsl(6 80% 52%)";
    ctx.fill();

    // низ шляпки
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.1, r * 0.95, r * 0.45, 0, 0, Math.PI);
    ctx.fillStyle = "hsl(28 35% 88%)";
    ctx.fill();

    // ножка
    ctx.beginPath();
    ctx.ellipse(0, r * 0.45, r * 0.35, r * 0.6, 0, 0, Math.PI * 2);
    ctx.fillStyle = "hsl(35 30% 88%)";
    ctx.fill();

    // точки
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    for (let i = 0; i < 7; i++) {
      ctx.beginPath();
      ctx.arc(
        rand(-r * 0.6, r * 0.6),
        rand(-r * 0.55, -r * 0.05),
        rand(5, 10),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // “опасный” ореол
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 10;
    ctx.strokeStyle = "rgba(255,90,110,0.85)";
    ctx.shadowColor = "rgba(255,90,110,0.75)";
    ctx.shadowBlur = 24;
    ctx.beginPath();
    ctx.arc(0, 0, r + 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // === Свайп/лезвие ===
  const blade = {
    active: false,
    points: [], // {x,y,t}
    maxPoints: 14,
    minDist: 8, // в world координатах
    lastAdd: 0,
  };

  function bladeStart(x, y) {
    blade.active = true;
    blade.points.length = 0;
    blade.points.push({ x, y, t: now() });
    blade.lastAdd = now();
  }

  function bladeMove(x, y) {
    if (!blade.active) return;
    const last = blade.points[blade.points.length - 1];
    const dx = x - last.x,
      dy = y - last.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < blade.minDist * blade.minDist) return;

    blade.points.push({ x, y, t: now() });
    if (blade.points.length > blade.maxPoints) blade.points.shift();
    blade.lastAdd = now();

    // Проверяем разрез по последнему сегменту
    if (blade.points.length >= 2) {
      const p1 = blade.points[blade.points.length - 2];
      const p2 = blade.points[blade.points.length - 1];
      game.checkSliceSegment(p1, p2);
    }
  }

  function bladeEnd() {
    blade.active = false;
  }

  function drawBlade(ctx) {
    if (blade.points.length < 2) return;

    // шлейф: толщина и прозрачность по “возрасту” точки
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let i = 1; i < blade.points.length; i++) {
      const p0 = blade.points[i - 1];
      const p1 = blade.points[i];
      const age = (now() - p0.t) / 220; // чем больше, тем прозрачнее
      const alpha = clamp(1 - age, 0, 1);
      const width = lerp(18, 4, i / blade.points.length);

      ctx.globalAlpha = alpha * 0.9;
      ctx.lineWidth = width;
      ctx.shadowColor = "rgba(120,255,205,0.65)";
      ctx.shadowBlur = 20;

      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }

    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // === Game core ===
  const game = {
    running: true,
    paused: true,
    over: false,

    score: 0,
    lives: START_LIVES,

    combo: 1,
    comboTimer: 0, // окно на поддержание комбо
    comboWindow: 0.65,

    ingredients: [],
    halves: [],
    particles: [],

    spawnTimer: 0,
    spawnInterval: 0.62, // база, будет гулять

    potWobble: 0,
    resetToStart() {
      this.running = true;
      this.paused = true;
      this.over = false;

      this.score = 0;
      this.lives = START_LIVES;

      this.combo = 1;
      this.comboTimer = 0;

      this.ingredients.length = 0;
      this.halves.length = 0;
      this.particles.length = 0;

      this.spawnTimer = 0;
      this.spawnInterval = 0.62;

      this.potWobble = 0;

      updateHUD();
      hideOverlay(); // чтобы не оставалась пауза/гейм-овер поверх
    },
    reset() {
      this.running = true;
      this.paused = false;
      this.over = false;

      this.score = 0;
      this.lives = START_LIVES;
      this.combo = 1;
      this.comboTimer = 0;

      this.ingredients.length = 0;
      this.halves.length = 0;
      this.particles.length = 0;

      this.spawnTimer = 0;
      this.spawnInterval = 0.62;

      updateHUD();
      hideOverlay();
    },
    start() {
      hideStartScreen();
      this.reset();
    },
    pause() {
      this.paused = true;
      showOverlay(
        "Пауза",
        "Баба Яга на секунду помешивает суп. Режь дальше, когда будешь готов.",
      );
    },
    resume() {
      if (this.over) return;
      this.paused = false;
      hideOverlay();
    },

    gameOver() {
      this.over = true;
      this.paused = true;
      showOverlay(
        "Котёл остыл",
        `Итог: ${this.score} очков. Баба Яга ворчит, но уважает твою скорость.`,
      );
    },

    loseLife() {
      this.lives -= 1;
      updateHUD();
      if (this.lives <= 0) this.gameOver();
    },

    addScore(base) {
      this.score += base * this.combo;
      updateHUD();
    },

    pushCombo() {
      this.comboTimer = this.comboWindow;
      this.combo = clamp(this.combo + 1, 1, 10);
      updateHUD();
    },

    breakCombo() {
      this.combo = 1;
      this.comboTimer = 0;
      updateHUD();
    },

    spawnIngredient() {
      const t = pickType();
      this.ingredients.push(new Ingredient(t));
    },

    sliceIngredient(obj, sliceDir) {
      obj.sliced = true;
      obj.dead = true;

      const isBad = obj.type === TYPE.BAD_MUSHROOM;

      if (isBad) {
        // наказание: режешь поганку — минус жизнь и сброс комбо
        this.spawnPoof(obj.x, obj.y, 28, "miss");
        this.breakCombo();
        this.loseLife();
        return;
      }

      // награда
      const base =
        obj.type === TYPE.PIE ? 18 : obj.type === TYPE.BERRY ? 12 : 15;
      this.addScore(base);
      this.pushCombo();

      // части
      const dir = sliceDir || { x: 1, y: -0.4 };
      const n = Math.hypot(dir.x, dir.y) || 1;
      const dx = dir.x / n;
      const dy = dir.y / n;

      // разлетаются в стороны, чуть вверх
      const leftV = {
        x: -dx * rand(220, 360) + rand(-120, 120),
        y: -Math.abs(dy) * rand(140, 260) + rand(-180, -60),
      };
      const rightV = {
        x: dx * rand(220, 360) + rand(-120, 120),
        y: -Math.abs(dy) * rand(140, 260) + rand(-180, -60),
      };

      this.halves.push(
        new Half(
          obj.type,
          obj.x - obj.r * 0.2,
          obj.y,
          obj.r,
          leftV.x,
          leftV.y,
          obj.a,
          "L",
        ),
      );
      this.halves.push(
        new Half(
          obj.type,
          obj.x + obj.r * 0.2,
          obj.y,
          obj.r,
          rightV.x,
          rightV.y,
          obj.a,
          "R",
        ),
      );

      // частицы “магии”
      for (let i = 0; i < 22; i++)
        this.particles.push(new Particle(obj.x, obj.y, "spark"));
    },

    spawnPoof(x, y, count, kind = "miss") {
      for (let i = 0; i < count; i++)
        this.particles.push(new Particle(x, y, kind));
    },

    checkSliceSegment(p1, p2) {
      if (this.paused || this.over) return;

      // Вектор сегмента — пригодится для “направления разреза”
      const sd = { x: p2.x - p1.x, y: p2.y - p1.y };

      for (const ing of this.ingredients) {
        if (ing.dead || ing.sliced) continue;
        const hit = segmentCircleHit(p1, p2, { x: ing.x, y: ing.y }, ing.r);
        if (hit) {
          this.sliceIngredient(ing, sd);
        }
      }
    },

    update(dt) {
      if (this.paused || this.over) return;

      // спавн
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        // пачками иногда интереснее
        const batch = Math.random() < 0.22 ? 2 : 1;
        for (let i = 0; i < batch; i++) this.spawnIngredient();

        // адаптивная сложность: растём по очкам
        const level = clamp(this.score / 400, 0, 3);
        const base = lerp(0.66, 0.42, level / 3);
        this.spawnInterval = base + rand(-0.08, 0.12);
        this.spawnTimer = this.spawnInterval;
      }

      // комбо таймер
      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) this.breakCombo();
      }

      // шевелим котёл (фон)
      this.potWobble += dt * 1.25;

      // апдейты объектов
      for (const ing of this.ingredients) ing.update(dt);
      for (const h of this.halves) h.update(dt);
      for (const p of this.particles) p.update(dt);

      // сбор мусора
      this.ingredients = this.ingredients.filter((o) => !o.dead);
      this.halves = this.halves.filter((o) => !o.dead);
      this.particles = this.particles.filter((p) => p.life > 0);
    },

    draw() {
      if (boilerImage.complete) {
        ctx.drawImage(boilerImage, 0, 0, W, H);
      }

      // объекты
      for (const ing of this.ingredients) ing.draw(ctx);
      for (const h of this.halves) h.draw(ctx);
      for (const p of this.particles) p.draw(ctx);

      // лезвие поверх
      drawBlade(ctx);

      // debug: подсказка “тапни чтобы начать”
      if (this.paused && !this.over) {
        ctx.save();
        ctx.globalAlpha = 0.65;
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.font = "700 24px system-ui, -apple-system, Segoe UI, Roboto, Arial";
        ctx.textAlign = "center";
        ctx.fillText("Свайпни, чтобы резать ингредиенты", W / 2, H - 70);
        ctx.restore();
      }
    },
  };

  // === Фон/котёл (немного сказочной атмосферы, без ассетов) ===
  function drawBackground(ctx, t) {
    // “ночной лес”
    ctx.fillStyle = "#070611";
    ctx.fillRect(0, 0, W, H);

    // туман
    const fogY = 260 + Math.sin(t * 0.8) * 10;
    const g = ctx.createRadialGradient(W * 0.5, fogY, 120, W * 0.5, fogY, 980);
    g.addColorStop(0, "rgba(180,120,255,0.20)");
    g.addColorStop(0.5, "rgba(40,20,80,0.12)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // светлячки
    ctx.save();
    ctx.globalAlpha = 0.8;
    for (let i = 0; i < 28; i++) {
      const x = ((i * 67 + t * 40) % (W + 80)) - 40;
      const y = 120 + ((i * 37) % 520) + Math.sin(t * 1.2 + i) * 18;
      ctx.beginPath();
      ctx.arc(x, y, 2.2 + (i % 3), 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${(i * 19) % 360} 90% 65% / 0.65)`;
      ctx.fill();
    }
    ctx.restore();

    // пол
    const ground = ctx.createLinearGradient(0, H * 0.72, 0, H);
    ground.addColorStop(0, "rgba(0,0,0,0)");
    ground.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = ground;
    ctx.fillRect(0, H * 0.72, W, H * 0.28);
  }

  function drawCauldron(ctx, t) {
    const cx = W * 0.5;
    const cy = H * 0.78;
    const wob = Math.sin(t) * 6;

    // свечение супа
    ctx.save();
    const soup = ctx.createRadialGradient(cx, cy - 110, 40, cx, cy - 110, 280);
    soup.addColorStop(0, "rgba(120,255,205,0.55)");
    soup.addColorStop(0.5, "rgba(120,255,205,0.18)");
    soup.addColorStop(1, "rgba(120,255,205,0)");
    ctx.fillStyle = soup;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // котёл (простая форма)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(wob * 0.002);

    // тень
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.ellipse(0, 150, 420, 90, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#000";
    ctx.fill();
    ctx.globalAlpha = 1;

    // тело котла
    const bodyGrad = ctx.createLinearGradient(-380, -60, 380, 220);
    bodyGrad.addColorStop(0, "rgba(40,45,55,0.98)");
    bodyGrad.addColorStop(1, "rgba(15,18,25,0.98)");

    ctx.beginPath();
    ctx.ellipse(0, 60, 380, 270, 0, 0, Math.PI * 2);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // обод
    ctx.lineWidth = 18;
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath();
    ctx.ellipse(0, -120, 380, 120, 0, 0, Math.PI * 2);
    ctx.stroke();

    // суп (поверхность)
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, -120, 335, 90, 0, 0, Math.PI * 2);
    ctx.clip();

    const swirl = ctx.createLinearGradient(-320, -170, 320, -70);
    swirl.addColorStop(0, "rgba(30,160,120,0.9)");
    swirl.addColorStop(0.5, "rgba(120,255,205,0.9)");
    swirl.addColorStop(1, "rgba(40,180,140,0.9)");
    ctx.fillStyle = swirl;
    ctx.fillRect(-500, -260, 1000, 400);

    // пузырьки
    for (let i = 0; i < 18; i++) {
      const bx = Math.sin(t * 1.2 + i) * 240 + rand(-40, 40);
      const by = -120 + Math.cos(t * 1.1 + i * 1.7) * 35 + rand(-10, 10);
      ctx.beginPath();
      ctx.arc(bx, by, 4 + (i % 4), 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fill();
    }
    ctx.restore();

    // ручки
    ctx.lineWidth = 18;
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath();
    ctx.arc(-350, 10, 120, -0.7, 0.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(350, 10, 120, Math.PI - 0.7, Math.PI + 0.7);
    ctx.stroke();

    // бликовая грань
    ctx.globalAlpha = 0.15;
    ctx.beginPath();
    ctx.ellipse(-120, 0, 140, 220, -0.35, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  function updateHUD() {
    scoreEl.textContent = String(game.score);
    comboEl.textContent = `x${game.combo}`;
    livesEl.textContent = String(game.lives);
  }

  function showOverlay(title, text) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlay.classList.remove("hidden");
  }
  function hideOverlay() {
    overlay.classList.add("hidden");
  }

  // === Управление (Pointer + mouse fallback логически уже покрыт pointer) ===
  // Будем использовать pointer events: он и для тача, и для мыши, и для стилуса.
  canvas.addEventListener("pointerdown", (e) => {
    markActivity();

    canvas.setPointerCapture?.(e.pointerId);
    const p = screenToWorld(e.clientX, e.clientY);
    bladeStart(p.x, p.y);

    // Авто-старт из “паузы”, если пользователь начал играть
    if (game.paused && !game.over) {
      game.resume();
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    markActivity();

    const p = screenToWorld(e.clientX, e.clientY);
    bladeMove(p.x, p.y);
  });

  const endPointer = () => {
    markActivity();
    bladeEnd();
  };
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("pointerleave", endPointer);

  // Доп. отладка: чтобы было проще тестить на десктопе,
  // не требуется отдельно вешать mouse-события — pointer уже даёт мышь.
  // Но добавим hotkey для “паузы”:
  window.addEventListener("keydown", (e) => {
    if (e.code === "Space") {
      if (game.over) return;
      game.paused ? game.resume() : game.pause();
    }
    if (e.code === "KeyR") game.reset();
  });

  pauseBtn.addEventListener("click", () => {
    markActivity();
    if (game.over) return;
    game.paused ? game.resume() : game.pause();
  });
  resumeBtn.addEventListener("click", () => {
    markActivity();
    game.resume();
  });
  restartBtn.addEventListener("click", () => {
    markActivity();
    game.reset();
  });

  // Стартовый экран
  //   showOverlay(
  //     "Баба Яга зовёт на кухню",
  //     "Режь пирожки, овощи и фрукты — это ингредиенты для волшебного супа. Поганки не трогай: котёл теряет настроение (и ты — жизнь).",
  //   );

  // === Главный цикл ===
  let last = now();
  function frame() {
    const t = now();
    const dt = clamp((t - last) / 1000, 0, 1 / 20); // защита от лаг-скачков
    last = t;

    // чистим старые точки лезвия (чтобы шлейф исчезал)
    // если пользователь отпустил — тоже плавно исчезает
    if (blade.points.length) {
      const cutoff = t - 240;
      blade.points = blade.points.filter((p) => p.t >= cutoff);
      if (!blade.active && blade.points.length < 2) blade.points.length = 0;
    }
    if (
      !isStartScreenVisible() &&
      performance.now() - lastActivityTs > IDLE_TIMEOUT_MS
    ) {
      returnToMainScreen();
      // обновим таймер, чтобы не вызывалось каждый кадр
      markActivity();
    }
    game.update(dt);
    game.draw();

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
