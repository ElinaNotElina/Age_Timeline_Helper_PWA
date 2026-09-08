import type { TimelineDocument } from './types'

export const COLORS = ['#db6b4f', '#d5a13b', '#4e8c7e', '#657ca8', '#9a6aa6', '#b86d7c']

export const initialDocument: TimelineDocument = {
  version: 1,
  title: 'Таймлайн',
  startYear: 2024,
  yearRange: 30,
  updatedAt: new Date(0).toISOString(),
  characters: [
    { id: 'character-1', name: 'Character_1', birthDate: '2027-06-21', color: COLORS[0] },
    { id: 'character-2', name: 'Character_2', birthDate: '2027-06-21', color: COLORS[1] },
    { id: 'character-3', name: 'Character_3', birthDate: '2023-03-19', color: COLORS[2] }
  ],
  events: [
    { id: 'event-1', name: 'Event_1', date: '2046-10-10', description: '', color: COLORS[0] },
    { id: 'event-2', name: 'Event_2', date: '2046-03-03', description: '', color: COLORS[1] },
    { id: 'event-3', name: 'Event_3', date: '2046-03-03', description: '', color: COLORS[2] }
  ]
}
