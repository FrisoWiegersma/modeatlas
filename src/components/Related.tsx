import { motion } from 'motion/react'
import { useRef } from 'react'
import { GarmentImage } from '@/components/GarmentImage'
import { useMomentumRail } from '@/components/kokonutui/carousel-cards'
import garmentsData from '@/data/garments.json'
import { countryName, yearRange, type Garment } from '@/lib/data'
import { cn } from '@/lib/utils'

const garments = garmentsData as Garment[]
const MAX = 8
const mid = (g: Garment) => (g.start + g.end) / 2
// Techniques nearly every garment has say nothing about it, so they never pick a "same craft" row.
const PLAIN = new Set(['sewing', 'hand sewing', 'machine sewing', 'stitching', 'machine-made', 'handmade', 'weaving', 'machine weaving', 'hand weaving', 'textile', 'folding', 'drying', 'washing', 'gluing', 'sawing', 'polishing', 'stretching', 'shaping', 'printing', 'painting', 'tearing', 'grinding', 'bending', 'firing', 'knotting'])

// Country names that take "the" in a sentence.
const THE = new Set(['NL', 'US', 'GB', 'PH', 'CZ', 'AE'])

type Row = { title: string; note: string; items: Garment[] }

/** Three ways on from a garment: the same craft, the same years elsewhere in the world, and the same place in other times. */
export function relatedRows(g: Garment): Row[] {
  const others = garments.filter((o) => o.id !== g.id)
  const byNear = (a: Garment, b: Garment) => Math.abs(mid(a) - mid(g)) - Math.abs(mid(b) - mid(g))

  // The rarest shared technique makes the most telling row: "also bobbin lace" over "also embroidery".
  const crafts = g.techniques
    .filter((t) => !PLAIN.has(t.toLowerCase()))
    .map((t) => ({ t, items: others.filter((o) => o.techniques.includes(t)) }))
    .filter((c) => c.items.length)
    .sort((a, b) => a.items.length - b.items.length)
  const craft = crafts[0]

  const decade = Math.floor(mid(g) / 10) * 10
  const meanwhile = others.filter((o) => o.country !== g.country && Math.abs(mid(o) - mid(g)) <= 25).sort(byNear)
  const home = others.filter((o) => o.country === g.country && Math.abs(mid(o) - mid(g)) > 30).sort((a, b) => mid(a) - mid(b))

  const rows: Row[] = [
    craft && { title: `Also ${craft.t}`, note: `${craft.items.length} more`, items: craft.items.sort(byNear).slice(0, MAX) },
    { title: 'Meanwhile, elsewhere', note: `around the ${decade}s`, items: meanwhile.slice(0, MAX) },
    { title: `Also from ${THE.has(g.country) ? 'the ' : ''}${countryName(g.country)}`, note: 'in other times', items: home.slice(0, MAX) },
  ].filter((r): r is Row => !!r && r.items.length > 0)
  return rows
}

export function Related({ garment, onSelect, className }: { garment: Garment; onSelect: (id: string) => void; className?: string }) {
  const rows = relatedRows(garment)
  if (!rows.length) return null
  return (
    <section aria-label="Explore further" className={cn('space-y-5', className)}>
      <h3 className="font-heading text-[22px] leading-tight text-foreground">Explore further</h3>
      {rows.map((row) => (
        <RelatedRow key={row.title} row={row} onSelect={onSelect} />
      ))}
    </section>
  )
}

function RelatedRow({ row, onSelect }: { row: Row; onSelect: (id: string) => void }) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLUListElement>(null)
  // Kokonut momentum rail: flick with the mouse, it coasts and springs onto a card. Touch keeps native scrolling.
  useMomentumRail(scrollerRef, trackRef, () => {})

  return (
    <div>
      <p className="flex items-baseline gap-2 text-sm">
        <span className="font-medium text-foreground first-letter:uppercase">{row.title}</span>
        <span className="text-muted-foreground">{row.note}</span>
      </p>
      {/* Bleeds to the panel's edges, so cards slide out of view instead of being cut at the text margin. */}
      <div
        ref={scrollerRef}
        className="-mx-[var(--bleed)] mt-2.5 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] data-[free=true]:snap-none [&::-webkit-scrollbar]:hidden [@media(pointer:fine)]:cursor-grab [@media(pointer:fine)]:select-none data-[dragging=true]:cursor-grabbing"
        onDragStart={(e) => e.preventDefault()}
      >
        <ul ref={trackRef} className="flex w-max gap-3 px-[var(--bleed)] pb-1">
          {row.items.map((g, i) => (
            <motion.li
              key={g.id}
              initial={{ opacity: 0, y: 8 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: Math.min(i, 5) * 0.04, duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
              className="w-[118px] shrink-0 snap-center"
            >
              <button
                type="button"
                data-rail-link=""
                onClick={() => onSelect(g.id)}
                aria-label={`${g.title}, ${yearRange(g)}, ${g.place}`}
                className="group block w-full text-left focus-visible:outline-none"
              >
                <span className="block h-[148px] overflow-hidden rounded-[14px] bg-muted ring-1 ring-black/5 transition-[box-shadow] group-hover:shadow-[0_10px_24px_-12px_rgb(0_0_0/0.45)] group-focus-visible:ring-2 group-focus-visible:ring-primary">
                  <span className="block size-full transition-transform duration-500 ease-out group-hover:scale-[1.06]">
                    <GarmentImage garment={g} size="card" />
                  </span>
                </span>
                <span className="mt-2 line-clamp-2 text-[12.5px] leading-snug font-medium text-foreground">{g.title}</span>
                <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                  {g.dateLabel}, {g.place}
                </span>
              </button>
            </motion.li>
          ))}
        </ul>
      </div>
    </div>
  )
}
