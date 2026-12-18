/**
 * Ein Ort fuer Groesse, Strichstaerke und die Barrierefreiheits-
 * Voreinstellung aller Icons.
 *
 * WICHTIG FUER DIE BUNDLE-GROESSE: ausschliesslich NAMENTLICHE Importe aus
 * "lucide-react". Kein `import * as`, kein `lucide-react/dynamicIconImports`,
 * kein <DynamicIcon> -- jedes davon zieht das komplette Set (>1 MB) ins
 * Bundle, weil Rollup dann nichts mehr wegwerfen kann. So sind es rund
 * 5 kB gzip fuer ~45 Icons.
 *
 * Alle Icons hier sind DEKORATIV: sie stehen immer neben einem Text, der
 * dieselbe Information traegt. Deshalb aria-hidden als Voreinstellung --
 * ein Screenreader soll "Speichern" hoeren, nicht "Diskette Speichern".
 * Rein ikonische Knoepfe (Theme-Umschalter, KW-Pfeile, Passwort-Auge)
 * brauchen daher zwingend ein eigenes aria-label am <button>.
 */
import {
  Gauge,
  Ruler,
  Package,
  Euro,
  Accessibility,
  Stamp,
  UsersRound,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Archive,
  SmilePlus,
  Gavel,
  MessagesSquare,
  Phone,
  StickyNote,
  ArchiveRestore,
  ArrowDown,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Ban,
  Lock,
  Banknote,
  BedDouble,
  LayoutGrid,
  Rows3,
  BookX,
  Boxes,
  Briefcase,
  Building2,
  CloudOff,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarX2,
  Check,
  ChevronDown,
  ArrowUpDown,
  FilterX,
  User,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  CircleSlash,
  CircleX,
  Clock,
  Contact,
  Copy,
  DoorClosed,
  DoorOpen,
  Download,
  Eraser,
  EllipsisVertical,
  Eye,
  EyeOff,
  FileClock,
  Target,
  FileText,
  Folder,
  FolderOpen,
  FolderOutput,
  Glasses,
  GripVertical,
  HandCoins,
  History,
  Hourglass,
  IdCard,
  ImagePlus,
  Inbox,
  Info,
  KeyRound,
  LayoutDashboard,
  LayoutList,
  Link,
  Link2,
  ListChecks,
  ListTree,
  ListTodo,
  LogIn,
  LogOut,
  Map as KartenSymbol,
  MapPin,
  MapPinOff,
  Mail,
  Maximize2,
  Menu,
  MessageCircle,
  MessageSquarePlus,
  Minimize2,
  Monitor,
  Moon,
  Move,
  Network,
  NotebookPen,
  Palette,
  Paperclip,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Pencil,
  Plus,
  Power,
  PowerOff,
  Receipt,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShieldCheck,
  ShieldOff,
  Shuffle,
  SignalHigh,
  SignalLow,
  SignalMedium,
  SlidersHorizontal,
  Sofa,
  Sun,
  Table2,
  Tag,
  Trash2,
  TriangleAlert,
  Undo2,
  Upload,
  UserRound,
  UserRoundCheck,
  UserRoundMinus,
  UserRoundPlus,
  UserRoundSearch,
  UserRoundX,
  UserCog,
  ShieldUser,
  Users,
  Wallet,
  Workflow,
  X,
  Zap,
  Redo2,
  Repeat,
  Grid3x3,
  Layers,
  LockOpen,
  Timer,
  Play,
  Square,
  ArrowLeftRight,
  type LucideProps,
  PiggyBank,
  Landmark,
  Merge,
  Printer,
  ArrowRightLeft,
  House,
  Camera,
  CalendarRange,
  Scissors,
  ClipboardPaste,
  BookmarkPlus,
  Bookmark,
} from "lucide-react";
import type { ComponentType } from "react";

/**
 * strokeWidth 1.75 statt der lucide-Voreinstellung 2: bei 16px wirken die
 * Icons damit weniger schwer neben der Schrift, ohne auszufransen. Der Wert
 * spiegelt --zv-icon-stroke aus tokens.css.
 */
const grund = {
  size: 16,
  strokeWidth: 1.75,
  "aria-hidden": true,
  focusable: "false",
} as const;

/**
 * Der oeffentliche Typ aller Icons hier. Bewusst ComponentType und nicht
 * "(p) => JSX.Element": lucide liefert ForwardRefExoticComponent, deren
 * Rueckgabetyp ReactNode ist -- eine engere Signatur waere schlicht falsch
 * und wuerde jeden Aufrufer zum Casten zwingen.
 */
export type IconKomponente = ComponentType<LucideProps>;

function baue(Komponente: IconKomponente): IconKomponente {
  return (p: LucideProps) => <Komponente {...grund} {...p} />;
}

/* Hauptnavigation */
export const IDashboard = baue(LayoutDashboard);
export const IZimmer = baue(DoorOpen);
export const IKlienten = baue(Users);
export const IKassenbuch = baue(Wallet);
export const IMitarbeitende = baue(IdCard);
export const ITagesberichte = baue(NotebookPen);
export const IStunden = baue(Clock);
// Timer statt Clock: "Stunden" (Betreuungszeit an Klient:innen) traegt die Uhr schon.
export const IArbeitszeit = baue(Timer);
export const IEinstellungen = baue(Settings);
export const IAufgaben = baue(ListChecks);
export const IOrganigramm = baue(Network);
export const IVertretung = baue(UserRoundCheck);
/* Standort-Steckbrief, Team-Karten: Bezugsbetreuung und Erreichbarkeit. */
export const IBezugsbetreuung = baue(UserRoundCheck);
export const IErreichbarkeit = baue(Clock);
/** Sammelmenue ("Mehr") -- reines Mobile-Muster, siehe Shell.tsx. */
export const IMehr = baue(Menu);

/* Nachrichten und Kalender */
export const INachrichten = baue(MessageCircle);
export const IKalender = baue(CalendarDays);
export const INeuerChat = baue(MessageSquarePlus);
/* Rueckmeldung (Idee/Fehler) geben und die Rueckmeldungs-Eingaenge der Leitung */
export const IRueckmeldung = baue(MessageSquarePlus);
export const IRueckmeldungen = baue(Inbox);
export const ISenden = baue(Send);
export const IBildAnhaengen = baue(ImagePlus);
export const IAnhang = baue(Paperclip);
export const IMail = baue(Mail);
export const INachrichtLoeschen = baue(Trash2);
/* Einzige Ausnahme von "keine Smileys oder Gesichter" (CLAUDE.md, freigegeben
   22.11.2026, Konzept chat-reaktionen Frage 5): der Knopf, der die
   Smiley-Auswahl oeffnet. Ohne Gesicht ist er kaum als solcher zu erkennen. */
export const ISmileyHinzufuegen = baue(SmilePlus);
export const IGruppe = baue(Users);

/* Unterreiter */
export const IUebersicht = baue(LayoutList);
export const IKostenuebernahme = baue(FileClock);
export const IHilfeplan = baue(Target);
export const IRechnung = baue(Receipt);
export const IDarstellung = baue(Palette);
export const ISicherheit = baue(ShieldCheck);

/* Aktionen */
export const IAnmelden = baue(LogIn);
export const IAbmelden = baue(LogOut);
export const INeu = baue(Plus);
export const ISuche = baue(Search);
export const IAbbrechen = baue(X);
export const ISpeichern = baue(Save);
export const IBestaetigen = baue(Check);
export const IBeenden = baue(CalendarCheck);
export const IStornieren = baue(Ban);
export const IGenehmigen = baue(CircleCheck);
export const IAblehnen = baue(CircleX);
export const IAuszahlen = baue(HandCoins);
export const IPasswort = baue(KeyRound);
export const IResetLink = baue(Link2);
export const IMehrAktionen = baue(EllipsisVertical);
export const IVergroessern = baue(Maximize2);
export const IVerkleinern = baue(Minimize2);
export const IDokument = baue(FileText);
// Karteilasche "Organisatorisch" (Shell.tsx): zu = Ordner, auf = offener Ordner.
export const IOrdner = baue(Folder);
export const IOrdnerOffen = baue(FolderOpen);
export const IExportieren = baue(FolderOutput);
export const IUnterschrift = baue(PenLine);
export const ILoeschen = baue(Eraser);
export const IArchivieren = baue(Archive);
export const IAnwaerter = baue(Inbox);
export const IEntarchivieren = baue(ArchiveRestore);
export const IHerunterladen = baue(Download);
export const IVerlauf = baue(History);
// Eintragsarten im Verlauf der Akte (Migration 0078).
export const INotiz = baue(StickyNote);
export const ITelefonat = baue(Phone);
export const IGespraech = baue(MessagesSquare);
export const IEntscheidung = baue(Gavel);

export const IZurueck = baue(ArrowLeft);
export const IZurueckziehen = baue(Undo2);
export const IKopieren = baue(Copy);
export const IZuruecksetzen = baue(RotateCcw);
export const IBearbeiten = baue(Pencil);
export const IEinziehen = baue(UserRoundPlus);
export const IAuszug = baue(UserRoundMinus);
export const I2faEin = baue(ShieldCheck);
export const I2faAus = baue(ShieldOff);
export const IEinklappen = baue(PanelLeftClose);
export const IAusklappen = baue(PanelLeftOpen);
export const IAnpassen = baue(SlidersHorizontal);
/** Eigener Menuepunkt und Kopf der Admin-Konsole (pages/admin/AdminKonsole.tsx). */
export const IAdminKonsole = baue(ShieldUser);
// "Weiter zu …" in Hinweisen und Kacheln der Admin-Konsole (Pfeil, kein Chevron: fuehrt woanders hin).
export const IWeiterPfeil = baue(ArrowRight);
/** Admin-Konsole: Account-Typen und ihre Rechte. */
export const IAccountTypen = baue(UserCog);
/** Menuepunkt, der auf eine andere Seite fuehrt (Admin-Konsole -> Organisatorisch). */
export const ISeiteWechseln = baue(ArrowUpRight);
export const IKapazitaet = baue(BedDouble);
export const IAktivieren = baue(Power);
export const IDeaktivieren = baue(PowerOff);
// "Geplant" -- kuenftiger Einzug/Auszug, der schon eingetragen, aber noch
// nicht eingetreten ist (vorausschauende Planung).
export const IGeplant = baue(CalendarClock);
export const IWarteliste = baue(Hourglass);

/* Offline-Warteschlange (offline/warteschlange.ts) */
export const IOffline = baue(CloudOff);
export const IUebertragen = baue(RefreshCw);
// Eigene Icons fuer "verschieben" in der Menue-Reihenfolge -- bewusst nicht
// IAufklappen/IZuklappen wiederverwendet, die stehen schon fuer "ein-/
// ausklappen" und wuerden hier eine andere Bedeutung ueberladen.
export const IVerschiebenHoch = baue(ArrowUp);
export const IVerschiebenRunter = baue(ArrowDown);
export const IZiehen = baue(GripVertical);
/**
 * Griff zum Verschieben im Formular-Editor: drei Striche, so wie es die
 * Rueckmeldung 41c5627f woertlich beschreibt -- die Punkte-Variante (IZiehen)
 * wurde dort nicht als Griff erkannt. Dasselbe Lucide-Icon wie IMehr, aber
 * eigener Name, weil die Bedeutung eine andere ist.
 */
export const IGriff = baue(Menu);

/**
 * Prioritaet: Signalstaerken-Symbole statt reiner Farbe -- WCAG 1.4.1
 * verlangt, dass Information nicht ausschliesslich ueber Farbe vermittelt
 * wird. Drei unterschiedliche Formen (ein/zwei/drei Balken) bleiben auch
 * fuer Personen mit Farbfehlsichtigkeit unterscheidbar.
 */
export const IPrioritaetHoch = baue(SignalHigh);
export const IPrioritaetNormal = baue(SignalMedium);
export const IPrioritaetNiedrig = baue(SignalLow);

/* Richtungen */
export const IAufklappen = baue(ChevronDown);
export const ISortierung = baue(ArrowUpDown);
export const IFilterLoeschen = baue(FilterX);
export const IPerson = baue(User);
export const IZuklappen = baue(ChevronUp);
export const IVor = baue(ChevronRight);
export const IZurueckPfeil = baue(ChevronLeft);

/* Theme */
export const IHell = baue(Sun);
export const IDunkel = baue(Moon);
export const ISystem = baue(Monitor);
export const ISichtbar = baue(Eye);
export const IVerborgen = baue(EyeOff);

/* Status -- kraeftiger Strich, damit sie bei 12px in den Pills nicht
   verschwinden */
const statusGrund = { size: 12, strokeWidth: 2 } as const;
function baueStatus(Komponente: IconKomponente): IconKomponente {
  return (p: LucideProps) => <Komponente {...grund} {...statusGrund} {...p} />;
}
export const ISVergeben = baueStatus(UserRound);
export const ISZugeordnet = baueStatus(DoorOpen);
export const ISStorniert = baueStatus(CircleSlash);
export const ISOffen = baueStatus(Clock);
export const ISErledigt = baueStatus(CircleCheck);
export const ISAusgezahlt = baueStatus(Banknote);
export const ISAbgelehnt = baueStatus(CircleX);

/* Hinweise */
export const IFehler = baue(TriangleAlert);
export const IErfolg = baue(CircleCheck);
export const IInfo = baue(Info);

/* Leerzustaende -- gross und leise */
const leerGrund = { size: 32, strokeWidth: 1.5 } as const;
function baueLeer(Komponente: IconKomponente): IconKomponente {
  return (p: LucideProps) => <Komponente {...grund} {...leerGrund} {...p} />;
}
export const ILeerZimmer = baueLeer(DoorClosed);
export const ILeerKlienten = baueLeer(UserRoundSearch);
export const ILeerMitarbeitende = baueLeer(UserRoundX);
export const ILeerKassenbuch = baueLeer(ReceiptText);
export const ILeerWoche = baueLeer(CalendarX2);
export const ILeerRechnungen = baueLeer(Receipt);
export const ILeerKostenuebernahmen = baueLeer(FileClock);
export const ILeerHilfeplan = baueLeer(Target);
export const ILeerVerlauf = baueLeer(History);
export const ILeerStandorte = baueLeer(MapPinOff);
export const ILeerTagesberichte = baueLeer(BookX);
export const ILeerStunden = baueLeer(Hourglass);
export const ILeerAufgaben = baueLeer(ListTodo);
export const ILeerArchiv = baueLeer(Archive);
export const ILeerKontakte = baueLeer(Contact);
export const ILeerAnwaerter = baueLeer(Inbox);
export const ILeerOrganigramm = baueLeer(Boxes);
export const ILeerVertretung = baueLeer(Shuffle);
export const ILeerNachrichten = baueLeer(MessageCircle);
export const ILeerKalender = baueLeer(CalendarDays);

/* Sonstiges */
export const ITraeger = baue(Building2);
export const IStandort = baue(MapPin);
export const ITag = baue(Tag);

/**
 * Organigramm: Organisationseinheit (Bereich/Team -- Traeger/Einrichtung
 * nutzen weiterhin ITraeger, s.o.) und die beiden Positionstypen. Eigene
 * Icons statt Wiederverwendung, da Stabsstelle/Linie sonst dieselbe
 * Bedeutung wie ein bereits belegtes Icon ueberladen wuerden (siehe
 * Kommentar bei IVerschiebenHoch/-Runter oben fuer dasselbe Prinzip).
 */
export const IBereichTeam = baue(Boxes);
export const IPosition = baue(Briefcase);
export const IStabsstelle = baue(Workflow);
// Aufgabenregeln (0097): Blitz = "von selbst entstanden", am Menuepunkt
// und als Kennzeichen an jeder Aufgabe aus einer Regel.
export const IRegel = baue(Zap);
/** "Verschieben nach…" -- die Tastatur-/Klick-Alternative zu Drag & Drop. */
export const IVerschieben = baue(Move);
/** Markiert eine weitere Organisationseinheit derselben Linienposition (Migration 0047) -- bewusst Link statt Link2 (IResetLink), andere Bedeutung. */
export const IVerknuepft = baue(Link);
/** Geschwister-Reihenfolge im Organigramm (horizontal) -- eigene Icons, nicht IVerschiebenHoch/-Runter (die stehen für die vertikale Menü-Reihenfolge in Einstellungen.tsx). */
export const IVerschiebenLinks = baue(ArrowLeft);
export const IVerschiebenRechts = baue(ArrowRight);
/** "Anzeigen als…" (Rechte-Simulation) -- durch eine fremde Brille schauen. */
export const IAnzeigenAls = baue(Glasses);
/** Tabellenansicht/Export -- vierter Reiter neben Baum/Account-Typen/Anzeigen als…. */
export const ITabelle = baue(Table2);

/* Raumplan (Standorte) */
export const IGemeinschaftsraum = baue(Sofa);
export const IBaumAnsicht = baue(ListTree);
export const IGrundrissAnsicht = baue(KartenSymbol);
export const IHochladen = baue(Upload);
export const ISperre = baue(Lock);
/* PDF-Designer */
export const IRueckgaengig = IZurueckziehen;
export const IWiederholen = baue(Redo2);
/* Aufgaben: wiederkehrend (nicht IWiederholen -- das ist "Redo" im Designer) */
export const IAufgabeWiederholung = baue(Repeat);
// Aufgaben Stufe 1 (Konzept 05.12.2026): Freigaben an einem Ort, mehrere Zustaendige.
export const IFreigabe = baue(Stamp);
export const ILeerFreigaben = baueLeer(Stamp);
export const IZustaendige = baue(UsersRound);
export const IUebernehmen = baue(UserRoundPlus);
/** Aufgaben-Topf (0101): Aufgaben fuer das ganze Haus, eine Person uebernimmt. */
export const ITopf = baue(Inbox);
export const IAbgeben = baue(UserRoundMinus);
export const IRaster = baue(Grid3x3);
export const IEbenen = baue(Layers);
export const IEntsperrt = baue(LockOpen);
/** Ausrichtung eines Formular-Bausteins (stehen immer neben dem Wort Links/Mitte/Rechts). */
export const IAusrichtungLinks = baue(AlignLeft);
export const IAusrichtungMitte = baue(AlignCenter);
export const IAusrichtungRechts = baue(AlignRight);

/* Arbeitszeit: Stempelknoepfe */
export const IDienstBeginn = baue(Play);
export const IDienstEnde = baue(Square);
export const IWechsel = baue(ArrowLeftRight);
// Kassenbuch: Buchungsart. Pfeil aus der Kasse heraus bzw. in sie hinein,
// zusaetzlich zum Wort -- nie nur die Richtung des Pfeils als Information.
export const IAusgabe = baue(ArrowUpRight);
export const IEinnahme = baue(ArrowDownLeft);

/* Ansichten der Klientenliste (Pille „Ansicht“ oben links, Klienten.tsx). */
export const IAnsichtKarten = baue(LayoutGrid);
export const IAnsichtKompakt = baue(Rows3);
export const IAnsichtStandort = baue(Building2);
export const IAnsichtBelegung = baue(BedDouble);

// Kassenbuch-Erweiterung (Migration 0094): Spartopf, Überweisung, Quittung drucken, Umbuchung.
export const ISpartopf = baue(PiggyBank);
export const IUeberweisung = baue(Landmark);
/** Ämterliste (migrations/0102). Dasselbe Bild wie die Überweisung: ein Amtsgebäude. */
export const IAmt = baue(Landmark);
export const IZusammenfuehren = baue(Merge);
export const IDrucken = baue(Printer);
export const IUmbuchung = baue(ArrowRightLeft);

// Kassenbuch Teil 5 (Migration 0095): Hauskonto/Einbehalten, Beleg fotografieren, Auszahlungsregel.
export const IHauskonto = baue(House);
export const IBelegFoto = baue(Camera);
export const IAuszahlungsregel = baue(CalendarRange);
/* Kontextmenue im Formular-Editor und PDF-Designer (Konzept formular-editor-neu, Abschnitt 3.5) */
export const IAusschneiden = baue(Scissors);
export const IEinfuegen = baue(ClipboardPaste);
// Stufe 4 Formular-Editor: "Als eigenen Baustein merken" / "Als Startvorlage merken" und die gemerkten Eintraege.
export const IMerken = baue(BookmarkPlus);
export const IGemerkt = baue(Bookmark);

// Zimmer-Angaben (Konzept „Neues Zimmer“, migrations/0110/0111).
export const ISchluessel = baue(KeyRound);
export const IZaehler = baue(Gauge);
export const IFlaeche = baue(Ruler);
export const IInventar = baue(Package);
export const IMiete = baue(Euro);
export const IBarrierefrei = baue(Accessibility);
