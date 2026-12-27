import type { InputHTMLAttributes } from 'react';
import Icon from './Icon';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  label: string; value: string; onChange: (value: string) => void;
}

export default function SearchBox({ label, value, onChange, ...rest }: Props) {
  return (
    <label className="search">
      <Icon name="search" />
      <input type="search" aria-label={label} placeholder={label} value={value} enterKeyHint="search"
        autoComplete="off" onChange={(e) => onChange(e.target.value)} {...rest} />
    </label>
  );
}
