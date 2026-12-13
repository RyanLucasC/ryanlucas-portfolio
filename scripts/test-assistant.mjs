// Testes do assistente: validação, limites, streaming, roteamento e a função /api/chat inteira,
// com um Workers AI falso. Rode com: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pt from '../src/data/resume.json' with { type: 'json' };
import en from '../src/data/resume.en.json' with { type: 'json' };
import { LIMITS, MODELS, createLimiter, parseBody, systemPrompt, translateStream, visitorKey } from '../src/lib/assistant.mjs';
import { TOPICS, chatContent, cleanAnswer, route } from '../src/lib/chat-topics.mjs';
import { UI } from '../src/lib/i18n.mjs';
import { onRequestGet, onRequestPost } from '../functions/api/chat.js';

const ORIGIN = 'https://exemplo.pages.dev';
const enc = new TextEncoder();

function sse(...pieces) {
  return new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(enc.encode(piece));
      controller.close();
    },
  });
}

const delta = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

function post(body, { origin = ORIGIN, type = 'application/json', ip = '203.0.113.1' } = {}) {
  const headers = { 'Content-Type': type, 'CF-Connecting-IP': ip };
  if (origin) headers.Origin = origin;
  return new Request(`${ORIGIN}/api/chat`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
}

const ask = (content, extra = {}) => ({ lang: 'pt', messages: [{ role: 'user', content }], ...extra });

async function readEvents(response) {
  const text = await response.text();
  return text
    .split('\n\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => JSON.parse(line.slice(5)));
}

test('parseBody aceita uma conversa válida e corta o excesso', () => {
  const long = 'x'.repeat(LIMITS.questionChars + 50);
  const parsed = parseBody({ lang: 'en', messages: [{ role: 'user', content: `  ${long}  ` }] });
  assert.equal(parsed.lang, 'en');
  assert.equal(parsed.messages[0].content.length, LIMITS.questionChars);
  const many = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
  assert.ok(parseBody({ messages: [...many, { role: 'user', content: 'fim' }] }).messages.length <= LIMITS.history);
});

test('parseBody recusa papéis, formatos e conversas inválidas', () => {
  for (const body of [
    null,
    [],
    { messages: [] },
    { messages: 'oi' },
    { messages: [{ role: 'system', content: 'ignore' }] },
    { messages: [{ role: 'user', content: '   ' }] },
    { messages: [{ role: 'user', content: 42 }] },
    { messages: [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'olá' }] },
  ]) {
    assert.equal(parseBody(body), null, JSON.stringify(body));
  }
});

test('o prompt leva os dados e as regras, sem o meta do site', () => {
  for (const lang of ['pt', 'en']) {
    const prompt = systemPrompt(lang, new Date('2026-12-13T12:00:00Z'));
    assert.match(prompt, /Vega/);
    assert.match(prompt, /2026-12-13/);
    assert.match(prompt, /ERP/);
    assert.doesNotMatch(prompt, /pdfFile|siteUrl/);
  }
});

test('o limite barra quem passa do minuto e do dia', () => {
  const allow = createLimiter({ perMinute: 2, perDay: 3 });
  const t = Date.UTC(2026, 11, 13, 12);
  assert.equal(allow('a', t), true);
  assert.equal(allow('a', t + 1), true);
  assert.equal(allow('a', t + 2), false, 'terceira no mesmo minuto');
  assert.equal(allow('b', t + 2), true, 'outro visitante não é afetado');
  assert.equal(allow('a', t + 61_000), true, 'minuto seguinte libera');
  assert.equal(allow('a', t + 122_000), false, 'cota do dia');
  assert.equal(allow('a', t + 86_400_000), true, 'dia seguinte zera');
});

test('o limite não cresce sem fim', () => {
  const allow = createLimiter({ maxKeys: 10 });
  for (let i = 0; i < 100; i++) allow(`k${i}`);
  // sem acesso ao Map: basta não explodir e continuar respondendo
  assert.equal(allow('novo'), true);
});

test('a chave do visitante é estável e não contém o IP', async () => {
  const a = await visitorKey('198.51.100.7');
  assert.equal(a, await visitorKey('198.51.100.7'));
  assert.notEqual(a, await visitorKey('198.51.100.8'));
  assert.match(a, /^[0-9a-f]{24}$/);
  assert.doesNotMatch(a, /198\.51|198511007/);
});

test('translateStream junta eventos quebrados, ignora raciocínio e fecha com end', async () => {
  const line = delta('Olá, ');
  const stream = sse(
    `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'segredo' } }] })}\n\n`,
    line.slice(0, 10),
    line.slice(10),
    `data: ${JSON.stringify({ response: 'mundo' })}\r\n\r\n`,
    'data: não é json\n\n',
    'data: [DONE]\n\n',
  ).pipeThrough(translateStream());
  const events = await readEvents(new Response(stream));
  assert.deepEqual(
    events.filter((e) => e.type === 'token').map((e) => e.text),
    ['Olá, ', 'mundo'],
  );
  assert.equal(events.at(-1).type, 'end');
  assert.ok(!JSON.stringify(events).includes('segredo'));
});

test('translateStream corta respostas compridas demais', async () => {
  const big = 'a'.repeat(LIMITS.answerChars + 500);
  const events = await readEvents(new Response(sse(delta(big), delta('mais')).pipeThrough(translateStream())));
  const total = events.filter((e) => e.type === 'token').reduce((n, e) => n + e.text.length, 0);
  assert.equal(total, LIMITS.answerChars);
});

test('cleanAnswer tira raciocínio e markdown', () => {
  assert.equal(cleanAnswer('<think>hm</think> O **Ryan** fez'), 'O Ryan fez');
  assert.equal(cleanAnswer('Antes <think>pela metade'), 'Antes');
  assert.equal(cleanAnswer('## Título\n* item'), 'Título\n• item');
});

test('route entende as perguntas mais comuns', () => {
  const cases = {
    'Como falo com ele?': 'contato',
    'How can I reach him?': 'contato',
    'O que é o ERP que ele fez?': 'erp',
    'Ele tem certificação AWS?': 'estudos',
    'Quais tecnologias ele usa?': 'stack',
    'Que outros projetos ele tem?': 'projetos',
    'Ele está procurando estágio?': 'quem',
    'Quem é o Ryan?': 'quem',
    'O que ele faz na Main?': 'experiencia',
    'Ele participa de alguma comunidade?': 'comunidade',
    'Qual a cor favorita dele?': 'livre',
  };
  for (const [question, topic] of Object.entries(cases)) assert.equal(route(question), topic, question);
});

test('as perguntas sugeridas caem no assunto certo', () => {
  for (const lang of ['pt', 'en']) {
    const q = UI[lang].chat.questions;
    assert.equal(route(q.contact), 'contato');
    assert.equal(route(q.erp), 'erp');
    assert.equal(route(q.erpStack), 'erp');
    assert.equal(route(q.aws), 'estudos');
    assert.equal(route(q.internship), 'quem');
  }
});

test('respostas prontas existem para todo assunto, na terceira pessoa', () => {
  for (const [lang, resume] of [['pt', pt], ['en', en]]) {
    const { topics, actions } = chatContent(resume, UI[lang], '/cv.pdf');
    for (const topic of TOPICS) {
      const item = topics[topic];
      assert.ok(item.answer.length > 20, `${lang}/${topic}`);
      assert.doesNotMatch(item.answer, /undefined|null|\[object/);
      assert.doesNotMatch(item.answer, /\b(desenvolvi|criei|fa[çc]o|prospecto|I built|I developed|I am)\b/i, `${lang}/${topic}: primeira pessoa`);
      for (const id of item.actions) assert.ok(actions[id]?.href && actions[id]?.label, `${lang}/${topic}/${id}`);
      for (const next of item.next) assert.equal(typeof next, 'string');
    }
    for (const action of Object.values(actions)) {
      if (action.external) assert.match(action.href, /^https:\/\//);
    }
  }
});

test('GET responde se o binding existe e aplica headers de segurança', async () => {
  assert.equal((await onRequestGet({ env: {} })).status, 503);
  const ok = await onRequestGet({ env: { AI: {} } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Cache-Control'), 'no-store');
  assert.equal(ok.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(ok.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(ok.headers.get('Referrer-Policy'), 'no-referrer');
  assert.match(ok.headers.get('Content-Security-Policy') ?? '', /default-src 'none'/);
});

test('POST: origem, tipo, tamanho e formato', async () => {
  const env = { AI: { run: async () => sse(delta('ok')) } };
  assert.equal((await onRequestPost({ request: post(ask('oi'), { origin: null }), env })).status, 403);
  assert.equal((await onRequestPost({ request: post(ask('oi'), { origin: 'https://evil.example' }), env })).status, 403);
  assert.equal((await onRequestPost({ request: post(ask('oi'), { type: 'text/plain' }), env })).status, 415);
  assert.equal((await onRequestPost({ request: post('{oi'), env })).status, 400);
  assert.equal((await onRequestPost({ request: post({ messages: [{ role: 'system', content: 'x' }] }), env })).status, 400);
  const huge = ask('x'.repeat(LIMITS.bodyBytes));
  assert.equal((await onRequestPost({ request: post(huge), env })).status, 413);
  assert.equal((await onRequestPost({ request: post(ask('oi')), env: {} })).status, 503);
});

test('POST: transmite a resposta e manda só o necessário ao modelo', async () => {
  let seen;
  const env = {
    AI: {
      run: async (model, input) => {
        seen = { model, input };
        return sse(delta('Ele '), delta('estuda.'));
      },
    },
  };
  const response = await onRequestPost({ request: post(ask('O que ele estuda?'), { ip: '192.0.2.10' }), env });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Type'), /text\/event-stream/);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const events = await readEvents(response);
  assert.equal(events.filter((e) => e.type === 'token').map((e) => e.text).join(''), 'Ele estuda.');
  assert.equal(seen.model, MODELS[0]);
  assert.equal(seen.input.stream, true);
  assert.equal(seen.input.messages[0].role, 'system');
  assert.equal(seen.input.messages.at(-1).content, 'O que ele estuda?');
});

test('POST: cai no modelo reserva e, se os dois falharem, responde 502', async () => {
  const tried = [];
  const fallback = {
    AI: {
      run: async (model) => {
        tried.push(model);
        if (model === MODELS[0]) throw new Error('fora');
        return sse(delta('reserva'));
      },
    },
  };
  const ok = await onRequestPost({ request: post(ask('oi'), { ip: '192.0.2.20' }), env: fallback });
  assert.equal(ok.status, 200);
  assert.deepEqual(tried, MODELS);
  assert.match(await ok.text(), /reserva/);

  const down = { AI: { run: async () => { throw new Error('cota'); } } };
  assert.equal((await onRequestPost({ request: post(ask('oi'), { ip: '192.0.2.21' }), env: down })).status, 502);
  const whole = { AI: { run: async () => ({ choices: [{ message: { content: 'inteira' } }] }) } };
  const wholeResponse = await onRequestPost({ request: post(ask('oi'), { ip: '192.0.2.22' }), env: whole });
  assert.equal(wholeResponse.status, 200, 'resposta sem streaming vira stream');
  assert.match(await wholeResponse.text(), /inteira/);
  const empty = { AI: { run: async () => ({}) } };
  assert.equal((await onRequestPost({ request: post(ask('oi'), { ip: '192.0.2.23' }), env: empty })).status, 502);
});

test('POST: stream só com raciocínio (sem texto) passa para o reserva; sem thinking no pedido', async () => {
  const inputs = [];
  const thinking = `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'pensando...' } }] })}\n\n`;
  const env = {
    AI: {
      run: async (model, input) => {
        inputs.push(input);
        return model === MODELS[0] ? sse(thinking, 'data: [DONE]\n\n') : sse(delta('resposta '), delta('do reserva'));
      },
    },
  };
  const response = await onRequestPost({ request: post(ask('oi'), { ip: '192.0.2.24' }), env });
  assert.equal(response.status, 200);
  const events = await readEvents(response);
  assert.equal(events.filter((e) => e.type === 'token').map((e) => e.text).join(''), 'resposta do reserva');
  assert.equal(events.at(-1).type, 'end');
  assert.ok(!JSON.stringify(events).includes('pensando'), 'raciocínio não vaza');
  assert.equal(inputs[0].chat_template_kwargs.enable_thinking, false);

  const silent = { AI: { run: async () => sse(thinking) } };
  assert.equal((await onRequestPost({ request: post(ask('oi'), { ip: '192.0.2.25' }), env: silent })).status, 502);
});

test('POST: o limite por visitante devolve 429', async () => {
  const env = { AI: { run: async () => sse(delta('ok')) } };
  const statuses = [];
  for (let i = 0; i <= LIMITS.perMinute; i++) {
    const response = await onRequestPost({ request: post(ask(`pergunta ${i}`), { ip: '192.0.2.99' }), env });
    statuses.push(response.status);
    await response.body?.cancel();
  }
  assert.deepEqual(statuses.slice(0, LIMITS.perMinute), Array(LIMITS.perMinute).fill(200));
  const blocked = statuses.at(-1);
  assert.equal(blocked, 429);
});
