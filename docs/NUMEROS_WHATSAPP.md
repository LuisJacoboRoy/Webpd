# Varios números de WhatsApp con el mismo agente (coexistencia)

Los números de la empresa **no se tiran**: cada número sigue en su app de
WhatsApp Business y el agente de Gemini lo asiste por Cloud API. Meta llama
a esto **coexistencia** ("onboard Business app users").

## 1. Por cada número de la empresa (lo hace Luis, en Meta y en el teléfono)

1. El número sigue activo en la **app WhatsApp Business, versión 2.24.17
   o superior**. No sirve WhatsApp normal.
2. La incorporación la inicia un **socio tecnológico de Meta (Tech
   Provider)** con su registro embebido (Embedded Signup). Meta no la ofrece
   desde su propio panel.
3. En el teléfono llega un mensaje de la cuenta oficial de Meta; ahí se
   confirma la conexión y se elige si se sincronizan hasta 6 meses de
   historial. El número **no se borra ni pierde la app**.
4. Cada número en coexistencia queda en **su propia WABA (1 número por
   WABA)**, con su propio `phone_number_id` y su propio token de acceso
   (usuario del sistema con acceso a esa WABA). El webhook es el mismo para
   todos: `https://pinturas-web.vercel.app/api/webhooks/whatsapp`.

Límites de coexistencia (Meta): rendimiento fijo de ~5 mensajes por segundo,
hay que abrir la app al menos una vez cada 14 días, las listas de difusión
se desactivan, los grupos no se sincronizan y los dispositivos vinculados
se desvinculan al incorporar.

El número de producción actual (+52 1 951 161 2598, phone_number_id
1454836857714079) **no se toca**: ya está solo en API y sigue igual.

## 2. Configuración en Vercel (una sola variable, Secret)

Variable Shared **`WHATSAPP_NUMBERS_JSON`** (producción + preview), con un
arreglo JSON, un objeto por número:

```json
[
  {"phoneNumberId":"1454836857714079","accessToken":"<token producción>",
   "messagingAccountId":"1129795196632856","label":"Diamante pinturas",
   "displayNumber":"+52 1 951 161 2598"},
  {"phoneNumberId":"<id del número 2>","accessToken":"<token número 2>",
   "messagingAccountId":"<cuenta de mensajes número 2>",
   "label":"Sucursal Ferrocarril","displayNumber":"+52 951 ..."}
]
```

Los tokens van solo en Vercel, nunca en el repo ni en el chat. Si la
variable no existe, el agente usa las variables actuales de un solo número
(`WHATSAPP_ACCESS_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID`): nada se rompe.

## 3. Qué cambió en el código (rama `multi-numero`)

- `server/whatsapp-assistant.js`: `resolveWhatsAppNumber(env,
  phoneNumberId)` elige token y número por el `phone_number_id` que trae
  cada mensaje; si el número no está en la lista, usa el de producción.
  El saludo, las imágenes del catálogo, la ubicación y Gemini son los mismos
  para todos los números.
- `api/webhooks/whatsapp.js`: pasa `record.phone_number_id` al asistente.
- `api/whats/send.js`: al responder desde el panel usa el token del número
  que asiste esa conversación (lo sabe por el último evento del webhook).
- `api/whats/data.js`: cada conversación trae `businessNumber` y
  `businessPhoneNumberId`, y el panel lista los números en
  `businessNumbers`.
- `components/WhatsPanel.tsx`: el selector "Número asistiendo" ya no es un
  toggle visual: filtra de verdad por número de la empresa.

## 4. Prueba por número

Mandar un mensaje de WhatsApp al número nuevo: el agente responde con el
saludo fijo y, si piden un producto, con su foto del catálogo. En el panel
la conversación aparece con "Asistió <número de la empresa>".
