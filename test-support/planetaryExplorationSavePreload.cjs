const { contextBridge } = require('electron');

const saves = new Map();
contextBridge.exposeInMainWorld('saveSlots', {
  list: async () => [...saves.keys()],
  read: async (id) => saves.get(id) ?? null,
  write: async (id, save) => {
    saves.set(id, save);
  },
});
