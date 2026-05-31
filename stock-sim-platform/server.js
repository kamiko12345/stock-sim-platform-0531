const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const SIGNAL_FILE = process.env.SIGNAL_FILE || path.join(__dirname, "qlib", "signals", "latest.json");
const SINA_URL = "https://hq.sinajs.cn/list=";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
};

function send(res, status, body, contentType = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(body);
}

function normalizeSymbol(raw) {
  const value = String(raw || "").trim().toLowerCase();
  if (!value) return null;
  if (/^(sh|sz|bj)\d{6}$/.test(value)) return value;
  const match = value.match(/\d{6}/);
  if (!match) return null;
  const code = match[0];
  if (/^(5|6|9)/.test(code)) return `sh${code}`;
  if (/^(0|1|2|3)/.test(code)) return `sz${code}`;
  if (/^(4|8)/.test(code)) return `bj${code}`;
  return null;
}

function numberOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function readSignals() {
  try {
    const payload = JSON.parse(fs.readFileSync(SIGNAL_FILE, "utf8"));
    return {
      generatedAt: payload.generatedAt || null,
      model: payload.model || "unknown",
      horizon: payload.horizon || "unknown",
      signals: Array.isArray(payload.signals) ? payload.signals : [],
    };
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn(`Failed to read signal file: ${error.message}`);
    }
    return {
      generatedAt: null,
      model: "none",
      horizon: "none",
      signals: [],
    };
  }
}

function parseSinaQuote(symbol, line) {
  const quoted = line.match(/="(.*)";?/);
  if (!quoted || !quoted[1]) return null;
  const parts = quoted[1].split(",");
  if (parts.length < 32 || !parts[0]) return null;
  const previousClose = numberOrNull(parts[2]);
  const price = numberOrNull(parts[3]);
  const change = price != null && previousClose ? price - previousClose : 0;
  const changePct = previousClose ? (change / previousClose) * 100 : 0;

  return {
    symbol,
    code: symbol.slice(2),
    market: symbol.slice(0, 2).toUpperCase(),
    name: parts[0],
    open: numberOrNull(parts[1]),
    previousClose,
    price,
    high: numberOrNull(parts[4]),
    low: numberOrNull(parts[5]),
    bid: numberOrNull(parts[6]),
    ask: numberOrNull(parts[7]),
    volume: numberOrNull(parts[8]),
    amount: numberOrNull(parts[9]),
    bid1Volume: numberOrNull(parts[10]),
    bid1: numberOrNull(parts[11]),
    ask1Volume: numberOrNull(parts[20]),
    ask1: numberOrNull(parts[21]),
    date: parts[30],
    time: parts[31],
    change,
    changePct,
    source: "Sina Finance",
  };
}

async function getQuotes(symbols) {
  const unique = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))].slice(0, 60);
  if (!unique.length) return [];
  const response = await fetch(`${SINA_URL}${unique.join(",")}`, {
    headers: {
      Referer: "https://finance.sina.com.cn/",
      "User-Agent": "Mozilla/5.0 StockSim/1.0",
    },
  });
  if (!response.ok) {
    throw new Error(`行情源返回 HTTP ${response.status}`);
  }
  const buffer = await response.arrayBuffer();
  const text = new TextDecoder("gb18030").decode(buffer);
  return text
    .split("\n")
    .map((line) => {
      const symbol = line.match(/hq_str_([a-z]{2}\d{6})=/i)?.[1]?.toLowerCase();
      return symbol ? parseSinaQuote(symbol, line) : null;
    })
    .filter(Boolean);
}

async function routeApi(req, res, url) {
  if (url.pathname === "/api/quote") {
    try {
      const symbols = (url.searchParams.get("symbols") || "").split(",");
      const data = await getQuotes(symbols);
      send(res, 200, JSON.stringify({ ok: true, updatedAt: new Date().toISOString(), data }));
    } catch (error) {
      send(res, 502, JSON.stringify({ ok: false, error: error.message }));
    }
    return true;
  }

  if (url.pathname === "/api/health") {
    send(res, 200, JSON.stringify({ ok: true, time: new Date().toISOString() }));
    return true;
  }

  if (url.pathname === "/api/signals") {
    const payload = readSignals();
    const requested = new Set((url.searchParams.get("symbols") || "").split(",").map(normalizeSymbol).filter(Boolean));
    const signals = requested.size
      ? payload.signals.filter((signal) => requested.has(normalizeSymbol(signal.symbol)))
      : payload.signals;
    send(res, 200, JSON.stringify({ ok: true, ...payload, signals }));
    return true;
  }

  return false;
}

function serveStatic(req, res, url) {
  const pathname = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      send(res, 404, "Not found", "text/plain; charset=utf-8");
      return;
    }
    send(res, 200, data, mimeTypes[path.extname(filePath)] || "application/octet-stream");
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith("/api/") && (await routeApi(req, res, url))) return;
  serveStatic(req, res, url);
});

server.listen(PORT, HOST, () => {
  console.log(`A-share stock simulator listening on ${HOST}:${PORT}`);
  console.log(`Local preview: http://localhost:${PORT}`);
});
