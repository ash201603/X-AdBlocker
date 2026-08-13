const DEFAULT_SETTINGS = {
  enabled: true,
  hidePromoted: true,
  hideSpam: true,
  sensitivity: "balanced",
  customKeywords: [],
  blockedHandles: [],
  allowedHandles: []
};

const DEFAULT_STATS = {
  totalBlocked: 0,
  promoted: 0,
  spam: 0,
  account: 0
};

const tabBlockedCounts = new Map();
let statsQueue = Promise.resolve();

chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get(["settings", "stats"]);
  await chrome.storage.local.set({
    settings: { ...DEFAULT_SETTINGS, ...(stored.settings || {}) },
    stats: { ...DEFAULT_STATS, ...(stored.stats || {}) }
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return;

  if (message.type === "UPDATE_BLOCKED_COUNT" && sender.tab?.id != null) {
    const count = Math.max(0, Number(message.count) || 0);
    tabBlockedCounts.set(sender.tab.id, count);
    updateBadge(sender.tab.id, count);
    return;
  }

  if (message.type === "GET_TAB_COUNT") {
    sendResponse({ count: tabBlockedCounts.get(Number(message.tabId)) || 0 });
    return;
  }

  if (message.type === "RECORD_BLOCK") {
    const category = ["promoted", "spam", "account"].includes(message.category)
      ? message.category
      : "spam";
    statsQueue = statsQueue.then(async () => {
      const { stats } = await chrome.storage.local.get("stats");
      const next = { ...DEFAULT_STATS, ...(stats || {}) };
      next.totalBlocked += 1;
      next[category] += 1;
      await chrome.storage.local.set({ stats: next });
    });
  }
});

chrome.tabs?.onRemoved?.addListener((tabId) => {
  tabBlockedCounts.delete(tabId);
});

function updateBadge(tabId, count) {
  const text = count > 999 ? "999+" : count > 0 ? String(count) : "";
  chrome.action.setBadgeBackgroundColor({ color: "#ef4444", tabId });
  if (typeof chrome.action.setBadgeTextColor === "function") {
    chrome.action.setBadgeTextColor({ color: "#ffffff", tabId });
  }
  chrome.action.setBadgeText({ text, tabId });
}
