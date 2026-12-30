import { canImportPasscode } from '@/lib/first-login';
import { NextResponse } from 'next/server';
import { hasValidAuthSession } from '@/lib/auth';

export async function GET(request: Request) {
  const authenticated = hasValidAuthSession(request);
  const headers = { 'Cache-Control': 'private, no-store' };
  // The reverse proxy needs a status code. Existing clients consume the JSON form.
  if (request.headers.get('X-Hustle-Check') === 'session') {
    return new NextResponse(null, { status: authenticated ? 204 : 401, headers });
  }
  if (!authenticated && process.env.HUSTLE_LOGIN_DIR) {
    return canImportPasscode().then(canImport => NextResponse.json({ authenticated, canImport }, { headers }));
  }
  return NextResponse.json({ authenticated }, { headers });
}
