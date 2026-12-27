import { useEffect, useRef, useState } from 'react';
import { downloadUrl } from '../api/files';
import { mediaUrl, thumbUrl, type PreviewFile } from '../api/previews';
import { formatDate, formatSize, previewOf } from '../lib/fileKinds';
import ConfirmButton from './ConfirmButton';
import { ArchiveView, PdfView, TextView } from './DocumentViews';
import Icon from './Icon';
import ImageView from './ImageView';
import Thumb from './Thumb';

interface Props {
  files: PreviewFile[];
  /** Name of the file to show. */
  current: string;
  onChange: (name: string) => void;
  onClose: () => void;
  onDelete?: (name: string) => void;
}

/** Full-window viewer for one file out of a list. */
export default function Viewer({ files, current, onChange, onClose, onDelete }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const index = files.findIndex((f) => f.name === current);
  const file = files[index];

  // The phone's Back button should close the picture, not leave the page.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current!;
    if (!dialog.open) dialog.showModal();
    dialog.focus(); // or the first button gets it, and that one deletes
    if (!history.state?.viewer) history.pushState({ viewer: true }, '');
    const onBack = () => closeRef.current();
    addEventListener('popstate', onBack);
    return () => {
      removeEventListener('popstate', onBack);
      before?.focus();
    };
  }, []);

  // The file is gone, e.g. it was the last one and has just been deleted.
  const missing = index < 0;
  useEffect(() => { if (missing) history.back(); }, [missing]);

  const close = () => history.back();
  const step = (by: number) => { const next = files[index + by]; if (next) onChange(next.name); };

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLMediaElement) return; // arrows seek there
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else return;
    e.preventDefault();
  }

  return (
    <dialog className="viewer" ref={dialogRef} tabIndex={-1} aria-label={current} onKeyDown={onKeyDown} onCancel={(e) => { e.preventDefault(); close(); }} onClose={close}>
      <header>
        <h2>{current}</h2>
        {files.length > 1 && index >= 0 && <span className="viewer-count">{index + 1} / {files.length}</span>}
        {onDelete && file && <ConfirmButton key={current} label={`Delete ${current}`} onConfirm={() => onDelete(current)} />}
        {file && <a className="btn btn-icon" href={downloadUrl(current)} download={current} aria-label="Download" title="Download"><Icon name="download" /></a>}
        <button type="button" className="btn btn-icon" aria-label="Close" title="Close" onClick={close}><Icon name="close" /></button>
      </header>
      <div className="viewer-body">
        {file && <Content key={`${file.name}|${file.modified ?? ''}`} file={file} onStep={step} />}
        {index > 0 && <button type="button" className="btn btn-icon viewer-step" data-side="left" aria-label="Previous file" onClick={() => step(-1)}><Icon name="back" /></button>}
        {index < files.length - 1 && <button type="button" className="btn btn-icon viewer-step" data-side="right" aria-label="Next file" onClick={() => step(1)}><Icon name="forward" /></button>}
      </div>
      {files.length > 1 && (
        <div className="viewer-tools viewer-nav">
          <button type="button" className="btn btn-icon" aria-label="Previous file" disabled={index <= 0} onClick={() => step(-1)}><Icon name="back" /></button>
          <span>{index + 1} of {files.length}</span>
          <button type="button" className="btn btn-icon" aria-label="Next file" disabled={index >= files.length - 1} onClick={() => step(1)}><Icon name="forward" /></button>
        </div>
      )}
    </dialog>
  );
}

function Content({ file, onStep }: { file: PreviewFile; onStep: (by: number) => void }) {
  const [failed, setFailed] = useState<string | true | null>(null);
  const kind = previewOf(file.name);
  const fail = (reason?: string) => setFailed(reason ?? true);

  if (kind && !failed) {
    switch (kind) {
      case 'image': return <ImageView file={file} onStep={onStep} onFail={fail} />;
      case 'video': return <video className="video-view" src={mediaUrl(file)} poster={thumbUrl(file, 960)} controls autoPlay playsInline onError={() => fail('This browser can’t play this kind of video.')} />;
      case 'audio': return (
        <div className="viewer-card">
          <span className="viewer-art"><Thumb file={file} size={960} /></span>
          <audio src={mediaUrl(file)} controls autoPlay onError={() => fail('This browser can’t play this kind of audio.')} />
        </div>
      );
      case 'pdf': return <PdfView file={file} onFail={fail} />;
      case 'text': return <TextView file={file} onFail={fail} />;
      case 'zip': return <ArchiveView file={file} onFail={fail} />;
    }
  }
  return (
    <div className="viewer-card">
      <span className="viewer-art"><Thumb file={file} size={960} /></span>
      <p>{typeof failed === 'string' ? failed : failed ? 'This file can’t be shown. It may have been deleted from the PC.' : 'There’s no preview for this kind of file.'}</p>
      {file.size !== undefined && file.modified && <p className="viewer-meta">{formatSize(file.size)} · {formatDate(file.modified)}</p>}
      <a className="btn btn-primary" href={downloadUrl(file.name)} download={file.name}><Icon name="download" />Download</a>
    </div>
  );
}
