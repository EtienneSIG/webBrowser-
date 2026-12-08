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
2. Dans **Administration**, créer le mot de passe local. Importer un profil
   ou un fichier HTML, puis épingler un favori et revenir à l'accueil.
3. Télécharger un fichier inoffensif, par exemple un PDF. Le retrouver depuis
   **Activité > Téléchargements**. Aucun fichier n'est exécuté automatiquement.
4. Dans **Administration > Rapports**, exporter un PDF. Couper Internet et
   vérifier que les favoris, l'historique et l'administration restent accessibles.
5. En option, démarrer l'[agent Windows](windows-agent.md), puis vérifier
   son état dans **Administration > Sécurité**. Ne pas créer de menace pour
   tester Defender et ne pas modifier les règles d'audit ou les permissions.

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

Tests : `npm test`, `node tests/electron-smoke.mjs` et
`npx --no-install electron tests/electron-native.mjs` après le build. Sous
Linux sans affichage, utiliser `xvfb-run -a` ; avec root uniquement, le test
Electron natif nécessite `--no-sandbox` et ne vérifie alors pas le sandbox.
Ne pas utiliser ce paramètre pour lancer l'application en production.
