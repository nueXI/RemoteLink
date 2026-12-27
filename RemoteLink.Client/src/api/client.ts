import axios from 'axios';
import { getToken, signOut } from './auth';

const client = axios.create();

client.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

client.interceptors.response.use(undefined, (error) => {
  if (error.response?.status === 401) signOut(); // the password was changed on the PC
  return Promise.reject(error);
});

export default client;
