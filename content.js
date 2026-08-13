(() => {
  "use strict";

  const DEFAULT_SETTINGS = {
    enabled: true,
    hidePromoted: true,
    hideSpam: true,
    sensitivity: "balanced",
    customKeywords: [],
    blockedHandles: [],
    allowedHandles: []
  };

  const BUILTIN_KEYWORDS = [
    "同城约", "约炮", "包养", "裸聊", "福利姬", "空降", "出原盘",
    "线下资源", "真实资源", "找炮友", "找性伴侣", "同城上门",
    "主页进群", "查看主页简介", "点击主页", "色情资源", "成人资源",
    "高端外围", "兼职赚钱", "加v", "加微", "电报群", "telegram群", 
    "免费破处", "找主人"

  ];

  const STRONG_PATTERNS = [
    /(?:同城|附近).{0,8}(?:约|上门|空降)/i,
    /(?:约炮|裸聊|包养|外围|援交|性伴侣)/i,
    /(?:资源|福利|原盘).{0,10}(?:加微|加v|电报|telegram|进群|主页)/i,
    /(?:加微|加v|电报|telegram).{0,10}(?:看片|资源|福利|约|群)/i,
    /(?:主页|简介).{0,8}(?:进群|看片|资源|联系|上车)/i
  ];

  const DISPLAY_NAME_SPAM_PATTERNS = [
    /(?:免费|无偿|同城|线下).{0,6}(?:约炮|破处|裸聊|上门|空降|可约)/i,
    /(?:约炮|破处|裸聊|外围).{0,6}(?:免费|无偿|私信|主页|可约)/i,
    /(?:👉|🔞|✈️).{0,4}(?:免费|无偿|约炮|破处|裸聊)/i
  ];

  const PROMOTED_TEXT = /^(promoted|ad|ads|赞助|推广|廣告)$/i;
  const CUSTOM_KEYWORD_TEXT_HAN_LIMIT = 20;
  const RESERVED_PATHS = new Set([
    "home", "explore", "notifications", "messages", "i", "search",
    "settings", "compose", "tos", "privacy"
  ]);

  let settings = { ...DEFAULT_SETTINGS };
  let scanTimer = 0;
  let observer = null;
  let stopped = false;
  const countedKeys = new Set();

  if (typeof globalThis.__XAB_TEST_HOOK__ === "function") {
    globalThis.__XAB_TEST_HOOK__({ scoreSpam, getPromotedLabel, getCustomKeywordHits });
  } else {
    void init().catch(handleContextError);
  }

  async function init() {
    if (!isExtensionContextValid()) {
      stopExtension();
      return;
    }

    const stored = await chrome.storage.local.get("settings");
    if (stopped) return;
    settings = normalizeSettings(stored.settings);
    scan();

    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, { childList: true, subtree: true });

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (stopped || !isExtensionContextValid()) {
          stopExtension();
          return;
        }
        if (area !== "local" || !changes.settings) return;
        settings = normalizeSettings(changes.settings.newValue);
        resetVisibleResults();
        scheduleScan();
      });
    } catch (error) {
      handleContextError(error);
      return;
    }

    window.addEventListener("pageshow", scheduleScan);
  }

  function normalizeSettings(value) {
    const merged = { ...DEFAULT_SETTINGS, ...(value || {}) };
    for (const key of ["customKeywords", "blockedHandles", "allowedHandles"]) {
      merged[key] = Array.isArray(merged[key]) ? merged[key] : [];
    }
    return merged;
  }

  function scheduleScan() {
    if (stopped || !isExtensionContextValid()) {
      stopExtension();
      return;
    }
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 250);
  }

  function scan() {
    if (stopped || !isExtensionContextValid()) {
      stopExtension();
      return;
    }
    cleanupDetachedPlaceholders();
    if (!settings.enabled) {
      restoreAll();
      notifyCount();
      return;
    }

    document.querySelectorAll('article[data-testid="tweet"]').forEach((article) => {
      inspectArticle(article);
    });
    notifyCount();
  }

  function inspectArticle(article) {
    const tweetText = getTweetText(article);
    const displayName = getDisplayName(article);
    const handle = getHandle(article);
    const contentKey = `${handle || "unknown"}:${hash(`${displayName}\n${tweetText}`)}`;

    if (article.dataset.xabContentKey === contentKey || article.dataset.xabBypass === contentKey) {
      return;
    }

    restoreArticle(article);
    article.dataset.xabContentKey = contentKey;

    const result = classify(article, tweetText, displayName, handle);
    if (!result) return;

    hideArticle(article, {
      ...result,
      handle,
      contentKey
    });
  }

  function classify(article, text, displayName, handle) {
    const normalizedHandle = normalizeHandle(handle);
    const allowed = new Set(settings.allowedHandles.map(normalizeHandle));
    const blocked = new Set(settings.blockedHandles.map(normalizeHandle));

    if (normalizedHandle && blocked.has(normalizedHandle)) {
      return { category: "account", reason: `已屏蔽账号 @${normalizedHandle}` };
    }

    const promotedLabel = settings.hidePromoted ? getPromotedLabel(article) : "";
    if (promotedLabel) {
      return {
        category: "promoted",
        reason: `X 推广内容：检测到明确标签“${promotedLabel}”`
      };
    }

    if (!settings.hideSpam || (normalizedHandle && allowed.has(normalizedHandle))) {
      return null;
    }

    const customKeywordHits = getCustomKeywordHits(text, displayName);
    if (customKeywordHits.length) {
      return {
        category: "spam",
        reason: `命中自定义关键词：${customKeywordHits.slice(0, 3).join("、")}`
      };
    }

    const verdict = scoreSpam(text, displayName);
    const threshold = { relaxed: 5, balanced: 3, strict: 2 }[settings.sensitivity] || 3;
    if (verdict.score < threshold) return null;

    return {
      category: "spam",
      reason: verdict.hits.length
        ? `疑似色情引流/垃圾内容：${verdict.hits.slice(0, 3).join("、")}`
        : "疑似色情引流/垃圾内容"
    };
  }

  function getPromotedLabel(article) {
    for (const node of article.querySelectorAll("span")) {
      if (node.closest('[data-testid="User-Name"], [data-testid="tweetText"]')) {
        continue;
      }
      const label = (node.textContent || "").trim();
      if (PROMOTED_TEXT.test(label)) return label;
    }
    return "";
  }

  function getCustomKeywordHits(text, displayName = "") {
    const compact = String(text || "").replace(/\s+/g, " ").toLowerCase();
    const compactName = String(displayName || "").replace(/\s+/g, " ").toLowerCase();

    const keywords = settings.customKeywords
      .map((item) => String(item).trim().replace(/\s+/g, " ").toLowerCase())
      .filter(Boolean);
    const uniqueKeywords = [...new Set(keywords)];
    const hits = uniqueKeywords.filter((keyword) => compactName.includes(keyword));

    const hanCount = (compact.match(/\p{Script=Han}/gu) || []).length;
    if (hanCount <= CUSTOM_KEYWORD_TEXT_HAN_LIMIT) {
      hits.push(...uniqueKeywords.filter((keyword) => compact.includes(keyword)));
    }

    return [...new Set(hits)];
  }

  function scoreSpam(text, displayName = "") {
    const compact = String(text || "").replace(/\s+/g, " ").toLowerCase();
    const compactName = String(displayName || "").replace(/\s+/g, " ").toLowerCase();
    const combined = `${compactName}\n${compact}`.trim();
    if (!combined) return { score: 0, hits: [] };

    let score = 0;
    const hits = [];

    for (const pattern of DISPLAY_NAME_SPAM_PATTERNS) {
      if (pattern.test(compactName)) {
        score += 4;
        hits.push("账号名引流话术");
        break;
      }
    }

    for (const pattern of STRONG_PATTERNS) {
      if (pattern.test(combined)) {
        score += 3;
        hits.push("组合引流话术");
        break;
      }
    }

    const keywords = BUILTIN_KEYWORDS
      .map((item) => String(item).trim().toLowerCase())
      .filter(Boolean);

    for (const keyword of new Set(keywords)) {
      if (combined.includes(keyword)) {
        score += keyword.length >= 4 ? 2 : 1;
        hits.push(keyword);
      }
    }

    const hasContact = /(?:t\.me\/|telegram|电报|加微|加v|vx[:：]|微信[:：])/i.test(combined);
    const hasSalesHook = /(?:免费|进群|资源|福利|主页|私信|联系|上门|空降)/i.test(combined);
    if (hasContact && hasSalesHook) {
      score += 2;
      hits.push("站外联系方式");
    }

    if ((combined.match(/(?:👉|✈️|🔞|💋|🍑|🍆|💦)/g) || []).length >= 3) {
      score += 1;
      hits.push("高密度引流符号");
    }

    return { score, hits: [...new Set(hits)] };
  }

  function hideArticle(article, finding) {
    article.classList.add("xab-hidden-tweet");
    article.dataset.xabHidden = "true";

    const placeholder = document.createElement("div");
    placeholder.className = "xab-placeholder";
    placeholder.dataset.xabFor = finding.contentKey;
    placeholder.setAttribute("role", "status");

    const row = document.createElement("div");
    row.className = "xab-placeholder__row";

    const shield = document.createElement("span");
    shield.className = "xab-placeholder__shield";
    shield.textContent = "已隐藏";

    const reason = document.createElement("span");
    reason.className = "xab-placeholder__reason";
    reason.textContent = finding.reason;

    row.append(shield, reason);
    row.append(makeButton("临时查看", () => {
      article.dataset.xabBypass = finding.contentKey;
      restoreArticle(article);
      notifyCount();
    }));

    if (finding.handle) {
      row.append(makeButton("永久放行", async () => {
        await updateHandleLists(finding.handle, "allow");
      }));
      if (finding.category !== "account") {
        row.append(makeButton("屏蔽此账号", async () => {
          await updateHandleLists(finding.handle, "block");
        }));
      }
    }

    placeholder.appendChild(row);
    article.parentNode?.insertBefore(placeholder, article);
    article._xabPlaceholder = placeholder;

    if (!countedKeys.has(finding.contentKey)) {
      countedKeys.add(finding.contentKey);
      safeSendMessage({
        type: "RECORD_BLOCK",
        category: finding.category
      });
    }
  }

  function makeButton(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void onClick();
    });
    return button;
  }

  async function updateHandleLists(handle, action) {
    try {
      if (stopped || !isExtensionContextValid()) {
        stopExtension();
        return;
      }
      const current = await chrome.storage.local.get("settings");
      const next = normalizeSettings(current.settings);
      const target = normalizeHandle(handle);
      const blocked = new Set(next.blockedHandles.map(normalizeHandle));
      const allowed = new Set(next.allowedHandles.map(normalizeHandle));

      if (action === "allow") {
        blocked.delete(target);
        allowed.add(target);
      } else {
        allowed.delete(target);
        blocked.add(target);
      }

      next.blockedHandles = [...blocked].filter(Boolean).sort();
      next.allowedHandles = [...allowed].filter(Boolean).sort();
      await chrome.storage.local.set({ settings: next });
    } catch (error) {
      handleContextError(error);
    }
  }

  function getTweetText(article) {
    const tweetText = article.querySelector('[data-testid="tweetText"]');
    return (tweetText?.textContent || "").trim();
  }

  function getDisplayName(article) {
    const nameArea = article.querySelector('[data-testid="User-Name"]');
    if (!nameArea) return "";

    const handle = normalizeHandle(getHandle(article));
    const candidates = Array.from(nameArea.querySelectorAll('a[href^="/"]'))
      .filter((anchor) => {
        const pathHandle = normalizeHandle(
          (anchor.getAttribute("href") || "").split(/[/?#]/).filter(Boolean)[0]
        );
        const text = (anchor.textContent || "").trim();
        return pathHandle === handle && text && !text.startsWith("@");
      });

    return (candidates[0]?.textContent || nameArea.textContent || "").trim();
  }

  function getHandle(article) {
    const nameArea = article.querySelector('[data-testid="User-Name"]') || article;
    for (const anchor of nameArea.querySelectorAll('a[href^="/"]')) {
      const first = (anchor.getAttribute("href") || "").split(/[/?#]/).filter(Boolean)[0];
      if (first && !RESERVED_PATHS.has(first.toLowerCase())) return first;
    }
    const match = (nameArea.textContent || "").match(/@([A-Za-z0-9_]{1,15})/);
    return match?.[1] || "";
  }

  function normalizeHandle(value) {
    return String(value || "").trim().replace(/^@/, "").toLowerCase();
  }

  function restoreArticle(article) {
    article.classList.remove("xab-hidden-tweet");
    delete article.dataset.xabHidden;
    article._xabPlaceholder?.remove();
    article._xabPlaceholder = null;
  }

  function restoreAll() {
    document.querySelectorAll('article[data-xab-hidden="true"]').forEach(restoreArticle);
    document.querySelectorAll(".xab-placeholder").forEach((node) => node.remove());
  }

  function resetVisibleResults() {
    document.querySelectorAll('article[data-testid="tweet"]').forEach((article) => {
      restoreArticle(article);
      delete article.dataset.xabContentKey;
      delete article.dataset.xabBypass;
    });
  }

  function cleanupDetachedPlaceholders() {
    document.querySelectorAll(".xab-placeholder").forEach((placeholder) => {
      const next = placeholder.nextElementSibling;
      if (!next?.matches?.('article[data-testid="tweet"][data-xab-hidden="true"]')) {
        placeholder.remove();
      }
    });
  }

  function notifyCount() {
    const count = document.querySelectorAll('article[data-xab-hidden="true"]').length;
    safeSendMessage({ type: "UPDATE_BLOCKED_COUNT", count });
  }

  function safeSendMessage(message) {
    if (stopped || !isExtensionContextValid()) {
      stopExtension();
      return;
    }
    try {
      const pending = chrome.runtime.sendMessage(message);
      if (pending && typeof pending.catch === "function") {
        pending.catch(handleContextError);
      }
    } catch (error) {
      handleContextError(error);
    }
  }

  function isExtensionContextValid() {
    try {
      return Boolean(chrome?.runtime?.id);
    } catch {
      return false;
    }
  }

  function handleContextError(error) {
    const message = String(error?.message || error || "");
    if (!isExtensionContextValid() || /extension context invalidated/i.test(message)) {
      stopExtension();
      return;
    }
    console.error("[X 清净助手]", error);
  }

  function stopExtension() {
    if (stopped) return;
    stopped = true;
    clearTimeout(scanTimer);
    observer?.disconnect();
    observer = null;
    window.removeEventListener("pageshow", scheduleScan);
    restoreAll();
  }

  function hash(text) {
    let value = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 16777619);
    }
    return (value >>> 0).toString(36);
  }
})();
