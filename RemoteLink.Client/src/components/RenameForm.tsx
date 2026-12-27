import { useEffect, useRef, useState, type FormEvent } from 'react';
import { renameFile } from '../api/files';
import { splitName } from '../lib/fileKinds';
import Icon from './Icon';

interface Props { name: string; onRenamed: (name: string) => void; onCancel: () => void }

const PROBLEMS = {
  invalid: 'Windows doesn’t allow that name.',
  taken: 'Another file already has that name.',
  'in-use': 'That file is open on the PC. Close it and try again.',
  failed: 'Couldn’t rename it. Check that the PC is still on.',
};

/** Edits a file's name in place. The extension is shown but stays as it is. */
export default function RenameForm({ name, onRenamed, onCancel }: Props) {
  const { stem, extension } = splitName(name);
  const [text, setText] = useState(stem);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    // Hand the keyboard back to the rename button, unless it already went somewhere else.
    return () => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('.item-name button')?.focus(); };
  }, []);

  const forbidden = /[\\/:*?"<>|]/.exec(text)?.[0];
  const hint = forbidden ? `A file name can’t have ${forbidden} in it.` : problem;

  async function save(e: FormEvent) {
    e.preventDefault();
    const next = text.trim();
    if (!next || forbidden || saving) return;
    if (next === stem) { onCancel(); return; }
    setSaving(true);
    const result = await renameFile(name, next);
    if ('name' in result) { onRenamed(result.name); return; }
    setProblem(PROBLEMS[result.problem]);
    setSaving(false);
    inputRef.current?.focus();
  }

  return (
    <form className="rename" onSubmit={save} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}>
      <label className="rename-box" data-invalid={!!hint || undefined}>
        <input ref={inputRef} aria-label="New name" aria-describedby="rename-hint" value={text} maxLength={180} autoComplete="off" spellCheck={false}
          enterKeyHint="done" onChange={(e) => { setText(e.target.value); setProblem(''); }} />
        {extension && <span title="The extension stays the same">{extension}</span>}
      </label>
      <button type="submit" className="btn btn-icon btn-primary" aria-label="Save name" title="Save name" disabled={!text.trim() || !!forbidden || saving}><Icon name="check" /></button>
      <button type="button" className="btn btn-icon" aria-label="Cancel" title="Cancel" onClick={onCancel}><Icon name="close" /></button>
      <p id="rename-hint" role="alert">{hint}</p>
    </form>
  );
}
