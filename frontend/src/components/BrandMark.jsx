export default function BrandMark({ size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M4 7.5C4 5.567 5.567 4 7.5 4H13.2C14.128 4 15.018 4.369 15.675 5.025L19.975 9.325C21.342 10.692 21.342 12.908 19.975 14.275L14.275 19.975C12.908 21.342 10.692 21.342 9.325 19.975L5.025 15.675C4.369 15.018 4 14.128 4 13.2V7.5Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="9.25" cy="9.25" r="1.75" fill="#E7F63C" />
    </svg>
  );
}
