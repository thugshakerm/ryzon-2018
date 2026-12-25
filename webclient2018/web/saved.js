const NAMESPACE = 'SavedSettings';

function isSettings(text) {
  if (typeof text !== 'string') return false;
  const value = JSON.parse(text);
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createSavedSettings(userId, storage = globalThis.localStorage) {
  const key = `game-settings-${userId}`;
  const read = () => {
    try {
      const text = storage.getItem(key);
      return isSettings(text) ? text : '{}';
    } catch {
      return '{}';
    }
  };
  return {
    text: read(),
    onNotification(data) {
      if (!data.includes(NAMESPACE)) return;
      try {
        const m = JSON.parse(data);
        if (m?.to === NAMESPACE && isSettings(m.values)) storage.setItem(key, m.values);
      } catch (error) {
        console.warn(`game settings were not saved: ${error?.message ?? error}`);
      }
    },
  };
}
