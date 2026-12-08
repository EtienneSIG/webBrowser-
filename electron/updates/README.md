# Mises à jour : désactivées

Aucun service de mise à jour n'est activé. L'application portable actuelle ne
doit pas télécharger ni installer de mises à jour.

## Blocage de sécurité

La version stable étudiée de `electron-updater` est 6.8.11. Son vérificateur
Authenticode peut accepter un fichier lorsque la vérification PowerShell ne
peut pas être effectuée : voir `handleError` dans
`electron-updater/out/windowsExecutableCodeSignatureVerifier.js`. Par ailleurs,
`AppUpdater.executeDownload` réutilise un fichier en cache avant d'appeler la
vérification de signature de `NsisUpdater`. La présence de `publisherName` dans
`app-update.yml` ne suffit donc pas à garantir une vérification fail-closed.
Ne pas contourner ces problèmes avec un vérificateur maison.

La branche amont de electron-updater 7 indique une vérification fail-closed et
une nouvelle vérification des fichiers en cache, mais ce n'est pas une version stable publiée. Une version publiée et auditée corrigeant **les deux** problèmes
est une option. Un vérificateur natif personnalisé est une autre piste, mais
son seul branchement ne corrige pas le chemin de cache de 6.8.11.

## Pistes pour un vérificateur strict

`win-verify-signature` 1.8.0 expose une API native asynchrone basée sur
WinVerifyTrust. C'est un candidat à auditer et tester sur les architectures
Windows et Electron livrées, pas une garantie déjà établie. Son code utilise
`WTD_REVOKE_NONE` : la politique de révocation doit notamment être évaluée.
L'API compare les attributs de sujet demandés, pas nécessairement le sujet
complet ; configurer explicitement l'identité attendue et tester les noms
similaires, les encodages et les renouvellements de certificats.
`@electron/windows-sign` est un outil de signature au build, pas une API de
vérification d'updates à substituer au vérificateur.

Dans `NsisUpdater.verifyUpdateCodeSignature`, un adaptateur ne doit retourner
`null` que si le module natif confirme explicitement `signed === true` pour
l'éditeur épinglé. Refuser toute exception, expiration de délai, absence de
module ou réponse malformée ; ne pas exposer les messages bruts. Ne jamais se
fier au `publisherName` passé au callback sans le comparer à la configuration
épinglée. Le module natif requiert une dépendance et un packaging adaptés ;
aucun n'a été ajouté ici.

En 6.8.11, `NsisUpdater.verifySignature` est déclaré **privé** dans les
types et retourne `null` sans appeler le callback si `publisherName` ou
`app-update.yml` manque. Une surcharge en sous-classe n'est donc pas une API
TypeScript prise en charge ; même une modification interne ne réglerait pas le
chemin de cache. Ne pas s'appuyer sur ce contournement.

Le callback 6.8.11 n'est pas appelé pour un installateur en cache : il faut une
solution auditée qui vérifie aussi le fichier en cache et à l'installation,
avec un stockage protégé contre la substitution entre vérification et
exécution. Une vérification asynchrone déclenchée uniquement par
`update-downloaded` ne bloque pas à elle seule `quitAndInstall`.

## Configuration et limites de confiance

Épingler le flux générique HTTPS et le sujet de l'éditeur au build dans
`app.asar`, comparer strictement `app-update.yml` à ces valeurs avant toute
requête et refuser les configurations manquantes, multiples, inattendues ou
contenant des identifiants. Faire ensuite lire par l'updater une configuration
protégée correspondant à ces valeurs, plutôt que de valider un fichier mutable
puis de le relire : sinon une modification entre les deux contourne le contrôle.
Ne pas accepter de surcharge de configuration ni d'en-têtes d'authentification.

Un fichier ASAR seul n'est pas immuable. Sur Windows, activer les fuses Electron
`EnableEmbeddedAsarIntegrityValidation` et `OnlyLoadAppFromAsar`, inclure la
ressource d'intégrité requise dans l'exécutable, puis signer celui-ci. Protéger
également l'installation et les modules natifs avec des ACL adaptées ; préciser
le modèle de menace pour les installations par utilisateur. Tester toute
modification de l'ASAR et de la configuration en conditions réelles.

Pour un futur build signé uniquement, `dist-electron/update-config.json` dans
`app.asar` peut contenir `{ "url": "https://…", "publisher": "CN=…, O=…" }`.
Le build portable doit l'exclure. Avant toute requête, le backend doit exiger
Windows, un build empaqueté NSIS et une configuration complète, et vérifier que
le fournisseur générique et son URL ainsi que le sujet ou tableau de sujets
de `app-update.yml` correspondent exactement à la politique épinglée. Un fichier
de configuration présent n'est pas à lui seul une preuve d'installation NSIS.
Le sujet doit être le sujet réel du certificat, pas une valeur d'exemple.

Le flux épinglé ne contraint pas automatiquement les URL d'installateur ou les
redirections contenues dans les métadonnées. Imposer séparément HTTPS et la
politique d'origine voulue à toutes les requêtes. `allowDowngrade = false`
compare la version des métadonnées, pas nécessairement celle de l'installateur
signé : un ancien installateur signé peut être présenté sous une version plus
récente. Exiger une liaison vérifiée entre la version annoncée et l'installateur
(ou des métadonnées signées avec protection anti-rejeu) avant d'affirmer que
les retours arrière sont empêchés.

## Conditions préalables à l'intégration

- Remplacer le packaging portable par une installation Windows `nsis`
  electron-builder, et signer l'application et chaque installateur avec
  Authenticode. Désactiver les installateurs `nsis-web`.
- Publier les métadonnées et les installateurs sur un flux HTTPS public et
  fiable, sans jeton, identifiant, secret ni paramètre d'authentification.
- Configurer au build le flux et le `publisherName` correspondant au sujet du
  certificat dans `app-update.yml`; ne jamais désactiver la vérification de
  signature. Ces valeurs doivent être protégées contre toute modification par
  un utilisateur non privilégié et ne doivent pas provenir de l'interface, de
  l'environnement ou de données utilisateur.
- Tester une signature absente, invalide ou d'un autre éditeur, un vérificateur
  indisponible, un fichier en cache altéré et une tentative de retour arrière.
  Dans chaque cas, l'installation doit être refusée.
- Au moment de l'intégration, garder `autoInstallOnAppQuit` et
  `allowDowngrade` à `false`, limiter les requêtes simultanées, supprimer les
  journaux de l'updater, et ne déclencher `quitAndInstall` qu'après confirmation
  explicite côté backend. Ne transmettre à l'interface que des états et
  messages prédéfinis, jamais les métadonnées distantes ou les erreurs brutes.
