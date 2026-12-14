import { useId } from 'react';
const shapes = [
  <g key="1">
    <path d="M8 10c-5 0-8 4-8 9s3 9 8 9h7v-5h-3a4 4 0 0 1 0-8h3v-5z" />
    <path d="M15 17h21v-5h4v5h4v8h-4v-3h-4v3h-4v-3H15z" />
    <path d="M5 19h3m8 0h17" />
  </g>,
  <g key="2">
    <path d="m9 7 10 12L9 31-1 19z M9 12l5 7-5 7-5-7z" fillRule="evenodd" />
    <path d="M19 16h17v-6l7 6v9h-5v-3h-5v3H28v-3h-9z" />
    <path d="M21 19h15" />
  </g>,
  <g key="3">
    <path
      d="M2 8Q7 4 10 13Q13 4 18 8Q24 13 17 20L10 29 3 20Q-4 13 2 8Z M10 16c-2-4-6-3-5 0l5 6 5-6c1-3-3-4-5 0Z"
      fillRule="evenodd"
    />
    <path d="M18 16h17l4-5 4 5-2 10h-5v-4h-5v4h-4v-4H18z" />
    <path d="M20 19h18" />
  </g>,
  <g key="4">
    <path
      d="m10 3 3.8 10 10.2 3.5-10.2 4L10 31 6 20-4 16.5 6 13z M10 12l4.5 4.5L10 21 5.5 16.5z"
      fillRule="evenodd"
    />
    <path d="M20 15h17l3-5 5 7-3 9h-5v-4h-5v4h-4v-4h-8z" />
    <path d="M23 18h14" />
  </g>,
  <g key="5">
    <path
      d="M9 3c3 8 6 9 12 16-6 7-9 8-12 16-3-8-6-9-12-16C3 12 6 11 9 3z M9 12l5 7-5 7-5-7z"
      fillRule="evenodd"
    />
    <path d="M21 16h16V8l6 5 2 8-3 7h-5v-6h-5v4h-5v-4h-6z" />
  </g>,
];
export function Jewel({ name }: { name: string }) {
  const id = useId();
  const n = /paypay/i.test(name)
    ? 1
    : /ヨドバシ/.test(name)
      ? 2
      : /ペイディ|paidy/i.test(name)
        ? 3
        : /povo/i.test(name)
          ? 4
          : 5;
  const custom = localStorage.getItem('shikin-icon-' + n);
  return (
    <span aria-hidden="true" className={'key k' + n}>
      {custom ? (
        <img src={custom} width="42" height="42" alt="" />
      ) : (
        <svg className="jewel" viewBox="-5 -5 55 48">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
              <stop stopColor="#f8f7f4" />
              <stop offset=".4" stopColor="currentColor" />
              <stop offset=".62" stopColor="#777b89" />
              <stop offset="1" stopColor="#dadce4" />
            </linearGradient>
          </defs>
          <g
            transform="rotate(-35 21 19)"
            stroke={'url(#' + id + ')'}
            fill="none"
            strokeWidth="1.65"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            {shapes[n - 1]}
          </g>
        </svg>
      )}
    </span>
  );
}
