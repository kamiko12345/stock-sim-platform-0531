const DEFAULT_WATCHLIST = ["sh000001", "sz399001", "sh600519", "sz000001", "sh600000"];
const STARTING_CASH = 1_000_000;
const POLL_MS = 3000;

const els = {
  totalAssets: document.querySelector("#totalAssets"),
  assetChange: document.querySelector("#assetChange"),
  cashValue: document.querySelector("#cashValue"),
  selectedSymbol: document.querySelector("#selectedSymbol"),
  buyTab: document.querySelector("#buyTab"),
  sellTab: document.querySelector("#sellTab"),
  orderCode: document.querySelector("#orderCode"),
  orderQty: document.querySelector("#orderQty"),
  orderPrice: document.querySelector("#orderPrice"),
  submitOrder: document.querySelector("#submitOrder"),
  watchForm: document.querySelector("#watchForm"),
  watchInput: document.querySelector("#watchInput"),
  refreshState: document.querySelector("#refreshState"),
  marketTime: document.querySelector("#marketTime"),
  refreshNow: document.querySelector("#refreshNow"),
  modelState: document.querySelector("#modelState"),
  modelTitle: document.querySelector("#modelTitle"),
  signalSummary: document.querySelector("#signalSummary"),
  strategyMode: document.querySelector("#strategyMode"),
  momentumThreshold: document.querySelector("#momentumThreshold"),
  reversalThreshold: document.querySelector("#reversalThreshold"),
  strategyCards: document.querySelector("#strategyCards"),
  quoteBody: document.querySelector("#quoteBody"),
  positionBody: document.querySelector("#positionBody"),
  positionCount: document.querySelector("#positionCount"),
  tradeBody: document.querySelector("#tradeBody"),
  resetAccount: document.querySelector("#resetAccount"),
  toast: document.querySelector("#toast"),
};

const state = loadState();
const quoteMap = new Map();
const signalMap = new Map();
const strategyMap = new Map();
let signalMeta = { model: "none", generatedAt: null, horizon: "none" };
let orderSide = "buy";
let selectedSymbol = state.watchlist[2] || state.watchlist[0];
let toastTimer;

function loadState() {
  const saved = JSON.parse(localStorage.getItem("stock-sim-state") || "null");
  return {
    cash: saved?.cash ?? STARTING_CASH,
    positions: saved?.positions ?? {},
    trades: saved?.trades ?? [],
    watchlist: saved?.watchlist?.length ? saved.watchlist : DEFAULT_WATCHLIST,
    strategy: saved?.strategy ?? {
      mode: "balanced",
      momentumThreshold: 2,
      reversalThreshold: -2,
    },
  };
}

function saveState() {
  localStorage.setItem("stock-sim-state", JSON.stringify(state));
}

function normalizeSymbol(raw) {
  const value = String(raw || "").trim().toLowerCase();
  if (/^(sh|sz|bj)\d{6}$/.test(value)) return value;
  const code = value.match(/\d{6}/)?.[0];
  if (!code) return null;
  if (/^(5|6|9)/.test(code)) return `sh${code}`;
  if (/^(0|1|2|3)/.test(code)) return `sz${code}`;
  if (/^(4|8)/.test(code)) return `bj${code}`;
  return null;
}

function formatMoney(value, digits = 2) {
  if (!Number.isFinite(value)) return "--";
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function formatNumber(value, digits = 2) {
  if (!Number.isFinite(value)) return "--";
  return value.toFixed(digits);
}

function formatAmount(value) {
  if (!Number.isFinite(value)) return "--";
  if (value >= 100000000) return `${(value / 100000000).toFixed(2)} 亿`;
  if (value >= 10000) return `${(value / 10000).toFixed(2)} 万`;
  return value.toFixed(0);
}

function signedClass(value) {
  if (value > 0) return "positive";
  if (value < 0) return "negative";
  return "flat";
}

function actionClass(action) {
  if (action === "买入" || action === "加仓") return "buy";
  if (action === "减仓" || action === "卖出" || action === "回避") return "sell";
  if (action === "观察") return "watch";
  return "hold";
}

function showToast(message) {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.add("show");
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2600);
}

async function fetchQuotes() {
  const symbols = new Set(state.watchlist);
  Object.keys(state.positions).forEach((symbol) => symbols.add(symbol));
  if (selectedSymbol) symbols.add(selectedSymbol);

  els.refreshState.textContent = "更新中";
  try {
    const res = await fetch(`/api/quote?symbols=${encodeURIComponent([...symbols].join(","))}`);
    const payload = await res.json();
    if (!payload.ok) throw new Error(payload.error || "行情连接失败");
    payload.data.forEach((quote) => quoteMap.set(quote.symbol, quote));
    els.refreshState.textContent = "实时";
    renderAll();
  } catch (error) {
    els.refreshState.textContent = "异常";
    showToast(error.message);
  }
}

async function fetchSignals() {
  const symbols = new Set(state.watchlist);
  Object.keys(state.positions).forEach((symbol) => symbols.add(symbol));
  try {
    const res = await fetch(`/api/signals?symbols=${encodeURIComponent([...symbols].join(","))}`);
    const payload = await res.json();
    if (!payload.ok) throw new Error(payload.error || "模型信号读取失败");
    signalMap.clear();
    payload.signals.forEach((signal) => {
      const symbol = normalizeSymbol(signal.symbol);
      if (symbol) signalMap.set(symbol, signal);
    });
    signalMeta = {
      model: payload.model || "unknown",
      generatedAt: payload.generatedAt || null,
      horizon: payload.horizon || "unknown",
    };
  } catch (error) {
    signalMap.clear();
    signalMeta = { model: "error", generatedAt: null, horizon: "none" };
    showToast(error.message);
  }
  renderAll();
}

function renderAll() {
  updateStrategyRecommendations();
  renderQuotes();
  renderAccount();
  renderPositions();
  renderTrades();
  renderSignals();
  renderStrategies();
  renderOrderPanel();
}

function renderSignals() {
  const signals = [...signalMap.values()];
  els.modelState.textContent = signals.length ? `${signals.length} 条` : "无信号";
  els.modelTitle.textContent = signalMeta.model === "none" ? "量化模型信号" : `${signalMeta.model} · ${signalMeta.horizon}`;
  const counts = signals.reduce(
    (acc, signal) => {
      const action = String(signal.action || "HOLD").toUpperCase();
      if (action === "BUY") acc.buy += 1;
      else if (action === "SELL") acc.sell += 1;
      else acc.hold += 1;
      return acc;
    },
    { buy: 0, sell: 0, hold: 0 }
  );
  const generated = signalMeta.generatedAt
    ? new Date(signalMeta.generatedAt).toLocaleString("zh-CN", { hour12: false })
    : "等待 Qlib 导出";
  els.signalSummary.innerHTML = `
    <span class="signal-chip buy">买入 ${counts.buy}</span>
    <span class="signal-chip sell">卖出 ${counts.sell}</span>
    <span class="signal-chip hold">持有 ${counts.hold}</span>
    <span class="signal-chip">${generated}</span>
  `;
}

function renderQuotes() {
  const rows = state.watchlist.map((symbol) => {
    const quote = quoteMap.get(symbol);
    if (!quote) {
      return `<tr><td colspan="9" class="empty">${symbol.toUpperCase()} 行情加载中</td></tr>`;
    }
    const cls = signedClass(quote.change);
    const isSelected = selectedSymbol === symbol ? "已选" : "交易";
    const signal = signalMap.get(symbol);
    const signalAction = String(signal?.action || "HOLD").toUpperCase();
    const signalClass = signalAction === "BUY" ? "positive" : signalAction === "SELL" ? "negative" : "flat";
    const signalLabel = signal ? `${signalAction} ${formatNumber(Number(signal.score), 4)}` : "--";
    const strategy = strategyMap.get(symbol);
    const strategyClass = actionClass(strategy?.action);
    const strategyLabel = strategy ? `${strategy.action} ${Math.round(strategy.score)}` : "--";
    return `
      <tr>
        <td data-label="名称">
          <div class="symbol-name">
            <strong>${quote.name}</strong>
            <span>${quote.market}</span>
          </div>
        </td>
        <td data-label="代码">${quote.code}</td>
        <td data-label="最新" class="${cls}">${formatNumber(quote.price)}</td>
        <td data-label="涨跌幅" class="${cls}">${quote.change >= 0 ? "+" : ""}${formatNumber(quote.changePct)}%</td>
        <td data-label="最高 / 最低">${formatNumber(quote.high)} / ${formatNumber(quote.low)}</td>
        <td data-label="成交额">${formatAmount(quote.amount)}</td>
        <td data-label="模型" class="${signalClass}" title="${signal?.reason || ""}">${signalLabel}</td>
        <td data-label="策略" class="${strategyClass === "buy" ? "positive" : strategyClass === "sell" ? "negative" : "flat"}" title="${strategy?.reasons.join("；") || ""}">${strategyLabel}</td>
        <td data-label="操作">
          <div class="row-actions">
            <button class="icon-button" type="button" data-action="select" data-symbol="${symbol}" title="选择交易">${isSelected}</button>
            <button class="icon-button" type="button" data-action="remove" data-symbol="${symbol}" title="移除自选">×</button>
          </div>
        </td>
      </tr>
    `;
  });
  els.quoteBody.innerHTML = rows.join("") || `<tr><td colspan="7" class="empty">暂无自选股</td></tr>`;

  const latest = [...quoteMap.values()]
    .map((quote) => `${quote.date || ""} ${quote.time || ""}`.trim())
    .filter(Boolean)
    .sort()
    .pop();
  els.marketTime.textContent = latest || new Date().toLocaleTimeString("zh-CN");
}

function getStrategySettings() {
  const momentumThreshold = Number(state.strategy?.momentumThreshold ?? 2);
  const reversalThreshold = Number(state.strategy?.reversalThreshold ?? -2);
  return {
    mode: state.strategy?.mode || "balanced",
    momentumThreshold: Number.isFinite(momentumThreshold) ? momentumThreshold : 2,
    reversalThreshold: Number.isFinite(reversalThreshold) ? reversalThreshold : -2,
  };
}

function modeMultiplier(mode) {
  if (mode === "aggressive") return { reward: 1.18, risk: 0.88 };
  if (mode === "defensive") return { reward: 0.82, risk: 1.25 };
  return { reward: 1, risk: 1 };
}

function scoreQuoteStrategy(symbol) {
  const quote = quoteMap.get(symbol);
  if (!quote || !Number.isFinite(quote.price)) return null;
  const settings = getStrategySettings();
  const weights = modeMultiplier(settings.mode);
  const signal = signalMap.get(symbol);
  const position = state.positions[symbol];
  const changePct = Number(quote.changePct || 0);
  const prevClose = Number(quote.previousClose || quote.price);
  const amplitude = prevClose ? ((quote.high - quote.low) / prevClose) * 100 : 0;
  const nearHigh = quote.high ? ((quote.high - quote.price) / quote.high) * 100 : 100;
  const nearLow = quote.low ? ((quote.price - quote.low) / quote.low) * 100 : 100;
  let score = 0;
  const reasons = [];

  if (signal) {
    const action = String(signal.action || "HOLD").toUpperCase();
    const confidence = Number(signal.confidence || 0.55);
    if (action === "BUY") {
      score += 34 * confidence * weights.reward;
      reasons.push(`Qlib 模型偏多，置信度 ${Math.round(confidence * 100)}%`);
    } else if (action === "SELL") {
      score -= 34 * confidence * weights.risk;
      reasons.push(`Qlib 模型偏空，置信度 ${Math.round(confidence * 100)}%`);
    } else {
      reasons.push("Qlib 模型中性");
    }
  }

  if (changePct >= settings.momentumThreshold) {
    score += 18 * weights.reward;
    reasons.push(`日内动量强，涨幅 ${formatNumber(changePct)}%`);
  } else if (changePct <= -settings.momentumThreshold) {
    score -= 16 * weights.risk;
    reasons.push(`日内动量转弱，跌幅 ${formatNumber(changePct)}%`);
  }

  if (changePct <= settings.reversalThreshold && nearLow <= 1.2) {
    score += 12 * weights.reward;
    reasons.push("接近日内低位，触发均值回归观察");
  }

  if (nearHigh <= 0.25 && changePct > 0) {
    score += 12 * weights.reward;
    reasons.push("价格接近日内高点，突破策略加分");
  }

  if (nearLow <= 0.25 && changePct < 0) {
    score -= 12 * weights.risk;
    reasons.push("价格接近日内低点，跌破风险加分");
  }

  if (quote.amount >= 1_000_000_000) {
    score += 5;
    reasons.push("成交额充足，流动性较好");
  }

  if (amplitude >= 6) {
    score -= 10 * weights.risk;
    reasons.push(`振幅 ${formatNumber(amplitude)}%，波动风险较高`);
  }

  if (position && score < -12) {
    score -= 6 * weights.risk;
    reasons.push("当前已有持仓，负向信号触发持仓风控");
  }

  let action = "持有";
  if (score >= 38) action = position ? "加仓" : "买入";
  else if (score >= 14) action = "观察";
  else if (score <= -32) action = position ? "减仓" : "回避";

  return {
    symbol,
    name: quote.name,
    score,
    action,
    confidence: Math.min(99, Math.max(35, Math.round(Math.abs(score) * 1.25))),
    reasons: reasons.length ? reasons.slice(0, 4) : ["策略条件未出现明显偏向"],
  };
}

function updateStrategyRecommendations() {
  strategyMap.clear();
  state.watchlist.forEach((symbol) => {
    const recommendation = scoreQuoteStrategy(symbol);
    if (recommendation) strategyMap.set(symbol, recommendation);
  });
}

function renderStrategies() {
  els.strategyMode.value = getStrategySettings().mode;
  els.momentumThreshold.value = getStrategySettings().momentumThreshold;
  els.reversalThreshold.value = getStrategySettings().reversalThreshold;

  const recommendations = [...strategyMap.values()]
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
    .slice(0, 3);

  if (!recommendations.length) {
    els.strategyCards.innerHTML = `<div class="empty">等待行情与模型信号加载</div>`;
    return;
  }

  els.strategyCards.innerHTML = recommendations
    .map((item) => {
      const cls = actionClass(item.action);
      return `
        <article class="strategy-card">
          <header>
            <div>
              <h3>${item.name}</h3>
              <small>${item.symbol.toUpperCase()} · 置信度 ${item.confidence}%</small>
            </div>
            <span class="strategy-score ${cls}">${Math.round(item.score)}</span>
          </header>
          <span class="strategy-action ${cls}">${item.action}</span>
          <ul class="strategy-reasons">
            ${item.reasons.map((reason) => `<li>${reason}</li>`).join("")}
          </ul>
        </article>
      `;
    })
    .join("");
}

function getPositionMarketValue(position) {
  const quote = quoteMap.get(position.symbol);
  const price = quote?.price || position.avgCost;
  return price * position.qty;
}

function renderAccount() {
  const positions = Object.values(state.positions);
  const marketValue = positions.reduce((sum, position) => sum + getPositionMarketValue(position), 0);
  const cost = positions.reduce((sum, position) => sum + position.avgCost * position.qty, 0);
  const assets = state.cash + marketValue;
  const pnl = marketValue - cost;
  els.totalAssets.textContent = formatMoney(assets);
  els.cashValue.textContent = formatMoney(state.cash);
  els.assetChange.textContent = `浮动盈亏 ${formatMoney(pnl)} (${formatNumber(cost ? (pnl / cost) * 100 : 0)}%)`;
  els.assetChange.className = signedClass(pnl);
}

function renderPositions() {
  const positions = Object.values(state.positions);
  els.positionCount.textContent = `${positions.length} 只`;
  if (!positions.length) {
    els.positionBody.innerHTML = `<tr><td colspan="5" class="empty">暂无持仓</td></tr>`;
    return;
  }
  els.positionBody.innerHTML = positions
    .map((position) => {
      const quote = quoteMap.get(position.symbol);
      const marketValue = getPositionMarketValue(position);
      const cost = position.avgCost * position.qty;
      const pnl = marketValue - cost;
      return `
        <tr>
          <td data-label="股票">
            <div class="symbol-name">
              <strong>${quote?.name || position.symbol.toUpperCase()}</strong>
              <span>${position.symbol.toUpperCase()}</span>
            </div>
          </td>
          <td data-label="数量">${position.qty}</td>
          <td data-label="成本">${formatNumber(position.avgCost)}</td>
          <td data-label="市值">${formatMoney(marketValue)}</td>
          <td data-label="盈亏" class="${signedClass(pnl)}">${formatMoney(pnl)} / ${formatNumber(cost ? (pnl / cost) * 100 : 0)}%</td>
        </tr>
      `;
    })
    .join("");
}

function renderTrades() {
  if (!state.trades.length) {
    els.tradeBody.innerHTML = `<tr><td colspan="6" class="empty">暂无成交</td></tr>`;
    return;
  }
  els.tradeBody.innerHTML = state.trades
    .slice(0, 20)
    .map((trade) => `
      <tr>
        <td data-label="时间">${trade.time}</td>
        <td data-label="方向" class="${trade.side === "buy" ? "positive" : "negative"}">${trade.side === "buy" ? "买入" : "卖出"}</td>
        <td data-label="股票">${trade.name} ${trade.symbol.toUpperCase()}</td>
        <td data-label="数量">${trade.qty}</td>
        <td data-label="价格">${formatNumber(trade.price)}</td>
        <td data-label="金额">${formatMoney(trade.amount)}</td>
      </tr>
    `)
    .join("");
}

function renderOrderPanel() {
  const quote = quoteMap.get(selectedSymbol);
  els.selectedSymbol.textContent = quote ? `${quote.name} ${quote.code}` : selectedSymbol?.toUpperCase() || "未选择";
  els.orderCode.value = selectedSymbol || "";
  const price = getOrderPrice();
  els.orderPrice.textContent = price ? formatMoney(price) : "--";
  els.submitOrder.classList.toggle("sell", orderSide === "sell");
}

function getOrderPrice() {
  const symbol = normalizeSymbol(els.orderCode.value) || selectedSymbol;
  const quote = quoteMap.get(symbol);
  if (!quote) return null;
  if (orderSide === "buy") return quote.ask1 || quote.ask || quote.price;
  return quote.bid1 || quote.bid || quote.price;
}

function setOrderSide(side) {
  orderSide = side;
  els.buyTab.classList.toggle("active", side === "buy");
  els.sellTab.classList.toggle("active", side === "sell");
  els.sellTab.classList.toggle("sell-active", side === "sell");
  els.submitOrder.textContent = side === "buy" ? "提交买入" : "提交卖出";
  renderOrderPanel();
}

function placeOrder() {
  const symbol = normalizeSymbol(els.orderCode.value);
  const quote = quoteMap.get(symbol);
  const qty = Number(els.orderQty.value);
  const price = getOrderPrice();

  if (!symbol || !quote || !price) return showToast("请先添加并等待该股票行情加载完成");
  if (!Number.isInteger(qty) || qty <= 0 || qty % 100 !== 0) return showToast("委托数量必须是 100 股的整数倍");

  const amount = Number((qty * price).toFixed(2));
  if (orderSide === "buy") {
    if (amount > state.cash) return showToast("可用资金不足");
    const existing = state.positions[symbol] || { symbol, qty: 0, avgCost: 0 };
    const newQty = existing.qty + qty;
    existing.avgCost = (existing.avgCost * existing.qty + amount) / newQty;
    existing.qty = newQty;
    state.positions[symbol] = existing;
    state.cash -= amount;
  } else {
    const existing = state.positions[symbol];
    if (!existing || existing.qty < qty) return showToast("持仓数量不足");
    existing.qty -= qty;
    state.cash += amount;
    if (existing.qty === 0) delete state.positions[symbol];
  }

  state.trades.unshift({
    side: orderSide,
    symbol,
    name: quote.name,
    qty,
    price,
    amount,
    time: new Date().toLocaleString("zh-CN", { hour12: false }),
  });
  if (!state.watchlist.includes(symbol)) state.watchlist.unshift(symbol);
  saveState();
  renderAll();
  showToast(`${orderSide === "buy" ? "买入" : "卖出"} ${quote.name} ${qty} 股已模拟成交`);
}

els.watchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const symbol = normalizeSymbol(els.watchInput.value);
  if (!symbol) return showToast("请输入有效的 A 股代码");
  if (!state.watchlist.includes(symbol)) state.watchlist.unshift(symbol);
  selectedSymbol = symbol;
  els.watchInput.value = "";
  saveState();
  renderAll();
  fetchQuotes();
  fetchSignals();
});

els.quoteBody.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const symbol = button.dataset.symbol;
  if (button.dataset.action === "select") {
    selectedSymbol = symbol;
  }
  if (button.dataset.action === "remove") {
    state.watchlist = state.watchlist.filter((item) => item !== symbol);
  }
  saveState();
  renderAll();
});

els.buyTab.addEventListener("click", () => setOrderSide("buy"));
els.sellTab.addEventListener("click", () => setOrderSide("sell"));
els.submitOrder.addEventListener("click", placeOrder);
els.refreshNow.addEventListener("click", fetchQuotes);
els.strategyMode.addEventListener("change", () => {
  state.strategy.mode = els.strategyMode.value;
  saveState();
  renderAll();
});
els.momentumThreshold.addEventListener("change", () => {
  state.strategy.momentumThreshold = Number(els.momentumThreshold.value);
  saveState();
  renderAll();
});
els.reversalThreshold.addEventListener("change", () => {
  state.strategy.reversalThreshold = Number(els.reversalThreshold.value);
  saveState();
  renderAll();
});
els.orderCode.addEventListener("change", () => {
  selectedSymbol = normalizeSymbol(els.orderCode.value) || selectedSymbol;
  if (selectedSymbol && !state.watchlist.includes(selectedSymbol)) state.watchlist.unshift(selectedSymbol);
  saveState();
  fetchQuotes();
  fetchSignals();
});

els.resetAccount.addEventListener("click", () => {
  if (!confirm("确定重置模拟账户？持仓和成交记录会清空。")) return;
  state.cash = STARTING_CASH;
  state.positions = {};
  state.trades = [];
  saveState();
  renderAll();
});

setOrderSide("buy");
renderAll();
fetchQuotes();
fetchSignals();
setInterval(fetchQuotes, POLL_MS);
setInterval(fetchSignals, 15000);
