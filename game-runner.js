/* ============================================================
 * 神庙狂奔 · 第三人称追尾视角石桥跑酷
 * 参考 4399《神庙逃亡》：黄褐石砖跑道 / 绿水悬崖 / 金色菱形金币 /
 * 身后恶魔追击 / 米数与金币金色浮雕 HUD
 * 操作：←→ 变道 · ↑/空格 跳 · ↓/Ctrl 铲；触屏可滑动或按屏幕按钮
 * ============================================================ */
(function () {
  "use strict";

  /* 可见跑道长度（米）：障碍在远端出现 → 到眼前约 2 秒，杜绝贴脸生成 */
  var DEPTH = 700;
  /* 原版基准速度（米/秒），分难度按占比换算 */
  var ORIG = 340;

  /* 分难度：初速占比 / 上限占比 / 密度倍率 / 允许连续失误次数 / 缓冲秒数 */
  var TUNE = {
    g7: { init: 0.55, cap: 0.65, dens: 0.5, fails: 3, buffer: 5.0, quiz: 30, penalty: 0.10, pow: 26, life: 3 },
    g8: { init: 0.70, cap: 0.80, dens: 0.8, fails: 2, buffer: 5.0, quiz: 20, penalty: 0.22, pow: 38, life: 3 },
    g9: { init: 0.85, cap: 1.00, dens: 1.0, fails: 2, buffer: 3.0, quiz: 15, penalty: 0.34, pow: 52, life: 3 }
  };

  /* 地形节奏：每 200 米换一段，非直道整体降速 15% */
  var ZONES = ["直道", "悬空木桥", "急转", "直道", "滑索", "急转"];

  /* 角色皮肤：石门龛位里四套探险装束 */
  var OUTFITS = [
    { name: "砂岩", shirt: "#e9e0c8", pack: "#6b4a2b", hair: "#241a12" },
    { name: "苔绿", shirt: "#cfe0b4", pack: "#4a6234", hair: "#20301f" },
    { name: "青蓝", shirt: "#c5d8e6", pack: "#3d5a70", hair: "#1b2a36" },
    { name: "赤陶", shirt: "#eccfb4", pack: "#7d3f2a", hair: "#3a1f16" }
  ];

  /* 按下即响应的离散动作：逻辑帧未运行也能立刻改变状态；
   * 冷却中 / 空中则写入缓冲，由 onStep 补执行。 */
  function runnerAction(eng, key) {
    var s = eng.state;
    if (!s || !s.running || s.paused || s.over) return;
    var dir = null;
    if (key === "arrowleft" || key === "a" || key === "left" || key === "p1left") dir = -1;
    else if (key === "arrowright" || key === "d" || key === "right" || key === "p1right") dir = 1;
    var jump = key === " " || key === "arrowup" || key === "w" || key === "jump" || key === "p1up";
    var slide = key === "arrowdown" || key === "s" || key === "control" || key === "down" || key === "p1down";

    if (dir !== null) {
      if (s.laneCd <= 0 && (s.lane + dir >= 0 && s.lane + dir <= 2)) {
        s.lane += dir;
        s.laneCd = 0.16;
        s.laneQ = 0; s.laneQT = 0;
        App.sfx.click();
        if (eng.fx) {
          var Lj = layout(eng.W, eng.H);
          eng.fx.burst(Lj.x(s.lane, 0.96), eng.H * 0.93, {
            color: "rgba(255,232,178,0.9)", count: 6, speed: 90, gravity: 120, size: 2.4, life: 0.32, spread: 1.6, angle: -Math.PI / 2
          });
        }
        return true;
      }
      s.laneQ = dir; s.laneQT = 0.24;
      return false;   // 冷却中：保留 edge，交给 onStep 在冷却结束时补执行
    }
    if (jump) {
      if (s.onGround || s.coyote > 0) {
        s.vy = 640; s.onGround = false;
        s.jumpY = Math.max(s.jumpY, 0.01);
        s.jumpBuf = 0; s.coyote = 0;
        App.sfx.click();
        return true;
      }
      s.jumpBuf = 0.22;
      return false;
    }
    if (slide) {
      // 空中按铲 = 急速落地接滑铲：直接结算，避免“按了还在天上”的迟滞
      if (!s.onGround) { s.jumpY = 0; s.vy = 0; s.onGround = true; s.coyote = 0; }
      s.slideT = 0.55; s.slideBuf = 0;
      return true;
    }
    return false;
  }

  window.__registerEngine("runner", {
    onPlay: function (eng) { eng.restart(); },

    onAction: runnerAction,

    onMenu: function (eng, a) {
      // 主菜单 → 角色选择壁龛；返回由 menuAction 的 undo 分支统一处理
      if (a === "char") eng.showMenu("char");
    },

    onMenuShow: function (eng, panel, name) {
      var bestEl = panel.querySelector("[data-menu='best']");
      if (bestEl) bestEl.textContent = "历史最佳 " + (App.state.best[App.state.grade] || 0) + " m";
      if (name !== "char") return;
      var row = panel.querySelector("[data-charrow]");
      if (!row || row.children.length) return;
      OUTFITS.forEach(function (o, i) {
        var d = document.createElement("div");
        d.className = "rchar" + (i === (App.state.runnerSkin || 0) ? " on" : "");
        d.innerHTML = '<span class="body" style="background:' + o.shirt + '"></span><span class="nm">' + o.name + "</span>";
        d.addEventListener("click", function () {
          App.state.runnerSkin = i; App.saveBest();
          Array.prototype.forEach.call(row.children, function (x, j) {
            x.classList.toggle("on", j === i);
          });
          App.sfx.click();
        });
        row.appendChild(d);
      });
    },

    onReset: function (eng) {
      var s = eng.state;
      var tune = TUNE[App.state.grade] || TUNE.g8;
      s.D = 0; s.score = 0; s.coins = 0; s.lives = tune.fails;
      s.lane = 1; s.jumpY = 0; s.vy = 0; s.onGround = true; s.slideT = 0;
      s.shield = false; s.magnet = 0; s.boostT = 0; s.invuln = 0;
      s.obstacles = []; s.coinsArr = []; s.powers = []; s.chips = [];
      s.obsGap = 0; s.coinGap = 6; s.powGap = tune.pow;
      s.askPending = false; s.laneCd = 0; s.monster = 0;
      s.slideBuf = 0;
      s.quizT = 0; s.quizGap = tune.quiz;
      s.combo = 0; s.slowT = 0; s.zoneIdx = -1; s.zoneName = ZONES[0]; s.zoneMsgT = 0;
      s.curveStage = 0;
      s.t = 0; s.paused = false; s.hitFlash = 0;
      // 输入缓冲 / 土狼时间：短促点按不再被吞，落地瞬间按跳也能跳起
      s.jumpBuf = 0; s.coyote = 0; s.laneQ = 0; s.laneQT = 0;
      s.goalText = "0/200 m"; s.goalPct = 0;
      if (eng.fx) eng.fx.clear();
      bindSwipe(eng);
    },

    onDetach: function (eng) { eng.canvas.onpointerdown = null; eng.canvas.onpointerup = null; },

    onPause: function (eng) { pauseGame(eng); },

    onStep: function (eng, dt) {
      var s = eng.state;
      s.t += dt;
      if (s.hitFlash > 0) s.hitFlash -= dt;

      var tune = TUNE[App.state.grade] || TUNE.g8;
      if (s.boostT > 0) s.boostT -= dt;
      if (s.magnet > 0) s.magnet -= dt;
      if (s.invuln > 0) s.invuln -= dt;
      // 输入冷却 / 缓冲按真实间隔衰减：卡顿恢复后按键立即生效，不会被“慢放”吞掉
      var bufDt = Math.min(eng.realDt || dt, 0.5);
      s.laneCd = Math.max(0, s.laneCd - bufDt);   // 夹紧到 0，防止一帧过冲导致冷却失效
      if (s.slideT > 0) s.slideT = Math.max(0, s.slideT - dt);
      if (s.slowT > 0) s.slowT -= dt;
      if (s.zoneMsgT > 0) s.zoneMsgT -= dt;
      if (s.jumpBuf > 0) s.jumpBuf = Math.max(0, s.jumpBuf - bufDt);
      if (s.laneQT > 0) { s.laneQT = Math.max(0, s.laneQT - bufDt); if (s.laneQT <= 0) s.laneQ = 0; }

      // 地形分段：每 200 米换段，转弯 / 木桥 / 滑索整体降速 15%
      var zi = Math.floor(s.D / 200);
      if (zi !== s.zoneIdx) {
        s.zoneIdx = zi;
        s.zoneName = ZONES[zi % ZONES.length];
        s.zoneMsgT = 2.2;
      }
      var zoneMul = s.zoneName === "直道" ? 1 : 0.85;

      // 速度曲线：前 200 米速度锁 → 每 500 米升一档 → 上限封顶
      var speed;
      if (s.D < 200) { speed = ORIG * tune.init; s.curveStage = 0; }
      else {
        var stage = Math.floor((s.D - 200) / 500);
        s.curveStage = stage;
        speed = Math.min(ORIG * tune.init * (1 + 0.09 * stage), ORIG * tune.cap);
      }
      if (s.slowT > 0) speed *= 0.55;        // 失误回落到中低速
      speed *= zoneMul;
      if (s.boostT > 0) speed *= 1.18;       // 加速道具：幅度收敛，不失控

      s.D += speed * dt;
      s.score = s.D;
      // 中上目标条：本段（200 米）推进进度
      s.goalPct = (s.D % 200) / 200;
      s.goalText = Math.floor(s.D % 200) + " / 200 m";

      // 追击：怪物平时在视野外，只有失误才扑近，缓冲期内没再失误就自动拉开
      if (s.monster > 0) {
        s.monster -= dt / tune.buffer;
        if (s.monster <= 0) { s.monster = 0; s.combo = 0; }
      }
      s.lives = Math.max(0, tune.fails - s.combo);

      // 变道只响应“按下”，长按不会连续自动变道（避免卡顿后一次滑出两条车道）
      var E = eng.edge;
      var leftEdge  = !!(E.arrowleft  || E.a || E.left  || E.p1left);
      var rightEdge = !!(E.arrowright || E.d || E.right || E.p1right);
      var jumpEdge  = !!(E[" "] || E.arrowup || E.w || E.jump || E.p1up);
      if (leftEdge)  { s.laneQ = -1; s.laneQT = 0.24; }
      if (rightEdge) { s.laneQ = 1;  s.laneQT = 0.24; }
      if (jumpEdge) s.jumpBuf = 0.22;
      // 滑铲也走边沿 + 缓冲：冷却 / 空中按下会在落地后补一次，而不是被吞
      var slideEdge = !!(E.arrowdown || E.s || E.control || E.down || E.p1down);
      if (slideEdge) s.slideBuf = 0.22;

      if (s.laneCd <= 0) {
        var moveDir = s.laneQ !== 0 ? s.laneQ : 0;
        var canMove = (moveDir < 0 && s.lane > 0) || (moveDir > 0 && s.lane < 2);
        if (canMove) {
          s.lane += moveDir;
          s.laneCd = 0.16;
          s.laneQ = 0;
          App.sfx.click();
          if (eng.fx) {
            var Lj = layout(eng.W, eng.H);
            eng.fx.burst(Lj.x(s.lane, 0.96), eng.H * 0.93, {
              color: "rgba(255,232,178,0.9)", count: 6, speed: 90, gravity: 120, size: 2.4, life: 0.32, spread: 1.6, angle: -Math.PI / 2
            });
          }
        } else if (s.laneQ !== 0) {
          // 缓冲方向被墙挡住，立即丢弃，避免残留干扰后续输入
          s.laneQ = 0;
        }
      }

      // 土狼时间：刚落地 / 刚离地的一小段时间内仍允许起跳
      if (s.onGround) s.coyote = 0.09;
      else if (s.coyote > 0) s.coyote -= dt;
      if (s.jumpBuf > 0 && (s.onGround || s.coyote > 0)) {
        s.vy = 640;
        s.onGround = false;
        s.jumpY = Math.max(s.jumpY, 0.01);
        s.jumpBuf = 0;
        s.coyote = 0;
        App.sfx.click();
      }
      if (!s.onGround) {
        s.vy -= 1800 * dt;
        s.jumpY += s.vy * dt;
        if (s.jumpY <= 0) {
          s.jumpY = 0; s.vy = 0; s.onGround = true;
          if (eng.fx) {
            eng.fx.burst(layout(eng.W, eng.H).x(s.lane, 0.99), eng.H * 0.94, {
              color: "rgba(214,196,150,0.85)", count: 4, speed: 70, gravity: 160, size: 2, life: 0.26, spread: 1.2, angle: -Math.PI / 2
            });
          }
        }
      }
      if (s.slideBuf > 0) {
        s.slideBuf = Math.max(0, s.slideBuf - bufDt);
        if (!s.onGround) { s.jumpY = 0; s.vy = 0; s.onGround = true; }
        if (s.onGround) { s.slideT = 0.55; s.slideBuf = 0; }
      }

      // 障碍：按秒控制间隔，越远越密但永远留反应余量；远端生成，至少 2 秒可视预警
      s.obsGap -= dt;
      if (s.obsGap <= 0) {
        var gapSec = s.D < 300 ? 4.0 : (s.D < 800 ? 3.0 : 2.0);
        gapSec = gapSec / tune.dens;
        s.obsGap = gapSec * (0.9 + Math.random() * 0.25);
        var type = pickObstacle(s);
        s.obstacles.push({ lane: rndLane(), d: s.D + DEPTH, type: type });
        s.lastObs = type;
      }
      // 金币串
      s.coinGap -= dt;
      if (s.coinGap <= 0) {
        s.coinGap = Math.max(1.1, 2.2 - s.D * 0.0004);
        var cl = rndLane();
        var n = 3 + Math.floor(Math.random() * 3);
        for (var k = 0; k < n; k++) s.coinsArr.push({ lane: cl, d: s.D + 220 + k * 7 });
      }
      // 道具（远端生成，看得见再决定走哪条道）
      s.powGap -= dt;
      if (s.powGap <= 0) {
        s.powGap = tune.pow * 0.6 + Math.random() * 8;
        var kinds = ["magnet", "shield", "boost"];
        s.powers.push({ lane: rndLane(), d: s.D + DEPTH * 0.85, kind: kinds[Math.floor(Math.random() * 3)] });
      }
      // 定时答题（七年级 30s / 八年级 20s / 九年级 15s）
      s.quizT += dt;
      if (!s.askPending && s.quizT >= s.quizGap) {
        s.quizT = 0;
        s.askPending = true;
        eng.ask({ layer: eng.layer, item: App.nextItem() }, function (right) {
          s.askPending = false;
          if (right) {
            s.boostT = 3.0;
            if (s.lives < tune.life) s.lives++;
            if (eng.fx) {
              eng.fx.text(eng.W / 2, eng.H * 0.34, "答对 · 加速 3 秒", { color: "#a8f5c8", font: "800 22px -apple-system, 'Segoe UI', sans-serif", life: 1.1 });
              eng.fx.ring(eng.W / 2, eng.H * 0.55, { color: "rgba(120,240,180,0.85)", r0: 20, r1: Math.min(eng.W, eng.H) * 0.42, width: 4 });
            }
          } else {
            s.monster = Math.min(1, s.monster + tune.penalty);
            s.hitFlash = 0.18;
            if (eng.fx) {
              eng.fx.shake(6);
              eng.fx.text(eng.W / 2, eng.H * 0.34, "答错 · 恶魔逼近", { color: "#ffb3ab", font: "800 22px -apple-system, 'Segoe UI', sans-serif", life: 1.1 });
            }
          }
        });
      }
      // 单词芯片：吃到额外加金币
      if (s.chips.length < 1) {
        s.chips.push({ lane: rndLane(), d: s.D + DEPTH * 0.55, item: App.nextItem() });
      }

      var z = function (d) { return zOf(d, s.D); };

      // 障碍碰撞
      for (var i = s.obstacles.length - 1; i >= 0; i--) {
        var o = s.obstacles[i];
        if (o.d - s.D < -8) { s.obstacles.splice(i, 1); continue; }
        var gapToPlayer = o.d - s.D;
        if (gapToPlayer < 40 && gapToPlayer > -12 && o.lane === s.lane) {
          var clear = false;
          if (o.type === "low" || o.type === "pit" || o.type === "root") clear = !s.onGround;
          else if (o.type === "high") clear = s.slideT > 0;
          if (!clear && s.invuln <= 0) {
            s.obstacles.splice(i, 1);
            var px = layout(eng.W, eng.H).x(s.lane, 0.9);
            var py = eng.H * 0.84;
            if (s.shield) {
              s.shield = false; s.invuln = 1.2; s.hitFlash = 0.2;
              App.sfx.hit();
              if (eng.fx) {
                eng.fx.ring(px, py, { color: "rgba(57,213,255,0.9)", r0: 12, r1: 74, width: 4 });
                eng.fx.burst(px, py, { color: "#8fe6ff", count: 12, speed: 190, size: 3, life: 0.45 });
                eng.fx.text(px, py - 46, "护盾抵挡", { color: "#9fe8ff", font: "800 18px -apple-system, 'Segoe UI', sans-serif" });
              }
            } else {
              s.combo++;
              s.slowT = 1.2;                 // 失误降速：回落到中低速
              s.invuln = 1.3;
              s.hitFlash = 0.3;
              App.sfx.hit();
              if (eng.fx) {
                // 失误软反馈：屏震 + 顿帧 + 碎屑，不做刺眼白闪
                eng.fx.shake(10);
                eng.fx.hitstop(0.06);
                eng.fx.burst(px, py, { color: "#ffb56a", count: 16, speed: 250, gravity: 520, size: 3.2, life: 0.55, angle: -Math.PI / 2, spread: 2.4 });
                eng.fx.text(px, py - 52, "失误 -1", { color: "#ffd2c2", font: "800 20px -apple-system, 'Segoe UI', sans-serif" });
              }
              if (s.combo >= tune.fails) { endGame(eng); return; }
              s.monster = 1;                 // 怪物扑近，但这一次不致命
            }
          }
        }
      }

      // 金币（磁铁吸邻道）
      for (var c = s.coinsArr.length - 1; c >= 0; c--) {
        var cn = s.coinsArr[c];
        if (cn.d - s.D < -8) { s.coinsArr.splice(c, 1); continue; }
        var cz = z(cn.d);
        var laneDist = Math.abs(cn.lane - s.lane);
        if (cn.d - s.D < 45 && cn.d - s.D > -12 && (laneDist === 0 || (s.magnet > 0 && laneDist <= 1))) {
          s.coins++; s.coinsArr.splice(c, 1); App.sfx.coin();
          if (eng.fx) {
            var Lj2 = layout(eng.W, eng.H);
            eng.fx.burst(Lj2.x(cn.lane, cz), Lj2.y(cz), {
              color: "rgba(255,214,110,0.95)", count: 5, speed: 110, gravity: 180, size: 2.4, life: 0.32
            });
            if (s.coins % 10 === 0) {
              eng.fx.text(Lj2.x(s.lane, 0.92), eng.H * 0.78, "+10 金币", { color: "#ffe3ab", font: "800 17px -apple-system, 'Segoe UI', sans-serif", life: 0.7 });
            }
          }
        }
      }

      // 道具拾取
      for (var p = s.powers.length - 1; p >= 0; p--) {
        var pw = s.powers[p];
        if (pw.d - s.D < -8) { s.powers.splice(p, 1); continue; }
        if (pw.d - s.D < 45 && pw.d - s.D > -12 && pw.lane === s.lane) {
          if (pw.kind === "magnet") s.magnet = 7;
          else if (pw.kind === "shield") s.shield = true;
          else s.boostT = 3.5;
          s.powers.splice(p, 1); App.sfx.correct();
          if (eng.fx) {
            var Lp = layout(eng.W, eng.H);
            var pz = z(pw.d);
            var pcolor = pw.kind === "magnet" ? "#ff8ec2" : pw.kind === "shield" ? "#8fe6ff" : "#94f0bd";
            var pname = pw.kind === "magnet" ? "磁铁 7 秒" : pw.kind === "shield" ? "护盾生效" : "加速 3.5 秒";
            eng.fx.ring(Lp.x(pw.lane, pz), Lp.y(pz), { color: pcolor, r0: 10, r1: 58, width: 3 });
            eng.fx.text(Lp.x(s.lane, 0.9), eng.H * 0.8, pname, { color: pcolor, font: "800 17px -apple-system, 'Segoe UI', sans-serif" });
          }
        }
      }

      // 单词芯片 → 答题
      for (var h = s.chips.length - 1; h >= 0; h--) {
        var ch = s.chips[h];
        if (ch.d - s.D < -8) { s.chips.splice(h, 1); continue; }
        if (ch.d - s.D < 45 && ch.d - s.D > -12 && ch.lane === s.lane) {
          s.chips.splice(h, 1);
          s.coins += 5;
          App.sfx.coin();
          if (eng.fx) {
            var Lc = layout(eng.W, eng.H);
            eng.fx.burst(Lc.x(ch.lane, 0.9), Lc.y(0.9), { color: "rgba(120,225,255,0.95)", count: 10, speed: 170, size: 2.6, life: 0.4 });
            eng.fx.text(Lc.x(ch.lane, 0.9), eng.H * 0.76, "单词 +5 金币", { color: "#bff0ff", font: "800 17px -apple-system, 'Segoe UI', sans-serif" });
          }
        }
      }


    },

    onDraw: function (eng) {
      var ctx = eng.canvas.getContext("2d");
      var s = eng.state, W = eng.W, H = eng.H;
      var L = layout(W, H);

      var fx = eng.fx;
      var SK = window.__skip || [];
      ctx.clearRect(0, 0, W, H);

      // 静态远景烘焙一次，逐帧只贴一张位图（省掉山脊/树线/雾的三层渐变与循环）
      if (SK.indexOf("sky") < 0) {
        if (!eng.bg) eng.bakeBg(function (bx) { drawSky(bx, W, H, L); });
        if (!eng.drawBg(ctx)) drawSky(ctx, W, H, L);
      }
      if (SK.indexOf("walls") < 0) drawWalls(ctx, L, s);

      // 屏震只作用于跑道与角色，HUD 保持稳定
      ctx.save();
      if (fx && (fx.dx || fx.dy)) ctx.translate(fx.dx, fx.dy);
      if (SK.indexOf("bridge") < 0) drawBridge(ctx, W, H, L, s);

      var z = function (d) { return zOf(d, s.D); };

      // 由远到近统一排序，避免互相压盖；数组复用，避免每帧分配
      var items = s._items || (s._items = []);
      items.length = 0;
      s.powers.forEach(function (pw) { items.push({ d: pw.d, kind: "pow", o: pw }); });
      s.coinsArr.forEach(function (cn) { items.push({ d: cn.d, kind: "coin", o: cn }); });
      s.chips.forEach(function (ch) { items.push({ d: ch.d, kind: "chip", o: ch }); });
      s.obstacles.forEach(function (o) { items.push({ d: o.d, kind: "obs", o: o }); });
      items.sort(function (a, b) { return b.d - a.d; });

      if (SK.indexOf("items") < 0) items.forEach(function (it) {
        var zz = z(it.d);
        if (zz <= 0 || zz >= 0.985) return;
        var y = L.y(zz), sc = L.sc(zz), x = L.x(it.o.lane, zz);
        if (it.kind === "coin") drawCoin(ctx, x, y, sc, s.t);
        else if (it.kind === "pow") drawPower(ctx, x, y, it.o.kind, sc);
        else if (it.kind === "chip") drawChip(ctx, x, y, sc, it.o.item.w);
        else drawObstacle(ctx, x, y, it.o.type, sc, s.t);
      });

      if (s.monster > 0.04 && SK.indexOf("demon") < 0) drawDemon(ctx, W, H, s.monster);
      if (SK.indexOf("runner") < 0) drawRunner(ctx, W, H, L, s);
      // 下半屏障碍预警：本道前方 150 米内有障碍时，屏幕底部收窄红晕 + 车道箭头，给站立操作留反应时间
      if (SK.indexOf("warn") < 0) {
        var danger = 0;
        for (var q = 0; q < s.obstacles.length; q++) {
          var oo = s.obstacles[q];
          if (oo.lane === s.lane && oo.d - s.D > 0 && oo.d - s.D < 150) danger = Math.max(danger, 1 - (oo.d - s.D) / 150);
        }
        if (danger > 0.05) {
          var gAlpha = 0.10 + danger * 0.30;
          var gd = ctx.createLinearGradient(0, H * 0.72, 0, H);
          gd.addColorStop(0, "rgba(255,60,40,0)");
          gd.addColorStop(1, "rgba(255,60,40," + gAlpha.toFixed(3) + ")");
          ctx.fillStyle = gd;
          ctx.fillRect(0, H * 0.72, W, H * 0.28);

          var lz = 0.93;
          var lx0 = L.x(s.lane, lz), lw = L.laneW * (0.12 + 1.5 * lz * lz);
          var ly = L.y(lz) + lw * 0.34;
          ctx.strokeStyle = "rgba(255,120,90," + (0.25 + danger * 0.4).toFixed(3) + ")";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(lx0 - lw / 2, ly);
          ctx.lineTo(lx0 + lw / 2, ly);
          ctx.stroke();

          // 危险临近时补三个跳动脉冲箭头，明确“往哪跳/铲”
          if (danger > 0.35) {
            var pulse = 0.55 + 0.45 * Math.sin(s.t * 14);
            ctx.strokeStyle = "rgba(255,190,120," + (0.55 * pulse).toFixed(3) + ")";
            ctx.lineWidth = 2.5;
            for (var wq = 0; wq < 3; wq++) {
              var wy = ly - 10 - wq * 9 - (1 - pulse) * 6;
              ctx.beginPath();
              ctx.moveTo(lx0 - lw * 0.18, wy + 6);
              ctx.lineTo(lx0, wy);
              ctx.lineTo(lx0 + lw * 0.18, wy + 6);
              ctx.stroke();
            }
          }
        }
      }
      ctx.restore();

      if (SK.indexOf("hud") < 0) drawHud(ctx, W, H, s);
      if (fx) fx.draw(ctx);

      // 分段提示：进入木桥 / 急转 / 滑索时短暂提示，顺便说明自动降速
      if (s.zoneMsgT > 0 && SK.indexOf("hud") < 0) {
        var a = Math.min(1, s.zoneMsgT / 0.5);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.font = "800 " + Math.round(Math.min(W, H) * 0.032) + "px -apple-system, 'Segoe UI', sans-serif";
        var txt = s.zoneName === "直道" ? "直道 · 加速段" : s.zoneName + " · 降速 15%";
        var tw = ctx.measureText(txt).width;
        ctx.fillStyle = "rgba(24,16,8,0.62)";
        roundRect(ctx, W / 2 - tw / 2 - 18, H * 0.24 - 20, tw + 36, 40, 10); ctx.fill();
        ctx.strokeStyle = "rgba(228,188,104,0.7)"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = "#ffe3ab";
        ctx.fillText(txt, W / 2, H * 0.24 + 1);
        ctx.restore();
      }

      if (s.hitFlash > 0) {
        ctx.fillStyle = "rgba(220,40,60," + (s.hitFlash * 0.5) + ")";
        ctx.fillRect(0, 0, W, H);
      }
    }
  });

  /* 世界坐标：d = 前方距离（米），越大越远；z=1 在脚下，z=0 在地平线 */
  function zOf(d, D) { return clamp01(1 - (d - D) / DEPTH); }

  /* 障碍按里程分层解锁，且不连续出现同一种 */
  function pickObstacle(s) {
    var pool;
    if (s.D < 200) pool = ["root", "high"];
    else if (s.D < 500) pool = ["root", "high", "pit", "block"];
    else pool = ["root", "high", "pit", "block", "low"];
    var t = pool[Math.floor(Math.random() * pool.length)];
    if (t === s.lastObs) {
      var alt = pool.filter(function (x) { return x !== s.lastObs; });
      t = alt[Math.floor(Math.random() * alt.length)];
    }
    return t;
  }

  /* ---------------- 透视布局 ---------------- */
  function layout(W, H) {
    var vp = { x: W / 2, y: H * (H > W ? 0.30 : 0.24) };
    var laneW = Math.min(W * 0.175, H * 0.235);
    return {
      W: W, H: H, vp: vp, laneW: laneW,
      y: function (zz) { return vp.y + (H * 1.04 - vp.y) * (zz * zz); },
      sc: function (zz) { return 0.12 + 1.5 * zz * zz; },
      x: function (lane, zz) { return vp.x + ((lane - 1) * laneW) * zz; },
      edge: function (i, zz) { return vp.x + ((i - 1.5) * laneW) * zz; }
    };
  }

  function drawSky(ctx, W, H, L) {
    var g = ctx.createLinearGradient(0, 0, 0, L.vp.y + 40);
    g.addColorStop(0, "#7fb89a");
    g.addColorStop(0.55, "#5b9a80");
    g.addColorStop(1, "#3d7a64");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, L.vp.y + 46);

    // 远处雾层
    var hz = ctx.createLinearGradient(0, L.vp.y - 60, 0, L.vp.y + 50);
    hz.addColorStop(0, "rgba(190,230,205,0)");
    hz.addColorStop(0.65, "rgba(190,230,205,0.28)");
    hz.addColorStop(1, "rgba(190,230,205,0.05)");
    ctx.fillStyle = hz;
    ctx.fillRect(0, L.vp.y - 60, W, 110);

    // 远景山脊
    ctx.fillStyle = "rgba(58,96,78,0.55)";
    ctx.beginPath();
    ctx.moveTo(0, L.vp.y + 4);
    for (var mx = 0; mx <= W; mx += 40) {
      var mh = 46 + Math.sin(mx * 0.013) * 26 + Math.sin(mx * 0.041 + 1.7) * 13;
      ctx.lineTo(mx, L.vp.y + 4 - mh);
    }
    ctx.lineTo(W, L.vp.y + 4);
    ctx.closePath(); ctx.fill();

    // 远景树线
    ctx.fillStyle = "rgba(34,74,56,0.9)";
    for (var x = -20; x < W + 20; x += 26) {
      var hh = 14 + ((x * 37) % 12);
      ctx.beginPath();
      ctx.ellipse(x, L.vp.y + 4 - hh * 0.3, 20, hh, 0, Math.PI, 0);
      ctx.fill();
    }

    // 玛雅阶梯神庙
    var ax = W / 2, ay = L.vp.y + 8;
    var aw = Math.min(W * 0.34, 340), ah = aw * 0.55;
    var steps = 5;
    for (var s = steps - 1; s >= 0; s--) {
      var sw = aw * (1 - s * 0.15);
      var sh = ah * 0.19;
      var sy = ay - (s + 1) * sh;
      ctx.fillStyle = s % 2 === 0 ? "rgba(62,84,68,0.96)" : "rgba(52,74,60,0.96)";
      ctx.fillRect(ax - sw / 2, sy, sw, sh + 1);
      ctx.strokeStyle = "rgba(26,44,34,0.5)";
      ctx.lineWidth = 1;
      ctx.strokeRect(ax - sw / 2, sy, sw, sh + 1);
    }
    // 门洞
    var dw = aw * 0.2, dh = ah * 0.3;
    ctx.fillStyle = "#0b1a14";
    ctx.beginPath();
    ctx.moveTo(ax - dw / 2, ay - 2);
    ctx.lineTo(ax - dw / 2, ay - dh * 0.62);
    ctx.quadraticCurveTo(ax, ay - dh * 1.15, ax + dw / 2, ay - dh * 0.62);
    ctx.lineTo(ax + dw / 2, ay - 2);
    ctx.closePath(); ctx.fill();

    // 画面两侧丛林
    for (var i = 0; i < 12; i++) {
      var right = i % 2 === 0;
      var k = Math.floor(i / 2);
      var fx = right ? W * (0.0 + k * 0.06) : W * (1.0 - k * 0.06);
      var fy = L.vp.y - 6 + (k % 3) * 24;
      ctx.fillStyle = "rgba(20,54,40,0.9)";
      ctx.beginPath();
      ctx.ellipse(fx, fy, 30 + (k % 2) * 10, 40, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 雾
    var fg = ctx.createLinearGradient(0, L.vp.y - 50, 0, L.vp.y + 100);
    fg.addColorStop(0, "rgba(170,225,205,0)");
    fg.addColorStop(0.55, "rgba(170,225,205,0.12)");
    fg.addColorStop(1, "rgba(120,190,170,0)");
    ctx.fillStyle = fg; ctx.fillRect(0, L.vp.y - 50, W, 150);
  }

  function drawBridge(ctx, W, H, L, s) {
    var vp = L.vp, nearTop = H * 1.02;

    // 桥面
    ctx.beginPath();
    ctx.moveTo(L.edge(0, 1), nearTop);
    ctx.lineTo(L.edge(0, 0), vp.y);
    ctx.lineTo(L.edge(3, 0), vp.y);
    ctx.lineTo(L.edge(3, 1), nearTop);
    ctx.closePath();
    ctx.fillStyle = "#6d5a3f"; ctx.fill();

    // 逐排石板
    var step = DEPTH / 78;   // 随可见深度自适应，近端约 2 屏高/秒的滚动感
    var start = Math.floor(s.D / step) * step;
    for (var d = start; d < s.D + DEPTH; d += step) {
      var za = zOf(d, s.D), zb = zOf(d + step, s.D);
      var z0 = Math.min(za, zb), z1 = Math.max(za, zb);
      if (z1 <= 0.001) continue;
      var y0 = L.y(z0), y1 = L.y(z1);
      var idx = Math.floor(d / step);
      var col = idx % 3 === 0 ? "#8f7a56" : idx % 3 === 1 ? "#836e4c" : "#9a845e";
      ctx.beginPath();
      ctx.moveTo(L.edge(0, z0), y0);
      ctx.lineTo(L.edge(3, z0), y0);
      ctx.lineTo(L.edge(3, z1), y1);
      ctx.lineTo(L.edge(0, z1), y1);
      ctx.closePath();
      ctx.fillStyle = col; ctx.fill();
      ctx.strokeStyle = "rgba(45,32,18,0.4)";
      ctx.lineWidth = Math.max(0.6, 2 * z1);
      ctx.stroke();

      // 砖缝（每排错位）
      if (z1 > 0.16) {
        ctx.strokeStyle = "rgba(45,32,18,0.28)";
        ctx.lineWidth = Math.max(0.5, 1.4 * z1);
        var off = idx % 2 === 0 ? 0.5 : 0;
        for (var b = 0; b < 4; b++) {
          var edgeX = L.edge(0, z0) + (L.edge(3, z0) - L.edge(0, z0)) * ((b + off) / 3);
          var edgeX2 = L.edge(0, z1) + (L.edge(3, z1) - L.edge(0, z1)) * ((b + off) / 3);
          ctx.beginPath();
          ctx.moveTo(edgeX, y0);
          ctx.lineTo(edgeX2, y1);
          ctx.stroke();
        }
        // 深浅不一的砖块 + 苔痕
        for (var bb = 0; bb < 2; bb++) {
          var hsh = (idx * 37 + bb * 91) % 29;
          if (hsh > 7) continue;
          var t0 = Math.min(0.98, (bb + off) / 3), t1 = Math.min(1, (bb + 1 + off) / 3);
          ctx.beginPath();
          ctx.moveTo(L.edge(0, z0) + (L.edge(3, z0) - L.edge(0, z0)) * t0, y0);
          ctx.lineTo(L.edge(0, z0) + (L.edge(3, z0) - L.edge(0, z0)) * t1, y0);
          ctx.lineTo(L.edge(0, z1) + (L.edge(3, z1) - L.edge(0, z1)) * t1, y1);
          ctx.lineTo(L.edge(0, z1) + (L.edge(3, z1) - L.edge(0, z1)) * t0, y1);
          ctx.closePath();
          ctx.fillStyle = hsh < 3 ? "rgba(78,102,60,0.22)" : "rgba(58,42,24,0.20)";
          ctx.fill();
        }
      }
    }

    // 车道凹槽
    ctx.strokeStyle = "rgba(52,38,22,0.25)";
    for (var e = 1; e < 3; e++) {
      ctx.beginPath();
      ctx.moveTo(L.edge(e, 0.04), L.y(0.04));
      ctx.lineTo(L.edge(e, 1), L.y(1));
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // 两侧护栏（有厚度的石墙）
    [[0, -1], [3, 1]].forEach(function (pair) {
      var i = pair[0], dir = pair[1];
      var wNear = L.laneW * 0.16, wFar = 1.5;
      ctx.beginPath();
      ctx.moveTo(L.edge(i, 1), nearTop);
      ctx.lineTo(L.edge(i, 0), vp.y);
      ctx.lineTo(L.edge(i, 0) + dir * wFar, vp.y - 1);
      ctx.lineTo(L.edge(i, 1) + dir * wNear, nearTop);
      ctx.closePath();
      ctx.fillStyle = "#4a3a26"; ctx.fill();
      ctx.strokeStyle = "#332616"; ctx.lineWidth = 1; ctx.stroke();

      // 护栏顶面
      ctx.beginPath();
      ctx.moveTo(L.edge(i, 1) + dir * wNear, nearTop);
      ctx.lineTo(L.edge(i, 0) + dir * wFar, vp.y - 1);
      ctx.lineTo(L.edge(i, 0), vp.y - 5);
      ctx.lineTo(L.edge(i, 1), nearTop - 10);
      ctx.closePath();
      ctx.fillStyle = "#8d7654"; ctx.fill();
    });
  }

  function drawWalls(ctx, L, s) {
    var W = L.W, vp = L.vp;

    // 两侧深绿水（沿桥边收窄的梯形，避免出现直边）
    var outer = L.laneW * 0.18;
    var wl = ctx.createLinearGradient(0, vp.y, 0, L.H);
    wl.addColorStop(0, "#2f8a70");
    wl.addColorStop(0.35, "#1c6b56");
    wl.addColorStop(0.7, "#0f4739");
    wl.addColorStop(1, "#07231c");
    ctx.fillStyle = wl;

    ctx.beginPath();
    ctx.moveTo(vp.x - 2, vp.y);
    ctx.lineTo(L.edge(0, 1) - outer, L.H);
    ctx.lineTo(0, L.H);
    ctx.lineTo(0, vp.y);
    ctx.closePath(); ctx.fill();

    ctx.beginPath();
    ctx.moveTo(vp.x + 2, vp.y);
    ctx.lineTo(L.edge(3, 1) + outer, L.H);
    ctx.lineTo(W, L.H);
    ctx.lineTo(W, vp.y);
    ctx.closePath(); ctx.fill();

    // 水面横向波纹（跟着梯形收放）
    ctx.lineWidth = 2;
    for (var i = 0; i < 14; i++) {
      var ph = (s.t * 0.22 + i * 0.19) % 1;
      var yy = vp.y + (L.H - vp.y) * ph;
      var w = (yy - vp.y) * 0.85 + 14;
      ctx.strokeStyle = "rgba(150,240,210," + (0.08 + ph * 0.2) + ")";
      ctx.beginPath();
      ctx.moveTo(vp.x - w, yy);
      ctx.lineTo(vp.x - w + 34, yy - 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(vp.x + w - 34, yy - 3);
      ctx.lineTo(vp.x + w, yy);
      ctx.stroke();
    }

    // 水中小岛 / 礁石（提供纵深参照）
    for (var r = 0; r < 9; r++) {
      var dz = ((r * 13.7 + 6 - s.D * 0.55) % DEPTH + DEPTH) % DEPTH;
      var rz = clamp01(1 - dz / DEPTH);
      if (rz <= 0.05) continue;
      var ry = L.y(rz), rs = 0.1 + 1.1 * rz * rz;
      var side = r % 2 === 0 ? -1 : 1;
      var rx = vp.x + side * (L.laneW * (1.7 + (r % 3) * 0.55) * rz + 26 * rz);
      ctx.fillStyle = "rgba(24,46,36,0.95)";
      ctx.beginPath();
      ctx.ellipse(rx, ry, 26 * rs, 9 * rs, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(38,74,52,0.95)";
      ctx.beginPath();
      ctx.ellipse(rx - 4 * rs, ry - 5 * rs, 16 * rs, 8 * rs, 0, 0, Math.PI * 2);
      ctx.fill();
      // 岛上的小树
      if (rs > 0.35) {
        ctx.fillStyle = "rgba(20,48,34,0.95)";
        ctx.beginPath();
        ctx.ellipse(rx + 2 * rs, ry - 16 * rs, 13 * rs, 16 * rs, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 沿途石柱（立在护栏上）
    for (var k = 0; k < 10; k++) {
      var dd = k * (DEPTH / 9.5) - (s.D % (DEPTH / 9.5));
      var z = clamp01(1 - dd / DEPTH);
      if (z <= 0.05) continue;
      var y = L.y(z), sc = 0.12 + 1.2 * z * z;
      drawPillar(ctx, L.edge(0, z) + 6 * sc, y, sc, -1, s.t);
      drawPillar(ctx, L.edge(3, z) - 6 * sc, y, sc, 1, s.t);
    }
  }

  function drawPillar(ctx, x, y, sc, side, t) {
    var h = 62 * sc, w = 12 * sc;
    ctx.save();
    // 底座
    ctx.fillStyle = "#3d2c17";
    ctx.fillRect(x - w * 0.9, y - 7 * sc, w * 1.8, 8 * sc);
    // 柱身
    ctx.fillStyle = "#4a3a24";
    ctx.fillRect(x - w / 2, y - h, w, h);
    ctx.fillStyle = "#63502f";
    ctx.fillRect(x - w / 2, y - h, w * 0.45, h);
    // 柱头
    ctx.fillStyle = "#7a5f39";
    ctx.fillRect(x - w * 0.85, y - h - 6 * sc, w * 1.7, 8 * sc);

    // 藤蔓
    ctx.strokeStyle = "rgba(74,150,96,0.9)";
    ctx.lineWidth = Math.max(1, 2.4 * sc);
    ctx.beginPath();
    ctx.moveTo(x, y - h);
    ctx.quadraticCurveTo(x + side * 16 * sc, y - h * 0.55, x + side * 5 * sc, y - h * 0.08);
    ctx.stroke();

    if (sc > 0.28) {
      var flick = 0.72 + 0.28 * Math.sin(t * 9 + x * 0.1);
      // 光晕用缓存位图：沿途 20 根柱子若每帧重建径向渐变，核显/白板会严重掉帧
      var gr = 26 * sc;
      var glow = glowSprite("torch");
      if (glow) {
        ctx.globalAlpha = 0.85 * flick;
        ctx.drawImage(glow, x - gr, y - h - 6 * sc - gr, gr * 2, gr * 2);
        ctx.globalAlpha = 1;
      } else {
        var g = ctx.createRadialGradient(x, y - h - 6 * sc, 1, x, y - h - 6 * sc, gr);
        g.addColorStop(0, "rgba(255,206,120,0.75)");
        g.addColorStop(0.4, "rgba(255,150,40,0.35)");
        g.addColorStop(1, "rgba(255,110,20,0)");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y - h - 6 * sc, gr, 0, Math.PI * 2); ctx.fill();
      }
      // 火焰
      ctx.fillStyle = "rgba(255,238,170," + (0.85 * flick) + ")";
      ctx.beginPath();
      ctx.ellipse(x, y - h - 8 * sc, 3.4 * sc, 6 * sc * flick, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /* 通用光晕精灵：径向渐变只绘制一次，之后所有火把/道具直接贴图 */
  var GLOW_CACHE = {};
  function glowSprite(kind) {
    if (GLOW_CACHE[kind]) return GLOW_CACHE[kind];
    try {
      var cv = document.createElement("canvas");
      cv.width = cv.height = 64;
      var bx = cv.getContext("2d");
      var col = kind === "blue" ? ["120,225,255", "40,150,255"] : ["255,206,120", "255,120,30"];
      var g = bx.createRadialGradient(32, 32, 1, 32, 32, 32);
      g.addColorStop(0, "rgba(" + col[0] + ",0.8)");
      g.addColorStop(0.4, "rgba(" + col[1] + ",0.32)");
      g.addColorStop(1, "rgba(" + col[1] + ",0)");
      bx.fillStyle = g; bx.fillRect(0, 0, 64, 64);
      GLOW_CACHE[kind] = cv;
      return cv;
    } catch (e) { return null; }
  }

  /* ---------------- 物件 ---------------- */
  function drawCoin(ctx, x, y, sc, t) {
    var spin = Math.abs(Math.cos(t * 3.4));
    var w = 15 * sc * (0.4 + 0.6 * spin), h = 15 * sc;
    ctx.save();
    ctx.shadowColor = "rgba(255,196,80,0.9)"; ctx.shadowBlur = 12 * sc;
    ctx.fillStyle = "#ffc63f";
    roundRect(ctx, x - w, y - h, w * 2, h * 2, 4 * sc); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#df8f14";
    ctx.beginPath();
    ctx.moveTo(x, y - h * 0.62); ctx.lineTo(x + w * 0.58, y);
    ctx.lineTo(x, y + h * 0.62); ctx.lineTo(x - w * 0.58, y);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#fff3c4";
    ctx.globalAlpha = 0.45 * spin;
    ctx.fillRect(x - w * 0.78, y - h * 0.72, w * 0.3, h * 0.95);
    ctx.restore();
  }

  function drawPower(ctx, x, y, kind, sc) {
    var color = kind === "magnet" ? "#ff4d9d" : kind === "shield" ? "#39d5ff" : "#3ddc97";
    var r = 16 * sc;
    ctx.save();
    ctx.shadowColor = color; ctx.shadowBlur = 14 * sc;
    ctx.fillStyle = "rgba(8,16,32,0.88)";
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 2.5 * sc; ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = color;
    // 字号必须取整：透视 sc 每帧连续变化，分数字号会让浏览器反复重建字形缓存
    ctx.font = "700 " + Math.max(9, Math.round(13 * sc)) + "px sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(kind === "magnet" ? "磁" : kind === "shield" ? "盾" : "速", x, y + 1);
    ctx.restore();
  }

  function drawChip(ctx, x, y, sc, word) {
    var w = 34 * sc, h = 16 * sc;
    ctx.save();
    ctx.shadowColor = "rgba(57,213,255,0.9)"; ctx.shadowBlur = 14 * sc;
    ctx.fillStyle = "rgba(10,24,48,0.94)";
    roundRect(ctx, x - w, y - h, w * 2, h * 2, 6 * sc); ctx.fill();
    ctx.strokeStyle = "#39d5ff"; ctx.lineWidth = 1.8 * sc; ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#dff4ff";
    ctx.font = "700 " + Math.max(8, Math.round(11 * sc)) + "px -apple-system, 'Segoe UI', sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(word, x, y);
    ctx.restore();
  }

  function drawObstacle(ctx, x, y, type, sc, t) {
    if (type === "low") {
      ctx.fillStyle = "#7d6339";
      roundRect(ctx, x - 34 * sc, y - 18 * sc, 68 * sc, 23 * sc, 4 * sc); ctx.fill();
      ctx.fillStyle = "#96794a";
      roundRect(ctx, x - 34 * sc, y - 18 * sc, 68 * sc, 8 * sc, 4 * sc); ctx.fill();
      ctx.fillStyle = "rgba(255,120,40,0.35)";
      roundRect(ctx, x - 34 * sc, y + 2 * sc, 68 * sc, 5 * sc, 2 * sc); ctx.fill();
      var fl = 0.78 + 0.22 * Math.sin(t * 12 + x * 0.05);
      var g = ctx.createRadialGradient(x, y - 22 * sc, 1, x, y - 22 * sc, 26 * sc * fl);
      g.addColorStop(0, "rgba(255,225,130,0.95)");
      g.addColorStop(0.45, "rgba(255,140,40,0.6)");
      g.addColorStop(1, "rgba(255,90,20,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y - 22 * sc, 26 * sc * fl, 0, Math.PI * 2); ctx.fill();
    } else if (type === "root") {
      // 低矮树根：贴着桥面横过来，必须跳过
      ctx.fillStyle = "#33220f";
      ctx.beginPath();
      ctx.moveTo(x - 62 * sc, y + 6 * sc);
      ctx.quadraticCurveTo(x - 46 * sc, y - 30 * sc, x - 8 * sc, y - 26 * sc);
      ctx.quadraticCurveTo(x + 24 * sc, y - 34 * sc, x + 40 * sc, y - 20 * sc);
      ctx.quadraticCurveTo(x + 58 * sc, y - 12 * sc, x + 62 * sc, y + 4 * sc);
      ctx.quadraticCurveTo(x + 30 * sc, y + 12 * sc, x, y + 6 * sc);
      ctx.quadraticCurveTo(x - 34 * sc, y + 13 * sc, x - 62 * sc, y + 6 * sc);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#4a3318";
      ctx.beginPath();
      ctx.moveTo(x - 54 * sc, y - 2 * sc);
      ctx.quadraticCurveTo(x - 38 * sc, y - 24 * sc, x - 6 * sc, y - 20 * sc);
      ctx.quadraticCurveTo(x + 22 * sc, y - 26 * sc, x + 36 * sc, y - 15 * sc);
      ctx.quadraticCurveTo(x + 10 * sc, y - 12 * sc, x - 8 * sc, y - 14 * sc);
      ctx.quadraticCurveTo(x - 34 * sc, y - 8 * sc, x - 54 * sc, y - 2 * sc);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#63431f";
      ctx.beginPath();
      ctx.moveTo(x - 46 * sc, y - 6 * sc);
      ctx.quadraticCurveTo(x - 30 * sc, y - 18 * sc, x - 4 * sc, y - 15 * sc);
      ctx.quadraticCurveTo(x - 26 * sc, y - 8 * sc, x - 46 * sc, y - 6 * sc);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#5d7a35";
      ctx.beginPath(); ctx.ellipse(x + 30 * sc, y - 13 * sc, 10 * sc, 4.6 * sc, -0.3, 0, Math.PI * 2); ctx.fill();
    } else if (type === "high") {
      ctx.fillStyle = "#5d4526";
      ctx.fillRect(x - 34 * sc, y - 44 * sc, 68 * sc, 12 * sc);
      ctx.fillStyle = "#7d5f34";
      ctx.fillRect(x - 34 * sc, y - 44 * sc, 68 * sc, 4 * sc);
      ctx.fillStyle = "#3d2c17";
      ctx.fillRect(x - 37 * sc, y - 44 * sc, 5 * sc, 24 * sc);
      ctx.fillRect(x + 32 * sc, y - 44 * sc, 5 * sc, 24 * sc);
    } else if (type === "pit") {
      // 断路面：桥板缺口 + 深井渐变 + 断裂木板边缘
      var pw = 72 * sc, ph = 74 * sc;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x - pw, y + 2 * sc);
      ctx.lineTo(x + pw, y + 2 * sc);
      ctx.lineTo(x + pw * 0.60, y - ph);
      ctx.lineTo(x - pw * 0.60, y - ph);
      ctx.closePath();
      var pg = ctx.createLinearGradient(0, y - ph, 0, y + 2 * sc);
      pg.addColorStop(0, "#0a1410");
      pg.addColorStop(0.45, "#000000");
      pg.addColorStop(1, "#04100c");
      ctx.fillStyle = pg; ctx.fill();
      // 缺口内壁
      ctx.strokeStyle = "rgba(28,44,32,0.9)"; ctx.lineWidth = Math.max(1, 2.2 * sc); ctx.stroke();
      // 两侧断口木板
      ctx.fillStyle = "#4c3a22";
      ctx.fillRect(x - pw - 6 * sc, y - ph * 0.5, 7 * sc, ph * 0.62);
      ctx.fillRect(x + pw - 1 * sc, y - ph * 0.5, 7 * sc, ph * 0.62);
      ctx.fillStyle = "#7a6040";
      ctx.fillRect(x - pw - 6 * sc, y - ph * 0.5, 7 * sc, 4 * sc);
      ctx.fillRect(x + pw - 1 * sc, y - ph * 0.5, 7 * sc, 4 * sc);
      ctx.restore();
    } else {
      ctx.fillStyle = "#8b7550";
      roundRect(ctx, x - 26 * sc, y - 42 * sc, 52 * sc, 48 * sc, 5 * sc); ctx.fill();
      ctx.fillStyle = "#a08a61";
      roundRect(ctx, x - 26 * sc, y - 42 * sc, 52 * sc, 9 * sc, 5 * sc); ctx.fill();
      ctx.fillStyle = "#6a563a";
      ctx.beginPath(); ctx.arc(x, y - 22 * sc, 7 * sc, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(x - 14 * sc, y - 12 * sc, 28 * sc, 6 * sc);
    }
  }

  /* ---------------- 角色 ---------------- */
  function drawRunner(ctx, W, H, L, s) {
    var x = L.x(s.lane, 1);
    var gy = H * 0.955;
    var y = gy - s.jumpY * 0.52;
    if (s.onGround) y += Math.sin(s.D * 0.05) * 2;
    var scale = Math.max(0.8, Math.min(1.6, Math.min(W, H) / 600));

    ctx.save();
    if (s.invuln > 0 && Math.floor(s.invuln * 12) % 2 === 0) ctx.globalAlpha = 0.45;

    if (s.onGround) {
      ctx.fillStyle = "rgba(0,0,0,0.3)";
      ctx.beginPath(); ctx.ellipse(x, gy - 1, 18 * scale, 5 * scale, 0, 0, Math.PI * 2); ctx.fill();
    }

    if (s.slideT > 0) {
      ctx.fillStyle = "#2b3a52";
      roundRect(ctx, x - 24 * scale, y - 14 * scale, 48 * scale, 14 * scale, 7 * scale); ctx.fill();
      ctx.fillStyle = "#e6dcc4";
      roundRect(ctx, x - 12 * scale, y - 20 * scale, 26 * scale, 12 * scale, 6 * scale); ctx.fill();
      ctx.fillStyle = "#1b1410";
      ctx.beginPath(); ctx.arc(x + 20 * scale, y - 16 * scale, 8 * scale, 0, Math.PI * 2); ctx.fill();
    } else {
      var of = OUTFITS[App.state.runnerSkin || 0] || OUTFITS[0];
    var stride = Math.sin(s.D * 0.05) * 7 * scale;
      // 腿
      ctx.strokeStyle = "#2a3a52"; ctx.lineWidth = 7 * scale; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(x, y - 26 * scale); ctx.lineTo(x - 8 * scale, y + stride); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, y - 26 * scale); ctx.lineTo(x + 8 * scale, y - stride); ctx.stroke();
      // 身
      ctx.fillStyle = of.shirt;
      roundRect(ctx, x - 11 * scale, y - 50 * scale, 22 * scale, 26 * scale, 8 * scale); ctx.fill();
      // 背包
      ctx.fillStyle = of.pack;
      roundRect(ctx, x - 8 * scale, y - 47 * scale, 16 * scale, 15 * scale, 4 * scale); ctx.fill();
      // 手臂
      ctx.strokeStyle = of.shirt; ctx.lineWidth = 5 * scale;
      ctx.beginPath(); ctx.moveTo(x - 9 * scale, y - 46 * scale); ctx.lineTo(x - 15 * scale, y - 32 * scale + stride * 0.6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + 9 * scale, y - 46 * scale); ctx.lineTo(x + 15 * scale, y - 32 * scale - stride * 0.6); ctx.stroke();
      // 头
      ctx.fillStyle = "#c9a97c";
      ctx.beginPath(); ctx.arc(x, y - 58 * scale, 8.5 * scale, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = of.hair;
      ctx.beginPath(); ctx.arc(x, y - 59.5 * scale, 8.2 * scale, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
      if (s.shield) {
        ctx.strokeStyle = "rgba(57,213,255,0.85)"; ctx.lineWidth = 2.5 * scale;
        ctx.beginPath(); ctx.arc(x, y - 30 * scale, 30 * scale, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawDemon(ctx, W, H, prox) {
    var sc = Math.min(W, H) / 620;
    var cx = W / 2, base = H * 1.06;
    var rise = H * (0.03 + 0.13 * prox);          // 越近升得越高，不遮挡前方跑道
    var op = Math.min(1, prox * 1.15);

    ctx.save();
    // 压迫红光
    var rg = ctx.createRadialGradient(cx, base, 8, cx, base, H * (0.42 + 0.3 * prox));
    rg.addColorStop(0, "rgba(180,16,28," + (0.10 + 0.30 * op).toFixed(3) + ")");
    rg.addColorStop(1, "rgba(140,0,10,0)");
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);

    // 身躯：一轮巨大的黑色影子从底部涌起
    ctx.globalAlpha = 0.55 + 0.4 * op;
    ctx.fillStyle = "#0a0510";
    ctx.beginPath();
    ctx.moveTo(cx - 128 * sc, base + 30);
    ctx.quadraticCurveTo(cx - 116 * sc, base - rise * 0.72, cx - 58 * sc, base - rise);
    ctx.quadraticCurveTo(cx, base - rise * 1.24, cx + 58 * sc, base - rise);
    ctx.quadraticCurveTo(cx + 116 * sc, base - rise * 0.72, cx + 128 * sc, base + 30);
    ctx.closePath(); ctx.fill();

    // 双角
    ctx.fillStyle = "#150a18";
    [-1, 1].forEach(function (sgn) {
      ctx.beginPath();
      ctx.moveTo(cx + sgn * 38 * sc, base - rise * 1.0);
      ctx.quadraticCurveTo(cx + sgn * 62 * sc, base - rise * 1.46, cx + sgn * 82 * sc, base - rise * 1.28);
      ctx.quadraticCurveTo(cx + sgn * 62 * sc, base - rise * 1.02, cx + sgn * 52 * sc, base - rise * 0.92);
      ctx.closePath(); ctx.fill();
    });

    // 前伸的爪子
    ctx.strokeStyle = "#0a0510"; ctx.lineWidth = 13 * sc; ctx.lineCap = "round";
    [-1, 1].forEach(function (sgn) {
      ctx.beginPath();
      ctx.moveTo(cx + sgn * 74 * sc, base - rise * 0.38);
      ctx.quadraticCurveTo(cx + sgn * 122 * sc, base - rise * 0.66, cx + sgn * 140 * sc, base - rise * 0.2);
      ctx.stroke();
    });

    // 双眼
    ctx.globalAlpha = 0.25 + 0.75 * op;
    [-1, 1].forEach(function (sgn) {
      var ex = cx + sgn * 21 * sc, ey = base - rise * 0.76;
      var eg = ctx.createRadialGradient(ex, ey, 1, ex, ey, 13 * sc);
      eg.addColorStop(0, "rgba(255,220,160,0.95)");
      eg.addColorStop(0.35, "rgba(255,90,40,0.85)");
      eg.addColorStop(1, "rgba(200,20,10,0)");
      ctx.fillStyle = eg;
      ctx.beginPath(); ctx.ellipse(ex, ey, 13 * sc, 9 * sc, 0, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  }

  /* ---------------- HUD ---------------- */
  function drawHud(ctx, W, H, s) {
    var W0 = W, H0 = H;
    var k = Math.max(0.92, Math.min(1.7, Math.min(W, H) / 760));   // 大屏按比例放大 HUD
    if (k > 1.02) { ctx.save(); ctx.scale(k, k); W = W0 / k; H = H0 / k; }
    var top = 60;

    goldPanel(ctx, 12, top, 122, 42);
    ctx.fillStyle = "#ffdb8c";
    ctx.font = "800 20px -apple-system, 'Segoe UI', sans-serif";
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(Math.floor(s.D) + " m", 26, top + 22);

    goldPanel(ctx, W - 134, top, 122, 42);
    ctx.fillStyle = "#ffc63f";
    ctx.beginPath(); ctx.arc(W - 116, top + 21, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff4cf";
    ctx.font = "800 19px -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText(String(s.coins), W - 102, top + 22);

    // 剩余容错次数（连续失误到上限才会被怪物抓住）
    var tuneH = TUNE[App.state.grade] || TUNE.g8;
    var hx = 26, hy = top + 68;
    ctx.font = "700 13px -apple-system, 'Segoe UI', sans-serif";
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    for (var hh = 0; hh < tuneH.fails; hh++) {
      ctx.fillStyle = hh < s.lives ? "#ff5f6d" : "rgba(255,255,255,0.18)";
      ctx.beginPath(); ctx.arc(hx + hh * 20, hy, 6.5, 0, Math.PI * 2); ctx.fill();
    }

    var list = [];
    if (s.shield) list.push(["盾", "#39d5ff"]);
    if (s.magnet > 0) list.push(["磁", "#ff4d9d"]);
    if (s.boostT > 0) list.push(["速", "#3ddc97"]);
    var ix = W / 2 - (list.length - 1) * 18, iy = top + 21;
    list.forEach(function (it, i) {
      ctx.fillStyle = "rgba(8,14,28,0.6)";
      ctx.beginPath(); ctx.arc(ix + i * 36, iy, 13, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = it[1]; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.fillStyle = it[1];
      ctx.font = "700 12px sans-serif"; ctx.textAlign = "center";
      ctx.fillText(it[0], ix + i * 36, iy + 1);
    });
    if (k > 1.02) ctx.restore();
  }

  function goldPanel(ctx, x, y, w, h) {
    ctx.save();
    ctx.fillStyle = "rgba(30,21,10,0.66)";
    roundRect(ctx, x, y, w, h, 10); ctx.fill();
    ctx.strokeStyle = "rgba(228,188,104,0.92)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = "rgba(255,238,186,0.32)"; ctx.lineWidth = 1;
    roundRect(ctx, x + 3, y + 3, w - 6, h - 6, 8); ctx.stroke();
    ctx.restore();
  }

  /* ---------------- 工具 ---------------- */
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function rndLane() { return Math.floor(Math.random() * 3); }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* 触屏滑动：上跳 / 下滑铲 / 左右变道 */
  function bindSwipe(eng) {
    var sx = 0, sy = 0;
    eng.canvas.onpointerdown = function (e) { sx = e.clientX; sy = e.clientY; };
    eng.canvas.onpointerup = function (e) {
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.hypot(dx, dy) < 26) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        var key = dx > 0 ? "p1right" : "p1left";
        eng.keys[key] = true;
        runnerAction(eng, key);
        setTimeout(function () { eng.keys[key] = false; }, 100);
      } else if (dy < 0) {
        eng.keys.p1up = true;
        runnerAction(eng, "p1up");
        setTimeout(function () { eng.keys.p1up = false; }, 120);
      } else {
        eng.keys.p1down = true;
        runnerAction(eng, "p1down");
        setTimeout(function () { eng.keys.p1down = false; }, 120);
      }
    };
  }

  function pauseGame(eng) {
    var s = eng.state;
    s.paused = true;
    eng.customOverlay(
      '<div class="overlay-card"><h2>已暂停</h2>' +
      "<p>距离 " + Math.floor(s.D) + " m · 金币 " + s.coins + "</p>" +
      '<div class="btn-row"><button class="btn" data-btn="home" type="button">返回主页</button>' +
      '<button class="btn primary" data-btn="resume" type="button">继续</button></div>' +
      '<div class="btn-row"><button class="btn" data-btn="restart" type="button">重新开始</button></div></div>',
      {
        home: function () { App.backToHub(); },
        resume: function () { s.paused = false; eng.hideOverlay(); },
        restart: function () { s.paused = false; eng.restart(); }
      });
  }

  function endGame(eng) {
    var s = eng.state;
    s.running = false; s.over = true;
    App.sfx.wrong();
    var best = App.state.best[App.state.grade];
    var cur = Math.floor(s.D);
    if (cur > best) { App.state.best[App.state.grade] = cur; App.saveBest(); }
    eng.showOverlay("跑酷结束",
      '<div class="big-score">' + cur + " m</div>" +
      '<ul class="stat-list">' +
      "<li><span>本次距离</span><b>" + cur + " m</b></li>" +
      "<li><span>收集金币</span><b>" + s.coins + "</b></li>" +
      "<li><span>历史最高</span><b>" + Math.max(best, cur) + " m</b></li>" +
      "</ul>");
  }
})();
