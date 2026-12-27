import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type DragEvent, type Ref } from 'react';
import { deleteFile, downloadUrl, listFiles, openUploadFolder, uploadFiles, type RemoteFile } from '../api/files';
import { moveWithArrows } from '../lib/arrowKeys';
import { isPhone, isTouch } from '../lib/device';
import { formatDate, formatSize, KIND_LABELS, kindOf, type FileKind } from '../lib/fileKinds';
import { matchesAll, searchTerms } from '../lib/highlight';
import { playSound } from '../lib/sounds';
import ConfirmButton from './ConfirmButton';
import Highlight from './Highlight';
import Icon from './Icon';
import RenameForm from './RenameForm';
import SearchBox from './SearchBox';
import Select from './Select';
import Thumb from './Thumb';
import Viewer from './Viewer';

type ViewMode = 'list' | 'grid';
const VIEW_STORAGE_KEY = 'files-view-mode';

type Sort = 'newest' | 'oldest' | 'name' | 'largest';
const SORT_STORAGE_KEY = 'files-sort';
const SORTS: Record<Sort, [string, (a: RemoteFile, b: RemoteFile) => number]> = {
  newest: ['Newest first', (a, b) => b.modified.localeCompare(a.modified)],
  oldest: ['Oldest first', (a, b) => a.modified.localeCompare(b.modified)],
  name: ['Name', (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })],
  largest: ['Largest first', (a, b) => b.size - a.size],
};

export default function Files({ active, pickRef }: { active: boolean; pickRef: Ref<() => void> }) {
  const [files, setFiles] = useState<RemoteFile[] | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [wantedKind, setWantedKind] = useState<FileKind | 'all'>('all');
  const [sort, setSort] = useState<Sort>(() => {
    const saved = localStorage.getItem(SORT_STORAGE_KEY) as Sort | null;
    return saved && saved in SORTS ? saved : 'newest';
  });
  const wasSelected = useRef(false);
  const [dragOver, setDragOver] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(
    () => (localStorage.getItem(VIEW_STORAGE_KEY) === 'grid' ? 'grid' : 'list'));
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(pickRef, () => () => inputRef.current?.click(), []);
  const uploading = progress !== null;

  const terms = useMemo(() => searchTerms(query), [query]);
  const counts = useMemo(() => {
    const found = new Map<FileKind, number>();
    for (const file of files ?? []) found.set(kindOf(file.name), (found.get(kindOf(file.name)) ?? 0) + 1);
    return found;
  }, [files]);
  const kind = wantedKind !== 'all' && counts.has(wantedKind) ? wantedKind : 'all'; // its last file may just have been deleted
  const shown = useMemo(() => files
    ?.filter((f) => (kind === 'all' || kindOf(f.name) === kind) && matchesAll(f.name, terms))
    .sort(SORTS[sort][1]), [files, kind, terms, sort]);
  const selected = shown?.find((f) => f.name === selectedName) ?? shown?.[0];

  const refresh = useCallback(() => listFiles().then(
    (list) => { setFiles(list); setError(''); },
    () => setError('Couldn’t load the files.')), []);

  // Pick up whatever other devices added since this tab was last looked at.
  useEffect(() => { if (active) void refresh(); }, [active, refresh]);

  function changeView(mode: ViewMode) {
    localStorage.setItem(VIEW_STORAGE_KEY, mode);
    setViewMode(mode);
  }

  function changeSort(next: Sort) {
    localStorage.setItem(SORT_STORAGE_KEY, next);
    setSort(next);
  }

  async function upload(list: FileList | null) {
    if (!list?.length || uploading) return;
    setProgress(0);
    setError('');
    setNote('');
    try {
      const names = await uploadFiles(list, setProgress);
      playSound('saved');
      const renamed = names.filter((name) => !Array.from(list).some((f) => f.name === name));
      if (renamed.length) setNote(`That name was already taken, so the new file is saved as ${renamed.join(', ')}.`);
      await refresh();
      if (names.length) setSelectedName(names[0]);
    } catch {
      setError('The upload didn’t finish. Try again.');
    } finally {
      setProgress(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function remove(name: string) {
    const index = shown?.findIndex((f) => f.name === name) ?? -1;
    try {
      await deleteFile(name);
      playSound('saved');
      const next = (shown?.[index + 1] ?? shown?.[index - 1])?.name ?? null;
      setSelectedName(next);
      if (viewing && next) setViewing(next);
      await refresh();
    } catch {
      setError(`Couldn’t delete ${name}. It may be open on the PC.`);
    }
  }

  function renamed(from: string, to: string) {
    playSound('saved');
    setFiles((current) => current?.map((f) => (f.name === from ? { ...f, name: to } : f)) ?? null);
    setSelectedName(to);
    setRenaming(null);
    void refresh();
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragOver(false);
    void upload(e.dataTransfer.files);
  }

  return (
    <section
      className={dragOver ? 'files drag-over' : 'files'}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
      onDrop={onDrop}
    >
      <header className="page-head">
        <h1>Files</h1>
        <div className="segmented" role="group" aria-label="View">
          <button type="button" aria-pressed={viewMode === 'list'} aria-label="List" onClick={() => changeView('list')}><Icon name="list" /></button>
          <button type="button" aria-pressed={viewMode === 'grid'} aria-label="Grid" onClick={() => changeView('grid')}><Icon name="grid" /></button>
        </div>
        <button type="button" className="btn btn-icon" aria-label="Refresh" title="Refresh" onClick={refresh}><Icon name="refresh" /></button>
        {!isPhone && (
          <button type="button" className="btn btn-icon" aria-label="Open folder on the PC" title="Open folder on the PC" onClick={openUploadFolder}><Icon name="folder" /></button>
        )}
        <button type="button" className="btn btn-primary upload-btn" aria-label="Upload" disabled={uploading} onClick={() => inputRef.current?.click()}><Icon name="upload" /><span>Upload</span></button>
        <input ref={inputRef} type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
      </header>

      {uploading && (
        <div className="upload">
          <span>Uploading… {progress}%</span>
          <progress max={100} value={progress} aria-label="Upload progress" />
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {note && <p className="note" role="status">{note}<button type="button" className="btn btn-icon btn-quiet" aria-label="Dismiss" onClick={() => setNote('')}><Icon name="close" /></button></p>}

      {!!files?.length && (
        <div className="file-tools">
          <SearchBox label="Search files" value={query} onChange={setQuery} />
          <Select label="Sort" value={sort} onChange={changeSort}
            choices={(Object.keys(SORTS) as Sort[]).map((id) => ({ value: id, label: SORTS[id][0] }))} />
          <div className="kinds" role="group" aria-label="Kind of file">
            <button type="button" aria-pressed={kind === 'all'} onClick={() => setWantedKind('all')}>All <span>{files.length}</span></button>
            {(Object.keys(KIND_LABELS) as FileKind[]).filter((k) => counts.has(k)).map((k) => (
              <button type="button" key={k} data-kind={k} aria-pressed={kind === k} onClick={() => setWantedKind(k)}>
                <Icon name={k} />{KIND_LABELS[k]} <span>{counts.get(k)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Like a game's bag: the list on one side, whatever is selected in full on the other. */}
      <div className="bag">
        <ul className={viewMode === 'grid' ? 'rows rows-grid' : 'rows'} onKeyDown={moveWithArrows}>
          {files?.length === 0 && !uploading && (
            <li className="empty">No files yet. {isPhone ? 'Tap Upload to send one to your PC.' : 'Drop some here, or use Upload.'}</li>
          )}
          {!!files?.length && shown?.length === 0 && <li className="empty">No file has that in its name{kind !== 'all' && ` under ${KIND_LABELS[kind]}`}.</li>}
          {shown?.map((file) => (
            <li className="row" key={file.name}>
              {renaming === file.name ? (
                <RenameForm file={file} onCancel={() => setRenaming(null)} onRenamed={(name) => renamed(file.name, name)} />
              ) : <button type="button" className="row-main" data-stop data-selected={file === selected || undefined}
                aria-current={file === selected || undefined}
                onPointerDown={() => { wasSelected.current = file === selected; }}
                onClick={() => { setSelectedName(file.name); if (isTouch && wasSelected.current) setViewing(file.name); }}
                onFocus={() => { setSelectedName(file.name); setRenaming(null); }}
                onDoubleClick={() => setViewing(file.name)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setViewing(file.name); } if (e.key === 'F2') { e.preventDefault(); setRenaming(file.name); } }}>
                <span className="file-icon"><Thumb file={file} /></span>
                <span className="file-name"><Highlight text={file.name} terms={terms} /></span>
                <span className="file-date">{formatDate(file.modified)}</span>
                <span className="file-size">{formatSize(file.size)}</span>
              </button>}
            </li>
          ))}
        </ul>

        {selected && (
          <aside className="item" aria-label="Selected file">
            <button type="button" className="item-art" aria-label={`Open ${selected.name}`} onClick={() => setViewing(selected.name)}><Thumb file={selected} size={960} /></button>
            <div className="item-text">
              <div className="item-name">
                <h2>{selected.name}</h2>
                <button type="button" className="btn btn-icon btn-quiet" aria-label="Rename" title={isTouch ? 'Rename' : 'Rename (F2)'} disabled={renaming === selected.name}
                  onClick={() => setRenaming(selected.name)}><Icon name="edit" /></button>
              </div>
              <p>{formatSize(selected.size)} · {formatDate(selected.modified)}</p>
            </div>
            <div className="item-actions">
              <button type="button" className="btn btn-primary" onClick={() => setViewing(selected.name)}><Icon name="eye" />Open</button>
              <a className="btn" href={downloadUrl(selected.name)} download={selected.name}><Icon name="download" />Download</a>
              <ConfirmButton key={selected.name} text="Delete" label={`Delete ${selected.name}`} onConfirm={() => remove(selected.name)} />
            </div>
          </aside>
        )}
      </div>
      {viewing && shown && <Viewer files={shown} current={viewing} onChange={(name) => { setViewing(name); setSelectedName(name); }} onClose={() => setViewing(null)} onDelete={remove} />}
      {dragOver && <div className="drop-hint">Drop to upload</div>}
    </section>
  );
}
