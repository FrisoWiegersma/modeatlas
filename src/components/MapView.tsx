import * as maplibregl from 'maplibre-gl'
import maplibreWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import NumberFlow from '@number-flow/react'
import { Info, Maximize, Minus, Plus, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import Map, { AttributionControl, Marker, Popup, useMap, type MapRef } from 'react-map-gl/maplibre'
import { GarmentImage } from '@/components/GarmentImage'
import { clusterByPixels, countryName, coverOf, dotRadius, flag, inPeriod, mercator, type Garment, type Period, type Place } from '@/lib/data'
import garments from '@/data/garments.json'
import { cn, isDesktop, PANEL_SPACE } from '@/lib/utils'

// This module is loaded lazily (MapLibre is ~1 MB), so the header and timeline paint first.
// MapLibre looks for its worker next to its own module, which breaks once Vite bundles it. Point it at the file.
maplibregl.setWorkerUrl(maplibreWorker)

const TIMELINE_SPACE = 230
const HEADER_SPACE = 80

const ease = (t: number) => 1 - Math.pow(1 - t, 3)

// OpenFreeMap: open-source vector tiles from OpenStreetMap data. No API key, no usage limits. Its TileJSON carries the attribution.
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty'
// Quieter base map: shop and transport icons go, roads and rails fade, so the garment photos carry the map.
// Country names go too: a garment known only by its country sits on the country's centre, right on its name, and the
// marker's tooltip and card name it anyway.
const HIDDEN = /^(poi|airport|aeroway|label_country)/
const ROAD = /^(road|highway|bridge|tunnel|railway)/

type Bounds = [number, number, number, number]
const boundsOf = (ps: { lng: number; lat: number }[]): Bounds => {
  const lngs = ps.map((p) => p.lng)
  const lats = ps.map((p) => p.lat)
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]
}
const fitPadding = () => ({ top: HEADER_SPACE + 60, left: 60, right: 60, bottom: TIMELINE_SPACE })
// Scales with the screen: on a phone, desktop padding is wider than the map and MapLibre refuses to fit.
// Every garment's place, filtered or not: the first fit and "Show all places" use it. Filters never move the camera, and
// with filters set before this lazy chunk arrived, the filtered set could be narrow or empty (empty bounds crash MapLibre).
const ALL_BOUNDS = boundsOf(garments)

const groupPadding = () => {
  const x = Math.min(140, window.innerWidth * 0.18)
  return { top: Math.min(180, window.innerHeight * 0.2), bottom: Math.min(TIMELINE_SPACE + 40, window.innerHeight * 0.35), left: x, right: x }
}

type Props = {
  places: Place[]
  period: Period
  selectedPlace: string | null
  onSelectPlace: (name: string) => void
  onClosePlace: () => void
  selectedGarment: Garment | null
  onSelectGarment: (id: string) => void
  mapRef: RefObject<MapRef | null>
}

export default function MapView({ places, period, selectedPlace, onSelectPlace, onClosePlace, selectedGarment, onSelectGarment, mapRef }: Props) {
  // Without this a blocked style request or switched-off WebGL left a silent grey map. Now it says why, and can retry.
  const [mapError, setMapError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const loaded = useRef(false)
  const place = places.find((p) => p.name === selectedPlace)
  // Read per render: a resize across the breakpoint switches at the next render, which is good enough for a popup.
  const desktop = isDesktop()

  return (
    <div className="absolute inset-0 bg-[#F4F4F5]">
      <Map
        key={attempt} // a retry builds a new map: a map that lost WebGL never recovers on its own
        ref={mapRef}
        mapLib={maplibregl}
        mapStyle={STYLE_URL}
        initialViewState={{ bounds: ALL_BOUNDS, fitBoundsOptions: { padding: fitPadding() } }}
        style={{ position: 'absolute', inset: 0 }}
        minZoom={0.5}
        maxZoom={15}
        dragRotate={false}
        pitchWithRotate={false}
        touchPitch={false}
        attributionControl={false}
        onError={(e) => {
          console.error('[ModeAtlas] map error', e.error)
          // WebGL problems and a style that never arrived stop the map for good; later tile hiccups don't.
          if (/webgl/i.test(e.error?.message ?? '')) setMapError('Your browser has 3D graphics (WebGL) switched off, and the map needs it. Turning on hardware acceleration in the browser settings usually fixes this.')
          else if (!loaded.current) setMapError("The map couldn't reach its map service. Check the connection, or whether a blocker stops openfreemap.org.")
        }}
        onLoad={(e) => {
          loaded.current = true
          setMapError(null)
          e.target.touchZoomRotate.disableRotation()
          e.target.keyboard.disableRotation()
          for (const l of e.target.getStyle().layers) {
            if (HIDDEN.test(l.id)) e.target.setLayoutProperty(l.id, 'visibility', 'none')
            else if (l.type === 'line' && ROAD.test(l.id)) e.target.setPaintProperty(l.id, 'line-opacity', 0.35)
          }
        }}
        onClick={onClosePlace}
      >
        <AttributionControl position="bottom-right" compact={false} customAttribution='Garments: <a href="https://www.modemuze.nl" target="_blank" rel="noreferrer">Modemuze</a>' />
        <Dots places={places} period={period} selectedPlace={selectedPlace} selectedGarment={selectedGarment} onSelectPlace={onSelectPlace} onSelectGarment={onSelectGarment} onClosePlace={onClosePlace} />
        <KeepInView garment={selectedGarment} />
        {place && desktop && (
          <Popup
            key={place.name}
            longitude={place.lng}
            latitude={place.lat}
            anchor="bottom"
            offset={dotRadius(place.inPeriod) + 8}
            closeButton={false}
            closeOnClick={false}
            closeOnMove={false}
            focusAfterOpen={false}
            maxWidth="none"
            className="fm-popup"
          >
            <PlaceList place={place} period={period} selectedId={selectedGarment?.id} onSelect={onSelectGarment} onClose={onClosePlace} />
            <PopupInView panelOpen={!!selectedGarment} />
          </Popup>
        )}
      </Map>
      {mapError && (
        <div role="alert" className="absolute top-1/3 left-1/2 z-[1000] w-[min(360px,calc(100%-2rem))] -translate-x-1/2 rounded-[18px] bg-white/90 px-6 py-5 text-center shadow-float ring-1 ring-black/5 backdrop-blur-md">
          <p className="font-heading text-xl text-foreground">The map didn't load</p>
          <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{mapError}</p>
          <p className="mt-2 text-sm text-muted-foreground">Grid and Timeline still work.</p>
          <button
            type="button"
            onClick={() => {
              setMapError(null)
              setAttempt((n) => n + 1)
            }}
            className="mt-4 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-white transition-[scale,background-color] hover:bg-zinc-800 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            Try again
          </button>
        </div>
      )}
      {/* On a phone a popup over the dot leaves no room; the place slides up from the bottom instead. */}
      <AnimatePresence>
        {place && !desktop && (
          <motion.div
            key={place.name}
            role="dialog"
            aria-label={place.name}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
            className="fixed inset-x-0 bottom-0 z-[1001] rounded-t-[22px] bg-white pb-[env(safe-area-inset-bottom)] shadow-float ring-1 ring-black/5"
          >
            <PlaceList place={place} period={period} selectedId={selectedGarment?.id} onSelect={onSelectGarment} onClose={onClosePlace} />
          </motion.div>
        )}
      </AnimatePresence>
      <ZoomControls mapRef={mapRef} places={places} />
    </div>
  )
}

/** Dots, grouped when they would overlap. Groups are recomputed per half zoom level, so they split while you zoom. */
function Dots({ places, period, selectedPlace, selectedGarment, onSelectPlace, onSelectGarment, onClosePlace }: Pick<Props, 'places' | 'period' | 'selectedPlace' | 'selectedGarment' | 'onSelectPlace' | 'onSelectGarment' | 'onClosePlace'>) {
  const { current: map } = useMap()
  const [zoomStep, setZoomStep] = useState(() => Math.floor((map?.getZoom() ?? 2) * 2) / 2)

  useEffect(() => {
    if (!map) return
    const onZoom = () => setZoomStep(Math.floor(map.getZoom() * 2) / 2)
    map.on('zoom', onZoom)
    return () => {
      map.off('zoom', onZoom)
    }
  }, [map])

  // The grouping depends on where places are and how many garments each holds, never on the period. So the slider and
  // Play (25 changes a second) don't regroup; the groups are only refilled with the current places for their counts.
  const layout = places.map((p) => `${p.name}:${p.garments.length}`).join('|')
  const named = useMemo(
    // West to east, so Tab walks the map the way it reads and the intro sweeps across it.
    () =>
      clusterByPixels(places.map((place) => ({ place, count: place.garments.length, ...mercator(place.lng, place.lat, zoomStep) })))
        .sort((a, b) => a[0].place.lng - b[0].place.lng)
        .map((g) => g.map((m) => m.place.name)),
    [layout, zoomStep], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const byName = new globalThis.Map(places.map((p) => [p.name, p]))
  const groups = named.map((g) => g.map((name) => byName.get(name)!))

  // Where each place was drawn in the previous grouping, so a dot that splits off a group flies out from the old group dot.
  // Kept in state and updated during render (React's "previous props" pattern), so new dots see it on their first render.
  const [prev, setPrev] = useState({ named, groups, anchors: new globalThis.Map<string, [number, number]>(), first: true })
  if (prev.named !== named) setPrev({ named, groups, anchors: anchorsOf(prev.groups), first: false })

  return groups.map((members, i) => {
    const anchor = members[0]
    const from = prev.anchors.get(anchor.name)
    return (
      <Dot
        key={members.map((p) => p.name).join('|')}
        members={members}
        period={period}
        intro={prev.first ? 0.2 + Math.min(i, 14) * 0.045 : null}
        splitFrom={from && (from[0] !== anchor.lng || from[1] !== anchor.lat) ? from : undefined}
        selected={members.some((p) => p.name === selectedPlace || p.garments.some((g) => g.id === selectedGarment?.id))}
        onPeek={() => onSelectPlace(anchor.name)}
        onActivate={() => {
          // A place with one garment has nothing to choose from, so its marker opens the garment itself.
          if (members.length === 1 && anchor.garments.length === 1) {
            onClosePlace()
            return onSelectGarment(anchor.garments[0].id)
          }
          if (members.length === 1) return onSelectPlace(anchor.name)
          map?.fitBounds(boundsOf(members), { padding: groupPadding(), maxZoom: 11, duration: 1100, easing: ease, essential: true })
        }}
      />
    )
  })
}

const anchorsOf = (groups: Place[][]) => new globalThis.Map(groups.flatMap((g) => g.map((p) => [p.name, [g[0].lng, g[0].lat] as [number, number]] as const)))

type DotProps = { members: Place[]; period: Period; intro: number | null; splitFrom?: [number, number]; selected: boolean; onActivate: () => void; onPeek: () => void }

function Dot({ members, period, intro, splitFrom, selected, onActivate, onPeek }: DotProps) {
  const { current: map } = useMap()
  const reducedMotion = useReducedMotion()
  const anchor = members[0]
  const total = members.reduce((n, p) => n + p.garments.length, 0)
  const live = members.reduce((n, p) => n + p.inPeriod, 0)
  const size = dotRadius(live) * 2
  const isGroup = members.length > 1
  const names = isGroup
    ? members.length > 3
      ? `${members.slice(0, 2).map((p) => p.name).join(', ')} and ${members.length - 2} more places`
      : `${members.slice(0, -1).map((p) => p.name).join(', ')} and ${members.at(-1)!.name}`
    : anchor.name
  // A group fans out one photo per place; a single place shows its own cover.
  const covers = members.slice(0, 3).map((p) => coverOf([p], period))
  // While the period moves (or Play runs), a place that gains its first garment sends out a ring, so arrivals catch the eye.
  const [arrivals, setArrivals] = useState({ live, n: 0 })
  if (arrivals.live !== live) setArrivals({ live, n: arrivals.live === 0 && live > 0 ? arrivals.n + 1 : arrivals.n })
  const countText = live === total ? `${total} ${total === 1 ? 'garment' : 'garments'}` : `${live} of ${total} garments in this period`
  // Near the top edge the tooltip opens below the dot, so the header doesn't cover it.
  const [below, setBelow] = useState(false)
  // The preview photos load on the first hover or focus, not for every place at once.
  const [peeked, setPeeked] = useState(false)
  const measure = (e: { currentTarget: Element }) => {
    setBelow(e.currentTarget.getBoundingClientRect().top < HEADER_SPACE + 150)
    setPeeked(true)
  }
  // A place with several garments has no tooltip: resting the mouse on it opens its card, as a tap does on a phone.
  // The short wait keeps a mouse crossing the map from opening every card it passes.
  const only = !isGroup && anchor.garments.length === 1 ? anchor.garments[0] : null
  const peekTimer = useRef(0)
  const peek = (e: ReactPointerEvent<Element>) => {
    measure(e)
    if (e.pointerType === 'mouse' && !isGroup && !only) peekTimer.current = window.setTimeout(onPeek, 180)
  }
  useEffect(() => () => clearTimeout(peekTimer.current), [])

  // Entrance: the first paint pops the dots in one by one; a dot split off a group springs out from the group's old spot.
  const [initial] = useState(() => {
    if (intro !== null) return { x: 0, y: 0, scale: 0, opacity: 0 }
    if (!splitFrom || !map) return { x: 0, y: 0, scale: 0.6, opacity: 0 }
    const a = map.project([anchor.lng, anchor.lat])
    const b = map.project(splitFrom)
    return { x: b.x - a.x, y: b.y - a.y, scale: 0.7, opacity: 0.5 }
  })

  return (
    <Marker
      longitude={anchor.lng}
      latitude={anchor.lat}
      anchor="center"
      onClick={(e) => {
        e.originalEvent.stopPropagation()
        onActivate()
      }}
    >
      <motion.div
        className="relative"
        initial={initial}
        animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 24, delay: intro ?? 0 }}
      >
        <motion.button
          type="button"
          aria-label={`${only ? `${only.title}, ${only.dateLabel}, ` : ''}${names}, ${countText}${isGroup ? '. Zoom in to see each place.' : ''}`}
          aria-pressed={isGroup ? undefined : selected}
          onPointerEnter={peek}
          onPointerLeave={() => clearTimeout(peekTimer.current)}
          onFocus={measure}
          initial={{ width: size, height: size }}
          animate={{ width: size, height: size }}
          transition={{ type: 'spring', stiffness: 260, damping: 22 }}
          className="peer relative cursor-pointer rounded-full transition-[scale] duration-200 ease-out outline-none hover:scale-[1.08] active:scale-95 focus-visible:ring-[3px] focus-visible:ring-foreground"
        >
          <PhotoDot covers={covers} live={live > 0} count={live} selected={selected} />
          {arrivals.n > 0 && !reducedMotion && (
            <motion.span
              key={arrivals.n}
              aria-hidden
              initial={{ scale: 1, opacity: 0.8 }}
              animate={{ scale: 2, opacity: 0 }}
              transition={{ duration: 0.9, ease: 'easeOut' }}
              className="pointer-events-none absolute inset-0 rounded-full border-2 border-primary"
            />
          )}
        </motion.button>
        {/* White, like the cards: a group previews its garments, a place with one garment shows it. */}
        {(isGroup || only) && (
          <span
            role="tooltip"
            className={cn(
              'pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-2xl bg-white p-2 text-left whitespace-nowrap opacity-0 shadow-float ring-1 ring-black/5 transition-[opacity,translate] duration-150 ease-out peer-hover:translate-y-0 peer-hover:opacity-100 peer-focus-visible:translate-y-0 peer-focus-visible:opacity-100',
              below ? 'top-full mt-3 -translate-y-1' : 'bottom-full mb-3 translate-y-1',
            )}
          >
            {only ? (
              <span className="flex items-center gap-3 pr-2">
                <span className={cn('h-14 w-11 shrink-0 overflow-hidden rounded-lg bg-muted ring-1 ring-black/5', !live && 'opacity-50 grayscale')}>{peeked && <GarmentImage garment={only} size="thumb" />}</span>
                <span className="min-w-0">
                  <span className="block max-w-60 truncate text-sm font-medium text-foreground">{only.title}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {names}, {only.dateLabel}
                  </span>
                </span>
              </span>
            ) : (
              <>
                <span className="flex gap-1">
                  {members.flatMap((p) => p.garments).slice(0, 4).map((g) => (
                    <span key={g.id} className={cn('h-12 w-9 overflow-hidden rounded-md bg-muted', !inPeriod(g, period) && 'opacity-50 grayscale')}>
                      {peeked && <GarmentImage garment={g} size="thumb" />}
                    </span>
                  ))}
                  {total > 4 && <span className="grid h-12 w-9 place-items-center rounded-md bg-muted text-xs text-muted-foreground tabular-nums">+{total - 4}</span>}
                </span>
                <span className="mt-2 block px-1 text-sm font-medium text-foreground">{names}</span>
                <span className="block px-1 pb-0.5 text-xs text-muted-foreground">{live < total ? countText : 'Click to zoom in'}</span>
              </>
            )}
          </span>
        )}
      </motion.div>
    </Marker>
  )
}

/**
 * How a place looks on the map: its photo in a round frame, with the count in a badge. A group fans the photos of its
 * first places behind it, so "several places" reads by shape too. Outside the period the photo goes grey and faint.
 * The map key draws this same component, so it can't drift from the map.
 */
function PhotoDot({ covers, live, count, selected = false }: { covers: Garment[]; live: boolean; count: number; selected?: boolean }) {
  const frame = cn(
    'absolute inset-0 overflow-hidden rounded-full bg-muted transition-[filter,opacity,box-shadow] duration-300',
    // Selected: the frame itself turns blue, so there is one circle, not a second ring around it.
    selected
      ? 'shadow-[0_0_0_3px_var(--color-primary),0_4px_14px_-2px_rgb(0_0_0/0.35)]'
      : live
        ? 'shadow-[0_0_0_2px_#fff,0_4px_14px_-2px_rgb(0_0_0/0.35)]'
        : 'opacity-60 shadow-[0_0_0_1.5px_#a1a1aa] grayscale',
  )
  return (
    <>
      {covers.slice(1).map((g, i) => (
        <span key={g.id} aria-hidden className={frame} style={{ translate: `${i ? 7 : -7}px -3px`, scale: '0.86' }}>
          <GarmentImage garment={g} size="thumb" />
        </span>
      ))}
      <span aria-hidden className={frame}>
        <GarmentImage garment={covers[0]} size="thumb" />
      </span>
      {count > 1 && (
        <span aria-hidden className="absolute -right-1.5 -bottom-1 min-w-5 rounded-full bg-primary px-1.5 py-0.5 text-center font-heading text-[11px] leading-none font-medium text-white tabular-nums shadow-[0_0_0_2px_#fff]">
          <NumberFlow value={count} />
        </span>
      )}
    </>
  )
}

/** Ease the map so the open garment's place isn't hidden behind the panel or the timeline. */
function KeepInView({ garment }: { garment: Garment | null }) {
  const { current: map } = useMap()
  useEffect(() => {
    // Not while the camera moves: panBy would stop a fly-to in progress, such as the panel's Place link.
    if (!garment || !map || !isDesktop() || map.isMoving()) return
    const p = map.project([garment.lng, garment.lat])
    const { width, height } = map.getContainer().getBoundingClientRect()
    const right = width - PANEL_SPACE - 170 // room for the place list (300 px, centred on the dot), so the panel doesn't cover it
    const bottom = height - TIMELINE_SPACE
    const dx = p.x > right ? p.x - right : p.x < 60 ? p.x - 60 : 0
    const dy = p.y > bottom ? p.y - bottom : 0
    if (dx || dy) map.panBy([dx, dy], { duration: 700, easing: ease })
  }, [garment, map])
  return null
}

/** Pan so a freshly opened place list fits on screen, clear of the header, the timeline and the panel. */
function PopupInView({ panelOpen }: { panelOpen: boolean }) {
  const { current: map } = useMap()
  const ref = useRef<HTMLSpanElement>(null)
  // Only on open: following every resize would fight the user's own panning. One frame later, so the popup is in the DOM.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const popup = ref.current?.closest('.maplibregl-popup')
      if (!map || !popup || map.isMoving()) return // the fly-to that opened it already frames it
      const r = popup.getBoundingClientRect()
      const c = map.getContainer().getBoundingClientRect()
      const right = c.right - 16 - (panelOpen && isDesktop() ? PANEL_SPACE : 0)
      const dx = r.left < c.left + 16 ? r.left - c.left - 16 : r.right > right ? r.right - right : 0
      const dy = r.top < c.top + HEADER_SPACE ? r.top - c.top - HEADER_SPACE : 0
      if (dx || dy) map.panBy([dx, dy], { duration: 500, easing: ease })
    })
    return () => cancelAnimationFrame(id)
  }, [map]) // eslint-disable-line react-hooks/exhaustive-deps
  return <span ref={ref} hidden />
}

function ZoomControls({ mapRef, places }: { mapRef: RefObject<MapRef | null>; places: Place[] }) {
  const [showKey, setShowKey] = useState(false)
  const surface = 'rounded-xl bg-white/90 shadow-float ring-1 ring-black/5 backdrop-blur-md'
  const btn =
    'grid size-10 place-items-center text-foreground transition-colors hover:bg-muted active:bg-zinc-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary [&_svg]:transition-transform active:[&_svg]:scale-90'
  // ponytail: desktop only, like the zoom buttons. Phones have no room for it and pinch to zoom.
  return (
    <div className="fm-map-controls absolute right-4 bottom-10 z-[1000] hidden flex-col items-end gap-2 md:flex">
      {/* A disclosure, not a popover: it stays open while you read the map, and the button closes it. */}
      <AnimatePresence>
        {showKey && (
          <motion.div
            id="fm-map-key"
            initial={{ opacity: 0, scale: 0.96, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
            style={{ transformOrigin: 'bottom right' }}
            className="absolute right-0 bottom-full mb-2 w-[260px] rounded-[18px] bg-white/92 p-4 shadow-float ring-1 ring-black/5 backdrop-blur-md"
          >
            <h2 className="text-[13px] font-medium text-foreground">Map key</h2>
            <ul className="mt-3 space-y-2.5 text-[13px] text-muted-foreground">
              <KeyRow count={1}>1 garment</KeyRow>
              <KeyRow count={3}>3 garments, bigger is more</KeyRow>
              <KeyRow count={0}>None in this period</KeyRow>
              <KeyRow count={2} group>
                Nearby places, click to zoom
              </KeyRow>
            </ul>
            <p className="mt-3.5 border-t border-black/5 pt-3 text-xs leading-relaxed text-muted-foreground">
              Garments from Dutch and Belgian museums, via{' '}
              <a href="https://www.modemuze.nl" target="_blank" rel="noreferrer" className="font-medium text-foreground underline decoration-black/20 underline-offset-2 hover:decoration-primary">
                Modemuze
              </a>
              .
            </p>
          </motion.div>
        )}
      </AnimatePresence>
      <button
        type="button"
        className={cn(surface, btn, showKey && 'text-primary')}
        aria-label="Map key"
        title="Map key"
        aria-expanded={showKey}
        aria-controls="fm-map-key"
        onClick={() => setShowKey(!showKey)}
      >
        <Info className="size-4" />
      </button>
      <div className={cn(surface, 'flex flex-col overflow-hidden')}>
        <button type="button" className={btn} aria-label="Zoom in" title="Zoom in" onClick={() => mapRef.current?.zoomIn({ duration: 400 })}>
          <Plus className="size-4" />
        </button>
        <button type="button" className={cn(btn, 'border-y border-border')} aria-label="Zoom out" title="Zoom out" onClick={() => mapRef.current?.zoomOut({ duration: 400 })}>
          <Minus className="size-4" />
        </button>
        <button
          type="button"
          className={btn}
          aria-label="Fit the places in this period"
          title="Fit the places in this period"
          onClick={() => {
            // The places the period and filters show; with none, every place, so the button never does nothing.
            const live = places.filter((p) => p.inPeriod)
            mapRef.current?.fitBounds(live.length ? boundsOf(live) : ALL_BOUNDS, { padding: fitPadding(), maxZoom: 9, duration: 1100, easing: ease })
          }}
        >
          <Maximize className="size-4" />
        </button>
      </div>
    </div>
  )
}

const KEY_PHOTOS = garments as Garment[]

/** One row of the map key: a place drawn exactly as the map draws it for `count` garments, with real photos. */
function KeyRow({ count, group, children }: { count: number; group?: boolean; children: string }) {
  const size = dotRadius(count) * 2
  return (
    <li className="flex items-center gap-3">
      <span aria-hidden className="grid size-12 shrink-0 place-items-center">
        <span className="relative" style={{ width: size, height: size }}>
          <PhotoDot covers={KEY_PHOTOS.slice(0, group ? 3 : 1)} live={count > 0} count={count} />
        </span>
      </span>
      {children}
    </li>
  )
}

type PlaceListProps = { place: Place; period: Period; selectedId?: string; onSelect: (id: string) => void; onClose: () => void }

function PlaceList({ place, period, selectedId, onSelect, onClose }: PlaceListProps) {
  // The photos show the count and their dates; the header only says where. The country only when the name isn't it.
  const country = countryName(place.country)
  return (
    <div className="w-full md:w-[300px]">
      <div className="relative border-b border-border px-5 pt-4 pr-12 pb-3">
        <h2 className="font-heading text-[22px] leading-tight text-foreground">{place.name}</h2>
        {country !== place.name && (
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            <span aria-hidden>{flag(place.country)} </span>
            {country}
          </p>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${place.name}`}
          className="absolute top-3 right-3 grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
        >
          <X className="size-4" />
        </button>
      </div>
      <ul className="max-h-[min(336px,45svh)] overflow-y-auto overscroll-contain p-2">
        {place.garments.map((g, i) => {
          const live = inPeriod(g, period)
          const active = g.id === selectedId
          return (
            <motion.li key={g.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06 + Math.min(i, 8) * 0.035, duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}>
              <button
                type="button"
                onClick={() => onSelect(g.id)}
                aria-current={active || undefined}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-xl p-2 text-left transition-[background-color,scale] duration-150 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary active:scale-[0.985]',
                  active && 'bg-muted',
                )}
              >
                <span className={cn('h-12 w-10 shrink-0 overflow-hidden rounded-md ring-1 ring-black/5 transition-[opacity,filter]', !live && 'opacity-45 grayscale')}>
                  <span className="block size-full transition-transform duration-500 ease-out group-hover:scale-110">
                    <GarmentImage garment={g} size="thumb" />
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-sm font-medium text-foreground', !live && 'text-foreground/50')}>{g.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {g.dateLabel}
                    {!live && ', outside period'}
                  </span>
                </span>
              </button>
            </motion.li>
          )
        })}
      </ul>
    </div>
  )
}
