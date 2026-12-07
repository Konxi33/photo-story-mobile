// 图标：手写 SVG，不引第三方图标库。
//
// 理由：这个应用一共只用十几种图标，lucide-react 全量会把包体撑大几百 KB；
// 而手机端首包越小，冷启动越快。统一 stroke=1.9、round 端点，视觉上是一套。

import type { CSSProperties } from 'react';

export interface IconProps {
  size?: number;
  color?: string;
  className?: string;
  style?: CSSProperties;
  /** 强调用：填充式图标 */
  filled?: boolean;
}

function base({ size = 22, color = 'currentColor', className, style }: IconProps) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    style,
    'aria-hidden': true,
  };
}

export const Icon = {
  plus: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  ),
  chevronRight: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M9 5l7 7-7 7" />
    </svg>
  ),
  chevronDown: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M5 9l7 7 7-7" />
    </svg>
  ),
  close: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  check: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M5 13l4.5 4.5L19 7" />
    </svg>
  ),
  search: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="11" cy="11" r="6.2" />
      <path d="M16 16l4.2 4.2" />
    </svg>
  ),
  more: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  ),
  sparkles: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M12 4l1.7 4.6L18.3 10l-4.6 1.7L12 16.3l-1.7-4.6L5.7 10l4.6-1.4L12 4z" />
      <path d="M18.5 15.5l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7.7-1.9z" />
    </svg>
  ),
  star: ({ filled, ...p }: IconProps) => (
    <svg {...base(p)} fill={filled ? p.color ?? 'currentColor' : 'none'}>
      <path d="M12 4.2l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4-3.9-3.8 5.4-.8L12 4.2z" />
    </svg>
  ),
  book: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4.5 5.2A1.7 1.7 0 016.2 3.5H19v15.3H6.2a1.7 1.7 0 00-1.7 1.7V5.2z" />
      <path d="M4.5 18.8a1.7 1.7 0 011.7-1.7H19v3.4H6.2a1.7 1.7 0 01-1.7-1.7z" />
    </svg>
  ),
  grid: (p: IconProps) => (
    <svg {...base(p)}>
      <rect x="4" y="4" width="7" height="7" rx="1.6" />
      <rect x="13" y="4" width="7" height="7" rx="1.6" />
      <rect x="4" y="13" width="7" height="7" rx="1.6" />
      <rect x="13" y="13" width="7" height="7" rx="1.6" />
    </svg>
  ),
  layout: (p: IconProps) => (
    <svg {...base(p)}>
      <rect x="3.6" y="4.2" width="16.8" height="15.6" rx="2.2" />
      <path d="M3.6 9.4h16.8M10.4 9.4v10.4" />
    </svg>
  ),
  shuffle: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4 7h3.5l9 10H20M4 17h3.5l2.6-2.9M14.4 7H20" />
      <path d="M17.6 4.4L20 7l-2.4 2.6M17.6 14.4L20 17l-2.4 2.6" />
    </svg>
  ),
  chart: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4 19.5h16" />
      <path d="M7 16V9.5M12 16V5.5M17 16v-4.5" />
    </svg>
  ),
  flask: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M9.5 3.5h5v5l4.2 8.1A1.9 1.9 0 0117 19.5H7a1.9 1.9 0 01-1.7-2.9L9.5 8.5v-5z" />
      <path d="M8.3 13.4h7.4" />
    </svg>
  ),
  palette: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M12 3.6a8.4 8.4 0 100 16.8c1.3 0 2-.8 2-1.8 0-1.6-1.8-1.6-1.8-3.1 0-1 .8-1.7 1.9-1.7h1.6a4.3 4.3 0 004.3-4.3C20 6.2 16.5 3.6 12 3.6z" />
      <circle cx="8.4" cy="9.2" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="7.4" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15.6" cy="9.2" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  ),
  trash: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4.8 6.8h14.4M9.4 6.8V4.9h5.2v1.9M6.6 6.8l.9 12.1a1.6 1.6 0 001.6 1.5h5.8a1.6 1.6 0 001.6-1.5l.9-12.1" />
      <path d="M10.4 10.8v6M13.6 10.8v6" />
    </svg>
  ),
  settings: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 14.4a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1v.3a2 2 0 11-4 0v-.2a1.6 1.6 0 00-2.8-1.1l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00-1.1-2.7H3a2 2 0 110-4h.2a1.6 1.6 0 001.1-2.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 002.7-1.1V3a2 2 0 114 0v.2a1.6 1.6 0 002.8 1.1l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 001.1 2.7h.3a2 2 0 110 4h-.2a1.6 1.6 0 00-1.4 1z" />
    </svg>
  ),
  play: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M8 5.5l10 6.5-10 6.5v-13z" />
    </svg>
  ),
  stop: (p: IconProps) => (
    <svg {...base(p)}>
      <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />
    </svg>
  ),
  refresh: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M20 12a8 8 0 10-2.6 5.9" />
      <path d="M20 5.5V11h-5.4" />
    </svg>
  ),
  edit: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M16.5 3.9l3.6 3.6L8.4 19.2l-4.2.8.8-4.2L16.5 3.9z" />
    </svg>
  ),
  download: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M12 4v11M7.6 10.8L12 15.2l4.4-4.4M4.5 19.5h15" />
    </svg>
  ),
  share: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="17.5" cy="6" r="2.6" />
      <circle cx="6.5" cy="12" r="2.6" />
      <circle cx="17.5" cy="18" r="2.6" />
      <path d="M9 10.7l6-3.3M9 13.3l6 3.3" />
    </svg>
  ),
  image: (p: IconProps) => (
    <svg {...base(p)}>
      <rect x="3.6" y="4.6" width="16.8" height="14.8" rx="2.4" />
      <circle cx="9" cy="9.6" r="1.5" />
      <path d="M4.6 17.2l4.6-4.6a1.6 1.6 0 012.3 0l4.3 4.3M14.4 15l1.9-1.9a1.6 1.6 0 012.3 0l1.4 1.4" />
    </svg>
  ),
  camera: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4.5 8.5h2.8l1.4-2h6.6l1.4 2h2.8a1.6 1.6 0 011.6 1.6v7.4a1.6 1.6 0 01-1.6 1.6H4.5a1.6 1.6 0 01-1.6-1.6v-7.4a1.6 1.6 0 011.6-1.6z" />
      <circle cx="12" cy="13.4" r="3.2" />
    </svg>
  ),
  upload: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M12 16V5.2M7.6 9.6L12 5.2l4.4 4.4M4.5 19.5h15" />
    </svg>
  ),
  moon: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M20 14.4A8.2 8.2 0 019.6 4 8.4 8.4 0 1020 14.4z" />
    </svg>
  ),
  sun: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.8v2.2M12 19v2.2M4.4 4.4l1.6 1.6M18 18l1.6 1.6M2.8 12H5M19 12h2.2M4.4 19.6L6 18M18 6l1.6-1.6" />
    </svg>
  ),
  clock: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="12" cy="12" r="8.3" />
      <path d="M12 7.4V12l3.2 2" />
    </svg>
  ),
  folder: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M3.6 7.2a1.8 1.8 0 011.8-1.8h3.9l1.8 2.2h7.5a1.8 1.8 0 011.8 1.8v7.6a1.8 1.8 0 01-1.8 1.8H5.4a1.8 1.8 0 01-1.8-1.8V7.2z" />
    </svg>
  ),
  scroll: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M6 3.6h6.4v16.8H6A2.4 2.4 0 013.6 18V6A2.4 2.4 0 016 3.6z" />
      <path d="M12.4 3.6H18A2.4 2.4 0 0120.4 6v12a2.4 2.4 0 01-2.4 2.4h-5.6" />
    </svg>
  ),
  layers: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M12 3.6l8.4 4.4L12 12.4 3.6 8l8.4-4.4z" />
      <path d="M3.6 12.4L12 16.8l8.4-4.4M3.6 16.6L12 21l8.4-4.4" />
    </svg>
  ),
  arrowLeft: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  ),
  filter: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4 6.5h16M7 12h10M10 17.5h4" />
    </svg>
  ),
  sort: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M7 4.5v15M3.6 16.4L7 19.8l3.4-3.4M17 19.5v-15M13.6 7.6L17 4.2l3.4 3.4" />
    </svg>
  ),
  eye: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M2.6 12S6 5.9 12 5.9 21.4 12 21.4 12 18 18.1 12 18.1 2.6 12 2.6 12z" />
      <circle cx="12" cy="12" r="2.9" />
    </svg>
  ),
  eyeOff: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4 4l16 16" />
      <path d="M9.4 6.4A9.9 9.9 0 0112 6.1c6 0 9.4 5.9 9.4 5.9a17 17 0 01-3 3.8M6.2 8A17.6 17.6 0 002.6 12S6 17.9 12 17.9c1.2 0 2.3-.2 3.3-.6" />
    </svg>
  ),
  copy: (p: IconProps) => (
    <svg {...base(p)}>
      <rect x="8.4" y="8.4" width="12" height="12" rx="2.2" />
      <path d="M15.6 8.4V5.6a2 2 0 00-2-2H5.6a2 2 0 00-2 2v8a2 2 0 002 2h2.8" />
    </svg>
  ),
  warning: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M12 4.2l8.4 15H3.6l8.4-15z" />
      <path d="M12 9.6v4.6M12 16.9v.1" />
    </svg>
  ),
  info: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 11v5.4M12 7.9v.1" />
    </svg>
  ),
  list: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M8.4 6.5h11M8.4 12h11M8.4 17.5h11M4.4 6.5v.1M4.4 12v.1M4.4 17.5v.1" />
    </svg>
  ),
  tag: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M11.3 3.6H19a1.4 1.4 0 011.4 1.4v7.7L11.9 21 3 12.1l8.3-8.5z" />
      <circle cx="16" cy="8" r="1.3" />
    </svg>
  ),
  restore: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M3.8 12a8.2 8.2 0 108.2-8.2c-2.6 0-4.9 1.2-6.4 3.1" />
      <path d="M3.6 3.8v4.6h4.6" />
    </svg>
  ),
  bolt: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M13.4 3L5.6 13.6h5.2L10.6 21l7.8-10.6h-5.2L13.4 3z" />
    </svg>
  ),
};

export type IconName = keyof typeof Icon;
