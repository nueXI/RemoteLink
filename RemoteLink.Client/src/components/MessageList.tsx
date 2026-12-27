import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage } from '../api/chat';
import { copyText } from '../lib/clipboard';
import { kindOf, mayHaveThumb, previewOf } from '../lib/fileKinds';
import { downloadUrl } from '../api/files';
import Highlight from './Highlight';
import Icon from './Icon';
import Thumb from './Thumb';
import Viewer from './Viewer';

const URL_PATTERN = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g;

/** Splitting on a capturing group puts the links at the odd positions. */
function withLinks(text: string, terms: string[]) {
  return text.split(URL_PATTERN).map((part, i) =>
    i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer"><Highlight text={part} terms={terms} /></a> : <Highlight key={i} text={part} terms={terms} />);
}

/** Pictures, videos and PDFs show a preview; anything else is a line with its icon. */
function Attachment({ name, terms, onOpen }: { name: string; terms: string[]; onOpen: () => void }) {
  const big = mayHaveThumb(name) && previewOf(name) !== 'audio';
  return (
    <button type="button" className="attachment" data-big={big || undefined} onClick={onOpen} aria-label={`Open ${name}`}>
      <span className="attachment-art" data-kind={kindOf(name)}><Thumb file={{ name }} size={big ? 960 : 320} /></span>
      <span className="attachment-name"><Highlight text={name} terms={terms} /></span>
    </button>
  );
}

interface MessageProps { message: ChatMessage; own: boolean; terms: string[]; focused: boolean; onOpen: (file: string) => void }

function Message({ message, own, terms, focused, onOpen }: MessageProps) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const textRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    const ok = await copyText(message.message);
    setCopied(ok ? 'yes' : 'failed');
    // Leave the text selected so the system's own Copy menu is one tap away.
    if (!ok && textRef.current) getSelection()?.selectAllChildren(textRef.current);
  }

  function onBubbleClick(e: React.MouseEvent) {
    if (!message.message || (e.target as HTMLElement).closest('a, button')) return;
    if (getSelection()?.toString()) return; // they are selecting part of it
    void copy();
  }

  return (
    <li className={own ? 'message own' : 'message'} data-focused={focused || undefined}>
      <div className="bubble" data-clicks={!!message.message || undefined} onClick={onBubbleClick}>
        <span className="nameplate">{own ? 'You' : message.sender}</span>
        <div className="bubble-text">
          {message.file && <Attachment name={message.file} terms={terms} onOpen={() => onOpen(message.file!)} />}
          {message.message && <div ref={textRef}>{withLinks(message.message, terms)}</div>}
        </div>
        <div className="bubble-foot">
          <time dateTime={message.timestamp}>
            {new Date(message.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </time>
          {message.file && (
            <a className="bubble-copy" href={downloadUrl(message.file)} download={message.file}><Icon name="download" />{message.message ? '' : 'Download'}
              {message.message && <span className="sr-only">Download</span>}</a>
          )}
          {message.message && <button type="button" className="bubble-copy" onClick={copy} aria-live="polite">
            <Icon name={copied === 'yes' ? 'check' : 'copy'} />
            {copied === 'yes' ? 'Copied' : copied === 'failed' ? 'Press and hold' : 'Copy'}
          </button>}
        </div>
      </div>
    </li>
  );
}

interface Props {
  messages: ChatMessage[]; me: string; empty: string; active?: boolean;
  /** Search words to mark. */
  terms?: string[];
  /** Position of a message to scroll to and point out. */
  focus?: number;
}

const NO_TERMS: string[] = [];

export default function MessageList({ messages, me, empty, active = true, terms = NO_TERMS, focus }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // following the newest message
  const [behind, setBehind] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const files = useMemo(() => [...new Set(messages.flatMap((m) => m.file ?? []))].map((name) => ({ name })), [messages]);
  const last = messages.at(-1);
  const seen = useRef<string>(undefined);

  function toBottom(behavior: ScrollBehavior) {
    const el = scrollRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior });
  }

  useEffect(() => {
    if (!active) return;
    const isNew = seen.current !== last?.timestamp;
    seen.current = last?.timestamp;
    if (pinned.current || (isNew && last?.sender === me)) toBottom('instant');
  }, [last, me, active]);

  // Declared after the one above so that it has the last word when a day opens at a search result.
  useEffect(() => {
    if (focus === undefined) return;
    pinned.current = false;
    scrollRef.current?.querySelector(`li:nth-child(${focus + 1})`)?.scrollIntoView({ block: 'center' });
  }, [focus]);

  // The keyboard opening shrinks the list; keep the newest message in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => { if (pinned.current) toBottom('instant'); });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function onScroll() {
    const el = scrollRef.current!;
    if (!el.clientHeight) return; // hidden tab
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    setBehind(!pinned.current);
  }

  return (
    <div className="messages-wrap">
      <div className="messages" ref={scrollRef} onScroll={onScroll}>
        {messages.length === 0
          ? <p className="empty">{empty}</p>
          : <ol>{messages.map((m, i) => <Message key={`${m.timestamp}-${i}`} message={m} own={m.sender === me}
              terms={terms} focused={i === focus} onOpen={setViewing} />)}</ol>}
      </div>
      {behind && (
        <button type="button" className="btn btn-icon to-latest" aria-label="Go to the newest message"
          onClick={() => toBottom('smooth')}>
          <Icon name="down" />
        </button>
      )}
      {viewing && <Viewer files={files} current={viewing} onChange={setViewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
