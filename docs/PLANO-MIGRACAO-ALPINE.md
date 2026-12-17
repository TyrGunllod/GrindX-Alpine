# Plano: GrindX-Alpine — Migração do frontend vanilla JS → Alpine.js (build CSP)

> Plano inicial acordado em 16/12/2026. Repo atual (`GrindX`) congela como histórico,
> sem novas atualizações. Todo o trabalho acontece no repo novo **GrindX-Alpine**.
>
> **✅ CONCLUÍDO (17/12/2026):** Fase 0 (infra), Fase 1 (piloto auditoria), Fase 2 (todos os
> 10 módulos + limpeza de `components/`), Fase 3 (skill gera módulos no padrão novo) e Fase 4
> (docs). Detalhes, achados de QA e rulings em `docs/superpowers/specs/2026-12-16-migracao-alpine-design.md`
> e `docs/superpowers/plans/`. Restam: os 3 módulos externos ("Depois", fora deste plano).

## Contexto e decisão

- O frontend hoje é vanilla JS puro (~4.300 linhas), módulos via iframe, zero frameworks e zero build/npm.
- A motivação é **definir o padrão antes da curva de crescimento**: só 3 módulos customizados
  (externos ao base) precisam de reenquadramento, e há muitos módulos ainda por criar.
- A CSP do nginx (`script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com`, **sem `unsafe-eval`**)
  bloqueia o Alpine padrão, que usa `new Function()`. Solução: **build oficial `@alpinejs/csp`**,
  vendored (~20KB), sem `eval`/`new Function`. CSP do nginx fica **intacta**.
- O padrão do build CSP — "lógica no script.js, só nomes no HTML" — encaixa na estrutura atual:
  os controllers sobrevivem como classes, registrados via `Alpine.data('xModule', () => new XController())`.
  O que muda: `bindEvents`/`getElementById`/`DataTable.render()` viram templates `x-for`/`x-text`/`x-model` no HTML.
- **Payoff de segurança**: a migração torna o fix de XSS da revisão de dez/2026 (C-03, ~15 sinks de
  `innerHTML`) permanente — `x-text` escapa por padrão e `x-html` é proibido.

## Pré-fase: criar o repo GrindX-Alpine

- ✅ **Executado (16/12/2026): init limpo, sem histórico** — cópia do estado atual do `GrindX`
  com exclusões de lixo (logos/skins de teste, caches, planos antigos, `.agents/skills/`
  + `skills-lock.json`), consertos de `.gitignore`, guias convertidos para `docs/` e
  `test_connection.py` renomeado para `check_connection.py` (não é coletado pelo pytest).
- Repo atual (`GrindX`) congela como histórico — nenhuma alteração nele.
- **Versionamento**: manter a versão atual (`APP_VERSION` em `apps/api-postgres/app/core/config.py`,
  sincronizada via `version_variables` para `version.json`) e continuar dali — não resetar para 0.1.

## Fase 0 — Infraestrutura base (~½ dia)

1. Vendor `@alpinejs/csp/dist/cdn.min.js` → `apps/frontend-webapp/shared/alpine-csp.min.js`
   (arquivo commitado — o projeto não tem npm/build).
2. `sw.js`: adicionar ao `STATIC_ASSETS` + bump `CACHE` (`grindx-v8` → `grindx-v9`).
3. `core.css`: adicionar `[x-cloak] { display: none !important; }`.
4. **`BaseController` reescrito como base Alpine-nativa** (sem amarras de compatibilidade):
   - Controllers mantêm `init()` — o Alpine chama automaticamente no lifecycle.
   - Herdam `token`, `requireAuth`, toasts (`toastSuccess`/`toastWarning`/`toastError`) e `setBadgeVersao`.
   - Registro via `Alpine.data('xModule', () => new XController())` no `script.js` de cada módulo,
     escutando `alpine:init` antes do Alpine carregar.
   - O contrato `window.grindx.controllers` deixa de ser obrigatório.
5. **Nova ordem de scripts** (AGENTS.md e todos os `index.html` de módulo):
   `config.js` → `app.js` → `inactivity.js` → `constants.js` → `apiService.js` →
   `baseController.js` → `validation.js` → `components/LoadingSpinner.js` → `script.js` →
   `alpine-csp.min.js` (script.js registra o listener `alpine:init` antes do Alpine carregar).
   - `baseController.js` fica **antes** do `script.js` — os controllers o estendem.
   - `DataTable.js`/`FormField.js`/`ReusableModal.js` saem do `index.html` conforme cada módulo migra.
   - `dashboard.html` tem includes próprios além dessa ordem (`skinLoader.js`,
     `notificationBridge.js`, `mensagensWidget.js`, `serverLogout.js`) — mantê-los.
6. CSP do nginx: **intocada** (`'self'` cobre o arquivo vendored).

## Fase 1 — Piloto: módulo `auditoria` (~½ dia)

Menor módulo com tabela real (147 linhas). Valida o padrão completo:
`x-for` na tabela, paginação via métodos, `DataTable` → template, badge, auth.
**Aprovação visual antes de espalhar o padrão para os demais.**
QA no dev server (containers/nginx fora de uso, sem CSP) — o build CSP quebra sozinho em runtime
com expressões não suportadas, e o assert do vendor (Fase 0) cobre o resto. Detalhes na spec.

## Fase 2 — Migrar todos os módulos padrão (~4-5 dias)

Por linhas (maior → menor):

| Módulo/Arquivo | Linhas | Esforço |
|---|---|---|
| `admin-skins/script.js` | 1061 | ~1 dia (mais propenso às restrições do build CSP) |
| `dashboard.js` | 808 | ~1 dia |
| `structure/script.js` | 564 | ~¾ dia |
| `users/script.js` | 561 | ~¾ dia |
| `mensagens/script.js` | 440 | ~½ dia |
| `admins/script.js` | 433 | ~½ dia |
| `profile/script.js` | 404 | ~½ dia |
| `importer/script.js` | 244 | ~¼ dia |
| `configurar-agente/script.js` | 139 | ~¼ dia |
| `home/index.html` | 24 | quase nada (estático) |

**Não mudam** (infra imperativa que o Alpine não substitui):
`apiService.js`, `inactivity.js`, `skinLoader.js`, `serverLogout.js`, `notificationBridge.js`,
`mensagensWidget.js`, `validation.js`, `constants.js`, `config.js`, `widget/widget.js`.

**Sobrevive**: `LoadingSpinner.toast` (usado pelos toasts do BaseController) — no fim da fase,
`components/LoadingSpinner.js` muda para `shared/LoadingSpinner.js` e a pasta `components/` some inteira.

**Deletar no fim da fase**: `DataTable`, `FormField`, `ReusableModal` — e, **junto com a deleção**:
- Atualizar o path do LoadingSpinner no `STATIC_ASSETS` do `sw.js` e remover
  `ReusableModal.js`/`FormField.js` da lista — `cache.addAll` falha de forma atômica se um asset 404.
- Bump `CACHE` de novo (`grindx-v9` → `grindx-v10`).
- Ajustar o `src` do LoadingSpinner nos `index.html` restantes (nenhum consumidor externo a
  preservar — repo antigo congelado).

**Fluxo por módulo** (sempre o mesmo):
- Controller perde `bindEvents`/`getElementById`/`DataTable.render`; estado vira propriedades reativas.
- `index.html` ganha `x-data` + templates `x-for`/`x-text`/`x-show`/`x-model`.
- Load/fetch/validação/tratamento de erro intactos.

## Fase 3 — Skill `create-standalone-module` (~1-1,5 dia)

O payoff real: **todo módulo novo nasce no padrão novo.**

- Templates `frontend/index.html`, `script.js`, `style.css` → padrão Alpine CSP.
- `standalone/shared/` (fallback: `app.js`, `config.js`, `core.css`, `root_index.html`) → incluir
  o fallback `alpine-csp.min.js` e a nova ordem de scripts no standalone.
- `SKILL.md` (520 linhas): seções de frontend reescritas, documentando as **restrições do build CSP**
  para a IA gerar módulos corretos:
  - ✅ Suportado: literais de objeto/array, operações básicas, atribuições (`count++`, `count = 0`),
    `x-model`, chamadas de método, `x-for` com `<template>`.
  - ❌ Bloqueado: arrow functions, template literals, spread, destructuring, encadeamento complexo,
    globais (`Math`, `JSON`, `document`, `window`) — lógica complexa vira getter/método no controller.
  - ❌ `x-html` **proibido** (ganho de segurança: render callbacks com string HTML somem de vez).
  - `x-data` vazio lança warning no build CSP — sempre nomear o componente.
- Testes do template (`test_modal_contrato.py`, `test_root_index.py`) atualizados.

## Fase 4 — Testes JS + docs (~½ dia)

- `tests/baseController.test.js` atualizado para a nova base.
- Demais testes JS (`apiService`, `mensagensWidget`, `inactivity`, `notificationBridge`,
  `serverLogout`) testam infra que não muda — apenas confirmar que passam.
- Docs: `README.md`, `AGENTS.md` (ordem de scripts, arquitetura frontend), `docs/SETUP.md`,
  `docs/README.md`. (`docs/API.md` e `docs/DATABASE.md` não mudam.)

## Depois (fora deste plano): os 3 módulos externos

Os 3 módulos customizados (externos ao base) são **refeitos/refatorados** com a skill nova
e importados no GrindX-Alpine via fluxo de atualização/importação — não há update in-place.

## Total estimado

| Cenário | Estimativa |
|---|---|
| **Humano dev** | ~7-8 dias úteis |
| **IA executando (agente)** | ~1 dia de trabalho de agente; em calendário, **2-4 dias** intercalando execução e QA humano |

> As estimativas por fase nas seções acima estão no relógio de humano dev.
> Com IA executando, o gargalo deixa de ser escrever código e passa a ser a **revisão/QA de você**:
> validar cada módulo visualmente (skins, login, mensageiro, tabelas). Cada surpresa com as
> restrições do build CSP adiciona um ciclo de correção + revalidação — por isso a Fase 1 (piloto)
> existe: barateia todas as fases seguintes validando o padrão uma única vez.

---

## Riscos e pontos de atenção

- **Restrições do build CSP em templates complexos**: `admin-skins` (1061 linhas) e `mensagens`
  são os mais propensos a esbarrar nas limitações de expressões — extrair lógica para
  getters/métodos do controller.
- **Reatividade sobre instâncias de classe**: o Alpine envolve a instância em proxy reativo —
  getters como `token` (que leem `window.grindx.session`) funcionam, mas validar no piloto.
- **PWA cache**: usuários só recebem os assets novos após o bump do `CACHE` (fase 0).
- **Dois padrões coexistem** nos 3 módulos externos: o deploy antigo segue no ar (intacto)
  enquanto os módulos refeitos com a skill nova são importados, testados separadamente e
  aprovados no deploy novo — só então o antigo é desligado. A deleção dos `components/` no fim
  da Fase 2 é segura porque o deploy novo nunca serve módulos externos no padrão antigo.

## Pendências de decisão na execução

- ~~Histórico completo vs init limpo no repo novo~~ — ✅ decidido: **init limpo** (16/12/2026).
- Revisão de branding/versão no repo novo (badge, `version.json`) — sugestão: manter versão atual.
