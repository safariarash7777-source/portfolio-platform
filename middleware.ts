import { createServerClient } from '@supabase/ssr'

import { NextResponse, type NextRequest } from 'next/server'
import { accountEntryHref } from './components/account/returnPath'
import { authSessionFailure } from './lib/auth/session-error'

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname
  const pilot = process.env.NEXT_PUBLIC_PILOT_562 === 'isolated'
  const finance = pilot && /^\/api\/(portfolio\/(holdings(?:\/scope)?|debts)|personal-finance\/(cash-flow|installments))\/?$/.test(path)
  if (pilot) {
    if (request.headers.get('host') !== new URL(process.env.NEXT_PUBLIC_APP_URL!).host ||
        !finance && !/^\/(dashboard(?:\/holdings|\/cashflow)?|admin\/services|api\/service-center(?:\/content)?)\/?$/.test(path)) {
      return new NextResponse(null, {status:404})
    }
  }
  if (!finance && (path.startsWith('/api/') || path.startsWith('/auth/'))) return NextResponse.next()
  let supabaseResponse = NextResponse.next({ request })

  const controller = new AbortController()

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: (input, init) => fetch(input, { ...init, signal: controller.signal }) },
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet) {
          if (controller.signal.aborted) return
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options))
        },
      },
    }
  )

  const { pathname } = request.nextUrl
  // Auth may refresh cookies during getUser even when the eventual result is a
  // redirect. Preserve those updates; dropping them can repeat refresh/failures.
  const redirect = (path: string) => {
    const response = NextResponse.redirect(new URL(path, request.url))
    supabaseResponse.cookies.getAll().forEach(cookie => response.cookies.set(cookie))
    return response
  }

  const deny = (status: number) => NextResponse.json({error: "دسترسی به پرونده تأیید نشد."}, {status, headers: {"Cache-Control":"no-store"}})
  const unavailable = () => finance ? deny(503) : redirect(accountEntryHref('/login', pathname + request.nextUrl.search) + '&error=auth_unavailable')
  const runGate = async () => {
  const { data: { user }, error } = await supabase.auth.getUser()
  const authFailure = authSessionFailure(error)
  if (authFailure === 503) return unavailable()
  if (finance && (!user || authFailure === 401)) return deny(401)
  if (authFailure === 401) return redirect(accountEntryHref('/login', pathname + request.nextUrl.search))

  const isProtected = pathname.startsWith('/dashboard') || pathname.startsWith('/admin') || pathname.startsWith('/terminal')
  if (isProtected && !user) {
    return redirect(accountEntryHref('/login', pathname + request.nextUrl.search))
  }

  if (pilot && user && (finance || pathname.startsWith('/dashboard'))) {
    const { data: profile, error: roleError } = await supabase.from('profiles')
      .select('role').eq('id', user.id).maybeSingle()
    if (roleError || !profile) return unavailable()
    if (profile.role === 'admin') return finance ? deny(403) : redirect('/admin/services')
    if (profile.role !== 'user') return deny(403)
  }

  // Admin gate — DB-backed (single source of truth)
  if (pathname.startsWith('/admin') && user) {
    const { data: profile, error: roleError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle()
    if (roleError) return unavailable()
    if (profile?.role !== 'admin') {
      return redirect('/dashboard')
    }
  }

  // Terminal gate — دسترسی کامل: ادمین یا entitlement فعّال (مشاوره/وبینار)
  // هم‌خوان با lib/access.ts و layout ترمینال؛ مشتری «۳ ماه دسترسی کامل» باید عبور کند
  if (pathname.startsWith('/terminal') && user) {
    const { data: profile, error: roleError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle()
    if (roleError) return unavailable()
    if (profile?.role !== 'admin') {
      let entitled = false
      try {
        const nowIso = new Date().toISOString()
        const { data: ents, error } = await supabase
          .from('entitlements')
          .select('id')
          .eq('user_id', user.id)

          .is('revoked_at', null)
          .lte('starts_at', nowIso)
          .gt('expires_at', nowIso)
          .limit(1)
        if (error) return unavailable()
        entitled = !!ents && ents.length > 0
      } catch {
        return unavailable()
      }
      if (!entitled) {
        return redirect('/dashboard')
      }
    }
  }

  return supabaseResponse
  }
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    // Bound the entire gate, including SDK refresh retries and role reads.
    return await Promise.race([runGate(), new Promise<NextResponse>(resolve => {
      deadline = setTimeout(() => { controller.abort(); resolve(unavailable()) }, 8000)
    })])
  } catch {
    return unavailable()
  } finally {
    if (deadline) clearTimeout(deadline)
  }
}

export const config = {
  runtime: 'nodejs',
  matcher: ['/dashboard/:path*', '/admin/:path*', '/terminal/:path*', '/api/:path*', '/auth/:path*'],
}
