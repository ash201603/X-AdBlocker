const DEFAULT_SETTINGS = {
  enabled: true,
  hidePromoted: true,
  hideSpam: true,
  sensitivity: "balanced",
  customKeywords: [],
  blockedHandles: [],
  allowedHandles: []
};

let saveTimer = 0;

init();

async function init() {
  const { settings } = await chrome.storage.local.get("settings");
  const current = { ...DEFAULT_SETTINGS, ...(settings || {}) };

  const sensitivity = document.querySelector(
    `input[name="sensitivity"][value="${current.sensitivity}"]`
  ) || document.querySelector('input[name="sensitivity"][value="balanced"]');
  sensitivity.checked = true;

  for (const key of ["customKeywords", "blockedHandles", "allowedHandles"]) {
    document.getElementById(key).value = (current[key] || []).join("\n");
  }

  document.querySelectorAll('input[name="sensitivity"]').forEach((input) => {
    input.addEventListener("change", scheduleSave);
  });
  for (const key of ["customKeywords", "blockedHandles", "allowedHandles"]) {
    document.getElementById(key).addEventListener("input", scheduleSave);
  }

  document.getElementById("resetStats").addEventListener("click", async () => {
    await chrome.storage.local.set({
      stats: { totalBlocked: 0, promoted: 0, spam: 0, account: 0 }
    });
    showSaved("统计已清空");
  });
}

function scheduleSave() {
  clearTimeout(saveTimer);
  const state = document.getElementById("saveState");
  state.textContent = "正在保存…";
  state.classList.add("saving");
  saveTimer = setTimeout(save, 350);
}

async function save() {
  const { settings } = await chrome.storage.local.get("settings");
  const next = {
    ...DEFAULT_SETTINGS,
    ...(settings || {}),
    sensitivity: document.querySelector('input[name="sensitivity"]:checked').value,
    customKeywords: parseLines("customKeywords", false),
    blockedHandles: parseLines("blockedHandles", true),
    allowedHandles: parseLines("allowedHandles", true)
  };

  const allowed = new Set(next.allowedHandles);
  next.blockedHandles = next.blockedHandles.filter((handle) => !allowed.has(handle));
  await chrome.storage.local.set({ settings: next });
  showSaved("已保存");
}

function parseLines(id, handles) {
  return [...new Set(
    document.getElementById(id).value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => handles ? line.replace(/^@/, "").toLowerCase() : line)
  )].sort();
}

function showSaved(text) {
  const state = document.getElementById("saveState");
  state.textContent = text;
  state.classList.remove("saving");
}
