# Sarevoc´s CCU Planer

[Deutsch](#deutsch) | [English](#english)

![Sarevoc´s CCU Planer](docs/public/ccu-community-github.png)

## Deutsch

### Beschreibung

Sarevoc´s CCU Planer ist ein unabhängiges Fanprogramm für Star Citizen auf Windows 11. Du kannst deinen Hangarbestand mit Schiffen, Fahrzeugen, CCUs, Spielzugängen und Add-ons einsehen und Upgrade-Ketten planen. **0.3.146 Alpha** ist als kostenlose Testversion verfügbar.

Beim Start unterscheidet der Planer zwischen einer offenen Cookie-Auswahl und einer benötigten RSI-Anmeldung. Du siehst jetzt auch, wenn der Hangar gelesen wurde, die Sitzung aber nicht gespeichert werden konnte.

Der Warbond-Kaufoptimierer vergleicht beide Wege bis zum Ziel mit denselben Preisen und berücksichtigt weitere Warbond-Rabatte. Bei unklarer Seitenfolge im Hangar wartet er mit Kaufempfehlungen, bis ein vollständiger Abruf vorliegt.

Du kannst einen weiteren Bugreport direkt nach dem ersten senden. Öffne dafür die Vorschau erneut, prüfe den Inhalt und bestätige mit deiner Support-PIN. FormSubmit kann eigene Versandlimits setzen.

[Installer und Anleitung](https://github.com/Nitrolaus/Sarevocs-CCU-Planer/releases/tag/v0.3.146-alpha) | [Fehler melden](https://github.com/Nitrolaus/Sarevocs-CCU-Planer/issues/new?template=fehler.yml)

**Update per Doppelklick:** Beende den Planer vollständig einschließlich Tray, lade die neue MSI herunter und öffne sie. Der bisherige Programmordner ist vorausgewählt. Die alte heruntergeladene MSI und ein Terminalbefehl sind beim regulären Versionsupdate nicht mehr nötig; der von Windows verwaltete Installer-Cache bleibt erforderlich. Bei einer Neuinstallation wählst du den Programmordner selbst. Einen gemeinsam beschreibbaren Programmordner kannst du nach einer deutlichen Risikoabfrage freigeben. Windows muss dir den Schreibzugriff erlauben. Dieselbe bereits installierte Version bietet Reparatur und Deinstallation.

**Adminfreigabe bei Bedarf:** 0.3.146 verwendet für beschreibbare Programmordner den Benutzerinstallationsmodus. Für geschützte Ordner kann Windows Administratorrechte verlangen. Beim Wechsel von 0.3.142 kann deren alter Deinstaller einmalig noch eine Abfrage auslösen; die neue MSI kann dessen gespeicherte Anforderung nicht rückwirkend ändern.

#### Bestand und Angebote

**FleetYards-Dateiexport:** Unter „Exportieren …“ wählst du einzelne Schiffexemplare in einer kompakten Tabelle mit Suche, Herstellerfilter und Seitenwahl aus. Das JSON folgt der Hangar-XPLOR-Vorlage mit acht Feldern. Preis und Datum bleiben zunächst leer; du entscheidest über bekannte Werte oder eigene Ersatzangaben, auch für einzelne Schiffe. Kontodaten, echte RSI-IDs und Seriennummern bleiben draußen; gespeichert wird ausschließlich lokal. [Anleitung und Schutzgrenzen](docs/public/FLEETYARDS.md)

Der Reiter **Add-ons & Gear** zeigt vorhandene Paketbestandteile mit Suche sowie Filtern nach Gegenstandsart und zugehörigem Schiff. Auch Excel- und PDF-Exporte können diesen Bereich aufnehmen. Unter **Mein Kaufpreis** steht der belegte Gesamtbetrag für das aktuelle Schiff. Die Zusammensetzung aus Startbasis und angewendeten CCUs findest du beim Darüberfahren.

Im Bestand siehst du Store Credits am Profil, das RSI-Datum an den CCUs und den Hersteller des aktuellen Schiffsmodells. Angaben zu Loanern und Beibooten stammen aus öffentlichen Regeln. Du kannst sie per Rechtsklick für dein Profil als vorhanden oder nicht vorhanden bestätigen und die Bestätigung zurücksetzen. Deine Angabe erscheint mit Datum. Ob ein Loaner verfügbar ist, prüfst du im Spiel.

Der Planer lädt die öffentlichen Angebotsdaten beim Start und täglich um **17:05 Uhr in der Zeitzone Europe/Berlin**. Die Oberfläche ist auf Deutsch und Englisch verfügbar. Du kannst zwischen Euro und US-Dollar wählen und deinen Mehrwertsteuersatz einstellen.

#### CCU-Ketten planen

**Passende Warbonds im Blick:** Sobald du Schiff 1 auswählst, prüft der Messe-Infobereich Warbond-CCUs für offene Verbindungen in der Kette zu diesem Schiff und danach alle fünf Minuten, solange der Bereich offen ist. Angezeigt werden nur aktuell bestätigte Warbond-CCUs mit belegtem Rabatt, die im vollständig eingelesenen Bestand fehlen. Du siehst Zielschiff, CCU-Preis und Rabatt direkt. Vorhandene CCUs bleiben ausgeblendet, auch wenn sie belegt oder gesperrt sind. Orangebraun kennzeichnet den offenen Kauf; der Warbond-Schriftzug leuchtet türkis. Du entscheidest selbst, ob du im offiziellen RSI-Shop kaufst.

Für jede Kette wählst du selbst eine belegte LTI-Startbasis. Günstige Tokens bis etwa 50 Euro vor Steuer erscheinen zuerst. Höherwertige eigene LTI-Schiffe kannst du gezielt einblenden. Zielkarten und Kette stehen über den Angeboten. Die Karten und der Flottenplan verwenden neutrale Schiffssilhouetten.

Die Kettenvorschau vergleicht strukturierte CCUs aus deinem Hangar mit den noch offenen Lücken. Türkis kennzeichnet den Bestand, Orange die offenen Käufe. Das aktuell ausgewählte Ziel hat einen türkisen Rahmen. Ungeprüfte Übergänge sind entsprechend markiert. Der Vorrat erscheint standardmäßig in fünf Spalten. Du kannst Karten ziehen, Varianten vergleichen und Änderungen rückgängig machen. Entwürfe und gesperrte CCUs werden pro Profil gespeichert. Das rote Schloss zeigt an, dass ein Exemplar bei der Berechnung ausgeschlossen ist.

Der Konfliktberater berücksichtigt gemeinsam benötigte Exemplare. Ziel 1 hat Vorrang vor Ziel 2 und Ziel 2 vor Ziel 3. Du kannst die vorgeschlagenen Änderungen gemeinsam übernehmen. Der Kaufoptimierer vergleicht die Gesamtkosten verschiedener Einstiege. Bei beiden Beratern bleiben die begonnene Kette und ihre Kosten sichtbar.

Der Windows-Installer lässt dich den Programmordner wählen. Der Planer läuft in einer Instanz und ist über den Infobereich der Taskleiste erreichbar. Unter **Bestand** zeigt die Concierge-Karte den von RSI gemeldeten Rang und Fortschritt für das ausgewählte Profil. Die Pledge-Summe kannst du mit Windows Hello vorübergehend einblenden.

### Über mich

Hallo, ich bin Sarevoc. Auf GitHub findest du mich als Nitrolaus. Ich habe den Planer für meine eigenen CCU-Ketten gebaut und teile ihn kostenlos mit der Star-Citizen-Community. Ein weiteres Projekt von mir ist **Joystick Guardian**, ein Windows-Werkzeug für Joysticks und andere Eingabegeräte. Viel Spaß beim Planen! Wenn dir beim Testen etwas auffällt, freue ich mich über eine Rückmeldung. [Mein GitHub-Profil](https://github.com/Nitrolaus) | [Sarevoc auf Ko-fi unterstützen](https://ko-fi.com/sarevoc)

### Sicherheitskonzept

Der Planer ruft deinen Hangarbestand direkt bei RSI ab. Einkäufe und Änderungen am Bestand erledigst du selbst auf der offiziellen Seite. Passwort und MFA gibst du direkt bei RSI ein. Wenn du „Angemeldet bleiben“ wählst, speichert der Planer die wiederverwendbaren Sitzungscookies mit Windows-Verschlüsselung und getrennt vom Bestand. Unter „Sitzung & Sicherheit“ kannst du die gespeicherte Sitzung löschen.

Dein Bestand, deine Profile und deine Entwürfe bleiben auf deinem Rechner. Der Planer bietet keine Funktion, die diese Daten an mich oder einen Projektserver überträgt. Wenn du eine Datei exportierst, entscheidest du, ob du sie weitergibst. Im öffentlichen Quellcode kannst du nachlesen, welche Daten der Planer verarbeitet und wohin seine Anfragen gehen. [Quellcode](src/) | [Datenschutz und Datenflüsse](docs/public/DATENSCHUTZ.md)

Für konkrete Upgrade-Preise erhält RSI die öffentlichen Katalogkennungen der abgefragten Schiffspaare und, falls nötig, die Angebotskennung. Diese Abfrage nutzt eine getrennte Verbindung ohne Anmeldecookies.

### Was Alpha und die Internetmarkierung bedeuten

GitHub kennzeichnet diese Version als **Pre-release**, weil sie zum öffentlichen Testen gedacht ist. Funktionen und Bedienung können sich bis zur stabilen Version ändern. [GitHub zu Vorabversionen](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)

Beim Download kann Windows die Internetherkunft der Datei kennzeichnen. Diese Herkunftsmarkierung heißt **Mark of the Web**. Da der Alpha-Installer noch keine digitale Signatur hat, kann Windows beim Start einen SmartScreen-Hinweis anzeigen. [Microsoft zur Internetmarkierung](https://support.microsoft.com/en-us/windows/security/information-about-the-attachment-manager-in-microsoft-windows) | [Microsoft zu SmartScreen](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)

### Offizieller Download

Ich veröffentliche den offiziellen Installer ausschließlich hier auf GitHub unter **Nitrolaus/Sarevocs-CCU-Planer**. Downloads auf anderen Seiten werden von den jeweiligen Anbietern bereitgestellt. Die SHA-256-Prüfsumme auf der Release-Seite hilft dir zu prüfen, ob deine Datei mit meinem GitHub-Download übereinstimmt. [Offizielle Downloads](https://github.com/Nitrolaus/Sarevocs-CCU-Planer/releases)

### Ausblick

Ich möchte Schiffsgrafiken ergänzen, sobald sie für die Verwendung im Planer freigegeben sind. Außerdem möchte ich wichtige Termine rund um Star Citizen und die Messen im Planer sichtbar machen.

Wenn du dir eine Funktion wünschst oder etwas umständlich findest, schreib mir gern. Was zum Planer passt und was ich umsetzen kann, nehme ich auf. [Idee oder Feedback teilen](https://github.com/Nitrolaus/Sarevocs-CCU-Planer/issues)

### Lizenz

Für den Quellcode gilt eine [eigene Source-available-Lizenz mit Namenspflicht](LICENSE). Sie erlaubt Änderungen und kostenlose Weitergabe. Veröffentlichte Fassungen tragen den Namen **Sarevoc´s CCU Planer** und den Urhebervermerk **Sarevoc**. Bearbeitete Fassungen werden als **Geänderte Fassung** gekennzeichnet.

[Kettenbau](docs/public/KETTENBAUER.md) | [Kaufberatung](docs/public/BERATER.md) | [Datenherkunft](docs/public/PROFILDATEN.md) | [Loaner](docs/public/LOANER.md) | [Alpha testen](docs/public/TESTEN.md) | [Entwicklung](docs/public/ENTWICKLUNG.md) | [Datenschutz](docs/public/DATENSCHUTZ.md) | [Fremdkomponenten](THIRD_PARTY_NOTICES.md)

## English

### Description

Sarevoc´s CCU Planer is an independent Star Citizen fan project for Windows 11. Use it to review the ships, vehicles, CCUs, game access, and add-ons in your hangar and plan ship upgrade chains. **0.3.146 Alpha** is available as a free test release.

At startup, the planner distinguishes a cookie prompt from a request to sign in to RSI. It also tells you when it could read the hangar but could not save the session.

The Warbond optimizer compares both routes all the way to your target using the same prices and includes other Warbond discounts. If hangar pagination is unclear, recommendations wait for a complete read.

To send another bug report immediately, reopen the preview, review its contents and confirm with your support PIN. FormSubmit may apply its own limits.

[Installer and instructions](https://github.com/Nitrolaus/Sarevocs-CCU-Planer/releases/tag/v0.3.146-alpha) | [Report a bug](https://github.com/Nitrolaus/Sarevocs-CCU-Planer/issues/new?template=bug-report.yml)

**Double-click to update:** Fully exit the planner including its tray icon, download the new MSI and open it. Your previous program folder is preselected. A regular version upgrade no longer requires the old downloaded MSI or a terminal command; the Windows-managed Installer cache is still required. Choose your folder when installing for the first time. You can approve a shared writable program folder after an explicit risk warning. Windows must still grant you write access. Opening the same installed version offers repair and uninstall.

**Matching Warbond offers:** Selecting Ship 1 checks Warbond CCUs for missing links in the chain to that ship; checks repeat every five minutes while the area is open. Only currently confirmed Warbond CCUs with a documented discount that are missing from the fully read inventory appear. The target ship, CCU price and discount are directly visible. Owned CCUs stay hidden, including reserved or locked copies. Orange-brown indicates an outstanding purchase and bright teal highlights the Warbond label. You make any purchase yourself in the official RSI store.

#### Inventory and offers

**FleetYards file export:** Select individual ship copies using search, manufacturer filters and pagination. The JSON follows the eight-field Hangar XPLOR example. Price and date start empty; choose known values or your own replacements globally or per ship. Account details, real RSI IDs and serial numbers are excluded. Saving is local only. [Instructions and privacy boundaries](docs/public/FLEETYARDS.md#english)

The **Add-ons & Gear** tab lists retained package contents with search and filters for item type and related ship. Excel and PDF exports can include this area. **My purchase price** shows the documented total for the current ship. Hover over it to see the starting ship and applied CCU costs.

The inventory shows Store Credits next to your profile, the RSI date on CCUs, and the manufacturer of each current ship model. Loaner and snub craft suggestions come from published rules. Right click a row to mark it as present or absent for your profile or clear your confirmation. Your confirmation includes the date. Check actual loaner availability in Star Citizen.

The planner fetches public offers at startup and daily at **17:05 in the Europe/Berlin time zone**. The app is available in German and English. You can choose euros or US dollars and set the VAT rate.

#### Plan CCU chains

Choose a verified LTI starting ship for each chain. Tokens worth up to roughly €50 before tax appear first. You can reveal higher value LTI ships that you own. The target cards and chain sit above the offers. The cards and fleet planner use neutral ship silhouettes.

The chain preview compares the CCUs read from your hangar with the gaps you still need to fill. Turquoise marks owned upgrades, and orange marks purchases still needed. A turquoise border highlights the selected target. Unverified steps are marked in the chain. The inventory grid uses five columns by default. You can drag cards into place, compare alternatives, and undo edits. Drafts and CCU locks are stored per profile. A red lock excludes that copy from calculations.

The conflict advisor checks which chains need the same CCU copy. Target 1 takes priority over target 2, which takes priority over target 3. You can apply the proposed changes together. The purchase advisor compares the total cost of different starting upgrades. The current chain and its costs stay visible in both views.

The Windows installer lets you choose where to install the app. The planner runs as a single instance and is available from the system tray. The Concierge card under **Inventory** shows the rank and progress reported by RSI for the selected profile. Use Windows Hello to reveal the pledge total temporarily.

### About me

Hi, I’m Sarevoc. You’ll find me on GitHub as Nitrolaus. I built the planner for my own CCU chains and share it free of charge with the Star Citizen community. I also work on **Joystick Guardian**, a Windows tool for joysticks and other input devices. Enjoy planning, and feel free to tell me how the alpha works for you. [My GitHub profile](https://github.com/Nitrolaus) | [Support Sarevoc on Ko-fi](https://ko-fi.com/sarevoc)

### Security and privacy

The planner retrieves your hangar inventory directly from RSI. You make purchases and inventory changes yourself on the official site. Enter your password and MFA code directly on RSI. If you choose to stay signed in, the planner protects reusable session cookies with Windows encryption and keeps them separate from the inventory. You can delete the saved session under **Session & security**.

Your inventory, profiles, and drafts stay on your computer. The planner has no feature that uploads them to me or to a project server. If you export a file, you decide whether to share it. You can review the public source code to see which data the planner processes and where its requests go. [Source code](src/) | [Privacy notes in German](docs/public/DATENSCHUTZ.md)

For specific upgrade prices, RSI receives the public catalogue IDs for the requested ship pairs and the offer ID when needed. These requests use a separate connection without sign-in cookies.

### What Alpha and the download marking mean

GitHub labels this version **Pre-release** because it is intended for public testing. Features and workflows may change before the stable release. [GitHub on prereleases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)

Windows can mark a downloaded file as coming from the internet. This is called **Mark of the Web**. The alpha installer is unsigned, so Windows may show a SmartScreen warning when you run it. [Microsoft on download markings](https://support.microsoft.com/en-us/windows/security/information-about-the-attachment-manager-in-microsoft-windows) | [Microsoft on SmartScreen](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)

### Official download

I publish the official installer exclusively here on GitHub under **Nitrolaus/Sarevocs-CCU-Planer**. Downloads on other sites are provided by their respective operators. Compare your file’s SHA-256 checksum with the value on the release page to check that it matches my GitHub download. [Official downloads](https://github.com/Nitrolaus/Sarevocs-CCU-Planer/releases)

### What’s planned

I’d like to add ship artwork once it’s approved for use in the planner. I also want to show important dates for Star Citizen and its in-game expos in the app.

If you’d like a feature or find something awkward to use, I’d like to hear about it. I’ll implement suggestions that fit the planner when I can. [Share an idea or feedback](https://github.com/Nitrolaus/Sarevocs-CCU-Planer/issues)

### License

The code is released under a [custom source-available license with a naming requirement](LICENSE). It allows modification and free redistribution. Distributed versions must retain the name **Sarevoc´s CCU Planer** and the **Sarevoc** copyright notice. Modified versions must be clearly marked **Modified version**.

[Alpha testing guide in German](docs/public/TESTEN.md) | [Privacy notes in German](docs/public/DATENSCHUTZ.md) | [Third party notices](THIRD_PARTY_NOTICES.md)

[Official Star Citizen website](https://robertsspaceindustries.com/)
