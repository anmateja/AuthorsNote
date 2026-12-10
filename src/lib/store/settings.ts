/**
 * Settings. For now this holds what the other parts of the store need to change them,
 * and the settings actions are in index.ts.
 */
import { SETTINGS_KEY, write } from './persistence';
import { setState, state, type Settings } from './state';

export function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  write(SETTINGS_KEY, settings);
  setState({ settings });
}
