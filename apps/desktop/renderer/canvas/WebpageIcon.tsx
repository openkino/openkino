export function WebpageIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="3.75" width="19" height="16.5" rx="2.5" />
      <path d="M3 7.5h18M8.5 11l-2 2.5 2 2.5m7-5 2 2.5-2 2.5m-2.5-5.75-2 6.5" />
    </svg>
  );
}
