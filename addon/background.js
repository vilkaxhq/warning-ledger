// Adds the context-menu item and hands the selected text to the popup.

const MENU_ID = "warning-ledger-check";

browser.runtime.onInstalled.addListener(() => {
  browser.contextMenus.create({
    id: MENU_ID,
    title: "Check selected text with Warning Ledger",
    contexts: ["selection"],
  });
});

browser.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== MENU_ID || !info.selectionText) return;
  await browser.storage.session.set({ pending: info.selectionText.slice(0, 5000) });
  try {
    await browser.action.openPopup();
  } catch {
    // Some windows cannot show the popup; use a tab instead.
    await browser.tabs.create({ url: browser.runtime.getURL("popup/popup.html?tab=1") });
  }
});
