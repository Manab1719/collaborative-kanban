function hue(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

export default function Avatar({ name, size = 22 }: { name: string; size?: number }) {
  if (!name) return null;
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return (
    <span
      className="avatar"
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42), background: `hsl(${hue(name)} 55% 42%)` }}
    >
      {initials}
    </span>
  );
}
