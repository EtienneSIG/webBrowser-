# Agent Windows local (expérimental)

L'agent .NET 10 est indépendant de Papa Browser. Il lit des journaux Windows
existants toutes les cinq secondes, sous le compte du navigateur, sans service,
réseau, élévation, ni modification de Defender, des permissions ou des réglages
d'audit. Il ne lance aucun fichier.

| Journal / fournisseur | Événements retenus | Sortie |
| --- | --- | --- |
| `Microsoft-Windows-Windows Defender/Operational` / `Microsoft-Windows-Windows Defender` | 1116 (détection), 1117 (action), 1118–1119 (échec d'action) | `defender.detection`, `defender.action`, `defender.action-failed` |
| `Application` / `MsiInstaller` | 11707 et 11724 (installation et suppression réussies signalées par MSI) | `install.added`, `install.removed` |
| `Security` / `Microsoft-Windows-Security-Auditing` | 4688, seulement pour le compte courant et un emplacement de téléchargement Papa Browser correspondant | `execution.download` |

Sources Microsoft : [Defender](https://learn.microsoft.com/en-us/defender-endpoint/troubleshoot-microsoft-defender-antivirus),
[Windows Installer](https://learn.microsoft.com/en-us/windows/win32/msi/event-logging),
[audit 4688](https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-10/security/threat-protection/auditing/event-4688).

## Démarrer ou arrêter sur Windows 11

Depuis l'archive portable, `resources\agent\Papa.WindowsAgent.exe` peut être
lancé directement, sans .NET préinstallé. Pour un démarrage indépendant à
chaque connexion, ouvrir PowerShell **sans élévation** dans `resources` et
utiliser `.\windows-agent-task.ps1 -Mode Install`, puis
`.\windows-agent-task.ps1 -Mode Start`. Le même script accepte `Stop` et
`Uninstall`. Si une politique Windows interdit le script, ne pas la contourner.
Consulter l'état de l'agent dans **Administration > Sécurité**.

Depuis les sources, vérifier la présence d'un SDK compatible avec la cible `net10.0` et du runtime
.NET 10 (`dotnet --list-sdks`, `dotnet --list-runtimes`). Depuis la racine du
dépôt, ouvrir PowerShell **sans élévation** :

```powershell
dotnet build apps/windows-agent/WindowsAgent.csproj -c Release
dotnet run --project apps/windows-agent/WindowsAgent.csproj -- --once
dotnet run --project apps/windows-agent/WindowsAgent.csproj
```

`--once` effectue un seul passage (au plus 256 enregistrements par source).
Le premier démarrage initialise les curseurs sans importer l'historique.
En premier plan, `Ctrl+C` arrête l'agent. Pour changer le dossier de sortie,
ajouter `--spool "C:\chemin\local\dedie"` ; utiliser un dossier privé du compte
sur un disque local fixe, sans partage ni jonction vers un autre emplacement.
L'option ne change pas l'emplacement du fichier de marqueurs. Ne pas exécuter
deux collecteurs du même compte vers des dossiers de sortie différents.

Pour le démarrage automatique sans service, le script publie
`Papa.WindowsAgent.exe` (cible `WinExe`, sans fenêtre de console) dans
`%LOCALAPPDATA%\Papa Browser\windows-agent` et crée une tâche limitée au
compte. Utiliser `-RuntimeIdentifier win-arm64` sur Windows ARM64 :

```powershell
.\apps\windows-agent\windows-agent-task.ps1 -Mode Install
.\apps\windows-agent\windows-agent-task.ps1 -Mode Start
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
Get-ScheduledTask -TaskName "Papa Browser Windows Agent $sid"
```

La tâche se lance aussi à la prochaine ouverture de session. La stratégie du
poste peut interdire le script ou l'enregistrement d'une tâche non élevée.
Dans ce cas, utiliser le premier plan, sans chercher à contourner la stratégie.
Pour arrêter la collecte courante ou retirer le démarrage automatique :

```powershell
.\apps\windows-agent\windows-agent-task.ps1 -Mode Stop
.\apps\windows-agent\windows-agent-task.ps1 -Mode Uninstall
```

La désinstallation retire la tâche seule, pas les fichiers du programme,
les marqueurs ni les événements. Pour diagnostiquer une tâche après l'avoir
arrêtée, exécuter dans la console :

```powershell
$install = Join-Path $env:LOCALAPPDATA 'Papa Browser\windows-agent'
dotnet (Join-Path $install 'Papa.WindowsAgent.dll') --once
```

Les diagnostics sont des messages fixes, sans données d'événement ni chemin.

## Interface locale

**Sortie.** Dossier par défaut : `%LOCALAPPDATA%\Papa Browser\agent-events`.
Chaque enregistrement produit au plus un fichier `<id>.json` UTF-8,
publié par renommage atomique dans le même dossier. Exemple de structure :

```json
{
  "id": "c2b4b4d525ce3491cdb2c1455e8e705a2243f7b32ecdc29497eab8c8a432fed1",
  "at": "2026-12-08T19:00:00.1234567Z",
  "type": "install.removed",
  "description": "Windows Installer reported a successful removal.",
  "source": "Windows Installer",
  "risk": "information",
  "status": "observed"
}
```

`at` est la date UTC de Windows ; `id` est opaque (64 caractères hexadécimaux
minuscules), stable pour le même enregistrement. `risk` vaut `information`,
`attention` ou `critical` ; `status` vaut `observed`. Les descriptions et
sources sont des constantes, sans nom de fichier, chemin, utilisateur,
message Windows, contenu, ligne de commande, identifiant ou historique.
Le consommateur importe uniquement les fichiers finaux, dédoublonne par `id`
et peut supprimer un fichier après enregistrement durable. Il ignore
`.event-pending`, `.health-pending`, `health.json` et le répertoire `.state`
lors de l'import des événements.

**État de l'agent.** Un `health.json` à la racine du dossier de sortie est
remplacé atomiquement après chaque passage, sauf avec `--no-health`.
Il contient uniquement `{"at":"2026-12-08T19:00:05.000Z","healthy":true}` :
`at` est la date UTC de fin du passage (`YYYY-MM-DDTHH:mm:ss.sssZ`),
`healthy` est un booléen. `false`
signale une erreur détectée pendant le passage (source, marqueurs ou état
local). L'absence ou un état ancien n'établit pas que l'agent fonctionne ;
un état récent ne garantit pas que l'audit Windows est activé ou même
accessible, car sans marqueur l'agent n'ouvre pas le journal `Security`.
L'état ne contient pas de détails d'erreur et ne fait pas partie du quota
d'événements.

**Entrée.** Le processus principal de Papa Browser, seul producteur, remplace
atomiquement `%LOCALAPPDATA%\Papa Browser\agent-downloads.json` par renommage
dans le même dossier après un téléchargement **terminé avec succès**. Ce
fichier distinct contient un objet UTF-8 de la forme
`{"version":1,"downloads":[{"at":"2026-12-08T19:00:00.123Z","pathHash":"<SHA-256>"}]}`.
Il est limité à 512 entrées et 128 Kio ; le producteur écarte les entrées de
plus de 24 heures à l'écriture, et l'agent ignore les entrées expirées,
futures ou invalides. `at` est l'heure de fin UTC (forme exacte
`YYYY-MM-DDTHH:mm:ss.sssZ`, par exemple `Date#toISOString()`).

`pathHash` est le SHA-256 hexadécimal minuscule du chemin final normalisé,
encodé en UTF-8 : chemin absolu avec lettre de lecteur, `/` remplacés par `\`,
lettres ASCII mises en majuscules. Refuser les chemins UNC/périphérique,
les segments vides ou finissant par espace/point (dont `.` et `..`), les
caractères hors ASCII imprimable ou `<>:"|?*`, et les chemins de plus de
32 767 caractères. Ne pas enregistrer l'URL, le nom ou le chemin en clair, ni
calculer l'empreinte du contenu. Le condensat du chemin n'est pas un secret
et ne doit pas être exporté.

## Reprise, rétention et limites

- Le dossier de sortie comprend au plus 2 048 événements de 1 Kio chacun,
  hors métadonnées du système de fichiers et petit état privé. L'agent retire
  les fichiers les plus anciens si nécessaire et ceux présents depuis plus de
  sept jours lors d'un passage ; ce n'est pas la conservation des rapports.
- Les curseurs sont sauvegardés après publication. Après arrêt brutal, une
  remise du même événement reste possible si le consommateur l'a déjà retiré.
  Si le journal est effacé ou l'ancre n'y existe plus, l'agent cherche à partir
  de la date du dernier enregistrement, avec au plus sept jours de rattrapage.
  Un curseur corrompu est réinitialisé. Les pertes, rotations, dates système
  modifiées et charges dépassant la rétention peuvent créer des lacunes.
- Les signaux Defender et MSI sont des observations du poste, pas
  nécessairement du navigateur ou du compte courant. Une action Defender
  n'implique pas une résolution. Les applis portables, MSIX/Store et les
  programmes d'installation ne produisant pas les événements MSI retenus
  ne sont pas couverts. Il n'y a pas d'inventaire ni de surveillance du registre.
- Sans marqueur, l'agent n'interroge pas `Security`. Avec marqueur, il sélectionne
  les 4688 émis par **Audit Process Creation**, restreint au SID courant (sujet
  cible si indiqué, sinon créateur), puis ne lit que le champ `NewProcessName`
  pour tester le chemin. Il attend dix secondes avant de traiter les démarrages
  pour laisser au navigateur le temps de publier le marqueur. Le démarrage doit
  suivre la fin du téléchargement de 24 heures au plus. Aucun changement
  d'audit ni ajout de droits n'est requis ou effectué : si le journal n'est
  pas lisible par le compte, ou si l'audit ne produit pas de 4688, il n'y a
  pas de corrélation (les autres sources continuent).
- Une correspondance de chemin n'établit pas que les octets sont ceux du fichier
  initial ni que son exécution est malveillante. Un renommage, déplacement,
  remplacement, alias de chemin, lanceur ou retard de journalisation peut
  causer un rapprochement inexact ou manquant. L'agent ne vérifie pas le
  contenu et ne prétend pas observer l'exécution d'un script via son interprète.
- Dossier et fichiers sont privés par les permissions du compte Windows : un
  autre processus de ce compte peut les modifier. L'agent n'est ni une
  frontière de sécurité ni une source de preuves d'intégrité.

## Tests

Depuis la racine du dépôt : `dotnet run --project apps/windows-agent/tests/WindowsAgent.Tests.csproj`.
Ce test autonome utilise des fichiers factices pour vérifier le filtrage, les
marqueurs, la déduplication et la rétention. La compilation `net10.0` a été
vérifiée avec le SDK 11.0.100 disponible sous Linux ; les tests portables y ont
été exécutés avec `DOTNET_ROLL_FORWARD=Major` et le runtime .NET 11 installé.
La collecte réelle, les droits par canal et la tâche planifiée n'ont pas été
testés sur Windows 11.
