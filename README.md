# Portfólio · Resume as Code

[**ryanlucascardoso.pages.dev**](https://ryanlucascardoso.pages.dev) · [English version](https://ryanlucascardoso.pages.dev/en/)

[![Prévia do portfólio](https://ryanlucascardoso.pages.dev/generated/og.jpg)](https://ryanlucascardoso.pages.dev)

Meu portfólio e meu currículo em PDF saem do mesmo lugar: um arquivo de dados por idioma. Atualizar a carreira é editar esse arquivo; o build valida o conteúdo, gera o site nos dois idiomas, gera o PDF e publica.

## O problema

Site, currículo e versão em inglês costumam ser mantidos à mão, em lugares diferentes, e logo passam a se contradizer. Aqui não existe cópia para esquecer de atualizar.

## Como foi o processo

1. **Primeiro os dados e as regras.** Antes de cuidar do visual, separei o conteúdo da página e escrevi a validação que bloqueia a publicação quando algo falta em um idioma ou parece sensível.
2. **Depois a assistente.** A Vega responde com base no mesmo arquivo de dados, então não existe um segundo texto para manter.
3. **A publicação falhou quando ela entrou.** A versão anterior continuou no ar. Reproduzi o erro no meu computador: o compilador das funções da Cloudflare não aceitava a importação direta do JSON. Agora o build converte os dados em um módulo JavaScript.
4. **Algumas respostas vinham em branco.** O modelo gastava todo o limite de texto raciocinando. Desliguei essa etapa e, se um modelo terminar sem responder, um segundo assume.

## Resultado

- Site em dois idiomas e currículo em PDF de uma página, atualizados pela mesma edição e publicados a cada push.
- Nota 100 no Lighthouse em desempenho, acessibilidade, boas práticas e SEO, no celular e no computador (medido em 24/12/2026).

## Como funciona

```text
resume.json ─────┐
                 ├─► check-data ─► generate-resume ─► astro build ─► Cloudflare Pages
resume.en.json ──┘   validação     PDF + prévia        site estático   deploy a cada push
                                   generate-clouds
                                   arte ASCII e imagem de compartilhamento
```

## Destaques

- **Validação como portão do build:** telefone, endereço, HTML, credenciais, links sem HTTPS ou status desconhecido reprovam a publicação. As versões em português e inglês precisam ter a mesma estrutura, então nada some de um idioma sem aviso.
- **Currículo em PDF no estilo LaTeX**, gerado com `@react-pdf` e a fonte Computer Modern. A prévia exibida no site é renderizada do próprio PDF, por isso nunca fica desatualizada.
- **Vega, a assistente com IA:** uma Pages Function (`/api/chat`) chama o Workers AI com o próprio `resume.json` como contexto, então ela é instruída a falar só do que está no currículo. Aceita só pedidos do próprio site, limita o tamanho das mensagens e do histórico e não guarda conversas.
- **Segurança:** o conteúdo aparece sem JavaScript; os scripts (Vega, busca e animações) saem como arquivos, sob CSP `default-src 'none'; script-src 'self'`. Cabeçalhos de segurança e foto sem metadados.
- **Acessibilidade:** link para pular ao conteúdo e animações que respeitam `prefers-reduced-motion`.
- **Arte ASCII gerada por código:** nuvens modeladas como volumes 3D iluminados, convertidas em caracteres com cor própria.
- **CI no GitHub Actions** (instalação limpa, `npm audit`, testes e build) e deploy contínuo no Cloudflare Pages.

## Stack

| Área | Tecnologias |
| --- | --- |
| Site | Astro, Tailwind CSS |
| Geração | Node.js, React (`@react-pdf`), pdf.js, Canvas |
| Infra | GitHub Actions, Cloudflare Pages, Pages Functions, Workers AI |

## Rodar localmente

```bash
npm install
npm run dev     # valida os dados, gera PDF e imagens e abre http://localhost:4321
npm run build   # gera a versão de produção em dist/
npm test        # testes do assistente (validação, limites, streaming, roteamento e a função inteira)
```

### Assistente com IA

O assistente usa o binding do Workers AI `AI`, declarado no `wrangler.toml` (o build do Cloudflare Pages lê esse arquivo, então não há nada a configurar no painel). Sem ele, `/api/chat` responde 503 e o botão do assistente não aparece. No `astro dev` a função não roda, então o botão também fica escondido.

O modelo fica em `src/lib/assistant.mjs` (`MODEL`). No plano gratuito do Workers, a cota diária de neurons é o teto: quando acaba, a Vega usa respostas prontas até o dia seguinte, sem gerar cobrança.

## Estrutura

| Caminho | Conteúdo |
| --- | --- |
| `src/data/` | `resume.json` e `resume.en.json`, a fonte de todo o conteúdo |
| `src/components/` | Página e componentes (cartões de projeto, tabelas, Vega, busca e céu ASCII) |
| `src/lib/` | Textos fixos de cada idioma, vocabulário de status e prompt do assistente |
| `functions/api/chat.js` | Pages Function do assistente (Workers AI) |
| `scripts/` | Validação, geração do PDF e da arte ASCII |
| `public/_headers` | CSP e cabeçalhos de segurança |
