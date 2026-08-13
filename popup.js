const DEFAULT_SETTINGS = {
  enabled: true,
  hidePromoted: true,
  hideSpam: true
};

const DEFAULT_STATS = {
  totalBlocked: 0,
  promoted: 0,
  spam: 0
};

init();

async function init() {
  const stored = await chrome.storage.local.get(["settings", "stats"]);
  const settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
  const stats = { ...DEFAULT_STATS, ...(stored.stats || {}) };

  for (const key of ["enabled", "hidePromoted", "hideSpam"]) {
    const input = document.getElementById(key);
    input.checked = Boolean(settings[key]);
    input.addEventListener("change", () => saveSetting(key, input.checked));
  }

  renderStatus(settings.enabled);
  document.getElementById("totalBlocked").textContent = stats.totalBlocked;
  document.getElementById("promoted").textContent = stats.promoted;
  document.getElementById("spam").textContent = stats.spam;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id != null) {
    const response = await chrome.runtime.sendMessage({
      type: "GET_TAB_COUNT",
      tabId: tab.id
    });
    document.getElementById("pageCount").textContent = response?.count || 0;
  }

  document.getElementById("openOptions").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });
}

async function saveSetting(key, value) {
  const { settings } = await chrome.storage.local.get("settings");
  const next = { ...DEFAULT_SETTINGS, ...(settings || {}), [key]: value };
  await chrome.storage.local.set({ settings: next });
  if (key === "enabled") renderStatus(value);
}

function renderStatus(enabled) {
  const status = document.getElementById("status");
  status.textContent = enabled ? "已开启" : "已暂停";
  status.classList.toggle("off", !enabled);
}
