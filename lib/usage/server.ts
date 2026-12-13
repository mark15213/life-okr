import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { config, failure, hash, READ, WRITE, validOrigin, type Query } from './common';
import { readSchema, readUsage, syncSchema, syncUsage } from './records';

function result(value: Record<string, unknown>) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent: value };
}

function problem(text: string) {
  return { isError: true, content: [{ type: 'text' as const, text }] };
}

export async function handleMcp(db: Query, req: Request) {
  const cfg = config();
  if (!cfg) return failure(404, 'disabled');
  if (!validOrigin(req, cfg)) return failure(403, 'invalid_origin');
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const bearer = req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i);
  const [grant] = bearer ? await db(`SELECT owner_id, can_write
    FROM hustle_usage_grants WHERE access_hash=$1 AND origin=$2 AND access_until>now()
    AND valid_until>now() AND revoked_at IS NULL`, [hash(bearer[1]), cfg.origin]) : [];
  if (!grant) return new Response(null, { status: 401, headers: {
    'Cache-Control': 'no-store',
    'WWW-Authenticate': `Bearer resource_metadata="${cfg.origin}/.well-known/oauth-protected-resource/api/mcp", scope="${READ} ${WRITE}"`,
  } });

  // No process-wide tool state or client-supplied identity. Register only granted tools.
  const owner = String(grant.owner_id);
  const server = new McpServer({ name: 'hustle-usage', version: '1.0.0' });
  server.registerTool('usage_summary', {
    title: '我的 Token 用量',
    description: '按原始统计日期返回本人已同步的每日 Token 总量。缺失日期代表未上报。',
    inputSchema: readSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ days }) => {
    try { return result(await readUsage(db, owner, days)); }
    catch { return problem('暂时无法查询用量，请稍后重试。'); }
  });
  if (grant.can_write) server.registerTool('usage_sync', {
    title: '同步我的每日 Token 总量',
    description: '仅上报近 30 天的完整日累计值。账号统计优先于本机统计。同一来源重复上报只保留更大的值。禁止上传会话、凭据或估算值。',
    inputSchema: syncSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ entries }) => {
    try {
      const saved = await syncUsage(db, owner, entries);
      return saved ? result(saved) : problem('请检查日期范围和同一天重复的工具。');
    } catch { return problem('同步未完成，请稍后重试。'); }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 32 * 1024,
  });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(req);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } finally { await server.close(); }
}
