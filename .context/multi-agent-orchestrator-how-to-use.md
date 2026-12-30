# Multi Agent Orchestrator - How to Use

Utilizar este orquestador cambia tu flujo de trabajo diario: en lugar de interactuar en un chat archivo por archivo, pasas a operar una **línea de producción de software** donde defines contratos, descompones objetivos en paquetes independientes y solo intervienes ante decisiones de arquitectura o bloqueos reales. Como el arnés vive instalado en una copia inmutable fuera del repositorio y es agnóstico al lenguaje o *framework* del código objetivo, el mismo motor te sirve tanto para arrancar un producto desde cero como para mantener sistemas ya en producción.

---

## Preparación común: cómo se conecta a cualquier repositorio

Antes de distinguir entre un proyecto nuevo o uno existente, el proyecto objetivo no absorbe el código del orquestador ni sus logs; únicamente necesita tres puntos de enganche limpios:

* **Instalación externa del arnés:** El orquestador y su estado transitorio (`tick.log`, `runs.tsv`, trazas) viven fuera del repositorio para no ensuciar el historial de Git.
* **Tablero operativo (`queue.json` + `estado.md`):** Un archivo JSON con el grafo de paquetes pendientes y un archivo Markdown regenerado automáticamente donde lees el progreso y controlas la ejecución cambiando una línea YAML (`estado: corriendo` o `detenido`).
* **Contratos de verificación del repo:** Scripts ejecutables que le dicen al arnés cómo compilar y correr pruebas según el tamaño del *diff* (compilación, unitarias del área, integración y E2E) junto con la lista de rutas protegidas que ningún agente puede tocar.



---

## Escenario 1: Desarrollar un proyecto nuevo (*Greenfield*)

El error más común al lanzar múltiples agentes sobre una carpeta vacía es que inventan convenciones incompatibles y colisionan sobre los mismos archivos. Para evitarlo, el proyecto nuevo se construye en **oleadas sincronizadas**:

1. **Fase 0 — Cimiento base (tú + 1 agente arquitecto, sin paralelismo):** Creas manualmente o en una sola sesión dirigida la estructura inicial en `main`: carpetas, gestor de dependencias, *linter*, tipado estricto, *runner* de pruebas, pipeline mínimo de CI y los documentos breves de arquitectura/especificación. Aquí congelas las reglas del juego y los contratos base (interfaces, esquemas o tipos compartidos) antes de soltar *workers* en paralelo.
2. **Fase 1 — Planificación del Hito 1 en `queue.json`:** Usando un modelo de razonamiento profundo en modo lectura, traduces la especificación del primer hito en un grafo de paquetes (DAG) con dependencias (`depends_on`), propiedad exclusiva de carpetas (`owns_paths`) y nivel de complejidad (`fast`, `standard`, `critical`):
* `pkg-01` (`critical`): Modelos de dominio y contratos de API en `src/contracts/**`.
* `pkg-02`, `pkg-03` y `pkg-04` (`standard`, `depends_on: ["pkg-01"]`): Servicios de backend, capa de datos e interfaz de usuario en carpetas disjuntas.
* `pkg-05` (`fast`, `depends_on: ["pkg-02", "pkg-03", "pkg-04"]`): Pruebas de integración y documentación del hito.


3. **Fase 2 — Ejecución autónoma en oleadas:** Activas `estado: corriendo` en `estado.md` (o disparas ejecución inmediata con `latigazo`). El supervisor despacha primero `pkg-01`; en cuanto pasa pruebas, revisión cruzada y entra a `main`, libera automáticamente los paquetes `02`, `03` y `04` en *worktrees* paralelos. Tu equipo local absorbe los paquetes `fast`/`standard` a coste cero, mientras el proveedor opuesto en la nube audita el *diff* bajo JSON Schema y el tren de integración fusiona todo el lote con una sola corrida de CI.
4. **Fase 3 — Cierre de hito y evaluación:** Al llegar el 100 % de los paquetes del hito a `done`, se dispara automáticamente el Nivel 5 de pruebas (suite completa, E2E extensas y validaciones integrales). Pruebas el resultado, corriges rumbo de producto si hace falta y cargas el DAG del siguiente hito.



---

## Escenario 2: Mantener y evolucionar un proyecto actual (*Brownfield*)

En un repositorio existente el riesgo principal son las regresiones y el código acoplado. Aquí el orquestador se adopta de forma progresiva, convirtiendo tu *backlog* en lotes controlados:

1. **Blindaje inicial (sin refactorizar el proyecto):** Declaras explícitamente las **rutas protegidas** (migraciones históricas de BD, infraestructura de producción, archivos de despliegue, configuración de seguridad) para impedir cualquier edición accidental o ampliación automática de alcance hacia ellas. Luego mapeas tus comandos actuales de *build* y tests a la pirámide de niveles para que cada paquete valide únicamente el módulo que tocó más la integración cuando afecte el núcleo.
2. **Resolución de bugs y deuda técnica en lote:** En vez de atender errores uno por uno en sesiones interactivas, agrupas 5 a 10 *issues* del *backlog* en `queue.json` siempre que pertenezcan a módulos distintos. Cada paquete incluye el reporte del fallo y la exigencia de añadir una prueba unitaria de regresión. El orquestador los repara en paralelo, valida que no rompan nada y los entrega agrupados en un solo PR limpio con un commit trazable por bug.
3. **Desarrollo de *features* incrementales sobre código en producción:** Divides la nueva funcionalidad en un paquete `critical` pequeño que introduce interfaces o *feature flags* sin alterar el comportamiento actual, seguido de paquetes paralelos para la implementación, pruebas automatizadas y ajustes de UI. Si el *diff* toca autenticación, pagos o datos personales, el arnés activa automáticamente revisores cruzados especializados en seguridad y cumplimiento.
4. **Migraciones mecánicas y ampliación de cobertura (máximo retorno económico):** Tareas repetitivas —actualizar librerías deprecadas, tipar archivos antiguos, estandarizar selectores o aumentar la cobertura de tests en 25 módulos— se despachan como paquetes `fast`/`standard` contra tus modelos locales a coste marginal cero, reservando tokens en la nube únicamente para la revisión cruzada del *diff* final.
5. **Control de archivos compartidos inevitables:** En proyectos maduros siempre hay archivos de alta contención (`package-lock.json`, registros centrales de rutas, índices de exportación). En lugar de permitir que varios *workers* los editen en paralelo, encadenas esos paquetes con `depends_on` o reservas la regeneración de archivos compartidos para un paso determinista en el tren de integración.



---

## Cómo se ve tu rutina diaria como operador

Operar el sistema en el día a día se reduce a ciclos cortos de supervisión y diseño:

* **Revisión rápida de estado (5–10 minutos):** Ejecutas `status.sh` (o consultas tu panel) para comprobar qué paquetes pasaron a `done`, el estado de cuotas de cada proveedor y si existe alguna fila en la sección de **pendientes bloqueantes** (Nivel 5).
* **Desbloqueo estratégico:** Si un paquete agotó sus rondas de diagnóstico o requiere una decisión reservada (cambio de arquitectura, nueva licencia, coste externo o borrado irreversible), escribes tu decisión en `estado.md` o ajustas el paquete en `queue.json` y lanzas `latigazo` para retomar de inmediato sin pelear con ramas ni conflictos de Git.
* **Calibración de costes y calidad:** Semanalmente inspeccionas `reparto.sh` y `runs.tsv` para ver qué porcentaje de paquetes resolvió cada modelo al primer intento, cuánto tardó y dónde hubo reintentos, permitiéndote mover más carga hacia inferencia local sin sacrificar tasa de aprobación.



---

## Proyecto nuevo vs. mantenimiento en la práctica

| Dimensión | Proyecto Nuevo (*Greenfield*) | Proyecto Actual (*Brownfield*) |
| --- | --- | --- |
| **Trabajo previo clave** | Congelar estructura base, contratos/interfaces y *runner* de pruebas en `main`. | Definir rutas protegidas, adaptar tests por *diff* y documentar invariantes del código heredado. |
| **Nivel de paralelismo** | Alto desde el Hito 1 (módulos nacen desacoplados con `owns_paths` limpios). | Moderado al inicio; crece conforme desacoplas módulos o trabajas *issues* en áreas distintas. |
| **Uso de inferencia** | Modelos *frontier* diseñan el DAG y contratos; locales/rápidos construyen módulos en oleadas. | Locales absorben cobertura de tests, refactors y bugs acotados; *frontier* audita seguridad y regresiones. |
| **Mayor riesgo operativo** | Deriva arquitectónica si la Fase 0 es ambigua. | Regresiones silenciosas si el proyecto carece de buena cobertura en Nivel 2 y 3. |
| **Frecuencia de tu intervención** | Al diseñar cada hito y validar el cierre (Nivel 5). | Al priorizar *issues* en la cola y aprobar cambios en zonas críticas. |

¿Tienes en mente un repositorio concreto —ya sea un proyecto nuevo que quieras arrancar o uno existente que quieras poner en piloto automático— para que diseñemos juntos su primer `queue.json` y sus scripts de verificación por niveles?