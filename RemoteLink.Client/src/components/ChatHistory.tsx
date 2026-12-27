import { useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteChatLog, getChatDays, getChatLog, searchChat, today,
  type ChatDay, type ChatFilter, type ChatHit, type ChatMessage, type ChatResults,
} from '../api/chat';
import { moveWithArrows } from '../lib/arrowKeys';
import { searchTerms, snippet } from '../lib/highlight';
import { playSound } from '../lib/sounds';
import ConfirmButton from './ConfirmButton';
import DateRange from './DateRange';
import Highlight from './Highlight';
import Icon from './Icon';
import MessageList from './MessageList';
import Option from './Option';
import SearchBox from './SearchBox';
import Thumb from './Thumb';

type Sender = 'all' | 'Phone' | 'PC';
type Type = 'all' | 'links' | 'files' | 'long';
type When = 'any' | '7' | '30' | 'custom';

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
const dayName = (date: string) => (date === today() ? 'Today' : date === today(1) ? 'Yesterday' : formatDay(date));
const formatTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function saveAsText(date: string, messages: ChatMessage[]) {
  const lines = messages.map((m) =>
    `[${new Date(m.timestamp).toLocaleTimeString()}] ${m.sender}: ${[m.file && `(file: ${m.file})`, m.message].filter(Boolean).join(' ')}`);
  const url = URL.createObjectURL(new Blob([`Chat log, ${formatDay(date)}\n\n${lines.join('\n')}\n`], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `chat-${date}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}

/** `route` is the rest of the address: "/2026-12-26/3" for a day opened at a message, "?q=words" for a search. */
export default function ChatHistory({ me, route }: { me: string; route: string }) {
  const [, date, at] = /^\/(\d{4}-\d\d-\d\d)(?:\/(\d+))?$/.exec(route) ?? [];
  const [text, setText] = useState(() => new URLSearchParams(route.startsWith('?') ? route.slice(1) : '').get('q') ?? '');
  const [sender, setSender] = useState<Sender>('all');
  const [type, setType] = useState<Type>('all');
  const [when, setWhen] = useState<When>('any');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [showFilters, setShowFilters] = useState(false); // only matters where there's no room for them all the time
  const [days, setDays] = useState<ChatDay[] | null>(null);
  const [log, setLog] = useState<{ date: string; messages: ChatMessage[] } | null>(null);
  const [error, setError] = useState('');
  const openedHere = useRef(false);

  const terms = useMemo(() => searchTerms(text), [text]);
  const filter: ChatFilter = {
    q: text.trim() || undefined,
    sender: sender === 'all' ? undefined : sender,
    type: type === 'all' ? undefined : type,
    from: (when === 'custom' ? from : when === 'any' ? '' : today(Number(when) - 1)) || undefined,
    to: (when === 'custom' && to) || undefined,
  };
  const key = JSON.stringify(filter);
  const active = [filter.sender, filter.type, filter.from ?? filter.to].filter(Boolean).length;
  const searching = key !== '{}';

  useEffect(() => {
    getChatDays().then(setDays, () => setError('Couldn’t load the chat history.'));
  }, []);

  useEffect(() => {
    if (!date) return;
    let gone = false;
    getChatLog(date).then(
      (messages) => { if (!gone) { setLog({ date, messages }); setError(''); } },
      () => { if (!gone) setError('Couldn’t open that day.'); });
    return () => { gone = true; };
  }, [date]);

  /** Runs an action and reports failure in one place. */
  async function attempt(action: () => Promise<void>, failure: string) {
    setError('');
    try { await action(); } catch { setError(failure); }
  }

  function open(day: string, index?: number) {
    openedHere.current = true;
    location.assign(`#days/${day}${index === undefined ? '' : `/${index}`}`);
  }

  function back() {
    if (!date) location.hash = '#chat';
    else if (openedHere.current) history.back(); // the phone's own Back button does the same
    else location.hash = '#days';
  }

  function clear() {
    setText(''); setSender('all'); setType('all'); setWhen('any'); setFrom(''); setTo('');
  }

  const marked = useMemo(() => days?.filter((d) => d.count).map((d) => d.date) ?? [], [days]);
  const opened = date && log?.date === date ? log : null;

  return (
    <section className="chat">
      <header className="page-head">
        <button type="button" className="btn btn-icon" aria-label="Back" onClick={back}><Icon name="back" /></button>
        <h1>{date ? dayName(date) : 'Chat history'}</h1>
        {opened && (
          <button type="button" className="btn" onClick={() => saveAsText(opened.date, opened.messages)}><Icon name="download" />Save</button>
        )}
      </header>
      {error && <p className="error" role="alert">{error}</p>}

      {opened && (
        <MessageList key={route} messages={opened.messages} me={me} empty="No messages that day."
          terms={terms} focus={at === undefined ? undefined : Number(at)} />
      )}

      {/* Stays around, hidden, while a day is open: going back finds the same results at the same place. */}
      <div className="history" hidden={!!date}>
        <div className="history-search">
          <SearchBox label="Search every day" value={text} onChange={setText} />
          <button type="button" className="btn filter-toggle" aria-expanded={showFilters} aria-pressed={showFilters} onClick={() => setShowFilters(!showFilters)}>
            <Icon name="filter" /><span>Filters</span>{active > 0 && <span className="badge">{active}</span>}
          </button>
        </div>
        <aside className="filters" aria-label="Filters" data-open={showFilters || undefined}>
          <Option<Sender> label="From" value={sender} onChange={setSender} choices={[['all', 'Everyone'], ['Phone', 'Phone'], ['PC', 'PC']]} />
          <Option<Type> label="Show" value={type} onChange={setType} choices={[['all', 'All'], ['links', 'Links'], ['files', 'Files'], ['long', 'Multi-line']]} />
          <Option<When> label="When" value={when} onChange={setWhen} choices={[['any', 'Any'], ['7', '7 days'], ['30', '30 days'], ['custom', 'Dates']]} />
          {when === 'custom' && (
            <DateRange from={from} to={to} onChange={(first, last) => { setFrom(first); setTo(last); }} marked={marked} />
          )}
          {searching && <button type="button" className="btn" onClick={clear}><Icon name="close" />Clear search and filters</button>}
        </aside>

        {searching ? <Results key={key} filter={filter} terms={terms} me={me} onOpen={open} /> : (
          <ul className="rows days" onKeyDown={moveWithArrows}>
            {days?.length === 0 && <li className="empty">No saved days yet.</li>}
            {days?.map((day) => (
              <li className="row" key={day.date}>
                <button type="button" className="row-main" data-stop onClick={() => open(day.date)}>
                  <span className="day-text">
                    <span>{dayName(day.date)}</span>
                    <span className="day-preview">{day.preview}</span>
                  </span>
                  <span className="day-count">
                    <span>{day.count ? count(day.count, 'message') : 'No messages'}</span>
                    {day.files > 0 && <span>{count(day.files, 'file')}</span>}
                  </span>
                </button>
                <button type="button" className="btn btn-icon btn-quiet" aria-label="Save as text" title="Save as text"
                  onClick={() => attempt(async () => saveAsText(day.date, await getChatLog(day.date)), 'Couldn’t save that day.')}>
                  <Icon name="download" />
                </button>
                <ConfirmButton label="Delete this day" onConfirm={() => attempt(async () => {
                  await deleteChatLog(day.date);
                  playSound('saved');
                  setDays((current) => current?.filter((d) => d !== day) ?? null);
                }, 'Couldn’t delete that day.')} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

interface ResultsProps { filter: ChatFilter; terms: string[]; me: string; onOpen: (date: string, index: number) => void }

/** Mounted afresh for every change of the filter. */
function Results({ filter, terms, me, onOpen }: ResultsProps) {
  const [results, setResults] = useState<ChatResults | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const first = useRef(filter);

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => { // wait for a pause in the typing
      searchChat(first.current, 0, abort.signal).then(setResults, () => { if (!abort.signal.aborted) setFailed(true); });
    }, 180);
    return () => { clearTimeout(timer); abort.abort(); };
  }, []);

  async function more() {
    if (!results) return;
    setLoadingMore(true);
    setFailed(false);
    try {
      const next = await searchChat(filter, results.hits.length);
      setResults({ ...next, hits: [...results.hits, ...next.hits] });
    } catch { setFailed(true); } finally { setLoadingMore(false); }
  }

  const days: [string, ChatHit[]][] = [];
  for (const hit of results?.hits ?? []) {
    if (days.at(-1)?.[0] !== hit.date) days.push([hit.date, []]);
    days.at(-1)![1].push(hit);
  }

  return (
    <div className="rows results" onKeyDown={moveWithArrows}>
      <p className="results-count" role="status">
        {results ? (results.total ? `${count(results.total, 'message')} on ${count(results.days, 'day')}` : '') : failed ? '' : 'Searching…'}
      </p>
      {results?.total === 0 && <p className="empty">Nothing matches. Try fewer words, or clear a filter.</p>}
      {days.map(([date, hits]) => (
        <section key={date}>
          <h2 className="nameplate">{dayName(date)}</h2>
          <ul>
            {hits.map((hit) => (
              <li key={hit.index}>
                <button type="button" className="hit" data-stop onClick={() => onOpen(hit.date, hit.index)}>
                  {hit.file && <span className="file-icon"><Thumb file={{ name: hit.file }} /></span>}
                  <span className="hit-text">
                    <span className="hit-meta">{hit.sender === me ? 'You' : hit.sender}, {formatTime(hit.timestamp)}</span>
                    {hit.file && <span className="hit-file"><Highlight text={hit.file} terms={terms} /></span>}
                    {hit.message && <span><Highlight text={snippet(hit.message, terms)} terms={terms} /></span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {failed && <p className="error" role="alert">Couldn’t search. Check that the PC is still on.</p>}
      {results && results.hits.length < results.total && (
        <button type="button" className="btn" disabled={loadingMore} onClick={more}>{loadingMore ? 'Loading…' : 'Show more'}</button>
      )}
    </div>
  );
}
