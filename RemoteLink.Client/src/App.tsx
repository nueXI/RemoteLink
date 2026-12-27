import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getToken, onTokenChange } from './api/auth';
import Chat from './components/Chat';
import ChatHistory from './components/ChatHistory';
import Files from './components/Files';
import Icon, { type IconName } from './components/Icon';
import Login from './components/Login';
import MainMenu from './components/MainMenu';
import Screen from './components/Screen';
import { isPhone } from './lib/device';
import { useAppHeight } from './lib/useAppHeight';
import { useChat } from './lib/useChat';

const PAGES = ['menu', 'chat', 'files', 'screen', 'days'] as const;
type Page = (typeof PAGES)[number];

const POCKETS: { id: Page; label: string; icon: IconName }[] = [
  { id: 'menu', label: 'Menu', icon: 'grid' },
  { id: 'chat', label: 'Chat', icon: 'chat' },
  { id: 'files', label: 'Files', icon: 'bag' },
  { id: 'screen', label: 'Screen', icon: 'screen' },
];

const pageFromUrl = (): Page => PAGES.find((p) => `#${p}` === location.hash) ?? 'menu';

export default function App() {
  const token = useSyncExternalStore(onTokenChange, getToken);
  useAppHeight();
  return token ? <Main /> : <Login />;
}

function Main() {
  const [page, setPage] = useState<Page>(pageFromUrl);
  const chat = useChat();
  const [seen, setSeen] = useState<number | null>(null);
  const pickFiles = useRef<() => void>(null);
  const me = isPhone ? 'Phone' : 'PC';

  useEffect(() => {
    const onHash = () => setPage(pageFromUrl());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  // While chat is open everything counts as read; the count freezes when another page takes over.
  const count = chat.messages.length;
  if (page === 'chat' && seen !== count) setSeen(count);
  const unread = page === 'chat' ? 0 : Math.max(0, count - (seen ?? count));

  function sendFiles() {
    pickFiles.current?.(); // must run inside the tap, or the browser won't open its file picker
    location.hash = '#files';
  }

  return (
    <div className="app" data-page={page}>
      {page !== 'menu' && (
        <nav className="nav" aria-label="Main">
          {POCKETS.map(({ id, label, icon }) => (
            <a key={id} href={`#${id}`} className="pocket" aria-current={page === id ? 'page' : undefined}>
              <span className="pocket-icon">
                <Icon name={icon} />
                {id === 'chat' && unread > 0 && <span className="badge" aria-label={`${unread} unread`}>{unread}</span>}
              </span>
              <span className="pocket-label">{label}</span>
            </a>
          ))}
        </nav>
      )}

      <main className="main">
        {page === 'menu' && <div className="page"><MainMenu connected={chat.status === 'connected'} unread={unread} onSendFiles={sendFiles} /></div>}
        {/* Chat drafts and running uploads survive switching pages. The screen stream should not. */}
        <div className="page" hidden={page !== 'chat'}><Chat me={me} chat={chat} active={page === 'chat'} /></div>
        <div className="page" hidden={page !== 'files'}><Files active={page === 'files'} pickRef={pickFiles} /></div>
        {page === 'days' && <div className="page"><ChatHistory me={me} /></div>}
        {page === 'screen' && <div className="page"><Screen /></div>}
      </main>
    </div>
  );
}
