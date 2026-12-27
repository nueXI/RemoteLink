import { useState, type FormEvent } from 'react';
import { login } from '../api/auth';
import Icon from './Icon';

export default function Login() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    const result = await login(password); // success swaps this page out
    setLoading(false);
    if (result === 'wrong-password') setError('That password is not right. Try again.');
    if (result === 'unreachable') setError('Can’t reach the PC. Check that it is on and on the same network.');
  }

  return (
    <div className="login">
      <form className="login-form" onSubmit={submit}>
        <h1><Icon name="link" />RemoteLink</h1>
        <label className="nameplate" htmlFor="password">Password</label>
        <input
          id="password" type="password" autoComplete="current-password" autoFocus
          value={password} onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary" disabled={loading || !password}>
          {loading ? 'Connecting…' : 'Connect'}
        </button>
      </form>
    </div>
  );
}
