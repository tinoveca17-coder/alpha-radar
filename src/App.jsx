import { useState, useEffect, useRef, useCallback } from "react";
import {
  Radar,
  Flame,
  Sparkles,
  TrendingUp,
  Star,
  LayoutGrid,
  Search,
  Bell,
  Settings,
  ArrowUp,
  ArrowDown,
  Activity,
  Zap,
  Wallet,
  AlertTriangle,
  Loader2,
  RefreshCw,
  Rocket,
  BarChart3,
  ShieldAlert,
  ChevronRight,
  X,
  BellOff,
  Volume2,
  VolumeX,
  SlidersHorizontal,
  Plus,
  Trash2,
  Crown,
  Lock,
} from "lucide-react";

/* ─────────────────────────────────────────────────────────────
   PALETTE
   ───────────────────────────────────────────────────────────── */
const C = {
  bg: "#07090C",
  panel: "#0C0F14",
  sidebar: "#0A0D11",
  card: "#0E1217",
  cardHover: "#11161D",
  row: "#0B0E13",
  rowHover: "#10141A",

  border: "rgba(255,255,255,0.05)",
  borderStrong: "rgba(255,255,255,0.10)",
  divider: "rgba(255,255,255,0.04)",

  text: "#ECEFF4",
  textMuted: "#8A93A1",
  textDim: "#5A6271",
  textFaint: "#3A414C",

  up: "#22C55E",
  upBg: "rgba(34, 197, 94, 0.10)",
  upGlow: "rgba(34, 197, 94, 0.18)",
  down: "#EF4444",
  downBg: "rgba(239, 68, 68, 0.10)",

  amber: "#F59E0B",
  amberBg: "rgba(245, 158, 11, 0.10)",
  star: "#EAB308",
};

const FONT_SANS =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
const FONT_MONO =
  "'JetBrains Mono', 'SF Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

const STROKE = 1.5;

/* ─────────────────────────────────────────────────────────────
   STORAGE
   ───────────────────────────────────────────────────────────── */
const WATCHLIST_KEY = "alpha-radar:watchlist";

function loadWatchlist() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((s) => typeof s === "string" && s.length > 0))
    );
  } catch (err) {
    console.warn("[Alpha Radar] Failed to read watchlist:", err);
    return [];
  }
}

function saveWatchlist(list) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WATCHLIST_KEY, JSON.stringify(list));
  } catch (err) {
    console.warn("[Alpha Radar] Failed to save watchlist:", err);
  }
}

const CUSTOM_RULES_KEY = "alpha-radar:custom-rules";

function loadCustomRules() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_RULES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Validate shape so a corrupt entry can't crash evaluation
    return parsed.filter(
      (r) =>
        r &&
        typeof r === "object" &&
        typeof r.id === "string" &&
        typeof r.metric === "string" &&
        ["volume", "momentumScore", "priceChange"].includes(r.metric) &&
        typeof r.threshold === "number" &&
        Number.isFinite(r.threshold)
    );
  } catch (err) {
    console.warn("[Alpha Radar] Failed to read custom rules:", err);
    return [];
  }
}

function saveCustomRules(rules) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CUSTOM_RULES_KEY, JSON.stringify(rules));
  } catch (err) {
    console.warn("[Alpha Radar] Failed to save custom rules:", err);
  }
}

const PRO_USER_KEY = "alpha-radar:is-pro-user";

function loadIsProUser() {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PRO_USER_KEY) === "true";
  } catch {
    return false;
  }
}

function saveIsProUser(value) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PRO_USER_KEY, value ? "true" : "false");
  } catch (err) {
    console.warn("[Alpha Radar] Failed to save pro flag:", err);
  }
}

// Tier limits — single source of truth for free-vs-pro restrictions
const FREE_LIMITS = {
  CUSTOM_RULES: 3,
};

/* ─────────────────────────────────────────────────────────────
   API + DATA TRANSFORM
   ───────────────────────────────────────────────────────────── */

const DEX_SEARCH_QUERIES = ["bonk", "dogwifhat", "popcat", "fartcoin", "pump", "ai16z"];
const DEX_API_BASE = "https://api.dexscreener.com/latest/dex/search?q=";
const DEX_PROFILES_API = "https://api.dexscreener.com/token-profiles/latest/v1";
const EXCLUDED_SYMBOLS = new Set(["SOL", "WSOL", "USDC", "USDT"]);

// Early Mover thresholds
const EARLY_MIN_VOLUME = 10_000;
const EARLY_MIN_LIQUIDITY = 10_000;

// Early Mover (current spec) = strong activity. Age requirement intentionally
// removed for now since pairCreatedAt is unreliable across Dexscreener results.
function isEarlyMover(pair) {
  const volume = Number(pair?.volume?.h24) || 0;
  const liquidity = Number(pair?.liquidity?.usd) || 0;
  return volume > EARLY_MIN_VOLUME && liquidity > EARLY_MIN_LIQUIDITY;
}

// Momentum thresholds for the High Momentum filter
const MOMENTUM_HIGH_THRESHOLD = 70;

// Momentum Score (0–100): blends volume, liquidity, and 24h price change.
// Logarithmic scaling on $ values keeps small caps from being crushed by
// blue-chip volume figures. Price change is bounded so a +1000% pump can't
// dominate a token with no liquidity.
function computeMomentumScore(pair) {
  const volume = Number(pair?.volume?.h24) || 0;
  const liquidity = Number(pair?.liquidity?.usd) || 0;
  const change = Number(pair?.priceChange?.h24) || 0;

  // Volume contribution (0–40):
  //   $1K → ~7,  $10K → ~13,  $100K → ~20,  $1M → ~26,  $10M+ → ~33,  $100M+ → 40
  const volumeScore = Math.max(0, Math.min(40, Math.log10(volume + 1) * 6.5));

  // Liquidity contribution (0–30):
  //   $1K → ~5,  $10K → ~10,  $100K → ~15,  $1M → ~20,  $10M+ → ~25
  const liquidityScore = Math.max(0, Math.min(30, Math.log10(liquidity + 1) * 5));

  // Price change contribution (0–30):
  //   centered at 50% (neutral), each ±5% of change shifts ±3 points,
  //   clamped so extreme moves don't break the scale.
  const changeScore = Math.max(0, Math.min(30, 15 + change * 0.6));

  return Math.round(
    Math.max(0, Math.min(100, volumeScore + liquidityScore + changeScore))
  );
}

// Format USD with smart precision
function formatPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return "—";
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 4 })}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  if (n >= 0.0001) return `$${n.toFixed(6)}`;
  return `$${n.toFixed(8)}`;
}

function formatCompact(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return "—";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function formatAge(createdAt) {
  if (!createdAt || !Number.isFinite(Number(createdAt))) return "—";
  const ms = Date.now() - Number(createdAt);
  if (ms < 0) return "—";
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);
  if (years >= 1) return `${years}y`;
  if (months >= 1) return `${months}mo`;
  if (days >= 1) return `${days}d`;
  if (hours >= 1) return `${hours}h`;
  if (minutes >= 1) return `${minutes}m`;
  return "<1m";
}

// Hot/New/Trending so existing filters keep working
function deriveStatus(pair) {
  const createdAt = Number(pair.pairCreatedAt);
  if (createdAt) {
    const ageDays = (Date.now() - createdAt) / (1000 * 60 * 60 * 24);
    if (ageDays < 7) return "New";
  }
  const change24 = Number(pair.priceChange?.h24);
  if (Number.isFinite(change24) && Math.abs(change24) >= 20) return "Hot";
  return "Trending";
}

// Alpha Signal — single label per token, evaluated in priority order.
// Liquidity risk is checked FIRST so a thin-liquidity pumper gets flagged
// instead of a misleading "High Momentum" stamp.
const LOW_LIQ_THRESHOLD = 5_000;

const ALPHA_SIGNALS = {
  HIGH_MOMENTUM: {
    id: "HIGH_MOMENTUM",
    label: "High Momentum",
    short: "HIGH MOMENTUM",
    color: "#22C55E",
    bg: "rgba(34, 197, 94, 0.10)",
    border: "rgba(34, 197, 94, 0.28)",
  },
  EARLY_MOVER: {
    id: "EARLY_MOVER",
    label: "Early Mover",
    short: "EARLY MOVER",
    color: "#06B6D4",
    bg: "rgba(6, 182, 212, 0.10)",
    border: "rgba(6, 182, 212, 0.28)",
  },
  LOW_LIQ_RISK: {
    id: "LOW_LIQ_RISK",
    label: "Low Liquidity Risk",
    short: "LOW LIQ",
    color: "#EF4444",
    bg: "rgba(239, 68, 68, 0.10)",
    border: "rgba(239, 68, 68, 0.28)",
  },
  WATCH_ONLY: {
    id: "WATCH_ONLY",
    label: "Watch Only",
    short: "WATCH",
    color: "#8A93A1",
    bg: "rgba(138, 147, 161, 0.08)",
    border: "rgba(138, 147, 161, 0.22)",
  },
};

function getAlphaSignal(pair, momentumScore) {
  const liquidity = Number(pair?.liquidity?.usd) || 0;
  const volume = Number(pair?.volume?.h24) || 0;

  // 1. Risk first — protect against misleading "momentum" on thin pools
  if (liquidity > 0 && liquidity < LOW_LIQ_THRESHOLD) {
    return ALPHA_SIGNALS.LOW_LIQ_RISK;
  }
  // 2. Strong score wins next
  if (momentumScore >= MOMENTUM_HIGH_THRESHOLD) {
    return ALPHA_SIGNALS.HIGH_MOMENTUM;
  }
  // 3. Activity threshold
  if (volume > EARLY_MIN_VOLUME && liquidity > EARLY_MIN_LIQUIDITY) {
    return ALPHA_SIGNALS.EARLY_MOVER;
  }
  // 4. Fallback
  return ALPHA_SIGNALS.WATCH_ONLY;
}

// Live Opportunity Alerts — surface time-sensitive token signals.
// Each alert references one token + one rule.
const ALERT_TYPES = {
  VOLUME_SURGE: {
    id: "VOLUME_SURGE",
    label: "Volume surge",
    tone: "positive",
  },
  PRICE_SURGE: {
    id: "PRICE_SURGE",
    label: "Price surge",
    tone: "neutral", // colored by direction at render time
  },
  LOW_LIQ_RISK: {
    id: "LOW_LIQ_RISK",
    label: "Low liquidity risk",
    tone: "negative",
  },
  CUSTOM: {
    id: "CUSTOM",
    label: "Custom alert",
    tone: "info", // teal — distinct from the system signals
  },
};

// Custom rule metric definitions — single source of truth for label + format
const CUSTOM_METRICS = {
  volume: {
    label: "Volume 24h",
    short: "volume",
    unit: "$",
    placeholder: "50000",
    // Read raw value from a token
    read: (t) => t._rawVolume || 0,
    format: (v) => formatCompact(v),
  },
  momentumScore: {
    label: "Momentum Score",
    short: "momentum",
    unit: "",
    placeholder: "70",
    read: (t) => t.momentumScore || 0,
    format: (v) => `${Math.round(v)}/100`,
  },
  priceChange: {
    label: "24h Change",
    short: "price change",
    unit: "%",
    placeholder: "20",
    read: (t) => t.changeNum || 0,
    format: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`,
  },
};

// Change-detection thresholds
const CHANGE_THRESHOLDS = {
  VOLUME_INCREASE_PCT: 20, // alert when volume jumps 20%+ between snapshots
  PRICE_DELTA_PCT: 10, // alert when 24h-change shifts by 10pp+ between snapshots
  LOW_LIQ: 5_000, // alert when liquidity newly drops below this
};

// Quantize a change into buckets so the same magnitude doesn't keep re-firing
// every refresh. e.g. 22% → 20, 47% → 40, 91% → 80. New jumps create new alerts.
function bucketize(value) {
  return Math.floor(Math.abs(value) / 20) * 20;
}

// Diff current tokens against previous snapshot. Returns alerts for tokens
// whose volume / price-change / liquidity-state shifted significantly.
function diffAlerts(tokens, prevSnapshot, now) {
  if (!prevSnapshot || prevSnapshot.size === 0) return [];

  const out = [];
  for (const t of tokens) {
    const prev = prevSnapshot.get(t.address);
    if (!prev) continue; // new token — skip on first appearance to avoid bulk-firing

    const vol = t._rawVolume || 0;
    const prevVol = prev.volume || 0;
    const change = t.changeNum || 0;
    const prevChange = prev.priceChange || 0;
    const liq = t._rawLiquidity || 0;
    const prevLiq = prev.liquidity || 0;

    // Volume surge: % increase between snapshots
    if (prevVol > 0 && vol > prevVol) {
      const pct = ((vol - prevVol) / prevVol) * 100;
      if (pct >= CHANGE_THRESHOLDS.VOLUME_INCREASE_PCT) {
        out.push({
          id: `${t.address}-VOLUME_SURGE-${bucketize(pct)}-${now}`,
          dedupeKey: `${t.address}-VOLUME_SURGE-${bucketize(pct)}`,
          type: ALERT_TYPES.VOLUME_SURGE,
          token: t,
          reason: `Volume up ${pct.toFixed(0)}% (${formatCompact(vol)})`,
          createdAt: now,
        });
      }
    }

    // Price surge: shift in 24h-change between snapshots
    const delta = change - prevChange;
    if (Math.abs(delta) >= CHANGE_THRESHOLDS.PRICE_DELTA_PCT) {
      const direction = delta >= 0 ? "up" : "down";
      out.push({
        id: `${t.address}-PRICE_SURGE-${bucketize(delta)}-${direction}-${now}`,
        dedupeKey: `${t.address}-PRICE_SURGE-${bucketize(delta)}-${direction}`,
        type: ALERT_TYPES.PRICE_SURGE,
        token: t,
        reason: `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% shift in 24h change`,
        direction,
        createdAt: now,
      });
    }

    // Liquidity risk: newly crossed below threshold
    if (
      liq > 0 &&
      liq < CHANGE_THRESHOLDS.LOW_LIQ &&
      prevLiq >= CHANGE_THRESHOLDS.LOW_LIQ
    ) {
      out.push({
        id: `${t.address}-LOW_LIQ_RISK-${now}`,
        dedupeKey: `${t.address}-LOW_LIQ_RISK`,
        type: ALERT_TYPES.LOW_LIQ_RISK,
        token: t,
        reason: `Liquidity dropped to ${formatCompact(liq)}`,
        createdAt: now,
      });
    }
  }
  return out;
}

// Build a minimal snapshot from current tokens for diffing on next tick.
// Evaluate user-defined rules against current tokens. Crossing detection:
// only fire when a token's metric is now above the threshold AND was below
// last time we checked. Same-state holds don't re-fire. activeHits is a
// ref-backed Set of "ruleId|address" keys we've already alerted on; entries
// are removed when the metric falls back below threshold so the alert can
// re-fire on a future re-cross.
function evaluateCustomRules(tokens, rules, activeHits, now) {
  if (!rules || rules.length === 0) return [];

  const out = [];
  // Track which keys are still active this tick — anything missing gets cleared
  const stillActive = new Set();

  for (const rule of rules) {
    const metric = CUSTOM_METRICS[rule.metric];
    if (!metric) continue;
    const threshold = Number(rule.threshold);
    if (!Number.isFinite(threshold)) continue;

    for (const t of tokens) {
      const value = metric.read(t);
      if (!Number.isFinite(value)) continue;
      const key = `${rule.id}|${t.address}`;

      if (value > threshold) {
        stillActive.add(key);
        // Was the rule already firing for this token? Skip; otherwise emit.
        if (activeHits.has(key)) continue;
        out.push({
          id: `${key}-${now}`,
          dedupeKey: key, // shares the dedupe namespace with other alerts
          type: ALERT_TYPES.CUSTOM,
          token: t,
          reason: `${t.symbol} ${metric.short} exceeded ${metric.format(threshold)}`,
          createdAt: now,
          ruleId: rule.id,
          metric: rule.metric,
        });
      }
    }
  }

  // Reset state for tokens that fell back below threshold so they can re-trigger
  for (const key of Array.from(activeHits)) {
    if (!stillActive.has(key)) activeHits.delete(key);
  }
  // Mark this tick's hits as active for next time
  for (const key of stillActive) activeHits.add(key);

  return out;
}

function buildSnapshot(tokens) {
  const map = new Map();
  for (const t of tokens) {
    if (!t.address) continue;
    map.set(t.address, {
      volume: t._rawVolume || 0,
      priceChange: t.changeNum || 0,
      liquidity: t._rawLiquidity || 0,
    });
  }
  return map;
}

// Format relative time for alert timestamps
function formatRelativeTime(createdAt, now) {
  const diff = Math.max(0, now - createdAt);
  if (diff < 5_000) return "Just now";
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ago`;
}

// Subtle two-tone "blip" via Web Audio. No asset file, easy to mute.
let _audioCtx = null;
function getAudioCtx() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!_audioCtx) {
    try {
      _audioCtx = new Ctx();
    } catch {
      _audioCtx = null;
    }
  }
  return _audioCtx;
}

function playAlertSound() {
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    // Resume if suspended (some browsers gate audio behind user gesture)
    if (ctx.state === "suspended") ctx.resume();

    const tone = (freq, startOffset, duration) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;

      const t0 = ctx.currentTime + startOffset;
      const t1 = t0 + duration;
      // Quick attack, gentle release. Peak gain kept low for restraint.
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(0.06, t0 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t1);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t1 + 0.02);
    };

    // Two ascending tones — short and unobtrusive
    tone(660, 0, 0.08);
    tone(880, 0.07, 0.1);
  } catch (err) {
    console.warn("[Alpha Radar] Audio playback failed:", err);
  }
}

function transformPair(pair, profileIconByAddress) {
  const change24 = Number(pair.priceChange?.h24) || 0;
  const positive = change24 >= 0;
  const baseAddress = pair.baseToken?.address;
  const profileIcon =
    baseAddress && profileIconByAddress
      ? profileIconByAddress.get(baseAddress.toLowerCase())
      : null;

  const momentumScore = computeMomentumScore(pair);
  const alphaSignal = getAlphaSignal(pair, momentumScore);

  return {
    id: `${pair.chainId}-${pair.pairAddress}`,
    address: baseAddress || "",
    name: pair.baseToken?.name || pair.baseToken?.symbol || "Unknown",
    symbol: pair.baseToken?.symbol || "—",
    imageUrl: pair.info?.imageUrl || profileIcon || null,
    pairUrl: pair.url || null,
    price: formatPrice(pair.priceUsd),
    volume: formatCompact(pair.volume?.h24),
    liquidity: formatCompact(pair.liquidity?.usd),
    age: formatAge(pair.pairCreatedAt),
    status: deriveStatus(pair),
    early: isEarlyMover(pair),
    momentumScore,
    alphaSignal,
    change: `${positive ? "+" : ""}${change24.toFixed(2)}%`,
    changeNum: change24,
    changePositive: positive,
    _rawVolume: Number(pair.volume?.h24) || 0,
    _rawLiquidity: Number(pair.liquidity?.usd) || 0,
    _rawCreatedAt: Number(pair.pairCreatedAt) || 0,
  };
}

const menuItems = [
  { id: "All", label: "All", Icon: LayoutGrid },
  { id: "Hot", label: "Hot", Icon: Flame },
  { id: "New", label: "New", Icon: Sparkles },
  { id: "Early", label: "Early Movers", Icon: Rocket },
  { id: "HighMomentum", label: "High Momentum", Icon: Zap },
  { id: "Trending", label: "Trending", Icon: TrendingUp },
  { id: "Watchlist", label: "Watchlist", Icon: Star },
];

/* ─────────────────────────────────────────────────────────────
   COMPONENTS
   ───────────────────────────────────────────────────────────── */

function TokenLogo({ src, symbol, size = 32, hover = false }) {
  const [errored, setErrored] = useState(false);
  // Reset error if src changes
  useEffect(() => {
    setErrored(false);
  }, [src]);

  const initials = (symbol || "?").replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase();
  const showImage = src && !errored;

  // Deterministic hue per symbol so fallbacks read as distinct
  const hue = (() => {
    let h = 0;
    for (let i = 0; i < symbol.length; i++) h = (h * 31 + symbol.charCodeAt(i)) >>> 0;
    return h % 360;
  })();

  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        flexShrink: 0,
        transform: hover ? "scale(1.1)" : "scale(1)",
        transition: "transform 0.22s cubic-bezier(0.4, 0, 0.2, 1)",
        willChange: "transform",
      }}
    >
      {/* Glow ring — sits behind the logo, fades in on hover */}
      <div
        style={{
          position: "absolute",
          inset: -3,
          borderRadius: "50%",
          background: `radial-gradient(circle, rgba(34, 197, 94, 0.22) 0%, rgba(34, 197, 94, 0) 70%)`,
          opacity: hover ? 1 : 0,
          transition: "opacity 0.22s ease",
          pointerEvents: "none",
        }}
      />
      {/* Logo body */}
      <div
        style={{
          position: "relative",
          width: size,
          height: size,
          borderRadius: "50%",
          background: showImage
            ? C.row
            : `linear-gradient(135deg, hsl(${hue}, 18%, 18%), hsl(${hue}, 14%, 11%))`,
          border: `1px solid ${hover ? "rgba(255,255,255,0.18)" : C.borderStrong}`,
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: hover
            ? "inset 0 0 0 1px rgba(255,255,255,0.04), 0 0 0 1px rgba(34, 197, 94, 0.18)"
            : "inset 0 0 0 1px rgba(255,255,255,0.02)",
          transition: "border-color 0.22s ease, box-shadow 0.22s ease",
        }}
      >
        {showImage ? (
          <img
            src={src}
            alt={symbol}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setErrored(true)}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              display: "block",
            }}
          />
        ) : (
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: size <= 24 ? 8.5 : 9.5,
              fontWeight: 700,
              color: C.text,
              letterSpacing: "0.02em",
              opacity: 0.9,
            }}
          >
            {initials}
          </span>
        )}
      </div>
    </div>
  );
}

function EarlyBadge({ size = "sm" }) {
  const teal = "#06B6D4";
  return (
    <span
      title="Early Mover: strong activity, recent or unknown age"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 3,
        padding: size === "sm" ? "1px 5px" : "2px 6px",
        borderRadius: 3,
        background: "rgba(6, 182, 212, 0.10)",
        border: `1px solid rgba(6, 182, 212, 0.28)`,
        color: teal,
        fontSize: size === "sm" ? 8.5 : 9,
        fontWeight: 600,
        letterSpacing: "0.1em",
        textTransform: "uppercase",
        fontFamily: FONT_MONO,
        lineHeight: 1.2,
        flexShrink: 0,
      }}
    >
      <Rocket size={size === "sm" ? 8 : 9} strokeWidth={2.25} color={teal} />
      Early
    </span>
  );
}

function StatusDot({ status, compact = false }) {
  const map = { Hot: C.amber, New: "#60A5FA", Trending: C.up };
  const color = map[status] || C.up;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        fontSize: compact ? 9 : 9.5,
        color: C.textMuted,
        fontFamily: FONT_MONO,
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        fontWeight: 500,
      }}
    >
      <span
        style={{
          width: 5,
          height: 5,
          borderRadius: "50%",
          background: color,
          flexShrink: 0,
        }}
      />
      {status}
    </span>
  );
}

function StarButton({ saved, onClick, size = 24 }) {
  const [hover, setHover] = useState(false);
  const handleClick = (e) => {
    e.stopPropagation();
    onClick();
  };
  return (
    <button
      onClick={handleClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      aria-label={saved ? "Remove from watchlist" : "Add to watchlist"}
      title={saved ? "Remove from watchlist" : "Add to watchlist"}
      style={{
        width: size,
        height: size,
        borderRadius: 4,
        background: hover ? "rgba(255,255,255,0.04)" : "transparent",
        border: "none",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        transition: "all 0.12s ease",
        flexShrink: 0,
        padding: 0,
      }}
    >
      <Star
        size={12}
        strokeWidth={STROKE}
        color={saved ? C.star : hover ? C.text : C.textDim}
        fill={saved ? C.star : "none"}
      />
    </button>
  );
}

function AlphaSignalTag({ signal, compact = false }) {
  if (!signal) return null;
  return (
    <span
      title={signal.label}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: compact ? "2px 7px" : "3px 9px",
        borderRadius: 3,
        background: signal.bg,
        border: `1px solid ${signal.border}`,
        color: signal.color,
        fontSize: compact ? 9.5 : 10,
        fontWeight: 600,
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        fontFamily: FONT_MONO,
        lineHeight: 1.2,
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          width: 4,
          height: 4,
          borderRadius: "50%",
          background: signal.color,
          flexShrink: 0,
        }}
      />
      {compact ? signal.short : signal.label}
    </span>
  );
}

function MomentumCell({ score }) {
  const n = Math.max(0, Math.min(100, Number(score) || 0));
  // Color tier: ≥70 green, ≥40 amber, else red — matches HighMomentum threshold
  const color = n >= 70 ? C.up : n >= 40 ? C.amber : C.down;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 8,
      }}
    >
      <div
        style={{
          width: 44,
          height: 4,
          borderRadius: 2,
          background: "rgba(255,255,255,0.05)",
          overflow: "hidden",
          flexShrink: 0,
        }}
      >
        <div
          style={{
            width: `${n}%`,
            height: "100%",
            background: color,
            opacity: 0.85,
            transition: "width 0.3s ease",
          }}
        />
      </div>
      <span
        style={{
          fontFamily: FONT_MONO,
          fontSize: 11.5,
          color,
          fontVariantNumeric: "tabular-nums",
          fontWeight: 600,
          minWidth: 20,
          textAlign: "right",
        }}
      >
        {n}
      </span>
    </div>
  );
}

function ChangePill({ token }) {
  const accent = token.changePositive ? C.up : C.down;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 3,
        color: accent,
        fontFamily: FONT_MONO,
        fontSize: 12,
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {token.changePositive ? (
        <ArrowUp size={10} strokeWidth={2.25} color={accent} />
      ) : (
        <ArrowDown size={10} strokeWidth={2.25} color={accent} />
      )}
      {token.change.replace(/^[+-]/, "")}
    </span>
  );
}

// Shared grid template — keeps header, rows, and skeleton aligned.
// Token column is the elastic anchor; numeric columns are proportional.
// minmax() on the elastic columns prevents cramping at narrow widths.
const GRID_TEMPLATE =
  "32px minmax(220px, 1.6fr) minmax(110px, 1fr) minmax(80px, 0.7fr) minmax(110px, 1fr) minmax(110px, 1fr) minmax(110px, 0.85fr) minmax(70px, 0.6fr) minmax(140px, 1fr)";
const GRID_GAP = "20px";

function TableHeader() {
  const cell = (label, align = "right") => (
    <div
      style={{
        textAlign: align,
        fontSize: 9.5,
        fontWeight: 500,
        letterSpacing: "0.1em",
        textTransform: "uppercase",
        color: C.textDim,
        fontFamily: FONT_MONO,
      }}
    >
      {label}
    </div>
  );
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: GRID_TEMPLATE,
        columnGap: GRID_GAP,
        alignItems: "center",
        padding: "10px 24px",
        background: C.panel,
        borderBottom: `1px solid ${C.border}`,
        position: "sticky",
        top: 0,
        zIndex: 2,
      }}
    >
      <div /> {/* star column spacer */}
      {cell("Token", "left")}
      {cell("Price")}
      {cell("24h")}
      {cell("Volume")}
      {cell("Liquidity")}
      {cell("Momentum")}
      {cell("Age")}
      {cell("Signal")}
    </div>
  );
}

function TokenRow({ token, index, isSaved, onToggleWatchlist, onSelect }) {
  const [visible, setVisible] = useState(false);
  const [hover, setHover] = useState(false);

  useEffect(() => {
    setVisible(false);
    const t = setTimeout(() => setVisible(true), Math.min(index * 18, 360));
    return () => clearTimeout(t);
  }, [index, token.id]);

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => onSelect && onSelect(token)}
      style={{
        display: "grid",
        gridTemplateColumns: GRID_TEMPLATE,
        columnGap: GRID_GAP,
        alignItems: "center",
        padding: "11px 24px",
        background: hover ? C.rowHover : "transparent",
        borderBottom: `1px solid ${C.divider}`,
        transition:
          "background 0.18s ease, opacity 0.3s ease, transform 0.3s ease, box-shadow 0.18s ease",
        opacity: visible ? 1 : 0,
        transform: visible ? "translateY(0)" : "translateY(3px)",
        cursor: "pointer",
        position: "relative",
        boxShadow: hover ? `inset 0 0 0 1px ${C.border}` : "none",
      }}
    >
      {isSaved && (
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: 2,
            background: C.star,
            opacity: 0.65,
          }}
        />
      )}

      {/* Star */}
      <div style={{ display: "flex", justifyContent: "center" }}>
        <StarButton saved={isSaved} onClick={onToggleWatchlist} />
      </div>

      {/* Token: logo + name + symbol */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          minWidth: 0,
        }}
      >
        <TokenLogo src={token.imageUrl} symbol={token.symbol} size={32} hover={hover} />
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: C.text,
                letterSpacing: "-0.01em",
                lineHeight: 1.15,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={token.symbol}
            >
              {token.symbol}
            </span>
            {token.early && <EarlyBadge size="sm" />}
          </div>
          <div
            style={{
              fontSize: 11,
              color: C.textDim,
              lineHeight: 1.2,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={token.name}
          >
            {token.name}
          </div>
        </div>
      </div>

      {/* Price */}
      <div
        style={{
          textAlign: "right",
          fontFamily: FONT_MONO,
          fontSize: 12.5,
          color: C.text,
          fontVariantNumeric: "tabular-nums",
          fontWeight: 500,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {token.price}
      </div>

      {/* 24h change */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
        }}
      >
        <ChangePill token={token} />
      </div>

      {/* Volume */}
      <div
        style={{
          textAlign: "right",
          fontFamily: FONT_MONO,
          fontSize: 12,
          color: C.textMuted,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {token.volume}
      </div>

      {/* Liquidity */}
      <div
        style={{
          textAlign: "right",
          fontFamily: FONT_MONO,
          fontSize: 12,
          color: C.textMuted,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {token.liquidity}
      </div>

      {/* Momentum */}
      <MomentumCell score={token.momentumScore} />

      {/* Age */}
      <div
        style={{
          textAlign: "right",
          fontFamily: FONT_MONO,
          fontSize: 11.5,
          color: C.textDim,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {token.age}
      </div>

      {/* Signal */}
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
        }}
      >
        <AlphaSignalTag signal={token.alphaSignal} compact />
      </div>
    </div>
  );
}

function RadarPickCard({ token, rank, isSaved, onToggleWatchlist, onSelect }) {
  const [hover, setHover] = useState(false);
  const accent = token.changePositive ? C.up : C.down;

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => onSelect && onSelect(token)}
      style={{
        position: "relative",
        flex: 1,
        minWidth: 0,
        padding: "16px 18px",
        borderRadius: 10,
        // Glass — subtle dark gradient, not a solid block
        background:
          "linear-gradient(180deg, rgba(255,255,255,0.025) 0%, rgba(255,255,255,0.01) 100%)",
        border: `1px solid ${
          hover ? "rgba(34, 197, 94, 0.22)" : "rgba(255,255,255,0.07)"
        }`,
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
        boxShadow: hover
          ? "0 1px 0 rgba(255,255,255,0.04) inset, 0 12px 32px -16px rgba(34, 197, 94, 0.35)"
          : "0 1px 0 rgba(255,255,255,0.03) inset, 0 8px 22px -14px rgba(0,0,0,0.6)",
        transition: "border-color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease",
        transform: hover ? "translateY(-1px)" : "translateY(0)",
        overflow: "hidden",
        cursor: "pointer",
      }}
    >
      {/* Subtle radial glow behind the rank — only the #1 pick gets a slight green wash */}
      {rank === 1 && (
        <div
          style={{
            position: "absolute",
            top: -40,
            right: -40,
            width: 160,
            height: 160,
            background:
              "radial-gradient(circle, rgba(34, 197, 94, 0.08) 0%, rgba(34, 197, 94, 0) 70%)",
            pointerEvents: "none",
          }}
        />
      )}

      {/* Header row: rank · alpha signal · star */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 12,
          position: "relative",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              fontFamily: FONT_MONO,
              fontSize: 9.5,
              fontWeight: 600,
              color: C.textDim,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
            }}
          >
            #{rank} Pick
          </span>
          <AlphaSignalTag signal={token.alphaSignal} compact />
        </div>
        <StarButton saved={isSaved} onClick={onToggleWatchlist} size={26} />
      </div>

      {/* Identity row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginBottom: 14,
          position: "relative",
        }}
      >
        <TokenLogo src={token.imageUrl} symbol={token.symbol} size={40} hover={hover} />
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
          <div
            style={{
              fontSize: 16,
              fontWeight: 600,
              color: C.text,
              letterSpacing: "-0.015em",
              lineHeight: 1.1,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={token.symbol}
          >
            {token.symbol}
          </div>
          <div
            style={{
              fontSize: 11.5,
              color: C.textDim,
              lineHeight: 1.2,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={token.name}
          >
            {token.name}
          </div>
        </div>
      </div>

      {/* Stats grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: "10px 14px",
          paddingTop: 12,
          borderTop: `1px solid ${C.divider}`,
          position: "relative",
        }}
      >
        {/* Price */}
        <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
          <div
            style={{
              fontSize: 9,
              color: C.textDim,
              fontFamily: FONT_MONO,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              fontWeight: 500,
            }}
          >
            Price
          </div>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 13,
              color: C.text,
              fontWeight: 600,
              fontVariantNumeric: "tabular-nums",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {token.price}
          </div>
        </div>

        {/* 24h */}
        <div style={{ display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-end" }}>
          <div
            style={{
              fontSize: 9,
              color: C.textDim,
              fontFamily: FONT_MONO,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              fontWeight: 500,
            }}
          >
            24h
          </div>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              fontFamily: FONT_MONO,
              fontSize: 13,
              color: accent,
              fontWeight: 600,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {token.changePositive ? (
              <ArrowUp size={11} strokeWidth={2.25} color={accent} />
            ) : (
              <ArrowDown size={11} strokeWidth={2.25} color={accent} />
            )}
            {token.change.replace(/^[+-]/, "")}
          </div>
        </div>

        {/* Volume */}
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div
            style={{
              fontSize: 9,
              color: C.textDim,
              fontFamily: FONT_MONO,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              fontWeight: 500,
            }}
          >
            Volume
          </div>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 12,
              color: C.textMuted,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {token.volume}
          </div>
        </div>

        {/* Liquidity */}
        <div style={{ display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-end" }}>
          <div
            style={{
              fontSize: 9,
              color: C.textDim,
              fontFamily: FONT_MONO,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              fontWeight: 500,
            }}
          >
            Liquidity
          </div>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 12,
              color: C.textMuted,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {token.liquidity}
          </div>
        </div>

        {/* Momentum bar — full width across both columns */}
        <div style={{ gridColumn: "1 / -1", marginTop: 4 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 5,
            }}
          >
            <span
              style={{
                fontSize: 9,
                color: C.textDim,
                fontFamily: FONT_MONO,
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                fontWeight: 500,
              }}
            >
              Momentum
            </span>
            <span
              style={{
                fontFamily: FONT_MONO,
                fontSize: 12,
                color: token.momentumScore >= 70 ? C.up : C.textMuted,
                fontVariantNumeric: "tabular-nums",
                fontWeight: 600,
              }}
            >
              {token.momentumScore}
              <span style={{ color: C.textFaint, fontWeight: 400 }}>/100</span>
            </span>
          </div>
          <div
            style={{
              height: 4,
              background: "rgba(255,255,255,0.05)",
              borderRadius: 2,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${token.momentumScore}%`,
                height: "100%",
                background:
                  token.momentumScore >= 70
                    ? `linear-gradient(90deg, ${C.up}, #16a34a)`
                    : C.amber,
                opacity: 0.9,
                transition: "width 0.4s ease",
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function AlertCard({ alert, now, onSelect }) {
  const [hover, setHover] = useState(false);
  const { type, token, reason, direction, createdAt } = alert;

  // Fresh window — drives both the NEW badge and the glow ring
  const isFresh = now - createdAt < 2000;

  // Tone → color. PRICE_SURGE flips by direction so a -10pp shift reads red.
  const effectiveTone =
    type.tone === "neutral"
      ? direction === "down"
        ? "negative"
        : "positive"
      : type.tone;

  const TEAL = "#06B6D4";
  const accent =
    effectiveTone === "positive"
      ? C.up
      : effectiveTone === "negative"
      ? C.down
      : effectiveTone === "info"
      ? TEAL
      : C.textMuted;

  const tintBg =
    effectiveTone === "positive"
      ? "rgba(34, 197, 94, 0.04)"
      : effectiveTone === "negative"
      ? "rgba(239, 68, 68, 0.04)"
      : effectiveTone === "info"
      ? "rgba(6, 182, 212, 0.05)"
      : "rgba(255,255,255,0.02)";

  // Pick a distinctive icon per alert type
  const TypeIcon =
    type.id === "VOLUME_SURGE"
      ? BarChart3
      : type.id === "PRICE_SURGE"
      ? direction === "down"
        ? ArrowDown
        : ArrowUp
      : type.id === "CUSTOM"
      ? SlidersHorizontal
      : ShieldAlert;

  // Compose hover + fresh-glow shadows
  const baseShadow = "0 1px 0 rgba(255,255,255,0.02) inset";
  const hoverShadow = `0 1px 0 rgba(255,255,255,0.03) inset, 0 6px 18px -10px ${accent}40`;
  const freshShadow = `0 0 0 1px ${accent}33, 0 0 24px -4px ${accent}55`;
  const boxShadow = isFresh
    ? freshShadow
    : hover
    ? hoverShadow
    : baseShadow;

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={() => onSelect && onSelect(token)}
      className="ar-alert-enter"
      style={{
        flexShrink: 0,
        width: 280,
        padding: "10px 12px",
        borderRadius: 8,
        background: `linear-gradient(180deg, ${tintBg} 0%, rgba(255,255,255,0.012) 100%)`,
        border: `1px solid ${
          isFresh ? `${accent}55` : hover ? `${accent}33` : "rgba(255,255,255,0.06)"
        }`,
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        boxShadow,
        transition:
          "border-color 0.6s ease, box-shadow 0.6s ease, transform 0.18s ease",
        transform: hover ? "translateY(-1px)" : "translateY(0)",
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {/* Top row: type label + timestamp */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            color: accent,
            fontFamily: FONT_MONO,
            fontSize: 9.5,
            fontWeight: 600,
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            lineHeight: 1.2,
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          <TypeIcon size={11} strokeWidth={2} color={accent} />
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {type.label}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {isFresh && (
            <span
              style={{
                padding: "1px 5px",
                borderRadius: 3,
                background: `${accent}20`,
                border: `1px solid ${accent}55`,
                color: accent,
                fontFamily: FONT_MONO,
                fontSize: 8.5,
                fontWeight: 700,
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                lineHeight: 1.4,
                // Soft fade-out as the freshness window expires
                transition: "opacity 0.4s ease",
              }}
            >
              New
            </span>
          )}
          <span
            style={{
              fontSize: 9.5,
              color: C.textDim,
              fontFamily: FONT_MONO,
              letterSpacing: "0.04em",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {formatRelativeTime(createdAt, now)}
          </span>
        </div>
      </div>

      {/* Bottom row: token + reason */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          minWidth: 0,
        }}
      >
        <TokenLogo src={token.imageUrl} symbol={token.symbol} size={28} hover={hover} />
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 1, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <span
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                color: C.text,
                letterSpacing: "-0.01em",
                lineHeight: 1.15,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={token.symbol}
            >
              {token.symbol}
            </span>
            <span
              style={{
                fontSize: 10.5,
                color: C.textDim,
                lineHeight: 1.2,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                flex: 1,
                minWidth: 0,
              }}
              title={token.name}
            >
              {token.name}
            </span>
          </div>
          <div
            style={{
              fontSize: 11,
              color: accent,
              fontFamily: FONT_MONO,
              fontVariantNumeric: "tabular-nums",
              letterSpacing: "-0.005em",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {reason}
          </div>
        </div>
      </div>
    </div>
  );
}

function LiveAlerts({ alerts, now, unreadCount, onMarkRead, onSelect }) {
  if (!alerts || alerts.length === 0) return null;
  return (
    <div
      style={{
        padding: "14px 24px 14px",
        borderBottom: `1px solid ${C.border}`,
        background: C.panel,
      }}
    >
      <div
        onClick={() => unreadCount > 0 && onMarkRead && onMarkRead()}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginBottom: 10,
          cursor: unreadCount > 0 ? "pointer" : "default",
          userSelect: "none",
        }}
        title={unreadCount > 0 ? "Click to mark alerts as seen" : undefined}
      >
        <Bell size={12} strokeWidth={STROKE} color={C.up} />
        <h2
          style={{
            margin: 0,
            fontSize: 11,
            fontWeight: 600,
            color: C.text,
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            fontFamily: FONT_MONO,
          }}
        >
          Live Opportunity Alerts
        </h2>
        {unreadCount > 0 && (
          <span
            style={{
              padding: "1px 7px",
              borderRadius: 999,
              background: `${C.up}20`,
              border: `1px solid ${C.up}55`,
              color: C.up,
              fontFamily: FONT_MONO,
              fontSize: 9.5,
              fontWeight: 700,
              letterSpacing: "0.06em",
              fontVariantNumeric: "tabular-nums",
              lineHeight: 1.4,
            }}
          >
            {unreadCount > 99 ? "99+" : unreadCount} new
          </span>
        )}
        <span
          style={{
            fontSize: 10.5,
            color: C.textDim,
            fontFamily: FONT_MONO,
            letterSpacing: "0.04em",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          · {alerts.length} active
        </span>
        <div style={{ flex: 1 }} />
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            fontSize: 9.5,
            color: C.up,
            fontFamily: FONT_MONO,
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            fontWeight: 600,
          }}
        >
          <span
            style={{
              width: 5,
              height: 5,
              borderRadius: "50%",
              background: C.up,
              animation: "ar-pulse-dot 2s ease-in-out infinite",
            }}
          />
          Streaming
        </span>
      </div>

      {/* Horizontal scroll strip — alerts overflow gracefully */}
      <div
        className="ar-scroll"
        onScroll={() => unreadCount > 0 && onMarkRead && onMarkRead()}
        style={{
          display: "flex",
          gap: 10,
          overflowX: "auto",
          overflowY: "hidden",
          paddingBottom: 4,
          margin: "0 -2px",
          scrollBehavior: "smooth",
        }}
      >
        {alerts.map((alert, i) => (
          <AlertCard
            key={`${alert.type.id}-${alert.token.address}-${i}`}
            alert={alert}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}

function RadarPicks({ tokens, isSaved, onToggleWatchlist, onSelect }) {
  if (!tokens || tokens.length === 0) return null;
  return (
    <div
      style={{
        padding: "16px 24px 6px",
        borderBottom: `1px solid ${C.border}`,
        background:
          "linear-gradient(180deg, rgba(34, 197, 94, 0.015) 0%, rgba(34, 197, 94, 0) 100%)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <Radar size={13} strokeWidth={STROKE} color={C.up} />
        <h2
          style={{
            margin: 0,
            fontSize: 11,
            fontWeight: 600,
            color: C.text,
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            fontFamily: FONT_MONO,
          }}
        >
          Radar Picks
        </h2>
        <span
          style={{
            fontSize: 10.5,
            color: C.textDim,
            fontFamily: FONT_MONO,
            letterSpacing: "0.04em",
          }}
        >
          · Top 3 by momentum
        </span>
        <div style={{ flex: 1 }} />
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            fontSize: 9.5,
            color: C.up,
            fontFamily: FONT_MONO,
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            fontWeight: 600,
          }}
        >
          <span
            style={{
              width: 5,
              height: 5,
              borderRadius: "50%",
              background: C.up,
              animation: "ar-pulse-dot 2s ease-in-out infinite",
            }}
          />
          Live signal
        </span>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          gap: 12,
        }}
      >
        {tokens.map((token, i) => (
          <RadarPickCard
            key={`pick-${token.address}`}
            token={token}
            rank={i + 1}
            isSaved={isSaved(token.address)}
            onToggleWatchlist={() => onToggleWatchlist(token.address)}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}

function SignalDetailsModal({ token, onClose }) {
  // Lock body scroll + ESC to close
  useEffect(() => {
    if (!token) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [token, onClose]);

  if (!token) return null;

  const accent = token.changePositive ? C.up : C.down;
  const score = token.momentumScore || 0;
  const scoreColor = score >= 70 ? C.up : score >= 40 ? C.amber : C.down;
  const signalId = token.alphaSignal?.id;

  // Signal-specific narrative — what was flagged, what to watch, risk note
  const narrative =
    signalId === "HIGH_MOMENTUM"
      ? {
          flagged:
            "Strong combined activity — volume, liquidity, and 24h price action all align.",
          watch:
            "Trend continuation and sustained 24h volume. Look for higher-lows on the price action.",
          risk:
            "Momentum can reverse quickly. Define an exit level before entering.",
        }
      : signalId === "EARLY_MOVER"
      ? {
          flagged:
            "Crossed minimum activity thresholds — volume and liquidity both above $10K.",
          watch:
            "The next 6–12 hours of volume to confirm whether the signal is sustained.",
          risk:
            "Early signals are noisier than mature ones. Size positions accordingly.",
        }
      : signalId === "LOW_LIQ_RISK"
      ? {
          flagged:
            "Liquidity is below $5K — slippage and exit risk are elevated on this pool.",
          watch:
            "Liquidity trend, not just price. Pools draining out are a warning sign.",
          risk:
            "Avoid sizable positions. Treat this as observe-only until liquidity deepens.",
        }
      : {
          flagged:
            "No strong signal currently active for this token. Activity is below alert thresholds.",
          watch:
            "Volume crossing $10K or momentum score climbing above 70 would trigger a signal.",
          risk:
            "Wait for a confirmed signal before acting — avoid trading on noise.",
        };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "rgba(2, 4, 8, 0.72)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        animation: "ar-modal-fade 0.18s ease-out",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 520,
          maxHeight: "calc(100vh - 40px)",
          overflowY: "auto",
          background: C.panel,
          border: `1px solid ${C.borderStrong}`,
          borderRadius: 12,
          boxShadow:
            "0 20px 60px -20px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.02) inset",
          animation: "ar-modal-rise 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
        }}
        className="ar-scroll"
      >
        {/* Subtle accent halo behind the header */}
        <div
          style={{
            position: "absolute",
            top: -60,
            right: -60,
            width: 200,
            height: 200,
            background: `radial-gradient(circle, ${accent}14 0%, transparent 70%)`,
            pointerEvents: "none",
          }}
        />

        {/* Header */}
        <div
          style={{
            position: "relative",
            padding: "20px 22px 18px",
            borderBottom: `1px solid ${C.border}`,
            display: "flex",
            alignItems: "flex-start",
            gap: 14,
          }}
        >
          <TokenLogo src={token.imageUrl} symbol={token.symbol} size={44} hover />
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                style={{
                  fontSize: 17,
                  fontWeight: 600,
                  color: C.text,
                  letterSpacing: "-0.015em",
                  lineHeight: 1.1,
                }}
              >
                {token.symbol}
              </span>
              <AlphaSignalTag signal={token.alphaSignal} />
            </div>
            <div
              style={{
                fontSize: 12,
                color: C.textMuted,
                lineHeight: 1.3,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={token.name}
            >
              {token.name}
            </div>
            {token.address && (
              <div
                style={{
                  fontSize: 10.5,
                  color: C.textDim,
                  fontFamily: FONT_MONO,
                  letterSpacing: "0.02em",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  marginTop: 2,
                }}
                title={token.address}
              >
                {token.address.slice(0, 6)}…{token.address.slice(-6)}
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            style={{
              width: 28,
              height: 28,
              borderRadius: 5,
              background: C.card,
              border: `1px solid ${C.border}`,
              color: C.textMuted,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              flexShrink: 0,
              transition: "all 0.12s ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = C.cardHover;
              e.currentTarget.style.color = C.text;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = C.card;
              e.currentTarget.style.color = C.textMuted;
            }}
          >
            <X size={14} strokeWidth={STROKE} />
          </button>
        </div>

        {/* Stats grid */}
        <div
          style={{
            padding: "18px 22px",
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "14px 18px",
            borderBottom: `1px solid ${C.border}`,
          }}
        >
          <ModalStat label="Price" value={token.price} mono color={C.text} />
          <ModalStat
            label="24h Change"
            value={
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  color: accent,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {token.changePositive ? (
                  <ArrowUp size={12} strokeWidth={2.25} color={accent} />
                ) : (
                  <ArrowDown size={12} strokeWidth={2.25} color={accent} />
                )}
                {token.change.replace(/^[+-]/, "")}
              </span>
            }
            mono
          />
          <ModalStat label="24h Volume" value={token.volume} mono color={C.textMuted} />
          <ModalStat label="Liquidity" value={token.liquidity} mono color={C.textMuted} />
          <ModalStat label="Age" value={token.age} mono color={C.textMuted} />
          <ModalStat
            label="Momentum"
            value={
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  color: scoreColor,
                  fontVariantNumeric: "tabular-nums",
                  fontWeight: 600,
                }}
              >
                <span
                  style={{
                    width: 36,
                    height: 4,
                    background: "rgba(255,255,255,0.06)",
                    borderRadius: 2,
                    overflow: "hidden",
                  }}
                >
                  <span
                    style={{
                      display: "block",
                      width: `${score}%`,
                      height: "100%",
                      background: scoreColor,
                      opacity: 0.9,
                    }}
                  />
                </span>
                {score}
                <span style={{ color: C.textFaint, fontWeight: 400 }}>/100</span>
              </span>
            }
            mono
          />
        </div>

        {/* Why this signal */}
        <div style={{ padding: "18px 22px 20px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              marginBottom: 14,
            }}
          >
            <Zap size={12} strokeWidth={STROKE} color={C.up} />
            <h3
              style={{
                margin: 0,
                fontSize: 11,
                fontWeight: 600,
                color: C.text,
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                fontFamily: FONT_MONO,
              }}
            >
              Why this signal
            </h3>
          </div>

          <ModalReason label="Flagged" body={narrative.flagged} accent={C.up} />
          <ModalReason label="Watch" body={narrative.watch} accent={C.amber} />
          <ModalReason label="Risk" body={narrative.risk} accent={C.down} last />
        </div>

        {/* Footer */}
        {token.pairUrl && (
          <div
            style={{
              padding: "12px 22px 18px",
              borderTop: `1px solid ${C.border}`,
              display: "flex",
              gap: 8,
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span
              style={{
                fontSize: 10.5,
                color: C.textDim,
                fontFamily: FONT_MONO,
                letterSpacing: "0.04em",
              }}
            >
              Source: Dexscreener
            </span>
            <a
              href={token.pairUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 10px",
                borderRadius: 5,
                background: C.card,
                border: `1px solid ${C.border}`,
                color: C.text,
                textDecoration: "none",
                fontSize: 11.5,
                fontFamily: FONT_SANS,
                fontWeight: 500,
              }}
            >
              View on Dexscreener
              <ChevronRight size={11} strokeWidth={STROKE} color={C.textMuted} />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

function ModalStat({ label, value, mono = false, color = C.text }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <div
        style={{
          fontSize: 9.5,
          color: C.textDim,
          fontFamily: FONT_MONO,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          fontWeight: 500,
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontSize: 13.5,
          color,
          fontFamily: mono ? FONT_MONO : FONT_SANS,
          fontVariantNumeric: "tabular-nums",
          fontWeight: 500,
          lineHeight: 1.2,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function ModalReason({ label, body, accent, last = false }) {
  return (
    <div
      style={{
        display: "flex",
        gap: 12,
        paddingBottom: last ? 0 : 12,
        marginBottom: last ? 0 : 12,
        borderBottom: last ? "none" : `1px solid ${C.divider}`,
      }}
    >
      <div
        style={{
          width: 2,
          flexShrink: 0,
          background: accent,
          opacity: 0.6,
          borderRadius: 1,
        }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 9.5,
            color: accent,
            fontFamily: FONT_MONO,
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            fontWeight: 600,
            marginBottom: 4,
          }}
        >
          {label}
        </div>
        <div
          style={{
            fontSize: 12.5,
            color: C.textMuted,
            lineHeight: 1.5,
          }}
        >
          {body}
        </div>
      </div>
    </div>
  );
}

// Small "PRO" tag inline next to premium feature headers
function ProBadge({ size = "sm" }) {
  const GOLD = "#EAB308";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 3,
        padding: size === "sm" ? "1px 5px" : "2px 7px",
        borderRadius: 3,
        background: "rgba(234, 179, 8, 0.10)",
        border: `1px solid rgba(234, 179, 8, 0.35)`,
        color: GOLD,
        fontFamily: FONT_MONO,
        fontSize: size === "sm" ? 8.5 : 9.5,
        fontWeight: 700,
        letterSpacing: "0.12em",
        textTransform: "uppercase",
        lineHeight: 1.4,
        whiteSpace: "nowrap",
      }}
    >
      <Crown size={size === "sm" ? 8 : 9} strokeWidth={2.25} color={GOLD} />
      Pro
    </span>
  );
}

// Locked placeholder shown to free users in place of premium sections
function LockedSection({ title, description, onUpgrade, accent = "#EAB308" }) {
  return (
    <div
      style={{
        padding: "20px 24px",
        borderBottom: `1px solid ${C.border}`,
        background: C.panel,
      }}
    >
      <div
        style={{
          position: "relative",
          padding: "20px 22px",
          borderRadius: 10,
          background:
            "linear-gradient(180deg, rgba(255,255,255,0.025) 0%, rgba(255,255,255,0.01) 100%)",
          border: `1px solid ${accent}33`,
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          gap: 14,
        }}
      >
        {/* Subtle gold halo */}
        <div
          style={{
            position: "absolute",
            top: -50,
            right: -50,
            width: 180,
            height: 180,
            background: `radial-gradient(circle, ${accent}14 0%, transparent 70%)`,
            pointerEvents: "none",
          }}
        />
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: 8,
            background: `${accent}14`,
            border: `1px solid ${accent}40`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            position: "relative",
          }}
        >
          <Lock size={14} strokeWidth={STROKE} color={accent} />
        </div>
        <div style={{ flex: 1, minWidth: 0, position: "relative" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: C.text,
                letterSpacing: "-0.01em",
              }}
            >
              {title}
            </span>
            <ProBadge />
          </div>
          <div style={{ fontSize: 11.5, color: C.textMuted, lineHeight: 1.4 }}>
            {description}
          </div>
        </div>
        <button
          onClick={onUpgrade}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "7px 12px",
            borderRadius: 5,
            background: accent,
            border: "none",
            color: "#1A1306",
            cursor: "pointer",
            fontSize: 11.5,
            fontWeight: 600,
            fontFamily: "inherit",
            letterSpacing: "-0.005em",
            position: "relative",
            flexShrink: 0,
          }}
        >
          <Crown size={12} strokeWidth={2.25} color="#1A1306" />
          Upgrade
        </button>
      </div>
    </div>
  );
}

function CustomRulesPanel({ rules, onAdd, onRemove, onClose, isProUser, onUpgrade }) {
  const [draftMetric, setDraftMetric] = useState("volume");
  const [draftValue, setDraftValue] = useState("");

  // Lock body scroll + ESC to close — same pattern as SignalDetailsModal
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  const TEAL = "#06B6D4";
  const metric = CUSTOM_METRICS[draftMetric];

  const atFreeLimit = !isProUser && rules.length >= FREE_LIMITS.CUSTOM_RULES;

  const handleAdd = () => {
    if (atFreeLimit) return;
    const v = Number(draftValue);
    if (!Number.isFinite(v)) return;
    if (!CUSTOM_METRICS[draftMetric]) return;
    onAdd({
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      metric: draftMetric,
      threshold: v,
      createdAt: Date.now(),
    });
    setDraftValue("");
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "rgba(2, 4, 8, 0.72)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        animation: "ar-modal-fade 0.18s ease-out",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 540,
          maxHeight: "calc(100vh - 40px)",
          overflowY: "auto",
          background: C.panel,
          border: `1px solid ${C.borderStrong}`,
          borderRadius: 12,
          boxShadow:
            "0 20px 60px -20px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.02) inset",
          animation: "ar-modal-rise 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
        }}
        className="ar-scroll"
      >
        {/* Subtle teal halo */}
        <div
          style={{
            position: "absolute",
            top: -60,
            right: -60,
            width: 200,
            height: 200,
            background: `radial-gradient(circle, ${TEAL}14 0%, transparent 70%)`,
            pointerEvents: "none",
          }}
        />

        {/* Header */}
        <div
          style={{
            position: "relative",
            padding: "18px 22px",
            borderBottom: `1px solid ${C.border}`,
            display: "flex",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 6,
              background: `${TEAL}14`,
              border: `1px solid ${TEAL}33`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <SlidersHorizontal size={14} strokeWidth={STROKE} color={TEAL} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: 14,
                fontWeight: 600,
                color: C.text,
                letterSpacing: "-0.01em",
                lineHeight: 1.2,
              }}
            >
              Custom Alerts
            </div>
            <div style={{ fontSize: 11.5, color: C.textDim, marginTop: 2 }}>
              Get alerted when any token crosses a threshold you define
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            style={{
              width: 28,
              height: 28,
              borderRadius: 5,
              background: C.card,
              border: `1px solid ${C.border}`,
              color: C.textMuted,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              flexShrink: 0,
            }}
          >
            <X size={14} strokeWidth={STROKE} />
          </button>
        </div>

        {/* Add new rule */}
        <div
          style={{
            padding: "16px 22px",
            borderBottom: `1px solid ${C.border}`,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            style={{
              fontSize: 9.5,
              color: C.textDim,
              fontFamily: FONT_MONO,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              fontWeight: 500,
            }}
          >
            New Rule
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
            {/* Metric */}
            <select
              value={draftMetric}
              onChange={(e) => setDraftMetric(e.target.value)}
              style={{
                flex: 1.4,
                background: C.card,
                border: `1px solid ${C.border}`,
                borderRadius: 5,
                padding: "8px 10px",
                fontSize: 12,
                color: C.text,
                fontFamily: FONT_SANS,
                outline: "none",
                cursor: "pointer",
              }}
            >
              {Object.entries(CUSTOM_METRICS).map(([key, m]) => (
                <option key={key} value={key} style={{ background: C.panel }}>
                  {m.label}
                </option>
              ))}
            </select>
            {/* Comparator (always >) */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 32,
                background: C.row,
                border: `1px solid ${C.border}`,
                borderRadius: 5,
                fontFamily: FONT_MONO,
                fontSize: 13,
                color: C.textMuted,
                fontWeight: 600,
              }}
              title="Greater than"
            >
              {">"}
            </div>
            {/* Value */}
            <div style={{ position: "relative", flex: 1 }}>
              {metric.unit && (
                <span
                  style={{
                    position: "absolute",
                    left: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    fontSize: 12,
                    color: C.textDim,
                    fontFamily: FONT_MONO,
                    pointerEvents: "none",
                  }}
                >
                  {metric.unit}
                </span>
              )}
              <input
                type="number"
                inputMode="decimal"
                placeholder={metric.placeholder}
                value={draftValue}
                onChange={(e) => setDraftValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleAdd();
                }}
                style={{
                  width: "100%",
                  background: C.card,
                  border: `1px solid ${C.border}`,
                  borderRadius: 5,
                  padding: metric.unit ? "8px 10px 8px 22px" : "8px 10px",
                  fontSize: 12,
                  color: C.text,
                  fontFamily: FONT_MONO,
                  fontVariantNumeric: "tabular-nums",
                  outline: "none",
                }}
              />
            </div>
            {/* Add */}
            <button
              onClick={handleAdd}
              disabled={
                !draftValue || !Number.isFinite(Number(draftValue)) || atFreeLimit
              }
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                padding: "0 12px",
                borderRadius: 5,
                background: TEAL,
                border: "none",
                color: "#04181D",
                cursor:
                  draftValue && Number.isFinite(Number(draftValue)) && !atFreeLimit
                    ? "pointer"
                    : "not-allowed",
                fontSize: 11.5,
                fontWeight: 600,
                fontFamily: "inherit",
                opacity:
                  draftValue && Number.isFinite(Number(draftValue)) && !atFreeLimit
                    ? 1
                    : 0.4,
              }}
            >
              <Plus size={12} strokeWidth={2.25} color="#04181D" />
              Add
            </button>
          </div>

          {/* Free-tier limit hint */}
          {atFreeLimit && (
            <div
              style={{
                marginTop: 4,
                padding: "10px 12px",
                borderRadius: 6,
                background: "rgba(234, 179, 8, 0.06)",
                border: "1px solid rgba(234, 179, 8, 0.25)",
                display: "flex",
                alignItems: "center",
                gap: 10,
              }}
            >
              <Lock size={11} strokeWidth={STROKE} color="#EAB308" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 11.5,
                    color: C.text,
                    fontWeight: 500,
                    lineHeight: 1.3,
                  }}
                >
                  Free plan limit reached ({FREE_LIMITS.CUSTOM_RULES} rules)
                </div>
                <div style={{ fontSize: 11, color: C.textDim, marginTop: 2 }}>
                  Upgrade to Pro for unlimited custom alerts
                </div>
              </div>
              <button
                onClick={onUpgrade}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "5px 10px",
                  borderRadius: 4,
                  background: "#EAB308",
                  border: "none",
                  color: "#1A1306",
                  cursor: "pointer",
                  fontSize: 11,
                  fontWeight: 600,
                  fontFamily: "inherit",
                  flexShrink: 0,
                }}
              >
                <Crown size={11} strokeWidth={2.25} color="#1A1306" />
                Upgrade
              </button>
            </div>
          )}
        </div>

        {/* Existing rules */}
        <div style={{ padding: "16px 22px 20px" }}>
          <div
            style={{
              fontSize: 9.5,
              color: C.textDim,
              fontFamily: FONT_MONO,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              fontWeight: 500,
              marginBottom: 10,
            }}
          >
            Active Rules · {rules.length}
            {!isProUser && ` / ${FREE_LIMITS.CUSTOM_RULES} free`}
          </div>
          {rules.length === 0 ? (
            <div
              style={{
                padding: "20px 12px",
                textAlign: "center",
                fontSize: 12,
                color: C.textDim,
                background: C.card,
                border: `1px dashed ${C.border}`,
                borderRadius: 6,
              }}
            >
              No custom rules yet — add one above to start tracking your own
              thresholds.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {rules.map((rule) => {
                const m = CUSTOM_METRICS[rule.metric];
                if (!m) return null;
                return (
                  <div
                    key={rule.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "9px 12px",
                      background: C.card,
                      border: `1px solid ${C.border}`,
                      borderRadius: 6,
                    }}
                  >
                    <SlidersHorizontal
                      size={11}
                      strokeWidth={STROKE}
                      color={TEAL}
                    />
                    <div
                      style={{
                        flex: 1,
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                        fontSize: 12,
                        fontFamily: FONT_MONO,
                        color: C.text,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      <span style={{ color: C.textMuted }}>{m.label}</span>
                      <span style={{ color: C.textDim }}>{">"}</span>
                      <span style={{ color: C.text, fontWeight: 600 }}>
                        {m.format(rule.threshold)}
                      </span>
                    </div>
                    <button
                      onClick={() => onRemove(rule.id)}
                      aria-label="Remove rule"
                      title="Remove rule"
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 4,
                        background: "transparent",
                        border: `1px solid ${C.border}`,
                        color: C.textDim,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: 0,
                        flexShrink: 0,
                        transition: "all 0.12s ease",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor = `${C.down}55`;
                        e.currentTarget.style.color = C.down;
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = C.border;
                        e.currentTarget.style.color = C.textDim;
                      }}
                    >
                      <Trash2 size={11} strokeWidth={STROKE} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function RowSkeleton({ index }) {
  const bar = (w, h = 9) => (
    <div style={{ width: w, height: h, borderRadius: 3, background: C.row }} />
  );
  const right = (b) => (
    <div style={{ display: "flex", justifyContent: "flex-end" }}>{b}</div>
  );
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: GRID_TEMPLATE,
        columnGap: GRID_GAP,
        alignItems: "center",
        padding: "11px 24px",
        borderBottom: `1px solid ${C.divider}`,
        opacity: 0.55,
        animation: "ar-skeleton 1.4s ease-in-out infinite",
        animationDelay: `${index * 50}ms`,
      }}
    >
      <div style={{ display: "flex", justifyContent: "center" }}>
        <div style={{ width: 12, height: 12, borderRadius: 3, background: C.row }} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ width: 32, height: 32, borderRadius: "50%", background: C.row, flexShrink: 0 }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
          {bar(60, 11)}
          {bar(120, 9)}
        </div>
      </div>
      {right(bar(70, 11))}
      {right(bar(48, 11))}
      {right(bar(60, 11))}
      {right(bar(58, 11))}
      {/* momentum: bar + number */}
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8 }}>
        {bar(44, 4)}
        {bar(20, 11)}
      </div>
      {right(bar(28, 11))}
      {right(bar(60, 9))}
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   APP
   ───────────────────────────────────────────────────────────── */
export default function App() {
  const [selectedFilter, setSelectedFilter] = useState("All");
  const [watchlist, setWatchlist] = useState(() => loadWatchlist());
  const [tick, setTick] = useState(0);
  const [hoveredItem, setHoveredItem] = useState(null);

  const [tokens, setTokens] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastFetched, setLastFetched] = useState(null);
  const [selectedToken, setSelectedToken] = useState(null);
  // Live alert feed — newest first, capped at MAX_ALERTS
  const [alerts, setAlerts] = useState([]);
  // "now" timestamp ticker — drives relative time labels in alert feed
  const [now, setNow] = useState(() => Date.now());

  // Refs avoid stale closures and re-renders
  const prevSnapshotRef = useRef(null); // Map<address, {volume, priceChange, liquidity}>
  const seenDedupeRef = useRef(new Set()); // dedupe keys we've already alerted on
  const fetchInFlightRef = useRef(false); // guard against overlapping fetches
  // Custom-rule active hits — keys "ruleId|address" currently above threshold.
  // A Set kept in a ref so the diffing logic can mutate without re-rendering.
  const customRuleHitsRef = useRef(new Set());

  // Alert UI state
  const [soundMuted, setSoundMuted] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [customRulesOpen, setCustomRulesOpen] = useState(false);

  // Custom rules — persisted to localStorage
  const [customRules, setCustomRules] = useState(() => loadCustomRules());
  useEffect(() => {
    saveCustomRules(customRules);
    // When rules change (added/removed), reset crossing state so newly-added
    // rules can fire on the next tick if conditions already match.
    customRuleHitsRef.current = new Set();
  }, [customRules]);

  // Mirror into ref for the stable fetchTokens callback
  const customRulesRef = useRef(customRules);
  useEffect(() => {
    customRulesRef.current = customRules;
  }, [customRules]);

  // Pro tier — simulated paywall, persisted to localStorage
  const [isProUser, setIsProUser] = useState(() => loadIsProUser());
  useEffect(() => {
    saveIsProUser(isProUser);
  }, [isProUser]);

  const handleUpgrade = () => {
    setIsProUser(true);
    setCustomRulesOpen(false);
  };

  // Mirror sound setting into a ref so the stable fetchTokens callback reads
  // the current value without stale closures.
  const soundMutedRef = useRef(soundMuted);
  useEffect(() => {
    soundMutedRef.current = soundMuted;
  }, [soundMuted]);

  const REFRESH_MS = 15_000;
  const MAX_ALERTS = 15;
  const NEW_ALERT_GLOW_MS = 1_200; // alerts glow for this long after creation

  // Persist watchlist
  useEffect(() => {
    saveWatchlist(watchlist);
  }, [watchlist]);

  // Status clock + relative-time ticker for alerts (1s cadence is enough)
  useEffect(() => {
    const id = setInterval(() => {
      setTick((t) => t + 1);
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Fetch logic — fan-out searches + token-profiles for icons.
  // Wrapped in useCallback so the auto-refresh effect can depend on it stably.
  const fetchTokens = useCallback(async ({ silent = false } = {}) => {
    if (fetchInFlightRef.current) return; // never overlap
    fetchInFlightRef.current = true;

    if (!silent) setLoading(true);
    setError(null);
    try {
      const searchPromises = DEX_SEARCH_QUERIES.map((q) =>
        fetch(`${DEX_API_BASE}${encodeURIComponent(q)}`).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status} on "${q}"`);
          return r.json();
        })
      );
      const profilePromise = fetch(DEX_PROFILES_API).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} on profiles`);
        return r.json();
      });

      const results = await Promise.allSettled([...searchPromises, profilePromise]);

      const searchResults = results.slice(0, DEX_SEARCH_QUERIES.length);
      const profileResult = results[results.length - 1];

      const succeededSearches = searchResults.filter((r) => r.status === "fulfilled");
      if (succeededSearches.length === 0) {
        const firstErr = searchResults[0]?.reason?.message || "all queries failed";
        throw new Error(firstErr);
      }

      // Build profile icon map: lowercased tokenAddress → icon url
      const profileIconByAddress = new Map();
      if (profileResult.status === "fulfilled" && Array.isArray(profileResult.value)) {
        for (const profile of profileResult.value) {
          const addr = profile?.tokenAddress;
          const icon = profile?.icon;
          if (addr && icon && typeof addr === "string") {
            profileIconByAddress.set(addr.toLowerCase(), icon);
          }
        }
      }

      // Flatten all pairs across successful searches
      const allPairs = succeededSearches.flatMap((r) =>
        Array.isArray(r.value?.pairs) ? r.value.pairs : []
      );

      // Filter: Solana + non-excluded + has minimum required fields
      const cleaned = allPairs.filter((p) => {
        if (p?.chainId !== "solana") return false;
        const sym = p?.baseToken?.symbol?.toUpperCase();
        const addr = p?.baseToken?.address?.toUpperCase();
        if (!sym || EXCLUDED_SYMBOLS.has(sym)) return false;
        // Belt-and-suspenders: also exclude by known Wrapped SOL mint
        if (addr === "SO11111111111111111111111111111111111111112") return false;
        if (!p?.baseToken?.address) return false;
        if (!p?.priceUsd) return false;
        if (p?.volume?.h24 == null && p?.liquidity?.usd == null) return false;
        return true;
      });

      // Dedupe by baseToken.address — keep the pair with the highest 24h volume
      const bestByAddress = new Map();
      for (const p of cleaned) {
        const key = p.baseToken.address.toLowerCase();
        const existing = bestByAddress.get(key);
        const vol = Number(p.volume?.h24) || 0;
        if (!existing || vol > (Number(existing.volume?.h24) || 0)) {
          bestByAddress.set(key, p);
        }
      }

      // Sort by 24h volume desc, transform, cap at 80
      const finalTokens = Array.from(bestByAddress.values())
        .sort((a, b) => (Number(b.volume?.h24) || 0) - (Number(a.volume?.h24) || 0))
        .slice(0, 80)
        .map((p) => transformPair(p, profileIconByAddress));

      if (finalTokens.length === 0) {
        throw new Error("No matching Solana pairs returned");
      }

      setTokens(finalTokens);
      setLastFetched(Date.now());

      // Diff against previous snapshot to find newly-significant changes.
      // First load: prevSnapshotRef is null → diffAlerts returns [] → no spam.
      const diffNow = Date.now();
      const systemAlerts = diffAlerts(finalTokens, prevSnapshotRef.current, diffNow);
      // Evaluate user-defined rules. Crossing detection lives inside the helper.
      const customAlerts = evaluateCustomRules(
        finalTokens,
        customRulesRef.current,
        customRuleHitsRef.current,
        diffNow
      );
      // Custom alerts first so they sort to the top of the same tick
      const newAlerts = [...customAlerts, ...systemAlerts];

      if (newAlerts.length > 0) {
        // Filter out alerts whose dedupe key we've already shown
        const fresh = newAlerts.filter(
          (a) => !seenDedupeRef.current.has(a.dedupeKey)
        );
        if (fresh.length > 0) {
          for (const a of fresh) seenDedupeRef.current.add(a.dedupeKey);
          // Newest first; cap the feed
          setAlerts((prev) => [...fresh, ...prev].slice(0, MAX_ALERTS));
          // Bump unread count for the bell badge
          setUnreadCount((prev) => prev + fresh.length);
          // Subtle in-app chime — every fresh alert, gated only by mute toggle
          if (!soundMutedRef.current) playAlertSound();
        }
      }

      // Update snapshot for next diff
      prevSnapshotRef.current = buildSnapshot(finalTokens);

      const failedCount = searchResults.length - succeededSearches.length;
      if (failedCount > 0) {
        setError(
          `${failedCount} of ${searchResults.length} searches failed. Showing partial results.`
        );
      }
    } catch (err) {
      console.warn("[Alpha Radar] Dexscreener fetch failed:", err);
      setError(
        err?.message
          ? `Failed to load data: ${err.message}`
          : "Failed to load data from Dexscreener."
      );
      // Don't blow away tokens on a failed silent refresh — keep last good data
      if (!silent) setTokens([]);
      setLastFetched(Date.now());
    } finally {
      setLoading(false);
      fetchInFlightRef.current = false;
    }
  }, []);

  // Initial fetch + 15-second auto-refresh loop
  useEffect(() => {
    fetchTokens();
    const id = setInterval(() => {
      fetchTokens({ silent: true });
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [fetchTokens]);

  // Garbage-collect old dedupe keys so seenDedupeRef doesn't grow forever.
  // Keys are pruned when their corresponding alerts age out of the feed.
  useEffect(() => {
    const live = new Set(alerts.map((a) => a.dedupeKey));
    // Only prune when feed is full or near full to avoid thrash on early loads
    if (alerts.length >= MAX_ALERTS && seenDedupeRef.current.size > MAX_ALERTS * 3) {
      seenDedupeRef.current = new Set([...live]);
    }
  }, [alerts]);

  const toggleWatchlist = (address) => {
    setWatchlist((prev) =>
      prev.includes(address) ? prev.filter((s) => s !== address) : [...prev, address]
    );
  };
  const isSaved = (address) => watchlist.includes(address);

  // Hot: momentum >= 70 OR 24h volume > 50K OR volume spiked >20% since last fetch
  const HOT_VOLUME_SPIKE_PCT = 20;
  const isHotToken = (t) => {
    if ((t.momentumScore || 0) >= 70) return true;
    if ((t._rawVolume || 0) > 50_000) return true;
    // Volume-increase check requires a previous snapshot to compare against
    const prev = prevSnapshotRef.current?.get(t.address);
    if (prev && prev.volume > 0) {
      const cur = t._rawVolume || 0;
      const pct = ((cur - prev.volume) / prev.volume) * 100;
      if (pct > HOT_VOLUME_SPIKE_PCT) return true;
    }
    return false;
  };

  // New: strict — only tokens with a real pairCreatedAt within the last 7 days.
  // Tokens missing the field are NOT included.
  const NEW_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
  const isNewToken = (t) => {
    const createdAt = t._rawCreatedAt || 0;
    if (createdAt <= 0) return false;
    const age = Date.now() - createdAt;
    return age >= 0 && age < NEW_MAX_AGE_MS;
  };

  const filteredTokens =
    selectedFilter === "All"
      ? tokens
      : selectedFilter === "Watchlist"
      ? tokens.filter((t) => watchlist.includes(t.address))
      : selectedFilter === "Early"
      ? tokens.filter((t) => t.early)
      : selectedFilter === "HighMomentum"
      ? tokens.filter((t) => (t.momentumScore || 0) >= MOMENTUM_HIGH_THRESHOLD)
      : selectedFilter === "Hot"
      ? tokens.filter(isHotToken)
      : selectedFilter === "New"
      ? // Sort newest first — most recent pairCreatedAt at the top
        tokens
          .filter(isNewToken)
          .sort((a, b) => (b._rawCreatedAt || 0) - (a._rawCreatedAt || 0))
      : tokens.filter((t) => t.status === selectedFilter);

  const counts = {
    All: tokens.length,
    Hot: tokens.filter(isHotToken).length,
    New: tokens.filter(isNewToken).length,
    Early: tokens.filter((t) => t.early).length,
    HighMomentum: tokens.filter(
      (t) => (t.momentumScore || 0) >= MOMENTUM_HIGH_THRESHOLD
    ).length,
    Trending: tokens.filter((t) => t.status === "Trending").length,
    Watchlist: tokens.filter((t) => watchlist.includes(t.address)).length,
  };

  const activeMenu = menuItems.find((m) => m.id === selectedFilter);
  const ActiveIcon = activeMenu?.Icon;

  // Top 3 by momentum for the Radar Picks showcase. Computed from the full
  // `tokens` set (not filteredTokens) so picks stay stable across filters.
  // Require minimum liquidity so we don't surface a thin-pool pump as a "pick".
  const topPicks = [...tokens]
    .filter((t) => t._rawLiquidity >= EARLY_MIN_LIQUIDITY)
    .sort((a, b) => (b.momentumScore || 0) - (a.momentumScore || 0))
    .slice(0, 3);

  // Re-resolve the selected token against the latest fetched data so refreshes
  // don't leave stale prices in the open modal.
  const liveSelectedToken = selectedToken
    ? tokens.find((t) => t.address === selectedToken.address) || selectedToken
    : null;

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap');
        @keyframes ar-pulse-dot {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.35; }
        }
        @keyframes ar-modal-fade {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes ar-modal-rise {
          from { opacity: 0; transform: translateY(8px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes ar-alert-enter {
          from { opacity: 0; transform: translateX(-12px); }
          to   { opacity: 1; transform: translateX(0); }
        }
        .ar-alert-enter {
          animation: ar-alert-enter 0.28s cubic-bezier(0.4, 0, 0.2, 1);
        }
        @keyframes ar-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes ar-skeleton {
          0%, 100% { opacity: 0.5; }
          50% { opacity: 0.8; }
        }
        body, html { margin: 0; background: ${C.bg}; }
        * { box-sizing: border-box; }
        .ar-scroll::-webkit-scrollbar { width: 10px; height: 10px; }
        .ar-scroll::-webkit-scrollbar-track { background: transparent; }
        .ar-scroll::-webkit-scrollbar-thumb {
          background: rgba(255,255,255,0.05);
          border-radius: 0;
          border: 2px solid ${C.bg};
        }
        .ar-scroll::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.10); }
        .ar-input::placeholder { color: ${C.textDim}; }
        .ar-input:focus { border-color: ${C.borderStrong} !important; background: ${C.cardHover} !important; }
        .ar-spin { animation: ar-spin 1s linear infinite; }
      `}</style>

      <div
        style={{
          height: "100vh",
          width: "100%",
          display: "flex",
          background: C.bg,
          color: C.text,
          overflow: "hidden",
          fontFamily: FONT_SANS,
          fontSize: 13,
          letterSpacing: "-0.005em",
          fontFeatureSettings: '"cv11", "ss01"',
        }}
      >
        {/* ──────────────── SIDEBAR ──────────────── */}
        <aside
          style={{
            width: 188,
            flexShrink: 0,
            background: C.sidebar,
            borderRight: `1px solid ${C.border}`,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div
            style={{
              padding: "14px 14px",
              borderBottom: `1px solid ${C.border}`,
              display: "flex",
              alignItems: "center",
              gap: 9,
            }}
          >
            <div
              style={{
                width: 26,
                height: 26,
                borderRadius: 6,
                background: C.card,
                border: `1px solid ${C.borderStrong}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Radar size={13} strokeWidth={STROKE} color={C.text} />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  letterSpacing: "-0.01em",
                  color: C.text,
                  lineHeight: 1,
                }}
              >
                Alpha Radar
              </div>
              <div
                style={{
                  fontSize: 9,
                  color: loading ? C.amber : error ? C.down : C.up,
                  fontFamily: FONT_MONO,
                  letterSpacing: "0.12em",
                  textTransform: "uppercase",
                  fontWeight: 500,
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <span
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: "50%",
                    background: loading ? C.amber : error ? C.down : C.up,
                    animation: "ar-pulse-dot 2s ease-in-out infinite",
                  }}
                />
                {loading ? "LOADING" : error ? "ERROR" : "LIVE"}
              </div>
            </div>
          </div>

          <div
            style={{
              padding: "16px 14px 6px",
              fontSize: 9.5,
              fontWeight: 500,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              color: C.textDim,
              fontFamily: FONT_MONO,
            }}
          >
            Markets
          </div>

          <nav style={{ padding: "0 8px", display: "flex", flexDirection: "column", gap: 1 }}>
            {menuItems.map((item) => {
              const isActive = selectedFilter === item.id;
              const isHover = hoveredItem === item.id;
              const ItemIcon = item.Icon;
              const iconColor = isActive ? C.text : isHover ? C.text : C.textMuted;
              const fillStar = item.id === "Watchlist" && isActive;
              return (
                <button
                  key={item.id}
                  onClick={() => setSelectedFilter(item.id)}
                  onMouseEnter={() => setHoveredItem(item.id)}
                  onMouseLeave={() => setHoveredItem(null)}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "7px 10px",
                    borderRadius: 5,
                    fontSize: 12.5,
                    fontWeight: isActive ? 500 : 400,
                    transition: "all 0.12s ease",
                    background: isActive
                      ? "rgba(255,255,255,0.045)"
                      : isHover
                      ? "rgba(255,255,255,0.02)"
                      : "transparent",
                    color: isActive ? C.text : isHover ? C.text : C.textMuted,
                    border: "none",
                    cursor: "pointer",
                    textAlign: "left",
                    fontFamily: "inherit",
                    position: "relative",
                  }}
                >
                  {isActive && (
                    <span
                      style={{
                        position: "absolute",
                        left: -8,
                        top: "50%",
                        transform: "translateY(-50%)",
                        width: 2,
                        height: 14,
                        background: C.text,
                        borderRadius: "0 1px 1px 0",
                      }}
                    />
                  )}
                  <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <ItemIcon
                      size={14}
                      strokeWidth={STROKE}
                      color={iconColor}
                      fill={fillStar ? C.star : "none"}
                    />
                    <span>{item.label}</span>
                  </span>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontFamily: FONT_MONO,
                      color: isActive ? C.textMuted : C.textDim,
                      fontVariantNumeric: "tabular-nums",
                      fontWeight: 500,
                    }}
                  >
                    {counts[item.id]}
                  </span>
                </button>
              );
            })}
          </nav>

          <div style={{ flex: 1 }} />

          <div
            style={{
              padding: "12px 14px",
              borderTop: `1px solid ${C.border}`,
              display: "flex",
              flexDirection: "column",
              gap: 7,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 10.5,
                fontFamily: FONT_MONO,
                color: C.textDim,
              }}
            >
              <span>Source</span>
              <span style={{ color: C.textMuted, fontVariantNumeric: "tabular-nums" }}>
                Dexscreener
              </span>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 10.5,
                fontFamily: FONT_MONO,
                color: C.textDim,
              }}
            >
              <span>Tokens</span>
              <span style={{ color: C.textMuted, fontVariantNumeric: "tabular-nums" }}>
                {tokens.length}
              </span>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 10.5,
                fontFamily: FONT_MONO,
                color: C.textDim,
              }}
            >
              <span>Updated</span>
              <span style={{ color: C.textMuted, fontVariantNumeric: "tabular-nums" }}>
                {lastFetched
                  ? `${Math.max(0, Math.floor((Date.now() - lastFetched) / 1000) + tick * 0)}s`
                  : "—"}
              </span>
            </div>

            <div
              style={{
                marginTop: 4,
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 8px",
                background: C.card,
                border: `1px solid ${C.border}`,
                borderRadius: 5,
              }}
            >
              <div
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 4,
                  background: C.row,
                  border: `1px solid ${C.border}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 9.5,
                  fontFamily: FONT_MONO,
                  fontWeight: 600,
                  color: C.textMuted,
                }}
              >
                AR
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 1, flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, color: C.text, fontWeight: 500, lineHeight: 1 }}>
                  Trader
                </div>
                <div
                  style={{
                    fontSize: 9.5,
                    color: C.textDim,
                    fontFamily: FONT_MONO,
                    letterSpacing: "0.04em",
                  }}
                >
                  Pro · v2.4
                </div>
              </div>
              <Settings size={11} strokeWidth={STROKE} color={C.textDim} />
            </div>
          </div>
        </aside>

        {/* ──────────────── MAIN ──────────────── */}
        <main
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            background: C.bg,
          }}
        >
          {/* Top bar */}
          <header
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 20px",
              height: 48,
              borderBottom: `1px solid ${C.border}`,
              background: C.panel,
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {ActiveIcon && (
                  <ActiveIcon
                    size={14}
                    strokeWidth={STROKE}
                    color={C.textMuted}
                    fill={activeMenu.id === "Watchlist" ? C.textMuted : "none"}
                  />
                )}
                <h1
                  style={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: C.text,
                    margin: 0,
                    letterSpacing: "-0.01em",
                  }}
                >
                  {activeMenu?.label}
                </h1>
                <span
                  style={{
                    fontSize: 10.5,
                    color: C.textDim,
                    fontFamily: FONT_MONO,
                    fontVariantNumeric: "tabular-nums",
                    background: C.card,
                    border: `1px solid ${C.border}`,
                    padding: "1px 6px",
                    borderRadius: 3,
                  }}
                >
                  {filteredTokens.length}
                </span>
              </div>

              <div
                style={{
                  padding: "3px 9px",
                  borderRadius: 3,
                  fontSize: 11,
                  fontWeight: 500,
                  background: "rgba(255,255,255,0.05)",
                  color: C.text,
                  fontFamily: FONT_MONO,
                  letterSpacing: "0.04em",
                }}
              >
                SOL
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ position: "relative" }}>
                <span
                  style={{
                    position: "absolute",
                    left: 9,
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: C.textDim,
                    display: "flex",
                    pointerEvents: "none",
                  }}
                >
                  <Search size={12} strokeWidth={STROKE} color={C.textDim} />
                </span>
                <input
                  className="ar-input"
                  placeholder="Search token or contract"
                  style={{
                    background: C.card,
                    border: `1px solid ${C.border}`,
                    borderRadius: 5,
                    padding: "6px 38px 6px 28px",
                    fontSize: 11.5,
                    color: C.text,
                    width: 240,
                    outline: "none",
                    fontFamily: "inherit",
                    transition: "all 0.12s ease",
                  }}
                />
                <span
                  style={{
                    position: "absolute",
                    right: 7,
                    top: "50%",
                    transform: "translateY(-50%)",
                    fontSize: 9,
                    color: C.textDim,
                    fontFamily: FONT_MONO,
                    background: C.row,
                    border: `1px solid ${C.border}`,
                    padding: "1px 5px",
                    borderRadius: 2,
                    letterSpacing: "0.04em",
                  }}
                >
                  ⌘K
                </span>
              </div>

              <button
                onClick={fetchTokens}
                disabled={loading}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 5,
                  background: C.card,
                  border: `1px solid ${C.border}`,
                  cursor: loading ? "wait" : "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 0,
                  opacity: loading ? 0.5 : 1,
                }}
                title="Refresh"
              >
                <RefreshCw
                  size={12}
                  strokeWidth={STROKE}
                  color={C.textMuted}
                  className={loading ? "ar-spin" : ""}
                />
              </button>

              {/* Notification bell with unread count */}
              <button
                onClick={() => setUnreadCount(0)}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 5,
                  background: unreadCount > 0 ? `${C.up}10` : C.card,
                  border: `1px solid ${unreadCount > 0 ? `${C.up}40` : C.border}`,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  position: "relative",
                  padding: 0,
                  transition: "all 0.15s ease",
                }}
                title={
                  unreadCount > 0
                    ? `${unreadCount} new ${
                        unreadCount === 1 ? "alert" : "alerts"
                      } — click to mark seen`
                    : "Notifications"
                }
                aria-label="Notifications"
              >
                <Bell
                  size={13}
                  strokeWidth={STROKE}
                  color={unreadCount > 0 ? C.up : C.textMuted}
                />
                {unreadCount > 0 && (
                  <span
                    style={{
                      position: "absolute",
                      top: -4,
                      right: -4,
                      minWidth: 16,
                      height: 16,
                      padding: "0 4px",
                      borderRadius: 8,
                      background: C.up,
                      color: "#04140A",
                      fontFamily: FONT_MONO,
                      fontSize: 9.5,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      lineHeight: 1,
                      letterSpacing: "0.02em",
                      boxShadow: `0 0 0 2px ${C.panel}`,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </button>

              {/* Mute / unmute alert sound */}
              <button
                onClick={() => setSoundMuted((m) => !m)}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 5,
                  background: C.card,
                  border: `1px solid ${C.border}`,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 0,
                  transition: "all 0.15s ease",
                }}
                title={soundMuted ? "Sound muted — click to enable" : "Mute alert sound"}
                aria-label={soundMuted ? "Unmute" : "Mute"}
              >
                {soundMuted ? (
                  <VolumeX size={13} strokeWidth={STROKE} color={C.textDim} />
                ) : (
                  <Volume2 size={13} strokeWidth={STROKE} color={C.textMuted} />
                )}
              </button>

              {/* Custom Alerts manager */}
              <button
                onClick={() => setCustomRulesOpen(true)}
                style={{
                  position: "relative",
                  width: 28,
                  height: 28,
                  borderRadius: 5,
                  background: customRules.length > 0 ? "rgba(6, 182, 212, 0.10)" : C.card,
                  border: `1px solid ${
                    customRules.length > 0 ? "rgba(6, 182, 212, 0.30)" : C.border
                  }`,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 0,
                  transition: "all 0.15s ease",
                }}
                title={
                  customRules.length > 0
                    ? `${customRules.length} custom ${
                        customRules.length === 1 ? "rule" : "rules"
                      } active`
                    : "Set up custom alerts"
                }
                aria-label="Custom alerts"
              >
                <SlidersHorizontal
                  size={13}
                  strokeWidth={STROKE}
                  color={customRules.length > 0 ? "#06B6D4" : C.textMuted}
                />
                {customRules.length > 0 && (
                  <span
                    style={{
                      position: "absolute",
                      top: -4,
                      right: -4,
                      minWidth: 14,
                      height: 14,
                      padding: "0 3px",
                      borderRadius: 7,
                      background: "#06B6D4",
                      color: "#04181D",
                      fontFamily: FONT_MONO,
                      fontSize: 8.5,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      lineHeight: 1,
                      boxShadow: `0 0 0 2px ${C.panel}`,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {customRules.length > 9 ? "9+" : customRules.length}
                  </span>
                )}
              </button>

              {/* Upgrade to Pro / Pro indicator */}
              {isProUser ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 10px",
                    borderRadius: 5,
                    background: "rgba(234, 179, 8, 0.10)",
                    border: "1px solid rgba(234, 179, 8, 0.35)",
                    color: "#EAB308",
                    fontSize: 11,
                    fontWeight: 600,
                    fontFamily: FONT_MONO,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                  }}
                  title="You're on the Pro plan"
                >
                  <Crown size={11} strokeWidth={2.25} color="#EAB308" />
                  Pro
                </div>
              ) : (
                <button
                  onClick={handleUpgrade}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 10px",
                    borderRadius: 5,
                    background: "#EAB308",
                    border: "none",
                    color: "#1A1306",
                    cursor: "pointer",
                    fontSize: 11.5,
                    fontWeight: 600,
                    fontFamily: "inherit",
                    letterSpacing: "-0.005em",
                  }}
                  title="Unlock unlimited alerts, Radar Picks, and Live Alerts"
                >
                  <Crown size={12} strokeWidth={2.25} color="#1A1306" />
                  Upgrade to Pro
                </button>
              )}
            </div>
          </header>

          {/* Sub-toolbar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "0 20px",
              height: 30,
              borderBottom: `1px solid ${C.border}`,
              background: C.panel,
              flexShrink: 0,
              fontSize: 11,
              fontFamily: FONT_MONO,
              color: C.textDim,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                {loading ? (
                  <Loader2 size={11} strokeWidth={STROKE} color={C.amber} className="ar-spin" />
                ) : (
                  <Activity
                    size={11}
                    strokeWidth={STROKE}
                    color={error ? C.amber : C.up}
                  />
                )}
                <span style={{ color: C.textMuted }}>
                  {loading ? "Fetching" : error ? "Degraded" : "Live"}
                </span>
              </span>
              <span>·</span>
              <span>
                {lastFetched
                  ? `Updated ${Math.max(
                      0,
                      Math.floor((Date.now() - lastFetched) / 1000) + tick * 0
                    )}s ago`
                  : "Not yet fetched"}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <Zap size={11} strokeWidth={STROKE} color={C.amber} />
                <span style={{ color: C.textMuted }}>{watchlist.length} watched</span>
              </span>
              <span>·</span>
              <span style={{ color: C.textMuted }}>Sort: Volume ↓</span>
            </div>
          </div>

          {/* Error banner */}
          {error && (
            <div
              style={{
                padding: "8px 20px",
                background: C.amberBg,
                borderBottom: `1px solid ${C.amber}33`,
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontSize: 11.5,
                color: C.amber,
                fontFamily: FONT_MONO,
                flexShrink: 0,
              }}
            >
              <AlertTriangle size={12} strokeWidth={STROKE} color={C.amber} />
              <span style={{ flex: 1 }}>{error}</span>
              <button
                onClick={fetchTokens}
                style={{
                  background: "transparent",
                  border: `1px solid ${C.amber}55`,
                  borderRadius: 4,
                  padding: "2px 8px",
                  fontSize: 10.5,
                  color: C.amber,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <RefreshCw size={10} strokeWidth={STROKE} color={C.amber} />
                Retry
              </button>
            </div>
          )}

          {/* Table */}
          <div className="ar-scroll" style={{ flex: 1, overflowY: "auto" }}>
            {/* Pro-only: Live Alerts feed */}
            {!loading && !error && selectedFilter === "All" && (
              isProUser ? (
                alerts.length > 0 && (
                  <LiveAlerts
                    alerts={alerts}
                    now={now}
                    unreadCount={unreadCount}
                    onMarkRead={() => setUnreadCount(0)}
                    onSelect={setSelectedToken}
                  />
                )
              ) : (
                <LockedSection
                  title="Live Opportunity Alerts"
                  description="Real-time volume surges, price moves, and liquidity warnings as they happen."
                  onUpgrade={handleUpgrade}
                />
              )
            )}

            {/* Pro-only: Radar Picks */}
            {!loading && !error && selectedFilter === "All" && (
              isProUser ? (
                topPicks.length === 3 && (
                  <RadarPicks
                    tokens={topPicks}
                    isSaved={isSaved}
                    onToggleWatchlist={toggleWatchlist}
                    onSelect={setSelectedToken}
                  />
                )
              ) : (
                <LockedSection
                  title="Radar Picks"
                  description="Top 3 momentum-ranked tokens, refreshed every 15 seconds."
                  onUpgrade={handleUpgrade}
                />
              )
            )}

            <TableHeader />

            {loading && tokens.length === 0 ? (
              <div>
                {Array.from({ length: 12 }).map((_, i) => (
                  <RowSkeleton key={i} index={i} />
                ))}
              </div>
            ) : filteredTokens.length === 0 ? (
              <div
                style={{
                  textAlign: "center",
                  padding: "100px 20px",
                  color: C.textDim,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <div
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 6,
                    background: C.card,
                    border: `1px solid ${C.border}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {selectedFilter === "Watchlist" ? (
                    <Star size={16} strokeWidth={STROKE} color={C.textDim} />
                  ) : selectedFilter === "Early" ? (
                    <Rocket size={16} strokeWidth={STROKE} color={C.textDim} />
                  ) : selectedFilter === "HighMomentum" ? (
                    <Zap size={16} strokeWidth={STROKE} color={C.textDim} />
                  ) : (
                    <LayoutGrid size={16} strokeWidth={STROKE} color={C.textDim} />
                  )}
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    alignItems: "center",
                  }}
                >
                  <div style={{ fontSize: 13, color: C.textMuted, fontWeight: 500 }}>
                    {selectedFilter === "Watchlist"
                      ? "No tokens in watchlist"
                      : selectedFilter === "Early"
                      ? "No early movers detected yet"
                      : selectedFilter === "HighMomentum"
                      ? "No high momentum tokens detected yet"
                      : selectedFilter === "Hot"
                      ? "No hot tokens right now"
                      : selectedFilter === "New"
                      ? "No new tokens in the last 7 days"
                      : `No tokens in "${selectedFilter}"`}
                  </div>
                  <div style={{ fontSize: 11.5, color: C.textDim }}>
                    {selectedFilter === "Watchlist"
                      ? "Star any token to add it here"
                      : selectedFilter === "Early"
                      ? "Looking for <7d tokens with >$10K vol & liq"
                      : selectedFilter === "HighMomentum"
                      ? "Looking for tokens with momentum score ≥ 70"
                      : selectedFilter === "Hot"
                      ? "Looking for momentum ≥ 70, volume > $50K, or 20%+ volume spike"
                      : selectedFilter === "New"
                      ? "Looking for tokens created within the last 7 days"
                      : "Try a different filter"}
                  </div>
                </div>
                {selectedFilter !== "All" && (
                  <button
                    onClick={() => setSelectedFilter("All")}
                    style={{
                      marginTop: 4,
                      background: C.card,
                      border: `1px solid ${C.border}`,
                      borderRadius: 5,
                      padding: "5px 12px",
                      fontSize: 11.5,
                      color: C.text,
                      fontFamily: "inherit",
                      cursor: "pointer",
                    }}
                  >
                    View all
                  </button>
                )}
              </div>
            ) : (
              filteredTokens.map((token, i) => (
                <TokenRow
                  key={`${selectedFilter}-${token.address}`}
                  token={token}
                  index={i}
                  isSaved={isSaved(token.address)}
                  onToggleWatchlist={() => toggleWatchlist(token.address)}
                  onSelect={setSelectedToken}
                />
              ))
            )}
          </div>
        </main>
      </div>

      {/* Signal Details modal */}
      <SignalDetailsModal
        token={liveSelectedToken}
        onClose={() => setSelectedToken(null)}
      />

      {/* Custom Alerts manager */}
      {customRulesOpen && (
        <CustomRulesPanel
          rules={customRules}
          onAdd={(rule) => setCustomRules((prev) => [...prev, rule])}
          onRemove={(id) =>
            setCustomRules((prev) => prev.filter((r) => r.id !== id))
          }
          onClose={() => setCustomRulesOpen(false)}
          isProUser={isProUser}
          onUpgrade={handleUpgrade}
        />
      )}
    </>
  );
}
