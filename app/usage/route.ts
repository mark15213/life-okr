// Bookmarks and older clients should land on the existing dashboard.
export function GET() {
  return new Response(null, { status: 307, headers: {
    Location: '/#ai-usage', 'Cache-Control': 'no-store',
  } });
}
