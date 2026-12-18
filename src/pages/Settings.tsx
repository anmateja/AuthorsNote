import { useCallback, useEffect, useState } from 'react';
import { actions, newId, resolveSaveDir, useAppStore } from '../lib/store';
import { desktop, isDesktop } from '../lib/desktop';
import { Icon } from '../components/Icon';
import { MetricsTransfer } from '../components/MetricsTransfer';
import { VersionHistorySetting } from '../components/VersionHistorySetting';
import { UpdatesSetting } from '../components/UpdatesSetting';
import { AboutSetting } from '../components/AboutSetting';
import { BrowserSetting } from '../components/BrowserSetting';
import { SpellingSetting } from '../components/SpellingSetting';
import { CustomFormatDialog } from '../components/CustomFormatDialog';
import { summarize } from '../components/FormatMenu';
import { newCustomFormat, type CustomFormat } from '../lib/docFormats';

export function Settings() {
  const settings = useAppStore((s) => s.settings);
  // The folder actually in use: the chosen one, or the default if none is set (or it's gone).
  const [saveDir, setSaveDir] = useState<string | null>(null);

  useEffect(() => {
    resolveSaveDir().then(setSaveDir);
  }, [settings.defaultSaveDir]);

  const chooseFolder = async () => {
    const dir = await desktop!.pickFolder(saveDir);
    if (dir) actions.setDefaultSaveDir(dir);
  };

  // The theme in effect: the chosen one, or the system's while none is chosen.
  const shownTheme = settings.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  // The custom format being created or edited, if the form is open.
  const [editing, setEditing] = useState<CustomFormat | null>(null);
  const closeForm = useCallback(() => setEditing(null), []);
  const isNew = !!editing && !settings.customFormats.some((f) => f.id === editing.id);

  const remove = (f: CustomFormat) => {
    if (window.confirm(`Delete the custom format "${f.name}"? Documents using it keep their layout.`)) actions.deleteCustomFormat(f.id);
  };

  const chosenMissing = !!settings.defaultSaveDir && !!saveDir && saveDir !== settings.defaultSaveDir;

  return (
    <div className="page">
      <h1 className="page-title">Settings</h1>

      <section className="card settings-section">
        <h2 className="section-title">Appearance</h2>
        <div className="setting">
          <div>
            <div className="setting-label" id="theme-label">Theme</div>
            {!settings.theme && (
              <p className="muted setting-help">Following your {isDesktop ? 'Windows' : 'system'} setting until you choose.</p>
            )}
          </div>
          <div className="segmented large" role="radiogroup" aria-labelledby="theme-label">
            {(['light', 'dark'] as const).map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={shownTheme === t}
                className={shownTheme === t ? 'active' : ''}
                onClick={() => actions.setTheme(t)}
              >
                <Icon name={t === 'light' ? 'sun' : 'moon'} /> {t === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="card settings-section">
        <h2 className="section-title">Custom formats</h2>
        <p className="muted setting-help">
          Your own document formats, with your choice of font, indents and spacing. Use them from the Format
          menu above a document. A document keeps the version it was given, so after editing a format, choose
          it again to update a document.
        </p>
        {settings.customFormats.length > 0 && (
          <ul className="custom-format-list">
            {settings.customFormats.map((f) => (
              <li key={f.id}>
                <div>
                  <div className="setting-label">{f.name}</div>
                  <div className="muted setting-help">{summarize(f)}</div>
                </div>
                <div className="custom-format-actions">
                  <button className="btn ghost" onClick={() => setEditing(f)} aria-label={`Edit ${f.name}`}>Edit</button>
                  <button className="btn ghost" onClick={() => remove(f)} aria-label={`Delete ${f.name}`}>Delete</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <button className="btn" onClick={() => setEditing(newCustomFormat(newId()))}>New custom format</button>
      </section>
      {editing && (
        <CustomFormatDialog
          initial={editing}
          heading={isNew ? 'New custom format' : `Edit ${editing.name}`}
          saveLabel="Save"
          onClose={closeForm}
          onSave={(f) => {
            actions.saveCustomFormat(f);
            setEditing(null);
          }}
        />
      )}

      <section className="card settings-section">
        <h2 className="section-title">Saving</h2>
        {isDesktop ? (
          <div className="setting">
            <div>
              <div className="setting-label">Default folder for new documents</div>
              <p className="muted setting-help">
                New and imported documents are saved here straight away. Documents you open or
                save somewhere else stay where they are.
              </p>
              <div className="path-box" title={saveDir ?? ''}>
                <Icon name="folder" /> <span>{saveDir ?? '…'}</span>
              </div>
              {chosenMissing && (
                <p className="setting-warning">
                  The folder you chose ({settings.defaultSaveDir}) can't be found, so the default folder is used.
                </p>
              )}
            </div>
            <div className="setting-actions">
              <button className="btn primary" onClick={chooseFolder}>Change…</button>
              {saveDir && <button className="btn" onClick={() => desktop!.showInFolder(saveDir)}>Open folder</button>}
              {settings.defaultSaveDir && (
                <button className="btn ghost" onClick={() => actions.setDefaultSaveDir(null)}>Use the default folder</button>
              )}
            </div>
          </div>
        ) : (
          <p className="muted">
            In the browser, documents are saved in this browser's storage. The desktop app saves
            each document as a file in a folder you choose.
          </p>
        )}
      </section>

      {isDesktop && <SpellingSetting />}

      <VersionHistorySetting />

      <MetricsTransfer />

      {isDesktop && <UpdatesSetting />}

      <section className="card settings-section">
        <h2 className="section-title">Charts</h2>
        <div className="setting">
          <label className="setting-label" htmlFor="week-start">Week starts on</label>
          <select
            id="week-start"
            className="setting-select"
            value={settings.weekStartsOn}
            onChange={(e) => actions.setWeekStartsOn(Number(e.target.value) as 0 | 1)}
          >
            <option value={0}>Sunday</option>
            <option value={1}>Monday</option>
          </select>
        </div>
      </section>

      {!isDesktop && <BrowserSetting />}
      <AboutSetting />
    </div>
  );
}
