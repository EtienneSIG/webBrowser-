# Papa Browser

Navigateur de bureau local basé sur Electron et Chromium. La version **0.2.0**
est destinée à l'essai sur Windows 11 x64, pas encore au déploiement quotidien.

## Essayer sur Windows 11

Téléchargez l'archive `PapaBrowser-Windows-x64` depuis GitHub, extrayez-la
entièrement, puis ouvrez `PapaBrowser.exe`. L'application et l'agent fourni
ne nécessitent pas Node.js ni .NET préinstallés. L'agent est facultatif et
reste arrêté tant que vous ne l'activez pas. L'archive est **non signée** :
ne désactivez pas les protections de Windows si votre poste la bloque.

Voir le [guide de démarrage et d'essai](docs/deployment.md).

## Fonctionnalités

- Navigation HTTP(S), recherche Google, onglets, zoom, précédent/suivant,
  actualisation et arrêt du chargement. Le profil Chromium garde les sessions
  de sites localement.
- Favoris classés par dossiers et catégories, modifiables depuis l'administration,
  et tuiles épinglables sur l'accueil avec un titre et une icône personnalisables.
- Historique local effaçable et téléchargements à enregistrer manuellement,
  avec progression, état et empreinte SHA-256 si disponible.
- Administration protégée : téléchargements, sécurité, rapports hors ligne
  (PDF, HTML, JSON) et configuration de la conservation. Les journaux sont
  conservés 30 jours par défaut, ou 180 jours pour les événements critiques.

## Importer des favoris

Dans **Administration > Favoris > Importer**, créez ou saisissez le mot de
passe local, choisissez un profil détecté ou un export HTML standard, vérifiez
les dossiers et confirmez. L'import ajoute des éléments sans écraser les
favoris existants. La détection recherche les profils et fichiers disponibles,
pas les applications installées dans le registre Windows.

Les trois choix permettent d'ignorer tous les doublons, d'ignorer seulement
les adresses déjà enregistrées, ou de tout importer. La comparaison normalise
les URL et ignore leur fragment (`#...`) : deux ancres d'une même page sont
donc considérées comme des doublons. Les URL non HTTP(S) et celles contenant
des identifiants sont refusées. Les dossiers, séparateurs, l'ordre et les
métadonnées disponibles sont conservés.

Les fichiers et bases sources sont limités à 64 Mio chacun. Pour Firefox,
fermez le navigateur avant l'import afin d'obtenir une copie cohérente. Les
formats et profils réels doivent encore être vérifiés sur Windows 11.

## Limites connues

La publication d'essai ne fournit ni installateur signé, ni mises à jour automatiques,
ni gestionnaire de mots de passe/autofill, ni gestion d'extensions. Le bouton
**Utiliser mon navigateur habituel** propose, après confirmation, d'ouvrir la
page dans le navigateur par défaut, qui peut avoir son propre gestionnaire :
l'adresse complète lui est transmise. Ce n'est pas un gestionnaire intégré.
Une construction d'installateur signé est prévue pour un éditeur disposant
d'un certificat, mais n'active pas les mises à jour.
Les fenêtres surgissantes et demandes de permissions sont refusées ; certains
sites d'authentification peuvent en avoir besoin. La compatibilité des sites
bancaires, administratifs et de streaming protégés n'est pas certifiée.

L'[agent Windows](docs/windows-agent.md) collecte les signaux réellement
disponibles : Defender, certaines installations MSI et, sous conditions,
des exécutions liées à des téléchargements. Une collecte vide ne prouve pas
que le PC est sain. Le résultat antivirus **par fichier** n'est pas déduit
des alertes générales. La collecte réelle et la tâche planifiée doivent
être vérifiées sur le poste cible. Le skill Impeccable était indisponible :
aucun audit Impeccable n'a été réalisé.

Voir aussi [architecture](docs/architecture.md), [sécurité](docs/security.md).
Tests d'unité : `npm test`.
