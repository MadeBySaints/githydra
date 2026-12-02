import { colorIndex, initials } from './avatarlogic'

export function Avatar({ name }: { name: string }) {
  return <span className={'avatar av-' + colorIndex(name)} title={name} aria-hidden="true">{initials(name)}</span>
}
