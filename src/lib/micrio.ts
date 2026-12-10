// Stories ("verhalen") on Modemuze 360° objects. They are Micrio markers: a point on the spin with a title, a text and
// sometimes images. Loaded live from Micrio (CORS is open). Modemuze only writes them in Dutch, so
// src/data/stories-en.json holds English translations per Micrio id and marker id. A story without a translation
// (for example one Modemuze adds later) is shown in Dutch.

import { useEffect, useState } from 'react'

export type StoryImage = { src: string; title: string; width: number; height: number }
export type Story = { id: string; title: string; body: string; images: StoryImage[]; video?: { src: string; title: string }; author?: string; lang: 'en' | 'nl' }
type Translations = Record<string, Record<string, { title: string; body: string }>>

type MarkerText = { title?: string; body?: string; embedUrl?: string; embedTitle?: string; embedDescription?: string }
type RawMarker = { id: string; i18n?: string | Record<string, MarkerText>; images?: string | StoryImage[]; data?: { _meta?: { auteur?: string[] } } }

const parse = <T,>(v: string | T | undefined, fallback: T): T => {
  if (typeof v !== 'string') return v ?? fallback
  try {
    return JSON.parse(v) as T
  } catch {
    return fallback
  }
}

// Third-party data goes into an iframe, so only these players, with a real video id: one Modemuze story links to
// "embed/watch", which plays nothing.
const VIDEO_HOSTS = /^https:\/\/(www\.youtube(-nocookie)?\.com\/embed\/[\w-]{11}|player\.vimeo\.com\/video\/\d+)([?#]|$)/

const cache = new Map<string, Promise<Story[]>>()

/** English titles and texts of one object's stories, by marker id. Loaded on first use, so the translations
 * aren't part of the map's start-up bundle. */
export async function loadTranslations(micrioId: string) {
  return ((await import('@/data/stories-en.json')).default as Translations)[micrioId] ?? {}
}

export function loadStories(micrioId: string) {
  if (!cache.has(micrioId)) {
    cache.set(
      micrioId,
      (async () => {
        const info = (await (await fetch(`https://i.micr.io/${micrioId}/info.json`)).json()) as { path?: string }
        const data = (await (await fetch(`${info.path ?? 'https://eu.micr.io/'}${micrioId}/data/pub.json`)).json()) as { markers?: RawMarker[] }
        const english = await loadTranslations(micrioId)
        return (data.markers ?? []).flatMap((m): Story[] => {
          const text = parse<Record<string, MarkerText>>(m.i18n, {})
          const t = text.nl ?? text.en ?? Object.values(text)[0]
          if (!t?.title) return []
          const en = english[m.id]
          const images = parse<StoryImage[]>(m.images, []).filter((i) => /^https:\/\//.test(i.src))
          // Some stories are a video with a description and no text: show the video, and the description as the text.
          const video = t.embedUrl && VIDEO_HOSTS.test(t.embedUrl) ? { src: t.embedUrl, title: t.embedTitle || t.title } : undefined
          const body = en?.body || t.body || t.embedDescription || ''
          return [{ id: m.id, title: en?.title ?? t.title, body, images, video, author: m.data?._meta?.auteur?.[0], lang: en ? 'en' : 'nl' }]
        })
      })().catch((e) => {
        cache.delete(micrioId) // let a later open try again
        throw e
      }),
    )
  }
  return cache.get(micrioId)!
}

/** Stories of a Micrio object, or [] while loading, without a Micrio id, or when the request fails. */
export function useStories(micrioId: string | null) {
  const [stories, setStories] = useState<{ id: string | null; list: Story[] }>({ id: null, list: [] })
  useEffect(() => {
    if (!micrioId) return
    let live = true
    loadStories(micrioId)
      .then((list) => live && setStories({ id: micrioId, list }))
      .catch(() => live && setStories({ id: micrioId, list: [] }))
    return () => {
      live = false
    }
  }, [micrioId])
  return stories.id === micrioId ? stories.list : []
}
