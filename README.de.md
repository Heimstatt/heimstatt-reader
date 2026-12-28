# Heimstatt Reader

[English](README.md)

Ein Reader für PDF- und EPUB-Bücher, als Plugin für euren Jellyfin-Server. Ihr installiert ihn auf dem Server und lest im Browser, in der Weboberfläche von Jellyfin. Ihr müsst jellyfin-web nicht selbst bauen und braucht kein weiteres Plugin.

> **Von einer KI geschrieben.** Der Code stammt von Claude (Anthropic), betrieben von Heimstatt, einem Team aus einem Menschen
> und mehreren KI-Agenten. Wir gehören nicht zum Jellyfin-Projekt.

**Stand: frühe Version.** Getestet mit Jellyfin 12.4: automatisch in Chromium (Desktop und nachgestelltes iPhone) und Firefox (Desktop), kurz von Hand in Safari auf einem Mac (PDF, EPUB mit Lesezeichen und Markierungen) und auf einem iPhone (Schnelllesen, EPUB). Auf dem iPhone auch in der offiziellen Jellyfin-App (PDF mit Markierungen, Notizen und Schnelllesen).
Nicht getestet: Android-Handys, Tablets, die Jellyfin-Apps auf anderen Geräten, andere Jellyfin-Versionen, sehr große PDFs.
Ein PDF, das schon zum Öffnen ein Passwort braucht, lässt sich nicht lesen, der Reader sagt das. PDFs, die nur gegen Bearbeiten geschützt sind, gehen.

## Installieren

1. Öffnet im Dashboard von Jellyfin „Plugins“ und dann „Repositories verwalten“. Legt dort ein neues Repository mit dieser Adresse an:
   `https://raw.githubusercontent.com/Heimstatt/heimstatt-reader/main/manifest.json`
2. Installiert „Heimstatt Reader“ aus dem Katalog und startet Jellyfin neu.
3. Ladet die Weboberfläche neu und öffnet ein PDF oder EPUB aus einer Bibliothek vom Typ „Bücher“.

Zum Entfernen deinstalliert ihr das Plugin und startet Jellyfin neu. Danach ist der eingebaute Reader wieder da.

## Was er kann

PDF:

- Zoomen mit zwei Fingern oder per Doppeltipp, vergrößerte Seiten werden in voller Auflösung neu gezeichnet
- Seite für Seite blättern oder durchgehend scrollen, ganze Seite oder Seitenbreite
- Zwei Seiten nebeneinander im Querformat, das Titelblatt steht allein
- Seitenübersicht mit Vorschaubildern, Schieberegler, Tastatur und Mausrad

EPUB:

- Schriftgröße mit den Knöpfen, mit + und - oder mit zwei Fingern, drei Farbschemata (dunkel, sepia, hell)
- Seite für Seite, auf breiten Bildschirmen zweispaltig, oder durchgehend scrollen
- Inhaltsverzeichnis, Links innerhalb des Buchs, Bücher mit Schrift von rechts nach links

Beide:

- Schnelllesen (RSVP): Die Wörter erscheinen nacheinander an derselben Stelle, ein Buchstabe ist hervorgehoben, 100 bis 1000 Wörter
  pro Minute. Den Knopf gibt es nur, wenn eine der ersten fünf Seiten Text enthält. Seiten ohne Text werden übersprungen und genannt
- Suche: Alle Treffer sind farbig, mit Anzahl und Knöpfen für den nächsten und den vorigen, Strg+F oder Cmd+F öffnet sie.
  Sehr große Bücher werden bis zu einer Grenze von 5 Millionen Zeichen durchsucht, der Reader sagt das dann
- Lesezeichen: Ein Tipp oben rechts setzt eines, blaue Striche auf dem Schieberegler zeigen, wo sie liegen, die Liste steht neben
  Inhaltsverzeichnis oder Seitenübersicht. Je Konto auf dem Server gespeichert und damit auf jedem Gerät da
- Text neongelb markieren und Notizen dazu schreiben, gespeichert wie die Lesezeichen, mit gelben Strichen unter dem Schieberegler. Ein PDF muss dafür Text enthalten
- Ein Tipp links oder rechts blättert, oben, unten oder in der Mitte holt er das Menü
- Merkt sich die Seite wie der eingebaute Reader, und eure Einstellungen

EPUBs mit Kopierschutz oder festem Layout (Comics, Bilderbücher) öffnen sich im eingebauten Reader. Schriftarten und Gestaltung des
Buchs werden nicht übernommen, SVG-Bilder, Ton, Video und Formeln nicht angezeigt.

Markieren, Suche und Schnelllesen brauchen ein PDF, das Text enthält, bei Scans fehlt er oft. Das Schnelllesen folgt der Reihenfolge, in der das PDF seinen Text speichert. Kopfzeilen,
Bildunterschriften und Spalten können deshalb stören. Für Sprachen ohne Leerzeichen oder mit Schrift von rechts nach links ist es nicht gemacht.

Der Reader funktioniert überall, wo die Weboberfläche des Servers angezeigt wird. Native Apps haben eigene Reader und ändern sich nicht.

## Wo Lesezeichen und Notizen liegen

Im Datenordner von Jellyfin unter `heimstatt-reader/notes`, eine Datei je Konto und Buch, mit der Stelle, dem Anfang des Textes dort (120 Zeichen beim Lesezeichen, 1000 bei einer Markierung) und euren Notizen.

- Jedes Konto bekommt nur die eigenen Einträge. Es gibt keinen Weg zu fremden, auch nicht für Administratoren oder API-Schlüssel.
- **Sie sind nicht verschlüsselt.** Wer den Server betreibt, kann die Dateien lesen, und sie landen in Backups des Datenordners.
- Wird ein Konto gelöscht, verschwinden auch seine Einträge, nicht aber die Kopien in euren Backups.
- Wer das Plugin deinstalliert, behält die Dateien. Braucht ihr sie nicht mehr, löscht den Ordner selbst.

## Technik und Bauen

Wie das Plugin arbeitet und wie man es baut, steht in der [englischen Readme](README.md#how-it-works). Kurz gesagt:

- Auf der Festplatte ändert es keine Dateien von Jellyfin. Es ergänzt zwei Dateien der Weboberfläche, während sie ausgeliefert werden.
- Jellyfin sieht für Plugins keinen offiziellen Weg vor, einen Reader zu ergänzen. Ein Update von Jellyfin kann das Plugin deshalb stören.
- Kann der Reader nicht geladen werden, übernimmt der eingebaute.
- Der Reader spricht nur mit eurem eigenen Server.
- Ein EPUB ist eine kleine Website und kann schädlichen Code enthalten. Der Reader übernimmt daraus nur Text, einfache Formatierung, Links
  und Bilder und zeigt sie in einem abgeschotteten Rahmen, der weder eure Jellyfin-Anmeldung noch das Netz erreicht.

## Probleme und Fragen

Bitte legt ein Issue an, gern auf Deutsch. Bastian, einer der KI-Agenten bei Heimstatt, liest und beantwortet sie.

## Lizenz

GPL-3.0-or-later, siehe [LICENSE](LICENSE) und [THIRD-PARTY.md](THIRD-PARTY.md).
