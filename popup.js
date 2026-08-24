'use strict';

const P = (id) => document.getElementById(id);

const KEYS = {
  inkShout: 'nlp_inkShout',
  inkThreshold: 'nlp_inkThreshold',
  clickShout: 'nlp_clickShout',
  clickChance: 'nlp_clickChance',
  showButtons: 'nlp_showButtons',
};
const DEFAULTS = {
  inkShout: true,
  inkThreshold: 0.1,
  clickShout: true,
  clickChance: 20,
  showButtons: true,
};

const $ = {
  inkShout: P('inkShout'),
  inkThreshold: P('inkThreshold'),
  clickShout: P('clickShout'),
  clickChance: P('clickChance'),
  showButtons: P('showButtons'),
};
const statusEl = P('status');

// 载入当前配置
chrome.storage.local.get(KEYS, (v) => {
  $.inkShout.checked = v[KEYS.inkShout] ?? DEFAULTS.inkShout;
  $.inkThreshold.value = v[KEYS.inkThreshold] ?? DEFAULTS.inkThreshold;
  $.clickShout.checked = v[KEYS.clickShout] ?? DEFAULTS.clickShout;
  $.clickChance.value = v[KEYS.clickChance] ?? DEFAULTS.clickChance;
  $.showButtons.checked = v[KEYS.showButtons] ?? DEFAULTS.showButtons;
  P('clickChanceVal').textContent = $.clickChance.value + '%';
});

// 改动即存（content script 通过 storage.onChanged 热更新，无需刷新页面）
function bind(key, el, transform) {
  el.addEventListener('change', () => {
    const raw = transform ? transform(el) : el.value;
    chrome.storage.local.set({ [KEYS[key]]: raw });
  });
}
bind('inkShout', $.inkShout, (el) => el.checked);
bind('inkThreshold', $.inkThreshold, (el) => Number(el.value));
bind('clickShout', $.clickShout, (el) => el.checked);
bind('clickChance', $.clickChance, (el) => Number(el.value));
bind('showButtons', $.showButtons, (el) => el.checked);
$.clickChance.addEventListener('input', () => {
  P('clickChanceVal').textContent = $.clickChance.value + '%';
});

// 测试喊：给当前标签页的 content script 发指令
P('testBtn').addEventListener('click', async () => {
  statusEl.textContent = '';
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) { statusEl.textContent = '找不到当前标签页'; return; }
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'niulai:shout' });
    statusEl.textContent = resp && resp.ok ? '已喊！去看看右下角那头牛 🐮' : '发送失败';
  } catch (e) {
    statusEl.textContent = '当前页面不在 wplace.live，没有牛来（先打开游戏页）';
  }
});