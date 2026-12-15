/* Lookout Autofill background: after you press Submit, spot the thank-you page and mark the application Submitted in Lookout. */
const THANKS = /(?<!\b(?:once|after|when|if|before|until|upon)\b[^.!?\n]{0,40})(?<!\b(?:could(?:n['’]t| not)|can(?:['’]t|not)|(?:unable|failed) to)\s+(?:confirm|verify|tell|determine|check|ensure|guarantee)\b[^.!?\n]{0,40})(?:thank(?:s|[ -]?you)(?: (?:so (?:very )?much|very much|again))? for (?:applying|your application|submitting|your submission)|(?<!\bno\s+)(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)(?:application|submission|candidacy) (?:has (?:successfully |now )?been |was )?(?:successfully )?(?:received|submitted|sent)\b(?!\s+unsuccessfully\b)|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)(?:application|submission|candidacy) is (?:now )?(?:successfully )?(?:received|submitted|sent)\b(?!\s+(?:unsuccessfully|only|once|when|after|until|if)\b)|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)application (?:for|to|with) (?:[^.!?\n]|\.(?=\S)|(?<=\b(?:sr|jr|inc|co|corp|ltd|llc|mgr|assoc|asst|st|dept))\.){1,80}? (?:has (?:successfully |now )?been|was) (?:successfully )?(?:received|submitted|sent)\b(?!\s+unsuccessfully\b)|we(?:'ve|’ve| have)? (?:successfully )?(?:received|got) your (?:application|submission)|you(?:'ve|’ve| have) (?:successfully )?submitted your (?:application|submission)\b|(?<!(?:\bnot|\bnever|n't|n’t)\s+(?:(?:be|been|yet)\s+){0,2})\bsuccessfully (?:applied|submitted)\b|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)\b(?:application|submission) (?:is |has been |was )?(?:now |successfully )?completed?(?: successfully)?(?=\s*(?:[.!\n]|$))|(?<!(?:\bnot|\bnever|n't|n’t)\s+(?:(?:be|been|yet)\s+){0,2})\bapplied successfully\b|you(?:'ve|’ve| have) successfully completed (?:the|your) application\b|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?)\byour application is in(?=\s*(?:[.!\n]|$))|(?:r[eé]sum[eé]|cv) (?:has been|was) (?:successfully )?submitted\b|you(?:'ve|’ve| have) (?:successfully |now )?applied(?: (?:to|for) (?![^.!?\n]*\b(?:before|previously|already)\b)[^.!?\n]{1,80}?)?(?=\s*(?:[.!\n]|$))|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)application (?:for|to|with) (?:[^.!?\n]|\.(?=\S)|(?<=\b(?:sr|jr|inc|co|corp|ltd|llc|mgr|assoc|asst|st|dept))\.){1,80}? (?:is|has been|was) (?:now |successfully )?completed?(?: successfully)?(?=\s*(?:[.!\n]|$))|(?<=(?:^|[.!?\n])\s*)you applied (?:to|for) (?![^.!?\n]*\b(?:before|previously|already)\b)[^.!?\n]{1,80}?(?=\s*(?:[.!\n]|$))|\byour application is (?:now )?on its way\b|(?:^|\n)\s*applied!(?=\s*(?:\n|$)))/i;

/** The base domain of a URL ("job-boards.greenhouse.io" -> "greenhouse.io", "acme.co.uk" -> "acme.co.uk"), or null. */
function site(url) {
  try {
    const labels = new URL(url).hostname.toLowerCase().split(".");
    const n = labels.length;
    const sld = n >= 3 && labels[n - 1].length === 2 && /^(co|com|org|net|ac|gov|edu)$/.test(labels[n - 2]);
    return labels.slice(sld ? -3 : -2).join(".") || null;
  } catch {
    return null;
  }
}

/** A thank-you counts only on a site the application was filled on: another employer's page or a webmail tab is not ours (#1052). */
function ours(watch, url) {
  return !watch.sites || !watch.sites.length || watch.sites.includes(site(url));
}

async function watches() {
  return (await browser.storage.session.get("watches")).watches || {};
}

async function saveWatches(w) {
  await browser.storage.session.set({ watches: w });
}

async function mark(tabId, url, text) {
  const w = await watches();
  const watch = w[tabId];
  if (!watch) return { ok: false, error: "Fill an application in this tab first." };
  const { cfg } = await browser.storage.local.get("cfg");
  if (!cfg || !cfg.token) return { ok: false, error: "Add your extension token in Settings." };
  try {
    const res = await fetch(`${watch.server}/api/ext/applications/${watch.appId}/submitted`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
      body: JSON.stringify({ ...(url ? { url: url.slice(0, 2000) } : {}), ...(text ? { text: text.slice(0, 300) } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || `Lookout answered ${res.status}` };
    delete w[tabId];
    await saveWatches(w);
    await browser.action.setBadgeBackgroundColor({ tabId, color: "#2E7D32" });
    await browser.action.setBadgeText({ tabId, text: "✓" });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

browser.runtime.onMessage.addListener(async (msg, sender) => {
  const w = await watches();
  if (msg.type === "lookout-watch") {
    w[msg.tabId] = { appId: msg.appId, server: msg.server, armed: false, until: Date.now() + 60 * 60_000 };
    await saveWatches(w);
    return { ok: true };
  }
  const tabId = msg.tabId ?? sender.tab?.id;
  if (msg.type === "lookout-armed" && w[tabId]) {
    // The sites of the tab and of the frame Submit was pressed in: an embedded form's thank-you can show on either.
    const sites = [...new Set([sender.url, sender.tab?.url].map((u) => u && site(u)).filter(Boolean))];
    w[tabId] = { ...w[tabId], armed: true, until: Date.now() + 15 * 60_000, sites };
    await saveWatches(w);
    return { ok: true };
  }
  if (msg.type === "lookout-thanks" && w[tabId]?.armed && ours(w[tabId], msg.url)) return mark(tabId, msg.url, msg.text);
  if (msg.type === "lookout-mark") return mark(tabId);
});

// Pages that navigate to a confirmation page after Submit: check each page the armed tab loads.
browser.webNavigation.onCompleted.addListener(async ({ tabId, frameId, url }) => {
  const w = await watches();
  const watch = w[tabId];
  if (!watch || !watch.armed) return;
  if (Date.now() > watch.until) {
    delete w[tabId];
    return saveWatches(w);
  }
  if (!ours(watch, url)) return;
  const [r] = await browser.scripting
    .executeScript({ target: { tabId, frameIds: [frameId] }, func: (src) => (document.body?.innerText.match(new RegExp(src, "i")) || [null])[0], args: [THANKS.source] })
    .catch(() => []);
  if (r && r.result) await mark(tabId, url, r.result);
});

browser.tabs.onRemoved.addListener(async (tabId) => {
  const w = await watches();
  if (w[tabId]) {
    delete w[tabId];
    await saveWatches(w);
  }
});
