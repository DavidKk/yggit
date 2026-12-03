import { packApiRouteResult, packApiRouteThrown } from '@/initializer/response'
import type { ApiRouteHandler, ApiRouteHandlerResult, DefaultRouteContext, ExistingRouteHandler } from '@/initializer/types'
import { assertAuthorizedRequest } from '@/lib/auth/service'
import { assertApiAccessAllowed } from '@/lib/security/same-origin'

export type { ApiRouteHandler, ApiRouteHandlerResult, DefaultRouteContext, ExistingRouteHandler } from '@/initializer/types'

export function defineApiRoute<TContext = DefaultRouteContext>(policyId: string, handler: ApiRouteHandler<TContext>): ExistingRouteHandler<TContext> {
  return async (request, context) => {
    try {
      const denied = assertApiAccessAllowed(request, policyId)
      if (denied) return denied
      await assertAuthorizedRequest(request, policyId)
      const result: ApiRouteHandlerResult = await handler({ request, context })
      return packApiRouteResult(result)
    } catch (error) {
      return packApiRouteThrown(error)
    }
  }
}
