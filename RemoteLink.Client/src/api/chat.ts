import * as signalR from '@microsoft/signalr';
import { getToken } from './auth';
import client from './client';

export interface ChatMessage {
  sender: string;
  message: string;
  timestamp: string;
}

export function createChatConnection(): signalR.HubConnection {
  return new signalR.HubConnectionBuilder()
    .withUrl('/hubs/chat', { accessTokenFactory: () => getToken() ?? '' })
    // The default gives up after 40 seconds, which is less than a phone spends in a pocket.
    .withAutomaticReconnect({
      nextRetryDelayInMilliseconds: ({ previousRetryCount }) => Math.min(1000 * 2 ** previousRetryCount, 5000),
    })
    .build();
}

/** Logs are filed under the PC's local date, so "today" must be local too, not UTC. */
export function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export async function getChatLogDates(): Promise<string[]> {
  return (await client.get<string[]>('/api/chat/logs')).data;
}

export async function getChatLog(date: string): Promise<ChatMessage[]> {
  return (await client.get<ChatMessage[]>(`/api/chat/logs/${date}`)).data;
}

export async function deleteChatLog(date: string): Promise<void> {
  await client.delete(`/api/chat/logs/${date}`);
}
