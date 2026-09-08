import { createClient, type Session } from '@supabase/supabase-js'
import type { TimelineDocument } from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

export const cloudConfigured = Boolean(url && key && !url.includes('YOUR_PROJECT_ID'))
export const supabase = cloudConfigured ? createClient(url!, key!) : null

export async function currentSession(): Promise<Session | null> {
  if (!supabase) return null
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  return data.session
}

export async function sendMagicLink(email: string): Promise<void> {
  if (!supabase) throw new Error('Supabase не настроен')
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: window.location.origin }
  })
  if (error) throw error
}

export async function signOut(): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export async function uploadDocument(document: TimelineDocument): Promise<void> {
  if (!supabase) throw new Error('Supabase не настроен')
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user) throw userError ?? new Error('Войдите в аккаунт')
  const { error } = await supabase.from('timeline_documents').upsert({
    user_id: userData.user.id,
    data: document,
    updated_at: new Date().toISOString()
  })
  if (error) throw error
}

export async function downloadDocument(): Promise<TimelineDocument | null> {
  if (!supabase) throw new Error('Supabase не настроен')
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user) throw userError ?? new Error('Войдите в аккаунт')
  const { data, error } = await supabase
    .from('timeline_documents')
    .select('data')
    .eq('user_id', userData.user.id)
    .maybeSingle()
  if (error) throw error
  return (data?.data as TimelineDocument | undefined) ?? null
}
