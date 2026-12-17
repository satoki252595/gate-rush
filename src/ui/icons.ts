// Inline SVG icon set (no emoji dependence, no external files). All strings are static markup.
// Colours follow GDD 13.1: navy outline #14234B, blue = mine, red = horde, gold = jackpot.

const N = '#14234B';
const svg = (vb: string, body: string, cls = ''): string =>
  `<svg class="gr-i${cls ? ' ' + cls : ''}" viewBox="${vb}" aria-hidden="true" focusable="false">${body}</svg>`;

const speakerBody = `<path d="M3.6 9.3h3.2l4.9-4.1v13.6l-4.9-4.1H3.6z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>`;

export const ICON = {
  speakerOn: svg('0 0 24 24', speakerBody +
    `<path d="M15.1 9.1a4.1 4.1 0 0 1 0 5.8M17.9 6.3a8 8 0 0 1 0 11.4" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>`),
  speakerMuted: svg('0 0 24 24', speakerBody +
    `<path d="M15.3 9.6l5 4.8M20.3 9.6l-5 4.8" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" opacity=".55"/>` +
    `<path d="M3.5 3.5l17 17" stroke="${N}" stroke-width="5.4" stroke-linecap="round"/>` +
    `<path d="M3.5 3.5l17 17" stroke="#FF6B5E" stroke-width="2.6" stroke-linecap="round"/>`),
  speakerOff: svg('0 0 24 24', `<g transform="translate(-1.5 1.5)">${speakerBody}</g>` +
    `<circle cx="17.6" cy="7.4" r="5.6" fill="#FFC93C" stroke="${N}" stroke-width="1.5"/>` +
    `<path d="M15.8 6.2a1.85 1.85 0 1 1 2.6 1.7c-.55.28-.8.62-.8 1.25v.25" fill="none" stroke="${N}" stroke-width="1.6" stroke-linecap="round"/>` +
    `<circle cx="17.6" cy="11" r=".95" fill="${N}"/>`),
  menu: svg('0 0 24 24', `<g fill="currentColor"><rect x="4" y="5.2" width="16" height="3.1" rx="1.55"/><rect x="4" y="10.45" width="16" height="3.1" rx="1.55"/><rect x="4" y="15.7" width="16" height="3.1" rx="1.55"/></g>`),
  heart: svg('0 0 24 24', `<path d="M12 20.6s-7.6-4.5-9.4-9.3C1.2 7.6 3.5 4.3 7 4.3c2 0 3.6 1.1 5 2.9 1.4-1.8 3-2.9 5-2.9 3.5 0 5.8 3.3 4.4 7-1.8 4.8-9.4 9.3-9.4 9.3z"/>`),
  star: svg('0 0 24 24', `<path d="M12 2.4l2.95 6.05 6.65.85-4.85 4.6 1.25 6.6L12 17.3l-6 3.2 1.25-6.6L2.4 9.3l6.65-.85z" stroke-linejoin="round"/>`),
  /** M3 tempo glyph: bold red double chevron pointing down ("rushing") */
  rush: svg('0 0 24 24', `<path d="M4.5 3.5l7.5 7 7.5-7M4.5 11.5l7.5 7 7.5-7" fill="none" stroke="#fff" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 3.5l7.5 7 7.5-7M4.5 11.5l7.5 7 7.5-7" fill="none" stroke="#E5352B" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/>`),
  chevron1: svg('0 0 24 24', `<path d="M5 8.5l7 7 7-7" fill="none" stroke="${N}" stroke-width="6.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 8.5l7 7 7-7" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`),
  chevron2: svg('0 0 24 24', `<path d="M5 5l7 6.2L19 5M5 12.6l7 6.2 7-6.2" fill="none" stroke="${N}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 5l7 6.2L19 5M5 12.6l7 6.2 7-6.2" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`),
  skull: svg('0 0 24 24', `<path d="M12 2.6c-4.9 0-8.5 3.4-8.5 7.9 0 2.6 1.2 4.7 3.1 6v2.5c0 .9.7 1.6 1.6 1.6h7.6c.9 0 1.6-.7 1.6-1.6v-2.5c1.9-1.3 3.1-3.4 3.1-6 0-4.5-3.6-7.9-8.5-7.9z" fill="#fff" stroke="${N}" stroke-width="1.9" stroke-linejoin="round"/>` +
    `<circle cx="8.7" cy="11" r="2.4" fill="${N}"/><circle cx="15.3" cy="11" r="2.4" fill="${N}"/><path d="M12 13.7l-1.4 2.3h2.8z" fill="${N}"/>` +
    `<path d="M9.7 18.2v2.3M12 18.2v2.3M14.3 18.2v2.3" stroke="${N}" stroke-width="1.4" stroke-linecap="round"/>`),
  check: svg('0 0 24 24', `<path d="M5 12.6l4.6 4.6L19.4 7.2" fill="none" stroke="${N}" stroke-width="6.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12.6l4.6 4.6L19.4 7.2" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`),
  lock: svg('0 0 24 24', `<path d="M7.6 10.5V8.2a4.4 4.4 0 0 1 8.8 0v2.3" fill="none" stroke="${N}" stroke-width="5"/><path d="M7.6 10.5V8.2a4.4 4.4 0 0 1 8.8 0v2.3" fill="none" stroke="#DDE6F2" stroke-width="2.4"/>` +
    `<rect x="4.8" y="10.2" width="14.4" height="10.6" rx="2.8" fill="#FFC93C" stroke="${N}" stroke-width="1.8"/><circle cx="12" cy="15" r="1.7" fill="${N}"/><path d="M12 15.5v2.4" stroke="${N}" stroke-width="1.6" stroke-linecap="round"/>`),
  shovel: svg('0 0 24 24', `<path d="M16.6 3.4l4 4" stroke="${N}" stroke-width="4.6" stroke-linecap="round"/><path d="M16.6 3.4l4 4" stroke="#8A5A2B" stroke-width="2.4" stroke-linecap="round"/>` +
    `<path d="M18.6 5.4L11 13" stroke="${N}" stroke-width="4.4" stroke-linecap="round"/><path d="M18.6 5.4L11 13" stroke="#C98A4B" stroke-width="2.2" stroke-linecap="round"/>` +
    `<path d="M12.6 11.4l-6.4 1.3c-1 .2-1.7 1.1-1.7 2.1v3.1c0 1.2 1 2.2 2.2 2.2h3.1c1 0 1.9-.7 2.1-1.7l1.3-6.4z" fill="#C7D6EA" stroke="${N}" stroke-width="1.7" stroke-linejoin="round"/>`),
  arrowDown: svg('0 0 24 24', `<path d="M12 3.5v13M5.5 11.5l6.5 6.5 6.5-6.5" fill="none" stroke="${N}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 3.5v13M5.5 11.5l6.5 6.5 6.5-6.5" fill="none" stroke="#FFC93C" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`),
  hand: svg('0 0 64 64', `<path d="M25.5 9a5.2 5.2 0 0 1 10.4 0v18.6l2-.5a5 5 0 0 1 6.1 3.1 5 5 0 0 1 6.6 3.2 5 5 0 0 1 6.4 4.6V46c0 8.3-6.4 15-14.6 15h-6.8c-5.2 0-8.9-2.4-11.6-6.6L13.7 39a4.7 4.7 0 0 1 7-6.2l4.8 4.8z" fill="#fff" stroke="${N}" stroke-width="3.2" stroke-linejoin="round"/>` +
    `<path d="M36 27.6V37M44 30.5V38M50.6 33.6V39" stroke="${N}" stroke-width="2.4" stroke-linecap="round" opacity=".45"/><ellipse cx="30.7" cy="8.3" rx="2.6" ry="2" fill="#E3ECF8"/>`),
  horn: svg('0 0 24 24', `<path d="M2.8 14.9c5.4.5 9.8-1.6 12.8-5.9l2.1-3.1 3.5 2.3-1.5 3.4c-2.6 5.7-8.6 9-16.9 7.7z" fill="#FFE0A0" stroke="${N}" stroke-width="1.7" stroke-linejoin="round"/>` +
    `<path d="M17.7 5.9l3.5 2.3" stroke="${N}" stroke-width="3.2" stroke-linecap="round"/><path d="M7 15.6l1.2 3.2M11 14.4l1.4 3" stroke="#C98A4B" stroke-width="1.4" stroke-linecap="round"/>`),
  angry: svg('0 0 24 24', `<path d="M6 6.5L4.6 2.2l4 2.5M18 6.5l1.4-4.3-4 2.5" fill="#FFE0A0" stroke="#4A0F14" stroke-width="1.3" stroke-linejoin="round"/>` +
    `<circle cx="12" cy="13" r="8.6" fill="#E5352B" stroke="#4A0F14" stroke-width="1.7"/>` +
    `<path d="M6.8 9.8l3.6 1.8M17.2 9.8l-3.6 1.8" stroke="#4A0F14" stroke-width="2" stroke-linecap="round"/>` +
    `<circle cx="9.2" cy="13.4" r="1.5" fill="#fff"/><circle cx="14.8" cy="13.4" r="1.5" fill="#fff"/><path d="M9 17.8c1.8-1.2 4.2-1.2 6 0" fill="none" stroke="#4A0F14" stroke-width="1.6" stroke-linecap="round"/>`),
  regen: svg('0 0 24 24', `<circle cx="12" cy="12" r="9.6" fill="#46C46A" stroke="${N}" stroke-width="1.8"/><path d="M12 7v10M7 12h10" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>`),
  share: svg('0 0 24 24', `<path d="M12 14V3.6M7.6 7.8L12 3.4l4.4 4.4M5.4 11.2v7.2c0 1.2 1 2.2 2.2 2.2h8.8c1.2 0 2.2-1 2.2-2.2v-7.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`),
  retry: svg('0 0 24 24', `<path d="M19 12.4a7 7 0 1 1-2.2-5.1" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/><path d="M19.6 3.6v5h-5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`),
  grid: svg('0 0 24 24', `<g fill="currentColor"><rect x="3.6" y="3.6" width="7.4" height="7.4" rx="2"/><rect x="13" y="3.6" width="7.4" height="7.4" rx="2"/><rect x="3.6" y="13" width="7.4" height="7.4" rx="2"/><rect x="13" y="13" width="7.4" height="7.4" rx="2"/></g>`),
  back: svg('0 0 24 24', `<path d="M14.5 5.5L8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`),
  play: svg('0 0 24 24', `<path d="M8.2 5.2v13.6L19 12z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`),
  flame: svg('0 0 24 24', `<path d="M12 2.4c1 3.6 5.7 5.6 5.7 11.2a5.7 5.7 0 0 1-11.4 0c0-2.7 1.3-4.3 2.7-5.6.2 1.7.9 2.7 2 3.2-.6-3.5.3-6.5 1-8.8z" fill="#FF8A2B" stroke="${N}" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 13c1.2 1.2 2.4 2.4 2.4 4.1a2.4 2.4 0 0 1-4.8 0c0-1.6 1.2-2.8 2.4-4.1z" fill="#FFE066"/>`),
  calendar: svg('0 0 24 24', `<rect x="3" y="4.6" width="18" height="16.4" rx="3.4" fill="#fff" stroke="${N}" stroke-width="1.8"/><path d="M3 9.6V8a3.4 3.4 0 0 1 3.4-3.4h11.2A3.4 3.4 0 0 1 21 8v1.6z" fill="#E5352B" stroke="${N}" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 2.8v3.6M16 2.8v3.6" stroke="${N}" stroke-width="2" stroke-linecap="round"/>`),
  snowflake: svg('0 0 24 24', `<g stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"><path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5"/><path d="M9.6 3.9L12 6.3l2.4-2.4M9.6 20.1L12 17.7l2.4 2.4M3.2 10.3l3.3.9-.9 3.3M20.8 13.7l-3.3-.9.9-3.3M5.6 9.5l.9 3.3M18.4 14.5l-.9-3.3"/></g>`),
  redHead: svg('0 0 24 24', `<path d="M6.3 7.4L5 2.7l4.1 2.7M17.7 7.4L19 2.7l-4.1 2.7" fill="#FFE0A0" stroke="#4A0F14" stroke-width="1.3" stroke-linejoin="round"/>` +
    `<circle cx="12" cy="13.2" r="8.6" fill="#E5352B" stroke="#4A0F14" stroke-width="1.7"/>` +
    `<path d="M7.3 10.6l3.1 1.5M16.7 10.6l-3.1 1.5" stroke="#4A0F14" stroke-width="1.9" stroke-linecap="round"/>` +
    `<circle cx="9.3" cy="13.8" r="1.6" fill="#fff"/><circle cx="14.7" cy="13.8" r="1.6" fill="#fff"/><circle cx="9.6" cy="14" r=".75" fill="${N}"/><circle cx="14.4" cy="14" r=".75" fill="${N}"/>` +
    `<path d="M9.8 17.6l1.1-.8 1.1.8 1.1-.8 1.1.8" fill="none" stroke="#4A0F14" stroke-width="1.2" stroke-linejoin="round"/>`),
  snowBlock: svg('0 0 24 24', `<path d="M3.5 19.5v-8c0-3.6 2.6-6.5 5.5-6.5 1.2-1.2 2.4-1.6 3.6-1.4 1.4-.6 3.6-.2 4.8 1.3 2.4.6 3.1 3 3.1 5.6v9z" fill="#F4FAFF" stroke="${N}" stroke-width="1.7" stroke-linejoin="round"/><path d="M6.6 14.5h4.4M13 11.5h4.4M9 17.4h5" stroke="#BBD2EE" stroke-width="1.6" stroke-linecap="round"/>`),
  /** wide jackpot gate (260x110): two posts flanking the star row, a beam with a plate on top, snow cap */
  gateArch: svg('0 0 260 110', `<path d="M10 110V26h30v84zM220 110V26h30v84z" fill="#FFC93C" stroke="#7A5200" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="M16 40v66M234 40v66" stroke="#FFF1B0" stroke-width="5" stroke-linecap="round" opacity=".7"/>` +
    `<rect x="2" y="5" width="256" height="34" rx="13" fill="#FFC93C" stroke="#7A5200" stroke-width="3"/>` +
    `<rect x="70" y="10" width="120" height="24" rx="8" fill="#7A5200" opacity=".55"/>` +
    `<path d="M4 15c6-10 40-14 126-14s120 4 126 14c-10-4-24-4-34 1-12-5-28-5-40 0-12-5-28-5-40 0-12-5-28-5-40 0-12-5-28-5-40 0-10-5-24-5-36 0-8-5-16-5-22-1z" fill="#fff" opacity=".95"/>`),
} as const;

/** Snowpack pick icons (48x48 viewBox). */
export const PICK_ICON: Record<'rapid' | 'thick' | 'frost', string> = {
  rapid: svg('0 0 48 48', `<g transform="rotate(-35 24 24)"><rect x="17" y="8" width="14" height="28" rx="6" fill="#2F7DFF" stroke="${N}" stroke-width="2.6"/><rect x="15" y="6" width="18" height="7" rx="3.5" fill="#1B3E9E" stroke="${N}" stroke-width="2.4"/><rect x="20" y="16" width="3" height="16" rx="1.5" fill="#8FC1FF"/></g>` +
    `<circle cx="36" cy="10" r="4.6" fill="#fff" stroke="${N}" stroke-width="2"/><circle cx="42" cy="20" r="3.6" fill="#fff" stroke="${N}" stroke-width="1.8"/><circle cx="28" cy="5" r="2.8" fill="#fff" stroke="${N}" stroke-width="1.6"/>` +
    `<path d="M7 40h12M4 34h8" stroke="#8FC1FF" stroke-width="3" stroke-linecap="round"/>`),
  thick: svg('0 0 48 48', `<path d="M22 41s-14-8.3-17.4-17.2C2 17 6.3 10.8 12.8 10.8c3.7 0 6.6 2 9.2 5.4 2.6-3.4 5.5-5.4 9.2-5.4 6.5 0 10.8 6.2 8.2 13C36 32.7 22 41 22 41z" fill="#FF4F8B" stroke="${N}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<ellipse cx="13.5" cy="18" rx="3.4" ry="2.4" fill="#fff" opacity=".7" transform="rotate(-30 13.5 18)"/>` +
    `<circle cx="37" cy="35" r="9" fill="#46C46A" stroke="${N}" stroke-width="2.4"/><path d="M33 35h8M37 31v8" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`),
  frost: svg('0 0 48 48', `<circle cx="24" cy="24" r="18" fill="#E6FBFF" stroke="${N}" stroke-width="2.6"/>` +
    `<path d="M24 6a18 18 0 0 1 17.1 12.4" fill="none" stroke="#FFC93C" stroke-width="6" stroke-linecap="round"/>` +
    `<g stroke="#2F9BD8" stroke-width="2.6" stroke-linecap="round"><path d="M24 14v20M15.3 19l17.4 10M15.3 29l17.4-10"/></g><circle cx="24" cy="24" r="3" fill="#fff" stroke="#2F9BD8" stroke-width="2"/>`),
};

/** Hat icons (32x32 viewBox); index -1 = none. */
export function hatIcon(i: number): string {
  switch (i) {
    case 0: return svg('0 0 32 32', `<path d="M5.5 25.5C5.5 13 14 5 27.5 5c0 13.5-7.5 21.5-20 21.5z" fill="#6CCB5F" stroke="${N}" stroke-width="2" stroke-linejoin="round"/><path d="M8 24.5c4.5-6 9.5-11.5 16-16" fill="none" stroke="#2F7A35" stroke-width="2" stroke-linecap="round"/><path d="M14 18.5l-1-5M18 14.5l4 .8" stroke="#2F7A35" stroke-width="1.6" stroke-linecap="round"/>`);
    case 1: return svg('0 0 32 32', `<path d="M16 6.5V3" stroke="#2F7A35" stroke-width="2.6" stroke-linecap="round"/><ellipse cx="16" cy="18" rx="8.6" ry="11" fill="#B0703E" stroke="${N}" stroke-width="2"/>` +
      `<path d="M8.6 13c4.4 2.2 10.4 2.2 14.8 0M7.6 18.2c4.8 2.4 12 2.4 16.8 0M8.8 23.2c4.2 2.2 10.2 2.2 14.4 0" fill="none" stroke="#6E4222" stroke-width="1.8"/><path d="M12 9.5l1 21M20 9.5l-1 21" stroke="#6E4222" stroke-width="1.4" opacity=".6"/>`);
    case 2: return svg('0 0 32 32', `<path d="M4 25l2-15 6.2 6.2L16 5.5l3.8 10.7L26 10l2 15z" fill="#CFF6FF" stroke="${N}" stroke-width="2" stroke-linejoin="round"/><rect x="3.6" y="23.4" width="24.8" height="5" rx="2" fill="#7FDBF2" stroke="${N}" stroke-width="1.8"/>` +
      `<circle cx="16" cy="19" r="2.3" fill="#3EE6D8" stroke="${N}" stroke-width="1.2"/><circle cx="9" cy="21" r="1.4" fill="#fff"/><circle cx="23" cy="21" r="1.4" fill="#fff"/>`);
    case 3: return svg('0 0 32 32', `<path d="M14 17l-5.5 11.5 4-1.2 2.3 2.7L16.5 17zM18 17l5.5 11.5-4-1.2-2.3 2.7L15.5 17z" fill="#B48CFF" stroke="${N}" stroke-width="1.8" stroke-linejoin="round"/>` +
      `<path d="M16 16C10.5 7.5 3 8 3 13.5S10.5 20 16 16z" fill="#5CFFB0" stroke="${N}" stroke-width="2" stroke-linejoin="round"/><path d="M16 16c5.5-8.5 13-8 13-2.5S21.5 20 16 16z" fill="#7A8CFF" stroke="${N}" stroke-width="2" stroke-linejoin="round"/>` +
      `<circle cx="16" cy="16" r="3.4" fill="#E8FFF6" stroke="${N}" stroke-width="1.8"/>`);
    case 4: return svg('0 0 32 32', `<path d="M16 2.5c2.2 3.2 5.4 4.4 5.4 8.2a5.4 5.4 0 0 1-10.8 0c0-2 1-3 2.2-3.9.2 1.3.8 2 1.5 2.3C14 6.4 15 4.6 16 2.5z" fill="#FFD84A" stroke="${N}" stroke-width="1.7" stroke-linejoin="round"/>` +
      `<path d="M4.5 23.5c0-7.4 5.1-12.4 11.5-12.4s11.5 5 11.5 12.4z" fill="#FF7A2B" stroke="${N}" stroke-width="2" stroke-linejoin="round"/><rect x="3.4" y="22.4" width="25.2" height="5.6" rx="2.2" fill="#C2441A" stroke="${N}" stroke-width="1.8"/>` +
      `<path d="M10 17c1.4-2.4 3.6-3.6 6-3.6" fill="none" stroke="#FFC08A" stroke-width="2" stroke-linecap="round"/>`);
    default: return svg('0 0 32 32', `<circle cx="16" cy="16" r="10.5" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M8.6 23.4L23.4 8.6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>`);
  }
}

/** Stage thumbnail silhouettes (160x96), drawn over a CSS sky gradient in the stage palette (GDD 13.2). */
export function stageThumb(id: number): string {
  const floor = (a: string, b: string) =>
    `<path d="M0 80c30-6 60-7 80-6s55 2 80 6v16H0z" fill="${a}"/><path d="M0 88h160v8H0z" fill="${b}" opacity=".9"/>`;
  let art = '';
  switch (id) {
    case 1:
      art = `<circle cx="134" cy="20" r="11" fill="#FFE066"/><circle cx="134" cy="20" r="16" fill="#FFE066" opacity=".3"/>` +
        `<g fill="#fff"><ellipse cx="34" cy="22" rx="15" ry="6.5"/><ellipse cx="45" cy="17.5" rx="9.5" ry="7"/><ellipse cx="96" cy="31" rx="11" ry="4.5"/><ellipse cx="103" cy="28" rx="6" ry="4.5"/></g>` +
        `<path d="M0 64c26-18 50-18 76-6s54 8 84-6v44H0z" fill="#A8D98C"/><path d="M0 72c34-12 66-10 96-2s44 4 64-2v28H0z" fill="#D8EBC8"/>` +
        `<g fill="#fff"><ellipse cx="40" cy="68" rx="6" ry="4"/><ellipse cx="118" cy="66" rx="5" ry="3.4"/><ellipse cx="70" cy="62" rx="4" ry="2.8"/></g>` +
        floor('#F3FAFF', '#D8EBC8');
      break;
    case 2:
      art = `<circle cx="34" cy="44" r="14" fill="#FFE2A8" opacity=".9"/>` +
        `<g fill="#B8627A" opacity=".75"><path d="M10 74l12-34 12 34zM40 74l10-28 10 28zM96 74l13-38 13 38zM128 74l11-30 11 30z"/></g>` +
        `<g fill="#3B3352"><path d="M-4 84l16-46 16 46zM24 84l13-36 13 36zM62 84l15-42 15 42zM104 84l14-38 14 38zM136 84l16-46 16 46z"/></g>` +
        `<g fill="#FF8A2B"><circle cx="52" cy="70" r="2.4"/><circle cx="96" cy="66" r="2.4"/><circle cx="128" cy="72" r="2.4"/></g>` +
        `<g fill="#FFD27A" opacity=".5"><circle cx="52" cy="70" r="5"/><circle cx="96" cy="66" r="5"/><circle cx="128" cy="72" r="5"/></g>` +
        floor('#E8EEF8', '#CFD9E8');
      break;
    case 3:
      art = `<g fill="#3EE6D8" opacity=".35"><path d="M8 0l8 30 8-30zM44 0l6 22 6-22zM104 0l9 34 9-34zM138 0l7 26 7-26z"/></g>` +
        `<g fill="#7FF2E8" stroke="#0F2A44" stroke-width="1.5" stroke-linejoin="round"><path d="M14 82l6-34 8 34zM26 82l5-22 6 22zM112 82l8-42 9 42zM128 82l5-26 6 26zM70 82l4-16 5 16z"/></g>` +
        `<g fill="#fff" opacity=".8"><path d="M18 52l2-4 1 4zM116 46l2-4 1 4z"/></g>` +
        floor('#D6F2F5', '#B5E3EA');
      break;
    case 4:
      art = `<g fill="#fff"><circle cx="20" cy="12" r="1.3"/><circle cx="58" cy="8" r="1"/><circle cx="92" cy="16" r="1.4"/><circle cx="140" cy="10" r="1.1"/><circle cx="120" cy="34" r=".9"/><circle cx="36" cy="36" r="1"/></g>` +
        `<path d="M-6 40C24 16 50 44 80 26s54-6 86-20" fill="none" stroke="#5CFFB0" stroke-width="10" stroke-linecap="round" opacity=".75"/>` +
        `<path d="M-6 52C30 30 56 56 86 38s50-10 80-24" fill="none" stroke="#7A8CFF" stroke-width="8" stroke-linecap="round" opacity=".7"/>` +
        `<path d="M0 70c40-8 70-6 100-2s40 2 60 0v26H0z" fill="#3A4F9A"/>` +
        floor('#CFE0FF', '#B3C8F0') +
        `<path d="M20 92h120" stroke="#8FA3C8" stroke-width="3" stroke-linecap="round"/>`;
      break;
    default:
      art = `<path d="M0 64c40-16 120-16 160 0v32H0z" fill="#FF5A1F" opacity=".55"/>` +
        `<path d="M0 74V44h10v-8h10v8h12V30h8v-6h8v6h8v14h14v-8h10v8h14V26h8v-6h8v6h8v18h12v-8h10v8h12v30z" fill="#3A0E0E"/>` +
        `<g fill="#FF8A50"><rect x="38" y="36" width="4" height="6" rx="1"/><rect x="104" y="32" width="4" height="6" rx="1"/></g>` +
        `<g fill="#FFB070"><circle cx="24" cy="20" r="1.4"/><circle cx="70" cy="12" r="1.1"/><circle cx="130" cy="16" r="1.5"/><circle cx="88" cy="24" r="1"/></g>` +
        floor('#D9C7C0', '#BFA9A3');
  }
  return `<svg class="gr-thumb-svg" viewBox="0 0 160 96" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${art}</svg>`;
}
