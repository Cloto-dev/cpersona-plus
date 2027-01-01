// The navigation icons, drawn as in the design prototype.
import type { ReactNode } from "react";

const line = {
  fill: "none",
  stroke: "currentColor",
} as const;

export const SearchIcon = () => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 20 20"
    {...line}
    strokeWidth="1.6"
    strokeLinecap="round"
  >
    <circle cx="8.5" cy="8.5" r="5.5" />
    <path d="M12.6 12.6 17 17" />
  </svg>
);

export const MemoryIcon = () => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 18 18"
    {...line}
    strokeWidth="1.4"
    strokeLinejoin="round"
  >
    <path d="M3 4.5 9 2l6 2.5L9 7z" />
    <path d="M3 8.5 9 11l6-2.5" />
    <path d="M3 12.5 9 15l6-2.5" />
  </svg>
);

export const ConnectionIcon = () => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 18 18"
    {...line}
    strokeWidth="1.4"
    strokeLinecap="round"
  >
    <path d="M7.5 10.5 10.5 7.5" />
    <path d="M8.8 4.6 10 3.4a3 3 0 0 1 4.6 4.6l-1.2 1.2" />
    <path d="M9.2 13.4 8 14.6A3 3 0 0 1 3.4 10l1.2-1.2" />
  </svg>
);

export const ProcessIcon = () => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 20 20"
    {...line}
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="3.5" width="14" height="5.5" rx="1.5" />
    <rect x="3" y="11" width="14" height="5.5" rx="1.5" />
    <path d="M6.5 6.25h.01M6.5 13.75h.01" />
  </svg>
);

export const SettingsIcon = () => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 20 20"
    {...line}
    strokeWidth="1.4"
    strokeLinejoin="round"
  >
    <path d="M15.8 8.2 L18.1 8.6 L18.1 11.4 L15.8 11.8 L15.4 12.8 L16.7 14.7 L14.7 16.7 L12.8 15.4 L11.8 15.8 L11.4 18.1 L8.6 18.1 L8.2 15.8 L7.2 15.4 L5.3 16.7 L3.3 14.7 L4.6 12.8 L4.2 11.8 L1.9 11.4 L1.9 8.6 L4.2 8.2 L4.6 7.2 L3.3 5.3 L5.3 3.3 L7.2 4.6 L8.2 4.2 L8.6 1.9 L11.4 1.9 L11.8 4.2 L12.8 4.6 L14.7 3.3 L16.7 5.3 L15.4 7.2Z" />
    <circle cx="10" cy="10" r="2.6" />
  </svg>
);

// Not the prototype's: it has no way back into a setup that was left.
export const SetupIcon = () => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 18 18"
    {...line}
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M9 2.5v8M5.8 7.4 9 10.5l3.2-3.1" />
    <path d="M2.8 11.5v3.3h12.4v-3.3" />
  </svg>
);

// The frame the memory screens' list icons share; each passes its own shapes.
export const ListIcon = ({ children }: { children: ReactNode }) => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 20 20"
    {...line}
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

/** A small line drawing in the size of the text it stands beside. */
export const Line = ({ d, px }: { d: string; px: number }) => (
  <svg
    aria-hidden="true"
    width={px}
    height={px}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);

/** Beside what leads to a page, and beside what leads back from it. */
export const Chevron = ({ to }: { to: "left" | "right" }) => (
  <Line
    d={to === "left" ? "M10 3.5 5.5 8 10 12.5" : "M6 3.5 10.5 8 6 12.5"}
    px={14}
  />
);

/** Beside a memory that no AI app can change, or that is not kept so. */
export const LockIcon = ({ open }: { open?: boolean }) => (
  <svg
    aria-hidden="true"
    width="14"
    height="14"
    viewBox="0 0 16 16"
    {...line}
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="3" y="7.2" width="10" height="6.6" rx="1.4" />
    <path
      d={
        open
          ? "M5.2 7V4.9a2.8 2.8 0 0 1 5.3-1.2"
          : "M5.2 7V4.9a2.8 2.8 0 0 1 5.6 0V7"
      }
    />
  </svg>
);

// The search bar's button that applies the query.
export const ReturnIcon = () => (
  <svg
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 20 20"
    {...line}
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M15.5 4.5v5a2 2 0 0 1-2 2H5" />
    <path d="M8.5 8 5 11.5 8.5 15" />
  </svg>
);
