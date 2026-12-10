// Kind of dress: which tradition a garment belongs to, shown as the colour of the ring around its photo on the map,
// in the timeline bars, and by name in the hover card, the place list and the panel, so colour is never the only cue.
// The kinds are our own reading of each garment's description, in src/data/kinds.json.

import { useSyncExternalStore } from 'react'
import kindsData from '@/data/kinds.json'
import type { Garment } from '@/lib/data'

// Checked with a colour-blind validator for every pair, since any two rings can sit side by side on a map:
// worst CVD ΔE 10.4 (target 8), normal vision 20.9. No blue, so the rings never compete with the cobalt accent.
export const KINDS = [
  { id: 'traditional', label: 'Traditional clothes', hint: 'Worn by a village, region or people for generations', colour: '#eda100' },
  { id: 'fashion', label: 'Everyday & fashion', hint: 'What people wore day to day, or bought to be in style', colour: '#7c3aed' },
  { id: 'court', label: 'Royals & uniforms', hint: 'Worn by kings and queens, or a uniform that shows rank', colour: '#d55181' },
  { id: 'art', label: 'Art to wear', hint: 'Jewellery and objects made by artists', colour: '#008300' },
  { id: 'stage', label: 'Theatre & costume', hint: 'Made for the stage, parties or playing a role', colour: '#0891b2' },
]
export type Kind = (typeof KINDS)[number]

const byId = new Map(KINDS.map((k) => [k.id, k]))
const kindIds: Record<string, string> = kindsData

export const kindOf = (g: Garment): Kind | undefined => byId.get(kindIds[g.id])

/** The ring around a photo: one colour, or for a mix a conic gradient with a slice per kind, sized by its share. */
export function ringOf(garments: Garment[]) {
  const counts = KINDS.map((k) => garments.filter((g) => kindOf(g) === k).length)
  const used = counts.filter(Boolean).length
  if (!used) return null
  if (used === 1) return KINDS[counts.findIndex(Boolean)].colour
  let at = 0
  const stops: string[] = []
  KINDS.forEach((k, i) => {
    if (!counts[i]) return
    const end = at + (counts[i] / garments.length) * 360
    // A 2° white gap between slices, so a mix reads as a mix, not a blend.
    const from = at ? at + 2 : 0
    stops.push(`#fff ${at}deg ${from}deg`, `${k.colour} ${from}deg ${end}deg`)
    at = end
  })
  return `conic-gradient(${stops.join(',')})`
}

// The kind the legend highlights. A tiny shared store, so the legend, the map markers and the timeline bars agree
// without passing it through App.
let focus: string | null = null
const listeners = new Set<() => void>()
export const setFocus = (id: string | null) => {
  focus = id
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
export const useFocus = () => useSyncExternalStore(subscribe, () => focus)
