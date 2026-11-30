import { defineApiRoute } from '@/initializer/controller'
import { apiOk } from '@/initializer/response'
import { getAuthSessionStatus } from '@/lib/auth/service'

export const runtime = 'nodejs'

export const GET = defineApiRoute('public:auth-session', async ({ request }) => {
  const status = await getAuthSessionStatus(request)
  return apiOk({ session: status })
})
