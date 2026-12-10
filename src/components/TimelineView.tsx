import { ChevronLeft, ChevronRight } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { GarmentImage } from '@/components/GarmentImage'
import CarouselCards, { type CarouselHandle } from '@/components/kokonutui/carousel-cards'
import { byDate, inPeriod, MAX_YEAR, MIN_YEAR, yearPct, yearRange, type Garment, type Period } from '@/lib/data'
import { cn } from '@/lib/utils'
import timelineArt from '@/data/timeline-art.json'

const periodImages = Object.entries(timelineArt).map(([start, source]) => ({ start: Number(start), source }))

type Props = { garments: Garment[]; period: Period; selectedId?: string; onSelect: (id: string) => void; panelOpen: boolean; onClearFilters?: () => void }

function Junction({ count, active, markerId, reducedMotion }: { count: number; active: boolean; markerId: string; reducedMotion: boolean }) {
  return (
    <div aria-hidden className="relative mt-2 h-10">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" fill="none" className="absolute -left-2 h-full w-[calc(100%+1rem)] overflow-visible">
        <path d="M0 10H100" stroke="currentColor" vectorEffect="non-scaling-stroke" className="text-white/35" />
        {Array.from({ length: count }, (_, i) => {
          const x = ((i + 0.5) / count) * 100
          const bend = x < 50 ? x + 4 : x > 50 ? x - 4 : x
          const branch = `M50 10H${bend}Q${x} 10 ${x} 23V40`
          return (
            <g key={i}>
              <path d={branch} stroke="currentColor" vectorEffect="non-scaling-stroke" className="text-white/35" />
              <motion.path
                initial={false}
                animate={{ d: active ? branch : 'M50 10H50Q50 10 50 10V10', opacity: active ? 1 : 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.35, ease: [0.22, 1, 0.36, 1] }}
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="text-primary"
              />
            </g>
          )
        })}
      </svg>
      <span className="absolute top-2.5 left-1/2 -translate-x-1/2 -translate-y-1/2">
        <span className="block size-1.5 rounded-full bg-white/65" />
        {active && (
          <motion.span
            layoutId={markerId}
            initial={false}
            transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 30 }}
            className="absolute -inset-0.5 rounded-full border-2 border-white bg-primary ring-1 ring-white/40"
          />
        )}
      </span>
    </div>
  )
}

// One carousel stop per museum date range. Matching dates share a junction and branch to their photos.
export function TimelineView({ garments, period, selectedId, onSelect, panelOpen, onClearFilters }: Props) {
  // The same period as the map's slider, so a century picked here is still picked there.
  const dates = useMemo(() => byDate(garments.filter((g) => inPeriod(g, period))), [garments, period])
  const railRef = useRef<CarouselHandle>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  // New dates (a period or filter changed) remount the rail at its start, so the position starts there too.
  const [shownDates, setShownDates] = useState(dates)
  if (shownDates !== dates) {
    setShownDates(dates)
    setActiveIndex(0)
  }
  const active = dates[activeIndex] ?? dates[0]
  const periodImage = active && (periodImages.findLast(({ start }) => start <= active.start) ?? periodImages[0])
  // The eras on either side load ahead, so scrolling into one shows its picture straight away.
  useEffect(() => {
    const i = periodImages.findIndex((p) => p === periodImage)
    for (const p of [periodImages[i - 1], periodImages[i + 1]]) if (p) new Image().src = `${import.meta.env.BASE_URL}timeline/${p.start}.webp`
  }, [periodImage])
  const reducedMotion = !!useReducedMotion()
  const markerId = useId()

  useEffect(() => {
    const index = dates.findIndex((d) => d.garments.some((g) => g.id === selectedId))
    if (index >= 0) railRef.current?.goTo(index)
  }, [selectedId, dates])

  return (
    <div className={cn('absolute inset-0 isolate flex flex-col overflow-y-auto bg-background pt-24 transition-[padding] duration-300 ease-out motion-reduce:transition-none', periodImage && 'bg-[#17191d] [--foreground:#fff] [--muted-foreground:#e3e1dd]', panelOpen && 'md:pr-(--panel-space)')}>
      {periodImage && (
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          <AnimatePresence initial={false}>
            {periodImage && (
              <motion.img
                key={periodImage.start}
                src={`${import.meta.env.BASE_URL}timeline/${periodImage.start}.webp`}
                alt=""
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reducedMotion ? 0 : 0.3 }}
                className="absolute inset-0 size-full object-cover"
              />
            )}
          </AnimatePresence>
          <div className="absolute inset-0 bg-linear-to-b from-[#17191d]/88 via-[#17191d]/52 to-[#17191d]/94" />
        </div>
      )}
      {/* A credit, where the map keeps its own: bottom right, naming where the picture comes from. */}
      {periodImage && (
        <a href={periodImage.source} target="_blank" rel="noreferrer" className="absolute right-3 bottom-2 rounded-sm text-[11px] text-muted-foreground/70 underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-primary">
          Background: {new URL(periodImage.source).hostname.replace(/^(www|i)\./, '')}
        </a>
      )}

      {dates.length === 0 ? (
        <div className="mx-auto mt-16 max-w-sm px-4 text-center">
          <p className="font-heading text-2xl text-foreground">No garments match</p>
          <p className="mt-2 text-sm text-muted-foreground">Remove a filter to see more.</p>
          {onClearFilters && (
            <button type="button" onClick={onClearFilters} className="mt-5 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-white transition-[scale,background-color] hover:bg-zinc-800 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="relative mt-3 flex min-h-fit flex-1 flex-col">
          <CarouselCards ref={railRef} key={dates.map((d) => `${d.start}:${d.end}:${d.garments.length}`).join('|')} onActiveChange={setActiveIndex}>
            {dates.map((date) => {
              const current = date === active
              return (
                <li
                  key={`${date.start}:${date.end}`}
                  data-date={`${date.start}:${date.end}`}
                  aria-label={`${yearRange(date.garments[0])}, ${date.garments.length} ${date.garments.length === 1 ? 'garment' : 'garments'}`}
                  aria-current={current || undefined}
                  className="relative shrink-0 snap-center [--photo-card:min(15rem,30svh)]"
                  style={{ width: `min(calc(var(--photo-card) * ${date.garments.length} + 1rem * ${date.garments.length - 1}), calc(100cqw - 3rem))` }}
                >
                  <h2 className="text-center font-heading text-[28px] leading-none text-foreground tabular-nums sm:text-[34px]">{yearRange(date.garments[0])}</h2>
                  <Junction count={date.garments.length} active={current} markerId={markerId} reducedMotion={reducedMotion} />
                  <ul className="flex gap-4">
                    {date.garments.map((g) => (
                      <li key={g.id} data-id={g.id} className="min-w-0 flex-1">
                        <button
                          type="button"
                          data-rail-link=""
                          onClick={() => onSelect(g.id)}
                          aria-label={`${g.title}, ${yearRange(g)}, ${g.place}`}
                          aria-current={g.id === selectedId || undefined}
                          className="group block w-full rounded-xl text-left outline-none"
                        >
                          <span className={cn(
                            'block h-[32svh] overflow-hidden rounded-xl bg-white ring-1 ring-black/5 transition-[box-shadow,opacity] duration-300 group-focus-visible:ring-2 group-focus-visible:ring-primary sm:h-[min(36svh,360px)] motion-reduce:transition-none',
                            g.id === selectedId && 'ring-2 ring-primary',
                          )}>
                            <GarmentImage garment={g} size="card" />
                          </span>
                          <span className="mt-3 line-clamp-2 block min-h-[2.75em] font-heading text-[15px] leading-snug text-foreground decoration-primary/30 underline-offset-4 group-hover:underline sm:text-[18px]">{g.title}</span>
                          <span className="mt-0.5 block truncate text-[12px] text-muted-foreground sm:text-[13px]">{g.place}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              )
            })}
          </CarouselCards>
          {/* On the rail's edges, beside the photos they move. Phones swipe instead. */}
          <button type="button" aria-label="Previous date" disabled={activeIndex <= 0} onClick={() => railRef.current?.goTo(activeIndex - 1)} className={cn(ARROW, 'left-4 sm:left-8')}>
            <ChevronLeft aria-hidden className="size-5" />
          </button>
          <button type="button" aria-label="Next date" disabled={activeIndex >= dates.length - 1} onClick={() => railRef.current?.goTo(activeIndex + 1)} className={cn(ARROW, 'right-4 sm:right-8')}>
            <ChevronRight aria-hidden className="size-5" />
          </button>
        </div>
      )}
      <Scrubber dates={dates} active={activeIndex} onPick={(i) => railRef.current?.goTo(i)} period={period} />
    </div>
  )
}

const ARROW =
  'absolute top-1/2 z-10 hidden size-12 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-zinc-900 shadow-float ring-1 ring-black/5 backdrop-blur-md transition-[background-color,scale,opacity] hover:bg-white active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-0 motion-reduce:transition-none sm:grid'
const CENTURIES = [1500, 1600, 1700, 1800, 1900, 2000]

/**
 * Where you are in time, on the real 1500–now scale: the rail spaces dates evenly, so 1882 and 1884 sit as far apart as
 * 1700 and 1800. One tick per date, taller for more garments. Drag or click the track to jump to the nearest date; the
 * arrows and arrow keys step one date. A period picked in Filters shows as a lighter band.
 */
function Scrubber({ dates, active, onPick, period }: { dates: { start: number; end: number; garments: Garment[] }[]; active: number; onPick: (index: number) => void; period: Period }) {
  const current = dates[active] ?? dates[0]
  const nearest = (year: number) => dates.reduce((best, d, i) => (Math.abs(d.start - year) < Math.abs(dates[best].start - year) ? i : best), 0)
  const peak = Math.max(1, ...dates.map((d) => d.garments.length))
  const narrowed = period[0] !== MIN_YEAR || period[1] !== MAX_YEAR
  const step = (by: number) => onPick(Math.min(dates.length - 1, Math.max(0, active + by)))
  return (
    <div className="mx-auto w-[min(100%-2.5rem,56rem)] pb-6 sm:pb-8">
      <div className="relative h-8">
        {narrowed && <div aria-hidden className="absolute inset-y-0 rounded-sm bg-white/10" style={{ left: `${yearPct(period[0])}%`, right: `${100 - yearPct(period[1])}%` }} />}
        {dates.map((d, i) => (
          <span
            key={`${d.start}:${d.end}`}
            aria-hidden
            className={cn('absolute bottom-0 w-px -translate-x-1/2 rounded-full transition-colors', i === active ? 'bg-primary' : 'bg-white/45')}
            style={{ left: `${yearPct(d.start)}%`, height: `${30 + (70 * d.garments.length) / peak}%` }}
          />
        ))}
        {current && (
          <input
            type="range"
            min={MIN_YEAR}
            max={MAX_YEAR}
            value={current.start}
            aria-label="Jump to a date"
            aria-valuetext={`${yearRange(current.garments[0])}, date ${active + 1} of ${dates.length}`}
            onChange={(e) => onPick(nearest(Number(e.target.value)))}
            onKeyDown={(e) => {
              const by = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0
              if (!by) return
              e.preventDefault()
              step(by)
            }}
            className="absolute inset-0 size-full cursor-pointer appearance-none bg-transparent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-primary [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:translate-y-2 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-primary"
          />
        )}
      </div>
      <div aria-hidden className="relative mt-1.5 h-5 border-t border-white/25 text-[11px] text-muted-foreground tabular-nums">
        {CENTURIES.map((c) => (
          // The first label starts at the edge instead of centring on it, so a phone doesn't cut it off.
          <span key={c} className={cn('absolute top-1', c === MIN_YEAR ? 'translate-x-0' : '-translate-x-1/2')} style={{ left: `${yearPct(c)}%` }}>
            {c}
          </span>
        ))}
      </div>
    </div>
  )
}
