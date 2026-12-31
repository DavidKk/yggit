import { renderWorkdeskRisksSlugPage } from '../../../../workdesk/risks/[...slug]/page'

export default async function LocalWorkdeskRisksSlugPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string[] }>
  searchParams: Promise<{ remote?: string; branch?: string; file?: string; lines?: string }>
}) {
  return renderWorkdeskRisksSlugPage(params, searchParams, 'local')
}
