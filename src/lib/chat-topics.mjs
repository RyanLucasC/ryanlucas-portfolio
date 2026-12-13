// Assuntos do assistente: para cada pergunta, escolhe botões de ação, próximas sugestões
// e uma resposta pronta, montada a partir dos dados, para quando a IA não responder.
// Roda no build (Chat.astro) e no navegador (roteamento); testado em scripts/test-assistant.mjs.

// A ordem importa: o primeiro assunto que casar vence.
const ROUTES = [
  ['contato', /(contato|e-?mail|fal(a|ar|o) com|linkedin|whats|telefone|contrat|contact|reach|phone|get in touch)/],
  ['erp', /(\berp\b|frota|caminh|rr transportes|terraplan|fleet|truck)/],
  ['comunidade', /(cncf|cloud native|comunidade|evento|meetup|community|event)/],
  ['estudos', /(certific|estud|curso|roadmap|faculdade|\buem\b|graduac|formac|pibic|pesquisa|study|studies|course|degree|universit|research|college)/],
  ['stack', /(tecnolog|stack|linguag|ferrament|python|\bsql\b|fastapi|javascript|\baws\b|cloud|docker|tech|language|tool)/],
  ['projetos', /(projet|portfolio|github|codigo|sistema|project|code|built|build)/],
  ['experiencia', /(experien|trabalh|carreira|emprego|empresa|\bmain\b|cargo|career|work|job|company|role)/],
  ['quem', /(quem|sobre ele|estagio|vaga|oportunidad|procur|disponiv|who|about|intern|looking|available|hire|hiring)/],
];

const normalize = (text) =>
  String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

export function route(text) {
  const s = normalize(text);
  for (const [topic, re] of ROUTES) if (re.test(s)) return topic;
  return 'livre';
}

export const TOPICS = ['quem', 'erp', 'projetos', 'stack', 'estudos', 'experiencia', 'comunidade', 'contato', 'livre'];

const ACTIONS = {
  quem: ['curriculo', 'linkedin'],
  erp: ['erp', 'projetos'],
  projetos: ['projetos', 'github'],
  stack: ['stack', 'projetos'],
  estudos: ['roadmap'],
  experiencia: ['experiencia', 'curriculo'],
  comunidade: ['experiencia'],
  contato: ['email', 'linkedin'],
  livre: ['curriculo'],
};

// Próximas perguntas sugeridas, por chave de t.chat.questions.
const NEXT = {
  quem: ['erp', 'stack'],
  erp: ['erpStack', 'projects'],
  projetos: ['erp', 'stack'],
  stack: ['aws', 'projects'],
  estudos: ['internship', 'contact'],
  experiencia: ['erp', 'contact'],
  comunidade: ['studies', 'contact'],
  contato: ['internship', 'who'],
  livre: ['who', 'erp'],
};

const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const lastSentence = (s) => s.trim().split(/(?<=\.)\s+/).at(-1);
const list = (items, and) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${and} ${items.at(-1)}`);

// Respostas prontas: só fatos dos dados, na terceira pessoa.
function canned(resume, lang) {
  const { person, contact, about, stack, projects, experience, leadership, education, certifications } = resume;
  const erp = projects[0];
  const linkedin = contact.links.find((l) => l.label === 'LinkedIn');
  const current = experience.slice(0, 2).map((e) => `${e.role} (${e.company})`);
  const studying = certifications.filter((c) => c.status === 'doing').map((c) => c.name);
  const school = education[0];
  const community = leadership[0];
  const groups = stack.map((g) => `${g.group}: ${g.items.join(', ')}`).join('; ');
  if (lang === 'en') {
    return {
      quem: `Ryan is a ${lowerFirst(about.summary[0])} ${person.seeking}`,
      erp: `It is the ${erp.name} built for ${erp.context}, now in production. ${lastSentence(erp.summary)} The case study shows the screens and the decisions behind them.`,
      projetos: `The highlights are ${list(projects.map((p) => `${p.name} (${p.context})`), 'and')}. The details are in the Projects section.`,
      stack: `${groups}.`,
      estudos: `He is studying ${school.course} at ${school.school} (${school.period})${studying.length ? ` and preparing for the ${list(studying, 'and')}` : ''}. The full study path is in the Roadmap.`,
      experiencia: `Right now: ${list(current, 'and')}. The full history is in the Experience section.`,
      comunidade: `He is ${lowerFirst(community.role)} of ${community.company} (${community.period}), the local CNCF community.`,
      contato: `The most direct way is email: ${contact.email}. He is also on LinkedIn (${linkedin?.handle}).`,
      livre: `I can't generate an AI answer right now, but the full resume is on this page and as a PDF. You can also email him at ${contact.email}.`,
    };
  }
  return {
    quem: `O Ryan é ${lowerFirst(about.summary[0])} ${person.seeking}`,
    erp: `É o ${erp.name}, feito para a ${erp.context} e já em produção. ${lastSentence(erp.summary)} O estudo de caso mostra as telas e as decisões.`,
    projetos: `Os destaques são ${list(projects.map((p) => `${p.name} (${p.context})`), 'e')}. Os detalhes estão na seção Projetos.`,
    stack: `${groups}.`,
    estudos: `Ele cursa ${school.course} na ${school.school} (${school.period})${studying.length ? ` e se prepara para a ${list(studying, 'e')}` : ''}. A trilha completa está no Roadmap.`,
    experiencia: `Hoje: ${list(current, 'e')}. A trajetória completa está na seção Experiência.`,
    comunidade: `Ele é ${lowerFirst(community.role)} do ${community.company} (${community.period}), a comunidade local da CNCF.`,
    contato: `O caminho mais direto é o e-mail ${contact.email}. Ele também está no LinkedIn (${linkedin?.handle}).`,
    livre: `Agora não consigo gerar uma resposta com IA, mas o currículo completo está nesta página e em PDF. Se preferir, escreva para ${contact.email}.`,
  };
}

// Tudo o que o navegador precisa, já resolvido para um idioma. Vai no HTML como JSON num data-atributo.
export function chatContent(resume, t, pdfHref) {
  const lang = t.htmlLang === 'en' ? 'en' : 'pt';
  const c = t.chat;
  const link = (label) => resume.contact.links.find((l) => l.label === label)?.url;
  const targets = {
    projetos: { href: '#projetos' },
    experiencia: { href: '#experiencia' },
    stack: { href: '#stack' },
    roadmap: { href: '#roadmap' },
    erp: { href: `${t.path}erp/` },
    curriculo: { href: pdfHref, download: true },
    email: { href: `mailto:${resume.contact.email}` },
    linkedin: { href: link('LinkedIn'), external: true },
    github: { href: link('GitHub'), external: true },
  };
  const actions = Object.fromEntries(Object.entries(targets).map(([id, target]) => [id, { ...target, label: c.actions[id] }]));
  const answers = canned(resume, lang);
  const topics = Object.fromEntries(
    TOPICS.map((topic) => [topic, { answer: answers[topic], actions: ACTIONS[topic], next: NEXT[topic].map((key) => c.questions[key]) }]),
  );
  return { topics, actions };
}

// Limpeza do texto que vem do modelo: tira raciocínio vazado e marcação de markdown.
export function cleanAnswer(text) {
  return String(text)
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*[*-]\s+/gm, '• ')
    .replace(/^#+\s*/gm, '')
    .trim();
}
