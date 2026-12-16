# Guia de RBAC (Role-Based Access Control)

Como usar o sistema de permissões nas rotas do ERP.

> Movido de `packages/shared/RBAC_GUIDE.py` (era um guia disfarçado de `.py`).

## 1. Definição de roles

Hierarquia: `admin > operador > leitura`

| Role | Acesso |
|---|---|
| **ADMIN** | Completo: criar, atualizar, deletar, listar, relatórios e configurações |
| **OPERADOR** | Operações CRUD normais: criar, atualizar e listar — **não** deleta |
| **LEITURA** | Somente leitura (GET) — não cria, atualiza ou deleta |

## 2. Usando `@require_role` nas rotas

```python
from fastapi import APIRouter, Depends

from shared.security.permissions import Role, require_role, require_role_or_higher

router = APIRouter()

# Exemplo 1: Rota somente para admin
@router.delete(
    "/recurso/{id}",
    dependencies=[Depends(require_role(Role.ADMIN))],
)
def deletar_recurso(id: int, current_user=Depends(get_current_user)):
    """Somente admin pode deletar."""
    pass


# Exemplo 2: Rota para admin e operador
@router.post(
    "/recurso",
    dependencies=[Depends(require_role(Role.ADMIN, Role.OPERADOR))],
)
def criar_recurso(dados: dict, current_user=Depends(get_current_user)):
    """Admin e operador podem criar."""
    pass


# Exemplo 3: Rota para todos
@router.get(
    "/recurso",
    dependencies=[Depends(require_role(Role.ADMIN, Role.OPERADOR, Role.LEITURA))],
)
def listar_recursos(current_user=Depends(get_current_user)):
    """Todos podem ler."""
    pass
```

## 3. Usando `@require_role_or_higher` (hierarquia)

Use quando quer permitir a role e todas as superiores:

```python
# Requer operador ou superior (admin)
@router.post(
    "/relatorio",
    dependencies=[Depends(require_role_or_higher(Role.OPERADOR))],
)
def gerar_relatorio(current_user=Depends(get_current_user)):
    """Admin e operador podem gerar relatório.
    Leitura não consegue (é inferior a operador).
    """
    pass
```

## 4. Matriz de permissões

**Produtos**

| Endpoint | Admin | Operador | Leitura |
|---|---|---|---|
| GET /produtos | ✓ | ✓ | ✓ |
| POST /produtos | ✓ | ✓ | ✗ |
| DELETE /produtos/{id} | ✓ | ✗ | ✗ |

**Usuários**

| Endpoint | Admin | Operador | Leitura |
|---|---|---|---|
| GET /usuarios | ✓ | ✗ | ✗ |
| POST /usuarios | ✓ | ✗ | ✗ |
| DELETE /usuarios/{id} | ✓ | ✗ | ✗ |

**Portal (estrutura)**

| Endpoint | Admin | Operador | Leitura |
|---|---|---|---|
| GET /portal/menu | ✓ | ✓ | ✓ |
| POST /portal/abas | ✓ | ✗ | ✗ |
| PUT /portal/modulos | ✓ | ✗ | ✗ |

## 5. Acessar a role do usuário na rota

```python
from shared.schemas.auth import TokenPayload

@router.get("/perfil")
def meu_perfil(current_user: TokenPayload = Depends(get_current_user)):
    """Acessa a role do usuário autenticado."""
    return {
        "user_id": current_user.sub,
        "role": current_user.role,  # "admin", "operador" ou "leitura"
    }
```

## 6. Verificar hierarquia programaticamente

```python
from shared.security.permissions import get_user_roles_hierarchy

def exemplo_hierarquia():
    roles_do_admin = get_user_roles_hierarchy("admin")
    # Resultado: ["admin", "operador", "leitura"]

    roles_do_operador = get_user_roles_hierarchy("operador")
    # Resultado: ["operador", "leitura"]

    roles_da_leitura = get_user_roles_hierarchy("leitura")
    # Resultado: ["leitura"]
```

## 7. Mensagens de erro

Quando o usuário não tem permissão, retorna 403 Forbidden:

```json
{
  "error": "ACESSO_NEGADO",
  "message": "Acesso restrito aos perfis: admin.",
  "status_code": 403
}
```

## 8. Testando RBAC

- Testes unitários: `packages/shared/tests/test_permissions.py`
- Testes de integração: `tests/integration/`

```bash
pytest packages/shared/tests/test_permissions.py -v
```

## 9. Boas práticas

**Fazer:**
- Usar `require_role` para proteger operações sensíveis
- Documentar a role requerida na description da rota
- Incluir 403 nos responses da documentação
- Testar cada combinação de role × endpoint

**Não fazer:**
- Validar role manualmente dentro da função (use `@require_role`)
- Misturar lógica de autenticação com negócio
- Esquecer de proteger novas rotas sensíveis
- Usar `role.value` em vez do enum `Role`

## 10. Fluxo de requisição com RBAC

```text
Requisição HTTP com Bearer Token
↓
HTTPBearer extrai o token do header Authorization
↓
get_current_user() decodifica o JWT e valida
↓
require_role() verifica se a role está na lista permitida
↓
Se OK: continua para a função da rota
Se NÃO: retorna 403 Forbidden (ForbiddenError)
```
