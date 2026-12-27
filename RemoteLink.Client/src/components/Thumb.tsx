import { useState } from 'react';
import { mediaUrl, thumbUrl, type PreviewFile } from '../api/previews';
import { isSvg, kindOf, mayHaveThumb } from '../lib/fileKinds';
import Icon from './Icon';

/** A small picture of the file, on top of its icon until (or in case) there is none. Fills its parent. */
export default function Thumb({ file, size = 320 }: { file: PreviewFile; size?: 320 | 960 }) {
  const url = !mayHaveThumb(file.name) ? null : isSvg(file.name) ? mediaUrl(file) : thumbUrl(file, size);
  const [state, setState] = useState<{ url: string | null; result: 'shown' | 'failed' } | null>(null);
  const result = state?.url === url ? state?.result : undefined;
  const kind = kindOf(file.name);
  return (
    <span className="thumb" data-kind={kind} data-shown={result === 'shown' || undefined}>
      <Icon name={kind} />
      {url && result !== 'failed' && (
        <img key={url} src={url} alt="" loading="lazy" decoding="async" draggable={false}
          onLoad={() => setState({ url, result: 'shown' })} onError={() => setState({ url, result: 'failed' })} />
      )}
      {kind === 'video' && result === 'shown' && <span className="thumb-play"><Icon name="play" /></span>}
    </span>
  );
}
