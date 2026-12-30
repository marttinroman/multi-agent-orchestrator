# Multi Agent Orchestrator - Analysis  



Analysis del sistema propuesto en:

docs/Arquitectura-Orquestador-Multi-Agente.pdf



Este documento describe una pieza de ingeniería de sistemas inusualmente madura: en lugar de delegar la orquestación a un *framework* agéntico probabilístico, trata a los modelos de lenguaje como **componentes estocásticos no confiables** encapsulados dentro de un plano de control **100 % determinista, de 0 tokens y orientado a fallar cerrado (*fail-closed*)**. Su nivel de detalle en concurrencia POSIX, internos de Git, defensa en profundidad y gestión de cuotas lo sitúa muy por encima del promedio de las arquitecturas multi-agente que suelen publicarse.

Al mismo tiempo, su decisión tecnológica más radical —construir más de **10.300 líneas de código operativo en Bash 3.2 nativo** acoplado a primitivas de macOS— introduce compromisos severos de mantenibilidad y portabilidad que vale la pena analizar con lupa.

---

## Anatomía de la Arquitectura

El diseño descansa sobre cinco subsistemas desacoplados que eliminan demonios persistentes, bases de datos y *runtimes* pesados, apoyándose en `launchd`, archivos JSON escritos de forma atómica con `jq` y candados POSIX mediante `mkdir`:

* **Ejecución paralela sin efecto convoy:** Cada tarea se modela como un paquete dentro de un DAG en `queue.json` con dependencias (`depends_on`) y propiedad exclusiva de archivos (`owns_paths`). Hasta 6 *workers* corren simultáneamente en `git worktree` aislados; cuando uno termina, su cupo se libera de inmediato (sondeo cada 2 s) y cualquier proceso huérfano pasa a `interrupted` sin quemar intentos, retomando incluso directo en `ship` si ya superó las pruebas.
* **Despacho multi-proveedor y revisión cruzada:** Abstrae dos CLIs *headless* —Proveedor A (`claude -p`) y Proveedor B (`agy -p`)— balanceando carga según minutos reales en ventanas de 24 h (`runs.tsv`), con *cooldowns* granulares por modelo frente a cuenta y códigos de salida normalizados (`rc=10` cuota, `rc=11` autenticación, `rc=12` infraestructura, `rc=124` *timeout* a WIP). Por defecto, el autor nunca revisa su propio código: el proveedor opuesto audita en solo lectura con salida forzada por JSON Schema y optimización incremental mediante `last_reviewed_sha` y `git patch-id`.
* **Tren de integración con bisección automática:** En vez de disparar un PR y una corrida de CI por cada paquete, consolida los paquetes aprobados en memoria mediante `git merge-tree --write-tree` sobre una rama `integracion` (1 PR y 1 corrida de CI cada 5 paquetes, 3 horas o por salida urgente). Si el CI falla, ejecuta una búsqueda binaria en $\lceil \log_2 N \rceil$ pasos para aislar, revertir y devolver a `pending` únicamente al culpable, protegiéndose tras 3 retiros consecutivos ante un posible `main` roto.
* **Escalera de autonomía de 5 niveles:** Intenta resolver bloqueos con el menor coste posible antes de escalar al humano: Nivel 1 (reglas deterministas de 0 tokens, ~80 % de casos), Nivel 2 (*El Jefe* cada 5 min: tren urgente y rescate único cambiando al proveedor opuesto en *tier critical*), Nivel 3 (*Consultor* síncrono para *workers*), Nivel 4 (*Diagnóstico* en solo lectura que propone en JSON reintentar, dividir en 2–4 subpaquetes, ampliar alcance o escalar bajo barandas validadas en Bash) y Nivel 5 (intervención humana reservada a gasto, cuentas, licencias, borrados irreversibles o diseño clave).
* **Defensa en profundidad en 6 capas y gobierno de recursos:** Aísla al agente con entorno mínimo (`env -i`), copia inmutable fuera del repositorio (`chmod a-w` sin autoactualización), validación pre-vuelo de `settings.json` con `jq`, *sandbox* del SO (`sandbox-exec`/Seatbelt), cerca de escritura vía *hook* `PreToolUse` y 5 envoltorios auditados (`git-pkg`, `wt-pkg`, `push-pkg`, `secreto-run`, `docker-build`). Paralelamente, protege la estación de trabajo mediante piso dinámico de RAM (1.536 MB + 700 MB por *worker*), un semáforo POSIX de pruebas pesadas (`max_heavy_tests = 2`), una pirámide de pruebas de 5 niveles guiada por el *diff* real y limpieza automática de disco.



---

## Fortalezas Sobresalientes

* **Separación radical entre razonamiento y control:** El principal fallo de los orquestadores agénticos modernos es dejar que un LLM gestione ramas Git, reintentos o políticas de seguridad. Aquí, el flujo de estado, la detección de límites de cuota, el *merge*, la bisección y la validación de decisiones del Nivel 4 son código determinista de 0 tokens.
* **Dominio real de internos de Git y eficiencia de CI:** Usar `git merge-tree` para hacer *squash* en memoria sin multiplicar *worktrees*, anclar `push-pkg` con `--force-with-lease` al SHA exacto del último *fetch* y combinar lotes de CI con bisección automática resuelve dos cuellos de botella reales de la ingeniería autónoma: las tormentas de *rebases* y la explosión del gasto en CI.
* **Modelado de amenazas adulto y honesto:** Pocas arquitecturas de agentes contemplan vectores concretos como carreras TOCTOU con *symlinks* al crear *worktrees*, inyección de submódulos ocultos (`gitlinks 160000`), envenenamiento de `core.hooksPath`, ignorado silencioso de `settings.json` malformados o falsos positivos al leer la frase `"limit reached"` dentro de documentación. Además, documentar explícitamente los riesgos residuales (código generado ejecutándose fuera del *sandbox* en compiladores nativos y evasión del enmascarado literal de secretos mediante `base64`) demuestra rigor real de seguridad.
* **Higiene de contexto y economía de pruebas:** Separar el cupo de inferencia (`max_parallel = 6`) del cupo de compilación/pruebas pesadas (`max_heavy_tests = 2`), evitar recompilaciones redundantes (`--no-build`) y comprimir las trazas de error a 6.000 caracteres útiles antes de devolver *feedback* al agente ataca directamente la degradación de contexto y el colapso de hardware local.
* **Verificación del propio arnés:** Contar con 20 suites (~5.480 LOC, más del 50 % de proporción pruebas/código) con dobles locales, pruebas de carreras entre 6 *ticks* concurrentes sobre candados huérfanos, ataques de *symlinks* y *smoke tests* contra los CLIs reales (`smoke-claude` / `smoke-agy`) le da credibilidad operativa real.



---

## Puntos Frágiles, Trade-offs y Crítica Técnica

| Área crítica | Problema o tensión detectada | Impacto operativo |
| --- | --- | --- |
| **Bash 3.2 a 10.300 LOC** | Mantener una máquina de estados DAG, balanceo, bisección y validación de seguridad en más de 10.000 líneas de Bash 3.2 (sin arreglos asociativos, sin tipos y haciendo *forks* constantes a `jq`/`awk`/`sed`) supera ampliamente el umbral sano de mantenimiento de *shell scripting*. | Alto coste cognitivo para refactorizar o incorporar nuevos mantenedores; errores sutiles de *quoting*, subshells o manejo de señales pese a `shellcheck -x`. |
| **"Plataforma agnóstica" vs. acoplamiento a macOS** | La portada afirma *plataforma agnóstica*, pero el texto precisa que es agnóstica *al dominio del repositorio*, no al SO: depende directamente de `launchd`, `plutil` y `/usr/bin/sandbox-exec` (Seatbelt). | **Apple marcó `sandbox-exec` como deprecado hace años**; aunque sigue funcionando en macOS, depender de él impide migrar sin reescritura a servidores Linux (`systemd` + `bubblewrap`/`cgroups v2`). |
| **El elefante en la habitación: generación del DAG y `owns_paths`** | Toda la eficiencia paralela asume un `queue.json` bien particionado con rutas exclusivas que no colisionan. El documento no cubre quién diseña ese DAG inicial ni qué pasa con archivos transversales inevitables (`lockfiles`, esquemas de BD, registros de rutas, tipos compartidos). | Si varios paquetes tocan archivos compartidos, `owns_paths` serializa la cola (reintroduciendo un efecto convoy blando) o dispara ampliaciones de alcance y divisiones en Nivel 4 con sobrecoste de tokens. |
| **Conflicto semántico tras *rebase* con `git patch-id`** | Saltar la re-revisión si `git patch-id` no cambió tras un *rebase* asume que, si el *diff* del paquete es idéntico, sigue siendo correcto. | Un cambio en `main` en otro archivo (por ejemplo, una invariante de negocio o contrato implícito) puede romper semánticamente el paquete sin generar conflicto de *merge* ni alterar el `patch-id`. Si el Nivel 2 de pruebas no cubre esa interacción, pasa al tren sin segunda mirada. |
| **Estación de trabajo personal como *runner* 24/7** | El dimensionamiento apunta a un Mac de 16 GB y 20 GB libres ejecutando agentes desatendidos en el equipo del operador. | La suspensión del portátil interrumpe ciclos, el consumo de disco en *monorepos* o builds pesados (Docker/Xcode/Rust) satura rápidamente 20 GB y el riesgo residual de compiladores ejecutando código generado con el usuario del operador es mucho más crítico en una máquina personal que en una VM efímera. |
| **Fragilidad ante cambios de los CLIs externos** | El detector anti-falsos positivos y la observabilidad dependen de inspeccionar `stream-json`, `rate_limit_event` y *flags* específicos de `claude` y `agy`. | Los CLIs agénticos cambian su formato de salida y esquema de permisos con mucha frecuencia; cualquier actualización menor puede romper el parseo de límites o el *sandbox* (aunque `smoke-claude` y `smoke-agy` mitigan bien la detección temprana). |
| **Exposición potencial en `secreto-run`** | Como el propio autor reconoce, enmascarar coincidencias literales en `stdout`/`stderr` con `perl` no impide que un código manipulado (por *prompt injection* o un *logger* que escape JSON/URL) filtre el valor codificado. | En ejecución totalmente desatendida, ningún código generado por el agente debería poder invocar secretos directamente; la inyección de credenciales debería ocurrir fuera del proceso hijo o en un *proxy* de salida. |

---

## Recomendaciones para Evolucionar a una v2

El diseño conceptual de este documento es sobresaliente y merece preservarse casi intacto, pero su implementación ganaría robustez industrial con cuatro ajustes concretos:

1. **Migrar el plano de control de Bash 3.2 a un binario estático (Go o Rust):** Se conserva exactamente la filosofía UNIX (cero demonios, cero *runtimes*, copia inmutable `chmod a-w`, estado en JSON atómico y 0 tokens), pero se elimina el lastre de 10.300 líneas de Bash 3.2, se gana tipado fuerte para el DAG y `queue.json`, se suprimen cientos de procesos `jq` por ciclo y se habilita soporte nativo para Linux.
2. **Desacoplar la capa de aislamiento hacia contenedores/microVMs en Linux (o usuario macOS dedicado + VM):** Reemplazar `sandbox-exec` por `bubblewrap` (`bwrap`) + `seccomp` + *namespaces* de red en Linux (o una VM ligera dedicada en macOS como Tart/OrbStack/Colima) cierra de raíz el riesgo residual de que compiladores nativos o scripts de pruebas ejecuten código generado con los privilegios del usuario anfitrión.


3. **Reemplazar `secreto-run` por un *proxy* local de inyección de cabeceras:** En lugar de inyectar la variable de entorno al comando del *worker* y filtrar su salida con `perl`, el *worker* envía peticiones HTTP a un *proxy* local que añade el token en tránsito solo hacia dominios autorizados; el secreto jamás existe en la memoria ni en el entorno del proceso que corre código del agente.
4. **Formalizar la fase "Nivel 0" (Arquitecto de DAG) y la política de archivos compartidos:** Definir una estrategia explícita para archivos de alta contención (por ejemplo, regenerar *lockfiles* o índices en un paso determinista del tren de integración en lugar de incluirlos en `owns_paths` de cada paquete) evitará bloqueos innecesarios cuando el proyecto crezca en complejidad.

En conjunto, es una de las especificaciones más pragmáticas y bien pensadas para operar agentes de desarrollo en paralelo: resuelve problemas reales de producción (cuotas, colisiones de Git, CI caro, seguridad de *worktrees* y bucles infinitos) sin caer en la moda de resolverlo todo con más *prompts*. ¿Estás evaluando adoptar esta arquitectura completa o extraer alguno de sus patrones —como el tren con `git merge-tree`, la escalera de autonomía o la capa de aislamiento— para un flujo propio?