// Service worker: creates the offscreen "engine" document on demand and relays the toolbar/shortcut toggle.

let creating: Promise<void> | null = null;

async function ensureOffscreen() {
  const url = chrome.runtime.getURL('offscreen.html');
  const contexts = await (chrome.runtime as any).getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (contexts.length > 0) return;
  if (!creating) {
    const ready = new Promise<void>((resolve) => {
      const onMsg = (m: any) => {
        if (m?.type === 'offscreen-ready') {
          chrome.runtime.onMessage.removeListener(onMsg);
          resolve();
        }
      };
      chrome.runtime.onMessage.addListener(onMsg);
      setTimeout(resolve, 3000); // don't hang forever if the ping is missed
    });
    creating = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: [chrome.offscreen.Reason.WORKERS],
        justification: 'Runs the on-device Whisper speech recognition and translation models.',
      })
      .then(() => ready)
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'ensure-engine') {
    ensureOffscreen().then(
      () => sendResponse({ ok: true }),
      (e) => sendResponse({ ok: false, error: String(e?.message || e) }),
    );
    return true;
  }
  if (msg?.type === 'stop-engine') {
    // The speed test needs the graphics card to itself; a model still loading in the engine would skew it (or hang it).
    chrome.offscreen.closeDocument().then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: true }), // there was none
    );
    return true;
  }
  if (msg?.type === 'open-check') {
    chrome.runtime.openOptionsPage();
    return false;
  }
  return false;
});

function toggle(tabId?: number) {
  if (tabId !== undefined) chrome.tabs.sendMessage(tabId, { type: 'toggle-panel' }).catch(() => {});
}
chrome.action.onClicked.addListener((tab) => toggle(tab.id));
chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === 'toggle-panel') toggle(tab?.id);
});
