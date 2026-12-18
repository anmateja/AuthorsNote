import { Extension, type Editor, type JSONContent } from '@tiptap/core';
import { Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { closeHistory, isHistoryTransaction, redoDepth, undoDepth } from '@tiptap/pm/history';
import { countWordsInNode } from './wordcount';
import { isLargeDeletion } from './versions';

/** Transaction meta flag: the words this transaction removes keep their daily credit. */
export const KEEP_CREDIT_META = 'authorsnote:keepCredit';

/** Transaction meta flag: this replaces the document with a saved version. */
export const RESTORE_META = 'authorsnote:restore';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    keepCreditDelete: {
      /** Deletes the selection without taking its words off today's count. */
      deleteSelectionKeepCredit: () => ReturnType;
    };
  }
}

export const KeepCreditDelete = Extension.create({
  name: 'keepCreditDelete',

  addCommands() {
    return {
      deleteSelectionKeepCredit:
        () =>
        ({ state, tr, dispatch, view }) => {
          if (state.selection.empty) return false;
          if (dispatch) {
            // Give the deletion its own undo step, so undo/redo of it can be
            // told apart from ordinary edits made just before or after. TipTap
            // only applies a command's transaction after the command returns,
            // which would close the step too early, so apply it directly here.
            tr.setMeta('preventDispatch', true);
            view.dispatch(
              closeHistory(view.state.tr.deleteSelection()).setMeta(KEEP_CREDIT_META, true).scrollIntoView(),
            );
            view.dispatch(closeHistory(view.state.tr));
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return { 'Mod-Shift-Backspace': () => this.editor.commands.deleteSelectionKeepCredit() };
  },
});

/**
 * Replaces the whole document with a saved version, as one undo step. Like a
 * keep-credit deletion, it credits nothing either way, and neither does undoing
 * or redoing it, so a restore can't change today's total. The format comes back
 * in the same step. Throws, leaving the document alone, if the content isn't valid.
 */
export function restoreContent(editor: Editor, content: JSONContent) {
  const restored = editor.schema.nodeFromJSON(content);
  restored.check();
  const { view } = editor;
  const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, restored.content);
  for (const [name, value] of Object.entries(restored.attrs)) tr.setDocAttribute(name, value);
  tr.setSelection(Selection.atStart(tr.doc));
  view.dispatch(closeHistory(tr).setMeta(KEEP_CREDIT_META, true).setMeta(RESTORE_META, true));
  view.dispatch(closeHistory(view.state.tr));
}

/**
 * Should this edit's drop in words save a recovery point of the text before it?
 * A restore has already saved one, and undo and redo can be taken back the same way.
 */
export const isDeletionToKeep = (tr: Transaction, wordsBefore: number, wordsAfter: number) =>
  isLargeDeletion(wordsBefore, wordsAfter) && !isHistoryTransaction(tr) && !tr.getMeta(RESTORE_META);

/**
 * Works out how much each editor transaction changes today's word credit.
 *
 * Ordinary edits are credited by their change in word count, except that a
 * deletion can't take today's total below zero. "Keep credit" deletions are
 * credited 0. Each undo-history event remembers the credit it actually
 * applied, so undo takes back exactly that and redo gives it again. Undoing
 * a keep-credit deletion therefore adds nothing, and undoing a deletion that
 * hit the zero floor can't award free words.
 *
 * The records mirror ProseMirror's history stacks: `done[i]` is the credit of
 * the i-th undoable event, `undone` the same for redoable events.
 */
export class CreditTracker {
  private done: number[] = [];
  private undone: number[] = [];
  private undoDepth: number;
  private redoDepth: number;
  words: number;

  constructor(state: EditorState) {
    this.undoDepth = undoDepth(state);
    this.redoDepth = redoDepth(state);
    this.words = countWordsInNode(state.doc);
  }

  /**
   * @param tr the dispatched transaction
   * @param state the editor state after it (and any appended transactions)
   * @param todayTotal today's credited words before this transaction, used for the zero floor
   * @returns the change to today's credited words
   */
  apply(tr: Transaction, state: EditorState, todayTotal: number): number {
    const ud = undoDepth(state);
    const rd = redoDepth(state);
    const prevUd = this.undoDepth;
    const words = countWordsInNode(state.doc);
    const delta = words - this.words;
    const floor = (credit: number) => Math.max(credit, -Math.max(0, todayTotal));
    let credit = 0;

    if (isHistoryTransaction(tr)) {
      if (ud < prevUd && this.done.length) {
        // Undo: take back what the event credited.
        const recorded = this.done.pop()!;
        credit = floor(-recorded);
        this.undone.push(-credit); // redo gives back exactly what undo took
      } else if (rd < this.redoDepth && this.undone.length) {
        // Redo: re-apply the event's credit.
        const recorded = this.undone.pop()!;
        credit = floor(recorded);
        this.done.push(credit);
      }
    } else if (tr.docChanged) {
      credit = tr.getMeta(KEEP_CREDIT_META) ? 0 : delta < 0 ? floor(delta) : delta;
      if (ud > prevUd) {
        this.done.push(credit); // new history event
      } else if (ud < prevUd) {
        // History hit its depth limit and dropped its oldest events.
        this.done = ud > 1 ? this.done.slice(-(ud - 1)) : [];
        this.done.push(credit);
      } else if (this.done.length) {
        this.done[this.done.length - 1] += credit; // merged into the latest event
      }
      if (rd === 0) this.undone = [];
    }

    // Keep the mirrors exactly as deep as the real stacks.
    if (this.done.length > ud) this.done = this.done.slice(this.done.length - ud);
    if (this.undone.length > rd) this.undone = this.undone.slice(this.undone.length - rd);

    this.undoDepth = ud;
    this.redoDepth = rd;
    this.words = words;
    return credit;
  }
}
