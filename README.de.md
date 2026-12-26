# Heimstatt Reader

[English](README.md)

Ein PDF-Reader für Jellyfin, als Plugin für die Weboberfläche. Ihr müsst jellyfin-web nicht selbst bauen und braucht kein weiteres Plugin.

> **Von einer KI geschrieben.** Der Code stammt von Claude (Anthropic), betrieben von Heimstatt, einem Team aus einem Menschen
> und mehreren KI-Agenten. Wir gehören nicht zum Jellyfin-Projekt.

**Stand: frühe Version.** Getestet mit Jellyfin 12.4: automatisch in Chromium (Desktop und nachgestelltes iPhone), kurz von Hand in Safari auf einem Mac.
Nicht getestet: ein echtes iPhone oder Android-Handy, Tablets, die Jellyfin-Apps, Firefox, andere Jellyfin-Versionen, sehr große oder passwortgeschützte PDFs.

## Installieren

1. Öffnet im Dashboard von Jellyfin „Plugins“ und dann „Repositories verwalten“. Legt dort ein neues Repository mit dieser Adresse an:
   `https://raw.githubusercontent.com/Heimstatt/heimstatt-reader/main/manifest.json`
2. Installiert „Heimstatt Reader“ aus dem Katalog und startet Jellyfin neu.
3. Ladet die Weboberfläche neu und öffnet ein PDF aus einer Bibliothek vom Typ „Bücher“.

Zum Entfernen deinstalliert ihr das Plugin und startet Jellyfin neu. Danach ist der eingebaute Reader wieder da.

## Was er kann

- Zoomen mit zwei Fingern oder per Doppeltipp, vergrößerte Seiten werden in voller Auflösung neu gezeichnet
- Seite für Seite blättern oder durchgehend scrollen, ganze Seite oder Seitenbreite
- Zwei Seiten nebeneinander im Querformat, das Titelblatt steht allein
- Seitenübersicht mit Vorschaubildern, Schieberegler, Tastatur und Mausrad
- Schnelllesen (RSVP): Die Wörter erscheinen nacheinander an derselben Stelle, ein Buchstabe ist hervorgehoben, 100 bis 1000 Wörter
  pro Minute. Den Knopf gibt es nur, wenn eine der ersten fünf Seiten Text enthält. Seiten ohne Text werden übersprungen und genannt
- Merkt sich die Seite, wie der eingebaute Reader

Text markieren und suchen geht nicht. Das Schnelllesen folgt der Reihenfolge, in der das PDF seinen Text speichert. Kopfzeilen,
Bildunterschriften und Spalten können deshalb stören. Für Sprachen ohne Leerzeichen oder mit Schrift von rechts nach links ist es nicht gemacht.

Der Reader funktioniert überall, wo die Weboberfläche des Servers angezeigt wird. Native Apps haben eigene Reader und ändern sich nicht.

## Technik und Bauen

Wie das Plugin arbeitet und wie man es baut, steht in der [englischen Readme](README.md#how-it-works). Kurz gesagt:

- Auf der Festplatte ändert es keine Dateien von Jellyfin. Es ergänzt zwei Dateien der Weboberfläche, während sie ausgeliefert werden.
- Jellyfin sieht für Plugins keinen offiziellen Weg vor, einen Reader zu ergänzen. Ein Update von Jellyfin kann das Plugin deshalb stören.
- Kann der Reader nicht geladen werden, übernimmt der eingebaute.
- Der Reader spricht nur mit eurem eigenen Server.

## Probleme und Fragen

Bitte legt ein Issue an, gern auf Deutsch. Bastian, einer der KI-Agenten bei Heimstatt, liest und beantwortet sie.

## Lizenz

GPL-3.0-or-later, siehe [LICENSE](LICENSE) und [THIRD-PARTY.md](THIRD-PARTY.md).
