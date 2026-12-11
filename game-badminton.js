/* ============================================================
 * 羽球对决 · 火柴人 2D 羽毛球（参考 火柴人打羽毛球 2）
 * 灰水泥墙 + 木地板 + 蓝白球网 + 纯黑火柴人 + 7 款造型 + 观众
 * 1P：A/D 移动 · W 跳 · S 击球 ；2P：←→ 移动 · ↑ 跳 · ↓ 击球
 * 网前跳起击球 = 扣杀；21 分且领先 2 分获胜
 * ============================================================ */
(function () {
  "use strict";

  var SKINS = ["普通", "红头巾", "海盗", "礼帽", "机器人", "恶魔", "面包机", "礼帽二"];

  /* 角色选择：8 个火柴人头像，两排居中 */
  var AVATARS = [
    { n: "Sam", hat: "#2b2b2b" }, { n: "Ria", hat: "#c0392b" },
    { n: "Moe", hat: "#1f3b5c" }, { n: "Zoe", hat: "#7b3fa0" },
    { n: "Kai", hat: "#1f6b4a" }, { n: "Ada", hat: "#b86b12" },
    { n: "Neo", hat: "#333333" }, { n: "Lu", hat: "#2a7f9e" }
  ];

  /* AI 分年级：速度倍率 / 落点误差 / 扣杀倾向 / 跳跃触发 */
  var AI = {
    g7: { speed: 0.62, err: 30, smash: 0.05, jump: 0.15 },
    g8: { speed: 0.88, err: 12, smash: 0.22, jump: 0.4 },
    g9: { speed: 1.08, err: 3, smash: 0.55, jump: 0.75 }
  };

  window.__registerEngine("badminton", {
    onReset: function (eng) {
      var s = eng.state;
      s.mode = "ai";
      s.phase = "menu";
      s.paused = true;
      s.p1 = { x: 0, py: 0, vy: 0, skin: 0, swing: 0, dir: 1 };
      s.p2 = { x: 0, py: 0, vy: 0, skin: 4, swing: 0, dir: -1 };
      s.shuttle = { x: 0, y: 0, vx: 0, vy: 0, trail: [], spin: 0 };
      s.pScore = 0; s.aScore = 0;
      s.askPending = false;
      s.msg = "选择模式开始对战";
      s.t = 0;
      s.serveSide = "p1";
      s.flashMsg = 0;
      s.hitBuf = 0; s.hitBuf2 = 0; s.jumpBuf = 0;
      s.goalText = "0 / 21"; s.goalPct = 0;
      if (eng.fx) eng.fx.clear();
      if (eng.p2pad) eng.p2pad.hidden = true;
      eng.shell.classList.remove("mode-2p");
    },

    onPlay: function (eng) {
      startMatch(eng, App.state.badMode || "ai");
    },

    onMenuShow: function (eng, panel, name) {
      if (name !== "pick") return;
      var box = panel.querySelector("[data-avatars]");
      if (box && !box.children.length) {
        AVATARS.forEach(function (a, i) {
          var d = document.createElement("div");
          d.className = "bm-av" + (i === (App.state.badChar || 0) ? " on" : "");
          d.innerHTML = stickSvg(a.hat) + '<span class="nm">' + a.n + "</span>";
          d.addEventListener("click", function () {
            App.state.badChar = i; App.saveBest();
            Array.prototype.forEach.call(box.children, function (x, j) {
              x.classList.toggle("on", j === i);
            });
            App.sfx.click();
          });
          box.appendChild(d);
        });
      }
      var mode = App.state.badMode || "ai";
      panel.querySelectorAll('[data-menu="mode1"],[data-menu="mode2"]').forEach(function (b) {
        b.classList.toggle("on", (b.dataset.menu === "mode2") === (mode === "2p"));
      });
      var note = panel.querySelector("[data-modenote]");
      if (note) note.textContent = mode === "2p" ? "双人模式 · 同屏对战" : "单人模式 · 对战电脑";
    },

    onMenu: function (eng, a) {
      if (a === "play") { eng.showMenu("pick"); return; }
      if (a === "mode1") { App.state.badMode = "ai"; App.saveBest(); eng.showMenu("pick"); return; }
      if (a === "mode2") { App.state.badMode = "2p"; App.saveBest(); eng.showMenu("pick"); return; }
    },

    onPause: function (eng) { pauseGame(eng); },

    onStep: function (eng, dt) {
      var s = eng.state;
      s.t += dt;
      if (s.phase === "menu") return;
      if (s.flashMsg > 0) s.flashMsg -= dt;
      if (s.roundT > 0) s.roundT -= dt;
      if (s.smashT > 0) s.smashT -= dt;
      var bufDt = Math.min(eng.realDt || dt, 0.5);
      if (s.hitBuf > 0) s.hitBuf = Math.max(0, s.hitBuf - bufDt);
      if (s.hitBuf2 > 0) s.hitBuf2 = Math.max(0, s.hitBuf2 - bufDt);
      if (s.jumpBuf > 0) s.jumpBuf = Math.max(0, s.jumpBuf - bufDt);

      var L = court(eng.W, eng.H);
      var K = eng.keys;
      var E = eng.edge;
      var p1 = s.p1, p2 = s.p2;

      // 输入缓冲：挥拍 / 起跳提前按下也能在窗口内生效
      if (E.s || E.p1a) s.hitBuf = 0.24;
      if (E.arrowdown || E.p2a) s.hitBuf2 = 0.24;
      if (E.w || E.p1up) s.jumpBuf = 0.2;

      // 中上目标条：先到 21 分
      s.goalPct = Math.min(1, s.pScore / 21);
      s.goalText = s.pScore + " / 21";

      // ---- 1P ----
      if (K.a || K.p1left) p1.x -= L.speed * dt;
      if (K.d || K.p1right) p1.x += L.speed * dt;
      p1.x = Math.max(L.left + L.bodyW * 0.8, Math.min(L.netX - L.bodyW * 1.1, p1.x));
      if (s.jumpBuf > 0 && p1.py === 0 && p1.vy === 0) { p1.vy = L.jumpV; s.jumpBuf = 0; App.sfx.click(); }
      if (p1.vy !== 0 || p1.py > 0) {
        p1.vy -= L.grav * 1.1 * dt; p1.py += p1.vy * dt;
        if (p1.py <= 0) { p1.py = 0; p1.vy = 0; }
      }
      if (p1.swing > 0) p1.swing -= dt;

      // ---- 2P / AI ----
      if (s.mode === "2p") {
        if (K.arrowleft || K.p2left) p2.x -= L.speed * dt;
        if (K.arrowright || K.p2right) p2.x += L.speed * dt;
        if ((K.arrowup || K.p2up) && p2.py === 0) { p2.vy = L.jumpV; App.sfx.click(); }
      } else {
        // AI 分年级：七年级慢、失误多；九年级快、会主动起跳扣杀
        var ai = AI[App.state.grade] || AI.g8;
        var speed2 = L.speed * ai.speed;
        if (s.phase === "rally" && s.shuttle.vx > 0) {
          var aim = s.shuttle.x + ai.err * (s.aiSide || 1);
          if (p2.x < aim - 6) p2.x += speed2 * dt;
          else if (p2.x > aim + 6) p2.x -= speed2 * dt;
          // 起跳扣杀
          if (p2.py === 0 && s.shuttle.y < L.floorY - L.bodyH * 0.95 &&
              Math.abs(s.shuttle.x - p2.x) < L.courtW * 0.09 &&
              Math.random() < ai.smash * dt * 6) {
            p2.vy = L.jumpV * 0.92;
          }
        } else {
          var home = L.netX + L.courtW * 0.2;
          if (Math.abs(p2.x - home) > 8) p2.x += (home > p2.x ? 1 : -1) * speed2 * 0.5 * dt;
          if (p2.py === 0 && Math.random() < ai.smash * dt * 0.6) p2.vy = L.jumpV * 0.85;
        }
        s.aiSide = s.aiSide === 1 ? -1 : 1;
        s.aiTick = (s.aiTick || 0) + dt;
        if (s.aiTick > 0.9) { s.aiTick = 0; s.aiSide = Math.random() < 0.5 ? 1 : -1; }
      }
      p2.x = Math.max(L.netX + L.bodyW * 1.1, Math.min(L.right - L.bodyW * 0.8, p2.x));
      if (p2.vy !== 0 || p2.py > 0) {
        p2.vy -= L.grav * 1.1 * dt; p2.py += p2.vy * dt;
        if (p2.py <= 0) { p2.py = 0; p2.vy = 0; }
      }
      if (p2.swing > 0) p2.swing -= dt;

      // ---- 球 ----
      var sh = s.shuttle;
      if (s.phase === "serve") {
        sh.x = s.serveSide === "p1" ? p1.x : p2.x;
        sh.y = L.floorY - L.bodyH * 0.9 - (s.serveSide === "p1" ? p1.py : p2.py);
        var serveKey = s.serveSide === "p1"
          ? (K.s || K.p1a)
          : (s.mode === "2p" ? (K.arrowdown || K.p2a) : true);
        if (serveKey) doServe(eng, L);
      } else if (s.phase === "rally") {
        sh.vy += L.grav * dt;
        sh.x += sh.vx * dt;
        sh.y += sh.vy * dt;
        sh.spin += dt * 12;

        if (sh.y < L.ceil) { sh.y = L.ceil; sh.vy = Math.abs(sh.vy) * 0.72; }
        if (sh.x < L.left + 8) { sh.x = L.left + 8; sh.vx = Math.abs(sh.vx) * 0.7; }
        if (sh.x > L.right - 8) { sh.x = L.right - 8; sh.vx = -Math.abs(sh.vx) * 0.7; }

        // 撞网：横向速度大幅衰减并下落
        if (Math.abs(sh.x - L.netX) < 7 && sh.y > L.netTop && sh.vx !== 0) {
          sh.x = L.netX + (sh.vx > 0 ? -7 : 7);
          sh.vx = -sh.vx * 0.25;
          sh.vy = Math.abs(sh.vy) * 0.3 + L.courtH * 0.18;
        }

        sh.trail.push({ x: sh.x, y: sh.y });
        if (sh.trail.length > 16) sh.trail.shift();

        // 1P 击球：判定半径放宽 15%，配合 0.16 秒输入缓冲，手感更跟手
        var h1 = Math.hypot(sh.x - p1.x, sh.y - (L.floorY - p1.py - L.bodyH * 0.8));
        if ((K.s || K.p1a || s.hitBuf > 0) && sh.x < L.netX && h1 < L.reach * 1.15 && sh.vy > -120) {
          hit(eng, L, p1, 1); p1.swing = 0.18; s.hitBuf = 0;
        }
        // 2P 击球
        var h2 = Math.hypot(sh.x - p2.x, sh.y - (L.floorY - p2.py - L.bodyH * 0.8));
        if (h2 < L.reach && sh.vy > -120) {
          if (s.mode === "2p") {
            if (K.arrowdown || K.p2a || s.hitBuf2 > 0) { hit(eng, L, p2, -1); p2.swing = 0.18; s.hitBuf2 = 0; }
          } else if (s.shuttle.vx > 0) {
            hit(eng, L, p2, -1); p2.swing = 0.18;
          }
        }

        // 落地判分
        if (sh.y >= L.floorY) {
          sh.y = L.floorY;
          s.phase = "point";
          onLand(eng, sh.x < L.netX ? "p2" : "p1");
        }
      }
    },

    onDraw: function (eng) {
      var ctx = eng.canvas.getContext("2d");
      var s = eng.state, W = eng.W, H = eng.H;
      var L = court(W, H);

      var fx = eng.fx;
      ctx.clearRect(0, 0, W, H);
      // 场地静态烘焙：水泥墙颗粒噪点 520 个点 + 多层渐变不再逐帧重画
      if (!eng.bg) eng.bakeBg(function (bx) { drawArena(bx, W, H, L); });
      if (!eng.drawBg(ctx)) drawArena(ctx, W, H, L);

      ctx.save();
      if (fx && (fx.dx || fx.dy)) ctx.translate(fx.dx, fx.dy);
      drawNet(ctx, L);
      drawStick(ctx, s.p1.x, L.floorY - s.p1.py, L, s.p1);
      drawStick(ctx, s.p2.x, L.floorY - s.p2.py, L, s.p2);
      drawShuttle(ctx, s.shuttle, L, s.smashT);
      ctx.restore();

      drawScore(ctx, L, s);
      drawRound(ctx, L, s, W);

      if (s.flashMsg > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, s.flashMsg * 1.6);
        var fs = Math.round(L.courtH * 0.062);
        ctx.font = "800 " + fs + "px -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.lineWidth = 5;
        ctx.strokeStyle = "rgba(20,24,30,0.55)";
        ctx.strokeText(s.msg, W / 2, L.floorY - L.courtH * 0.55);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(s.msg, W / 2, L.floorY - L.courtH * 0.55);
        ctx.restore();
      }
      if (fx) fx.draw(ctx);
    }
  });

  /* ---------------- 场地布局 ---------------- */
  function court(W, H) {
    var cw = Math.min(W, H * 1.62);
    var ch = cw / 1.62;
    if (ch > H) { ch = H; cw = H * 1.62; }
    var left = (W - cw) / 2;
    var top = (H - ch) / 2;
    var floorY = top + ch * 0.80;
    return {
      W: W, H: H,
      courtW: cw, courtH: ch, left: left, top: top, right: left + cw,
      floorY: floorY, ceil: top + ch * 0.06,
      netX: left + cw / 2, netTop: floorY - ch * 0.205,
      bodyW: cw * 0.05, bodyH: ch * 0.26,
      speed: cw * 0.62, jumpV: ch * 1.1, grav: ch * 3.2,
      reach: ch * 0.2
    };
  }

  function drawArena(ctx, W, H, L) {
    ctx.fillStyle = "#151a21";
    ctx.fillRect(0, 0, W, H);

    // 水泥墙：整屏铺满，竖屏 / 超宽屏不再出现大面积黑边
    var g = ctx.createLinearGradient(0, 0, 0, L.floorY);
    g.addColorStop(0, "#b6bcc3");
    g.addColorStop(0.5, "#a6adb5");
    g.addColorStop(1, "#8b9299");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, L.floorY);

    // 墙面竖向分格（水泥板缝）
    ctx.strokeStyle = "rgba(120,126,134,0.35)";
    ctx.lineWidth = 1;
    for (var pn = 1; pn < 10; pn++) {
      var px = W * (pn / 10);
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, L.floorY); ctx.stroke();
    }
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    for (var pn2 = 0; pn2 < 10; pn2++) {
      var px2 = W * (pn2 / 10) + 1;
      ctx.beginPath(); ctx.moveTo(px2, 0); ctx.lineTo(px2, L.floorY); ctx.stroke();
    }

    // 颗粒噪点
    ctx.fillStyle = "rgba(70,76,84,0.10)";
    for (var i = 0; i < 520; i++) {
      var rx = (i * 79) % Math.max(1, Math.ceil(W));
      var ry = (i * 137) % Math.max(1, Math.ceil(L.floorY));
      ctx.fillRect(rx, ry, 2, 1);
    }

    // 墙脚踢脚线
    ctx.fillStyle = "rgba(88,94,102,0.55)";
    ctx.fillRect(0, L.floorY - L.courtH * 0.045, W, L.courtH * 0.045);
    ctx.fillStyle = "rgba(255,255,255,0.18)";
    ctx.fillRect(0, L.floorY - L.courtH * 0.045, W, 2);

    // 木地板：同样整屏铺满
    var fg = ctx.createLinearGradient(0, L.floorY, 0, H);
    fg.addColorStop(0, "#e0b075");
    fg.addColorStop(0.5, "#d19f61");
    fg.addColorStop(1, "#b9834a");
    ctx.fillStyle = fg;
    ctx.fillRect(0, L.floorY, W, H - L.floorY);

    ctx.strokeStyle = "rgba(140,96,50,0.30)";
    ctx.lineWidth = 1;
    for (var r = 1; r <= 7; r++) {
      var yy = L.floorY + (H - L.floorY) * (r / 7.4);
      if (yy > H) break;
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke();
    }
    ctx.strokeStyle = "rgba(160,110,60,0.14)";
    for (var c = 0; c < 18; c++) {
      var xx = W * (c / 17);
      ctx.beginPath(); ctx.moveTo(xx, L.floorY); ctx.lineTo(xx, H); ctx.stroke();
    }

    // 场地线
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.lineWidth = Math.max(2, L.courtH * 0.007);
    var lineY = L.floorY + (H - L.floorY) * 0.52;
    ctx.beginPath(); ctx.moveTo(L.left + L.courtW * 0.03, lineY); ctx.lineTo(L.right - L.courtW * 0.03, lineY); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(L.netX, L.floorY); ctx.lineTo(L.netX, H); ctx.stroke();

    // 墙脚阴影
    var sg = ctx.createLinearGradient(0, L.floorY - 16, 0, L.floorY + 8);
    sg.addColorStop(0, "rgba(0,0,0,0)");
    sg.addColorStop(1, "rgba(0,0,0,0.22)");
    ctx.fillStyle = sg;
    ctx.fillRect(L.left, L.floorY - 16, L.courtW, 24);
  }

  function drawNet(ctx, L) {
    var x = L.netX, top = L.netTop, bottom = L.floorY + (L.H - L.floorY) * 0.12;
    var w = Math.max(8, L.courtW * 0.013);

    // 网面
    ctx.fillStyle = "rgba(238,245,252,0.90)";
    ctx.fillRect(x - w * 0.5, top, w, bottom - top);
    ctx.strokeStyle = "rgba(90,100,112,0.55)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x - w * 0.5, top, w, bottom - top);
    ctx.fillStyle = "rgba(246,250,255,0.92)";
    ctx.fillRect(x - w * 0.5, top, w, bottom - top);

    // 网格
    ctx.strokeStyle = "rgba(150,170,190,0.55)";
    ctx.lineWidth = 1;
    for (var yy = top + 4; yy < bottom; yy += 4) {
      ctx.beginPath(); ctx.moveTo(x - w * 0.5, yy); ctx.lineTo(x + w * 0.5, yy); ctx.stroke();
    }
    ctx.strokeStyle = "rgba(150,170,190,0.4)";
    for (var xx = x - w * 0.5 + 2; xx < x + w * 0.5; xx += 4) {
      ctx.beginPath(); ctx.moveTo(xx, top); ctx.lineTo(xx, bottom); ctx.stroke();
    }

    // 白色网带
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - w * 1.1, top - 6, w * 2.2, 8);
    ctx.strokeStyle = "rgba(90,100,112,0.5)"; ctx.lineWidth = 1;
    ctx.strokeRect(x - w * 1.1, top - 6, w * 2.2, 8);
    ctx.fillStyle = "rgba(47,127,209,0.9)";
    ctx.fillRect(x - w * 0.8, top - 5, w * 1.6, 2);

    // 网柱
    ctx.fillStyle = "#8f979f";
    ctx.fillRect(x - w * 1.6, top - 5, 4, bottom - top + 5);
    ctx.fillRect(x + w * 1.3, top - 5, 4, bottom - top + 5);
  }

  /* ---------------- 火柴人 ---------------- */
  function drawStick(ctx, x, footY, L, p) {
    var h = L.bodyH, skin = p.skin;
    var lw = Math.max(3, h * 0.07);
    var dir = p.dir;

    // 影子
    ctx.fillStyle = "rgba(0,0,0,0.16)";
    ctx.beginPath();
    ctx.ellipse(x, L.floorY + (L.H - L.floorY) * 0.1, h * 0.15, h * 0.03, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.strokeStyle = "#141414";
    ctx.fillStyle = "#141414";
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    var hipY = footY - h * 0.42;
    var shoulderY = footY - h * 0.76;
    var headY = footY - h * 0.89;
    var headR = h * 0.1;

    // 腿
    var stride = Math.sin(Date.now() / 150 + x * 0.05) * h * 0.05;
    ctx.beginPath();
    ctx.moveTo(x, hipY); ctx.lineTo(x - h * 0.1, footY);
    ctx.moveTo(x, hipY); ctx.lineTo(x + h * 0.11, footY - stride);
    ctx.stroke();

    // 躯干
    ctx.beginPath(); ctx.moveTo(x, hipY); ctx.lineTo(x, shoulderY); ctx.stroke();

    // 非持拍手
    ctx.beginPath();
    ctx.moveTo(x, shoulderY + h * 0.02);
    ctx.lineTo(x - dir * h * 0.15, shoulderY + h * 0.15);
    ctx.stroke();

    // 持拍手 + 拍
    var sw = p.swing > 0 ? (1 - p.swing / 0.18) : 0;
    var ang = -1.0 + sw * 2.0;
    var ax = x + dir * Math.cos(ang) * h * 0.16;
    var ay = shoulderY + Math.sin(ang) * h * 0.16;
    ctx.beginPath();
    ctx.moveTo(x, shoulderY + h * 0.02);
    ctx.lineTo(ax, ay);
    ctx.stroke();

    var rx = ax + dir * Math.cos(ang - 0.3) * h * 0.2;
    var ry = ay + Math.sin(ang - 0.3) * h * 0.2;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(rx, ry); ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(rx + dir * h * 0.06, ry - h * 0.05, h * 0.07, h * 0.05, ang - 0.3, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(2, lw * 0.55);
    ctx.stroke();

    // 头
    ctx.lineWidth = lw;
    ctx.fillStyle = "#141414";
    ctx.beginPath(); ctx.arc(x, headY, headR, 0, Math.PI * 2); ctx.fill();

    // 七款造型
    if (skin === 1) {
      ctx.fillStyle = "#d8342f";
      ctx.beginPath();
      ctx.arc(x, headY - headR * 0.2, headR * 0.98, Math.PI * 1.02, Math.PI * 2.02);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - dir * headR, headY - headR * 0.15);
      ctx.lineTo(x - dir * headR * 2.0, headY + headR * 0.5);
      ctx.lineTo(x - dir * headR * 0.85, headY + headR * 0.1);
      ctx.fill();
    } else if (skin === 2) {
      ctx.fillStyle = "#151515";
      ctx.beginPath();
      ctx.ellipse(x, headY - headR * 0.7, headR * 1.35, headR * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(x - headR * 0.7, headY - headR * 1.5, headR * 1.4, headR * 0.45);
      ctx.fillStyle = "#f2f2f2";
      ctx.fillRect(x - headR * 0.22, headY - headR * 1.32, headR * 0.44, headR * 0.26);
    } else if (skin === 3) {
      ctx.fillStyle = "#151515";
      ctx.fillRect(x - headR * 1.2, headY - headR * 0.9, headR * 2.4, headR * 0.26);
      ctx.fillRect(x - headR * 0.68, headY - headR * 2.0, headR * 1.36, headR * 1.15);
    } else if (skin === 4) {
      ctx.fillStyle = "#c9d4e0";
      ctx.fillRect(x - headR * 1.02, headY - headR * 0.92, headR * 2.04, headR * 1.45);
      ctx.fillStyle = "#39d5ff";
      ctx.fillRect(x - headR * 0.68, headY - headR * 0.32, headR * 0.42, headR * 0.26);
      ctx.fillRect(x + headR * 0.26, headY - headR * 0.32, headR * 0.42, headR * 0.26);
      ctx.strokeStyle = "#c9d4e0"; ctx.lineWidth = Math.max(2, lw * 0.7);
      ctx.beginPath(); ctx.moveTo(x, headY - headR * 0.9); ctx.lineTo(x, headY - headR * 1.7); ctx.stroke();
      ctx.fillStyle = "#ff5a6a";
      ctx.beginPath(); ctx.arc(x, headY - headR * 1.8, headR * 0.2, 0, Math.PI * 2); ctx.fill();
    } else if (skin === 5) {
      ctx.fillStyle = "#c2263b";
      ctx.beginPath();
      ctx.moveTo(x - headR * 0.8, headY - headR * 0.5);
      ctx.lineTo(x - headR * 1.45, headY - headR * 1.85);
      ctx.lineTo(x - headR * 0.1, headY - headR * 0.9);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x + headR * 0.8, headY - headR * 0.5);
      ctx.lineTo(x + headR * 1.45, headY - headR * 1.85);
      ctx.lineTo(x + headR * 0.1, headY - headR * 0.9);
      ctx.closePath(); ctx.fill();
    } else if (skin === 6) {
      ctx.fillStyle = "#b9c4d0";
      ctx.fillRect(x - headR * 1.25, headY - headR * 0.95, headR * 2.5, headR * 1.7);
      ctx.fillStyle = "#8f9cab";
      ctx.fillRect(x - headR * 1.25, headY - headR * 0.12, headR * 2.5, headR * 0.2);
      ctx.fillStyle = "#d8a05a";
      ctx.fillRect(x - headR * 0.5, headY - headR * 1.45, headR, headR * 0.55);
    }
    ctx.restore();
  }

  function drawShuttle(ctx, sh, L, smashT) {
    if (smashT > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, smashT * 2.4);
      var gg = ctx.createRadialGradient(sh.x, sh.y, 1, sh.x, sh.y, L.courtH * 0.09);
      gg.addColorStop(0, "rgba(255,240,170,0.95)");
      gg.addColorStop(0.5, "rgba(255,160,60,0.45)");
      gg.addColorStop(1, "rgba(255,120,30,0)");
      ctx.fillStyle = gg;
      ctx.beginPath(); ctx.arc(sh.x, sh.y, L.courtH * 0.09, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    sh.trail.forEach(function (p, i) {
      var a = i / sh.trail.length;
      ctx.fillStyle = "rgba(255,214,90," + (a * 0.5).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1, L.courtH * 0.007 * a), 0, Math.PI * 2);
      ctx.fill();
    });

    var r = Math.max(4, L.courtH * 0.026);
    var ang = Math.atan2(sh.vy, sh.vx || 0.001);

    ctx.save();
    ctx.translate(sh.x, sh.y);
    ctx.rotate(ang + Math.PI / 2);
    ctx.fillStyle = "rgba(252,252,252,0.95)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-r * 1.45, -r * 1.6);
    ctx.lineTo(0, -r * 2.5);
    ctx.lineTo(r * 1.45, -r * 1.6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(150,160,175,0.85)"; ctx.lineWidth = 1; ctx.stroke();

    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#9aa4b2"; ctx.stroke();
    ctx.restore();
  }

  /* 顶部黑色比分牌 + 红色像素数字（对齐原版记分牌） */
  function drawScore(ctx, L, s) {
    var cx = L.netX;
    var pw = Math.max(120, Math.round(L.courtW * 0.30));
    var ph = Math.max(34, Math.round(L.courtH * 0.115));
    var px = cx - pw / 2, py = L.top + L.courtH * 0.015;

    ctx.save();
    // 牌面：黑色 + 深灰内框 + 轻微斜面
    ctx.fillStyle = "rgba(12,12,14,0.92)";
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = "rgba(70,70,74,0.9)"; ctx.lineWidth = 2;
    ctx.strokeRect(px + 3, py + 3, pw - 6, ph - 6);
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fillRect(px + 3, py + 3, pw - 6, 3);

    var fs = Math.round(ph * 0.72);
    ctx.font = "900 " + fs + "px 'Courier New', ui-monospace, monospace";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    var txt = s.pScore + " - " + s.aScore;
    ctx.fillStyle = "#e8342a";
    ctx.shadowColor = "rgba(232,52,42,0.75)"; ctx.shadowBlur = 8;
    ctx.fillText(txt, cx, py + ph * 0.52);
    ctx.shadowBlur = 0;

    // 左右选手名
    ctx.font = "700 " + Math.round(ph * 0.30) + "px 'Courier New', monospace";
    ctx.fillStyle = "rgba(238,238,240,0.85)";
    ctx.textAlign = "right";
    ctx.fillText("YOU", px - 10, py + ph * 0.55);
    ctx.textAlign = "left";
    ctx.fillText(s.mode === "2p" ? "P2" : "CPU", px + pw + 10, py + ph * 0.55);
    ctx.restore();
  }

  /* 开局 Round 提示 */
  function drawRound(ctx, L, s, W) {
    if (!s.roundT || s.roundT <= 0) return;
    var a = Math.min(1, s.roundT / 0.35);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    var fs = Math.round(L.courtH * 0.115);
    ctx.font = "900 " + fs + "px 'Courier New', ui-monospace, monospace";
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "rgba(24,26,30,0.55)"; ctx.lineWidth = Math.max(2, fs * 0.10);
    var y = L.floorY - L.courtH * 0.52;
    ctx.strokeText("Round 1", W / 2, y);
    ctx.fillText("Round 1", W / 2, y);

    ctx.font = "700 " + Math.round(fs * 0.30) + "px 'Courier New', monospace";
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.fillText("YOU   vs   " + (s.mode === "2p" ? "P2" : "CPU"), W / 2, y + fs * 1.05);
    ctx.restore();
  }

  /* 简易火柴人头像 SVG */
  function stickSvg(hat) {
    return '<svg viewBox="0 0 46 62" fill="none" stroke="#17181a" stroke-width="2.4" stroke-linecap="round">' +
      '<circle cx="23" cy="14" r="8" fill="#fff"/>' +
      '<path d="M23 22 L23 44 M23 28 L11 40 M23 28 L35 40 M23 44 L14 58 M23 44 L32 58"/>' +
      '<path d="M13 12 a10 10 0 0 1 20 0 z" fill="' + hat + '" stroke="none"/>' +
      '<path d="M31 26 L42 12" stroke="#8b8f94" stroke-width="2"/>' +
      "</svg>";
  }

  /* ---------------- 行为 ---------------- */
  function doServe(eng, L) {
    var s = eng.state;
    var dir = s.serveSide === "p1" ? 1 : -1;
    s.shuttle.vx = L.courtW * 0.6 * dir;
    s.shuttle.vy = -L.courtH * 0.95;
    s.shuttle.trail = [];
    s.phase = "rally";
    App.sfx.coin();
  }

  function hit(eng, L, p, dir) {
    var s = eng.state;
    var airborne = p.py > L.bodyH * 0.18;
    var nearNet = Math.abs(p.x - L.netX) < L.courtW * 0.2;
    // 网前跳起击球 = 扣杀：球速 +50%，弧度更平，带拖尾
    var smash = airborne && nearNet;
    var speedMul = smash ? 1.5 : (airborne ? 1.08 : 0.86);
    s.shuttle.vx = L.courtW * 0.62 * speedMul * dir;
    s.shuttle.vy = -L.courtH * (smash ? 0.42 : airborne ? 0.9 : 0.78);
    s.shuttle.y = Math.min(s.shuttle.y, L.floorY - L.bodyH * 0.62);
    s.shuttle.trail.length = 0;
    s.smashT = smash ? 0.35 : 0;
    if (smash) {
      s.msg = "扣杀！";
      s.flashMsg = 0.7;
      App.sfx.coin();
    } else App.sfx.hit();

    if (eng.fx) {
      eng.fx.burst(s.shuttle.x, s.shuttle.y, {
        color: smash ? "#ffd166" : "#e6eef8",
        count: smash ? 18 : 8,
        speed: smash ? 300 : 150,
        gravity: 420, size: 2.8, life: 0.45
      });
      if (smash) {
        eng.fx.shake(9);
        eng.fx.hitstop(0.05);
        eng.fx.text(s.shuttle.x, s.shuttle.y - L.courtH * 0.08, "扣杀！", {
          color: "#ffd166", font: "900 26px 'Courier New', monospace", life: 0.8
        });
      }
    }
  }

  function onLand(eng, winner) {
    var s = eng.state;
    var every = App.state.grade === "g7" ? 3 : App.state.grade === "g8" ? 2 : 1;
    var total = s.pScore + s.aScore + 1;
    if (s.askPending) return;
    if (total % every !== 0) { award(eng, winner, true); return; }
    s.askPending = true;
    eng.ask({ layer: eng.layer }, function (right) {
      s.askPending = false;
      award(eng, winner, right);
    });
  }

  function award(eng, winner, right) {
    var s = eng.state;
    if (right) {
      if (winner === "p1") s.pScore++; else s.aScore++;
      s.msg = winner === "p1" ? "得分！" : (s.mode === "2p" ? "P2 得分" : "对手得分");
      s.flashMsg = 1.1;
      App.sfx.correct();
    } else {
      s.msg = "答错 · 本次得分无效";
      s.flashMsg = 1.1;
      App.sfx.wrong();
    }
    if (eng.fx) {
      eng.fx.text(eng.W / 2, eng.H * 0.30, s.msg, {
        color: right ? "#ffe08a" : "#ffb3ab",
        font: "900 24px 'Courier New', monospace", life: 1.1
      });
      if (right) {
        eng.fx.ring(eng.W / 2, eng.H * 0.52, { color: "rgba(255,209,102,0.85)", r0: 20, r1: Math.min(eng.W, eng.H) * 0.4, width: 4 });
      } else {
        eng.fx.shake(5);
      }
    }
    if (s.pScore >= 21 && s.pScore - s.aScore >= 2) return endMatch(eng, true);
    if (s.aScore >= 21 && s.aScore - s.pScore >= 2) return endMatch(eng, false);

    s.phase = "serve";
    s.serveSide = winner;
    s.shuttle.trail = [];
    s.shuttle.vx = 0; s.shuttle.vy = 0;
  }

  function confettiHtml() {
    var out = [];
    for (var i = 0; i < 26; i++) {
      var colors = ["#ff5f6d", "#ffd166", "#39d5ff", "#7bde60", "#c792ea"];
      var left = (i * 3.85) % 100, delay = (i % 9) * 0.12, dur = 1.4 + (i % 5) * 0.22;
      out.push('<i style="left:' + left + "%;background:" + colors[i % 5] + ";animation-delay:" + delay + "s;animation-duration:" + dur + 's"></i>');
    }
    return out.join("");
  }

  function endMatch(eng, win) {
    var s = eng.state;
    s.running = false; s.over = true;
    var best = App.state.best[App.state.grade] || 0;
    if (s.pScore > best) { App.state.best[App.state.grade] = s.pScore; App.saveBest(); }
    eng.showOverlay(win ? "YOU WIN" : "YOU LOSE",
      '<div class="big-score">' + s.pScore + " : " + s.aScore + "</div>" +
      '<ul class="stat-list"><li><span>本局比分</span><b>' + s.pScore + " : " + s.aScore + "</b></li>" +
      "<li><span>最好成绩</span><b>" + Math.max(best, s.pScore) + " 分</b></li></ul>" +
      (win ? '<div class="confetti">' + confettiHtml() + "</div>" : ""));
  }

  /* ---------------- 菜单 ---------------- */
  function showStart(eng) {
    var s = eng.state;
    var skins = SKINS.map(function (n, i) {
      return '<button class="mini-skin" data-skin="' + i + '" type="button">' + n + "</button>";
    }).join("");
    eng.customOverlay(
      '<div class="overlay-card"><h2>羽球对决</h2>' +
      "<p>21 分制，领先 2 分获胜</p>" +
      '<div class="btn-row"><button class="btn primary" data-btn="ai" type="button">单人 · 对战 AI</button>' +
      '<button class="btn" data-btn="2p" type="button">双人 · 同屏</button></div>' +
      '<p class="mini-label">1P 造型</p><div class="skin-row">' + skins + "</div></div>",
      {
        ai: function () { startMatch(eng, "ai"); },
        "2p": function () { startMatch(eng, "2p"); }
      });

    eng.overlay.querySelectorAll("[data-skin]").forEach(function (b) {
      b.addEventListener("click", function () {
        s.p1.skin = Number(b.dataset.skin);
        eng.overlay.querySelectorAll("[data-skin]").forEach(function (x) {
          x.classList.toggle("active", x === b);
        });
      });
    });
    var first = eng.overlay.querySelector('[data-skin="0"]');
    if (first) first.classList.add("active");
  }

  function startMatch(eng, mode) {
    var s = eng.state;
    var L = court(eng.W, eng.H);
    s.mode = mode;
    s.paused = false;
    s.phase = "serve";
    s.serveSide = "p1";
    s.pScore = 0; s.aScore = 0;
    s.hitBuf = 0; s.hitBuf2 = 0; s.jumpBuf = 0;
    s.goalText = "0 / 21"; s.goalPct = 0;
    s.msg = "发球！";
    s.flashMsg = 1;
    s.roundT = 1.8;
    s.p1.skin = (App.state.badChar || 0) % 7;
    s.p1.x = L.netX - L.courtW * 0.2;
    s.p2.x = L.netX + L.courtW * 0.2;
    s.p1.py = 0; s.p2.py = 0; s.p1.vy = 0; s.p2.vy = 0;
    s.shuttle = { x: s.p1.x, y: L.floorY - L.bodyH, vx: 0, vy: 0, trail: [], spin: 0 };
    if (eng.p2pad) eng.p2pad.hidden = mode !== "2p";
    eng.shell.classList.toggle("mode-2p", mode === "2p");
    eng.hideOverlay();
  }

  function pauseGame(eng) {
    var s = eng.state;
    s.paused = true;
    eng.customOverlay(
      '<div class="overlay-card"><h2>已暂停</h2>' +
      "<p>比分 " + s.pScore + " : " + s.aScore + "</p>" +
      '<div class="btn-row"><button class="btn" data-btn="home" type="button">返回主页</button>' +
      '<button class="btn primary" data-btn="resume" type="button">继续</button></div>' +
      '<div class="btn-row"><button class="btn" data-btn="restart" type="button">重新开始</button></div></div>',
      {
        home: function () { App.backToHub(); },
        resume: function () { s.paused = false; eng.hideOverlay(); },
        restart: function () { s.paused = false; eng.restart(); }
      });
  }
})();
