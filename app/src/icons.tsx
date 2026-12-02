/** Small line icons, drawn locally so they follow the text colour. */
const paths = {
  laptop: 'M3 4h10v6H3zM1.5 12h13',
  cloud: 'M4.5 12h7a2.5 2.5 0 0 0 .3-5 3.8 3.8 0 0 0-7.4-.6A2.8 2.8 0 0 0 4.500 12z',
  tag: 'M2.500 2.500h5l6 6-5 5-6-6zM5.200 5.200h.01',
  check: 'M3 8.500l3.200 3.200L13 4.500',
  branch: 'M5 3.500v9M11 3.500v2.500c0 2.500-6 2-6 4.500M5 3.500h.01M11 3.500h.01M5 12.500h.01',
  folder: 'M2 4h4l1.500 1.500H14V12.500H2z',
  chevron: 'M6 4l4 4-4 4',
  stash: 'M2.500 5.500h11v7h-11zM2.500 5.500l2-2.500h7l2 2.500M6 8.500h4',
  box: 'M8 2l5.500 3v6L8 14l-5.500-3V5zM2.500 5L8 8l5.500-3M8 8v6',
  pencil: 'M3 13l.6-2.900L10.500 3.200l2.300 2.300-6.900 6.900z',
  plus: 'M8 3.500v9M3.500 8h9',
  minus: 'M3.500 8h9',
  alert: 'M8 2.500l6 11H2zM8 6.500v3M8 11.500h.01',
  arrow: 'M3 8h10M9 4l4 4-4 4',
  undo: 'M6 3.500L3 6.500l3 3M3 6.500h6.500a3.500 3.500 0 0 1 0 7H7',
  redo: 'M10 3.500l3 3-3 3M13 6.500H6.500a3.500 3.500 0 0 0 0 7H9',
  fetch: 'M13 8a5 5 0 1 1-1.500-3.600M13 2.500v3h-3',
  pull: 'M8 2.500v8M4.500 7L8 10.500 11.500 7M3.500 13.500h9',
  push: 'M8 11V3M4.500 6.500L8 3l3.500 3.500M3.500 13.500h9',
  terminal: 'M2 3h12v10H2zM4.500 6l2 2-2 2M8.500 10.500h3',
  editor: 'M9 3h4v4M13 3L7.500 8.500M12 9.500V13H3V4h3.500',
  tools: 'M10.500 2.500a3 3 0 0 0-2.800 4L3 11.200 4.800 13l4.700-4.700a3 3 0 0 0 4-2.800l-2 1.5-2-2z',
  user: 'M8 8a2.800 2.800 0 1 0 0-5.600A2.800 2.800 0 0 0 8 8zM3 13.500c.5-2.700 2.400-4 5-4s4.500 1.300 5 4',
  bot: 'M3.500 6h9v7h-9zM8 6V3.500M8 3h.01M6 9h.01M10 9h.01M6.500 11h3',
  pr: 'M4.500 5.500v5M4.500 4h.01M4.500 12h.01M11.500 10.500V7a2.500 2.500 0 0 0-2.500-2.500H8M9.500 3L8 4.500 9.500 6M11.500 12h.01',
  list: 'M6 4h7.500M6 8h7.500M6 12h7.500M2.500 4h.01M2.500 8h.01M2.500 12h.01',
} as const
export type IconName = keyof typeof paths

export function Icon({ name, size = 13 }: { name: IconName; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.600} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}
