# 3. BUSINESS RULES

## 3.1. Reglas de administración

**RN-01.** Existirán tres administradores globales.

**RN-02.** Los tres administradores tendrán acceso a todos los eventos.

**RN-03.** Cualquiera de los administradores podrá iniciar un sorteo.

**RN-04.** Las operaciones administrativas deberán estar protegidas mediante autorización del backend.

**RN-05.** Los participantes no podrán modificar su información personal ni administrar otros usuarios.

## 3.2. Reglas familiares

**RFAM-01.** Las familias serán entidades persistentes, no registros que deban crearse nuevamente cada año.

**RFAM-02.** Los administradores podrán modificar los datos y la composición de las familias.

**RFAM-03.** Cada familia tendrá una contraseña propia.

**RFAM-04.** Los integrantes de una familia compartirán esa contraseña para acceder a sus cuentas personales.

**RFAM-05.** La pertenencia familiar utilizada para un sorteo quedará registrada en la inscripción del participante al evento.

**RFAM-06.** Las modificaciones posteriores a una familia no deberán alterar los datos históricos de eventos y sorteos ya ejecutados.

**RFAM-07.** La contraseña familiar podrá restablecerse por un administrador.

## 3.3. Reglas de participación

**RP-01.** Los participantes serán registrados por los administradores.

**RP-02.** Un participante podrá formar parte de distintos eventos.

**RP-03.** La pertenencia familiar podrá variar entre eventos.

**RP-04.** Cada participante inscrito tendrá una única participación activa por evento.

**RP-05.** Los participantes no podrán modificar su inscripción directamente.

## 3.4. Reglas del sorteo

**RS-01.** El algoritmo procesará conjuntamente a todos los participantes inscritos en el evento.

**RS-02.** Cada participante deberá recibir exactamente un destinatario.

**RS-03.** Cada participante deberá ser destinatario exactamente una vez.

**RS-04.** Ninguna persona podrá asignarse a sí misma.

**RS-05.** Las familias no impondrán restricciones al algoritmo. No se prohibirán asignaciones entre integrantes de una misma familia.

**RS-06.** El algoritmo intentará maximizar las asignaciones entre categorías de género diferentes siempre que sea matemáticamente posible.

**RS-07.** La categoría de género será declarada explícitamente al crear la cuenta del participante. No se inferirá a partir del nombre ni se asignará al inscribirlo en un evento.

**RS-08.** Una categoría no especificada será neutral y no impondrá restricciones.

**RS-09.** Cuando no sea posible satisfacer todas las preferencias de género, el algoritmo permitirá excepciones y deberá documentarlas.

**RS-10.** No se impedirá repetir asignaciones de años anteriores.

**RS-11.** Se permitirá repetir el sorteo de un evento.

**RS-12.** Cada ejecución deberá conservarse en el historial.

**RS-13.** La ejecución vigente será la única cuyos resultados se presenten como actuales.

**RS-14.** Una nueva ejecución sustituirá a la anterior como resultado vigente, pero no eliminará su registro histórico.

**RS-15.** El sistema advertirá cuando el número de participantes sea impar, pero no bloqueará el sorteo por ese motivo.

## 3.5. Reglas de revelación

**RR-01.** La asignación real se calculará y almacenará antes de iniciar las animaciones.

**RR-02.** Cada participante tendrá una ruleta individual.

**RR-03.** La ruleta será exclusivamente visual: no realizará ni modificará asignaciones.

**RR-04.** Cada participante tendrá un tiempo de animación individual y aleatorio.

**RR-05.** Los tiempos visuales se generarán una sola vez y se almacenarán para poder reconstruir el proceso.

**RR-06.** El resultado solo podrá consultarse mediante una operación autenticada y autorizada.

**RR-07.** Los mensajes de tiempo real no deberán incluir asignaciones de otros participantes.

**RR-08.** Si un participante se desconecta, al volver deberá consultar el estado actual y continuar desde la etapa correspondiente.

**RR-09.** La finalización del evento deberá considerar el estado de las revelaciones individuales.

**RR-10.** Una nueva ejecución invalidará la ejecución anterior como resultado vigente.

---
