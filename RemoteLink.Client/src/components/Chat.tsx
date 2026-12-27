import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isTouch } from '../lib/device';
import type { useChat } from '../lib/useChat';
import Icon from './Icon';
import MessageList from './MessageList';

interface Props { me: string; chat: ReturnType<typeof useChat>; active: boolean }

export default function Chat({ me, chat, active }: Props) {
  const connected = chat.status === 'connected';

  return (
    <section className="chat">
      <header className="page-head">
        <h1>Chat</h1>
        <span className="status" data-status={chat.status}>{connected ? 'Connected' : 'Connecting…'}</span>
        <a className="btn" href="#days"><Icon name="history" />Earlier days</a>
      </header>
      <MessageList messages={chat.messages} me={me} active={active}
        empty="Nothing sent today. Text you send here shows up on your other devices." />
      <Composer connected={connected} onSend={(text) => chat.send(me, text)} />
    </section>
  );
}

function Composer({ connected, onSend }: { connected: boolean; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // Grow with the text; CSS caps the height and then it scrolls.
  useLayoutEffect(() => {
    const area = areaRef.current!;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
  }, [text]);

  // Drop blank lines around the text but keep indentation and everything inside it.
  const message = text.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd();
  const canSend = connected && !sending && message !== '';

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError('');
    try {
      await onSend(message);
      setText('');
    } catch {
      setError('Not sent. Your text is still here, so try again.');
    } finally {
      setSending(false);
      areaRef.current?.focus();
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    // Phone keyboards have no Shift+Enter, so there Enter always starts a new line.
    if (e.key !== 'Enter' || e.shiftKey || isTouch || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send();
  }

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="composer-row">
        <textarea
          ref={areaRef} rows={1} value={text} aria-label="Message" enterKeyHint={isTouch ? 'enter' : 'send'}
          placeholder={isTouch ? 'Message' : 'Message (Shift+Enter for a new line)'}
          onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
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
