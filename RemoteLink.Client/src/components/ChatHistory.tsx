import { useEffect, useState } from 'react';
import { deleteChatLog, getChatLog, getChatLogDates, type ChatMessage } from '../api/chat';
import { moveWithArrows } from '../lib/arrowKeys';
import ConfirmButton from './ConfirmButton';
import Icon from './Icon';
import MessageList from './MessageList';

const formatDate = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });

function saveAsText(date: string, messages: ChatMessage[]) {
  const lines = messages.map((m) => `[${new Date(m.timestamp).toLocaleTimeString()}] ${m.sender}: ${m.message}`);
  const url = URL.createObjectURL(new Blob([`Chat log, ${formatDate(date)}\n\n${lines.join('\n')}\n`], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `chat-${date}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}

export default function ChatHistory({ me }: { me: string }) {
  const [dates, setDates] = useState<string[] | null>(null);
  const [open, setOpen] = useState<{ date: string; messages: ChatMessage[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    getChatLogDates().then(setDates, () => setError('Couldn’t load the earlier days.'));
  }, []);

  /** Runs an action and reports failure in one place. */
  async function attempt(action: () => Promise<void>, failure: string) {
    setError('');
    try { await action(); } catch { setError(failure); }
  }

  return (
    <section className="chat">
      <header className="page-head">
        <button type="button" className="btn btn-icon" aria-label="Back" onClick={() => { if (open) setOpen(null); else location.hash = '#chat'; }}>
          <Icon name="back" />
        </button>
        <h1>{open ? formatDate(open.date) : 'Earlier days'}</h1>
        {open && (
          <button type="button" className="btn" onClick={() => saveAsText(open.date, open.messages)}>
            <Icon name="download" />Save
          </button>
        )}
      </header>
      {error && <p className="error" role="alert">{error}</p>}

      {open ? (
        <MessageList messages={open.messages} me={me} empty="No messages that day." />
      ) : (
        <ul className="rows days" onKeyDown={moveWithArrows}>
          {dates?.length === 0 && <li className="empty">No saved days yet.</li>}
          {dates?.map((date) => (
            <li className="row" key={date}>
              <button type="button" className="row-main" data-stop onClick={() => attempt(
                async () => setOpen({ date, messages: await getChatLog(date) }), 'Couldn’t open that day.')}>
                {formatDate(date)}
              </button>
              <button type="button" className="btn btn-icon btn-quiet" aria-label="Save as text" title="Save as text"
                onClick={() => attempt(async () => saveAsText(date, await getChatLog(date)), 'Couldn’t save that day.')}>
                <Icon name="download" />
              </button>
              <ConfirmButton label="Delete this day" onConfirm={() => attempt(async () => {
                await deleteChatLog(date);
                setDates((current) => current?.filter((d) => d !== date) ?? null);
              }, 'Couldn’t delete that day.')} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
