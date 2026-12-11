/* 首页交互：难度选择 / 进入游戏 / 返回 / 暂停 / 全屏 / 音效开关 */
(function () {
  "use strict";

  var gradeRow = document.getElementById("grade-row");
  var cards = document.querySelectorAll(".game-card[data-game]");
  var muteBtn = document.getElementById("mute-btn");

  /* 静音状态统一刷新：首页图标与三款游戏内按钮同步 */
  function applyMute() {
    var muted = !!App.state.muted;
    document.querySelectorAll('[data-action="mute"]').forEach(function (b) {
      b.textContent = muted ? "静" : "♪";
      b.classList.toggle("muted", muted);
    });
    var waves = document.getElementById("mute-waves");
    if (waves) waves.style.opacity = muted ? "0.25" : "1";
  }

  function toggleMute() {
    App.state.muted = !App.state.muted;
    try { App.saveBest(); } catch (e) {}
    applyMute();
    if (!App.state.muted) App.sfx.click();
  }

  function syncGradeUI() {
    gradeRow.querySelectorAll(".grade-pill").forEach(function (p) {
      p.classList.toggle("active", p.dataset.grade === App.state.grade);
    });
  }

  gradeRow.addEventListener("click", function (e) {
    var pill = e.target.closest(".grade-pill");
    if (!pill) return;
    App.state.grade = pill.dataset.grade;
    App.resetPool();
    App.sfx.click();
    syncGradeUI();
  });

  cards.forEach(function (card) {
    card.addEventListener("click", function () {
      App.sfx.click();
      App.openGame(card.dataset.game);
    });
  });

  document.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-action]");
    if (!btn) return;
    var act = btn.dataset.action;

    if (act === "back") { App.backToHub(); return; }

    if (act === "mute") { toggleMute(); return; }

    if (act === "help") {
      if (window.Games && Games.current && Games.current.tutorial) Games.current.tutorial(false);
      return;
    }

    if (act === "pause") {
      if (window.Games && Games.current) Games.current.togglePause();
      return;
    }

    if (act === "fullscreen") {
      var el = document.documentElement;
      if (!document.fullscreenElement) {
        if (el.requestFullscreen) el.requestFullscreen().catch(function () {});
        if (screen.orientation && screen.orientation.lock) {
          screen.orientation.lock("landscape").catch(function () {});
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(function () {});
      }
      return;
    }
  });

  // 初始化时同步所有静音按钮文案与图标
  applyMute();

  muteBtn.addEventListener("click", toggleMute);

  syncGradeUI();
})();
