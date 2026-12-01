import { useTheme } from '../useTheme';

const META = {
  system: { icon: '🖥️', label: 'System' },
  light: { icon: '☀️', label: 'Light' },
  dark: { icon: '🌙', label: 'Dark' },
} as const;

export default function ThemeToggle() {
  const { pref, cycle } = useTheme();
  const m = META[pref];
  return (
    <button className="btn-ghost theme-btn" onClick={cycle} title={`Theme: ${m.label} (click to change)`} aria-label={`Theme: ${m.label}. Click to change.`}>
      <span aria-hidden>{m.icon}</span>
      <span className="hide-sm">{m.label}</span>
    </button>
  );
}
