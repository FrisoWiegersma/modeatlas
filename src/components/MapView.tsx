import * as maplibregl from 'maplibre-gl'
import maplibreWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import NumberFlow from '@number-flow/react'
import { ChevronDown, ChevronUp, Info, Maximize, Minus, Plus, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import Map, { AttributionControl, Marker, Popup, useMap, type MapRef } from 'react-map-gl/maplibre'
import { GarmentImage } from '@/components/GarmentImage'
import { clusterByPixels, countryName, coverOf, dotRadius, flag, inPeriod, mercator, type Garment, type Period, type Place } from '@/lib/data'
import garments from '@/data/garments.json'
import { KINDS, kindOf, ringOf, setFocus, useFocus, type Kind } from '@/lib/kinds'
import { log } from '@/lib/log'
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
const HIDDEN = /^(poi|airport|aeroway|label_country|highway|road_shield|building-3d)/
const ROAD = /^(road|highway|bridge|tunnel|railway)/

// The vintage atlas look: liberty's own layers recoloured, so the tiles and labels stay the same. Parchment land,
// sea-green water, warm shaded relief, and the coastline drawn as a line with two fading ripples offshore, like an old
// printed atlas.
const ATLAS = { land: '#EADCBF', water: '#B9CFC4', river: '#9DB8AC', green: '#E2D3B2', road: '#F4EBD8', casing: '#D6C29E', border: '#9C7F5A', label: '#4A3B2A', waterLabel: '#4F6E64', coast: '#6F8F84', glow: '#F3E3C0' }

// The style is changed before the map gets it, not in onLoad: load fires after the first frame, so the map showed flat
// and in liberty's own colours, with shop icons and country names, before it turned into the atlas globe.
function atlasStyle(style: maplibregl.StyleSpecification): maplibregl.StyleSpecification {
  const layers = style.layers.map((l) => {
    const id = l.id
    const paint: Record<string, unknown> = { ...(l as { paint?: object }).paint }
    const layout: Record<string, unknown> = { ...(l as { layout?: object }).layout }
    if (HIDDEN.test(id) || id === 'park_outline') layout.visibility = 'none'
    if (l.type === 'line' && ROAD.test(id)) paint['line-opacity'] = 0.35
    if (l.type === 'background') paint['background-color'] = ATLAS.land
    else if (id === 'natural_earth') Object.assign(paint, { 'raster-saturation': -0.4, 'raster-opacity': 0.55, 'raster-hue-rotate': 25 })
    else if (id === 'water') paint['fill-color'] = ATLAS.water
    else if (id.startsWith('waterway') && l.type === 'line') paint['line-color'] = ATLAS.river
    else if (/^(park|landcover|landuse)/.test(id) && l.type === 'fill') Object.assign(paint, { 'fill-color': ATLAS.green, 'fill-opacity': 0.6 })
    else if (id === 'building') paint['fill-color'] = ATLAS.green
    else if (l.type === 'line' && /^(road|bridge|tunnel)/.test(id)) paint['line-color'] = /casing/.test(id) ? ATLAS.casing : ATLAS.road
    else if (/^boundary/.test(id)) paint['line-color'] = ATLAS.border
    else if (l.type === 'symbol' && /^(water|waterway)/.test(id)) Object.assign(paint, { 'text-color': ATLAS.waterLabel, 'text-halo-color': ATLAS.water })
    else if (l.type === 'symbol' && /^label/.test(id)) Object.assign(paint, { 'text-color': ATLAS.label, 'text-halo-color': ATLAS.land })
    return { ...l, paint, layout } as maplibregl.LayerSpecification
  })
  // The water polygons drawn again as lines: the coastline, and two ripples that fade further out.
  const line = (id: string, offset: number, opacity: number, width: number): maplibregl.LayerSpecification => ({ id, type: 'line', source: 'openmaptiles', 'source-layer': 'water', paint: { 'line-color': ATLAS.coast, 'line-width': width, 'line-opacity': opacity, 'line-offset': offset } })
  const at = layers.findIndex((l) => l.id === 'waterway_line_label')
  layers.splice(at < 0 ? layers.length : at, 0, line('coast-ripple-2', 7, 0.18, 0.6), line('coast-ripple-1', 3.5, 0.35, 0.6), line('coast', 0, 0.9, 0.9))
  return {
    ...style,
    layers,
    // Zoomed out the world is a globe in a warm glow; MapLibre flattens it to a map as you zoom in.
    projection: { type: 'globe' },
    sky: { 'sky-color': ATLAS.glow, 'horizon-color': ATLAS.glow, 'fog-color': ATLAS.glow, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4, 0.8, 7, 0] },
  }
}

// Fetched once per page; a failed fetch is forgotten, so Try again fetches it anew.
let styleRequest: Promise<maplibregl.StyleSpecification> | undefined
const loadStyle = () =>
  (styleRequest ??= fetch(STYLE_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`style ${r.status}`)
      return r.json()
    })
    .then(atlasStyle)
    .catch((e) => {
      styleRequest = undefined
      throw e
    }))

type Bounds = [number, number, number, number]
const boundsOf = (ps: { lng: number; lat: number }[]): Bounds => {
  const lngs = ps.map((p) => p.lng)
  const lats = ps.map((p) => p.lat)
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]
}
const fitPadding = () => ({ top: HEADER_SPACE + 60, left: 60, right: 60, bottom: TIMELINE_SPACE })
// Scales with the screen: on a phone, desktop padding is wider than the map and MapLibre refuses to fit.
// Every garment's place, filtered or not: the fit button falls back to it. Filters never move the camera, and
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
  const [style, setStyle] = useState<maplibregl.StyleSpecification | null>(null)
  // The map fades in on its first complete frame, instead of tiles popping in one by one.
  const [shown, setShown] = useState(false)
  const unreachable = "The map couldn't reach its map service. Check the connection, or whether a blocker stops openfreemap.org."
  useEffect(() => {
    let live = true
    loadStyle().then(
      (s) => live && setStyle(s),
      (e) => {
        console.error('[ModeAtlas] map style', e)
        if (live) setMapError(unreachable)
      },
    )
    return () => {
      live = false
    }
  }, [attempt])
  const place = places.find((p) => p.name === selectedPlace)
  // Read per render: a resize across the breakpoint switches at the next render, which is good enough for a popup.
  const desktop = isDesktop()

  return (
    // Dark leather around the globe, so the parchment world is the brightest thing on screen.
    <div className="fm-map-backdrop absolute inset-0">
      {style && (
        <Map
          key={attempt} // a retry builds a new map: a map that lost WebGL never recovers on its own
          ref={mapRef}
          mapLib={maplibregl}
          mapStyle={style}
          // The globe starts turned towards Europe, as large as the screen's height allows.
          initialViewState={{ longitude: 18, latitude: 32, zoom: Math.max(1.3, Math.log2(window.innerHeight / 420)) }}
          style={{ position: 'absolute', inset: 0, opacity: shown ? 1 : 0, transition: 'opacity 450ms ease-out' }}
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
            else if (!loaded.current) setMapError(unreachable)
          }}
          onLoad={(e) => {
            loaded.current = true
            setMapError(null)
            e.target.touchZoomRotate.disableRotation()
            e.target.keyboard.disableRotation()
            setShown(true)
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
      )}
      {mapError && (
        <div role="alert" className="absolute top-1/3 left-1/2 z-[1000] w-[min(360px,calc(100%-2rem))] -translate-x-1/2 rounded-[18px] bg-white/90 px-6 py-5 text-center shadow-float ring-1 ring-black/5 backdrop-blur-md">
          <p className="font-heading text-xl text-foreground">The map didn't load</p>
          <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{mapError}</p>
          <p className="mt-2 text-sm text-muted-foreground">Grid and Timeline still work.</p>
          <button
            type="button"
            onClick={() => {
              setMapError(null)
              setShown(false)
              loaded.current = false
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
      <Legend places={places} />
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
  const focus = useFocus()
  // With a kind highlighted, each place shows a photo of that kind when it has one, so the photo matches the highlight.
  const covers = members.slice(0, 3).map((p) => (focus && p.garments.find((g) => inPeriod(g, period) && kindOf(g)?.id === focus)) || coverOf([p], period))
  const liveGarments = members.flatMap((p) => p.garments).filter((g) => inPeriod(g, period))
  const dim = !!focus && !liveGarments.some((g) => kindOf(g)?.id === focus)
  // The kinds in words, for the tooltip and screen readers, so the ring colour is never the only cue.
  const kinds = KINDS.filter((k) => liveGarments.some((g) => kindOf(g) === k))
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
          aria-label={`${only ? `${only.title}, ${only.dateLabel}, ` : ''}${names}, ${countText}${kinds.length ? `, ${kinds.map((k) => k.label).join(', ')}` : ''}${isGroup ? '. Zoom in to see each place.' : ''}`}
          aria-pressed={isGroup ? undefined : selected}
          onPointerEnter={peek}
          onPointerLeave={() => clearTimeout(peekTimer.current)}
          onFocus={measure}
          initial={{ width: size, height: size }}
          animate={{ width: size, height: size }}
          transition={{ type: 'spring', stiffness: 260, damping: 22 }}
          className="peer relative cursor-pointer rounded-full transition-[scale] duration-200 ease-out outline-none hover:scale-[1.08] active:scale-95 focus-visible:ring-[3px] focus-visible:ring-foreground"
        >
          <PhotoDot covers={covers} live={live > 0} count={live} selected={selected} ring={ringOf(liveGarments)} dim={dim} />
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
                  <KindTag garment={only} className="mt-1.5" />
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
                {kinds.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-x-2.5 gap-y-1 px-1">
                    {kinds.map((k) => (
                      <span key={k.id} className="inline-flex items-center gap-1.5 text-xs text-foreground">
                        <KindRing kind={k} />
                        {k.label}
                      </span>
                    ))}
                  </span>
                )}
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
 * In the period the frame is a ring in the colour of its kind of dress (`ring`). The map key draws this same
 * component, so it can't drift from the map.
 */
function PhotoDot({ covers, live, count, selected = false, ring = null, dim = false }: { covers: Garment[]; live: boolean; count: number; selected?: boolean; ring?: string | null; dim?: boolean }) {
  if (live && ring) return <RingDot covers={covers} count={count} selected={selected} ring={ring} dim={dim} />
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

/**
 * The photo inside a ring in its kind's colour; a place with several kinds gets a ring cut into slices by share.
 * Selected: a dark outline outside the ring, since the ring's colour already means something. `dim`: another kind is
 * highlighted in the legend.
 */
function RingDot({ covers, count, selected, ring, dim }: { covers: Garment[]; count: number; selected: boolean; ring: string; dim: boolean }) {
  return (
    <span className={cn('absolute inset-0 transition-[opacity,filter] duration-300', dim && 'opacity-25 grayscale')}>
      <span aria-hidden className={cn('absolute -inset-1 rounded-full shadow-[0_4px_14px_-2px_rgb(0_0_0/0.35)]', selected && 'outline-[2.5px] outline-offset-2 outline-foreground outline')} style={{ background: ring }} />
      <span aria-hidden className="absolute inset-0 overflow-hidden rounded-full bg-muted shadow-[0_0_0_1.5px_#fff]">
        <GarmentImage garment={covers[0]} size="thumb" />
      </span>
      {count > 1 && (
        <span aria-hidden className="absolute -right-2 -bottom-1.5 min-w-5 rounded-full bg-foreground px-1.5 py-0.5 text-center font-heading text-[11px] leading-none font-medium text-white tabular-nums shadow-[0_0_0_2px_#fff]">
          <NumberFlow value={count} />
        </span>
      )}
    </span>
  )
}

/** A small ring in a kind's colour, the same mark as around the photos on the map. */
function KindRing({ kind, size = 2.5 }: { kind: Kind; size?: number }) {
  return <span aria-hidden className="block shrink-0 rounded-full" style={{ width: size * 4, height: size * 4, boxShadow: `inset 0 0 0 ${size}px ${kind.colour}` }} />
}

/** A garment's kind of dress: its ring and its name. */
function KindTag({ garment, className }: { garment: Garment; className?: string }) {
  const kind = kindOf(garment)
  if (!kind) return null
  return (
    <span className={cn('flex items-center gap-1.5 text-xs text-foreground/80', className)}>
      <KindRing kind={kind} />
      {kind.label}
    </span>
  )
}

// The legend minimises the way the timeline does: the same spring and the same fade.
const MORPH = { type: 'spring', stiffness: 380, damping: 34 } as const
const FADE = { initial: { opacity: 0, filter: 'blur(4px)' }, animate: { opacity: 1, filter: 'blur(0px)' }, exit: { opacity: 0, filter: 'blur(4px)' }, transition: { duration: 0.2 } }
const WHEEL = `conic-gradient(${KINDS.map((k, i) => `${k.colour} ${i * 72}deg ${(i + 1) * 72}deg`).join(',')})`

/**
 * What the ring colours mean, always on screen next to the map. A row highlights its kind on the map and in the
 * timeline; Filters hides garments, this only highlights. Minimised, it morphs into a pill like the timeline, and
 * still names the highlighted kind, so faded markers are never unexplained. Desktop only, like the map key.
 */
function Legend({ places }: { places: Place[] }) {
  const focus = useFocus()
  const shown = places.flatMap((p) => p.garments)
  const focused = KINDS.find((k) => k.id === focus)
  const [mini, setMini] = useState(false)
  const toggleMini = (next: boolean) => {
    setMini(next)
    log('legend_minimise', { minimised: next })
  }
  const highlight = (id: string | null) => {
    setFocus(id)
    log('kind_highlight', { kind: id })
  }
  const wheel = <span aria-hidden className="size-3.5 shrink-0 rounded-full" style={{ background: WHEEL, mask: 'radial-gradient(circle, transparent 3.5px, #000 4px)' }} />
  return (
    <motion.section
      layout
      transition={MORPH}
      aria-label="Kind of dress"
      // The radius lives in style, so motion keeps the corners round while the card scales into a pill and back.
      style={{ borderRadius: mini ? 24 : 18 }}
      className={cn('fm-map-legend absolute top-4 right-4 z-[1000] overflow-hidden bg-white/90 shadow-float ring-1 ring-black/5 backdrop-blur-md max-md:hidden', mini ? 'p-1.5' : 'w-[272px] p-3')}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {mini ? (
          <motion.button
            key="mini"
            layout="position"
            {...FADE}
            type="button"
            onClick={() => toggleMini(false)}
            aria-expanded={false}
            aria-label={`Show kind of dress${focused ? `, ${focused.label} highlighted` : ''}`}
            className="group flex h-9 items-center gap-2 rounded-full px-2.5 text-[13px] font-medium whitespace-nowrap text-foreground transition-[background-color,scale] hover:bg-black/[0.04] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-primary"
          >
            {focused ? <KindRing kind={focused} size={3.5} /> : wheel}
            <span>
              Kind of dress
              {focused && <span className="font-normal text-muted-foreground">: {focused.label}</span>}
            </span>
            <ChevronDown className="size-4 text-muted-foreground transition-transform group-hover:translate-y-0.5" aria-hidden />
          </motion.button>
        ) : (
          <motion.div key="full" layout="position" {...FADE}>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="px-2 pt-0.5 text-[13px] font-medium text-foreground">Kind of dress</h2>
                <p className="flex items-center gap-1.5 px-2 pt-0.5 pb-2 text-xs text-muted-foreground">
                  {wheel}
                  The colour of the ring around each photo
                </p>
              </div>
              <button
                type="button"
                onClick={() => toggleMini(true)}
                aria-expanded
                aria-label="Minimise kind of dress"
                title="Minimise kind of dress"
                className="-mt-0.5 -mr-0.5 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-[background-color,color,scale] hover:bg-black/[0.05] hover:text-foreground active:scale-90 focus-visible:outline-2 focus-visible:outline-primary"
              >
                <ChevronUp className="size-4" />
              </button>
            </div>
            <ul>
              {KINDS.map((k) => {
                const on = focus === k.id
                return (
                  <li key={k.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => highlight(on ? null : k.id)}
                      className={cn('flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] transition-[background-color,opacity] hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary', on && 'bg-muted', focus && !on && 'opacity-45')}
                    >
                      <span className="mt-0.5 self-start">
                        <KindRing kind={k} size={3.5} />
                      </span>
                      <span className="flex-1">
                        <span className="block text-foreground">{k.label}</span>
                        <span className="block text-xs leading-snug text-muted-foreground">{k.hint}</span>
                      </span>
                      <span className="text-muted-foreground tabular-nums">{shown.filter((g) => kindOf(g) === k).length}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <p className="mt-1 border-t border-black/5 px-2 pt-2 text-xs text-muted-foreground">{focus ? 'Highlighted on the map. Click it again to show all.' : 'Click one to highlight it on the map. To hide garments, use Filters.'}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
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
          <PhotoDot covers={KEY_PHOTOS.slice(0, group ? 3 : 1)} live={count > 0} count={count} ring={ringOf(KEY_PHOTOS.slice(0, group ? 3 : 1))} />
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
                  <KindTag garment={g} className={cn('mt-1', !live && 'opacity-50')} />
                </span>
              </button>
            </motion.li>
          )
        })}
      </ul>
    </div>
  )
}
