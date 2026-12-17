# Design: Migração do frontend vanilla JS → Alpine.js (build CSP)

**Data:** 16/12/2026
**Origem:** `docs/PLANO-MIGRACAO-ALPINE.md` (revisado contra o código e corrigido na mesma data)
**Repo:** GrindX-Alpine (init limpo; repo `GrindX` congelado como histórico — nenhuma alteração nele)

## Intent e porquê

O frontend do GrindX é vanilla JS puro (~4.800 linhas de controllers), módulos via iframe,
zero frameworks e zero build/npm. A motivação não é o presente — é **definir o padrão antes da
curva de crescimento**: só 3 módulos customizados (externos ao base) precisam de reenquadramento,
e há muitos módulos por criar. Todo módulo novo deve nascer reativo por padrão, sem a fricção de
`bindEvents`/`getElementById`/render manual.

O bloqueio técnico: a CSP do nginx (`apps/frontend-webapp/nginx.conf:28`) é
`script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com`, **sem `unsafe-eval`** — o Alpine
padrão usa `new Function()` e não roda. Solução: **build oficial `@alpinejs/csp`**
(`dist/cdn.min.js`, ~20KB), vendored em `shared/`, sem `eval`/`new Function`. A CSP fica intacta.
**Containers/nginx estão fora de uso no momento** (precisam de mais testes) — a CSP é o
estado-alvo do deploy futuro; o build CSP mantém o frontend pronto para ele desde já.

**Payoff de segurança:** o fix de XSS da revisão de dez/2026 (C-03, ~15 sinks de `innerHTML`
corrigidos com `window.grindx.escapeHtml`) torna-se permanente — `x-text` escapa por padrão e
`x-html` é proibido no padrão.

## Goals

- Migrar o frontend (`apps/frontend-webapp`) para Alpine.js build CSP, mantendo a CSP do nginx intacta.
- Controllers sobrevivem como classes ES; a lógica fica no `script.js`, o HTML ganha templates
  declarativos (`x-for`/`x-text`/`x-show`/`x-model`).
- Toda a infra que não é view (apiService, inactivity, skinLoader, etc.) permanece inalterada.
- A skill `create-standalone-module` gera módulos novos já no padrão Alpine CSP.
- Zero toolchain: o Alpine é um arquivo vendored commitado, sem npm/build.

## Non-goals

- Os 3 módulos customizados externos (refeitos depois, com a skill nova + fluxo de import).
- Qualquer mudança em backend, API ou CSP.
- SPA routing, migração de token para cookie, ou mudança na arquitetura iframe.
- TypeScript, bundlers, frameworks CSS.

## Anti-goals (falha mesmo funcionando)

- CSP do nginx editada (adicionar `unsafe-eval` = falha).
- Lógica complexa em atributos HTML — viola o espírito do build CSP; lógica vira getter/método.
- `x-html` em qualquer template.
- Cores/fontes fixas no frontend (sempre `var(--…)` — design system Glassmorphism).

## Constraints

- Sem npm/build: `@alpinejs/csp` vendored em `apps/frontend-webapp/shared/alpine-csp.min.js` (commitado).
- CSP: `'self'` cobre o arquivo vendored; nenhuma alteração no nginx.
- PWA: qualquer mudança em asset precacheado exige bump de `CACHE` no `sw.js` — `cache.addAll`
  é atômico, um asset 404 derruba o install do Service Worker.
- Ordem de scripts canônica (abaixo) em todo `index.html` de módulo.
- Versionamento mantém a versão atual do sistema (`APP_VERSION`), sem reset.

---

# Parte 1 — O Padrão (estável; não depende do piloto)

## Expressões do build CSP em templates

O build CSP avalia expressões de atributo sem `eval`/`new Function`. Regras:

- ✅ Suportado: literais de objeto/array, operações básicas, atribuições simples (`count++`,
  `count = 0`), `x-model`, chamadas de método, `x-for` com `<template>`, getters.
- ⚠️ **Atribuição a propriedade aninhada em expressão NÃO é suportada** (ex.:
  `x-on:click="form.email = ''"` falha no build CSP) — só o `x-model` lida com paths aninhados.
  Formulários (`users`, `admins`, `structure`) resetam/patcham estado via **método do controller**.
- ❌ Bloqueado: arrow functions, template literals, spread, destructuring, encadeamento complexo,
  globais (`Math`, `JSON`, `document`, `window`) — lógica complexa vira getter/método no controller.
- ❌ `x-html` **proibido** (render com string HTML some de vez).
- ❌ **Diretivas Alpine em `<iframe>` proibidas** — o build CSP recusa avaliar expressões em elemento iframe
  (`Evaluating expressions on an iframe is prohibited`); iframe é imperativo por definição (src/onload via JS).
  Achado do QA do dashboard na Fase 2.
- `x-data` vazio lança warning no build CSP — sempre nomear o componente.

## Contrato do BaseController (Alpine-nativo)

Reescrito em `shared/baseController.js`, sem amarras de compatibilidade:

- Controllers mantêm `init()` — o Alpine chama automaticamente no lifecycle.
- Herdam: `token` (getter lendo `window.grindx.session`), `requireAuth`,
  toasts (`toastSuccess`/`toastWarning`/`toastError`, via `LoadingSpinner.toast`), `setBadgeVersao`.
- Registro em cada `script.js` de módulo:

```js
document.addEventListener('alpine:init', () => {
    Alpine.data('xModule', () => new XController());
});
```

- **Transição (ponte — decisão do autor do design)**: o registro
  `window.grindx.controllers.BaseController` continuou existindo durante toda a migração — os
  módulos ainda não migrados (bootstrap em `DOMContentLoaded`) precisavam dele. **Revisão na
  limpeza da Fase 2:** o registro de CLASSE é **permanente** (sem module system, é a única forma
  de compartilhar a base; todos os controllers a estendem). O que foi eliminado de vez foi o
  bootstrap de INSTÂNCIAS via `DOMContentLoaded` — agora é `Alpine.data`.

## Ordem canônica de scripts (index.html de módulo)

```
config.js → app.js → inactivity.js → constants.js → apiService.js →
baseController.js → validation.js → components/LoadingSpinner.js → script.js → alpine-csp.min.js
```

- `baseController.js` **antes** do `script.js` — os controllers o estendem.
- `script.js` **antes** do `alpine-csp.min.js` — registra o listener `alpine:init` antes do Alpine carregar.
- `DataTable.js`/`FormField.js`/`ReusableModal.js` saem do `index.html` conforme cada módulo migra.
- `dashboard.html` mantém seus includes próprios além dessa ordem (`skinLoader.js`,
  `notificationBridge.js`, `mensagensWidget.js`, `serverLogout.js`).

## Estrutura de um módulo no padrão

- **Controller**: perde `bindEvents`/`getElementById`/`DataTable.render`; estado vira propriedades
  reativas; load/fetch/validação/tratamento de erro intactos.
- **index.html**: `x-data="xModule"` no container raiz + `x-cloak` +
  templates `x-for`/`x-text`/`x-show`/`x-model`.
- **core.css**: adicionar `[x-cloak] { display: none !important; }`.
- **Badge de versão**: `<span class="viz-version" id="viz-version">` no header,
  `this.setBadgeVersao()` no `init()`.

## O que não muda (infra imperativa que o Alpine não substitui)

`apiService.js`, `inactivity.js`, `skinLoader.js`, `serverLogout.js`, `notificationBridge.js`,
`mensagensWidget.js`, `validation.js`, `constants.js`, `config.js`, `widget/widget.js`.

---

# Parte 2 — Aplicação (Fases 0-4; detalhes marcados 🧪 são validados no piloto antes de espalhar)

## Fase 0 — Infraestrutura base

1. Vendor `@alpinejs/csp/dist/cdn.min.js` → `apps/frontend-webapp/shared/alpine-csp.min.js`.
   **Assert no vendor**: o arquivo não contém `new Function` nem `eval(` (o build padrão contém) —
   garante que não vendorizamos o Alpine errado, já que não há CSP real para pegar o erro.
2. `sw.js`: adicionar ao `STATIC_ASSETS` + bump `CACHE` (`grindx-v8` → `grindx-v9`).
3. `core.css`: `[x-cloak]`.
4. BaseController reescrito (contrato da Parte 1).
5. Ordem canônica de scripts aplicada aos arquivos tocados a partir daqui.

## Fase 1 — Piloto: módulo `auditoria` (147 linhas)

Menor módulo com tabela real. Valida o padrão completo: `x-for` na tabela, paginação via métodos,
badge, auth. **Aprovação visual antes de espalhar o padrão.**

**QA no dev server** (containers/nginx fora de uso — sem headers de CSP). Por que isso é suficiente:

- O build CSP rejeita expressões não suportadas **sem precisar de CSP** — o evaluator restrito
  quebra em runtime no dev também (arrow function em template, atribuição aninhada etc.).
  Padrão não-CSP-safe não passa no QA silenciosamente.
- O gap restante (vendorizar o Alpine padrão por engano — funciona no dev, quebra só com CSP)
  é coberto pelo assert estático da Fase 0.
- Quando o deploy via nginx voltar, re-QA visual atrás da CSP real antes de promover.

🧪 Validar aqui: reatividade sobre instâncias de classe (o Alpine envolve a instância em proxy
reativo — getters como `token` que leem `window.grindx.session` devem funcionar; se não funcionarem,
o contrato da Parte 1 muda antes da Fase 2).

## Fase 2 — Todos os módulos padrão

Por linhas (maior → menor): `admin-skins` (1061), `dashboard.js` (808), `structure` (564),
`users` (561), `mensagens` (440), `admins` (433), `profile` (404), `importer` (244),
`configurar-agente` (139), `home` (estático, quase nada).

Fluxo por módulo (sempre o mesmo): controller perde `bindEvents`/`getElementById`/render, estado
vira propriedades reativas, `index.html` ganha `x-data` + templates, comportamento intacto.

Fim da fase (numa mudança só, para o `cache.addAll` nunca ver 404):

- `components/LoadingSpinner.js` → `shared/LoadingSpinner.js` (o `toast` sobrevive; a pasta
  `components/` some inteira).
- Deletar `DataTable.js`, `FormField.js`, `ReusableModal.js`.
- `sw.js`: atualizar o path do LoadingSpinner no `STATIC_ASSETS`, remover `ReusableModal.js`/
  `FormField.js` da lista, bump `CACHE` (`grindx-v10` → `grindx-v11`, mais os bumps intermediários
  da fase).
- O registro de CLASSE `window.grindx.controllers.BaseController` permanece (compartilhamento
  permanente sem module system); o bootstrap de instâncias via `DOMContentLoaded` é o que some.
- Ajustar o `src` do LoadingSpinner nos `index.html`.

## Fase 3 — Skill `create-standalone-module`

- Templates `frontend/index.html`, `script.js`, `style.css` → padrão Alpine CSP (regras da Parte 1).
- `standalone/shared/` (fallback: `app.js`, `config.js`, `core.css`, `root_index.html`) → incluir
  o fallback `alpine-csp.min.js` e a ordem canônica de scripts.
- `SKILL.md`: seções de frontend reescritas documentando as restrições do build CSP para a IA
  gerar módulos corretos — incluindo a regra de atribuição aninhada (reset de formulário via
  método do controller, nunca em expressão).
- Testes do template (`test_modal_contrato.py`, `test_root_index.py`) atualizados.

## Fase 4 — Testes JS + docs

- `tests/baseController.test.js` reescrito para a nova base.
- Demais testes JS (`apiService`, `mensagensWidget`, `inactivity`, `notificationBridge`,
  `serverLogout`) testam infra que não muda — apenas confirmar que passam.
- Docs: `README.md`, `AGENTS.md` (ordem de scripts, arquitetura frontend), `docs/SETUP.md`,
  `docs/README.md`. (`docs/API.md` e `docs/DATABASE.md` não mudam.)

## Depois (fora da spec)

Os 3 módulos customizados externos são refeitos com a skill nova e importados no GrindX-Alpine
via fluxo de atualização/importação — sem update in-place.

**Sequência de deploy (decisão do Alex, 16/12/2026):** existe deploy vivo com os 3 módulos
consumindo o `shared/` antigo. O deploy novo só substitui o antigo depois que os módulos refeitos
forem importados, testados separadamente e aprovados — o deploy antigo segue no ar (intacto,
repo congelado) até lá. Por isso a deleção dos `components/` no fim da Fase 2 é segura: o deploy
novo nunca serve módulos externos no padrão antigo.

---

## Approaches consideradas

1. **Alpine padrão + `unsafe-eval` na CSP** — descartada: abrir mão da CSP é anti-goal.
2. **Reatividade caseira (sem framework)** — descartada: reescreve a roda e perde o ecossistema
   de documentação que a IA usa para gerar módulos novos.
3. **Alpine build CSP vendored** — escolhida: oficial, ~20KB, sem toolchain, e o padrão
   "lógica no script.js, só nomes no HTML" encaixa nos controllers existentes.

## Deixado ao builder

- Versão exata do `@alpinejs/csp` no momento do vendor (última estável).
- Nomes/estrutura fina de getters e propriedades por módulo, dentro das regras da Parte 1.
- Decisões pontuais de template, desde que dentro das expressões suportadas.
