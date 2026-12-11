/* ============================================================
 * 三款游戏引擎注册：runner 神庙狂奔 / badminton 羽球对决 / ice 冰淇淋大作战
 * 公共基类负责：画布尺寸、输入绑定、HUD、答题浮层、结算浮层、生命周期
 * ============================================================ */
(function () {
  "use strict";

  var ENGINES = {};

  /* ---------------- 基类 ---------------- */
  function makeEngine(id, hooks) {
    var shell = document.querySelector('.game-shell[data-engine="' + id + '"]');
    var canvas = shell.querySelector('canvas[data-canvas="' + id + '"]');
    var layer = shell.querySelector("#prompt-layer");
    var overlay = shell.querySelector('[data-overlay="' + id + '"]');
    var binds = {};
    shell.querySelectorAll("[data-bind]").forEach(function (el) { binds[el.dataset.bind] = el; });

    var eng = {
      id: id, shell: shell, canvas: canvas, layer: layer, overlay: overlay, binds: binds,
      p2pad: shell.querySelector('[data-pad="p2"]'),
      state: { score: 0, lives: 3, running: false, over: false, paused: false, goalText: "—", goalPct: 0 },
      fx: App.createFx ? App.createFx() : null,
      bg: null,                 // 静态背景离屏缓存（resize 时重建）
      W: 0, H: 0, dpr: 1,
      raf: 0, last: 0,
      keys: {},
      edge: {},
      input: { left: false, right: false, jump: false, hit: false, down: false },
      onAttach: hooks.onAttach, onStep: hooks.onStep, onDraw: hooks.onDraw, onReset: hooks.onReset, onDetach: hooks.onDetach,
      onAction: hooks.onAction,
      listeners: []
    };

    /* 静态背景：按当前尺寸离屏烘焙一次，逐帧只贴一张位图 */
    eng.bakeBg = function (draw) {
      var dpr = eng.dpr, W = eng.W, H = eng.H;
      if (!W || !H) return null;
      try {
        var cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(W * dpr));
        cv.height = Math.max(1, Math.round(H * dpr));
        var bx = cv.getContext("2d");
        bx.setTransform(dpr, 0, 0, dpr, 0, 0);
        draw(bx, W, H);
        eng.bg = cv;
        return cv;
      } catch (e) { eng.bg = null; return null; }
    };
    eng.drawBg = function (ctx) {
      if (!eng.bg) return false;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(eng.bg, 0, 0);
      ctx.restore();
      return true;
    };

    eng.resize = function () {
      var rect = canvas.getBoundingClientRect();
      eng.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * eng.dpr));
      canvas.height = Math.max(1, Math.round(rect.height * eng.dpr));
      eng.W = rect.width; eng.H = rect.height;
      eng.bg = null;                       // 尺寸变化后旧缓存作废
      var ctx = canvas.getContext("2d");
      ctx.setTransform(eng.dpr, 0, 0, eng.dpr, 0, 0);
    };

    /* HUD 只写变化的值，避免每帧触发 DOM 重排 */
    var hudCache = { score: null, lives: null, grade: null, goal: null, pct: null };
    eng.updateHud = function () {
      var s = eng.state;
      var score = Math.floor(s.score);
      var lives = "♥".repeat(Math.max(0, s.lives));
      var grade = App.gradeLabel(App.state.grade);
      var goal = s.goalText == null ? "—" : String(s.goalText);
      var pct = Math.round(Math.max(0, Math.min(1, s.goalPct || 0)) * 100) + "%";
      if (binds.score && hudCache.score !== score) { binds.score.textContent = score; hudCache.score = score; }
      if (binds.lives && hudCache.lives !== lives) { binds.lives.textContent = lives; hudCache.lives = lives; }
      if (binds.grade && hudCache.grade !== grade) { binds.grade.textContent = grade; hudCache.grade = grade; }
      if (binds.goal && hudCache.goal !== goal) { binds.goal.textContent = goal; hudCache.goal = goal; }
      if (binds.goalbar && hudCache.pct !== pct) { binds.goalbar.style.width = pct; hudCache.pct = pct; }
    };

    eng.customOverlay = function (html, handlers) {
      overlay.hidden = false;
      overlay.innerHTML = html;
      overlay.querySelectorAll("[data-btn]").forEach(function (b) {
        b.addEventListener("click", function () {
          var k = b.dataset.btn;
          if (handlers && handlers[k]) handlers[k]();
        });
      });
    };

    eng.ask = function (opts, cb) {
      var s = eng.state;
      var was = s.paused;
      s.paused = true; // 答题期间冻结游戏，关闭后恢复原暂停态
      App.ask(opts, function (right) {
        s.paused = was;
        if (cb) cb(right);
      });
    };

    eng.showOverlay = function (title, html) {
      overlay.hidden = false;
      overlay.innerHTML =
        '<div class="overlay-card"><h2>' + title + "</h2>" + html +
        '<div class="btn-row"><button class="btn" data-ov="back" type="button">返回首页</button>' +
        '<button class="btn primary" data-ov="retry" type="button">再来一局</button></div></div>';
      overlay.querySelector('[data-ov="back"]').addEventListener("click", function () { App.backToHub(); });
      overlay.querySelector('[data-ov="retry"]').addEventListener("click", function () { eng.restart(); });
    };

    eng.hideOverlay = function () { overlay.hidden = true; overlay.innerHTML = ""; };

    /* ---------- 游戏内原生菜单（每款游戏各自视觉语言） ---------- */
    eng.menus = function () { return Array.prototype.slice.call(shell.querySelectorAll(".game-menu")); };
    eng.showMenu = function (name) {
      eng.state.paused = true;
      var list = eng.menus();
      var target = null;
      list.forEach(function (m) {
        var hit = name ? m.dataset.panel === name : !m.dataset.panel;
        m.hidden = !hit;
        if (hit) target = m;
      });
      if (!target && list.length) { target = list[0]; target.hidden = false; }
      if (target && hooks.onMenuShow) hooks.onMenuShow(eng, target, name);
      return target;
    };
    eng.hideMenus = function () { eng.menus().forEach(function (m) { m.hidden = true; }); };
    eng.startPlay = function () {
      eng.hideMenus();
      eng.hideOverlay();
      if (hooks.onPlay) hooks.onPlay(eng); else eng.restart();
      // 首次真正开始游玩时才弹操作指引，避免盖住主菜单
      var key = "english-lab-tut-" + id;
      var first = false;
      try { first = !localStorage.getItem(key); } catch (e) { first = false; }
      if (first) {
        try { localStorage.setItem(key, "1"); } catch (e) {}
        setTimeout(function () { eng.tutorial(true); }, 700);
      }
    };
    eng.menuAction = function (a, btn) {
      if (a === "back") { App.backToHub(); return; }
      if (a === "start") { eng.startPlay(); return; }
      if (a === "undo") { eng.showMenu(null); return; }
      if (hooks.onMenu) hooks.onMenu(eng, a, btn);
    };
    // 事件委托：关卡格等动态生成的按钮也能响应
    shell.addEventListener("click", function (e) {
      var b = e.target.closest("[data-menu]");
      if (!b || !shell.contains(b)) return;
      App.sfx.click();
      eng.menuAction(b.dataset.menu, b);
    });

    /* 操作说明：首次进入自动弹 4.5 秒，也可随时点 ? 查看 */
    var TUT = {
      runner: {
        title: "神庙狂奔 · 操作说明",
        rows: [["◀ ▶", "左右变道"], ["跳", "跳过火焰与陷坑"], ["铲", "钻过低矮横杆"], ["滑动", "在画面上上滑 / 下滑 / 左右滑同样生效"]]
      },
      badminton: {
        title: "羽球对决 · 操作说明",
        rows: [["◀ ▶", "左右移动"], ["跳", "起跳"], ["击", "挥拍击球"], ["扣杀", "网前跳起再击球，球速 +50%"]]
      },
      ice: {
        title: "冰淇淋大作战 · 操作说明",
        rows: [["◀ ▶", "左右移动"], ["▲ ▼", "上下移动"], ["吐冰", "正前方一格造冰砖 / 打碎冰砖"], ["目标", "吃光全部水果过关，别碰到小怪"]]
      }
    };

    eng.tutorial = function (autoHide) {
      var t = TUT[id];
      if (!t) return;
      var old = shell.querySelector(".tut-card");
      if (old) old.remove();
      var rows = t.rows.map(function (r) {
        return '<div class="tut-row"><span class="tut-key">' + r[0] + "</span><span>" + r[1] + "</span></div>";
      }).join("");
      var card = document.createElement("div");
      card.className = "tut-card";
      card.innerHTML = '<h3>' + t.title + "</h3>" + rows +
        '<div class="tut-tip">点任意处关闭 · 之后点右上角 ? 可再看</div>';
      shell.appendChild(card);
      requestAnimationFrame(function () { card.classList.add("show"); });
      var close = function () {
        card.classList.remove("show");
        setTimeout(function () { if (card.parentNode) card.remove(); }, 220);
        shell.removeEventListener("pointerdown", close, true);
        if (timer) clearTimeout(timer);
      };
      var timer = autoHide ? setTimeout(close, 4500) : null;
      setTimeout(function () { shell.addEventListener("pointerdown", close, true); }, 400);
    };


    /* 暂停：引擎可自定义菜单，否则走通用菜单 */
    eng.togglePause = function () {
      var s = eng.state;
      if (!s.running || s.over) return;
      if (s.paused) {
        s.paused = false;
        eng.hideOverlay();
        return;
      }
      if (typeof hooks.onPause === "function") { hooks.onPause(eng); return; }
      s.paused = true;
      eng.customOverlay(
        '<div class="overlay-card"><h2>已暂停</h2>' +
        '<div class="btn-row"><button class="btn" data-btn="home" type="button">返回主页</button>' +
        '<button class="btn primary" data-btn="resume" type="button">继续</button></div></div>',
        {
          home: function () { App.backToHub(); },
          resume: function () { s.paused = false; eng.hideOverlay(); }
        });
    };

    eng.restart = function () {
      eng.state = { score: 0, lives: 3, running: true, over: false, paused: false, goalText: "—", goalPct: 0 };
      if (eng.fx) eng.fx.clear();
      App.resetPool();
      if (eng.onReset) eng.onReset(eng);
      eng.hideOverlay();
      eng.updateHud();
      eng.last = performance.now();
    };

    eng.loop = function (ts) {
      if (!eng.state.running) return;
      var rawDt = Math.min((ts - eng.last) / 1000, 0.5);
      // 世界推进使用封顶 dt（长卡顿不会让角色瞬间飞出去）；
      // 输入冷却 / 缓冲使用真实间隔，卡顿恢复后按键立即生效，不会被“慢放”吞掉。
      var dt = Math.min(rawDt, 0.033);
      eng.realDt = rawDt;
      eng.last = ts;
      if (!eng.state.paused) {
        // 特效层独立推进（粒子 / 屏震用封顶 dt，避免一次跳变）
        if (eng.fx) eng.fx.update(dt);
        if (eng.onStep) eng.onStep(eng, dt);
        if (eng.onDraw) eng.onDraw(eng);
        eng.updateHud();
      }
      Object.keys(eng.edge).forEach(function (k) { eng.edge[k] = false; });
      // 触屏按键防丢帧：按下 / 抬起后各锁定 2 帧，抵消大屏触控延迟
      Object.keys(eng.latch || {}).forEach(function (k) {
        if (eng.latch[k] > 0) {
          eng.latch[k]--;
          if (eng.latch[k] === 0) {
            eng.keys[k] = false;
            var b = eng.shell && eng.shell.querySelector('[data-ctl="' + k + '"]');
            if (b) b.classList.remove("on");
          }
        }
      });
      eng.raf = requestAnimationFrame(eng.loop);
    };

    /* 输入绑定 */
    function bindKey(e, down) {
      var k = e.key.toLowerCase();
      var map = {
        arrowleft: "left", a: "left",
        arrowright: "right", d: "right",
        arrowup: "jump", w: "jump",
        arrowdown: "down", s: "down",
        " ": "hit", enter: "hit"
      };
      if (map[k]) {
        e.preventDefault();
        eng.input[map[k]] = down;
        if (down) eng.input[map[k] + "Edge"] = true;
      }
      eng.keys[k] = down;
      if (down && !e.repeat) {
        eng.edge[k] = true;
        // 离散动作在按下的同一事件循环内立即响应，不等下一帧（低端白板卡顿也不吞键）
        // 返回 true 表示已消费，清掉 edge，避免下一帧再执行一次（例如吐冰→立即破冰）
        if (eng.onAction && eng.onAction(eng, k)) {
          eng.edge[k] = false;
          if (eng.onDraw && !eng.state.paused) eng.onDraw(eng);  // 操作后立即出画，不必等下一帧
        }
      }
    }
    var kd = function (e) { bindKey(e, true); };
    var ku = function (e) { bindKey(e, false); };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    eng.listeners.push(function () {
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
    });

    /* 触屏虚拟键：写入 eng.keys 的虚拟键名，引擎内与物理键等价读取 */
    var ctlBtns = shell.querySelectorAll("[data-ctl]");
    eng.latch = {};
    function setCtl(name, down) {
      if (down) {
        eng.latch[name] = 0;                      // 按住期间不参与延迟释放
        eng.keys[name] = true;
        eng.edge[name] = true;
        if (eng.onAction && eng.onAction(eng, name)) {
          eng.edge[name] = false;
          if (eng.onDraw && !eng.state.paused) eng.onDraw(eng);
        }
      } else {
        eng.latch[name] = 2;                      // 抬起延后 2 帧生效，短促点按不会被吞
      }
      eng.input.left = !!eng.keys.left || !!eng.keys.p1left;
      eng.input.right = !!eng.keys.right || !!eng.keys.p1right;
      eng.input.jump = !!eng.keys.jump || !!eng.keys.p1up;
      eng.input.down = !!eng.keys.down || !!eng.keys.p1down;
      eng.input.hit = !!eng.keys.hit || !!eng.keys.p1a;
    }
    ctlBtns.forEach(function (b) {
      var name = b.dataset.ctl;
      var downFn = function (e) {
        e.preventDefault();
        b.classList.add("on");
        setCtl(name, true);
        if (b.setPointerCapture) { try { b.setPointerCapture(e.pointerId); } catch (err) {} }
      };
      var upFn = function (e) {
        if (e) e.preventDefault();
        b.classList.remove("on");
        setCtl(name, false);
      };
      b.addEventListener("pointerdown", downFn);
      b.addEventListener("pointerup", upFn);
      b.addEventListener("pointercancel", upFn);
      b.addEventListener("pointerleave", upFn);
      b.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    });

    eng.attach = function () {
      eng.resize();
      requestAnimationFrame(eng.resize);
      var rz = function () { eng.resize(); };
      window.addEventListener("resize", rz);
      eng.listeners.push(function () { window.removeEventListener("resize", rz); });
      eng.state.running = true;
      eng.state.over = false;
      if (eng.fx) eng.fx.clear();
      if (eng.onReset) eng.onReset(eng);
      eng.updateHud();
      eng.last = performance.now();
      eng.raf = requestAnimationFrame(eng.loop);
    };
    eng.detach = function () {
      eng.state.running = false;
      cancelAnimationFrame(eng.raf);
      eng.bg = null;                     // 离开游戏释放全屏位图，避免三款背景同时占内存
      if (eng.fx) eng.fx.clear();
      if (eng.onDetach) eng.onDetach(eng);
      eng.listeners.forEach(function (fn) { fn(); });
      eng.listeners = [];
    };

    return eng;
  }

  /* 注册到 Games 控制器 */
  var Games = {
    current: null,
    mount: function (id) {
      this.unmount();
      var eng = ENGINES[id];
      if (!eng) return;
      this.current = eng;
      eng.attach();
      // 进入游戏先停在原版风格的主菜单
      if (eng.menus().length) eng.showMenu(null);
    },
    unmount: function () {
      if (this.current) { this.current.detach(); this.current = null; }
    }
  };
  window.Games = Games;

  /* 暴露给各引擎注册 */
  window.__registerEngine = function (id, hooks) { ENGINES[id] = makeEngine(id, hooks); };

})();
