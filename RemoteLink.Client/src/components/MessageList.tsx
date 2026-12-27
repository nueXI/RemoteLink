import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '../api/chat';
import { copyText } from '../lib/clipboard';
import Icon from './Icon';

const URL_PATTERN = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g;

/** Splitting on a capturing group puts the links at the odd positions. */
function withLinks(text: string) {
  return text.split(URL_PATTERN).map((part, i) =>
    i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part);
}

function Message({ message, own }: { message: ChatMessage; own: boolean }) {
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
    if ((e.target as HTMLElement).closest('a, button')) return;
    if (getSelection()?.toString()) return; // they are selecting part of it
    void copy();
  }

  return (
    <li className={own ? 'message own' : 'message'}>
      <div className="bubble" onClick={onBubbleClick}>
        <span className="nameplate">{own ? 'You' : message.sender}</span>
        <div className="bubble-text" ref={textRef}>{withLinks(message.message)}</div>
        <div className="bubble-foot">
          <time dateTime={message.timestamp}>
            {new Date(message.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </time>
          <button type="button" className="bubble-copy" onClick={copy} aria-live="polite">
            <Icon name={copied === 'yes' ? 'check' : 'copy'} />
            {copied === 'yes' ? 'Copied' : copied === 'failed' ? 'Press and hold' : 'Copy'}
          </button>
        </div>
      </div>
    </li>
  );
}

interface Props { messages: ChatMessage[]; me: string; empty: string; active?: boolean }

export default function MessageList({ messages, me, empty, active = true }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // following the newest message
  const [behind, setBehind] = useState(false);
  const last = messages.at(-1);

  function toBottom(behavior: ScrollBehavior) {
    const el = scrollRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior });
  }

  useEffect(() => {
    if (active && (pinned.current || last?.sender === me)) toBottom('instant');
  }, [last, me, active]);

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
          : <ol>{messages.map((m, i) => <Message key={`${m.timestamp}-${i}`} message={m} own={m.sender === me} />)}</ol>}
      </div>
      {behind && (
        <button type="button" className="btn btn-icon to-latest" aria-label="Go to the newest message"
          onClick={() => toBottom('smooth')}>
          <Icon name="down" />
        </button>
      )}
    </div>
  );
}
