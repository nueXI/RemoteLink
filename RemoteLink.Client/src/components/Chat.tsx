import { useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { uploadFiles } from '../api/files';
import { isTouch } from '../lib/device';
import { formatSize, kindOf } from '../lib/fileKinds';
import { matchesAll, searchTerms } from '../lib/highlight';
import { playSound } from '../lib/sounds';
import type { useChat } from '../lib/useChat';
import Icon from './Icon';
import MessageList from './MessageList';
import SearchBox from './SearchBox';

interface Props { me: string; chat: ReturnType<typeof useChat>; active: boolean }

interface Attachment {
  id: number;
  file: File;
  picture?: string;
  /** Name on the PC once it has been uploaded, so a retry doesn't upload it twice. */
  uploaded?: string;
}
let nextId = 1;

export default function Chat({ me, chat, active }: Props) {
  const connected = chat.status === 'connected';
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<number | null>(null); // position of the message being looked at
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragOver, setDragOver] = useState(false);

  const terms = useMemo(() => (finding ? searchTerms(query) : []), [finding, query]);
  const matches = useMemo(() => (terms.length
    ? chat.messages.flatMap((m, i) => (matchesAll(`${m.message}\n${m.file ?? ''}`, terms) ? [i] : []))
    : []), [chat.messages, terms]);
  // The newest match first, as in other chat apps.
  const position = chosen !== null && matches.includes(chosen) ? matches.indexOf(chosen) : matches.length - 1;

  const go = (by: number) => {
    if (matches.length) setChosen(matches[(position + by + matches.length) % matches.length]);
  };
  const closeFind = () => { setFinding(false); setChosen(null); };

  function attach(files: Iterable<File>) {
    const added = Array.from(files, (file) => ({
      id: nextId++, file, picture: kindOf(file.name) === 'image' ? URL.createObjectURL(file) : undefined,
    }));
    setAttachments((current) => [...current, ...added]);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragOver(false);
    attach(e.dataTransfer.files);
  }

  return (
    <section className="chat"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
      onDrop={onDrop}>
      <header className="page-head">
        <h1>Chat</h1>
        <span className="status" data-status={chat.status}>{connected ? 'Connected' : 'Connecting…'}</span>
        <button type="button" className="btn btn-icon" aria-label="Search in chat" title="Search in chat" aria-pressed={finding}
          onClick={() => (finding ? closeFind() : setFinding(true))}><Icon name="search" /></button>
        <a className="btn" href="#days"><Icon name="history" />History</a>
      </header>
      {finding && (
        <div className="find" role="search">
          <SearchBox label="Search today’s chat" value={query} autoFocus
            onChange={(value) => { setQuery(value); setChosen(null); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? 1 : -1); }
              if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
            }} />
          <span className="find-count" role="status">{terms.length ? (matches.length ? `${position + 1} of ${matches.length}` : 'None today') : ''}</span>
          <button type="button" className="btn btn-icon" aria-label="Older match" disabled={matches.length < 2} onClick={() => go(-1)}><Icon name="chevronUp" /></button>
          <button type="button" className="btn btn-icon" aria-label="Newer match" disabled={matches.length < 2} onClick={() => go(1)}><Icon name="chevronDown" /></button>
          <a className="btn" href={query.trim() ? `#days?q=${encodeURIComponent(query.trim())}` : '#days'}>All days</a>
        </div>
      )}
      <MessageList messages={chat.messages} me={me} active={active} terms={terms} focus={matches[position]}
        empty="Nothing sent today. Text and files you send here show up on your other devices." />
      <Composer connected={connected} attachments={attachments} setAttachments={setAttachments} onAttach={attach}
        onSend={(text) => chat.send(me, text)} onSendFile={(name, text) => chat.sendFile(me, name, text)} />
      {dragOver && <div className="drop-hint">Drop to send in chat</div>}
    </section>
  );
}

interface ComposerProps {
  connected: boolean;
  attachments: Attachment[];
  setAttachments: React.Dispatch<React.SetStateAction<Attachment[]>>;
  onAttach: (files: Iterable<File>) => void;
  onSend: (text: string) => Promise<void>;
  onSendFile: (name: string, text: string) => Promise<void>;
}

function Composer({ connected, attachments, setAttachments, onAttach, onSend, onSendFile }: ComposerProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<{ id: number; percent: number } | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Grow with the text; CSS caps the height and then it scrolls.
  useLayoutEffect(() => {
    const area = areaRef.current!;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
  }, [text]);

  // Drop blank lines around the text but keep indentation and everything inside it.
  const message = text.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd();
  const canSend = connected && !sending && (message !== '' || attachments.length > 0);

  function detach(attachment: Attachment) {
    if (attachment.picture) URL.revokeObjectURL(attachment.picture);
    setAttachments((current) => current.filter((a) => a.id !== attachment.id));
  }

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError('');
    try {
      let caption = message; // goes with the first file
      for (const attachment of attachments) {
        let name = attachment.uploaded;
        if (!name) {
          [name] = await uploadFiles([attachment.file], (percent) => setProgress({ id: attachment.id, percent }));
          if (!name) throw new Error('Not saved');
          const uploaded = name;
          setAttachments((current) => current.map((a) => (a.id === attachment.id ? { ...a, uploaded } : a)));
        }
        await onSendFile(name, caption);
        detach(attachment);
        caption = '';
        setText('');
      }
      if (caption) {
        await onSend(caption);
        setText('');
      }
      playSound('saved');
    } catch {
      setError('Not everything was sent. What’s left is still here, so try again.');
    } finally {
      setSending(false);
      setProgress(null);
      areaRef.current?.focus();
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    // Phone keyboards have no Shift+Enter, so there Enter always starts a new line.
    if (e.key !== 'Enter' || e.shiftKey || isTouch || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send();
  }

  function onPaste(e: ClipboardEvent) {
    const files = [...e.clipboardData.files];
    // Office apps put a picture of the text next to the text itself; there the text is what's wanted.
    if (!files.length || e.clipboardData.types.includes('text/plain')) return;
    e.preventDefault();
    const now = new Date();
    const stamp = `${now.toLocaleDateString('sv')} ${now.toTimeString().slice(0, 8).replaceAll(':', '.')}`;
    // Every pasted screenshot is called image.png.
    onAttach(files.map((f) => (f.name === 'image.png' ? new File([f], `Pasted ${stamp}.png`, { type: f.type }) : f)));
  }

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {error && <p className="error" role="alert">{error}</p>}
      {attachments.length > 0 && (
        <ul className="attachments" aria-label="Files to send">
          {attachments.map((a) => (
            <li key={a.id}>
              <span className="file-icon" data-kind={kindOf(a.file.name)}>
                {a.picture ? <img src={a.picture} alt="" /> : <Icon name={kindOf(a.file.name)} />}
              </span>
              <span className="attachments-text">
                <span>{a.file.name}</span>
                <span>{progress?.id === a.id ? `Sending… ${progress.percent}%` : formatSize(a.file.size)}</span>
              </span>
              <button type="button" className="btn btn-icon btn-quiet" aria-label={`Remove ${a.file.name}`} disabled={sending} onClick={() => detach(a)}><Icon name="close" /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-row">
        <button type="button" className="btn btn-icon" aria-label="Attach files" title="Attach files" disabled={sending} onClick={() => inputRef.current?.click()}><Icon name="clip" /></button>
        <input ref={inputRef} type="file" multiple hidden onChange={(e) => { onAttach(e.target.files ?? []); e.target.value = ''; }} />
        <textarea
          ref={areaRef} rows={1} value={text} aria-label="Message" enterKeyHint={isTouch ? 'enter' : 'send'}
          placeholder={isTouch ? 'Message' : 'Message (Shift+Enter for a new line)'}
          onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} onPaste={onPaste}
        />
        {/* Keeps focus in the text box so the phone's keyboard stays open between messages. */}
        <button type="submit" className="btn btn-primary btn-icon" aria-label="Send" disabled={!canSend}
          onPointerDown={(e) => e.preventDefault()}>
          <Icon name="send" />
        </button>
      </div>
    </form>
  );
}
