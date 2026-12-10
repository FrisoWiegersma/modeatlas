import { ArrowRight, ArrowUpRight, ChevronDown, ChevronUp, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Popover } from 'radix-ui'
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { GarmentImage } from '@/components/GarmentImage'
import garmentsData from '@/data/garments.json'
import glossary from '@/data/glossary.json'
import type { Garment } from '@/lib/data'
import { log } from '@/lib/log'

export type Entry = { term: string; kind?: keyof typeof LABEL; also?: string[]; def: string; link?: string }

const MORPH = { type: 'spring', bounce: 0.18, duration: 0.5 } as const

export const LABEL = { term: 'Glossary', person: 'Person', place: 'Place', museum: 'Museum', history: 'History', movement: 'Movement', people: 'People' }

const byForm = new Map<string, { entry: Entry; form: string }>()
for (const entry of glossary as Entry[]) for (const form of [entry.term, ...(entry.also ?? [])]) byForm.set(form.toLowerCase(), { entry, form })
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Longest form first, so "bobbin lace" wins over "lace" and "shot silk" over "silk". Letters around a match mean it is
// part of a longer word; \b doesn't work here because it treats é as a word edge.
const FORMS = new RegExp(
  `(?<!\\p{L})(${[...byForm.keys()].sort((a, b) => b.length - a.length).map(escape).join('|')})(?:e?s)?(?!\\p{L})`,
  'giu',
)

/** Every glossary entry named in `text`, with where. */
function* matches(text: string) {
  for (const m of text.matchAll(FORMS)) {
    const { entry, form } = byForm.get(m[1].toLowerCase())!
    // A capitalised form is a name and must match exactly, so "worth" and "butler" in a sentence stay plain words.
    if (/\p{Lu}/u.test(form) && ![entry.term, ...(entry.also ?? [])].includes(m[1])) continue
    yield { entry, m }
  }
}

export const entryOf = (term: string) => byForm.get(term.toLowerCase())?.entry

const garments = garmentsData as Garment[]

/** One place a garment names a term: a few words either side, and where it is (a field, the description or a story). */
export type Mention = { before: string; word: string; after: string; where: string; story?: string }

const SIDE = 45 // characters of context on each side
function mention(text: string, at: number, word: string, where: string, story?: string): Mention {
  let before = text.slice(Math.max(0, at - SIDE), at)
  let after = text.slice(at + word.length, at + word.length + SIDE)
  // Cut at a word edge, and mark the cut, so a snippet never starts or ends mid-word.
  if (at > SIDE) before = '…' + before.replace(/^\S*\s/, '')
  if (at + word.length + SIDE < text.length) after = after.replace(/\s\S*$/, '') + '…'
  return { before, word, after, where, story }
}

/**
 * Which garments name each entry, and where: in their fields, description or stories. The stories are 80 kB, so they
 * load after the first paint, like the full page does; until then this is null and the cards leave the doorway out.
 */
export type TermIndex = Map<string, Garment[]>
export type MentionIndex = Map<string, Map<string, Mention[]>> // term → garment id → mentions
let index: { garments: TermIndex; mentions: MentionIndex } | null = null
const indexReady = import('@/data/stories-en.json').then(({ default: stories }) => {
  const built = { garments: new Map() as TermIndex, mentions: new Map() as MentionIndex }
  const plain = (html: string) => (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, ' ').trim()
  for (const g of garments) {
    const own = (stories as Record<string, Record<string, { title: string; body: string }>>)[g.micrio ?? ''] ?? {}
    const pieces: { where: string; text: string; story?: string }[] = [
      { where: 'Type', text: g.type },
      { where: 'Maker', text: g.maker ?? '' },
      { where: 'Material', text: g.materials.join(', ') },
      { where: 'Technique', text: g.techniques.join(', ') },
      { where: 'Description', text: g.description },
      ...Object.entries(own).map(([id, st]) => ({ where: st.title, text: plain(st.body), story: id })),
    ]
    for (const piece of pieces) {
      for (const { entry, m } of matches(piece.text)) {
        const list = built.garments.get(entry.term) ?? []
        if (list.at(-1) !== g) list.push(g)
        built.garments.set(entry.term, list)
        const byGarment = built.mentions.get(entry.term) ?? new Map<string, Mention[]>()
        byGarment.set(g.id, [...(byGarment.get(g.id) ?? []), mention(piece.text, m.index, m[0], piece.where, piece.story)])
        built.mentions.set(entry.term, byGarment)
      }
    }
  }
  return (index = built)
})
function useIndex() {
  const [value, setValue] = useState(index)
  // Always subscribe: the index can finish between this render and the effect, and a settled promise still calls back.
  useEffect(() => void indexReady.then(setValue), [])
  return value
}
export const useTermIndex = () => useIndex()?.garments ?? null
export const useMentions = (term: string) => useIndex()?.mentions.get(term) ?? null

/** Set by the app: show only the garments that name a term. Missing in eval mode, so the cards stay plain there. */
export const ExploreContext = createContext<((term: string) => void) | null>(null)

/**
 * Text with fashion terms underlined, each opening a short explanation. A term is marked once per `seen` set, so a
 * story that says "chintz" five times shows one underline, not five.
 */
export function gloss(text: string, seen = new Set<string>()): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const { entry, m } of matches(text)) {
    if (seen.has(entry.term)) continue
    seen.add(entry.term)
    out.push(text.slice(last, m.index), <Term key={m.index} entry={entry} text={m[0]} />)
    last = m.index + m[0].length
  }
  out.push(text.slice(last))
  return out
}

function Term({ entry, text }: { entry: Entry; text: string }) {
  const explore = useContext(ExploreContext)
  const [open, setOpen] = useState(false)
  const viaHover = useRef(false)
  const timer = useRef(0)
  const change = (next: boolean) => {
    if (next && !open) log('term_open', { term: entry.term })
    setOpen(next)
  }
  // A short delay both ways, so passing the mouse over a word doesn't flash a card, and moving onto the card keeps it.
  const hover = (next: boolean) => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (next) viaHover.current = true
      change(next)
    }, next ? 220 : 160)
  }
  const mouse = (e: PointerEvent, next: boolean) => e.pointerType === 'mouse' && hover(next)

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        viaHover.current = false
        change(next)
      }}
    >
      <Popover.Trigger
        onPointerEnter={(e) => mouse(e, true)}
        onPointerLeave={(e) => mouse(e, false)}
        onClick={(e) => {
          // A click on a word the mouse already opened keeps the card open, instead of toggling it shut.
          if (open && viaHover.current) {
            e.preventDefault()
            viaHover.current = false
          }
        }}
        className="inline cursor-help rounded-[3px] text-left underline decoration-primary/45 decoration-dotted decoration-[1.5px] underline-offset-[3px] transition-[color,text-decoration-color,background-color] duration-200 hover:bg-primary/6 hover:decoration-primary hover:decoration-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary data-[state=open]:bg-primary/8 data-[state=open]:decoration-primary data-[state=open]:decoration-solid"
      >
        {text}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={10}
          collisionPadding={16}
          onPointerEnter={(e) => mouse(e, true)}
          onPointerLeave={(e) => mouse(e, false)}
          onOpenAutoFocus={(e) => viaHover.current && e.preventDefault()}
          onEscapeKeyDown={(e) => e.stopPropagation()} // close this card, not the garment behind it
          className="z-[2000] w-[min(19rem,calc(100vw-2rem))] origin-(--radix-popover-content-transform-origin) rounded-[18px] bg-foreground/95 p-4 pb-3.5 text-left text-white shadow-[0_1px_2px_rgb(0_0_0/0.2),0_18px_40px_-12px_rgb(0_0_0/0.5)] ring-1 ring-white/10 backdrop-blur-md outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-90 data-[state=open]:duration-200 data-[state=open]:ease-[cubic-bezier(0.2,0.8,0.2,1)] data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
        >
          <p className="text-[10.5px] font-medium tracking-[0.14em] text-white/45 uppercase">{LABEL[entry.kind ?? 'term']}</p>
          <p className="mt-1 font-heading text-[21px] leading-tight text-white first-letter:uppercase">{entry.term}</p>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-white/80">{entry.def}</p>
          {entry.link && (
            <a
              href={entry.link}
              target="_blank"
              rel="noreferrer"
              onClick={() => log('term_more', { term: entry.term })}
              className="group mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-white/70 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-white"
            >
              More on {new URL(entry.link).hostname.includes('wiktionary') ? 'Wiktionary' : 'Wikipedia'}
              {new URL(entry.link).hostname.startsWith('nl.') && ' (Dutch)'}
              <ArrowUpRight className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
            </a>
          )}
          {explore && (
            <Doorway
              entry={entry}
              onGo={() => {
                setOpen(false)
                explore(entry.term)
              }}
            />
          )}
          <Popover.Arrow width={14} height={7} className="fill-foreground/95" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

/**
 * The way from a word to everything else that has it: a fan of their photos and a count. The fan carries a layoutId,
 * so on a click it flies up into the filter chip in the header (the shared-layout move of Watermelon `tags`).
 * Stacked marks after Kokonut `ai-sources`.
 */
function Doorway({ entry, onGo }: { entry: Entry; onGo: () => void }) {
  const found = useTermIndex()?.get(entry.term) ?? []
  if (found.length < 2) return null
  const noun = entry.kind === 'person' ? 'linked to' : !entry.kind || entry.kind === 'term' ? 'with' : 'about'
  return (
    <button
      type="button"
      onClick={onGo}
      className="group/door mt-3.5 -mx-2 -mb-1.5 flex w-[calc(100%+1rem)] items-center gap-3 rounded-[12px] border-t border-white/10 px-2 pt-3 pb-2 text-left transition-colors hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-white"
    >
      <Fan garments={found} className="group-hover/door:[--fan:1]" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-[13px] font-medium text-white">See {found.length} garments</span>
        <span className="block truncate text-[12px] text-white/50">
          {noun} {entry.term}
        </span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-white/60 transition-transform duration-200 group-hover/door:translate-x-0.5 group-hover/door:text-white" aria-hidden />
    </button>
  )
}

/** Three garment photos fanned like cards in a hand. `--fan` (0 to 1) spreads them; hover sets it. */
export function Fan({ garments, className, ring = 'ring-foreground' }: { garments: Garment[]; className?: string; ring?: string }) {
  return (
    <motion.span layoutId="explore-fan" className={`relative flex shrink-0 items-center [--fan:0] ${className ?? ''}`} aria-hidden>
      {garments.slice(0, 3).map((g, i) => (
        <span
          key={g.id}
          className={`-ml-3 block h-9 w-7 overflow-hidden rounded-[7px] bg-zinc-200 ring-2 ${ring} transition-transform duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] first:ml-0`}
          style={{ zIndex: 3 - i, transform: `rotate(calc(${(i - 1) * 7}deg * (0.6 + var(--fan) * 0.6))) translateX(calc(${(i - 1) * 3}px * var(--fan)))` }}
        >
          <GarmentImage garment={g} size="thumb" />
        </span>
      ))}
    </motion.span>
  )
}

/**
 * The term the map and grid are narrowed to, in the header. Its fan is the one that flew up from the card. Opened, it
 * morphs into a list of every place the word is used, a few words either side, each a way straight to that spot
 * (the morphing pill of Watermelon `filter-disclosure`, as Filters uses it).
 */
export function TermChip({ term, found, onClear, onGo }: { term: string; found: Garment[]; onClear: () => void; onGo: (id: string, story?: string) => void }) {
  const entry = entryOf(term)
  const mentions = useMentions(term)
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLButtonElement>(null)
  const total = found.reduce((n, g) => n + (mentions?.get(g.id)?.length ?? 0), 0)

  useEffect(() => {
    if (!open) return
    panelRef.current?.focus({ preventScroll: true })
    const onDown = (e: globalThis.PointerEvent) => !panelRef.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation() // close this list, not the garment behind it
      setOpen(false)
      pillRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const go = (id: string, story?: string) => {
    log('term_mention_open', { term, garment: id, story: story ?? null })
    setOpen(false)
    onGo(id, story)
  }
  const heading = (
    <span className="min-w-0 flex-1 leading-none">
      <span className="block truncate text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
        {LABEL[entry?.kind ?? 'term']} · {open && total ? `${total} mentions` : `${found.length} garments`}
      </span>
      <span className="mt-0.5 block truncate font-heading text-[17px] text-foreground first-letter:uppercase">{term}</span>
    </span>
  )
  const clear = (
    <button
      type="button"
      onClick={onClear}
      aria-label={`Show all garments again, not only ${term}`}
      className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-[background-color,color,scale] hover:bg-black/5 hover:text-foreground active:scale-90 focus-visible:outline-2 focus-visible:outline-primary"
    >
      <X className="size-4" />
    </button>
  )

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9, filter: 'blur(4px)' }}
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
      className="pointer-events-auto relative h-12"
    >
      <AnimatePresence initial={false} mode="popLayout">
        {open ? (
          <motion.div
            key="panel"
            ref={panelRef}
            layoutId="term-chip"
            role="dialog"
            aria-label={`Where ${term} is mentioned`}
            tabIndex={-1}
            transition={MORPH}
            style={{ borderRadius: 22 }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            className="fixed inset-x-4 top-4 z-10 flex max-h-[calc(100svh-2rem)] flex-col overflow-hidden bg-white shadow-float ring-1 ring-black/5 outline-none md:absolute md:inset-x-auto md:top-0 md:left-0 md:max-h-[calc(100svh-15rem)] md:w-[380px]"
          >
            <div className="flex items-center gap-3 border-b border-border py-1.5 pr-1.5 pl-3">
              <Fan garments={found} ring="ring-white" />
              {heading}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close the list"
                className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
              >
                <ChevronUp className="size-4" />
              </button>
              {clear}
            </div>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1, duration: 0.2 }} className="min-h-0 overflow-y-auto overscroll-contain px-2 py-1.5">
              <ul className="divide-y divide-border/70">
                {found.map((g, i) => {
                  const list = mentions?.get(g.id) ?? []
                  return (
                    <motion.li
                      key={g.id}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.06 + Math.min(i, 10) * 0.025, duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                      className="py-1.5"
                    >
                      <button type="button" onClick={() => go(g.id)} className="group flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-primary">
                        <span className="h-9 w-7 shrink-0 overflow-hidden rounded-md ring-1 ring-black/5">
                          <GarmentImage garment={g} size="thumb" />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[13px] leading-tight">
                          <span className="font-medium text-foreground">{g.title}</span>
                          <span className="text-muted-foreground"> · {g.dateLabel}</span>
                        </span>
                      </button>
                      <ul className="ml-[2.6rem]">
                        {list.map((m, j) => (
                          <li key={j}>
                            <button
                              type="button"
                              onClick={() => go(g.id, m.story)}
                              className="w-full rounded-md px-1.5 py-1 text-left text-[12px] leading-snug transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-primary"
                            >
                              {/* The source shows once per run, so two mentions in one story read as one block. */}
                              {list[j - 1]?.where !== m.where && <span className="block truncate text-[10.5px] font-medium text-muted-foreground">{m.story ? m.where : `${m.where} field`}</span>}
                              <span className="line-clamp-2 text-foreground/70">
                                {m.before}
                                <mark className="rounded-[3px] bg-primary/10 font-medium text-primary">{m.word}</mark>
                                {m.after}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </motion.li>
                  )
                })}
              </ul>
            </motion.div>
          </motion.div>
        ) : (
          <motion.div
            key="pill"
            layoutId="term-chip"
            transition={MORPH}
            style={{ borderRadius: 24 }}
            className="flex h-12 items-center gap-1 bg-white/85 pr-1.5 pl-1.5 shadow-float ring-1 ring-black/5 backdrop-blur-md"
          >
            <button
              ref={pillRef}
              type="button"
              onClick={() => setOpen(true)}
              aria-expanded={false}
              aria-label={`${term}: ${found.length} garments. Show where it is mentioned`}
              className="group flex h-10 min-w-0 items-center gap-3 rounded-full pr-2 pl-1.5 text-left transition-colors hover:bg-black/[0.04] focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Fan garments={found} ring="ring-white" className="group-hover:[--fan:1]" />
              {heading}
              <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-y-0.5" aria-hidden />
            </button>
            {clear}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
