import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { renameFile, type RemoteFile } from '../api/files';
import { splitName } from '../lib/fileKinds';
import Icon from './Icon';
import Thumb from './Thumb';

interface Props { file: RemoteFile; onRenamed: (name: string) => void; onCancel: () => void }

const PROBLEMS = {
  invalid: 'Windows doesn’t allow that name.',
  taken: 'Another file already has that name.',
  'in-use': 'That file is open on the PC. Close it and try again.',
  failed: 'Couldn’t rename it. Check that the PC is still on.',
};

/** Takes the place of a file's row to edit its name. Long names wrap, and the extension is shown but stays as it is. */
export default function RenameForm({ file, onRenamed, onCancel }: Props) {
  const { name } = file;
  const { stem, extension } = splitName(name);
  const [text, setText] = useState(stem);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    // Hand the keyboard back to the file's row, unless it already went somewhere else.
    return () => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('.files .row-main[data-selected]')?.focus(); };
  }, []);

  const forbidden = /[\\/:*?"<>|]/.exec(text)?.[0];
  const hint = forbidden ? `A file name can’t have ${forbidden} in it.` : problem;

  async function save(e: FormEvent | KeyboardEvent) {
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

  function onKeyDown(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing) return; // Enter and Escape belong to the Chinese or Japanese keyboard for now
    if (e.key === 'Escape') { e.stopPropagation(); onCancel(); }
    if (e.key === 'Enter' && e.target === inputRef.current) { e.preventDefault(); void save(e); }
  }

  return (
    <form className="rename" data-invalid={!!hint || undefined} onSubmit={save} onKeyDown={onKeyDown}>
      <span className="file-icon"><Thumb file={file} /></span>
      <label className="rename-box">
        <span className="rename-text" data-text={text}>
          <textarea ref={inputRef} rows={1} aria-label="New name" aria-describedby="rename-hint" value={text} maxLength={180} autoComplete="off" spellCheck={false}
            enterKeyHint="done" onChange={(e) => { setText(e.target.value.replace(/[\r\n]+/g, ' ')); setProblem(''); }} />
        </span>
        {extension && <span className="rename-extension" title="The extension stays the same">{extension}</span>}
      </label>
      <button type="submit" className="btn btn-icon btn-primary" aria-label="Save name" title="Save name" disabled={!text.trim() || !!forbidden || saving}><Icon name="check" /></button>
      <button type="button" className="btn btn-icon" aria-label="Cancel" title="Cancel" onClick={onCancel}><Icon name="close" /></button>
      <p id="rename-hint" role="alert">{hint}</p>
    </form>
  );
}
