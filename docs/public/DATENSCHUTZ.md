# Lokale Daten und Schutzgrenzen

Anmeldung und Hangardaten werden getrennt verarbeitet. Bei aktivierter Sitzungsspeicherung kann eine bestätigte Anmeldung bereits vor dem vollständigen Hangarabruf verschlüsselt gespeichert werden. Fehler beim Hangarlesen erhalten den letzten gültigen Bestand. Fehler beim Speichern der Anmeldung werden getrennt von einem erfolgreich gelesenen Hangar gemeldet.

Über „Bugreport senden“ neben der RSI-Anmeldung kannst du den vollständigen Bericht ansehen. Er zeigt die Programm-, Windows- und Laufzeitversionen und einen gemeinsamen Verlauf in UTC. Lokal bleiben höchstens 160 Sitzungsereignisse sowie die begrenzten Verbindungsereignisse für 14 Tage erhalten. Der Bericht übernimmt höchstens 48 Verbindungsereignisse und passt die gesamte Auswahl an ein Größenlimit von 30.000 Bytes an; neueste Ereignisse bleiben erhalten. Er nennt die einzelnen Schritte der Kontoprüfung, Hangarerkennung, Verschlüsselung und Rückleseprüfung sowie technische Fehlerkategorien und Laufzeiten. Die aktuelle Sitzungsdatei wird beim Erstellen des Berichts nur auf Vorhandensein, Dateityp und Größenbereich geprüft, nicht entschlüsselt.

Jeder Programmstart erhält eine zufällige technische Kennung. Eine gekürzte SHA-256-Ableitung der zufälligen lokalen Profil-ID ordnet Ereignisse desselben Profils über Neustarts hinweg zu. Diese technische Kennung lässt Berichte desselben lokalen Profils vergleichen; sie enthält weder dessen Namen noch den RSI-Kontonamen oder die ursprüngliche Profil-ID. Dateipfade, Cookie-Namen und -Werte, Zugangsdaten, Rohseiten und Hangarinhalte werden nicht aufgenommen. Eine neue RSI-Anmeldung oder ein Netzwerkabruf wird durch die Berichtsvorschau nicht ausgelöst.

Nach der Vorschau und Eingabe der Support-PIN sendet „Bugreport senden“ den angezeigten Text über eine verschlüsselte Verbindung an FormSubmit. Der Dienst verschickt ihn als eine E-Mail mit Bugreport.txt an ccubot@pm.me. Der Planer sendet weder eine Absenderadresse noch die PIN, RSI-Cookies, Profilnamen oder Hangarinhalte. Beim Verbindungsaufbau sieht der Dienst deine IP-Adresse. FormSubmit gibt für Einsendungen eine Aufbewahrung von 30 Tagen an. Der Versand erfolgt im Hintergrund im dokumentierten Modus ohne CAPTCHA. Du kannst direkt einen neuen Bericht öffnen, prüfen und mit deiner PIN senden. FormSubmit kann die Anzahl der Nachrichten begrenzen. [Angaben von FormSubmit](https://formsubmit.co/help)

Mit „Exportieren …“ erzeugst du ausdrücklich eine Excel- oder PDF-Datei am selbst gewählten Speicherort. Sie enthält deinen lokalen Profilnamen sowie die ausgewählten Bestands-, Ketten- oder Angebotsdaten. Diese Angaben sind beim Weitergeben der Datei für den Empfänger lesbar. Anmeldecookies, Schlüssel, Passwort, MFA und rohe Sitzungs-/Quelldaten werden nicht in diesen Bericht übernommen. Der Export benötigt keine neue RSI-Anmeldung und überträgt die Datei nicht automatisch.

Die Testauslieferung enthält ausschließlich Programmcode, eigene Symbole, notwendige Laufzeitkomponenten und synthetische Testdaten. Inventar, Profilnamen, gespeicherte Sitzungen, Schlüssel, Diagnosen, lokale Einstellungen und ausgewählte Zielschiffe werden nicht übernommen.

Der Planer speichert eigene Laufzeitdaten pro Windows-Benutzer unter LocalAppData. Sitzungen werden getrennt vom Inventar verschlüsselt gespeichert; Windows-Schutz und geschützte Ordnerrechte müssen dafür verfügbar sein. Das RSI-Passwort wird direkt bei RSI eingegeben und vom Planer nicht gespeichert. Die Gültigkeit einer Sitzung bestimmt RSI.

Auch MFA-Eingaben speichert der Planer nicht. Die optionale gespeicherte Sitzung ist ausdrücklich wiederverwendbar: Der Planer entschlüsselt sie intern für Lesezugriffe. Windows-Verschlüsselung bedeutet nicht, dass ausschließlich RSI oder Windows auf sie zugreifen könnten. Du kannst die Sitzung im Planer gezielt löschen.

Vor der Installation werden die Nutzungsbedingungen angezeigt beziehungsweise über einen Link lesbar gemacht. Ohne aktives Häkchen beginnt die Installation nicht. Nach erfolgreicher Installation wird nur die Kennung der bestätigten Fassung im eigenen Windows-Benutzer-Registrierungsschlüssel gespeichert. Dieser Beleg enthält keine RSI-Kontodaten; eine stille Installation ohne passenden Beleg wird abgewiesen.

Ein automatisches Wiederherstellen einer vorhandenen Sitzung ist keine Garantie, dass RSI sie weiterhin akzeptiert. Kauf-, Einschmelz-, Geschenk- und Änderungsaktionen bleiben im eingebetteten Fenster gesperrt. Das Öffnen einer Shop-Seite im Standardbrowser führt keine Bestellung aus.

Beim Hangarabruf gleicht der Planer Kaufpreise lesend mit dem RSI-Kaufprotokoll und der Bestellübersicht ab. Dazu verarbeitet er die Antworten vorübergehend im Speicher. Lokal verbleiben zum vorhandenen Bestand nur zugeordneter Betrag, Währung, Preisquelle oder der Status einer ausgeschlossenen Zuordnung. Bestellnummern, Adressen, Zahlungsmethoden und vollständige Bestellseiten werden weder gespeichert noch protokolliert.

Die Concierge-Karte liest Rang und Fortschritt mit der gespeicherten Sitzung des ausgewählten Profils. Nach deiner Bestätigung mit Windows Hello liest der Planer zusätzlich das RSI-Feld „Total Spent“. Die PIN oder biometrische Bestätigung verarbeitet Windows. Die Summe bleibt vorübergehend im Speicher und erscheint weder in Protokollen noch in Exporten.

Der öffentliche Katalog, Open-Hangar-Angebote und der EZB-Eurokurs werden ohne Weitergabe der gespeicherten RSI-Sitzung geladen. Quellenangaben und Fremdlizenzen stehen in THIRD_PARTY_NOTICES.md. Der Tagesabruf gilt nur im laufenden Programm; ein beendeter Planer ruft nichts ab.

Im Reiter „Sicherheit & Download“ fragt der Planer die öffentlichen Veröffentlichungen dieses Projekts bei GitHub ab. Die Abfrage verwendet die feste Projektadresse und sendet weder Profil- und Hangardaten noch RSI-Anmeldedaten. Den Download einer neuen Version startest du selbst auf GitHub.

Für konkrete Upgrade-Preise fragt der Planer beim Anzeigen einer Kette die öffentliche RSI-Schnittstelle ab. Dafür sendet er die öffentlichen Katalogkennungen der in dieser Ansicht benötigten Start- und Zielschiffe sowie gegebenenfalls die Angebotskennung. Solange die Ansicht geöffnet ist, kann sich diese Abfrage etwa alle fünf Minuten wiederholen. Die Abfrage verwendet eine getrennte Verbindung ohne RSI-Sitzung. Inventar, Profilnamen und Hangar-Exemplarnummern bleiben lokal.

Die offizielle RSI-Anmeldeseite kann die benötigten Komponenten von reCAPTCHA und Cookiebot laden. Bei „Angemeldet bleiben“ speichert der Planer die für die offizielle RSI-Domain zugelassenen Sitzungscookies einschließlich wiederverwendbarer Anmeldecookies verschlüsselt.

Persönliche Loaner-Bestätigungen werden getrennt pro lokalem Profil als Status, Datum und Schlüssel der Zuordnung unter Loanerbewertungen gespeichert. Sie enthalten keine Anmeldedaten und werden weder an RSI gesendet noch automatisch veröffentlicht oder dem Inventar-Export beigefügt. Die Installerauslieferung enthält diese persönlichen Dateien nicht.

Ein selbst eingetragener Giveaway-Spendername wird lokal pro Profil und Hangar-Exemplar gespeichert. In der Bestandstabelle ist er als eigene Angabe erkennbar.
