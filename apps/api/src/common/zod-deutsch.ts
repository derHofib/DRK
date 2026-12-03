import { z } from "zod";

/**
 * Deutsche Standardmeldungen fuer alle zod-Pruefungen ohne eigenen Text.
 * Der ZodExceptionFilter und die safeParse-Stellen reichen issue.message
 * direkt an die Oberflaeche durch; zod liefert von sich aus Englisch
 * ("Invalid input: expected string, received undefined"). Mit zod 4 aendern
 * sich diese Texte ohnehin, deshalb hier einmal zentral auf Deutsch statt an
 * jeder der ueber hundert Schemastellen einen eigenen Text zu pflegen.
 *
 * Absichtlich als Seiteneffekt beim Import: z.config gilt prozessweit und muss
 * vor dem ersten parse() stehen -- app.module.ts importiert diese Datei als
 * Erstes, damit es fuer den Server und fuer jede e2e-Spec mit AppModule greift.
 */
z.config(z.locales.de());
