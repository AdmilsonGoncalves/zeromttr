---
id: scope-and-limits
title: Alcance, Limitaciones y Gobernanza
description: Qué hace ZeroMTTR automáticamente, qué no hace deliberadamente y los límites operativos de la arquitectura actual.
slug: /scope-and-limits
---

# Alcance, Limitaciones y Gobernanza

Esta página documenta con transparencia **qué automatiza ZeroMTTR**, **qué no realiza de forma intencional** y cuáles son los **límites operativos de la arquitectura actual**.

## 1. Sin auto-merge ni redespliegue automático en producción

Por decisión deliberada de gobernanza (**Human-in-the-Loop**), ZeroMTTR **nunca realiza merge automático de Pull Requests ni dispara despliegues a producción**.

| Acción                                                                      | ¿Automatizada por ZeroMTTR? | Quién la ejecuta                                                                        |
| :-------------------------------------------------------------------------- | :-------------------------- | :-------------------------------------------------------------------------------------- |
| Correlacionar métricas, trazas, logs enmascarados y diff de despliegue      | Sí                          | Automático (Orchestrator + MCP Server)                                                  |
| Generar diagnóstico (RCA) y abrir rama `hotfix/zeromttr-*` con Pull Request | Sí                          | Automático (validado por CI cuando el repositorio objetivo configura un workflow de CI) |
| Enviar correo Post-Mortem con enlaces firmados (HMAC)                       | Sí                          | Automático                                                                              |
| Validar HMAC, cerrar incidente (`RESOLVED`) y anotar en Grafana             | Sí (tras clic humano)       | El ingeniero de guardia confirma en la pantalla de decisión                             |
| **Hacer merge del Pull Request en la rama objetivo / producción**           | **No**                      | **Siempre manual por un ingeniero directamente en GitHub**                              |
| **Disparar build/redespliegue en producción tras el merge**                 | **No**                      | **Pipeline de despliegue controlado por el equipo responsable**                         |

:::important Sobre "Restauración Automática al Aprobar"
La configuración `autoRestoreOnApprove` aplica **únicamente a entornos de demostración** con servicios de ejemplo que soportan simulación de caos en memoria. En producción (o en servicios monitorizados pasivamente), hacer clic en **Aprobar** solo registra la decisión auditable, cierra el incidente y anota el evento en Grafana.
:::

## 2. Alcance y límites de la protección de privacidad (PII)

ZeroMTTR aplica una **doble barrera independiente** — enmascaramiento OTTL en el borde (OTel Collector) y auditoría _fail-closed_ pre-LLM (`PiiPromptGuard`) — sobre los siguientes patrones estructurados:

- **Cubierto de forma determinista:**
  - **CPF y CNPJ** (con validación de dígitos verificadores Módulo-11, con o sin puntuación);
  - **Teléfonos móviles y fijos** (reglas brasileñas ANATEL);
  - **Direcciones de correo electrónico**;
  - **Claves aleatorias EVP / UUID v4** acompañadas de un marcador contextual de clave PIX (`pix`, `pixKey`, `chave_pix`, `evp`);
  - **Credenciales y tokens `Bearer` / JWT** (incluyendo estructura `eyJ...` incluso sin el prefijo `Bearer`).
- **Fuera del alcance determinista actual:**
  - **Nombres propios, direcciones físicas o datos sensibles en texto libre** sin formato estructural fijo;
  - **Teléfonos sin formato o UUIDs v4 sin marcador contextual** (excluidos intencionalmente para evitar falsos positivos con IDs de correlación, trace IDs y timestamps Unix);
  - **Datos fuera de texto/logs** (las series numéricas brutas de Prometheus no pasan por inspección textual).

## 3. Comportamiento ante fallos de IA (`fail-closed` y fallback)

- Si `PiiPromptGuard` detecta **cualquier** patrón residual sin enmascarar, el envío al proveedor LLM externo se **aborta inmediatamente** (_fail-closed_).
- Tanto ante un bloqueo por privacidad como ante una caída o timeout del LLM, el orquestador finaliza el flujo con un **fallback determinista local** e indica explícitamente `reasoningSource: 'fallback'` en el War Room, el stream SSE y el cuerpo del Pull Request.
- La calidad del parche propuesto por la IA depende de la claridad del diff de despliegue y de la cobertura de telemetría recopilada; por ello la revisión humana en GitHub antes del merge es siempre obligatoria.

## 4. Escala, persistencia y alta disponibilidad

La versión actual está diseñada como una plataforma ligera y _self-hosted_ de nodo único (_single-node_):

- **Sin multi-tenant:** cada despliegue de ZeroMTTR atiende un entorno/equipo a la vez.
- **Sin alta disponibilidad multinodo:** el orquestador, el servidor MCP y el stack LGTM operan en contenedores individuales mediante Docker Compose.
- **Persistencia ligera:**
  - **Configuraciones en tiempo real y auditoría:** almacenadas en una base **SQLite local** dentro del volumen del orquestador;
  - **Historial de incidentes:** persistido en un archivo JSON en el volumen del orquestador (`INCIDENT_STORE_PATH`), conservando todos los incidentes abiertos y descartando primero los finalizados actualizados hace más tiempo cuando el total supera 200 (la ventana de enfriamiento y la de supresión de repeticiones dependen de ese historial y pasan a ser de mejor esfuerzo cuando el almacén está lleno de incidentes abiertos); los incidentes interrumpidos a mitad del pipeline por un reinicio se marcan como `FAILED` al arrancar (sin base relacional dedicada a retención de largo plazo);
  - **Métricas, logs y trazas (stack LGTM):** retención de corto plazo orientada a investigación operativa reciente (24 horas por defecto en Prometheus).

## 5. Separación entre Demostración y Producción

- En despliegues públicos de demostración, los visitantes anónimos usan por defecto el **Modo Replay** (ejecución grabada), mientras que las ejecuciones reales (**Modo Live**) pueden protegerse con clave dedicada, Cloudflare Turnstile y cooldown global entre activaciones.
- Para uso exclusivo en producción, define `ENABLE_DEMO_MODE=false` en el orquestador: esto oculta el menú **Demostración** en el War Room y deshabilita por completo las rutas `/api/demo/*`.

## 6. Limitaciones conocidas de esta versión

- **Rechazar no restaura el objetivo de la demostración.** Aprobar restaura el servicio de ejemplo (con `autoRestoreOnApprove` activado); rechazar no. La alerta sigue activa y, pasada la ventana de cooldown posterior al rechazo, puede abrirse un incidente nuevo en cada intervalo de repetición de Grafana (`GRAFANA_ALERT_REPEAT_INTERVAL`), con otra llamada al modelo y otro correo, hasta que alguien pulse **Restaurar Servicio**. En modo Live, el botón **Simular incidente** queda deshabilitado mientras el objetivo está degradado.
- **Fallback sin el archivo saludable.** El fallback determinístico restaura el archivo sospechoso a partir de la versión saludable (ref base) que entrega el servidor MCP. Si falla la lectura del archivo en el ref nuevo (head), por ejemplo porque el despliegue eliminó el archivo, el servidor no devuelve esa versión. Si hay una plantilla o un archivo de parche de fallback configurado (`FALLBACK_PATCH_FILE`), el fallback usa su contenido como parche; de lo contrario, genera solo un archivo de comentarios con el resumen, sin intentar restaurar el código. Resolver este caso exige cambiar el contrato `suspect_file` entre el servidor MCP y el orquestador.
- **Contrato de las herramientas MCP.** Las entradas de las 8 herramientas se definen una sola vez (esquema Zod, del que sale el JSON Schema anunciado). Las salidas aún tienen más de una forma: el servidor MCP devuelve paquetes en `snake_case` y el orquestador los traduce.
- **Plazos.** Cada solicitud de salida del servidor MCP tiene un límite de 20 s, por debajo de los 30 s (`MCP_TIMEOUT_MS`) que el orquestador espera por llamada. Las herramientas que encadenan varias solicitudes, como la inspección del diff de despliegue, pueden superar ese plazo, y el orquestador informa un timeout genérico.
- **Valores cortos en la demostración pública.** Durante HackBrasil la demostración usa cooldown tras rechazo de 60 s, supresión de repetición de 30 s, repetición de Grafana cada 1 min y restauración automática al aprobar activada. Los valores por defecto para producción son 900 s, 900 s, 15 min y desactivada.
