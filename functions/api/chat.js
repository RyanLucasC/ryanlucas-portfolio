// Cloudflare Pages Function: /api/chat
// Precisa de um binding do Workers AI chamado "AI" (Pages > Settings > Bindings).
// Sem o binding, o GET responde 503 e o site simplesmente não mostra o assistente.
import { LIMITS, MODELS, buildMessages, createLimiter, parseBody, tokenOf, translateStream, visitorKey } from '../../src/lib/assistant.mjs';

const BASE_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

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

// Lê o stream já traduzido até o primeiro trecho de resposta. Cada chunk é um evento inteiro.
// Se o modelo terminar sem texto (por exemplo, gastou tudo raciocinando), devolve null e o próximo modelo tenta.
async function withFirstToken(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const pending = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return null;
    const event = decoder.decode(value);
    if (event.includes('"type":"end"')) {
      await reader.cancel();
      return null;
    }
    pending.push(value);
    if (event.includes('"type":"token"')) break;
  }
  return new ReadableStream({
    start(controller) {
      for (const chunk of pending) controller.enqueue(chunk);
    },
    async pull(controller) {
      const { value, done } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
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

  const input = {
    messages: buildMessages(chat),
    stream: true,
    max_completion_tokens: LIMITS.outputTokens,
    temperature: 0.3,
    // Gemma 4 e GLM 4.7 raciocinam antes de responder; aqui isso só gasta tokens e pode deixar a resposta vazia.
    chat_template_kwargs: { enable_thinking: false },
  };
  for (const model of MODELS) {
    try {
      const answer = await withFirstToken(asStream(await env.AI.run(model, input)).pipeThrough(translateStream()));
      if (!answer) throw new Error('terminou sem texto');
      return new Response(answer, {
        headers: { ...BASE_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8' },
      });
    } catch (error) {
      // Sem o texto da conversa no log: só o modelo e o motivo. Cota diária esgotada também cai aqui.
      console.error(`chat: ${model} falhou`, error?.message);
    }
  }
  return json({ error: 'model' }, 502);
}
