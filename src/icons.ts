/**
 * SF Symbols / Apple HIG 調の均一 1.5px stroke ベクター SVG アイコンセット
 * 絵文字を排除し、全 UI の視覚的統一感と精密さを高める
 */

function svg(body: string, size = 15, extraClass = ""): string {
  return `<svg class="yz-ico ${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export const icons = {
  // ブランドマーク: 凪（静かな水面と水平線）の精密グラデーション SVG エンブレム
  brandNagi: (size = 18) =>
    `<svg class="yz-ico yz-ico-brand" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="nagi-bg" x1="2" y1="2" x2="20" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="currentColor" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="currentColor" stop-opacity="0.07"/>
        </linearGradient>
        <linearGradient id="nagi-wave" x1="6" y1="14" x2="18" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="currentColor"/>
          <stop offset="100%" stop-color="#a8d1ff"/>
        </linearGradient>
      </defs>
      <rect x="2.25" y="2.25" width="19.5" height="19.5" rx="5.5" stroke="currentColor" stroke-width="1.45" stroke-opacity="0.72" fill="url(#nagi-bg)"/>
      <circle cx="12" cy="8.7" r="2.2" fill="url(#nagi-wave)"/>
      <path d="M5.6 14.3c2-1.2 4.2-1.2 6.4 0s4.4 1.2 6.4 0" stroke="url(#nagi-wave)" stroke-width="1.65" stroke-linecap="round"/>
      <path d="M7.6 17.6c1.4-.75 2.9-.75 4.4 0s3 .75 4.4 0" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" opacity="0.62"/>
    </svg>`,

  sidebar: (size = 15) =>
    svg(`<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>`, size),
  filePlus: (size = 15) =>
    svg(`<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M12 12v6"/><path d="M9 15h6"/>`, size),
  folderOpen: (size = 15) =>
    svg(`<path d="M3 7a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.6.8l1.2 1.4a2 2 0 0 0 1.6.8H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>`, size),
  folder: (size = 14) =>
    svg(`<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.38a1.5 1.5 0 0 1 1.18.58l1.12 1.42H19.5A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z"/>`, size),
  file: (size = 14) =>
    svg(`<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/>`, size),
  save: (size = 15) =>
    svg(`<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4Z"/><path d="M8 4v5h7V4"/><path d="M8 20v-6h8v6"/>`, size),
  history: (size = 15) =>
    svg(`<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>`, size),
  search: (size = 15) =>
    svg(`<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>`, size),
  replace: (size = 15) =>
    svg(`<path d="M14 4h6v6"/><path d="M20 4 13 11"/><path d="M10 20H4v-6"/><path d="M4 20l7-7"/>`, size),
  diff: (size = 15) =>
    svg(`<rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/><path d="M6.5 9v4"/><path d="M4.5 11h4"/><path d="M15.5 12h4"/>`, size),
  hex: (size = 15) =>
    svg(`<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M8.5 9.5h2v5h-2z"/><path d="M14 9.5h1.5v5"/><path d="M13.5 14.5h3"/>`, size),
  table: (size = 15) =>
    svg(`<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M9 4v16"/><path d="M15 4v16"/>`, size),
  eye: (size = 15) =>
    svg(`<path d="M2.2 12S5.8 5.5 12 5.5 21.8 12 21.8 12 18.2 18.5 12 18.5 2.2 12 2.2 12Z"/><circle cx="12" cy="12" r="2.8"/>`, size),
  radio: (size = 15) =>
    svg(`<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M5.6 5.6a9 9 0 0 0 0 12.8"/><path d="M18.4 5.6a9 9 0 0 1 0 12.8"/>`, size),
  wrap: (size = 15) =>
    svg(`<path d="M3 6h18"/><path d="M3 12h14a3 3 0 1 1 0 6h-4"/><path d="m15 15-3 3 3 3"/><path d="M3 18h6"/>`, size),
  pilcrow: (size = 15) =>
    svg(`<path d="M13 4v16"/><path d="M17 4v16"/><path d="M19 4H9.5a4.5 4.5 0 0 0 0 9H13"/>`, size),
  split: (size = 15) =>
    svg(`<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16"/>`, size),
  record: (size = 15) =>
    svg(`<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/>`, size),
  stop: (size = 15) =>
    svg(`<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>`, size),
  play: (size = 14) =>
    svg(`<polygon points="6,4 20,12 6,20" fill="currentColor"/>`, size),
  keyboard: (size = 15) =>
    svg(`<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M6 9.5h.01M10 9.5h.01M14 9.5h.01M18 9.5h.01M7 14.5h10"/>`, size),
  type: (size = 15) =>
    svg(`<path d="M4 6V4h16v2"/><path d="M12 4v16"/><path d="M9 20h6"/>`, size),
  command: (size = 14) =>
    svg(`<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3Z"/>`, size),
  outline: (size = 15) =>
    svg(`<path d="M4 6h16"/><path d="M8 12h12"/><path d="M8 18h12"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>`, size),
  bookmark: (size = 15) =>
    svg(`<path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4Z"/>`, size),
  bookmarkSolid: (size = 12) =>
    `<svg class="yz-ico yz-bookmark-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3.5A1.5 1.5 0 0 1 7.5 2h9A1.5 1.5 0 0 1 18 3.5V21.5l-6-4-6 4Z"/></svg>`,
  sliders: (size = 15) =>
    svg(`<path d="M4 7h10"/><path d="M18 7h2"/><circle cx="16" cy="7" r="2"/><path d="M4 17h4"/><path d="M12 17h8"/><circle cx="10" cy="17" r="2"/>`, size),
  more: (size = 15) =>
    svg(`<circle cx="6" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="18" cy="12" r="1.4" fill="currentColor"/>`, size),
  sun: (size = 15) =>
    svg(`<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>`, size),
  moon: (size = 15) =>
    svg(`<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a6.8 6.8 0 0 0 11 11Z"/>`, size),
  contrast: (size = 15) =>
    svg(`<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor"/>`, size),
  plus: (size = 14) =>
    svg(`<path d="M12 5v14"/><path d="M5 12h14"/>`, size),
  x: (size = 13) =>
    svg(`<path d="M6 6l12 12"/><path d="M18 6 6 18"/>`, size),
  arrowUp: (size = 13) =>
    svg(`<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>`, size),
  arrowDown: (size = 13) =>
    svg(`<path d="M12 5v14"/><path d="m6 13 6 6 6-6"/>`, size),
  chevronRight: (size = 13) =>
    svg(`<path d="m9 6 6 6-6 6"/>`, size),
  chevronDown: (size = 13) =>
    svg(`<path d="m6 9 6 6 6-6"/>`, size),
  goto: (size = 15) =>
    svg(`<path d="M4 7h10a5 5 0 0 1 0 10H9"/><path d="m12 14-3 3 3 3"/>`, size),
  zap: (size = 14) =>
    svg(`<path d="M13 2 4 14h7l-1 8 9-12h-7Z"/>`, size),
  filter: (size = 14) =>
    svg(`<path d="M4 5h16l-6 7v6l-4 2v-8Z"/>`, size),
  check: (size = 14) =>
    svg(`<path d="m5 12.5 4.5 4.5L19 7.5"/>`, size),
  pin: (size = 14) =>
    svg(`<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>`, size),
  settings: (size = 15) =>
    svg(`<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z"/>`, size),
  eraser: (size = 14) =>
    svg(`<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>`, size),
  stats: (size = 15) =>
    svg(`<path d="M4 19V9"/><path d="M10 19V5"/><path d="M16 19v-7"/><path d="M21 19H3"/>`, size),
  download: (size = 14) =>
    svg(`<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>`, size),
  upload: (size = 14) =>
    svg(`<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>`, size),
  winMinimize: (size = 14) =>
    svg(`<path d="M5 12h14"/>`, size),
  winMaximize: (size = 14) =>
    svg(`<rect x="5" y="5" width="14" height="14" rx="1.5"/>`, size),
  winRestore: (size = 14) =>
    svg(`<rect x="4.5" y="7.5" width="12" height="12" rx="1.2"/><path d="M8.5 7.5V5.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-2"/>`, size),
  winClose: (size = 14) =>
    svg(`<path d="M6 6l12 12"/><path d="M18 6 6 18"/>`, size),
  printer: (size = 15) =>
    svg(`<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7"/>`, size),
  fileCode: (size = 15) =>
    svg(`<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="m10 13-2 2 2 2"/><path d="m14 13 2 2-2 2"/>`, size),
  sparkles: (size = 15) =>
    svg(`<path d="m12 3-1.6 4.8L5.5 9.5l4.9 1.7L12 16l1.6-4.8 4.9-1.7-4.9-1.7Z"/><path d="M5 3v3"/><path d="M3.5 4.5h3"/><path d="M19 16v4"/><path d="M17 18h4"/>`, size),
};
