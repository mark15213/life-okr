import { metadata } from '@/lib/usage/oauth';

export const dynamic = 'force-dynamic';
export function GET() { return metadata('resource'); }
