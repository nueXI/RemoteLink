import { useCallback, useEffect, useRef, useState } from 'react';
import type { HubConnection } from '@microsoft/signalr';
import { createChatConnection, getChatLog, today, type ChatMessage } from '../api/chat';

export type ChatStatus = 'connecting' | 'connected';

/** Lives for as long as the user is signed in, so messages keep arriving while other tabs are open. */
export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('connecting');
  const connectionRef = useRef<HubConnection | null>(null);

  useEffect(() => {
    let disposed = false;
    let retry = 0;
    const connection = createChatConnection();
    connectionRef.current = connection;

    // Runs after every (re)connect: anything sent while the phone was asleep is only in the log.
    const sync = async () => {
      const log = await getChatLog(today()).catch(() => null);
      if (disposed || !log) return;
      setMessages((current) => {
        const known = new Set(log.map(key));
        const arrivedMeanwhile = current.filter((m) => !known.has(key(m)) && m.timestamp > (log.at(-1)?.timestamp ?? ''));
        return [...log, ...arrivedMeanwhile];
      });
    };

    const start = () => {
      connection.start().then(() => {
        if (disposed) return;
        setStatus('connected');
        return sync();
      }).catch(() => {
        if (!disposed) retry = window.setTimeout(start, 3000);
      });
    };

    connection.on('ReceiveMessage', (sender: string, message: string, timestamp: string, file?: string | null) =>
      setMessages((current) => [...current, { sender, message, timestamp, file }]));
    connection.on('FileRenamed', (from: string, to: string) =>
      setMessages((current) => current.map((m) => (m.file === from ? { ...m, file: to } : m))));
    connection.onreconnecting(() => setStatus('connecting'));
    connection.onreconnected(() => { setStatus('connected'); void sync(); });
    start();

    return () => {
      disposed = true;
      clearTimeout(retry);
      void connection.stop();
    };
  }, []);

  const send = useCallback(async (sender: string, text: string) => {
    await connectionRef.current!.invoke('SendMessage', sender, text);
  }, []);

  const sendFile = useCallback(async (sender: string, file: string, text: string) => {
    await connectionRef.current!.invoke('SendFile', sender, file, text);
  }, []);

  return { messages, status, send, sendFile };
}

const key = (m: ChatMessage) => `${m.timestamp}|${m.sender}|${m.message}|${m.file ?? ''}`;
