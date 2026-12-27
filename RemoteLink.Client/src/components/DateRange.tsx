import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DayPicker, type ChevronProps } from 'react-day-picker';
import { today } from '../api/chat';
import Icon from './Icon';
import Popup from './Popup';

interface Props {
  /** yyyy-MM-dd, or empty for no limit. */
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  /** Days worth picking, marked with a dot. Newest first. */
  marked: string[];
}

const toDate = (day: string) => new Date(`${day}T00:00:00`);
const toDay = (date: Date) => date.toLocaleDateString('sv'); // Sweden writes dates the way we store them
const format = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(undefined, options);
const shortDate = (day: string) =>
  format(toDate(day), { day: 'numeric', month: 'short', year: day.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' });

type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
/** The first day of the week where this browser lives. */
const WEEK_START = (() => {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } };
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1) % 7 as Weekday;
})();

const FORMATTERS = {
  formatCaption: (month: Date) => format(month, { month: 'long', year: 'numeric' }),
  formatWeekdayName: (day: Date) => format(day, { weekday: 'short' }).slice(0, 3),
};
const Chevron = ({ orientation }: ChevronProps) => <Icon name={orientation === 'left' ? 'back' : 'forward'} />;

/** One button and one calendar for both ends of a period. */
export default function DateRange({ from, to, onChange, marked }: Props) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  /** The first day has been picked and the last one hasn't. */
  const [half, setHalf] = useState(false);

  // Whoever chose "Dates" wants the calendar next.
  useEffect(() => { if (!from) document.getElementById(id)!.showPopover(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const days = useMemo(() => marked.map(toDate), [marked]);
  const now = toDate(today());
  const close = () => { document.getElementById(id)!.hidePopover(); buttonRef.current?.focus(); };

  function pick(day: string) {
    if (!half) { onChange(day, day); setHalf(true); return; }
    onChange(day < from ? day : from, day < from ? from : day);
    setHalf(false);
    close();
  }

  const text = !from ? 'Pick the days' : from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`;
  return (
    <>
      <button type="button" className="select date-button" ref={buttonRef} popoverTarget={id} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Dates: ${text}`}>
        <Icon name="calendar" />
        <span>{text}</span>
        <Icon name="chevronDown" />
      </button>
      <Popup id={id} anchor={buttonRef} open={open} onToggle={(next) => { setOpen(next); if (!next) setHalf(false); }} className="calendar">
        <DayPicker mode="range" required selected={from ? { from: toDate(from), to: toDate(to) } : undefined}
          onSelect={(_, day) => pick(toDay(day))}
          defaultMonth={toDate(to || marked[0] || today())} endMonth={now} startMonth={marked.length ? days.at(-1) : undefined}
          disabled={{ after: now }} modifiers={{ marked: days }} modifiersClassNames={{ marked: 'has-chat' }}
          weekStartsOn={WEEK_START} fixedWeeks showOutsideDays autoFocus
          formatters={FORMATTERS} components={{ Chevron }} />
        <div className="calendar-foot">
          <p role="status">{half ? 'Now the last day' : 'Pick the first day'}</p>
          <button type="button" className="btn" disabled={!from} onClick={() => { onChange('', ''); setHalf(false); }}>Clear</button>
          <button type="button" className="btn btn-primary" onClick={close}>Done</button>
        </div>
      </Popup>
    </>
  );
}
