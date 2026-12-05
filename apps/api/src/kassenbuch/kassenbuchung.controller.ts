import { BadRequestException, Body, Controller, Get, Headers, NotFoundException, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { Authenticated } from "../common/authenticated.decorator";
import { KassenbuchungService } from "./kassenbuchung.service";

const anlegenSchema = z
  .object({
    // Genau eins von beiden -- eine Standort-Buchung (Spassgeld/
    // Freizeitveranstaltung) gehoert dem ganzen Haus, nicht einem
    // einzelnen Klienten. Der Service prueft dieselbe Regel nochmal
    // (fuer Aufrufer, die an diesem Controller vorbeikommen); hier sitzt
    // sie zusaetzlich, damit eine falsche Kombination bereits als 400
    // und nicht erst tiefer im Code auffaellt.
    klientId: z.uuid().optional(),
    standortId: z.uuid().optional(),
    datum: z.string().date(),
    // Grenzen der Postgres-Spalte betrag_cent (integer, 32-Bit signed) --
    // ohne sie wirft ein zu grosser Betrag "numeric field overflow" erst in
    // der Datenbank, als unbehandelter 500. "!== 0" ist fachlich: eine
    // Kassenbuchung ohne jede Geldbewegung ist kein sinnvoller Vorgang
    // (anders als bei rechnung, wo betrag_cent > 0 schon per CHECK erzwungen
    // ist -- hier kann der Betrag auch negativ sein, siehe Kommentar oben).
    betragCent: z
      .number()
      .int()
      .min(-2147483648)
      .max(2147483647)
      .refine((v) => v !== 0, { message: "Der Betrag darf nicht 0 sein." }),
    // Ob das Feld ueberhaupt Pflicht ist (und "Verwendungszweck" oder
    // "Kommentar" heisst) haengt seit Migration 0035 am gewaehlten Typ
    // (kassenbuchung_typ.kommentar_pflicht) -- das kann eine statische
    // Zod-Regel nicht mehr wissen, deshalb hier nur noch optional und die
    // eigentliche Pruefung in kassenbuchung.service.ts::anlegen().
    verwendungszweck: z.string().trim().optional(),
    // Bei einer Sammelbuchung (teile) traegt jeder Teil seinen Typ.
    typId: z.uuid().optional(),
    isoJahr: z.number().int().min(2000).max(2100).optional(),
    isoWoche: z.number().int().min(1).max(53).optional(),
    unterschriftBase64: z.string().optional(),
    teilnehmerKlientIds: z.array(z.uuid()).optional(),
    teilnehmerBenutzerIds: z.array(z.uuid()).optional(),
    zahlungsweg: z.enum(["bar", "ueberweisung"]).optional(),
    zahlungsvermerk: z.string().trim().max(200).optional(),
    teile: z
      .array(
        z.object({
          typId: z.uuid(),
          betragCent: z.number().int().min(-2147483648).max(2147483647),
          verwendungszweck: z.string().trim().max(500).optional(),
        })
      )
      .min(1)
      .max(10)
      .optional(),
    spartopfAntragId: z.uuid().optional(),
    hauskontoArtId: z.uuid().optional(),
  })
  .refine((v) => Boolean(v.klientId) !== Boolean(v.standortId), {
    message: "Entweder klientId oder standortId angeben, nicht beides und nicht keins.",
  })
  .refine((v) => Boolean(v.typId) || Boolean(v.teile?.length), { message: "Buchungstyp fehlt." });

const stornoBeantragenSchema = z.object({
  grund: z.string().trim().min(1, "Grund darf nicht leer sein."),
});

const stornoEntscheidenSchema = z.object({
  entscheidung: z.enum(["genehmigt", "abgelehnt"]),
  grund: z.string().trim().min(1, "Grund darf nicht leer sein.").optional(),
});

const wochenuebersichtSchema = z.object({
  jahr: z.coerce.number().int().min(2000).max(2100),
  kw: z.coerce.number().int().min(1).max(53),
  standortId: z.uuid().optional(),
});

// Wie beim Login: 10/min laesst Vertippen zu, macht Durchprobieren unwirtschaftlich.
const RATEN_SCHRANKE = { default: { limit: 10, ttl: 60_000 } };

const monatsabschlussSchema = z.object({
  klientId: z.uuid(),
  monat: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "monat muss das Format JJJJ-MM haben."),
});

// Kalendertag. Die Regex allein liesse 2026-02-31 durch, das ::date in der
// Datenbank wuerde daraus einen 500 machen -- deshalb der Rundlauf ueber Date.
const tagSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((t) => !Number.isNaN(Date.parse(t)) && new Date(t).toISOString().slice(0, 10) === t);

const entsperrenSchema =z.object({ passwort: z.string().min(1) });

@Controller("kassenbuchungen")
@Authenticated()
export class KassenbuchungController {
  constructor(private readonly kassenbuch: KassenbuchungService) {}

  @Get()
  async list(
    @Query("klientId") klientId?: string,
    @Query("standortId") standortId?: string,
    @Query("von") von?: string,
    @Query("bis") bis?: string,
    @Query("anzahl") anzahlRoh?: string
  ) {
    // safeParse statt parse: kein globaler ZodError-Filter, ein ZodError waere ein 500.
    if (standortId !== undefined && !z.uuid().safeParse(standortId).success) {
      throw new BadRequestException("standortId muss eine gültige ID sein.");
    }
    if ((von !== undefined && !tagSchema.safeParse(von).success) || (bis !== undefined && !tagSchema.safeParse(bis).success)) {
      throw new BadRequestException("von/bis müssen ein Datum (JJJJ-MM-TT) sein.");
    }
    const anzahl = anzahlRoh === undefined ? undefined : Number(anzahlRoh);
    if (anzahl !== undefined && (!Number.isInteger(anzahl) || anzahl < 1 || anzahl > 1000)) {
      throw new BadRequestException("anzahl muss eine ganze Zahl von 1 bis 1000 sein.");
    }
    return this.kassenbuch.findeAlle(klientId || standortId || von || bis || anzahl ? { klientId, standortId, von, bis, anzahl } : undefined);
  }

  /** Kassenstand und Saldo vor einem Stichtag -- fuer die zeitraumgefilterte Liste. */
  @Get("salden")
  async salden(@Query("standortId") standortId?: string, @Query("vor") vor?: string) {
    if (standortId !== undefined && !z.uuid().safeParse(standortId).success) {
      throw new BadRequestException("standortId muss eine gültige ID sein.");
    }
    if (vor !== undefined && !tagSchema.safeParse(vor).success) {
      throw new BadRequestException("vor muss ein Datum (JJJJ-MM-TT) sein.");
    }
    return this.kassenbuch.salden({ standortId, vor });
  }

  /** Staende je Person und Hauskasse plus offene Storno-Antraege (Kopf des Kassenbuchs). */
  @Get("ueberblick")
  async ueberblick(@Query("standortId") standortId?: string, @Query("vor") vor?: string) {
    if (standortId !== undefined && !z.uuid().safeParse(standortId).success) {
      throw new BadRequestException("standortId muss eine gültige ID sein.");
    }
    if (vor !== undefined && !tagSchema.safeParse(vor).success) {
      throw new BadRequestException("vor muss ein Datum (JJJJ-MM-TT) sein.");
    }
    return this.kassenbuch.ueberblick({ standortId, vor });
  }

  @Get("wochenuebersicht")
  async wochenuebersicht(@Query() query: unknown) {
    const { jahr, kw, standortId } = wochenuebersichtSchema.parse(query);
    return this.kassenbuch.wochenuebersicht(jahr, kw, standortId);
  }

  @Get("monatsabschluss")
  async monatsabschluss(@Query() query: unknown, @Res({ passthrough: false }) res: Response) {
    // safeParse statt parse: kein globaler ZodError-Filter, ein ZodError waere ein 500.
    const eingabe = monatsabschlussSchema.safeParse(query);
    if (!eingabe.success) throw new BadRequestException(eingabe.error.issues.map((i) => i.message).join(" "));
    const { pdf, dateiname } = await this.kassenbuch.monatsabschluss(eingabe.data.klientId, eingabe.data.monat);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${dateiname}"`);
    res.send(pdf);
  }

  @Get("darf-buchen")
  async darfBuchen() {
    return this.kassenbuch.darfBuchen();
  }

  @Throttle(RATEN_SCHRANKE)
  @Post("hzl-uebergabe/entsperren")
  async hzlUebergabeEntsperren(@Body() body: unknown) {
    const eingabe = entsperrenSchema.safeParse(body);
    if (!eingabe.success) throw new BadRequestException("Bitte das Passwort eingeben.");
    await this.kassenbuch.hzlUebergabeEntsperren(eingabe.data.passwort);
    return { ok: true };
  }

  // Idempotency-Key als Header (wie im IETF-Entwurf
  // draft-ietf-httpapi-idempotency-key-header), nicht im Koerper: er
  // beschreibt den Versuch, nicht die Buchung. Optional, damit jeder
  // bisherige Aufrufer unveraendert weiterbucht; die Offline-Warteschlange im
  // Web-Client schickt ihn immer mit (Migration 0062).
  @Post()
  async anlegen(
    @Body() body: unknown,
    @Headers("idempotency-key") idempotenzSchluessel: string | undefined,
    @Res({ passthrough: true }) res: Response
  ) {
    if (idempotenzSchluessel !== undefined && !z.uuid().safeParse(idempotenzSchluessel).success) {
      throw new BadRequestException("Idempotency-Key muss eine UUID sein.");
    }
    const { buchung, wiederholt } = await this.kassenbuch.anlegenIdempotent(anlegenSchema.parse(body), idempotenzSchluessel);
    // Gleicher Status und gleicher Koerper wie beim ersten Mal -- fuer den
    // Client ist eine Wiederholung ein Erfolg. Der Header ist nur fuer
    // Tests und Fehlersuche.
    if (wiederholt) res.setHeader("Idempotency-Replayed", "true");
    return buchung;
  }

  @Post(":id/storno-antrag")
  async stornoBeantragen(@Param("id") id: string, @Body() body: unknown) {
    const { grund } = stornoBeantragenSchema.parse(body);
    return this.kassenbuch.stornoBeantragen(id, grund);
  }

  @Patch("storno-antraege/:antragId")
  async stornoEntscheiden(@Param("antragId") antragId: string, @Body() body: unknown) {
    const { entscheidung, grund } = stornoEntscheidenSchema.parse(body);
    return this.kassenbuch.stornoEntscheiden(antragId, entscheidung, grund);
  }

  @Get(":id/verlauf")
  async verlauf(@Param("id") id: string) {
    if (!z.uuid().safeParse(id).success) throw new NotFoundException("Buchung nicht gefunden.");
    return this.kassenbuch.verlauf(id);
  }

  @Get(":id/unterschrift")
  async unterschrift(@Param("id") id: string, @Res({ passthrough: false }) res: Response) {
    const ergebnis = await this.kassenbuch.unterschriftBild(id);
    if (!ergebnis) throw new NotFoundException("Keine Unterschrift für diese Buchung hinterlegt.");
    res.setHeader("Content-Type", "image/png");
    res.setHeader("X-Bild-Hash", ergebnis.hash);
    res.send(ergebnis.bild);
  }
}
