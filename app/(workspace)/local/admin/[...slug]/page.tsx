import { redirect } from 'next/navigation'

const ALLOWED_SECTIONS = new Set(['users', 'groups', 'models', 'oauth', 'skills', 'workspaces', 'governance'])

export default async function LocalAdminSlugRedirectPage({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug } = await params
  if (Array.isArray(slug) && slug.length > 0 && ALLOWED_SECTIONS.has(slug[0])) {
    redirect(`/admin/${slug.map(encodeURIComponent).join('/')}`)
  }
  redirect('/admin/users')
}
