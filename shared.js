/* ============================================================
 * 公共层：全局状态 / 年级词库 / 英语问答层 / 音效 / 路由
 * ============================================================ */
(function () {
  "use strict";

  var STORE_KEY = "english-lab-v1";

  var App = {
    state: { grade: "g7", score: 0, best: { g7: 0, g8: 0, g9: 0 }, muted: false },
    pool: [],          // 当前年级抽题池
    poolIdx: 0,
    askLock: false,     // 答题缓冲锁
    audioCtx: null
  };

  /* ---------- 本地存档：最佳成绩 / 静音 / 上次年级 / 角色 / 通关进度 ---------- */
  App.loadBest = function () {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var s = JSON.parse(raw);
      if (!s) return;
      if (s.best) App.state.best = s.best;
      if (typeof s.muted === "boolean") App.state.muted = s.muted;
      if (s.grade === "g7" || s.grade === "g8" || s.grade === "g9") App.state.grade = s.grade;
      if (s.badMode === "ai" || s.badMode === "2p") App.state.badMode = s.badMode;
      ["runnerSkin", "iceColor", "badChar", "iceCleared", "iceLevel"].forEach(function (k) {
        if (typeof s[k] === "number" && isFinite(s[k])) App.state[k] = s[k];
      });
    } catch (e) { /* 忽略本地读取异常 */ }
  };
  App.saveBest = function () {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(App.state)); } catch (e) {}
  };

  /* ---------- 年级标签 ---------- */
  App.gradeLabel = function (g) {
    return g === "g7" ? "七年级 · 简单" : g === "g8" ? "八年级 · 中等" : "九年级 · 困难";
  };

  /* ---------- 初始化抽题池：打乱当前年级单词 ---------- */
  App.resetPool = function () {
    var list = (window.VOCAB && window.VOCAB[App.state.grade]) || [];
    App.pool = list.slice();
    for (var i = App.pool.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = App.pool[i]; App.pool[i] = App.pool[j]; App.pool[j] = t;
    }
    App.poolIdx = 0;
  };

  App.nextItem = function () {
    if (App.poolIdx >= App.pool.length) App.resetPool();
    return App.pool[App.poolIdx++];
  };

  /* ---------- 音效（WebAudio，首次手势后启动） ---------- */
  function ensureCtx() {
    if (!App.audioCtx) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) App.audioCtx = new Ctx();
    }
    if (App.audioCtx && App.audioCtx.state === "suspended") App.audioCtx.resume();
    return App.audioCtx;
  }
  function beep(freq, dur, type, vol) {
    if (App.state.muted) return;
    var ctx = ensureCtx(); if (!ctx) return;
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || "sine"; o.frequency.value = freq;
    g.gain.value = vol || 0.12;
    o.connect(g); g.connect(ctx.destination);
    o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.stop(ctx.currentTime + dur);
  }
  App.sfx = {
    click: function () { beep(660, 0.08, "triangle", 0.08); },
    correct: function () { beep(523, 0.12, "sine", 0.12); setTimeout(function(){ beep(784, 0.16, "sine", 0.12); }, 90); },
    wrong: function () { beep(196, 0.22, "sawtooth", 0.1); },
    hit: function () { beep(140, 0.18, "square", 0.1); },
    coin: function () { beep(880, 0.07, "triangle", 0.1); setTimeout(function(){ beep(1175, 0.1, "triangle", 0.1); }, 70); }
  };

  /* ---------- 统一反馈特效层 ----------
   * 三款游戏共用一套对象池：粒子 / 飘字 / 光环 / 屏震 / 命中顿帧。
   * 每帧零分配（对象复用），并受“减少动态效果”偏好约束。
   */
  var REDUCED_MOTION = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  App.createFx = function () {
    var MAXP = 140, MAXT = 12, MAXR = 10;
    var pool = [], texts = [], rings = [];
    var i;

    for (i = 0; i < MAXP; i++) {
      pool.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, g: 0, life: 0, max: 1, size: 2, color: "#fff", keep: false });
    }
    for (i = 0; i < MAXT; i++) {
      texts.push({ on: false, x: 0, y: 0, vy: -46, life: 0, max: 1, str: "", color: "#fff", font: "700 16px sans-serif" });
    }
    for (i = 0; i < MAXR; i++) {
      rings.push({ on: false, x: 0, y: 0, r: 0, r1: 40, life: 0, max: 1, color: "#fff", width: 3 });
    }

    function take(list, max) {
      // 环形游标：满了就覆盖最老的一个，保证对象数量恒定、零增长
      var cur = list.cursor || 0;
      for (var k = 0; k < max; k++) {
        var idx = (cur + k) % max;
        if (!list[idx].on) { list.cursor = (idx + 1) % max; return list[idx]; }
      }
      list.cursor = (cur + 1) % max;
      return list[cur];
    }

    var fx = {
      dx: 0, dy: 0, freeze: 0, shakeAmt: 0,

      burst: function (x, y, opt) {
        opt = opt || {};
        var n = opt.count || 10;
        if (REDUCED_MOTION) n = Math.max(2, Math.round(n * 0.3));
        var speed = opt.speed || 120, spread = opt.spread == null ? Math.PI * 2 : opt.spread;
        var base = opt.angle == null ? 0 : opt.angle;
        for (var k = 0; k < n; k++) {
          var p = take(pool, MAXP);
          var a = base + (spread === Math.PI * 2 ? Math.random() * spread : (Math.random() - 0.5) * spread);
          var sp = speed * (0.45 + Math.random() * 0.75);
          p.on = true;
          p.x = x; p.y = y;
          p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
          p.g = opt.gravity == null ? 260 : opt.gravity;
          p.max = p.life = (opt.life || 0.5) * (0.75 + Math.random() * 0.5);
          p.size = (opt.size || 3) * (0.7 + Math.random() * 0.7);
          p.color = opt.color || "#ffe3ab";
          p.keep = !!opt.keep;
        }
      },

      text: function (x, y, str, opt) {
        opt = opt || {};
        var t = take(texts, MAXT);
        t.on = true; t.x = x; t.y = y; t.str = str;
        t.color = opt.color || "#ffe3ab";
        t.font = opt.font || "800 18px -apple-system, 'Segoe UI', sans-serif";
        t.vy = opt.rise == null ? -46 : -opt.rise;
        t.max = t.life = opt.life || 0.85;
      },

      ring: function (x, y, opt) {
        opt = opt || {};
        var r = take(rings, MAXR);
        r.on = true; r.x = x; r.y = y;
        r.r = opt.r0 == null ? 6 : opt.r0;
        r.r1 = opt.r1 == null ? 46 : opt.r1;
        r.color = opt.color || "#9fe8ff";
        r.width = opt.width || 3;
        r.max = r.life = opt.life || 0.42;
      },

      shake: function (amount) {
        if (REDUCED_MOTION) return;
        fx.shakeAmt = Math.max(fx.shakeAmt, amount);
      },

      hitstop: function (sec) {
        if (REDUCED_MOTION) return;
        fx.freeze = Math.max(fx.freeze, sec);
      },

      // 返回经过顿帧缩放后的 dt，供引擎推进游戏逻辑
      update: function (dt) {
        var scaled = dt;
        if (fx.freeze > 0) { fx.freeze -= dt; scaled = dt * 0.2; }
        var k;
        for (k = 0; k < MAXP; k++) {
          var p = pool[k];
          if (!p.on) continue;
          p.life -= dt;
          if (p.life <= 0) { p.on = false; continue; }
          p.vy += p.g * dt;
          p.x += p.vx * dt; p.y += p.vy * dt;
        }
        for (k = 0; k < MAXT; k++) {
          var t = texts[k];
          if (!t.on) continue;
          t.life -= dt;
          if (t.life <= 0) { t.on = false; continue; }
          t.y += t.vy * dt;
          t.vy *= 0.94;
        }
        for (k = 0; k < MAXR; k++) {
          var r = rings[k];
          if (!r.on) continue;
          r.life -= dt;
          if (r.life <= 0) { r.on = false; continue; }
          r.r += (r.r1 - r.r) * Math.min(1, dt * 9);
        }
        if (fx.shakeAmt > 0.05) {
          fx.shakeAmt *= Math.pow(0.0016, dt);   // 约 0.25 秒衰减到 1/8
          fx.dx = (Math.random() * 2 - 1) * fx.shakeAmt;
          fx.dy = (Math.random() * 2 - 1) * fx.shakeAmt;
        } else {
          fx.shakeAmt = 0; fx.dx = 0; fx.dy = 0;
        }
        return scaled;
      },

      draw: function (ctx) {
        var k, a;
        ctx.save();
        // 光环
        for (k = 0; k < MAXR; k++) {
          var r = rings[k];
          if (!r.on) continue;
          a = r.life / r.max;
          ctx.globalAlpha = a * 0.8;
          ctx.strokeStyle = r.color;
          ctx.lineWidth = r.width;
          ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
        }
        // 粒子
        for (k = 0; k < MAXP; k++) {
          var p = pool[k];
          if (!p.on) continue;
          a = p.keep ? 1 : p.life / p.max;
          ctx.globalAlpha = a < 0 ? 0 : a;
          ctx.fillStyle = p.color;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
        }
        // 飘字
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (k = 0; k < MAXT; k++) {
          var t = texts[k];
          if (!t.on) continue;
          a = Math.min(1, t.life / t.max * 1.6);
          ctx.globalAlpha = a;
          ctx.font = t.font;
          ctx.lineWidth = 4;
          ctx.strokeStyle = "rgba(0,0,0,0.45)";
          ctx.strokeText(t.str, t.x, t.y);
          ctx.fillStyle = t.color;
          ctx.fillText(t.str, t.x, t.y);
        }
        ctx.restore();
      },

      clear: function () {
        for (var k = 0; k < MAXP; k++) pool[k].on = false;
        for (var m = 0; m < MAXT; m++) texts[m].on = false;
        for (var n = 0; n < MAXR; n++) rings[n].on = false;
        fx.shakeAmt = 0; fx.freeze = 0; fx.dx = 0; fx.dy = 0;
      }
    };

    return fx;
  };

  /* ---------- 英语问答层 ----------
   * 题型交替：
   *  A 给出英文词，选中文释义（g7 优先）
   *  B 给出中文释义，选英文单词（g8/g9 优先）
   * 选项不预先高亮；点选后短时反馈，再进入缓冲。
   * 回调 cb(flag:boolean) 表示答对与否。
   */
  App.ask = function (opts, cb) {
    var layer = opts.layer;
    if (!layer || App.askLock) { cb && cb(false); return; }
    App.askLock = true;

    var item = opts.item || App.nextItem();
    var mode = opts.mode;
    if (!mode) {
      mode = App.state.grade === "g7" ? (Math.random() < 0.6 ? "A" : "B") : (Math.random() < 0.6 ? "B" : "A");
    }

    // 取两个干扰项（同年级不同词）
    var distract = [];
    var others = (window.VOCAB[App.state.grade] || []).filter(function (x) { return x.w !== item.w; });
    for (var k = 0; k < others.length && distract.length < 2; k++) {
      var cand = others[Math.floor(Math.random() * others.length)];
      if (distract.indexOf(cand) < 0) distract.push(cand);
    }
    var options = [item].concat(distract);
    options.sort(function () { return Math.random() - 0.5; });

    // 渲染
    layer.innerHTML = "";
    var card = document.createElement("div");
    card.className = "prompt-card";

    var qText = document.createElement("div");
    qText.className = "prompt-q";
    if (mode === "A") {
      qText.innerHTML = '<span class="prompt-word">' + item.w + "</span><span class='prompt-ph'>" + item.ph + "</span><span class='prompt-pos'>" + item.pos + "</span><span class='prompt-ask'>选出正确释义</span>";
    } else {
      qText.innerHTML = '<span class="prompt-ask">选出对应单词</span><span class="prompt-cn">' + item.cn + "</span>";
    }
    card.appendChild(qText);

    var btnBox = document.createElement("div");
    btnBox.className = "prompt-opts";

    var answered = false;
    options.forEach(function (opt) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "prompt-btn";
      b.textContent = mode === "A" ? opt.cn : opt.w;
      b.addEventListener("click", function () {
        if (answered) return;
        answered = true;
        var right = opt.w === item.w;
        b.classList.add(right ? "is-right" : "is-wrong");
        if (right) App.sfx.correct(); else App.sfx.wrong();
        // 其他按钮置灰
        Array.prototype.forEach.call(btnBox.children, function (x) {
          if (x !== b) x.classList.add("is-dim");
        });
        // 缓冲后关闭并回调
        setTimeout(function () {
          layer.innerHTML = "";
          App.askLock = false;
          cb && cb(right);
        }, 1100);
      });
      btnBox.appendChild(b);
    });
    card.appendChild(btnBox);
    layer.appendChild(card);
  };

  /* ---------- 路由 ---------- */
  App.showScreen = function (id) {
    var screens = document.querySelectorAll(".screen");
    screens.forEach(function (s) { s.classList.toggle("active", s.id === id); });
  };

  App.openGame = function (id) {
    App.showScreen("game-" + id);
    if (window.Games && typeof window.Games.mount === "function") window.Games.mount(id);
  };

  App.backToHub = function () {
    if (window.Games && typeof window.Games.unmount === "function") window.Games.unmount();
    App.showScreen("screen-hub");
  };

  /* ---------- 初始化 ---------- */
  App.loadBest();
  App.resetPool();

  window.App = App;
})();
