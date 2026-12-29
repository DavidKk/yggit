import { cookies, headers } from 'next/headers'

import { getAuthSessionStatus } from '@/lib/auth/service'
import type { AuthSessionStatus } from '@/lib/auth/types'

/** Read current SSR request headers + cookies and evaluate session + auth gate status cleanly in Node.js. */
export async function getServerAuthSession(): Promise<{ status: AuthSessionStatus; pathname: string; search: string }> {
  const cookieStore = await cookies()
  const headerList = await headers()
  const reqHeaders = new Headers(headerList)
  const serializedCookies = cookieStore
    .getAll()
    .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
    .join('; ')
  if (serializedCookies) {
    reqHeaders.set('cookie', serializedCookies)
  }
  const pathname = headerList.get('x-yggit-pathname') || '/git'
  const search = headerList.get('x-yggit-search') || ''
  const req = new Request(`http://localhost${pathname.startsWith('/') ? pathname : '/git'}${search}`, { headers: reqHeaders })
  const status = await getAuthSessionStatus(req)
  return { status, pathname, search }
}
