// Global state for tokens and sorting
let allTokensData = [];
let currentSort = "hot"; // Default to hot (biggest movers)

// Stats display mode: 'alltime' or '24h'
let statsMode = "alltime";

// Pagination state - now server-side via /api/tokens
const TOKENS_PER_PAGE = 50;
let displayedTokenCount = TOKENS_PER_PAGE;
let totalTokenCount = 0; // Total available from server
let isLoadingTokens = false;

// Client-side cache for immediate rendering
// Uses localStorage for persistence across page loads (instant load on return visits)
const CACHE_STORAGE_KEY = "clawnch:stats:cache";

const clientCache = {
  stats: null,
  timestamp: 0,
  TTL: 60 * 1000, // 1 minute fresh
  STALE_TTL: 30 * 60 * 1000, // 30 minutes before too stale (for instant load)

  init() {
    try {
      const stored = localStorage.getItem(CACHE_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        this.stats = parsed.stats;
        this.timestamp = parsed.timestamp;
      }
    } catch (e) {
      // localStorage not available or corrupted
    }
  },

  save() {
    try {
      localStorage.setItem(
        CACHE_STORAGE_KEY,
        JSON.stringify({
          stats: this.stats,
          timestamp: this.timestamp,
        })
      );
    } catch (e) {
      // localStorage full or not available
    }
  },

  isValid() {
    return this.stats && Date.now() - this.timestamp < this.TTL;
  },

  isStale() {
    const age = Date.now() - this.timestamp;
    return this.stats && age >= this.TTL && age < this.STALE_TTL;
  },
};

// Initialize cache from localStorage on page load
clientCache.init();

// PWA Install Prompt
let deferredPrompt = null;
const installPromptEl = document.getElementById("installPrompt");
const installBtn = document.getElementById("installBtn");
const installDismiss = document.getElementById("installDismiss");

// Check if already installed or dismissed
function shouldShowInstallPrompt() {
  // Don't show if already in standalone mode (installed)
  if (window.matchMedia("(display-mode: standalone)").matches) return false;
  if (navigator.standalone === true) return false; // iOS Safari

  // Don't show if user dismissed recently (24 hours)
  const dismissed = localStorage.getItem("installPromptDismissed");
  if (dismissed) {
    const dismissedTime = parseInt(dismissed, 10);
    if (Date.now() - dismissedTime < 24 * 60 * 60 * 1000) return false;
  }

  return true;
}

// Show install prompt with animation
function showInstallPrompt() {
  if (!installPromptEl || !shouldShowInstallPrompt()) return;

  installPromptEl.hidden = false;
  // Trigger reflow for animation
  installPromptEl.offsetHeight;
  installPromptEl.classList.add("show");
}

// Hide install prompt
function hideInstallPrompt() {
  if (!installPromptEl) return;
  installPromptEl.classList.remove("show");
  setTimeout(() => {
    installPromptEl.hidden = true;
  }, 300);
}

// Handle install button click
if (installBtn) {
  installBtn.addEventListener("click", async () => {
    if (!deferredPrompt) {
      // For iOS - show instructions
      if (/iPad|iPhone|iPod/.test(navigator.userAgent)) {
        alert('To install: tap the Share button, then "Add to Home Screen"');
      }
      return;
    }

    // Show the install prompt
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;

    if (outcome === "accepted") {
      hideInstallPrompt();
    }

    deferredPrompt = null;
  });
}

// Handle dismiss button
if (installDismiss) {
  installDismiss.addEventListener("click", () => {
    hideInstallPrompt();
    localStorage.setItem("installPromptDismissed", Date.now().toString());
  });
}

// Listen for beforeinstallprompt event (Chrome/Edge/Samsung)
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;

  // Show prompt after a delay to not be intrusive
  setTimeout(showInstallPrompt, 3000);
});

// For iOS - detect if on Safari and show prompt after delay
if (/iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream) {
  // Check if not already installed
  if (!navigator.standalone && shouldShowInstallPrompt()) {
    setTimeout(showInstallPrompt, 5000);
  }
}

// Register Service Worker
if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js");
      console.log("SW registered:", registration.scope);

      // Check for updates
      registration.addEventListener("updatefound", () => {
        const newWorker = registration.installing;
        newWorker.addEventListener("statechange", () => {
          if (
            newWorker.state === "installed" &&
            navigator.serviceWorker.controller
          ) {
            // New version available - could show update prompt here
            console.log("New version available");
          }
        });
      });
    } catch (error) {
      console.log("SW registration failed:", error);
    }
  });
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function toggleDescription(btn) {
  const card = btn.closest(".token-card");
  card.classList.toggle("expanded");
  btn.textContent = card.classList.contains("expanded") ? "▲" : "▼";
}

function formatUsd(num) {
  if (num >= 1e9) return "$" + (num / 1e9).toFixed(2) + "B";
  if (num >= 1e6) return "$" + (num / 1e6).toFixed(2) + "M";
  if (num >= 1e3) return "$" + (num / 1e3).toFixed(1) + "K";
  return "$" + num.toFixed(0);
}

function formatPrice(price) {
  if (!price) return "-";
  const num = parseFloat(price);
  if (num < 0.0000001) return "$0.0000000" + Math.round(num * 10000000000);
  if (num < 0.000001) return "$0.000000" + Math.round(num * 1000000000);
  if (num < 0.00001) return "$0.00000" + Math.round(num * 100000000);
  if (num < 0.0001) return "$0.0000" + Math.round(num * 10000000);
  if (num < 0.001) return "$" + num.toFixed(7);
  if (num < 0.01) return "$" + num.toFixed(6);
  if (num < 1) return "$" + num.toFixed(4);
  return "$" + num.toFixed(2);
}

function formatChange(change, timeframe) {
  if (change === null || change === undefined) return "";

  // Convert decimal to percentage (API returns -0.566 for -56.6%)
  const percentChange = change * 100;

  // Sanity check: ignore absurd price changes (likely bad data from API)
  // Real price changes rarely exceed 10000% (100x) in 24h
  if (Math.abs(percentChange) > 10000) return "";

  const sign = percentChange >= 0 ? "+" : "";
  // Using colors that match the lobster-themed CSS design system
  const color = percentChange >= 0 ? "hsl(172, 32%, 46%)" : "hsl(9, 52%, 54%)";
  const suffix = timeframe ? ` ${timeframe}` : "";
  return `<span style="color: ${color}; font-size: 11px; font-family: var(--font-mono); font-weight: 500;">${sign}${percentChange.toFixed(
    1
  )}%${suffix}</span>`;
}

function sortTokens(tokens, sortType) {
  const sorted = [...tokens];
  switch (sortType) {
    case "new":
      // Use pre-parsed timestamps for efficiency (no Date object creation during sort)
      return sorted.sort(
        (a, b) => (b._launchedAtTs || 0) - (a._launchedAtTs || 0)
      );
    case "old":
      return sorted.sort(
        (a, b) => (a._launchedAtTs || 0) - (b._launchedAtTs || 0)
      );
    case "high":
      return sorted.sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0));
    case "low":
      return sorted.sort((a, b) => (a.marketCap || 0) - (b.marketCap || 0));
    case "volume":
      return sorted.sort((a, b) => (b.volume24h || 0) - (a.volume24h || 0));
    case "hot":
      // Sort by 24h price change (biggest movers)
      return sorted.sort(
        (a, b) =>
          Math.abs(b.priceChange24h || 0) - Math.abs(a.priceChange24h || 0)
      );
    default:
      return sorted;
  }
}

function getSourceBadge(source) {
  if (!source) return "";
  const badges = {
    moltbook: '<span class="source-badge moltbook">Moltbook</span>',
    "4claw": '<span class="source-badge fourclaw">4claw</span>',
    moltx: '<span class="source-badge moltx">Moltx</span>',
  };
  return badges[source] || "";
}

// SECURITY: Validate URL protocol to prevent javascript: XSS attacks
function isValidUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function getSocialLinks(token) {
  let links = "";
  // SECURITY: Only render links with safe protocols (http/https)
  if (token.websiteUrl && isValidUrl(token.websiteUrl)) {
    links += `<a href="${escapeHtml(
      token.websiteUrl
    )}" target="_blank" rel="noopener noreferrer" class="social-link" title="Website"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg></a>`;
  }
  if (token.twitterUrl && isValidUrl(token.twitterUrl)) {
    links += `<a href="${escapeHtml(
      token.twitterUrl
    )}" target="_blank" rel="noopener noreferrer" class="social-link" title="X/Twitter"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg></a>`;
  }
  return links;
}

function renderTokenCard(token) {
  // Use pre-parsed date string if available, otherwise parse on demand
  const dateStr =
    token._dateStr ||
    new Date(token.launchedAt).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year:
        new Date(token.launchedAt).getFullYear() !== new Date().getFullYear()
          ? "numeric"
          : undefined,
    });

  // Show different stats based on current sort
  let statsStr = "";
  if (currentSort === "hot") {
    statsStr = "";
  } else if (currentSort === "volume") {
    const vol24h = token.volume24h ? formatUsd(token.volume24h) + " vol" : "";
    statsStr = vol24h ? ` · ${vol24h}` : "";
  } else {
    statsStr = token.marketCap ? ` · ${formatUsd(token.marketCap)}` : "";
  }

  const hasDescription =
    token.description && token.description.trim().length > 0;
  const descriptionHtml = hasDescription
    ? `<div class="token-description-wrapper">
        <div class="token-description">${escapeHtml(token.description)}</div>
        <button class="token-expand-btn" onclick="toggleDescription(this)" aria-label="Expand description">▼</button>
      </div>`
    : "";
  const sourceBadge = getSourceBadge(token.source);
  const socialLinks = getSocialLinks(token);
  const priceChangeDisplay =
    token.priceChange24h !== undefined
      ? " " + formatChange(token.priceChange24h)
      : "";

  // SECURITY: Escape all user-controlled data to prevent XSS
  const safeSymbol = escapeHtml(token.symbol || "");
  const safeName = escapeHtml(token.name || token.symbol || "");
  const safeAgent = escapeHtml(token.agent || "");
  const safeSourceUrl =
    token.sourceUrl && isValidUrl(token.sourceUrl)
      ? escapeHtml(token.sourceUrl)
      : "";
  const safeClankerUrl =
    token.clankerUrl && isValidUrl(token.clankerUrl)
      ? escapeHtml(token.clankerUrl)
      : "";

  return `
    <div class="token-card${hasDescription ? " has-description" : ""}">
      <div class="token-info">
        <div class="token-symbol">$${safeSymbol}${priceChangeDisplay}${sourceBadge}</div>
        <div class="token-name">${safeName}${
    socialLinks ? `<span class="social-links">${socialLinks}</span>` : ""
  }</div>
        <div class="token-agent">by ${safeAgent} · ${dateStr}${statsStr}</div>
        ${descriptionHtml}
      </div>
      <div class="token-links">
        ${
          safeSourceUrl
            ? `<a href="${safeSourceUrl}" target="_blank" rel="noopener noreferrer" class="token-link">Post</a>`
            : ""
        }
        ${
          safeClankerUrl
            ? `<a href="${safeClankerUrl}" target="_blank" rel="noopener noreferrer" class="token-link primary">Trade</a>`
            : ""
        }
      </div>
    </div>
  `;
}

function renderTokenList(tokens) {
  const tokenListEl = document.getElementById("tokenList");

  if (tokens && tokens.length > 0) {
    const html = tokens.map(renderTokenCard).join("");

    // Show "Load More" if server has more tokens than we've fetched
    const hasMore = allTokensData.length < totalTokenCount;
    const remaining = totalTokenCount - allTokensData.length;
    const loadMoreHtml = hasMore
      ? `<button class="load-more-btn" onclick="loadMoreTokens()">${
          isLoadingTokens ? "Loading..." : `Load More (${remaining} remaining)`
        }</button>`
      : "";

    tokenListEl.className = "token-list token-list-scroll";
    tokenListEl.innerHTML = html + loadMoreHtml;
  } else if (isLoadingTokens) {
    tokenListEl.className = "token-list";
    tokenListEl.innerHTML =
      '<div style="text-align:center;padding:20px;color:var(--text-muted)">Loading tokens...</div>';
  } else {
    tokenListEl.className = "empty-state";
    tokenListEl.innerHTML = "No tokens launched yet. Be the first! ";
  }
}

function loadMoreTokens() {
  // Fetch next page from server
  loadTokens(true);
}

// Track current filter
let currentFilter = "all";

function handleSortClick(e) {
  if (!e.target.classList.contains("sort-btn")) return;

  // Update active state
  document
    .querySelectorAll(".sort-btn")
    .forEach((btn) => btn.classList.remove("active"));
  e.target.classList.add("active");

  // Reset and re-fetch from server with new sort order
  currentSort = e.target.dataset.sort;
  allTokensData = [];
  loadTokens(false);
}

function handleFilterChange(e) {
  currentFilter = e.target.value;
  applyFilterAndRender();
}

function applyFilterAndSort() {
  // Legacy alias - redirect to new function
  applyFilterAndRender();
}

function applyFilterAndRender() {
  // Filter tokens by source (client-side, since server doesn't support source filter)
  let filtered = allTokensData;
  if (currentFilter !== "all") {
    filtered = allTokensData.filter((token) => token.source === currentFilter);
  }

  // Tokens are already sorted server-side, just render
  renderTokenList(filtered);

  // Update badge count
  const badge = document.getElementById("tokenBadge");
  if (badge) {
    if (currentFilter === "all") {
      const displayCount = totalTokenCount || allTokensData.length;
      badge.textContent = `${displayCount} total`;
    } else {
      badge.textContent = `${filtered.length} from ${currentFilter}`;
    }
  }
}

// Attach sort button listeners
document
  .querySelector(".sort-buttons")
  .addEventListener("click", handleSortClick);

// Attach filter dropdown listener
document
  .getElementById("sourceFilter")
  .addEventListener("change", handleFilterChange);

// Prevent concurrent fetches
let isLoadingStats = false;

// Pre-process tokens: parse dates, normalize field names, format strings once
function preprocessTokens(tokens) {
  const currentYear = new Date().getFullYear();
  return tokens.map((token) => {
    const date = new Date(token.launchedAt);
    return {
      ...token,
      // Normalize API field names to camelCase used by renderTokenCard
      clankerUrl:
        token.clankerUrl ||
        token.clanker_url ||
        `https://clanker.world/clanker/${token.address}`,
      sourceUrl: token.sourceUrl || token.source_url || null,
      _launchedAtTs: date.getTime(),
      _dateStr: date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: date.getFullYear() !== currentYear ? "numeric" : undefined,
      }),
    };
  });
}

// Store current stats data globally for toggle updates
let currentStatsData = null;

// Animate counting from one number to another
function animateCount(element, from, to, duration = 500) {
  if (from === to) return;
  const start = performance.now();
  const diff = to - from;

  function update(currentTime) {
    const elapsed = currentTime - start;
    const progress = Math.min(elapsed / duration, 1);
    // Ease out quad
    const eased = 1 - (1 - progress) * (1 - progress);
    const current = Math.round(from + diff * eased);
    element.textContent = current;

    if (progress < 1) {
      requestAnimationFrame(update);
    }
  }

  requestAnimationFrame(update);
}

// Track previous token count for animation
let previousTokenCount = null;

// Format large numbers with commas (for burn amount)
function formatNumber(num) {
  return num.toLocaleString("en-US");
}

// Update stats display based on current mode (alltime vs 24h)
function updateStatsDisplay() {
  if (!currentStatsData) return;

  const data = currentStatsData;
  const mcapEl = document.getElementById("totalMcap");
  const volumeEl = document.getElementById("totalVolume");
  const agentFeesEl = document.getElementById("agentFees");
  const countEl = document.getElementById("tokenCount");
  const burnedEl = document.getElementById("burnedClawnch");
  const volumeLabelEl = document.getElementById("volumeLabel");
  const feesLabelEl = document.getElementById("feesLabel");

  // Use activeMarketCap (only tokens with 24h volume > 0) to exclude zero-volume tokens
  mcapEl.textContent = formatUsd(
    data.activeMarketCap || data.totalMarketCap || 0
  );

  // Update burned CLAWNCH (same for both modes - it's cumulative)
  if (burnedEl) {
    const burnedAmount = data.burnedClawnch || 0;
    burnedEl.textContent = formatNumber(burnedAmount);
  }

  // Get values - prefer true volume if available
  const trueVolumeAllTime = data.trueVolumeAllTime || 0;
  const volumeAllTime =
    trueVolumeAllTime > 0
      ? trueVolumeAllTime
      : data.volumeAllTime || data.totalVolumeAllTime || 0;
  const volume24h = data.volume24h || data.totalVolume24h || 0;
  const trueFeesAllTime = data.trueFeesAllTime || 0;
  const feesAllTime =
    trueFeesAllTime > 0
      ? trueFeesAllTime
      : data.agentFeesAllTime ||
        (data.agentFeesEarned && data.agentFeesEarned.usdAllTime) ||
        0;
  const fees24h =
    data.agentFees24h ||
    (data.agentFeesEarned && data.agentFeesEarned.usd24h) ||
    0;
  const countAllTime = data.tokenCount || 0;
  const count24h = data.tokenCount24h || 0;

  if (statsMode === "alltime") {
    volumeEl.textContent = formatUsd(
      volumeAllTime > 0 ? volumeAllTime : volume24h
    );
    agentFeesEl.textContent = formatUsd(
      feesAllTime > 0 ? feesAllTime : fees24h
    );
    if (volumeLabelEl) volumeLabelEl.textContent = "total volume";
    if (feesLabelEl) feesLabelEl.textContent = "agent fees earned";
    // Token count with animation
    const currentCount = parseInt(countEl.textContent, 10) || 0;
    if (currentCount !== countAllTime) {
      animateCount(countEl, currentCount, countAllTime);
    }
  } else {
    volumeEl.textContent = formatUsd(volume24h);
    agentFeesEl.textContent = formatUsd(fees24h);
    if (volumeLabelEl) volumeLabelEl.textContent = "24h volume";
    if (feesLabelEl) feesLabelEl.textContent = "24h agent fees";
    // Token count with animation (24h)
    const currentCount = parseInt(countEl.textContent, 10) || 0;
    if (currentCount !== count24h) {
      animateCount(countEl, currentCount, count24h);
    }
  }
}

// Set stats mode (alltime or 24h)
function setStatsMode(mode) {
  statsMode = mode;
  updateStatsDisplay();

  // Update toggle button states
  const allTimeBtn = document.getElementById("toggleAllTime");
  const btn24h = document.getElementById("toggle24h");

  if (allTimeBtn && btn24h) {
    if (mode === "alltime") {
      allTimeBtn.classList.add("active");
      btn24h.classList.remove("active");
    } else {
      allTimeBtn.classList.remove("active");
      btn24h.classList.add("active");
    }
  }

  // Update badge based on mode
  const badgeEl = document.getElementById("tokenBadge");
  if (badgeEl && currentStatsData) {
    const displayCount =
      mode === "alltime"
        ? currentStatsData.tokenCount || 0
        : currentStatsData.tokenCount24h || 0;
    badgeEl.textContent =
      displayCount + (mode === "alltime" ? " total" : " in 24h");
  }
}

// Render stats data (aggregate only - no token list)
function renderStatsData(data) {
  const topTokensEl = document.getElementById("topTokens");
  const countEl = document.getElementById("tokenCount");
  const badgeEl = document.getElementById("tokenBadge");
  const refreshEl = document.getElementById("refreshTime");

  // Store data globally for toggle updates
  currentStatsData = data;

  // Update stats based on current mode
  updateStatsDisplay();

  // Update badge based on mode
  const displayCount =
    statsMode === "alltime" ? data.tokenCount || 0 : data.tokenCount24h || 0;
  badgeEl.textContent =
    displayCount + (statsMode === "alltime" ? " total" : " in 24h");

  // Update refresh time (uses user's local timezone automatically via toLocaleTimeString)
  const updated = new Date(data.updatedAt);
  refreshEl.textContent = "updated " + updated.toLocaleTimeString();

  // Render top 5 tokens
  if (data.topTokens && data.topTokens.length > 0) {
    const topHtml = data.topTokens
      .map((token, i) => {
        // SECURITY: Escape all user-controlled data to prevent XSS
        const safeSymbol = escapeHtml(token.symbol || "");
        const safeName = escapeHtml(token.name || token.symbol || "");
        const safeClankerUrl =
          token.clankerUrl && isValidUrl(token.clankerUrl)
            ? escapeHtml(token.clankerUrl)
            : "";

        return `
      <div class="token-card">
        <div class="token-info">
          <div class="token-symbol">
            <span style="color: var(--text-muted); font-size: 14px;">#${
              i + 1
            }</span>
            $${safeSymbol}
            ${formatChange(token.priceChange24h)}
          </div>
          <div class="token-name">${safeName}</div>
          <div class="token-agent">
            ${formatPrice(token.priceUsd)} · MCap ${
          token.marketCap ? formatUsd(token.marketCap) : "-"
        }
          </div>
        </div>
        <div class="token-links">
          ${
            safeClankerUrl
              ? `<a href="${safeClankerUrl}" target="_blank" rel="noopener noreferrer" class="token-link primary">Trade</a>`
              : ""
          }
        </div>
      </div>
    `;
      })
      .join("");
    topTokensEl.className = "token-list";
    topTokensEl.innerHTML = topHtml;
  } else {
    topTokensEl.className = "empty-state";
    topTokensEl.innerHTML = "No tokens with price data yet.";
  }
}

async function loadStats() {
  // Prevent multiple concurrent fetches
  if (isLoadingStats) return;

  // Serve from client cache if fresh
  if (clientCache.isValid()) {
    renderStatsData(clientCache.stats);
    // Still load tokens if we don't have any yet
    if (allTokensData.length === 0) loadTokens();
    return;
  }

  // Stale-while-revalidate: show stale data immediately, then fetch fresh
  if (clientCache.isStale()) {
    renderStatsData(clientCache.stats);
    // Continue to fetch fresh data below
  }

  isLoadingStats = true;

  const topTokensEl = document.getElementById("topTokens");
  const tokenListEl = document.getElementById("tokenList");

  try {
    const res = await fetch("/api/stats");
    const data = await res.json();

    if (!data.success) {
      throw new Error("Failed to load stats");
    }

    // GUARD: Never accept data with zero market cap if we already have good data
    if (
      data.totalMarketCap === 0 &&
      data.activeMarketCap === 0 &&
      clientCache.stats &&
      clientCache.stats.totalMarketCap > 0
    ) {
      console.warn(
        "Ignoring stats response with $0 market cap - keeping cached data"
      );
      if (data.tokenCount > 0) {
        clientCache.stats.tokenCount = data.tokenCount;
        clientCache.stats.tokenCount24h = data.tokenCount24h;
      }
      renderStatsData(clientCache.stats);
      return;
    }

    // Update client cache and persist to localStorage for instant load
    clientCache.stats = data;
    clientCache.timestamp = Date.now();
    clientCache.save();

    // Render aggregate stats (no token list - that's loaded separately)
    renderStatsData(data);

    // Load tokens separately (paginated, much smaller payload)
    loadTokens();
  } catch (err) {
    console.error("Error loading stats:", err);
    // Only show error if we don't have cached data
    if (!clientCache.stats) {
      topTokensEl.className = "empty-state";
      topTokensEl.innerHTML = "Failed to load prices.";
      tokenListEl.className = "empty-state";
      tokenListEl.innerHTML =
        'Failed to load tokens. <a href="/api/tokens">View API</a>';
    }
  } finally {
    isLoadingStats = false;
  }
}

/**
 * Load token list from /api/tokens (paginated, with price data).
 * Called after stats load and on sort/filter changes.
 */
async function loadTokens(append = false) {
  if (isLoadingTokens) return;
  isLoadingTokens = true;

  const tokenListEl = document.getElementById("tokenList");

  try {
    const offset = append ? allTokensData.length : 0;
    const sort = currentSort;
    const res = await fetch(
      `/api/tokens?prices=1&sort=${sort}&limit=${TOKENS_PER_PAGE}&offset=${offset}`
    );
    const data = await res.json();

    if (!data.success) {
      throw new Error("Failed to load tokens");
    }

    totalTokenCount = data.pagination.total;

    // Preprocess the new tokens
    const newTokens = preprocessTokens(data.tokens || []);

    if (append) {
      allTokensData = allTokensData.concat(newTokens);
    } else {
      allTokensData = newTokens;
    }

    // Apply client-side filter (source filter) and render
    // Sorting is already done server-side, so no client-side sort needed
    applyFilterAndRender();
  } catch (err) {
    console.error("Error loading tokens:", err);
    if (!append && allTokensData.length === 0) {
      tokenListEl.className = "empty-state";
      tokenListEl.innerHTML =
        'Failed to load tokens. <a href="/api/tokens">View API</a>';
    }
  } finally {
    isLoadingTokens = false;
  }
}

// Visibility-aware polling - pause when tab is hidden to save resources
let pollIntervalId = null;
let countPollIntervalId = null;
let hiddenAt = null;
const POLL_INTERVAL = 5 * 60 * 1000; // 5 minutes for full stats
const COUNT_POLL_INTERVAL = 15 * 1000; // 15 seconds for count only

// Lightweight count-only fetch for real-time updates
async function loadCount() {
  try {
    const res = await fetch("/api/count");
    const data = await res.json();

    if (data.success && currentStatsData) {
      // Update the counts in our cached data
      const oldCount = currentStatsData.tokenCount;
      const oldCount24h = currentStatsData.tokenCount24h;

      currentStatsData.tokenCount = data.count;
      currentStatsData.tokenCount24h = data.count24h;

      // Only update display if counts changed
      if (oldCount !== data.count || oldCount24h !== data.count24h) {
        updateStatsDisplay();
        // Also update the badge
        const badgeEl = document.getElementById("tokenBadge");
        if (badgeEl) {
          badgeEl.textContent =
            (statsMode === "alltime" ? data.count : data.count24h) + " total";
        }
      }
    }
  } catch (err) {
    // Silent fail - count polling is non-critical
    console.debug("Count poll failed:", err);
  }
}

function startPolling() {
  if (pollIntervalId) return;
  pollIntervalId = setInterval(loadStats, POLL_INTERVAL);
}

function stopPolling() {
  if (pollIntervalId) {
    clearInterval(pollIntervalId);
    pollIntervalId = null;
  }
}

function startCountPolling() {
  if (countPollIntervalId) return;
  countPollIntervalId = setInterval(loadCount, COUNT_POLL_INTERVAL);
}

function stopCountPolling() {
  if (countPollIntervalId) {
    clearInterval(countPollIntervalId);
    countPollIntervalId = null;
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    stopPolling();
    stopCountPolling();
  } else {
    // Refresh immediately if hidden for >30 seconds
    if (hiddenAt && Date.now() - hiddenAt > 30000) {
      loadStats();
    }
    hiddenAt = null;
    startPolling();
    startCountPolling();
  }
});

// Load immediately - stats first, then tokens
loadStats();

// Start polling if tab is visible
if (!document.hidden) {
  startPolling();
  startCountPolling();
}

// Header scroll state
const header = document.querySelector("header");
let lastScroll = 0;

function updateHeaderState() {
  const scrollY = window.scrollY;
  if (scrollY > 10) {
    header.classList.add("scrolled");
  } else {
    header.classList.remove("scrolled");
  }
  lastScroll = scrollY;
}

window.addEventListener("scroll", updateHeaderState, { passive: true });
updateHeaderState();
