interface Props<T> {
  label: string; value: T; choices: [T, string][]; onChange: (value: T) => void;
  selected?: boolean; onSelect?: () => void;
}

/** One line of an options list: a label and a few choices. */
export default function Option<T extends string>({ label, value, choices, onChange, selected, onSelect }: Props<T>) {
  return (
    <div className="option" role="group" aria-label={label} data-selected={selected || undefined} onFocus={onSelect} onPointerDown={onSelect}>
      <span className="option-label">{label}</span>
      <span className="option-choices">
        {choices.map(([choice, text]) => (
          <button type="button" key={choice} aria-pressed={choice === value} onClick={() => onChange(choice)}>{text}</button>
        ))}
      </span>
    </div>
  );
}
