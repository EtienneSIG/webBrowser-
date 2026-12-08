# Papa Browser

Socle expérimental d'un navigateur de bureau local basé sur Electron, React et
TypeScript. **Ce projet n'est pas prêt pour une utilisation quotidienne ou un
déploiement auprès d'un utilisateur vulnérable.**

## Démarrage

Avec Node.js 22.13 ou supérieur : `npm ci`, `npm run build`, puis `npm start`.
Les dépendances sont téléchargées à l'installation ; l'interface et l'import
de favoris n'ont pas besoin de serveur. L'ouverture de sites nécessite Internet.
Voir [installation et distribution](docs/deployment.md).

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
des identifiants sont refusées. Les métadonnées et séparateurs disponibles
sont conservés dans la base, même si la vue des favoris reste une liste simple.

Les fichiers et bases sources sont limités à 64 Mio chacun. Pour Firefox,
fermez le navigateur avant l'import afin d'obtenir une copie cohérente. Les
formats et profils réels doivent encore être vérifiés sur Windows 11.

## Périmètre et limites

Ce socle vise l'ouverture libre d'adresses HTTP(S), la recherche Google,
l'isolation des pages, une administration protégée localement et l'import
local de favoris. Les profils source ne sont pas modifiés et seuls les liens
HTTP(S) peuvent être importés.

Il ne fournit pas encore d'onglets, de gestion complète des favoris, d'historique,
de téléchargement, de gestionnaire de mots de passe, d'agent Windows, de
collecte de sécurité, de purge, de rapports, d'installateur signé ni de mises
à jour. Les téléchargements, permissions et fenêtres surgissantes sont refusés,
ce qui peut empêcher certains sites de fonctionner. La compatibilité des sites,
des sessions, de l'autofill et de Windows 11 n'est pas garantie.

Le skill Impeccable était indisponible : les audits demandés n'ont pas pu être
réalisés. Les choix d'interface cherchent néanmoins une lecture confortable,
des contrôles explicites et une navigation au clavier.

Consulter [l'architecture et le plan](docs/architecture.md) et
[les limites de sécurité](docs/security.md). Tests automatisés : `npm test`.
