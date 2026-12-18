/**
 * Projects: storing them, their folders on the desktop, the actions that create, rename,
 * fill, delete and reopen them, and their goals and daily word counts.
 */
import { toMonthKey, type DayKey, type MonthKey } from '../dates';
import { desktop, dirName, parseProject, serializeProject } from '../desktop';
import { DEFAULT_GOAL, errorText, newId, setState, state, type DocLog, type Project } from './state';
import { reportProblem, resolveProblem } from './problems';
import { PROJECT_PREFIX, write } from './persistence';
import { enqueueFileTask } from './fileQueue';
import {
  addDocFromFile, assignProject, forgetDoc, samePath, saveDir, updateDoc, warnIfHistoryLeftBehind,
} from './documents';
import { canStoreVersions, deleteHistory, keepForProjectVersions, versions } from './history';
import { updateSettings } from './settings';

function putProject(project: Project, { saveFile = true } = {}) {
  const { status: _status, ...stored } = project;
  write(PROJECT_PREFIX + project.id, stored);
  setState({ projects: { ...state.projects, [project.id]: project } });
  if (saveFile && project.dirPath) {
    enqueueFileTask(async () => {
      const current = state.projects[project.id];
      if (current?.dirPath) await desktop!.writeProject(current.dirPath, serializeProject(current));
      resolveProblem('project', project.id);
    }).catch((e) => reportProblem('project', project.id, `Couldn't save project "${project.name}": ${errorText(e)}`));
  }
}

export function updateProject(id: string, patch: Partial<Project>, opts?: { saveFile?: boolean }) {
  const project = state.projects[id];
  if (project) putProject({ ...project, ...patch }, opts);
}

function forgetProject(id: string) {
  const projects = { ...state.projects };
  delete projects[id];
  write(PROJECT_PREFIX + id, null);
  setState({ projects });
}

// ---------- actions ----------

export const projectActions = {
  /** Creates a project. On desktop it's a new folder inside the default save folder. */
  async createProject(name: string, description: string): Promise<string> {
    const project: Project = {
      id: newId(), name, description, goals: {}, createdAt: Date.now(), status: 'ready',
    };
    if (desktop) project.dirPath = await desktop.createProject(await saveDir(), name, serializeProject(project));
    putProject(project, { saveFile: false });
    return project.id;
  },

  /** Updates a project's name or description. On desktop, its folder is renamed to match. */
  updateProject(id: string, patch: { name?: string; description?: string }) {
    const project = state.projects[id];
    if (!project) return;
    updateProject(id, patch);
    if (!project.dirPath || !patch.name || patch.name === project.name) return;
    enqueueFileTask(async () => {
      const current = state.projects[id];
      if (!current?.dirPath) return;
      const oldDir = current.dirPath;
      const dirPath = await desktop!.renameProject(oldDir, current.name);
      if (dirPath === oldDir) return;
      updateProject(id, { dirPath }, { saveFile: false });
      for (const doc of Object.values(state.docs)) {
        if (doc.filePath && samePath(dirName(doc.filePath), oldDir)) {
          updateDoc(doc.id, { filePath: dirPath + doc.filePath.slice(oldDir.length) }, { saveFile: false });
        }
      }
    }).catch((e) => reportProblem('project', `rename:${id}`, `Couldn't rename the project folder: ${errorText(e)}`));
  },

  setProjectGoal(id: string, month: MonthKey, goal: number) {
    const project = state.projects[id];
    if (project) updateProject(id, { goals: { ...project.goals, [month]: Math.max(0, Math.round(goal)) } });
  },

  /** Puts a document in a project (or none). On desktop its file moves to that folder. */
  async moveDocToProject(docId: string, projectId: string | null) {
    const doc = state.docs[docId];
    if (!doc || (doc.projectId ?? null) === projectId) return;
    if (!desktop || !doc.filePath || doc.status === 'missing') {
      assignProject(docId, projectId);
      return;
    }
    const dest = await saveDir(projectId);
    await enqueueFileTask(async () => {
      const current = state.docs[docId];
      if (!current?.filePath) return;
      const filePath = await desktop!.moveDoc(current.filePath, dest);
      assignProject(docId, projectId, { filePath });
      await warnIfHistoryLeftBehind(current, current.filePath, filePath);
    });
  },

  /**
   * Deletes a project. With keepDocs, its documents leave the project first (on
   * desktop, back to the default folder); otherwise they go with it (on desktop,
   * the whole folder goes to the Recycle Bin). Daily word counts are kept.
   */
  async deleteProject(id: string, { keepDocs }: { keepDocs: boolean }) {
    const project = state.projects[id];
    if (!project) return;
    const docs = Object.values(state.docs).filter((d) => d.projectId === id);
    if (keepDocs) {
      for (const doc of docs) await projectActions.moveDocToProject(doc.id, null);
    } else {
      for (const doc of docs) await keepForProjectVersions(doc, id);
    }
    const dir = project.dirPath;
    if (dir) {
      await enqueueFileTask(() => (keepDocs ? desktop!.dissolveProject(dir) : desktop!.trashProject(dir)));
    }
    if (!keepDocs) {
      docs.forEach((d) => {
        deleteHistory(d);
        forgetDoc(d.id);
      });
    }
    if (!desktop && canStoreVersions()) await versions().removeProjectHistory({ projectId: id }).catch(() => {});
    forgetProject(id);
  },

  /** Desktop: a project whose folder is gone leaves the list, with its documents. */
  removeProjectFromList(id: string) {
    Object.values(state.docs).filter((d) => d.projectId === id).forEach((d) => forgetDoc(d.id));
    forgetProject(id);
  },

  /**
   * Desktop: adds an existing project folder, chosen with the Windows dialog,
   * and its documents. A project already in the list (whose folder may have
   * moved) is pointed at the new location. Returns its id, or null if cancelled.
   */
  async openProjectFolder(): Promise<string | null> {
    if (!desktop) return null;
    const dir = await desktop.pickFolder(state.settings.lastDir);
    if (!dir) return null;
    const found = await desktop.readProject(dir);
    if (!found) throw new Error("That folder has no project.json, so it isn't an AuthorsNote project.");
    const file = parseProject(found.data);
    const oldDir = state.projects[file.id]?.dirPath;
    putProject({ ...file, dirPath: dir, status: 'ready' }, { saveFile: false });
    // The folder moved: keep the existing documents (and their word history) at their new paths.
    if (oldDir && !samePath(oldDir, dir)) {
      for (const doc of Object.values(state.docs)) {
        if (doc.filePath && samePath(dirName(doc.filePath), oldDir)) {
          updateDoc(doc.id, { filePath: dir + doc.filePath.slice(oldDir.length) }, { saveFile: false });
        }
      }
    }
    for (const path of found.docs) await addDocFromFile(path);
    updateSettings({ lastDir: dir });
    return file.id;
  },
};

export const projectGoalFor = (p: Project, month: MonthKey = toMonthKey(new Date())) =>
  p.goals[month] ?? DEFAULT_GOAL;

/**
 * Words per day for a project: the sum of its documents' logs. A day never shows
 * below zero, in line with the overall daily count.
 */
export function projectDaily(docLog: Record<string, DocLog>, projectId: string): Record<DayKey, number> {
  const totals: Record<DayKey, number> = {};
  for (const entry of Object.values(docLog)) {
    if (entry.projectId !== projectId) continue;
    for (const [day, n] of Object.entries(entry.days)) totals[day] = (totals[day] ?? 0) + n;
  }
  for (const day of Object.keys(totals)) totals[day] = Math.max(0, totals[day]);
  return totals;
}
