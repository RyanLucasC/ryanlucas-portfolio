// Cloudflare Pages Function: /api/chat
// Precisa de um binding do Workers AI chamado "AI" (Pages > Settings > Bindings).
// Sem o binding, o GET responde 503 e o site simplesmente não mostra o assistente.
import { LIMITS, MODELS, buildMessages, createLimiter, parseBody, tokenOf, translateStream, visitorKey } from '../../src/lib/assistant.mjs';

const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });

const allow = createLimiter();

// O normal é o Workers AI devolver um stream. Se algum modelo devolver a resposta inteira, vira um stream de um evento só.
function asStream(result) {
  if (typeof result?.getReader === 'function') return result;
  const text = tokenOf(result);
  if (!text) throw new Error('resposta vazia');
  const line = new TextEncoder().encode(`data: ${JSON.stringify({ response: text })}\n\n`);
  return new ReadableStream({
    start(controller) {
      controller.enqueue(line);
      controller.close();
    },
  });
}

// O widget consulta isto antes de aparecer.
export const onRequestGet = ({ env }) => (env.AI ? json({ ok: true }) : json({ ok: false }, 503));

export async function onRequestPost({ request, env }) {
  if (!env.AI) return json({ error: 'unavailable' }, 503);

  // Só o próprio site chama a API. Navegadores sempre mandam Origin num POST via fetch.
  if (request.headers.get('Origin') !== new URL(request.url).origin) return json({ error: 'forbidden' }, 403);
  if (!(request.headers.get('Content-Type') ?? '').startsWith('application/json')) return json({ error: 'bad_request' }, 415);

  const declared = Number(request.headers.get('Content-Length') ?? 0);
  if (declared > LIMITS.bodyBytes) return json({ error: 'too_large' }, 413);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > LIMITS.bodyBytes) return json({ error: 'too_large' }, 413);

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const chat = parseBody(body);
  if (!chat) return json({ error: 'bad_request' }, 400);

  const key = await visitorKey(request.headers.get('CF-Connecting-IP'));
  if (!allow(key)) return json({ error: 'rate_limited' }, 429, { 'Retry-After': '60' });

  const input = { messages: buildMessages(chat), stream: true, max_completion_tokens: LIMITS.outputTokens, temperature: 0.3 };
  for (const model of MODELS) {
    try {
      const upstream = asStream(await env.AI.run(model, input));
      return new Response(upstream.pipeThrough(translateStream()), {
        headers: { ...BASE_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    } catch (error) {
      // Sem o texto da conversa no log: só o modelo e o motivo. Cota diária esgotada também cai aqui.
      console.error(`chat: ${model} falhou`, error?.message);
    }
  }
  return json({ error: 'model' }, 502);
}
