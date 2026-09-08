const MONTHS = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек']

export const monthNames = MONTHS

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function ageAt(birthDate: string, year: number, month: number): string {
  const current = `${year}-${String(month).padStart(2, '0')}-01`
  if (current < birthDate) return 'ещё не родился'

  const [birthYear, birthMonth, birthDay] = birthDate.split('-').map(Number)
  let years = year - birthYear
  let months = month - birthMonth
  if (1 < birthDay) months -= 1
  if (months < 0) {
    years -= 1
    months += 12
  }
  return `${years} лет, ${months} мес.`
}

export function formatDate(value: string): string {
  const [year, month, day] = value.split('-')
  return `${day}.${month}.${year}`
}

export function eventPosition(value: string): number {
  const [, month, day] = value.split('-').map(Number)
  const approximateDay = (month - 1) * 30.44 + day - 1
  return Math.max(0, Math.min(100, (approximateDay / 364.28) * 100))
}
