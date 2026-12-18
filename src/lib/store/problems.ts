/**
 * Things that have gone wrong and that the writer should know about, shown as banners. Each has
 * an id, so a repeat replaces its own message instead of piling up, and a source, which says what
 * part of the app it came from. A problem that fixes itself (a save that works again) clears only
 * its own, and never someone else's.
 */
import { setState, state, type Problem, type ProblemSource } from './state';

const idOf = (source: ProblemSource, key?: string) => (key ? `${source}:${key}` : source);

/** Problems about something that goes on happening, which clear themselves once it stops. The writer can't close these. */
const SELF_CLEARING: ProblemSource[] = ['save', 'browser-storage'];

export const canDismiss = (problem: Problem) => !SELF_CLEARING.includes(problem.source);

/**
 * Reports a problem. `key` says which one of its source: the document whose save failed, say.
 * The same source and key again replaces the message.
 */
export function reportProblem(source: ProblemSource, key: string | undefined, message: string) {
  const id = idOf(source, key);
  const found = state.problems.findIndex((p) => p.id === id);
  if (found < 0) {
    setState({ problems: [...state.problems, { id, source, message }] });
  } else if (state.problems[found].message !== message) {
    setState({ problems: state.problems.map((p, i) => (i === found ? { ...p, message } : p)) });
  }
}

/** The problem is over. Nothing happens if it wasn't reported. */
export function resolveProblem(source: ProblemSource, key?: string) {
  removeProblem(idOf(source, key));
}

export function removeProblem(id: string) {
  if (state.problems.some((p) => p.id === id)) setState({ problems: state.problems.filter((p) => p.id !== id) });
}
