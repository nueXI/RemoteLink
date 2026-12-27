import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getToken, onTokenChange } from './api/auth';
import Chat from './components/Chat';
import ChatHistory from './components/ChatHistory';
import Files from './components/Files';
import Icon, { type IconName } from './components/Icon';
import Login from './components/Login';
import MainMenu from './components/MainMenu';
import PreferencesDialog from './components/PreferencesDialog';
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

/** Addresses look like #chat, or #days/2026-12-26/3 and #days?q=words for the pages that have more to say. */
const pageOf = (hash: string): Page => PAGES.find((p) => p === /^#(\w+)/.exec(hash)?.[1]) ?? 'menu';

export default function App() {
  const token = useSyncExternalStore(onTokenChange, getToken);
  useAppHeight();
  return token ? <Main /> : <Login />;
}

function Main() {
  const [hash, setHash] = useState(location.hash);
  const page = pageOf(hash);
  const chat = useChat();
  const [seen, setSeen] = useState<number | null>(null);
  const [options, setOptions] = useState(false);
  const pickFiles = useRef<() => void>(null);
  const me = isPhone ? 'Phone' : 'PC';

  useEffect(() => {
    const onHash = () => setHash(location.hash);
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
            <a key={id} href={`#${id}`} className="pocket" aria-current={page === id || (page === 'days' && id === 'chat') ? 'page' : undefined}>
              <span className="pocket-icon">
                <Icon name={icon} />
                {id === 'chat' && unread > 0 && <span className="badge" aria-label={`${unread} unread`}>{unread}</span>}
              </span>
              <span className="pocket-label">{label}</span>
            </a>
          ))}
          <button type="button" className="nav-options" aria-label="Options" title="Options" onClick={() => setOptions(true)}><Icon name="gear" /></button>
        </nav>
      )}

      <main className="main">
        {page === 'menu' && <div className="page"><MainMenu connected={chat.status === 'connected'} unread={unread} onSendFiles={sendFiles} onOptions={() => setOptions(true)} /></div>}
        {/* Chat drafts and running uploads survive switching pages. The screen stream should not. */}
        <div className="page" hidden={page !== 'chat'}><Chat me={me} chat={chat} active={page === 'chat'} /></div>
        <div className="page" hidden={page !== 'files'}><Files active={page === 'files'} pickRef={pickFiles} /></div>
        {page === 'days' && <div className="page"><ChatHistory me={me} route={hash.slice('#days'.length)} /></div>}
        {page === 'screen' && <div className="page"><Screen /></div>}
      </main>
      {options && <PreferencesDialog onClose={() => setOptions(false)} />}
    </div>
  );
}
