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
} as const
export type IconName = keyof typeof paths

export function Icon({ name, size = 13 }: { name: IconName; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.600} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}
