import { defineApiRoute } from '@/initializer/controller'
import { apiOk } from '@/initializer/response'
import { logoutFromRequest } from '@/lib/auth/service'

export const runtime = 'nodejs'

export const POST = defineApiRoute('public:auth-logout', async ({ request }) => {
  const cookieHeader = await logoutFromRequest(request)
  return apiOk({}, { headers: { 'Set-Cookie': cookieHeader } })
})
