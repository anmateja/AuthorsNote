/**
 * Settings: changing them, the colour theme, the notices about stored data, and the
 * settings actions.
 */
import { clampMinutes } from '../sprint';
import { cleanCustomFormat, type CustomFormat } from '../customFormat';
import { toMonthKey, type DayKey, type MonthKey } from '../dates';
import { desktop, type SpellLanguage } from '../desktop';
import { askToKeepData, DAILY_KEY, forgetSetAside, SETTINGS_KEY, write } from './persistence';
import { removeProblem } from './problems';
import { clampSplit, DEFAULT_GOAL, setState, state, type Settings, type SplitSide, type Theme } from './state';

export function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  write(SETTINGS_KEY, settings);
  setState({ settings });
}

/**
 * Applies the colour theme: data-theme on <html> switches the CSS colours
 * (styles.css), and on the desktop the window frame and menus follow too.
 * index.html sets data-theme before the app loads, so there's no flash of
 * the wrong colours; this keeps it in step afterwards.
 */
export function applyTheme(theme: Theme | null) {
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  desktop?.setTheme(theme ?? 'system');
}

// ---------- actions ----------

export const settingsActions = {
  setGoal(month: MonthKey, goal: number) {
    updateSettings({ goals: { ...state.settings.goals, [month]: Math.max(0, Math.round(goal)) } });
  },

  setCountSince(day: DayKey | null) {
    updateSettings({ countSince: day });
  },

  setWeekStartsOn(weekStartsOn: 0 | 1) {
    updateSettings({ weekStartsOn });
  },

  /** Adds a custom format, or replaces the saved one with the same id. Returns the format as saved. */
  saveCustomFormat(format: CustomFormat): CustomFormat {
    const clean = cleanCustomFormat(format);
    if (!clean) throw new Error('A custom format needs a name.');
    const list = state.settings.customFormats;
    const i = list.findIndex((f) => f.id === clean.id);
    updateSettings({ customFormats: i < 0 ? [...list, clean] : list.map((f, j) => (j === i ? clean : f)) });
    return clean;
  },

  setTypewriterMode(typewriterMode: boolean) {
    updateSettings({ typewriterMode });
  },

  setSprintMinutes(minutes: number) {
    updateSettings({ sprintMinutes: clampMinutes(minutes) });
  },

  setSplitRatio(ratio: number) {
    updateSettings({ splitRatio: clampSplit(ratio) });
  },

  setSplitSide(side: SplitSide) {
    updateSettings({ splitSide: side });
  },

  /** The writer asked to try again. Chrome and Edge decide afresh, and Firefox may ask the writer. */
  retryPersistentStorage() {
    return askToKeepData();
  },

  dismissStorageWarning(neverAgain = false) {
    setState({ storageAtRisk: false });
    if (neverAgain) updateSettings({ storageWarningHidden: true });
  },

  dismissRecoveredData() {
    forgetSetAside();
    setState({ recoveredData: [] });
  },

  dismissProblem(id: string) {
    removeProblem(id);
  },

  dismissFileNotices() {
    setState({ fileNotices: [] });
  },

  setStorageWarningHidden(storageWarningHidden: boolean) {
    updateSettings({ storageWarningHidden });
  },

  setChatTipHidden(chatTipHidden: boolean) {
    updateSettings({ chatTipHidden });
  },

  /** Documents already using the format keep their own copy of it. */
  deleteCustomFormat(id: string) {
    updateSettings({ customFormats: state.settings.customFormats.filter((f) => f.id !== id) });
  },

  setSpellLanguage(spellLanguage: SpellLanguage | null) {
    updateSettings({ spellLanguage });
    void desktop?.setSpellLanguage(spellLanguage);
  },

  setTheme(theme: Theme) {
    updateSettings({ theme });
    applyTheme(theme);
  },

  setDefaultSaveDir(dir: string | null) {
    updateSettings({ defaultSaveDir: dir });
  },

  setLastDir(dir: string) {
    updateSettings({ lastDir: dir });
  },

  /** Replaces daily counts and goals with an already-merged set (see metricsData.planMerge). */
  applyMetrics(daily: Record<DayKey, number>, goals: Record<MonthKey, number>) {
    write(DAILY_KEY, daily);
    setState({ daily });
    updateSettings({ goals });
  },
};

export const goalFor = (s: Settings, month: MonthKey = toMonthKey(new Date())) =>
  s.goals[month] ?? DEFAULT_GOAL;
