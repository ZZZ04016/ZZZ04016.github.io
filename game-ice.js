/* ============================================================
 * 冰淇淋大作战（坏蛋冰淇淋）· 俯视角方格闯关
 * 参考 Nitrome 原版：冰雪方格地图 / 冰砖 / 草屋 / 彩色冰淇淋 / 巡逻小怪
 * 1P：WASD 移动 · Q 吐/破冰砖 ；2P：方向键移动 · 空格 吐/破冰砖
 * 目标：吃光地图全部水果；敌人碰到扣生命；吐冰砖封路、破冰砖开路
 * ============================================================ */
(function () {
  "use strict";

  var COLS = 13, ROWS = 9;

  /* 分年级：生命 / 敌人节奏倍率 */
  var TUNE = {
    g7: { lives: 5, enemy: 1.35, speedUp: 1.0 },
    g8: { lives: 3, enemy: 1.0, speedUp: 1.0 },
    g9: { lives: 2, enemy: 0.72, speedUp: 1.12 }
  };
  var T = { FLOOR: 0, WALL: 1, ICE: 2, HOUSE: 3 };
  var FRUITS = [
    { name: "banana", color: "#ffd23b" },
    { name: "grape", color: "#a06ce2" },
    { name: "cherry", color: "#e8344e" },
    { name: "coconut", color: "#a9743c" }
  ];

  /* 吐冰 / 破冰在按下瞬间结算，避免低端设备帧卡顿吞掉操作；
   * 冷却中则写入缓冲，由 onStep 补放。 */
  function iceAction(eng, key) {
    if (key !== "q" && key !== "p1a" && key !== " " && key !== "p2a") return;
    var s = eng.state;
    if (!s || !s.running || s.paused || s.over || s.phase !== "play") return;
    var idx = (key === " " || key === "p2a") ? 1 : 0;
    var p = s.players[idx];
    if (!p) return;
    if (p.actCd <= 0) {
      p.actCd = 0.16;
      p.actBuf = 0;
      spitOrBreak(s, p, eng);
      return true;
    }
    p.actBuf = 0.24;
    return false;
  }

  window.__registerEngine("ice", {
    onAction: iceAction,

    onReset: function (eng) {
      var s = eng.state;
      s.level = 1;
      s.mode = "single";
      s.fruits = []; s.enemies = []; s.players = []; s.grid = [];
      s.askPending = false; s.frozen = 0; s.boost = 0; s.extra = false;
      s.msg = "选择模式开始闯关"; s.phase = "menu"; s.paused = true;
      s.t = 0; s.score = 0;
      s.lives = (TUNE[App.state.grade] || TUNE.g8).lives;
      s.flash = 0;
      s.goalText = "0 / 0"; s.goalPct = 0;
      if (eng.fx) eng.fx.clear();
      buildLevel(s);
    },

    onPause: function (eng) { pauseGame(eng); },

    onPlay: function (eng) { startGame(eng, "single", App.state.iceLevel || 1); },

    onMenuShow: function (eng, panel, name) {
      if (name === "level") buildLevelGrid(panel);
      // 6 色选择块位于主菜单面板，必须在 main 面板显示时初始化
      if (name === "main") {
        var row = panel.querySelector("[data-icerow]");
        if (row && !row.children.length) {
          COLORS.forEach(function (c, i) {
            var d = document.createElement("div");
            d.className = "im-color" + (i === (App.state.iceColor || 0) ? " on" : "");
            d.style.background = c.body;
            d.title = c.name;
            d.addEventListener("click", function () {
              App.state.iceColor = i; App.saveBest();
              Array.prototype.forEach.call(row.children, function (x, j) { x.classList.toggle("on", j === i); });
              App.sfx.click();
            });
            row.appendChild(d);
          });
        }
      }
    },

    onMenu: function (eng, a, btn) {
      if (a === "lick") { eng.showMenu("main"); return; }
      if (a === "level") { eng.showMenu("level"); return; }
      if (a === "tomain") { eng.showMenu("main"); return; }
      if (a === "picklevel") {
        App.state.iceLevel = Number(btn.dataset.lv) || 1;
        App.saveBest();
        eng.startPlay();
      }
    },

    onStep: function (eng, dt) {
      var s = eng.state;
      s.t += dt;
      if (s.phase === "menu") return;
      if (s.frozen > 0) s.frozen -= dt;
      if (s.boost > 0) s.boost -= dt;
      if (s.flash > 0) s.flash -= dt;
      // 顶部提示条：文案变化后显示 2.6 秒并淡出，不再永久遮挡生命/关卡信息
      if (s.msg && s.msg !== s._msgLast) { s._msgLast = s.msg; s.msgT = 2.6; }
      if (s.msgT > 0) {
        s.msgT -= dt;
        if (s.msgT <= 0) { s.msg = ""; s._msgLast = ""; s.msgT = 0; }
      }
      var K = eng.keys;

      var bufDt = Math.min(eng.realDt || dt, 0.5);
      s.players.forEach(function (p, idx) {
        if (p.cd > 0) p.cd = Math.max(0, p.cd - bufDt);
        if (p.actCd > 0) p.actCd = Math.max(0, p.actCd - bufDt);
        if (p.invuln > 0) p.invuln -= dt;

        var keys = idx === 0
          ? { up: ["w", "p1up"], down: ["s", "p1down"], left: ["a", "p1left"], right: ["d", "p1right"], act: ["q", "p1a"] }
          : { up: ["arrowup", "p2up"], down: ["arrowdown", "p2down"], left: ["arrowleft", "p2left"], right: ["arrowright", "p2right"], act: [" ", "p2a"] };
        var on = function (arr) { return arr.some(function (k) { return K[k]; }); };
        var edgeOn = function (arr) { return arr.some(function (k) { return eng.edge[k]; }); };

        var dc = 0, dr = 0;
        if (on(keys.left)) { dc = -1; }
        else if (on(keys.right)) { dc = 1; }
        else if (on(keys.up)) { dr = -1; }
        else if (on(keys.down)) { dr = 1; }

        // 转身立即生效（吐冰方向跟手），移动仍按格子节奏推进
        if (dc || dr) {
          p.dc = dc; p.dr = dr;
          if (p.cd > 0) { p.qc = dc; p.qr = dr; p.qT = 0.22; }
          else tryMove(s, p, dc, dr);
        } else if (p.qT > 0) {
          // 冷却中按下的方向不会丢：缓冲窗口覆盖整个移动冷却
          p.qT = Math.max(0, p.qT - bufDt);
          if (p.qT <= 0) { p.qc = 0; p.qr = 0; }
          else if (p.cd <= 0) { tryMove(s, p, p.qc, p.qr); p.qc = 0; p.qr = 0; p.qT = 0; }
        }

        // 吐冰也走缓冲：按下时若仍在冷却，冷却结束的那一帧自动补放
        if (edgeOn(keys.act)) p.actBuf = 0.24;
        if (p.actBuf > 0) {
          p.actBuf = Math.max(0, p.actBuf - bufDt);
          if (p.actCd <= 0) {
            p.actCd = 0.16;
            p.actBuf = 0;
            spitOrBreak(s, p, eng);
          }
        }
      });

      // 敌人：慢速巡逻 / 快速追踪 / 固定守卫
      var tune = TUNE[App.state.grade] || TUNE.g8;
      var baseCd = (s.boost > 0 ? 0.26 : 0.5) * tune.enemy;
      s.enemies.forEach(function (en) {
        en.anim += dt;
        if (s.frozen > 0) return;
        if (en.type === "guard") return;           // 守卫原地不动，堵住通道
        en.cd -= dt;
        if (en.cd > 0) return;

        var nc, nr;
        if (en.type === "patrol" && s.players.length) {
          // 追踪：优先朝最近的玩家靠近
          var me = s.players[0];
          var dx = Math.sign(me.c - en.c), dy = Math.sign(me.r - en.r);
          var opts = Math.abs(dx) > Math.abs(dy)
            ? [[dx, 0], [0, dy], [-dx, 0], [0, -dy]]
            : [[0, dy], [dx, 0], [0, -dy], [-dx, 0]];
          var moved = false;
          for (var oi = 0; oi < opts.length; oi++) {
            var oc = en.c + opts[oi][0], or = en.r + opts[oi][1];
            if ((opts[oi][0] || opts[oi][1]) && isFloor(s.grid, oc, or) && !enemyAt(s, oc, or, en)) {
              en.c = oc; en.r = or; en.dc = opts[oi][0]; en.dr = opts[oi][1];
              moved = true; break;
            }
          }
          if (!moved) { en.dc = -en.dc; en.dr = -en.dr; }
          en.cd = baseCd * 1.15;
        } else {
          nc = en.c + en.dc; nr = en.r + en.dr;
          if (isFloor(s.grid, nc, nr) && !enemyAt(s, nc, nr, en)) {
            en.c = nc; en.r = nr;
          } else {
            var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            var flipped = false;
            for (var k = 0; k < 4; k++) {
              var d2 = dirs[k];
              if (isFloor(s.grid, en.c + d2[0], en.r + d2[1]) && !enemyAt(s, en.c + d2[0], en.r + d2[1], en)) {
                en.dc = d2[0]; en.dr = d2[1]; flipped = true; break;
              }
            }
            if (!flipped) { en.dc = -en.dc; en.dr = -en.dr; }
          }
          en.cd = baseCd;
        }
      });

      // 接触扣命
      s.players.forEach(function (p) {
        if (p.invuln > 0) return;
        s.enemies.forEach(function (en) {
          if (p.invuln > 0) return;
          if (en.c === p.c && en.r === p.r) {
            s.lives--; p.invuln = 1.6; s.flash = 0.35;
            App.sfx.hit();
            if (eng.fx) {
              var Gc = layout(eng.W, eng.H);
              var hx = cx(Gc, p.c), hy = cy(Gc, p.r);
              eng.fx.shake(8);
              eng.fx.hitstop(0.05);
              eng.fx.burst(hx, hy, { color: "#ffa3b8", count: 14, speed: 210, gravity: 380, size: 3, life: 0.5 });
              eng.fx.text(hx, hy - Gc.cell * 0.7, "被抓住 -1", { color: "#ffd3dc", font: "900 17px 'Courier New', monospace", life: 0.8 });
            }
            var home = p.home || { c: 1, r: 1 };
            p.c = home.c; p.r = home.r;
            p.qc = 0; p.qr = 0; p.qT = 0;
            if (s.lives <= 0) fail(eng);
          }
        });
      });

      // 吃水果
      s.fruits.forEach(function (f) {
        if (f.got) return;
        s.players.forEach(function (p) {
          if (p.c === f.c && p.r === f.r) {
            f.got = true; s.score += 10; App.sfx.coin();
            if (eng.fx) {
              var Gf = layout(eng.W, eng.H);
              var fx0 = cx(Gf, f.c), fy0 = cy(Gf, f.r);
              eng.fx.burst(fx0, fy0, { color: FRUITS[f.kind % FRUITS.length].color, count: 12, speed: 150, gravity: 240, size: 3, life: 0.45 });
              eng.fx.text(fx0, fy0 - Gf.cell * 0.5, "+10", { color: "#fff2b0", font: "900 18px 'Courier New', monospace", life: 0.7 });
            }
            maybeFruitAsk(eng);
          }
        });
      });

      // 目标条：已吃水果 / 总数
      var totalF = s.fruits.length, gotF = 0;
      for (var fi = 0; fi < totalF; fi++) if (s.fruits[fi].got) gotF++;
      s.goalPct = totalF ? gotF / totalF : 0;
      s.goalText = gotF + " / " + totalF;

      // 通关
      var allEaten = s.fruits.length > 0 && s.fruits.every(function (f) { return f.got; });
      if (!s.extra && allEaten) clearLevel(eng);
      if (s.extra && s.enemies.length === 0) {
        s.level++; s.extra = false;
        s.msg = "进入第 " + s.level + " 关";
        buildLevel(s);
      }
    },

    onDraw: function (eng) {
      var ctx = eng.canvas.getContext("2d");
      var fx = eng.fx;
      var s = eng.state, W = eng.W, H = eng.H;
      var G = layout(W, H);

      ctx.clearRect(0, 0, W, H);
      // 天空/雪点/雪堆外框是静态的，烘焙一次即可
      if (!eng.bg) eng.bakeBg(function (bx) { drawBackdrop(bx, W, H, G); });
      if (!eng.drawBg(ctx)) drawBackdrop(ctx, W, H, G);

      ctx.save();
      if (fx && (fx.dx || fx.dy)) ctx.translate(fx.dx, fx.dy);

      // 地块：同类型同尺寸共用一个离屏精灵，避免每帧给 117 个格子重建渐变
      for (var r = 0; r < ROWS; r++) {
        for (var c = 0; c < COLS; c++) {
          var ty = s.grid[r][c];
          var img = tileSprite(ty, G.cell, eng.dpr, (c + r) % 2 === 0);
          if (img) ctx.drawImage(img, G.ox + c * G.cell, G.oy + r * G.cell, G.cell, G.cell);
          else drawTile(ctx, G, c, r, ty, s.t);
        }
      }

      // 水果
      s.fruits.forEach(function (f) {
        if (f.got) return;
        drawFruit(ctx, G, f.c, f.r, f.kind, s.t);
      });

      // 敌人
      s.enemies.forEach(function (en) {
        drawEnemy(ctx, G, en, s.frozen > 0, s.boost > 0);
      });

      // 玩家
      s.players.forEach(function (p, i) {
        drawCream(ctx, G, p, i, s.t);
      });
      ctx.restore();

      drawHud(ctx, W, H, G, s);
      if (fx) fx.draw(ctx);

      if (s.flash > 0) {
        ctx.fillStyle = "rgba(255,60,80," + (s.flash * 0.4) + ")";
        ctx.fillRect(0, 0, W, H);
      }
    }
  });

  /* ---------------- 布局 ---------------- */
  function layout(W, H) {
    var wide = W > 900;
    var side = wide ? 168 : 8;        // 宽屏两侧给虚拟摇杆留出位置
    var vh = wide ? 0.70 : 0.80;
    var cell = Math.min((W - side * 2) / COLS, (H * vh) / ROWS);
    var gw = cell * COLS, gh = cell * ROWS;
    var ox = (W - gw) / 2;
    var oy = (H - gh) / 2 + (wide ? 0 : H * 0.01);
    return { W: W, H: H, cell: cell, gw: gw, gh: gh, ox: ox, oy: oy, cols: COLS, rows: ROWS };
  }
  function cx(G, c) { return G.ox + (c + 0.5) * G.cell; }
  function cy(G, r) { return G.oy + (r + 0.5) * G.cell; }

  function drawBackdrop(ctx, W, H, G) {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#bfe9ff");
    g.addColorStop(0.5, "#9ad8f2");
    g.addColorStop(1, "#6fc2e2");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // 雪花点
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    for (var i = 0; i < 70; i++) {
      var x = ((i * 137) % Math.ceil(W));
      var y = ((i * 89) % Math.ceil(H));
      var rr = (i % 3) + 1;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
    }

    // 棋盘外框（雪堆）
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    roundRect(ctx, G.ox - G.cell * 0.25, G.oy - G.cell * 0.25, G.gw + G.cell * 0.5, G.gh + G.cell * 0.5, G.cell * 0.22);
    ctx.fill();
    ctx.strokeStyle = "rgba(120,190,220,0.55)"; ctx.lineWidth = 3; ctx.stroke();
  }

  function drawTile(ctx, G, c, r, t, time) {
    var x = G.ox + c * G.cell, y = G.oy + r * G.cell, S = G.cell;
    if (t === T.WALL) {
      var g = ctx.createLinearGradient(x, y, x, y + S);
      g.addColorStop(0, "#8f9bab");
      g.addColorStop(1, "#6c7a8c");
      ctx.fillStyle = g;
      roundRect(ctx, x + 1, y + 1, S - 2, S - 2, S * 0.12); ctx.fill();
      ctx.strokeStyle = "rgba(48,60,74,0.55)"; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      roundRect(ctx, x + S * 0.12, y + S * 0.1, S * 0.76, S * 0.16, S * 0.08); ctx.fill();
    } else if (t === T.ICE) {
      // 可破冰砖
      var ig = ctx.createLinearGradient(x, y, x + S, y + S);
      ig.addColorStop(0, "#dff6ff");
      ig.addColorStop(0.5, "#a9e4f8");
      ig.addColorStop(1, "#7ccbe8");
      ctx.fillStyle = ig;
      roundRect(ctx, x + 1.5, y + 1.5, S - 3, S - 3, S * 0.14); ctx.fill();
      ctx.strokeStyle = "rgba(86,168,200,0.8)"; ctx.lineWidth = 1.6; ctx.stroke();
      // 冰面高光斜条
      ctx.save();
      ctx.beginPath();
      roundRect(ctx, x + 2, y + 2, S - 4, S - 4, S * 0.14);
      ctx.clip();
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.beginPath();
      ctx.moveTo(x + S * 0.05, y + S * 0.62);
      ctx.lineTo(x + S * 0.55, y + S * 0.05);
      ctx.lineTo(x + S * 0.8, y + S * 0.05);
      ctx.lineTo(x + S * 0.3, y + S * 0.62);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    } else if (t === T.HOUSE) {
      // 草屋
      ctx.fillStyle = "#f3e2bd";
      roundRect(ctx, x + 1, y + 1, S - 2, S - 2, S * 0.1); ctx.fill();
      // 屋顶
      ctx.fillStyle = "#e9bf67";
      ctx.beginPath();
      ctx.moveTo(x, y + S * 0.55);
      ctx.lineTo(x + S / 2, y + S * 0.06);
      ctx.lineTo(x + S, y + S * 0.55);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "#c79a42"; ctx.lineWidth = 1.5; ctx.stroke();
      // 草纹
      ctx.strokeStyle = "rgba(170,124,44,0.6)"; ctx.lineWidth = 1;
      for (var i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(x + S * (0.1 + i * 0.22), y + S * 0.55);
        ctx.lineTo(x + S * (0.5 + i * 0.06), y + S * 0.16);
        ctx.stroke();
      }
      // 门
      ctx.fillStyle = "#6b4a2b";
      roundRect(ctx, x + S * 0.38, y + S * 0.62, S * 0.24, S * 0.3, S * 0.05); ctx.fill();
    } else {
      // 冰面
      var fgd = ctx.createLinearGradient(x, y, x, y + S);
      fgd.addColorStop(0, "#eaf9ff");
      fgd.addColorStop(1, "#cfe9f8");
      ctx.fillStyle = fgd;
      ctx.fillRect(x, y, S, S);
      ctx.strokeStyle = "rgba(140,200,226,0.45)"; ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, S - 1, S - 1);
      if ((c + r) % 2 === 0) {
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        ctx.fillRect(x, y, S, S);
      }
    }
  }

  /* 地块精灵缓存：尺寸 / DPR 变化时自动重建 */
  var TILE_CACHE = { key: "", imgs: {} };
  function tileSprite(type, S, dpr, even) {
    var sizeKey = (Math.round(S * 100) / 100) + "x" + dpr;
    if (TILE_CACHE.key !== sizeKey) { TILE_CACHE.key = sizeKey; TILE_CACHE.imgs = {}; }
    var k = type + (even ? "e" : "o");
    var img = TILE_CACHE.imgs[k];
    if (img) return img;
    try {
      var cv = document.createElement("canvas");
      var px = Math.max(1, Math.round(S * dpr));
      cv.width = px; cv.height = px;
      var bx = cv.getContext("2d");
      bx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawTile(bx, { ox: 0, oy: 0, cell: S }, even ? 1 : 0, 0, type, 0);
      TILE_CACHE.imgs[k] = cv;
      return cv;
    } catch (e) { return null; }
  }

  /* ---------------- 物件 ---------------- */
  function drawFruit(ctx, G, c, r, kind, t) {
    var x = cx(G, c), y = cy(G, r), S = G.cell;
    var bob = Math.sin(t * 3 + c + r) * S * 0.03;
    y += bob;
    var col = FRUITS[kind % FRUITS.length].color;

    ctx.save();
    if (kind % 4 === 0) { // 香蕉
      ctx.strokeStyle = col; ctx.lineWidth = S * 0.16; ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(x, y - S * 0.08, S * 0.24, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
      ctx.fillStyle = "#8a6f2a";
      ctx.beginPath(); ctx.arc(x + S * 0.22, y - S * 0.2, S * 0.04, 0, Math.PI * 2); ctx.fill();
    } else if (kind % 4 === 1) { // 葡萄
      ctx.fillStyle = col;
      [[-0.13, -0.02], [0.13, -0.02], [0, 0.12], [0, -0.16]].forEach(function (p) {
        ctx.beginPath(); ctx.arc(x + p[0] * S, y + p[1] * S, S * 0.115, 0, Math.PI * 2); ctx.fill();
      });
      ctx.strokeStyle = "#5c7a2e"; ctx.lineWidth = S * 0.05;
      ctx.beginPath(); ctx.moveTo(x, y - S * 0.24); ctx.lineTo(x + S * 0.06, y - S * 0.34); ctx.stroke();
    } else if (kind % 4 === 2) { // 樱桃
      ctx.strokeStyle = "#5c7a2e"; ctx.lineWidth = S * 0.045;
      ctx.beginPath();
      ctx.moveTo(x - S * 0.1, y - S * 0.02); ctx.lineTo(x + S * 0.02, y - S * 0.3);
      ctx.moveTo(x + S * 0.14, y - S * 0.02); ctx.lineTo(x + S * 0.05, y - S * 0.3);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x - S * 0.1, y + S * 0.08, S * 0.14, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + S * 0.14, y + S * 0.08, S * 0.14, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      ctx.beginPath(); ctx.arc(x - S * 0.14, y + S * 0.03, S * 0.035, 0, Math.PI * 2); ctx.fill();
    } else { // 椰子
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x, y, S * 0.22, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#7c5227"; ctx.lineWidth = S * 0.035;
      ctx.beginPath(); ctx.arc(x, y, S * 0.22, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#4b2f14";
      [[-0.07, -0.06], [0.07, -0.06], [0, 0.06]].forEach(function (p) {
        ctx.beginPath(); ctx.arc(x + p[0] * S, y + p[1] * S, S * 0.035, 0, Math.PI * 2); ctx.fill();
      });
    }
    ctx.restore();
  }

  function drawEnemy(ctx, G, en, frozen, boosted) {
    var x = cx(G, en.c), y = cy(G, en.r), S = G.cell;
    var wob = Math.sin(en.anim * 8) * S * 0.04;
    ctx.save();
    if (frozen) ctx.globalAlpha = 0.85;

    if (en.type === "slime") {
      ctx.fillStyle = "#6fbf5a";
      ctx.beginPath();
      ctx.ellipse(x, y + wob * 0.3, S * 0.3, S * 0.26 + wob, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#4d9b3d";
      ctx.beginPath();
      ctx.ellipse(x, y + S * 0.2, S * 0.3, S * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(x - S * 0.1, y - S * 0.05, S * 0.075, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + S * 0.1, y - S * 0.05, S * 0.075, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#14240f";
      ctx.beginPath(); ctx.arc(x - S * 0.1, y - S * 0.05, S * 0.035, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + S * 0.1, y - S * 0.05, S * 0.035, 0, Math.PI * 2); ctx.fill();
    } else if (en.type === "patrol") {
      // 粉色巡逻怪（带帽）
      ctx.fillStyle = "#f28aa8";
      roundRect(ctx, x - S * 0.26, y - S * 0.2, S * 0.52, S * 0.44, S * 0.18); ctx.fill();
      ctx.fillStyle = "#d2607f";
      ctx.beginPath();
      ctx.ellipse(x, y - S * 0.22, S * 0.3, S * 0.12, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(x - S * 0.09, y - S * 0.4, S * 0.18, S * 0.2);
      ctx.fillStyle = "#fff";
      ctx.beginPath(); ctx.arc(x - S * 0.09, y - S * 0.02, S * 0.07, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + S * 0.09, y - S * 0.02, S * 0.07, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#3b1420";
      ctx.beginPath(); ctx.arc(x - S * 0.09, y - S * 0.02, S * 0.032, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + S * 0.09, y - S * 0.02, S * 0.032, 0, Math.PI * 2); ctx.fill();
    } else {
      // 守卫（绿帽）
      ctx.fillStyle = "#8f8adf";
      roundRect(ctx, x - S * 0.25, y - S * 0.16, S * 0.5, S * 0.42, S * 0.14); ctx.fill();
      ctx.fillStyle = "#4e9a4a";
      ctx.beginPath();
      ctx.ellipse(x, y - S * 0.18, S * 0.29, S * 0.1, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(x - S * 0.1, y - S * 0.34, S * 0.2, S * 0.2);
      ctx.fillStyle = "#fff";
      ctx.fillRect(x - S * 0.16, y - S * 0.02, S * 0.11, S * 0.08);
      ctx.fillRect(x + S * 0.05, y - S * 0.02, S * 0.11, S * 0.08);
      ctx.fillStyle = "#1a1430";
      ctx.fillRect(x - S * 0.13, y + S * 0.0, S * 0.05, S * 0.04);
      ctx.fillRect(x + S * 0.08, y + S * 0.0, S * 0.05, S * 0.04);
    }

    if (frozen) {
      ctx.strokeStyle = "#39d5ff"; ctx.lineWidth = 2;
      roundRect(ctx, x - S * 0.4, y - S * 0.4, S * 0.8, S * 0.8, S * 0.1); ctx.stroke();
      ctx.fillStyle = "rgba(150,225,255,0.25)";
      roundRect(ctx, x - S * 0.4, y - S * 0.4, S * 0.8, S * 0.8, S * 0.1); ctx.fill();
    }
    if (boosted) {
      ctx.strokeStyle = "rgba(226,59,87,0.75)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, S * 0.42, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  function drawCream(ctx, G, p, idx, t) {
    var x = cx(G, p.c), y = cy(G, p.r), S = G.cell;
    var bounce = Math.sin(t * 6 + idx) * S * 0.02;
    ctx.save();
    if (p.invuln > 0 && Math.floor(p.invuln * 12) % 2 === 0) ctx.globalAlpha = 0.4;

    // 影子
    ctx.fillStyle = "rgba(30,60,80,0.18)";
    ctx.beginPath(); ctx.ellipse(x, y + S * 0.32, S * 0.24, S * 0.07, 0, 0, Math.PI * 2); ctx.fill();

    // 蛋筒
    ctx.fillStyle = "#d79a52";
    ctx.beginPath();
    ctx.moveTo(x - S * 0.2, y + S * 0.02);
    ctx.lineTo(x + S * 0.2, y + S * 0.02);
    ctx.lineTo(x, y + S * 0.38);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(160,105,50,0.7)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x - S * 0.12, y + S * 0.1); ctx.lineTo(x + S * 0.06, y + S * 0.28); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + S * 0.12, y + S * 0.1); ctx.lineTo(x - S * 0.06, y + S * 0.28); ctx.stroke();

    // 球（两球叠）
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(x, y - S * 0.04 + bounce, S * 0.24, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = p.color2 || shade(p.color);
    ctx.beginPath(); ctx.arc(x, y - S * 0.2 + bounce, S * 0.18, 0, Math.PI * 2); ctx.fill();
    // 樱桃
    ctx.fillStyle = "#e8344e";
    ctx.beginPath(); ctx.arc(x + S * 0.02, y - S * 0.34 + bounce, S * 0.06, 0, Math.PI * 2); ctx.fill();

    // 眼睛（朝向移动方向）
    var ex = p.dc * S * 0.05, ey = p.dr * S * 0.03;
    ctx.fillStyle = "#20303c";
    ctx.beginPath(); ctx.arc(x - S * 0.07 + ex, y - S * 0.21 + bounce + ey, S * 0.035, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x + S * 0.07 + ex, y - S * 0.21 + bounce + ey, S * 0.035, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(x - S * 0.06 + ex, y - S * 0.22 + bounce + ey, S * 0.012, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x + S * 0.08 + ex, y - S * 0.22 + bounce + ey, S * 0.012, 0, Math.PI * 2); ctx.fill();

    // 方向小箭头
    ctx.fillStyle = "rgba(24,40,56,0.35)";
    var ax = x + p.dc * S * 0.36, ay = y + p.dr * S * 0.36;
    ctx.beginPath();
    if (p.dc !== 0) {
      ctx.moveTo(ax + p.dc * S * 0.06, ay);
      ctx.lineTo(ax - p.dc * S * 0.02, ay - S * 0.07);
      ctx.lineTo(ax - p.dc * S * 0.02, ay + S * 0.07);
    } else {
      ctx.moveTo(ax, ay + p.dr * S * 0.06);
      ctx.lineTo(ax - S * 0.07, ay - p.dr * S * 0.02);
      ctx.lineTo(ax + S * 0.07, ay - p.dr * S * 0.02);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function shade(hex) {
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    r = Math.max(0, r - 28); g = Math.max(0, g - 28); b = Math.max(0, b - 28);
    return "rgb(" + r + "," + g + "," + b + ")";
  }

  /* ---------------- HUD ---------------- */
  function drawHud(ctx, W, H, G, s) {
    var px = Math.max(3, Math.round(Math.min(W, H) / 240));
    ctx.textBaseline = "middle";

    // 左上：像素爱心生命
    var hs = Math.max(10, Math.round(Math.min(W, H) * 0.028));
    for (var i = 0; i < s.lives; i++) {
      pixelHeart(ctx, 16 + i * (hs * 1.9), 74, hs, "#ff4d6d");
    }

    // 右上：关卡编号 + 分数（像素方块底）
    var tag = "LEVEL " + s.level;
    ctx.font = "900 " + Math.round(hs * 1.05) + "px 'Courier New', monospace";
    ctx.textAlign = "right";
    var tw = ctx.measureText(tag).width;
    ctx.fillStyle = "rgba(23,71,110,0.85)";
    ctx.fillRect(W - 16 - tw - 20, 62, tw + 20, hs * 1.9);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(tag, W - 26, 62 + hs * 0.95);

    var leftFruit = s.fruits.filter(function (f) { return !f.got; }).length;
    ctx.fillStyle = "#17476e";
    ctx.font = "900 " + Math.round(hs * 0.95) + "px 'Courier New', monospace";
    ctx.textAlign = "right";
    ctx.fillText("FRUIT " + leftFruit, W - 16, 62 + hs * 2.6);

    // 顶部提示（限时 + 淡出；位于生命/关卡行下方，避免遮挡）
    if (s.msg && s.msgT > 0) {
      var msgY = W <= 560 ? 98 : 104;
      ctx.font = "600 13px -apple-system, sans-serif";
      var tw = Math.min(W - 40, ctx.measureText(s.msg).width + 56);
      ctx.globalAlpha = Math.min(1, s.msgT / 0.4);
      ctx.fillStyle = "rgba(10,36,56,0.66)";
      roundRect(ctx, (W - tw) / 2, msgY, tw, 30, 15); ctx.fill();
      ctx.fillStyle = "#dff4ff";
      ctx.textAlign = "center";
      ctx.fillText(s.msg, W / 2, msgY + 15);
      ctx.globalAlpha = 1;
    }
  }

  /* ---------------- 关卡 ---------------- */
  function buildLevel(s) {
    var lv = Math.min(s.level, 10);
    var wallD = 0.05 + lv * 0.013;
    var iceD = 0.10 + lv * 0.019;
    var houseD = 0.035;

    var grid, tries = 0;
    do {
      grid = [];
      for (var r = 0; r < ROWS; r++) {
        var row = [];
        for (var c = 0; c < COLS; c++) {
          if (r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1) { row.push(T.WALL); continue; }
          var v = Math.random();
          if (v < wallD) row.push(T.WALL);
          else if (v < wallD + iceD) row.push(T.ICE);
          else if (v < wallD + iceD + houseD) row.push(T.HOUSE);
          else row.push(T.FLOOR);
        }
        grid.push(row);
      }
      // 高层加入规则柱阵，形成迷宫感
      if (lv >= 4) {
        for (var pr = 2; pr < ROWS - 2; pr += 3) {
          for (var pc = 2; pc < COLS - 2; pc += 3) {
            if (grid[pr][pc] === T.FLOOR) grid[pr][pc] = T.WALL;
          }
        }
      }
      // 出生点与右下角保持畅通
      grid[1][1] = T.FLOOR; grid[1][2] = T.FLOOR; grid[2][1] = T.FLOOR;
      grid[ROWS - 2][COLS - 2] = T.FLOOR; grid[ROWS - 2][COLS - 3] = T.FLOOR;
      tries++;
    } while (!connected(grid, 1, 1) && tries < 6);

    s.grid = grid;
    s.fruits = []; s.enemies = []; s.players = [];
    s.extra = false;

    var fruitCount = 5 + Math.min(lv, 6);
    var placed = 0, guard = 0;
    while (placed < fruitCount && guard++ < 500) {
      var c2 = 1 + Math.floor(Math.random() * (COLS - 2));
      var r2 = 1 + Math.floor(Math.random() * (ROWS - 2));
      if (grid[r2][c2] === T.WALL || grid[r2][c2] === T.HOUSE) continue;
      // 出生安全区（含正前方两格）留给玩家，避免水果/冰砖堵住第一波操作引导
      if (c2 <= 3 && r2 <= 2) continue;
      var dup = s.fruits.some(function (f) { return f.c === c2 && f.r === r2; });
      if (dup) continue;
      // 关卡越高，水果越容易被冰砖包住：提高结冰概率
      if (Math.random() < 0.25 + lv * 0.035) grid[r2][c2] = T.ICE;
      s.fruits.push({ c: c2, r: r2, kind: placed % 4, got: false });
      placed++;
    }

    var enemyCount = 2 + Math.min(lv, 5);
    var types = ["slime", "patrol", "guard"];
    var colors = ["#6fbf5a", "#f28aa8", "#8f8adf"];
    for (var e = 0; e < enemyCount; e++) {
      var type = types[(e + lv) % 3];
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var att = 0; att < 80; att++) {
        var ec = 1 + Math.floor(Math.random() * (COLS - 2));
        var er = 1 + Math.floor(Math.random() * (ROWS - 2));
        if (Math.abs(ec - 1) + Math.abs(er - 1) < 5) continue;
        if (grid[er][ec] !== T.FLOOR) continue;
        if (s.enemies.some(function (x) { return x.c === ec && x.r === er; })) continue;
        if (s.fruits.some(function (f) { return f.c === ec && f.r === er && !f.got; })) continue;
        if (ec === COLS - 2 && er === ROWS - 2) continue;
        var d = dirs[Math.floor(Math.random() * 4)];
        s.enemies.push({
          c: ec, r: er, dc: d[0], dr: d[1], cd: 0.4 + Math.random() * 0.5,
          type: type, color: colors[types.indexOf(type)], anim: Math.random() * 3
        });
        break;
      }
    }

    s.players.push({
      c: 1, r: 1, dc: 1, dr: 0, invuln: 0, cd: 0, actCd: 0, actBuf: 0, qc: 0, qr: 0, qT: 0,
      color: "#ff8fb8", color2: "#ffc0d4", home: { c: 1, r: 1 }
    });
    if (s.mode === "coop") {
      s.players.push({
        c: COLS - 2, r: ROWS - 2, dc: -1, dr: 0, invuln: 0, cd: 0, actCd: 0, actBuf: 0, qc: 0, qr: 0, qT: 0,
        color: "#8fd0ff", color2: "#c2e9ff", home: { c: COLS - 2, r: ROWS - 2 }
      });
    }
  }

  /* 连通性检查：出生点能走到的可通行格（冰砖也能吐破走过去） */
  function connected(grid, sc, sr) {
    var seen = {}, q = [[sc, sr]], n = 0, total = 0;
    for (var r = 1; r < ROWS - 1; r++) {
      for (var c = 1; c < COLS - 1; c++) if (grid[r][c] !== T.WALL && grid[r][c] !== T.HOUSE) total++;
    }
    seen[sc + "," + sr] = 1;
    while (q.length) {
      var cur = q.shift(); n++;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        var nc = cur[0] + d[0], nr = cur[1] + d[1];
        if (nc < 1 || nr < 1 || nc >= COLS - 1 || nr >= ROWS - 1) return;
        if (grid[nr][nc] === T.WALL || grid[nr][nc] === T.HOUSE) return;
        var key = nc + "," + nr;
        if (seen[key]) return;
        seen[key] = 1; q.push([nc, nr]);
      });
    }
    return n >= total * 0.82;
  }

  function isFloor(grid, c, r) {
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return false;
    return grid[r][c] === T.FLOOR;
  }
  function tileAt(grid, c, r) {
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return T.WALL;
    return grid[r][c];
  }
  function enemyAt(s, c, r, self) {
    return s.enemies.some(function (en) { return en !== self && en.c === c && en.r === r; });
  }

  function tryMove(s, p, dc, dr) {
    if (p.cd > 0) return;
    if (isFloor(s.grid, p.c + dc, p.r + dr)) {
      p.c += dc; p.r += dr; p.cd = 0.125;
    } else {
      p.cd = 0.09;                     // 撞墙轻惩罚，不打断连按节奏
    }
  }

  function spitOrBreak(s, p, eng) {
    var nc = p.c + p.dc, nr = p.r + p.dr;
    var t = tileAt(s.grid, nc, nr);
    var G0 = eng ? layout(eng.W, eng.H) : null;
    var hx = G0 ? cx(G0, p.c) : 0, hy = G0 ? cy(G0, p.r) : 0;
    if (t === T.ICE) {
      s.grid[nr][nc] = T.FLOOR;
      App.sfx.hit();
      if (eng && eng.fx) {
        var G = layout(eng.W, eng.H);
        eng.fx.burst(cx(G, nc), cy(G, nr), { color: "rgba(200,240,255,0.95)", count: 10, speed: 150, gravity: 260, size: 3, life: 0.4 });
        eng.fx.ring(cx(G, nc), cy(G, nr), { color: "rgba(160,232,255,0.9)", r0: G.cell * 0.2, r1: G.cell * 0.62, width: 3 });
      }
    } else if (t === T.FLOOR &&
      !enemyAt(s, nc, nr, null) &&
      !s.players.some(function (q) { return q.c === nc && q.r === nr; }) &&
      !s.fruits.some(function (f) { return f.c === nc && f.r === nr && !f.got; })) {
      s.grid[nr][nc] = T.ICE;
      App.sfx.coin();
      if (eng && eng.fx) {
        var G2 = layout(eng.W, eng.H);
        eng.fx.burst(cx(G2, nc), cy(G2, nr), { color: "rgba(240,252,255,0.95)", count: 6, speed: 90, gravity: 120, size: 2.6, life: 0.3 });
      }
    } else if (eng && eng.fx) {
      // 无法吐冰（墙 / 水果 / 敌人 / 玩家占据）：给一次小反馈，避免“按键没反应”
      var why = t === T.WALL || t === T.HOUSE ? "被挡住了" : "这里不能放冰";
      eng.fx.text(hx, hy - G0.cell * 0.55, why, {
        color: "rgba(255,255,255,0.92)", font: "800 14px -apple-system, 'Segoe UI', sans-serif", life: 0.65, rise: 30
      });
    }
  }

  function maybeFruitAsk(eng) {
    var s = eng.state;
    var prob = App.state.grade === "g7" ? 0.22 : App.state.grade === "g8" ? 0.36 : 0.5;
    if (Math.random() > prob || s.askPending) return;
    s.askPending = true;
    eng.ask({ layer: eng.layer }, function (right) {
      s.askPending = false;
      if (right) { s.frozen = 3; s.msg = "答对！敌人冻结 3 秒"; }
      else { s.boost = 4; s.msg = "答错！敌人加速 4 秒"; }
    });
  }

  function clearLevel(eng) {
    var s = eng.state;
    if (s.askPending) return;
    s.askPending = true;
    eng.ask({ layer: eng.layer }, function (right) {
      s.askPending = false;
      if (right) {
        var doneLv = s.level;
        if (!App.state.iceCleared || App.state.iceCleared < doneLv) {
          App.state.iceCleared = doneLv; App.saveBest();
        }
        s.level++;
        s.msg = "进入第 " + s.level + " 关";
        buildLevel(s);
        if (s.level > 10) { levelClear(eng, doneLv); }
      } else {
        s.extra = true;
        for (var e = 0; e < 2; e++) {
          var ec = 1 + Math.floor(Math.random() * (COLS - 2));
          var er = 1 + Math.floor(Math.random() * (ROWS - 2));
          if (s.grid[er][ec] !== T.FLOOR) continue;
          s.enemies.push({
            c: ec, r: er, dc: 1, dr: 0, cd: 0.4,
            type: "patrol", color: "#f28aa8", anim: 0
          });
        }
        s.msg = "答错！清掉追加敌人再过关";
      }
    });
  }

  function levelClear(eng, lv) {
    var s = eng.state;
    s.running = false; s.over = true;
    App.sfx.correct();
    eng.showOverlay("LEVEL CLEAR",
      '<div class="big-score">第 ' + lv + " 关完成</div>" +
      '<ul class="stat-list"><li><span>收集水果</span><b>' + s.fruits.filter(function (f) { return f.got; }).length + "</b></li>" +
      "<li><span>本关得分</span><b>" + Math.floor(s.score) + "</b></li></ul>");
  }

  function fail(eng) {
    var s = eng.state;
    s.running = false; s.over = true;
    App.sfx.wrong();
    var best = App.state.best[App.state.grade] || 0;
    if (Math.floor(s.score) > best) { App.state.best[App.state.grade] = Math.floor(s.score); App.saveBest(); }
    eng.showOverlay("GAME OVER",
      '<div class="big-score">第 ' + s.level + " 关</div>" +
      '<ul class="stat-list"><li><span>本关得分</span><b>' + Math.floor(s.score) + "</b></li>" +
      "<li><span>历史最佳</span><b>" + Math.max(best, Math.floor(s.score)) + "</b></li></ul>");
  }

  /* ---------------- 菜单 ---------------- */
  var COLORS = [
    { name: "香草", body: "#fff2c9" }, { name: "草莓", body: "#ffb3c8" },
    { name: "薄荷", body: "#a8f0d0" }, { name: "蓝莓", body: "#a9d4ff" },
    { name: "柠檬", body: "#ffe37a" }, { name: "抹茶", body: "#b6e08a" }
  ];

  function buildLevelGrid(panel) {
    var box = panel.querySelector("[data-levels]");
    if (!box) return;
    // 每次打开按最新通关进度重建，避免通关后仍显示旧的锁 / 未完成状态
    box.innerHTML = "";
    var cleared = App.state.iceCleared || 0;
    for (var i = 1; i <= 10; i++) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "im-lv" + (i <= cleared ? " done" : "") + (i > cleared + 1 ? " lock" : "");
      b.dataset.menu = "picklevel";
      b.dataset.lv = String(i);
      b.textContent = i <= cleared ? "✓" : (i > cleared + 1 ? "锁" : String(i));
      box.appendChild(b);
    }
  }

  function startGame(eng, mode, lv) {
    var s = eng.state;
    s.mode = mode;
    s.level = Math.max(1, Math.min(10, lv || 1));
    s.score = 0;
    s.lives = (TUNE[App.state.grade] || TUNE.g8).lives;
    s.paused = false; s.phase = "play";
    s.goalText = "0 / 0"; s.goalPct = 0;
    s.msg = "吃光全部水果！"; s.msgT = 0; s._msgLast = "";
    buildLevel(s);
    eng.hideOverlay();
  }

  function pauseGame(eng) {
    var s = eng.state;
    s.paused = true;
    eng.customOverlay(
      '<div class="overlay-card"><h2>GAME PAUSED</h2>' +
      "<p>LEVEL " + s.level + " · SCORE " + Math.floor(s.score) + "</p>" +
      '<div class="btn-row"><button class="btn" data-btn="home" type="button">MENU</button>' +
      '<button class="btn primary" data-btn="resume" type="button">RESUME</button></div>' +
      '<div class="btn-row"><button class="btn" data-btn="restart" type="button">RESTART</button></div></div>',
      {
        home: function () { App.backToHub(); },
        resume: function () { s.paused = false; eng.hideOverlay(); },
        restart: function () { s.paused = false; eng.restart(); }
      });
  }

  /* 8-bit 爱心：方块拼出，不用平滑圆弧 */
  function pixelHeart(ctx, x, y, size, color) {
    var u = size / 7;
    var rows = [
      [1,1,0,0,0,1,1],
      [1,1,1,0,1,1,1],
      [1,1,1,1,1,1,1],
      [1,1,1,1,1,1,1],
      [0,1,1,1,1,1,0],
      [0,0,1,1,1,0,0],
      [0,0,0,1,0,0,0]
    ];
    ctx.fillStyle = color;
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < 7; c++) {
        if (!rows[r][c]) continue;
        ctx.fillRect(Math.round(x + c * u), Math.round(y + r * u), Math.ceil(u), Math.ceil(u));
      }
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
})();
