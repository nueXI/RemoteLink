/** Large two-tone pictures for the main menu. Dark shape, white details. */
const EMBLEMS = {
  chat: <>
    <path d="M9 6h30a5 5 0 0 1 5 5v19a5 5 0 0 1-5 5H24l-11 9v-9H9a5 5 0 0 1-5-5V11a5 5 0 0 1 5-5z" />
    <path className="light" d="M12 14h24v4H12zM12 23h15v4H12zM31 23h6l-3 4z" />
  </>,
  files: <>
    <path d="M16 13V9a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v4h-4V9a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v4z" />
    <path d="M10 12h28a6 6 0 0 1 6 6v20a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6V18a6 6 0 0 1 6-6z" />
    <path className="light" d="M4 24h15v-2h10v2h15v3H29v5H19v-5H4z" />
  </>,
  send: <>
    <path d="M24 3l14 15h-8v13H18V18h-8z" />
    <path d="M4 27h8v10h24V27h8v13a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" />
    <path className="light" d="M20 40h8v2h-8z" />
  </>,
  screen: <>
    <path d="M7 5h34a4 4 0 0 1 4 4v23a4 4 0 0 1-4 4H28v4h7v4H13v-4h7v-4H7a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4z" />
    <path className="light" d="M18 11l15 8-7 2.4L22.5 28z" />
  </>,
  days: <>
    <path d="M12 3h5v6h14V3h5v6h3a5 5 0 0 1 5 5v25a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V14a5 5 0 0 1 5-5h3z" />
    <path className="light" d="M9 18h30v3H9zM11 26h7v5h-7zM21 26h7v5h-7zM31 26h6v5h-6zM11 34h7v5h-7zM21 34h7v5h-7z" />
  </>,
  exit: <>
    <path d="M9 4h20a4 4 0 0 1 4 4v9h-6v14h6v9a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z" />
    <path d="M34 14l11 10-11 10v-7H19v-6h15z" />
    <path className="light" d="M11 21h4v6h-4z" />
  </>,
} as const;

export type EmblemName = keyof typeof EMBLEMS;

export default function Emblem({ name }: { name: EmblemName }) {
  return <svg className="emblem" viewBox="0 0 48 48" aria-hidden="true">{EMBLEMS[name]}</svg>;
}
