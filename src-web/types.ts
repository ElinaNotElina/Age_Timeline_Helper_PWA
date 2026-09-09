export type Character = {
  id: string
  name: string
  birthDate: string
  color: string
}

export type TimelineEvent = {
  id: string
  name: string
  date: string
  endDate?: string
  description: string
  color: string
}

export type TimelineDocument = {
  version: 1
  title: string
  startYear: number
  yearRange: number
  characters: Character[]
  events: TimelineEvent[]
  updatedAt: string
}
