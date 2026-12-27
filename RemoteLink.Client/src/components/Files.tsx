import { useCallback, useEffect, useImperativeHandle, useRef, useState, type DragEvent, type Ref } from 'react';
import { deleteFile, downloadUrl, listFiles, openUploadFolder, uploadFiles, type RemoteFile } from '../api/files';
import { moveWithArrows } from '../lib/arrowKeys';
import { isPhone } from '../lib/device';
import ConfirmButton from './ConfirmButton';
import Icon, { type IconName } from './Icon';

type ViewMode = 'list' | 'grid';
const VIEW_STORAGE_KEY = 'files-view-mode';

const KINDS: [IconName, RegExp][] = [
  ['image', /\.(jpe?g|png|gif|webp|svg|bmp|ico|heic|avif)$/i],
  ['video', /\.(mp4|mov|avi|mkv|webm)$/i],
  ['music', /\.(mp3|wav|ogg|flac|aac|m4a)$/i],
  ['document', /\.(pdf|docx?|txt|md|xlsx?|pptx?|csv)$/i],
  ['archive', /\.(zip|rar|7z|tar|gz)$/i],
];
const iconFor = (name: string): IconName => KINDS.find(([, pattern]) => pattern.test(name))?.[0] ?? 'file';

function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) { bytes /= 1024; unit++; }
  return `${bytes.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function download(name: string) {
  const link = document.createElement('a');
  link.href = downloadUrl(name);
  link.download = name;
  link.click();
}

export default function Files({ active, pickRef }: { active: boolean; pickRef: Ref<() => void> }) {
  const [files, setFiles] = useState<RemoteFile[] | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(
    () => (localStorage.getItem(VIEW_STORAGE_KEY) === 'grid' ? 'grid' : 'list'));
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(pickRef, () => () => inputRef.current?.click(), []);
  const uploading = progress !== null;
  const selected = files?.find((f) => f.name === selectedName) ?? files?.[0];

  const refresh = useCallback(() => listFiles().then(
    (list) => { setFiles(list); setError(''); },
    () => setError('Couldn’t load the files.')), []);

  // Pick up whatever other devices added since this tab was last looked at.
  useEffect(() => { if (active) void refresh(); }, [active, refresh]);

  function changeView(mode: ViewMode) {
    localStorage.setItem(VIEW_STORAGE_KEY, mode);
    setViewMode(mode);
  }

  async function upload(list: FileList | null) {
    if (!list?.length || uploading) return;
    setProgress(0);
    setError('');
    try {
      await uploadFiles(list, setProgress);
      await refresh();
    } catch {
      setError('The upload didn’t finish. Try again.');
    } finally {
      setProgress(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function remove(name: string) {
    const index = files?.findIndex((f) => f.name === name) ?? -1;
    try {
      await deleteFile(name);
      setSelectedName((files?.[index + 1] ?? files?.[index - 1])?.name ?? null);
      await refresh();
    } catch {
      setError(`Couldn’t delete ${name}. It may be open on the PC.`);
    }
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

      {/* Like a game's bag: the list on one side, whatever is selected in full on the other. */}
      <div className="bag">
        <ul className={viewMode === 'grid' ? 'rows rows-grid' : 'rows'} onKeyDown={moveWithArrows}>
          {files?.length === 0 && !uploading && (
            <li className="empty">No files yet. {isPhone ? 'Tap Upload to send one to your PC.' : 'Drop some here, or use Upload.'}</li>
          )}
          {files?.map((file) => {
            const icon = iconFor(file.name);
            return (
              <li className="row" key={file.name}>
                <button type="button" className="row-main" data-stop data-selected={file === selected || undefined}
                  aria-current={file === selected || undefined}
                  onClick={() => setSelectedName(file.name)} onFocus={() => setSelectedName(file.name)}
                  onDoubleClick={() => download(file.name)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); download(file.name); } }}>
                  <span className="file-icon" data-kind={icon}><Icon name={icon} /></span>
                  <span className="file-name">{file.name}</span>
                  <span className="file-size">{formatSize(file.size)}</span>
                </button>
              </li>
            );
          })}
        </ul>

        {selected && (
          <aside className="item" aria-label="Selected file">
            <span className="item-art" data-kind={iconFor(selected.name)}><Icon name={iconFor(selected.name)} /></span>
            <div className="item-text">
              <h2>{selected.name}</h2>
              <p>{formatSize(selected.size)} · {formatDate(selected.modified)}</p>
            </div>
            <div className="item-actions">
              <a className="btn btn-primary" href={downloadUrl(selected.name)} download={selected.name}><Icon name="download" />Download</a>
              <ConfirmButton key={selected.name} text="Delete" label={`Delete ${selected.name}`} onConfirm={() => remove(selected.name)} />
            </div>
          </aside>
        )}
      </div>
      {dragOver && <div className="drop-hint">Drop to upload</div>}
    </section>
  );
}
