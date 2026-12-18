import { actions, useAppStore } from '../lib/store';
import { SPELL_LANGUAGE_NAMES, type SpellLanguage } from '../lib/desktop';

const SAME_AS_COMPUTER = 'system';

/** Settings, on the desktop only, as a browser uses its own spell checker: which dictionary to check against. */
export function SpellingSetting() {
  const language = useAppStore((s) => s.settings.spellLanguage);
  return (
    <section className="card settings-section">
      <h2 className="section-title">Spelling</h2>
      <div className="setting">
        <div>
          <label className="setting-label" htmlFor="spell-language">Dictionary</label>
          <p className="muted setting-help">
            These come with the app, so spell checking works offline and nothing is downloaded. Where Windows
            has the language you choose, it may use its own spell checker instead.
          </p>
        </div>
        <select
          id="spell-language"
          value={language ?? SAME_AS_COMPUTER}
          onChange={(e) => actions.setSpellLanguage(e.target.value === SAME_AS_COMPUTER ? null : e.target.value as SpellLanguage)}
        >
          <option value={SAME_AS_COMPUTER}>Same as this computer</option>
          {Object.entries(SPELL_LANGUAGE_NAMES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </div>
    </section>
  );
}
