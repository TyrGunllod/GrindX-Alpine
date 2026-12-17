# Migração Alpine.js — Fase 2 (todos os módulos + limpeza) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrar os 9 módulos restantes (e `home`) ao padrão Alpine CSP validado no piloto, e fazer a limpeza de fim de fase: deletar `components/`, mover `LoadingSpinner`, remover a ponte `window.grindx.controllers` e bumpar o `CACHE` do Service Worker.

**Architecture:** O fluxo por módulo é idêntico ao exemplar canônico `auditoria` (commit `ca3e216` + fixes `ff0fbc9`): estado vira propriedades reativas, render imperativo vira template `x-for`/`x-text`/`x-show`/`x-model`, registro via `alpine:init`. DOM construído por string JS com atributos `x-*` **não é hidratado** pelo Alpine — essas seções viram template estático no `index.html`.

**Tech Stack:** Alpine.js 3 build CSP (vendored), vanilla ES classes, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-16-migracao-alpine-design.md` (Parte 2, Fase 2)
**Exemplar:** `apps/frontend-webapp/modules/auditoria/` (script.js + index.html) e `tests/alpinePattern.test.js`

## Global Constraints

- Padrão idêntico ao exemplar; CSP do nginx intocada; sem npm/build.
- Ordem canônica de scripts por módulo (cada módulo mantém o subconjunto que usa, ordem relativa fixa; `alpine-csp.min.js` sempre por último).
- `x-html` proibido; em atributos: sem arrow functions, template literals, globais (`Math`/`JSON`/`window`/`document`), atribuição aninhada — lógica vira getter/método.
- **Novo (lição do review da Fase 0+1):** modais/seções criadas por string JS (`innerHTML`, template literals) **não podem conter atributos `x-*`** — Alpine não hidrata nós criados depois do load. Viram template estático no HTML com `x-if`/`x-show`.
- **Novo:** guard do padrão nega também **template literals em atributos** e **`onclick=`/`on*=`** no HTML (extends o guard do piloto).
- **Regra PWA (AGENTS.md):** asset do `STATIC_ASSETS` mudou → bump de `CACHE`. Aconteceu no meio da fase (dashboard.html mudou com o fix do iframe → bump extra `grindx-v10`); o bump da limpeza final é `grindx-v10` → `grindx-v11` — nada entre tasks toca assets precacheados.
- Conventional commits, título EN, corpo PT. QA visual por módulo: **gate do Alex** (pode ser em lote a cada 2-3 módulos).

## Review Focus

1. **Atributos `x-*` em DOM criado por JS** (Alpine não hidrata; UI morta silenciosa) → `structure/script.js:541` (modal-footer em string) e cards do `mensagens/script.js:65-67,134,219-241,439` — virar template estático. Verificação: QA visual de cada modal abrindo + guard negando `x-` em strings de template (barato via grep do `script.js` por `` ` `` seguido de `x-` não confiável — QA visual é o verificador real; o guard nega `innerHTML` remanescente).
2. **`onclick`/handlers inline quebrados** (admin-skins `script.js:327,363` interpolava `template.slug` em `onclick` — quebra de atributo) → viram `x-on:click`; guard nega `onclick=` no HTML migrado.
3. **Bootstrap imperativo remanescente** (`DOMContentLoaded`, `this.init()` no construtor, includes de `components/` além de LoadingSpinner) → guard por módulo.
4. **Ponte removida antes da hora** (algum módulo ainda dependendo de `window.grindx.controllers`) → Task de limpeza só roda com a lista de módulos do guard completa (10/10); teste da ponte (`baseController.test.js`) atualizado por último.
5. **Pre-cache obsoleto** (`cache.addAll` atômico; assets mudados sem bump) → na limpeza, teste do vendor estendido: `CACHE = 'grindx-v11'` + todos os paths do `STATIC_ASSETS` existem em disco.

---

## Fluxo padrão por módulo (idêntico em todas as tasks — o exemplar é a fonte)

Referência: `modules/auditoria/` e `tests/alpinePattern.test.js`. Para cada módulo:

- [ ] **Step 1 (RED):** acrescentar o módulo à lista de módulos migrados em `tests/alpineModules.test.js` (Task 0 cria o arquivo) e rodar — FAIL nos asserts do padrão.
- [ ] **Step 2:** reescrever `script.js` — controller ES estendendo `window.grindx.controllers.BaseController`, sem `this.init()` no construtor (o Alpine chama `init()`), estado vira propriedades reativas, lógica de template vira getter/método (texto, nunca HTML), registro no fim: `document.addEventListener('alpine:init', () => { Alpine.data('x<Nome>', () => new XController()); })`. Load/fetch/validação/tratamento de erro intactos; no catch de load, limpar as linhas (comportamento do `renderEmpty` — lição do review).
- [ ] **Step 3:** reescrever o corpo do `index.html` — container raiz `x-data="x<Nome>"` + `x-cloak`; templates estáticos no lugar de DOM construído por JS; células com `x-text` (escape de graça); modais com `x-show`/`x-if` (se o módulo usava `ReusableModal`/`FormField`, o form vira `x-model` no HTML); remover `onclick=`/`on*=` → `x-on:click`.
- [ ] **Step 4:** ajustar includes — saem `DataTable.js`/`FormField.js`/`ReusableModal.js`; permanecem `config/app/inactivity/constants/apiService/baseController/validation/LoadingSpinner` conforme o módulo usava; `alpine-csp.min.js` por último.
- [ ] **Step 5 (GREEN):** `node --test` (a partir de `apps/frontend-webapp`) — guard do módulo + suíte toda passando.
- [ ] **Step 6:** commit `feat: migrate <module> to Alpine CSP`.
- [ ] **Step 7:** gate — Alex valida visualmente o módulo (em lote a cada 2-3, a critério dele).

---

### Task 0: Guard compartilhado da Fase 2

**Files:**
- Create: `apps/frontend-webapp/tests/alpineModules.test.js`, `apps/frontend-webapp/tests/helpers/alpineModule.js`
- Test: os próprios arquivos

**Interfaces:**
- Produces: `loadModuleController(name, win?)` (helper: carrega `modules/<name>/script.js` em env fake — mesma técnica do `makeController` de `alpinePattern.test.js`, disparando `alpine:init` com um `Alpine.data` capturador) e `assertModulePattern(name)` (guard fonte: script sem `DOMContentLoaded`/`this.init()`/`window.grindx.components.DataTable|FormField|ReusableModal`; HTML com `x-data="x<Nome>"` + `x-cloak`, sem `x-html`, sem `=>` em atributo, sem `onclick=`/`on*=`, sem template literal com `x-` dentro, ordem canônica de scripts, sem includes de `components/` além de LoadingSpinner).

- [ ] **Step 1:** criar o helper + o guard table-driven (array `MIGRATED = []` começa vazio — teste itera e, vazio, passa trivialmente).
- [ ] **Step 2:** extrair a técnica do `makeController` para o helper **sem** alterar `alpinePattern.test.js` (o piloto fica como está).
- [ ] **Step 3:** `node --test` verde; commit `test: add phase-2 Alpine module pattern guard`.

### Task 1: `admin-skins` (1061 linhas — a mais arriscada, primeiro para expor surpresas)

**Files:** `modules/admin-skins/script.js`, `modules/admin-skins/index.html`, guard (lista).
**Gotchas:**
- 2 modais no HTML (`index.html:415,446`) — viram `x-show`/`x-if`.
- `onclick` interpolado em `template.slug` (`script.js:327,363`, quebra de atributo) → `x-on:click` + método.
- Editor/preview de skin aplica tokens CSS dinamicamente — verificar como (provável `:style` com objeto literal; se precisar de `Object.entries`, vira getter que retorna o objeto pronto).
- Render callbacks com string HTML somem; `x-for` nas listas de skins/templates.
- Estimativa ~1 dia (humano).

### Task 2: `dashboard.js` (808 — página pai, não iframe)

**Files:** `dashboard.js`, `dashboard.html`, guard (lista).
**Gotchas:**
- Ordem de scripts própria (dashboard.html:175-187): `config → app → inactivity → apiService → notificationBridge → mensagensWidget → serverLogout → baseController → ReusableModal → LoadingSpinner → skinLoader → dashboard.js → widget/widget.js` + `alpine-csp.min.js` por último.
- Sinks de abas/módulos/ícones (`dashboard.js:247-274,382-409`) → `x-for`/`x-text`.
- `mensagensWidget.js`, `notificationBridge.js`, `serverLogout.js`, `inactivity.js`, `widget/widget.js` **não entram** no `x-data` — continuam imperativos; o controller Alpine cuida só do menu/abas/navegação de módulos (iframe).
- Badge do widget/balão: DOM do widget é dele — não migrar.
- sw.js: `dashboard.html` é precacheado mas o arquivo em si não muda de path — sem bump aqui.

### Task 3: `structure` (564)

**Files:** `modules/structure/script.js`, `modules/structure/index.html`, guard (lista).
**Gotchas:**
- **Modal construída por string JS** (`script.js:541` — footer com `x-`? não: footer imperativo; mas a modal inteira em string vira template estático no HTML).
- Sinks de abas/itens/urls (`168,181-182,415,430,562-565`).
- 2 modais no HTML (`:45,59`).

### Task 4: `users` (561)

**Files:** `modules/users/script.js`, `modules/users/index.html`, guard (lista).
**Gotchas:**
- `userModal` usa `FormField`/`ReusableModal` → form vira `x-model` no HTML estático; validação (`validation.js`) continua chamada nos métodos.
- Sinks de tabela (`22,26`).
- PII: comportamento atual mantido (M-05 do hardening é backend, fora do escopo).
- `.flex.items-center.gap-2` remendo local em `users/style.css:85` pode sair (`.gap-2` agora existe no core.css) — opcional, 1 linha.

### Task 5: `mensagens` (440)

**Files:** `modules/mensagens/script.js`, `modules/mensagens/index.html`, guard (lista).
**Gotchas:**
- Cards/thread/construídos por string JS com `escapeHtml` (`65-67,134,219-241,439`) → `x-for`/`x-text` estáticos; **`x-` em string JS é proibido** (Review Focus 1).
- Anexos: botões com `data-download` (`:220`) → `x-on:click` com método (dados via escopo do `x-for`).
- Broadcast (admin-only) e categorias SISTEMA/AVISO: lógica intacta.
- `escapeHtml` local (`:462-474`) sai com os templates (`x-text` escapa).
- Widget do dashboard não é tocado.

### Task 6: `admins` (433)

**Files:** `modules/admins/script.js`, `modules/admins/index.html`, guard (lista). Idem users (sinks `19,23`, modal com FormField/ReusableModal).

### Task 7: `profile` (404 — IIFE)

**Files:** `modules/profile/script.js`, `modules/profile/index.html`, guard (lista).
**Gotchas:**
- IIFE + `DOMContentLoaded` (`:1,:449`) → controller Alpine (`xProfile`), sem IIFE.
- 2 modais (`index.html:181,229`) → `x-show`/`x-if`.
- Troca de senha (backend fecha TODAS as sessões) e upload de avatar (FormData/rawBody) intactos.

### Task 8: `importer` (244)

**Files:** `modules/importer/script.js`, `modules/importer/index.html`, guard (lista). Upload com FormData; 1 modal (`style.css:40` já define o footer).

### Task 9: `configurar-agente` (139)

**Files:** `modules/configurar-agente/script.js`, `modules/configurar-agente/index.html`, guard (lista). Form pequeno de config RAG.

### Task 10: `home` (estático)

**Files:** `modules/home/index.html`, guard (lista).
**Gotchas:** sem controller (página estática) — provavelmente só adicionar `alpine-csp.min.js` ao includes se algo usar `x-*` (provavelmente nada); se nada muda, registrar no guard como módulo sem controller (asserção própria) e commit `chore: home needs no Alpine controller (static page)`.

### Task 11: Limpeza de fim de fase

**Files:** `apps/frontend-webapp/sw.js`, `shared/components/*`, `shared/LoadingSpinner.js` (novo path), `shared/baseController.js`, `tests/baseController.test.js`, todos os `index.html`/`dashboard.html`, `AGENTS.md`, guard.

**Interfaces:**
- Consumes: guard com 10/10 módulos (Tasks 1-10 completas).
- Produces: pasta `components/` inexistente; ponte `window.grindx.controllers` removida; `CACHE = 'grindx-v11'`.

- [ ] **Step 1 (RED):** estender o teste do vendor — `CACHE = 'grindx-v11'` + nenhum path do `STATIC_ASSETS` aponta para `components/` + `shared/LoadingSpinner.js` existe em disco. FAIL.
- [ ] **Step 2:** mover `components/LoadingSpinner.js` → `shared/LoadingSpinner.js`; deletar `DataTable.js`, `FormField.js`, `ReusableModal.js` e a pasta `components/`.
- [ ] **Step 3:** `sw.js` — atualizar path do LoadingSpinner, remover `ReusableModal.js`/`FormField.js`, bump `grindx-v10` → `grindx-v11`.
- [ ] **Step 4:** ajustar o `src` do LoadingSpinner em todos os `index.html`/`dashboard.html` (grep garante: nenhum `components/` restante).
- [ ] **Step 5:** remover a ponte — `baseController.js` para de registrar `window.grindx.controllers`; atualizar o comentário de contrato (ponte saiu) e o teste de `baseController.test.js` (o teste da ponte vira teste de ausência: `win.grindx.controllers` não é mais registrado). Guard 10/10 confirma que nada mais a consome.
- [ ] **Step 6:** AGENTS.md — "Módulo migrado: auditoria" → "todos os módulos base migrados"; ponte marcada como removida.
- [ ] **Step 7 (GREEN):** `node --test` — toda a suíte passando.
- [ ] **Step 8:** QA final do Alex (login, dashboard, todos os módulos de tabela, modais, skins, mensageiro, badge, widget). Commit `feat: phase-2 cleanup — remove components, bridge and bump sw cache`.

---

## Escopo fora deste plano

- **Fase 3**: skill `create-standalone-module` no padrão novo (planos próprios).
- **Fase 4**: testes JS finais + docs (README/SETUP/docs README; AGENTS.md já é mantido por task).
- 3 módulos externos: refeitos com a skill nova; deploy antigo desligado só depois de aprovados (decisão de deploy no spec).
