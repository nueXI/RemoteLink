import * as signalR from '@microsoft/signalr';
import { getToken } from './auth';
import client from './client';

export interface ChatMessage {
  sender: string;
  message: string;
  timestamp: string;
  /** Name of an uploaded file the message is about. */
  file?: string | null;
}

export interface ChatDay { date: string; count: number; files: number; links: number; preview: string }

export interface ChatFilter {
  q?: string;
  sender?: string;
  type?: 'links' | 'files' | 'long';
  /** Dates as yyyy-MM-dd, both included. */
  from?: string;
  to?: string;
}
export interface ChatHit extends ChatMessage { date: string; index: number }
export interface ChatResults { total: number; days: number; hits: ChatHit[] }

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
export function today(daysAgo = 0): string {
  const now = new Date();
  now.setDate(now.getDate() - daysAgo);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export async function getChatDays(): Promise<ChatDay[]> {
  return (await client.get<ChatDay[]>('/api/chat/days')).data;
}

export async function searchChat(filter: ChatFilter, skip: number, signal?: AbortSignal): Promise<ChatResults> {
  return (await client.get<ChatResults>('/api/chat/search', { params: { ...filter, skip }, signal })).data;
}

export async function getChatLog(date: string): Promise<ChatMessage[]> {
  return (await client.get<ChatMessage[]>(`/api/chat/logs/${date}`)).data;
}

export async function deleteChatLog(date: string): Promise<void> {
  await client.delete(`/api/chat/logs/${date}`);
}
