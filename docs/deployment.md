# Exécution de développement

Installer Node.js 22.13 ou supérieur, puis exécuter `npm ci`, `npm run build`
et `npm start`. Une connexion est nécessaire pour installer les dépendances ;
l'application construite ne requiert pas de serveur pour son interface ni pour
l'importation. L'accès aux sites Web et à Google nécessite évidemment Internet.

Il n'existe pas encore d'installateur Windows signé, de service Windows ou de
mécanisme de mise à jour. Ce projet n'est pas prêt pour une distribution
automatique. La compatibilité Windows 11 doit être vérifiée sur une machine
Windows avant tout déploiement.

Sous Linux avec Xvfb, `xvfb-run -a node tests/electron-smoke.mjs` permet après
compilation de vérifier le parcours de base. Si le test est lancé en tant que
root, il désactive le sandbox pour ce seul test et ne vérifie donc pas cette
protection ; cette option ne doit pas être utilisée en production.
