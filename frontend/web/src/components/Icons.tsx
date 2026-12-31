import React from "react";

interface IconProps {
  size?: number;
}

const iconProps = (size: number) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
});

export const SearchIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

export const HeartIcon: React.FC<IconProps & { filled?: boolean }> = ({ size = 16, filled }) => (
  <svg {...iconProps(size)} fill={filled ? "currentColor" : "none"}>
    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
  </svg>
);

export const BookmarkIcon: React.FC<IconProps & { filled?: boolean }> = ({ size = 16, filled }) => (
  <svg {...iconProps(size)} fill={filled ? "currentColor" : "none"}>
    <path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
  </svg>
);

export const CommentIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
);

export const ShareIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <circle cx="18" cy="5" r="3" />
    <circle cx="6" cy="12" r="3" />
    <circle cx="18" cy="19" r="3" />
    <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
    <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
  </svg>
);

export const ChevronUpIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <path d="m18 15-6-6-6 6" />
  </svg>
);

export const ChevronDownIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const SunIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
  </svg>
);

export const MoonIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
  </svg>
);

export const LayersIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <rect x="3" y="4" width="18" height="7" rx="1.5" />
    <rect x="3" y="14" width="8" height="6" rx="1.5" />
    <rect x="13" y="14" width="8" height="6" rx="1.5" />
  </svg>
);

export const DeckIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <rect x="5" y="4" width="14" height="16" rx="2" />
    <path d="M8 2h8" />
    <path d="M8 22h8" />
  </svg>
);

export const CloseIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

export const GlobeIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg {...iconProps(size)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3.6 9h16.8" />
    <path d="M3.6 15h16.8" />
    <path d="M12 3a13 13 0 0 0 0 18" />
    <path d="M12 3a13 13 0 0 1 0 18" />
  </svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg {...iconProps(size)}>
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

export const NewsSnapMark: React.FC<IconProps> = ({ size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="4" stroke="currentColor" strokeWidth="1.6" />
    <path d="M7 8h10M7 12h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <rect x="7" y="15.5" width="4.5" height="2.5" rx="1" fill="var(--accent)" />
  </svg>
);
