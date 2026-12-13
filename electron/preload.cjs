// Pont minimal et explicite entre l'interface (isolée) et le moteur.
const { contextBridge, ipcRenderer } = require('electron')

const on = (channel) => (cb) => {
  const fn = (_e, data) => cb(data)
  ipcRenderer.on(channel, fn)
  return () => ipcRenderer.removeListener(channel, fn)
}

contextBridge.exposeInMainWorld('nova', {
  platform: process.platform,
  // version installée depuis le Microsoft Store (paquet MSIX) : catégories adultes toujours masquées
  msStore: !!process.windowsStore,
  setUiLang: (lang) => ipcRenderer.invoke('app:setLang', lang),
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    login: (form) => ipcRenderer.invoke('accounts:login', form),
    remove: (id) => ipcRenderer.invoke('accounts:remove', id),
    info: (id) => ipcRenderer.invoke('accounts:info', id),
  },
  xtream: {
    call: (accountId, action, params, opts) => ipcRenderer.invoke('xtream:call', accountId, action, params, opts),
    clearCache: (accountId) => ipcRenderer.invoke('xtream:clearCache', accountId),
  },
  player: {
    detect: () => ipcRenderer.invoke('player:detect'),
    play: (req) => ipcRenderer.invoke('player:play', req),
    stop: () => ipcRenderer.invoke('player:stop'),
    onProgress: on('player:progress'),
    onExit: on('player:exit'),
    onError: on('player:error'),
  },
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    add: (reqs) => ipcRenderer.invoke('downloads:add', reqs),
    pause: (id) => ipcRenderer.invoke('downloads:pause', id),
    resume: (id) => ipcRenderer.invoke('downloads:resume', id),
    remove: (id) => ipcRenderer.invoke('downloads:remove', id),
    hold: (on) => ipcRenderer.invoke('downloads:hold', on),
    space: () => ipcRenderer.invoke('downloads:space'),
    folder: () => ipcRenderer.invoke('downloads:folder'),
    chooseFolder: () => ipcRenderer.invoke('downloads:chooseFolder'),
    resetFolder: () => ipcRenderer.invoke('downloads:resetFolder'),
    onChange: on('downloads:changed'),
  },
  store: {
    get: (key) => ipcRenderer.invoke('store:get', key),
    set: (key, value) => ipcRenderer.invoke('store:set', key, value),
  },
  tmdb: {
    status: () => ipcRenderer.invoke('tmdb:status'),
    setKey: (key) => ipcRenderer.invoke('tmdb:setKey', key),
    clearKey: () => ipcRenderer.invoke('tmdb:clearKey'),
    searchPeople: (q) => ipcRenderer.invoke('tmdb:searchPeople', q),
    searchTitles: (q) => ipcRenderer.invoke('tmdb:searchTitles', q),
    person: (id) => ipcRenderer.invoke('tmdb:person', id),
    searchCompanies: (q) => ipcRenderer.invoke('tmdb:searchCompanies', q),
    company: (id) => ipcRenderer.invoke('tmdb:company', id),
    genre: (kind, id) => ipcRenderer.invoke('tmdb:genre', kind, id),
    find: (kind, title, year) => ipcRenderer.invoke('tmdb:find', kind, title, year),
    details: (kind, id) => ipcRenderer.invoke('tmdb:details', kind, id),
    collection: (id) => ipcRenderer.invoke('tmdb:collection', id),
  },
  display: {
    get: () => ipcRenderer.invoke('display:get'),
    set: (patch) => ipcRenderer.invoke('display:set', patch),
    onChange: on('display:changed'),
  },
  openLink: (name) => ipcRenderer.invoke('open:link', name),
  openTrailer: (youtubeId) => ipcRenderer.invoke('open:trailer', youtubeId),
  homeSync: (base, key, body) => ipcRenderer.invoke('sync:post', base, key, body),
})
