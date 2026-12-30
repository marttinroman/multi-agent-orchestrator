# multi-agent-orchestrator

> Plano de control determinista (**0 tokens**) y conjunto de skills reutilizables que combinan **OpenSpec + LLM Wiki + ICM + QMD** para coordinar desarrollo asistido por múltiples agentes de IA.

---

## 1. Filosofía: Herramienta externa, no *template*

> *«El agente propone; el arnés determinista verifica, restringe y ejecuta.»*

Este proyecto **no** busca absorber el código de tus aplicaciones ni duplicar lógica como un *template* rígido. Siguiendo el principio de la arquitectura base, el orquestador vive **fuera del repositorio objetivo** y se conecta mediante tres puntos de enganche limpios:

1. **Tablero dual (`queue.json` + `estado.md`)** — Grafo de paquetes (DAG) con `depends_on` y `owns_paths` disjuntos + vista legible controlada por YAML (`estado: corriendo | detenido`).
2. **Contratos de verificación (`scripts/verify.sh` + `.orq/policy.json`)** — Pruebas por niveles (1–5) y lista de rutas protegidas (`protected_paths`).
3. **Memoria y especificación ligera** — `openspec/` (contratos de cambios), `wiki/` (LLM Wiki), `.context/` (memoria ICM compacta + `journal/`) y **QMD** (búsqueda semántica local).

---

## 2. Arquitectura y herramientas integradas

| Componente | Rol | Estado |
| --- | --- | --- |
| **`cli/` (`orq` en Bun + TypeScript)** | Plano de control determinista (0 tokens): validación DAG, candados POSIX `mkdir`, renderizado de `estado.md`, compresión de logs (≤ 6.000 chars), enrutamiento híbrido y compilador de contexto. | Implementado (`bun test` 10/10) |
| **OpenSpec** | Especificación formal previa al código (*Spec-Driven DAG*). | Integrado (`openspec init` / `validate --strict`) |
| **LLM Wiki** | Base de conocimiento persistente (`wiki/index.md`, `log.md`, `concepts/`, `decisions/`). | Plantilla generada por `orq init` |
| **ICM** | Contexto interpretable en capas (`estado.md`, `.context/memory.md`, `.context/journal/`). | Integrado |
| **QMD** | Recuperación semántica local de 0 tokens (BM25 + vectores + AST). | Integrado (`orq search` / `orq context`) |
| **6 Skills globales (`orq-*`)** | `orq-init`, `orq-plan`, `orq-context`, `orq-dispatch`, `orq-wiki`, `orq-status`. | Enlazadas vía `~/.agents/skills/` |

### Enrutamiento híbrido por defecto

- **Local (`ollama/qwen3.5:9b`, $0 marginal):** paquetes `fast` y `standard`.
- **Cloud (`agy/neon`):** paquetes `critical`, diagnóstico y **revisión cruzada** (siempre al proveedor opuesto al autor, con salida JSON Schema).

---

## 3. Estructura del repositorio

```text
multi-agent-orchestrator/
├── README.md
├── .gitignore
├── .context/
│   ├── multi-agent-orchestrator-how-to-use.md
│   ├── multi-agent-orchestrator-analysis_1.md
│   └── multi-agent-orchestrator-2027-considerations.md
├── docs/
│   └── Arquitectura-Orquestador-Multi-Agente.pdf
└── cli/
    ├── package.json
    ├── tsconfig.json
    ├── schemas/              # queue, review y diagnosis JSON Schemas
    ├── src/
    │   ├── orq.ts            # Entrypoint CLI
    │   └── core/             # lock, queue, render-estado, feedback, router, context, init, doctor
    └── tests/
        └── orq.test.ts       # Pruebas unitarias (bun test)
```

---

## 4. Inicio rápido

```bash
cd cli
bun test
bun build --compile src/orq.ts --outfile dist/orq
ln -sf "$(pwd)/dist/orq" ~/.local/bin/orq

# Verificar toolchain instalada (bun, git, jq, gh, openspec, qmd, ollama, pi, agy)
orq doctor

# Conectar cualquier proyecto nuevo o existente
orq init /ruta/al/proyecto
orq status /ruta/al/proyecto --render
orq validate /ruta/al/proyecto
orq context <pkg-id> /ruta/al/proyecto
orq route <pkg-id> /ruta/al/proyecto
orq tick /ruta/al/proyecto
```

---

## 5. Créditos y atribución

Este repositorio implementa una evolución pragmática en **Bun + TypeScript** inspirada en el documento técnico de arquitectura incluido en [`docs/Arquitectura-Orquestador-Multi-Agente.pdf`](docs/Arquitectura-Orquestador-Multi-Agente.pdf):

- **Autoría del documento base de arquitectura:** **Daniel Eldan R.** (`deldanr@gmail.com`) — *Orquestador Multi-Agente de Desarrollo Desatendido (Especificación v1)*.
- **Análisis, adaptación 2027 e implementación `orq` (Bun/TS):** Marttin Roman.

Consulta también los documentos de análisis en `.context/`:
- [`multi-agent-orchestrator-how-to-use.md`](.context/multi-agent-orchestrator-how-to-use.md) — Flujos *Greenfield* y *Brownfield*.
- [`multi-agent-orchestrator-analysis_1.md`](.context/multi-agent-orchestrator-analysis_1.md) — Revisión crítica de arquitectura y *trade-offs*.
- [`multi-agent-orchestrator-2027-considerations.md`](.context/multi-agent-orchestrator-2027-considerations.md) — Modernización a Bun/TS y cascada híbrida local + cloud.
