export function createMiniState(start) {
  const TABS = ['shop', 'apps', 'connect'];
  const ALIASES = { rustore: 'apps' };
  const resolve = (id) => {
    if (typeof id !== 'string') return undefined;
    if (TABS.includes(id)) return id;
    if (Object.prototype.hasOwnProperty.call(ALIASES, id)) return ALIASES[id];
    return undefined;
  };
  let active = resolve(start) ?? 'shop';
  const views = new Map();
  return {
    get active() {
      return active;
    },
    select(id) {
      const tab = resolve(id);
      if (tab === undefined || tab === active) return false;
      active = tab;
      return true;
    },
    view(id = active) {
      const tab = resolve(id);
      if (tab === undefined) return undefined;
      let state = views.get(tab);
      if (!state) {
        state = { query: '', filter: 'all', scroll: 0, limit: 24 };
        views.set(tab, state);
      }
      return state;
    },
    back() {
      if (active === 'shop') return false;
      active = 'shop';
      return true;
    },
  };
}
