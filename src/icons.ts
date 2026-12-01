const svg = (body: string, size: number, viewBox = '0 0 24 24'): string =>
  `<svg width="${size}" height="${size}" viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const icons = {
  logo: `<path d="M12 2.5 21 7.5v9L12 21.5 3 16.5v-9Z"/><path d="M3 7.5l9 5 9-5M12 12.5v9"/>`,
  upload: `<path d="M12 16V3M7 8l5-5 5 5M4 21h16"/>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  chevron: `<path d="m6 9 6 6 6-6"/>`,
  undo: `<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v3"/>`,
  redo: `<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0-6 6v3"/>`,
  more: `<circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none"/>`,
  cube: `<path d="M12 2.5 21 7.5v9L12 21.5 3 16.5v-9Z"/><path d="M3 7.5l9 5 9-5M12 12.5v9"/>`,
  sphere: `<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3.2 9h17.6M3.2 15h17.6"/>`,
  cylinder: `<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v13c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-13"/><path d="M4.5 18.5c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>`,
  plane: `<path d="M3 8.5 12 4l9 4.5-9 4.5Z"/><path d="M3 8.5v4L12 17l9-4.5v-4"/>`,
  model: `<path d="M11 3 20 8v8l-9 5-9-5V8Z"/><path d="M2 8l9 5 9-5M11 13v8"/><path d="m18.5 1.5.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7Z" fill="currentColor" stroke="none"/>`,
  move: `<path d="M12 3v18M3 12h18"/><path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>`,
  rotate: `<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v6h-6"/>`,
  scale: `<path d="M14 4h6v6M4 14v6h6M20 4 13 11M4 20l7-7"/>`,
  focus: `<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="2.4"/>`,
  copy: `<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`,
  trash: `<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6"/>`,
  eye: `<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>`,
  eyeOff: `<path d="M3 3l18 18M10.6 5.2A11 11 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.8M6.6 6.7C3.6 8.8 2 12 2 12s3.5 7 10 7c1.8 0 3.3-.5 4.7-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>`,
  magnet: `<path d="M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3Z"/><path d="M6 7h4M14 7h4"/>`,
  grid: `<path d="M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18"/>`,
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M19.07 4.93l-1.41 1.42M6.34 17.66l-1.41 1.41"/>`,
  cloud: `<path d="M17.5 19H7a4 4 0 0 1-.5-7.97A6 6 0 0 1 17.9 9.6 3.5 3.5 0 0 1 17.5 19Z"/>`,
  rain: `<path d="M17 15H7a4 4 0 0 1-.4-7.98A6 6 0 0 1 18.2 8.6 3.5 3.5 0 0 1 17 15Z"/><path d="M8 18.5l-1 2M12 18.5l-1 2M16 18.5l-1 2"/>`,
  storm: `<path d="M17 15H7a4 4 0 0 1-.4-7.98A6 6 0 0 1 18.2 8.6 3.5 3.5 0 0 1 17 15Z"/><path d="m13 15-3 4.2h3L11.6 22"/>`,
  snow: `<path d="M17 14H7a4 4 0 0 1-.4-7.98A6 6 0 0 1 18.2 7.6 3.5 3.5 0 0 1 17 14Z"/><path d="M8 18v3M6.7 19.5h2.6M12 18v3M10.7 19.5h2.6M16 18v3M14.7 19.5h2.6"/>`,
  fog: `<path d="M4 9h16M6 13h12M3 17h15"/>`,
  close: `<path d="M6 6l12 12M18 6 6 18"/>`,
  download: `<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>`,
  folder: `<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>`,
  filePlus: `<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M12 13v6M9 16h6"/>`,
  help: `<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.8.6-1.5 1-1.5 2M12 17h.01"/>`,
  layers: `<path d="m12 3 9 5-9 5-9-5Z"/><path d="m3 13 9 5 9-5M3 17l9 5 9-5"/>`,
  check: `<path d="M4 12l5 5L20 6"/>`,
  warning: `<path d="M12 3 2.5 20h19Z"/><path d="M12 9v5M12 17h.01"/>`,
  home: `<path d="M3 11 12 3l9 8"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/>`,
  save: `<path d="M5 3h12l4 4v14H3V3Z"/><path d="M7 3v6h9V3M8 21v-7h8v7"/>`,
  gamepad: `<path d="M7.5 8h9A4.5 4.5 0 0 1 21 12.5v1.8a3.2 3.2 0 0 1-5.6 2.1L14 15h-4l-1.4 1.4A3.2 3.2 0 0 1 3 14.3v-1.8A4.5 4.5 0 0 1 7.5 8Z"/><path d="M8 11v3M6.5 12.5h3M15.5 11h.01M18 13h.01"/>`,
  users: `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13A4 4 0 0 1 16 11"/>`,
  user: `<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/>`,
} as const;

export type IconName = keyof typeof icons;

export function icon(name: IconName, size = 18): string {
  return svg(icons[name], size);
}

export function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((element) => {
    const name = element.dataset.icon as IconName;
    if (!(name in icons)) return;
    const size = Number(element.dataset.iconSize ?? 18);
    element.innerHTML = icon(name, size);
  });
}
