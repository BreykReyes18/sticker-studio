// Abre el editor en una pestaña (un popup se cerraría al elegir un archivo).
const openEditor = (hash = '') =>
  chrome.tabs.create({ url: chrome.runtime.getURL('index.html') + hash });

chrome.action.onClicked.addListener(() => openEditor());

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'crear-sticker',
    title: 'Crear sticker con esta imagen',
    contexts: ['image'],
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'crear-sticker' && info.srcUrl) {
    openEditor('#img=' + encodeURIComponent(info.srcUrl));
  }
});
