"use client";

import { BookOpen, FileText, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

export type QuickAddKind = "note" | "notebook";
type QuickAddFields = { title: string; content: string; notebookId: string };
export type QuickAddValues = QuickAddFields & { kind: QuickAddKind };

type Props = {
  initialKind: QuickAddKind;
  initialNotebookId: string;
  notebooks: { id: string; name: string }[];
  onClose: () => void;
  onSave: (values: QuickAddValues) => Promise<string | null>;
  onOpenEditor: (values: QuickAddValues) => void;
};

export function QuickAddDialog({ initialKind, initialNotebookId, notebooks, onClose, onSave, onOpenEditor }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const saveInProgress = useRef(false);
  const emptyFields = { title: "", content: "", notebookId: initialNotebookId };
  const [kind, setKind] = useState(initialKind);
  const [drafts, setDrafts] = useState({ note: emptyFields, notebook: emptyFields });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const values = { kind, ...drafts[kind] };
  const isNote = kind === "note";

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    titleInput.current?.focus();
    return () => element.close();
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  function chooseKind(next: QuickAddKind) {
    if (next === kind) return;
    setKind(next);
    setError(null);
    titleInput.current?.focus();
  }

  function updateFields(patch: Partial<QuickAddFields>) {
    setDrafts((current) => ({ ...current, [kind]: { ...current[kind], ...patch } }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveInProgress.current || !values.title.trim()) return;
    saveInProgress.current = true;
    setSaving(true);
    setError(null);
    const problem = await onSave(values);
    saveInProgress.current = false;
    if (!problem) {
      close();
      return;
    }
    setError(problem);
    setSaving(false);
  }

  return (
    <dialog
      ref={dialog}
      className="quick-add-dialog"
      aria-labelledby="quick-add-title"
      onCancel={(event) => { event.preventDefault(); if (!saveInProgress.current) close(); }}
      onClick={(event) => { if (event.target === event.currentTarget && !saveInProgress.current) close(); }}
    >
      <form className="quick-add-form" onSubmit={(event) => void submit(event)}>
        <div className="quick-add-heading">
          <h2 id="quick-add-title">{isNote ? "New note" : "New notebook"}</h2>
          <button type="button" className="icon-button" aria-label="Close quick add" onClick={close} disabled={saving}><X size={18} /></button>
        </div>
        <fieldset disabled={saving}>
          <div className="quick-add-types" role="group" aria-label="Item type">
            <button type="button" aria-pressed={isNote} onClick={() => chooseKind("note")}><FileText size={16} /> Note</button>
            <button type="button" aria-pressed={!isNote} onClick={() => chooseKind("notebook")}><BookOpen size={16} /> Notebook</button>
          </div>
          <label>
            {isNote ? "Title" : "Notebook name"}
            <input ref={titleInput} value={values.title} onChange={(event) => updateFields({ title: event.target.value })} maxLength={isNote ? 240 : 80} required />
          </label>
          {isNote && (
            <label>
              Note <small>optional</small>
              <textarea rows={3} value={values.content} onChange={(event) => updateFields({ content: event.target.value })} maxLength={100_000} />
            </label>
          )}
          <label>
            {isNote ? "Save to" : "Parent notebook"}
            <select value={values.notebookId} onChange={(event) => updateFields({ notebookId: event.target.value })}>
              <option value="">{isNote ? "All notes" : "Top level"}</option>
              {notebooks.map((notebook) => <option key={notebook.id} value={notebook.id}>{notebook.name}</option>)}
            </select>
          </label>
        </fieldset>
        {error && <p className="quick-add-error" role="alert">{error}</p>}
        <div className="quick-add-actions">
          {isNote && <button type="button" className="button button-secondary" disabled={saving} onClick={() => { close(); onOpenEditor(values); }}>Full editor</button>}
          <button type="submit" className="button button-primary" disabled={saving || !values.title.trim()}>{saving ? "Saving…" : isNote ? "Save note" : "Create notebook"}</button>
        </div>
      </form>
    </dialog>
  );
}
