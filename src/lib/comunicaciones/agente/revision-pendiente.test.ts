import { test } from "node:test";
import assert from "node:assert/strict";
import { quedoEsperando, quedoSinResultado } from "./revision-pendiente";

test("reconoce cuando nuestro último mensaje dejó a la persona esperando el resultado", () => {
  assert.equal(quedoEsperando("La verificación de tus datos está tardando un poco más de lo normal."), true);
  assert.equal(quedoEsperando("Seguimos revisando tus datos, Luis."), true);
  assert.equal(quedoEsperando("¿En qué ciudad vives?"), false);
  assert.equal(quedoEsperando(null), false);
});

const ia = (contenido: string) => ({ direccion: "saliente", contenido, generado_por_ia: true });
const asp = (contenido: string) => ({ direccion: "entrante", contenido, generado_por_ia: null });
const ANUNCIO = ia("¡Gracias, Luis! Ya tengo tu autorización. Espera un momento mientras consultamos tus datos; en unos minutos te contamos si cumples la preselección.");

test("se despidió con cada «👍» y nunca le contó el resultado", () => {
  const chat = [
    ia("¡Igualmente, Luis! Quedamos atentos a tu teléfono. 👍"),
    asp("Igualmente"),
    ia("¡Dale, Luis! Gracias por tu paciencia. Quedamos atentos y te escribimos pronto. 👍"),
    asp("👍"),
    ANUNCIO,
    asp("Si autorizo"),
  ];
  assert.equal(quedoSinResultado(chat), true);
  // Después de contárselo (dos nuestros seguidos) no se repite, aunque la respuesta haya sido corta.
  assert.equal(quedoSinResultado([ia("¡Gracias, Luis! Quedamos atentos."), ...chat]), false);
});

test("si ya supo el resultado o se le pidió algo, no se le escribe otra vez", () => {
  assert.equal(quedoSinResultado([ia("¡Gracias, Luis! Que tengas un excelente día."), asp("Ok"), ia("¡Buenas noticias! Tu licencia sirve para el cargo. Envíame tu hoja de vida."), ANUNCIO]), false);
  assert.equal(quedoSinResultado([ia("¿Desde cuándo podrías empezar?"), asp("Ok"), ANUNCIO]), false);
  assert.equal(quedoSinResultado([asp("Hola"), ANUNCIO]), false);
  assert.equal(quedoSinResultado([{ direccion: "saliente", contenido: "Gracias, quedamos atentos", generado_por_ia: false }, asp("Ok"), ANUNCIO]), false);
  assert.equal(quedoSinResultado([ANUNCIO]), true);
  assert.equal(quedoSinResultado([]), false);
});
