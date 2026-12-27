import { useEffect, useState } from 'react';
import Icon from './Icon';

interface Props { label: string; onConfirm: () => void; disabled?: boolean; text?: string }

/** Delete button that asks once, in place, before doing anything. */
export default function ConfirmButton({ label, onConfirm, disabled, text }: Props) {
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), 4000);
    return () => clearTimeout(timer);
  }, [asking]);

  return (
    <button
      type="button"
      className={asking ? 'btn btn-danger' : text ? 'btn' : 'btn btn-icon btn-quiet'}
      aria-label={asking ? undefined : label}
      title={label}
      disabled={disabled}
      onClick={() => { if (asking) onConfirm(); setAsking(!asking); }}
    >
      {asking ? 'Delete?' : <><Icon name="trash" />{text}</>}
    </button>
  );
}
