import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getArchive, getPdfPages, getText, pdfPageUrl,
  type ArchivePreview, type PdfPageSize, type PreviewFile, type TextPreview,
} from '../api/previews';
import { copyText } from '../lib/clipboard';
import { formatSize, isTable } from '../lib/fileKinds';
import { parseTable } from '../lib/table';
import Icon from './Icon';

interface Props { file: PreviewFile; onFail: (reason?: string) => void }

/** Loads once per file; the viewer remounts these for each one. */
function useLoaded<T>(load: (file: PreviewFile) => Promise<T>, file: PreviewFile, onFail: Props['onFail'], reason?: string) {
  const [data, setData] = useState<T | null>(null);
  const failRef = useRef(onFail);
  useEffect(() => { failRef.current = onFail; });
  useEffect(() => {
    let gone = false;
    load(file).then((result) => { if (!gone) setData(result); }, (error) => {
      if (!gone) failRef.current([415, 422].includes(error.response?.status) ? reason : undefined);
    });
    return () => { gone = true; };
  }, [load, file, reason]);
  return data;
}

const Loading = () => <p className="viewer-note" role="status">Loading…</p>;

const ZOOMS = [1, 1.5, 2, 3];

/** Pages are pictures made on the PC, because phone browsers can't show a PDF inside a page. */
export function PdfView({ file, onFail }: Props) {
  const pages = useLoaded<PdfPageSize[]>(getPdfPages, file, onFail, 'This PDF is damaged or has a password.');
  const [zoom, setZoom] = useState(0);
  const [current, setCurrent] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);

  function onScroll() {
    const el = scrollRef.current!, line = el.scrollTop + el.clientHeight / 2;
    const items = [...el.querySelectorAll<HTMLElement>('.pdf-page')];
    setCurrent(Math.max(1, items.filter((item) => item.offsetTop <= line).length));
  }

  if (!pages) return <Loading />;
  const width = Math.min(920, innerWidth) * ZOOMS[zoom] * Math.min(3, devicePixelRatio);
  return (
    <>
      <div className="pdf" ref={scrollRef} onScroll={onScroll} tabIndex={0} aria-label="Pages">
        <div style={{ width: `calc(min(100%, 920px) * ${ZOOMS[zoom]})` }}>
          {pages.map((page, i) => (
            <img key={i} className="pdf-page" src={pdfPageUrl(file, i, width <= 800 ? 800 : width <= 1400 ? 1400 : 2400)}
              alt={`Page ${i + 1}`} loading="lazy" decoding="async" style={{ aspectRatio: `${page.width} / ${page.height}` }} />
          ))}
        </div>
      </div>
      <div className="viewer-tools">
        <span>Page {current} of {pages.length}</span>
        <button type="button" className="btn btn-icon" aria-label="Zoom out" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}><Icon name="fit" /></button>
        <button type="button" className="btn btn-icon" aria-label="Zoom in" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}><Icon name="zoomIn" /></button>
      </div>
    </>
  );
}

const MAX_ROWS = 1000;

export function TextView({ file, onFail }: Props) {
  const data = useLoaded<TextPreview>(getText, file, onFail, 'There’s no readable text in this file.');
  const [raw, setRaw] = useState(!isTable(file.name));
  const [copied, setCopied] = useState(false);
  const rows = useMemo(() => (data && isTable(file.name) ? parseTable(data.text, MAX_ROWS) : null), [data, file.name]);

  if (!data) return <Loading />;
  return (
    <>
      <div className="paper" tabIndex={0} aria-label={file.name}>
        {rows && !raw ? (
          <table>
            <thead><tr>{rows[0]?.map((cell, i) => <th key={i}>{cell}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
          </table>
        ) : <pre>{data.text || 'This file is empty.'}</pre>}
        {(data.truncated || (!raw && rows?.length === MAX_ROWS)) && <p className="paper-note">Only the beginning is shown. Download the file for the rest.</p>}
      </div>
      <div className="viewer-tools">
        {rows && <button type="button" className="btn" onClick={() => setRaw(!raw)}>{raw ? 'Show as table' : 'Show as text'}</button>}
        <button type="button" className="btn" onClick={async () => {
          setCopied(await copyText(data.text));
          setTimeout(() => setCopied(false), 1800);
        }}><Icon name={copied ? 'check' : 'copy'} />{copied ? 'Copied' : data.truncated ? 'Copy this part' : 'Copy text'}</button>
      </div>
    </>
  );
}

export function ArchiveView({ file, onFail }: Props) {
  const data = useLoaded<ArchivePreview>(getArchive, file, onFail, 'This zip file is damaged.');
  if (!data) return <Loading />;
  return (
    <div className="paper" tabIndex={0} aria-label={file.name}>
      <p className="paper-title">{data.count} {data.count === 1 ? 'file' : 'files'}, {formatSize(data.size)} unpacked</p>
      <ul className="archive">
        {data.entries.map((entry, i) => <li key={i}><span>{entry.name}</span><span>{formatSize(entry.size)}</span></li>)}
      </ul>
      {data.count > data.entries.length && <p className="paper-note">Only the first {data.entries.length} are shown.</p>}
    </div>
  );
}
