import Svg, { Circle, Line, Path, Polygon, Rect } from 'react-native-svg';

type IconProps = { size?: number; color?: string; strokeWidth?: number };

function base(size = 16) {
  return { width: size, height: size, viewBox: '0 0 24 24' } as const;
}

export function MediaAllIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Rect x="4" y="4" width="6" height="6" rx="0.8" />
      <Rect x="14" y="4" width="6" height="6" rx="0.8" />
      <Rect x="4" y="14" width="6" height="6" rx="0.8" />
      <Rect x="14" y="14" width="6" height="6" rx="0.8" />
    </Svg>
  );
}

export function SearchIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Circle cx="11" cy="11" r="7" />
      <Line x1="16.4" y1="16.4" x2="21" y2="21" />
    </Svg>
  );
}

export function FilterIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Polygon points="3,5 21,5 14,13 14,19 10,21 10,13" />
    </Svg>
  );
}

export function GroupIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Rect x="3" y="5" width="7" height="7" rx="1" />
      <Rect x="14" y="5" width="7" height="7" rx="1" />
      <Rect x="3" y="16" width="18" height="4" rx="1" />
    </Svg>
  );
}

export function TagIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Path d="M20 13l-7 7a2 2 0 0 1-2.8 0L4 13.8A2 2 0 0 1 3.4 12V5.5A2.5 2.5 0 0 1 5.9 3H12a2 2 0 0 1 1.4.6l6.6 6.6a2 2 0 0 1 0 2.8Z" />
      <Circle cx="7.2" cy="7.2" r="1.1" />
    </Svg>
  );
}

export function CharactersIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Circle cx="9" cy="8" r="3" />
      <Path d="M3.5 19c.5-4 2.6-6 5.5-6s5 2 5.5 6" />
      <Circle cx="17.5" cy="9" r="2.2" />
      <Path d="M15 14.3c3.4-.7 5.4.9 5.8 4.2" />
    </Svg>
  );
}

export function SlidersIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Line x1="4" y1="7" x2="20" y2="7" />
      <Line x1="4" y1="17" x2="20" y2="17" />
      <Line x1="9" y1="4" x2="9" y2="10" />
      <Line x1="15" y1="14" x2="15" y2="20" />
    </Svg>
  );
}

export function ChevronIcon({ size = 10, color = 'currentColor', strokeWidth = 2.4 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Path d="M8 10l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ChevronUpIcon({ size = 14, color = 'currentColor', strokeWidth = 2.4 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Path d="M5 15l7-7 7 7" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function PlusIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Line x1="12" y1="5" x2="12" y2="19" />
      <Line x1="5" y1="12" x2="19" y2="12" />
    </Svg>
  );
}

export function RefreshIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Path d="M20 6v6h-6" />
      <Path d="M4 18v-6h6" />
      <Path d="M6.5 8.2A7 7 0 0 1 18.5 6L20 12M4 12l1.5 6a7 7 0 0 0 12-2.2" />
    </Svg>
  );
}

export function ListIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Line x1="8" y1="6" x2="20" y2="6" />
      <Line x1="8" y1="12" x2="20" y2="12" />
      <Line x1="8" y1="18" x2="20" y2="18" />
      <Circle cx="4" cy="6" r="0.8" fill={color} stroke="none" />
      <Circle cx="4" cy="12" r="0.8" fill={color} stroke="none" />
      <Circle cx="4" cy="18" r="0.8" fill={color} stroke="none" />
    </Svg>
  );
}

export function EditIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Path d="M4 20h4l11-11-4-4L4 16v4Z" />
      <Path d="m13.5 6.5 4 4" />
    </Svg>
  );
}

export function FitIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Path d="M4 8V4h4M4 4l5 5M20 8V4h-4m4 0-5 5M4 16v4h4m-4 0 5-5M20 16v4h-4m4 0-5-5" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ExpandIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Rect x="4" y="4" width="16" height="16" />
    </Svg>
  );
}

export function ActualIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Circle cx="10" cy="10" r="7" />
      <Line x1="15" y1="15" x2="21" y2="21" />
      <Line x1="10" y1="7" x2="10" y2="13" />
      <Line x1="7" y1="10" x2="13" y2="10" />
    </Svg>
  );
}

export function CloseIcon({ size = 16, color = 'currentColor', strokeWidth = 2.5 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Line x1="6" y1="6" x2="18" y2="18" strokeLinecap="round" />
      <Line x1="18" y1="6" x2="6" y2="18" strokeLinecap="round" />
    </Svg>
  );
}

export function ChevronLeftIcon({ size = 22, color = 'currentColor', strokeWidth = 2.2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ChevronRightIcon({ size = 22, color = 'currentColor', strokeWidth = 2.2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function InfoIcon({ size = 16, color = 'currentColor', strokeWidth = 2 }: IconProps) {
  return (
    <Svg {...base(size)} fill="none" stroke={color} strokeWidth={strokeWidth}>
      <Circle cx="12" cy="12" r="9" />
      <Line x1="12" y1="11" x2="12" y2="16" />
      <Circle cx="12" cy="8" r="1" fill={color} stroke="none" />
    </Svg>
  );
}
