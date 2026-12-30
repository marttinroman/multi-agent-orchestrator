
# Multi Agent Orchestrator - 2027 Considerations  

Estoy evaluando modernizar mi arquitectura de desarrollo para afrontar proyectos modernos multiagentes en 2027 de forma eficiente y efectiva con el menor coste de inferencia posible, sin perder calidad y efectividad final.

Para afrontar proyectos multiagente en 2027 con el menor coste de inferencia y calidad de producción, la clave no es buscar un único modelo barato, sino construir una **arquitectura de doble plano**: un **plano de control 100 % determinista (0 tokens)** que gobierne el ciclo de vida del código, acoplado a una **cascada híbrida de inferencia** que combine hardware local (coste marginal cero), clasificadores rápidos y modelos *frontier* en la nube únicamente donde multiplican la calidad final.

---

## 1. Plano de Control Determinista (0 Tokens)

El mayor desperdicio económico en flujos agénticos actuales proviene de pagar tokens para que un LLM gestione ramas de Git, interprete logs kilométricos de pruebas, reintente tareas fallidas o coordine dependencias. La base del documento anterior acierta de lleno al mover toda esa mecánica fuera del modelo, pero para 2027 conviene modernizar su implementación:

* **Núcleo en binario compilado en lugar de Bash 3.2:** Reemplazar las más de 10.000 líneas de Bash por un CLI tipado en **Bun + TypeScript** (compilado con `bun build --compile`) o **Go**, instalado como copia inmutable de solo lectura fuera del repositorio. Mantienes la filosofía UNIX (cero demonios persistentes, estado atómico en JSON/SQLite, candados POSIX) ganando tipado fuerte para el DAG, cero fragilidad de *quoting* y portabilidad total entre macOS y Linux.


* **Planificación dirigida por especificaciones (*Spec-Driven DAG*):** Antes de despachar código, un flujo de especificación (como OpenSpec o GitHub Spec Kit) descompone el hito en paquetes atómicos con `depends_on` y propiedad exclusiva de archivos (`owns_paths`), evitando colisiones entre *workers* paralelos.


* **Aislamiento por `git worktree` y tren de integración:** Cada paquete se ejecuta en su propio *worktree* y, una vez aprobado, se consolida en memoria con `git merge-tree` en lotes sobre una rama de integración. Si el CI falla, la bisección automática en $\lceil \log_2 N \rceil$ pasos retira solo al paquete culpable, reduciendo entre 4x y 5x el gasto y tiempo de CI.


* **Compresión determinista de *feedback* y pruebas por *diff*:** Ejecutar únicamente los niveles de prueba relevantes al *diff* real (compilación única, unitarias del área, integración solo si se toca el núcleo) y recortar las trazas de error a los ~6.000 caracteres accionables antes de devolvérselas al agente.



---

## 2. Cascada Híbrida de Inferencia (Coste Mínimo, Calidad Máxima)

La regla de oro económica es **enrutar cada tarea hacia abajo** hasta el nivel más barato capaz de resolverla con garantías, y **auditar hacia arriba**. Con una estación Apple Silicon de 64 GB de memoria unificada más APIs en la nube, la matriz óptima queda así:

| Nivel | Motor / Modelos | Coste Operativo | Rol dentro del Pipeline |
| --- | --- | --- | --- |
| **Nivel 0 (Control)** | Bun / Git / Linters / `tsc` / Semáforos | **$0 (0 tokens)** | Despacho del DAG, recuperación de huérfanos, *checks* de alcance, rebases, tren de integración y reglas automáticas de reintento. |
| **Nivel 1 (Decisión rápida)** | *System One* (tipo **Jev**) o modelo local 7B–9B (Ollama / MLX) | **$0 a $0,04 / 1M** | Clasificación de errores, enrutamiento de paquetes, validación binaria de *guardrails* y selección estructurada sin salida generativa. |
| **Nivel 2 (Trabajo pesado local)** | Local 64 GB vía **MLX / Ollama** (`qwen3.5:27b`, modelos de código cuantizados) | **$0 marginal** | Implementación de paquetes `fast`/`standard`, escritura de tests unitarios, subagentes de exploración de código y análisis visual en lote. |
| **Nivel 3 (Ejecución cloud rápida)** | **Gemini 4 Hydrogen** (`agy` / API) o equivalente rápido | **$1,50 / $7,50 por 1M** | Refactorizaciones multi-archivo exigentes, *tool-use* intensivo con bajo *overreach* o desbordamiento cuando la GPU local está saturada. |
| **Nivel 4 (Arquitectura y Auditoría)** | **Gemini 4 Neon / Argon** o **Claude** | **$3–$15+ por 1M** | Diseño inicial del DAG/especificaciones, **revisión cruzada en solo lectura** (JSON Schema), seguridad y rescate de bloqueos (diagnóstico). |

Para exprimir el Nivel 2 en Apple Silicon, priorizar el backend **MLX** (disponible en Ollama y LM Studio `llmster`) sobre GGUF tradicional acelera notablemente el rendimiento en Metal, fijando `num_ctx` según la tarea (por ejemplo, 32K) y regulando la concurrencia con un semáforo de pruebas pesadas para que las compilaciones y los pesos del modelo no compitan por la misma RAM.

---

## 3. Multiplicadores de Calidad Sin Disparar la Factura

Cuatro patrones permiten que esta arquitectura entregue calidad equivalente a operar 100 % con modelos *frontier* a una fracción del precio:

* **Revisión cruzada asimétrica (Local escribe → Cloud audita):** Escribir código, correr tests y corregir errores de sintaxis consume muchos turnos y tokens de salida (los más caros). En cambio, revisar un *diff* limpio que ya pasó pruebas unitarias en modo solo lectura con salida forzada a JSON Schema consume muy pocos tokens de salida. Que el Nivel 2 o 3 implemente y un modelo diferente de Nivel 4 audite captura bugs sutiles y sesgos de autoría con un ROI altísimo.


* **Caché agresiva y cero trabajo redundante:**
* Usar `git patch-id` y revisión incremental desde `last_reviewed_sha` para no pagar dos veces por revisar código que no cambió tras un *rebase*.


* Mantener *prompt caching* activo (`streaming` o `idle` en Pi) para sesiones largas en la nube y desactivado (`off`) contra Ollama/MLX local.


* **Aislamiento de contexto mediante subagentes y memoria en dos niveles:** Mantener un índice compacto (`.pi/memory/memory.md`) con invariantes y *gotchas* siempre vigente y un `journal/` cronológico consultado solo bajo demanda. Cualquier tarea ruidosa (leer decenas de archivos o investigar trazas) corre en un subagente efímero que devuelve únicamente un resumen estructurado al orquestador.
* **Escalera de autonomía con presupuesto acotado:** Resolver ~80 % de los tropiezos con reglas deterministas (Nivel 1), aplicar rescate automático cambiando de proveedor/modelo solo si un paquete se bloquea (Nivel 2), e invocar al agente de diagnóstico *frontier* únicamente tras agotar los reintentos baratos, validando siempre su propuesta JSON con código determinista antes de mutar la cola.



---

## 4. Seguridad Moderna y Hoja de Ruta Pragmática

Para evitar la deuda técnica de `sandbox-exec` (deprecado en macOS) y el riesgo de ejecutar código generado por agentes bajo tu usuario personal, el aislamiento objetivo para 2027 debería apoyarse en **contenedores efímeros o microVMs ligeras** (OrbStack/Colima/Docker con imágenes fijadas por digest SHA-256, `--cap-drop ALL` y montaje único del *worktree*) junto con un **proxy local de inyección de cabeceras**, de modo que las credenciales de GitHub o APIs nunca entren al entorno del contenedor ni puedan filtrarse por `stdout`.

La forma más efectiva de construir esto sin caer en sobreingeniería es en tres iteraciones cortas:

1. **Fase 1 — Cimientos y telemetría (1–2 semanas):** Implementar en Bun el esquema `queue.json` (DAG + `owns_paths`), gestión de `git worktree`, compresión de logs de pruebas, memoria en dos niveles (`.pi/memory/`) y el registro tabular `runs.tsv`. Sin medir tokens, duración y tasa de éxito por paquete y modelo, optimizar costes es adivinar.


2. **Fase 2 — Motor de enrutamiento híbrido y revisión cruzada (2 semanas):** Crear adaptadores simétricos para tu ejecutor local (`pi` + Ollama/MLX) y tu ejecutor cloud (`agy` con Hydrogen/Neon o `claude -p`), forzando el esquema JSON de revisión cruzada y los códigos de salida normalizados (`cuota`, `infra`, `timeout` a WIP).


3. **Fase 3 — Autonomía desatendida y escala (Mes 2+):** Añadir el tren de integración con `git merge-tree` y bisección de CI, el aislamiento en contenedor/microVM con proxy de secretos y la escalera de diagnóstico automático.



Con esta combinación, tu estación local absorbe el volumen grueso de iteración diaria a coste cero, los modelos rápidos en la nube absorben picos de complejidad, y los modelos *frontier* actúan como arquitectos y auditores quirúrgicos gobernados por un arnés determinista que nunca pierde el control del repositorio. ¿Por qué componente te gustaría empezar a diseñar o prototipar primero: el esquema y motor del orquestador en Bun, la matriz de enrutamiento entre Pi/Ollama y Antigravity, o la capa de aislamiento en contenedores?