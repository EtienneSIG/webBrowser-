# Installation et essai sur Windows 11

## Archive portable

Télécharger l'archive Windows x64, extraire tous les fichiers dans un dossier
local du compte, puis lancer `PapaBrowser.exe`. Ne pas déplacer seul le fichier
`.exe`. Fermer le navigateur normalement pour terminer les écritures. Le
programme ne nécessite aucun service, serveur local, ni privilège administrateur.
Les données du navigateur sont conservées dans le dossier utilisateur Electron,
pas dans le dossier extrait. L'archive non signée est destinée à l'évaluation ;
ne pas contourner une politique Windows ou désactiver SmartScreen/Defender.

## Parcours de recette

1. Saisir une adresse, ouvrir un nouvel onglet et rechercher quelques mots.
   Vérifier précédent/suivant, zoom et fermeture de l'onglet.
   Cliquer sur l'étoile à côté du titre d'un onglet : elle devient pleine et
   la page apparaît dans **Favoris**, sans connexion à l'administration.
   Répéter le clic ne crée pas de doublon. L'étoile est désactivée sur un
   onglet vide ; elle fonctionne aussi sur un onglet en arrière-plan.
   Revenir à l'accueil : ouvrir plusieurs fois un favori depuis ses tuiles
   ou depuis **Favoris**, puis vérifier qu'il remonte parmi les plus utilisés.
   La grande barre de recherche accepte aussi une adresse complète.
2. Dans **Favoris**, importer un profil ou un fichier HTML sans mot de passe,
   puis épingler un favori et revenir à l'accueil.
3. Télécharger un fichier inoffensif, par exemple un PDF. Le retrouver depuis
   **Téléchargements**. Aucun fichier n'est exécuté automatiquement.
4. Dans **Administration**, créer le mot de passe local, puis dans **Rapports**,
   exporter un PDF. Couper Internet et
   vérifier que les favoris, l'historique et l'administration restent accessibles.
5. En option, démarrer l'[agent Windows](windows-agent.md), puis vérifier
   son état dans **Administration > Sécurité**. Ne pas créer de menace pour
   tester Defender et ne pas modifier les règles d'audit ou les permissions.
6. Ouvrir l'adresse HTTP(S) d'un PDF affichable en ligne, puis choisir
   **Ouvrir un PDF** sur l'accueil (ou l'icône de document dans la barre du
   navigateur) et sélectionner un fichier `.pdf` local. Vérifier la lecture,
   les pages et le zoom dans les deux cas, puis fermer l'onglet. Annuler le
   sélecteur ne doit pas créer d'onglet. Un PDF local ne figure pas dans
   l'historique et ne peut pas être enregistré comme favori Internet.
   Si le serveur impose un téléchargement, enregistrer le PDF puis l'ouvrir
   avec le sélecteur. Les PDF chiffrés, endommagés ou utilisant des fonctions
   avancées doivent être vérifiés au cas par cas.

## Construction depuis les sources

Avec Node.js 22.13 ou supérieur : `npm ci`, `npm run build`, `npm start`.
Pour créer la version x64 avec l'agent, utiliser en plus .NET SDK 10 :

```powershell
dotnet publish apps/windows-agent/WindowsAgent.csproj -c Release -r win-x64 --self-contained true -p:OutputType=WinExe -o artifacts/agent
npm run package:windows
```

Le résultat est dans `artifacts/PapaBrowser-win32-x64`. Sans publication
de l'agent, la commande fabrique uniquement le navigateur. Le workflow GitHub
Windows vérifie le build et publie une archive en artefact lorsqu'il réussit.
Une connexion est nécessaire pour récupérer les dépendances et ouvrir des sites,
mais pas pour la gestion des données locales.

## Préparer une distribution signée

L'archive portable d'essai ne se met pas à jour. Pour préparer un installateur
NSIS, il faut construire sur Windows avec un certificat Authenticode de signature
de code reconnu et son mot de passe.
Ne jamais placer de certificat privé, mot de passe ou jeton dans le dépôt ou
dans l'application.

Après `npm ci` et, si souhaité, la publication de l'agent ci-dessus :

```powershell
$env:CSC_LINK = 'C:\chemin\vers\certificat.pfx'
$env:CSC_KEY_PASSWORD = '<mot de passe du certificat>'
$env:PAPA_SIGNING_PUBLISHER = '<sujet complet exact du certificat Authenticode>'
npm run package:signed-windows
```

Le sujet exact peut être consulté dans les propriétés du certificat ; il doit
contenir au moins `CN=` et `O=`. La commande exige une chaîne de confiance
Windows valide pour l'installateur, le navigateur et, s'il est inclus, l'agent.
Elle indique le dossier de sortie contenant l'installateur. Ne publier aucun
fichier si la vérification échoue. Le certificat privé doit rester uniquement
sur la machine de signature protégée. Cet installateur ne fournit pas de
mise à jour automatique.

Il faut encore vérifier sur un poste Windows réel l'installation, la
conservation des données de l'archive portable ainsi que l'expiration et le
renouvellement du certificat. L'absence de certificat empêche actuellement de
distribuer cet installateur signé.

Tests : `npm test`, `node tests/electron-smoke.mjs` et
`npx --no-install electron tests/electron-native.mjs` après le build. Sous
Linux sans affichage, utiliser `xvfb-run -a` ; avec root uniquement, le test
Electron natif nécessite `--no-sandbox` et ne vérifie alors pas le sandbox.
Ne pas utiliser ce paramètre pour lancer l'application en production.
