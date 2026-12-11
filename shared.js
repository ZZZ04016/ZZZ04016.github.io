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
