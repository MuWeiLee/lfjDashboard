// 事件看板 · 前端渲染
// 数据来源：GET /api/short-emotion?resource=events（由 scripts/events/build.mjs 写入的快照）
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  };
  var fmtPct = function (value) {
    if (value == null || !isFinite(value)) return "—";
    return (value > 0 ? "+" : "") + Number(value).toFixed(2) + "%";
  };
  var dirClass = function (value) {
    if (value == null || !isFinite(value)) return "";
    return value > 0 ? "up" : value < 0 ? "down" : "";
  };

  function setStatus(text, detail, ok) {
    $("connection").textContent = text;
    $("quote-time").textContent = detail || "";
    $("connection-dot").className = "status-dot" + (ok ? " is-live" : "");
  }

  function renderSummary(board) {
    var byPhase = (board.summary && board.summary.byPhase) || {};
    $("m-total").textContent = board.summary ? board.summary.total : "—";
    $("m-spread").textContent = byPhase.spread || 0;
    $("m-land").textContent = byPhase.land || 0;
    $("m-verify").textContent = byPhase.verify || 0;
    $("list-pill").textContent = board.day || "—";
  }

  function renderTrack(process) {
    return (
      '<div class="ev-track">' +
      process.map(function (node) {
        return (
          '<div class="ev-node ' + esc(node.state) + '">' +
          '<div class="ev-node-label">' + esc(node.label) + "</div>" +
          "</div>"
        );
      }).join("") +
      "</div>"
    );
  }

  function renderFacts(card) {
    var q = card.quote || {};
    var v = card.valuation || {};
    var quoteValue = q.ok ? fmtPct(q.changePct) : "—";
    var quoteNote = q.ok
      ? "20日 " + fmtPct(q.change20d) + " · 回撤 " + fmtPct(q.drawdown)
      : (q.reason || "无行情");
    var valValue = v.ok ? (v.pePercentile == null ? "—" : Number(v.pePercentile).toFixed(0) + "%") : "—";
    var valNote = v.ok
      ? "PE中位 " + (v.peMedian == null ? "—" : v.peMedian) + " · " + (v.level ? v.level.label : "")
      : (v.reason || "无估值");
    var valClass = v.ok && v.level ? "ev-val-" + v.level.key : "ev-val-unknown";

    return (
      '<div class="ev-facts">' +
      '<div class="ev-fact"><span>题材指数</span><b class="' + dirClass(q.changePct) + '">' + esc(quoteValue) + "</b><small>" + esc(quoteNote) + "</small></div>" +
      '<div class="ev-fact"><span>PE 分位</span><b class="' + valClass + '">' + esc(valValue) + "</b><small>" + esc(valNote) + "</small></div>" +
      '<div class="ev-fact"><span>阶段置信度</span><b>' + Math.round((card.phase.confidence || 0) * 100) + "%</b><small>" + esc(card.indexName || "") + "</small></div>" +
      "</div>"
    );
  }

  // 温度计：用 0-100 的进度条衡量变量/环节走到哪一步，比纯文字更直观。
  // 无数据时条不填充并标注「待接入」，避免把「没数据」误读成「进度为零」。
  function renderGauge(progress, tone) {
    var known = progress != null;
    var width = known ? Math.max(2, Math.min(100, progress)) : 0;
    return (
      '<div class="ev-gauge' + (known ? "" : " ev-gauge-empty") + '">' +
      '<div class="ev-gauge-fill ev-gauge-' + esc(tone || "warm") + '" style="width:' + width + '%"></div>' +
      "</div>"
    );
  }

  function renderVar(variable) {
    var percent = variable.progress != null
      ? '<b class="ev-var-pct">' + variable.progress + "%</b>"
      : '<b class="ev-var-pct ev-var-pct-empty">待接入</b>';
    return (
      '<div class="ev-var">' +
      '<div class="ev-var-head">' +
      '<span class="ev-var-name">' + esc(variable.name) + "</span>" +
      '<span class="ev-var-status ev-status-' + esc(variable.status || "pending") + '">' + esc(variable.statusLabel || "待接入") + "</span>" +
      percent +
      "</div>" +
      renderGauge(variable.progress, variable.status || "warm") +
      (variable.what ? '<div class="ev-var-what">' + esc(variable.what) + "</div>" : "") +
      (variable.directionLabel ? '<div class="ev-var-dir">判读：' + esc(variable.directionLabel) + "</div>" : "") +
      "</div>"
    );
  }

  // 三块内容分页展示：产业链拆解 / 个股地图 / 跟踪信号。
  // 原先全部堆在一个展开区里，一张卡纵向过长，需要滚动很久才能看完。
  var TABS = [
    { key: "chain", label: "产业链拆解" },
    { key: "stocks", label: "个股地图" },
    { key: "watch", label: "跟踪信号" }
  ];

  function renderChainPane(card) {
    var chain = (card.chain || []).map(function (link) {
      var head = link.progress != null
        ? '<span class="ev-link-pct">' + link.progress + "%</span>"
        : '<span class="ev-link-pct ev-link-pct-empty">待接入</span>';
      return (
        '<div class="ev-link">' +
        '<div class="ev-link-top">' +
        '<span class="ev-link-name">' + esc(link.name) + "</span>" + head +
        "</div>" +
        renderGauge(link.progress, "warm") +
        '<div class="ev-chain-vars">' +
        (link.variables || []).map(renderVar).join("") +
        "</div></div>"
      );
    }).join("");
    return '<div class="ev-pane" data-pane="chain" hidden><div class="ev-chain">' +
      (chain || '<div class="ev-empty">未配置产业链</div>') + "</div></div>";
  }

  // 跟踪信号 = 新闻证据 + 下一步验证信号，两者都是「后续怎么看」的依据。
  // 没有新闻证据时整块不渲染，不显示「暂无」占位。
  function renderWatchPane(card) {
    var news = card.news || {};
    var newsBlock = (news.sentences && news.sentences.length)
      ? '<div class="ev-news"><div class="ev-detail-title">新闻证据' +
        (news.heat != null ? ' · 热度 ' + news.heat : "") + "</div>" +
        news.sentences.map(function (sentence) {
          return '<div class="ev-news-item">' + esc(sentence) + "</div>";
        }).join("") + "</div>"
      : "";

    var watch = (card.watch || []).map(function (item, index) {
      var name = typeof item === "string" ? item : item.name;
      var metric = typeof item === "string" ? "" : item.metric;
      var current = typeof item === "string" ? "" : item.current;
      return (
        '<div class="ev-watch-item">' +
        "<i>" + (index + 1) + "</i>" +
        '<div class="ev-watch-body">' +
        '<div class="ev-watch-name">' + esc(name) + "</div>" +
        (metric ? '<div class="ev-watch-metric">' + esc(metric) + "</div>" : "") +
        (current ? '<div class="ev-watch-current">当前：' + esc(current) + "</div>" : "") +
        "</div></div>"
      );
    }).join("");

    if (!newsBlock && !watch) {
      return '<div class="ev-pane" data-pane="watch" hidden><div class="ev-empty">暂无跟踪信号</div></div>';
    }

    return '<div class="ev-pane" data-pane="watch" hidden>' +
      newsBlock +
      (watch
        ? '<div class="ev-watch"><div class="ev-detail-title">下一步验证信号</div><div class="ev-watch-list">' + watch + "</div></div>"
        : "") +
      "</div>";
  }

  function renderDetail(card) {
    return (
      '<div class="ev-detail">' +
      renderChainPane(card) +
      renderStocks(card.stocks) +
      renderWatchPane(card) +
      "</div>"
    );
  }

  // 高相关个股：按「相关性 × 弹性 × 资金强度」排序，并标注角色，回答「该买什么」。
  function renderStocks(block) {
    var title = '<div class="ev-detail-title">高相关个股' +
      (block && block.method ? '<span class="ev-stock-method">' + esc(block.method) + "</span>" : "") + "</div>";
    if (!block || !block.ok || !(block.stocks || []).length) {
      return '<div class="ev-pane ev-stocks" data-pane="stocks" hidden>' + title +
        '<div class="ev-stock-empty">' + esc((block && block.reason) || "个股数据不可用") + "，数据恢复后自动填充</div></div>";
    }
    var rows = block.stocks.map(function (stock) {
      var change = stock.change5d != null
        ? '<span class="' + (stock.change5d >= 0 ? "up" : "down") + '">' + (stock.change5d >= 0 ? "+" : "") + stock.change5d + "%</span>"
        : "—";
      return (
        '<tr>' +
        "<td class=\"ev-stock-name\">" + esc(stock.name) + '<span class="ev-stock-code">' + esc(stock.code) + "</span></td>" +
        '<td><span class="ev-role ev-role-' + esc(stock.role.key) + '">' + esc(stock.role.label) + "</span></td>" +
        '<td class="num">' + esc(stock.last) + "</td>" +
        '<td class="num">' + change + "</td>" +
        "</tr>"
      );
    }).join("");
    return (
      '<div class="ev-pane ev-stocks" data-pane="stocks" hidden>' + title +
      '<div class="ev-stock-scroll"><table class="ev-stock-table">' +
      "<thead><tr><th>名称</th><th>角色</th><th>现价</th><th>5日</th></tr></thead>" +
      "<tbody>" + rows + "</tbody></table></div>" +
      (block.partial ? '<div class="ev-stock-note">额度不足，仅取到部分样本</div>' : "") +
      "</div>"
    );
  }

  // 时间距离：日历事件看「距开幕/已闭幕」，产业链事件看「已运行」。
  // 两类事件的时间语义不同，混在一起看会误判新旧，所以文案分开写。
  function timeDistance(card) {
    var phase = card.phase || {};
    if (card.endDate) {
      if (phase.daysToStart != null && phase.daysToStart > 0) return "距开幕 " + phase.daysToStart + " 天";
      if (phase.daysAfter != null) return "已闭幕 " + phase.daysAfter + " 天";
      return "会期内";
    }
    if (phase.daysElapsed != null && phase.daysElapsed >= 0) return "已运行 " + phase.daysElapsed + " 天";
    return "";
  }

  function renderCard(card) {
    var reason = card.phase.reason
      ? '<div class="ev-reason"><b>' + esc(card.phase.label) + "</b> · " + esc(card.phase.reason) + "</div>"
      : "";
    var dateText = card.endDate ? card.startDate + " ~ " + card.endDate : card.startDate;
    var distance = timeDistance(card);

    return (
      '<article class="ev-card" style="--ev-color:' + esc(card.typeColor) + '">' +
      '<div class="ev-card-head">' +
      '<div class="ev-card-title">' +
      "<h3><span class=\"ev-type\">" + esc(card.typeLabel) + "</span>" + esc(card.title) + "</h3>" +
      '<div class="ev-sub">' + esc(card.theme) + " · " + esc(card.indexName) + " · " + esc(dateText) + "</div>" +
      "</div>" +
      '<div class="ev-badges">' +
      (distance ? '<span class="ev-distance">' + esc(distance) + "</span>" : "") +
      '<span class="ev-phase-badge">' + esc(card.phase.label) + "</span>" +
      "</div>" +
      "</div>" +
      renderTrack(card.process) +
      renderFacts(card) +
      reason +
      // 三个入口与卡片同级，直接展示在卡面上，不再藏在展开区里
      '<div class="ev-tabs">' +
      TABS.map(function (tab) {
        return '<button class="ev-tab" type="button" data-tab="' + esc(tab.key) + '">' +
          esc(tab.label) + "</button>";
      }).join("") +
      "</div>" +
      renderDetail(card) +
      "</article>"
    );
  }

  function bindToggles() {
    // 三个入口切换：默认全部收起，点击展开对应面板，再点同一个按钮收起
    Array.prototype.forEach.call(document.querySelectorAll(".ev-tabs"), function (tabs) {
      tabs.addEventListener("click", function (event) {
        var target = event.target.closest(".ev-tab");
        if (!target) return;
        var key = target.getAttribute("data-tab");
        var card = target.closest(".ev-card");
        var collapse = target.classList.contains("is-active");
        Array.prototype.forEach.call(card.querySelectorAll(".ev-tab"), function (tab) {
          tab.classList.toggle("is-active", !collapse && tab === target);
        });
        Array.prototype.forEach.call(card.querySelectorAll(".ev-pane"), function (pane) {
          pane.hidden = collapse || pane.getAttribute("data-pane") !== key;
        });
      });
    });
  }

  function renderCandidates(candidates) {
    if (!candidates || !candidates.length) return "";
    var items = candidates.map(function (item) {
      var sentence = (item.sentences && item.sentences[0]) ? item.sentences[0].sentence : "";
      return (
        '<div class="ev-cand" data-keyword="' + esc(item.keyword) + '">' +
        '<div class="ev-cand-head"><b>' + esc(item.keyword) + "</b>" +
        '<span class="ev-cand-heat">热度 ' + esc(item.heat) + "</span></div>" +
        (sentence ? '<div class="ev-cand-sentence">' + esc(sentence) + "</div>" : "") +
        '<div class="ev-cand-foot">' +
        '<span class="ev-cand-why">' + esc(item.rationale) + "</span>" +
        '<button class="ev-register" type="button" data-keyword="' + esc(item.keyword) + '">登记跟踪</button>' +
        "</div>" +
        "</div>"
      );
    }).join("");
    return (
      '<section class="section">' +
      '<article class="card">' +
      '<div class="card-head"><h2 class="card-title">候选事件</h2><span class="pill">新闻自动发现</span></div>' +
      '<p class="card-desc">以下题材在新闻中具备较高事件热度，但尚未登记为跟踪事件。点「登记跟踪」即纳入事件看板，之后随盘后日频自动更新进程与估值。</p>' +
      '<div class="ev-cands">' + items + "</div>" +
      "</article></section>"
    );
  }

  // 一键登记：POST 后立即重载看板（后端已把新卡片并入快照）
  function bindRegister() {
    Array.prototype.forEach.call(document.querySelectorAll(".ev-register"), function (button) {
      button.addEventListener("click", function () {
        var keyword = button.getAttribute("data-keyword");
        button.disabled = true;
        button.textContent = "登记中…";
        fetch("/api/short-emotion?market=cn&action=register-event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ keyword: keyword })
        })
          .then(function (response) { return response.json().then(function (body) { return { ok: response.ok, body: body }; }); })
          .then(function (result) {
            if (!result.ok || !result.body.ok) throw new Error(result.body.reason || result.body.error || "登记失败");
            if (result.body.warning) setStatus("已登记", result.body.warning, true);
            load();
          })
          .catch(function (error) {
            button.disabled = false;
            button.textContent = "登记跟踪";
            setStatus("登记失败", error.message, false);
          });
      });
    });
  }

  // 分组：日历事件有明确会期、产业链事件是持续演绎，时间语义不同，必须分开看。
  // 组内沿用后端给的阶段优先级（发酵扩散 → 催化落地 → 预期形成 → 兑现/证伪）。
  var GROUPS = [
    { key: "calendar", title: "日历事件", desc: "有明确会期的政策与会议，进程由时间窗口驱动", match: function (card) { return !!card.endDate; } },
    { key: "chain", title: "产业链事件", desc: "持续演绎的产业主题，进程由题材行情驱动", match: function (card) { return !card.endDate; } }
  ];

  function renderGroup(group, cards) {
    if (!cards.length) return "";
    return (
      '<div class="ev-group" data-group="' + esc(group.key) + '">' +
      '<div class="ev-group-head"><h2>' + esc(group.title) + '<span class="ev-group-count">' + cards.length + "</span></h2>" +
      '<p>' + esc(group.desc) + "</p></div>" +
      '<div class="ev-group-list">' + cards.map(renderCard).join("") + "</div>" +
      "</div>"
    );
  }

  function render(board) {
    renderSummary(board);
    var cards = board.cards || [];
    if (cards.length) {
      $("events").innerHTML = GROUPS.map(function (group) {
        return renderGroup(group, cards.filter(group.match));
      }).join("");
    } else {
      $("events").innerHTML = '<div class="ev-empty">暂无事件快照，请先运行 scripts/events/build.mjs</div>';
    }
    bindToggles();

    // 候选事件放到列表下方
    var holder = $("candidates-holder");
    if (holder) {
      holder.innerHTML = renderCandidates(board.candidates);
      bindRegister();
    }

    var generated = board.generatedAt ? new Date(board.generatedAt) : null;
    setStatus(
      "快照已加载",
      (board.day || "") + (generated ? " · 生成于 " + generated.toLocaleString("zh-CN", { hour12: false }) : ""),
      true
    );
  }

  function load() {
    setStatus("读取快照中", "等待快照时间", false);
    fetch("/api/short-emotion?resource=events&market=cn", { cache: "no-store" })
      .then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.json();
      })
      .then(render)
      .catch(function (error) {
        $("events").innerHTML = '<div class="ev-empty">读取失败：' + esc(error.message) + "</div>";
        setStatus("读取失败", error.message, false);
      });
  }

  $("refresh").addEventListener("click", load);
  load();
})();
